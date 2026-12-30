<template>
  <div class="player-board">
    <div class="pb-head">
      <div>
        <h2>角色模型 · 八面图扫视</h2>
        <p class="pb-sub">快速浏览三职业 × 男女 × 四层 × 9 动作 × 8 方向；缺帧/缺层一眼高亮，缺素材显式占位。</p>
      </div>
      <div class="pb-head-actions">
        <el-button size="small" :loading="loading" @click="load">刷新扫视</el-button>
      </div>
    </div>

    <el-alert
      v-if="error"
      type="error"
      :closable="false"
      show-icon
      style="margin-bottom: 12px"
      :title="`角色目录加载失败：${error}`"
      description="无法获取 /api/player/catalog 或 /api/player/check 数据，预览区保持占位，不伪造角色素材。"
    />

    <el-card shadow="never" class="pb-bar">
      <div class="pb-bar-row">
        <div class="pb-group">
          <span class="pb-label">职业</span>
          <el-button
            v-for="c in CLASS_ORDER"
            :key="c"
            size="small"
            :type="cls === c ? 'primary' : 'default'"
            :data-class="c"
            @click="setClass(c)"
          >{{ CLASS_LABELS[c] || c }}（{{ c }}）</el-button>
        </div>
        <div class="pb-group">
          <span class="pb-label">性别</span>
          <el-button
            v-for="s in SEX_ORDER"
            :key="s"
            size="small"
            :type="sex === s ? 'primary' : 'default'"
            :data-sex="s"
            @click="sex = s"
          >{{ SEX_LABELS[s] || s }}（{{ s }}）</el-button>
        </div>
        <div class="pb-group">
          <span class="pb-label">显示图层</span>
          <el-checkbox v-for="l in LAYER_ORDER" :key="l" v-model="layers[l]" :data-layer-toggle="l">
            {{ LAYER_LABELS[l] || l }}
          </el-checkbox>
        </div>
      </div>
      <div class="pb-bar-row pb-shapes">
        <span class="pb-label">分层 shape</span>
        <label v-for="l in LAYER_ORDER" :key="'shape-' + l" class="pb-shape-field">
          <span>{{ LAYER_LABELS[l] || l }}</span>
          <select
            :value="shapes[l]"
            :disabled="!shapeOptions[l] || !shapeOptions[l].length"
            :data-shape-layer="l"
            @change="onShapeChange(l, $event)"
          >
            <option v-if="!shapeOptions[l] || !shapeOptions[l].length" :value="shapes[l]">无可用 shape</option>
            <option v-for="s in (shapeOptions[l] || [])" :key="s" :value="s">#{{ s }}</option>
          </select>
        </label>
        <span class="pb-hint">偏移来源：*_variants.json layer_offsets</span>
      </div>
    </el-card>

    <div class="pb-layout" v-loading="loading">
      <div class="pb-main">
        <el-card shadow="never">
          <PlayerPreview
            :class="cls"
            :sex="sex"
            :layers="layers"
            :action="action"
            :dir="dir"
            :frame="frame"
            :playing="playing"
            :catalog="catalog"
            :shapes="shapes"
            @update:class="onClassFromPreview"
            @update:sex="sex = $event"
            @update:action="onActionChange"
            @update:dir="dir = $event"
            @update:frame="frame = $event"
            @update:playing="playing = $event"
            @issue-select="onPreviewIssue"
          />
        </el-card>
      </div>

      <aside class="pb-glance">
        <el-card shadow="never">
          <template #header>
            <div class="pb-glance-head">
              <b>一眼扫视 · 异常摘要</b>
              <el-tag size="small" :type="glance.hasMissing ? 'danger' : 'success'" data-role="glance-state">
                {{ glance.hasMissing ? `${glance.stats.total} 处异常` : '无异常' }}
              </el-tag>
            </div>
          </template>

          <div v-if="!catalog && !loading" class="pb-empty">暂无目录数据，请先刷新。</div>
          <template v-else>
            <div class="pb-summary-text" data-role="glance-summary">{{ glance.summaryText }}</div>
            <div class="pb-approx" data-approx="1">{{ APPROX_NOTE }}</div>

            <div class="pb-stats">
              <div class="pb-stat" :class="{ bad: glance.stats.missing_layer > 0 }">
                <div class="num">{{ glance.stats.missing_layer }}</div><div class="lbl">缺层</div>
              </div>
              <div class="pb-stat" :class="{ bad: glance.stats.missing_action > 0 }">
                <div class="num">{{ glance.stats.missing_action }}</div><div class="lbl">缺动作</div>
              </div>
              <div class="pb-stat" :class="{ bad: glance.stats.missing_dir > 0 }">
                <div class="num">{{ glance.stats.missing_dir }}</div><div class="lbl">缺方向</div>
              </div>
              <div class="pb-stat" :class="{ bad: glance.stats.missing_frame > 0 }">
                <div class="num">{{ glance.stats.missing_frame }}</div><div class="lbl">缺帧</div>
              </div>
              <div class="pb-stat" :class="{ bad: glance.stats.size_mismatch > 0 }">
                <div class="num">{{ glance.stats.size_mismatch }}</div><div class="lbl">尺寸</div>
              </div>
            </div>

            <div class="pb-layer-status">
              <div
                v-for="l in glance.layers"
                :key="'ls-' + l.layer"
                class="pb-layer-chip"
                :class="{ missing: l.missing || l.issues > 0 }"
                :data-layer-status="l.layer"
              >
                {{ l.label }}：{{ l.present === false ? '缺层/无目录' : '已找到' }}
                <template v-if="l.issues > 0">（{{ l.issues }} 处）</template>
              </div>
            </div>

            <div v-if="glance.empty" class="pb-ok">当前角色/性别未发现缺层、缺动作、缺方向、缺帧或尺寸异常。</div>
            <div v-else class="pb-groups">
              <div v-for="g in glance.groups" :key="g.code" class="pb-group-card">
                <div class="pb-group-title">{{ g.label }}（{{ g.count }}）</div>
                <button
                  v-for="(it, idx) in g.items.slice(0, 60)"
                  :key="g.code + '-' + idx"
                  type="button"
                  class="pb-issue"
                  :data-issue-code="it.code"
                  @click="jumpToIssue(it)"
                >
                  <span class="pb-issue-msg">{{ it.message || it.path }}</span>
                  <span class="pb-issue-jump">{{ jumpText(it.jump) }}</span>
                </button>
                <div v-if="g.items.length > 60" class="pb-more">仅显示前 60 条，共 {{ g.items.length }} 条</div>
              </div>
            </div>
          </template>
        </el-card>
      </aside>
    </div>
  </div>
