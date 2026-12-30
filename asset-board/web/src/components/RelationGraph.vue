<template>
  <div class="rg-root">
    <div class="rg-bar">
      <el-tag size="small">资产 {{ layout.nodes.length }}<template v-if="isScoped"> / 全部 {{ normalized.nodes.length }}</template></el-tag>
      <el-tag size="small" type="info">边 {{ layout.edges.length }}</el-tag>
      <el-tag size="small" type="info">分类 {{ categoryOptions.length }}</el-tag>
      <el-tag size="small" :type="isolatedCount ? 'warning' : 'info'">孤立 {{ isolatedCount }}</el-tag>
      <el-tag size="small" :type="brokenCount ? 'danger' : 'success'">断链 {{ brokenCount }}</el-tag>
      <el-tag size="small" :type="cycleCount ? 'danger' : 'success'">成环 {{ cycleCount }}</el-tag>
      <el-tag v-if="normalized.source === 'refs'" size="small" type="warning" effect="plain">降级：单资产 refs</el-tag>
      <span class="rg-legend">
        <i class="lg lg-normal" />引用
        <i class="lg lg-cycle" />成环
        <i class="lg lg-missing" />断链
        <i class="lg lg-isolated" />孤立
      </span>
      <span class="rg-spacer" />
      <el-button-group size="small">
        <el-button data-rg-action="zoom-out" @click="zoomOut">－</el-button>
        <el-button data-rg-action="reset-zoom" @click="resetZoom">{{ Math.round(scale * 100) }}%</el-button>
        <el-button data-rg-action="zoom-in" @click="zoomIn">＋</el-button>
        <el-button data-rg-action="fit" @click="fit">适应窗口</el-button>
      </el-button-group>
      <el-button size="small" type="primary" plain data-rg-action="export-svg" @click="exportSvg">导出 SVG</el-button>
    </div>

    <div class="rg-bar rg-filters">
      <span class="rg-filter-label">筛选</span>
      <el-select v-model="filters.category" size="small" clearable placeholder="分类" style="width: 140px">
        <el-option v-for="c in categoryOptions" :key="c.key" :label="c.label" :value="c.key" />
      </el-select>
      <span class="rg-filter-label">深度</span>
      <el-select v-model="egoDepth" size="small" :disabled="!egoRoot" placeholder="聚焦深度" style="width: 104px">
        <el-option v-for="d in depthOptions" :key="d" :label="`${d} 层`" :value="d" />
      </el-select>
      <el-checkbox v-model="filters.isolated" size="small">孤立</el-checkbox>
      <el-checkbox v-model="filters.broken" size="small">断链</el-checkbox>
      <el-checkbox v-model="filters.cycle" size="small">成环</el-checkbox>
      <el-input v-model="filters.q" size="small" clearable placeholder="名称 / biz_key / id" style="width: 168px" />
      <el-button v-if="isFiltered || egoRoot" size="small" link type="primary" @click="clearAll">{{ egoRoot ? '退出聚焦并清空筛选' : '清空筛选' }}</el-button>
      <span v-if="egoRoot" class="rg-focus">
        聚焦：{{ nodeLabelById(egoRoot) }}（{{ egoDepth }} 层邻域，{{ layout.nodes.length }} 节点 / {{ layout.edges.length }} 边）
        <el-button link type="primary" size="small" @click="exitFocus">退出聚焦</el-button>
      </span>
      <span v-if="locateKey && !nodePathExists" class="rg-missing-locate">?id={{ locateKey }} 不在当前视图（可能受筛选/数量上限截断）</span>
      <span v-if="!isFiltered && !egoRoot" class="rg-hint">滚轮缩放 · 空白处拖拽平移 · 双击节点聚焦子图 · 单击节点/连线查看</span>
    </div>

    <div
      ref="viewport"
      class="rg-viewport"
      :class="{ 'is-panning': pan.active }"
      @wheel.prevent="onWheel"
      @mousedown="onPanStart"
      @scroll="onScroll"
    >
      <div class="rg-stage" :style="{ width: stageW + 'px', height: stageH + 'px' }">
        <div class="rg-scaled" :style="{ width: layout.width + 'px', height: layout.height + 'px', transform: `scale(${scale})` }">
          <svg
            class="rg-svg"
            :width="layout.width"
            :height="layout.height"
            :viewBox="`0 0 ${layout.width} ${layout.height}`"
            role="img"
            aria-label="引用关系图"
          >
            <defs>
              <marker id="rg-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--text-secondary)" />
              </marker>
              <marker id="rg-arrow-danger" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--danger)" />
              </marker>
              <marker id="rg-arrow-cycle" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--danger)" />
              </marker>
            </defs>
            <g class="rg-edges">
              <path
                v-for="(e, i) in layout.edges"
                :key="'e-' + i + '-' + edgeKey(e)"
                :d="edgePath(e)"
                :class="['rg-edge', 'rg-edge--' + e.kind, { 'is-highlight': edgeHighlight(e), 'is-selected': selectedEdgeKey === edgeKey(e) }]"
                :marker-end="markerOf(e)"
                @click.stop="onEdgeClick(e)"
              />
            </g>
            <g class="rg-nodes">
              <g
                v-for="n in layout.nodes"
                :key="n.id"
                :class="['rg-node', {
                  'is-cycle': n.in_cycle,
                  'is-broken': !!n.broken && !n.in_cycle,
                  'is-isolated': !!n.isolated,
                  'is-highlight': locateKey === n.id,
                  'is-selected': selectedKey === n.id,
                }]"
                :data-node="n.id"
                :data-category="n.category"
                :transform="`translate(${n.x},${n.y})`"
                @click.stop="onNodeClick(n)"
                @dblclick.stop="focusSubgraph(n.id)"
              >
                <rect class="rg-box" :width="NODE_W" :height="NODE_H" rx="7" />
                <rect class="rg-accent" x="0" y="0" width="4" :height="NODE_H" rx="2" :fill="categoryColor(n.category)" />
                <text x="11" y="20" class="rg-name">{{ clip(n.name || n.biz_key || n.id, 18) }}</text>
                <text x="11" y="36" class="rg-meta">{{ clip(`${n.category} · ${n.biz_key || n.id}`, 24) }}</text>
                <text x="11" y="48" :class="['rg-flags', { danger: n.in_cycle || n.broken }]">{{ flagLabel(n) }}</text>
              </g>
              <g
                v-for="g in layout.ghosts"
                :key="g.key"
                class="rg-node rg-ghost"
                :transform="`translate(${g.x},${g.y})`"
              >
                <rect class="rg-ghost-box" :width="NODE_W" :height="NODE_H" rx="7" />
                <text x="11" y="20" class="rg-ghost-title">断链目标</text>
                <text x="11" y="36" class="rg-meta">{{ clip(`${g.category || '?'} · ${g.label || g.biz_key || ''}`, 24) }}</text>
                <text x="11" y="48" class="rg-flags danger">missing reference</text>
              </g>
            </g>
          </svg>
        </div>
      </div>
    </div>

    <div v-if="!layout.nodes.length && !layout.ghosts.length" class="rg-empty">
      <span>{{ props.loading ? '加载中…' : (isFiltered || egoRoot ? '当前筛选/聚焦下没有节点' : '暂无可展示的引用关系') }}</span>
      <el-button v-if="isFiltered || egoRoot" size="small" link type="primary" @click="clearAll">清空筛选</el-button>
    </div>
  </div>
