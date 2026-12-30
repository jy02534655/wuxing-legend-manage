// tests/project_ops.test.mjs — 会话 CC（AB-PLAN-97 / AB-REQ-101 / A203）：多项目克隆、跨项目资产比对与迁移工具
// 端口 5219（PROJECT_OPS_TEST_PORT 可覆盖）；隔离临时项目（自己建库、自造分类/资产，不触碰真实项目）。
// 覆盖：
//   CC-1：routes/projectOps.js 只读比对契约（compare 主键对齐 + 字段级 old→new，不下发全量 data；status 只读清单）
//   CC-2：lib/projectDiff.js 差异归类与导出纯函数（CSV BOM+CRLF、JSON、迁移候选、统计）
//   CC-3：clone 隔离克隆（强制新建沙盒、源库零写入、写前快照存在且可回滚、仅写沙盒）
//   CC-4：挂载契约（index.js 未被挂载、路由独立三端点、交接文档含一行挂载示例且未宣称已生效）
// 用法：node asset-board/tests/project_ops.test.mjs
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const DOCS = path.resolve(ROOT, '..', 'docs');
const PORT = Number(process.env.PROJECT_OPS_TEST_PORT || 5219);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-cc97-'));
process.env.ASSETBOARD_DATA_DIR = DATA_DIR;
const FROM_ID = 'proj_cc_from';
const TO_ID = 'proj_cc_to';
const FROM_PATH = path.join(DATA_DIR, 'from');
const TO_PATH = path.join(DATA_DIR, 'to');

let pass = 0;
let fail = 0;
const failed = [];
const section = (t) => console.log(`\n${t}`);
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; failed.push(name); console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); }
};
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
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

