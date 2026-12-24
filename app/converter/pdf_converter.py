"""Convert supported text, tables and vector diagrams, or select the original-page mode."""
from __future__ import annotations

from contextlib import closing
from dataclasses import dataclass, field
from pathlib import Path

from bisect import bisect_right
from collections import defaultdict
import math
from statistics import median
import re
import pdfplumber
from pdfminer.pdfdevice import PDFTextDevice
from pdfminer.pdfinterp import PDFPageInterpreter
from pdfminer.pdffont import PDFSimpleFont, PDFUnicodeNotDefined
from pdfminer.layout import LTChar
from pdfminer.pdftypes import resolve1
from pypdf import PdfReader

from pdf_diagram import diagram_structure

from pdf_layout import (
    extract_lines,
    order_lines,
    paragraph_node,
    has_table_grid,
    has_connected_blocks,
    has_closed_diagonal_shape,
)


@dataclass
class ConversionResult:
    content: dict | None = None
    layout: str | None = None
    destinations: list = field(default_factory=list)
    page_sizes: list = field(default_factory=list)
    page_origins: list = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    rejected: bool = False
    reason: str | None = None
    may_have_outline: bool = True


class AmbiguousTable(ValueError):
    """The page resembles a table but cannot be converted losslessly."""


def _continuous(segments, start, end):
    # Allow for coordinate rounding when adjacent cell borders meet.
    cursor = start
    for lo, hi in sorted(segments):
        if lo > cursor + 0.1 or lo < start - 0.75 or hi > end + 0.75:
            return False
        cursor = max(cursor, hi)
    return cursor >= end - 0.1


def _grid_segments(page):
    vertical, horizontal = defaultdict(list), defaultdict(list)
    extra_graphics = bool(page.curves)
    for edge in page.lines + page.rect_edges:
        if not edge.get("stroke"):
            continue
        x0, top, x1, bottom = (round(edge[k], 3) for k in ("x0", "top", "x1", "bottom"))
        if x0 == x1 and top < bottom:
            vertical[x0].append((top, bottom))
        elif top == bottom and x0 < x1:
            horizontal[top].append((x0, x1))
        else:
            extra_graphics = True

    # Office PDFs also paint borders as narrow filled strips and square junctions.
    for rect in page.rects:
        if not rect["fill"]:
            continue
        if rect["width"] <= 1:
            x = round((rect["x0"] + rect["x1"]) / 2, 3)
            vertical[x].append((rect["top"], rect["bottom"]))
        if rect["height"] <= 1:
            y = round((rect["top"] + rect["bottom"]) / 2, 3)
            horizontal[y].append((rect["x0"], rect["x1"]))
        if min(rect["width"], rect["height"]) > 1:
            extra_graphics = True
    return vertical, horizontal, extra_graphics


def _edge_coverage(positions, borders, lo, hi):
    """Map a grid axis to covered intervals. A partially drawn side is ambiguous."""
    coverage = []
    for coordinate in positions:
        spans = [(max(a, lo), min(b, hi)) for a, b in borders[coordinate]
                 if min(b, hi) - max(a, lo) > 0.1]
        if spans and not _continuous(spans, lo, hi):
            raise AmbiguousTable("单元格边框只覆盖部分区间。")
        coverage.append(bool(spans))
    return coverage


def _cell_spans(vertical, horizontal):
    """Return rectangular cell bounds by row/column index, including merged cells."""
    xs, ys = sorted(vertical), sorted(horizontal)
    if not all(_continuous(vertical[x], ys[0], ys[-1]) for x in (xs[0], xs[-1])) or not all(
            _continuous(horizontal[y], xs[0], xs[-1]) for y in (ys[0], ys[-1])):
        raise AmbiguousTable("表格外框不完整。")
    active = {}
    cells = []
    for row, (top, bottom) in enumerate(zip(ys, ys[1:])):
        sides = _edge_coverage(xs, vertical, top, bottom)
        divisions = [index for index, present in enumerate(sides) if present]
        # Intersect this row with the horizontal separators above it.
        above = [_edge_coverage([top], horizontal, lo, hi)[0] for lo, hi in zip(xs, xs[1:])]
        next_active = {}
        for left, right in zip(divisions, divisions[1:]):
            lid = above[left:right]
            if all(lid):
                start = row
            elif not any(lid) and (left, right) in active:
                start = active.pop((left, right))
            else:
                raise AmbiguousTable("合并区域无法组成矩形单元格。")
            next_active[left, right] = start
        for (left, right), start in active.items():
            if not all(above[left:right]):
                raise AmbiguousTable("合并区域边界不完整。")
            cells.append((start, left, row, right))
        active = next_active
    cells.extend((start, left, len(ys) - 1, right) for (left, right), start in active.items())
    return sorted(cells)


