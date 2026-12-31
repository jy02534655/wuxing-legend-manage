// panelFields.js — 面板字段白名单与过滤（纯函数，供 ObjectEditor visibleFields 与 ui_cards.test.mjs 共用）
// 原则：属性页签默认只显示玩家 / 策划可见字段；内部诊断字段（source_fields / stats_raw / flags 等）不进默认表单。

// 原版道具（original_item，flat 形态：stats.* 为顶层键）
export const ITEM_ORIGINAL_VISIBLE = [
  'original_item_id', 'display_name', 'item_type', 'weight', 'price', 'max_stack', 'stackable',
  'max_durability', 'rarity', 'required_class', 'required_gender', 'required_type', 'required_amount',
  'equip_slot', 'shape', 'image', 'description', 'set_id',
  'stats.min_dc', 'stats.max_dc', 'stats.min_mc', 'stats.max_mc', 'stats.min_sc', 'stats.max_sc',
  'stats.ac_min', 'stats.ac_max', 'stats.mac_min', 'stats.mac_max', 'stats.max_health', 'stats.max_mp',
  'stats.accuracy', 'stats.agility', 'stats.luck', 'stats.heal_amount', 'stats.heal_mp',
];

// 演示层道具（item）
export const ITEM_DEMO_VISIBLE = [
  'item_id', 'display_name', 'item_type', 'weight', 'price', 'max_stack', 'stackable', 'max_durability',
  'rarity', 'description', 'required_class', 'required_amount', 'required_gender', 'required_type',
  'equip_slot', 'weapon_shape', 'armor_shape', 'helmet_shape', 'poison_shape', 'use_effect',
  'learns_skill', 'char_class', 'heal_amount', 'heal_mp', 'set_id',
  'min_dc', 'max_dc', 'min_mc', 'max_mc', 'min_sc', 'max_sc', 'ac_min', 'ac_max', 'mac_min', 'mac_max',
  'max_health', 'max_mp', 'accuracy', 'agility', 'luck',
];

// 原版怪物（original_monster）
export const MONSTER_ORIGINAL_VISIBLE = [
  'original_monster_id', 'display_name', 'name', 'level', 'experience', 'is_boss', 'undead',
  'view_range', 'cool_eye', 'attack_delay', 'move_delay', 'defense', 'mr', 'flag',
  'stats.max_health', 'stats.min_dc', 'stats.max_dc', 'stats.min_mc', 'stats.max_mc',
  'stats.min_sc', 'stats.max_sc', 'stats.ac_min', 'stats.ac_max', 'stats.mac_min', 'stats.mac_max',
  'stats.accuracy', 'stats.agility', 'stats.luck',
];

// 演示层怪物（monster）
export const MONSTER_DEMO_VISIBLE = [
  'monster_id', 'display_name', 'element', 'is_elite', 'drop_table_id', 'max_health', 'exp_reward',
  'min_dc', 'max_dc', 'ac_min', 'ac_max', 'mac_min', 'mac_max', 'attack', 'defense', 'mr',
  'accuracy', 'agility', 'luck', 'move_speed', 'hp_regen', 'mp_regen',
];

// 地图（spawn_regions 由 SpawnRegionsEditor 专用编辑，不从通用表单重复改）
export const MAP_VISIBLE = [
  'map_id', 'title_text', 'grid_w', 'grid_h', 'map_pack_id', 'level_req', 'is_safe_zone',
  'spawn_key', 'player_spawn_grid', 'entry_spawns', 'external_links',
];

// P1-7：药品可见字段（复用 potionView.js PLAYER_VISIBLE_KEYS 口径）
export const ITEM_POTION_VISIBLE = [
  'display_name', 'image', 'description', 'heal_amount', 'mana_amount', 'heal_hp', 'heal_mp',
  'can_auto_pot', 'auto_pot_cooldown', 'cooldown', 'use_effect', 'required_type',
  'required_amount', 'required_class', 'weight', 'price', 'max_stack',
];
// P1-7：武器可见字段
export const ITEM_WEAPON_VISIBLE = [
  'display_name', 'image', 'description', 'item_type', 'required_class', 'required_gender',
  'equip_slot', 'shape', 'rarity', 'weight', 'price',
  'stats.min_dc', 'stats.max_dc', 'stats.min_mc', 'stats.max_mc', 'stats.min_sc', 'stats.max_sc',
  'stats.ac_min', 'stats.ac_max', 'stats.accuracy', 'stats.agility', 'stats.luck',
];
// P1-7：衣服护甲可见字段
export const ITEM_ARMOR_VISIBLE = [
  'display_name', 'image', 'description', 'item_type', 'required_class', 'required_gender',
  'equip_slot', 'shape', 'rarity', 'weight', 'price', 'max_durability',
  'stats.ac_min', 'stats.ac_max', 'stats.mac_min', 'stats.mac_max',
  'stats.max_health', 'stats.accuracy', 'stats.agility', 'stats.luck',
];
// P1-7：头盔可见字段
export const ITEM_HELMET_VISIBLE = [
  'display_name', 'image', 'description', 'item_type', 'required_class', 'required_gender',
  'equip_slot', 'shape', 'rarity', 'weight', 'price', 'max_durability',
  'stats.ac_min', 'stats.ac_max', 'stats.mac_min', 'stats.mac_max',
  'stats.max_health', 'stats.accuracy', 'stats.agility', 'stats.luck',
];
// P1-7：首饰可见字段
export const ITEM_ACCESSORY_VISIBLE = [
  'display_name', 'image', 'description', 'item_type', 'required_class', 'required_gender',
  'equip_slot', 'shape', 'rarity', 'weight', 'price',
  'stats.min_mc', 'stats.max_mc', 'stats.mac_min', 'stats.mac_max',
  'stats.accuracy', 'stats.agility', 'stats.luck',
];
// P1-7：材料可见字段
export const ITEM_MATERIAL_VISIBLE = [
  'display_name', 'image', 'description', 'item_type', 'weight', 'price', 'max_stack', 'stackable',
  'rarity',
];