</template>

<script setup>
// RelationGraph — SVG 节点/边引用拓扑图（AB-PLAN-95 / AB-REQ-99 / A201）
// 筛选（分类/异常/关键词/聚焦深度）、缩放、聚焦、?id= 定位、SVG 导出、断链/成环高亮；风格对齐 QuestGraph.vue。
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import {
  NODE_W, NODE_H, MAX_DEPTH, categoryColor,
  normalizeRelationGraph, filterRelationGraph, buildEgoSubgraph,
  layoutRelationGraph, relationPositions, relationEdgePath, buildRelationGraphExportSvg,
} from '../lib/relationGraph.js';

const props = defineProps({
  graph: { type: Object, default: () => ({}) },
  focusId: { type: String, default: '' },
  loading: { type: Boolean, default: false },
});
const emit = defineEmits(['select', 'select-edge']);

const viewport = ref(null);
const scale = ref(1);
const egoRoot = ref('');
const egoDepth = ref(2);
const locateKey = ref('');
const selectedKey = ref('');
const selectedEdgeKey = ref('');
const filters = reactive({ category: '', isolated: false, broken: false, cycle: false, q: '' });
const depthOptions = Array.from({ length: MAX_DEPTH }, (_, i) => i + 1);

const normalized = computed(() => normalizeRelationGraph(props.graph || {}));
const egoGraph = computed(() => (egoRoot.value
  ? buildEgoSubgraph(normalized.value, egoRoot.value, egoDepth.value)
  : normalized.value));
