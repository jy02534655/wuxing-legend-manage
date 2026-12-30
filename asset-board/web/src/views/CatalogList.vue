<template>
  <div class="page">
    <div class="bar">
      <b class="cat">{{ title }}</b>
      <el-tag v-if="readOnlyInfo.readOnly" size="small" type="warning" effect="dark" :title="readOnlyInfo.reason">只读浏览</el-tag>
      <el-tag v-if="editor && editor.mapped === false" size="small" type="info">通用分组（按字段 label）</el-tag>
      <el-tag v-if="isAchievement" size="small" type="warning">8 表合并入口</el-tag>
      <el-button v-if="activeCat === 'quest'" size="small" type="primary" plain @click="$router.push('/quests?view=graph')">任务连线图</el-button>
      <el-button v-if="activeCat === 'shop'" size="small" type="primary" plain @click="$router.push('/quests')">任务管理</el-button>
      <!-- 只读分类（read_only=true）不提供新建入口 -->
      <el-button v-if="!readOnlyInfo.readOnly" size="small" type="success" @click="createOpen = true">新建</el-button>
      <el-radio-group v-model="view" size="small" class="view-switch" @change="onViewChange">
        <el-radio-button label="card">卡片</el-radio-button>
        <el-radio-button label="table">表格</el-radio-button>
      </el-radio-group>
      <el-input v-model="q" placeholder="按名称 / 编号搜索" clearable style="width: 220px" @keyup.enter="reload" @clear="reload" />
      <el-select v-for="f in filters" :key="f.key" v-model="filterVals[f.key]" :placeholder="f.label" clearable filterable style="width: 150px" @change="reload">
        <el-option v-for="o in f.options || []" :key="String(o)" :label="String(o)" :value="o" />
      </el-select>
      <el-checkbox v-if="view === 'card'" v-model="missingOnly" @change="onMissingChange">只看缺图（{{ missingCount }}）</el-checkbox>
      <el-button type="primary" @click="reload">查询</el-button>
      <span class="total">共 {{ total }} 条</span>
      <el-tag v-if="missingOnly && view === 'table'" size="small" type="warning">缺图筛选只作用于卡片视图</el-tag>
    </div>

    <!-- 缺图筛选口径：服务端分页未提供缺图筛选参数，筛选与计数都只作用于当前页，不跨页估算 -->
    <div v-if="view === 'card'" class="missing-scope">
      <span class="hint">计数口径：当前页缺图数（{{ missingCount }} / 本页 {{ rows.length }} 条）；缺图筛选只作用于当前页，分页总数（{{ total }} 条）不变。</span>
    </div>

    <!-- 只读分类提示（原因来自 /api/categories 的 read_only_reason，不硬编码清单） -->
    <el-alert
      v-if="readOnlyInfo.readOnly"
      class="ro-alert"
      type="warning"
      :closable="false"
      show-icon
      :title="`只读浏览：${readOnlyInfo.reason || '该分类未开放写回'}`"
      description="只读分类不提供新建 / 编辑 / 保存入口，发布页同样标记为 blocked（与后端 blocked 口径一致）。"
    />

    <!-- 只读分类统一占位（readonly_blocked，保留上方既有只读提示，不阻断只读浏览） -->
    <StatePlaceholder
      v-if="readonlyBlocked.blocked"
      :state="STATE.READONLY_BLOCKED"
      :title="STATE_TEXT[STATE.READONLY_BLOCKED]"
      :description="readonlyBlocked.reason || STATE_SUGGESTION[STATE.READONLY_BLOCKED]"
      class="state-banner"
    />

    <!-- 成就 8 表合并入口：内部页签切换 -->
    <el-tabs v-if="isAchievement" v-model="activeCat" class="ach-tabs" @tab-change="onAchTabChange">
      <el-tab-pane v-for="t in achTabs" :key="t.key" :name="t.key" :label="`${t.name}（${t.count}）`" />
    </el-tabs>

    <!-- 六态占位（AB-PLAN-118 / CX）：loading / error(retry) / empty 统一走 CF 基座 -->
    <StatePlaceholder
      v-if="loading && !rows.length"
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
      v-else-if="view === 'card' ? !cards.length : !rows.length"
      :state="STATE.EMPTY"
      size="full"
      :title="STATE_TEXT[STATE.EMPTY]"
      :description="emptyDesc"
    />

    <template v-else>
    <!-- 卡片视图（复用 CardGrid / AssetCard / PreviewImage；缺图显式占位） -->
    <CardGrid
      v-if="view === 'card'"
      :items="cards"
      :loading="loading"
      :total="total"
      :page="page"
      :page-size="limit"
      :empty-text="emptyText"
      :empty-hint="emptyHint"
      @update:page="onPageChange"
      @open="openDetail"
    />

    <!-- 表格视图：保留既有列 / 分页 / 筛选 -->
    <template v-else>
      <el-table
        v-loading="loading"
        :data="rows"
        size="small"
        height="calc(100vh - 250px)"
        row-class-name="clickable"
        @row-click="(row) => openDetail(row)"
      >
        <el-table-column label="编号" prop="biz_key" width="170" show-overflow-tooltip />
        <el-table-column v-if="activeCat === 'skill'" label="图标" width="72">
          <template #default="{ row }">
            <div class="mini"><PreviewImage :image="catalogImage(row, activeCat, mediaUrl)" :alt="row.name" /></div>
          </template>
        </el-table-column>
        <el-table-column v-for="c in columns" :key="c.key" :label="c.label" min-width="130" show-overflow-tooltip>
          <template #default="{ row }">{{ fmt(row.cols ? row.cols[c.key] : row[c.key]) }}</template>
        </el-table-column>
        <el-table-column label="状态" width="80">
          <template #default="{ row }">
            <el-tag v-if="row.status === 'draft'" size="small" type="warning">草稿</el-tag>
            <el-tag v-else size="small" type="success">已发布</el-tag>
          </template>
        </el-table-column>
      </el-table>

      <div class="pager">
        <el-pagination v-model:current-page="page" :page-size="limit" :total="total" layout="prev, pager, next, jumper" @current-change="onPageChange" />
      </div>
    </template>
    </template>

    <!-- 新建：只读分类不挂载（且 AssetCreateDialog 自身对 read_only 兜底禁提交） -->
    <AssetCreateDialog v-if="!readOnlyInfo.readOnly" v-model="createOpen" :category="activeCat" @created="onCreated" />

    <!-- 详情大弹窗（?detail=<asset id> 由页面维护；publishable 恒为 false：写回只走「去发布页」两步） -->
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
      :publishable="false"
      size="default"
      @close="onDialogClose"
    >
      <template v-if="detail">
        <!-- 属性页签：可写分类挂 ObjectEditor（PUT 草稿）；只读分类只展示只读字段，不挂可写编辑器 -->
        <div v-if="activeTab === 'attrs'">
          <ObjectEditor
            v-if="!detailReadOnly.readOnly"
            :asset="detail"
            :read-only="false"
            @saved="onDetailSaved"
            @dirty="(v) => (dirty = v)"
          />
          <template v-else>
            <el-alert
              type="warning"
              :closable="false"
              show-icon
              :title="`只读浏览：${detailReadOnly.reason || '该分类未开放写回'}`"
              description="只读分类不渲染可写编辑器，无保存 / 发布入口；完整字段见「完整 JSON」页签。"
              style="margin-bottom: 8px"
            />
            <el-card v-for="g in readOnlyGroups" :key="g.name" shadow="never" class="ro-group">
              <template #header><b>{{ g.name }}</b><span class="ro-count">{{ g.items.length }} 项</span></template>
              <el-descriptions :column="2" size="small" border>
                <el-descriptions-item v-for="it in g.items" :key="it.key" :label="it.label">{{ it.value }}</el-descriptions-item>
              </el-descriptions>
            </el-card>
          </template>
        </div>
        <div v-else-if="activeTab === 'refs'">
          <RefPanel :asset-id="detail.id" :category="detail.category" :refresh="tick" />
        </div>
        <div v-else-if="activeTab === 'raw'">
          <pre class="raw">{{ JSON.stringify(detail.data, null, 2) }}</pre>
        </div>
      </template>
      <div v-else-if="detailLoading" class="hint">加载中…</div>
      <el-empty v-else :image-size="64" description="未找到该记录" />

      <template #footer>
        <el-button @click="onDialogClose">关闭</el-button>
        <el-button v-if="!detailReadOnly.readOnly" type="primary" :disabled="!detail" @click="gotoPublish">去发布（写回源文件）</el-button>
        <span v-if="!detailReadOnly.readOnly" class="hint foot-hint">保存只改库内草稿；写回源文件需到「系统 → 发布回写」确认 diff</span>
        <span v-else class="hint foot-hint">只读分类：无保存 / 发布入口</span>
      </template>
    </DetailDialog>
  </div>
