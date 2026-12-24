# IchLese 客户端构建源码

这份源码包用于在 Windows x64 构建客户端，包含主进程、界面、转换器、应用测试及合成测试样本。维护正式 UI、运行 Windows 原生及桌面验收、查阅设计原型与历史验收记录，请使用完整主仓库。

## 安装与构建

在解压后的根目录执行以下 PowerShell 命令。当前验证环境使用 Node.js 24、npm 11.19.1、Python 3.14 和项目内的独立依赖目录。

```powershell
py -3.14 -m venv il_env
.\il_env\Scripts\python.exe -m pip install -r app/converter/requirements.txt
npm.cmd ci --prefix app
npm.cmd run check --prefix app
npm.cmd test --prefix app -- --maxWorkers=1
npm.cmd run package --prefix app
```

Windows 目录包的位置记录在 `app/artifacts/latest-package.json`。如已有对应版本的官方 Electron ZIP，可将 `ICHLESE_ELECTRON_ZIP_DIR` 指向它的目录供打包复用。

## 验证范围

从解压根目录运行 `docker compose up --build --abort-on-container-exit --exit-code-from verify` 可执行项目的容器检查。合成的 DOCX 和 PDF 已随源码提供；需要重建时用项目 Python 分别运行 `prototype/v1e/corpus.py` 和 `prototype/v1d/corpus.py`。

转换器全量回归另需本地的两份固定 DOCX 以及 `prototype/v1g/corpus_manifest.json` 列出的六份 PDF。已有授权样本时，分别放在 `resources/` 和 `resources/v1g/`，再运行 `.\il_env\Scripts\python.exe -m pytest app/converter -q`。这些真实样本只在本地验证时使用；分发使用导出的 ZIP。

源码采用 Apache-2.0。源码包根目录包含 LICENSE 和 THIRD_PARTY_NOTICES.md，第三方依赖保留各自许可。
