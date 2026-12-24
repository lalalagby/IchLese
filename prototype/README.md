# Regression inputs

These paths are kept stable for the application tests, Docker build and source exporter.

- `v1d` and `v1e` contain generated PDF and DOCX fixtures and their generators. The [manifest](synthetic-fixtures.sha256) records the expected bytes.
- `v1g` contains metadata for optional external samples. The books are not bundled.
- The self-contained HTML examples in `v1f`, `v2`, `v3` and `v4` exercise the [historical layout regression](../app/scripts/test-historical-reader-layout.mjs).

Use the [desktop client](../app/) for current behavior.
