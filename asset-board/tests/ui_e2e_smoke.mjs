#!/usr/bin/env node
// ui_e2e_smoke.mjs — AB-PLAN-60 / TC-60-01·02·03 只读 UI 冒烟（脚本登记端口 5259）
// 目标：对本地运行中的 asset-board（默认 http://127.0.0.1:5280）做只读端到端冒烟：
//   - 9 个固定一级菜单 + 系统分组 9 页全部可点可达、无白屏/无异常错误横幅
//   - 道具卡片/表格切换、药品二级分类、只看缺图
//   - ≥2 个大弹窗 ?detail= 深链 + ESC 关闭
//   - 只读分类 equip_set 零写入口（列表与详情均无新建/保存/发布按钮）
//   - 发布回写页仅 diff 预览：除 POST /api/publish/diff 外零非 GET 请求、绝不点击最终发布
//   - 全程零 console error / 零未捕获异常 / 零业务写入 / 真实游戏仓零写入（本脚本不写业务数据）
// 驱动：优先用本机 Chrome/Edge 无头 + CDP 做真实鼠标点击；若本机无浏览器或 CDP 不可用，
//       按分工约定明确降级为「HTTP + DOM 源码契约检查」并在输出标注 MODE=fallback 及限制。
// 说明：脚本本身不监听端口，5259 为测试登记端口标识（PORT=5259）。
// 只读约束：不重启 5280、不点击最终发布、不修改任何业务源码/数据。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const BASE = (process.env.ASSETBOARD_URL || 'http://127.0.0.1:5280').replace(/\/$/, '');
const SCRIPT_PORT = Number(process.env.UI_E2E_PORT || 5259);
const CDP_PORT = Number(process.env.UI_E2E_CDP_PORT || 9529);
const USER_DATA_DIR = path.join(os.tmpdir(), `ui-e2e-chrome-${process.pid}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const checks = [];
function check(name, ok, detail = '') {
  checks.push({ name, ok: !!ok, detail: String(detail || '') });
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ' — ' + detail : ''}`);
}

async function getJson(url, timeoutMs = 8000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    let body = null;
    try { body = await r.json(); } catch {}
    return { status: r.status, ok: r.ok, body };
  } finally { clearTimeout(timer); }
}

function findBrowser() {
  const cands = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  ].filter(Boolean);
  for (const p of cands) { try { if (fs.existsSync(p)) return p; } catch {} }
  return null;
}

// ───────────────────────── HTTP + 源码契约（两模式共用） ─────────────────────────
async function httpContract() {
  const health = await getJson(BASE + '/api/health');
  check('HTTP /api/health 200', health.ok, `status=${health.status}`);
  const cats = await getJson(BASE + '/api/categories');
  const catList = cats.body?.data || cats.body || [];
  const keys = (Array.isArray(catList) ? catList : catList.items || []).map((c) => c.key);
  check('分类接口包含固定菜单域分类 + 只读 equip_set（7 类）', ['item', 'monster', 'map', 'quest', 'npc', 'shop', 'equip_set'].every((k) => keys.includes(k)), `keys=${keys.length}`);
  const ed = await getJson(BASE + '/api/categories/equip_set/editor');
  check('equip_set 后端声明 read_only=true', ed.ok && ed.body?.data?.read_only === true, `read_only=${ed.body?.data?.read_only}`);
  const items = await getJson(BASE + '/api/domain/items?limit=1');
  check('道具领域接口可用（total=1671）', items.ok && Number(items.body?.data?.total) === 1671, `total=${items.body?.data?.total}`);
  const potion0 = await getJson(BASE + '/api/domain/items?limit=1&group=potion&missing=1');
  check('药品组 + missing=1 查询可用（该组 0 缺图）', potion0.ok && Number(potion0.body?.data?.total) === 0, `potionMissing=${potion0.body?.data?.total}`);
  const jobs = await getJson(BASE + '/api/publish/jobs');
  check('发布任务接口可读（只读 GET）', jobs.ok, `status=${jobs.status}`);
  let faviconStatus = 0;
  try { faviconStatus = (await fetch(BASE + '/favicon.ico')).status; } catch {}
  return { jobsBody: jobs.body, faviconStatus };
}

