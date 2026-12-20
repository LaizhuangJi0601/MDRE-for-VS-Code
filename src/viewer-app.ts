import './style.css';
import './formats/formats.css';
import './pdf/viewer.css';
import './image/viewer.css';
import './spreadsheet/spreadsheet.css';
import './spreadsheet/csv-extra.css';
import './spreadsheet/xlsx/xlsx.css';
import './notebook/notebook.css';
import './viewer-app.css';
import { PdfViewer } from './pdf';
import { renderDocx, imageMimeFor, mediaMimeFor } from './formats';
import { ImageViewer, type ImageLabels } from './image';
import { WorkbookViewer, type TableLabels } from './spreadsheet';
import type { CsvEditorExtraLabels } from './spreadsheet/csv';
import { renderNotebook } from './notebook';
import { DocxReader } from './vdoc/docx-reader';
import { auxToolbarLabels } from './aux-toolbar';
import { createAuxIcon } from './aux-icons';
import { pdfAssetUrls } from './ui/pdf-assets';

// v0.3.0：VS Code 插件内的 PDF / Word 只读查看页。
// v0.3.1：同一页面承载图片 / XLSX / Notebook / 音视频只读查看。
// v0.3.3：编辑区（页面顶部工具条）承载 PDF / Word 查看工具，Word 改为 A4 分页阅读，
//          左侧缩略图可隐藏并记忆状态，编辑区最右提供设置入口。
//
// 宿主契约（extension/aux-view.ts）：
//   宿主 → webview：aux-init / aux-error / aux-converting / aux-refresh
//   webview → 宿主：aux-rpc { init, length, readRange, readAll, uiState, setUiState, openSettings, reload }
// 旧宿主只实现 init/length/readAll/readRange：未知 RPC 会返回错误，本页对这类失败
// 一律回退默认值，不会中断查看。
type VSCodeApi = { postMessage(message: unknown): void };
declare const acquireVsCodeApi: () => VSCodeApi;
const api = acquireVsCodeApi();

type PendingRequest = {
  resolve(value: unknown): void;
  reject(reason: Error): void;
  timer: ReturnType<typeof setTimeout> | null;
};
const pending = new Map<number, PendingRequest>();
let serial = 0;
function rpc<T = unknown>(
  command: string,
  args: Record<string, unknown> = {},
  timeoutMs = 120_000,
): Promise<T> {
  const id = ++serial;
  return new Promise<T>((resolve, reject) => {
    const timer =
      timeoutMs > 0
        ? setTimeout(() => {
            if (pending.delete(id)) {
              reject(new Error(`rpc timeout: ${command}`));
            }
          }, timeoutMs)
        : null;
    pending.set(id, { resolve: resolve as (value: unknown) => void, reject, timer });
    api.postMessage({ type: 'aux-rpc', id, command, args });
  });
}
function settle(id: number, action: (request: PendingRequest) => void): void {
  const request = pending.get(id);
  if (!request) {
    return;
  }
  pending.delete(id);
  if (request.timer !== null) {
    clearTimeout(request.timer);
  }
  action(request);
}
function decodeBase64(text: string): Uint8Array {
  const binary = atob(text || '');
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}
function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}
function baseName(filePath: string): string {
  const cut = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
  return cut >= 0 ? filePath.slice(cut + 1) : filePath;
}
const localized = (language: string, zh: string, en: string) => (language === 'en' ? en : zh);

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------

const pdfLabels = (language: string): Record<string, string> =>
  language === 'en'
    ? {}
    : {
        loading: '正在载入 PDF',
        loadingPercent: '正在载入 PDF {percent}%',
        zoomIn: '放大',
        zoomOut: '缩小',
        zoomLevel: '缩放 {percent}%',
        pageOf: '{page} / {pages}',
        goToPage: '跳到第 {page} 页',
        page: '第 {page} 页',
        thumbnails: '页面缩略图',
        errorTitle: '无法打开 PDF',
        errorInvalid: '此文件不是有效的 PDF。',
        errorPassword: '此 PDF 受密码保护，暂不支持打开。',
        errorRead: '无法读取 PDF 文件。',
        errorRender: 'PDF 页面渲染失败。',
        errorUnknown: '无法打开 PDF。',
      };
const imageLabels = (language: string): Partial<ImageLabels> =>
  language === 'en'
    ? {}
    : {
        zoomIn: '放大',
        zoomOut: '缩小',
        fit: '适应窗口',
        actual: '1:1',
        rotateLeft: '向左旋转 90°',
        rotateRight: '向右旋转 90°',
        reset: '复位',
        loading: '正在载入图片…',
        error: '无法打开此图片。',
        panHint: '拖动平移',
        largeImage: '图片较大，缩放与拖动可能变慢。',
      };
