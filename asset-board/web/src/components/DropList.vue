<template>
  <el-card shadow="never" class="drop-card">
    <template #header>
      <div class="hd">
        <span>掉落清单 <span class="sub">掉落表：{{ tableKey || '未绑定' }}</span></span>
        <div class="ops">
          <el-select v-model="bindKey" placeholder="绑定掉落表" size="small" style="width: 170px" @change="bind">
            <el-option v-for="t in dropTables" :key="t.table_key" :label="t.table_key" :value="t.table_key" />
          </el-select>
          <el-button type="primary" size="small" :disabled="!table" @click="openAdd">新增掉落</el-button>
          <el-button size="small" :disabled="!table" @click="gotoPublish">去发布页确认 diff</el-button>
        </div>
      </div>
    </template>

    <!-- Q-1 双路径来源标注：公共表 drops/drops.json（仅未映射原版 ID 的 Demo kind） -->
    <el-alert
      class="path-note"
      type="info"
      :closable="false"
      show-icon
      :title="`来源路径：${pathMeta.label} · 掉落表 ${tableKey || '未绑定'}（${pathMeta.group_key}）`"
    >
      <div class="path-line">{{ pathMeta.note }}</div>
      <div class="path-line path-warn">{{ PATH_WARNING }}</div>
      <div class="path-line">掉落条目写入 drops.json（JSON 类，可走发布回写）；怪物自身的 drop_table_id 在 .tres 里，只存草稿（P3 才支持 .tres 写回）。</div>
    </el-alert>

    <el-tabs v-model="tab" class="drop-tabs">
      <!-- ── 掉落条目（保留既有增删改与权重/概率/条件列） ── -->
      <el-tab-pane label="掉落条目" name="entries">
        <div v-loading="loading">
          <el-empty v-if="!tableKey" :image-size="56" description="该怪物没有绑定掉落表，先在上方选择一张" />
          <el-empty v-else-if="notFound" :image-size="56" :description="`掉落表 ${tableKey} 在库里不存在`" />
          <template v-else-if="table">
            <div class="sum">共 {{ table.entries.length }} 条 · roll_count={{ table.roll_count }}<span v-if="table.chance !== null && table.chance !== undefined"> · chance={{ table.chance }}</span></div>
            <el-table :data="table.entries" size="small" max-height="420">
              <el-table-column label="物品" min-width="190">
                <template #default="{ row }">
                  <el-link v-if="row.item_asset_id" type="primary" @click="$router.push(`/items/${row.item_asset_id}`)">{{ row.item_name }}<span class="sub"> · {{ row.target_key }}</span></el-link>
                  <template v-else>
                    <span>{{ row.target_key }}</span>
                    <el-tag size="small" type="danger" effect="plain" style="margin-left: 4px" :title="`${row.target_key} 不在 item 道具台账里（可能是货币或未入库的 Demo 道具）`">未找到</el-tag>
                  </template>
                </template>
              </el-table-column>
              <el-table-column label="权重" prop="weight" width="70" />
              <el-table-column label="数量" width="76">
                <template #default="{ row }">{{ row.min_qty }}–{{ row.max_qty }}</template>
              </el-table-column>
              <el-table-column label="概率" width="80">
                <template #default="{ row }">{{ (row.probability * 100).toFixed(2) }}%</template>
              </el-table-column>
              <el-table-column label="条件" min-width="110">
                <template #default="{ row }"><code v-if="Object.keys(row.cond || {}).length">{{ JSON.stringify(row.cond) }}</code><span v-else class="sub">—</span></template>
              </el-table-column>
              <el-table-column label="操作" width="110">
                <template #default="{ row }">
                  <el-button link type="primary" size="small" @click="openEdit(row)">修改</el-button>
                  <el-button link type="danger" size="small" @click="remove(row)">删除</el-button>
                </template>
              </el-table-column>
            </el-table>
          </template>
        </div>
      </el-tab-pane>

      <!-- ── Q-2 链路与影响：整池归一概率、期望掉落件数、重复/数量异常/缺关联 ── -->
      <el-tab-pane :label="`链路与影响（${summary.total} 条 · 异常 ${summary.issue_count}）`" name="chain">
        <div class="metrics">
          <div class="metric"><span class="m-lbl">条目</span><b>{{ summary.total }}</b></div>
          <div class="metric"><span class="m-lbl">权重合计</span><b>{{ summary.weight_sum }}</b></div>
          <div class="metric"><span class="m-lbl">池内概率合计（每掷）</span><b>{{ fmtNum(summary.prob_sum) }}</b></div>
          <div class="metric"><span class="m-lbl">期望掉落件数（× roll_count={{ summary.roll_count }}）</span><b>{{ fmtNum(summary.expected_drops) }}</b></div>
          <div class="metric"><span class="m-lbl">至少掉 1 件概率</span><b>{{ summary.any_drop_text }}</b></div>
          <div class="metric">
            <span class="m-lbl">异常</span>
            <b :class="{ bad: summary.issue_count > 0 }">{{ summary.issue_count }}</b>
            <span class="sub">重复 {{ summary.duplicates.length }} · 数量 {{ summary.qty_anomalies.length }} · 权重 {{ summary.weight_anomalies.length }} · 缺关联 {{ summary.missing_items.length }}</span>
          </div>
        </div>

        <el-table :data="summary.sorted" size="small" max-height="360">
          <el-table-column label="#" width="46">
            <template #default="{ $index }">{{ $index + 1 }}</template>
          </el-table-column>
          <el-table-column label="物品（按概率降序）" min-width="200">
            <template #default="{ row }">
              <span>{{ row.target_key }}</span>
              <el-tag v-if="!row.link.exists && !row.link.unknown" size="small" type="danger" effect="plain" :title="row.link.reason" style="margin-left: 4px">未找到</el-tag>
              <span v-else-if="row.link.exists" class="sub"> · {{ row.link.name }}</span>
            </template>
          </el-table-column>
          <el-table-column label="权重" prop="weight" width="70" />
          <el-table-column label="概率（每掷）" width="100">
            <template #default="{ row }">{{ row.prob_text }}</template>
          </el-table-column>
          <el-table-column label="期望件数" prop="expected" width="90" />
          <el-table-column label="数量" width="80">
            <template #default="{ row }">{{ row.min_qty }}–{{ row.max_qty }}</template>
          </el-table-column>
          <el-table-column label="标记" min-width="160">
            <template #default="{ row }">
              <el-tag v-for="t in row.issues" :key="t" size="small" :type="issueType(t)" effect="plain" :title="ISSUE_TEXT[t]" style="margin-right: 4px">{{ ISSUE_SHORT[t] || t }}</el-tag>
            </template>
          </el-table-column>
        </el-table>

        <div v-if="summary.issue_count > 0" class="anomalies">
          <div v-if="summary.duplicates.length" class="an-row">
            <b>重复物品（{{ summary.duplicates.length }} 组）</b>
            <el-tag v-for="d in summary.duplicates" :key="d.item_id" size="small" type="warning" effect="plain">{{ d.item_id }} ×{{ d.count }}</el-tag>
          </div>
          <div v-if="summary.qty_anomalies.length" class="an-row">
            <b>数量区间异常（{{ summary.qty_anomalies.length }}）</b>
            <el-tag v-for="a in summary.qty_anomalies" :key="'q' + a.index" size="small" type="danger" effect="plain" :title="a.reason">{{ a.target_key }} · {{ a.min_qty }}–{{ a.max_qty }}</el-tag>
          </div>
          <div v-if="summary.weight_anomalies.length" class="an-row">
            <b>权重异常（{{ summary.weight_anomalies.length }}）</b>
            <el-tag v-for="a in summary.weight_anomalies" :key="'w' + a.index" size="small" type="danger" effect="plain" :title="a.reason">{{ a.target_key }} · weight={{ a.weight }}</el-tag>
          </div>
          <div v-if="summary.missing_items.length" class="an-row">
            <b>缺关联道具（{{ summary.missing_items.length }}）</b>
            <el-tag v-for="m in summary.missing_items" :key="'m' + m.index" size="small" type="danger" effect="plain" :title="m.reason">{{ m.target_key }} · 未找到</el-tag>
          </div>
        </div>
        <div v-else class="hint">本表无重复物品 / 数量与权重异常 / 缺关联道具。</div>
      </el-tab-pane>
    </el-tabs>

    <el-dialog v-model="dlgOpen" :title="dlg.id ? '修改掉落条目' : '新增掉落条目'" width="560px">
      <el-form label-width="80px" size="small">
        <el-form-item label="物品">
          <el-select v-if="!dlg.id" v-model="dlg.target_key" filterable placeholder="选择物品（名称 / 编号）" style="width: 100%">
            <el-option v-for="it in items" :key="it.biz_key" :label="`${it.name}（${it.biz_key} · ${it.cols?.item_type || ''}）`" :value="it.biz_key" />
          </el-select>
          <span v-else>{{ dlg.target_key }}</span>
        </el-form-item>
        <el-form-item label="权重"><el-input-number v-model="dlg.weight" :controls="false" :min="1" style="width: 100%" /></el-form-item>
        <el-form-item label="数量">
          <div class="pair">
            <el-input-number v-model="dlg.min_qty" :controls="false" :min="1" :step="1" />
            <span>–</span>
            <el-input-number v-model="dlg.max_qty" :controls="false" :min="1" :step="1" />
          </div>
        </el-form-item>
        <el-form-item v-if="!dlg.id" label="条件（可选）">
          <el-input v-model="dlg.cond" type="textarea" :rows="2" placeholder='JSON，如 {"class_filter":["Warrior"]}；留空表示无条件' />
        </el-form-item>
      </el-form>

      <!-- Q-3 保存前 vs 保存后（只读预演）：整池重新归一，未保存不改源文件 -->
      <el-card v-if="dlgPreview.dirty" shadow="never" class="preview-card">
        <template #header>
          <div class="pv-head"><b>保存前 vs 保存后（只读预演，未保存不改源文件）</b><el-tag size="small" type="warning">未保存</el-tag></div>
        </template>
        <div class="pv-grid">
          <div class="pv-item"><span class="pv-lbl">权重合计</span><span>{{ dlgPreview.before.weight_sum }} → <b>{{ dlgPreview.after.weight_sum }}</b></span></div>
          <div class="pv-item">
            <span class="pv-lbl">本行概率（每掷）</span>
            <span>{{ dlgPreview.row_before ? dlgPreview.row_before.prob_text : '（新增）' }} → <b>{{ dlgPreview.row_after ? dlgPreview.row_after.prob_text : '—' }}</b></span>
          </div>
          <div class="pv-item"><span class="pv-lbl">池内概率合计（每掷）</span><span>{{ fmtNum(dlgPreview.before.prob_sum) }} → <b>{{ fmtNum(dlgPreview.after.prob_sum) }}</b></span></div>
          <div class="pv-item"><span class="pv-lbl">期望掉落件数</span><span>{{ fmtNum(dlgPreview.before.expected_drops) }} → <b>{{ fmtNum(dlgPreview.after.expected_drops) }}</b></span></div>
        </div>
        <div class="pv-lists">
          <div class="pv-list">
            <span class="pv-lbl">受影响物品</span>
            <el-tag v-for="a in dlgPreview.affected_items" :key="a.item_id" size="small" :type="a.link.exists ? 'info' : 'danger'" effect="plain">
              {{ a.item_id }} · {{ a.link.exists ? a.link.name : '未找到' }} · {{ a.action }}
            </el-tag>
          </div>
        </div>
      </el-card>
      <div v-if="dlgErrors.length" class="err">{{ dlgErrors[0].message }}</div>

      <template #footer>
        <el-button @click="dlgOpen = false">取消</el-button>
        <el-button type="primary" :loading="saving" :disabled="dlgErrors.length > 0" @click="save">确定</el-button>
      </template>
    </el-dialog>
  </el-card>
