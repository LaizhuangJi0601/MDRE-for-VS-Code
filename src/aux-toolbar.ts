/**
 * v0.3.3：辅助查看器（PDF / Word / PPT）的可复用编辑区工具条。
 *
 * 工具条顺序与外观在 PDF 与 Word 之间保持一致：
 *   页码 `8 / 10` · 缩小 − · 缩放百分比 · 放大 + · 缩放预设下拉 ·
 *   单页/双页 · 文本选择工具 · 抓手工具
 *
 * - `PdfViewer` 以 `{ toolbarHost }` 选项构造时，直接用 `createToolbarControls`
 *   在自己的工具条容器里创建这些控件（见 `src/pdf/viewer.ts`），并通过
 *   `renderToolbarControls` 同步状态。
 * - `DocxReader`（`src/vdoc/docx-reader.ts`）实现 `AuxToolbarAdapter`，用
 *   `AuxToolbar` 类挂载同一个工具条。
 * - 需要把 `PdfViewer` 挂到外部工具条但不改造 viewer 的宿主，可以用
 *   `createPdfToolbarAdapter` + `AuxToolbar`。
 *
 * 本模块不 import `pdf` 模块（仅结构化类型），避免运行时循环依赖。
 */
import { createAuxIcon } from './aux-icons';

export type AuxZoomPreset = 'fit-width' | 'fit-page' | 'actual' | number;
export type AuxToolbarTool = 'select' | 'hand';

/** 缩放预设下拉里的百分比选项（与 PDF 查看器一致）。 */
export const AUX_ZOOM_PERCENT_PRESETS: ReadonlyArray<number> = Object.freeze([
  50, 75, 100, 125, 150, 200,
]);

/** 工具条 + 状态文案；`{page}` / `{pages}` / `{percent}` 为占位符。 */
export type AuxToolbarLabels = {
  toolbar: string;
  pageOf: string;
  zoomIn: string;
  zoomOut: string;
  zoomLevel: string;
  zoomPreset: string;
  presetCustom: string;
  presetFitWidth: string;
  presetFitPage: string;
  presetActual: string;
  viewMode: string;
  viewSingle: string;
  viewSpread: string;
  tool: string;
  toolSelect: string;
  toolHand: string;
};

export const AUX_TOOLBAR_LABELS_EN: AuxToolbarLabels = Object.freeze({
  toolbar: 'Viewer tools',
  pageOf: '{page} / {pages}',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  zoomLevel: 'Zoom {percent}%',
  zoomPreset: 'Zoom preset',
  presetCustom: 'Custom',
  presetFitWidth: 'Fit width',
  presetFitPage: 'Fit page',
  presetActual: 'Actual size',
  viewMode: 'Page layout',
  viewSingle: 'Single page view',
  viewSpread: 'Two-page view',
  tool: 'Pointer tool',
  toolSelect: 'Text selection tool',
  toolHand: 'Hand tool (drag to pan)',
});

export const AUX_TOOLBAR_LABELS_ZH: AuxToolbarLabels = Object.freeze({
  toolbar: '查看工具',
  pageOf: '{page} / {pages}',
  zoomIn: '放大',
  zoomOut: '缩小',
  zoomLevel: '缩放 {percent}%',
  zoomPreset: '缩放比例',
  presetCustom: '自定义',
  presetFitWidth: '适合宽度',
  presetFitPage: '适合页面',
  presetActual: '实际大小',
  viewMode: '页面视图',
  viewSingle: '单页视图',
  viewSpread: '双页视图',
  tool: '指针工具',
  toolSelect: '文本选择工具',
  toolHand: '抓手工具（拖动平移）',
});

/** Pick the built-in label set for a host language (`zh*` → Chinese). */
export function auxToolbarLabels(language?: string): AuxToolbarLabels {
  return {
    ...(/^zh/i.test(language ?? '') ? AUX_TOOLBAR_LABELS_ZH : AUX_TOOLBAR_LABELS_EN),
  };
}

/** Fill `{name}` placeholders in a label template. */
export function formatAuxLabel(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : match,
  );
}

/** Format a zoom factor as a percentage: `1` -> `100`, `1.051` -> `105.1`. */
export function formatAuxPercent(zoom: number): string {
  const percent = Math.round(zoom * 1000) / 10;
  return Number.isInteger(percent) ? String(percent) : percent.toFixed(1);
}

