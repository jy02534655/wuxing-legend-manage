<template>
  <div class="qg-root">
    <div class="qg-bar">
      <el-tag size="small">任务 {{ layout.nodes.length }}<template v-if="focusKey"> / 全部 {{ props.quests.length }}</template></el-tag>
      <el-tag size="small" type="info">泳道 {{ rootsCount }}</el-tag>
      <el-tag size="small" type="info">前置边 {{ edgesCount }}</el-tag>
      <el-tag size="small" :type="missingCount ? 'danger' : 'success'">断链 {{ missingCount }}</el-tag>
      <el-tag size="small" :type="cycleCount ? 'danger' : 'success'">成环 {{ cycleCount }}</el-tag>
      <el-tag size="small" type="warning">停用 {{ retiredCount }}</el-tag>
      <span class="qg-legend">
        <i class="lg lg-normal" />前置
        <i class="lg lg-missing" />断链幽灵
        <i class="lg lg-cycle" />成环
        <i class="lg lg-npc" />未找到 NPC
      </span>
      <span class="qg-spacer" />
      <el-button-group size="small">
        <el-button @click="zoomOut">－</el-button>
        <el-button @click="resetZoom">{{ Math.round(scale * 100) }}%</el-button>
        <el-button @click="zoomIn">＋</el-button>
        <el-button @click="fit">适应窗口</el-button>
      </el-button-group>
      <el-button size="small" type="primary" plain @click="exportSvg">导出 SVG</el-button>
    </div>

    <div class="qg-bar qg-filters">
      <span class="qg-filter-label">筛选</span>
      <el-select v-model="filters.chapter" size="small" clearable placeholder="章节" style="width: 118px">
        <el-option v-for="c in chapterOptions" :key="c" :label="c" :value="c" />
      </el-select>
      <span class="qg-filter-label">等级</span>
      <el-input-number v-model="filters.minLevel" size="small" :controls="false" :min="0" placeholder="最低" style="width: 78px" />
      <span class="qg-dash">–</span>
      <el-input-number v-model="filters.maxLevel" size="small" :controls="false" :min="0" placeholder="最高" style="width: 78px" />
      <el-select v-model="filters.giver" size="small" filterable clearable placeholder="发布 NPC" style="width: 190px">
        <el-option v-for="n in giverOptions" :key="n.id" :label="n.label" :value="n.id" />
      </el-select>
      <el-select v-model="filters.anomaly" size="small" clearable placeholder="异常状态" style="width: 112px">
        <el-option label="断链" value="missing" />
        <el-option label="成环" value="cycle" />
        <el-option label="停用" value="retired" />
        <el-option label="任意异常" value="any" />
      </el-select>
      <el-button v-if="isFiltered" size="small" link type="primary" @click="clearFilters">清空筛选（命中 {{ activeKeys.size }}）</el-button>
      <span v-if="focusKey" class="qg-focus">
        聚焦：{{ focusKey }}（前置链 + 后续链，{{ layout.nodes.length }} 节点 / {{ layout.edges.length }} 边）
        <el-button link type="primary" size="small" @click="exitFocus">退出聚焦</el-button>
      </span>
      <span v-if="!isFiltered && !focusKey" class="qg-hint">滚轮缩放 · 空白处拖拽平移 · 双击节点聚焦子图</span>
    </div>

    <div
      ref="viewport"
      class="qg-viewport"
      :class="{ 'is-panning': pan.active }"
      @scroll="onScroll"
      @wheel.prevent="onWheel"
      @mousedown="onPanStart"
    >
      <div class="qg-stage" :style="{ width: stageW + 'px', height: stageH + 'px' }">
        <div class="qg-scaled" :style="{ width: layout.width + 'px', height: layout.height + 'px', transform: `scale(${scale})` }">
          <svg class="qg-svg" :width="layout.width" :height="layout.height" :viewBox="`0 0 ${layout.width} ${layout.height}`">
            <defs>
              <marker id="qg-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--text-secondary)" />
              </marker>
              <marker id="qg-arrow-danger" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--danger)" />
              </marker>
            </defs>
            <path
              v-for="(e, i) in layout.edges"
              :key="i"
              :d="edgePath(e)"
              :class="['qg-edge', 'qg-edge--' + e.kind, { 'is-dim': edgeDim(e) }]"
              :marker-end="e.kind === 'normal' ? 'url(#qg-arrow)' : 'url(#qg-arrow-danger)'"
            />
          </svg>

          <button
            v-for="n in layout.nodes"
            :key="n.key"
            type="button"
            :class="['qg-node', {
              'is-retired': !!n.quest && n.quest.retired,
              'is-cycle': !!n.inCycle,
              'is-highlight': highlightKey === n.key,
              'is-focus': focusKey === n.key,
              'is-dimmed': isFiltered && !activeKeys.has(n.key),
              'is-missing-npc': n.missingNpc.length > 0,
            }]"
            :style="{ left: n.x + 'px', top: n.y + 'px', width: NODE_W + 'px', height: NODE_H + 'px' }"
            :title="`${n.quest.title || n.key}（${n.key}）· 单击打开 · 双击聚焦子图`"
            @click="$emit('open', n.key)"
            @dblclick.stop="focusSubgraph(n.key)"
          >
            <div class="qn-title">{{ n.quest.title || n.key }}</div>
            <div class="qn-meta">
              <span class="qn-id">{{ n.key }}</span>
              <span v-if="n.quest.min_level !== null && n.quest.min_level !== undefined">Lv{{ n.quest.min_level }}<template v-if="n.quest.max_level">–{{ n.quest.max_level }}</template></span>
              <span v-if="n.inCycle" class="qn-flag danger">成环</span>
              <span v-if="n.quest.retired" class="qn-flag warn">停用</span>
              <span v-if="n.quest.repeatable" class="qn-flag">可重复</span>
            </div>
            <div class="qn-npc">
              <template v-if="n.missingNpc.length">
                <span v-for="id in n.missingNpc" :key="id" class="qn-err">未找到 NPC：{{ id }}</span>
              </template>
              <template v-else>
                <span v-if="npcName(n.quest.giver_npc)">发布：{{ npcName(n.quest.giver_npc) }}</span>
              </template>
            </div>
            <div class="qn-foot">
              <span>目标 {{ n.quest.objective_count ?? 0 }}</span>
              <span>{{ n.quest.reward?.gold ?? 0 }} 金 / {{ n.quest.reward?.xp ?? 0 }} 经验</span>
            </div>
          </button>

          <div
            v-for="g in layout.ghosts"
            :key="'ghost:' + g.key"
            class="qg-ghost"
            :style="{ left: g.x + 'px', top: g.y + 'px', width: NODE_W + 'px', height: NODE_H + 'px' }"
          >
            <div class="qn-title danger">缺失：{{ g.key }}</div>
            <div class="qn-meta">前置任务不存在（断链）</div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