</template>

<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api } from '../api.js';
import {
  DROP_PATHS, ISSUE_SHORT, ISSUE_TEXT, PATH_WARNING,
  analyzePublicTable, buildItemIndex, previewPublicChange, validatePublicDraft,
} from '../lib/dropImpact.js';

const props = defineProps({ asset: { type: Object, required: true } });
const emit = defineEmits(['changed']);
const router = useRouter();

// Q-1：本组件只对应「公共掉落表」路径（drops/drops.json），不与逐怪掉落 original/monsters.json 混算
const pathMeta = DROP_PATHS.demo;

const loading = ref(false);
const saving = ref(false);
const table = ref(null);
const notFound = ref(false);
const dropTables = ref([]);
const items = ref([]);
const bindKey = ref('');
const tab = ref('entries');
const itemIndex = ref(null);
const dlgOpen = ref(false);
const dlg = reactive({ id: '', target_key: '', weight: 10, min_qty: 1, max_qty: 1, cond: '' });

const tableKey = computed(() => String(props.asset.data?.drop_table_id || ''));

// Q-2：链路与影响（整池归一概率口径）
const summary = computed(() => analyzePublicTable(table.value || { entries: [] }, itemIndex.value));
// Q-3：弹窗草稿的保存前 vs 保存后预演
const dlgDraft = computed(() => ({ id: dlg.id, target_key: dlg.target_key, weight: dlg.weight, min_qty: dlg.min_qty, max_qty: dlg.max_qty }));
const dlgErrors = computed(() => (dlg.id || dlg.target_key ? validatePublicDraft(dlgDraft.value) : []));
const dlgPreview = computed(() => previewPublicChange(table.value || { entries: [] }, dlgDraft.value, itemIndex.value));

