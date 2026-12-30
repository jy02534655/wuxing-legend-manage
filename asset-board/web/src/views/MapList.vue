<template>
  <div class="page">
    <div class="bar">
      <el-radio-group v-model="mode" size="small" @change="onModeChange">
        <el-radio-button label="map">地图</el-radio-button>
        <el-radio-button label="spawn">城镇刷怪密度</el-radio-button>
      </el-radio-group>
      <el-input v-model="q" :placeholder="mode === 'map' ? '按地图名 / 编号搜索' : '按刷怪配置搜索'" clearable style="width: 220px" @keyup.enter="onFilterChange" @clear="onFilterChange" />
      <template v-if="mode === 'map'">
        <el-radio-group v-model="view" size="small" @change="onViewChange">
          <el-radio-button label="card">卡片</el-radio-button>
          <el-radio-button label="table">表格</el-radio-button>
        </el-radio-group>
        <el-checkbox v-model="safe" @change="onFilterChange">只看安全区</el-checkbox>
        <el-checkbox v-model="boss" @change="onFilterChange">只看有 BOSS</el-checkbox>
        <span class="lbl">等级段</span>
        <el-input-number v-model="lvMin" :controls="false" :min="0" placeholder="最小" style="width: 78px" />
        <span class="dash">–</span>
        <el-input-number v-model="lvMax" :controls="false" :min="0" placeholder="最大" style="width: 78px" />
      </template>
      <el-button type="primary" @click="onFilterChange">查询</el-button>
      <el-button type="success" @click="createOpen = true">新建{{ mode === 'map' ? '地图' : '刷怪配置' }}</el-button>
      <span class="total">共 {{ total }} 条<span v-if="mode === 'map' && facets.missing_image"> · 缺图 {{ facets.missing_image }}</span></span>
    </div>

    <!-- 只读分类统一占位（readonly_blocked，不阻断只读浏览；来源 /api/categories/:key/editor 动态字段） -->
    <StatePlaceholder
      v-if="readonlyBlocked.blocked"
      :state="STATE.READONLY_BLOCKED"
      :title="STATE_TEXT[STATE.READONLY_BLOCKED]"
      :description="readonlyBlocked.reason || STATE_SUGGESTION[STATE.READONLY_BLOCKED]"
      class="state-banner"
    />

    <!-- 六态占位（AB-PLAN-118 / CX）：loading / error(retry) / empty 统一走 CF 基座 -->
    <StatePlaceholder
      v-if="loading && !hasRows"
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
      v-else-if="!hasRows"
      :state="STATE.EMPTY"
      size="full"
      :title="STATE_TEXT[STATE.EMPTY]"
      :description="emptyDesc"
    />

    <template v-else>
    <template v-if="mode === 'map'">
      <div class="source-hints">
        <el-tag size="small" type="success" effect="plain">安全区 {{ facets.safe || 0 }}</el-tag>
        <el-tag size="small" type="danger" effect="plain">有 BOSS {{ facets.boss || 0 }}</el-tag>
        <span class="hint">卡片摘要由 spawn_regions 聚合（怪种 / 区域 / 等级段 / BOSS）；无刷怪区的地图显示「无刷怪区」，不编造摘要。缩略图为瓦片图集首图，真缩略图属 P2。</span>
      </div>

      <CardGrid
        v-if="view === 'card'"
        :items="items"
        :loading="loading"
        :total="total"
        :page="page"
        :page-size="60"
        :empty-text="empty.title"
        :empty-hint="empty.hint"
        @update:page="onPageChange"
        @open="openItem"
      />

      <template v-else>
        <el-table
          v-loading="loading"
          :data="items"
          size="small"
          height="calc(100vh - 300px)"
          row-class-name="clickable"
          @row-click="(row) => openItem(row)"
        >
          <el-table-column label="图" width="76">
            <template #default="{ row }">
              <div class="mini-map"><PreviewImage :image="row.image" :alt="row.title" ratio="16 / 9" /></div>
            </template>
          </el-table-column>
          <el-table-column label="地图名" min-width="190" show-overflow-tooltip>
            <template #default="{ row }">{{ row.title }}<span class="sub"> #{{ row.biz_key }}</span></template>
          </el-table-column>
          <el-table-column v-for="lbl in ['等级段', '等级要求', '刷怪', '怪种', '区域', 'BOSS']" :key="lbl" :label="lbl" width="100">
            <template #default="{ row }">{{ statOf(row, lbl) || '—' }}</template>
          </el-table-column>
          <el-table-column label="徽标" width="140">
            <template #default="{ row }">
              <el-tag v-for="b in row.badges || []" :key="b.label" size="small" :type="b.type || 'info'" effect="plain" style="margin-right: 4px">{{ b.label }}</el-tag>
              <span v-if="!(row.badges || []).length" class="sub">—</span>
            </template>
          </el-table-column>
          <el-table-column label="状态" width="84">
            <template #default="{ row }">
              <el-tag size="small" :type="row.status === 'draft' ? 'warning' : 'success'">{{ row.status === 'draft' ? '草稿' : '已发布' }}</el-tag>
            </template>
          </el-table-column>
        </el-table>
        <div class="pager">
          <el-pagination :current-page="page" :page-size="60" :total="total" layout="total, prev, pager, next, jumper" background @current-change="onPageChange" />
        </div>
      </template>
    </template>

    <!-- 城镇刷怪密度（spawn 分类，保留原表格能力） -->
    <template v-else>
      <el-table
        v-loading="loading"
        :data="spawnRows"
        size="small"
        height="calc(100vh - 250px)"
        row-class-name="clickable"
        @row-click="(row) => router.push(`/catalog/spawn/${row.id}`)"
      >
        <el-table-column label="刷怪配置" prop="biz_key" min-width="200" />
        <el-table-column label="原始区域 ID" width="110">
          <template #default="{ row }">{{ row.cols?.original_region_id ?? '—' }}</template>
        </el-table-column>
        <el-table-column label="区域大小" width="110">
          <template #default="{ row }">{{ row.cols?.original_region_size ?? '—' }}</template>
        </el-table-column>
        <el-table-column label="物种（数量 / 上限 / 间隔秒）" min-width="380">
          <template #default="{ row }">
            <el-tag v-for="(v, k) in row.cols?.kinds || {}" :key="k" size="small" style="margin: 2px 4px 2px 0">
              {{ k }} ×{{ v.count }} / 上限{{ v.live_cap }} / {{ v.respawn_sec }}s
            </el-tag>
          </template>
        </el-table-column>
      </el-table>
      <div class="pager">
        <el-pagination :current-page="page" :page-size="60" :total="total" layout="total, prev, pager, next, jumper" background @current-change="onSpawnPageChange" />
      </div>
    </template>
    </template>

    <AssetCreateDialog v-model="createOpen" :category="mode" @created="onCreated" />

    <DetailDialog
      v-model="dialogOpen"
      :title="dialogTitle"
      :subtitle="dialogSubtitle"
      :image="dialogImage"
      :badges="dialogBadges"
      :tabs="tabs"
      v-model:active-tab="activeTab"
      :loading="detailLoading"
      :dirty="dirty"
      size="wide"
      @close="onDialogClose"
    >
      <MapDetailPanel
        v-if="detail"
        :uid="detailUid"
        :data="detail"
        :assets="{ primary: null, linked: null }"
        :tab="activeTab"
        @saved="onDetailSaved"
        @dirty="(v) => (dirty = v)"
      />
      <el-empty v-else-if="!detailLoading" :image-size="64" description="未找到该地图" />
      <template #footer>
        <el-button @click="onDialogClose">关闭</el-button>
        <el-button type="primary" :disabled="!detail?.asset_id" @click="gotoPublish(detail?.asset_id)">去发布</el-button>
      </template>
    </DetailDialog>
  </div>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { api, qs } from '../api.js';
