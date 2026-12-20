import {translate} from '../src/i18n/strings';
let hostLanguage='zh-CN';
const ui=(text:string)=>translate(text,hostLanguage);
import * as vscode from 'vscode';
import { readFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import path from 'node:path';
import { pdfBytes } from './pdf';
import { absoluteImagePath } from '../src/image-path';
import { readImage, clipboardImagePaths } from './image-files';
import { registerAuxView, openAuxDocument, auxKindFor } from './aux-view';
import { registerTableView, isTableDocumentPath, TABLE_VIEW_TYPE } from './table-view';
import { registerTexCommands } from './tex';
import { configurationValue, id, registerCommandWithAliases } from './brand';
import {
  handleSettingsCommand, queueSettings, settleSettingsWrites, type SettingsCommandContext,
} from './settings-commands';
import { openSettingsPanel, closeSettingsPanel, updateSettingsPanelTitle } from './settings-panel';
import { registerDefaultAssociations, registerAssociationCommands } from './associations';
import { cleanupStaleConversions } from './office-convert';
import { createExternalTextSync, type ExternalTextSync } from './external-sync';

const viewType = id('editor');
// v0.3.1：md 使用 MDRE 双栏编辑器；pdf/docx/图片/XLSX/Notebook/音视频使用 MDRE 只读查看器；
// csv/tsv/tab 使用 MDRE 可编辑表格（mdre.table）；html/htm 与 txt/代码交给 VS Code 原生编辑器；
// tex/latex 使用原生编辑器 + mdre.compileTex 本机编译命令。
const MD_EXTENSIONS = new Set(['.md', '.markdown']);
const OPEN_FILTERS = {
  '支持的文档': ['md', 'markdown', 'txt', 'pdf', 'docx', 'doc', 'pptx', 'ppt', 'png', 'jpg', 'jpeg', 'jpe', 'webp', 'gif', 'bmp', 'ico', 'svg', 'xlsx', 'xlsm', 'ipynb', 'mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac', 'mp4', 'webm', 'm4v', 'mov', 'csv', 'tsv', 'tab', 'html', 'htm', 'tex', 'latex', 'py', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'json', 'jsonc', 'yaml', 'yml', 'toml', 'ini', 'c', 'h', 'cpp', 'hpp', 'cc', 'cs', 'java', 'kt', 'swift', 'go', 'rs', 'rb', 'php', 'lua', 'pl', 'sh', 'bash', 'ps1', 'bat', 'cmd', 'sql', 'css', 'scss', 'less', 'xml', 'r', 'm', 'jl', 'dart', 'vue', 'svelte', 'diff', 'log'],
  '所有文件': ['*'],
};
/** 文件对话框的筛选项名称按宿主界面语言本地化。 */
const openFilters = () => ({ [ui('支持的文档')]: OPEN_FILTERS['支持的文档'], [ui('所有文件')]: OPEN_FILTERS['所有文件'] });
async function openAnyDocument(uri: vscode.Uri): Promise<void> {
  if (auxKindFor(uri.fsPath)) { await openAuxDocument(uri); return; }
  const extension = path.extname(uri.fsPath).toLowerCase();
  if (MD_EXTENSIONS.has(extension)) { await vscode.commands.executeCommand('vscode.openWith', uri, viewType); return; }
  if (isTableDocumentPath(uri.fsPath)) { await vscode.commands.executeCommand('vscode.openWith', uri, TABLE_VIEW_TYPE); return; }
  await vscode.commands.executeCommand('vscode.open', uri);
}
type PanelRecord = { document: vscode.TextDocument; panel: vscode.WebviewPanel; editing: boolean; applying: boolean; savedText: string };
type SettingsDraft = {patch: Record<string,unknown>; values: Record<string,string>; valid:boolean};
let activeProvider: MarkFlowProvider | undefined;
export async function deactivate() { await activeProvider?.shutdownSettings(); activeProvider?.dispose(); }

export async function activate(context: vscode.ExtensionContext) {
  // 内部 globalState 键沿用 mdre.*，避免升级后丢失用户设置与界面状态。
  hostLanguage=context.globalState.get<Record<string,string>>('mdre.settings',{}).language??'zh-CN';
  const provider = new MarkFlowProvider(context);
  activeProvider=provider;
  await provider.recoverSettingsDraft();
  context.subscriptions.push(vscode.window.registerCustomEditorProvider(viewType, provider, {
    webviewOptions: { retainContextWhenHidden: true }, supportsMultipleEditorsPerDocument: false,
  }));
  registerAuxView(context, () => hostLanguage);
  for (const disposable of registerTableView(context, () => hostLanguage).disposables) context.subscriptions.push(disposable);
  for (const disposable of registerTexCommands(context)) context.subscriptions.push(disposable);
  // v0.3.3 需求 3：独立的设置页 webview 面板（单例）；aux / 表格查看器的设置入口也走这个命令。
  context.subscriptions.push(...registerCommandWithAliases('openSettings', () => openSettingsPanel(context, provider.settingsCommandContext)));
  context.subscriptions.push(...registerAssociationCommands(context));
  // v0.3.3 需求 5：激活时幂等补充默认文件关联（每版本一次，可在设置中关闭）。
  try { await registerDefaultAssociations(context); } catch (reason) { console.warn('[markflow] 默认文件关联注册失败', reason); }
  // v0.3.3 需求 4：清理上次运行遗留超过 24 小时的 Office 转换临时目录。
  void cleanupStaleConversions(context);
  context.subscriptions.push(...registerCommandWithAliases('open', async (uri?: vscode.Uri) => {
    const target = uri ?? vscode.window.activeTextEditor?.document.uri ?? provider.activeDocument?.uri;
    if (target) await openAnyDocument(target);
    else {
      const selected = await vscode.window.showOpenDialog({ canSelectMany: false, filters: openFilters() });
      if (selected?.[0]) await openAnyDocument(selected[0]);
    }
  }));
  // v0.3.2：资源管理器右键可直接以只读查看器打开 PDF/Word/图片/表格/Notebook/音视频，
  // 不依赖默认编辑器关联，也不会把 VS Code 内置的图片等默认编辑器改掉。
  context.subscriptions.push(vscode.commands.registerCommand(id('openViewer'), async (uri?: vscode.Uri) => {
    if (!uri) return;
    if (auxKindFor(uri.fsPath)) await openAuxDocument(uri);
    else await openAnyDocument(uri);
  }));
  context.subscriptions.push(...registerCommandWithAliases('new', () => provider.newDocument()));
  context.subscriptions.push(...registerCommandWithAliases('reloadEditor', () => provider.requestReload()));
  for (const command of ['save', 'undo', 'redo'])
    context.subscriptions.push(...registerCommandWithAliases(command, () => provider.requestCommand(command)));
  context.subscriptions.push(vscode.workspace.onDidChangeTextDocument(event => provider.changed(event.document)));
  // v0.3.2：外部程序修改 Markdown 时主动重读磁盘并写回文档，避免 webview 收到旧状态后空白。
  // v0.3.3：改为 external-sync 同步器（编码感知、防抖串行、保存后发 external:true 消息）。
  const markdownWatcher = vscode.workspace.createFileSystemWatcher('**/*.{md,markdown}');
  context.subscriptions.push(
    markdownWatcher,
    markdownWatcher.onDidChange(uri => void provider.externalChanged(uri)),
    markdownWatcher.onDidDelete(uri => provider.externalDeleted(uri)),
  );
  context.subscriptions.push(vscode.workspace.onDidSaveTextDocument(document => provider.saved(document)));
  if (context.extensionMode === vscode.ExtensionMode.Development) {
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(context.extensionUri, 'dist/webview/.ready'));
    context.subscriptions.push(watcher, watcher.onDidChange(() => provider.requestReload()), watcher.onDidCreate(() => provider.requestReload()));
  }
}

