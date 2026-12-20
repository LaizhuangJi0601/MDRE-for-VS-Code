import { CodeEditor } from '../formats';
import { codeLanguageFor, detectFileKind, imageMimeFor, mediaMimeFor } from '../formats';
import { renderDocx, type DocxHeading } from '../formats';
import { PdfViewer, type PdfErrorCode } from '../pdf';
import { ImageViewer } from '../image';
import { WorkbookViewer, CsvEditor, delimiterFor } from '../spreadsheet';
import { renderNotebook } from '../notebook';
import { pdfAssetUrls } from './pdf-assets';
import '../pdf/viewer.css';
import '../image/viewer.css';
import '../spreadsheet/spreadsheet.css';
import '../spreadsheet/csv-extra.css';
import '../spreadsheet/xlsx/xlsx.css';
import '../notebook/notebook.css';

// v0.3.1：桌面主窗口内的非 Markdown 文档视图。
// - txt/代码/HTML/TeX：CodeMirror 编辑区，可编辑、保存仍走主窗口文档模型；
// - CSV/TSV：表格编辑器写回文档源码；XLSX：只读工作簿；
// - docx：mammoth 渲染的只读连续阅读区；pdf：pdf.js 查看器；图片：缩放/旋转/平移；
// - 音视频：系统 WebView2 原生播放；Notebook：只读单元格渲染；TeX：编辑 + 本地 TeX Live 编译预览。
// 平台差异（文件读取、保存、错误提示、TeX 编译）全部通过 options 注入，桌面与插件共用同一实现。
export type AuxKind = 'code' | 'text' | 'docx' | 'pdf' | 'image' | 'sheet' | 'csv' | 'html' | 'media' | 'notebook' | 'tex';
export type AuxDocumentView = {
  id: string;
  kind: AuxKind;
  title: string;
  path: string | null;
  source: string;
};
export type AuxAppearance = { fontFamily: string; fontSize: number; lineHeight: number; theme: 'light' | 'dark' };
export type TexToolchain = { engine: string; path: string; version: string; latexmk?: string | null; texlive_root?: string | null; tools?: string[] };
export type TexCompileResult = { success: boolean; pdf_path?: string | null; output_dir?: string; artifact_dir?: string; log: string; engine: string; duration_ms: number };
export type TexArtifact = { name: string; size: number };
export type AuxViewState = { kind?: string; scroll?: number; page?: number; zoom?: number; rotation?: number; fit?: string; sheet?: number; split?: number; time?: number };
export type TexConfig = { outputDir: string; engine: 'auto' | 'xelatex' | 'lualatex' | 'pdflatex'; shellEscape: boolean };
export type AuxViewOptions = {
  readRange: (path: string, start: number, end: number) => Promise<Uint8Array>;
  fileLength: (path: string) => Promise<number>;
  readArrayBuffer: (path: string) => Promise<ArrayBuffer>;
  readMedia: (path: string) => Promise<Uint8Array>;
  onCodeChange: (docId: string, text: string) => void;
  labels: () => Record<string, string>;
  appearance: () => AuxAppearance;
  fail: (reason: unknown) => void;
  message: (text: string) => void;
  compileTex?: (path: string, options: { engine: string; outputDir: string; shellEscape: boolean }) => Promise<TexCompileResult>;
  compileTexPreview?: (path: string, options: { engine: string; shellEscape: boolean }) => Promise<TexCompileResult>;
  detectTex?: () => Promise<TexToolchain>;
  texConfig?: () => TexConfig;
  setTexConfig?: (patch: Partial<TexConfig>) => void | Promise<void>;
  pickTexOutputDir?: () => Promise<string | null>;
  texExportDir?: () => string;
  listTexArtifacts?: (artifactDir: string) => Promise<TexArtifact[]>;
  exportTexArtifacts?: (artifactDir: string, outputDir: string, names: string[]) => Promise<string[]>;
  discardTexArtifacts?: (artifactDir: string) => Promise<void>;
  cleanTexArtifacts?: (path: string, outputDir: string) => Promise<string[]>;
  saveNow?: (docId: string) => Promise<void>;
  openPath?: (path: string) => Promise<unknown>;
  texDocumentInfo?: (path: string) => Promise<{ workdir: string; headings: { level: number; text: string; line: number }[]; images: { raw: string; resolved: string; exists: boolean }[] }>;
  loadViewState?: (path: string) => AuxViewState | null;
  saveViewState?: (path: string, state: AuxViewState) => void;
};

type Elements = {
  panes: HTMLElement; codePane: HTMLElement; codeHost: HTMLElement; codeTitle: HTMLElement; codeLanguage: HTMLElement;
  renderPane: HTMLElement; render: HTMLElement; docxView: HTMLElement; pdfView: HTMLElement;
  auxPane: HTMLElement; auxHost: HTMLElement; auxTitle: HTMLElement; auxState: HTMLElement;
  sourcePane: HTMLElement; divider: HTMLElement; renderTitle: HTMLElement; previewState: HTMLElement;
  outlineList: HTMLElement; outlineEmpty: HTMLElement; outlineCount: HTMLElement; thumbnails: HTMLElement;
};

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const IMAGE_LABELS = {
  zoomIn: '放大', zoomOut: '缩小', fit: '适应窗口', actual: '1:1', rotateLeft: '向左旋转 90°', rotateRight: '向右旋转 90°', reset: '复位',
  loading: '正在载入图片…', error: '无法打开此图片。', panHint: '拖动平移', largeImage: '图片较大，缩放与拖动可能变慢。',
};
const TABLE_LABELS = {
  sheets: '工作表', rows: '行', columns: '列', loading: '正在载入表格…', error: '无法打开此表格。', empty: '空工作表',
  addRow: '添加行', addColumn: '添加列', deleteRow: '删除行', deleteColumn: '删除列', save: '保存', moreRows: '显示更多', cell: '单元格', notRecalculated: '未重新计算', findPlaceholder: '在工作表中查找', findNext: '查找下一个', findEmpty: '没有匹配项', closeFind: '关闭查找',
};
const NOTEBOOK_LABELS: Record<string, string> = {
  'notebook.error.json': '此 Notebook 不是有效的 JSON。', 'notebook.error.structure': '此 Notebook 缺少 cells 数组。',
  'notebook.unknownCell': '不支持的单元格类型：{type}', 'notebook.unknownOutput': '不支持的输出类型：{type}',
  'notebook.unsupportedOutput': '无法显示输出类型 {type}。', 'notebook.invalidImage': '内嵌图片无法显示。',
  'notebook.expand': '展开', 'notebook.in': '输入', 'notebook.empty': '此 Notebook 没有单元格。',
};

