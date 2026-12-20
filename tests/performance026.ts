// 用途：performance026 的插件宿主／界面验证。
// 仅测试宿主注入计时桥，不进入 VSIX；Provider 与 Webview 使用已安装的发布产物。
import * as vscode from 'vscode';
import {readFileSync,writeFileSync,mkdirSync,readdirSync,statSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import assert from 'node:assert/strict';
export async function run(){
 const root=process.env.MDRE_PERF_ROOT!,temp=process.env.MDRE_PERF_TEMP??path.join(root,'.tmp/release026/plugin'),runs=Number(process.env.MDRE_PERF_RUNS??10);
 const installed=process.env.MDRE_PERF_EXTENSION??path.join(process.env.USERPROFILE!,'.vscode/extensions/laizhuangji0601.MarkFlowAW-vscode-0.2.6');
 const {MDREProvider}=require(path.join(installed,'out/extension.cjs'));
 const values=new Map();const context={extensionUri:vscode.Uri.file(installed),globalStorageUri:vscode.Uri.file(path.join(temp,'storage')),extensionMode:vscode.ExtensionMode.Production,globalState:{get:(key:string,fallback:unknown)=>values.get(key)??fallback,update:async(key:string,value:unknown)=>{values.set(key,value);}}};
 const provider=new MDREProvider(context),prepare=provider.prepare.bind(provider),pending=new Map<string,{resolve:(value:any)=>void;reject:(reason:unknown)=>void;timer:ReturnType<typeof setTimeout>}>(),panels=new Map<string,vscode.WebviewPanel>();
 const fileKey=(file:string)=>file.replace(/\\/g,'/').toLowerCase();
 const send=(key:string,value:unknown)=>{const item=pending.get(key);if(item){clearTimeout(item.timer);pending.delete(key);item.resolve(value);}};
 const wait=(key:string)=>new Promise<any>((resolve,reject)=>{const timer=setTimeout(()=>{pending.delete(key);reject(new Error('插件测量超时：'+key));},120000);pending.set(key,{resolve,reject,timer});});
 provider.prepare=(panel:vscode.WebviewPanel,document:vscode.TextDocument)=>{
   const file=fileKey(document.uri.fsPath);panels.set(file,panel);
   if(process.env.MDRE_PERF_DEBUG)console.log('PERF_PREPARE',file);
   panel.webview.onDidReceiveMessage(message=>{
    if(message.type==='rpc'&&message.command==='__mdre_perf_ready'){message.type='mdre-test-consumed';send('ready:'+file,message.args);}
    if(message.type==='rpc'&&message.command==='__mdre_perf_export'){message.type='mdre-test-consumed';send(message.args.key,message.args);}
   });
   if(process.env.MDRE_PERF_DEBUG)panel.webview.onDidReceiveMessage(message=>console.log('PERF_MESSAGE',message.type,message.command));
   const proxy=new Proxy(panel.webview,{get:(target,key)=>{const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value;},set:(target,key,value)=>{
    if(key==='html'){
     const nonce=/nonce="([^"]+)"/.exec(value)?.[1];assert(nonce);
     const script=`<script nonce="${nonce}">
      async function settled(){await document.fonts.ready;while([...document.querySelectorAll('.diagram-preview')].some(e=>e.textContent==='正在绘制图表…'))await new Promise(r=>requestAnimationFrame(r));const images=[...window.mdre.render.dom.querySelectorAll('img:not(.ProseMirror-separator)')],deadline=performance.now()+10000;while(images.some(image=>!image.getAttribute('src')||!image.complete||!/^(?:data:|https?:)/i.test(image.getAttribute('src')??''))&&performance.now()<deadline)await new Promise(r=>requestAnimationFrame(r));await Promise.all(images.map(image=>image.decode().catch(()=>{})));await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));}
      const timer=setInterval(async()=>{const api=window.mdre,doc=api?.workspace.active;if(!doc?.path||doc.renderRevision!==doc.revision)return;clearInterval(timer);try{await settled();void api.invoke('__mdre_perf_ready',{path:doc.path}).catch(()=>{});}catch(error){void api.invoke('__mdre_perf_ready',{error:String(error)}).catch(()=>{});}},10);
      window.addEventListener('message',async event=>{const message=event.data;if(message.type!=='mdre-perf-export-request')return;try{const start=performance.now(),api=window.mdre;const result=message.kind==='html'?await api.exportHtml(message.path):message.kind==='pdf'?await api.exportPdf(message.path,undefined,'paged'):await api.exportShareCopy(message.path);void api.invoke('__mdre_perf_export',{key:message.key,ms:performance.now()-start,result}).catch(()=>{});}catch(error){void window.mdre.invoke('__mdre_perf_export',{key:message.key,error:String(error)}).catch(()=>{});}});
     </script>`;
     value=value.replace('</head>',script+'</head>');
    }
    return Reflect.set(target,key,value);
   }});
   const wrapped=new Proxy(panel,{get:(target,key)=>{if(key==='webview')return proxy;const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value;}});
   prepare(wrapped,document);
 };
 const registration=vscode.window.registerCustomEditorProvider('mdre.performance026',provider,{webviewOptions:{retainContextWhenHidden:false},supportsMultipleEditorsPerDocument:false});
 const files:string[]=[];const walk=(folder:string)=>{for(const entry of readdirSync(folder,{withFileTypes:true})){const full=path.join(folder,entry.name);if(entry.isDirectory())walk(full);else if(/\.md$/i.test(entry.name))files.push(full);}};walk(path.join(root,'测试文件'));files.sort();
 const rows:any[]=[],errors:string[]=[];const memory=()=>JSON.parse(execFileSync('C:/Program Files/PowerShell/7/pwsh.exe',['-NoLogo','-NoProfile','-File',path.join(temp,'memory.ps1'),'-RootProcess',readFileSync(path.join(temp,'app.pid'),'utf8')],{windowsHide:true,encoding:'utf8'}));
 const open=async(file:string)=>{const ready=wait('ready:'+fileKey(file)),start=performance.now();await vscode.commands.executeCommand('vscode.openWith',vscode.Uri.file(file),'mdre.performance026');const result=await ready;if(result.error)throw new Error(result.error);return performance.now()-start;};
 const close=async(file:string)=>{panels.get(fileKey(file))?.dispose();panels.delete(fileKey(file));await new Promise(resolve=>setTimeout(resolve,150));};
 try{
  for(const [index,file] of files.entries()){
   const samples:any[]=[];
   for(let run=1;run<=runs;run++){
    const row:any={run};
    try{
     row.firstMs=await open(file);row.memory=memory();await close(file);row.secondMs=await open(file);
     for(const [kind,ext] of [['html','html'],['pdf','pdf'],['share','zip']]){
      const output=path.join(temp,'exports',`${index+1}-${run}.${ext}`),key=`${index}-${run}-${kind}`,complete=wait(key);
      await panels.get(fileKey(file))!.webview.postMessage({type:'mdre-perf-export-request',key,kind,path:output});
      const result=await complete;
      if(result.error){row[kind]={ok:false,error:result.error};errors.push(`${file} ${kind} 第 ${run} 次：${result.error}`);continue;}
      row[kind]={ok:true,ms:result.ms,bytes:statSync(output).size};
      if(kind==='html')row[kind].images=(readFileSync(output,'utf8').match(/<img\b/gi)??[]).length;
      if(kind==='share')Object.assign(row[kind],{images:result.result?.images,skipped:result.result?.skipped});
      if(kind==='pdf')Object.assign(row[kind],JSON.parse(execFileSync('D:/DevelopmentEnv/Anaconda3/python.exe',['-c','import fitz,json,sys;d=fitz.open(sys.argv[1]);print(json.dumps({"pages":len(d),"images":sum(len(p.get_image_info()) for p in d)}))',output],{windowsHide:true,encoding:'utf8'})));
     }
     console.log(`插件 ${index+1}/${files.length} 第 ${run}/${runs} 次：${row.firstMs.toFixed(1)} / ${row.secondMs.toFixed(1)} ms`);
    }catch(error){row.error=String(error);errors.push(`${file} 第 ${run} 次：${error}`);}
    await close(file);samples.push(row);
   }
   rows.push({file,bytes:statSync(file).size,rows:samples});writeFileSync(path.join(temp,'raw.json'),JSON.stringify({results:rows,errors},null,2));
  }
  const table=(headers:string[],rows:any[][])=>[headers,headers.map(()=>'---'),...rows].map(row=>'| '+row.map(value=>String(value??'—').replaceAll('|','\\|').replaceAll('\n',' ')).join(' | ')+' |').join('\n');
  const stats=(values:number[])=>{const v=values.filter(Number.isFinite).sort((a,b)=>a-b);if(!v.length)return['—','—','—','—'];return[(v[Math.floor((v.length-1)/2)]+v[Math.ceil((v.length-1)/2)])/2,Math.max(...v),Math.min(...v),v.reduce((a,b)=>a+b,0)/v.length].map(n=>n.toFixed(2));};
  const report=['## VS Code 插件实测补充','',`发布 VSIX 安装目录：${installed}`,'在隔离 VS Code 宿主中注册测试专用自定义编辑器，直接载入已安装发布版本的 Provider 与真实 Webview；计时桥只由测试脚本注入，不进入产品。首次/二次为关闭标签后从 vscode.openWith 到字体、图片、图表完成布局的耗时，不是操作系统冷启动。内存为独立 VS Code 进程树 WorkingSet 合计，包含宿主开销。导出记录实际产品 API 完成时间与落盘体积，PDF 由 PyMuPDF 解析页数和栅格图片绘制次数。',''];
  for(const file of rows)report.push(`### ${path.basename(file.file)}`,'',`文件大小：${file.bytes} 字节`,table(['次','首次 ms','二次 ms','VS Code 合计 MiB','HTML ms/字节/图片','PDF ms/字节/页/图片','ZIP ms/字节/图片'],file.rows.map((r:any)=>[r.run,r.firstMs?.toFixed(2),r.secondMs?.toFixed(2),(r.memory?.totalBytes/1048576).toFixed(2),...['html','pdf','share'].map(k=>r[k]?.ok?[r[k].ms.toFixed(2),r[k].bytes,...(k==='pdf'?[r[k].pages]:[]),r[k].images].join(' / '):r[k]?.error??r.error)])),'',table(['指标','中位数','最大值','最小值','平均值'],[['首次 ms',...stats(file.rows.map((r:any)=>r.firstMs))],['二次 ms',...stats(file.rows.map((r:any)=>r.secondMs))],['内存 MiB',...stats(file.rows.map((r:any)=>r.memory?.totalBytes/1048576))],...['html','pdf','share'].flatMap(k=>[[k+' ms',...stats(file.rows.filter((r:any)=>r[k]?.ok).map((r:any)=>r[k].ms))],[k+' 输出字节',...stats(file.rows.filter((r:any)=>r[k]?.ok).map((r:any)=>r[k].bytes))]])]),'');
  report.push(`插件测量失败项：${errors.length}`,...errors.map(error=>'- '+error));writeFileSync(path.join(temp,'report.md'),report.join('\n'));assert.equal(errors.length,0,errors.join('\n'));
 }finally{registration.dispose();for(const panel of panels.values())panel.dispose();}
}
