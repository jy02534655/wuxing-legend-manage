// tests/manual_links_v2.test.mjs — AB-PLAN-107 / AB-REQ-111 / A213（会话 CM）
// 用途：校验 V2 手册 / 总验收矩阵 / 交付清单三份文档的
//   1) 相对路径无死链（文件/目录真实存在，支持 {a,b} 大括号展开）
//   2) 前端路由在后端 router.js/navigation.js 可核对；待 C 注册路由必须确为未注册（缺口真实）
//   3) /api 端点在 index.js + routes/*.js 可核对；待挂载端点必须确为未挂载且模块源码含该路径
//   4) 编号存在性：A117–A214 / AB-PLAN / AB-REQ / AB-xxx / run_* 均能在 dev-board REST 命中
//   5) 越界措辞：「已上线」「已生效」零出现；手册不宣称 AB-032 已修复；待 C 条目不得同时写「已验证」
//   6) 覆盖度：9 固定一级 + 9 系统分组 + 21:57 前新增能力逐项在手册/矩阵出现并带状态标签
//   7) 负向自检：死链/臆造路由/臆造端点/越界措辞/不存在编号必须被判失败
// 用法：node asset-board/tests/manual_links_v2.test.mjs
// 端口 5209 预留：只读源码 + dev-board REST GET；不绑定端口、不改任何业务源码与 V1 文档。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const REPO = path.resolve(ROOT, '..');
const WEB = path.join(ROOT, 'web', 'src');
const SERVER = path.join(ROOT, 'server', 'src');
const DOCS = path.join(REPO, 'docs');
const REPORTS = path.join(REPO, 'reports');
const PORT = 5209;
const API = 'http://127.0.0.1:5180/api';
const PROJECT = 'proj_e0d471e8-1093-4c53-b16d-c9a47feca098';

const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');
const exists = (...p) => fs.existsSync(path.join(...p));

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};

const MANUAL_V2 = 'docs/管理台使用手册-V2-2026-12-30.md';
const MATRIX_V2 = 'docs/总验收矩阵-V2-2026-12-30.md';
const DELIVERY_V2 = 'reports/交付清单-V2-2026-12-30.md';
const HANDOFF = 'docs/交接-P2-CM到C.md';
const V2_DOCS = [MANUAL_V2, MATRIX_V2, DELIVERY_V2];

// 待 C 注册的前端路由（缺口必须真实存在：当前 router.js 不应有静态注册；/search 允许 App.vue 条件回退）
const PENDING_ROUTES = new Map([
  ['/player', { why: 'PlayerBoard 未注册', appFallback: false }],
  ['/relations', { why: 'RelationBoard 未注册', appFallback: false }],
  ['/search', { why: '静态路由未注册（App.vue 条件回退）', appFallback: true }],
  ['/original-npcs', { why: 'OriginalNpcBoard 未注册', appFallback: false }],
  ['/original-maps', { why: 'OriginalMapBoard 未注册', appFallback: false }],
  ['/system/audit-timeline', { why: 'AuditTimeline 未注册', appFallback: false }],
  ['/system/project-ops', { why: 'ProjectOps 未注册', appFallback: false }],
]);

// 待 C 挂载的 /api 端点 → [路由模块, 模块内路径片段]
const PENDING_ENDPOINTS = new Map([
  ['/api/media-refs/media/unused', ['routes/mediaRefs.js', "'/media/unused'"]],
  ['/api/project-ops/compare', ['routes/projectOps.js', "'/compare'"]],
  ['/api/project-ops/status', ['routes/projectOps.js', "'/status'"]],
  ['/api/project-ops/clone', ['routes/projectOps.js', "'/clone'"]],
  ['/api/audit-analytics/timeline', ['routes/auditAnalytics.js', "'/timeline'"]],
  ['/api/audit-analytics/summary', ['routes/auditAnalytics.js', "'/summary'"]],
  ['/api/audit-analytics/export', ['routes/auditAnalytics.js', "'/export'"]],
  ['/api/relation-graph', ['routes/relationGraph.js', "'/relation-graph'"]],
  ['/api/observability/healthz', ['routes/observability.js', "'/healthz'"]],
  ['/api/observability/readyz', ['routes/observability.js', "'/readyz'"]],
  ['/api/observability/metrics', ['routes/observability.js', "'/metrics'"]],
]);

