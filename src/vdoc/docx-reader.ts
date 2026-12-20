/**
 * v0.3.3：Word 文档的 A4 分页只读阅读器（插件查看器编辑区）。
 *
 * 参考桌面版 `src/ui/auxview.ts::renderDocxPages` 与 `src/style.css` 的
 * `#docx-view .docx-*` 规则：把 mammoth 渲染出的 HTML 流按 A4 页面
 * （794 × 1123 CSS 像素）切分成 `.docx-page`，每页内部为 `.docx-page-inner`。
 * 额外提供与 PDF 查看器一致的工具条、左侧页面缩略图（懒生成）、
 * 单页/双页（grid）、缩放（适合宽度 / 适合页面 / 百分比）与抓手拖动。
 *
 * 本模块只操作传入的宿主元素，不访问 VS Code / RPC；宿主负责读取文件并
 * 调用 `renderDocx` 得到 HTML，再交给本阅读器分页。
 */
import {
  AUX_ZOOM_PERCENT_PRESETS,
  AuxToolbar,
  auxToolbarLabels,
  formatAuxLabel,
  type AuxToolbarAdapter,
  type AuxToolbarLabels,
  type AuxToolbarState,
  type AuxToolbarTool,
  type AuxZoomPreset,
} from '../aux-toolbar';

/** A4 页面在 100% 缩放下的 CSS 尺寸。 */
export const DOCX_PAGE_WIDTH = 794;
export const DOCX_PAGE_HEIGHT = 1123;
/** 页面四周内边距（与桌面版 `.docx-page` 一致：48px 56px）。 */
export const DOCX_PAGE_PADDING_Y = 48;
export const DOCX_PAGE_PADDING_X = 56;
/** 视口内边距 / 页面间距（与 viewer-app.css 的 `.docx-pages` 保持一致）。 */
const PAGES_PADDING = 18;
const PAGE_GAP = 18;
/** 缩放范围与步进。 */
export const DOCX_MIN_ZOOM = 0.25;
export const DOCX_MAX_ZOOM = 4;
export const DOCX_ZOOM_STEP = 0.1;
/** 缩略图尺寸（与 viewer-app.css 的 `--aux-thumb-width` 一致）。 */
const THUMB_FALLBACK_WIDTH = 106;
/** 查找命中总数上限（与 PDF 查看器一致）。 */
const MAX_FIND_MATCHES = 2000;
/** CSS Custom Highlight API 的注册名。 */
const HIGHLIGHT_ALL = 'aux-find-all';
const HIGHLIGHT_ACTIVE = 'aux-find-active';

/** 查找结果：`index` 1 基，0 表示无命中。 */
export type DocxFindState = { total: number; index: number };

/** Word 右键菜单文案（默认英文；viewer-app 按 aux-init.language 覆盖，保持与 PDF 菜单一致）。 */
export type DocxMenuLabels = {
  copySelection: string;
  selectAllPage: string;
  copyPage: string;
  copyDocument: string;
  shortcutCopy: string;
  copied: string;
  copyFailed: string;
};

export const DEFAULT_DOCX_MENU_LABELS: Readonly<DocxMenuLabels> = Object.freeze({
  copySelection: 'Copy selected text',
  selectAllPage: 'Select all on this page',
  copyPage: 'Copy page text',
  copyDocument: 'Copy all text',
  shortcutCopy: 'Ctrl+C',
  copied: 'Copied',
  copyFailed: 'Copy failed',
});

/** Local minimal typings for the CSS Custom Highlight API (kept optional). */
type HighlightCtorLike = new (...ranges: AbstractRange[]) => unknown;
type HighlightRegistryLike = {
  set(name: string, highlight: unknown): void;
  delete(name: string): boolean;
};

export type DocxReaderMessages = {
  /** 缩略图栏的 aria-label。 */
  thumbnails: string;
  /** 页面 aria-label / 缩略图标题，`{page}` 占位。 */
  page: string;
};

const DEFAULT_MESSAGES: DocxReaderMessages = {
  thumbnails: 'Page thumbnails',
  page: 'Page {page}',
};

export type DocxReaderOptions = {
  /** 编辑区工具条容器（`#aux-toolbar`）。 */
  toolbarHost: HTMLElement;
  /** 左侧缩略图容器（`#aux-thumbnails`）。 */
  thumbnailsHost: HTMLElement;
  /** 宿主语言（`zh-CN` / `en`），用于默认工具条文案。 */
  language?: string;
  /** 覆盖工具条文案。 */
  labels?: AuxToolbarLabels;
  /** 覆盖缩略图 / 页面 aria 文案。 */
  messages?: Partial<DocxReaderMessages>;
  /** 覆盖右键菜单文案。 */
  menu?: Partial<DocxMenuLabels>;
  /** 提示回调（复制成功/失败、降级提示等）；由 viewer-app 接到 `#aux-status`。 */
  notify?(text: string, isError?: boolean): void;
  /** 初次打开时恢复的缩放百分比（100 = 100%）。 */
  initialZoom?: number;
  /** 当前页变化回调（1 基）。 */
  onPageChange?(page: number, pages: number): void;
  /** 缩放变化回调（倍率）。 */
  onZoomChange?(zoom: number): void;
};

type ThumbItem = {
  el: HTMLDivElement;
  frame: HTMLDivElement;
  page: number;
  rendered: boolean;
};

