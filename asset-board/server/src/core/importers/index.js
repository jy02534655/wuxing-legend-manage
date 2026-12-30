// importers/index.js — 各分类导入适配器（§4.3 数据源清单）+ 导入执行器
// 约定：只读源文件；幂等 upsert（按 (category, biz_key)）；文件里没有的条目不动。
import fs from 'node:fs';
import path from 'node:path';
import { parseTres, TRES_CONFIG_FILES, tresConfigRel } from '../tres.js';
import { inferSchema, defaultListColumns } from '../schemaGen.js';
import { nowIso, newId, sha256, logChange } from '../db.js';
import { JSON_SOURCE_MAP, entryHash } from '../sourceIndex.js';
import { flattenItem } from '../originalItems.js';
import { groupRows } from '../originalMonsters.js';
import { computeDerivedEntries } from '../derivedSources.js';
import { ensureRegressionConfig } from '../regression.js';
import { rebuildRelations } from '../relations.js';

const R = 'resources/data';

// 分类元配置（§4.3.1）；schema 由真实数据推断（§4.3.5）
export const CATEGORIES = [
  { key: 'item', name: '道具', group_name: '素材', id_prefix: 'ITEM', key_field: 'item_id', editor: 'generic', source_glob: `${R}/items/items.json`, sort: 10, name_field: 'display_name', subtype_field: 'item_type' },
  // A1：原版装备库。items 是 map（key = 数字 original_item_id），台账存平铺条目（stats.* 升格）。
  { key: 'original_item', name: '原版装备', group_name: '素材', id_prefix: 'ORIGI', key_field: 'original_item_id', editor: 'generic', source_glob: `${R}/original/items.json`, sort: 11, name_field: 'display_name', subtype_field: 'item_type' },
  // A2：原版怪物库（map + stats 嵌套 → 平铺）
  { key: 'original_monster', name: '原版怪物', group_name: '素材', id_prefix: 'ORIGM', key_field: 'original_monster_id', editor: 'generic', source_glob: `${R}/original/monsters.json`, sort: 12, name_field: 'display_name', subtype_field: 'is_boss' },
  // A2：原版掉落组（按 original_monster_id + drop_set 分组，一个组一条资产）
  { key: 'original_drop', name: '原版掉落', group_name: '玩法', id_prefix: 'ORIGD', key_field: 'drop_group', editor: 'drop_group', source_glob: `${R}/original/monsters.json`, sort: 13, name_field: 'monster_name', subtype_field: 'drop_set' },
  // A-1 / A-3：原版套装（root.sets 数组，key=set_id；本期只读登记，publisher 跳过写回并给 blocked 文案）
  { key: 'equip_set', name: '套装', group_name: '玩法', id_prefix: 'ESET', key_field: 'set_id', editor: 'generic', source_glob: `${R}/original/set_bonuses.json`, sort: 14, name_field: 'name', subtype_field: '' },
  // P2 C-2：R 层只读纳管（5 个分类；只读登记，publisher.WRITABLE 剔除并给 blocked 文案）
  { key: 'original_npc', name: '原版 NPC', group_name: 'R层只读', id_prefix: 'ONPC', key_field: 'original_npc_id', editor: 'generic', source_glob: `${R}/original/npcs.json`, sort: 15, name_field: 'display_name', subtype_field: 'category' },
  { key: 'original_dialog_page', name: '原版对话页', group_name: 'R层只读', id_prefix: 'OPAGE', key_field: 'original_page_id', editor: 'generic', source_glob: `${R}/original/npcs.json`, sort: 16, name_field: 'name', subtype_field: 'dialog_type' },
  { key: 'original_map', name: '原版地图', group_name: 'R层只读', id_prefix: 'OMAP', key_field: 'original_map_id', editor: 'generic', source_glob: `${R}/original/maps.json`, sort: 17, name_field: 'display_name', subtype_field: '' },
  { key: 'original_map_link', name: '原版地图连接', group_name: 'R层只读', id_prefix: 'OLINK', key_field: 'original_movement_id', editor: 'generic', source_glob: `${R}/original/map_links.json`, sort: 18, name_field: 'name', subtype_field: '' },
  { key: 'original_safe_zone', name: '原版安全区', group_name: 'R层只读', id_prefix: 'OSAFE', key_field: 'original_safezone_id', editor: 'generic', source_glob: `${R}/original/map_links.json`, sort: 19, name_field: 'name', subtype_field: 'start_class' },
  { key: 'card', name: '卡牌', group_name: '玩法', id_prefix: 'CARD', key_field: 'card_id', editor: 'card', source_glob: `${R}/cards/cards.json`, sort: 20, name_field: 'name', subtype_field: 'quality' },
  { key: 'quest', name: '任务', group_name: '玩法', id_prefix: 'QUEST', key_field: 'quest_id', editor: 'quest', source_glob: `${R}/quests/quests.json`, sort: 30, name_field: 'title_key', subtype_field: 'quest_type' },
  { key: 'npc', name: 'NPC', group_name: '素材', id_prefix: 'NPC', key_field: 'npc_id', editor: 'generic', source_glob: `${R}/npcs/npcs.json`, sort: 40, name_field: 'display_name', subtype_field: 'category' },
  { key: 'shop', name: '商店', group_name: '玩法', id_prefix: 'SHOP', key_field: 'shop_id', editor: 'generic', source_glob: `${R}/shops/shops.json`, sort: 50, name_field: 'shop_id', subtype_field: '' },
  { key: 'skill', name: '技能', group_name: '玩法', id_prefix: 'SKILL', key_field: 'skill_id', editor: 'generic', source_glob: `${R}/skills/skills.json`, sort: 60, name_field: 'display_name', subtype_field: 'skill_type' },
  { key: 'achievement', name: '成就', group_name: '玩法', id_prefix: 'ACH', key_field: 'id', editor: 'generic', source_glob: `${R}/achievements/achievements.json`, sort: 70, name_field: 'name', subtype_field: 'category' },
  { key: 'map', name: '地图', group_name: '素材', id_prefix: 'MAP', key_field: 'map_id', editor: 'map', source_glob: `${R}/maps/*.tres`, sort: 80, name_field: 'title_text', subtype_field: 'map_pack_id' },
  { key: 'monster', name: '怪物', group_name: '素材', id_prefix: 'MON', key_field: 'monster_id', editor: 'generic', source_glob: `${R}/monsters/*.tres`, sort: 90, name_field: 'display_name', subtype_field: 'element' },
  { key: 'treasure', name: '挖宝点', group_name: '玩法', id_prefix: 'TREASURE', key_field: 'spot_id', editor: 'generic', source_glob: `${R}/treasure/treasure_spots.json`, sort: 100, name_field: 'spot_id', subtype_field: 'tier' },
  { key: 'divination', name: '卜卦运势', group_name: '玩法', id_prefix: 'FORTUNE', key_field: 'fortune_id', editor: 'generic', source_glob: `${R}/divination/fortune_pool.json`, sort: 110, name_field: 'name', subtype_field: 'quality' },
  { key: 'spawn', name: '刷怪密度', group_name: '数值', id_prefix: 'SPAWN', key_field: 'region', editor: 'generic', source_glob: `${R}/spawn/town_density.json`, sort: 120, name_field: 'region', subtype_field: '' },
  { key: 'achievement_category', name: '成就分类', group_name: '玩法', id_prefix: 'ACHCAT', key_field: 'id', editor: 'generic', source_glob: `${R}/achievements/categories.json`, sort: 130, name_field: 'name', subtype_field: '' },
  { key: 'achievement_series', name: '成就系列', group_name: '玩法', id_prefix: 'ACHSER', key_field: 'id', editor: 'generic', source_glob: `${R}/achievements/series.json`, sort: 131, name_field: 'name', subtype_field: 'category' },
  { key: 'achievement_map_set', name: '地图集合', group_name: '玩法', id_prefix: 'ACHSET', key_field: 'id', editor: 'generic', source_glob: `${R}/achievements/map_sets.json`, sort: 132, name_field: 'name', subtype_field: '' },
  { key: 'achievement_title', name: '成就称号', group_name: '玩法', id_prefix: 'ACHTIT', key_field: 'id', editor: 'generic', source_glob: `${R}/achievements/titles.json`, sort: 133, name_field: 'name', subtype_field: 'source' },
  { key: 'achievement_reward_pack', name: '成就奖励包', group_name: '玩法', id_prefix: 'ACHRP', key_field: 'id', editor: 'generic', source_glob: `${R}/achievements/reward_packs.json`, sort: 134, name_field: 'name', subtype_field: '' },
  { key: 'achievement_milestone', name: '成就里程碑', group_name: '玩法', id_prefix: 'ACHMS', key_field: 'id', editor: 'generic', source_glob: `${R}/achievements/milestones.json`, sort: 135, name_field: 'name', subtype_field: '' },
  { key: 'achievement_cosmetic', name: '成就外观', group_name: '玩法', id_prefix: 'ACHCO', key_field: 'id', editor: 'generic', source_glob: `${R}/achievements/cosmetics.json`, sort: 136, name_field: 'name', subtype_field: 'kind' },
  { key: 'achievement_shop', name: '成就商店', group_name: '玩法', id_prefix: 'ACHSHOP', key_field: 'id', editor: 'generic', source_glob: `${R}/achievements/shop.json`, sort: 137, name_field: 'name', subtype_field: '' },
  { key: 'codex_group', name: '图鉴分组', group_name: '玩法', id_prefix: 'CODEXG', key_field: 'id', editor: 'generic', source_glob: `${R}/codex/groups.json`, sort: 138, name_field: 'label', subtype_field: 'volume', derived: true },
  { key: 'codex', name: '图鉴条目', group_name: '玩法', id_prefix: 'CODEX', key_field: 'id', editor: 'generic', source_glob: `${R}/codex`, sort: 139, name_field: 'title_key', subtype_field: 'volume', derived: true },
  { key: 'dungeon', name: '副本', group_name: '玩法', id_prefix: 'DUN', key_field: 'dungeon_id', editor: 'generic', source_glob: `${R}/dungeons/*.tres`, sort: 140, name_field: 'dungeon_id', subtype_field: 'map_id' },
  { key: 'teleport_profile', name: '传送档案', group_name: '玩法', id_prefix: 'TPP', key_field: 'profile_id', editor: 'generic', source_glob: `${R}/npcs/teleport_profiles/*.tres`, sort: 141, name_field: 'profile_id', subtype_field: '' },
];

