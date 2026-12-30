// playerBoardModel.js — 角色八面图 / 纸娃娃预览的纯模型层（会话 BV，AB-PLAN-90 / AB-REQ-94 / A196）
// 职责：
//   1. 职业 / 性别 / 四层 / 9 动作 / 8 方向选择状态规范化；
//   2. 复用 lib/paperdoll.js：逐层偏移合成（composeOffsets）、目录索引、缺帧检测口径；
//   3. 按 spec.json.direction_order（或目录内 dirs）解析 d00..d07 方向映射；
//   4. 9 动作 × 8 方向矩阵、缺帧/缺层统计与「一眼扫视」异常清单。
// 纯函数、无 Vue / DOM 依赖；叠层偏移来自 *_variants.json 的 layer_offsets，仅作近似预览。
import {
  ACTION_ORDER,
  LAYER_ORDER,
  DIR_ORDER,
  APPROX_NOTE,
  APPROXIMATE,
  normalizeFacing,
  facingIndex,
  buildFramePath,
  buildCatalogIndex,
  composeOffsets,
  checkIssues,
} from './paperdoll.js';

export { ACTION_ORDER, LAYER_ORDER, DIR_ORDER, APPROX_NOTE, APPROXIMATE };

export const CLASS_ORDER = ['warrior', 'mage', 'taoist'];
export const SEX_ORDER = ['male', 'female'];

export const CLASS_LABELS = { warrior: '战士', mage: '法师', taoist: '道士' };
export const SEX_LABELS = { male: '男', female: '女' };
export const LAYER_LABELS = { body: '身体', cloth: '衣服', helmet: '头盔', weapon: '武器' };
export const ACTION_LABELS = {
  idle: '待机',
  walk: '行走',
  run: '奔跑',
  attack: '攻击',
  hurt: '受击',
  death: '死亡',
  combat1: '战斗1',
  combat2: '战斗2',
  combat4: '战斗4',
};
export const DIR_LABELS = {
  down: '下',
  'down-left': '左下',
  left: '左',
  'up-left': '左上',
  up: '上',
  'up-right': '右上',
  right: '右',
  'down-right': '右下',
};

export const ISSUE_CODE_ORDER = ['missing_layer', 'missing_action', 'missing_dir', 'missing_frame', 'size_mismatch'];
export const ISSUE_CODE_LABELS = {
  missing_layer: '缺层',
  missing_action: '缺动作',
  missing_dir: '缺方向',
  missing_frame: '缺帧',
  size_mismatch: '尺寸不一致',
};
export const REASON_LABELS = {
  missing_layer: '缺少图层',
  missing_shape: '缺少 shape',
  missing_action: '缺少动作',
  missing_dir: '缺少方向图',
  missing_frame: '缺帧/缺偏移',
};

const LAYER_SET = new Set(LAYER_ORDER);
const ACTION_SET = new Set(ACTION_ORDER);

export function dirFileToken(index) {
  const n = Number(index);
  const safe = Number.isInteger(n) && n >= 0 ? n : 0;
  return `d${String(safe).padStart(2, '0')}`;
}

function normalizeFileToken(file, index) {
  const raw = String(file || '').trim().toLowerCase();
  const m = /^d(\d+)$/.exec(raw);
  if (m) return `d${String(Number(m[1])).padStart(2, '0')}`;
  return dirFileToken(index);
}

function directionEntry(raw, pos) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'string' || typeof raw === 'number') {
    const facing = normalizeFacing(raw);
    if (!facing) return null;
    const idx = DIR_ORDER.indexOf(facing);
    return { index: idx >= 0 ? idx : pos, file: dirFileToken(idx >= 0 ? idx : pos), facing };
  }
  if (typeof raw !== 'object') return null;
  let index = Number.isInteger(Number(raw.index)) && raw.index !== null && raw.index !== '' ? Number(raw.index) : pos;
  let facing = normalizeFacing(raw.facing ?? raw.dir ?? raw.name ?? raw.file ?? raw.index);
  if (!facing && Number.isInteger(index) && DIR_ORDER[index]) facing = DIR_ORDER[index];
  if (!facing) return null;
  if (!Number.isInteger(index) || index < 0) index = Math.max(0, DIR_ORDER.indexOf(facing));
  return { index, file: normalizeFileToken(raw.file, index), facing };
}

