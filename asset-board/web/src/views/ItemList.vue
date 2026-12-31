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
        <el-option label="名称 Z→A" value="title_desc" />
      </el-select>
      <el-button type="primary" @click="onFilterChange">查询</el-button>
      <el-button type="success" @click="createOpen = true">新建道具</el-button>
      <el-button v-if="view === 'card'" :type="batchMode ? 'warning' : 'default'" plain @click="toggleBatchMode">
        {{ batchMode ? '退出批量选择' : '批量选择' }}
      </el-button>
      <span class="total">共 {{ total }} 条<span v-if="facets.missing_image" title="缺图数为全库口径（按当前搜索词过滤，不含二级分类/来源筛选）"> · {{ q.trim() ? '当前搜索范围缺图' : '全库缺图' }} {{ facets.missing_image }}</span></span>
    </div>

    <!-- 二级分类 tab（来自 facets.groups，服务端 taxonomy 口径） -->
    <div class="group-tabs">
      <el-radio-group :model-value="group" size="small" @update:model-value="onGroupChange">
        <el-radio-button v-for="g in orderedGroups" :key="g.key" :label="g.key">
          {{ g.label }}<span class="cnt">{{ g.count }}</span>
        </el-radio-button>
      </el-radio-group>
    </div>

    <!-- 三级分类 tab（按可用属性细分，来自 facets.subgroups；仅当前二级分组有细分时显示） -->
    <div v-if="subGroups.length" class="sub-tabs">
      <span class="sub-tabs__label">细分：</span>
      <el-radio-group :model-value="sub" size="small" @update:model-value="onSubChange">
        <el-radio-button label="">全部</el-radio-button>
        <el-radio-button v-for="s in subGroups" :key="s.key" :label="s.key">
          {{ s.label }}<span class="cnt">{{ s.count }}</span>
        </el-radio-button>
      </el-radio-group>
    </div>

    <!-- 来源快捷筛选（演示层默认显示，可一键隐藏） -->
    <div class="source-hints">
      <el-tag size="small" type="info" effect="plain">运行期 {{ facets.sources.runtime || 0 }}</el-tag>
      <el-tag size="small" type="primary" effect="plain">合并 {{ facets.sources.merged || 0 }}</el-tag>
      <el-tag size="small" type="warning" effect="plain" style="cursor: pointer" @click="hideDemo">演示 {{ facets.sources.demo || 0 }}（点此隐藏：只看运行期）</el-tag>
      <span class="hint">合并口径：运行期数据层为主、演示层仅补空字段；演示层单条可筛选隐藏。</span>
    </div>

    <!-- 批量选择浮层 -->
    <div v-if="batchMode && selectedUids.length" class="batch">
      <span>已选 {{ selectedUids.length }} 项</span>
      <el-select v-model="batch.field" placeholder="批量改字段" style="width: 150px">
        <el-option v-for="f in batchFields" :key="f.key" :label="f.label" :value="f.key" />
      </el-select>
      <el-select v-model="batch.op" style="width: 110px">
        <el-option label="设为 set" value="set" />
        <el-option label="乘以 mul" value="mul" />
        <el-option label="加上 add" value="add" />
      </el-select>
      <el-input-number v-model="batch.value" :controls="false" style="width: 110px" />
      <el-button type="primary" :loading="batchBusy" :disabled="!batch.field || batch.value === undefined || batch.value === null" @click="runBatch">预览并执行</el-button>
      <el-button link @click="selectedUids = []">清空选择</el-button>
    </div>

    <!-- 只读分类统一占位（readonly_blocked，不阻断只读浏览） -->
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
    <!-- 卡片网格 -->
    <CardGrid
      v-if="view === 'card'"
      :items="items"
      :loading="loading"
      :total="total"
      :page="page"
      :page-size="60"
      :selectable="batchMode"
      :selected="selectedUids"
      :empty-text="empty.title"
      :empty-hint="empty.hint"
      @update:page="onPageChange"
      @update:selected="(v) => (selectedUids = v)"
      @open="openItem"
    />

    <!-- 表格视图：保留批量选择；列按卡片投影动态取 stats，不再写死 item 字段（AB-029） -->
    <template v-else>
      <el-table
        v-loading="loading"
        :data="items"
        size="small"
        height="calc(100vh - 300px)"
        row-class-name="clickable"
        @selection-change="onTableSelection"
        @row-click="(row, col) => { if (col && col.type !== 'selection') openItem(row); }"
      >
        <el-table-column type="selection" width="40" />
        <el-table-column label="图" width="56">
          <template #default="{ row }">
            <div class="mini"><PreviewImage :image="row.image" :alt="row.title" /></div>
          </template>
        </el-table-column>
        <el-table-column label="名称" min-width="170" show-overflow-tooltip>
          <template #default="{ row }">{{ row.title }}<span class="sub"> #{{ row.biz_key }}</span></template>
        </el-table-column>
        <el-table-column label="二级分类" prop="group_label" width="120" />
        <el-table-column label="来源" width="90">
          <template #default="{ row }"><el-tag size="small" :type="sourceType(row.source)" effect="plain">{{ sourceLabel(row.source) }}</el-tag></template>
        </el-table-column>
        <el-table-column label="关键属性" min-width="260">
          <template #default="{ row }">
            <el-tag v-for="s in (row.stats || []).slice(0, 4)" :key="s.label" size="small" type="info" effect="plain" style="margin: 1px 4px 1px 0">
              {{ s.label }}：{{ s.value }}
            </el-tag>
            <span v-if="!(row.stats || []).length" class="sub">—</span>
          </template>
        </el-table-column>
        <el-table-column v-for="col in inlineColumns" :key="col.field" :label="col.label" width="96">
          <template #default="{ row }">
            <InlineValueEditor
              v-if="row.asset_id"
              :row="row"
              :field="col.field"
              :label="col.label"
              :read-only="inlineColumnReadOnly(col.field)(row.source_category === 'item' ? 'item' : 'original_item')"
              :read-only-reason="inlineReadOnly[row.source_category === 'item' ? 'item' : 'original_item']?.reason || ''"
              :editor-meta="inlineEditorMeta(row)"
              :spec="inlineColumnSpec(row, col.field)"
              @saved="onInlineSaved"
            />
            <span v-else class="sub">—</span>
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

    <AssetCreateDialog v-model="createOpen" category="item" @created="onCreated" />

    <!-- 批量修改结果 -->
    <el-dialog v-model="batchOpen" title="批量修改结果" width="620px">
      <div class="hint">已修改 {{ batchResult.updated }} 条，跳过 {{ batchResult.skipped.length }} 条（只改库内草稿，需到「系统 → 发布回写」确认 diff 后才会写回源文件；合并条目只改运行期主数据）</div>
      <el-table :data="batchResult.preview" size="small" max-height="360" style="margin-top: 8px">
        <el-table-column label="名称" prop="name" min-width="120" show-overflow-tooltip />
        <el-table-column label="旧值" prop="old" width="100" />
        <el-table-column label="新值" prop="new" width="100" />
      </el-table>
      <el-table v-if="batchResult.skipped.length" :data="batchResult.skipped" size="small" max-height="160" style="margin-top: 8px">
        <el-table-column label="跳过" prop="biz_key" width="140" />
        <el-table-column label="原因" prop="reason" />
      </el-table>
    </el-dialog>

    <!-- 详情大弹窗（?detail=<uid> 由页面维护） -->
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
      size="default"
      @close="onDialogClose"
    >
      <ItemDetailPanel
        v-if="detail"
        :uid="detailUid"
        :data="detail"
        :assets="{ primary: detail.primary, linked: detail.linked }"
        :tab="activeTab"
        @saved="onDetailSaved"
        @open="onOpenTarget"
        @dirty="(v) => (dirty = v)"
      />
      <el-empty v-else-if="!detailLoading" :image-size="64" description="未找到该道具" />
      <template #footer>
        <el-button @click="onDialogClose">关闭</el-button>
        <el-button type="primary" :disabled="!detail?.asset_id" @click="gotoPublish(detail?.asset_id)">去发布（主数据）</el-button>
        <el-button v-if="detail?.linked_asset_id" @click="gotoPublish(detail.linked_asset_id)">去发布（演示层）</el-button>
      </template>
    </DetailDialog>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { api, qs } from '../api.js';
