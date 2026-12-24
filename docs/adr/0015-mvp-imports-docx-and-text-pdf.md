---
status: accepted
---

# MVP 仅支持 DOCX 和文本型 PDF

本文记录早期范围，当前版本已支持 EPUB。

早期实验表明 Apache Tika 只能稳定提取当前 DOC 样本的段落文本，不能保留标题和编号列表语义，表格与图片也缺少可验证证据；其 Windows 启动方式还会监听全接口，并要求额外的 JRE 分发。IchLese 因此将旧版 DOC 导入移出 MVP、列入 post-MVP 再评估，MVP 仅直接导入 DOCX 和文本型普通书籍 PDF，不采用 Tika，也不打包 JRE。所有 MVP 支持格式仍共享同一套规范化内容、阅读、锚定、搜索和笔记语义。

ADR-0016 基于 V1-C 证据进一步收窄本 ADR 中的 PDF 范围；旧版 DOC 与 JRE 决定保持不变。
