// v0.3.1：CSV / TSV 可编辑表格自定义编辑器（mdre.table）。
// 与 mdre.editor 一样基于 TextDocument 双向同步：webview 用共享 CsvEditor 渲染表格，
// 编辑通过最小差异 WorkspaceEdit 提交，进入 VS Code 原生撤销历史；版本冲突拒绝写入。
import * as vscode from 'vscode';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { translate } from '../src/i18n/strings';
import { id, registerCommandWithAliases } from './brand';
import { createExternalTextSync, type ExternalTextSync } from './external-sync';

export const TABLE_VIEW_TYPE = id('table');
const TABLE_EXTENSIONS = new Set(['.csv', '.tsv', '.tab']);

/** 该路径是否由 mdre.table 自定义编辑器接管（csv/tsv/tab）。 */
export function isTableDocumentPath(filePath: string): boolean {
  return TABLE_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

export type TableDocumentState = {
  text: string;
  version: number;
  path: string | null;
  title: string;
  dirty: boolean;
  language: string;
};

type TableRecord = {
  document: vscode.TextDocument;
  panel: vscode.WebviewPanel;
  /** 宿主自己提交 WorkspaceEdit 时置位，避免把回执当成外部修改再回灌。 */
  applying: boolean;
  disposables: vscode.Disposable[];
};

/**
 * CSV/TSV 自定义文本编辑器。表格界面在 dist/webview/table.html（src/table-app.ts），
 * 宿主只提供文档读写、保存与原生撤销/重做 RPC。
 */
export class TableEditorProvider implements vscode.CustomTextEditorProvider {
  private records = new Set<TableRecord>();
  /** v0.3.3 需求 8：与主编辑器共用的外部修改同步器（csv/tsv/tab 打开中也同步磁盘内容）。 */
  private readonly externalSync: ExternalTextSync;
  constructor(private context: vscode.ExtensionContext, private language: () => string) {
    this.externalSync = createExternalTextSync({
      language,
      getRecords: () => [...this.records].map(record => ({ document: record.document, kind: 'table' as const })),
      postTableDocument: (document, external) => this.postExternalDocument(document, external),
      log: (message, reason) => console.warn(`[markflow] ${message}`, reason),
      notify: message => void vscode.window.showWarningMessage(message),
      beforeApply: document => this.setApplying(document, true),
      afterApply: document => this.setApplying(document, false),
    });
  }

  private setApplying(document: vscode.TextDocument, applying: boolean): void {
    for (const record of this.records)
      if (record.document.uri.toString() === document.uri.toString()) record.applying = applying;
  }

  private postExternalDocument(document: vscode.TextDocument, external: boolean): void {
    for (const record of this.records) {
      if (record.document.uri.toString() !== document.uri.toString()) continue;
      void record.panel.webview.postMessage({ type: 'table-document', document: { ...this.state(record), external: external || undefined } });
    }
  }

  resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): void {
    const record: TableRecord = { document, panel, applying: false, disposables: [] };
    this.records.add(record);
    this.prepare(panel);
    const listener = panel.webview.onDidReceiveMessage(async (message: any) => {
      if (message?.type !== 'table-rpc' || !Number.isInteger(message.id)) return;
      try {
        const value = await this.command(record, String(message.command ?? ''), message.args ?? {});
        await panel.webview.postMessage({ type: 'table-result', id: message.id, value });
      } catch (reason) {
        await panel.webview.postMessage({ type: 'table-result', id: message.id, error: reason instanceof Error ? reason.message : String(reason) });
      }
    });
    const changed = vscode.workspace.onDidChangeTextDocument(event => {
      if (record.applying || event.document.uri.toString() !== record.document.uri.toString()) return;
      void panel.webview.postMessage({ type: 'table-document', document: this.state(record) });
    });
    const saved = vscode.workspace.onDidSaveTextDocument(document => {
      if (record.applying || document.uri.toString() !== record.document.uri.toString()) return;
      void panel.webview.postMessage({ type: 'table-document', document: this.state(record) });
    });
    record.disposables.push(listener, changed, saved);
    // 外部修改：对打开中的表格文件建立 watcher，变化后由同步器读盘、保存并回灌 webview。
    try {
      const watcher = vscode.workspace.createFileSystemWatcher(
        new vscode.RelativePattern(vscode.Uri.joinPath(document.uri, '..'), path.basename(document.uri.fsPath)),
      );
      watcher.onDidChange(uri => this.externalSync.externalChanged(uri));
      watcher.onDidDelete(uri => this.externalSync.externalDeleted(uri));
      record.disposables.push(watcher);
    } catch (reason) {
      console.warn('[markflow] 无法监视表格文件', reason);
    }
    panel.onDidDispose(() => {
      for (const disposable of record.disposables) disposable.dispose();
      this.records.delete(record);
    });
  }

  /** 供 mdre.table.save / mdre.table.undo / mdre.table.redo 快捷键调用（作用于活动表格编辑器）。 */
  async requestCommand(command: 'save' | 'undo' | 'redo'): Promise<TableDocumentState | null> {
    const record = [...this.records].find(item => item.panel.active);
    if (!record) return null;
    return (await this.command(record, command, {})) as TableDocumentState;
  }

  private ui(text: string): string {
    return translate(text, this.language());
  }

  private state(record: TableRecord): TableDocumentState {
    const document = record.document;
    return {
      text: document.getText(),
      version: document.version,
      path: document.isUntitled ? null : document.uri.fsPath,
      title: document.isUntitled ? this.ui('未命名') : path.basename(document.uri.fsPath),
      dirty: document.isDirty,
      language: this.language(),
    };
  }

  private prepare(panel: vscode.WebviewPanel): void {
    panel.webview.options = { enableScripts: true, localResourceRoots: [this.context.extensionUri] };
    const root = vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'webview');
    let html = readFileSync(vscode.Uri.joinPath(root, 'table.html').fsPath, 'utf8');
    const nonce = randomBytes(16).toString('hex');
    html = html.replace(/(src|href)="(\.\/[^"]+)"/g, (_match, attribute, value) => `${attribute}="${panel.webview.asWebviewUri(vscode.Uri.joinPath(root, value.slice(2)))}"`);
    html = html.replace(/<script /g, `<script nonce="${nonce}" `);
    const source = panel.webview.cspSource;
    const csp = `default-src 'none'; img-src ${source} data:; style-src ${source} 'unsafe-inline'; script-src 'nonce-${nonce}' ${source}; font-src ${source} data:; connect-src ${source};`;
    html = html.replace('<head>', `<head><meta http-equiv="Content-Security-Policy" content="${csp}">`);
    panel.webview.html = html;
  }

  private async command(record: TableRecord, command: string, args: any): Promise<unknown> {
    const document = record.document;
    switch (command) {
      case 'document':
        return this.state(record);
      case 'edit': {
        if (!Number.isInteger(args.version) || !Number.isInteger(args.from) || !Number.isInteger(args.to) || typeof args.insert !== 'string') {
          throw new Error(this.ui('编辑补丁参数无效。'));
        }
        if (args.version !== document.version) return { ...this.state(record), accepted: false };
        if (args.from < 0 || args.to < args.from || args.to > document.getText().length) throw new Error(this.ui('编辑范围超出文档。'));
        const edit = new vscode.WorkspaceEdit();
        edit.replace(document.uri, new vscode.Range(document.positionAt(args.from), document.positionAt(args.to)), args.insert);
        record.applying = true;
        let accepted: boolean;
        try { accepted = await vscode.workspace.applyEdit(edit); } finally { record.applying = false; }
        return { ...this.state(record), accepted };
      }
      case 'undo':
      case 'redo': {
        record.panel.reveal(undefined, false);
        await vscode.commands.executeCommand(command);
        return this.state(record);
      }
      case 'save':
        if (document.isUntitled) {
          record.panel.reveal();
          await vscode.commands.executeCommand('workbench.action.files.save');
        } else if (!(await document.save())) {
          throw new Error(this.ui('保存未完成。'));
        }
        return this.state(record);
      // v0.3.3 需求 3：表格查看器编辑区最右的设置按钮 → 打开（或聚焦）设置页面板。
      case 'open_settings':
        await vscode.commands.executeCommand(id('openSettings'));
        return null;
      default:
        throw new Error(`${this.ui('插件版暂不支持此操作：')}${command}`);
    }
  }
}

/** 注册 mdre.table 自定义编辑器与其保存/撤销/重做命令，返回 provider 供测试或其它命令复用。 */
export function registerTableView(context: vscode.ExtensionContext, language: () => string): { provider: TableEditorProvider; disposables: vscode.Disposable[] } {
  const provider = new TableEditorProvider(context, language);
  const disposables: vscode.Disposable[] = [
    vscode.window.registerCustomEditorProvider(TABLE_VIEW_TYPE, provider, {
      webviewOptions: { retainContextWhenHidden: true }, supportsMultipleEditorsPerDocument: false,
    }),
  ];
  for (const command of ['save', 'undo', 'redo'] as const) {
    disposables.push(...registerCommandWithAliases(`table.${command}`, () => provider.requestCommand(command)));
  }
  return { provider, disposables };
}