// QuestGraph — SVG 边 + 绝对定位 HTML 节点；断链红虚线幽灵、成环红边、retired 虚线降透明、缺失 NPC 标红。
// P2（AB-PLAN-27 / I-1）：章节/等级/发布 NPC/异常筛选与高亮、滚轮缩放+空白拖拽、双击聚焦子图（前置链+后续链）、离线导出当前视图 SVG。
// 契约（§4.6）：props quests / issues / npcNames / highlightKey；emit open(key)。
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import {
  layoutQuestGraph, NODE_W, NODE_H,
  filterQuestKeys, buildQuestSubgraph, buildGraphExportSvg, questIssueFlags, questEdgePath, questChapterLabel,
} from '../lib/questGraph.js';

const props = defineProps({
  quests: { type: Array, default: () => [] },
  issues: { type: Array, default: () => [] },
  npcNames: { type: [Object, Array, Set], default: () => ({}) },
  highlightKey: { type: String, default: '' },
});
defineEmits(['open']);

const viewport = ref(null);
const scale = ref(1);
const focusKey = ref('');
const filters = reactive({ chapter: '', minLevel: null, maxLevel: null, giver: '', anomaly: '' });

const baseLayout = computed(() => layoutQuestGraph(props.quests, props.issues, props.npcNames));
const issueFlags = computed(() => questIssueFlags(props.quests, props.issues));
const activeKeys = computed(() => new Set(filterQuestKeys(props.quests, props.issues, filters)));
const isFiltered = computed(() => {
  const f = filters;
  const hasLevel = (v) => v !== null && v !== undefined && v !== '';
  return !!(String(f.chapter || '').trim() || hasLevel(f.minLevel) || hasLevel(f.maxLevel)
    || String(f.giver || '').trim() || String(f.anomaly || '').trim());
});
const focusSub = computed(() => buildQuestSubgraph(props.quests, props.issues, focusKey.value));
const layout = computed(() => {
  if (focusKey.value) return layoutQuestGraph(focusSub.value.quests, focusSub.value.issues, props.npcNames);
  return baseLayout.value;
});
const stageW = computed(() => Math.round(layout.value.width * scale.value));
const stageH = computed(() => Math.round(layout.value.height * scale.value));
const posByKey = computed(() => new Map(layout.value.nodes.map((n) => [n.key, n])));

