// potionView.js — 药品专用「玩家可见属性」与「关联配置」纯逻辑（AI / AB-PLAN-53 / A159）
// 口径：与 server/src/core/taxonomy.js 的 classifyItem().group === 'potion' 严格一致，
//   不篡改后端分类字段、不臆造关联；玩家可见区只保留玩家能感知的属性，内部字段一律排除。
// 字段白名单依据：docs/需求评审-管理台卡片化与领域细化-2026-12-30.md §2 Q2 + 用户 R2 口径
//   （排除 weight / price / max_durability / flags / source_fields / stats_raw 等内部字段）。
import { displayLabel } from './fieldLabels.js';

// 玩家可见属性白名单（顺序即展示顺序）；value 由真实 data 投影，缺失不补默认值
export const PLAYER_VISIBLE_KEYS = [
  'display_name',
  'image',
  'description',
  'heal_amount',
  'mana_amount',
  'heal_hp',
  'heal_mp',
  'can_auto_pot',
  'auto_pot_cooldown',
  'cooldown',
  'use_effect',
  'required_type',
  'required_amount',
  'required_class',
];

// stats 内与玩家感知直接相关的回复字段（按 taxonomy POTION_RULES.statHealFields 对齐）
export const STAT_HEAL_LABELS = {
  max_health: { label: '回复生命', key: 'max_health', unit: 'HP' },
  max_mp: { label: '回复魔法', key: 'max_mp', unit: 'MP' },
};

// 明确禁止进入玩家可见区的内部字段（含嵌套对象与 stats 平铺键）
export const INTERNAL_FIELD_DENYLIST = [
  'item_type_id', 'internal_name', 'stats_raw', 'unsupported_stats', 'source_fields',
  'flags', 'sell_rate', 'shape', 'part_count', 'equipment_categories', 'original_item_type',
  'weight', 'price', 'max_durability', 'max_stack', 'stackable', 'rarity', 'original_rarity',
  'set_id', 'equip_slot', 'buff_icon', 'retired', 'item_id', 'original_item_id', 'item_type',
];

const USE_EFFECT_TEXT = {
  heal: '回复生命',
  restore_hp: '回复生命',
  restore_mp: '回复魔法',
  recover: '恢复',
  potion: '药水',
};

function isEmpty(v) {
  return v === undefined || v === null || v === '';
}

function statOf(data, key) {
  if (!data || typeof data !== 'object') return undefined;
  if (data.stats && typeof data.stats === 'object' && data.stats[key] !== undefined) return data.stats[key];
  return data[`stats.${key}`] !== undefined ? data[`stats.${key}`] : data[key];
}

function statValue(data, key) {
  if (!data || typeof data !== 'object') return undefined;
  if (data.stats && typeof data.stats === 'object' && data.stats[key] !== undefined) return data.stats[key];
  if (data[`stats.${key}`] !== undefined) return data[`stats.${key}`];
  return undefined;
}

function preferredName(data) {
  if (!data || typeof data !== 'object') return '';
  return String(data.display_name || data.name || data.internal_name || '');
}

/**
 * 药品判定，与 server/src/core/taxonomy.js 的 POTION_RULES + classifyItem().group === 'potion' 严格一致。
 * - card.group 明确提供时：必须 === 'potion'（且非药品道具即使 data 命中规则也不算，避免与后端分类不一致）
 * - card.group 缺失时：按 POTION_RULES 同源规则判定（与 classifyItem('original_item', data) 的 consumable 分支一致）
 */
const POTION_NAME_PATTERNS = [
  '金创药', '急救丸', '魔法药', '清心丸', '太阳水', '万年雪霜', '鸡血',
  '鹿茸', '六味地黄草', '生命药水', '法力药水', '回生',
];
const POTION_EFFECT_PATTERNS = ['heal', 'restore_hp', 'restore_mp', 'recover', 'potion'];
const HEAL_FIELDS = ['heal_amount', 'mana_amount', 'heal_hp', 'heal_mp'];
const STAT_HEAL_FIELDS = ['max_health', 'max_mp', 'heal_amount', 'mana_amount', 'heal_hp', 'heal_mp'];
// 增益药：stats 战斗属性 / 名称（与 server taxonomy.js POTION_RULES.buff* 对齐）
const BUFF_STAT_FIELDS = [
  'max_dc', 'min_dc', 'max_mc', 'min_mc', 'max_sc', 'min_sc',
  'ac_max', 'ac_min', 'mac_max', 'mac_min', 'luck', 'accuracy', 'agility', 'poison_evade',
];
const BUFF_NAME_PATTERNS = ['神水', '药水', '祝福油', '修复油', '战神油', '补品', '补药', '盒子'];
const BUFF_STAT_LABELS = {
  max_dc: '攻击上限', min_dc: '攻击下限', max_mc: '魔法上限', min_mc: '魔法下限',
  max_sc: '道术上限', min_sc: '道术下限', ac_max: '防御上限', ac_min: '防御下限',
  mac_max: '魔防上限', mac_min: '魔防下限', luck: '幸运', accuracy: '准确', agility: '敏捷', poison_evade: '毒物躲避',
};