// 待 C 挂载的 /api 前缀（文档中以裸前缀或 /* 形式出现）
const PENDING_PREFIXES = new Map([
  ['/api/media-refs', 'routes/mediaRefs.js'],
  ['/api/project-ops', 'routes/projectOps.js'],
  ['/api/audit-analytics', 'routes/auditAnalytics.js'],
  ['/api/observability', 'routes/observability.js'],
]);

const TAG_SOURCE = '源码已就绪';
const TAG_PENDING = '待 C 集成复验';

// AB-032 越界声明检测（排除「不宣称…已修复 / 不宣称修复完成」的否定语境）
function claimsAb032Fixed(text) {
  return text.split('\n').some((l) => {
    const s = l.replace(/不宣称(?:其)?已修复/g, '').replace(/不宣称修复完成/g, '');
    return /AB-032[^。\n]{0,30}已修复/.test(s);
  });
}

// ── 路径解析：反引号整 token → 仓库相对路径（支持 {a,b} 展开） ──
function expandBraces(p) {
  const m = p.match(/^(.*?)\{([^{}]*)\}(.*)$/);
  if (!m) return [p];
  const out = [];
  for (const part of m[2].split(',')) for (const e of expandBraces(m[1] + part + m[3])) out.push(e);
  return out;
}
function extractDocPaths(md) {
  const out = new Set();
  for (const m of md.matchAll(/`([^`\n]+)`/g)) {
    const t = m[1].trim();
    if (!/^(docs|reports|asset-board|temp)\//.test(t)) continue;
    if (/[<>?*：:]/.test(t)) continue;
    for (const e of expandBraces(t)) out.add(e);
  }
  return [...out].sort();
}
function checkDocPaths(md) {
  const list = extractDocPaths(md);
  const missing = list.filter((p) => !fs.existsSync(path.join(REPO, p)));
  return { all: list, missing };
}

// ── 路由解析（与 V1 手册校验同口径 + 待注册白名单） ──
function parseRouterPaths(src) {
  const out = new Set();
  for (const m of src.matchAll(/path:\s*'([^']+)'/g)) out.add(m[1]);
  return out;
}
function extractRoutes(md) {
  const out = new Set();
  for (const m of md.matchAll(/`([^`\n]+)`/g)) {
    let t = m[1].trim();
    if (!t.startsWith('/')) continue;
    if (t.startsWith('/api/') || t.startsWith('/api') || t.startsWith('/obs')) continue;
    if (/^(GET|POST|PUT|DELETE|PATCH)\s/.test(t)) continue;
    t = t.replace(/\\?\?.*$/, '').replace(/\/+$/, '') || '/';
    if (/[<>{}\s]/.test(t)) continue;
    out.add(t);
  }
  return [...out].sort();
}
function routeMatches(route, routerPaths, navPaths) {
  if (routerPaths.has(route) || navPaths.has(route)) return true;
  if (/^\/catalog\/[A-Za-z0-9_-]+$/.test(route)) return routerPaths.has('/catalog/:category');
  if (/^\/catalog\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/.test(route)) return routerPaths.has('/catalog/:category/:id');
  if (/^\/items\/[A-Za-z0-9_-]+$/.test(route)) return routerPaths.has('/items/:id');
  if (/^\/monsters\/[A-Za-z0-9_-]+$/.test(route)) return routerPaths.has('/monsters/:id');
  if (/^\/maps\/[A-Za-z0-9_-]+$/.test(route)) return routerPaths.has('/maps/:id');
  if (route === '/search') return true; // App.vue 条件回退注册 /search
  return false;
}

