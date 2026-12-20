# User guide

MDRE combines Markdown source editing, rich text and reading in one workspace. See the [syntax reference](syntax.md) for supported markup and [notices and licenses](notices.md) for licensing.

## Getting started

Open a `.md` or `.markdown` file and run “MDRE: Open split editor”, or use Reopen Editor With → MDRE Split Editor. On first activation the extension registers MDRE as the default VS Code editor for Markdown, PDF, Word and PowerPoint files: missing entries are added and existing user associations are kept. Associations apply to files opened afterwards; reopen tabs that were already open. Disable this with `mdre.files.registerDefaultAssociations`, or run **MDRE: Register default file associations** to apply it again. If you uninstall the extension, remove those entries from `workbench.editorAssociations` to restore the previous editors.

VS Code manages files, workspaces, tabs and startup recovery. Save, undo and redo use native document operations. The initial view shows rich text; use the toolbar split button to show source. Show source by default controls the initial layout.

Settings and export are at the right end of the toolbar. Help is in Settings. When the toolbar is hidden, settings and export move to the bottom-right corner.

## Editing and formatting

Source and rich text stay synchronized and share undo history. Toolbar groups cover history, fonts, colors, paragraphs, insertion and structure. Scroll the toolbar horizontally in narrow windows. Reading mode supports selection, copying, search and export, while editing commands are disabled.

| Content | Operation |
| --- | --- |
| Text and paragraphs | Select text to apply bold, italic, underline, strikethrough, size, superscript, subscript or color. Heading and paragraph commands can apply to multiple selected lines or paragraphs. |
| Color and highlight | Apply a preset or choose a palette color. Use the context menu to reset text color or clear highlights. |
| Lists and structure | Insert lists, quotes, links and rules. Block actions move, delete, convert or edit source fragments. Enter or Backspace on an empty list item exits the list. |
| Equations | Double-click an equation to edit it visually with a virtual keyboard and display-equation numbering. OK writes source; Cancel or Esc discards changes. |
| Mermaid | Insert a diagram, then double-click it or choose Edit diagram to edit its source. Delete or Backspace removes it. |
| Code blocks | Edit code directly, select a language or collapse the block. Line numbers remain fixed; blocks taller than about 20 lines scroll internally. Light and dark code themes are available. |
| HTML and metadata | Original tags and attributes are retained. Edit simple inline text directly; use source or Block actions → Edit source fragment for complex structures. |

Underline is stored as `<u>text</u>`. Text sizes accept px and em; switching units uses 16px = 1em. Pixel presets range from 8 to 24px in 2px steps.

## Tables and cells

Edit cells directly; Enter inserts a line break. The Table context menu groups structural actions, alignment and widths. Each operation is one undo step.

| Action | Method |
| --- | --- |
| Selection | Drag across cells; Ctrl/Cmd+click toggles selection and Shift+click selects a rectangle. Select entire table selects all cells. |
| Insert and delete | Manage rows and columns through the context menu. Widths and merged spans adjust together; unsafe operations leave the original intact and report the problem. |
| Column widths | Drag a border to preview and release to commit; double-click to fit contents. Commands distribute columns, fit contents or restore automatic widths. Minimum width is 4% per column; total width stays within 100%. |
| Horizontal alignment | Left, center and right are exclusive. Markdown tables apply alignment by selected columns; HTML tables apply it by cell. |
| Vertical centering | Independent of horizontal alignment. First use converts the table to HTML. |
| Merge and split | Merge rectangular selections only. Contents join in reading order with line breaks; splitting retains the contents in the top-left cell. |
| Convert to Markdown | Available for HTML tables without merged or vertically centered cells. A warning describes information loss. Widths remain; column alignment follows the first row, with mixed alignment becoming left alignment. |

Manual widths are HTML comments after the table. Merging or vertical centering converts the whole table to HTML; other readers may show source or ignore styling. HTML/PDF export retains widths, merges and alignment. Merged cells are not split across pages.

## Images and resources

Inserting, dropping or pasting an original image file references its absolute path when available. Screenshots and images without an original file are stored in the persistent image library, with an `assets` fallback. Relative paths resolve from the Markdown directory. Unsaved documents also support images.

Default image display applies to **both A4 and non-A4 views**. Fit body width fills the content width proportionally. Natural size respects the source width and shrinks oversized images. Hover for a preview, open the viewer to rotate, or resize to update source.

Images lists names and paths in reference order. Click to locate a reference; double-click its name to open the local directory. Remote URLs and data URIs have no local folder. Moving original images can break absolute references; use a shareable copy when moving or sharing a document.

