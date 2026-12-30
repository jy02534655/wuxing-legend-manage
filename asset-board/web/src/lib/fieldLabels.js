// fieldLabels.js — 会话 AC（AB-PLAN-47 / A153）：字段中文主标签、分组与英文 key 副标题/tooltip
// 纯函数字典，无依赖；中文主标签口径与 server/src/core/mir3.js 的语义映射保持一致。
// 约定：已知 key 返回中文主标签 / 中文分组 / 含原始 key 的 tooltip；未知 key 原样返回，不臆造。

// [中文主标签, 中文分组, 传奇3字段名或语义说明]
const ENTRIES = {
  // ── 原版道具 / Demo 道具：基础与标识 ──
  original_item_id: ['原版编号', '基础信息', 'OrigIdx · 原版道具表主键'],
  item_id: ['物品编号', '基础信息', 'ItemId / Idx · 道具表主键'],
  display_name: ['名称', '基础信息', 'Name · 显示名称'],
  name: ['名称', '基础信息', 'Name · 显示名称'],
  description: ['描述', '基础信息', 'Desc · 道具说明'],
  image: ['图片编号', '基础信息', 'Image · 图标资源编号'],
  set_id: ['套装编号', '基础信息', 'SuitIdx · 关联套装'],

  // ── 道具类型、装备与外观 ──
  item_type: ['物品类型', '装备与外观', 'StdMode · 物品 / 装备分类'],
  equip_slot: ['装备槽', '装备与外观', 'EquipSlot · 穿戴部位'],
  shape: ['外观代码', '装备与外观', 'Shape · 外观资源编号'],
  weapon_shape: ['外观代码（武器）', '装备与外观', 'Shape · 仅武器使用'],
  armor_shape: ['外观代码（衣服）', '装备与外观', 'Shape · 仅衣服使用'],
  helmet_shape: ['外观代码（头盔）', '装备与外观', 'Shape · 仅头盔使用'],
  poison_shape: ['外观代码（毒药）', '装备与外观', 'Shape · 毒药外观'],
  rarity: ['品质', '装备与外观', 'Quality · 品质等级'],
  stackable: ['可堆叠', '装备与外观', 'Stackable · 是否允许叠加'],
  max_stack: ['堆叠上限', '装备与外观', 'MaxStack · 单格最大数量'],
  max_durability: ['最大耐久', '装备与外观', 'DuraMax · 耐久上限'],
  weight: ['重量', '装备与外观', 'Weight · 负重'],
  price: ['价格', '装备与外观', 'Price · 商店价格'],

  // ── 使用需求 ──
  required_class: ['限定职业', '使用需求', 'Need / NeedClass · 可用职业'],
  required_amount: ['需要等级 / 数量', '使用需求', 'NeedLevel · required_type=Level 时为需要等级'],
  required_gender: ['需要性别', '使用需求', 'NeedGender · 性别限制'],
  required_type: ['需要类型', '使用需求', 'NeedType · 需求判定类型'],
  char_class: ['限定职业', '使用需求', 'CharClass · 职业限制'],

  // ── 战斗属性（Demo 平铺形态） ──
  min_dc: ['攻击下限', '战斗属性', 'DC · 物理攻击下限'],
  max_dc: ['攻击上限', '战斗属性', 'DC2 · 物理攻击上限'],
  min_mc: ['魔法下限', '战斗属性', 'MC · 魔法攻击下限'],
  max_mc: ['魔法上限', '战斗属性', 'MC2 · 魔法攻击上限'],
  min_sc: ['道术下限', '战斗属性', 'SC · 道术攻击下限'],
  max_sc: ['道术上限', '战斗属性', 'SC2 · 道术攻击上限'],
  ac_min: ['防御下限', '战斗属性', 'AC · 物理防御下限'],
  ac_max: ['防御上限', '战斗属性', 'AC2 · 物理防御上限'],
  mac_min: ['魔防下限', '战斗属性', 'MAC · 魔法防御下限'],
  mac_max: ['魔防上限', '战斗属性', 'MAC2 · 魔法防御上限'],
  max_health: ['生命上限', '战斗属性', 'HP · 生命值上限'],
  max_mp: ['魔法上限', '战斗属性', 'MP · 魔法值上限'],
  accuracy: ['准确', '战斗属性', 'Accuracy · 命中准确'],
  agility: ['敏捷', '战斗属性', 'Agility · 闪避敏捷'],
  luck: ['幸运', '战斗属性', 'Luck · 幸运值'],
  attack: ['基础攻击', '战斗属性', 'Attack · 怪物基础攻击'],
  defense: ['基础防御', '战斗属性', 'Defense · 怪物基础防御'],
  mr: ['魔御', '战斗属性', 'MR · 魔法防御'],
  heal_amount: ['回复生命', '战斗属性', 'HealAmount · 使用回复生命'],
  heal_mp: ['回复魔法', '战斗属性', 'HealMP · 使用回复魔法'],
  use_effect: ['使用效果', '特殊效果', 'UseEffect · 道具触发效果'],
  learns_skill: ['学习技能', '特殊效果', 'LearnsSkill · 使用后习得技能'],

  // ── 战斗属性（原版 stats.* 平铺形态，与 Demo 同义） ──
  'stats.min_dc': ['攻击下限', '战斗属性', 'DC · 原版 stats 平铺字段'],
  'stats.max_dc': ['攻击上限', '战斗属性', 'DC2 · 原版 stats 平铺字段'],
  'stats.min_mc': ['魔法下限', '战斗属性', 'MC · 原版 stats 平铺字段'],
  'stats.max_mc': ['魔法上限', '战斗属性', 'MC2 · 原版 stats 平铺字段'],
  'stats.min_sc': ['道术下限', '战斗属性', 'SC · 原版 stats 平铺字段'],
  'stats.max_sc': ['道术上限', '战斗属性', 'SC2 · 原版 stats 平铺字段'],
  'stats.ac_min': ['防御下限', '战斗属性', 'AC · 原版 stats 平铺字段'],
  'stats.ac_max': ['防御上限', '战斗属性', 'AC2 · 原版 stats 平铺字段'],
  'stats.mac_min': ['魔防下限', '战斗属性', 'MAC · 原版 stats 平铺字段'],
  'stats.mac_max': ['魔防上限', '战斗属性', 'MAC2 · 原版 stats 平铺字段'],
  'stats.max_health': ['生命上限', '战斗属性', 'HP · 原版 stats 平铺字段'],
  'stats.max_mp': ['魔法上限', '战斗属性', 'MP · 原版 stats 平铺字段'],
  'stats.accuracy': ['准确', '战斗属性', 'Accuracy · 原版 stats 平铺字段'],
  'stats.agility': ['敏捷', '战斗属性', 'Agility · 原版 stats 平铺字段'],
  'stats.luck': ['幸运', '战斗属性', 'Luck · 原版 stats 平铺字段'],
  'stats.heal_amount': ['回复生命', '战斗属性', 'HealAmount · 原版 stats 平铺字段'],
  'stats.heal_mp': ['回复魔法', '战斗属性', 'HealMP · 原版 stats 平铺字段'],

  // ── 怪物属性 ──
  original_monster_id: ['原版编号', '基础信息', 'OrigIdx · 原版怪物表主键'],
  monster_id: ['怪物编号', '基础信息', 'Idx · 怪物表主键'],
  level: ['等级', '怪物属性', 'Lvl · 怪物等级'],
  experience: ['经验', '怪物属性', 'Exp · 击杀经验'],
  exp_reward: ['经验', '怪物属性', 'Exp · 击杀经验奖励'],
  is_boss: ['是否 BOSS', '怪物属性', 'Boss · BOSS 标记'],
  is_elite: ['精英怪', '怪物属性', 'Elite · 是否精英'],
  undead: ['亡灵', '怪物属性', 'Undead · 亡灵系标记'],
  element: ['种族 / 元素', '怪物属性', 'Race · 种族或元素属性'],
  view_range: ['视野', '怪物属性', 'ViewRange · 警戒视野'],
  cool_eye: ['痴身', '怪物属性', 'CoolEye · 冷却 / 痴身参数'],
  attack_delay: ['攻击间隔(ms)', '怪物属性', 'AttackSPD · 攻击间隔毫秒'],
  move_delay: ['移动间隔(ms)', '怪物属性', 'MoveSPD · 移动间隔毫秒'],
  move_speed: ['移动速度', '怪物属性', 'MoveSpeed · 移动速度'],
  hp_regen: ['生命回复', '怪物属性', 'HpRegen · 生命再生'],
  mp_regen: ['魔法回复', '怪物属性', 'MpRegen · 魔法再生'],
  drop_table_id: ['掉落表', '怪物属性', 'DropTable · 关联掉落表'],
  flag: ['标记', '怪物属性', 'Flag · 内部标记'],
  level_req: ['等级要求', '使用需求', 'LevelReq · 进入等级要求'],

  // ── 地图与刷怪 ──
  map_id: ['地图编号', '地图与刷怪', 'MapId · 地图主键'],
  title_text: ['地图名', '基础信息', 'Name · 地图显示名称'],
  grid_w: ['宽（格）', '地图与刷怪', 'Width · 地图格宽'],
  grid_h: ['高（格）', '地图与刷怪', 'Height · 地图格高'],
  map_pack_id: ['瓦片包', '地图与刷怪', 'MapPack · 瓦片资源包'],
  is_safe_zone: ['安全区', '地图与刷怪', 'SafeZone · 是否安全区'],
  spawn_key: ['刷怪键', '地图与刷怪', 'SpawnKey · 刷怪区标识'],
  player_spawn_grid: ['玩家出生点', '地图与刷怪', 'PlayerSpawn · 默认出生格'],
  entry_spawns: ['入口点', '地图与刷怪', 'EntrySpawns · 入口出生点'],
  external_links: ['出入口连接', '地图与刷怪', 'ExternalLinks · 地图连接'],
};