export function visibleFieldsFor(kind, sourceCategory, group) {
  if (kind === 'item') {
    if (sourceCategory === 'item') return ITEM_DEMO_VISIBLE;
    // P1-7：按组裁剪道具字段
    if (group === 'potion') return ITEM_POTION_VISIBLE;
    if (group === 'weapon') return ITEM_WEAPON_VISIBLE;
    if (group === 'armor') return ITEM_ARMOR_VISIBLE;
    if (group === 'helmet') return ITEM_HELMET_VISIBLE;
    if (group === 'accessory') return ITEM_ACCESSORY_VISIBLE;
    if (group === 'material') return ITEM_MATERIAL_VISIBLE;
    return ITEM_ORIGINAL_VISIBLE;
  }
  if (kind === 'monster') return sourceCategory === 'monster' ? MONSTER_DEMO_VISIBLE : MONSTER_ORIGINAL_VISIBLE;
  if (kind === 'map') return MAP_VISIBLE;
  return null;
}

// 过滤字段数组：保留不在编辑器 schema 中的白名单项无意义，按字段 key 命中；
// 成对字段（pairLead）的另一半自动补齐，避免上下限拆成两个孤立场。
export function filterVisibleFields(fields, visibleFields) {
  const list = Array.isArray(fields) ? fields : [];
  if (!Array.isArray(visibleFields) || !visibleFields.length) return list.slice();
  const allow = new Set(visibleFields);
  for (const f of list) {
    if (f && f.pairLead && f.pair && allow.has(f.key)) allow.add(f.pair);
  }
  const out = list.filter((f) => f && allow.has(f.key));
  // 白名单里没有命中的字段时退回全部字段，避免把一个空表单当成「没有可编辑字段」
  return out.length ? out : list.slice();
}

// ── 兼容补充导出（详情面板与卡片辅助共用） ──
export const ITEM_HIDDEN_FIELDS = new Set([
  'item_type_id', 'internal_name', 'stats_raw', 'unsupported_stats', 'source_fields',
  'flags', 'sell_rate', 'shape', 'part_count', 'equipment_categories', 'original_item_type',
]);
export const MONSTER_HIDDEN_FIELDS = new Set([
  'internal_name', 'source_fields', 'flags', 'stats_raw',
]);
export const MAP_HIDDEN_FIELDS = new Set([
  'source_fields', 'flags', 'internal_name',
]);

export function filterEditor(editor, hidden) {
  if (!editor || !Array.isArray(editor.groups)) return editor;
  const hiddenSet = hidden instanceof Set ? hidden : new Set(hidden || []);
  const groups = [];
  for (const g of editor.groups) {
    const fields = (g.fields || []).filter((f) => {
      if (!f) return false;
      if (hiddenSet.has(f.key)) return false;
      if (f.pair && hiddenSet.has(f.pair)) return false;
      return true;
    });
    if (fields.length) groups.push({ ...g, fields });
  }
  return { ...editor, groups, unmapped: (editor.unmapped || []).filter((u) => !hiddenSet.has(u && u.key)) };
}

export function filterAssetEditor(asset, hidden) {
  if (!asset) return asset;
  return { ...asset, editor: filterEditor(asset.editor, hidden) };
}

export function resolveAssetIds(data, assets) {
  const primaryId = (assets && assets.primary && (assets.primary.id || assets.primary.asset_id))
    || (data && data.primary && data.primary.asset_id)
    || (data && data.asset_id) || '';
  const linkedId = (assets && assets.linked && (assets.linked.id || assets.linked.asset_id))
    || (data && data.linked && data.linked.asset_id)
    || (data && data.linked_asset_id) || '';
  return { primaryId, linkedId };
}

export function mapSummaryText(summary) {
  if (!summary || !summary.regions) return '无刷怪区';
  const parts = [];
  if (summary.kinds !== undefined) parts.push(`怪种 ${summary.kinds}`);
  parts.push(`区域 ${summary.regions}`);
  if (summary.has_boss) parts.push('BOSS 1');
  if (summary.lv_min !== undefined && summary.lv_min !== null) parts.push(`Lv ${summary.lv_min}–${summary.lv_max ?? summary.lv_min}`);
  return parts.join(' · ');
}

export function fmtValue(v) {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? '是' : '否';
  if (Array.isArray(v)) return v.length ? v.map(fmtValue).join(', ') : '—';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}
