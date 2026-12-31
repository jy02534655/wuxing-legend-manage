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
      <el-button size="small" :type="editing ? 'warning' : 'default'" plain data-qg-action="toggle-edit" @click="toggleEdit">{{ editing ? '退出编辑' : '编辑模式' }}</el-button>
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
      <span v-if="!isFiltered && !focusKey && !editing" class="qg-hint">滚轮缩放 · 空白处拖拽平移 · 双击节点聚焦子图</span>
      <span v-if="editing" class="qg-hint">编辑模式：点击连线选中前置边可增删/改依赖（自环/成环即时拦截）；点击节点打开快捷编辑面板</span>
    </div>

    <!-- 编辑模式：依赖边变更（增/删/改）与结构化变更集预览 -->
    <div v-if="editing" class="qg-bar qg-edit-bar" data-qg-edit="edge-editor">
      <el-tag size="small" type="warning" effect="plain">待保存变更集</el-tag>
      <el-tag size="small" :type="patch.add_edges.length ? 'success' : 'info'">add_edges {{ patch.add_edges.length }}</el-tag>
      <el-tag size="small" :type="patch.remove_edges.length ? 'danger' : 'info'">remove_edges {{ patch.remove_edges.length }}</el-tag>
      <template v-if="selectedEdge">
        <span class="qg-edit-sep">已选前置边：</span>
        <el-tag size="small" type="info">{{ selectedEdge.from }} → {{ selectedEdge.to }}</el-tag>
        <span class="qg-filter-label">改依赖</span>
        <el-select v-model="editDraft.from" size="small" filterable placeholder="前置任务" style="width: 178px">
          <el-option v-for="k in questKeyOptions" :key="k" :label="questOptionLabel(k)" :value="k" />
        </el-select>
        <span class="qg-dash">→</span>
        <el-select v-model="editDraft.to" size="small" filterable placeholder="目标任务" style="width: 178px">
          <el-option v-for="k in questKeyOptions" :key="k" :label="questOptionLabel(k)" :value="k" />
        </el-select>
        <el-button size="small" type="primary" @click="applyEdgeEdit">应用修改</el-button>
        <el-button size="small" type="danger" plain @click="removeSelectedEdge">删除依赖</el-button>
        <el-button size="small" link @click="clearSelectedEdge">取消选择</el-button>
      </template>
      <template v-else>
        <span class="qg-edit-sep">新增前置边</span>
        <el-select v-model="newEdge.from" size="small" filterable placeholder="前置任务" style="width: 178px">
          <el-option v-for="k in questKeyOptions" :key="'nf-' + k" :label="questOptionLabel(k)" :value="k" />
        </el-select>
        <span class="qg-dash">→</span>
        <el-select v-model="newEdge.to" size="small" filterable placeholder="目标任务" style="width: 178px">
          <el-option v-for="k in questKeyOptions" :key="'nt-' + k" :label="questOptionLabel(k)" :value="k" />
        </el-select>
        <el-button size="small" type="primary" @click="addNewEdge">添加依赖</el-button>
        <span class="qg-filter-label">或点击图中任意连线进行修改/删除</span>
      </template>
      <span v-if="editError" class="qg-edit-err" role="alert">{{ editError }}</span>
    </div>

    <div
      ref="viewport"
      class="qg-viewport"
      :class="{ 'is-panning': pan.active }"
      @scroll="onScroll"
      @wheel.prevent="onWheel"
      @mousedown="onPanStart"
    >
      <div class="qg-stage" :style="{ width: stageW + 'px', height: stageH + 'px' }" @click="onStageClick">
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
              :class="['qg-edge', 'qg-edge--' + e.kind, { 'is-dim': edgeDim(e), 'is-selected': isSelectedEdge(e) }]"
              :marker-end="e.kind === 'normal' ? 'url(#qg-arrow)' : 'url(#qg-arrow-danger)'"
            />
            <template v-if="editing">
              <path
                v-for="(e, i) in layout.edges"
                :key="'hit-' + i"
                :d="edgePath(e)"
                :class="['qg-edge-hit', { 'is-selected': isSelectedEdge(e) }]"
                :data-edge="e.from + '->' + e.to"
                @click.stop="onEdgeClick(e)"
              />
            </template>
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
              'is-edit-selected': editing && selectedNodeKey === n.key,
            }]"
            :style="{ left: n.x + 'px', top: n.y + 'px', width: NODE_W + 'px', height: NODE_H + 'px' }"
            :title="editing ? `${n.quest.title || n.key}（${n.key}）· 单击编辑台词/目标/奖励/NPC · 双击聚焦子图` : `${n.quest.title || n.key}（${n.key}）· 单击打开 · 双击聚焦子图`"
            @click="onNodeClick(n.key)"
            @dblclick.stop="focusSubgraph(n.key)"
            @contextmenu.prevent.stop="onNodeContext($event, n.key)"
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

  <!-- P3-1：节点右键菜单 -->
  <div
    v-if="ctxMenu.visible"
    class="qg-ctx-menu"
    :style="{ left: ctxMenu.x + 'px', top: ctxMenu.y + 'px' }"
    @click.stop
  >
    <div class="qg-ctx-item" @click="ctxEditDialogue">编辑台词</div>
    <div class="qg-ctx-item" @click="ctxEditPrereq">改前置</div>
    <div class="qg-ctx-item" @click="ctxCopyQuest">复制为新任务</div>
  </div>
