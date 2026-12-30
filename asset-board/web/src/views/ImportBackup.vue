<template>
  <div>
    <el-card shadow="never" header="导入（文件 → 库）" class="mb">
      <el-alert v-if="status && status.missing_categories && status.missing_categories.length" type="error" :closable="false" show-icon style="margin-bottom: 10px"
        :title="`缺失分类告警：${status.missing_categories.length} / ${status.total_categories} 个分类尚未入库`">
        <div class="row">
          <span>{{ status.missing_categories.join('、') }}</span>
          <el-button size="small" type="danger" link :loading="importing" @click="runImport">一键导入补齐</el-button>
        </div>
      </el-alert>
      <el-alert v-else-if="status" type="success" :closable="false" show-icon style="margin-bottom: 10px"
        :title="`分类覆盖完整：${status.imported_categories} / ${status.total_categories} 个分类已入库`" />

      <div class="row">
        <el-button type="primary" :loading="importing" aria-label="导入全部源文件" @click="runImport">导入全部源</el-button>
        <el-button @click="refresh">刷新状态</el-button>
        <span class="hint">导入前自动快照；幂等 upsert，不删除文件里没有的条目；完成后展示 stats.by_category 与 missing_categories</span>
      </div>

      <el-card shadow="never" class="inner-card" style="margin-top: 12px">
        <template #header>
          <div class="row">
            <b>分类覆盖表</b>
            <el-tag size="small" type="info">共 {{ coverage.total }} 类</el-tag>
            <el-tag size="small" :type="coverage.missingCount ? 'danger' : 'success'">已导入 {{ coverage.imported }} / {{ coverage.total }}</el-tag>
            <el-tag v-if="coverage.missingCount" size="small" type="danger">缺失 {{ coverage.missingCount }} 类</el-tag>
            <span class="hint" style="margin-left: auto">数据源：GET /api/import/status（33 分类随源文件清单动态展示）</span>
          </div>
        </template>
        <el-table :data="coverageRows" size="small" max-height="460" :row-class-name="coverageRowClass">
          <el-table-column label="分类名" width="170">
            <template #default="{ row }"><b>{{ row.name }}</b><div class="sub">{{ row.key }}</div></template>
          </el-table-column>
          <el-table-column prop="source_glob" label="源文件 source_glob" min-width="300" show-overflow-tooltip />
          <el-table-column prop="asset_count" label="资产数" width="100" align="right" />
          <el-table-column label="已导入" width="100">
            <template #default="{ row }">
              <el-tag :type="row.imported ? 'success' : 'danger'" size="small">{{ row.imported ? '已导入' : '缺失' }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column label="源文件存在" width="110">
            <template #default="{ row }">
              <el-tag v-if="row.exists === undefined" type="info" size="small">—</el-tag>
              <el-tag v-else :type="row.exists ? 'success' : 'info'" size="small">{{ row.exists ? '是' : '否' }}</el-tag>
            </template>
          </el-table-column>
        </el-table>
      </el-card>

      <el-card v-if="lastImport" shadow="never" class="inner-card" style="margin-top: 12px">
        <template #header>
          <div class="row">
            <b>最近一次导入结果</b>
            <el-tag v-if="lastImportErrors.length" size="small" type="danger">{{ lastImportErrors.length }} 个错误</el-tag>
            <el-tag v-else size="small" type="success">导入成功</el-tag>
            <span v-if="lastImport.backup" class="hint">写前快照：{{ lastImport.backup }}</span>
          </div>
        </template>
        <el-alert v-if="lastImportErrors.length" type="error" :closable="false" show-icon style="margin-bottom: 8px"
          :title="`导入过程有 ${lastImportErrors.length} 个分类报错`">
          <div v-for="(e, i) in lastImportErrors" :key="i" class="sub">{{ e.category }}：{{ e.error }}</div>
        </el-alert>
        <div class="row" style="margin-bottom: 8px">
          <el-tag size="small" type="info">资产统计：{{ importAssetText }}</el-tag>
          <el-tag v-for="(v, k) in importByCategoryCount" :key="k" size="small" type="info">{{ k }}：{{ v }} 类</el-tag>
        </div>
        <el-alert v-if="lastMissingCategories.length" type="warning" :closable="false" show-icon style="margin-bottom: 8px"
          :title="`导入后仍有 ${lastMissingCategories.length} 个分类无资产（missing_categories）`">
          <div>{{ lastMissingCategories.join('、') }}</div>
        </el-alert>
        <el-alert v-else type="success" :closable="false" show-icon style="margin-bottom: 8px" title="导入后无缺失分类（missing_categories 为空）" />
        <el-table v-if="byCategoryRows.length" :data="byCategoryRows" size="small" max-height="320">
          <el-table-column prop="category" label="分类" width="170" />
          <el-table-column prop="loaded" label="加载" width="80" align="right" />
          <el-table-column prop="inserted" label="新增" width="80" align="right" />
          <el-table-column prop="updated" label="更新" width="80" align="right" />
          <el-table-column prop="unchanged" label="未变" width="80" align="right" />
          <el-table-column prop="removed" label="移除" width="80" align="right" />
        </el-table>
        <div v-else class="hint">本次导入未返回 stats.by_category</div>
      </el-card>
    </el-card>

    <el-card shadow="never" header="备份（库 → 本地快照 / 导出）" class="mb">
      <div class="row">
        <el-button type="warning" plain :loading="backing" @click="snapshotNow">立即快照</el-button>
        <el-button @click="exportJson">导出 JSON</el-button>
        <span class="hint">快照用于下方「恢复」（覆盖当前库）；导出 JSON 用于离线备份/迁移；快照与导出一律先落 backup/ 目录</span>
      </div>
    </el-card>

    <el-card shadow="never" header="恢复（本地快照 → 库）">
      <el-alert type="warning" :closable="false" show-icon style="margin-bottom: 10px"
        title="恢复会用所选快照覆盖当前库（操作不可撤销）。点击「恢复」后会弹出确认框，必须二次确认才会执行。" />
      <el-table :data="backups" size="small">
        <el-table-column prop="name" label="文件名" min-width="320" />
        <el-table-column prop="size" label="大小" width="120">
          <template #default="{ row }">{{ (row.size / 1024).toFixed(1) }} KB</template>
        </el-table-column>
        <el-table-column prop="created_at" label="时间" width="200" />
        <el-table-column label="操作" width="120">
          <template #default="{ row }">
            <el-button size="small" type="danger" link @click="restore(row)">恢复</el-button>
          </template>
        </el-table-column>
      </el-table>
    </el-card>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api } from '../api.js';