</template>

<script setup>
// PlayerBoard.vue — /player 角色模型与八面图浏览页（AB-PLAN-90 / BV-3 / A196）
// 组合角色选择器 + PlayerPreview + 一眼扫视异常摘要；数据来自 C 已交付 /api/player/catalog 与 /api/player/check。
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { api, qs } from '../api.js';
import PlayerPreview from '../components/PlayerPreview.vue';
import { ariaLiveAnnounce } from '../lib/a11yFocus.js';
import {
  APPROX_NOTE,
  ACTION_ORDER,
  CLASS_ORDER,
  CLASS_LABELS,
  SEX_ORDER,
  SEX_LABELS,
  LAYER_ORDER,
  LAYER_LABELS,
  normalizeFacing,
  normalizeState,
  buildBoardIndex,
  buildGlanceReport,
  defaultShapes as pickDefaultShapes,
  shapeChoices as computeShapeChoices,
} from '../lib/playerBoardModel.js';

const cls = ref('warrior');
const sex = ref('male');
const action = ref('idle');
const dir = ref('down');
const frame = ref(0);
const playing = ref(false);
const layers = reactive({ body: true, cloth: true, helmet: true, weapon: true });
const shapes = reactive({ body: '0', cloth: '0', helmet: '0', weapon: '0' });
const catalog = ref(null);
const check = ref(null);
const loading = ref(false);
const error = ref('');
const focusedLayer = ref('');