const chapterOptions = computed(() => {
  const set = new Set((props.quests || []).map((q) => questChapterLabel(q)));
  return [...set].sort((a, b) => {
    const na = Number((a.match(/\d+/) || [])[0] ?? 1e9);
    const nb = Number((b.match(/\d+/) || [])[0] ?? 1e9);
    return na - nb || a.localeCompare(b, 'zh-CN');
  });
});
const giverOptions = computed(() => {
  const ids = [...new Set((props.quests || []).map((q) => String(q.giver_npc || '')).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'zh-CN'));
  return ids.map((id) => ({ id, label: npcName(id) ? `${npcName(id)}（${id}）` : id }));
});

const rootsCount = computed(() => new Set(layout.value.nodes.map((n) => n.root)).size);
const edgesCount = computed(() => layout.value.edges.length);
const missingCount = computed(() => layout.value.edges.filter((e) => e.kind === 'missing').length);
const cycleCount = computed(() => layout.value.nodes.filter((n) => n.inCycle).length);
const retiredCount = computed(() => layout.value.nodes.filter((n) => n.quest && n.quest.retired).length);

function npcName(id) {
  if (!id) return '';
  const v = props.npcNames instanceof Set ? null : (props.npcNames && props.npcNames[String(id)]);
  if (v) return v;
  if (Array.isArray(props.npcNames)) {
    const hit = props.npcNames.find((x) => String(x) === String(id));
    return hit ? String(hit) : '';
  }
  return (props.npcNames instanceof Set && props.npcNames.has(String(id))) ? String(id) : '';
}

