<template>
  <div>
    <el-card shadow="never" class="bar">
      <div class="row">
        <el-select v-model="entity" placeholder="实体类型" clearable style="width: 150px">
          <el-option v-for="e in entities" :key="e" :label="e" :value="e" />
        </el-select>
        <el-select v-model="action" placeholder="动作" clearable style="width: 150px">
          <el-option v-for="a in actionOptions" :key="a" :label="a" :value="a" />
        </el-select>
        <el-date-picker
          v-model="dateRange"
          type="daterange"
          value-format="YYYY-MM-DD"
          range-separator="至"
          start-placeholder="开始日期"
          end-placeholder="结束日期"
          style="width: 260px"
          clearable
        />
        <el-input v-model="keyword" placeholder="关键词：实体 / ID / 动作 / 变更内容" clearable style="width: 240px" />
        <el-select v-model="limit" style="width: 120px" @change="load">
          <el-option :value="100" label="最近 100 条" />
          <el-option :value="300" label="最近 300 条" />
          <el-option :value="1000" label="最近 1000 条" />
        </el-select>
        <el-button @click="load">刷新</el-button>
        <el-button v-if="hasActiveFilter" @click="resetFilters">清空筛选</el-button>
        <span class="total">共 {{ filtered.length }} 条 / 已载入 {{ rows.length }} 条</span>
      </div>
    </el-card>

    <!-- 六态占位（AB-PLAN-118 / CX）：加载失败 / 离线 / 无权限 → 可重试；文案统一走 stateModels.STATE_TEXT -->
    <StatePlaceholder
      v-if="loadError"
      :state="errorState"
      size="full"
      :title="errorTitle"
      :error="errorText(loadError)"
      :retry="true"
      @retry="load"
    />

    <template v-else>
    <el-card v-if="selected" shadow="never" class="mb detail-card">
      <template #header>
        <div class="row">
          <b>变更详情</b>
          <el-tag size="small" type="info">{{ selected.entity }}</el-tag>
          <el-tag size="small" type="primary">{{ selected.action }}</el-tag>
          <span class="sub">{{ selected.entity_id }} · {{ fmtTime(selected.created_at) }} · {{ selected.operator || '—' }}</span>
          <el-button size="small" link style="margin-left: auto" @click="clearSelected">关闭</el-button>
        </div>
      </template>
      <div v-if="selectedDiff.length" class="diff-list">
        <div v-for="(d, i) in selectedDiff" :key="i" class="diff-line">
          <b>{{ d.field }}</b>：
          <template v-if="d.paired">
            <span class="old">{{ d.old }}</span><span class="arrow"> → </span><span class="new">{{ d.new }}</span>
          </template>
          <template v-else><span class="val">{{ d.value }}</span></template>
        </div>
      </div>
      <div v-else class="hint">该条变更没有可展开的字段</div>
      <el-collapse style="margin-top: 8px">
        <el-collapse-item name="raw" title="原始 changes JSON">
          <pre class="raw">{{ JSON.stringify(selected.changes, null, 2) }}</pre>
        </el-collapse-item>
      </el-collapse>
    </el-card>

    <el-table v-loading="loading" :data="pagedRows" size="small" height="calc(100vh - 330px)" highlight-current-row
      class="log-table" :row-class-name="rowClass" @row-click="selectRow">
      <el-table-column label="时间" width="180">
        <template #default="{ row }">{{ fmtTime(row.created_at) }}</template>
      </el-table-column>
      <el-table-column prop="entity" label="实体" width="110" />
      <el-table-column prop="action" label="动作" width="120" />
      <el-table-column prop="entity_id" label="对象 ID" width="230" show-overflow-tooltip />
      <el-table-column label="变更摘要（字段 ｜ 旧值 → 新值）" min-width="360" show-overflow-tooltip>
        <template #default="{ row }"><span class="summary">{{ rowSummaryText(row) }}</span></template>
      </el-table-column>
      <el-table-column prop="operator" label="来源" width="90" />
    </el-table>

    <div class="pager">
      <el-pagination
        v-model:current-page="page"
        v-model:page-size="pageSize"
        :page-sizes="[20, 50, 100]"
        :total="filtered.length"
        layout="total, sizes, prev, pager, next"
        background
        small
      />
    </div>
    </template>
  </div>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { api } from '../api.js';
import StatePlaceholder from '../components/StatePlaceholder.vue';
import { getProjectId } from '../lib/project.js';
import { STATE, STATE_TEXT, stateFromError, errorText } from '../lib/stateModels.js';

// <pure-helpers>
function changeValueText(v) {
  if (v === null || v === undefined) return '（空）';
  if (typeof v === 'string') return v.length > 120 ? v.slice(0, 120) + '…' : v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  let s;
  try { s = JSON.stringify(v); } catch { s = String(v); }
  return s && s.length > 120 ? s.slice(0, 120) + '…' : String(s);
}

