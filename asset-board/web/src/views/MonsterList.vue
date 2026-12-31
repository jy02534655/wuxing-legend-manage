<template>
  <div class="page">
    <div class="bar">
      <el-radio-group v-model="view" size="small" @change="onViewChange">
        <el-radio-button label="card">卡片</el-radio-button>
        <el-radio-button label="table">表格</el-radio-button>
      </el-radio-group>
      <el-input v-model="q" placeholder="按名称 / 编号搜索" clearable style="width: 230px" @keyup.enter="onFilterChange" @clear="onFilterChange" />
      <el-select v-model="source" placeholder="来源" clearable style="width: 120px" @change="onFilterChange">
        <el-option label="运行期" value="runtime" />
        <el-option label="合并" value="merged" />
        <el-option label="演示" value="demo" />
      </el-select>
      <el-checkbox v-model="missing" @change="onFilterChange">只看缺图</el-checkbox>
      <el-select v-model="sort" placeholder="排序" clearable style="width: 130px" @change="onFilterChange">
        <el-option label="编号升序" value="" />
        <el-option label="编号降序" value="biz_key_desc" />
        <el-option label="名称 A→Z" value="title" />
      </el-select>
      <el-button type="primary" @click="onFilterChange">查询</el-button>
      <el-button type="success" @click="createOpen = true">新建怪物</el-button>
      <span class="total">共 {{ total }} 条<span v-if="facets.missing_image"> · 缺图 {{ facets.missing_image }}</span><span v-if="facets.boss"> · BOSS {{ facets.boss }}</span></span>
    </div>

    <!-- 怪物分类 tab（来自 facets.groups，服务端 monsterTaxonomy 口径） -->
    <div class="group-tabs">
      <el-radio-group :model-value="cls" size="small" @update:model-value="onClassChange">
        <el-radio-button v-for="g in monsterGroups" :key="g.key" :label="g.key">
          {{ g.label }}<span class="cnt">{{ g.count }}</span>
        </el-radio-button>
      </el-radio-group>
    </div>

    <div class="source-hints">
      <el-tag size="small" type="info" effect="plain">运行期/合并 {{ (facets.sources.runtime || 0) + (facets.sources.merged || 0) }}</el-tag>
      <el-tag size="small" type="warning" effect="plain">演示 {{ facets.sources.demo || 0 }}</el-tag>
      <span class="hint">主数据来自运行期 original/monsters.json（410），演示层 mob_wolf_01 标「演示」；缺头像显示占位，不伪造。</span>
    </div>

    <!-- 只读分类统一占位（readonly_blocked，不阻断只读浏览；来源 /api/categories/monster/editor 动态字段） -->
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

    <template v-else>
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
        height="calc(100vh - 290px)"
        row-class-name="clickable"
        @row-click="(row) => openItem(row)"
      >
        <el-table-column label="头像" width="60">
          <template #default="{ row }">
            <div class="mini"><PreviewImage :image="row.image" :alt="row.title" /></div>
          </template>
        </el-table-column>
        <el-table-column label="名称" min-width="170" show-overflow-tooltip>
          <template #default="{ row }">{{ row.title }}<span class="sub"> #{{ row.biz_key }}</span></template>
        </el-table-column>
        <el-table-column label="等级" width="80">
          <template #default="{ row }">{{ statOf(row, '等级') || '—' }}</template>
        </el-table-column>
        <el-table-column label="HP" width="90">
          <template #default="{ row }">{{ statOf(row, 'HP') || '—' }}</template>
        </el-table-column>
        <el-table-column label="经验" width="90">
          <template #default="{ row }">{{ statOf(row, '经验') || '—' }}</template>
        </el-table-column>
        <el-table-column label="来源" width="90">
          <template #default="{ row }"><el-tag size="small" :type="row.source === 'demo' ? 'warning' : 'success'" effect="plain">{{ sourceLabel(row.source) }}</el-tag></template>
        </el-table-column>
        <el-table-column label="徽标" width="130">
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

    <AssetCreateDialog v-model="createOpen" category="monster" @created="onCreated" />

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
      @close="onDialogClose"
    >
      <MonsterDetailPanel
        v-if="detail"
        :uid="detailUid"
        :data="detail"
        :assets="{ primary: detail.primary, linked: detail.linked }"
        :tab="activeTab"
        @saved="onDetailSaved"
        @open="onOpenTarget"
        @dirty="(v) => (dirty = v)"
      />
      <el-empty v-else-if="!detailLoading" :image-size="64" description="未找到该怪物" />
      <template #footer>
        <el-button @click="onDialogClose">关闭</el-button>
        <el-button type="primary" :disabled="!detail?.asset_id" @click="gotoPublish(detail?.asset_id)">去发布（主数据）</el-button>
        <el-button v-if="detail?.linked_asset_id" @click="gotoPublish(detail.linked_asset_id)">去发布（演示层）</el-button>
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
import MonsterDetailPanel from '../components/panels/MonsterDetailPanel.vue';
import { buildBadges, emptyStateText } from '../lib/cardModels.js';
import { isInlineEditBlocked } from '../lib/inlineEdit.js';
import {
  STATE, STATE_TEXT, STATE_SUGGESTION, stateFromError, errorText,
} from '../lib/stateModels.js';