</template>

<script>
// QuestGraph 纯逻辑（不依赖 Vue / DOM）：依赖边变更集与成环/自环拦截（AB-PLAN-88 / BT-1 / A194）
// 边方向：{ from: 前置任务, to: 目标任务 }，表示「to 依赖 from」（即 to.prerequisites 含 from）。
// 结构化变更集：{ add_edges: [{from,to}], remove_edges: [{from,to}] }；相对原始 quests 计算，可复算、可消重。
// 说明：本块不含 import，测试可直接以 data: URL 作为 ES 模块 import（与 card_shell.test.mjs 同模式）。

function qgQuestKey(q) {
  return String((q && (q.biz_key ?? q.quest_id)) ?? '');
}
function qgPrereqsOf(q) {
  return q && Array.isArray(q.prerequisites) ? q.prerequisites.map(String) : [];
}
function qgEdgeId(e) {
  return `${String(e && e.from)}${'\u0000'}${String(e && e.to)}`;
}

/** 规范化边列表：去重 + 按 from/to 排序 */
export function normalizeQuestEdgeList(edges = []) {
  const map = new Map();
  for (const e of (Array.isArray(edges) ? edges : [])) {
    if (!e || e.from === undefined || e.to === undefined) continue;
    const from = String(e.from);
    const to = String(e.to);
    if (!from || !to) continue;
    map.set(qgEdgeId({ from, to }), { from, to });
  }
  return [...map.values()].sort((a, b) => a.to.localeCompare(b.to, 'zh-CN') || a.from.localeCompare(b.from, 'zh-CN'));
}

/** 从任务列表提取基线边（兼容缺失前置/成环前置，全部保留） */
export function questBaseEdges(quests = []) {
  const out = [];
  for (const q of (Array.isArray(quests) ? quests : [])) {
    const to = qgQuestKey(q);
    if (!to) continue;
    for (const p of qgPrereqsOf(q)) out.push({ from: p, to });
  }
  return normalizeQuestEdgeList(out);
}

/** 对基线边应用变更集（先删后加，结果规范化） */
export function applyQuestEdgePatch(baseEdges = [], patch = {}) {
  const base = normalizeQuestEdgeList(baseEdges);
  const remove = new Set(((patch && patch.remove_edges) || []).map((e) => qgEdgeId(e)));
  const add = ((patch && patch.add_edges) || []).map((e) => ({ from: String(e.from), to: String(e.to) }));
  return normalizeQuestEdgeList([...base.filter((e) => !remove.has(qgEdgeId(e))), ...add]);
}