def _ruled_table(page, page_number):
    """Return a single verified grid with its surrounding paragraphs in reading order."""
    vertical, horizontal, extra_graphics = _grid_segments(page)
    if len(vertical) < 2 or len(horizontal) < 2 or (len(vertical), len(horizontal)) == (2, 2):
        return None

    xs, ys = sorted(vertical), sorted(horizontal)
    left, right, top, bottom = xs[0], xs[-1], ys[0], ys[-1]
    if extra_graphics:
        raise AmbiguousTable("表格混有其他图形。")
    owners = {}
    if not (all(_continuous(v, top, bottom) for v in vertical.values())
            and all(_continuous(h, left, right) for h in horizontal.values())):
        if any(a < top - 0.75 or b > bottom + 0.75 for v in vertical.values() for a, b in v) or any(
                a < left - 0.75 or b > right + 0.75 for h in horizontal.values() for a, b in h):
            raise AmbiguousTable("格线伸出表格，无法确认结构。")
        for bounds in _cell_spans(vertical, horizontal):
            r0, c0, r1, c1 = bounds
            for r in range(r0, r1):
                for c in range(c0, c1):
                    owners[r, c] = bounds

    def owner(item):
        col = bisect_right(xs, item["x0"]) - 1
        row = bisect_right(ys, item["top"]) - 1
        if 0 <= col < len(xs) - 1 and 0 <= row < len(ys) - 1:
            r0, c0, r1, c1 = owners.get((row, col), (row, col, row + 1, col + 1))
            if item["x1"] <= xs[c1] and item["bottom"] <= ys[r1]:
                return r0, c0
        return None

    cells = defaultdict(list)
    for char in page.chars:
        if char["bottom"] <= top or char["top"] >= bottom:
            continue
        cell = owner(char)
        if cell is not None and char["upright"]:
            cells[cell].append(char)
        elif char["text"].strip():
            raise AmbiguousTable("表侧有正文或字符跨越格线，无法确定文字归属。")
    # A grid line can fall exactly between two letters of the same printed word.
    # Containment of each individual glyph would silently split that word.
    for word in page.extract_words(x_tolerance=2):
        if top <= word["top"] and word["bottom"] <= bottom:
            if owner(word) is None:
                raise AmbiguousTable("单词跨越格线，无法确定文字归属。")
    if not any(char["text"].strip() for chars in cells.values() for char in chars):
        raise AmbiguousTable("表格没有可识别的单元格文字。")

    text = {cell: pdfplumber.utils.extract_text(chars).strip() for cell, chars in cells.items()}
    rows = [[text.get((r, c), "") for c in range(len(xs) - 1)] for r in range(len(ys) - 1)]
    if owners:
        for (row, col), (r0, c0, _, _) in owners.items():
            rows[row][col] = text.get((r0, c0), "")
        # A group header covers narrower labelled columns on the next line.
        # Leave the original rows in place if the next row already contains data.
        groups = [c for c in range(len(xs) - 1) if owners[0, c][3] - owners[0, c][1] > 1]
        if (len(rows) >= 3 and 0 < len(groups) < len(xs) - 1
                and all(owners[1, c][3] - owners[1, c][1] == 1 for c in groups)
                and all(any(ch.isalpha() for ch in rows[1][c]) for c in groups)
                and all(owners[0, c][2] >= 2 for c in range(len(xs) - 1) if c not in groups)
                and any(any(ch.isdigit() for ch in value) for value in rows[2])):
            header = []
            for c, (upper, lower) in enumerate(zip(rows[0], rows[1])):
                header.append(" / ".join(v for v in (upper, lower) if v) if upper != lower else upper)
            rows = [header] + rows[2:]
    outside = page.filter(lambda obj: obj["bottom"] <= top or obj["top"] >= bottom)
    before, after = [], []
    for line in sorted(extract_lines(outside), key=lambda item: item["top"]):
        part = before if line["bottom"] <= top else after
        if part and line["top"] < part[-1]["source_map"]["bbox"][3]:
            raise AmbiguousTable("表格上下的正文阅读顺序不唯一。")
        part.append(paragraph_node(line, page_number))
    table = {"type": "table", "rows": rows,
             "source_map": {"page": page_number, "bbox": [left, top, right, bottom]}}
    return before + [table] + after