function edgePath(e) {
  return questEdgePath(e, posByKey.value, layout.value.ghosts);
}
function edgeDim(e) {
  return isFiltered.value && !(activeKeys.value.has(e.from) && activeKeys.value.has(e.to));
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

const pan = reactive({ active: false, x: 0, y: 0, left: 0, top: 0 });
function onPanStart(e) {
  if (e.button !== 0) return;
  const t = e.target;
  if (t && typeof t.closest === 'function' && (t.closest('.qg-node') || t.closest('button') || t.closest('.el-select'))) return;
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
onBeforeUnmount(() => { window.removeEventListener('mousemove', onPanMove); window.removeEventListener('mouseup', onPanEnd); });

function clearFilters() {
  filters.chapter = '';
  filters.minLevel = null;
  filters.maxLevel = null;
  filters.giver = '';
  filters.anomaly = '';
}
function focusSubgraph(key) {
  if (!key) return;
  focusKey.value = String(key);
  clearFilters();
  nextTick(() => {
    if (viewport.value) viewport.value.scrollTo({ left: 0, top: 0 });
    focus(key);
  });
}
function exitFocus() { focusKey.value = ''; }

function exportSvg() {
  const svg = buildGraphExportSvg(layout.value, {
    activeKeys: isFiltered.value ? activeKeys.value : null,
    highlightKey: props.highlightKey,
    title: `任务连线图（${layout.value.nodes.length} 节点 / ${layout.value.edges.length} 边）`,
  });
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  a.href = url;
  a.download = `quest-graph-${focusKey.value || 'all'}-${stamp}.svg`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  ElMessage.success('已导出当前视图 SVG');
}

function focus(key) {
  const n = posByKey.value.get(key);
  const el = viewport.value;
  if (!n || !el) return;
  el.scrollTo({
    left: Math.max(0, n.x * scale.value - el.clientWidth / 2 + NODE_W * scale.value / 2),
    top: Math.max(0, n.y * scale.value - el.clientHeight / 2 + NODE_H * scale.value / 2),
    behavior: 'smooth',
  });
}
defineExpose({ focus, fit, resetZoom, focusSubgraph, exitFocus, exportSvg });

watch(() => props.highlightKey, (k) => { if (k) focus(k); }, { immediate: true });
watch(() => props.quests, (list) => {
  if (focusKey.value && !(list || []).some((q) => String(q.biz_key ?? q.quest_id ?? '') === focusKey.value)) focusKey.value = '';
});
watch(layout, () => { /* 布局变化后保持当前缩放比例，滚动位置由容器自身保持 */ });
function onScroll() { /* 滚动位置由容器自身保持，弹窗关闭后不重置 */ }
</script>

<style scoped>
.qg-root { display: flex; flex-direction: column; height: calc(100vh - 205px); min-height: 420px; border: 1px solid var(--border); border-radius: 8px; background: var(--bg-card); overflow: hidden; }
.qg-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 8px 12px; border-bottom: 1px solid var(--border); background: var(--bg-secondary); }
.qg-filters { background: var(--bg-card); font-size: 12px; }
.qg-filter-label { color: var(--text-secondary); font-size: 12px; }
.qg-dash { color: var(--text-secondary); }
.qg-hint { color: var(--text-secondary); font-size: 12px; margin-left: auto; }
.qg-focus { color: var(--warning); font-size: 12px; margin-left: auto; }
.qg-spacer { margin-left: auto; }
.qg-legend { display: inline-flex; align-items: center; gap: 4px; color: var(--text-secondary); font-size: 12px; }
.lg { display: inline-block; width: 14px; height: 0; border-top: 2px solid var(--text-secondary); margin-left: 6px; vertical-align: middle; }
.lg-missing, .lg-cycle { border-top-style: dashed; border-top-color: var(--danger); }
.lg-npc { width: 8px; height: 8px; border: 0; border-radius: 50%; background: var(--danger); }
.qg-viewport { flex: 1; min-height: 0; overflow: auto; position: relative; cursor: grab; }
.qg-viewport.is-panning { cursor: grabbing; user-select: none; }
.qg-stage { position: relative; }
.qg-scaled { position: relative; transform-origin: 0 0; }
.qg-svg { position: absolute; left: 0; top: 0; overflow: visible; pointer-events: none; }
.qg-edge { fill: none; stroke: var(--text-secondary); stroke-width: 1.6; opacity: 0.75; }
.qg-edge.is-dim { opacity: 0.15; }
.qg-edge--missing { stroke: var(--danger); stroke-width: 1.8; stroke-dasharray: 6 4; opacity: 1; }
.qg-edge--cycle { stroke: var(--danger); stroke-width: 2; opacity: 1; }
.qg-node { position: absolute; display: flex; flex-direction: column; text-align: left; padding: 6px 9px; border: 1px solid var(--border); border-radius: 7px; background: var(--bg-tertiary); color: var(--text-primary); cursor: pointer; font-size: 12px; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.06); }
.qg-node:hover { border-color: var(--accent); box-shadow: 0 2px 8px rgba(0, 0, 0, 0.12); }
.qg-node.is-retired { border-style: dashed; opacity: 0.6; }
.qg-node.is-cycle { border-color: var(--danger); border-width: 2px; }
.qg-node.is-highlight { outline: 2px solid var(--accent); outline-offset: 2px; }
.qg-node.is-focus { outline: 2px solid var(--warning); outline-offset: 2px; }
.qg-node.is-dimmed { opacity: 0.25; filter: grayscale(0.6); }
.qn-title { font-weight: 600; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.qn-title.danger, .qn-err { color: var(--danger); }
.qn-meta { display: flex; gap: 5px; align-items: center; flex-wrap: wrap; color: var(--text-secondary); font-size: 11px; margin-top: 2px; }
.qn-id { font-family: Consolas, monospace; }
.qn-flag { padding: 0 4px; border-radius: 3px; background: var(--bg-secondary); }
.qn-flag.danger { color: var(--danger); }
.qn-flag.warn { color: var(--warning); }
.qn-npc { font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-top: 2px; }
.qn-err { font-weight: 600; }
.qn-foot { display: flex; gap: 8px; margin-top: auto; font-size: 11px; color: var(--text-secondary); }
.qg-ghost { position: absolute; border: 2px dashed var(--danger); border-radius: 7px; padding: 6px 9px; background: var(--bg-tertiary); font-size: 12px; pointer-events: none; }
</style>
