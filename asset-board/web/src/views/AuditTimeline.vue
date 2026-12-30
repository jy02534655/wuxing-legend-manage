<template>
  <div class="at-root" data-audit-readonly="1">
    <div class="at-head">
      <div>
        <h2 class="at-title">操作审计时间线</h2>
        <p class="at-sub">只读视图：数据源 change_log；支持按实体 / 动作 / 操作者 / 时间范围筛选、敏感操作标记与聚合统计、CSV/JSON 有界导出（敏感字段已遮蔽）。</p>
      </div>
      <div class="at-head-actions">
        <el-tag size="small" type="info" effect="plain">只读</el-tag>
        <el-button size="small" :loading="loading" data-audit-action="reload" @click="load">刷新</el-button>
        <el-button size="small" :loading="exporting === 'csv'" data-audit-action="export-csv" @click="downloadExport('csv')">导出 CSV</el-button>
        <el-button size="small" :loading="exporting === 'json'" data-audit-action="export-json" @click="downloadExport('json')">导出 JSON</el-button>
      </div>
    </div>

    <el-alert v-if="error" type="error" :title="error" show-icon :closable="false">
      <template #default>
        <span class="at-muted">路由未挂载或请求失败时在此提示；本视图不提供任何写入口。</span>
      </template>
    </el-alert>

    <el-card shadow="never" class="at-bar">
      <div class="at-filters">
        <el-select v-model="filters.entity" placeholder="实体" clearable style="width: 140px">
          <el-option v-for="e in entityOptions" :key="e" :label="entityLabel(e)" :value="e" />
        </el-select>
        <el-select v-model="filters.action" placeholder="动作" clearable style="width: 150px">
          <el-option v-for="a in actionOptions" :key="a" :label="actionLabel(a)" :value="a" />
        </el-select>
        <el-input v-model="filters.operator" placeholder="操作者（user / system）" clearable style="width: 180px" />
        <el-date-picker
          v-model="filters.dateRange"
          type="daterange"
          value-format="YYYY-MM-DD"
          range-separator="至"
          start-placeholder="开始日期"
          end-placeholder="结束日期"
          style="width: 260px"
          clearable
        />
        <el-input v-model="filters.keyword" placeholder="关键词：对象 ID / 动作 / 变更内容" clearable style="width: 220px" />
        <el-select v-model="limit" style="width: 120px" @change="onSizeChange">
          <el-option :value="20" label="每页 20 条" />
          <el-option :value="50" label="每页 50 条" />
          <el-option :value="100" label="每页 100 条" />
          <el-option :value="200" label="每页 200 条" />
          <el-option :value="500" label="每页 500 条" />
        </el-select>
        <el-switch v-model="filters.sensitiveOnly" active-text="仅敏感操作" />
        <el-radio-group v-model="viewMode" size="small">
          <el-radio-button value="cards">卡片</el-radio-button>
          <el-radio-button value="table">表格</el-radio-button>
        </el-radio-group>
        <el-select v-if="viewMode === 'cards'" v-model="groupBy" style="width: 120px">
          <el-option value="day" label="按日分组" />
          <el-option value="entity" label="按实体分组" />
        </el-select>
        <el-button v-if="hasActiveFilter" size="small" link @click="resetFilters">清空筛选</el-button>
      </div>
    </el-card>

    <div class="at-stats">
      <div class="at-stat"><span>记录总数</span><strong data-audit-stat="total">{{ total }}</strong></div>
      <div class="at-stat is-danger"><span>敏感操作</span><strong data-audit-stat="sensitive">{{ summary.sensitive_total }}</strong></div>
      <div class="at-stat"><span>实体数</span><strong data-audit-stat="entities">{{ summary.by_entity.length }}</strong></div>
      <div class="at-stat"><span>动作数</span><strong data-audit-stat="actions">{{ summary.by_action.length }}</strong></div>
      <div class="at-stat"><span>本页 / 总数</span><strong data-audit-stat="page">{{ rows.length }} / {{ total }}</strong></div>
    </div>

    <el-alert
      v-if="summary.sensitive_total > 0"
      type="warning"
      show-icon
      :closable="false"
      :title="`当前筛选含 ${summary.sensitive_total} 条敏感操作（删除 / 回滚 / 恢复 / 发布 / 导入 / 级联改名 / 批量更新 / GM 动作）`"
    />

    <!-- 卡片视图：按日 / 按实体分组，敏感操作高亮 -->
    <div v-if="viewMode === 'cards'" v-loading="loading" class="at-cards" data-audit-view="cards">
      <div v-if="!displayGroups.length && !loading" class="at-empty">暂无符合条件的审计记录</div>
      <section v-for="g in displayGroups" :key="g.key" class="at-group">
        <div class="at-group-head">
          <span class="at-group-label">{{ g.label }}</span>
          <span class="at-muted">{{ g.count }} 条</span>
          <el-tag v-if="g.sensitive_count" size="small" type="danger" effect="plain">敏感 {{ g.sensitive_count }}</el-tag>
        </div>
        <div class="at-card-list">
          <article
            v-for="row in g.items"
            :key="row.id"
            class="at-card"
            :class="{ 'is-sensitive': row.sensitive }"
            :data-sensitive="row.sensitive ? '1' : '0'"
          >
            <div class="at-card-head">
              <span class="at-time">{{ fmtTime(row.created_at) }}</span>
              <el-tag size="small" effect="plain">{{ row.entity_label }}<template v-if="row.entity_label !== row.entity">（{{ row.entity }}）</template></el-tag>
              <el-tag size="small" :type="actionTagType(row.action)">{{ row.action_label }}</el-tag>
              <el-tag v-if="row.sensitive" size="small" type="danger" effect="dark">敏感操作</el-tag>
              <span class="at-spacer" />
              <el-button v-if="row._jump" size="small" link type="primary" data-audit-action="jump" @click="goDetail(row)">{{ row._jump.label }}</el-button>
            </div>
            <div class="at-card-body">
              <div class="at-row">
                <span class="at-k">对象 ID</span><code class="at-code">{{ row.entity_id || '—' }}</code>
                <span class="at-k at-ml">来源</span><span>{{ row.operator || '—' }}</span>
              </div>
              <div v-for="(it, idx) in row._diff.slice(0, 6)" :key="idx" class="at-diff-line">
                <b>{{ it.label }}</b>
                <span v-if="it.label !== it.field" class="at-muted">（{{ it.field }}）</span>：
                <template v-if="it.paired">
                  <span class="at-old">{{ it.old }}</span><span class="at-arrow"> → </span><span class="at-new">{{ it.new }}</span>
                </template>
                <template v-else><span>{{ it.value }}</span></template>
              </div>
              <div v-if="!row._diff.length" class="at-muted">该条记录没有可展开的字段</div>
              <div v-else-if="row._diff.length > 6" class="at-muted">… 共 {{ row._diff.length }} 项字段变更</div>
            </div>
          </article>
        </div>
      </section>
    </div>

    <!-- 表格视图 -->
    <el-table
      v-else
      v-loading="loading"
      :data="tableRows"
      size="small"
      :row-class-name="rowClass"
      class="at-table"
      data-audit-view="table"
      highlight-current-row
    >
      <el-table-column label="时间" width="170">
        <template #default="{ row }">{{ fmtTime(row.created_at) }}</template>
      </el-table-column>
      <el-table-column label="实体" width="140">
        <template #default="{ row }">
          <span>{{ row.entity_label }}</span>
          <span v-if="row.entity_label !== row.entity" class="at-muted"> {{ row.entity }}</span>
        </template>
      </el-table-column>
      <el-table-column label="动作" width="160">
        <template #default="{ row }">
          <el-tag size="small" :type="actionTagType(row.action)">{{ row.action_label }}</el-tag>
          <el-tag v-if="row.sensitive" size="small" type="danger" class="at-sensitive-tag">敏感</el-tag>
        </template>
      </el-table-column>
      <el-table-column prop="entity_id" label="对象 ID" width="220" show-overflow-tooltip />
      <el-table-column label="变更摘要" min-width="320" show-overflow-tooltip>
        <template #default="{ row }"><span class="at-summary">{{ row._summary }}</span></template>
      </el-table-column>
      <el-table-column prop="operator" label="来源" width="90" />
      <el-table-column label="跳转" width="130">
        <template #default="{ row }">
          <el-button v-if="row._jump" size="small" link type="primary" data-audit-action="jump" @click="goDetail(row)">{{ row._jump.label }}</el-button>
          <span v-else class="at-muted">—</span>
        </template>
      </el-table-column>
    </el-table>

    <div class="at-pager">
      <el-pagination
        :current-page="page"
        :page-size="limit"
        :page-sizes="[20, 50, 100, 200, 500]"
        :total="total"
        layout="total, sizes, prev, pager, next"
        background
        small
        @current-change="onPageChange"
        @size-change="onSizeChange"
      />
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { api } from '../api.js';
import { authHeaders } from '../lib/session.js';
import { getProjectId } from '../lib/project.js';
import {
  ACTION_LABELS,
  ENTITY_LABELS,
  actionLabel,
  actionTagType,
  entityLabel,
  exportFilename,
  groupTimeline,
  jumpTarget,
  normalizeRows,
  rowSummaryText,
  summarizeChanges,
} from '../lib/auditTimeline.js';

