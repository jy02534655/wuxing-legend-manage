// paperdoll.js — P2 C-3：角色外观目录（catalog）与缺失检测（check）
// 契约：docs/并行开发分工-P2-角色外观与R层只读-2026-12-30.md §4.2
// 只读解析 assets/player/<class>/{spec.json,*_variants.json,layers/**}；
// 叠层偏移按 variants 的 layer_offsets 近似，未做实机逐帧核验；不提供「自动错位检测」。
import fs from 'node:fs';
import path from 'node:path';

export const PLAYER_CLASSES = ['warrior', 'mage', 'taoist'];
export const PLAYER_LAYERS = ['body', 'cloth', 'helmet', 'weapon'];
export const PLAYER_ACTIONS = ['idle', 'walk', 'run', 'attack', 'hurt', 'death', 'combat1', 'combat2', 'combat4'];
export const CHECK_NOTE = '按 variants 偏移近似，未做实机逐帧核验';

const dirCache = new Map(); // abs -> mtimeMs
const jsonCache = new Map(); // abs -> { mtimeMs, size, json }
const pngCache = new Map(); // abs -> { mtimeMs, size, w, h }

function readJsonCached(abs) {
  let stat;
  try { stat = fs.statSync(abs); } catch { return null; }
  const hit = jsonCache.get(abs);
  if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) return hit.json;
  let json = null;
  try { json = JSON.parse(fs.readFileSync(abs, 'utf8').replace(/^\uFEFF/, '')); } catch { json = null; }
  jsonCache.set(abs, { mtimeMs: stat.mtimeMs, size: stat.size, json });
  return json;
}

function readPngSize(abs) {
  let stat;
  try { stat = fs.statSync(abs); } catch { return null; }
  if (!stat.isFile()) return null;
  const hit = pngCache.get(abs);
  if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) return hit.w ? { w: hit.w, h: hit.h } : null;
  let w = 0, h = 0;
  try {
    const fd = fs.openSync(abs, 'r');
    try {
      const buf = Buffer.alloc(24);
      const n = fs.readSync(fd, buf, 0, 24, 0);
      if (n >= 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) {
        w = buf.readUInt32BE(16);
        h = buf.readUInt32BE(20);
      }
    } finally { fs.closeSync(fd); }
  } catch { w = 0; h = 0; }
  pngCache.set(abs, { mtimeMs: stat.mtimeMs, size: stat.size, w, h });
  return w ? { w, h } : null;
}

function existsFile(abs) {
  try { return fs.statSync(abs).isFile(); } catch { return false; }
}
function existsDir(abs) {
  try { return fs.statSync(abs).isDirectory(); } catch { return false; }
}

function normFacingKey(f) {
  return String(f || '').replace(/-/g, '_');
}

function rootPrefixOf(sex) {
  return sex === 'female' ? 'assets/player_female' : 'assets/player';
}

function defaultDirections() {
  return [
    { index: 0, file: 'd00', facing: 'down' },
    { index: 1, file: 'd01', facing: 'down_left' },
    { index: 2, file: 'd02', facing: 'left' },
    { index: 3, file: 'd03', facing: 'up_left' },
    { index: 4, file: 'd04', facing: 'up' },
    { index: 5, file: 'd05', facing: 'up_right' },
    { index: 6, file: 'd06', facing: 'right' },
    { index: 7, file: 'd07', facing: 'down_right' },
  ];
}

function specInfo(projectPath, cls, sex = 'male') {
  const rel = `${rootPrefixOf(sex)}/${cls}/spec.json`;
  const abs = path.join(projectPath, rel);
  const raw = readJsonCached(abs);
  if (!raw) {
    return { rel, missing: true, directions: defaultDirections().map((d) => ({ ...d, facing: d.facing.replace(/_/g, '-') })), animations: PLAYER_ACTIONS.map((name) => ({ name, frames: 0 })), scale: 1 };
  }
  const order = Array.isArray(raw.direction_order) && raw.direction_order.length ? raw.direction_order : defaultDirections();
  const directions = order
    .map((d, i) => ({ index: d.index !== undefined ? Number(d.index) : i, file: d.file || `d${String(d.index !== undefined ? d.index : i).padStart(2, '0')}`, facing: String(d.facing || (defaultDirections()[i] || {}).facing || '').replace(/_/g, '-') }))
    .sort((a, b) => a.index - b.index);
  const anims = Array.isArray(raw.animations) && raw.animations.length
    ? raw.animations.map((a) => ({ name: a.name, frames: Number(a.frames) || 0, cell: a.cell || null, pivot: a.pivot || null }))
    : PLAYER_ACTIONS.map((name) => ({ name, frames: 0 }));
  return {
    rel, missing: false, directions, animations: anims,
    scale: Number(raw.source_scale) || Number(raw.scale) || 1,
  };
}

