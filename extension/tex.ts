// v0.3.1：本机完整 TeX Live / MiKTeX 工具链（latexmk + bibtex/biber/makeindex）检测与编译。
// 仅依赖 Node 内置模块与 vscode API；命令 mdre.compileTex / mdre.chooseTexOutputDirectory / mdre.cleanTexArtifacts，
// 同时把 0.3.1 之前的 mdre.* 命令注册为别名。
import * as vscode from 'vscode';
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdir, readFile, unlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { AUX_VIEW_TYPE } from './aux-view';
import { PRODUCT_NAME, configurationValue, id, registerCommandWithAliases } from './brand';

export type TexEngine = 'xelatex' | 'lualatex' | 'pdflatex';
export type TexOrchestrator = 'latexmk' | 'multi-pass';

export interface TexEngineInfo {
  engine: TexEngine;
  executable: string;
}

export interface TexToolchain {
  latexmk: string | null;
  bibtex: string | null;
  biber: string | null;
  makeindex: string | null;
}

export interface TexCompileResult {
  success: boolean;
  pdfPath: string | null;
  log: string;
  engine: TexEngine | null;
  /** latexmk 优先；没有 latexmk 时使用直接引擎多遍。 */
  orchestrator: TexOrchestrator | null;
  /** 编排器实际执行的引擎遍数（latexmk 取日志中的最大 Run number）。 */
  passes: number;
  durationMs: number;
}

export interface TexCompileOptions {
  timeoutMs?: number;
  /** 显式指定引擎信息；null 表示不检测引擎（用于错误分支）。 */
  engineInfo?: TexEngineInfo | null;
  /** 显式指定 latexmk 路径；null 表示强制走回退多遍流程。 */
  latexmkPath?: string | null;
  /** 显式指定工具链（缺省探测）。 */
  toolchain?: Partial<TexToolchain>;
  /** 配置的输出目录；空则使用 buildRoot/tex-build/<hash>。相对路径按源文件目录解析。 */
  outputDirectory?: string | null;
  /** 配置的引擎；auto 时使用 % !TEX program 或自动探测。 */
  engine?: 'auto' | TexEngine;
  shellEscape?: boolean;
}

export interface TexMagicComments {
  program?: TexEngine;
  root?: string;
}

export interface TexTarget {
  /** 调用时传入的文件。 */
  requestedPath: string;
  /** 实际编译的根文件（% !TEX root 生效时不同）。 */
  sourcePath: string;
  program?: TexEngine;
}

const ENGINE_ORDER: TexEngine[] = ['xelatex', 'lualatex', 'pdflatex'];
const TEX_EXTENSIONS = new Set(['.tex', '.latex']);
const DEFAULT_TIMEOUT_MS = 300_000;
const MAX_PASSES = 3;
/** 清理命令保留 .pdf/.log，删除以下中间产物。 */
export const TEX_ARTIFACT_SUFFIXES = [
  'aux', 'bbl', 'blg', 'fls', 'fdb_latexmk', 'xdv', 'out', 'toc', 'lof', 'lot', 'nav', 'snm', 'vrb',
  'idx', 'ilg', 'ind', 'bcf', 'run.xml', 'synctex.gz',
] as const;

const ui = (zh: string, en: string): string =>
  (vscode.env.language || '').toLowerCase().startsWith('zh') ? zh : en;

// ── 工具探测 ──────────────────────────────────────────────────────────────
/** 候选目录：PATH、TeX Live（C/D/E:\texlive\<年份>\bin\windows）与常见 MiKTeX 安装位置。 */
export function texSearchDirectories(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform): string[] {
  const directories: string[] = [];
  const add = (directory: string | null | undefined) => {
    if (directory && !directories.includes(directory)) directories.push(directory);
  };
  for (const entry of String(env.PATH ?? env.Path ?? '').split(path.delimiter)) add(entry);
  if (platform === 'win32') {
    for (const drive of ['C', 'D', 'E']) {
      const root = `${drive}:\\texlive`;
      let years: string[] = [];
      try {
        years = readdirSync(root, { withFileTypes: true })
          .filter(entry => entry.isDirectory() && /^\d{4}$/.test(entry.name))
          .map(entry => entry.name)
          .sort()
          .reverse();
      } catch { continue; }
      for (const year of years) add(path.join(root, year, 'bin', 'windows'));
    }
    for (const base of [env.LOCALAPPDATA, env.APPDATA]) {
      if (base) add(path.join(base, 'Programs', 'MiKTeX', 'miktex', 'bin', 'x64'));
    }
    for (const base of [env.ProgramFiles, env['ProgramFiles(x86)'], 'C:\\Program Files']) {
      if (base) add(path.join(base, 'MiKTeX', 'miktex', 'bin', 'x64'));
    }
  } else {
    for (const directory of ['/Library/TeX/texbin', '/usr/local/bin', '/usr/bin', '/opt/homebrew/bin']) add(directory);
  }
  return directories;
}

