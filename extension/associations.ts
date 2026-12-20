// v0.3.3 需求 5：安装后默认用 MDRE 打开 md / pdf / word / ppt（VS Code 内的默认编辑器关联）。
// 这是一项注册服务而不是按钮：激活时幂等补齐 workbench.editorAssociations。
// 只补充缺失的键、绝不覆盖用户已有映射；同一扩展版本只自动执行一次（globalState 键 mdre.associations.<version>），
// 可用配置 mdre.files.registerDefaultAssociations 关闭自动注册。
import * as vscode from 'vscode';
import { configurationValue, id, registerCommandWithAliases } from './brand';

/** 默认关联：仅四类文件（Markdown、PDF、Word、PowerPoint）。 */
export const DEFAULT_ASSOCIATIONS: Record<string, string> = {
  '*.md': id('editor'),
  '*.markdown': id('editor'),
  '*.pdf': id('aux'),
  '*.docx': id('aux'),
  '*.doc': id('aux'),
  '*.pptx': id('aux'),
  '*.ppt': id('aux'),
};

export type AssociationResult = {
  /** 面向用户的摘要文案（跟随宿主语言）。 */
  message: string;
  /** 本次补充的键（已存在或关闭时为空）。 */
  added: string[];
  /** 自动注册被配置关闭。 */
  disabled: boolean;
  /** 本版本已自动注册过（仅自动注册路径）。 */
  alreadyDone: boolean;
};

function hostLanguage(context: vscode.ExtensionContext): string {
  try {
    const settings = context.globalState.get<Record<string, unknown>>('mdre.settings', {});
    return typeof settings?.language === 'string' ? settings.language : 'zh-CN';
  } catch { return 'zh-CN'; }
}

function localized(language: string): (chinese: string, english: string) => string {
  return (chinese, english) => language === 'en' ? english : chinese;
}

function autoRegistrationEnabled(): boolean {
  const configured = configurationValue<boolean>('files', 'registerDefaultAssociations', true);
  return configured !== false;
}

function stateKey(context: vscode.ExtensionContext): string {
  const version = (context as unknown as { extension?: { packageJSON?: { version?: string } } }).extension?.packageJSON?.version;
  return `mdre.associations.${version || 'dev'}`;
}

/** 读取 Global 作用域的 workbench.editorAssociations；保留用户已有映射的原始值（新版本可能是对象）。 */
function readGlobalAssociations(): Record<string, unknown> {
  const inspected = vscode.workspace.getConfiguration('workbench').inspect<Record<string, unknown>>('editorAssociations');
  const value = inspected?.globalValue;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return { ...value };
}

/**
 * 补充默认文件关联。默认遵循“每版本一次 + 配置开关”；
 * `force: true` 供命令 `mdre.registerFileAssociations` 与设置页“注册关联”按钮显式调用（仍只补缺失键）。
 */
export async function registerDefaultAssociations(
  context: vscode.ExtensionContext,
  options: { force?: boolean } = {},
): Promise<AssociationResult> {
  const language = hostLanguage(context);
  const text = localized(language);
  const disabled = !autoRegistrationEnabled();
  if (!options.force && disabled) {
    return { added: [], disabled: true, alreadyDone: false, message: text('默认文件关联已在设置中关闭。', 'Default file associations are disabled in settings.') };
  }
  if (!options.force) {
    try {
      if (context.globalState.get<boolean>(stateKey(context), false) === true) {
        return { added: [], disabled: false, alreadyDone: true, message: text('默认文件关联已注册，无需修改。', 'Default file associations are already registered.') };
      }
    } catch { /* 全局状态不可用时继续尝试注册 */ }
  }
  const current = readGlobalAssociations();
  const next: Record<string, unknown> = { ...current };
  const added: string[] = [];
  for (const [pattern, viewType] of Object.entries(DEFAULT_ASSOCIATIONS)) {
    if (Object.prototype.hasOwnProperty.call(next, pattern)) continue;
    next[pattern] = viewType;
    added.push(pattern);
  }
  if (!added.length) {
    await markDone(context);
    return { added, disabled, alreadyDone: false, message: text('默认文件关联已存在，未覆盖现有映射。', 'Default file associations already exist; existing mappings were kept.') };
  }
  try {
    await vscode.workspace.getConfiguration('workbench').update('editorAssociations', next, vscode.ConfigurationTarget.Global);
  } catch (reason) {
    const detail = reason instanceof Error ? reason.message : String(reason);
    return {
      added: [], disabled, alreadyDone: false,
      message: text(`注册默认文件关联失败：${detail}`, `Failed to register default file associations: ${detail}`),
    };
  }
  await markDone(context);
  const summary = added.join(language === 'en' ? ', ' : '、');
  return {
    added, disabled, alreadyDone: false,
    message: text(
      `已为 ${added.length} 类文件补充默认关联：${summary}。现有映射保持不变。`,
      `Added ${added.length} default file association(s): ${summary}. Existing mappings were kept.`,
    ),
  };
}

async function markDone(context: vscode.ExtensionContext): Promise<void> {
  try { await context.globalState.update(stateKey(context), true); } catch { /* 无法写入时下次激活会重试（仍幂等） */ }
}

/** 注册 `mdre.registerFileAssociations` 命令（含旧标识别名），返回摘要对象供测试/设置页使用。 */
export function registerAssociationCommands(context: vscode.ExtensionContext): vscode.Disposable[] {
  return registerCommandWithAliases('registerFileAssociations', async () => {
    const result = await registerDefaultAssociations(context, { force: true });
    void vscode.window.showInformationMessage(result.message);
    return result;
  });
}
