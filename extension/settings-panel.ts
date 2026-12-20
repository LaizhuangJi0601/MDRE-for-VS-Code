// v0.3.3 需求 3：独立设置页 webview 面板（mdre.settings，单例）。
// 复用 dist/webview/settings.html + src/settings-entry.ts 与 platform.ts 的 RPC 通道：
// webview 发 {type:'rpc', id, command, args}，宿主回 {type:'rpc-result', id, value?, error?}；
// 命令实现统一由 extension/settings-commands.ts 的 handleSettingsCommand 提供。
import * as vscode from 'vscode';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { translate } from '../src/i18n/strings';
import { id } from './brand';
import { handleSettingsCommand, type SettingsCommandContext } from './settings-commands';

export const SETTINGS_VIEW_TYPE = id('settings');

let panel: vscode.WebviewPanel | undefined;
let listener: vscode.Disposable | undefined;

function title(language: string): string {
  return translate('MDRE 设置', language);
}

function cspFor(source: string, nonce: string): string {
  return `default-src 'none'; img-src ${source} data: https:; media-src ${source} data: https:; style-src ${source} 'unsafe-inline'; script-src 'nonce-${nonce}' ${source}; font-src ${source} data:; connect-src ${source};`;
}

function html(context: vscode.ExtensionContext, webview: vscode.Webview): string {
  const root = vscode.Uri.joinPath(context.extensionUri, 'dist', 'webview');
  let document = readFileSync(vscode.Uri.joinPath(root, 'settings.html').fsPath, 'utf8');
  const nonce = randomBytes(16).toString('hex');
  document = document.replace(
    /(src|href)="(\.\/[^"]+)"/g,
    (_match, attribute, value) => `${attribute}="${webview.asWebviewUri(vscode.Uri.joinPath(root, value.slice(2)))}"`,
  );
  document = document.replace(/<script /g, `<script nonce="${nonce}" `);
  return document.replace('<head>', `<head><meta http-equiv="Content-Security-Policy" content="${cspFor(webview.cspSource, nonce)}">`);
}

function render(current: vscode.WebviewPanel, context: vscode.ExtensionContext, settingsContext: SettingsCommandContext): void {
  current.title = title(settingsContext.language());
  current.webview.html = html(context, current.webview);
}

/**
 * 打开或聚焦设置页（单例）。再次执行命令只 reveal，不重复创建面板。
 * @returns 当前设置面板（便于测试等待）
 */
export function openSettingsPanel(context: vscode.ExtensionContext, settingsContext: SettingsCommandContext): vscode.WebviewPanel {
  if (panel) {
    panel.title = title(settingsContext.language());
    panel.reveal(undefined, false);
    return panel;
  }
  const current = vscode.window.createWebviewPanel(
    SETTINGS_VIEW_TYPE,
    title(settingsContext.language()),
    vscode.ViewColumn.Active,
    {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'dist', 'webview')],
    },
  );
  panel = current;
  render(current, context, settingsContext);
  listener = current.webview.onDidReceiveMessage(async (message: any) => {
    if (message?.type !== 'rpc' || !Number.isInteger(message.id)) return;
    const command = String(message.command ?? '');
    const languageBefore = settingsContext.language();
    let result: { value?: unknown; error?: string };
    try {
      result = { value: await handleSettingsCommand(settingsContext, command, message.args ?? {}, 'settings-panel') };
    } catch (reason) {
      result = { error: reason instanceof Error ? reason.message : String(reason) };
    }
    // 语言切换后按新语言重建页面（settings-entry.ts 会重新载入设置并再次打开设置浮层）。
    if (command === 'write_settings' && !result.error && settingsContext.language() !== languageBefore) {
      try { render(current, context, settingsContext); } catch (reason) { console.warn('[markflow] 重建设置页失败', reason); }
    }
    try { await current.webview.postMessage({ type: 'rpc-result', id: message.id, ...result }); } catch { /* 面板已关闭 */ }
  });
  current.onDidDispose(() => {
    listener?.dispose();
    listener = undefined;
    if (panel === current) panel = undefined;
  });
  return current;
}

/** 关闭设置页面板（close_settings）；未打开时不做任何事。 */
export function closeSettingsPanel(): void {
  const current = panel;
  panel = undefined;
  current?.dispose();
}

export function isSettingsPanelOpen(): boolean {
  return panel !== undefined;
}

/** 设置语言变化后更新面板标题。 */
export function updateSettingsPanelTitle(language: string): void {
  if (panel) panel.title = title(language);
}
