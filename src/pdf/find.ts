/**
 * Pure helpers behind the PDF viewer full-text find feature (v0.3.3).
 *
 * The viewer extracts one text run per page with `page.getTextContent()`,
 * concatenates the `item.str` values (line breaks at `item.hasEOL`) and then
 * locates every case-insensitive match. Highlight rectangles are kept in the
 * **zoom = 1 page viewport space** (CSS pixels, origin at the page top-left)
 * so the viewer only has to multiply them by the current zoom when rendering.
 *
 * This module is intentionally DOM free: it never touches `document`, so the
 * matching / geometry code is easy to reason about (and to unit test).
 */

/** Hard cap of matches collected across the whole document. */
export const MAX_FIND_RESULTS = 2000;

/** Fraction of the font size above the baseline covered by a highlight. */
const ASCENT_RATIO = 0.8;

/** Axis aligned highlight rectangle in zoom=1 page viewport space. */
export type PdfFindRect = {
  /** Distance from the page left edge, in CSS pixels at zoom 1. */
  left: number;
  /** Distance from the page top edge, in CSS pixels at zoom 1. */
  top: number;
  width: number;
  height: number;
};

/** One text match and the rectangles highlighting it (1-based page). */
export type PdfFindMatch = {
  page: number;
  /** One rectangle per text item intersected by the match. */
  rects: PdfFindRect[];
};

/** Text item shape taken from pdf.js `getTextContent()` (subset). */
export type PdfFindTextItem = {
  str: string;
  /** Advance width of the whole item in PDF user space (zoom=1 space). */
  width: number;
  /** Text matrix `[a, b, c, d, e, f]`. */
  transform: readonly number[];
  hasEOL: boolean;
};

/** One `item.str` range inside the page text. */
type PdfFindItemRange = {
  start: number;
  end: number;
  item: PdfFindTextItem;
};

/**
 * Page text prepared for searching.
 *
 * `searchText` has the same length as `text` (line breaks are replaced by a
 * single space) and is lower-case, so regex match offsets can be mapped 1:1
 * back onto the item ranges.
 */
export type PdfFindPageContent = {
  text: string;
  searchText: string;
  ranges: readonly PdfFindItemRange[];
  /** `page.getViewport({ scale: 1 }).transform`. */
  viewportTransform: readonly number[];
};

const IDENTITY: readonly number[] = [1, 0, 0, 1, 0, 0];

/** Concatenate pdf.js text items into searchable text plus item ranges. */
export function collectFindPageContent(
  items: readonly unknown[],
  viewportTransform: readonly number[],
): PdfFindPageContent {
  let text = '';
  const ranges: PdfFindItemRange[] = [];
  for (const raw of items) {
    const item = toTextItem(raw);
    if (!item) {
      continue;
    }
    if (item.str.length > 0) {
      ranges.push({ start: text.length, end: text.length + item.str.length, item });
      text += item.str;
    }
    if (item.hasEOL) {
      text += '\n';
    }
  }
  return {
    text,
    searchText: text.replace(/[\n\r\t]/g, ' ').toLowerCase(),
    ranges,
    viewportTransform:
      viewportTransform.length === 6 ? [...viewportTransform] : [...IDENTITY],
  };
}

/**
 * Build the case-insensitive global pattern for a query.
 *
 * Whitespace in the query matches any whitespace run in the page text, so a
 * phrase split across two pdf.js text items (or lines) is still found. Returns
 * `null` for an empty / whitespace-only query.
 */
export function buildFindPattern(query: string): RegExp | null {
  const normalized = query.trim();
  if (!normalized) {
    return null;
  }
  const parts = normalized
    .toLowerCase()
    .split(/\s+/)
    .filter((part) => part.length > 0)
    .map(escapeRegExp);
  if (parts.length === 0) {
    return null;
  }
  try {
    return new RegExp(parts.join('\\s+'), 'gi');
  } catch {
    return null;
  }
}

/**
 * Collect the matches of `page` in `content`, stopping after `limit` results.
 * The returned page number is the caller supplied 1-based value.
 */
