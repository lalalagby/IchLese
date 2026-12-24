import hashlib
import pytest
from pathlib import Path
from uuid import uuid4
from docx import Document
from PIL import Image
from pypdf import PdfReader, PdfWriter
from main import convert

ROOT = Path(__file__).resolve().parents[2]


@pytest.mark.parametrize("suffix", ["docx", "epub"])
@pytest.mark.parametrize("limit", ["DIRECTORY_BYTES", "ENTRY_LIMIT", "MEMBER_BYTES", "EXPANDED_BYTES"])
def test_archive_budget_at_import_boundary(tmp_path, monkeypatch, suffix, limit):
    import book_archive
    from zipfile import ZipFile

    source = tmp_path / ("book." + suffix)
    with ZipFile(source, "w") as package:
        package.writestr("a", "abc")
        package.writestr("b", "def")
    monkeypatch.setattr(book_archive, limit, {
        "DIRECTORY_BYTES": 32, "ENTRY_LIMIT": 1, "MEMBER_BYTES": 2, "EXPANDED_BYTES": 5
    }[limit])
    result = convert({"input_path": str(source), "book_id": str(uuid4())})
    assert result["kind"] == "rejected" and "上限" in result["reason"]


def test_normal_archive_at_exact_limits(tmp_path, monkeypatch):
    import book_archive
    from zipfile import ZipFile, ZIP_DEFLATED

    source = tmp_path / "book.docx"
    with ZipFile(source, "w", ZIP_DEFLATED) as package:
        package.writestr("a", "abc")
        package.writestr("b", "def")
    monkeypatch.setattr(book_archive, "ENTRY_LIMIT", 2)
    monkeypatch.setattr(book_archive, "MEMBER_BYTES", 3)
    monkeypatch.setattr(book_archive, "EXPANDED_BYTES", 6)
    with book_archive.checked_book_archive(source) as checked, ZipFile(checked) as package:
        assert [package.read(name) for name in package.namelist()] == [b"abc", b"def"]


def test_archive_reserves_space_for_the_stored_copy(tmp_path, monkeypatch):
    import shutil
    from zipfile import ZipFile
    source = tmp_path / "book.docx"
    with ZipFile(source, "w") as package:
        package.writestr("content", "normal test content")
    usage = shutil.disk_usage(tmp_path)
    monkeypatch.setattr(shutil, "disk_usage", lambda _: usage._replace(free=64 * 1024 ** 2))
    result = convert({"input_path": str(source), "book_id": str(uuid4())})
    assert result["kind"] == "rejected" and "磁盘空间不足" in result["reason"]


def test_image_write_keeps_the_conversion_disk_reserve(tmp_path, monkeypatch):
    import io
    import shutil
    from book_archive import BookArchiveLimit
    from main import save_image
    with io.BytesIO() as buffer:
        Image.new("RGB", (2, 2)).save(buffer, "PNG")
        data = buffer.getvalue()
    usage = shutil.disk_usage(tmp_path)
    monkeypatch.setattr(shutil, "disk_usage", lambda _: usage._replace(free=64 * 1024 ** 2 + len(data) - 1))
    with pytest.raises(BookArchiveLimit, match="磁盘空间不足"):
        save_image(tmp_path, str(uuid4()), "image", data, False)
    assert not list((tmp_path / "images").glob("*.png"))


def test_docx_image_bytes_and_outline(tmp_path):
    image = tmp_path/'image.png'
    Image.new('RGB',(16,16),'red').save(image)
    source = tmp_path/'source.docx'
    doc = Document()
    doc.add_heading('Chapter one',1)
    doc.add_paragraph('甲😀乙')
    doc.add_picture(str(image))
    doc.save(source)
    result = convert({'input_path':str(source),'book_id':str(uuid4())})
    assert result['kind'] == 'preview'
    content = result['content']
    assert content['outline'][0]['title'] == 'Chapter one'
    resource, = content['resources']
    stored = tmp_path/'images'/Path(resource['path']).name
    assert stored.read_bytes() == image.read_bytes()
    assert hashlib.sha256(stored.read_bytes()).hexdigest() == resource['sha256']
    assert content['identity']['units'][1]['text'] == '甲😀乙'


