<template>
  <div class="page readonly-page">
    <div class="bar">
      <b>原版 NPC</b>
      <el-tag type="info" size="small" effect="dark">只读</el-tag>
      <span class="hint">运行期数据只读浏览，不提供编辑与写回</span>
      <el-input
        v-model="q"
        placeholder="按名称 / 编号 / 地图 / 区域搜索"
        clearable
        style="width: 260px"
        @keyup.enter="applyFilters"
        @clear="applyFilters"
      />
      <el-button type="primary" aria-label="查询原版 NPC" @click="applyFilters">查询</el-button>
      <span class="total">
        共 {{ total }} 位 NPC · 对话页 {{ facets.dialog_pages ?? 0 }} · 商店 NPC {{ facets.has_shop ?? 0 }}
      </span>
    </div>

    <CardGrid
      :items="items"
      :loading="loading"
      :total="total"
      :page="page"
      :page-size="limit"
      empty-text="没有原版 NPC 数据"
      empty-hint="请在 系统 → 导入与备份 执行导入"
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
      size="wide"
      @close="closeDetail"
    >
      <template #tab-overview>
        <div v-if="detail" class="detail-body">
          <el-descriptions :column="2" border size="small">
            <el-descriptions-item label="NPC ID">{{ detail.original_npc_id }}</el-descriptions-item>
            <el-descriptions-item label="内部名">{{ detail.data?.internal_name || '—' }}</el-descriptions-item>
            <el-descriptions-item label="显示名">{{ detail.data?.display_name || '—' }}</el-descriptions-item>
            <el-descriptions-item label="分类">{{ detail.data?.category || '—' }}</el-descriptions-item>
            <el-descriptions-item label="入口页">{{ detail.data?.entry_page ?? '—' }}</el-descriptions-item>
            <el-descriptions-item label="对话页数">{{ detail.pages?.length || 0 }}</el-descriptions-item>
            <el-descriptions-item label="区域">
              {{ detail.region?.description || '—' }}
              <span v-if="detail.region?.original_region_id !== undefined" class="sub">#{{ detail.region.original_region_id }}</span>
            </el-descriptions-item>
            <el-descriptions-item label="所属地图">
              <template v-if="detail.region">
                {{ detail.region.map_display_name || '—' }}
                <span class="sub">#{{ detail.region.map_id ?? '—' }}</span>
                <el-tag v-if="detail.region.map_exists" size="small" type="success" effect="plain">地图存在</el-tag>
                <el-tag v-else size="small" type="warning" effect="plain">地图缺失</el-tag>
              </template>
              <span v-else>—</span>
            </el-descriptions-item>
            <el-descriptions-item label="可达对话页" :span="2">
              <el-tag
                v-for="pid in detail.data?.reachable_page_ids || []"
                :key="pid"
                size="small"
                type="info"
                effect="plain"
                class="tag-gap"
              >#{{ pid }}</el-tag>
              <span v-if="!(detail.data?.reachable_page_ids || []).length">—</span>
            </el-descriptions-item>
            <el-descriptions-item label="商店页" :span="2">
              <el-tag
                v-for="pid in detail.data?.shop_page_ids || []"
                :key="pid"
                size="small"
                type="success"
                effect="plain"
                class="tag-gap"
              >#{{ pid }}</el-tag>
              <span v-if="!(detail.data?.shop_page_ids || []).length">—</span>
            </el-descriptions-item>
          </el-descriptions>
        </div>
      </template>

      <template #tab-pages>
        <div v-if="detail" class="detail-body">
          <el-empty v-if="!(detail.pages || []).length" :image-size="64" description="该 NPC 没有可达对话页" />
          <div
            v-for="p in detail.pages || []"
            :key="p.original_page_id"
            :id="`npc-page-${p.original_page_id}`"
            class="page-card"
            :class="{ 'is-active': highlightPageId === String(p.original_page_id) }"
          >
            <div class="page-card__head">
              <el-tag size="small" type="info">页 #{{ p.original_page_id }}</el-tag>
              <b>{{ p.name || '（未命名）' }}</b>
              <el-tag v-if="p.dialog_type && p.dialog_type !== 'None'" size="small" effect="plain">{{ p.dialog_type }}</el-tag>
              <el-tag size="small" type="info" effect="plain">只读</el-tag>
            </div>
            <pre class="say">{{ p.say || '（无台词）' }}</pre>
            <el-table v-if="(p.buttons || []).length" :data="p.buttons" size="small" border>
              <el-table-column label="按钮" width="90">
                <template #default="{ row }">#{{ row.button_id ?? '—' }}</template>
              </el-table-column>
              <el-table-column label="名称" min-width="120">
                <template #default="{ row }">{{ row.name || '—' }}</template>
              </el-table-column>
              <el-table-column label="跳转目标页" width="130">
                <template #default="{ row }">
                  <span v-if="row.destination_page === null || row.destination_page === undefined">—</span>
                  <el-link
                    v-else-if="row.destination_exists && pageExists(row.destination_page)"
                    type="primary"
                    :underline="false"
                    @click="jumpPage(row.destination_page)"
                  >→ 页 #{{ row.destination_page }}</el-link>
                  <span v-else>#{{ row.destination_page }}</span>
                </template>
              </el-table-column>
              <el-table-column label="跳转状态" width="120">
                <template #default="{ row }">
                  <el-tag v-if="row.destination_exists" size="small" type="success" effect="plain">有效</el-tag>
                  <el-tag v-else-if="row.terminal" size="small" type="info" effect="plain">结束</el-tag>
                  <el-tag v-else size="small" type="warning" effect="plain">目标页缺失</el-tag>
                </template>
              </el-table-column>
            </el-table>
            <div v-else class="sub">无按钮</div>
          </div>
        </div>
      </template>

      <template #tab-shops>
        <div v-if="detail" class="detail-body">
          <el-empty v-if="!(detail.shops || []).length" :image-size="64" description="该 NPC 没有商店页" />
          <div v-for="s in detail.shops || []" :key="s.page_id" class="page-card">
            <div class="page-card__head">
              <b>商店页 #{{ s.page_id }}</b>
              <el-tag size="small" type="info" effect="plain">只读</el-tag>
              <span class="sub">{{ (s.items || []).length }} 件商品</span>
            </div>
            <el-table :data="s.items || []" size="small" border max-height="420">
              <el-table-column label="原版道具 ID" prop="original_item_id" width="120" />
              <el-table-column label="名称" prop="display_name" min-width="180" />
              <el-table-column label="权重/概率" prop="rate" width="100" />
              <el-table-column label="商品序号" prop="goods_index" width="100" />
              <el-table-column label="台账关联" width="150">
                <template #default="{ row }">
                  <el-tag v-if="row.item_exists" size="small" type="success" effect="plain">已关联</el-tag>
                  <el-tag v-else size="small" type="warning" effect="plain">未找到道具</el-tag>
                  <el-tag v-if="row.orphan" size="small" type="danger" effect="plain" class="tag-gap">孤儿行</el-tag>
                </template>
              </el-table-column>
            </el-table>
          </div>
        </div>
      </template>

      <template #footer>
        <el-button @click="closeDetail">关闭</el-button>
      </template>
    </DetailDialog>
  </div>