const tableLabels = (language: string): Partial<TableLabels> & Partial<CsvEditorExtraLabels> =>
  language === 'en'
    ? {}
    : {
        sheets: '工作表',
        rows: '行',
        columns: '列',
        loading: '正在载入表格…',
        error: '无法打开此表格。',
        empty: '空工作表',
        addRow: '添加行',
        addColumn: '添加列',
        deleteRow: '删除行',
        deleteColumn: '删除列',
        save: '保存',
        moreRows: '显示更多',
        cell: '单元格',
        notRecalculated: '未重新计算',
        findPlaceholder: '在工作表中查找',
        findNext: '查找下一个',
        findEmpty: '没有匹配项',
        closeFind: '关闭查找',
      };
const notebookLabels = (language: string): Record<string, string> =>
  language === 'en'
    ? {}
    : {
        'notebook.error.json': '此 Notebook 不是有效的 JSON。',
        'notebook.error.structure': '此 Notebook 缺少 cells 数组。',
        'notebook.unknownCell': '不支持的单元格类型：{type}',
        'notebook.unknownOutput': '不支持的输出类型：{type}',
        'notebook.unsupportedOutput': '无法显示输出类型 {type}。',
        'notebook.invalidImage': '内嵌图片无法显示。',
        'notebook.expand': '展开',
        'notebook.in': '输入',
        'notebook.empty': '此 Notebook 没有单元格。',
      };

type UiStrings = {
  settings: string;
  settingsFailed: string;
  hideThumbnails: string;
  showThumbnails: string;
  thumbnails: string;
  page: string;
  loadingPdf: string;
  loadingWord: string;
  loadingImage: string;
  loadingSheet: string;
  loadingNotebook: string;
  loadingMedia: string;
  loadingConvert: string;
  errorTitle: string;
  unsupported: string;
  badgePdf: string;
  badgeWord: string;
  badgePpt: string;
  badgeImage: string;
  badgeSheet: string;
  badgeNotebook: string;
  badgeMedia: string;
  // v0.3.3 补充：编辑区查找 + Word 右键菜单。
  find: string;
  findPlaceholder: string;
  findPrevious: string;
  findNext: string;
  findClose: string;
  findUnsupported: string;
  copySelection: string;
  selectAllPage: string;
  copyPage: string;
  copyDocument: string;
  copyShortcut: string;
  copied: string;
  copyFailed: string;
};

function uiStrings(language: string): UiStrings {
  if (language === 'en') {
    return {
      settings: 'Settings',
      settingsFailed: 'Unable to open the settings page',
      hideThumbnails: 'Hide page thumbnails',
      showThumbnails: 'Show page thumbnails',
      thumbnails: 'Page thumbnails',
      page: 'Page {page}',
      loadingPdf: 'Loading PDF…',
      loadingWord: 'Loading Word document…',
      loadingImage: 'Loading image…',
      loadingSheet: 'Loading spreadsheet…',
      loadingNotebook: 'Loading notebook…',
      loadingMedia: 'Loading media…',
      loadingConvert: 'Converting to PDF preview…',
      errorTitle: 'Unable to open the file',
      unsupported: 'Unsupported view kind: {kind}',
      badgePdf: 'PDF',
      badgeWord: 'Word',
      badgePpt: 'PPT',
      badgeImage: 'Image',
      badgeSheet: 'XLSX',
      badgeNotebook: 'Notebook',
      badgeMedia: 'Media',
      find: 'Find',
      findPlaceholder: 'Find in document',
      findPrevious: 'Previous match',
      findNext: 'Next match',
      findClose: 'Close find',
      findUnsupported: 'This environment does not support search highlighting.',
      copySelection: 'Copy selected text',
      selectAllPage: 'Select all on this page',
      copyPage: 'Copy page text',
      copyDocument: 'Copy all text',
      copyShortcut: 'Ctrl+C',
      copied: 'Copied',
      copyFailed: 'Copy failed',
    };
  }
  return {
    settings: '设置',
    settingsFailed: '无法打开设置页',
    hideThumbnails: '隐藏左侧缩略图',
    showThumbnails: '显示左侧缩略图',
    thumbnails: '页面缩略图',
    page: '第 {page} 页',
    loadingPdf: '正在载入 PDF…',
    loadingWord: '正在载入 Word 文档…',
    loadingImage: '正在载入图片…',
    loadingSheet: '正在载入表格…',
    loadingNotebook: '正在载入 Notebook…',
    loadingMedia: '正在载入音视频…',
    loadingConvert: '正在转换为 PDF 预览…',
    errorTitle: '无法打开文件',
    unsupported: '不支持的查看类型：{kind}',
    badgePdf: 'PDF',
    badgeWord: 'Word',
    badgePpt: 'PPT',
    badgeImage: '图片',
    badgeSheet: 'XLSX',
    badgeNotebook: 'Notebook',
    badgeMedia: '媒体',
    find: '查找',
    findPlaceholder: '在文档中查找',
    findPrevious: '上一个匹配',
    findNext: '下一个匹配',
    findClose: '关闭查找',
    findUnsupported: '当前环境不支持搜索高亮。',
    copySelection: '复制所选文本',
    selectAllPage: '全选本页文本',
    copyPage: '复制本页文本',
    copyDocument: '复制全文',
    copyShortcut: 'Ctrl+C',
    copied: '已复制',
    copyFailed: '复制失败',
  };
}

