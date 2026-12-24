"""Generate deterministic V1-E DOCX truth fixtures."""
from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
from zipfile import ZIP_STORED, ZipFile, ZipInfo

from docx import Document
from docx.oxml import OxmlElement
from docx.oxml.ns import qn


CORPUS_DIR = Path(__file__).with_name("corpus_data")
REVISION_TAGS = (
    "ins",
    "del",
    "rPrChange",
    "pPrChange",
    "moveFrom",
    "moveTo",
)
FIXED_TIME = datetime(2026, 8, 29, tzinfo=timezone.utc)


def _normalize_package(path: Path) -> None:
    with ZipFile(path) as source:
        entries = [(info.filename, source.read(info.filename)) for info in source.infolist()]
    # Keep the indexed bytes independent of the platform and the DEFLATE encoder.
    with ZipFile(path, "w") as target:
        for name, data in sorted(entries):
            info = ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            info.create_system = 0
            info.compress_type = ZIP_STORED
            info.external_attr = 0o600 << 16
            target.writestr(info, data)


def make_structure_truth(path: Path) -> None:
    doc = Document()
    doc.core_properties.created = FIXED_TIME
    doc.core_properties.modified = FIXED_TIME
    doc.add_paragraph("规范化结构真值", style="Title")
    doc.add_heading("第一章 列表", level=1)
    doc.add_paragraph("开场正文")
    doc.add_paragraph("无序一", style="List Bullet")
    doc.add_paragraph("无序二", style="List Bullet")
    doc.add_paragraph("有序一", style="List Number")
    doc.add_paragraph("有序二", style="List Number")
    doc.add_paragraph("正文中断")
    doc.add_paragraph("中断后无序一", style="List Bullet")
    doc.add_paragraph("中断后无序二", style="List Bullet")
    doc.add_paragraph("编号实例一", style="List Number")
    doc.add_paragraph("编号实例二", style="List Number 2")
    doc.add_paragraph("", style="Title")
    doc.add_paragraph("第二个 Title 段落", style="Title")
    doc.save(path)
    _normalize_package(path)


def _append_revision(paragraph, tag: str) -> None:
    revision = OxmlElement(f"w:{tag}")
    revision.set(qn("w:id"), "101")
    revision.set(qn("w:author"), "V1-E truth fixture")
    revision.set(qn("w:date"), "2026-08-29T00:00:00Z")

    if tag == "ins":
        run = OxmlElement("w:r")
        text = OxmlElement("w:t")
        text.text = "插入文本"
        run.append(text)
        revision.append(run)
        paragraph._p.append(revision)
    elif tag == "del":
        run = OxmlElement("w:r")
        text = OxmlElement("w:delText")
        text.text = "删除文本"
        run.append(text)
        revision.append(run)
        paragraph._p.append(revision)
    elif tag == "rPrChange":
        old_properties = OxmlElement("w:rPr")
        old_properties.append(OxmlElement("w:b"))
        revision.append(old_properties)
        paragraph.runs[0]._r.get_or_add_rPr().append(revision)
    elif tag == "pPrChange":
        old_properties = OxmlElement("w:pPr")
        old_properties.append(OxmlElement("w:keepNext"))
        revision.append(old_properties)
        paragraph._p.get_or_add_pPr().append(revision)
    elif tag in {"moveFrom", "moveTo"}:
        move_name = f"move-{tag}"
        for kind, range_id, change_id, text_value in (
            ("moveTo", "201", "202", "移动目标文本"),
            ("moveFrom", "203", "204", "移动源文本"),
        ):
            range_start = OxmlElement(f"w:{kind}RangeStart")
            range_start.set(qn("w:id"), range_id)
            range_start.set(qn("w:name"), move_name)
            range_start.set(qn("w:author"), "V1-E truth fixture")
            range_start.set(qn("w:date"), "2026-08-29T00:00:00Z")
            paragraph._p.append(range_start)

            move = OxmlElement(f"w:{kind}")
            move.set(qn("w:id"), change_id)
            move.set(qn("w:author"), "V1-E truth fixture")
            move.set(qn("w:date"), "2026-08-29T00:00:00Z")
            run = OxmlElement("w:r")
            text = OxmlElement("w:t")
            text.text = text_value
            run.append(text)
            move.append(run)
            paragraph._p.append(move)

            range_end = OxmlElement(f"w:{kind}RangeEnd")
            range_end.set(qn("w:id"), range_id)
            paragraph._p.append(range_end)
    else:
        raise ValueError(f"unsupported revision tag: {tag}")


def make_revision_truth(path: Path, tag: str) -> None:
    doc = Document()
    doc.core_properties.created = FIXED_TIME
    doc.core_properties.modified = FIXED_TIME
    paragraph = doc.add_paragraph("保留文本")
    _append_revision(paragraph, tag)
    doc.save(path)
    _normalize_package(path)


def main() -> None:
    CORPUS_DIR.mkdir(parents=True, exist_ok=True)
    make_structure_truth(CORPUS_DIR / "structure_truth.docx")
    for tag in REVISION_TAGS:
        make_revision_truth(CORPUS_DIR / f"revision_{tag}.docx", tag)


if __name__ == "__main__":
    main()
