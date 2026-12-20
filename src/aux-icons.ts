/**
 * v0.3.3：辅助查看器（PDF / Word / PPT 预览）的内联 SVG 图标。
 *
 * 图标以 DOM 元素形式返回（`createElementNS`），因此不依赖 innerHTML / CSP
 * 的 `unsafe-inline`，也不会与 VS Code webview 的严格 CSP 冲突。所有图标都使用
 * `currentColor`，跟随宿主主题（`--vscode-foreground`）。
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

export type AuxIconName =
  /** 文本选择工具（光标 + 文本行）。 */
  | 'text'
  /** 抓手工具（拖动平移）。 */
  | 'hand'
  /** 双页 / 跨页视图。 */
  | 'spread'
  /** 单页视图 / 左侧缩略图栏。 */
  | 'single'
  /** 设置（齿轮）。 */
  | 'settings'
  /** 左侧缩略图开关。 */
  | 'thumbnails'
  /** 查找（放大镜）。 */
  | 'find'
  /** 上一个命中 / 向上。 */
  | 'chevron-up'
  /** 下一个命中 / 向下。 */
  | 'chevron-down'
  /** 关闭。 */
  | 'close';

/** Path data grouped by icon; each entry is `[d, filled]`. */
const PATHS: Record<AuxIconName, ReadonlyArray<readonly [string, boolean]>> = {
  text: [['M8 4h8M12 4v16M8 20h8M14.5 11h-5M12 8.5v5', false]],
  hand: [
    [
      'M10 11.5V3.5a1.5 1.5 0 0 1 3 0V10h.5V2.5a1.5 1.5 0 0 1 3 0V10h.5V4.5a1.5 1.5 0 0 1 3 0V10h.5V7a1.5 1.5 0 0 1 3 0v9.5A5.5 5.5 0 0 1 18 22h-3.2a5 5 0 0 1-3.6-1.5l-4.6-4.6a1.6 1.6 0 0 1 2.3-2.3L10 14.5V11.5z',
      true,
    ],
  ],
  single: [['M5 3.5h14v17H5zM9 3.5v17', false]],
  spread: [['M3 3.5h8v17H3zM13 3.5h8v17h-8z', false]],
  thumbnails: [['M3 4.5h18v15H3zM9 4.5v15M12.5 8.5h5M12.5 12h5M12.5 15.5h5', false]],
  find: [['M10.5 3.5a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM15.6 15.6 21 21', false]],
  'chevron-up': [['M6 14.5 12 8.5l6 6', false]],
  'chevron-down': [['M6 9.5 12 15.5l6-6', false]],
  close: [['M6 6l12 12M18 6 6 18', false]],
  settings: [
    [
      'M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58a.49.49 0 0 0 .12-.61l-1.92-3.32a.488.488 0 0 0-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54a.484.484 0 0 0-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58a.49.49 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z',
      true,
    ],
  ],
};

/**
 * Build one inline SVG icon. The caller owns the element and can size it
 * through CSS (`width` / `height` attributes are set to 16px).
 */
export function createAuxIcon(name: AuxIconName): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const filled = PATHS[name].some(([, isFilled]) => isFilled);
  if (filled) {
    svg.setAttribute('fill', 'currentColor');
  } else {
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.6');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
  }
  for (const [data, isFilled] of PATHS[name]) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', data);
    if (isFilled) {
      path.setAttribute('fill', 'currentColor');
      path.setAttribute('stroke', 'none');
    }
    svg.appendChild(path);
  }
  return svg;
}