</template>

<script setup>
// OriginalNpcBoard — /original-npcs：R 层 NPC / 对话页 / 商店只读浏览（AB-PLAN-23 / A126）
// 只读页：无保存按钮、无发布按钮、无编辑入口；每页均展示「只读」徽标。
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { api, qs } from '../api.js';
import CardGrid from '../components/CardGrid.vue';
import DetailDialog from '../components/DetailDialog.vue';
import { trapFocus, saveFocus, restoreFocus } from '../lib/a11yFocus.js';

const route = useRoute();
const router = useRouter();
const limit = 60;

const q = ref(String(route.query.q || ''));
const page = ref(Math.max(Number(route.query.page) || 1, 1));
const items = ref([]);
const total = ref(0);
const facets = ref({ dialog_pages: 0, has_shop: 0 });
const loading = ref(false);

const detailOpen = ref(false);
const detailLoading = ref(false);
const detail = ref(null);
const activeTab = ref('overview');
const highlightPageId = ref('');
const detailTabs = [
  { name: 'overview', label: '概览' },
  { name: 'pages', label: '对话页' },
  { name: 'shops', label: '商店' },
];
const detailBadges = computed(() => (detail.value?.card?.badges || [{ label: '只读', type: 'info' }]));

let untrap = null;
function trapDialog() {
  saveFocus();
  nextTick(() => {
    const dlg = document.querySelector('.el-dialog');
    if (dlg && !untrap) untrap = trapFocus(dlg, { onEscape: () => closeDetail() });
  });
}
function releaseDialog() {
  if (untrap) { untrap(); untrap = null; }
  restoreFocus();
}

