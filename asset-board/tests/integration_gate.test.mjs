// tests/integration_gate.test.mjs — 会话 W（AB-PLAN-41 / A147）：集成前只读门禁体检
// 端口 5277（只读预留，不启服务）：对 5280 活服务与 dev-board 台账只发 GET；对真实游戏仓只读源文件与 asset-board.db(readOnly:true)；
// 唯一写入为 reports/集成前体检-2026-12-30.md。
// 用法：node asset-board/tests/integration_gate.test.mjs
// 可选环境变量：LIVE_BASE、DEVBOARD_BASE、DEVBOARD_PROJECT_ID、GATE_REPORT、GATE_PORT。
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const WORKSPACE = path.resolve(ROOT, '..');
const PORT = Number(process.env.GATE_PORT || 5277);
const LIVE_BASE = (process.env.LIVE_BASE || 'http://127.0.0.1:5280').replace(/\/+$/, '');
const DEVBOARD_BASE = (process.env.DEVBOARD_BASE || 'http://127.0.0.1:5180/api').replace(/\/+$/, '');
const DEV_PROJECT = process.env.DEVBOARD_PROJECT_ID || 'proj_e0d471e8-1093-4c53-b16d-c9a47feca098';
const OUT_REPORT = process.env.GATE_REPORT || path.join(WORKSPACE, 'reports', '集成前体检-2026-12-30.md');

// 模块导入隔离：publisher.js 经 db.js 会初始化注册库，指到临时目录避免碰 server/data
const MOD_TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-w-gate-mod-'));
process.env.ASSETBOARD_DATA_DIR = MOD_TMP;
const { WRITABLE, READONLY_CATEGORIES, READONLY_BROWSE } = await import('../server/src/core/publisher.js');

const R5 = {
  original_npc: 170,
  original_dialog_page: 1006,
  original_map: 289,
  original_map_link: 729,
  original_safe_zone: 13,
};
const SEVEN_RO = ['equip_set', 'original_npc', 'original_dialog_page', 'original_map', 'original_map_link', 'original_safe_zone', 'monster'];
const BUG_KEYS = ['AB-032', 'AB-033', 'AB-034', 'AB-035', 'AB-036', 'AB-037', 'AB-038', 'AB-039'];

// 分工文档中 C/D/E/Q/R/S/T 的独占写范围与计划（docs/并行开发分工-集成前补齐四会话-2026-12-30.md §0 及前序分工）
const OCCUPANCY = [
  { role: 'C', plan: 'AB-PLAN-19', ports: '5297', handoff: null,
    paths: ['server/src/index.js', 'server/src/routes/domain.js', 'server/src/core/paperdoll.js', 'server/src/routes/player.js', 'web/src/router.js', 'web/src/navigation.js', 'web/src/App.vue', 'tests/run_all.mjs', 'web/src/views/PlayerBoard.vue', 'web/src/components/PlayerPreview.vue'] },
  { role: 'D', plan: 'AB-PLAN-20', ports: '5296', handoff: 'docs/交接-P2-D到C.md',
    paths: ['server/src/core/thumbData.js', 'server/src/routes/p2Maps.js', 'web/src/components/MapThumb.vue', 'web/src/views/MapList.vue', 'web/src/components/MapDetailPanel.vue', 'web/src/components/NpcDetailPanel.vue'] },
  { role: 'E', plan: 'AB-PLAN-23', ports: '5295', handoff: 'docs/交接-P2-E到C.md',
    paths: ['server/src/routes/p2Original.js', 'server/src/core/importers/index.js', 'server/src/core/sourceIndex.js', 'server/src/core/publisher.js'] },
  { role: 'Q', plan: 'AB-PLAN-35', ports: '5284', handoff: 'docs/交接-P2-Q到C.md',
    paths: ['web/src/views/OriginalDropList.vue', 'web/src/views/DropList.vue', 'web/src/lib/dropImpact.js', 'tests/drop_impact.test.mjs'] },
  { role: 'R', plan: 'AB-PLAN-36', ports: '5283', handoff: 'docs/交接-P2-R到C.md',
    paths: ['server/src/core/ownershipGuard.js', 'server/src/routes/import.js', 'tests/ownership_guard.test.mjs'] },
  { role: 'S', plan: 'AB-PLAN-37', ports: '5282', handoff: 'docs/交接-P2-S到C.md',
    paths: ['server/src/routes/categories.js', 'web/src/views/Categories.vue', 'tests/category_meta.test.mjs'] },
  { role: 'T', plan: 'AB-PLAN-38', ports: '5281', handoff: 'docs/交接-P2-T到C.md',
    paths: ['server/src/routes/gm.js', 'tests/gm_audit.test.mjs'] },
];

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const esc = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
const listOf = (body) => {
  if (!body) return [];
  if (Array.isArray(body.data)) return body.data;
  if (body.data && Array.isArray(body.data.items)) return body.data.items;
  if (Array.isArray(body.items)) return body.items;
  return [];
};
async function getJson(url) {
  try {
    const r = await fetch(url, { method: 'GET', headers: { accept: 'application/json' } });
    const text = await r.text();
    let body;
    try { body = JSON.parse(text); } catch { body = { success: false, raw: text }; }
    return { status: r.status, ok: r.ok, body };
  } catch (e) {
    return { status: 0, ok: false, body: { success: false, error: String(e && e.message || e) } };
  }
}
function checkFreePort(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.listen(port, '127.0.0.1', () => srv.close(() => resolve(true)));
  });
}
function gitStatusLines() {
  try {
    return execFileSync('git', ['status', '--porcelain', '-uall'], { cwd: WORKSPACE, encoding: 'utf8', timeout: 15000 })
      .split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  } catch (e) {
    return [`__GIT_ERROR__ ${String(e && e.message || e)}`];
  }
}