const router = useRouter();

const loading = ref(false);
const error = ref('');
const exporting = ref('');
const rows = ref([]);
const total = ref(0);
const page = ref(1);
const limit = ref(50);
const viewMode = ref('cards');
const groupBy = ref('day');

const emptySummary = () => ({ total: 0, sensitive_total: 0, by_entity: [], by_action: [], by_date: [] });
const summary = ref(emptySummary());

const filters = reactive({
  entity: '',
  action: '',
  operator: '',
  dateRange: [],
  keyword: '',
  sensitiveOnly: false,
});

const hasActiveFilter = computed(() => !!(
  filters.entity || filters.action || String(filters.operator || '').trim() || String(filters.keyword || '').trim()
  || (Array.isArray(filters.dateRange) && filters.dateRange.length) || filters.sensitiveOnly
));

const entityOptions = computed(() => {
  const set = new Set(Object.keys(ENTITY_LABELS));
  for (const x of summary.value.by_entity || []) if (x && x.entity) set.add(x.entity);
  for (const r of rows.value) if (r && r.entity) set.add(r.entity);
  return [...set];
});

const actionOptions = computed(() => {
  const set = new Set(Object.keys(ACTION_LABELS));
  for (const x of summary.value.by_action || []) if (x && x.action) set.add(x.action);
  for (const r of rows.value) if (r && r.action) set.add(r.action);
  return [...set];
});