/** 计算 nextEdges 相对 baseEdges 的变更集 */
export function diffQuestEdges(baseEdges = [], nextEdges = []) {
  const base = normalizeQuestEdgeList(baseEdges);
  const next = normalizeQuestEdgeList(nextEdges);
  const baseSet = new Set(base.map((e) => qgEdgeId(e)));
  const nextSet = new Set(next.map((e) => qgEdgeId(e)));
  return {
    add_edges: next.filter((e) => !baseSet.has(qgEdgeId(e))),
    remove_edges: base.filter((e) => !nextSet.has(qgEdgeId(e))),
  };
}

/** 沿「前置」方向找 from 到 to 的路径（edges: P→X 表示 X 的前置含 P）；返回 [from, …, to] 或 null */
export function findQuestPrereqPath(edges = [], from = '', to = '') {
  const start = String(from);
  const goal = String(to);
  if (!start || !goal) return null;
  const preOf = new Map();
  for (const e of normalizeQuestEdgeList(edges)) {
    if (!preOf.has(e.to)) preOf.set(e.to, []);
    preOf.get(e.to).push(e.from);
  }
  const seen = new Set();
  const dfs = (node, path) => {
    if (node === goal) return path;
    if (seen.has(node)) return null;
    seen.add(node);
    for (const p of (preOf.get(node) || [])) {
      const hit = dfs(p, [...path, p]);
      if (hit) return hit;
    }
    return null;
  };
  return dfs(start, [start]);
}

function qgIsKnownQuest(quests, key) {
  return (Array.isArray(quests) ? quests : []).some((q) => qgQuestKey(q) === String(key));
}

/**
 * 校验并应用单条依赖边操作（即时拦截自环/成环/重复/不存在）。
 * change:
 *   { op: 'add', edge: { from, to } }
 *   { op: 'remove', edge: { from, to } }
 *   { op: 'replace', from: { from, to }, to: { from, to } }   // 改依赖：删旧边 + 加新边
 * 返回 { ok:true, edges, patch } 或 { ok:false, code, message }（code: self_loop | cycle | duplicate | missing | not_found | invalid）
 */
export function applyQuestEdgeChange(quests = [], currentEdges = [], change = {}) {
  const base = questBaseEdges(quests);
  const cur = normalizeQuestEdgeList(currentEdges);
  const op = String((change && change.op) || '');
  const fail = (code, message) => ({ ok: false, code, message });
  if (!['add', 'remove', 'replace'].includes(op)) return fail('invalid', `不支持的依赖边操作：${op || '（空）'}`);

  let next = cur;
  if (op === 'remove') {
    const edge = change.edge || {};
    if (!next.some((e) => e.from === String(edge.from) && e.to === String(edge.to))) return fail('not_found', `依赖边不存在：${edge.from} → ${edge.to}`);
    next = next.filter((e) => !(e.from === String(edge.from) && e.to === String(edge.to)));
    return { ok: true, edges: normalizeQuestEdgeList(next), patch: diffQuestEdges(base, next) };
  }

  let oldEdge = null;
  if (op === 'replace') {
    oldEdge = change.from || {};
    const exists = next.some((e) => e.from === String(oldEdge.from) && e.to === String(oldEdge.to));
    if (!exists) return fail('not_found', `待修改的依赖边不存在：${oldEdge.from} → ${oldEdge.to}`);
  }
  const cand = (op === 'replace' ? change.to : change.edge) || {};
  const from = String(cand.from ?? '');
  const to = String(cand.to ?? '');
  if (!from || !to) return fail('invalid', '前置任务与目标任务都必须选择');
  if (from === to) return fail('self_loop', `任务不能把自己设为前置（自环）：${from}`);
  if (!qgIsKnownQuest(quests, from) || !qgIsKnownQuest(quests, to)) {
    const miss = !qgIsKnownQuest(quests, from) ? from : to;
    return fail('missing', `任务不存在：${miss}（不允许新增断链依赖）`);
  }
  // replace 时先移除旧边再校验新边（允许把断链幽灵前置改成真实任务/改指向）
  const work = op === 'replace'
    ? next.filter((e) => !(e.from === String(oldEdge.from) && e.to === String(oldEdge.to)))
    : next;
  if (work.some((e) => e.from === from && e.to === to)) return fail('duplicate', `该前置依赖已存在：${from} → ${to}`);
  // 成环检测：新边 from→to 表示 to 依赖 from；若 from 沿前置链已能到达 to，则加入后成环
  const cyclePath = findQuestPrereqPath(work, from, to);
  if (cyclePath) {
    const loop = [...cyclePath, from].join(' → ');
    return fail('cycle', `将形成循环依赖（已拦截）：${loop}`);
  }
  next = normalizeQuestEdgeList([...work, { from, to }]);
  return { ok: true, edges: next, patch: diffQuestEdges(base, next) };
}