function isPairObj(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const hasOld = Object.prototype.hasOwnProperty.call(v, 'old') || Object.prototype.hasOwnProperty.call(v, 'before')
    || Object.prototype.hasOwnProperty.call(v, 'from') || Object.prototype.hasOwnProperty.call(v, 'prev');
  const hasNew = Object.prototype.hasOwnProperty.call(v, 'new') || Object.prototype.hasOwnProperty.call(v, 'after')
    || Object.prototype.hasOwnProperty.call(v, 'to') || Object.prototype.hasOwnProperty.call(v, 'next');
  return hasOld && hasNew;
}

function pairValues(v) {
  const oldV = Object.prototype.hasOwnProperty.call(v, 'old') ? v.old
    : Object.prototype.hasOwnProperty.call(v, 'before') ? v.before
      : Object.prototype.hasOwnProperty.call(v, 'from') ? v.from : v.prev;
  const newV = Object.prototype.hasOwnProperty.call(v, 'new') ? v.new
    : Object.prototype.hasOwnProperty.call(v, 'after') ? v.after
      : Object.prototype.hasOwnProperty.call(v, 'to') ? v.to : v.next;
  return { old: oldV, new: newV };
}

function flattenNestedObj(obj, prefix, depth) {
  const out = [];
  for (const [k, v] of Object.entries(obj)) {
    const field = `${prefix}.${k}`;
    if (isPairObj(v)) {
      const p = pairValues(v);
      out.push({ field, paired: true, old: changeValueText(p.old), new: changeValueText(p.new) });
      continue;
    }
    if (v && typeof v === 'object' && !Array.isArray(v) && depth < 1) {
      out.push(...flattenNestedObj(v, field, depth + 1));
      continue;
    }
    out.push({ field, paired: false, value: changeValueText(v) });
  }
  return out;
}

// 把 change_log.changes 展开成字段级摘要：支持 {old,new}/{before,after}/{from,to}、diff 数组与嵌套对象
function summarizeChanges(changes) {
  if (changes === null || changes === undefined) return [];
  if (typeof changes !== 'object') return [{ field: 'changes', paired: false, value: changeValueText(changes) }];
  if (Array.isArray(changes)) {
    return changes.map((x, idx) => {
      if (isPairObj(x)) {
        const p = pairValues(x);
        return { field: String(x.label || x.field || `[${idx}]`), paired: true, old: changeValueText(p.old), new: changeValueText(p.new) };
      }
      return { field: `[${idx}]`, paired: false, value: changeValueText(x) };
    });
  }
  if (isPairObj(changes)) {
    const p = pairValues(changes);
    return [{ field: String(changes.label || changes.field || 'changes'), paired: true, old: changeValueText(p.old), new: changeValueText(p.new) }];
  }
  const out = [];
  const skip = new Set();
  for (const key of ['changes', 'diff', 'fields']) {
    const arr = changes[key];
    if (Array.isArray(arr) && arr.some((x) => isPairObj(x))) {
      skip.add(key);
      for (const x of arr) {
        const p = pairValues(x);
        const label = x.label ? (x.field ? `${x.label}（${x.field}）` : x.label) : (x.field || key);
        out.push({ field: String(label), paired: true, old: changeValueText(p.old), new: changeValueText(p.new) });
      }
    }
  }
  for (const [k, v] of Object.entries(changes)) {
    if (skip.has(k)) continue;
    if (isPairObj(v)) {
      const p = pairValues(v);
      out.push({ field: k, paired: true, old: changeValueText(p.old), new: changeValueText(p.new) });
      continue;
    }
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      out.push(...flattenNestedObj(v, k, 0));
      continue;
    }
    out.push({ field: k, paired: false, value: changeValueText(v) });
  }
  return out;
}

function rowSummaryText(row) {
  const items = summarizeChanges(row && row.changes);
  if (!items.length) return '（无变更字段）';
  const parts = items.slice(0, 3).map((it) => (it.paired ? `${it.field}: ${it.old} → ${it.new}` : `${it.field}: ${it.value}`));
  if (items.length > 3) parts.push(`… 共 ${items.length} 项`);
  return parts.join('；');
}

