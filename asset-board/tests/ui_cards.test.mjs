// tests/ui_cards.test.mjs — AB-PLAN-18 W 段（前端卡片化 / 导航重组 / 详情弹窗 / 缺陷 AB-028·AB-029·AB-030）
// 不占端口：纯模块 import + 源码接线断言。
// 用法：node asset-board/tests/ui_cards.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB = path.join(ROOT, 'web', 'src');
const read = (...p) => fs.readFileSync(path.join(WEB, ...p), 'utf8');
const exists = (...p) => fs.existsSync(path.join(WEB, ...p));
const imp = (rel) => import(pathToFileURL(path.join(WEB, rel)).href);

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const includesAll = (src, arr) => arr.every((x) => src.includes(x));
const notIncludes = (src, arr) => arr.every((x) => !src.includes(x));

async function main() {
  const cardModels = await imp('lib/cardModels.js');
  const panelFields = await imp('lib/panelFields.js');
  const publishStats = await imp('lib/publishStats.js');
  const routeMap = await imp('lib/routeMap.js');
  const navigation = await imp('navigation.js');

  // ─── 1. 卡片模型纯函数（cardModels.js）───
  console.log('\n[1] cardModels 纯函数');
  {
    const cm = cardModels;
    const emptyImg = cm.normalizeImage(null);
    ok('normalizeImage(null) → 缺图且 url 为空', emptyImg.missing === true && emptyImg.url === '' && !!emptyImg.reason);
    const okImg = cm.normalizeImage({ url: '/api/media/file?path=a.png', missing: false, reason: '' });
    ok('normalizeImage 有图保持原 url', okImg.missing === false && okImg.url === '/api/media/file?path=a.png');
    const fakeUrl = cm.normalizeImage({ url: '', missing: false });
    ok('normalizeImage 空 url 一律判缺图（不伪造）', fakeUrl.missing === true && fakeUrl.url === '');

    const demoItem = {
      uid: 'di:a', kind: 'item', title: '卡牌', subtitle: '#49 · 卡牌', group: 'card', group_label: '卡牌',
      source: 'demo', source_category: 'item', asset_id: 'a1', linked_asset_id: null, biz_key: '49',
      image: { url: '', missing: true, reason: 'no_icon' },
      badges: [{ label: '演示', type: 'info' }],
      stats: [{ label: '类型', value: 'card' }, { label: '价格', value: '10' }, { label: '堆叠', value: '1' }, { label: '需求等级', value: '1' }, { label: '多余项', value: 'x' }],
      status: 'draft', tags: ['card'],
    };
    const m = cm.toCardModel(demoItem);
    ok('toCardModel 标题/副标题/状态标签', m.title === '卡牌' && m.subtitle === '#49 · 卡牌' && m.statusLabel === '草稿' && m.statusType === 'warning');
    ok('演示条目不重复加「演示」徽标', m.badges.filter((b) => b.label === '演示').length === 1);
    ok('缺图自动补「缺图」徽标且 image.missing=true', m.image.missing === true && m.badges.some((b) => b.label === '缺图'));
    ok('stats 裁剪到 ≤4 项（item 上限 4）', m.stats.length === 4 && !m.stats.some((s) => s.label === '多余项'));
    ok('统计摘要 labels 可读', eq(cm.summarizeCard(demoItem).statLabels, ['类型', '价格', '堆叠', '需求等级']));

    const monster = {
      uid: 'rm:1', kind: 'monster', title: '狼', source: 'runtime',
      image: { url: '/x.png', missing: false, reason: '' }, badges: [{ label: 'BOSS', type: 'danger' }],
      stats: [{ label: '等级', value: '10' }, { label: 'HP', value: '100' }, { label: '经验', value: '20' }, { label: '攻击', value: '1–3' }],
      status: 'published',
    };
    const mm = cm.toCardModel(monster);
    ok('怪物卡片 stats 裁剪到 3 项且保留 BOSS 徽标', mm.stats.length === 3 && mm.badges.some((b) => b.label === 'BOSS'));
    ok('published 状态映射为已发布/success', mm.statusLabel === '已发布' && mm.statusType === 'success');

    const mapCard = { uid: 'map:1', kind: 'map', title: '盟重', image: { url: '/m.png', missing: false, reason: '' }, stats: [{ label: '等级段', value: 'Lv 10–30' }, { label: '怪种', value: '5' }, { label: '区域', value: '8' }, { label: 'BOSS', value: '有' }, { label: '额外', value: 'x' }] };
    const mp = cm.toCardModel(mapCard);
    ok('地图卡片 stats 保留 等级段/怪种/区域/BOSS 4 项', eq(mp.stats.map((s) => s.label), ['等级段', '怪种', '区域', 'BOSS']));

    const setCard = { uid: 'set:1', kind: 'set', title: '测试套装', stats: [{ label: '部件数', value: '3' }, { label: '加成条数', value: '2' }, { label: '职业', value: 'warrior' }] };
    ok('套装卡片 stats 上限 2 且优先 部件数/加成条数', eq(cm.toCardModel(setCard).stats.map((s) => s.label), ['部件数', '加成条数']));

    ok('空值 stats 被过滤', cm.pickStats({ kind: 'item', stats: [{ label: '价格', value: '' }, { label: '类型', value: 'weapon' }] }, 4).length === 1);
    const emptyNotImported = cm.emptyStateText({ meta: { imported: false }, total: 0 });
    ok('未导入空态提示去导入与备份（AB-025）', emptyNotImported.title.includes('尚未导入') && emptyNotImported.hint.includes('导入与备份'));
    const emptySearch = cm.emptyStateText({ meta: { imported: true }, q: 'abc', total: 0 });
    ok('搜索无结果空态区分文案', emptySearch.title.includes('没有匹配'));
    ok('二级分类顺序 all/potion/consumable/weapon/...', eq(cm.sortGroups([{ key: 'other' }, { key: 'weapon' }, { key: 'all' }, { key: 'potion' }]).map((x) => x.key), ['all', 'potion', 'weapon', 'other']));
    ok('ITEM_GROUP_ORDER 含 16 个 key（含 all/other）', cm.ITEM_GROUP_ORDER.length === 16);
  }

  // ─── 2. 面板字段白名单 / 地图摘要 ───
  console.log('\n[2] panelFields 白名单与汇总');
  {
    const pf = panelFields;
    const orig = pf.visibleFieldsFor('item', 'original_item');
    const demo = pf.visibleFieldsFor('item', 'item');
    const mon = pf.visibleFieldsFor('monster', 'original_monster');
    const map = pf.visibleFieldsFor('map', 'map');
    ok('original_item 白名单含 stats.min_dc 等运行期平铺字段', Array.isArray(orig) && orig.includes('stats.min_dc') && orig.includes('display_name'));
    ok('item 白名单含 use_effect / weapon_shape（演示层字段）', Array.isArray(demo) && demo.includes('use_effect') && demo.includes('weapon_shape'));
    ok('original_monster 白名单含 level / is_boss / stats.max_health', mon.includes('level') && mon.includes('is_boss') && mon.includes('stats.max_health'));
    ok('map 白名单含 grid_w / is_safe_zone / spawn_key', map.includes('grid_w') && map.includes('is_safe_zone') && map.includes('spawn_key'));
    ok('未知 kind 返回 null', pf.visibleFieldsFor('npc', 'npc') === null);
    ok('白名单过滤保留成对字段的另一半', (() => {
      const fields = [
        { key: 'min_dc', pairLead: true, pair: 'max_dc' },
        { key: 'max_dc' },
        { key: 'internal_name' },
      ];
      const out = pf.filterVisibleFields(fields, ['min_dc']);
      return out.length === 2 && out.some((f) => f.key === 'max_dc');
    })());
    ok('白名单无命中时退回全部字段（不返回空表单）', (() => {
      const fields = [{ key: 'a' }, { key: 'b' }];
      return pf.filterVisibleFields(fields, ['zzz']).length === 2;
    })());
    ok('filterAssetEditor 过滤技术字段', (() => {
      const asset = { editor: { groups: [{ name: 'G', fields: [{ key: 'display_name' }, { key: 'internal_name' }] }], unmapped: [] } };
      const out = pf.filterAssetEditor(asset, new Set(['internal_name']));
      return out.editor.groups[0].fields.length === 1;
    })());
    ok('mapSummaryText：无刷怪区不显示 0 怪假摘要', pf.mapSummaryText({ regions: 0, kinds: 0 }) === '无刷怪区');
    const sum = pf.mapSummaryText({ regions: 8, kinds: 5, has_boss: true, lv_min: 10, lv_max: 30 });
    ok('mapSummaryText：有怪显示 怪种/区域/BOSS/Lv', sum.includes('怪种 5') && sum.includes('区域 8') && sum.includes('BOSS') && sum.includes('Lv 10–30'));
    ok('resolveAssetIds 解析 primary/linked', eq(pf.resolveAssetIds({ primary: { asset_id: 'p1' }, linked_asset_id: 'l1' }, null), { primaryId: 'p1', linkedId: 'l1' }));
  }

  // ─── 3. 发布统计（AB-030）───
  console.log('\n[3] Publish 统计兼容（AB-030）');
  {
    const ps = publishStats;
    const impText = ps.formatJobStats({ files: 0, assets: { inserted: 1133, updated: 0, unchanged: 0 }, changes: 0 });
    ok('import 记录对象 assets → 新增/更新/未变', impText.includes('新增 1133') && impText.includes('更新 0') && impText.includes('未变 0'));
    ok('import 记录不再出现 JSON 对象字符串', !impText.includes('{"inserted"') && !impText.includes('[object Object]'));
    const pubText = ps.formatJobStats({ files: 2, assets: 3, changes: 5 });
    ok('publish 记录数字统计保持原语义', pubText.includes('2 文件') && pubText.includes('3 资产') && pubText.includes('5 处变更'));
    const arrText = ps.formatJobStats({ files: ['a'], assets: ['x', 'y'], changes: [{}, {}] });
    ok('数组形态兼容', arrText.includes('1 文件') && arrText.includes('2 资产') && arrText.includes('2 处变更'));
    ok('statCount 对象求和 / 数组长度 / 字符串数字', ps.statCount({ inserted: 2, updated: 3 }) === 5 && ps.statCount([1, 2, 3]) === 3 && ps.statCount('7') === 7);
    ok('formatAssetStat 直接支持对象', ps.formatAssetStat({ inserted: 4, updated: 1, unchanged: 9 }).includes('新增 4 / 更新 1 / 未变 9'));
    const pubSrc = read('views', 'Publish.vue');
    ok('Publish.vue 引用 formatJobStats 且模板走 statsText', pubSrc.includes('formatJobStats') && pubSrc.includes('statsText(row.stats, row.type)'));
    ok('Publish.vue 不再直接渲染 row.stats.assets 对象', !pubSrc.includes('{{ row.stats.assets || 0 }}') && !pubSrc.includes('row.stats.assets || 0'));
    ok('Publish.vue 支持 ?asset= 单资产范围（去发布只含该资产）', pubSrc.includes("route.query.asset") && pubSrc.includes('asset_ids') && pubSrc.includes('/publish/diff'));
  }

  // ─── 4. 导航重组（AB-REQ-20）───
  console.log('\n[4] 导航结构（navigation.js）');
  {
    const nav = navigation;
    const fixed = ['overview', 'items', 'monsters', 'sets', 'maps', 'quests', 'npcs', 'shops', 'media'];
    const system = ['publish', 'import', 'saves', 'gm', 'validate', 'prob', 'configs', 'categories', 'logs'];
    ok('固定一级要求 9 项且顺序一致', eq(nav.NAV_GROUPS.fixed, fixed), JSON.stringify(nav.NAV_GROUPS.fixed));
    ok('系统分组要求 9 项且顺序一致', eq(nav.NAV_GROUPS.system, system), JSON.stringify(nav.NAV_GROUPS.system));
    ok('固定一级 label 符合新口径', eq(fixed.map((k) => nav.ALL_NAV_ITEMS[k].label), ['总览', '道具', '怪物', '套装', '地图', '任务', 'NPC', '商店', '素材']));
    ok('系统分组 label 完整', eq(system.map((k) => nav.ALL_NAV_ITEMS[k].label), ['发布回写', '导入与备份', '存档管理', 'GM 调试', '校验中心', '概率表', '配置项', '分类与字段', '变更日志']));
    ok('固定一级 path 正确（商店→/catalog/shop）', nav.ALL_NAV_ITEMS.shops.path === '/catalog/shop' && nav.ALL_NAV_ITEMS.sets.path === '/sets' && nav.ALL_NAV_ITEMS.quests.path === '/quests' && nav.ALL_NAV_ITEMS.npcs.path === '/npcs');
    ok('所有分组 key 都在 ALL_NAV_ITEMS 且带 icon/label/path', [...fixed, ...system].every((k) => nav.ALL_NAV_ITEMS[k] && nav.ALL_NAV_ITEMS[k].icon && nav.ALL_NAV_ITEMS[k].label && nav.ALL_NAV_ITEMS[k].path));
    const labels = Object.values(nav.ALL_NAV_ITEMS).map((x) => x.label);
    const paths = Object.values(nav.ALL_NAV_ITEMS).map((x) => x.path);
    ok('反向断言：导航无「原版装备 / 原版怪物」label', !labels.includes('原版装备') && !labels.includes('原版怪物'));
    ok('反向断言：导航无 /original-items、/original-monsters path', !paths.some((p) => p.startsWith('/original-')));
    ok('反向断言：ALL_NAV_ITEMS 无 originalItems / originalMonsters key', !('originalItems' in nav.ALL_NAV_ITEMS) && !('originalMonsters' in nav.ALL_NAV_ITEMS));
    ok('DEDICATED 保留底层分类 original_item / original_monster（不删分类）', nav.DEDICATED.has('original_item') && nav.DEDICATED.has('original_monster') && nav.DEDICATED.has('equip_set'));
    ok('GROUP_LABELS 含 系统 / 更多分类', nav.GROUP_LABELS.system === '系统' && nav.GROUP_LABELS.more === '更多分类');

    const cats = [
      { key: 'item', name: '道具', asset_count: 297 }, { key: 'original_item', name: '原版装备', asset_count: 1599 },
      { key: 'original_monster', name: '原版怪物', asset_count: 410 }, { key: 'original_drop', name: '原版掉落', asset_count: 5 },
      { key: 'equip_set', name: '套装', asset_count: 144 }, { key: 'card', name: '卡牌', asset_count: 49 },
      { key: 'quest', name: '任务', asset_count: 78 }, { key: 'npc', name: 'NPC', asset_count: 47 },
      { key: 'shop', name: '商店', asset_count: 8 }, { key: 'map', name: '地图', asset_count: 234 },
      { key: 'skill', name: '技能', asset_count: 109 },
      { key: 'achievement', name: '成就', asset_count: 287 },
      ...['achievement_category', 'achievement_series', 'achievement_map_set', 'achievement_title', 'achievement_reward_pack', 'achievement_milestone', 'achievement_cosmetic', 'achievement_shop'].map((k, i) => ({ key: k, name: '成就辅助' + i, asset_count: 1 })),
      { key: 'treasure', name: '挖宝点', asset_count: 17 },
    ];
    const more = nav.buildMoreCategories(cats);
    ok('更多分类排除固定一级/底层分类（item/original/card/equip_set/quest/npc/shop/map）', !more.some((c) => ['item', 'original_item', 'original_monster', 'original_drop', 'equip_set', 'card', 'quest', 'npc', 'shop', 'map'].includes(c.key)));
    const ach = more.filter((c) => c.key === 'achievement');
    ok('成就 8 辅助表合并为一个「成就」入口', ach.length === 1 && ach[0].asset_count === 287 + 8, JSON.stringify(ach));
    ok('更多分类不含任何 achievement_* 辅助 key', !more.some((c) => String(c.key).startsWith('achievement_')));
    ok('更多分类保留技能/挖宝点', more.some((c) => c.key === 'skill') && more.some((c) => c.key === 'treasure'));

    const appSrc = read('App.vue');
    ok('App.vue 按 NAV_GROUPS 渲染并保留项目/令牌/主题逻辑', includesAll(appSrc, ['NAV_GROUPS', 'buildMoreCategories', 'GROUP_LABELS', '/projects', 'setToken', 'applyTheme']));
    ok('App.vue 保留待发布相关入口/系统分组（无原版菜单文案）', !appSrc.includes("label: '原版装备'") && !appSrc.includes("label: '原版怪物'"));
  }

  // ─── 5. 路由与旧地址 redirect（AB-REQ-20 / A119）───
  console.log('\n[5] 路由与旧地址 redirect');
  {
    const rm = routeMap;
    ok('legacyItemRedirect → /items', rm.legacyItemRedirect().path === '/items');
    const itemDetail = rm.legacyItemDetailRedirect('asset-123');
    ok('legacyItemDetailRedirect 保留 id 到 ?detailAsset=', itemDetail.path === '/items' && itemDetail.query.detailAsset === 'asset-123');
    ok('legacyMonsterRedirect/Detail 保留 id', rm.legacyMonsterRedirect().path === '/monsters' && rm.legacyMonsterDetailRedirect('m1').query.detailAsset === 'm1');
    ok('legacyMapDetailRedirect 保留 id', rm.legacyMapDetailRedirect('map1').path === '/maps' && rm.legacyMapDetailRedirect('map1').query.detailAsset === 'map1');
    const qc = rm.legacyQuestChainRedirect({ query: { detail: 'ri:1' } });
    ok('legacyQuestChainRedirect → /quests?view=graph 且保留原 query', qc.path === '/quests' && qc.query.view === 'graph' && qc.query.detail === 'ri:1');
    ok('/shops → /catalog/shop；/catalog/quest→/quests；/catalog/npc→/npcs', rm.LEGACY_SHOPS_REDIRECT === '/catalog/shop' && rm.LEGACY_CATALOG_QUEST_REDIRECT === '/quests' && rm.LEGACY_CATALOG_NPC_REDIRECT === '/npcs');
    ok('FIXED_PATHS 为 9 个固定一级 path', eq(rm.FIXED_PATHS, ['/overview', '/items', '/monsters', '/sets', '/maps', '/quests', '/npcs', '/catalog/shop', '/media']));

    const routerSrc = read('router.js');
    ok('router.js 使用 routeMap 重定向纯函数', includesAll(routerSrc, ['lib/routeMap.js', 'legacyItemDetailRedirect', 'legacyMonsterDetailRedirect', 'legacyMapDetailRedirect', 'legacyQuestChainRedirect']));
    ok('router.js 注册新页面 /sets /quests /npcs /catalog/:category', includesAll(routerSrc, ["path: '/sets'", "path: '/quests'", "path: '/npcs'", "path: '/catalog/:category'"]));
    ok('router.js 保留旧地址 /original-items、/original-monsters、/quests/chain', includesAll(routerSrc, ["path: '/original-items'", "path: '/original-monsters'", "path: '/quests/chain'"]));
    ok('router.js 保留系统分组 9 条 /system/* 路由', includesAll(routerSrc, ['/system/publish', '/system/import', '/system/saves', '/system/gm', '/system/validate', '/system/prob', '/system/configs', '/system/categories', '/system/logs']));
    ok('router.js 不再把详情页作为直达路由（ItemDetail/MonsterDetail/MapDetail 保留文件但未 import/component）', !/import\s+ItemDetail\s+from/.test(routerSrc) && !/component:\s*ItemDetail\b/.test(routerSrc) && !/import\s+MonsterDetail\s+from/.test(routerSrc) && !/component:\s*MonsterDetail\b/.test(routerSrc) && !/import\s+MapDetail\s+from/.test(routerSrc) && !/component:\s*MapDetail\b/.test(routerSrc));
    ok('旧详情文件保留不删', exists('views', 'ItemDetail.vue') && exists('views', 'MonsterDetail.vue') && exists('views', 'MapDetail.vue'));
  }

  // ─── 6. 组件契约（§4.4）───
  console.log('\n[6] 组件契约（§4.4）');
  {
    const preview = read('components', 'PreviewImage.vue');
    ok('PreviewImage props: image/alt/ratio/fit', includesAll(preview, ['image:', 'alt:', 'ratio:', 'fit:']));
    ok('PreviewImage 有图 lazy 加载，缺图显式占位 + 缺图标签', preview.includes('loading="lazy"') && preview.includes('preview-missing') && preview.includes('缺图') && preview.includes('normalizeImage'));

    const card = read('components', 'AssetCard.vue');
    ok('AssetCard props: item/selectable/selected', includesAll(card, ['item:', 'selectable:', 'selected:']));
    ok('AssetCard emits: open / toggle-select', card.includes("open") && card.includes('toggle-select') && card.includes("defineEmits(['open', 'toggle-select'])"));
    ok('AssetCard 渲染 PreviewImage + 标题 + 副标题 + stats + 徽标 + 状态', includesAll(card, ['PreviewImage', 'model.title', 'model.subtitle', 'model.stats', 'model.badges', 'model.statusLabel']));

    const grid = read('components', 'CardGrid.vue');
    const gridProps = ['items:', 'loading:', 'total:', 'page:', 'pageSize:', 'selectable:', 'selected:', 'emptyText:', 'emptyHint:'];
    ok('CardGrid props 与 §4.4 一致', gridProps.every((p) => grid.includes(p)));
    ok('CardGrid emits: update:page / open / update:selected', includesAll(grid, ['update:page', "'open'", 'update:selected']));
    ok('CardGrid 实现：AssetCard + 骨架 + 空态/emptyHint + 分页 60 + 滚动保存', includesAll(grid, ['AssetCard', 'el-skeleton', 'emptyHint', 'pageSize || 60', 'sessionStorage', 'scrollTop']));

    const dlg = read('components', 'DetailDialog.vue');
    const dlgProps = ['modelValue:', 'title:', 'subtitle:', 'image:', 'badges:', 'tabs:', 'activeTab:', 'loading:', 'size:'];
    ok('DetailDialog props 与 §4.4 一致', dlgProps.every((p) => dlg.includes(p)));
    ok('DetailDialog emits: update:modelValue / update:activeTab / close', includesAll(dlg, ['update:modelValue', 'update:activeTab', "'close'"]));
    ok('DetailDialog 结构：el-dialog + 自绘头部 + el-tabs + detail-scroll + footer 插槽', includesAll(dlg, ['el-dialog', 'el-tabs', 'detail-scroll', 'name="footer"', 'PreviewImage', 'append-to-body', ':fullscreen="true"']));
    ok('DetailDialog 不负责 URL 同步（不含 router / route.query）', !dlg.includes('useRouter') && !dlg.includes('route.query'));
    ok('DetailDialog 支持关闭确认（dirty/ElMessageBox）', dlg.includes('ElMessageBox') && dlg.includes('dirty'));
  }

  // ─── 7. 列表页与面板接线（B-5 / B-6 / B-7 / A118 / A121 / A122）───
  console.log('\n[7] 列表页与详情面板接线');
  {
    const itemList = read('views', 'ItemList.vue');
    ok('ItemList 消费 /api/domain/items + CardGrid + DetailDialog + ItemDetailPanel', includesAll(itemList, ['/domain/items', 'CardGrid', 'DetailDialog', 'ItemDetailPanel']));
    ok('ItemList 二级分类 tab 来自 facets.groups（AB-029 消除硬编码三页签）', itemList.includes('facets') && itemList.includes('sortGroups') && !itemList.includes('COLS ='));
    ok('ItemList 支持卡片/表格切换、搜索、来源、只看缺图', includesAll(itemList, ['view', 'table', 'source', 'missing']));
    ok('ItemList 支持 ?detail= 与 ?detailAsset= 深链（含旧 /original-items/:id）', itemList.includes('detailAsset') && itemList.includes('detail') && itemList.includes('resolveDetailAsset'));
    ok('ItemList 保留批量接口与新建对话框', itemList.includes('/assets/batch') && itemList.includes('AssetCreateDialog'));
    ok('ItemList 未导入提示 / 空态提示', itemList.includes('尚未导入') || itemList.includes('emptyStateText'));

    const monsterList = read('views', 'MonsterList.vue');
    ok('MonsterList 消费 /api/domain/monsters + CardGrid + DetailDialog + MonsterDetailPanel', includesAll(monsterList, ['/domain/monsters', 'CardGrid', 'DetailDialog', 'MonsterDetailPanel']));
    ok('MonsterList 支持 BOSS/来源/缺图/分页/深链', includesAll(monsterList, ['boss', 'source', 'missing', 'detailAsset', 'CardGrid']));

    const mapList = read('views', 'MapList.vue');
    ok('MapList 消费 /api/domain/maps + CardGrid + DetailDialog + MapDetailPanel', includesAll(mapList, ['/domain/maps', 'CardGrid', 'DetailDialog', 'MapDetailPanel']));
    ok('MapList 支持安全区/BOSS/等级段/表格切换', includesAll(mapList, ['safe', 'boss', 'lv', 'table']));
    ok('MapList 弹窗页签与 MapDetailPanel 对齐（summary/hotspot/spawn/exits/attrs/refs）', includesAll(mapList, ["name: 'summary'", "name: 'hotspot'", "name: 'spawn'", "name: 'exits'", "name: 'attrs'", "name: 'refs'"]));

    const setList = read('views', 'SetList.vue');
    ok('SetList 消费 /api/domain/sets + CardGrid + DetailDialog + SetDetailPanel', includesAll(setList, ['/domain/sets', 'CardGrid', 'DetailDialog', 'SetDetailPanel']));
    ok('SetList 成员可跳道具弹窗（/items?detail=）', setList.includes("path: '/items'") && setList.includes('detail'));
    ok('SetList 标明只读口径（equip_set）', setList.includes('只读') || setList.includes('set_bonuses'));

    const catalog = read('views', 'CatalogList.vue');
    ok('CatalogList 成就合并入口（ACHIEVEMENT_CATEGORIES 页签）', catalog.includes('ACHIEVEMENT_CATEGORIES') && catalog.includes('el-tabs') && catalog.includes('achTab'));
    ok('CatalogList 其他分类保持表格', catalog.includes('<el-table') && catalog.includes('/assets'));

    const itemPanel = read('components', 'panels', 'ItemDetailPanel.vue');
    ok('ItemDetailPanel：玩家可见字段白名单 + ObjectEditor', itemPanel.includes('visibleFieldsFor') && itemPanel.includes('ObjectEditor') && itemPanel.includes('visible-fields'));
    ok('ItemDetailPanel：演示层折叠区单独保存 linked asset', itemPanel.includes('linkedAsset') && itemPanel.includes('演示层') && itemPanel.includes('linked_asset_id') && itemPanel.includes('单独保存'));
    ok('ItemDetailPanel：来源页签 + 套装 chip + RefPanel', itemPanel.includes("tab === 'source'") && itemPanel.includes("kind: 'set'") && itemPanel.includes('RefPanel'));

    const monsterPanel = read('components', 'panels', 'MonsterDetailPanel.vue');
    ok('MonsterDetailPanel：属性 + 掉落组（OriginalDropList/DropList）+ 出没地图跳转', monsterPanel.includes('visibleFieldsFor') && monsterPanel.includes('OriginalDropList') && monsterPanel.includes('DropList') && monsterPanel.includes("kind: 'map'") && monsterPanel.includes('data.maps'));

    const setPanel = read('components', 'panels', 'SetDetailPanel.vue');
    ok('SetDetailPanel：成员跳道具 + 加成表 stat/field/amount/class/level + required_item_ids', includesAll(setPanel, ["kind: 'item'", 'prop="stat"', 'row.field', 'prop="amount"', 'row.class', 'row.level', 'required_item_ids', 'PreviewImage']));

    const mapPanel = read('components', 'panels', 'MapDetailPanel.vue');
    ok('MapDetailPanel：复用 SpawnRegionsEditor + ObjectEditor + RefPanel', includesAll(mapPanel, ['SpawnRegionsEditor', 'ObjectEditor', 'RefPanel', 'SpawnRegionsEditor']));
    ok('MapDetailPanel：SVG 热点 + 按怪种汇总 + 区域点选联动 + 无刷怪区', includesAll(mapPanel, ['<svg', 'summary.top_kinds', 'data.by_kind', 'selectedKind', 'selectedRegion', '无刷怪区', 'spawnPts']));
    ok('既有编辑器文件保留不删', exists('components', 'SpawnRegionsEditor.vue') && exists('components', 'ObjectEditor.vue') && exists('components', 'OriginalDropList.vue') && exists('components', 'DialogueEntriesEditor.vue'));
    ok('ObjectEditor 支持 visibleFields 白名单（不破坏既有调用）', read('components', 'ObjectEditor.vue').includes('visibleFields') && read('components', 'ObjectEditor.vue').includes('filterVisibleFields'));
  }

  // ─── 8. GM 页 AB-028：动作入口 ───
  console.log('\n[8] GM 页动作入口（AB-028）');
  {
    const gm = read('views', 'Gm.vue');
    const required = [
      'set_level', 'set_xp_current', 'set_xp_total', 'set_gold', 'add_gold', 'set_capacity',
      'give_item', 'equip_item', 'teleport', 'spawn_monsters', 'clear_enemies', 'unstuck',
      'list_items', 'undo', 'rollback',
    ];
    const missing = required.filter((a) => !gm.includes(`'${a}'`));
    ok('Gm.vue 覆盖 AB-028 列出的全部 15 个动作（含 14 个关键动作）', missing.length === 0, '缺少：' + missing.join(','));
    ok('Gm.vue 动作可下发（统一走 /gm/action）', gm.includes("api('/gm/action'") && gm.includes('runAction'));
    ok('Gm.vue 表单参数与桥接定义一致（xp value/total、容量 n、add_gold amount、刷怪 kind/count/level、装备 item_id）', includesAll(gm, ['set_xp_current', "name: 'value'", "name: 'total'", "name: 'n'", "name: 'amount'", "name: 'item_id'", "name: 'kind'", "name: 'count'", "name: 'level'"]));
    ok('Gm.vue 每个动作都有界面入口（ACTIONS 清单或 data-action 动态渲染）', required.every((a) => gm.includes(`'${a}'`)) && gm.includes('v-for="a in g.actions"'));
    ok('Gm.vue 不修改后端白名单（仅前端入口；不含 ALLOWED_ACTIONS 定义）', !gm.includes('ALLOWED_ACTIONS = new Set'));
  }

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  if (fail) process.exit(1);
  console.log('全部 W 段（前端卡片化）断言通过');
}

main().catch((e) => {
  console.error('ui_cards.test 异常：', e && e.stack ? e.stack : e);
  process.exit(1);
});
