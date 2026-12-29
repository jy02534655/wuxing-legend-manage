// codexGroups.js — 图鉴分组派生（与游戏侧 GCollectionManager._rebuild_codex_groups 同口径）
//
// 分组来源：achievements/map_sets.json（成就/图鉴共用一份区域归组）
// codex/groups.json 只做显示覆盖：
//   overrides  → label / order / parent / enabled / body_template
//   exclude    → 按 map_set id 排除该组（该组及其地图不再出现在可管理列表）
//   fallback   → 未归入任何 map_set 的地图的兜底组
//
// 地图 → 分组：同一地图可能属于多个 map_set（如核心区域与具体洞穴），
// 取成员最少的集合（更具体），并列时取 order 更小者，保证结果确定。

import fs from 'node:fs';
import path from 'node:path';

const R = 'resources/data';

function readJson(projectPath, rel) {
  try {
    return JSON.parse(fs.readFileSync(path.join(projectPath, rel), 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

/**
 * 派生图鉴分组。
 * @returns {{groups: Array, mapGroup: Map<string,string>, excluded: string[], fallbackId: string}}
 */
export function buildCodexGroups(projectPath) {
  const mapSetsRaw = readJson(projectPath, R + '/achievements/map_sets.json');
  const groupsRaw = readJson(projectPath, R + '/codex/groups.json') || {};

  const mapSets = new Map();
  if (Array.isArray(mapSetsRaw)) {
    for (const row of mapSetsRaw) {
      if (!row || typeof row !== 'object') continue;
      const id = String(row.id ?? '');
      if (!id) continue;
      mapSets.set(id, {
        id,
        name: String(row.name ?? id),
        map_ids: Array.isArray(row.map_ids) ? row.map_ids.map(String) : [],
      });
    }
  }

  const overrides = new Map();
  if (Array.isArray(groupsRaw.overrides)) {
    for (const row of groupsRaw.overrides) {
      if (row && typeof row === 'object' && row.id !== undefined) overrides.set(String(row.id), row);
    }
  }
  const excluded = new Set((Array.isArray(groupsRaw.exclude) ? groupsRaw.exclude : []).map(String));
  // 被 exclude 的 map_set 及其地图：台账过滤口径 —— 这类分组及其 area 条目不纳入可管理列表
  const excludedMaps = new Set();
  for (const [sid, set] of mapSets) {
    if (!excluded.has(sid)) continue;
    for (const mid of set.map_ids) excludedMaps.add(mid);
  }
  const fallbackRaw = groupsRaw.fallback && typeof groupsRaw.fallback === 'object' ? groupsRaw.fallback : {};
  const fallbackId = String(fallbackRaw.id ?? 'g_area_other');

  const groups = [];
  let index = 0;
  for (const [sid, set] of mapSets) {
    if (excluded.has(sid)) continue;
    const override = overrides.get(sid) || {};
    if (override.enabled === false) continue;
    groups.push({
      id: sid,
      label: String(override.label ?? set.name ?? sid),
      order: Number.isFinite(Number(override.order)) ? Number(override.order) : index + 1,
      parent: String(override.parent ?? ''),
      volume: 'area',
      map_sets: [sid],
      map_ids: set.map_ids,
      body_template: String(override.body_template ?? ''),
    });
    index++;
  }
  if (!groups.some((g) => g.id === fallbackId)) {
    groups.push({
      id: fallbackId,
      label: String(fallbackRaw.label ?? '其他'),
      order: Number.isFinite(Number(fallbackRaw.order)) ? Number(fallbackRaw.order) : 9999,
      parent: '',
      volume: 'area',
      map_sets: [],
      map_ids: [],
      body_template: '',
    });
  }
  groups.sort((a, b) => a.order - b.order);

  const best = new Map();
  for (const g of groups) {
    for (const mid of g.map_ids) {
      const cur = best.get(mid);
      if (!cur || g.map_ids.length < cur.size || (g.map_ids.length === cur.size && g.order < cur.order)) {
        best.set(mid, { size: g.map_ids.length, order: g.order, group: g.id });
      }
    }
  }
  const mapGroup = new Map();
  for (const [mid, v] of best) mapGroup.set(mid, v.group);

  return { groups, mapGroup, excluded: [...excluded], excludedMaps: [...excludedMaps], fallbackId };
}
