// tests/audit_timeline.test.mjs — 会话 CD（AB-PLAN-98 / AB-REQ-102 / A204）：操作审计时间线与合规导出
// 端口 5218（AUDIT_TIMELINE_PORT 可覆盖）；临时目录 + 临时项目，样本 change_log 写入临时项目库后只读查询。
// 覆盖：
//   1) 独立只读路由 routes/auditAnalytics.js（未挂载到 index.js）契约、字段白名单、只读零写入
//   2) /timeline 筛选（实体/动作/操作者/时间范围/关键词/敏感）、分页边界与 K（security_paging）口径一致
//   3) /summary 按实体/动作/日期聚合与敏感操作计数（与原始样本复算一致）
//   4) /export?format=csv|json 有界导出、BOM/CRLF、敏感字段遮蔽（令牌/密码/Authorization/api_key/内联 Bearer/JWT）
//   5) web/src/lib/auditTimeline.js 纯函数：中文标签对齐 fieldLabels.js、分组、筛选、敏感标记、导出文本、跳转目标
//   6) web/src/views/AuditTimeline.vue SFC 编译与只读视图契约；交接文档 docs/交接-P2-CD到C.md 挂载说明
// 用法：node asset-board/tests/audit_timeline.test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const WEB = path.join(ROOT, 'web', 'src');
const DOCS = path.resolve(ROOT, '..', 'docs');
const DOC_SELF = path.join(DOCS, '交接-P2-CD到C.md');
const PORT = Number(process.env.AUDIT_TIMELINE_PORT || 5218);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-cd98-'));
process.env.ASSETBOARD_DATA_DIR = DATA_DIR;
const PROJECT_ID = 'proj_audit_timeline_test';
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
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
const readWeb = (...p) => fs.readFileSync(path.join(WEB, ...p), 'utf8');

const SECRETS = [
  'SECRET_TOKEN_CD_TOKEN_001',
  'SECRET_BEARER_CD_002',
  'SECRET_APIKEY_CD_003',
  'SECRET_PASSWORD_CD_004',
  'SECRET_INLINE_CD_005',
  'SECRET_QUERY_CD_006',
  'SECRET_LIST_CD_007',
  'SECRET_GM_CD_008',
];
const containsAnySecret = (text) => SECRETS.some((s) => String(text).includes(s));

// 样本 change_log：17 条具名样本（覆盖敏感/非敏感、遮蔽字段、坏 JSON、各实体）+ 520 条批量资产记录（分页上限可测）
function buildSamples() {
  const list = [];
  const add = (id, created_at, entity, entity_id, action, operator, changes) => {
    list.push({
      id,
      project_id: PROJECT_ID,
      entity,
      entity_id,
      action,
      operator,
      changes: typeof changes === 'string' ? changes : JSON.stringify(changes),
      created_at,
    });
  };
  // 敏感字段遮蔽样本（含嵌套对象、数组、内联 Bearer、?token= 查询串）
  add('chg_sp_token', '2026-12-30T12:00:05.000Z', 'asset', 'ast_secret_row', 'update', 'user', {
    category: 'item',
    biz_key: 'health_potion',
    price: { old: 10, new: 12 },
    token: 'SECRET_TOKEN_CD_TOKEN_001',
    nested: {
      authorization: 'Bearer SECRET_BEARER_CD_002',
      api_key: 'SECRET_APIKEY_CD_003',
      password: 'SECRET_PASSWORD_CD_004',
      keep: 'visible_nested_value',
    },
    note: 'call with Bearer SECRET_INLINE_CD_005 and ?token=SECRET_QUERY_CD_006',
    list: [{ name: 'ok', secret: 'SECRET_LIST_CD_007' }],
  });
  add('chg_sp_del', '2026-12-30T11:00:00.000Z', 'asset', 'ast_delete_row', 'delete', 'user', {
    category: 'monster', biz_key: 'mob_old', force: true, relations: 2,
  });
  add('chg_sp_gm', '2026-12-29T10:00:00.000Z', 'gm', 'set_gold', 'action', 'user', {
    args: { value: 999, token: 'SECRET_GM_CD_008' },
  });
  add('chg_sp_pub', '2026-12-29T09:00:00.000Z', 'publish', 'job_cd_001', 'publish', 'user', {
    files: 2, assets: 3, changes: 4,
  });
  add('chg_sp_rollback', '2026-12-29T09:30:00.000Z', 'publish', 'job_cd_001', 'rollback', 'user', { ok: true });
  add('chg_sp_save_restore', '2026-12-28T08:00:00.000Z', 'save', 'char_cd.sav', 'restore', 'user', {
    bak_dir: 'saves_cd_1', pre_restore_backup: 'snap_1',
  });
  add('chg_sp_save_backup', '2026-12-28T08:05:00.000Z', 'save', 'char_cd.sav', 'backup', 'user', { backup: 'saves_cd_bak' });
  add('chg_sp_config_update', '2026-12-28T08:10:00.000Z', 'config', 'balance.json', 'update', 'user', { version: 3 });
  add('chg_sp_config_rollback', '2026-12-28T08:11:00.000Z', 'config', 'balance.json', 'rollback', 'user', { to: 2, version: 4 });
  add('chg_sp_badjson', '2026-12-27T07:00:00.000Z', 'asset', 'ast_bad_json', 'update', 'system', '{not-valid-json');
  add('chg_sp_batch', '2026-12-27T07:10:00.000Z', 'asset', 'batch', 'batch_update', 'user', {
    op: 'set', field: 'price', updated: 3, skipped: 0,
  });
  add('chg_sp_import', '2026-12-27T07:20:00.000Z', 'import', 'all', 'import', 'system', { stats: { assets: 10 } });
  add('chg_sp_rename', '2026-12-26T06:00:00.000Z', 'asset', 'ast_rename_1', 'rename_cascade', 'user', {
    category: 'item', from: 'old_key', to: 'new_key', cascaded: 2,
  });
  add('chg_sp_prob_delete', '2026-12-26T06:10:00.000Z', 'prob_entry', 'pe_cd_1', 'delete', 'user', { target_key: 'wood_sword' });
  add('chg_sp_create', '2026-12-26T06:20:00.000Z', 'asset', 'ast_create_1', 'create', 'user', { category: 'npc', biz_key: 'npc_cd' });
  add('chg_sp_import_json', '2026-12-25T05:00:00.000Z', 'import_json', 'all', 'import', 'system', { backups: 1 });
  add('chg_sp_regression', '2026-12-25T05:10:00.000Z', 'publish', 'job_cd_002', 'regression', 'system', {
    status: 'passed', exit_code: 0, scenarios: [],
  });

  // 520 条批量资产记录：动作 更新/新建/删除 循环，操作者 user/system 循环，日期 20~24
  for (let i = 0; i < 520; i++) {
    const day = 20 + (i % 5);
    const baseSec = 8 * 3600 + i;
    const hh = String(Math.floor(baseSec / 3600)).padStart(2, '0');
    const mm = String(Math.floor((baseSec % 3600) / 60)).padStart(2, '0');
    const ss = String(baseSec % 60).padStart(2, '0');
    const action = i % 3 === 0 ? 'update' : (i % 3 === 1 ? 'create' : 'delete');
    add(
      `chg_bulk_${String(i).padStart(4, '0')}`,
      `2026-12-${String(day).padStart(2, '0')}T${hh}:${mm}:${ss}.000Z`,
      'asset',
      `ast_bulk_${i}`,
      action,
      i % 4 === 0 ? 'system' : 'user',
      { category: 'item', biz_key: `bulk_item_${i}`, price: { old: i, new: i + 1 }, seq: i },
    );
  }
  return list;
}

function snapshotDb(db) {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map((x) => x.name);
  const out = {};
  for (const t of tables) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(t)) continue;
    out[t] = db.prepare(`SELECT * FROM "${t}"`).all().map((row) => JSON.stringify(row)).sort();
  }
  return JSON.stringify(out);
}