/** 在候选目录中查找某个 TeX 工具（不带扩展名，Windows 自动补 .exe）。 */
export function findTexExecutable(name: string, env: NodeJS.ProcessEnv = process.env, platform: string = process.platform): string | null {
  const suffix = platform === 'win32' ? '.exe' : '';
  for (const directory of texSearchDirectories(env, platform)) {
    const executable = path.join(directory, name + suffix);
    if (existsSync(executable)) return executable;
  }
  return null;
}

/** 引擎优先 xelatex → lualatex → pdflatex。 */
export function findTexEngine(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform): TexEngineInfo | null {
  for (const engine of ENGINE_ORDER) {
    const executable = findTexExecutable(engine, env, platform);
    if (executable) return { engine, executable };
  }
  return null;
}

/** 探测 latexmk / bibtex / biber / makeindex（缺失为 null）。 */
export function findTexToolchain(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform): TexToolchain {
  return {
    latexmk: findTexExecutable('latexmk', env, platform),
    bibtex: findTexExecutable('bibtex', env, platform),
    biber: findTexExecutable('biber', env, platform),
    makeindex: findTexExecutable('makeindex', env, platform),
  };
}

/** 按配置/魔法注释选择引擎；auto 时退回自动探测顺序。 */
export function resolveTexEngine(engine: 'auto' | TexEngine | undefined, magicProgram: TexEngine | undefined): TexEngineInfo | null {
  const requested = engine && engine !== 'auto' ? engine : magicProgram;
  if (requested) {
    const executable = findTexExecutable(requested);
    return executable ? { engine: requested, executable } : null;
  }
  return findTexEngine();
}

