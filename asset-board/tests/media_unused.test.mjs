// tests/media_unused.test.mjs — AB-PLAN-64 / A170（会话 AT）：素材「未被任何资产引用」筛选与引用溯源
// 用法：node asset-board/tests/media_unused.test.mjs
// 端口 5255：临时 SQLite + mini express 路由模块挂载（隔离 ASSETBOARD_DATA_DIR，不写真实库 / 不改 5280 / 不挂载 index.js）。
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const WEB = path.join(ROOT, 'web', 'src');
const SERVER = path.join(ROOT, 'server', 'src');
const DOCS = path.resolve(ROOT, '..', 'docs');
const PORT = Number(process.env.MEDIA_UNUSED_PORT || 5255);
const BASE = `http://127.0.0.1:${PORT}`;
const read = (...p) => fs.readFileSync(path.join(WEB, ...p), 'utf8');

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 隔离注册库与项目库到临时目录
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'media-unused-'));
process.env.ASSETBOARD_DATA_DIR = TMP;
const express = createRequire(path.join(SERVER, 'package.json'))('express');
const mediaRefs = await import(pathToFileURL(path.join(SERVER, 'routes', 'mediaRefs.js')).href);
const mf = await import(pathToFileURL(path.join(WEB, 'lib', 'mediaRefFilter.js')).href);
const { getDb, regRun, closeDb } = await import(pathToFileURL(path.join(SERVER, 'core', 'db.js')).href);
const { computeUnusedMedia, parsePagingInt, mediaGroupOf, unusedReasonOf, UNUSED_REASON_TEXT } = mediaRefs;

const PID = 'proj_media_unused_test';
const PROJ_PATH = path.join(TMP, 'project');
getDb({ id: PID, path: PROJ_PATH });
regRun('INSERT INTO project (id, name, path, created_at) VALUES (?,?,?,?)', [PID, '临时素材引用测试项目', PROJ_PATH, new Date().toISOString()]);
const db = getDb({ id: PID, path: PROJ_PATH });