const displayGroups = computed(() => groupTimeline(rows.value, groupBy.value).map((g) => ({
  ...g,
  items: g.items.map((r) => ({ ...r, _diff: summarizeChanges(r.changes), _jump: jumpTarget(r) })),
})));

const tableRows = computed(() => rows.value.map((r) => ({
  ...r,
  _summary: rowSummaryText(r, 4),
  _jump: jumpTarget(r),
})));

function buildParams() {
  const p = new URLSearchParams();
  if (filters.entity) p.set('entity', filters.entity);
  if (filters.action) p.set('action', filters.action);
  if (String(filters.operator || '').trim()) p.set('operator', String(filters.operator).trim());
  if (String(filters.keyword || '').trim()) p.set('keyword', String(filters.keyword).trim());
  if (Array.isArray(filters.dateRange) && filters.dateRange.length === 2) {
    if (filters.dateRange[0]) p.set('from', filters.dateRange[0]);
    if (filters.dateRange[1]) p.set('to', filters.dateRange[1]);
  }
  if (filters.sensitiveOnly) p.set('sensitive', '1');
  return p;
}

let reqSeq = 0;
async function load() {
  const seq = ++reqSeq;
  loading.value = true;
  error.value = '';
  try {
    const pid = getProjectId();
    if (!pid) {
      rows.value = []; total.value = 0; summary.value = emptySummary();
      error.value = '请先在顶部选择项目';
      return;
    }
    const base = buildParams();
    const tl = new URLSearchParams(base.toString());
    tl.set('limit', String(limit.value));
    tl.set('page', String(page.value));
    const [timeline, sum] = await Promise.all([
      api(`/audit-analytics/timeline?${tl.toString()}`),
      api(`/audit-analytics/summary?${base.toString()}`),
    ]);
    if (seq !== reqSeq) return;
    rows.value = normalizeRows((timeline && timeline.items) || []);
    total.value = Number((timeline && timeline.total) || 0);
    if (sum) summary.value = { ...emptySummary(), ...sum };
  } catch (e) {
    if (seq !== reqSeq) return;
    rows.value = []; total.value = 0; summary.value = emptySummary();
    error.value = e && e.message ? e.message : String(e);
  } finally {
    if (seq === reqSeq) loading.value = false;
  }
}

function onPageChange(p) {
  page.value = p;
  load();
}

function onSizeChange(s) {
  if (limit.value !== s) limit.value = s;
  page.value = 1;
  load();
}

function resetFilters() {
  filters.entity = '';
  filters.action = '';
  filters.operator = '';
  filters.dateRange = [];
  filters.keyword = '';
  filters.sensitiveOnly = false;
}

watch(
  () => [filters.entity, filters.action, filters.operator, filters.dateRange, filters.keyword, filters.sensitiveOnly],
  () => {
    const alreadyFirst = page.value === 1;
    page.value = 1;
    if (alreadyFirst) load();
  },
  { deep: true },
);

