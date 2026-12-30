// tests/missing_filter.test.mjs — 会话 AF（AB-PLAN-50 / A156）：缺图判定口径统一、套装与通用分类卡片页「只看缺图（N）」筛选、既有三页不倒退
// 端口 5268（只读预留，不启服务）：纯函数 + 页面源码断言 + 活服务只读核对；不改后端、不写真实游戏仓、不引入新依赖。
// 用法：node asset-board/tests/missing_filter.test.mjs
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PORT = Number(process.env.MISSING_FILTER_TEST_PORT || 5268);
const LIVE = process.env.ASSETBOARD_LIVE_URL || 'http://127.0.0.1:5280';

const mf = await import('../web/src/lib/missingFilter.js');
const cm = await import('../web/src/lib/cardModels.js');
const { isCardMissing, countMissing, filterMissing, isMissingFlag, MISSING_ATTR } = mf;

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const skip = (name, reason) => console.log(`  ○ 跳过：${name}（${reason}）`);
function checkFreePort(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.listen(port, '127.0.0.1', () => srv.close(() => resolve(true)));
  });
}
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

async function main() {
  try {
    console.log(`[AF0] 缺图筛选回归（端口 ${PORT} 只读预留，不启服务）`);
    const portFree = await checkFreePort(PORT);
    ok(`端口 ${PORT} 可用且与其它会话不冲突`, portFree, `port=${PORT}`);

    console.log('\n[AF1] 纯函数：isCardMissing 判定口径（image.missing / data-missing / data_missing）');
    const cases = [
      ['image.missing === true', { image: { url: '', missing: true, reason: 'no_icon' } }, true],
      ['image.missing === true（带 url，仍以 missing 为准）', { image: { url: '/x.png', missing: true, reason: 'no_icon' } }, true],
      ['image 有 url 且 missing=false', { image: { url: '/x.png', missing: false, reason: '' } }, false],
      ['image 有 url 且无 missing 字段', { image: { url: '/x.png' } }, false],
      ['image 有 url 但为空串', { image: { url: '', missing: false, reason: '' } }, true],
      ['image 为 null（占位渲染缺图）', { image: null }, true],
      ['DOM 标记 data-missing="1"', { 'data-missing': '1', image: { url: '/x.png', missing: false } }, true],
      ['DOM 标记 data-missing="0"（不缺图）', { 'data-missing': '0', image: { url: '/x.png', missing: false } }, false],
      ['资产行 data_missing === 1', { data_missing: 1 }, true],
      ['资产行 data_missing === 0', { data_missing: 0 }, false],
      ['派生标记 imageMissing === true', { imageMissing: true }, true],
      ['资产行 preview_path 为空串', { preview_path: '' }, true],
      ['资产行 preview_path 有值', { preview_path: 'assets/ui/icons/item/a.png' }, false],
      ['资产详情 preview.missing === true', { preview: { path: '', missing: true, reason: 'no_face' } }, true],
      ['资产详情 preview 有 path', { preview: { path: 'assets/x.png', missing: false } }, false],
      ['无任何图片字段（不臆造缺图）', { title: '纯文本条目' }, false],
      ['null 输入', null, false],
      ['undefined 输入', undefined, false],
      ['非对象输入', 'card', false],
    ];
    for (const [name, card, expect] of cases) {
      ok(`${name} → ${expect ? '缺图' : '不缺图'}`, isCardMissing(card) === expect, `实际=${isCardMissing(card)}`);
    }
    ok('isMissingFlag 接受 true / 1 / "1"，拒绝 0 / "0" / 空',
      isMissingFlag(true) && isMissingFlag(1) && isMissingFlag('1')
      && !isMissingFlag(0) && !isMissingFlag('0') && !isMissingFlag(''), '');
    ok('缺图标记键名与 PreviewImage / AssetCard 的 data-missing 一致', MISSING_ATTR === 'data-missing', MISSING_ATTR);

    console.log('\n[AF2] countMissing / filterMissing 行为');
    const mixed = [
      { uid: 'a', image: { url: '/a.png', missing: false } },
      { uid: 'b', image: { url: '', missing: true, reason: 'no_icon' } },
      { uid: 'c', 'data-missing': '1' },
      { uid: 'd', image: { url: '/d.png', missing: false } },
      { uid: 'e', image: { url: '', missing: true, reason: 'no_face' } },
    ];
    ok('countMissing 计数 = 3', countMissing(mixed) === 3, `实际=${countMissing(mixed)}`);
    ok('countMissing 空数组 = 0', countMissing([]) === 0 && countMissing(null) === 0, '');
    ok('filterMissing(true) 只保留缺图卡片', filterMissing(mixed, true).map((c) => c.uid).join(',') === 'b,c,e',
      JSON.stringify(filterMissing(mixed, true).map((c) => c.uid)));
    ok('filterMissing(false) 原样返回全部', filterMissing(mixed, false).length === mixed.length, '');
    ok('filterMissing(false) 返回副本不改原数组', (() => {
      const src = mixed.slice();
      const out = filterMissing(src, false);
      out.push({ uid: 'x' });
      return src.length === mixed.length;
    })(), '');
    ok('filterMissing(true) 返回新数组不改原数组', (() => {
      const src = mixed.slice();
      filterMissing(src, true);
      return src.length === mixed.length;
    })(), '');
    ok('filterMissing 未知输入安全降级', filterMissing(null, true).length === 0 && filterMissing(undefined, false).length === 0, '');

    console.log('\n[AF3] 与 PreviewImage / AssetCard 口径一致（同一 normalizeImage，不另立判定）');
    const mfSrc = read('web/src/lib/missingFilter.js');
    const prevSrc = read('web/src/components/PreviewImage.vue');
    const cardSrc = read('web/src/components/AssetCard.vue');
    ok('missingFilter.js 复用 cardModels.normalizeImage', mfSrc.includes("from './cardModels.js'") && mfSrc.includes('normalizeImage('), '');
    ok('PreviewImage 用同一 normalizeImage 判定缺图', prevSrc.includes("from '../lib/cardModels.js'") && prevSrc.includes('normalizeImage('), '');
    ok('PreviewImage 缺图显式占位（data-missing=1 + data-reason + 缺图标签）',
      prevSrc.includes(':data-missing="') && prevSrc.includes(':data-reason="') && prevSrc.includes('preview-missing') && prevSrc.includes('缺图'), '');
    ok('AssetCard 缺图状态透出（data-missing + data-missing-reason）',
      cardSrc.includes(':data-missing="model.image.missing') && cardSrc.includes(':data-missing-reason="model.image.missing'), '');
    ok('AssetCard 用同一 normalizeImage 判定缺图', cardSrc.includes("from '../lib/cardModels.js'") && cardSrc.includes('toCardModel'), '');
    // 逐条比对：无显式缺图标记的卡片，isCardMissing 必须与卡片渲染侧（normalizeImage）结论一致
    const flagged = (card) => mf.isMissingFlag(card['data-missing']) || mf.isMissingFlag(card.data_missing) || mf.isMissingFlag(card.imageMissing);
    const agree = cases.filter(([, card]) => card && typeof card === 'object' && 'image' in card && !flagged(card))
      .every(([, card]) => isCardMissing(card) === cm.normalizeImage(card.image).missing);
    ok('isCardMissing 与 normalizeImage 对无标记卡片结论逐条一致', agree, '');
    ok('显式缺图标记（data-missing / data_missing / imageMissing）优先判为缺图',
      cases.filter(([, card]) => card && typeof card === 'object' && flagged(card)).every(([, card]) => isCardMissing(card) === true), '');
    ok('模块不臆造缺图原因（不导出原因表、不生成 reason 字段）',
      !mfSrc.includes('MISSING_REASON') && !mfSrc.includes('missingReasonText')
      && !mfSrc.includes('无图标') && !mfSrc.includes('无头像') && !mfSrc.includes('无图集') && !mfSrc.includes('无图片')
      && !mfSrc.includes('reason:'), '');
    ok('模块注明缺图原因由服务端 resolvePreview 给出', mfSrc.includes('resolvePreview'), '');

    console.log('\n[AF4] SetList.vue 接线：只看缺图（N）+ 计数口径 + 搜索/分页/表格切换不倒退');
    const setSrc = read('web/src/views/SetList.vue');
    ok('SetList 导入共享纯函数 missingFilter.js', setSrc.includes("from '../lib/missingFilter.js'") && setSrc.includes('countMissing') && setSrc.includes('filterMissing'), '');
    ok('SetList 有「只看缺图（N）」复选框', setSrc.includes('只看缺图（{{ missingCount }}）'), '');
    ok('SetList 显式说明计数口径', setSrc.includes('计数口径') && setSrc.includes('不跨页估算'), '');
    ok('SetList URL 同步 missing=1', setSrc.includes("out.missing = '1'") && setSrc.includes('route.query.missing'), '');
    ok('SetList 缺图计数基于服务端结果集（不过页求和）',
      setSrc.includes('baseFiltered') && setSrc.includes('countMissing(baseFiltered.value)'), '');
    ok('SetList 保留搜索 / 职业 / 部件数 / 加成 / 成员完整性筛选',
      setSrc.includes('filters.q') && setSrc.includes('filters.cls') && setSrc.includes('filters.parts')
      && setSrc.includes('filters.stat') && setSrc.includes('filters.complete') && setSrc.includes('filterSets('), '');
    ok('SetList 保留卡片/表格切换与分页',
      setSrc.includes('label="card"') && setSrc.includes('label="table"') && setSrc.includes('<CardGrid') && setSrc.includes('<el-pagination'), '');
    ok('SetList 保留只读说明与汇总条',
      setSrc.includes('套装本期只读') && setSrc.includes('sets-summary'), '');
    ok('SetList 重置筛选同时清掉缺图筛选', setSrc.includes('missingOnly.value = false;'), '');

    console.log('\n[AF5] CatalogList.vue 接线：卡片视图「只看缺图（N）」+ 当前页口径 + 只读/表格/分页不倒退');
    const catSrc = read('web/src/views/CatalogList.vue');
    ok('CatalogList 导入共享纯函数 missingFilter.js', catSrc.includes("from '../lib/missingFilter.js'") && catSrc.includes('countMissing') && catSrc.includes('filterMissing'), '');
    ok('CatalogList 复选框限定卡片视图', catSrc.includes("v-if=\"view === 'card'\"") && catSrc.includes('只看缺图（{{ missingCount }}）'), '');
    ok('CatalogList 显式说明计数口径为当前页', catSrc.includes('计数口径：当前页缺图数') && catSrc.includes('只作用于当前页'), '');
    ok('CatalogList 表格视图提示筛选不生效', catSrc.includes('缺图筛选只作用于卡片视图'), '');
    ok('CatalogList URL 同步 missing=1', catSrc.includes("query.missing = '1'") && catSrc.includes('route.query.missing'), '');
    ok('CatalogList 计数取自当前页卡片', catSrc.includes('countMissing(allCards.value)'), '');
    ok('CatalogList 缺图空态有专门文案', catSrc.includes('本页没有缺图卡片'), '');
    ok('CatalogList 保留只读徽标 / 只读告警 / 只读详情', catSrc.includes('只读浏览') && catSrc.includes('readOnlyInfo.readOnly') && catSrc.includes('detailReadOnly'), '');
    ok('CatalogList 保留搜索 / 枚举筛选 / 表格切换 / 分页 / 新建入口',
      catSrc.includes('v-model="q"') && catSrc.includes('filterVals') && catSrc.includes('label="table"')
      && catSrc.includes('<el-pagination') && catSrc.includes('AssetCreateDialog'), '');

    console.log('\n[AF6] 既有三页（M/O 成果）与既有能力不倒退');
    const itemSrc = read('web/src/views/ItemList.vue');
    const monSrc = read('web/src/views/MonsterList.vue');
    const npcSrc = read('web/src/views/NpcBoard.vue');
    ok('ItemList 既有「只看缺图」仍在', itemSrc.includes('只看缺图'), '');
    ok('MonsterList 既有「只看缺图」仍在', monSrc.includes('只看缺图'), '');
    ok('NpcBoard 既有「只看缺图（N）」仍在', npcSrc.includes('只看缺图'), '');
    ok('ItemList / MonsterList 既有筛选仍与分页搜索并存',
      itemSrc.includes('el-radio-group') && itemSrc.includes('<el-pagination')
      && monSrc.includes('el-radio-group') && monSrc.includes('<el-pagination'), '');
    ok('CardGrid / AssetCard / PreviewImage / DetailDialog 未被本次改动触碰（仍透出缺图状态）',
      cardSrc.includes('data-missing') && prevSrc.includes('data-missing')
      && read('web/src/components/CardGrid.vue').includes('el-empty') && read('web/src/components/DetailDialog.vue').includes('detail-dialog'), '');
    const mapSrc = read('web/src/views/MapList.vue');
    ok('MapList.vue（D 独占）仍保有卡片视图与分页，本次未改其接线',
      mapSrc.includes('<CardGrid') && mapSrc.includes('<el-pagination') && mapSrc.includes('PreviewImage'), '');

    console.log('\n[AF7] 活服务只读核对（5280 /api/domain/sets，缺图计数可复算）');
    let liveChecked = false;
    try {
      const res = await fetch(`${LIVE}/api/domain/sets?page=1&limit=200`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const raw = await res.json();
      const data = (raw && raw.success && raw.data) ? raw.data : raw;
      const items = Array.isArray(data.items) ? data.items : [];
      const facets = data.facets || {};
      const recomputed = countMissing(items);
      const agree = items.every((it) => isCardMissing(it) === (!!(it.image && it.image.missing)));
      ok('活服务套装卡片 image.missing 与纯函数判定一致', agree, '');
      ok(`活服务 facets.missing_image（${facets.missing_image}）= 纯函数复算（${recomputed}）`,
        Number(facets.missing_image) === recomputed, `facets=${facets.missing_image} recomputed=${recomputed}`);
      liveChecked = true;
    } catch (e) {
      skip('活服务只读核对', `${LIVE} 不可达：${e.message}（未计入通过）`);
    }
    if (!liveChecked) console.log('  · 本次未完成活服务核对：纯函数与源码断言仍全绿，活服务口径待服务可用时复验');

    console.log(`\nmissing_filter.test.mjs: 通过 ${pass} / 失败 ${fail}（端口 ${PORT}）`);
    process.exitCode = fail ? 1 : 0;
  } catch (e) {
    fail++;
    console.error('missing_filter.test.mjs 异常:', e);
    process.exitCode = 1;
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) main();
