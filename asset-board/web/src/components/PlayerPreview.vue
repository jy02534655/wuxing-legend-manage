<template>
  <div class="player-preview" data-approx="1">
    <div class="pp-toolbar">
      <label class="pp-field">
        <span>职业</span>
        <select :value="st.class" data-control="class" @change="onSelect('update:class', $event)">
          <option v-for="c in CLASS_ORDER" :key="c" :value="c">{{ CLASS_LABELS[c] || c }}（{{ c }}）</option>
        </select>
      </label>
      <label class="pp-field">
        <span>性别</span>
        <select :value="st.sex" data-control="sex" @change="onSelect('update:sex', $event)">
          <option v-for="s in SEX_ORDER" :key="s" :value="s">{{ SEX_LABELS[s] || s }}（{{ s }}）</option>
        </select>
      </label>
      <label class="pp-field">
        <span>动作</span>
        <select :value="st.action" data-control="action" @change="onSelect('update:action', $event)">
          <option v-for="a in ACTION_ORDER" :key="a" :value="a">{{ ACTION_LABELS[a] || a }}（{{ a }}）</option>
        </select>
      </label>
      <label class="pp-field">
        <span>方向</span>
        <select :value="st.dir" data-control="dir" @change="onSelect('update:dir', $event)">
          <option v-for="d in directionOrder" :key="d.facing" :value="d.facing">{{ d.file }} · {{ d.label }}（{{ d.facing }}）</option>
        </select>
      </label>
      <div class="pp-frames">
        <button type="button" class="pp-btn" :class="{ active: props.playing }" data-control="play" @click="togglePlay">
          {{ props.playing ? '暂停' : '播放' }}
        </button>
        <button type="button" class="pp-btn" data-control="prev-frame" @click="stepFrame(-1)">上一帧</button>
        <span class="pp-frame-count">{{ st.frame + 1 }} / {{ frameMax }}</span>
        <button type="button" class="pp-btn" data-control="next-frame" @click="stepFrame(1)">下一帧</button>
      </div>
    </div>

    <div class="pp-body">
      <section class="pp-single">
        <div class="pp-section-title">
          单帧叠层
          <span class="pp-dim">body → cloth → helmet → weapon</span>
        </div>
        <div class="pp-canvas-wrap" data-role="single-frame">
          <canvas ref="singleCanvas" width="220" height="220"></canvas>
          <div v-if="!board" class="pp-empty">无目录数据</div>
        </div>
        <div class="pp-legend">
          <span
            v-for="s in singleStack"
            :key="s.layer"
            class="pp-legend-item"
            :class="{ missing: s.missing, off: !s.enabled }"
            :data-layer="s.layer"
            :data-missing="s.missing ? '1' : '0'"
          >
            {{ s.label }}<template v-if="s.shape"> #{{ s.shape }}</template>：
            {{ s.missing ? (s.reasonLabel || '缺素材') : (s.enabled ? '已叠加' : '已隐藏') }}
            <template v-if="!s.missing">（偏移 {{ s.offset[0] }},{{ s.offset[1] }}）</template>
          </span>
        </div>
        <div class="pp-approx" data-approx="1">{{ APPROX_NOTE }}</div>
      </section>

      <section class="pp-overview">
        <div class="pp-tabs">
          <button type="button" class="pp-tab" :class="{ active: mode === 'overview' }" data-control="mode-overview" @click="mode = 'overview'">
            八面图总览（当前动作）
          </button>
          <button type="button" class="pp-tab" :class="{ active: mode === 'matrix' }" data-control="mode-matrix" @click="mode = 'matrix'">
            9 动作 × 八面矩阵
          </button>
          <span class="pp-hint">缺帧/缺层红框高亮，点击跳单帧</span>
        </div>

        <template v-if="mode === 'overview'">
          <div class="pp-grid-8" data-role="overview-8">
            <button
              v-for="cell in currentRow.cells"
              :key="cell.facing"
              type="button"
              class="pp-cell"
              :class="{ selected: cell.facing === st.dir, missing: cell.hasMissing }"
              :data-dir="cell.facing"
              :data-action="cell.action"
              :data-missing="cell.hasMissing ? '1' : '0'"
              :title="cellTitle(cell)"
              @click="jumpCell(cell)"
            >
              <canvas :ref="(el) => setCellCanvas(cell.action, cell.facing, el)" width="128" height="128"></canvas>
              <span class="pp-cell-label">{{ cell.file }} · {{ cell.dirLabel }}</span>
              <span v-if="cell.hasMissing" class="pp-cell-missing">{{ cellMissingText(cell) }}</span>
            </button>
          </div>
        </template>

        <template v-else>
          <div class="pp-matrix" data-role="overview-matrix">
            <div class="pp-matrix-corner">动作 \ 方向</div>
            <div v-for="d in overview.directions" :key="'mh-' + d.facing" class="pp-matrix-h">
              {{ d.file }}<br />{{ d.label }}
            </div>
            <template v-for="row in overview.rows" :key="'mrow-' + row.action">
              <div class="pp-matrix-rowlabel">{{ row.actionLabel }}</div>
              <button
                v-for="cell in row.cells"
                :key="row.action + '-' + cell.facing"
                type="button"
                class="pp-cell pp-cell-mini"
                :class="{ selected: cell.action === st.action && cell.facing === st.dir, missing: cell.hasMissing }"
                :data-dir="cell.facing"
                :data-action="cell.action"
                :data-missing="cell.hasMissing ? '1' : '0'"
                :title="cellTitle(cell)"
                @click="jumpCell(cell)"
              >
                <canvas :ref="(el) => setCellCanvas(cell.action, cell.facing, el)" width="72" height="72"></canvas>
                <span v-if="cell.hasMissing" class="pp-mini-missing">!</span>
              </button>
            </template>
          </div>
        </template>

        <div class="pp-overview-note">
          缺素材时显示占位框，不借用其他角色/图层图片；仅标注缺层、缺动作、缺方向、缺帧与尺寸异常，不判断位置偏差。
        </div>
      </section>
    </div>
  </div>