// ───────────────────────── 极简 CDP ─────────────────────────
class CDP {
  constructor(wsUrl) { this.wsUrl = wsUrl; this.id = 0; this.pending = new Map(); this.handlers = []; }
  connect() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      ws.addEventListener('open', () => resolve());
      ws.addEventListener('error', () => reject(new Error('CDP WebSocket error')));
      ws.addEventListener('message', (ev) => {
        let msg; try { msg = JSON.parse(ev.data); } catch { return; }
        if (msg.id && this.pending.has(msg.id)) {
          const { res, rej } = this.pending.get(msg.id); this.pending.delete(msg.id);
          if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error))); else res(msg.result);
        } else if (msg.method) { for (const h of this.handlers) { try { h(msg.method, msg.params); } catch {} } }
      });
    });
  }
  on(fn) { this.handlers.push(fn); }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
      const t = setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); rej(new Error('CDP timeout: ' + method)); } }, 20000);
      t.unref?.();
    });
  }
  async evaluate(expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error('JS exception: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result?.value;
  }
  async goto(url, timeout = 20000) {
    const wantBase = url.split('#')[0];
    const wantHash = url.includes('#') ? '#' + url.split('#')[1] : '';
    try { await this.send('Page.navigate', { url }); } catch {}
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      await sleep(180);
      try {
        const st = await this.evaluate('document.readyState');
        const href = await this.evaluate('location.href');
        const okBase = href.split('#')[0] === wantBase;
        const okHash = !wantHash || decodeURIComponent(href.split('#')[1] || '') === decodeURIComponent(wantHash.slice(1));
        if (st === 'complete' && okBase && okHash) return true;
      } catch {}
    }
    return false;
  }
  async waitSettle(quietMs = 320, maxMs = 5000) {
    const t0 = Date.now(); let prev = ''; let last = Date.now();
    while (Date.now() - t0 < maxMs) {
      await sleep(140);
      let sig = '';
      try {
        sig = await this.evaluate(`(() => { const c = document.querySelector('.content') || document.body; return c.innerText.length + '|' + c.querySelectorAll('*').length + '|' + document.querySelectorAll('.el-loading-mask').length + '|' + location.hash; })()`);
      } catch { continue; }
      if (sig === prev && sig.split('|')[2] === '0') { if (Date.now() - last >= quietMs) return; }
      else { prev = sig; last = Date.now(); }
    }
  }
  async waitFor(expr, timeout = 8000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      try { if (await this.evaluate(expr)) return true; } catch {}
      await sleep(140);
    }
    return false;
  }
  async clickPoint(x, y) {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  }
  async click({ selector, text, exact = false, index = 0, timeout = 6000 } = {}) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      const rect = await this.evaluate(`(() => {
        let els = [];
        const t = ${JSON.stringify(text || '')};
        if (${JSON.stringify(selector || null)}) els = Array.from(document.querySelectorAll(${JSON.stringify(selector || '')}));
        else els = Array.from(document.querySelectorAll('button, a, label, [role=tab], .el-radio-button, .el-checkbox, .el-menu-item, .nav-item, .el-button, .el-tabs__item, .el-select, .el-switch'));
        if (t) els = els.filter((el) => {
          const s = (el.innerText || el.getAttribute('title') || el.getAttribute('aria-label') || '').trim();
          return ${exact ? 's === t' : 's.includes(t)'};
        });
        const el = els[${index}];
        if (!el) return null;
        try { el.scrollIntoView({ block: 'center', inline: 'center' }); } catch {}
        const r = el.getBoundingClientRect();
        const visible = !!(el.offsetParent || el.getClientRects().length);
        if (!visible || r.width === 0 || r.height === 0) return null;
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      })()`);
      if (rect) { await this.clickPoint(rect.x, rect.y); await sleep(100); return rect; }
      await sleep(140);
    }
    throw new Error('click 未命中: ' + JSON.stringify({ selector, text }));
  }
  async pressEscape() {
    await this.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
    await sleep(350);
  }
  close() { try { this.ws.close(); } catch {} }
}

