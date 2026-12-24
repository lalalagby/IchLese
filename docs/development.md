# Development and verification

Use Windows x64, PowerShell, Git, Node.js 24, npm 11 and Python 3.14. The UI is in Simplified Chinese. Run these commands at the root of a Git checkout. Create the local environment once.

```powershell
py -3.14 -m venv il_env
.\il_env\Scripts\python.exe -m pip install -r app/converter/requirements.txt
npm.cmd ci --prefix app
npm.cmd start --prefix app
```

## Tests with repository fixtures

```powershell
npm.cmd run check --prefix app
npm.cmd test --prefix app -- --maxWorkers=1
.\il_env\Scripts\python.exe -m pytest app/converter app/scripts -q -k "not test_real_docx_structure_order_and_repeated_conversion_are_stable and not test_six_fixed_real_pdf_books_use_their_supported_reading_mode"
```

The npm suite builds the client first. Run disk-intensive suites separately when comparing latency. The Python command explicitly excludes two external-corpus tests. It still checks generated inputs, conversion behavior, source export and release tooling.

## GitHub checks

[Public fixture checks](../.github/workflows/ci.yml) runs on pull requests and pushes to main. It builds through pretest and excludes only the two external cases below. [Windows package smoke test](../.github/workflows/windows.yml) is manual. It builds the app, then checks first launch, library creation and restart. Neither workflow publishes artifacts. Interactive desktop and external corpus checks remain separate.

## Optional corpus tests

The full Python suite expects two exact, locally authorized DOCX samples under `resources/` and six PDFs under `resources/v1g/`. The DOCX cases are identified by their hashes in [the contract tests](../app/converter/docx_contract_cases.py). See the [PDF manifest](../prototype/v1g/corpus_manifest.json). The private DOCX inputs are not distributed. Without them, use the repository-fixture command above. Do not upload replacements to a pull request.

```powershell
.\il_env\Scripts\python.exe -m pytest app/converter app/scripts -q
```

## Desktop and packaging

```powershell
npm.cmd run package --prefix app
node app/scripts/verify-first-library.mjs
```

Run on an unlocked Windows desktop. The first-library script reads the local package pointer, starts an isolated application instance, creates a disposable library, verifies restart and checks cleanup. It reports the path of its local receipt. Other [desktop scripts](../app/scripts/) can require additional fixtures, an interactive clipboard or a Docker test image. Use a separate profile and disposable directory for every test.

See the [client guide](../app/README.md) for source export and [performance checks](performance.md) for measurement boundaries.