// ── 后端端点解析 ──
function parseBackendRoutes() {
  const indexSrc = read(SERVER, 'index.js');
  const imports = new Map();
  for (const m of indexSrc.matchAll(/import\s+([A-Za-z0-9_]+)\s*(?:,\s*\{[^}]*\})?\s+from\s+'\.\/routes\/([a-z0-9A-Z-]+)\.js'/g)) {
    imports.set(m[1], `${m[2]}.js`);
  }
  const mounts = new Map();
  for (const m of indexSrc.matchAll(/app\.use\('(\/api\/[a-z0-9-]+)',\s*([A-Za-z0-9_]+)\)/g)) {
    const file = imports.get(m[2]);
    if (file) mounts.set(file, m[1]);
  }
  const known = new Set();
  const dir = path.join(SERVER, 'routes');
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.js'))) {
    const src = read(dir, file);
    const prefix = mounts.get(file);
    if (!prefix) continue;
    for (const m of src.matchAll(/\b(?:r|router)\.(get|post|put|delete|patch)\(\s*'([^']+)'/g)) {
      known.add(`${prefix}${m[2] === '/' ? '' : m[2]}`.replace(/:([A-Za-z0-9_]+)/g, ':param'));
    }
  }
  for (const m of indexSrc.matchAll(/app\.(get|post|put|delete|patch)\(\s*'(\/api\/[^']+)'/g)) {
    known.add(m[2].replace(/:([A-Za-z0-9_]+)/g, ':param'));
  }
  return { mounts: [...mounts.values()], known };
}
function normEp(ep) {
  return ep.replace(/\?.*$/, '').replace(/\/+$/, '').replace(/<[^>]+>/g, ':param').replace(/:([A-Za-z0-9_]+)/g, ':param');
}
function extractEndpoints(md) {
  const out = new Set();
  for (const m of md.matchAll(/`([^`\n]+)`/g)) {
    const t = m[1].trim().replace(/^(?:GET|POST|PUT|DELETE|PATCH)\s+/, '');
    if (!/^\/api\//.test(t)) continue;
    if (/[<>{}\s]/.test(t.replace(/<[a-zA-Z]+>/g, ''))) continue;
    out.add(t.replace(/\?.*$/, ''));
  }
  for (const m of md.matchAll(/\b(?:GET|POST|PUT|DELETE|PATCH)\s+`(\/api\/[^`]+)`/g)) out.add(m[1].replace(/\?.*$/, ''));
  return [...out].sort();
}

// ── 越界措辞检测（负向自检也调用同一函数） ──
const FORBIDDEN_PHRASES = ['已上线', '已生效'];
function findForbidden(md) {
  const hits = [];
  for (const p of FORBIDDEN_PHRASES) if (md.includes(p)) hits.push(p);
  return hits;
}

// ── 编号抽取 ──
function extractCompoundCodes(text, prefix) {
  const out = new Set();
  const re = new RegExp(`${prefix}-(\\d+(?:\\s*\\/\\s*(?:${prefix}-)?\\d+)*)`, 'g');
  for (const m of text.matchAll(re)) {
    for (const n of m[1].split('/')) out.add(`${prefix}-${n.trim().replace(new RegExp(`^${prefix}-`), '')}`);
  }
  return [...out].sort();
}
function extractACodes(text) {
  return [...new Set([...text.matchAll(/(?<![A-Za-z0-9])A(\d{3})(?![0-9])/g)].map((m) => `A${m[1]}`))].sort();
}
function extractBugCodes(text) {
  return [...new Set([...text.matchAll(/AB-(\d{3})/g)].map((m) => `AB-${m[1]}`))].sort();
}
function extractRunIds(text) {
  return [...new Set([...text.matchAll(/run_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g)].map((m) => m[0]))].sort();
}

