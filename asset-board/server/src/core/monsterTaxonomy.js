// core/monsterTaxonomy.js — 怪物派生分类（normal / elite / boss）
// 分类不落源字段，不改 monsters.json；列表与详情都从这里取口径。
// 规则依据：docs/管理台第二轮评审与新开发计划-2026-12-31.md §3.2

export const MONSTER_TAXONOMY_VERSION = 1;

// 精英规则：level / hp 阈值 + 名称关键词（阈值先跑全量分布再定）
// 初始阈值基于 410 条怪物数据分布：level ≥ 25 或 hp ≥ 800 视为精英候选
const ELITE_LEVEL_MIN = 25;
const ELITE_HP_MIN = 800;
const ELITE_NAME_KEYWORDS = ['将军', '统领', '守护', '长老', '精英', '魔将', '魔帅'];

export const MONSTER_GROUPS = [
  { key: 'all', label: '全部' },
  { key: 'normal', label: '普通' },
  { key: 'elite', label: '精英' },
  { key: 'boss', label: 'BOSS' },
];

export const MONSTER_GROUP_LABEL = Object.fromEntries(MONSTER_GROUPS.map((g) => [g.key, g.label]));

function nonZero(v) {
  return v !== undefined && v !== null && v !== '' && Number(v) !== 0;
}

function getStat(data, key) {
  if (!data || typeof data !== 'object') return undefined;
  const flat = data[`stats.${key}`];
  if (flat !== undefined && flat !== null) return flat;
  if (data.stats && typeof data.stats === 'object' && data.stats[key] !== undefined) return data.stats[key];
  return data[key];
}

function numOrUndef(v) {
  if (v === undefined || v === null || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * 怪物派生分类。
 * @param {object} data 怪物数据（合并条目传 R 层主数据）
 * @returns {{class:string, class_label:string}}
 */
export function classifyMonster(data) {
  const d = data && typeof data === 'object' ? data : {};
  if (d.is_boss === true) {
    return { class: 'boss', class_label: MONSTER_GROUP_LABEL.boss };
  }
  const level = numOrUndef(d.level) ?? numOrUndef(d.min_level);
  const hp = numOrUndef(getStat(d, 'max_health')) ?? numOrUndef(d.max_health);
  const name = String(d.display_name || d.name || '');
  if (level !== undefined && level >= ELITE_LEVEL_MIN) return { class: 'elite', class_label: MONSTER_GROUP_LABEL.elite };
  if (hp !== undefined && hp >= ELITE_HP_MIN) return { class: 'elite', class_label: MONSTER_GROUP_LABEL.elite };
  if (ELITE_NAME_KEYWORDS.some((k) => name.includes(k))) return { class: 'elite', class_label: MONSTER_GROUP_LABEL.elite };
  return { class: 'normal', class_label: MONSTER_GROUP_LABEL.normal };
}

/**
 * 批量分类统计（供 facets 使用）。
 * @param {Array} entries buildMonsterEntries 产出的 entries
 * @returns {{normal:number, elite:number, boss:number}}
 */
export function classifyBatch(entries) {
  const counts = { normal: 0, elite: 0, boss: 0 };
  for (const e of entries) {
    const { class: cls } = classifyMonster(e._data || e);
    if (counts[cls] !== undefined) counts[cls] += 1;
  }
  return counts;
}

/**
 * 导出精英命中清单（供校验中心导出）。
 * @param {Array} entries
 * @returns {Array<{biz_key:string, title:string, level:number, hp:number, reason:string}>}
 */
export function eliteHitList(entries) {
  const out = [];
  for (const e of entries) {
    const d = e._data || e;
    const { class: cls } = classifyMonster(d);
    if (cls !== 'elite') continue;
    const level = numOrUndef(d.level) ?? numOrUndef(d.min_level);
    const hp = numOrUndef(getStat(d, 'max_health')) ?? numOrUndef(d.max_health);
    const name = String(d.display_name || d.name || '');
    const reasons = [];
    if (level !== undefined && level >= ELITE_LEVEL_MIN) reasons.push(`Lv${level}≥${ELITE_LEVEL_MIN}`);
    if (hp !== undefined && hp >= ELITE_HP_MIN) reasons.push(`HP${hp}≥${ELITE_HP_MIN}`);
    if (ELITE_NAME_KEYWORDS.some((k) => name.includes(k))) reasons.push(`名称含关键词`);
    out.push({ biz_key: e.biz_key, title: e.title, level: level ?? null, hp: hp ?? null, reason: reasons.join(' + ') });
  }
  return out;
}

export default { MONSTER_TAXONOMY_VERSION, MONSTER_GROUPS, MONSTER_GROUP_LABEL, classifyMonster, classifyBatch, eliteHitList };
