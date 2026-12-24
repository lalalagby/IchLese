CREATE TABLE removed_books (
    book_id TEXT PRIMARY KEY NOT NULL REFERENCES books(book_id),
    removed_at TEXT NOT NULL CHECK (length(removed_at) = 24)
) STRICT;

CREATE TABLE pending_book_file_deletions (
    resource_path TEXT PRIMARY KEY NOT NULL CHECK (length(resource_path) > 0),
    sha256 TEXT NOT NULL
        CHECK (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*')
) STRICT;

PRAGMA user_version = 8;