const board = computed(() => (catalog.value ? buildBoardIndex(catalog.value) : null));
const shapeOptions = computed(() => (board.value
  ? computeShapeChoices(board.value, { class: cls.value, sex: sex.value })
  : { body: [], cloth: [], helmet: [], weapon: [] }));
const currentState = computed(() => ({
  class: cls.value,
  sex: sex.value,
  action: action.value,
  dir: dir.value,
  frame: frame.value,
  playing: playing.value,
  layers: { ...layers },
  shapes: { ...shapes },
}));
const glance = computed(() => buildGlanceReport({
  catalog: catalog.value,
  board: board.value,
  check: check.value,
  state: currentState.value,
}));

function assignShapes(next) {
  for (const l of LAYER_ORDER) shapes[l] = next[l] || '0';
}

async function load() {
  loading.value = true;
  error.value = '';
  try {
    const params = { class: cls.value, sex: sex.value };
    const [cat, chk] = await Promise.all([
      api('/player/catalog' + qs(params)),
      api('/player/check' + qs(params)),
    ]);
    catalog.value = cat;
    check.value = chk;
    const b = buildBoardIndex(cat);
    const normalized = normalizeState({
      class: cls.value,
      sex: sex.value,
      action: action.value,
      dir: dir.value,
      frame: frame.value,
      layers: { ...layers },
      shapes: { ...shapes },
    }, b);
    if (!b.classes.some((c) => c.class === cls.value && c.sex === sex.value)) {
      const dShapes = pickDefaultShapes(b, { class: cls.value, sex: sex.value });
      assignShapes(dShapes);
    } else if (!board.value) {
      assignShapes(pickDefaultShapes(b, { class: cls.value, sex: sex.value }));
    } else {
      const dShapes = pickDefaultShapes(b, { class: cls.value, sex: sex.value });
      for (const l of LAYER_ORDER) {
        const opts = b.classes.find((c) => c.class === cls.value && c.sex === sex.value)
          ?.layers.find((x) => x.layer === l)?.shapes.map((s) => String(s.shape)) || [];
        if (opts.length && !opts.includes(String(shapes[l]))) {
          shapes[l] = opts.includes(String(dShapes[l])) ? String(dShapes[l]) : opts[0];
        }
      }
    }
    dir.value = normalized.dir;
    frame.value = 0;
    playing.value = false;
    ariaLiveAnnounce(`角色目录已加载：${catalog.value?.classes?.length || 0} 个职业组合`);
  } catch (e) {
    error.value = e && e.message ? e.message : String(e);
    catalog.value = null;
    check.value = null;
    ariaLiveAnnounce('角色目录加载失败：' + (e && e.message ? e.message : String(e)));
  } finally {
    loading.value = false;
  }
}

function setClass(next) {
  if (cls.value === next) return;
  cls.value = next;
}

function onClassFromPreview(next) {
  if (next && next !== cls.value) setClass(next);
}

function onActionChange(next) {
  action.value = next;
  frame.value = 0;
}

function onShapeChange(layer, ev) {
  shapes[layer] = String(ev.target.value);
  frame.value = 0;
}

function onPreviewIssue(payload) {
  focusedLayer.value = payload && payload.missingLayers && payload.missingLayers[0] ? payload.missingLayers[0] : '';
}

function jumpText(jump) {
  const parts = [];
  if (jump.layer) parts.push(`层:${LAYER_LABELS[jump.layer] || jump.layer}`);
  if (jump.shape !== undefined) parts.push(`shape#${jump.shape}`);
  if (jump.action) parts.push(jump.action);
  if (jump.dir) parts.push(jump.dir);
  if (jump.frame !== undefined) parts.push(`帧${jump.frame}`);
  return parts.join(' / ') || '定位';
}

function jumpToIssue(item) {
  const j = (item && item.jump) || {};
  playing.value = false;
  if (j.action && ACTION_ORDER.includes(j.action)) action.value = j.action;
  const facing = j.dir ? normalizeFacing(j.dir) : '';
  if (facing) dir.value = facing;
  if (j.frame !== undefined && Number.isFinite(Number(j.frame))) frame.value = Math.max(0, Number(j.frame));
  if (j.layer) {
    focusedLayer.value = j.layer;
    if (LAYER_ORDER.includes(j.layer)) layers[j.layer] = true;
    if (j.shape !== undefined && j.shape !== null && String(j.shape) !== '') {
      shapes[j.layer] = String(j.shape);
    }
  }
}