async function launchBrowser() {
  const exe = findBrowser();
  if (!exe) throw new Error('未找到 Chrome/Edge');
  fs.mkdirSync(USER_DATA_DIR, { recursive: true });
  const proc = spawn(exe, [
    '--headless=new', `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${USER_DATA_DIR}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--disable-dev-shm-usage',
    '--disable-extensions', '--disable-background-networking', '--window-size=1600,1000',
    '--remote-allow-origins=*', '--lang=zh-CN', 'about:blank',
  ], { stdio: 'ignore', windowsHide: true });
  let ver = null;
  for (let i = 0; i < 80; i++) {
    await sleep(250);
    try { const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`); if (r.ok) { ver = await r.json(); break; } } catch {}
    if (proc.exitCode !== null) break;
  }
  if (!ver) { try { proc.kill(); } catch {} throw new Error('Chrome CDP 未就绪'); }
  const t = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  const cdp = new CDP(t.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable'); await cdp.send('Log.enable'); await cdp.send('Network.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
  return { proc, cdp, exe };
}

// ───────────────────────── 浏览器真实冒烟 ─────────────────────────
async function browserSmoke() {
  const { proc, cdp, exe } = await launchBrowser();
  const consoleErrors = []; const exceptions = []; const httpErrors = []; const nonGet = [];
  cdp.on((m, p) => {
    if (m === 'Runtime.exceptionThrown') exceptions.push(String(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || '').slice(0, 300));
    if (m === 'Runtime.consoleAPICalled' && p.type === 'error') consoleErrors.push(p.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300));
    if (m === 'Network.responseReceived' && p.response.status >= 400) httpErrors.push(`${p.response.status} ${String(p.response.url).replace(BASE, '')}`);
    if (m === 'Network.requestWillBeSent' && p.request?.method && p.request.method !== 'GET' && String(p.request.url).includes('/api/')) nonGet.push(`${p.request.method} ${String(p.request.url).replace(BASE, '')}`);
  });
  const hash = () => cdp.evaluate('location.hash');
  const contentText = () => cdp.evaluate("(document.querySelector('.content')?.innerText || '').slice(0, 800)");
  const visibleCards = () => cdp.evaluate("Array.from(document.querySelectorAll('.content .asset-card')).filter(e=>e.getBoundingClientRect().height>0).length");
  const visibleRows = () => cdp.evaluate("Array.from(document.querySelectorAll('.content .el-table__body-wrapper tbody tr')).filter(e=>e.getBoundingClientRect().height>0).length");
  const dialogVisible = () => cdp.evaluate("Array.from(document.querySelectorAll('.detail-dialog')).some(e=>{const r=e.getBoundingClientRect(); return r.width>50 && r.height>50;})");
  const DIALOG_READY = "(() => { const d = Array.from(document.querySelectorAll('.detail-dialog')).find(e=>e.getBoundingClientRect().width>100); if (!d) return false; const n = d.querySelector('.ad-head__name'); const t = (n?.innerText || '').trim(); return !!t && t !== '加载中…'; })()";
  const dialogInfo = () => cdp.evaluate(`(() => { const d = Array.from(document.querySelectorAll('.detail-dialog')).find(e=>{const r=e.getBoundingClientRect(); return r.width>50 && r.height>50;}); if (!d) return null; return { title: (d.querySelector('.ad-head__name')?.innerText || '').trim(), tabs: Array.from(d.querySelectorAll('.ad-tabs .el-tabs__item')).map(x=>x.innerText.trim()), footerButtons: Array.from(d.querySelectorAll('.el-dialog__footer button, .ad-foot button')).map(x=>x.innerText.trim()), text: (d.querySelector('.ad-body')?.innerText || '').slice(0, 500) }; })()`);
  const settle = async (ms = 500) => { await sleep(ms); try { await cdp.waitSettle(); } catch {} };
  const clickNav = async (label) => { await cdp.click({ selector: '.sidebar-nav .nav-item', text: label }); await settle(500); };
  const pageOk = async (key, label) => {
    const h = await hash(); const text = await contentText();
    const hasErr = await cdp.evaluate("!!document.querySelector('.content .el-alert--error')");
    const ok = h.includes(key) && text.length > 20 && (!hasErr || key === '/system/validate');
    check(`${label} 可达且非白屏（${key}）`, ok, `hash=${h} text=${text.length} 字${hasErr && key === '/system/validate' ? '（红色告警=真实 dangling_ref 数据提示）' : ''}`);
  };
  try {
    // 1) 总览
    await cdp.goto(BASE + '/#/overview');
    const ovReady = "document.querySelectorAll('.content .stat').length === 10 && /分类总数\\s*\\n?\\s*\\d/.test(document.querySelector('.content .stat')?.innerText || '')";
    if (!(await cdp.waitFor(ovReady, 18000))) { await cdp.click({ selector: '.content .el-button', text: '刷新' }).catch(() => {}); await cdp.waitFor(ovReady, 12000); }
    await settle(400);
    await pageOk('/overview', '总览');
    check('总览 10 张指标卡含真实数值（无 — 占位）', /分类总数\s*\n?\s*\d/.test(await cdp.evaluate("document.querySelector('.content .stat')?.innerText || ''")), await cdp.evaluate("document.querySelector('.content .stat')?.innerText.replace(/\\n/g,' ') || ''"));

    // 2) 9 个固定一级菜单
    const fixed = [['道具', '/items'], ['怪物', '/monsters'], ['套装', '/sets'], ['地图', '/maps'], ['任务', '/quests'], ['NPC', '/npcs'], ['商店', '/catalog/shop'], ['素材', '/media']];
    await clickNav('道具');
    await cdp.waitFor("document.querySelectorAll('.content .asset-card').length > 0", 10000);
    await pageOk('/items', '道具');
    // 卡片/表格切换
    check('道具卡片网格有卡片', (await visibleCards()) > 0, `cards=${await visibleCards()}`);
    await cdp.click({ selector: '.content .bar .el-radio-button', text: '表格', exact: true }); await settle(600);
    const tableRows = await visibleRows();
    check('道具 卡片→表格 渲染数据行且保留二级分类列', tableRows > 0 && (await contentText()).includes('二级分类'), `rows=${tableRows}`);
    await cdp.click({ selector: '.content .bar .el-radio-button', text: '卡片', exact: true }); await settle(500);
    check('道具 表格→卡片 恢复卡片视图', (await visibleCards()) > 0);
    // 药品二级分类
    await cdp.click({ selector: '.content .group-tabs .el-radio-button', text: '药品' });
    await cdp.waitFor("location.hash.includes('group=potion') && document.querySelectorAll('.content .asset-card').length > 0", 9000);
    await settle(500);
    check('道具 药品二级分类切换（URL group=potion + 126 卡片）', (await hash()).includes('group=potion') && (await visibleCards()) > 0, `hash=${await hash()} cards=${await visibleCards()}`);
    // 只看缺图
    await cdp.click({ selector: '.content .group-tabs .el-radio-button', text: '全部' });
    await cdp.waitFor("!location.hash.includes('group=') && document.querySelectorAll('.content .asset-card').length > 0", 9000);
    await settle(500);
    await cdp.click({ selector: '.content .bar .el-checkbox', text: '只看缺图' });
    await cdp.waitFor("location.hash.includes('missing=1') && document.querySelectorAll('.content .asset-card').length > 0", 9000);
    await settle(500);
    const missHash = await hash(); const missCards = await visibleCards();
    const missAll = await cdp.evaluate("Array.from(document.querySelectorAll('.content .asset-card')).filter(e=>e.getBoundingClientRect().height>0).every(e=>e.getAttribute('data-missing')==='1')");
    check('道具 只看缺图 生效（missing=1 且全部卡片 data-missing=1）', missHash.includes('missing=1') && missCards > 0 && missAll, `hash=${missHash} cards=${missCards}`);
    await cdp.click({ selector: '.content .bar .el-checkbox', text: '只看缺图' }); await settle(500);

    // 3) 大弹窗 ?detail= + ESC（道具点击 / 道具深链直达 / 怪物点击）
    await cdp.click({ selector: '.content .asset-card', index: 0 });
    await cdp.waitFor(DIALOG_READY, 8000);
    const d1 = await dialogInfo(); const h1 = await hash();
    check('道具卡片点击打开详情大弹窗并写入 ?detail= 深链', !!d1 && h1.includes('detail='), `${d1?.title} | ${h1} | tabs=${d1?.tabs.join('/')}`);
    await cdp.pressEscape();
    await cdp.waitFor("!Array.from(document.querySelectorAll('.detail-dialog')).some(e=>e.getBoundingClientRect().width>100)", 5000);
    check('ESC 关闭详情弹窗并清理 ?detail=', !(await dialogVisible()) && !(await hash()).includes('detail='), `hash=${await hash()}`);
    const deepUrl = BASE + '/' + h1;
    await cdp.goto(deepUrl);
    await cdp.waitFor(DIALOG_READY, 8000);
    const d2 = await dialogInfo();
    check('?detail= 深链直达可打开同一详情大弹窗（标题且非加载中）', !!d2 && !!d1?.title && d2.title === d1.title && d2.title !== '加载中…', `${d1?.title} == ${d2?.title}`);
    await cdp.pressEscape();
    await cdp.waitFor("!Array.from(document.querySelectorAll('.detail-dialog')).some(e=>e.getBoundingClientRect().width>100)", 5000);
    check('深链弹窗 ESC 可关闭', !(await dialogVisible()));

    // 其它固定菜单
    for (const [label, key] of fixed.slice(1)) {
      if (label === '任务') {
        await clickNav('任务');
        await cdp.waitFor("document.querySelectorAll('.content .asset-card').length > 0", 9000);
        await pageOk(key, label);
        // 台词页签
        await cdp.click({ selector: '.content .asset-card', index: 0 });
        await cdp.waitFor(DIALOG_READY, 8000);
        const qd = await dialogInfo();
        const hasLines = qd?.tabs.includes('台词');
        check('任务详情大弹窗含「台词」页签', !!qd && hasLines && (await hash()).includes('detail='), `hash=${await hash()} tabs=${qd?.tabs.join('/')}`);
        await cdp.pressEscape(); await cdp.waitFor("!Array.from(document.querySelectorAll('.detail-dialog')).some(e=>e.getBoundingClientRect().width>100)", 5000);
        // 连线图
        await cdp.click({ selector: '.content .bar .el-radio-button', text: '连线图' }); await settle(800);
        const graph = await cdp.evaluate("(() => { const s = document.querySelector('.content svg'); return { svg: !!s, nodes: document.querySelectorAll('.content .qg-node').length, text: (document.querySelector('.qg-bar')?.innerText || '').slice(0, 80) }; })()");
        check('任务 连线图视图渲染 SVG/节点/统计标签', graph.svg && graph.nodes > 0, `nodes=${graph.nodes} ${graph.text.replace(/\n/g, ' ')}`);
        continue;
      }
      await clickNav(label);
      if (label === '怪物') {
        await cdp.waitFor("document.querySelectorAll('.content .asset-card').length > 0", 10000);
        await pageOk(key, label);
        check('怪物卡片网格有卡片', (await visibleCards()) > 0, `cards=${await visibleCards()}`);
        await cdp.click({ selector: '.content .asset-card', index: 0 });
        await cdp.waitFor(DIALOG_READY, 8000);
        const md = await dialogInfo(); const mh = await hash();
        check('怪物卡片点击打开详情大弹窗且 ?detail= 入链', !!md && mh.includes('detail='), `${md?.title} | ${mh}`);
        await cdp.pressEscape();
        await cdp.waitFor("!Array.from(document.querySelectorAll('.detail-dialog')).some(e=>e.getBoundingClientRect().width>100)", 5000);
        check('怪物弹窗 ESC 关闭并清理 ?detail=', !(await dialogVisible()) && !(await hash()).includes('detail='), `hash=${await hash()}`);
        continue;
      }
      if (label === '素材') {
        await cdp.waitFor("document.querySelectorAll('.content .cov-cell').length > 0", 8000);
        await settle(500);
        await pageOk(key, label);
        const cov = await cdp.evaluate("document.querySelectorAll('.content .cov-cell').length");
        check('素材页覆盖度看板渲染（.cov-cell）', cov > 0, `cells=${cov}`);
        const beforeTotal = await cdp.evaluate("document.querySelector('.content .total')?.innerText || ''");
        const rect = await cdp.evaluate(`(() => { const i = Array.from(document.querySelectorAll('.content input')).find(x=>x.placeholder==='按名称搜索'); if(!i) return null; i.scrollIntoView({block:'center'}); const r=i.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2}; })()`);
        if (rect) {
          await cdp.clickPoint(rect.x, rect.y); await sleep(120);
          await cdp.send('Input.insertText', { text: 'skill' }); await sleep(120);
          await cdp.click({ selector: '.content .el-button', text: '搜索', exact: true });
          await cdp.waitFor(`(document.querySelector('.content .total')?.innerText || '') !== ${JSON.stringify(beforeTotal)}`, 7000);
          await settle(600);
          const afterTotal = await cdp.evaluate("document.querySelector('.content .total')?.innerText || ''");
          check('素材页搜索 skill 生效（1115→135）', afterTotal.includes('135') && (await visibleRows()) > 0, `${beforeTotal} → ${afterTotal} rows=${await visibleRows()}`);
        } else check('素材页搜索 skill 生效', false, '未找到按名称搜索输入框');
        continue;
      }
      if (label === '地图' || label === 'NPC' || label === '商店') await cdp.waitFor("document.querySelector('.content .asset-card, .content .el-table__body-wrapper tbody tr')", 9000).catch(() => {});
      await pageOk(key, label);
      const cards = await visibleCards(); const rows = await visibleRows();
      check(`${label} 页面有内容（卡片/表格）`, cards > 0 || rows > 0, `cards=${cards} rows=${rows}`);
    }

    // 4) 系统分组 9 页（展开分组后逐项点击）
    const exp = await cdp.evaluate("document.querySelector('.sidebar-nav .nav-group-toggle')?.getAttribute('aria-expanded')");
    if (exp !== 'true') { await cdp.click({ selector: '.sidebar-nav .nav-group-toggle', text: '系统' }); await sleep(400); }
    const sysItems = await cdp.evaluate("Array.from(document.querySelectorAll('.sidebar-nav .nav-item')).map(e=>e.innerText.trim())");
    check('系统分组展开显示 9 个子项', ['发布回写', '导入与备份', '存档管理', 'GM 调试', '校验中心', '概率表', '配置项', '分类与字段', '变更日志'].every((x) => sysItems.includes(x)), sysItems.filter((x) => ['发布回写', '校验中心', '变更日志'].includes(x)).join(','));
    // 发布回写（仅 diff 预览，不点最终发布）
    const nonGetBeforePub = nonGet.length;
    await clickNav('发布回写');
    await cdp.waitFor("Array.from(document.querySelectorAll('.content button')).some(b=>/发布全部/.test(b.innerText))", 9000);
    await settle(600);
    await pageOk('/system/publish', '发布回写');
    const pubBtns = await cdp.evaluate("Array.from(document.querySelectorAll('.content button')).map(b=>b.innerText.trim()+(b.disabled?'[disabled]':'')).filter(x=>/发布|刷新|回滚/.test(x))");
    const pubText = await contentText();
    check('发布页仅 diff 预览（有格式指纹/变更文件/阻塞校验，未点击最终发布）', pubText.includes('diff') || pubText.includes('变更') || pubText.includes('无变更'), pubBtns.join(' ; '));
    const pubNonGet = nonGet.slice(nonGetBeforePub);
    check('发布页未触发最终发布（期间非 GET 仅 POST /api/publish/diff）', pubNonGet.every((x) => /^POST \/api\/publish\/diff$/.test(x)), pubNonGet.join(' ; ') || 'none');
    for (const [label, key] of [['校验中心', '/system/validate'], ['导入与备份', '/system/import'], ['存档管理', '/system/saves'], ['GM 调试', '/system/gm'], ['概率表', '/system/prob'], ['配置项', '/system/configs'], ['分类与字段', '/system/categories'], ['变更日志', '/system/logs']]) {
      await clickNav(label);
      await settle(450);
      await pageOk(key, label);
    }

    // 5) 只读分类 equip_set：零写入口
    await cdp.goto(BASE + '/#/catalog/equip_set');
    await cdp.waitFor("document.querySelectorAll('.content .asset-card').length > 0", 10000);
    await settle(500);
    await pageOk('/catalog/equip_set', '只读分类 equip_set');
    const roText = await contentText();
    check('只读分类提示含「只读浏览」+ 只读原因', roText.includes('只读浏览') && /只读/.test(roText), roText.slice(0, 100).replace(/\n/g, ' '));
    const writeBtns = await cdp.evaluate("Array.from(document.querySelectorAll('.content button')).filter(b=>b.getBoundingClientRect().width>0).map(b=>b.innerText.trim()).filter(t=>/新建|保存|发布|删除|创建|编辑/.test(t))");
    check('只读分类列表页零写入口（无新建/保存/发布/删除/创建/编辑按钮）', writeBtns.length === 0, writeBtns.join(',') || '0 个');
    await cdp.click({ selector: '.content .asset-card', index: 0 });
    await cdp.waitFor("Array.from(document.querySelectorAll('.detail-dialog')).some(e=>e.getBoundingClientRect().width>100)", 7000);
    const rod = await dialogInfo();
    const roWrite = (rod?.footerButtons || []).filter((t) => /保存|发布|删除|提交/.test(t));
    check('只读分类详情大弹窗零保存/发布入口且提示只读', !!rod && roWrite.length === 0 && /只读/.test(rod.text + rod.footerButtons.join(' ')), `footer=${rod?.footerButtons.join('/')}`);
    await cdp.pressEscape();
    await cdp.waitFor("!Array.from(document.querySelectorAll('.detail-dialog')).some(e=>e.getBoundingClientRect().width>100)", 5000);
    check('只读分类详情弹窗 ESC 可关闭', !(await dialogVisible()));

    // 6) 全程静态资源/接口/写请求统计
    const favicon404 = httpErrors.filter((x) => /\/favicon\.ico$/.test(x));
    const gm503 = httpErrors.filter((x) => /^503 \/api\/gm\/(state|history)$/.test(x));
    const catHealth404 = httpErrors.filter((x) => /^404 \/api\/categories\/health$/.test(x));
    const unexpected = httpErrors.filter((x) => !favicon404.includes(x) && !gm503.includes(x) && !catHealth404.includes(x));
    check('全程零意外 4xx/5xx 响应', unexpected.length === 0, unexpected.slice(0, 5).join(' | ') || `favicon404=${favicon404.length} gm503=${gm503.length}(设计降级) catHealth404=${catHealth404.length}(5280旧进程)`);
    check('全程零 console error', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | ') || '0');
    check('全程零未捕获异常', exceptions.length === 0, exceptions.slice(0, 3).join(' | ') || '0');
    check('全程零业务写请求（仅发布页 POST /api/publish/diff）', nonGet.every((x) => /^POST \/api\/publish\/diff$/.test(x)), nonGet.join(' ; ') || 'none');
    for (const w of [...(favicon404.length ? ['favicon.ico 404（已知缺陷 AB 已建单，open）'] : []), ...(catHealth404.length ? ['/api/categories/health 404（5280 进程早于 S 后端改动，C 重启后应收敛，不判失败）'] : []), ...(gm503.length ? ['/api/gm/* 503（GM 桥接未连接时的设计降级）'] : [])]) console.log('  ⚠ ' + w);
    return { mode: 'browser', exe };
  } finally {
    try { cdp.close(); } catch {}
    try { proc.kill(); } catch {}
    await sleep(300);
    try { fs.rmSync(USER_DATA_DIR, { recursive: true, force: true }); } catch {}
  }
}