import AssetCreateDialog from '../components/AssetCreateDialog.vue';
import CardGrid from '../components/CardGrid.vue';
import StatePlaceholder from '../components/StatePlaceholder.vue';
import DetailDialog from '../components/DetailDialog.vue';
import PreviewImage from '../components/PreviewImage.vue';
import MapDetailPanel from '../components/panels/MapDetailPanel.vue';
import { buildBadges, emptyStateText } from '../lib/cardModels.js';
import { isInlineEditBlocked } from '../lib/inlineEdit.js';
import {
  STATE, STATE_TEXT, STATE_SUGGESTION, stateFromError, errorText,
} from '../lib/stateModels.js';

const route = useRoute();
const router = useRouter();
const PAGE_SIZE = 60;

const mode = ref(route.query.mode === 'spawn' ? 'spawn' : 'map');
const view = ref(route.query.view === 'table' ? 'table' : 'card');
const q = ref(String(route.query.q || ''));
const safe = ref(route.query.safe === '1' || route.query.safe === 'true');
const boss = ref(route.query.boss === '1' || route.query.boss === 'true');
const lvMin = ref(route.query.lvMin !== undefined && route.query.lvMin !== '' ? Number(route.query.lvMin) : undefined);
const lvMax = ref(route.query.lvMax !== undefined && route.query.lvMax !== '' ? Number(route.query.lvMax) : undefined);
const page = ref(Math.max(Number(route.query.page) || 1, 1));

