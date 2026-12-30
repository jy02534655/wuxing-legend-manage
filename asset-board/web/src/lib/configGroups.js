// configGroups.js — 全局参数业务分组与中文展示纯函数（不依赖 Vue / DOM）
// 口径：严格基于真实 GET /api/configs 330 条的 group_key 分布建立映射；
//   1) 不篡改后端 group_key、不臆造不存在的分组；
//   2) 未知 group_key 显式归入「其他 / 未分组」并列出 raw key；
//   3) 中文 label 主列优先使用后端中文 label，英文 key 类 label 以业务组名 + 词元译名生成，key 仅作副标题。

export const UNGROUPED_KEY = '__ungrouped__';
export const UNGROUPED_GROUP = {
  key: UNGROUPED_KEY,
  name: '其他 / 未分组',
  description: '后端下发的 group_key 未在已知业务映射中，原样列出 raw key，不篡改后端字段',
  order: 999,
};

// 22 个真实 group_key（实测 330 条：133+29+25+22+18+13+12+12+12+8+7+7+6+6+5+5+3+2+2+1+1+1 = 330）
// 排序按策划业务语义：经验/属性/角色 → 怪物/BOSS → 商店金币/掉落/强化 → 战斗表现 → 卡牌/发布回归
export const CONFIG_GROUPS = [
  { key: '数值/leveling', name: '经验与升级', description: '等级上限、怪物经验倍率、任务经验分配与初始金币', order: 10 },
  { key: '数值/职业', name: '职业基础属性', description: '战士 / 法师 / 道士基础属性表（base_stat.json）', order: 20 },
  { key: '数值/表', name: '数值表文件', description: 'exp_table / death_penalty / equip_visual_config / set_bonuses / skill_progression 等 .tres 数值表', order: 30 },
  { key: '数值/player', name: '角色移动', description: '角色行走速度与奔跑速度倍率', order: 40 },
  { key: '数值/hit', name: '命中钳制', description: '命中/数值上下限钳制', order: 50 },
  { key: '数值/enemy', name: '怪物行为与导航', description: '怪物活动半径、寻路重寻路、搜索与漫游行为', order: 60 },
  { key: '数值/boss', name: 'BOSS 属性', description: 'BOSS 与守卫的生命、攻击、防御与重生时间', order: 70 },
  { key: '数值/summon', name: '召唤物', description: '召唤物基础属性、等级与成长经验', order: 80 },
  { key: '数值/shop', name: '商店与金币', description: '买卖汇率、回购加价、修理费用与声望折扣', order: 90 },
  { key: '数值/guide', name: '新手引导', description: '起程引导的金币、经验与物品奖励', order: 100 },
  { key: '数值/drop', name: '掉落与爆率', description: '掉落分层、爆率倍率、爆发掉落、装备/宝石掉落与掉落组', order: 110 },
  { key: '数值/death', name: '死亡惩罚', description: '死亡掉落、耐久损失与经验损失/保护等级', order: 120 },
  { key: '数值/enhance', name: '装备强化', description: '强化成功率、金币/黑铁矿消耗与主属性成长', order: 130 },
  { key: '数值/affix', name: '装备词缀', description: '按稀有度词缀数量与各部位词缀池', order: 140 },
  { key: '数值/special_equipment', name: '特殊装备', description: '祈祷套装、传送戒指等特殊装备的触发与掉率', order: 150 },
  { key: '数值/combat_feedback', name: '战斗反馈', description: '受击停顿、闪白、震屏与动作取消', order: 160 },
  { key: '数值/combat_fx', name: '战斗特效', description: '特效层级与性能预算（火花、刀光、伤害字、音效）', order: 170 },
  { key: '数值/damage_text', name: '伤害数字', description: '伤害字分级阈值、字号、位置与存活时间', order: 180 },
  { key: '数值/poison', name: '中毒效果', description: '红毒威力倍率', order: 190 },
  { key: '数值/spawn', name: '刷新抖动', description: '怪物刷新时间抖动比例', order: 200 },
  { key: '卡牌', name: '卡牌默认池', description: '卡牌卡池默认映射（cards/card_pools.json）', order: 210 },
  { key: '发布/回归', name: '发布回归', description: '发布后回归模式、场景、sim 工具目录与超时配置', order: 220 },
];

