// derivedSources.js — 派生域条目计算（codex / codex_group）
//
// 为什么单独成模块：图鉴不是「一个 JSON 文件一张表」
//   - codex 条目分散在 codex_monster/npc/area.json 与 codex_card_*.tres，
//     且 area 条目的 group 字段由 map_sets + groups.json 派生；
//   - codex 分组整体由 achievements/map_sets.json + codex/groups.json 派生，没有自己的条目文件。
// 导入器与漂移校验器必须用同一份计算，否则「导入时看到的内容」与「校验时看到的内容」会对不上。
//
// 口径与游戏侧一致：GCollectionManager._rebuild_codex_groups / _assign_manual_area_groups。

import fs from 'node:fs';
import path from 'node:path';
import { parseTres } from './tres.js';
import { sha256 } from './db.js';
import { entryHash } from './sourceIndex.js';
import { buildCodexGroups } from './codexGroups.js';

const R = 'resources/data';

/** 派生域分类：台账只读浏览，不可写回 */
export const DERIVED_CATEGORIES = ['codex', 'codex_group'];

function readJson(projectPath, rel) {
  try {
    return JSON.parse(fs.readFileSync(path.join(projectPath, rel), 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

function fileHash(projectPath, rel) {
  try {
    return sha256(fs.readFileSync(path.join(projectPath, rel), 'utf8'));
  } catch {
    return '';
  }
}

/**
 * 计算派生域的全部条目。
 * @returns {{ codex: Array, codex_group: Array }}
 *   条目形如 { biz_key, name, subtype, data, source_path, source_hash, entry_hash }
 */
export function computeDerivedEntries(projectPath) {
  const groups = buildCodexGroups(projectPath);
  const mapGroup = groups.mapGroup;
  const excludedGroups = new Set(groups.excluded);
  const excludedMaps = new Set(groups.excludedMaps);

  const codex = [];
  const pushEntry = (data, fileRel, hash) => {
    if (!data || typeof data !== 'object' || data.id === undefined) return;
    const volume = String(data.volume || '');
    let group = String(data.group || '');
    if (!group && volume === 'area') {
      // 手工地理志条目按 unlock.target（map_id）归组；不覆盖显式配置的 group
      const target = data.unlock && typeof data.unlock === 'object' ? String(data.unlock.target || '') : '';
      if (target) {
        const g = mapGroup.get(target);
        if (g) group = g;
        else if (excludedMaps.has(target)) return; // 被 exclude 的分组：其条目不纳入台账
        // 未归入任何 map_set → 与游戏侧同口径：保持未归组，不塞进兜底组
      }
    }
    if (group && excludedGroups.has(group)) return;
    const merged = Object.assign({}, data, { group });
    codex.push({
      biz_key: String(data.id),
      name: String(data.title_key || data.id),
      subtype: volume,
      data: merged,
      source_path: fileRel,
      source_hash: hash,
      entry_hash: entryHash(merged),
    });
  };

  const dir = R + '/codex';
  const base = path.join(projectPath, dir);
  if (fs.existsSync(base)) {
    for (const f of fs.readdirSync(base).filter((x) => /^codex_(monster|npc|area)\.json$/.test(x)).sort()) {
      const fileRel = dir + '/' + f;
      const raw = readJson(projectPath, fileRel);
      const h = fileHash(projectPath, fileRel);
      for (const e of (raw && Array.isArray(raw.entries) ? raw.entries : [])) pushEntry(e, fileRel, h);
    }
    for (const f of fs.readdirSync(base).filter((x) => x.endsWith('.tres')).sort()) {
      const fileRel = dir + '/' + f;
      const text = fs.readFileSync(path.join(base, f), 'utf8');
      const { resource } = parseTres(text);
      delete resource.script;
      pushEntry(resource, fileRel, sha256(text));
    }
  }

  const groupsFile = R + '/codex/groups.json';
  const groupsHash = fileHash(projectPath, groupsFile);
  const codex_group = groups.groups.map((g) => ({
    biz_key: String(g.id),
    name: String(g.label),
    subtype: String(g.volume),
    data: g,
    source_path: groupsFile,
    source_hash: groupsHash,
    entry_hash: entryHash(g),
  }));

  return { codex, codex_group };
}
