CREATE TABLE note_pages (
    page_id TEXT PRIMARY KEY NOT NULL CHECK (length(page_id) = 36),
    creation_kind TEXT NOT NULL CHECK (creation_kind IN ('free', 'from-note')),
    creation_note_id TEXT
        CHECK (creation_note_id IS NULL OR length(creation_note_id) = 36),
    title TEXT NOT NULL,
    document_json TEXT NOT NULL
        CHECK (
            CASE WHEN json_valid(document_json)
                THEN json_type(document_json) = 'object'
                ELSE 0
            END
        ),
    document_revision INTEGER NOT NULL
        CHECK (document_revision >= 0 AND document_revision <= 9007199254740991),
    last_save_id TEXT
        CHECK (last_save_id IS NULL OR length(last_save_id) = 36),
    created_at TEXT NOT NULL CHECK (length(created_at) = 24),
    updated_at TEXT NOT NULL CHECK (length(updated_at) = 24),
    CHECK (
        (creation_kind = 'free' AND creation_note_id IS NULL)
        OR (creation_kind = 'from-note' AND creation_note_id IS NOT NULL)
    ),
    CHECK (
        (document_revision = 0 AND last_save_id IS NULL)
        OR (document_revision > 0 AND last_save_id IS NOT NULL)
    )
) STRICT;

CREATE INDEX note_pages_created_order ON note_pages(created_at DESC, page_id ASC);

CREATE TABLE note_page_links (
    note_id TEXT NOT NULL REFERENCES reading_notes(note_id),
    page_id TEXT NOT NULL REFERENCES note_pages(page_id),
    created_at TEXT NOT NULL CHECK (length(created_at) = 24),
    PRIMARY KEY (note_id, page_id)
) STRICT;

CREATE INDEX note_page_links_page_note ON note_page_links(page_id, note_id);

CREATE TABLE page_images (
    resource_id TEXT PRIMARY KEY NOT NULL CHECK (length(resource_id) = 36),
    page_id TEXT NOT NULL REFERENCES note_pages(page_id),
    sha256 TEXT NOT NULL
        CHECK (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
    media_type TEXT NOT NULL CHECK (media_type IN ('image/png', 'image/jpeg')),
    byte_length INTEGER NOT NULL CHECK (byte_length >= 1 AND byte_length <= 20971520),
    width INTEGER NOT NULL CHECK (width >= 1 AND width <= 40000000),
    height INTEGER NOT NULL CHECK (height >= 1 AND height <= 40000000),
    created_at TEXT NOT NULL CHECK (length(created_at) = 24),
    CHECK (width * height <= 40000000)
) STRICT;

PRAGMA user_version = 5;
