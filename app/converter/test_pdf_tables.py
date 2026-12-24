"""Regression coverage for newly imported ruled PDFs through the converter entry point."""
from pathlib import Path
from uuid import uuid4

import pytest
from pypdf import PdfWriter
from reportlab.pdfgen import canvas

from main import convert


CORPUS = Path(__file__).resolve().parents[2] / "prototype/v1d/corpus_data"


def read_book(path):
    return convert({"input_path": str(path), "book_id": str(uuid4())})


def draw_page(path, variant="regular"):
    pdf = canvas.Canvas(str(path), pagesize=(360, 400))
    pdf.drawString(20, 365, "Before the table")
    for x in (40, 160, 280):
        pdf.line(x, 140, x, 200 if variant == "merged" and x == 160 else 260)
    for y in (140, 200, 260):
        pdf.line(40, y, 280, y)
    pdf.drawString(45, 239, "Two words")
    pdf.drawString(45, 218, "Second line")
    pdf.drawString(45, 167, "Total")
    pdf.drawString(165, 167, "42")
    if variant == "beside":
        pdf.drawString(285, 167, "SIDEBAR")
    if variant == "cross":
        pdf.drawString(154, 188, "straddles")
    pdf.drawString(20, 90, "After the table")
    pdf.save()


def test_table_preserves_all_cells_reading_order_and_source(tmp_path):
    path = tmp_path / "grid.pdf"
    draw_page(path)
    content = read_book(path)["content"]
    assert content["version"] == 2  # Table units support reading positions in v2.
    before, table, after = content["document"]["children"]
    assert before["text"] == "Before the table" and after["text"] == "After the table"
    assert table == {"type": "table", "rows": [["Two words\nSecond line", ""], ["Total", "42"]],
                     "source_map": {"page": 1, "bbox": [40, 140, 280, 260]}}
    assert content["identity"]["units"][1]["rows"] == table["rows"]
    assert read_book(path)["content"]["identity"] == content["identity"]


@pytest.mark.parametrize("variant", ["beside", "cross"])
def test_uncertain_grids_reject_with_page(tmp_path, variant):
    path = tmp_path / "ambiguous.pdf"
    draw_page(path, variant)
    result = read_book(path)
    assert result["kind"] == "rejected" and "第 1 页" in result["reason"]


@pytest.mark.parametrize("last,reason", [("extra_connector", "框图"), ("continued", "跨页")])
def test_later_ambiguity_rejects_entire_book(tmp_path, last, reason):
    writer = PdfWriter()
    sample = CORPUS / "mixed_with_simple_table.pdf"
    writer.append(str(sample))
    if last == "continued":
        writer.append(str(sample), pages=[1])
    else:
        invalid = tmp_path / "open-diagram.pdf"
        pdf = canvas.Canvas(str(invalid), pagesize=(400, 300))
        pdf.rect(40, 110, 80, 40)
        pdf.rect(220, 110, 80, 40)
        pdf.drawString(50, 125, "From")
        pdf.drawString(230, 125, "To")
        pdf.line(120, 130, 220, 130)
        pdf.line(160, 130, 170, 165)
        pdf.save()
        writer.append(str(invalid))
    path = tmp_path / "mixed.pdf"
    writer.write(str(path))
    result = read_book(path)
    assert result["kind"] == "rejected" and "content" not in result
    assert "第 3 页" in result["reason"] and reason in result["reason"]


@pytest.mark.parametrize("name,checksum", [
    ("clear_two_column", "9ce7370473211b521d5bb1e540e1a1508b5a8ed9225bbd307ae2659fb999d340"),
    ("single_column", "c2f71aaef942c4e76814bca7acfb1b1b12e42ba77cf5cf73eda903e802e38e37"),
])
def test_frozen_linear_pdf_identity(name, checksum):
    assert read_book(CORPUS / (name + ".pdf"))["content"]["identity"]["content_id"] == "sha256:" + checksum


def test_office_filled_strip_borders_with_empty_cell(tmp_path):
    pdf_file = tmp_path / "office-grid.pdf"
    pdf = canvas.Canvas(str(pdf_file), pagesize=(300, 300))
    for x in (40, 120, 200):
        pdf.rect(x - 0.25, 50, 0.5, 100, stroke=0, fill=1)
    for y in (50, 100, 150):
        pdf.rect(40, y - 0.25, 160, 0.5, stroke=0, fill=1)
    pdf.drawString(50, 120, "Year")
    pdf.drawString(135, 120, "Value")
    pdf.drawString(50, 70, "2026")
    pdf.save()
    table, = read_book(pdf_file)["content"]["document"]["children"]
    assert table["rows"] == [["Year", "Value"], ["2026", ""]]


@pytest.mark.parametrize("drawing_first", [True, False])
def test_unclassified_vector_page_in_a_table_book_is_never_skipped(tmp_path, drawing_first):
    drawing = tmp_path / "chart.pdf"
    pdf = canvas.Canvas(str(drawing))
    pdf.line(20, 40, 50, 75)
    pdf.line(50, 75, 90, 30)
    pdf.drawString(20, 20, "Trend")
    pdf.save()
    grid = CORPUS / "mixed_with_simple_table.pdf"
    writer = PdfWriter()
    for src in ([drawing, grid] if drawing_first else [grid, drawing]):
        writer.append(str(src))
    book = tmp_path / "book.pdf"
    writer.write(str(book))
    result = read_book(book)
    assert result["kind"] == "rejected" and "content" not in result
    assert ("第 1 页" if drawing_first else "第 3 页") in result["reason"]