import { getProjectId, pickProject } from '../lib/project.js';
import { formatJobStats } from '../lib/publishStats.js';
import { ariaLiveAnnounce } from '../lib/a11yFocus.js';

// <pure-helpers>
function coverageSummary(status) {
  const s = status || {};
  const cats = Array.isArray(s.categories) ? s.categories : [];
  const total = Number(s.total_categories != null ? s.total_categories : cats.length) || 0;
  const imported = Number(s.imported_categories != null ? s.imported_categories : cats.filter((c) => c && c.imported).length) || 0;
  const missingKeys = Array.isArray(s.missing_categories)
    ? s.missing_categories.slice()
    : cats.filter((c) => c && !c.imported).map((c) => c.key);
  const missingCount = missingKeys.length;
  const percent = total > 0 ? Math.round((imported / total) * 100) : 0;
  return { total, imported, missingCount, missingKeys, percent };
}

function missingCategoriesAlertText(status) {
  const c = coverageSummary(status);
  if (!c.missingCount) return '';
  return `缺失分类告警：${c.missingCount} / ${c.total} 个分类尚未入库（${c.missingKeys.join('、')}）`;
}

function toByCategoryRows(stats) {
  const by = stats && typeof stats.by_category === 'object' && stats.by_category ? stats.by_category : {};
  return Object.entries(by).map(([category, v]) => ({
    category,
    loaded: Number((v && v.loaded) || 0),
    inserted: Number((v && v.inserted) || 0),
    updated: Number((v && v.updated) || 0),
    unchanged: Number((v && v.unchanged) || 0),
    removed: Number((v && v.removed) || 0),
  }));
}
// </pure-helpers>

