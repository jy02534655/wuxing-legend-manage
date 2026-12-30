<template>
  <div class="page">
    <div class="bar">
      <el-radio-group v-model="view" size="small" @change="onViewChange">
        <el-radio-button label="card">卡片</el-radio-button>
        <el-radio-button label="table">表格</el-radio-button>
      </el-radio-group>
      <el-input v-model="filters.q" placeholder="按套装名 / 编号搜索" clearable style="width: 220px" @keyup.enter="onFilterChange" @clear="onFilterChange" />
      <el-button type="primary" @click="onFilterChange">查询</el-button>
      <span class="total">共 {{ total }} 套<span v-if="filterActive">（全部 {{ records.length }} 套）</span></span>
    </div>

    <!-- 汇总条：全部由 /api/domain/sets 卡片与 equip_set 原始 members/bonuses 复算，不硬编码 -->
    <div class="summary" data-testid="sets-summary">
      <div class="metric"><span class="m-num">{{ overview.setCount }}</span><span class="m-label">套装</span></div>
      <div class="metric"><span class="m-num">{{ overview.memberCount }}</span><span class="m-label">成员</span></div>
      <div class="metric"><span class="m-num">{{ overview.bonusCount }}</span><span class="m-label">加成条目</span></div>
      <div class="metric" :class="{ warn: itemsLoaded && overview.missingSetCount > 0 }">
        <span class="m-num">{{ itemsLoaded ? overview.missingSetCount : '—' }}</span><span class="m-label">缺成员套</span>
      </div>
      <div class="metric"><span class="m-num">{{ overview.missingImageCount }}</span><span class="m-label">缺图</span></div>
      <span class="hint">计数由 /api/domain/sets 卡片与 equip_set 成员/加成复算；缺成员 = 成员编号在 original_item 中找不到</span>
    </div>

    <div class="filters">
      <el-select v-model="filters.cls" size="small" style="width: 150px" placeholder="全部职业" @change="onFilterChange">
        <el-option label="全部职业" value="" />
        <el-option v-for="c in overview.classCounts" :key="c.class" :label="`${c.label}（${c.count}）`" :value="c.class" />
      </el-select>
      <el-select v-model="filters.parts" size="small" style="width: 150px" placeholder="全部部件数" @change="onFilterChange">
        <el-option label="全部部件数" value="" />
        <el-option v-for="p in overview.partCounts" :key="p.parts" :label="`${p.parts} 件（${p.count}）`" :value="String(p.parts)" />
      </el-select>
      <el-input
        v-model="filters.stat"
        size="small"
        style="width: 210px"
        placeholder="加成属性（暴击 / 攻击 / MaxDC）"
        clearable
        :disabled="!rawLoaded"
        @keyup.enter="onFilterChange"
        @change="onFilterChange"
        @clear="onFilterChange"
      />
      <el-select v-model="filters.complete" size="small" style="width: 170px" placeholder="成员完整性：全部" :disabled="!itemsLoaded" @change="onFilterChange">
        <el-option label="成员完整性：全部" value="" />
        <el-option label="成员完整" value="complete" />
        <el-option label="缺成员" value="missing" />
      </el-select>
      <el-checkbox v-model="missingOnly" @change="onFilterChange">只看缺图（{{ missingCount }}）</el-checkbox>
      <el-button size="small" :disabled="!filterActive" @click="resetFilters">重置筛选</el-button>
      <span class="hint" v-if="filterActive">筛选命中 {{ total }} / {{ records.length }} 套</span>
      <span class="hint missing-scope">计数口径：当前搜索/筛选结果内的缺图套数（{{ missingCount }} 套）；套装已全量加载，不跨页估算；卡片 / 表格两视图共用同一筛选结果</span>
      <span class="hint" v-if="!rawLoaded">成员/加成明细加载中，加成属性筛选稍后可用…</span>
      <span class="hint" v-if="!itemsLoaded">原版道具索引加载中，成员完整性筛选稍后可用…</span>
    </div>

    <div class="source-hints">
      <el-tag size="small" type="info" effect="plain">来源：original/set_bonuses.json（equip_set，{{ records.length || serverTotal }} 套）</el-tag>
      <span class="hint">套装本期只读；成员可跳转到对应道具弹窗（R 层 original_item），反向从道具的「所属套装」chip 跳回。</span>
    </div>

    <!-- 只读分类统一占位（readonly_blocked，不阻断只读浏览；来源 /api/categories/equip_set/editor 动态字段） -->
    <StatePlaceholder
      v-if="readonlyBlocked.blocked"
      :state="STATE.READONLY_BLOCKED"
      :title="STATE_TEXT[STATE.READONLY_BLOCKED]"
      :description="readonlyBlocked.reason || STATE_SUGGESTION[STATE.READONLY_BLOCKED]"
      class="state-banner"
    />

    <!-- 六态占位（AB-PLAN-118 / CX）：loading / error(retry) / empty 统一走 CF 基座 -->
    <StatePlaceholder
      v-if="loading && !records.length"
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
      :page="pageInfo.page"
      :page-size="PAGE_SIZE"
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
        height="calc(100vh - 320px)"
        row-class-name="clickable"
        @row-click="(row) => openItem(row)"
      >
        <el-table-column label="图" width="56">
          <template #default="{ row }">
            <div class="mini"><PreviewImage :image="row.image" :alt="row.title" /></div>
          </template>
        </el-table-column>
        <el-table-column label="套装名" min-width="180" show-overflow-tooltip>
          <template #default="{ row }">{{ row.title }}<span class="sub"> #{{ row.biz_key }}</span></template>
        </el-table-column>
        <el-table-column label="部件数" width="88">
          <template #default="{ row }">{{ row.partCount ?? '—' }}</template>
        </el-table-column>
        <el-table-column label="加成条数" width="96">
          <template #default="{ row }">{{ row.bonusCount ?? '—' }}</template>
        </el-table-column>
        <el-table-column label="职业" min-width="150" show-overflow-tooltip>
          <template #default="{ row }">{{ row.classText || '—' }}</template>
        </el-table-column>
        <el-table-column label="成员完整性" width="120">
          <template #default="{ row }">
            <el-tag size="small" :type="row.completenessType">
              {{ row.completeness === 'missing' ? `缺 ${row.missingMemberIds.length} 件` : row.completenessLabel }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="84">
          <template #default="{ row }">
            <el-tag size="small" :type="row.status === 'draft' ? 'warning' : 'success'">{{ row.status === 'draft' ? '草稿' : '已发布' }}</el-tag>
          </template>
        </el-table-column>
      </el-table>
      <div class="pager">
        <el-pagination :current-page="pageInfo.page" :page-size="PAGE_SIZE" :total="total" layout="total, prev, pager, next, jumper" background @current-change="onPageChange" />
      </div>
    </template>
    </template>

    <DetailDialog
      v-model="dialogOpen"
      :title="dialogTitle"
      :subtitle="dialogSubtitle"
      :image="dialogImage"
      :badges="dialogBadges"
      :tabs="tabs"
      v-model:active-tab="activeTab"
      :loading="detailLoading"
      size="default"
      @close="onDialogClose"
    >
      <SetDetailPanel
        v-if="detail"
        :uid="detailUid"
        :data="detail"
        :assets="{ primary: null, linked: null }"
        :tab="activeTab"
        :item-ids="itemIds"
        @open="onOpenTarget"
      />
      <el-empty v-else-if="!detailLoading" :image-size="64" description="未找到该套装" />
      <template #footer>
        <el-button @click="onDialogClose">关闭</el-button>
        <span class="hint footer-hint">套装写回（equip_set）本期只读，发布后议</span>
      </template>
    </DetailDialog>
  </div>
</template>

<script setup>
// SetList — 套装（equip_set，只读）列表：卡片/表格切换 + 筛选（职业 / 部件数 / 加成属性 / 成员完整性）+ 真实计数汇总条
// 数据来源：/api/domain/sets（卡片，分页拉全后本地筛选与分页）、/api/assets?category=equip_set（成员/加成/必需部件明细）、
//           /api/assets?category=original_item（原版道具索引，用于判定缺成员）。全部只读，无写回入口。
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { api, qs } from '../api.js';
import CardGrid from '../components/CardGrid.vue';
import StatePlaceholder from '../components/StatePlaceholder.vue';
import DetailDialog from '../components/DetailDialog.vue';
import PreviewImage from '../components/PreviewImage.vue';
import SetDetailPanel from '../components/panels/SetDetailPanel.vue';
import { buildBadges, emptyStateText } from '../lib/cardModels.js';
import { isInlineEditBlocked } from '../lib/inlineEdit.js';
import { countMissing, filterMissing } from '../lib/missingFilter.js';
import {
  STATE, STATE_TEXT, STATE_SUGGESTION, stateFromError, errorText,
} from '../lib/stateModels.js';
import {
  PAGE_SIZE,
  buildSetRecords,
  filterSets,
  isFilterActive,
  normalizeFilters,
  paginateSets,
  summarizeSets,
} from '../lib/setStats.js';

const route = useRoute();
const router = useRouter();

const view = ref(route.query.view === 'table' ? 'table' : 'card');
const filters = ref(normalizeFilters({
  q: route.query.q,
  cls: route.query.cls,
  parts: route.query.parts,
  stat: route.query.stat,
  complete: route.query.complete,
}));
const page = ref(Math.max(Number(route.query.page) || 1, 1));
// 缺图筛选（AB-PLAN-50）：与搜索 / 职业 / 部件数 / 加成 / 成员完整性筛选并存，URL 同步 missing=1
const missingOnly = ref(route.query.missing === '1' || route.query.missing === 'true');

const cards = ref([]);
const rawByKey = ref(new Map());
const itemIds = ref(null);
const rawLoaded = ref(false);
const itemsLoaded = ref(false);
const serverTotal = ref(0);
const meta = ref(null);
const loading = ref(false);
const loadError = ref(null);
const setEditor = ref(null);

const dialogOpen = ref(false);
const detailUid = ref('');
const detail = ref(null);
const detailLoading = ref(false);
const activeTab = ref('overview');

const tabs = [
  { name: 'overview', label: '综合概览' },
  { name: 'members', label: '部件成员' },
  { name: 'bonuses', label: '套装加成' },
  { name: 'required', label: '必需部件' },
];

// ── 数据加载 ──
async function fetchAllSetCards() {
  const out = [];
  let total = 0;
  for (let p = 1; p <= 20; p += 1) {
    const d = await api('/domain/sets' + qs({ page: p, limit: 200 }));
    if (p === 1) total = d.total || 0;
    const got = d.items || [];
    out.push(...got);
    if (!got.length || out.length >= total) break;
  }
  return { cards: out, total };
}

// equip_set 原始明细（members / bonuses / required_item_ids）：一次拉全，供加成属性筛选与缺成员判定
async function fetchEquipSetRaw() {
  const map = new Map();
  for (let p = 1; p <= 20; p += 1) {
    const d = await api('/assets' + qs({ category: 'equip_set', limit: 500, page: p, columns: 'members,bonuses,required_item_ids' }));
    const rows = d.items || [];
    for (const r of rows) {
      const cols = r.cols || {};
      map.set(String(r.biz_key), {
        members: Array.isArray(cols.members) ? cols.members : [],
        bonuses: Array.isArray(cols.bonuses) ? cols.bonuses : [],
        required_item_ids: Array.isArray(cols.required_item_ids) ? cols.required_item_ids : [],
      });
    }
    if (!rows.length || !d.has_more) break;
  }
  return map;
}

// 原版道具索引：只取 biz_key 集合，用于判定「成员是否找到原版道具」
async function fetchItemIdSet() {
  const ids = new Set();
  for (let p = 1; p <= 40; p += 1) {
    const d = await api('/assets' + qs({ category: 'original_item', limit: 500, page: p }));
    const rows = d.items || [];
    for (const r of rows) ids.add(String(r.biz_key));
    if (!rows.length || !d.has_more) break;
  }
  return ids;
}

async function load() {
  loading.value = true;
  loadError.value = null;
  try {
    const res = await fetchAllSetCards();
    cards.value = res.cards;
    serverTotal.value = res.total;
    meta.value = { imported: (res.total || 0) > 0 };
  } catch (e) {
    loadError.value = e;
    ElMessage.error(e.message);
    cards.value = [];
    serverTotal.value = 0;
    meta.value = { imported: true };
  } finally { loading.value = false; }
  loadRaw();
  loadItemIds();
}

async function loadRaw() {
  try {
    rawByKey.value = await fetchEquipSetRaw();
    rawLoaded.value = true;
  } catch (e) {
    rawLoaded.value = false;
    ElMessage.warning('套装成员/加成明细加载失败：' + e.message + '（加成属性筛选暂不可用）');
  }
}

async function loadItemIds() {
  try {
    itemIds.value = await fetchItemIdSet();
    itemsLoaded.value = true;
  } catch (e) {
    itemIds.value = null;
    itemsLoaded.value = false;
    ElMessage.warning('原版道具索引加载失败：' + e.message + '（成员完整性筛选暂不可用）');
  }
}

// ── 记录 / 汇总 / 筛选 / 分页（全部本地复算，不硬编码） ──
const records = computed(() => buildSetRecords(cards.value, rawByKey.value, itemIds.value));
const overview = computed(() => summarizeSets(records.value));
const filterActive = computed(() => isFilterActive(filters.value) || missingOnly.value);
// 明细/索引未就绪时，对应的筛选条件不参与过滤（避免把「未加载」误判成「无结果」）
const effectiveFilters = computed(() => ({
  ...filters.value,
  stat: rawLoaded.value ? filters.value.stat : '',
  complete: itemsLoaded.value ? filters.value.complete : '',
}));
// 缺图筛选口径：基于服务端返回的套装结果集（一次性全量加载），计数 = 当前搜索/筛选结果内的缺图套数
const baseFiltered = computed(() => filterSets(records.value, effectiveFilters.value));
const missingCount = computed(() => countMissing(baseFiltered.value));
const filtered = computed(() => filterMissing(baseFiltered.value, missingOnly.value));
const pageInfo = computed(() => paginateSets(filtered.value, page.value, PAGE_SIZE));
const items = computed(() => pageInfo.value.items);
const total = computed(() => filtered.value.length);

watch(pageInfo, (p) => { if (p.page !== page.value) page.value = p.page; });
watch(filters, () => { if (page.value !== 1) page.value = 1; }, { deep: true });
// 地址栏/前进后退改 query 时同步筛选（页面自己 applyUrl 写回的值与当前一致，不会触发改动）
watch(
  () => [route.query.q, route.query.cls, route.query.parts, route.query.stat, route.query.complete],
  (arr) => {
    const next = normalizeFilters({ q: arr[0], cls: arr[1], parts: arr[2], stat: arr[3], complete: arr[4] });
    if (JSON.stringify(next) !== JSON.stringify(normalizeFilters(filters.value))) filters.value = next;
  },
);

// 缺图筛选深链：地址栏 missing=1 / 前进后退同步
watch(() => route.query.missing, (v) => {
  const next = v === '1' || v === 'true';
  if (next !== missingOnly.value) {
    missingOnly.value = next;
    page.value = 1;
  }
});

const empty = computed(() => {
  if (filterActive.value) {
    return { title: '没有匹配的套装', hint: '可调整职业 / 部件数 / 加成属性 / 成员完整性 / 只看缺图筛选，或点击「重置筛选」' };
  }
  return emptyStateText({ meta: meta.value, q: filters.value.q, group: '', total: total.value });
});
// 六态（AB-PLAN-118 / CX）：错误态走 stateModels.stateFromError（403→forbidden / 断网→offline / 5xx→error）
const errorState = computed(() => (loadError.value ? stateFromError(loadError.value) : STATE.ERROR));
const errorTitle = computed(() => STATE_TEXT[errorState.value] || STATE_TEXT[STATE.ERROR]);
const readonlyBlocked = computed(() => {
  if (!setEditor.value) return { blocked: true, reason: '套装本期只读：equip_set 未开放写回，列表与详情仅提供只读浏览' };
  const ro = isInlineEditBlocked(setEditor.value);
  return { blocked: !!ro.blocked, reason: ro.blocked ? String(ro.reason || '') : '' };
});
const emptyDesc = computed(() => {
  const t = String(empty.value.title || '').trim();
  const h = String(empty.value.hint || '').trim();
  return [t && t !== STATE_TEXT[STATE.EMPTY] ? t : '', h].filter(Boolean).join('；') || STATE_SUGGESTION[STATE.EMPTY];
});
const dialogTitle = computed(() => detail.value?.name || detail.value?.card?.title || (detailLoading.value ? '加载中…' : '套装详情'));
const dialogSubtitle = computed(() => detail.value?.card?.subtitle || '');
const dialogImage = computed(() => detail.value?.card?.image || null);
const dialogBadges = computed(() => (detail.value ? buildBadges(detail.value.card || {}) : []));

function baseQuery() {
  const out = {};
  if (view.value === 'table') out.view = 'table';
  const f = normalizeFilters(filters.value);
  if (f.q) out.q = f.q;
  if (f.cls) out.cls = f.cls;
  if (f.parts !== '') out.parts = f.parts;
  if (f.stat) out.stat = f.stat;
  if (f.complete) out.complete = f.complete;
  if (missingOnly.value) out.missing = '1';
  if (page.value > 1) out.page = String(page.value);
  if (dialogOpen.value && detailUid.value) out.detail = detailUid.value;
  return out;
}
function applyUrl() {
  router.replace({ path: '/sets', query: baseQuery() }).catch(() => {});
}

function onFilterChange() { page.value = 1; applyUrl(); }
function resetFilters() {
  filters.value = normalizeFilters({});
  missingOnly.value = false;
  page.value = 1;
  applyUrl();
}
function onPageChange(p) { page.value = p; applyUrl(); }
function onViewChange() { applyUrl(); }

function openItem(item) {
  if (!item || !item.uid) return;
  activeTab.value = 'overview';
  dialogOpen.value = true;
  detailUid.value = item.uid;
  applyUrl();
  loadDetailByUid(item.uid);
}

async function loadDetailByUid(uid) {
  detailLoading.value = true;
  detail.value = null;
  try {
    const setId = String(uid).startsWith('set:') ? String(uid).slice(4) : String(uid);
    detail.value = await api('/domain/sets/' + encodeURIComponent(setId));
  } catch (e) {
    ElMessage.error(e.message);
    detailUid.value = '';
    dialogOpen.value = false;
    applyUrl();
  } finally { detailLoading.value = false; }
}

function onDialogClose() {
  if (!dialogOpen.value && !detailUid.value) return;
  dialogOpen.value = false;
  detailUid.value = '';
  detail.value = null;
  applyUrl();
}
function onOpenTarget(target) {
  if (target && target.kind === 'item' && target.uid) {
    router.push({ path: '/items', query: { detail: target.uid } });
  }
}

watch(() => route.query.detail, (v) => {
  const uid = v ? String(v) : '';
  if (uid) {
    if (detailUid.value !== uid || !dialogOpen.value) {
      dialogOpen.value = true;
      detailUid.value = uid;
      activeTab.value = 'overview';
      loadDetailByUid(uid);
    }
  } else if (dialogOpen.value) {
    dialogOpen.value = false;
    detailUid.value = '';
    detail.value = null;
  }
});

onMounted(() => {
  load();
  // 只读口径由后端动态下发（/api/categories/equip_set/editor 的 read_only）；拉取失败时保持只读默认提示
  api('/categories/equip_set/editor').then((m) => { setEditor.value = m; }).catch(() => {});
  const qDetail = route.query.detail ? String(route.query.detail) : '';
  if (qDetail) {
    dialogOpen.value = true;
    detailUid.value = qDetail;
    loadDetailByUid(qDetail);
  }
});
</script>

<style scoped>
.bar { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; background: var(--bg-card); padding: 10px 12px; border-radius: 6px; margin-bottom: 8px; }
.total { margin-left: auto; color: var(--text-secondary); font-size: 12px; }
.summary { display: flex; gap: 14px; align-items: center; flex-wrap: wrap; background: var(--bg-card); border: 1px solid var(--border); border-radius: 6px; padding: 8px 12px; margin-bottom: 8px; }
.metric { display: flex; align-items: baseline; gap: 4px; }
.metric.warn .m-num { color: var(--el-color-danger, #f56c6c); }
.m-num { font-size: 18px; font-weight: 600; font-variant-numeric: tabular-nums; }
.m-label { font-size: 12px; color: var(--text-secondary); }
.filters { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-bottom: 8px; }
.source-hints { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 10px; }
.hint { color: var(--text-secondary); font-size: 12px; }
.sub { color: var(--text-secondary); font-size: 12px; }
.mini { width: 36px; height: 36px; }
.mini :deep(.preview-image) { width: 36px; height: 36px; }
.pager { display: flex; justify-content: flex-end; margin-top: 10px; }
.state-banner { margin-bottom: 10px; }
.footer-hint { margin-left: 10px; }
:deep(.clickable) { cursor: pointer; }
</style>
