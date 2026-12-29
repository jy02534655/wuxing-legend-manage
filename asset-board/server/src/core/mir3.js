// mir3.js — 传奇3（Mir3）语义字段映射层（模块 A）
// 源 JSON 的 key 保持不变（不直接改源 key），这里只定义「传奇3 字段名 → 源 key」的语义映射，
// 用于专用编辑器（分组 / 中文标签 / 成对上下限 / 只读 / 枚举引用 / 筛选）。
import fs from 'node:fs';
import path from 'node:path';

// 每个分类：groups[].fields[] = { key(源 key), mir3(传奇3 字段名), label(中文名), group, readonly?, pair?, min?, max?, hint? }
export const EDITORS = {
  item: {
    title: '物品 / 装备属性',
    preview: 'icon',
    nameField: 'display_name',
    quick: ['基础', '需求', '战斗'],
    groups: [
      { name: '基础', fields: [
        { key: 'item_id', mir3: 'Idx', label: '物品编号', readonly: true },
        { key: 'display_name', mir3: 'Name', label: '名称', required: true, unique: true },
        { key: 'weight', mir3: 'Weight', label: '重量', min: 0, max: 65535 },
        { key: 'max_durability', mir3: 'DuraMax', label: '最大耐久', min: 0, max: 2147483647 },
        { key: 'max_stack', mir3: 'MaxStack', label: '堆叠上限', min: 1, max: 99999 },
        { key: 'price', mir3: 'Price', label: '价格', min: 0, max: 2147483647 },
        { key: 'description', mir3: 'Desc', label: '描述' },
      ] },
      { name: '需求', fields: [
        { key: 'required_class', mir3: 'Need', label: '需要职业' },
        { key: 'required_amount', mir3: 'NeedLevel', label: '需要等级 / 数量', min: 0, max: 99999, hint: 'required_type=Level 时为需要等级' },
        { key: 'required_gender', mir3: 'NeedGender', label: '需要性别' },
        { key: 'required_type', mir3: 'NeedType', label: '需要类型' },
      ] },
      { name: '战斗', fields: [
        { key: 'min_dc', mir3: 'DC', label: '攻击下限', pair: 'max_dc', pairLead: true, min: 0, max: 2147483647 },
        { key: 'max_dc', mir3: 'DC2', label: '攻击上限', pair: 'min_dc', min: 0, max: 2147483647 },
        { key: 'min_mc', mir3: 'MC', label: '魔法下限', pair: 'max_mc', pairLead: true, min: 0, max: 2147483647 },
        { key: 'max_mc', mir3: 'MC2', label: '魔法上限', pair: 'min_mc', min: 0, max: 2147483647 },
        { key: 'min_sc', mir3: 'SC', label: '道术下限', pair: 'max_sc', pairLead: true, min: 0, max: 2147483647 },
        { key: 'max_sc', mir3: 'SC2', label: '道术上限', pair: 'min_sc', min: 0, max: 2147483647 },
        { key: 'ac_min', mir3: 'AC', label: '防御下限', pair: 'ac_max', pairLead: true, min: 0, max: 2147483647 },
        { key: 'ac_max', mir3: 'AC2', label: '防御上限', pair: 'ac_min', min: 0, max: 2147483647 },
        { key: 'mac_min', mir3: 'MAC', label: '魔防下限', pair: 'mac_max', pairLead: true, min: 0, max: 2147483647 },
        { key: 'mac_max', mir3: 'MAC2', label: '魔防上限', pair: 'mac_min', min: 0, max: 2147483647 },
        { key: 'max_health', mir3: 'HP', label: '生命上限', min: 0, max: 2147483647 },
        { key: 'max_mp', mir3: 'MP', label: '魔法上限', min: 0, max: 2147483647 },
        { key: 'accuracy', mir3: 'Accuracy', label: '准确', min: 0, max: 65535 },
        { key: 'agility', mir3: 'Agility', label: '敏捷', min: 0, max: 65535 },
        { key: 'luck', mir3: 'Luck', label: '幸运', min: -10, max: 10 },
        { key: 'poison_evade', mir3: 'PoisonEvade', label: '毒物躲避', min: 0, max: 100 },
        { key: 'heal_amount', mir3: 'HealAmount', label: '回复生命', min: 0, max: 2147483647 },
        { key: 'heal_mp', mir3: 'HealMP', label: '回复魔法', min: 0, max: 2147483647 },
        { key: 'mp_cost', mir3: 'MpCost', label: '魔法消耗', min: 0, max: 65535 },
      ] },
      { name: '类型与外观', fields: [
        { key: 'item_type', mir3: 'StdMode', label: '物品类型', enumRef: 'item.item_type', filter: true },
        { key: 'equip_slot', mir3: 'EquipSlot', label: '装备槽' },
        { key: 'weapon_shape', mir3: 'Shape', label: '外观代码（武器）', min: 0, max: 65535, hint: '仅武器使用' },
        { key: 'armor_shape', mir3: 'Shape', label: '外观代码（衣服）', min: 0, max: 65535, hint: '仅衣服使用' },
        { key: 'helmet_shape', mir3: 'Shape', label: '外观代码（头盔）', min: 0, max: 65535, hint: '仅头盔使用' },
        { key: 'poison_shape', mir3: 'Shape', label: '外观代码（毒药）', min: 0, max: 65535 },
        { key: 'rarity', mir3: 'Quality', label: '品质', min: 0, max: 10, filter: true },
      ] },
      { name: '特殊', fields: [
        { key: 'can_sell', mir3: 'CanSell', label: '可出售' },
        { key: 'stackable', mir3: 'Stackable', label: '可堆叠' },
        { key: 'use_effect', mir3: 'UseEffect', label: '使用效果' },
        { key: 'learns_skill', mir3: 'LearnsSkill', label: '学习技能' },
        { key: 'char_class', mir3: 'CharClass', label: '限定职业' },
        { key: 'damage_power_multiplier', mir3: 'DmgMul', label: '伤害倍率', min: 0, max: 100 },
        { key: 'treasure_spot_pool', mir3: 'TreasurePool', label: '挖宝池' },
        { key: 'card_id', mir3: 'CardId', label: '关联卡牌' },
        { key: 'card_quality', mir3: 'CardQuality', label: '卡牌品质' },
        { key: 'retired', mir3: 'Retired', label: '已停用' },
        { key: 'original_item_id', mir3: 'OrigIdx', label: '原版编号', readonly: true },
      ] },
    ],
    // 传奇3 有、但当前源数据里没有的字段（编辑器里显式标出，不伪造可编辑项）
    unmapped: [
      { mir3: 'SuitIdx', label: '套装编号', group: '特殊', reason: '源数据无此字段' },
      { mir3: 'Anicount', label: '动画计数', group: '特殊', reason: '源数据无此字段' },
      { mir3: 'Looks', label: '外观编号', group: '类型与外观', reason: '源数据以 weapon_shape / armor_shape / helmet_shape 表达' },
    ],
    filters: [
      { key: 'item_type', label: 'StdMode 类型', kind: 'enum' },
      { key: 'rarity', label: '品质 Quality', kind: 'range' },
      { key: 'required_amount', label: 'NeedLevel 区间', kind: 'range' },
      { key: 'price', label: '价格区间', kind: 'range' },
    ],
  },

  monster: {
    title: '怪物属性',
    preview: 'sprite',
    nameField: 'display_name',
    quick: ['基础', '战斗'],
    groups: [
      { name: '基础', fields: [
        { key: 'monster_id', mir3: 'Idx', label: '怪物编号', readonly: true },
        { key: 'display_name', mir3: 'Name', label: '名称', required: true, unique: true },
        { key: 'element', mir3: 'Race', label: '种族 / 元素', filter: true },
        { key: 'is_elite', mir3: 'Elite', label: '精英怪', filter: true },
        { key: 'card_pool', mir3: 'CardPool', label: '卡池' },
        { key: 'drop_table_id', mir3: 'DropTable', label: '掉落表' },
      ] },
      { name: '战斗', fields: [
        { key: 'max_health', mir3: 'HP', label: '生命上限', min: 0, max: 2147483647 },
        { key: 'exp_reward', mir3: 'Exp', label: '经验', min: 0, max: 2147483647 },
        { key: 'min_dc', mir3: 'DC', label: '攻击下限', pair: 'max_dc', pairLead: true, min: 0, max: 2147483647 },
        { key: 'max_dc', mir3: 'DC2', label: '攻击上限', pair: 'min_dc', min: 0, max: 2147483647 },
        { key: 'ac_min', mir3: 'AC', label: '防御下限', pair: 'ac_max', pairLead: true, min: 0, max: 2147483647 },
        { key: 'ac_max', mir3: 'AC2', label: '防御上限', pair: 'ac_min', min: 0, max: 2147483647 },
        { key: 'mac_min', mir3: 'MAC', label: '魔防下限', pair: 'mac_max', pairLead: true, min: 0, max: 2147483647 },
        { key: 'mac_max', mir3: 'MAC2', label: '魔防上限', pair: 'mac_min', min: 0, max: 2147483647 },
        { key: 'attack', mir3: 'Attack', label: '基础攻击', min: 0, max: 2147483647 },
        { key: 'defense', mir3: 'Defense', label: '基础防御', min: 0, max: 2147483647 },
        { key: 'mr', mir3: 'MR', label: '魔御', min: 0, max: 2147483647 },
        { key: 'accuracy', mir3: 'Accuracy', label: '准确', min: 0, max: 65535 },
        { key: 'agility', mir3: 'Agility', label: '敏捷', min: 0, max: 65535 },
        { key: 'luck', mir3: 'Luck', label: '幸运', min: -10, max: 10 },
        { key: 'move_speed', mir3: 'MoveSpeed', label: '移动速度', min: 0, max: 1000 },
        { key: 'hp_regen', mir3: 'HpRegen', label: '生命回复', min: 0, max: 100000 },
        { key: 'mp_regen', mir3: 'MpRegen', label: '魔法回复', min: 0, max: 100000 },
        { key: 'poise_resist', mir3: 'PoiseResist', label: '韧性', min: 0, max: 1 },
        { key: 'float_resist', mir3: 'FloatResist', label: '硬直抵抗', min: 0, max: 1 },
      ] },
    ],
    unmapped: [
      { mir3: 'Lvl', label: '等级', group: '基础', reason: '源数据无此字段（等级由刷怪区 level_min / level_max 决定）' },
      { mir3: 'Appr', label: '外观', group: '外观', reason: '外观由序列帧目录 assets/enemy/<kind>/ 决定，非怪物属性字段' },
      { mir3: 'Attack_SPD', label: '攻击速度', group: '战斗', reason: '源数据无此字段' },
    ],
    filters: [
      { key: 'element', label: 'Race 种族', kind: 'enum' },
      { key: 'is_elite', label: '精英怪', kind: 'bool' },
      { key: 'exp_reward', label: 'Exp 区间', kind: 'range' },
      { key: 'max_health', label: 'HP 区间', kind: 'range' },
    ],
  },
  map: {
    title: '地图属性',
    preview: null,
    nameField: 'title_text',
    quick: ['基础'],
    groups: [
      { name: '基础', fields: [
        { key: 'map_id', mir3: 'MapId', label: '地图编号', readonly: true },
        { key: 'title_text', mir3: 'Name', label: '地图名', required: true, unique: true },
        { key: 'grid_w', mir3: 'Width', label: '宽（格）', min: 0, max: 5000 },
        { key: 'grid_h', mir3: 'Height', label: '高（格）', min: 0, max: 5000 },
        { key: 'map_pack_id', mir3: 'MapPack', label: '瓦片包', readonly: true },
        { key: 'level_req', mir3: 'LevelReq', label: '等级要求', min: 0, max: 999 },
        { key: 'is_safe_zone', mir3: 'SafeZone', label: '安全区' },
      ] },
      { name: '刷怪与连接', fields: [
        { key: 'spawn_key', mir3: 'SpawnKey', label: '刷怪键' },
        { key: 'player_spawn_grid', mir3: 'PlayerSpawn', label: '玩家出生点' },
        { key: 'entry_spawns', mir3: 'EntrySpawns', label: '入口点' },
        { key: 'external_links', mir3: 'ExternalLinks', label: '出入口连接' },
        { key: 'spawn_regions', mir3: 'SpawnRegions', label: '刷怪区' },
      ] },
    ],
    unmapped: [],
    filters: [
      { key: 'is_safe_zone', label: '安全区', kind: 'bool' },
      { key: 'level_req', label: '等级要求区间', kind: 'range' },
    ],
  },
};


