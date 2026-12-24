"""One request per process. Only a managed candidate is read or written."""
import errno
from contextlib import closing
import hashlib
import io
import json
import sys
from tempfile import TemporaryDirectory
from pathlib import Path, PurePosixPath
from zipfile import BadZipFile, ZipFile
from book_archive import BookArchiveLimit, checked_book_archive, require_staging_space
from identity import assign_stable_identity


def image_refs(document):
    refs = {}
    for node in document["children"]:
        if node["type"] == "image":
            refs[node["ref"]] = None
        elif node["type"] == "table":
            for row in node["rows"]:
                for cell in row:
                    if isinstance(cell, list):
                        for part in cell:
                            if isinstance(part, dict):
                                refs[part["ref"]] = None
    return refs


def raster_image(data):
    from PIL import Image

    with Image.open(io.BytesIO(data)) as image:
        if image.format in ("BMP", "TIFF", "WEBP"):
            output = io.BytesIO()
            image.save(output, format="PNG")
            data = output.getvalue()
    with Image.open(io.BytesIO(data)) as image:
        image.verify()
        suffix, mime = {"PNG":("png","image/png"), "JPEG":("jpg","image/jpeg"), "GIF":("gif","image/gif")}[image.format]
    return data, suffix, mime


def save_image(directory, book_id, ref, data, allow_svg):
    if allow_svg and (ref.lower().endswith(".svg") or data.lstrip().startswith(b"<")):
        from lxml import etree
        from epub_converter import svg_bytes
        parser = etree.XMLParser(resolve_entities=False, load_dtd=False, no_network=True)
        data = svg_bytes(etree.fromstring(data, parser=parser))
        suffix, mime = "svg", "image/svg+xml"
    else:
        data, suffix, mime = raster_image(data)
    digest = hashlib.sha256(data).hexdigest()
    target = directory / "images" / f"{digest}.{suffix}"
    target.parent.mkdir(exist_ok=True)
    if not target.exists():
        require_staging_space(directory, len(data))
        target.write_bytes(data)
    return {"ref":ref,"path":f"books/{book_id}/images/{target.name}","sha256":digest,"mime":mime,"size":len(data)}


def convert(request):
    source = Path(request["input_path"])
    try:
        if source.suffix.lower() in (".docx", ".epub"):
            with checked_book_archive(source) as package:
                return convert_book(request, source, package)
        return convert_book(request, source, None)
    except BookArchiveLimit as error:
        return {"kind":"rejected","reason":str(error),"warnings":[]}
    except OSError as error:
        if error.errno == errno.ENOSPC:
            return {"kind":"rejected","reason":"转换暂存时磁盘空间不足。","warnings":[]}
        raise
    except BadZipFile:
        return {"kind":"rejected","reason":"书籍包损坏，无法读取。","warnings":[]}


def pdf_image_resources(source, book_id, nodes):
    """Publish visible crops only after every illustrated page renders successfully."""
    by_page = {}
    for node in nodes:
        if node["type"] == "image":
            by_page.setdefault(node["source_map"]["page"], []).append(node)
    resources = []
    if not by_page:
        return resources
    import pdfplumber
    from pdfplumber.utils.exceptions import MalformedPDFException

    with TemporaryDirectory(dir=source.parent) as temporary, pdfplumber.open(source) as pdf:
        stage = Path(temporary)
        for number, images in by_page.items():
            with closing(pdf.pages[number - 1]) as page:
                try:
                    raster = page.to_image(resolution=144).original
                except (RuntimeError, ValueError, MalformedPDFException):
                    return None
                with raster:
                    for node in images:
                        box = tuple(round(v * 2) for v in node["source_map"]["bbox"])
                        with raster.crop(box) as image, io.BytesIO() as output:
                            image.save(output, "PNG")
                            resources.append(save_image(stage, book_id, node["ref"], output.getvalue(), False))
        directory = source.parent / "images"
        directory.mkdir(exist_ok=True)
        for file in (stage / "images").iterdir():
            if not (directory / file.name).exists():
                file.rename(directory / file.name)
    return resources


