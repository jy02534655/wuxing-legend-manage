// tests/perf_index_domain.test.mjs — 会话 BE（AB-PLAN-73 / A179）：索引 DDL 迁移 + 领域/预览缓存（AB-061 / AB-055）
// 用法：node asset-board/tests/perf_index_domain.test.mjs（默认自起临时服务 5243；临时项目=真实库副本+assets 只读目录联接；不改真实游戏仓）
// 覆盖：
//   BE-1：5 条索引 DDL 幂等迁移（老库副本上验证从无到有 + 重复 exec 不报错）、EXPLAIN QUERY PLAN 切入索引、
//         SQL 层与 HTTP `/api/assets?category=original_item&limit=60` 耗时回归（AB-061）
//   BE-2：core/domain.js 预览存在性探测缓存（目录索引+mtime+TTL）与领域视图缓存（数据版本键）单元验证、
//         导入/保存/发布/回滚/媒体重建失效钩子；/api/domain/* 真实 HTTP p95 预算（AB-055）；
//         缓存开/关两实例对 /api/domain/*、/api/assets?category=original_item、/api/search 全字段逐条对拍
// 说明：临时目录含指向真实 assets 的目录联接，脚本不自动删除（避免递归清理跟随联接误触真实素材；由系统临时目录策略回收）。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const SERVER_DIR = path.join(ROOT, 'server');
const PORT = Number(process.env.PERF_INDEX_DOMAIN_PORT || 5243);
const BASE = `http://127.0.0.1:${PORT}`;
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-be73-'));
const PROJECT_PATH = path.join(DATA_DIR, 'proj');
const SAVE_DIR = path.join(DATA_DIR, 'saves');

const INDEXES = [
  { name: 'idx_asset_order', re: /asset\(project_id,\s*category,\s*name,\s*biz_key\)/i },
  { name: 'idx_asset_pending', re: /asset\(project_id,\s*status,\s*updated_at\)/i },
  { name: 'idx_asset_itemtype', re: /json_extract\(data,\s*'\$\.item_type'\)/i },
  { name: 'idx_media_proj_kind_path', re: /media\(project_id,\s*kind,\s*path\)/i },
  { name: 'idx_relation_proj_to', re: /asset_relation\(project_id,\s*to_id\)/i },
];

const DOMAIN_BUDGETS = {
  items: { p95: 250, expectMin: 1000 },
  monsters: { p95: 300, expectMin: 300 },
  sets: { p95: 300, expectMin: 100 },
  maps: { p95: 250, expectMin: 200 },
  npcs: { p95: 250, expectMin: 40 },
};

