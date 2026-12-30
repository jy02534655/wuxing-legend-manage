// tests/observability.test.mjs — 会话 BR（AB-PLAN-86 / AB-REQ-90 / A192）：可观测性端点模块回归
// 端口 5230（OBSERVABILITY_TEST_PORT 可覆盖）；隔离临时项目（自己建库、自造分类/资产/publish_job，不触碰真实项目）。
// 覆盖：
//   BR-1：metrics.js 只读有界采集（项目/分类/资产计数、最近 publish_job 成功/失败/回滚、只读分类 blocked、
//         BE/BF 缓存命中与缺失时 null+reason 降级）、有界慢请求环形缓冲与 TopN、采集前后项目库零写入；
//   BR-2：独立 routes/observability.js 的 /healthz、/readyz、/metrics 契约（mini express 挂载，不改 index.js），
//         与旧 /api/health 不冲突，慢请求中间件记录与环形上界；设计文档与源码一致、含 C 一行挂载示例、未宣称已挂载；
//   BR-3：本地只读/运行断言，全绿 exit 0。
// 用法：node asset-board/tests/observability.test.mjs
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const DOCS = path.resolve(ROOT, '..', 'docs');
const PORT = Number(process.env.OBSERVABILITY_TEST_PORT || 5230);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-br86-'));
// 隔离：必须在动态 import db.js / metrics.js 之前设置 DATA_DIR
process.env.ASSETBOARD_DATA_DIR = DATA_DIR;
const PROJECT_ID = 'proj_observability_test';
const PROJECT_PATH = path.join(DATA_DIR, 'proj');

let pass = 0;
let fail = 0;
const failed = [];
const section = (t) => console.log(`\n${t}`);
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; failed.push(name); console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); }
};
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sha256 = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

function snapshotDir(dir) {
  const out = {};
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const abs = path.join(d, e.name);
      if (e.isDirectory()) walk(abs);
      else out[path.relative(dir, abs).replace(/\\/g, '/')] = sha256(abs);
    }
  };
  walk(dir);
  return out;
}