export class MarkFlowProvider implements vscode.CustomTextEditorProvider {
  private records = new Set<PanelRecord>();
  private shuttingDown=false;
  private readonly externalSync: ExternalTextSync;
  private readonly settingsContext: SettingsCommandContext;
  async recoverSettingsDraft() {
    await queueSettings(async()=>{
      const draft=this.context.globalState.get<SettingsDraft>('mdre.settingsDraft');
      if(!draft?.valid)return;
      const current=this.context.globalState.get<Record<string,unknown>>('mdre.settings',{});
      await this.context.globalState.update('mdre.settings',{...current,...draft.patch});
      await this.context.globalState.update('mdre.settingsDraft',undefined);
    });
  }
  async shutdownSettings() { this.shuttingDown=true; await settleSettingsWrites(); await this.recoverSettingsDraft(); }
  constructor(private context: vscode.ExtensionContext) {
    // v0.3.3 需求 8：外部修改同步器（编码感知 / 防抖串行 / 保存后发 external:true）。
    this.externalSync = createExternalTextSync({
      language: () => hostLanguage,
      getRecords: () => [...this.records].map(record => ({ document: record.document, kind: 'document' as const })),
      postDocument: (document, external) => this.postExternalDocument(document, external),
      log: (message, reason) => console.warn(`[markflow] ${message}`, reason),
      notify: message => void vscode.window.showWarningMessage(message),
      beforeApply: document => this.setApplying(document, true),
      afterApply: document => this.setApplying(document, false),
    });
    // v0.3.3 需求 3：设置命令与设置页面板共用的上下文。
    this.settingsContext = {
      context,
      language: () => hostLanguage,
      ui: (text: string) => translate(text, hostLanguage),
      onWritten: (settings, source) => this.settingsWritten(settings, source),
      closeSettings: () => closeSettingsPanel(),
      registerAssociations: async () => (await registerDefaultAssociations(context, { force: true })).message,
    };
  }
  /** 设置页（settings-panel.ts）复用同一套 RPC 命令上下文。 */
  get settingsCommandContext(): SettingsCommandContext { return this.settingsContext; }
  private settingsWritten(settings: Record<string, unknown>, source?: unknown) {
    hostLanguage = typeof settings.language === 'string' ? settings.language : hostLanguage;
    for (const record of this.records) if (record !== source) void record.panel.webview.postMessage({ type: 'settings-changed' });
    updateSettingsPanelTitle(hostLanguage);
  }
  private setApplying(document: vscode.TextDocument, applying: boolean) {
    for (const record of this.records)
      if (record.document.uri.toString() === document.uri.toString()) record.applying = applying;
  }
  private postExternalDocument(document: vscode.TextDocument, external: boolean) {
    for (const record of this.records) {
      if (record.document.uri.toString() !== document.uri.toString()) continue;
      record.savedText = document.getText();
      void record.panel.webview.postMessage({ type: 'document', document: { ...this.state(record), external: external || undefined } });
    }
  }
  get activeDocument() { return [...this.records].find(record => record.panel.active)?.document; }
  async newDocument() {
    const document = await vscode.workspace.openTextDocument({ language: 'markdown', content: '' });
    await vscode.commands.executeCommand('vscode.openWith', document.uri, viewType);
  }
  resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel) {
    const record: PanelRecord = { document, panel, editing: false, applying: false, savedText: document.getText() };
    this.records.add(record);
    this.prepare(panel, document);
    const listener = panel.webview.onDidReceiveMessage(async message => {
      if (message.type === 'reload-ready') { this.prepare(panel, record.document); return; }
      if (message.type !== 'rpc' || !Number.isInteger(message.id)) return;
      try {
        const value = await this.command(record, message.command, message.args ?? {});
        await panel.webview.postMessage({ type: 'rpc-result', id: message.id, value });
      } catch (reason) {
        await panel.webview.postMessage({ type: 'rpc-result', id: message.id, error: reason instanceof Error ? reason.message : String(reason) });
      }
    });
    panel.onDidDispose(() => { listener.dispose(); this.records.delete(record); });
  }
  // 编辑器 webview（index.html）：设置默认仍以浮层弹窗显示（与桌面版观感一致）；
  // v0.3.3 起独立设置页面板见 settings-panel.ts（mdre.openSettings）。
  private prepare(panel: vscode.WebviewPanel, document: vscode.TextDocument, entry='index.html') {
    const folder = vscode.Uri.joinPath(document.uri, '..');
    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [this.context.extensionUri, folder, ...(vscode.workspace.workspaceFolders?.map(item => item.uri) ?? [])],
    };
    const root = vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'webview');
    let html = readFileSync(vscode.Uri.joinPath(root, entry).fsPath, 'utf8');
    const nonce = randomBytes(16).toString('hex');
    html = html.replace(/(src|href)="(\.\/[^\"]+)"/g, (_match, attribute, value) => `${attribute}="${panel.webview.asWebviewUri(vscode.Uri.joinPath(root, value.slice(2)))}"`);
    html = html.replace(/<script /g, `<script nonce="${nonce}" `);
    const source = panel.webview.cspSource;
    // 现有受控格式、MathLive 和 Mermaid 会生成行内样式；文档 HTML 仍沿用 MDRE 白名单。
    const csp = `default-src 'none'; img-src ${source} data: https:; media-src ${source} https:; script-src 'nonce-${nonce}' ${source}; style-src ${source} 'unsafe-inline'; font-src ${source} data:; connect-src ${source} https:;`;
    html = html.replace('<head>', `<head><meta http-equiv="Content-Security-Policy" content="${csp}">`);
    html = html.replace('<body>', '<body data-vscode-context=\'{"preventDefaultContextMenuItems":true}\'>');
    panel.webview.html = html;
  }
  private state(record: PanelRecord) {
    const document = record.document;
    return { text: document.getText(), version: document.version, dirty: document.isDirty,
      savedText: record.savedText, path: document.isUntitled ? null : document.uri.fsPath,
      title: document.isUntitled ? ui('未命名.md') : path.basename(document.uri.fsPath) };
  }
  changed(document: vscode.TextDocument) {
    for (const record of this.records) if (record.document.uri.toString() === document.uri.toString() && !record.editing && !record.applying)
      void record.panel.webview.postMessage({ type: 'document', document: this.state(record) });
  }
  saved(document: vscode.TextDocument) {
    for (const record of this.records) if (record.document.uri.toString() === document.uri.toString() && !record.applying) {
      record.savedText = document.getText();
      void record.panel.webview.postMessage({ type: 'document', document: this.state(record) });
    }
  }
  /** 扩展停用时释放外部修改同步器（清除防抖计时器）。 */
  dispose() { this.externalSync.dispose(); }
  /** v0.3.3：delegate 到 external-sync（编码感知、防抖串行、保存后发 external:true）。 */
  async externalChanged(uri: vscode.Uri): Promise<void> { return this.externalSync.externalChanged(uri); }
  externalDeleted(uri: vscode.Uri): void { this.externalSync.externalDeleted(uri); }

  requestReload() { for (const record of this.records) void record.panel.webview.postMessage({ type: 'reload' }); }
  requestCommand(command: string) {
    const record = [...this.records].find(item => item.panel.active);
    if (record) void record.panel.webview.postMessage({ type: 'command', command });
  }
  private async command(record: PanelRecord, command: string, args: any): Promise<unknown> {
    const document = record.document;
    switch (command) {
      case 'document': return this.state(record);
      case 'edit': {
        if (!Number.isInteger(args.version) || !Number.isInteger(args.from) || !Number.isInteger(args.to) || typeof args.insert !== 'string') throw new Error(ui('编辑补丁参数无效。'));
        if (args.version !== document.version) return { ...this.state(record), accepted: false };
        if (args.from < 0 || args.to < args.from || args.to > document.getText().length) throw new Error(ui('编辑范围超出文档。'));
        const edit = new vscode.WorkspaceEdit();
        edit.replace(document.uri, new vscode.Range(document.positionAt(args.from), document.positionAt(args.to)), args.insert);
        record.editing = true;
        let accepted: boolean;
        try { accepted = await vscode.workspace.applyEdit(edit); } finally { record.editing = false; }
        return { ...this.state(record), accepted };
      }
      case 'undo': case 'redo':
        record.panel.reveal(undefined, false);
        await vscode.commands.executeCommand(command);
        return this.state(record);
      case 'save':
        if (document.isUntitled) { record.panel.reveal(); await vscode.commands.executeCommand('workbench.action.files.save'); }
        else if (!(await document.save())) throw new Error(ui('保存未完成。'));
        return this.state(record);
      case 'save_as': record.panel.reveal(); await vscode.commands.executeCommand('workbench.action.files.saveAs'); return null;
      case 'close': record.panel.reveal(); await vscode.commands.executeCommand('workbench.action.closeActiveEditor'); return null;
      case 'new': await this.newDocument(); return null;
      case 'open': {
        const picked = await vscode.window.showOpenDialog({ canSelectMany: false, filters: openFilters() });
        if (picked?.[0]) await openAnyDocument(picked[0]);
        return null;
      }
      case 'preserve_draft': {
        if (typeof args.text !== 'string') throw new Error(ui('草稿内容无效。'));
        const draft = await vscode.workspace.openTextDocument({ language: 'markdown', content: args.text });
        await vscode.window.showTextDocument(draft, { preview: false, preserveFocus: true });
        return null;
      }
      case 'open_folder': await vscode.commands.executeCommand('vscode.openFolder'); return null;
      case 'open_path': {
        if(typeof args.path!=='string' || !path.isAbsolute(args.path))throw new Error(ui('需要绝对文件路径。'));
        await openAnyDocument(vscode.Uri.file(args.path));return null;
      }
      // v0.3.3：aux / 表格查看器的设置入口 → 打开（或聚焦）独立设置页面板。
      case 'open_settings': await vscode.commands.executeCommand(id('openSettings')); return null;
      // 设置相关命令统一委托 settings-commands.ts（与设置页面板共用同一实现）。
      case 'clipboard_read': return vscode.env.clipboard.readText();
      case 'clipboard_write':
        if (typeof args.text !== 'string') throw new Error(ui('剪贴板内容无效。'));
        await vscode.env.clipboard.writeText(args.text); return null;
      case 'reveal_document': await vscode.commands.executeCommand('revealFileInOS', document.uri); return null;
      // 0.2.5：图片管理双击图片名称时在资源管理器中打开图片所在目录。
      case 'reveal_path': {
        if (typeof args.path !== 'string' || !path.isAbsolute(args.path)) throw new Error(ui('需要绝对文件路径。'));
        const target = vscode.Uri.file(args.path);
        try { await vscode.commands.executeCommand('revealFileInOS', target); }
        catch { await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(path.dirname(args.path))); }
        return null;
      }
      // 0.2.5：可分享副本保存链（保存对话框 + 写 zip）。args.path 为绝对路径时跳过对话框，供自动化使用。
      case 'save_share_copy': {
        if (typeof args.suggested !== 'string' || typeof args.base64 !== 'string') throw new Error(ui('可分享副本参数无效。'));
        const bytes = Buffer.from(args.base64, 'base64');
        if (!bytes.length) throw new Error(ui('可分享副本数据为空。'));
        if (bytes.length > 512 * 1024 * 1024) throw new Error(ui('可分享副本超过 512 MB。'));
        if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error(ui('可分享副本数据不是 ZIP 文件。'));
        let target: string;
        if (typeof args.path === 'string') {
          if (!path.isAbsolute(args.path) || !/\.zip$/i.test(args.path)) throw new Error(ui('导出路径需要绝对 .zip 路径。'));
          target = args.path;
        } else {
          const defaultUri = document.isUntitled ? undefined : vscode.Uri.joinPath(document.uri, '..', path.basename(args.suggested));
          const picked = await vscode.window.showSaveDialog({ defaultUri, filters: { [ui('Zip 压缩包')]: ['zip'] }, saveLabel: ui('导出可分享副本') });
          if (!picked) return null;
          target = picked.fsPath;
        }
        await vscode.workspace.fs.writeFile(vscode.Uri.file(target), bytes);
        return target;
      }
      case 'pick_export': {
        if (!['html','pdf','docx','md'].includes(args.format) || typeof args.suggested!=='string') throw new Error(ui('导出格式无效。'));
        const defaultUri=document.isUntitled ? undefined : vscode.Uri.joinPath(document.uri,'..',path.basename(args.suggested));
        const uri = await vscode.window.showSaveDialog({ defaultUri, filters: { [args.format.toUpperCase()]: [args.format] } });
        return uri?.fsPath ?? null;
      }
      case 'write_export':
        if (typeof args.path !== 'string' || !/\.html$/i.test(args.path) || typeof args.html !== 'string') throw new Error(ui('HTML 导出参数无效。'));
        await vscode.workspace.fs.writeFile(vscode.Uri.file(args.path), Buffer.from(args.html)); return null;
      case 'export_pdf': {
        if (typeof args.path!=='string' || !path.isAbsolute(args.path) || !/\.pdf$/i.test(args.path) || typeof args.html!=='string') throw new Error(ui('PDF 导出参数无效。'));
        if (args.layout !== undefined && !['paged', 'long'].includes(args.layout)) throw new Error(ui('PDF 页面方式无效。'));
        const bytes=await vscode.window.withProgress({location:vscode.ProgressLocation.Notification,title:ui('MDRE：正在导出 PDF')},()=>pdfBytes(args.html,configurationValue<string>('pdf','browserPath',''),args.layout ?? 'paged',hostLanguage));
        await vscode.workspace.fs.writeFile(vscode.Uri.file(args.path),bytes);
        return {path:args.path,bytes:bytes.length,engine:ui('Chromium / 系统浏览器')};
      }
      case 'clipboard_image_paths': return clipboardImagePaths();
      case 'pick_images': return (await vscode.window.showOpenDialog({ canSelectMany: true, title: ui('插入图片（引用原文件）'), filters: { [ui('图片')]: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg'] } }))?.map(uri => uri.fsPath) ?? null;
      case 'read_binary': {
        const absolute = typeof args.path === 'string' ? absoluteImagePath(args.path) : null;
        if (!absolute) throw new Error(ui('图片需要绝对文件路径。'));
        return readImage(vscode.Uri.file(absolute), hostLanguage);
      }
      case 'read_image': {
        if (typeof args.resourceRoot !== 'string' || typeof args.relative !== 'string') throw new Error(ui('图片资源路径无效。'));
        const name = args.relative.replace(/^assets\//, '');
        if (!name || /[\\/]/.test(name) || name === '..') throw new Error(ui('恢复区图片只允许扁平文件名。'));
        return readImage(vscode.Uri.joinPath(vscode.Uri.file(args.resourceRoot), name), hostLanguage);
      }
      case 'read_document_image': {
        if (typeof args.relative !== 'string') throw new Error(ui('图片路径无效。'));
        // 前端已按 Markdown URI 解码一次，保留真实文件名中的百分号。
        const uri = vscode.Uri.joinPath(document.uri, '..', args.relative);
        return readImage(uri, hostLanguage);
      }
      case 'save_image': {
        const request = args.request;
        if (!request || typeof request.base64 !== 'string' || !/^(png|jpg|jpeg|gif|webp|bmp|svg)$/i.test(request.extension)) throw new Error(ui('图片数据无效。'));
        const bytes = Buffer.from(request.base64, 'base64');
        const hash = createHash('sha256').update(bytes).digest('hex');
        if (!bytes.length || bytes.length > 20 * 1024 * 1024) throw new Error(ui('图片为空或超过 20 MB。'));
        const store = async (directory: vscode.Uri, fallback: boolean) => {
          const uri = vscode.Uri.joinPath(directory, `${hash}.${request.extension.toLowerCase()}`);
          await vscode.workspace.fs.createDirectory(directory);
          let deduplicated = false;
          try { const existing = await vscode.workspace.fs.readFile(uri); if (!Buffer.from(existing).equals(bytes)) throw new Error(ui('图片名称冲突，原文件未覆盖。')); deduplicated = true; }
          catch (reason) { if (!(reason instanceof vscode.FileSystemError) || reason.code !== 'FileNotFound') throw reason; }
          if (!deduplicated) await vscode.workspace.fs.writeFile(uri, bytes);
          return { relativePath: fallback ? `assets/${path.basename(uri.fsPath)}` : '', absolutePath: uri.fsPath, resourceRoot: directory.fsPath, bytes: bytes.length, hash, deduplicated, fallback, referenceAbsolute: document.isUntitled };
        };
        try { return await store(vscode.Uri.joinPath(this.context.globalStorageUri, 'images'), false); }
        catch (primary) {
          const directory = document.isUntitled ? vscode.Uri.joinPath(this.context.globalStorageUri, 'recovery', String(request.docId), 'assets') : vscode.Uri.joinPath(document.uri, '..', 'assets');
          try { return await store(directory, true); } catch (fallback) { throw new Error(ui(`持久图片目录写入失败：${primary}；assets 兜底失败：${fallback}`)); }
        }
      }
      // 设置相关命令（read/write_settings、settings_draft、ui_state、字体、Pandoc、文件关联、
      // open_external、close_settings、open_settings_window 等）与设置页面板共用同一实现。
      default: return handleSettingsCommand(this.settingsContext, command, args, record);
    }
  }
}

/** 0.3.1 之前的类名，保留给插件宿主测试与旧脚本导入（内部标识，不属于对外 ID）。 */
export { MarkFlowProvider as MDREProvider };