def _text_rows(lines):
    rows = []
    for line in sorted(lines, key=lambda item: (item["top"], item["x0"])):
        if not rows or line["top"] - rows[-1][0]["top"] > 3:
            rows.append([])
        rows[-1].append(line)
    return [sorted(row, key=lambda item: item["x0"]) for row in rows]


def _borderless_table(rows, page_number):
    """Recognize an aligned numeric body with a header and intact column gutters."""
    width = len(rows[0])
    if len(rows) < 3 or width < 3 or any(len(row) != width for row in rows):
        return None
    columns = list(zip(*rows))
    for col in columns:
        if all(max(cell[key] for cell in col) - min(cell[key] for cell in col) > 3 for key in ("x0", "x1")):
            return None
    if any(max(c["x1"] for c in left) >= min(c["x0"] for c in right)
           for left, right in zip(columns, columns[1:])):
        return None
    # Aligned prose columns alone are insufficient evidence of a data table.
    def number(value):
        return bool(re.fullmatch(r"[+-]?(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\.[0-9]+)?%?", value))
    if not any(any(c.isalpha() for c in cell["text"]) for cell in rows[0]):
        return None
    if sum(all(number(cell["text"]) for cell in col[1:]) for col in columns) < 2:
        return None
    cells = [cell for row in rows for cell in row]
    bbox = [min(c["x0"] for c in cells), min(c["top"] for c in cells),
            max(c["x1"] for c in cells), max(c["bottom"] for c in cells)]
    return {"type": "table", "rows": [[cell["text"] for cell in row] for row in rows],
            "source_map": {"page": page_number, "bbox": [round(v, 3) for v in bbox]}}


_TABLE_CAPTION = re.compile(
    r"(?:table\s+|表\s*)([0-9]+(?:[.-][0-9]+)*)(?=\s|[（(:：]|$)"
    r"(?:\s*[（(]\s*(continued|续表?|接上页)\s*[)）])?(?:\s*[:：]\s*.+)?", re.I)


def _caption_identity(caption):
    match = _TABLE_CAPTION.fullmatch(caption.strip())
    if match:
        return match[1], bool(match[2])
    return None


def _is_continuation(previous_caption, current_caption, previous_header, current_header):
    """A repeated header alone cannot identify two page fragments as one table."""
    previous = _caption_identity(previous_caption)
    current = _caption_identity(current_caption)
    return bool(previous and current and previous[0] == current[0] and current[1]
                and previous_header == current_header and any(cell.strip() for cell in current_header))


def _borderless_nodes(rows, page_number):
    multi = [i for i, row in enumerate(rows) if len(row) > 1]
    if len(multi) < 3:
        return None
    first, last = multi[0], multi[-1]
    body = rows[first:last + 1]
    table = _borderless_table(body, page_number)
    if not table:
        return None
    gaps = [b[0]["top"] - a[0]["top"] for a, b in zip(body, body[1:])]
    if max(gaps) > 2 * median(gaps):
        raise AmbiguousTable("表行之间有明显分隔，无法确认属于同一张表。")
    return ([paragraph_node(row[0], page_number) for row in rows[:first]] + [table]
            + [paragraph_node(row[0], page_number) for row in rows[last + 1:]])


def _has_transparency(resources):
    # pdfminer's extracted lines lack stroke opacity. Inspect page and Form
    # resources before inferring a visible relationship from their geometry.
    pending = [resources]
    seen = set()
    while pending:
        resource = resolve1(pending.pop())
        if not resource or id(resource) in seen:
            continue
        seen.add(id(resource))
        for entry in resolve1(resource.get("ExtGState", {})).values():
            state = resolve1(entry)
            mask = resolve1(state.get("SMask"))
            if (resolve1(state.get("CA", 1)) < 1 or resolve1(state.get("ca", 1)) < 1
                    or (mask is not None and getattr(mask, "name", None) != "None")):
                return True
        for entry in resolve1(resource.get("XObject", {})).values():
            obj = resolve1(entry)
            if getattr(obj.get("Subtype"), "name", "") == "Form" and obj.get("Resources"):
                pending.append(obj.get("Resources"))
    return False


