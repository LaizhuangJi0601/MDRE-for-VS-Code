// v0.3.3 需求 8：外部程序修改已打开文档时的宿主侧同步器。
// 目标：插件外部修改已打开文件后，编辑器立即以磁盘内容为准同步并保存，并强制 webview 重渲染。
// 设计要点（实现方案 7.1）：按 URI 防抖 350ms + 串行队列；编码感知解码（与当前文本公共前缀最长）；
// 可疑内容重试 2 次；全量 WorkspaceEdit 替换 + document.save()；applying 标志防环；删除文件只提示。
import * as vscode from 'vscode';

export type ExternalRecordKind = 'document' | 'table';
export type ExternalTextRecord = { document: vscode.TextDocument; kind: ExternalRecordKind };

export type ExternalTextSyncOptions = {
  /** 当前由本同步器负责的已打开文档（编辑器面板记录）。 */
  getRecords: () => Iterable<ExternalTextRecord>;
  /** 主编辑器 webview 更新回调；external=true 表示磁盘内容为权威版本。 */
  postDocument?: (document: vscode.TextDocument, external: boolean) => void | Promise<void>;
  /** 表格编辑器 webview 更新回调；external=true 表示磁盘内容为权威版本。 */
  postTableDocument?: (document: vscode.TextDocument, external: boolean) => void | Promise<void>;
  log?: (message: string, reason?: unknown) => void;
  /** 删除文件等只提示不改文档的场合。 */
  notify?: (message: string) => void;
  language?: () => string;
  /** 宿主自己提交 WorkspaceEdit 前/后调用，用于屏蔽中间态广播与防环。 */
  beforeApply?: (document: vscode.TextDocument) => void;
  afterApply?: (document: vscode.TextDocument) => void;
};

const DEBOUNCE_MS = 350;
const RETRY_DELAY_MS = 200;
const RETRY_LIMIT = 2;

export type ExternalTextSync = {
  /** 文件内容变化：防抖后读盘同步（返回的 Promise 在该次同步处理完成后 resolve）。 */
  externalChanged(uri: vscode.Uri): Promise<void>;
  /** 文件被外部删除：只提示，不改文档。 */
  externalDeleted(uri: vscode.Uri): void;
  /** 已排队的事件全部处理完（测试/退出时使用）。 */
  idle(): Promise<void>;
  dispose(): void;
};

const delay = (milliseconds: number) => new Promise<void>(resolve => setTimeout(resolve, milliseconds));

/** 两个文本的公共前缀字符数（按 UTF-16 码元比较，足以判断“是否几乎完全不同”）。 */
export function commonPrefixLength(left: string, right: string): number {
  const limit = Math.min(left.length, right.length);
  let index = 0;
  while (index < limit && left.charCodeAt(index) === right.charCodeAt(index)) index++;
  return index;
}

function utf8Bom(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
}

/**
 * 用多个候选编码解码同一份字节，选择与当前文档文本公共前缀最长的结果。
 * 这样 VS Code 已正确解码的文件（UTF-8 / GB18030 / UTF-16LE）不会被误判成另一种编码。
 */