/** Snapshot rendered by the toolbar; adapters produce it on every `refresh()`. */
export type AuxToolbarState = {
  page: number;
  pages: number;
  zoom: number;
  preset: AuxZoomPreset | null;
  spread: boolean;
  tool: AuxToolbarTool;
  /** `false` while no document is loaded: every control is disabled. */
  enabled: boolean;
  minZoom?: number;
  maxZoom?: number;
};

/** Element references owned by the toolbar DOM factory. */
export type AuxToolbarControls = {
  container: HTMLElement;
  pageIndicator: HTMLSpanElement;
  zoomOutButton: HTMLButtonElement;
  zoomValue: HTMLSpanElement;
  zoomInButton: HTMLButtonElement;
  presetSelect: HTMLSelectElement;
  presetCustomOption: HTMLOptionElement;
  viewToggleButton: HTMLButtonElement;
  toolGroup: HTMLDivElement;
  selectToolButton: HTMLButtonElement;
  handToolButton: HTMLButtonElement;
};

function createElement<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  parent?: HTMLElement,
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.className = className;
  if (parent) {
    parent.appendChild(element);
  }
  return element;
}

function createIconButton(
  className: string,
  icon: 'text' | 'hand' | 'spread',
  parent: HTMLElement,
): HTMLButtonElement {
  const button = createElement('button', className, parent);
  button.type = 'button';
  button.setAttribute('aria-pressed', 'false');
  button.appendChild(createAuxIcon(icon));
  return button;
}

/**
 * Create the toolbar controls inside `container` (which already carries the
 * `mdre-pdf-hud` or `mdre-pdf-toolbar` class and `role="toolbar"`).
 */
export function createToolbarControls(
  container: HTMLElement,
  labels: AuxToolbarLabels,
): AuxToolbarControls {
  const pageIndicator = createElement('span', 'mdre-pdf-page-indicator', container);
  pageIndicator.setAttribute('aria-live', 'polite');

  const zoomOutButton = createElement('button', 'mdre-pdf-zoom-button', container);
  zoomOutButton.type = 'button';
  // U+2212 MINUS SIGN, matching the desktop viewer.
  zoomOutButton.textContent = '\u2212';
  zoomOutButton.setAttribute('aria-label', labels.zoomOut);
  zoomOutButton.title = labels.zoomOut;

  const zoomValue = createElement('span', 'mdre-pdf-zoom-value', container);

  const zoomInButton = createElement('button', 'mdre-pdf-zoom-button', container);
  zoomInButton.type = 'button';
  zoomInButton.textContent = '+';
  zoomInButton.setAttribute('aria-label', labels.zoomIn);
  zoomInButton.title = labels.zoomIn;

  const presetSelect = createElement('select', 'mdre-pdf-select', container);
  presetSelect.setAttribute('aria-label', labels.zoomPreset);
  presetSelect.title = labels.zoomPreset;
  const presetCustomOption = document.createElement('option');
  presetCustomOption.value = 'custom';
  presetCustomOption.textContent = labels.presetCustom;
  presetSelect.appendChild(presetCustomOption);
  for (const [value, label] of [
    ['fit-width', labels.presetFitWidth],
    ['fit-page', labels.presetFitPage],
    ['actual', labels.presetActual],
  ] as ReadonlyArray<readonly [string, string]>) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    presetSelect.appendChild(option);
  }
  for (const percent of AUX_ZOOM_PERCENT_PRESETS) {
    const option = document.createElement('option');
    option.value = String(percent);
    option.textContent = `${percent}%`;
    presetSelect.appendChild(option);
  }

  createElement('span', 'mdre-pdf-tool-separator', container);
  const viewToggleButton = createIconButton('mdre-pdf-view-toggle', 'spread', container);
  createElement('span', 'mdre-pdf-tool-separator', container);

  const toolGroup = createElement('div', 'mdre-pdf-tool-group', container);
  toolGroup.setAttribute('role', 'group');
  toolGroup.setAttribute('aria-label', labels.tool);
  const selectToolButton = createIconButton('mdre-pdf-tool-button', 'text', toolGroup);
  const handToolButton = createIconButton('mdre-pdf-tool-button', 'hand', toolGroup);

  return {
    container,
    pageIndicator,
    zoomOutButton,
    zoomValue,
    zoomInButton,
    presetSelect,
    presetCustomOption,
    viewToggleButton,
    toolGroup,
    selectToolButton,
    handToolButton,
  };
}

