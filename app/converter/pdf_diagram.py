"""Recover labelled PDF nodes and straight, unambiguous connections from vector geometry."""
from collections import defaultdict
from math import hypot


def _point(point):
    return tuple(round(v, 2) for v in point)


def _edge(a, b):
    return tuple(sorted((a, b)))


def _diamonds(lines):
    neighbors = defaultdict(set)
    for a, b in lines:
        if a[0] != b[0] and a[1] != b[1]:
            neighbors[a].add(b)
            neighbors[b].add(a)
    shapes, outlines = [], set()
    for top, adjacent in neighbors.items():
        for left in adjacent:
            if left[0] >= top[0] or left[1] <= top[1]:
                continue
            right = _point((2 * top[0] - left[0], left[1]))
            bottom = _point((top[0], 2 * left[1] - top[1]))
            if right in adjacent and bottom in neighbors[left] and bottom in neighbors[right]:
                shape = [_edge(top, left), _edge(left, bottom), _edge(bottom, right), _edge(right, top)]
                if any(edge in outlines for edge in shape):
                    return [], set()
                outlines.update(shape)
                shapes.append(("decision", (left[0], top[1], right[0], bottom[1])))
    return shapes, outlines


def _rectangles(lines):
    """Recover an axis-aligned frame encoded as four complete straight sides."""
    down = defaultdict(set)
    for (x, top), (right, bottom) in lines:
        if x == right:
            down[x, top].add(bottom)
    shapes, outlines = [], set()
    for a, b in lines:
        left, top = a
        right, y = b
        if top != y:
            continue
        for bottom in down.get(a, set()) & down.get(b, set()):
            c, d = (left, bottom), (right, bottom)
            if (c, d) not in lines:
                continue
            sides = {(a, b), (a, c), (b, d), (c, d)}
            if outlines & sides:
                return [], set()
            shapes.append(("block", (left, top, right, bottom)))
            outlines.update(sides)
    return shapes, outlines


def _ports(box):
    left, top, right, bottom = box
    x, y = (left + right) / 2, (top + bottom) / 2
    return [_point(p) for p in ((left, y), (right, y), (x, top), (x, bottom))]


def _arrow(tip, other, strokes):
    """Two short mirrored wings pointing back along the connector prove direction."""
    ends = [b if a == tip else a for a, b in strokes if tip in (a, b)]
    if not ends:
        return False
    if len(ends) != 2:
        return None
    dx, dy = other[0] - tip[0], other[1] - tip[1]
    length = hypot(dx, dy)
    local = [(((x-tip[0])*dx + (y-tip[1])*dy)/length,
              ((y-tip[1])*dx - (x-tip[0])*dy)/length) for x, y in ends]
    (a, b), (c, d) = local
    if b * d < 0 and 0 < a < length / 2 and 0 < c < length / 2 and 0 < abs(b) <= a and abs(d) <= c and abs(a-c) <= 0.2 and abs(b+d) <= 0.2:
        for end in ends:
            strokes.remove(_edge(tip, end))
        return True
    return None


def diagram_structure(page):
    """Return nodes and connections only when every visible mark is accounted for."""
    if page.curves or page.images or not page.lines or any(not r["stroke"] or r["fill"] for r in page.rects):
        return None
    lines = set()
    for line in page.lines:
        if not line["stroke"] or len(line["pts"]) != 2:
            return None
        a, b = map(_point, line["pts"])
        if a == b:
            return None
        lines.add(_edge(a, b))
    shapes, outlines = _diamonds(lines)
    frames, sides = _rectangles(lines)
    shapes.extend(frames)
    outlines.update(sides)
    shapes.extend(("block", tuple(r[k] for k in ("x0", "top", "x1", "bottom"))) for r in page.rects)
    if len(shapes) < 2:
        return None
    shapes.sort(key=lambda s: (s[1][1], s[1][0]))
    ports = {}
    for i, (_, box) in enumerate(shapes):
        left, top, right, bottom = box
        if any(max(left, l) < min(right, r) and max(top, t) < min(bottom, b)
               for _, (l, t, r, b) in shapes[:i]):
            return None
        for port in _ports(box):
            if port in ports:
                return None
            ports[port] = i

    lines.difference_update(outlines)
    connectors = sorted(e for e in lines if all(p in ports for p in e))
    lines.difference_update(connectors)
    links, touched = [], set()
    for i, (start, end) in enumerate(connectors):
        for other_start, other_end in connectors[:i]:
            if start in (other_start, other_end) or end in (other_start, other_end):
                continue
            # Crossing strokes do not establish whether the paths join.
            if all(max(min(start[k], end[k]), min(other_start[k], other_end[k]))
                   <= min(max(start[k], end[k]), max(other_start[k], other_end[k])) for k in (0, 1)):
                return None
        a, b = ports[start], ports[end]
        if a == b or (start[0] != end[0] and start[1] != end[1]):
            return None
        # No connector may pass through the interior of a node, including its own.
        x0, x1 = sorted((start[0], end[0]))
        y0, y1 = sorted((start[1], end[1]))
        for _, (l, t, r, bot) in shapes:
            if ((x0 == x1 and l < x0 < r and max(y0,t) < min(y1,bot))
                    or (y0 == y1 and t < y0 < bot and max(x0,l) < min(x1,r))):
                return None
        head, tail = _arrow(end, start, lines), _arrow(start, end, lines)
        if head is None or tail is None or (head and tail):
            return None
        links.append((b, a, True) if tail else (a, b, head))
        touched.update((a, b))
    if lines or len(touched) != len(shapes):
        return None
    labels = [[] for _ in shapes]
    for word in page.extract_words(return_chars=True):
        matches = []
        for i,(kind,(l,t,r,b)) in enumerate(shapes):
            if l <= word["x0"] and word["x1"] <= r and t <= word["top"] and word["bottom"] <= b:
                if kind == "decision" and any(abs((2*x-l-r)/(r-l))+abs((2*y-t-b)/(b-t))>1
                        for x in (word["x0"],word["x1"]) for y in (word["top"],word["bottom"])):
                    continue
                matches.append(i)
        if len(matches) != 1:
            return None
        # Baselines keep mixed font sizes on the same printed line in x order.
        baselines = {round(char["matrix"][5], 1) for char in word["chars"]}
        if len(baselines) != 1 or not word["upright"]:
            return None
        word["baseline"] = baselines.pop()
        labels[matches[0]].append(word)
    if not all(labels):
        return None
    nodes = [(kind, " ".join(w["text"] for w in sorted(words,key=lambda w:(-w["baseline"],w["x0"]))), box)
             for (kind,box), words in zip(shapes,labels)]
    return nodes, links