// ---------------------------------------------------------------------------
// DOM handles
// ---------------------------------------------------------------------------

const root = document.getElementById('aux-root') as HTMLDivElement;
const editBar = document.getElementById('aux-edit-bar') as HTMLElement;
const docBadge = document.getElementById('aux-doc-badge') as HTMLSpanElement;
const docTitle = document.getElementById('aux-doc-title') as HTMLSpanElement;
const barStatus = document.getElementById('aux-status') as HTMLSpanElement;
const toolbarHost = document.getElementById('aux-toolbar') as HTMLDivElement;
const findBar = document.getElementById('aux-find') as HTMLDivElement;
const findInput = document.getElementById('aux-find-input') as HTMLInputElement;
const findCount = document.getElementById('aux-find-count') as HTMLSpanElement;
const findPrevButton = document.getElementById('aux-find-prev') as HTMLButtonElement;
const findNextButton = document.getElementById('aux-find-next') as HTMLButtonElement;
const findCloseButton = document.getElementById('aux-find-close') as HTMLButtonElement;
const findToggle = document.getElementById('aux-find-toggle') as HTMLButtonElement;
const thumbnailsToggle = document.getElementById('aux-thumbnails-toggle') as HTMLButtonElement;
const settingsButton = document.getElementById('aux-settings') as HTMLButtonElement;
const thumbnails = document.getElementById('aux-thumbnails') as HTMLElement;
const main = document.getElementById('aux-main') as HTMLElement;

// Settings entry: always visible, right-most button of the editor bar.
settingsButton.type = 'button';
settingsButton.appendChild(createAuxIcon('settings'));
settingsButton.addEventListener('click', () => {
  void openSettings();
});
// Thumbnail switch: hidden until a PDF / Word document is shown.
thumbnailsToggle.type = 'button';
thumbnailsToggle.appendChild(createAuxIcon('thumbnails'));
thumbnailsToggle.addEventListener('click', toggleThumbnails);

// v0.3.3 补充：编辑区查找条（Ctrl+F / 放大镜按钮）。
findToggle.type = 'button';
findToggle.appendChild(createAuxIcon('find'));
findPrevButton.type = 'button';
findPrevButton.appendChild(createAuxIcon('chevron-up'));
findNextButton.type = 'button';
findNextButton.appendChild(createAuxIcon('chevron-down'));
findCloseButton.type = 'button';
findCloseButton.appendChild(createAuxIcon('close'));
findToggle.addEventListener('click', () => {
  if (findOpen) {
    findInput.focus();
    findInput.select();
    return;
  }
  openFind();
});
findPrevButton.addEventListener('click', () => stepFind(-1));
findNextButton.addEventListener('click', () => stepFind(1));
findCloseButton.addEventListener('click', () => closeFind());
findInput.addEventListener('input', scheduleFind);
findInput.addEventListener('keydown', handleFindKeyDown);
window.addEventListener('keydown', handleGlobalFindKey);

let statusTimer: number | null = null;
function showBarStatus(text: string, isError = false): void {
  if (statusTimer !== null) {
    window.clearTimeout(statusTimer);
    statusTimer = null;
  }
  barStatus.textContent = text;
  barStatus.classList.toggle('is-error', isError);
  barStatus.hidden = !text;
  if (text) {
    statusTimer = window.setTimeout(() => {
      statusTimer = null;
      barStatus.hidden = true;
      barStatus.textContent = '';
      barStatus.classList.remove('is-error');
    }, isError ? 8000 : 5000);
  }
}

function paintTheme(): void {
  const dark =
    document.body.classList.contains('vscode-dark') ||
    document.body.classList.contains('vscode-high-contrast');
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.dataset.codeTheme = dark ? 'dark' : 'light';
}
paintTheme();
// VS Code 切换主题时 body 的 vscode-* 类会变化，跟着重绘。
if (typeof MutationObserver !== 'undefined') {
  new MutationObserver(paintTheme).observe(document.body, {
    attributes: true,
    attributeFilter: ['class'],
  });
}

// ---------------------------------------------------------------------------
// View state
// ---------------------------------------------------------------------------

type AuxInit = {
  kind: string;
  path: string;
  title?: string;
  language: string;
  sourcePath?: string;
  pdf?: { converted?: boolean };
  thumbnails?: boolean;
};

let currentInit: AuxInit | null = null;
/** 并发令牌：新的 aux-init / aux-error 会作废旧加载。 */
let session = 0;
/** 缩略图当前是否显示（宿主 aux-init.thumbnails 优先，缺省 true）。 */
let thumbnailsApplied = true;
let activeDispose: (() => void) | null = null;
let refreshActive: (() => Promise<void>) | null = null;
let converting = false;

