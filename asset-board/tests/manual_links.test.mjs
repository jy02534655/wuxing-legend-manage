// tests/manual_links.test.mjs — AB-PLAN-55 / A161（会话 AK）：用户手册路由/端点/菜单文案链接自检
// 用法：node asset-board/tests/manual_links.test.mjs
// 端口 5263：纯源码解析断言，不绑定端口、不访问真实游戏仓、不改动业务源码。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const REPO = path.resolve(ROOT, '..');
const WEB = path.join(ROOT, 'web', 'src');
const SERVER = path.join(ROOT, 'server', 'src');
const DOCS = path.join(REPO, 'docs');
const PORT = 5263;

const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');
const exists = (...p) => fs.existsSync(path.join(...p));

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};

// ── 解析：手册中所有反引号包裹的 /... 路由与 /api/... 端点 ──
function parseManualRefs(md) {
  const ticks = [...md.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
  const routes = new Set();
  const apis = new Set();
  for (const raw of ticks) {
    const t = raw.trim();
    if (!t.startsWith('/')) continue;
    if (t.startsWith('/api/') || t === '/api') { apis.add(t.replace(/\?.*$/, '')); continue; }
    // 跳过带方法前缀的片段（如 `PUT /api/...`）
    if (/^(GET|POST|PUT|DELETE|PATCH)\s/.test(t)) continue;
    routes.add(t.replace(/\?.*$/, '').replace(/\/+$/, '') || '/');
  }
  // API 也可能与方法写在同一对反引号中：`GET /api/gm/schema`
  for (const m of md.matchAll(/\b(?:GET|POST|PUT|DELETE|PATCH)\s+(`[^`]+`|\/api\/[A-Za-z0-9_:/.-]+)/g)) {
    const s = m[1].replace(/^`|`$/g, '').replace(/\?.*$/, '');
    if (s.startsWith('/api/')) apis.add(s);
  }
  return { routes: [...routes].sort(), apis: [...apis].sort() };
}

// ── 解析：router.js 中注册的静态路径与重定向 ──
function parseRouterPaths(src) {
  const out = new Set();
  for (const m of src.matchAll(/path:\s*'([^']+)'/g)) out.add(m[1]);
  return out;
}

// ── 解析：server/src/index.js 的 app.use('/api/xxx', xxxRoutes) 挂载 + routes/*.js 的 r.get/post/put/delete ──
function parseBackendRoutes() {
  const indexSrc = read(SERVER, 'index.js');
  const imports = new Map();
  for (const m of indexSrc.matchAll(/import\s+([A-Za-z0-9_]+)\s+from\s+'\.\/routes\/([a-z0-9-]+)\.js'/g)) {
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
    for (const m of src.matchAll(/\br\.(get|post|put|delete|patch)\(\s*'([^']+)'/g)) {
      known.add(`${prefix}${m[2] === '/' ? '' : m[2]}`);
    }
  }
  return { mounts: [...mounts.values()], known };
}

// 把端点参数段归一为 :param，便于与手册中的 :id / :key / :name 占位比对
function normEndpoint(s) {
  return s.replace(/\?.*$/, '').replace(/\/+$/, '').split('/').map((seg) => {
    if (seg.startsWith(':')) return ':param';
    if (seg === '<id>' || seg === '<key>' || seg === '<name>') return ':param';
    return seg;
  }).join('/');
}

function endpointMatches(ep, knownSet) {
  const norm = normEndpoint(ep);
  if (knownSet.has(norm)) return true;
  // 精确匹配或通过 :param 归一化匹配
  for (const k of knownSet) if (normEndpoint(k) === norm) return true;
  return false;
}

// 路由匹配：静态路由 + 动态模式（/catalog/:category、/catalog/:category/:id）
function routeMatches(route, routerPaths, navPaths) {
  if (routerPaths.has(route) || navPaths.has(route)) return true;
  if (/^\/catalog\/[A-Za-z0-9_-]+$/.test(route)) return routerPaths.has('/catalog/:category');
  if (/^\/catalog\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/.test(route)) return routerPaths.has('/catalog/:category/:id');
  if (/^\/search$/.test(route)) return true; // App.vue 条件回退注册 /search
  return false;
}

async function main() {
  const manualPath = path.join(DOCS, '管理台使用手册-2026-12-30.md');
  const handoffPath = path.join(DOCS, '交接-P2-AK到C.md');
  console.log(`\n[1] 手册文件与解析（${PORT}，不绑定端口）`);
  ok('手册存在', exists(manualPath));
  ok('交接文件存在', exists(handoffPath));
  const md = read(manualPath);
  const { routes, apis } = parseManualRefs(md);
  ok('手册解析出前端路由与 /api 端点', routes.length >= 20 && apis.length >= 15, `routes=${routes.length} apis=${apis.length}`);

  // ── 2. 前端路由逐项比对 ──
  console.log('\n[2] 前端路由逐项比对（router.js / navigation.js）');
  const routerSrc = read(WEB, 'router.js');
  const navSrc = read(WEB, 'navigation.js');
  const navEntries = [...navSrc.matchAll(/^\s*([a-z]+):\s*\{[^}]*path:\s*'([^']+)'[^}]*label:\s*'([^']+)'/gm)]
    .reduce((m, x) => (m.set(x[1], { path: x[2], label: x[3] }), m), new Map());
  const routerPaths = parseRouterPaths(routerSrc);
  const navPaths = new Set([...navSrc.matchAll(/path:\s*'([^']+)'/g)].map((m) => m[1]));
  let routeOk = 0;
  for (const r of routes) {
    const hit = routeMatches(r, routerPaths, navPaths);
    if (hit) routeOk++;
    else console.log(`    ✗ 死链路由：${r}`);
  }
  ok(`手册全部 ${routes.length} 条前端路由均可在 router.js / navigation.js 核对`, routeOk === routes.length, `${routeOk}/${routes.length}`);
  ok('9 固定一级路由全部在 ALL_NAV_ITEMS.fixed 与 router.js',
    (() => {
      const fixed = navSrc.match(/fixed:\s*\[([^\]]+)\]/)[1].match(/'[^']+'/g).map((s) => s.slice(1, -1));
      return fixed.length === 9 && fixed.every((k) => navEntries.has(k)
        && (routerPaths.has(navEntries.get(k).path) || routeMatches(navEntries.get(k).path, routerPaths, navPaths)));
    })());
  ok('旧地址 /original-items、/original-monsters、/shops 在 router.js 有 redirect',
    ['/original-items', '/original-monsters', '/shops'].every((p) => routerSrc.includes(`path: '${p}', redirect`)));
  ok('系统分组 9 项路由均为 /system/* 且已在 router.js 注册',
    ['publish', 'import', 'saves', 'gm', 'validate', 'prob', 'configs', 'categories', 'logs']
      .every((k) => routerPaths.has(`/system/${k}`) && navSrc.includes(`path: '/system/${k}'`)));

  // ── 3. 后端 /api 端点逐项比对 ──
  console.log('\n[3] 后端 /api 端点逐项比对（index.js + routes/*.js）');
  const { mounts, known } = parseBackendRoutes();
  ok('后端挂载点解析成功', mounts.length >= 15 && known.size >= 60, `mounts=${mounts.length} routes=${known.size}`);
  let apiOk = 0;
  for (const ep of apis) {
    const hit = endpointMatches(ep, known);
    if (hit) apiOk++;
    else console.log(`    ✗ 死链端点：${ep}`);
  }
  ok(`手册全部 ${apis.length} 条 /api 端点均可在后端路由源码核对`, apiOk === apis.length, `${apiOk}/${apis.length}`);

  // ── 4. 菜单文案 / 按钮名与源码一致 ──
  console.log('\n[4] 菜单文案、按钮名与源码一致');
  const navLabels = [...navEntries.values()].map((x) => x.label);
  const navFixedKeys = navSrc.match(/fixed:\s*\[([^\]]+)\]/)[1].match(/'[^']+'/g).map((s) => s.slice(1, -1));
  const navSystemKeys = navSrc.match(/system:\s*\[([^\]]+)\]/)[1].match(/'[^']+'/g).map((s) => s.slice(1, -1));
  const requiredLabels = [...navFixedKeys, ...navSystemKeys].map((k) => navEntries.get(k)?.label);
  ok('9 固定一级 + 9 系统分组菜单文案全部在手册中出现',
    requiredLabels.length === 18 && requiredLabels.every((l) => l && md.includes(l) && navLabels.includes(l)));
  ok('「系统」「更多分类」分组文案与 navigation.js 一致',
    navSrc.includes("system: '系统'") && navSrc.includes("more: '更多分类'") && md.includes('更多分类'));

  // 按钮名：手册中引用的真实按钮文本必须在对应源码出现（不臆造按钮）
  const buttonChecks = [
    ['新建道具', 'views/ItemList.vue'], ['查询', 'views/ItemList.vue'], ['只看缺图', 'views/ItemList.vue'],
    ['刷新', 'views/QuestBoard.vue'], ['新增任务', 'views/QuestBoard.vue'], ['连线图', 'views/QuestBoard.vue'],
    ['卡片', 'views/QuestBoard.vue'], ['保存三段台词', 'components/panels/QuestDetailPanel.vue'],
    ['创建草稿', 'views/QuestBoard.vue'], ['查看任务', 'views/QuestBoard.vue'], ['去发布回写', 'views/QuestBoard.vue'],
    ['重新复算', 'views/Media.vue'], ['复制清单', 'views/Media.vue'], ['导出 CSV', 'views/Media.vue'],
    ['刷新 diff', 'views/Publish.vue'], ['一键回滚', 'views/Publish.vue'], ['重跑回归', 'views/Publish.vue'],
    ['回滚', 'views/Publish.vue'], ['保存（草稿）', 'views/Configs.vue'], ['清空筛选', 'views/Configs.vue'],
    ['只读预览', 'views/Configs.vue'], ['导入存档', 'views/Saves.vue'], ['备份', 'views/Saves.vue'],
    ['恢复存档（二次确认）', 'views/Saves.vue'], ['常用向导', 'views/CatalogDetail.vue'],
    ['全局搜索（≥2 字，回车）', 'App.vue'], ['关闭', 'components/DetailDialog.vue'],
  ];
  let btnOk = 0;
  for (const [label, file] of buttonChecks) {
    const src = read(WEB, file);
    const inManual = md.includes(label);
    const inSrc = src.includes(label);
    if (inManual && inSrc) btnOk++;
    else console.log(`    ✗ 按钮不一致：${label} @ ${file}（手册=${inManual} 源码=${inSrc}）`);
  }
  ok(`手册引用的 ${buttonChecks.length} 个按钮名均在源码中存在`, btnOk === buttonChecks.length, `${btnOk}/${buttonChecks.length}`);

  // 快捷键与单一来源一致
  const shortcutsSrc = read(WEB, 'lib', 'shortcuts.js');
  ok('快捷键说明与 lib/shortcuts.js 一致（键位单一来源）',
    ['Ctrl/⌘ + K', 'F1', 'Esc', 'Alt + ←', 'Alt + →', 'v'].every((s) => md.includes(s))
    && shortcutsSrc.includes('open_search') && shortcutsSrc.includes('toggle_view'));

  // ── 5. 权威源归属文档与不臆造能力 ──
  console.log('\n[5] 权威源归属文档、约束与负向断言');
  const ownerMd = read(DOCS, '文件权威源归属.md');
  ok('手册引用 docs/文件权威源归属.md 且 §0/§2 存在',
    md.includes('docs/文件权威源归属.md') && ownerMd.includes('## 0. 使用规则') && ownerMd.includes('## 2. 权威源归属登记'));
  ok('手册写明「显式占位，不冒充」与「缺图」语义',
    md.includes('显式占位') && md.includes('不冒充') && md.includes('缺图'));
  ok('手册写明自定义约束三与两条掉落路径不混算',
    md.includes('自定义约束三') && md.includes('original/monsters.json') && md.includes('drops/drops.json') && md.includes('混算'));
  ok('手册写明纸娃娃/八面图为近似预览且不做错位自动检测',
    md.includes('近似') && md.includes('错位自动检测') && /不做错位自动检测|不提供错位自动检测/.test(md));
  ok('手册未承诺 AB-032 已修复', /AB-032/.test(md) && !/AB-032[^。\n]*已修复/.test(md));
  ok('手册去「原版」概念（不作为菜单入口承诺）',
    md.includes('不再出现「原版装备」「原版怪物」入口') && !md.includes('| 原版装备 |'));
  ok('只读分类按 read_only 字段动态判定、列出真实原因',
    md.includes('read_only') && md.includes('read_only_reason') && md.includes('equip_set') && md.includes('monster'));

  // 交接复核项
  const handoff = read(handoffPath);
  ok('交接列出依赖 C 集成后复核项（33 分类、待发布徽标、快捷键挂载）',
    ['33 分类', 'PendingBadge', 'ShortcutOverlay', 'AB-PLAN-19'].every((s) => handoff.includes(s)));

  // 负向自检：死链与臆造端点/按钮必须被判失败
  console.log('\n[6] 负向自检（死链 / 臆造端点必须失败）');
  ok('不存在的路由被判死链',
    !routeMatches('/system/does-not-exist', routerPaths, navPaths) && !routeMatches('/no-such-page', routerPaths, navPaths));
  ok('不存在的 /api 端点被判死链', !endpointMatches('/api/no-such-endpoint', known));
  ok('臆造按钮名不在源码中', !read(WEB, 'views', 'Publish.vue').includes('一键自动修复错位'));

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  if (fail) { console.error('手册链接自检存在死链或臆造引用'); process.exit(1); }
  console.log('全部 AK 段（用户手册链接自检）断言通过');
}

main().catch((e) => { console.error(e); process.exit(1); });
