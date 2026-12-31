// tests/data_fix_verify.test.mjs — 会话 BG（AB-PLAN-75 / AB-REQ-79 / A181）：数据缺陷可修组修复验证
// 端口 5241 只读预留（不启服务）。只读：5280 活服务、dev-board 台账、真实项目源文件 / asset-board.db(readOnly)。
// 覆盖 AB-046（任务 NPC 真缺失修复，真实两步发布）、AB-052（公共掉落 crystal_sword 合并 weight=25）、
//      AB-054（文档/注释 195→134 条口径订正）、AB-059（ItemList 二级分类缺图统计口径明确为全库）。
// 用法：node asset-board/tests/data_fix_verify.test.mjs
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const WORKSPACE = path.resolve(ROOT, '..');
const PORT = Number(process.env.BG_PORT || 5241);
const LIVE_BASE = (process.env.LIVE_BASE || 'http://127.0.0.1:5280').replace(/\/+$/, '');
const DEVBOARD_BASE = (process.env.DEVBOARD_BASE || 'http://127.0.0.1:5180/api').replace(/\/+$/, '');
const DEV_PROJECT = process.env.DEVBOARD_PROJECT_ID || 'proj_e0d471e8-1093-4c53-b16d-c9a47feca098';
const { detectFingerprint } = await import('../server/src/core/formatFingerprint.js');

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const readWs = (rel) => fs.readFileSync(path.join(WORKSPACE, rel), 'utf8');
const textSha = (text) => crypto.createHash('sha256').update(text).digest('hex');
const listOf = (body) => {
  if (!body) return [];
  if (Array.isArray(body.data)) return body.data;
  if (body.data && Array.isArray(body.data.items)) return body.data.items;
  if (Array.isArray(body.items)) return body.items;
  return [];
};
async function getJson(url, opt) {
  try {
    const r = await fetch(url, { method: (opt && opt.method) || 'GET', headers: { accept: 'application/json', ...(opt && opt.body ? { 'content-type': 'application/json' } : {}) }, body: opt && opt.body ? JSON.stringify(opt.body) : undefined });
    const text = await r.text();
    let body;
    try { body = JSON.parse(text); } catch { body = { success: false, raw: text }; }
    return { status: r.status, ok: r.ok, body };
  } catch (e) { return { status: 0, ok: false, body: { success: false, error: String(e && e.message || e) } }; }
}
function checkFreePort(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.listen(port, '127.0.0.1', () => srv.close(() => resolve(true)));
  });
}

