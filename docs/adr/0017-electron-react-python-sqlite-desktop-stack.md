---
status: accepted
---

# 正式 MVP 使用 Electron、React/TypeScript、Python 转换子进程与 SQLite

Electron 承担 Windows 单窗口单实例与受控本地能力；React/TypeScript 承担 UI，Vite 仅承担开发构建；Python 转换器作为按需启动的独立子进程，通过标准输入输出传递任务，不部署本地 HTTP 服务。转换沿用 python-docx/lxml、pdfplumber/pypdf 的既有 seam 和固定语料。

SQLite 作为资料库的结构化存储，原始文档与图片放入同一资料库的受管资源目录；better-sqlite3 由专用 worker 使用，渲染器不直接访问数据库或磁盘。笔记页面采用 Tiptap/ProseMirror，原版 PDF 采用 PDF.js，流式阅读器直接呈现不可变内容流并维护稳定位置；原文不得成为可编辑页面文档。验证采用 Vitest、pytest、Playwright，Python 仅使用项目 il_env；Python 独立运行时使用 PyInstaller onedir 打包。

选择 Electron 是为了可控渲染运行时和较低的 TS/Python 集成成本，接受包体与内存成本；Tauri/WebView2 可离线交付，但当前无需新增 Rust 维护面。PostgreSQL 能离线运行，但当前单用户资料库不需要独立数据库服务生命周期与多客户端并发能力，故选择嵌入式 SQLite。

Docker 统一依赖安装、类型检查、构建及可移植 SQLite 测试；Windows 桌面/文件系统验收保留在宿主。依赖仅在项目或镜像内，容器不作为最终应用的数据库服务。

来源：[Electron 安全边界](https://www.electronjs.org/docs/latest/tutorial/security)、[Tauri Windows 分发](https://v2.tauri.app/distribute/windows-installer/)、[SQLite 适用场景](https://www.sqlite.org/whentouse.html)、[PyInstaller 打包模式](https://pyinstaller.org/en/stable/operating-mode.html)。
