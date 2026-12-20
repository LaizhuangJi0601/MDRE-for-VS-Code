import { invoke, isTauri } from '@tauri-apps/api/core';
import { icon } from './icons';
import { contextMenu } from './context-menu';

type Entry = { name: string; path: string; directory: boolean; editable: boolean; icon: string | null };
type FolderMenuTarget = { entry: Entry | null; wrapper: HTMLElement; container: HTMLElement };
export function setupFiles(options: { open: (path: string) => Promise<unknown>; activate: (id: string) => void; fail: (reason: unknown) => void; reveal: () => void; opened: (path: string) => Promise<void>; changed: () => void; sendToAi?: (path: string, directory: boolean) => void }) {
  const list = document.getElementById('file-list')!, pathLabel = document.getElementById('folder-path')!;
  const files = document.getElementById('files-view')!, outline = document.getElementById('outline-view')!;
  const fileTab = document.getElementById('sidebar-files')!, outlineTab = document.getElementById('sidebar-outline')!;
  let root: string | null = null, loading = 0;
  const expanded=new Set<string>();
  const treeMenu = contextMenu('file-tree-menu');
  const select = (showFiles: boolean) => {
    files.hidden = !showFiles; outline.hidden = showFiles;
    fileTab.setAttribute('aria-selected', String(showFiles)); outlineTab.setAttribute('aria-selected', String(!showFiles));
    options.changed();
  };
  fileTab.onclick = () => select(true); outlineTab.onclick = () => select(false);
  const copyText = async (text: string) => {
    try { await navigator.clipboard.writeText(text); }
    catch { const input = document.createElement('textarea'); input.value = text; input.style.position = 'fixed'; input.style.opacity = '0'; document.body.append(input); input.select(); document.execCommand('copy'); input.remove(); }
  };
  const invalidName = (value: string) => !value.trim() || /[\\/:*?"<>|]/.test(value) || value === '.' || value === '..';
  // 就地输入：用于重命名与新建文件/文件夹，Enter 提交、Esc 取消、失焦取消。
  function inlineInput(container: HTMLElement, initial: string, commit: (value: string) => Promise<void>, settings: { file?: boolean; onCancel?: () => void } = {}) {
    const input = document.createElement('input');
    input.className = 'file-inline-input'; input.value = initial; input.type = 'text'; input.spellcheck = false;
    const finish = async (accept: boolean) => {
      if (!accept) { input.remove(); settings.onCancel?.(); return; }
      const value = input.value.trim();
      if (invalidName(value)) { input.setAttribute('aria-invalid', 'true'); input.focus(); return; }
      input.disabled = true;
      try { await commit(value); input.remove(); } catch (reason) { input.disabled = false; input.setAttribute('aria-invalid', 'true'); options.fail(reason); input.focus(); }
    };
    input.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.key === 'Enter') { event.preventDefault(); void finish(true); }
      else if (event.key === 'Escape') { event.preventDefault(); void finish(false); }
    });
    input.addEventListener('blur', () => { if (!input.disabled) void finish(false); });
    container.append(input); input.focus();
    const dot = initial.lastIndexOf('.');
    input.setSelectionRange(0, !settings.file && dot > 0 ? dot : initial.length);
  }
  // 0.3.2 修复：目录树先在游离的临时 div 中构建、再搬进 #file-list，
  // 行菜单捕获的 container 可能是那个游离节点，内联输入框会插到不可见的 DOM 里，
  // 表现为“新建文件 / 新建文件夹”点了没反应。这里在操作时按当前挂载状态重新解析容器：
  // 根目录用 #file-list；文件夹内新建先展开该文件夹，把输入框放进它的子目录区域。
  async function createContainer(entry: Entry | null): Promise<HTMLElement> {
    if (!entry?.directory) return list;
    const findNested = () => {
      const row = [...list.querySelectorAll<HTMLButtonElement>('.folder-row')].find(item => item.dataset.path === entry.path);
      return row?.parentElement?.querySelector<HTMLElement>(':scope > .file-children') ?? null;
    };
    if (!expanded.has(entry.path)) expanded.add(entry.path);
    const nested = findNested();
    if (!nested || nested.hidden) {
      // 展开状态变化后整树刷新；刷新完成后该文件夹的子目录区域一定已加载并可见。
      await openFolder(root!, false, true);
      return findNested() ?? list;
    }
    return nested;
  }
  // 新建完成后把新条目滚动到可见范围，避免条目落在当前滚动位置之外。
  function revealPath(path: string) {
    list.querySelector<HTMLButtonElement>(`.file-row[data-path="${CSS.escape(path)}"]`)?.scrollIntoView({ block: 'nearest' });
  }
  async function createEntry(entry: Entry | null, isDir: boolean) {
    if (!root) return;
    const parent = entry?.directory ? entry.path : root;
    const container = await createContainer(entry);
    const initial = isDir ? '新建文件夹' : '新建文档.md';
    inlineInput(container, initial, async value => {
      const path = await invoke<string>('create_entry', { parent, name: value, isDir });
      if (parent !== root) expanded.add(parent);
      await openFolder(root!, false, true);
      revealPath(path);
      if (!isDir) await options.open(path);
    }, { file: !isDir });
  }
  function renameEntry(target: FolderMenuTarget) {
    if (!target.entry) return;
    const row = target.wrapper.querySelector<HTMLButtonElement>(':scope > .file-row');
    if (!row) return;
    row.hidden = true;
    inlineInput(target.wrapper, target.entry.name, async value => {
      if (value === target.entry!.name) { row.hidden = false; return; }
      const path = await invoke<string>('rename_entry', { path: target.entry!.path, newName: value });
      if (target.entry!.directory) {
        const prefix = target.entry!.path;
        for (const key of [...expanded]) if (key === prefix || key.startsWith(prefix + '\\') || key.startsWith(prefix + '/')) { expanded.delete(key); expanded.add(path + key.slice(prefix.length)); }
      }
      await openFolder(root!, false, true);
    }, { file: !target.entry.directory, onCancel: () => { row.hidden = false; } });
  }
  async function expandAll() { for (const folder of [...list.querySelectorAll<HTMLButtonElement>('.folder-row')]) folder.click(); }
  function collapseAll() { expanded.clear(); if (root) void openFolder(root, false, true).catch(options.fail); }
  function openMenu(target: FolderMenuTarget, x: number, y: number) {
    const entry = target.entry;
    const items = entry && !entry.directory ? [
      { id: 'open', label: '打开', icon: 'paper' as const, run: () => { void options.open(entry.path).catch(options.fail); } },
      { id: 'rename', label: '重命名', icon: 'inlineCode' as const, run: () => renameEntry(target) },
      { id: 'copy-path', label: '复制文件路径', icon: 'copy' as const, run: () => { void copyText(entry.path); } },
      { id: 'copy-name', label: '复制文件名称', icon: 'copy' as const, run: () => { void copyText(entry.name); } },
      { id: 'reveal', label: '在资源管理器中显示', icon: 'openFolder' as const, run: () => { void invoke('reveal_entry', { path: entry.path }).catch(options.fail); } },
      ...(options.sendToAi ? [{ id: 'send-ai', label: '发送给 AI', icon: 'sparkle' as const, run: () => { options.sendToAi?.(entry.path, false); } }] : []),
    ] : [
      { id: 'new-file', label: '新建文件', icon: 'plus' as const, run: () => { void createEntry(entry, false); } },
      { id: 'new-folder', label: '新建文件夹', icon: 'openFolder' as const, run: () => { void createEntry(entry, true); } },
      ...(entry ? [
        { id: 'rename', label: '重命名', icon: 'inlineCode' as const, run: () => renameEntry(target) },
        { id: 'copy-path', label: '复制文件夹路径', icon: 'copy' as const, run: () => { void copyText(entry.path); } },
        { id: 'copy-name', label: '复制文件夹名称', icon: 'copy' as const, run: () => { void copyText(entry.name); } },
        { id: 'reveal', label: '在资源管理器中显示', icon: 'openFolder' as const, run: () => { void invoke('reveal_entry', { path: entry.path }).catch(options.fail); } },
        ...(options.sendToAi ? [{ id: 'send-ai', label: '发送给 AI', icon: 'sparkle' as const, run: () => { options.sendToAi?.(entry.path, true); } }] : []),
      ] : []),
      { id: 'expand-all', label: '全部展开', icon: 'chevronDown' as const, run: () => { void expandAll(); } },
      { id: 'collapse-all', label: '全部折叠', icon: 'chevronUp' as const, run: collapseAll },
    ];
    treeMenu.open(items, x, y);
  }
  // progressive：直接向真实容器分批挂载（首次打开/切换文件夹、用户展开文件夹），每 256 项让出主线程；
  // 默认仍先在游离容器构建完成后原子替换（同目录刷新、恢复已展开的子目录）。
  // active：渐进请求的失效判断，切换/刷新后过期批次不再写入真实列表。
  async function children(path: string, container: HTMLElement, progressive = false, active?: () => boolean) {
    const entries = await invoke<Entry[]>('list_directory', { path });
    if (active && !active()) return;
    if (progressive) container.replaceChildren();
    const nodes: HTMLElement[] = [];
    for (let entryIndex = 0; entryIndex < entries.length; entryIndex++) {
      const entry = entries[entryIndex];
      const wrapper = document.createElement('div'), row = document.createElement('button'); row.className = 'file-row'; row.dataset.path=entry.path; row.type = 'button'; row.title = entry.path;
      const glyph = document.createElement('span'); glyph.className = 'file-glyph';
      if (entry.icon) { const image = document.createElement('img'); image.src = entry.icon; image.alt = ''; image.loading = 'lazy'; image.decoding = 'async'; glyph.append(image); }
      else glyph.innerHTML = icon(entry.directory ? 'openFolder' : 'paper');
      const name = document.createElement('span'); name.className = 'file-name'; name.textContent = entry.name;
      row.append(glyph, name); wrapper.append(row);
      const target = { entry, wrapper, container };
      row.addEventListener('contextmenu', event => { event.preventDefault(); event.stopPropagation(); openMenu(target, event.clientX, event.clientY); });
      if (entry.directory) {
        row.classList.add('folder-row'); row.setAttribute('aria-expanded', 'false');
        const nested = document.createElement('div'); nested.className = 'file-children'; nested.hidden = true; wrapper.append(nested);
        let loaded = false;
        row.onclick = async () => {
          row.disabled = true;
          try {
            if (!loaded && nested.hidden) {
              // 先展开子容器再读取，用户点击后立即可见；失败则收回并恢复折叠标志。
              nested.hidden = false; row.setAttribute('aria-expanded', 'true');
              try { await children(entry.path, nested, true); loaded = true; }
              catch (reason) { nested.hidden = true; row.setAttribute('aria-expanded', 'false'); expanded.delete(entry.path); throw reason; }
            } else {
              // 已加载的目录（含刷新后按 expanded 恢复显示的目录）直接切换显示状态，不再重复读取。
              loaded = true;
              nested.hidden = !nested.hidden;
              row.setAttribute('aria-expanded', String(!nested.hidden));
            }
            if(nested.hidden)expanded.delete(entry.path);else expanded.add(entry.path);
          }
          catch (reason) { options.fail(reason); } finally { row.disabled = false; }
        };
      } else { row.disabled = !entry.editable; row.onclick = () => { void options.open(entry.path).catch(options.fail); }; }
      nodes.push(wrapper);
      if (progressive && (entryIndex + 1) % 256 === 0) {
        if (active && !active()) return;
        container.append(...nodes.splice(0));
        await new Promise<void>(resolve => setTimeout(resolve, 0));
        if (active && !active()) return;
      }
    }
    if (active && !active()) return;
    if (!nodes.length) { const empty = document.createElement('p'); empty.className = 'dialog-hint'; empty.textContent = '此文件夹为空'; nodes.push(empty); }
    if (progressive) container.append(...nodes); else container.replaceChildren(...nodes);
    for(const row of container.querySelectorAll<HTMLButtonElement>(':scope > div > .folder-row'))if(expanded.has(row.dataset.path!)){const nested=row.nextElementSibling as HTMLElement;await children(row.dataset.path!,nested);nested.hidden=false;row.setAttribute('aria-expanded','true');}
  }
  async function openFolder(path?: string, remember = true, refreshing=false) {
    if (!isTauri()) throw new Error('打开文件夹需要桌面应用。');
    const chosen = path ?? await invoke<string | null>('pick_folder'); if (!chosen) return;
    if(chosen!==root)expanded.clear();
    const scroll=list.scrollTop;
    // 首次打开/切换文件夹：清空旧列表后直接向 #file-list 分批挂载，尽快显示前 256 项；
    // 同目录的手动刷新/外部刷新（refreshing=true）仍走游离容器原子替换，避免列表闪空。
    if ((!root || chosen !== root) && !refreshing) {
      const request = ++loading;
      root = chosen; pathLabel.textContent = chosen; pathLabel.title = chosen;
      list.replaceChildren();
      await children(chosen, list, true, () => request === loading);
      if (request !== loading) return;
      select(true); options.reveal();
      if (remember) await options.opened(chosen);
      return;
    }
    const request = ++loading, temporary = document.createElement('div');
    await children(chosen, temporary); if (request !== loading) return;
    root = chosen; pathLabel.textContent = chosen; pathLabel.title = chosen; list.replaceChildren(...temporary.childNodes);
    if(!refreshing){select(true); options.reveal();}else list.scrollTop=scroll;
    if (remember) await options.opened(chosen);
  }
  document.getElementById('folder-open')!.onclick = () => { void openFolder().catch(options.fail); };
  document.getElementById('folder-refresh')!.onclick = () => { if (root) void openFolder(root, false, true).catch(options.fail); };
  list.addEventListener('contextmenu', event => { if ((event.target as Element).closest('.file-row')) return; if (!root) return; event.preventDefault(); openMenu({ entry: null, wrapper: list, container: list }, event.clientX, event.clientY); });
  select(false);
  return { openFolder, refresh:async()=>{if(root)await openFolder(root,false,true);}, select, get root() { return root; }, get fileView() { return !files.hidden; }, sync(documents: { id: string; title: string; path: string | null; welcome: boolean }[], active: string) {
    const opened = document.getElementById('open-documents')!;
    const scrollTop = opened.scrollTop;
    opened.replaceChildren(...documents.filter(doc => !doc.welcome).map(doc => {
      const row = document.createElement('button'); row.className = 'file-row'; row.classList.toggle('active', doc.id === active);
      row.innerHTML = icon('markdown'); const name = document.createElement('span'); name.className = 'file-name'; name.textContent = doc.title; row.append(name);
      row.title = doc.path ?? doc.title; row.onclick = () => options.activate(doc.id); return row;
    }));
    opened.scrollTop = scrollTop;
  } };
}
