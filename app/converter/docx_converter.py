"""DOCX conversion preserving the validated V1-E rules."""
from __future__ import annotations

from docx.oxml.ns import qn

from conversion_result import ConversionResult
from docx_structure import _list_key, read_document



def table_cell(cell, location, warnings):
    # Keep the historical string representation for ordinary cells (and their identity).
    if not cell._tc.xpath(".//a:blip|.//w:pict|.//w:drawing|.//w:object"):
        return cell.text
    pieces = []
    paragraphs = cell.paragraphs
    handled = set()
    for i, paragraph in enumerate(paragraphs):
        if i:
            pieces.append("\n")
        for part in paragraph._p.iter():
            if part.tag == qn("w:t"):
                pieces.append(part.text or "")
            elif part.tag in (qn("w:tab"), qn("w:br")):
                pieces.append("\t" if part.tag == qn("w:tab") else "\n")
            elif part.tag == qn("a:blip"):
                relation = cell.part.rels.get(part.get(qn("r:embed")))
                if relation is None or relation.is_external:
                    raise ValueError(f"{location}的图片未嵌入，无法完整导入。")
                handled.add(part)
                pieces.append({"ref": relation.target_ref})
    for shape in cell._tc.xpath(".//w:pict|.//w:object|.//w:drawing"):
        if not any(part in handled for part in shape.iter()):
            warnings.append(f"{location}含不支持的图形，阅读正文中无法显示，请核对原件。")
            break
    if any(isinstance(piece, dict) for piece in pieces):
        return pieces
    return cell.text


def _image_nodes(para, doc, blips):
    style = para.style.name if para.style else ""
    style_id = para.style.style_id if para.style else ""
    list_key = _list_key(para, doc)
    if style_id == "Title" or style.startswith("Heading ") or list_key is not None:
        raise ValueError("文档的标题或列表项中含行内图片，当前无法完整保留结构。请将图片移至独立普通段落后再导入。")
    text = []
    for part in para._p.iter():
        if part.tag == qn("w:t"):
            text.append(part.text or "")
        elif part.tag == qn("w:tab"):
            text.append("\t")
        elif part.tag == qn("w:br"):
            text.append("\n")
        elif part.tag == qn("a:blip"):
            if text:
                yield {"type": "paragraph", "text": "".join(text)}
                text = []
            embed = part.get(qn("r:embed"))
            relation = doc.part.rels.get(embed)
            if relation is None or relation.is_external:
                raise ValueError("文档含无法读取的外部图片，请先嵌入图片后再导入。")
            yield {"type": "image", "ref": relation.target_ref}
    if text:
        yield {"type": "paragraph", "text": "".join(text)}


def _table_rows(table, number, warnings):
    return [[table_cell(cell, f"表 {number} 第 {i} 行第 {j} 列", warnings)
             for j, cell in enumerate(row.cells, 1)] for i, row in enumerate(table.rows, 1)]


def convert(input_path: str) -> ConversionResult:
    return read_document(input_path, ConversionResult, _image_nodes, _table_rows)
