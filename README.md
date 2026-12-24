# IchLese

Windows x64 · Simplified Chinese UI · [Apache-2.0](LICENSE) · [Privacy](PRIVACY.md)

**Read a book, take notes beside the text, and return to the exact passage later.**

[简体中文](README.zh-CN.md) · [User guide](docs/user-guide.md) · [Development](docs/development.md) · [Changelog](CHANGELOG.md)

IchLese is a local-first desktop reader for Windows. Your books, annotations and linked pages live in a library you choose. The current interface is in Simplified Chinese.

![A sample chapter and its linked reading notes in the Windows application](docs/images/reader.png)

## From a passage to a notebook

- **Import** EPUB, DOCX or PDF files. Check the preview before adding a managed copy to your library. Complex PDF layouts may be rejected.
- **Read** in scrolling or paged mode. Change fonts and margins without losing your place. Supported illustrated PDFs can retain their original pages.
- **Annotate** a passage with a highlight or a thought. Keep the book open beside your notes and follow a note back to its source.
- **Connect** notes to editable pages and search across your library.

## Follow a note back to the book

In this example, a reader records a thought about migrating birds. In **笔记** (Notes), choose **查看原文** to return to the passage. Press Ctrl+K and enter part of the title, such as **候鸟**, to find the book again.

<details>
<summary>See the library, notes and title search in the Windows app</summary>

![A sample book in the library](docs/images/library.png)
![Two notes linked to the same book](docs/images/notes.png)
![Title search for the sample book](docs/images/search.png)

</details>

| Format | What to expect |
| --- | --- |
| EPUB, DOCX | Accepted books reflow. Page breaks may differ from the original. |
| PDF | Supported text layouts reflow. Some illustrated PDFs retain original pages. Check the preview. Complex layouts may be rejected. |

## Try it on Windows

This is a development build distributed as source. There is currently no official installer. Start with a Git checkout, Windows x64, Python 3.14, Node.js 24 and npm 11. In PowerShell, run the commands below. If already at the repository root, skip the first two lines.

```powershell
git clone https://github.com/lalalagby/IchLese.git
cd IchLese
py -3.14 -m venv il_env
.\il_env\Scripts\python.exe -m pip install -r app/converter/requirements.txt
npm.cmd ci --prefix app
npm.cmd start --prefix app
```

On first launch, choose **选择本地数据目录** and select an empty local folder. Choose **创建资料库**, then **导入书籍**. The [user guide](docs/user-guide.md) maps common tasks to the Chinese controls.

## Your data

Reading works locally without a cloud account. Use ZIP backups before moving a library or upgrading. Restore into a new empty directory. Removing a book is reversible. Permanent cleanup deletes its managed copy and associated reading records.

## Build and contribute

The [Electron client](app/) uses React and TypeScript, a SQLite library and a separate Python conversion process. See the [architecture](docs/architecture.md), [performance checks](docs/performance.md) and [build and test instructions](docs/development.md).

[Report a bug](https://github.com/lalalagby/IchLese/issues/new/choose) · [Contribute](CONTRIBUTING.md) · [Security](SECURITY.md)

## License

Original IchLese code is licensed under [Apache-2.0](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for dependencies and external materials.
