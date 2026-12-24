# Privacy in the Windows app

## What stays on your device

The library you choose contains a SQLite database and managed resources, including copies of imported books, covers and page images. Reading positions, notes and pages belong to that library. The Electron profile separately remembers the active library path and identifier, stores appearance preferences and may contain caches. Switching libraries does not erase the previous one.

## Network and support

You can read without an account. The application does not send books or notes to a conversion service. Conversion runs locally. The app has no built-in usage analytics. **检查更新** sends a request to GitHub for public release metadata. GitHub receives ordinary connection information such as your IP address and the application's request headers. The request does not include your library path or reading history. **打开发布页** opens GitHub separately in your browser, where browser sign-in and cookie settings apply.

Use generated examples for support. Logs, crash reports and screenshots can reveal local paths and content. Review them before sharing. See [security reporting](SECURITY.md).

## Backups and removal

Keep ZIP backups private. Removing a book is reversible until permanent cleanup. Permanent cleanup removes the managed copy and related reading records. Original input files outside the library and earlier backups remain separate. This operation does not guarantee forensic erasure. Back up your library before upgrading or moving it.

## 简体中文

所选资料库保存 SQLite 数据库、导入书籍的受管副本、封面、页面图片、阅读位置、笔记和页面。应用配置另存当前资料库路径和标识、外观偏好，也可能包含缓存。切库会保留原资料库。

阅读无需账号，文档在本机转换。应用未内置使用统计。「检查更新」向 GitHub 查询公开版本，GitHub 可接收 IP 地址和请求头等连接信息。请求不携带书籍、笔记、资料库路径或阅读记录。「打开发布页」会使用系统浏览器访问 GitHub，适用浏览器的登录和 Cookie 设置。

请妥善保管 ZIP 备份。移除后可恢复，永久清理会删除库内受管副本及相关阅读记录。库外原件和历史备份仍然保留，清理不保证磁盘数据不可恢复。升级或迁移前请备份。反馈问题请使用合成样本，先检查截图、日志和崩溃报告中的个人信息。
