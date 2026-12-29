<template>
  <div class="page">
    <div class="bar">
      <el-input v-model="q" placeholder="按名称 / 编号搜索" clearable style="width: 220px" @keyup.enter="reload" @clear="reload" />
      <el-select v-model="elite" placeholder="精英" clearable style="width: 110px" @change="reload">
        <el-option label="精英怪" value="true" />
        <el-option label="普通怪" value="false" />
      </el-select>
      <span class="lbl">HP</span>
      <el-input-number v-model="hpMin" :controls="false" :min="0" placeholder="最小" style="width: 80px" @change="reload" />
      <span class="dash">–</span>
      <el-input-number v-model="hpMax" :controls="false" :min="0" placeholder="最大" style="width: 80px" @change="reload" />
      <span class="lbl">Exp</span>
      <el-input-number v-model="expMin" :controls="false" :min="0" placeholder="最小" style="width: 80px" @change="reload" />
      <span class="dash">–</span>
      <el-input-number v-model="expMax" :controls="false" :min="0" placeholder="最大" style="width: 80px" @change="reload" />
      <el-button type="primary" @click="reload">查询</el-button>
      <el-button type="success" @click="createOpen = true">新建怪物</el-button>
      <span class="total">共 {{ total }} 条</span>
    </div>

    <el-table
      v-loading="loading"
      :data="rows"
      size="small"
      height="calc(100vh - 180px)"
      row-class-name="clickable"
      @row-click="(row) => $router.push(`/monsters/${row.id}`)"
    >
      <el-table-column label="" width="56">
        <template #default="{ row }">
          <img v-if="row.preview_path" :src="mediaUrl(row.preview_path)" class="ico" loading="lazy" alt="" />
        </template>
      </el-table-column>
      <el-table-column label="名称" min-width="150" show-overflow-tooltip>
        <template #default="{ row }">
          {{ row.name }} <span class="sub">{{ row.biz_key }}</span>
        </template>
      </el-table-column>
      <el-table-column label="HP" width="90">
        <template #default="{ row }">{{ row.cols?.max_health ?? '—' }}</template>
      </el-table-column>
      <el-table-column label="AC" width="90">
        <template #default="{ row }">{{ pair(row.cols?.ac_min, row.cols?.ac_max) }}</template>
      </el-table-column>
      <el-table-column label="DC" width="90">
        <template #default="{ row }">{{ pair(row.cols?.min_dc, row.cols?.max_dc) }}</template>
      </el-table-column>
      <el-table-column label="Race" width="70">
        <template #default="{ row }">{{ row.cols?.element ?? '—' }}</template>
      </el-table-column>
      <el-table-column label="Exp" width="80">
        <template #default="{ row }">{{ row.cols?.exp_reward ?? '—' }}</template>
      </el-table-column>
      <el-table-column label="类型" width="80">
        <template #default="{ row }">
          <el-tag v-if="row.cols?.is_elite" size="small" type="danger">精英</el-tag>
          <span v-else class="sub">普通</span>
        </template>
      </el-table-column>
      <el-table-column label="掉落表" width="130">
        <template #default="{ row }">
          <el-tag v-if="row.cols?.drop_table_id" size="small" type="info">{{ row.cols.drop_table_id }}</el-tag>
          <span v-else class="sub">未绑定</span>
        </template>
      </el-table-column>
    </el-table>

    <div class="pager">
      <el-pagination v-model:current-page="page" :page-size="limit" :total="total" layout="prev, pager, next, jumper" @current-change="load" />
    </div>

    <AssetCreateDialog v-model="createOpen" category="monster" @created="onCreated" />
  </div>
</template>

<script setup>
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { api, qs, mediaUrl } from '../api.js';
import AssetCreateDialog from '../components/AssetCreateDialog.vue';

const router = useRouter();
const createOpen = ref(false);
const rows = ref([]);
const total = ref(0);
const page = ref(1);
const limit = ref(50);
const loading = ref(false);
const q = ref('');
const elite = ref('');
const hpMin = ref(undefined);
const hpMax = ref(undefined);
const expMin = ref(undefined);
const expMax = ref(undefined);

const COLS = 'monster_id,display_name,max_health,exp_reward,min_dc,max_dc,ac_min,ac_max,element,is_elite,drop_table_id';

const pair = (a, b) => (a === undefined || a === null ? b ?? '—' : `${a}–${b ?? a}`);

async function load() {
  loading.value = true;
  try {
    const filter = {};
    if (elite.value !== '') filter.is_elite = elite.value === 'true';
    const range = {};
    if (hpMin.value !== undefined && hpMin.value !== null) range.max_health = { ...(range.max_health || {}), min: hpMin.value };
    if (hpMax.value !== undefined && hpMax.value !== null) range.max_health = { ...(range.max_health || {}), max: hpMax.value };
    if (expMin.value !== undefined && expMin.value !== null) range.exp_reward = { ...(range.exp_reward || {}), min: expMin.value };
    if (expMax.value !== undefined && expMax.value !== null) range.exp_reward = { ...(range.exp_reward || {}), max: expMax.value };
    const d = await api('/assets' + qs({
      category: 'monster', q: q.value, page: page.value, limit: limit.value, columns: COLS,
      filter: Object.keys(filter).length ? JSON.stringify(filter) : '',
      range: Object.keys(range).length ? JSON.stringify(range) : '',
    }));
    rows.value = d.items;
    total.value = d.total;
  } catch (e) { ElMessage.error(e.message); } finally { loading.value = false; }
}
function reload() { page.value = 1; load(); }
function onCreated(asset) {
  reload();
  router.push(`/monsters/${asset.id}`);
}
onMounted(load);
</script>

<style scoped>
.bar { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; background: var(--bg-card); padding: 10px 12px; border-radius: 6px; margin-bottom: 10px; }
.lbl { color: var(--text-secondary); font-size: 13px; }
.dash { color: var(--text-secondary); }
.total { margin-left: auto; color: var(--text-secondary); font-size: 12px; }
.ico { width: 40px; height: 40px; object-fit: contain; image-rendering: pixelated; vertical-align: middle; }
.sub { color: var(--text-secondary); font-size: 12px; }
.pager { display: flex; justify-content: flex-end; margin-top: 10px; }
:deep(.clickable) { cursor: pointer; }
</style>
