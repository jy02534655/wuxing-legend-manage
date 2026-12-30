// sourceIndex.js — JSON 源文件的条目定位与条目级哈希
//
// 目的：把漂移判定从「整份文件哈希」下沉到「条目内容哈希」。
// 原实现里 asset.source_hash 存的是整份文件的 sha256，于是：
//   发布 1 个道具 → 文件字节变了 → 同文件其余 296 条全部被判 drift（R1）。
// 改成条目级哈希后：只有内容真的变了的条目才报 drift。
//
// .tres 源文件（map / monster / .tres 数值表）无法按条目定位，保持文件级哈希。

import fs from 'node:fs';
import path from 'node:path';
import { sha256 } from './db.js';
import { flattenItem, unflattenItem } from './originalItems.js';
import { flattenMonster, unflattenMonster } from './originalMonsters.js';

/** 分类 → JSON 源文件条目定位（与发布白名单保持同一份定义） */
export const JSON_SOURCE_MAP = {
  item: { file: 'resources/data/items/items.json', root: 'entries', key: 'item_id' },
  // A1：原版装备库。items 是 map（key = 数字 original_item_id），stats 嵌套 → 平铺。
  // forward/reverse：台账存平铺形态、文件是嵌套形态，diff 与写回都要换形再比较/写回。
  original_item: { file: 'resources/data/original/items.json', root: 'items', key: 'original_item_id', map: true, forward: flattenItem, reverse: unflattenItem },
  // A2：原版怪物库。同样的 map + stats 嵌套结构；掉落组（original_drop）在 publisher 侧单独处理。
  original_monster: { file: 'resources/data/original/monsters.json', root: 'monsters', key: 'original_monster_id', map: true, forward: flattenMonster, reverse: unflattenMonster },
  card: { file: 'resources/data/cards/cards.json', root: 'cards', key: 'card_id' },
  quest: { file: 'resources/data/quests/quests.json', root: 'entries', key: 'quest_id' },
  npc: { file: 'resources/data/npcs/npcs.json', root: 'entries', key: 'npc_id' },
  shop: { file: 'resources/data/shops/shops.json', root: 'entries', key: 'shop_id' },
  skill: { file: 'resources/data/skills/skills.json', root: 'entries', key: 'skill_id' },
  achievement: { file: 'resources/data/achievements/achievements.json', root: 'achievements', key: 'id' },
  treasure: { file: 'resources/data/treasure/treasure_spots.json', root: 'entries', key: 'spot_id' },
  divination: { file: 'resources/data/divination/fortune_pool.json', root: 'fortunes', key: 'fortune_id' },
  spawn: { file: 'resources/data/spawn/town_density.json', root: 'regions', key: 'region', map: true },
  // 成就 8 张辅助表（ls_achievement_config.gd 读取的同一批文件）
  achievement_category: { file: 'resources/data/achievements/categories.json', arrayRoot: true, key: 'id' },
  achievement_series: { file: 'resources/data/achievements/series.json', arrayRoot: true, key: 'id' },
  achievement_map_set: { file: 'resources/data/achievements/map_sets.json', arrayRoot: true, key: 'id' },
  achievement_title: { file: 'resources/data/achievements/titles.json', arrayRoot: true, key: 'id' },
  achievement_cosmetic: { file: 'resources/data/achievements/cosmetics.json', arrayRoot: true, key: 'id' },
  achievement_reward_pack: { file: 'resources/data/achievements/reward_packs.json', root: 'packs', key: 'id' },
  achievement_milestone: { file: 'resources/data/achievements/milestones.json', root: 'milestones', key: 'id' },
  achievement_shop: { file: 'resources/data/achievements/shop.json', root: 'shop', key: 'id' },
  // A-1 / A-3：原版套装（只读登记；root.sets 为数组，key=set_id）。注意 publisher.WRITABLE 会剔除它。
  equip_set: { file: 'resources/data/original/set_bonuses.json', root: 'sets', key: 'set_id' },
  // P2 C-2：R 层只读纳管（只读登记；publisher.WRITABLE 会剔除这 5 个分类，仅用于条目级漂移判定）
  original_npc: { file: 'resources/data/original/npcs.json', root: 'npcs', key: 'original_npc_id', map: true },
  original_dialog_page: { file: 'resources/data/original/npcs.json', root: 'pages', key: 'original_page_id', map: true },
  original_map: { file: 'resources/data/original/maps.json', root: 'maps', key: 'original_map_id', map: true },
  original_map_link: { file: 'resources/data/original/map_links.json', root: 'movement', key: 'original_movement_id' },
  original_safe_zone: { file: 'resources/data/original/map_links.json', root: 'safe_zones', key: 'original_safezone_id' },
};

/** 条目内容哈希（键序敏感） */
export function entryHash(entry) {
  if (entry === undefined || entry === null) return '';
  return sha256(JSON.stringify(entry));
}

/**
 * 根节点取值：arrayRoot=true 时整个文件根就是条目数组（如 achievements/categories.json）。
 */
export function rootEntries(json, w) {
  if (!json || !w) return undefined;
  if (w.arrayRoot) return Array.isArray(json) ? json : undefined;
  return w.root ? json[w.root] : undefined;
}

/** 在已解析的 JSON 中定位条目；找不到返回 undefined */
export function locateEntry(json, w, bizKey) {
  const root = rootEntries(json, w);
  if (root === undefined || root === null) return undefined;
  if (w.map) {
    const k = String(bizKey);
    return Object.prototype.hasOwnProperty.call(root, k) ? root[k] : undefined;
  }
  if (!Array.isArray(root)) return undefined;
  return root.find((e) => e && String(e[w.key]) === String(bizKey));
}

/**
 * 在已解析的 JSON 中定位条目并算哈希（避免每个资产重复解析整份文件）。
 * @returns {null | {missing: boolean, hash?: string}} null = 该分类不是 JSON 源
 */
export function entryHashFromJson(json, category, bizKey) {
  const w = JSON_SOURCE_MAP[category];
  if (!w) return null;
  const entry = locateEntry(json, w, bizKey);
  if (entry === undefined) return { missing: true };
  return { missing: false, hash: entryHash(entry) };
}

/**
 * 读源文件并定位条目。
 * @returns {null | {missing: boolean, hash?: string}} null = 该分类不是 JSON 源（走文件级哈希）
 */
export function readEntryFromDisk(projectPath, category, bizKey) {
  const w = JSON_SOURCE_MAP[category];
  if (!w) return null;
  let json;
  try {
    json = JSON.parse(fs.readFileSync(path.join(projectPath, w.file), 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return { missing: true };
  }
  const entry = locateEntry(json, w, bizKey);
  if (entry === undefined) return { missing: true };
  return { missing: false, hash: entryHash(entry) };
}
