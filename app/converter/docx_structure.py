"""Word body order, revision gate and numbering shared by both DOCX readers."""
from __future__ import annotations

from zipfile import BadZipFile, ZipFile

from docx import Document
from docx.opc.exceptions import PackageNotFoundError
from docx.oxml.ns import qn
from docx.table import Table
from docx.text.paragraph import Paragraph
from lxml import etree


ORDERED_NUMBER_FORMATS = {
    "decimal",
    "decimalZero",
    "upperRoman",
    "lowerRoman",
    "upperLetter",
    "lowerLetter",
    "ordinal",
    "cardinalText",
    "ordinalText",
}
UNSUPPORTED_LIST_REASON = "文档含无法可靠解析的列表编号，超出当前 DOCX 规范化范围。"
REVISION_REASON = "文档含未接受的修订记录，请先在 Word 中接受或拒绝全部修订后再导入。"
UNREADABLE_DOCX_REASON = "无法读取 DOCX 文档，请确认文件完整且格式正确。"
WORDPROCESSINGML_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
REVISION_TAGS = tuple(f"{{{WORDPROCESSINGML_NS}}}{tag}" for tag in
                      ("ins", "del", "rPrChange", "pPrChange", "moveFrom", "moveTo"))


def _effective_num_pr(paragraph: Paragraph):
    paragraph_properties = paragraph._p.pPr
    if paragraph_properties is not None and paragraph_properties.numPr is not None:
        return paragraph_properties.numPr

    style = paragraph.style
    seen = set()
    while style is not None and style.style_id not in seen:
        seen.add(style.style_id)
        style_properties = style.element.pPr
        if style_properties is not None and style_properties.numPr is not None:
            return style_properties.numPr
        style = style.base_style
    return None


def _number_format(doc, num_id: int, level: int) -> str | None:
    numbering = doc.part.numbering_part.element
    num = numbering.find(f"{qn('w:num')}[@{qn('w:numId')}='{num_id}']")
    if num is None:
        return None
    override = num.find(f"{qn('w:lvlOverride')}[@{qn('w:ilvl')}='{level}']/{qn('w:lvl')}/{qn('w:numFmt')}")
    if override is not None:
        return override.get(qn("w:val"))
    abstract_id = num.find(qn("w:abstractNumId"))
    if abstract_id is None:
        return None
    abstract = next(
        (
            element
            for element in numbering.findall(qn("w:abstractNum"))
            if element.get(qn("w:abstractNumId")) == abstract_id.get(qn("w:val"))
        ),
        None,
    )
    if abstract is None:
        return None
    list_level = next(
        (
            element
            for element in abstract.findall(qn("w:lvl"))
            if element.get(qn("w:ilvl")) == str(level)
        ),
        None,
    )
    if list_level is None:
        return None
    number_format = list_level.find(qn("w:numFmt"))
    return number_format.get(qn("w:val")) if number_format is not None else None


def _list_key(paragraph: Paragraph, doc) -> tuple[bool, int, int] | None:
    num_pr = _effective_num_pr(paragraph)
    if num_pr is None or num_pr.numId is None:
        return None
    num_id = int(num_pr.numId.val)
    if num_id == 0:
        return None
    level = int(num_pr.ilvl.val) if num_pr.ilvl is not None else 0
    number_format = _number_format(doc, num_id, level)
    if number_format == "bullet":
        return False, num_id, level
    if number_format in ORDERED_NUMBER_FORMATS:
        return True, num_id, level
    raise ValueError(UNSUPPORTED_LIST_REASON)


def _contains_unaccepted_revision(input_path: str) -> bool:
    with ZipFile(input_path) as package:
        for name in package.namelist():
            if not (name.startswith("word/") and name.endswith(".xml")):
                continue
            root = etree.fromstring(package.read(name))
            if next(root.iter(*REVISION_TAGS), None) is not None:
                return True
    return False


def read_document(input_path, result_type, image_nodes, table_rows):
    try:
        if _contains_unaccepted_revision(input_path):
            return result_type(rejected=True, reason=REVISION_REASON)
        doc = Document(input_path)
    except (BadZipFile, KeyError, PackageNotFoundError, etree.XMLSyntaxError):
        return result_type(rejected=True, reason=UNREADABLE_DOCX_REASON)
    body = doc.element.body
    children = []
    active_list_key = None
    warnings = []
    table_number = 0
    for element in body:
        if element.tag == qn("w:p"):
            para = Paragraph(element, doc)
            blips = element.findall(".//" + qn("a:blip"))
            if blips:
                active_list_key = None
                try:
                    children.extend(image_nodes(para, doc, blips))
                except ValueError as error:
                    return result_type(rejected=True, reason=str(error))
                continue
            style = para.style.name if para.style else ""
            style_id = para.style.style_id if para.style else ""
            if style_id == "Title":
                active_list_key = None
                if para.text:
                    children.append({"type": "title", "text": para.text})
                continue
            if style.startswith("Heading "):
                active_list_key = None
                level = int(style.split()[-1])
                children.append({"type": "heading", "level": level, "text": para.text})
                continue
            try:
                list_key = _list_key(para, doc)
            except ValueError as error:
                return result_type(rejected=True, reason=str(error))
            if list_key is not None:
                ordered = list_key[0]
                if active_list_key == list_key:
                    children[-1]["items"].append(para.text)
                else:
                    children.append({"type": "list", "ordered": ordered, "items": [para.text]})
                active_list_key = list_key
            else:
                active_list_key = None
                children.append({"type": "paragraph", "text": para.text})
        elif element.tag == qn("w:tbl"):
            active_list_key = None
            table = Table(element, doc)
            table_number += 1
            try:
                rows = table_rows(table, table_number, warnings)
            except ValueError as error:
                return result_type(rejected=True, reason=str(error))
            children.append({"type": "table", "rows": rows})
    return result_type(content={"type": "document", "children": children}, warnings=warnings)