// 解析 spec.json.direction_order（或直接传入方向数组）为 d00..d07 映射。
// 输入支持：{ direction_order: [...] } / [...] ；元素可为 'down'、'down_left'、'd02'
// 或 { index, file, facing }。缺省回落 8 方向标准顺序（与 paperdoll.DIR_ORDER 一致）。
export function resolveDirectionOrder(input) {
  let rawList = null;
  if (Array.isArray(input)) rawList = input;
  else if (input && typeof input === 'object' && Array.isArray(input.direction_order)) rawList = input.direction_order;
  else if (input && typeof input === 'object' && Array.isArray(input.directionOrder)) rawList = input.directionOrder;

  if (!rawList || rawList.length === 0) {
    return DIR_ORDER.map((facing, i) => ({
      index: i,
      file: dirFileToken(i),
      facing,
      label: DIR_LABELS[facing] || facing,
    }));
  }

  const seenIndex = new Map();
  const seenFacing = new Set();
  rawList.forEach((raw, pos) => {
    const e = directionEntry(raw, pos);
    if (!e || seenIndex.has(e.index) || seenFacing.has(e.facing)) return;
    seenIndex.set(e.index, {
      index: e.index,
      file: e.file,
      facing: e.facing,
      label: DIR_LABELS[e.facing] || e.facing,
    });
    seenFacing.add(e.facing);
  });
  const list = [...seenIndex.values()].sort((a, b) => a.index - b.index);
  return list.length ? list : resolveDirectionOrder(null);
}

// 从目录中提取 spec.json 方向顺序信息：优先目录附带 direction_order，其次目录 dirs。
export function directionOrderFromCatalog(catalogOrIndex) {
  if (!catalogOrIndex || typeof catalogOrIndex !== 'object') return resolveDirectionOrder(null);
  const src = catalogOrIndex.raw && typeof catalogOrIndex.raw === 'object' ? catalogOrIndex.raw : catalogOrIndex;
  if (Array.isArray(src.direction_order)) return resolveDirectionOrder(src.direction_order);
  if (Array.isArray(src.directionOrder)) return resolveDirectionOrder(src.directionOrder);
  const classes = Array.isArray(catalogOrIndex.classes) ? catalogOrIndex.classes : [];
  for (const rc of classes) {
    for (const rl of (rc && Array.isArray(rc.layers) ? rc.layers : [])) {
      for (const rs of (rl && Array.isArray(rl.shapes) ? rl.shapes : [])) {
        for (const ra of (rs && Array.isArray(rs.actions) ? rs.actions : [])) {
          if (ra && Array.isArray(ra.dirs) && ra.dirs.length) {
            return resolveDirectionOrder(ra.dirs.map((d) => ({ index: d.index, file: d.file, facing: d.facing })));
          }
        }
      }
    }
  }
  return resolveDirectionOrder(null);
}

// 构建带方向顺序的目录索引（可重复传入同一 board 不重复包装）。
export function buildBoardIndex(catalog) {
  if (catalog && typeof catalog === 'object' && catalog.__boardIndex && catalog.index && typeof catalog.index.getDir === 'function') {
    return catalog;
  }
  const index = buildCatalogIndex(catalog);
  const directionOrder = directionOrderFromCatalog(index);
  return {
    __boardIndex: true,
    raw: catalog || null,
    index,
    classes: index.classes,
    summary: index.summary,
    specFile: index.specFile,
    directionOrder,
    getDir(opts) { return index.getDir(opts); },
    getFrame(opts) { return index.getFrame(opts); },
  };
}

function toBoard(catalogOrBoard) {
  if (catalogOrBoard && typeof catalogOrBoard === 'object' && catalogOrBoard.__boardIndex) return catalogOrBoard;
  return buildBoardIndex(catalogOrBoard);
}

function normClass(value) {
  const s = String(value || '').trim().toLowerCase();
  return /^[a-z0-9_-]+$/.test(s) ? s : 'warrior';
}

function normSex(value) {
  return String(value || 'male').toLowerCase() === 'female' ? 'female' : 'male';
}

function normLayers(input) {
  if (Array.isArray(input)) {
    const set = new Set(input.map((l) => String(l || '').toLowerCase()));
    return Object.fromEntries(LAYER_ORDER.map((l) => [l, set.has(l)]));
  }
  if (typeof input === 'string') {
    const set = new Set(input.split(',').map((l) => l.trim().toLowerCase()).filter(Boolean));
    return Object.fromEntries(LAYER_ORDER.map((l) => [l, set.has(l)]));
  }
  if (input && typeof input === 'object') {
    return Object.fromEntries(LAYER_ORDER.map((l) => [l, input[l] !== false]));
  }
  return Object.fromEntries(LAYER_ORDER.map((l) => [l, true]));
}