def _inside_visible_page(page, bbox):
    # pdfplumber normalizes raw CropBox axes but does not reflect the margins
    # for page rotation. Bring those margins into the extracted content frame.
    left, top, right, bottom = page.mediabox
    x0, y0, x1, y1 = page.cropbox
    if page.rotation in (180, 270):
        x0, x1 = left + right - x1, left + right - x0
    if page.rotation in (90, 180):
        y0, y1 = top + bottom - y1, top + bottom - y0
    return (max(left, x0) - 0.001 <= bbox[0] and max(top, y0) - 0.001 <= bbox[1]
            and bbox[2] <= min(right, x1) + 0.001 and bbox[3] <= min(bottom, y1) + 0.001)


def _preflight(input_path: str) -> tuple[str | None, bool]:
    path = Path(input_path)
    try:
        with path.open("rb") as stream:
            if stream.read(5) != b"%PDF-":
                return "文件不是有效 PDF。", False
        reader = PdfReader(path, strict=True)
        if reader.is_encrypted:
            return "PDF 已加密，请先移除密码保护后再导入。", False
        len(reader.pages)
        catalog = reader.root_object
        return None, any(key in catalog for key in ("/Outlines", "/Names", "/Dests"))
    except MemoryError:
        raise
    except Exception:
        return "PDF 文件已损坏，无法读取。", False


def _single_text_column(lines):
    # A common horizontal span and disjoint vertical bands give an unambiguous order.
    ordered = sorted(lines, key=lambda line: line["top"])
    return not lines or (max(line["x0"] for line in lines) < min(line["x1"] for line in lines)
                         and all(a["bottom"] <= b["top"] for a, b in zip(ordered, ordered[1:])))


def _illustrated_nodes(page, number, lines):
    if (not lines or not _single_text_column(lines) or page.rotation
            or page.mediabox != page.cropbox or tuple(page.mediabox[:2]) != (0, 0)
            or max(page.width, page.height) * 2 > 8192
            or page.width * page.height * 4 > 16 * 1024 * 1024
            or page.annots or _has_transparency(page.page_obj.resources)
            or any(not char["upright"] for char in page.chars)):
        return None
    nodes = [paragraph_node(line, number) for line in lines]
    for i, image in enumerate(page.images):
        box = [float(image[k]) for k in ("x0", "top", "x1", "bottom")]
        width, height = box[2] - box[0], box[3] - box[1]
        if not (1 <= width <= page.width / 2 and 1 <= height <= page.height / 2):
            return None
        nodes.append({"type": "image", "ref": f"pdf-{number}-{i}",
                      "source_map": {"page": number, "bbox": box}})
    nodes.sort(key=lambda node: node["source_map"]["bbox"][1])
    boxes = [node["source_map"]["bbox"] for node in nodes]
    if (not all(_inside_visible_page(page, box) for box in boxes)
            or any(a[3] > b[1] for a, b in zip(boxes, boxes[1:]))):
        return None
    return nodes


class _FullLayoutRequired(Exception):
    """The page needs the general PDF layout interpreter."""


class _HorizontalTextDevice(PDFTextDevice):
    """Collect only the geometry consumed by word extraction for simple horizontal text."""

    def __init__(self, manager):
        super().__init__(manager)
        self.glyphs = []
        self.metrics = {}

    def _unsupported(self, *args):
        raise _FullLayoutRequired

    paint_path = begin_figure = render_image = render_string_vertical = _unsupported

    def render_string_horizontal(self, seq, matrix, pos, font, fontsize, scaling,
                                 charspace, wordspace, rise, dxscale, ncs, graphicstate):
        if (matrix[:4] != (1, 0, 0, 1) or not isinstance(font, PDFSimpleFont)
                or scaling != 1 or fontsize <= 0 or charspace or wordspace or rise
                or len(seq) != 1 or not isinstance(seq[0], bytes)):
            raise _FullLayoutRequired
        widths = self.metrics.setdefault((font, fontsize), {})
        x, y = pos
        baseline = y + matrix[5]
        descent = font.get_descent() * fontsize
        bottom, top = descent + baseline, (descent + fontsize) + baseline
        for cid in font.decode(seq[0]):
            metric = widths.get(cid)
            if metric is None:
                text = font.to_unichr(cid)
                advance = font.char_width(cid) * fontsize
                if len(text) != 1 or not " " <= text <= "~" or not advance >= 0:
                    raise _FullLayoutRequired
                metric = widths[cid] = text, advance
            text, advance = metric
            left = x + matrix[4]
            self.glyphs.append((text, left, left + advance, bottom, top))
            x += advance
        return x, y


