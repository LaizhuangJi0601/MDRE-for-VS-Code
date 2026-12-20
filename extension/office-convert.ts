// v0.3.3 需求 4：PPT / PPTX 与旧版 Word（.doc）在宿主侧转换为临时 PDF 后交给 PDF 查看器。
// 转换顺序：Windows 上优先用 PowerPoint / Word 的 COM（PowerShell -STA），失败再尝试 LibreOffice soffice。
// 所有临时文件只写入扩展 globalStorageUri/preview 下自己创建的目录，绝不写入源文件目录。
import type * as vscode from 'vscode';
import { execFile } from 'node:child_process';
import { access, mkdir, open, readdir, rm, stat } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export type OfficeConvertKind = 'ppt' | 'word';
export type ConversionResult = { pdfPath: string; directory: string };
type Translate = (chinese: string, english: string) => string;

const CONVERSION_TIMEOUT = 180_000;
const PREVIEW_DIRECTORY = 'preview';
const DIRECTORY_PREFIX = 'mdre-office-';
const STALE_AGE = 24 * 60 * 60 * 1000;

const localized = (language: () => string): Translate => (chinese, english) => language() === 'en' ? english : chinese;

/** 转换临时目录根：globalStorageUri/preview（不存在时按需创建）。 */
export function previewRoot(context: vscode.ExtensionContext): string {
  const storage = context.globalStorageUri?.fsPath;
  if (!storage) throw new Error('扩展存储目录不可用，无法创建 Office 转换临时目录。');
  return path.join(storage, PREVIEW_DIRECTORY);
}

function uniqueDirectory(root: string): string {
  return path.join(root, `${DIRECTORY_PREFIX}${process.pid}-${randomBytes(6).toString('hex')}`);
}

function run(executable: string, args: string[], options: { env?: NodeJS.ProcessEnv; timeout?: number } = {}): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(executable, args, {
      timeout: options.timeout ?? CONVERSION_TIMEOUT,
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024,
      // 用 Buffer 接收输出：Windows PowerShell 的错误流可能按控制台代码页（GBK）写出，
      // 先保留原始字节再按 UTF-8 / GB18030 解码，避免错误提示变成乱码。
      encoding: 'buffer',
      env: options.env ?? process.env,
    }, (error, stdout, stderr) => {
      if (error) {
        const detail = decodeProcessOutput(stderr).trim() || decodeProcessOutput(stdout).trim() || (error as NodeJS.ErrnoException).message;
        reject(new Error(detail));
      } else resolve({ stdout: decodeProcessOutput(stdout), stderr: decodeProcessOutput(stderr) });
    });
  });
}

/** 子进程输出优先按 UTF-8 解码；出现替换字符时回退 GB18030（中文 Windows PowerShell）。 */
function decodeProcessOutput(buffer: Buffer | undefined): string {
  if (!buffer) return '';
  const utf8 = buffer.toString('utf8');
  if (!utf8.includes('\uFFFD')) return utf8;
  try {
    const fallback = new TextDecoder('gb18030', { fatal: true }).decode(buffer);
    if (!fallback.includes('\uFFFD')) return fallback;
  } catch { /* 不是 GB18030 时保留 UTF-8 结果 */ }
  return utf8;
}