// 常见配置项 / 传奇3 原始列名 → 规范字段 key（保留英文旧名作副标题/tooltip）
const CONFIG_ALIASES = {
  idx: 'item_id',
  origidx: 'original_item_id',
  itemid: 'item_id',
  stdmode: 'item_type',
  stdmodeorig: 'item_type',
  need: 'required_class',
  needlevel: 'required_amount',
  needgender: 'required_gender',
  needtype: 'required_type',
  min_dc: 'min_dc',
  max_dc: 'max_dc',
  mindc: 'min_dc',
  maxdc: 'max_dc',
  dc: 'min_dc',
  dc2: 'max_dc',
  min_mc: 'min_mc',
  max_mc: 'max_mc',
  minmc: 'min_mc',
  maxmc: 'max_mc',
  mc: 'min_mc',
  mc2: 'max_mc',
  min_sc: 'min_sc',
  max_sc: 'max_sc',
  minsc: 'min_sc',
  maxsc: 'max_sc',
  sc: 'min_sc',
  sc2: 'max_sc',
  ac_min: 'ac_min',
  ac_max: 'ac_max',
  acmin: 'ac_min',
  acmax: 'ac_max',
  ac: 'ac_min',
  ac2: 'ac_max',
  mac_min: 'mac_min',
  mac_max: 'mac_max',
  macmin: 'mac_min',
  macmax: 'mac_max',
  mac: 'mac_min',
  mac2: 'mac_max',
  hp: 'max_health',
  mp: 'max_mp',
  duramax: 'max_durability',
  maxstack: 'max_stack',
  price: 'price',
  weight: 'weight',
  name: 'display_name',
  desc: 'description',
  quality: 'rarity',
  shape: 'shape',
  suitidx: 'set_id',
  accuracy: 'accuracy',
  agility: 'agility',
  luck: 'luck',
  healamount: 'heal_amount',
  healmp: 'heal_mp',
  levelreq: 'level_req',
};

