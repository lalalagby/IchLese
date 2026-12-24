"""Regression tests for the twelve ordinary PDFs from the RC20 invariant audit."""
import io

import pytest
from pypdf import PdfReader, PdfWriter
from pypdf.generic import RectangleObject
from reportlab.pdfgen import canvas

from main import convert


def print_rows(pdf, xs, y, rows):
    for i, row in enumerate(rows):
        for x, text in zip(xs, row):
            pdf.drawString(x, y - i * 25, text)


def ruled(pdf, xs, ys):
    for x in xs:
        pdf.line(x, ys[0], x, ys[-1])
    for y in ys:
        pdf.line(xs[0], y, xs[-1], y)


def fixture(name, translation=(0, 0)):
    memory = io.BytesIO()
    pdf = canvas.Canvas(memory, pagesize=(400, 400), invariant=1)
    if translation != (0, 0):
        pdf.translate(*translation)
    pdf.setFont("Helvetica", 10)
    if name == "narrow":
        print_rows(pdf, [20, 53, 86], 330, [["ID", "Q1", "Q2"], ["A", "10", "20"], ["B", "30", "40"]])
    elif name == "two_tables":
        for y, label in [(330, "Region"), (145, "Product")]:
            print_rows(pdf, [20, 150, 280], y, [[label, "2024", "2025"], ["A", "10", "20"], ["B", "30", "40"]])
    elif name == "roster":
        ruled(pdf, [30, 270], [120, 160, 200, 240])
        pdf.line(150, 120, 150, 200)
        pdf.drawString(95, 218, "Shift roster")
        for y, a, b in [(178, "Alice", "Bob"), (138, "Team 1", "Team 2")]:
            pdf.drawString(40, y, a)
            pdf.drawString(160, y, b)
    elif name in ("offset_media", "cropped", "orphan"):
        if name == "orphan":
            pdf.drawString(150, 330, "Table 19 (continued)")
            pdf.drawString(150, 300, "Units in USD")
        ruled(pdf, [150, 250, 350], [100, 150, 200])
        for y, a, b in [(175, "Item", "Value"), (125, "Food", "20")]:
            pdf.drawString(160, y, a)
            pdf.drawString(260, y, b)
    elif name == "trend":
        pdf.drawString(30, 200, "Demand")
        pdf.line(30, 100, 90, 170)
        pdf.line(90, 170, 200, 80)
    else:
        for x, width in [(20, 80), (250, 70)]:
            if name == "four_lines":
                for a, b in [((x,140),(x+width,140)),((x+width,140),(x+width,160)),
                             ((x+width,160),(x,160)),((x,160),(x,140))]:
                    pdf.line(*a,*b)
            else:
                pdf.rect(x, 140, width, 20)
        if name == "word_order":
            pdf.drawString(25, 146, "DO")
            pdf.setFont("Helvetica", 16)
            pdf.drawString(52, 146, "NOT")
            pdf.setFont("Helvetica", 10)
        else:
            pdf.drawString(25, 145, "A")
        pdf.drawString(260, 145, "B")
        if name == "invisible":
            pdf.setStrokeAlpha(0)
        pdf.line(100, 150, 250, 150)
        if name == "wings":
            pdf.line(250, 150, 210, 120)
            pdf.line(250, 150, 210, 180)
        if name == "same_side":
            pdf.line(250, 150, 240, 150.05)
            pdf.line(250, 150, 240.1, 150.06)
    pdf.save()
    if name in ("offset_media", "cropped"):
        writer = PdfWriter()
        page = writer.add_page(PdfReader(memory).pages[0])
        if name == "offset_media":
            page.mediabox = RectangleObject([100, 0, 400, 400])
        else:
            page.cropbox = RectangleObject([0, 0, 125, 400])
        result = io.BytesIO()
        writer.write(result)
        return result.getvalue()
    return memory.getvalue()



@pytest.fixture(params=[(0, 0), (-4, 5), (5, -3), (7, 7)])
def translation(request):
    return request.param


def convert_fixture(tmp_path, name, translation):
    pdf = tmp_path / (name + ".pdf")
    pdf.write_bytes(fixture(name, translation))
    return convert({"input_path": str(pdf), "book_id": "00000000-0000-4000-8000-000000000001"})


@pytest.mark.parametrize("name,reason", [
    ("two_tables", "分隔"), ("orphan", "续表"), ("invisible", "透明"),
    ("same_side", "图"), ("trend", "图形"), ("cropped", "裁剪"),
])
def test_ambiguous_page_does_not_produce_content(tmp_path, name, reason, translation):
    result = convert_fixture(tmp_path, name, translation)
    assert result["kind"] == "rejected" and "content" not in result
    assert reason in result["reason"] and "第 1 页" in result["reason"]


@pytest.mark.parametrize("name,rows", [
    ("narrow", [["ID", "Q1", "Q2"], ["A", "10", "20"], ["B", "30", "40"]]),
    ("roster", [["Shift roster", "Shift roster"], ["Alice", "Bob"], ["Team 1", "Team 2"]]),
    ("offset_media", [["Item", "Value"], ["Food", "20"]]),
])
def test_table_records_remain_distinct(tmp_path, name, rows, translation):
    content = convert_fixture(tmp_path, name, translation)["content"]
    table, = content["document"]["children"]
    assert table["rows"] == rows
    assert table["source_map"]["page"] == 1
    if name == "offset_media":
        assert content["pageOrigins"] == [[100, 0]]
        assert content["pageSizes"] == [[300, 400]]
    else:
        assert "pageOrigins" not in content


