"""V1-E behavior tests through convert(input_path) -> ConversionResult."""
from collections import Counter
import hashlib
import json
from pathlib import Path
from zipfile import ZipFile

import pytest
from lxml import etree



CORPUS_HASHES = {
    "revision_del.docx": "EB2AC288E4E9E9772F9BE985993B5FEBD0A816A1C3CF1DBB8D066D294A3AFA28",
    "revision_ins.docx": "E5DD35D12484FBE070774C6E8FA7995A97D7F7FF5302773336682C421079A993",
    "revision_moveFrom.docx": "AE732E45A587C4A3AA52953521010DC8D2E1D509215D425D08B77B11C4C42E0E",
    "revision_moveTo.docx": "20CE69B7140D425D9867A14BD2BD98E85C106C84CB8DD63E8E2E584C9D8D39CD",
    "revision_pPrChange.docx": "EAEB5DE83E9B9BC5554899C4D5F7DC7EFBE9CB60442BAB1CF6F3AFAF0232D213",
    "revision_rPrChange.docx": "AC9E4CC1EE3FF84893CFEEA7662665045C32AB5AD941C30C7A498EE85D207FFB",
    "structure_truth.docx": "A595FF6871CD0CB36FFC1F52634E3E55C27D4FF035F5811F5BFF9CEFD9C88BBF",
}
SAMPLE_A = "2B4C121F826DB7D794E53FE5B0FD241F371E6EB3E000027E6C3ED9FB2ABB6BED"
SAMPLE_B = "0A1380AA2A38D974184249AD078A23CFF47B3009A8F9F05D3B01FA602D57E297"
WORDPROCESSINGML_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
REVISION_TAGS = {"ins", "del", "rPrChange", "pPrChange", "moveFrom", "moveTo"}


def test_consecutive_unordered_items_become_one_list(corpus_path, docx_api):
    result = docx_api.convert(corpus_path("structure_truth.docx"))

    assert isinstance(result, docx_api.ConversionResult)
    assert not result.rejected
    assert result.content["children"][3] == {
        "type": "list",
        "ordered": False,
        "items": ["无序一", "无序二"],
    }


def test_consecutive_ordered_items_become_one_list(corpus_path, docx_api):
    result = docx_api.convert(corpus_path("structure_truth.docx"))

    assert not result.rejected
    assert result.content["children"][4] == {
        "type": "list",
        "ordered": True,
        "items": ["有序一", "有序二"],
    }


def test_list_type_body_and_numbering_instance_boundaries_do_not_merge(corpus_path, docx_api):
    result = docx_api.convert(corpus_path("structure_truth.docx"))

    assert not result.rejected
    children = result.content["children"]
    assert children[3:9] == [
        {"type": "list", "ordered": False, "items": ["无序一", "无序二"]},
        {"type": "list", "ordered": True, "items": ["有序一", "有序二"]},
        {"type": "paragraph", "text": "正文中断"},
        {
            "type": "list",
            "ordered": False,
            "items": ["中断后无序一", "中断后无序二"],
        },
        {"type": "list", "ordered": True, "items": ["编号实例一"]},
        {"type": "list", "ordered": True, "items": ["编号实例二"]},
    ]


def test_word_title_is_a_document_title_node_not_a_heading(corpus_path, docx_api):
    result = docx_api.convert(corpus_path("structure_truth.docx"))

    assert not result.rejected
    assert result.content["children"][:3] == [
        {"type": "title", "text": "规范化结构真值"},
        {"type": "heading", "level": 1, "text": "第一章 列表"},
        {"type": "paragraph", "text": "开场正文"},
    ]


def test_empty_title_is_skipped_and_multiple_nonempty_titles_are_preserved(corpus_path, docx_api):
    result = docx_api.convert(corpus_path("structure_truth.docx"))

    titles = [node for node in result.content["children"] if node["type"] == "title"]
    assert titles == [
        {"type": "title", "text": "规范化结构真值"},
        {"type": "title", "text": "第二个 Title 段落"},
    ]


def test_structure_truth_matches_the_complete_literal_ast(corpus_path, docx_api):
    result = docx_api.convert(corpus_path("structure_truth.docx"))

    assert result == docx_api.ConversionResult(
        content={
            "type": "document",
            "children": [
                {"type": "title", "text": "规范化结构真值"},
                {"type": "heading", "level": 1, "text": "第一章 列表"},
                {"type": "paragraph", "text": "开场正文"},
                {"type": "list", "ordered": False, "items": ["无序一", "无序二"]},
                {"type": "list", "ordered": True, "items": ["有序一", "有序二"]},
                {"type": "paragraph", "text": "正文中断"},
                {
                    "type": "list",
                    "ordered": False,
                    "items": ["中断后无序一", "中断后无序二"],
                },
                {"type": "list", "ordered": True, "items": ["编号实例一"]},
                {"type": "list", "ordered": True, "items": ["编号实例二"]},
                {"type": "title", "text": "第二个 Title 段落"},
            ],
        }
    )


