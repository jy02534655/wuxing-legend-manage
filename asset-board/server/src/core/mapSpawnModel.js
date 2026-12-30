// core/mapSpawnModel.js — 会话 DF（AB-PLAN-126 / AB-REQ-130 / A232 / AB-078）R5：
// 地图怪物分布聚合模型（只读 maps.json + 各地图 .tres 的 spawn_regions）。
// 红线：纯函数，不改 MapThumb.vue/mapThumbCache.js/thumbData.js；不挂路由；不臆造怪物。

import fs from 'node:fs';
import path from 'node:path';

/**
 * 解析 .tres 文本中的 spawn_regions 数组（轻量递归下降解析器，仅支持本格式子集）。
 * 返回 [{ region_id, region_description, is_boss_region, pool: [{kind, monster_id, count, level_min, level_max, is_boss}] }]
 */
export function parseTresSpawnRegions(tresText) {
  const idx = tresText.indexOf('spawn_regions');
  if (idx === -1) return [];
  // 结构：spawn_regions = Array[Dictionary]([ ... ]) —— 定位 '(' 之后的 '[' 才是内容数组
  const paren = tresText.indexOf('(', idx);
  const arrStart = paren === -1 ? tresText.indexOf('[', idx) : tresText.indexOf('[', paren);
  if (arrStart === -1) return [];
  const tokens = tokenize(tresText.slice(arrStart));
  let p = 0;
  const parseValue = () => {
    const t = tokens[p];
    if (t === '[') { p++; const arr = []; while (tokens[p] !== ']') { arr.push(parseValue()); if (tokens[p] === ',') p++; } p++; return arr; }
    if (t === '{') { p++; const obj = {}; while (tokens[p] !== '}') { const k = String(tokens[p]).replace(/^"|"$/g, ''); p += 2; obj[k] = parseValue(); if (tokens[p] === ',') p++; } p++; return obj; }
    if (t === '(') { p++; const v = parseValue(); if (tokens[p] === ')') p++; return v; }
    // 字符串字面量
    if (t && t.startsWith('"')) { p++; return t.replace(/^"|"$/g, ''); }
    // 类型前缀值（如 Array[Rect2i]([]) / Array[Dictionary]([...]) / Vector2i(...) / Color(...)）
    if (t && /^[A-Za-z]/.test(t)) {
      const isArrayTyped = /array/i.test(t);
      p++;
      // 跳过 [Type] 段
      if (tokens[p] === '[') { let d = 1; p++; while (p < tokens.length && d > 0) { if (tokens[p] === '[') d++; else if (tokens[p] === ']') d--; p++; } }
      // (...) 内是真实值（Array[...] 型），否则整体跳过（Color/Vector2i 等）
      if (tokens[p] === '(') {
        if (isArrayTyped) return parseValue();
        let d = 1; p++; while (p < tokens.length && d > 0) { if (tokens[p] === '(') d++; else if (tokens[p] === ')') d--; p++; }
        return null;
      }
      return null;
    }
    if (t === 'true' || t === 'false' || /^-?\d+(\.\d+)?$/.test(t)) {
      p++;
      return t === 'true' ? true : t === 'false' ? false : isNaN(Number(t)) ? t.replace(/^"|"$/g, '') : Number(t);
    }
    p++;
    return t;
  };
  // 顶层是数组（region 列表）
  const regions = parseValue();
  return (Array.isArray(regions) ? regions : []).map((r) => ({
    region_id: r.region_id || '',
    region_description: r.region_description || '',
    is_boss_region: !!r.is_boss_region,
    pool: Array.isArray(r.pool) ? r.pool.map((m) => ({
      kind: m.kind || '',
      monster_id: m.monster_id ?? null,
      count: Number(m.count) || 0,
      level_min: m.level_min ?? null,
      level_max: m.level_max ?? null,
      is_boss: !!m.is_boss,
    })) : [],
  }));
}

// 轻量 tokenizer：识别字符串/数字/布尔/标识符/括号/逗号
function tokenize(s) {
  const out = [];
  let i = 0;
  const n = s.length;
  while (i < n) {
    const c = s[i];
    if (c === ' ' || c === '\n' || c === '\r' || c === '\t') { i++; continue; }
    if (c === '[' || c === ']' || c === '{' || c === '}' || c === ',') { out.push(c); i++; continue; }
    if (c === '"') {
      let j = i + 1; let str = '';
      while (j < n && s[j] !== '"') { if (s[j] === '\\') { str += s[j + 1]; j += 2; } else { str += s[j]; j++; } }
      out.push(`"${str}"`); i = j + 1; continue;
    }
    // 数字 / 标识符 / 布尔
    let j = i;
    while (j < n && !/[\s,\[\]{}"]/.test(s[j])) j++;
    out.push(s.slice(i, j));
    i = j;
  }
  return out;
}

/**
 * 聚合所有地图的刷怪分布。
 * @param {object} mapsData maps.json 解析结果（含 maps[] 与 regions）
 * @param {string} tresDir resources/data/maps 目录
 * @returns {{ maps: object, summary: object }}
 */
export function aggregateMapSpawns(mapsData, tresDir) {
  const mapNameById = {};
  const maps = Array.isArray(mapsData && mapsData.maps) ? mapsData.maps : [];
  for (const m of maps) mapNameById[String(m.original_map_id)] = m.display_name || m.internal_name || '';

  const byMap = {};
  const allFiles = fs.existsSync(tresDir) ? fs.readdirSync(tresDir).filter((f) => f.endsWith('.tres')) : [];
  let parsedFiles = 0, totalRegions = 0, totalSpawns = 0;

  for (const f of allFiles) {
    const full = path.join(tresDir, f);
    let text;
    try { text = fs.readFileSync(full, 'utf8'); } catch { continue; }
    // map_id 优先从文件内容取，回退文件名
    let mapId = '';
    const midMatch = text.match(/map_id\s*=\s*"([^"]+)"/);
    if (midMatch) mapId = midMatch[1];
    if (!mapId) mapId = f.replace(/\.tres$/, '');
    const regions = parseTresSpawnRegions(text);
    if (!regions.length) continue;
    parsedFiles++;
    const entry = (byMap[mapId] = byMap[mapId] || { map_id: mapId, name: mapNameById[mapId] || '', regions: [] });
    for (const r of regions) {
      totalRegions++;
      const total = r.pool.reduce((s, m) => s + m.count, 0);
      totalSpawns += total;
      entry.regions.push({
        region_id: r.region_id,
        region_description: r.region_description,
        is_boss_region: r.is_boss_region,
        monsters: r.pool.map((m) => ({
          kind: m.kind,
          monster_id: m.monster_id,
          weight: m.count,
          share: total > 0 ? Number((m.count / total).toFixed(4)) : 0,
          level_min: m.level_min,
          level_max: m.level_max,
          is_boss: m.is_boss,
        })),
        total_weight: total,
        bounds: { no_spawn_data: total === 0 },
      });
    }
  }

  // 空区显式标注 no_spawn_data（maps.json 中有 region 但 .tres 无刷怪数据）
  const summary = {
    maps_with_spawn: Object.keys(byMap).length,
    total_regions: totalRegions,
    total_spawns: totalSpawns,
    tres_files_parsed: parsedFiles,
  };
  return { maps: Object.values(byMap), summary };
}

export default { parseTresSpawnRegions, aggregateMapSpawns };