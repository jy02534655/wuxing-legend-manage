// tests/card_shell.test.mjs — AB-PLAN-42 / A148（会话 X）：卡片 / 大弹窗共用基座一致性回归
// 覆盖：组件纯逻辑（从 SFC 普通 <script> 块直接 import）+ 源码契约 + 各业务页接线断言。
// 不占端口（分工指定 5276，实际不绑定端口）：纯模块 import + 源码断言。
// 用法：node asset-board/tests/card_shell.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB = path.join(ROOT, 'web', 'src');
const DOCS = path.resolve(ROOT, '..', 'docs');
const read = (...p) => fs.readFileSync(path.join(WEB, ...p), 'utf8');
const exists = (...p) => fs.existsSync(path.join(WEB, ...p));

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const includesAll = (src, arr) => arr.every((x) => src.includes(x));

// 取出 SFC 的普通 <script> 块（不含 <script setup>），以 data: URL 作为 ES 模块 import
function plainScript(src) {
  const m = src.match(/<script>([\s\S]*?)<\/script>/);
  return m ? m[1] : '';
}
async function importPlain(src) {
  const code = plainScript(src);
  if (!code.trim()) throw new Error('未找到普通 <script> 块');
  return import('data:text/javascript;charset=utf-8,' + encodeURIComponent(code));
}