// 编辑器模型：映射 + schema（类型 / 枚举 options 从真实数据 distinct 来）
function schemaOf(cat) {
  try { return JSON.parse(cat.schema_json || '[]'); } catch { return []; }
}

// 通用编辑器模型：没有专用映射的分类，按 schema 自带的 label / group 分组（只读字段单独归组）
export function getGenericEditorModel(db, category) {
  const cat = db.prepare('SELECT * FROM category_def WHERE key = ?').get(category);
  if (!cat) return null;
  const schema = schemaOf(cat);
  const order = [];
  const groups = new Map();
  for (const f of schema) {
    const g = f.group || '基础';
    if (!groups.has(g)) { groups.set(g, []); order.push(g); }
    groups.get(g).push({
      key: f.key,
      mir3: '',
      label: f.label || f.key,
      type: f.type,
      options: f.options || undefined,
      schema_label: f.label,
      required: !!f.required,
      readonly: f.key === cat.key_field,
      group: g,
    });
  }
  const nameField = schema.some((f) => f.key === 'name') ? 'name' : (schema.some((f) => f.key === 'display_name') ? 'display_name' : cat.key_field);
  const quick = order.filter((g) => g === '基础').slice(0, 1);
  return {
    category,
    title: cat.name,
    editor: cat.editor || 'generic',
    preview: null,
    mapped: false,
    groups: order.map((g) => ({ name: g, fields: groups.get(g) })),
    unmapped: [],
    filters: schema.filter((f) => f.type === 'enum' && f.options && f.options.length && f.key !== cat.key_field)
      .slice(0, 3).map((f) => ({ key: f.key, label: f.label || f.key, kind: 'enum', options: f.options })),
    key_field: cat.key_field,
    name_field: nameField,
    quick,
  };
}