def test_borderless_numeric_table_preserves_four_rows_and_five_columns():
    table, = read_book(CORPUS / "complex_multi_column_table.pdf")["content"]["document"]["children"]
    assert table["type"] == "table"
    assert table["rows"] == [["NAME", "Q1", "Q2", "Q3", "Q4"], ["ALPHA", "11", "12", "13", "14"],
                             ["BETA", "21", "22", "23", "24"], ["GAMMA", "31", "32", "33", "34"]]
    assert table["source_map"]["page"] == 1


@pytest.mark.parametrize("name,kinds,labels,edge", [
    ("block_diagram", ["block","block"], ["SOURCE BLOCK","TARGET BLOCK"], (0,1,False)),
    ("flowchart", ["decision","decision"], ["READY","DONE"], (0,1,True)),
])
def test_diagram_connections_are_read_from_paths(name,kinds,labels,edge):
    import pdfplumber
    from pdf_diagram import diagram_structure
    with pdfplumber.open(CORPUS / (name + ".pdf")) as pdf:
        nodes, links = diagram_structure(pdf.pages[0])
    assert [node[0] for node in nodes] == kinds
    assert [node[1] for node in nodes] == labels
    assert links == [edge]
    node_table, edge_table = read_book(CORPUS / (name + ".pdf"))["content"]["document"]["children"]
    assert [row[2] for row in node_table["rows"][1:]] == labels
    assert edge_table["rows"][1:] == [["1", "指向" if edge[2] else "相连", "2"]]
    assert node_table["source_map"] == edge_table["source_map"]
    assert node_table["source_map"]["page"] == 1


def test_horizontal_and_vertical_cell_spans_and_partial_boundary():
    from pdf_converter import AmbiguousTable, _cell_spans

    # A spans two columns in the first row. C spans two rows in the last column.
    vertical = {0: [(0, 30)], 10: [(10, 30)], 20: [(0, 30)], 30: [(0, 30)]}
    horizontal = {0: [(0, 30)], 10: [(0, 20)], 20: [(0, 30)], 30: [(0, 30)]}
    assert _cell_spans(vertical, horizontal) == [
        (0, 0, 1, 2), (0, 2, 2, 3), (1, 0, 2, 1), (1, 1, 2, 2),
        (2, 0, 3, 1), (2, 1, 3, 2), (2, 2, 3, 3),
    ]
    horizontal[10] = [(0, 15)]
    with pytest.raises(AmbiguousTable):
        _cell_spans(vertical, horizontal)


@pytest.mark.parametrize("first,second,header,expected", [
    ("Table 1: Sales", "Table 1 (continued)", ["Item", "Value"], True),
    ("表 2（续）", "表 2（续表）", ["Item", "Value"], True),
    ("Table 1", "Table 2 (continued)", ["Item", "Value"], False),
    ("Table 1", "Table 1", ["Item", "Value"], False),
    ("Table 1", "Table 1 (continued)", ["Value", "Item"], False),
    ("", "", ["Item", "Value"], False),
])
def test_identify_continuation(first, second, header, expected):
    from pdf_converter import _is_continuation
    assert _is_continuation(first, second, ["Item", "Value"], header) is expected


def draw_sales(page, caption, amount):
    page.drawString(20, 365, caption)
    for x in (20, 100, 180):
        page.line(x, 200, x, 280)
    for y in (200, 240, 280):
        page.line(20, y, 180, y)
    for x, y, text in [(25, 255, "Item"), (105, 255, "Value"), (25, 215, "A"), (105, 215, amount)]:
        page.drawString(x, y, text)
    page.showPage()


def test_three_continued_pages_keep_their_own_sources_and_values(tmp_path):
    path = tmp_path / "sales.pdf"
    pdf = canvas.Canvas(str(path), pagesize=(360, 400))
    captions = ["Table 1: Sales", "Table 1 (continued)", "Table 1 (continued)"]
    for i, caption in enumerate(captions, 1):
        draw_sales(pdf, caption, str(i))
    pdf.save()
    content = read_book(path)["content"]
    children = content["document"]["children"]
    assert [n["text"] for n in children[::2]] == captions
    for i, grid in enumerate(children[1::2], 1):
        assert grid["rows"] == [["Item", "Value"], ["A", str(i)]]
        assert grid["source_map"] == {"page": i, "bbox": [20, 120, 180, 200]}


def test_mismatched_continuation_rejects_whole_book(tmp_path):
    path = tmp_path / "different.pdf"
    pdf = canvas.Canvas(str(path), pagesize=(360, 400))
    draw_sales(pdf, "Table 1", "1")
    draw_sales(pdf, "Table 2 (continued)", "2")
    pdf.save()
    result = read_book(path)
    assert result["kind"] == "rejected" and "第 2 页" in result["reason"]


def draw_grouped(path):
    pdf = canvas.Canvas(str(path), pagesize=(360, 400))
    for x in (20, 110, 310):
        pdf.line(x, 100, x, 300)
    pdf.line(210, 100, 210, 250)
    for y in (100, 200, 300):
        pdf.line(20, y, 310, y)
    pdf.line(110, 250, 310, 250)
    pdf.line(110, 150, 310, 150)
    for x, y, value in [(30, 243, "Group"), (180, 273, "Annual sales"), (120, 223, "East"),
                        (220, 223, "West"), (30, 143, "Retail"), (120, 173, "12"),
                        (220, 173, "17"), (120, 123, "18"), (220, 123, "21")]:
        pdf.drawString(x, y, value)
    pdf.save()


def test_merged_headers_and_vertical_data_values(tmp_path):
    path = tmp_path / "grouped.pdf"
    draw_grouped(path)
    table, = read_book(path)["content"]["document"]["children"]
    assert table["rows"] == [["Group", "Annual sales / East", "Annual sales / West"],
                             ["Retail", "12", "17"], ["Retail", "18", "21"]]
    assert table["source_map"] == {"page": 1, "bbox": [20, 100, 310, 300]}
