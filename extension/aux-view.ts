// v0.3.0：VS Code 插件内的 PDF / Word 只读查看面板。
// v0.3.1：同一面板扩展为图片 / XLSX / Notebook / 音视频只读查看，复用 dist/webview/viewer.html
// 与 src/viewer-app.ts（与桌面共用 image / spreadsheet / notebook / PDF / Word 模块），
// 二进制文件通过宿主侧范围读取 / 整文件读取提供，避免 webview 直接持有 fs 权限。
// v0.3.3：PPT/PPTX 与旧版 Word（.doc）在宿主侧转临时 PDF 后仍以 PDF 查看器打开；
// RPC 新增 uiState/setUiState/openSettings/reload，消息新增 aux-converting/aux-error/aux-refresh，
// aux-init 带 thumbnails，并对源文件建立 watcher（外部修改防抖 300ms 后刷新）。
import * as vscode from 'vscode';
import { readFileSync } from 'node:fs';
import { open, readFile, stat } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { id } from './brand';
import { convertOfficeToPdf, cleanupConversion } from './office-convert';

export const AUX_VIEW_TYPE = id('aux');
const MAX_RANGE = 4 * 1024 * 1024;
const MAX_WHOLE_FILE = 256 * 1024 * 1024;
const THUMBNAILS_KEY = 'mdre.ui.viewer.thumbnails';
const EXTERNAL_DEBOUNCE = 300;
export type AuxKind = 'pdf' | 'docx' | 'ppt' | 'doc' | 'image' | 'sheet' | 'notebook' | 'media';
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.jpe', '.webp', '.gif', '.bmp', '.svg', '.ico']);
const SHEET_EXTENSIONS = new Set(['.xlsx', '.xlsm']);
const NOTEBOOK_EXTENSIONS = new Set(['.ipynb']);
const MEDIA_EXTENSIONS = new Set(['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac', '.mp4', '.webm', '.m4v', '.mov']);

/** Read-only viewer kind for a path, or null when the file is not handled here. */
export function auxKindFor(filePath: string): AuxKind | null {
  const extension = path.extname(filePath).toLowerCase();
  if (extension === '.pdf') return 'pdf';
  if (extension === '.docx') return 'docx';
  // 旧版 Word 与 PowerPoint 无法直接渲染：宿主转换为临时 PDF 后用 PDF 查看器打开。
  if (extension === '.doc') return 'doc';
  if (extension === '.ppt' || extension === '.pptx') return 'ppt';
  if (IMAGE_EXTENSIONS.has(extension)) return 'image';
  if (SHEET_EXTENSIONS.has(extension)) return 'sheet';
  if (NOTEBOOK_EXTENSIONS.has(extension)) return 'notebook';
  if (MEDIA_EXTENSIONS.has(extension)) return 'media';
  return null;
}
type AuxDocument = vscode.CustomDocument & { readonly uri: vscode.Uri };

export function createAuxProvider(context: vscode.ExtensionContext, language: () => string): vscode.CustomReadonlyEditorProvider<AuxDocument> {
  return {
    openCustomDocument(uri) { return { uri, dispose() { /* 无资源需要释放 */ } }; },
    resolveCustomEditor(document, panel) { resolve(context, document, panel, language); },
  };
}

export function registerAuxView(context: vscode.ExtensionContext, language: () => string) {
  const provider = createAuxProvider(context, language);
  context.subscriptions.push(vscode.window.registerCustomEditorProvider(AUX_VIEW_TYPE, provider, {
    webviewOptions: { retainContextWhenHidden: true }, supportsMultipleEditorsPerDocument: false,
  }));
  return provider;
}

function cspFor(source: string, nonce: string) {
  return `default-src 'none'; img-src ${source} data: blob:; media-src ${source} blob: data:; style-src ${source} 'unsafe-inline'; script-src 'nonce-${nonce}' ${source}; font-src ${source} data:; connect-src ${source}; worker-src ${source} blob:;`;
}

/** 缩略图侧栏开关（globalState 键 mdre.ui.viewer.thumbnails，缺省打开）。 */
function thumbnailsFromHost(context: vscode.ExtensionContext): boolean {
  try {
    const value = context.globalState?.get<boolean>(THUMBNAILS_KEY);
    return typeof value === 'boolean' ? value : true;
  } catch { return true; }
}

