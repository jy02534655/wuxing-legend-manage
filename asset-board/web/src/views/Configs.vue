<template>
  <div>
    <el-card shadow="never" class="bar">
      <div class="row">
        <el-input v-model="q" placeholder="搜索 key / 标签" style="width: 260px" clearable @keyup.enter="load" @clear="load" />
        <el-input v-model="group" placeholder="分组前缀，如 数值/战斗" style="width: 240px" clearable @keyup.enter="load" @clear="load" />
        <el-button type="primary" @click="load">搜索</el-button>
        <span class="total" style="margin-left: auto">共 {{ total }} 项</span>
      </div>
    </el-card>

    <el-card shadow="never">
      <el-table :data="items" size="small" height="580" @row-click="open">
        <el-table-column prop="key" label="key" min-width="280" show-overflow-tooltip />
        <el-table-column prop="group_key" label="分组" width="140" />
        <el-table-column label="值" min-width="180" show-overflow-tooltip>
          <template #default="{ row }">{{ short(row.value) }}</template>
        </el-table-column>
        <el-table-column prop="value_type" label="类型" width="80" />
        <el-table-column prop="version" label="版本" width="60" />
        <el-table-column prop="updated_at" label="更新时间" width="180" />
      </el-table>
    </el-card>

    <el-drawer v-model="drawer" :title="current ? current.key : ''" size="640px">
      <div v-if="current">
        <p class="desc">{{ current.description || current.label }}</p>
        <el-input v-model="text" type="textarea" :rows="16" class="mono" />
        <div class="actions">
          <el-button type="primary" :loading="saving" @click="save">保存（草稿，P0 不回写文件）</el-button>
          <span class="ver">当前版本 v{{ current.version }}</span>
        </div>
      </div>
    </el-drawer>
  </div>
</template>

<script setup>
import { onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { api, qs } from '../api.js';

const q = ref('');
const group = ref('');
const items = ref([]);
const total = ref(0);
const drawer = ref(false);
const current = ref(null);
const text = ref('');
const saving = ref(false);

const short = (v) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s && s.length > 80 ? s.slice(0, 80) + '…' : s;
};

async function load() {
  try {
    const d = await api('/configs' + qs({ q: q.value, group: group.value, limit: 500 }));
    items.value = d.items;
    total.value = d.total;
  } catch (e) { ElMessage.error(e.message); }
}

async function open(row) {
  try {
    const d = await api('/configs/' + encodeURIComponent(row.key));
    current.value = d;
    text.value = JSON.stringify(d.value, null, 2);
    drawer.value = true;
  } catch (e) { ElMessage.error(e.message); }
}

async function save() {
  let value;
  try { value = JSON.parse(text.value); } catch { ElMessage.error('不是合法 JSON'); return; }
  saving.value = true;
  try {
    await api('/configs/' + encodeURIComponent(current.value.key), { method: 'PUT', body: { value, note: 'ui' } });
    ElMessage.success('已保存并记版本');
    load();
    drawer.value = false;
  } catch (e) { ElMessage.error(e.message); } finally { saving.value = false; }
}

onMounted(load);
</script>

<style scoped>
.bar { margin-bottom: 12px; }
.row { display: flex; gap: 10px; align-items: center; }
.total { color: #909399; font-size: 12px; }
.desc { color: #606266; font-size: 13px; }
.actions { margin-top: 12px; display: flex; gap: 12px; align-items: center; }
.ver { color: #909399; font-size: 12px; }
.mono :deep(textarea) { font-family: Consolas, monospace; font-size: 12px; }
</style>
