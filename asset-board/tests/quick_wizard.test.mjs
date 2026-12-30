// tests/quick_wizard.test.mjs — AG-PLAN-51 / A157（会话 AG）：常用向导（加掉落 / 改商店 / 改经验表）
// 用法：node asset-board/tests/quick_wizard.test.mjs
// 端口 5267：纯逻辑 + 源码契约 + mini http 临时项目草稿保存断言（不写真实游戏仓、不触发发布）。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const WEB = path.join(ROOT, 'web', 'src');
const DOCS = path.resolve(ROOT, '..', 'docs');
const PORT = Number(process.env.QUICK_WIZARD_PORT || 5267);
const BASE = `http://127.0.0.1:${PORT}`;
const read = (...p) => fs.readFileSync(path.join(WEB, ...p), 'utf8');
const includesAll = (src, arr) => arr.every((x) => src.includes(x));
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};

async function importPlain(file) {
  const src = fs.readFileSync(file, 'utf8');
  const m = src.match(/<script>([\s\S]*?)<\/script>/);
  if (!m) throw new Error('未找到普通 <script> 块：' + file);
  return import('data:text/javascript;charset=utf-8,' + encodeURIComponent(m[1]));
}

async function apiLike(p, opts = {}) {
  const full = p.startsWith('/api') ? p : '/api' + p;
  const r = await fetch(BASE + full, {
    method: opts.method || 'GET',
    headers: { 'content-type': 'application/json' },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const j = await r.json();
  if (!j.success) throw new Error((j.errors && j.errors[0] && j.errors[0].message) || '请求失败');
  return j.data;
}

// mini http 临时项目：仅提供草稿 PUT 与只读 GET；任何 /publish 写请求显式记违规
function makeServer(calls) {
  return http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      let body = {};
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { body = {}; }
      calls.push({ method: req.method, url: req.url, body });
      let status = 404;
      let out = { success: false, message: 'not found' };
      if (req.method === 'PUT' && /^\/api\/assets\/[^/]+$/.test(req.url)) {
        status = 200;
        out = { success: true, data: { id: req.url.split('/').pop(), status: 'draft', data: body.data } };
      } else if (req.method === 'PUT' && /^\/api\/configs\/[^/]+$/.test(req.url)) {
        status = 200;
        out = { success: true, data: { key: decodeURIComponent(req.url.split('/').pop()), status: 'draft', value: body.value, note: body.note } };
      } else if (req.method === 'GET' && req.url.startsWith('/api/assets')) {
        status = 200;
        out = { success: true, data: { items: [], total: 0 } };
      } else if (req.method === 'GET' && req.url.startsWith('/api/configs')) {
        status = 200;
        out = { success: true, data: { items: [], total: 0 } };
      }
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(out));
    });
  });
}

