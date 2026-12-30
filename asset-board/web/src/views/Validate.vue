<template>
  <div>
    <el-row :gutter="12" style="margin-bottom: 12px">
      <el-col :span="6"><el-card shadow="never" class="stat"><div class="num">{{ summary.total || rawIssues.length || 0 }}</div><div class="lbl">问题总数</div></el-card></el-col>
      <el-col :span="6"><el-card shadow="never" class="stat"><div class="num err">{{ summary.error || 0 }}</div><div class="lbl">error（阻断发布）</div></el-card></el-col>
      <el-col :span="6"><el-card shadow="never" class="stat"><div class="num warn">{{ summary.warn || 0 }}</div><div class="lbl">warn（提示）</div></el-card></el-col>
      <el-col :span="6"><el-card shadow="never" class="stat"><div class="num">{{ summary.info || 0 }}</div><div class="lbl">info</div></el-card></el-col>
    </el-row>

    <el-alert v-if="realMissing.length" type="error" :closable="false" show-icon style="margin-bottom: 12px"
      :title="`发现 ${realMissing.length} 条真实 NPC 引用缺失（npc_board / npc_guard），已在下方高亮显示；可前往 NPC 页查看`">
      <div class="row">
        <el-button size="small" type="danger" @click="goNpcs()">跳转 /npcs 查看 NPC</el-button>
        <span class="hint">{{ realMissing.map((i) => `${i.biz_key}.${i.field}`).join('、') }}</span>
      </div>
    </el-alert>

    <el-card shadow="never" class="bar">
      <div class="row">
        <el-select v-model="severity" placeholder="级别" clearable style="width: 130px">
          <el-option v-for="s in severityOptions" :key="s.value" :label="`${s.value}（${s.count}）`" :value="s.value" />
        </el-select>
        <el-select v-model="code" placeholder="code" clearable style="width: 200px">
          <el-option v-for="c in codeOptions" :key="c.value" :label="`${c.value}（${c.count}）`" :value="c.value" />
        </el-select>
        <el-select v-model="category" placeholder="分类" clearable style="width: 170px">
          <el-option v-for="c in categoryOptions" :key="c.value" :label="`${c.value}（${c.count}）`" :value="c.value" />
        </el-select>
        <el-button type="primary" aria-label="刷新校验结果" @click="load">刷新</el-button>
        <el-button @click="resetFilters">清空筛选</el-button>
        <el-button type="success" plain @click="exportCsv">导出 CSV（当前 {{ issues.length }} 条）</el-button>
        <span class="total" style="margin-left: auto">显示 {{ issues.length }} / {{ rawIssues.length }}</span>
      </div>
      <div class="chips">
        <span class="chip-label">按 code：</span>
        <el-tag v-for="c in codeOptions" :key="'code-' + c.value" size="small" :type="code === c.value ? 'primary' : 'info'"
          effect="plain" class="chip" @click="toggleFilter('code', c.value)">{{ c.value }}（{{ c.count }}）</el-tag>
        <span class="chip-label" style="margin-left: 12px">按分类：</span>
        <el-tag v-for="c in categoryOptions" :key="'cat-' + c.value" size="small" :type="category === c.value ? 'primary' : 'info'"
          effect="plain" class="chip" @click="toggleFilter('category', c.value)">{{ c.value }}（{{ c.count }}）</el-tag>
      </div>
    </el-card>

    <el-card shadow="never" class="mb">
      <template #header>
        <div class="row">
          <b>missing_media 按来源分类</b>
          <el-tag size="small" type="warning">{{ filteredMissingMedia.length }} 条</el-tag>
          <span class="hint">res:// 引用的媒体文件不存在；按来源分类折叠展示（与当前筛选一致，主表仍保留全部 issue）</span>
        </div>
      </template>
      <el-empty v-if="!missingMediaGroups.length" :image-size="48" description="当前筛选下没有 missing_media" />
      <el-collapse v-else>
        <el-collapse-item v-for="g in missingMediaGroups" :key="g.category" :name="g.category">
          <template #title>
            <b>{{ g.category }}</b>
            <el-tag size="small" type="warning" style="margin-left: 8px">{{ g.count }} 条</el-tag>
          </template>
          <el-table :data="g.items" size="small">
            <el-table-column prop="severity" label="级别" width="80" />
            <el-table-column prop="biz_key" label="主键" width="170" show-overflow-tooltip />
            <el-table-column prop="field" label="字段" width="110" />
            <el-table-column prop="message" label="说明" min-width="320" show-overflow-tooltip />
          </el-table>
        </el-collapse-item>
      </el-collapse>
    </el-card>

    <el-card shadow="never">
      <el-table :data="issues" size="small" height="560" :row-class-name="rowClassName">
        <el-table-column prop="severity" label="级别" width="80">
          <template #default="{ row }"><el-tag :type="row.severity === 'error' ? 'danger' : row.severity === 'warn' ? 'warning' : 'info'" size="small">{{ row.severity }}</el-tag></template>
        </el-table-column>
        <el-table-column prop="code" label="code" width="140" />
        <el-table-column prop="category" label="分类" width="110" />
        <el-table-column prop="biz_key" label="主键" width="170" show-overflow-tooltip />
        <el-table-column prop="field" label="字段" width="150" show-overflow-tooltip />
        <el-table-column label="说明" min-width="320" show-overflow-tooltip>
          <template #default="{ row }">
            <el-tag v-if="isRealMissingIssue(row)" size="small" type="danger" effect="dark" style="margin-right: 6px">真实缺失</el-tag>
            {{ row.message }}
          </template>
        </el-table-column>
        <el-table-column label="操作" width="120">
          <template #default="{ row }">
            <el-button v-if="isRealMissingIssue(row)" size="small" type="danger" link @click="goNpcs(row)">去 /npcs</el-button>
            <span v-else class="hint">—</span>
          </template>
        </el-table-column>
      </el-table>
    </el-card>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { api } from '../api.js';
