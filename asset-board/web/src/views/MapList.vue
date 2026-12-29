<template>
  <div class="page">
    <div class="bar">
      <el-radio-group v-model="tab" size="small" @change="reload">
        <el-radio-button label="map">地图</el-radio-button>
        <el-radio-button label="spawn">城镇刷怪密度</el-radio-button>
      </el-radio-group>
      <el-input v-model="q" placeholder="按地图名 / 编号搜索" clearable style="width: 240px" @keyup.enter="reload" @clear="reload" />
      <template v-if="tab === 'map'">
        <el-select v-model="safe" placeholder="安全区" clearable style="width: 110px" @change="reload">
          <el-option label="安全区" value="true" />
          <el-option label="非安全区" value="false" />
        </el-select>
        <span class="lbl">等级要求</span>
        <el-input-number v-model="lvMin" :controls="false" :min="0" placeholder="最小" style="width: 80px" @change="reload" />
        <span class="dash">–</span>
        <el-input-number v-model="lvMax" :controls="false" :min="0" placeholder="最大" style="width: 80px" @change="reload" />
      </template>
      <el-button type="primary" @click="reload">查询</el-button>
      <el-button type="success" @click="createOpen = true">新建</el-button>
      <span class="total">共 {{ total }} 条</span>
    </div>

    <el-table
      v-if="tab === 'map'"
      v-loading="loading"
      :data="rows"
      size="small"
      height="calc(100vh - 250px)"
      row-class-name="clickable"
      @row-click="(row) => $router.push(`/maps/${row.id}`)"
    >
      <el-table-column label="地图名" min-width="220" show-overflow-tooltip>
        <template #default="{ row }">{{ row.name }}</template>
      </el-table-column>
      <el-table-column label="MapId" prop="biz_key" width="170" show-overflow-tooltip />
      <el-table-column label="瓦片包" width="120">
        <template #default="{ row }">{{ row.cols?.map_pack_id || '—' }}</template>
      </el-table-column>
      <el-table-column label="大小" width="100">
        <template #default="{ row }">{{ row.cols?.grid_w }}×{{ row.cols?.grid_h }}</template>
      </el-table-column>
      <el-table-column label="等级要求" width="90">
        <template #default="{ row }">{{ row.cols?.level_req ?? '—' }}</template>
      </el-table-column>
      <el-table-column label="安全区" width="80">
        <template #default="{ row }">
          <el-tag v-if="row.cols?.is_safe_zone" size="small" type="success">安全</el-tag>
          <span v-else class="sub">—</span>
        </template>
      </el-table-column>
      <el-table-column label="刷怪区" width="80">
        <template #default="{ row }">{{ stat(row, '刷怪区') }}</template>
      </el-table-column>
      <el-table-column label="怪种" width="70">
        <template #default="{ row }">{{ stat(row, '怪种') }}</template>
      </el-table-column>
      <el-table-column label="怪物数" width="90">
        <template #default="{ row }">{{ stat(row, '怪物数') }}</template>
      </el-table-column>
    </el-table>

    <el-table
      v-else
      v-loading="loading"
      :data="rows"
      size="small"
      height="calc(100vh - 250px)"
      row-class-name="clickable"
      @row-click="(row) => $router.push(`/catalog/spawn/${row.id}`)"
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
      <el-pagination v-model:current-page="page" :page-size="limit" :total="total" layout="prev, pager, next, jumper" @current-change="load" />
    </div>

    <AssetCreateDialog v-model="createOpen" :category="tab" @created="onCreated" />
  </div>
</template>

<script setup>
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { api, qs } from '../api.js';
import AssetCreateDialog from '../components/AssetCreateDialog.vue';

const router = useRouter();
const createOpen = ref(false);
const rows = ref([]);
const total = ref(0);
const page = ref(1);
const limit = ref(50);
const loading = ref(false);
const tab = ref('map');
const q = ref('');
const safe = ref('');
const lvMin = ref(undefined);
const lvMax = ref(undefined);

const COLS_MAP = 'map_id,title_text,map_pack_id,level_req,is_safe_zone,spawn_key,grid_w,grid_h';
const COLS_SPAWN = 'original_region_id,original_region_size,kinds';

const stat = (row, label) => {
  const s = (row.stats || []).find((x) => x.label === label);
  return s ? s.value : '—';
};

async function load() {
  loading.value = true;
  try {
    let d;
    if (tab.value === 'map') {
      const filter = {};
      if (safe.value !== '') filter.is_safe_zone = safe.value === 'true';
      const range = {};
      if (lvMin.value !== undefined && lvMin.value !== null) range.level_req = { ...(range.level_req || {}), min: lvMin.value };
      if (lvMax.value !== undefined && lvMax.value !== null) range.level_req = { ...(range.level_req || {}), max: lvMax.value };
      d = await api('/assets' + qs({
        category: 'map', q: q.value, page: page.value, limit: limit.value, columns: COLS_MAP,
        filter: Object.keys(filter).length ? JSON.stringify(filter) : '',
        range: Object.keys(range).length ? JSON.stringify(range) : '',
      }));
    } else {
      d = await api('/assets' + qs({ category: 'spawn', q: q.value, page: page.value, limit: limit.value, columns: COLS_SPAWN }));
    }
    rows.value = d.items;
    total.value = d.total;
  } catch (e) { ElMessage.error(e.message); } finally { loading.value = false; }
}
function reload() { page.value = 1; load(); }
function onCreated(asset) {
  reload();
  router.push(tab.value === 'map' ? `/maps/${asset.id}` : `/catalog/spawn/${asset.id}`);
}
onMounted(load);
</script>

<style scoped>
.bar { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; background: var(--bg-card); padding: 10px 12px; border-radius: 6px; margin-bottom: 10px; }
.lbl { color: var(--text-secondary); font-size: 13px; }
.dash { color: var(--text-secondary); }
.total { margin-left: auto; color: var(--text-secondary); font-size: 12px; }
.sub { color: var(--text-secondary); }
.pager { display: flex; justify-content: flex-end; margin-top: 10px; }
:deep(.clickable) { cursor: pointer; }
</style>
