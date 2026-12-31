// tests/search_index.test.mjs — 会话 BK（AB-PLAN-79 / A185）：/api/search 紧凑 search_blob 索引
// 端口：5237。临时项目 = 真实项目库副本 + resources/data 副本 + assets 目录联接；不写真实游戏仓与真实库。
// 覆盖：
//   SI-1：search_blob 幂等迁移（老库副本补列/回填/触发器/覆盖索引，重复执行无变化）、体积显著小于 data
//   SI-2：维护路径（导入新增/更新、保存草稿、发布、回滚、重索引）后检索即时生效/失效
//   SI-3：对 2/3/4 字查询与旧实现（data LIKE 全表）逐条对拍命中集合与顺序（含 kind/limit/ESCAPE/rank）
//   SI-4：HTTP /api/search p95 ≤250ms（顺序 + 并发）、q<2 400、七类 kind 白名单
// 用法：node tests/search_index.test.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const SERVER_DIR = path.join(ROOT, 'server');
const PORT = Number(process.env.SEARCH_INDEX_PORT || 5237);
const BASE = `http://127.0.0.1:${PORT}`;
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-bk79-'));
const PROJECT_PATH = path.join(DATA_DIR, 'proj');
const SAVE_DIR = path.join(DATA_DIR, 'saves');
const KINDS = ['item', 'monster', 'set', 'map', 'quest', 'npc', 'asset'];

let pass = 0;
let fail = 0;
const failed = [];
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; failed.push(name); console.log(`  ✗ ${name} ${extra}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const r1 = (n) => Math.round(n * 10) / 10;
function pct(sorted, p) {
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1];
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

function escapeLike(s) {
  return String(s).replace(/[\\%_]/g, (m) => '\\' + m);
}

function kindOf(category) {
  switch (category) {
    case 'original_item':
    case 'item': return 'item';
    case 'original_monster':
    case 'monster': return 'monster';
    case 'equip_set': return 'set';
    case 'map':
    case 'original_map':
    case 'original_map_link':
    case 'original_safe_zone': return 'map';
    case 'quest': return 'quest';
    case 'npc':
    case 'original_npc':
    case 'original_dialog_page': return 'npc';
    default: return 'asset';
  }
}

function uidOf(category, row) {
  switch (category) {
    case 'original_item': return `ri:${row.biz_key}`;
    case 'item': return `di:${row.biz_key}`;
    case 'original_monster': return `rm:${row.biz_key}`;
    case 'monster': return `dm:${row.biz_key}`;
    case 'equip_set': return `set:${row.biz_key}`;
    case 'map': return `map:${row.biz_key}`;
    case 'original_map': return `omap:${row.biz_key}`;
    case 'original_dialog_page': return `opage:${row.biz_key}`;
    case 'original_map_link': return `omlink:${row.biz_key}`;
    case 'original_safe_zone': return `osafe:${row.biz_key}`;
    case 'original_drop': return `rdrop:${row.biz_key}`;
    case 'quest': return `quest:${row.biz_key}`;
    case 'npc': return `npc:${row.biz_key}`;
    case 'original_npc': return `onpc:${row.biz_key}`;
    default: return `asset:${row.id}`;
  }
}

function sourceOf(category) {
  if (category === 'item' || category === 'monster' || category === 'npc') return 'demo';
  return 'runtime';
}

// 旧实现基准：与改造前 routes/search.js 同 SQL（data LIKE 全表）与同排序口径
// TD-02 收敛后：kind/uid/title 口径同步为合并后的契约（R 层 3 类映射 + title_text/title 回退），
// 基准仍保留 data LIKE 全表扫描，用于对拍 search_blob 改道的命中集合与顺序。
function oldSearch(db, pid, opts = {}) {
  const rawQ = String(opts.q || '').trim();
  if (rawQ.length < 2) return { error: 400 };
  const q = rawQ.slice(0, 100);
  let limit = Number(opts.limit === undefined ? 30 : opts.limit);
  if (!Number.isFinite(limit) || limit <= 0) limit = 30;
  limit = Math.min(Math.floor(limit), 100);
  const kind = opts.kind ? String(opts.kind) : '';
  if (kind && !KINDS.includes(kind)) return { error: 400 };
  const pat = `%${escapeLike(q)}%`;
  const where = `project_id = ? AND (name LIKE ? ESCAPE '\\' OR biz_key LIKE ? ESCAPE '\\' OR search_text LIKE ? ESCAPE '\\' OR data LIKE ? ESCAPE '\\')`;
  const all = db.prepare(`SELECT id, category, biz_key, name, data FROM asset WHERE ${where}`).all(pid, pat, pat, pat, pat);
  const filtered = kind ? all.filter((row) => kindOf(row.category) === kind) : all;
  const needle = q.toLowerCase();
  const rank = (row) => {
    const nm = String(row.name || '').toLowerCase();
    if (nm.includes(needle)) return 0;
    if (String(row.biz_key || '').toLowerCase().includes(needle)) return 1;
    return 2;
  };
  filtered.sort((a, b) => rank(a) - rank(b) || String(a.category).localeCompare(String(b.category)) || String(a.biz_key).localeCompare(String(b.biz_key)));
  const slice = filtered.slice(0, limit);
  const items = slice.map((row) => {
    let data = {};
    try { data = JSON.parse(row.data || '{}'); } catch { /* noop */ }
    const title = data.display_name || data.title_text || data.title_key || data.name || data.title || row.name || row.biz_key;
    return {
      uid: uidOf(row.category, row),
      kind: kindOf(row.category),
      title,
      subtitle: `#${row.biz_key} · ${row.category}`,
      source: sourceOf(row.category),
      asset_id: row.id,
      category: row.category,
    };
  });
  return { items, total: filtered.length, q };
}

