<p align="center"><img src="https://raw.githubusercontent.com/LaizhuangJi0601/MDRE-for-VS-Code/main/media/icon.png" alt="MDRE" width="104"></p>

<h1 align="center">MDRE for VS Code</h1>

<p align="center"><strong>One Markdown document. Two ways to edit.</strong><br>Synchronized Markdown source and rich-text editing inside VS Code.<br><sub>VS Code 1.95+ · English / 简体中文</sub></p>

<p align="center">
  <a href="https://github.com/LaizhuangJi0601/MDRE-for-VS-Code/blob/main/CHANGELOG.md"><img src="https://img.shields.io/badge/version-0.3.4-2878d5" alt="Version 0.3.4"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-5b8c70" alt="MIT license"></a>
  <a href="https://code.visualstudio.com/"><img src="https://img.shields.io/badge/VS_Code-1.95%2B-667085" alt="VS Code 1.95+"></a>
</p>

<p align="center"><a href="#features">Features</a> · <a href="#getting-started">Getting started</a> · <a href="#documentation">Documentation</a> · <a href="#development">Development</a> · <a href="#license">License</a></p>

<p align="center"><strong>English</strong> · <a href="README.zh-CN.md">简体中文</a></p>

## Features

- **Edit source and rich text together.** Keep both panes synchronized, or work in rich text alone, with formatting for headings, lists, links, and text from the toolbar and context menus.
- **Write equations, diagrams, and code.** Render math with KaTeX, edit equations visually with MathLive, use Mermaid diagrams across common diagram types, and highlight code with selectable themes.
- **Choose a reading layout.** Read or edit in continuous or paged A4 layouts with adjustable zoom, or adjust the reading width and choose among four text alignments outside A4.
- **Work with tables and images.** Resize columns, align or merge cells, split merged cells, and browse image references in document order.
- **Export and exchange content.** Export HTML, PDF, or a shareable ZIP, copy rich text, and paste HTML as Markdown.
- **Convert Word documents.** Import and export `.docx` files through a separately installed Pandoc.
- **View PDF and Word documents.** Open PDFs in the MDRE viewer and read Word files as paginated A4 pages. The editor toolbar holds page number, zoom percentage, zoom presets, single/two-page layout, text selection, hand tool, page-thumbnail toggle and Find. Ctrl+F searches PDF, Word and PowerPoint text with match highlighting; the right-click menu copies the selection, the current page or the whole document.
- **Preview presentations.** Open `.ppt` and `.pptx` files as a PDF preview with selectable text; legacy `.doc` files use the same conversion path.
- **Open documents with predictable defaults.** After installation MDRE registers itself as the VS Code default editor for Markdown, PDF, Word and PowerPoint files, keeping any associations you already set.
- **Keep files in sync.** External edits to open Markdown, CSV and TSV files are applied immediately and saved; read-only viewers refresh when the file changes outside VS Code.
- **Reach settings from any viewer.** The settings page opens from the right end of the toolbar in PDF, Word, PowerPoint, image, spreadsheet, notebook, media and table views.
- **Open text and code files.** Plain text and common code files open from the MDRE open command in VS Code's own editor with highlighting and editing.
- **View spreadsheets and images.** Open XLSX/XLSM workbooks read-only, edit CSV/TSV files in a table editor, and view images with zoom, fit, rotation and panning.
- **Compile TeX.** Open `.tex` files in VS Code's editor, run **MDRE: Compile TeX**, and open the compiled PDF beside the source. The full local TeX Live toolchain runs latexmk with bibliography and index support; configure the output folder, engine and shell-escape, clean intermediate files, and edit `.log` output like plain text.
- **Open more documents.** Read notebooks, play audio and video, and preview HTML in VS Code's editor.
- **Open folders.** Use the welcome page Open folder button to pick a workspace folder.
- **Edit tables.** CSV and TSV files open in an editable MDRE table with native undo, redo and save.
- **Find above the editor.** Search and replace open above the document instead of using the sidebar, with consistent previous and next arrows.
- **Scale the interface.** Resize menus, dialogs and the status bar from 80% to 200% without changing body text.
- **Set up your workspace.** Open settings as a popup inside the editor with immediate apply, and choose light or dark themes, English or Simplified Chinese, view presets, system fonts, and searchable offline help with chapter navigation.

## Screenshot