def _ordered_ascii_words(glyphs, height, offset):
    """Fold already sorted, uniform horizontal baselines without sorting each glyph."""
    words, letters = [], []
    row_top = row_bottom = last_left = last_right = start = None

    def finish():
        if letters:
            words.append({"text": "".join(letters), "x0": start, "x1": last_right,
                          "top": row_top, "bottom": row_bottom, "upright": True,
                          "doctop": row_top + ((row_top + offset) - row_top),
                          "height": row_bottom - row_top, "width": last_right - start,
                          "direction": "ltr"})
            letters.clear()

    for text, left, right, y0, y1 in glyphs:
        top, bottom = height - y1, height - y0
        if len(text) != 1 or not " " <= text <= "~" or not left <= right or not top <= bottom:
            return None
        if row_top != top:
            if row_top is not None and not top > row_top + 3:
                return None
            finish()
            row_top, row_bottom = top, bottom
            last_left = last_right = None
        if bottom != row_bottom or (last_left is not None and (left < last_left or right < last_right)):
            return None
        if text == " " or (letters and left > last_right + 2):
            finish()
        if text != " ":
            if not letters:
                start = left
            letters.append(text)
        last_left, last_right = left, right
    finish()
    return words


def _plain_page_words(page):
    """Use only word-extraction fields when the entire page consists of bare glyphs."""
    if page.rotation or page.mediabox[:2] != (0, 0) or page.pdf.unicode_norm:
        return None
    height, offset = page.height, page.initial_doctop
    if not page.pdf.laparams and "XObject" not in page.page_obj.resources:
        device = _HorizontalTextDevice(page.pdf.rsrcmgr)
        try:
            PDFPageInterpreter(page.pdf.rsrcmgr, device).process_page(page.page_obj)
        except (_FullLayoutRequired, PDFUnicodeNotDefined):
            pass
        else:
            words = _ordered_ascii_words(device.glyphs, height, offset)
            if words is not None:
                return words
        finally:
            device.glyphs.clear()
    glyphs = page.layout
    if not all(type(glyph) is LTChar and glyph.upright for glyph in glyphs):
        return None
    fields = ((g.get_text(), g.x0, g.x1, g.y0, g.y1) for g in glyphs)
    words = _ordered_ascii_words(fields, height, offset)
    if words is not None:
        return words
    chars = []
    for glyph in glyphs:
        top = height - glyph.y1
        chars.append({"text": glyph.get_text(), "upright": glyph.upright,
                      "x0": glyph.x0, "x1": glyph.x1, "top": top,
                      "bottom": height - glyph.y0, "doctop": offset + top})
    return pdfplumber.utils.extract_words(chars, use_text_flow=False, x_tolerance=2)


