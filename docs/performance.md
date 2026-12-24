# Performance checks

Use the same Windows build, sample, display scale and window state for comparisons. Keep elapsed times for failed attempts and report them separately. Never benchmark against a personal library.

## Library switching

The Windows storage probe keeps one idle PowerShell process briefly. Each request checks the actual directory, volume and sync attributes again. Concurrent requests have separate pipes. A process timeout can retry the read-only probe without retrying library creation.

## Notes and bookmarks

The ordinary list queries count matches and retrieve a page in the same SQLite read transaction. Ordering uses the validated content unit ordinal and offset. Tests cover 15-row boundaries, 1,000 records, cross-book filtering and stale cursors. Searching within a book still inspects the full candidate set.

## Reader timing

The optional [reader benchmark](../app/scripts/verify-reader-performance.mjs) uses a local copy of the designated [PDF sample](../prototype/v1g/corpus_manifest.json). Run it from `app` with `ICHLESE_EXECUTABLE` set to the packaged executable. Keep the desktop unlocked and the reader visible. Two animation callbacks measure browser scheduling. They do not establish when pixels reached the physical display.