function readText(projectPath, rel) {
  return fs.readFileSync(path.join(projectPath, rel), 'utf8');
}
function readJson(projectPath, rel) {
  return JSON.parse(readText(projectPath, rel).replace(/^\uFEFF/, ''));
}
function fileHash(projectPath, rel) {
  try { return sha256(readText(projectPath, rel)); } catch { return ''; }
}
function makeAsset(cat, bizKey, name, subtype, data, sourcePath, sourceHash, derived = false, rawForHash) {
  // 条目级哈希：JSON 源文件按条目定位；派生域按「重新派生后的条目」定位；.tres 源保持文件级哈希
  // rawForHash：台账 data 是平铺形态（如 original_item 的 stats.* 升格），哈希要按文件里的原始条目算
  const eHash = (JSON_SOURCE_MAP[cat] || derived) ? entryHash(rawForHash !== undefined ? rawForHash : data) : '';
  return { category: cat, biz_key: String(bizKey), name: String(name ?? ''), subtype: String(subtype ?? ''), data, source_path: sourcePath, source_hash: sourceHash, entry_hash: eHash };
}

// 成就辅助表：根为数组的表（categories/series/map_sets/titles/cosmetics），
// 或包一层 {version, xxx: []} 的表（milestones/reward_packs/shop）
function loadJsonTable(ctx, cat, rel, root, nameField, subtypeField) {
  const abs = path.join(ctx.projectPath, rel);
  if (!fs.existsSync(abs)) return { entries: [] };
  const raw = readJson(ctx.projectPath, rel);
  const h = fileHash(ctx.projectPath, rel);
  const rows = root ? (raw && Array.isArray(raw[root]) ? raw[root] : []) : (Array.isArray(raw) ? raw : []);
  const entries = rows
    .filter((e) => e && typeof e === 'object' && e.id !== undefined)
    .map((e) => makeAsset(cat, e.id, e[nameField], e[subtypeField] ?? '', e, rel, h));
  return { entries };
}