const route = useRoute();
const router = useRouter();
const PAGE_SIZE = 60;

const view = ref(route.query.view === 'table' ? 'table' : 'card');
const q = ref(String(route.query.q || ''));
const source = ref(String(route.query.source || ''));
const cls = ref(String(route.query.cls || 'all'));
const missing = ref(route.query.missing === '1' || route.query.missing === 'true');
const sort = ref(String(route.query.sort || ''));
const page = ref(Math.max(Number(route.query.page) || 1, 1));

const items = ref([]);
const total = ref(0);
const facets = ref({ groups: [], sources: { runtime: 0, merged: 0, demo: 0 }, missing_image: 0, boss: 0 });
const meta = ref(null);
const loading = ref(false);
const loadError = ref(null);
const readOnlyMap = ref({});
const createOpen = ref(false);

const monsterGroups = computed(() => {
  const groups = facets.value.groups || [];
  const map = new Map(groups.map((g) => [g.key, g]));
  return [
    { key: 'all', label: '全部', count: map.get('all')?.count || 0 },
    { key: 'normal', label: '普通', count: map.get('normal')?.count || 0 },
    { key: 'elite', label: '精英', count: map.get('elite')?.count || 0 },
    { key: 'boss', label: 'BOSS', count: map.get('boss')?.count || 0 },
  ];
});

const dialogOpen = ref(false);
const detailUid = ref('');
const detail = ref(null);
const detailLoading = ref(false);
const activeTab = ref('attrs');
const dirty = ref(false);

const tabs = [
  { name: 'attrs', label: '属性' },
  { name: 'drops', label: '掉落组' },
  { name: 'maps', label: '出没地图' },
  { name: 'refs', label: '关联' },
  { name: 'source', label: '来源' },
];

const empty = computed(() => emptyStateText({ meta: meta.value, q: q.value.trim(), group: '', total: total.value }));
// 六态（AB-PLAN-118 / CX）：错误态走 stateModels.stateFromError（403→forbidden / 断网→offline / 5xx→error）
const errorState = computed(() => (loadError.value ? stateFromError(loadError.value) : STATE.ERROR));
const errorTitle = computed(() => STATE_TEXT[errorState.value] || STATE_TEXT[STATE.ERROR]);
const readonlyBlocked = computed(() => {
  const ro = isInlineEditBlocked(readOnlyMap.value.monster);
  return { blocked: !!ro.blocked, reason: ro.blocked ? String(ro.reason || '') : '' };
});
const emptyDesc = computed(() => {
  const t = String(empty.value.title || '').trim();
  const h = String(empty.value.hint || '').trim();
  return [t && t !== STATE_TEXT[STATE.EMPTY] ? t : '', h].filter(Boolean).join('；') || STATE_SUGGESTION[STATE.EMPTY];
});
const dialogTitle = computed(() => detail.value?.card?.title || (detailLoading.value ? '加载中…' : '怪物详情'));
const dialogSubtitle = computed(() => {
  const c = detail.value?.card;
  if (!c) return '';
  const src = detail.value?.source === 'merged' ? '合并（运行期 + 演示层）' : detail.value?.source === 'demo' ? '演示层' : '运行期';
  return `${c.subtitle || ''} · ${src}`;
});
const dialogImage = computed(() => detail.value?.card?.image || null);
const dialogBadges = computed(() => {
  if (!detail.value) return [];
  return buildBadges({ ...detail.value.card, source: detail.value.source || detail.value.card?.source });
});

