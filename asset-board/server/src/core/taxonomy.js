// taxonomy.js — 道具派生分类（二级 + 三级，唯一口径，A-2 / AB-REQ-17）
// 分类不落源字段，不改 items.json / original/items.json；列表与详情都从这里取口径。
// 二级：按「玩家/策划语义」分 15 组；三级：按「可用属性」近似细分（职业 / 性别 / 部位 / 效果）。
// 规则依据：docs/需求评审-管理台卡片化与领域细化-2026-12-30.md §2 Q2 + 用户 2026-12-31 反馈。

export const TAXONOMY_VERSION = 2;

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
  // 6) 增益药：stats 里有战斗属性（攻击 / 魔法 / 道术 / 防御 / 敏捷…）
  buffStatFields: [
    'max_dc', 'min_dc', 'max_mc', 'min_mc', 'max_sc', 'min_sc',
    'ac_max', 'ac_min', 'mac_max', 'mac_min', 'luck', 'accuracy', 'agility', 'poison_evade',
  ],
  // 7) 增益药名称（神水 / 祝福油 / 经验药水 / 补品 等）
  buffNamePatterns: ['神水', '药水', '祝福油', '修复油', '战神油', '补品', '补药', '盒子'],
};

// 三级分类（近似属性细分）：key 全局唯一，label 用于 UI
export const SUBGROUPS = {
  potion: [
    { key: 'heal', label: '恢复药' },
    { key: 'buff', label: '增益药' },
    { key: 'other', label: '其他药品' },
  ],
  consumable: [
    { key: 'scroll', label: '卷轴/传送' },
    { key: 'functional', label: '功能道具' },
    { key: 'poison', label: '毒素' },
    { key: 'other', label: '其他消耗品' },
  ],
  weapon: [
    { key: 'warrior', label: '战士' },
    { key: 'wizard', label: '法师' },
    { key: 'taoist', label: '道士' },
    { key: 'assassin', label: '刺客' },
    { key: 'all', label: '通用' },
  ],
  armor: [
    { key: 'male', label: '男装' },
    { key: 'female', label: '女装' },
    { key: 'shield', label: '盾牌' },
    { key: 'all', label: '通用' },
  ],
  helmet: [
    { key: 'warrior', label: '战士' },
    { key: 'wizard', label: '法师' },
    { key: 'taoist', label: '道士' },
    { key: 'assassin', label: '刺客' },
    { key: 'all', label: '通用' },
  ],
  accessory: [
    { key: 'ring', label: '戒指' },
    { key: 'amulet', label: '项链' },
    { key: 'bracelet', label: '手镯' },
    { key: 'charm', label: '护符' },
  ],
  belt_boots: [
    { key: 'boots', label: '鞋子' },
    { key: 'belt', label: '腰带' },
  ],
  skillbook: [
    { key: 'warrior', label: '战士' },
    { key: 'wizard', label: '法师' },
    { key: 'taoist', label: '道士' },
    { key: 'assassin', label: '刺客' },
    { key: 'all', label: '通用' },
  ],
  material: [
    { key: 'ore', label: '矿石' },
    { key: 'gem', label: '宝石/魔石' },
    { key: 'emblem', label: '徽章' },
    { key: 'other', label: '其他材料' },
  ],
  companion: [
    { key: 'mount', label: '坐骑装备' },
    { key: 'pet', label: '宠物用品' },
  ],
  other: [
    { key: 'misc', label: '杂物' },
    { key: 'meat', label: '肉类' },
    { key: 'flower', label: '花草' },
  ],
};

// 三级 label 索引：`${group}:${sub}` → label
const SUB_LABEL = {};
for (const [g, list] of Object.entries(SUBGROUPS)) {
  for (const s of list) SUB_LABEL[`${g}:${s.key}`] = s.label;
}
export function subLabelOf(group, sub) {
  return SUB_LABEL[`${group}:${sub}`] || '';
}
export function subgroupsOf(group) {
  return SUBGROUPS[group] || [];
}

// use_effect 枚举白名单（不可机检的「非位移类」改为白名单）
export const USE_EFFECT_WHITELIST = [
  'heal', 'restore_hp', 'restore_mp', 'recover', 'potion',
  'buff', 'restore', 'cure', 'cleanse', 'protection',
  'town_portal', 'teleport', 'speed', 'strength', 'defense',
  'antidote', 'feast', 'identify', 'unseal', 'repair',
];

function nonZero(v) {
  return v !== undefined && v !== null && v !== '' && Number(v) !== 0;
}

function statOf(data, key) {
  if (!data || typeof data !== 'object') return undefined;
  if (data.stats && typeof data.stats === 'object' && data.stats[key] !== undefined) return data.stats[key];
  return data[`stats.${key}`] !== undefined ? data[`stats.${key}`] : data[key];
}