![MDRE for VS Code with synchronized Markdown source and rich-text views](https://raw.githubusercontent.com/LaizhuangJi0601/MDRE-for-VS-Code/main/media/screenshots/editor.png)

## Getting started

Install MDRE from the Marketplace, or install the VSIX package and run:

```powershell
code --install-extension .\MDRE-vscode-0.3.4.vsix --force
```

Reload VS Code, open a `.md` or `.markdown` file, and choose **Reopen Editor With → MDRE Split Editor**; you can also run **MDRE: Open split editor** from the Command Palette. The same command opens PDF, Word, PowerPoint, image, spreadsheet, notebook and media files in the MDRE viewer and text or code files in the editor. The editor shows rich text first, and the split-view button reveals the Markdown source.

On first activation MDRE adds default editor associations for Markdown, PDF, Word and PowerPoint inside VS Code. Existing associations are kept, and only missing entries are added. Disable this with `mdre.files.registerDefaultAssociations`, or run **MDRE: Register default file associations** to apply it again. Associations apply to files opened afterwards; reopen tabs that were already open before registration. If you uninstall the extension, remove those entries from `workbench.editorAssociations` so the files fall back to their previous editors.

Saving, autosave, undo and redo use VS Code's document model. MDRE is an optional Markdown editor that works alongside the built-in editor.

PDF export uses Microsoft Edge or Google Chrome; set `mdre.pdf.browserPath` if detection fails. Word import and export use a separately installed [Pandoc](https://pandoc.org/installing.html).

MDRE runs locally. Editor resources, equation fonts and offline help are bundled; remote images and external links need network access.

## Upgrading from MDRE

Version 0.3.1 renames the extension from MDRE to MDRE. The extension ID changes from `LaizhuangJi0601.mdre-vscode` to `mdre.mdre`, so VS Code treats it as a new extension: install the new VSIX once (uninstall the old extension when you no longer need it) and review the extension preferences, which VS Code stores per extension ID.

| Item | MDRE 0.3.0 and earlier | MDRE 0.3.1 | Compatibility |
| --- | --- | --- | --- |
| Extension ID | `LaizhuangJi0601.mdre-vscode` | `mdre.mdre` | Install the new VSIX; both versions may coexist while you migrate. |
| Commands | `mdre.open`, `mdre.new`, `mdre.reloadEditor`, `mdre.save`/`undo`/`redo`, `mdre.compileTex`, `mdre.chooseTexOutputDirectory`, `mdre.cleanTexArtifacts`, `mdre.table.*` | `mdre.open`, `mdre.new`, `mdre.reloadEditor`, `mdre.save`/`undo`/`redo`, `mdre.compileTex`, `mdre.chooseTexOutputDirectory`, `mdre.cleanTexArtifacts`, `mdre.table.*` | The old `mdre.*` command IDs remain registered as aliases, so existing keybindings and scripts keep working. |
| Custom editors | `mdre.editor`, `mdre.aux`, `mdre.table` | `mdre.editor`, `mdre.aux`, `mdre.table` | Custom editor IDs cannot be aliased. Reopen documents with **Reopen Editor With → MDRE** after upgrading; tabs restored with an old ID show an error until reopened. |
| Settings | `mdre.pdf.browserPath`, `mdre.tex.outputDirectory`, `mdre.tex.engine`, `mdre.tex.shellEscape` | `mdre.pdf.browserPath`, `mdre.tex.outputDirectory`, `mdre.tex.engine`, `mdre.tex.shellEscape` | Both are read: the new key wins, then the old `mdre.*` key is used as a fallback. Move the values when convenient; the old keys are no longer listed in Settings. |

## Documentation

- [User guide](docs/help/en/usage.md)
- [Syntax reference](docs/help/en/syntax.md)
- [Notices and licenses](docs/help/en/notices.md)
- [Changelog](CHANGELOG.md)

Looking for the desktop edition? See [MDRE for Windows](https://github.com/LaizhuangJi0601/MDRE).

## Development

Use Node.js 24 LTS and pnpm 12.x, with VS Code for extension debugging.

```powershell
git clone https://github.com/LaizhuangJi0601/MDRE-for-VS-Code.git
cd MDRE-for-VS-Code
pnpm install --frozen-lockfile
pnpm build
pnpm package
```

`pnpm dev` starts an Extension Development Host. See [development notes](docs/development.md) for checks and tooling.

## Contributing

Bug reports, suggestions, and pull requests are welcome. Use [Issues](https://github.com/LaizhuangJi0601/MDRE-for-VS-Code/issues) with the version, reproduction steps, and a small Markdown example; include a screenshot for visual issues. Keep the English and Chinese documentation aligned.

## License

MDRE is released under the [MIT License](LICENSE). It builds on projects including [Tauri](https://tauri.app/), [CodeMirror](https://codemirror.net/), [ProseMirror](https://prosemirror.net/), [markdown-it](https://github.com/markdown-it/markdown-it), [KaTeX](https://katex.org/), [MathLive](https://mathlive.io/), [Mermaid](https://mermaid.js.org/), and [highlight.js](https://highlightjs.org/).

Third-party copyright and usage terms remain governed by their original licenses. See [notices and licenses](docs/help/en/notices.md).