## PDF, Word, PowerPoint and code files

Run **MDRE: Open split editor** or the open command to open PDF, Word, PowerPoint, plain text and common code files.

- **PDF:** read-only in the MDRE viewer. All viewer tools sit in the editor toolbar above the page: page number `8 / 10`, − / + zoom, zoom percentage, zoom presets (custom, fit width, fit page, actual size and 50%–200%), single/two-page layout, text selection, hand tool, thumbnail toggle and Find. Ctrl+wheel zooms continuously by 0.5% within 10%–400%. Page thumbnails on the left jump to a page; the thumbnail button at the right end of the toolbar hides or shows the column and remembers the choice. Ctrl+F or the magnifier button opens the find bar inside the editor toolbar: search the whole document with match highlighting, previous/next navigation and an `n / m` counter; Esc closes it and clears highlights. The context menu copies the selection, selects the current page, copies the page text or all text. Large files are read on demand.
- **Word:** opens as paginated A4 pages in a read-only reader with the same tools (page number, zoom, presets, two-page layout, selection/hand tool, thumbnail toggle and Find) and page thumbnails on the left. Ctrl+F searches and highlights text, and the context menu matches PDF (copy selection, select all on page, copy page text, copy all text). Body text, lists, tables and images are kept; Word equations and complex layouts may simplify. The document stays read-only. Use Word itself or a PDF export when exact layout matters.
- **PowerPoint:** `.ppt` and `.pptx` files are converted to a temporary PDF and shown in the PDF viewer with selectable and copyable text and the same tools as PDF, including in-toolbar Find and highlight and the copy context menu. Conversion uses Microsoft PowerPoint COM first and LibreOffice as a fallback; when neither is available the viewer explains how to install one or save the presentation as PDF. Temporary files are deleted when the preview closes. Legacy `.doc` files use the same Word conversion path.
- **Plain text and code:** open in VS Code's own editor with syntax highlighting, line numbers, editing, saving and undo.

The right end of the editor toolbar always provides a settings button. Image, XLSX, notebook and media viewers use the same entry.

## Tables, images and other files

- **XLSX / XLSM:** open in the MDRE read-only viewer with multiple sheets, row and column headers, values, dates and merged cells; large sheets load progressively.
- **CSV / TSV:** open in the MDRE table editor with editable cells and add/delete rows and columns. Ctrl+S or the Save button writes the text back, undo/redo use VS Code's native history, and a settings button sits at the right of the table toolbar.
- **Images:** PNG, JPEG (.jpg/.jpeg/.jpe), WebP, GIF, BMP, SVG and ICO open in the MDRE viewer with 10%–400% zoom, fit, 1:1, drag panning and 90° rotation.
- **HTML / HTM:** open in VS Code's own editor.
- **Audio / video:** MP3, WAV, M4A, AAC, OGG, FLAC, MP4, WebM, M4V and MOV play in the system media controls.
- **Notebook (.ipynb):** read-only display of Markdown, code and outputs without executing code.
- **TeX (.tex):** edit in VS Code's own editor, run **MDRE: Compile TeX** from the Command Palette, and open the compiled PDF beside the source. The extension drives the full local TeX Live toolchain: latexmk runs xelatex, lualatex or pdflatex and automatically invokes bibtex, biber and makeindex for multiple passes. `% !TEX program` and `% !TEX root` are honored, the working directory is detected when templates or figures live above the source, and logs go to the MDRE TeX output channel. Configure `mdre.tex.outputDirectory`, `mdre.tex.engine` and `mdre.tex.shellEscape` in Settings; use **MDRE: Choose TeX Output Directory** to pick a folder and **MDRE: Clean TeX Artifacts** to remove intermediate files while keeping the PDF and log. `.log` files open, edit and save like plain text in VS Code's editor.

## Folders

The welcome page Open folder button invokes VS Code's open-folder command. Renaming, copying paths, revealing and creating files and folders are provided by the VS Code Explorer.

## Views and reading

The view menu provides four presets; manual changes display Custom view. The last combination is restored on reopening.

| View | A4 | Source | Sidebar | Toolbar |
| --- | --- | --- | --- | --- |
| Full editing | Off | Shown | Shown | Shown |
| Focus mode | On | Hidden | Shown | Hidden |
| Immersive focus | On | Hidden | Hidden | Hidden |
| A4 view | On | Hidden | Shown | Shown |

F11 switches between Focus mode and Full editing. Sidebar and toolbar visibility are independent. Reading mode temporarily hides source and disables editing; returning to editing restores the previous source preference.

