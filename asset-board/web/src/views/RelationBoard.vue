<template>
  <div class="rb-root">
    <div class="rb-head">
      <div>
        <h2 class="rb-title">引用关系图</h2>
        <p class="rb-sub">全局引用拓扑（{{ source === 'refs' ? '单资产 refs 降级' : 'asset_relation + asset' }}）：按分类筛选、聚焦邻域、定位孤立资产 / 断链 / 成环；只读视图，不写入数据。</p>
      </div>
      <div class="rb-actions">
        <el-tag v-if="source === 'refs'" size="small" type="warning">降级数据源：refs</el-tag>
        <el-tag v-if="locateId" size="small" type="info">定位：{{ locateId }}</el-tag>
        <el-button size="small" :loading="loading" data-rb-action="reload" aria-label="刷新引用关系图" @click="load">刷新</el-button>
      </div>
    </div>

    <el-alert v-if="error" type="error" :title="error" show-icon :closable="false">
      <template #default>
        <el-button size="small" link type="primary" @click="load">重试</el-button>
      </template>
    </el-alert>
    <el-alert v-if="fallbackNote" type="warning" :title="fallbackNote" show-icon :closable="false" />
    <el-alert
      v-if="stats.truncated && stats.truncated.nodes"
      type="info"
      :title="`节点超出上限：当前展示 ${stats.returned} / ${stats.assets} 个资产；可用分类筛选或聚焦缩小范围。`"
      show-icon
      :closable="false"
    />

    <div class="rb-cards">
      <div class="rb-card"><span class="rb-card-label">资产</span><strong data-rb-stat="assets">{{ stats.assets }}</strong></div>
      <div class="rb-card"><span class="rb-card-label">有效边</span><strong data-rb-stat="edges">{{ stats.edges }}</strong></div>
      <div class="rb-card"><span class="rb-card-label">分类</span><strong data-rb-stat="categories">{{ stats.categories }}</strong></div>
      <div class="rb-card is-warn"><span class="rb-card-label">孤立资产</span><strong data-rb-stat="isolated">{{ stats.isolated }}</strong></div>
      <div class="rb-card" :class="{ 'is-danger': stats.broken > 0 }"><span class="rb-card-label">断链</span><strong data-rb-stat="broken">{{ stats.broken }}</strong></div>
      <div class="rb-card" :class="{ 'is-danger': stats.cycles > 0 }"><span class="rb-card-label">成环</span><strong data-rb-stat="cycles">{{ stats.cycles }}</strong></div>
    </div>

    <RelationGraph
      ref="graphRef"
      :graph="graph"
      :focus-id="locateId"
      :loading="loading"
      @select="onSelectNode"
      @select-edge="onSelectEdge"
    />

    <div v-if="selectedNode || selectedEdge" class="rb-selected" data-rb-selected="1">
      <template v-if="selectedNode">
        <span class="rb-selected-title">已选资产</span>
        <el-tag size="small">{{ selectedNode.category }}</el-tag>
        <span class="rb-selected-name">{{ selectedNode.name || selectedNode.biz_key }}</span>
        <code class="rb-code">{{ selectedNode.biz_key }}</code>
        <el-tag v-if="selectedNode.isolated" size="small" type="warning" effect="plain">孤立</el-tag>
        <el-tag v-if="selectedNode.broken" size="small" type="danger" effect="plain">断链</el-tag>
        <el-tag v-if="selectedNode.in_cycle" size="small" type="danger" effect="plain">成环</el-tag>
        <span class="rb-muted">入 {{ selectedNode.in_degree }} / 出 {{ selectedNode.out_degree }}</span>
        <span class="rb-spacer" />
        <el-button size="small" type="primary" @click="openAsset(selectedNode.category, selectedNode.id)">跳详情</el-button>
        <el-button size="small" @click="focusSelected">聚焦子图</el-button>
        <el-button size="small" link @click="clearSelected">取消</el-button>
      </template>
      <template v-else-if="selectedEdge">
        <span class="rb-selected-title">已选引用</span>
        <el-tag size="small" :type="selectedEdge.kind === 'normal' ? 'info' : 'danger'" effect="plain">{{ edgeKindLabel(selectedEdge.kind) }}</el-tag>
        <el-button link type="primary" size="small" @click="locate(selectedEdge.from)">{{ labelOfId(selectedEdge.from) }}</el-button>
        <span class="rb-arrow">→</span>
        <span class="rb-code">{{ selectedEdge.relation || 'ref' }}</span>
        <span class="rb-arrow">→</span>
        <el-button link type="primary" size="small" @click="locate(selectedEdge.to)">{{ labelOfId(selectedEdge.to) }}</el-button>
        <span class="rb-spacer" />
        <el-button size="small" link @click="clearSelected">取消</el-button>
      </template>
    </div>

    <div class="rb-grid">
      <div class="rb-panel rb-panel--wide">
        <div class="rb-panel-head">
          <span class="rb-panel-title">分类统计</span>
          <span class="rb-muted">{{ categoryRows.length }} 个分类</span>
        </div>
        <el-table :data="categoryRows" size="small" max-height="260" empty-text="暂无分类数据">
          <el-table-column prop="category" label="分类" min-width="120" />
          <el-table-column prop="assets" label="资产" width="70" align="right" />
          <el-table-column prop="edges_out" label="出边" width="70" align="right" />
          <el-table-column prop="edges_in" label="入边" width="70" align="right" />
          <el-table-column prop="internal" label="内部边" width="80" align="right" />
          <el-table-column prop="cross" label="跨分类" width="80" align="right" />
          <el-table-column prop="isolated" label="孤立" width="70" align="right" />
          <el-table-column prop="broken" label="断链" width="70" align="right" />
          <el-table-column prop="cycle_nodes" label="成环节点" width="90" align="right" />
          <el-table-column label="操作" width="120">
            <template #default="{ row }">
              <el-button link type="primary" size="small" @click="locateCategory(row.category)">筛出</el-button>
            </template>
          </el-table-column>
        </el-table>
      </div>

      <div class="rb-panel">
        <div class="rb-panel-head">
          <span class="rb-panel-title">孤立资产清单</span>
          <el-tag size="small" type="warning" effect="plain">{{ graph.isolated.length }}</el-tag>
        </div>
        <div class="rb-list" data-rb-list="isolated">
          <div v-for="it in isolatedList" :key="it.id" class="rb-item">
            <div class="rb-item-main">
              <div class="rb-item-name">{{ it.name || it.biz_key || it.id }}</div>
              <div class="rb-item-meta"><el-tag size="small" effect="plain">{{ it.category }}</el-tag><code class="rb-code">{{ it.biz_key }}</code></div>
            </div>
            <div class="rb-item-actions">
              <el-button size="small" link type="primary" @click="locate(it.id)">定位</el-button>
              <el-button size="small" link type="primary" @click="openAsset(it.category, it.id)">详情</el-button>
            </div>
          </div>
          <div v-if="!isolatedList.length" class="rb-empty">没有孤立资产</div>
        </div>
      </div>

      <div class="rb-panel">
        <div class="rb-panel-head">
          <span class="rb-panel-title">断链清单</span>
          <el-tag size="small" :type="graph.broken.length ? 'danger' : 'success'" effect="plain">{{ graph.broken.length }}</el-tag>
        </div>
        <div class="rb-list" data-rb-list="broken">
          <div v-for="(b, i) in brokenList" :key="i" class="rb-item">
            <div class="rb-item-main">
              <div class="rb-item-name">
                <el-tag size="small" type="danger" effect="plain">{{ brokenKindLabel(b.kind) }}</el-tag>
                <span>{{ b.from_biz_key || labelOfId(b.from_id) }}</span>
                <code class="rb-code">{{ b.relation }}</code>
              </div>
              <div class="rb-item-meta">
                <span class="rb-muted">→ {{ b.target_category || '?' }}:</span>
                <code class="rb-code danger">{{ b.value || b.to_id }}</code>
              </div>
            </div>
            <div class="rb-item-actions">
              <el-button v-if="hasNode(b.from_id)" size="small" link type="primary" @click="locate(b.from_id)">定位</el-button>
              <el-button v-if="b.from_id && b.from_category" size="small" link type="primary" @click="openAsset(b.from_category, b.from_id)">详情</el-button>
            </div>
          </div>
          <div v-if="!brokenList.length" class="rb-empty">没有断链引用</div>
        </div>
      </div>

      <div class="rb-panel">
        <div class="rb-panel-head">
          <span class="rb-panel-title">成环清单</span>
          <el-tag size="small" :type="cyclesList.length ? 'danger' : 'success'" effect="plain">{{ cyclesList.length }}</el-tag>
        </div>
        <div class="rb-list" data-rb-list="cycles">
          <div v-for="(c, i) in cyclesList" :key="i" class="rb-item rb-cycle-row">
            <div class="rb-item-main">
              <div class="rb-item-name">环 {{ i + 1 }}（{{ c.length }} 节点）</div>
              <div class="rb-cycle-path">
                <template v-for="(id, j) in c" :key="id + '-' + j">
                  <el-button link type="primary" size="small" @click="locate(id)">{{ labelOfId(id) }}</el-button>
                  <span class="rb-arrow">{{ j < c.length - 1 ? '→' : '↺' }}</span>
                </template>
              </div>
            </div>
          </div>
          <div v-if="!cyclesList.length" class="rb-empty">没有成环引用</div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
