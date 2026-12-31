<template>
  <div class="page npc-board">
    <div class="bar">
      <b>NPC</b>
      <el-input v-model="q" placeholder="按名称 / ID / 地图搜索" clearable style="width: 240px" @keyup.enter="applyFilters" @clear="applyFilters" />
      <el-checkbox v-model="missing" @change="applyFilters">只看缺图（{{ facets.missing_image ?? 0 }}）</el-checkbox>
      <el-button @click="load">刷新</el-button>
      <span class="total">共 {{ total }} 位 NPC</span>
    </div>

    <!-- 只读分类统一占位（readonly_blocked，不阻断只读浏览；来源 /api/categories/npc/editor 动态字段） -->
    <StatePlaceholder
      v-if="readonlyBlocked.blocked"
      :state="STATE.READONLY_BLOCKED"
      :title="STATE_TEXT[STATE.READONLY_BLOCKED]"
      :description="readonlyBlocked.reason || STATE_SUGGESTION[STATE.READONLY_BLOCKED]"
      class="state-banner"
    />

    <!-- 六态占位（AB-PLAN-118 / CX）：loading / error(retry) / empty 统一走 CF 基座 -->
    <StatePlaceholder
      v-if="loading && !items.length"
      :state="STATE.LOADING"
      size="full"
      :title="STATE_TEXT[STATE.LOADING]"
    />
    <StatePlaceholder
      v-else-if="loadError"
      :state="errorState"
      size="full"
      :title="errorTitle"
      :error="errorText(loadError)"
      :retry="true"
      @retry="load"
    />
    <StatePlaceholder
      v-else-if="!items.length"
      :state="STATE.EMPTY"
      size="full"
      :title="STATE_TEXT[STATE.EMPTY]"
      :description="emptyDesc"
    />

    <CardGrid
      v-else
      :items="items"
      :loading="loading"
      :total="total"
      :page="page"
      :page-size="limit"
      empty-text="没有 NPC 数据"
      empty-hint="请到 系统 → 导入与备份 执行导入"
      @update:page="onPage"
      @open="openNpc"
    />

    <DetailDialog
      :model-value="detailOpen"
      :title="detail?.card?.title || ''"
      :subtitle="detail?.card?.subtitle || ''"
      :image="detail?.card?.image || null"
      :badges="detailBadges"
      :tabs="detailTabs"
      v-model:active-tab="activeTab"
      :loading="detailLoading"
      :dirty="dirty"
      size="wide"
      @close="closeDetail"
    >
      <template #tab-overview>
        <NpcDetailPanel v-if="detail" :uid="detail.biz_key" :data="detail" :assets="panelAssets" tab="overview" @saved="onSaved" @open="onPanelOpen" @dirty="dirty = $event" />
      </template>
      <template #tab-dialogue>
        <NpcDetailPanel v-if="detail" :uid="detail.biz_key" :data="detail" :assets="panelAssets" tab="dialogue" @saved="onSaved" @open="onPanelOpen" @dirty="dirty = $event" />
      </template>
      <template #tab-quests>
        <NpcDetailPanel v-if="detail" :uid="detail.biz_key" :data="detail" :assets="panelAssets" tab="quests" @saved="onSaved" @open="onPanelOpen" @dirty="dirty = $event" />
      </template>
      <template #tab-location>
        <NpcDetailPanel v-if="detail" :uid="detail.biz_key" :data="detail" :assets="panelAssets" tab="location" @saved="onSaved" @open="onPanelOpen" @dirty="dirty = $event" />
      </template>
      <template #tab-original_pages>
        <div v-if="detail" class="original-pages">
          <el-alert type="info" :closable="false" show-icon title="原版对话页（只读）" description="以下数据来自 original_npc / original_dialog_page，仅查看不可编辑。" />
          <el-descriptions :column="1" border size="small" style="margin-top: 10px">
            <el-descriptions-item label="NPC ID">{{ detail.biz_key }}</el-descriptions-item>
            <el-descriptions-item label="显示名">{{ detail.card?.title || '—' }}</el-descriptions-item>
            <el-descriptions-item label="入口页">{{ detail.data?.entry_page || '—' }}</el-descriptions-item>
          </el-descriptions>
          <el-empty v-if="!originalPages.length" :image-size="52" description="无原版对话页数据" />
          <el-table v-else :data="originalPages" size="small" max-height="400" style="margin-top: 10px">
            <el-table-column label="对话页" prop="page_id" min-width="120" />
            <el-table-column label="台词" min-width="300">
              <template #default="{ row }">
                <span class="dialog-text">{{ row.say || row.text || '—' }}</span>
              </template>
            </el-table-column>
          </el-table>
        </div>
      </template>
      <template #footer>
        <el-button @click="closeDetail">关闭</el-button>
        <el-button type="primary" :disabled="!detail?.asset_id" @click="goPublish">去发布</el-button>
      </template>
    </DetailDialog>
  </div>