def _convert_valid_pdf(input_path: str) -> ConversionResult:
    children, sizes, origins = [], [], []
    blank_pages = []
    previous_grid = None
    has_images = False
    single_column = True
    with pdfplumber.open(input_path) as pdf:
        for page_number, page in enumerate(pdf.pages, start=1):
            with closing(page):
                sizes.append([float(page.width), float(page.height)])
                origins.append([float(v) for v in page.mediabox[:2]])
                words = _plain_page_words(page)
                inspect_graphics = words is None
                if inspect_graphics and len(page.curves) >= 3:
                    return ConversionResult(
                        rejected=True,
                        reason=(
                            f"第 {page_number} 页含非线性矢量图形，"
                            "无法证明整本属于线性文本型 PDF。"
                        ),
                    )
                if inspect_graphics and page.images:
                    has_images = True
                if inspect_graphics and page.edges:
                    single_column = False
                nodes = None
                lines = None
                if inspect_graphics and (page.lines or page.rects):
                    if _has_transparency(page.page_obj.resources):
                        return ConversionResult(rejected=True, reason=f"第 {page_number} 页含透明图形，无法确认可见结构。")
                    diagram = diagram_structure(page)
                    if diagram:
                        elements, links = diagram
                        boxes = [box for _, _, box in elements]
                        boxes.extend((line["x0"], line["top"], line["x1"], line["bottom"]) for line in page.lines)
                        bbox = [min(b[0] for b in boxes), min(b[1] for b in boxes),
                                max(b[2] for b in boxes), max(b[3] for b in boxes)]
                        if not _inside_visible_page(page, bbox):
                            return ConversionResult(rejected=True, reason=f"第 {page_number} 页图形超出可见裁剪区域。")
                        source = {"page": page_number, "bbox": bbox}
                        labels = [["节点", "形状", "文字"]]
                        labels.extend([str(i), "菱形" if kind == "decision" else "矩形", label]
                                      for i, (kind, label, _) in enumerate(elements, 1))
                        edges = [["节点", "连线", "节点"]]
                        edges.extend([str(a + 1), "指向" if directed else "相连", str(b + 1)]
                                     for a, b, directed in links)
                        children.extend({"type": "table", "rows": rows, "source_map": source}
                                        for rows in (labels, edges))
                        continue
                    try:
                        nodes = _ruled_table(page, page_number)
                    except AmbiguousTable as error:
                        reason = "含框图，无法确认规则表格。" if has_connected_blocks(page) else str(error)
                        return ConversionResult(rejected=True, reason=f"第 {page_number} 页：{reason}")
                if nodes is None:
                    if words is None:
                        words = page.extract_words(use_text_flow=False, x_tolerance=2)
                    lines = extract_lines(page, words=words)
                    rows = _text_rows(lines)
                    if not inspect_graphics or not page.edges:
                        try:
                            nodes = _borderless_nodes(rows, page_number)
                            if nodes is None and len(words) >= 9:
                                narrow = _text_rows(extract_lines(page, narrow_columns=True, words=words))
                                nodes = _borderless_nodes(narrow, page_number)
                        except AmbiguousTable as error:
                            return ConversionResult(rejected=True, reason=f"第 {page_number} 页：{error}")
                    if nodes is None and sum(len(row) >= 3 for row in rows) >= 2:
                        return ConversionResult(rejected=True, reason=f"第 {page_number} 页列关系不明确，无法完整转换表格。")
                if nodes is not None:
                    single_column = False
                    grid = next(node for node in nodes if node["type"] == "table")
                    columns = len(grid["rows"][0])
                    index = nodes.index(grid)
                    if not _inside_visible_page(page, grid["source_map"]["bbox"]):
                        return ConversionResult(rejected=True, reason=f"第 {page_number} 页表格超出可见裁剪区域。")
                    captions = [n["text"] for n in nodes[:index] if _caption_identity(n["text"])]
                    if len(captions) > 1:
                        return ConversionResult(rejected=True, reason=f"第 {page_number} 页有多个表号，无法确认表格归属。")
                    caption = captions[0] if captions else ""
                    identity = _caption_identity(caption)
                    continued = False
                    if previous_grid and previous_grid[0] == page_number - 1:
                        _, last_columns, ended_with_grid, last_caption, header = previous_grid
                        continued = _is_continuation(last_caption, caption, header, grid["rows"][0])
                        distinct = identity and _caption_identity(last_caption) and identity[0] != _caption_identity(last_caption)[0]
                        if not (continued or distinct) and (columns == last_columns or (ended_with_grid and nodes[0] is grid)):
                            return ConversionResult(rejected=True, reason=f"第 {page_number} 页与上页均含表格，无法排除跨页续表。")
                    if identity and identity[1] and not continued:
                        return ConversionResult(rejected=True, reason=f"第 {page_number} 页的续表与前页表号或表头不匹配。")
                    previous_grid = (page_number, columns, nodes[-1] is grid, caption, grid["rows"][0])
                    children.extend(nodes)
                    continue
                if inspect_graphics:
                    if has_table_grid(page):
                        return ConversionResult(
                            rejected=True,
                            reason=f"第 {page_number} 页含表格，超出线性文本型 PDF 范围。",
                        )
                    if has_connected_blocks(page):
                        return ConversionResult(
                            rejected=True,
                            reason=f"第 {page_number} 页含框图，超出线性文本型 PDF 范围。",
                        )
                    if has_closed_diagonal_shape(page):
                        return ConversionResult(
                            rejected=True,
                            reason=f"第 {page_number} 页含流程图，超出线性文本型 PDF 范围。",
                        )
                    if page.lines or page.rects or page.curves:
                        return ConversionResult(rejected=True, reason=f"第 {page_number} 页有未识别的图形，无法完整转换。")
                single_column = single_column and _single_text_column(lines)
                if inspect_graphics and page.images:
                    illustrated = _illustrated_nodes(page, page_number, lines)
                    if illustrated is None:
                        return ConversionResult(rejected=True, reason=f"第 {page_number} 页的图文顺序无法完整确定。")
                    children.extend(illustrated)
                    continue
                if not lines:
                    blank_pages.append(page_number)
                    continue
                children.extend(
                    paragraph_node(line, page_number)
                    for line in order_lines(lines, page.width)
                )

    if has_images and not single_column:
        return ConversionResult(rejected=True, reason="图文 PDF 含非单栏内容，保留原页。")
    warnings = []
    if blank_pages:
        pages = "、".join(str(page) for page in blank_pages)
        warnings.append(f"已跳过空白页：{pages}。")
    return ConversionResult(
        content={"type": "document", "children": children},
        warnings=warnings, page_sizes=sizes, page_origins=origins,
    )


