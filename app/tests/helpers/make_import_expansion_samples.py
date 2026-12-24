"""Create the isolated import-expansion acceptance books and independent image oracles."""
import argparse
from contextlib import contextmanager
from io import BytesIO
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile

from docx import Document
from docx.shared import Inches
from docx.oxml import parse_xml
from PIL import Image
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas


@contextmanager
def stable_zip(target):
    # ZIP timestamps would otherwise give identical fixture content different book fingerprints.
    raw = BytesIO()
    yield raw
    with ZipFile(raw) as source, ZipFile(target, "x") as result:
        for item in source.infolist():
            data = source.read(item)
            item.date_time = (2026, 1, 1, 0, 0, 0)
            result.writestr(item, data)


def make_png(color):
    data = BytesIO()
    Image.new("RGB", (24, 16), color).save(data, "PNG")
    return data.getvalue()


def make_docx(target, red, blue):
    book = Document()
    book.add_heading("Table fixture", level=1)
    table = book.add_table(1, 2)
    left, right = [cell.paragraphs[0] for cell in table.rows[0].cells]
    left.add_run("Left before")
    left.add_run().add_picture(BytesIO(red), width=Inches(0.5))
    left.add_run("left after")
    right.add_run().add_picture(BytesIO(red), width=Inches(0.5))
    right.add_run("Right middle")
    right.add_run().add_picture(BytesIO(blue), width=Inches(0.5))
    book.add_table(1, 1).cell(0, 0).text = "Plain cell"
    with stable_zip(target) as raw:
        book.save(raw)


def make_unsupported_docx(target):
    book = Document()
    cells = book.add_table(1, 2).rows[0].cells
    cells[0].text = "Supported"
    cells[1].text = "Before vector"
    run = cells[1].paragraphs[0].add_run()
    run._r.append(parse_xml('<w:pict xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:v="urn:schemas-microsoft-com:vml"><v:oval style="width:30pt;height:20pt" fillcolor="red"/></w:pict>'))
    with stable_zip(target) as raw:
        book.save(raw)


def make_pdf(target, red, navigation=True):
    # PDF uses bottom-left coordinates. The two XYZ targets are 90 and 440 from top.
    pdf = canvas.Canvas(str(target), pagesize=(600, 800), invariant=1)
    pdf.setTitle("Illustrated route")
    for label, y in [("First section", 710), ("Second section", 360)]:
        if navigation:
            pdf.bookmarkPage(label, fit="XYZ", left=72, top=y, zoom=0)
            pdf.addOutlineEntry(label, label, level=0)
        pdf.drawString(72, y - 12, label)
    # This fixture exercises original-page navigation with a wide illustration.
    pdf.drawImage(ImageReader(BytesIO(red)), 72, 535, width=360, height=80)
    pdf.drawString(72, 517, "Figure 1. Red sample")
    pdf.showPage()
    pdf.drawString(72, 708, "Second page body")
    pdf.showPage()
    pdf.save()


def make_epub(target, version, red, blue, *, drm=False, fixed=False, navigation=True, named=True, inline=False):
    base = "OEBPS/"
    toc = "nav.xhtml" if version == 3 else "toc.ncx"
    nav_item = ('<item id="toc" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'
                if version == 3 else '<item id="toc" href="toc.ncx" media-type="application/x-dtbncx+xml"/>')
    if not navigation:
        nav_item = ""
    title = '<dc:title>Inside edition '+str(version)+'</dc:title>' if named else ""
    metadata = '<meta property="rendition:layout">pre-paginated</meta>' if fixed else ""
    spine = ' toc="toc"' if version == 2 and navigation else ""
    manifest = ""
    for item in ["A", "B"]:
        manifest += f'<item id="ch{item}" href="{item}/chapter.xhtml" media-type="application/xhtml+xml"/>'
        manifest += f'<item id="im{item}" href="{item}/images/cover.png" media-type="image/png"/>'
    opf = (f'<package xmlns="http://www.idpf.org/2007/opf" version="{version}.0" unique-identifier="uid">'
           '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">'
           f'<dc:identifier id="uid">urn:test:edition-{version}</dc:identifier><dc:language>en</dc:language>{title}{metadata}'
           + ('<meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>' if version == 3 else '')
           + f'</metadata><manifest>{manifest}{nav_item}</manifest><spine{spine}>'
           '<itemref idref="chB"/><itemref idref="chA"/></spine></package>')
    with stable_zip(target) as raw, ZipFile(raw, "w", compression=ZIP_DEFLATED) as z:
        z.writestr("mimetype", "application/epub+zip", ZIP_STORED)
        z.writestr("META-INF/container.xml", '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>')
        z.writestr(base+"content.opf", opf)
        for item, image in [("A", red), ("B", blue)]:
            before = '<p>😀 <span id="first">X</span> / <span id="second">Y</span></p>' if inline else f'<p>{item} before</p>'
            z.writestr(base+item+"/chapter.xhtml", f'<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Shared heading</title></head><body><p>{item} lead</p><h2 id="anchor">Shared heading</h2>{before}<img src="images/cover.png" alt="{item}"/><p>{item} after</p></body></html>')
            z.writestr(base+item+"/images/cover.png", image)
        if navigation:
            if version == 3:
                nav = '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc"><ol><li><a href="B/chapter.xhtml#anchor">Shared heading</a><ol><li><a href="A/chapter.xhtml#anchor">Shared heading</a></li></ol></li></ol></nav></body></html>'
            else:
                nav = '<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head><meta name="dtb:uid" content="urn:test:edition-2"/></head><docTitle><text>Inside edition 2</text></docTitle><navMap><navPoint id="b" playOrder="1"><navLabel><text>Shared heading</text></navLabel><content src="B/chapter.xhtml#anchor"/><navPoint id="a" playOrder="2"><navLabel><text>Shared heading</text></navLabel><content src="A/chapter.xhtml#anchor"/></navPoint></navPoint></navMap></ncx>'
            if inline:
                nav = nav.replace("B/chapter.xhtml#anchor","B/chapter.xhtml#first").replace("A/chapter.xhtml#anchor","B/chapter.xhtml#second")
            z.writestr(base+toc, nav)
        if drm:
            z.writestr("META-INF/encryption.xml", '<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><EncryptedData xmlns="http://www.w3.org/2001/04/xmlenc#"><EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/><CipherData><CipherReference URI="OEBPS/A/chapter.xhtml"/></CipherData></EncryptedData></encryption>')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("target", type=Path, help="New, dedicated fixture directory")
    out = parser.parse_args().target
    out.mkdir(parents=True, exist_ok=False)
    red, blue = make_png("#cc3311"), make_png("#2244ee")
    (out/"red.png").write_bytes(red)
    (out/"blue.png").write_bytes(blue)
    make_docx(out/"cell-images.docx", red, blue)
    make_unsupported_docx(out/"cell-vector.docx")
    make_pdf(out/"illustrated.pdf", red)
    make_pdf(out/"illustrated-no-outline.pdf", red, navigation=False)
    for v in (2, 3):
        make_epub(out/f"edition-{v}.epub", v, red, blue)
    make_epub(out/"inline-fragments.epub", 3, red, blue, inline=True)
    make_epub(out/"fallback.epub", 3, red, blue, named=False, navigation=False)
    make_epub(out/"rights.epub", 3, red, blue, drm=True)
    make_epub(out/"fixed.epub", 3, red, blue, fixed=True)
    print(out.resolve())


if __name__ == "__main__":
    main()