async function main() {
  console.log(`observability.test.mjs（端口 ${PORT}，隔离临时项目 ${DATA_DIR}）`);

  // ─────────────── 临时项目夹具（最小确定性数据） ───────────────
  const dbMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/db.js')).href);
  const metricsMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/metrics.js')).href);
  const obsMod = await import(pathToFileURL(path.join(ROOT, 'server/src/routes/observability.js')).href);
  const routesSrc = fs.readFileSync(path.join(ROOT, 'server/src/routes/observability.js'), 'utf8');
  const metricsSrc = fs.readFileSync(path.join(ROOT, 'server/src/core/metrics.js'), 'utf8');
  const indexSrc = fs.readFileSync(path.join(ROOT, 'server/src/index.js'), 'utf8');

  fs.mkdirSync(PROJECT_PATH, { recursive: true });
  dbMod.registry.prepare('INSERT OR REPLACE INTO project (id,name,path,created_at) VALUES (?,?,?,?)')
    .run(PROJECT_ID, 'observability-test', PROJECT_PATH, '2026-12-30T00:00:00.000Z');
  const project = { id: PROJECT_ID, name: 'observability-test', path: PROJECT_PATH };
  const db = dbMod.getDb(project);
  const insCat = db.prepare('INSERT INTO category_def (key,name,group_name,id_prefix,key_field,schema_json,list_columns,editor,source_glob,default_source_kind,sort,enabled) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  for (const [key, name, readonly] of [['item', '道具', 0], ['quest', '任务', 0], ['monster', '怪物', 1], ['dungeon', '副本', 1]]) {
    insCat.run(key, name, '', key.toUpperCase(), 'id', '[]', '[]', 'generic', '', 'live', 1, 1);
  }
  const insAsset = db.prepare('INSERT INTO asset (id,project_id,category,biz_key,name,subtype,status,data,search_text,source_path,source_hash,entry_hash,source_kind,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
  const assets = [
    ['a_item_draft', 'item', 'i1', 'draft'],
    ['a_item_pub', 'item', 'i2', 'published'],
    ['a_mon_draft', 'monster', 'm1', 'draft'],
    ['a_mon_pub', 'monster', 'm2', 'published'],
    ['a_dungeon_draft', 'dungeon', 'd1', 'draft'],
  ];
  for (const [id, category, biz, status] of assets) {
    insAsset.run(id, PROJECT_ID, category, biz, id, '', status, '{}', '', '', '', '', 'live', '2026-12-30T00:00:00.000Z', '2026-12-30T00:00:00.000Z');
  }
  // 105 条 publish_job：最旧 5 条（done）应被 100 窗口截掉
  const insJob = db.prepare('INSERT INTO publish_job (id,project_id,type,scope,status,stats,error,created_at,finished_at) VALUES (?,?,?,?,?,?,?,?,?)');
  const BASE_TS = Date.parse('2026-12-30T00:00:00.000Z');
  const statusOf = (i) => {
    if (i < 5) return 'done'; // 窗口外
    if (i < 25) return 'failed';
    if (i < 45) return 'rolled_back';
    if (i < 55) return 'pending';
    if (i === 55) return 'unexpected';
    return 'done';
  };
  for (let i = 0; i < 105; i += 1) {
    const at = new Date(BASE_TS + i * 1000).toISOString();
    insJob.run(`job-${String(i).padStart(3, '0')}`, PROJECT_ID, 'publish', '{}', statusOf(i), '{}', i === 24 ? 'simulated failure' : '', at, i < 55 ? at : at);
  }
  dbMod.closeDb(PROJECT_ID);
  const dbSnapshotBefore = snapshotDir(path.join(PROJECT_PATH, '.asset-board'));
  ok('临时项目库已生成（只读采集前快照）', Object.keys(dbSnapshotBefore).length > 0);

  // ─────────────── [1] 环形缓冲单元 ───────────────
  section('[1] 慢请求环形缓冲上界与 TopN（createSlowRequestStore）');
  {
    const store = metricsMod.createSlowRequestStore({ capacity: 5, thresholdMs: 100 });
    ok('低阈值以下请求不被记录', store.record({ method: 'get', path: '/ignored?token=x', status: 200, duration_ms: 99.9 }) === false);
    ok('非法耗时不被记录', store.record({ method: 'GET', path: '/bad', status: 200, duration_ms: 'NaN' }) === false);
    for (let i = 0; i < 12; i += 1) {
      store.record({ method: 'get', path: `/p/${i}?token=secret#frag`, status: 200 + i, duration_ms: 100 + i * 10, at: `2026-12-30T00:00:${String(i).padStart(2, '0')}.000Z` });
    }
    const st = store.stats();
    ok('容量上界：size=5 且 total_recorded=12', st.capacity === 5 && st.size === 5 && st.total_recorded === 12, JSON.stringify(st));
    ok('溢出覆盖计数 overwritten=7', st.overwritten === 7, String(st.overwritten));
    ok('max_ms 为当前缓冲最大值 210', st.max_ms === 210, String(st.max_ms));
    const all = store.list();
    ok('list 仅保留最新 5 条（p/7..p/11）', eq(all.map((x) => x.path), ['/p/7', '/p/8', '/p/9', '/p/10', '/p/11']), JSON.stringify(all.map((x) => x.path)));
    ok('query 与 fragment 已被剥离、method 大写', all.every((x) => !x.path.includes('?') && !x.path.includes('#') && x.method === 'GET'));
    ok('list(limit) 取最新 limit 条且保持时间序', eq(store.list(2).map((x) => x.path), ['/p/10', '/p/11']));
    ok('top(3) 按耗时降序', eq(store.top(3).map((x) => x.duration_ms), [210, 200, 190]), JSON.stringify(store.top(3).map((x) => x.duration_ms)));
    ok('top(n) 有界不超过缓冲 size', store.top(99).length === 5);
    store.reset();
    ok('reset 清空缓冲与统计', store.stats().size === 0 && store.stats().total_recorded === 0 && store.list().length === 0);
    ok('默认缓冲常量 200 / 500ms / TopN 10', metricsMod.DEFAULT_SLOW_CAPACITY === 200 && metricsMod.DEFAULT_SLOW_THRESHOLD_MS === 500 && metricsMod.DEFAULT_SLOW_TOP_N === 10);
  }

  // ─────────────── mini express 应用（不改 index.js） ───────────────
  const require = createRequire(path.join(ROOT, 'server', 'package.json'));
  const express = require('express');
  const app = express();
  app.use(express.json());
  // 旧 /api/health 保留（验证可观测性路由不冲突）
  app.get('/api/health', (req, res) => res.json({ success: true, data: { ok: true, name: 'asset-board' } }));
  // 可选慢请求中间件（测试用自定义 store：阈值 10ms / 容量 3）
  const mwStore = metricsMod.createSlowRequestStore({ capacity: 3, thresholdMs: 10 });
  const testMw = metricsMod.createSlowRequestMiddleware({ store: mwStore, thresholdMs: 10 });
  app.use(testMw);
  app.get('/__test/fast', (req, res) => res.json({ ok: true }));
  app.get('/__test/slow/:i', (req, res) => {
    setTimeout(() => res.json({ slow: req.params.i }), 40);
  });
  app.use('/api/observability', obsMod.default);
  const srv = app.listen(PORT, '127.0.0.1');
  await new Promise((resolve, reject) => { srv.once('listening', resolve); srv.once('error', reject); });

  const j = async (method, p, body) => {
    const r = await fetch(BASE + p, {
      method,
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10000),
    });
    let data = null;
    try { data = await r.json(); } catch { data = null; }
    return { status: r.status, body: data };
  };

  try {
    // ─────────────── [2] 慢请求中间件 ───────────────
    section('[2] 可选慢请求中间件（自定义 store，阈值 10ms / 容量 3）');
    const fast = await j('GET', '/__test/fast');
    ok('快速请求正常响应', fast.status === 200 && fast.body.ok === true);
    ok('快速请求未达阈值不入缓冲', mwStore.stats().size === 0 && mwStore.stats().total_recorded === 0);
    for (let i = 0; i < 5; i += 1) {
      const r = await j('GET', `/__test/slow/${i}?token=secret`);
      ok(`慢请求 ${i} 正常返回`, r.status === 200 && r.body.slow === String(i));
    }
    const mwSt = mwStore.stats();
    ok('5 次慢请求入缓冲且容量封顶 3（覆盖 2）', mwSt.size === 3 && mwSt.total_recorded === 5 && mwSt.overwritten === 2, JSON.stringify(mwSt));
    const mwList = mwStore.list();
    ok('仅保留最近 3 条且路径无 query/token', eq(mwList.map((x) => x.path), ['/__test/slow/2', '/__test/slow/3', '/__test/slow/4']), JSON.stringify(mwList.map((x) => x.path)));
    ok('中间件记录含 method/status/duration_ms(>=10)/at', mwList.every((x) => x.method === 'GET' && x.status === 200 && x.duration_ms >= 10 && typeof x.at === 'string'));
    const mwTop = mwStore.top(2);
    ok('中间件 TopN 按耗时降序且长度为 2', mwTop.length === 2 && mwTop[0].duration_ms >= mwTop[1].duration_ms);

    // ─────────────── [3] 端点契约 ───────────────
    section('[3] 端点契约（/api/observability/healthz | readyz | metrics）');
    const legacy = await j('GET', '/api/health');
    ok('旧 /api/health 契约不变', legacy.status === 200 && legacy.body.success === true && legacy.body.data.ok === true && legacy.body.data.name === 'asset-board');

    const hz = await j('GET', '/api/observability/healthz?project=not-exist');
    ok('healthz 200 且不依赖项目/DB', hz.status === 200 && hz.body.success === true && hz.body.data.status === 'ok' && hz.body.data.service === 'asset-board');
    ok('healthz 返回 uptime_s 与 time', typeof hz.body.data.uptime_s === 'number' && typeof hz.body.data.time === 'string');

    const rz = await j('GET', '/api/observability/readyz');
    ok('readyz 200 ready=true', rz.status === 200 && rz.body.success === true && rz.body.data.ready === true && rz.body.data.status === 'ready');
    ok('readyz 含 checks（registry/projects）', Array.isArray(rz.body.data.checks) && rz.body.data.checks.length === 2 && rz.body.data.checks.every((c) => c.ok === true));
    const rzp = rz.body.data.projects && rz.body.data.projects[0];
    ok('readyz 报告项目库可读与导入覆盖状态', !!rzp && rzp.db_ok === true && rzp.import && typeof rzp.import.expected_categories === 'number' && typeof rzp.import.imported_categories === 'number' && typeof rzp.import.ready === 'boolean');
    ok('readyz 含 import_ready 与 warnings 字段', typeof rz.body.data.import_ready === 'boolean' && Array.isArray(rz.body.data.warnings));

    metricsMod.resetSlowRequests();
    metricsMod.recordSlowRequest({ method: 'GET', path: '/api/manual/a?token=abc', status: 200, duration_ms: 1500 });
    metricsMod.recordSlowRequest({ method: 'POST', path: '/api/manual/b', status: 500, duration_ms: 800 });
    metricsMod.recordSlowRequest({ method: 'GET', path: '/api/manual/c', status: 200, duration_ms: 600 });
    metricsMod.recordSlowRequest({ method: 'GET', path: '/api/manual/fast', status: 200, duration_ms: 10 });
    const mt = await j('GET', '/api/observability/metrics?top=2');
    ok('metrics 200 success=true 且 schema_version=1', mt.status === 200 && mt.body.success === true && mt.body.data.schema_version === 1);
    const md = mt.body.data;
    ok('metrics readonly=true 与 generated_at/uptime_s', md.readonly === true && typeof md.generated_at === 'string' && typeof md.uptime_s === 'number');
    ok('项目数=1 且 registry 正常', md.projects_total === 1 && md.registry.ok === true && md.registry.projects_total === 1);
    const p0 = md.projects && md.projects[0];
    ok('分类计数：categories_total=4，有资产分类=3', !!p0 && p0.db_ok === true && p0.categories_total === 4 && p0.categories_with_assets === 3, JSON.stringify(p0));
    ok('资产计数：assets_total=5 / drafts=3 / published=2', p0.assets_total === 5 && p0.drafts === 3 && p0.published === 2);
    ok('只读分类 blocked：2 类（dungeon/monster）、3 条资产', p0.readonly_blocked.category_count === 2 && p0.readonly_blocked.asset_count === 3 && eq(p0.readonly_blocked.categories, ['dungeon', 'monster']), JSON.stringify(p0.readonly_blocked));
    ok('totals 与项目行一致且不泄露内部 publish_jobs 字段', md.totals.assets === 5 && md.totals.drafts === 3 && md.totals.readonly_blocked_assets === 3 && !('publish_jobs' in p0));
    ok('最近 publish_job 窗口有界 100（共 105 条）', md.publish_jobs.window === 100 && md.publish_jobs.total === 100, JSON.stringify(md.publish_jobs));
    ok('最近 publish_job 成功/失败/回滚/待定/其它计数正确（49/20/20/10/1）',
      md.publish_jobs.success === 49 && md.publish_jobs.failed === 20 && md.publish_jobs.rolled_back === 20 && md.publish_jobs.pending === 10 && md.publish_jobs.other === 1,
      JSON.stringify(md.publish_jobs));
    ok('last 指向最新 job-104（done）', md.publish_jobs.last && md.publish_jobs.last.id === 'job-104' && md.publish_jobs.last.status === 'done');
    ok('BE 缓存统计可用（domain）', md.cache.domain.stats && md.cache.domain.reason === null && md.cache.domain.stats.domain && typeof md.cache.domain.stats.domain.hits === 'number' && md.cache.domain.stats.preview && typeof md.cache.domain.stats.preview.hits === 'number');
    ok('BF 缓存统计可用（validate）', md.cache.validate.stats && md.cache.validate.reason === null && typeof md.cache.validate.stats.hits === 'number');
    ok('metrics ?top=2 返回慢请求 TopN 2 条（1500/800）且脱敏', md.slow_requests.top_n === 2 && eq(md.slow_requests.top.map((x) => x.duration_ms), [1500, 800]) && eq(md.slow_requests.top.map((x) => x.path), ['/api/manual/a', '/api/manual/b']));
    ok('慢请求缓冲统计：capacity=200 / size=3 / total_recorded=3', md.slow_requests.capacity === 200 && md.slow_requests.size === 3 && md.slow_requests.total_recorded === 3 && md.slow_requests.recent.length === 3);
    const mtHigh = await j('GET', '/api/observability/metrics?top=999');
    ok('?top=999 钳制到上限 50', mtHigh.status === 200 && mtHigh.body.data.slow_requests.top_n === 50);
    const mtLow = await j('GET', '/api/observability/metrics?top=0');
    ok('?top=0 钳制到下限 1', mtLow.status === 200 && mtLow.body.data.slow_requests.top_n === 1);

    // 默认缓冲上界经 /metrics 验证：写入 205 条 → 仅保留 200，recent 仅 20，TopN 默认 10
    metricsMod.resetSlowRequests();
    for (let i = 0; i < 205; i += 1) {
      metricsMod.recordSlowRequest({ method: 'GET', path: `/bulk/${i}`, status: 200, duration_ms: 600 + i });
    }
    const mtBulk = await j('GET', '/api/observability/metrics');
    const sb = mtBulk.body.data.slow_requests;
    ok('默认缓冲上界：size=200 / total_recorded=205 / overwritten=5', sb.size === 200 && sb.total_recorded === 205 && sb.overwritten === 5, JSON.stringify({ size: sb.size, total: sb.total_recorded, overwritten: sb.overwritten }));
    ok('recent 仅保留最近 20 条（/bulk/185..204）', sb.recent.length === 20 && sb.recent[0].path === '/bulk/185' && sb.recent[19].path === '/bulk/204');
    ok('默认 TopN=10 且按耗时降序（804..795）', sb.top_n === 10 && sb.top.length === 10 && eq(sb.top.map((x) => x.duration_ms), [804, 803, 802, 801, 800, 799, 798, 797, 796, 795]));
    metricsMod.resetSlowRequests();

    // ─────────────── [4] 采集纯只读 / 缓存缺失降级 ───────────────
    section('[4] 只读零写入与缓存缺失优雅降级');
    const degraded = await metricsMod.collectMetrics({
      cacheProviders: {
        domain: null,
        validate: async () => { throw new Error('模拟缓存模块缺失'); },
      },
    });
    ok('缓存模块缺失时 domain.stats=null 且带 reason', degraded.cache.domain.stats === null && typeof degraded.cache.domain.reason === 'string' && degraded.cache.domain.reason.length > 0, JSON.stringify(degraded.cache.domain));
    ok('缓存 provider 抛错时 validate.stats=null 且带 reason', degraded.cache.validate.stats === null && /不可用/.test(degraded.cache.validate.reason || ''), JSON.stringify(degraded.cache.validate));
    ok('缓存降级不影响其它指标采集', degraded.totals.assets === 5 && degraded.publish_jobs.total === 100);
    const nullReturn = await metricsMod.collectMetrics({ cacheProviders: { domain: async () => null, validate: async () => null } });
    ok('缓存 provider 返回 null 时同样 stats=null 且有 reason', nullReturn.cache.domain.stats === null && /返回空/.test(nullReturn.cache.domain.reason || '') && nullReturn.cache.validate.stats === null);
    const dbSnapshotAfter = snapshotDir(path.join(PROJECT_PATH, '.asset-board'));
    ok('采集/端点调用前后临时项目库文件字节完全一致（零写入、零 -wal/-shm 旁路文件）', eq(dbSnapshotBefore, dbSnapshotAfter), `before=${Object.keys(dbSnapshotBefore).join(',')} after=${Object.keys(dbSnapshotAfter).join(',')}`);

    // ─────────────── [5] 源码边界与设计文档一致性 ───────────────
    section('[5] 源码边界、未自行挂载与设计文档一致性');
    ok('index.js 未被挂载 observability（不含 observability 引用）', !indexSrc.includes('observability'));
    ok('observability.js 为独立 Router 且提供三端点', /r\.get\('\/healthz'/.test(routesSrc) && /r\.get\('\/readyz'/.test(routesSrc) && /r\.get\('\/metrics'/.test(routesSrc));
    ok('observability.js 导出慢请求中间件', routesSrc.includes('createSlowRequestMiddleware') && routesSrc.includes('slowRequestMiddleware'));
    ok('metrics.js 不持久化（无 INSERT/UPDATE/DELETE/DROP/CREATE 语句）', !/\b(INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|DROP\s+TABLE|CREATE\s+TABLE)\b/i.test(metricsSrc));
    ok('metrics.js 使用只读 SQLite 连接（readOnly: true）', metricsSrc.includes('readOnly: true'));
    const designPath = path.join(DOCS, '可观测性设计-2026-12-30.md');
    const design = fs.existsSync(designPath) ? fs.readFileSync(designPath, 'utf8') : '';
    ok('设计文档 docs/可观测性设计-2026-12-30.md 存在', design.length > 0);
    ok('设计文档包含三端点与一行挂载示例', design.includes('/healthz') && design.includes('/readyz') && design.includes('/metrics') && design.includes("app.use('/api/observability', observabilityRoutes)"));
    ok('设计文档明确未自行挂载 / 未改 index.js', design.includes('未自行挂载') || design.includes('未挂载') || design.includes('不修改'));
    ok('设计文档口径与源码一致（200/500/100/50/TopN）', design.includes('200') && design.includes('500') && design.includes('100') && design.includes('50'));
  } finally {
    await new Promise((resolve) => srv.close(resolve));
  }

  console.log(`\nobservability.test.mjs: 通过 ${pass} / 失败 ${fail}`);
  if (fail) console.log('失败项：\n - ' + failed.join('\n - '));
  process.exitCode = fail ? 1 : 0;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
