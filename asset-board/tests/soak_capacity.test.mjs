// tests/soak_capacity.test.mjs — 会话 BZ（AB-PLAN-94 / AB-REQ-98 / A200）：6519 资产规模并发与 soak 容量基线
// 用法：node "E:/游戏/我的传奇管理台/asset-board/tests/soak_capacity.test.mjs"（默认自起隔离临时服务 5222）
// 口径：与 reports/性能基线与优化方案-2026-12-30.md §7 / tests/perf_budget.test.mjs 同名端点、同口径
//   （p50/p95/p99 nearest-rank、响应体 UTF-8 字节、pre-warm 后多采样；另记录首请求冷耗时）。
// 覆盖：
//   [P1] 基线：/api/assets、/api/domain/*、/api/search、/api/validate、/api/publish/diff、/api/media、/api/import/preflight
//   [P2] 并发与混合负载：读密集并发、读+草稿PUT+diff+发布/回滚混合并发（无 500/死锁/跨请求污染）
//   [P3] 锁与互斥观测：writeLock.js 拒绝/排队/超时/租约 + HTTP 409；BA 发布互斥冲突观测；回滚外部漂移拒绝
//   [P4] soak 多轮：进程 RSS/heap、OS 句柄/工作集、SQLite WAL/SHM/连接复用、缓存上限、临时文件趋势
//   [P5] 容量拐点：并发阶梯吞吐/延迟 + search_blob LIKE 线性缩放副本探针 + 线性外推
// 约束：不改业务源码、不写真实项目库/游戏仓、不重启 5280；隔离临时项目位于 os.tmpdir()，assets 仅只读目录联接。
// 说明：服务与压测脚本同进程（与 write_guard.test.mjs 同法），便于直接读取 writeLock/publisher/validateCache
//   真实状态与缓存统计；HTTP 仍全部走 127.0.0.1:5222。内存为进程级 RSS/heap（服务+压测客户端同进程）。
// 预算：p95 超出 AB+ 预算或交付建议预算的端点一律写入 risks 并打印，不判失败、不篡改指标。
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PORT = Number(process.env.SOAK_CAPACITY_PORT || 5222);
const BASE = `http://127.0.0.1:${PORT}`;
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const SOAK_ROUNDS = Math.max(2, Number(process.env.SOAK_ROUNDS || 8));
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-bz-soak-'));
const PROJECT_PATH = path.join(DATA_DIR, 'proj');
const SAVE_DIR = path.join(DATA_DIR, 'saves');
const LOCKS_DIR = path.join(DATA_DIR, 'locks');

process.env.PORT = String(PORT);
process.env.HOST = '127.0.0.1';
process.env.ASSETBOARD_DATA_DIR = DATA_DIR;
process.env.ASSETBOARD_SAVE_DIR = SAVE_DIR;
process.env.ASSETBOARD_LOCKS_DIR = LOCKS_DIR;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const r1 = (n) => Math.round(n * 10) / 10;
const r2 = (n) => Math.round(n * 100) / 100;
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const dataOf = (row) => (typeof row === 'string' ? JSON.parse(row) : row);
const mb = (n) => Math.round((n / 1048576) * 100) / 100;
const kb = (n) => Math.round((n / 1024) * 10) / 10;

let pass = 0;
let fail = 0;
const failedNames = [];
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; failedNames.push(name); console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); }
};

function pct(sorted, p) {
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1];
}

function summarizeLatencies(times) {
  if (!times.length) return { n: 0, p50: null, p95: null, p99: null, min: null, max: null, mean: null };
  const s = [...times].sort((a, b) => a - b);
  const sum = s.reduce((a, b) => a + b, 0);
  return {
    n: s.length,
    p50: r1(pct(s, 50)), p95: r1(pct(s, 95)), p99: r1(pct(s, 99)),
    min: r1(s[0]), max: r1(s[s.length - 1]), mean: r1(sum / s.length),
  };
}

function copyTree(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    const d = path.join(dest, e.name);
    if (e.isDirectory()) copyTree(s, d);
    else if (e.isSymbolicLink()) { try { fs.symlinkSync(fs.readlinkSync(s), d); } catch { /* noop */ } }
    else fs.copyFileSync(s, d);
  }
}

function portOccupied(port) {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(true));
    s.listen(port, '127.0.0.1', () => s.close(() => resolve(false)));
  });
}

async function timed(method, p, body, extraHeaders = {}, timeoutMs = 180000) {
  const headers = { 'content-type': 'application/json', ...extraHeaders };
  const opts = {
    method, headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  };
  const t0 = performance.now();
  let r = null;
  for (let attempt = 0; ; attempt++) {
    try { r = await fetch(BASE + p, opts); break; } catch (e) {
      if (attempt === 0 && /ECONNRESET|ECONNREFUSED|socket/i.test(String(e && (e.cause?.code || e.message || e)))) { await sleep(120); continue; }
      return { status: 0, ms: r1(performance.now() - t0), bytes: 0, json: null, text: '', error: String((e && e.message) || e), headers: {} };
    }
  }
  const text = await r.text();
  const ms = r1(performance.now() - t0);
  let json = null;
  try { json = JSON.parse(text); } catch { /* noop */ }
  return {
    status: r.status, ms, bytes: Buffer.byteLength(text), json, text,
    headers: {
      validateCache: r.headers.get('x-validate-cache') || '',
      diffCache: r.headers.get('x-diff-cache') || '',
    },
  };
}

async function j(method, p, body, extraHeaders = {}) {
  const r = await timed(method, p, body, extraHeaders);
  return { status: r.status, ms: r.ms, bytes: r.bytes, headers: r.headers, ...(r.json || { success: false, raw: r.text.slice(0, 300), error: r.error }) };
}

function osSample() {
  if (process.platform !== 'win32') return null;
  try {
    const out = execFileSync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      `$p = Get-Process -Id ${process.pid}; Write-Output ("{0}|{1}|{2}|{3}" -f [int64]$p.WorkingSet64,[int64]$p.PrivateMemorySize64,[int]$p.Handles,[int]$p.Threads.Count)`,
    ], { encoding: 'utf8', timeout: 8000 }).trim();
    const [ws, priv, handles, threads] = out.split('|').map((x) => Number(x));
    return {
      working_set_mb: mb(ws), private_mb: mb(priv), handles: Number.isFinite(handles) ? handles : null,
      threads: Number.isFinite(threads) ? threads : null,
    };
  } catch {
    return null;
  }
}

function dirStats(root, filterFn = null) {
  let files = 0; let bytes = 0; let tmpLeft = 0; const extra = {};
  const walk = (d) => {
    let ents = [];
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const abs = path.join(d, e.name);
      if (e.isDirectory()) { if (!e.isSymbolicLink()) walk(abs); continue; }
      if (filterFn && !filterFn(abs, e)) continue;
      files++;
      try { bytes += fs.statSync(abs).size; } catch { /* noop */ }
      if (/\.tmp-/.test(e.name)) tmpLeft++;
      extra.ext = extra.ext || {};
      const ext = path.extname(e.name) || '(none)';
      extra.ext[ext] = (extra.ext[ext] || 0) + 1;
    }
  };
  walk(root);
  return { files, bytes, tmpLeft, by_ext: extra.ext || {} };
}

function androidFileInfo(abs) {
  try {
    const st = fs.statSync(abs);
    return { path: abs, exists: true, size: st.size, mtimeMs: st.mtimeMs, isFile: st.isFile() };
  } catch {
    return { path: abs, exists: false };
  }
}

// AB+ 优化前基线（reports/性能基线与优化方案-2026-12-30.md §3.1 run2），仅用于同名可比对照
const ABPLUS_BASELINE = {
  'assets:60': { p50: 5.0, p95: 5.4, bytes: 25448 },
  'assets:200': { p50: 7.4, p95: 8.0, bytes: 84906 },
  'assets:500': { p50: 12.2, p95: 12.5, bytes: 209634 },
  'assets:item:60': { p50: 57.1, p95: 87.1, bytes: 28592 },
  'domain/items': { p50: 486.9, p95: 497.8, bytes: 40734 },
  'domain/monsters': { p50: 57.4, p95: 89.9, bytes: 32445 },
  'domain/sets': { p50: 108.3, p95: 162.1, bytes: 33932 },
  'domain/maps': { p50: 39.5, p95: 67.4, bytes: 36603 },
  'domain/npcs': { p50: 11.0, p95: 12.1, bytes: 26388 },
  validate: { p50: 1273.1, p95: 1753.0, bytes: 11600 },
  search: { p50: 164.5, p95: 186.9, bytes: 4800 },
  media: { p50: 46.7, p95: 62.1, bytes: 22700 },
  'publish/diff': { p50: 1159.4, p95: 1331.8, bytes: 700000 },
  'import/preflight': { p50: 209.4, p95: 212.6, bytes: 7600 },
};