// PowerShell 脚本只读取环境变量，不把用户路径拼进脚本文本，避免引号 / 中文路径被 shell 二次解析。
// 结束时只清理本次新启动的 POWERPNT / WINWORD 进程（快照之前的进程保持不变）。
function comScript(kind: OfficeConvertKind): string {
  const processName = kind === 'ppt' ? 'POWERPNT' : 'WINWORD';
  const open = kind === 'ppt'
    ? `$presentation = $application.Presentations.Open($env:MDRE_OFFICE_SOURCE, $true, $false, $false)\n  $presentation.SaveAs($env:MDRE_OFFICE_OUTPUT, 32)`
    : `$document = $application.Documents.Open($env:MDRE_OFFICE_SOURCE, $false, $true)\n  $document.ExportAsFixedFormat($env:MDRE_OFFICE_OUTPUT, 17)`;
  const close = kind === 'ppt'
    ? `if ($presentation) { try { $presentation.Close() } catch {} }`
    : `if ($document) { try { $document.Close($false) } catch {} }`;
  const application = kind === 'ppt'
    ? `$application = New-Object -ComObject PowerPoint.Application\n  try { $application.DisplayAlerts = 1 } catch {}`
    : `$application = New-Object -ComObject Word.Application\n  $application.Visible = $false\n  $application.DisplayAlerts = 0`;
  return [
    `$ErrorActionPreference = 'Stop'`,
    // 子进程错误流统一用 UTF-8 写回，宿主按 UTF-8 解码即可（中文 Windows 默认是 GBK）。
    `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8`,
    `$OutputEncoding = [Console]::OutputEncoding`,
    `$before = @(Get-Process -Name ${processName} -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })`,
    `$application = $null`,
    kind === 'ppt' ? '$presentation = $null' : '$document = $null',
    'try {',
    `  ${application}`,
    `  ${open}`,
    '} finally {',
    `  ${close}`,
    `  if ($application) { try { $application.Quit() } catch {} }`,
    `  Get-Process -Name ${processName} -ErrorAction SilentlyContinue | Where-Object { $before -notcontains $_.Id } | ForEach-Object { try { Stop-Process -Id $_.Id -Force } catch {} }`,
    '}',
    `if (-not (Test-Path -LiteralPath $env:MDRE_OFFICE_OUTPUT)) { throw 'Conversion produced no output file.' }`,
  ].join('\n');
}

/** 用 Microsoft Office 的 COM 把文件另存为 PDF；路径通过环境变量传入。 */
async function convertWithCom(sourcePath: string, pdfPath: string, kind: OfficeConvertKind): Promise<void> {
  if (process.platform !== 'win32') throw new Error('Microsoft Office COM 仅在 Windows 上可用');
  const script = comScript(kind);
  await run('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-Command', script], {
    env: { ...process.env, MDRE_OFFICE_SOURCE: sourcePath, MDRE_OFFICE_OUTPUT: pdfPath },
    timeout: CONVERSION_TIMEOUT,
  });
}

/** LibreOffice soffice 可执行文件候选：常见安装目录 + PATH。 */
async function findSoffice(): Promise<string | null> {
  const names = process.platform === 'win32' ? ['soffice.exe', 'soffice.com'] : ['soffice'];
  const roots = process.platform === 'win32'
    ? [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Programs') : undefined]
    : ['/usr/bin', '/usr/local/bin', '/snap/bin', '/Applications/LibreOffice.app/Contents/MacOS'];
  const candidates: string[] = [];
  for (const root of roots) {
    if (!root) continue;
    for (const name of names) candidates.push(path.join(root, 'LibreOffice', 'program', name));
  }
  for (const directory of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!directory) continue;
    for (const name of names) candidates.push(path.join(directory, name));
  }
  for (const candidate of candidates) {
    try { await access(candidate); return candidate; } catch { /* 继续尝试下一个候选 */ }
  }
  return null;
}

/** LibreOffice 无头转换；每个转换使用独立 UserInstallation 配置目录，避免和其它实例/上次残留冲突。 */
async function convertWithLibreOffice(sourcePath: string, directory: string, profile: string): Promise<void> {
  const executable = await findSoffice();
  if (!executable) throw new Error('未找到 LibreOffice (soffice)');
  await mkdir(profile, { recursive: true });
  await run(executable, [
    '--headless', '--norestore', '--invisible',
    `-env:UserInstallation=${pathToFileURL(profile).href}`,
    '--convert-to', 'pdf', '--outdir', directory, sourcePath,
  ], { timeout: CONVERSION_TIMEOUT });
}

/** 成功判定：文件存在、非空且以 %PDF- 开头。 */
async function validPdf(pdfPath: string): Promise<boolean> {
  try {
    const info = await stat(pdfPath);
    if (!info.isFile() || info.size <= 0) return false;
    const handle = await open(pdfPath, 'r');
    try {
      const header = Buffer.alloc(5);
      const { bytesRead } = await handle.read(header, 0, 5, 0);
      return bytesRead === 5 && header.toString('latin1') === '%PDF-';
    } finally { await handle.close(); }
  } catch { return false; }
}

