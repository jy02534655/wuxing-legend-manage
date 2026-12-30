// p2Original.js — P2 会话 E：R 层只读领域视图（original_npc / original_map）
// 契约：docs/并行开发分工-P2-角色外观与R层只读-2026-12-30.md §4.1（冻结）
// 只读：从已导入台账（asset 表）投影；不写文件、不建表、不改 asset 表结构。
//   GET /api/domain/original-npcs        列表（170，Card uid='onpc:<id>'，badges:[只读]）
//   GET /api/domain/original-npcs/:npcId 详情（pages/shops/region，含 say/buttons 跳转链与商店道具关联）
//   GET /api/domain/original-maps        列表（289，Card uid='omap:<id>'，badges:[只读]）
//   GET /api/domain/original-maps/:mapId 详情（regions/exits/incoming/safe_zones）
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { withProject } from './_ctx.js';

const r = express.Router();

// ─── 基础工具（与 domain.js 保持一致口径） ───
function parseRows(db, projectId, categories) {
  const marks = categories.map(() => '?').join(',');
  const rows = db.prepare(`SELECT id, category, biz_key, name, subtype, status, data, updated_at
                           FROM asset WHERE project_id = ? AND category IN (${marks})
                           ORDER BY category, biz_key`).all(projectId, ...categories);
  return rows.map((row) => {
    let data = {};
    try { data = JSON.parse(row.data || '{}'); } catch { /* noop */ }
    return { ...row, data };
  });
}

function cmpBizKey(a, b) {
  const na = Number(a), nb = Number(b);
  if (Number.isFinite(na) && Number.isFinite(nb) && String(a).trim() !== '' && String(b).trim() !== '') return na - nb;
  return String(a).localeCompare(String(b));
}

function applySort(list, sort, keyOf = (x) => x.biz_key, titleOf = (x) => x.title) {
  const s = String(sort || '');
  const out = [...list];
  if (s === 'title' || s === 'title_desc') {
    out.sort((a, b) => String(titleOf(a) || '').localeCompare(String(titleOf(b) || ''), 'zh-CN'));
    if (s === 'title_desc') out.reverse();
  } else if (s === 'biz_key_desc') {
    out.sort((a, b) => cmpBizKey(keyOf(b), keyOf(a)));
  } else {
    out.sort((a, b) => cmpBizKey(keyOf(a), keyOf(b)));
  }
  return out;
}

function paginate(req, list) {
  const limit = Math.min(Math.max(Number(req.query.limit || 60) || 60, 1), 200);
  const page = Math.max(Number(req.query.page || 1) || 1, 1);
  const start = (page - 1) * limit;
  return { items: list.slice(start, start + limit), total: list.length, page, limit };
}

function matchQ(q, fields) {
  if (!q) return true;
  const needle = String(q).toLowerCase();
  return fields.some((f) => String(f ?? '').toLowerCase().includes(needle));
}

function readonlyBadge() { return [{ label: '只读', type: 'info' }]; }

// ─── R 层 NPC ───
function npcHasShop(data) {
  return !!(data && data.shop) || (Array.isArray(data && data.shop_page_ids) && data.shop_page_ids.length > 0);
}

function npcShopItemCount(data) {
  let n = 0;
  const pages = data && data.shop && Array.isArray(data.shop.pages) ? data.shop.pages : [];
  for (const pg of pages) n += Array.isArray(pg.items) ? pg.items.length : 0;
  return n;
}

function originalNpcCard(row) {
  const data = row.data || {};
  const region = data.region && typeof data.region === 'object' ? data.region : null;
  const stats = [];
  if (region) {
    stats.push({ label: '地图', value: String(region.map_display_name || `#${region.map_id ?? '—'}`) });
    stats.push({ label: '区域', value: String(region.description || `#${region.original_region_id ?? '—'}`) });
  }
  if (data.entry_page !== undefined && data.entry_page !== null && Number(data.entry_page) !== 0) {
    stats.push({ label: '入口页', value: String(data.entry_page) });
  }
  const shopItems = npcShopItemCount(data);
  if (shopItems > 0) stats.push({ label: '商店道具', value: String(shopItems) });
  if (stats.length < 2) stats.push({ label: '编号', value: String(data.original_npc_id ?? row.biz_key) });
  return {
    uid: `onpc:${row.biz_key}`,
    kind: 'original_npc',
    title: data.display_name || row.name || row.biz_key,
    subtitle: `#${row.biz_key}${region ? ` · ${region.map_display_name || region.map_id || ''}` : ''}`,
    group: 'original_npc',
    group_label: '原版 NPC',
    source: 'runtime',
    source_category: 'original_npc',
    asset_id: row.id,
    linked_asset_id: null,
    biz_key: row.biz_key,
    image: { url: '', missing: true, reason: 'no_face' },
    badges: readonlyBadge(),
    stats: stats.slice(0, 4),
    status: row.status,
    tags: ['original_npc', 'readonly'],
  };
}

r.get('/original-npcs', (req, res) => withProject(req, res, (project, db) => {
  const rows = parseRows(db, project.id, ['original_npc']);
  const { q, sort, has_shop: hasShop } = req.query;
  let base = rows;
  if (q) {
    base = base.filter((x) => matchQ(q, [
      x.data.display_name, x.data.internal_name, x.data.name, x.biz_key,
      x.data.region && x.data.region.map_display_name,
      x.data.region && x.data.region.description,
    ]));
  }
  const pageCount = db.prepare("SELECT COUNT(*) c FROM asset WHERE project_id = ? AND category = 'original_dialog_page'").get(project.id).c;
  const facets = {
    groups: [{ key: 'all', label: '全部', count: base.length }],
    sources: { runtime: base.length, merged: 0, demo: 0 },
    missing_image: base.length,
    has_shop: base.filter((x) => npcHasShop(x.data)).length,
    dialog_pages: pageCount,
  };
  let list = base;
  if (hasShop === '1' || hasShop === 'true') list = list.filter((x) => npcHasShop(x.data));
  const cards = applySort(list.map(originalNpcCard), sort);
  const pg = paginate(req, cards);
  return {
    items: pg.items,
    total: pg.total,
    page: pg.page,
    limit: pg.limit,
    facets,
    meta: { read_only: true, source: 'resources/data/original/npcs.json' },
  };
}));

r.get('/original-npcs/:npcId', (req, res) => withProject(req, res, (project, db) => {
  const key = String(req.params.npcId || '');
  const rowRaw = db.prepare("SELECT id, category, biz_key, name, subtype, status, data FROM asset WHERE project_id = ? AND category = 'original_npc' AND (id = ? OR biz_key = ?)")
    .get(project.id, key, key);
  if (!rowRaw) return undefined;
  let data = {};
  try { data = JSON.parse(rowRaw.data || '{}'); } catch { /* noop */ }
  const row = { ...rowRaw, data };
  const card = originalNpcCard(row);

  // 对话页：从台账 original_dialog_page 投影；pages = entry_page BFS ∪ reachable_page_ids
  const pageRows = db.prepare("SELECT biz_key, data FROM asset WHERE project_id = ? AND category = 'original_dialog_page'")
    .all(project.id);
  const pageMap = new Map();
  for (const pr of pageRows) {
    let pd;
    try { pd = JSON.parse(pr.data || '{}'); } catch { continue; }
    pageMap.set(String(pr.biz_key), pd);
  }
  const queue = [];
  const seen = new Set();
  const seed = data.entry_page;
  if (seed !== undefined && seed !== null && Number(seed) !== 0) queue.push(seed);
  for (const pid of Array.isArray(data.reachable_page_ids) ? data.reachable_page_ids : []) {
    if (pid !== undefined && pid !== null) queue.push(pid);
  }
  const pages = [];
  while (queue.length) {
    const pid = queue.shift();
    const k = String(pid);
    if (seen.has(k)) continue;
    seen.add(k);
    const pd = pageMap.get(k);
    if (!pd) continue;
    const buttons = (Array.isArray(pd.buttons) ? pd.buttons : []).map((b) => {
      const dest = b && b.destination_page !== undefined ? b.destination_page : null;
      const destNum = dest === null ? null : Number(dest);
      return {
        ...(b && typeof b === 'object' ? b : {}),
        destination_page: dest,
        destination_exists: destNum === null ? false : destNum === 0 ? false : pageMap.has(String(dest)),
        terminal: destNum === 0,
      };
    });
    pages.push({
      original_page_id: pd.original_page_id !== undefined ? pd.original_page_id : Number(k),
      name: pd.name || '',
      say: pd.say || '',
      buttons,
      dialog_type: pd.dialog_type || '',
    });
    for (const b of buttons) {
      const dest = b && b.destination_page;
      if (dest !== undefined && dest !== null && Number(dest) !== 0 && !seen.has(String(dest))) queue.push(dest);
    }
  }

  // 商店：data.shop.pages + 道具关联（original_item 台账）
  const itemRows = db.prepare("SELECT id, biz_key FROM asset WHERE project_id = ? AND category = 'original_item'")
    .all(project.id);
  const itemMap = new Map(itemRows.map((x) => [String(x.biz_key), x.id]));
  const shopPages = data.shop && Array.isArray(data.shop.pages) ? data.shop.pages : [];
  const shops = shopPages.map((pg) => ({
    page_id: pg.page_id,
    items: (Array.isArray(pg.items) ? pg.items : []).map((it) => ({
      ...it,
      item_exists: it && it.original_item_id !== undefined ? itemMap.has(String(it.original_item_id)) : false,
      item_asset_id: it && it.original_item_id !== undefined ? (itemMap.get(String(it.original_item_id)) || null) : null,
    })),
  }));

  // 区域 → 地图关联（original_map 台账）
  let region = data.region && typeof data.region === 'object' ? { ...data.region } : null;
  if (region) {
    const mapRow = db.prepare("SELECT id FROM asset WHERE project_id = ? AND category = 'original_map' AND biz_key = ?")
      .get(project.id, String(region.map_id ?? ''));
    region = { ...region, map_exists: !!mapRow, map_asset_id: mapRow ? mapRow.id : null };
  }

  return {
    original_npc_id: data.original_npc_id !== undefined ? data.original_npc_id : row.biz_key,
    card,
    data,
    pages,
    shops,
    region,
  };
}));

// ─── R 层地图 ───
const originalMapsCache = new Map(); // abs -> { mtimeMs, size, json }
function loadOriginalMapsJson(projectPath) {
  const abs = path.join(projectPath, 'resources', 'data', 'original', 'maps.json');
  let stat;
  try { stat = fs.statSync(abs); } catch { return null; }
  const hit = originalMapsCache.get(abs);
  if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) return hit.json;
  try {
    const json = JSON.parse(fs.readFileSync(abs, 'utf8').replace(/^\uFEFF/, ''));
    originalMapsCache.set(abs, { mtimeMs: stat.mtimeMs, size: stat.size, json });
    return json;
  } catch { return null; }
}

function originalMapCard(row) {
  const data = row.data || {};
  const stats = [];
  if (data.file_name !== undefined && data.file_name !== null && data.file_name !== '') stats.push({ label: '文件', value: String(data.file_name) });
  if (data.background !== undefined && data.background !== null && data.background !== '') stats.push({ label: '背景', value: String(data.background) });
  if (data.music) stats.push({ label: '音乐', value: String(data.music) });
  if (stats.length < 2) stats.push({ label: '编号', value: String(data.original_map_id ?? row.biz_key) });
  return {
    uid: `omap:${row.biz_key}`,
    kind: 'original_map',
    title: data.display_name || row.name || row.biz_key,
    subtitle: `#${row.biz_key}${data.file_name ? ` · 文件 ${data.file_name}` : ''}`,
    group: 'original_map',
    group_label: '原版地图',
    source: 'runtime',
    source_category: 'original_map',
    asset_id: row.id,
    linked_asset_id: null,
    biz_key: row.biz_key,
    image: { url: '', missing: true, reason: 'no_image' },
    badges: readonlyBadge(),
    stats: stats.slice(0, 4),
    status: row.status,
    tags: ['original_map', 'readonly'],
  };
}

r.get('/original-maps', (req, res) => withProject(req, res, (project, db) => {
  const rows = parseRows(db, project.id, ['original_map']);
  const { q, sort } = req.query;
  let base = rows;
  if (q) {
    base = base.filter((x) => matchQ(q, [
      x.data.display_name, x.data.internal_name, x.data.file_name, x.data.name, x.biz_key, x.data.background,
    ]));
  }
  const linkCount = db.prepare("SELECT COUNT(*) c FROM asset WHERE project_id = ? AND category = 'original_map_link'").get(project.id).c;
  const safeCount = db.prepare("SELECT COUNT(*) c FROM asset WHERE project_id = ? AND category = 'original_safe_zone'").get(project.id).c;
  const mapsJson = loadOriginalMapsJson(project.path);
  const regionCount = mapsJson && mapsJson.regions && typeof mapsJson.regions === 'object' ? Object.keys(mapsJson.regions).length : 0;
  const facets = {
    groups: [{ key: 'all', label: '全部', count: base.length }],
    sources: { runtime: base.length, merged: 0, demo: 0 },
    missing_image: base.length,
    regions: regionCount,
    map_links: linkCount,
    safe_zones: safeCount,
  };
  const cards = applySort(base.map(originalMapCard), sort);
  const pg = paginate(req, cards);
  return {
    items: pg.items,
    total: pg.total,
    page: pg.page,
    limit: pg.limit,
    facets,
    meta: { read_only: true, source: 'resources/data/original/maps.json' },
  };
}));

r.get('/original-maps/:mapId', (req, res) => withProject(req, res, (project, db) => {
  const key = String(req.params.mapId || '');
  const rowRaw = db.prepare("SELECT id, category, biz_key, name, subtype, status, data FROM asset WHERE project_id = ? AND category = 'original_map' AND (id = ? OR biz_key = ?)")
    .get(project.id, key, key);
  if (!rowRaw) return undefined;
  let data = {};
  try { data = JSON.parse(rowRaw.data || '{}'); } catch { /* noop */ }
  const row = { ...rowRaw, data };
  const card = originalMapCard(row);
  const mapId = data.original_map_id !== undefined ? data.original_map_id : row.biz_key;
  const sameId = (a, b) => a !== undefined && a !== null && b !== undefined && b !== null && String(a) === String(b);

  // 区域：maps.json root.regions（2131 条，只读源；不单列台账分类）
  const mapsJson = loadOriginalMapsJson(project.path);
  const rawRegions = mapsJson && mapsJson.regions && typeof mapsJson.regions === 'object' ? mapsJson.regions : {};
  const regionValues = Object.values(rawRegions).filter((x) => x && typeof x === 'object');
  const regions = regionValues
    .filter((x) => sameId(x.map_id, mapId))
    .sort((a, b) => Number(a.original_region_id || 0) - Number(b.original_region_id || 0))
    .map((x) => ({
      original_region_id: x.original_region_id,
      map_id: x.map_id,
      name: x.name || '',
      description: x.description || '',
      region_type: x.region_type || '',
      size: x.size,
      coverage_cells: x.coverage_cells,
      point_count: x.point_count ?? 0,
    }));
  const regionById = new Map(regionValues.map((x) => [String(x.original_region_id), x]));

  // 地图集合（用于标注关联存在性）
  const mapRows = parseRows(db, project.id, ['original_map']);
  const mapByKey = new Map(mapRows.map((x) => [String(x.biz_key), x.data]));
  const mapExists = (id) => sameId(id, 0) ? false : mapByKey.has(String(id));
  const mapName = (id) => {
    const m = mapByKey.get(String(id));
    return m ? (m.display_name || m.name || String(id)) : '';
  };
  const regionInfo = (rid) => {
    if (rid === undefined || rid === null) return null;
    const reg = regionById.get(String(rid));
    return reg ? { original_region_id: reg.original_region_id, description: reg.description || '', map_id: reg.map_id } : null;
  };

  // 连接：台账 original_map_link（729 条）
  const linkRows = parseRows(db, project.id, ['original_map_link']);
  const shapeMove = (x) => {
    const d = x.data || {};
    return {
      original_movement_id: d.original_movement_id !== undefined ? d.original_movement_id : x.biz_key,
      name: d.name || '',
      source_map_id: d.source_map_id,
      destination_map_id: d.destination_map_id,
      source_region: d.source_region,
      destination_region: d.destination_region,
      source_region_info: regionInfo(d.source_region),
      destination_region_info: regionInfo(d.destination_region),
      icon: d.icon || '',
      need_item: d.need_item,
      required_class: d.required_class || '',
      source_exists: mapExists(d.source_map_id),
      destination_exists: mapExists(d.destination_map_id),
      source_map_name: mapName(d.source_map_id),
      destination_map_name: mapName(d.destination_map_id),
    };
  };
  const movements = linkRows.map(shapeMove);
  const exits = movements.filter((m) => sameId(m.source_map_id, mapId));
  const incoming = movements.filter((m) => sameId(m.destination_map_id, mapId));

  // 安全区：台账 original_safe_zone（13 条）
  const safeRows = parseRows(db, project.id, ['original_safe_zone']);
  const safeZones = safeRows
    .map((x) => x.data || {})
    .filter((d) => sameId(d.map_id, mapId) || sameId(d.bind_map_id, mapId))
    .map((d) => ({
      original_safezone_id: d.original_safezone_id,
      name: d.name || '',
      region: d.region,
      region_info: regionInfo(d.region),
      map_id: d.map_id,
      bind_region: d.bind_region,
      bind_region_info: regionInfo(d.bind_region),
      bind_map_id: d.bind_map_id,
      start_class: d.start_class || '',
      red_zone: !!d.red_zone,
      border: !!d.border,
      map_exists: mapExists(d.map_id),
      bind_map_exists: sameId(d.bind_map_id, 0) ? false : mapExists(d.bind_map_id),
    }));

  return {
    original_map_id: mapId,
    card,
    data,
    regions,
    exits,
    incoming,
    safe_zones: safeZones,
  };
}));

export default r;
