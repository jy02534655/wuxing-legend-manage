<template>
  <div class="page shop-board">
    <div class="bar">
      <b>商店</b>
      <el-input v-model="q" placeholder="按 NPC 名 / 地图搜索" clearable style="width: 240px" @keyup.enter="load" @clear="load" />
      <el-button @click="load">刷新</el-button>
      <span class="total">共 {{ total }} 个商店</span>
    </div>

    <StatePlaceholder
      v-if="loading && !items.length"
      :state="STATE.LOADING"
      size="full"
      :title="STATE_TEXT[STATE.LOADING]"
    />
    <StatePlaceholder
      v-else-if="loadError"
      :state="STATE.ERROR"
      size="full"
      :title="STATE_TEXT[STATE.ERROR]"
      :error="errorText(loadError)"
      :retry="true"
      @retry="load"
    />
    <StatePlaceholder
      v-else-if="!items.length"
      :state="STATE.EMPTY"
      size="full"
      :title="STATE_TEXT[STATE.EMPTY]"
      :description="'没有商店数据'"
    />

    <CardGrid
      v-else
      :items="items"
      :loading="loading"
      :total="total"
      :page="page"
      :page-size="60"
      empty-text="没有商店"
      empty-hint="请到 系统 → 导入与备份 执行导入"
      @update:page="onPage"
      @open="openShop"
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
      <template #tab-shelf>
        <div v-if="detail">
          <el-table :data="shelfItems" size="small" max-height="400">
            <el-table-column label="商品图标" width="60">
              <template #default="{ row }">
                <div class="mini"><PreviewImage :image="row.image" :alt="row.name" /></div>
              </template>
            </el-table-column>
            <el-table-column label="名称" prop="name" min-width="160" show-overflow-tooltip />
            <el-table-column label="单价" width="100">
              <template #default="{ row }">{{ row.price || '—' }}</template>
            </el-table-column>
            <el-table-column label="限购" width="80">
              <template #default="{ row }">{{ row.limit || '—' }}</template>
            </el-table-column>
            <el-table-column label="刷新" width="80">
              <template #default="{ row }">{{ row.refresh || '—' }}</template>
            </el-table-column>
          </el-table>
          <el-empty v-if="!shelfItems.length" :image-size="52" description="该商店暂无商品" />
        </div>
      </template>
      <template #tab-rules>
        <div v-if="detail" class="rules">
          <el-descriptions :column="1" border size="small">
            <el-descriptions-item label="收购倍率">{{ detail.data?.buy_markup || '—' }}</el-descriptions-item>
            <el-descriptions-item label="等级范围">{{ detail.data?.level_range || '—' }}</el-descriptions-item>
            <el-descriptions-item label="NPC ID">{{ detail.data?.npc_id || detail.biz_key || '—' }}</el-descriptions-item>
          </el-descriptions>
        </div>
      </template>
      <template #footer>
        <el-button @click="closeDetail">关闭</el-button>
      </template>
    </DetailDialog>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage } from 'element-plus';
import { api, qs } from '../api.js';
import CardGrid from '../components/CardGrid.vue';
import StatePlaceholder from '../components/StatePlaceholder.vue';
import DetailDialog from '../components/DetailDialog.vue';
import PreviewImage from '../components/PreviewImage.vue';
import { buildBadges } from '../lib/cardModels.js';
import { STATE, STATE_TEXT, errorText } from '../lib/stateModels.js';

const route = useRoute();
const q = ref(String(route.query.q || ''));
const page = ref(Number(route.query.page) || 1);
const items = ref([]);
const total = ref(0);
const loading = ref(false);
const loadError = ref(null);

const detailOpen = ref(false);
const detailLoading = ref(false);
const detail = ref(null);
const activeTab = ref('shelf');
const detailTabs = [
  { name: 'shelf', label: '货架' },
  { name: 'rules', label: '收购规则' },
];
const detailBadges = computed(() => (detail.value?.card ? buildBadges(detail.value.card) : []));

const shelfItems = computed(() => {
  const d = detail.value?.data;
  if (!d) return [];
  const stock = Array.isArray(d.stock) ? d.stock : [];
  if (stock.length) return stock.map((s) => ({
    name: s.name || s.item_name || '—',
    price: s.price || s.cost || '—',
    limit: s.limit || '—',
    refresh: s.refresh || '—',
    image: s.image || { url: '', missing: true },
  }));
  // R 层商店页格式
  const shopItems = Array.isArray(d.shop_items) ? d.shop_items : [];
  if (shopItems.length) return shopItems.map((s) => ({
    name: s.name || s.display_name || '—',
    price: s.price || s.cost || '—',
    limit: s.limit || '—',
    refresh: s.refresh || '—',
    image: s.image || { url: '', missing: true },
  }));
  return [];
});

async function load() {
  loading.value = true;
  loadError.value = null;
  try {
    const d = await api('/shops' + qs({ q: q.value, page: page.value, limit: 60 }));
    items.value = d.items || [];
    total.value = d.total || 0;
  } catch (e) {
    loadError.value = e;
    ElMessage.error(e.message);
  } finally {
    loading.value = false;
  }
}

function onPage(p) {
  page.value = p;
  load();
}

async function openShop(item) {
  const key = String(item && (item.biz_key || item.asset_id) || '');
  if (!key) return;
  detailOpen.value = true;
  detailLoading.value = true;
  try {
    detail.value = await api(`/shops/${encodeURIComponent(key)}`);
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
}

onMounted(load);
</script>

<style scoped>
.shop-board { padding: 12px 16px 20px; }
.bar { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; background: var(--bg-card); padding: 10px 12px; border-radius: 6px; margin-bottom: 10px; }
.total { margin-left: auto; color: var(--text-secondary); font-size: 12px; }
.mini { width: 36px; height: 36px; }
.mini :deep(.preview-image) { width: 36px; height: 36px; }
.rules { padding: 8px 0; }
</style>
