from pathlib import Path
from zipfile import ZipFile
from main import convert


def test_reading_order_counts_each_use_of_a_chapter(tmp_path, monkeypatch):
    import epub_converter

    source = tmp_path / "repeated.epub"
    chapter = "<html><body><p>abc</p></body></html>"
    with ZipFile(source, "w") as archive:
        archive.writestr("META-INF/container.xml", '<container><rootfile full-path="book.opf"/></container>')
        archive.writestr("book.opf", '<package version="3.0"><manifest><item id="c" href="c.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c"/><itemref idref="c"/></spine></package>')
        archive.writestr("c.xhtml", chapter)
    monkeypatch.setattr(epub_converter, "EXPANDED_BYTES", len(chapter))
    result = convert({"input_path": str(source), "book_id": "book"})
    assert result["kind"] == "rejected" and "累计" in result["reason"]


def test_inline_fragment_does_not_split_paragraph_or_lose_svg(tmp_path):
    source = tmp_path / "inline.epub"
    with ZipFile(source,"w") as z:
        z.writestr("META-INF/container.xml", '<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>')
        z.writestr("book.opf", '<package version="3.0"><metadata><title>正文</title></metadata><manifest><item id="body" href="c.xhtml" media-type="application/xhtml+xml"/><item id="nav" href="toc.xhtml" properties="nav"/></manifest><spine><itemref idref="body"/></spine></package>')
        z.writestr("toc.xhtml", '<html><body><nav role="doc-toc"><ol><li><a href="c.xhtml#first">一</a></li><li><a href="c.xhtml#second">二</a></li></ol></nav></body></html>')
        z.writestr("c.xhtml", '<html><body><p id="first">甲😀 <span id="second">第二处</span></p><svg xmlns="http://www.w3.org/2000/svg" width="12" height="16"><rect width="12" height="16" fill="red"/></svg></body></html>')
    result = convert({"input_path":str(source),"book_id":"book"})
    assert result["kind"] == "preview"
    content = result["content"]
    assert content["document"]["children"][0]["text"] == "甲😀 第二处"
    first, second = content["outline"]
    assert first["unitId"] == second["unitId"] and second["offset"] == 3
    resource, = content["resources"]
    assert resource["mime"] == "image/svg+xml"
    assert b"<rect" in (tmp_path / "images" / Path(resource["path"]).name).read_bytes()