export async function decodeTextLikeDocument(bytes: Uint8Array, currentText: string): Promise<{ text: string; encoding: string }> {
  const candidates: { encoding: string; view: Uint8Array }[] = [];
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) candidates.push({ encoding: 'utf-16le', view: bytes });
  else if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) candidates.push({ encoding: 'utf-16be', view: bytes });
  else if (utf8Bom(bytes)) candidates.push({ encoding: 'utf-8', view: bytes });
  // 非 BOM 时依次尝试 UTF-8、GB18030、UTF-16LE；fatal 模式下解码失败会抛出，进入下一个候选。
  if (!candidates.length) {
    candidates.push({ encoding: 'utf-8', view: bytes });
    candidates.push({ encoding: 'gb18030', view: bytes });
    candidates.push({ encoding: 'utf-16le', view: bytes });
  } else if (candidates[0].encoding === 'utf-8') {
    candidates.push({ encoding: 'gb18030', view: bytes.subarray(3) });
  }
  const decoded: { text: string; encoding: string; prefix: number }[] = [];
  for (const candidate of candidates) {
    try {
      const text = new TextDecoder(candidate.encoding, { fatal: true }).decode(candidate.view);
      decoded.push({ text, encoding: candidate.encoding, prefix: commonPrefixLength(text, currentText) });
    } catch { /* 该编码无法无损解码：尝试下一个 */ }
  }
  if (!decoded.length) throw new Error('无法按 UTF-8 / GB18030 / UTF-16 解码文件内容。');
  // 稳定排序：公共前缀相同（含都为 0）时保留候选顺序（BOM/UTF-8 优先）。
  decoded.sort((left, right) => right.prefix - left.prefix);
  return { text: decoded[0].text, encoding: decoded[0].encoding };
}

/** 读盘并按与当前文档的公共前缀选择最可能的编码。 */
export async function readTextLikeDocument(uri: vscode.Uri, currentText: string): Promise<string> {
  const bytes = await vscode.workspace.fs.readFile(uri);
  return (await decodeTextLikeDocument(bytes, currentText)).text;
}

/** 可疑内容：解码出现替换字符，或与当前文本毫无公共前缀且长度骤减（外部程序写到一半）。 */
export function suspiciousExternalText(text: string, currentText: string): boolean {
  if (currentText.length > 0 && text.indexOf('\uFFFD') >= 0 && currentText.indexOf('\uFFFD') < 0) return true;
  if (currentText.length > 0 && text.length < currentText.length / 2) {
    return commonPrefixLength(text, currentText) === 0;
  }
  return false;
}

/**
 * 外部修改同步器：MarkFlowProvider（Markdown）与 TableEditorProvider（CSV/TSV/TAB）共用。
 * 文件变化后按 URI 防抖、串行处理；磁盘内容与文档相同时只补发最新状态，
 * 不同时以磁盘内容为准全量替换文档、保存，并向 webview 发送 external:true 消息。
 */