function fmtNum(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '0';
  return n >= 1 ? n.toFixed(4).replace(/0+$/, '').replace(/\.$/, '') : n.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
}
function issueType(t) {
  if (t === 'item_missing') return 'danger';
  return 'danger';
}

async function loadTable() {
  notFound.value = false;
  table.value = null;
  if (!tableKey.value) return;
  loading.value = true;
  try {
    const t = await api(`/prob-tables/by-key/${encodeURIComponent(tableKey.value)}`);
    // 给每个条目补上物品名称 / 资产 id（点击跳道具详情）；台账里没有的显式留空 → 模板标「未找到」
    const byKey = new Map(items.value.map((i) => [i.biz_key, i]));
    t.entries = t.entries.map((e) => {
      const it = byKey.get(e.target_key);
      return { ...e, item_name: it ? it.name : '', item_asset_id: it ? it.id : '' };
    });
    table.value = t;
  } catch { notFound.value = true; } finally { loading.value = false; }
}

async function bind(key) {
  if (!key) return;
  const data = { ...props.asset.data, drop_table_id: key };
  try {
    await api(`/assets/${props.asset.id}`, { method: 'PUT', body: { data } });
    ElMessage.success('已绑定掉落表（草稿）');
    emit('changed');
  } catch (e) { ElMessage.error(e.message); }
}