export class AuxViews {
  private codeEditors = new Map<string, { wrapper: HTMLElement; editor: CodeEditor }>();
  private docxCache = new Map<string, { html: string; headings: DocxHeading[] }>();
  private viewer: PdfViewer | null = null;
  private auxCodeEditor: CodeEditor | null = null;
  private texCompile: (() => Promise<void>) | null = null;
  private compilingTex = false;
  private auxZooms = new Map<string, number>();
  private texInfo: { workdir: string; headings: { level: number; text: string; line: number }[]; images: { raw: string; resolved: string; exists: boolean }[] } | null = null;
  private texInfoSource = '';
  private texArtifacts = new Map<string, string>();
  private imageViewer: ImageViewer | null = null;
  private pendingViewState: AuxViewState | null = null;
  private texSplitRatio = 50;
  private texScrollTop = 0;
  private active: AuxDocumentView | null = null;
  private activeKey = '';
  private cleanup: (() => void) | null = null;
  private elements: Elements;

  constructor(private options: AuxViewOptions) {
    this.elements = {
      panes: $('panes'), codePane: $('code-pane'), codeHost: $('code-host'), codeTitle: $('code-title'), codeLanguage: $('code-language'),
      renderPane: $('render-pane'), render: $('render'), docxView: $('docx-view'), pdfView: $('pdf-view'),
      auxPane: $('aux-pane'), auxHost: $('aux-host'), auxTitle: $('aux-title'), auxState: $('aux-state'),
      sourcePane: $('source-pane'), divider: $('divider'), renderTitle: $('render-title'), previewState: $('preview-state'),
      outlineList: $('outline-list'), outlineEmpty: $('outline-empty'), outlineCount: $('outline-count'), thumbnails: $('pdf-thumbnails'),
    };
  }

  static isAux(kind: string): kind is AuxKind {
    return ['code', 'text', 'docx', 'pdf', 'image', 'sheet', 'csv', 'html', 'media', 'notebook', 'tex'].includes(kind);
  }
  static kindOf(path: string | null): 'markdown' | AuxKind {
    if (!path) return 'markdown';
    const kind = detectFileKind(path);
    return kind === 'markdown' ? 'markdown' : kind as AuxKind;
  }

  // 显示某个非 Markdown 文档；同一文档重复调用只刷新可见性，保留编辑/阅读状态。
  show(doc: AuxDocumentView) {
    const key = `${doc.id}:${doc.kind}`;
    if (this.activeKey && this.activeKey !== key) this.captureCurrent();
    this.active = doc;
    if (this.activeKey === key) { this.revealPanes(); return; }
    this.pendingViewState = doc.path ? this.options.loadViewState?.(doc.path) ?? null : null;
    this.activeKey = key;
    this.hideAllPanels();
    this.elements.sourcePane.hidden = true;
    this.elements.divider.hidden = true;
    this.elements.previewState.textContent = '';
    if (doc.kind === 'code' || doc.kind === 'text') this.showCode(doc);
    else if (doc.kind === 'docx') void this.showDocx(doc);
    else if (doc.kind === 'pdf') this.showPdf(doc);
    else if (doc.kind === 'image') void this.showImage(doc);
    else if (doc.kind === 'sheet') void this.showSheet(doc);
    else if (doc.kind === 'csv') this.showCsv(doc);
    else if (doc.kind === 'html') this.showHtml(doc);
    else if (doc.kind === 'media') void this.showMedia(doc);
    else if (doc.kind === 'notebook') this.showNotebook(doc);
    else void this.showTex(doc);
  }

  // 恢复 Markdown 文档视图：隐藏所有辅助面板，由主窗口继续控制源码栏与渲染栏。
  hide() {
    this.captureCurrent();
    this.active = null;
    this.activeKey = '';
    this.hideAllPanels();
    this.elements.renderTitle.textContent = '渲染页面';
    this.elements.previewState.textContent = '';
  }

