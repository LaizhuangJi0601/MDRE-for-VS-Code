# Changelog

## 0.3.4

- 插件名称继续沿用 MDRE，版本更新至 0.3.4，与桌面版 MarkFlow AW 使用同代功能代码与测试样例。
- Markdown 图片移除鼠标悬停缩略图与双击查看；图片改为懒加载、异步解码。图片默认宽度与拖拽缩放本版未改。
- 移除文件夹/大纲容器的透明度重播，展开不闪；更新文件树模块的分批/渐进加载实现（当前VS Code原生资源管理器不由该模块接管）。
- CSV/TSV：多格拖选、行列头选择、TSV多格复制剪切粘贴并自动扩行列、多格删除、上下行左右列插入与工作区内查找，保留原保存/撤销桥。
- XLSX/XLSM：只读显示公式栏（原文及缓存值）、字体/填充/对齐/富文本、安全链接、内嵌图片缩略图；无编辑或保存副本入口。
- Notebook单元离屏绘制、图片输出懒加载/异步解码，文件图标懒加载；独立图片查看器异步解码。
- 修复 VS Marketplace README：图标与截图改用 GitHub raw 绝对地址，不再依赖相对路径。

## 0.3.3

- Moved every PDF viewer tool into the editor toolbar above the page: page number, zoom out, zoom percentage, zoom in, zoom presets (custom, fit width, fit page, actual size, 50%–200%), single/two-page layout, text selection and hand tool. The floating overlay toolbar is gone and the toolbar is shared by PDF and Word.
- Added a page-thumbnail toggle to the editor toolbar. Hiding and showing the left thumbnail column is remembered between documents and restarts.
- Added a settings entry at the right end of the editor toolbar for PDF, Word, PowerPoint, image, spreadsheet, notebook and media viewers, opening the MarkFlow AW settings page; the table editor also has a settings button.
- Word documents now open as paginated A4 pages in a read-only reader with the same toolbar, page thumbnails, two-page layout, hand tool and zoom presets.
- Added PowerPoint preview: `.ppt` and `.pptx` files are converted to a temporary PDF (Microsoft PowerPoint COM first, LibreOffice as a fallback) and shown in the PDF viewer with selectable and copyable text. Legacy `.doc` files open through the same conversion path.
- MarkFlow AW is now registered as the default editor inside VS Code for Markdown, PDF, Word and PowerPoint files on first activation. Existing user associations are kept, only missing entries are added, and the automatic registration can be disabled with `markflow-aw.files.registerDefaultAssociations`. The command **MarkFlow AW: Register default file associations** applies it again.
- Restored the non-A4 reading width slider in the status bar (60%–100%, default 80%, centred), which was hidden by a missing document-kind marker.
- External edits to open Markdown, CSV and TSV files are now loaded immediately, written back and marked saved, and the webview always re-renders. The editor no longer silently drops a document update that carries the same version with different text. Files opened in the read-only viewers refresh automatically after an external change.
- Fixed the reader title bar and status area so all viewers use the VS Code theme in light and dark schemes.
- Added a unified right-click menu to Word documents: copy selected text, select all on the page, copy the page text and copy the whole document. PDF and PowerPoint already provide the same actions.
- Added Find inside the viewer toolbar for PDF, Word and PowerPoint: Ctrl+F or the magnifier button opens an inline find bar in the editor toolbar with match count, previous/next navigation, match highlighting and Esc to close.

## 0.3.2

- Fixed creating files and folders from the file tree context menu: the inline name input was inserted into a detached tree built before it was attached, so new files and folders were not created. Creating inside a folder now expands it and reveals the new entry.

## 0.3.1