- **Non-A4 width:** the status slider ranges from 60% to 100%, initially 80% for new configurations. It remembers changes and affects screen reading only. Text defaults to justified alignment; choose justified, left, center or right under Settings → Paper & images.
- **Interface scale:** Settings → Appearance & reading offers an 80%–200% scale in 10% steps with a dropdown and −/+ buttons, or Ctrl+Shift+wheel for quick changes. It enlarges the title bar, menus, toolbar, sidebar, status bar, Find bar and dialogs; body and source text are unaffected. Changes apply immediately and are remembered.
- **A4 layout:** 210 × 297mm paper, continuous or paged, with independent left, center, right or justified body alignment.
- **Zoom and pages:** Ctrl+wheel in the preview zooms from 25% to 250%. The zoom level is saved: reopening keeps the last ratio, and every document you open afterwards uses it. Paged layout calculates paper first, then scales it. One to three pages fit per row; page numbers follow reading order.
- **Reading position:** reopening restores the reading anchor and source scroll. Visible text coordinates scrolling across continuous, paged and zoomed layouts.

Page numbers, gaps and paper decorations do not change Markdown or create undo steps. Oversized indivisible blocks and cells scroll internally.

## Saving and synchronization

VS Code manages saving, Save as, undo, redo, encoding, file paths and external changes. MDRE asks the host to autosave modified named documents every 60 seconds, deferring composition, conflicts and file operations. Save unnamed files manually first.

Changes made by another program to an open Markdown, CSV or TSV file are loaded immediately, written back to the document and marked saved, with no conflict dialog, and the editor always re-renders. Read-only viewers (PDF, Word, PowerPoint, images, spreadsheet, notebook, media) refresh automatically when the source file changes outside VS Code: PDF keeps the page and zoom, Word keeps the scroll position. A deleted file only shows a notice and leaves the open content unchanged. File and tab behavior follows VS Code.

At 1MiB of UTF-8 source, preview updates become manual to keep typing responsive. Refresh or Ctrl+Shift+R updates rendering.

Parsing and rendering of long documents have been optimized: large text-heavy files (roughly 130 KB and above) parse faster and accept input more smoothly. While typing continuously, the character and word counts in the status bar may lag up to about 0.2 seconds; the final values are unchanged.

## Search and navigation

Ctrl+F opens Find; Ctrl+H opens Replace. Case matching, whole words and regular expressions are supported. Enter selects the next result and Shift+Enter the previous result. Replacement can be undone. The Find bar opens above the document instead of using the sidebar, spans source and preview when source is shown, and uses matching up and down arrow icons.

The outline follows heading hierarchy and reading position. Clicking a heading positions it near the top. Document TOCs and internal links use heading anchors; an internal link may use `#heading-text`, `#sec-…` or an explicit ID, case and URL-encoding differences are ignored, and duplicate headings resolve to the first one. Explicit IDs provide stable addresses. A relative `.md` link such as `[other](other.md)`, optionally with a `#section` anchor, opens the target document through VS Code when clicked in editing or reading mode; an unsaved document asks you to save it first. Go to line is available through the menu and shortcut.

## Copying and pasting

Copy as rich text (Ctrl+Shift+C) copies the selection, or the whole rendered document when nothing is selected, as both HTML and plain text. Common text formatting, lists, tables, links and images remain; page numbers and line numbers are excluded. Source-pane copying always produces Markdown.

MDRE text colors fall back to underline; highlights and sizes fall back to bold. Unsupported mappings are reported. Ctrl+V converts clipboard HTML to Markdown, falling back to plain text if conversion fails.

| Clipboard content | Handling |
| --- | --- |
| Headings, paragraphs, lists, quotes, code, links and plain tables | Convert to Markdown, including common Word headings/lists and Excel or web tables. |
| Colors, fonts, sizes, spacing and alignment | Ignore formatting Markdown cannot express and report its count. |
| Merged tables or complex cell contents | Simplify to paragraphs or text and report the change. |
| Embedded data URI images | Store in the persistent library with content-based deduplication. |
| HTTPS images | Retain URLs; offline availability depends on the source. |
| Unreadable temporary images | Skip and report the count. |

Scripts, iframes and event attributes are removed. HTML above 5MB or more than 20 images falls back to plain text. Code always pastes as plain text. Finish IME composition before pasting. One paste creates one undo step.

## Export and sharing

Export uses a content snapshot without changing source Markdown or images. It does not mark unsaved edits as saved. Word and shareable-copy actions are disabled when no document is open.