  // 读取当前辅助查看器的位置/缩放，由主窗口按路径保存，关闭再打开（含重启）时恢复。
  captureCurrent() {
    const doc = this.active;
    if (!doc?.path) return;
    const state: AuxViewState = { kind: doc.kind };
    if (doc.kind === 'pdf' && this.viewer) { state.page = this.viewer.getPage(); state.zoom = this.viewer.getZoom(); }
    else if (doc.kind === 'image' && this.imageViewer) { state.zoom = this.imageViewer.getZoom(); state.rotation = this.imageViewer.getRotation(); state.fit = this.imageViewer.getFitMode(); }
    else if (doc.kind === 'docx') { const view = this.elements.docxView; state.scroll = view.scrollTop; state.zoom = this.auxZooms.get(doc.path ?? doc.id) ?? 100; }
    else if (doc.kind === 'sheet' || doc.kind === 'csv') {
      const host = this.elements.auxHost.firstElementChild as HTMLElement | null;
      state.scroll = host?.scrollTop ?? 0; state.zoom = this.auxZooms.get(doc.path ?? doc.id) ?? 100;
      const active = this.elements.auxHost.querySelector<HTMLElement>('.mdre-sheet-tab.is-active');
      if (active) state.sheet = [...(active.parentElement?.children ?? [])].indexOf(active);
    } else if (doc.kind === 'tex') {
      state.scroll = this.texScrollTop || this.auxCodeEditor?.getView().scrollDOM.scrollTop || 0;
      state.split = this.texSplitRatio;
    } else if (doc.kind === 'code' || doc.kind === 'text') {
      const editor = this.codeEditors.get(doc.id)?.editor; state.scroll = editor?.getView().scrollDOM.scrollTop ?? 0;
    } else if (doc.kind === 'notebook' || doc.kind === 'html') {
      const host = this.elements.auxHost.firstElementChild as HTMLElement | null;
      state.scroll = host?.scrollTop ?? 0;
    }
    this.options.saveViewState?.(doc.path, state);
  }

  // 保存成功后由主窗口调用：TeX 文档保存即编译一次；手动编译主动保存时跳过，避免重复编译。
  afterSave(_docId: string) {
    // v0.3.1：TeX 改为打开时预编译 + 手动“开始编译”，保存不再触发编译。
    void _docId;
  }

  destroy(docId: string) {
    if (this.active?.id === docId) this.captureCurrent();
    const entry = this.codeEditors.get(docId);
    if (entry) { entry.editor.destroy(); entry.wrapper.remove(); this.codeEditors.delete(docId); }
    this.docxCache.delete(docId);
    const artifact = this.texArtifacts.get(docId);
    if (artifact) { this.texArtifacts.delete(docId); void this.options.discardTexArtifacts?.(artifact); }
    if (this.active?.id === docId) { this.cleanup?.(); this.cleanup = null; if (this.active.kind === 'pdf') this.closeViewer(); }
  }

  refreshAppearance() {
    for (const { editor } of this.codeEditors.values()) editor.refreshAppearance();
  }

  // 供状态栏显示当前代码/HTML/TeX 视图的行列位置。
  codePosition(): { line: number; column: number } | null {
    if (!this.active) return null;
    const editor = this.active.kind === 'code' || this.active.kind === 'text' ? this.codeEditors.get(this.active.id)?.editor : this.auxCodeEditor;
    if (!editor) return null;
    const head = editor.getView().state.selection.main.head;
    const line = editor.getView().state.doc.lineAt(head);
    return { line: line.number, column: head - line.from + 1 };
  }

  private revealPanes() {
    if (['code', 'text'].includes(this.active!.kind)) { this.elements.codePane.hidden = false; this.elements.render.hidden = true; }
    else if (['docx', 'pdf'].includes(this.active!.kind)) { this.elements.renderPane.hidden = false; }
    else { this.elements.auxPane.hidden = false; }
  }

  private hideAllPanels() {
    this.cleanup?.(); this.cleanup = null;
    this.texCompile = null;
    this.auxCodeEditor = null;
    this.elements.auxPane.classList.remove('aux-tex-mode');
    this.closeViewer();
    this.elements.codePane.hidden = true;
    this.elements.renderPane.hidden = false;
    this.elements.auxPane.hidden = true;
    this.elements.auxHost.replaceChildren();
    this.elements.render.hidden = false;
    this.elements.docxView.hidden = true;
    this.elements.pdfView.hidden = true;
    this.elements.pdfView.replaceChildren();
    this.elements.thumbnails.hidden = true;
    this.elements.thumbnails.replaceChildren();
    this.elements.outlineList.hidden = false;
    this.elements.codeHost.querySelectorAll<HTMLElement>('[data-aux-editor]').forEach(host => { host.hidden = true; });
  }

  private closeViewer() {
    if (!this.viewer) return;
    try { this.viewer.destroy(); } catch { /* 已销毁或加载中失败 */ }
    this.viewer = null;
  }

  private showAuxPane(title: string, state = '') {
    this.elements.auxPane.hidden = false;
    this.elements.renderPane.hidden = true;
    this.elements.auxTitle.textContent = title;
    this.elements.auxState.textContent = state;
    this.elements.outlineList.hidden = true;
    this.elements.outlineEmpty.hidden = true;
    this.elements.outlineCount.textContent = '';
  }

  private toolButton(label: string, run: () => void) {
    const button = document.createElement('button'); button.type = 'button'; button.textContent = label;
    button.addEventListener('click', run); return button;
  }

  private renderTexOutline(headings: { level: number; text: string; line: number }[]) {
    this.elements.outlineList.hidden = false;
    this.elements.outlineEmpty.hidden = headings.length > 0;
    this.elements.outlineCount.textContent = headings.length ? String(headings.length) : '';
    this.elements.outlineEmpty.textContent = '当前 TeX 文档没有章节标题';
    this.elements.outlineList.replaceChildren(...headings.map(heading => {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'outline-item'; button.textContent = heading.text;
      button.style.paddingLeft = `${8 + (heading.level - 1) * 12}px`;
      button.onclick = () => {
        const editor = this.auxCodeEditor;
        if (!editor) return;
        const view = editor.getView();
        const line = Math.min(Math.max(heading.line, 1), view.state.doc.lines);
        view.dispatch({ selection: { anchor: view.state.doc.line(line).from }, scrollIntoView: true });
        editor.focus();
      };
      return button;
    }));
  }