import AssetCreateDialog from '../components/AssetCreateDialog.vue';
import CardGrid from '../components/CardGrid.vue';
import StatePlaceholder from '../components/StatePlaceholder.vue';
import DetailDialog from '../components/DetailDialog.vue';
import PreviewImage from '../components/PreviewImage.vue';
import ItemDetailPanel from '../components/panels/ItemDetailPanel.vue';
import InlineValueEditor from '../components/InlineValueEditor.vue';
import { buildBadges, emptyStateText, sortGroups } from '../lib/cardModels.js';
import { inlineFieldsForCategory, inlineFieldSpec, isInlineEditBlocked } from '../lib/inlineEdit.js';
import {
  STATE, STATE_TEXT, STATE_SUGGESTION, stateFromError, errorText,
} from '../lib/stateModels.js';

const route = useRoute();
const router = useRouter();
const PAGE_SIZE = 60;

const view = ref(route.query.view === 'table' ? 'table' : 'card');
const q = ref(String(route.query.q || ''));
const group = ref(String(route.query.group || 'all'));
const sub = ref(String(route.query.sub || ''));
const source = ref(String(route.query.source || ''));
const missing = ref(route.query.missing === '1' || route.query.missing === 'true');
const sort = ref(String(route.query.sort || ''));
const page = ref(Math.max(Number(route.query.page) || 1, 1));