def pdf_destinations(entries, level=1):
    for entry in entries:
        if isinstance(entry, list):
            yield from pdf_destinations(entry, level + 1)
        else:
            yield entry, level


def illustrated_pdf(input_path):
    with pdfplumber.open(input_path) as pdf:
        sizes = [[float(page.width), float(page.height)] for page in pdf.pages]
        has_image = has_text = False
        for page in pdf.pages:
            with closing(page):
                has_image = has_image or bool(page.images)
                has_text = has_text or any(char.get("text", "").strip() for char in page.chars)
                if has_image and has_text:
                    break
        if not has_image:
            return None
        if not has_text:
            return ConversionResult(rejected=True, reason="扫描 PDF 缺少文本层，暂不支持 OCR。")
    reader = PdfReader(input_path)
    by_page = {}
    ordered = []
    for dest, level in pdf_destinations(reader.outline):
        page = reader.get_destination_page_number(dest)
        if page is not None and 0 <= page < len(reader.pages):
            ordered.append((dest, level, page))
            by_page.setdefault(page, []).append((dest, len(ordered)-1))
    nodes, indices = [], {}
    for i, page in enumerate(reader.pages):
        source = {"page":i+1,"bbox":[0,0,0,0]}
        nodes.append({"type":"paragraph","text":f"第 {i+1} 页","source_map":source})
        for dest, ordinal in by_page.get(i, []):
            node = {"type":"paragraph","text":dest.title or f"第 {i+1} 页","source_map":source}
            left, top = dest.get("/Left"), dest.get("/Top")
            if isinstance(left,(float,int)) or isinstance(top,(float,int)):
                point = [float(left) if isinstance(left,(float,int)) else float(page.cropbox.left),
                         float(top) if isinstance(top,(float,int)) else float(page.cropbox.top)]
                if all(math.isfinite(v) for v in point):
                    node["pdfPoint"] = point
            indices[ordinal] = len(nodes)
            nodes.append(node)
    outline = [(dest.title or f"第 {page+1} 页",level,indices[i]) for i,(dest,level,page) in enumerate(ordered)]
    return ConversionResult(content={"type":"document","children":nodes}, layout="original-pdf",
                            destinations=outline, page_sizes=sizes, warnings=["本书按 PDF 原页阅读，可按页或目录跳转和恢复位置；原版暂不支持划线笔记。"])


def convert(input_path: str) -> ConversionResult:
    """Return one whole-book decision without exposing partial content."""
    failure, may_have_outline = _preflight(input_path)
    if failure:
        return ConversionResult(rejected=True, reason=failure)
    try:
        result = _convert_valid_pdf(input_path)
        if result.rejected:
            return illustrated_pdf(input_path) or result
        result.may_have_outline = may_have_outline
        return result
    except MemoryError:
        raise
    except Exception:
        return ConversionResult(rejected=True, reason="PDF 文件已损坏，无法读取。")
