// 用途：webview 的插件宿主／界面验证。
import { chromium } from 'playwright';
import { preview } from './preview.mjs';
import { mkdir, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const { server, url } = await preview();
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
const errors = [];
page.on('pageerror', reason => errors.push(reason.message));
const passed = [];
try {
  // v0.2.7 动画快照（.mdre-ghost）会克隆界面节点并复制 id；本脚本只验证编辑/设置语义，
  // 关闭界面动画避免快照与 Playwright 严格定位器冲突。
  await page.addInitScript(() => localStorage.setItem('mdre-test-settings', JSON.stringify({ ...(JSON.parse(localStorage.getItem('mdre-test-settings') || '{}')), motion: 'off' })));
  await page.goto(url);
  await page.waitForFunction(() => window.mdre?.workspace.active?.source.includes('双栏编辑验收') && window.mdre.workspace.active.renderRevision === window.mdre.workspace.active.revision);
  assert.equal(await page.locator('#source-pane').isVisible(), false);
  assert.equal(await page.locator('#divider').isVisible(), false);
  assert.equal(await page.locator('#render-pane').isVisible(), true);
  assert.equal(await page.locator('#render .ProseMirror').getAttribute('contenteditable'), 'true');
  const initial = await page.evaluate(() => window.testHost.snapshot().text);
  const wide = await page.locator('#render-pane').boundingBox();
  await page.locator('#render .ProseMirror p').filter({ hasText: '正文内容' }).click();
  await page.keyboard.press('End'); await page.keyboard.insertText('RICHONLY');
  await page.waitForFunction(() => window.testHost.snapshot().text.includes('RICHONLY') && window.mdre.source.state.doc.toString().includes('RICHONLY'));
  await page.locator('#undo').click();
  await page.waitForFunction(expected => window.testHost.snapshot().text === expected && window.mdre.workspace.active.source === expected, initial);
  await page.locator('#source-toggle').click();
  assert.equal(await page.locator('#source-pane').isVisible(), true);
  assert.equal(await page.locator('#divider').isVisible(), true);
  assert(wide.width > (await page.locator('#render-pane').boundingBox()).width);
  const beforeToggle = await page.evaluate(() => window.testHost.snapshot());
  await page.locator('#source-toggle').click();
  await page.locator('#source-pane').waitFor({state:'hidden'});
  assert.equal(await page.locator('#source-pane').isVisible(), false);
  assert.equal(await page.locator('#source-toggle').getAttribute('aria-label'), '显示源码');
  assert.deepEqual(await page.evaluate(() => window.testHost.snapshot()), beforeToggle);
  await page.locator('#source-toggle').click();
  passed.push('默认隐藏源码且富文本可编辑，隐藏时同步、撤销、再次显示保持内容，切换不修改文档');
  // v0.3.3 需求 6：非 A4 页宽滑条（60%–100%，默认 80%，状态栏居中，A4 隐藏，调整即持久化）。
  const reading = await page.evaluate(() => {
    const holder = document.getElementById('reading-width');
    const slider = holder?.querySelector('input');
    const status = document.getElementById('status').getBoundingClientRect();
    const box = holder?.getBoundingClientRect();
    return {
      docKind: document.documentElement.dataset.docKind,
      hidden: holder?.hidden ?? null,
      visible: !!box && box.width > 0 && box.height > 0,
      min: slider?.min, max: slider?.max, step: slider?.step, value: slider?.value,
      centeredOffset: box ? Math.abs((box.left + box.width / 2) - (status.left + status.width / 2)) : null,
      readingWidth: getComputedStyle(document.documentElement).getPropertyValue('--reading-width').trim(),
    };
  });
  assert.equal(reading.docKind, 'markdown');
  assert.equal(reading.hidden, false);
  assert.equal(reading.visible, true);
  assert.deepEqual([reading.min, reading.max, reading.step, reading.value], ['60', '100', '1', '80']);
  assert.equal(reading.readingWidth, '80%');
  assert(reading.centeredOffset !== null && reading.centeredOffset <= 2, `页宽滑条不在状态栏居中：偏移 ${reading.centeredOffset}px`);
  await page.evaluate(() => {
    const slider = document.querySelector('#reading-width input');
    slider.value = '60';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    slider.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--reading-width').trim() === '60%');
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('mdre-test-settings') || '{}').render_width === 60);
  await page.locator('#paper-toggle').click();
  await page.waitForFunction(() => document.getElementById('reading-width')?.hidden === true);
  await page.locator('#paper-toggle').click();
  await page.waitForFunction(() => document.getElementById('reading-width')?.hidden === false);
  passed.push(`非 A4 页宽滑条 60–100、默认 80%、状态栏居中（偏移 ${reading.centeredOffset}px），调整立即生效并持久化，A4 隐藏`);
  assert.equal(await page.locator('#format-toolbar #bold svg').count(), 1);
  passed.push('双栏可见，原 SVG 工具栏存在');

  await page.locator('#source .cm-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('\nSOURCE_EDIT');
  await page.waitForFunction(() => window.testHost.snapshot().text.includes('SOURCE_EDIT') && window.mdre.render.dom.textContent.includes('SOURCE_EDIT'));
  passed.push('源码编辑同步富文本与宿主文档');

  await page.locator('#render .ProseMirror p').filter({ hasText: '正文内容' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type('RENDEREDIT');
  await page.waitForFunction(() => window.testHost.snapshot().text.includes('RENDEREDIT') && window.mdre.source.state.doc.toString().includes('RENDEREDIT'));
  passed.push('富文本编辑同步源码与宿主文档');

  await page.locator('#render .ProseMirror p').filter({ hasText: '正文内容' }).click({ button: 'right' });
  await page.locator('#editor-context:not([hidden])').waitFor();
  assert(await page.locator('#editor-context button').count() > 10);
  await page.keyboard.press('Escape');
  passed.push('原编辑区右键菜单可展开');

  const beforeBold = await page.evaluate(() => window.testHost.snapshot().text);
  await page.evaluate(() => {
    const { source } = window.mdre;
    const at = source.state.doc.toString().indexOf('正文内容');
    source.dispatch({ selection: { anchor: at, head: at + 4 } }); source.focus();
  });
  await page.locator('#bold').click();
  await page.waitForFunction(() => window.testHost.snapshot().text.includes('**正文内容**'));
  const afterBold = await page.evaluate(() => window.testHost.snapshot().text);
  await page.locator('#undo').click();
  await page.waitForFunction(expected => window.testHost.snapshot().text === expected && window.mdre.source.state.doc.toString() === expected, beforeBold);
  await page.locator('#redo').click();
  await page.waitForFunction(expected => window.testHost.snapshot().text === expected && window.mdre.source.state.doc.toString() === expected, afterBold);
  passed.push('格式工具栏编辑及宿主统一撤销/重做');

  await page.locator('#render td').first().click({ button: 'right' });
  await page.locator('#editor-context [data-context="table-operations"]').click();
  await page.locator('.context-submenu:not([hidden]) [data-context="row-below"]').click();
  await page.waitForFunction(() => window.mdre.render.dom.querySelectorAll('tr').length === 3 && window.testHost.snapshot().text === window.mdre.workspace.active.source);
  passed.push('原右键菜单插入表格行，双栏与宿主同步');

  await page.locator('#render .math-inline').dblclick();
  await page.locator('#math-field').waitFor();
  await page.evaluate(() => { document.getElementById('math-field').value = 'x^3'; });
  await page.locator('#math-confirm').click();
  await page.waitForFunction(() => window.testHost.snapshot().text.includes('$x^3$') && window.mdre.source.state.doc.toString().includes('$x^3$'));
  passed.push('MathLive 公式弹窗编辑写回源码与宿主');

  await page.evaluate(() => window.testHost.external('# 外部编辑\n\nEXTERNAL_EDIT\n'));
  await page.waitForFunction(() => window.mdre.source.state.doc.toString().includes('EXTERNAL_EDIT') && window.mdre.render.dom.textContent.includes('EXTERNAL_EDIT'));
  passed.push('宿主外部修改同步到两栏');

  // v0.3.3 需求 8：本地未提交编辑与外部修改并发时，磁盘内容为准并必定重渲染；本地文本保留为草稿。
  await page.evaluate(() => { window.testHost.delayEdits = 400; });
  await page.locator('#source .cm-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('\nPENDING_EDIT');
  await page.evaluate(() => window.testHost.external('# 外部竞争\n\nEXTERNAL_WINS\n'));
  await page.waitForFunction(() => window.mdre.source.state.doc.toString().includes('EXTERNAL_WINS') && window.mdre.render.dom.textContent.includes('EXTERNAL_WINS'));
  assert.equal(await page.evaluate(() => window.mdre.source.state.doc.toString().includes('PENDING_EDIT')), false);
  await page.waitForFunction(() => typeof window.testPreservedDraft === 'string' && window.testPreservedDraft.includes('PENDING_EDIT'));
  await page.evaluate(() => { window.testHost.delayEdits = 0; });
  passed.push('本地未提交编辑遇到外部修改：以磁盘内容重渲染，本地文本保留为草稿');

  await page.evaluate(() => window.postMessage({ type: 'reload' }, '*'));
  await page.waitForFunction(() => window.testReloaded);
  passed.push('开发刷新前完成文档提交');

  // v0.3.0：设置即时生效并保存，不再有应用/取消/确定；关闭设置页前不会退出。
  let settingsPage;
  async function settingsDialog() {
    // 0.2.7：设置改为编辑器 webview 内的浮层弹窗，不再是独立页面 / VS Code 标签页。
    await page.locator('#settings-open').click();
    await page.locator('#settings-dialog[open]').waitFor();
    settingsPage=page;
    await settingsPage.locator('.settings-navigation button').filter({hasText:'编辑与文件'}).click();
  }
  await settingsDialog();
  assert.equal(await settingsPage.locator('#settings-apply').count(), 0);
  assert.equal(await settingsPage.locator('#settings-cancel').count(), 0);
  assert.equal(await settingsPage.locator('#settings-save').count(), 0);
  assert.equal(await settingsPage.locator('#settings-close').count(), 1);
  await settingsPage.locator('[name="show_source"]').selectOption('true');
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('mdre-test-settings')).show_source===true);
  assert.equal(await page.locator('#source-pane').isVisible(), true);
  assert.equal(await page.locator('#settings-dialog').evaluate(dialog => dialog.open), true, '设置即时生效后不得关闭设置页');
  await settingsPage.locator('[name="show_source"]').selectOption('false');
  await page.waitForFunction(() => document.getElementById('source-pane').hidden);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('mdre-test-settings')).show_source), false);
  await settingsPage.locator('[name="show_source"]').selectOption('true');
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('mdre-test-settings')).show_source===true);
  passed.push('设置即时生效并保存：无应用/取消按钮，修改后设置页不退出，源码栏立即切换');

  // v0.3.0：设置页界面缩放下拉 + −/+(80%–200%)，只缩放界面不缩放正文。
  await settingsPage.locator('.settings-navigation button').filter({hasText:'外观与阅读'}).click();
  const scaleBefore = await page.evaluate(() => Math.round(document.getElementById('titlebar').getBoundingClientRect().height));
  const bodyFontBefore = await page.evaluate(() => getComputedStyle(document.querySelector('#render .ProseMirror')).fontSize);
  await settingsPage.locator('[name="ui_scale"]').selectOption('200');
  await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--ui-scale').trim() === '2');
  const scaled = await page.evaluate(() => ({ titlebar: Math.round(document.getElementById('titlebar').getBoundingClientRect().height), sidebar: Math.round(document.getElementById('outline-panel').getBoundingClientRect().width), bodyFont: getComputedStyle(document.querySelector('#render .ProseMirror')).fontSize }));
  assert(scaled.titlebar >= scaleBefore * 1.8, `标题栏未随界面缩放到 200%：${scaleBefore} -> ${scaled.titlebar}`);
  assert(scaled.bodyFont === bodyFontBefore, `正文不应随界面缩放变化：${bodyFontBefore} -> ${scaled.bodyFont}`);
  assert.equal(await page.locator('#settings-dialog').evaluate(dialog => dialog.open), true);
  await settingsPage.locator('[name="ui_scale"]').selectOption('100');
  await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--ui-scale').trim() === '1');
  passed.push('界面缩放 200% 只放大界面元素、正文不变，且设置页保持打开');
  await settingsPage.locator('#settings-close').click();
  await page.locator('#settings-dialog').waitFor({ state: 'hidden' });

  // v0.3.0：Ctrl+Shift+滚轮调节界面缩放（步进 10%）。
  await page.evaluate(() => document.getElementById('titlebar').dispatchEvent(new WheelEvent('wheel', { deltaY: -120, ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true })));
  await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--ui-scale').trim() === '1.1');
  await page.evaluate(() => document.getElementById('titlebar').dispatchEvent(new WheelEvent('wheel', { deltaY: 120, ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true })));
  await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--ui-scale').trim() === '1');
  passed.push('插件内 Ctrl+Shift+滚轮调节界面缩放');

  // v0.3.0：查找条位于渲染区上方，不挤占左栏；上一个/下一个匹配均为箭头。
  await page.keyboard.press('Control+f');
  await page.locator('#search-bar:not([hidden])').waitFor();
  const findLayout = await page.evaluate(() => {
    const box = selector => { const element = document.querySelector(selector); const rect = element.getBoundingClientRect(); return { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height) }; };
    return { search: box('#search-bar'), sidebar: box('#outline-panel'), source: box('#source-pane'), render: box('#render-pane') };
  });
  assert.equal(findLayout.search.x, findLayout.sidebar.x + findLayout.sidebar.w, '查找条应从编辑区左缘开始');
  assert(findLayout.search.y + findLayout.search.h <= findLayout.source.y + 1, '查找条应位于编辑区上方');
  const findIcons = await page.evaluate(() => ({ prev: document.querySelector('#search-prev svg')?.innerHTML ?? '', next: document.querySelector('#search svg')?.innerHTML ?? '' }));
  assert(findIcons.prev.includes('M12 20V4') && findIcons.next.includes('M12 4v16'), `匹配导航图标不是统一箭头：${JSON.stringify(findIcons)}`);
  await page.locator('#find-close').click();
  await page.locator('#search-bar').waitFor({ state: 'hidden' });
  passed.push('查找条位于编辑区上方且不挤占左栏，上下匹配图标统一为箭头');

  // v0.3.0：过渡动画 400ms（不超过 0.5 秒）。测试宿主默认关闭动画，先临时开启。
  await page.locator('#settings-open').click();
  await page.locator('#settings-dialog[open]').waitFor();
  await page.locator('#settings-dialog [name="motion"]').selectOption('system');
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('mdre-test-settings')).motion === 'system');
  await page.waitForFunction(() => document.documentElement.dataset.motion === 'on');
  await page.locator('#settings-close').click();
  await page.locator('#settings-dialog').waitFor({ state: 'hidden' });
  const durations = await page.evaluate(async () => {
    const select = document.getElementById('theme');
    select.value = 'dark';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(resolve => requestAnimationFrame(() => resolve(undefined)));
    return document.getAnimations().filter(animation => !String(animation.animationName ?? '').startsWith('cm-')).map(animation => Number(animation.effect?.getTiming().duration ?? 0)).filter(value => value > 0);
  });
  assert(durations.length > 0 && durations.every(value => value <= 500), `动画时长超过 500ms：${durations.join(',')}`);
  assert(durations.some(value => value === 400), `未发现 400ms 过渡：${durations.join(',')}`);
  await page.evaluate(() => { const select = document.getElementById('theme'); select.value = 'light'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.waitForFunction(() => !document.querySelector('.mdre-ghost'), null, { timeout: 5000 });
  passed.push('插件内过渡动画 400ms（≤0.5 秒）');

  await page.locator('#mode').click();
  await page.locator('[data-mode="read"]').first().click();
  await page.waitForFunction(() => !document.querySelector('.mdre-ghost'), null, { timeout: 5000 });
  assert.equal(await page.locator('#source-toggle').isDisabled(), true);
  await page.locator('#mode').click();
  await page.locator('[data-mode="edit"]').first().click();
  await page.waitForFunction(() => !document.querySelector('.mdre-ghost'), null, { timeout: 5000 });
  assert.equal(await page.locator('#source-toggle').isDisabled(), false);
  assert.equal(await page.locator('#source-pane').isVisible(), true);
  assert.equal(await page.locator('#render .ProseMirror').getAttribute('contenteditable'), 'true');
  passed.push('源码栏与阅读模式独立，切回编辑模式仍可编辑富文本');

  await page.evaluate(() => window.testHost.external('# MDRE 插件开发版\n\n源码与富文本可双向编辑。\n\n| 功能 | 状态 |\n| --- | --- |\n| 原工具栏图标 | 保留 |\n| 右键编辑菜单 | 保留 |\n\n公式 $x^2$\n'));
  await page.waitForFunction(() => window.mdre.workspace.active.renderRevision === window.mdre.workspace.active.revision);
  assert.deepEqual(errors, []);
  await mkdir('output/playwright', { recursive: true });
  await page.screenshot({ path: 'output/playwright/双栏编辑.png', fullPage: true });
  await writeFile('output/playwright/results.json', JSON.stringify({ passed, errors }, null, 2));
  console.log(JSON.stringify({ passed, errors }, null, 2));
} catch (reason) {
  await mkdir('output/playwright', { recursive: true });
  await page.screenshot({path:'output/playwright/webview-failure.png'});
  console.error(await page.evaluate(() => ({ source:window.mdre?.source.state.doc.toString(), model:window.mdre?.workspace.active?.source, render:window.mdre?.render.dom.textContent, host:window.testHost?.snapshot(), error:document.getElementById('error')?.textContent, active:document.activeElement?.outerHTML.slice(0,200) })));
  console.error(errors);
  throw reason;
} finally { await browser.close(); server.close(); }
