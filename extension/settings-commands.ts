// v0.3.3 需求 3：把设置相关 RPC 从 MarkFlowProvider 抽成共享处理器。
// 编辑器内浮层设置（src/settings-entry.ts / src/ui/preferences.ts）与新设置的独立面板
// （extension/settings-panel.ts）共用同一套命令、同一份 globalState 与同一写队列。
import * as vscode from 'vscode';
import { detectPandoc, convertWord } from './pandoc';
import { listSystemFonts } from './fonts';
import { EXTENSION_ID } from './brand';

export type SettingsDraft = { patch: Record<string, unknown>; values: Record<string, string>; valid: boolean };

export type SettingsCommandContext = {
  context: vscode.ExtensionContext;
  /** 当前宿主语言（hostLanguage）。 */
  language: () => string;
  /** 现有词条翻译（src/i18n/strings 的 translate 封装）。 */
  ui: (text: string) => string;
  /** write_settings 成功后：更新宿主语言、向其它编辑器广播 settings-changed 等原有行为。 */
  onWritten?: (settings: Record<string, unknown>, source?: unknown) => void | Promise<void>;
  /** 关闭设置页面板（close_settings）。 */
  closeSettings?: () => void;
  /** 注册默认文件关联并返回摘要文案（register_file_association）。 */
  registerAssociations?: () => Promise<string>;
};

// 设置写入（含草稿、界面状态）统一串行，避免相邻操作互相覆盖。
let settingsWrites: Promise<unknown> = Promise.resolve();

export function queueSettings<T>(operation: () => Promise<T>): Promise<T> {
  const result = settingsWrites.then(operation);
  settingsWrites = result.catch(() => {});
  return result;
}

/** 等待写队列清空（停用扩展前提交有效设置草稿时使用）。 */
export async function settleSettingsWrites(): Promise<void> {
  await settingsWrites;
}

/** 设置页/编辑器面板共用的 RPC 命令集合。 */
export const SETTINGS_COMMANDS = new Set([
  'read_settings', 'write_settings', 'settings_draft', 'read_settings_draft',
  'read_ui_state', 'write_ui_state', 'list_system_fonts', 'detect_pandoc',
  'pick_word', 'word_convert', 'open_settings_directory', 'register_file_association',
  'open_external', 'close_settings', 'open_settings_window',
]);

function validUiKey(key: unknown): key is string {
  return typeof key === 'string' && key.length > 0 && key.length <= 200;
}

/**
 * 处理设置相关命令。未识别的命令会抛出“插件版暂不支持此操作”，
 * 因此 MarkFlowProvider 可以把 switch 的 default 分支直接委托到这里。
 */
export async function handleSettingsCommand(
  ctx: SettingsCommandContext,
  command: string,
  args: any = {},
  source: unknown = undefined,
): Promise<unknown> {
  switch (command) {
    case 'read_settings':
      return ctx.context.globalState.get('mdre.settings', {});
    case 'write_settings': {
      const patch = (args?.patch ?? args?.settings ?? {}) as Record<string, any>;
      let next: Record<string, unknown> = {};
      await queueSettings(async () => {
        const current = ctx.context.globalState.get<Record<string, any>>('mdre.settings', {});
        next = { ...current, ...patch };
        // 阅读位置按文件合并，避免只写一个文件的进度时丢掉其它文件的记录。
        if (patch.reading_positions) next.reading_positions = { ...current.reading_positions, ...patch.reading_positions };
        await ctx.context.globalState.update('mdre.settings', next);
        // 保存成功后草稿已无意义；清理后重启不会再把旧草稿合并进设置。
        await ctx.context.globalState.update('mdre.settingsDraft', undefined);
      });
      await ctx.onWritten?.(next, source);
      return null;
    }
    case 'settings_draft': {
      const draft = args?.draft as SettingsDraft | null;
      if (draft == null) {
        await queueSettings(async () => { await ctx.context.globalState.update('mdre.settingsDraft', undefined); });
        return null;
      }
      if (typeof draft.valid !== 'boolean' || !draft.patch || !draft.values || JSON.stringify(draft).length > 65536) {
        throw new Error(ctx.ui('设置草稿无效。'));
      }
      await queueSettings(async () => { await ctx.context.globalState.update('mdre.settingsDraft', draft); });
      return null;
    }
    case 'read_settings_draft':
      return ctx.context.globalState.get('mdre.settingsDraft', null);
    case 'read_ui_state': {
      if (!validUiKey(args?.key)) throw new Error(ctx.ui('界面状态键无效。'));
      return ctx.context.globalState.get(`mdre.ui.${args.key}`, null);
    }
    case 'write_ui_state': {
      if (!validUiKey(args?.key)) throw new Error(ctx.ui('界面状态键无效。'));
      const value = args?.value ?? undefined;
      if (value !== undefined && JSON.stringify(value).length > 4096) throw new Error(ctx.ui('界面状态过大。'));
      await queueSettings(async () => { await ctx.context.globalState.update(`mdre.ui.${args.key}`, value); });
      return null;
    }
    case 'list_system_fonts':
      return listSystemFonts();
    case 'detect_pandoc':
      return detectPandoc(String(args?.tool ?? ''));
    case 'word_convert':
      return convertWord(args);
    case 'pick_word': {
      const kind = args?.kind;
      if (!['pandoc', 'reference', 'import'].includes(kind)) throw new Error(ctx.ui('选择类型无效。'));
      const picked = await vscode.window.showOpenDialog({
        canSelectMany: false,
        title: kind === 'pandoc' ? ctx.ui('选择 Pandoc 程序') : ctx.ui('选择 Word 文档'),
        filters: kind === 'pandoc' ? (process.platform === 'win32' ? { Pandoc: ['exe'] } : undefined) : { Word: ['docx'] },
      });
      return picked?.[0].fsPath ?? null;
    }
    case 'open_settings_directory':
      await vscode.commands.executeCommand('workbench.action.openSettings', EXTENSION_ID);
      return ctx.ui('VS Code 设置');
    case 'register_file_association':
      if (!ctx.registerAssociations) throw new Error(ctx.ui('设置页不支持该操作。'));
      return ctx.registerAssociations();
    case 'open_external':
      if (typeof args?.url !== 'string' || !/^(https?:|mailto:)/i.test(args.url)) throw new Error(ctx.ui('链接协议不受支持。'));
      await vscode.env.openExternal(vscode.Uri.parse(args.url));
      return null;
    case 'close_settings':
      ctx.closeSettings?.();
      return null;
    case 'open_settings_window':
      throw new Error(ctx.ui('设置已在编辑器内以弹窗打开。'));
    default:
      throw new Error(`${ctx.ui('插件版暂不支持此操作：')}${command}`);
  }
}