// ── % !TEX program / % !TEX root ─────────────────────────────────────────
/** 读取前 40 行中的 `% !TEX program` / `% !TEX root` 指令。 */
export function readTexMagicComments(sourcePath: string): TexMagicComments {
  let text: string;
  try { text = readFileSync(sourcePath, 'utf8'); } catch { return {}; }
  const directive = (key: string): string | undefined => {
    const pattern = new RegExp(`^\\s*%\\s*!\\s*TEX\\s+${key}\\s*=\\s*(.+?)\\s*$`, 'i');
    for (const line of text.split(/\r?\n/).slice(0, 40)) {
      const match = pattern.exec(line);
      if (match) return match[1].replace(/^["']|["']$/g, '').trim();
    }
    return undefined;
  };
  const rawProgram = directive('program')?.toLowerCase();
  const program = rawProgram === 'xelatex' || rawProgram === 'lualatex' || rawProgram === 'pdflatex' ? rawProgram : undefined;
  const rawRoot = directive('root');
  const root = rawRoot ? path.resolve(path.dirname(sourcePath), rawRoot) : undefined;
  return {
    ...(program ? { program } : {}),
    ...(root ? { root } : {}),
  };
}

/** 解析实际编译的根文件：`% !TEX root` 指向存在的 .tex 时编译根文件，并继承根文件的 program。 */
export function resolveTexTarget(texPath: string): TexTarget {
  const requestedPath = path.resolve(texPath);
  const magic = readTexMagicComments(requestedPath);
  if (magic.root && magic.root !== requestedPath && existsSync(magic.root) && TEX_EXTENSIONS.has(path.extname(magic.root).toLowerCase())) {
    const rootMagic = readTexMagicComments(magic.root);
    return { requestedPath, sourcePath: magic.root, ...(rootMagic.program ?? magic.program ? { program: rootMagic.program ?? magic.program } : {}) };
  }
  return { requestedPath, sourcePath: requestedPath, ...(magic.program ? { program: magic.program } : {}) };
}

// ── 输出目录 ──────────────────────────────────────────────────────────────
/** 默认输出目录：globalStorageUri/tex-build/<sha256(根文件路径) 前 16 位>。 */
export function texBuildDirectory(buildRoot: string, texPath: string): string {
  const hash = createHash('sha256').update(path.resolve(texPath)).digest('hex').slice(0, 16);
  return path.join(buildRoot, 'tex-build', hash);
}

/** 解析实际输出目录：配置为空用默认哈希目录；相对路径按源文件目录解析。 */
export function resolveTexOutputDirectory(buildRoot: string, sourcePath: string, configured?: string | null): string {
  const value = (configured ?? '').trim();
  if (!value) return texBuildDirectory(buildRoot, sourcePath);
  return path.isAbsolute(value) ? path.resolve(value) : path.resolve(path.dirname(sourcePath), value);
}

// ── 进程执行 ─────────────────────────────────────────────────────────────
interface ProcessOutcome {
  code: number | null;
  output: string;
  timedOut: boolean;
}

function childEnvironment(executables: (string | null | undefined)[]): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = { ...process.env };
  const pathKey = Object.keys(environment).find(key => key.toLowerCase() === 'path') ?? 'PATH';
  const directories: string[] = [];
  for (const executable of executables) {
    if (!executable) continue;
    const directory = path.dirname(executable);
    if (!directories.includes(directory)) directories.push(directory);
  }
  if (directories.length) environment[pathKey] = `${directories.join(path.delimiter)}${path.delimiter}${environment[pathKey] ?? ''}`;
  return environment;
}

function runProcess(executable: string, args: string[], cwd: string, timeoutMs: number, env: NodeJS.ProcessEnv): Promise<ProcessOutcome> {
  return new Promise(resolve => {
    const chunks: Buffer[] = [];
    let timedOut = false;
    let settled = false;
    let child: ReturnType<typeof spawn>;
    const finish = (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, output: Buffer.concat(chunks).toString('utf8'), timedOut });
    };
    try {
      child = spawn(executable, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env });
    } catch (reason) {
      resolve({ code: -1, output: reason instanceof Error ? reason.message : String(reason), timedOut: false });
      return;
    }
    const timer = setTimeout(() => {
      timedOut = true;
      chunks.push(Buffer.from(`\n[${PRODUCT_NAME}] timeout after ${timeoutMs} ms; terminating ${path.basename(executable)}.\n`));
      child.kill();
    }, timeoutMs);
    timer.unref?.();
    child.stdout?.on('data', chunk => chunks.push(Buffer.from(chunk)));
    child.stderr?.on('data', chunk => chunks.push(Buffer.from(chunk)));
    child.on('error', reason => {
      chunks.push(Buffer.from(`\n[${PRODUCT_NAME}] ${reason instanceof Error ? reason.message : String(reason)}\n`));
      finish(-1);
    });
    child.on('close', code => finish(code));
  });
}

async function isPdfFile(file: string): Promise<boolean> {
  try { return (await readFile(file)).subarray(0, 5).toString('latin1') === '%PDF-'; } catch { return false; }
}

function latexmkEngineFlag(engine: TexEngine): string {
  if (engine === 'xelatex') return '-xelatex';
  if (engine === 'lualatex') return '-lualatex';
  return '-pdf';
}

// 有些论文把模板与 figures 放在源文件上层目录并从那里编译；若类文件或第一张图片能在
// 某个祖先目录找到，就把该目录作为工作目录（与桌面版行为一致）。
export function resolveTexWorkdir(rootPath: string): string {
  const fallback = path.dirname(rootPath);
  let head = '';
  try { head = readFileSync(rootPath, 'utf8').slice(0, 64 * 1024); } catch { return fallback; }
  const classMatch = head.match(/\\documentclass\s*(?:\[[^\]]*\])?\s*\{([^}]+)\}/);
  const graphicMatch = head.match(/\\includegraphics\s*(?:\[[^\]]*\])?\s*\{([^}]+)\}/);
  const classValue = classMatch?.[1]?.trim();
  const classPath = classValue && (classValue.includes('/') || classValue.includes('\\') || /\.cls$/i.test(classValue))
    ? (/\.cls$/i.test(classValue) ? classValue : `${classValue}.cls`) : null;
  const graphicPath = graphicMatch?.[1]?.trim() || null;
  let directory = fallback;
  for (let depth = 0; depth < 8; depth++) {
    if (classPath && existsSync(path.join(directory, classPath))) return directory;
    if (graphicPath && existsSync(path.join(directory, graphicPath))) return directory;
    const parent = path.dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  return fallback;
}