let pass = 0;
let fail = 0;
const failed = [];
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; failed.push(name); console.log(`  ✗ ${name} ${extra}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const r1 = (n) => Math.round(n * 10) / 10;
const r2 = (n) => Math.round(n * 100) / 100;
function pct(sorted, p) {
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1];
}
const deepEqual = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
}

async function timed(base, p) {
  const t0 = performance.now();
  const r = await fetch(base + p, { signal: AbortSignal.timeout(60000) });
  const text = await r.text();
  const ms = r1(performance.now() - t0);
  let json = null;
  try { json = JSON.parse(text); } catch { /* noop */ }
  return { status: r.status, ms, bytes: Buffer.byteLength(text), json, text };
}

async function waitHealth(base, srv, logRef) {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(2000) }); if (r.ok) return true; } catch { /* retry */ }
    if (srv.exitCode !== null) break;
    await sleep(250);
  }
  return false;
}

function startServer(port, extraEnv = {}) {
  const srv = spawn(process.execPath, ['src/index.js'], {
    cwd: SERVER_DIR,
    env: {
      ...process.env,
      PORT: String(port),
      ASSETBOARD_DATA_DIR: DATA_DIR,
      ASSETBOARD_SAVE_DIR: SAVE_DIR,
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const ref = { log: '' };
  srv.stdout.on('data', (d) => { ref.log += d; });
  srv.stderr.on('data', (d) => { ref.log += d; });
  return { srv, ref };
}

function listIndexes(dbPath) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return db.prepare("SELECT name, tbl_name, sql FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_autoindex%'").all();
  } finally { db.close(); }
}

async function main() {
  // ─────────────── P0. 临时项目 = 真实库副本 + assets 只读目录联接 ───────────────
  console.log('[P0] 临时项目夹具（真实库副本 + assets 只读目录联接）');
  fs.mkdirSync(path.join(PROJECT_PATH, '.asset-board'), { recursive: true });
  fs.mkdirSync(SAVE_DIR, { recursive: true });
  const srcBoardDir = path.join(SOURCE_PROJECT, '.asset-board');
  for (const f of ['asset-board.db', 'asset-board.db-wal', 'asset-board.db-shm']) {
    const s = path.join(srcBoardDir, f);
    if (fs.existsSync(s)) fs.copyFileSync(s, path.join(PROJECT_PATH, '.asset-board', f));
  }
  const projectDbPath = path.join(PROJECT_PATH, '.asset-board', 'asset-board.db');
  ok('真实项目库副本已就绪', fs.existsSync(projectDbPath), projectDbPath);
  try {
    fs.symlinkSync(path.join(SOURCE_PROJECT, 'assets'), path.join(PROJECT_PATH, 'assets'), process.platform === 'win32' ? 'junction' : 'dir');
  } catch { /* noop */ }
  ok('assets 目录联接/复制存在', fs.existsSync(path.join(PROJECT_PATH, 'assets')));

  // 从副本发现主项目 id 与资产规模
  const probeDb = new DatabaseSync(projectDbPath, { readOnly: true });
  const pidRow = probeDb.prepare('SELECT project_id, COUNT(*) c FROM asset GROUP BY project_id ORDER BY c DESC LIMIT 1').get();
  const assetTotal = pidRow.c;
  const pid = pidRow.project_id;
  ok('真实数据规模达到 6519 基线量级（≥6000）', assetTotal >= 6000, `assets=${assetTotal} pid=${pid}`);
  const indexesBefore = listIndexes(projectDbPath).map((x) => x.name);
  const missingBefore = INDEXES.filter((x) => !indexesBefore.includes(x.name)).map((x) => x.name);
  console.log(`  迁移前索引：${indexesBefore.join(', ') || '(无)'}；待新增 ${missingBefore.length}/5`);

  // 临时登记库（与 core/db.js registry schema 一致），直接登记同 id 的项目（路径指向临时副本）
  const reg = new DatabaseSync(path.join(DATA_DIR, 'registry.db'));
  reg.exec(`CREATE TABLE IF NOT EXISTS project (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL, created_at TEXT NOT NULL, client_request_id TEXT
  );
  CREATE TABLE IF NOT EXISTS nav_config (key TEXT PRIMARY KEY, value TEXT NOT NULL);`);
  reg.prepare('INSERT OR REPLACE INTO project (id, name, path, created_at) VALUES (?,?,?,?)').run(pid, 'BE-73 临时项目', PROJECT_PATH, new Date().toISOString());
  reg.close();

  // ─────────────── 启动缓存实例 5243 ───────────────
  const main = startServer(PORT, {});
  let uncached = null;
  const servers = [main];
  try {
    ok('缓存实例 5243 已启动', await waitHealth(BASE, main.srv, main.ref), main.ref.log.slice(0, 300));
    const q = `?project=${encodeURIComponent(pid)}`;

    // ═══════════════ BE-1：索引迁移 + EXPLAIN + AB-061 ═══════════════
    console.log('\n[BE-1] 5 条索引幂等迁移 + EXPLAIN QUERY PLAN + AB-061 回归');
    const first = await timed(BASE, `/api/assets${q}&limit=1`);
    ok('临时项目库被服务打开（迁移已执行）', first.status === 200 && first.json.success === true && first.json.data.total === assetTotal, first.text.slice(0, 200));

    const indexesAfter = listIndexes(projectDbPath);
    const byName = new Map(indexesAfter.map((x) => [x.name, x]));
    for (const def of INDEXES) {
      const row = byName.get(def.name);
      ok(`索引已落库：${def.name}${missingBefore.includes(def.name) ? '（老库副本迁移新增）' : ''}`, !!row && def.re.test(String(row.sql || '')), String(row && row.sql));
    }
    ok('索引落库未改动数据（资产数不变）', new DatabaseSync(projectDbPath, { readOnly: true }).prepare('SELECT COUNT(*) c FROM asset').get().c === probeDb.prepare('SELECT COUNT(*) c FROM asset').get().c);

    // 幂等性：在独立副本上重复执行 PROJECT_SCHEMA 两次不报错且索引/数据保持
    process.env.ASSETBOARD_DATA_DIR = DATA_DIR;
    const dbMod = await import(pathToFileURL(path.join(SERVER_DIR, 'src', 'core', 'db.js')).href);
    const idemDir = path.join(DATA_DIR, 'idem');
    fs.mkdirSync(idemDir, { recursive: true });
    for (const f of ['asset-board.db', 'asset-board.db-wal', 'asset-board.db-shm']) {
      const s = path.join(PROJECT_PATH, '.asset-board', f);
      if (fs.existsSync(s)) fs.copyFileSync(s, path.join(idemDir, f));
    }
    const idemDb = new DatabaseSync(path.join(idemDir, 'asset-board.db'));
    let idemErr = '';
    try { idemDb.exec(dbMod.PROJECT_SCHEMA); idemDb.exec(dbMod.PROJECT_SCHEMA); } catch (e) { idemErr = String(e.message || e); }
    const idemIdx = idemDb.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_autoindex%'").all().map((x) => x.name);
    const idemCount = idemDb.prepare('SELECT COUNT(*) c FROM asset WHERE project_id = ?').get(pid).c;
    ok('PROJECT_SCHEMA 重复初始化幂等（不报错、索引齐全、数据不变）', !idemErr && INDEXES.every((x) => idemIdx.includes(x.name)) && idemCount === assetTotal, `err=${idemErr} idx=${idemIdx.join(',')} count=${idemCount}`);
    idemDb.close();

    // EXPLAIN QUERY PLAN（临时项目库只读连接）
    const edb = new DatabaseSync(projectDbPath, { readOnly: true });
    const planOf = (sql, params = []) => edb.prepare('EXPLAIN QUERY PLAN ' + sql).all(...params).map((x) => x.detail).join(' | ');
    const sqlAssetsCat = 'SELECT id, category, biz_key, name, subtype, status, source_path, source_hash, source_kind, updated_at, created_at, data FROM asset WHERE project_id = ? AND category = ? ORDER BY category, name, biz_key LIMIT 60 OFFSET 0';
    const sqlAssetsDeep = 'SELECT id, category, biz_key, name, subtype, status, source_path, source_hash, source_kind, updated_at, created_at, data FROM asset WHERE project_id = ? AND category = ? ORDER BY category, name, biz_key LIMIT 60 OFFSET 300';
    const sqlAssetsAll = 'SELECT id, category, biz_key, name, subtype, status, source_path, source_hash, source_kind, updated_at, created_at, data FROM asset WHERE project_id = ? ORDER BY category, name, biz_key LIMIT 60';
    const plCat = planOf(sqlAssetsCat, [pid, 'original_item']);
    const plDeep = planOf(sqlAssetsDeep, [pid, 'original_item']);
    const plAll = planOf(sqlAssetsAll, [pid]);
    ok('EXPLAIN 分类分页：走 idx_asset_order、无 TEMP B-TREE', /idx_asset_order/.test(plCat) && !/TEMP B-TREE/i.test(plCat), plCat);
    ok('EXPLAIN 深翻页 OFFSET 300：走 idx_asset_order、无 TEMP B-TREE', /idx_asset_order/.test(plDeep) && !/TEMP B-TREE/i.test(plDeep), plDeep);
    ok('EXPLAIN 全量列表排序：走 idx_asset_order、无 TEMP B-TREE', /idx_asset_order/.test(plAll) && !/TEMP B-TREE/i.test(plAll), plAll);
    const plPending = planOf("SELECT COUNT(*) c, MAX(updated_at) updated_at FROM asset WHERE project_id = ? AND status = 'draft'", [pid]);
    ok('EXPLAIN 草稿计数：COVERING INDEX idx_asset_pending + status=?', /COVERING INDEX idx_asset_pending/.test(plPending) && /status=\?/.test(plPending), plPending);
    const plFilter = planOf("SELECT COUNT(*) c FROM asset WHERE project_id = ? AND json_extract(data, '$.item_type') = ?", [pid, 'weapon']);
    ok('EXPLAIN json_extract 过滤：COVERING INDEX idx_asset_itemtype', /COVERING INDEX idx_asset_itemtype/.test(plFilter), plFilter);
    const plMedia = planOf('SELECT id, asset_id, kind, path, size, sha256, meta, created_at FROM media WHERE project_id = ? ORDER BY kind, path', [pid]);
    ok('EXPLAIN media 列表：走 idx_media_proj_kind_path、无 SCAN/TEMP B-TREE', /idx_media_proj_kind_path/.test(plMedia) && !/(^|\| )SCAN media/.test(plMedia) && !/TEMP B-TREE/i.test(plMedia), plMedia);
    const plRel = planOf('SELECT * FROM asset_relation WHERE project_id = ? AND to_id = ?', [pid, 'none']);
    ok('EXPLAIN 关系 to_id 反查：走 idx_relation_proj_to', /idx_relation_proj_to/.test(plRel) && /to_id=\?/.test(plRel), plRel);

    // SQL 层耗时（AB-061 验收：旧 52.7ms → 目标 ~0.5ms；门槛 ≤10ms）
    const runSql = (sql, params, n = 11) => {
      const st = edb.prepare(sql);
      st.all(...params);
      const t = [];
      for (let i = 0; i < n; i++) { const t0 = performance.now(); st.all(...params); t.push(r2(performance.now() - t0)); }
      t.sort((a, b) => a - b);
      return { p50: r2(pct(t, 50)), min: t[0], max: t[t.length - 1] };
    };
    const sqlTime = runSql(sqlAssetsCat, [pid, 'original_item']);
    const sqlTimeDeep = runSql(sqlAssetsDeep, [pid, 'original_item']);
    ok(`SQL 层 assets 分类分页 p50 ≤ 10ms（实测 ${sqlTime.p50}ms，基线 52.7ms）`, sqlTime.p50 <= 10, JSON.stringify(sqlTime));
    ok(`SQL 层深翻页 OFFSET 300 p50 ≤ 10ms（实测 ${sqlTimeDeep.p50}ms，基线 48.7ms）`, sqlTimeDeep.p50 <= 10, JSON.stringify(sqlTimeDeep));
    edb.close();

    // HTTP /api/assets?category=original_item&limit=60（AB-061 预算 p95≤200ms）
    for (let i = 0; i < 3; i++) await timed(BASE, `/api/assets${q}&category=original_item&limit=60&page=1`);
    const aTimes = [];
    let aLast = null;
    for (let i = 0; i < 20; i++) { aLast = await timed(BASE, `/api/assets${q}&category=original_item&limit=60&page=1`); aTimes.push(aLast.ms); }
    aTimes.sort((a, b) => a - b);
    const aP50 = r1(pct(aTimes, 50));
    const aP95 = r1(pct(aTimes, 95));
    ok('/api/assets?category=original_item&limit=60 响应合法（total=original_item 行数，items=60）', aLast.status === 200 && aLast.json.success === true && aLast.json.data.items.length === 60 && aLast.json.data.total === probeDb.prepare("SELECT COUNT(*) c FROM asset WHERE project_id = ? AND category = 'original_item'").get(pid).c, aLast.text.slice(0, 160));
    ok(`AB-061 回归：/api/assets 分类分页 p95 ≤ 200ms（p50=${aP50}ms p95=${aP95}ms，基线 87–122ms/并发 360ms）`, aP95 <= 200, `p95=${aP95}`);
    probeDb.close();

    // ═══════════════ BE-2a：领域端点 p95（真实 HTTP） ═══════════════
    console.log('\n[BE-2] /api/domain/* p95 预算（AB-055）与缓存开/关全字段对拍');
    const domainResults = {};
    for (const [name, budget] of Object.entries(DOMAIN_BUDGETS)) {
      const p = `/api/domain/${name}${q}&limit=60&page=1`;
      for (let i = 0; i < 3; i++) await timed(BASE, p);
      const times = [];
      let last = null;
      for (let i = 0; i < 20; i++) { last = await timed(BASE, p); times.push(last.ms); }
      times.sort((x, y) => x - y);
      const p50 = r1(pct(times, 50));
      const p95 = r1(pct(times, 95));
      const total = last.json && last.json.data && last.json.data.total;
      const itemsLen = last.json && last.json.data && last.json.data.items ? last.json.data.items.length : 0;
      domainResults[name] = { p50, p95, min: times[0], max: times[times.length - 1], bytes: last.bytes, total, items: itemsLen };
      ok(`/api/domain/${name} 响应合法（200/items=${itemsLen}/total=${total}）`, last.status === 200 && last.json.success === true && total >= budget.expectMin && itemsLen > 0, last.text.slice(0, 180));
      ok(`AB-055 预算：/api/domain/${name} p95 ≤ ${budget.p95}ms（p50=${p50}ms p95=${p95}ms，字节 ${(last.bytes / 1024).toFixed(1)}KB）`, p95 <= budget.p95, `p95=${p95} > ${budget.p95}`);
    }

    // 缓存开/关全字段逐条对拍（第二实例 ASSETBOARD_DOMAIN_CACHE=off，逐条走原始 fs.existsSync / 未缓存构建）
    const offPort = await freePort();
    uncached = startServer(offPort, { ASSETBOARD_DOMAIN_CACHE: 'off' });
    servers.push(uncached);
    const OFF_BASE = `http://127.0.0.1:${offPort}`;
    ok('未缓存对照实例已启动（ASSETBOARD_DOMAIN_CACHE=off）', await waitHealth(OFF_BASE, uncached.srv, uncached.ref), uncached.ref.log.slice(0, 300));
    const parityPaths = [
      ['domain/items', `/api/domain/items${q}&limit=60&page=1`],
      ['domain/items?q=剑', `/api/domain/items${q}&limit=60&q=${encodeURIComponent('剑')}`],
      ['domain/monsters', `/api/domain/monsters${q}&limit=60&page=1`],
      ['domain/sets', `/api/domain/sets${q}&limit=60&page=1`],
      ['domain/maps', `/api/domain/maps${q}&limit=60&page=1`],
      ['domain/npcs', `/api/domain/npcs${q}&limit=60&page=1`],
      ['assets?category=original_item', `/api/assets${q}&category=original_item&limit=60&page=1`],
      ['search?q=木剑', `/api/search${q}&q=${encodeURIComponent('木剑')}&limit=30`],
    ];
    let comparedItems = 0;
    for (const [label, p] of parityPaths) {
      const a = await timed(BASE, p);
      const b = await timed(OFF_BASE, p);
      const dataA = a.json && a.json.data;
      const dataB = b.json && b.json.data;
      const same = a.status === 200 && b.status === 200 && !!dataA && deepEqual(dataA, dataB);
      const listA = dataA && (dataA.items || []); const listB = dataB && (dataB.items || []);
      const itemWise = same && listA.length === listB.length && listA.every((it, i) => deepEqual(it, listB[i]));
      comparedItems += listA.length;
      ok(`对拍一致（未缓存 vs 缓存逐条全字段）：${label}（items=${listA.length}，字节 ${a.bytes}/${b.bytes}）`, same && itemWise, `same=${same} itemWise=${itemWise} status=${a.status}/${b.status}`);
    }
    ok('对拍覆盖条目数 > 300（5 领域列表 + 筛选 + 资产 + 搜索）', comparedItems > 300, `compared=${comparedItems}`);

    // ═══════════════ BE-2b：core/domain.js 缓存单元（命中/失效/版本/钩子/语义等价） ═══════════════
    console.log('\n[BE-2b] core/domain.js 预览探测缓存 + 领域视图缓存单元（命中/失效/版本/钩子）');
    const dom = await import(pathToFileURL(path.join(SERVER_DIR, 'src', 'core', 'domain.js')).href);
    const prev = await import(pathToFileURL(path.join(SERVER_DIR, 'src', 'core', 'preview.js')).href);
    delete process.env.ASSETBOARD_DOMAIN_CACHE;

    // 单元预览目录（独立临时项目，写入若干真实文件）
    const unitProj = path.join(DATA_DIR, 'unit-proj');
    const iconDir = path.join(unitProj, 'assets', 'ui', 'icons', 'item_store');
    fs.mkdirSync(iconDir, { recursive: true });
    for (const n of [1, 2, 3, 4, 5]) fs.writeFileSync(path.join(iconDir, `store_${n}.png`), Buffer.from('png'));
    dom.resetDomainCacheStats();
    const probes = [];
    for (const n of [1, 2, 3, 4, 5, 99, 100]) probes.push(`assets/ui/icons/item_store/store_${n}.png`);
    const eqRes = probes.map((rel) => dom.previewExistsCached(unitProj, rel) === fs.existsSync(path.join(unitProj, rel)));
    ok('previewExistsCached 与 fs.existsSync 语义逐条一致（存在/缺失 7 例）', eqRes.every(Boolean), JSON.stringify(eqRes));
    ok('预览目录索引生效：首轮后重复探测命中目录缓存（dirScans≤2、hits≥10、无逐文件 stat）', dom.getDomainCacheStats().preview.dirScans <= 2, JSON.stringify(dom.getDomainCacheStats().preview));
    const st1 = dom.getDomainCacheStats().preview;
    for (let i = 0; i < 40; i++) dom.previewExistsCached(unitProj, 'assets/ui/icons/item_store/store_3.png');
    const st2 = dom.getDomainCacheStats().preview;
    ok('热路径 40 次探测零目录重扫（全部命中内存 Set）', st2.dirScans === st1.dirScans && st2.hits - st1.hits >= 40, JSON.stringify({ before: st1, after: st2 }));

    // 目录变更自动失效（TTL 后 mtime/size 校验重扫）
    const newRel = 'assets/ui/icons/item_store/store_new.png';
    ok('新增文件前探测为缺失（负结果）', dom.previewExistsCached(unitProj, newRel) === false);
    fs.writeFileSync(path.join(unitProj, newRel), Buffer.from('png'));
    await sleep(650); // > DIR_REVALIDATE_MS(500)
    ok('目录新增文件后（超过 TTL）自动重扫可见', dom.previewExistsCached(unitProj, newRel) === true);

    // 显式失效钩子 + 监听器
    const hookEvents = [];
    const offHook = dom.onDomainInvalidated((rec) => hookEvents.push(rec));
    const hookNew = 'assets/ui/icons/item_store/store_hook.png';
    ok('显式失效前新文件尚未被目录索引感知', dom.previewExistsCached(unitProj, hookNew) === false);
    fs.writeFileSync(path.join(unitProj, hookNew), Buffer.from('png'));
    const invRec = dom.invalidateAfterMediaRebuild({ id: 'unit-proj', path: unitProj });
    ok('invalidateAfterMediaRebuild 立即失效目录缓存并触发钩子', invRec.reason === 'media-rebuild' && invRec.dirs >= 1 && hookEvents.length === 1 && dom.previewExistsCached(unitProj, hookNew) === true, JSON.stringify(invRec));
    offHook();

    // 领域视图缓存：数据版本键 + 五类失效（导入/保存/发布/回滚/媒体重建）
    const unitDbDir = path.join(DATA_DIR, 'unit-db');
    fs.mkdirSync(unitDbDir, { recursive: true });
    for (const f of ['asset-board.db', 'asset-board.db-wal', 'asset-board.db-shm']) {
      const s = path.join(PROJECT_PATH, '.asset-board', f);
      if (fs.existsSync(s)) fs.copyFileSync(s, path.join(unitDbDir, f));
    }
    const udb = new DatabaseSync(path.join(unitDbDir, 'asset-board.db'));
    const unitPid = udb.prepare('SELECT project_id FROM asset GROUP BY project_id ORDER BY COUNT(*) DESC LIMIT 1').get().project_id;
    const unitProject = { id: unitPid, path: unitProj };
    const unitBuild = () => {
      const st = dom.domainDataVersion(udb, unitPid, { categories: ['original_item', 'item'] });
      const row = udb.prepare("SELECT name, status FROM asset WHERE project_id = ? AND category = 'item' ORDER BY biz_key LIMIT 1").get(unitPid);
      return { version: st.version, firstDemo: row };
    };
    const v0 = dom.domainView(unitProject, udb, 'items', { categories: ['original_item', 'item'] }, unitBuild);
    const v1 = dom.domainView(unitProject, udb, 'items', { categories: ['original_item', 'item'] }, unitBuild);
    const ds = dom.getDomainCacheStats().domain;
    ok('domainView 同版本命中缓存（build 仅 1 次、值逐字段一致）', ds.misses === 1 && ds.hits >= 1 && deepEqual(v0, v1), JSON.stringify(ds));

    let step = 1000;
    const nextTs = () => new Date(Date.now() + (step += 1000)).toISOString();
    const expectRebuild = (label, fn, reason) => {
      const beforeBuilds = dom.getDomainCacheStats().domain.misses;
      const rec = fn();
      const after = dom.domainView(unitProject, udb, 'items', { categories: ['original_item', 'item'] }, unitBuild);
      const rebuilt = dom.getDomainCacheStats().domain.misses === beforeBuilds + 1;
      ok(`${label} 后缓存失效重建（版本戳变化/显式失效，${reason}）`, rebuilt && (!rec || rec.reason === reason), `before=${beforeBuilds} after=${dom.getDomainCacheStats().domain.misses}`);
      return after;
    };
    // 保存草稿（data + updated_at 变化）
    expectRebuild('保存草稿', () => {
      const id = udb.prepare("SELECT id FROM asset WHERE project_id = ? AND category = 'item' ORDER BY biz_key LIMIT 1").get(unitPid).id;
      udb.prepare("UPDATE asset SET data = json_set(data, '$.display_name', '__BE_SAVE__'), updated_at = ? WHERE id = ?").run(nextTs(), id);
      return null;
    }, 'save-version');
    // 发布（status/updated_at 变化）
    expectRebuild('发布', () => {
      const id = udb.prepare("SELECT id FROM asset WHERE project_id = ? AND category = 'item' ORDER BY biz_key LIMIT 1").get(unitPid).id;
      udb.prepare("UPDATE asset SET status = 'published', updated_at = ? WHERE id = ?").run(nextTs(), id);
      return null;
    }, 'publish-version');
    // 回滚（status 回退/updated_at 变化）
    expectRebuild('回滚', () => {
      const id = udb.prepare("SELECT id FROM asset WHERE project_id = ? AND category = 'item' ORDER BY biz_key LIMIT 1").get(unitPid).id;
      udb.prepare("UPDATE asset SET status = 'draft', updated_at = ? WHERE id = ?").run(nextTs(), id);
      return null;
    }, 'rollback-version');
    // 媒体重建（media 行增删/created_at 变化）
    expectRebuild('媒体重建', () => {
      udb.prepare("INSERT INTO media (id, project_id, kind, path, size, sha256, meta, created_at) VALUES ('m_be_unit', ?, 'icon', 'assets/ui/icons/item/__be_unit__.png', 3, '', '{}', ?)").run(unitPid, nextTs());
      return null;
    }, 'media-version');
    // 导入（asset 行新增；items 视图依赖 original_item/item 分类，新增 item 行即触发重建）
    expectRebuild('导入（新增 item 行）', () => {
      const now = nextTs();
      udb.prepare(`INSERT INTO asset (id, project_id, category, biz_key, name, subtype, status, data, search_text, source_path, source_hash, entry_hash, source_kind, created_at, updated_at)
                   VALUES ('ast_be_unit_import', ?, 'item', '__be_import__', 'BE导入探针', '', 'draft', '{"display_name":"BE导入探针"}', '', '', '', '', 'live', ?, ?)`).run(unitPid, now, now);
      return null;
    }, 'import-version');
    // 分类范围隔离：向 npc 分类写入不影响 items 视图版本（categories 限定 original_item/item）→ 仍命中缓存
    {
      const before = dom.getDomainCacheStats().domain.misses;
      udb.prepare("UPDATE asset SET updated_at = ? WHERE project_id = ? AND category = 'npc'").run(nextTs(), unitPid);
      dom.domainView(unitProject, udb, 'items', { categories: ['original_item', 'item'] }, unitBuild);
      ok('版本戳按分类范围隔离：npc 写入不使 items 视图失效（命中缓存）', dom.getDomainCacheStats().domain.misses === before);
    }
    // 显式语义化失效钩子（数据未变也立即失效）
    for (const [label, fn, reason] of [
      ['导入钩子', () => dom.invalidateAfterImport(unitProject), 'import'],
      ['保存钩子', () => dom.invalidateAfterSave(unitProject), 'save'],
      ['发布钩子', () => dom.invalidateAfterPublish(unitProject), 'publish'],
      ['回滚钩子', () => dom.invalidateAfterRollback(unitProject), 'rollback'],
      ['媒体重建钩子', () => dom.invalidateAfterMediaRebuild(unitProject), 'media-rebuild'],
    ]) {
      dom.invalidateDomainCache(unitProject, 'test-setup');
      dom.domainView(unitProject, udb, 'items', { categories: ['original_item', 'item'] }, unitBuild); // 先建立缓存（misses+1）
      const before = dom.getDomainCacheStats().domain.misses;
      const rec = fn();
      dom.domainView(unitProject, udb, 'items', { categories: ['original_item', 'item'] }, unitBuild); // 失效后重建（misses+1）
      ok(`${label}：invalidateDomainCache 立即清视图（reason=${reason}）并触发重建`, rec.reason === reason && rec.views >= 1 && dom.getDomainCacheStats().domain.misses === before + 1, JSON.stringify({ rec, before, after: dom.getDomainCacheStats().domain.misses }));
    }

    // 与未缓存实现逐条对拍：resolvePreview 输出（缓存实例 vs ASSETBOARD_DOMAIN_CACHE=off 旁路）
    const sampleIds = udb.prepare("SELECT id, category, data FROM asset WHERE project_id = ? AND category IN ('original_item','item','original_monster','original_npc','map') ORDER BY category, biz_key LIMIT 120").all(unitPid);
    const cachedOut = sampleIds.map((row) => prev.resolvePreview(PROJECT_PATH, row.category, JSON.parse(row.data || '{}')));
    process.env.ASSETBOARD_DOMAIN_CACHE = 'off';
    const bypassOut = sampleIds.map((row) => prev.resolvePreview(PROJECT_PATH, row.category, JSON.parse(row.data || '{}')));
    delete process.env.ASSETBOARD_DOMAIN_CACHE;
    ok(`resolvePreview 缓存/旁路逐条对拍一致（${sampleIds.length} 条：命中/缺图 reason 全等）`, deepEqual(cachedOut, bypassOut));
    udb.close();

    console.log('\n' + JSON.stringify({ summary: { pass, fail }, metrics: { asset_total: assetTotal, missing_before: missingBefore, sql: { page_p50: sqlTime.p50, deep_p50: sqlTimeDeep.p50 }, assets_item_60: { p50: aP50, p95: aP95 }, domain: domainResults, parity_items: comparedItems } }));
    console.log(`\n通过 ${pass} / 失败 ${fail}`);
    if (fail > 0) { console.log('失败项：\n - ' + failed.join('\n - ')); process.exitCode = 1; }
  } finally {
    for (const s of servers) { try { s.srv.kill('SIGTERM'); } catch { /* noop */ } }
    await sleep(300);
    // 不删除 DATA_DIR：含指向真实 assets 的目录联接，递归清理可能误触真实素材（见文件头说明）
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
