<template>
  <div>
    <el-card shadow="never" class="bar">
      <el-select v-model="entity" placeholder="对象类型" clearable style="width: 150px" @change="load">
        <el-option v-for="e in entities" :key="e" :label="e" :value="e" />
      </el-select>
      <el-select v-model="limit" style="width: 120px" @change="load">
        <el-option :value="100" label="最近 100 条" />
        <el-option :value="300" label="最近 300 条" />
        <el-option :value="1000" label="最近 1000 条" />
      </el-select>
      <el-button @click="load">刷新</el-button>
      <span class="total">共 {{ filtered.length }} 条</span>
    </el-card>

    <el-table v-loading="loading" :data="filtered" size="small" height="calc(100vh - 200px)">
      <el-table-column label="时间" width="180">
        <template #default="{ row }">{{ fmtTime(row.created_at) }}</template>
      </el-table-column>
      <el-table-column prop="entity" label="对象" width="100" />
      <el-table-column prop="action" label="动作" width="110" />
      <el-table-column prop="entity_id" label="对象 ID" width="230" show-overflow-tooltip />
      <el-table-column label="变更内容" min-width="320">
        <template #default="{ row }"><code class="changes">{{ JSON.stringify(row.changes) }}</code></template>
      </el-table-column>
      <el-table-column prop="actor" label="来源" width="80" />
    </el-table>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { api } from '../api.js';
import { getProjectId } from '../lib/project.js';

const rows = ref([]);
const loading = ref(false);
const entity = ref('');
const limit = ref(300);
// 实体取值由后端给出（与 change_log 实际写入值一致，AB-014）
const entities = ref([]);

const filtered = computed(() => (entity.value ? rows.value.filter((r) => r.entity === entity.value) : rows.value));
const fmtTime = (t) => (t ? String(t).replace('T', ' ').slice(0, 19) : '—');

async function load() {
  loading.value = true;
  try {
    const pid = getProjectId();
    if (!pid) { rows.value = []; entities.value = []; return; }
    const [list, ents] = await Promise.all([
      api(`/projects/${pid}/change-log?limit=${limit.value}`),
      api(`/projects/${pid}/change-log/entities`),
    ]);
    rows.value = list;
    entities.value = (ents || []).map((x) => x.entity);
  } catch (e) { ElMessage.error(e.message); } finally { loading.value = false; }
}
onMounted(load);
</script>

<style scoped>
.bar { margin-bottom: 12px; }
.bar :deep(.el-card__body) { display: flex; gap: 10px; align-items: center; }
.total { margin-left: auto; color: var(--text-secondary); font-size: 12px; }
.changes { font-size: 12px; color: var(--text-secondary); word-break: break-all; }
</style>
