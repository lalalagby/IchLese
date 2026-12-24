"""Read a reflowable EPUB container into the existing offline reading model."""
import base64
import binascii
import hashlib
import posixpath
import re
from urllib.parse import unquote, urlsplit
from zipfile import BadZipFile, ZipFile

from lxml import etree
from book_archive import BookArchiveLimit, EXPANDED_BYTES


class UnsupportedEpub(ValueError):
    pass


def tag(element):
    return etree.QName(element).localname if isinstance(element.tag, str) else ""


def reference(base, href):
    url = urlsplit(href)
    path = unquote(url.path)
    if url.scheme or url.netloc or path.startswith("/") or "\\" in path or "\x00" in path:
        raise UnsupportedEpub("EPUB 引用了书外资源，无法离线完整导入。")
    item = posixpath.normpath(posixpath.join(posixpath.dirname(base), path)) if path else base
    if item == ".." or item.startswith("../"):
        raise UnsupportedEpub("EPUB 资源路径超出书内目录。")
    return item, unquote(url.fragment)


def xml(archive, name):
    parser = etree.XMLParser(resolve_entities=False, load_dtd=False, no_network=True)
    return etree.fromstring(archive.read(name), parser=parser)


def children(el, name):
    return [child for child in el if tag(child) == name]


def text_of(el):
    return "".join(el.itertext()).strip()


def parse_epub(source):
    try:
        with ZipFile(source) as archive:
            return parse_package(archive)
    except (BadZipFile, KeyError, StopIteration, etree.XMLSyntaxError, IndexError) as error:
        raise UnsupportedEpub("EPUB 结构不完整，无法读取目录或正文资源。") from error


def parse_package(archive):
    files = archive.namelist()
    if len(files) != len(set(files)):
        raise UnsupportedEpub("EPUB 含同名文件，无法唯一确定正文资源。")
    if "META-INF/encryption.xml" in files:
        encryption = xml(archive, "META-INF/encryption.xml")
        for entry in encryption.xpath("//*[local-name()='EncryptedData']"):
            methods = entry.xpath(".//*[local-name()='EncryptionMethod']/@Algorithm")
            if methods not in (["http://www.idpf.org/2008/embedding"], ["http://ns.adobe.com/pdf/enc#RC"]):
                raise UnsupportedEpub("暂不支持带 DRM 加密的 EPUB。")
    root = xml(archive, "META-INF/container.xml")
    opf_path = root.xpath("//*[local-name()='rootfile']/@full-path")[0]
    opf = xml(archive, reference("", opf_path)[0])
    if not opf.get("version", "").startswith(("2.", "3.")):
        raise UnsupportedEpub("仅支持流式 EPUB 2 和 EPUB 3。")
    if opf.xpath("//*[local-name()='meta' and (@property='rendition:layout' and normalize-space(.)='pre-paginated' or @name='fixed-layout' and @content='true')]"):
        raise UnsupportedEpub("暂不支持固定版式 EPUB。")
    manifest = {el.get("id"): el for el in children(children(opf, "manifest")[0], "item")}
    spine = children(opf, "spine")[0]
    navigation = next((item for item in manifest.values() if "nav" in item.get("properties", "").split()), None)
    ncx = manifest.get(spine.get("toc")) if spine.get("toc") else None
    if ncx is None:
        ncx = next((item for item in manifest.values() if item.get("media-type") == "application/x-dtbncx+xml"), None)
    names = opf.xpath("./*[local-name()='metadata']/*[local-name()='title']")
    nodes, anchors, warnings, embedded = [], {}, [], {}
    spine_bytes = 0
    for itemref in children(spine, "itemref"):
        if "rendition:layout-pre-paginated" in itemref.get("properties", "").split():
            raise UnsupportedEpub("暂不支持固定版式 EPUB 章节。")
        item = manifest[itemref.get("idref")]
        docpath = reference(opf_path, item.get("href"))[0]
        if item.get("media-type") not in ("application/xhtml+xml", "text/html"):
            raise UnsupportedEpub("EPUB 阅读顺序中含不支持的章节类型。")
        # Repeated references are separate reads even when the ZIP contains one chapter.
        spine_bytes += archive.getinfo(docpath).file_size
        if spine_bytes > EXPANDED_BYTES:
            raise BookArchiveLimit("EPUB 阅读顺序中的正文累计大小超过导入上限。")
        document = xml(archive, docpath)
        body = document.xpath("//*[local-name()='body']")[0]
        start = len(nodes)
        read_body(body, docpath, nodes, anchors, embedded)
        if len(nodes) > start:
            anchors[(docpath, "")] = (start, 0)
    if not nodes:
        raise UnsupportedEpub("EPUB 没有可阅读的正文。")
    entries = []
    if navigation is not None:
        navpath = reference(opf_path, navigation.get("href"))[0]
        navdoc = xml(archive, navpath)
        for nav in navdoc.xpath("//*[local-name()='nav']"):
            roles = nav.get("{http://www.idpf.org/2007/ops}type", "").split()
            if "toc" not in roles and nav.get("role") != "doc-toc":
                continue
            for a in nav.xpath(".//*[local-name()='a' and @href]"):
                level = max(1, sum(tag(p) == "li" for p in a.iterancestors() if nav in p.iterancestors()))
                entries.append((navpath, a.get("href"), text_of(a), level))
            break
    if not entries and ncx is not None:
        ncxpath = reference(opf_path, ncx.get("href"))[0]
        for point in xml(archive, ncxpath).xpath("//*[local-name()='navMap']//*[local-name()='navPoint']"):
            label, dest = children(point, "navLabel"), children(point, "content")
            if label and dest:
                entries.append((ncxpath, dest[0].get("src"), text_of(label[0]), 1 + sum(tag(p) == "navPoint" for p in point.iterancestors())))
    outline = []
    for base, href, label, level in entries:
        target = anchors.get(reference(base, href))
        if target is None or target[0] >= len(nodes):
            warnings.append(f"目录“{label}”无法定位，已从可跳转目录中略过。")
        elif label:
            outline.append((label, level, *target))
    if not entries:
        warnings.append("本书没有可读取的原始目录。")
    return {"type":"document","children":nodes}, (text_of(names[0]) if names else ""), outline, warnings, embedded


