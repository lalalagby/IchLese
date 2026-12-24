CREATE TABLE book_presentation (
    book_id TEXT PRIMARY KEY NOT NULL REFERENCES books(book_id),
    last_opened_revision INTEGER CHECK (
        last_opened_revision IS NULL OR last_opened_revision BETWEEN 1 AND 9007199254740991
    ),
    cover_sha256 TEXT,
    cover_media_type TEXT,
    cover_bytes INTEGER,
    CHECK (
        (cover_sha256 IS NULL AND cover_media_type IS NULL AND cover_bytes IS NULL)
        OR
        (cover_sha256 IS NOT NULL AND length(cover_sha256) = 64
         AND cover_sha256 NOT GLOB '*[^0-9a-f]*'
         AND cover_media_type IS NOT NULL AND cover_media_type IN ('image/png', 'image/jpeg')
         AND cover_bytes IS NOT NULL AND cover_bytes BETWEEN 1 AND 20971520)
    )
) STRICT;

PRAGMA user_version = 6;