/**
 * Word 文档分页阅读器。
 *
 * ```ts
 * const reader = new DocxReader(mainHost, {
 *   toolbarHost: document.getElementById('aux-toolbar')!,
 *   thumbnailsHost: document.getElementById('aux-thumbnails')!,
 *   language: 'zh-CN',
 * });
 * reader.open(rendered.html);
 * ```
 */
export class DocxReader implements AuxToolbarAdapter {
  private readonly host: HTMLElement;
  private readonly options: DocxReaderOptions;
  private readonly labels: AuxToolbarLabels;
  private readonly messages: DocxReaderMessages;

  private readonly root: HTMLDivElement;
  private readonly scrollEl: HTMLDivElement;
  private readonly pagesEl: HTMLDivElement;
  private readonly toolbar: AuxToolbar;

  private readonly pageEls: HTMLElement[] = [];
  private readonly offsets: number[] = [];
  private readonly thumbItems: ThumbItem[] = [];
  private thumbRoot: HTMLDivElement | null = null;
  private thumbObserver: IntersectionObserver | null = null;

  private zoom = 1;
  private activePreset: AuxZoomPreset | null = null;
  private spread = false;
  private tool: AuxToolbarTool = 'select';
  private page = 1;
  private pageCount = 0;
  private destroyed = false;

  private scrollRaf = 0;
  private resizeObserver: ResizeObserver | null = null;
  private panning = false;
  private panPointerId = -1;
  private panStart = { x: 0, y: 0, top: 0, left: 0 };

  // 右键菜单（复制所选文本 / 全选本页 / 复制本页 / 复制全文）。
  private readonly menu: HTMLDivElement;
  private readonly menuLabels: DocxMenuLabels;
  private readonly notify: (text: string, isError?: boolean) => void;
  private menuItems: HTMLButtonElement[] = [];
  private menuOpen = false;
  private menuDismissBound = false;

  // 查找高亮（CSS Custom Highlight API；不支持的宿主降级为只跳页）。
  private readonly highlightRegistry: HighlightRegistryLike | null;
  private readonly HighlightCtor: HighlightCtorLike | null;
  private findMatches: Array<{ page: number; range: Range }> = [];
  private findActive = 0;
  private findQuery = '';