// RelationBoard — 引用拓扑看板（AB-PLAN-95 / AB-REQ-99 / A201）
// 数据：GET /api/relation-graph（由 C 挂载）；失败且带 ?id= 时降级 GET /api/assets/:id/refs。
// 功能：统计卡片、分类统计、孤立/断链/成环清单、图中定位 ?id=、跳资产详情。
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, qs } from '../api.js';
import RelationGraph from '../components/RelationGraph.vue';
import { ariaLiveAnnounce } from '../lib/a11yFocus.js';
import {
  normalizeRelationGraph, fromRefsPayload, aggregateByCategory,
} from '../lib/relationGraph.js';

const route = useRoute();
const router = useRouter();
const graphRef = ref(null);
const loading = ref(false);
const error = ref('');
const fallbackNote = ref('');
const source = ref('relation-graph');
const graph = ref(normalizeRelationGraph({}));
const selectedNode = ref(null);
const selectedEdge = ref(null);

const locateId = computed(() => String(route.query.id || ''));

const stats = computed(() => {
  const st = graph.value.stats || {};
  return {
    assets: st.asset_total ?? graph.value.nodes.length,
    edges: st.edge_total ?? graph.value.edges.length,
    categories: st.category_count ?? new Set(graph.value.nodes.map((n) => n.category)).size,
    isolated: st.isolated_total ?? graph.value.isolated.length,
    broken: st.broken_total ?? graph.value.broken.length,
    cycles: st.cycle_count ?? graph.value.cycles.length,
    returned: graph.value.nodes.length,
    truncated: st.truncated || {},
  };
});
const categoryRows = computed(() => aggregateByCategory(graph.value));
const isolatedList = computed(() => graph.value.isolated || []);
const brokenList = computed(() => graph.value.broken || []);
const cyclesList = computed(() => graph.value.cycles || []);
const nodeMap = computed(() => new Map(graph.value.nodes.map((n) => [n.id, n])));