function startServer() {
  const srv = spawn(process.execPath, ['src/index.js'], {
    cwd: SERVER_DIR,
    env: {
      ...process.env,
      PORT: String(PORT),
      ASSETBOARD_DATA_DIR: DATA_DIR,
      ASSETBOARD_SAVE_DIR: SAVE_DIR,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const ref = { log: '' };
  srv.stdout.on('data', (d) => { ref.log += d; });
  srv.stderr.on('data', (d) => { ref.log += d; });
  return { srv, ref };
}

async function waitHealth(srv, logRef) {
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(2000) });
      if (r.ok) return true;
    } catch { /* retry */ }
    if (srv.exitCode !== null) break;
    await sleep(250);
  }
  return false;
}

async function main() {
  console.log('[SI-0] 临时项目夹具（真实库副本 + resources/data 副本 + assets 只读联接）');
  fs.mkdirSync(path.join(PROJECT_PATH, '.asset-board'), { recursive: true });
  fs.mkdirSync(SAVE_DIR, { recursive: true });
  const srcBoardDir = path.join(SOURCE_PROJECT, '.asset-board');
  for (const f of ['asset-board.db', 'asset-board.db-wal', 'asset-board.db-shm']) {
    const s = path.join(srcBoardDir, f);
    if (fs.existsSync(s)) fs.copyFileSync(s, path.join(PROJECT_PATH, '.asset-board', f));
  }
  copyTree(path.join(SOURCE_PROJECT, 'resources', 'data'), path.join(PROJECT_PATH, 'resources', 'data'));
  const srcGd = path.join(SOURCE_PROJECT, 'scripts', 'core', 'g_original_monster_table.gd');
  if (fs.existsSync(srcGd)) {
    fs.mkdirSync(path.join(PROJECT_PATH, 'scripts', 'core'), { recursive: true });
    fs.copyFileSync(srcGd, path.join(PROJECT_PATH, 'scripts', 'core', 'g_original_monster_table.gd'));
  }
  try {
    fs.symlinkSync(path.join(SOURCE_PROJECT, 'assets'), path.join(PROJECT_PATH, 'assets'), process.platform === 'win32' ? 'junction' : 'dir');
  } catch { /* noop */ }
  const dbPath = path.join(PROJECT_PATH, '.asset-board', 'asset-board.db');
  ok('临时项目库副本与资源副本已就绪', fs.existsSync(dbPath) && fs.existsSync(path.join(PROJECT_PATH, 'resources', 'data', 'original', 'items.json')));

  // 预探测主项目 id 与规模
  const probe = new DatabaseSync(dbPath, { readOnly: true });
  const pidRow = probe.prepare('SELECT project_id, COUNT(*) c FROM asset GROUP BY project_id ORDER BY c DESC LIMIT 1').get();
  const pid = pidRow.project_id;
  const assetTotal = probe.prepare('SELECT COUNT(*) c FROM asset').get().c;
  const projectAssets = pidRow.c;
  ok('副本达到 6519 基线的项目资产规模（≥6000）', projectAssets >= 6000, `project=${projectAssets} total=${assetTotal} pid=${pid}`);
  probe.close();

  // ─────────────── SI-1a：老库副本独立迁移/幂等（直接调用 core/searchIndex.js）───────────────
  console.log('\n[SI-1] search_blob 幂等迁移与体积');
  const migDir = path.join(DATA_DIR, 'mig');
  fs.mkdirSync(migDir, { recursive: true });
  const migDbPath = path.join(migDir, 'asset-board.db');
  fs.copyFileSync(dbPath, migDbPath);
  const migMod = await import(pathToFileURL(path.join(SERVER_DIR, 'src', 'core', 'searchIndex.js')).href);
  const migDb = new DatabaseSync(migDbPath);
  migDb.exec('PRAGMA journal_mode = WAL;');
  const migCols0 = migDb.prepare('PRAGMA table_info(asset)').all().map((c) => c.name);
  // SQLite 不允许 DROP COLUMN 时仍有索引/触发器引用该列：先摘触发器与索引，再删列（口径不变）
  migDb.exec('DROP TRIGGER IF EXISTS trg_asset_search_blob_ai; DROP TRIGGER IF EXISTS trg_asset_search_blob_au; DROP INDEX IF EXISTS idx_asset_search_blob;');
  if (migCols0.includes('search_blob')) migDb.exec('ALTER TABLE asset DROP COLUMN search_blob');
  const colsBefore = migDb.prepare('PRAGMA table_info(asset)').all().map((c) => c.name);
  ok('迁移前老库无 search_blob 列/触发器/索引', !colsBefore.includes('search_blob')
    && migDb.prepare("SELECT COUNT(*) c FROM sqlite_master WHERE type='trigger' AND name LIKE 'trg_asset_search_blob%'").get().c === 0
    && migDb.prepare("SELECT COUNT(*) c FROM sqlite_master WHERE type='index' AND name='idx_asset_search_blob'").get().c === 0);
  const mis1 = migMod.ensureSearchBlob(migDb);
  const colsAfter = migDb.prepare('PRAGMA table_info(asset)').all().map((c) => c.name);
  const triggersAfter = migDb.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND name LIKE 'trg_asset_search_blob%' ORDER BY name").all().map((x) => x.name);
  const idxAfter = migDb.prepare("SELECT name, sql FROM sqlite_master WHERE type='index' AND name='idx_asset_search_blob'").get();
  const size1 = migDb.prepare('SELECT COUNT(*) c, COALESCE(SUM(LENGTH(search_blob)),0) b, COALESCE(SUM(CASE WHEN search_blob <> \'\' THEN 1 ELSE 0 END),0) nb FROM asset').get();
  const dataSize = migDb.prepare('SELECT COALESCE(SUM(LENGTH(data)),0) b FROM asset').get().b;
  const ratio = dataSize ? size1.b / dataSize : 1;
  ok('老库补列回填成功（列/双触发器/覆盖索引齐全）', mis1.addedColumn === true && mis1.backfilled === assetTotal
    && colsAfter.includes('search_blob') && triggersAfter.length === 2 && !!idxAfter && /asset\(project_id,\s*search_blob\)/i.test(String(idxAfter.sql)),
    JSON.stringify({ mis1, cols: colsAfter.length, triggersAfter, idx: idxAfter && idxAfter.sql }));
  ok('search_blob 全量回填非空（除空行外）', size1.nb === size1.c || size1.nb >= size1.c - 1, JSON.stringify(size1));
  ok(`search_blob 体积显著小于 data（ratio=${(ratio * 100).toFixed(1)}%，blob=${size1.b} data=${dataSize}）`, ratio > 0 && ratio <= 0.25, `ratio=${ratio}`);
  const mis2 = migMod.ensureSearchBlob(migDb);
  const size2 = migDb.prepare('SELECT COALESCE(SUM(LENGTH(search_blob)),0) b FROM asset').get().b;
  ok('迁移重复执行幂等（第二遍不补列/不回填、体积不变）', mis2.addedColumn === false && mis2.backfilled === 0 && size2 === size1.b,
    JSON.stringify({ mis2, size2, size1: size1.b }));
  const rb0 = migMod.rebuildSearchBlobs(migDb);
  ok('重索引与触发器口径一致（首次重索引 updated=0）', rb0.total === assetTotal && rb0.updated === 0 && rb0.unchanged === assetTotal, JSON.stringify(rb0));
  ok(`重索引统计 ratio 与迁移一致（${(rb0.ratio * 100).toFixed(2)}%）`, rb0.ratio > 0 && rb0.ratio <= 0.25 && rb0.data_chars > rb0.blob_chars, JSON.stringify(rb0));
  migDb.close();

  // 临时注册库：沿用副本主项目 id（与 perf_index_domain 同法）
  const reg = new DatabaseSync(path.join(DATA_DIR, 'registry.db'));
  reg.exec(`CREATE TABLE IF NOT EXISTS project (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL, created_at TEXT NOT NULL, client_request_id TEXT
  );
  CREATE TABLE IF NOT EXISTS nav_config (key TEXT PRIMARY KEY, value TEXT NOT NULL);`);
  reg.prepare('INSERT OR REPLACE INTO project (id, name, path, created_at) VALUES (?,?,?,?)').run(pid, 'BK-79 搜索索引临时项目', PROJECT_PATH, new Date().toISOString());
  reg.close();

  const { srv, ref } = startServer();
  let roDb = null;
  try {
    ok('临时服务 5237 已启动', await waitHealth(srv, ref), ref.log.slice(0, 400));
    const q = `?project=${encodeURIComponent(pid)}`;
    const req = async (method, p, body) => {
      const r = await fetch(BASE + p, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(120000) });
      let json = null;
      try { json = await r.json(); } catch { json = { success: false, raw: '' }; }
      return { status: r.status, ...json };
    };
    const timed = async (p) => {
      const t0 = performance.now();
      const r = await fetch(BASE + p, { signal: AbortSignal.timeout(60000) });
      const text = await r.text();
      const ms = r1(performance.now() - t0);
      let json = null;
      try { json = JSON.parse(text); } catch { /* noop */ }
      return { status: r.status, ms, json, text };
    };
    const search = (params = {}) => {
      const u = new URLSearchParams({ project: pid, ...params });
      return req('GET', '/api/search?' + u.toString());
    };

    // 首次请求触发 getDb -> ensureSearchBlob 老库迁移
    const first = await timed(`/api/assets${q}&limit=1`);
    ok('服务首次打开临时库成功（迁移已执行）', first.status === 200 && first.json && first.json.success === true, first.text.slice(0, 240));

    roDb = new DatabaseSync(dbPath, { readOnly: true });
    const serverCols = roDb.prepare('PRAGMA table_info(asset)').all().map((c) => c.name);
    const serverTriggers = roDb.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND name LIKE 'trg_asset_search_blob%' ORDER BY name").all().map((x) => x.name);
    const serverIdx = roDb.prepare("SELECT name, sql FROM sqlite_master WHERE type='index' AND name='idx_asset_search_blob'").get();
    const serverSize = roDb.prepare('SELECT COUNT(*) c, COALESCE(SUM(LENGTH(search_blob)),0) b FROM asset WHERE project_id = ?').get(pid);
    const projectData = roDb.prepare('SELECT COALESCE(SUM(LENGTH(data)),0) b FROM asset WHERE project_id = ?').get(pid).b;
    ok('服务迁移后临时库列/触发器/索引落库、存量数据行数不变', serverCols.includes('search_blob')
      && serverTriggers.length === 2 && !!serverIdx && /asset\(project_id,\s*search_blob\)/i.test(String(serverIdx.sql))
      && serverSize.c === projectAssets, JSON.stringify({ cols: serverCols.includes('search_blob'), serverTriggers, idx: serverIdx && serverIdx.sql, size: serverSize.c, assetTotal, projectAssets }));
    ok(`项目层 search_blob 体积占比 ${(serverSize.b / projectData * 100).toFixed(1)}%（<data 大字段）`, serverSize.b > 0 && serverSize.b / projectData <= 0.25, `${serverSize.b}/${projectData}`);
    const plan = roDb.prepare("EXPLAIN QUERY PLAN SELECT id, category, biz_key, name FROM asset WHERE project_id = ? AND search_blob LIKE ? ESCAPE '\\'").all(pid, '%木剑%').map((x) => x.detail).join(' | ');
    ok('EXPLAIN 检索改道 idx_asset_search_blob（不再 SCAN asset 读 data）', /idx_asset_search_blob/.test(plan) && !/SCAN asset/.test(plan), plan);
    const routeSrc = fs.readFileSync(path.join(SERVER_DIR, 'src', 'routes', 'search.js'), 'utf8');
    ok('routes/search.js 保留 ESCAPE、2 字校验与 search_blob LIKE 参数化', routeSrc.includes("search_blob LIKE ? ESCAPE '\\\\'") && routeSrc.includes('q 至少 2 个字符') && !routeSrc.includes('data LIKE ?'));

    // ─────────────── SI-3：命中集合与顺序对拍（迁移后原始数据）───────────────
    console.log('\n[SI-3] 2/3/4 字查询与旧实现逐条对拍（命中集合 + 顺序 + kind/limit）');
    const queryGroups = {
      '2字': ['木剑', '比奇', '药店', '屠龙', '武器', '金币'],
      '3字': ['火球术', '治愈术', '魔法盾', '半兽人'],
      '4字': ['裁决之杖', '祖玛教主', '灵魂火符', '药店老板'],
    };
    const compareWithOld = async (opts) => {
      const oldRes = oldSearch(roDb, pid, opts);
      const httpRes = await search({ q: opts.q, ...(opts.limit !== undefined ? { limit: String(opts.limit) } : {}), ...(opts.kind ? { kind: opts.kind } : {}) });
      if (!httpRes.success || !httpRes.data || oldRes.error) return { equal: false, detail: { status: httpRes.status, oldError: oldRes.error } };
      const pick = (arr) => (arr || []).map((x) => ({ asset_id: x.asset_id, uid: x.uid, kind: x.kind, title: x.title, subtitle: x.subtitle, source: x.source, category: x.category }));
      const oldPick = pick(oldRes.items);
      const newPick = pick(httpRes.data.items);
      const equal = oldRes.total === httpRes.data.total && JSON.stringify(oldPick) === JSON.stringify(newPick);
      return { equal, detail: { oldTotal: oldRes.total, newTotal: httpRes.data.total, oldN: oldPick.length, newN: newPick.length, firstDiff: oldPick.findIndex((x, i) => JSON.stringify(x) !== JSON.stringify(newPick[i])) } };
    };
    let parityCount = 0;
    let parityBad = 0;
    for (const [label, list] of Object.entries(queryGroups)) {
      for (const qtext of list) {
        const r = await compareWithOld({ q: qtext });
        parityCount++;
        if (!r.equal) parityBad++;
        const n = r.detail.oldTotal;
        ok(`对拍 ${label}「${qtext}」命中集合与顺序一致（hits=${n ?? 'n/a'}）`, r.equal && n > 0, JSON.stringify(r.detail));
      }
    }
    const variants = [
      { q: '比奇', limit: 5 },
      { q: '木剑', limit: 1 },
      { q: '比奇', kind: 'map' },
      { q: '药店', kind: 'npc' },
      { q: '木剑', kind: 'item' },
      { q: '比奇', limit: 1000 },
      { q: '%%' },
      { q: "' OR 1=1 --" },
      { q: '木剑%' },
    ];
    for (const v of variants) {
      const r = await compareWithOld(v);
      parityCount++;
      if (!r.equal) parityBad++;
      ok(`对拍变体 ${JSON.stringify(v)} 一致`, r.equal, JSON.stringify(r.detail));
    }
    ok(`对拍汇总：${parityCount - parityBad}/${parityCount} 一致`, parityBad === 0 && parityCount >= 18, `bad=${parityBad}`);

    // ─────────────── SI-2：导入 / 保存草稿 / 发布 / 回滚 / 重索引维护 ───────────────
    console.log('\n[SI-2] 维护路径（导入 / 保存草稿 / 发布 / 回滚 / 重索引）');
    // 1) 导入：修改临时副本 items.json（更新 1 条 + 新增 1 条）后走 POST /api/projects/:pid/import
    const itemsFile = path.join(PROJECT_PATH, 'resources', 'data', 'original', 'items.json');
    const rawItems = JSON.parse(fs.readFileSync(itemsFile, 'utf8').replace(/^\uFEFF/, ''));
    const updateKey = Object.keys(rawItems.items)[0];
    rawItems.items[updateKey].description = '导入更新探针文案';
    const clone = JSON.parse(JSON.stringify(rawItems.items[updateKey]));
    clone.original_item_id = 999901;
    clone.item_id = 'bk_probe_item_999901';
    clone.display_name = 'BK导入新增探针';
    clone.internal_name = 'BK导入新增探针';
    clone.description = '导入新增探针文案';
    clone.price = 1;
    rawItems.items['999901'] = clone;
    fs.writeFileSync(itemsFile, JSON.stringify(rawItems, null, 2) + '\n', 'utf8');
    const imp = await req('POST', `/api/projects/${pid}/import${q}`, {});
    ok('POST /api/projects/:id/import 成功且无错误', imp.success === true && imp.data && Array.isArray(imp.data.errors) && imp.data.errors.length === 0, JSON.stringify(imp.errors || imp.data && imp.data.errors).slice(0, 300));
    ok('导入覆盖更新 1 条 + 新增 1 条', imp.data && imp.data.assets && imp.data.assets.updated >= 1 && imp.data.assets.inserted >= 1, JSON.stringify(imp.data && imp.data.assets));
    const updRow = roDb.prepare("SELECT id, search_blob FROM asset WHERE project_id=? AND category='original_item' AND biz_key=?").get(pid, updateKey);
    const newRow = roDb.prepare("SELECT id, search_blob FROM asset WHERE project_id=? AND category='original_item' AND biz_key='999901'").get(pid);
    const impUpdSearch = await search({ q: '导入更新' });
    const impNewSearch = await search({ q: '导入新增' });
    ok('导入更新命中（search_blob 随 UPDATE 触发器刷新）', impUpdSearch.success === true && impUpdSearch.data.items.some((x) => x.asset_id === updRow.id)
      && updRow.search_blob.includes('导入更新探针文案'), JSON.stringify(updRow.search_blob.slice(0, 100)));
    ok('导入新增命中（search_blob 随 INSERT 触发器生成）', impNewSearch.success === true && impNewSearch.data.items.some((x) => x.asset_id === newRow.id)
      && newRow.search_blob.includes('导入新增探针文案'), JSON.stringify(newRow.search_blob.slice(0, 100)));

    // 2) 保存草稿：PUT /api/assets/:id 修改 description
    const draftKey = Object.keys(rawItems.items)[1] && Object.keys(rawItems.items)[1] !== '999901' ? Object.keys(rawItems.items)[1] : Object.keys(rawItems.items)[2];
    const draftRow = roDb.prepare("SELECT id FROM asset WHERE project_id=? AND category='original_item' AND biz_key=?").get(pid, draftKey);
    const draftDetail = await req('GET', `/api/assets/${draftRow.id}${q}`);
    ok('读取草稿探针资产详情成功', draftDetail.success === true && draftDetail.data && draftDetail.data.data, JSON.stringify(draftDetail.errors || '').slice(0, 200));
    const draftData = { ...draftDetail.data.data, description: '草稿维护探针文案' };
    const putDraft = await req('PUT', `/api/assets/${draftRow.id}${q}`, { data: draftData });
    ok('PUT 保存草稿成功', putDraft.status === 200 && putDraft.success === true, JSON.stringify(putDraft.errors || putDraft).slice(0, 260));
    const draftSearch = await search({ q: '草稿维护' });
    const draftBlob = roDb.prepare('SELECT search_blob FROM asset WHERE id=?').get(draftRow.id).search_blob;
    ok('保存草稿后检索命中且 search_blob 更新', draftSearch.success === true && draftSearch.data.items.some((x) => x.asset_id === draftRow.id) && draftBlob.includes('草稿维护探针文案'), draftBlob.slice(0, 120));

    // 3) 发布 + 回滚：选原版道具（含 price>0）改 price 与 description 标记
    const probeKey = Object.keys(rawItems.items).find((k) => {
      const e = rawItems.items[k];
      return e && e.stats && e.stats.max_dc !== undefined && typeof e.price === 'number' && e.price > 0;
    }) || Object.keys(rawItems.items).find((k) => k !== '999901' && k !== draftKey);
    const pubRow = roDb.prepare("SELECT id FROM asset WHERE project_id=? AND category='original_item' AND biz_key=?").get(pid, probeKey);
    const pubDetail = await req('GET', `/api/assets/${pubRow.id}${q}`);
    const pubFlat = (pubDetail.data && pubDetail.data.data) || {};
    const oldPrice = pubFlat.price;
    const newPrice = Number(oldPrice) + 111;
    const putPub = await req('PUT', `/api/assets/${pubRow.id}${q}`, { data: { ...pubFlat, price: newPrice, internal_name: '回滚探针文案' } });
    ok('发布前保存草稿成功', putPub.status === 200 && putPub.success === true, JSON.stringify(putPub.errors || '').slice(0, 240));
    const beforePubSearch = await search({ q: '回滚探针' });
    ok('发布前检索含「回滚探针」命中', beforePubSearch.success === true && beforePubSearch.data.items.some((x) => x.asset_id === pubRow.id));
    const diff = await req('POST', `/api/publish/diff${q}`, { asset_ids: [pubRow.id], include_prob: false, include_config: false });
    const diffFile = ((diff.data && diff.data.files) || []).find((f) => f.path === 'resources/data/original/items.json');
    ok('发布 diff 识别 items.json 且含 price 变更', diff.success === true && !!diffFile && (diffFile.changes || []).flatMap((c) => c.changes || []).some((x) => x.field === 'price' && x.new === newPrice), JSON.stringify(diff.data && diff.data.files && diff.data.files.map((f) => f.path)));
    const pub = await req('POST', `/api/publish${q}`, { asset_ids: [pubRow.id], include_prob: false, include_config: false });
    ok('发布成功（job_id 存在、blocked 为空）', pub.status === 200 && pub.success === true && !!pub.data.job_id && (pub.data.blocked || []).length === 0, JSON.stringify(pub.errors || pub.data).slice(0, 280));
    const afterPubSearch = await search({ q: '回滚探针' });
    ok('发布后检索仍命中且 search_blob 保持', afterPubSearch.success === true && afterPubSearch.data.items.some((x) => x.asset_id === pubRow.id));
    const rb = await req('POST', `/api/publish/${pub.data.job_id}/rollback${q}`, {});
    ok('回滚接口成功', rb.status === 200 && rb.success === true && Array.isArray(rb.data && rb.data.restored) && rb.data.restored.length === 1, JSON.stringify(rb.errors || rb.data).slice(0, 240));
    const afterRbSearch = await search({ q: '回滚探针' });
    const rbRow = roDb.prepare('SELECT data, search_blob FROM asset WHERE id=?').get(pubRow.id);
    const rbData = JSON.parse(rbRow.data || '{}');
    ok('回滚后检索不再命中（data 还原且 search_blob 随 UPDATE 刷新）', afterRbSearch.success === true && !afterRbSearch.data.items.some((x) => x.asset_id === pubRow.id)
      && !rbRow.search_blob.includes('回滚探针文案'), JSON.stringify({ hits: afterRbSearch.data && afterRbSearch.data.items.length, blobHas: rbRow.search_blob.includes('回滚探针文案') }));
    ok('回滚后 data.price 还原', Number(rbData.price) === Number(oldPrice), JSON.stringify({ oldPrice, now: rbData.price }));

    // 4) 重索引：人为破坏一条 search_blob → 检索确实失效 → POST /api/search/reindex 恢复
    const rw = new DatabaseSync(dbPath);
    rw.exec('PRAGMA busy_timeout=5000');
    rw.prepare("UPDATE asset SET search_blob = 'stale' WHERE id = ?").run(newRow.id);
    rw.close();
    const brokenSearch = await search({ q: '导入新增' });
    const reindex = await req('POST', `/api/search/reindex${q}`, {});
    const fixedSearch = await search({ q: '导入新增' });
    const fixedRow = roDb.prepare('SELECT id, name, biz_key, search_text, data, search_blob FROM asset WHERE id=?').get(newRow.id);
    const expectBlob = migMod.buildSearchBlob(fixedRow);
    ok('破坏 search_blob 后检索失效（证明已改道 search_blob）', brokenSearch.success === true && !brokenSearch.data.items.some((x) => x.asset_id === newRow.id));
    ok('POST /api/search/reindex 成功并回填（updated≥1，体积占比 <25%）', reindex.status === 200 && reindex.success === true && reindex.data.updated >= 1 && reindex.data.ratio > 0 && reindex.data.ratio <= 0.25, JSON.stringify(reindex.data || reindex.errors).slice(0, 260));
    ok('重索引后检索恢复且 search_blob 与 buildSearchBlob 口径一致', fixedSearch.success === true && fixedSearch.data.items.some((x) => x.asset_id === newRow.id) && fixedRow.search_blob === expectBlob);
    const reindex2 = await req('POST', `/api/search/reindex${q}`, {});
    ok('重复重索引幂等（updated=0）', reindex2.success === true && reindex2.data.updated === 0 && reindex2.data.total === reindex2.data.unchanged, JSON.stringify(reindex2.data).slice(0, 200));

    // ─────────────── 契约、七类 kind、q<2 400、ESCAPE 与并发 p95 ───────────────
    console.log('\n[SI-4] 契约 / 七类 kind / q<2 / ESCAPE / HTTP p95（顺序 + 并发）');
    const short1 = await search({ q: '木' });
    const short2 = await search({ q: '' });
    ok('q<2 仍返回 400 + field=q', short1.status === 400 && short1.success === false && short1.errors && short1.errors[0].field === 'q'
      && /q 至少 2 个字符/.test(JSON.stringify(short1.errors)), JSON.stringify(short1).slice(0, 200));
    ok('空 q 仍返回 400', short2.status === 400 && short2.success === false);
    const badKind = await search({ q: '木剑', kind: 'nope' });
    ok('非法 kind 返回 400', badKind.status === 400 && badKind.success === false);
    for (const k of KINDS) {
      const r = await search({ q: '木剑', kind: k });
      ok(`kind 白名单 ${k} 返回 200 且结果 kind 一致`, r.success === true && Array.isArray(r.data.items) && r.data.items.every((x) => x.kind === k), JSON.stringify(r).slice(0, 160));
    }
    const esc1 = await search({ q: '%%' });
    const esc2 = await search({ q: '木剑%' });
    ok('ESCAPE 保留（%% / 木剑% 不全量误命中）', esc1.success === true && esc1.data.items.length === 0 && esc2.success === true && esc2.data.items.length === 0,
      JSON.stringify({ a: esc1.data && esc1.data.items.length, b: esc2.data && esc2.data.items.length }));

    // 顺序 p95
    const seqPath = `/api/search${q}&q=${encodeURIComponent('木剑')}&limit=30`;
    for (let i = 0; i < 3; i++) await timed(seqPath);
    const seqTimes = [];
    let seqLast = null;
    for (let i = 0; i < 24; i++) { seqLast = await timed(seqPath); seqTimes.push(seqLast.ms); }
    seqTimes.sort((a, b) => a - b);
    const seqP50 = r1(pct(seqTimes, 50));
    const seqP95 = r1(pct(seqTimes, 95));
    ok('顺序检索响应合法（木剑命中）', seqLast.status === 200 && seqLast.json && seqLast.json.success === true && seqLast.json.data.items.length > 0 && seqLast.json.data.items[0].snippet.includes('木剑'), seqLast.text.slice(0, 160));
    ok(`HTTP 顺序 p95 ≤ 250ms（p50=${seqP50}ms p95=${seqP95}ms）`, seqP95 <= 250, `p95=${seqP95}`);

    // 并发 p95：6 并发 × 8 轮，混查 木剑/比奇/药店
    const queries = ['木剑', '比奇', '药店'];
    const concTimes = [];
    let concBad = 0;
    await Promise.all(Array.from({ length: 6 }, async (_, w) => {
      for (let i = 0; i < 8; i++) {
        const qtext = queries[(w + i) % queries.length];
        const p = `/api/search${q}&q=${encodeURIComponent(qtext)}&limit=30`;
        const t0 = performance.now();
        try {
          const r = await fetch(BASE + p, { signal: AbortSignal.timeout(60000) });
          const text = await r.text();
          const ms = r1(performance.now() - t0);
          concTimes.push(ms);
          const json = JSON.parse(text);
          if (r.status !== 200 || !json.success) concBad++;
        } catch {
          concBad++;
        }
      }
    }));
    concTimes.sort((a, b) => a - b);
    const concP50 = r1(pct(concTimes, 50));
    const concP95 = r1(pct(concTimes, 95));
    const concMax = r1(concTimes[concTimes.length - 1]);
    ok('并发 48 次请求全部 200 成功', concBad === 0 && concTimes.length === 48, `bad=${concBad} n=${concTimes.length}`);
    ok(`HTTP 并发 p95 ≤ 250ms（p50=${concP50}ms p95=${concP95}ms max=${concMax}ms）`, concP95 <= 250, `p95=${concP95}`);

    console.log('\n' + JSON.stringify({
      summary: { pass, fail },
      metrics: {
        asset_total: assetTotal,
        project_assets: projectAssets,
        blob_ratio: Number(ratio.toFixed(4)),
        blob_chars: size1.b,
        data_chars: dataSize,
        parity: { total: parityCount, bad: parityBad },
        search_http: { seq_p50: seqP50, seq_p95: seqP95, conc_p50: concP50, conc_p95: concP95, conc_max: concMax },
      },
    }));
    console.log(`\n通过 ${pass} / 失败 ${fail}`);
    if (fail > 0) { console.log('失败项：\n - ' + failed.join('\n - ')); process.exitCode = 1; }
  } finally {
    if (roDb) { try { roDb.close(); } catch { /* noop */ } }
    try { srv.kill('SIGTERM'); } catch { /* noop */ }
    await sleep(300);
    // 不自动删除 DATA_DIR：含指向真实 assets 的目录联接，避免递归清理误触真实素材
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
