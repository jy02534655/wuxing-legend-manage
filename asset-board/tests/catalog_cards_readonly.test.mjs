// tests/catalog_cards_readonly.test.mjs — AB-PLAN-31（会话 M）：通用分类页卡片化 + 只读分类入口收敛
// 端口：5288（可用 CATALOG_TEST_PORT 覆盖）。隔离临时项目（复制 resources/data + assets 目录联接），
// mini express 只挂 routes/categories.js 取只读分类元数据；前端用纯函数 + 源码接线断言。
// 用法：node asset-board/tests/catalog_cards_readonly.test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const WEB = path.join(ROOT, 'web', 'src');
const PORT = Number(process.env.CATALOG_TEST_PORT || 5288);
const BASE = `http://127.0.0.1:${PORT}`;
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const PROJECT_ID = 'proj_catalog_cards_test';
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-catalog-cards-'));
const PROJECT_PATH = path.join(DATA_DIR, 'proj');

// 隔离：必须在 import db.js 之前设置 DATA_DIR
process.env.ASSETBOARD_DATA_DIR = DATA_DIR;

const readWeb = (...p) => fs.readFileSync(path.join(WEB, ...p), 'utf8');
const readDoc = (name) => {
  const p = path.resolve(ROOT, '..', 'docs', name);
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
};

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const includesAll = (src, arr) => arr.every((x) => src.includes(x));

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

// 7 个只读分类（5 R 层 + equip_set + monster）：以 /api/categories/:key/editor 的 read_only 字段为准
const READONLY_7 = ['equip_set', 'monster', 'original_dialog_page', 'original_map', 'original_map_link', 'original_npc', 'original_safe_zone'];
// 可写样本（必须保持新建/编辑入口）
const WRITABLE_SAMPLES = ['item', 'original_item', 'original_monster', 'original_drop', 'card', 'quest', 'npc', 'shop', 'skill', 'achievement', 'achievement_category', 'achievement_series', 'achievement_shop', 'map', 'treasure', 'divination', 'spawn'];

