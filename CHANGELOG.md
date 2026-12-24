# Changelog

## Unreleased

The Windows preview channel checks published releases, including prereleases. Stable builds check only the latest stable release. Backup manifests record the running app version.

- Import EPUB, DOCX and supported PDF documents into a local Windows library after preview.
- Read in scrolling or paged mode, save positions and bookmarks, and return from annotations to their sources.
- Organize notes in linked pages and search across the library.
- Back up, restore and switch libraries. Restore removed books or permanently clean up their managed data.
- Share application appearance across libraries while keeping reading settings per library.
- Reduce repeated disk inspection overhead and read notes and bookmarks in bounded pages.

The current library format is **8**. Back up before upgrading. Earlier builds that only understand format 7 need an unmodified format 7 backup.