function openAdd() {
  Object.assign(dlg, { id: '', target_key: '', weight: 10, min_qty: 1, max_qty: 1, cond: '' });
  dlgOpen.value = true;
}
function openEdit(row) {
  Object.assign(dlg, { id: row.id, target_key: row.target_key, weight: row.weight, min_qty: row.min_qty, max_qty: row.max_qty, cond: '' });
  dlgOpen.value = true;
}

async function save() {
  if (dlgErrors.value.length) { ElMessage.error(dlgErrors.value[0].message); return; }
  saving.value = true;
  try {
    if (dlg.id) {
      await api(`/prob-entries/${dlg.id}`, { method: 'PUT', body: { weight: dlg.weight, min_qty: dlg.min_qty, max_qty: dlg.max_qty } });
    } else {
      let cond;
      if (dlg.cond && dlg.cond.trim()) {
        try { cond = JSON.parse(dlg.cond); } catch { ElMessage.error('条件不是合法 JSON'); saving.value = false; return; }
      }
      await api(`/prob-tables/${table.value.id}/entries`, { method: 'POST', body: { target_key: dlg.target_key, weight: dlg.weight, min_qty: dlg.min_qty, max_qty: dlg.max_qty, cond } });
    }
    dlgOpen.value = false;
    ElMessage.success('已保存到库（草稿）');
    await loadTable();
    emit('changed');
  } catch (e) { ElMessage.error(e.message); } finally { saving.value = false; }
}

async function remove(row) {
  try {
    await ElMessageBox.confirm(`从掉落表 ${tableKey.value} 删除「${row.target_key}」？`, '删除掉落条目', { type: 'warning' });
  } catch { return; }
  try {
    await api(`/prob-entries/${row.id}`, { method: 'DELETE' });
    ElMessage.success('已删除');
    await loadTable();
    emit('changed');
  } catch (e) { ElMessage.error(e.message); }
}

function gotoPublish() {
  router.push({ path: '/system/publish' });
}

watch(tableKey, loadTable);

onMounted(async () => {
  try {
    const [tables, list] = await Promise.all([
      api('/prob-tables?kind=drop'),
      api('/assets?category=item&limit=500&columns=item_type'),
    ]);
    dropTables.value = tables;
    items.value = list.items || [];
    itemIndex.value = buildItemIndex([], items.value);
  } catch (e) { ElMessage.error(e.message); }
  await loadTable();
});
</script>

<style scoped>
.drop-card { margin-bottom: 12px; }
.hd { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.ops { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.sub { color: var(--text-secondary); font-size: 12px; font-weight: 400; }
.path-note { margin-bottom: 10px; }
.path-line { font-size: 12px; line-height: 18px; }
.path-warn { font-weight: 600; color: var(--warning, #b88230); }
.drop-tabs :deep(.el-tabs__header) { margin-bottom: 8px; }
.sum { color: var(--text-secondary); font-size: 12px; margin-bottom: 6px; }
.pair { display: flex; align-items: center; gap: 8px; }
.preview-card { margin-top: 10px; background: var(--bg-secondary); }
.pv-head { display: flex; align-items: center; gap: 8px; }
.pv-grid { display: flex; flex-wrap: wrap; gap: 8px 20px; font-size: 13px; }
.pv-item { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.pv-lbl { color: var(--text-secondary); font-size: 12px; }
.pv-lists { margin-top: 8px; }
.pv-list { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.metrics { display: flex; flex-wrap: wrap; gap: 10px 22px; margin-bottom: 10px; }
.metric { display: flex; align-items: baseline; gap: 6px; flex-wrap: wrap; }
.m-lbl { color: var(--text-secondary); font-size: 12px; }
.metric b { font-size: 14px; }
.bad { color: var(--danger, #d03050); }
.anomalies { margin-top: 10px; display: flex; flex-direction: column; gap: 6px; }
.an-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 12px; }
.hint { color: var(--text-secondary); font-size: 12px; }
.err { color: var(--danger, #d03050); font-size: 13px; margin-top: 8px; }
</style>