function insertAsset(db, projectId, category, bizKey, name, data, status = 'draft') {
  db.prepare(
    `INSERT INTO asset (id,project_id,category,biz_key,name,subtype,status,data,search_text,search_blob,source_path,source_hash,entry_hash,source_kind,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    `a_${projectId}_${bizKey}`, projectId, category, bizKey, name, '', status, JSON.stringify(data), '', '', '', '', '', 'live',
    '2026-12-30T00:00:00.000Z', '2026-12-30T00:00:00.000Z',
  );
}

async function main() {
  console.log(`project_ops.test.mjs（端口 ${PORT}，隔离临时项目 ${DATA_DIR}）`);

  const dbMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/db.js')).href);
  const backupMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/backup.js')).href);
  const opsMod = await import(pathToFileURL(path.join(ROOT, 'server/src/routes/projectOps.js')).href);
  const diffMod = await import(pathToFileURL(path.join(ROOT, 'web/src/lib/projectDiff.js')).href);
  const opsSrc = fs.readFileSync(path.join(ROOT, 'server/src/routes/projectOps.js'), 'utf8');
  const diffSrc = fs.readFileSync(path.join(ROOT, 'web/src/lib/projectDiff.js'), 'utf8');
  const indexSrc = fs.readFileSync(path.join(ROOT, 'server/src/index.js'), 'utf8');

  // ─────────────── 临时项目夹具（两个项目，同分类不同资产） ───────────────
  for (const [id, dir] of [[FROM_ID, FROM_PATH], [TO_ID, TO_PATH]]) {
    fs.mkdirSync(dir, { recursive: true });
    dbMod.registry.prepare('INSERT OR REPLACE INTO project (id,name,path,created_at) VALUES (?,?,?,?)')
      .run(id, id === FROM_ID ? 'cc-from' : 'cc-to', dir, '2026-12-30T00:00:00.000Z');
  }
  const catStmt = dbMod.getDb({ id: FROM_ID, path: FROM_PATH }).prepare(
    'INSERT INTO category_def (key,name,group_name,id_prefix,key_field,schema_json,list_columns,editor,source_glob,default_source_kind,sort,enabled) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
  );
  for (const [key, name] of [['item', '道具'], ['monster', '怪物']]) {
    catStmt.run(key, name, '', key.toUpperCase(), 'id', '[]', '[]', 'generic', '', 'live', 1, 1);
  }
  const fromDb = dbMod.getDb({ id: FROM_ID, path: FROM_PATH });
  const toDb = dbMod.getDb({ id: TO_ID, path: TO_PATH });
  // 源：i1(同名同值) i2(改名) i3(仅源有) m1(仅源有)
  insertAsset(fromDb, FROM_ID, 'item', 'i1', '铁剑', { name: '铁剑', atk: 10 }, 'published');
  insertAsset(fromDb, FROM_ID, 'item', 'i2', '旧盾', { name: '旧盾', def: 5 });
  insertAsset(fromDb, FROM_ID, 'item', 'i3', '仅源', { name: '仅源', note: 'x' });
  insertAsset(fromDb, FROM_ID, 'monster', 'm1', '仅源怪', { name: '仅源怪' });
  // 目标：i1(同名同值) i2(改 def) i4(仅目标有)
  insertAsset(toDb, TO_ID, 'item', 'i1', '铁剑', { name: '铁剑', atk: 10 }, 'published');
  insertAsset(toDb, TO_ID, 'item', 'i2', '新盾', { name: '新盾', def: 9 });
  insertAsset(toDb, TO_ID, 'item', 'i4', '仅目标', { name: '仅目标' });
  dbMod.closeDb(FROM_ID);
  dbMod.closeDb(TO_ID);

  const fromSnapshotBefore = snapshotDir(path.join(FROM_PATH, '.asset-board'));
  ok('临时项目库已生成（源快照）', Object.keys(fromSnapshotBefore).length > 0);

  // ─────────────── mini express 应用（不改 index.js） ───────────────
  const require = createRequire(path.join(ROOT, 'server', 'package.json'));
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/api/project-ops', opsMod.default);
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
    // ─────────────── [1] status 只读清单 ───────────────
    section('[1] GET /status 只读项目清单');
    const st = await j('GET', '/api/project-ops/status');
    ok('status 200 success=true 且 schema_version=1', st.status === 200 && st.body.success === true && st.body.data.schema_version === 1);
    const stFrom = st.body.data.projects.find((p) => p.id === FROM_ID);
    const stTo = st.body.data.projects.find((p) => p.id === TO_ID);
    ok('status 报告源 4 条 / 目标 3 条', !!stFrom && stFrom.asset_count === 4 && !!stTo && stTo.asset_count === 3, JSON.stringify(st.body.data.projects));
    ok('status 报告分类数（源 2 / 目标 1）', stFrom.category_count === 2 && stTo.category_count === 1);

    // ─────────────── [2] compare 主键对齐 + 字段级差异 ───────────────
    section('[2] GET /compare 主键对齐与字段级差异（不下发全量 data）');
    const cmp = await j('GET', '/api/project-ops/compare?from=' + FROM_ID + '&to=' + TO_ID + '&category=item');
    ok('compare 200 success=true', cmp.status === 200 && cmp.body.success === true);
    const c = cmp.body.data.categories[0];
    ok('分类=item', c.category === 'item');
    ok('主键对齐：only_from 1（i3）/ only_to 1（i4）/ common 2', c.only_from.length === 1 && c.only_to.length === 1 && c.common_count === 2, JSON.stringify({ of: c.only_from, ot: c.only_to, common: c.common_count }));
    ok('only_from 指向 i3', c.only_from[0].biz_key === 'i3');
    ok('only_to 指向 i4', c.only_to[0].biz_key === 'i4');
    ok('changed=1（i2 字段不一致）', c.changed.length === 1 && c.changed[0].biz_key === 'i2', JSON.stringify(c.changed));
    ok('changed 字段级：name + def 两条 old→new', c.changed[0].fields.length === 2, JSON.stringify(c.changed[0].fields));
    const fldMap = new Map(c.changed[0].fields.map((f) => [f.field, f]));
    ok('name: 旧盾→新盾', fldMap.get('name').old === '旧盾' && fldMap.get('name').new === '新盾');
    ok('def: 5→9', fldMap.get('def').old === '5' && fldMap.get('def').new === '9');
    ok('不下发全量 data（changed 条目只有变更字段，无整 data）', !('data' in c.changed[0]) && !c.changed[0].fields.some((f) => f.field === 'data'));
    ok('unchanged=1（i1 完全一致）', c.unchanged_count === 1);
    ok('summary 汇总正确', cmp.body.data.summary.only_from_total === 1 && cmp.body.data.summary.only_to_total === 1 && cmp.body.data.summary.changed_total === 1);

    // 全部分类比对（monster 仅源）
    const cmpAll = await j('GET', '/api/project-ops/compare?from=' + FROM_ID + '&to=' + TO_ID);
    ok('全部分类比对：2 个分类', cmpAll.body.data.categories.length === 2);
    const mon = cmpAll.body.data.categories.find((x) => x.category === 'monster');
    ok('monster：only_from=1（m1）/ only_to=0 / common=0', mon.only_from.length === 1 && mon.only_to.length === 0 && mon.common_count === 0);

    const cmpBad = await j('GET', '/api/project-ops/compare?from=' + FROM_ID);
    ok('缺 to 返回 400', cmpBad.status === 400 && cmpBad.body.success === false);
    const cmpSame = await j('GET', '/api/project-ops/compare?from=' + FROM_ID + '&to=' + FROM_ID);
    ok('from===to 返回 400', cmpSame.status === 400);

    // 源零写入（compare 后）
    const fromSnapshotAfterCompare = snapshotDir(path.join(FROM_PATH, '.asset-board'));
    ok('compare 后源库文件字节完全一致（零写入）', eq(fromSnapshotBefore, fromSnapshotAfterCompare));

    // ─────────────── [3] projectDiff.js 纯函数：归类/统计/候选/导出 ───────────────
    section('[3] lib/projectDiff.js 差异归类与导出');
    const built = diffMod.buildProjectDiff(cmp.body.data);
    ok('aligned 长度=1', built.aligned.length === 1);
    ok('summary.migrate_candidate_total=2（only_from i3 + changed i2）', built.summary.migrate_candidate_total === 2, JSON.stringify(built.summary));
    ok('候选清单含 missing_in_target 与 changed', built.candidates.some((x) => x.kind === 'missing_in_target') && built.candidates.some((x) => x.kind === 'changed'));
    ok('CSV 带 BOM + CRLF', built.csv.startsWith('\uFEFF') && built.csv.includes('\r\n'));
    ok('CSV 表头与 mediaCoverage 同口径', built.csv.split('\r\n')[0] === '\uFEFF分类,biz_key,名称,差异类型,变更字段数,字段,old,new');
    ok('CSV 含 i2 的 def 变更行', built.csv.includes('def') && built.csv.includes('5') && built.csv.includes('9'));
    ok('JSON 可解析且 schema_version=1', (() => { try { const o = JSON.parse(built.json); return o.schema_version === 1 && Array.isArray(o.categories); } catch { return false; } })());
    ok('diffFields 三类（added/removed/changed）', diffMod.diffFields({ a: 1 }, { a: 2, b: 3 }).length === 2 && diffMod.diffFields({ a: 1, z: 9 }, { a: 1 }).some((f) => f.change === 'removed'));

    // ─────────────── [4] clone 隔离克隆 + 源零写入 + 快照回滚 ───────────────
    section('[4] POST /clone 隔离克隆（源只读、写前快照、可回滚）');
    const clone = await j('POST', '/api/project-ops/clone', {
      from: FROM_ID,
      name: 'cc-sandbox',
      categories: ['item'],
      client_request_id: 'cc-clone-test-1',
    });
    ok('clone 200 success=true', clone.status === 200 && clone.body.success === true);
    const cr = clone.body.data;
    ok('强制新建沙盒项目（id 以 proj_ 开头、路径在 tmpdir）', cr.sandbox.id.startsWith('proj_') && cr.sandbox.path.startsWith(os.tmpdir()), JSON.stringify(cr.sandbox));
    ok('克隆资产=3（i1/i2/i3），配置=0', cr.assets.copied === 3 && cr.configs.copied === 0, JSON.stringify(cr.assets));
    ok('写前快照存在且 path 非空', !!cr.snapshot && !!cr.snapshot.path && cr.snapshot.path.endsWith('.db'));
    ok('沙盒库确实写入 3 条 asset', (() => {
      const p = dbMod.regGet('SELECT * FROM project WHERE id = ?', [cr.sandbox.id]);
      const db = dbMod.getDb(p);
      const n = db.prepare('SELECT COUNT(*) c FROM asset WHERE project_id = ?').get(cr.sandbox.id).c;
      dbMod.closeDb(cr.sandbox.id);
      return n === 3;
    })());

    // 源库在 clone 后依然零写入
    const fromSnapshotAfterClone = snapshotDir(path.join(FROM_PATH, '.asset-board'));
    ok('clone 后源库文件字节完全一致（源零写入）', eq(fromSnapshotBefore, fromSnapshotAfterClone));

    // 回滚：恢复写前快照 → 沙盒回到空
    const rollback = backupMod.restoreBackup({ id: cr.sandbox.id, path: cr.sandbox.path }, cr.snapshot.name);
    ok('回滚返回 restored', rollback.restored === cr.snapshot.name);
    const afterRollback = (() => {
      const db = dbMod.getDb({ id: cr.sandbox.id, path: cr.sandbox.path });
      const n = db.prepare('SELECT COUNT(*) c FROM asset WHERE project_id = ?').get(cr.sandbox.id).c;
      dbMod.closeDb(cr.sandbox.id);
      return n;
    })();
    ok('回滚后沙盒 asset=0（恢复到写前空态）', afterRollback === 0, String(afterRollback));

    // clone 校验
    const cloneBad = await j('POST', '/api/project-ops/clone', { from: FROM_ID, name: 'x' });
    ok('缺 categories 返回 400', cloneBad.status === 400);
    const cloneMissing = await j('POST', '/api/project-ops/clone', { name: 'x', categories: ['item'] });
    ok('缺 from 返回 400', cloneMissing.status === 400);

    // ─────────────── [5] 挂载契约与源码边界 ───────────────
    section('[5] 挂载契约与源码边界');
    ok('index.js 未被挂载 projectOps（不含 projectOps 引用）', !indexSrc.includes('projectOps'));
    ok('projectOps.js 为独立 Router 且提供 compare/status/clone', /r\.get\('\/compare'/.test(opsSrc) && /r\.get\('\/status'/.test(opsSrc) && /r\.post\('\/clone'/.test(opsSrc));
    ok('projectOps.js 只读打开项目库（readOnly）', opsSrc.includes('readOnly: true') || opsSrc.includes('immutable=1'));
    ok('projectDiff.js 导出 csvEscape/diffToCsv/diffToJson/buildProjectDiff', ['csvEscape', 'diffToCsv', 'diffToJson', 'buildProjectDiff', 'diffFields'].every((n) => diffSrc.includes(`export function ${n}`) || diffSrc.includes(`export const ${n}`)));
    const handoverPath = path.join(DOCS, '交接-P2-CC到C.md');
    const handover = fs.existsSync(handoverPath) ? fs.readFileSync(handoverPath, 'utf8') : '';
    ok('交接文档存在', handover.length > 0);
    ok('交接文档含一行挂载示例 app.use(/api/project-ops, projectOpsRoutes)', handover.includes("app.use('/api/project-ops', projectOpsRoutes)"));
    ok('交接文档明确未自行挂载 / 未改 index.js', handover.includes('未自行挂载') || handover.includes('未挂载') || handover.includes('不修改'));
  } finally {
    await new Promise((resolve) => srv.close(resolve));
  }

  console.log(`\nproject_ops.test.mjs: 通过 ${pass} / 失败 ${fail}`);
  if (fail) console.log('失败项：\n - ' + failed.join('\n - '));
  process.exitCode = fail ? 1 : 0;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