function missingEngineLog(): string {
  const directories = texSearchDirectories().slice(0, 8);
  return [
    ui('未找到本机 TeX 引擎（xelatex/lualatex/pdflatex）。请安装 TeX Live 或 MiKTeX。', 'No local TeX engine found (xelatex/lualatex/pdflatex). Install TeX Live or MiKTeX.'),
    ...directories.map(directory => `  searched: ${directory}`),
  ].join('\n');
}

// ── 编译 ──────────────────────────────────────────────────────────────────
export async function compileTex(texPath: string, buildRoot: string, options: TexCompileOptions = {}): Promise<TexCompileResult> {
  const started = Date.now();
  const base: TexCompileResult = { success: false, pdfPath: null, log: '', engine: null, orchestrator: null, passes: 0, durationMs: 0 };
  const fail = (log: string, extra: Partial<TexCompileResult> = {}): TexCompileResult => ({ ...base, log, durationMs: Date.now() - started, ...extra });
  if (!path.isAbsolute(texPath) || !TEX_EXTENSIONS.has(path.extname(texPath).toLowerCase())) {
    return fail(ui('需要绝对 .tex 文件路径。', 'An absolute .tex file path is required.'));
  }
  if (!existsSync(texPath)) return fail(ui('TeX 源文件不存在。', 'The TeX source file does not exist.'));
  const target = resolveTexTarget(texPath);
  const workdir = resolveTexWorkdir(target.sourcePath);
  const outputDirectory = resolveTexOutputDirectory(buildRoot, target.sourcePath, options.outputDirectory);
  await mkdir(outputDirectory, { recursive: true });
  const engineInfo = options.engineInfo !== undefined ? options.engineInfo : resolveTexEngine(options.engine, target.program);
  if (!engineInfo) return fail(missingEngineLog());
  const detected = options.toolchain !== undefined ? { ...findTexToolchain(), ...options.toolchain } : findTexToolchain();
  if (options.latexmkPath !== undefined) detected.latexmk = options.latexmkPath;
  const env = childEnvironment([engineInfo.executable, detected.latexmk, detected.bibtex, detected.biber, detected.makeindex]);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const baseName = path.basename(target.sourcePath, path.extname(target.sourcePath));
  const pdfPath = path.join(outputDirectory, `${baseName}.pdf`);
  const shellEscape = options.shellEscape === true;

  // 首选 latexmk：自动处理多遍、bibtex/biber、makeindex 以及 xdvipdfmx。
  if (detected.latexmk) {
    const args = [
      latexmkEngineFlag(engineInfo.engine),
      '-interaction=nonstopmode',
      '-halt-on-error',
      '-file-line-error',
      `-outdir=${outputDirectory}`,
      ...(shellEscape ? ['-shell-escape'] : []),
      target.sourcePath,
    ];
    const run = await runProcess(detected.latexmk, args, workdir, timeoutMs, env);
    const log = `$ ${path.basename(detected.latexmk)} ${args.join(' ')}\n${run.output}`.trim();
    const success = run.code === 0 && !run.timedOut && await isPdfFile(pdfPath);
    const runs = [...run.output.matchAll(/Run number (\d+) of rule/g)].map(match => Number(match[1]));
    const passes = runs.length ? Math.max(...runs) : (run.code === 0 ? 1 : 0);
    return {
      success,
      pdfPath: success ? pdfPath : null,
      log,
      engine: engineInfo.engine,
      orchestrator: 'latexmk',
      passes,
      durationMs: Date.now() - started,
    };
  }

  // 回退：直接引擎多遍（最多 3 遍），按需运行 bibtex / biber / makeindex。
  const source = (() => { try { return readFileSync(target.sourcePath, 'utf8'); } catch { return ''; } })();
  const needsBibtex = /\\bibliography\s*\{/.test(source);
  const needsBiber = /\\addbibresource\s*[\[{]/.test(source);
  const needsMakeindex = /\\makeindex\b/.test(source) && /\\printindex\b/.test(source);
  const logs: string[] = [];
  let passes = 0;
  let ranBibtex = false;
  let ranBiber = false;
  let ranMakeindex = false;
  for (let pass = 1; pass <= MAX_PASSES; pass++) {
    const args = [
      '-interaction=nonstopmode',
      '-halt-on-error',
      '-file-line-error',
      ...(shellEscape ? ['-shell-escape'] : []),
      `-output-directory=${outputDirectory}`,
      target.sourcePath,
    ];
    const run = await runProcess(engineInfo.executable, args, workdir, timeoutMs, env);
    passes = pass;
    logs.push(`--- ${engineInfo.engine} pass ${pass} (exit ${run.code}) ---\n${run.output}`);
    if (run.timedOut || run.code !== 0) break;
    let rerun = false;
    if (pass === 1 && needsBibtex && !ranBibtex && detected.bibtex) {
      const bibtex = await runProcess(detected.bibtex, [baseName], outputDirectory, timeoutMs, env);
      logs.push(`--- bibtex (exit ${bibtex.code}) ---\n${bibtex.output}`);
      ranBibtex = true;
      rerun = true;
    }
    if (pass === 1 && needsBiber && !ranBiber && detected.biber) {
      const biber = await runProcess(detected.biber, [baseName], outputDirectory, timeoutMs, env);
      logs.push(`--- biber (exit ${biber.code}) ---\n${biber.output}`);
      ranBiber = true;
      rerun = true;
    }
    if (!ranMakeindex && needsMakeindex && detected.makeindex && existsSync(path.join(outputDirectory, `${baseName}.idx`))) {
      const makeindex = await runProcess(detected.makeindex, [`${baseName}.idx`], outputDirectory, timeoutMs, env);
      logs.push(`--- makeindex (exit ${makeindex.code}) ---\n${makeindex.output}`);
      ranMakeindex = true;
      rerun = true;
    }
    const combined = run.output;
    rerun = rerun || /Rerun to get|Please \(re\)run|There were undefined (references|citations)|Label\(s\) may have changed/i.test(combined);
    if (!rerun || pass === MAX_PASSES) break;
  }
  const success = await isPdfFile(pdfPath);
  return {
    success,
    pdfPath: success ? pdfPath : null,
    log: logs.join('\n'),
    engine: engineInfo.engine,
    orchestrator: 'multi-pass',
    passes,
    durationMs: Date.now() - started,
  };
}

// ── 清理 ──────────────────────────────────────────────────────────────────
/** 删除当前 tex（解析 % !TEX root 后）对应的中间产物，保留 .pdf/.log。 */
export async function cleanTexArtifacts(texPath: string, buildRoot: string, configuredOutputDirectory?: string | null): Promise<{ outputDirectory: string; deleted: string[] }> {
  const target = resolveTexTarget(texPath);
  const outputDirectory = resolveTexOutputDirectory(buildRoot, target.sourcePath, configuredOutputDirectory);
  const baseName = path.basename(target.sourcePath, path.extname(target.sourcePath));
  const deleted: string[] = [];
  for (const suffix of TEX_ARTIFACT_SUFFIXES) {
    const file = path.join(outputDirectory, `${baseName}.${suffix}`);
    try {
      await unlink(file);
      deleted.push(path.basename(file));
    } catch (reason) {
      if ((reason as NodeJS.ErrnoException)?.code !== 'ENOENT') continue;
    }
  }
  return { outputDirectory, deleted };
}

// ── 配置与命令 ────────────────────────────────────────────────────────────
export interface TexConfiguration {
  outputDirectory: string;
  engine: 'auto' | TexEngine;
  shellEscape: boolean;
}

function readTexConfiguration(): TexConfiguration {
  // 新键 mdre.tex.*；未显式设置时回退到 0.3.1 之前的 mdre.tex.*。
  const rawEngine = configurationValue<string>('tex', 'engine', 'auto');
  const engine: 'auto' | TexEngine = rawEngine === 'xelatex' || rawEngine === 'lualatex' || rawEngine === 'pdflatex' ? rawEngine : 'auto';
  return {
    outputDirectory: String(configurationValue<string>('tex', 'outputDirectory', '') ?? '').trim(),
    engine,
    shellEscape: configurationValue<boolean>('tex', 'shellEscape', false) === true,
  };
}

function activeTexDocument(): vscode.TextDocument | null {
  const document = vscode.window.activeTextEditor?.document;
  if (!document || !TEX_EXTENSIONS.has(path.extname(document.uri.fsPath).toLowerCase())) return null;
  return document;
}

function firstMeaningfulLine(log: string): string {
  const lines = log.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const match = lines.find(line => /^!|error|Error|:\d+:/.test(line));
  return (match ?? lines[0] ?? '').slice(0, 240);
}

/** 注册 TeX 命令：编译、选择输出目录、清理中间产物（错误日志写入 OutputChannel「MDRE TeX」）。 */
export function registerTexCommands(context: vscode.ExtensionContext): vscode.Disposable[] {
  const channel = vscode.window.createOutputChannel(`${PRODUCT_NAME} TeX`);
  const buildRoot = context.globalStorageUri.fsPath;

  const compile = registerCommandWithAliases('compileTex', async (): Promise<TexCompileResult | null> => {
    const document = activeTexDocument();
    if (!document) {
      void vscode.window.showErrorMessage(ui('请先打开要编译的 .tex 文件。', 'Open a .tex file before compiling.'));
      return null;
    }
    if (document.isDirty && !(await document.save())) {
      void vscode.window.showErrorMessage(ui('保存 .tex 文件失败，未开始编译。', 'Could not save the .tex file; compilation was not started.'));
      return null;
    }
    const configuration = readTexConfiguration();
    const result = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: ui(`${PRODUCT_NAME}：正在编译 TeX`, `${PRODUCT_NAME}: Compiling TeX`), cancellable: false },
      () => compileTex(document.uri.fsPath, buildRoot, {
        outputDirectory: configuration.outputDirectory,
        engine: configuration.engine,
        shellEscape: configuration.shellEscape,
      }),
    );
    channel.appendLine(`[${new Date().toLocaleString()}] ${document.uri.fsPath} -> ${result.engine ?? 'no-engine'} / ${result.orchestrator ?? 'none'} (${result.success ? 'ok' : 'failed'}, ${result.passes} pass(es), ${result.durationMs} ms)`);
    channel.appendLine(result.log);
    if (!result.success) {
      channel.show(true);
      void vscode.window.showErrorMessage(ui(`TeX 编译失败：${firstMeaningfulLine(result.log)}`, `TeX compilation failed: ${firstMeaningfulLine(result.log)}`));
      return result;
    }
    const pdfUri = vscode.Uri.file(result.pdfPath!);
    channel.appendLine(`PDF: ${result.pdfPath}`);
    try {
      await vscode.commands.executeCommand('vscode.openWith', pdfUri, AUX_VIEW_TYPE, { viewColumn: vscode.ViewColumn.Beside, preview: false });
    } catch {
      await vscode.commands.executeCommand('vscode.openWith', pdfUri, AUX_VIEW_TYPE);
    }
    void vscode.window.showInformationMessage(ui(`TeX 编译完成：${path.basename(result.pdfPath!)}`, `TeX compiled: ${path.basename(result.pdfPath!)}`));
    return result;
  });

  const chooseOutputDirectory = registerCommandWithAliases('chooseTexOutputDirectory', async (): Promise<string | null> => {
    const picked = await vscode.window.showOpenDialog({
      canSelectFiles: false,
      canSelectFolders: true,
      canSelectMany: false,
      title: ui('选择 TeX 输出目录', 'Choose the TeX output directory'),
      openLabel: ui('使用此目录', 'Use this directory'),
    });
    if (!picked?.[0]) return null;
    await vscode.workspace.getConfiguration(id('tex')).update('outputDirectory', picked[0].fsPath, vscode.ConfigurationTarget.Global);
    void vscode.window.showInformationMessage(ui(`TeX 输出目录已设置为：${picked[0].fsPath}`, `TeX output directory set to: ${picked[0].fsPath}`));
    return picked[0].fsPath;
  });

  const cleanArtifacts = registerCommandWithAliases('cleanTexArtifacts', async (): Promise<{ outputDirectory: string; deleted: string[] } | null> => {
    const document = activeTexDocument();
    if (!document) {
      void vscode.window.showErrorMessage(ui('请先打开对应的 .tex 文件。', 'Open the matching .tex file first.'));
      return null;
    }
    const configuration = readTexConfiguration();
    const result = await cleanTexArtifacts(document.uri.fsPath, buildRoot, configuration.outputDirectory);
    channel.appendLine(`[${new Date().toLocaleString()}] clean ${result.outputDirectory}: ${result.deleted.length} file(s) removed`);
    for (const file of result.deleted) channel.appendLine(`  ${file}`);
    void vscode.window.showInformationMessage(ui(`已清理 ${result.deleted.length} 个 TeX 中间文件（保留 PDF 与日志）。`, `Removed ${result.deleted.length} TeX intermediate file(s) (PDF and log kept).`));
    return result;
  });

  return [channel, ...compile, ...chooseOutputDirectory, ...cleanArtifacts];
}