- Renamed the extension from MDRE to MarkFlow AW. The extension ID is now `markflow-aw.markflow-aw`, the display name is **MarkFlow AW**, and the Marketplace icon and README use the new logo.
- All command, custom editor and configuration IDs moved from `mdre.*` to `markflow-aw.*`. The previous `mdre.open`, `mdre.new`, `mdre.reloadEditor`, `mdre.save`/`undo`/`redo`, `mdre.compileTex`, `mdre.chooseTexOutputDirectory`, `mdre.cleanTexArtifacts` and `mdre.table.*` commands remain registered as aliases, so existing keybindings and scripts keep working.
- Settings are read from `markflow-aw.pdf.browserPath` and `markflow-aw.tex.*` first and fall back to the previous `mdre.pdf.browserPath` and `mdre.tex.*` values, so upgrading does not reset the configured browser or TeX options.
- Custom editor IDs (`markflow-aw.editor`, `markflow-aw.aux`, `markflow-aw.table`) cannot be aliased; reopen documents with **Reopen Editor With → MarkFlow AW** once after upgrading. Because the extension ID changes, VS Code treats MarkFlow AW as a new extension: install the new VSIX and review the extension preferences.
- User-visible branding is now MarkFlow AW throughout: window title, welcome page, help dialog, export document titles and the TeX output channel. The TeX progress and error messages, table/image/spreadsheet/notebook/media viewers and the welcome page folder button are available in both English and Simplified Chinese.

## 0.2.7

- Fixed Mermaid diagrams failing to display when labels contain line breaks or other HTML tags; diagram source is normalized to valid SVG, and common diagram types, themes, and complex labels are covered.
- Reworked transitions into in-place cross-fades of about 0.8 seconds: outgoing content fades out where it is and incoming content fades in at its final position, with no sliding or fly-in motion. Fixed flickers during some view changes; composition input protection and reduced-motion support are kept.
- Settings now open as a popup inside the editor instead of a separate VS Code editor page, matching the desktop layout; apply, cancel, defaults, search, and language switching are unchanged.
- Exported `.docx` files follow the Markdown content without extra "document snapshot" titles.
- The A4 zoom level is remembered globally and reused for every newly opened document (25%–250%).
- Settings, help, and shortcuts windows reopen at their last position and are kept inside the visible screen.
- Body and monospace font choices now list fonts installed on the system.
- Improved rendering performance for long documents.
- Removed the "offline help" footer from the help page so the content area gets more room.
- Reviewed and fixed basic syntax rendering, in particular links and heading anchors.

## 0.2.6

- Added Word import and export with Pandoc, including common document structures and equations.
- Added English and Simplified Chinese interfaces, categorized settings with search and preview, and searchable offline help with chapter navigation.
- Refined settings draft recovery, dialog controls, resizing, and configurable fade transitions.
- Added 60%–100% reading width outside A4, four text alignments, and image display preferences across layouts.
- Improved selection-wide paragraph formatting, table menu organization, and composition input handling.
- Reduced duplicate font assets and loaded editor resources on demand.
- Updated extension details and version summaries in English.

## 0.2.5

- Added an image sidebar with document-order references, navigation, and folder access.
- Added shareable ZIP export containing Markdown and referenced local images.
- Added rich-text copying and HTML-to-Markdown pasting for common web, Word, and spreadsheet content.
- Added table column resizing, alignment, merging and splitting, and conversion to Markdown tables; HTML and PDF exports preserve table formatting.

## 0.2.4

- Fixed embedding of local images referenced by absolute file URLs in HTML and PDF exports.
- Consolidated the view, typography, table selection, search, and PDF improvements from 0.2.3.

## 0.2.3

- Consolidated editing presets and restored saved view combinations, including the F11 focus shortcut.
- Added px/em font-size controls, grouped context menus, and batch alignment for table selections.
- Fixed empty-list editing, numeric paragraphs, horizontal-rule deletion, and automatic saving.
- Improved save-status placement, previous-match search, and paged or long-page PDF export.

## 0.2.2

- Introduced the transparent MD logo and Marketplace icon.
- Refined the extension overview, repository metadata, and help entry points.

## 0.2.1

- Reorganized the formatting toolbar, context menus, export controls, and responsive settings.
- Added table-cell alignment controls and improved reading-mode feedback.
- Fixed startup theme restoration and explicit heading-anchor navigation; the outline follows reading position.
- Improved horizontal rules, HTML source editing, and help documentation.

## 0.2.0

- Introduced synchronized Markdown source and rich-text editing with VS Code saving, autosave, undo, and redo.
- Added formatting tools, tables, images, links, syntax highlighting, visual equation editing, and Mermaid diagrams.
- Added continuous and paged A4 layouts, zoom, outline navigation, and configurable typography and image display.
- Added HTML/PDF export and packaged the editor as a standalone VS Code extension.