@pytest.mark.parametrize("name,label,relation,bbox", [
    ("word_order", "DO NOT", "相连", [20, 240, 320, 260]),
    ("four_lines", "A", "相连", [20, 240, 320, 260]),
    ("wings", "A", "指向", [20, 220, 320, 280]),
])
def test_diagram_preserves_words_direction_and_visible_extents(tmp_path, name, label, relation, bbox, translation):
    content = convert_fixture(tmp_path, name, translation)["content"]
    nodes, links = content["document"]["children"]
    assert nodes["rows"][1:] == [["1", "矩形", label], ["2", "矩形", "B"]]
    assert links["rows"][1:] == [["1", relation, "2"]]
    dx, dy = translation
    left, top, right, bottom = bbox
    assert nodes["source_map"] == links["source_map"] == {
        "page": 1, "bbox": [left + dx, top - dy, right + dx, bottom - dy]
    }


@pytest.mark.parametrize("font_size", [5, 12, 29])
@pytest.mark.parametrize("dx", [0, 9, 24])
def test_bare_glyphs_preserve_word_geometry_and_graphics_fall_back(font_size, dx):
    import pdfplumber
    from pdf_converter import _plain_page_words

    data = io.BytesIO()
    pdf = canvas.Canvas(data, pagesize=(420, 500), invariant=1)
    for with_graphic in (False, True, False):
        pdf.setFont("Helvetica", font_size)
        for x, y, text in [(30, 410, "A  1"), (210, 410, "B  2"), (30, 350, "C  3")]:
            pdf.drawString(x + dx, y, text)
        if with_graphic:
            pdf.line(10, 9, 300, 9)
        pdf.showPage()
    pdf.save()
    with pdfplumber.open(data) as document:
        first, illustrated, last = document.pages
        for page in (first, last):
            expected = page.extract_words(use_text_flow=False, x_tolerance=2)
            assert [word["text"] for word in expected] == ["A", "1", "B", "2", "C", "3"]
            assert _plain_page_words(page) == expected
        assert _plain_page_words(illustrated) is None


@pytest.mark.parametrize("runs", [
    [(20, 300, " A   B "), (180, 300, "C"), (20, 280, "Final")],
    [(180, 300, "Right first"), (20, 300, "Left second")],
    [(20, 300, "One"), (50, 298, "Raised"), (20, 270, "Two")],
    [(20, 280, "Bottom first"), (20, 300, "Top second")],
    [(20, 300, "Café"), (20, 270, "Übung")],
])
def test_ordered_words_match_full_extractor_across_page_offsets(runs):
    import pdfplumber
    from pdf_converter import _plain_page_words

    data = io.BytesIO()
    pdf = canvas.Canvas(data, pagesize=(400, 410.125), invariant=1)
    for _ in range(2):
        for x, y, text in runs:
            pdf.drawString(x, y, text)
        pdf.showPage()
    pdf.save()
    with pdfplumber.open(data) as document:
        for page in document.pages:
            assert _plain_page_words(page) == page.extract_words(use_text_flow=False, x_tolerance=2)


def test_generated_ascii_glyph_spacing_matches_extractor():
    from random import Random
    from pdf_converter import _plain_page_words
    import pdfplumber

    rng = Random(48302)
    data = io.BytesIO()
    pdf = canvas.Canvas(data, pagesize=(850, 510.125), invariant=1)
    for _ in range(24):
        for row in range(4):
            size = rng.choice((7.5, 10, 12.25))
            pdf.setFont("Helvetica", size)
            x = 10.125
            for _ in range(8):
                token = "".join(rng.choices("ab 0-Z!?", k=rng.randint(1, 7)))
                pdf.drawString(x, 450 - row * 20, token)
                x += pdf.stringWidth(token, "Helvetica", size) + rng.choice((0, 1.999, 2, 2.001, 5))
        pdf.showPage()
    pdf.save()
    with pdfplumber.open(data) as document:
        for page in document.pages:
            assert _plain_page_words(page) == page.extract_words(use_text_flow=False, x_tolerance=2)


@pytest.mark.parametrize("variant", ["horizontal", "scaled", "spacing", "raised", "rotated", "form", "path"])
def test_horizontal_device_preserves_word_geometry_or_delegates(variant):
    import pdfplumber
    from pdf_converter import _plain_page_words

    pdf_bytes = io.BytesIO()
    pdf = canvas.Canvas(pdf_bytes, pagesize=(420, 503.125), invariant=1)
    for _ in range(2):
        if variant == "rotated":
            pdf.rotate(7)
        if variant == "form":
            pdf.beginForm(f"label{_}")
            pdf.drawString(30, 212, "nested words")
            pdf.endForm()
            pdf.doForm(f"label{_}")
        text = pdf.beginText(33.125, 399.625)
        text.setFont("Times-Roman", 10.125)
        if variant == "scaled":
            text.setHorizScale(83)
        if variant == "spacing":
            text.setCharSpace(2.125)
            text.setWordSpace(8.5)
        if variant == "raised":
            text.setRise(2.75)
        text.textOut("A 2 B")
        text.textOut("C 3 D")
        pdf.drawText(text)
        if variant == "path":
            pdf.line(3, 4, 25, 8)
        pdf.showPage()
    pdf.save()
    with pdfplumber.open(pdf_bytes) as document:
        for page in document.pages:
            words = _plain_page_words(page)
            if variant in ("form", "path"):
                assert words is None
            else:
                assert words == page.extract_words(use_text_flow=False, x_tolerance=2)