function normShapes(input) {
  const src = input && typeof input === 'object' ? input : {};
  const out = {};
  for (const layer of LAYER_ORDER) {
    const v = src[layer];
    out[layer] = v === undefined || v === null || v === '' ? '0' : String(v);
  }
  return out;
}

// 选择状态规范化：职业 / 性别 / 动作 / 方向 / 帧 / 播放 / 可见层 / 各层 shape。
export function normalizeState(state = {}, board = null) {
  const src = state && typeof state === 'object' ? state : {};
  const b = board ? toBoard(board) : null;
  const order = b ? b.directionOrder : resolveDirectionOrder(null);
  const cls = normClass(src.class);
  const sex = normSex(src.sex);
  const actionRaw = String(src.action || '').toLowerCase();
  const action = ACTION_SET.has(actionRaw) ? actionRaw : 'idle';
  let dir = normalizeFacing(src.dir);
  if (!dir || !order.some((d) => d.facing === dir)) {
    dir = (order[0] && order[0].facing) || 'down';
  }
  let frame = Number(src.frame);
  if (!Number.isInteger(frame) || frame < 0) frame = 0;
  const playing = src.playing === true;
  const layers = normLayers(src.layers);
  const shapes = normShapes(src.shapes);
  const clsMeta = b ? b.classes.find((c) => c.class === cls && c.sex === sex) : null;
  if (clsMeta) {
    for (const layer of LAYER_ORDER) {
      const rl = clsMeta.layers.find((l) => l.layer === layer);
      const keys = rl ? rl.shapes.map((s) => String(s.shape)) : [];
      if (keys.length && !keys.includes(shapes[layer])) shapes[layer] = keys[0];
    }
  }
  return { class: cls, sex, action, dir, frame, playing, layers, shapes };
}

export function activeLayerNames(layers) {
  const map = normLayers(layers);
  return LAYER_ORDER.filter((l) => map[l]);
}

export function listShapes(boardOrCatalog, { class: cls = 'warrior', sex = 'male', layer = 'body' } = {}) {
  const b = toBoard(boardOrCatalog);
  const c = normClass(cls);
  const s = normSex(sex);
  const l = String(layer || '').toLowerCase();
  const rc = b.classes.find((x) => x.class === c && x.sex === s);
  if (!rc) return [];
  const rl = rc.layers.find((x) => x.layer === l);
  if (!rl) return [];
  return rl.shapes.map((sh) => String(sh.shape));
}

export function shapeChoices(boardOrCatalog, state = {}) {
  const b = toBoard(boardOrCatalog);
  const cls = normClass(state.class);
  const sex = normSex(state.sex);
  return Object.fromEntries(LAYER_ORDER.map((layer) => [layer, listShapes(b, { class: cls, sex, layer })]));
}

export function defaultShapes(boardOrCatalog, { class: cls = 'warrior', sex = 'male' } = {}) {
  const b = toBoard(boardOrCatalog);
  const out = {};
  for (const layer of LAYER_ORDER) {
    const keys = listShapes(b, { class: cls, sex, layer });
    out[layer] = keys.length ? keys[0] : '0';
  }
  return out;
}

function findClass(board, cls, sex) {
  return board.classes.find((x) => x.class === cls && x.sex === sex) || null;
}

function findLayer(board, cls, sex, layer) {
  const rc = findClass(board, cls, sex);
  if (!rc) return null;
  return rc.layers.find((l) => l.layer === layer) || null;
}

function findShape(board, cls, sex, layer, shape) {
  const rl = findLayer(board, cls, sex, layer);
  if (!rl) return null;
  return rl.shapes.find((s) => String(s.shape) === String(shape)) || null;
}

function normalizeOffset(v) {
  if (Array.isArray(v) && v.length >= 2) {
    const x = Number(v[0]);
    const y = Number(v[1]);
    return [Number.isFinite(x) ? x : 0, Number.isFinite(y) ? y : 0];
  }
  return [0, 0];
}