  constructor(host: HTMLElement, options: DocxReaderOptions) {
    this.host = host;
    this.options = options;
    this.labels = options.labels ?? auxToolbarLabels(options.language);
    this.messages = { ...DEFAULT_MESSAGES, ...(options.messages ?? {}) };
    this.menuLabels = { ...DEFAULT_DOCX_MENU_LABELS, ...(options.menu ?? {}) };
    this.notify = options.notify ?? (() => undefined);
    const css = (globalThis as { CSS?: { highlights?: HighlightRegistryLike } }).CSS;
    this.highlightRegistry = css?.highlights ?? null;
    this.HighlightCtor = (globalThis as { Highlight?: HighlightCtorLike }).Highlight ?? null;

    this.root = document.createElement('div');
    this.root.className = 'docx-reader';
    this.scrollEl = document.createElement('div');
    this.scrollEl.className = 'docx-scroll';
    this.scrollEl.tabIndex = 0;
    this.pagesEl = document.createElement('div');
    this.pagesEl.className = 'docx-pages';
    this.pagesEl.setAttribute('role', 'document');
    this.scrollEl.appendChild(this.pagesEl);
    this.root.appendChild(this.scrollEl);
    this.host.appendChild(this.root);

    this.scrollEl.addEventListener('scroll', this.handleScroll, { passive: true });
    this.scrollEl.addEventListener('pointerdown', this.handlePointerDown);
    this.scrollEl.addEventListener('pointermove', this.handlePointerMove);
    this.scrollEl.addEventListener('pointerup', this.handlePointerUp);
    this.scrollEl.addEventListener('pointercancel', this.handlePointerUp);
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.handleResize());
      this.resizeObserver.observe(this.scrollEl);
    }

    this.toolbar = new AuxToolbar(options.toolbarHost, this, this.labels);

    // Word 右键菜单：自建 `.aux-context-menu`，不改动 PDF 查看器内部菜单。
    this.menu = document.createElement('div');
    this.menu.className = 'aux-context-menu';
    this.menu.hidden = true;
    this.menu.setAttribute('role', 'menu');
    this.menu.addEventListener('click', this.handleMenuClick);
    this.menu.addEventListener('mousedown', this.handleMenuMouseDown);
    this.menu.addEventListener('keydown', this.handleMenuKeyDown);
    this.buildMenu();
    this.root.appendChild(this.menu);
    this.scrollEl.addEventListener('contextmenu', this.handleContextMenu);
  }

  // ------------------------------------------------------------------
  // Public API
  // ------------------------------------------------------------------

  /**
   * 渲染已清洗的 Word HTML。`initial` 用于刷新时恢复页码 / 缩放 / 滚动比例。
   * `initial.zoom` 是百分比（100 = 100%）。
   */
  open(
    html: string,
    initial: { page?: number; scrollRatio?: number; zoom?: number } = {},
  ): void {
    if (this.destroyed) {
      return;
    }
    this.closeMenu();
    this.clearFind();
    this.clearContent();
    this.page = 1;
    this.pageCount = 0;
    // 分页测量必须在 100% 缩放下进行（transform 不影响 scrollHeight，但保持确定性）。
    this.pagesEl.style.setProperty('--docx-zoom', '1');

    const pages = this.buildPages(html);
    this.pageCount = pages;
    this.scrollEl.scrollTop = 0;
    this.scrollEl.scrollLeft = 0;
    this.measureOffsets();

    this.buildThumbnails();
    this.applyInitialZoom(initial.zoom);

    const page = initial.page && initial.page > 0 ? initial.page : this.page;
    if (initial.scrollRatio !== undefined) {
      // 刷新（aux-refresh）时优先恢复滚动比例，避免跳到页首。
      this.page = Math.min(Math.max(1, page), Math.max(1, this.pageCount));
      this.updateActiveThumb();
      requestAnimationFrame(() => {
        if (this.destroyed) {
          return;
        }
        const max = this.scrollEl.scrollHeight - this.scrollEl.clientHeight;
        this.scrollEl.scrollTop = Math.max(0, initial.scrollRatio ?? 0) * Math.max(0, max);
        this.updateCurrentPage();
      });
    } else if (initial.page) {
      this.goToPage(initial.page);
    }
    this.refreshToolbar();
  }

  /** 跳转到 1 基页码。 */
  goToPage(page: number): void {
    if (this.pageCount <= 0) {
      return;
    }
    const target = Math.min(Math.max(1, Math.round(page)), this.pageCount);
    const top = this.offsets[target - 1] ?? 0;
    this.scrollEl.scrollTop = Math.max(0, top - PAGES_PADDING);
    this.setCurrentPage(target);
  }

  /** 当前页（1 基）；无内容时为 0。 */
  getPage(): number {
    return this.pageCount > 0 ? this.page : 0;
  }

  /** 总页数。 */
  getPages(): number {
    return this.pageCount;
  }

  /** 当前缩放倍率（0.25 - 4）。 */
  getZoom(): number {
    return this.zoom;
  }

  /** 当前缩放预设；`null` 表示自定义百分比。 */
  getActivePreset(): AuxZoomPreset | null {
    return this.activePreset;
  }

  /** 是否双页布局。 */
  getSpread(): boolean {
    return this.spread;
  }

  /** 当前指针工具。 */
  getTool(): AuxToolbarTool {
    return this.tool;
  }

  /** 当前滚动位置比例（0 - 1），刷新时用于恢复。 */
  getScrollRatio(): number {
    const max = this.scrollEl.scrollHeight - this.scrollEl.clientHeight;
    if (!(max > 0)) {
      return 0;
    }
    return Math.min(1, Math.max(0, this.scrollEl.scrollTop / max));
  }

  // ------------------------------------------------------------------
  // Find (Ctrl+F，由 viewer-app 的编辑区查找条驱动)
  // ------------------------------------------------------------------

  /** 当前宿主是否支持 CSS Custom Highlight API（不支持时仍可查找/跳页，只是不显示高亮）。 */
  isFindHighlightSupported(): boolean {
    return Boolean(this.highlightRegistry && this.HighlightCtor);
  }

  /** 搜索全文（大小写不敏感），返回总数与当前命中序号（1-based；无命中为 0）。 */
  async find(query: string): Promise<DocxFindState> {
    if (this.destroyed) {
      return { total: 0, index: 0 };
    }
    this.clearFind();
    const needle = query.trim();
    if (!needle) {
      return { total: 0, index: 0 };
    }
    const needleLower = needle.toLowerCase();
    const matches: Array<{ page: number; range: Range }> = [];
    for (let index = 0; index < this.pageEls.length && matches.length < MAX_FIND_MATCHES; index += 1) {
      const inner = this.pageInner(index + 1);
      if (!inner) {
        continue;
      }
      const { text, segments } = collectTextSegments(inner);
      if (!text) {
        continue;
      }
      const haystack = text.toLowerCase();
      let from = 0;
      while (matches.length < MAX_FIND_MATCHES) {
        const at = haystack.indexOf(needleLower, from);
        if (at < 0) {
          break;
        }
        const range = rangeFromSegments(segments, at, at + needleLower.length);
        if (range) {
          matches.push({ page: index + 1, range });
        }
        from = at + Math.max(1, needleLower.length);
      }
    }
    this.findMatches = matches;
    this.findActive = matches.length > 0 ? 1 : 0;
    this.applyFindHighlights();
    this.scrollToFindActive();
    const first = matches[0];
    if (first) {
      this.setCurrentPage(first.page);
    }
    return { total: matches.length, index: this.findActive };
  }

  /** 循环跳到下一个命中。 */
  findNext(): DocxFindState {
    return this.stepFind(1);
  }

  /** 循环跳到上一个命中。 */
  findPrevious(): DocxFindState {
    return this.stepFind(-1);
  }

  /** 清除查找高亮与命中状态（不影响页码/缩放）。 */
  clearFind(): void {
    this.findMatches = [];
    this.findActive = 0;
    if (this.highlightRegistry) {
      try {
        this.highlightRegistry.delete(HIGHLIGHT_ALL);
      } catch {
        // Registry 已不可用：忽略。
      }
      try {
        this.highlightRegistry.delete(HIGHLIGHT_ACTIVE);
      } catch {
        // Registry 已不可用：忽略。
      }
    }
  }

  private stepFind(delta: 1 | -1): DocxFindState {
    const total = this.findMatches.length;
    if (total === 0) {
      return { total: 0, index: 0 };
    }
    this.findActive = ((this.findActive - 1 + delta + total) % total) + 1;
    this.applyFindHighlights();
    this.scrollToFindActive();
    const match = this.findMatches[this.findActive - 1];
    if (match) {
      this.setCurrentPage(match.page);
    }
    return { total, index: this.findActive };
  }

  private applyFindHighlights(): void {
    const registry = this.highlightRegistry;
    if (!registry) {
      return;
    }
    registry.delete(HIGHLIGHT_ALL);
    registry.delete(HIGHLIGHT_ACTIVE);
    const ctor = this.HighlightCtor;
    if (!ctor || this.findMatches.length === 0) {
      return;
    }
    try {
      registry.set(HIGHLIGHT_ALL, new ctor(...this.findMatches.map((match) => match.range)));
      const active = this.findMatches[this.findActive - 1];
      if (active) {
        registry.set(HIGHLIGHT_ACTIVE, new ctor(active.range));
      }
    } catch {
      // Highlight API 不可用时静默降级（查找与跳页仍可用）。
    }
  }

  /** 把当前命中滚动到视口中间。 */
  private scrollToFindActive(): void {
    const match = this.findMatches[this.findActive - 1];
    if (!match || this.destroyed) {
      return;
    }
    try {
      const rect = match.range.getBoundingClientRect();
      const scrollRect = this.scrollEl.getBoundingClientRect();
      const target =
        this.scrollEl.scrollTop +
        (rect.top - scrollRect.top) -
        (this.scrollEl.clientHeight - rect.height) / 2;
      this.scrollEl.scrollTop = Math.max(0, target);
    } catch {
      this.goToPage(match.page);
    }
  }

  /** 移除 DOM、观察者与工具条。 */
  destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    if (this.scrollRaf) {
      window.cancelAnimationFrame(this.scrollRaf);
      this.scrollRaf = 0;
    }
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.thumbObserver?.disconnect();
    this.thumbObserver = null;
    this.clearFind();
    this.closeMenu();
    this.scrollEl.removeEventListener('scroll', this.handleScroll);
    this.scrollEl.removeEventListener('pointerdown', this.handlePointerDown);
    this.scrollEl.removeEventListener('pointermove', this.handlePointerMove);
    this.scrollEl.removeEventListener('pointerup', this.handlePointerUp);
    this.scrollEl.removeEventListener('pointercancel', this.handlePointerUp);
    this.scrollEl.removeEventListener('contextmenu', this.handleContextMenu);
    this.menu.removeEventListener('click', this.handleMenuClick);
    this.menu.removeEventListener('mousedown', this.handleMenuMouseDown);
    this.menu.removeEventListener('keydown', this.handleMenuKeyDown);
    this.menu.remove();
    this.toolbar.destroy();
    this.clearContent();
    this.root.remove();
  }

  // ------------------------------------------------------------------
  // AuxToolbarAdapter
  // ------------------------------------------------------------------

  snapshot(): AuxToolbarState {
    return {
      page: this.page,
      pages: this.pageCount,
      zoom: this.zoom,
      preset: this.activePreset,
      spread: this.spread,
      tool: this.tool,
      enabled: this.pageCount > 0,
      minZoom: DOCX_MIN_ZOOM,
      maxZoom: DOCX_MAX_ZOOM,
    };
  }

  zoomIn(): void {
    // 百分比取整后再步进，避免浮点误差累积成 100.00000000000001%。
    const percent = Math.round(this.zoom * 100) + 10;
    this.applyZoom(percent / 100, null);
  }

  zoomOut(): void {
    const percent = Math.round(this.zoom * 100) - 10;
    this.applyZoom(percent / 100, null);
  }

  setZoomPreset(preset: AuxZoomPreset): void {
    if (preset === 'fit-width') {
      this.fitWidth();
      return;
    }
    if (preset === 'fit-page') {
      this.fitPage();
      return;
    }
    if (preset === 'actual') {
      this.applyZoom(1, 'actual');
      return;
    }
    if (typeof preset === 'number' && Number.isFinite(preset)) {
      this.applyZoom(preset / 100, preset);
    }
  }

  toggleSpread(): void {
    this.setSpread(!this.spread);
  }

  setTool(tool: AuxToolbarTool): void {
    if (this.destroyed || tool === this.tool) {
      return;
    }
    this.tool = tool;
    if (tool === 'hand') {
      window.getSelection()?.removeAllRanges();
    }
    this.scrollEl.classList.toggle('docx-hand', tool === 'hand');
    this.refreshToolbar();
  }

  /** 单页 / 双页布局。 */
  setSpread(spread: boolean): void {
    if (this.destroyed || this.spread === spread) {
      return;
    }
    this.spread = spread;
    this.pagesEl.classList.toggle('docx-spread', spread);
    this.measureOffsets();
    // 适合宽度 / 适合页面在双页下含义变化：重算一次。
    if (this.activePreset === 'fit-width') {
      this.fitWidth();
    } else if (this.activePreset === 'fit-page') {
      this.fitPage();
    }
    this.goToPage(this.page || 1);
    this.refreshToolbar();
  }

  /** 适合宽度（双页时按两页计算）。 */
  fitWidth(): void {
    const available = Math.max(160, this.scrollEl.clientWidth - PAGES_PADDING * 2);
    const perPage = this.spread ? (available - PAGE_GAP) / 2 : available;
    this.applyZoom(perPage / DOCX_PAGE_WIDTH, 'fit-width');
  }

  /** 适合页面（整页高宽都放入视口；双页时按两页计算）。 */
  fitPage(): void {
    const availableWidth = Math.max(160, this.scrollEl.clientWidth - PAGES_PADDING * 2);
    const availableHeight = Math.max(160, this.scrollEl.clientHeight - PAGES_PADDING * 2);
    const perPageWidth = this.spread ? (availableWidth - PAGE_GAP) / 2 : availableWidth;
    const scale = Math.min(perPageWidth / DOCX_PAGE_WIDTH, availableHeight / DOCX_PAGE_HEIGHT);
    this.applyZoom(scale, 'fit-page');
  }

  // ------------------------------------------------------------------
  // Pagination
  // ------------------------------------------------------------------

  /**
   * 把 HTML 流按 A4 页面高度切分；返回值是实际页数。
   * 与桌面版参考实现一致：逐个把顶层块移入当前页，溢出则新起一页。
   */
  private buildPages(html: string): number {
    const flow = document.createElement('div');
    flow.className = 'docx-flow formats-docx';
    flow.setAttribute('aria-hidden', 'true');
    flow.innerHTML = html;
    this.pagesEl.appendChild(flow);

    const createPage = (): HTMLDivElement => {
      const page = document.createElement('article');
      page.className = 'docx-page';
      page.setAttribute('role', 'region');
      const inner = document.createElement('div');
      inner.className = 'docx-page-inner formats-docx';
      page.appendChild(inner);
      this.pagesEl.appendChild(page);
      this.pageEls.push(page);
      const label = formatAuxLabel(this.messages.page, { page: this.pageEls.length });
      page.setAttribute('aria-label', label);
      return inner;
    };

    let current = createPage();
    for (const child of Array.from(flow.children)) {
      current.appendChild(child);
      if (current.scrollHeight > DOCX_PAGE_HEIGHT + 1 && current.children.length > 1) {
        current.removeChild(child);
        current = createPage();
        current.appendChild(child);
      }
    }
    flow.remove();
    return this.pageEls.length;
  }

  private clearContent(): void {
    this.pageEls.length = 0;
    this.offsets.length = 0;
    this.thumbObserver?.disconnect();
    this.thumbObserver = null;
    this.thumbItems.length = 0;
    this.thumbRoot = null;
    this.pagesEl.replaceChildren();
    this.options.thumbnailsHost.replaceChildren();
    this.pageCount = 0;
  }

  private measureOffsets(): void {
    this.offsets.length = 0;
    const base = this.pagesEl.offsetTop;
    for (const page of this.pageEls) {
      this.offsets.push(base + page.offsetTop);
    }
  }

  /** 1 基页码对应的 `.docx-page-inner`（不存在时返回 null）。 */
  private pageInner(page: number): HTMLElement | null {
    const index = Math.min(Math.max(1, page), Math.max(1, this.pageCount)) - 1;
    const el = this.pageEls[index];
    return (el?.querySelector('.docx-page-inner') as HTMLElement | null) ?? null;
  }

  // ------------------------------------------------------------------
  // Zoom
  // ------------------------------------------------------------------

  private applyInitialZoom(zoomPercent?: number): void {
    const requested =
      typeof zoomPercent === 'number' && Number.isFinite(zoomPercent) && zoomPercent > 0
        ? zoomPercent
        : this.options.initialZoom;
    if (typeof requested === 'number' && Number.isFinite(requested) && requested > 0) {
      this.applyZoom(requested / 100, null);
    } else {
      this.fitWidth();
      // 首次打开时容器可能还没完成布局：下一帧再贴合一次。
      requestAnimationFrame(() => {
        if (!this.destroyed && this.activePreset === 'fit-width') {
          this.fitWidth();
        }
      });
    }
  }

  private applyZoom(zoom: number, preset: AuxZoomPreset | null): void {
    if (this.destroyed) {
      return;
    }
    const next = Math.min(DOCX_MAX_ZOOM, Math.max(DOCX_MIN_ZOOM, zoom));
    this.zoom = next;
    this.activePreset = preset;
    this.pagesEl.style.setProperty('--docx-zoom', String(next));
    this.measureOffsets();
    this.refreshToolbar();
    this.options.onZoomChange?.(next);
  }

  // ------------------------------------------------------------------
  // Current page
  // ------------------------------------------------------------------

  private handleScroll = (): void => {
    if (this.menuOpen) {
      this.closeMenu();
    }
    if (this.scrollRaf) {
      return;
    }
    this.scrollRaf = window.requestAnimationFrame(() => {
      this.scrollRaf = 0;
      this.updateCurrentPage();
    });
  };

  private updateCurrentPage(): void {
    if (this.pageCount <= 0) {
      return;
    }
    const center = this.scrollEl.scrollTop + this.scrollEl.clientHeight / 2;
    let index = this.pageIndexAt(center);
    if (this.spread) {
      const rowStart = Math.floor(index / 2) * 2;
      const rowEnd = Math.min(rowStart + 1, this.pageCount - 1);
      const previous = this.page - 1;
      index = previous >= rowStart && previous <= rowEnd ? previous : rowStart;
    }
    this.setCurrentPage(index + 1);
  }

  private pageIndexAt(contentY: number): number {
    if (this.pageCount <= 0) {
      return 0;
    }
    let low = 0;
    let high = this.pageCount - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if ((this.offsets[mid] ?? 0) <= contentY) {
        low = mid;
      } else {
        high = mid - 1;
      }
    }
    return low;
  }

  private setCurrentPage(page: number): void {
    if (this.destroyed) {
      return;
    }
    const next = Math.min(Math.max(1, page), Math.max(1, this.pageCount));
    if (next === this.page) {
      this.updateActiveThumb();
      return;
    }
    this.page = next;
    this.updateActiveThumb();
    this.refreshToolbar();
    this.options.onPageChange?.(next, this.pageCount);
  }

  private refreshToolbar(): void {
    if (!this.destroyed) {
      this.toolbar.refresh();
    }
  }

  private handleResize = (): void => {
    if (this.destroyed || this.pageCount <= 0) {
      return;
    }
    if (this.activePreset === 'fit-width') {
      this.fitWidth();
    } else if (this.activePreset === 'fit-page') {
      this.fitPage();
    } else {
      this.measureOffsets();
    }
  };

  // ------------------------------------------------------------------
  // Thumbnails
  // ------------------------------------------------------------------

  private buildThumbnails(): void {
    const host = this.options.thumbnailsHost;
    const root = document.createElement('div');
    root.className = 'docx-thumbs';
    root.setAttribute('role', 'list');
    root.setAttribute('aria-label', this.messages.thumbnails);
    root.addEventListener('click', this.handleThumbClick);
    root.addEventListener('keydown', this.handleThumbKeyDown);
    host.appendChild(root);
    this.thumbRoot = root;

    for (let index = 0; index < this.pageEls.length; index += 1) {
      const page = index + 1;
      const item = document.createElement('div');
      item.className = 'docx-thumb';
      item.dataset.page = String(page);
      item.tabIndex = 0;
      item.setAttribute('role', 'listitem');
      const label = formatAuxLabel(this.messages.page, { page });
      item.setAttribute('aria-label', label);
      item.title = label;
      const frame = document.createElement('div');
      frame.className = 'docx-thumb-frame';
      const caption = document.createElement('div');
      caption.className = 'docx-thumb-label';
      caption.textContent = String(page);
      item.append(frame, caption);
      root.appendChild(item);
      this.thumbItems.push({ el: item, frame, page, rendered: false });
    }

    if (typeof IntersectionObserver !== 'undefined') {
      this.thumbObserver = new IntersectionObserver(this.handleThumbIntersections, {
        root,
        rootMargin: '320px 0px',
        threshold: 0,
      });
      for (const item of this.thumbItems) {
        this.thumbObserver.observe(item.el);
      }
    } else {
      for (const item of this.thumbItems) {
        this.renderThumb(item);
      }
    }
  }

  private handleThumbIntersections = (entries: IntersectionObserverEntry[]): void => {
    for (const entry of entries) {
      if (!entry.isIntersecting) {
        continue;
      }
      const target = entry.target as HTMLElement;
      const page = Number(target.dataset.page);
      if (!Number.isFinite(page) || page < 1) {
        continue;
      }
      const item = this.thumbItems[page - 1];
      if (item) {
        this.renderThumb(item);
      }
    }
  };

  /** 把页面内容克隆进缩略图（懒生成，按需渲染一次）。 */
  private renderThumb(item: ThumbItem): void {
    if (item.rendered || this.destroyed) {
      return;
    }
    const pageEl = this.pageEls[item.page - 1];
    const inner = pageEl?.querySelector('.docx-page-inner');
    if (!inner) {
      return;
    }
    const clone = inner.cloneNode(true) as HTMLElement;
    clone.classList.remove('docx-page-inner');
    clone.classList.add('docx-thumb-inner');
    for (const node of Array.from(clone.querySelectorAll('[id]'))) {
      node.removeAttribute('id');
    }
    clone.setAttribute('aria-hidden', 'true');
    item.frame.replaceChildren(clone);
    const width = item.frame.clientWidth || THUMB_FALLBACK_WIDTH;
    clone.style.transform = `scale(${width / DOCX_PAGE_WIDTH})`;
    item.rendered = true;
    this.thumbObserver?.unobserve(item.el);
  }

  private handleThumbClick = (event: MouseEvent): void => {
    const target = (event.target as HTMLElement | null)?.closest('.docx-thumb') as HTMLElement | null;
    if (!target || !this.thumbRoot?.contains(target)) {
      return;
    }
    const page = Number(target.dataset.page);
    if (Number.isFinite(page) && page >= 1) {
      this.goToPage(page);
    }
  };

  private handleThumbKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Enter' && event.key !== ' ') {
      return;
    }
    const target = (event.target as HTMLElement | null)?.closest('.docx-thumb') as HTMLElement | null;
    const page = Number(target?.dataset.page);
    if (target && Number.isFinite(page) && page >= 1) {
      event.preventDefault();
      this.goToPage(page);
    }
  };

  private updateActiveThumb(): void {
    for (const item of this.thumbItems) {
      const active = item.page === this.page;
      item.el.classList.toggle('is-active', active);
      if (active) {
        item.el.setAttribute('aria-current', 'page');
        // 当前页缩略图在缩略图栏之外时滚动到可见位置（不触发页面滚动）。
        const root = this.thumbRoot;
        if (root && item.el.offsetParent) {
          const itemTop = item.el.offsetTop;
          const itemBottom = itemTop + item.el.offsetHeight;
          if (itemTop < root.scrollTop) {
            root.scrollTop = itemTop;
          } else if (itemBottom > root.scrollTop + root.clientHeight) {
            root.scrollTop = itemBottom - root.clientHeight;
          }
        }
      } else {
        item.el.removeAttribute('aria-current');
      }
    }
  }

  // ------------------------------------------------------------------
  // Context menu (copy selected / select page / copy page / copy all)
  // ------------------------------------------------------------------

  private buildMenu(): void {
    this.menu.replaceChildren();
    this.menuItems = [];
    const add = (action: string, label: string, hint?: string): void => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'aux-context-menu-item';
      button.dataset.action = action;
      button.setAttribute('role', 'menuitem');
      const text = document.createElement('span');
      text.className = 'aux-context-menu-label';
      text.textContent = label;
      button.appendChild(text);
      if (hint) {
        const shortcut = document.createElement('span');
        shortcut.className = 'aux-context-menu-shortcut';
        shortcut.textContent = hint;
        button.appendChild(shortcut);
      }
      this.menu.appendChild(button);
      this.menuItems.push(button);
    };
    add('copy-selection', this.menuLabels.copySelection, this.menuLabels.shortcutCopy);
    add('select-page', this.menuLabels.selectAllPage);
    add('copy-page', this.menuLabels.copyPage);
    add('copy-document', this.menuLabels.copyDocument);
  }

  private refreshMenuState(): void {
    const hasSelection = this.selectionText().length > 0;
    for (const item of this.menuItems) {
      item.disabled = item.dataset.action === 'copy-selection' ? !hasSelection : this.pageCount <= 0;
    }
  }

  private openMenu(clientX: number, clientY: number): void {
    if (this.destroyed || this.pageCount <= 0) {
      return;
    }
    this.refreshMenuState();
    this.menu.hidden = false;
    const rootRect = this.root.getBoundingClientRect();
    const width = this.menu.offsetWidth;
    const height = this.menu.offsetHeight;
    const x = clampValue(clientX - rootRect.left, 4, Math.max(4, rootRect.width - width - 4));
    const y = clampValue(clientY - rootRect.top, 4, Math.max(4, rootRect.height - height - 4));
    this.menu.style.left = `${x}px`;
    this.menu.style.top = `${y}px`;
    this.menuOpen = true;
    this.addMenuDismissListeners();
    const first = this.menuItems.find((item) => !item.disabled);
    first?.focus({ preventScroll: true });
  }

  private closeMenu(): void {
    if (!this.menuOpen) {
      this.menu.hidden = true;
      return;
    }
    this.menuOpen = false;
    this.menu.hidden = true;
    this.removeMenuDismissListeners();
  }

  private addMenuDismissListeners(): void {
    if (this.menuDismissBound) {
      return;
    }
    this.menuDismissBound = true;
    document.addEventListener('pointerdown', this.handleMenuDismissPointer, true);
    document.addEventListener('keydown', this.handleMenuDismissKey, true);
    window.addEventListener('resize', this.handleMenuDismissWindow);
    window.addEventListener('blur', this.handleMenuDismissWindow);
  }

  private removeMenuDismissListeners(): void {
    if (!this.menuDismissBound) {
      return;
    }
    this.menuDismissBound = false;
    document.removeEventListener('pointerdown', this.handleMenuDismissPointer, true);
    document.removeEventListener('keydown', this.handleMenuDismissKey, true);
    window.removeEventListener('resize', this.handleMenuDismissWindow);
    window.removeEventListener('blur', this.handleMenuDismissWindow);
  }

  private handleMenuDismissPointer = (event: PointerEvent): void => {
    const target = event.target as Node | null;
    if (target && this.menu.contains(target)) {
      return;
    }
    this.closeMenu();
  };

  /** 菜单内 mousedown 不折叠当前文本选区（否则“复制所选文本”会先失去选区）。 */
  private handleMenuMouseDown = (event: MouseEvent): void => {
    event.preventDefault();
  };

  private handleMenuDismissKey = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') {
      return;
    }
    event.preventDefault();
    this.closeMenu();
    this.scrollEl.focus({ preventScroll: true });
  };

  private handleMenuDismissWindow = (): void => {
    this.closeMenu();
  };

  private handleMenuClick = (event: MouseEvent): void => {
    const target = event.target as HTMLElement | null;
    const button = target?.closest('.aux-context-menu-item') as HTMLButtonElement | null;
    if (!button || button.disabled || !this.menu.contains(button)) {
      return;
    }
    const action = button.dataset.action;
    this.closeMenu();
    switch (action) {
      case 'copy-selection':
        void this.copySelection();
        break;
      case 'select-page':
        this.selectCurrentPage();
        break;
      case 'copy-page':
        void this.copyCurrentPage();
        break;
      case 'copy-document':
        void this.copyWholeDocument();
        break;
      default:
        break;
    }
  };

  private handleMenuKeyDown = (event: KeyboardEvent): void => {
    if (!this.menuOpen) {
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      this.closeMenu();
      this.scrollEl.focus({ preventScroll: true });
      return;
    }
    if (
      event.key !== 'ArrowDown' &&
      event.key !== 'ArrowUp' &&
      event.key !== 'Home' &&
      event.key !== 'End'
    ) {
      return;
    }
    event.preventDefault();
    const enabled = this.menuItems.filter((item) => !item.disabled);
    if (enabled.length === 0) {
      return;
    }
    const current = enabled.indexOf(document.activeElement as HTMLButtonElement);
    let next = current;
    if (event.key === 'ArrowDown') {
      next = (current + 1) % enabled.length;
    } else if (event.key === 'ArrowUp') {
      next = (current - 1 + enabled.length) % enabled.length;
    } else if (event.key === 'Home') {
      next = 0;
    } else {
      next = enabled.length - 1;
    }
    enabled[next]?.focus({ preventScroll: true });
  };

  private handleContextMenu = (event: MouseEvent): void => {
    if (this.destroyed || this.pageCount <= 0) {
      return;
    }
    event.preventDefault();
    this.openMenu(event.clientX, event.clientY);
  };

  private selectionText(): string {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
      return '';
    }
    const range = selection.getRangeAt(0);
    return this.scrollEl.contains(range.commonAncestorContainer) ? selection.toString() : '';
  }

  private selectCurrentPage(): void {
    const inner = this.pageInner(this.page);
    if (!inner) {
      return;
    }
    const selection = window.getSelection();
    if (!selection) {
      return;
    }
    const range = document.createRange();
    range.selectNodeContents(inner);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  private currentPageText(): string {
    const inner = this.pageInner(this.page);
    if (!inner) {
      return '';
    }
    return (inner.innerText ?? inner.textContent ?? '').trim();
  }

  private wholeDocumentText(): string {
    const chunks: string[] = [];
    for (const page of this.pageEls) {
      const inner = page.querySelector('.docx-page-inner') as HTMLElement | null;
      const text = (inner?.innerText ?? inner?.textContent ?? '').trim();
      if (text) {
        chunks.push(text);
      }
    }
    return chunks.join('\n\n');
  }

  private async copySelection(): Promise<void> {
    const text = this.selectionText().trim();
    if (text) {
      await this.copyToClipboard(text);
    }
  }

  private async copyCurrentPage(): Promise<void> {
    const text = this.currentPageText();
    if (text) {
      await this.copyToClipboard(text);
    }
  }

  private async copyWholeDocument(): Promise<void> {
    const text = this.wholeDocumentText();
    if (text) {
      await this.copyToClipboard(text);
    }
  }

  private async copyToClipboard(text: string): Promise<void> {
    const ok = await writeClipboard(text);
    this.notify(ok ? this.menuLabels.copied : this.menuLabels.copyFailed, !ok);
  }

  // ------------------------------------------------------------------
  // Hand tool (drag to pan)
  // ------------------------------------------------------------------

  private handlePointerDown = (event: PointerEvent): void => {
    if (this.tool !== 'hand' || this.pageCount <= 0 || event.button !== 0) {
      return;
    }
    const rect = this.scrollEl.getBoundingClientRect();
    if (
      event.clientX - rect.left >= this.scrollEl.clientWidth ||
      event.clientY - rect.top >= this.scrollEl.clientHeight
    ) {
      // 拖动滚动条时保持原生行为。
      return;
    }
    event.preventDefault();
    this.panning = true;
    this.panPointerId = event.pointerId;
    this.panStart = {
      x: event.clientX,
      y: event.clientY,
      top: this.scrollEl.scrollTop,
      left: this.scrollEl.scrollLeft,
    };
    this.root.classList.add('is-panning');
    try {
      this.scrollEl.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is best effort.
    }
  };

  private handlePointerMove = (event: PointerEvent): void => {
    if (!this.panning || event.pointerId !== this.panPointerId) {
      return;
    }
    event.preventDefault();
    this.scrollEl.scrollTop = this.panStart.top - (event.clientY - this.panStart.y);
    this.scrollEl.scrollLeft = this.panStart.left - (event.clientX - this.panStart.x);
  };

  private handlePointerUp = (event: PointerEvent): void => {
    if (!this.panning || event.pointerId !== this.panPointerId) {
      return;
    }
    this.panning = false;
    const pointerId = this.panPointerId;
    this.panPointerId = -1;
    this.root.classList.remove('is-panning');
    if (pointerId >= 0) {
      try {
        this.scrollEl.releasePointerCapture(pointerId);
      } catch {
        // Already released / never captured.
      }
    }
  };
}