export function getEditorModel(db, category) {
  const def = EDITORS[category];
  const cat = db.prepare('SELECT * FROM category_def WHERE key = ?').get(category);
  if (!cat) return null;
  if (!def) return getGenericEditorModel(db, category);
  const schema = schemaOf(cat);
  const byKey = new Map(schema.map((f) => [f.key, f]));

  const mapped = new Set();
  const groups = def.groups.map((g) => ({
    name: g.name,
    fields: g.fields.filter((f) => byKey.has(f.key)).map((f) => {
      mapped.add(f.key);
      const s = byKey.get(f.key);
      return { ...f, type: s.type, options: s.options || undefined, schema_label: s.label };
    }),
  })).filter((g) => g.fields.length);

  // 映射没覆盖到的 schema 字段：放进「其他」，不丢字段
  const rest = schema.filter((f) => !mapped.has(f.key)).map((f) => ({ key: f.key, mir3: '', label: f.label || f.key, type: f.type, options: f.options, group: '其他' }));
  if (rest.length) groups.push({ name: '其他', fields: rest });

  return {
    category,
    title: def.title,
    editor: cat.editor,
    preview: def.preview,
    mapped: true,
    groups,
    unmapped: def.unmapped || [],
    filters: (def.filters || []).map((f) => {
      const s = byKey.get(f.key);
      return { ...f, options: s && s.options ? s.options : undefined };
    }),
    key_field: cat.key_field,
    name_field: def.nameField || 'name',
    quick: def.quick || [],
  };
}

