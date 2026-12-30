// taxonomy.js — 道具派生二级分类（唯一口径，A-2 / AB-REQ-17）
// 分类不落源字段，不改 items.json / original/items.json；列表与详情都从这里取口径。
// 规则依据：docs/需求评审-管理台卡片化与领域细化-2026-12-30.md §2 Q2。

export const TAXONOMY_VERSION = 1;

// 二级分类 key 与顺序（评审 §2 Q2 表）
export const GROUPS = [
  { key: 'all', label: '全部' },
  { key: 'potion', label: '药品' },
  { key: 'consumable', label: '其他消耗品' },
  { key: 'weapon', label: '武器' },
  { key: 'armor', label: '衣服护甲' },
  { key: 'helmet', label: '头盔' },
  { key: 'accessory', label: '首饰' },
  { key: 'belt_boots', label: '腰靴' },
  { key: 'skillbook', label: '技能书' },
  { key: 'material', label: '材料' },
  { key: 'card', label: '卡牌' },
  { key: 'treasure_map', label: '藏宝图' },
  { key: 'costume', label: '外观' },
  { key: 'companion', label: '宠物坐骑' },
  { key: 'quest_item', label: '任务物品' },
  { key: 'other', label: '其他' },
];

export const GROUP_LABEL = Object.fromEntries(GROUPS.map((g) => [g.key, g.label]));

// 药品二次规则表（独立导出便于评审）：R 层 consumable 命中任一 → potion，否则 consumable
export const POTION_RULES = {
  version: TAXONOMY_VERSION,
  // 1) 显式自动服药标记
  autoFlagFields: ['can_auto_pot'],
  // 2) 顶层回复字段（非 0）
  healFields: ['heal_amount', 'mana_amount', 'heal_hp', 'heal_mp'],
  // 3) stats 回复字段（R 层 stats 嵌套/平铺均可；非 0）
  statHealFields: ['max_health', 'max_mp', 'heal_amount', 'mana_amount', 'heal_hp', 'heal_mp'],
  // 4) 名称命中（回血/回蓝/复活类药水）
  namePatterns: [
    '金创药', '急救丸', '魔法药', '清心丸', '太阳水', '万年雪霜', '鸡血',
    '鹿茸', '六味地黄草', '生命药水', '法力药水', '回生',
  ],
  // 5) use_effect 命中（仅回血/回蓝语义；town_portal 等位移/增益不算药品）
  useEffectPatterns: ['heal', 'restore_hp', 'restore_mp', 'recover', 'potion'],
};

function nonZero(v) {
  return v !== undefined && v !== null && v !== '' && Number(v) !== 0;
}

function statOf(data, key) {
  if (!data || typeof data !== 'object') return undefined;
  if (data.stats && typeof data.stats === 'object' && data.stats[key] !== undefined) return data.stats[key];
  return data[`stats.${key}`] !== undefined ? data[`stats.${key}`] : data[key];
}

export function isPotion(data) {
  if (!data || typeof data !== 'object') return false;
  for (const f of POTION_RULES.autoFlagFields) if (data[f] === true) return true;
  for (const f of POTION_RULES.healFields) if (nonZero(data[f])) return true;
  for (const f of POTION_RULES.statHealFields) if (nonZero(statOf(data, f))) return true;
  const name = String(data.display_name || data.name || data.internal_name || '');
  if (name && POTION_RULES.namePatterns.some((p) => name.includes(p))) return true;
  const eff = String(data.use_effect || '');
  if (eff) {
    const low = eff.toLowerCase();
    if (POTION_RULES.useEffectPatterns.some((p) => low.includes(String(p).toLowerCase()))) return true;
  }
  return false;
}