/** 按有效边集重建任务列表副本（仅改 prerequisites，其它字段原样浅拷贝；不修改入参） */
export function questsWithEdges(quests = [], edges = []) {
  const norm = normalizeQuestEdgeList(edges);
  const byTo = new Map();
  for (const e of norm) {
    if (!byTo.has(e.to)) byTo.set(e.to, []);
    byTo.get(e.to).push(e.from);
  }
  return (Array.isArray(quests) ? quests : []).map((q) => {
    const key = qgQuestKey(q);
    return { ...q, prerequisites: byTo.has(key) ? [...byTo.get(key)] : [] };
  });
}

/** 由前端任务列表重建 issues（与 routes/quests.js chain 的 missing/cycle 同口径，供编辑实时高亮） */
export function deriveQuestIssues(quests = []) {
  const list = Array.isArray(quests) ? quests : [];
  const byKey = new Map(list.map((q) => [qgQuestKey(q), q]));
  const issues = [];
  for (const q of list) {
    const key = qgQuestKey(q);
    for (const p of qgPrereqsOf(q)) {
      if (!byKey.has(p)) issues.push({ code: 'missing', quest: key, target: p, message: `${key} 的前置任务 ${p} 不存在` });
    }
  }
  const state = new Map();
  const reported = new Set();
  const visit = (key, stack) => {
    if (state.get(key) === 2) return;
    if (state.get(key) === 1) {
      const cycle = stack.slice(stack.indexOf(key)).concat(key);
      const sig = [...new Set(cycle)].sort().join('|');
      if (!reported.has(sig)) {
        reported.add(sig);
        issues.push({ code: 'cycle', quest: key, cycle, message: `前置成环：${cycle.join(' → ')}` });
      }
      return;
    }
    state.set(key, 1);
    const q = byKey.get(key);
    for (const p of qgPrereqsOf(q)) if (byKey.has(p)) visit(p, [...stack, key]);
    state.set(key, 2);
  };
  for (const q of list) if (!state.has(qgQuestKey(q))) visit(qgQuestKey(q), []);
  return issues;
}
</script>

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
  // AB-PLAN-88 / BT：编辑模式回调（避免改动既有 defineEmits(['open']) 契约）
  patchListener: { type: Function, default: null },
  selectNodeListener: { type: Function, default: null },
});
const emit = defineEmits(['open']);

const viewport = ref(null);
const scale = ref(1);
const focusKey = ref('');
const filters = reactive({ chapter: '', minLevel: null, maxLevel: null, giver: '', anomaly: '' });

// ─── 编辑模式（默认关闭 = 只读浏览零回退） ───
const editing = ref(false);
const emptyPatch = () => ({ add_edges: [], remove_edges: [] });
const patch = ref(emptyPatch());
const selectedEdge = ref(null);
const editError = ref('');
const newEdge = reactive({ from: '', to: '' });
const editDraft = reactive({ from: '', to: '' });
const selectedNodeKey = ref('');
const baseEdges = computed(() => questBaseEdges(props.quests));
const effectiveEdges = computed(() => applyQuestEdgePatch(baseEdges.value, patch.value));
const hasPatch = computed(() => patch.value.add_edges.length > 0 || patch.value.remove_edges.length > 0);
const sourceQuests = computed(() => (editing.value && hasPatch.value ? questsWithEdges(props.quests, effectiveEdges.value) : props.quests));
const sourceIssues = computed(() => (editing.value ? deriveQuestIssues(sourceQuests.value) : props.issues));