function loadVariants(projectPath, cls, layer, sex = 'male') {
  const rel = `${rootPrefixOf(sex)}/${cls}/${layer}_variants.json`;
  const abs = path.join(projectPath, rel);
  const raw = readJsonCached(abs);
  return { rel, abs, exists: !!raw && typeof raw === 'object', data: raw || {} };
}

function dirCellOf(anim, layer, facingHyphen, specAnim) {
  const facing = normFacingKey(facingHyphen);
  if (!anim) return specAnim && specAnim.cell ? { cell: specAnim.cell, pivot: specAnim.pivot || null } : null;
  if (anim.dir_cells && anim.dir_cells[facing]) return anim.dir_cells[facing];
  const ldc = anim.layer_dir_cells;
  if (ldc) {
    if (ldc[layer] && ldc[layer][facing]) return ldc[layer][facing];
    if (ldc[facing] && (ldc[facing].cell || ldc[facing].pivot)) return ldc[facing];
  }
  if (specAnim && specAnim.cell) return { cell: specAnim.cell, pivot: specAnim.pivot || null };
  return null;
}

function offsetAt(anim, facingHyphen, frameIdx) {
  const facing = normFacingKey(facingHyphen);
  const lo = anim && anim.layer_offsets ? (anim.layer_offsets[facing] || anim.layer_offsets[facingHyphen]) : null;
  if (!Array.isArray(lo)) return null;
  const v = lo[frameIdx];
  if (!Array.isArray(v) || v.length < 2) return null;
  const x = Number(v[0]), y = Number(v[1]);
  return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null;
}

function shapeEntries(variants) {
  return Object.entries(variants || {})
    .filter(([, v]) => v && typeof v === 'object')
    .sort((a, b) => {
      const na = Number(a[0]), nb = Number(b[0]);
      if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
      return String(a[0]).localeCompare(String(b[0]));
    });
}

function stripsDirOf(shapeKey, shape) {
  if (shape && shape.strips) return String(shape.strips);
  return String(shapeKey) === '0' ? 'strips' : `strips_${shapeKey}`;
}

/**
 * 构建目录。opts: { class?, sex?, layer?, shape?, action? }
 * 返回冻结契约结构（classes / summary / spec_file）。
 */