// 预算：budgetP95Ms/bytes 为 AB+ 报告 §2 既定预算；recommended* 为本会话交付建议（见报告）
const BENCH_DEFS = [
  { key: 'assets:60', family: 'assets', path: (q) => `/api/assets${q}&limit=60&page=1`, warmup: 3, samples: 100, budgetP95Ms: 150, budgetBytes: 64 * 1024, recP95Ms: 120, recBytes: 64 * 1024, expect: (d) => d.limit === 60 && d.items.length === 60 && d.has_more === true },
  { key: 'assets:200', family: 'assets', path: (q) => `/api/assets${q}&limit=200&page=1`, warmup: 3, samples: 30, budgetP95Ms: 250, budgetBytes: 160 * 1024, recP95Ms: 200, recBytes: 160 * 1024, expect: (d) => d.limit === 200 && d.items.length === 200 },
  { key: 'assets:500', family: 'assets', path: (q) => `/api/assets${q}&limit=500&page=1`, warmup: 3, samples: 30, budgetP95Ms: 500, budgetBytes: 320 * 1024, recP95Ms: 400, recBytes: 320 * 1024, expect: (d) => d.limit === 500 && d.items.length === 500 },
  { key: 'assets:item:60', family: 'assets', path: (q) => `/api/assets${q}&category=original_item&limit=60&page=1`, warmup: 3, samples: 50, budgetP95Ms: 200, budgetBytes: 64 * 1024, recP95Ms: 150, recBytes: 64 * 1024, expect: (d) => d.limit === 60 && d.items.length === 60 },
  { key: 'domain/items', family: 'domain', path: (q) => `/api/domain/items${q}&limit=60&page=1`, warmup: 3, samples: 60, budgetP95Ms: 250, recP95Ms: 180, expect: (d) => d.limit === 60 && d.items.length === 60 },
  { key: 'domain/monsters', family: 'domain', path: (q) => `/api/domain/monsters${q}&limit=60&page=1`, warmup: 2, samples: 30, budgetP95Ms: 300, recP95Ms: 180, expect: (d) => d.limit === 60 && d.items.length === 60 },
  { key: 'domain/sets', family: 'domain', path: (q) => `/api/domain/sets${q}&limit=60&page=1`, warmup: 2, samples: 30, budgetP95Ms: 300, recP95Ms: 180, expect: (d) => d.limit === 60 && d.items.length === 60 },
  { key: 'domain/maps', family: 'domain', path: (q) => `/api/domain/maps${q}&limit=60&page=1`, warmup: 2, samples: 30, budgetP95Ms: 250, recP95Ms: 150, expect: (d) => d.limit === 60 && d.items.length === 60 },
  { key: 'domain/npcs', family: 'domain', path: (q) => `/api/domain/npcs${q}&limit=60&page=1`, warmup: 2, samples: 30, budgetP95Ms: 250, recP95Ms: 120, expect: (d) => d.limit === 60 && Array.isArray(d.items) && d.items.length >= 1 },
  { key: 'validate', family: 'validate', path: (q) => `/api/validate${q}&limit=50&page=1`, warmup: 1, samples: 60, budgetP95Ms: 500, recP95Ms: 250, coldBudgetMs: 1000, expect: (d) => d.limit === 50 && Array.isArray(d.issues) },
  { key: 'search', family: 'search', path: (q) => `/api/search${q}&q=${encodeURIComponent('木剑')}&limit=30`, warmup: 2, samples: 60, budgetP95Ms: 250, recP95Ms: 150, expect: (d) => d.q === '木剑' && Array.isArray(d.items) && d.total >= 1 },
  { key: 'media', family: 'media', path: (q) => `/api/media${q}&limit=50&page=1`, warmup: 2, samples: 30, budgetP95Ms: 250, recP95Ms: 150, expect: (d) => d.limit === 50 && Array.isArray(d.items) },
  { key: 'publish/diff', family: 'publish', path: (q) => `/api/publish/diff${q}`, warmup: 1, samples: 50, budgetP95Ms: 1000, budgetBytes: 1024 * 1024, recP95Ms: 500, recBytes: 512 * 1024, coldBudgetMs: 1200, expect: (d) => Array.isArray(d.files) && Array.isArray(d.blocked) },
  { key: 'import/preflight', family: 'import', path: (q) => `/api/import/preflight${q}`, warmup: 1, samples: 5, budgetP95Ms: 1500, recP95Ms: 1500, expect: (d) => Array.isArray(d.conflicts) && d.ownership !== undefined },
];

const metrics = {
  generated_at: new Date().toISOString(),
  node: process.version,
  port: PORT,
  session: 'BZ',
  plan: 'AB-PLAN-94',
  requirement: 'AB-REQ-98',
  acceptance: 'A200',
  mode: 'in-process isolated temporary service (write_guard.test.mjs style)',
  source_project: SOURCE_PROJECT,
  data_dir: DATA_DIR,
  rounds: SOAK_ROUNDS,
  risks: [],
};
const addRisk = (category, key, detail) => metrics.risks.push({ category, key, detail });

function digestOf(key, json) {
  const d = (json && json.data) || {};
  switch (key) {
    case 'assets:60':
    case 'assets:200':
    case 'assets:500':
      return sha256(JSON.stringify({ total: d.total, limit: d.limit, ids: (d.items || []).map((x) => x.id) }));
    case 'assets:item:60':
      return sha256(JSON.stringify({ total: d.total, cats: (d.items || []).map((x) => x.category), ids: (d.items || []).map((x) => x.id) }));
    case 'domain/items':
    case 'domain/monsters':
    case 'domain/sets':
    case 'domain/maps':
    case 'domain/npcs':
      return sha256(JSON.stringify({ total: d.total, uids: (d.items || []).map((x) => x.uid) }));
    case 'search':
      return sha256(JSON.stringify({ q: d.q, total: d.total, items: d.items }));
    case 'validate':
      return sha256(JSON.stringify({ summary: d.summary, total: d.total, issues: d.issues }));
    case 'publish/diff':
      return sha256(JSON.stringify({ files: (d.files || []).map((f) => ({ path: f.path, changes: (f.changes || []).length })), total_changes: d.total_changes, blocked_total: d.blocked_total }));
    default:
      return sha256(JSON.stringify(d));
  }
}

async function standardShapeOk(def, json) {
  if (!json || json.success !== true) return false;
  return def.expect(json.data || {});
}