const fmtTime = (t) => (t ? String(t).replace('T', ' ').slice(0, 19) : '—');
const rowClass = ({ row }) => (row && row.sensitive ? 'at-row-sensitive' : '');

function goDetail(row) {
  const t = jumpTarget(row);
  if (!t) return;
  router.push({ path: t.path, query: t.query });
}

async function downloadExport(format) {
  exporting.value = format;
  try {
    const pid = getProjectId();
    if (!pid) { ElMessage.warning('请先选择项目'); return; }
    const p = buildParams();
    p.set('format', format);
    const headers = authHeaders({});
    headers['x-project-id'] = pid;
    const r = await fetch(`/api/audit-analytics/export?${p.toString()}`, { method: 'GET', headers });
    if (!r.ok) {
      let msg = `导出失败（HTTP ${r.status}）`;
      try {
        const j = await r.json();
        if (j && j.errors && j.errors[0] && j.errors[0].message) msg = j.errors[0].message;
      } catch { /* noop */ }
      throw new Error(msg);
    }
    const blob = await r.blob();
    const cd = r.headers.get('content-disposition') || '';
    const m = /filename="?([^";]+)"?/i.exec(cd);
    const name = (m && m[1]) || exportFilename(format);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => { try { URL.revokeObjectURL(url); } catch { /* noop */ } }, 1000);
    ElMessage.success(`已导出 ${String(format).toUpperCase()}（敏感字段已遮蔽）`);
  } catch (e) {
    ElMessage.error(e && e.message ? e.message : String(e));
  } finally {
    exporting.value = '';
  }
}

onMounted(load);
</script>

<style scoped>
.at-root { display: flex; flex-direction: column; gap: 12px; }
.at-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.at-title { margin: 0 0 4px; font-size: 18px; font-weight: 600; color: var(--text-primary); }
.at-sub { margin: 0; font-size: 12px; color: var(--text-secondary); line-height: 1.6; }
.at-head-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.at-bar :deep(.el-card__body) { padding: 10px 12px; }
.at-filters { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.at-stats { display: flex; gap: 12px; flex-wrap: wrap; }
.at-stat {
  flex: 1 1 140px; min-width: 130px; padding: 10px 14px; border: 1px solid var(--border-color, #e4e7ed);
  border-radius: 8px; background: var(--bg-card, #fff); display: flex; flex-direction: column; gap: 4px;
}
.at-stat span { font-size: 12px; color: var(--text-secondary); }
.at-stat strong { font-size: 20px; line-height: 1.2; color: var(--text-primary); }
.at-stat.is-danger strong { color: var(--danger, #f56c6c); }
.at-cards { display: flex; flex-direction: column; gap: 14px; }
.at-empty { padding: 32px 0; text-align: center; color: var(--text-secondary); font-size: 13px; }
.at-group { display: flex; flex-direction: column; gap: 8px; }
.at-group-head { display: flex; align-items: center; gap: 8px; }
.at-group-label { font-weight: 600; font-size: 13px; color: var(--text-primary); }
.at-card-list { display: flex; flex-direction: column; gap: 8px; }
.at-card {
  border: 1px solid var(--border-color, #e4e7ed); border-left: 3px solid #c0c4cc; border-radius: 8px;
  background: var(--bg-card, #fff); padding: 10px 12px; display: flex; flex-direction: column; gap: 6px;
}
.at-card.is-sensitive { border-left-color: var(--danger, #f56c6c); background: #fff6f6; }
.at-card-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.at-time { font-size: 12px; color: var(--text-secondary); font-variant-numeric: tabular-nums; }
.at-spacer { flex: 1 1 auto; }
.at-card-body { display: flex; flex-direction: column; gap: 3px; }
.at-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 12px; }
.at-k { color: var(--text-secondary); }
.at-ml { margin-left: 10px; }
.at-ml-sm { margin-left: 4px; }
.at-code { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 12px; color: var(--text-primary); word-break: break-all; }
.at-diff-line { font-size: 12px; line-height: 19px; word-break: break-word; }
.at-old { color: var(--danger, #f56c6c); text-decoration: line-through; }
.at-arrow { color: var(--text-secondary); }
.at-new { color: var(--success, #67c23a); font-weight: 600; }
.at-muted { color: var(--text-secondary); font-size: 12px; }
.at-summary { font-size: 12px; color: var(--text-secondary); }
.at-sensitive-tag { margin-left: 4px; }
.at-table :deep(.at-row-sensitive td) { background: #fff1f0 !important; }
.at-pager { display: flex; justify-content: flex-end; }
</style>
