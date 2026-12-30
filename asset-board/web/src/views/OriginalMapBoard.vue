<template>
  <div class="page readonly-page">
    <div class="bar">
      <b>原版地图</b>
      <el-tag type="info" size="small" effect="dark">只读</el-tag>
      <span class="hint">运行期数据只读浏览，不提供编辑与写回</span>
      <el-input
        v-model="q"
        placeholder="按地图名 / 编号 / 文件名 / 背景搜索"
        clearable
        style="width: 260px"
        @keyup.enter="applyFilters"
        @clear="applyFilters"
      />
      <el-button type="primary" aria-label="查询原版地图" @click="applyFilters">查询</el-button>
      <span class="total">
        共 {{ total }} 张地图 · 区域 {{ facets.regions ?? 0 }} · 连接 {{ facets.map_links ?? 0 }} · 安全区 {{ facets.safe_zones ?? 0 }}
      </span>
    </div>

    <CardGrid
      :items="items"
      :loading="loading"
      :total="total"
      :page="page"
      :page-size="limit"
      empty-text="没有原版地图数据"
      empty-hint="请在 系统 → 导入与备份 执行导入"
      @update:page="onPage"
      @open="openMap"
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
            <el-descriptions-item label="地图 ID">{{ detail.original_map_id }}</el-descriptions-item>
            <el-descriptions-item label="内部名">{{ detail.data?.internal_name || '—' }}</el-descriptions-item>
            <el-descriptions-item label="显示名">{{ detail.data?.display_name || '—' }}</el-descriptions-item>
            <el-descriptions-item label="文件名">{{ detail.data?.file_name || '—' }}</el-descriptions-item>
            <el-descriptions-item label="背景">{{ detail.data?.background || '—' }}</el-descriptions-item>
            <el-descriptions-item label="音乐">{{ detail.data?.music || '—' }}</el-descriptions-item>
            <el-descriptions-item label="区域数">{{ detail.regions?.length || 0 }}</el-descriptions-item>
            <el-descriptions-item label="连接数">
              出 {{ detail.exits?.length || 0 }} / 入 {{ detail.incoming?.length || 0 }}
            </el-descriptions-item>
            <el-descriptions-item label="安全区数">{{ detail.safe_zones?.length || 0 }}</el-descriptions-item>
            <el-descriptions-item label="可见性">
              <el-tag size="small" type="info" effect="plain">只读</el-tag>
            </el-descriptions-item>
          </el-descriptions>
          <div class="hint-line">
            数据来源：已导入台账（original_map）+ 运行期只读源（regions 来自 maps.json，链接/安全区来自 map_links.json）；不提供写回。
          </div>
        </div>
      </template>

      <template #tab-regions>
        <div v-if="detail" class="detail-body">
          <el-empty v-if="!(detail.regions || []).length" :image-size="64" description="该地图没有区域记录" />
          <el-table v-else :data="detail.regions" size="small" border max-height="520">
            <el-table-column label="区域 ID" prop="original_region_id" width="100" />
            <el-table-column label="描述" prop="description" min-width="180" />
            <el-table-column label="名称" prop="name" min-width="180" show-overflow-tooltip />
            <el-table-column label="类型" prop="region_type" width="100" />
            <el-table-column label="大小" prop="size" width="100" />
            <el-table-column label="覆盖格数" prop="coverage_cells" width="110" />
            <el-table-column label="点数" prop="point_count" width="80" />
          </el-table>
        </div>
      </template>

      <template #tab-exits>
        <div v-if="detail" class="detail-body">
          <div class="section-title">出口（source_map_id = {{ detail.original_map_id }}）· {{ (detail.exits || []).length }} 条</div>
          <el-empty v-if="!(detail.exits || []).length" :image-size="48" description="没有出口连接" />
          <el-table v-else :data="detail.exits" size="small" border max-height="330">
            <el-table-column label="连接 ID" prop="original_movement_id" width="100" />
            <el-table-column label="名称" prop="name" min-width="220" show-overflow-tooltip />
            <el-table-column label="目标地图" min-width="180">
              <template #default="{ row }">
                <span>{{ row.destination_map_name || '—' }}</span>
                <span class="sub"> #{{ row.destination_map_id ?? '—' }}</span>
                <el-tag v-if="row.destination_exists" size="small" type="success" effect="plain">存在</el-tag>
                <el-tag v-else size="small" type="warning" effect="plain">缺失</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="目标区域" min-width="150">
              <template #default="{ row }">
                {{ row.destination_region_info?.description || '—' }}
                <span v-if="row.destination_region !== undefined && row.destination_region !== null" class="sub">#{{ row.destination_region }}</span>
              </template>
            </el-table-column>
            <el-table-column label="图标" prop="icon" width="100" />
            <el-table-column label="需求道具" width="110">
              <template #default="{ row }">{{ row.need_item || '—' }}</template>
            </el-table-column>
            <el-table-column label="职业限制" prop="required_class" width="110" />
          </el-table>

          <div class="section-title">入口（destination_map_id = {{ detail.original_map_id }}）· {{ (detail.incoming || []).length }} 条</div>
          <el-empty v-if="!(detail.incoming || []).length" :image-size="48" description="没有入口连接" />
          <el-table v-else :data="detail.incoming" size="small" border max-height="330">
            <el-table-column label="连接 ID" prop="original_movement_id" width="100" />
            <el-table-column label="名称" prop="name" min-width="220" show-overflow-tooltip />
            <el-table-column label="来源地图" min-width="180">
              <template #default="{ row }">
                <span>{{ row.source_map_name || '—' }}</span>
                <span class="sub"> #{{ row.source_map_id ?? '—' }}</span>
                <el-tag v-if="row.source_exists" size="small" type="success" effect="plain">存在</el-tag>
                <el-tag v-else size="small" type="warning" effect="plain">未解析</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="来源区域" min-width="150">
              <template #default="{ row }">
                {{ row.source_region_info?.description || '—' }}
                <span v-if="row.source_region !== undefined && row.source_region !== null" class="sub">#{{ row.source_region }}</span>
              </template>
            </el-table-column>
            <el-table-column label="图标" prop="icon" width="100" />
            <el-table-column label="需求道具" width="110">
              <template #default="{ row }">{{ row.need_item || '—' }}</template>
            </el-table-column>
            <el-table-column label="职业限制" prop="required_class" width="110" />
          </el-table>
        </div>
      </template>

      <template #tab-safezones>
        <div v-if="detail" class="detail-body">
          <el-empty v-if="!(detail.safe_zones || []).length" :image-size="64" description="该地图没有安全区记录" />
          <el-table v-else :data="detail.safe_zones" size="small" border max-height="480">
            <el-table-column label="安全区 ID" prop="original_safezone_id" width="100" />
            <el-table-column label="名称" prop="name" min-width="200" />
            <el-table-column label="区域" min-width="150">
              <template #default="{ row }">
                {{ row.region_info?.description || '—' }}
                <span v-if="row.region !== undefined && row.region !== null" class="sub">#{{ row.region }}</span>
              </template>
            </el-table-column>
            <el-table-column label="绑定地图" width="110">
              <template #default="{ row }">#{{ row.bind_map_id ?? '—' }}</template>
            </el-table-column>
            <el-table-column label="绑定区域" width="110">
              <template #default="{ row }">#{{ row.bind_region ?? '—' }}</template>
            </el-table-column>
            <el-table-column label="起始职业" prop="start_class" width="110" />
            <el-table-column label="红区" width="80">
              <template #default="{ row }">{{ row.red_zone ? '是' : '否' }}</template>
            </el-table-column>
            <el-table-column label="边界" width="80">
              <template #default="{ row }">{{ row.border ? '是' : '否' }}</template>
            </el-table-column>
          </el-table>
        </div>
      </template>

      <template #footer>
        <el-button @click="closeDetail">关闭</el-button>
      </template>
    </DetailDialog>
  </div>
