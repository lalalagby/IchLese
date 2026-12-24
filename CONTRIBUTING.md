# Contributing to IchLese

Please start with the [development guide](docs/development.md). Bug reports, reproducible import cases, documentation and focused patches are welcome.

Please follow the [community guidelines](CODE_OF_CONDUCT.md). For usage questions, start with the [user guide](docs/user-guide.md). For a new issue, choose a [report template](https://github.com/lalalagby/IchLese/issues/new/choose).

## Report a problem

Search [existing issues](https://github.com/lalalagby/IchLese/issues). Include your Windows version, the commit or application version, the steps, the expected result and the actual result. For layout bugs, add window size, display scale and reading mode.

Replace private material with a short, original example that reproduces the problem. Do not upload a library, a backup, a copyrighted book, a full log or an unredacted screenshot. See [security reporting](SECURITY.md) for sensitive findings.

## Propose a change

1. Discuss storage format changes, behavior changes and new dependencies in an issue before implementation.
2. Work on a branch from `main`. Keep the patch focused. For a bug, show how to reproduce it and add a regression test when feasible.
3. Run type checking, relevant tests and a Windows desktop check for user-visible changes. Use a disposable library, especially for cleanup, upgrade and restore.
4. Explain the user-visible result, tests run, any missing coverage and the provenance of new assets. For UI work, include screenshots made with synthetic content.

Only contribute material you have the right to share. Contributions are intended for distribution under the [Apache License 2.0](LICENSE).