import { ariaLiveAnnounce } from '../lib/a11yFocus.js';

// <pure-helpers>
// 4 条真实缺失：task 的 giver_npc / turn_in_npc 指向 Demo 层 NPC 中不存在的 npc_board / npc_guard
function isRealMissingIssue(issue) {
  if (!issue || issue.code !== 'dangling_ref') return false;
  const msg = String(issue.message || '');
  const field = String(issue.field || '');
  const refMissingNpc = /npc:(\s*)?(npc_board|npc_guard)(\s|$|，|,|。|）)/.test(msg)
    || /npc:(npc_board|npc_guard)/.test(msg);
  const refField = field === 'giver_npc' || field === 'turn_in_npc' || field === 'objectives.target_id';
  const mentions = /npc_board|npc_guard/.test(msg);
  return !!((refMissingNpc && (refField || mentions)) || (refField && mentions));
}

function countBy(issues, field) {
  const m = new Map();
  for (const i of issues || []) {
    const v = String((i && i[field]) ?? '');
    if (!v) continue;
    m.set(v, (m.get(v) || 0) + 1);
  }
  return [...m.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

function filterIssues(issues, filters = {}) {
  const sev = String(filters.severity || '');
  const cd = String(filters.code || '');
  const cat = String(filters.category || '');
  return (Array.isArray(issues) ? issues : []).filter((i) => {
    if (sev && i.severity !== sev) return false;
    if (cd && i.code !== cd) return false;
    if (cat && i.category !== cat) return false;
    return true;
  });
}

function groupMissingMedia(issues) {
  const map = new Map();
  for (const i of issues || []) {
    if (!i || i.code !== 'missing_media') continue;
    const cat = String(i.category || '未分类');
    if (!map.has(cat)) map.set(cat, { category: cat, count: 0, items: [] });
    const g = map.get(cat);
    g.count += 1;
    g.items.push(i);
  }
  return [...map.values()].sort((a, b) => b.count - a.count || a.category.localeCompare(b.category));
}

function csvCell(v) {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

const CSV_COLUMNS = ['severity', 'code', 'category', 'asset_id', 'biz_key', 'field', 'message'];

function issuesToCsv(issues) {
  const lines = [CSV_COLUMNS.join(',')];
  for (const i of issues || []) {
    lines.push(CSV_COLUMNS.map((c) => csvCell(i ? i[c] : '')).join(','));
  }
  return lines.join('\r\n');
}

function downloadCsvText(filename, text) {
  const blob = new Blob(['\uFEFF' + text], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
// </pure-helpers>

const router = useRouter();
const summary = ref({});
const rawIssues = ref([]);
const severity = ref('');
const code = ref('');
const category = ref('');
const loading = ref(false);

const codeOptions = computed(() => countBy(rawIssues.value, 'code'));
const categoryOptions = computed(() => countBy(rawIssues.value, 'category'));
const severityOptions = computed(() => {
  const counts = countBy(rawIssues.value, 'severity');
  const order = ['error', 'warn', 'info'];
  return order.map((v) => ({ value: v, count: (counts.find((x) => x.value === v) || { count: 0 }).count }));
});
const issues = computed(() => filterIssues(rawIssues.value, { severity: severity.value, code: code.value, category: category.value }));
const filteredMissingMedia = computed(() => issues.value.filter((i) => i.code === 'missing_media'));
const missingMediaGroups = computed(() => groupMissingMedia(issues.value));
const realMissing = computed(() => rawIssues.value.filter(isRealMissingIssue));

function toggleFilter(key, value) {
  if (key === 'code') code.value = code.value === value ? '' : value;
  if (key === 'category') category.value = category.value === value ? '' : value;
}
function resetFilters() {
  severity.value = '';
  code.value = '';
  category.value = '';
}
function rowClassName({ row }) {
  if (isRealMissingIssue(row)) return 'row-real-missing';
  if (row.severity === 'error') return 'row-error';
  if (row.code === 'missing_media') return 'row-missing-media';
  return '';
}
function goNpcs() {
  router.push('/npcs');
}

function exportCsv() {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  downloadCsvText(`validate-issues-${stamp}.csv`, issuesToCsv(issues.value));
  ariaLiveAnnounce(`已导出 ${issues.value.length} 条 issue 为 CSV`);
  ElMessage.success(`已导出 ${issues.value.length} 条 issue 为 CSV`);
}

async function load() {
  loading.value = true;
  try {
    // 一次拉全量，筛选在本地完成：保证筛选结果与计数/汇总一致，不吞掉任何 issue
    const d = await api('/validate');
    summary.value = d.summary || {};
    rawIssues.value = d.issues || [];
    ariaLiveAnnounce(`校验完成：${summary.value.error || 0} 个 error / ${summary.value.warn || 0} 个 warn`);
  } catch (e) { ElMessage.error(e.message); } finally { loading.value = false; }
}

onMounted(load);
</script>

<style scoped>
.stat { text-align: center; }
.num { font-size: 24px; font-weight: 700; }
.num.err { color: var(--danger); }
.num.warn { color: var(--warning); }
.lbl { color: var(--text-secondary); font-size: 12px; }
.bar { margin-bottom: 12px; }
.row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.total { color: var(--text-secondary); font-size: 12px; }
.hint { color: var(--text-secondary); font-size: 12px; }
.chips { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin-top: 10px; }
.chip-label { color: var(--text-secondary); font-size: 12px; }
.chip { cursor: pointer; }
.mb { margin-bottom: 12px; }
:deep(.row-real-missing) { --el-table-tr-bg-color: #fef0f0; }
:deep(.row-real-missing td) { background: #fef0f0 !important; }
:deep(.row-error td) { color: var(--danger); }
:deep(.row-missing-media td) { background: #fdf6ec; }
</style>