export const CONFIG_GROUP_MAP = Object.freeze(
  Object.fromEntries(CONFIG_GROUPS.map((g) => [g.key, Object.freeze(g)])),
);

// 高频 key 词元译名：仅用于生成可读的中文主标签，不改写后端 key / label / description
export const KEY_TERMS = Object.freeze({
  balance: '数值', drop: '掉落', enemy: '怪物', boss: 'BOSS', leveling: '升级', enhance: '强化',
  affix: '词缀', shop: '商店', death: '死亡', summon: '召唤', guide: '引导', player: '角色',
  hit: '命中', poison: '中毒', spawn: '刷新', cards: '卡牌', publish: '发布', regression: '回归',
  amount_divisor: '数量除数', boss_equip_multiplier: 'BOSS 装备倍率', elite_equip_multiplier: '精英装备倍率',
  original_equipment_chance_multiplier: '原版装备掉率倍率', rate_multiplier: '倍率', chance_denominator: '概率分母',
  max_chance: '概率上限', min_drop_count: '最少掉落数', max_items: '最多件数', max_items_per_kill: '每次击杀最多件数',
  max_total_items: '总掉落上限', drop_chance: '掉落概率', drop_sets: '掉落组', drop_tiers: '掉落分层',
  tier_chance_multiplier: '分层概率倍率', tier_profiles: '分层配置', burst: '爆发掉落',
  trigger_min_normal_drops: '触发最少普通掉落', activity_radius_px: '活动半径',
  nav_arrive_px: '寻路到达距离', nav_repath_interval_sec: '重寻路间隔', nav_give_up_sec: '寻路放弃时间',
  roam_interval_sec: '漫游间隔', search_radius_px: '搜索半径', search_interval_sec: '搜索间隔',
  pickup_radius_px: '拾取半径', respawn_sec: '重生秒数', respawn_jitter_ratio: '刷新抖动比例',
  attack_base: '基础攻击', attack_per_level: '每级攻击', defense: '防御', hp: '生命', base_defense: '基础防御',
  base_mr: '基础魔防', guard_count: '守卫数量', guard_hp_base: '守卫基础生命',
  buy_rate: '买入汇率', sell_rate: '卖出汇率', buyback_markup: '回购加价', repair_special_multiplier: '特殊修理倍率',
  exp_loss_max: '经验损失上限', exp_loss_ratio: '经验损失比例', exp_protect_below_level: '经验保护等级',
  equip_drop_chance: '装备掉落概率', bag_drop_chance: '背包掉落概率', drop_distance: '掉落距离',
  max_level: '最高等级', starting_gold: '初始金币', monster_exp_multiplier: '怪物经验倍率',
  quest_xp_share_max: '任务经验分成上限', quest_xp_share_min: '任务经验分成下限',
  gold_per_level_base: '每级基础金币', gold_per_level_multiplier: '每级金币倍率', black_iron_per_level: '每级黑铁矿',
  success_rate_by_purity: '按纯度成功率', count_by_rarity: '按稀有度数量', pools: '词缀池',
  walk_speed: '行走速度', run_speed_multiplier: '奔跑倍率', clamp_max: '上限', clamp_min: '下限',
  red_power_multiplier: '红毒威力倍率', defaults: '默认池', mode: '模式', python: 'Python 解释器',
  runner: '回归命令', scenarios: '回归场景', sim_root: 'sim 目录', timeout_sec: '超时秒数',
  cooldown_sec: '冷却秒数', daily_limit: '每日上限', enabled: '启用', duration: '持续时间',
  font_size_tier_low: '低档字号', font_size_tier_mid: '中档字号', font_size_tier_high: '高档字号',
  font_size_tier_extreme: '极高档字号', lifetime_sec: '存活秒数', max_active: '最大同时数',
  layers: '层级', budget: '性能预算', items: '条目', note: '备注',
});

