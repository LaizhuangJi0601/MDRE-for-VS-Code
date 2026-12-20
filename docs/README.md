# 文档目录

- [使用指南](help/usage.md)：扩展的当前操作方式，包含 Word 转换。
- [语法参考](help/syntax.md)：Markdown、MDRE 扩展与 HTML 的支持范围。
- [声明与许可](help/third-party-notices.md)：组件、依赖清单与授权资料。
- [开发与测试](development.md)：开发环境、目录结构、构建与验证方法。

`docs/help/` 是应用内离线帮助的源文档；`docs/licenses/` 存放第三方依赖清单与许可证原文。构建时，`scripts/generate-licenses.mjs` 根据已安装的依赖生成授权资料，原文读取自相应组件的授权文件。该过程不依赖 Cargo 或桌面版工程。

每次发版将变更整合到对应功能章节，不在帮助末尾追加版本条目；迭代记录保留在 CHANGELOG 与发布说明中。