function expectedSummary(rows) {
  const entityMap = new Map();
  const actionMap = new Map();
  const dateMap = new Map();
  let sensitiveTotal = 0;
  for (const r of rows) {
    if (r.sensitive) sensitiveTotal += 1;
    const day = String(r.created_at).slice(0, 10);
    if (!entityMap.has(r.entity)) entityMap.set(r.entity, { entity: r.entity, count: 0, sensitive_count: 0 });
    const em = entityMap.get(r.entity);
    em.count += 1;
    if (r.sensitive) em.sensitive_count += 1;
    if (!actionMap.has(r.action)) actionMap.set(r.action, { action: r.action, count: 0, sensitive_count: 0 });
    const am = actionMap.get(r.action);
    am.count += 1;
    if (r.sensitive) am.sensitive_count += 1;
    if (!dateMap.has(day)) dateMap.set(day, { date: day, count: 0, sensitive_count: 0 });
    const dm = dateMap.get(day);
    dm.count += 1;
    if (r.sensitive) dm.sensitive_count += 1;
  }
  return {
    total: rows.length,
    sensitive_total: sensitiveTotal,
    by_entity: [...entityMap.values()].sort((a, b) => b.count - a.count || a.entity.localeCompare(b.entity)),
    by_action: [...actionMap.values()].map((x) => ({ ...x, sensitive: x.count > 0 && x.sensitive_count === x.count }))
      .sort((a, b) => b.count - a.count || a.action.localeCompare(b.action)),
    by_date: [...dateMap.values()].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)),
  };
}