// .tres 目录（副本 / 传送档案）：游戏侧 g_data_manager._load_dir 按资源里的 key 字段索引
function loadTresDir(ctx, cat, rel, keyField, subtypeField) {
  const dir = path.join(ctx.projectPath, rel);
  if (!fs.existsSync(dir)) return { entries: [] };
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.tres')).sort();
  const entries = [];
  for (const f of files) {
    const fileRel = rel + '/' + f;
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    const { resource } = parseTres(text);
    delete resource.script;
    const key = resource[keyField] || f.replace(/\.tres$/, '');
    entries.push(makeAsset(cat, key, resource[keyField] || key, resource[subtypeField] ?? '', resource, fileRel, sha256(text)));
  }
  return { entries };
}

// 图鉴条目 + 图鉴分组：派生域。
// 条目分散在 codex_monster/npc/area.json 与 codex_card_*.tres，且 area 条目的 group 由
// map_sets + groups.json 派生；分组整体由 map_sets.json + groups.json 派生。
// 计算统一放在 derivedSources.js，导入器与漂移校验器共用同一份，避免两边口径漂移。
function derivedOf(ctx) {
  if (!ctx.derived) ctx.derived = computeDerivedEntries(ctx.projectPath);
  return ctx.derived;
}
function loadCodex(ctx) {
  return { entries: derivedOf(ctx).codex.map((e) => makeAsset('codex', e.biz_key, e.name, e.subtype, e.data, e.source_path, e.source_hash, true)) };
}
// 图鉴分组：由 map_sets + groups.json 派生（只读浏览，不做回写）
function loadCodexGroupTable(ctx) {
  return { entries: derivedOf(ctx).codex_group.map((e) => makeAsset('codex_group', e.biz_key, e.name, e.subtype, e.data, e.source_path, e.source_hash, true)) };
}