def convert_book(request, source, archive):
    kind = source.suffix.lower()
    title, entries, warnings, sizes = "", [], [], []
    layout = None
    origins = []
    resources = []
    embedded = {}
    if kind == ".epub":
        from epub_converter import parse_epub, UnsupportedEpub
        try:
            document, title, entries, warnings, embedded = parse_epub(archive)
        except UnsupportedEpub as error:
            return {"kind":"rejected","reason":str(error),"warnings":[]}
    else:
        if kind == ".docx":
            from docx import Document
            from docx_converter import convert as docx_convert
            result = docx_convert(archive)
        else:
            from pdf_converter import convert as pdf_convert, pdf_destinations, illustrated_pdf
            result = pdf_convert(str(source))
        if result.rejected:
            return {"kind":"rejected","reason":result.reason,"warnings":result.warnings}
        document, warnings = result.content, result.warnings
        if kind == ".pdf":
            layout = result.layout
            resources = pdf_image_resources(source, request["book_id"], document["children"])
            if resources is None:
                result = illustrated_pdf(source)
                document, warnings, layout = result.content, result.warnings, result.layout
                resources = []
            sizes, origins = result.page_sizes, result.page_origins
            if layout:
                entries = result.destinations
            elif result.may_have_outline:
                first = {}
                for index, node in enumerate(document["children"]):
                    first.setdefault(node["source_map"]["page"], index)
                from pypdf import PdfReader
                reader = PdfReader(source)
                for dest, level in pdf_destinations(reader.outline):
                    page = reader.get_destination_page_number(dest)
                    if page is not None and page + 1 in first:
                        entries.append((dest.title, level, first[page + 1]))
                    else:
                        warnings.append("部分 PDF 目录项无法可靠定位，未加入大纲。")
        else:
            entries = [(node["text"],node["level"],i) for i,node in enumerate(document["children"]) if node["type"] == "heading"]
    refs = image_refs(document)
    if kind in (".docx", ".epub"):
        from lxml import etree
        if kind == ".docx" and any(rel.reltype.endswith("/image") and rel.is_external for rel in Document(archive).part.rels.values()):
            return {"kind":"rejected","reason":"文档含外部图片，请先嵌入图片。","warnings":[]}
        with ZipFile(archive) as package:
            for ref in refs:
                if ref not in embedded and (any(part in ("..", ".") for part in PurePosixPath(ref).parts) or "\\" in ref or ":" in ref or ref.startswith("/")):
                    raise ValueError("Unsafe image relationship")
                try:
                    raw = embedded[ref] if ref in embedded else package.read(("word/" if kind == ".docx" else "") + ref)
                    resources.append(save_image(source.parent, request["book_id"], ref, raw, kind == ".epub"))
                except BookArchiveLimit:
                    raise
                except (KeyError, OSError, ValueError, etree.XMLSyntaxError) as error:
                    if isinstance(error, OSError) and error.errno == errno.ENOSPC:
                        raise
                    return {"kind":"rejected","reason":f"插图 {ref} 缺失或格式不受支持，无法完整导入。","warnings":[]}
    with source.open("rb") as original:
        fingerprint = hashlib.file_digest(original, "sha256").hexdigest()
    identity = assign_stable_identity(fingerprint, document)
    first_unit = {}
    if entries:
        for unit in identity["units"]:
            first_unit.setdefault(unit["node_index"], unit["id"])
    outline = []
    for label, level, index, *offset in entries:
        if index in first_unit:
            item = {"title":label,"level":level,"unitId":first_unit[index]}
            if offset and offset[0]:
                item["offset"] = offset[0]
            outline.append(item)
    rich_cells = any(node["type"] == "table" and any(isinstance(cell, list) for row in node["rows"] for cell in row) for node in document["children"])
    pdf_table = kind == ".pdf" and any(node["type"] == "table" for node in document["children"])
    version = 2 if kind == ".epub" or rich_cells or layout or pdf_table or (kind == ".pdf" and resources) else 1
    content = {"version":version,"document":document,"identity":identity,"outline":outline,"resources":resources,"pageCount":len(sizes) or None,"pageSizes":sizes}
    if any(x or top for x, top in origins):
        content["pageOrigins"] = origins
    if layout:
        content["layout"] = layout
    return {"kind":"preview","warnings":warnings,"title":title,"content":content}

if __name__ == '__main__':
    sys.stdin.reconfigure(encoding='utf-8')
    sys.stdout.reconfigure(encoding='utf-8')
    try:
        request = json.loads(sys.stdin.readline())
        if request.get('kind') == 'page-image':
            from page_image import decode
            result = decode(request)
        else:
            from conversion_limits import limit_book_memory
            limit_book_memory()
            result = convert(request)
    except MemoryError:
        result = {"kind":"rejected","reason":"单本书转换超过 1 GiB 内存上限。","warnings":[]}
    except Exception:
        result = {'kind':'failed','warnings':[]}
    json.dump(result, sys.stdout, ensure_ascii=False)
    sys.stdout.write('\n')
