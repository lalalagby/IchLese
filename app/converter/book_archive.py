"""Bound package metadata and expansion before passing books to document libraries."""
from contextlib import contextmanager
from tempfile import TemporaryFile
import shutil
import zipfile


ENTRY_LIMIT = 8192
DIRECTORY_BYTES = 4 * 1024 * 1024
MEMBER_BYTES = 64 * 1024 * 1024
EXPANDED_BYTES = 256 * 1024 * 1024
CHUNK_BYTES = 64 * 1024


class BookArchiveLimit(ValueError):
    pass


def require_staging_space(directory, byte_count):
    if shutil.disk_usage(directory).free < byte_count + 64 * 1024 * 1024:
        raise BookArchiveLimit("磁盘空间不足，转换暂存后需要保留 64 MiB。")


@contextmanager
def checked_book_archive(source):
    with source.open("rb") as raw:
        # ZipFile eagerly loads the entire central directory. Inspect its ZIP/ZIP64
        # end record first, using the same decoder as the bundled CPython runtime.
        end = zipfile._EndRecData(raw)
        if end is None:
            raise zipfile.BadZipFile("Missing central directory")
        if end[zipfile._ECD_SIZE] > DIRECTORY_BYTES or end[zipfile._ECD_ENTRIES_TOTAL] > ENTRY_LIMIT:
            raise BookArchiveLimit("书籍包目录超过导入上限。")
        with zipfile.ZipFile(raw) as package:
            entries = package.infolist()
            if len(entries) > ENTRY_LIMIT or any(item.file_size > MEMBER_BYTES for item in entries):
                raise BookArchiveLimit("书籍包的条目数量或单个文件大小超过导入上限。")
            expanded = sum(item.file_size for item in entries)
            if expanded > EXPANDED_BYTES:
                raise BookArchiveLimit("书籍包的解压总量超过导入上限。")
            if any(item.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED) for item in entries):
                raise BookArchiveLimit("书籍包使用了不支持的压缩方式。")
            # Downstream libraries issue unbounded read() calls. Give them a stored
            # archive containing only the bytes read through the bounded inflater.
            # The stored ZIP contains a local header and a central record for each name.
            headers = 22 + sum(76 + 2 * len(item.filename.encode("utf-8")) for item in entries)
            require_staging_space(source.parent, expanded + headers)
            with TemporaryFile(dir=source.parent) as checked:
                with zipfile.ZipFile(checked, "w") as output:
                    for item in entries:
                        with package.open(item) as member, output.open(item.filename, "w") as dest:
                            while chunk := member.read(CHUNK_BYTES):
                                dest.write(chunk)
                checked.seek(0)
                yield checked