// v0.3.3 补充：统一查找适配器（PDF/PPT 由 PdfViewer 提供，Word 由 DocxReader 提供）。
export type FindState = { total: number; index: number };
export type FindTarget = {
  find(query: string): Promise<FindState>;
  next(): FindState;
  previous(): FindState;
  clear(): void;
  /** 宿主是否支持搜索高亮（不支持时仅跳页并提示）。 */
  highlightSupported?: boolean;
};
let findTarget: FindTarget | null = null;
let findOpen = false;
let findDebounce: number | null = null;
/** 搜索请求令牌：输入变化后旧的异步搜索结果不得覆盖新结果。 */
let findToken = 0;
let findWarned = false;

const THUMBNAIL_KEY = 'viewer.thumbnails';

function normalizeInit(message: Record<string, unknown>): AuxInit {
  const kind = String(message.kind ?? '');
  const path = String(message.path ?? '');
  return {
    kind,
    path,
    language: typeof message.language === 'string' ? message.language : 'zh-CN',
    title: typeof message.title === 'string' && message.title ? message.title : undefined,
    sourcePath: typeof message.sourcePath === 'string' ? message.sourcePath : undefined,
    pdf:
      message.pdf && typeof message.pdf === 'object'
        ? (message.pdf as { converted?: boolean })
        : undefined,
    thumbnails: typeof message.thumbnails === 'boolean' ? message.thumbnails : undefined,
  };
}

function kindIsPdf(kind: string): boolean {
  // PPT/PPTX 与旧版 .doc 由宿主转换成 PDF 后仍以 kind:'pdf' 发送；这里兼容
  // 直接收到 'ppt' / 'doc' 的旧宿主（内容仍是 PDF，读取失败会显示可读错误）。
  return kind === 'pdf' || kind === 'ppt' || kind === 'doc';
}

function kindIsWord(kind: string): boolean {
  return kind === 'docx';
}

function badgeFor(init: AuxInit, ui: UiStrings): string {
  // 转换类文件（PPT/旧版 Word）在宿主侧以 kind:'pdf' 发出，类型徽标仍显示原始类型。
  const source = (init.sourcePath ?? '').toLowerCase();
  if (/\.(pptx?|potx?)$/.test(source)) return ui.badgePpt;
  if (/\.(docx?|docm|dotx?)$/.test(source)) return ui.badgeWord;
  const kind = init.kind;
  if (kindIsPdf(kind)) return kind === 'ppt' ? ui.badgePpt : ui.badgePdf;
  if (kindIsWord(kind)) return ui.badgeWord;
  if (kind === 'image') return ui.badgeImage;
  if (kind === 'sheet') return ui.badgeSheet;
  if (kind === 'notebook') return ui.badgeNotebook;
  if (kind === 'media') return ui.badgeMedia;
  return kind.toUpperCase();
}

function titleFor(init: AuxInit): string {
  if (init.title) return init.title;
  const name = baseName(init.path);
  if (name) return name;
  const sourceName = init.sourcePath ? baseName(init.sourcePath) : '';
  return sourceName;
}

function applyDocumentChrome(init: AuxInit): void {
  const ui = uiStrings(init.language);
  root.className = 'aux-root';
  root.dataset.kind = init.kind;
  editBar.hidden = false;
  docBadge.textContent = badgeFor(init, ui);
  docBadge.dataset.kind = init.kind;
  const title = titleFor(init);
  docTitle.textContent = title;
  docTitle.title = init.path || title;
  settingsButton.title = ui.settings;
  settingsButton.setAttribute('aria-label', ui.settings);
  const supportsThumbnails = kindIsPdf(init.kind) || kindIsWord(init.kind);
  thumbnailsToggle.hidden = !supportsThumbnails;
  if (supportsThumbnails) {
    thumbnailsToggle.setAttribute('aria-label', ui.hideThumbnails);
    thumbnailsToggle.title = ui.hideThumbnails;
    updateThumbnailsButton();
  } else {
    setThumbnailsVisible(false);
  }

  // 查找只对 PDF / Word / PPT（宿主转 PDF）开放；图片 / 表格 / Notebook / 音视频隐藏。
  const supportsFind = kindIsPdf(init.kind) || kindIsWord(init.kind);
  findToggle.hidden = !supportsFind;
  if (supportsFind) {
    findToggle.setAttribute('aria-label', ui.find);
    findToggle.title = ui.find;
    findInput.placeholder = ui.findPlaceholder;
    findInput.setAttribute('aria-label', ui.findPlaceholder);
    findPrevButton.setAttribute('aria-label', ui.findPrevious);
    findPrevButton.title = ui.findPrevious;
    findNextButton.setAttribute('aria-label', ui.findNext);
    findNextButton.title = ui.findNext;
    findCloseButton.setAttribute('aria-label', ui.findClose);
    findCloseButton.title = ui.findClose;
  } else {
    resetFind();
  }
}