// Demo 层 item_type → 二级分类
const DEMO_TYPE_MAP = {
  potion: 'potion',
  consumable: 'consumable',
  charm: 'consumable',
  poison: 'consumable',
  weapon: 'weapon',
  armor: 'armor',
  shield: 'armor',
  helmet: 'helmet',
  ring: 'accessory',
  amulet: 'accessory',
  bracelet: 'accessory',
  belt: 'belt_boots',
  boots: 'belt_boots',
  scroll: 'skillbook',
  material: 'material',
  card: 'card',
  treasure_map: 'treasure_map',
  costume: 'costume',
  nothing: 'other',
  meat: 'other',
  flower: 'other',
};

// R 层 item_type → 二级分类（consumable 需二次规则；torch/system 归其他消耗品）
const R_TYPE_MAP = {
  consumable: 'consumable',
  weapon: 'weapon',
  armor: 'armor',
  shield: 'armor',
  helmet: 'helmet',
  ring: 'accessory',
  amulet: 'accessory',
  bracelet: 'accessory',
  boots: 'belt_boots',
  belt: 'belt_boots',
  book: 'skillbook',
  ore: 'material',
  darkstone: 'material',
  emblem: 'material',
  refinespecial: 'material',
  itempart: 'material',
  costume: 'costume',
  companionfood: 'companion',
  companionbag: 'companion',
  companionhead: 'companion',
  companionback: 'companion',
  horsearmour: 'companion',
  torch: 'consumable',
  system: 'consumable',
  poison: 'consumable',
  nothing: 'other',
  meat: 'other',
  flower: 'other',
};

const EQUIP_GROUPS = new Set(['weapon', 'armor', 'helmet', 'accessory', 'belt_boots']);
const CONSUMABLE_GROUPS = new Set(['potion', 'consumable', 'skillbook']);

function tagsOf(group, type, unclassified) {
  const tags = [group];
  if (EQUIP_GROUPS.has(group)) tags.push('equip');
  if (CONSUMABLE_GROUPS.has(group)) tags.push('consumable');
  if (group === 'material' || group === 'card' || group === 'treasure_map') tags.push('item');
  if (type) tags.push(String(type));
  if (unclassified && !tags.includes('unclassified')) tags.push('unclassified');
  return [...new Set(tags)];
}

/**
 * 派生分类唯一口径。
 * @param {'item'|'original_item'} category
 * @param {object} data 资产 data（合并条目传 R 层主数据）
 * @returns {{group:string, group_label:string, tags:string[]}}
 */
export function classifyItem(category, data) {
  const d = data && typeof data === 'object' ? data : {};
  const rawType = d.item_type;
  const type = rawType === undefined || rawType === null ? '' : String(rawType);
  let group = 'other';
  let unclassified = false;

  if (category === 'item') {
    if (!type) {
      group = 'other';
      unclassified = true;
    } else if (DEMO_TYPE_MAP[type]) {
      group = DEMO_TYPE_MAP[type];
      if (type === 'nothing' && /^quest_item_/i.test(String(d.item_id || ''))) group = 'quest_item';
    } else {
      group = 'other';
      unclassified = true;
    }
  } else if (category === 'original_item') {
    if (!type) {
      group = 'other';
      unclassified = true;
    } else if (R_TYPE_MAP[type]) {
      group = R_TYPE_MAP[type];
      if (type === 'consumable') group = isPotion(d) ? 'potion' : 'consumable';
      if (type === 'nothing' && /^quest_item_/i.test(String(d.item_id || ''))) group = 'quest_item';
    } else {
      group = 'other';
      unclassified = true;
    }
  } else {
    // 非道具分类不参与道具二级分类
    return { group: 'other', group_label: GROUP_LABEL.other, tags: ['unclassified'] };
  }

  if (!GROUP_LABEL[group]) group = 'other';
  return { group, group_label: GROUP_LABEL[group], tags: tagsOf(group, type, unclassified) };
}

export function groupLabelOf(key) {
  return GROUP_LABEL[key] || key || '';
}

export default { TAXONOMY_VERSION, GROUPS, GROUP_LABEL, POTION_RULES, classifyItem, isPotion, groupLabelOf };