const CJK = /[\u4e00-\u9fa5]/;

export function groupInfoOf(rawKey) {
  const key = String(rawKey == null ? '' : rawKey).trim();
  const known = CONFIG_GROUP_MAP[key];
  if (known) return { ...known, known: true, rawKey: key };
  return { ...UNGROUPED_GROUP, known: false, rawKey: key };
}

// 英文 label 生成中文主标签：优先后端已有中文 label；否则「中文业务组名 · 已译词元/原始尾段」
export function labelOf(row) {
  const src = row || {};
  const key = String(src.key || '').trim();
  const rawLabel = String(src.label || '').trim();
  if (rawLabel && rawLabel !== key && CJK.test(rawLabel)) return rawLabel;
  const info = groupInfoOf(src.group_key);
  const segs = key.split('.').filter(Boolean);
  const tail = segs.slice(-2).map((s) => KEY_TERMS[s] || (/^\d+$/.test(s) ? '#' + s : s));
  const translated = tail.join(' · ');
  return info.known || info.rawKey ? `${info.name} · ${translated || rawLabel || key}` : (rawLabel || key);
}

// 说明列：优先后端条目说明，缺省显示所属业务组说明（不臆造单条说明）
export function descriptionOf(row) {
  const src = row || {};
  const desc = String(src.description || '').trim();
  if (desc) return desc;
  return groupInfoOf(src.group_key).description;
}

// 生成中文业务组导航（只列真实存在的组；未知组归桶并列出 raw key）
export function buildGroupNav(items) {
  const counts = new Map();
  const unknown = new Set();
  for (const it of items || []) {
    if (!it) continue;
    const raw = String(it.group_key || '').trim();
    const info = groupInfoOf(raw);
    if (info.known) counts.set(raw, (counts.get(raw) || 0) + 1);
    else { unknown.add(raw); counts.set(UNGROUPED_KEY, (counts.get(UNGROUPED_KEY) || 0) + 1); }
  }
  const nav = CONFIG_GROUPS.filter((g) => counts.has(g.key)).map((g) => ({
    ...g,
    count: counts.get(g.key),
    rawKeys: [g.key],
  }));
  if (unknown.size) {
    nav.push({
      ...UNGROUPED_GROUP,
      count: counts.get(UNGROUPED_KEY) || 0,
      rawKeys: [...unknown].sort(),
    });
  }
  return nav;
}

// 按中文业务组 + 关键词筛选（不篡改后端字段；group 支持 'all' / '' / 真实 group_key / UNGROUPED_KEY）
export function filterConfigs(items, filters = {}) {
  const kw = String(filters.q || '').trim().toLowerCase();
  const group = String(filters.group || '').trim();
  return (Array.isArray(items) ? items : []).filter((it) => {
    if (!it) return false;
    if (group && group !== 'all') {
      const raw = String(it.group_key || '').trim();
      if (group === UNGROUPED_KEY) {
        if (groupInfoOf(raw).known) return false;
      } else if (raw !== group) return false;
    }
    if (kw) {
      const info = groupInfoOf(it.group_key);
      const hay = [it.key, it.label, labelOf(it), descriptionOf(it), it.group_key, info.name].join(' ').toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });
}

// 覆盖率统计：已知组命中数 / 总数 + 未知 raw key 清单
export function groupCoverage(items) {
  const list = Array.isArray(items) ? items : [];
  const unknown = new Set();
  let known = 0;
  for (const it of list) {
    const raw = String((it && it.group_key) || '').trim();
    if (groupInfoOf(raw).known) known++;
    else unknown.add(raw);
  }
  return { total: list.length, known, unknown: unknown.size, rawKeys: [...unknown].sort() };
}
