# Architecture

IchLese keeps one active library. A user selects its directory. The application profile remembers the last location and the application appearance. The library owns books, reading settings, positions, notes, pages and managed media.

## Import and reading

1. The [main process](../app/main/) prepares a managed candidate. The [converter](../app/converter/) parses one book in a separate process.
2. The reader can review a preview before committing. Confirmation publishes the managed resources and book records. Unsupported layouts may be rejected.
3. The [renderer](../app/renderer/) uses validated content units and character offsets to locate text. A position survives a change of font, viewport or reading mode. A visual page number alone cannot identify a passage.
4. Notes anchor to an immutable content version. An independent editable page can reference notes. Search and paged lists return bounded results.

## Persistence

The [library service](../app/main/library/) coordinates SQLite writes and filesystem operations. Session and revision checks prevent stale writes after library switches. A moved library retains its identity. Restoring a ZIP into a new directory creates an independent library. See the [migration sequence](../app/main/library/migrations/) and [shared contracts](../app/shared/).

[Architecture decisions](adr/) record the reasoning at the time of each decision. Early format and layout limits describe earlier milestones. The [user guide](user-guide.md) describes the current application.
