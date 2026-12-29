<template>
  <el-row :gutter="12">
    <el-col :span="7">
      <el-card shadow="never" header="概率表（爆率 / 卡池）">
        <el-table :data="tables" size="small" highlight-current-row @row-click="pick" height="600">
          <el-table-column prop="table_key" label="table_key" min-width="150" show-overflow-tooltip />
          <el-table-column prop="kind" label="类型" width="90" />
          <el-table-column prop="entry_count" label="条目" width="60" />
        </el-table>
      </el-card>
    </el-col>
    <el-col :span="17">
      <el-card shadow="never" :header="detail ? `${detail.table_key} · ${detail.kind} · roll_count=${detail.roll_count}${detail.chance !== null && detail.chance !== undefined ? ' · chance=' + detail.chance : ''}` : '选择左侧概率表'">
        <div v-if="detail">
          <el-table :data="detail.entries" size="small" max-height="560">
            <el-table-column label="目标" min-width="200">
              <template #default="{ row }">{{ row.target_category }} : {{ row.target_key }}</template>
            </el-table-column>
            <el-table-column prop="weight" label="权重" width="80" />
            <el-table-column label="数量" width="90">
              <template #default="{ row }">{{ row.min_qty }}–{{ row.max_qty }}</template>
            </el-table-column>
            <el-table-column label="条件" min-width="160">
              <template #default="{ row }"><code v-if="Object.keys(row.cond).length">{{ JSON.stringify(row.cond) }}</code><span v-else>-</span></template>
            </el-table-column>
            <el-table-column label="概率" width="90">
              <template #default="{ row }">{{ (row.probability * 100).toFixed(2) }}%</template>
            </el-table-column>
            <el-table-column label="期望数量" width="90">
              <template #default="{ row }">{{ row.expected }}</template>
            </el-table-column>
          </el-table>
        </div>
        <el-empty v-else description="选择左侧一张表查看条目与概率" />
      </el-card>
    </el-col>
  </el-row>
</template>

<script setup>
import { onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage } from 'element-plus';
import { api } from '../api.js';

const route = useRoute();
const tables = ref([]);
const detail = ref(null);

async function pick(row) {
  try { detail.value = await api('/prob-tables/' + row.id); } catch (e) { ElMessage.error(e.message); }
}

function pickByQuery() {
  const key = route.query.table;
  const hit = key ? tables.value.find((t) => t.table_key === key) : null;
  if (hit) pick(hit);
}

onMounted(async () => {
  try {
    tables.value = await api('/prob-tables');
    const key = route.query.table;
    const hit = key ? tables.value.find((t) => t.table_key === key) : null;
    if (hit) await pick(hit);
    else if (tables.value.length) pick(tables.value[0]);
  } catch (e) { ElMessage.error(e.message); }
});
watch(() => route.query.table, pickByQuery);
</script>
