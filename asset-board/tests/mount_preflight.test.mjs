// mount_preflight.test.mjs — 会话 CK / AB-PLAN-105 / AB-REQ-109 / A211（端口约定 5211，只读）
// 校验 reports/C集成挂载预检-2026-12-30.md 与 docs/交接-P2-CK到C.md 是否按 21:57+ 源码态
// 100% 覆盖 BQ M01–M13 与新增独立路由/前端新组件视图，逐项四态标注、来源/目标行号/一行示例/影响验收齐全，
// 并核对 routes/*.js 全量导出路径、通配顺序、鉴权与分页口径、前端路由重名与 NAV_GROUPS.fixed=9。
// 不启服务、不碰 5280、不改任何业务源码；只读取源码、报告与交接文档。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..'); // 项目根目录
const AB = path.join(ROOT, 'asset-board');
const REPORT = path.join(ROOT, 'reports/C集成挂载预检-2026-12-30.md');
const HANDOFF = path.join(ROOT, 'docs/交接-P2-CK到C.md');
const PORT = 5211;

let passed = 0;
let failed = 0;
function ok(name, cond, detail = '') {
  if (cond) { passed += 1; console.log(`  ✓ ${name}`); }
  else { failed += 1; console.error(`  ✗ ${name}${detail ? ' :: ' + detail : ''}`); }
}
function read(rel) {
  const abs = path.isAbsolute(rel) ? rel : path.join(ROOT, rel);
  return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
}
function linesOf(rel) {
  const s = read(rel);
  return s ? s.split(/\r?\n/) : [];
}

console.log(`=== mount_preflight.test.mjs（CK / AB-PLAN-105 / A211；端口 ${PORT}，只读源码与报告）===`);

const report = read(REPORT);
const handoff = read(HANDOFF);
ok('[0] 预检报告与 CK 交接文档均已落盘', !!report && !!handoff);
if (!report || !handoff) {
  console.error(`=== 失败 ${passed} / 通过 ${passed} / 失败 ${failed} ===`);
  process.exit(1);
}

// ── [1] 解析附录机器可核对 JSON ──
const m = report.match(/<!-- ck:data:start -->\s*```json\s*([\s\S]*?)\s*```\s*<!-- ck:data:end -->/);
ok('[1] 报告含机器可核对 JSON 附录', !!m, '缺少 ck:data:start/end 块');
if (!m) process.exit(1);
let data;
try { data = JSON.parse(m[1]); }
catch (e) { console.error('  JSON 解析失败:', e.message); process.exit(1); }
ok('[1] 附录 JSON 合法且四态枚举齐全',
  Array.isArray(data.statuses) && ['已挂载', '未挂载', '文件已落盘待接线', '文件仍缺失'].every((s) => data.statuses.includes(s)));

const checklist = Array.isArray(data.checklist) ? data.checklist : [];
const byId = new Map(checklist.map((x) => [x.id, x]));
const requiredIds = [
  ...Array.from({ length: 13 }, (_, i) => `M${String(i + 1).padStart(2, '0')}`),
  ...Array.from({ length: 12 }, (_, i) => `N${String(i + 1).padStart(2, '0')}`),
];
const missingIds = requiredIds.filter((id) => !byId.has(id));
ok('[1] 清单覆盖 M01–M13 + N01–N12 共 25 项', missingIds.length === 0, `缺失 ${missingIds.join(',')}`);
ok('[1] 清单无重复项', checklist.length === byId.size, `len=${checklist.length} unique=${byId.size}`);

// ── [2] 逐项字段齐全 + 四态与源码真实对拍 ──
let fieldBad = [];
let statusBad = [];
for (const item of checklist) {
  for (const k of ['id', 'status', 'source', 'target', 'example', 'acceptance', 'verify']) {
    if (!item[k] || (typeof item[k] === 'string' && !item[k].trim())) fieldBad.push(`${item.id}.${k}`);
  }
  if (!data.statuses.includes(item.status)) statusBad.push(`${item.id}=${item.status}`);
  const v = item.verify || {};
  for (const f of v.exists || []) {
    if (!fs.existsSync(path.join(ROOT, f))) statusBad.push(`${item.id}:exists(${f})`);
  }
  for (const f of v.absent || []) {
    if (fs.existsSync(path.join(ROOT, f))) statusBad.push(`${item.id}:absent(${f})`);
  }
  for (const p of v.presentIn || []) {
    const c = read(p.file);
    if (c === null || !c.includes(p.needle)) statusBad.push(`${item.id}:presentIn(${p.file}:${p.needle})`);
  }
  for (const p of v.absentIn || []) {
    const c = read(p.file);
    if (c === null || c.includes(p.needle)) statusBad.push(`${item.id}:absentIn(${p.file}:${p.needle})`);
  }
  if (item.status === '已挂载' && !(v.presentIn || []).length) statusBad.push(`${item.id}:已挂载缺 presentIn`);
  if (item.status === '文件已落盘待接线' && !(v.exists || []).length) statusBad.push(`${item.id}:待接线缺 exists`);
  if (item.status === '文件仍缺失' && !(v.absent || []).length) statusBad.push(`${item.id}:仍缺失缺 absent`);
}
ok('[2] 25 项来源/目标行号/一行示例/影响验收字段齐全', fieldBad.length === 0, fieldBad.join(','));
ok('[2] 四态标注与源码实际挂载/落盘/缺失逐项一致（不臆造）', statusBad.length === 0, statusBad.join('; '));