</template>

<script setup>
import { computed, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { api, qs, mediaUrl } from '../api.js';
import AssetCreateDialog from '../components/AssetCreateDialog.vue';
import CardGrid from '../components/CardGrid.vue';
import StatePlaceholder from '../components/StatePlaceholder.vue';
import DetailDialog from '../components/DetailDialog.vue';
import ObjectEditor from '../components/ObjectEditor.vue';
import PreviewImage from '../components/PreviewImage.vue';
import RefPanel from '../components/RefPanel.vue';
import { ACHIEVEMENT_CATEGORIES } from '../navigation.js';
import {
  catalogCard,
  catalogImage,
  catalogEmptyText,
  catalogListQuery,
  pickView,
  readOnlyFieldGroups,
  resolveReadOnly,
  VIEW_STORAGE_KEY,
} from '../lib/catalogCardModel.js';
import { countMissing, filterMissing } from '../lib/missingFilter.js';
import {
  STATE, STATE_TEXT, STATE_SUGGESTION, stateFromError, errorText,
} from '../lib/stateModels.js';

const route = useRoute();
const router = useRouter();
const isAchievement = computed(() => route.params.category === 'achievement');
const activeCat = ref(String(route.params.category || ''));
const createOpen = ref(false);
const editor = ref(null);
const categories = ref(null);
const rows = ref([]);
const total = ref(0);
const page = ref(Math.max(Number(route.query.page) || 1, 1));
const limit = ref(50);
const loading = ref(false);
const loadError = ref(null);
const q = ref(String(route.query.q || ''));
// 缺图筛选（AB-PLAN-50）：卡片视图专用；计数口径 = 当前页（服务端分页未提供缺图筛选参数）
const missingOnly = ref(route.query.missing === '1' || route.query.missing === 'true');
const filterVals = reactive({});
const achTabs = ref([]);

function storedView() {
  try { return localStorage.getItem(VIEW_STORAGE_KEY) || ''; } catch { return ''; }
}
const view = ref(pickView(route.query.view, storedView(), 'card'));

// 详情大弹窗状态
const dialogOpen = ref(false);
const detailId = ref('');
const detail = ref(null);
const detailLoading = ref(false);
const activeTab = ref('attrs');
const dirty = ref(false);
const tick = ref(0);

const tabs = computed(() => [
  { name: 'attrs', label: detailReadOnly.value.readOnly ? '只读详情' : '属性' },
  { name: 'refs', label: '关联' },
  { name: 'raw', label: '完整 JSON' },
]);

const filters = computed(() => (editor.value?.filters || []).filter((f) => f.kind === 'enum' && f.options && f.options.length));
const title = computed(() => {
  if (isAchievement.value) {
    const t = achTabs.value.find((x) => x.key === activeCat.value);
    return `成就 · ${t ? t.name : activeCat.value}`;
  }
  return editor.value?.title || activeCat.value;
});

// 列表列：编号 + 名称 + 常改分组（或第一组）里的前 5 个字段
const columns = computed(() => {
  if (!editor.value) return [];
  const keyField = editor.value.key_field;
  const nameField = editor.value.name_field;
  const quick = editor.value.groups.find((g) => (editor.value.quick || []).includes(g.name)) || editor.value.groups[0];
  const seen = new Set([keyField, nameField]);
  const out = [];
  for (const f of quick ? quick.fields : []) {
    if (seen.has(f.key)) continue;
    seen.add(f.key);
    out.push({ key: f.key, label: f.label });
    if (out.length >= 5) break;
  }
  return out;
});

function catMetaOf(key) {
  const list = categories.value;
  if (!Array.isArray(list)) return null;
  return list.find((c) => c && c.key === key) || null;
}

// 只读判定：/api/categories 的 read_only 字段优先，缺失时回退到 /api/categories/:key/editor 的同名字段
const readOnlyInfo = computed(() => resolveReadOnly(catMetaOf(activeCat.value), editor.value));

const allCards = computed(() => rows.value.map((r) => catalogCard(r, {
  category: activeCat.value,
  columns: columns.value,
  toUrl: mediaUrl,
  readOnly: readOnlyInfo.value.readOnly,
})));
// 缺图计数口径：当前页（服务端分页未提供缺图筛选参数），不跨页估算
const missingCount = computed(() => countMissing(allCards.value));
const cards = computed(() => filterMissing(allCards.value, missingOnly.value));

const empty = computed(() => {
  if (missingOnly.value) {
    return { title: '本页没有缺图卡片', hint: '缺图筛选只作用于当前页，可翻页查看其它页或取消「只看缺图」' };
  }
  return catalogEmptyText({ q: q.value });
});
const emptyText = computed(() => empty.value.title);
const emptyHint = computed(() => empty.value.hint);
// 六态（AB-PLAN-118 / CX）：错误态走 stateModels.stateFromError（403→forbidden / 断网→offline / 5xx→error）
const errorState = computed(() => (loadError.value ? stateFromError(loadError.value) : STATE.ERROR));
const errorTitle = computed(() => STATE_TEXT[errorState.value] || STATE_TEXT[STATE.ERROR]);
const readonlyBlocked = computed(() => ({
  blocked: !!readOnlyInfo.value.readOnly,
  reason: String(readOnlyInfo.value.reason || ''),
}));
const emptyDesc = computed(() => {
  const t = String(empty.value.title || '').trim();
  const h = String(empty.value.hint || '').trim();
  return [t && t !== STATE_TEXT[STATE.EMPTY] ? t : '', h].filter(Boolean).join('；') || STATE_SUGGESTION[STATE.EMPTY];
});

const detailReadOnly = computed(() => {
  const d = detail.value;
  if (!d || d.category === activeCat.value) return readOnlyInfo.value;
  return resolveReadOnly(catMetaOf(d.category), null);
});
const readOnlyGroups = computed(() => readOnlyFieldGroups((detail.value && detail.value.editor) || editor.value, detail.value && detail.value.data));

const dialogTitle = computed(() => detail.value?.name || (detailLoading.value ? '加载中…' : '记录详情'));
const dialogSubtitle = computed(() => {
  const d = detail.value;
  if (!d) return '';
  const parts = [];
  if (d.biz_key !== undefined && d.biz_key !== null && d.biz_key !== '') parts.push('#' + d.biz_key);
  parts.push(d.category);
  if (d.source_path) parts.push('来源：' + d.source_path);
  return parts.join(' · ');
});
const dialogImage = computed(() => (detail.value ? catalogImage(detail.value, detail.value.category, mediaUrl) : null));
const dialogBadges = computed(() => {
  const d = detail.value;
  if (!d) return [];
  const out = [{ label: d.status === 'draft' ? '草稿' : '已发布', type: d.status === 'draft' ? 'warning' : 'success' }];
  if (detailReadOnly.value.readOnly) out.push({ label: '只读浏览', type: 'warning' });
  return out;
});

function fmt(v) {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? '是' : '否';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

function listPath() {
  return isAchievement.value ? '/catalog/achievement' : `/catalog/${activeCat.value}`;
}
function applyUrl() {
  const query = catalogListQuery({ q: q.value, page: page.value, view: view.value, detail: dialogOpen.value ? detailId.value : '' });
  if (missingOnly.value) query.missing = '1';
  router.replace({ path: listPath(), query }).catch(() => {});
}

async function load() {
  if (!activeCat.value) return;
  loading.value = true;
  loadError.value = null;
  try {
    const filter = {};
    for (const [k, v] of Object.entries(filterVals)) if (v !== '' && v !== null && v !== undefined) filter[k] = v;
    const d = await api('/assets' + qs({
      category: activeCat.value, q: q.value, page: page.value, limit: limit.value,
      columns: columns.value.map((c) => c.key).join(','),
      filter: Object.keys(filter).length ? JSON.stringify(filter) : '',
    }));
    rows.value = d.items || [];
    total.value = d.total || 0;
  } catch (e) { loadError.value = e; ElMessage.error(e.message); } finally { loading.value = false; }
}
function reload() { page.value = 1; applyUrl(); load(); }
// 缺图筛选变化：回到第 1 页重取当前页结果（计数口径 = 当前页）
function onMissingChange() { reload(); }

function onPageChange(p) {
  page.value = Number(p) || 1;
  applyUrl();
  load();
}

function onViewChange() {
  try { localStorage.setItem(VIEW_STORAGE_KEY, view.value); } catch { /* 忽略 */ }
  applyUrl();
}

async function ensureCategories() {
  if (Array.isArray(categories.value)) return categories.value;
  try { categories.value = (await api('/categories')) || []; } catch { categories.value = []; }
  return categories.value;
}

async function init(resetPage = true) {
  if (!activeCat.value) return;
  if (resetPage) page.value = 1;
  editor.value = null;
  rows.value = [];
  total.value = 0;
  for (const k of Object.keys(filterVals)) delete filterVals[k];
  await ensureCategories();
  try {
    editor.value = await api(`/categories/${activeCat.value}/editor`);
  } catch (e) { ElMessage.error(e.message); }
  load();
}

async function loadAchievementTabs() {
  try {
    const cats = await ensureCategories();
    const byKey = new Map((cats || []).map((c) => [c.key, c]));
    achTabs.value = ACHIEVEMENT_CATEGORIES
      .filter((k) => byKey.has(k))
      .map((k) => ({ key: k, name: byKey.get(k).name || k, count: Number(byKey.get(k).asset_count) || 0 }));
    if (isAchievement.value && achTabs.value.length && !achTabs.value.some((t) => t.key === activeCat.value)) {
      activeCat.value = achTabs.value[0].key;
    }
  } catch { achTabs.value = []; }
}

function onAchTabChange() {
  init(true);
}

// ── 详情大弹窗（?detail=<id> 深链；关闭清 query 回原列表位置）──

function openDetail(row) {
  // 卡片视图传进来的是 catalogCard（asset_id），表格视图是 /assets 行（id）
  const id = row && (row.id || row.asset_id);
  if (!id) return;
  dirty.value = false;
  activeTab.value = 'attrs';
  detailId.value = id;
  detail.value = null;
  dialogOpen.value = true;
  applyUrl();
  loadDetail(id);
}

async function loadDetail(id) {
  if (!id) return;
  detailLoading.value = true;
  try {
    detail.value = await api(`/assets/${id}`);
  } catch (e) {
    ElMessage.error(e.message);
    detail.value = null;
    detailId.value = '';
    dialogOpen.value = false;
    applyUrl();
  } finally { detailLoading.value = false; }
}

function onDetailSaved() {
  tick.value++;
  if (detailId.value) loadDetail(detailId.value);
  load();
}

function gotoPublish() {
  const id = detail.value && detail.value.id;
  if (!id) return;
  router.push({ path: '/system/publish', query: { asset: id } });
}

function onDialogClose() {
  if (!dialogOpen.value && !detailId.value) return;
  dialogOpen.value = false;
  detailId.value = '';
  detail.value = null;
  dirty.value = false;
  applyUrl();
}

function onCreated(asset) {
  load();
  if (asset && asset.id) {
    dirty.value = false;
    activeTab.value = 'attrs';
    detailId.value = asset.id;
    detail.value = null;
    dialogOpen.value = true;
    applyUrl();
    loadDetail(asset.id);
  }
}

function openDetailFromQuery() {
  const id = route.query.detail ? String(route.query.detail) : '';
  if (!id) return;
  dirty.value = false;
  activeTab.value = 'attrs';
  detailId.value = id;
  dialogOpen.value = true;
  loadDetail(id);
}

watch(() => route.params.category, async (cat) => {
  const c = String(cat || '');
  activeCat.value = c;
  missingOnly.value = false;
  if (c === 'achievement') {
    await loadAchievementTabs();
    await init(true);
  } else {
    await init(true);
  }
  openDetailFromQuery();
});

// 缺图筛选深链：地址栏 missing=1 / 前进后退同步
watch(() => route.query.missing, (v) => {
  const next = v === '1' || v === 'true';
  if (next !== missingOnly.value) missingOnly.value = next;
});

watch(() => route.query.detail, (v) => {
  const id = v ? String(v) : '';
  if (id) {
    if (detailId.value !== id || !dialogOpen.value) {
      dirty.value = false;
      activeTab.value = 'attrs';
      detailId.value = id;
      detail.value = null;
      dialogOpen.value = true;
      loadDetail(id);
    }
  } else if (dialogOpen.value) {
    dialogOpen.value = false;
    detailId.value = '';
    detail.value = null;
    dirty.value = false;
  }
});

if (route.params.category === 'achievement') {
  loadAchievementTabs().then(() => init(false)).then(openDetailFromQuery);
} else {
  init(false).then(openDetailFromQuery);
}
</script>

<style scoped>
.bar { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; background: var(--bg-card); padding: 10px 12px; border-radius: 6px; margin-bottom: 10px; }
.cat { font-size: 14px; }
.total { margin-left: auto; color: var(--text-secondary); font-size: 12px; }
.pager { display: flex; justify-content: flex-end; margin-top: 10px; }
.ach-tabs { margin-bottom: 8px; }
.ro-alert { margin-bottom: 10px; }
.ro-state { margin-bottom: 10px; }
.state-banner { margin-bottom: 10px; }
.ro-group { margin-bottom: 8px; }
.ro-count { margin-left: 8px; color: var(--text-secondary); font-size: 12px; }
.hint { color: var(--text-secondary); font-size: 12px; }
.missing-scope { margin-bottom: 8px; }
.foot-hint { align-self: center; }
.raw { font-size: 12px; background: var(--bg-tertiary); padding: 10px; border-radius: 4px; max-height: 60vh; overflow: auto; margin: 0; }
.view-switch { flex: none; }
:deep(.clickable) { cursor: pointer; }
.mini :deep(.preview-image) { width: 36px; height: 36px; }
</style>