// ─── 各分类适配器 ───
const LOADERS = {
  item(ctx) {
    const rel = `${R}/items/items.json`; const raw = readJson(ctx.projectPath, rel); const h = fileHash(ctx.projectPath, rel);
    return { entries: (raw.entries || []).map((e) => makeAsset('item', e.item_id, e.display_name, e.item_type, e, rel, h)) };
  },
  // A1：原版装备库。items 是 map（key = 数字 original_item_id），台账存平铺条目（stats.* 升格）。
  original_item(ctx) {
    const rel = `${R}/original/items.json`; const raw = readJson(ctx.projectPath, rel); const h = fileHash(ctx.projectPath, rel);
    const items = raw.items || {};
    return {
      entries: Object.entries(items).map(([k, e]) => makeAsset('original_item', k, e.display_name, e.item_type, flattenItem(e), rel, h, false, e)),
    };
  },
  // A2：原版怪物库。monsters 是 map（key = 数字 original_monster_id），台账存平铺条目。
  original_monster(ctx) {
    const rel = `${R}/original/monsters.json`; const raw = readJson(ctx.projectPath, rel); const h = fileHash(ctx.projectPath, rel);
    const monsters = raw.monsters || {};
    return {
      entries: Object.entries(monsters).map(([k, e]) => makeAsset('original_monster', k, e.display_name, e.is_boss, flattenItem(e), rel, h, false, e)),
    };
  },
  // A2：原版掉落组。drops 扁平数组按 (original_monster_id, drop_set) 分组，组内按 drop_index 排序；
  // 一个组 = 一条 original_drop 资产（biz_key = `${monster_id}#${drop_set}`）。
  original_drop(ctx) {
    const rel = `${R}/original/monsters.json`; const raw = readJson(ctx.projectPath, rel); const h = fileHash(ctx.projectPath, rel);
    const monsters = raw.monsters || {};
    const drops = Array.isArray(raw.drops) ? raw.drops : [];
    const groups = new Map();
    for (const d of drops) {
      if (!d || d.original_monster_id === undefined) continue; // orphan_drops 不进组
      const mk = `${d.original_monster_id}#${d.drop_set}`;
      if (!groups.has(mk)) groups.set(mk, { monster_id: d.original_monster_id, drop_set: d.drop_set, rows: [] });
      groups.get(mk).rows.push(d);
    }
    return {
      entries: [...groups.values()].map((g) => {
        const monster = monsters[g.monster_id] || {};
        const rows = groupRows(drops, g.monster_id, g.drop_set);
        return makeAsset('original_drop', `${g.monster_id}#${g.drop_set}`, `${monster.display_name || g.monster_id} #${g.drop_set}`, g.drop_set,
          { original_monster_id: g.monster_id, drop_set: g.drop_set, monster_name: monster.display_name || '', drops: rows }, rel, h);
      }),
    };
  },
  // A-1 / A-3：原版套装。set_bonuses.json 的 sets 是数组，key = set_id（字符串）。
  equip_set(ctx) {
    const rel = `${R}/original/set_bonuses.json`; const raw = readJson(ctx.projectPath, rel); const h = fileHash(ctx.projectPath, rel);
    const sets = Array.isArray(raw.sets) ? raw.sets : [];
    return {
      entries: sets.filter((e) => e && typeof e === 'object' && e.set_id !== undefined && e.set_id !== null)
        .map((e) => makeAsset('equip_set', e.set_id, e.name, '', e, rel, h)),
    };
  },
  // P2 C-2：R 层只读分类（npcs.json / maps.json / map_links.json；只读，不写回）
  original_npc(ctx) {
    const rel = `${R}/original/npcs.json`; const raw = readJson(ctx.projectPath, rel); const h = fileHash(ctx.projectPath, rel);
    const rows = raw.npcs || {};
    return {
      entries: Object.entries(rows).map(([k, e]) => makeAsset('original_npc', e.original_npc_id ?? k, e.display_name, e.category, e, rel, h)),
    };
  },
  original_dialog_page(ctx) {
    const rel = `${R}/original/npcs.json`; const raw = readJson(ctx.projectPath, rel); const h = fileHash(ctx.projectPath, rel);
    const rows = raw.pages || {};
    return {
      entries: Object.entries(rows).map(([k, e]) => makeAsset('original_dialog_page', e.original_page_id ?? k, e.name, e.dialog_type, e, rel, h)),
    };
  },
  original_map(ctx) {
    const rel = `${R}/original/maps.json`; const raw = readJson(ctx.projectPath, rel); const h = fileHash(ctx.projectPath, rel);
    const rows = raw.maps || {};
    return {
      entries: Object.entries(rows).map(([k, e]) => makeAsset('original_map', e.original_map_id ?? k, e.display_name, '', e, rel, h)),
    };
  },
  original_map_link(ctx) {
    const rel = `${R}/original/map_links.json`; const raw = readJson(ctx.projectPath, rel); const h = fileHash(ctx.projectPath, rel);
    const rows = Array.isArray(raw.movement) ? raw.movement : [];
    return {
      entries: rows.filter((e) => e && e.original_movement_id !== undefined && e.original_movement_id !== null)
        .map((e) => makeAsset('original_map_link', e.original_movement_id, e.name, '', e, rel, h)),
    };
  },
  original_safe_zone(ctx) {
    const rel = `${R}/original/map_links.json`; const raw = readJson(ctx.projectPath, rel); const h = fileHash(ctx.projectPath, rel);
    const rows = Array.isArray(raw.safe_zones) ? raw.safe_zones : [];
    return {
      entries: rows.filter((e) => e && e.original_safezone_id !== undefined && e.original_safezone_id !== null)
        .map((e) => makeAsset('original_safe_zone', e.original_safezone_id, e.name, e.start_class, e, rel, h)),
    };
  },
  card(ctx) {
    const rel = `${R}/cards/cards.json`; const raw = readJson(ctx.projectPath, rel); const h = fileHash(ctx.projectPath, rel);
    return { entries: (raw.cards || []).map((e) => makeAsset('card', e.card_id, e.name, e.quality, e, rel, h)) };
  },
  quest(ctx) {
    const rel = `${R}/quests/quests.json`; const raw = readJson(ctx.projectPath, rel); const h = fileHash(ctx.projectPath, rel);
    return { entries: (raw.entries || []).map((e) => makeAsset('quest', e.quest_id, e.title_key, e.quest_type, e, rel, h)) };
  },
  npc(ctx) {
    const rel = `${R}/npcs/npcs.json`; const raw = readJson(ctx.projectPath, rel); const h = fileHash(ctx.projectPath, rel);
    return { entries: (raw.entries || []).map((e) => makeAsset('npc', e.npc_id, e.display_name, e.category, e, rel, h)) };
  },
  shop(ctx) {
    const rel = `${R}/shops/shops.json`; const raw = readJson(ctx.projectPath, rel); const h = fileHash(ctx.projectPath, rel);
    return { entries: (raw.entries || []).map((e) => makeAsset('shop', e.shop_id, e.shop_id, '', e, rel, h)) };
  },
  skill(ctx) {
    const rel = `${R}/skills/skills.json`; const raw = readJson(ctx.projectPath, rel); const h = fileHash(ctx.projectPath, rel);
    return { entries: (raw.entries || []).map((e) => makeAsset('skill', e.skill_id, e.display_name, e.skill_type, e, rel, h)) };
  },
  achievement(ctx) {
    const rel = `${R}/achievements/achievements.json`; const raw = readJson(ctx.projectPath, rel); const h = fileHash(ctx.projectPath, rel);
    return { entries: (raw.achievements || []).map((e) => makeAsset('achievement', e.id, e.name, e.category, e, rel, h)) };
  },
  treasure(ctx) {
    const rel = `${R}/treasure/treasure_spots.json`; const raw = readJson(ctx.projectPath, rel); const h = fileHash(ctx.projectPath, rel);
    return { entries: (raw.entries || []).map((e) => makeAsset('treasure', e.spot_id, e.spot_id, e.tier, e, rel, h)) };
  },
  divination(ctx) {
    const rel = `${R}/divination/fortune_pool.json`; const raw = readJson(ctx.projectPath, rel); const h = fileHash(ctx.projectPath, rel);
    return { entries: (raw.fortunes || []).map((e) => makeAsset('divination', e.fortune_id, e.name, e.quality, e, rel, h)) };
  },
  spawn(ctx) {
    const rel = `${R}/spawn/town_density.json`; const raw = readJson(ctx.projectPath, rel); const h = fileHash(ctx.projectPath, rel);
    // data 就是 region 对象本身（与源文件一致，避免 diff 出现伪差异）
    const entries = Object.entries(raw.regions || {}).map(([region, v]) => makeAsset('spawn', region, region, '', { ...v }, rel, h));
    return { entries };
  },
  map(ctx) {
    const rel = `${R}/maps`;
    const dir = path.join(ctx.projectPath, rel);
    const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.tres')).sort() : [];
    const entries = [];
    for (const f of files) {
      const text = fs.readFileSync(path.join(dir, f), 'utf8');
      const { resource } = parseTres(text);
      delete resource.script;
      const key = resource.map_id || f.replace(/\.tres$/, '');
      entries.push(makeAsset('map', key, resource.title_text || key, resource.map_pack_id, resource, `${rel}/${f}`, sha256(text)));
    }
    return { entries };
  },
  monster(ctx) {
    const rel = `${R}/monsters`;
    const dir = path.join(ctx.projectPath, rel);
    const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.tres')).sort() : [];
    const entries = [];
    for (const f of files) {
      const text = fs.readFileSync(path.join(dir, f), 'utf8');
      const { resource } = parseTres(text);
      delete resource.script;
      const key = resource.monster_id || f.replace(/\.tres$/, '');
      entries.push(makeAsset('monster', key, resource.display_name || key, resource.element, resource, `${rel}/${f}`, sha256(text)));
    }
    return { entries };
  },
  // ─── 成就 8 张辅助表 ───
  achievement_category(ctx) { return loadJsonTable(ctx, 'achievement_category', R + '/achievements/categories.json', null, 'name', ''); },
  achievement_series(ctx) { return loadJsonTable(ctx, 'achievement_series', R + '/achievements/series.json', null, 'name', 'category'); },
  achievement_map_set(ctx) { return loadJsonTable(ctx, 'achievement_map_set', R + '/achievements/map_sets.json', null, 'name', ''); },
  achievement_title(ctx) { return loadJsonTable(ctx, 'achievement_title', R + '/achievements/titles.json', null, 'name', 'source'); },
  achievement_reward_pack(ctx) { return loadJsonTable(ctx, 'achievement_reward_pack', R + '/achievements/reward_packs.json', 'packs', 'name', ''); },
  achievement_milestone(ctx) { return loadJsonTable(ctx, 'achievement_milestone', R + '/achievements/milestones.json', 'milestones', 'name', ''); },
  achievement_cosmetic(ctx) { return loadJsonTable(ctx, 'achievement_cosmetic', R + '/achievements/cosmetics.json', null, 'name', 'kind'); },
  achievement_shop(ctx) { return loadJsonTable(ctx, 'achievement_shop', R + '/achievements/shop.json', 'shop', 'name', ''); },

  // ─── 副本 / 传送档案（.tres）───
  dungeon(ctx) { return loadTresDir(ctx, 'dungeon', R + '/dungeons', 'dungeon_id', 'map_id'); },
  teleport_profile(ctx) { return loadTresDir(ctx, 'teleport_profile', R + '/npcs/teleport_profiles', 'profile_id', ''); },

  // ─── 图鉴（按 manifest 派生，只读浏览）───
  codex(ctx) { return loadCodex(ctx); },
  codex_group(ctx) { return loadCodexGroupTable(ctx); },
};

