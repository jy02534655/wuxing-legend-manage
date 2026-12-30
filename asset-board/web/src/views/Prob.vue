<template>
  <el-row :gutter="12">
    <el-col :span="7">
      <el-card shadow="never">
        <template #header>
          <div class="hd">
            <b>概率表（爆率 / 卡池）</b>
            <span class="sub">{{ filteredTables.length }} / {{ tables.length }} 张</span>
          </div>
        </template>
        <el-input v-model="tableQuery" placeholder="搜索 table_key / 名称 / 类型" clearable style="margin-bottom: 8px" />
        <el-table :data="filteredTables" size="small" highlight-current-row @row-click="pick" height="560">
          <el-table-column prop="table_key" label="table_key" min-width="150" show-overflow-tooltip />
          <el-table-column prop="kind" label="类型" width="90" />
          <el-table-column prop="entry_count" label="条目" width="60" />
        </el-table>
      </el-card>
    </el-col>
    <el-col :span="17">
      <el-tabs v-model="activeView" class="prob-tabs">
        <el-tab-pane label="概率表" name="table">
          <el-card shadow="never">
            <template #header>
              <div class="hd">
                <span v-if="detail">{{ detail.table_key }} · {{ detail.kind }} · roll_count={{ detail.roll_count }}<span v-if="detail.chance !== null && detail.chance !== undefined"> · chance={{ detail.chance }}</span></span>
                <span v-else>选择左侧概率表</span>
                <div class="row" style="margin-left: auto">
                  <el-button v-if="detail" size="small" @click="exportCsv">导出当前表 CSV</el-button>
                  <el-button v-if="detail" type="primary" size="small" @click="openAdd">新增条目</el-button>
                </div>
              </div>
            </template>
            <div v-if="detail">
              <div class="row summary-row">
                <el-tag size="small" type="info">条目 {{ detail.entries.length }}</el-tag>
                <el-tag size="small" type="info">权重合计 {{ weightTotal }}</el-tag>
                <el-tag size="small" type="success">概率合计 {{ formatPercent(percentTotal) }}</el-tag>
                <span class="hint">概率按整池权重归一（后端 /api/prob-tables 的 probability/prob 字段；不按 cond 分组）</span>
              </div>
              <el-table :data="detail.entries" size="small" max-height="460">
                <el-table-column label="目标" min-width="230">
                  <template #default="{ row }">
                    <el-link v-if="row.target_category === 'item'" type="primary" @click="goTarget(row)">{{ row.target_key }}</el-link>
                    <span v-else>{{ row.target_category }} : {{ row.target_key }}</span>
                    <el-button link type="warning" size="small" @click="jumpReverse(row)">反查</el-button>
                  </template>
                </el-table-column>
                <el-table-column prop="weight" label="权重" width="64" />
                <el-table-column label="权重条 / 占比" width="190">
                  <template #default="{ row }">
                    <div class="weight-cell">
                      <div class="weight-bar"><span class="weight-fill" :style="{ width: Math.min(100, entryPercent(row, weightTotal)) + '%' }" /></div>
                      <b class="pct">{{ formatPercent(entryPercent(row, weightTotal)) }}</b>
                    </div>
                  </template>
                </el-table-column>
                <el-table-column label="数量" width="72">
                  <template #default="{ row }">{{ row.min_qty }}–{{ row.max_qty }}</template>
                </el-table-column>
                <el-table-column label="条件区间" min-width="150">
                  <template #default="{ row }">{{ formatCond(row.cond) }}</template>
                </el-table-column>
                <el-table-column label="概率" width="86">
                  <template #default="{ row }">{{ formatPercent(entryPercent(row, weightTotal)) }}</template>
                </el-table-column>
                <el-table-column label="期望数量" width="84">
                  <template #default="{ row }">{{ row.expected }}</template>
                </el-table-column>
                <el-table-column label="操作" width="110">
                  <template #default="{ row }">
                    <el-button link type="primary" size="small" @click="openEdit(row)">修改</el-button>
                    <el-button link type="danger" size="small" @click="remove(row)">删除</el-button>
                  </template>
                </el-table-column>
              </el-table>
              <div class="hint">改完到「系统 → 发布回写」确认 diff：掉落表写回 drops.json（可回滚），卡池随 card_pools.json。</div>
            </div>
            <el-empty v-else description="选择左侧一张表查看条目与概率" />
          </el-card>

          <el-card shadow="never" style="margin-top: 12px">
            <template #header>反查：某个物品 / 卡牌出现在哪些表里</template>
            <div class="row">
              <el-select v-model="revCategory" style="width: 100px">
                <el-option label="物品" value="item" />
                <el-option label="卡牌" value="card" />
              </el-select>
              <el-input v-model="revKey" placeholder="物品 / 卡牌 key，如 iron_sword" style="width: 240px" clearable @keyup.enter="reverse" />
              <el-button @click="reverse">反查</el-button>
              <span class="hint" v-if="revDone">命中 {{ revRows.length }} 张表</span>
            </div>
            <el-table v-if="revRows.length" :data="revRows" size="small" style="margin-top: 8px">
              <el-table-column label="概率表" prop="table_key" min-width="150" />
              <el-table-column prop="kind" label="类型" width="100" />
              <el-table-column prop="name" label="名称" min-width="120" show-overflow-tooltip />
              <el-table-column prop="weight" label="权重" width="70" />
              <el-table-column label="数量" width="80">
                <template #default="{ row }">{{ row.min_qty }}–{{ row.max_qty }}</template>
              </el-table-column>
              <el-table-column label="" width="80">
                <template #default="{ row }">
                  <el-button link type="primary" size="small" @click="pickKey(row.table_key)">查看</el-button>
                </template>
              </el-table-column>
            </el-table>
          </el-card>
        </el-tab-pane>

        <!-- AB-PLAN-49（会话 AE）：统一爆率反查（逐怪掉落 + 公共表双路径，不混算） -->
        <el-tab-pane label="反查" name="reverse">
          <el-card shadow="never">
            <template #header>
              <div class="hd">
                <b>反查：怪物 / 物品 跨两条掉落路径</b>
                <span class="hint">逐怪掉落（original/monsters.json）与公共表（drops/drops.json）分组展示，掉率不混算</span>
              </div>
            </template>
            <DropReversePanel
              ref="reverseRef"
              :initial-query="revPrefill"
              :initial-mode="revMode"
              @open-table="onOpenTable"
              @open-detail="onOpenDetail"
            />
          </el-card>
        </el-tab-pane>
      </el-tabs>
    </el-col>

    <el-dialog v-model="dlgOpen" :title="dlg.id ? '修改条目' : '新增条目'" width="520px">
      <el-form label-width="80px" size="small">
        <el-form-item v-if="!dlg.id" label="分类">
          <el-select v-model="dlg.target_category" style="width: 100%">
            <el-option label="物品 item" value="item" />
            <el-option label="卡牌 card" value="card" />
          </el-select>
        </el-form-item>
        <el-form-item label="目标">
          <el-select v-if="!dlg.id" v-model="dlg.target_key" filterable allow-create placeholder="选择或输入 key" style="width: 100%">
            <el-option v-for="o in targetOptions" :key="o.key" :label="`${o.name}（${o.key}）`" :value="o.key" />
          </el-select>
          <span v-else>{{ dlg.target_key }}</span>
        </el-form-item>
        <el-form-item label="权重"><el-input-number v-model="dlg.weight" :controls="false" :min="1" style="width: 100%" /></el-form-item>
        <el-form-item label="数量">
          <div class="row"><el-input-number v-model="dlg.min_qty" :controls="false" :min="1" :step="1" /><span>–</span><el-input-number v-model="dlg.max_qty" :controls="false" :min="1" :step="1" /></div>
        </el-form-item>
        <el-form-item v-if="!dlg.id" label="条件">
          <el-input v-model="dlg.cond" type="textarea" :rows="2" placeholder='可选 JSON，如 {"min_level":20,"max_level":70}' />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dlgOpen = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="save">确定</el-button>
      </template>
    </el-dialog>
  </el-row>
