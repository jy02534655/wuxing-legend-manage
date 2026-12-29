<template>
  <div>
    <el-card shadow="never" header="导入（文件 → 库）" class="mb">
      <div class="row">
        <el-button type="primary" :loading="importing" @click="runImport">导入全部源</el-button>
        <el-button :loading="backing" @click="snapshotNow">立即快照</el-button>
        <el-button @click="exportJson">导出 JSON</el-button>
        <span class="hint">导入前自动快照；幂等 upsert，不删除文件里没有的条目</span>
      </div>
      <el-alert v-if="lastImport" :type="lastImport.errors.length ? 'error' : 'success'" :closable="false" style="margin-top: 10px">
        <pre class="res">{{ JSON.stringify(lastImport, null, 2) }}</pre>
      </el-alert>
      <el-table :data="sources" size="small" style="margin-top: 12px">
        <el-table-column prop="key" label="分类" width="140" />
        <el-table-column prop="name" label="名称" width="120" />
        <el-table-column prop="source_glob" label="来源" min-width="280" />
        <el-table-column label="存在" width="80">
          <template #default="{ row }"><el-tag :type="row.exists ? 'success' : 'info'" size="small">{{ row.exists ? '是' : '否' }}</el-tag></template>
        </el-table-column>
      </el-table>
    </el-card>

    <el-card shadow="never" header="本地快照（L1）">
      <el-table :data="backups" size="small">
        <el-table-column prop="name" label="文件名" min-width="320" />
        <el-table-column prop="size" label="大小" width="120">
          <template #default="{ row }">{{ (row.size / 1024).toFixed(1) }} KB</template>
        </el-table-column>
        <el-table-column prop="created_at" label="时间" width="200" />
        <el-table-column label="操作" width="120">
          <template #default="{ row }">
            <el-button size="small" type="warning" link @click="restore(row)">恢复</el-button>
          </template>
        </el-table-column>
      </el-table>
    </el-card>
  </div>
</template>

<script setup>
import { onMounted, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api } from '../api.js';
import { getProjectId, pickProject } from '../lib/project.js';

const projectId = ref('');
const sources = ref([]);
const backups = ref([]);
const lastImport = ref(null);
const importing = ref(false);
const backing = ref(false);

async function refresh() {
  try {
    const ps = await api('/projects');
    projectId.value = pickProject(ps, getProjectId());
    if (!projectId.value) return;
    sources.value = await api(`/projects/${projectId.value}/import-sources`);
    backups.value = await api('/backups');
  } catch (e) { ElMessage.error(e.message); }
}

async function runImport() {
  importing.value = true;
  try {
    lastImport.value = await api(`/projects/${projectId.value}/import`, { method: 'POST', body: {} });
    ElMessage.success('导入完成');
    refresh();
  } catch (e) { ElMessage.error(e.message); } finally { importing.value = false; }
}

async function snapshotNow() {
  backing.value = true;
  try {
    const r = await api('/backup', { method: 'POST', body: { reason: 'manual' } });
    ElMessage.success(`已生成快照 ${r.name}`);
    refresh();
  } catch (e) { ElMessage.error(e.message); } finally { backing.value = false; }
}

async function exportJson() {
  try {
    const d = await api('/backup/export');
    const blob = new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `asset-board-export-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  } catch (e) { ElMessage.error(e.message); }
}

async function restore(row) {
  try {
    await ElMessageBox.confirm(`恢复快照 ${row.name} 会覆盖当前库，确定？`, '恢复快照', { type: 'warning' });
    await api('/backups/restore', { method: 'POST', body: { name: row.name } });
    ElMessage.success('已恢复');
    refresh();
  } catch (e) { if (e !== 'cancel') ElMessage.error(e.message || String(e)); }
}

onMounted(refresh);
</script>

<style scoped>
.mb { margin-bottom: 12px; }
.row { display: flex; gap: 10px; align-items: center; }
.hint { color: var(--text-secondary); font-size: 12px; }
.res { font-size: 12px; margin: 0; max-height: 220px; overflow: auto; }
</style>