export function buildCatalog(projectPath, opts = {}) {
  const wantedClasses = opts.class ? [String(opts.class)] : PLAYER_CLASSES.slice();
  const sex = opts.sex === 'female' ? 'female' : 'male';
  const layerFilter = opts.layer ? String(opts.layer) : null;
  const shapeFilter = opts.shape !== undefined && opts.shape !== '' && opts.shape !== null ? String(opts.shape) : null;
  const actionFilter = opts.action ? String(opts.action) : null;

  const classes = [];
  const summary = { total_frames: 0, missing_frames: 0, missing_actions: 0, missing_dirs: 0, offset_source: '*_variants.json' };

  for (const cls of wantedClasses) {
    if (!PLAYER_CLASSES.includes(cls)) continue;
    const rootPrefix = rootPrefixOf(sex);
    const spec = specInfo(projectPath, cls, sex);
    const layersOut = [];
    for (const layer of PLAYER_LAYERS) {
      if (layerFilter && layer !== layerFilter) continue;
      const variants = loadVariants(projectPath, cls, layer, sex);
      const shapesOut = [];
      for (const [shapeKey, shape] of shapeEntries(variants.data)) {
        if (shapeFilter !== null && String(shapeKey) !== shapeFilter) continue;
        const strips = stripsDirOf(shapeKey, shape);
        const baseDirRel = `${rootPrefix}/${cls}/layers/${layer}/${strips}`;
        const baseDirAbs = path.join(projectPath, baseDirRel);
        const anims = (shape && shape.animations && typeof shape.animations === 'object') ? shape.animations : {};
        const actionsOut = [];
        for (const specAnim of spec.animations) {
          const action = specAnim.name;
          if (actionFilter && action !== actionFilter) continue;
          const anim = anims[action] || null;
          const framesCount = anim && Number(anim.frames) > 0 ? Number(anim.frames) : (specAnim.frames || 0);
          const actionDirRel = `${baseDirRel}/${action}`;
          const actionDirAbs = path.join(projectPath, actionDirRel);
          const actionDirExists = existsDir(actionDirAbs);
          const dirsOut = [];
          let actionMissing = !anim || !actionDirExists;
          for (const d of spec.directions) {
            const fileName = `${action}_${d.file}.png`;
            const relPath = `${actionDirRel}/${fileName}`;
            const absPath = path.join(projectPath, relPath);
            const fileExists = actionDirExists && existsFile(absPath);
            const dims = fileExists ? readPngSize(absPath) : null;
            const frames = [];
            for (let fi = 0; fi < framesCount; fi++) {
              const off = offsetAt(anim, d.facing, fi);
              const fr = { path: relPath, missing: !fileExists, offset: off || [0, 0] };
              if (dims) { fr.w = dims.w; fr.h = dims.h; }
              frames.push(fr);
              summary.total_frames += 1;
              if (!fileExists) summary.missing_frames += 1;
            }
            if (!fileExists) summary.missing_dirs += 1;
            const cellInfo = dirCellOf(anim, layer, d.facing, specAnim);
            const dirObj = { index: d.index, file: d.file, facing: d.facing, frames };
            if (cellInfo && cellInfo.cell) dirObj.cell = cellInfo.cell;
            if (cellInfo && cellInfo.pivot) dirObj.pivot = cellInfo.pivot;
            dirsOut.push(dirObj);
          }
          if (actionMissing) summary.missing_actions += 1;
          actionsOut.push({ action, dirs: dirsOut });
        }
        shapesOut.push({ shape: shapeKey, strips, actions: actionsOut });
      }
      layersOut.push({ layer, shapes: shapesOut });
    }
    classes.push({ class: cls, sex, layers: layersOut });
  }

  const specFile = wantedClasses.length ? `${rootPrefixOf(sex)}/${wantedClasses[0]}/spec.json` : `${rootPrefixOf(sex)}/warrior/spec.json`;
  return { classes, summary, spec_file: specFile };
}

function frameCountMismatch() {
  return false;
}

/**
 * 缺失检测（五类 issue）。opts: { class?, sex?, layer?, shape? }
 * 注意：只做缺失/尺寸检测，不做错位检测；approximate=true。
 */
