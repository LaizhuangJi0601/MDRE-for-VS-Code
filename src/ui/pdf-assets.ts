import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PdfAssetUrls } from '../pdf';

// v0.3.0：pdf.js 运行时资源地址。
// worker 由 Vite 以带哈希的静态资源输出；cmaps 与标准字体由 scripts/pdf-assets.mjs 在构建时复制到
// dist/pdfjs/（桌面）或 VscodeExtension/dist/webview/pdfjs/（插件），这里按脚本自身地址解析。
//
// v0.3.2：不能再用 document.baseURI 定位 pdfjs 目录。VS Code 的 webview 文档运行在
// vscode-webview:// 源上（iframe 地址是 dist/webview/index.html），而扩展资源由
// https://*.vscode-cdn.net 提供。按 document.baseURI 拼出的 pdfjs/cmaps/ 会落到
// vscode-webview://…/pdfjs/cmaps/，请求返回 403，CJK 字体与标准字体全部加载失败。
// 脚本自身的 URL（import.meta.url）在两种宿主里都位于 assets/ 下，回退两级得到的
// 就是 viewer 根目录：桌面为 dist/，插件为 dist/webview/。
const moduleUrl = import.meta.url;
const viewerRoot = new URL('../', new URL('.', moduleUrl));
const assetDirectory = (name: string): string => new URL(name, viewerRoot).href;

// v0.3.2：VS Code webview 里的 pdf.js worker 无法按 URL 直接启动。
// 文档源是 vscode-webview://，worker 资源在 https://*.vscode-cdn.net，属于跨源；
// `new Worker(资源 URL)` 抛 SecurityError，pdf.js 会退回“blob worker 内动态 import 资源 URL”
// 的兜底，而该 import 在 webview 里永远不结束，文档加载停在“正在载入 PDF 100%”。
// 因此把 worker 源码抓回文档线程，用 blob 启动真实 worker 交给 pdf.js。
function isVSCodeWebview(): boolean {
  // 只依赖窗口协议，桌面（tauri/http）与普通浏览器不受影响。
  return typeof location !== 'undefined' && location.protocol === 'vscode-webview:';
}
let workerSource: Promise<string> | null = null;
async function readWorkerSource(): Promise<string> {
  // 一个 webview 只服务一个文档标签；源码抓取一次即可，重建 worker 时复用。
  workerSource ??= fetch(workerUrl).then(response => {
    if (!response.ok) throw new Error(`pdf.js worker ${response.status} ${response.statusText}`);
    return response.text();
  });
  return workerSource;
}
async function createWorker(): Promise<Worker | null> {
  if (!isVSCodeWebview()) return null;
  const source = await readWorkerSource();
  const objectUrl = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  const worker = new Worker(objectUrl, { type: 'module' });
  // worker 收到第一条消息时脚本必然已加载完成，此时可安全释放 blob。
  worker.addEventListener('message', () => URL.revokeObjectURL(objectUrl), { once: true });
  return worker;
}

export function pdfAssetUrls(): PdfAssetUrls {
  return {
    worker: workerUrl,
    cMap: assetDirectory('pdfjs/cmaps/'),
    standardFonts: assetDirectory('pdfjs/standard_fonts/'),
    createWorker,
  };
}