watch([cls, sex], ([c, s], [oldC, oldS]) => {
  if (c === oldC && s === oldS) return;
  action.value = 'idle';
  dir.value = 'down';
  frame.value = 0;
  playing.value = false;
  if (board.value) assignShapes(pickDefaultShapes(board.value, { class: c, sex: s }));
  load();
});

onMounted(load);
</script>

<style scoped>
.player-board { display: flex; flex-direction: column; gap: 12px; }
.pb-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
.pb-head h2 { margin: 0 0 4px; font-size: 18px; }
.pb-sub { margin: 0; font-size: 12px; color: var(--text-secondary, #6b7280); }
.pb-bar :deep(.el-card__body) { padding: 10px 12px; }
.pb-bar-row { display: flex; flex-wrap: wrap; align-items: center; gap: 14px; }
.pb-bar-row + .pb-bar-row { margin-top: 8px; padding-top: 8px; border-top: 1px dashed var(--border, #e5e7eb); }
.pb-group { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.pb-label { font-size: 12px; color: var(--text-secondary, #6b7280); }
.pb-shape-field { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; color: var(--text-secondary, #6b7280); }
.pb-shape-field select { border: 1px solid var(--border, #dcdfe6); border-radius: 4px; padding: 2px 6px; background: var(--bg-card, #fff); color: var(--text-primary, #303133); }
.pb-hint { font-size: 11px; color: var(--text-secondary, #6b7280); margin-left: auto; }
.pb-layout { display: grid; grid-template-columns: minmax(0, 1fr) 360px; gap: 12px; align-items: start; }
@media (max-width: 1180px) { .pb-layout { grid-template-columns: 1fr; } }
.pb-glance-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.pb-summary-text { font-size: 12px; color: var(--text-primary, #303133); margin-bottom: 6px; line-height: 1.5; }
.pb-approx { font-size: 11px; color: #b45309; background: #fffbeb; border: 1px dashed #f59e0b; border-radius: 4px; padding: 4px 6px; margin-bottom: 8px; }
.pb-stats { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 6px; margin-bottom: 8px; }
.pb-stat { border: 1px solid var(--border, #e5e7eb); border-radius: 6px; padding: 6px 4px; text-align: center; }
.pb-stat .num { font-size: 16px; font-weight: 700; }
.pb-stat .lbl { font-size: 11px; color: var(--text-secondary, #6b7280); }
.pb-stat.bad { border-color: #f08a8a; background: #fff1f1; }
.pb-stat.bad .num { color: #c0392b; }
.pb-layer-status { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px; }
.pb-layer-chip { font-size: 11px; padding: 2px 6px; border-radius: 4px; background: #f3f4f6; color: #374151; }
.pb-layer-chip.missing { background: #fee2e2; color: #b91c1c; font-weight: 600; }
.pb-ok { font-size: 12px; color: #15803d; background: #f0fdf4; border: 1px solid #86efac; border-radius: 6px; padding: 8px; }
.pb-empty { font-size: 12px; color: var(--text-secondary, #6b7280); }
.pb-groups { display: flex; flex-direction: column; gap: 8px; max-height: 520px; overflow: auto; }
.pb-group-card { border: 1px solid var(--border, #e5e7eb); border-radius: 6px; padding: 6px; }
.pb-group-title { font-size: 12px; font-weight: 600; margin-bottom: 4px; }
.pb-issue { display: flex; justify-content: space-between; align-items: center; gap: 8px; width: 100%; text-align: left; border: 0; background: #fff7f7; border-radius: 4px; padding: 4px 6px; margin-bottom: 4px; cursor: pointer; font-size: 11px; color: #7f1d1d; }
.pb-issue:hover { background: #fee2e2; }
.pb-issue-msg { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pb-issue-jump { flex: 0 0 auto; color: #1d4ed8; }
.pb-more { font-size: 11px; color: var(--text-secondary, #6b7280); }
</style>