def inline_ref(data, embedded):
    name = "inline:" + hashlib.sha256(data).hexdigest()
    embedded[name] = data
    return name


def svg_bytes(root):
    # Only static, self-contained SVGs are rendered as images. Fail visibly on references we cannot preserve.
    if tag(root) != "svg":
        raise UnsupportedEpub("EPUB 的 SVG 插图无效。")
    for el in root.iter():
        if not isinstance(el.tag, str):
            continue
        if tag(el) in {"script", "foreignObject", "animate", "animateMotion", "animateTransform", "set"}:
            raise UnsupportedEpub("EPUB 含动态 SVG 插图，无法保留为静态图片。")
        for attr, value in el.attrib.items():
            local = etree.QName(attr).localname.lower()
            if local.startswith("on") or (local in {"href","src"} and not value.startswith("#")):
                raise UnsupportedEpub("EPUB 的 SVG 插图引用了其他资源，无法独立显示。")
        css = " ".join(el.attrib.values()) + (el.text or "" if tag(el) == "style" else "")
        if "@import" in css.lower() or any(not uri.strip(" '\"").startswith("#") for uri in re.findall(r"url\((.*?)\)", css, re.I)):
            raise UnsupportedEpub("EPUB 的 SVG 插图依赖外部样式或资源。")
    return etree.tostring(root, encoding="utf-8", with_tail=False)


def read_body(body, docpath, nodes, anchors, embedded):
    buffer = []
    kind = "paragraph"
    level = None
    pending = []
    def normalized(raw):
        return re.sub(r"[\t\r\n ]+", " ", raw)
    def append(node, raw=""):
        for anchor, raw_offset in pending:
            prefix = normalized(raw[:raw_offset]).lstrip()
            offset = min(len(prefix), len(node.get("text", "")))
            anchors.setdefault((docpath, anchor), (len(nodes), offset))
        pending.clear()
        nodes.append(node)
    def flush():
        raw = "".join(buffer)
        text = normalized(raw).strip()
        buffer.clear()
        if text:
            append({"type":kind, "text":text, **({"level":level} if kind == "heading" else {})}, raw)
    blocks = {"body","section","article","div","p","aside","blockquote","li","figcaption","figure","tr","td","th","pre"}
    def visit(el):
        nonlocal kind, level
        name = tag(el)
        if not name or name in {"style","script","noscript","head"} or "hidden" in el.attrib:
            return
        if name in {"audio","video","object","canvas","iframe","math"}:
            raise UnsupportedEpub(f"EPUB 章节 {docpath} 含暂不支持的正文元素 {name}。")
        heading = name in {"h1","h2","h3","h4","h5","h6"}
        block = heading or name in blocks
        anchor = el.get("id") or (el.get("name") if name == "a" else None)
        if block or name in {"img","image","svg"}:
            flush()
        if anchor:
            pending.append((anchor, sum(map(len, buffer))))
        old_kind, old_level = kind, level
        if heading:
            kind, level = "heading", int(name[1])
        if name in {"img","image"}:
            href = el.get("src") or el.get("href") or el.get("{http://www.w3.org/1999/xlink}href")
            if not href:
                raise UnsupportedEpub(f"EPUB 章节 {docpath} 的图片缺少文件引用。")
            flush()
            if href.startswith("data:image/") and ";base64," in href:
                try:
                    data = base64.b64decode("".join(href.split(",", 1)[1].split()), validate=True)
                except (binascii.Error, ValueError) as error:
                    raise UnsupportedEpub(f"EPUB 章节 {docpath} 的内嵌图片损坏。") from error
                ref = inline_ref(data, embedded)
            else:
                ref = reference(docpath, href)[0]
            append({"type":"image","ref":ref})
        else:
            if name == "svg" and any(tag(part) not in {"svg","g","image","title","desc"} for part in el.iter()):
                flush()
                append({"type":"image","ref":inline_ref(svg_bytes(el),embedded)})
                kind, level = old_kind, old_level
                return
            if name == "br":
                buffer.append("\n")
            if el.text:
                buffer.append(el.text)
            for child in el:
                visit(child)
                if child.tail:
                    buffer.append(child.tail)
        if block:
            flush()
        kind, level = old_kind, old_level
    visit(body)
    flush()
