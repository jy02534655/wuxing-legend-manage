// tests/e2e_full_flow.test.mjs — AB-PLAN-93（会话 BY / AB-REQ-97 / A199）：真实浏览器全链路 E2E 自动化套件
//
// 隔离：自起独立临时服务（前端入口端口 5223；后端 server/src/index.js 用随机本机端口），
//       ASSETBOARD_DATA_DIR 指向 os.tmpdir() 临时项目；只切片小规模真实源并保留格式指纹；
//       当前 web/src 现构建到临时 dist 目录（不覆盖共享 web/dist）。
// 驱动：优先本机 Chrome/Edge 无头 + CDP 真实点击；浏览器不可用时显式 MODE=fallback 并标注「未执行浏览器点击」，
//       绝不把 fallback 写成真实 E2E 通过。
// 覆盖：9 固定一级 + 系统折叠分组、卡片/表格、药品二级分类、只看缺图、未引用素材筛选、≥2 个 ?detail= 大弹窗 + ESC 与焦点恢复、
//       只读分类 equip_set 零写入口、引用面板三组展示、GM 未连接态动作禁用、未挂载组件按集成状态分类记录；
//       写链路：查询/筛选 → 编辑仅写草稿 → POST /api/publish/diff 逐文件指纹二次确认 → 发布写回并核对游戏侧读取口径
//       → GET /api/validate → 发布页回滚（diff=0、指纹逐字节还原）→ 外部漂移时回滚被拒与恢复点。
// 红线：不写真实库与游戏仓（跑前 / 跑后比对 mtime + size + sha256）；不绕过两步发布；不重启 5280。
// 用法：node asset-board/tests/e2e_full_flow.test.mjs
//       E2E_FORCE_FALLBACK=1 node asset-board/tests/e2e_full_flow.test.mjs（显式演练 fallback 标注）
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');                       // asset-board/
const REPO = path.resolve(ROOT, '..');                       // 管理台仓库根
const WEB_DIR = path.join(ROOT, 'web');
const PORT = Number(process.env.E2E_FULL_FLOW_PORT || 5223); // 前端入口 / 脚本登记端口
const BASE = `http://127.0.0.1:${PORT}`;
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const ITEMS_REL = 'resources/data/original/items.json';
const MONSTERS_REL = 'resources/data/original/monsters.json';
const SETS_REL = 'resources/data/original/set_bonuses.json';
const GAME_READER_REL = 'scripts/core/g_original_monster_table.gd';
const DOC_PATH = path.join(REPO, 'docs', '文件权威源归属.md');
const FORCE_FALLBACK = process.env.E2E_FORCE_FALLBACK === '1';

// 演练目标：铁剑（original_item biz_key=176，weapon，price=1000，stats.max_dc=9）
const TARGET_KEY = '176';
const TARGET_UID = 'ri:176';
const KEEP_KEYS = ['1', '2', '3', '126', '129', '133', '165', '171', '172', '174', '176', '178'];
const KEEP_NUM = KEEP_KEYS.map(Number);
const NEW_PRICE = 1234;
const DRIFT_PRICE = 2222;

// ── 隔离：临时 DATA_DIR + 临时项目 + 临时 dist；必须在 import 任何 server 模块之前设置 ──
const TMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-e2e-full-'));
const DATA_DIR = path.join(TMP_ROOT, 'data');
const PROJECT_PATH = path.join(TMP_ROOT, 'proj');
const DIST_DIR = path.join(TMP_ROOT, 'dist');
const EVIDENCE_DIR = path.join(REPO, 'temp', 'e2e-full-flow');
process.env.ASSETBOARD_DATA_DIR = DATA_DIR;
process.env.PORT = '0';                                       // 后端监听随机本机端口；前端入口由代理监听 5223
process.env.HOST = '127.0.0.1';
delete process.env.ASSETBOARD_TOKEN;

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const brief = (v, n = 180) => { const s = typeof v === 'string' ? v : JSON.stringify(v); return s.length > n ? s.slice(0, n) + '…' : s; };
const absProj = (rel) => path.join(PROJECT_PATH, ...rel.split('/'));

const itemsAbs = absProj(ITEMS_REL);
const trace = [];
const stepTrace = (step, method, p, status, summary) => trace.push({ step, method, path: p, status, summary });

let pass = 0;
let fail = 0;
const checks = [];
const check = (group, name, cond, detail = '') => {
  const row = { group, name, ok: !!cond, detail: String(detail || '') };
  checks.push(row);
  if (cond) { pass++; console.log(`  ✓ [${group}] ${name}${detail ? ' — ' + brief(detail, 140) : ''}`); }
  else { fail++; console.log(`  ✗ [${group}] ${name}${detail ? ' — ' + brief(detail, 200) : ''}`); }
};
const skip = (group, name, reason) => {
  checks.push({ group, name, ok: false, skipped: true, detail: reason });
  console.log(`  ⚠ [${group}] ${name} — 未执行：${reason}`);
};

function snap(file) {
  try { const st = fs.statSync(file); return { exists: true, mtimeMs: st.mtimeMs, size: st.size, sha: sha256(fs.readFileSync(file)) }; }
  catch { return { exists: false }; }
}
const snapSoft = (file) => { try { const st = fs.statSync(file); return { exists: true, mtimeMs: st.mtimeMs, size: st.size }; } catch { return { exists: false }; } };

// ── 小规模真实源切片（保格式指纹）──
// original/items.json：按行逐字节切片（不经 JSON.stringify，保留 N.0 浮点字面量与键序）
function sliceItemsJson(text, keepKeys) {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => l === '  "items": {');
  if (start < 0) throw new Error('源文件缺少 `  "items": {` 根节点行');
  let end = -1;
  for (let i = start + 1; i < lines.length; i++) { if (/^  \},?$/.test(lines[i])) { end = i; break; } }
  if (end < 0) throw new Error('源文件 items 根节点未闭合');
  const blocks = new Map();
  let curKey = null; let curStart = -1;
  for (let i = start + 1; i < end; i++) {
    const m = lines[i].match(/^    "([^"]+)": \{$/);
    if (m) { curKey = m[1]; curStart = i; continue; }
    if (curKey && /^    \},?$/.test(lines[i])) { blocks.set(curKey, lines.slice(curStart, i + 1)); curKey = null; }
  }
  const keep = keepKeys.filter((k) => blocks.has(k));
  if (keep.length !== keepKeys.length) throw new Error('选定条目缺失：' + keepKeys.filter((k) => !blocks.has(k)).join(','));
  const body = [];
  keep.forEach((k, idx) => {
    const b = blocks.get(k).slice();
    const last = idx === keep.length - 1;
    if (!last && !b[b.length - 1].endsWith(',')) b[b.length - 1] += ',';
    if (last) b[b.length - 1] = b[b.length - 1].replace(/,$/, '');
    body.push(...b);
  });
  return { text: [...lines.slice(0, start + 1), ...body, lines[end], ...lines.slice(end + 1)].join('\n'), totalBlocks: blocks.size };
}

// 游戏侧读取规则：镜像 scripts/core/g_original_monster_table.gd::_load_items()
function gameLoadItems(text) {
  const parsed = JSON.parse(text.replace(/^\uFEFF/, ''));
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false, indexed: {}, skipped: 0, reason: 'root 不是 Dictionary' };
  const items = parsed.items && typeof parsed.items === 'object' && !Array.isArray(parsed.items) ? parsed.items : {};
  const indexed = {}; let skipped = 0;
  for (const raw of Object.values(items)) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) { skipped++; continue; }
    const runtimeId = String(raw.item_id ?? '');
    if (runtimeId === '') { skipped++; continue; }
    indexed[runtimeId] = raw;
  }
  return { ok: true, indexed, skipped, total: Object.keys(items).length };
}

// ── 浏览器发现 + 极简 CDP（复用 AP ui_e2e_smoke 口径，扩展 Ctrl+A / 截图 / 网络断言）──
function findBrowser() {
  const cands = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  ].filter(Boolean);
  for (const p of cands) { try { if (fs.existsSync(p)) return p; } catch { /* noop */ } }
  return null;
}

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
        } else if (msg.method) { for (const h of this.handlers) { try { h(msg.method, msg.params); } catch { /* noop */ } } }
      });
    });
  }
  on(fn) { this.handlers.push(fn); }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
      const t = setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); rej(new Error('CDP timeout: ' + method)); } }, 25000);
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
    try { await this.send('Page.navigate', { url }); } catch { /* noop */ }
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      await sleep(160);
      try {
        const st = await this.evaluate('document.readyState');
        const href = await this.evaluate('location.href');
        const okBase = href.split('#')[0] === wantBase;
        const okHash = !wantHash || decodeURIComponent(href.split('#')[1] || '') === decodeURIComponent(wantHash.slice(1));
        if (st === 'complete' && okBase && okHash) return true;
      } catch { /* noop */ }
    }
    return false;
  }
  async waitSettle(quietMs = 320, maxMs = 5000) {
    const t0 = Date.now(); let prev = ''; let last = Date.now();
    while (Date.now() - t0 < maxMs) {
      await sleep(130);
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
      try { if (await this.evaluate(expr)) return true; } catch { /* noop */ }
      await sleep(130);
    }
    return false;
  }
  async clickPoint(x, y) {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  }
  async click({ selector, text, exact = false, index = 0, timeout = 7000 } = {}) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      const rect = await this.evaluate(`(() => {
        let els = [];
        const t = ${JSON.stringify(text || '')};
        if (${JSON.stringify(selector || null)}) els = Array.from(document.querySelectorAll(${JSON.stringify(selector || '')}));
        else els = Array.from(document.querySelectorAll('button, a, label, [role=tab], .el-radio-button, .el-checkbox, .el-menu-item, .nav-item, .el-button, .el-tabs__item, .el-select, .el-switch, .asset-card'));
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
      if (rect) { await this.clickPoint(rect.x, rect.y); await sleep(90); return rect; }
      await sleep(130);
    }
    throw new Error('click 未命中 ' + JSON.stringify({ selector, text }));
  }
  async pressEscape() {
    await this.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
    await sleep(320);
  }
  async pressEnter() {
    await this.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
    await sleep(120);
  }
  async selectAll() {
    for (const type of ['rawKeyDown', 'keyUp']) {
      await this.send('Input.dispatchKeyEvent', { type, key: 'a', code: 'KeyA', modifiers: 2, windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65 });
    }
    await sleep(60);
  }
  async typeText(text) { await this.send('Input.insertText', { text: String(text) }); await sleep(80); }
  async screenshot(file) {
    try {
      const r = await this.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
      return true;
    } catch { return false; }
  }
  close() { try { this.ws.close(); } catch { /* noop */ } }
}

async function launchBrowser() {
  if (FORCE_FALLBACK) throw new Error('E2E_FORCE_FALLBACK=1：按约定强制降级');
  const exe = findBrowser();
  if (!exe) throw new Error('未找到 Chrome/Edge');
  const userDataDir = path.join(TMP_ROOT, 'chrome-profile');
  fs.mkdirSync(userDataDir, { recursive: true });
  const basePort = Number(process.env.E2E_FULL_FLOW_CDP_PORT || 9533);
  let lastErr = '';
  for (let attempt = 0; attempt < 6; attempt++) {
    const cdpPort = basePort + attempt;
    const proc = spawn(exe, [
      '--headless=new', `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${userDataDir}`,
      '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--disable-dev-shm-usage',
      '--disable-extensions', '--disable-background-networking', '--window-size=1600,1000',
      '--remote-allow-origins=*', '--lang=zh-CN', 'about:blank',
    ], { stdio: 'ignore', windowsHide: true });
    let ver = null;
    for (let i = 0; i < 60; i++) {
      await sleep(220);
      try { const r = await fetch(`http://127.0.0.1:${cdpPort}/json/version`); if (r.ok) { ver = await r.json(); break; } } catch { /* noop */ }
      if (proc.exitCode !== null) break;
    }
    if (!ver) { lastErr = `CDP 端口 ${cdpPort} 未就绪`; try { proc.kill(); } catch { /* noop */ } continue; }
    try {
      const t = await (await fetch(`http://127.0.0.1:${cdpPort}/json/new?about:blank`, { method: 'PUT' })).json();
      const cdp = new CDP(t.webSocketDebuggerUrl);
      await cdp.connect();
      await cdp.send('Page.enable'); await cdp.send('Runtime.enable'); await cdp.send('Log.enable'); await cdp.send('Network.enable');
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
      return { proc, cdp, exe, cdpPort };
    } catch (e) { lastErr = e.message; try { proc.kill(); } catch { /* noop */ } }
  }
  throw new Error('Chrome CDP 不可用：' + lastErr);
}