const projectId = ref('');
const status = ref(null);
const sourceExists = ref({});
const backups = ref([]);
const lastImport = ref(null);
const importing = ref(false);
const backing = ref(false);

const coverage = computed(() => coverageSummary(status.value));
const coverageRows = computed(() => {
  const cats = status.value && Array.isArray(status.value.categories) ? status.value.categories : [];
  return cats.map((c) => ({ ...c, exists: Object.prototype.hasOwnProperty.call(sourceExists.value, c.key) ? sourceExists.value[c.key] : undefined }));
});
const coverageRowClass = ({ row }) => (row && !row.imported ? 'row-missing-category' : '');

const lastImportErrors = computed(() => (lastImport.value && Array.isArray(lastImport.value.errors) ? lastImport.value.errors : []));
const lastMissingCategories = computed(() => (lastImport.value && Array.isArray(lastImport.value.missing_categories) ? lastImport.value.missing_categories : []));
const byCategoryRows = computed(() => toByCategoryRows(lastImport.value || {}));
const importByCategoryCount = computed(() => {
  const rows = byCategoryRows.value;
  if (!rows.length) return {};
  return { 有数据: rows.filter((r) => r.loaded > 0).length, 空: rows.filter((r) => r.loaded === 0).length };
});
const importAssetText = computed(() => {
  const s = lastImport.value || {};
  if (s.assets && typeof s.assets === 'object') return formatJobStats({ files: s.files, assets: s.assets, changes: s.changes });
  return formatJobStats({ assets: s.assets, changes: s.changes });
});

async function refresh() {
  try {
    const ps = await api('/projects');
    projectId.value = pickProject(ps, getProjectId());
    if (!projectId.value) return;
    const [st, src, bks] = await Promise.all([
      api('/import/status'),
      api(`/projects/${projectId.value}/import-sources`).catch(() => []),
      api('/backups'),
    ]);
    status.value = st;
    sourceExists.value = Object.fromEntries((src || []).map((s) => [s.key, !!s.exists]));
    backups.value = bks || [];
  } catch (e) { ElMessage.error(e.message); }
}

async function runImport() {
  if (!projectId.value) { ElMessage.warning('尚未选择项目'); return; }
  importing.value = true;
  try {
    lastImport.value = await api(`/projects/${projectId.value}/import`, { method: 'POST', body: {} });
    ariaLiveAnnounce(`导入完成：${coverageSummary(status.value).missingCount ? '仍有缺失分类' : '全部导入'}`);
    ElMessage.success(`导入完成：${coverageSummary(status.value).missingCount ? '仍有缺失分类，请查看告警' : '全部导入'}`);
    await refresh();
  } catch (e) { ElMessage.error(e.message); } finally { importing.value = false; }
}

async function snapshotNow() {
  backing.value = true;
  try {
    const r = await api('/backup', { method: 'POST', body: { reason: 'manual' } });
    ariaLiveAnnounce(`已生成快照 ${r.name}`);
    ElMessage.success(`已生成快照 ${r.name}`);
    await refresh();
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
    await ElMessageBox.confirm(`恢复快照「${row.name}」会覆盖当前库（不会自动回滚），确定恢复？`, '恢复快照（二次确认）', {
      type: 'warning', confirmButtonText: '确认覆盖恢复', cancelButtonText: '取消', confirmButtonClass: 'el-button--danger',
    });
    await api('/backups/restore', { method: 'POST', body: { name: row.name } });
    ariaLiveAnnounce(`已恢复快照 ${row.name}`);
    ElMessage.success(`已恢复快照 ${row.name}`);
    await refresh();
  } catch (e) { if (e !== 'cancel') ElMessage.error(e.message || String(e)); }
}

onMounted(refresh);
</script>

<style scoped>
.mb { margin-bottom: 12px; }
.row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.hint { color: var(--text-secondary); font-size: 12px; }
.sub { color: var(--text-secondary); font-size: 11px; }
.res { font-size: 12px; margin: 0; max-height: 220px; overflow: auto; }
.inner-card { background: var(--el-fill-color-lighter); }
:deep(.row-missing-category td) { background: #fef0f0 !important; }
</style>