// 单层叠层信息 + 当前帧参数（按 LAYER_ORDER：body → cloth → helmet → weapon）。
export function buildLayerStack(boardOrCatalog, state = {}, overrides = {}) {
  const b = toBoard(boardOrCatalog);
  const merged = { ...(state || {}), ...(overrides || {}) };
  const st = normalizeState(merged, b);
  const order = b.directionOrder;
  const dirEntryOrder = order.find((d) => d.facing === st.dir) || order[0];

  return LAYER_ORDER.map((layer, layerIndex) => {
    const shape = st.shapes[layer];
    const enabled = st.layers[layer] !== false;
    const rl = findLayer(b, st.class, st.sex, layer);
    const rs = findShape(b, st.class, st.sex, layer, shape);
    const ra = rs ? rs.actions.find((a) => a.action === st.action) : null;
    const dirEntry = rs && ra ? (ra.dirs.find((d) => d.facing === st.dir) || null) : null;
    const frames = dirEntry && Array.isArray(dirEntry.frames) ? dirEntry.frames : [];
    const framesCount = frames.length;
    const siblingMax = ra && Array.isArray(ra.dirs)
      ? ra.dirs.reduce((mx, d) => Math.max(mx, Array.isArray(d && d.frames) ? d.frames.length : 0), 0)
      : 0;
    const expectedFrames = Math.max(Number(ra && ra.frames) || 0, siblingMax);
    const shortFrameCount = expectedFrames > framesCount ? expectedFrames - framesCount : 0;
    const frameIndex = framesCount > 0 ? Math.min(st.frame, framesCount - 1) : 0;
    const frameEntry = frames[frameIndex] || null;

    let reason = '';
    if (!rl || !rl.shapes.length) reason = 'missing_layer';
    else if (!rs) reason = 'missing_shape';
    else if (!ra) reason = 'missing_action';
    else if (!dirEntry) reason = 'missing_dir';
    else if (!framesCount) reason = 'missing_frame';
    else if (!frameEntry || frameEntry.missing === true) reason = 'missing_frame';

    const missing = reason !== '';
    const offset = normalizeOffset(frameEntry && frameEntry.offset);
    const path = (frameEntry && frameEntry.path)
      || (b.index && dirEntry && dirEntry.path ? '' : buildFramePath({
        class: st.class,
        sex: st.sex,
        layer,
        shape,
        action: st.action,
        dir: st.dir,
        frame: frameIndex,
      }));
    const url = !missing && frameEntry ? (frameEntry.url || '') : '';

    return {
      layer,
      label: LAYER_LABELS[layer] || layer,
      layerIndex,
      shape,
      enabled,
      present: !!rl && rl.shapes.length > 0,
      actionPresent: !!ra,
      dirPresent: !!dirEntry,
      reason,
      reasonLabel: reason ? (REASON_LABELS[reason] || reason) : '',
      missing,
      frameIndex,
      framesCount,
      expectedFrames,
      shortFrameCount,
      frameEntry,
      frames,
      dirEntry,
      file: dirEntryOrder ? dirEntryOrder.file : dirFileToken(facingIndex(st.dir)),
      dirFile: dirEntry && dirEntry.file ? dirEntry.file : (dirEntryOrder ? dirEntryOrder.file : ''),
      offset,
      path,
      url,
      w: frameEntry && frameEntry.w !== undefined ? Number(frameEntry.w) : 0,
      h: frameEntry && frameEntry.h !== undefined ? Number(frameEntry.h) : 0,
      offsetSource: '*_variants.json:layer_offsets',
    };
  });
}