@pytest.mark.parametrize(
    "tag",
    ["ins", "del", "rPrChange", "pPrChange", "moveFrom", "moveTo"],
)
def test_any_unaccepted_revision_rejects_the_whole_document(corpus_path, tag, docx_api):
    result = docx_api.convert(corpus_path(f"revision_{tag}.docx"))

    assert result == docx_api.ConversionResult(
        content=None,
        warnings=[],
        rejected=True,
        reason="文档含未接受的修订记录，请先在 Word 中接受或拒绝全部修订后再导入。",
    )


@pytest.mark.parametrize("name, expected_hash", sorted(CORPUS_HASHES.items()))
def test_truth_fixture_hash_is_fixed(corpus_path, name, expected_hash):
    digest = hashlib.sha256(Path(corpus_path(name)).read_bytes()).hexdigest().upper()

    assert digest == expected_hash


@pytest.mark.parametrize("tag", sorted(REVISION_TAGS))
def test_revision_fixture_contains_only_its_declared_revision_tag(corpus_path, tag):
    found = []
    with ZipFile(corpus_path(f"revision_{tag}.docx")) as package:
        for name in package.namelist():
            if name.startswith("word/") and name.endswith(".xml"):
                root = etree.fromstring(package.read(name))
                found.extend(
                    etree.QName(element).localname
                    for element in root.iter()
                    if etree.QName(element).namespace == WORDPROCESSINGML_NS
                    and etree.QName(element).localname in REVISION_TAGS
                )

    if tag in {"moveFrom", "moveTo"}:
        assert found == ["moveTo", "moveFrom"]
    else:
        assert found == [tag]


def test_real_docx_structure_order_and_repeated_conversion_are_stable(real_docx_paths, docx_api, structure_baseline):
    counts, first_tree_list = structure_baseline
    expected = {
        SAMPLE_A: {
            "count": 82,
            "types": {"paragraph": 60, "list": 13, "image": 7, "heading": 1, "table": 1},
        },
        SAMPLE_B: counts,
    }

    assert {hashlib.sha256(path.read_bytes()).hexdigest().upper() for path in real_docx_paths} == set(expected)
    for path in real_docx_paths:
        digest = hashlib.sha256(path.read_bytes()).hexdigest().upper()
        assert digest in expected

        first = docx_api.convert(str(path))
        second = docx_api.convert(str(path))
        assert first == second
        assert not first.rejected
        children = first.content["children"]
        assert len(children) == expected[digest]["count"]
        assert Counter(node["type"] for node in children) == expected[digest]["types"]

        # Compare exactly the same ordered nodes without publishing excerpts or author names.
        if digest == SAMPLE_A:
            selected = [children[:3], children[8], children[79]]
            reference = "9f4d4e0847eac1bcfc0e4b212d4e99d726685cda803c0f383809f7d78e4ce614"
        else:
            selected = [children[0], children[3], children[224], children[first_tree_list],
                        children[first_tree_list + 1], children[-1]]
            reference = "2494ed0e96024e8ceb11b1bec5c7e90018b2d6f35f296650d389900656d7c6b7"
        encoded = json.dumps(selected, ensure_ascii=False, sort_keys=True).encode()
        assert hashlib.sha256(encoded).hexdigest() == reference


