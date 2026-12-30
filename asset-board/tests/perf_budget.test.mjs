// tests/perf_budget.test.mjs — 会话 AB+（AB-PLAN-46 / A152）：性能基线 + 查询计划 + 渲染预算（升级口径）
// 用法：node asset-board/tests/perf_budget.test.mjs（默认自起临时服务 5272；临时项目副本；不写真实游戏仓、不重启 5280）
// 覆盖：
//   ① /api/assets（limit=60/200/500）、/api/domain/*（items/monsters/sets/maps/npcs）、/api/validate、
//      /api/search、/api/media、/api/publish/diff、/api/import/preflight 的 p50/p95、响应体积、卡片裁剪率与分页边界
//   ② 临时数据库副本 EXPLAIN QUERY PLAN：慢查询/缺失复合索引/精确 CREATE INDEX 建议（副本上实测前后计划与耗时）
//   ③ 6519 规模 CardGrid.vue 渲染预算（分页/虚拟滚动阈值，静态源码审计，不改业务源码）
//   ④ 5280 只读采样（补充证据；不可达或旧版端点缺失时记录跳过，不判失败）
// 预算与 waiver：p95 超预算的端点必须在本文件 WAIVERS 中登记 dev-board open Bug 编号；
//   Bug 修复后请移除对应 waiver（waiver 当前未超阈仅告警不失败）。
// 指标以 `PERF_METRICS_JSON:` 单行 JSON 打印，报告可据此复算。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PORT = Number(process.env.PERF_BUDGET_PORT || 5272);
const BASE = `http://127.0.0.1:${PORT}`;
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-perf-budget-'));
const PROJECT_PATH = path.join(DATA_DIR, 'proj');
const SAVE_DIR = path.join(DATA_DIR, 'saves');
const LIVE_BASE = process.env.PERF_LIVE_BASE || 'http://127.0.0.1:5280';
const LIVE_PROJECT = process.env.PERF_LIVE_PROJECT || 'proj_1111fe95-dcb4-4e88-ad3d-b9ce6f06cf21';

// 超阈 waiver 清单：scope 对应 BENCH_DEFS[*].family，bug 为 dev-board Bug 标题编号（open）。
// 首次基线测量后按实际超阈项填写；未登记 waiver 的端点超阈 → 用例失败。
// 详细证据见 reports/性能基线与优化方案-2026-12-30.md；Bug 修复后移除对应条目。
const WAIVERS = [
  // AB-055（domain/*）与 AB-061（assets:item:60）已由 AB-PLAN-73（BE）修复并移除 waiver；
  // 若高负载下再次超预算将按新问题处理（不静默豁免）。
  { scope: 'validate', bug: 'AB-056', note: '/api/validate p50≈1.12s/p95≈1.18s 超 500ms 预算；全量校验 6519 资产 + compileSchema 无缓存' },
  { scope: 'publish', bug: 'AB-057', note: '/api/publish/diff p50≈1.20s/p95≈1.35s 超 1000ms 预算；无变更仍全量解析，响应≈684KB' },
  { scope: 'search', bug: 'AB-058', note: 'LIKE 全表扫描（含 data 列）贴近/超 250ms 预算；规模增长必超阈（风险登记）' },
];

// 精确索引建议（SQLite DDL；基线临时副本上实测计划切换见 EXPLAIN 段）
const INDEX_DDL = [
  'CREATE INDEX IF NOT EXISTS idx_asset_order ON asset(project_id, category, name, biz_key)',
  'CREATE INDEX IF NOT EXISTS idx_asset_pending ON asset(project_id, status, updated_at)',
  "CREATE INDEX IF NOT EXISTS idx_asset_itemtype ON asset(project_id, category, json_extract(data, '$.item_type'))",
  'CREATE INDEX IF NOT EXISTS idx_media_proj_kind_path ON media(project_id, kind, path)',
  'CREATE INDEX IF NOT EXISTS idx_relation_proj_to ON asset_relation(project_id, to_id)',
];

// 6519 规模渲染预算阈值（CardGrid.vue 现状：每页 60、无虚拟滚动、分页器无 page-sizes）
const RENDER_THRESHOLDS = {
  safePageSize: 60,           // ≤60：现状安全（DOM ≤ 3000 节点/页，el-pagination 直跳）
  reviewBand: [61, 120],      // 61–120：需加 page-size 选择器并实测交互延迟，不新增视图默认值
  virtualScrollAbove: 120,    // >120 卡片/页 或 单次未分页列表 >300 项：必须引入虚拟滚动/窗口化
  maxDomNodesPerPage: 3000,
};