function filterChangeRows(rows, filters = {}) {
  const ev = String(filters.entity || '').trim();
  const act = String(filters.action || '').trim();
  const kw = String(filters.keyword || '').trim().toLowerCase();
  const dr = Array.isArray(filters.dateRange) ? filters.dateRange : null;
  // created_at 是 ISO 字符串，界面按原值展示（UTC 墙钟），日期范围按 YYYY-MM-DD 字符串比较，避免本地时区偏移
  const startDay = dr && dr[0] ? String(dr[0]).slice(0, 10) : null;
  const endDay = dr && dr[1] ? String(dr[1]).slice(0, 10) : null;
  return (Array.isArray(rows) ? rows : []).filter((r) => {
    if (!r) return false;
    if (ev && r.entity !== ev) return false;
    if (act && r.action !== act) return false;
    if (startDay !== null || endDay !== null) {
      const day = String(r.created_at || '').slice(0, 10);
      if (!day) return false;
      if (startDay !== null && day < startDay) return false;
      if (endDay !== null && day > endDay) return false;
    }
    if (kw) {
      const hay = [r.entity, r.entity_id, r.action, r.operator, JSON.stringify(r.changes || {})].join(' ').toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });
}
// </pure-helpers>

const rows = ref([]);
const loading = ref(false);
const loadError = ref(null);
const entity = ref('');
const action = ref('');
const keyword = ref('');
const dateRange = ref([]);
const limit = ref(300);
const page = ref(1);
const pageSize = ref(50);
const selected = ref(null);
// 实体取值由后端给出（与 change_log 实际写入值一致，AB-014）
const entities = ref([]);

const actionOptions = computed(() => [...new Set(rows.value.map((r) => r.action).filter(Boolean))].sort());
const filtered = computed(() => filterChangeRows(rows.value, {
  entity: entity.value,
  action: action.value,
  keyword: keyword.value,
  dateRange: dateRange.value,
}));
const pagedRows = computed(() => {
  const start = (page.value - 1) * pageSize.value;
  return filtered.value.slice(start, start + pageSize.value);
});
const selectedDiff = computed(() => summarizeChanges(selected.value ? selected.value.changes : null));
const hasActiveFilter = computed(() => !!(entity.value || action.value || keyword.value || (Array.isArray(dateRange.value) && dateRange.value.length)));
// 六态（AB-PLAN-118 / CX）：403→forbidden / 断网→offline / 5xx→error，统一走 CF stateModels
const errorState = computed(() => (loadError.value ? stateFromError(loadError.value) : STATE.ERROR));
const errorTitle = computed(() => STATE_TEXT[errorState.value] || STATE_TEXT[STATE.ERROR]);

const fmtTime = (t) => (t ? String(t).replace('T', ' ').slice(0, 19) : '—');
const rowClass = ({ row }) => (selected.value && row && row.id === selected.value.id ? 'row-selected' : '');
function selectRow(row) { selected.value = row; }
function clearSelected() { selected.value = null; }
function resetFilters() {
  entity.value = '';
  action.value = '';
  keyword.value = '';
  dateRange.value = [];
}

watch([entity, action, keyword, dateRange, limit, pageSize], () => { page.value = 1; });
watch(filtered, (list) => {
  const maxPage = Math.max(1, Math.ceil(list.length / pageSize.value));
  if (page.value > maxPage) page.value = maxPage;
});

async function load() {
  loading.value = true;
  loadError.value = null;
  try {
    const pid = getProjectId();
    if (!pid) { rows.value = []; entities.value = []; selected.value = null; return; }
    const [list, ents] = await Promise.all([
      api(`/projects/${pid}/change-log?limit=${limit.value}`),
      api(`/projects/${pid}/change-log/entities`),
    ]);
    rows.value = list || [];
    entities.value = (ents || []).map((x) => x.entity);
    if (selected.value) selected.value = rows.value.find((r) => r.id === selected.value.id) || null;
  } catch (e) { loadError.value = e; ElMessage.error(e.message); } finally { loading.value = false; }
}
onMounted(load);
</script>

<style scoped>
.bar { margin-bottom: 12px; }
.row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.bar :deep(.el-card__body) { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.total { margin-left: auto; color: var(--text-secondary); font-size: 12px; }
.sub { color: var(--text-secondary); font-size: 12px; }
.hint { color: var(--text-secondary); font-size: 12px; }
.mb { margin-bottom: 12px; }
.detail-card { border-left: 3px solid var(--el-color-primary); }
.diff-list { display: flex; flex-direction: column; gap: 4px; }
.diff-line { font-size: 12px; line-height: 19px; }
.old { color: var(--danger); text-decoration: line-through; }
.arrow { color: var(--text-secondary); }
.new { color: var(--success); font-weight: 600; }
.val { color: var(--text-primary); }
.raw { font-size: 11px; max-height: 220px; overflow: auto; margin: 0; white-space: pre-wrap; word-break: break-all; }
.summary { font-size: 12px; color: var(--text-secondary); }
.log-table :deep(tr) { cursor: pointer; }
.log-table :deep(.row-selected td) { background: #ecf5ff !important; }
.pager { display: flex; justify-content: flex-end; margin-top: 10px; }
</style>