</template>

<script setup>
// PlayerPreview.vue — 纸娃娃四层叠层预览 + 八面图总览（AB-PLAN-90 / BV-2 / A196）
// 叠层偏移来自 *_variants.json layer_offsets（复用 lib/paperdoll.js / playerBoardModel.js 口径）。
// 缺素材显式占位，不借用他图；不提供位置偏差检测。
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import {
  APPROX_NOTE,
  ACTION_ORDER,
  ACTION_LABELS,
  CLASS_ORDER,
  CLASS_LABELS,
  SEX_ORDER,
  SEX_LABELS,
  DIR_LABELS,
  LAYER_LABELS,
  normalizeState,
  buildBoardIndex,
  buildLayerStack,
  buildDirectionMatrix,
  buildOverviewMatrix,
  resolveDirectionOrder,
} from '../lib/playerBoardModel.js';

const props = defineProps({
  class: { type: String, default: 'warrior' },
  sex: { type: String, default: 'male' },
  layers: { type: [Array, Object, String], default: () => ['body', 'cloth', 'helmet', 'weapon'] },
  action: { type: String, default: 'idle' },
  dir: { type: String, default: 'down' },
  frame: { type: Number, default: 0 },
  playing: { type: Boolean, default: false },
  catalog: { type: [Object, Array], default: null },
  shapes: { type: Object, default: () => ({}) },
});

const emit = defineEmits(['update:dir', 'update:action', 'issue-select', 'update:class', 'update:sex', 'update:frame', 'update:playing']);

const mode = ref('overview');
const singleCanvas = ref(null);
const cellEls = new Map();
const imageCache = new Map();
const drawTokens = new WeakMap();
let drawSeq = 0;
let timer = null;

const board = computed(() => (props.catalog ? buildBoardIndex(props.catalog) : null));
const directionOrder = computed(() => (board.value ? board.value.directionOrder : resolveDirectionOrder(null)));
const st = computed(() => normalizeState({
  class: props.class,
  sex: props.sex,
  action: props.action,
  dir: props.dir,
  frame: props.frame,
  playing: props.playing,
  layers: props.layers,
  shapes: props.shapes,
}, board.value));