// ─── 概率表适配器 ───
function loadDrops(ctx) {
  const rel = `${R}/drops/drops.json`; const raw = readJson(ctx.projectPath, rel); const h = fileHash(ctx.projectPath, rel);
  const tables = (raw.entries || []).map((t) => ({
    table_key: t.table_id, kind: 'drop', name: t.table_id, roll_count: Number(t.roll_count ?? 1),
    chance: t.chance ?? null, defaults: JSON.stringify(t.defaults ?? {}),
    meta: JSON.stringify({ source: 'drops.json' }),
    source_path: rel, source_hash: h,
    entries: (t.entries || []).map((e, i) => ({
      target_category: 'item', target_key: String(e.item_id), weight: Number(e.weight ?? 1),
      min_qty: Number(e.min_qty ?? 1), max_qty: Number(e.max_qty ?? 1),
      cond: JSON.stringify(e.class_filter ? { class_filter: e.class_filter } : {}), sort: i,
    })),
  }));
  return { tables, configs: [] };
}

function loadCardPools(ctx) {
  const rel = `${R}/cards/card_pools.json`; const raw = readJson(ctx.projectPath, rel); const h = fileHash(ctx.projectPath, rel);
  const pools = raw.pools || {};
  const tables = [];
  let defaults = null;
  for (const [key, pool] of Object.entries(pools)) {
    if (key === 'defaults') { defaults = pool; continue; }
    tables.push({
      table_key: key, kind: 'card_pool', name: key, roll_count: Number(pool.roll_count ?? 1),
      chance: pool.chance ?? null, defaults: '{}', meta: JSON.stringify({ source: 'card_pools.json' }),
      source_path: rel, source_hash: h,
      entries: (pool.entries || []).map((e, i) => ({
        target_category: 'card', target_key: String(e.card_id), weight: Number(e.weight ?? 1),
        min_qty: 1, max_qty: 1,
        cond: JSON.stringify({ min_level: e.min_level ?? null, max_level: e.max_level ?? null }), sort: i,
      })),
    });
  }
  const configs = [];
  if (defaults) {
    configs.push({ key: 'cards.pools.defaults', group_key: '卡牌', value_type: 'json', value: defaults, source_path: rel, source_hash: h });
  }
  return { tables, configs };
}