const viewGraph = computed(() => filterRelationGraph(egoGraph.value, filters));
const layout = computed(() => layoutRelationGraph(viewGraph.value));
const posByKey = computed(() => relationPositions(layout.value));
const stageW = computed(() => Math.round(layout.value.width * scale.value));
const stageH = computed(() => Math.round(layout.value.height * scale.value));

const isFiltered = computed(() => !!(String(filters.category || '').trim() || filters.isolated || filters.broken || filters.cycle || String(filters.q || '').trim()));
const isScoped = computed(() => !!egoRoot.value || isFiltered.value || layout.value.nodes.length !== normalized.value.nodes.length);
const isolatedCount = computed(() => viewGraph.value.isolated.length);
const brokenCount = computed(() => viewGraph.value.broken.length);
const cycleCount = computed(() => viewGraph.value.nodes.filter((n) => n.in_cycle).length);
const nodePathExists = computed(() => !!locateKey.value && (normalized.value.nodes.some((n) => n.id === locateKey.value)
  || layout.value.nodes.some((n) => n.id === locateKey.value)));

const categoryOptions = computed(() => {
  const counts = new Map();
  for (const n of normalized.value.nodes) counts.set(n.category, (counts.get(n.category) || 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([key, count]) => ({ key, label: `${key}（${count}）` }));
});

function clip(v, max) {
  const s = String(v ?? '');
  return s.length > max ? s.slice(0, Math.max(1, max - 1)) + '…' : s;
}
function edgeKey(e) {
  return `${e.from}>${e.to}>${e.relation || ''}`;
}
function markerOf(e) {
  if (e.kind === 'broken') return 'url(#rg-arrow-danger)';
  if (e.kind === 'cycle') return 'url(#rg-arrow-cycle)';
  return 'url(#rg-arrow)';
}
function edgePath(e) {
  return relationEdgePath(e, posByKey.value);
}
function edgeHighlight(e) {
  return !!locateKey.value && (e.from === locateKey.value || e.to === locateKey.value);
}
function flagLabel(n) {
  const flags = [];
  if (n.broken) flags.push('断链');
  if (n.in_cycle) flags.push('成环');
  if (n.isolated) flags.push('孤立');
  return flags.length ? flags.join(' / ') : `入${n.in_degree} 出${n.out_degree}`;
}
function nodeLabelById(id) {
  const n = normalized.value.nodes.find((x) => x.id === id);
  if (!n) return String(id || '');
  return n.name ? `${n.name}（${n.category}·${n.biz_key}）` : `${n.category}·${n.biz_key}`;
}

function onNodeClick(n) {
  selectedKey.value = n.id;
  selectedEdgeKey.value = '';
  emit('select', n);
}
function onEdgeClick(e) {
  selectedEdgeKey.value = edgeKey(e);
  selectedKey.value = '';
  emit('select-edge', e);
}

function clearFilters() {
  filters.category = '';
  filters.isolated = false;
  filters.broken = false;
  filters.cycle = false;
  filters.q = '';
}
function clearAll() {
  clearFilters();
  egoRoot.value = '';
}
function focusSubgraph(key) {
  if (!key) return;
  egoRoot.value = String(key);
  clearFilters();
  selectedKey.value = String(key);
  nextTick(() => {
    if (viewport.value) viewport.value.scrollTo({ left: 0, top: 0 });
    focus(key);
  });
}
function exitFocus() {
  egoRoot.value = '';
}

function applyScale(next, clientX, clientY) {
  const clamped = Math.max(0.35, Math.min(1.5, Number(Number(next).toFixed(2))));
  const el = viewport.value;
  if (!el) { scale.value = clamped; return; }
  const rect = el.getBoundingClientRect();
  const cx = clientX ?? (rect.left + el.clientWidth / 2);
  const cy = clientY ?? (rect.top + el.clientHeight / 2);
  const wx = (el.scrollLeft + (cx - rect.left)) / scale.value;
  const wy = (el.scrollTop + (cy - rect.top)) / scale.value;
  scale.value = clamped;
  nextTick(() => {
    if (!viewport.value) return;
    viewport.value.scrollLeft = Math.max(0, wx * scale.value - (cx - rect.left));
    viewport.value.scrollTop = Math.max(0, wy * scale.value - (cy - rect.top));
  });
}
function zoomIn() { applyScale(scale.value + 0.1); }
function zoomOut() { applyScale(scale.value - 0.1); }
function resetZoom() { applyScale(1); }
function fit() {
  const el = viewport.value;
  if (!el) return;
  const w = el.clientWidth - 24;
  const h = el.clientHeight - 24;
  const s = Math.min(w / layout.value.width, h / layout.value.height);
  scale.value = Math.max(0.35, Math.min(1, Number((Number.isFinite(s) ? s : 1).toFixed(2))));
  nextTick(() => { if (viewport.value) viewport.value.scrollTo({ left: 0, top: 0 }); });
}
function onWheel(e) {
  applyScale(scale.value + (e.deltaY < 0 ? 0.1 : -0.1), e.clientX, e.clientY);
}
function focus(key) {
  const n = posByKey.value.get(String(key));
  const el = viewport.value;
  if (!n || !el) return;
  el.scrollTo({
    left: Math.max(0, n.x * scale.value - el.clientWidth / 2 + (NODE_W * scale.value) / 2),
    top: Math.max(0, n.y * scale.value - el.clientHeight / 2 + (NODE_H * scale.value) / 2),
    behavior: 'smooth',
  });
}
function applyLocate(id) {
  const key = String(id || '').trim();
  if (!key) return;
  locateKey.value = key;
  selectedKey.value = key;
  nextTick(() => focus(key));
}

const pan = reactive({ active: false, x: 0, y: 0, left: 0, top: 0 });
function onPanStart(e) {
  if (e.button !== 0) return;
  const t = e.target;
  if (t && typeof t.closest === 'function' && (t.closest('.rg-node') || t.closest('.rg-edge') || t.closest('button') || t.closest('.el-select') || t.closest('.el-input'))) return;
  const el = viewport.value;
  if (!el) return;
  pan.active = true;
  pan.x = e.clientX;
  pan.y = e.clientY;
  pan.left = el.scrollLeft;
  pan.top = el.scrollTop;
  window.addEventListener('mousemove', onPanMove);
  window.addEventListener('mouseup', onPanEnd);
}
function onPanMove(e) {
  if (!pan.active || !viewport.value) return;
  viewport.value.scrollLeft = pan.left - (e.clientX - pan.x);
  viewport.value.scrollTop = pan.top - (e.clientY - pan.y);
}
function onPanEnd() {
  pan.active = false;
  window.removeEventListener('mousemove', onPanMove);
  window.removeEventListener('mouseup', onPanEnd);
}
onBeforeUnmount(() => {
  window.removeEventListener('mousemove', onPanMove);
  window.removeEventListener('mouseup', onPanEnd);
});
function onScroll() { /* 保持当前滚动位置 */ }

function exportSvg() {
  const svg = buildRelationGraphExportSvg(layout.value, {
    title: `引用关系图（${layout.value.nodes.length} 资产 / ${layout.value.edges.length} 边）`,
    highlightId: locateKey.value,
  });
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  a.href = url;
  a.download = `relation-graph-${egoRoot.value || 'all'}-${stamp}.svg`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  ElMessage.success('已导出当前视图 SVG');
}

onMounted(() => applyLocate(props.focusId));
watch(() => props.focusId, (v) => applyLocate(v));
watch(() => props.graph, () => {
  if (egoRoot.value && !normalized.value.nodes.some((n) => n.id === egoRoot.value)) egoRoot.value = '';
  if (locateKey.value && normalized.value.nodes.some((n) => n.id === locateKey.value)) applyLocate(locateKey.value);
});

defineExpose({
  focus, fit, zoomIn, zoomOut, resetZoom, focusSubgraph, exitFocus, exportSvg,
  setLocate: applyLocate, getLayout: () => layout.value, getViewGraph: () => viewGraph.value,
});
</script>

<style scoped>
.rg-root { display: flex; flex-direction: column; height: calc(100vh - 205px); min-height: 460px; border: 1px solid var(--border); border-radius: 8px; background: var(--bg-card); overflow: hidden; position: relative; }
.rg-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 8px 12px; border-bottom: 1px solid var(--border); background: var(--bg-secondary); }
.rg-filters { background: var(--bg-card); font-size: 12px; }
.rg-filter-label { color: var(--text-secondary); font-size: 12px; }
.rg-hint { color: var(--text-secondary); font-size: 12px; margin-left: auto; }
.rg-focus { color: var(--warning); font-size: 12px; margin-left: auto; }
.rg-missing-locate { color: var(--danger); font-size: 12px; margin-left: auto; }
.rg-spacer { margin-left: auto; }
.rg-legend { display: inline-flex; align-items: center; gap: 4px; color: var(--text-secondary); font-size: 12px; }
.lg { display: inline-block; width: 14px; height: 0; border-top: 2px solid var(--text-secondary); margin-left: 6px; vertical-align: middle; }
.lg-cycle, .lg-missing { border-top-style: dashed; border-top-color: var(--danger); }
.lg-isolated { border-top-color: var(--warning); }
.rg-viewport { flex: 1; min-height: 0; overflow: auto; position: relative; cursor: grab; }
.rg-viewport.is-panning { cursor: grabbing; user-select: none; }
.rg-stage { position: relative; }
.rg-scaled { position: relative; transform-origin: 0 0; }
.rg-svg { display: block; overflow: visible; }
.rg-edge { fill: none; stroke: var(--text-secondary); stroke-width: 1.5; opacity: 0.75; pointer-events: stroke; cursor: pointer; }
.rg-edge--cycle { stroke: var(--danger); stroke-width: 2; opacity: 1; }
.rg-edge--broken { stroke: var(--danger); stroke-width: 1.8; stroke-dasharray: 6 4; opacity: 1; pointer-events: none; }
.rg-edge.is-highlight { stroke: var(--accent); stroke-width: 2.2; opacity: 1; }
.rg-edge.is-selected { stroke: var(--warning); stroke-width: 2.4; opacity: 1; }
.rg-node { cursor: pointer; }
.rg-box { fill: var(--bg-tertiary); stroke: var(--border); stroke-width: 1.2; }
.rg-node:hover .rg-box { stroke: var(--accent); }
.rg-node.is-cycle .rg-box { stroke: var(--danger); stroke-width: 2; stroke-dasharray: 5 3; }
.rg-node.is-broken .rg-box { stroke: var(--danger); stroke-width: 1.8; }
.rg-node.is-isolated .rg-box { stroke: var(--warning); }
.rg-node.is-highlight .rg-box { stroke: var(--accent); stroke-width: 2.6; }
.rg-node.is-selected .rg-box { stroke: var(--warning); stroke-width: 2.6; }
.rg-name { font-size: 12px; font-weight: 600; fill: var(--text-primary); }
.rg-meta { font-size: 10px; fill: var(--text-secondary); font-family: Consolas, monospace; }
.rg-flags { font-size: 9.5px; fill: var(--text-secondary); }
.rg-flags.danger { fill: var(--danger); font-weight: 600; }
.rg-ghost-box { fill: var(--bg-tertiary); stroke: var(--danger); stroke-width: 1.4; stroke-dasharray: 6 4; }
.rg-ghost-title { font-size: 11px; font-weight: 600; fill: var(--danger); }
.rg-empty { position: absolute; left: 0; right: 0; bottom: 16px; display: flex; justify-content: center; align-items: center; gap: 8px; color: var(--text-secondary); font-size: 12px; pointer-events: none; }
.rg-empty .el-button { pointer-events: auto; }
</style>