const statOf = (row, label) => {
  const s = (row.stats || []).find((x) => x.label === label);
  return s ? s.value : '';
};
const sourceLabel = (s) => (s === 'merged' ? '合并' : s === 'demo' ? '演示' : s === 'runtime' ? '运行期' : (s || '—'));

function baseQuery() {
  const out = {};
  if (view.value === 'table') out.view = 'table';
  if (q.value.trim()) out.q = q.value.trim();
  if (source.value) out.source = source.value;
  if (cls.value && cls.value !== 'all') out.cls = cls.value;
  if (missing.value) out.missing = '1';
  if (sort.value) out.sort = sort.value;
  if (page.value > 1) out.page = String(page.value);
  if (dialogOpen.value && detailUid.value) out.detail = detailUid.value;
  return out;
}
function applyUrl() {
  router.replace({ path: '/monsters', query: baseQuery() }).catch(() => {});
}

async function load() {
  loading.value = true;
  loadError.value = null;
  try {
    const d = await api('/domain/monsters' + qs({
      cls: cls.value !== 'all' ? cls.value : '',
      q: q.value.trim(),
      source: source.value,
      missing: missing.value ? '1' : '',
      sort: sort.value,
      page: page.value,
      limit: PAGE_SIZE,
    }));
    items.value = d.items || [];
    total.value = d.total || 0;
    facets.value = d.facets || { groups: [], sources: { runtime: 0, merged: 0, demo: 0 }, missing_image: 0, boss: 0 };
    meta.value = d.meta || null;
    if (d.page && d.page !== page.value) page.value = d.page;
  } catch (e) {
    loadError.value = e;
    ElMessage.error(e.message);
    items.value = [];
    total.value = 0;
  } finally { loading.value = false; }
}

function onFilterChange() {
  page.value = 1;
  applyUrl();
  load();
}
function onClassChange(v) {
  cls.value = v;
  onFilterChange();
}
function onPageChange(p) { page.value = p; applyUrl(); load(); }
function onViewChange() { applyUrl(); }

function openItem(item) {
  if (!item || !item.uid) return;
  dirty.value = false;
  activeTab.value = 'attrs';
  dialogOpen.value = true;
  detailUid.value = item.uid;
  applyUrl();
  loadDetailByUid(item.uid);
}

async function loadDetailByUid(uid) {
  detailLoading.value = true;
  detail.value = null;
  try {
    detail.value = await api('/domain/monsters/' + encodeURIComponent(uid));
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
    const d = await api('/domain/monsters' + qs({ asset_id: assetId, limit: 1 }));
    const hit = (d.items || [])[0];
    if (!hit) { ElMessage.warning('未找到该资产对应的怪物'); return; }
    dirty.value = false;
    activeTab.value = 'attrs';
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
function onOpenTarget(target) {
  if (target && target.kind === 'map' && target.assetId) {
    router.push({ path: '/maps', query: { detailAsset: target.assetId } });
  }
}
function onCreated(asset) {
  if (!asset || !asset.id) return;
  load();
  router.replace({ path: '/monsters', query: { detailAsset: asset.id } });
}

watch(() => route.query.detail, (v) => {
  const uid = v ? String(v) : '';
  if (uid) {
    if (detailUid.value !== uid || !dialogOpen.value) {
      dirty.value = false;
      dialogOpen.value = true;
      detailUid.value = uid;
      activeTab.value = 'attrs';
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
  // 只读口径由后端动态下发（怪物 .tres 源未开放写回时 read_only=true），不硬编码分类清单
  api('/categories/monster/editor').then((m) => { readOnlyMap.value = { monster: m }; }).catch(() => {});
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
.total { margin-left: auto; color: var(--text-secondary); font-size: 12px; }
.source-hints { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 10px; }
.hint { color: var(--text-secondary); font-size: 12px; }
.sub { color: var(--text-secondary); font-size: 12px; }
.mini { width: 36px; height: 36px; }
.mini :deep(.preview-image) { width: 36px; height: 36px; }
.pager { display: flex; justify-content: flex-end; margin-top: 10px; }
.state-banner { margin-bottom: 10px; }
.group-tabs { margin-bottom: 10px; }
.group-tabs .cnt { margin-left: 4px; font-size: 11px; color: var(--text-tertiary); }
:deep(.clickable) { cursor: pointer; }
</style>
