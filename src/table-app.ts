// v0.3.1：VS Code 插件内 CSV / TSV 可编辑表格页（mdre.table 自定义编辑器的 webview）。
// 表格渲染复用共享 CsvEditor（src/spreadsheet）；宿主提供 TextDocument 读写、保存与原生撤销/重做 RPC。
import './spreadsheet/spreadsheet.css';
import './table-app.css';
import { CsvEditor, delimiterFor, type TableLabels } from './spreadsheet';
import { icon } from './ui/icons';

type VSCodeApi = { postMessage(message: unknown): void; getState(): unknown; setState(state: unknown): void };
declare const acquireVsCodeApi: () => VSCodeApi;
const api = acquireVsCodeApi();

type HostDocument = {
  text: string;
  version: number;
  path: string | null;
  title: string;
  dirty: boolean;
  language: string;
  /** v0.3.3 需求 8：宿主检测到外部修改后补发的权威版本。 */
  external?: boolean;
};

type EditPatch = { from: number; to: number; insert: string };

const pending = new Map<number, { resolve(value: unknown): void; reject(reason: Error): void }>();
let serial = 0;
function rpc<T = unknown>(command: string, args: Record<string, unknown> = {}): Promise<T> {
  const id = ++serial;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
    api.postMessage({ type: 'table-rpc', id, command, args });
  });
}

/** 单段最小差异（公共前缀 + 公共后缀），每次编辑进入 VS Code 撤销历史。 */
function difference(before: string, after: string): EditPatch {
  let from = 0;
  const max = Math.min(before.length, after.length);
  while (from < max && before.charCodeAt(from) === after.charCodeAt(from)) from++;
  let to = before.length;
  let end = after.length;
  while (to > from && end > from && before.charCodeAt(to - 1) === after.charCodeAt(end - 1)) { to--; end--; }
  return { from, to, insert: after.slice(from, end) };
}

const ui = (language: string, zh: string, en: string): string => (language === 'en' ? en : zh);

const tableLabels = (language: string): Partial<TableLabels> => (language === 'en' ? {} : {
  sheets: '工作表', rows: '行', columns: '列', loading: '正在载入表格…', error: '无法打开此表格。', empty: '空工作表',
  addRow: '添加行', addColumn: '添加列', deleteRow: '删除行', deleteColumn: '删除列', save: '保存', moreRows: '显示更多', cell: '单元格',
});

const root = document.getElementById('app')!;
const chrome = document.createElement('div');
chrome.className = 'table-chrome';
const title = document.createElement('span');
title.className = 'table-title';
const dirtyDot = document.createElement('span');
dirtyDot.className = 'table-dirty';
dirtyDot.textContent = '●';
const saveButton = document.createElement('button');
saveButton.type = 'button';
saveButton.className = 'table-save';
// v0.3.3 需求 3：编辑区最右侧的设置入口，点击后由宿主打开设置页面板（RPC open_settings）。
const settingsButton = document.createElement('button');
settingsButton.type = 'button';
settingsButton.className = 'table-settings';
settingsButton.innerHTML = icon('settings');
settingsButton.title = '设置';
settingsButton.setAttribute('aria-label', '设置');
const status = document.createElement('div');
status.className = 'table-status';
status.hidden = true;
const host = document.createElement('div');
host.className = 'table-host';
chrome.append(title, dirtyDot, saveButton, settingsButton);
root.append(chrome, status, host);

let confirmed: HostDocument | null = null;
let desired = '';
let editor: CsvEditor | null = null;
let submitting = false;
// 外部权威版本每次到达都会递增，排队中的本地补丁据此作废，避免旧编辑覆盖外部内容。
let generation = 0;
let currentLanguage = 'zh-CN';
let statusTimer: ReturnType<typeof setTimeout> | undefined;

function paintTheme(): void {
  const dark = document.body.classList.contains('vscode-dark') || document.body.classList.contains('vscode-high-contrast');
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}
paintTheme();
new MutationObserver(paintTheme).observe(document.body, { attributes: true, attributeFilter: ['class'] });

function showStatus(message: string, isError = false): void {
  status.textContent = message;
  status.dataset.kind = isError ? 'error' : 'info';
  status.hidden = false;
  if (statusTimer) clearTimeout(statusTimer);
  statusTimer = setTimeout(() => { status.hidden = true; }, isError ? 8000 : 4000);
}

