// tests/p2_search_publish.test.mjs — P2 会话 F（AB-PLAN-24）：全局搜索 + 弹窗「保存并发布」
// 端口：5294。后端自起 mini express（只挂载 routes/search.js + 现有 withProject，隔离临时项目库）；
// TD-02 收敛后 p2Search.js 已合并入 routes/search.js，本测试改挂唯一实现（字段契约断言不变）。
// 前端使用纯源码接线断言（不占浏览器端口）。
// 用法：node tests/p2_search_publish.test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const WEB = path.join(ROOT, 'web', 'src');
const PORT = Number(process.env.P2_SEARCH_PORT || 5294);
const BASE = `http://127.0.0.1:${PORT}`;
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const PROJECT_ID = 'proj_p2_search_test';
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-p2-search-'));
const PROJECT_PATH = path.join(DATA_DIR, 'proj');

// 隔离：临时项目复制 resources/data，assets 用目录联接；必须在 import db.js 之前设置 DATA_DIR。
process.env.ASSETBOARD_DATA_DIR = DATA_DIR;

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

const readWeb = (...p) => fs.readFileSync(path.join(WEB, ...p), 'utf8');
const existsWeb = (...p) => fs.existsSync(path.join(WEB, ...p));

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const includesAll = (src, arr) => arr.every((x) => src.includes(x));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  console.log('\n[0] 临时项目与 33 分类导入');
  fs.mkdirSync(PROJECT_PATH, { recursive: true });
  copyTree(path.join(SOURCE_PROJECT, 'resources', 'data'), path.join(PROJECT_PATH, 'resources', 'data'));
  try { fs.symlinkSync(path.join(SOURCE_PROJECT, 'assets'), path.join(PROJECT_PATH, 'assets'), process.platform === 'win32' ? 'junction' : 'dir'); } catch { /* noop */ }

  const dbMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/db.js')).href);
  const impMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/importers/index.js')).href);
  const searchMod = await import(pathToFileURL(path.join(ROOT, 'server/src/routes/search.js')).href);

  dbMod.registry.prepare('INSERT OR REPLACE INTO project (id,name,path,created_at) VALUES (?,?,?,?)')
    .run(PROJECT_ID, 'p2-search-test', PROJECT_PATH, new Date().toISOString());
  const project = { id: PROJECT_ID, name: 'p2-search-test', path: PROJECT_PATH };
  const db = dbMod.getDb(project);
  const stats = impMod.importSources(project, db, {});
  ok('临时项目导入无致命错误', Array.isArray(stats.errors) && stats.errors.length === 0, JSON.stringify(stats.errors).slice(0, 300));
  const counts = Object.fromEntries(db.prepare('SELECT category, COUNT(*) c FROM asset WHERE project_id = ? GROUP BY category')
    .all(PROJECT_ID).map((r) => [r.category, r.c]));
  ok('导入含 R 层道具 / 地图 / NPC', (counts.original_item || 0) >= 1500 && (counts.original_map || 0) >= 280 && (counts.original_npc || 0) >= 160,
    JSON.stringify({ original_item: counts.original_item, original_map: counts.original_map, original_npc: counts.original_npc }));

  // mini express：只挂 search.js（TD-02 收敛后的唯一实现）+ 现有 withProject（不依赖 C 的其他路由）
  const require = createRequire(path.join(ROOT, 'server', 'package.json'));
  const express = require('express');
  const app = express();
  app.use(express.json({ limit: '50mb' }));
  app.use('/api/search', searchMod.default);
  const srv = app.listen(PORT, '127.0.0.1');
  await new Promise((resolve, reject) => { srv.once('listening', resolve); srv.once('error', reject); });

  const j = async (method, p, body) => {
    const r = await fetch(BASE + p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    let data = null;
    try { data = await r.json(); } catch { data = { success: false, raw: await r.text().catch(() => '') }; }
    return { status: r.status, ...data };
  };
  const search = (params = {}) => {
    const u = new URLSearchParams({ project: PROJECT_ID, ...params });
    return j('GET', '/api/search?' + u.toString());
  };

  try {
    console.log('\n[F1] /api/search 契约、跨领域与过滤');
    const shortQ = await search({ q: '木' });
    ok('q<2 拒绝（400 + field=q）', shortQ.status === 400 && shortQ.success === false && shortQ.errors && shortQ.errors[0].field === 'q', JSON.stringify(shortQ).slice(0, 200));

    const wood = await search({ q: '木剑' });
    ok('搜「木剑」有结果（运行期道具 original_item）', wood.success === true && wood.data && wood.data.q === '木剑'
      && wood.data.items.length >= 1 && wood.data.items.some((it) => it.kind === 'item' && it.category === 'original_item' && it.title.includes('木剑') && it.uid.startsWith('ri:')),
      JSON.stringify(wood).slice(0, 300));

    const biqi = await search({ q: '比奇' });
    ok('搜「比奇」跨分类有地图结果', biqi.success === true && biqi.data.items.length >= 1
      && biqi.data.items.some((it) => it.kind === 'map' && (it.category === 'original_map' || it.category === 'map') && it.title.includes('比奇')),
      JSON.stringify((biqi.data && biqi.data.items || []).slice(0, 2)));

    const yaodian = await search({ q: '药店' });
    ok('搜「药店」有 R 层 NPC 结果', yaodian.success === true && yaodian.data.items.length >= 1
      && yaodian.data.items.some((it) => it.kind === 'npc' && it.title.includes('药店')),
      JSON.stringify((yaodian.data && yaodian.data.items || []).slice(0, 2)));

    const first = wood.data.items[0];
    const required = ['uid', 'kind', 'title', 'subtitle', 'source', 'asset_id', 'image', 'category', 'snippet'];
    ok('结果字段符合 §4.1 且 Card 兼容字段齐全', required.every((k) => Object.prototype.hasOwnProperty.call(first, k))
      && typeof first.image === 'object' && typeof first.image.missing === 'boolean'
      && typeof first.biz_key === 'string' && first.snippet.includes('木剑'), JSON.stringify(first).slice(0, 300));
    ok('total >= 当前列表长度、q 回显', wood.data.total >= wood.data.items.length && typeof wood.data.total === 'number');

    const mapOnly = await search({ q: '比奇', kind: 'map' });
    ok('kind=map 过滤仅返回 map 类', mapOnly.success === true && mapOnly.data.items.length >= 1 && mapOnly.data.items.every((it) => it.kind === 'map'),
      JSON.stringify((mapOnly.data && mapOnly.data.items || []).map((x) => x.kind)));
    const itemOnly = await search({ q: '木剑', kind: 'item' });
    ok('kind=item 过滤仅返回 item 类', itemOnly.success === true && itemOnly.data.items.length >= 1 && itemOnly.data.items.every((it) => it.kind === 'item'));

    const badKind = await search({ q: '木剑', kind: 'nope' });
    ok('非法 kind 拒绝（400）', badKind.status === 400 && badKind.success === false, JSON.stringify(badKind).slice(0, 200));

    const lim1 = await search({ q: '比奇', limit: '1' });
    ok('limit=1 生效且 total 仍为全量', lim1.success === true && lim1.data.items.length <= 1 && lim1.data.total >= 1, JSON.stringify({ n: lim1.data && lim1.data.items.length, total: lim1.data && lim1.data.total }));
    const limBig = await search({ q: '比奇', limit: '1000' });
    ok('limit>100 封顶 100', limBig.success === true && limBig.data.items.length <= 100, String(limBig.data && limBig.data.items.length));

    console.log('\n[F1] 参数化查询 / 注入防护');
    const inj1 = await search({ q: "' OR 1=1 --" });
    ok("特殊字符 \"' OR 1=1 --\" 不报错且不返回注入结果", inj1.status === 200 && inj1.success === true && inj1.data.items.length === 0, JSON.stringify(inj1).slice(0, 240));
    const inj2 = await search({ q: '%%' });
    ok('LIKE 通配符转义（%% 不全量命中）', inj2.status === 200 && inj2.success === true && inj2.data.items.length === 0, JSON.stringify(inj2).slice(0, 240));
    const inj3 = await search({ q: "木剑' OR '1'='1" });
    ok('混入逻辑运算符仍按字面量查询', inj3.status === 200 && inj3.success === true && inj3.data.items.length === 0, JSON.stringify(inj3).slice(0, 240));

    console.log('\n[F2] 搜索页与顶栏入口（源码接线）');
    ok('SearchBoard.vue 已替换为搜索页', existsWeb('views', 'SearchBoard.vue'));
    const sb = readWeb('views', 'SearchBoard.vue');
    ok('SearchBoard 调 GET /api/search（api 封装）并带 q/kind/limit', includesAll(sb, ["api('/search'", 'qs({ q:', 'kind:', 'limit: 100', 'KIND_OPTIONS']));
    ok('SearchBoard 支持 kind 过滤与结果点击跳转', includesAll(sb, ['el-radio-group', 'openResult', 'resultRoute', '@click="openResult(it)"']));
    ok('SearchBoard 跳转覆盖道具/怪物/套装/地图/任务/NPC/只读页', includesAll(sb, ["'/items'", "'/monsters'", "'/sets'", "'/maps'", "'/quests'", "'/npcs'", "'/original-npcs'", "'/original-maps'", "'/search'"]));
    ok('SearchBoard 有空态与错误提示', sb.includes('el-empty') && sb.includes('el-alert') && sb.includes('error') && sb.includes('hint'));

    const appSrc = readWeb('App.vue');
    ok('App.vue 顶栏有全局搜索入口并指向 /search', includesAll(appSrc, ['global-search', 'searchQ', 'gotoSearch', "path: '/search'", 'appRouter.push', 'Search']));
    ok('App.vue 保留 9 固定一级 / 系统 / 更多分类逻辑', includesAll(appSrc, ['fixedItems', 'NAV_GROUPS', 'buildMoreCategories', 'GROUP_LABELS']));
    const navMod = await import(pathToFileURL(path.join(WEB, 'navigation.js')).href);
    ok('navigation.js 固定一级仍为 9 项（顺序不变）',
      JSON.stringify(navMod.NAV_GROUPS.fixed) === JSON.stringify(['overview', 'items', 'monsters', 'sets', 'maps', 'quests', 'npcs', 'shops', 'media']),
      JSON.stringify(navMod.NAV_GROUPS.fixed));

    const routerSrc = readWeb('router.js');
    const routeRegistered = (routerSrc.includes('SearchBoard') && routerSrc.includes('/search'))
      || (appSrc.includes("path: '/search'") && appSrc.includes('router.addRoute') && appSrc.includes('SearchBoard'));
    ok('搜索路由可达：router.js 静态注册或 App.vue 条件回退注册 /search', routeRegistered,
      'router.js 与 App.vue 均未注册 /search');
    ok('App.vue 回退注册在 router 已有 /search 时自动跳过（不重复注册）',
      routerSrc.includes('SearchBoard') && routerSrc.includes('/search')
        ? true
        : appSrc.includes("router.resolve('/search').matched.length") && appSrc.includes('router.addRoute'));

    console.log('\n[F3] DetailDialog publishable / save-and-publish');
    const dd = readWeb('components', 'DetailDialog.vue');
    ok('DetailDialog prop publishable 默认 false', /publishable:\s*\{\s*type:\s*Boolean,\s*default:\s*false/.test(dd));
    ok('DetailDialog 声明 save-and-publish emit', dd.includes("'save-and-publish'") && dd.includes('defineEmits'));
    ok('DetailDialog footer 仅 publishable=true 显示「保存并发布」', dd.includes('v-if="publishable"') && dd.includes('保存并发布') && dd.includes("emit('save-and-publish')"));
    ok('DetailDialog 原关闭入口保留', dd.includes('<el-button @click="requestClose">关闭</el-button>'));

    console.log('\n[F4] Item/Monster/Set 面板保存并发布三步与只读隐藏');
    for (const [file, category] of [['ItemDetailPanel.vue', '道具'], ['MonsterDetailPanel.vue', '怪物']]) {
      const src = readWeb('components', 'panels', file);
      ok(`${file} 含只读分类集合（equip_set / 5 R 层 / monster）`, includesAll(src, ['READONLY_PUBLISH_CATEGORIES', "'equip_set'", "'original_npc'", "'original_dialog_page'", "'original_map'", "'original_map_link'", "'original_safe_zone'", "'monster'"]));
      ok(`${file} 按钮由 canPublish 控制（只读隐藏）`, src.includes('v-if="canPublish(') && src.includes('const canPublish'));
      ok(`${file} 先走现有 ObjectEditor 保存草稿（PUT）→ @saved 后再发布`, includesAll(src, ['primaryEditor', "querySelector('.actions button')", 'pendingPublish', 'async function onPrimarySaved', 'await publishAsset(asset.id)']));
      ok(`${file} 第二步 POST /api/publish/diff 并展示 diff 二次确认`, src.includes("api('/publish/diff'") && src.includes('ElMessageBox.confirm') && src.includes('buildDiffSummary(diff)') && src.includes('asset_ids: [assetId]'));
      ok(`${file} 第三步仅在确认后 POST /api/publish（include_prob/include_config=false）`, src.includes("api('/publish', { method: 'POST'") && src.includes('include_prob: false') && src.includes('include_config: false')
        && src.indexOf("api('/publish/diff'") < src.indexOf("api('/publish', { method: 'POST'"));
      ok(`${file} 不绕过 diff 直接发布`, !src.includes("api('/publish/diff'") === false && (src.match(/api\('\/publish'/g) || []).length === 1);
    }
    const setSrc = readWeb('components', 'panels', 'SetDetailPanel.vue');
    ok('SetDetailPanel（equip_set 只读）无保存并发布按钮/无 publish API', !setSrc.includes('saveAndPublish') && !setSrc.includes("api('/publish") && setSrc.includes('equip_set') && setSrc.includes('publishable = computed(() => false)'));

    const editorSrc = readWeb('components', 'ObjectEditor.vue');
    const renameSrc = readWeb('lib', 'renameFlow.js');
    ok('第一步草稿 PUT 由现有 ObjectEditor → saveWithRename 完成（未改动原保存草稿）', editorSrc.includes('saveWithRename') && renameSrc.includes("method: 'PUT'") && editorSrc.includes('保存（草稿）'));
  } finally {
    await new Promise((resolve) => srv.close(resolve));
    try { dbMod.closeDb(PROJECT_ID); } catch { /* noop */ }
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* noop */ }
  }

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