// 基于 paperdoll.composeOffsets 的叠层偏移合成参数（逐层 + 合计），供 Canvas 叠层使用。
export function buildComposeParams(boardOrCatalog, state = {}, overrides = {}) {
  const b = toBoard(boardOrCatalog);
  const st = normalizeState({ ...(state || {}), ...(overrides || {}) }, b);
  const stack = buildLayerStack(b, st);
  const framesCount = stack.reduce((mx, s) => Math.max(mx, s.framesCount), 0);
  const frame = framesCount > 0 ? Math.min(st.frame, framesCount - 1) : 0;

  const offsetsByLayer = {};
  for (const s of stack) {
    offsetsByLayer[s.layer] = s.dirEntry
      ? composeOffsets(s.dirEntry, framesCount)
      : Array.from({ length: framesCount }, () => [0, 0]);
  }
  const activeEntries = stack.filter((s) => s.enabled && s.dirEntry).map((s) => s.dirEntry);
  const totalOffsets = activeEntries.length
    ? composeOffsets(activeEntries, framesCount)
    : Array.from({ length: framesCount }, () => [0, 0]);

  const layerParams = stack.map((s) => {
    const list = offsetsByLayer[s.layer] || [];
    return {
      layer: s.layer,
      label: s.label,
      shape: s.shape,
      enabled: s.enabled,
      missing: s.missing,
      reason: s.reason,
      frameCount: s.framesCount,
      offset: normalizeOffset(list[frame] || s.offset),
      offsets: list,
      url: s.url,
      path: s.path,
      w: s.w,
      h: s.h,
      frameEntry: s.frameEntry,
    };
  });

  return {
    approximate: APPROXIMATE,
    note: APPROX_NOTE,
    offsetSource: '*_variants.json',
    frame,
    frameCount: framesCount,
    activeLayers: stack.filter((s) => s.enabled).map((s) => s.layer),
    offsetsByLayer,
    totalOffset: normalizeOffset(totalOffsets[frame]),
    totalOffsets,
    layers: layerParams,
    stack,
  };
}

function matrixCell(b, st, action, dirInfo, frame) {
  const stack = buildLayerStack(b, st, { action, dir: dirInfo.facing, frame });
  const frameClamped = stack.reduce((mx, s) => Math.max(mx, s.framesCount), 0) > 0
    ? Math.min(frame, stack.reduce((mx, s) => Math.max(mx, s.framesCount), 0) - 1)
    : 0;
  const missingLayers = [];
  const reasons = [];
  let missingFrames = 0;
  for (const s of stack) {
    if (s.reason) {
      missingLayers.push(s.layer);
      if (!reasons.includes(s.reason)) reasons.push(s.reason);
    }
    if (s.reason && (s.reason === 'missing_frame' || s.reason === 'missing_dir')) {
      missingFrames += Math.max(1, s.framesCount || 1);
    } else if (!s.reason && s.frames.length) {
      missingFrames += s.frames.filter((f) => f && f.missing === true).length + (s.shortFrameCount || 0);
    } else if (s.shortFrameCount) {
      missingFrames += s.shortFrameCount;
    }
  }
  const comp = stack.map((s) => {
    const list = s.dirEntry ? composeOffsets(s.dirEntry, s.framesCount) : [];
    return normalizeOffset(list[frameClamped] || s.offset);
  });
  const hasMissing = missingLayers.length > 0 || missingFrames > 0;
  return {
    action,
    actionLabel: ACTION_LABELS[action] || action,
    dir: dirInfo.facing,
    facing: dirInfo.facing,
    dirLabel: dirInfo.label || DIR_LABELS[dirInfo.facing] || dirInfo.facing,
    index: dirInfo.index,
    file: dirInfo.file,
    frame: frameClamped,
    frameCount: stack.reduce((mx, s) => Math.max(mx, s.framesCount), 0),
    totalLayers: LAYER_ORDER.length,
    missingLayers,
    missingFrames,
    reasons,
    hasMissing,
    layers: stack.map((s, i) => ({
      layer: s.layer,
      label: s.label,
      enabled: s.enabled,
      shape: s.shape,
      reason: s.reason,
      reasonLabel: s.reasonLabel,
      missing: s.missing,
      url: s.url,
      path: s.path,
      offset: comp[i],
      w: s.w,
      h: s.h,
      frameCount: s.framesCount,
    })),
  };
}

// 当前动作的 8 方向缩略矩阵（按 spec direction_order 的 d00..d07 顺序）。
export function buildDirectionMatrix(boardOrCatalog, state = {}, { action, frame = 0 } = {}) {
  const b = toBoard(boardOrCatalog);
  const st = normalizeState(state, b);
  const act = action && ACTION_SET.has(String(action).toLowerCase()) ? String(action).toLowerCase() : st.action;
  const f = Number.isInteger(Number(frame)) && Number(frame) >= 0 ? Number(frame) : 0;
  const cells = b.directionOrder.map((d) => matrixCell(b, st, act, d, f));
  return {
    action: act,
    actionLabel: ACTION_LABELS[act] || act,
    frame: f,
    directions: b.directionOrder.slice(),
    cells,
    missingCells: cells.filter((c) => c.hasMissing).length,
    approximate: APPROXIMATE,
    note: APPROX_NOTE,
  };
}