function resolve(context: vscode.ExtensionContext, document: AuxDocument, panel: vscode.WebviewPanel, language: () => string) {
  const localized = (chinese: string, english: string) => language() === 'en' ? english : chinese;
  const root = vscode.Uri.joinPath(context.extensionUri, 'dist', 'webview');
  const folder = vscode.Uri.joinPath(document.uri, '..');
  panel.webview.options = { enableScripts: true, localResourceRoots: [context.extensionUri, folder] };
  let html = readFileSync(vscode.Uri.joinPath(root, 'viewer.html').fsPath, 'utf8');
  const nonce = randomBytes(16).toString('hex');
  html = html.replace(/(src|href)="(\.\/[^"]+)"/g, (_match, attribute, value) => `${attribute}="${panel.webview.asWebviewUri(vscode.Uri.joinPath(root, value.slice(2)))}"`);
  html = html.replace(/<script /g, `<script nonce="${nonce}" `);
  html = html.replace('<head>', `<head><meta http-equiv="Content-Security-Policy" content="${cspFor(panel.webview.cspSource, nonce)}">`);
  panel.webview.html = html;

  const sourcePath = document.uri.fsPath;
  const kind = auxKindFor(sourcePath) ?? 'docx';
  const convertingKind = kind === 'ppt' || kind === 'doc';
  panel.title = path.basename(sourcePath);

  let disposed = false;
  let targetPath = sourcePath;
  let converted = false;
  let conversionDirectory: string | undefined;
  let conversionError: string | null = null;
  let targetPromise: Promise<void> | null = null;
  let conversionChain: Promise<void> = Promise.resolve();
  let refreshing = false;

  const post = (message: Record<string, unknown>) => { if (!disposed) void panel.webview.postMessage(message); };

  // 转换类（PPT / 旧版 Word）只在 webview 请求 init/reload 后按需转换，避免面板未显示就启动 Office。
  // 多次 reload / 外部修改共用一个串行链，避免并发启动多个 Office 实例、互相覆盖目标路径。
  async function prepareTarget(): Promise<void> {
    if (!convertingKind) { targetPath = sourcePath; converted = false; return; }
    const run = conversionChain.then(convertOnce);
    conversionChain = run.catch(() => {});
    return run;
  }

  async function convertOnce(): Promise<void> {
    post({ type: 'aux-converting', text: localized('正在转换为 PDF 预览…', 'Converting to PDF for preview…') });
    try {
      if (conversionDirectory) { await cleanupConversion(conversionDirectory); conversionDirectory = undefined; }
      const result = await convertOfficeToPdf(context, sourcePath, kind === 'ppt' ? 'ppt' : 'word', language);
      if (disposed) { await cleanupConversion(result.directory); return; }
      targetPath = result.pdfPath;
      conversionDirectory = result.directory;
      converted = true;
      conversionError = null;
    } catch (reason) {
      conversionError = reason instanceof Error ? reason.message : String(reason);
      post({ type: 'aux-error', message: conversionError });
    }
  }

  function ensureTarget(force = false): Promise<void> {
    if (force) { targetPromise = null; conversionError = null; }
    targetPromise ??= prepareTarget();
    return targetPromise;
  }

  async function sendInit(): Promise<void> {
    const message: Record<string, unknown> = {
      type: 'aux-init',
      // PPT/旧版 Word 转换成功后仍以 PDF 类型发出，sourcePath 保留原路径，title 用原文件名。
      kind: converted ? 'pdf' : kind,
      path: targetPath,
      title: path.basename(sourcePath),
      language: language(),
      sourcePath,
      thumbnails: thumbnailsFromHost(context),
    };
    if (converted) message.pdf = { converted: true };
    if (!disposed) await panel.webview.postMessage(message);
  }

  async function load(reload = false): Promise<void> {
    await ensureTarget(reload);
    if (disposed || conversionError) return;
    await sendInit();
  }

  async function requireTarget(): Promise<void> {
    await ensureTarget();
    if (conversionError) throw new Error(conversionError);
  }

  async function readWhole(): Promise<Buffer> {
    await requireTarget();
    const info = await stat(targetPath);
    if (info.size > MAX_WHOLE_FILE) {
      throw new Error(localized('文件超过 256 MB，暂时无法在编辑器内查看。', 'The file is larger than 256 MB and cannot be opened in the editor.'));
    }
    return readFile(targetPath);
  }

  const listener = panel.webview.onDidReceiveMessage(async message => {
    if (message?.type !== 'aux-rpc' || !Number.isInteger(message.id)) return;
    const reply = (value: Record<string, unknown>) => { if (!disposed) void panel.webview.postMessage({ type: 'aux-result', id: message.id, ...value }); };
    try {
      const command = String(message.command ?? '');
      if (command === 'init') { await load(false); reply({ value: null }); return; }
      if (command === 'reload') { await load(true); reply({ value: null }); return; }
      if (command === 'length') { await requireTarget(); reply({ value: (await stat(targetPath)).size }); return; }
      if (command === 'readAll') { reply({ base64: (await readWhole()).toString('base64') }); return; }
      if (command === 'readRange') {
        await requireTarget();
        const start = Math.max(0, Number(message.args?.start ?? 0));
        const end = Math.max(start, Number(message.args?.end ?? start));
        const length = Math.min(MAX_RANGE, end - start);
        if (!length) { reply({ base64: '' }); return; }
        const handle = await open(targetPath, 'r');
        try {
          const buffer = Buffer.alloc(length);
          const { bytesRead } = await handle.read(buffer, 0, length, start);
          reply({ base64: buffer.subarray(0, bytesRead).toString('base64') });
        } finally { await handle.close(); }
        return;
      }
      // uiState/setUiState：查看器界面状态（缩略图开关等）存到扩展 globalState 的 mdre.ui.* 命名空间。
      if (command === 'uiState') {
        const key = message.args?.key;
        if (typeof key !== 'string' || !key.length || key.length > 200) throw new Error(localized('界面状态键无效。', 'Invalid UI state key.'));
        let value: unknown = null;
        try { value = context.globalState?.get(`mdre.ui.${key}`, null) ?? null; } catch { value = null; }
        reply({ value });
        return;
      }
      if (command === 'setUiState') {
        const key = message.args?.key;
        if (typeof key !== 'string' || !key.length || key.length > 200) throw new Error(localized('界面状态键无效。', 'Invalid UI state key.'));
        const value = message.args?.value ?? null;
        if (JSON.stringify(value).length > 4096) throw new Error(localized('界面状态过大。', 'UI state is too large.'));
        await context.globalState.update(`mdre.ui.${key}`, value === null ? undefined : value);
        reply({ value: null });
        return;
      }
      if (command === 'openSettings' || command === 'open_settings') {
        await vscode.commands.executeCommand(id('openSettings'));
        reply({ value: null });
        return;
      }
      throw new Error(localized('未知的查看请求。', 'Unknown viewer request.'));
    } catch (reason) {
      reply({ error: reason instanceof Error ? reason.message : String(reason) });
    }
  });

  // 源文件外部变化：防抖 300ms；转换类先重新转换再发 aux-init，其余类型发 aux-refresh。
  let watcher: vscode.FileSystemWatcher | undefined;
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  const scheduleRefresh = () => {
    if (disposed) return;
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      refreshTimer = undefined;
      if (disposed || refreshing) return;
      refreshing = true;
      void (async () => {
        try {
          if (convertingKind) await load(true);
          else post({ type: 'aux-refresh', reason: 'external' });
        } catch (reason) {
          if (!disposed) post({ type: 'aux-error', message: reason instanceof Error ? reason.message : String(reason) });
        } finally { refreshing = false; }
      })();
    }, EXTERNAL_DEBOUNCE);
  };
  try {
    watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(path.dirname(sourcePath)), path.basename(sourcePath)));
    watcher.onDidChange(scheduleRefresh);
    watcher.onDidCreate(scheduleRefresh);
    watcher.onDidDelete(() => { if (!disposed) post({ type: 'aux-error', message: localized('文件已在外部删除。', 'The file was deleted externally.') }); });
  } catch (reason) {
    // 例如非文件 URI 或监视器不可用：查看器仍可打开，只是不会自动刷新。
    console.warn('[markflow] 无法监视查看器源文件', reason);
  }

  panel.onDidDispose(() => {
    disposed = true;
    if (refreshTimer) clearTimeout(refreshTimer);
    watcher?.dispose();
    listener.dispose();
    if (conversionDirectory) void cleanupConversion(conversionDirectory);
  });
  void panel.webview.postMessage({ type: 'aux-boot' });
}

export async function openAuxDocument(uri: vscode.Uri) {
  await vscode.commands.executeCommand('vscode.openWith', uri, AUX_VIEW_TYPE);
}