export function checkCatalog(projectPath, opts = {}) {
  const wantedClasses = opts.class ? [String(opts.class)] : PLAYER_CLASSES.slice();
  const sex = opts.sex === 'female' ? 'female' : 'male';
  const layerFilter = opts.layer ? String(opts.layer) : null;
  const shapeFilter = opts.shape !== undefined && opts.shape !== '' && opts.shape !== null ? String(opts.shape) : null;

  const issues = [];
  const checked = { classes: 0, layers: 0, shapes: 0, actions: 0, dirs: 0, frames: 0 };
  const add = (code, o) => issues.push({
    code,
    class: o.cls, sex, layer: o.layer || null, shape: o.shape !== undefined ? o.shape : null,
    action: o.action || null, dir: o.dir || null, frame: o.frame !== undefined ? o.frame : null,
    path: o.path || '', message: o.message || '',
  });

  for (const cls of wantedClasses) {
    if (!PLAYER_CLASSES.includes(cls)) continue;
    checked.classes += 1;
    const rootPrefix = rootPrefixOf(sex);
    const spec = specInfo(projectPath, cls, sex);
    if (spec.missing) add('missing_layer', { cls, layer: null, path: spec.rel, message: `缺少 spec.json：${spec.rel}` });
    for (const layer of PLAYER_LAYERS) {
      if (layerFilter && layer !== layerFilter) continue;
      checked.layers += 1;
      const layerRel = `${rootPrefix}/${cls}/layers/${layer}`;
      const layerAbs = path.join(projectPath, layerRel);
      const variants = loadVariants(projectPath, cls, layer, sex);
      if (!existsDir(layerAbs) || !variants.exists) {
        add('missing_layer', {
          cls, layer, path: !existsDir(layerAbs) ? layerRel : variants.rel,
          message: !existsDir(layerAbs) ? `缺少图层目录：${layerRel}` : `缺少 variants 文件：${variants.rel}`,
        });
        continue;
      }
      for (const [shapeKey, shape] of shapeEntries(variants.data)) {
        if (shapeFilter !== null && String(shapeKey) !== shapeFilter) continue;
        checked.shapes += 1;
        const strips = stripsDirOf(shapeKey, shape);
        const baseRel = `${layerRel}/${strips}`;
        const anims = (shape && shape.animations && typeof shape.animations === 'object') ? shape.animations : {};
        for (const specAnim of spec.animations) {
          const action = specAnim.name;
          checked.actions += 1;
          const anim = anims[action] || null;
          const actionRel = `${baseRel}/${action}`;
          const actionAbs = path.join(projectPath, actionRel);
          if (!anim) {
            add('missing_action', { cls, layer, shape: shapeKey, action, path: actionRel, message: `variants 缺少动作：${action}` });
            continue;
          }
          if (!existsDir(actionAbs)) {
            add('missing_action', { cls, layer, shape: shapeKey, action, path: actionRel, message: `缺少动作目录：${actionRel}` });
            continue;
          }
          const framesCount = Number(anim.frames) > 0 ? Number(anim.frames) : (specAnim.frames || 0);
          for (const d of spec.directions) {
            checked.dirs += 1;
            const fileName = `${action}_${d.file}.png`;
            const relPath = `${actionRel}/${fileName}`;
            const absPath = path.join(projectPath, relPath);
            checked.frames += framesCount;
            if (!existsFile(absPath)) {
              add('missing_dir', {
                cls, layer, shape: shapeKey, action, dir: d.facing, path: relPath,
                message: `缺少方向图：${action}_${d.file}.png（${d.facing}）`,
              });
              continue;
            }
            // 方向偏移数组覆盖检测（缺失的抵消层偏移按 [0,0] 近似）
            const facingKey = normFacingKey(d.facing);
            const offs = anim.layer_offsets && (anim.layer_offsets[facingKey] || anim.layer_offsets[d.facing]);
            for (let fi = 0; fi < framesCount; fi++) {
              if (!Array.isArray(offs) || !Array.isArray(offs[fi]) || offs[fi].length < 2) {
                add('missing_frame', {
                  cls, layer, shape: shapeKey, action, dir: d.facing, frame: fi, path: relPath,
                  message: `layer_offsets 缺少帧偏移：${d.facing}[${fi}]`,
                });
              }
            }
            // 尺寸检测：PNG 应等于 frames × cell.w × source_scale / cell.h × source_scale
            const dims = readPngSize(absPath);
            const cellInfo = dirCellOf(anim, layer, d.facing, specAnim);
            const cell = cellInfo && cellInfo.cell;
            if (dims && cell && Number(cell.w) > 0 && Number(cell.h) > 0 && framesCount > 0) {
              const scale = Number(spec.scale) > 0 ? Number(spec.scale) : 1;
              const expW = Number(cell.w) * scale * framesCount;
              const expH = Number(cell.h) * scale;
              if (dims.w !== expW || dims.h !== expH) {
                add('size_mismatch', {
                  cls, layer, shape: shapeKey, action, dir: d.facing, path: relPath,
                  message: `尺寸不符：实际 ${dims.w}×${dims.h}，期望 ${expW}×${expH}（cell ${cell.w}×${cell.h} × scale ${scale} × ${framesCount} 帧）`,
                });
              }
            }
          }
        }
      }
    }
  }

  const counts = { missing_layer: 0, missing_action: 0, missing_dir: 0, missing_frame: 0, size_mismatch: 0 };
  for (const it of issues) if (counts[it.code] !== undefined) counts[it.code] += 1;
  return {
    checked,
    issues,
    summary: { total: issues.length, ...counts },
    approximate: true,
    note: CHECK_NOTE,
  };
}