// ─── 配置项适配器 ───
function flatten(obj, prefix, out) {
  for (const [k, v] of Object.entries(obj || {})) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) flatten(v, key, out);
    else out.push([key, v]);
  }
  return out;
}

function loadConfigs(ctx) {
  const configs = [];
  const rel = `${R}/balance.json`;
  if (fs.existsSync(path.join(ctx.projectPath, rel))) {
    const raw = readJson(ctx.projectPath, rel); const h = fileHash(ctx.projectPath, rel);
    for (const [k, v] of flatten(raw, 'balance', [])) {
      const group = k.split('.')[1] || 'balance';
      configs.push({ key: k, group_key: `数值/${group}`, value_type: typeof v === 'number' ? (Number.isInteger(v) ? 'int' : 'float') : typeof v === 'boolean' ? 'bool' : typeof v === 'string' ? 'string' : 'json', value: v, source_path: rel, source_hash: h });
    }
  }
  const bs = `${R}/base_stat.json`;
  if (fs.existsSync(path.join(ctx.projectPath, bs))) {
    const raw = readJson(ctx.projectPath, bs); const h = fileHash(ctx.projectPath, bs);
    for (const [cls, v] of Object.entries(raw)) configs.push({ key: `base_stat.${cls}`, group_key: '数值/职业', value_type: 'json', value: v, source_path: bs, source_hash: h });
  }
  for (const name of TRES_CONFIG_FILES) {
    const relPath = tresConfigRel(name);
    const full = path.join(ctx.projectPath, relPath);
    if (!fs.existsSync(full)) continue;
    const text = fs.readFileSync(full, 'utf8');
    const { resource } = parseTres(text); delete resource.script;
    configs.push({ key: name, group_key: '数值/表', value_type: 'json', value: resource, source_path: relPath, source_hash: sha256(text) });
  }
  return configs;
}