async function main() {
  console.log(`[BG] 数据缺陷可修组验证（端口 ${PORT} 只读预留）`);
  ok(`端口 ${PORT} 可用（只读预留，不启服务）`, await checkFreePort(PORT));

  // ── 项目定位 ──
  const projects = await getJson(`${LIVE_BASE}/api/projects`);
  const project = listOf(projects.body).find((p) => p.name === '我的传奇') || listOf(projects.body)[0];
  ok('5280 可达且登记项目「我的传奇」存在', projects.ok && !!project, `status=${projects.status}`);
  const pid = project && project.id;
  const projPath = (project && project.path) || 'E:/游戏/我的传奇';
  const qPath = path.join(projPath, 'resources', 'data', 'quests', 'quests.json');
  const dPath = path.join(projPath, 'resources', 'data', 'drops', 'drops.json');
  const dbPath = path.join(projPath, '.asset-board', 'asset-board.db');

  // ── AB-046：任务 NPC 真缺失修复 ──
  console.log('\n[A] AB-046 任务 NPC 引用（quests.json / DB / validate / 两步发布作业）');
  const qText = fs.readFileSync(qPath, 'utf8');
  const qJson = JSON.parse(qText.replace(/^\uFEFF/, ''));
  const entries = qJson.entries || [];
  const q1 = entries.find((e) => e.quest_id === 'q_bounty_wolf_fang');
  const q2 = entries.find((e) => e.quest_id === 'q_main_01_01');
  const dangling = entries.flatMap((e) => ['giver_npc', 'turn_in_npc'].filter((f) => ['npc_board', 'npc_guard'].includes(String(e[f] || ''))).map((f) => `${e.quest_id}.${f}=${e[f]}`));
  ok('任务仍为 78 条且无 npc_board / npc_guard 遗留引用', entries.length === 78 && dangling.length === 0, JSON.stringify(dangling));
  ok('q_bounty_wolf_fang giver/turn_in = npc_town_notice_board',
    q1 && q1.giver_npc === 'npc_town_notice_board' && q1.turn_in_npc === 'npc_town_notice_board', JSON.stringify(q1 && { g: q1.giver_npc, t: q1.turn_in_npc }));
  // 注：治理报告建议 npc_town_guard_01，但 quest.giver_npc 的枚举由既有取值派生（distinct:quest.giver_npc），
  // 写入校验（fieldValidator）不接受未在枚举中的 npc_town_guard_01；故采用枚举内真实存在且被 4 条任务引用的守卫 NPC npc_town_guard_square。
  ok('q_main_01_01 giver/turn_in = npc_town_guard_square（枚举内真实守卫 NPC，替代被枚举校验拒绝的 npc_town_guard_01）',
    q2 && q2.giver_npc === 'npc_town_guard_square' && q2.turn_in_npc === 'npc_town_guard_square', JSON.stringify(q2 && { g: q2.giver_npc, t: q2.turn_in_npc }));
  const npcText = fs.readFileSync(path.join(projPath, 'resources', 'data', 'npcs', 'npcs.json'), 'utf8');
  const npcJson = JSON.parse(npcText.replace(/^\uFEFF/, ''));
  const npcIds = new Set((npcJson.entries || []).map((n) => String(n.npc_id)));
  ok('修复目标 NPC 在 Demo npcs.json 真实存在（npc_town_notice_board / npc_town_guard_square）',
    npcIds.has('npc_town_notice_board') && npcIds.has('npc_town_guard_square'));

  const fpQ = detectFingerprint(qText);
  ok('quests.json 格式指纹保持 2sp/LF/尾换行/无 BOM',
    fpQ.indent === '  ' && fpQ.eol === '\n' && fpQ.trailingNewline === true && fpQ.bom === false, JSON.stringify(fpQ));

  const val = await getJson(`${LIVE_BASE}/api/validate?project=${encodeURIComponent(pid)}`);
  const vd = (val.body && val.body.data) || {};
  const errs = (Array.isArray(vd.issues) ? vd.issues : []).filter((i) => i.severity === 'error');
  ok('5280 /api/validate summary.error=0 且无 dangling_ref（修复前 error=4）',
    val.ok && vd.summary && vd.summary.error === 0 && errs.length === 0,
    JSON.stringify({ summary: vd.summary, errs: errs.map((e) => `${e.biz_key}.${e.field}`) }));

  const diff = await getJson(`${LIVE_BASE}/api/publish/diff?project=${encodeURIComponent(pid)}`, { method: 'POST', body: {} });
  const diffFiles = ((diff.body && diff.body.data && diff.body.data.files) || []).map((f) => f.path);
  ok('发布 diff 中 quests.json / drops.json 已无待发布差异（已发布完成）',
    diff.ok && !diffFiles.includes('resources/data/quests/quests.json') && !diffFiles.includes('resources/data/drops/drops.json'), JSON.stringify(diffFiles));

  const jobs = listOf((await getJson(`${LIVE_BASE}/api/publish/jobs?project=${encodeURIComponent(pid)}`)).body);
  const fixJob = jobs.find((x) => x.status === 'done' && x.type === 'publish' && Array.isArray(x.scope && x.scope.files)
    && x.scope.files.includes('resources/data/quests/quests.json') && x.scope.files.includes('resources/data/drops/drops.json'));
  ok('存在真实 done 发布作业（两份源文件、stats.files=2 / assets=3 / changes=5）',
    !!fixJob && fixJob.stats && fixJob.stats.files === 2 && fixJob.stats.assets === 3 && fixJob.stats.changes === 5,
    fixJob ? JSON.stringify({ id: fixJob.id, stats: fixJob.stats }) : '未找到');
  if (fixJob) console.log(`    job=${fixJob.id}`);

  // ── AB-052：公共掉落 crystal_sword 合并 ──
  console.log('\n[B] AB-052 公共掉落表 boss_dragon_guard crystal_sword 合并为 weight=25');
  const dText = fs.readFileSync(dPath, 'utf8');
  const dJson = JSON.parse(dText.replace(/^\uFEFF/, ''));
  const tables = dJson.entries || [];
  const rows = tables.reduce((s, t) => s + (t.entries ? t.entries.length : 0), 0);
  const bdg = tables.find((t) => t.table_id === 'boss_dragon_guard');
  const bdgCrystals = (bdg ? bdg.entries : []).filter((e) => e.item_id === 'crystal_sword');
  ok('公共掉落表 11 表 / 133 条（AB-052 合并 1 条后；修复前 134 条）', tables.length === 11 && rows === 133, JSON.stringify({ tables: tables.length, rows }));
  ok('boss_dragon_guard 内 crystal_sword 仅 1 条且 weight=25 / qty 1-1',
    bdgCrystals.length === 1 && bdgCrystals[0].weight === 25 && bdgCrystals[0].min_qty === 1 && bdgCrystals[0].max_qty === 1,
    JSON.stringify(bdgCrystals));
  const allCrystal = tables.flatMap((t) => t.entries.filter((e) => e.item_id === 'crystal_sword').map((e) => `${t.table_id}:${e.weight}`));
  ok('全表 crystal_sword 共 3 条（boss:5 / boss_dragon_guard:25 / volcano:8），仅 boss_dragon_guard 原重复已合并',
    allCrystal.length === 3 && allCrystal.includes('boss_dragon_guard:25') && allCrystal.includes('boss:5') && allCrystal.includes('volcano:8'),
    JSON.stringify(allCrystal));
  const fpD = detectFingerprint(dText);
  ok('drops.json 格式指纹保持 2sp/LF/尾换行/无 BOM',
    fpD.indent === '  ' && fpD.eol === '\n' && fpD.trailingNewline === true && fpD.bom === false, JSON.stringify(fpD));
  ok('drops.json 非空且 sha256 与修复前不同（已真实写回）',
    textSha(dText).length === 64 && textSha(dText) !== '74e0bbb8ea44b385cf74e23f88be1eb01d003a726b203fdc0701f1e4d3da2e84');

  // ── 真实库只读一致性（DB ↔ 源文件）──
  console.log('\n[C] 真实库只读核对（asset / prob_entry 与源文件一致）');
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const dbQ = db.prepare('SELECT biz_key,data FROM asset WHERE project_id=? AND category=? AND biz_key IN (?,?)').all(pid, 'quest', 'q_bounty_wolf_fang', 'q_main_01_01');
    const dataMap = Object.fromEntries(dbQ.map((r) => [r.biz_key, JSON.parse(r.data)]));
    ok('DB quest 数据与源文件一致（notice_board / guard_square）',
      dataMap.q_bounty_wolf_fang && dataMap.q_bounty_wolf_fang.giver_npc === 'npc_town_notice_board' && dataMap.q_bounty_wolf_fang.turn_in_npc === 'npc_town_notice_board'
      && dataMap.q_main_01_01 && dataMap.q_main_01_01.giver_npc === 'npc_town_guard_square' && dataMap.q_main_01_01.turn_in_npc === 'npc_town_guard_square');
    const pt = db.prepare('SELECT id FROM prob_table WHERE project_id=? AND table_key=? AND kind=?').get(pid, 'boss_dragon_guard', 'drop');
    const pe = db.prepare('SELECT target_key,weight,min_qty,max_qty FROM prob_entry WHERE table_id=? AND target_key=?').all(pt.id, 'crystal_sword');
    ok('DB prob_entry boss_dragon_guard:crystal_sword 仅 1 条 weight=25',
      pe.length === 1 && pe[0].weight === 25 && pe[0].min_qty === 1 && pe[0].max_qty === 1, JSON.stringify(pe));
    const dropTotal = db.prepare('SELECT COUNT(*) c FROM prob_entry e JOIN prob_table t ON t.id=e.table_id WHERE t.project_id=? AND t.kind=?').get(pid, 'drop').c;
    ok('DB 公共掉落条目总数为 133（与 drops.json 一致）', dropTotal === 133, String(dropTotal));
  } finally { db.close(); }

  // ── AB-054：文档/注释口径订正 ──
  console.log('\n[D] AB-054 文档/注释「11 表 / 134 条」订正');
  const ownDoc = readWs('docs/文件权威源归属.md');
  const dropRow = ownDoc.split(/\r?\n/).find((l) => l.includes('drops/drops.json')) || '';
  ok('docs/文件权威源归属.md 的 drops/drops.json 行订正为「11 表 / 134 条」', /11 表 \/ 134 条/.test(dropRow), dropRow.slice(0, 160));
  ok('归属文档 drops 行不再以 195 条作为该表规模（195 仅作为 drops+card_pools 合计说明）', !/11 表 \/ 195 条/.test(ownDoc) && ownDoc.includes('概率条目合计 195'));
  const dropImpact = read('web/src/lib/dropImpact.js');
  ok('dropImpact.js demo.group_key 订正为「11 表 / 134 条」，无旧 195 口径',
    /11 表 \/ 134 条/.test(dropImpact) && !/11 表 \/ 195 条/.test(dropImpact));

  // ── AB-059：ItemList 二级分类缺图统计口径 ──
  console.log('\n[E] AB-059 ItemList 二级分类缺图统计口径');
  const itemSrc = read('web/src/views/ItemList.vue');
  ok('ItemList 工具栏缺图计数明确标为「全库缺图 / 当前搜索范围缺图」并带口径说明',
    itemSrc.includes('全库缺图') && itemSrc.includes('当前搜索范围缺图') && itemSrc.includes('不含二级分类/来源筛选') && itemSrc.includes('缺图数为全库口径'));
  ok('ItemList 不再直接输出无口径的「· 缺图 {{ facets.missing_image }}」', !itemSrc.includes('· 缺图 {{ facets.missing_image }}'));
  const pot = await getJson(`${LIVE_BASE}/api/domain/items?group=potion&limit=5&project=${encodeURIComponent(pid)}`);
  const pd = (pot.body && pot.body.data) || {};
  const potMiss = await getJson(`${LIVE_BASE}/api/domain/items?group=potion&missing=1&limit=5&project=${encodeURIComponent(pid)}`);
  const pmd = (potMiss.body && potMiss.body.data) || {};
  ok('5280 实测 group=potion：total=126（含增益药）且 facets.missing_image=163（全库口径）；missing=1 时 total=0（组内 0 缺图）',
    pot.ok && pd.total === 126 && pd.facets && Number(pd.facets.missing_image) === 163 && potMiss.ok && pmd.total === 0,
    JSON.stringify({ total: pd.total, facetsMissing: pd.facets && pd.facets.missing_image, missTotal: pmd.total }));

  // ── dev-board 四 Bug 真实状态 ──
  console.log('\n[F] dev-board AB-046 / AB-052 / AB-054 / AB-059 状态');
  const bugs = listOf((await getJson(`${DEVBOARD_BASE}/bugs?project_id=${DEV_PROJECT}&limit=300`)).body);
  const bugRows = ['AB-046', 'AB-052', 'AB-054', 'AB-059'].map((key) => {
    const b = bugs.find((x) => String(x.title || '').includes(`[${key}]`));
    const fx = b && b.fix_info && typeof b.fix_info === 'object' ? b.fix_info : {};
    return { key, id: b ? b.id : null, status: b ? b.status : '缺失', hasFix: Object.keys(fx).length > 0, fx };
  });
  ok('四个 Bug 台账均存在且 status=fixed 并带 fix_info', bugRows.every((b) => b.id && b.status === 'fixed' && b.hasFix),
    JSON.stringify(bugRows.map((b) => [b.key, b.status, b.hasFix])));

  // ── 未擅改项核对（只读记录）──
  const untouched = ['AB-047', 'AB-048', 'AB-050', 'AB-051', 'AB-053'].map((key) => {
    const b = bugs.find((x) => String(x.title || '').includes(`[${key}]`));
    return { key, status: b ? b.status : '缺失' };
  });
  ok('未擅改需确认项（AB-047/048/050/051/053 仍保持非 fixed 原状态）', untouched.every((b) => b.status !== 'fixed'),
    JSON.stringify(untouched));

  console.log(`\ndata_fix_verify.test.mjs: 通过 ${pass} / 失败 ${fail}`);
  process.exitCode = fail ? 1 : 0;
}

main().catch((e) => { console.error('data_fix_verify.test.mjs 异常:', e); process.exitCode = 1; });
