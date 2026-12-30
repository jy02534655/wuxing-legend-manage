// tests/perf_cache_diff.test.mjs — 会话 BF（AB-PLAN-74 / AB-REQ-78 / A180）
// AB-056：compileSchema 记忆化 + validateCache（数据版本+源文件状态+媒体存在性指纹自动失效）+ routes/validate 基于缓存分页/过滤；
// AB-057：publish/diff 结果级+条目级增量缓存 + blocked 汇总/分页 + routes/publish fileDisplay 复用 diff 指纹（BA plan-69 移交后）。
// 端口：5242（独立临时服务 + 临时项目副本；真实游戏仓与真实项目库只读，零写入；不重启 5280）。
// 用法：node asset-board/tests/perf_cache_diff.test.mjs
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PORT = Number(process.env.PERF_CACHE_PORT || 5242);
const BASE = `http://127.0.0.1:${PORT}`;
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-bf-cache-'));
const PROJECT_PATH = path.join(DATA_DIR, 'proj');
const SAVE_DIR = path.join(DATA_DIR, 'saves');
const MOD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-bf-mod-'));
process.env.ASSETBOARD_DATA_DIR = MOD_DIR;

const sha256 = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const r1 = (n) => Math.round(n * 10) / 10;
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const pct = (sorted, p) => { const rank = Math.ceil((p / 100) * sorted.length); return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1]; };

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); }
};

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

async function rawTimed(method, p, body, timeoutMs = 180000) {
  const t0 = performance.now();
  const opts = {
    method, headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  };
  let r;
  for (let attempt = 0; ; attempt++) {
    try { r = await fetch(BASE + p, opts); break; } catch (e) {
      // 临时服务可能关闭空闲 keep-alive 连接（ECONNRESET）；幂等 GET 或连接类错误重试一次
      if (attempt === 0 && /ECONNRESET|ECONNREFUSED|socket/i.test(String(e && (e.cause?.code || e.message || e)))) { await sleep(150); continue; }
      throw e;
    }
  }
  const text = await r.text();
  const ms = performance.now() - t0;
  let json = null;
  try { json = JSON.parse(text); } catch { /* noop */ }
  const cacheHeader = r.headers.get('x-validate-cache') || r.headers.get('x-diff-cache') || '';
  return { status: r.status, ms: r1(ms), bytes: Buffer.byteLength(text), json, text, cacheHeader };
}
const j = async (method, p, body) => {
  const r = await rawTimed(method, p, body);
  return { status: r.status, bytes: r.bytes, ...(r.json || { success: false, raw: r.text.slice(0, 300) }) };
};

async function benchGet(p, warmup, samples) {
  for (let i = 0; i < warmup; i++) await rawTimed('GET', p);
  const times = [], sizes = [];
  let last = null;
  for (let i = 0; i < samples; i++) {
    const r = await rawTimed('GET', p);
    times.push(r.ms); sizes.push(r.bytes); last = r;
  }
  const st = [...times].sort((a, b) => a - b);
  const ss = [...sizes].sort((a, b) => a - b);
  return { p50: r1(pct(st, 50)), p95: r1(pct(st, 95)), min: r1(st[0]), max: r1(st[st.length - 1]), bytesMedian: ss[Math.floor(ss.length / 2)], bytesMax: ss[ss.length - 1], samples, last };
}