const FIXED_DETAIL_PATHS = {
  item: '/items',
  monster: '/monsters',
  map: '/maps',
  quest: '/quests',
  npc: '/npcs',
  shop: '/catalog/shop',
  equip_set: '/sets',
  equipment_set: '/sets',
};

function detailPath(category) {
  return FIXED_DETAIL_PATHS[category] || `/catalog/${encodeURIComponent(category || 'unknown')}`;
}
function openAsset(category, id) {
  if (!id) return;
  router.push({ path: detailPath(category), query: { detail: String(id) } });
}
function hasNode(id) {
  return !!id && nodeMap.value.has(String(id));
}
function labelOfId(id) {
  const n = nodeMap.value.get(String(id));
  if (!n) return String(id || '');
  return n.name || n.biz_key || n.id;
}
function brokenKindLabel(kind) {
  if (kind === 'dangling_relation') return '悬空关系';
  if (kind === 'missing_reference') return '未解析引用';
  return String(kind || '断链');
}
function edgeKindLabel(kind) {
  if (kind === 'cycle') return '成环边';
  if (kind === 'broken') return '断链';
  return '有效引用';
}
function locate(id) {
  const key = String(id || '');
  if (!key) return;
  selectedEdge.value = null;
  selectedNode.value = nodeMap.value.get(key) || null;
  router.replace({ path: route.path, query: { ...route.query, id: key } });
}
function locateCategory(category) {
  const first = graph.value.nodes.find((n) => n.category === category);
  if (first) locate(first.id);
}
function onSelectNode(n) {
  selectedEdge.value = null;
  selectedNode.value = n;
  if (n && n.id) router.replace({ path: route.path, query: { ...route.query, id: String(n.id) } });
}
function onSelectEdge(e) {
  selectedNode.value = null;
  selectedEdge.value = e;
}
function clearSelected() {
  selectedNode.value = null;
  selectedEdge.value = null;
  if (route.query.id) {
    const next = { ...route.query };
    delete next.id;
    router.replace({ path: route.path, query: next });
  }
}
function focusSelected() {
  if (!selectedNode.value) return;
  if (graphRef.value && typeof graphRef.value.focusSubgraph === 'function') {
    graphRef.value.focusSubgraph(selectedNode.value.id);
  }
}