const baseLayout = computed(() => layoutQuestGraph(sourceQuests.value, sourceIssues.value, props.npcNames));
const issueFlags = computed(() => questIssueFlags(sourceQuests.value, sourceIssues.value));
const activeKeys = computed(() => new Set(filterQuestKeys(sourceQuests.value, sourceIssues.value, filters)));
const isFiltered = computed(() => {
  const f = filters;
  const hasLevel = (v) => v !== null && v !== undefined && v !== '';
  return !!(String(f.chapter || '').trim() || hasLevel(f.minLevel) || hasLevel(f.maxLevel)
    || String(f.giver || '').trim() || String(f.anomaly || '').trim());
});
const focusSub = computed(() => buildQuestSubgraph(sourceQuests.value, sourceIssues.value, focusKey.value));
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

// ─── 依赖边编辑（AB-PLAN-88 / BT-1）：即时校验自环/成环，输出 { add_edges, remove_edges } ───
const questKeyOptions = computed(() => (props.quests || []).map((q) => String(q.biz_key ?? q.quest_id ?? '')).filter(Boolean).sort((a, b) => a.localeCompare(b, 'zh-CN')));
function questOptionLabel(key) {
  const q = (props.quests || []).find((x) => String(x.biz_key ?? x.quest_id ?? '') === String(key));
  return q ? `${q.title || key}（${key}）` : String(key);
}
function isSelectedEdge(e) {
  return !!selectedEdge.value && selectedEdge.value.from === e.from && selectedEdge.value.to === e.to;
}
function clearSelectedEdge() {
  selectedEdge.value = null;
  editError.value = '';
}
function onEdgeClick(e) {
  if (!editing.value) return;
  selectedEdge.value = { from: e.from, to: e.to };
  editDraft.from = e.from;
  editDraft.to = e.to;
  editError.value = '';
}
function commitPatch(nextPatch) {
  const norm = {
    add_edges: (nextPatch && nextPatch.add_edges ? nextPatch.add_edges : []).map((e) => ({ from: e.from, to: e.to })),
    remove_edges: (nextPatch && nextPatch.remove_edges ? nextPatch.remove_edges : []).map((e) => ({ from: e.from, to: e.to })),
  };
  patch.value = norm;
  if (typeof props.patchListener === 'function') props.patchListener({ add_edges: [...norm.add_edges], remove_edges: [...norm.remove_edges] });
}
function runEdgeChange(change) {
  const res = applyQuestEdgeChange(props.quests, effectiveEdges.value, change);
  if (!res.ok) {
    editError.value = res.message || '依赖边变更被拦截';
    ElMessage.warning(editError.value);
    return res;
  }
  editError.value = '';
  commitPatch(res.patch);
  return res;
}
function addNewEdge() {
  if (!newEdge.from || !newEdge.to) {
    editError.value = '请选择前置任务与目标任务';
    return;
  }
  const res = runEdgeChange({ op: 'add', edge: { from: newEdge.from, to: newEdge.to } });
  if (res.ok) {
    const added = { from: newEdge.from, to: newEdge.to };
    newEdge.from = '';
    newEdge.to = '';
    selectedEdge.value = null;
    ElMessage.success(`已加入待保存变更集：${added.from} → ${added.to}`);
  }
}
function applyEdgeEdit() {
  if (!selectedEdge.value) return;
  if (selectedEdge.value.from === editDraft.from && selectedEdge.value.to === editDraft.to) {
    editError.value = '依赖边未变化';
    return;
  }
  const res = runEdgeChange({ op: 'replace', from: { ...selectedEdge.value }, to: { from: editDraft.from, to: editDraft.to } });
  if (res.ok) {
    selectedEdge.value = { from: editDraft.from, to: editDraft.to };
    ElMessage.success('已修改依赖边（待保存草稿）');
  }
}
function removeSelectedEdge() {
  if (!selectedEdge.value) return;
  const res = runEdgeChange({ op: 'remove', edge: { ...selectedEdge.value } });
  if (res.ok) {
    selectedEdge.value = null;
    ElMessage.success('已标记删除该前置边（待保存草稿）');
  }
}
function toggleEdit() {
  if (!editing.value) {
    editing.value = true;
    editError.value = '';
    return;
  }
  editing.value = false;
  selectedEdge.value = null;
  selectedNodeKey.value = '';
  editError.value = '';
  newEdge.from = '';
  newEdge.to = '';
  if (hasPatch.value) {
    commitPatch(emptyPatch());
    ElMessage.info('已退出编辑模式，未保存的依赖边变更已清空');
  }
}
function resetEdgePatch() {
  selectedEdge.value = null;
  selectedNodeKey.value = '';
  editError.value = '';
  newEdge.from = '';
  newEdge.to = '';
  commitPatch(emptyPatch());
}
function getEdgePatch() {
  return { add_edges: patch.value.add_edges.map((e) => ({ ...e })), remove_edges: patch.value.remove_edges.map((e) => ({ ...e })) };
}
function onNodeClick(key) {
  if (editing.value && typeof props.selectNodeListener === 'function') {
    selectedNodeKey.value = String(key);
    props.selectNodeListener(String(key));
    return;
  }
  emit('open', key);
}