export function createExternalTextSync(options: ExternalTextSyncOptions): ExternalTextSync {
  const timers = new Map<string, { timer: ReturnType<typeof setTimeout>; uri: vscode.Uri }>();
  const queues = new Map<string, Promise<void>>();
  const waiters = new Map<string, Set<() => void>>();
  const applying = new Set<string>();
  const language = options.language ?? (() => 'zh-CN');
  const text = (chinese: string, english: string) => language() === 'en' ? english : chinese;
  const log = options.log ?? ((message: string, reason?: unknown) => console.warn(`[markflow] ${message}`, reason));

  function recordsFor(uri: vscode.Uri): ExternalTextRecord[] {
    const key = uri.toString();
    return [...options.getRecords()].filter(record => record.document.uri.toString() === key);
  }

  async function post(records: ExternalTextRecord[], external: boolean): Promise<void> {
    for (const record of records) {
      try {
        if (record.kind === 'table') await options.postTableDocument?.(record.document, external);
        else await options.postDocument?.(record.document, external);
      } catch (reason) {
        log('向查看器广播文档状态失败', reason);
      }
    }
  }

  async function readSettled(uri: vscode.Uri, currentText: string): Promise<string> {
    let lastError: unknown;
    let lastCandidate: string | null = null;
    for (let attempt = 0; attempt <= RETRY_LIMIT; attempt++) {
      try {
        const candidate = await readTextLikeDocument(uri, currentText);
        lastCandidate = candidate;
        if (!suspiciousExternalText(candidate, currentText)) return candidate;
      } catch (reason) {
        lastError = reason;
      }
      if (attempt < RETRY_LIMIT) await delay(RETRY_DELAY_MS);
    }
    // 重试后仍可疑：解码成功时按磁盘内容同步（外部内容为准，后续写入还会再触发一次刷新）；
    // 只有全部解码失败才放弃，保留当前内容避免把乱码写回文件。
    if (lastCandidate !== null) {
      log('外部内容仍疑似不完整，按最后一次解码结果同步');
      return lastCandidate;
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  async function process(uri: vscode.Uri): Promise<void> {
    const records = recordsFor(uri);
    if (!records.length) return;
    const document = records[0].document;
    const current = document.getText();
    let latest: string;
    try {
      latest = await readSettled(uri, current);
    } catch (reason) {
      log('读取外部修改失败，保留当前内容', reason);
      options.notify?.(text('外部修改的文件暂时无法读取，已保留当前内容。', 'The externally modified file cannot be read yet; the current content was kept.'));
      return;
    }
    if (latest === current) {
      // 内容未变（例如只是保存事件）：仍然补发最新状态，保证 webview 重新渲染，避免停留在旧画面。
      await post(records, false);
      return;
    }
    applying.add(uri.toString());
    options.beforeApply?.(document);
    try {
      const edit = new vscode.WorkspaceEdit();
      edit.replace(uri, new vscode.Range(document.positionAt(0), document.positionAt(current.length)), latest);
      if (!(await vscode.workspace.applyEdit(edit))) {
        log('外部修改写入文档失败');
        return;
      }
      // 外部内容为准：保存后文档不再是脏状态，避免 VS Code 提示“未保存”。
      try { await document.save(); } catch (reason) { log('外部内容已载入，但保存失败', reason); }
    } finally {
      options.afterApply?.(document);
      applying.delete(uri.toString());
    }
    await post(records, true);
  }

  function resolveWaiters(key: string): void {
    const waiting = waiters.get(key);
    if (!waiting) return;
    waiters.delete(key);
    for (const resolve of waiting) resolve();
  }

  function enqueue(uri: vscode.Uri): Promise<void> {
    const key = uri.toString();
    if (applying.has(key)) { resolveWaiters(key); return Promise.resolve(); }
    const previous = queues.get(key) ?? Promise.resolve();
    const run = previous.then(() => process(uri)).catch(reason => log('同步外部修改失败', reason));
    queues.set(key, run);
    void run.finally(() => {
      if (queues.get(key) === run) queues.delete(key);
      resolveWaiters(key);
    });
    return run;
  }

  function schedule(uri: vscode.Uri): void {
    const key = uri.toString();
    if (applying.has(key)) { resolveWaiters(key); return; }
    const existing = timers.get(key);
    if (existing) clearTimeout(existing.timer);
    timers.set(key, {
      uri,
      timer: setTimeout(() => {
        timers.delete(key);
        enqueue(uri);
      }, DEBOUNCE_MS),
    });
  }

  return {
    externalChanged(uri) {
      const key = uri.toString();
      const pending = new Promise<void>(resolve => {
        const waiting = waiters.get(key) ?? new Set<() => void>();
        waiting.add(resolve);
        waiters.set(key, waiting);
      });
      schedule(uri);
      return pending;
    },
    externalDeleted(uri) {
      const records = recordsFor(uri);
      if (!records.length) return;
      options.notify?.(text('文件已在外部删除，编辑器保留当前内容。', 'The file was deleted externally; the editor keeps its current content.'));
    },
    async idle() {
      // 立即执行尚未到期的防抖事件，并等待所有串行队列完成（测试与退出时使用）。
      for (const [key, pending] of [...timers]) {
        clearTimeout(pending.timer);
        timers.delete(key);
        enqueue(pending.uri);
      }
      await Promise.all([...queues.values()]);
    },
    dispose() {
      for (const pending of timers.values()) clearTimeout(pending.timer);
      timers.clear();
      for (const waiting of waiters.values()) for (const resolve of waiting) resolve();
      waiters.clear();
    },
  };
}
