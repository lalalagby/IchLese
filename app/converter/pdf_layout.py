"""PDF text ordering and page geometry shared by the V1 gates and the desktop converter."""


from math import floor, isfinite
from operator import itemgetter


def extract_lines(page, *, narrow_columns=False, words=None) -> list[dict]:
    rows: list[list[dict]] = []
    if words is None:
        words = page.extract_words(use_text_flow=False, x_tolerance=2)
    buckets = {}
    for word in words:
        top = word["top"]
        if not isfinite(top):
            rows.append([word])
            continue
        bucket = floor(top / 4)
        # Two rows can both match. Preserve the earliest row in input order.
        first = len(rows)
        for key in (bucket - 1, bucket, bucket + 1):
            for index in buckets.get(key, ()):
                if index < first and abs(rows[index][0]["top"] - top) <= 3:
                    first = index
        if first == len(rows):
            buckets.setdefault(bucket, []).append(first)
            rows.append([word])
        else:
            rows[first].append(word)

    lines = []
    split_gap = max(36.0, page.width * 0.06)
    for row in rows:
        row.sort(key=lambda word: word["x0"])
        segments = [[row[0]]]
        for word in row[1:]:
            gap = word["x0"] - segments[-1][-1]["x1"]
            threshold = max(4.0, (word["bottom"] - word["top"]) * 0.8) if narrow_columns else split_gap
            if gap > threshold:
                segments.append([word])
            else:
                segments[-1].append(word)
        for segment in segments:
            lines.append(
                {
                    "text": " ".join(word["text"] for word in segment),
                    "x0": min(word["x0"] for word in segment),
                    "top": min(word["top"] for word in segment),
                    "x1": max(word["x1"] for word in segment),
                    "bottom": max(word["bottom"] for word in segment),
                }
            )
    return lines


def order_lines(lines: list[dict], page_width: float) -> list[dict]:
    middle = page_width * 0.5
    order = itemgetter("top", "x0")
    left, right = [], []
    for line in lines:
        if line["x1"] < middle:
            left.append(line)
        elif line["x0"] > middle:
            right.append(line)
        else:
            return sorted(lines, key=order)
    if len(left) >= 2 and len(right) >= 2:
        return sorted(left, key=order) + sorted(right, key=order)
    return sorted(lines, key=order)


def paragraph_node(line: dict, page_number: int) -> dict:
    return {
        "type": "paragraph",
        "text": line["text"],
        "source_map": {
            "page": page_number,
            "bbox": [
                round(float(line[key]), 3)
                for key in ("x0", "top", "x1", "bottom")
            ],
        },
    }


def has_table_grid(page) -> bool:
    verticals = {
        round(line["x0"], 1)
        for line in page.lines
        if abs(line["x1"] - line["x0"]) <= 1
        and abs(line["bottom"] - line["top"]) >= page.height * 0.08
    }
    horizontals = {
        round(line["top"], 1)
        for line in page.lines
        if abs(line["bottom"] - line["top"]) <= 1
        and abs(line["x1"] - line["x0"]) >= page.width * 0.25
    }
    return len(verticals) >= 3 and len(horizontals) >= 3


def has_connected_blocks(page) -> bool:
    blocks = [
        rect
        for rect in page.rects
        if not rect.get("fill")
        and abs(rect["x1"] - rect["x0"]) >= page.width * 0.1
        and abs(rect["bottom"] - rect["top"]) >= page.height * 0.03
    ]
    connectors = [
        line
        for line in page.lines
        if max(
            abs(line["x1"] - line["x0"]),
            abs(line["bottom"] - line["top"]),
        )
        >= 30
    ]
    return len(blocks) >= 2 and bool(connectors)


def has_closed_diagonal_shape(page) -> bool:
    graph: dict[tuple[float, float], set[tuple[float, float]]] = {}
    for line in page.lines:
        first, second = line["pts"]
        if abs(second[0] - first[0]) < 5 or abs(second[1] - first[1]) < 5:
            continue
        start = (round(first[0], 1), round(first[1], 1))
        end = (round(second[0], 1), round(second[1], 1))
        graph.setdefault(start, set()).add(end)
        graph.setdefault(end, set()).add(start)

    visited: set[tuple[float, float]] = set()

    def has_cycle(node, parent) -> bool:
        visited.add(node)
        for neighbor in graph[node]:
            if neighbor not in visited:
                if has_cycle(neighbor, node):
                    return True
            elif neighbor != parent:
                return True
        return False

    return any(
        has_cycle(node, None)
        for node in graph
        if node not in visited
    )


def has_repeated_multicell_rows(lines: list[dict]) -> bool:
    rows: list[list[dict]] = []
    for line in sorted(lines, key=lambda item: (item["top"], item["x0"])):
        for row in rows:
            if abs(row[0]["top"] - line["top"]) <= 3:
                row.append(line)
                break
        else:
            rows.append([line])
    return sum(len(row) >= 3 for row in rows) >= 2
