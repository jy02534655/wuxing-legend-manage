// originalMonsters.js — original/monsters.json 的怪物 flatten / 掉落分组 / kind 映射（A2）
//
// 怪物：monsters 是 map（key = 数字 original_monster_id），stats 嵌套 → 平铺（与 A1 同一套规则）。
// 掉落：drops 是扁平数组（14754 条），按 (original_monster_id, drop_set) 分组、组内按 drop_index 排序；
//       台账里一个「掉落组」= 一条 original_drop 资产（biz_key = `${monster_id}#${drop_set}`）。
// kind 映射：KIND_ORIGINAL_IDS（kind → original_monster_id，376 条）只读展示，供「按 kind 查怪」。

import fs from 'node:fs';
import path from 'node:path';
import { flattenItem as flattenStats, unflattenItem as unflattenStats } from './originalItems.js';

export const ORIGINAL_MONSTER_FILE = 'resources/data/original/monsters.json';
export const KIND_MAP_FILE = 'scripts/core/g_original_monster_table.gd';

/** 嵌套怪物条目 → 平铺（stats.* 升格） */
export function flattenMonster(entry) {
  return flattenStats(entry);
}

/** 平铺怪物条目 → 嵌套（stats.* 收回 stats 对象） */
export function unflattenMonster(data) {
  return unflattenStats(data);
}

/** 组内掉落行（按 drop_index 升序） */
export function groupRows(drops, monsterId, dropSet) {
  return (drops || [])
    .filter((d) => String(d.original_monster_id) === String(monsterId) && String(d.drop_set) === String(dropSet))
    .sort((a, b) => (a.drop_index ?? 0) - (b.drop_index ?? 0));
}

/** 构造一组掉落行（新增时用）：补齐缺省字段，保持与源文件字段一致 */
export function makeDropRow(partial = {}, index = 0) {
  return {
    drop_index: partial.drop_index ?? index,
    original_monster_id: partial.original_monster_id,
    item_id: partial.item_id ?? '',
    original_item_id: partial.original_item_id ?? null,
    chance: partial.chance ?? 0,
    amount: partial.amount ?? 1,
    drop_set: partial.drop_set ?? 0,
    part_only: partial.part_only ?? false,
    easter_event: partial.easter_event ?? false,
    enabled: partial.enabled ?? true,
    disabled_reason: partial.disabled_reason ?? '',
    monster_name: partial.monster_name ?? '',
    ...partial,
  };
}

/** 把一组新行写回 drops 数组：替换同组旧行、保留其它行位置与整体顺序 */
export function replaceDropGroup(drops, monsterId, dropSet, newRows) {
  const idxs = [];
  drops.forEach((d, i) => {
    if (String(d.original_monster_id) === String(monsterId) && String(d.drop_set) === String(dropSet)) idxs.push(i);
  });
  if (!idxs.length) return [...drops, ...newRows];
  const first = idxs[0];
  const rest = drops.filter((_, i) => !idxs.includes(i));
  rest.splice(first, 0, ...newRows);
  return rest;
}

/** 从游戏侧 GDScript 解析 KIND_ORIGINAL_IDS（kind → original_monster_id，只读） */
export function parseKindMap(projectPath) {
  const abs = path.join(projectPath, KIND_MAP_FILE);
  try {
    const text = fs.readFileSync(abs, 'utf8');
    const start = text.indexOf('KIND_ORIGINAL_IDS');
    if (start < 0) return { map: {}, error: '未找到 KIND_ORIGINAL_IDS' };
    const brace = text.indexOf('{', start);
    if (brace < 0) return { map: {}, error: 'KIND_ORIGINAL_IDS 缺少对象字面量' };
    let depth = 0, end = -1;
    for (let i = brace; i < text.length; i++) {
      if (text[i] === '{') depth++;
      else if (text[i] === '}') { depth--; if (depth === 0) { end = i; break; } }
    }
    if (end < 0) return { map: {}, error: 'KIND_ORIGINAL_IDS 括号不匹配' };
    const body = text.slice(brace + 1, end);
    const map = {};
    // 行形态："mob_wolf": 8,（key 可能是 mob_xxx 或裸名）
    const re = /["']([^"']+)["']\s*:\s*(-?\d+)/g;
    let m;
    while ((m = re.exec(body)) !== null) map[m[1]] = Number(m[2]);
    return { map, error: '' };
  } catch (e) {
    return { map: {}, error: String((e && e.message) || e) };
  }
}
