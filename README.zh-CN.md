# IchLese

**把想法写在原文旁边。再读到这条笔记时，直接回到当时的段落。**

[English](README.md) · [使用指南](docs/user-guide.md) · [开发指南](docs/development.md) · [更新记录](CHANGELOG.md)

IchLese 是一款面向 Windows 的本地阅读与笔记应用。书籍、批注和关联页面都保存在你选择的资料库里。当前界面为简体中文。

![Windows 实机截图，左侧为示例章节，右侧为对应的阅读笔记](docs/images/reader.png)

## 从阅读到整理

- **导入书籍**　支持 EPUB、DOCX 和 PDF。先检查预览，再把受管副本加入书库。部分复杂 PDF 版式可能无法导入。
- **按习惯阅读**　切换滚动和分页模式，调整字体与页边距，保留阅读位置。符合条件的插图 PDF 可按原页阅读。
- **随手记录**　选中原文做标记或写下想法，在阅读区旁查看笔记，也能从笔记返回原文。
- **整理知识**　把多条笔记关联到可编辑的独立页面，通过全局搜索找回内容。

## 在 Windows 上运行

项目处于开发阶段，目前提供源码，尚未发布官方安装包。请使用 Git 获取仓库，准备 Windows x64、Python 3.14、Node.js 24 和 npm 11。在仓库根目录打开 PowerShell，执行以下命令。

```powershell
py -3.14 -m venv il_env
.\il_env\Scripts\python.exe -m pip install -r app/converter/requirements.txt
npm.cmd ci --prefix app
npm.cmd start --prefix app
```

首次启动时，点击「选择本地数据目录」，选择一个空的本地文件夹。点击「创建资料库」，进入书库后选择「导入书籍」。更多操作见[使用指南](docs/user-guide.md)。

## 管理本地资料

无需云端账号即可在本地阅读。升级或迁移之前，建议先创建 ZIP 备份，恢复时选择新的空目录。移除图书可以撤销，永久清理会删除库内受管副本和相关阅读记录。

## 开发与贡献

[桌面应用](app/) 使用 Electron、React 和 TypeScript，资料库存储采用 SQLite，文档由独立的 Python 进程转换。可查阅[技术架构](docs/architecture.md)、[性能验证](docs/performance.md)和[构建与测试指南](docs/development.md)。

[反馈问题](https://github.com/lalalagby/IchLese/issues/new/choose) · [参与贡献](CONTRIBUTING.md) · [安全问题](SECURITY.md)

## 开源许可

IchLese 自有源码采用 [Apache-2.0](LICENSE) 许可。依赖和外部资料适用各自的许可，详见[第三方声明](THIRD_PARTY_NOTICES.md)。
