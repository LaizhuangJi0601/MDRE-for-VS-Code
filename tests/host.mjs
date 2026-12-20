// 用途：host 的插件宿主／界面验证。
import {createRequire as testRequire} from 'node:module';
const {build}=testRequire(new URL('../../VscodeExtension/package.json',import.meta.url))('esbuild');
import { spawn } from 'node:child_process';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../VscodeExtension');
await mkdir(path.join(root, '.tmp/host'), { recursive: true });
// v0.3.3：真实文件监视器（外部修改同步）需要工作区目录才会投递事件；extensionTests 空窗口
// 里 updateWorkspaceFolders 会被挂起，因此启动时直接指定 --folder-uri。
const workspaceFolder = path.join(root, '.tmp/host/workspace');
await mkdir(workspaceFolder, { recursive: true });
// v0.3.0：使用全新的测试 profile 与扩展目录，避免已安装的旧版 MDRE 与开发路径扩展产生 ID 冲突。
for (const target of [path.join(root, '.tmp/host/profile'), path.join(root, '.tmp/host/extensions')]) {
  for (let attempt = 0; attempt < 6; attempt++) {
    try { await rm(target, { recursive: true, force: true }); break; }
    catch { await new Promise(resolve => setTimeout(resolve, 400)); }
  }
}
await build({ entryPoints: [path.join(root, '../测试脚本/插件/host-suite.ts')], outfile: path.join(root, '.tmp/host/suite.cjs'), bundle: true, platform: 'node', format: 'cjs', external: ['vscode'],plugins:[{name:'pdf-engine',setup(build){build.onResolve({filter:/^\.\/pdf-engine$/},()=>({path:path.join(root,'out/pdf-engine'),external:true}));}}] });
const executable = process.env.MDRE_VSCODE_EXECUTABLE ?? 'D:/Microsoft VS Code/Code.exe';
const environment = { ...process.env };
delete environment.ELECTRON_RUN_AS_NODE;
// 独立测试配置，避免改动用户的工作区、设置和已安装插件。
const child = spawn(executable, [
  '--no-sandbox', '--skip-welcome', '--skip-release-notes', '--disable-workspace-trust',
  `--user-data-dir=${root}/.tmp/host/profile`, `--extensions-dir=${root}/.tmp/host/extensions`,
  `--folder-uri=${pathToFileURL(workspaceFolder).href}`,
  `--extensionDevelopmentPath=${root}`, `--extensionTestsPath=${root}/.tmp/host/suite.cjs`,
], { stdio: 'inherit', windowsHide: true, env: environment });
child.on('error', reason => { console.error(reason); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });
