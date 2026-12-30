// thumbData.js — P2 C-4：地图真缩略图瓦片数据（只读）
// 读 assets/maps/<pack>/{spec.json,cells.json.gz,frames.json.gz}，用 Node 内置 zlib 解压，无第三方依赖。
// 契约：docs/并行开发分工-P2-角色外观与R层只读-2026-12-30.md §4.1
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { resolvePreview } from './preview.js';

const MAX_CELLS = 4096;
const packCache = new Map(); // packAbs -> { sig, data }

function statSig(files) {
  return files.map((f) => {
    try { const s = fs.statSync(f); return `${f}|${s.mtimeMs}|${s.size}`; } catch { return `${f}|missing`; }
  }).join(';');
}

function mediaUrl(projectId, rel, token) {
  if (!rel) return '';
  let u = `/api/media/file?path=${encodeURIComponent(rel)}&project=${encodeURIComponent(projectId)}`;
  if (token) u += `&token=${encodeURIComponent(token)}`;
  return u;
}

function loadPack(packAbs) {
  const specAbs = path.join(packAbs, 'spec.json');
  const cellsAbs = path.join(packAbs, 'cells.json.gz');
  const framesAbs = path.join(packAbs, 'frames.json.gz');
  const sig = statSig([specAbs, cellsAbs, framesAbs]);
  const hit = packCache.get(packAbs);
  if (hit && hit.sig === sig) return { sig, data: hit.data };

  if (!fs.existsSync(specAbs)) return { sig, data: { error: 'no_spec' } };
  if (!fs.existsSync(cellsAbs)) return { sig, data: { error: 'no_cells' } };
  if (!fs.existsSync(framesAbs)) return { sig, data: { error: 'no_frames' } };

  let spec, cellsJson, framesJson, hash;
  try {
    const specBuf = fs.readFileSync(specAbs);
    const cellsBuf = fs.readFileSync(cellsAbs);
    const framesBuf = fs.readFileSync(framesAbs);
    spec = JSON.parse(specBuf.toString('utf8').replace(/^\uFEFF/, ''));
    cellsJson = JSON.parse(zlib.gunzipSync(cellsBuf).toString('utf8'));
    framesJson = JSON.parse(zlib.gunzipSync(framesBuf).toString('utf8'));
    hash = crypto.createHash('sha256').update(specBuf).update(cellsBuf).update(framesBuf).digest('hex');
  } catch (e) {
    return { sig, data: { error: 'no_spec', detail: String(e && e.message || e) } };
  }
  const data = { spec, cellsJson, framesJson, hash };
  packCache.set(packAbs, { sig, data });
  return { sig, data };
}

/**
 * @returns {null|object} null = 地图资产不存在
 */
export function getMapThumbData(project, db, mapKey, opts = {}) {
  const key = String(mapKey || '');
  const row = db.prepare("SELECT id, category, biz_key, name, data FROM asset WHERE project_id = ? AND category = 'map' AND (id = ? OR biz_key = ?)")
    .get(project.id, key, key);
  if (!row) return null;
  let data = {};
  try { data = JSON.parse(row.data || '{}'); } catch { /* noop */ }
  const token = opts.token || process.env.ASSETBOARD_TOKEN || '';

  // 回退图：既有预览口径（地图图集首图）
  const pv = resolvePreview(project.path, 'map', data);
  const fallbackUrl = pv && !pv.missing && pv.path ? mediaUrl(project.id, pv.path, token) : '';
  const base = { asset_id: row.id, biz_key: row.biz_key };

  const pack = String(data.map_pack_id || '').trim();
  if (!pack) return { ...base, missing: true, reason: 'no_spec', fallback_url: fallbackUrl };
  const packAbs = path.join(project.path, 'assets', 'maps', pack);
  if (!fs.existsSync(packAbs)) return { ...base, missing: true, reason: 'no_spec', fallback_url: fallbackUrl };
  const loaded = loadPack(packAbs);
  const packData = loaded.data;
  if (packData.error) return { ...base, missing: true, reason: packData.error, fallback_url: fallbackUrl };

  const spec = packData.spec || {};
  const framesJson = packData.framesJson || {};
  const rawCells = Array.isArray(packData.cellsJson && packData.cellsJson.cells) ? packData.cellsJson.cells : [];
  const cells = [];
  for (const c of rawCells) {
    if (!c || !Array.isArray(c.m) || c.m.length < 2) continue;
    const libKey = String(c.m[0]);
    const frameId = String(c.m[1]);
    const lib = framesJson[libKey] || framesJson[String(Number(libKey))];
    if (!lib) continue;
    const fr = lib.frames && lib.frames[frameId];
    if (!fr) continue;
    const pages = Array.isArray(lib.pages) ? lib.pages : [];
    const pageRel = pages[fr.page] || lib.atlas || '';
    if (!pageRel) continue;
    const rel = `assets/maps/${pack}/${String(pageRel).replace(/^\/+/, '')}`;
    const atlasUrl = mediaUrl(project.id, rel, token);
    cells.push({
      x: Number(c.x) || 0,
      y: Number(c.y) || 0,
      atlas: atlasUrl,
      page: Number(fr.page) || 0,
      sx: Number(fr.x) || 0,
      sy: Number(fr.y) || 0,
      sw: Number(fr.w) || 0,
      sh: Number(fr.h) || 0,
      library: libKey,
      atlas_path: rel,
    });
  }

  let outCells = cells;
  let downsampled = false;
  if (cells.length > MAX_CELLS) {
    const step = Math.max(1, Math.ceil(cells.length / MAX_CELLS));
    outCells = cells.filter((_, i) => i % step === 0);
    downsampled = true;
  }
  const atlasUrls = [];
  const seen = new Set();
  for (const c of outCells) {
    if (!seen.has(c.atlas)) { seen.add(c.atlas); atlasUrls.push(c.atlas); }
  }
  const width = Number(spec.width) || 0;
  const height = Number(spec.height) || 0;
  return {
    ...base,
    source_hash: packData.hash,
    width,
    height,
    tile_w: Number(spec.tile_w) || 0,
    tile_h: Number(spec.tile_h) || 0,
    grid_w: width,
    grid_h: height,
    cells: outCells,
    atlas_urls: atlasUrls,
    fallback_url: fallbackUrl,
    too_large: false,
    downsampled,
    total_cells: cells.length,
    missing: false,
  };
}

export default { getMapThumbData };
