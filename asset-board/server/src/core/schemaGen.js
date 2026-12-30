// schemaGen.js — 从真实数据推断 field_def（§4.2 / §4.3.5：枚举从数据 distinct 生成）
// 产出直接写入 category_def.schema_json，驱动校验 / 表单 / 列表 / MCP 模板。

export const TYPE_LABELS = {
  string: '字符串', text: '长文本', int: '整数', float: '小数', bool: '布尔', enum: '枚举',
  'string[]': '字符串数组', ref: '引用', 'ref[]': '引用数组', media: '媒体', path: '路径',
  color: '颜色', object: '对象', array: '数组', json: 'JSON',
};

const LABELS = {
  item_id: '物品 ID', display_name: '名称', name: '名称', title_key: '标题', desc_key: '描述',
  item_type: '物品类型', price: '价格', rarity: '稀有度', min_dc: '最小攻击', max_dc: '最大攻击',
  max_durability: '耐久', equip_slot: '装备槽', weight: '重量', description: '描述',
  card_id: '卡牌 ID', quality: '品质', icon: '图标', effect_kind: '效果类型', effects: '效果列表',
  duration_sec: '持续秒数', stack_max: '堆叠上限', level_scale: '等级缩放',
  quest_id: '任务 ID', quest_type: '任务类型', giver_npc: '发布 NPC', turn_in_npc: '交付 NPC',
  prerequisites: '前置任务', min_level: '最低等级', max_level: '最高等级', chapter: '章节',
  objectives: '任务目标', rewards: '奖励', repeatable: '可重复', daily_slot: '日常槽位',
  accept_text: '接取文本', progress_text: '进行中文本', completed_text: '完成文本', trigger: '触发条件',
  npc_id: 'NPC ID', map_id: '地图 ID', grid: '坐标', facing: '朝向', services: '服务',
  dialog_lines: '台词', default_dialog_text: '默认台词', dialogue_entries: '条件台词', shop_id: '商店 ID', stock_template: '商品模板',
  skill_id: '技能 ID', skill_type: '技能类型', mp_cost: '魔法消耗', cooldown: '冷却',
  monster_id: '怪物 ID', element: '元素', max_health: '生命', attack: '攻击',
  grid_w: '宽', grid_h: '高', map_pack_id: '瓦片包', is_safe_zone: '安全区', level_req: '等级要求',
  spawn_key: '刷怪键', spawn_regions: '刷怪区', external_links: '出入口', title_text: '地图名',
  achievement_id: '成就 ID', id: 'ID', category: '分类', desc: '描述', condition: '条件',
  fortune_id: '运势 ID', region: '区域', kinds: '物种',
};

const GROUPS = {
  item: { 基础: ['item_id', 'display_name', 'item_type', 'equip_slot', 'description', 'icon'], 经济: ['price', 'rarity', 'weight', 'max_stack', 'can_sell'], 战斗: ['min_dc', 'max_dc', 'max_durability', 'ac_min', 'ac_max', 'max_health', 'max_mp', 'required_class', 'required_gender', 'required_type'] },
  quest: { 基础: ['quest_id', 'title_key', 'quest_type', 'chapter', 'giver_npc', 'turn_in_npc', 'min_level', 'max_level'], 目标与奖励: ['objectives', 'rewards', 'prerequisites', 'trigger', 'fail_conditions'], 文本: ['desc_key', 'accept_text', 'progress_text', 'completed_text', 'tracking_text_key'] },
  card: { 基础: ['card_id', 'item_id', 'name', 'quality', 'icon', 'stack_max'], 效果: ['effect_kind', 'effects', 'duration_sec', 'level_scale'] },
  npc: { 基础: ['npc_id', 'display_name', 'map_id', 'grid', 'facing', 'category'], 交互: ['services', 'interact_hint', 'default_dialog_text', 'dialog_lines', 'dialogue_entries'] },
  monster: { 基础: ['monster_id', 'display_name', 'element', 'is_elite'], 战斗: ['max_health', 'attack', 'min_dc', 'max_dc', 'ac_min', 'ac_max', 'defense', 'move_speed'], 掉落: ['drop_table_id', 'card_pool', 'exp_reward'] },
  map: { 基础: ['map_id', 'title_text', 'grid_w', 'grid_h', 'map_pack_id', 'is_safe_zone', 'level_req'], 刷怪与连接: ['spawn_key', 'spawn_regions', 'external_links', 'entry_spawns', 'player_spawn_grid'] },
};

// 真实数据里暂时 0 条、但游戏侧契约已支持的字段：schema 里必须显式保留，
// 否则通用编辑器不认识该字段、写入校验会按「未知字段」拒绝（AB-PLAN-16）。
const OPTIONAL_FIELDS = {
  npc: [{ key: 'dialogue_entries', label: '条件台词', type: 'array', required: false, group: '交互', widget: 'dialogue_entries' }],
};