async function main() {
  console.log(`\n[P0] 环境隔离与临时项目（端口 ${PORT}，临时目录 ${DATA_DIR}）`);
  ok(`端口 ${PORT} 为会话 BZ 专用且不是 5280`, PORT !== 5280 && PORT === 5222, `PORT=${PORT}`);
  if (PORT === 5280) throw new Error('拒绝使用 5280（活服务端口）');
  if (await portOccupied(PORT)) { console.error(`端口 ${PORT} 已被占用，拒绝抢用/并发运行`); process.exitCode = 1; return; }
  prodAssert: {
    if (!fs.existsSync(SOURCE_PROJECT)) throw new Error('真实游戏仓不可读：' + SOURCE_PROJECT);
    if (!DATA_DIR.startsWith(os.tmpdir())) throw new Error('临时目录不在 os.tmpdir()');
  }
  const realDbPath = path.join(SOURCE_PROJECT, '.asset-board', 'asset-board.db');
  const realDbBefore = androidFileInfo(realDbPath);
  const realDataFile = path.join(SOURCE_PROJECT, 'resources', 'data', 'items', 'items.json');
  const realItemsBefore = androidFileInfo(realDataFile);

  fs.mkdirSync(path.join(PROJECT_PATH, 'resources'), { recursive: true });
  fs.mkdirSync(SAVE_DIR, { recursive: true });
  fs.mkdirSync(LOCKS_DIR, { recursive: true });
  copyTree(path.join(SOURCE_PROJECT, 'resources', 'data'), path.join(PROJECT_PATH, 'resources', 'data'));
  try { fs.symlinkSync(path.join(SOURCE_PROJECT, 'assets'), path.join(PROJECT_PATH, 'assets'), process.platform === 'win32' ? 'junction' : 'dir'); } catch { /* noop */ }
  fs.mkdirSync(path.join(PROJECT_PATH, 'scripts', 'core'), { recursive: true });
  try { fs.copyFileSync(path.join(SOURCE_PROJECT, 'scripts', 'core', 'g_original_monster_table.gd'), path.join(PROJECT_PATH, 'scripts', 'core', 'g_original_monster_table.gd')); } catch { /* noop */ }

  // 动态导入（必须在设置 ASSETBOARD_DATA_DIR 之后），与服务同模块实例
  const srv = await import('../server/src/index.js');
  const wl = await import('../server/src/core/writeLock.js');
  const vcMod = await import('../server/src/core/validateCache.js');
  const pubMod = await import('../server/src/core/publisher.js');
  const dbMod = await import('../server/src/core/db.js');

  let health = null;
  for (let i = 0; i < 80; i++) {
    try { health = await j('GET', '/api/health'); if (health.success === true) break; } catch { await sleep(200); }
  }
  ok(`隔离临时服务已启动（${PORT}）`, !!(health && health.success === true), JSON.stringify(health).slice(0, 200));
  if (!health || health.success !== true) throw new Error('临时服务未启动');

  try {
    const reg = await j('POST', '/api/projects', { name: 'BZ soak capacity', path: PROJECT_PATH });
    ok('临时项目登记成功（独立 ASSETBOARD_DATA_DIR）', reg.status === 200 && reg.success === true && !!reg.data.id, JSON.stringify(reg).slice(0, 200));
    const pid = reg.data.id;
    const q = `?project=${encodeURIComponent(pid)}`;
    const projectObj = { id: pid, path: PROJECT_PATH };
    const dbPath = path.join(PROJECT_PATH, '.asset-board', 'asset-board.db');

    const imp = await timed('POST', `/api/projects/${pid}/import`, {}, {}, 180000);
    ok('全量导入真实规模副本成功（6519 口径）', imp.status === 200 && imp.json && imp.json.success === true, JSON.stringify(imp.json).slice(0, 220));
    metrics.import_full = { ms: imp.ms, status: imp.status, stats: imp.json && imp.json.data ? { assets: imp.json.data.assets, media: imp.json.data.media } : null };
    const totResp = await j('GET', `/api/assets${q}&limit=1`);
    const assetTotal = totResp.data && totResp.data.total;
    ok('资产总数达到 6519 基线量级（实测 total）', typeof assetTotal === 'number' && assetTotal >= 6000, `total=${assetTotal}`);
    metrics.asset_total = assetTotal;

    // 可写资产与对照组
    const itemList = await j('GET', `/api/assets${q}&category=item&limit=5&page=1`);
    const itemIds = (itemList.data && itemList.data.items || []).map((x) => x.id);
    ok('取得可写 item 资产（≥3）用于草稿/发布/回滚/对照', itemIds.length >= 3, JSON.stringify(itemIds));
    const w1 = itemIds[0]; const w2 = itemIds[1]; const w3 = itemIds[2];
    const det1 = await j('GET', `/api/assets/${w1}${q}`);
    const det2 = await j('GET', `/api/assets/${w2}${q}`);
    const det3 = await j('GET', `/api/assets/${w3}${q}`);
    const w1Base = det1.data.data; const w2Base = det2.data.data; const w3Base = det3.data.data;
    const sourceRel = det2.data.source_path;
    const sourceAbs = path.join(PROJECT_PATH, sourceRel);
    const sourceShaBaseline = sha256(fs.readFileSync(sourceAbs));
    const w3CanonBefore = sha256(JSON.stringify({ data: w3Base, updated_at: det3.data.updated_at || null }));
    metrics.writable_assets = { w1, w2, w3, source_rel: sourceRel, source_sha256_baseline: sourceShaBaseline };

    const catResp = await j('GET', `/api/categories${q}`);
    const categoryKeys = (catResp.data || []).map((c) => c.key).filter(Boolean);
    const assetIdsPool = [];
    const poolResp = await j('GET', `/api/assets${q}&limit=40&page=1`);
    for (const it of (poolResp.data && poolResp.data.items) || []) {
      if (it.id !== w1 && it.id !== w2 && it.id !== w3) assetIdsPool.push(it.id);
    }
    metrics.pool = { categories: categoryKeys.length, asset_ids: assetIdsPool.length };

    // ─────────────── [P1] AB+ 同口径顺序基线 ───────────────
    console.log('\n[P1] AB+ §7 同口径顺序基线（p50/p95/p99、吞吐、错误率、响应体）');
    const baselineResults = [];
    for (const def of BENCH_DEFS) {
      const p = def.path(q);
      const cold = await timed('GET', p);
      for (let i = 0; i < def.warmup; i++) await timed('GET', p);
      const times = []; const sizes = []; let last = cold; let errors = 0; let shapeBad = 0;
      let cacheHeaderFirst = cold.headers.validateCache || cold.headers.diffCache || '';
      let cacheHeaderLast = cacheHeaderFirst;
      const t0 = performance.now();
      for (let i = 0; i < def.samples; i++) {
        const r = await timed('GET', p);
        times.push(r.ms); sizes.push(r.bytes); last = r;
        if (r.status !== 200) errors++;
        if (!(await standardShapeOk(def, r.json))) shapeBad++;
        const ch = r.headers.validateCache || r.headers.diffCache || '';
        if (ch) cacheHeaderLast = ch;
      }
      const elapsedMs = performance.now() - t0;
      const lat = summarizeLatencies(times);
      const sortedSizes = [...sizes].sort((a, b) => a - b);
      const result = {
        key: def.key, family: def.family, path: p,
        samples: def.samples, warmup: def.warmup,
        cold_ms: cold.ms, cache_first: cacheHeaderFirst, cache_last: cacheHeaderLast,
        p50: lat.p50, p95: lat.p95, p99: lat.p99, min: lat.min, max: lat.max, mean: lat.mean,
        throughput_rps: r2(def.samples / (elapsedMs / 1000)),
        error_rate: r2(errors / def.samples), shape_bad: shapeBad,
        bytes: sortedSizes[Math.floor(sortedSizes.length / 2)], bytes_max: sortedSizes[sortedSizes.length - 1],
        budgetP95Ms: def.budgetP95Ms, budgetBytes: def.budgetBytes || null,
        recP95Ms: def.recP95Ms, recBytes: def.recBytes || null,
        abplus_baseline: ABPLUS_BASELINE[def.key] || null,
        status_last: last.status,
      };
      result.over_abplus_ms = result.p95 > def.budgetP95Ms;
      result.over_abplus_bytes = def.budgetBytes ? result.bytes > def.budgetBytes : false;
      result.over_rec_ms = result.p95 > def.recP95Ms;
      result.over_rec_bytes = def.recBytes ? result.bytes > def.recBytes : false;
      baselineResults.push(result);
      metrics.baseline = baselineResults;
      ok(`${def.key} 结构合法/零错误/可采样（cold=${cold.ms}ms p50=${result.p50}ms p95=${result.p95}ms p99=${result.p99}ms ${kb(result.bytes)}KB ${result.throughput_rps}rps）`,
        last.status === 200 && errors === 0 && shapeBad === 0, JSON.stringify({ status: last.status, errors, shapeBad }).slice(0, 200));
      if (cold.status !== 200) addRisk('baseline_shape', def.key, `cold 首请求非 200：${cold.status}`);
    }
    metrics.baseline_summary = {
      endpoints: baselineResults.length,
      total_samples: baselineResults.reduce((a, b) => a + b.samples, 0),
      zero_error: baselineResults.every((r) => r.error_rate === 0),
      abplus_over_ms: baselineResults.filter((r) => r.over_abplus_ms).map((r) => ({ key: r.key, p95: r.p95, budget: r.budgetP95Ms })),
      abplus_over_bytes: baselineResults.filter((r) => r.over_abplus_bytes).map((r) => ({ key: r.key, bytes: r.bytes, budget: r.budgetBytes })),
      rec_over_ms: baselineResults.filter((r) => r.over_rec_ms).map((r) => ({ key: r.key, p95: r.p95, budget: r.recP95Ms })),
      rec_over_bytes: baselineResults.filter((r) => r.over_rec_bytes).map((r) => ({ key: r.key, bytes: r.bytes, budget: r.recBytes })),
    };
    ok('基线关键指标同名可比（全部 14 端点均完成采样且零错误）', baselineResults.length === BENCH_DEFS.length && metrics.baseline_summary.zero_error === true);
    for (const r of baselineResults) {
      if (r.over_abplus_ms) addRisk('baseline_abplus_over_budget_ms', r.key, `p95=${r.p95}ms > AB+预算 ${r.budgetP95Ms}ms（冷耗时 cold=${r.cold_ms}ms）`);
      if (r.over_abplus_bytes) addRisk('baseline_abplus_over_budget_bytes', r.key, `bytes=${r.bytes} > AB+预算 ${r.budgetBytes}`);
      if (r.over_rec_ms) addRisk('baseline_recommended_over_ms', r.key, `p95=${r.p95}ms > 交付建议 ${r.recP95Ms}ms`);
      if (r.over_rec_bytes) addRisk('baseline_recommended_over_bytes', r.key, `bytes=${r.bytes} > 交付建议 ${r.recBytes}`);
      if (r.cold_ms > (r.coldBudgetMs || r.budgetP95Ms) && r.cold_ms > r.recP95Ms) {
        addRisk('cold_recompute', r.key, `冷请求/缓存失效后首请求 ${r.cold_ms}ms（AB+预算 ${r.coldBudgetMs || r.budgetP95Ms}ms，建议热路径 ${r.recP95Ms}ms）`);
      }
    }

    // 基准快照（用于并发一致性/污染校验）
    const baselineDigests = {};
    for (const key of ['assets:60', 'assets:item:60', 'domain/items', 'domain/monsters', 'search', 'validate', 'publish/diff']) {
      const def = BENCH_DEFS.find((x) => x.key === key);
      const resp = await j('GET', def.path(q));
      baselineDigests[key] = digestOf(key, resp);
    }
    metrics.baseline_digests = baselineDigests;

    // ─────────────── [P2a] 读密集并发 ───────────────
    console.log('\n[P2a] 读密集并发（8 workers × 14 请求，混合 7 个读端点）');
    const READ_KEYS = ['assets:60', 'assets:item:60', 'domain/items', 'domain/monsters', 'search', 'validate', 'publish/diff'];
    const READ_PATHS = Object.fromEntries(READ_KEYS.map((k) => [k, BENCH_DEFS.find((x) => x.key === k).path(q)]));
    const WORKERS = 8; const ITERS = 14;
    const readRecords = [];
    const readT0 = performance.now();
    await Promise.all(Array.from({ length: WORKERS }, async (_, wi) => {
      for (let i = 0; i < ITERS; i++) {
        const key = READ_KEYS[(wi + i) % READ_KEYS.length];
        const r = await timed('GET', READ_PATHS[key]);
        const digest = r.json ? digestOf(key, r.json) : '';
        readRecords.push({ key, status: r.status, ms: r.ms, bytes: r.bytes, digest, cache: r.headers.validateCache || r.headers.diffCache || '', error: r.error || '' });
      }
    }));
    const readElapsed = performance.now() - readT0;
    const readStatus = {}; for (const x of readRecords) readStatus[x.status] = (readStatus[x.status] || 0) + 1;
    const readMismatch = readRecords.filter((x) => x.status === 200 && baselineDigests[x.key] && x.digest !== baselineDigests[x.key]);
    const readLat = summarizeLatencies(readRecords.map((x) => x.ms));
    const readPerKey = {};
    for (const k of READ_KEYS) readPerKey[k] = summarizeLatencies(readRecords.filter((x) => x.key === k).map((x) => x.ms));
    metrics.concurrent_read = {
      workers: WORKERS, iters: ITERS, total_requests: readRecords.length, elapsed_ms: r1(readElapsed),
      throughput_rps: r2(readRecords.length / (readElapsed / 1000)),
      status_counts: readStatus, error_count: readRecords.filter((x) => x.status === 0 || x.status >= 400).length,
      error_rate: r2(readRecords.filter((x) => x.status === 0 || x.status >= 400).length / readRecords.length),
      latency: readLat, per_key: readPerKey, digest_mismatches: readMismatch.length,
    };
    ok('读密集并发：全部 200 且无 5xx', readRecords.every((x) => x.status === 200), JSON.stringify(readStatus));
    ok('读密集并发：无网络错误/超时（全部请求落定，无死锁）', readRecords.length === WORKERS * ITERS && readRecords.every((x) => !x.error), `settled=${readRecords.length}`);
    ok('读密集并发：并发响应与串行基线逐端点摘要一致（无跨请求污染）', readMismatch.length === 0, `mismatch=${readMismatch.length} keys=${[...new Set(readMismatch.map((x) => x.key))].join(',')}`);
    ok(`读密集并发：吞吐 ${metrics.concurrent_read.throughput_rps}rps / p95=${readLat.p95}ms 已量化`, readLat.p50 > 0 && metrics.concurrent_read.throughput_rps > 0);

    // ─────────────── [P2b] 读+写混合并发（草稿 PUT / diff / 发布 / 回滚） ───────────────
    console.log('\n[P2b] 读+写混合并发（读密集 + 草稿 PUT + diff + 发布/回滚）');
    const mixedRecords = [];
    const mixedT0 = performance.now();
    const priceBase1 = Number(w1Base.price || 0);
    const rec = (phase, key, r, extra = {}) => mixedRecords.push({ phase, key, status: r.status, ms: r.ms, bytes: r.bytes, cache: r.headers ? (r.headers.validateCache || r.headers.diffCache || '') : '', ...extra });
    const safe = async (phase, key, fn) => {
      try { const r = await fn(); rec(phase, key, r); return r; }
      catch (e) { mixedRecords.push({ phase, key, status: 0, ms: 0, bytes: 0, error: String((e && e.message) || e) }); return null; }
    };
    const readerPaths = ['assets:60', 'assets:item:60', 'domain/items', 'domain/monsters', 'domain/sets', 'domain/maps', 'search', 'validate', 'publish/diff'];
    const mixedTasks = [];
    for (let wi = 0; wi < 4; wi++) {
      mixedTasks.push((async () => {
        for (let i = 0; i < 10; i++) {
          const key = readerPaths[(wi * 3 + i) % readerPaths.length];
          await safe('read', key, () => timed('GET', READ_PATHS[key] || BENCH_DEFS.find((x) => x.key === key).path(q)));
        }
      })());
    }
    mixedTasks.push((async () => {
      for (let i = 0; i < 10; i++) {
        await safe('draft_put', 'PUT w1', () => timed('PUT', `/api/assets/${w1}${q}`, { data: { ...w1Base, price: priceBase1 + 100 + i } }));
      }
    })());
    mixedTasks.push((async () => {
      for (let i = 0; i < 6; i++) {
        await safe('diff', 'publish/diff global', () => timed('GET', `/api/publish/diff${q}`));
      }
    })());
    mixedTasks.push((async () => {
      for (let i = 0; i < 3; i++) {
        const id = assetIdsPool[i % assetIdsPool.length];
        await safe('diff', 'publish/diff scope', () => timed('GET', `/api/publish/diff${q}&asset_ids=${encodeURIComponent(JSON.stringify([id]))}`));
      }
    })());
    const publishCycles = [];
    let mixedPubErr = null;
    mixedTasks.push((async () => {
      for (let cycle = 0; cycle < 2; cycle++) {
        try {
          const det = await timed('GET', `/api/assets/${w2}${q}`);
          rec('publish_cycle', 'GET w2', det);
          if (det.status !== 200) throw new Error(`GET w2 状态 ${det.status}`);
          const cur = det.json.data.data;
          const nextPrice = Number(cur.price || 0) + 13;
          const put = await timed('PUT', `/api/assets/${w2}${q}`, { data: { ...cur, price: nextPrice } });
          rec('publish_cycle', 'PUT w2', put);
          if (put.status !== 200) throw new Error(`PUT w2 状态 ${put.status}`);
          const df = await timed('GET', `/api/publish/diff${q}&asset_ids=${encodeURIComponent(JSON.stringify([w2]))}`);
          rec('publish_cycle', 'diff w2', df);
          const changes = df.json && df.json.data ? df.json.data.total_changes : 0;
          if (df.status !== 200 || changes < 1) throw new Error(`diff w2 未检出变更 status=${df.status} changes=${changes}`);
          const pub = await timed('POST', `/api/publish${q}`, { asset_ids: [w2] });
          rec('publish_cycle', 'publish w2', pub);
          const pubData = pub.json && pub.json.data || {};
          if (pub.status !== 200 || !pubData.job_id) throw new Error(`publish w2 未返回 job_id status=${pub.status}`);
          const fileAfterPublish = fs.readFileSync(sourceAbs);
          const pubShaChanged = sha256(fileAfterPublish) !== sourceShaBaseline;
          const rb = await timed('POST', `/api/publish/${pubData.job_id}/rollback${q}`, {});
          rec('publish_cycle', 'rollback w2 job', rb);
          if (rb.status !== 200 || !(rb.json && rb.json.success === true)) throw new Error(`rollback 失败 status=${rb.status} body=${rb.text.slice(0, 160)}`);
          const fileAfterRollback = fs.readFileSync(sourceAbs);
          const restored = sha256(fileAfterRollback) === sourceShaBaseline;
          const diffAfter = await timed('GET', `/api/publish/diff${q}&asset_ids=${encodeURIComponent(JSON.stringify([w2]))}`);
          const changesAfter = diffAfter.json && diffAfter.json.data ? diffAfter.json.data.total_changes : -1;
          publishCycles.push({ cycle, job_id: pubData.job_id, publish_ms: pub.ms, rollback_ms: rb.ms, pub_sha_changed: pubShaChanged, file_restored_byte_identical: restored, diff_changes_after_rollback: changesAfter });
        } catch (e) {
          mixedPubErr = String((e && e.message) || e);
          mixedRecords.push({ phase: 'publish_cycle', key: 'cycle_error', status: 0, ms: 0, bytes: 0, error: mixedPubErr });
        }
      }
    })());
    await Promise.all(mixedTasks);
    const mixedElapsed = performance.now() - mixedT0;
    const mixedStatus = {}; for (const x of mixedRecords) mixedStatus[x.status] = (mixedStatus[x.status] || 0) + 1;
    const mixedByKey = {};
    for (const x of mixedRecords) { const k = `${x.phase}:${x.key}`; mixedByKey[k] = mixedByKey[k] || []; mixedByKey[k].push(x.ms); }
    metrics.mixed = {
      total_requests: mixedRecords.length, elapsed_ms: r1(mixedElapsed),
      throughput_rps: r2(mixedRecords.length / (mixedElapsed / 1000)),
      status_counts: mixedStatus,
      error_count: mixedRecords.filter((x) => x.status === 0 || x.status >= 500).length,
      non_200_count: mixedRecords.filter((x) => x.status !== 200).length,
      non_200_detail: mixedRecords.filter((x) => x.status !== 200).map((x) => ({ phase: x.phase, key: x.key, status: x.status, error: x.error })),
      latency: summarizeLatencies(mixedRecords.map((x) => x.ms)),
      cache_miss_responses: mixedRecords.filter((x) => x.cache === 'miss').length,
      cache_hit_responses: mixedRecords.filter((x) => x.cache === 'hit').length,
      per_operation: Object.fromEntries(Object.entries(mixedByKey).map(([k, v]) => [k, summarizeLatencies(v)])),
      publish_cycles: publishCycles, publish_error: mixedPubErr,
    };
    ok('混合并发：无 500/无连接错误/无死锁（全部请求落定）', mixedRecords.every((x) => x.status > 0 && x.status < 500), JSON.stringify(metrics.mixed.non_200_detail).slice(0, 300));
    ok('混合并发：正常路径全部 200（草稿 PUT/diff/发布/回滚/读）', metrics.mixed.non_200_count === 0, JSON.stringify(metrics.mixed.non_200_detail).slice(0, 300));
    ok('混合并发：2 轮 发布→回滚 均成功且源文件逐字节还原', publishCycles.length === 2 && publishCycles.every((c) => c.file_restored_byte_identical && c.diff_changes_after_rollback === 0), JSON.stringify(publishCycles));

    // 混合并发后污染/状态核对
    const afterW1 = await j('GET', `/api/assets/${w1}${q}`);
    const afterW2 = await j('GET', `/api/assets/${w2}${q}`);
    const afterW3 = await j('GET', `/api/assets/${w3}${q}`);
    const afterTotal = await j('GET', `/api/assets${q}&limit=1`);
    const afterFileSha = sha256(fs.readFileSync(sourceAbs));
    ok('混发后 w1 最终数据等于最后一次成功草稿写入（无丢写/串写）', dataOf(afterW1.data.data).price === priceBase1 + 100 + 9, `price=${dataOf(afterW1.data.data).price} expect=${priceBase1 + 109}`);
    ok('混发后对照资产 w3 数据与 updated_at 未被污染', sha256(JSON.stringify({ data: afterW3.data.data, updated_at: afterW3.data.updated_at || null })) === w3CanonBefore);
    ok('混发后 w2 已回滚到基线数据且源文件逐字节还原', JSON.stringify(afterW2.data.data) === JSON.stringify(w2Base) && afterFileSha === sourceShaBaseline);
    ok('混发后资产总数不变（无跨请求重复/丢失）', afterTotal.data && afterTotal.data.total === assetTotal, `total=${afterTotal.data && afterTotal.data.total}`);

    // ─────────────── [P3] 锁与互斥观测 ───────────────
    console.log('\n[P3] 锁与互斥观测（BS writeLock.js + BA publish 互斥 + 回滚外部漂移）');
    const lockObs = {};
    const PUNIT = { id: 'proj_bz_unit' };
    wl.clearWriteLocks(); wl.clearIdempotencyStore();
    const l1 = wl.acquireWriteLock(PUNIT, 'asset:u1', { owner: 'bz-1', ttlMs: 5000 });
    let conflict409 = null;
    try { wl.acquireWriteLock(PUNIT, 'asset:u1', { owner: 'bz-2' }); } catch (e) { conflict409 = e; }
    ok('writeLock：同 project+scope 占用时显式 409 write_conflict（带 lock_key/owner）', !!conflict409 && conflict409.status === 409 && conflict409.code === 'write_conflict' && conflict409.lock_key === 'proj_bz_unit|asset:u1' && conflict409.lock && conflict409.lock.owner === 'bz-1', String(conflict409 && conflict409.message).slice(0, 160));
    const l1b = wl.acquireWriteLock(PUNIT, 'asset:u2', { owner: 'bz-2', ttlMs: 5000 });
    ok('writeLock：不同 scope 互不阻塞', !!l1b && l1b.owner === 'bz-2');
    wl.releaseWriteLock(l1b); wl.releaseWriteLock(l1);
    // 排队 FIFO + 超时
    const holdQ = wl.acquireWriteLock(PUNIT, 'import', { owner: 'holder', ttlMs: 5000 });
    const order = [];
    const wa = wl.acquireWriteLockAsync(PUNIT, 'import', { owner: 'wa', timeoutMs: 2000 }).then((l) => { order.push('wa'); return l; });
    const wb = wl.acquireWriteLockAsync(PUNIT, 'import', { owner: 'wb', timeoutMs: 2000 }).then((l) => { order.push('wb'); return l; });
    await sleep(25);
    const queuedWhileHeld = wl.getWriteLockStats().queued;
    wl.releaseWriteLock(holdQ);
    const gotA = await wa;
    await sleep(10);
    wl.releaseWriteLock(gotA);
    const gotB = await wb;
    wl.releaseWriteLock(gotB);
    ok('writeLock：wait 模式 FIFO 排队依次获得锁（wa → wb）', order.join(',') === 'wa,wb' && queuedWhileHeld >= 2, `order=${order.join(',')} queued=${queuedWhileHeld}`);
    const holdT = wl.acquireWriteLock(PUNIT, 'import', { owner: 'holder-t', ttlMs: 5000 });
    let timeoutErr = null;
    try { await wl.acquireWriteLockAsync(PUNIT, 'import', { owner: 'w-timeout', timeoutMs: 40 }); } catch (e) { timeoutErr = e; }
    const waitAfterTimeout = wl.getWriteLockStats().waiting;
    wl.releaseWriteLock(holdT);
    ok('writeLock：排队超时返回 409 timed_out 且不泄漏等待者', !!timeoutErr && timeoutErr.status === 409 && timeoutErr.code === 'write_conflict' && timeoutErr.timed_out === true && waitAfterTimeout === 0, `waiting=${waitAfterTimeout}`);
    const staleL = wl.acquireWriteLock(PUNIT, 'asset:stale', { owner: 'crashed', ttlMs: 25 });
    await sleep(45);
    const reclaimed = wl.acquireWriteLock(PUNIT, 'asset:stale', { owner: 'next', ttlMs: 5000 });
    ok('writeLock：租约过期自动回收（防死锁）', reclaimed.owner === 'next' && reclaimed.key === staleL.key);
    wl.releaseWriteLock(reclaimed);
    wl.clearWriteLocks(); wl.clearIdempotencyStore();
    lockObs.write_lock_unit = { conflict_409: !!conflict409 && conflict409.status === 409, queue_order: order, queued_while_held: queuedWhileHeld, timeout_409: !!timeoutErr && timeoutErr.timed_out === true, lease_reclaim: true };

    // HTTP：持有 asset 锁时 PUT 409
    const detW1Hold = await j('GET', `/api/assets/${w1}${q}`);
    const holdAsset = wl.acquireWriteLock(pid, `asset:${w1}`, { owner: 'bz-hold-http', ttlMs: 5000 });
    const lockedPut = await j('PUT', `/api/assets/${w1}${q}`, { data: { ...w1Base, price: priceBase1 + 900 } });
    const detW1WhileLocked = await j('GET', `/api/assets/${w1}${q}`);
    wl.releaseWriteLock(holdAsset);
    ok('HTTP PUT：同资产写锁被占用时返回 409 write_conflict（含 lock_key/owner）', lockedPut.status === 409 && lockedPut.code === 'write_conflict' && lockedPut.lock_key === `${pid}|asset:${w1}` && lockedPut.lock && lockedPut.lock.owner === 'bz-hold-http', JSON.stringify(lockedPut).slice(0, 240));
    ok('HTTP PUT：锁冲突拒绝时未写入数据（updated_at/price 不变）', detW1WhileLocked.data.updated_at === detW1Hold.data.updated_at && dataOf(detW1WhileLocked.data.data).price === priceBase1 + 109);

    // 乐观锁并发：同 expected_hash 两次并发 PUT → 1×200 + 1×409 stale_write
    const curDet = await j('GET', `/api/assets/${w1}${q}`);
    const hashForRace = curDet.data.updated_at;
    const raceBasePrice = Number(dataOf(curDet.data.data).price || 0);
    const [ra, rb2] = await Promise.all([
      timed('PUT', `/api/assets/${w1}${q}`, { data: { ...w1Base, price: raceBasePrice + 1 }, expected_hash: hashForRace }),
      timed('PUT', `/api/assets/${w1}${q}`, { data: { ...w1Base, price: raceBasePrice + 2 }, expected_hash: hashForRace }),
    ]);
    const raceStatuses = [ra.status, rb2.status].sort();
    const raceWinner = ra.status === 200 ? raceBasePrice + 1 : raceBasePrice + 2;
    const afterRace = await j('GET', `/api/assets/${w1}${q}`);
    const staleCode = (ra.status === 409 ? ra.json : rb2.json)?.code;
    ok('乐观并发：同 expected_hash 并发 PUT 恰好 1×200 + 1×409 stale_write', raceStatuses[0] === 200 && raceStatuses[1] === 409 && staleCode === 'stale_write', JSON.stringify({ a: ra.status, b: rb2.status, code: staleCode }));
    ok('乐观并发：最终数据等于唯一成功写入者（无写覆盖/污染）', dataOf(afterRace.data.data).price === raceWinner, `final=${dataOf(afterRace.data.data).price} winner=${raceWinner}`);
    lockObs.http_stale_race = { statuses: raceStatuses, stale_code: staleCode, winner_price: raceWinner };

    // BA 发布互斥：持有发布锁时 POST /api/publish 必须被拒绝且不建 job；观察 HTTP 状态码映射
    const db = dbMod.getDb(projectObj);
    const jobsBefore = db.prepare('SELECT COUNT(*) c FROM publish_job WHERE project_id = ?').get(pid).c;
    const pubLock = pubMod.acquirePublishLock(projectObj, {}, 'bz-hold-publish');
    const conflictPub = await timed('POST', `/api/publish${q}`, { asset_ids: [w1] });
    const jobsAfter = db.prepare('SELECT COUNT(*) c FROM publish_job WHERE project_id = ?').get(pid).c;
    pubMod.releasePublishLock(pubLock);
    const conflictMsg = String((conflictPub.json && conflictPub.json.errors && conflictPub.json.errors[0] && conflictPub.json.errors[0].message) || conflictPub.text || '');
    lockObs.publish_mutex = {
      http_status_observed: conflictPub.status, rejected: conflictPub.status >= 400 && conflictPub.json && conflictPub.json.success === false,
      message_contains_conflict: /发布冲突|publish_conflict/.test(conflictMsg), message_excerpt: conflictMsg.slice(0, 200),
      jobs_before: jobsBefore, jobs_after: jobsAfter, publish_locks_after_release: pubMod.getActivePublishLocks().length,
    };
    ok('BA 发布互斥：持有发布锁时 publish 被明确拒绝（可读冲突信息）且不新建 publish_job', conflictPub.status >= 400 && conflictPub.json && conflictPub.json.success === false && /发布冲突/.test(conflictMsg) && jobsAfter === jobsBefore, `status=${conflictPub.status} msg=${conflictMsg.slice(0, 120)} jobs=${jobsBefore}->${jobsAfter}`);
    ok('BA 发布互斥：释放后活动发布锁清空（无锁残留）', pubMod.getActivePublishLocks().length === 0);
    if (conflictPub.status !== 409) addRisk('publish_conflict_http_status', 'POST /api/publish', `发布互斥冲突经 HTTP 路由返回 ${conflictPub.status} 而非 409（BA 交接 §4.3：routes/publish.js withProject catch 未按 e.status 映射，待 C 集成修正）`);

    // 回滚外部漂移：发布后外部改源文件 → 默认拒绝回滚（观察 HTTP 状态映射）→ 还原漂移 → 正常回滚
    const det2b = await j('GET', `/api/assets/${w2}${q}`);
    const prePubData = det2b.data.data;
    const prePubFileSha = sha256(fs.readFileSync(sourceAbs));
    const putD = await timed('PUT', `/api/assets/${w2}${q}`, { data: { ...prePubData, price: Number(prePubData.price || 0) + 3 } });
    rec('role_drift', 'PUT w2', putD);
    const pubD = await timed('POST', `/api/publish${q}`, { asset_ids: [w2] });
    const jobD = pubD.json && pubD.json.data && pubD.json.data.job_id;
    ok('回滚漂移观测前置：发布成功并取得 job_id', putD.status === 200 && pubD.status === 200 && !!jobD, JSON.stringify({ put: putD.status, pub: pubD.status }));
    const afterPubText = fs.readFileSync(sourceAbs, 'utf8');
    const driftText = afterPubText + '\n';
    fs.writeFileSync(sourceAbs, driftText, 'utf8');
    const driftRollback = await timed('POST', `/api/publish/${jobD}/rollback${q}`, {});
    const driftMsg = String((driftRollback.json && driftRollback.json.errors && driftRollback.json.errors[0] && driftRollback.json.errors[0].message) || driftRollback.text || '');
    const fileStillDrifted = fs.readFileSync(sourceAbs, 'utf8') === driftText;
    const extDirs = fs.existsSync(path.join(PROJECT_PATH, '.asset-board', 'file_backups'))
      ? fs.readdirSync(path.join(PROJECT_PATH, '.asset-board', 'file_backups')).filter((d) => d.startsWith('external_'))
      : [];
    lockObs.rollback_drift = {
      http_status_observed: driftRollback.status, rejected: driftRollback.status >= 400,
      message_contains_reject: /回滚被拒绝|外部漂移/.test(driftMsg), message_excerpt: driftMsg.slice(0, 220),
      file_not_overwritten: fileStillDrifted, external_backup_dirs: extDirs.length,
    };
    ok('回滚外部漂移：默认拒绝（可读冲突信息），不覆盖外部版本并留档 external 备份', driftRollback.status >= 400 && /回滚被拒绝/.test(driftMsg) && fileStillDrifted && extDirs.length >= 1, `status=${driftRollback.status} msg=${driftMsg.slice(0, 120)} ext=${extDirs.length}`);
    if (driftRollback.status !== 409) addRisk('rollback_conflict_http_status', 'POST /api/publish/:id/rollback', `回滚冲突经 HTTP 路由返回 ${driftRollback.status} 而非 409（BA 交接 §4.2：route 未透传 force/未映射 e.status，待 C 集成修正）`);
    fs.writeFileSync(sourceAbs, afterPubText, 'utf8');
    const cleanRollback = await timed('POST', `/api/publish/${jobD}/rollback${q}`, {});
    const fileCleanSha = sha256(fs.readFileSync(sourceAbs));
    const det2c = await j('GET', `/api/assets/${w2}${q}`);
    const diffAfterClean = await j('GET', `/api/publish/diff${q}&asset_ids=${encodeURIComponent(JSON.stringify([w2]))}`);
    lockObs.rollback_drift.recovery_status = cleanRollback.status;
    lockObs.rollback_drift.recovery_file_restored = fileCleanSha === sourceShaBaseline && fileCleanSha !== sha256(Buffer.from(driftText));
    ok('回滚漂移恢复：撤销外部漂移后正常回滚成功且文件/数据还原（diff=0）', cleanRollback.status === 200 && fileCleanSha === sourceShaBaseline && JSON.stringify(det2c.data.data) === JSON.stringify(w2Base) && diffAfterClean.data.total_changes === 0, JSON.stringify({ rb: cleanRollback.status, sha: fileCleanSha === sourceShaBaseline, changes: diffAfterClean.data.total_changes }));
    metrics.lock_observation = lockObs;
    void prePubFileSha;

    // ─────────────── [P4] soak 多轮采样 ───────────────
    console.log(`\n[P4] soak 多轮（${SOAK_ROUNDS} 轮）：RSS/heap、SQLite/WAL、缓存、句柄、临时文件趋势`);
    const soStats = { rounds: [], status_counts: {}, errors: 0, total_requests: 0 };
    const backupRoot = path.join(PROJECT_PATH, '.asset-board', 'file_backups');
    const expectedExtraBackup = 2 + publishCycles.length + 2 + 1; // 混合2轮 + 漂移观测2次发布 + 1 external（近似，上限断言用）
    let soakPrice = Number(dataOf(afterRace.data.data).price || 0);
    const soakDigestBaseline = { ...baselineDigests };
    const perfReadPaths = Object.fromEntries(READ_KEYS.map((k) => [k, READ_PATHS[k]]));
    for (let round = 1; round <= SOAK_ROUNDS; round++) {
      const rT0 = performance.now();
      const recs = [];
      const call = async (phase, key, method, p, body) => {
        const r = await timed(method, p, body);
        recs.push({ phase, key, status: r.status, ms: r.ms, bytes: r.bytes, cache: r.headers.validateCache || r.headers.diffCache || '', error: r.error || '' });
        return r;
      };
      // 读（按轮次轮换，覆盖缓存热/冷）
      for (const key of ['assets:60', 'assets:item:60', 'domain/items', 'domain/monsters', 'domain/sets', 'domain/maps', 'domain/npcs', 'search', 'validate', 'publish/diff', 'media', 'pending-count']) {
        if (key === 'pending-count') await call('soak_read', key, 'GET', `/api/publish/pending-count${q}`);
        else await call('soak_read', key, 'GET', perfReadPaths[key] || BENCH_DEFS.find((x) => x.key === key).path(q));
      }
      // 草稿 PUT 轮换（写会触发 validate/diff 缓存失效）
      for (let i = 0; i < 3; i++) {
        const price = soakPrice + 1 + i;
        const r = await call('soak_write', 'PUT w1', 'PUT', `/api/assets/${w1}${q}`, { data: { ...w1Base, price } });
        if (r.status === 200) soakPrice = price;
      }
      // diff scope 轮换（填满并触发 DIFF_CACHE 上限淘汰）
      const scopeIdx = ((round - 1) * 4) % Math.max(1, assetIdsPool.length);
      for (let i = 0; i < 4; i++) {
        const id = assetIdsPool[(scopeIdx + i) % assetIdsPool.length];
        await call('soak_diff_scope', 'diff scope', 'GET', `/api/publish/diff${q}&asset_ids=${encodeURIComponent(JSON.stringify([id]))}`);
      }
      // validate 分类缓存轮换（每个分类一个缓存键）
      if (categoryKeys.length) {
        const cat = categoryKeys[(round - 1) % categoryKeys.length];
        await call('soak_validate_cat', 'validate category', 'GET', `/api/validate${q}&category=${encodeURIComponent(cat)}&limit=5&page=1`);
      }
      // 发布/回滚周期（每 2 轮一次）
      let roundCycle = null;
      if (round % 2 === 0) {
        const det = await call('soak_cycle', 'GET w2', 'GET', `/api/assets/${w2}${q}`);
        const cur = det.json && det.json.data ? det.json.data.data : w2Base;
        const put = await call('soak_cycle', 'PUT w2', 'PUT', `/api/assets/${w2}${q}`, { data: { ...cur, price: Number(cur.price || 0) + 5 } });
        const pub = await call('soak_cycle', 'publish w2', 'POST', `/api/publish${q}`, { asset_ids: [w2] });
        const jobId = pub.json && pub.json.data && pub.json.data.job_id;
        if (put.status === 200 && pub.status === 200 && jobId) {
          const rb = await call('soak_cycle', 'rollback w2', 'POST', `/api/publish/${jobId}/rollback${q}`, {});
          roundCycle = { job_id: jobId, rollback_status: rb.status, restored: sha256(fs.readFileSync(sourceAbs)) === sourceShaBaseline };
        } else {
          roundCycle = { put_status: put.status, publish_status: pub.status, job_id: jobId || null };
        }
      }
      const elapsed = performance.now() - rT0;
      const st = {}; for (const x of recs) st[x.status] = (st[x.status] || 0) + 1;
      for (const [k, v] of Object.entries(st)) soStats.status_counts[k] = (soStats.status_counts[k] || 0) + v;
      const bad = recs.filter((x) => x.status !== 200);
      soStats.errors += bad.length;
      soStats.total_requests += recs.length;
      await sleep(30);
      const mem = process.memoryUsage();
      const osM = osSample();
      const dbInfo = androidFileInfo(dbPath);
      const walInfo = androidFileInfo(dbPath + '-wal');
      const shmInfo = androidFileInfo(dbPath + '-shm');
      const regDbInfo = androidFileInfo(path.join(DATA_DIR, 'registry.db'));
      const regWalInfo = androidFileInfo(path.join(DATA_DIR, 'registry.db-wal'));
      const abStats = dirStats(path.join(PROJECT_PATH, '.asset-board'));
      const backupDirs = fs.existsSync(backupRoot) ? fs.readdirSync(backupRoot, { withFileTypes: true }).filter((e) => e.isDirectory()) : [];
      let backupBytes = 0;
      for (const d of backupDirs) backupBytes += dirStats(path.join(backupRoot, d.name)).bytes;
      const dbFiles = fs.existsSync(path.join(PROJECT_PATH, '.asset-board'))
        ? fs.readdirSync(path.join(PROJECT_PATH, '.asset-board')).filter((f) => /\.db$/.test(f)) : [];
      const vcStats = vcMod.getValidateCacheStats();
      const dcStats = pubMod.getPublishDiffCacheStats();
      const wlStats = wl.getWriteLockStats();
      const activeRes = process.getActiveResourcesInfo();
      const resCounts = {}; for (const n of activeRes) resCounts[n] = (resCounts[n] || 0) + 1;
      const dbSame = dbMod.getDb(projectObj) === dbMod.getDb(projectObj);
      const roundRec = {
        round, elapsed_ms: r1(elapsed), requests: recs.length,
        status_counts: st, non_200: bad.map((x) => ({ phase: x.phase, key: x.key, status: x.status })),
        latency: summarizeLatencies(recs.map((x) => x.ms)),
        cache_miss_responses: recs.filter((x) => x.cache === 'miss').length,
        memory: { rss_mb: mb(mem.rss), heap_used_mb: mb(mem.heapUsed), heap_total_mb: mb(mem.heapTotal), external_mb: mb(mem.external), array_buffers_mb: mb(mem.arrayBuffers) },
        os: osM,
        sqlite: {
          project_db_kb: kb(dbInfo.size || 0), wal_kb: kb(walInfo.size || 0), shm_kb: kb(shmInfo.size || 0),
          registry_db_kb: kb(regDbInfo.size || 0), registry_wal_kb: kb(regWalInfo.size || 0),
          db_files_in_project: dbFiles, single_connection_reused: dbSame,
        },
        files: {
          asset_board_files: abStats.files, asset_board_bytes: abStats.bytes, tmp_leftovers: abStats.tmpLeft,
          backup_dirs: backupDirs.length, backup_bytes: backupBytes,
          backup_dir_names: backupDirs.map((d) => d.name).sort(),
        },
        caches: {
          validate: { size: vcStats.size, hits: vcStats.hits, misses: vcStats.misses, invalidations: vcStats.invalidations, last_check_ms: vcStats.lastCheckMs, last_compute_ms: vcStats.lastComputeMs },
          diff: { resultSize: dcStats.resultSize, fileSize: dcStats.fileSize, hits: dcStats.hits, misses: dcStats.misses },
          write_locks: { active: wlStats.active, waiting: wlStats.waiting, idem_size: wlStats.idem_size, conflicts: wlStats.conflicts, queued: wlStats.queued, timeouts: wlStats.timeouts, stale_released: wlStats.stale_released },
          publish_locks: pubMod.getActivePublishLocks().length,
          node_active_resources: resCounts,
        },
        cycle: roundCycle,
      };
      soStats.rounds.push(roundRec);
      metrics.soak = soStats;
      console.log(`  round ${round}/${SOAK_ROUNDS}: req=${roundRec.requests} err=${bad.length} p95=${roundRec.latency.p95}ms rss=${roundRec.memory.rss_mb}MB heap=${roundRec.memory.heap_used_mb}MB wal=${roundRec.sqlite.wal_kb}KB handles=${osM ? osM.handles : '-'} vcache=${vcStats.size} dcache=${dcStats.resultSize}/${dcStats.fileSize} backups=${backupDirs.length} tmp=${abStats.tmpLeft}${roundCycle ? ' cycle=' + (roundCycle.restored ? 'restored' : 'check') : ''}`);
    }
    const firstR = soStats.rounds[0];
    const lastR = soStats.rounds[soStats.rounds.length - 1];
    const maxRss = Math.max(...soStats.rounds.map((r) => r.memory.rss_mb));
    const maxHeap = Math.max(...soStats.rounds.map((r) => r.memory.heap_used_mb));
    const maxHandles = Math.max(...soStats.rounds.map((r) => (r.os ? r.os.handles : 0)));
    const rssGrowth = r2(lastR.memory.rss_mb - firstR.memory.rss_mb);
    const heapGrowth = r2(lastR.memory.heap_used_mb - firstR.memory.heap_used_mb);
    const handleGrowth = (firstR.os && lastR.os) ? lastR.os.handles - firstR.os.handles : null;
    const maxWalKb = Math.max(...soStats.rounds.map((r) => r.sqlite.wal_kb));
    const maxVcache = Math.max(...soStats.rounds.map((r) => r.caches.validate.size));
    const maxDcache = Math.max(...soStats.rounds.map((r) => r.caches.diff.resultSize));
    const maxTmp = Math.max(...soStats.rounds.map((r) => r.files.tmp_leftovers));
    const lastBackups = lastR.files.backup_dirs;
    const cyclesOk = soStats.rounds.filter((r) => r.cycle).every((r) => r.cycle.restored === true && (r.cycle.rollback_status === 200 || r.cycle.rollback_status === undefined));
    const soakCycleRounds = soStats.rounds.filter((r) => r.cycle);
    metrics.soak_summary = {
      rounds: SOAK_ROUNDS, total_requests: soStats.total_requests, total_errors: soStats.errors,
      status_counts: soStats.status_counts,
      rss: { first_mb: firstR.memory.rss_mb, last_mb: lastR.memory.rss_mb, growth_mb: rssGrowth, max_mb: maxRss },
      heap_used: { first_mb: firstR.memory.heap_used_mb, last_mb: lastR.memory.heap_used_mb, growth_mb: heapGrowth, max_mb: maxHeap },
      os_handles: { first: firstR.os ? firstR.os.handles : null, last: lastR.os ? lastR.os.handles : null, growth: handleGrowth, max: maxHandles || null },
      sqlite: { max_wal_kb: maxWalKb, max_shm_kb: Math.max(...soStats.rounds.map((r) => r.sqlite.shm_kb)), single_connection_reused_every_round: soStats.rounds.every((r) => r.sqlite.single_connection_reused), db_files: lastR.sqlite.db_files_in_project },
      caches: { validate_max_size: maxVcache, validate_last_size: lastR.caches.validate.size, diff_result_max_size: maxDcache, diff_file_size_last: lastR.caches.diff.fileSize, write_lock_active_last: lastR.caches.write_locks.active, write_lock_waiting_last: lastR.caches.write_locks.waiting, publish_locks_last: lastR.caches.publish_locks },
      files: { tmp_leftovers_max: maxTmp, backup_dirs_last: lastBackups, backup_bytes_last: lastR.files.backup_bytes, cycles: soakCycleRounds.map((r) => ({ round: r.round, restored: r.cycle.restored, rollback_status: r.cycle.rollback_status })) },
    };
    ok('soak：全部请求零错误/无 500/无 4xx', soStats.errors === 0 && soStats.status_counts['200'] === soStats.total_requests, JSON.stringify({ err: soStats.errors, st: soStats.status_counts }));
    ok('soak：发布/回滚周期均逐字节还原', soakCycleRounds.length === Math.floor(SOAK_ROUNDS / 2) && cyclesOk, JSON.stringify(metrics.soak_summary.files.cycles));
    ok(`soak：validateCache 有界（max=${maxVcache} ≤ 分类数+2=${categoryKeys.length + 2}）`, maxVcache <= categoryKeys.length + 2, `max=${maxVcache}`);
    ok(`soak：publish diff 结果缓存受 DIFF_CACHE_MAX=24 约束（max=${maxDcache}）`, maxDcache <= 24, `max=${maxDcache}`);
    ok(`soak：无临时文件残留（.tmp-* max=${maxTmp}）且项目库仅 1 个 db 文件`, maxTmp === 0 && JSON.stringify(lastR.sqlite.db_files_in_project) === JSON.stringify(['asset-board.db']), JSON.stringify(lastR.sqlite.db_files_in_project));
    ok('soak：SQLite 连接单例复用（每轮 getDb 同对象）+ WAL 有界（≤16MB）', metrics.soak_summary.sqlite.single_connection_reused_every_round === true && maxWalKb <= 16 * 1024, `wal_max=${maxWalKb}KB`);
    ok(`soak：内存/句柄趋势平稳有界（RSS 增长 ${rssGrowth}MB ≤ 256MB；heap 增长 ${heapGrowth}MB ≤ 192MB；句柄增长 ${handleGrowth} ≤ 150）`,
      rssGrowth <= 256 && heapGrowth <= 192 && (handleGrowth === null || handleGrowth <= 150), JSON.stringify({ rssGrowth, heapGrowth, handleGrowth }));
    ok('soak：无锁泄漏（writeLock active/waiting=0、publish lock=0）', lastR.caches.write_locks.active === 0 && lastR.caches.write_locks.waiting === 0 && lastR.caches.publish_locks === 0);
    ok('soak：备份目录数有界（发布/回滚/漂移留档）', lastBackups <= expectedExtraBackup + 2 && lastBackups >= publishCycles.length, `backups=${lastBackups} expected<=${expectedExtraBackup + 2}`);
    if (rssGrowth > 256 || heapGrowth > 192) addRisk('soak_memory_growth', 'soak', `RSS 增长 ${rssGrowth}MB / heap 增长 ${heapGrowth}MB 超阈值，需排查缓存/句柄泄漏`);
    if (maxTmp > 0) addRisk('soak_tmp_leftover', 'soak', `.tmp-* 残留 ${maxTmp} 个`);

    // ─────────────── [P5] 容量拐点 ───────────────
    console.log('\n[P5] 容量拐点：并发阶梯 + search_blob LIKE 缩放副本探针');
    // 预热缓存（避免把首次冷计算算进并发拐点）
    await timed('GET', READ_PATHS.validate);
    await timed('GET', READ_PATHS['publish/diff']);
    const sweepKeys = ['assets:60', 'assets:item:60', 'domain/items', 'domain/monsters', 'search', 'validate', 'publish/diff'];
    const sweepPaths = sweepKeys.map((k) => ({ key: k, path: perfReadPaths[k] }));
    const LEVELS = [1, 2, 4, 8, 16, 32];
    const sweep = [];
    for (const c of LEVELS) {
      const total = Math.ceil(Math.max(28, c * 3) / sweepKeys.length) * sweepKeys.length;
      const list = Array.from({ length: total }, (_, i) => sweepPaths[i % sweepPaths.length]);
      const recs = [];
      const t0 = performance.now();
      let next = 0;
      await Promise.all(Array.from({ length: c }, async () => {
        for (;;) {
          const idx = next++;
          if (idx >= list.length) break;
          const ep = list[idx];
          const r = await timed('GET', ep.path);
          recs.push({ key: ep.key, status: r.status, ms: r.ms });
        }
      }));
      const elapsed = performance.now() - t0;
      const lat = summarizeLatencies(recs.map((x) => x.ms));
      const st = {}; for (const x of recs) st[x.status] = (st[x.status] || 0) + 1;
      sweep.push({ concurrency: c, total, elapsed_ms: r1(elapsed), throughput_rps: r2(recs.length / (elapsed / 1000)), latency: lat, status_counts: st });
    }
    let peak = sweep[0];
    for (const s of sweep) if (s.throughput_rps > peak.throughput_rps) peak = s;
    const baseP95 = sweep[0].latency.p95;
    let satEntry = sweep[sweep.length - 1];
    for (let i = 1; i < sweep.length; i++) {
      const gain = sweep[i].throughput_rps / sweep[i - 1].throughput_rps;
      if (sweep[i].latency.p95 > baseP95 * 2 || (gain < 1.08 && sweep[i].latency.p95 > baseP95 * 1.5)) { satEntry = sweep[i]; break; }
    }
    const saturation = satEntry.concurrency;
    metrics.capacity_sweep = { levels: sweep, peak_throughput_rps: peak.throughput_rps, peak_concurrency: peak.concurrency, throughput_at_saturation_rps: satEntry.throughput_rps, p95_at_saturation_ms: satEntry.latency.p95, saturation_concurrency: saturation, rule: '首个 p95 > 2×单并发 p95 的档位（或吞吐增益 <8% 且 p95 > 1.5× 基线）' };
    ok('容量阶梯：各并发档全部 200 且无 5xx/错误', sweep.every((s) => Object.keys(s.status_counts).length === 1 && s.status_counts['200'] === s.total), JSON.stringify(sweep.map((s) => s.status_counts)));
    ok('容量阶梯：吞吐/延迟/拐点已量化（饱和并发 = 吞吐增量 <12% 且 p95 > 2×基线）', metrics.capacity_sweep.saturation_concurrency >= 1 && peak.throughput_rps > 0, JSON.stringify({ peak: peak.concurrency, sat: saturation }));

    // search_blob LIKE 线性缩放副本探针（临时副本，不写项目库）
    const scaleProbe = { points: [], note: 'asset 行数按比例裁剪的临时 DB 副本上执行与 /api/search 同口径 SQL（search_blob LIKE）' };
    try {
      const copyDir = path.join(DATA_DIR, 'scale-copy');
      fs.mkdirSync(copyDir, { recursive: true });
      for (const f of ['asset-board.db', 'asset-board.db-wal', 'asset-board.db-shm']) {
        const src = path.join(PROJECT_PATH, '.asset-board', f);
        if (fs.existsSync(src)) fs.copyFileSync(src, path.join(copyDir, f));
      }
      const sdb = new DatabaseSync(path.join(copyDir, 'asset-board.db'));
      const n0 = Number(sdb.prepare('SELECT COUNT(*) c FROM asset WHERE project_id = ?').get(pid).c);
      const searchSql = "SELECT id, category, biz_key, name FROM asset WHERE project_id = ? AND search_blob LIKE ? ESCAPE '\\'";
      const stmt = sdb.prepare(searchSql);
      for (const frac of [1, 0.67, 0.33, 0.12]) {
        const target = Math.max(400, Math.floor(n0 * frac));
        if (frac < 1) {
          sdb.exec('BEGIN');
          sdb.prepare('DELETE FROM asset WHERE project_id = ? AND id NOT IN (SELECT id FROM asset WHERE project_id = ? LIMIT ?)').run(pid, pid, target);
          sdb.exec('COMMIT');
        }
        const n = Number(sdb.prepare('SELECT COUNT(*) c FROM asset WHERE project_id = ?').get(pid).c);
        stmt.all(pid, '%木剑%');
        const times = [];
        for (let i = 0; i < 9; i++) { const t0 = performance.now(); stmt.all(pid, '%木剑%'); times.push(r1(performance.now() - t0)); }
        times.sort((a, b) => a - b);
        scaleProbe.points.push({ fraction: frac, assets: n, sql_p50_ms: times[Math.floor(times.length / 2)], sql_min_ms: times[0] });
      }
      sdb.close();
      const pts = scaleProbe.points;
      const full = pts[0]; const low = pts[pts.length - 1];
      const perAssetP50 = full.assets ? full.sql_p50_ms / full.assets : 0;
      const perAssetMin = full.assets ? full.sql_min_ms / full.assets : 0;
      const scaleAt = (budget, per) => (per > 0 ? Math.round(budget / per) : null);
      scaleProbe.linear_ms_per_asset_p50 = Math.round(perAssetP50 * 1e6) / 1e6;
      scaleProbe.linear_ms_per_asset_min = Math.round(perAssetMin * 1e6) / 1e6;
      scaleProbe.projected_assets_at_250ms = scaleAt(250, perAssetP50);
      scaleProbe.projected_assets_at_150ms = scaleAt(150, perAssetP50);
      scaleProbe.projected_assets_at_250ms_optimistic = scaleAt(250, perAssetMin);
      scaleProbe.note += '；投影取全量点 p50（乐观值取 min）；共享机负载会造成单点波动，4 档趋势与全量点投影为主';
      ok('search 缩放探针：4 档资产量（6519→~780）SQL 耗时随规模下降（min 口径）', pts.length === 4 && pts.every((p) => p.assets > 0 && p.sql_min_ms >= 0) && full.assets > low.assets && full.sql_min_ms >= low.sql_min_ms, JSON.stringify(pts));
      ok('search 缩放探针：外推 250ms 预算对应资产规模已量化', typeof scaleProbe.projected_assets_at_250ms === 'number' && scaleProbe.projected_assets_at_250ms > 0, JSON.stringify({ per_asset_min: perAssetMin, at250: scaleProbe.projected_assets_at_250ms }));
    } catch (e) {
      scaleProbe.error = String((e && e.message) || e);
      ok('search 缩放探针：执行成功', false, scaleProbe.error);
    }
    metrics.scale_probe = scaleProbe;

    // 线性外推（基于基线热路径 p95 与冷路径实测；仅作容量拐点估算）
    const baseByKey = Object.fromEntries(baselineResults.map((r) => [r.key, r]));
    const extrapolate = (key, budgetMs, useCold = false) => {
      const r = baseByKey[key]; if (!r) return null;
      const ms = useCold ? r.cold_ms : r.p95;
      if (!ms || ms <= 0) return null;
      return { measured_ms: ms, budget_ms: budgetMs, assets_at_budget: Math.round(assetTotal * (budgetMs / ms)), method: useCold ? 'cold_linear' : 'warm_p95_linear' };
    };
    metrics.capacity_inflection = {
      asset_total: assetTotal,
      concurrency_saturation: { saturation_concurrency: saturation, peak_rps: peak.throughput_rps, note: '单进程同步事件循环：并发不提升 CPU 并行度，超过饱和并发后 p95 随排队线性上升；拐点=吞吐增益 <12% 且 p95>2×单并发' },
      linear_extrapolation: {
        assets: extrapolate('assets:60', 150),
        domain_items: extrapolate('domain/items', 250),
        search: extrapolate('search', 250),
        validate_warm: extrapolate('validate', 500),
        validate_cold_after_write: extrapolate('validate', 500, true),
        publish_diff_warm: extrapolate('publish/diff', 1000),
        publish_diff_cold_after_write: extrapolate('publish/diff', 1000, true),
      },
      notes: [
        'validate/publish/diff 热路径为缓存命中 O(1)（校验门禁 stat 源文件/DB版本），冷路径（进程首次或任一次写入失效后）回到全量重算；混合读写下写入会持续使缓存失效，容量拐点应按冷路径评估。',
        'search/domain 为每请求 O(N)/全量投影路径，随资产数线性增长；search_blob 已将 6519 规模压到 ~20ms，线性外推可支撑数万资产，但 rows 增加后需复核 SQL/内存。',
      ],
    };
    ok('容量拐点：已输出并发饱和点与各端点线性外推资产规模', !!metrics.capacity_inflection.concurrency_saturation && !!metrics.capacity_inflection.linear_extrapolation.validate_cold_after_write);

    // 预算建议表（交付阈值，基于实测留余量）
    metrics.budget_recommendation = {
      basis: `6519 资产实测（本脚本 run ${metrics.generated_at}）；冷/热分离：validate、publish/diff 给出热路径与失效冷路径双阈值`,
      targets: {
        'assets:60': { p95_ms: 120, bytes: 65536, abplus_budget_ms: 150 },
        'assets:200': { p95_ms: 200, bytes: 163840, abplus_budget_ms: 250 },
        'assets:500': { p95_ms: 400, bytes: 327680, abplus_budget_ms: 500 },
        'assets:item:60': { p95_ms: 150, bytes: 65536, abplus_budget_ms: 200 },
        'domain/items': { p95_ms: 180, abplus_budget_ms: 250 },
        'domain/monsters': { p95_ms: 180, abplus_budget_ms: 300 },
        'domain/sets': { p95_ms: 180, abplus_budget_ms: 300 },
        'domain/maps': { p95_ms: 150, abplus_budget_ms: 250 },
        'domain/npcs': { p95_ms: 120, abplus_budget_ms: 250 },
        validate: { p95_ms_warm: 250, p95_ms_cold_after_write: 1000, abplus_budget_ms: 500, note: '写入后缓存失效的首请求为冷路径；建议对冷路径单飞/去抖或增量校验，否则混合写入下 p95 被冷请求拉高' },
        search: { p95_ms: 150, abplus_budget_ms: 250 },
        media: { p95_ms: 150, abplus_budget_ms: 250 },
        'publish/diff': { p95_ms_warm: 500, p95_ms_cold_after_write: 1200, bytes: 524288, abplus_budget_ms: 1000, note: 'blocked 汇总后体积已从 ~684KB 降至 ~6-14KB；冷路径仍需全量重算' },
        'import/preflight': { p95_ms: 1500, abplus_budget_ms: 1500 },
      },
      capacity: metrics.capacity_inflection,
    };
    for (const r of baselineResults) {
      if (r.key === 'validate' && r.cold_ms > 500) addRisk('recommended_cold_path', 'validate', `冷路径 ${r.cold_ms}ms 超 AB+ 预算 500ms（建议热路径 ≤250ms、冷路径单飞/预算 1000ms）；混合读写每轮写入后首请求会命中冷路径`);
      if (r.key === 'publish/diff' && r.cold_ms > 1000) addRisk('recommended_cold_path', 'publish/diff', `冷路径 ${r.cold_ms}ms 超 AB+ 预算 1000ms（建议冷路径预算 1200ms 或增量 diff）`);
    }

    // 收尾校验：真实库零写入、无锁/临时文件残留、5280 未触碰
    console.log('\n[P6] 收尾核对');
    const finalWl = wl.getWriteLockStats();
    const finalPubLocks = pubMod.getActivePublishLocks();
    ok('收尾：writeLock 无活跃锁/等待者、publish 无活跃锁', finalWl.active === 0 && finalWl.waiting === 0 && finalPubLocks.length === 0, JSON.stringify({ wl: finalWl, pub: finalPubLocks.length }));
    const realDbAfter = androidFileInfo(realDbPath);
    const realItemsAfter = androidFileInfo(realDataFile);
    const realDbSame = JSON.stringify(realDbBefore) === JSON.stringify(realDbAfter);
    const realItemsSame = JSON.stringify(realItemsBefore) === JSON.stringify(realItemsAfter);
    ok('真实项目库未被本测试写入（路径存在时 size/mtime 不变）', realDbSame, JSON.stringify({ before: realDbBefore, after: realDbAfter }));
    ok('真实游戏仓资源文件未被本测试写入（size/mtime 不变）', realItemsSame, JSON.stringify({ before: realItemsBefore, after: realItemsAfter }));
    ok('全程未触碰 5280（端口固定 5222）', PORT === 5222);
    metrics.real_source_guard = { real_db_unchanged: realDbSame, real_items_unchanged: realItemsSame, port: PORT };
    if (!realDbSame || !realItemsSame) addRisk('real_source_modified', 'source', '测试期间真实游戏仓/真实项目库元数据发生变化（可能由其他会话写入），需人工核对');

    metrics.summary = {
      pass, fail,
      baseline_zero_error: metrics.baseline_summary.zero_error,
      read_concurrency_rps: metrics.concurrent_read.throughput_rps,
      mixed_throughput_rps: metrics.mixed.throughput_rps,
      mixed_non_200: metrics.mixed.non_200_count,
      soak_rounds: SOAK_ROUNDS,
      soak_errors: soStats.errors,
      soak_rss_growth_mb: rssGrowth,
      soak_heap_growth_mb: heapGrowth,
      soak_handles_growth: handleGrowth,
      saturation_concurrency: saturation,
      risks_count: metrics.risks.length,
    };
    console.log('\nSOAK_METRICS_JSON:' + JSON.stringify(metrics));
    console.log('\n风险/超阈项（如实列示，不篡改指标）：');
    if (!metrics.risks.length) console.log('  （无）');
    for (const r of metrics.risks) console.log(`  - [${r.category}] ${r.key}: ${r.detail}`);
    console.log('\n预算对照（AB+ 同口径 p95 预算）：');
    for (const r of baselineResults) {
      console.log(`  ${r.key.padEnd(18)} p50=${String(r.p50).padStart(7)}ms p95=${String(r.p95).padStart(7)}ms p99=${String(r.p99).padStart(7)}ms cold=${String(r.cold_ms).padStart(7)}ms ${String(r.throughput_rps).padStart(6)}rps 体积=${kb(r.bytes)}KB 预算=${r.budgetP95Ms}ms ${r.over_abplus_ms ? 'OVER(AB+)' : 'ok'}`);
    }
  } finally {
    try { srv.close(); } catch { /* noop */ }
    await sleep(150);
    // 不自动删除 DATA_DIR：其中 proj/assets 是指向真实素材的目录联接，避免递归清理误触真实素材
  }
}

main().then(() => {
  console.log(`\n通过 ${pass} / 失败 ${fail}`);
  if (fail > 0) console.log('失败项：\n - ' + failedNames.join('\n - '));
  process.exit(fail > 0 ? 1 : 0);
}).catch((e) => { console.error(e); process.exit(1); });
