<template>
  <div class="page">
    <div class="bar">
      <el-button type="primary" @click="load">刷新</el-button>
      <el-button type="success" @click="importOpen = true">导入存档</el-button>
      <span class="total">共 {{ rows.length }} 个角色档</span>
      <span class="hint">存档目录：{{ dir }}</span>
    </div>

    <el-table :data="rows" size="small" height="calc(100vh - 220px)">
      <el-table-column label="角色" min-width="160" show-overflow-tooltip>
        <template #default="{ row }">
          {{ row.name }} <span class="sub">{{ row.file }}</span>
        </template>
      </el-table-column>
      <el-table-column label="等级" width="70">
        <template #default="{ row }">{{ row.level ?? '—' }}</template>
      </el-table-column>
      <el-table-column label="职业" width="90">
        <template #default="{ row }">{{ row.char_class || '—' }}</template>
      </el-table-column>
      <el-table-column label="金币" width="90">
        <template #default="{ row }">{{ row.gold ?? '—' }}</template>
      </el-table-column>
      <el-table-column label="地图" width="110">
        <template #default="{ row }">{{ row.map_id || '—' }}</template>
      </el-table-column>
      <el-table-column label="版本" width="70">
        <template #default="{ row }">{{ row.save_version ?? '—' }}</template>
      </el-table-column>
      <el-table-column label="存档时间" width="170">
        <template #default="{ row }">{{ row.updated_at || '—' }}</template>
      </el-table-column>
      <el-table-column label="状态" width="80">
        <template #default="{ row }">
          <el-tag v-if="row.error" size="small" type="danger">损坏</el-tag>
          <el-tag v-else size="small" type="success">正常</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="300">
        <template #default="{ row }">
          <el-button link type="primary" size="small" @click="openDetail(row)">详情</el-button>
          <el-button link type="primary" size="small" @click="doBackup(row)">备份</el-button>
          <el-button link type="primary" size="small" @click="doExport(row)">导出</el-button>
          <el-button link type="primary" size="small" @click="openBackups(row)">恢复</el-button>
          <el-button link type="danger" size="small" @click="doDelete(row)">删除</el-button>
        </template>
      </el-table-column>
    </el-table>

    <!-- 详情：只读展示背包 / 装备 / 任务 / 成就 / 图鉴 -->
    <el-dialog v-model="detailOpen" :title="`${detail?.summary?.name || ''}（${detail?.file || ''}）`" width="860px">
      <div v-if="detail" v-loading="detailLoading">
        <el-descriptions :column="3" border size="small">
          <el-descriptions-item label="等级">{{ detail.summary.level ?? '—' }}</el-descriptions-item>
          <el-descriptions-item label="职业">{{ detail.summary.char_class || '—' }}</el-descriptions-item>
          <el-descriptions-item label="金币">{{ detail.summary.gold ?? '—' }}</el-descriptions-item>
          <el-descriptions-item label="地图">{{ detail.summary.map_id || '—' }}</el-descriptions-item>
          <el-descriptions-item label="世界日">{{ detail.summary.world_day ?? '—' }}</el-descriptions-item>
          <el-descriptions-item label="save_version">{{ detail.summary.save_version ?? '—' }}</el-descriptions-item>
        </el-descriptions>
        <el-tabs style="margin-top: 12px">
          <el-tab-pane label="装备">
            <pre class="mono">{{ JSON.stringify(detail.sections.equipment, null, 1) || '{}' }}</pre>
          </el-tab-pane>
          <el-tab-pane label="背包">
            <pre class="mono">{{ JSON.stringify(detail.sections.inventory, null, 1) || '{}' }}</pre>
          </el-tab-pane>
          <el-tab-pane label="任务">
            <div class="kv">进行中 {{ Object.keys(detail.sections.quests).length }} 项</div>
            <pre class="mono">{{ JSON.stringify(detail.sections.quests, null, 1) }}</pre>
          </el-tab-pane>
          <el-tab-pane label="成就 / 图鉴">
            <div class="kv">
              成就解锁 {{ detail.sections.collection.achievements.unlocked }} · 已领取 {{ detail.sections.collection.achievements.claimed }}
              ｜ 图鉴解锁 {{ detail.sections.collection.codex.unlocked }}
            </div>
            <pre class="mono">{{ JSON.stringify({ achievements: detail.sections.collection.achievements, codex: detail.sections.collection.codex }, null, 1) }}</pre>
          </el-tab-pane>
        </el-tabs>
      </div>
    </el-dialog>

    <!-- 恢复：从备份列表选 -->
    <el-dialog v-model="backupOpen" :title="`恢复备份 — ${backupRow?.file || ''}`" width="560px">
      <div v-loading="backupLoading">
        <el-empty v-if="!backups.length" description="暂无备份" />
        <el-table :data="backups" size="small">
          <el-table-column label="备份目录" prop="dir" min-width="220" />
          <el-table-column label="时间" width="170">
            <template #default="{ row }">{{ row.mtime }}</template>
          </el-table-column>
          <el-table-column label="大小" width="90">
            <template #default="{ row }">{{ row.size }}</template>
          </el-table-column>
          <el-table-column label="" width="90">
            <template #default="{ row }">
              <el-button link type="primary" size="small" @click="doRestore(row)">还原</el-button>
            </template>
          </el-table-column>
        </el-table>
        <div class="hint">还原会先自动备份当前档，再写回所选备份内容。</div>
      </div>
    </el-dialog>

    <!-- 导入 -->
    <el-dialog v-model="importOpen" title="导入存档" width="640px">
      <el-form label-width="110px">
        <el-form-item label="存档文件名">
          <el-input v-model="importFile" placeholder="char_xxx.sav（只允许 char_*.sav）" />
        </el-form-item>
        <el-form-item label="JSON 内容">
          <el-input v-model="importContent" type="textarea" :rows="12" placeholder="粘贴存档 JSON（需含 save_version）" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="importOpen = false">取消</el-button>
        <el-button type="primary" :loading="importing" @click="doImport">导入（覆盖前自动备份）</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { onMounted, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api } from '../api.js';

