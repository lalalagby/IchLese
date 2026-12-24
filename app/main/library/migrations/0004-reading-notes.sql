CREATE TABLE reading_notes (
    note_id TEXT PRIMARY KEY NOT NULL CHECK (length(note_id) = 36),
    anchor_id TEXT NOT NULL UNIQUE CHECK (length(anchor_id) = 36),
    book_id TEXT NOT NULL REFERENCES book_content(book_id),
    content_id TEXT NOT NULL REFERENCES book_content(content_id),
    start_unit_id TEXT NOT NULL CHECK (length(start_unit_id) > 0),
    start_offset INTEGER NOT NULL
        CHECK (start_offset >= 0 AND start_offset <= 9007199254740991),
    end_unit_id TEXT NOT NULL CHECK (length(end_unit_id) > 0),
    end_offset INTEGER NOT NULL
        CHECK (end_offset >= 0 AND end_offset <= 9007199254740991),
    marker_style TEXT,
    marker_color TEXT,
    created_at TEXT NOT NULL CHECK (length(created_at) = 24),
    updated_at TEXT NOT NULL CHECK (length(updated_at) = 24),
    CHECK (
        (marker_style IS NULL AND marker_color IS NULL)
        OR
        (marker_style IS NOT NULL AND marker_color IS NOT NULL
            AND marker_style IN ('highlight', 'wave', 'underline')
            AND marker_color IN ('yellow', 'green', 'red', 'blue'))
    )
) STRICT;

CREATE INDEX reading_notes_book_id ON reading_notes(book_id);

CREATE TABLE note_thoughts (
    thought_id TEXT PRIMARY KEY NOT NULL CHECK (length(thought_id) = 36),
    note_id TEXT NOT NULL REFERENCES reading_notes(note_id),
    role TEXT NOT NULL CHECK (role IN ('main', 'reply')),
    sequence INTEGER NOT NULL
        CHECK (sequence >= 0 AND sequence <= 9007199254740991),
    text TEXT NOT NULL CHECK (length(trim(text)) > 0),
    created_at TEXT NOT NULL CHECK (length(created_at) = 24),
    updated_at TEXT NOT NULL CHECK (length(updated_at) = 24),
    CHECK (
        (role = 'main' AND sequence = 0)
        OR (role = 'reply' AND sequence > 0)
    ),
    UNIQUE (note_id, sequence)
) STRICT;

CREATE TABLE note_settings (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    last_marker_color TEXT NOT NULL
        CHECK (last_marker_color IN ('yellow', 'green', 'red', 'blue')),
    FOREIGN KEY (singleton) REFERENCES library_meta(singleton)
) STRICT;

INSERT INTO note_settings (singleton, last_marker_color)
VALUES (1, 'yellow');

PRAGMA user_version = 4;