function nonZero(v) {
  return v !== undefined && v !== null && v !== '' && Number(v) !== 0;
}

function matchPotionRules(data) {
  if (!data || typeof data !== 'object') return false;
  if (data.can_auto_pot === true) return true;
  for (const f of HEAL_FIELDS) if (nonZero(data[f])) return true;
  for (const f of STAT_HEAL_FIELDS) if (nonZero(statOf(data, f))) return true;
  const name = preferredName(data);
  if (name && POTION_NAME_PATTERNS.some((p) => name.includes(p))) return true;
  const eff = String(data.use_effect || '').toLowerCase();
  if (eff && POTION_EFFECT_PATTERNS.some((p) => eff.includes(p))) return true;
  for (const f of BUFF_STAT_FIELDS) if (nonZero(statOf(data, f))) return true;
  if (name && BUFF_NAME_PATTERNS.some((p) => name.includes(p))) return true;
  return false;
}

export function isPotion(card, data) {
  const group = card && typeof card === 'object' ? card.group : undefined;
  if (group !== undefined && group !== null && group !== '') return group === 'potion';
  const type = String(data?.item_type || '');
  const category = card?.source_category || '';
  // 严格镜像 classifyItem：Demo 层 item_type='potion'；R 层 consumable 命中 POTION_RULES
  if (category === 'item') return type === 'potion';
  if (category === 'original_item') return type === 'consumable' && matchPotionRules(data);
  return type === 'potion' || (type === 'consumable' && matchPotionRules(data));
}

/**
 * 玩家可见属性摘要：返回 [{ key, label, sublabel, displayLabel, value, text }]
 * - 只接受 PLAYER_VISIBLE_KEYS 与 stats 中的回复字段；未知字段与内部字段一律不进玩家可见区
 * - 原 ObjectEditor 可继续编辑完整字段（两步发布），本函数只做只读展示投影
 */
// 未在 fieldLabels.js 登记的药品专属字段的中文 fallback（仍保留英文 key 副标题）
const FIELD_FALLBACK = {
  mana_amount: '回复魔法量',
  heal_hp: '回复生命量',
  heal_mp: '回复魔法量',
  can_auto_pot: '可自动喝药',
  auto_pot_cooldown: '自动喝药冷却',
  cooldown: '冷却时间',
};