// 端点预算：p95 毫秒 + 响应体积（字节，记录/部分断言）
const BENCH_DEFS = [
  { key: 'assets:60', family: 'assets', path: (q) => `/api/assets${q}&limit=60&page=1`, warmup: 3, samples: 15, budgetP95Ms: 150, budgetBytes: 64 * 1024, expect: (d) => d.limit === 60 && d.items.length === 60 && d.has_more === true },
  { key: 'assets:200', family: 'assets', path: (q) => `/api/assets${q}&limit=200&page=1`, warmup: 3, samples: 15, budgetP95Ms: 250, budgetBytes: 160 * 1024, expect: (d) => d.limit === 200 && d.items.length === 200 },
  { key: 'assets:500', family: 'assets', path: (q) => `/api/assets${q}&limit=500&page=1`, warmup: 3, samples: 15, budgetP95Ms: 500, budgetBytes: 320 * 1024, expect: (d) => d.limit === 500 && d.items.length === 500 },
  { key: 'assets:item:60', family: 'assets', path: (q) => `/api/assets${q}&category=original_item&limit=60&page=1`, warmup: 3, samples: 15, budgetP95Ms: 200, budgetBytes: 64 * 1024, expect: (d) => d.limit === 60 },
  { key: 'domain/items', family: 'domain', path: (q) => `/api/domain/items${q}&limit=60&page=1`, warmup: 2, samples: 7, budgetP95Ms: 250, expect: (d) => d.limit === 60 && d.items.length === 60 },
  { key: 'domain/monsters', family: 'domain', path: (q) => `/api/domain/monsters${q}&limit=60&page=1`, warmup: 2, samples: 9, budgetP95Ms: 300, expect: (d) => d.limit === 60 && d.items.length === 60 },
  { key: 'domain/sets', family: 'domain', path: (q) => `/api/domain/sets${q}&limit=60&page=1`, warmup: 2, samples: 9, budgetP95Ms: 300, expect: (d) => d.limit === 60 && d.items.length === 60 },
  { key: 'domain/maps', family: 'domain', path: (q) => `/api/domain/maps${q}&limit=60&page=1`, warmup: 2, samples: 7, budgetP95Ms: 250, expect: (d) => d.limit === 60 && d.items.length === 60 },
  { key: 'domain/npcs', family: 'domain', path: (q) => `/api/domain/npcs${q}&limit=60&page=1`, warmup: 2, samples: 9, budgetP95Ms: 250, expect: (d) => d.limit === 60 },
  { key: 'validate', family: 'validate', path: (q) => `/api/validate${q}&limit=50&page=1`, warmup: 1, samples: 5, budgetP95Ms: 500, expect: (d) => d.limit === 50 && Array.isArray(d.issues) },
  { key: 'search', family: 'search', path: (q) => `/api/search${q}&q=${encodeURIComponent('木剑')}&limit=30`, warmup: 2, samples: 9, budgetP95Ms: 250, expect: (d) => d.q === '木剑' && Array.isArray(d.items) && d.total >= 1 },
  { key: 'media', family: 'media', path: (q) => `/api/media${q}&limit=50&page=1`, warmup: 2, samples: 11, budgetP95Ms: 250, expect: (d) => d.limit === 50 && Array.isArray(d.items) },
  { key: 'publish/diff', family: 'publish', path: (q) => `/api/publish/diff${q}`, warmup: 1, samples: 5, budgetP95Ms: 1000, budgetBytes: 1024 * 1024, expect: (d) => Array.isArray(d.files) && Array.isArray(d.blocked) },
  { key: 'import/preflight', family: 'import', path: (q) => `/api/import/preflight${q}`, warmup: 1, samples: 3, budgetP95Ms: 1500, expect: (d) => Array.isArray(d.conflicts) && d.ownership !== undefined },
];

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