function updateThumbnailsButton(): void {
  if (!currentInit) {
    return;
  }
  const ui = uiStrings(currentInit.language);
  const label = thumbnailsApplied ? ui.hideThumbnails : ui.showThumbnails;
  thumbnailsToggle.setAttribute('aria-label', label);
  thumbnailsToggle.title = label;
  thumbnailsToggle.setAttribute('aria-pressed', thumbnailsApplied ? 'true' : 'false');
  thumbnailsToggle.classList.toggle('is-active', thumbnailsApplied);
}

/** 只切换可见性，不销毁缩略图内容（再次打开时立即恢复）。 */
function setThumbnailsVisible(visible: boolean): void {
  thumbnails.hidden = !visible;
  updateThumbnailsButton();
}

function toggleThumbnails(): void {
  if (!currentInit || thumbnailsToggle.hidden) {
    return;
  }
  thumbnailsApplied = !thumbnailsApplied;
  setThumbnailsVisible(thumbnailsApplied);
  // 记忆状态；旧宿主没有 setUiState 时静默失败（下次仍用默认值）。
  void rpc('setUiState', { key: THUMBNAIL_KEY, value: thumbnailsApplied }, 5000).catch(
    () => undefined,
  );
}

async function openSettings(): Promise<void> {
  try {
    await rpc('openSettings', {}, 8000);
  } catch (reason) {
    const ui = uiStrings(currentInit?.language ?? 'zh-CN');
    const message = reason instanceof Error && reason.message ? `：${reason.message}` : '';
    showBarStatus(`${ui.settingsFailed}${message}`, true);
  }
}

// ---------------------------------------------------------------------------
// Find（编辑区查找条；PDF/PPT 用 PdfViewer，Word 用 DocxReader）
// ---------------------------------------------------------------------------

function setFindCount(state: FindState | null): void {
  if (!state) {
    findCount.textContent = '';
    findCount.classList.remove('is-empty');
    findCount.title = '';
    return;
  }
  const total = state.total;
  const index = state.index;
  if (total <= 0) {
    findCount.textContent = '0 / 0';
    findCount.classList.add('is-empty');
    findCount.title = '';
    return;
  }
  findCount.textContent = `${Math.min(Math.max(1, index), total)} / ${total}`;
  findCount.classList.remove('is-empty');
  findCount.title = `${index} / ${total}`;
}

function openFind(): void {
  if (findToggle.hidden) {
    return;
  }
  findOpen = true;
  findBar.hidden = false;
  findInput.focus();
  findInput.select();
  if (findInput.value.trim()) {
    void runFind(findInput.value);
  } else {
    setFindCount(null);
  }
}

function closeFind(): void {
  findOpen = false;
  findBar.hidden = true;
  if (findDebounce !== null) {
    window.clearTimeout(findDebounce);
    findDebounce = null;
  }
  findToken += 1;
  try {
    findTarget?.clear();
  } catch {
    // 目标已被销毁：忽略。
  }
  setFindCount(null);
}

/** 新文档 / 错误 / 转换时重置查找（不触发目标清理动画）。 */
function resetFind(): void {
  findOpen = false;
  findBar.hidden = true;
  if (findDebounce !== null) {
    window.clearTimeout(findDebounce);
    findDebounce = null;
  }
  findToken += 1;
  try {
    findTarget?.clear();
  } catch {
    // 目标已被销毁：忽略。
  }
  findTarget = null;
  findWarned = false;
  setFindCount(null);
}

function scheduleFind(): void {
  if (!findOpen) {
    return;
  }
  if (findDebounce !== null) {
    window.clearTimeout(findDebounce);
  }
  findDebounce = window.setTimeout(() => {
    findDebounce = null;
    void runFind(findInput.value);
  }, 150);
}

async function runFind(rawQuery: string): Promise<void> {
  const query = rawQuery.trim();
  const token = ++findToken;
  const target = findTarget;
  if (!query) {
    try {
      target?.clear();
    } catch {
      // 忽略。
    }
    setFindCount(null);
    return;
  }
  if (!target) {
    setFindCount({ total: 0, index: 0 });
    if (!findWarned) {
      findWarned = true;
      showBarStatus(ui().findUnsupported);
    }
    return;
  }
  if (target.highlightSupported === false && !findWarned) {
    findWarned = true;
    showBarStatus(ui().findUnsupported);
  }
  try {
    const state = await target.find(query);
    if (token !== findToken || !findOpen) {
      return;
    }
    setFindCount(state);
  } catch {
    if (token === findToken) {
      setFindCount({ total: 0, index: 0 });
    }
  }
}

function stepFind(direction: 1 | -1): void {
  const target = findTarget;
  if (!target || !findOpen || !findInput.value.trim()) {
    return;
  }
  try {
    const state = direction > 0 ? target.next() : target.previous();
    setFindCount(state);
  } catch {
    setFindCount({ total: 0, index: 0 });
  }
}

function handleFindKeyDown(event: KeyboardEvent): void {
  if (event.key === 'Enter') {
    event.preventDefault();
    stepFind(event.shiftKey ? -1 : 1);
    return;
  }
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    stepFind(1);
    return;
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault();
    stepFind(-1);
    return;
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    closeFind();
  }
}

