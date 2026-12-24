# Using IchLese · 使用指南

The current desktop interface is in Simplified Chinese. The captions below match the controls.

| Goal | 操作 |
| --- | --- |
| Create a library | 点击「选择本地数据目录」，选择一个空的本地目录，再点击「创建资料库」。 |
| Open a library | 选择已有资料库的根目录，点击「打开资料库」。 |
| Import a book | 在「我的书库」中点击「导入书籍」或拖入文件。检查预览和提示，再确认导入。 |
| Read and annotate | 打开书籍，按需要调整阅读设置。选中文字添加标记或想法。在「书签」中保存常用位置。 |
| Organize notes | 将笔记关联到独立页面，或从笔记返回原文。通过全局搜索找回内容。 |
| Switch libraries | 打开设置，点击「重新选择」。应用外观跨库共用，阅读排版随库保存。 |

## Updates · 检查更新

In Settings, choose **检查更新** to query GitHub. Beta builds show the most recently published stable or prerelease tag. Stable builds use GitHub’s latest stable release. The result shows version labels only. Choose **打开发布页** to review downloads separately. If no release is available or the network fails, open that page to check manually.

在设置中点击「检查更新」。Beta 版按发布时间查看预发布版和正式版，正式版仅查询最新正式发布。应用只显示版本信息，不自动安装。若尚无发布记录或网络不可用，可点击「打开发布页」手动查看。详见[隐私说明](../PRIVACY.md#简体中文)。

## Data safety · 资料安全

Use a local directory. Create a ZIP backup before upgrading or moving to another computer. Restore into a new empty directory and verify the restored books and notes. The current library format is 8. Keep a pre-upgrade backup if you may need an older version.

升级前先创建 ZIP 备份。恢复时选择新的空目录，核对书籍、笔记和图片后再处理旧库。格式 7 的旧版本需要使用升级前的备份。

**Remove** keeps the managed book, progress, bookmarks and notes. **Permanent cleanup** removes the managed copy and associated reading data. Independent pages and original source files outside the library remain. Existing backups retain their original contents.

「更多 → 移除图书」可以撤销。通过设置中「已移除的图书」恢复或清理。有关联页面时，先恢复图书并解除关联。永久清理前请核对书签和笔记数量。若文件被占用，关闭占用程序后重试。
