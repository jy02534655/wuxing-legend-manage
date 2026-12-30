<template>
  <div class="page">
    <div class="bar">
      <el-radio-group v-model="view" size="small" @change="onViewChange">
        <el-radio-button label="card">卡片</el-radio-button>
        <el-radio-button label="table">表格</el-radio-button>
      </el-radio-group>
      <el-input v-model="q" placeholder="按套装名 / 编号搜索" clearable style="width: 240px" @keyup.enter="onFilterChange" @clear="onFilterChange" />
      <el-button type="primary" @click="onFilterChange">查询</el-button>
      <span class="total">共 {{ total }} 套<span v-if="facets.missing_image"> · 缺图 {{ facets.missing_image }}</span></span>
    </div>

    <div class="source-hints">
      <el-tag size="small" type="info" effect="plain">来源：original/set_bonuses.json（equip_set，144 套）</el-tag>
      <span class="hint">套装本期只读；成员可跳转到对应道具弹窗（R 层 original_item），反向从道具的「所属套装」chip 跳回。</span>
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
        height="calc(100vh - 260px)"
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
          <template #default="{ row }">{{ statOf(row, '部件数') || '—' }}</template>
        </el-table-column>
        <el-table-column label="加成条数" width="96">
          <template #default="{ row }">{{ statOf(row, '加成条数') || '—' }}</template>
        </el-table-column>
        <el-table-column label="职业" min-width="150">
          <template #default="{ row }">{{ statOf(row, '职业') || '—' }}</template>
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
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { api, qs } from '../api.js';
import CardGrid from '../components/CardGrid.vue';
import DetailDialog from '../components/DetailDialog.vue';
import PreviewImage from '../components/PreviewImage.vue';
import SetDetailPanel from '../components/panels/SetDetailPanel.vue';
import { buildBadges, emptyStateText } from '../lib/cardModels.js';

const route = useRoute();
const router = useRouter();
const PAGE_SIZE = 60;

const view = ref(route.query.view === 'table' ? 'table' : 'card');
const q = ref(String(route.query.q || ''));
const page = ref(Math.max(Number(route.query.page) || 1, 1));
const items = ref([]);
const total = ref(0);
const facets = ref({ groups: [], sources: {}, missing_image: 0 });
const meta = ref(null);
const loading = ref(false);

const dialogOpen = ref(false);
const detailUid = ref('');
const detail = ref(null);
const detailLoading = ref(false);
const activeTab = ref('members');

const tabs = [
  { name: 'members', label: '部件成员' },
  { name: 'bonuses', label: '套装加成' },
  { name: 'required', label: '必需部件' },
];

const empty = computed(() => emptyStateText({ meta: meta.value, q: q.value.trim(), group: '', total: total.value }));
const dialogTitle = computed(() => detail.value?.name || detail.value?.card?.title || (detailLoading.value ? '加载中…' : '套装详情'));
const dialogSubtitle = computed(() => detail.value?.card?.subtitle || '');
const dialogImage = computed(() => detail.value?.card?.image || null);
const dialogBadges = computed(() => (detail.value ? buildBadges(detail.value.card || {}) : []));

const statOf = (row, label) => {
  const s = (row.stats || []).find((x) => x.label === label);
  return s ? s.value : '';
};

function baseQuery() {
  const out = {};
  if (view.value === 'table') out.view = 'table';
  if (q.value.trim()) out.q = q.value.trim();
  if (page.value > 1) out.page = String(page.value);
  if (dialogOpen.value && detailUid.value) out.detail = detailUid.value;
  return out;
}
function applyUrl() {
  router.replace({ path: '/sets', query: baseQuery() }).catch(() => {});
}

async function load() {
  loading.value = true;
  try {
    const d = await api('/domain/sets' + qs({ q: q.value.trim(), page: page.value, limit: PAGE_SIZE }));
    items.value = d.items || [];
    total.value = d.total || 0;
    facets.value = d.facets || { groups: [], sources: {}, missing_image: 0 };
    meta.value = { imported: (d.total || 0) > 0 };
    if (d.page && d.page !== page.value) page.value = d.page;
  } catch (e) {
    ElMessage.error(e.message);
    items.value = [];
    total.value = 0;
  } finally { loading.value = false; }
}

function onFilterChange() { page.value = 1; applyUrl(); load(); }
function onPageChange(p) { page.value = p; applyUrl(); load(); }
function onViewChange() { applyUrl(); }

function openItem(item) {
  if (!item || !item.uid) return;
  activeTab.value = 'members';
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
      activeTab.value = 'members';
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
.source-hints { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 10px; }
.hint { color: var(--text-secondary); font-size: 12px; }
.sub { color: var(--text-secondary); font-size: 12px; }
.mini { width: 36px; height: 36px; }
.mini :deep(.preview-image) { width: 36px; height: 36px; }
.pager { display: flex; justify-content: flex-end; margin-top: 10px; }
.footer-hint { margin-left: 10px; }
:deep(.clickable) { cursor: pointer; }
</style>