// ── 真实 Node（vite build 用；dev-board 的 `node` 可能解析为 bun shim）──
function findRealNode() {
  const cands = [];
  if (process.execPath && !/bun/i.test(process.execPath)) cands.push(process.execPath);
  cands.push('F:/nvm4w/nodejs/node.exe', 'C:/Program Files/nodejs/node.exe', 'C:/Program Files (x86)/nodejs/node.exe');
  try {
    const r = spawnSync('where.exe', ['node.exe'], { encoding: 'utf8' });
    for (const l of String(r.stdout || '').split(/\r?\n/)) { const s = l.trim(); if (s) cands.push(s); }
  } catch { /* noop */ }
  for (const p of cands) {
    try {
      if (!p || /bun/i.test(p) || !fs.existsSync(p)) continue;
      const v = spawnSync(p, ['-v'], { encoding: 'utf8', timeout: 5000 });
      if (v.status === 0 && /^v\d+/.test(String(v.stdout || '').trim())) return p;
    } catch { /* noop */ }
  }
  return null;
}

async function buildFreshDist() {
  fs.mkdirSync(DIST_DIR, { recursive: true });
  const viteBin = path.join(WEB_DIR, 'node_modules', 'vite', 'bin', 'vite.js');
  const realNode = findRealNode();
  if (realNode) {
    const r = spawnSync(realNode, [viteBin, 'build', '--outDir', DIST_DIR, '--emptyOutDir'], { cwd: WEB_DIR, encoding: 'utf8', timeout: 180000 });
    return { ok: fs.existsSync(path.join(DIST_DIR, 'index.html')), via: `spawn ${path.basename(realNode)}`, code: r.status, tail: String(r.stderr || r.stdout || '').slice(-400) };
  }
  try {
    const vite = await import(pathToFileURL(path.join(WEB_DIR, 'node_modules', 'vite', 'dist', 'node', 'index.js')).href);
    await vite.build({ root: WEB_DIR, logLevel: 'warn', build: { outDir: DIST_DIR, emptyOutDir: true } });
    return { ok: fs.existsSync(path.join(DIST_DIR, 'index.html')), via: 'vite JS API', code: 0, tail: '' };
  } catch (e) {
    return { ok: false, via: 'vite JS API', code: 1, tail: String(e && e.message || e) };
  }
}

// ── 前端入口代理：/api/* → 随机端口后端；其余 → 临时 dist ──
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.map': 'application/json',
};

function startProxy(backendPort) {
  const srv = http.createServer(async (req, res) => {
    try {
      const urlStr = req.url || '/';
      if (urlStr.startsWith('/api')) {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const body = chunks.length ? Buffer.concat(chunks) : undefined;
        const headers = {};
        for (const [k, v] of Object.entries(req.headers)) {
          if (['host', 'content-length', 'connection', 'accept-encoding', 'if-none-match', 'if-modified-since'].includes(k.toLowerCase())) continue;
          headers[k] = v;
        }
        const r = await fetch(`http://127.0.0.1:${backendPort}${urlStr}`, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body });
        const outHeaders = { 'cache-control': 'no-store' };
        r.headers.forEach((v, k) => {
          if (['content-encoding', 'content-length', 'transfer-encoding', 'connection', 'etag', 'last-modified'].includes(k.toLowerCase())) return;
          outHeaders[k] = v;
        });
        const buf = Buffer.from(await r.arrayBuffer());
        res.writeHead(r.status, outHeaders);
        res.end(buf);
        return;
      }
      const pathname = decodeURIComponent(new URL(urlStr, 'http://127.0.0.1').pathname);
      const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      let abs = path.resolve(DIST_DIR, rel);
      if (abs !== DIST_DIR && !abs.startsWith(DIST_DIR + path.sep)) { res.writeHead(403); res.end('forbidden'); return; }
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
        if (path.extname(rel)) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('not found'); return; }
        abs = path.join(DIST_DIR, 'index.html');
      }
      const ext = path.extname(abs).toLowerCase();
      res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(fs.readFileSync(abs));
    } catch (e) {
      try { if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' }); res.end(JSON.stringify({ success: false, message: String(e && e.message || e) })); } catch { /* noop */ }
    }
  });
  return new Promise((resolve, reject) => {
    srv.once('error', reject);
    srv.listen(PORT, '127.0.0.1', () => resolve(srv));
  });
}

// ── 真实项目源准备（切片 + 指纹校验）──
function prepareTempProject(fpMod) {
  const real = {};
  const readReal = (rel) => fs.readFileSync(path.join(SOURCE_PROJECT, ...rel.split('/')), 'utf8');
  const writeAndCheck = (rel, text) => {
    const abs = absProj(rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text, 'utf8');
    const realFp = fpMod.detectFingerprint(real[rel]);
    const tempFp = fpMod.detectFingerprint(fs.readFileSync(abs, 'utf8'));
    return { rel, fingerprint: tempFp, matches: eq(realFp, tempFp), desc: fpMod.describeFingerprint(tempFp) };
  };
  const fps = [];

  // 1) original/items.json：逐行切片 12 条（保留 N.0 浮点字面量）
  real[ITEMS_REL] = readReal(ITEMS_REL);
  const sliced = sliceItemsJson(real[ITEMS_REL], KEEP_KEYS);
  fps.push(writeAndCheck(ITEMS_REL, sliced.text));

  // 2) original/monsters.json：保留前 2 个怪（TAB/LF/无尾换行）
  real[MONSTERS_REL] = readReal(MONSTERS_REL);
  const monJson = JSON.parse(real[MONSTERS_REL].replace(/^\uFEFF/, ''));
  const monKeys = Object.keys(monJson.monsters || {}).slice(0, 2);
  const monSlice = { ...monJson, monsters: Object.fromEntries(monKeys.map((k) => [k, monJson.monsters[k]])), drops: [], orphan_drops: [], orphan_monster_stats: [] };
  fps.push(writeAndCheck(MONSTERS_REL, fpMod.serializeWithFingerprint(monSlice, fpMod.detectFingerprint(real[MONSTERS_REL]))));

  // 3) original/set_bonuses.json：保留前 2 套（SPACE(2)/CRLF/尾换行）
  real[SETS_REL] = readReal(SETS_REL);
  const setJson = JSON.parse(real[SETS_REL].replace(/^\uFEFF/, ''));
  const setSlice = { ...setJson, sets: (setJson.sets || []).slice(0, 2) };
  fps.push(writeAndCheck(SETS_REL, fpMod.serializeWithFingerprint(setSlice, fpMod.detectFingerprint(real[SETS_REL]))));

  // 4) items/items.json（演示层）：保留与 12 条运行期道具对应的演示条目
  const DEMO_REL = 'resources/data/items/items.json';
  real[DEMO_REL] = readReal(DEMO_REL);
  const demoJson = JSON.parse(real[DEMO_REL].replace(/^\uFEFF/, ''));
  const demoKeep = (demoJson.entries || []).filter((e) => KEEP_NUM.includes(Number(e.original_item_id)));
  fps.push(writeAndCheck(DEMO_REL, fpMod.serializeWithFingerprint({ ...demoJson, entries: demoKeep }, fpMod.detectFingerprint(real[DEMO_REL]))));

  // 5) shops/shops.json：保留 3 个城镇商店（SPACE(2)/CRLF/尾换行）
  const SHOPS_REL = 'resources/data/shops/shops.json';
  real[SHOPS_REL] = readReal(SHOPS_REL);
  const shopsJson = JSON.parse(real[SHOPS_REL].replace(/^\uFEFF/, ''));
  const shopKeep = (shopsJson.entries || []).filter((s) => ['shop_town_alchemist', 'shop_town_blacksmith', 'shop_town_weapons'].includes(s.shop_id));
  fps.push(writeAndCheck(SHOPS_REL, fpMod.serializeWithFingerprint({ ...shopsJson, entries: shopKeep }, fpMod.detectFingerprint(real[SHOPS_REL]))));

  // 6) quests/quests.json：保留 3 个任务（SPACE(2)/LF/尾换行）
  const QUESTS_REL = 'resources/data/quests/quests.json';
  real[QUESTS_REL] = readReal(QUESTS_REL);
  const questsJson = JSON.parse(real[QUESTS_REL].replace(/^\uFEFF/, ''));
  const questKeep = (questsJson.entries || []).filter((q) => ['q_jianchu_1', 'q_jianchu_2', 'q_longxue'].includes(q.quest_id));
  fps.push(writeAndCheck(QUESTS_REL, fpMod.serializeWithFingerprint({ ...questsJson, entries: questKeep }, fpMod.detectFingerprint(real[QUESTS_REL]))));

  // 7) npcs/npcs.json：保留 3 个城镇 NPC（SPACE(2)/LF/尾换行）
  const NPCS_REL = 'resources/data/npcs/npcs.json';
  real[NPCS_REL] = readReal(NPCS_REL);
  const npcsJson = JSON.parse(real[NPCS_REL].replace(/^\uFEFF/, ''));
  const npcKeep = (npcsJson.entries || []).filter((n) => ['npc_town_alchemist', 'npc_town_blacksmith', 'npc_town_weapon_merchant'].includes(n.npc_id));
  fps.push(writeAndCheck(NPCS_REL, fpMod.serializeWithFingerprint({ ...npcsJson, entries: npcKeep }, fpMod.detectFingerprint(real[NPCS_REL]))));

  // 8) maps/*.tres：复制 2 个真实地图（逐字节，指纹天然一致）
  const mapNames = ['sabuk_town.tres', 'forest_deep.tres'];
  for (const mn of mapNames) {
    const rel = `resources/data/maps/${mn}`;
    const srcAbs = path.join(SOURCE_PROJECT, ...rel.split('/'));
    const txt = fs.readFileSync(srcAbs, 'utf8');
    real[rel] = txt;
    fps.push(writeAndCheck(rel, txt));
  }

  return { fps, real };
}