</template>

<script setup>
// NpcBoard — /npcs：NPC 卡片列表 + 大弹窗（概览/台词+条件台词/相关任务/位置）；?detail= / ?detailAsset= 深链。
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { api, qs } from '../api.js';
import CardGrid from '../components/CardGrid.vue';
import StatePlaceholder from '../components/StatePlaceholder.vue';
import DetailDialog from '../components/DetailDialog.vue';
import NpcDetailPanel from '../components/panels/NpcDetailPanel.vue';
import { buildBadges } from '../lib/cardModels.js';
import { isInlineEditBlocked } from '../lib/inlineEdit.js';
import {
  STATE, STATE_TEXT, STATE_SUGGESTION, stateFromError, errorText,
} from '../lib/stateModels.js';

const route = useRoute();
const router = useRouter();
const limit = 60;
const q = ref(String(route.query.q || ''));
const missing = ref(route.query.missing === '1');
const page = ref(Number(route.query.page) || 1);
const items = ref([]);
const total = ref(0);
const facets = ref({ missing_image: 0 });
const loading = ref(false);
const loadError = ref(null);
const readOnlyMap = ref({});
const maps = ref({});

// 六态（AB-PLAN-118 / CX）：错误态走 stateModels.stateFromError（403→forbidden / 断网→offline / 5xx→error）
const errorState = computed(() => (loadError.value ? stateFromError(loadError.value) : STATE.ERROR));
const errorTitle = computed(() => STATE_TEXT[errorState.value] || STATE_TEXT[STATE.ERROR]);
const readonlyBlocked = computed(() => {
  const ro = isInlineEditBlocked(readOnlyMap.value.npc);
  return { blocked: !!ro.blocked, reason: ro.blocked ? String(ro.reason || '') : '' };
});
const emptyDesc = computed(() => '请到 系统 → 导入与备份 执行导入，或调整搜索 / 只看缺图筛选');

function syncQuery(extra = {}) {
  const query = {};
  const base = { ...route.query, q: q.value || undefined, missing: missing.value ? '1' : undefined, page: page.value > 1 ? String(page.value) : undefined, ...extra };
  for (const [k, v] of Object.entries(base)) if (v !== undefined && v !== null && v !== '') query[k] = v;
  router.replace({ path: '/npcs', query });
}
function applyFilters() { page.value = 1; syncQuery({}); load(); }
function onPage(p) { page.value = p; syncQuery({}); load(); }

async function load() {
  loading.value = true;
  loadError.value = null;
  try {
    const d = await api('/domain/npcs' + qs({ q: q.value, missing: missing.value ? '1' : '', page: page.value, limit }));
    items.value = d.items || [];
    total.value = d.total || 0;
    facets.value = d.facets || facets.value;
  } catch (e) { loadError.value = e; ElMessage.error(e.message); } finally { loading.value = false; }
  // 地图真实网格尺寸（map 分类资产）：供 NPC 位置页按 map_id/grid 绘制简化网格
  try {
    const md = await api('/assets' + qs({ category: 'map', limit: 500, columns: 'map_id,grid_w,grid_h' }));
    const index = {};
    for (const a of (md.items || [])) {
      const cols = a.cols || {};
      const realId = cols.map_id || a.biz_key;
      const rec = {
        biz_key: a.biz_key,
        map_id: realId,
        grid_w: cols.grid_w,
        grid_h: cols.grid_h,
        title: a.name || a.biz_key,
      };
      if (a.biz_key) index[a.biz_key] = rec;
      if (realId) index[realId] = rec;
    }
    maps.value = index;
  } catch { /* 地图索引失败不影响 NPC 主列表，位置页会退化为只读文本 */ }
}