function handleGlobalFindKey(event: KeyboardEvent): void {
  if ((event.ctrlKey || event.metaKey) && !event.altKey && (event.key === 'f' || event.key === 'F')) {
    if (findToggle.hidden) {
      return;
    }
    event.preventDefault();
    if (findOpen) {
      findInput.focus();
      findInput.select();
    } else {
      openFind();
    }
    return;
  }
  if (event.key === 'Escape' && findOpen) {
    event.preventDefault();
    closeFind();
  }
}

/** 把 PdfViewer 的查找能力包成统一 FindTarget；方法缺失（旧构建）时返回 null。 */
type PdfFindSource = {
  findText?: (query: string) => Promise<FindState>;
  findNext?: () => FindState;
  findPrevious?: () => FindState;
  clearFind?: () => void;
};

function createPdfFindTarget(source: PdfFindSource): FindTarget | null {
  if (
    typeof source.findText !== 'function' ||
    typeof source.findNext !== 'function' ||
    typeof source.findPrevious !== 'function' ||
    typeof source.clearFind !== 'function'
  ) {
    return null;
  }
  return {
    find: (query) => source.findText!(query),
    next: () => source.findNext!(),
    previous: () => source.findPrevious!(),
    clear: () => source.clearFind!(),
    highlightSupported: true,
  };
}

/** 刷新后（PDF 重开 / Word 重分页）重新应用当前查找。 */
function retriggerFind(): void {
  if (findOpen && findInput.value.trim()) {
    void runFind(findInput.value);
  }
}

// ---------------------------------------------------------------------------
// Content helpers
// ---------------------------------------------------------------------------

function ui(): UiStrings {
  return uiStrings(currentInit?.language ?? 'zh-CN');
}

function loadingCard(text: string): HTMLDivElement {
  const card = document.createElement('div');
  card.className = 'aux-status-card is-loading aux-loading';
  const spinner = document.createElement('div');
  spinner.className = 'aux-status-spinner';
  const title = document.createElement('div');
  title.className = 'aux-status-title';
  title.textContent = text;
  card.append(spinner, title);
  return card;
}

function errorCard(message: string): HTMLDivElement {
  const card = document.createElement('div');
  card.className = 'aux-status-card is-error aux-error';
  const title = document.createElement('div');
  title.className = 'aux-status-title';
  title.textContent = ui().errorTitle;
  const detail = document.createElement('div');
  detail.className = 'aux-status-detail';
  detail.textContent = message;
  card.append(title, detail);
  return card;
}

function showMainStatus(card: HTMLElement): void {
  main.replaceChildren(card);
}

function disposeActive(): void {
  const dispose = activeDispose;
  activeDispose = null;
  refreshActive = null;
  if (!dispose) {
    return;
  }
  try {
    dispose();
  } catch {
    // 销毁失败不影响后续内容。
  }
}

function resetWorkspace(): void {
  resetFind();
  disposeActive();
  toolbarHost.replaceChildren();
  main.replaceChildren();
  thumbnails.replaceChildren();
  thumbnails.hidden = true;
  delete thumbnails.dataset.kind;
}

function createViewHost(classes: string): HTMLDivElement {
  const host = document.createElement('div');
  host.className = `aux-view-host ${classes}`.trim();
  main.replaceChildren(host);
  return host;
}

async function readAll(): Promise<Uint8Array> {
  return rpc<Uint8Array>('readAll', {}, 300_000);
}

async function readRange(start: number, end: number): Promise<Uint8Array> {
  return rpc<Uint8Array>('readRange', { start, end });
}

/** `aux-init.thumbnails` 优先；旧宿主没有该字段时读 uiState，失败回退 true。 */
async function resolveThumbnails(init: AuxInit): Promise<boolean> {
  if (typeof init.thumbnails === 'boolean') {
    return init.thumbnails;
  }
  try {
    const value = await rpc<unknown>('uiState', { key: THUMBNAIL_KEY }, 3000);
    return typeof value === 'boolean' ? value : true;
  } catch {
    return true;
  }
}

// ---------------------------------------------------------------------------
// Entry
// ---------------------------------------------------------------------------

async function start(init: AuxInit): Promise<void> {
  const token = ++session;
  converting = false;
  paintTheme();
  currentInit = init;
  document.documentElement.lang = init.language === 'en' ? 'en' : 'zh-CN';
  barStatus.hidden = true;
  resetWorkspace();
  root.className = 'aux-root';
  editBar.hidden = false;
  applyDocumentChrome(init);

  const pdfLike = kindIsPdf(init.kind);
  const word = kindIsWord(init.kind);
  if (pdfLike || word) {
    const applied = await resolveThumbnails(init);
    if (token !== session) {
      return;
    }
    thumbnailsApplied = applied;
    setThumbnailsVisible(applied);
    thumbnails.dataset.kind = word ? 'docx' : 'pdf';
  } else {
    thumbnailsApplied = false;
    setThumbnailsVisible(false);
  }

  try {
    if (pdfLike) {
      await startPdf(init, token);
    } else if (word) {
      await startDocx(init, token);
    } else if (init.kind === 'image') {
      await startImage(init, token);
    } else if (init.kind === 'sheet') {
      await startSheet(init, token);
    } else if (init.kind === 'notebook') {
      await startNotebook(init, token);
    } else if (init.kind === 'media') {
      await startMedia(init, token);
    } else {
      throw new Error(ui().unsupported.replace('{kind}', init.kind));
    }
  } catch (reason) {
    if (token === session) {
      handleContentError(reason);
    }
  }
}