@pytest.mark.parametrize("targets", [[], [0], [1, 0], [1, 1, 0]])
def test_pdf_internal_outline_and_source_page(tmp_path, targets):
    source = tmp_path/'outline.pdf'
    writer = PdfWriter()
    reader = PdfReader(ROOT/'prototype/v1d/corpus_data/clear_two_column.pdf')
    for _ in range(2):
        writer.add_page(reader.pages[0])
    titles = [f"章 {i + 1}" for i in range(len(targets))]
    for title, page in zip(titles, targets):
        writer.add_outline_item(title, page)
    with source.open('wb') as out:
        writer.write(out)
    result = convert({'input_path':str(source),'book_id':str(uuid4())})
    assert result['kind'] == 'preview'
    content = result['content']
    units = content['identity']['units']
    page_text = ['LEFT FIRST', 'LEFT SECOND', 'RIGHT FIRST', 'RIGHT SECOND']
    assert [u['text'] for u in units] == page_text * 2
    assert [u['source_map']['page'] for u in units] == [1] * 4 + [2] * 4
    assert [(item['title'], item['unitId']) for item in content['outline']] == [
        (title, units[page * 4]['id']) for title, page in zip(titles, targets)
    ]


def test_unaccepted_revisions_remain_rejected():
    source = ROOT/'prototype/v1e/corpus_data/revision_ins.docx'
    result = convert({'input_path':str(source),'book_id':str(uuid4())})
    assert result['kind'] == 'rejected'
    assert '修订' in result['reason']


def test_six_fixed_real_pdf_books_use_their_supported_reading_mode():
    import json
    manifest=json.loads((ROOT/'prototype/v1g/corpus_manifest.json').read_text(encoding='utf-8'))
    for entry in manifest:
        source=ROOT/'resources/v1g'/entry['name']
        assert hashlib.sha256(source.read_bytes()).hexdigest().upper()==entry['sha256']
        from pdf_converter import convert as pdf_convert
        result=pdf_convert(str(source))
        if entry.get('reason_code') == 'embedded_image':
            assert not result.rejected and result.layout == 'original-pdf', entry['name']
        else:
            assert result.rejected == (entry['expected']=='rejected') and result.layout is None, entry['name']


def test_inline_images_do_not_discard_surrounding_text(tmp_path):
    image=tmp_path/'inline.png'
    Image.new('RGB',(8,8),'blue').save(image)
    source=tmp_path/'inline.docx'
    doc=Document(); paragraph=doc.add_paragraph()
    paragraph.add_run('before '); paragraph.add_run().add_picture(str(image))
    paragraph.add_run(' between '); paragraph.add_run().add_picture(str(image)); paragraph.add_run(' after')
    doc.save(source)
    result=convert({'input_path':str(source),'book_id':str(uuid4())})
    assert result['kind']=='preview'
    nodes=result['content']['document']['children']
    assert [node['type'] for node in nodes]==['paragraph','image','paragraph','image','paragraph']
    assert [node['text'] for node in nodes if node['type']=='paragraph']==['before ',' between ',' after']
@pytest.mark.parametrize('style',['Title','Heading 1','List Number','List Bullet'])
def test_images_inside_structured_paragraphs_are_explicitly_rejected(tmp_path,style):
    image=tmp_path/'structured.png'
    Image.new('RGB',(8,8),'green').save(image)
    source=tmp_path/'structured.docx'
    doc=Document()
    paragraph=doc.add_paragraph('before ',style)
    paragraph.add_run().add_picture(str(image))
    paragraph.add_run(' after')
    doc.save(source)
    before=source.read_bytes()
    result=convert({'input_path':str(source),'book_id':str(uuid4())})
    assert result['kind']=='rejected'
    assert '标题或列表项' in result['reason']
    assert '独立普通段落' in result['reason']
    assert source.read_bytes()==before


def test_book_memory_limit_is_enforced_in_the_child_process():
    import subprocess
    import sys

    # Exercise the same OS control with a small allocation in a fresh process.
    probe = '''
import conversion_limits
conversion_limits.BOOK_MEMORY_BYTES = 64 * 1024 * 1024
conversion_limits.limit_book_memory()
assert len(bytearray(4096)) == 4096
try:
    bytearray(64 * 1024 * 1024)
except MemoryError:
    pass
else:
    raise AssertionError("book memory limit was not enforced")
'''
    subprocess.run([sys.executable, "-B", "-c", probe], cwd=Path(__file__).parent,
                   check=True, timeout=20)