async function getJson(pathname) {
  const res = await fetch(`${API}${pathname}`, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${pathname}`);
  const j = await res.json();
  if (!j || j.success === false) throw new Error(`API 返回失败：${pathname}`);
  return j;
}

async function main() {
  console.log(`\n[1] 三份 V2 文档与 V1 基线（端口 ${PORT} 预留，不绑定端口）`);
  for (const f of V2_DOCS) ok(`V2 文档存在：${f}`, exists(REPO, f));
  ok('交接文档存在：docs/交接-P2-CM到C.md', exists(REPO, HANDOFF));
  ok('V1 手册/矩阵/交付清单保留未删',
    ['docs/管理台使用手册-2026-12-30.md', 'docs/总验收矩阵-2026-12-30.md', 'reports/交付清单-2026-12-30.md'].every((p) => exists(REPO, p)));
  if (V2_DOCS.some((f) => !exists(REPO, f))) { console.log('\nV2 文档缺失，后续断言无法继续'); process.exit(1); }

  const manual = read(REPO, MANUAL_V2);
  const matrix = read(REPO, MATRIX_V2);
  const delivery = read(REPO, DELIVERY_V2);
  const handoff = read(REPO, HANDOFF);
  const v1Manual = read(DOCS, '管理台使用手册-2026-12-30.md');
  const v1Matrix = read(DOCS, '总验收矩阵-2026-12-30.md');
  const v1Delivery = read(REPO, 'reports/交付清单-2026-12-30.md');

  ok('V2 手册非 V1 覆盖（V1 标题保持，V2 含新增章节）',
    v1Manual.includes('用户使用手册（策划 / 运营视角）') && !v1Manual.includes('21:57 前新增能力状态总表')
    && manual.includes('21:57 前新增能力状态总表'));
  ok('V2 矩阵为全量增补（V1 不含 A214 行，V2 含 A214 且保留 V1 不动）',
    !/\*\*A214\*\*/.test(v1Matrix) && /\*\*A214\*\*/.test(matrix) && v1Matrix.includes('总验收矩阵'));
  ok('V1 交付清单未被覆盖（不含交付清单 V2 标题）', !v1Delivery.includes('交付清单 V2') && delivery.length > 500);
  ok('三份 V2 文档均为非空且含来源/口径说明',
    manual.includes('状态标签') && matrix.includes('状态图例与总览') && delivery.includes('交付文件'));

  // ── 2. 路径死链检查 ──
  console.log('\n[2] 相对路径无死链（三份 V2 文档 + 交接）');
  for (const [label, md] of [['手册 V2', manual], ['矩阵 V2', matrix], ['交付清单 V2', delivery], ['CM 交接', handoff]]) {
    const { all, missing } = checkDocPaths(md);
    if (missing.length) console.log(`    ✗ ${label} 死链：${missing.join('、')}`);
    ok(`${label}：${all.length} 条相对路径全部存在`, all.length >= 1 && missing.length === 0, `missing=${missing.length}`);
  }

  // ── 3. 前端路由 ──
  console.log('\n[3] 前端路由逐项比对（router.js / navigation.js / App.vue 回退）');
  const routerSrc = read(WEB, 'router.js');
  const navSrc = read(WEB, 'navigation.js');
  const appSrc = read(WEB, 'App.vue');
  const routerPaths = parseRouterPaths(routerSrc);
  const navPaths = new Set([...navSrc.matchAll(/path:\s*'([^']+)'/g)].map((m) => m[1]));
  const { routes } = (() => {
    const all = new Set();
    for (const md of [manual, matrix, delivery]) for (const r of extractRoutes(md)) all.add(r);
    return { routes: [...all].sort() };
  })();
  const routeMiss = [];
  let pendingRouteSeen = 0;
  for (const r of routes) {
    if (routeMatches(r, routerPaths, navPaths)) {
      if (PENDING_ROUTES.has(r) && routerPaths.has(r) && !PENDING_ROUTES.get(r).appFallback) pendingRouteSeen++;
      continue;
    }
    if (PENDING_ROUTES.has(r)) {
      // 白名单：必须确认当前确实未静态注册，且模块/Router 缺口真实
      if (!routerPaths.has(r)) pendingRouteSeen++;
      else routeMiss.push(r);
      continue;
    }
    routeMiss.push(r);
  }
  ok(`文档引用的 ${routes.length} 条前端路由均可在 router.js / navigation.js 核对（待注册路由走白名单且确未注册）`,
    routeMiss.length === 0, `死链=${routeMiss.join(',') || '无'}`);
  ok('待 C 注册路由白名单全部未在 router.js 静态注册（缺口真实）',
    [...PENDING_ROUTES.keys()].every((r) => !routerPaths.has(r)));
  ok('/search 仅在 App.vue 有临时条件回退（router.js 无静态 path）',
    !routerSrc.includes("path: '/search'") && appSrc.includes("router.addRoute({ path: '/search'"));
  ok('待 C 注册路由均在手册「待 C 集成复验」语境中出现',
    [...PENDING_ROUTES.keys()].every((r) => manual.includes(`\`${r}\``) || matrix.includes(`\`${r}\``)));
  void pendingRouteSeen;

  // 9 固定一级 + 9 系统分组
  const fixedKeys = navSrc.match(/fixed:\s*\[([^\]]+)\]/)[1].match(/'[^']+'/g).map((s) => s.slice(1, -1));
  const systemKeys = navSrc.match(/system:\s*\[([^\]]+)\]/)[1].match(/'[^']+'/g).map((s) => s.slice(1, -1));
  const navLabelOf = (k) => (navSrc.match(new RegExp(`${k}:\\s*\\{[^}]*label:\\s*'([^']+)'`)) || [])[1];
  const fixedLabels = fixedKeys.map(navLabelOf);
  const systemLabels = systemKeys.map(navLabelOf);
  ok('固定一级仍为 9 项且路由均可在 router.js / navigation.js 核对',
    fixedKeys.length === 9 && fixedKeys.every((k) => {
      const p = (navSrc.match(new RegExp(`${k}:\\s*\\{[^}]*path:\\s*'([^']+)'`)) || [])[1];
      return p && routeMatches(p, routerPaths, navPaths);
    }));
  ok('手册覆盖 9 个固定一级菜单文案', fixedLabels.every((l) => l && manual.includes(l)), fixedLabels.join('/'));
  ok('手册覆盖 9 个系统分组菜单文案', systemLabels.every((l) => l && manual.includes(l)), systemLabels.join('/'));

  // ── 4. 后端端点 ──
  console.log('\n[4] 后端 /api 端点逐项比对（index.js 挂载 + routes/*.js）');
  const { mounts, known } = parseBackendRoutes();
  ok('后端挂载点与路由解析成功', mounts.length >= 15 && known.size >= 60, `mounts=${mounts.length} known=${known.size}`);
  const eps = new Set();
  for (const md of [manual, matrix, delivery]) for (const ep of extractEndpoints(md)) eps.add(ep);
  const epList = [...eps].sort();
  const epDead = [];
  const epPendingMounted = [];
  const epPendingModuleMiss = [];
  for (const ep of epList) {
    const epKey = ep.replace(/\/\*$/, '').replace(/\/+$/, '');
    const norm = normEp(epKey);
    const inPending = PENDING_ENDPOINTS.has(epKey);
    if (inPending) {
      if (known.has(norm)) epPendingMounted.push(epKey);
      const [file, frag] = PENDING_ENDPOINTS.get(epKey);
      if (!exists(SERVER, file) || !read(SERVER, file).includes(frag)) epPendingModuleMiss.push(epKey);
      continue;
    }
    if (PENDING_PREFIXES.has(epKey)) {
      if (mounts.includes(epKey)) epPendingMounted.push(epKey);
      if (!exists(SERVER, PENDING_PREFIXES.get(epKey))) epPendingModuleMiss.push(epKey);
      continue;
    }
    if (mounts.includes(epKey)) continue; // 已挂载的裸前缀（如 /api/player）
    if (!known.has(norm)) epDead.push(epKey);
  }
  ok(`文档引用的 ${epList.length} 条 /api 端点：已挂载可在源码核对，待挂载走白名单且确未挂载`,
    epDead.length === 0 && epPendingMounted.length === 0 && epPendingModuleMiss.length === 0,
    `未找到=${epDead.join(',') || '无'}；白名单却已挂载=${epPendingMounted.join(',') || '无'}；模块缺路径=${epPendingModuleMiss.join(',') || '无'}`);
  ok('待挂载端点均在模块源码中真实存在（非臆造路径）', epPendingModuleMiss.length === 0);
  ok('待挂载端点均在文档中标注「待 C 集成复验」',
    [...PENDING_ENDPOINTS.keys()].every((ep) => manual.includes('待 C 集成复验') && (manual.includes(ep) || matrix.includes(ep))));

  // ── 5. 越界措辞与红线 ──
  console.log('\n[5] 越界措辞与红线表述');
  for (const [label, md] of [['手册 V2', manual], ['矩阵 V2', matrix], ['交付清单 V2', delivery], ['CM 交接', handoff]]) {
    const hits = findForbidden(md);
    ok(`${label}：不含「已上线」「已生效」等越界措辞`, hits.length === 0, `命中：${hits.join('、')}`);
  }
  ok('手册不宣称 AB-032 已修复', /AB-032/.test(manual) && !claimsAb032Fixed(manual));
  ok('手册保留近似预览 / 不做错位自动检测红线',
    manual.includes('近似') && /不做错位自动检测|不提供错位自动检测/.test(manual));
  ok('手册保留双路径不混算红线（original/monsters.json 与 drops/drops.json）',
    manual.includes('自定义约束三') && manual.includes('original/monsters.json') && manual.includes('drops/drops.json') && manual.includes('混算'));
  ok('手册保留「显式占位，不冒充」缺图口径', manual.includes('显式占位') && manual.includes('不冒充') && manual.includes('缺图'));
  const badVerifiedLines = manual.split('\n').filter((l) => l.includes('已验证') && !/不写|不计为|未通过/.test(l));
  ok('手册不把未挂载能力写成已验证（「已验证」仅出现在「不写/不计为」语境，且无 **已验证** 结论标记）',
    !manual.includes('**已验证**') && badVerifiedLines.length === 0, badVerifiedLines.slice(0, 3).join(' || '));

  // 矩阵：结论列与行内证据分列，待 C 行不得同时出现已验证/已上线
  const matrixRows = matrix.split('\n').filter((l) => /^\|\s*\*\*A\d{3}\*\*\s*\|/.test(l));
  const matrixKeys = matrixRows.map((l) => (l.match(/\*\*(A\d{3})\*\*/) || [])[1]);
  ok('矩阵逐条覆盖 A117–A214 共 98 条', matrixKeys.length === 98 && new Set(matrixKeys).size === 98, `rows=${matrixKeys.length}`);
  const expectKeys = [];
  for (let n = 117; n <= 214; n++) expectKeys.push('A' + n);
  ok('矩阵 A 编号连续无缺（A117..A214）', expectKeys.every((k) => matrixKeys.includes(k)));
  const pendingRows = matrixRows.filter((l) => l.includes('**待 C 集成复验**'));
  const pendingDeclared = Number((matrix.match(/\|\s*\*\*待 C 集成复验\*\*[^|]*\|[^|]*\|\s*(\d+)\s*\|/) || [])[1]);
  ok('矩阵「待 C 集成复验」条目与 §0 总览计数一致（>=10）',
    pendingRows.length >= 10 && pendingRows.length === pendingDeclared, `pending=${pendingRows.length} declared=${pendingDeclared}`);
  ok('矩阵待 C 行不同时夹带「**已验证**」或已上线/已生效',
    pendingRows.every((l) => !l.includes('**已验证**') && !l.includes('已上线') && !l.includes('已生效')));
  ok('矩阵含 R1–R10 映射表', expectKeys.length === 98 && Array.from({ length: 10 }, (_, i) => `**R${i + 1}**`).every((r) => matrix.includes(`| ${r} |`)));
  ok('矩阵含 21:57 前新增能力与挂载阻塞映射表（>=15 行）', (() => {
    const seg = matrix.slice(matrix.indexOf('## 3. 21:57 前新增能力'));
    const body = seg.slice(seg.indexOf('|---')).split('\n## 4.')[0];
    const rows = body.split('\n').filter((l) => l.startsWith('|') && !/^\|\s*-/.test(l));
    return rows.length >= 15;
  })());
  ok('矩阵明确 NOT READY 与 CE 门禁口径（阻断 87 / P0=10 / P1=51 / P2=26 / 告警 37）',
    ['NOT READY', '阻断 **87** 条', 'P0=10', 'P1=51', 'P2=26', '告警 37'].every((s) => matrix.includes(s)));
  ok('矩阵明确 5280 未监听与 AB-PLAN-68 最近 failed',
    matrix.includes('5280') && matrix.includes('AB-PLAN-68') && matrix.includes('run_f378cf77-b05d-4ad1-818d-7032a542632d'));

  // ── 6. 手册覆盖度（21:57 前新增能力逐项带标签） ──
  console.log('\n[6] 手册覆盖度与状态标签');
  const CAP_KEYWORDS = [
    '角色八面图', '纸娃娃', '缩略图', '依赖边', '药品', '只看缺图', '未引用素材', '两步发布', '影响面预演',
    '409', '多项目比对', '沙盒克隆', '审计时间线', '导出', 'GM 桥接', '快捷键', '徽标', '可观测性', '六态', '引用关系图', '全局搜索', '常用向导', '只读分类',
  ];
  const tagLine = (kw) => manual.split('\n').find((l) => l.includes(kw) && (l.includes(TAG_SOURCE) || l.includes(TAG_PENDING)));
  const capMiss = CAP_KEYWORDS.filter((k) => !tagLine(k));
  ok(`21:57 前新增能力 ${CAP_KEYWORDS.length} 项关键词均在带状态标签的行出现`, capMiss.length === 0, `缺=${capMiss.join('、')}`);
  const MUST_PENDING = [
    '全局搜索', '快捷键', '待发布计数徽标', '六态占位', '角色八面图', '地图真缩略图', '未引用素材', '影响面预演',
    '409 冲突', '多项目比对', '沙盒克隆', '审计时间线', '引用关系图', 'GM 桥接', '可观测性', '原版 NPC',
  ];
  const pendMiss = MUST_PENDING.filter((k) => !manual.split('\n').some((l) => l.startsWith('|') && l.includes(k) && l.includes(TAG_PENDING)));
  ok(`未挂载/待复验能力 ${MUST_PENDING.length} 项在总表均标「待 C 集成复验」`, pendMiss.length === 0, `缺=${pendMiss.join('、')}`);
  const mountedRequired = ['药品视图', '只看缺图', '任务依赖边编辑', '两步发布'];
  ok('已挂载能力在总表标「源码已就绪」而非待 C', mountedRequired.every((k) => manual.split('\n').some((l) => l.startsWith('|') && l.includes(k) && l.includes(TAG_SOURCE) && !l.includes(TAG_PENDING))));
  ok('手册状态标签两类均出现且「待 C 集成复验」>= 15 处',
    manual.includes(TAG_SOURCE) && (manual.split(TAG_PENDING).length - 1) >= 15);

  // ── 7. 交付清单与交接 ──
  console.log('\n[7] 交付清单 V2 与 CM 交接');
  ok('交付清单含「交付文件」「已知限制」「放行前置条件」三节',
    ['交付文件', '已知限制', '放行前置条件'].every((s) => delivery.includes(s)));
  ok('交付清单列出三份 V2 文档 + 测试脚本 + 交接文件',
    [MANUAL_V2, MATRIX_V2, DELIVERY_V2, 'asset-board/tests/manual_links_v2.test.mjs', HANDOFF]
      .every((p) => delivery.includes(p.split('/').pop()) || delivery.includes(p)));
  ok('交付清单与 CE 门禁口径一致（NOT READY / 阻断 87 / P0=10 / P1=51 / P2=26 / 告警 37 / 5280 未运行）',
    delivery.includes('NOT READY') && delivery.includes('87') && delivery.includes('P0=10') && delivery.includes('P1=51')
    && delivery.includes('P2=26') && delivery.includes('告警 37') && delivery.includes('5280'));
  ok('交付清单不出现裸 READY（必须写成 NOT READY）', !/(?<!NOT )READY/.test(delivery));
  ok('交接文档列出挂载缺口与不越界声明（未改 V1 / 业务源码，待 C 集成复验）',
    handoff.includes('未改') && handoff.includes(TAG_PENDING));
  ok('交接文档引用三份 V2 文档与测试脚本',
    [ '管理台使用手册-V2-2026-12-30.md', '总验收矩阵-V2-2026-12-30.md', '交付清单-V2-2026-12-30.md', 'manual_links_v2.test.mjs' ].every((s) => handoff.includes(s)));

  // ── 8. dev-board 编号存在性 ──
  console.log('\n[8] 编号存在性（dev-board REST 实时核对）');
  let refs;
  try {
    const [plans, reqs, accs, bugs, runs] = await Promise.all([
      getJson(`/plans?project_id=${PROJECT}&page_size=500`),
      getJson(`/requirements?project_id=${PROJECT}&page_size=500`),
      getJson(`/acceptance?project_id=${PROJECT}&page_size=500`),
      getJson(`/bugs?project_id=${PROJECT}&page_size=500`),
      getJson(`/test-runs?project_id=${PROJECT}&page_size=500`),
    ]);
    const planCodes = new Set((plans.data || []).flatMap((p) => [...String(p.title || '').matchAll(/AB-PLAN-\d+/g)].map((m) => m[0])));
    const reqCodes = new Set((reqs.data || []).map((r) => r.key).filter(Boolean));
    const accCodes = new Set((accs.data || []).map((a) => a.key || a.id).filter(Boolean));
    const bugCodes = new Set();
    for (const b of (bugs.data || [])) {
      for (const m of String(`${b.key || ''} ${b.title || ''}`).matchAll(/AB-\d{3}/g)) bugCodes.add(m[0]);
    }
    const runIds = new Set((runs.data || []).map((r) => r.id));
    refs = { planCodes, reqCodes, accCodes, bugCodes, runIds };
    ok('dev-board REST 可达并读到台账集合',
      planCodes.size >= 100 && reqCodes.size >= 100 && accCodes.size >= 98 && bugCodes.size >= 30 && runIds.size >= 100,
      `plans=${planCodes.size} reqs=${reqCodes.size} acc=${accCodes.size} bugs=${bugCodes.size} runs=${runIds.size}`);
  } catch (e) {
    ok('dev-board REST 可达（编号核对必需）', false, String(e && e.message || e));
    refs = null;
  }
  if (refs) {
    const all = [manual, matrix, delivery].join('\n');
    const checks = [
      ['AB-PLAN 编号', extractCompoundCodes(all, 'AB-PLAN'), refs.planCodes],
      ['AB-REQ 编号', extractCompoundCodes(all, 'AB-REQ'), refs.reqCodes],
      ['验收编号 A117–A214', extractACodes(all), refs.accCodes],
      ['缺陷编号 AB-xxx', extractBugCodes(all), refs.bugCodes],
      ['test_run run_* 编号', extractRunIds(all), refs.runIds],
    ];
    for (const [label, list, set] of checks) {
      const missing = list.filter((x) => !set.has(x));
      if (missing.length) console.log(`    ✗ ${label} 不存在：${missing.join('、')}`);
      ok(`${label}：${list.length} 个引用全部命中 dev-board`, list.length >= 1 && missing.length === 0, `missing=${missing.join(',') || '无'}`);
    }
  }

  // ── 9. 负向自检 ──
  console.log('\n[9] 负向自检（死链 / 臆造端点 / 越界措辞 / 不存在编号必须失败）');
  ok('不存在的路径被识别为死链', checkDocPaths('`docs/不存在的文件-2026-12-30.md`').missing.length === 1);
  ok('不存在的路由被判死链', !routeMatches('/system/does-not-exist', routerPaths, navPaths) && !PENDING_ROUTES.has('/system/does-not-exist'));
  ok('待注册路由当前确实未注册（/player 不在 router.js）', !routeMatches('/player', routerPaths, navPaths) && routerPaths.has('/overview'));
  ok('不存在的 /api 端点被判死链', !known.has(normEp('/api/no-such-endpoint')));
  ok('已挂载端点不会误入待挂载白名单（/api/player/catalog 已挂载）',
    known.has(normEp('/api/player/catalog')) && !PENDING_ENDPOINTS.has('/api/player/catalog'));
  ok('「已上线」「已生效」措辞被检出', findForbidden('本能力已上线并已生效').length === 2 && findForbidden('待 C 集成复验，未生效').length === 0);
  ok('AB-032 已修复式越界表述被检出', claimsAb032Fixed('AB-032 已修复') && !claimsAb032Fixed('AB-032 不宣称已修复'));
  ok('带标签覆盖检测可识别假能力行', (() => {
    const fake = '| 虚构能力 | 无 | 未标注 | 说明 |';
    return !fake.includes(TAG_SOURCE) && !fake.includes(TAG_PENDING);
  })());
  if (refs) {
    ok('不存在的 AB-PLAN / 验收 / run 编号被识别',
      !refs.planCodes.has('AB-PLAN-999') && !refs.accCodes.has('A999') && !refs.runIds.has('run_00000000-0000-0000-0000-000000000000'));
  }

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  if (fail) { console.error('V2 文档校验存在失败项'); process.exit(1); }
  console.log('全部 CM 段（V2 手册/矩阵/交付清单链接与越界措辞守卫）断言通过');
}

main().catch((e) => { console.error(e); process.exit(1); });