function updateChrome(document: HostDocument): void {
  currentLanguage = document.language;
  title.textContent = document.title;
  title.title = document.path ?? document.title;
  dirtyDot.hidden = !document.dirty;
  saveButton.textContent = ui(document.language, '保存', 'Save');
  saveButton.disabled = false;
  const settingsLabel = ui(document.language, '设置', 'Settings');
  settingsButton.title = settingsLabel;
  settingsButton.setAttribute('aria-label', settingsLabel);
}

function hostError(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

/** 宿主文档变化（外部修改/保存回执）同步到表格；本地未确认的编辑不会被旧版本覆盖。
 *  force：宿主明确标记 external 的权威版本，不受版本号比较限制，必定应用。 */
function applyHostDocument(document: HostDocument, force = false): void {
  if (!force && confirmed && document.version < confirmed.version) return;
  if (force) generation++;
  confirmed = document;
  if (editor) {
    if (editor.getText() !== document.text) {
      desired = document.text;
      editor.setLabels(tableLabels(document.language));
      editor.setText(document.text, true);
    } else if (currentLanguage !== document.language) {
      editor.setLabels(tableLabels(document.language));
    }
  } else {
    desired = document.text;
  }
  updateChrome(document);
}

async function submitEdits(): Promise<void> {
  if (submitting || !editor) return;
  submitting = true;
  const epoch = generation;
  try {
    while (confirmed && desired !== confirmed.text) {
      // 外部权威版本已接管：停止提交本地补丁，避免用旧文本覆盖外部内容。
      if (epoch !== generation) break;
      const document = confirmed;
      const patch = difference(document.text, desired);
      if (!patch.insert && patch.from === patch.to) { confirmed = { ...document, text: desired }; break; }
      let result: HostDocument & { accepted?: boolean };
      try {
        result = await rpc<HostDocument & { accepted?: boolean }>('edit', { version: document.version, ...patch });
      } catch (reason) {
        showStatus(hostError(reason), true);
        break;
      }
      if (epoch !== generation) break;
      if (result.accepted === false) {
        applyHostDocument(result);
        showStatus(ui(result.language, '文档已在其他位置修改；已同步最新内容。', 'The document changed elsewhere; latest content loaded.'), true);
        break;
      }
      confirmed = result;
      updateChrome(result);
    }
  } finally {
    submitting = false;
  }
}

async function save(): Promise<void> {
  try {
    const document = await rpc<HostDocument>('save');
    applyHostDocument(document);
  } catch (reason) {
    showStatus(hostError(reason), true);
  }
}
saveButton.addEventListener('click', () => { void save(); });
settingsButton.addEventListener('click', () => {
  void rpc('open_settings').catch(reason => showStatus(hostError(reason), true));
});
// 兜底：webview 内按下 Ctrl/Cmd+S 时也触发宿主保存（VS Code 快捷键同时生效）。
window.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 's') {
    event.preventDefault();
    void save();
  }
});

window.addEventListener('message', event => {
  const message = event.data;
  if (message?.type === 'table-result') {
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    if (message.error) request.reject(new Error(String(message.error)));
    else request.resolve(message.value);
    return;
  }
  if (message?.type === 'table-document' && message.document) {
    // v0.3.3 需求 8：external 版本是权威外部内容，永远应用（版本号比较不能丢弃它）。
    const incoming = message.document as HostDocument;
    const external = incoming.external === true || message.external === true;
    applyHostDocument(incoming, external);
    if (external) showStatus(ui(incoming.language, '文件已在外部修改，已载入最新内容。', 'The file changed externally; latest content loaded.'));
  }
});

async function main(): Promise<void> {
  paintTheme();
  const document = await rpc<HostDocument>('document');
  applyHostDocument(document);
  editor = new CsvEditor(host, {
    text: document.text,
    delimiter: delimiterFor(document.path ?? ''),
    labels: tableLabels(document.language),
    onChange: text => { desired = text; void submitEdits(); },
  });
  root.dataset.ready = '1';
}

main().catch(reason => {
  showStatus(hostError(reason), true);
  root.dataset.ready = 'error';
});
