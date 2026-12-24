# IchLese desktop client

[Overview](../README.md) · [中文介绍](../README.zh-CN.md) · [Development](../docs/development.md) · [Architecture](../docs/architecture.md)

The renderer presents the library, reader and editor. The Electron main process owns file access and the library service. A separate Python converter handles each import. The installed Windows application uses its bundled converter.

## From a repository checkout

Run the setup steps in the [development guide](../docs/development.md) before starting the app. From this directory, `npm.cmd start` builds and launches the client. `npm.cmd run check` checks types and `npm.cmd test` builds before running the application suite.

## Local packaging

`npm.cmd run package` creates a Windows x64 application directory. Read the path in `artifacts/latest-package.json` and keep that directory intact. The executable depends on its sibling files. Run `node scripts/verify-first-library.mjs` to exercise the packaged application with an isolated profile and library.

To export a smaller build tree, run `.\il_env\Scripts\python.exe app/scripts/export_build_source.py` from the repository root. The [build source instructions](docs/build-source.md) describe its scope. The exporter checks the synthetic sample inventory and file hashes before writing the ZIP.
