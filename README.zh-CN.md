<p align="center"><img src="https://raw.githubusercontent.com/LaizhuangJi0601/MDRE-for-VS-Code/main/media/icon.png" alt="MDRE" width="104"></p>

<h1 align="center">MDRE for VS Code</h1>

<p align="center"><strong>同一份 Markdown，两种编辑方式。</strong><br>在 VS Code 中同步编辑 Markdown 源码与富文本。<br><sub>VS Code 1.95+ · English / 简体中文</sub></p>

<p align="center">
  <a href="https://github.com/LaizhuangJi0601/MDRE-for-VS-Code/blob/main/CHANGELOG.md"><img src="https://img.shields.io/badge/version-0.3.4-2878d5" alt="Version 0.3.4"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-5b8c70" alt="MIT license"></a>
  <a href="https://code.visualstudio.com/"><img src="https://img.shields.io/badge/VS_Code-1.95%2B-667085" alt="VS Code 1.95+"></a>
</p>

<p align="center"><a href="#功能">功能</a> · <a href="#开始使用">开始使用</a> · <a href="#文档">文档</a> · <a href="#开发">开发</a> · <a href="#许可">许可</a></p>

<p align="center"><a href="README.md">English</a> · <strong>简体中文</strong></p>

## 功能

- **源码与富文本同步编辑。** 两栏保持同步，也可仅显示富文本；标题、列表、链接与文字格式可通过工具栏或右键菜单编辑。
- **公式、图表与代码。** KaTeX 呈现数学公式，MathLive 提供可视化公式编辑；支持常见类型的 Mermaid 图表，以及代码高亮与代码块主题。
- **按阅读方式排版。** 支持 A4 连续或分页视图与缩放；非 A4 模式下可调整页宽并选择四种正文对齐方式。
- **处理表格与图片。** 调整列宽、对齐、合并与拆分单元格；按引用顺序浏览图片资源。
- **导出与互通。** 导出 HTML、PDF 或可分享 ZIP；支持复制为富文本与 HTML 转 Markdown 粘贴。
- **Word 转换。** 通过另行安装的 Pandoc 导入、导出 `.docx`。
- **查看 PDF 与 Word。** PDF 在 MDRE 查看器中打开，Word 以 A4 分页只读阅读。编辑按钮区提供页码、缩放百分比、缩放预设、单页/双页、文本选择、抓手、缩略图开关与查找。Ctrl+F 在 PDF、Word 与 PowerPoint 中搜索并高亮命中；右键菜单可复制所选、本页或全文。
- **预览演示文稿。** `.ppt` 与 `.pptx` 以 PDF 预览打开，文字可选择复制；旧版 `.doc` 走同一条转换路径。
- **打开方式有明确默认值。** 安装后，MDRE 在 VS Code 内注册为 Markdown、PDF、Word 与 PowerPoint 的默认编辑器，已有自定义关联保持不变。
- **文件保持同步。** 外部修改已打开的 Markdown、CSV 与 TSV 文件后立即载入并保存；只读查看器在文件被外部修改后自动刷新。
- **任意查看器都能进入设置。** PDF、Word、PowerPoint、图片、表格、Notebook、音视频与表格视图的编辑区最右端都有设置按钮。
- **查看表格与图片。** 只读查看 XLSX／XLSM 工作簿，在表格编辑器中编辑 CSV／TSV，并以缩放、适应窗口、旋转与拖动平移查看图片。
- **编译 TeX。** 在 VS Code 编辑器中打开 `.tex`，运行 **MDRE: Compile TeX**，用本机完整 TeX Live 工具链编译并在旁边打开 PDF；支持参考文献与索引，可配置输出目录、引擎与 shell-escape，清理中间产物并直接编辑 `.log`。
- **打开更多文档。** 只读查看 Notebook、播放音频与视频，HTML 在 VS Code 编辑器中编辑。
- **打开文件夹。** 通过欢迎页的“打开文件夹”选择 VS Code 工作区文件夹。
- **编辑表格。** CSV 与 TSV 在 MDRE 表格中编辑，支持原生撤销、重做与保存。
- **打开文本与代码文件。** 通过 MDRE 打开命令，将纯文本与常见代码文件交给 VS Code 原生编辑器高亮与编辑。
- **在编辑区上方查找。** 查找与替换显示在文档上方，不再占用侧栏；上一个／下一个匹配使用一致的箭头。
- **界面缩放。** 将菜单、对话框与状态栏在 80%–200% 之间缩放，正文不受影响。
- **按偏好组织工作区。** 设置以编辑器内弹窗打开并即时生效；提供浅色／深色主题、简体中文／English、视图预设、本机字体选择，以及可搜索的离线帮助与章节导航。

## 界面预览