/** Refresh the localized labels / titles of an existing toolbar DOM. */
export function applyToolbarLabels(
  controls: AuxToolbarControls,
  labels: AuxToolbarLabels,
): void {
  controls.container.setAttribute('aria-label', labels.toolbar);
  controls.toolGroup.setAttribute('aria-label', labels.tool);
  controls.zoomOutButton.setAttribute('aria-label', labels.zoomOut);
  controls.zoomOutButton.title = labels.zoomOut;
  controls.zoomInButton.setAttribute('aria-label', labels.zoomIn);
  controls.zoomInButton.title = labels.zoomIn;
  controls.zoomValue.setAttribute('aria-label', labels.zoomLevel.replace('{percent}', ''));
  controls.presetSelect.setAttribute('aria-label', labels.zoomPreset);
  controls.presetSelect.title = labels.zoomPreset;
  controls.presetCustomOption.textContent = labels.presetCustom;
  for (const option of controls.presetSelect.options) {
    if (option.value === 'fit-width') {
      option.textContent = labels.presetFitWidth;
    } else if (option.value === 'fit-page') {
      option.textContent = labels.presetFitPage;
    } else if (option.value === 'actual') {
      option.textContent = labels.presetActual;
    }
  }
}

/**
 * Render one toolbar state. `state.enabled = false` disables the controls
 * while the document is still loading (or failed to load).
 */
export function renderToolbarControls(
  controls: AuxToolbarControls,
  labels: AuxToolbarLabels,
  state: AuxToolbarState,
): void {
  const enabled = state.enabled && state.pages > 0;
  const page = state.pages > 0 ? Math.min(Math.max(1, state.page), state.pages) : 1;
  controls.pageIndicator.textContent = formatAuxLabel(labels.pageOf, {
    page,
    pages: state.pages,
  });

  const percent = formatAuxPercent(state.zoom);
  controls.zoomValue.textContent = `${percent}%`;
  controls.zoomValue.setAttribute('aria-label', formatAuxLabel(labels.zoomLevel, { percent }));
  controls.zoomValue.title = formatAuxLabel(labels.zoomLevel, { percent });

  const minZoom = state.minZoom ?? 0.1;
  const maxZoom = state.maxZoom ?? 4;
  controls.zoomOutButton.disabled = !enabled || state.zoom <= minZoom + 1e-9;
  controls.zoomInButton.disabled = !enabled || state.zoom >= maxZoom - 1e-9;
  controls.presetSelect.disabled = !enabled;
  controls.presetSelect.value = state.preset === null ? 'custom' : String(state.preset);

  const spread = state.spread;
  controls.viewToggleButton.classList.toggle('is-active', spread);
  controls.viewToggleButton.setAttribute('aria-pressed', spread ? 'true' : 'false');
  controls.viewToggleButton.setAttribute('aria-label', labels.viewMode);
  controls.viewToggleButton.title = spread ? labels.viewSingle : labels.viewSpread;
  controls.viewToggleButton.disabled = !enabled;

  const select = state.tool === 'select';
  controls.selectToolButton.classList.toggle('is-active', select);
  controls.selectToolButton.setAttribute('aria-pressed', select ? 'true' : 'false');
  controls.selectToolButton.setAttribute('aria-label', labels.toolSelect);
  controls.selectToolButton.title = labels.toolSelect;
  controls.selectToolButton.disabled = !enabled;

  const hand = state.tool === 'hand';
  controls.handToolButton.classList.toggle('is-active', hand);
  controls.handToolButton.setAttribute('aria-pressed', hand ? 'true' : 'false');
  controls.handToolButton.setAttribute('aria-label', labels.toolHand);
  controls.handToolButton.title = labels.toolHand;
  controls.handToolButton.disabled = !enabled;
}

/** Adapter implemented by the Word reader (and by PDF toolbar wrappers). */
export type AuxToolbarAdapter = {
  snapshot(): AuxToolbarState;
  zoomIn(): void;
  zoomOut(): void;
  setZoomPreset(preset: AuxZoomPreset): void;
  toggleSpread(): void;
  setTool(tool: AuxToolbarTool): void;
};

