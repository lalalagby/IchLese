CREATE TABLE library_meta (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    library_id TEXT NOT NULL UNIQUE CHECK (length(library_id) = 36)
) STRICT;

CREATE TABLE workspace_state (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    revision INTEGER NOT NULL
        CHECK (revision >= 0 AND revision <= 9007199254740991),
    snapshot_json TEXT NOT NULL
        CHECK (
            CASE WHEN json_valid(snapshot_json)
                THEN json_type(snapshot_json) = 'object'
                ELSE 0
            END
        ),
    FOREIGN KEY (singleton) REFERENCES library_meta(singleton)
) STRICT;

PRAGMA application_id = 1229738821;
PRAGMA user_version = 1;