const rows = ref([]);
const dir = ref('');
const detailOpen = ref(false);
const detail = ref(null);
const detailLoading = ref(false);
const backupOpen = ref(false);
const backupRow = ref(null);
const backups = ref([]);
const backupLoading = ref(false);
const importOpen = ref(false);
const importFile = ref('');
const importContent = ref('');
const importing = ref(false);

async function load() {
  try {
    const d = await api('/saves');
    rows.value = d.saves || [];
    dir.value = d.dir || '';
  } catch (e) { ElMessage.error(e.message); }
}

async function openDetail(row) {
  detailOpen.value = true;
  detailLoading.value = true;
  detail.value = null;
  try { detail.value = await api(`/saves/${encodeURIComponent(row.file)}`); }
  catch (e) { ElMessage.error(e.message); }
  finally { detailLoading.value = false; }
}

async function doBackup(row) {
  try {
    const r = await api(`/saves/${encodeURIComponent(row.file)}/backup`, { method: 'POST' });
    if (r.success) ElMessage.success('已备份（存档目录 .bak + 台账备份目录）');
    else ElMessage.error((r.errors || [])[0]?.message || '备份失败');
  } catch (e) { ElMessage.error(e.message); }
}

async function openBackups(row) {
  backupOpen.value = true;
  backupRow.value = row;
  backupLoading.value = true;
  backups.value = [];
  try { backups.value = (await api(`/saves/backups/${encodeURIComponent(row.file)}`)).backups || []; }
  catch (e) { ElMessage.error(e.message); }
  finally { backupLoading.value = false; }
}

async function doRestore(bak) {
  try {
    await ElMessageBox.confirm(`把备份 ${bak.dir} 写回 ${backupRow.value.file}？当前档会先自动备份。`, '恢复存档', { type: 'warning' });
    const r = await api(`/saves/${encodeURIComponent(backupRow.value.file)}/restore`, { method: 'POST', body: { bak_dir: bak.dir } });
    if (r.success) { ElMessage.success('已恢复'); backupOpen.value = false; load(); }
    else ElMessage.error((r.errors || [])[0]?.message || '恢复失败');
  } catch (e) { if (e !== 'cancel') ElMessage.error(e.message || '已取消'); }
}

async function doExport(row) {
  try {
    const r = await fetch(`/api/saves/${encodeURIComponent(row.file)}/export`, { headers: authHeaders() });
    if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error((j.errors || [])[0]?.message || '导出失败'); }
    const blob = await r.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = row.file; a.click();
    URL.revokeObjectURL(url);
  } catch (e) { ElMessage.error(e.message); }
}

async function doDelete(row) {
  try {
    await ElMessageBox.confirm(`删除存档 ${row.file}？删除前会自动备份。`, '删除存档', { type: 'error', confirmButtonText: '删除' });
    const r = await api(`/saves/${encodeURIComponent(row.file)}`, { method: 'DELETE' });
    if (r.success) { ElMessage.success('已删除（自动备份）'); load(); }
    else ElMessage.error((r.errors || [])[0]?.message || '删除失败');
  } catch (e) { if (e !== 'cancel') ElMessage.error(e.message || '已取消'); }
}

async function doImport() {
  if (!/^char_[A-Za-z0-9_-]+\.sav$/.test(importFile.value || '')) { ElMessage.error('存档文件名必须是 char_*.sav'); return; }
  if (!importContent.value.trim()) { ElMessage.error('请粘贴 JSON 内容'); return; }
  importing.value = true;
  try {
    const r = await api('/saves/import', { method: 'POST', body: { file: importFile.value, content: importContent.value } });
    if (r.success) { ElMessage.success(`已导入 ${r.imported}（v${r.save_version}）`); importOpen.value = false; importContent.value = ''; load(); }
    else ElMessage.error((r.errors || [])[0]?.message || '导入失败');
  } catch (e) { ElMessage.error(e.message); }
  finally { importing.value = false; }
}

// 导出走 fetch（带令牌），api.js 只发 JSON 体
import { authHeaders } from '../lib/session.js';

onMounted(load);
</script>

<style scoped>
.bar { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; background: var(--bg-card); padding: 10px 12px; border-radius: 6px; margin-bottom: 10px; }
.total { margin-left: auto; color: var(--text-secondary); font-size: 12px; }
.hint { color: var(--text-secondary); font-size: 12px; }
.sub { color: var(--text-secondary); font-size: 12px; }
.kv { margin-bottom: 6px; font-size: 13px; }
.mono { max-height: 340px; overflow: auto; background: var(--bg-tertiary); border-radius: 6px; padding: 8px 10px; font-size: 12px; }
</style>