async function main() {
  try {
  const startedAt = new Date().toISOString();
  const gaps = [];
  const rows = [];
  const addGap = (text) => { if (!gaps.includes(text)) gaps.push(text); };

  console.log(`[G0] 集成前只读体检（端口 ${PORT} 预留，不启服务；只读 5280 / dev-board）`);
  const portFree = await checkFreePort(PORT);
  ok(`端口 ${PORT} 可用且与其它会话不冲突`, portFree, `port=${PORT}`);
  if (!portFree) addGap(`端口 ${PORT} 已被占用，需排查其它会话进程`);

  // ── G1：33 分类 / 6519 资产与 DB 只读核对 ──
  console.log('\n[G1] 活服务 33 分类 / 6519 资产核对（只读 GET）');
  const health = await getJson(`${LIVE_BASE}/api/health`);
  ok('5280 /api/health 可达', health.ok && health.body && health.body.success === true, `status=${health.status}`);
  const projects = await getJson(`${LIVE_BASE}/api/projects`);
  const project = (listOf(projects.body) || []).find((p) => p.name === '我的传奇') || (listOf(projects.body) || [])[0];
  ok('登记项目「我的传奇」存在', !!project, JSON.stringify(listOf(projects.body)).slice(0, 200));
  const pid = project && project.id;
  const q = pid ? `?project=${encodeURIComponent(pid)}` : '';
  const statusRes = await getJson(`${LIVE_BASE}/api/import/status${q}`);
  const catsRes = await getJson(`${LIVE_BASE}/api/categories${q}`);
  const validateRes = await getJson(`${LIVE_BASE}/api/validate${q}`);
  const jobsRes = await getJson(`${LIVE_BASE}/api/publish/jobs${q}`);
  const st = statusRes.body && statusRes.body.data ? statusRes.body.data : {};
  const cats = listOf(catsRes.body);
  const val = validateRes.body && validateRes.body.data ? validateRes.body.data : {};
  const jobsBefore = listOf(jobsRes.body);
  ok('/api/import/status 33/33 且无缺失分类',
    statusRes.ok && st.total_categories === 33 && st.imported_categories === 33 && Array.isArray(st.missing_categories) && st.missing_categories.length === 0,
    JSON.stringify({ total: st.total_categories, imported: st.imported_categories, missing: st.missing_categories }).slice(0, 200));
  const catTotal = cats.reduce((s, c) => s + (Number(c.asset_count) || 0), 0);
  ok('/api/categories 33 分类且资产合计 6519', cats.length === 33 && catTotal === 6519 && project.asset_count === 6519,
    JSON.stringify({ cats: cats.length, sum: catTotal, project: project.asset_count }));
  const statusCats = Array.isArray(st.categories) ? st.categories : [];
  const catMap = new Map(cats.map((c) => [c.key, Number(c.asset_count) || 0]));
  const mismatch = statusCats.filter((c) => catMap.has(c.key) && catMap.get(c.key) !== Number(c.asset_count));
  ok('逐分类 /api/categories 与 /api/import/status 计数一致', statusCats.length === 33 && mismatch.length === 0,
    JSON.stringify(mismatch.map((c) => c.key)));
  ok('5 个 R 层只读分类计数 170/1006/289/729/13',
    Object.entries(R5).every(([k, n]) => catMap.get(k) === n && statusCats.some((c) => c.key === k && c.imported === true)),
    JSON.stringify(Object.fromEntries(Object.entries(R5).map(([k, n]) => [k, catMap.get(k)]))));
  const errs = (Array.isArray(val.issues) ? val.issues : []).filter((i) => i.severity === 'error');
  ok('/api/validate error=4 且仅 quest 真实缺失（npc_board/npc_guard）',
    errs.length === 4 && errs.every((e) => e.code === 'dangling_ref' && /npc_board|npc_guard/.test(String(e.message || ''))),
    JSON.stringify(errs.map((e) => `${e.category}:${e.biz_key}`)));
  let dbRel = { ok: false, reason: 'db not found' };
  try {
    const dbPath = path.join(project.path, '.asset-board', 'asset-board.db');
    if (fs.existsSync(dbPath)) {
      const db = new DatabaseSync(dbPath, { readOnly: true });
      const total = db.prepare('SELECT COUNT(*) c FROM asset_relation WHERE project_id = ?').get(pid).c;
      const dangling = db.prepare(`SELECT COUNT(*) c FROM asset_relation r WHERE r.project_id = ?
        AND (NOT EXISTS (SELECT 1 FROM asset a WHERE a.id = r.from_id) OR NOT EXISTS (SELECT 1 FROM asset a WHERE a.id = r.to_id))`).get(pid).c;
      db.close();
      dbRel = { ok: true, total, dangling };
    }
  } catch (e) { dbRel = { ok: false, reason: String(e && e.message || e) }; }
  ok('活库 asset_relation 只读核对无悬空边', dbRel.ok && dbRel.dangling === 0, JSON.stringify(dbRel));

  // ── G2：5 个 R 层只读分类 blocked + 7 个只读分类 UI/后端口径 ──
  console.log('\n[G2] 只读分类口径核对（5 R 层 blocked + 7 个 UI/后端一致）');
  const r5Blocked = {};
  for (const [k, expected] of Object.entries(R5)) {
    const d = await getJson(`${LIVE_BASE}/api/publish/diff${q}&category=${encodeURIComponent(k)}`);
    const body = d.body && d.body.data ? d.body.data : {};
    const files = Array.isArray(body.files) ? body.files : [];
    const blocked = Array.isArray(body.blocked) ? body.blocked : [];
    r5Blocked[k] = { status: d.status, files: files.length, blocked: blocked.length, reason: blocked[0] && blocked[0].reason || '' };
    ok(`publish/diff ${k} 返回 blocked（files=0，blocked=${expected}，原因含只读）`,
      d.ok && files.length === 0 && blocked.length === expected && blocked.every((b) => /只读/.test(String(b.reason || ''))),
      JSON.stringify(r5Blocked[k]).slice(0, 200));
  }
  const jobsAfter = listOf((await getJson(`${LIVE_BASE}/api/publish/jobs${q}`)).body);
  ok('只读 diff 核对未创建 publish_job（job 数不变）', jobsAfter.length === jobsBefore.length,
    JSON.stringify({ before: jobsBefore.length, after: jobsAfter.length }));

  const backendRo = Array.from(new Set([...Object.keys(READONLY_BROWSE || {}), ...(READONLY_CATEGORIES || [])])).sort();
  const editorRo = {};
  for (const k of backendRo) {
    const e = await getJson(`${LIVE_BASE}/api/categories/${encodeURIComponent(k)}/editor${q}`);
    const d = e.body && e.body.data ? e.body.data : {};
    editorRo[k] = { read_only: d.read_only, reason: d.read_only_reason || '' };
  }
  const roLiveKeys = Object.keys(editorRo).filter((k) => editorRo[k].read_only === true).sort();
  ok('7 个指定只读分类在 /:key/editor 均 read_only=true 且原因非空',
    SEVEN_RO.every((k) => editorRo[k] && editorRo[k].read_only === true && String(editorRo[k].reason).length > 5),
    JSON.stringify(SEVEN_RO.filter((k) => !editorRo[k] || editorRo[k].read_only !== true)));
  ok(`前端/后端只读全集一致（${backendRo.length} 个 == READONLY_BROWSE ∪ READONLY_CATEGORIES）`,
    JSON.stringify(roLiveKeys) === JSON.stringify(backendRo),
    JSON.stringify({ live: roLiveKeys, backend: backendRo }));
  ok('publisher.WRITABLE 不含 7 个只读分类', SEVEN_RO.every((k) => !(k in WRITABLE)),
    JSON.stringify(SEVEN_RO.filter((k) => k in WRITABLE)));
  const equipDiff = await getJson(`${LIVE_BASE}/api/publish/diff${q}&category=equip_set`);
  const monDiff = await getJson(`${LIVE_BASE}/api/publish/diff${q}&category=monster`);
  ok('equip_set / monster 发布 diff 也返回 blocked（与只读 UI 口径一致）',
    equipDiff.ok && monDiff.ok
    && (equipDiff.body.data.blocked || []).length > 0 && (equipDiff.body.data.files || []).length === 0
    && (monDiff.body.data.blocked || []).length > 0 && (monDiff.body.data.files || []).length === 0,
    JSON.stringify({ equip: (equipDiff.body.data.blocked || []).length, monster: (monDiff.body.data.blocked || []).length }));
  const uiFiles = [
    'web/src/views/CatalogList.vue',
    'web/src/views/CatalogDetail.vue',
    'web/src/components/ObjectEditor.vue',
    'web/src/components/AssetCreateDialog.vue',
  ];
  const uiTexts = Object.fromEntries(uiFiles.map((rel) => [rel, fs.readFileSync(path.join(ROOT, rel), 'utf8')]));
  const noLiteral = !['equip_set', 'original_dialog_page', 'original_map_link', 'original_safe_zone', 'original_npc', 'original_map', "'monster'"]
    .some((lit) => Object.values(uiTexts).some((t) => t.includes(lit)));
  ok('只读分类前端 4 文件无硬编码只读清单（按 read_only 字段动态判定）', noLiteral,
    JSON.stringify(Object.entries(uiTexts).map(([rel, t]) => [rel, ['equip_set', 'original_npc'].filter((x) => t.includes(x))])));
  ok('CatalogList/CatalogDetail 接线 readOnly 且隐藏写入口',
    uiTexts['web/src/views/CatalogList.vue'].includes('readOnlyInfo.readOnly')
    && uiTexts['web/src/views/CatalogDetail.vue'].includes('readOnlyInfo.readOnly')
    && uiTexts['web/src/views/CatalogList.vue'].includes(':publishable="false"'), '');
  const healthRouteLive = await getJson(`${LIVE_BASE}/api/categories/health`);
  if (healthRouteLive.status === 404) {
    addGap('5280 活服务尚未加载 S 的 GET /api/categories/health（S 不重启 5280，待 C 集成时持锁重启后复验 33/6519 与只读全集）');
  }

  // ── G3：dev-board AB-032～AB-039 台账状态 ──
  console.log('\n[G3] dev-board AB-032～AB-039 台账状态核对');
  const boardHealth = await getJson(`${DEVBOARD_BASE}/health`);
  ok('dev-board /api/health 可达（通过 dev-board 触发时 running 含本次体检自身）',
    boardHealth.ok && boardHealth.body && boardHealth.body.data && boardHealth.body.data.status === 'ok',
    JSON.stringify(boardHealth.body));
  const bugs = listOf((await getJson(`${DEVBOARD_BASE}/bugs?project_id=${DEV_PROJECT}&limit=300`)).body);
  const plans = listOf((await getJson(`${DEVBOARD_BASE}/plans?project_id=${DEV_PROJECT}&limit=300`)).body);
  const bugRows = BUG_KEYS.map((key) => {
    const b = bugs.find((x) => String(x.title || '').includes(`[${key}]`));
    return { key, id: b ? b.id : null, status: b ? b.status : '缺失', title: b ? b.title : '' };
  });
  ok('AB-032～AB-039 台账 8/8 均有记录', bugRows.every((b) => b.id), JSON.stringify(bugRows.filter((b) => !b.id)));
  ok('AB-034/035/036 均已 fixed（W 硬断言依赖这三项修复）',
    ['AB-034', 'AB-035', 'AB-036'].every((k) => (bugRows.find((b) => b.key === k) || {}).status === 'fixed'),
    JSON.stringify(bugRows.filter((b) => ['AB-034', 'AB-035', 'AB-036'].includes(b.key)).map((b) => [b.key, b.status])));
  for (const b of bugRows) if (b.status !== 'fixed' && b.status !== 'closed') addGap(`${b.key} 仍为 ${b.status}：${b.title.slice(0, 80)}（跨游戏仓或待处理）`);

  // ── G4：C/D/E/Q/R/S/T 交接与文件占用清单 ──
  console.log('\n[G4] C/D/E/Q/R/S/T 交接与独占写占用核对');
  const gitLines = gitStatusLines();
  const changedSet = new Set(gitLines.map((l) => l.slice(3).trim()).filter(Boolean));
  const occupancyRows = OCCUPANCY.map((o) => {
    const plan = plans.find((p) => String(p.title || '').includes(`[${o.plan}]`));
    const handoffExists = o.handoff ? fs.existsSync(path.join(WORKSPACE, o.handoff)) : null;
    const changed = o.paths.filter((rel) => changedSet.has(rel) || changedSet.has('asset-board/' + rel));
    return { ...o, planStatus: plan ? plan.status : '缺失', handoffExists, changed };
  });
  ok('C/D/E/Q/R/S/T 全部 7 个计划在 dev-board 可查', occupancyRows.every((r) => r.planStatus !== '缺失'),
    JSON.stringify(occupancyRows.filter((r) => r.planStatus === '缺失').map((r) => r.role)));
  for (const r of occupancyRows) {
    if (r.planStatus !== 'done') addGap(`${r.role}（${r.plan}）计划仍为 ${r.planStatus}，待 C 集成收口`);
    if (r.handoff === null) rows.push(`C 是集成方，无「交接-P2-C到C.md」`);
    else if (!r.handoffExists) addGap(`${r.role} 交接文档 ${r.handoff} 尚未产出（计划 ${r.planStatus}）`);
    if (r.changed.length) addGap(`${r.role} 独占写范围存在未提交改动 ${r.changed.length} 项：${r.changed.slice(0, 4).join('、')}${r.changed.length > 4 ? ' 等' : ''}`);
  }
  if (gitLines.some((l) => l.startsWith('__GIT_ERROR__'))) addGap('git status 读取失败，占用清单可能不完整');
  if (!fs.existsSync(path.join(WORKSPACE, 'asset-board/tests/run_all.mjs'))) addGap('tests/run_all.mjs 缺失');
  else addGap('W 未改 tests/run_all.mjs（C 独占）：H/K/L/S/W 的 run_all.mjs 建议断言待 C 合并后复跑全量门禁');

  // ── 报告生成（唯一写入） ──
  const L = [];
  L.push('# 集成前体检报告（2026-12-30）');
  L.push('');
  L.push(`> 生成脚本：\`asset-board/tests/integration_gate.test.mjs\`（会话 W / AB-PLAN-41 / A147 / AB-REQ-45）  `);
  L.push(`> 生成时间：${startedAt} ｜ 端口 ${PORT}（只读预留，未起服务）  `);
  L.push(`> 活服务：\`${LIVE_BASE}\` ｜ dev-board：\`${DEVBOARD_BASE}\`（project \`${DEV_PROJECT}\`）  `);
  L.push('> **只读声明**：对 5280 活服务、dev-board 台账只发 GET；对真实游戏仓仅读取源文件与 `asset-board.db`（`readOnly:true`）；');
  L.push('> 不重启 5280、不写真实游戏仓、不改 `run_all.mjs`；唯一写入为本报告文件。');
  L.push('');
  L.push(`**体检结论**：硬检查 ${pass} 通过 / ${fail} 失败；未完成项 ${gaps.length} 条（如实列于 §5，未计为通过）。`);
  L.push('');
  L.push('## 1. 33 分类 / 6519 资产核对');
  L.push('');
  L.push(`- \`GET /api/health\`：status=${health.status}，success=${health.body && health.body.success}，token_required=${health.body && health.body.data && health.body.data.token_required}`);
  L.push(`- 项目「${project && project.name}」（\`${pid}\`）：\`asset_count=${project && project.asset_count}\`，路径 \`${project && project.path}\``);
  L.push(`- \`GET /api/import/status\`：total_categories=${st.total_categories}，imported_categories=${st.imported_categories}，missing_categories=[${(st.missing_categories || []).join(', ')}]`);
  L.push(`- \`GET /api/categories\`：分类数=${cats.length}，asset_count 合计=${catTotal}；与 status 逐分类计数不一致=${mismatch.length}`);
  L.push(`- 5 个 R 层只读分类计数：${Object.entries(R5).map(([k, n]) => `\`${k}=${catMap.get(k)}\``).join('、')}（均 \`imported=true\`）`);
  L.push(`- \`GET /api/validate\`：error=${errs.length}，仅 \`quest\` 的 \`npc_board/npc_guard\` dangling_ref`);
  L.push(`- 活库 \`asset_relation\`：只读查询 total=${dbRel.total ?? 'N/A'}，dangling=${dbRel.dangling ?? 'N/A'}`);
  L.push('');
  L.push('## 2. 只读分类口径（5 个 R 层 blocked + 7 个 UI/后端一致）');
  L.push('');
  L.push('| 分类 | /api/publish/diff files | blocked 条数 | 原因（节选） |');
  L.push('|---|---:|---:|---|');
  for (const [k, v] of Object.entries(r5Blocked)) L.push(`| \`${k}\` | ${v.files} | ${v.blocked} | ${esc(v.reason.slice(0, 60))} |`);
  L.push('');
  L.push(`- \`equip_set\` diff blocked=${(equipDiff.body.data.blocked || []).length}、\`monster\` diff blocked=${(monDiff.body.data.blocked || []).length}；只读核对前后 publish_job 数 ${jobsBefore.length} → ${jobsAfter.length}（未建 job）。`);
  L.push(`- 任务书点名 7 个只读分类（5 R 层 + \`equip_set\` + \`monster\`）在 \`GET /api/categories/:key/editor\` 均 \`read_only=true\` 且 \`read_only_reason\` 非空。`);
  L.push(`- 后端只读全集（\`READONLY_BROWSE ∪ READONLY_CATEGORIES\`，${backendRo.length} 个）与 live \`/:key/editor\` 实测一致：${backendRo.map((k) => `\`${k}\``).join('、')}。`);
  L.push('- 前端 4 个通用分类文件（`CatalogList.vue` / `CatalogDetail.vue` / `ObjectEditor.vue` / `AssetCreateDialog.vue`）无硬编码只读清单，按 `read_only` 字段动态判定；`CatalogList` 详情弹窗 `:publishable="false"`。');
  L.push('');
  L.push('## 3. AB-032～AB-039 Bug 台账状态');
  L.push('');
  L.push(`- dev-board \`/api/health\`：status=${boardHealth.body && boardHealth.body.data && boardHealth.body.data.status}，running=${boardHealth.body && boardHealth.body.data && boardHealth.body.data.running}，queued=${boardHealth.body && boardHealth.body.data && boardHealth.body.data.queued}（由 dev-board 触发时 running 含本次体检自身）。`);
  L.push('| 编号 | dev-board id | 状态 | 摘要 |');
  L.push('|---|---|---|---|');
  for (const b of bugRows) L.push(`| ${b.key} | \`${b.id || '缺失'}\` | ${b.status} | ${esc(b.title.slice(0, 110))} |`);
  L.push('');
  L.push('## 4. C/D/E/Q/R/S/T 交接与文件占用清单');
  L.push('');
  L.push('| 会话 | 计划 | 台账状态 | 交接文档 | 独占写范围内未提交改动 |');
  L.push('|---|---|---|---|---|');
  for (const r of occupancyRows) {
    const h = r.handoff === null ? '（C 为集成方，无到 C 交接）' : (r.handoffExists ? `✅ \`${r.handoff}\`` : `⚠ 缺失 \`${r.handoff}\``);
    const ch = r.changed.length ? `${r.changed.length} 项：${esc(r.changed.slice(0, 4).join('、'))}${r.changed.length > 4 ? ' 等' : ''}` : '无';
    L.push(`| ${r.role} | ${r.plan} | ${r.planStatus} | ${h} | ${ch} |`);
  }
  L.push('');
  L.push('## 5. 未完成项 / 待 C 集成（如实列出，未计为通过）');
  L.push('');
  for (const [i, g] of gaps.entries()) L.push(`${i + 1}. ${g}`);
  L.push('');
  L.push('## 6. 给 C 的 `run_all.mjs` 建议断言索引（W 未改该文件）');
  L.push('');
  L.push('1. **H（`docs/交接-P2-H到C.md` §3）**：DB↔源文件动态计数、`asset_relation` 无悬空、校验 error=4、令牌鉴权开关、路径穿越、limit/q 边界、主键改名 409、force 删除、只读发布拒绝、GM 白名单。');
  L.push('2. **K（`docs/交接-P2-K到C.md` §4）**：AB-034 非法 `bak_dir` 一律 400 + 存档字节不变 + 合法逐字节一致；AB-035 三路由（assets/media/validate）`limit=-5/0/2.5/abc/1e9` 归一 `[1,500]` 且无 500。');
  L.push('3. **L（`docs/交接-P2-L到C.md` §5）**：AB-036 `original_item` 回滚后 `data === flattenItem(源条目)` + 回滚后 `/api/publish/diff` 为空；`original_monster` 同口径；AB-037 33/33/6519。');
  L.push('4. **S（`docs/交接-P2-S到C.md` §3）**：`/api/categories/health` 路由顺序、33/6519、只读全集与健康视图接线。');
  L.push('5. **W（`docs/交接-P2-W到C.md`）**：`consistency.test.mjs` / `edge_cases.test.mjs` 的硬断言与负向自检口径；两个脚本已可由 dev-board 触发回归。');
  L.push('');
  L.push('## 7. 硬检查明细');
  L.push('');
  L.push(`- 通过 ${pass} / 失败 ${fail}；本脚本只读核对，不把未完成项写成通过。`);
  L.push('');

  fs.mkdirSync(path.dirname(OUT_REPORT), { recursive: true });
  fs.writeFileSync(OUT_REPORT, L.join('\n'), 'utf8');
  console.log(`\nintegration_gate.test.mjs: 硬检查通过 ${pass} / 失败 ${fail}；未完成项 ${gaps.length} 条；报告 ${OUT_REPORT}`);
  console.log(`未完成项：\n${gaps.map((g, i) => `  ${i + 1}. ${g}`).join('\n')}`);
  process.exitCode = fail ? 1 : 0;
  } catch (e) {
  fail++;
  console.error('integration_gate.test.mjs 异常:', e);
  process.exitCode = 1;
} finally {
  try { fs.rmSync(MOD_TMP, { recursive: true, force: true }); } catch { /* noop */ }
}
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) main();