// P3-1：节点右键菜单
const ctxMenu = reactive({ visible: false, x: 0, y: 0, key: '' });
function onNodeContext(ev, key) {
  ctxMenu.visible = true;
  ctxMenu.x = ev.clientX;
  ctxMenu.y = ev.clientY;
  ctxMenu.key = String(key);
}
function closeCtxMenu() { ctxMenu.visible = false; }
function ctxEditDialogue() {
  closeCtxMenu();
  emit('open', ctxMenu.key);
}
function ctxEditPrereq() {
  closeCtxMenu();
  if (!editing.value) toggleEdit();
  selectedNodeKey.value = ctxMenu.key;
  if (typeof props.selectNodeListener === 'function') props.selectNodeListener(ctxMenu.key);
}
function ctxCopyQuest() {
  closeCtxMenu();
  emit('open', ctxMenu.key);
}

// 点击空白关闭右键菜单
function onStageClick() { closeCtxMenu(); }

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
defineExpose({ focus, fit, resetZoom, focusSubgraph, exitFocus, exportSvg, getEdgePatch, resetEdgePatch, toggleEdit });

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
/* AB-PLAN-88 / BT-1：编辑模式依赖边命中层与选中态（只在 editing 时渲染 .qg-edge-hit） */
.qg-edge.is-selected { stroke: var(--warning); stroke-width: 2.4; opacity: 1; }
.qg-edge-hit { fill: none; stroke: transparent; stroke-width: 14; pointer-events: stroke; cursor: pointer; }
.qg-edge-hit:hover { stroke: rgba(201, 162, 75, 0.35); }
.qg-edge-hit.is-selected { stroke: rgba(201, 162, 75, 0.55); }
.qg-edit-bar { background: var(--bg-card); }
.qg-edit-sep { color: var(--text-secondary); font-size: 12px; }
.qg-edit-err { color: var(--danger); font-size: 12px; font-weight: 600; }
.qg-node.is-edit-selected { outline: 2px solid var(--accent); outline-offset: 2px; }
/* P3-1：右键菜单 */
.qg-ctx-menu {
  position: fixed; z-index: 9999; min-width: 140px; padding: 4px 0;
  background: var(--bg-card); border: 1px solid var(--border-color); border-radius: 6px;
  box-shadow: 0 4px 12px rgba(0,0,0,0.15);
}
.qg-ctx-item { padding: 8px 16px; font-size: 13px; cursor: pointer; }
.qg-ctx-item:hover { background: var(--bg-tertiary); }
</style>