</template>

<script setup>
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api } from '../api.js';
import DropReversePanel from '../components/DropReversePanel.vue';

// <pure-helpers>
function totalWeightOf(entries) {
  return (Array.isArray(entries) ? entries : []).reduce((s, e) => s + Number((e && e.weight) || 0), 0);
}

// 概率优先用后端整池归一的 probability / prob 字段；缺失时回退 weight / total
function entryProbRatio(entry, totalWeight) {
  if (!entry) return 0;
  const rawP = entry.probability !== undefined && entry.probability !== null ? entry.probability : entry.prob;
  const p = Number(rawP);
  if (rawP !== undefined && rawP !== null && rawP !== '' && Number.isFinite(p) && p >= 0) return p;
  const tw = Number(totalWeight) || 0;
  const w = Number(entry.weight) || 0;
  return tw > 0 ? w / tw : 0;
}

function entryPercent(entry, totalWeight) {
  const pct = entryProbRatio(entry, totalWeight) * 100;
  return Math.round(pct * 100) / 100;
}

function entryPercents(entries) {
  const tw = totalWeightOf(entries);
  return (Array.isArray(entries) ? entries : []).map((e) => entryPercent(e, tw));
}

function formatPercent(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  return String(Math.round(n * 100) / 100) + '%';
}

