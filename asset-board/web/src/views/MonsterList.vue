<template>
  <div class="page">
    <div class="bar">
      <el-input v-model="q" placeholder="按名称 / 编号搜索" clearable style="width: 220px" @keyup.enter="reload" @clear="reload" />
      <el-select v-model="bossFilter" v-if="category === 'original_monster'" placeholder="BOSS" clearable style="width: 110px" @change="reload">
        <el-option label="BOSS" value="true" />
        <el-option label="普通" value="false" />
      </el-select>
      <el-select v-else v-model="elite" placeholder="精英" clearable style="width: 110px" @change="reload">
        <el-option label="精英怪" value="true" />
        <el-option label="普通怪" value="false" />
      </el-select>
      <template v-if="category === 'original_monster'">
        <span class="lbl">Exp</span>
        <el-input-number v-model="expMin" :controls="false" :min="0" placeholder="最小" style="width: 80px" @change="reload" />
        <span class="dash">–</span>
        <el-input-number v-model="expMax" :controls="false" :min="0" placeholder="最大" style="width: 80px" @change="reload" />
        <span class="lbl">HP</span>
        <el-input-number v-model="hpMin" :controls="false" :min="0" placeholder="最小" style="width: 80px" @change="reload" />
        <span class="dash">–</span>
        <el-input-number v-model="hpMax" :controls="false" :min="0" placeholder="最大" style="width: 80px" @change="reload" />
      </template>
      <template v-else>
        <span class="lbl">HP</span>
        <el-input-number v-model="hpMin" :controls="false" :min="0" placeholder="最小" style="width: 80px" @change="reload" />
        <span class="dash">–</span>
        <el-input-number v-model="hpMax" :controls="false" :min="0" placeholder="最大" style="width: 80px" @change="reload" />
        <span class="lbl">Exp</span>
        <el-input-number v-model="expMin" :controls="false" :min="0" placeholder="最小" style="width: 80px" @change="reload" />
        <span class="dash">–</span>
        <el-input-number v-model="expMax" :controls="false" :min="0" placeholder="最大" style="width: 80px" @change="reload" />
      </template>
      <el-button type="primary" @click="reload">查询</el-button>
      <el-button type="success" @click="createOpen = true">新建{{ category === 'original_monster' ? '原版怪物' : '怪物' }}</el-button>
      <span class="total">共 {{ total }} 条</span>
    </div>

    <el-table
      v-loading="loading"
      :data="rows"
      size="small"
      height="calc(100vh - 180px)"
      row-class-name="clickable"
      @row-click="(row) => $router.push(`${listPath}/${row.id}`)"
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
      <el-table-column v-if="category === 'original_monster'" label="Lvl" width="70">
        <template #default="{ row }">{{ row.cols?.level ?? '—' }}</template>
      </el-table-column>
      <el-table-column label="HP" width="90">
        <template #default="{ row }">{{ hpOf(row) }}</template>
      </el-table-column>
      <el-table-column label="AC" width="90">
        <template #default="{ row }">{{ pair(acMin(row), acMax(row)) }}</template>
      </el-table-column>
      <el-table-column label="DC" width="90">
        <template #default="{ row }">{{ pair(dcMin(row), dcMax(row)) }}</template>
      </el-table-column>
      <el-table-column v-if="category === 'monster'" label="Race" width="70">
        <template #default="{ row }">{{ row.cols?.element ?? '—' }}</template>
      </el-table-column>
      <el-table-column label="Exp" width="80">
        <template #default="{ row }">{{ row.cols?.experience ?? row.cols?.exp_reward ?? '—' }}</template>
      </el-table-column>
      <el-table-column label="类型" width="80">
        <template #default="{ row }">
          <el-tag v-if="isBoss(row)" size="small" type="danger">{{ isBossLabel(row) }}</el-tag>
          <span v-else class="sub">普通</span>
        </template>
      </el-table-column>
      <el-table-column v-if="category === 'monster'" label="掉落表" width="130">
        <template #default="{ row }">
          <el-tag v-if="row.cols?.drop_table_id" size="small" type="info">{{ row.cols.drop_table_id }}</el-tag>
          <span v-else class="sub">未绑定</span>
        </template>
      </el-table-column>
      <el-table-column v-else label="掉落组" width="90">
        <template #default="{ row }"><span class="sub">见详情页</span></template>
      </el-table-column>
    </el-table>

    <div class="pager">
      <el-pagination v-model:current-page="page" :page-size="limit" :total="total" layout="prev, pager, next, jumper" @current-change="load" />
    </div>

    <AssetCreateDialog v-model="createOpen" :category="category" @created="onCreated" />
  </div>