/** Structural interface of the PDF viewer methods the adapter needs. */
export type PdfToolbarTarget = {
  getPage(): number;
  getPages(): number;
  getZoom(): number;
  getActivePreset(): AuxZoomPreset | null;
  getViewMode(): 'single' | 'spread';
  getTool(): AuxToolbarTool;
  zoomIn(): void;
  zoomOut(): void;
  setZoomPreset(preset: AuxZoomPreset): void;
  setViewMode(mode: 'single' | 'spread'): void;
  setTool(tool: AuxToolbarTool): void;
  getMinZoom?(): number;
  getMaxZoom?(): number;
};

/**
 * Wrap a `PdfViewer`-like object so it can drive an `AuxToolbar` mounted in a
 * host page (alternative to passing `{ toolbarHost }` to the viewer).
 */
export function createPdfToolbarAdapter(target: PdfToolbarTarget): AuxToolbarAdapter {
  return {
    snapshot: () => ({
      page: target.getPage(),
      pages: target.getPages(),
      zoom: target.getZoom(),
      preset: target.getActivePreset(),
      spread: target.getViewMode() === 'spread',
      tool: target.getTool(),
      enabled: target.getPages() > 0,
      minZoom: target.getMinZoom?.() ?? 0.1,
      maxZoom: target.getMaxZoom?.() ?? 4,
    }),
    zoomIn: () => target.zoomIn(),
    zoomOut: () => target.zoomOut(),
    setZoomPreset: (preset) => target.setZoomPreset(preset),
    toggleSpread: () => target.setViewMode(target.getViewMode() === 'spread' ? 'single' : 'spread'),
    setTool: (tool) => target.setTool(tool),
  };
}

/**
 * Mount a standalone toolbar (used by the Word paginated reader) into `host`.
 * The toolbar owns its DOM subtree inside the host element.
 */
export class AuxToolbar {
  private readonly adapter: AuxToolbarAdapter;
  private labels: AuxToolbarLabels;
  private readonly controls: AuxToolbarControls;
  private readonly listeners: Array<() => void> = [];
  private destroyed = false;

  constructor(host: HTMLElement, adapter: AuxToolbarAdapter, labels: AuxToolbarLabels) {
    this.adapter = adapter;
    this.labels = { ...labels };
    const container = createElement('div', 'mdre-pdf-toolbar', host);
    container.setAttribute('role', 'toolbar');
    this.controls = createToolbarControls(container, this.labels);
    applyToolbarLabels(this.controls, this.labels);
    this.bind();
    this.refresh();
  }

  /** Re-read the adapter snapshot and update every control. */
  refresh(): void {
    if (this.destroyed) {
      return;
    }
    renderToolbarControls(this.controls, this.labels, this.adapter.snapshot());
  }

  /** Replace the localized label set (host language change). */
  setLabels(labels: AuxToolbarLabels): void {
    this.labels = { ...labels };
    applyToolbarLabels(this.controls, this.labels);
    this.refresh();
  }

  destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    for (const off of this.listeners) {
      off();
    }
    this.listeners.length = 0;
    this.controls.container.remove();
  }

  private bind(): void {
    const on = <K extends keyof HTMLElementEventMap>(
      element: HTMLElement,
      type: K,
      handler: (event: HTMLElementEventMap[K]) => void,
    ): void => {
      element.addEventListener(type, handler);
      this.listeners.push(() => element.removeEventListener(type, handler));
    };
    on(this.controls.zoomOutButton, 'click', () => this.adapter.zoomOut());
    on(this.controls.zoomInButton, 'click', () => this.adapter.zoomIn());
    on(this.controls.presetSelect, 'change', () => {
      const value = this.controls.presetSelect.value;
      if (value === 'fit-width' || value === 'fit-page' || value === 'actual') {
        this.adapter.setZoomPreset(value);
        return;
      }
      const percent = Number(value);
      if (value !== 'custom' && Number.isFinite(percent) && value !== '') {
        this.adapter.setZoomPreset(percent);
      }
    });
    on(this.controls.viewToggleButton, 'click', () => this.adapter.toggleSpread());
    on(this.controls.selectToolButton, 'click', () => this.adapter.setTool('select'));
    on(this.controls.handToolButton, 'click', () => this.adapter.setTool('hand'));
  }
}