function handleContentError(reason: unknown): void {
  const message = reason instanceof Error ? reason.message : String(reason);
  disposeActive();
  toolbarHost.replaceChildren();
  thumbnails.replaceChildren();
  setThumbnailsVisible(false);
  thumbnailsToggle.hidden = true;
  showMainStatus(errorCard(message));
}

// ---------------------------------------------------------------------------
// PDF / PPT (converted to PDF by the host)
// ---------------------------------------------------------------------------

async function startPdf(init: AuxInit, token: number): Promise<void> {
  const host = createViewHost('aux-pdf-host');
  const viewer = new PdfViewer(
    host,
    pdfAssetUrls(),
    {
      onError: error => {
        if (token === session) {
          showBarStatus(error.message, true);
        }
      },
    },
    { toolbarHost },
  );
  activeDispose = () => viewer.destroy();
  refreshActive = async () => {
    const page = viewer.getPage() || 1;
    const zoom = viewer.getZoom();
    const length = await rpc<number>('length');
    if (token !== session) {
      return;
    }
    await viewer.open(
      { length, readRange: (start, end) => readRange(start, end) },
      { page, zoom },
    );
    if (token !== session) {
      return;
    }
    viewer.mountThumbnails(thumbnails);
  };
  viewer.setLabels(pdfLabels(init.language));
  // v0.3.3 补充：PDF/PPT 查找能力（pdf-find 提供；旧构建缺失时自动降级为空目标）。
  findTarget = createPdfFindTarget(viewer as unknown as PdfFindSource);
  const length = await rpc<number>('length');
  if (token !== session) {
    return;
  }
  await viewer.open({ length, readRange: (start, end) => readRange(start, end) });
  if (token !== session) {
    return;
  }
  viewer.mountThumbnails(thumbnails);
  // 首次打开按桌面版习惯贴合宽度（刷新时保持用户当前缩放）。
  requestAnimationFrame(() => {
    if (token === session && viewer.getPages() > 0) {
      viewer.fitWidth();
    }
  });
}

// ---------------------------------------------------------------------------
// Word (paginated A4 reader)
// ---------------------------------------------------------------------------

async function startDocx(init: AuxInit, token: number): Promise<void> {
  const strings = uiStrings(init.language);
  showMainStatus(loadingCard(strings.loadingWord));
  const buffer = await readAll();
  if (token !== session) {
    return;
  }
  const rendered = await renderDocx(toArrayBuffer(buffer), {
    labels: pdfLabels(init.language),
  });
  if (token !== session) {
    return;
  }
  const host = createViewHost('aux-docx-host');
  const reader = new DocxReader(host, {
    toolbarHost,
    thumbnailsHost: thumbnails,
    language: init.language,
    labels: auxToolbarLabels(init.language),
    messages: { thumbnails: strings.thumbnails, page: strings.page },
    menu: {
      copySelection: strings.copySelection,
      selectAllPage: strings.selectAllPage,
      copyPage: strings.copyPage,
      copyDocument: strings.copyDocument,
      shortcutCopy: strings.copyShortcut,
      copied: strings.copied,
      copyFailed: strings.copyFailed,
    },
    notify: (text, isError) => showBarStatus(text, isError),
    onPageChange: () => undefined,
  });
  findTarget = {
    find: (query) => reader.find(query),
    next: () => reader.findNext(),
    previous: () => reader.findPrevious(),
    clear: () => reader.clearFind(),
    highlightSupported: reader.isFindHighlightSupported(),
  };
  activeDispose = () => reader.destroy();
  refreshActive = async () => {
    const page = reader.getPage();
    const zoom = Math.round(reader.getZoom() * 100);
    const scrollRatio = reader.getScrollRatio();
    const nextBuffer = await readAll();
    if (token !== session) {
      return;
    }
    const next = await renderDocx(toArrayBuffer(nextBuffer), {
      labels: pdfLabels(init.language),
    });
    if (token !== session) {
      return;
    }
    reader.open(next.html, { page, scrollRatio, zoom });
  };
  reader.open(rendered.html);
}

// ---------------------------------------------------------------------------
// Other read-only kinds
// ---------------------------------------------------------------------------

