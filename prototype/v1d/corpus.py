"""Generate the independent V1-D PDF scope-gate truth corpus."""
from pathlib import Path

from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas


CORPUS_DIR = Path(__file__).with_name("corpus_data")


def _canvas(name: str) -> canvas.Canvas:
    CORPUS_DIR.mkdir(parents=True, exist_ok=True)
    return canvas.Canvas(str(CORPUS_DIR / name), pagesize=letter, invariant=1)


def make_single_column() -> None:
    pdf = _canvas("single_column.pdf")
    pdf.setFont("Helvetica", 12)
    pdf.drawString(72, 680, "LINEAR FIRST")
    pdf.drawString(72, 640, "LINEAR SECOND")
    pdf.showPage()
    pdf.save()


def make_clear_two_column() -> None:
    pdf = _canvas("clear_two_column.pdf")
    pdf.setFont("Helvetica", 12)
    pdf.drawString(72, 680, "LEFT FIRST")
    pdf.drawString(72, 640, "LEFT SECOND")
    pdf.drawString(350, 680, "RIGHT FIRST")
    pdf.drawString(350, 640, "RIGHT SECOND")
    pdf.showPage()
    pdf.save()


def _draw_simple_two_column_table(pdf: canvas.Canvas) -> None:
    left, middle, right = 110, 306, 502
    bottom, row_one, row_two, top = 520, 570, 620, 670
    for x in (left, middle, right):
        pdf.line(x, bottom, x, top)
    for y in (bottom, row_one, row_two, top):
        pdf.line(left, y, right, y)
    pdf.setFont("Helvetica", 11)
    pdf.drawString(126, 640, "ITEM")
    pdf.drawString(322, 640, "VALUE")
    pdf.drawString(126, 590, "ALPHA")
    pdf.drawString(322, 590, "10")
    pdf.drawString(126, 540, "BETA")
    pdf.drawString(322, 540, "20")


def make_mixed_with_simple_table() -> None:
    pdf = _canvas("mixed_with_simple_table.pdf")
    pdf.setFont("Helvetica", 12)
    pdf.drawString(72, 680, "SUPPORTED PAGE CONTENT")
    pdf.showPage()
    _draw_simple_two_column_table(pdf)
    pdf.showPage()
    pdf.save()


def make_complex_multi_column_table() -> None:
    pdf = _canvas("complex_multi_column_table.pdf")
    pdf.setFont("Helvetica", 10)
    columns = (72, 180, 288, 396, 504)
    rows = (
        ("NAME", "Q1", "Q2", "Q3", "Q4"),
        ("ALPHA", "11", "12", "13", "14"),
        ("BETA", "21", "22", "23", "24"),
        ("GAMMA", "31", "32", "33", "34"),
    )
    for row_index, values in enumerate(rows):
        y = 680 - row_index * 32
        for x, value in zip(columns, values):
            pdf.drawString(x, y, value)
    pdf.showPage()
    pdf.save()


def make_block_diagram() -> None:
    pdf = _canvas("block_diagram.pdf")
    pdf.setLineWidth(1)
    pdf.rect(72, 560, 180, 80, stroke=1, fill=0)
    pdf.rect(360, 560, 180, 80, stroke=1, fill=0)
    pdf.line(252, 600, 360, 600)
    pdf.setFont("Helvetica", 12)
    pdf.drawCentredString(162, 596, "SOURCE BLOCK")
    pdf.drawCentredString(450, 596, "TARGET BLOCK")
    pdf.showPage()
    pdf.save()


def _diamond(pdf: canvas.Canvas, center_x: float, center_y: float) -> None:
    top = (center_x, center_y + 50)
    right = (center_x + 70, center_y)
    bottom = (center_x, center_y - 50)
    left = (center_x - 70, center_y)
    for start, end in (
        (top, right),
        (right, bottom),
        (bottom, left),
        (left, top),
    ):
        pdf.line(start[0], start[1], end[0], end[1])


def make_flowchart() -> None:
    pdf = _canvas("flowchart.pdf")
    _diamond(pdf, 180, 610)
    _diamond(pdf, 432, 610)
    pdf.line(250, 610, 362, 610)
    pdf.line(362, 610, 350, 618)
    pdf.line(362, 610, 350, 602)
    pdf.setFont("Helvetica", 11)
    pdf.drawCentredString(180, 606, "READY")
    pdf.drawCentredString(432, 606, "DONE")
    pdf.showPage()
    pdf.save()


def main() -> None:
    make_single_column()
    make_clear_two_column()
    make_mixed_with_simple_table()
    make_complex_multi_column_table()
    make_block_diagram()
    make_flowchart()


if __name__ == "__main__":
    main()