// 字段中文标签（发布 diff 用）
export function labelOf(category, key) {
  const def = EDITORS[category];
  if (def) {
    for (const g of def.groups) for (const f of g.fields) if (f.key === key) return f.label;
  }
  return key;
}

// 预览：道具图标 / 怪物序列帧首帧
export function resolvePreview(projectPath, category, data) {
  if (category === 'item') {
    const id = data && data.item_id;
    if (!id) return null;
    const rel = `assets/ui/icons/item/${id}.png`;
    return fs.existsSync(path.join(projectPath, rel)) ? { kind: 'icon', path: rel } : null;
  }
  if (category === 'monster') {
    const id = String((data && data.monster_id) || '');
    const guess = id.replace(/^mob_/, '').replace(/_\d+$/, '');
    for (const name of [guess, id]) {
      const rel = `assets/enemy/${name}/strips/idle/idle_d00.png`;
      if (name && fs.existsSync(path.join(projectPath, rel))) return { kind: 'sprite', path: rel, dir: `assets/enemy/${name}` };
    }
    return null;
  }
  return null;
}

// 列表卡片上的关键数值
export function statsOf(category, data) {
  if (category === 'monster') {
    return [
      { label: 'HP', value: data.max_health },
      { label: 'Exp', value: data.exp_reward },
      { label: 'DC', value: `${data.min_dc ?? 0}–${data.max_dc ?? 0}` },
    ].filter((x) => x.value !== undefined);
  }
  if (category === 'item') {
    const out = [];
    if (data.min_dc !== undefined || data.max_dc !== undefined) out.push({ label: 'DC', value: `${data.min_dc ?? 0}–${data.max_dc ?? 0}` });
    if (data.ac_min !== undefined || data.ac_max !== undefined) out.push({ label: 'AC', value: `${data.ac_min ?? 0}–${data.ac_max ?? 0}` });
    if (data.price !== undefined) out.push({ label: '价', value: data.price });
    return out;
  }
  if (category === 'map') {
    const regions = Array.isArray(data.spawn_regions) ? data.spawn_regions : [];
    const kinds = new Set();
    let total = 0;
    for (const r of regions) for (const p of r.pool || []) { kinds.add(p.kind); total += Number(p.count || 0); }
    return [
      { label: '刷怪区', value: regions.length },
      { label: '怪种', value: kinds.size },
      { label: '怪物数', value: total },
      { label: '等级要求', value: data.level_req },
    ].filter((x) => x.value !== undefined);
  }
  return [];
}
