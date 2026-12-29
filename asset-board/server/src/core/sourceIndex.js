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

/** 分类 → JSON 源文件条目定位（与发布白名单保持同一份定义） */
export const JSON_SOURCE_MAP = {
  item: { file: 'resources/data/items/items.json', root: 'entries', key: 'item_id' },
  card: { file: 'resources/data/cards/cards.json', root: 'cards', key: 'card_id' },
  quest: { file: 'resources/data/quests/quests.json', root: 'entries', key: 'quest_id' },
  npc: { file: 'resources/data/npcs/npcs.json', root: 'entries', key: 'npc_id' },
  shop: { file: 'resources/data/shops/shops.json', root: 'entries', key: 'shop_id' },
  skill: { file: 'resources/data/skills/skills.json', root: 'entries', key: 'skill_id' },
  achievement: { file: 'resources/data/achievements/achievements.json', root: 'achievements', key: 'id' },
  treasure: { file: 'resources/data/treasure/treasure_spots.json', root: 'entries', key: 'spot_id' },
  divination: { file: 'resources/data/divination/fortune_pool.json', root: 'fortunes', key: 'fortune_id' },
  spawn: { file: 'resources/data/spawn/town_density.json', root: 'regions', key: 'region', map: true },
};

/** 条目内容哈希（键序敏感） */
export function entryHash(entry) {
  if (entry === undefined || entry === null) return '';
  return sha256(JSON.stringify(entry));
}

/** 在已解析的 JSON 中定位条目；找不到返回 undefined */
export function locateEntry(json, w, bizKey) {
  if (!json || !w || !w.root) return undefined;
  const root = json[w.root];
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
