"""Common V1-E fixture contracts plus implementation-specific real-book baselines."""

import pytest
import docx_converter

from docx_contract_cases import (
    test_number_override_through_inherited_styles,
    test_revision_gate_depends_on_namespace_across_word_parts,
    test_generated_picture_order_and_cell_representation,
    test_generated_list_lengths_preserve_body_boundaries,
    test_real_docx_structure_order_and_repeated_conversion_are_stable,
    test_consecutive_unordered_items_become_one_list,
    test_consecutive_ordered_items_become_one_list,
    test_list_type_body_and_numbering_instance_boundaries_do_not_merge,
    test_word_title_is_a_document_title_node_not_a_heading,
    test_empty_title_is_skipped_and_multiple_nonempty_titles_are_preserved,
    test_structure_truth_matches_the_complete_literal_ast,
    test_any_unaccepted_revision_rejects_the_whole_document,
    test_truth_fixture_hash_is_fixed,
    test_revision_fixture_contains_only_its_declared_revision_tag,
)


@pytest.fixture
def docx_api():
    return docx_converter


@pytest.fixture
def structure_baseline():
    # The formal converter retains 13 text segments and one more inline image.
    return {"count": 3984, "types": {"paragraph": 3902, "list": 28, "image": 54}}, 1175


@pytest.fixture
def rich_images():
    return True


def test_unreadable_picture_rejects_whole_formal_document(tmp_path):
    from io import BytesIO
    from itertools import product
    from docx import Document
    from docx.oxml.ns import qn
    from docx.opc.constants import RELATIONSHIP_TYPE
    from PIL import Image

    image = BytesIO()
    Image.new('RGB', (4, 4), 'red').save(image, 'PNG')
    source = tmp_path / 'relation.docx'
    for cell, missing, position in product((False, True), (False, True), range(3)):
        doc = Document()
        doc.add_paragraph('Earlier content')
        p = doc.add_table(rows=1, cols=1).cell(0, 0).paragraphs[0] if cell else doc.add_paragraph()
        for _ in range(3):
            p.add_run().add_picture(image)
        relation = ('rIdMissing' if missing else
                    doc.part.relate_to('https://example.invalid/image', RELATIONSHIP_TYPE.IMAGE, is_external=True))
        p._p.xpath('.//a:blip')[position].set(qn('r:embed'), relation)
        doc.save(source)
        before = source.read_bytes()
        result = docx_converter.convert(str(source))
        assert result.rejected and result.content is None and '图片' in result.reason
        assert source.read_bytes() == before
