PRAGMA defer_foreign_keys = ON;

CREATE TEMP TABLE preserved_books AS SELECT rowid AS source_rowid, * FROM books;
CREATE TEMP TABLE preserved_content AS SELECT rowid AS source_rowid, * FROM book_content;

DROP TABLE book_content;
DROP TABLE books;

CREATE TABLE books (
    book_id TEXT PRIMARY KEY NOT NULL CHECK (length(book_id) = 36),
    fingerprint TEXT NOT NULL UNIQUE
        CHECK (length(fingerprint) = 64 AND fingerprint NOT GLOB '*[^0-9a-f]*'),
    title TEXT NOT NULL CHECK (length(trim(title)) > 0),
    format TEXT NOT NULL CHECK (format IN ('docx', 'pdf', 'epub')),
    original_path TEXT NOT NULL UNIQUE CHECK (length(original_path) > 0),
    imported_at TEXT NOT NULL CHECK (length(imported_at) > 0)
) STRICT;

CREATE TABLE book_content (
    book_id TEXT PRIMARY KEY NOT NULL REFERENCES books(book_id),
    content_id TEXT NOT NULL UNIQUE
        CHECK (length(content_id) = 71 AND substr(content_id, 1, 7) = 'sha256:'
            AND substr(content_id, 8) NOT GLOB '*[^0-9a-f]*'),
    content_version INTEGER NOT NULL CHECK (content_version IN (1, 2)),
    content_json TEXT NOT NULL
        CHECK (CASE WHEN json_valid(content_json)
            THEN json_type(content_json) = 'object' ELSE 0 END)
) STRICT;

INSERT INTO books(rowid, book_id, fingerprint, title, format, original_path, imported_at)
SELECT source_rowid, book_id, fingerprint, title, format, original_path, imported_at FROM preserved_books;
INSERT INTO book_content(rowid, book_id, content_id, content_version, content_json)
SELECT source_rowid, book_id, content_id, content_version, content_json FROM preserved_content;

DROP TABLE temp.preserved_content;
DROP TABLE temp.preserved_books;
PRAGMA user_version = 7;