// 未在源数据直接映射、但评审点名的旧列名（说明来自 mir3.js unmapped，不伪造可编辑字段）
const LEGACY_LABELS = {
  Looks: ['外观编号', '装备与外观', 'Looks · 源数据以 weapon_shape / armor_shape / helmet_shape 表达'],
};

// 按分类区分同名字段（如 Idx 在原版道具 / 怪物分类的含义）
const CATEGORY_OVERRIDES = {
  item_id: { original_item: 'original_item_id', original_monster: 'original_monster_id', monster: 'monster_id' },
  idx: { original_item: 'original_item_id', original_monster: 'original_monster_id', monster: 'monster_id' },
};

function normalizeKey(key) {
  return String(key).replace(/^stats\./, '').replace(/[^a-z0-9]/gi, '').toLowerCase();
}
function resolve(key, category) {
  if (typeof key !== 'string' || !key.trim()) return null;
  const trimmed = key.trim();
  if (Object.prototype.hasOwnProperty.call(ENTRIES, trimmed)) {
    const target = (CATEGORY_OVERRIDES[trimmed] && category && CATEGORY_OVERRIDES[trimmed][category]) || trimmed;
    return { canonical: target, entry: ENTRIES[target], raw: trimmed };
  }
  if (Object.prototype.hasOwnProperty.call(LEGACY_LABELS, trimmed)) {
    return { canonical: trimmed, entry: LEGACY_LABELS[trimmed], raw: trimmed };
  }
  const norm = normalizeKey(trimmed);
  const canonical = CONFIG_ALIASES[norm];
  if (canonical && ENTRIES[canonical]) {
    const target = (CATEGORY_OVERRIDES[canonical] && category && CATEGORY_OVERRIDES[canonical][category])
      || (CATEGORY_OVERRIDES[norm] && category && CATEGORY_OVERRIDES[norm][category])
      || canonical;
    return { canonical: target, entry: ENTRIES[target], raw: trimmed };
  }
  return null;
}

/** 中文主标签；未知 key 原样返回，不臆造 */
export function labelOf(key, category) {
  const hit = resolve(key, category);
  return hit ? hit.entry[0] : key;
}

/** 中文分组名；未知 key 原样返回 */
export function groupOf(key, category) {
  const hit = resolve(key, category);
  return hit ? hit.entry[1] : key;
}

/** tooltip：包含原始英文 key 与传奇3字段名/说明；未知 key 原样返回 */
export function hintOf(key, category) {
  const hit = resolve(key, category);
  if (!hit) return key;
  const desc = hit.entry[2].startsWith(`${hit.raw} · `) ? hit.entry[2].slice(hit.raw.length + 3) : hit.entry[2];
  return `原始字段：${hit.raw} · ${desc}`;
}

/** 是否已知字段 */
export function hasLabel(key, category) {
  return resolve(key, category) !== null;
}

/** 主副标签：「攻击下限（min_dc）」；未知 key 且有后端 schema 标签时沿用 schema 标签，否则原样返回 */
export function displayLabel(key, category, fallbackLabel) {
  if (hasLabel(key, category)) return `${labelOf(key, category)}（${key}）`;
  if (typeof fallbackLabel === 'string' && fallbackLabel.trim() && fallbackLabel !== key) return `${fallbackLabel}（${key}）`;
  return key;
}

/** 已登记字段 key（供覆盖率统计） */
export const KNOWN_KEYS = Object.keys(ENTRIES);