async function main() {
  console.log(`audit_timeline.test.mjs（端口 ${PORT}，临时数据目录 ${DATA_DIR}）`);

  const dbMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/db.js')).href);
  const routeMod = await import(pathToFileURL(path.join(ROOT, 'server/src/routes/auditAnalytics.js')).href);
  const fieldLabels = await import(pathToFileURL(path.join(WEB, 'lib/fieldLabels.js')).href);
  const lib = await import(pathToFileURL(path.join(WEB, 'lib/auditTimeline.js')).href);
  const serverRequire = createRequire(path.join(ROOT, 'server', 'package.json'));
  const webRequire = createRequire(path.join(ROOT, 'web', 'package.json'));
  const express = serverRequire('express');

  const routeSrc = fs.readFileSync(path.join(ROOT, 'server/src/routes/auditAnalytics.js'), 'utf8');
  const routeCode = stripComments(routeSrc);
  const indexSrc = fs.readFileSync(path.join(ROOT, 'server/src/index.js'), 'utf8');
  const projectSrc = fs.readFileSync(path.join(ROOT, 'server/src/routes/project.js'), 'utf8');
  const gmSrc = fs.readFileSync(path.join(ROOT, 'server/src/routes/gm.js'), 'utf8');
  const viewSrc = readWeb('views', 'AuditTimeline.vue');
  const logsSrc = readWeb('views', 'Logs.vue');
  const libSrc = readWeb('lib', 'auditTimeline.js');

  // ─────────────── 临时项目 + 样本 change_log 写入（仅测试夹具） ───────────────
  fs.mkdirSync(PROJECT_PATH, { recursive: true });
  dbMod.registry.prepare('INSERT OR REPLACE INTO project (id,name,path,created_at) VALUES (?,?,?,?)')
    .run(PROJECT_ID, 'audit-timeline-test', PROJECT_PATH, '2026-12-30T00:00:00.000Z');
  const project = { id: PROJECT_ID, name: 'audit-timeline-test', path: PROJECT_PATH };
  const db = dbMod.getDb(project);
  const samples = buildSamples();
  const ins = db.prepare('INSERT INTO change_log (id, project_id, entity, entity_id, action, changes, operator, created_at) VALUES (?,?,?,?,?,?,?,?)');
  db.exec('BEGIN');
  try {
    for (const s of samples) ins.run(s.id, s.project_id, s.entity, s.entity_id, s.action, s.changes, s.operator, s.created_at);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  const EXPECTED = samples.map((s) => ({ ...s, sensitive: routeMod.isSensitiveOperation(s.entity, s.action) }));
  const countWhere = (fn) => EXPECTED.filter(fn).length;
  const TOTAL = EXPECTED.length;

  // 独立挂载到测试 express 应用（不经过 index.js，不改线上挂载）
  const app = express();
  app.use(express.json());
  app.use('/api/audit-analytics', routeMod.default);
  const server = await new Promise((resolve, reject) => {
    const s = app.listen(PORT, '127.0.0.1', () => resolve(s));
    s.on('error', reject);
  });

  const Q = `?project=${encodeURIComponent(PROJECT_ID)}`;
  const qs = (extra = '') => (extra ? `${Q}&${extra}` : Q);
  const req = async (p, opts = {}) => {
    const r = await fetch(BASE + p, opts);
    // 用 arrayBuffer + Buffer.toString 保留 UTF-8 BOM（fetch 的 r.text() 会吞掉开头 BOM，无法验证 CSV 口径）
    const text = Buffer.from(await r.arrayBuffer()).toString('utf8');
    let json = null;
    try { json = JSON.parse(text); } catch { /* 非 JSON（CSV 等） */ }
    return { status: r.status, headers: r.headers, text, json };
  };
  const getTimeline = async (extra = '') => req(`/api/audit-analytics/timeline${qs(extra)}`);
  const getSummary = async (extra = '') => req(`/api/audit-analytics/summary${qs(extra)}`);

  try {
    // ─────────────── [0] 静态边界与挂载契约 ───────────────
    section('[0] 静态边界：独立只读路由 / 未自行挂载 / 不改既有路由');
    ok('auditAnalytics.js default export 是 express Router（函数）', typeof routeMod.default === 'function');
    ok('导出常量 MAX_LIMIT=500 / DEFAULT_LIMIT=50 / DEFAULT_EXPORT_ROWS=500 / MAX_EXPORT_ROWS=5000',
      routeMod.MAX_LIMIT === 500 && routeMod.DEFAULT_LIMIT === 50 && routeMod.DEFAULT_EXPORT_ROWS === 500 && routeMod.MAX_EXPORT_ROWS === 5000);
    ok('字段白名单 ROW_FIELDS 不含 project_id / 含 id,entity,entity_id,action,operator,created_at,date,changes,sensitive',
      Array.isArray(routeMod.ROW_FIELDS) && !routeMod.ROW_FIELDS.includes('project_id')
      && ['id', 'entity', 'entity_id', 'action', 'operator', 'created_at', 'date', 'changes', 'sensitive'].every((f) => routeMod.ROW_FIELDS.includes(f)));
    ok('源码（去注释）无 INSERT / UPDATE … SET / DELETE FROM / logChange / db.exec 写调用',
      !/\bINSERT\b/i.test(routeCode) && !/\bDELETE\s+FROM\b/i.test(routeCode) && !/\bUPDATE\s+[A-Za-z_]+\s+SET\b/i.test(routeCode)
      && !/logChange\s*\(/.test(routeCode) && !/db\.exec\s*\(/.test(routeCode));
    ok('index.js 未挂载 auditAnalytics（由 C 按交接挂载）', !/auditAnalytics|audit-analytics/.test(indexSrc));
    ok('routes/project.js 与 routes/gm.js 未被改动接入 auditAnalytics', !/auditAnalytics|audit-analytics/.test(projectSrc) && !/auditAnalytics|audit-analytics/.test(gmSrc));
    ok('路由源码保留给 C 的一行挂载说明', routeSrc.includes("app.use('/api/audit-analytics', auditAnalyticsRoutes)"));
    ok('测试夹具：样本 change_log 已写入临时项目库（537 条 = 17 具名 + 520 批量）', TOTAL === 537 && db.prepare('SELECT COUNT(*) c FROM change_log WHERE project_id = ?').get(PROJECT_ID).c === 537);

    // ─────────────── [1] /timeline 基本、排序、白名单、K 分页口径 ───────────────
    section('[1] /timeline 基本契约、字段白名单与 K 分页口径');
    const t0 = await getTimeline();
    ok('默认返回 200 / success=true / 只读标记 / source=change_log', t0.status === 200 && t0.json && t0.json.success === true
      && t0.json.data.read_only === true && t0.json.data.source === 'change_log');
    ok('默认 limit=50 分页：total=537 / items=50 / paginated=true / page=1 / has_more=true',
      t0.json.data.limit === 50 && t0.json.data.page === 1 && t0.json.data.total === TOTAL
      && t0.json.data.items.length === 50 && t0.json.data.paginated === true && t0.json.data.has_more === true,
      JSON.stringify({ limit: t0.json.data && t0.json.data.limit, n: t0.json.data && t0.json.data.items && t0.json.data.items.length }));
    const items0 = t0.json.data.items;
    ok('每行字段都在白名单内且不含 project_id', items0.every((it) => Object.keys(it).every((k) => routeMod.ROW_FIELDS.includes(k)) && !('project_id' in it)));
    const sortedOk = items0.every((it, i) => i === 0 || (items0[i - 1].created_at > it.created_at)
      || (items0[i - 1].created_at === it.created_at && items0[i - 1].id > it.id));
    ok('排序：created_at DESC, id DESC', sortedOk);
    ok('最新一条为 2026-12-30T12:00:05.000Z / chg_sp_token', items0[0].id === 'chg_sp_token' && items0[0].created_at === '2026-12-30T12:00:05.000Z');
    ok('date 字段 = created_at 前 10 位', items0.every((it) => it.date === it.created_at.slice(0, 10)));

    const tNeg = await getTimeline('limit=-5&page=1');
    ok('limit=-5 夹到 1（不拉全量）', tNeg.status === 200 && tNeg.json.data.limit === 1 && tNeg.json.data.items.length === 1);
    const tZero = await getTimeline('limit=0&page=1');
    ok('limit=0 夹到 1', tZero.status === 200 && tZero.json.data.limit === 1 && tZero.json.data.items.length === 1);
    const tFrac = await getTimeline('limit=2.5&page=1');
    ok('limit=2.5 向下取整为 2（不 500）', tFrac.status === 200 && tFrac.json.data.limit === 2 && tFrac.json.data.items.length === 2);
    const tAbc = await getTimeline('limit=abc&page=1');
    ok('limit=abc 回退默认 50', tAbc.status === 200 && tAbc.json.data.limit === 50 && tAbc.json.data.items.length === 50);
    const tBig = await getTimeline('limit=1e9&page=1');
    ok('limit=1e9 封顶 500 / items=500 / has_more=true', tBig.status === 200 && tBig.json.data.limit === 500
      && tBig.json.data.items.length === 500 && tBig.json.data.has_more === true);
    const tInf = await getTimeline('limit=Infinity&page=1');
    ok('limit=Infinity 回退默认 50', tInf.status === 200 && tInf.json.data.limit === 50 && tInf.json.data.items.length === 50);
    const tLimitOnly = await getTimeline('limit=99999');
    ok('limit=99999（无 page）仍封顶 500', tLimitOnly.status === 200 && tLimitOnly.json.data.limit === 500 && tLimitOnly.json.data.items.length === 500);
    const tPageNeg = await getTimeline('limit=10&page=-1');
    const tPage1 = await getTimeline('limit=10&page=1');
    const tPageFrac = await getTimeline('limit=10&page=1.5');
    const tPageAbc = await getTimeline('limit=10&page=abc');
    ok('page=-1 / 1.5 / abc 均归一为 1 且结果同 page=1',
      [tPageNeg, tPageFrac, tPageAbc].every((x) => x.status === 200 && x.json.data.page === 1)
      && tPageNeg.json.data.items.map((x) => x.id).join(',') === tPage1.json.data.items.map((x) => x.id).join(',')
      && tPageAbc.json.data.items.map((x) => x.id).join(',') === tPage1.json.data.items.map((x) => x.id).join(','));
    const tPage2 = await getTimeline('limit=10&page=2');
    const ids1 = new Set(tPage1.json.data.items.map((x) => x.id));
    ok('page=2 返回后续条目且与 page=1 不重叠', tPage2.status === 200 && tPage2.json.data.page === 2
      && tPage2.json.data.items.length === 10 && tPage2.json.data.items.every((x) => !ids1.has(x.id)));
    const tArr = await getTimeline('limit=10&limit=5&page=1');
    ok('重复查询参数取末值（limit=10&limit=5 → 5）', tArr.status === 200 && tArr.json.data.limit === 5 && tArr.json.data.items.length === 5);
    const tLastPage = await getTimeline(`limit=50&page=${Math.ceil(TOTAL / 50)}`);
    ok('最后一页 has_more=false 且条数正确', tLastPage.status === 200 && tLastPage.json.data.has_more === false
      && tLastPage.json.data.items.length === TOTAL - 50 * (Math.ceil(TOTAL / 50) - 1));
    const tIds = new Set();
    for (let p = 1; p <= Math.ceil(TOTAL / 100); p++) {
      const pg = await getTimeline(`limit=100&page=${p}`);
      for (const it of pg.json.data.items) tIds.add(it.id);
    }
    ok('逐页翻完覆盖全部 537 条且无重复', tIds.size === TOTAL);

    // 字段白名单
    const tf = await getTimeline('fields=id,action,sensitive&limit=3');
    ok('fields=id,action,sensitive 仅返回所选字段', tf.status === 200 && tf.json.data.fields.join(',') === 'id,action,sensitive'
      && tf.json.data.items.every((it) => eq(Object.keys(it).sort(), ['action', 'id', 'sensitive'])));
    const tf2 = await getTimeline('fields=changes,entity_id&limit=1');
    ok('fields=changes,entity_id 仅返回所选字段（顺序按请求）', tf2.status === 200 && eq(Object.keys(tf2.json.data.items[0]), ['changes', 'entity_id']));
    const tfBad = await getTimeline('fields=id,project_id');
    ok('fields 含非白名单字段 project_id → 400', tfBad.status === 400 && tfBad.json.success === false && /project_id/.test(tfBad.json.errors[0].message));
    const tfDup = await getTimeline('fields=id,id,action&limit=1');
    ok('fields 去重', tfDup.status === 200 && tfDup.json.data.items.length === 1 && eq(Object.keys(tfDup.json.data.items[0]), ['id', 'action']));
    const tfDefault = await getTimeline('fields=&limit=1');
    ok('fields 为空回退默认全白名单', tfDefault.status === 200 && tfDefault.json.data.fields.length === routeMod.DEFAULT_FIELDS.length);

    // ─────────────── [2] /timeline 筛选 ───────────────
    section('[2] /timeline 筛选（实体 / 动作 / 操作者 / 时间范围 / 关键词 / 敏感）');
    const tEnt = await getTimeline('entity=publish&limit=50');
    const expEnt = countWhere((r) => r.entity === 'publish');
    ok('entity=publish 命中数与样本复算一致', tEnt.status === 200 && tEnt.json.data.total === expEnt && tEnt.json.data.items.every((x) => x.entity === 'publish')
      && tEnt.json.data.items.length === Math.min(50, expEnt), JSON.stringify({ got: tEnt.json.data && tEnt.json.data.total, exp: expEnt }));

    const tAct = await getTimeline('action=delete&limit=50');
    const expAct = countWhere((r) => r.action === 'delete');
    ok('action=delete 命中数与样本复算一致且全部 delete', tAct.status === 200 && tAct.json.data.total === expAct
      && tAct.json.data.items.every((x) => x.action === 'delete'), JSON.stringify({ got: tAct.json.data && tAct.json.data.total, exp: expAct }));

    const tOp = await getTimeline('operator=system&limit=50');
    const expOp = countWhere((r) => r.operator === 'system');
    ok('operator=system 命中数与样本复算一致', tOp.status === 200 && tOp.json.data.total === expOp
      && tOp.json.data.items.every((x) => x.operator === 'system'));

    const tCombo = await getTimeline('entity=asset&action=update&operator=user&from=2026-12-20&to=2026-12-24&limit=500');
    const expCombo = countWhere((r) => r.entity === 'asset' && r.action === 'update' && r.operator === 'user'
      && r.created_at.slice(0, 10) >= '2026-12-20' && r.created_at.slice(0, 10) <= '2026-12-24');
    ok('实体+动作+操作者+日期范围组合筛选与样本复算一致', tCombo.status === 200 && tCombo.json.data.total === expCombo
      && tCombo.json.data.total > 0 && tCombo.json.data.items.every((x) => x.entity === 'asset' && x.action === 'update' && x.operator === 'user'
        && x.date >= '2026-12-20' && x.date <= '2026-12-24'), JSON.stringify({ got: tCombo.json.data && tCombo.json.data.total, exp: expCombo }));

    const tRange = await getTimeline('from=2026-12-29&to=2026-12-30&limit=50');
    const expRange = countWhere((r) => r.created_at.slice(0, 10) >= '2026-12-29' && r.created_at.slice(0, 10) <= '2026-12-30');
    ok('from/to 日期范围（含首尾 UTC 日）与样本复算一致', tRange.status === 200 && tRange.json.data.total === expRange && expRange === 5
      && tRange.json.data.filters.from === '2026-12-29' && tRange.json.data.filters.to === '2026-12-30');

    const tIso = await getTimeline('from=2026-12-29T09:00:00.000Z&to=2026-12-29T10:00:00.000Z&limit=50');
    ok('from/to ISO 时间范围命中 3 条（publish/rollback/gm）', tIso.status === 200 && tIso.json.data.total === 3
      && eq(tIso.json.data.items.map((x) => x.id).sort(), ['chg_sp_gm', 'chg_sp_pub', 'chg_sp_rollback']));

    const tKwId = await getTimeline('keyword=ast_secret_row&limit=50');
    ok('keyword 按对象 ID 命中 1 条', tKwId.status === 200 && tKwId.json.data.total === 1 && tKwId.json.data.items[0].id === 'chg_sp_token');
    const tKwField = await getTimeline('keyword=health_potion&limit=50');
    ok('keyword 按 changes 内容命中 1 条', tKwField.status === 200 && tKwField.json.data.total === 1 && tKwField.json.data.items[0].id === 'chg_sp_token');
    const tKwWild = await getTimeline('keyword=%25&limit=50');
    ok('keyword 含 % 通配符已转义（不匹配全部）', tKwWild.status === 200 && tKwWild.json.data.total === 0);
    const tKwNone = await getTimeline('keyword=NO_SUCH_KEYWORD_CD&limit=50');
    ok('keyword 无命中返回 0 条', tKwNone.status === 200 && tKwNone.json.data.total === 0 && tKwNone.json.data.items.length === 0);

    const expSens = countWhere((r) => r.sensitive);
    const tSens = await getTimeline('sensitive=1&limit=500');
    ok('sensitive=1 仅返回敏感操作且总数与样本复算一致', tSens.status === 200 && tSens.json.data.total === expSens
      && tSens.json.data.items.length === Math.min(500, expSens) && tSens.json.data.items.every((x) => x.sensitive === true),
      JSON.stringify({ got: tSens.json.data && tSens.json.data.total, exp: expSens }));
    const tNonSens = await getTimeline('sensitive=0&limit=500');
    ok('sensitive=0 仅返回非敏感操作且总数互补', tNonSens.status === 200 && tNonSens.json.data.total === TOTAL - expSens
      && tNonSens.json.data.items.every((x) => x.sensitive === false));
    const tSensTrue = await getTimeline('sensitive=true&limit=1');
    ok('sensitive=true 等同 1', tSensTrue.status === 200 && tSensTrue.json.data.total === expSens);
    const tSensBad = await getTimeline('sensitive=maybe');
    ok('sensitive 非 1/0/true/false → 400', tSensBad.status === 400 && tSensBad.json.success === false && tSensBad.json.errors[0].field === 'sensitive');

    const tBadFrom = await getTimeline('from=not-a-date');
    ok('from 非法 → 400 且指明字段', tBadFrom.status === 400 && tBadFrom.json.success === false && tBadFrom.json.errors[0].field === 'from');
    const tBadTo = await getTimeline('to=2026-13-45');
    ok('to 非法 → 400 且指明字段', tBadTo.status === 400 && tBadTo.json.success === false && tBadTo.json.errors[0].field === 'to');
    const tOrder = await getTimeline('from=2026-12-30&to=2026-12-20');
    ok('from 晚于 to → 400', tOrder.status === 400 && tOrder.json.success === false && tOrder.json.errors[0].field === 'from');
    const tLong = await getTimeline(`entity=${'a'.repeat(200)}`);
    ok('过滤词超 128 字符 → 400', tLong.status === 400 && tLong.json.success === false && tLong.json.errors[0].field === 'entity');

    const tHeader = await req(`/api/audit-analytics/timeline?limit=2`, { headers: { 'x-project-id': PROJECT_ID } });
    ok('项目标识支持 x-project-id 请求头（与既有 _ctx 一致）', tHeader.status === 200 && tHeader.json.success === true && tHeader.json.data.items.length === 2);

    // ─────────────── [3] /summary 聚合 ───────────────
    section('[3] /summary 按实体 / 动作 / 日期聚合与敏感操作计数');
    const s0 = await getSummary();
    const expFull = expectedSummary(EXPECTED);
    ok('/summary 默认 200 且只读标记正确', s0.status === 200 && s0.json.success === true && s0.json.data.read_only === true && s0.json.data.source === 'change_log');
    ok('summary total / sensitive_total 与样本复算一致', s0.json.data.total === expFull.total && s0.json.data.sensitive_total === expFull.sensitive_total,
      JSON.stringify({ got: s0.json.data && [s0.json.data.total, s0.json.data.sensitive_total], exp: [expFull.total, expFull.sensitive_total] }));
    ok('by_entity 聚合逐项一致（entity/count/sensitive_count）', eq(s0.json.data.by_entity, expFull.by_entity));
    ok('by_action 聚合逐项一致（action/count/sensitive_count/sensitive）', eq(s0.json.data.by_action, expFull.by_action));
    ok('by_date 聚合逐项一致（date/count/sensitive_count）', eq(s0.json.data.by_date, expFull.by_date));
    ok('by_entity / by_action / by_date 计数之和均等于 total',
      s0.json.data.by_entity.reduce((n, x) => n + x.count, 0) === expFull.total
      && s0.json.data.by_action.reduce((n, x) => n + x.count, 0) === expFull.total
      && s0.json.data.by_date.reduce((n, x) => n + x.count, 0) === expFull.total);
    const actMap = new Map(s0.json.data.by_action.map((x) => [x.action, x]));
    ok('动作敏感标记：delete/rollback/action 均敏感，update/create 非敏感', actMap.get('delete').sensitive === true
      && actMap.get('rollback').sensitive === true && actMap.get('action').sensitive === true
      && actMap.get('update').sensitive === false && actMap.get('create').sensitive === false);
    const entMap = new Map(s0.json.data.by_entity.map((x) => [x.entity, x]));
    ok('实体敏感计数：gm 全部敏感、publish 全部敏感、save 仅 backup 非敏感、config 仅 rollback 敏感',
      entMap.get('gm').sensitive_count === entMap.get('gm').count
      && entMap.get('publish').sensitive_count === entMap.get('publish').count
      && entMap.get('save').sensitive_count === entMap.get('save').count - 1
      && entMap.get('config').sensitive_count === 1);
    ok('by_date 按日期降序且含 2026-12-30 / 2026-12-20', s0.json.data.by_date[0].date === '2026-12-30'
      && s0.json.data.by_date.some((x) => x.date === '2026-12-20')
      && s0.json.data.by_date.every((x, i) => i === 0 || s0.json.data.by_date[i - 1].date > x.date));

    const sEnt = await getSummary('entity=asset');
    const expAsset = expectedSummary(EXPECTED.filter((r) => r.entity === 'asset'));
    ok('summary 支持 entity 筛选且复算一致', sEnt.status === 200 && sEnt.json.data.total === expAsset.total
      && sEnt.json.data.sensitive_total === expAsset.sensitive_total
      && eq(sEnt.json.data.by_entity, expAsset.by_entity) && eq(sEnt.json.data.by_action, expAsset.by_action));
    const sRange = await getSummary('from=2026-12-29&to=2026-12-30');
    const expRangeSum = expectedSummary(EXPECTED.filter((r) => r.created_at.slice(0, 10) >= '2026-12-29' && r.created_at.slice(0, 10) <= '2026-12-30'));
    ok('summary 支持 from/to 筛选且复算一致', sRange.status === 200 && sRange.json.data.total === expRangeSum.total
      && eq(sRange.json.data.by_date, expRangeSum.by_date));
    const sSens = await getSummary('sensitive=1');
    ok('summary sensitive=1：total=sensitive_total=敏感总数且各动作全敏感', sSens.status === 200
      && sSens.json.data.total === expSens && sSens.json.data.sensitive_total === expSens
      && sSens.json.data.by_action.every((x) => x.sensitive === true && x.sensitive_count === x.count));
    const sNonSens = await getSummary('sensitive=0');
    ok('summary sensitive=0：sensitive_total=0 且 total 互补', sNonSens.status === 200
      && sNonSens.json.data.total === TOTAL - expSens && sNonSens.json.data.sensitive_total === 0);
    const sEmpty = await getSummary('keyword=NO_SUCH_KEYWORD_CD');
    ok('summary 无命中返回 total=0 与空聚合', sEmpty.status === 200 && sEmpty.json.data.total === 0
      && sEmpty.json.data.by_entity.length === 0 && sEmpty.json.data.by_date.length === 0);
    ok('summary 响应不含任何原始敏感值', !containsAnySecret(sEmpty.text) && !containsAnySecret((await getSummary('entity=asset')).text));

    // ─────────────── [4] /export 有界导出、BOM/CRLF、遮蔽 ───────────────
    section('[4] /export?format=csv|json 有界导出、BOM/CRLF 与敏感字段遮蔽');
    const csvDefault = await req(`/api/audit-analytics/export${Q}`);
    ok('export 缺省 format=csv，200 且 Content-Type=text/csv; charset=utf-8',
      csvDefault.status === 200 && /^text\/csv;\s*charset=utf-8/i.test(csvDefault.headers.get('content-type') || ''));
    ok('Content-Disposition 为附件且文件名合规（audit-timeline-*.csv）',
      /^attachment;\s*filename="audit-timeline-[0-9TZ-]+\.csv"$/i.test(csvDefault.headers.get('content-disposition') || ''),
      csvDefault.headers.get('content-disposition') || '');
    ok('导出限界响应头：format=csv / rows=500 / total=537 / limit=500 / truncated=1',
      csvDefault.headers.get('x-audit-export-format') === 'csv'
      && csvDefault.headers.get('x-audit-export-rows') === '500'
      && csvDefault.headers.get('x-audit-export-total') === String(TOTAL)
      && csvDefault.headers.get('x-audit-export-limit') === '500'
      && csvDefault.headers.get('x-audit-export-truncated') === '1');
    const csvBody = csvDefault.text;
    ok('CSV 以 UTF-8 BOM（\\uFEFF）开头', csvBody.charCodeAt(0) === 0xFEFF);
    ok('CSV 全部行以 CRLF 结尾（无孤立 CR/LF）', csvBody.endsWith('\r\n') && !/[\r\n]/.test(csvBody.slice(1).replace(/\r\n/g, '')));
    const csvLines = csvBody.slice(1).split('\r\n');
    ok('CSV 表头列顺序 = CSV_COLUMNS', csvLines[0] === routeMod.CSV_COLUMNS.join(','));
    ok('CSV 行数 = 1 表头 + 500 数据（默认有界）', csvLines.length === 502 && csvLines[501] === '');
    ok('CSV 不含任何原始敏感值', !containsAnySecret(csvBody));
    ok('CSV 对敏感字段输出遮蔽标记 ***', csvBody.includes('***'));
    const tokenLineRaw = csvLines.find((l) => l.startsWith('chg_sp_token,'));
    const tokenLine = tokenLineRaw ? tokenLineRaw.replace(/""/g, '"') : '';
    ok('CSV 中令牌样本行：price 旧→新保留、token/authorization/api_key/password/note/list 均遮蔽',
      !!tokenLineRaw && tokenLine.includes('"price":{"old":10,"new":12}') && tokenLine.includes('"token":"***"')
      && tokenLine.includes('"authorization":"***"') && tokenLine.includes('"api_key":"***"') && tokenLine.includes('"password":"***"')
      && tokenLine.includes('"keep":"visible_nested_value"') && tokenLine.includes('Bearer ***') && tokenLine.includes('?token=***')
      && tokenLine.includes('"secret":"***"') && !tokenLine.includes('SECRET_'));

    // CSV 与 JSON items 用前端纯函数复算逐字节一致
    const jsonDefault = await req(`/api/audit-analytics/export${qs('format=json&limit=500')}`);
    ok('JSON 导出 200 且为附件 JSON（application/json; charset=utf-8）', jsonDefault.status === 200
      && /^application\/json;\s*charset=utf-8/i.test(jsonDefault.headers.get('content-type') || '')
      && /^attachment;\s*filename="audit-timeline-[0-9TZ-]+\.json"$/i.test(jsonDefault.headers.get('content-disposition') || ''));
    let jsonPayload = null;
    try { jsonPayload = JSON.parse(jsonDefault.text); } catch { jsonPayload = null; }
    ok('JSON 导出结构：read_only / format=json / total / exported=500 / limit=500 / truncated=true / items=500',
      !!jsonPayload && jsonPayload.read_only === true && jsonPayload.format === 'json' && jsonPayload.total === TOTAL
      && jsonPayload.exported === 500 && jsonPayload.limit === 500 && jsonPayload.truncated === true && jsonPayload.items.length === 500);
    ok('JSON 导出 items 字段均在白名单内且不含 project_id',
      !!jsonPayload && jsonPayload.items.every((it) => Object.keys(it).every((k) => routeMod.ROW_FIELDS.includes(k)) && !('project_id' in it)));
    ok('JSON 导出不含任何原始敏感值', !containsAnySecret(jsonDefault.text));
    ok('服务端 CSV 与前端 lib.buildCsv(JSON items) 逐字节一致（可复算）', !!jsonPayload && csvBody === lib.buildCsv(jsonPayload.items));
    const jsonToken = jsonPayload && jsonPayload.items.find((x) => x.id === 'chg_sp_token');
    ok('JSON 导出令牌样本：token/authorization/api_key/password/note/list 均遮蔽且 ok 字段保留', !!jsonToken
      && jsonToken.changes.token === '***' && jsonToken.changes.nested.authorization === '***'
      && jsonToken.changes.nested.api_key === '***' && jsonToken.changes.nested.password === '***'
      && jsonToken.changes.nested.keep === 'visible_nested_value' && jsonToken.changes.list[0].secret === '***'
      && jsonToken.changes.note === 'call with Bearer *** and ?token=***'
      && jsonToken.changes.price.old === 10 && jsonToken.changes.price.new === 12 && jsonToken.sensitive === false);

    const csvNeg = await req(`/api/audit-analytics/export${qs('format=csv&limit=-5')}`);
    ok('export limit=-5 夹到 1（rows=1 / limit=1 / truncated=1）', csvNeg.status === 200
      && csvNeg.headers.get('x-audit-export-limit') === '1' && csvNeg.headers.get('x-audit-export-rows') === '1'
      && csvNeg.headers.get('x-audit-export-truncated') === '1'
      && csvNeg.text.slice(1).split('\r\n').length === 3 && csvNeg.text.slice(1).split('\r\n')[2] === '');
    const csvAbc = await req(`/api/audit-analytics/export${qs('format=csv&limit=abc')}`);
    ok('export limit=abc 回退默认 500', csvAbc.status === 200 && csvAbc.headers.get('x-audit-export-limit') === '500'
      && csvAbc.headers.get('x-audit-export-rows') === '500');
    const csvBig = await req(`/api/audit-analytics/export${qs('format=csv&limit=1e9')}`);
    ok('export limit=1e9 封顶 5000（total=537 全量导出，truncated=0）', csvBig.status === 200
      && csvBig.headers.get('x-audit-export-limit') === '5000' && csvBig.headers.get('x-audit-export-rows') === String(TOTAL)
      && csvBig.headers.get('x-audit-export-truncated') === '0');
    const csvBad = await req(`/api/audit-analytics/export${qs('format=xml')}`);
    ok('export format 非 csv|json → 400', csvBad.status === 400 && csvBad.json && csvBad.json.success === false && csvBad.json.errors[0].field === 'format');

    const csvGm = await req(`/api/audit-analytics/export${qs('format=csv&entity=gm&limit=100')}`);
    const expGm = countWhere((r) => r.entity === 'gm');
    ok('export 支持筛选（entity=gm）：rows 与 total 一致且仅包含 gm', csvGm.status === 200
      && csvGm.headers.get('x-audit-export-rows') === String(expGm) && csvGm.headers.get('x-audit-export-total') === String(expGm)
      && !containsAnySecret(csvGm.text) && csvGm.text.replace(/""/g, '"').includes('"token":"***"'));
    const jsonSens = await req(`/api/audit-analytics/export${qs('format=json&sensitive=1&limit=50')}`);
    let sensPayload = null;
    try { sensPayload = JSON.parse(jsonSens.text); } catch { sensPayload = null; }
    ok('JSON 导出支持 sensitive=1 筛选：items 全敏感且 total 等于敏感总数', !!sensPayload
      && sensPayload.items.length === Math.min(50, expSens) && sensPayload.total === expSens
      && sensPayload.items.every((x) => x.sensitive === true));
    const csvQuote = await req(`/api/audit-analytics/export${qs('format=csv&keyword=ast_secret_row&limit=10')}`);
    const quoteLine = csvQuote.text.slice(1).split('\r\n').find((l) => l.startsWith('chg_sp_token,')) || '';
    ok('CSV 单元格转义：changes JSON 含引号/逗号被正确包裹（引号翻倍、整行以 id 开头）',
      csvQuote.status === 200 && quoteLine.includes('""price"":{""old"":10,""new"":12}')
      && quoteLine.includes('""token"":""***""') && !containsAnySecret(csvQuote.text));

    // ─────────────── [5] 敏感字段遮蔽（timeline + 单元函数） ───────────────
    section('[5] 敏感字段遮蔽（timeline / 导出 / 递归规则）');
    const tSecret = await getTimeline('keyword=ast_secret_row&limit=1');
    const secretItem = tSecret.json.data.items[0];
    ok('timeline 返回的 changes 已遮蔽：token/authorization/api_key/password/note/list，保留 keep 与 price',
      secretItem.changes.token === '***' && secretItem.changes.nested.authorization === '***'
      && secretItem.changes.nested.api_key === '***' && secretItem.changes.nested.password === '***'
      && secretItem.changes.nested.keep === 'visible_nested_value'
      && secretItem.changes.note === 'call with Bearer *** and ?token=***'
      && secretItem.changes.list[0].secret === '***' && secretItem.changes.list[0].name === 'ok'
      && secretItem.changes.price.old === 10 && secretItem.changes.price.new === 12
      && !containsAnySecret(tSecret.text));
    const tGm = await getTimeline('entity=gm&limit=5');
    ok('timeline gm 样本 args.token 遮蔽、args.value 保留且敏感标记为 true',
      tGm.json.data.items.length === 1 && tGm.json.data.items[0].changes.args.token === '***'
      && tGm.json.data.items[0].changes.args.value === 999 && tGm.json.data.items[0].sensitive === true
      && !containsAnySecret(tGm.text));
    const tBadJson = await getTimeline('keyword=ast_bad_json&limit=1');
    ok('坏 changes JSON 回退 {}（不 500）', tBadJson.status === 200 && tBadJson.json.data.total === 1 && eq(tBadJson.json.data.items[0].changes, {}));
    const maskCases = [
      'Bearer abcdef123456', 'Basic dXNlcjpwYXNzMTIz', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijkl',
      'sk-abcdefghijklmnop', 'ghp_abcdefghijk123', 'https://x/?token=abc123&x=1', 'plain text value',
    ];
    const masked = maskCases.map((x) => routeMod.maskString(x));
    ok('maskString：Bearer/Basic/JWT/sk-/ghp_/?token= 均遮蔽，普通文本不变',
      masked[0] === 'Bearer ***' && masked[1] === 'Basic ***' && masked[2] === '***' && masked[3] === '***'
      && masked[4] === '***' && masked[5] === 'https://x/?token=***&x=1' && masked[6] === 'plain text value');
    ok('sanitizeValue 深度上限返回 ***（depth>8）', routeMod.sanitizeValue({ a: { b: { c: { d: { e: { f: { g: { h: { i: { j: 1 } } } } } } } } } }).a.b.c.d.e.f.g.h.i === '***');
    ok('sanitizeChanges 支持对象入参且不修改原对象敏感键名字面', routeMod.sanitizeChanges({ password: 'p1', ok: 1 }).password === '***'
      && routeMod.sanitizeChanges('not json').ok === undefined && eq(routeMod.sanitizeChanges('not json'), {}));

    // ─────────────── [6] 只读零写入（查询前后库快照一致） ───────────────
    section('[6] 只读零写入：全部查询前后临时项目库逐表一致');
    const snapBefore = snapshotDb(db);
    await getTimeline('limit=500&page=1');
    await getTimeline('sensitive=1&fields=id,changes&limit=7');
    await getSummary('entity=asset');
    await req(`/api/audit-analytics/export${qs('format=csv&limit=1000')}`);
    await req(`/api/audit-analytics/export${qs('format=json&limit=50')}`);
    const snapAfter = snapshotDb(db);
    ok('查询前后 change_log / asset / publish_job 等全部表内容逐字节一致（零写入）', snapBefore === snapAfter);
    ok('临时项目库 change_log 仍为 537 条且无额外表被写入', db.prepare('SELECT COUNT(*) c FROM change_log WHERE project_id = ?').get(PROJECT_ID).c === TOTAL
      && snapAfter.includes('"asset":[]') && snapAfter.includes('"publish_job":[]'));

    // ─────────────── [7] 前端纯函数 lib/auditTimeline.js ───────────────
    section('[7] lib/auditTimeline.js：标签对齐 fieldLabels.js、敏感标记、分组、筛选、导出文本、跳转');
    ok('动作中文标签：publish=发布 / delete=删除 / update=更新 / rollback=回滚 / action=GM 动作，未知原样返回',
      lib.actionLabel('publish') === '发布' && lib.actionLabel('delete') === '删除' && lib.actionLabel('update') === '更新'
      && lib.actionLabel('rollback') === '回滚' && lib.actionLabel('action') === 'GM 动作' && lib.actionLabel('whatever_x') === 'whatever_x'
      && lib.actionLabel('') === '—');
    ok('实体中文标签：asset=资产 / gm=GM 动作 / save=存档 / config=配置，未知原样返回',
      lib.entityLabel('asset') === '资产' && lib.entityLabel('gm') === 'GM 动作' && lib.entityLabel('save') === '存档'
      && lib.entityLabel('config') === '配置' && lib.entityLabel('mystery') === 'mystery' && lib.entityLabel('') === '—');
    ok('字段标签优先 fieldLabels.js：price/min_dc/stats.max_dc 与 labelOf 一致',
      lib.fieldLabel('price') === fieldLabels.labelOf('price') && lib.fieldLabel('price') === '价格'
      && lib.fieldLabel('min_dc') === fieldLabels.labelOf('min_dc') && lib.fieldLabel('min_dc') === '攻击下限'
      && lib.fieldLabel('stats.max_dc') === fieldLabels.labelOf('stats.max_dc') && lib.fieldLabel('stats.max_dc') === '攻击上限');
    ok('审计常见字段与未知字段：category=分类 / bogus_key 原样返回', lib.fieldLabel('category') === '分类' && lib.fieldLabel('bogus_key') === 'bogus_key');
    ok('组合展示标签：actionDisplay/entityDisplay 含中文+原始 key', lib.actionDisplay('delete') === '删除（delete）' && lib.entityDisplay('asset') === '资产（asset）');

    // 后端与前端敏感操作规则逐组合一致
    const entities = ['asset', 'gm', 'publish', 'save', 'config', 'prob_entry', 'import', 'import_json', 'other'];
    const actions = ['create', 'update', 'delete', 'batch_update', 'rename_cascade', 'import', 'publish', 'rollback', 'restore', 'backup', 'action', 'regression'];
    let ruleDiff = 0;
    for (const e of entities) for (const a of actions) {
      if (routeMod.isSensitiveOperation(e, a) !== lib.isSensitiveOperation(e, a)) ruleDiff += 1;
    }
    ok('前后端 isSensitiveOperation 规则在 9×12 组合上完全一致', ruleDiff === 0, `diff=${ruleDiff}`);
    ok('敏感规则样例：asset/delete=true, gm/action=true, publish/rollback=true, save/restore=true, save/backup=false, config/rollback=true, config/update=false, asset/update=false',
      lib.isSensitiveOperation('asset', 'delete') === true && lib.isSensitiveOperation('gm', 'action') === true
      && lib.isSensitiveOperation('publish', 'rollback') === true && lib.isSensitiveOperation('save', 'restore') === true
      && lib.isSensitiveOperation('save', 'backup') === false && lib.isSensitiveOperation('config', 'rollback') === true
      && lib.isSensitiveOperation('config', 'update') === false && lib.isSensitiveOperation('asset', 'update') === false);
    const serverFlagMismatch = EXPECTED.filter((r) => r.sensitive !== lib.isSensitiveOperation(r.entity, r.action)).length;
    ok('样本 537 条的服务端敏感标记与前端规则零差异', serverFlagMismatch === 0);

    const rawToken = samples.find((x) => x.id === 'chg_sp_token');
    const norm = lib.normalizeRow({ ...rawToken, changes: JSON.parse(rawToken.changes) });
    ok('normalizeRow：补齐 entity_label/action_label/date/sensitive 并遮蔽 changes', norm.entity_label === '资产'
      && norm.action_label === '更新' && norm.date === '2026-12-30' && norm.sensitive === false
      && norm.changes.token === '***' && !containsAnySecret(JSON.stringify(norm)));
    const diffItems = lib.summarizeChanges({ price: { old: 10, new: 12 }, name: '匕首' });
    ok('summarizeChanges：字段标签走 fieldLabels.js（price=价格, name=名称）并生成 old → new 文本',
      diffItems[0].field === 'price' && diffItems[0].label === '价格' && diffItems[0].paired === true
      && diffItems[0].old === '10' && diffItems[0].new === '12' && diffItems[0].text === '价格: 10 → 12'
      && diffItems[1].label === '名称' && diffItems[1].text === '名称: 匕首');
    const secretDiff = lib.summarizeChanges(JSON.parse(rawToken.changes));
    ok('summarizeChanges 对敏感字段遮蔽且不泄露令牌', !containsAnySecret(JSON.stringify(secretDiff))
      && secretDiff.some((x) => x.field === 'token' && x.value === '***')
      && secretDiff.some((x) => x.field === 'nested.authorization' && x.value === '***')
      && secretDiff.some((x) => x.field === 'price' && x.paired === true) && secretDiff.some((x) => x.field === 'category' && x.label === '分类'));
    const longRow = { changes: { a: 1, b: 2, c: 3, d: 4, e: 5 } };
    ok('rowSummaryText 超过上限带「… 共 N 项」', lib.rowSummaryText(longRow, 3).includes('… 共 5 项'));
    ok('rowSummaryText 空 changes 提示（无变更字段）', lib.rowSummaryText({ changes: {} }) === '（无变更字段）');

    const libRows = EXPECTED.map((r) => ({ ...r, changes: r.changes }));
    ok('filterTimeline：entity/action/operator/日期范围/仅敏感 与样本复算一致',
      lib.filterTimeline(libRows, { entity: 'publish' }).length === countWhere((r) => r.entity === 'publish')
      && lib.filterTimeline(libRows, { action: 'delete' }).length === countWhere((r) => r.action === 'delete')
      && lib.filterTimeline(libRows, { operator: 'system' }).length === countWhere((r) => r.operator === 'system')
      && lib.filterTimeline(libRows, { from: '2026-12-29', to: '2026-12-30' }).length === 5
      && lib.filterTimeline(libRows, { dateRange: ['2026-12-29', '2026-12-30'] }).length === 5
      && lib.filterTimeline(libRows, { sensitiveOnly: true }).length === expSens
      && lib.filterTimeline(libRows, { entity: 'asset', action: 'update', operator: 'user', from: '2026-12-20', to: '2026-12-24' }).length === expCombo);
    ok('filterTimeline：keyword 支持对象 ID 与字段内容，无命中返回空', lib.filterTimeline(libRows, { keyword: 'ast_secret_row' }).length === 1
      && lib.filterTimeline(libRows, { keyword: 'health_potion' }).length === 1 && lib.filterTimeline(libRows, { keyword: 'NO_SUCH_KEYWORD_CD' }).length === 0
      && !containsAnySecret(JSON.stringify(lib.filterTimeline(libRows, { keyword: 'ast_secret_row' }))));

    const gDay = lib.groupTimeline(libRows, 'day');
    ok('groupTimeline(按日)：日期降序、首组 2026-12-30、分组计数之和=537、敏感计数与样本一致',
      gDay.length === new Set(EXPECTED.map((r) => r.created_at.slice(0, 10))).size && gDay[0].key === '2026-12-30'
      && gDay[0].count === 2 && gDay[0].sensitive_count === 1
      && gDay.every((g, i) => i === 0 || gDay[i - 1].key > g.key)
      && gDay.reduce((n, g) => n + g.count, 0) === TOTAL
      && gDay.reduce((n, g) => n + g.sensitive_count, 0) === expSens
      && gDay.every((g) => g.items.every((it, i) => i === 0 || g.items[i - 1].created_at >= it.created_at)));
    const gEnt = lib.groupTimeline(libRows, 'entity');
    const expGEnt = expectedSummary(EXPECTED).by_entity;
    ok('groupTimeline(按实体)：中文标签、计数降序、与摘要聚合一致',
      gEnt.length === expGEnt.length && gEnt.every((g, i) => g.key === expGEnt[i].entity && g.label === lib.entityLabel(g.key)
        && g.count === expGEnt[i].count && g.sensitive_count === expGEnt[i].sensitive_count));

    const libStats = lib.timelineStats(libRows);
    const srv = s0.json.data;
    ok('timelineStats 与后端 /summary 完全一致（total/sensitive/by_entity/by_action/by_date）',
      libStats.total === srv.total && libStats.sensitive_total === srv.sensitive_total
      && eq(libStats.by_entity.map(({ entity, count, sensitive_count }) => ({ entity, count, sensitive_count })), srv.by_entity)
      && eq(libStats.by_action.map(({ action, count, sensitive_count, sensitive }) => ({ action, count, sensitive_count, sensitive })), srv.by_action)
      && eq(libStats.by_date, srv.by_date));

    const libCsv = lib.buildCsv(libRows);
    ok('buildCsv：BOM 开头、CRLF、表头=列顺序、无原始敏感值、含遮蔽标记', libCsv.charCodeAt(0) === 0xFEFF
      && libCsv.endsWith('\r\n') && !/[\r\n]/.test(libCsv.slice(1).replace(/\r\n/g, ''))
      && libCsv.slice(1).split('\r\n')[0] === lib.CSV_COLUMNS.join(',')
      && libCsv.slice(1).split('\r\n').length === TOTAL + 2 && !containsAnySecret(libCsv) && libCsv.includes('***'));
    const libJson = lib.buildJson(libRows, { generatedAt: '2026-12-30T00:00:00.000Z', total: TOTAL });
    let libJsonParsed = null;
    try { libJsonParsed = JSON.parse(libJson); } catch { libJsonParsed = null; }
    ok('buildJson：可解析、read_only/format=json/items=537、遮蔽敏感、字段同白名单',
      !!libJsonParsed && libJsonParsed.read_only === true && libJsonParsed.format === 'json' && libJsonParsed.items.length === TOTAL
      && libJsonParsed.generated_at === '2026-12-30T00:00:00.000Z' && !containsAnySecret(libJson)
      && libJsonParsed.items.every((it) => Object.keys(it).every((k) => routeMod.ROW_FIELDS.includes(k))));
    ok('buildExportText cvs/json 分派与非法格式抛错', lib.buildExportText(libRows, 'csv') === libCsv
      && lib.buildExportText(libRows, 'json', { generatedAt: '2026-12-30T00:00:00.000Z', total: TOTAL }) === libJson
      && (() => { try { lib.buildExportText(libRows, 'xml'); return false; } catch { return true; } })());
    ok('exportFilename 固定时间戳派生', lib.exportFilename('csv', new Date('2026-12-30T12:34:56.789Z')) === 'audit-timeline-2026-12-30T12-34-56-789Z.csv'
      && lib.exportFilename('json', new Date('2026-12-30T12:34:56.789Z')) === 'audit-timeline-2026-12-30T12-34-56-789Z.json'
      && lib.exportFilename('xml', new Date('2026-12-30T12:34:56.789Z')) === 'audit-timeline-2026-12-30T12-34-56-789Z.csv');

    ok('jumpTarget：asset + category=item → /items?detail=<id>',
      eq(lib.jumpTarget({ entity: 'asset', entity_id: 'ast_secret_row', action: 'update', changes: { category: 'item' } }),
        { path: '/items', query: { detail: 'ast_secret_row' }, label: '查看道具详情' }));
    ok('jumpTarget：asset + category=npc → /npcs；未知 category → /catalog/<category>',
      lib.jumpTarget({ entity: 'asset', entity_id: 'ast_create_1', action: 'create', changes: { category: 'npc' } }).path === '/npcs'
      && lib.jumpTarget({ entity: 'asset', entity_id: 'ast_x', action: 'update', changes: { category: 'weird_cat' } }).path === '/catalog/weird_cat');
    ok('jumpTarget：batch / all / 缺 category 返回 null（不臆造跳转）',
      lib.jumpTarget({ entity: 'asset', entity_id: 'batch', action: 'batch_update', changes: { category: 'item' } }) === null
      && lib.jumpTarget({ entity: 'import', entity_id: 'all', action: 'import', changes: {} }) === null
      && lib.jumpTarget({ entity: 'asset', entity_id: 'ast_no_cat', action: 'update', changes: {} }) === null);
    ok('jumpTarget：gm/publish/save/config/prob_entry/import → 对应系统页，未知实体 null',
      lib.jumpTarget({ entity: 'gm', entity_id: 'set_gold', action: 'action', changes: {} }).path === '/system/gm'
      && lib.jumpTarget({ entity: 'publish', entity_id: 'job_cd_001', action: 'publish', changes: {} }).path === '/system/publish'
      && lib.jumpTarget({ entity: 'save', entity_id: 'char_cd.sav', action: 'restore', changes: {} }).path === '/system/saves'
      && lib.jumpTarget({ entity: 'config', entity_id: 'balance.json', action: 'update', changes: {} }).path === '/system/configs'
      && lib.jumpTarget({ entity: 'prob_entry', entity_id: 'pe_cd_1', action: 'delete', changes: {} }).path === '/system/prob'
      && lib.jumpTarget({ entity: 'import', entity_id: 'job_x', action: 'import', changes: {} }).path === '/system/import'
      && lib.jumpTarget({ entity: 'unknown_ent', entity_id: 'x', action: 'update', changes: {} }) === null);
    ok('actionTagType：delete/rollback=danger, create=success, update=primary, publish=warning, 未知=info',
      lib.actionTagType('delete') === 'danger' && lib.actionTagType('rollback') === 'danger' && lib.actionTagType('create') === 'success'
      && lib.actionTagType('update') === 'primary' && lib.actionTagType('publish') === 'warning' && lib.actionTagType('zzz') === 'info');
    ok('lib 纯函数无 Vue/DOM/fetch/document 依赖', !/\bfrom ['"]vue|document\.|window\.|fetch\s*\(/.test(stripComments(libSrc)));

    // ─────────────── [8] 视图 SFC、只读契约与交接文档 ───────────────
    section('[8] AuditTimeline.vue SFC 编译、只读视图契约与交接文档');
    let sfc = null;
    try { sfc = webRequire('@vue/compiler-sfc'); } catch { sfc = null; }
    ok('@vue/compiler-sfc 可加载（web/node_modules）', !!sfc);
    if (sfc) {
      const parsed = sfc.parse(viewSrc, { filename: 'AuditTimeline.vue' });
      ok('SFC parse 零错误且有 template + script setup', (parsed.errors || []).length === 0 && !!parsed.descriptor.template && !!parsed.descriptor.scriptSetup);
      let scriptOk = false;
      let bindings = {};
      try {
        const compiled = sfc.compileScript(parsed.descriptor, { id: 'AuditTimeline' });
        scriptOk = !!(compiled && compiled.content);
        bindings = compiled.bindings || {};
      } catch (e) { scriptOk = false; console.log('    compileScript:', e.message); }
      ok('SFC compileScript 通过（<script setup> 语法与导入可编译）', scriptOk);
      const tpl = sfc.compileTemplate({
        source: parsed.descriptor.template ? parsed.descriptor.template.content : '',
        filename: 'AuditTimeline.vue',
        id: 'AuditTimeline',
        compilerOptions: { bindingMetadata: bindings },
      });
      ok('SFC compileTemplate 零错误', (tpl.errors || []).length === 0, (tpl.errors || []).map(String).join('; ').slice(0, 200));
    }
    ok('视图导入 lib/auditTimeline.js 并调用筛选/分组/摘要/跳转/导出纯函数',
      viewSrc.includes("from '../lib/auditTimeline.js'") && viewSrc.includes('groupTimeline') && viewSrc.includes('summarizeChanges')
      && viewSrc.includes('jumpTarget') && viewSrc.includes('rowSummaryText') && viewSrc.includes('exportFilename')
      && viewSrc.includes('entityLabel') && viewSrc.includes('actionLabel') && viewSrc.includes('actionTagType'));
    ok('视图只读标记与筛选栏：实体/动作/操作者/日期范围/关键词/仅敏感操作',
      viewSrc.includes('data-audit-readonly="1"') && viewSrc.includes('filters.entity') && viewSrc.includes('filters.action')
      && viewSrc.includes('filters.operator') && viewSrc.includes('filters.dateRange') && viewSrc.includes('filters.keyword')
      && viewSrc.includes('filters.sensitiveOnly') && viewSrc.includes('仅敏感操作'));
    ok('视图提供卡片/表格切换、按日/按实体分组、敏感高亮、分页 1–500 档',
      viewSrc.includes('value="cards"') && viewSrc.includes('value="table"') && viewSrc.includes('viewMode')
      && viewSrc.includes('groupBy') && viewSrc.includes('按日分组') && viewSrc.includes('按实体分组')
      && viewSrc.includes('is-sensitive') && viewSrc.includes(':value="500"') && viewSrc.includes('el-pagination'));
    ok('视图接入 /api/audit-analytics/timeline、/summary 与 /export（csv/json）',
      viewSrc.includes('/audit-analytics/timeline?') && viewSrc.includes('/audit-analytics/summary?')
      && viewSrc.includes('/api/audit-analytics/export?') && viewSrc.includes("downloadExport('csv')") && viewSrc.includes("downloadExport('json')")
      && viewSrc.includes("p.set('format', format)"));
    const viewCode = stripComments(viewSrc);
    ok('视图无任何写入口（无 POST/PUT/DELETE、无 /api/publish、无 /api/assets 写调用、fetch 仅 GET）',
      !/method:\s*['"](POST|PUT|DELETE|PATCH)['"]/i.test(viewCode) && !/\/api\/publish\b/.test(viewCode)
      && !/\/api\/assets\b/.test(viewCode) && !/\bapi\([^)]*method/.test(viewCode) && /method:\s*'GET'/.test(viewCode));
    ok('未改 Logs.vue：不含 AuditTimeline / auditTimeline 引用（互补不冲突）', !/AuditTimeline|auditTimeline|audit-analytics/.test(logsSrc));
    ok('视图未引用 Logs.vue / 未含 router / navigation 改动', !/Logs\.vue/.test(viewSrc));

    const docExists = fs.existsSync(DOC_SELF);
    const doc = docExists ? fs.readFileSync(DOC_SELF, 'utf8') : '';
    ok('交接文档 docs/交接-P2-CD到C.md 存在', docExists && doc.length > 200);
    ok('交接文档含给 C 的一行挂载说明（import + app.use(\'/api/audit-analytics\', auditAnalyticsRoutes)）',
      doc.includes("app.use('/api/audit-analytics', auditAnalyticsRoutes)") && doc.includes("import auditAnalyticsRoutes from './routes/auditAnalytics.js'"));
    ok('交接文档关联 AB-PLAN-98 / AB-REQ-102 / A204 / plan-98 / 5218 / audit_timeline.test.mjs / security_paging',
      ['AB-PLAN-98', 'AB-REQ-102', 'A204', 'plan-98', '5218', 'tests/audit_timeline.test.mjs', 'security_paging.test.mjs', '未自行挂载']
        .every((k) => doc.includes(k)));

    console.log(`\n通过 ${pass} / 失败 ${fail}`);
    if (fail > 0) {
      console.log('失败项：' + failed.join(' | '));
      process.exitCode = 1;
    }
  } finally {
    await new Promise((resolve) => server.close(() => resolve()));
    try { dbMod.closeDb(PROJECT_ID); } catch { /* noop */ }
    try { dbMod.registry.close(); } catch { /* noop */ }
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* noop */ }
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