  // v0.3.1：Word/表格等文档用 Ctrl+滚轮整体缩放（50%–200%，10% 一步）；界面缩放改用 Ctrl+Shift+滚轮。
  private bindWheelZoom(host: HTMLElement, doc: AuxDocumentView, cleanup: () => void = () => {}) {
    const key = doc.path ?? doc.id;
    let zoom = this.auxZooms.get(key) ?? 100;
    const apply = () => { host.style.zoom = String(zoom / 100); this.elements.auxState.textContent = `缩放 ${zoom}%`; };
    apply();
    const handler = (event: WheelEvent) => {
      if (!event.ctrlKey || event.shiftKey) return;
      event.preventDefault(); event.stopPropagation();
      zoom = Math.max(50, Math.min(200, zoom + (event.deltaY > 0 ? -10 : 10)));
      this.auxZooms.set(key, zoom);
      apply();
    };
    host.addEventListener('wheel', handler, { passive: false });
    const previous = this.cleanup;
    this.cleanup = () => { previous?.(); cleanup(); host.removeEventListener('wheel', handler); host.style.removeProperty('zoom'); };
  }

  private showCode(doc: AuxDocumentView) {
    this.elements.codePane.hidden = false;
    this.elements.render.hidden = true;
    this.elements.renderTitle.textContent = '代码';
    this.elements.codeTitle.textContent = doc.title;
    const language = codeLanguageFor(doc.path ?? doc.title);
    this.elements.codeLanguage.textContent = language?.label ?? '纯文本';
    this.elements.outlineList.replaceChildren();
    this.elements.outlineEmpty.hidden = false;
    this.elements.outlineEmpty.textContent = '代码文件不提供大纲';
    let entry = this.codeEditors.get(doc.id);
    if (!entry) {
      const wrapper = document.createElement('div');
      wrapper.dataset.auxEditor = 'true';
      wrapper.style.cssText = 'flex:1;min-width:0;min-height:0;display:flex;';
      this.elements.codeHost.append(wrapper);
      const editor = new CodeEditor(wrapper, {
        languageId: language?.id ?? null,
        text: doc.source,
        appearance: this.options.appearance,
        onChange: text => this.options.onCodeChange(doc.id, text),
      });
      entry = { wrapper, editor };
      this.codeEditors.set(doc.id, entry);
      const saved = this.pendingViewState; if (saved?.scroll) requestAnimationFrame(() => { editor.getView().scrollDOM.scrollTop = saved.scroll!; });
      void editor.ready().then(() => { if (this.active?.id === doc.id) editor.focus(); }).catch(this.options.fail);
    } else if (entry.editor.getText() !== doc.source) {
      entry.editor.setText(doc.source, { silent: true });
    }
    entry.wrapper.hidden = false;
    entry.editor.refreshAppearance();
  }