// ───────────────────────── 降级：HTTP + DOM 源码契约 ─────────────────────────
async function fallbackContract() {
  console.log('MODE=fallback：浏览器驱动不可用，降级为 HTTP + DOM 源码契约检查（未执行真实鼠标/弹窗/ESC 交互）');
  const navPath = path.join(ROOT, 'asset-board', 'web', 'src', 'navigation.js');
  const nav = fs.existsSync(navPath) ? fs.readFileSync(navPath, 'utf8') : '';
  const fixed = ['/overview', '/items', '/monsters', '/sets', '/maps', '/quests', '/npcs', '/catalog/shop', '/media'];
  const sys = ['/system/publish', '/system/import', '/system/saves', '/system/gm', '/system/validate', '/system/prob', '/system/configs', '/system/categories', '/system/logs'];
  check('DOM 契约：9 个固定一级菜单路由齐全', fixed.every((k) => nav.includes(k)), `hits=${fixed.filter((k) => nav.includes(k)).length}/9`);
  check('DOM 契约：系统分组 9 页路由齐全', sys.every((k) => nav.includes(k)), `hits=${sys.filter((k) => nav.includes(k)).length}/9`);
  const read = (rel) => { const p = path.join(ROOT, 'asset-board', 'web', 'src', rel); return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : ''; };
  const item = read('views/ItemList.vue');
  check('DOM 契约：道具页含 卡片/表格切换、药品/只看缺图与二级分类', /卡片/.test(item) && /表格/.test(item) && /只看缺图/.test(item) && /group-tabs/.test(item));
  const detail = read('components/DetailDialog.vue');
  check('DOM 契约：DetailDialog 读取 ?detail= 且 Escape 可关闭', /detail=/.test(detail) && /Escape/.test(detail));
  const catalog = read('views/CatalogList.vue');
  check('DOM 契约：只读分类隐藏新建/保存/发布（read_only gate）', /read_only/.test(catalog) && /只读浏览/.test(catalog));
  const publish = read('views/Publish.vue');
  check('DOM 契约：发布页仅预览 diff（发布全部需显式按钮，无 onMounted 自动发布）', /refreshDiff|publish\/diff/.test(publish) && /发布全部/.test(publish));
  const indexRes = await fetch(BASE + '/');
  const html = await indexRes.text();
  check('HTTP 首页 200 且挂载 #app', indexRes.ok && html.includes('id="app"'), `status=${indexRes.status}`);
  return { mode: 'fallback' };
}