const items = ref([]);
const total = ref(0);
const facets = ref({ groups: [], sources: { runtime: 0, merged: 0, demo: 0 }, missing_image: 0 });
const meta = ref(null);
const readOnlyMap = ref({});
const loading = ref(false);
const loadError = ref(null);
const createOpen = ref(false);

const batchMode = ref(false);
const selectedUids = ref([]);
const batch = reactive({ field: 'price', op: 'set', value: undefined });
const batchFields = [
  { key: 'price', label: '价格（price）' },
  { key: 'max_stack', label: '堆叠上限（max_stack）' },
  { key: 'weight', label: '重量（weight）' },
];
const batchBusy = ref(false);
const batchOpen = ref(false);
const batchResult = ref({ updated: 0, skipped: [], preview: [] });

const dialogOpen = ref(false);
const detailUid = ref('');
const detail = ref(null);
const detailLoading = ref(false);
const activeTab = ref('attrs');
const dirty = ref(false);

const tabs = [
  { name: 'attrs', label: '属性' },
  { name: 'refs', label: '关联' },
  { name: 'source', label: '来源' },
];

const orderedGroups = computed(() => sortGroups(facets.value.groups || []));
// 当前二级分组的三级细分（服务端 facets.subgroups，按可用属性口径）
const subGroups = computed(() => (facets.value.subgroups || {})[group.value] || []);
// 只读分类动态口径：/api/categories/:key/editor 的 read_only 字段（不硬编码分类清单）
const inlineColumns = computed(() => inlineFieldsForCategory('original_item'));
const inlineReadOnly = computed(() => {
  const m = readOnlyMap.value;
  return {
    original_item: isInlineEditBlocked(m.original_item),
    item: isInlineEditBlocked(m.item),
  };
});
function inlineColumnReadOnly(field) {
  // 演示层 item 与运行期 original_item 任一为只读时，该列对对应来源的行禁用
  return (cat) => {
    const ro = inlineReadOnly.value[cat];
    return !!(ro && ro.blocked);
  };
}
function inlineEditorMeta(row) {
  const cat = row?.source_category === 'item' ? 'item' : 'original_item';
  return readOnlyMap.value[cat] || null;
}
function inlineColumnSpec(row, field) {
  const cat = row?.source_category === 'item' ? 'item' : 'original_item';
  const spec = inlineFieldSpec(field);
  if (!spec) return null;
  // 演示层 max_stack 上限 99999，运行期 original_item 上限 9999999
  if (field === 'max_stack' && cat === 'item') return { ...spec, max: 99999 };
  return spec;
}
const empty = computed(() => emptyStateText({ meta: meta.value, q: q.value.trim(), group: group.value, total: total.value }));
// 六态（AB-PLAN-118 / CX）：错误态走 stateModels.stateFromError（403→forbidden / 断网→offline / 5xx→error）
const errorState = computed(() => (loadError.value ? stateFromError(loadError.value) : STATE.ERROR));
const errorTitle = computed(() => STATE_TEXT[errorState.value] || STATE_TEXT[STATE.ERROR]);
const readonlyBlocked = computed(() => {
  const ro = inlineReadOnly.value.original_item;
  return { blocked: !!(ro && ro.blocked), reason: ro && ro.blocked ? String(ro.reason || '') : '' };
});
const emptyDesc = computed(() => {
  const t = String(empty.value.title || '').trim();
  const h = String(empty.value.hint || '').trim();
  return [t && t !== STATE_TEXT[STATE.EMPTY] ? t : '', h].filter(Boolean).join('；') || STATE_SUGGESTION[STATE.EMPTY];
});
const dialogTitle = computed(() => detail.value?.card?.title || (detailLoading.value ? '加载中…' : '道具详情'));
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

const sourceLabel = (s) => (s === 'merged' ? '合并' : s === 'demo' ? '演示' : s === 'runtime' ? '运行期' : (s || '—'));
const sourceType = (s) => (s === 'merged' ? 'primary' : s === 'demo' ? 'warning' : 'success');

function baseQuery() {
  const out = {};
  if (view.value === 'table') out.view = 'table';
  if (q.value.trim()) out.q = q.value.trim();
  if (group.value && group.value !== 'all') out.group = group.value;
  if (sub.value) out.sub = sub.value;
  if (source.value) out.source = source.value;
  if (missing.value) out.missing = '1';
  if (sort.value) out.sort = sort.value;
  if (page.value > 1) out.page = String(page.value);
  if (dialogOpen.value && detailUid.value) out.detail = detailUid.value;
  return out;
}
function applyUrl() {
  router.replace({ path: '/items', query: baseQuery() }).catch(() => {});
}