const singleStack = computed(() => (board.value ? buildLayerStack(board.value, st.value) : []));
const frameMax = computed(() => Math.max(1, singleStack.value.reduce((mx, s) => Math.max(mx, s.framesCount), 0)));
const currentRow = computed(() => (board.value
  ? buildDirectionMatrix(board.value, st.value, { action: st.value.action, frame: 0 })
  : { cells: [], directions: directionOrder.value }));
const overview = computed(() => (board.value
  ? buildOverviewMatrix(board.value, st.value, { frame: 0 })
  : { directions: directionOrder.value, rows: [], totalCells: 0, missingCells: 0 }));

function onSelect(eventName, ev) {
  emit(eventName, ev.target.value);
}

function togglePlay() {
  emit('update:playing', !props.playing);
}

function stepFrame(delta) {
  const max = Math.max(1, frameMax.value);
  const next = ((Number(st.value.frame) || 0) + delta + max) % max;
  emit('update:frame', next);
}

function cellTitle(cell) {
  const parts = [`${cell.actionLabel} · ${cell.file} ${cell.dirLabel}`];
  if (cell.hasMissing) {
    if (cell.missingLayers.length) parts.push(`缺失图层：${cell.missingLayers.map((l) => LAYER_LABELS[l] || l).join('、')}`);
    if (cell.missingFrames) parts.push(`缺帧数：${cell.missingFrames}`);
  } else {
    parts.push('点击跳转到单帧叠层');
  }
  return parts.join('；');
}

function cellMissingText(cell) {
  const parts = [];
  if (cell.missingLayers.length) parts.push(`缺层 ${cell.missingLayers.join('/')}`);
  if (cell.missingFrames) parts.push(`缺帧×${cell.missingFrames}`);
  return parts.length ? parts.join(' ') : '缺素材';
}

function jumpCell(cell) {
  emit('update:action', cell.action);
  emit('update:dir', cell.facing);
  emit('update:frame', cell.frame || 0);
  if (cell.hasMissing) {
    emit('issue-select', {
      action: cell.action,
      dir: cell.facing,
      frame: cell.frame || 0,
      missingLayers: cell.missingLayers.slice(),
      missingFrames: cell.missingFrames,
      reasons: cell.reasons.slice(),
    });
  }
}

function setCellCanvas(action, facing, el) {
  const key = `${action}|${facing}`;
  if (el) cellEls.set(key, el);
  else cellEls.delete(key);
}

function loadImage(url) {
  if (!url || typeof Image === 'undefined') return Promise.resolve(null);
  if (imageCache.has(url)) return imageCache.get(url);
  const p = new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => { imageCache.delete(url); resolve(null); };
    img.src = url;
  });
  imageCache.set(url, p);
  return p;
}

function compactLayers(layers, frameIndex, frameCount) {
  return (layers || []).map((l) => ({
    layer: l.layer,
    label: l.label || LAYER_LABELS[l.layer] || l.layer,
    enabled: l.enabled !== false,
    missing: l.missing === true,
    reasonLabel: l.reasonLabel || '',
    url: l.url || '',
    offset: Array.isArray(l.offset) ? l.offset : [0, 0],
    w: Number(l.w) || 0,
    h: Number(l.h) || 0,
    frameIndex: l.frameIndex !== undefined ? l.frameIndex : frameIndex,
    framesCount: l.framesCount || l.frameCount || frameCount || 1,
  }));
}