async function main() {
  console.log(`\n[0] 环境准备（端口 ${PORT}，临时项目副本；真实游戏仓零写入）`);
  if (await portOccupied(PORT)) {
    console.error(`端口 ${PORT} 已被占用，无法启动临时服务（排队/跳过，不绕过）`);
    process.exitCode = 1;
    return;
  }
  fs.mkdirSync(path.join(PROJECT_PATH, 'resources'), { recursive: true });
  fs.mkdirSync(SAVE_DIR, { recursive: true });
  copyTree(path.join(SOURCE_PROJECT, 'resources', 'data'), path.join(PROJECT_PATH, 'resources', 'data'));
  try { fs.symlinkSync(path.join(SOURCE_PROJECT, 'assets'), path.join(PROJECT_PATH, 'assets'), process.platform === 'win32' ? 'junction' : 'dir'); } catch { /* noop */ }
  fs.mkdirSync(path.join(PROJECT_PATH, 'scripts', 'core'), { recursive: true });
  try { fs.copyFileSync(path.join(SOURCE_PROJECT, 'scripts', 'core', 'g_original_monster_table.gd'), path.join(PROJECT_PATH, 'scripts', 'core', 'g_original_monster_table.gd')); } catch { /* noop */ }

  const realSrc = path.join(SOURCE_PROJECT, 'resources', 'data', 'original', 'items.json');
  const realBefore = { size: fs.statSync(realSrc).size, mtimeMs: fs.statSync(realSrc).mtimeMs, sha256: sha256(fs.readFileSync(realSrc, 'utf8')) };
  const realDbPath = path.join(SOURCE_PROJECT, '.asset-board', 'asset-board.db');
  const realDbBefore = fs.existsSync(realDbPath) ? { size: fs.statSync(realDbPath).size, mtimeMs: fs.statSync(realDbPath).mtimeMs } : null;

  // 仅测试进程内模块（用于未缓存对拍与单测）；db 模块隔离到 MOD_DIR，不碰真实项目库
  const pubMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/publisher.js')).href);
  const cvMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/crossValidators.js')).href);
  const vcMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/validateCache.js')).href);
  const { computePublishDiff, clearPublishDiffCache, getPublishDiffCacheStats } = pubMod;
  const { validateProject, getCrossValidatorCacheStats, clearCrossValidatorCaches } = cvMod;
  const { getValidateResult, invalidateValidateCache, getValidateCacheStats, clearValidateCache } = vcMod;

  const srv = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(ROOT, 'server'),
    env: { ...process.env, PORT: String(PORT), ASSETBOARD_DATA_DIR: DATA_DIR, ASSETBOARD_SAVE_DIR: SAVE_DIR },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let srvLog = '';
  srv.stdout.on('data', (d) => { srvLog += d; });
  srv.stderr.on('data', (d) => { srvLog += d; });
  const metrics = { generated_at: new Date().toISOString(), node: process.version, port: PORT };
  const dbPath = path.join(PROJECT_PATH, '.asset-board', 'asset-board.db');
  let rdb = null;

  try {
    let health = null;
    for (let i = 0; i < 80; i++) { try { health = await j('GET', '/api/health'); break; } catch { await sleep(250); } }
    ok('临时服务启动成功（5242）', !!health && health.success === true, srvLog.slice(0, 240));
    if (!health) throw new Error('服务未启动：' + srvLog);

    const reg = await j('POST', '/api/projects', { name: 'BF 缓存与增量 diff 测试项目', path: PROJECT_PATH });
    ok('临时项目登记成功', reg.success === true && !!reg.data.id, JSON.stringify(reg).slice(0, 200));
    const pid = reg.data.id;
    const q = `?project=${encodeURIComponent(pid)}`;
    const imp = await rawTimed('POST', `/api/projects/${pid}/import`, {}, 180000);
    ok('全量导入成功（6519 资产规模）', imp.status === 200 && imp.json && imp.json.success === true, String(imp.text).slice(0, 200));
    const tot = await j('GET', `/api/assets${q}&limit=1`);
    const assetTotal = tot.data && tot.data.total;
    ok('导入后资产 total=6519 基线量级（≥6000）', assetTotal >= 6000, `total=${assetTotal}`);
    metrics.asset_total = assetTotal;

    const project = { id: pid, path: PROJECT_PATH };
    const freshDirectValidate = (opts = {}) => {
      const conn = new DatabaseSync(dbPath, { readOnly: true });
      try { return validateProject(project, conn, opts); } finally { conn.close(); }
    };
    const freshDirectDiff = (opts = {}) => {
      const conn = new DatabaseSync(dbPath, { readOnly: true });
      try { return computePublishDiff(project, conn, opts); } finally { conn.close(); }
    };
    rdb = new DatabaseSync(dbPath, { readOnly: true });

    // ───────────────────────── AB-056：schema 记忆化 + validate 缓存 ─────────────────────────
    console.log('\n[AB-056-1] schema 记忆化与 fileHash 缓存（in-process 未缓存实现对拍）');
    clearCrossValidatorCaches();
    const st0 = getCrossValidatorCacheStats();
    const baseDirect = validateProject(project, rdb, {});
    const st1 = getCrossValidatorCacheStats();
    const baseDirect2 = validateProject(project, rdb, {});
    const st2 = getCrossValidatorCacheStats();
    ok('validateProject 首次编译 ≥ 20 个分类 schema（misses 增加）', st1.schema.misses >= 20, JSON.stringify(st1.schema));
    ok('第二次同数据校验 schema 全部命中记忆化（misses 不增、hits 增加）', st2.schema.misses === st1.schema.misses && st2.schema.hits > st1.schema.hits, JSON.stringify(st2.schema));
    ok('非 JSON 源文件（.tres 等）fileHash 命中缓存（hits>0）', st2.fileHash.hits > 0, JSON.stringify(st2.fileHash));
    ok('两次校验结果逐条一致（issues/summary 深度相等）', eq(baseDirect, baseDirect2) && baseDirect.issues.length > 0, `issues=${baseDirect.issues.length}`);

    console.log('\n[AB-056-2] validateCache 内存缓存命中/显式失效/源文件 mtime 失效');
    clearValidateCache();
    const vc0 = getValidateCacheStats();
    const r1c = getValidateResult(project, rdb, {});
    const vc1 = getValidateCacheStats();
    const r2c = getValidateResult(project, rdb, {});
    const vc2 = getValidateCacheStats();
    ok('validateCache 首次 miss、第二次 hit 且结果与未缓存逐条一致', vc1.misses === vc0.misses + 1 && vc2.hits === vc1.hits + 1 && eq(r1c, baseDirect) && eq(r2c, baseDirect), JSON.stringify({ vc0, vc1, vc2 }));
    const touchedRel = 'resources/data/original/npcs.json';
    const touchedAbs = path.join(PROJECT_PATH, touchedRel);
    const origTimes = fs.statSync(touchedAbs);
    fs.utimesSync(touchedAbs, new Date(origTimes.atimeMs + 2000), new Date(origTimes.mtimeMs + 2000));
    const r3c = getValidateResult(project, rdb, {});
    const vc3 = getValidateCacheStats();
    fs.utimesSync(touchedAbs, origTimes.atime, origTimes.mtime);
    ok('源文件 mtime 变化 → validateCache 自动失效重算且结果一致', vc3.misses === vc2.misses + 1 && eq(r3c, baseDirect), JSON.stringify(vc3));
    const nInvalid = invalidateValidateCache(pid);
    const vc4 = getValidateCacheStats();
    ok('invalidateValidateCache(projectId) 显式失效可用', nInvalid >= 1 && vc4.size === 0, JSON.stringify({ nInvalid, vc4 }));

    console.log('\n[AB-056-3] HTTP /api/validate：缓存前后 issues 逐条一致 + 过滤/分页 + 热路径 p95');
    clearValidateCache();
    const cold = await rawTimed('GET', `/api/validate${q}&limit=50&page=1`);
    ok('冷启动首次 /api/validate 返回 200 且结构完整', cold.status === 200 && cold.json && cold.json.success === true && Array.isArray(cold.json.data.issues) && cold.json.data.summary, `ms=${cold.ms}`);
    const respAll = await j('GET', `/api/validate${q}`);
    ok('HTTP 全量 issues 与未缓存 validateProject 逐条一致（含 summary）', eq(respAll.data.issues, baseDirect.issues) && eq(respAll.data.summary, baseDirect.summary), `http=${respAll.data.issues.length} direct=${baseDirect.issues.length}`);
    const errDirect = baseDirect.issues.filter((i) => i.severity === 'error');
    const respErr = await j('GET', `/api/validate${q}&severity=error&limit=5&page=1`);
    ok('severity=error 过滤 + 分页基于缓存结果且与未缓存过滤一致', eq(respErr.data.issues, errDirect.slice(0, 5)) && respErr.data.total === errDirect.length && respErr.data.has_more === (5 < errDirect.length), JSON.stringify({ total: respErr.data.total, len: respErr.data.issues.length }));
    const questDirect = freshDirectValidate({ category: 'quest' });
    const respQuest = await j('GET', `/api/validate${q}&category=quest&limit=10&page=1`);
    ok('category=quest 变体语义与未缓存 validateProject({category}) 逐条一致', eq(respQuest.data.issues, questDirect.issues.slice(0, 10)) && eq(respQuest.data.summary, questDirect.summary), JSON.stringify({ http: respQuest.data.issues.length, direct: questDirect.issues.length }));

    clearValidateCache();
    await rawTimed('GET', `/api/validate${q}&limit=50&page=1`);
    const vb = await benchGet(`/api/validate${q}&limit=50&page=1`, 2, 9);
    metrics.validate = { cold_ms: cold.ms, p50: vb.p50, p95: vb.p95, min: vb.min, max: vb.max, bytes: vb.bytesMedian, budget_p95_ms: 500 };
    ok('热路径 /api/validate p95 ≤ 500ms（预算）', vb.p95 <= 500 && vb.last.status === 200, `p95=${vb.p95}ms p50=${vb.p50}ms`);

    console.log('\n[AB-056-4] 保存草稿后自动失效（PUT /api/assets/:id → 新 missing_media 告警出现/回滚恢复）');
    const itemRow = rdb.prepare("SELECT id, biz_key, data FROM asset WHERE project_id = ? AND category = 'item' ORDER BY id LIMIT 1").get(pid);
    ok('取得可写 item 资产用于草稿/发布验证', !!itemRow, JSON.stringify(itemRow && { id: itemRow.id, key: itemRow.biz_key }));
    const origData = JSON.parse(itemRow.data);
    // card 分类 schema 有 icon:string 字段，用其做草稿保存失效探针（写校验通过，读校验发现媒体缺失）
    const cardRow = rdb.prepare("SELECT id, biz_key, data FROM asset WHERE project_id = ? AND category = 'card' ORDER BY id LIMIT 1").get(pid);
    ok('取得 card 资产用于草稿保存探针（schema 含 icon:string）', !!cardRow, JSON.stringify(cardRow && { id: cardRow.id, key: cardRow.biz_key }));
    const cardData = JSON.parse(cardRow.data);
    const probeIcon = 'res://assets/ui/icons/item/__ab056_cache_probe_missing__.png';
    const probeSave = await rawTimed('PUT', `/api/assets/${encodeURIComponent(cardRow.id)}${q}`, { data: { ...cardData, icon: probeIcon } });
    ok('保存草稿（card.icon 指向不存在媒体）成功 200', probeSave.status === 200 && probeSave.json && probeSave.json.success === true, String(probeSave.text.slice(0, 200)));
    const valAfterSave = await rawTimed('GET', `/api/validate${q}`);
    const directAfterSave = freshDirectValidate({});
    const probeIssue = (valAfterSave.json.data.issues || []).find((i) => i.code === 'missing_media' && i.asset_id === cardRow.id && String(i.message).includes('__ab056_cache_probe_missing__'));
    ok('保存后缓存自动失效（X-Validate-Cache=miss）：HTTP 出现新 missing_media 告警且与未缓存实现逐条一致', valAfterSave.cacheHeader === 'miss' && !!probeIssue && eq(valAfterSave.json.data.issues, directAfterSave.issues) && eq(valAfterSave.json.data.summary, directAfterSave.summary), `cache=${valAfterSave.cacheHeader} issues=${valAfterSave.json.data.issues.length}`);
    const probeRevert = await j('PUT', `/api/assets/${encodeURIComponent(cardRow.id)}${q}`, { data: cardData });
    ok('恢复草稿数据成功 200', probeRevert.status === 200 && probeRevert.success === true);
    const valAfterRevert = await rawTimed('GET', `/api/validate${q}`);
    ok('恢复后缓存再次失效（miss）：告警消失且与未缓存实现逐条一致', valAfterRevert.cacheHeader === 'miss' && !valAfterRevert.json.data.issues.some((i) => i.code === 'missing_media' && i.asset_id === cardRow.id && String(i.message).includes('__ab056_cache_probe_missing__')) && eq(valAfterRevert.json.data.issues, freshDirectValidate({}).issues), `cache=${valAfterRevert.cacheHeader} issues=${valAfterRevert.json.data.issues.length}`);

    // ───────────────────────── AB-057：diff 增量/缓存 + blocked 汇总 ─────────────────────────
    console.log('\n[AB-057-1] 干净数据：diff 语义零差异 + blocked 汇总/分页 + 响应 ≤200KB');
    clearPublishDiffCache();
    const directClean = freshDirectDiff({});
    const d0 = await rawTimed('GET', `/api/publish/diff${q}`);
    const hd = d0.json && d0.json.data;
    ok('GET /api/publish/diff 200 且 files=0 / total_changes=0', d0.status === 200 && hd && Array.isArray(hd.files) && hd.files.length === 0 && hd.total_changes === 0 && directClean.files.length === 0 && directClean.total_changes === 0, JSON.stringify({ status: d0.status, files: hd && hd.files && hd.files.length }));
    ok('blocked 默认为按分类汇总（blocked_detail=summary，blocked_total 与核心结果逐条一致）',
      hd.blocked_detail === 'summary' && hd.blocked_total === directClean.blocked.length && Array.isArray(hd.blocked) && hd.blocked.every((g) => g && g.category && g.count > 0 && typeof g.reason === 'string'),
      JSON.stringify({ mode: hd.blocked_detail, total: hd.blocked_total, groups: hd.blocked && hd.blocked.length }));
    const dirByCat = {};
    for (const b of directClean.blocked) dirByCat[b.category] = (dirByCat[b.category] || 0) + 1;
    const httpByCat = Object.fromEntries((hd.blocked || []).map((g) => [g.category, g.count]));
    const sortedEntries = (o) => JSON.stringify(Object.entries(o).sort((a, b) => a[0].localeCompare(b[0])));
    ok('blocked 汇总各分类计数与核心 blocked 完全一致（11 类 2822 条）', sortedEntries(httpByCat) === sortedEntries(dirByCat) && Object.values(httpByCat).reduce((s, n) => s + n, 0) === directClean.blocked.length && Object.keys(httpByCat).length === 11, JSON.stringify(httpByCat));
    ok('干净全局 diff 响应体积 ≤ 200KB（预算）', d0.bytes <= 200 * 1024, `bytes=${d0.bytes}`);

    const directEquip = freshDirectDiff({ category: 'equip_set' });
    const dScoped = await j('POST', `/api/publish/diff${q}`, { category: 'equip_set' });
    ok('分类 scope diff 保留完整 blocked 明细且与核心结果逐条一致（equip_set）',
      dScoped.status === 200 && dScoped.success === true && eq(dScoped.data.files, directEquip.files) && eq(dScoped.data.blocked, directEquip.blocked) && dScoped.data.blocked_total === directEquip.blocked.length,
      JSON.stringify({ http: dScoped.data && dScoped.data.blocked && dScoped.data.blocked.length, direct: directEquip.blocked.length }));
    const directNpc = freshDirectDiff({ category: 'original_npc' });
    const dScopedNpc = await j('POST', `/api/publish/diff${q}`, { category: 'original_npc' });
    ok('original_npc 分类 scope blocked 数量/内容与核心一致（170 条）', eq(dScopedNpc.data.blocked, directNpc.blocked) && directNpc.blocked.length === 170, `n=${directNpc.blocked.length}`);

    // blocked 明细分页拼回与核心 blocked 完全一致
    const paged = [];
    let page = 1; let pagingOk = true; let totalSeen = 0;
    while (true) {
      const r = await j('GET', `/api/publish/diff${q}&blocked_detail=full&blocked_page=${page}&blocked_limit=500`);
      if (!(r.status === 200 && r.data && r.data.blocked_detail === 'paged' && Array.isArray(r.data.blocked))) { pagingOk = false; break; }
      totalSeen = r.data.blocked_total;
      paged.push(...r.data.blocked);
      if (!r.data.blocked_has_more) break;
      page += 1;
      if (page > 20) { pagingOk = false; break; }
    }
    ok('blocked 明细分页（500/页）可完整拼回并通过逐条深度对拍', pagingOk && totalSeen === directClean.blocked.length && eq(paged, directClean.blocked), `pages=${page} got=${paged.length} direct=${directClean.blocked.length}`);

    const pc = await j('GET', `/api/publish/pending-count${q}&exact=1`);
    ok('pending-count?exact=1 与 diff 同口径：pending_count=0、blocked_count=2822、diff_files=0',
      pc.status === 200 && pc.data && pc.data.pending_count === 0 && pc.data.blocked_count === directClean.blocked.length && pc.data.diff_files === directClean.files.length,
      JSON.stringify(pc.data));

    console.log('\n[AB-057-2] 热路径 diff 缓存命中 p95 / 体积');
    clearPublishDiffCache();
    await rawTimed('GET', `/api/publish/diff${q}`);
    const dbBench = await benchGet(`/api/publish/diff${q}`, 2, 9);
    metrics.publish_diff = { p50: dbBench.p50, p95: dbBench.p95, min: dbBench.min, max: dbBench.max, bytes_median: dbBench.bytesMedian, bytes_max: dbBench.bytesMax, budget_p95_ms: 1000, budget_bytes: 200 * 1024 };
    ok('热路径 /api/publish/diff p95 ≤ 1000ms（预算）', dbBench.p95 <= 1000 && dbBench.last.status === 200, `p95=${dbBench.p95}ms p50=${dbBench.p50}ms`);
    ok('热路径 /api/publish/diff 响应 ≤ 200KB（预算）', dbBench.bytesMax <= 200 * 1024, `bytes_median=${dbBench.bytesMedian} bytes_max=${dbBench.bytesMax}`);
    ok('HTTP 热路径返回 blocked 仍为汇总（语义稳定）', dbBench.last.json && dbBench.last.json.data.blocked_detail === 'summary' && dbBench.last.json.data.blocked_total === directClean.blocked.length);

    console.log('\n[AB-057-3] 有变更 diff：条目级增量结果与全量核心逐条一致（files/changes/total/blocked）');
    const newPrice = Number(origData.price ?? 0) + 7;
    const put3 = await j('PUT', `/api/assets/${encodeURIComponent(itemRow.id)}${q}`, { data: { ...origData, price: newPrice } });
    ok('保存价格草稿成功 200', put3.status === 200 && put3.success === true, JSON.stringify(put3).slice(0, 160));
    const directChanged = freshDirectDiff({});
    const dChanged = await rawTimed('GET', `/api/publish/diff${q}`);
    const hc = dChanged.json.data || {};
    const stripData = (files) => (files || []).map((f) => ({ path: f.path, changes: (f.changes || []).map(({ data, ...rest }) => rest) }));
    // HTTP files 额外带 fileDisplay 的 fingerprint/fingerprint_desc/fingerprint_reason 展示字段，对比核心语义时剥离
    const stripDisplay = (files) => (files || []).map(({ fingerprint, fingerprint_desc, fingerprint_reason, ...rest }) => rest);
    ok('变更 diff 与未缓存核心结果零差异（files / total_changes / removed_in_source / blocked）',
      dChanged.cacheHeader === 'miss' && eq(stripDisplay(hc.files), stripData(directChanged.files)) && hc.total_changes === directChanged.total_changes && eq(hc.removed_in_source, directChanged.removed_in_source) && hc.blocked_total === directChanged.blocked.length && hc.files.length === 1 && hc.files[0].path === directChanged.files[0].path,
      JSON.stringify({ cache: dChanged.cacheHeader, httpFiles: hc.files && hc.files.map((f) => f.path), directFiles: directChanged.files.map((f) => f.path), total: hc.total_changes, directTotal: directChanged.total_changes }));
    ok('fileDisplay 复用/探测的格式指纹为真实值（存在 fingerprint 与描述）',
      Array.isArray(hc.files) && hc.files[0] && hc.files[0].fingerprint && typeof hc.files[0].fingerprint_desc === 'string' && hc.files[0].fingerprint_reason === null,
      JSON.stringify(hc.files && hc.files[0] && { fp: hc.files[0].fingerprint, desc: hc.files[0].fingerprint_desc }));

    console.log('\n[AB-057-4] 发布 / 回滚后缓存自动失效（diff 与 validate 同步对拍）');
    const pub = await j('POST', `/api/publish${q}`, { asset_ids: [itemRow.id], include_prob: false, include_config: false });
    const jobId = pub.data && pub.data.job_id;
    ok('发布该资产成功并生成 job（写盘仅临时项目副本）', pub.status === 200 && pub.success === true && !!jobId && Array.isArray(pub.data.files) && pub.data.files.length === 1, JSON.stringify(pub).slice(0, 220));
    const directAfterPub = freshDirectDiff({});
    const dAfterPub = await rawTimed('GET', `/api/publish/diff${q}`);
    ok('发布后 diff 缓存自动失效（miss）：files=0 且与未缓存核心结果一致', dAfterPub.cacheHeader === 'miss' && dAfterPub.json.data.files.length === 0 && dAfterPub.json.data.total_changes === 0 && eq(dAfterPub.json.data.files, directAfterPub.files) && dAfterPub.json.data.total_changes === directAfterPub.total_changes, JSON.stringify({ cache: dAfterPub.cacheHeader, files: dAfterPub.json.data.files.length, total: dAfterPub.json.data.total_changes }));
    const dAfterPub2 = await rawTimed('GET', `/api/publish/diff${q}`);
    ok('发布后再次 diff 命中缓存（hit）', dAfterPub2.cacheHeader === 'hit' && dAfterPub2.json.data.total_changes === 0, `cache=${dAfterPub2.cacheHeader}`);
    const valAfterPub = await rawTimed('GET', `/api/validate${q}`);
    ok('发布后 validate 缓存自动失效（miss）且与未缓存实现逐条一致', valAfterPub.cacheHeader === 'miss' && eq(valAfterPub.json.data.issues, freshDirectValidate({}).issues) && eq(valAfterPub.json.data.summary, freshDirectValidate({}).summary), `cache=${valAfterPub.cacheHeader} issues=${valAfterPub.json.data.issues.length}`);

    const rb = await j('POST', `/api/publish/${encodeURIComponent(jobId)}/rollback${q}`, {});
    ok('回滚该 job 成功（HTTP 200）', rb.status === 200 && rb.success === true, JSON.stringify(rb).slice(0, 220));
    const directAfterRb = freshDirectDiff({});
    const dAfterRb = await rawTimed('GET', `/api/publish/diff${q}`);
    ok('回滚后 diff 缓存自动失效（miss）：回滚将源文件与台账还原为一致（files=0）且与未缓存核心结果一致',
      dAfterRb.cacheHeader === 'miss' && eq(dAfterRb.json.data.files, directAfterRb.files) && dAfterRb.json.data.total_changes === directAfterRb.total_changes && directAfterRb.files.length === 0,
      JSON.stringify({ cache: dAfterRb.cacheHeader, httpFiles: dAfterRb.json.data.files && dAfterRb.json.data.files.map((f) => f.path), directFiles: directAfterRb.files.map((f) => f.path), total: dAfterRb.json.data.total_changes, directTotal: directAfterRb.total_changes }));
    const valAfterRb = await rawTimed('GET', `/api/validate${q}`);
    ok('回滚后 validate 缓存自动失效（miss）且与未缓存实现逐条一致', valAfterRb.cacheHeader === 'miss' && eq(valAfterRb.json.data.issues, freshDirectValidate({}).issues) && eq(valAfterRb.json.data.summary, freshDirectValidate({}).summary), `cache=${valAfterRb.cacheHeader} issues=${valAfterRb.json.data.issues.length}`);

    console.log('\n[AB-057-5] 缓存统计与真实仓只读核对');
    const dsBefore = getPublishDiffCacheStats();
    freshDirectDiff({});
    const ds = getPublishDiffCacheStats();
    metrics.publish_diff_cache_stats = ds;
    ok('publisher diff 缓存命中统计正常（同数据二次调用 hits 增加、misses 不增、缓存有文件解析条目）', ds.hits === dsBefore.hits + 1 && ds.misses === dsBefore.misses && ds.resultSize >= 1 && ds.fileSize >= 1, JSON.stringify(ds));
    ok('真实游戏仓源文件与项目库只读零写入（size/mtime/sha 不变）',
      fs.statSync(realSrc).size === realBefore.size && fs.statSync(realSrc).mtimeMs === realBefore.mtimeMs && sha256(fs.readFileSync(realSrc, 'utf8')) === realBefore.sha256
      && (!realDbBefore || (fs.statSync(realDbPath).size === realDbBefore.size && fs.statSync(realDbPath).mtimeMs === realDbBefore.mtimeMs)),
      JSON.stringify({ realSrcBytes: realBefore.size }));

    console.log('\nPERF_METRICS_JSON:' + JSON.stringify(metrics));
  } catch (e) {
    console.error('测试异常：', e);
    console.error('--- 临时服务日志（尾部）---\n' + srvLog.slice(-2000));
    throw e;
  } finally {
    try { rdb && rdb.close(); } catch { /* noop */ }
    try { srv.kill(); } catch { /* noop */ }
  }
}

main().then(() => {
  console.log(`\n==== 通过 ${pass} / 失败 ${fail} ====`);
  if (fail > 0) process.exitCode = 1;
}).catch((e) => {
  console.error('测试异常：', e);
  process.exitCode = 1;
});
