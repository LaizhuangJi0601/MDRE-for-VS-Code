// MDRE 品牌与标识常量（0.3.1 由 MDRE 改名）。
// 新标识统一使用 `mdre.*`；0.3.1 之前的 `mdre.*` 只用于运行时别名与配置回退，
// 让升级用户的快捷键、脚本调用与 settings.json 继续生效。
import * as vscode from 'vscode';

/** 产品名：所有用户可见文字（标题、提示、输出通道）统一使用该名称。 */
export const PRODUCT_NAME = 'MDRE';
/** 扩展标识：包名、发布者 ID 以及命令 / 自定义编辑器 / 配置键的统一前缀。 */
export const EXTENSION_ID = 'mdre';
/** 0.3.1 之前的标识前缀，仅用于兼容旧命令与旧配置。 */
export const LEGACY_PREFIX = 'mdre';

/** 新标识：`mdre.<suffix>`。 */
export const id = (suffix: string): string => `${EXTENSION_ID}.${suffix}`;
/** 旧标识：`mdre.<suffix>`。 */
export const legacyId = (suffix: string): string => `${LEGACY_PREFIX}.${suffix}`;

type CommandHandler = (...args: any[]) => unknown;

/**
 * 注册新命令，同时把 0.3.1 之前的 `mdre.*` 命令注册为别名。
 * 旧命令不写入 contributes.commands（命令面板不会出现重复项），但
 * keybindings.json 中已有的 `mdre.*` 绑定、脚本里的 executeCommand 调用仍可用。
 * 若旧版扩展同时安装并已注册同名命令，则保留旧版定义，避免激活时报重复注册。
 */
export function registerCommandWithAliases(suffix: string, handler: CommandHandler): vscode.Disposable[] {
  const disposables = [vscode.commands.registerCommand(id(suffix), handler)];
  try {
    disposables.push(vscode.commands.registerCommand(legacyId(suffix), handler));
  } catch {
    // 旧版扩展已注册同名命令：新扩展只提供新标识，旧命令继续由旧版处理。
  }
  return disposables;
}

/**
 * 读取新配置项；新配置未显式设置时回退到旧 `mdre.*` 配置，最后返回默认值。
 * 空字符串视为“未设置”，因此旧配置里的绝对路径 / 枚举值可以直接沿用。
 */
export function configurationValue<T>(section: string, key: string, fallback: T): T {
  const current = vscode.workspace.getConfiguration(id(section)).inspect<T>(key);
  const configured = current && (current.globalValue ?? current.workspaceValue ?? current.workspaceFolderValue);
  if (configured !== undefined && String(configured).trim() !== '') return configured;
  const legacy = vscode.workspace.getConfiguration(legacyId(section)).get<T>(key);
  if (legacy !== undefined && String(legacy).trim() !== '') return legacy;
  return fallback;
}
