// tests/potion_view.test.mjs — AB-PLAN-53 / A159（会话 AI）：药品玩家可见属性与关联配置视图回归
// 用法：node asset-board/tests/potion_view.test.mjs
// 端口 5265：纯函数 + 面板源码断言 + 真实药品样本只读核对（不占端口、不写真实游戏仓）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const WEB = path.join(ROOT, 'web', 'src');
const DOCS = path.resolve(ROOT, '..', 'docs');
const read = (...p) => fs.readFileSync(path.join(WEB, ...p), 'utf8');
const imp = (rel) => import(pathToFileURL(path.join(WEB, rel)).href);

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const includesAll = (src, arr) => arr.every((x) => src.includes(x));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(url, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return (await r.json()).data;
    } catch (e) {
      if (i === tries - 1) throw e;
      await sleep(400);
    }
  }
}

async function main() {
  console.log('\n[1] 药品纯函数模型（potionView.js）');
  const pv = await imp('lib/potionView.js');
  const taxonomy = await import(pathToFileURL(path.join(ROOT, 'server', 'src', 'core', 'taxonomy.js')).href);
  ok('导出 isPotion / playerVisibleFields / relatedConfigs', typeof pv.isPotion === 'function' && typeof pv.playerVisibleFields === 'function' && typeof pv.relatedConfigs === 'function');
  ok('导出玩家可见白名单与内部字段黑名单', Array.isArray(pv.PLAYER_VISIBLE_KEYS) && Array.isArray(pv.INTERNAL_FIELD_DENYLIST) && pv.NO_RELATED_CONFIGS === '无关联配置');

  const demoPotion = { item_type: 'potion', display_name: '金创药（小）', heal_amount: 30, can_auto_pot: true, price: 80, weight: 0, max_durability: 2000 };
  const rPotion = { item_type: 'consumable', display_name: '金创药（中）', can_auto_pot: true, stats: { max_health: 70 }, price: 200, weight: 0, flags: { can_sell: true } };
  const scroll = { item_type: 'consumable', display_name: '回城卷轴', use_effect: 'town_portal', price: 50 };
  ok('card.group 优先：potion → true，其他组 → false', pv.isPotion({ group: 'potion' }, scroll) === true && pv.isPotion({ group: 'consumable' }, rPotion) === false);
  ok('demo 层 item_type=potion 命中', pv.isPotion({ group: 'potion', source_category: 'item' }, demoPotion) === true && pv.isPotion({ source_category: 'item' }, demoPotion) === true);
  ok('R 层 consumable 仅命中 POTION_RULES（回城卷不算药品）', pv.isPotion({ source_category: 'original_item' }, rPotion) === true && pv.isPotion({ source_category: 'original_item' }, scroll) === false);
  ok('isPotion 与 taxonomy.classifyItem 口径一致（demo / R 层 / 非道具）',
    pv.isPotion({ group: taxonomy.classifyItem('item', demoPotion).group, source_category: 'item' }, demoPotion) === (taxonomy.classifyItem('item', demoPotion).group === 'potion') &&
    pv.isPotion({ group: taxonomy.classifyItem('original_item', rPotion).group, source_category: 'original_item' }, rPotion) === (taxonomy.classifyItem('original_item', rPotion).group === 'potion') &&
    pv.isPotion({ group: taxonomy.classifyItem('original_item', scroll).group, source_category: 'original_item' }, scroll) === (taxonomy.classifyItem('original_item', scroll).group === 'potion'));

  console.log('\n[2] 玩家可见属性裁剪（playerVisibleFields）');
  const full = {
    display_name: '强效太阳水', image: 12, description: '喝下后立即回复 110 点生命和 180 点魔法。',
    heal_amount: 110, heal_mp: 180, can_auto_pot: true, auto_pot_cooldown: 5,
    required_type: 'Level', required_amount: 12, required_class: 'Warrior',
    // 内部字段：绝不能进入玩家可见区
    weight: 0, price: 3000, max_durability: 2000, max_stack: 750, sell_rate: 0.5,
    flags: { can_sell: true }, source_fields: { ItemName: '强效太阳水' }, stats_raw: [{ stat: 'Health', amount: 110 }],
    unsupported_stats: [], equipment_categories: ['药水/消耗品'], item_type_id: 1,
    internal_name: 'sun_water_strong', original_item_type: 'Consumable', item_id: 'sun_water_strong',
    stats: { 'max_health': 110, 'max_mp': 180 },
  };
  const vis = pv.playerVisibleFields(full);
  const keys = vis.map((r) => r.key);
  ok('保留名称 / 图标 / 说明 / 回复 HP·MP / 自动喝药与冷却 / 使用限制', includesAll(keys, ['display_name', 'image', 'description', 'heal_amount', 'mana_amount', 'can_auto_pot', 'auto_pot_cooldown', 'required_amount', 'required_class']));
  ok('排除 weight / price / max_durability / flags / source_fields / stats_raw', !keys.some((k) => pv.INTERNAL_FIELD_DENYLIST.includes(k)));
  ok('回复量展示 +HP / +MP 文本', vis.find((r) => r.key === 'heal_amount').text === '+110 HP' && vis.find((r) => r.key === 'mana_amount').text === '+180 MP');
  ok('自动喝药与冷却文案', vis.find((r) => r.key === 'can_auto_pot').text === '可自动喝药' && vis.find((r) => r.key === 'auto_pot_cooldown').text === '5 秒');
  ok('未知字段不进玩家可见区', pv.playerVisibleFields({ ...full, mystery_internal_field: 42 }).every((r) => r.key !== 'mystery_internal_field'));
  ok('AC 中文主标签 + key 副标题', vis.every((r) => typeof r.label === 'string' && typeof r.sublabel === 'string' && r.displayLabel.includes('（' + r.key + '）')));
  ok('R 层 stats 嵌套回复字段可投影', pv.playerVisibleFields({ stats: { max_health: 70, max_mp: 110 } }).some((r) => r.text === '+70 HP') && pv.playerVisibleFields({ stats: { max_health: 70, max_mp: 110 } }).some((r) => r.text === '+110 MP'));
  ok('空数据不产生伪造行', pv.playerVisibleFields({}).length === 0);

  console.log('\n[3] 关联配置摘要（relatedConfigs）');
  const empty = pv.relatedConfigs(full, null);
  ok('无关联标「无关联配置」且不伪造', empty.hasAny === false && empty.emptyText === '无关联配置' && empty.groups.length === 0);
  const refs = {
    impact: {
      shops: [{ id: 'ast_s1', biz_key: 'shop_town_alchemist', name: '药店' }],
      drops: [{ table_key: 'drop_potion_common', weight: 10, min_qty: 1, max_qty: 3 }],
      quests: [{ id: 'ast_q1', biz_key: 'q_heal', name: '治疗任务' }],
      relations: [], total: 3,
    },
    prob: [], in: [], out: [],
  };
  const rel = pv.relatedConfigs(full, refs);
  ok('只汇总真实商店 / 掉落 / 任务关联', rel.hasAny === true && eq(rel.groups.map((g) => g.kind), ['shop', 'drop', 'quest']) && rel.groups[0].items[0].name === '药店');
  ok('套装真实关联可汇总', pv.relatedConfigs({ set: { set_id: 12, name: '药水套' } }, null).groups.some((g) => g.kind === 'set' && g.items[0].name === '药水套'));
  ok('不伪造刷怪 / 概率表关联', !rel.groups.some((g) => g.kind === 'spawn' || g.kind === 'prob'));

  console.log('\n[4] ItemDetailPanel.vue 源码契约（AI-2）');
  const panel = read('components', 'panels', 'ItemDetailPanel.vue');
  ok('接入 potionView.js 并以 card.group === potion 分支', includesAll(panel, ['lib/potionView.js', 'potionBranch', 'isPotion(card', '玩家可见属性（只读）']));
  ok('药品属性页签默认展示玩家可见摘要 + 关联配置折叠区', includesAll(panel, ['potion-visible', '关联配置', 'potionRelated', '无关联配置']));
  ok('保留完整字段（草稿编辑）折叠区与既有 ObjectEditor 两步', includesAll(panel, ['完整字段（草稿编辑）', '<ObjectEditor', 'saveAndPublish', 'publishAsset', '展示 diff 二次确认']));
  ok('非药品道具走原渲染分支', panel.includes('<template v-else>'));
  ok('AC 中文主标签与只读分类收敛不倒退', includesAll(panel, ['displayLabel', 'visibleFieldsFor', 'READONLY_PUBLISH_CATEGORIES', 'canPublish']));

  console.log('\n[5] 真实药品样本只读核对（5280 GET /api/domain/items）');
  const base = 'http://127.0.0.1:5280/api';
  const list = await getJson(`${base}/domain/items?group=potion&limit=50`);
  ok('真实药品样本存在且 group=potion', list.total >= 40 && (list.items || []).every((it) => it.group === 'potion'));
  const sample = (list.items || []).slice(0, 6);
  let consistent = 0;
  let visibleOk = 0;
  let internalClean = 0;
  for (const it of sample) {
    const d = await getJson(`${base}/domain/items/${encodeURIComponent(it.uid)}`);
    const merged = { ...(d.primary?.data || {}), ...(d.linked?.data || {}) };
    const primary = d.primary?.data || {};
    const expected = taxonomy.classifyItem(d.primary?.category || 'original_item', primary).group === 'potion';
    if (pv.isPotion(it, merged) === expected && expected === (it.group === 'potion')) consistent++;
    const visRows = pv.playerVisibleFields(merged);
    if (visRows.length > 0 && visRows.every((r) => pv.PLAYER_VISIBLE_KEYS.includes(r.key))) visibleOk++;
    if (visRows.every((r) => !pv.INTERNAL_FIELD_DENYLIST.includes(r.key))) internalClean++;
    const refs = await getJson(`${base}/assets/${encodeURIComponent(d.asset_id)}/refs`);
    const summary = pv.relatedConfigs(merged, refs);
    if (!summary.hasAny && summary.emptyText !== '无关联配置') throw new Error('空关联文案不符');
  }
  ok(`样本 ${sample.length} 条 isPotion 与 taxonomy.classifyItem 严格一致`, consistent === sample.length, `${consistent}/${sample.length}`);
  ok(`样本 ${sample.length} 条玩家可见字段裁剪合规`, visibleOk === sample.length && internalClean === sample.length, `${visibleOk}/${internalClean}/${sample.length}`);
  const realRefs = await getJson(`${base}/assets/${encodeURIComponent(sample[0].asset_id)}/refs`);
  ok('真实 /assets/:id/refs 汇总不伪造关联', typeof realRefs.impact?.total === 'number' && pv.relatedConfigs({}, realRefs).hasAny === false);

  console.log('\n[6] 交接文件');
  const handoff = path.join(DOCS, '交接-P2-AI到C.md');
  ok('docs/交接-P2-AI到C.md 存在', fs.existsSync(handoff));
  if (fs.existsSync(handoff)) {
    const h = fs.readFileSync(handoff, 'utf8');
    ok('交接写明计划 / 验收 / 端口 / 脚本', includesAll(h, ['AB-PLAN-53', 'A159', '5265', 'potion_view.test.mjs']));
    ok('交接含给 C 的 run_all.mjs 建议断言', h.includes('run_all.mjs') && h.includes('建议断言'));
  }

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  if (fail) process.exitCode = 1;
  else console.log('全部 AI 段（药品玩家可见属性与关联配置）断言通过');
}

main().catch((e) => { console.error('测试异常：', e); process.exitCode = 1; });