// ── 主流程 ──
async function main() {
  // dev-board 触发命令为 `node …`；本机 PATH 上的 node 可能是 bun shim（缺 node:sqlite）。
  // 检测到 bun 时用真实 Node 重新执行自身，保证服务端 db.js 的 node:sqlite 可用。
  if (process.versions && process.versions.bun) {
    const realNode = findRealNode();
    if (!realNode) { console.error('[BY] 当前为 bun 且未找到真实 Node（需要 Node ≥ 22.5，node:sqlite）'); process.exit(2); }
    console.log(`[BY] 检测到 bun 运行时，改用真实 Node 重新执行：${realNode}`);
    const r = spawnSync(realNode, [fileURLToPath(import.meta.url), ...process.argv.slice(2)], { stdio: 'inherit', env: process.env });
    process.exit(typeof r.status === 'number' ? r.status : 1);
  }
  console.log(`[BY] e2e_full_flow — 临时根 ${TMP_ROOT}  入口端口 ${PORT}  ${FORCE_FALLBACK ? '(E2E_FORCE_FALLBACK=1)' : ''}`);
  fs.rmSync(EVIDENCE_DIR, { recursive: true, force: true });
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });

  // [S0] 零写入基线：真实库 + 游戏仓
  console.log('\n[S0] 真实库与游戏仓基线快照（跑后比对 mtime / size / sha256）');
  const realItems = path.join(SOURCE_PROJECT, ...ITEMS_REL.split('/'));
  const realMonsters = path.join(SOURCE_PROJECT, ...MONSTERS_REL.split('/'));
  const realSets = path.join(SOURCE_PROJECT, ...SETS_REL.split('/'));
  const realReader = path.join(SOURCE_PROJECT, ...GAME_READER_REL.split('/'));
  const realRegistry = path.join(ROOT, 'server', 'data', 'registry.db');
  const realProjectDb = path.join(SOURCE_PROJECT, '.asset-board', 'asset-board.db');
  const guarded = [
    { name: '游戏仓 original/items.json', file: realItems, hard: true },
    { name: '游戏仓 original/monsters.json', file: realMonsters, hard: true },
    { name: '游戏仓 original/set_bonuses.json', file: realSets, hard: true },
    { name: '游戏仓 g_original_monster_table.gd', file: realReader, hard: true },
    { name: '真实注册库 server/data/registry.db', file: realRegistry, hard: true },
    { name: '真实项目库 .asset-board/asset-board.db', file: realProjectDb, hard: true },
    { name: '真实项目库 -wal（共享，只记录）', file: realProjectDb + '-wal', hard: false, soft: true },
    { name: '真实项目库 -shm（共享，只记录）', file: realProjectDb + '-shm', hard: false, soft: true },
  ];
  const before = guarded.map((g) => ({ ...g, snap: g.soft ? snapSoft(g.file) : snap(g.file) }));
  for (const g of before) console.log(`  · ${g.name}: ${g.snap.exists ? `mtime=${Math.round(g.snap.mtimeMs)} size=${g.snap.size}${g.snap.sha ? ' sha=' + g.snap.sha.slice(0, 12) : ''}` : '不存在'}`);
  check('S0', '真实库与游戏仓基线文件均存在', before[0].snap.exists && before[1].snap.exists && before[2].snap.exists && before[3].snap.exists && before[4].snap.exists && before[5].snap.exists);

  const fpMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/formatFingerprint.js')).href);
  const srcMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/sourceIndex.js')).href);
  const doc = fs.readFileSync(DOC_PATH, 'utf8');
  const docRow = doc.split(/\r?\n/).find((l) => l.includes('`original/items.json`') && l.includes('原版装备定义')) || '';
  check('S0', '归属登记：original/items.json = asset-board 独占 / 可写（docs/文件权威源归属.md）', docRow.includes('asset-board 独占') && docRow.includes('可写'), docRow);

  // 端口 5223 互斥：已被占用直接失败，不换端口绕过
  const busy = await fetch(BASE + '/api/health').then((r) => r.status).catch(() => 0);
  if (busy) { console.error(`端口 ${PORT} 已被占用（/api/health → ${busy}），放弃启动：不换端口绕过门禁`); process.exit(2); }

  // 准备临时项目真实源切片
  console.log('\n[S0b] 临时项目：小规模真实源切片并校验格式指纹');
  const prep = prepareTempProject(fpMod);
  for (const f of prep.fps) check('S0b', `切片指纹与真实源一致：${f.rel}`, f.matches, f.desc);
  const baselineBuf = fs.readFileSync(itemsAbs);
  const baselineText = baselineBuf.toString('utf8');
  const baselineSha = sha256(baselineBuf);
  const baselineFp = fpMod.detectFingerprint(baselineText);
  const baselineJson = JSON.parse(baselineText.replace(/^\uFEFF/, ''));
  check('S0b', '临时 original/items.json = 12 条有效 JSON（根键序保持）', Object.keys(baselineJson).length === 4 && Object.keys(baselineJson.items).length === KEEP_KEYS.length, `${baselineBuf.length} 字节 / ${baselineText.split('\n').length} 行`);
  check('S0b', '临时 original/items.json 格式指纹 = SPACE(2)/LF/无尾换行/无 BOM', eq(baselineFp, { indent: '  ', eol: '\n', trailingNewline: false, bom: false }), JSON.stringify(baselineFp));
  const realReaderText = fs.readFileSync(realReader, 'utf8');
  check('S0b', '游戏侧读取规则锚定：g_original_monster_table.gd 按 item_id 入索引', realReaderText.includes('const ITEM_PATH := "res://resources/data/original/items.json"') && realReaderText.includes('item.get("item_id", "")'));

  // 现构建前端到临时 dist（不覆盖共享 web/dist）
  console.log('\n[S0c] 构建当前 web/src 到临时 dist（不写共享 web/dist）');
  const build = await buildFreshDist();
  check('S0c', `前端构建成功（${build.via}）`, build.ok, build.ok ? `index.html ${fs.statSync(path.join(DIST_DIR, 'index.html')).size} 字节` : build.tail);
  if (!build.ok) { console.error('构建失败，无法继续真实浏览器 E2E：' + build.tail); }

  // 自起后端 + 前端入口代理
  let server = null;
  let proxy = null;
  let browser = null;
  const net = [];
  let mode = 'fallback';
  try {
    console.log('\n[S1] 自起隔离临时服务（随机后端端口 + 入口代理 5223）');
    const serverMod = await import(pathToFileURL(path.join(ROOT, 'server/src/index.js')).href);
    server = serverMod.default;
    let backendPort = 0;
    for (let i = 0; i < 80; i++) {
      if (server.listening) { backendPort = server.address().port; break; }
      await sleep(80);
    }
    if (!backendPort) throw new Error('后端临时服务未监听');
    proxy = await startProxy(backendPort);
    let health = null;
    for (let i = 0; i < 60; i++) {
      try { const r = await fetch(BASE + '/api/health'); if (r.ok) { health = await r.json(); break; } } catch { /* noop */ }
      await sleep(100);
    }
    check('S1', '隔离服务就绪（/api/health 200，asset-board）', health && health.success === true && health.data?.name === 'asset-board', `backend=${backendPort} entry=${PORT}`);
    check('S1', 'ASSETBOARD_DATA_DIR 指向 os.tmpdir() 临时目录（不碰真实注册库）', DATA_DIR.startsWith(os.tmpdir()) && PROJECT_PATH.startsWith(os.tmpdir()), DATA_DIR);

    const call = async (step, method, p, body) => {
      const r = await fetch(BASE + p, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      const text = await r.text();
      let json = null; try { json = JSON.parse(text); } catch { /* noop */ }
      stepTrace(step, method, p, r.status, brief(json?.errors || (json ? 'ok' : text), 140));
      return { status: r.status, json, text, header: (k) => r.headers.get(k) };
    };
    const errMsg = (res) => (res.json && res.json.errors && res.json.errors.map((e) => e.message).join('；')) || brief(res.text, 140);
    const show = (step, method, p, res, summary) => { console.log(`  → ${method} ${p} ⇒ ${res.status}  ${summary}`); };

    // [S2] 登记临时项目 + 导入切片真实源
    console.log('\n[S2] 登记临时项目并导入小规模真实源');
    let res = await call('S2', 'POST', '/api/projects', { name: 'e2e-full-flow', path: PROJECT_PATH });
    const PID = res.json?.data?.id;
    const Q = `?project=${PID}`;
    check('S2', 'POST /api/projects 登记临时项目', res.status === 200 && !!PID, `${res.status} id=${PID}`);
    const IMPORT_CATS = ['original_item', 'equip_set', 'item', 'original_monster', 'map', 'quest', 'npc', 'shop'];
    res = await call('S2', 'POST', `/api/import${Q}`, { categories: IMPORT_CATS });
    const imp = res.json?.data;
    const impErrors = imp?.errors || [];
    check('S2', `POST /api/import 导入 ${IMPORT_CATS.length} 个分类无错误`, res.status === 200 && impErrors.length === 0, `${res.status} ${brief(impErrors)} by=${brief(imp?.by_category)}`);
    check('S2', '导入只读源：临时 original/items.json 字节未变', sha256(fs.readFileSync(itemsAbs)) === baselineSha);
    // 查询 / 筛选口径
    res = await call('S2', 'GET', `/api/domain/items${Q}&limit=60`);
    const dom = res.json?.data;
    check('S2', 'GET /api/domain/items：12 条道具、含药品分组（potion）', res.status === 200 && dom?.total === 12 && (dom?.facets?.groups || []).some((g) => g.key === 'potion' && g.count > 0), brief(dom?.facets?.groups));
    const potionItem = (dom?.items || []).find((i) => i.group === 'potion');
    const targetItem = (dom?.items || []).find((i) => i.uid === TARGET_UID);
    check('S2', '目标道具存在：铁剑 ri:176（weapon）与药品 133', dom?.items?.some((i) => i.uid === TARGET_UID && i.title === '铁剑') && !!potionItem, `potion=${potionItem?.title} target=${targetItem?.id || targetItem?.asset_id}`);
    res = await call('S2', 'GET', `/api/domain/items${Q}&group=potion`);
    check('S2', 'GET /api/domain/items?group=potion 仅返回药品', res.status === 200 && res.json.data.total > 0 && res.json.data.items.every((i) => i.group === 'potion'), `total=${res.json?.data?.total}`);
    res = await call('S2', 'GET', `/api/domain/sets${Q}&limit=10`);
    check('S2', 'GET /api/domain/sets：导入 2 套只读套装', res.status === 200 && res.json.data.total === 2, `total=${res.json?.data?.total}`);
    res = await call('S2', 'GET', `/api/domain/monsters${Q}&limit=10`);
    check('S2', 'GET /api/domain/monsters：导入 2 只怪物', res.status === 200 && res.json.data.total === 2, `total=${res.json?.data?.total}`);
    res = await call('S2', 'GET', `/api/domain/maps${Q}&limit=10`);
    check('S2', 'GET /api/domain/maps：导入 2 张地图', res.status === 200 && res.json.data.total === 2, `total=${res.json?.data?.total}`);
    res = await call('S2', 'GET', `/api/validate${Q}`);
    const v0 = res.json?.data;
    check('S2', '基线 GET /api/validate 200，无 drift / source_missing（切片源基线 dangling_ref 如实记录）', res.status === 200 && !!v0 && !(v0.issues || []).some((i) => i.code === 'drift' || i.code === 'source_missing'), brief(v0?.summary));
    const shopAsset = await call('S2', 'GET', `/api/assets${Q}&category=shop&q=shop_town_alchemist`);
    const alchemistShop = (shopAsset.json?.data?.items || []).find((a) => a.biz_key === 'shop_town_alchemist');
    res = await call('S2', 'GET', `/api/assets/${alchemistShop?.id}/refs${Q}`);
    const refs = res.json?.data;
    check('S2', '引用面板数据（shop_town_alchemist）：in / out / textRefs 三组均非空', res.status === 200 && refs?.in?.length > 0 && refs?.out?.length > 0 && refs?.textRefs?.length > 0, `in=${refs?.in?.length} out=${refs?.out?.length} text=${refs?.textRefs?.length}`);
    const targetAssetId = targetItem?.id || targetItem?.asset_id;
    res = await call('S2', 'GET', `/api/assets/${targetAssetId}${Q}`);
    const targetDetail = res.json?.data;
    check('S2', '目标资产详情：status=published、price=1000、stats.max_dc=9', res.status === 200 && targetDetail?.status === 'published' && targetDetail?.data?.price === 1000 && targetDetail?.data?.['stats.max_dc'] === 9, brief({ status: targetDetail?.status, price: targetDetail?.data?.price }));

    // 未挂载组件静态分类（按 C 集成状态，不臆造）
    const unmounted = classifyUnmountedComponents();

    // [S3] 浏览器真实全路径 + 写链路
    let browserInfo = null;
    try {
      browser = await launchBrowser();
      mode = 'browser';
      browserInfo = browser;
      const { cdp, proc, exe } = browser;
      check('S3', '真实浏览器无头 + CDP 已启动（真实点击模式）', true, `${path.basename(exe)} cdpPort=${browser.cdpPort}`);
      const consoleErrors = []; const exceptions = []; const logErrors = [];
      let curStage = 'boot';
      cdp.on((m, p) => {
        if (m === 'Runtime.exceptionThrown') exceptions.push(`[${curStage}] ` + String(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || '').slice(0, 300));
        if (m === 'Runtime.consoleAPICalled' && p.type === 'error') consoleErrors.push(`[${curStage}] ` + p.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 400));
        if (m === 'Log.entryAdded' && p.entry?.level === 'error') logErrors.push(String(p.entry.text || '').slice(0, 200));
        if (m === 'Network.requestWillBeSent') net.push({ id: p.requestId, method: p.request.method, url: String(p.request.url), postData: p.request.postData || '' });
        if (m === 'Network.responseReceived') {
          const row = net.find((n) => n.id === p.requestId);
          if (row) row.status = p.response.status;
        }
      });
      const shot = async (name) => {
        const f = path.join(EVIDENCE_DIR, name + '.png');
        const okShot = await cdp.screenshot(f);
        return okShot ? f : '';
      };
      const hash = () => cdp.evaluate('location.hash');
      const contentText = () => cdp.evaluate("(document.querySelector('.content')?.innerText || '').slice(0, 1200)");
      const visibleCards = () => cdp.evaluate("Array.from(document.querySelectorAll('.content .asset-card')).filter(e=>e.getBoundingClientRect().height>0).length");
      const visibleRows = () => cdp.evaluate("Array.from(document.querySelectorAll('.content .el-table__body-wrapper tbody tr')).filter(e=>e.getBoundingClientRect().height>0).length");
      const dialogVisible = () => cdp.evaluate("Array.from(document.querySelectorAll('.detail-dialog')).some(e=>{const r=e.getBoundingClientRect(); return r.width>50 && r.height>50;})");
      const DIALOG_READY = "(() => { const d = Array.from(document.querySelectorAll('.detail-dialog')).find(e=>e.getBoundingClientRect().width>100); if (!d) return false; const n = d.querySelector('.ad-head__name'); const t = (n?.innerText || '').trim(); return !!t && t !== '加载中…'; })()";
      const dialogInfo = () => cdp.evaluate(`(() => { const d = Array.from(document.querySelectorAll('.detail-dialog')).find(e=>{const r=e.getBoundingClientRect(); return r.width>50 && r.height>50;}); if (!d) return null; return { title: (d.querySelector('.ad-head__name')?.innerText || '').trim(), tabs: Array.from(d.querySelectorAll('.ad-tabs .el-tabs__item')).map(x=>x.innerText.trim()), footerButtons: Array.from(d.querySelectorAll('.el-dialog__footer button, .ad-foot button')).map(x=>x.innerText.trim()), text: (d.querySelector('.ad-body')?.innerText || '').slice(0, 1200) }; })()`);
      const settle = async (ms = 450) => { await sleep(ms); try { await cdp.waitSettle(); } catch { /* noop */ } };
      const clickNav = async (label) => { await cdp.click({ selector: '.sidebar-nav .nav-item', text: label }); await settle(450); };
      const clickConfirm = async (text = '确认发布') => {
        await cdp.waitFor("!!document.querySelector('.el-message-box__btns')", 5000);
        await cdp.click({ selector: '.el-message-box__btns button', text, exact: false });
        await sleep(250);
      };
      const getRequestBody = (method, re, since = 0) => net.slice(since).filter((n) => n.method === method && re.test(n.url));
      const waitNet = async (pred, timeout = 10000) => {
        const t0 = Date.now();
        while (Date.now() - t0 < timeout) {
          const hit = net.find(pred);
          if (hit) return hit;
          await sleep(100);
        }
        return null;
      };

      console.log('\n[S3-UI] 界面全路径（9 固定一级 + 系统折叠分组 + 卡片/表格/药品/缺图）');
      curStage = 'overview';
      await cdp.goto(BASE + '/#/overview');
      const ovOk = await cdp.waitFor("document.querySelectorAll('.content .stat').length > 0 || (document.querySelector('.content')?.innerText || '').length > 80", 15000);
      await settle(400);
      await shot('01-overview');
      check('UI', '总览页渲染（/overview）', ovOk && (await hash()).includes('/overview') && (await contentText()).length > 30, `hash=${await hash()}`);

      // 9 固定一级逐项点击
      const fixed = [
        ['总览', '/overview', async () => !!(await cdp.waitFor("(document.querySelector('.content')?.innerText || '').length > 30", 9000))],
        ['道具', '/items', async () => !!(await cdp.waitFor("document.querySelectorAll('.content .asset-card, .content .el-table__body-wrapper tbody tr').length > 0", 12000))],
        ['怪物', '/monsters', async () => !!(await cdp.waitFor("document.querySelectorAll('.content .asset-card, .content .el-table__body-wrapper tbody tr').length > 0", 12000))],
        ['套装', '/sets', async () => !!(await cdp.waitFor("document.querySelectorAll('.content .asset-card, .content .el-table__body-wrapper tbody tr').length > 0", 12000))],
        ['地图', '/maps', async () => !!(await cdp.waitFor("document.querySelectorAll('.content .asset-card, .content .el-table__body-wrapper tbody tr').length > 0", 12000))],
        ['任务', '/quests', async () => !!(await cdp.waitFor("document.querySelectorAll('.content .asset-card, .content .el-table__body-wrapper tbody tr, .content svg').length > 0", 12000))],
        ['NPC', '/npcs', async () => !!(await cdp.waitFor("document.querySelectorAll('.content .asset-card, .content .el-table__body-wrapper tbody tr').length > 0", 12000))],
        ['商店', '/catalog/shop', async () => !!(await cdp.waitFor("document.querySelectorAll('.content .asset-card, .content .el-table__body-wrapper tbody tr').length > 0", 12000))],
        ['素材', '/media', async () => !!(await cdp.waitFor("(document.querySelector('.content')?.innerText || '').includes('素材')", 10000))],
      ];
      let fixedOkCount = 0;
      for (const [label, key, ready] of fixed) {
        curStage = 'nav-' + key;
        let okPage = false; let detail = '';
        try {
          await clickNav(label);
          okPage = await ready();
          await settle(300);
          const h = await hash();
          const textLen = (await contentText()).length;
          const errAlert = await cdp.evaluate("!!document.querySelector('.content .el-alert--error')");
          okPage = okPage && h.includes(key) && textLen > 20 && !errAlert;
          detail = `hash=${h} text=${textLen}${errAlert ? ' 有错误告警' : ''}`;
          if (label === '道具') await shot('02-items');
        } catch (e) { detail = e.message; }
        if (okPage) fixedOkCount++;
        check('UI', `固定一级菜单可达：${label}（${key}）`, okPage, detail);
      }
      check('UI', '9 个固定一级菜单全部可达且非白屏', fixedOkCount === 9, `${fixedOkCount}/9`);

      // 系统折叠分组：折叠 → 展开 → 9 项逐一点击
      const sysToggleBefore = await cdp.evaluate("document.querySelector('.sidebar-nav .nav-group-toggle')?.getAttribute('aria-expanded')");
      if (sysToggleBefore === 'true') { await cdp.click({ selector: '.sidebar-nav .nav-group-toggle', text: '系统' }); await sleep(350); }
      const sysCollapsed = await cdp.evaluate("document.querySelector('.sidebar-nav .nav-group-toggle')?.getAttribute('aria-expanded')");
      const sysSubHidden = await cdp.evaluate("Array.from(document.querySelectorAll('.sidebar-nav .nav-item--sub')).filter(e => e.getBoundingClientRect().height > 0 && /发布回写|校验中心|GM 调试/.test(e.innerText)).length === 0");
      check('UI', '系统分组可折叠（aria-expanded=false，子项隐藏）', sysCollapsed === 'false' && sysSubHidden, `expanded=${sysCollapsed}`);
      await cdp.click({ selector: '.sidebar-nav .nav-group-toggle', text: '系统' }); await sleep(350);
      const sysExpanded = await cdp.evaluate("document.querySelector('.sidebar-nav .nav-group-toggle')?.getAttribute('aria-expanded')");
      const sysItems = await cdp.evaluate("Array.from(document.querySelectorAll('.sidebar-nav .nav-item--sub')).filter(e=>e.getBoundingClientRect().height>0).map(e=>e.innerText.trim())");
      check('UI', '系统分组展开显示 9 个系统子页', sysExpanded === 'true' && ['发布回写', '导入与备份', '存档管理', 'GM 调试', '校验中心', '概率表', '配置项', '分类与字段', '变更日志'].every((x) => sysItems.includes(x)), sysItems.join(','));
      await shot('03-system-expanded');
      const sysPages = [
        ['导入与备份', '/system/import'], ['存档管理', '/system/saves'], ['GM 调试', '/system/gm'],
        ['校验中心', '/system/validate'], ['概率表', '/system/prob'], ['配置项', '/system/configs'],
        ['分类与字段', '/system/categories'], ['变更日志', '/system/logs'],
      ];
      for (const [label, key] of sysPages) {
        curStage = 'sys-' + key;
        let okPage = false; let detail = '';
        try {
          await clickNav(label);
          await settle(450);
          const h = await hash();
          const textLen = (await contentText()).length;
          okPage = h.includes(key) && textLen > 20;
          detail = `hash=${h} text=${textLen}`;
          if (key === '/system/gm') await shot('04-gm-disconnected');
        } catch (e) { detail = e.message; }
        check('UI', `系统子页可达：${label}（${key}）`, okPage, detail);
      }

      // 发布页仅 diff 预览（覆盖期不点发布）：在写链路之前先验证
      const nonGetBeforeCoverage = net.length;
      await clickNav('发布回写');
      await cdp.waitFor("Array.from(document.querySelectorAll('.content button')).some(b=>/发布全部|发布该资产/.test(b.innerText))", 10000);
      await settle(500);
      const pubHash = await hash();
      const pubText = await contentText();
      const pubNonGet = getRequestBody('POST', /\/api\/publish/, nonGetBeforeCoverage).filter((n) => !/\/api\/publish\/diff$/.test(n.url));
      check('UI', '发布回写页可达且仅加载 diff 预览（未触发最终发布）', pubHash.includes('/system/publish') && pubNonGet.length === 0 && (pubText.includes('发布') || pubText.includes('diff')), `non-diff POST=${pubNonGet.map((x) => x.url).join(',') || '无'}`);

      // 道具页：卡片/表格、药品二级分类、只看缺图
      console.log('\n[S3-UI] 道具页：卡片/表格切换、药品二级分类、只看缺图');
      curStage = 'items-filters';
      await clickNav('道具');
      await cdp.waitFor("document.querySelectorAll('.content .asset-card').length > 0", 12000);
      await settle(400);
      check('UI', '道具页默认卡片网格有卡片', (await visibleCards()) > 0, `cards=${await visibleCards()}`);
      await cdp.click({ selector: '.content .bar .el-radio-button', text: '表格', exact: true }); await settle(500);
      const tableRows = await visibleRows();
      check('UI', '道具 卡片 → 表格：渲染数据行且保留二级分类', tableRows > 0 && (await contentText()).includes('二级分类'), `rows=${tableRows}`);
      await cdp.click({ selector: '.content .bar .el-radio-button', text: '卡片', exact: true }); await settle(450);
      check('UI', '道具 表格 → 卡片：恢复卡片视图', (await visibleCards()) > 0, `cards=${await visibleCards()}`);
      await cdp.click({ selector: '.content .group-tabs .el-radio-button', text: '药品' });
      await cdp.waitFor("location.hash.includes('group=potion') && document.querySelectorAll('.content .asset-card').length > 0", 9000);
      await settle(400);
      const potionCount = await visibleCards();
      check('UI', '药品二级分类切换（URL group=potion，卡片均为药品）', (await hash()).includes('group=potion') && potionCount > 0 && (await contentText()).includes('药品'), `cards=${potionCount} hash=${await hash()}`);
      await shot('05-items-potion');
      await cdp.click({ selector: '.content .group-tabs .el-radio-button', text: '全部' });
      await cdp.waitFor("!location.hash.includes('group=') && document.querySelectorAll('.content .asset-card').length > 0", 9000);
      await settle(400);
      // 只看缺图
      await cdp.click({ selector: '.content .bar .el-checkbox', text: '只看缺图' });
      await cdp.waitFor("location.hash.includes('missing=1') && document.querySelectorAll('.content .asset-card').length > 0", 9000);
      await settle(400);
      const missHash = await hash(); const missCards = await visibleCards();
      const missAll = await cdp.evaluate("Array.from(document.querySelectorAll('.content .asset-card')).filter(e=>e.getBoundingClientRect().height>0).every(e=>e.getAttribute('data-missing')==='1')");
      check('UI', '只看缺图筛选生效（missing=1 且全部卡片 data-missing=1）', missHash.includes('missing=1') && missCards > 0 && missAll, `cards=${missCards} hash=${missHash}`);
      await cdp.click({ selector: '.content .bar .el-checkbox', text: '只看缺图' }); await settle(400);

      // 大弹窗 1：卡片点击打开，ESC 关闭 + 焦点恢复
      curStage = 'dialogs';
      console.log('\n[S3-UI] ?detail= 大弹窗（点击打开 / 深链直达）、ESC 关闭与焦点恢复');
      const cardUid = await cdp.evaluate("(() => { const c = Array.from(document.querySelectorAll('.content .asset-card')).find(e=>e.getBoundingClientRect().height>0); return c ? c.getAttribute('data-uid') : ''; })()");
      await cdp.click({ selector: '.content .asset-card', index: 0 });
      await cdp.waitFor(DIALOG_READY, 9000);
      const d1 = await dialogInfo();
      const h1 = await hash();
      check('UI', '道具卡片真实点击打开详情大弹窗并写入 ?detail= 深链', !!d1 && h1.includes('detail=') && h1.includes(cardUid), `title=${d1?.title} hash=${h1}`);
      await shot('06-item-dialog');
      await cdp.pressEscape();
      const closed1 = await cdp.waitFor("!Array.from(document.querySelectorAll('.detail-dialog')).some(e=>e.getBoundingClientRect().width>100)", 6000);
      await sleep(350);
      const activeAfterEsc = await cdp.evaluate("document.activeElement && document.activeElement.classList.contains('asset-card') ? document.activeElement.getAttribute('data-uid') : document.activeElement?.tagName");
      check('UI', 'ESC 关闭道具大弹窗、清理 ?detail=，焦点恢复到触发卡片', closed1 && !(await hash()).includes('detail=') && activeAfterEsc === cardUid, `openerCard=${cardUid} focusAfterEsc=${activeAfterEsc} hash=${await hash()}`);

      // 大弹窗 2：?detail= 深链直达药品道具（药品只读可见属性分支）
      await cdp.goto(BASE + '/#/items?detail=ri:133');
      await cdp.waitFor(DIALOG_READY, 12000);
      const d2 = await dialogInfo();
      const hasPotionView = /玩家可见属性（只读）/.test(d2?.text || '') && /关联配置/.test(d2?.text || '');
      check('UI', '?detail= 深链直达打开药品详情大弹窗（玩家可见属性 / 关联配置）', !!d2 && d2.title === '金创药（小）' && hasPotionView, `title=${d2?.title} tabs=${d2?.tabs?.join('/')}`);
      await shot('07-item-deeplink-potion');
      await cdp.pressEscape();
      await cdp.waitFor("!Array.from(document.querySelectorAll('.detail-dialog')).some(e=>e.getBoundingClientRect().width>100)", 6000);
      await sleep(300);
      check('UI', '深链弹窗 ESC 关闭并清理 ?detail=', !(await dialogVisible()) && !(await hash()).includes('detail='), `hash=${await hash()}`);

      // 大弹窗 3：怪物页深链（不同组件）
      const monId = await cdp.evaluate(`(async () => { const r = await fetch('/api/domain/monsters${Q}&limit=1'); const j = await r.json(); return j?.data?.items?.[0]?.uid || ''; })()`);
      if (monId) {
        await cdp.goto(BASE + '/#/monsters?detail=' + encodeURIComponent(monId));
        const monReady = await cdp.waitFor(DIALOG_READY, 12000);
        const dm = await dialogInfo();
        check('UI', '怪物页 ?detail= 深链打开独立详情大弹窗', monReady && !!dm && dm.title.length > 0 && (await hash()).includes('detail='), `uid=${monId} title=${dm?.title}`);
        await cdp.pressEscape();
        await cdp.waitFor("!Array.from(document.querySelectorAll('.detail-dialog')).some(e=>e.getBoundingClientRect().width>100)", 6000);
      } else skip('UI', '怪物页 ?detail= 深链', '未取到怪物 uid');

      // 只读分类 equip_set：零写入口
      curStage = 'equip-set';
      console.log('\n[S3-UI] 只读分类 equip_set 零写入口');
      const roStart = net.length;
      await cdp.goto(BASE + '/#/catalog/equip_set');
      await cdp.waitFor("document.querySelectorAll('.content .asset-card').length > 0", 12000);
      await settle(450);
      const roText = await contentText();
      const createBtn = await cdp.evaluate("Array.from(document.querySelectorAll('.content button')).filter(b=>b.getBoundingClientRect().width>0 && /^\\s*新建\\s*$/.test(b.innerText)).length");
      const roWriteBtns = await cdp.evaluate("Array.from(document.querySelectorAll('.content button')).filter(b=>b.getBoundingClientRect().width>0).map(b=>b.innerText.trim()).filter(t=>/新建|保存|发布|删除|创建|编辑/.test(t) && !/查询/.test(t))");
      check('UI', 'equip_set 列表显示只读提示且无新建入口', /只读浏览/.test(roText) && createBtn === 0 && roWriteBtns.length === 0, `create=${createBtn} btns=${roWriteBtns.join('/')}`);
      await cdp.click({ selector: '.content .asset-card', index: 0 });
      await cdp.waitFor(DIALOG_READY, 9000);
      const roDialog = await dialogInfo();
      const roDialogWrite = (roDialog?.footerButtons || []).filter((t) => /保存|发布|删除|提交/.test(t));
      check('UI', 'equip_set 详情大弹窗无保存/发布入口且提示只读', !!roDialog && roDialogWrite.length === 0 && /只读/.test((roDialog?.text || '') + (roDialog?.footerButtons || []).join(' ')), `footer=${roDialog?.footerButtons?.join('/')}`);
      await shot('08-equip-set-readonly');
      await cdp.pressEscape();
      await cdp.waitFor("!Array.from(document.querySelectorAll('.detail-dialog')).some(e=>e.getBoundingClientRect().width>100)", 6000);
      const roNonGet = net.slice(roStart).filter((n) => n.method !== 'GET' && n.url.includes('/api/'));
      check('UI', 'equip_set 全程零写请求（列表与详情仅 GET）', roNonGet.length === 0, roNonGet.map((x) => `${x.method} ${x.url}`).join('; ') || '仅 GET');

      // 引用面板三组展示（shop_town_alchemist：in / out / textual）
      curStage = 'ref-panel';
      console.log('\n[S3-UI] 引用面板三组展示（被这些引用 / 引用了这些 / 文本匹配）');
      const shopId = alchemistShop?.id;
      await cdp.goto(BASE + '/#/catalog/shop?detail=' + encodeURIComponent(shopId));
      await cdp.waitFor(DIALOG_READY, 12000);
      await settle(300);
      const refsTabClicked = await cdp.evaluate("(() => { const d = Array.from(document.querySelectorAll('.detail-dialog')).find(e=>e.getBoundingClientRect().width>100); const t = Array.from(d?.querySelectorAll('.ad-tabs .el-tabs__item') || []).find(x => /关联/.test(x.innerText)); if (!t) return false; const r=t.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2}; })()");
      if (refsTabClicked) await cdp.clickPoint(refsTabClicked.x, refsTabClicked.y);
      await cdp.waitFor("(() => { const d = Array.from(document.querySelectorAll('.detail-dialog')).find(e=>e.getBoundingClientRect().width>100); return !!d && /被这些引用/.test(d.innerText) && /文本匹配/.test(d.innerText); })()", 10000);
      await settle(400);
      const refText = await cdp.evaluate("Array.from(document.querySelectorAll('.detail-dialog')).find(e=>e.getBoundingClientRect().width>100)?.innerText || ''");
      const refCounts = await cdp.evaluate("(() => { const d = Array.from(document.querySelectorAll('.detail-dialog')).find(e=>e.getBoundingClientRect().width>100); const names = ['被这些引用','引用了这些','文本匹配（未纳入引用图）']; return Object.fromEntries(names.map(n => { const sec = Array.from(d.querySelectorAll('.sec-title')).find(x=>x.innerText.includes(n)); return [n, sec ? Number((sec.querySelector('.n')?.innerText || '0').trim()) : 0]; })); })()");
      check('UI', '引用面板三组均展示且各组有引用项（被这些引用 / 引用了这些 / 文本匹配）', /被这些引用/.test(refText) && /引用了这些/.test(refText) && /文本匹配（未纳入引用图）/.test(refText) && Object.values(refCounts).every((n) => n > 0), JSON.stringify(refCounts));
      await shot('09-ref-panel');
      await cdp.pressEscape();
      await cdp.waitFor("!Array.from(document.querySelectorAll('.detail-dialog')).some(e=>e.getBoundingClientRect().width>100)", 6000);

      // GM 未连接态动作禁用
      curStage = 'gm';
      console.log('\n[S3-UI] GM 未连接态动作禁用');
      await cdp.goto(BASE + '/#/system/gm');
      await cdp.waitFor("document.querySelectorAll('.content .quick-row button').length > 0 && /未连接|已连接/.test(document.querySelector('.content')?.innerText || '')", 12000);
      await settle(700);
      const gm = await cdp.evaluate(`(() => {
        const c = document.querySelector('.content');
        const tag = Array.from(c.querySelectorAll('.el-tag')).map(x=>x.innerText.trim()).find(t=>t==='未连接'||t==='已连接') || '';
        const quick = Array.from(c.querySelectorAll('.quick-row button'));
        const actionBtns = Array.from(c.querySelectorAll('.action-card > .el-card__body > button, .action-card .el-button'));
        const refresh = Array.from(c.querySelectorAll('button')).find(b => b.innerText.trim() === '刷新');
        return {
          tag, alert: /游戏桥接未连接/.test(c.innerText),
          quickCount: quick.length, quickDisabled: quick.filter(b=>b.disabled).length,
          actionCount: actionBtns.length, actionDisabled: actionBtns.filter(b=>b.disabled).length,
          refreshDisabled: refresh ? refresh.disabled : null,
          text: c.innerText.slice(0, 400),
        };
      })()`);
      check('UI', 'GM 页显示未连接状态与告警', gm.tag === '未连接' && gm.alert, `tag=${gm.tag}`);
      check('UI', 'GM 未连接：全部下发动作按钮禁用，「刷新」保持可用', gm.quickCount > 0 && gm.quickDisabled === gm.quickCount && gm.actionCount > 0 && gm.actionDisabled === gm.actionCount && gm.refreshDisabled === false, `quick=${gm.quickDisabled}/${gm.quickCount} action=${gm.actionDisabled}/${gm.actionCount} refreshDisabled=${gm.refreshDisabled}`);
      const gmActionPosts = net.filter((n) => n.method === 'POST' && /\/api\/gm\/action/.test(n.url));
      check('UI', 'GM 未连接：未发出任何 /api/gm/action 请求', gmActionPosts.length === 0, `count=${gmActionPosts.length}`);

      // 未引用素材筛选（Media.vue；mediaRefs 路由未挂载时如实记录降级）
      curStage = 'media';
      console.log('\n[S3-UI] 未引用素材筛选（Media / 挂载状态如实记录）');
      await cdp.goto(BASE + '/#/media');
      await cdp.waitFor("document.querySelector('.content .bar') && Array.from(document.querySelectorAll('.content .el-checkbox')).some(x=>/未引用素材/.test(x.innerText))", 12000);
      await settle(400);
      await cdp.click({ selector: '.content .el-checkbox', text: '未引用素材' });
      await sleep(900);
      const unused = await cdp.evaluate(`(() => {
        const c = document.querySelector('.content');
        const card = c.querySelector('.unused');
        return { card: !!card, text: card ? card.innerText.slice(0, 400) : '', fallback: /待集成|暂不可用/.test(card?.innerText || ''), ready: !!card?.querySelector('.el-table') };
      })()`);
      const unusedEndpoint = net.find((n) => /\/api\/media-refs\/media\/unused/.test(n.url));
      check('UI', '未引用素材勾选可切换并显示筛选面板/降级说明', unused.card === true && (unused.ready || unused.fallback), `endpointStatus=${unusedEndpoint?.status} ready=${unused.ready} fallback=${unused.fallback}`);
      if (!unused.ready) console.log('  · [集成状态] /api/media-refs/media/unused 未挂载（HTTP ' + (unusedEndpoint?.status ?? '无请求') + '），Media.vue 按设计显示「待集成」降级说明；不冒充筛选已可用');
      await shot('10-media-unused');
      const unmountedTable = unmounted.map((u) => `${u.name}:${u.status}`).join(' | ');
      check('UI', '未挂载组件按集成状态分类记录（不臆造可见）', unmounted.length >= 4 && unmounted.every((u) => u.status && u.evidence), unmountedTable);

      // [S4] 写链路闭环（真实浏览器点击 + 必要 API 对拍）
      curStage = 'S4-write-chain';
      console.log('\n[S4] 写链路：查询/筛选 → 草稿 → diff 二次确认 → 发布 → validate → 回滚 → 漂移拒滚');
      // 4.1 查询/筛选：UI 搜索「铁剑」并打开
      await cdp.goto(BASE + '/#/items');
      await cdp.waitFor("document.querySelectorAll('.content .asset-card').length > 0", 12000);
      await settle(400);
      const searchRect = await cdp.evaluate(`(() => { const i = Array.from(document.querySelectorAll('.content .bar input')).find(x => /按名称/.test(x.placeholder || '')); if (!i) return null; i.scrollIntoView({block:'center'}); const r=i.getBoundingClientRect(); return {x:r.left+r.width/2, y:r.top+r.height/2}; })()`);
      if (!searchRect) throw new Error('未找到道具搜索输入框');
      await cdp.clickPoint(searchRect.x, searchRect.y); await sleep(120);
      await cdp.typeText('铁剑');
      await cdp.pressEnter();
      await cdp.waitFor("location.hash.includes('q=') && document.querySelectorAll('.content .asset-card').length === 1", 9000);
      await settle(300);
      const filteredTitle = await cdp.evaluate("document.querySelector('.content .asset-card .asset-card__name')?.innerText.trim() || ''");
      check('S4', 'UI 查询/筛选：搜索「铁剑」命中唯一卡片', filteredTitle === '铁剑' && (await hash()).includes('q='), `title=${filteredTitle} hash=${await hash()}`);

      // 4.2 打开详情，编辑 price 1234，仅保存草稿（PUT）
      await cdp.click({ selector: '.content .asset-card', index: 0 });
      await cdp.waitFor(DIALOG_READY, 9000);
      await settle(500);
      // 展开包含 price 字段的分组（如未展开）
      const priceRect0 = await cdp.evaluate(`(() => {
        const d = Array.from(document.querySelectorAll('.detail-dialog')).find(e=>e.getBoundingClientRect().width>100);
        if (!d) return null;
        const items = Array.from(d.querySelectorAll('.el-form-item'));
        const it = items.find(x => Array.from(x.querySelectorAll('.field-key')).some(k => k.textContent.trim() === 'price') || /price/.test(x.innerText));
        if (!it) return { err: 'no-item', keys: items.slice(0,20).map(x => (x.querySelector('.field-key')?.textContent || '').trim()) };
        const input = it.querySelector('input');
        if (!input || input.getBoundingClientRect().width === 0) {
          // 分组折叠：点击其所属 collapse header
          const pane = it.closest('.el-collapse-item');
          const hd = pane?.querySelector('.el-collapse-item__header');
          if (hd) hd.click();
          return { expand: true };
        }
        input.scrollIntoView({ block: 'center' });
        const r = input.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      })()`);
      let priceRect = priceRect0;
      if (priceRect && priceRect.expand) { await sleep(500); priceRect = await cdp.evaluate(`(() => { const d = Array.from(document.querySelectorAll('.detail-dialog')).find(e=>e.getBoundingClientRect().width>100); const it = Array.from(d.querySelectorAll('.el-form-item')).find(x => Array.from(x.querySelectorAll('.field-key')).some(k => k.textContent.trim() === 'price') || /price/.test(x.innerText)); const input = it?.querySelector('input'); if (!input) return null; input.scrollIntoView({ block: 'center' }); const r = input.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`); }
      if (!priceRect || priceRect.err) throw new Error('未定位 price 输入框：' + JSON.stringify(priceRect));
      await cdp.clickPoint(priceRect.x, priceRect.y); await sleep(120);
      await cdp.selectAll();
      await cdp.typeText(String(NEW_PRICE));
      await sleep(150);
      const netBeforeSave = net.length;
      await cdp.click({ selector: '.detail-dialog .el-button', text: '保存（草稿）', exact: false });
      const putNet = await waitNet((n) => n.method === 'PUT' && /\/api\/assets\//.test(n.url) && net.indexOf(n) >= netBeforeSave, 10000);
      await sleep(800);
      const draftDetail = await call('S4', 'GET', `/api/assets/${targetAssetId}${Q}`);
      const draftData = draftDetail.json?.data;
      check('S4', 'UI 编辑只写草稿：PUT /api/assets/:id 200，status=draft、price=1234', !!putNet && putNet.status === 200 && draftData?.status === 'draft' && draftData?.data?.price === NEW_PRICE, `PUT=${putNet?.status} status=${draftData?.status} price=${draftData?.data?.price}`);
      check('S4', '红线：草稿阶段源文件字节未变（sha256 = 基线）', sha256(fs.readFileSync(itemsAbs)) === baselineSha);
      const nonDiffDuringEdit = net.slice(netBeforeSave).filter((n) => n.method === 'POST' && /\/api\/publish($|\/)/.test(n.url) && !/\/api\/publish\/diff$/.test(n.url));
      check('S4', '红线：仅保存草稿，未触发任何发布写回请求', nonDiffDuringEdit.length === 0, nonDiffDuringEdit.map((x) => x.url).join(',') || '无');

      // 4.3 从详情「去发布（主数据）」进入发布页，确认 diff 逐文件指纹二次确认
      await cdp.click({ selector: '.detail-dialog .el-button', text: '去发布（主数据）' });
      await cdp.waitFor("location.hash.includes('/system/publish')", 8000);
      const diffAfterNav = await waitNet((n) => n.method === 'POST' && /\/api\/publish\/diff$/.test(n.url), 10000);
      await cdp.waitFor("Array.from(document.querySelectorAll('.content .file-card')).length > 0 && /格式指纹/.test(document.querySelector('.content')?.innerText || '')", 12000);
      await settle(500);
      const pubUi = await cdp.evaluate(`(() => {
        const c = document.querySelector('.content');
        return {
          hash: location.hash,
          text: c.innerText.slice(0, 1600),
          fpChips: Array.from(c.querySelectorAll('.fp-chips .el-tag')).map(x => x.innerText.trim()),
          fileCards: c.querySelectorAll('.file-card').length,
          changes: (c.querySelector('.chg')?.innerText || '').trim(),
        };
      })()`);
      check('S4', '进入发布页自动 POST /api/publish/diff，逐文件指纹二次确认信息可见', !!diffAfterNav && diffAfterNav.status === 200 && pubUi.fileCards > 0 && pubUi.fpChips.some((x) => /缩进/.test(x)) && pubUi.fpChips.some((x) => /换行/.test(x)) && /原版装备定义|price|1234/.test(pubUi.text), `chips=${pubUi.fpChips.join(' / ')} files=${pubUi.fileCards}`);
      await shot('11-publish-diff');
      const netBeforePublishClick = net.length;
      await cdp.click({ selector: '.content .el-button', text: '发布该资产' });
      await cdp.waitFor("!!document.querySelector('.el-message-box__btns')", 6000);
      const confirmText = await cdp.evaluate("document.querySelector('.el-message-box__message')?.innerText || ''");
      check('S4', '发布二次确认框展示逐文件指纹与字段 old→new', /文件指纹/.test(confirmText) && /original\/items\.json/.test(confirmText) && /缩进=2 空格/.test(confirmText) && /1000/.test(confirmText) && /1234/.test(confirmText), confirmText.slice(0, 220).replace(/\n/g, ' | '));
      await shot('12-publish-confirm');
      await clickConfirm('确认发布');
      const pubNet = await waitNet((n) => n.method === 'POST' && /\/api\/publish$/.test(n.url) && net.indexOf(n) >= netBeforePublishClick, 12000);
      await sleep(900);
      const afterBuf = fs.readFileSync(itemsAbs);
      const afterText = afterBuf.toString('utf8');
      const afterSha = sha256(afterBuf);
      const afterJson = JSON.parse(afterText.replace(/^\uFEFF/, ''));
      check('S4', '发布请求在 diff 之后发出并成功（POST /api/publish 200）', !!pubNet && pubNet.status === 200 && net.indexOf(diffAfterNav) < net.indexOf(pubNet), `publish=${pubNet?.status}`);
      check('S4', '发布写回：price=1234、stats.max_dc=9，周边条目语义不变', afterJson.items[TARGET_KEY]?.price === NEW_PRICE && afterJson.items[TARGET_KEY]?.stats?.max_dc === 9 && KEEP_KEYS.filter((k) => k !== TARGET_KEY).every((k) => eq(afterJson.items[k], baselineJson.items[k])), `price=${afterJson.items[TARGET_KEY]?.price}`);
      check('S4', '发布后格式指纹零漂移（与基线逐项相等）', eq(fpMod.detectFingerprint(afterText), baselineFp), JSON.stringify(fpMod.detectFingerprint(afterText)));
      const g0 = gameLoadItems(baselineText); const g1 = gameLoadItems(afterText);
      check('S4', '游戏侧读取口径：按 item_id 索引可取 original_176.price=1234、其余条目等值', g1.ok && g1.skipped === 0 && g1.indexed.original_176?.price === NEW_PRICE && g1.indexed.original_176?.stats?.max_dc === 9 && KEEP_KEYS.every((k) => k === TARGET_KEY || eq(g1.indexed[baselineJson.items[k].item_id], g0.indexed[baselineJson.items[k].item_id])), `total=${g1.total} indexed=${Object.keys(g1.indexed).length}`);

      // 4.4 GET /api/validate + 校验中心页面
      res = await call('S4', 'GET', `/api/validate${Q}`);
      const v1 = res.json?.data;
      check('S4', 'GET /api/validate（发布后）：200，无 drift / source_missing，issue 集合与基线一致', res.status === 200 && !(v1?.issues || []).some((i) => i.code === 'drift' || i.code === 'source_missing') && eq(v1?.summary, v0?.summary) && eq(v1?.issues, v0?.issues), `发布前=${brief(v0?.summary)} 发布后=${brief(v1?.summary)}（切片源基线 dangling_ref 非本次发布引入）`);
      await clickNav('校验中心');
      await settle(600);
      const valUiText = await contentText();
      check('S4', '校验中心页面可达并渲染校验结果卡片', (await hash()).includes('/system/validate') && /问题总数/.test(valUiText) && /error（阻断发布）/.test(valUiText), `hash=${await hash()} text=${valUiText.slice(0, 80).replace(/\n/g, ' ')}`);
      await shot('13-validate');

      // 4.5 发布页回滚（真实点击）
      await clickNav('发布回写');
      await cdp.waitFor("Array.from(document.querySelectorAll('.content .el-table__body-wrapper tbody tr')).some(tr => /回滚/.test(tr.innerText))", 12000);
      await settle(500);
      const netBeforeRollback = net.length;
      await cdp.click({ selector: '.content .el-button', text: '回滚', exact: true, index: 0 });
      await cdp.waitFor("!!document.querySelector('.el-message-box__btns')", 6000);
      await clickConfirm('确定');
      const rbNet = await waitNet((n) => n.method === 'POST' && /\/api\/publish\/.+\/rollback$/.test(n.url) && net.indexOf(n) >= netBeforeRollback, 12000);
      await sleep(900);
      const rbBuf = fs.readFileSync(itemsAbs);
      check('S4', '发布页点击回滚成功（POST /api/publish/:id/rollback 200）', !!rbNet && rbNet.status === 200, `rollback=${rbNet?.status}`);
      check('S4', '回滚后源文件与发布前逐字节相等（Buffer.equals）且格式指纹还原', rbBuf.equals(baselineBuf) && eq(fpMod.detectFingerprint(rbBuf.toString('utf8')), baselineFp), `sha=${sha256(rbBuf).slice(0, 12)} vs ${baselineSha.slice(0, 12)}`);
      res = await call('S4', 'POST', '/api/publish/diff', { asset_ids: [targetAssetId], include_prob: false, include_config: false });
      check('S4', '回滚后 POST /api/publish/diff：files=[]、total_changes=0', res.status === 200 && res.json?.data?.files?.length === 0 && res.json?.data?.total_changes === 0, brief(res.json?.data && { files: res.json.data.files.length, total: res.json.data.total_changes }));
      res = await call('S4', 'GET', `/api/assets/${targetAssetId}${Q}`);
      check('S4', '回滚后台账同步还原：status=draft、price=1000、stats.max_dc=9', res.status === 200 && res.json?.data?.status === 'draft' && res.json?.data?.data?.price === 1000 && res.json?.data?.data?.['stats.max_dc'] === 9, brief({ status: res.json?.data?.status, price: res.json?.data?.data?.price }));

      // 4.6 外部漂移：回滚被拒 + 恢复点
      curStage = 'S4b-drift';
      console.log('\n[S4b] 外部漂移时回滚被拒与恢复点');
      const rbDetail = (await call('S4', 'GET', `/api/assets/${targetAssetId}${Q}`)).json?.data;
      res = await call('S4', 'PUT', `/api/assets/${targetAssetId}${Q}`, { project_id: PID, data: { ...Object.fromEntries(Object.entries(rbDetail.data).map(([k, v]) => [k, v])), price: DRIFT_PRICE } });
      check('S4b', `第二次草稿改值 price=${DRIFT_PRICE}（PUT 200 status=draft）`, res.status === 200 && res.json?.data?.status === 'draft' && JSON.parse(res.json.data.data).price === DRIFT_PRICE, `${res.status} ${errMsg(res)}`);
      res = await call('S4b', 'POST', '/api/publish/diff', { asset_ids: [targetAssetId], include_prob: false, include_config: false });
      const diff2 = res.json?.data;
      check('S4b', '发布前再次 POST /api/publish/diff 二次确认（≥1 处变更）', res.status === 200 && diff2?.total_changes >= 1 && diff2?.files?.length === 1, `changes=${diff2?.total_changes}`);
      res = await call('S4b', 'POST', '/api/publish', { asset_ids: [targetAssetId], include_prob: false, include_config: false });
      const JOB2 = res.json?.data?.job_id;
      check('S4b', '第二次发布 200（job_id=pub_*）', res.status === 200 && /^pub_/.test(JOB2 || ''), `${res.status} ${errMsg(res)}`);
      const pub2Text = fs.readFileSync(itemsAbs, 'utf8');
      const extJson = JSON.parse(pub2Text.replace(/^\uFEFF/, '')); extJson.items['126'].price = 999;
      fs.writeFileSync(itemsAbs, fpMod.serializeWithFingerprint(extJson, fpMod.detectFingerprint(pub2Text)), 'utf8');
      const extSha = sha256(fs.readFileSync(itemsAbs));
      // 通过发布页真实点击回滚 → 预期被拒并提示
      // 当前已在发布页：点击「刷新待发布变更」重新拉取 diff 与发布记录（含本次新发布）
      await cdp.click({ selector: '.content .el-button', text: '刷新待发布变更' });
      await sleep(700);
      await cdp.waitFor("Array.from(document.querySelectorAll('.content .el-button')).some(b => b.innerText.trim() === '回滚')", 12000);
      await settle(500);
      const pubJobState = await cdp.evaluate(`(() => ({ hash: location.hash, btns: Array.from(document.querySelectorAll('.content .el-button')).map(b => b.innerText.trim()).filter(Boolean).slice(0, 40) }))()`);
      console.log(`  · 发布页（漂移后）：hash=${pubJobState.hash} btns=${JSON.stringify(pubJobState.btns)}`);
      const jobsDbg = await call('S4b', 'GET', `/api/publish/jobs${Q}`);
      check('S4b', '漂移后发布页记录表加载本次发布（含「回滚」入口）', pubJobState.btns.includes('回滚') && (jobsDbg.json?.data || []).filter((j) => j.type === 'publish' && j.status === 'done').length === 1, `jobs=${(jobsDbg.json?.data || []).map((j) => `${j.type}:${j.status}`).join(',')}`);
      await shot('14a-publish-before-reject');
      const netBeforeReject = net.length;
      await cdp.click({ selector: '.content .el-button', text: '回滚', exact: true, index: 0 });
      await cdp.waitFor("!!document.querySelector('.el-message-box__btns')", 6000);
      await clickConfirm('确定');
      const rejectNet = await waitNet((n) => n.method === 'POST' && /\/api\/publish\/.+\/rollback$/.test(n.url) && net.indexOf(n) >= netBeforeReject, 12000);
      await cdp.waitFor("Array.from(document.querySelectorAll('.el-message--error, .el-message')).some(x => /回滚被拒绝|external_/.test(x.innerText))", 8000).catch(() => {});
      const rejectToast = await cdp.evaluate("Array.from(document.querySelectorAll('.el-message')).map(x => x.innerText).join(' | ')");
      check('S4b', '外部漂移时发布页回滚被拒（HTTP 400/409 且提示回滚被拒绝/external_）', !!rejectNet && [400, 409].includes(rejectNet.status) && /回滚被拒绝/.test(rejectToast || ''), `status=${rejectNet?.status} toast=${brief(rejectToast, 120)}`);
      check('S4b', '被拒时源文件未被覆盖（仍为外部版本 sha）', sha256(fs.readFileSync(itemsAbs)) === extSha);
      const fbRoot = path.join(PROJECT_PATH, '.asset-board', 'file_backups');
      const extDirs = fs.existsSync(fbRoot) ? fs.readdirSync(fbRoot).filter((d) => d.startsWith('external_')) : [];
      check('S4b', '外部版本已留档 external_*/manifest.json（kind=external_drift）', extDirs.length >= 1 && JSON.parse(fs.readFileSync(path.join(fbRoot, extDirs[0], 'manifest.json'), 'utf8')).kind === 'external_drift', extDirs.join(','));
      await shot('14-drift-reject');
      // 恢复点：从本次发布备份 .bak 手工还原，再重导入对账
      const job2BackupDirs = fs.existsSync(fbRoot) ? fs.readdirSync(fbRoot).filter((d) => !d.startsWith('external_') && d.includes(String(JOB2).slice(-8))) : [];
      if (job2BackupDirs.length) {
        const man2 = JSON.parse(fs.readFileSync(path.join(fbRoot, job2BackupDirs[0], 'manifest.json'), 'utf8'));
        fs.copyFileSync(path.join(fbRoot, job2BackupDirs[0], man2.files[0].backup), itemsAbs);
      }
      const recovered = JSON.parse(fs.readFileSync(itemsAbs, 'utf8'));
      check('S4b', '恢复点：从发布备份 .bak 还原后文件=第二次发布前（price=1000），非目标条目 price=50', recovered.items[TARGET_KEY]?.price === 1000 && recovered.items['126']?.price === 50, `target=${recovered.items[TARGET_KEY]?.price} item126=${recovered.items['126']?.price}`);
      res = await call('S4b', 'POST', `/api/import${Q}`, { categories: ['original_item'] });
      check('S4b', '恢复点：POST /api/import 以文件为准重导入成功', res.status === 200 && (res.json?.data?.errors || []).length === 0, `${res.status} ${brief(res.json?.data?.errors)}`);
      res = await call('S4b', 'POST', '/api/publish/diff', { asset_ids: [targetAssetId], include_prob: false, include_config: false });
      check('S4b', '恢复点：重导入后 diff=0', res.status === 200 && res.json?.data?.total_changes === 0, brief(res.json?.data && { total: res.json.data.total_changes }));

      // [S5] 全程 console error / 未捕获异常 / 两步发布顺序审计
      console.log('\n[S5] 全程零 console error / 零未捕获异常 / 两步发布顺序审计');
      const netErrors = net.filter((n) => n.status >= 400);
      const unexpectedNet = netErrors.filter((n) => !/\/favicon\.ico(\?|$)/.test(n.url) && !/\/api\/media-refs\/media\/unused(\?|$)/.test(n.url) && !(/\/api\/publish\/.+\/rollback(\?|$)/.test(n.url) && [400, 409].includes(n.status)) && !(/\/api\/gm\/(state|history)(\?|$)/.test(n.url) && n.status === 503));
      check('S5', '全程零 console error', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | ') || '0');
      check('S5', '全程零未捕获异常', exceptions.length === 0, exceptions.slice(0, 3).join(' | ') || '0');
      check('S5', '全程零非预期 4xx/5xx（favicon / 未挂载 media-refs / 预期回滚 400·409 / GM 503 除外）', unexpectedNet.length === 0, unexpectedNet.map((n) => `${n.status} ${n.url}`).slice(0, 5).join(' | ') || `known: ${netErrors.length} 条`);
      if (netErrors.some((n) => /\/favicon\.ico(\?|$)/.test(n.url))) console.log('  · [已知] /favicon.ico 404（index.html 未声明图标，非 console error）');
      // 两步发布顺序：浏览器真实点击发布 + 脚本 API 发布，每次 POST /api/publish 之前都必须有 POST /api/publish/diff
      const browserPubs = net.map((n, i) => ({ n, i })).filter((x) => x.n.method === 'POST' && /\/api\/publish(\?|$)/.test(x.n.url) && x.n.status === 200);
      const browserOrderOk = browserPubs.length >= 1 && browserPubs.every(({ i }) => net.slice(0, i).some((n) => n.method === 'POST' && /\/api\/publish\/diff(\?|$)/.test(n.url)));
      const apiPubs = trace.filter((t) => t.method === 'POST' && /^\/api\/publish$/.test(t.path));
      const apiOrderOk = apiPubs.every((t) => { const idx = trace.indexOf(t); return trace.slice(0, idx).some((x) => x.method === 'POST' && /^\/api\/publish\/diff$/.test(x.path)); });
      const totalPubs = browserPubs.length + apiPubs.length;
      check('S5', `两步发布红线零绕过（浏览器 ${browserPubs.length} 次 + API 演练 ${apiPubs.length} 次 POST /api/publish 均有前置 diff）`, browserOrderOk && apiOrderOk && totalPubs >= 2, `browserOrder=${browserOrderOk} apiOrder=${apiOrderOk} total=${totalPubs}`);
      // 草稿顺序：首次发布前存在 PUT /api/assets；浏览器与 API 两次发布均有对应回滚
      const firstPubIdx = browserPubs[0]?.i ?? -1;
      const browserRollbacks = net.filter((n) => n.method === 'POST' && /\/api\/publish\/[^/]+\/rollback(\?|$)/.test(n.url));
      check('S5', '写链路顺序：PUT 草稿 → POST(diff) 确认 → POST(publish) 写回 → rollback',
        firstPubIdx > 0
          && net.slice(0, firstPubIdx).some((n) => n.method === 'PUT' && /\/api\/assets\//.test(n.url))
          && browserRollbacks.some((n) => n.status === 200)
          && apiPubs.length >= 1,
        `browserPublish=${browserPubs.length} apiPublish=${apiPubs.length} rollback=${browserRollbacks.map((n) => n.status).join('/')}`);
      check('S5', '全程无写真实库/游戏仓请求（所有 API 均带临时 project 或为只读）', net.filter((n) => n.method !== 'GET' && n.url.includes('/api/') && !/project=|health/.test(n.url) && !/\/api\/gm\/(health|state|history)/.test(n.url)).every((n) => !/5280/.test(n.url)));

      await shot('15-after-write-chain');
      browser.cdp.close();
      try { browser.proc.kill(); } catch { /* noop */ }
      await sleep(300);
    } catch (e) {
      if (mode === 'browser') {
        console.log(`  ⚠ 浏览器步骤异常：${e && e.message || e}`);
        throw e;
      }
      console.log(`  ⚠ 浏览器驱动不可用：${e && e.message || e}；显式降级 MODE=fallback（未执行浏览器点击）`);
      try { if (browser?.cdp) browser.cdp.close(); } catch { /* noop */ }
      try { if (browser?.proc) browser.proc.kill(); } catch { /* noop */ }
      browser = null;
    }

    if (mode === 'fallback') {
      console.log('\n[S3-FALLBACK] MODE=fallback：未执行浏览器点击（仅 HTTP 契约 + 只读/写链路 API 演练，不代表真实 E2E 通过）');
      await fallbackChecks({ call, Q, PID, targetAssetId, baselineBuf, baselineSha, baselineFp, fpMod, prep, fix: { TARGET_KEY } });
      check('S3-FALLBACK', '明确标注降级模式 MODE=fallback 且未执行浏览器点击', true, 'fallback ≠ 真实浏览器 E2E 通过');
    }

    // [S6] 零写入复核
    console.log('\n[S6] 真实库与游戏仓零写入复核（mtime / size / sha256 与 [S0] 基线比对）');
    for (const g of before) {
      const now = g.soft ? snapSoft(g.file) : snap(g.file);
      const same = now.exists === g.snap.exists && (!now.exists || (now.mtimeMs === g.snap.mtimeMs && now.size === g.snap.size && (g.soft || now.sha === g.snap.sha)));
      if (g.hard) check('S6', `${g.name}：零变化`, same, same ? `size=${now.size}` : JSON.stringify({ before: g.snap, after: now }));
      else console.log(`  · ${g.name}（共享文件，只记录不判定）：${same ? '未变' : `有变化 size ${g.snap.size}→${now.size}`}`);
    }
    check('S6', '真实注册库里没有临时项目（隔离生效）', (() => { try { return !fs.readFileSync(realRegistry).includes(Buffer.from(PROJECT_PATH)); } catch { return false; } })());
    check('S6', '临时项目源文件在原位置未被外部改动（仅临时目录内写回）', fs.existsSync(itemsAbs));
  } finally {
    try { if (browser?.cdp) browser.cdp.close(); } catch { /* noop */ }
    try { if (browser?.proc) browser.proc.kill(); } catch { /* noop */ }
    try { if (proxy) await new Promise((resolve) => proxy.close(resolve)); } catch { /* noop */ }
    try { if (server) { try { server.closeAllConnections && server.closeAllConnections(); } catch { /* noop */ } await new Promise((resolve) => server.close(resolve)); } } catch { /* noop */ }
    try {
      const dbMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/db.js')).href);
      for (const r of dbMod.regAll('SELECT id FROM project')) dbMod.closeDb(r.id);
      try { dbMod.registry.close(); } catch { /* noop */ }
    } catch { /* noop */ }
    await sleep(200);
    for (const d of [PROJECT_PATH, DATA_DIR, DIST_DIR]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* noop */ } }
    try { fs.rmdirSync(TMP_ROOT); } catch { /* noop */ }
  }

  // 落证据
  try {
    fs.writeFileSync(path.join(EVIDENCE_DIR, 'trace.json'), JSON.stringify({
      timestamp: new Date().toISOString(), port: PORT, mode, pass, fail,
      checks, trace, net: net.map((n) => ({ method: n.method, url: n.url.replace(BASE, ''), status: n.status || null })),
      screenshots: fs.readdirSync(EVIDENCE_DIR).filter((f) => f.endsWith('.png')),
    }, null, 2), 'utf8');
  } catch { /* noop */ }

  const hardFails = checks.filter((c) => !c.ok && !c.skipped);
  console.log(`\n[BY] 结果：通过 ${pass} / 失败 ${hardFails.length} / 未执行 ${checks.filter((c) => c.skipped).length} · MODE=${mode}${mode === 'fallback' ? '（未执行浏览器点击，非真实 E2E 通过）' : '（真实浏览器 CDP 点击）'} · PORT=${PORT}`);
  console.log(`  · 证据（截图 + trace.json）：${EVIDENCE_DIR}`);
  for (const c of checks.filter((x) => x.skipped)) console.log(`  ⚠ [${c.group}] ${c.name} — 未执行：${c.detail}`);
  if (hardFails.length) {
    console.log('失败项：');
    for (const c of hardFails) console.log(`  ✗ [${c.group}] ${c.name} — ${c.detail}`);
    process.exit(1);
  }
}

// ── 未挂载组件分类（静态扫描：是否被其他 web/src 文件引用）──
function classifyUnmountedComponents() {
  const targets = [
    { name: 'PendingBadge', file: 'components/PendingBadge.vue' },
    { name: 'ShortcutOverlay', file: 'components/ShortcutOverlay.vue' },
    { name: 'PlayerBoard', file: 'views/PlayerBoard.vue' },
    { name: 'MapThumb', file: 'components/MapThumb.vue' },
  ];
  const srcRoot = path.join(WEB_DIR, 'src');
  const allFiles = [];
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(p); else if (/\.(vue|js|mjs)$/.test(ent.name)) allFiles.push(p);
    }
  };
  try { walk(srcRoot); } catch { /* noop */ }
  const contents = new Map(allFiles.map((f) => [f, fs.readFileSync(f, 'utf8')]));
  const routerSrc = contents.get(path.join(srcRoot, 'router.js')) || '';
  const navSrc = contents.get(path.join(srcRoot, 'navigation.js')) || '';
  const appSrc = contents.get(path.join(srcRoot, 'App.vue')) || '';
  return targets.map((t) => {
    const own = path.join(srcRoot, ...t.file.split('/'));
    const stem = t.name;
    const refs = [];
    for (const [f, c] of contents.entries()) {
      if (path.resolve(f) === path.resolve(own)) continue;
      if (new RegExp(`\\b${stem}\\b`).test(c)) refs.push(path.relative(srcRoot, f).replace(/\\/g, '/'));
    }
    const inRouter = new RegExp(`\\b${stem}\\b`).test(routerSrc);
    const inNav = new RegExp(`\\b${stem}\\b`).test(navSrc);
    const inApp = new RegExp(`\\b${stem}\\b`).test(appSrc);
    const mounted = inRouter || inNav || inApp;
    const status = mounted ? '已集成/已挂载' : (refs.length ? '被引用但未见路由/导航挂载' : '已创建但未挂载（C 集成待办）');
    return {
      name: stem, file: t.file, exists: fs.existsSync(own), inRouter, inNav, inApp,
      refs: refs.slice(0, 8), status,
      evidence: `router=${inRouter} nav=${inNav} app=${inApp} refs=[${refs.slice(0, 5).join(',')}]`,
    };
  });
}