| Format | Purpose and scope |
| --- | --- |
| HTML | Embeds local images and retains equations, diagrams and common formatting for offline reading. |
| PDF | A4 pages or a vertical long page. Exceeding the print engine limit requires paged export. PDF printing uses a detected system Edge/Chrome browser; the executable can be configured in VS Code settings. |
| Shareable copy | ZIP containing Markdown and readable local images with relative references. Remote images and data URIs are not collected; missing files are skipped and reported. |
| Word (.docx) | Local Pandoc conversion; see Word conversion below. |

Shareable copies retain existing relative paths within the document directory. Absolute image references are collected under `images/` using content hashes. The status bar reports the output path, size and warnings.

## Word conversion

Convert between `.docx` and Markdown using an external Pandoc installation. MDRE does not bundle, download or upgrade Pandoc. Word and TeX installations are unnecessary. Legacy `.doc` and TeX conversion are outside the supported scope.

### Configure Pandoc

Settings → Word conversion displays the current executable. Automatic detection checks PATH and common installation folders; showing a result does not pin the path. Selecting or entering a path overrides detection; clearing it restores automatic detection.

On Windows, specify the **full path to `pandoc.exe`**, such as `D:\Tools\Pandoc\pandoc.exe`, not its folder or extra command arguments. On macOS/Linux, specify the `pandoc` executable. Install it from the [Pandoc website](https://pandoc.org/installing.html), then use Detect Pandoc to check its path and version.

### Import and export

| Action | Method |
| --- | --- |
| Import Word | Export → Import Word (.docx), then choose a new `.md` path. Existing Markdown files are never overwritten. The new document opens after conversion; the Word original stays intact. |
| Export Word | Export → Export Word (.docx). An optional reference `.docx` controls styles; leaving it empty uses Pandoc defaults. The exported document follows the Markdown body and adds no extra title such as "MDRE document snapshot". |
| Images | Import extracts embedded images to a sibling `name.assets-unique-id` folder with relative references. Keep the folder when moving or sharing. Missing images stop Word export and are reported. |
| Equations and structure | Common text, lists, code, links, plain tables and equations are supported. Equations become native Word equations and can return to Markdown. |

Complex headers/footers, sections, revisions, comments, floating objects, fields and page layouts may simplify. Colors, sizes and complex tables are not guaranteed to round-trip exactly. Review important equations, references and tables. Canceling, failure or timeout preserves the original.

## Settings and shortcuts

Settings opens as a popup inside the Markdown editor, matching the desktop layout. In PDF, Word, PowerPoint, image, spreadsheet, notebook and media viewers, and in the table editor, the settings button at the right end of the toolbar opens a separate **MDRE Settings** page; both use the same settings and apply immediately. Categories cover Appearance & reading, Paper & images, Sidebar navigation, Editing & files, Word conversion and Keyboard shortcuts. Search finds options; the reading preview appears only in Appearance. Changes take effect and save immediately; there is no Apply or Cancel button.

| Action | Effect |
| --- | --- |
| Close | Close Settings; changes are already saved. |
| Reset this category | Reset only the current category and apply it immediately. |
| Help | Open offline help. |

Language offers Simplified Chinese and English and applies to menus, tooltips, welcome, settings and offline help. Documents, file paths and original license texts are preserved. Startup mode applies at the next launch. Body and monospace font choices list fonts installed on the system. Animations offer System, On and Off; System follows reduced-motion preferences. Transitions cross-fade in place for about 0.4 seconds: outgoing content fades out where it is, incoming content fades in at its final position, and nothing slides. The text input surface stays steady during composition input. Settings and help popups remember their last position, reopen there, and are kept inside the visible viewport.

Help and Keyboard shortcuts use title-bar controls. Desktop auxiliary windows use native minimize, maximize, close and edge resizing. Embedded windows provide equivalent controls and resizing at all edges; minimize collapses the content, and maximize toggles the available viewport. Help has no bottom Close button. Esc closes help.

| Default shortcut | Action |
| --- | --- |
| Ctrl+S / Ctrl+Shift+S | Save / Save as |
| Ctrl+Z / Ctrl+Y or Ctrl+Shift+Z | Undo / Redo |
| Ctrl+F / Ctrl+H | Find / Replace |
| Ctrl+Shift+V | Editing / reading mode |
| Ctrl+Shift+O | Toggle sidebar |
| Ctrl+G | Go to line |
| Ctrl+Shift+R | Refresh preview |
| Ctrl+U / Ctrl+Shift+C | Underline / Copy as rich text |
| F11 | Focus mode / Full editing |

Focus a shortcut field and press a combination; Esc restores its default. Help and equation resources work offline. External links open through the host only when clicked. Help search filters the current document; chapter navigation jumps within it.