// 条件显示（§4.2 visible_if）
const VISIBLE_IF = {
  item: { min_dc: { item_type: 'weapon' }, max_dc: { item_type: 'weapon' }, max_durability: { item_type: 'weapon' }, weapon_shape: { item_type: 'weapon' } },
};

function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }

function typeOfValue(v) {
  if (v === null || v === undefined) return null;
  if (Array.isArray(v)) {
    if (v.length === 0) return 'array';
    if (v.every((x) => typeof x === 'string')) return 'string[]';
    if (v.every((x) => isPlainObject(x))) return 'array';
    if (v.every((x) => typeof x === 'number')) return 'array';
    return 'json';
  }
  if (typeof v === 'string') return 'string';
  if (typeof v === 'boolean') return 'bool';
  if (typeof v === 'number') return Number.isInteger(v) ? 'int' : 'float';
  if (isPlainObject(v)) return 'object';
  return 'json';
}

/**
 * 从一组条目推断字段定义。
 * @param {object[]} entries 该分类的真实条目
 * @param {object} opts { category, keyField, nameField, subtypeField }
 * @returns {object[]} schema_json
 */
export function inferSchema(entries, opts = {}) {
  const { category = '', keyField = 'id', nameField = '', subtypeField = '' } = opts;
  const n = entries.length;
  const stats = new Map(); // key -> { types: Map, present: n, values: Map }

  for (const e of entries) {
    if (!isPlainObject(e)) continue;
    for (const [k, v] of Object.entries(e)) {
      let s = stats.get(k);
      if (!s) { s = { types: new Map(), present: 0, values: new Map() }; stats.set(k, s); }
      s.present++;
      const t = typeOfValue(v);
      if (t) s.types.set(t, (s.types.get(t) || 0) + 1);
      if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
        const key = String(v);
        s.values.set(key, (s.values.get(key) || 0) + 1);
      }
    }
  }

  const fields = [];
  const groupMap = GROUPS[category] || {};
  const groupOf = (k) => {
    for (const [g, keys] of Object.entries(groupMap)) if (keys.includes(k)) return g;
    return '其他';
  };

  for (const [k, s] of stats) {
    const types = [...s.types.entries()].sort((a, b) => b[1] - a[1]);
    let type = types[0]?.[0] || 'string';
    // 同一字段出现多种类型 → 退化为 json（由校验器提示）
    if (types.length > 1 && types[1][1] >= 1) {
      const a = types[0][0], b = types[1][0];
      // int 与 float 混用 → 统一为 float（JSON 里 1.0 会被解析成 1，属正常）
      if (a === 'int' && b === 'float') type = 'float';
      else if (!((a === 'float' && b === 'int'))) type = 'json';
    }
    const distinct = s.values.size;
    // 主键字段与名称字段是标识/标题，不是封闭词表：不做枚举推断。
    // 小表取值天然少，误判成 enum 会让名称字段不可编辑、也就发不出去（AB-021）。
    const isIdentifier = k === keyField || k === nameField;
    if (!isIdentifier && type === 'string' && distinct >= 2 && distinct <= 24 && s.values.size > 0) type = 'enum';

    const field = {
      key: k,
      label: LABELS[k] || k,
      type,
      required: s.present === n && n > 0 && (k === keyField || k === nameField),
      group: groupOf(k),
    };
    if (type === 'enum') {
      field.options = [...s.values.entries()].sort((a, b) => b[1] - a[1]).map(([v]) => v);
      field.options_source = `distinct:${category}.${k}`;
      field.option_counts = Object.fromEntries(s.values);
    }
    if (VISIBLE_IF[category] && VISIBLE_IF[category][k]) field.visible_if = VISIBLE_IF[category][k];
    fields.push(field);
  }

  // 可选的游戏契约字段：数据里一条都没出现时也补进 schema（AB-PLAN-16）
  for (const extra of OPTIONAL_FIELDS[category] || []) {
    const idx = fields.findIndex((f) => f.key === extra.key);
    if (idx >= 0) Object.assign(fields[idx], { widget: extra.widget });
    else fields.push({ ...extra });
  }

  // 稳定排序：按分组出现顺序，再按字段名
  const order = Object.keys(groupMap);
  fields.sort((a, b) => {
    const ga = order.indexOf(a.group), gb = order.indexOf(b.group);
    if (ga !== gb) return (ga < 0 ? 99 : ga) - (gb < 0 ? 99 : gb);
    if (a.key === keyField) return -1;
    if (b.key === keyField) return 1;
    return a.key.localeCompare(b.key);
  });

  return fields;
}

export function defaultListColumns(schema, keyField, nameField, subtypeField) {
  const cols = [nameField || keyField];
  if (subtypeField) cols.push(subtypeField);
  for (const f of schema) {
    if (cols.length >= 5) break;
    if (['price', 'rarity', 'quality', 'level_req', 'min_level', 'map_pack_id', 'category', 'tier', 'skill_type', 'element', 'exp_reward'].includes(f.key)) cols.push(f.key);
  }
  return [...new Set(cols)];
}