let pass = 0;
let fail = 0;
const failedNames = [];
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; failedNames.push(name); console.log(`  ✗ ${name} ${extra}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const r1 = (n) => Math.round(n * 10) / 10;
const r2 = (n) => Math.round(n * 100) / 100;

// nearest-rank 百分位（排序后的样本数组）
function pct(sorted, p) {
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1];
}

async function rawTimed(method, p, body) {
  const t0 = performance.now();
  const r = await fetch(BASE + p, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(180000),
  });
  const text = await r.text();
  const ms = performance.now() - t0;
  let json = null;
  try { json = JSON.parse(text); } catch { /* noop */ }
  return { status: r.status, ms: r1(ms), bytes: Buffer.byteLength(text), json };
}

const j = async (method, p, body) => {
  const r = await rawTimed(method, p, body);
  return { status: r.status, ...(r.json || { success: false, raw: '' }) };
};

async function bench(def, q) {
  const p = def.path(q);
  for (let i = 0; i < def.warmup; i++) await rawTimed('GET', p);
  const times = [];
  const sizes = [];
  let last = null;
  for (let i = 0; i < def.samples; i++) {
    const r = await rawTimed('GET', p);
    times.push(r.ms);
    sizes.push(r.bytes);
    last = r;
  }
  const sortedTimes = [...times].sort((a, b) => a - b);
  const sortedSizes = [...sizes].sort((a, b) => a - b);
  return {
    key: def.key,
    family: def.family,
    path: p,
    samples: def.samples,
    warmup: def.warmup,
    status: last.status,
    p50: r1(pct(sortedTimes, 50)),
    p95: r1(pct(sortedTimes, 95)),
    min: r1(sortedTimes[0]),
    max: r1(sortedTimes[sortedTimes.length - 1]),
    bytes: sortedSizes[Math.floor(sortedSizes.length / 2)],
    budgetP95Ms: def.budgetP95Ms,
    budgetBytes: def.budgetBytes || null,
    json: last.json,
  };
}

function trimByTemplate(src) {
  const start = src.indexOf('<template>');
  const end = src.indexOf('<script');
  const tpl = src.slice(start, end);
  return (tpl.match(/<[A-Za-z][A-Za-z0-9-]*(?=[\s>])/g) || []).length;
}

async function sampleLive(liveProject) {
  const out = { base: LIVE_BASE, reachable: false, note: '', probes: [] };
  try {
    const r = await fetch(`${LIVE_BASE}/api/projects`, { signal: AbortSignal.timeout(2500) });
    if (!r.ok) { out.note = `HTTP ${r.status}`; return out; }
    const b = await r.json();
    out.reachable = b && b.success === true;
  } catch (e) {
    out.note = String((e && e.message) || e).slice(0, 160);
    return out;
  }
  const qq = `?project=${encodeURIComponent(liveProject)}`;
  const probes = [
    ['assets:60', `/api/assets${qq}&limit=60&page=1`],
    ['domain/items', `/api/domain/items${qq}&limit=60`],
    ['domain/maps', `/api/domain/maps${qq}&limit=60`],
    ['validate', `/api/validate${qq}&limit=50`],
    ['search', `/api/search${qq}&q=${encodeURIComponent('木剑')}&limit=30`],
    ['media', `/api/media${qq}&limit=50`],
    ['publish/diff', `/api/publish/diff${qq}`],
    ['import/preflight', `/api/import/preflight${qq}`],
    ['publish/pending-count', `/api/publish/pending-count${qq}`],
  ];
  for (const [key, p] of probes) {
    try {
      const t0 = performance.now();
      const r = await fetch(LIVE_BASE + p, { signal: AbortSignal.timeout(30000) });
      const txt = await r.text();
      out.probes.push({ key, status: r.status, ms: r1(performance.now() - t0), bytes: Buffer.byteLength(txt) });
    } catch (e) {
      out.probes.push({ key, status: 0, error: String((e && e.message) || e).slice(0, 120) });
    }
  }
  return out;
}

async function main() {
  fs.mkdirSync(path.join(PROJECT_PATH, 'resources'), { recursive: true });
  fs.mkdirSync(SAVE_DIR, { recursive: true });
  copyTree(path.join(SOURCE_PROJECT, 'resources', 'data'), path.join(PROJECT_PATH, 'resources', 'data'));
  try {
    fs.symlinkSync(path.join(SOURCE_PROJECT, 'assets'), path.join(PROJECT_PATH, 'assets'), process.platform === 'win32' ? 'junction' : 'dir');
  } catch { /* noop：媒体索引可能为空，断言按实际 total */ }
  fs.mkdirSync(path.join(PROJECT_PATH, 'scripts', 'core'), { recursive: true });
  try {
    fs.copyFileSync(
      path.join(SOURCE_PROJECT, 'scripts', 'core', 'g_original_monster_table.gd'),
      path.join(PROJECT_PATH, 'scripts', 'core', 'g_original_monster_table.gd'),
    );
  } catch { /* noop */ }

  const srv = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(ROOT, 'server'),
    env: {
      ...process.env,
      PORT: String(PORT),
      ASSETBOARD_DATA_DIR: DATA_DIR,
      ASSETBOARD_SAVE_DIR: SAVE_DIR,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let srvLog = '';
  srv.stdout.on('data', (d) => { srvLog += d; });
  srv.stderr.on('data', (d) => { srvLog += d; });

  const metrics = { generated_at: new Date().toISOString(), node: process.version, port: PORT, source_project: SOURCE_PROJECT };

  try {
    let health = null;
    for (let i = 0; i < 40; i++) {
      try { health = await j('GET', '/api/health'); break; } catch { await sleep(250); }
    }
    ok('服务已启动（5272）', !!health && health.success === true, srvLog.slice(0, 240));
    if (!health) throw new Error('服务未启动：' + srvLog);

    const reg = await j('POST', '/api/projects', { name: '性能基线测试项目', path: PROJECT_PATH });
    ok('临时项目登记成功', reg.success === true && !!reg.data.id, JSON.stringify(reg).slice(0, 200));
    const pid = reg.data.id;
    const q = `?project=${encodeURIComponent(pid)}`;

    // ─────────────── 0. 导入前 preflight + 全量导入（规模耗时） ───────────────
    console.log('\n[P0] 导入 preflight 与全量导入规模耗时');
    const pre = await bench(BENCH_DEFS.find((x) => x.key === 'import/preflight'), q);
    ok('import/preflight 返回结构合法且 200', pre.status === 200 && pre.json && pre.json.success === true && Array.isArray(pre.json.data.conflicts) && pre.json.data.ownership !== undefined, JSON.stringify(pre.json).slice(0, 240));
    metrics.import_preflight = { p50: pre.p50, p95: pre.p95, min: pre.min, max: pre.max, bytes: pre.bytes, samples: pre.samples };

    const imp = await rawTimed('POST', `/api/projects/${pid}/import`, {});
    ok('全量导入成功', imp.status === 200 && imp.json && imp.json.success === true, JSON.stringify(imp.json).slice(0, 240));
    metrics.import_full = { ms: imp.ms, status: imp.status, stats: imp.json && imp.json.data ? { assets: imp.json.data.assets, media: imp.json.data.media } : null };
    ok('全量导入耗时在一次性预算内（≤60s）', imp.ms <= 60000, `${imp.ms}ms`);

    const totalResp = await j('GET', `/api/assets${q}&limit=1`);
    const assetTotal = totalResp.data && totalResp.data.total;
    ok('资产规模达到 6519 基线量级（≥6000）', typeof assetTotal === 'number' && assetTotal >= 6000, `total=${assetTotal}`);
    metrics.asset_total = assetTotal;

    // 临时项目库只读打开：用于卡片裁剪率与 EXPLAIN 副本
    const projectDbPath = path.join(PROJECT_PATH, '.asset-board', 'asset-board.db');
    const rdb = new DatabaseSync(projectDbPath, { readOnly: true });
    const dataBytesById = new Map();
    for (const row of rdb.prepare('SELECT id, LENGTH(CAST(data AS BLOB)) AS n FROM asset WHERE project_id = ?').all(pid)) dataBytesById.set(row.id, Number(row.n));
    const rawDataByCategory = new Map();
    for (const row of rdb.prepare('SELECT category, SUM(LENGTH(CAST(data AS BLOB))) AS n, COUNT(*) AS c FROM asset WHERE project_id = ? GROUP BY category').all(pid)) {
      rawDataByCategory.set(row.category, { bytes: Number(row.n) || 0, count: row.c });
    }

    // ─────────────── 1. 端点基线 p50/p95 + 体积 + 卡片裁剪率 ───────────────
    console.log('\n[P1] 端点性能基线（p50/p95/体积/裁剪率）');
    const results = [];
    for (const def of BENCH_DEFS) {
      if (def.key === 'import/preflight') {
        results.push(pre);
        continue;
      }
      const r = await bench(def, q);
      results.push(r);
      const shapeOk = r.status === 200 && r.json && r.json.success === true && def.expect(r.json.data || {});
      ok(`${def.key} 响应结构合法/分页边界（p50=${r.p50}ms p95=${r.p95}ms ${(r.bytes / 1024).toFixed(1)}KB）`, shapeOk, JSON.stringify(r.json).slice(0, 220));
    }

    // 卡片裁剪率（口径见报告）：
    //  /api/assets：裁剪率 = 1 - 列表响应字节 / (列表响应字节 + 该页返回行的 data 原始 JSON 字节合计)
    //  /api/domain/*：裁剪率 = 1 - 卡片 items JSON 字节 / 对应资产的 data 原始 JSON 字节合计
    const trim = {};
    for (const key of ['assets:60', 'assets:200', 'assets:500', 'assets:item:60']) {
      const r = results.find((x) => x.key === key);
      const items = (r.json && r.json.data && r.json.data.items) || [];
      const rawBytes = items.reduce((a, it) => a + (dataBytesById.get(it.id) || 0), 0);
      const fullEstimate = r.bytes + rawBytes;
      trim[key] = {
        respBytes: r.bytes,
        rawDataBytes: rawBytes,
        fullEstimateBytes: fullEstimate,
        trimRate: fullEstimate > 0 ? r2(1 - r.bytes / fullEstimate) : null,
      };
      ok(`${key} 卡片裁剪率 ≥ 0.40（${trim[key].trimRate}）`, trim[key].trimRate !== null && trim[key].trimRate >= 0.4);
    }
    for (const key of ['domain/items', 'domain/monsters', 'domain/sets', 'domain/maps', 'domain/npcs']) {
      const r = results.find((x) => x.key === key);
      const items = (r.json && r.json.data && r.json.data.items) || [];
      let rawSum = 0;
      let cardSum = 0;
      for (const it of items) {
        const id = it.asset_id || it.linked_asset_id;
        const raw = id ? (dataBytesById.get(id) || 0) : 0;
        if (!raw) continue;
        rawSum += raw;
        cardSum += Buffer.byteLength(JSON.stringify(it));
      }
      const rate = rawSum > 0 ? r2(1 - cardSum / rawSum) : null;
      trim[key] = { items: items.length, rawDataBytes: rawSum, cardBytes: cardSum, trimRate: rate };
      // 道具/怪物/地图：卡片只保留展示字段（≥50%）；套装 46%（含成员摘要）；npc 演示数据本身体积小（16%，仅记录不断言）
      if (key === 'domain/sets') ok(`${key} 卡片裁剪率 ≥ 0.40（${rate}）`, rate !== null && rate >= 0.4, JSON.stringify(trim[key]));
      else if (key !== 'domain/npcs') ok(`${key} 卡片裁剪率 ≥ 0.50（${rate}）`, rate !== null && rate >= 0.5, JSON.stringify(trim[key]));
    }
    metrics.trim = trim;

    // 分页/上限边界（与安全分页 K 段同口径补充）
    console.log('\n[P1b] 分页与上限边界');
    const aClamp = await j('GET', `/api/assets${q}&limit=501&page=1`);
    ok('/api/assets limit=501 封顶 500', aClamp.status === 200 && aClamp.data.limit === 500 && aClamp.data.items.length === 500);
    const aZero = await j('GET', `/api/assets${q}&limit=0&page=1`);
    ok('/api/assets limit=0 夹紧为 1', aZero.status === 200 && aZero.data.limit === 1 && aZero.data.items.length === 1);
    const aDeep = await j('GET', `/api/assets${q}&limit=60&page=99999`);
    ok('/api/assets 越界页返回空 items 且 has_more=false', aDeep.status === 200 && aDeep.data.items.length === 0 && aDeep.data.has_more === false && aDeep.data.total === assetTotal);
    const dClamp = await j('GET', `/api/domain/items${q}&limit=999&page=1`);
    ok('/api/domain/items limit=999 封顶 200', dClamp.status === 200 && dClamp.data.limit === 200 && dClamp.data.items.length === 200);
    const vClamp = await j('GET', `/api/validate${q}&limit=999&page=1`);
    ok('/api/validate limit=999 封顶 500', vClamp.status === 200 && vClamp.data.limit === 500 && vClamp.data.issues.length === Math.min(500, vClamp.data.total));
    const mClamp = await j('GET', `/api/media${q}&limit=999&page=1`);
    ok('/api/media limit=999 封顶 500', mClamp.status === 200 && mClamp.data.limit === 500 && mClamp.data.items.length === Math.min(500, mClamp.data.total));
    const sClamp = await j('GET', `/api/search${q}&q=${encodeURIComponent('木剑')}&limit=999`);
    ok('/api/search limit=999 封顶 100（items ≤100）', sClamp.status === 200 && sClamp.data.items.length <= 100 && sClamp.data.total >= sClamp.data.items.length);
    const sShort = await j('GET', `/api/search${q}&q=${encodeURIComponent('剑')}`);
    ok('/api/search 单字 q 被拒 400', sShort.status === 400 && sShort.success === false);
    const sEmpty = await j('GET', `/api/search${q}`);
    ok('/api/search 缺 q 被拒 400', sEmpty.status === 400 && sEmpty.success === false);

    // ─────────────── 2. EXPLAIN QUERY PLAN（临时副本）+ 候选索引实测 ───────────────
    console.log('\n[P2] 临时数据库副本 EXPLAIN QUERY PLAN + 索引建议实测');
    const copyDir = path.join(DATA_DIR, 'explain-copy');
    fs.mkdirSync(copyDir, { recursive: true });
    for (const f of ['asset-board.db', 'asset-board.db-wal', 'asset-board.db-shm']) {
      const src = path.join(PROJECT_PATH, '.asset-board', f);
      if (fs.existsSync(src)) fs.copyFileSync(src, path.join(copyDir, f));
    }
    rdb.close();
    const edb = new DatabaseSync(path.join(copyDir, 'asset-board.db'));
    const copyCount = edb.prepare('SELECT COUNT(*) c FROM asset WHERE project_id = ?').get(pid).c;
    ok('EXPLAIN 副本与临时项目资产数一致（WAL 已恢复）', copyCount === assetTotal, `copy=${copyCount} api=${assetTotal}`);

    const EX = {
      assets_order_page: [
        'SELECT id, category, biz_key, name, subtype, status, source_path, source_hash, source_kind, updated_at, created_at, data FROM asset WHERE project_id = ? AND category = ? ORDER BY category, name, biz_key LIMIT 60 OFFSET 0',
        [pid, 'original_item'],
      ],
      assets_order_page_deep: [
        'SELECT id, category, biz_key, name, subtype, status, source_path, source_hash, source_kind, updated_at, created_at, data FROM asset WHERE project_id = ? AND category = ? ORDER BY category, name, biz_key LIMIT 60 OFFSET 300',
        [pid, 'original_item'],
      ],
      assets_filter_json: [
        "SELECT COUNT(*) c FROM asset WHERE project_id = ? AND json_extract(data, '$.item_type') = ?",
        [pid, 'weapon'],
      ],
      assets_pending: [
        "SELECT COUNT(*) c, MAX(updated_at) updated_at FROM asset WHERE project_id = ? AND status = 'draft'",
        [pid],
      ],
      search_global_like: [
        "SELECT id, category, biz_key, name, data FROM asset WHERE project_id = ? AND (name LIKE ? ESCAPE '\\' OR biz_key LIKE ? ESCAPE '\\' OR search_text LIKE ? ESCAPE '\\' OR data LIKE ? ESCAPE '\\')",
        [pid, '%木剑%', '%木剑%', '%木剑%', '%木剑%'],
      ],
      media_list: [
        'SELECT id, asset_id, kind, path, size, sha256, meta, created_at FROM media WHERE project_id = ? ORDER BY kind, path',
        [pid],
      ],
      relation_to_lookup: [
        'SELECT * FROM asset_relation WHERE project_id = ? AND to_id = ?',
        [pid, 'none'],
      ],
    };
    const planOf = (db, sql, params) => db.prepare('EXPLAIN QUERY PLAN ' + sql).all(...params).map((x) => x.detail).join(' | ');
    const timeOf = (db, sql, params, runs = 9) => {
      const st = db.prepare(sql);
      st.all(...params);
      const t = [];
      for (let i = 0; i < runs; i++) { const t0 = performance.now(); st.all(...params); t.push(r1(performance.now() - t0)); }
      t.sort((a, b) => a - b);
      return { p50: r1(pct(t, 50)), min: t[0] };
    };
    const explain = { existing_indexes: [], before: {}, after: {}, index_ddl: INDEX_DDL, ddl_ms: {}, deep_page_after: null };
    for (const row of edb.prepare("SELECT name, tbl_name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name IN ('asset', 'asset_relation', 'media') AND name NOT LIKE 'sqlite_autoindex%' ORDER BY tbl_name, name").all()) {
      explain.existing_indexes.push({ name: row.name, table: row.tbl_name, sql: row.sql });
    }
    for (const [k, [sql, params]] of Object.entries(EX)) explain.before[k] = { plan: planOf(edb, sql, params), ...timeOf(edb, sql, params) };
    // AB-PLAN-73（BE）已把 5 条索引落进 core/db.js 启动迁移：迁移后「before」计划应已走索引；
    // 仍保留「未迁移老库」缺陷检测分支（若在无索引副本上运行则断言缺陷存在，随后建索引验证切换）。
    const baseIdx = new Set(explain.existing_indexes.map((x) => x.name));
    const migrated = INDEX_DDL.every((ddl) => baseIdx.has(ddl.match(/idx_\w+/)[0]));
    explain.migrated = migrated;
    if (migrated) {
      ok('迁移已生效（AB-PLAN-73）：分类分页 before 已走 idx_asset_order、无 TEMP B-TREE', /idx_asset_order/.test(explain.before.assets_order_page.plan) && !explain.before.assets_order_page.plan.includes('TEMP B-TREE'), explain.before.assets_order_page.plan);
      ok('迁移已生效（AB-PLAN-73）：media 列表 before 已走 idx_media_proj_kind_path', /idx_media_proj_kind_path/.test(explain.before.media_list.plan) && !/(^|\| )SCAN media/.test(explain.before.media_list.plan), explain.before.media_list.plan);
      ok('迁移已生效（AB-PLAN-73）：asset_relation to_id 反查 before 已走 idx_relation_proj_to', /idx_relation_proj_to/.test(explain.before.relation_to_lookup.plan) && explain.before.relation_to_lookup.plan.includes('to_id=?'), explain.before.relation_to_lookup.plan);
      ok('迁移已生效（AB-PLAN-73）：json_extract 过滤 before 已走 COVERING 表达式索引', /COVERING INDEX idx_asset_itemtype/.test(explain.before.assets_filter_json.plan), explain.before.assets_filter_json.plan);
      ok('迁移已生效（AB-PLAN-73）：草稿计数 before 已走 COVERING idx_asset_pending', /COVERING INDEX idx_asset_pending/.test(explain.before.assets_pending.plan), explain.before.assets_pending.plan);
    } else {
      ok('计划缺陷：/api/assets 分类分页 ORDER BY 触发 TEMP B-TREE（缺 (project_id,category,name,biz_key) 复合索引）', explain.before.assets_order_page.plan.includes('TEMP B-TREE'), explain.before.assets_order_page.plan);
      ok('计划缺陷：/api/media 列表 SCAN media（media 无 project_id 索引）', /(^|\| )SCAN media/.test(explain.before.media_list.plan), explain.before.media_list.plan);
      ok('计划缺陷：asset_relation 按 to_id 反查只命中 project_id 前缀（缺 (project_id,to_id) 索引）', !explain.before.relation_to_lookup.plan.includes('to_id=?'), explain.before.relation_to_lookup.plan);
      ok('计划缺陷：json_extract 过滤无表达式索引（按 project_id 全量回表过滤）', !explain.before.assets_filter_json.plan.includes('COVERING') && explain.before.assets_filter_json.plan.includes('(project_id=?)'), explain.before.assets_filter_json.plan);
      ok('计划缺陷：草稿计数/最大 updated_at 未走覆盖索引（需回表）', !explain.before.assets_pending.plan.includes('COVERING'), explain.before.assets_pending.plan);
    }

    for (const ddl of INDEX_DDL) {
      const t0 = performance.now();
      edb.exec(ddl);
      explain.ddl_ms[ddl.match(/idx_\w+/)[0]] = r1(performance.now() - t0);
    }
    for (const [k, [sql, params]] of Object.entries(EX)) explain.after[k] = { plan: planOf(edb, sql, params), ...timeOf(edb, sql, params) };
    ok('索引建议 idx_asset_order 生效：分类分页免 TEMP B-TREE', !explain.after.assets_order_page.plan.includes('TEMP B-TREE') && explain.after.assets_order_page.plan.includes('idx_asset_order'), explain.after.assets_order_page.plan);
    ok('索引建议 idx_asset_order 生效：深翻页 OFFSET 300 同样走索引有序扫描', !explain.after.assets_order_page_deep.plan.includes('TEMP B-TREE') && explain.after.assets_order_page_deep.plan.includes('idx_asset_order'), explain.after.assets_order_page_deep.plan);
    ok('索引建议 idx_asset_pending 生效：草稿计数覆盖索引 + status=?', explain.after.assets_pending.plan.includes('COVERING INDEX idx_asset_pending') && explain.after.assets_pending.plan.includes('status=?'), explain.after.assets_pending.plan);
    ok('索引建议 idx_asset_itemtype 生效：json_extract 等值过滤走覆盖表达式索引', explain.after.assets_filter_json.plan.includes('COVERING INDEX idx_asset_itemtype'), explain.after.assets_filter_json.plan);
    ok('索引建议 idx_media_proj_kind_path 生效：media 列表免 SCAN/TEMP B-TREE', explain.after.media_list.plan.includes('idx_media_proj_kind_path') && !explain.after.media_list.plan.includes('TEMP B-TREE') && !/(^|\| )SCAN media/.test(explain.after.media_list.plan), explain.after.media_list.plan);
    ok('索引建议 idx_relation_proj_to 生效：to_id 反查走复合索引', explain.after.relation_to_lookup.plan.includes('idx_relation_proj_to') && explain.after.relation_to_lookup.plan.includes('to_id=?'), explain.after.relation_to_lookup.plan);
    ok('search_global_like 保持全表扫描（LIKE 前缀通配无法用 B-Tree，需全文/倒排方案）', /SEARCH asset USING/.test(explain.after.search_global_like.plan) && !explain.after.search_global_like.plan.includes('COVERING'), explain.after.search_global_like.plan);
    metrics.explain = explain;
    edb.close();

    // ─────────────── 3. 6519 规模 CardGrid 渲染预算（静态审计） ───────────────
    console.log('\n[P3] 6519 规模 CardGrid 渲染预算与分页/虚拟滚动阈值');
    const webSrc = path.join(ROOT, 'web', 'src');
    const cardGridSrc = fs.readFileSync(path.join(webSrc, 'components', 'CardGrid.vue'), 'utf8');
    const assetCardSrc = fs.readFileSync(path.join(webSrc, 'components', 'AssetCard.vue'), 'utf8');
    const previewSrc = fs.readFileSync(path.join(webSrc, 'components', 'PreviewImage.vue'), 'utf8');
    const defaultPageSize = Number((cardGridSrc.match(/pageSize:\s*\{\s*type:\s*Number,\s*default:\s*(\d+)/) || [])[1] || 0);
    ok('CardGrid.vue 默认 pageSize=60', defaultPageSize === 60, `actual=${defaultPageSize}`);
    ok('CardGrid.vue 直接 v-for 渲染当前页 items（无窗口化/虚拟滚动）', /v-for="it in items"/.test(cardGridSrc) && !/virtual/i.test(cardGridSrc));
    ok('CardGrid.vue 分页器无 page-sizes 选择器（layout=total, prev, pager, next, jumper）', /layout="total, prev, pager, next, jumper"/.test(cardGridSrc) && !/page-sizes/.test(cardGridSrc));
    ok('AssetCard.vue 启用 content-visibility:auto 跳过屏外卡片渲染', /content-visibility:\s*auto/.test(assetCardSrc));
    ok('PreviewImage.vue 图片 loading="lazy" 懒加载', /loading="lazy"/.test(previewSrc));

    const cardTags = trimByTemplate(assetCardSrc);
    const previewTags = trimByTemplate(previewSrc);
    // 动态放大：stats 最多 4 条（模板已计 1 条 → 再 +3×3 节点）；badges 最多 2（再 +1）；selectable 时 el-checkbox 内部 +2 节点
    const estNodesPerCard = cardTags + Math.max(0, previewTags - 1) + 9 + 1 + 2;
    const estNodesPerPage = estNodesPerCard * defaultPageSize;
    ok(`单页 DOM 估算 ≤ ${RENDER_THRESHOLDS.maxDomNodesPerPage} 节点（${estNodesPerCard} 节点/卡 × ${defaultPageSize} = ${estNodesPerPage}）`, estNodesPerPage <= RENDER_THRESHOLDS.maxDomNodesPerPage, `cardTags=${cardTags} previewTags=${previewTags}`);

    // 各卡片视图分页尺寸审计（应 ≤ 安全阈值 60）
    const viewSpecs = [
      ['ItemList.vue', /const PAGE_SIZE\s*=\s*(\d+)/],
      ['MonsterList.vue', /const PAGE_SIZE\s*=\s*(\d+)/],
      ['MapList.vue', /const PAGE_SIZE\s*=\s*(\d+)/],
      ['CatalogList.vue', /const limit\s*=\s*ref\((\d+)\)/],
      ['NpcBoard.vue', /const limit\s*=\s*(\d+)/],
      ['OriginalNpcBoard.vue', /const limit\s*=\s*(\d+)/],
      ['OriginalMapBoard.vue', /const limit\s*=\s*(\d+)/],
      ['QuestBoard.vue', /const limit\s*=\s*(\d+)/],
      ['Media.vue', /const limit\s*=\s*ref\((\d+)\)/],
    ];
    const viewPageSizes = {};
    for (const [file, re] of viewSpecs) {
      const src = fs.readFileSync(path.join(webSrc, 'views', file), 'utf8');
      const m = src.match(re);
      viewPageSizes[file] = m ? Number(m[1]) : null;
    }
    const setLib = fs.readFileSync(path.join(webSrc, 'lib', 'setStats.js'), 'utf8');
    viewPageSizes['SetList.vue(lib/setStats.PAGE_SIZE)'] = Number((setLib.match(/export const PAGE_SIZE\s*=\s*(\d+)/) || [])[1] || 0);
    // CatalogList 用 el-pagination 自身列表页 50；其余卡片网格均 ≤ 60
    const maxViewPageSize = Math.max(...Object.values(viewPageSizes).filter((x) => typeof x === 'number'));
    ok(`全部卡片视图分页尺寸 ≤ ${RENDER_THRESHOLDS.safePageSize}（实测最大 ${maxViewPageSize}）`, maxViewPageSize <= RENDER_THRESHOLDS.safePageSize, JSON.stringify(viewPageSizes));
    ok('6519 总量下 60/页 页数 ≈ 109（分页可覆盖全量，无需单页全量渲染）', Math.ceil(assetTotal / defaultPageSize) === Math.ceil(6519 / 60), `pages=${Math.ceil(assetTotal / defaultPageSize)}`);

    metrics.render = {
      total_assets: assetTotal,
      default_page_size: defaultPageSize,
      pages_at_default: Math.ceil(assetTotal / defaultPageSize),
      card_template_tags: cardTags,
      preview_template_tags: previewTags,
      est_nodes_per_card: estNodesPerCard,
      est_nodes_per_page: estNodesPerPage,
      view_page_sizes: viewPageSizes,
      max_view_page_size: maxViewPageSize,
      has_virtual_scroll: false,
      has_page_size_selector: false,
      lazy_image: true,
      content_visibility_auto: true,
      thresholds: RENDER_THRESHOLDS,
    };

    // ─────────────── 4. 5280 只读采样（补充；不可达/旧版端点缺失不失败） ───────────────
    console.log('\n[P4] 5280 只读采样（补充证据）');
    const live = await sampleLive(LIVE_PROJECT);
    metrics.live_5280 = live;
    if (live.reachable) {
      const okProbes = live.probes.filter((x) => x.status === 200).length;
      ok(`5280 只读采样完成（200 端点 ${okProbes}/${live.probes.length}，旧版缺失端点仅记录）`, okProbes >= 5, JSON.stringify(live.probes).slice(0, 240));
    } else {
      console.log(`  - 5280 不可达，跳过只读采样：${live.note}`);
    }

    // ─────────────── 5. 预算判定 + waiver 校核 ───────────────
    console.log('\n[P5] 预算判定与 waiver');
    metrics.benchmarks = results.map(({ json, ...rest }) => rest);
    const overBudget = [];
    const waiverWarnings = [];
    for (const r of results) {
      const overMs = r.p95 > r.budgetP95Ms;
      const overBytes = r.budgetBytes !== null && r.bytes > r.budgetBytes;
      r.over_ms = overMs;
      r.over_bytes = overBytes;
      if (overMs || overBytes) {
        overBudget.push({ key: r.key, family: r.family, metric: overMs ? 'p95_ms' : 'bytes', actual: overMs ? r.p95 : r.bytes, budget: overMs ? r.budgetP95Ms : r.budgetBytes });
        const w = WAIVERS.find((x) => (x.keys ? x.keys.includes(r.key) : x.scope === r.family));
        ok(`超预算项 ${r.key} 已登记 open Bug（${r.key}: p95=${r.p95}ms/预算${r.budgetP95Ms}ms，${(r.bytes / 1024).toFixed(1)}KB${r.budgetBytes ? `/预算${(r.budgetBytes / 1024).toFixed(0)}KB` : ''}）`, !!w && /^AB-\d+/.test(String(w && w.bug)), '未在 WAIVERS 中登记');
      } else {
        const w = WAIVERS.find((x) => (x.keys ? x.keys.includes(r.key) : x.scope === r.family));
        if (w) waiverWarnings.push({ key: r.key, bug: w.bug, note: '当前未超预算，可评估移除 waiver' });
      }
    }
    if (waiverWarnings.length) console.log('  ! waiver 告警：' + JSON.stringify(waiverWarnings));
    metrics.over_budget = overBudget;
    metrics.waivers = WAIVERS;
    metrics.waiver_warnings = waiverWarnings;
    console.log('\n预算汇总：');
    for (const r of results) {
      console.log(`  ${r.key.padEnd(18)} p50=${String(r.p50).padStart(7)}ms p95=${String(r.p95).padStart(7)}ms 预算=${String(r.budgetP95Ms).padStart(4)}ms 体积=${(r.bytes / 1024).toFixed(1)}KB  ${r.p95 > r.budgetP95Ms ? 'OVER' : 'ok'}`);
    }

    console.log('\nPERF_METRICS_JSON:' + JSON.stringify(metrics));
    console.log(`\n通过 ${pass} / 失败 ${fail}`);
    if (fail > 0) {
      console.log('失败项：\n - ' + failedNames.join('\n - '));
      process.exitCode = 1;
    }
  } finally {
    srv.kill('SIGTERM');
    await sleep(300);
    // 说明：DATA_DIR 位于 os.tmpdir()，内含指向真实 assets 的目录联接，测试不做自动删除，
    // 避免递归清理跟随联接误触真实素材目录（由系统临时目录策略回收）。
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