// 9 动作 × 8 方向全量矩阵（八面图总览复算基础）。
export function buildOverviewMatrix(boardOrCatalog, state = {}, { frame = 0 } = {}) {
  const b = toBoard(boardOrCatalog);
  const st = normalizeState(state, b);
  const f = Number.isInteger(Number(frame)) && Number(frame) >= 0 ? Number(frame) : 0;
  const rows = ACTION_ORDER.map((action) => {
    const row = buildDirectionMatrix(b, st, { action, frame: f });
    return {
      action,
      actionLabel: row.actionLabel,
      cells: row.cells,
      missingCells: row.missingCells,
    };
  });
  const totalCells = rows.reduce((n, r) => n + r.cells.length, 0);
  const missingCells = rows.reduce((n, r) => n + r.missingCells, 0);
  return {
    frame: f,
    directions: b.directionOrder.slice(),
    actions: ACTION_ORDER.slice(),
    rows,
    totalCells,
    missingCells,
    approximate: APPROXIMATE,
    note: APPROX_NOTE,
  };
}

// 统计检查结果（与 /api/player/check、paperdoll.checkIssues 口径一致）。
export function summarizeIssues(issues) {
  const counts = { total: 0, missing_layer: 0, missing_action: 0, missing_dir: 0, missing_frame: 0, size_mismatch: 0 };
  for (const it of Array.isArray(issues) ? issues : []) {
    counts.total += 1;
    if (it && counts[it.code] !== undefined) counts[it.code] += 1;
  }
  return counts;
}

export function filterIssues(issues, filter = {}) {
  const cls = filter.class ? normClass(filter.class) : '';
  const sex = filter.sex ? normSex(filter.sex) : '';
  const layer = filter.layer ? String(filter.layer).toLowerCase() : '';
  const shape = filter.shape !== undefined && filter.shape !== null && filter.shape !== '' ? String(filter.shape) : '';
  const action = filter.action ? String(filter.action).toLowerCase() : '';
  const dir = filter.dir ? normalizeFacing(filter.dir) : '';
  return (Array.isArray(issues) ? issues : []).filter((it) => {
    if (!it || typeof it !== 'object') return false;
    if (cls && it.class && normClass(it.class) !== cls) return false;
    if (sex && it.sex && normSex(it.sex) !== sex) return false;
    if (layer && it.layer && String(it.layer).toLowerCase() !== layer) return false;
    if (shape && it.shape !== null && it.shape !== undefined && String(it.shape) !== shape) return false;
    if (action && it.action && String(it.action).toLowerCase() !== action) return false;
    if (dir && it.dir && normalizeFacing(it.dir) !== dir) return false;
    return true;
  });
}

// 缺帧 / 缺层统计：以 paperdoll.checkIssues 为唯一口径，并附分层状态。
export function summarizeCatalog(catalogOrBoard, filter = {}) {
  const b = toBoard(catalogOrBoard);
  const raw = b.raw || catalogOrBoard;
  const result = checkIssues(raw);
  const issues = filterIssues(result.issues, filter);
  const summary = summarizeIssues(issues);
  const byLayer = Object.fromEntries(LAYER_ORDER.map((layer) => [layer, { layer, label: LAYER_LABELS[layer], issues: 0, missing_layer: 0, missing_frame: 0 }]));
  for (const it of issues) {
    const key = it.layer && byLayer[it.layer] ? it.layer : null;
    if (!key) continue;
    byLayer[key].issues += 1;
    if (it.code === 'missing_layer') byLayer[key].missing_layer += 1;
    if (it.code === 'missing_frame') byLayer[key].missing_frame += 1;
  }
  const present = Object.fromEntries(LAYER_ORDER.map((layer) => {
    const cls = filter.class ? normClass(filter.class) : '';
    const sex = filter.sex ? normSex(filter.sex) : '';
    const classes = b.classes.filter((c) => (!cls || c.class === cls) && (!sex || c.sex === sex));
    const has = classes.some((c) => c.layers.some((l) => l.layer === layer && l.shapes.length > 0));
    return [layer, has];
  }));
  return {
    checked: result.checked,
    summary,
    overallSummary: summarizeIssues(result.issues),
    issues,
    layers: LAYER_ORDER.map((layer) => ({
      ...byLayer[layer],
      present: present[layer],
      missing: !present[layer] || byLayer[layer].missing_layer > 0,
    })),
    approximate: APPROXIMATE,
    note: APPROX_NOTE,
  };
}

