<template>
  <div class="map-thumb" :class="{ 'map-thumb--compact': compact }">
    <div class="mt-stage" :style="{ aspectRatio: `${canvasSize.w} / ${canvasSize.h}` }">
      <canvas
        ref="canvasEl"
        class="mt-canvas"
        :width="canvasSize.w"
        :height="canvasSize.h"
        :aria-label="`地图缩略图 ${assetId}`"
      />

      <!-- 热点覆盖层（Canvas 画真瓦片；SVG 只做可点击热点标记，坐标同为地图网格） -->
      <svg
        v-if="status === 'ready' && showHotspots && hotspotData.length"
        class="mt-hot"
        :viewBox="`0 0 ${gridW} ${gridH}`"
        preserveAspectRatio="none"
      >
        <template v-for="h in hotspotData" :key="h.type + ':' + h.id">
          <rect
            v-if="h.type === 'region' && h.rect"
            :x="h.rect[0]"
            :y="h.rect[1]"
            :width="h.rect[2]"
            :height="h.rect[3]"
            class="mt-hot-rect mt-hot-region"
            :class="{ 'is-boss': h.is_boss, 'is-safe': h.is_safe }"
            @click.stop="onHotspotClick(h)"
          ><title>{{ h.label }}</title></rect>
          <rect
            v-else-if="h.type === 'safe' && h.rect"
            :x="h.rect[0]"
            :y="h.rect[1]"
            :width="h.rect[2]"
            :height="h.rect[3]"
            class="mt-hot-rect mt-hot-safe"
            @click.stop="onHotspotClick(h)"
          ><title>{{ h.label }}</title></rect>
          <circle
            v-else
            :cx="h.x"
            :cy="h.y"
            :r="radiusFor(h)"
            class="mt-hot-dot"
            :class="`mt-hot-${h.type}`"
            @click.stop="onHotspotClick(h)"
          ><title>{{ h.label }}</title></circle>
        </template>
      </svg>

      <!-- 显式占位：loading / error / 无数据（不借用其他地图或首图假缩略图） -->
      <div v-if="status === 'loading'" class="mt-placeholder" data-state="loading">加载缩略图…</div>
      <div v-else-if="status === 'error'" class="mt-placeholder mt-placeholder--error" data-state="error">
        <span>缩略图加载失败</span>
        <em>{{ errorMessage }}</em>
        <button type="button" class="mt-retry" @click="load">重试</button>
      </div>
      <div v-else-if="status === 'empty'" class="mt-placeholder" data-state="empty">
        <span>无缩略图数据</span>
        <em>{{ placeholderReason }}</em>
      </div>
    </div>

    <div v-if="status === 'ready'" class="mt-meta">
      <span v-if="showHotspots" class="mt-counts">怪种 {{ counts.kind }} · 区域 {{ counts.region }} · 出入口 {{ counts.exit }}</span>
      <span v-if="downsampled" class="mt-tag">已降采样 {{ sampledCells }}/{{ totalCells }} 单元格</span>
      <span v-if="cacheHit" class="mt-tag">缓存命中</span>
      <span v-if="atlasPartial" class="mt-warn">{{ atlasPartial }}</span>
    </div>
  </div>
</template>

<script>
// ─── 纯逻辑（无 Vue/DOM 依赖，供 tests/map_thumb.test.mjs 直接 import）───
export const THUMB_MAX_CELLS = 4096;

export const THUMB_PLACEHOLDER_TEXT = {
  no_spec: '缺少地图瓦片包规格（spec.json），无缩略图数据',
  no_cells: '缺少瓦片单元（cells.json.gz），无缩略图数据',
  no_frames: '缺少瓦片帧表（frames.json.gz），无缩略图数据',
  no_data: '该地图没有可渲染的瓦片数据',
  not_found: '地图资产不存在或无缩略图数据',
};