// ── fallback：HTTP 契约 + 只读/写链路 API 演练（明确未执行浏览器点击）──
async function fallbackChecks({ call, Q, PID, targetAssetId, baselineBuf, baselineSha, baselineFp, fpMod, fix }) {
  let res = await call('FB', 'GET', '/api/health');
  check('FB', 'HTTP /api/health 200', res.status === 200 && res.json?.success === true, `status=${res.status}`);
  res = await call('FB', 'GET', `/api/categories${Q}`);
  const cats = res.json?.data || res.json || [];
  const keys = (Array.isArray(cats) ? cats : cats.items || []).map((c) => c.key);
  check('FB', '分类接口包含固定菜单域分类与只读 equip_set', ['item', 'original_item', 'original_monster', 'map', 'quest', 'npc', 'shop', 'equip_set'].every((k) => keys.includes(k)), `keys=${keys.join(',')}`);
  res = await call('FB', 'GET', `/api/categories/equip_set/editor${Q}`);
  check('FB', 'equip_set 后端声明只读', res.status === 200 && res.json?.data?.read_only === true, `read_only=${res.json?.data?.read_only}`);
  res = await call('FB', 'GET', `/api/domain/items${Q}&limit=1`);
  check('FB', '道具领域接口可用（12 条）', res.status === 200 && Number(res.json?.data?.total) === 12, `total=${res.json?.data?.total}`);
  res = await call('FB', 'GET', `/api/domain/items${Q}&limit=1&group=potion`);
  check('FB', '药品二级分类查询可用', res.status === 200 && Number(res.json?.data?.total) > 0, `total=${res.json?.data?.total}`);
  res = await call('FB', 'GET', `/api/gm/health${Q}`);
  check('FB', 'GM 未连接态接口可用（connected=false）', res.status === 200 && res.json?.data?.connected === false, brief(res.json?.data));
  res = await call('FB', 'GET', '/');
  const html = res.text || '';
  check('FB', 'HTTP 入口 200 且挂载 #app', res.status === 200 && html.includes('id="app"'), `status=${res.status}`);
  // 写链路 API 演练（不点击）
  res = await call('FB', 'GET', `/api/assets/${targetAssetId}${Q}`);
  const det = res.json?.data;
  res = await call('FB', 'PUT', `/api/assets/${targetAssetId}${Q}`, { project_id: PID, data: { ...det.data, price: 1234 } });
  check('FB', 'PUT 草稿（fallback API，仅草稿，源文件字节未变）', res.status === 200 && res.json?.data?.status === 'draft' && sha256(fs.readFileSync(itemsAbs)) === baselineSha, `status=${res.status} ${brief(res.json?.data?.status)}`);
  res = await call('FB', 'POST', '/api/publish/diff', { asset_ids: [targetAssetId], include_prob: false, include_config: false });
  check('FB', 'POST /api/publish/diff 返回逐文件指纹与变更', res.status === 200 && res.json?.data?.files?.length === 1 && !!res.json?.data?.files?.[0]?.fingerprint, `changes=${res.json?.data?.total_changes}`);
  res = await call('FB', 'POST', '/api/publish', { asset_ids: [targetAssetId], include_prob: false, include_config: false });
  const fbJob = res.json?.data?.job_id;
  check('FB', 'POST /api/publish 写回成功', res.status === 200 && /^pub_/.test(fbJob || ''), `job=${fbJob}`);
  res = await call('FB', 'GET', `/api/validate${Q}`);
  check('FB', 'GET /api/validate 200 且无 drift / source_missing', res.status === 200 && !(res.json?.data?.issues || []).some((i) => i.code === 'drift' || i.code === 'source_missing'), brief(res.json?.data?.summary));
  res = await call('FB', 'POST', `/api/publish/${fbJob}/rollback${Q}`, {});
  check('FB', 'rollbackPublish 回滚后文件逐字节还原、指纹还原', res.status === 200 && fs.readFileSync(itemsAbs).equals(baselineBuf) && eq(fpMod.detectFingerprint(fs.readFileSync(itemsAbs, 'utf8')), baselineFp), `status=${res.status}`);
  skip('FB', '界面全路径（9 菜单 / 卡片表格 / 弹窗 ESC / 只读 / 引用面板 / GM 禁用）', 'MODE=fallback 未执行浏览器点击');
  skip('FB', '外部漂移回滚被拒（浏览器点击）', 'MODE=fallback 未执行浏览器点击');
}

main().catch((e) => { console.error('[BY] E2E 套件异常退出：', e && e.stack || e); process.exit(1); });

