from itertools import permutations, product
from types import SimpleNamespace

from pdf_layout import extract_lines, has_closed_diagonal_shape, order_lines


def test_two_column_order_and_crossing_the_midpoint_for_every_input_order():
    # The two columns share baselines. A line touching the center changes the
    # whole page back to top-to-bottom order, including when it ends at center.
    for dx, center_edge in product((-10, 10), ("left", "right", None)):
        def line(text, x0, top):
            return dict(text=text, x0=x0+dx, x1=x0+dx+40, top=top, bottom=top+10)
        boxes = [line("A", 40, 10), line("B", 40, 30),
                 line("C", 280, 10), line("D", 280, 30)]
        expected = "ABCD"
        if center_edge == "right":
            boxes[0]["x1"] = 200
            expected = "ACBD"
        elif center_edge == "left":
            boxes[2]["x0"] = 200
            expected = "ACBD"
        for perm in permutations(boxes):
            assert "".join(node["text"] for node in order_lines(perm, 400)) == expected


def test_diagonal_cycle_depends_on_connected_edges_not_drawing_order_or_direction():
    vertices = [(0, 10), (10, 20), (20, 10), (10, 0)]
    edges = list(zip(vertices, vertices[1:] + vertices[:1]))
    for closed in (False, True):
        for perm in permutations(edges if closed else edges[:-1]):
            for reverse in product((False, True), repeat=len(perm)):
                lines = [{"pts": edge[::-1] if flip else edge} for edge, flip in zip(perm, reverse)]
                assert has_closed_diagonal_shape(SimpleNamespace(lines=lines)) is closed


def test_overlapping_row_tolerances_choose_the_first_created_row():
    page = SimpleNamespace(width=500)
    for base, distance, reverse in product(range(-9, 10), (4, 5, 6), (False, True)):
        tops = [base, base + distance]
        if reverse:
            tops.reverse()
        words = [dict(text=text, top=y, bottom=y+10, x0=x, x1=x+3)
                 for text, y, x in [('A', tops[0], 0), ('B', tops[1], 0), ('C', base+3, 5)]]
        assert [line['text'] for line in extract_lines(page, words=words)] == ['A C', 'B']