  private async showDocx(doc: AuxDocumentView) {
    this.elements.render.hidden = true;
    this.elements.docxView.hidden = false;
    this.elements.renderTitle.textContent = 'Word 文档';
    this.elements.outlineList.replaceChildren();
    this.elements.outlineEmpty.hidden = true;
    this.elements.outlineCount.textContent = '';
    this.elements.docxView.classList.add('formats-docx');
    let cached = this.docxCache.get(doc.id);
    if (!cached) {
      this.elements.docxView.textContent = '正在载入 Word 文档…';
      try {
        const buffer = await this.options.readArrayBuffer(doc.path!);
        const rendered = await renderDocx(buffer, { labels: this.options.labels() });
        cached = { html: rendered.html, headings: rendered.headings };
        this.docxCache.set(doc.id, cached);
        if (this.active?.id !== doc.id) return;
        this.renderOutline(cached.headings);
        if (rendered.warnings.length) this.options.message(rendered.warnings[0]);
      } catch (reason) {
        this.elements.docxView.textContent = reason instanceof Error ? reason.message : String(reason);
        return;
      }
    }
    this.elements.docxView.innerHTML = cached.html;
    const saved = this.pendingViewState;
    if (saved?.zoom) this.auxZooms.set(doc.path ?? doc.id, saved.zoom);
    this.elements.docxView.scrollTop = 0;
    this.bindWheelZoom(this.elements.docxView, doc);
    if (saved?.scroll) requestAnimationFrame(() => { this.elements.docxView.scrollTop = saved.scroll!; });
    this.elements.docxView.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6').forEach(heading => {
      heading.style.cursor = 'pointer';
      heading.addEventListener('click', () => document.getElementById(heading.id)?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
    });
  }

  private renderOutline(headings: DocxHeading[]) {
    this.elements.outlineList.replaceChildren();
    this.elements.outlineCount.textContent = headings.length ? String(headings.length) : '';
    this.elements.outlineEmpty.hidden = !!headings.length;
    if (!headings.length) { this.elements.outlineEmpty.textContent = '当前文档没有标题'; return; }
    for (const heading of headings) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'outline-item';
      button.textContent = heading.text;
      button.style.paddingLeft = `${8 + (heading.level - 1) * 12}px`;
      button.onclick = () => document.getElementById(heading.id)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
      this.elements.outlineList.append(button);
    }
  }

  private showPdf(doc: AuxDocumentView) {
    this.elements.render.hidden = true;
    this.elements.pdfView.hidden = false;
    this.elements.renderTitle.textContent = 'PDF';
    this.elements.outlineList.hidden = true;
    this.elements.outlineEmpty.hidden = true;
    this.elements.outlineCount.textContent = '';
    this.elements.thumbnails.hidden = false;
    this.closeViewer();
    const host = document.createElement('div');
    host.className = 'pdf-view-host';
    this.elements.pdfView.append(host);
    const viewer = new PdfViewer(host, pdfAssetUrls(), {
      onPageChange: (page, pages) => { if (this.active?.id === doc.id) this.elements.previewState.textContent = `${page} / ${pages}`; },
      onError: error => {
        const code = (error as { code?: PdfErrorCode }).code;
        const readable = code === 'password' ? '此 PDF 受密码保护，暂不支持打开。' : error.message || '无法打开此 PDF。';
        host.replaceChildren(Object.assign(document.createElement('p'), { className: 'dialog-hint', textContent: readable }));
        this.options.fail(error);
      },
    });
    this.viewer = viewer;
    void this.openPdf(viewer, doc);
  }

  private async openPdf(viewer: PdfViewer, doc: AuxDocumentView) {
    try {
      const length = await this.options.fileLength(doc.path!);
      if (this.viewer !== viewer) return;
      const state = this.pendingViewState;
      await viewer.open({ length, readRange: (start, end) => this.options.readRange(doc.path!, start, end) }, { page: state?.page, zoom: state?.zoom });
      if (this.viewer !== viewer) return;
      viewer.setLabels(this.options.labels());
      viewer.mountThumbnails(this.elements.thumbnails);
    } catch (reason) {
      this.options.fail(reason);
    }
  }

  private async showImage(doc: AuxDocumentView) {
    this.showAuxPane('图片');
    const host = document.createElement('div');
    host.style.cssText = 'flex:1;min-height:0;display:flex;position:relative;';
    this.elements.auxHost.append(host);
    const viewer = new ImageViewer(host, IMAGE_LABELS);
    this.imageViewer = viewer;
    this.cleanup = () => { viewer.destroy(); this.imageViewer = null; };
    this.elements.auxState.textContent = IMAGE_LABELS.loading;
    try {
      const bytes = await this.options.readArrayBuffer(doc.path!);
      if (this.active?.id !== doc.id) return;
      const size = await viewer.open({ bytes, mime: imageMimeFor(doc.path!), name: doc.title });
      this.elements.auxState.textContent = `${size.width} × ${size.height}`;
      const state = this.pendingViewState;
      if (state?.rotation) viewer.setRotation(state.rotation as 0 | 90 | 180 | 270);
      if (state?.fit === 'fit') viewer.fit();
      else if (state?.fit === 'actual') viewer.actualSize();
      else if (state?.zoom) viewer.setZoom(state.zoom);
    } catch (reason) {
      if (this.active?.id !== doc.id) return;
      this.elements.auxState.textContent = '';
      this.options.fail(reason);
    }
  }

  private async showSheet(doc: AuxDocumentView) {
    this.showAuxPane('XLSX 表格');
    this.elements.auxState.textContent = TABLE_LABELS.loading;
    const host = document.createElement('div');
    host.style.cssText = 'flex:1;min-height:0;display:flex;flex-direction:column;';
    this.elements.auxHost.append(host);
    const viewer = new WorkbookViewer(host, TABLE_LABELS);
    this.cleanup = () => viewer.destroy();
    this.bindWheelZoom(host, doc, () => viewer.destroy());
    try {
      const bytes = await this.options.readArrayBuffer(doc.path!);
      if (this.active?.id !== doc.id) return;
      const result = await viewer.open(bytes, doc.title);
      if (this.active?.id !== doc.id) return;
      this.elements.auxState.textContent = `${result.sheets.length} 个工作表 · ${result.rows} 行 × ${result.columns} 列`;
    } catch (reason) {
      if (this.active?.id !== doc.id) return;
      this.elements.auxState.textContent = '';
      host.replaceChildren(Object.assign(document.createElement('p'), { className: 'aux-error', textContent: reason instanceof Error ? reason.message : TABLE_LABELS.error }));
      this.options.fail(reason);
    }
  }

  private showCsv(doc: AuxDocumentView) {
    this.showAuxPane('CSV 表格');
    const host = document.createElement('div');
    host.style.cssText = 'flex:1;min-height:0;display:flex;flex-direction:column;';
    this.elements.auxHost.append(host);
    const editor = new CsvEditor(host, {
      text: doc.source,
      delimiter: delimiterFor(doc.path ?? doc.title),
      labels: TABLE_LABELS,
      onChange: text => this.options.onCodeChange(doc.id, text),
    });
    const saved = this.pendingViewState;
    if (saved?.zoom) this.auxZooms.set(doc.path ?? doc.id, saved.zoom);
    this.cleanup = () => editor.destroy();
    this.bindWheelZoom(host, doc, () => editor.destroy());
    if (saved?.scroll) requestAnimationFrame(() => { host.scrollTop = saved.scroll!; });
  }

  private showHtml(doc: AuxDocumentView) {
    this.showAuxPane('HTML');
    const split = document.createElement('div'); split.className = 'aux-split';
    const left = document.createElement('div'); left.className = 'aux-main';
    const toolbar = document.createElement('div'); toolbar.className = 'aux-toolbar';
    toolbar.append(this.toolButton('刷新预览', () => preview()));
    const editorHost = document.createElement('div'); editorHost.className = 'aux-editor-host';
    left.append(toolbar, editorHost);
    const right = document.createElement('div'); right.className = 'aux-side';
    const frame = document.createElement('iframe');
    frame.className = 'aux-html-frame'; frame.setAttribute('sandbox', ''); frame.title = 'HTML 预览';
    right.append(frame);
    split.append(left, right); this.elements.auxHost.append(split);
    const editor = new CodeEditor(editorHost, {
      languageId: codeLanguageFor(doc.path ?? 'index.html')?.id ?? 'html',
      text: doc.source,
      appearance: this.options.appearance,
      onChange: text => { this.options.onCodeChange(doc.id, text); queuePreview(); },
    });
    this.auxCodeEditor = editor;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const preview = () => { frame.srcdoc = doc.source; };
    const queuePreview = () => { if (timer) clearTimeout(timer); timer = setTimeout(preview, 350); };
    this.cleanup = () => { if (timer) clearTimeout(timer); editor.destroy(); };
    preview();
    this.elements.auxState.textContent = '源码与预览';
  }

  private async showMedia(doc: AuxDocumentView) {
    this.showAuxPane('音视频');
    const host = document.createElement('div'); host.className = 'aux-media-host';
    this.elements.auxHost.append(host);
    this.elements.auxState.textContent = '正在载入…';
    let url: string | null = null;
    try {
      const bytes = await this.options.readMedia(doc.path!);
      if (this.active?.id !== doc.id) return;
      const mime = mediaMimeFor(doc.path!);
      url = URL.createObjectURL(new Blob([bytes as unknown as BlobPart], { type: mime }));
      const element = document.createElement(mime.startsWith('audio/') ? 'audio' : 'video');
      element.controls = true; element.src = url;
      host.append(element);
      this.elements.auxState.textContent = `${Math.round(bytes.length / 1024 / 1024 * 10) / 10} MB`;
      this.cleanup = () => { try { element.pause(); } catch { /* 忽略 */ } if (url) URL.revokeObjectURL(url); };
    } catch (reason) {
      if (this.active?.id !== doc.id) return;
      this.elements.auxState.textContent = '';
      host.replaceChildren(Object.assign(document.createElement('p'), { className: 'aux-error', textContent: reason instanceof Error ? reason.message : '无法读取此音视频文件。' }));
      this.options.fail(reason);
    }
  }

  private showNotebook(doc: AuxDocumentView) {
    this.showAuxPane('Notebook');
    const host = document.createElement('div');
    host.style.cssText = 'flex:1;min-height:0;display:flex;flex-direction:column;overflow:auto;';
    this.elements.auxHost.append(host);
    try {
      const rendered = renderNotebook(doc.source, host, NOTEBOOK_LABELS);
      this.cleanup = () => rendered.destroy();
      this.bindWheelZoom(host, doc, () => rendered.destroy());
      if (this.pendingViewState?.scroll) requestAnimationFrame(() => { host.scrollTop = this.pendingViewState!.scroll!; });
      this.elements.outlineList.hidden = false;
      this.renderOutline(rendered.headings.map(heading => ({ level: heading.level, text: heading.text, id: heading.id })) as DocxHeading[]);
      this.elements.auxState.textContent = rendered.warnings[0] ?? '';
    } catch (reason) {
      host.replaceChildren(Object.assign(document.createElement('p'), { className: 'aux-error', textContent: reason instanceof Error ? reason.message : '无法解析此 Notebook。' }));
      this.options.fail(reason);
    }
  }

  private async showTex(doc: AuxDocumentView) {
    this.showAuxPane('TeX');
    this.elements.auxPane.classList.add('aux-tex-mode');
    const layout = document.createElement('div'); layout.className = 'aux-tex-layout';
    const left = document.createElement('div'); left.className = 'aux-main';
    const toolbar = document.createElement('div'); toolbar.className = 'aux-toolbar';
    const compileButton = this.toolButton('开始编译', () => { void this.compileTex(); });
    compileButton.classList.add('primary-button');
    const engine = document.createElement('select'); engine.className = 'aux-tex-engine'; engine.setAttribute('aria-label', 'TeX 编译引擎');
    for (const [value, label] of [['auto', '自动'], ['xelatex', 'XeLaTeX'], ['lualatex', 'LuaLaTeX'], ['pdflatex', 'pdfLaTeX']]) {
      const option = document.createElement('option'); option.value = value; option.textContent = label; engine.append(option);
    }
    const engineWrap = document.createElement('label'); engineWrap.className = 'aux-tex-flag';
    engineWrap.append(document.createTextNode('引擎 '), engine);
    const shellWrap = document.createElement('label'); shellWrap.className = 'aux-tex-flag';
    shellWrap.title = 'shell-escape 允许 TeX 调用外部命令，供 minted 等宏包使用；默认关闭，请只对可信文档开启。';
    const shell = document.createElement('input'); shell.type = 'checkbox';
    shellWrap.append(shell, document.createTextNode(' shell-escape'));
    const cleanupButton = this.toolButton('清理产物', () => { void cleanArtifacts(); });
    const exportButton = this.toolButton('导出产物…', () => { void exportArtifacts(); });
    const logToggle = this.toolButton('显示日志', () => { void toggleLog(); });
    toolbar.append(compileButton, engineWrap, shellWrap, cleanupButton, exportButton, logToggle);
    const editorHost = document.createElement('div'); editorHost.className = 'aux-editor-host';
    left.append(editorHost);
    const dividerEl = document.createElement('div'); dividerEl.className = 'aux-split-divider'; dividerEl.setAttribute('role', 'separator'); dividerEl.setAttribute('aria-orientation', 'vertical'); dividerEl.tabIndex = 0;
    const right = document.createElement('div'); right.className = 'aux-side';
    const pdfHost = document.createElement('div'); pdfHost.className = 'aux-tex-pdf'; pdfHost.style.cssText = 'flex:1;min-height:0;display:flex;';
    const log = Object.assign(document.createElement('pre'), { className: 'aux-tex-log', hidden: true });
    right.append(pdfHost, log);
    const split = document.createElement('div'); split.className = 'aux-split aux-tex-split';
    split.append(left, dividerEl, right);
    layout.append(toolbar, split); this.elements.auxHost.append(layout);
    // 拖动中间分隔线调整源码/预览宽度；按文件记忆宽度。
    let ratio = this.pendingViewState?.split ?? 50;
    this.texSplitRatio = ratio;
    const paintRatio = () => { left.style.flex = `0 0 calc(${ratio}% - 3px)`; right.style.flex = `0 0 calc(${100 - ratio}% - 3px)`; dividerEl.setAttribute('aria-valuenow', String(ratio)); };
    paintRatio();
    const dragStart = (event: PointerEvent) => {
      event.preventDefault(); dividerEl.setPointerCapture(event.pointerId);
      const move = (moveEvent: PointerEvent) => {
        const rect = split.getBoundingClientRect();
        ratio = Math.max(25, Math.min(75, Math.round(((moveEvent.clientX - rect.left) / rect.width) * 100)));
        this.texSplitRatio = ratio;
        paintRatio();
      };
      const stop = () => { dividerEl.removeEventListener('pointermove', move); dividerEl.removeEventListener('pointerup', stop); dividerEl.removeEventListener('pointercancel', stop); };
      dividerEl.addEventListener('pointermove', move);
      dividerEl.addEventListener('pointerup', stop);
      dividerEl.addEventListener('pointercancel', stop);
    };
    dividerEl.addEventListener('pointerdown', dragStart);
    const editor = new CodeEditor(editorHost, {
      languageId: codeLanguageFor(doc.path ?? 'main.tex')?.id ?? 'latex',
      text: doc.source,
      appearance: this.options.appearance,
      onChange: text => this.options.onCodeChange(doc.id, text),
    });
    this.auxCodeEditor = editor;
    this.texScrollTop = this.pendingViewState?.scroll ?? 0;
    const scroller = editor.getView().scrollDOM;
    const onScroll = () => { this.texScrollTop = scroller.scrollTop; };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    if (this.pendingViewState?.scroll) setTimeout(() => { scroller.scrollTop = this.pendingViewState!.scroll!; this.texScrollTop = scroller.scrollTop; }, 180);
    let viewer: PdfViewer | null = null;
    let compiling = false;
    let artifactDir = '';
    const config = () => this.options.texConfig?.() ?? { outputDir: '', engine: 'auto' as const, shellEscape: false };
    const initial = config();
    engine.value = initial.engine;
    shell.checked = initial.shellEscape;
    const cleanupViewer = () => { if (viewer) { try { viewer.destroy(); } catch { /* 忽略 */ } viewer = null; } pdfHost.replaceChildren(); };
    this.cleanup = () => {
      cleanupViewer(); scroller.removeEventListener('scroll', onScroll); editor.destroy();
      this.elements.auxPane.classList.remove('aux-tex-mode');
    };
    engine.onchange = () => { void this.options.setTexConfig?.({ engine: engine.value as TexConfig['engine'] }); };
    shell.onchange = () => { void this.options.setTexConfig?.({ shellEscape: shell.checked }); };
    const toggleLog = () => {
      if (log.hidden) {
        if (!log.textContent?.trim()) log.textContent = '当前无编译日志';
        log.hidden = false; logToggle.textContent = '隐藏日志';
      } else { log.hidden = true; logToggle.textContent = '显示日志'; }
    };
    const cleanArtifacts = async () => {
      if (!doc.path) return;
      const directory = artifactDir;
      if (!directory) { log.hidden = false; log.textContent = '请先编译一次再清理产物。'; logToggle.textContent = '隐藏日志'; return; }
      if (!this.options.cleanTexArtifacts) return;
      cleanupButton.disabled = true;
      try {
        const removed = await this.options.cleanTexArtifacts(doc.path, directory);
        log.hidden = false;
        log.textContent = `已清理 ${removed.length} 个中间文件（保留 PDF 与 log）${removed.length ? `\n${removed.join('\n')}` : ''}`;
        logToggle.textContent = '隐藏日志';
        this.elements.auxState.textContent = removed.length ? `已清理 ${removed.length} 项` : '';
      } catch (reason) { log.hidden = false; log.textContent = reason instanceof Error ? reason.message : '清理失败。'; }
      finally { cleanupButton.disabled = false; }
    };
    const exportArtifacts = async () => {
      if (!artifactDir || !this.options.listTexArtifacts || !this.options.exportTexArtifacts) {
        log.hidden = false; log.textContent = '请先编译一次再导出产物。'; logToggle.textContent = '隐藏日志'; return;
      }
      const destination = this.options.texExportDir?.() ?? '';
      if (!destination) { log.hidden = false; log.textContent = '未设置 TeX 导出目录。'; return; }
      const files = await this.options.listTexArtifacts(artifactDir);
      if (!files.length) { log.hidden = false; log.textContent = '没有可导出的编译产物。'; return; }
      const dialog = document.createElement('dialog');
      dialog.id = 'tex-export-dialog';
      const heading = document.createElement('h3'); heading.textContent = '导出 TeX 产物';
      const hint = document.createElement('p'); hint.className = 'dialog-hint'; hint.textContent = `导出到：${destination}`;
      const list = document.createElement('div'); list.className = 'tex-export-list';
      const boxes = files.map(file => {
        const label = document.createElement('label'); label.className = 'tex-export-row';
        const box = document.createElement('input'); box.type = 'checkbox'; box.value = file.name;
        box.checked = /\.(pdf|log)$/i.test(file.name);
        const name = document.createElement('span'); name.textContent = file.name;
        const size = document.createElement('span'); size.className = 'tex-export-size'; size.textContent = `${Math.max(1, Math.round(file.size / 1024))} KB`;
        label.append(box, name, size); list.append(label); return box;
      });
      const actions = document.createElement('div'); actions.className = 'dialog-actions';
      const cancel = this.toolButton('取消', () => dialog.close());
      const selected = this.toolButton('导出选中', () => { void runExport(boxes.filter(box => box.checked).map(box => box.value)); });
      const all = this.toolButton('全部导出', () => { void runExport(boxes.map(box => box.value)); });
      selected.classList.add('primary-button');
      actions.append(cancel, all, selected);
      dialog.append(heading, hint, list, actions);
      dialog.addEventListener('close', () => dialog.remove());
      const runExport = async (names: string[]) => {
        try {
          const exported = await this.options.exportTexArtifacts!(artifactDir, destination, names);
          dialog.close();
          log.hidden = false;
          log.textContent = `已导出 ${exported.length} 个文件到 ${destination}\n${exported.join('\n')}`;
          logToggle.textContent = '隐藏日志';
          this.elements.auxState.textContent = `已导出 ${exported.length} 项`;
        } catch (reason) { log.hidden = false; log.textContent = reason instanceof Error ? reason.message : '导出失败。'; }
      };
      document.body.append(dialog); dialog.showModal();
    };
    this.texCompile = async () => {
      if (!doc.path || compiling) return;
      const compile = this.options.compileTexPreview ?? this.options.compileTex;
      if (!compile) { log.hidden = false; log.textContent = '当前环境不支持 TeX 编译。'; return; }
      compiling = true; this.compilingTex = true; compileButton.disabled = true; compileButton.textContent = '编译中…';
      try {
        if (this.options.saveNow) await this.options.saveNow(doc.id);
        const result = this.options.compileTexPreview
          ? await this.options.compileTexPreview(doc.path, { engine: engine.value, shellEscape: shell.checked })
          : await this.options.compileTex!(doc.path, { engine: engine.value, outputDir: config().outputDir, shellEscape: shell.checked });
        if (this.active?.id !== doc.id) {
          if (result.artifact_dir && !this.texArtifacts.has(doc.id)) void this.options.discardTexArtifacts?.(result.artifact_dir);
          return;
        }
        artifactDir = result.artifact_dir || artifactDir;
        if (artifactDir) this.texArtifacts.set(doc.id, artifactDir);
        log.textContent = result.log || '';
        if (result.success && result.pdf_path) {
          cleanupViewer();
          viewer = new PdfViewer(pdfHost, pdfAssetUrls(), { onError: error => { log.hidden = false; log.textContent = error.message; } });
          viewer.setLabels(this.options.labels());
          const length = await this.options.fileLength(result.pdf_path);
          await viewer.open({ length, readRange: (start, end) => this.options.readRange(result.pdf_path!, start, end) });
          log.hidden = true; logToggle.textContent = '显示日志';
          this.elements.auxState.textContent = '';
        } else {
          log.hidden = false; logToggle.textContent = '隐藏日志';
        }
      } catch (reason) {
        log.hidden = false; logToggle.textContent = '隐藏日志';
        log.textContent = reason instanceof Error ? reason.message : '编译失败。';
      } finally {
        compiling = false; this.compilingTex = false; compileButton.disabled = false; compileButton.textContent = '开始编译';
      }
    };
    // 打开 TeX 文档时自动预编译一次，直接显示 PDF；之后仅按钮刷新，避免保存即编译。
    if (doc.path) void this.texCompile();
    // 左栏大纲/图片：解析章节与 \includegraphics；完成后刷新图片面板。
    const loadInfo = async () => {
      if (!doc.path || !this.options.texDocumentInfo) return;
      try {
        const info = await this.options.texDocumentInfo(doc.path);
        if (this.active?.id !== doc.id) return;
        this.texInfo = info;
        this.texInfoSource = doc.id;
        this.renderTexOutline(info.headings);
        (window as unknown as { mdre?: { refreshImagePanel?: () => void } }).mdre?.refreshImagePanel?.();
      } catch { /* 解析失败不影响编译 */ }
    };
    void loadInfo();
  }

  async compileTex() {
    if (this.texCompile) await this.texCompile();
  }

  currentTexArtifactDir(): string {
    return this.active ? this.texArtifacts.get(this.active.id) ?? '' : '';
  }

  // TeX 左栏图片管理：返回 \includegraphics 引用（由 v025 图片面板渲染）。
  texImageRows(): { index: number; name: string; displayPath: string; raw: string; resolved: string; exists: boolean }[] {
    return (this.texInfo?.images ?? []).map((image, index) => ({
      index, raw: image.raw, resolved: image.resolved, exists: image.exists,
      name: image.raw.replace(/^.*[\\/]/, ''),
      displayPath: image.resolved || image.raw,
    }));
  }
  jumpTexImage(index: number) {
    if (!this.active || !this.auxCodeEditor) return;
    const image = this.texInfo?.images[index];
    if (!image) return;
    const lines = this.active.source.split(/\r?\n/);
    const line = lines.findIndex(text => text.includes(image.raw || image.resolved));
    if (line < 0) return;
    this.auxCodeEditor.getView().dispatch({ selection: { anchor: this.auxCodeEditor.getView().state.doc.line(line + 1).from }, scrollIntoView: true });
    this.auxCodeEditor.focus();
    this.options.message(`已定位图片 · ${image.raw}`);
  }
  async openTexImage(index: number) {
    const image = this.texInfo?.images[index];
    if (!image || !image.exists || !this.options.openPath) return;
    try { await this.options.openPath(image.resolved); }
    catch (reason) { this.options.fail(reason); }
  }
}