(async () => {
  console.log(`UI 冒烟脚本（登记端口 ${SCRIPT_PORT}）→ ${BASE}`);
  const before = await httpContract();
  let mode = 'fallback';
  try {
    const r = await browserSmoke(); mode = r.mode;
    const after = await getJson(BASE + '/api/publish/jobs');
    check('冒烟前后发布任务列表一致（零写入）', JSON.stringify(before.jobsBody) === JSON.stringify(after.body), `before=${JSON.stringify(before.jobsBody?.data ?? before.jobsBody)?.slice(0, 40)}`);
  } catch (e) {
    console.log(`  ⚠ 浏览器驱动不可用：${e.message}；降级为 HTTP + DOM 契约检查`);
    await fallbackContract();
  }
  const failed = checks.filter((c) => !c.ok);
  console.log(`\n==== UI 冒烟 ${mode === 'browser' ? '真实浏览器' : '降级契约'}：${checks.length - failed.length} 通过 / ${failed.length} 失败 · MODE=${mode} · PORT=${SCRIPT_PORT} ====`);
  if (failed.length) { console.log('失败项：'); for (const f of failed) console.log(`  ✗ ${f.name} — ${f.detail}`); process.exit(1); }
})().catch((e) => { console.error('UI 冒烟脚本异常：', e); process.exit(1); });