function jumpOf(issue) {
  const jump = {};
  if (issue.layer) jump.layer = String(issue.layer).toLowerCase();
  if (issue.shape !== null && issue.shape !== undefined && issue.shape !== '') jump.shape = String(issue.shape);
  if (issue.action) jump.action = String(issue.action).toLowerCase();
  const facing = issue.dir ? normalizeFacing(issue.dir) : '';
  if (facing) jump.dir = facing;
  if (issue.frame !== null && issue.frame !== undefined && Number.isFinite(Number(issue.frame))) {
    jump.frame = Math.max(0, Number(issue.frame));
  }
  return jump;
}

// 「一眼扫视」异常清单：合并 /api/player/check 或本地 checkIssues 结果，按 code 分组并可点击跳转。
export function buildGlanceReport({ catalog, board, check, state, filter } = {}) {
  const b = catalog || board ? toBoard(catalog || board) : null;
  const st = state ? normalizeState(state, b) : null;
  const baseFilter = { ...(filter || {}) };
  if (st) {
    if (!baseFilter.class) baseFilter.class = st.class;
    if (!baseFilter.sex) baseFilter.sex = st.sex;
  }

  let rawIssues = [];
  let source = 'none';
  if (check && Array.isArray(check.issues)) {
    rawIssues = check.issues;
    source = 'check';
  } else if (b && b.raw) {
    rawIssues = checkIssues(b.raw).issues;
    source = 'catalog';
  }
  const issues = filterIssues(rawIssues, baseFilter);
  const stats = summarizeIssues(issues);
  const items = issues.map((it) => {
    const code = String(it.code || '');
    return {
      code,
      label: ISSUE_CODE_LABELS[code] || code || '异常',
      severity: code === 'missing_layer' || code === 'missing_frame' ? 'error' : 'warn',
      message: String(it.message || ''),
      path: String(it.path || ''),
      class: it.class ? normClass(it.class) : '',
      sex: it.sex ? normSex(it.sex) : '',
      layer: it.layer ? String(it.layer).toLowerCase() : null,
      shape: it.shape !== null && it.shape !== undefined ? String(it.shape) : null,
      action: it.action ? String(it.action).toLowerCase() : null,
      dir: it.dir ? (normalizeFacing(it.dir) || String(it.dir)) : null,
      frame: it.frame !== null && it.frame !== undefined ? Number(it.frame) : null,
      jump: jumpOf(it),
    };
  });

  const groups = ISSUE_CODE_ORDER.map((code) => ({
    code,
    label: ISSUE_CODE_LABELS[code] || code,
    count: stats[code] || 0,
    items: items.filter((x) => x.code === code),
  })).filter((g) => g.count > 0);

  const layers = LAYER_ORDER.map((layer) => {
    const list = items.filter((it) => it.layer === layer);
    return {
      layer,
      label: LAYER_LABELS[layer],
      present: b ? !!findLayer(b, baseFilter.class || 'warrior', baseFilter.sex || 'male', layer) : null,
      issues: list.length,
      missingLayer: list.some((it) => it.code === 'missing_layer'),
      missingFrames: list.filter((it) => it.code === 'missing_frame').length,
    };
  });
  const missingLayerNames = [...new Set(items.filter((it) => it.code === 'missing_layer').map((it) => it.layer).filter(Boolean))];

  const summaryText = stats.total === 0
    ? '一眼扫视：未发现缺层 / 缺动作 / 缺方向 / 缺帧 / 尺寸异常'
    : `一眼扫视：共 ${stats.total} 处异常（缺层 ${stats.missing_layer}、缺动作 ${stats.missing_action}、缺方向 ${stats.missing_dir}、缺帧 ${stats.missing_frame}、尺寸 ${stats.size_mismatch}）`;

  return {
    source,
    filter: baseFilter,
    stats,
    items,
    groups,
    layers,
    missingLayerNames,
    missingFrameCount: stats.missing_frame,
    summaryText,
    totalBeforeFilter: rawIssues.length,
    empty: items.length === 0,
    hasMissing: stats.total > 0,
    approximate: APPROXIMATE,
    note: APPROX_NOTE,
    checkNote: check && check.note ? check.note : APPROX_NOTE,
  };
}