// 详情
const detailOpen = ref(false);
const detailLoading = ref(false);
const detailKey = ref('');
const detail = ref(null);
const dirty = ref(false);
const rev = ref(0);
const activeTab = ref('overview');
const detailTabs = [
  { name: 'overview', label: '概览' },
  { name: 'dialogue', label: '台词' },
  { name: 'quests', label: '相关任务' },
  { name: 'location', label: '位置' },
  { name: 'original_pages', label: '原版对话页' },
];
const detailBadges = computed(() => (detail.value?.card ? buildBadges(detail.value.card) : []));
const panelAssets = computed(() => ({ updated_at: detail.value?.updated_at || '', rev: rev.value, maps: maps.value }));

// P3-4：原版对话页（从 original_dialog_page 查询）
const originalPages = ref([]);
async function loadOriginalPages(npcKey) {
  if (!npcKey) { originalPages.value = []; return; }
  try {
    const d = await api('/domain/original-npcs/' + encodeURIComponent(npcKey));
    originalPages.value = d.dialog_pages || d.pages || [];
  } catch { originalPages.value = []; }
}

function openNpc(item) {
  const key = String(item && (item.biz_key || (item.uid || '').replace(/^npc:/, '')) || '');
  if (!key) return;
  if (String(route.query.detail || '') !== key) router.push({ path: '/npcs', query: { ...route.query, detail: key, detailAsset: undefined } });
  fetchDetail(key);
}
async function fetchDetail(key) {
  if (!key) return;
  detailKey.value = String(key);
  detailOpen.value = true;
  detailLoading.value = true;
  originalPages.value = [];
  try {
    detail.value = await api(`/domain/npcs/${encodeURIComponent(key)}`);
    loadOriginalPages(key);
  } catch (e) {
    ElMessage.error(e.message);
    closeDetail();
  } finally {
    detailLoading.value = false;
  }
}
function closeDetail() {
  detailOpen.value = false;
  detail.value = null;
  detailKey.value = '';
  dirty.value = false;
  if (route.query.detail !== undefined || route.query.detailAsset !== undefined) {
    router.replace({ path: '/npcs', query: { ...route.query, detail: undefined, detailAsset: undefined } });
  }
}
function goPublish() {
  if (detail.value?.asset_id) router.push({ path: '/system/publish', query: { asset: detail.value.asset_id } });
}
function onPanelOpen(target) {
  if (!target) return;
  if (target.kind === 'quest' && target.quest_id) {
    router.push({ path: '/quests', query: { detail: target.quest_id, view: 'graph' } });
  } else if (target.kind === 'map' && target.biz_key) {
    router.push({ path: '/maps', query: { detail: `map:${target.biz_key}`, from: 'npc', npc: detailKey.value || undefined } });
  }
}
async function onSaved(payload) {
  if (payload && payload.updated_at && detail.value) detail.value = { ...detail.value, updated_at: payload.updated_at };
  dirty.value = false;
  rev.value += 1;
  await load();
  if (detailKey.value) fetchDetail(detailKey.value);
}
watch(() => [route.query.detail, route.query.detailAsset], async ([key, assetId]) => {
  if (key) {
    if (String(key) !== detailKey.value || !detailOpen.value) fetchDetail(String(key));
    return;
  }
  if (assetId) {
    try {
      const d = await api('/domain/npcs' + qs({ asset_id: assetId, limit: 1 }));
      const hit = (d.items || [])[0];
      if (hit && hit.biz_key) router.replace({ path: '/npcs', query: { ...route.query, detail: hit.biz_key, detailAsset: undefined } });
      else { ElMessage.warning('未找到对应的 NPC 资产'); router.replace({ path: '/npcs', query: { ...route.query, detailAsset: undefined } }); }
    } catch (e) { ElMessage.error(e.message); }
    return;
  }
  if (detailOpen.value && !detailLoading.value) {
    detailOpen.value = false;
    detail.value = null;
    detailKey.value = '';
    dirty.value = false;
  }
}, { immediate: true });

onMounted(() => {
  load();
  // 只读口径由后端动态下发（/api/categories/npc/editor 的 read_only），不硬编码分类清单
  api('/categories/npc/editor').then((m) => { readOnlyMap.value = { npc: m }; }).catch(() => {});
});
</script>

<style scoped>
.npc-board { padding: 12px 16px 20px; }
.bar { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; background: var(--bg-card); padding: 10px 12px; border-radius: 6px; margin-bottom: 10px; }
.total { margin-left: auto; color: var(--text-secondary); font-size: 12px; }
.state-banner { margin-bottom: 10px; }
.original-pages { padding: 4px 0; }
.dialog-text { white-space: pre-wrap; font-size: 13px; }
</style>