async function main() {
  // ─── 1. DetailDialog 纯逻辑（深链 query 读写 / 焦点可恢复性）───
  console.log('\n[1] DetailDialog 纯逻辑');
  {
    const dd = await importPlain(read('components', 'DetailDialog.vue'));
    ok('深链参数键为 detail', dd.DETAIL_QUERY_KEY === 'detail');
    const parsed = dd.splitHashQuery('#/items?detail=ri%3A1&page=2');
    ok('splitHashQuery 解析 hash 路由 query', parsed.path === '#/items' && parsed.params.detail === 'ri:1' && parsed.params.page === '2');
    ok('splitHashQuery 无 query 时返回空参数', eq(dd.splitHashQuery('#/items'), { path: '#/items', params: {} }));
    ok('splitHashQuery 空串安全', eq(dd.splitHashQuery(''), { path: '', params: {} }));
    ok('splitHashQuery 容忍非法百分号编码', dd.splitHashQuery('#/x?a=%E0%A4%A').params.a === '%E0%A4%A');
    ok('setHashQueryParam 追加参数并保留原参数', dd.setHashQueryParam('#/items?page=2', 'detail', 'ri:1') === '#/items?page=2&detail=ri%3A1');
    ok('setHashQueryParam 删除参数', dd.setHashQueryParam('#/items?page=2&detail=ri%3A1', 'detail', null) === '#/items?page=2');
    ok('setHashQueryParam 删完最后参数不留 ?', dd.setHashQueryParam('#/items?detail=ri%3A1', 'detail', null) === '#/items');
    ok('setHashQueryParam 空串视为删除', dd.setHashQueryParam('#/items?detail=ri%3A1', 'detail', '') === '#/items');
    ok('setHashQueryParam 无 query 时写入', dd.setHashQueryParam('#/items', 'detail', 'x') === '#/items?detail=x');
    ok('canRestoreFocus 拒绝空 / 不可聚焦元素', dd.canRestoreFocus(null) === false && dd.canRestoreFocus({}) === false);
    ok('canRestoreFocus 接受可聚焦元素', dd.canRestoreFocus({ focus() {} }) === true);
    ok('canRestoreFocus 拒绝已卸载节点', dd.canRestoreFocus({ focus() {}, isConnected: false }) === false);
  }

  // ─── 2. CardGrid 纯逻辑（分页滚动位置记忆）───
  console.log('\n[2] CardGrid 纯逻辑');
  {
    const cg = await importPlain(read('components', 'CardGrid.vue'));
    ok('cardScrollKey 按路由 + 页码分键', cg.cardScrollKey('/items', 2) === 'cardgrid:scroll:/items:p2');
    ok('cardScrollKey 页码缺省归一到 1', cg.cardScrollKey('/items', 0) === 'cardgrid:scroll:/items:p1' && cg.cardScrollKey('/items') === 'cardgrid:scroll:/items:p1');
    const store = new Map();
    const fake = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, v),
    };
    ok('readScroll 无记录返回 0', cg.readScroll(fake, 'k') === 0);
    cg.writeScroll(fake, 'k', 42);
    ok('writeScroll / readScroll 往返一致', cg.readScroll(fake, 'k') === 42 && store.get('k') === '42');
    cg.writeScroll(fake, 'z', 'abc');
    ok('writeScroll 非法数值归一到 0', cg.readScroll(fake, 'z') === 0);
    ok('readScroll 容忍存储异常', cg.readScroll({ getItem() { throw new Error('x'); } }, 'k') === 0);
    ok('writeScroll 容忍存储异常', (() => { cg.writeScroll({ setItem() { throw new Error('x'); } }, 'k', 1); return true; })());
  }

  // ─── 3. PreviewImage 纯逻辑（缺图原因文案）───
  console.log('\n[3] PreviewImage 纯逻辑');
  {
    const pi = await importPlain(read('components', 'PreviewImage.vue'));
    ok('缺图原因覆盖 5 种 reason', eq(Object.keys(pi.MISSING_REASON_TEXT), ['no_icon', 'no_face', 'no_atlas', 'no_image', 'load_error']));
    ok('missingReasonText 映射已知原因', pi.missingReasonText('no_icon') === '无图标' && pi.missingReasonText('load_error') === '图片加载失败');
    ok('missingReasonText 未知原因原样返回', pi.missingReasonText('weird') === 'weird');
    ok('missingReasonText 空原因回落到无图片', pi.missingReasonText('') === '无图片');
  }

  // ─── 4. DetailDialog 源码契约（X-1）───
  console.log('\n[4] DetailDialog 契约（ESC / 焦点 / 滚动 / 深链 / footer）');
  {
    const dlg = read('components', 'DetailDialog.vue');
    ok('ESC 关闭统一走 before-close 钩子', dlg.includes(':close-on-press-escape="true"') && dlg.includes(':before-close="onBeforeClose"'));
    ok('ESC / ✕ / 关闭按钮同一条 requestClose 路径', includesAll(dlg, ['async function requestClose()', 'function onBeforeClose(done)', 'ElMessageBox.confirm']));
    ok('未保存时取消确认则不关闭', dlg.includes('return false;') && dlg.includes('if (proceed'));
    ok('打开时记录焦点元素', dlg.includes('document.activeElement') && dlg.includes('openerEl'));
    ok('关闭后恢复焦点且不跳动页面', dlg.includes('target.focus({ preventScroll: true })'));
    ok('打开时记录页面滚动位置', includesAll(dlg, ["document.querySelector('.content')", 'savedScroll', 'scrollTop']));
    ok('关闭后恢复页面滚动位置', dlg.includes('savedScroll.el.scrollTop = savedScroll.top'));
    ok('深链 ?detail= 走 history API（不引 vue-router）', includesAll(dlg, ['DETAIL_QUERY_KEY', 'history.replaceState', 'setHashQueryParam']) && !dlg.includes("from 'vue-router'") && !dlg.includes('from \"vue-router\"'));
    ok('基座不接管页面路由（保持 ui_cards 既有断言口径）', !dlg.includes('useRouter') && !dlg.includes('route.query'));
    ok('关闭清理深链按「路径 + 值」比对', includesAll(dlg, ['function clearDeepLink()', 'parsed.path !== deepLinkPath', 'parsed.params[DETAIL_QUERY_KEY] !== deepLinkParam']));
    ok('页签切换保留弹窗内部滚动位置', includesAll(dlg, ['tabScroll', 'saveTabScroll', 'restoreTabScroll']));
    ok('footer 按 publishable 显示「保存并发布」', dlg.includes('v-if="publishable"') && dlg.includes('保存并发布'));
    ok('头部自绘 + el-tabs + footer 插槽结构保留', includesAll(dlg, ['ad-head', 'el-tabs', 'detail-scroll', 'name="footer"', 'PreviewImage', 'append-to-body', ':fullscreen="true"']));
    ok('基座不渲染整包 JSON', !dlg.includes('JSON.stringify'));
    ok('props 契约保持并新增 detailKey / focusFallback', includesAll(dlg, ['modelValue:', 'title:', 'subtitle:', 'image:', 'badges:', 'tabs:', 'activeTab:', 'loading:', 'size:', 'publishable:', 'detailKey:', 'focusFallback:']));
    ok('emits 契约保持', dlg.includes("defineEmits(['update:modelValue', 'update:activeTab', 'close', 'save-and-publish'])"));
    ok('保留页签插槽写法（tab-* 与 active-tab）', dlg.includes("'tab-' + localTab") && dlg.includes(':active-tab="localTab"'));
    ok('同一次关闭只发一次 close', dlg.includes('closedEmitted') && dlg.includes('function emitCloseOnce()'));
  }

  // ─── 5. CardGrid 源码契约（X-2）───
  console.log('\n[5] CardGrid 契约（分页 / 滚动 / 空态 / 加载态）');
  {
    const grid = read('components', 'CardGrid.vue');
    ok('CardGrid props 契约与 §4.4 一致', includesAll(grid, ['items:', 'loading:', 'total:', 'page:', 'pageSize:', 'selectable:', 'selected:', 'emptyText:', 'emptyHint:']));
    ok('CardGrid emits 契约', grid.includes("defineEmits(['update:page', 'open', 'update:selected'])"));
    ok('统一分页（每页 60）', includesAll(grid, ['el-pagination', ':current-page="page"', 'pageSize || 60', '@current-change="onPage"']));
    ok('加载态骨架 + 空态提示', includesAll(grid, ['el-skeleton', 'el-empty', 'emptyText', 'emptyHint', 'aria-busy="true"']));
    ok('容器状态可判定（loading / ready / empty）', grid.includes('data-state') && grid.includes("props.loading ? 'loading'"));
    ok('滚动位置按页记忆并保存', includesAll(grid, ['sessionStorage', 'scrollTop', 'cardScrollKey', 'saveScrollFor', 'loadScrollFor']));
    ok('翻页回到顶部 / 恢复该页记忆位置', includesAll(grid, ['pendingTop', 'flushPendingScroll']));
    ok('AB-041：加载完成回调复核 props.loading，避免首帧竞态提前消耗 firstLoadDone', grid.includes('if (props.loading) return;') && grid.includes('AB-041'));
    ok('渲染 AssetCard 卡片', grid.includes('<AssetCard'));
  }

  // ─── 6. AssetCard / PreviewImage 源码契约（X-2）───
  console.log('\n[6] AssetCard / PreviewImage 契约（缺图占位 / 懒加载 / 裁剪）');
  {
    const card = read('components', 'AssetCard.vue');
    const prev = read('components', 'PreviewImage.vue');
    ok('AssetCard 缺图状态透出（data-missing + 原因）', includesAll(card, [':data-missing=', ':data-missing-reason=', 'model.image.missing']));
    ok('AssetCard 长标题省略', card.includes('text-overflow: ellipsis') && card.includes('white-space: nowrap'));
    ok('AssetCard 关键属性裁剪到 4 项', card.includes('model.stats.slice(0, 4)'));
    ok('AssetCard 保留 props / emits 契约', includesAll(card, ['item:', 'selectable:', 'selected:', "defineEmits(['open', 'toggle-select'])"]));
    ok('AssetCard 仍渲染 预览图/标题/副标题/属性/徽标/状态', includesAll(card, ['PreviewImage', 'model.title', 'model.subtitle', 'model.stats', 'model.badges', 'model.statusLabel']));
    ok('PreviewImage 缺图显式占位（data-missing=1 + data-reason）', includesAll(prev, [':data-missing=', ':data-reason=', 'preview-missing', '缺图']));
    ok('PreviewImage 有图懒加载', includesAll(prev, ['loading="lazy"', 'decoding="async"']));
    ok('PreviewImage 加载失败只回落占位（无硬编码其他图）', prev.includes('loadFailed') && prev.includes('function onError()') && !/\.(png|jpe?g|gif|svg|webp)['"]/.test(prev));
    ok('PreviewImage 统一走 cardModels.normalizeImage', prev.includes('normalizeImage'));
    ok('PreviewImage props 契约保持', includesAll(prev, ['image:', 'alt:', 'ratio:', 'fit:']));
  }

  // ─── 7. 各业务页接线不倒退 ──
  console.log('\n[7] 各业务页接线');
  {
    const views = ['ItemList', 'MonsterList', 'MapList', 'SetList', 'CatalogList', 'NpcBoard', 'OriginalNpcBoard', 'OriginalMapBoard', 'QuestBoard'];
    for (const v of views) {
      const src = read('views', v + '.vue');
      ok(v + ' 仍使用 DetailDialog（页签 + @close 契约不变）', src.includes('<DetailDialog') && src.includes(':tabs=') && src.includes('active-tab') && src.includes('@close='));
      ok(v + ' 仍使用 CardGrid', src.includes('<CardGrid'));
    }
    ok('各业务页仍自行维护 ?detail= 深链（未被基座夺权）', ['ItemList', 'MonsterList', 'MapList', 'NpcBoard', 'CatalogList'].every((v) => read('views', v + '.vue').includes('route.query.detail')));
    ok('基座未在业务页重复实现 ESC / 焦点逻辑', !views.some((v) => {
      const s = read('views', v + '.vue');
      return s.includes('close-on-press-escape') || s.includes('before-close');
    }));
    ok('只读分类弹窗仍显式 publishable=false', read('views', 'CatalogList.vue').includes(':publishable="false"'));
    ok('可写分类弹窗保留 dirty 二次确认链路', ['ItemList', 'MonsterList', 'MapList', 'CatalogList', 'NpcBoard', 'QuestBoard'].every((v) => read('views', v + '.vue').includes(':dirty="dirty"')));
    ok('既有编辑器 / 面板文件保留不删', exists('components', 'ObjectEditor.vue') && exists('components', 'RefPanel.vue') && exists('components', 'panels', 'ItemDetailPanel.vue'));
  }

  // ─── 8. 交接文件 ──
  console.log('\n[8] 交接文件');
  {
    const handoff = path.join(DOCS, '交接-P2-X到C.md');
    ok('docs/交接-P2-X到C.md 存在', fs.existsSync(handoff));
    if (fs.existsSync(handoff)) {
      const h = fs.readFileSync(handoff, 'utf8');
      ok('交接写明计划 / 验收 / 端口 / 脚本', includesAll(h, ['AB-PLAN-42', 'A148', '5276', 'card_shell.test.mjs']));
      ok('交接含给 C 的 run_all.mjs 建议断言', h.includes('run_all.mjs'));
      ok('交接写明未改动清单（业务视图 / router / cardModels）', includesAll(h, ['cardModels', 'router', 'CatalogList']));
    }
  }

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  if (fail) process.exit(1);
  console.log('全部 X 段（卡片 / 大弹窗共用基座）断言通过');
}

main().catch((e) => {
  console.error('card_shell.test 异常：', e && e.stack ? e.stack : e);
  process.exit(1);
});
