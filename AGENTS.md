# Working on IchLese

- Read [CONTRIBUTING.md](CONTRIBUTING.md) before changing code. Keep changes scoped and preserve other contributors’ edits.
- Use the repository-local `il_env` for Python. Build the Windows client from `app/`. Run the smallest relevant reproduction first, then the checks appropriate to the change.
- Keep filesystem access and SQLite writes in the main process. Validate IPC payloads and preserve library identity, session and revision checks.
- Treat book contents, notes and library paths as private. Use generated documents and a fresh profile for verification. Never commit personal libraries, credentials, packaged builds or raw diagnostic logs.
- Discuss changes to storage formats, privilege boundaries or public contracts with maintainers before implementation. Report failed and unrun checks explicitly. Do not weaken assertions or timeouts to obtain a pass.