export function findPageMatches(
  content: PdfFindPageContent,
  page: number,
  pattern: RegExp,
  limit: number,
): PdfFindMatch[] {
  const matches: PdfFindMatch[] = [];
  if (limit <= 0 || content.searchText.length === 0) {
    return matches;
  }
  pattern.lastIndex = 0;
  const haystack = content.searchText;
  let result = pattern.exec(haystack);
  while (result !== null) {
    const length = result[0].length;
    if (length === 0) {
      // Defensive: a zero-length match would spin forever.
      pattern.lastIndex += 1;
      if (pattern.lastIndex > haystack.length) {
        break;
      }
    } else {
      matches.push({
        page,
        rects: matchRects(content, result.index, result.index + length),
      });
      if (matches.length >= limit || pattern.lastIndex > haystack.length) {
        break;
      }
    }
    result = pattern.exec(haystack);
  }
  // `lastIndex` is stateful; do not leak it to the next page.
  pattern.lastIndex = 0;
  return matches;
}

function toTextItem(raw: unknown): PdfFindTextItem | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const candidate = raw as {
    str?: unknown;
    width?: unknown;
    transform?: unknown;
    hasEOL?: unknown;
  };
  if (typeof candidate.str !== 'string') {
    return null;
  }
  const transform =
    Array.isArray(candidate.transform) && candidate.transform.length === 6
      ? (candidate.transform as number[])
      : null;
  if (!transform || !transform.every((value) => Number.isFinite(value))) {
    return null;
  }
  return {
    str: candidate.str,
    width:
      typeof candidate.width === 'number' && Number.isFinite(candidate.width)
        ? Math.abs(candidate.width)
        : 0,
    transform,
    hasEOL: candidate.hasEOL === true,
  };
}

/** Rectangles for the text range `[start, end)` of the page text. */
function matchRects(
  content: PdfFindPageContent,
  start: number,
  end: number,
): PdfFindRect[] {
  const rects: PdfFindRect[] = [];
  for (const range of content.ranges) {
    if (range.end <= start) {
      continue;
    }
    if (range.start >= end) {
      break;
    }
    const localStart = Math.max(start, range.start) - range.start;
    const localEnd = Math.min(end, range.end) - range.start;
    if (localEnd <= localStart) {
      continue;
    }
    const rect = itemRect(range.item, localStart, localEnd, content.viewportTransform);
    if (rect) {
      rects.push(rect);
    }
  }
  return rects;
}

/**
 * Highlight rectangle of `item.str[localStart, localEnd)` at zoom 1.
 *
 * pdf.js positions a text item at the transformation of its baseline start;
 * `item.width` is the advance width of the whole string in the same user
 * space. Character offsets are mapped proportionally onto that advance, and
 * the rectangle covers the ascent above / descent below the baseline.
 */
function itemRect(
  item: PdfFindTextItem,
  localStart: number,
  localEnd: number,
  viewportTransform: readonly number[],
): PdfFindRect | null {
  const length = item.str.length;
  if (length <= 0 || localEnd <= localStart) {
    return null;
  }
  const tx = combineTransforms(viewportTransform, item.transform);
  const fontHeight = Math.hypot(tx[2], tx[3]);
  if (!(fontHeight > 0.001)) {
    return null;
  }
  const advanceLength = Math.hypot(tx[0], tx[1]);
  const dirX = advanceLength > 1e-6 ? tx[0] / advanceLength : 1;
  const dirY = advanceLength > 1e-6 ? tx[1] / advanceLength : 0;
  // Perpendicular "up" direction of the text line in viewport space.
  const upX = dirY;
  const upY = -dirX;
  const ascent = fontHeight * ASCENT_RATIO;
  const descent = fontHeight - ascent;
  const startAdvance = item.width * (localStart / length);
  const advance = item.width * ((localEnd - localStart) / length);
  const originX = tx[4] + dirX * startAdvance;
  const originY = tx[5] + dirY * startAdvance;
  const endX = originX + dirX * advance;
  const endY = originY + dirY * advance;
  const corners = [
    { x: originX + upX * ascent, y: originY + upY * ascent },
    { x: endX + upX * ascent, y: endY + upY * ascent },
    { x: originX - upX * descent, y: originY - upY * descent },
    { x: endX - upX * descent, y: endY - upY * descent },
  ];
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const point of corners) {
    if (point.x < left) left = point.x;
    if (point.x > right) right = point.x;
    if (point.y < top) top = point.y;
    if (point.y > bottom) bottom = point.y;
  }
  if (!(right > left) || !(bottom > top)) {
    return null;
  }
  return {
    left,
    top,
    width: right - left,
    height: bottom - top,
  };
}

/** Compose two 2D affine matrices in pdf.js `[a, b, c, d, e, f]` order. */
function combineTransforms(m: readonly number[], n: readonly number[]): number[] {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