</template>

<script setup>
import { onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { api, qs, mediaUrl } from '../api.js';
import AssetCreateDialog from '../components/AssetCreateDialog.vue';

const router = useRouter();
const route = useRoute();
// A2：列表组件被 /monsters 与 /original-monsters 共用，分类与返回路径由路由 meta 决定
const category = String(route.meta.category || 'monster');
const listPath = route.meta.listPath || '/monsters';
const createOpen = ref(false);
const rows = ref([]);
const total = ref(0);
const page = ref(1);
const limit = ref(50);
const loading = ref(false);
const q = ref('');
const elite = ref('');
const bossFilter = ref('');
const hpMin = ref(undefined);
const hpMax = ref(undefined);
const expMin = ref(undefined);
const expMax = ref(undefined);

const COLS = category === 'original_monster'
  ? 'original_monster_id,display_name,level,experience,stats.max_health,stats.ac_min,stats.ac_max,stats.min_dc,stats.max_dc,is_boss'
  : 'monster_id,display_name,max_health,exp_reward,min_dc,max_dc,ac_min,ac_max,element,is_elite,drop_table_id';

const pair = (a, b) => (a === undefined || a === null ? b ?? '—' : `${a}–${b ?? a}`);
// 原版怪物的 stats.* 在台账里是平铺字段；活怪物是普通字段
const hpOf = (row) => {
  const c = row.cols || {};
  return category === 'original_monster' ? (c['stats.max_health'] ?? '—') : (c.max_health ?? '—');
};
const acMin = (row) => (category === 'original_monster' ? row.cols?.['stats.ac_min'] : row.cols?.ac_min);
const acMax = (row) => (category === 'original_monster' ? row.cols?.['stats.ac_max'] : row.cols?.ac_max);
const dcMin = (row) => (category === 'original_monster' ? row.cols?.['stats.min_dc'] : row.cols?.min_dc);
const dcMax = (row) => (category === 'original_monster' ? row.cols?.['stats.max_dc'] : row.cols?.max_dc);
const isBoss = (row) => (category === 'original_monster' ? row.cols?.is_boss : row.cols?.is_elite);
const isBossLabel = (row) => (category === 'original_monster' ? 'BOSS' : '精英');

async function load() {
  loading.value = true;
  try {
    const filter = {};
    if (category === 'original_monster') {
      if (bossFilter.value !== '') filter.is_boss = bossFilter.value === 'true';
    } else if (elite.value !== '') filter.is_elite = elite.value === 'true';
    const range = {};
    const hpField = category === 'original_monster' ? 'stats.max_health' : 'max_health';
    if (hpMin.value !== undefined && hpMin.value !== null) range[hpField] = { ...(range[hpField] || {}), min: hpMin.value };
    if (hpMax.value !== undefined && hpMax.value !== null) range[hpField] = { ...(range[hpField] || {}), max: hpMax.value };
    const expField = category === 'original_monster' ? 'experience' : 'exp_reward';
    if (expMin.value !== undefined && expMin.value !== null) range[expField] = { ...(range[expField] || {}), min: expMin.value };
    if (expMax.value !== undefined && expMax.value !== null) range[expField] = { ...(range[expField] || {}), max: expMax.value };
    const d = await api('/assets' + qs({
      category, q: q.value, page: page.value, limit: limit.value, columns: COLS,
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
  router.push(`${listPath}/${asset.id}`);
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