async function load() {
  loading.value = true;
  error.value = '';
  fallbackNote.value = '';
  try {
    const data = await api('/relation-graph' + qs({ limit: 300 }));
    graph.value = normalizeRelationGraph({ ...data, source: 'relation-graph' });
    source.value = 'relation-graph';
  } catch (e) {
    const id = locateId.value;
    if (id) {
      try {
        const refs = await api(`/assets/${encodeURIComponent(id)}/refs`);
        let asset = null;
        try { asset = await api(`/assets/${encodeURIComponent(id)}`); } catch { asset = null; }
        graph.value = normalizeRelationGraph(fromRefsPayload(refs, asset));
        source.value = 'refs';
        fallbackNote.value = `全局关系接口不可用（${(e && e.message) || '请求失败'}），已降级为单资产 refs 数据源（仅展示该资产直接关联）。`;
      } catch (e2) {
        error.value = `全局关系接口与 refs 降级均失败：${(e && e.message) || e} / ${(e2 && e2.message) || e2}`;
      }
    } else {
      error.value = (e && e.message) || '加载引用关系图失败';
    }
  } finally {
    loading.value = false;
    if (locateId.value) selectedNode.value = nodeMap.value.get(locateId.value) || null;
    ariaLiveAnnounce(`引用关系图已加载：${stats.value.assets} 个资产 / ${stats.value.edges} 条边${source.value === 'refs' ? '（降级数据源）' : ''}${error.value ? '，加载失败：' + error.value : ''}`);
  }
}

watch(() => route.query.id, (v) => {
  const id = String(v || '');
  if (!id) { selectedNode.value = null; return; }
  selectedEdge.value = null;
  selectedNode.value = nodeMap.value.get(id) || selectedNode.value;
});

onMounted(load);
</script>

<style scoped>
.rb-root { display: flex; flex-direction: column; gap: 12px; }
.rb-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.rb-title { margin: 0; font-size: 18px; font-weight: 600; color: var(--text-primary); }
.rb-sub { margin: 4px 0 0; font-size: 12px; color: var(--text-secondary); }
.rb-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.rb-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 10px; }
.rb-card { display: flex; flex-direction: column; gap: 4px; padding: 10px 12px; border: 1px solid var(--border); border-radius: 8px; background: var(--bg-card); }
.rb-card-label { font-size: 12px; color: var(--text-secondary); }
.rb-card strong { font-size: 20px; font-weight: 600; color: var(--text-primary); }
.rb-card.is-warn strong { color: var(--warning); }
.rb-card.is-danger strong { color: var(--danger); }
.rb-selected { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 8px 12px; border: 1px solid var(--border); border-radius: 8px; background: var(--bg-secondary); font-size: 12px; }
.rb-selected-title { font-weight: 600; color: var(--text-secondary); }
.rb-selected-name { font-weight: 600; color: var(--text-primary); }
.rb-spacer { margin-left: auto; }
.rb-code { font-family: Consolas, monospace; font-size: 11px; padding: 1px 5px; border-radius: 3px; background: var(--bg-tertiary); color: var(--text-primary); }
.rb-code.danger { color: var(--danger); }
.rb-muted { color: var(--text-secondary); font-size: 11px; }
.rb-arrow { color: var(--text-secondary); }
.rb-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 12px; }
.rb-panel { display: flex; flex-direction: column; border: 1px solid var(--border); border-radius: 8px; background: var(--bg-card); overflow: hidden; }
.rb-panel--wide { grid-column: 1 / -1; }
.rb-panel-head { display: flex; align-items: center; justify-content: space-between; padding: 8px 12px; border-bottom: 1px solid var(--border); background: var(--bg-secondary); }
.rb-panel-title { font-size: 13px; font-weight: 600; color: var(--text-primary); }
.rb-list { max-height: 300px; overflow: auto; }
.rb-item { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--border); font-size: 12px; }
.rb-item:last-child { border-bottom: 0; }
.rb-item-main { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.rb-item-name { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; color: var(--text-primary); }
.rb-item-meta { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
.rb-item-actions { display: flex; align-items: center; gap: 4px; flex-shrink: 0; }
.rb-cycle-path { display: flex; align-items: center; gap: 2px; flex-wrap: wrap; }
.rb-empty { padding: 16px 12px; text-align: center; color: var(--text-secondary); font-size: 12px; }
</style>