/** 在目录里找转换产物（LibreOffice 可能按源文件名生成，文件名大小写或扩展名与预期略有差异）。 */
async function findConvertedPdf(directory: string, preferred: string): Promise<string | null> {
  if (await validPdf(preferred)) return preferred;
  try {
    for (const entry of await readdir(directory)) {
      if (!/\.pdf$/i.test(entry)) continue;
      const candidate = path.join(directory, entry);
      if (await validPdf(candidate)) return candidate;
    }
  } catch { /* 目录不可读时按失败处理 */ }
  return null;
}

/** 只清理本模块创建的临时目录（preview 根下的 mdre-office-*）。 */
export async function cleanupConversion(directory: string | undefined | null): Promise<void> {
  if (!directory) return;
  const resolved = path.resolve(directory);
  const base = path.basename(resolved);
  if (!base.startsWith(DIRECTORY_PREFIX)) return;
  if (path.basename(path.dirname(resolved)) !== PREVIEW_DIRECTORY) return;
  await rm(resolved, { recursive: true, force: true }).catch(() => { /* 已被清理或占用时忽略 */ });
}

/** 应用启动时清理 preview 下超过 24 小时的转换残留。 */
export async function cleanupStaleConversions(context: vscode.ExtensionContext): Promise<void> {
  let root: string;
  try { root = previewRoot(context); } catch { return; }
  let entries;
  try { entries = await readdir(root, { withFileTypes: true }); } catch { return; }
  const cutoff = Date.now() - STALE_AGE;
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith(DIRECTORY_PREFIX)) continue;
    const directory = path.join(root, entry.name);
    try {
      const info = await stat(directory);
      if (info.mtimeMs < cutoff) await cleanupConversion(directory);
    } catch { /* 单个目录统计/删除失败不影响其它残留清理 */ }
  }
}

/**
 * 把 PPT/PPTX 或旧版 Word（.doc）转换为临时 PDF。
 * @param kind 'ppt' 使用 PowerPoint COM，'word' 使用 Word COM；两者失败后都会尝试 LibreOffice。
 */
export async function convertOfficeToPdf(
  context: vscode.ExtensionContext,
  sourcePath: string,
  kind: OfficeConvertKind,
  language: () => string = () => 'zh-CN',
): Promise<ConversionResult> {
  const text = localized(language);
  const root = previewRoot(context);
  await mkdir(root, { recursive: true });
  const directory = uniqueDirectory(root);
  await mkdir(directory, { recursive: true });
  const preferred = path.join(directory, `${path.basename(sourcePath, path.extname(sourcePath))}.pdf`);
  let comError = '';
  let libreOfficeError = '';
  try {
    try {
      await convertWithCom(sourcePath, preferred, kind);
      const found = await findConvertedPdf(directory, preferred);
      if (found) return { pdfPath: found, directory };
      comError = text('PowerPoint/Word 未生成有效 PDF', 'PowerPoint/Word produced no valid PDF');
    } catch (reason) {
      comError = reason instanceof Error ? reason.message : String(reason);
    }
    try {
      await convertWithLibreOffice(sourcePath, directory, path.join(directory, 'lo-profile'));
      const found = await findConvertedPdf(directory, preferred);
      if (found) return { pdfPath: found, directory };
      libreOfficeError = text('LibreOffice 未生成有效 PDF', 'LibreOffice produced no valid PDF');
    } catch (reason) {
      libreOfficeError = reason instanceof Error ? reason.message : String(reason);
    }
    throw new Error(text(
      `无法将 ${path.basename(sourcePath)} 转换为 PDF 预览。Office COM：${comError || '不可用'}；LibreOffice：${libreOfficeError || '未安装'}。请安装 Microsoft Office 或 LibreOffice，或先将文件另存为 PDF。`,
      `Cannot convert ${path.basename(sourcePath)} to PDF for preview. Office COM: ${comError || 'unavailable'}; LibreOffice: ${libreOfficeError || 'not installed'}. Install Microsoft Office or LibreOffice, or save the file as PDF first.`,
    ));
  } catch (reason) {
    await cleanupConversion(directory);
    throw reason instanceof Error ? reason : new Error(String(reason));
  }
}