async function renderLayers(canvas, layers, frameIndex, frameCount) {
  if (!canvas || typeof canvas.getContext !== 'function') return;
  const token = ++drawSeq;
  drawTokens.set(canvas, token);
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#1f2430';
  ctx.fillRect(0, 0, W, H);

  const list = compactLayers(layers, frameIndex, frameCount);
  const enabled = list.filter((l) => l.enabled);
  if (!enabled.length) {
    ctx.fillStyle = '#8a93a6';
    ctx.font = `${Math.max(10, Math.round(W / 12))}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('图层已全部隐藏', W / 2, H / 2);
    return;
  }

  let maxW = 1;
  let maxH = 1;
  for (const l of enabled) {
    if (l.missing || !l.url || !l.w || !l.h) continue;
    const fc = Math.max(1, l.framesCount || 1);
    maxW = Math.max(maxW, l.w / fc);
    maxH = Math.max(maxH, l.h);
  }
  const inner = W * 0.78;
  const scale = Math.max(0.2, Math.min(inner / maxW, inner / maxH, 4));

  const loaded = await Promise.all(enabled.map(async (l) => {
    if (l.missing || !l.url) return { l, img: null };
    const img = await loadImage(l.url);
    return { l, img };
  }));
  if (drawTokens.get(canvas) !== token) return;

  const placeholders = [];
  for (const { l, img } of loaded) {
    if (!img) {
      placeholders.push({ l, reason: l.missing ? (l.reasonLabel || '缺素材') : '图片加载失败' });
      continue;
    }
    const fc = Math.max(1, l.framesCount || 1);
    const fw = img.naturalWidth / fc;
    const fh = img.naturalHeight;
    if (!fw || !fh) {
      placeholders.push({ l, reason: '图片尺寸无效' });
      continue;
    }
    const fi = Math.max(0, Math.min(Number(l.frameIndex) || 0, fc - 1));
    const dx = (W - fw * scale) / 2 + (Number(l.offset[0]) || 0) * scale;
    const dy = (H - fh * scale) / 2 + (Number(l.offset[1]) || 0) * scale;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, fi * fw, 0, fw, fh, dx, dy, fw * scale, fh * scale);
  }

  if (placeholders.length) {
    ctx.save();
    ctx.strokeStyle = '#e05a5a';
    ctx.setLineDash([4, 3]);
    ctx.lineWidth = 1.5;
    ctx.strokeRect(8, 8, W - 16, H - 16);
    ctx.fillStyle = 'rgba(224, 90, 90, 0.16)';
    ctx.fillRect(8, 8, W - 16, H - 16);
    ctx.setLineDash([]);
    ctx.fillStyle = '#ffb3b3';
    ctx.font = `${Math.max(10, Math.round(W / 11))}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const labels = placeholders.map((p) => p.l.label || p.l.layer).join('/');
    ctx.fillText(`缺素材·${labels}`, W / 2, H / 2 - 7);
    ctx.fillStyle = '#e0a0a0';
    ctx.font = `${Math.max(9, Math.round(W / 15))}px sans-serif`;
    const reason = placeholders[0].reason || '缺素材';
    ctx.fillText(placeholders.length > 1 ? `${reason} 等 ${placeholders.length} 层` : reason, W / 2, H / 2 + 10);
    ctx.restore();
  }
}

function redrawSingle() {
  const canvas = singleCanvas.value;
  if (!canvas || !board.value) return;
  renderLayers(canvas, singleStack.value, st.value.frame, frameMax.value);
}

function redrawCells() {
  if (!board.value) return;
  if (mode.value === 'overview') {
    for (const cell of currentRow.value.cells) {
      const canvas = cellEls.get(`${cell.action}|${cell.facing}`);
      if (canvas) renderLayers(canvas, cell.layers, cell.frame, cell.frameCount);
    }
  } else {
    for (const row of overview.value.rows) {
      for (const cell of row.cells) {
        const canvas = cellEls.get(`${cell.action}|${cell.facing}`);
        if (canvas) renderLayers(canvas, cell.layers, cell.frame, cell.frameCount);
      }
    }
  }
}

async function redrawAll() {
  await nextTick();
  redrawSingle();
  redrawCells();
}

function syncTimer() {
  if (timer) { clearInterval(timer); timer = null; }
  if (!props.playing) return;
  timer = setInterval(() => {
    const max = Math.max(1, frameMax.value);
    const next = ((Number(st.value.frame) || 0) + 1) % max;
    emit('update:frame', next);
  }, 140);
}

watch(
  [() => props.catalog, () => props.class, () => props.sex, () => props.action, () => props.dir,
    () => props.frame, () => props.playing,
    () => JSON.stringify(props.shapes || {}), () => JSON.stringify(props.layers || null), mode],
  () => redrawAll(),
);
watch(() => props.playing, syncTimer);

onMounted(() => {
  redrawAll();
  syncTimer();
});
onUnmounted(() => {
  if (timer) clearInterval(timer);
  timer = null;
  cellEls.clear();
  imageCache.clear();
});
</script>