export function placeholderText(reason) {
  const key = String(reason === undefined || reason === null ? '' : reason).trim();
  if (THUMB_PLACEHOLDER_TEXT[key]) return THUMB_PLACEHOLDER_TEXT[key];
  return key ? `无缩略图数据（${key}）` : THUMB_PLACEHOLDER_TEXT.no_data;
}

export function isValidThumbCell(c) {
  if (!c || typeof c !== 'object') return false;
  const x = Number(c.x);
  const y = Number(c.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  if (!c.atlas || typeof c.atlas !== 'string') return false;
  const sx = Number(c.sx);
  const sy = Number(c.sy);
  const sw = Number(c.sw);
  const sh = Number(c.sh);
  if (![sx, sy, sw, sh].every(Number.isFinite) || sw <= 0 || sh <= 0) return false;
  return true;
}

/**
 * 归一化 GET /api/domain/maps/:assetId/thumb-data 响应，校验契约；
 * 缺失/空数据返回 ok:false 与明确 reason（供显式占位），绝不回退到其他地图图片。
 */
export function normalizeThumbData(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const sourceHash = String(r.source_hash || '');
  const width = Number(r.width) || 0;
  const height = Number(r.height) || 0;
  const tileW = Number(r.tile_w) || 0;
  const tileH = Number(r.tile_h) || 0;
  const base = {
    source_hash: sourceHash,
    width,
    height,
    tile_w: tileW,
    tile_h: tileH,
    fallback_url: String(r.fallback_url || ''),
  };
  if (r.missing === true) {
    return {
      ...base,
      ok: false,
      missing: true,
      reason: String(r.reason || 'no_data'),
      cells: [],
      atlas_urls: [],
      total_cells: 0,
      downsampled: false,
    };
  }
  const rawCells = Array.isArray(r.cells) ? r.cells : [];
  const cells = rawCells
    .filter(isValidThumbCell)
    .map((c) => ({
      x: Number(c.x),
      y: Number(c.y),
      atlas: c.atlas,
      page: Number(c.page) || 0,
      sx: Number(c.sx),
      sy: Number(c.sy),
      sw: Number(c.sw),
      sh: Number(c.sh),
      library: String(c.library || ''),
      atlas_path: String(c.atlas_path || ''),
    }));
  if (!sourceHash || width <= 0 || height <= 0) {
    return {
      ...base,
      ok: false,
      missing: true,
      reason: 'no_spec',
      cells: [],
      atlas_urls: [],
      total_cells: Number(r.total_cells) || rawCells.length,
      downsampled: false,
    };
  }
  if (!cells.length) {
    return {
      ...base,
      ok: false,
      missing: true,
      reason: 'no_data',
      cells: [],
      atlas_urls: [],
      total_cells: Number(r.total_cells) || rawCells.length,
      downsampled: false,
    };
  }
  const atlasUrls = [];
  const seen = new Set();
  const pushUrl = (u) => {
    const s = typeof u === 'string' ? u : '';
    if (s && !seen.has(s)) { seen.add(s); atlasUrls.push(s); }
  };
  if (Array.isArray(r.atlas_urls)) r.atlas_urls.forEach(pushUrl);
  cells.forEach((c) => pushUrl(c.atlas));
  return {
    ...base,
    ok: true,
    missing: false,
    reason: '',
    cells,
    atlas_urls: atlasUrls,
    total_cells: Number(r.total_cells) || rawCells.length,
    downsampled: !!r.downsampled,
  };
}

/** 等步长降采样：cells.length > maxCells 时按 ceil(n/maxCells) 抽样（确定性、保序）。 */
export function sampleCells(cells, maxCells = THUMB_MAX_CELLS) {
  const list = Array.isArray(cells) ? cells.filter(isValidThumbCell) : [];
  const limit = Math.max(1, Math.floor(Number(maxCells) || THUMB_MAX_CELLS));
  if (list.length <= limit) {
    return { cells: list.slice(), downsampled: false, step: 1, total: list.length, sampled: list.length };
  }
  const step = Math.ceil(list.length / limit);
  const out = [];
  for (let i = 0; i < list.length; i += step) out.push(list[i]);
  return { cells: out, downsampled: true, step, total: list.length, sampled: out.length };
}

/** 渲染计划：应用 >4096 单元格降采样，并保留后端已降采样标记。 */
export function planThumbCells(thumb, opts = {}) {
  const maxCells = Number(opts && opts.maxCells) > 0 ? Number(opts.maxCells) : THUMB_MAX_CELLS;
  const rawCells = Array.isArray(thumb && thumb.cells) ? thumb.cells : [];
  const res = sampleCells(rawCells, maxCells);
  return {
    cells: res.cells,
    downsampled: !!(thumb && thumb.downsampled) || res.downsampled,
    backend_downsampled: !!(thumb && thumb.downsampled),
    step: res.step,
    total_cells: Number(thumb && thumb.total_cells) || res.total,
    sampled_cells: res.sampled,
  };
}

/** Canvas 输出尺寸：按网格宽高与瓦片宽高比计算，限制最大边 512。 */
export function computeCanvasSize(thumb, maxWidth = 256) {
  const w = Math.max(1, Number(thumb && thumb.width) || 1);
  const h = Math.max(1, Number(thumb && thumb.height) || 1);
  const tw = Number(thumb && thumb.tile_w) || 0;
  const th = Number(thumb && thumb.tile_h) || 0;
  const aspect = tw > 0 && th > 0 ? (w * tw) / (h * th) : w / h;
  const mw = Math.max(32, Math.min(512, Math.floor(Number(maxWidth) || 256)));
  let cw = mw;
  let ch = Math.max(1, Math.round(mw / aspect));
  if (ch > 512) { ch = 512; cw = Math.max(1, Math.round(512 * aspect)); }
  if (cw > 512) { cw = 512; ch = Math.max(1, Math.round(512 / aspect)); }
  return { w: cw, h: ch };
}

const POINT_TYPES = new Set(['kind', 'exit', 'entry', 'player', 'boss']);

/**
 * 从地图数据聚合热点：
 *  - region：spawn_regions[].rects[0] 中心（无坐标则跳过，不臆造反点）；
 *  - kind：spawn_regions[].pool / spawn_points[].kinds 聚合怪种，锚点优先取真实 spawn_points[].grid_pos，其次区域中心；
 *  - exit：external_links[].grid（或 extras.exits）；
 *  - entry / player / boss / safe：entry_spawns、player_spawn_grid、boss_altar_grid、local_safe_rect。
 */
export function buildHotspots(mapData, extras = {}) {
  const d = mapData && typeof mapData === 'object' && !Array.isArray(mapData) ? mapData : {};
  const ex = extras && typeof extras === 'object' ? extras : {};
  const regionHotspots = [];
  const regionCenters = new Map();

  const regions = Array.isArray(d.spawn_regions) ? d.spawn_regions : [];
  regions.forEach((reg, idx) => {
    if (!reg || typeof reg !== 'object') return;
    const rects = Array.isArray(reg.rects)
      ? reg.rects.filter((r) => Array.isArray(r) && r.length >= 4 && r.slice(0, 4).every((v) => Number.isFinite(Number(v))))
      : [];
    const rect = rects.length ? rects[0].slice(0, 4).map(Number) : null;
    let x;
    let y;
    if (rect) { x = rect[0] + rect[2] / 2; y = rect[1] + rect[3] / 2; }
    else if (Array.isArray(reg.grid_pos) && reg.grid_pos.length >= 2
      && Number.isFinite(Number(reg.grid_pos[0])) && Number.isFinite(Number(reg.grid_pos[1]))) {
      x = Number(reg.grid_pos[0]);
      y = Number(reg.grid_pos[1]);
    }
    if (x === undefined || y === undefined) return;
    const pools = Array.isArray(reg.pool) ? reg.pool : [];
    const kinds = [...new Set(pools.map((p) => (p && p.kind ? String(p.kind) : '')).filter(Boolean))];
    const regionId = reg.region_id !== undefined && reg.region_id !== null && String(reg.region_id)
      ? String(reg.region_id)
      : `region_${idx + 1}`;
    const totalCap = Number(reg.total_cap) || pools.reduce((s, p) => s + (Number(p && p.live_cap) || 0), 0);
    const h = {
      type: 'region',
      id: regionId,
      label: String(reg.region_description || reg.region_id || `区域 ${idx + 1}`),
      x,
      y,
      rect,
      region_id: String(reg.region_id || ''),
      kinds,
      total_cap: totalCap,
      is_boss: !!reg.is_boss_region,
      is_safe: !!reg.is_safe,
    };
    regionHotspots.push(h);
    regionCenters.set(regionId, { x, y });
  });

  const kindAgg = new Map();
  function touchKind(kind, patch) {
    const k = String(kind === undefined || kind === null ? '' : kind).trim();
    if (!k) return null;
    let a = kindAgg.get(k);
    if (!a) {
      a = { kind: k, points: [], fallback: null, regionIds: new Set(), levelMin: null, levelMax: null, isBoss: false, totalCap: 0, capFromSp: 0 };
      kindAgg.set(k, a);
    }
    const pt = patch || {};
    if (pt.x !== undefined && pt.y !== undefined) {
      if (pt.realPoint) a.points.push({ x: pt.x, y: pt.y });
      else if (!a.fallback) a.fallback = { x: pt.x, y: pt.y };
    }
    if (pt.regionId) a.regionIds.add(pt.regionId);
    if (Number.isFinite(pt.levelMin)) a.levelMin = a.levelMin === null ? pt.levelMin : Math.min(a.levelMin, pt.levelMin);
    if (Number.isFinite(pt.levelMax)) a.levelMax = a.levelMax === null ? pt.levelMax : Math.max(a.levelMax, pt.levelMax);
    if (pt.isBoss) a.isBoss = true;
    if (Number.isFinite(pt.cap)) {
      if (pt.capSource === 'point') a.capFromSp += pt.cap;
      else a.totalCap += pt.cap;
    }
    return a;
  }

  const spawnPoints = Array.isArray(d.spawn_points) ? d.spawn_points : [];
  spawnPoints.forEach((p) => {
    if (!p || !Array.isArray(p.grid_pos) || p.grid_pos.length < 2) return;
    const x = Number(p.grid_pos[0]);
    const y = Number(p.grid_pos[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const rid = p.region_id !== undefined && p.region_id !== null ? String(p.region_id) : '';
    const kinds = Array.isArray(p.kinds) ? p.kinds : [];
    kinds.forEach((kk) => {
      const kind = typeof kk === 'string' ? kk : (kk && kk.kind ? String(kk.kind) : '');
      touchKind(kind, {
        x, y,
        realPoint: true,
        regionId: rid,
        levelMin: Number(p.level_min),
        levelMax: Number(p.level_max),
        isBoss: !!p.is_boss,
        cap: Number(p.max_alive),
        capSource: 'point',
      });
    });
  });

  regions.forEach((reg, idx) => {
    if (!reg || typeof reg !== 'object') return;
    const rid = reg.region_id !== undefined && reg.region_id !== null && String(reg.region_id)
      ? String(reg.region_id)
      : `region_${idx + 1}`;
    const center = regionCenters.get(rid);
    const pools = Array.isArray(reg.pool) ? reg.pool : [];
    pools.forEach((p) => {
      if (!p || !p.kind) return;
      touchKind(p.kind, {
        x: center ? center.x : undefined,
        y: center ? center.y : undefined,
        regionId: rid,
        levelMin: Number(p.level_min),
        levelMax: Number(p.level_max),
        isBoss: !!p.is_boss || !!reg.is_boss_region,
        cap: Number(p.live_cap),
        capSource: 'region',
      });
    });
  });

  const kindHotspots = [];
  for (const a of kindAgg.values()) {
    let x;
    let y;
    if (a.points.length) {
      x = a.points[0].x;
      y = a.points[0].y;
    } else if (a.fallback) {
      x = a.fallback.x;
      y = a.fallback.y;
    } else {
      for (const rid of a.regionIds) {
        const c = regionCenters.get(rid);
        if (c) { x = c.x; y = c.y; break; }
      }
    }
    if (x === undefined || y === undefined) continue;
    kindHotspots.push({
      type: 'kind',
      id: a.kind,
      label: a.kind,
      kind: a.kind,
      x,
      y,
      region_id: [...a.regionIds][0] || '',
      regions: a.regionIds.size,
      point_count: a.points.length,
      total_cap: a.totalCap > 0 ? a.totalCap : a.capFromSp,
      level_min: a.levelMin,
      level_max: a.levelMax,
      is_boss: a.isBoss,
    });
  }
  kindHotspots.sort((a, b) => (Number(b.is_boss) - Number(a.is_boss))
    || (b.total_cap - a.total_cap)
    || a.kind.localeCompare(b.kind));

  const out = [...regionHotspots, ...kindHotspots];

  const rawExits = Array.isArray(ex.exits) ? ex.exits : (Array.isArray(d.external_links) ? d.external_links : []);
  rawExits.forEach((l, idx) => {
    if (!l || !Array.isArray(l.grid) || l.grid.length < 2) return;
    const x = Number(l.grid[0]);
    const y = Number(l.grid[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const target = String(l.target_map || '');
    out.push({
      type: 'exit',
      id: `exit_${idx}`,
      label: `${l.label || '出入口'}${target ? ` → ${target}` : ''}`,
      x,
      y,
      target_map: target,
      target_spawn: String(l.target_spawn || ''),
    });
  });

  let rawEntries = ex.entry_spawns !== undefined ? ex.entry_spawns : d.entry_spawns;
  let entryList = [];
  if (Array.isArray(rawEntries)) {
    entryList = rawEntries.map((v, i) => ({ key: String((v && v.key) || i), ...(v && typeof v === 'object' ? v : {}) }));
  } else if (rawEntries && typeof rawEntries === 'object') {
    entryList = Object.entries(rawEntries).map(([k, v]) => ({ key: k, ...(v && typeof v === 'object' ? v : {}) }));
  }
  entryList.forEach((e, idx) => {
    if (!Array.isArray(e.grid) || e.grid.length < 2) return;
    const x = Number(e.grid[0]);
    const y = Number(e.grid[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    out.push({
      type: 'entry',
      id: String(e.key || `entry_${idx}`),
      label: String(e.label || e.name || e.key || `入口 ${idx + 1}`),
      x,
      y,
    });
  });

  if (Array.isArray(d.player_spawn_grid) && d.player_spawn_grid.length >= 2) {
    const x = Number(d.player_spawn_grid[0]);
    const y = Number(d.player_spawn_grid[1]);
    if (Number.isFinite(x) && Number.isFinite(y)) {
      out.push({ type: 'player', id: 'player_spawn', label: '玩家出生点', x, y });
    }
  }
  if (Array.isArray(d.boss_altar_grid) && d.boss_altar_grid.length >= 2) {
    const x = Number(d.boss_altar_grid[0]);
    const y = Number(d.boss_altar_grid[1]);
    if (Number.isFinite(x) && Number.isFinite(y)) {
      out.push({ type: 'boss', id: 'boss_altar', label: 'BOSS 祭坛', x, y });
    }
  }
  if (Array.isArray(d.local_safe_rect) && d.local_safe_rect.length >= 4
    && d.local_safe_rect.slice(0, 4).every((v) => Number.isFinite(Number(v)))) {
    const rect = d.local_safe_rect.slice(0, 4).map(Number);
    out.push({
      type: 'safe',
      id: 'safe_rect',
      label: '安全区',
      x: rect[0] + rect[2] / 2,
      y: rect[1] + rect[3] / 2,
      rect,
    });
  }

  return out;
}

export function hotspotCounts(hotspots) {
  const list = Array.isArray(hotspots) ? hotspots : [];
  const counts = { kind: 0, region: 0, exit: 0, entry: 0, player: 0, boss: 0, safe: 0, total: list.length };
  for (const h of list) {
    const t = String((h && h.type) || '');
    if (Object.prototype.hasOwnProperty.call(counts, t) && t !== 'total') counts[t] += 1;
  }
  return counts;
}

/** 统一的 hotspot-click 事件载荷契约（供 MapList / MapDetailPanel 联动）。 */
export function hotspotEvent(hotspot, ctx = {}) {
  const h = hotspot && typeof hotspot === 'object' ? hotspot : {};
  const x = Number(h.x) || 0;
  const y = Number(h.y) || 0;
  const out = {
    type: String(h.type || ''),
    id: String(h.id || ''),
    label: String(h.label || h.id || ''),
    x,
    y,
    grid_x: x,
    grid_y: y,
    asset_id: String((ctx && ctx.assetId) || ''),
    source_hash: String((ctx && ctx.sourceHash) || ''),
  };
  for (const k of ['kind', 'region_id', 'target_map', 'target_spawn', 'is_boss', 'is_safe', 'rect']) {
    if (h[k] !== undefined) out[k] = Array.isArray(h[k]) ? h[k].slice() : h[k];
  }
  return out;
}

export const HOTSPOT_TYPES = [...POINT_TYPES, 'region', 'safe'];
</script>

<script setup>
// MapThumb — 地图真缩略图：GET /api/domain/maps/:assetId/thumb-data → Canvas 渲染 cells 瓦片，
// 按 source_hash 走 IndexedDB 缓存（不可用自动降级内存 Map），>4096 单元格降采样；
// 叠加怪种/区域/出入口热点并 emit hotspot-click；loading/error/缺数据显式占位，不借用他图。
import { computed, onMounted, ref, watch } from 'vue';
import { api } from '../api.js';
import { getCachedThumb, putCachedThumb, evictOld } from '../lib/mapThumbCache.js';

const props = defineProps({
  assetId: { type: [String, Number], required: true },
  mapData: { type: Object, default: null },
  exits: { type: Array, default: null },
  entrySpawns: { type: [Array, Object], default: null },
  showHotspots: { type: Boolean, default: true },
  compact: { type: Boolean, default: false },
  maxCells: { type: Number, default: THUMB_MAX_CELLS },
  maxWidth: { type: Number, default: 256 },
});
const emit = defineEmits(['hotspot-click']);

const canvasEl = ref(null);
const canvasSize = ref({ w: 256, h: 128 });
const status = ref('idle'); // idle | loading | ready | empty | error
const errorMessage = ref('');
const placeholderReason = ref('');
const sourceHash = ref('');
const thumb = ref(null);
const loadedDetail = ref(null);
const downsampled = ref(false);
const totalCells = ref(0);
const sampledCells = ref(0);
const cacheHit = ref(false);
const atlasPartial = ref('');
let loadSeq = 0;

const gridW = computed(() => Math.max(1, Number(thumb.value && thumb.value.width) || 1));
const gridH = computed(() => Math.max(1, Number(thumb.value && thumb.value.height) || 1));

const effectiveMapData = computed(() => props.mapData || (loadedDetail.value && loadedDetail.value.data) || null);
const hotspotData = computed(() => {
  if (!props.showHotspots) return [];
  return buildHotspots(effectiveMapData.value, {
    exits: props.exits || (loadedDetail.value && loadedDetail.value.exits) || undefined,
    entry_spawns: props.entrySpawns !== null && props.entrySpawns !== undefined
      ? props.entrySpawns
      : (loadedDetail.value ? loadedDetail.value.entry_spawns : undefined),
  });
});
const counts = computed(() => hotspotCounts(hotspotData.value));

function radiusFor(h) {
  const base = Math.max(gridW.value, gridH.value) / 110;
  if (h.type === 'boss') return Math.max(base * 1.7, 2);
  if (h.type === 'kind') return Math.max(base * (h.is_boss ? 1.4 : 1), 1.5);
  return Math.max(base * 0.9, 1.5);
}

function onHotspotClick(h) {
  emit('hotspot-click', hotspotEvent(h, { assetId: String(props.assetId === undefined || props.assetId === null ? '' : props.assetId), sourceHash: sourceHash.value }));
}

function clearCanvas() {
  const c = canvasEl.value;
  if (!c) return;
  const ctx = c.getContext && c.getContext('2d');
  if (ctx) ctx.clearRect(0, 0, c.width, c.height);
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片加载失败'));
    img.src = src;
  });
}

async function loadAtlasImages(urls) {
  const map = new Map();
  const list = Array.isArray(urls) ? urls : [];
  await Promise.all(list.map(async (u) => {
    try {
      const img = await loadImage(u);
      map.set(u, img);
    } catch { /* 单页失败不整体崩溃，最终 0 页成功才报错 */ }
  }));
  return map;
}

async function drawCachedDataUrl(canvas, dataUrl) {
  try {
    const img = await loadImage(dataUrl);
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return true;
  } catch { return false; }
}

function drawCells(canvas, nd, plan, images, size) {
  canvas.width = size.w;
  canvas.height = size.h;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size.w, size.h);
  ctx.fillStyle = '#1f2329';
  ctx.fillRect(0, 0, size.w, size.h);
  const cellW = size.w / Math.max(1, nd.width);
  const cellH = size.h / Math.max(1, nd.height);
  ctx.imageSmoothingEnabled = false;
  for (const cell of plan.cells) {
    const img = images.get(cell.atlas);
    if (!img) continue;
    const dx = cell.x * cellW;
    const dy = cell.y * cellH;
    try {
      ctx.drawImage(img, cell.sx, cell.sy, cell.sw, cell.sh, dx, dy, Math.max(cellW, 0.5), Math.max(cellH, 0.5));
    } catch { /* 单瓦片绘制失败跳过 */ }
  }
}

async function loadDetailIfNeeded(seq) {
  if (!props.showHotspots || props.mapData || props.exits) return;
  try {
    const d = await api(`/domain/maps/${encodeURIComponent(String(props.assetId))}`);
    if (seq === loadSeq && d) loadedDetail.value = d;
  } catch { /* 热点详情失败不阻断缩略图渲染；不臆造热点 */ }
}

async function load() {
  const id = String(props.assetId === undefined || props.assetId === null ? '' : props.assetId).trim();
  const seq = ++loadSeq;
  errorMessage.value = '';
  placeholderReason.value = '';
  atlasPartial.value = '';
  cacheHit.value = false;
  downsampled.value = false;
  totalCells.value = 0;
  sampledCells.value = 0;
  loadedDetail.value = null;
  thumb.value = null;
  sourceHash.value = '';
  if (!id) {
    status.value = 'empty';
    placeholderReason.value = placeholderText('not_found');
    clearCanvas();
    return;
  }
  status.value = 'loading';
  const detailPromise = loadDetailIfNeeded(seq);
  try {
    const raw = await api(`/domain/maps/${encodeURIComponent(id)}/thumb-data`);
    if (seq !== loadSeq) return;
    const nd = normalizeThumbData(raw);
    thumb.value = nd;
    sourceHash.value = nd.source_hash || '';
    await detailPromise;
    if (seq !== loadSeq) return;
    if (!nd.ok) {
      status.value = 'empty';
      placeholderReason.value = placeholderText(nd.reason);
      clearCanvas();
      return;
    }
    const size = computeCanvasSize(nd, props.compact ? Math.min(160, props.maxWidth) : props.maxWidth);
    canvasSize.value = size;
    const cached = await getCachedThumb(nd.source_hash);
    if (seq !== loadSeq) return;
    const canvas = canvasEl.value;
    if (canvas) {
      canvas.width = size.w;
      canvas.height = size.h;
    }
    const plan = planThumbCells(nd, { maxCells: props.maxCells });
    totalCells.value = plan.total_cells;
    sampledCells.value = plan.sampled_cells;
    if (cached && cached.data_url && canvas) {
      const okCached = await drawCachedDataUrl(canvas, cached.data_url);
      if (seq !== loadSeq) return;
      if (okCached) {
        cacheHit.value = true;
        downsampled.value = !!(nd.downsampled || cached.downsampled || plan.downsampled);
        status.value = 'ready';
        return;
      }
    }
    const images = await loadAtlasImages(nd.atlas_urls);
    if (seq !== loadSeq) return;
    if (!images.size) throw new Error(`图集图片加载失败（0/${nd.atlas_urls.length}）`);
    if (images.size < nd.atlas_urls.length) atlasPartial.value = `图集部分缺失（${images.size}/${nd.atlas_urls.length} 页可用）`;
    if (!canvas) throw new Error('Canvas 不可用');
    drawCells(canvas, nd, plan, images, size);
    downsampled.value = plan.downsampled;
    let dataUrl = '';
    try { dataUrl = canvas.toDataURL('image/png'); } catch { dataUrl = ''; }
    if (dataUrl) {
      await putCachedThumb(nd.source_hash, {
        data_url: dataUrl,
        width: size.w,
        height: size.h,
        downsampled: plan.downsampled,
        total_cells: plan.total_cells,
      });
      await evictOld();
    }
    status.value = 'ready';
  } catch (e) {
    if (seq !== loadSeq) return;
    status.value = 'error';
    errorMessage.value = String((e && e.message) || e || '加载失败');
    clearCanvas();
  }
}

watch(() => props.assetId, () => { load(); });
watch(() => props.showHotspots, (v) => {
  if (v && !props.mapData && !props.exits && !loadedDetail.value) {
    loadDetailIfNeeded(++loadSeq).catch(() => {});
  }
});
onMounted(() => { load(); });

defineExpose({ load, reload: load });
</script>

<style scoped>
.map-thumb { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.mt-stage { position: relative; width: 100%; background: #1f2329; border-radius: 6px; overflow: hidden; border: 1px solid var(--border, #2c313a); }
.mt-canvas { display: block; width: 100%; height: 100%; }
.mt-hot { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
.mt-hot rect, .mt-hot circle { pointer-events: all; cursor: pointer; }
.mt-hot-region { fill: rgba(230, 162, 60, 0.10); stroke: #e6a23c; stroke-width: 1; vector-effect: non-scaling-stroke; }
.mt-hot-region.is-boss { fill: rgba(245, 108, 108, 0.14); stroke: #f56c6c; }
.mt-hot-region.is-safe { fill: rgba(103, 194, 58, 0.12); stroke: #67c23a; }
.mt-hot-safe { fill: rgba(103, 194, 58, 0.16); stroke: #67c23a; stroke-width: 1; vector-effect: non-scaling-stroke; }
.mt-hot-dot { stroke: #fff; stroke-width: 0.6; vector-effect: non-scaling-stroke; }
.mt-hot-kind { fill: #e6a23c; }
.mt-hot-exit { fill: #409eff; }
.mt-hot-entry { fill: #909399; }
.mt-hot-player { fill: #67c23a; }
.mt-hot-boss { fill: #f56c6c; }
.mt-placeholder { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; padding: 8px; text-align: center; color: var(--text-secondary, #909399); font-size: 12px; background: repeating-linear-gradient(45deg, rgba(255,255,255,0.03) 0 8px, transparent 8px 16px); }
.mt-placeholder em { font-style: normal; font-size: 11px; opacity: 0.85; }
.mt-placeholder--error { color: #f56c6c; }
.mt-retry { font-size: 12px; padding: 2px 8px; cursor: pointer; border: 1px solid currentColor; border-radius: 4px; background: transparent; color: inherit; }
.mt-meta { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; font-size: 11px; color: var(--text-secondary, #909399); }
.mt-tag { padding: 0 5px; border-radius: 3px; background: rgba(64, 158, 255, 0.12); color: #409eff; }
.mt-warn { color: #e6a23c; }
</style>