function syncQuery(extra = {}) {
  const query = {};
  const base = {
    ...route.query,
    q: q.value.trim() || undefined,
    page: page.value > 1 ? String(page.value) : undefined,
    ...extra,
  };
  for (const [k, v] of Object.entries(base)) if (v !== undefined && v !== null && v !== '') query[k] = v;
  router.replace({ path: '/original-npcs', query }).catch(() => {});
}

async function load() {
  loading.value = true;
  try {
    const d = await api('/domain/original-npcs' + qs({ q: q.value.trim(), page: page.value, limit }));
    items.value = d.items || [];
    total.value = d.total || 0;
    facets.value = d.facets || facets.value;
    if (d.page && d.page !== page.value) page.value = d.page;
  } catch (e) {
    ElMessage.error(e.message);
    items.value = [];
    total.value = 0;
  } finally { loading.value = false; }
}

function applyFilters() { page.value = 1; syncQuery(); load(); }
function onPage(p) { page.value = p; syncQuery(); load(); }

function pageExists(pid) {
  return (detail.value?.pages || []).some((p) => String(p.original_page_id) === String(pid));
}
function jumpPage(pid) {
  highlightPageId.value = String(pid);
  try {
    const el = document.getElementById(`npc-page-${pid}`);
    if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  } catch { /* 忽略滚动失败 */ }
}

async function openNpc(item) {
  const key = item?.biz_key || String(item?.uid || '').replace(/^onpc:/, '');
  if (!key) return;
  detailOpen.value = true;
  detailLoading.value = true;
  detail.value = null;
  activeTab.value = 'overview';
  highlightPageId.value = '';
  syncQuery({ detail: key });
  trapDialog();
  try {
    detail.value = await api('/domain/original-npcs/' + encodeURIComponent(key));
    if (route.query.pageTab) activeTab.value = String(route.query.pageTab);
  } catch (e) {
    ElMessage.error(e.message);
    closeDetail();
  } finally { detailLoading.value = false; }
}

function closeDetail() {
  detailOpen.value = false;
  detail.value = null;
  highlightPageId.value = '';
  releaseDialog();
  syncQuery({ detail: undefined, pageTab: undefined });
}

watch(() => route.query.detail, (v) => {
  const key = v ? String(v) : '';
  if (key && (!detail.value || String(detail.value.original_npc_id) !== key)) {
    detailOpen.value = true;
    detailLoading.value = true;
    trapDialog();
    api('/domain/original-npcs/' + encodeURIComponent(key))
      .then((d) => { detail.value = d; })
      .catch((e) => { ElMessage.error(e.message); closeDetail(); })
      .finally(() => { detailLoading.value = false; });
  }
});

onMounted(() => {
  load();
  const key = route.query.detail ? String(route.query.detail) : '';
  if (key) {
    detailOpen.value = true;
    detailLoading.value = true;
    trapDialog();
    api('/domain/original-npcs/' + encodeURIComponent(key))
      .then((d) => { detail.value = d; })
      .catch((e) => { ElMessage.error(e.message); closeDetail(); })
      .finally(() => { detailLoading.value = false; });
  }
});
</script>

<style scoped>
.bar { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; background: var(--bg-card); padding: 10px 12px; border-radius: 6px; margin-bottom: 8px; }
.hint { color: var(--text-secondary); font-size: 12px; }
.total { margin-left: auto; color: var(--text-secondary); font-size: 12px; }
.sub { color: var(--text-secondary); font-size: 12px; }
.tag-gap { margin-left: 4px; }
.detail-body { display: flex; flex-direction: column; gap: 12px; }
.page-card { border: 1px solid var(--border); border-radius: 6px; padding: 10px 12px; background: var(--bg-card); }
.page-card.is-active { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent) inset; }
.page-card__head { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-bottom: 8px; }
.say { white-space: pre-wrap; word-break: break-word; margin: 0 0 8px; padding: 8px 10px; background: var(--bg-page, #f5f7fa); border-radius: 4px; font-size: 13px; line-height: 1.6; }
</style>