export { AUX_ZOOM_PERCENT_PRESETS };

// ---------------------------------------------------------------------------
// Small helpers (查找 / 剪贴板)
// ---------------------------------------------------------------------------

type TextSegment = { node: Text; start: number; end: number };

function clampValue(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** 按文档顺序收集元素内的文本节点，并记录每段在拼接文本中的偏移。 */
function collectTextSegments(root: HTMLElement): { text: string; segments: TextSegment[] } {
  const segments: TextSegment[] = [];
  let text = '';
  if (typeof document.createTreeWalker !== 'function') {
    return { text, segments };
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let current = walker.nextNode(); current; current = walker.nextNode()) {
    const node = current as Text;
    const value = node.nodeValue ?? '';
    if (!value) {
      continue;
    }
    segments.push({ node, start: text.length, end: text.length + value.length });
    text += value;
  }
  return { text, segments };
}

/** 把拼接文本中的 [start, end) 映射为跨文本节点的 DOM Range。 */
function rangeFromSegments(segments: TextSegment[], start: number, end: number): Range | null {
  let startSegment: TextSegment | null = null;
  let endSegment: TextSegment | null = null;
  for (const segment of segments) {
    if (!startSegment && start >= segment.start && start < segment.end) {
      startSegment = segment;
    }
    if (!endSegment && end > segment.start && end <= segment.end) {
      endSegment = segment;
    }
    if (startSegment && endSegment) {
      break;
    }
  }
  if (!startSegment || !endSegment) {
    return null;
  }
  const range = document.createRange();
  range.setStart(startSegment.node, start - startSegment.start);
  range.setEnd(endSegment.node, end - endSegment.start);
  return range;
}

/** 复制到剪贴板；Clipboard API 失败时回退 textarea + execCommand。 */
async function writeClipboard(text: string): Promise<boolean> {
  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === 'function'
  ) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // 权限被拒绝等：回退到旧版复制命令。
    }
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.cssText =
      'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;pointer-events:none;';
    document.body.appendChild(area);
    area.select();
    const ok = typeof document.execCommand === 'function' ? document.execCommand('copy') : false;
    area.remove();
    return ok;
  } catch {
    return false;
  }
}