function formatCond(cond) {
  let obj = cond;
  if (typeof cond === 'string') {
    try { obj = JSON.parse(cond); } catch { return cond || '—'; }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return '—';
  const parts = [];
  if (obj.min_level !== undefined || obj.max_level !== undefined) {
    parts.push(`Lv ${obj.min_level ?? '?'}–${obj.max_level ?? '?'}`);
  }
  if (Array.isArray(obj.class_filter) && obj.class_filter.length) parts.push(`职业: ${obj.class_filter.join('/')}`);
  const consumed = new Set(['min_level', 'max_level', 'class_filter']);
  for (const [k, v] of Object.entries(obj)) {
    if (consumed.has(k) || v === undefined || v === null || v === '') continue;
    parts.push(`${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`);
  }
  return parts.length ? parts.join(' · ') : '—';
}

function filterTables(tables, q) {
  const kw = String(q || '').trim().toLowerCase();
  const list = Array.isArray(tables) ? tables : [];
  if (!kw) return list.slice();
  return list.filter((t) => t && [t.table_key, t.name, t.kind].some((x) => String(x ?? '').toLowerCase().includes(kw)));
}

function csvCell(v) {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function entriesToCsv(detail) {
  const cols = ['table_key', 'kind', 'target_category', 'target_key', 'weight', 'percent', 'probability', 'min_qty', 'max_qty', 'cond', 'expected'];
  const entries = detail && Array.isArray(detail.entries) ? detail.entries : [];
  const tw = totalWeightOf(entries);
  const lines = [cols.join(',')];
  for (const e of entries) {
    lines.push([
      detail && detail.table_key, detail && detail.kind,
      e.target_category, e.target_key, e.weight,
      formatPercent(entryPercent(e, tw)),
      entryProbRatio(e, tw),
      e.min_qty, e.max_qty,
      formatCond(e.cond),
      e.expected,
    ].map(csvCell).join(','));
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

const route = useRoute();
const router = useRouter();
const tables = ref([]);
const detail = ref(null);
const saving = ref(false);
const dlgOpen = ref(false);
const dlg = reactive({ id: '', target_category: 'item', target_key: '', weight: 10, min_qty: 1, max_qty: 1, cond: '' });
const itemOpts = ref([]);
const cardOpts = ref([]);
const revCategory = ref('item');
const revKey = ref('');
const revRows = ref([]);
const revDone = ref(false);
const tableQuery = ref('');

// AB-PLAN-49（会话 AE）：反查页签状态与跳转
const activeView = ref('table');
const revPrefill = ref('');
const revMode = ref('item');
const reverseRef = ref(null);

const targetOptions = computed(() => (dlg.target_category === 'card' ? cardOpts.value : itemOpts.value));
const filteredTables = computed(() => filterTables(tables.value, tableQuery.value));
const weightTotal = computed(() => totalWeightOf(detail.value ? detail.value.entries : []));
const percentTotal = computed(() => {
  const entries = detail.value ? detail.value.entries : [];
  return entries.reduce((sum, e) => sum + entryPercent(e, weightTotal.value), 0);
});

async function pick(row) {
  try { detail.value = await api('/prob-tables/' + row.id); } catch (e) { ElMessage.error(e.message); }
}
async function pickKey(key) {
  const t = tables.value.find((x) => x.table_key === key);
  if (t) pick(t);
}

function goTarget(row) {
  router.push({ path: '/items', query: { q: row.target_key } });
}

// 从概率表行一键跳反查（切到「反查」页签并按目标 key 反查）
function jumpReverse(row) {
  activeView.value = 'reverse';
  nextTick(() => {
    const p = reverseRef.value;
    if (p && typeof p.setQuery === 'function') p.setQuery(row.target_key, 'item');
    else { revPrefill.value = row.target_key; revMode.value = 'item'; }
  });
}

// 反查结果 → 概率表（复用既有 ?table= 深链）
function onOpenTable(tableKey) {
  activeView.value = 'table';
  pickKey(tableKey);
  router.replace({ path: '/system/prob', query: { ...route.query, table: tableKey } }).catch(() => {});
}

// 反查结果 → 怪物 / 道具详情（复用既有 ?detail= 深链）
function onOpenDetail(payload) {
  if (!payload || !payload.uid) return;
  if (payload.kind === 'monster') router.push({ path: '/monsters', query: { detail: payload.uid } });
  else router.push({ path: '/items', query: { detail: payload.uid } });
}

function exportCsv() {
  if (!detail.value) return;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  downloadCsvText(`prob-${detail.value.table_key}-${stamp}.csv`, entriesToCsv(detail.value));
  ElMessage.success(`已导出 ${detail.value.entries.length} 条概率条目为 CSV`);
}

function openAdd() {
  Object.assign(dlg, { id: '', target_category: detail.value.kind === 'card_pool' ? 'card' : 'item', target_key: '', weight: 10, min_qty: 1, max_qty: 1, cond: '' });
  dlgOpen.value = true;
}
function openEdit(row) {
  Object.assign(dlg, { id: row.id, target_category: row.target_category, target_key: row.target_key, weight: row.weight, min_qty: row.min_qty, max_qty: row.max_qty, cond: '' });
  dlgOpen.value = true;
}

async function save() {
  saving.value = true;
  try {
    if (dlg.id) {
      await api(`/prob-entries/${dlg.id}`, { method: 'PUT', body: { weight: dlg.weight, min_qty: dlg.min_qty, max_qty: dlg.max_qty } });
    } else {
      let cond;
      if (dlg.cond && dlg.cond.trim()) {
        try { cond = JSON.parse(dlg.cond); } catch { ElMessage.error('条件不是合法 JSON'); saving.value = false; return; }
      }
      await api(`/prob-tables/${detail.value.id}/entries`, { method: 'POST', body: { target_category: dlg.target_category, target_key: dlg.target_key, weight: dlg.weight, min_qty: dlg.min_qty, max_qty: dlg.max_qty, cond } });
    }
    dlgOpen.value = false;
    ElMessage.success('已保存到库（草稿）');
    await pick(detail.value);
    tables.value = await api('/prob-tables');
  } catch (e) { ElMessage.error(e.message); } finally { saving.value = false; }
}

async function remove(row) {
  try {
    await ElMessageBox.confirm(`从 ${detail.value.table_key} 删除「${row.target_key}」？`, '删除条目', { type: 'warning' });
  } catch { return; }
  try {
    await api(`/prob-entries/${row.id}`, { method: 'DELETE' });
    ElMessage.success('已删除');
    await pick(detail.value);
    tables.value = await api('/prob-tables');
  } catch (e) { ElMessage.error(e.message); }
}

async function reverse() {
  if (!revKey.value.trim()) return;
  try {
    revRows.value = await api(`/prob-tables/by-target?category=${encodeURIComponent(revCategory.value)}&key=${encodeURIComponent(revKey.value.trim())}`);
    revDone.value = true;
  } catch (e) { ElMessage.error(e.message); }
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
  try {
    const [items, cards] = await Promise.all([
      api('/assets?category=item&limit=500&columns=item_type'),
      api('/assets?category=card&limit=500&columns=quality'),
    ]);
    itemOpts.value = items.items.map((x) => ({ key: x.biz_key, name: x.name }));
    cardOpts.value = cards.items.map((x) => ({ key: x.biz_key, name: x.name }));
  } catch { /* 选项加载失败不阻断 */ }
});
watch(() => route.query.table, pickByQuery);
</script>

<style scoped>
.hd { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.hint { color: var(--text-secondary); font-size: 12px; margin-top: 6px; }
.sub { color: var(--text-secondary); font-size: 12px; }
.summary-row { margin-bottom: 8px; }
.weight-cell { display: flex; align-items: center; gap: 8px; }
.weight-bar { flex: 1; height: 8px; border-radius: 4px; background: var(--el-fill-color); overflow: hidden; min-width: 70px; }
.weight-fill { display: block; height: 100%; border-radius: 4px; background: linear-gradient(90deg, var(--el-color-primary), var(--el-color-success)); }
.pct { font-size: 12px; min-width: 42px; text-align: right; }
.prob-tabs :deep(.el-tabs__header) { margin-bottom: 6px; }
</style>
