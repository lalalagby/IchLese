"""Synthetic PDF placements shared by converter and Electron acceptance."""
from pathlib import Path
import sys
from uuid import uuid4

from PIL import Image
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas


def make_sample(file, variant):
    pdf = canvas.Canvas(str(file), pagesize=(360, 420), invariant=True)
    image = Image.new("RGB", (32, 24), "red")
    image.paste("blue", (16, 0, 32, 24))
    if variant != "scan":
        pdf.drawString(30, 366, "First paragraph")
    if variant == "mixed":
        pdf.showPage()
    if variant != "text":
        y = 362 if variant == "overlap" else 260
        pdf.drawImage(ImageReader(image), 36, y, width=32, height=24)
    if variant not in ("scan", "mixed"):
        pdf.drawString(30, 200, "Last paragraph " + variant)
    pdf.showPage()
    if variant in ("mixed", "legacy"):
        pdf.drawString(30, 360, "Final page")
        pdf.showPage()
    pdf.save()


def test_order_and_visible_image_bytes(tmp_path):
    from main import convert
    for variant, layout in [("small", None), ("overlap", "original-pdf"), ("mixed", "original-pdf"),
                            ("text", None), ("scan", "rejected")]:
        source = tmp_path / (variant + ".pdf")
        make_sample(source, variant)
        result = convert({"book_id": str(uuid4()), "input_path": str(source)})
        if layout == "rejected":
            assert result["kind"] == "rejected" and "OCR" in result["reason"]
            continue
        content = result["content"]
        assert content.get("layout") == layout
        if variant == "small":
            before, image, after = content["document"]["children"]
            assert (before["text"], image["type"], after["text"]) == ("First paragraph", "image", "Last paragraph small")
            assert image["source_map"] == {"page": 1, "bbox": [36, 136, 68, 160]}
            resource, = content["resources"]
            assert resource["ref"] == image["ref"]
            with Image.open(tmp_path / "images" / Path(resource["path"]).name) as pixels:
                assert pixels.getpixel((8, 10)) == (255, 0, 0)
                assert pixels.getpixel((55, 10)) == (0, 0, 255)
        else:
            assert content["resources"] == []


def test_image_before_and_after_text_and_late_ambiguous_page(tmp_path):
    from main import convert
    source = tmp_path / "placements.pdf"
    for ambiguous in (False, True):
        pdf = canvas.Canvas(str(source), pagesize=(360, 420))
        image = ImageReader(Image.new("RGB", (12, 12), "blue"))
        pdf.drawImage(image, 30, 360, width=18, height=18)
        pdf.drawString(30, 290, "Middle text")
        pdf.drawImage(image, 30, 180, width=18, height=18)
        pdf.showPage()
        if ambiguous:
            pdf.drawImage(image, 30, 280, width=24, height=24)
            pdf.drawString(30, 285, "Overlapping text")
            pdf.showPage()
        pdf.save()
        content = convert({"input_path": str(source), "book_id": str(uuid4())})["content"]
        if ambiguous:
            assert content["layout"] == "original-pdf" and content["resources"] == []
        else:
            assert [n["type"] for n in content["document"]["children"]] == ["image", "paragraph", "image"]
            assert len(content["resources"]) == 2


def test_failed_second_page_render_keeps_original_without_partial_images(tmp_path, monkeypatch):
    from main import convert
    from pdfplumber.page import Page
    source = tmp_path / "render-failure.pdf"
    pdf = canvas.Canvas(str(source), pagesize=(360, 420))
    for i in range(2):
        pdf.drawString(30, 340, f"Page {i + 1}")
        pdf.drawImage(ImageReader(Image.new("RGB", (12, 12), "red")), 30, 280, width=24, height=24)
        pdf.showPage()
    pdf.save()
    render = Page.to_image

    def fail_second(page, **kwargs):
        if page.page_number == 2:
            raise RuntimeError("renderer unavailable")
        return render(page, **kwargs)

    monkeypatch.setattr(Page, "to_image", fail_second)
    content = convert({"input_path": str(source), "book_id": str(uuid4())})["content"]
    assert content["layout"] == "original-pdf" and content["pageCount"] == 2
    assert content["resources"] == [] and list(tmp_path.iterdir()) == [source]


if __name__ == "__main__":
    for name in ("small", "overlap", "mixed", "text", "scan", "legacy"):
        make_sample(Path(sys.argv[1]) / (name + ".pdf"), name)


def test_separated_vertical_bands_follow_page_order_for_every_drawing_order(tmp_path):
    from itertools import permutations
    from main import convert

    image = ImageReader(Image.new("RGB", (8, 8), "blue"))
    source = tmp_path / "bands.pdf"
    for order in permutations(("top", "picture", "bottom")):
        for x in (24, 60):
            pdf = canvas.Canvas(str(source), pagesize=(360, 420))
            for element in order:
                if element == "picture":
                    pdf.drawImage(image, x, 200, width=24, height=24)
                else:
                    pdf.drawString(24, 300 if element == "top" else 100, element)
            pdf.showPage()
            pdf.save()
            content = convert({"input_path": str(source), "book_id": str(uuid4())})["content"]
            assert [n.get("text", n["type"]) for n in content["document"]["children"]] == ["top", "image", "bottom"]
            assert len(content["resources"]) == 1


def test_page_geometry_survives_early_layout_decision(tmp_path):
    from itertools import permutations
    from main import convert

    sizes = ((360, 420), (600, 350), (275, 610))
    image = ImageReader(Image.new("RGB", (16, 16), "red"))
    for order in permutations(sizes):
        for original in (False, True):
            source = tmp_path / "geometry.pdf"
            pdf = canvas.Canvas(str(source), invariant=True)
            for index, size in enumerate(order):
                pdf.setPageSize(size)
                pdf.drawString(30, 200, "Page text")
                if original and index == 0:
                    pdf.drawImage(image, 32, 195, width=30, height=20)
                pdf.showPage()
            pdf.save()
            content = convert({"input_path": str(source), "book_id": str(uuid4())})["content"]
            assert content.get("layout") == ("original-pdf" if original else None)
            assert content["pageSizes"] == [list(size) for size in order]
            assert content["pageCount"] == len(order)