// ─── 执行器 ───
export function importSources(project, db, opts = {}) {
  const only = opts.categories ? new Set(opts.categories) : null;
  const ctx = { projectPath: project.path, derived: null };
  const stats = { categories: { inserted: 0, updated: 0, unchanged: 0 }, by_category: {}, assets: { inserted: 0, updated: 0, unchanged: 0, removed: 0 }, probTables: 0, probEntries: 0, configs: 0, errors: [], missing_categories: [] };

  const upsertCategory = (meta, entries) => {
    const schema = inferSchema(entries.map((e) => e.data), { category: meta.key, keyField: meta.key_field, nameField: meta.name_field, subtypeField: meta.subtype_field });
    const existing = db.prepare('SELECT * FROM category_def WHERE key = ?').get(meta.key);
    if (existing) {
      db.prepare(`UPDATE category_def SET name=?, group_name=?, id_prefix=?, key_field=?, schema_json=?, source_glob=?, editor=?, sort=? WHERE key=?`)
        .run(meta.name, meta.group_name, meta.id_prefix, meta.key_field, JSON.stringify(schema), meta.source_glob, meta.editor, meta.sort, meta.key);
    } else {
      const listColumns = defaultListColumns(schema, meta.key_field, meta.name_field, meta.subtype_field);
      db.prepare(`INSERT INTO category_def (key,name,group_name,id_prefix,key_field,schema_json,list_columns,editor,source_glob,default_source_kind,sort,enabled)
                  VALUES (?,?,?,?,?,?,?,?,?,?,?,1)`)
        .run(meta.key, meta.name, meta.group_name, meta.id_prefix, meta.key_field, JSON.stringify(schema), JSON.stringify(listColumns), meta.editor, meta.source_glob, 'live', meta.sort);
    }
  };

  for (const meta of CATEGORIES) {
    if (only && !only.has(meta.key)) continue;
    const loader = LOADERS[meta.key];
    if (!loader) continue;
    try {
      const { entries } = loader(ctx);
      upsertCategory(meta, entries);
      let ins = 0, upd = 0, same = 0;
      for (const e of entries) {
        const dataJson = JSON.stringify(e.data);
        const row = db.prepare('SELECT id, data, source_hash, entry_hash FROM asset WHERE project_id=? AND category=? AND biz_key=?').get(project.id, e.category, e.biz_key);
        const searchText = [e.name, e.biz_key, e.data.description || e.data.desc || ''].join(' ').toLowerCase();
        if (!row) {
          db.prepare(`INSERT INTO asset (id,project_id,category,biz_key,name,subtype,status,data,search_text,source_path,source_hash,entry_hash,source_kind,created_at)
                      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
            .run(newId('ast_'), project.id, e.category, e.biz_key, e.name, e.subtype, 'published', dataJson, searchText, e.source_path, e.source_hash, e.entry_hash, 'live', nowIso());
          ins++;
        } else if (row.data === dataJson && row.source_hash === e.source_hash && row.entry_hash === e.entry_hash) {
          same++;
        } else {
          db.prepare(`UPDATE asset SET name=?, subtype=?, data=?, search_text=?, source_path=?, source_hash=?, entry_hash=?, updated_at=? WHERE id=?`)
            .run(e.name, e.subtype, dataJson, searchText, e.source_path, e.source_hash, e.entry_hash, nowIso(), row.id);
          upd++;
        }
      }
      // 派生域（codex / codex_group）：源文件里已不存在的条目必须从台账移除，
      // 否则被 exclude 的分组 / 改掉的 map_sets 会留下「幽灵条目」。
      let rem = 0;
      if (meta.derived) {
        const keep = new Set(entries.map((e) => e.biz_key));
        for (const s of db.prepare('SELECT id, biz_key FROM asset WHERE project_id=? AND category=?').all(project.id, meta.key)) {
          if (keep.has(s.biz_key)) continue;
          db.prepare('DELETE FROM asset WHERE id=?').run(s.id);
          rem++;
        }
      }
      stats.by_category[meta.key] = { loaded: entries.length, inserted: ins, updated: upd, unchanged: same, removed: rem };
      stats.categories.inserted += ins; stats.categories.updated += upd; stats.categories.unchanged += same;
      stats.assets.inserted += ins; stats.assets.updated += upd; stats.assets.unchanged += same; stats.assets.removed += rem;
    } catch (err) {
      stats.errors.push({ category: meta.key, error: String(err && err.message || err) });
    }
  }

  // 概率表
  if (!only || only.has('drops') || only.has('card_pools')) {
    try {
      const dropRes = loadDrops(ctx);
      const poolRes = loadCardPools(ctx);
      for (const t of [...dropRes.tables, ...poolRes.tables]) {
        let row = db.prepare('SELECT id, source_hash FROM prob_table WHERE project_id=? AND table_key=?').get(project.id, t.table_key);
        // 源文件是否在台账之外被改过：决定冲突时以谁为准（AB-007）
        const fileChanged = !!(row && row.source_hash && t.source_hash && row.source_hash !== t.source_hash);
        if (!row) {
          const id = newId('pt_');
          db.prepare(`INSERT INTO prob_table (id,project_id,table_key,kind,name,roll_count,chance,defaults,meta,source_path,source_hash,created_at)
                      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
            .run(id, project.id, t.table_key, t.kind, t.name, t.roll_count, t.chance, t.defaults, t.meta, t.source_path, t.source_hash, nowIso());
          row = { id, source_hash: t.source_hash };
        } else {
          db.prepare(`UPDATE prob_table SET kind=?, name=?, roll_count=?, chance=?, defaults=?, meta=?, source_path=?, source_hash=?, updated_at=? WHERE id=?`)
            .run(t.kind, t.name, t.roll_count, t.chance, t.defaults, t.meta, t.source_path, t.source_hash, nowIso(), row.id);
        }
        stats.probTables++;
        // 条目合并：不再「先删后建」——手工新增 / 手工改过的条目不丢（AB-007）
        const existing = db.prepare('SELECT * FROM prob_entry WHERE table_id=? ORDER BY sort, id').all(row.id);
        const byKey = new Map(existing.map((e) => [e.target_category + '|' + e.target_key, e]));
        const fileKeys = new Set();
        for (const e of t.entries) {
          const k = e.target_category + '|' + e.target_key;
          fileKeys.add(k);
          const cur = byKey.get(k);
          if (!cur) {
            db.prepare(`INSERT INTO prob_entry (id,project_id,table_id,target_category,target_key,weight,min_qty,max_qty,cond,sort,created_at)
                        VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
              .run(newId('pe_'), project.id, row.id, e.target_category, e.target_key, e.weight, e.min_qty, e.max_qty, e.cond, e.sort, nowIso());
            stats.probEntries++;
            continue;
          }
          const unchanged = Number(cur.weight) === Number(e.weight) && Number(cur.min_qty) === Number(e.min_qty)
            && Number(cur.max_qty) === Number(e.max_qty) && String(cur.cond || '{}') === String(e.cond || '{}');
          if (unchanged) { stats.probEntries++; continue; }
          if (!fileChanged) {
            // 文件没动过 → 差异来自台账里的手工编辑，保留手工值
            stats.probPreserved = (stats.probPreserved || 0) + 1;
            stats.probEntries++;
            continue;
          }
          db.prepare('UPDATE prob_entry SET weight=?, min_qty=?, max_qty=?, cond=?, sort=? WHERE id=?')
            .run(e.weight, e.min_qty, e.max_qty, e.cond, e.sort, cur.id);
          stats.probEntries++;
          stats.probSynced = (stats.probSynced || 0) + 1;
        }
        for (const cur of existing) {
          if (fileKeys.has(cur.target_category + '|' + cur.target_key)) continue;
          // 源文件里没有、库里独有 → 手工新增的条目，保留
          stats.probPreserved = (stats.probPreserved || 0) + 1;
        }
      }
      const cfgList = [...dropRes.configs, ...poolRes.configs];
      for (const c of cfgList) countConfigStat(stats, upsertConfig(project, db, c));
      stats.configs += cfgList.length;
    } catch (err) {
      stats.errors.push({ category: 'prob', error: String(err && err.message || err) });
    }
  }

  // 配置项
  if (!only || only.has('config')) {
    try {
      const list = loadConfigs(ctx);
      for (const c of list) countConfigStat(stats, upsertConfig(project, db, c));
      stats.configs += list.length;
    } catch (err) {
      stats.errors.push({ category: 'config', error: String(err && err.message || err) });
    }
  }

  ensureRegressionConfig(project, db); // 系统配置：发布后回归钩子（不来自源文件，缺失才补）

  // AB-025：导入后仍没有资产（或导入报错）的分类 → missing_categories（供升级检测 / 页面提示）
  stats.missing_categories = missingCategories(db, project.id);

  db.prepare(`INSERT INTO publish_job (id,project_id,type,scope,status,stats,created_at,finished_at)
              VALUES (?,?,?,?,?,?,?,?)`)
    .run(newId('job_'), project.id, 'import', JSON.stringify(opts.categories || 'all'), stats.errors.length ? 'failed' : 'done', JSON.stringify(stats), nowIso(), nowIso());
  // 导入后重建引用图：asset_relation 必须随导入写入（AB-010）
  const relStats = rebuildRelations(project, db);
  stats.relations = relStats.count;
  logChange(db, project.id, 'import', 'all', 'import', { stats }, 'system');
  return stats;
}

function upsertConfig(project, db, c) {
  const def = db.prepare('SELECT key FROM config_def WHERE key=?').get(c.key);
  const schema = JSON.stringify(c.value_type === 'json' ? {} : { type: c.value_type });
  if (!def) {
    db.prepare(`INSERT INTO config_def (key,group_key,label,value_type,schema_json,default_value,description,source_path) VALUES (?,?,?,?,?,?,?,?)`)
      .run(c.key, c.group_key || '', c.key, c.value_type || 'json', schema, JSON.stringify(c.value), '', c.source_path || '');
  } else {
    db.prepare(`UPDATE config_def SET group_key=?, value_type=?, source_path=? WHERE key=?`).run(c.group_key || '', c.value_type || 'json', c.source_path || '', c.key);
  }
  const valueJson = JSON.stringify(c.value);
  const row = db.prepare('SELECT id, value, source_hash, version FROM config_item WHERE project_id=? AND key=?').get(project.id, c.key);
  if (!row) {
    db.prepare(`INSERT INTO config_item (id,project_id,key,group_key,value,status,version,source_hash,updated_at,updated_by) VALUES (?,?,?,?,?,?,?,?,?,?)`)
      .run(newId('cfg_'), project.id, c.key, c.group_key || '', valueJson, 'published', 1, c.source_hash || '', nowIso(), 'system');
    db.prepare(`INSERT INTO config_history (id,project_id,key,version,value,note,operator,created_at) VALUES (?,?,?,?,?,?,?,?)`)
      .run(newId('cfgh_'), project.id, c.key, 1, valueJson, 'import', 'system', nowIso());
    return 'created';
  }
  if (row.value === valueJson) return 'unchanged';
  // 源文件是否在台账之外被改过：决定以文件还是以台账为准（AB-007）
  const fileChanged = !!(row.source_hash && c.source_hash && row.source_hash !== c.source_hash);
  if (!fileChanged) {
    // 文件没动过 → 台账里的值是手工改的，导入不得静默覆盖
    return 'preserved';
  }
  // 文件被外部改过 → 以文件为准，并记版本与历史
  const version = Number(row.version || 1) + 1;
  db.prepare(`UPDATE config_item SET value=?, group_key=?, version=?, source_hash=?, status=?, updated_at=?, updated_by=? WHERE id=?`)
    .run(valueJson, c.group_key || '', version, c.source_hash || '', 'draft', nowIso(), 'import', row.id);
  db.prepare(`INSERT INTO config_history (id,project_id,key,version,value,note,operator,created_at) VALUES (?,?,?,?,?,?,?,?)`)
    .run(newId('cfgh_'), project.id, c.key, version, valueJson, 'import', 'system', nowIso());
  return 'updated';
}

// 统计导入时配置项的处理结果：保留手工值 / 以文件为准覆盖
function countConfigStat(stats, outcome) {
  if (outcome === 'preserved') stats.configPreserved = (stats.configPreserved || 0) + 1;
  if (outcome === 'updated') stats.configUpdated = (stats.configUpdated || 0) + 1;
}

export function listSources(projectPath) {
  return CATEGORIES.map((c) => ({ key: c.key, name: c.name, source_glob: c.source_glob, exists: fs.existsSync(path.join(projectPath, c.source_glob.replace('/*.tres', ''))) }));
}

// AB-025：库里尚未入库（无任何资产）的分类列表
export function missingCategories(db, projectId) {
  const counts = new Map(db.prepare('SELECT category, COUNT(*) c FROM asset WHERE project_id = ? GROUP BY category').all(projectId).map((x) => [x.category, x.c]));
  return CATEGORIES.filter((c) => LOADERS[c.key] && !(counts.get(c.key) > 0)).map((c) => c.key);
}

// AB-025：导入源与库的覆盖状态（供前端检测「有 N 个分类尚未入库」并一键导入）
export function importStatus(project, db) {
  const counts = new Map(db.prepare('SELECT category, COUNT(*) c FROM asset WHERE project_id = ? GROUP BY category').all(project.id).map((x) => [x.category, x.c]));
  const categories = CATEGORIES.map((c) => ({
    key: c.key,
    name: c.name,
    source_glob: c.source_glob,
    asset_count: counts.get(c.key) || 0,
    imported: (counts.get(c.key) || 0) > 0,
  }));
  const missing = categories.filter((c) => !c.imported).map((c) => c.key);
  return {
    total_categories: categories.length,
    imported_categories: categories.length - missing.length,
    missing_categories: missing,
    categories,
  };
}