async function main() {
  console.log('\n[0] 临时项目与 33 分类导入');
  fs.mkdirSync(PROJECT_PATH, { recursive: true });
  copyTree(path.join(SOURCE_PROJECT, 'resources', 'data'), path.join(PROJECT_PATH, 'resources', 'data'));
  try { fs.symlinkSync(path.join(SOURCE_PROJECT, 'assets'), path.join(PROJECT_PATH, 'assets'), process.platform === 'win32' ? 'junction' : 'dir'); } catch { /* noop */ }

  const dbMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/db.js')).href);
  const impMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/importers/index.js')).href);
  const catMod = await import(pathToFileURL(path.join(ROOT, 'server/src/routes/categories.js')).href);
  const pubMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/publisher.js')).href);
  const ccm = await import(pathToFileURL(path.join(WEB, 'lib/catalogCardModel.js')).href);
  const cardModels = await import(pathToFileURL(path.join(WEB, 'lib/cardModels.js')).href);

  dbMod.registry.prepare('INSERT OR REPLACE INTO project (id,name,path,created_at) VALUES (?,?,?,?)')
    .run(PROJECT_ID, 'catalog-cards-test', PROJECT_PATH, new Date().toISOString());
  const project = { id: PROJECT_ID, name: 'catalog-cards-test', path: PROJECT_PATH };
  const db = dbMod.getDb(project);
  const stats = impMod.importSources(project, db, {});
  ok('临时项目导入无致命错误', Array.isArray(stats.errors) && stats.errors.length === 0, JSON.stringify(stats.errors).slice(0, 300));
  const catCount = db.prepare('SELECT COUNT(*) c FROM category_def').get().c;
  ok('category_def 共 33 个分类', catCount === 33, `实际 ${catCount}`);

  const require = createRequire(path.join(ROOT, 'server', 'package.json'));
  const express = require('express');
  const app = express();
  app.use(express.json({ limit: '50mb' }));
  app.use('/api/categories', catMod.default);
  const srv = app.listen(PORT, '127.0.0.1');
  await new Promise((resolve, reject) => { srv.once('listening', resolve); srv.once('error', reject); });

  const get = async (p) => {
    const sep = p.includes('?') ? '&' : '?';
    const r = await fetch(`${BASE}${p}${sep}project=${PROJECT_ID}`);
    let j;
    try { j = await r.json(); } catch { j = { success: false }; }
    return { status: r.status, ...j };
  };

  try {
    // ─────────────────────────────────────────────────────────────
    console.log('\n[1] catalogCardModel 纯函数（TC-31-01 通用分类卡片模型）');
    {
      // 1.1 图片模型：有图走 preview_path，缺图显式 missing + 原因，绝不回退别图
      const toUrl = (p) => '/api/media/file?path=' + encodeURIComponent(p);
      const skillRow = {
        id: 'ast_skill_1', category: 'skill', biz_key: 'skill_qiankun', name: '乾坤大挪移', subtype: 'buff', status: 'published',
        preview_path: 'assets/ui/icons/skill_2x/interchange.png',
        cols: { animation_name: 'cast', aoe_radius: 3, base_damage: 120, cooldown: 8.5, cancel_frame_end: 30, cancel_frame_start: 10, char_class: 'all' },
      };
      const img = ccm.catalogImage(skillRow, 'skill', toUrl);
      ok('skill 有 preview_path → 有图且 url 由 mediaUrl 拼出', img.missing === false && img.url === '/api/media/file?path=' + encodeURIComponent('assets/ui/icons/skill_2x/interchange.png') && img.reason === '');
      const noIcon = ccm.catalogImage({ ...skillRow, preview_path: '' }, 'skill', toUrl);
      ok('skill 无 preview_path → 缺图 + no_icon（不冒充）', noIcon.missing === true && noIcon.url === '' && noIcon.reason === 'no_icon');
      const noImg = ccm.catalogImage({ id: 'ast_a1', category: 'achievement_category', biz_key: 'ach_cat_1', name: '成长', status: 'published' }, 'achievement_category', toUrl);
      ok('无图分类（achievement_category）→ 缺图 + no_image', noImg.missing === true && noImg.url === '' && noImg.reason === 'no_image');
      ok('缺图原因按分类区分（npc=no_face / map=no_atlas）', ccm.catalogImage({}, 'npc').reason === 'no_face' && ccm.catalogImage({}, 'map').reason === 'no_atlas');
      const detailImg = ccm.catalogImage({ preview: { path: 'assets/ui/npc_faces/frame_000002.png', missing: false, reason: '' } }, 'npc', toUrl);
      ok('详情 preview{path} → 有图', detailImg.missing === false && detailImg.url.includes('npc_faces'));
      const detailMiss = ccm.catalogImage({ preview: { missing: true, reason: 'no_face', path: 'x' } }, 'npc', toUrl);
      ok('详情 preview{missing:true} → 缺图沿用后端原因 no_face', detailMiss.missing === true && detailMiss.url === '' && detailMiss.reason === 'no_face');

      // 1.2 关键属性裁剪
      const card = ccm.catalogCard(skillRow, { category: 'skill', columns: [
        { key: 'animation_name', label: '动画' }, { key: 'aoe_radius', label: '范围' }, { key: 'base_damage', label: '基础伤害' },
        { key: 'cooldown', label: '冷却' }, { key: 'char_class', label: '职业' }, { key: 'cancel_frame_end', label: '收招帧' },
      ], toUrl, readOnly: false });
      ok('卡片标题/副标题/编号', card.title === '乾坤大挪移' && card.subtitle === '#skill_qiankun · buff' && card.biz_key === 'skill_qiankun');
      ok('卡片关键属性取列表列且封顶 4 项（3–5 项内）', card.stats.length === 4 && eq(card.stats.map((s) => s.label), ['动画', '范围', '基础伤害', '冷却']), JSON.stringify(card.stats));
      ok('卡片 stats 值统一为字符串', card.stats.every((s) => typeof s.value === 'string' && s.value !== ''));
      const m = cardModels.toCardModel(card);
      ok('经 toCardModel 后：有图不补「缺图」徽标、状态映射为已发布/success', m.image.missing === false && !m.badges.some((b) => b.label === '缺图') && m.statusLabel === '已发布' && m.statusType === 'success');

      const achRow = { id: 'ast_a1', category: 'achievement_category', biz_key: 'growth', name: '成长', status: 'draft', cols: { glyph: 'star', order: 1 } };
      const achCard = ccm.catalogCard(achRow, { category: 'achievement_category', columns: [{ key: 'glyph', label: '图标字形' }, { key: 'order', label: '排序' }], toUrl });
      const am = cardModels.toCardModel(achCard);
      ok('无图分类卡片：image.missing=true 且自动带「缺图」徽标', achCard.image.missing === true && am.badges.some((b) => b.label === '缺图') && am.stats.length === 2);
      ok('草稿状态映射为 草稿/warning', am.statusLabel === '草稿' && am.statusType === 'warning');

      const roCard = ccm.catalogCard(achRow, { category: 'achievement_category', columns: [], readOnly: true });
      ok('只读分类卡片带「只读浏览」徽标', roCard.badges.some((b) => b.label === ccm.READONLY_BADGE) && cardModels.toCardModel(roCard).badges.some((b) => b.label === ccm.READONLY_BADGE));
      ok('可写分类卡片不带只读徽标', !card.badges.some((b) => b.label === ccm.READONLY_BADGE));

      // 1.3 statsFromRow / fmtValue
      const mixed = ccm.statsFromRow({ stats: [{ label: '等级', value: 10 }], cols: { a: true, b: '', c: [1, 2], d: { k: 1 }, e: null, f: 'x', g: 'y' } },
        [{ key: 'a', label: '布尔' }, { key: 'b', label: '空串' }, { key: 'c', label: '数组' }, { key: 'd', label: '对象' }, { key: 'e', label: '空值' }, { key: 'f', label: '文本' }]);
      ok('statsFromRow：服务端 stats 优先 + 列补足 + 封顶 4 项', mixed.length === 4 && mixed[0].label === '等级' && mixed[0].value === '10', JSON.stringify(mixed));
      ok('statsFromRow：布尔→是/否、数组→顿号连接、对象→JSON', mixed[1].value === '是' && mixed[2].value === '1、2' && mixed[3].value === '{"k":1}', JSON.stringify(mixed));
      ok('statsFromRow：空值/空串被跳过（不补 0 不臆造）', !mixed.some((s) => s.label === '空串' || s.label === '空值'));
      ok('fmtValue：null/undefined/空串/NaN/空数组/空对象 → 空', ccm.fmtValue(null) === '' && ccm.fmtValue(undefined) === '' && ccm.fmtValue('  ') === '' && ccm.fmtValue(NaN) === '' && ccm.fmtValue([]) === '' && ccm.fmtValue({}) === '');
      const long = ccm.fmtValue('a'.repeat(120));
      ok('fmtValue：超长文本截断带省略号（≤48 字）', long.length === 48 && long.endsWith('…'), long);

      // 1.4 只读判定纯函数（不硬编码清单）
      ok('normalizeReadOnly：无 read_only 字段 → known=false', ccm.normalizeReadOnly({ key: 'skill' }).known === false);
      ok('normalizeReadOnly：read_only=true → known/readOnly', ccm.normalizeReadOnly({ read_only: true, read_only_reason: '只读原因' }).readOnly === true && ccm.normalizeReadOnly({ read_only: true, read_only_reason: '只读原因' }).reason === '只读原因');
      ok('normalizeReadOnly：read_only=true 但原因为空 → 兜底文案', ccm.normalizeReadOnly({ read_only: true, read_only_reason: '' }).reason.length > 0);
      ok('normalizeReadOnly：read_only=false → known 且非只读', ccm.normalizeReadOnly({ read_only: false }).known === true && ccm.normalizeReadOnly({ read_only: false }).readOnly === false);
      const fakeCats = [
        { key: 'skill', read_only: false, read_only_reason: '' },
        { key: 'equip_set', read_only: true, read_only_reason: '套装只读' },
        { key: 'monster', read_only: true, read_only_reason: '怪物只读' },
        { key: 'card' },
      ];
      const map = ccm.buildReadOnlyMap(fakeCats);
      ok('buildReadOnlyMap 只收带 read_only 字段的分类', eq(Object.keys(map).sort(), ['equip_set', 'monster', 'skill']));
      ok('readOnlyCategoryKeys 按字段给出只读清单', eq(ccm.readOnlyCategoryKeys(fakeCats), ['equip_set', 'monster']));
      const r1 = ccm.resolveReadOnly({ key: 'equip_set', read_only: true, read_only_reason: '套装只读' }, { read_only: false });
      ok('resolveReadOnly：categories 有字段时以其为准（source=categories）', r1.readOnly === true && r1.source === 'categories' && r1.reason === '套装只读');
      const r2 = ccm.resolveReadOnly({ key: 'skill' }, { read_only: true, read_only_reason: 'editor 原因' });
      ok('resolveReadOnly：categories 缺字段 → 回退 editor（source=editor）', r2.readOnly === true && r2.source === 'editor' && r2.reason === 'editor 原因');
      const r3 = ccm.resolveReadOnly({ key: 'skill' }, { read_only: false });
      ok('resolveReadOnly：两处都 false → 可写', r3.readOnly === false && r3.source === 'editor');
      const r4 = ccm.resolveReadOnly(null, null);
      ok('resolveReadOnly：都缺 → 按可写（不误伤）', r4.readOnly === false && r4.source === 'none' && r4.reason === '');

      // 1.5 只读详情字段
      const roEditor = { groups: [{ name: '基础', fields: [{ key: 'min_dc', label: '最小 DC', pairLead: true, pair: 'max_dc' }, { key: 'max_dc', label: '最大 DC' }, { key: 'note', label: '备注' }] }] };
      const groups = ccm.readOnlyFieldGroups(roEditor, { min_dc: 3, max_dc: 5 });
      ok('readOnlyFieldGroups：成对上下限合并一行、尾字段不重复、空值显式 —', groups.length === 1 && groups[0].items.length === 2 && groups[0].items[0].value === '3 – 5' && groups[0].items[1].value === '—', JSON.stringify(groups));
      ok('readOnlyFieldGroups：无 editor 安全返回空', eq(ccm.readOnlyFieldGroups(null, {}), []));

      // 1.6 视图 / URL / 空态
      ok('pickView：URL 优先', ccm.pickView('table', 'card') === 'table');
      ok('pickView：URL 无值用记住的选择', ccm.pickView('', 'table') === 'table');
      ok('pickView：都非法回退默认卡片', ccm.pickView('weird', 'bad') === 'card' && ccm.pickView('', '', 'table') === 'table');
      ok('catalogListQuery：q 去空白 / page>1 写 URL / view=card 不写 / detail 写', eq(ccm.catalogListQuery({ q: ' 木剑 ', page: 2, view: 'table', detail: 'ast_1' }), { view: 'table', q: '木剑', page: '2', detail: 'ast_1' }));
      ok('catalogListQuery：默认视图与第 1 页不写进 URL', eq(ccm.catalogListQuery({ q: '', page: 1, view: 'card', detail: '' }), {}));
      const e1 = ccm.catalogEmptyText({ q: 'abc' });
      const e2 = ccm.catalogEmptyText({ q: '' });
      ok('catalogEmptyText：搜索无结果与暂无数据文案区分', e1.title.includes('没有匹配') && e1.hint.includes('abc') && e2.title.includes('暂无数据') && e2.hint.includes('导入与备份'));
    }

    // ─────────────────────────────────────────────────────────────
    console.log('\n[2] mini express：/api/categories + /api/categories/:key/editor 只读元数据（TC-31-03 后端口径）');
    let cats = [];
    let editors = {};
    {
      const res = await get('/api/categories');
      cats = Array.isArray(res.data) ? res.data : [];
      ok('GET /api/categories 200 且返回 33 分类', res.status === 200 && res.success === true && cats.length === 33, `实际 ${cats.length}`);
      ok('分类行含 key / name / asset_count', cats.every((c) => c && c.key && c.name && c.asset_count !== undefined));

      let boolCount = 0;
      for (const c of cats) {
        const er = await get(`/api/categories/${encodeURIComponent(c.key)}/editor`);
        const d = er.data || {};
        if (typeof d.read_only === 'boolean') boolCount++;
        editors[c.key] = { read_only: d.read_only === true, read_only_reason: String(d.read_only_reason || '') };
      }
      ok('33 个分类的 editor 均返回布尔 read_only', boolCount === 33, `实际 ${boolCount}`);

      const readonlyKeys = Object.keys(editors).filter((k) => editors[k].read_only).sort();
      ok('7 个指定只读分类全部 read_only=true（5 R 层 + equip_set + monster）', READONLY_7.every((k) => readonlyKeys.includes(k)), `实际 ${JSON.stringify(readonlyKeys)}`);
      ok('只读分类都带非空 read_only_reason', readonlyKeys.every((k) => editors[k].read_only_reason.length > 5), JSON.stringify(readonlyKeys.filter((k) => editors[k].read_only_reason.length <= 5)));
      ok('可写样本 read_only=false（新建/编辑入口保留）', WRITABLE_SAMPLES.every((k) => editors[k] && editors[k].read_only === false), JSON.stringify(WRITABLE_SAMPLES.filter((k) => !editors[k] || editors[k].read_only !== false)));

      // 与后端 blocked 口径一致：read_only=true 的集合 == READONLY_BROWSE ∪ READONLY_CATEGORIES
      const pubSet = Array.from(new Set([...Object.keys(pubMod.READONLY_BROWSE || {}), ...(pubMod.READONLY_CATEGORIES || [])])).sort();
      ok('read_only 集合与后端 publisher.READONLY_BROWSE ∪ READONLY_CATEGORIES 完全一致', eq(readonlyKeys, pubSet), JSON.stringify({ readonlyKeys, pubSet }));
      ok('monster 的只读原因是准确说明（非笼统「.tres 都不支持」）', editors.monster.read_only_reason.includes('怪物') && editors.monster.read_only_reason.includes('只读') && !editors.monster.read_only_reason.includes('都不支持'), editors.monster.read_only_reason);
      ok('equip_set 的只读原因指向 set_bonuses.json 只读登记', editors.equip_set.read_only_reason.includes('set_bonuses.json') && editors.equip_set.read_only_reason.includes('只读'));

      // 前端判定口径逐类一致（categories 行缺失 read_only 时回退 editor）
      const apiHasField = cats.some((c) => Object.prototype.hasOwnProperty.call(c, 'read_only'));
      let mismatch = [];
      for (const c of cats) {
        const info = ccm.resolveReadOnly(c, editors[c.key]);
        if (info.readOnly !== editors[c.key].read_only) mismatch.push(c.key);
        if (info.readOnly && info.reason !== editors[c.key].read_only_reason) mismatch.push(c.key + ':reason');
      }
      ok('resolveReadOnly 对 33 分类逐类与后端 read_only 字段一致（categories 有无该字段都成立）', mismatch.length === 0, `${JSON.stringify(mismatch)} apiHasField=${apiHasField}`);

      // 模拟 /api/categories 直接带 read_only 的形态（服务端补齐字段后的口径）
      const catsWithField = cats.map((c) => ({ ...c, read_only: editors[c.key].read_only, read_only_reason: editors[c.key].read_only_reason }));
      ok('categories 带 read_only 字段时：只读清单相同', eq(ccm.readOnlyCategoryKeys(catsWithField), readonlyKeys));
      ok('categories 带 read_only 字段时：resolveReadOnly 走 categories 分支', catsWithField.every((c) => ccm.resolveReadOnly(c, null).source === 'categories' && ccm.resolveReadOnly(c, null).readOnly === editors[c.key].read_only));
      ok('当前 /api/categories 是否已带 read_only 字段（信息记录）', true, `apiHasField=${apiHasField}`);
    }

    // ─────────────────────────────────────────────────────────────
    console.log('\n[3] 前端源码接线：CatalogList 卡片/表格双视图 + 只读入口收敛（TC-31-02/03/04）');
    {
      const list = readWeb('views', 'CatalogList.vue');
      const detailPage = readWeb('views', 'CatalogDetail.vue');
      const objEd = readWeb('components', 'ObjectEditor.vue');
      const createDlg = readWeb('components', 'AssetCreateDialog.vue');
      const model = readWeb('lib', 'catalogCardModel.js');

      // 3.1 卡片/表格双视图
      ok('CatalogList 复用 CardGrid / DetailDialog / ObjectEditor / RefPanel / PreviewImage', includesAll(list, ['CardGrid', 'DetailDialog', 'ObjectEditor', 'RefPanel', 'PreviewImage']));
      ok('CatalogList 引入 catalogCardModel 纯函数', includesAll(list, ['catalogCard', 'catalogImage', 'resolveReadOnly', 'readOnlyFieldGroups', 'pickView', 'catalogListQuery', 'catalogEmptyText']));
      ok('CatalogList 有卡片/表格视图切换并记住选择（localStorage + URL ?view=）', list.includes('v-model="view"') && list.includes('VIEW_STORAGE_KEY') && list.includes('localStorage.setItem') && list.includes('pickView(route.query.view'));
      ok('CatalogList 卡片视图渲染 CardGrid 并传 cards/分页/空态', list.includes('<CardGrid') && includesAll(list, [':items="cards"', ':total="total"', ':page="page"', ':empty-text="emptyText"', ':empty-hint="emptyHint"']));
      ok('CatalogList 保留表格视图与 el-pagination 分页', list.includes('<el-table') && list.includes('<el-pagination') && list.includes('v-if="view === \'card\'"') && list.includes('<template v-else>'));
      ok('CatalogList 保留 /assets 查询参数（category/q/page/limit/columns/filter 不倒退）', includesAll(list, ["api('/assets' + qs({", 'category: activeCat.value', 'q: q.value', 'page: page.value', 'limit: limit.value', 'columns: columns.value.map', 'filter: Object.keys(filter).length']));
      ok('CatalogList 保留筛选（filters 枚举下拉）与成就 8 表页签', includesAll(list, ['v-for="f in filters"', 'ACHIEVEMENT_CATEGORIES', 'el-tabs', 'achTabs', 'isAchievement']));
      ok('CatalogList 搜索/分页写回 URL（catalogListQuery）', list.includes('catalogListQuery({') && list.includes('router.replace'));

      // 3.2 只读入口收敛（CatalogList）
      ok('CatalogList 新建按钮按 read_only 隐藏', list.includes('<el-button v-if="!readOnlyInfo.readOnly" size="small" type="success" @click="createOpen = true">新建</el-button>'));
      ok('CatalogList 显示「只读浏览」徽标与原因提示', list.includes('只读浏览') && list.includes('readOnlyInfo.reason') && list.includes('el-alert') && list.includes('只读分类不提供新建 / 编辑 / 保存入口'));
      ok('CatalogList 只读分类不挂载 AssetCreateDialog', list.includes('<AssetCreateDialog v-if="!readOnlyInfo.readOnly"'));
      ok('CatalogList 只读判定走 resolveReadOnly(categories 行, editor)（动态字段）', list.includes('resolveReadOnly(catMetaOf(activeCat.value), editor.value)') && list.includes("api('/categories')"));
      ok('CatalogList 只读分类不渲染可写 ObjectEditor（v-if="!detailReadOnly.readOnly"）', list.includes('<ObjectEditor') && list.includes('v-if="!detailReadOnly.readOnly"') && list.includes('只读详情'));
      ok('CatalogList 只读分类展示只读字段（readOnlyGroups）', list.includes('readOnlyGroups') && list.includes('readOnlyFieldGroups('));
      ok('CatalogList 详情大弹窗 publishable 恒为 false（与 DetailDialog 口径一致）', list.includes(':publishable="false"') && !list.includes(':publishable="true"'));
      ok('CatalogList 可写分类底部只有「去发布」两步入口（/system/publish?asset=）', list.includes("path: '/system/publish'") && list.includes('query: { asset: id }') && list.includes('去发布（写回源文件）'));
      ok('CatalogList 只读分类无保存/发布按钮（footer 按 readOnly 分支）', list.includes('<el-button v-if="!detailReadOnly.readOnly" type="primary"') && list.includes('只读分类：无保存 / 发布入口'));
      ok('CatalogList 详情走大弹窗 + ?detail= 深链（读 query 并回写）', list.includes("watch(() => route.query.detail") && list.includes('openDetailFromQuery') && list.includes('detail: dialogOpen.value ? detailId.value : \'\''));
      ok('CatalogList 关闭弹窗清理 query（回到原列表位置）', list.includes('function onDialogClose()') && list.includes("detailId.value = ''") && list.includes('applyUrl();'));
      ok('CatalogList 保存草稿后刷新详情与列表（PUT 草稿仍由 ObjectEditor 发起）', list.includes('function onDetailSaved()') && list.includes('loadDetail(detailId.value)') && list.includes('load();'));
      ok('CatalogList 表格行点击进大弹窗（不再跳独立详情页）', list.includes('@row-click="(row) => openDetail(row)"') && list.includes('@open="openDetail"'));
      ok('CatalogList openDetail 兼容卡片（asset_id）与表格行（id）两种入参', list.includes('row && (row.id || row.asset_id)') && list.includes("api(`/assets/${id}`)"));

      // 3.3 CatalogDetail（/catalog/:cat/:id 深链页）
      ok('CatalogDetail 只读分类不挂可写 ObjectEditor', detailPage.includes('<ObjectEditor :asset="asset" :read-only="false"') && detailPage.includes('v-if="!readOnlyInfo.readOnly"') && detailPage.includes('只读字段（只读分类，不提供编辑）'));
      ok('CatalogDetail 只读分类隐藏删除等写入口', detailPage.includes('<DeleteAsset v-if="!readOnlyInfo.readOnly"'));
      ok('CatalogDetail 只读分类展示原因 + 只读字段 + 完整 JSON', includesAll(detailPage, ['只读浏览', 'readOnlyInfo.reason', 'readOnlyFieldGroups', '完整 JSON', 'openRaw']));
      ok('CatalogDetail 只读判定动态读 read_only（categories 优先，editor 回退）', detailPage.includes("api('/categories')") && detailPage.includes('/editor') && detailPage.includes('resolveReadOnly(catMeta, editorMeta.value)'));
      ok('CatalogDetail 可写分类保留 ObjectEditor + DialogueEntriesEditor + RefPanel', includesAll(detailPage, ['DialogueEntriesEditor', 'RefPanel', 'onSaved']));

      // 3.4 ObjectEditor readOnly 兜底
      ok('ObjectEditor 新增 readOnly / readOnlyReason props', objEd.includes('readOnly: { type: Boolean, default: false }') && objEd.includes('readOnlyReason: { type: String, default: \'\' }'));
      ok('ObjectEditor 只读时提示原因并禁用表单', objEd.includes(':disabled="isReadOnly"') && objEd.includes('只读分类：${roReason}') && objEd.includes('不会发出任何写请求'));
      ok('ObjectEditor 只读时隐藏保存按钮', objEd.includes('<el-button v-if="!isReadOnly" type="primary" :loading="saving" @click="save">保存（草稿）</el-button>'));
      const guardIdx = objEd.indexOf('if (isReadOnly.value) { ElMessage.warning(roReason.value); return; }');
      const putIdx = objEd.indexOf('saveWithRename({');
      ok('ObjectEditor save() 先拦截只读再走 PUT（拦截在写请求之前）', guardIdx > 0 && putIdx > 0 && guardIdx < putIdx);
      ok('ObjectEditor 只读时不发重名检查请求（check-name）', objEd.includes('if (isReadOnly.value || !nv)'));

      // 3.5 AssetCreateDialog 只读禁止提交
      ok('AssetCreateDialog 只读时禁用创建按钮', createDlg.includes(':loading="saving" :disabled="isReadOnly" @click="save">创建（草稿）'));
      ok('AssetCreateDialog 只读时禁用表单并提示原因', createDlg.includes(':disabled="isReadOnly"') && createDlg.includes('只读分类：${readOnlyReason}') && createDlg.includes('不允许新建'));
      const createGuard = createDlg.indexOf('if (isReadOnly.value) { saveError.value = readOnlyReason.value; return; }');
      const postIdx = createDlg.indexOf("api('/assets', { method: 'POST', body })");
      ok('AssetCreateDialog save() 先拦截只读再 POST（不会发出新建请求）', createGuard > 0 && postIdx > 0 && createGuard < postIdx);
      ok('AssetCreateDialog 只读判定读 editor.read_only 字段', createDlg.includes("editor.value && editor.value.read_only === true"));

      // 3.6 不硬编码只读分类清单
      const noHardcode = ['equip_set', 'original_dialog_page', 'original_map_link', 'original_safe_zone'];
      const noHardcodeVue = [...noHardcode, 'original_npc', 'original_map', "'monster'", 'READONLY_CATEGORIES', 'READONLY_PUBLISH_CATEGORIES'];
      ok('4 个页面/组件不出现只读分类清单字面量', [list, detailPage, objEd, createDlg].every((s) => noHardcodeVue.every((k) => !s.includes(k))));
      ok('catalogCardModel 不含只读分类清单（仅缺图原因表含分类名）', noHardcode.every((k) => !model.includes(k)) && !model.includes('READONLY_CATEGORIES') && !model.includes('readOnlyCategories = ['));
    }

    // ─────────────────────────────────────────────────────────────
    console.log('\n[4] 交接文件与测试用例覆盖（TC-31-05）');
    {
      const handoff = readDoc('交接-P2-M到C.md');
      ok('docs/交接-P2-M到C.md 存在且含 AB-PLAN-31 / run_all 建议断言', handoff.includes('AB-PLAN-31') && handoff.includes('run_all.mjs') && /建议[\s\S]{0,20}断言/.test(handoff));
      ok('交接文件记录只读分类口径（read_only 字段 / 7 个 + 额外）', handoff.includes('read_only') && handoff.includes('equip_set') && handoff.includes('monster'));
      ok('交接文件记录测试命令与端口 5288', handoff.includes('catalog_cards_readonly.test.mjs') && handoff.includes('5288'));
    }

    console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
    if (fail) process.exitCode = 1;
    else console.log('全部 M 段（通用分类页卡片化 + 只读入口收敛）断言通过');
  } finally {
    try { srv.close(); } catch { /* noop */ }
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* noop */ }
  }
}

main().catch((e) => {
  console.error('catalog_cards_readonly.test 异常：', e && e.stack ? e.stack : e);
  process.exit(1);
});