![MDRE for VS Code 的 Markdown 源码与富文本编辑界面](https://raw.githubusercontent.com/LaizhuangJi0601/MDRE-for-VS-Code/main/media/screenshots/editor.png)

## 开始使用

从扩展市场安装 MDRE，或安装 VSIX 后运行：

```powershell
code --install-extension .\MDRE-vscode-0.3.4.vsix --force
```

重新加载 VS Code，打开 `.md` 或 `.markdown` 文件，选择 **重新打开编辑器方式 → MDRE 双栏编辑器**；也可在命令面板运行 **MDRE: 打开双栏编辑器**。同一命令可把 PDF、Word、PowerPoint、图片、表格、Notebook、音视频交给 MDRE 查看器，把文本与代码文件交给 VS Code 编辑器。扩展默认显示富文本，工具栏的分栏按钮可显示 Markdown 源码。

首次激活时，MDRE 在 VS Code 内为 Markdown、PDF、Word 与 PowerPoint 注册默认编辑器关联：只补充缺失项，已有映射保持不变。注册后新打开的文档使用新关联，已打开的标签需要重新打开。可在设置中关闭 `mdre.files.registerDefaultAssociations`，或再次运行 **MDRE: 注册默认文件关联**。卸载扩展后，如需恢复原有打开方式，请在 `workbench.editorAssociations` 中删除对应条目。

保存、自动保存、撤销与重做使用 VS Code 原生文档机制；MDRE 是可选的 Markdown 编辑器，与内置编辑器并存。

PDF 导出使用本机 Edge 或 Chrome；检测失败时可在 VS Code 设置中填写 `mdre.pdf.browserPath`。Word 导入导出需要另行安装 [Pandoc](https://pandoc.org/installing.html)。

MDRE 在本机运行；编辑器资源、公式字体与离线帮助随扩展提供，网络图片与外部链接的可用性取决于网络。

## 从 MDRE 升级

0.3.1 将扩展从 MDRE 更名为 MDRE，扩展标识由 `LaizhuangJi0601.mdre-vscode` 变为 `mdre.mdre`。VS Code 按扩展标识保存设置，因此升级时需安装一次新的 VSIX（不再需要旧版时可卸载），并检查扩展内的偏好设置。

| 项目 | MDRE 0.3.0 及更早 | MDRE 0.3.1 | 兼容方式 |
| --- | --- | --- | --- |
| 扩展标识 | `LaizhuangJi0601.mdre-vscode` | `mdre.mdre` | 安装新的 VSIX；迁移期间两个版本可以并存。 |
| 命令 | `mdre.open`、`mdre.new`、`mdre.reloadEditor`、`mdre.save`/`undo`/`redo`、`mdre.compileTex`、`mdre.chooseTexOutputDirectory`、`mdre.cleanTexArtifacts`、`mdre.table.*` | `mdre.open`、`mdre.new`、`mdre.reloadEditor`、`mdre.save`/`undo`/`redo`、`mdre.compileTex`、`mdre.chooseTexOutputDirectory`、`mdre.cleanTexArtifacts`、`mdre.table.*` | 旧的 `mdre.*` 命令仍注册为别名，已有快捷键与脚本继续可用。 |
| 自定义编辑器 | `mdre.editor`、`mdre.aux`、`mdre.table` | `mdre.editor`、`mdre.aux`、`mdre.table` | 自定义编辑器 ID 无法别名。升级后用**重新打开编辑器方式 → MDRE** 打开文档；按旧 ID 恢复的标签页会报错，重开即可。 |
| 设置 | `mdre.pdf.browserPath`、`mdre.tex.outputDirectory`、`mdre.tex.engine`、`mdre.tex.shellEscape` | `mdre.pdf.browserPath`、`mdre.tex.outputDirectory`、`mdre.tex.engine`、`mdre.tex.shellEscape` | 新键优先读取，未设置时回退到旧的 `mdre.*` 键。建议择机迁移；旧键不再出现在设置界面。 |

## 文档

- [使用指南](docs/help/usage.md)
- [语法参考](docs/help/syntax.md)
- [声明与许可](docs/help/third-party-notices.md)
- [更新记录](CHANGELOG.md)

另一种使用方式：[Windows 桌面版](https://github.com/LaizhuangJi0601/MDRE)。

## 开发

需要 Node.js 24 LTS、pnpm 12.x，以及用于调试的 VS Code。

```powershell
git clone https://github.com/LaizhuangJi0601/MDRE-for-VS-Code.git
cd MDRE-for-VS-Code
pnpm install --frozen-lockfile
pnpm build
pnpm package
```

`pnpm dev` 可在 VS Code 扩展开发宿主中调试；开发检查见[开发文档](docs/development.md)。

## 参与贡献

欢迎通过 [Issues](https://github.com/LaizhuangJi0601/MDRE-for-VS-Code/issues) 报告问题或提出建议，也可提交 Pull Request。报告问题时请附版本、操作步骤和最小 Markdown 示例；界面问题可附截图。涉及文档的改动，请同步维护中英文说明。

## 许可

MDRE 采用 [MIT 许可证](LICENSE)。感谢 [Tauri](https://tauri.app/)、[CodeMirror](https://codemirror.net/)、[ProseMirror](https://prosemirror.net/)、[markdown-it](https://github.com/markdown-it/markdown-it)、[KaTeX](https://katex.org/)、[MathLive](https://mathlive.io/)、[Mermaid](https://mermaid.js.org/) 与 [highlight.js](https://highlightjs.org/) 等开源项目。

第三方组件的版权与使用条件以原始许可证为准，见[声明与许可](docs/help/third-party-notices.md)。