</template>

<script setup>
// OriginalMapBoard — /original-maps：R 层地图 / 区域 / 连接 / 安全区只读浏览（AB-PLAN-23 / A127）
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
const facets = ref({ regions: 0, map_links: 0, safe_zones: 0 });
const loading = ref(false);

const detailOpen = ref(false);
const detailLoading = ref(false);
const detail = ref(null);
const activeTab = ref('overview');
const detailTabs = [
  { name: 'overview', label: '概览' },
  { name: 'regions', label: '区域' },
  { name: 'exits', label: '出入口' },
  { name: 'safezones', label: '安全区' },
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
  router.replace({ path: '/original-maps', query }).catch(() => {});
}

async function load() {
  loading.value = true;
  try {
    const d = await api('/domain/original-maps' + qs({ q: q.value.trim(), page: page.value, limit }));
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

async function openMap(item) {
  const key = item?.biz_key || String(item?.uid || '').replace(/^omap:/, '');
  if (!key) return;
  detailOpen.value = true;
  detailLoading.value = true;
  detail.value = null;
  activeTab.value = 'overview';
  syncQuery({ detail: key });
  trapDialog();
  try {
    detail.value = await api('/domain/original-maps/' + encodeURIComponent(key));
  } catch (e) {
    ElMessage.error(e.message);
    closeDetail();
  } finally { detailLoading.value = false; }
}

function closeDetail() {
  detailOpen.value = false;
  detail.value = null;
  releaseDialog();
  syncQuery({ detail: undefined });
}

watch(() => route.query.detail, (v) => {
  const key = v ? String(v) : '';
  if (key && (!detail.value || String(detail.value.original_map_id) !== key)) {
    detailOpen.value = true;
    detailLoading.value = true;
    trapDialog();
    api('/domain/original-maps/' + encodeURIComponent(key))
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
    api('/domain/original-maps/' + encodeURIComponent(key))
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
.detail-body { display: flex; flex-direction: column; gap: 10px; }
.section-title { font-weight: 600; font-size: 13px; color: var(--text-primary); }
.hint-line { color: var(--text-secondary); font-size: 12px; line-height: 1.6; }
</style>