const items = ref([]);
const spawnRows = ref([]);
const total = ref(0);
const facets = ref({ groups: [], sources: {}, missing_image: 0, safe: 0, boss: 0 });
const meta = ref(null);
const loading = ref(false);
const loadError = ref(null);
const readOnlyMap = ref({});
const createOpen = ref(false);

const dialogOpen = ref(false);
const detailUid = ref('');
const detail = ref(null);
const detailLoading = ref(false);
const activeTab = ref('summary');
const dirty = ref(false);

const tabs = [
  { name: 'summary', label: '概览' },
  { name: 'hotspot', label: '热点' },
  { name: 'spawn', label: '刷怪区' },
  { name: 'exits', label: '出入口' },
  { name: 'attrs', label: '属性' },
  { name: 'refs', label: '关联' },
];

const empty = computed(() => emptyStateText({ meta: meta.value, q: q.value.trim(), group: '', total: total.value }));
// 六态（AB-PLAN-118 / CX）：错误态走 stateModels.stateFromError（403→forbidden / 断网→offline / 5xx→error）
const hasRows = computed(() => (mode.value === 'map' ? items.value.length > 0 : spawnRows.value.length > 0));
const errorState = computed(() => (loadError.value ? stateFromError(loadError.value) : STATE.ERROR));
const errorTitle = computed(() => STATE_TEXT[errorState.value] || STATE_TEXT[STATE.ERROR]);
const readonlyBlocked = computed(() => {
  const key = mode.value === 'spawn' ? 'spawn' : 'map';
  const ro = isInlineEditBlocked(readOnlyMap.value[key]);
  return { blocked: !!ro.blocked, reason: ro.blocked ? String(ro.reason || '') : '' };
});
const emptyDesc = computed(() => {
  if (mode.value === 'spawn') return '当前筛选下没有刷怪配置；可清空搜索，或到 系统 → 导入与备份 执行导入';
  const t = String(empty.value.title || '').trim();
  const h = String(empty.value.hint || '').trim();
  return [t && t !== STATE_TEXT[STATE.EMPTY] ? t : '', h].filter(Boolean).join('；') || STATE_SUGGESTION[STATE.EMPTY];
});
const dialogTitle = computed(() => detail.value?.card?.title || (detailLoading.value ? '加载中…' : '地图详情'));
const dialogSubtitle = computed(() => detail.value?.card?.subtitle || '');
const dialogImage = computed(() => detail.value?.card?.image || null);
const dialogBadges = computed(() => {
  if (!detail.value) return [];
  return buildBadges({ ...detail.value.card, source: 'runtime' });
});

const statOf = (row, label) => {
  const s = (row.stats || []).find((x) => x.label === label);
  return s ? s.value : '';
};

function lvParam() {
  if (lvMin.value !== undefined && lvMin.value !== null && lvMax.value !== undefined && lvMax.value !== null) return `${lvMin.value}-${lvMax.value}`;
  if (lvMin.value !== undefined && lvMin.value !== null) return `${lvMin.value}-9999`;
  if (lvMax.value !== undefined && lvMax.value !== null) return `0-${lvMax.value}`;
  return '';
}

function baseQuery() {
  const out = {};
  if (mode.value === 'spawn') out.mode = 'spawn';
  if (view.value === 'table' && mode.value === 'map') out.view = 'table';
  if (q.value.trim()) out.q = q.value.trim();
  if (mode.value === 'map') {
    if (safe.value) out.safe = '1';
    if (boss.value) out.boss = '1';
    if (lvMin.value !== undefined && lvMin.value !== null) out.lvMin = String(lvMin.value);
    if (lvMax.value !== undefined && lvMax.value !== null) out.lvMax = String(lvMax.value);
  }
  if (page.value > 1) out.page = String(page.value);
  if (dialogOpen.value && detailUid.value) out.detail = detailUid.value;
  return out;
}
function applyUrl() {
  router.replace({ path: '/maps', query: baseQuery() }).catch(() => {});
}

async function load() {
  loading.value = true;
  loadError.value = null;
  try {
    if (mode.value === 'map') {
      const d = await api('/domain/maps' + qs({
        q: q.value.trim(),
        safe: safe.value ? '1' : '',
        boss: boss.value ? '1' : '',
        lv: lvParam(),
        page: page.value,
        limit: PAGE_SIZE,
      }));
      items.value = d.items || [];
      total.value = d.total || 0;
      facets.value = d.facets || { groups: [], sources: {}, missing_image: 0, safe: 0, boss: 0 };
      meta.value = d.meta || { imported: (d.total || 0) > 0 };
      if (d.page && d.page !== page.value) page.value = d.page;
    } else {
      const d = await api('/assets' + qs({ category: 'spawn', q: q.value.trim(), page: page.value, limit: PAGE_SIZE, columns: 'original_region_id,original_region_size,kinds' }));
      spawnRows.value = d.items || [];
      total.value = d.total || 0;
    }
  } catch (e) {
    loadError.value = e;
    ElMessage.error(e.message);
    if (mode.value === 'map') items.value = []; else spawnRows.value = [];
    total.value = 0;
  } finally { loading.value = false; }
}

