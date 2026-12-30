<template>
  <div class="qg-root">
    <div class="qg-bar">
      <el-tag size="small">任务 {{ layout.nodes.length }}</el-tag>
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
    </div>

    <div ref="viewport" class="qg-viewport" @scroll="onScroll">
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
              :class="['qg-edge', 'qg-edge--' + e.kind]"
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
              'is-missing-npc': n.missingNpc.length > 0,
            }]"
            :style="{ left: n.x + 'px', top: n.y + 'px', width: NODE_W + 'px', height: NODE_H + 'px' }"
            :title="`${n.quest.title || n.key}（${n.key}）`"
            @click="$emit('open', n.key)"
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
// 契约（§4.6）：props quests / issues / npcNames / highlightKey；emit open(key)。
import { computed, ref, watch } from 'vue';
import { layoutQuestGraph, NODE_W, NODE_H } from '../lib/questGraph.js';

const props = defineProps({
  quests: { type: Array, default: () => [] },
  issues: { type: Array, default: () => [] },
  npcNames: { type: [Object, Array, Set], default: () => ({}) },
  highlightKey: { type: String, default: '' },
});
defineEmits(['open']);

const viewport = ref(null);
const scale = ref(1);
const layout = computed(() => layoutQuestGraph(props.quests, props.issues, props.npcNames));
const stageW = computed(() => Math.round(layout.value.width * scale.value));
const stageH = computed(() => Math.round(layout.value.height * scale.value));
const posByKey = computed(() => new Map(layout.value.nodes.map((n) => [n.key, n])));

const rootsCount = computed(() => new Set(layout.value.nodes.map((n) => n.root)).size);
const edgesCount = computed(() => layout.value.edges.length);
const missingCount = computed(() => layout.value.edges.filter((e) => e.kind === 'missing').length);
const cycleCount = computed(() => layout.value.nodes.filter((n) => n.inCycle).length);
const retiredCount = computed(() => layout.value.nodes.filter((n) => n.quest && n.quest.retired).length);

function npcName(id) {
  if (!id) return '';
  const v = props.npcNames instanceof Set ? null : (props.npcNames && props.npcNames[String(id)]);
  return v || (props.npcNames instanceof Set && props.npcNames.has(String(id)) ? String(id) : '');
}

function edgePath(e) {
  const from = posByKey.value.get(e.from)
    || layout.value.ghosts.find((g) => g.key === e.from);
  const to = posByKey.value.get(e.to);
  if (!from || !to) return '';
  const x1 = from.x + NODE_W;
  const y1 = from.y + NODE_H / 2;
  const x2 = to.x;
  const y2 = to.y + NODE_H / 2;
  const dx = Math.max(40, Math.abs(x2 - x1) * 0.45);
  if (x2 <= x1) {
    // 成环 / 回边：绕到节点下方再折回
    const bendY = Math.max(y1, y2) + NODE_H / 2 + 18;
    return `M ${x1} ${y1} C ${x1 + 60} ${y1} ${x1 + 60} ${bendY} ${(x1 + x2) / 2} ${bendY} S ${x2 - 60} ${y2} ${x2} ${y2}`;
  }
  return `M ${x1} ${y1} C ${x1 + dx} ${y1} ${x2 - dx} ${y2} ${x2} ${y2}`;
}

function zoomIn() { scale.value = Math.min(1.5, Number((scale.value + 0.1).toFixed(2))); }
function zoomOut() { scale.value = Math.max(0.35, Number((scale.value - 0.1).toFixed(2))); }
function resetZoom() { scale.value = 1; }
function fit() {
  const el = viewport.value;
  if (!el) return;
  const w = el.clientWidth - 24;
  scale.value = Math.max(0.35, Math.min(1, Number((w / layout.value.width).toFixed(2))));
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
defineExpose({ focus, fit, resetZoom });

watch(() => props.highlightKey, (k) => { if (k) focus(k); }, { immediate: true });
function onScroll() { /* 滚动位置由容器自身保持，弹窗关闭后不重置 */ }
</script>

<style scoped>
.qg-root { display: flex; flex-direction: column; height: calc(100vh - 205px); min-height: 420px; border: 1px solid var(--border); border-radius: 8px; background: var(--bg-card); overflow: hidden; }
.qg-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 8px 12px; border-bottom: 1px solid var(--border); background: var(--bg-secondary); }
.qg-spacer { margin-left: auto; }
.qg-legend { display: inline-flex; align-items: center; gap: 4px; color: var(--text-secondary); font-size: 12px; }
.lg { display: inline-block; width: 14px; height: 0; border-top: 2px solid var(--text-secondary); margin-left: 6px; vertical-align: middle; }
.lg-missing, .lg-cycle { border-top-style: dashed; border-top-color: var(--danger); }
.lg-npc { width: 8px; height: 8px; border: 0; border-radius: 50%; background: var(--danger); }
.qg-viewport { flex: 1; min-height: 0; overflow: auto; position: relative; }
.qg-stage { position: relative; }
.qg-scaled { position: relative; transform-origin: 0 0; }
.qg-svg { position: absolute; left: 0; top: 0; overflow: visible; pointer-events: none; }
.qg-edge { fill: none; stroke: var(--text-secondary); stroke-width: 1.6; opacity: 0.75; }
.qg-edge--missing { stroke: var(--danger); stroke-width: 1.8; stroke-dasharray: 6 4; opacity: 1; }
.qg-edge--cycle { stroke: var(--danger); stroke-width: 2; opacity: 1; }
.qg-node { position: absolute; display: flex; flex-direction: column; text-align: left; padding: 6px 9px; border: 1px solid var(--border); border-radius: 7px; background: var(--bg-tertiary); color: var(--text-primary); cursor: pointer; font-size: 12px; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.06); }
.qg-node:hover { border-color: var(--accent); box-shadow: 0 2px 8px rgba(0, 0, 0, 0.12); }
.qg-node.is-retired { border-style: dashed; opacity: 0.6; }
.qg-node.is-cycle { border-color: var(--danger); border-width: 2px; }
.qg-node.is-highlight { outline: 2px solid var(--accent); outline-offset: 2px; }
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