<style scoped>
.player-preview { display: flex; flex-direction: column; gap: 12px; }
.pp-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.pp-field { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; color: var(--text-secondary, #6b7280); }
.pp-field select { border: 1px solid var(--border, #dcdfe6); border-radius: 4px; padding: 3px 6px; background: var(--bg-card, #fff); color: var(--text-primary, #303133); }
.pp-frames { display: inline-flex; align-items: center; gap: 6px; margin-left: auto; }
.pp-btn, .pp-tab { border: 1px solid var(--border, #dcdfe6); background: var(--bg-card, #fff); color: var(--text-primary, #303133); border-radius: 4px; padding: 4px 10px; cursor: pointer; font-size: 12px; }
.pp-btn.active, .pp-tab.active { border-color: #409eff; color: #409eff; font-weight: 600; }
.pp-frame-count { font-size: 12px; color: var(--text-secondary, #6b7280); min-width: 46px; text-align: center; }
.pp-body { display: grid; grid-template-columns: 300px minmax(0, 1fr); gap: 14px; }
@media (max-width: 900px) { .pp-body { grid-template-columns: 1fr; } }
.pp-single, .pp-overview { border: 1px solid var(--border, #e5e7eb); border-radius: 8px; padding: 10px; background: var(--bg-card, #fff); }
.pp-section-title { font-weight: 600; font-size: 13px; margin-bottom: 8px; }
.pp-dim { font-weight: 400; color: var(--text-secondary, #6b7280); font-size: 11px; margin-left: 6px; }
.pp-canvas-wrap { position: relative; display: flex; justify-content: center; background: #161a22; border-radius: 6px; padding: 4px; }
.pp-canvas-wrap canvas { width: 220px; height: 220px; image-rendering: pixelated; }
.pp-empty { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; color: #ffb3b3; font-size: 13px; }
.pp-legend { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.pp-legend-item { font-size: 11px; padding: 2px 6px; border-radius: 4px; background: #f3f4f6; color: #374151; }
.pp-legend-item.off { opacity: 0.55; text-decoration: line-through; }
.pp-legend-item.missing { background: #fee2e2; color: #b91c1c; font-weight: 600; }
.pp-approx { margin-top: 8px; font-size: 11px; color: #b45309; background: #fffbeb; border: 1px dashed #f59e0b; border-radius: 4px; padding: 4px 6px; }
.pp-tabs { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-bottom: 8px; }
.pp-hint { font-size: 11px; color: var(--text-secondary, #6b7280); margin-left: auto; }
.pp-grid-8 { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
.pp-cell { position: relative; border: 1px solid var(--border, #dcdfe6); border-radius: 6px; padding: 4px; background: var(--bg-card, #fff); cursor: pointer; display: flex; flex-direction: column; align-items: center; gap: 2px; }
.pp-cell canvas { width: 100%; max-width: 128px; height: auto; aspect-ratio: 1 / 1; image-rendering: pixelated; border-radius: 4px; }
.pp-cell.selected { border-color: #409eff; box-shadow: 0 0 0 1px #409eff inset; }
.pp-cell.missing { border-color: #e05a5a; background: #fff1f1; }
.pp-cell-label { font-size: 11px; color: #374151; }
.pp-cell-missing { font-size: 10px; color: #b91c1c; font-weight: 600; }
.pp-matrix { display: grid; grid-template-columns: 64px repeat(8, minmax(0, 1fr)); gap: 4px; align-items: stretch; }
.pp-matrix-corner, .pp-matrix-h, .pp-matrix-rowlabel { font-size: 10px; color: var(--text-secondary, #6b7280); display: flex; align-items: center; justify-content: center; text-align: center; }
.pp-matrix-rowlabel { justify-content: flex-end; padding-right: 4px; }
.pp-cell-mini { padding: 2px; }
.pp-cell-mini canvas { max-width: 72px; }
.pp-mini-missing { position: absolute; right: 2px; top: 2px; background: #e05a5a; color: #fff; font-size: 10px; line-height: 1; border-radius: 50%; width: 14px; height: 14px; display: flex; align-items: center; justify-content: center; font-weight: 700; }
.pp-overview-note { margin-top: 8px; font-size: 11px; color: var(--text-secondary, #6b7280); }
</style>