export function playerVisibleFields(data) {
  const d = data && typeof data === 'object' ? data : {};
  const rows = [];
  const push = (key, value, text, extra = {}) => {
    if (isEmpty(value) && isEmpty(text)) return;
    const dl = displayLabel(key, 'item', FIELD_FALLBACK[key] || extra.fallbackLabel);
    rows.push({
      key,
      label: dl.replace(/（[^）]*$/, ''),
      sublabel: key,
      displayLabel: dl,
      value,
      text: text ?? String(value),
      ...extra,
    });
  };

  // 名称（含 demo 层 display_name 兜底）
  const name = preferredName(d);
  if (!isEmpty(name)) push('display_name', name, name);

  // 图标：仅展示资源编号，不伪造图片 URL
  if (!isEmpty(d.image)) push('image', d.image, `图标 #${d.image}`);

  if (!isEmpty(d.description)) push('description', d.description, String(d.description));

  // 回复 HP / MP：兼容顶层与 stats 嵌套（R 层）两种真实口径
  const hp = [d.heal_amount, d.heal_hp, statValue(d, 'max_health'), statValue(d, 'heal_amount'), statValue(d, 'heal_hp')]
    .find((v) => !isEmpty(v) && Number(v) !== 0);
  const mp = [d.mana_amount, d.heal_mp, statValue(d, 'max_mp'), statValue(d, 'mana_amount'), statValue(d, 'heal_mp')]
    .find((v) => !isEmpty(v) && Number(v) !== 0);
  if (!isEmpty(hp)) push('heal_amount', hp, `+${hp} HP`, { unit: 'HP' });
  if (!isEmpty(mp)) push('mana_amount', mp, `+${mp} MP`, { unit: 'MP' });

  // 增益属性（增益药）：只列玩家能看到的战斗属性加成
  for (const k of BUFF_STAT_FIELDS) {
    const v = statValue(d, k);
    if (!isEmpty(v) && Number(v) !== 0) push(k, v, `${BUFF_STAT_LABELS[k] || k} +${v}`, { fallbackLabel: BUFF_STAT_LABELS[k] || k });
  }

  // 自动喝药与冷却（仅真实存在字段时显示）
  if (d.can_auto_pot !== undefined && d.can_auto_pot !== null) {
    push('can_auto_pot', d.can_auto_pot, d.can_auto_pot === true || d.can_auto_pot === 'true' ? '可自动喝药' : '不可自动喝药');
  }
  for (const k of ['auto_pot_cooldown', 'cooldown']) {
    if (!isEmpty(d[k])) push(k, d[k], `${d[k]} 秒`);
  }

  // 使用限制：等级与职业（仅真实存在字段时显示）
  const reqType = String(d.required_type || '').trim();
  const reqClass = String(d.required_class || '').trim();
  const reqAmount = d.required_amount;
  if (reqType && reqType !== 'None' && !isEmpty(reqAmount)) {
    push('required_amount', `${reqType} ${reqAmount}`, `${reqType} ${reqAmount}`, { fallbackLabel: '使用等级' });
  } else if (!isEmpty(reqAmount) && Number(reqAmount) > 0) {
    push('required_amount', reqAmount, `需求等级 ${reqAmount}`, { fallbackLabel: '使用等级' });
  }
  if (reqClass && reqClass !== 'All' && reqClass !== 'None') {
    push('required_class', reqClass, `职业限制：${reqClass}`);
  }
  if (!isEmpty(d.use_effect)) {
    const eff = String(d.use_effect);
    push('use_effect', eff, USE_EFFECT_TEXT[eff] || eff);
  }

  return rows;
}

export const NO_RELATED_CONFIGS = '无关联配置';
const RELATION_LABEL = {
  shop: '商店售卖',
  drop: '掉落配置',
  quest: '任务奖励',
  set: '套装关联',
  prob: '概率表',
  spawn: '刷怪配置',
};

/**
 * 关联配置摘要：只汇总真实存在的关联，不伪造条目；全部为空时返回一条「无关联配置」提示。
 * 入参 relations 兼容 GET /api/assets/:id/refs 返回的 { out, in, prob, textRefs, impact }。
 */
export function relatedConfigs(data, relations) {
  const rel = relations && typeof relations === 'object' ? relations : {};
  const impact = rel.impact && typeof rel.impact === 'object' ? rel.impact : {};
  const groups = [];

  const add = (kind, items) => {
    const clean = (items || []).filter((x) => x && typeof x === 'object');
    if (!clean.length) return;
    groups.push({
      kind,
      label: RELATION_LABEL[kind] || kind,
      count: clean.length,
      items: clean.map((x) => ({
        id: x.id || x.asset_id || '',
        name: x.name || x.biz_key || x.table_key || x.map || '',
        detail: [x.biz_key, x.table_key, x.relation, x.value].filter(Boolean).join(' · '),
      })),
    });
  };

  add('shop', impact.shops);
  add('drop', impact.drops);
  add('quest', impact.quests);
  add('set', Array.isArray(data?.set) ? data.set : (data?.set ? [data.set] : []));
  // 概率表 / 文本引用 / asset_relation 边（只在没有重复统计的商店/掉落/任务时补充）
  add('prob', rel.prob);
  add('spawn', impact.spawns);
  const relIn = Array.isArray(impact.relations) ? impact.relations : (Array.isArray(rel.in) ? rel.in : []);
  const covered = new Set(groups.flatMap((g) => g.items.map((i) => i.id).filter(Boolean)));
  const extra = relIn.filter((r) => !r || !r.from_id || !covered.has(r.from_id));
  if (extra.length) add('set', extra.map((r) => ({ id: r.from_id, name: r.from_name || r.from_biz_key || r.from_id, relation: r.relation })));

  if (!groups.length) return { hasAny: false, emptyText: NO_RELATED_CONFIGS, groups: [] };
  return { hasAny: true, emptyText: '', groups };
}

export default { isPotion, playerVisibleFields, relatedConfigs, PLAYER_VISIBLE_KEYS, INTERNAL_FIELD_DENYLIST, NO_RELATED_CONFIGS };