function hasAnyStat(data, fields) {
  for (const f of fields) if (nonZero(statOf(data, f))) return true;
  return false;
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
  // 增益药（神水 / 祝福油 / 经验药水 等）同属药品
  if (hasAnyStat(data, POTION_RULES.buffStatFields)) return true;
  if (name && POTION_RULES.buffNamePatterns.some((p) => name.includes(p))) return true;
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
 * 派生二级分类唯一口径。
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

// 药品三级：heal（恢复）/ buff（增益）/ other（其他）
export function classifyPotion(data) {
  const d = data && typeof data === 'object' ? data : {};
  const s = d.stats && typeof d.stats === 'object' ? d.stats : {};
  const name = String(d.display_name || d.name || d.internal_name || '');
  const heal = nonZero(d.heal_amount) || nonZero(d.mana_amount) || nonZero(d.heal_hp) || nonZero(d.heal_mp)
    || hasAnyStat(d, ['max_health', 'max_mp', 'heal_amount', 'mana_amount', 'heal_hp', 'heal_mp'])
    || ['金创药', '急救丸', '魔法药', '太阳水', '万年雪霜', '清心丸', '回生'].some((p) => name.includes(p));
  const buff = hasAnyStat(d, POTION_RULES.buffStatFields)
    || POTION_RULES.buffNamePatterns.some((p) => name.includes(p));
  if (heal) return 'heal';        // 复合药归恢复（卡片保留增益标签）
  if (buff) return 'buff';
  return 'other';
}

// 职业 key（required_class → 三级 key）
const CLASS_KEYS = {
  Warrior: 'warrior',
  Wizard: 'wizard',
  Taoist: 'taoist',
  Assassin: 'assassin',
  WarWizTao: 'all',
  All: 'all',
};

function classSub(d) {
  const c = String(d.required_class || '');
  return CLASS_KEYS[c] || 'all';
}

/**
 * 派生三级分类（近似属性细分）。
 * @param {string} group 二级分类 key
 * @param {object} data 资产 data
 * @returns {{sub:string, sub_label:string}}
 */
export function classifyItemSub(group, data) {
  const d = data && typeof data === 'object' ? data : {};
  const type = String(d.item_type || '');
  const ec = Array.isArray(d.equipment_categories) ? d.equipment_categories.join('/') : String(d.equipment_categories || '');
  let sub = '';

  switch (group) {
    case 'potion':
      sub = classifyPotion(d);
      break;
    case 'consumable':
      if (type === 'torch' || ec.includes('卷轴') || /回城卷|传送卷|印记/.test(String(d.display_name || ''))) sub = 'scroll';
      else if (type === 'poison' || ec.includes('毒素')) sub = 'poison';
      else if (type === 'system' || /染色|改名|性别|喊话|财富检查/.test(String(d.display_name || ''))) sub = 'functional';
      else sub = 'other';
      break;
    case 'weapon':
    case 'helmet':
    case 'skillbook':
      sub = classSub(d);
      break;
    case 'armor':
      if (type === 'shield' || ec.includes('盾牌')) sub = 'shield';
      else if (String(d.required_gender || '') === 'Male') sub = 'male';
      else if (String(d.required_gender || '') === 'Female') sub = 'female';
      else sub = 'all';
      break;
    case 'accessory':
      if (ec.includes('戒指')) sub = 'ring';
      else if (ec.includes('项链')) sub = 'amulet';
      else if (ec.includes('手镯')) sub = 'bracelet';
      else if (ec.includes('护符')) sub = 'charm';
      else if (type === 'ring') sub = 'ring';
      else if (type === 'amulet') sub = 'amulet';
      else if (type === 'bracelet') sub = 'bracelet';
      else sub = 'charm';
      break;
    case 'belt_boots':
      sub = type === 'belt' || ec.includes('腰带') ? 'belt' : 'boots';
      break;
    case 'material':
      if (ec.includes('矿石')) sub = 'ore';
      else if (ec.includes('矿物') || ec.includes('宝石')) sub = 'gem';
      else if (type === 'emblem') sub = 'emblem';
      else sub = 'other';
      break;
    case 'companion':
      sub = type === 'horsearmour' ? 'mount' : 'pet';
      break;
    case 'other':
      if (type === 'meat') sub = 'meat';
      else if (type === 'flower') sub = 'flower';
      else sub = 'misc';
      break;
    default:
      sub = '';
  }
  if (!sub || !SUB_LABEL[`${group}:${sub}`]) {
    const list = SUBGROUPS[group] || [];
    sub = list.length ? list[list.length - 1].key : '';
  }
  return { sub, sub_label: SUB_LABEL[`${group}:${sub}`] || '' };
}

export default {
  TAXONOMY_VERSION, GROUPS, GROUP_LABEL, POTION_RULES, SUBGROUPS,
  USE_EFFECT_WHITELIST, classifyItem, isPotion, classifyPotion, classifyItemSub,
  groupLabelOf, subgroupsOf, subLabelOf,
};