async function startImage(init: AuxInit, token: number): Promise<void> {
  showMainStatus(loadingCard(uiStrings(init.language).loadingImage));
  const bytes = await readAll();
  if (token !== session) {
    return;
  }
  const host = createViewHost('aux-image-host');
  const viewer = new ImageViewer(host, imageLabels(init.language));
  activeDispose = () => viewer.destroy();
  await viewer.open({
    bytes: toArrayBuffer(bytes),
    mime: imageMimeFor(init.sourcePath ?? init.path),
    name: titleFor(init),
  });
}

async function startSheet(init: AuxInit, token: number): Promise<void> {
  showMainStatus(loadingCard(uiStrings(init.language).loadingSheet));
  const bytes = await readAll();
  if (token !== session) {
    return;
  }
  const host = createViewHost('aux-sheet-host');
  const viewer = new WorkbookViewer(host, tableLabels(init.language));
  activeDispose = () => viewer.destroy();
  await viewer.open(toArrayBuffer(bytes), titleFor(init));
}

async function startNotebook(init: AuxInit, token: number): Promise<void> {
  showMainStatus(loadingCard(uiStrings(init.language).loadingNotebook));
  const bytes = await readAll();
  if (token !== session) {
    return;
  }
  const host = createViewHost('aux-notebook-host');
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  const rendered = renderNotebook(text, host, notebookLabels(init.language));
  if (rendered.warnings.length) {
    showBarStatus(rendered.warnings[0]);
  }
}

async function startMedia(init: AuxInit, token: number): Promise<void> {
  showMainStatus(loadingCard(uiStrings(init.language).loadingMedia));
  const bytes = await readAll();
  if (token !== session) {
    return;
  }
  const host = createViewHost('aux-media-host');
  const mime = mediaMimeFor(init.sourcePath ?? init.path);
  const url = URL.createObjectURL(new Blob([toArrayBuffer(bytes)], { type: mime }));
  const element = document.createElement(mime.startsWith('audio/') ? 'audio' : 'video');
  element.className = 'aux-media';
  element.controls = true;
  element.preload = 'metadata';
  element.src = url;
  element.addEventListener('error', () => {
    if (token === session) {
      showBarStatus(uiStrings(init.language).errorTitle, true);
    }
  });
  host.appendChild(element);
  activeDispose = () => URL.revokeObjectURL(url);
}

// ---------------------------------------------------------------------------
// Host messages
// ---------------------------------------------------------------------------

window.addEventListener('message', event => {
  const message = event.data as Record<string, unknown> | null;
  if (!message || typeof message !== 'object') {
    return;
  }
  if (message.type === 'aux-result') {
    const id = Number(message.id);
    if (!Number.isFinite(id)) {
      return;
    }
    settle(id, request => {
      if (message.error) {
        request.reject(new Error(String(message.error)));
      } else if (typeof message.base64 === 'string') {
        request.resolve(decodeBase64(message.base64));
      } else {
        request.resolve(message.value);
      }
    });
    return;
  }
  if (message.type === 'aux-init') {
    const init = normalizeInit(message);
    if (!init.kind) {
      return;
    }
    void start(init);
    return;
  }
  if (message.type === 'aux-error') {
    converting = false;
    session += 1;
    resetFind();
    disposeActive();
    toolbarHost.replaceChildren();
    thumbnails.replaceChildren();
    setThumbnailsVisible(false);
    thumbnailsToggle.hidden = true;
    showMainStatus(errorCard(String(message.message ?? ui().errorTitle)));
    return;
  }
  if (message.type === 'aux-converting') {
    converting = true;
    session += 1;
    resetFind();
    disposeActive();
    toolbarHost.replaceChildren();
    thumbnails.replaceChildren();
    setThumbnailsVisible(false);
    thumbnailsToggle.hidden = true;
    const text = typeof message.text === 'string' && message.text ? message.text : ui().loadingConvert;
    showMainStatus(loadingCard(text));
    return;
  }
  if (message.type === 'aux-refresh') {
    void handleRefresh();
  }
});

async function handleRefresh(): Promise<void> {
  if (converting) {
    return;
  }
  const init = currentInit;
  if (!init) {
    return;
  }
  // 转换类文件（PPT/旧版 Word）的 path 是临时 PDF：让宿主重新转换后再发 aux-init。
  if (init.pdf?.converted || init.sourcePath) {
    try {
      await rpc('reload', {}, 10_000);
    } catch (reason) {
      showBarStatus(reason instanceof Error ? reason.message : String(reason), true);
    }
    return;
  }
  const refresh = refreshActive;
  if (!refresh) {
    void start(init);
    return;
  }
  try {
    await refresh();
    // 刷新后重新应用当前查找（PDF/Word 重载都会清掉旧高亮）。
    retriggerFind();
  } catch (reason) {
    showBarStatus(reason instanceof Error ? reason.message : String(reason), true);
  }
}

// 通知宿主可以开始（宿主的 aux-rpc init 处理随后发 aux-init）。
api.postMessage({ type: 'aux-rpc', id: ++serial, command: 'init', args: {} });
