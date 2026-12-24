CREATE TABLE reader_settings (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    mode TEXT NOT NULL CHECK (mode IN ('scrolling', 'paginated')),
    font_size REAL NOT NULL CHECK (font_size >= 12 AND font_size <= 22),
    line_height REAL NOT NULL CHECK (line_height >= 1 AND line_height <= 2.2),
    margin TEXT NOT NULL CHECK (margin IN ('narrow', 'standard', 'wide')),
    font TEXT NOT NULL CHECK (font IN ('system', 'bundled')),
    theme TEXT NOT NULL CHECK (theme IN ('light', 'eye', 'dark')),
    FOREIGN KEY (singleton) REFERENCES library_meta(singleton)
) STRICT;

CREATE TABLE reading_positions (
    book_id TEXT PRIMARY KEY NOT NULL REFERENCES book_content(book_id),
    content_id TEXT NOT NULL REFERENCES book_content(content_id),
    unit_id TEXT NOT NULL CHECK (length(unit_id) > 0),
    offset INTEGER NOT NULL CHECK (offset >= 0 AND offset <= 9007199254740991)
) STRICT;

CREATE TABLE bookmarks (
    bookmark_id TEXT PRIMARY KEY NOT NULL CHECK (length(bookmark_id) = 36),
    book_id TEXT NOT NULL REFERENCES book_content(book_id),
    content_id TEXT NOT NULL REFERENCES book_content(content_id),
    unit_id TEXT NOT NULL CHECK (length(unit_id) > 0),
    offset INTEGER NOT NULL CHECK (offset >= 0 AND offset <= 9007199254740991),
    title TEXT CHECK (title IS NULL OR length(trim(title)) > 0),
    UNIQUE (book_id, content_id, unit_id, offset)
) STRICT;

INSERT INTO reader_settings (
    singleton, mode, font_size, line_height, margin, font, theme
) VALUES (1, 'scrolling', 16, 1.8, 'standard', 'system', 'light');

PRAGMA user_version = 3;