async function load() {
  loading.value = true;
  loadError.value = null;
  try {
    const d = await api('/domain/items' + qs({
      group: group.value,
      sub: sub.value,
      q: q.value.trim(),
      source: source.value,
      missing: missing.value ? '1' : '',
      sort: sort.value,
      page: page.value,
      limit: PAGE_SIZE,
    }));
    items.value = d.items || [];
    total.value = d.total || 0;
    facets.value = d.facets || { groups: [], sources: { runtime: 0, merged: 0, demo: 0 }, missing_image: 0 };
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
  selectedUids.value = [];
  applyUrl();
  load();
}
function onGroupChange(v) {
  group.value = v;
  sub.value = '';
  onFilterChange();
}
function onSubChange(v) {
  sub.value = String(v || '');
  onFilterChange();
}
function onPageChange(p) {
  page.value = p;
  applyUrl();
  load();
}
function onViewChange() {
  selectedUids.value = [];
  applyUrl();
}
function hideDemo() {
  // 服务端 source 为单值筛选：隐藏演示 = 选「运行期」（只看 runtime）；
  // 需要同时看合并条目时在来源下拉切到「合并」或清空来源。
  source.value = source.value === 'runtime' ? '' : 'runtime';
  onFilterChange();
}
function toggleBatchMode() {
  batchMode.value = !batchMode.value;
  if (!batchMode.value) selectedUids.value = [];
}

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
    detail.value = await api('/domain/items/' + encodeURIComponent(uid));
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
    const d = await api('/domain/items' + qs({ asset_id: assetId, limit: 1 }));
    const hit = (d.items || [])[0];
    if (!hit) { ElMessage.warning('未找到该资产对应的道具'); return; }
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

function onInlineSaved(payload) {
  // 已入草稿并提示去发布；不触发 publish/diff 或 publish
  load();
}

function onDetailSaved() {
  if (detailUid.value) loadDetailByUid(detailUid.value);
  load();
}
function onOpenTarget(target) {
  if (!target) return;
  if (target.kind === 'set' && target.uid) {
    router.push({ path: '/sets', query: { detail: target.uid } });
  } else if (target.kind === 'item' && target.uid) {
    dirty.value = false;
    activeTab.value = 'attrs';
    dialogOpen.value = true;
    detailUid.value = target.uid;
    applyUrl();
    loadDetailByUid(target.uid);
  }
}

function onTableSelection(rows) {
  selectedUids.value = rows.map((r) => String(r.uid));
}

async function runBatch() {
  const ids = items.value.filter((it) => selectedUids.value.includes(String(it.uid))).map((it) => it.asset_id).filter(Boolean);
  if (!ids.length) { ElMessage.warning('没有选中的资产'); return; }
  batchBusy.value = true;
  try {
    const r = await api('/assets/batch', { method: 'POST', body: { ids, op: batch.op, field: batch.field, value: batch.value } });
    batchResult.value = r;
    batchOpen.value = true;
    await load();
  } catch (e) { ElMessage.error(e.message); } finally { batchBusy.value = false; }
}

function onCreated(asset) {
  if (!asset || !asset.id) return;
  load();
  router.replace({ path: '/items', query: { detailAsset: asset.id } });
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
  api('/categories/item/editor').then((m) => { readOnlyMap.value = { ...readOnlyMap.value, item: m }; }).catch(() => {});
  api('/categories/original_item/editor').then((m) => { readOnlyMap.value = { ...readOnlyMap.value, original_item: m }; }).catch(() => {});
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
.group-tabs { margin-bottom: 8px; overflow-x: auto; padding-bottom: 2px; }
.group-tabs :deep(.el-radio-group) { flex-wrap: nowrap; }
.sub-tabs { display: flex; align-items: center; gap: 6px; margin: -2px 0 10px; overflow-x: auto; padding-bottom: 2px; }
.sub-tabs__label { color: var(--text-secondary); font-size: 12px; flex-shrink: 0; }
.sub-tabs :deep(.el-radio-group) { flex-wrap: nowrap; }
.cnt { margin-left: 4px; opacity: 0.7; font-size: 11px; }
.source-hints { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 10px; }
.hint { color: var(--text-secondary); font-size: 12px; }
.batch { display: flex; gap: 8px; align-items: center; background: var(--bg-tertiary); border: 1px solid var(--border); padding: 8px 12px; border-radius: 6px; margin-bottom: 10px; font-size: 13px; flex-wrap: wrap; }
.sub { color: var(--text-secondary); font-size: 12px; }
.mini { width: 36px; height: 36px; }
.mini :deep(.preview-image) { width: 36px; height: 36px; }
.pager { display: flex; justify-content: flex-end; margin-top: 10px; }
.state-banner { margin-bottom: 10px; }
:deep(.clickable) { cursor: pointer; }
</style>