def test_generated_picture_order_and_cell_representation(tmp_path, docx_api, rich_images):
    from io import BytesIO
    from itertools import product

    from docx import Document
    from PIL import Image

    document = Document()
    pictures = []
    for color in ('red', 'blue'):
        stream = BytesIO()
        Image.new('RGB', (4, 4), color).save(stream, 'PNG')
        pictures.append(stream)
    expected = []
    for mask, reverse, in_cell in product(range(8), (False, True), (False, True)):
        para = (document.add_table(rows=1, cols=1).cell(0, 0).paragraphs[0]
                if in_cell else document.add_paragraph())
        nodes, pieces, plain = [], [], []
        for pos in range(3):
            if mask & (1 << pos):
                label = f'section-{pos}'
                para.add_run('section-')
                para.add_run(str(pos))
                nodes.append({'type': 'paragraph', 'text': label})
                pieces.extend(['section-', str(pos)])
                plain.append(label)
            if pos < 2:
                index = 1 - pos if reverse else pos
                para.add_run().add_picture(pictures[index])
                ref = f'media/image{index + 1}.png'
                pieces.append({'ref': ref})
                nodes.append({'type': 'image', 'ref': ref})
        if in_cell:
            expected.append({'type': 'table', 'rows': [[pieces if rich_images else ''.join(plain)]]})
        elif rich_images:
            expected.extend(nodes)
        else:
            expected.append(next(n for n in nodes if n['type'] == 'image'))
    source = tmp_path / 'permutations.docx'
    document.save(source)
    result = docx_api.convert(str(source))
    assert result.warnings == [] and result.content == {'type': 'document', 'children': expected}


def test_generated_list_lengths_preserve_body_boundaries(tmp_path, docx_api):
    from itertools import product
    from docx import Document

    document, expected = Document(), []
    for ordered, left, right in product((False, True), range(1, 4), range(1, 4)):
        for count in (left, right):
            items = [f'item {i}' for i in range(count)]
            for text in items:
                document.add_paragraph(text, 'List Number' if ordered else 'List Bullet')
            expected.append({'type': 'list', 'ordered': ordered, 'items': items})
            document.add_paragraph('boundary')
            expected.append({'type': 'paragraph', 'text': 'boundary'})
    source = tmp_path / 'list-boundaries.docx'
    document.save(source)
    assert docx_api.convert(str(source)).content == {'type': 'document', 'children': expected}


def test_revision_gate_depends_on_namespace_across_word_parts(tmp_path, docx_api):
    from io import BytesIO
    from itertools import product
    from docx import Document

    base = BytesIO()
    document = Document()
    document.add_paragraph('body')
    document.sections[0].header.paragraphs[0].text = 'header'
    document.save(base)
    path = tmp_path / 'revision.docx'
    for name, tag, word_namespace in product(
        ('word/document.xml', 'word/header1.xml'), sorted(REVISION_TAGS), (False, True)
    ):
        with ZipFile(base) as source, ZipFile(path, 'w') as dest:
            for entry in source.infolist():
                raw = source.read(entry)
                if entry.filename == name:
                    root = etree.fromstring(raw)
                    root.insert(0, etree.Comment('editor annotation'))
                    root.insert(1, etree.ProcessingInstruction('editor', 'saved'))
                    ns = WORDPROCESSINGML_NS if word_namespace else 'urn:test:extension'
                    etree.SubElement(root.find('.//{'+WORDPROCESSINGML_NS+'}p'), f'{{{ns}}}{tag}')
                    raw = etree.tostring(root)
                dest.writestr(entry, raw)
        result = docx_api.convert(str(path))
        assert result.rejected is word_namespace
        if word_namespace:
            assert result.content is None and '修订' in result.reason
        else:
            assert result.content['children'] == [{'type': 'paragraph', 'text': 'body'}]


@pytest.mark.parametrize("num_format, ordered", [("bullet", False), ("decimal", True), ("unsupported", None)])
def test_number_override_through_inherited_styles(tmp_path, docx_api, num_format, ordered):
    from docx import Document
    from docx.enum.style import WD_STYLE_TYPE
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn

    doc = Document()
    style = doc.styles['List Number']
    number = style.element.pPr.numPr.numId.val
    instance = next(n for n in doc.part.numbering_part.element.findall(qn('w:num'))
                    if n.get(qn('w:numId')) == str(number))
    override = OxmlElement('w:lvlOverride')
    override.set(qn('w:ilvl'), '0')
    level = OxmlElement('w:lvl')
    level.set(qn('w:ilvl'), '0')
    fmt = OxmlElement('w:numFmt')
    fmt.set(qn('w:val'), num_format)
    level.append(fmt)
    override.append(level)
    instance.append(override)
    for depth in range(4):
        derived = doc.styles.add_style(f'Derived{depth}', WD_STYLE_TYPE.PARAGRAPH)
        derived.base_style = style
        doc.add_paragraph(str(depth), derived)
        style = derived
    source = tmp_path / 'override.docx'
    doc.save(source)
    result = docx_api.convert(str(source))
    if ordered is None:
        assert result.rejected and result.content is None and '编号' in result.reason
    else:
        assert result.content['children'] == [
            {'type': 'list', 'ordered': ordered, 'items': ['0', '1', '2', '3']}
        ]