function onFilterChange() { page.value = 1; applyUrl(); load(); }
function onModeChange() { page.value = 1; applyUrl(); load(); }
function onPageChange(p) { page.value = p; applyUrl(); load(); }
function onSpawnPageChange(p) { page.value = p; load(); }
function onViewChange() { applyUrl(); }

function openItem(item) {
  if (!item || !item.uid) return;
  dirty.value = false;
  activeTab.value = 'summary';
  dialogOpen.value = true;
  detailUid.value = item.uid;
  applyUrl();
  loadDetailByUid(item.uid);
}

async function loadDetailByUid(uid) {
  detailLoading.value = true;
  detail.value = null;
  try {
    const key = String(uid).startsWith('map:') ? String(uid).slice(4) : String(uid);
    detail.value = await api('/domain/maps/' + encodeURIComponent(key));
  } catch (e) {
    ElMessage.error(e.message);
    detailUid.value = '';
    dialogOpen.value = false;
    applyUrl();
  } finally { detailLoading.value = false; }
}

async function resolveDetailAsset(assetId) {
  if (!assetId) return;
  try {
    const d = await api('/domain/maps' + qs({ asset_id: assetId, limit: 1 }));
    const hit = (d.items || [])[0];
    if (!hit) { ElMessage.warning('未找到该资产对应的地图'); return; }
    dirty.value = false;
    activeTab.value = 'summary';
    dialogOpen.value = true;
    detailUid.value = hit.uid;
    applyUrl();
    await loadDetailByUid(hit.uid);
  } catch (e) { ElMessage.error(e.message); }
}

function onDialogClose() {
  if (!dialogOpen.value && !detailUid.value) return;
  dialogOpen.value = false;
  detailUid.value = '';
  detail.value = null;
  dirty.value = false;
  applyUrl();
}
function gotoPublish(assetId) {
  if (!assetId) return;
  router.push({ path: '/system/publish', query: { asset: assetId } });
}
function onDetailSaved() {
  if (detailUid.value) loadDetailByUid(detailUid.value);
  load();
}
function onCreated(asset) {
  if (!asset || !asset.id) return;
  if (mode.value === 'map') {
    load();
    router.replace({ path: '/maps', query: { detailAsset: asset.id } });
  } else {
    load();
    router.push(`/catalog/spawn/${asset.id}`);
  }
}

watch(() => route.query.detail, (v) => {
  const uid = v ? String(v) : '';
  if (uid) {
    if (detailUid.value !== uid || !dialogOpen.value) {
      dirty.value = false;
      dialogOpen.value = true;
      detailUid.value = uid;
      activeTab.value = 'summary';
      loadDetailByUid(uid);
    }
  } else if (dialogOpen.value) {
    dialogOpen.value = false;
    detailUid.value = '';
    detail.value = null;
  }
});
watch(() => route.query.detailAsset, (v) => { if (v) resolveDetailAsset(String(v)); });

onMounted(() => {
  load();
  // 只读口径由后端动态下发（/api/categories/:key/editor 的 read_only），不硬编码分类清单
  for (const key of ['map', 'spawn']) {
    api(`/categories/${key}/editor`).then((m) => { readOnlyMap.value = { ...readOnlyMap.value, [key]: m }; }).catch(() => {});
  }
  const qDetail = route.query.detail ? String(route.query.detail) : '';
  const qAsset = route.query.detailAsset ? String(route.query.detailAsset) : '';
  if (qDetail) {
    dialogOpen.value = true;
    detailUid.value = qDetail;
    loadDetailByUid(qDetail);
  } else if (qAsset) {
    resolveDetailAsset(qAsset);
  }
});
</script>

<style scoped>
.bar { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; background: var(--bg-card); padding: 10px 12px; border-radius: 6px; margin-bottom: 8px; }
.lbl { color: var(--text-secondary); font-size: 13px; }
.dash { color: var(--text-secondary); }
.total { margin-left: auto; color: var(--text-secondary); font-size: 12px; }
.source-hints { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 10px; }
.hint { color: var(--text-secondary); font-size: 12px; }
.sub { color: var(--text-secondary); font-size: 12px; }
.mini-map { width: 64px; height: 36px; }
.mini-map :deep(.preview-image) { width: 64px; height: 36px; }
.pager { display: flex; justify-content: flex-end; margin-top: 10px; }
.state-banner { margin-bottom: 10px; }
:deep(.clickable) { cursor: pointer; }
</style>