// 构造 12 条 media 与 4 条 asset_relation，覆盖三类引用判定与三类未引用原因
const mediaSeed = [
  ['m_direct', 'ast_a', 'icon', 'assets/ui/icons/item/direct.png', { group: 'item_icon', name: 'direct' }],
  ['m_to_asset', 'ast_b', 'icon', 'assets/ui/icons/item/to_asset.png', { group: 'item_icon', name: 'to_asset' }],
  ['m_by_name', null, 'icon', 'assets/ui/icons/item/by_name.png', { group: 'item_icon', name: 'by_name' }],
  ['m_by_stem', null, 'icon', 'assets/ui/icons/item/by_stem.png', { group: 'item_icon', name: 'other' }],
  ['m_u1', 'ast_unused', 'portrait', 'assets/ui/npc_face/u1.png', { group: 'npc_face', name: 'u1' }],
  ['m_u2', 'ast_unused2', 'portrait', 'assets/ui/npc_face/u2.png', { group: 'npc_face', name: 'u2' }],
  ['m_u3', null, 'portrait', 'assets/ui/monster_face/u3.png', { group: 'monster_face', name: 'u3' }],
  ['m_u4', null, 'portrait', 'assets/ui/monster_face/u4.png', { group: 'monster_face', name: 'u4' }],
  ['m_u5', null, 'icon', 'assets/ui/icons/skill_icon/u5.png', { group: 'skill_icon', name: 'u5' }],
  ['m_u6', null, 'icon', 'assets/ui/icons/skill_icon/u6.png', { group: 'skill_icon', name: 'u6' }],
  ['m_u7', null, 'icon', 'assets/ui/icons/item_icon/u7.png', { group: 'item_icon', name: 'u7' }],
  ['m_u8', null, 'icon', 'assets/ui/icons/item_icon/u8.png', { group: 'item_icon', name: 'u8' }],
];
for (const [id, asset_id, kind, p, meta] of mediaSeed) {
  db.prepare('INSERT INTO media (id, project_id, asset_id, kind, path, size, sha256, meta, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(id, PID, asset_id, kind, p, 1, 'x', JSON.stringify(meta), new Date().toISOString());
}
const relSeed = [
  ['r1', 'm_direct', 'ast_x', 'direct_ref', { value: 'other' }],
  ['r2', 'ast_x', 'ast_b', 'stock_template', { value: 'to_asset' }],
  ['r3', 'ast_x', 'ast_y', 'stock_template', { value: 'by_name' }],
  ['r4', 'ast_x', 'ast_z', 'stock_template', { value: 'by_stem' }],
];
for (const [id, from_id, to_id, relation, meta] of relSeed) {
  db.prepare('INSERT INTO asset_relation (id, project_id, from_id, to_id, relation, meta, created_at) VALUES (?,?,?,?,?,?,?)')
    .run(id, PID, from_id, to_id, relation, JSON.stringify(meta), new Date().toISOString());
}

console.log('\n[1] 未引用素材计算（临时 SQLite，仅 media + asset_relation）');
{
  const res = computeUnusedMedia(db, PID, { limit: 500, page: 1 });
  ok('12 条素材命中 4 类引用，剩 8 条未引用', res.total === 8 && res.media_total === 12 && res.relation_edges === 4, JSON.stringify({ total: res.total, media_total: res.media_total }));
  const ids = res.items.map((x) => x.media_id);
  ok('直接 id / asset_id / meta.name / 路径文件名引用均被排除',
    !ids.includes('m_direct') && !ids.includes('m_to_asset') && !ids.includes('m_by_name') && !ids.includes('m_by_stem'), ids.join(','));
  ok('每项含 media_id / path / group / reason',
    res.items.every((x) => x.media_id && x.path && x.group && x.reason && x.reason_text));
  ok('未引用原因标签可复算（asset_not_referenced / no_asset_match）',
    res.items.filter((x) => x.reason === 'asset_not_referenced').length === 2
    && res.items.filter((x) => x.reason === 'no_asset_match').length === 6);
  ok('分组汇总与真实 media.meta.group 一致',
    eq(res.groups.sort(), ['item_icon', 'monster_face', 'npc_face', 'skill_icon']));
  ok('reason_text 中文说明存在', !!UNUSED_REASON_TEXT.no_relation_table && !!UNUSED_REASON_TEXT.asset_not_referenced && !!UNUSED_REASON_TEXT.no_asset_match);
  ok('mediaGroupOf / unusedReasonOf 兜底分组与原因', mediaGroupOf({}, 'assets/ui/custom/a.png') === 'ui' && unusedReasonOf({ asset_id: null }, { edgeCount: 0 }) === 'no_relation_table');
}

console.log('\n[2] 分页边界与 K 口径一致');
{
  ok('parsePagingInt limit ∈ [1,500]、page >= 1',
    parsePagingInt(0, 50, 500) === 1 && parsePagingInt(9999, 50, 500) === 500
    && parsePagingInt(-3, 50, 500) === 1 && parsePagingInt('abc', 50, 500) === 50
    && parsePagingInt('', 1, 1) === 1 && parsePagingInt(0, 1, Number.MAX_SAFE_INTEGER) === 1);
  const p1 = computeUnusedMedia(db, PID, { limit: 3, page: 1 });
  const p2 = computeUnusedMedia(db, PID, { limit: 3, page: 2 });
  const p3 = computeUnusedMedia(db, PID, { limit: 3, page: 3 });
  const p4 = computeUnusedMedia(db, PID, { limit: 3, page: 4 });
  ok('limit=3 分页不重不漏', p1.items.length === 3 && p2.items.length === 3 && p3.items.length === 2
    && eq([...p1.items, ...p2.items, ...p3.items].map((x) => x.media_id), computeUnusedMedia(db, PID, { limit: 500, page: 1 }).items.map((x) => x.media_id)));
  ok('has_more 与越界页返回空 items 但 total 不变', p1.has_more && !p3.has_more && p4.items.length === 0 && p4.total === 8);
  const bad = computeUnusedMedia(db, PID, { limit: 'NaN', page: -2 });
  ok('非法分页回落默认值不 500', bad.limit === 50 && bad.page === 1 && bad.total === 8);
  const byGroup = computeUnusedMedia(db, PID, { group: 'npc_face', limit: 500, page: 1 });
  ok('group 过滤与端点一致', byGroup.total === 2 && byGroup.items.every((x) => x.group === 'npc_face'));
}

console.log('\n[3] 空关系 / 空素材边界');
{
  const emptyDb = new DatabaseSync(path.join(TMP, 'empty.db'));
  emptyDb.exec('CREATE TABLE media (id TEXT, project_id TEXT, asset_id TEXT, kind TEXT, path TEXT, meta TEXT)');
  emptyDb.exec('CREATE TABLE asset_relation (project_id TEXT, from_id TEXT, to_id TEXT, meta TEXT)');
  emptyDb.prepare('INSERT INTO media VALUES (?,?,?,?,?,?)').run('m0', PID, null, 'icon', 'assets/ui/a.png', '{}');
  const noRel = computeUnusedMedia(emptyDb, PID, { limit: 500, page: 1 });
  ok('asset_relation 为空不 500 且全部标 no_relation_table', noRel.total === 1 && noRel.items[0].reason === 'no_relation_table' && noRel.relation_edges === 0);
  emptyDb.prepare('DELETE FROM media').run();
  const noMedia = computeUnusedMedia(emptyDb, PID, { limit: 500, page: 1 });
  ok('media 为空返回 total=0 / items=[]', noMedia.total === 0 && noMedia.items.length === 0);
  emptyDb.close();
}

console.log('\n[4] 前端 mediaRefFilter.js 纯逻辑');
{
  const all = computeUnusedMedia(db, PID, { limit: 500, page: 1 }).items;
  ok('按分组过滤', mf.filterUnusedMedia(all, { group: 'skill_icon' }).length === 2);
  ok('按路径 / 名称关键字过滤', mf.filterUnusedMedia(all, { q: 'u3' }).length === 1);
  const sum = mf.summarizeUnused(all);
  ok('汇总计数与原因标签', sum.total === 8 && sum.byReason.asset_not_referenced === 2 && sum.byReason.no_asset_match === 6);
  ok('分组选项按数量降序', mf.unusedGroupOptions(all).length === 4 && mf.unusedGroupOptions(all).every((g) => g.count === 2));
  ok('引用溯源提示含原因与核对入口', mf.traceHint(all.find((x) => x.reason === 'asset_not_referenced')).includes('被引用')
    && mf.traceHint(all.find((x) => x.reason === 'no_asset_match')).includes('asset_relation.meta.value'));
  ok('未挂载 / 不可用平缓降级文案', mf.unusedFallbackMessage('pending').includes('待集成')
    && mf.unusedFallbackMessage('error').includes('平缓降级'));
  ok('reasonLabel 与后端中文一致', mf.reasonLabel('no_relation_table') === UNUSED_REASON_TEXT.no_relation_table);
}

console.log('\n[5] Media.vue 源码契约（与 P / AF 零回退）');
{
  const src = read('views', 'Media.vue');
  ok('接入 mediaRefFilter.js 与未引用筛选',
    src.includes("from '../lib/mediaRefFilter.js'") && src.includes('未引用素材') && src.includes('unusedOnly'));
  ok('调用只读端点 /media-refs/media/unused 且未挂载时平缓降级',
    src.includes("api('/media-refs/media/unused'") && src.includes("unusedStatus.value = 'pending'") && !src.includes('ElMessage.error(e.message); } finally {\n    unusedLoading'));
  ok('引用溯源提示可展开', src.includes('引用溯源：') && src.includes('traceHint(row)'));
  ok('P/AF 覆盖度与缺图归因原样保留',
    src.includes('素材覆盖度看板') && src.includes('缺图归因 · missing_media')
    && src.includes('只看缺图') === false && src.includes('loadCoverage()') && src.includes('missingMediaToCsv'));
  ok('不新增写入口（无 POST / PUT / DELETE 业务写）', !/api\([^)]*method:\s*'(POST|PUT|DELETE)'/.test(src));
}

console.log('\n[6] mini express 挂载验证（5255，不改动 C 的 index.js）');
{
  const app = express();
  app.use(express.json());
  app.use('/api/media-refs', mediaRefs.default);
  const server = await new Promise((resolve) => {
    const s = app.listen(PORT, '127.0.0.1', () => resolve(s));
  });
  try {
    const r = await fetch(`${BASE}/api/media-refs/media/unused?project=${PID}&limit=3&page=1`);
    const j = await r.json();
    ok('HTTP 200 + success:true + data.items/total/page/limit',
      r.status === 200 && j.success === true && j.data.items.length === 3 && j.data.total === 8 && j.data.page === 1 && j.data.limit === 3);
    const bad = await fetch(`${BASE}/api/media-refs/media/unused?project=${PID}&limit=-5&page=0`);
    const bj = await bad.json();
    ok('非法分页 HTTP 200 且回落/夹紧（limit=-5→1, page=0→1）', bad.status === 200 && bj.success === true && bj.data.limit === 1 && bj.data.page === 1);
    const bad2 = await fetch(`${BASE}/api/media-refs/media/unused?project=${PID}&limit=abc&page=NaN`);
    const bj2 = await bad2.json();
    ok('非数字分页回落默认 50/1', bad2.status === 200 && bj2.data.limit === 50 && bj2.data.page === 1);
    const grp = await fetch(`${BASE}/api/media-refs/media/unused?project=${PID}&group=npc_face&limit=500&page=1`);
    const gj = await grp.json();
    ok('group 透传生效', grp.status === 200 && gj.data.total === 2 && gj.data.items.every((x) => x.group === 'npc_face'));
    ok('只读路由仅注册 GET /media/unused', mediaRefs.default.stack.filter((l) => l.route).length === 1
      && mediaRefs.default.stack.find((l) => l.route).route.path === '/media/unused'
      && Object.keys(mediaRefs.default.stack.find((l) => l.route).route.methods).join(',') === 'get');
  } finally {
    server.close();
    await sleep(20);
    closeDb(PID);
  }
}

console.log('\n[7] 交接文件');
{
  const handoff = fs.readFileSync(path.join(DOCS, '交接-P2-AT到C.md'), 'utf8');
  ok('docs/交接-P2-AT到C.md 存在', fs.existsSync(path.join(DOCS, '交接-P2-AT到C.md')));
  ok('交接含 C 一行挂载说明', handoff.includes("app.use('/api/media-refs', mediaRefsRoutes)"));
  ok('交接写明计划 / 验收 / 端口 / 索引', handoff.includes('AB-PLAN-64') && handoff.includes('A170') && handoff.includes('5255'));
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
if (fail) { console.error('AT 段断言存在失败'); process.exitCode = 1; }
else console.log('全部 AT 段（未引用素材筛选与引用溯源）断言通过');