async function main() {
  const qw = await importPlain(path.join(WEB, 'components', 'QuickWizard.vue'));
  const fl = await import(pathToFileURL(path.join(WEB, 'lib', 'fieldLabels.js')).href);
  const label = (k, cat, fb) => fl.displayLabel(k, cat, fb);

  // ─── 1. 三条向导元数据与字段中文主标签 ───
  console.log('\n[1] 向导类型与字段标签（复用 AC fieldLabels）');
  {
    ok('三条向导：加掉落 / 改商店 / 改经验表', eq(qw.WIZARD_TYPES.map((w) => w.key), ['add_drop', 'edit_shop', 'edit_exp']));
    ok('每条向导有中文名称与步骤说明', qw.WIZARD_TYPES.every((w) => /[\u4e00-\u9fa5]/.test(w.name) && w.description.length > 10));
    ok('fieldMeta 覆盖三条向导字段', !!qw.fieldMeta('add_drop', 'chance') && !!qw.fieldMeta('edit_shop', 'stock_template') && !!qw.fieldMeta('edit_exp', 'exp_to_next'));
    ok('AC 已知字段返回「中文（key）」主副标签', fl.displayLabel('original_monster_id', 'original_monster') === '原版编号（original_monster_id）');
    ok('未知字段沿用向导中文 fallback + key', label('chance', 'original_drop', '几率分母') === '几率分母（chance）');
    ok('store 中文主标签包含原始 key 副标题', label('stock_template', 'shop', '商品条目') === '商品条目（stock_template）');
  }

  // ─── 2. 加掉落草案（真实 original_drop 字段口径）───
  console.log('\n[2] 加掉落草案');
  {
    const group = {
      id: 'ast_drop_445_0', biz_key: '445#0', name: 'BOSS天堂之门 #0',
      data: { original_monster_id: 445, drop_set: 0, monster_name: 'BOSS天堂之门', drops: [
        { drop_index: 22233, original_monster_id: 445, item_id: 'original_990', original_item_id: 990, chance: 1, amount: 1, drop_set: 0, part_only: false, easter_event: true, enabled: false, disabled_reason: '复活节事件掉落当前不开放', monster_name: 'BOSS天堂之门' },
      ] },
    };
    const item = { original_item_id: 296, item_id: 'original_296', display_name: '祝福油' };
    const r = qw.buildDropDraft({ group, item, chance: 20, amount: 3, labelOf: label });
    ok('加掉落草案 ok 且目标为 original_drop 资产', r.ok && r.draft.kind === 'asset' && r.draft.category === 'original_drop' && r.draft.id === 'ast_drop_445_0');
    ok('新增行字段与真实 drops[] 口径一致', eq(Object.keys(r.draft.patch.drops[1]), Object.keys(group.data.drops[0])));
    ok('drop_index 取现有最大值 + 1', r.draft.patch.drops[1].drop_index === 22234);
    ok('chance=分母、amount=数量、物品 ID 口径正确', r.draft.patch.drops[1].chance === 20 && r.draft.patch.drops[1].amount === 3 && r.draft.patch.drops[1].item_id === 'original_296' && r.draft.patch.drops[1].original_item_id === 296);
    ok('原有掉落行不丢', r.draft.patch.drops.length === 2 && r.draft.patch.drops[0].drop_index === 22233);
    ok('草案字段带 AC 中文主标签 + key 副标题', r.draft.fields.every((f) => f.label.includes('（')) && r.draft.fields.some((f) => f.label === '几率分母（chance）'));
    ok('未知条目/非法几率显式报错不臆造', !qw.buildDropDraft({ group, item: null, chance: 0, amount: 1 }).ok
      && qw.buildDropDraft({ group, item: null, chance: 20, amount: 1 }).errors.some((e) => e.includes('请选择掉落物品'))
      && qw.buildDropDraft({ group, item, chance: 1.5, amount: 1 }).errors.some((e) => e.includes('整数')));
    ok('publishAssetId 指向本资产（去发布页 diff 预选）', r.draft.publishAssetId === 'ast_drop_445_0');
  }

  // ─── 3. 改商店草案（真实 shop 字段口径）───
  console.log('\n[3] 改商店草案');
  {
    const shop = {
      id: 'ast_shop_alchemist', biz_key: 'shop_town_alchemist',
      data: { shop_id: 'shop_town_alchemist', stock_template: ['health_potion'], buy_markup: 1, sell_ratio: 0.5, daily_limit: 10 },
    };
    const add = qw.buildShopDraft({ shop, action: 'add', addItem: 'mana_potion', buyMarkup: 1.2, dailyLimit: 8, labelOf: label });
    ok('新增商品 + 售价倍率 + 每日限购草案 ok', add.ok && add.draft.patch.stock_template.join(',') === 'health_potion,mana_potion'
      && add.draft.patch.buy_markup === 1.2 && add.draft.patch.daily_limit === 8);
    ok('草案保留未改字段（不整包覆盖）', !Object.prototype.hasOwnProperty.call(add.draft.patch, 'sell_ratio') && !Object.prototype.hasOwnProperty.call(add.draft.patch, 'shop_id'));
    const rm = qw.buildShopDraft({ shop, action: 'remove', selectedItem: 'health_potion', labelOf: label });
    ok('移除商品草案 ok', rm.ok && eq(rm.draft.patch.stock_template, []));
    ok('重复商品 / 不存在的商品显式报错', !qw.buildShopDraft({ shop, action: 'add', addItem: 'health_potion' }).ok
      && !qw.buildShopDraft({ shop, action: 'remove', selectedItem: 'nope' }).ok);
    const bare = { id: 'ast_shop_blacksmith', biz_key: 'shop_town_blacksmith', data: { shop_id: 'shop_town_blacksmith', stock_template: ['iron'] } };
    const bareDraft = qw.buildShopDraft({ shop: bare, action: 'add', addItem: 'gold', buyMarkup: 2, dailyLimit: 5, labelOf: label });
    ok('源文件无 buy_markup / daily_limit 时显式提示忽略、不臆造字段', bareDraft.ok
      && bareDraft.notes.length === 2 && bareDraft.draft.patch.buy_markup === undefined && bareDraft.draft.patch.daily_limit === undefined);
    ok('非法售价倍率显式报错', !qw.buildShopDraft({ shop, action: 'price', buyMarkup: 0 }).ok);
  }

  // ─── 4. 改经验表草案（真实 exp_table 配置口径）───
  console.log('\n[4] 改经验表草案');
  {
    const config = { id: 'cfg_f271', key: 'exp_table', source_path: 'resources/data/exp_table.tres', version: 1,
      value: { exp_to_next: [100, 177, 305, 511], extra: 'keep' } };
    const r = qw.buildExpDraft({ config, level: 3, expValue: 400, labelOf: label });
    ok('改经验表草案 ok 且发布范围 cfg:exp_table', r.ok && r.draft.kind === 'config' && r.draft.key === 'exp_table' && r.draft.publishAssetId === 'cfg:exp_table');
    ok('仅修改目标等级，其余等级与同对象字段保留', eq(r.draft.patch.value.exp_to_next, [100, 177, 400, 511]) && r.draft.patch.value.extra === 'keep');
    ok('等级越界 / 负经验 / 非经验配置显式报错', !qw.buildExpDraft({ config, level: 5, expValue: 400 }).ok
      && !qw.buildExpDraft({ config, level: 1, expValue: -1 }).ok
      && !qw.buildExpDraft({ config: { key: 'other', value: { a: 1 } }, level: 1, expValue: 10 }).ok);
  }

  // ─── 5. 草稿请求与两步发布红线 ───
  console.log('\n[5] 草稿请求与两步发布红线');
  {
    const drop = qw.buildDropDraft({ group: { id: 'ast_1', biz_key: '1#0', data: { original_monster_id: 1, drop_set: 0, drops: [] } }, item: { original_item_id: 2 }, chance: 10, amount: 1 }).draft;
    const exp = qw.buildExpDraft({ config: { key: 'exp_table', value: { exp_to_next: [100] } }, level: 1, expValue: 200 }).draft;
    ok('资产草案 → PUT /api/assets/:id { data }', eq(qw.draftRequest(drop), { url: '/assets/ast_1', body: { data: drop.patch } }));
    ok('配置草案 → PUT /api/configs/:key { value, note }', eq(qw.draftRequest(exp), { url: '/configs/exp_table', body: { value: exp.patch.value, note: 'quick-wizard' } }));
    ok('拒绝未知草案类型', (() => { try { qw.draftRequest({ kind: 'publish' }); return false; } catch { return true; } })());
  }

  // ─── 6. 源码契约（AG-1 / AG-2）───
  console.log('\n[6] QuickWizard.vue / CatalogDetail.vue 源码契约');
  {
    const qwSrc = read('components', 'QuickWizard.vue');
    const cdSrc = read('views', 'CatalogDetail.vue');
    ok('QuickWizard 复用 AC 的 lib/fieldLabels.js', includesAll(qwSrc, ["from '../lib/fieldLabels.js'", 'displayLabel']));
    ok('三步向导 UI 与三条流程切换', includesAll(qwSrc, ['① 选择对象', '② 填写参数', '③ 草案预览与保存草稿', 'v-for="w in TYPES"']));
    ok('禁止自由写 JSON（无 textarea / JSON.parse 编辑框）', !/<textarea/.test(qwSrc) && !qwSrc.includes('JSON.parse'));
    ok('中文主标签 + key 副标题用于表格与表单', includesAll(qwSrc, ['displayLabel(row.key, row.category, row.fallback)', '字段（中文主标签 + key 副标题）']));
    ok('只写草稿、引导去发布，不直接调用 /publish', includesAll(qwSrc, ['保存草稿并去发布', '不直接写回源文件', 'emit(\'goto-publish\'', 'await api(req.url, { method: \'PUT\''])
      && !qwSrc.includes("api('/publish'") && !qwSrc.includes("method: 'POST', body: { asset_ids"));
    ok('只读分类阻止向导写入', includesAll(qwSrc, ['readOnly:', 'v-if="readOnly"', ':disabled="!draft.ok || readOnly"']));
    ok('CatalogDetail 入口按 read_only 判定（不硬编码分类）', includesAll(cdSrc, ['readOnlyInfo.readOnly', 'v-if="!readOnlyInfo.readOnly"', '常用向导', 'resolveReadOnly']));
    ok('CatalogDetail 接入 QuickWizard 与草稿→去发布引导', includesAll(cdSrc, ["from '../components/QuickWizard.vue'", '<QuickWizard', '@submitted="onWizardSubmitted"', '草稿已保存（未发布）', "path: '/system/publish'", 'query: { asset: assetId }']));
    ok('原只读详情 / 关联 / 完整 JSON 页签与只读收敛不倒退', includesAll(cdSrc, ['只读字段（只读分类，不提供编辑）', '完整 JSON（只读）', '<RefPanel', 'JSON.stringify(asset.data, null, 2)', '只读浏览']));
  }

  // ─── 7. mini http 临时项目草稿保存断言（端口 5267）───
  console.log('\n[7] mini http 临时项目草稿保存（5267）');
  {
    const calls = [];
    const server = makeServer(calls);
    await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve));
    try {
      const group = { id: 'ast_drop_445_0', biz_key: '445#0', name: 'BOSS天堂之门 #0', data: { original_monster_id: 445, drop_set: 0, monster_name: 'BOSS天堂之门', drops: [] } };
      const drop = qw.buildDropDraft({ group, item: { original_item_id: 296, display_name: '祝福油' }, chance: 20, amount: 3, labelOf: label });
      const shop = qw.buildShopDraft({ shop: { id: 'ast_shop_alchemist', biz_key: 'shop_town_alchemist', data: { stock_template: ['health_potion'], buy_markup: 1 } }, action: 'add', addItem: 'mana_potion', labelOf: label });
      const exp = qw.buildExpDraft({ config: { key: 'exp_table', value: { exp_to_next: [100, 177] } }, level: 2, expValue: 250, labelOf: label });
      const results = [];
      for (const d of [drop.draft, shop.draft, exp.draft]) {
        const req = qw.draftRequest(d);
        results.push(await apiLike(req.url, { method: 'PUT', body: req.body }));
      }
      ok('三条向导草案均通过 PUT 保存为草稿', results.length === 3 && results.every((r) => r && r.status === 'draft'));
      ok('掉落草稿回传 drops[] 新增行', results[0].data.drops.length === 1 && results[0].data.drops[0].chance === 20);
      ok('商店草稿回传 stock_template 与售价倍率', results[1].data.stock_template.join(',') === 'health_potion,mana_potion' && results[1].data.buy_markup === undefined);
      ok('经验表草稿回传完整 exp_to_next', eq(results[2].value.exp_to_next, [100, 250]));
      ok('全链路零 POST /api/publish、零真实游戏仓写入', calls.length === 3 && calls.every((c) => c.method === 'PUT' && !c.url.includes('/publish')));
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  }

  // ─── 8. 交接文件 ───
  console.log('\n[8] 交接文件');
  {
    const handoff = path.join(DOCS, '交接-P2-AG到C.md');
    ok('docs/交接-P2-AG到C.md 存在', fs.existsSync(handoff));
    if (fs.existsSync(handoff)) {
      const h = fs.readFileSync(handoff, 'utf8');
      ok('交接写明计划 / 验收 / 端口 / 脚本', includesAll(h, ['AB-PLAN-51', 'A157', '5267', 'quick_wizard.test.mjs']));
      ok('交接含给 C 的 run_all.mjs 建议断言', h.includes('run_all.mjs'));
    }
  }

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  if (fail) process.exit(1);
  console.log('全部 AG 段（常用向导：加掉落 / 改商店 / 改经验表）断言通过');
}

main().catch((e) => {
  console.error('quick_wizard.test 异常：', e && e.stack ? e.stack : e);
  process.exit(1);
});