// ── [3] M01–M13 与点名新增模块在正文表格中逐项可见 ──
for (const id of requiredIds) {
  const tableOk = report.split('\n').some((l) => l.trim().startsWith(`| ${id} |`));
  if (!tableOk) ok(`[3] 正文明细表含 ${id}`, false);
}
ok('[3] 正文明细表覆盖 M01–M13 + N01–N12',
  requiredIds.every((id) => report.split('\n').some((l) => l.trim().startsWith(`| ${id} |`))));
for (const f of ['observability.js', 'mediaRefs.js', 'projectOps.js', 'auditAnalytics.js', 'relationGraph.js']) {
  ok(`[3] 点名新增路由 ${f} 在报告与交接中均有定位`, report.includes(f) && handoff.includes(f));
}

// ── [4] routes/*.js 全量导出路径对拍 ──
const routesDir = path.join(AB, 'server/src/routes');
const routeFiles = fs.readdirSync(routesDir).filter((f) => f.endsWith('.js')).sort();
ok('[4] routes/*.js 共 26 个文件', routeFiles.length === 26, `actual=${routeFiles.length}`);
const contractSection = report.split('### 3.1')[1]?.split('### 3.2')[0] || '';
let pathMissing = [];
let totalExports = 0;
for (const f of routeFiles) {
  const src = fs.readFileSync(path.join(routesDir, f), 'utf8');
  const lines = src.split(/\r?\n/);
  const entries = [];
  lines.forEach((l, i) => {
    const mm = l.match(/^\s*r\.(get|post|put|delete|patch|use)\(\s*['"]([^'"]*)['"]/);
    if (mm) entries.push(`${i + 1} ${mm[1].toUpperCase()} ${mm[2]}`);
  });
  totalExports += entries.length;
  if (!contractSection.includes(`| \`${f}\` |`)) pathMissing.push(`${f}:表格行`);
  for (const e of entries) {
    if (!contractSection.includes(e)) pathMissing.push(`${f}:${e}`);
  }
}
ok('[4] 全部路由导出路径与行号逐条出现在报告契约表（无遗漏）', pathMissing.length === 0, pathMissing.slice(0, 12).join(' | '));
ok('[4] 路由导出总数 > 70', totalExports > 70, `actual=${totalExports}`);

const indexSrc = read('asset-board/server/src/index.js');
const imports = new Map([...indexSrc.matchAll(/^import (\w+) from '\.\/routes\/([^']+)';/gm)].map((x) => [x[2], x[1]]));
const mountedSyms = new Set([...indexSrc.matchAll(/^app\.use\('[^']+', (\w+)\);/gm)].map((x) => x[1]));
const actualMounted = routeFiles.filter((f) => f !== '_ctx.js' && mountedSyms.has(imports.get(f))).sort();
const actualUnmounted = routeFiles.filter((f) => f !== '_ctx.js' && !mountedSyms.has(imports.get(f))).sort();
const declaredMounted = (data.routeContracts.mounted || []).filter((x) => x !== '_ctx_helper').sort();
const declaredUnmounted = (data.routeContracts.unmounted || []).sort();
ok('[4] routeContracts.mounted 与 index.js 实际挂载一致',
  JSON.stringify(actualMounted) === JSON.stringify(declaredMounted),
  `actual=${actualMounted.join(',')} declared=${declaredMounted.join(',')}`);
ok('[4] routeContracts.unmounted 与 index.js 实际未挂载一致',
  JSON.stringify(actualUnmounted) === JSON.stringify(declaredUnmounted),
  `actual=${actualUnmounted.join(',')} declared=${declaredUnmounted.join(',')}`);

// ── [5] 前缀 / 通配 / 分页 / 鉴权 / 只读口径证据 ──
const catLines = linesOf('asset-board/server/src/routes/categories.js');
const healthLine = catLines.findIndex((l) => l.includes("r.get('/health'"));
const keyLine = catLines.findIndex((l) => l.includes("r.get('/:key'"));
ok('[5] /api/categories/health 在 /:key 之前（C3 无吞并）', healthLine > 0 && keyLine > healthLine,
  `health=${healthLine + 1}, :key=${keyLine + 1}`);
for (const [f, needle] of [
  ['configs.js', "r.get('/:key'"], ['prob.js', "r.get('/:id'"],
  ['assets.js', "r.get('/:id'"], ['saves.js', "r.get('/:name'"], ['project.js', "r.delete('/:id'"],
]) {
  const ls = linesOf(`asset-board/server/src/routes/${f}`);
  const wi = ls.findIndex((l) => l.includes(needle));
  const staticBefore = ls.slice(0, wi).some((l) => /^\s*r\.(get|post|put|delete)\('\/(?!:)/.test(l));
  ok(`[5] ${f} 通配 ${needle} 之前有静态路由（C4 无吞并）`, wi > 0 && staticBefore);
}
for (const [f, needle] of [
  ['mediaRefs.js', 'parsePagingInt(opts.limit, 50, 500)'],
  ['auditAnalytics.js', 'parsePagingInt(q.limit, DEFAULT_LIMIT, 1, MAX_LIMIT)'],
  ['auditAnalytics.js', 'export const MAX_LIMIT = 500;'],
  ['relationGraph.js', 'export const MAX_LIMIT = 500;'],
  ['mediaRefs.js', 'withProject(req, res'],
  ['auditAnalytics.js', 'withProject(req, res'],
  ['relationGraph.js', 'withProject(req, res'],
  ['p2Original.js', 'withProject(req, res'],
]) {
  ok(`[5] K 分页/withProject 证据 ${f}: ${needle}`, read(`asset-board/server/src/routes/${f}`).includes(needle));
}
ok('[5] K 基准 security_paging.test.mjs 含 1–500 夹紧口径',
  read('asset-board/tests/security_paging.test.mjs').includes('封顶 500'));
for (const f of data.routeContracts.readOnlyNew || []) {
  const src = read(`asset-board/server/src/routes/${f}`);
  // TD-02 收敛：p2Search.js 已合并入 routes/search.js 并删除，预检报告快照中的该路径跳过（其余模块照旧断言）
  if (!src) { console.log(`  - [5] 已收敛删除的模块跳过：${f}`); continue; }
  const routes = [...src.matchAll(/^\s*r\.(get|post|put|delete|patch)\(/gm)].map((x) => x[1].toLowerCase());
  ok(`[5] 新增只读模块 ${f} 无写方法`, routes.length > 0 && routes.every((x) => x === 'get'), routes.join(','));
}
ok('[5] projectOps.js POST /clone 有写副作用且按写路径声明（C11）',
  read('asset-board/server/src/routes/projectOps.js').includes("r.post('/clone'")
  && (data.routeContracts.writeNew || []).some((x) => x.includes('projectOps.js')));
ok('[5] index.js 鉴权中间件覆盖 /api 且 /api/health 豁免',
  indexSrc.includes("app.use('/api', (req, res, next)") && indexSrc.includes("if (req.path === '/health') return next();"));
ok('[5] 全量冲突 C1–C13 均在报告正文列出',
  (data.conflicts || []).length === 13 && (data.conflicts || []).every((c) => report.includes(`| **${c}** |`)));
ok('[5] 推荐挂载顺序 P0–P5 在交接中齐备',
  ['P0', 'P1', 'P2', 'P3', 'P4', 'P5'].every((p) => handoff.includes(`### ${p} —`) || handoff.includes(`### ${p} `)));

// ── [6] 前端路由重名与 NAV_GROUPS.fixed=9 ──
const routerSrc = read('asset-board/web/src/router.js');
const navSrc = read('asset-board/web/src/navigation.js');
const fixedMatch = navSrc.match(/fixed:\s*\[([^\]]+)\]/);
const fixedItems = fixedMatch ? fixedMatch[1].split(',').map((s) => s.trim()).filter(Boolean) : [];
ok('[6] NAV_GROUPS.fixed 仍为 9 项（navigation.js:43）', fixedItems.length === 9 && data.frontend.fixedNavCount === 9,
  `actual=${fixedItems.length}`);
const existingPaths = new Set([...routerSrc.matchAll(/path:\s*'([^']+)'/g)].map((x) => x[1]));
const dup = (data.frontend.newPaths || []).filter((p) => existingPaths.has(p));
ok('[6] 拟新增 7 个前端页面路径与 router.js 既有路径零重名',
  (data.frontend.newPaths || []).length === 7 && dup.length === 0 && (data.frontend.duplicatePaths || []).length === 0,
  `dup=${dup.join(',')}`);
ok('[6] App.vue 仅动态回退 /search，未静态注册（M09 待接线）',
  read('asset-board/web/src/App.vue').includes('p2-search-fallback') && !routerSrc.includes("path: '/search'"));

// ── [7] 不臆造活服务结论与红线自查 ──
ok('[7] 报告与交接均声明未重启 5280 且 5280 不可达（不臆造活服务）',
  report.includes('未重启 5280') && report.includes('exit=7')
  && handoff.includes('未重启 5280') && handoff.includes('连接拒绝'));
ok('[7] 报告对 M05/A143 及新端点标注「源码态 / 待重启复验」',
  report.includes('已挂载（源码态；活服务待重启复验）') && handoff.includes('持锁重启后复验'));
ok('[7] 交接含 C2 禁止替换 searchRoutes 与 C5 禁止 /obs 挂载',
  handoff.includes('不要按 BQ 直接替换后端') && handoff.includes('禁止') && handoff.includes("'/api/observability'"));

console.log(`\n=== 通过 ${passed} / 失败 ${failed}（端口 ${PORT}，只读；exit ${failed ? 1 : 0}）===`);
process.exit(failed ? 1 : 0);
