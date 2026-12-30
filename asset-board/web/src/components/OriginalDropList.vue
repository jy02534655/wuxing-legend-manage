<template>
  <el-card shadow="never" class="drop-card">
    <template #header>
      <div class="head">
        <span>原版掉落（按 drop_set 分组）<span class="sub"> · 组 {{ groupKey || '—' }}</span></span>
        <el-select v-model="activeSet" size="small" style="width: 170px" @change="loadRows">
          <el-option v-for="g in groups" :key="g.biz_key" :label="`#${dropSetOf(g)} · ${dropCount(g)} 条`" :value="g.biz_key" />
        </el-select>
      </div>
    </template>

    <!-- Q-1 双路径来源标注：逐怪掉落 original/monsters.json（monster_id#drop_set） -->
    <el-alert
      class="path-note"
      type="info"
      :closable="false"
      show-icon
      :title="`来源路径：${pathMeta.label} · 组 ${groupKey || '—'}（${pathMeta.group_key}）`"
    >
      <div class="path-line">{{ pathMeta.note }}</div>
      <div class="path-line path-warn">{{ PATH_WARNING }}</div>
      <div class="path-line">{{ CHANCE_NOTE }}</div>
    </el-alert>

    <el-tabs v-model="tab" class="drop-tabs">
      <!-- ── 编辑（草稿）：保留既有行编辑 + 保存本组（草稿）PUT /api/assets/:id ── -->
      <el-tab-pane label="编辑（草稿）" name="edit">
        <div v-loading="loading">
          <el-table :data="rows" size="small" max-height="420">
            <el-table-column label="Idx" prop="drop_index" width="64" />
            <el-table-column label="物品" min-width="190">
              <template #default="{ row, $index }">
                <span>{{ row.item_id }}</span>
                <span class="sub">（原版 #{{ row.original_item_id }}）</span>
                <template v-if="info[$index] && indexReady">
                  <el-tag v-if="!info[$index].link.exists" size="small" type="danger" effect="plain" :title="info[$index].link.reason">未找到</el-tag>
                  <span v-else class="sub"> · {{ info[$index].link.name }}</span>
                </template>
              </template>
            </el-table-column>
            <el-table-column label="chance（分母）" width="120">
              <template #default="{ row }">
                <el-input-number v-model="row.chance" :controls="false" :min="0" :max="2147483647" :step="1" size="small" style="width: 100px" />
              </template>
            </el-table-column>
            <el-table-column label="单行概率" width="96">
              <template #default="{ $index }">
                <span v-if="info[$index] && info[$index].enabled">{{ info[$index].prob_text }}</span>
                <span v-else class="sub">—</span>
              </template>
            </el-table-column>
            <el-table-column label="数量" width="90">
              <template #default="{ row }">
                <el-input-number v-model="row.amount" :controls="false" :min="0" :step="1" size="small" style="width: 76px" />
              </template>
            </el-table-column>
            <el-table-column label="启用" width="70">
              <template #default="{ row }">
                <el-switch v-model="row.enabled" />
              </template>
            </el-table-column>
            <el-table-column label="部件" width="64">
              <template #default="{ row }">
                <el-checkbox v-model="row.part_only" />
              </template>
            </el-table-column>
            <el-table-column label="" width="60">
              <template #default="{ $index }">
                <el-button link type="danger" size="small" @click="removeRow($index)">删除</el-button>
              </template>
            </el-table-column>
          </el-table>

          <!-- Q-3 保存前 vs 保存后（只读预演）：未保存不改源文件 -->
          <el-card v-if="preview.dirty" shadow="never" class="preview-card">
            <template #header>
              <div class="pv-head">
                <b>保存前 vs 保存后（只读预演，未保存不改源文件）</b>
                <el-tag size="small" type="warning">未保存</el-tag>
              </div>
            </template>
            <div class="pv-grid">
              <div class="pv-item">
                <span class="pv-lbl">期望命中条数（Σ 概率，各行独立判定）</span>
                <span>{{ fmtNum(preview.before.prob_sum) }} → <b>{{ fmtNum(preview.after.prob_sum) }}</b></span>
                <el-tag size="small" :type="deltaType(preview.prob_sum_delta)">{{ formatDelta(preview.prob_sum_delta) }}</el-tag>
              </div>
              <div class="pv-item">
                <span class="pv-lbl">至少掉 1 件概率</span>
                <span>{{ formatPercent(preview.before.any_drop_prob) }} → <b>{{ formatPercent(preview.after.any_drop_prob) }}</b></span>
              </div>
              <div class="pv-item">
                <span class="pv-lbl">条目 / 启用</span>
                <span>{{ preview.before.total }} / {{ preview.before.enabled_count }} → <b>{{ preview.after.total }} / {{ preview.after.enabled_count }}</b></span>
              </div>
            </div>
            <div class="pv-lists">
              <div v-if="preview.added.length" class="pv-list">
                <span class="pv-lbl">新增条目（{{ preview.added.length }}）</span>
                <el-tag v-for="x in preview.added" :key="'a' + x.key" size="small" type="success" effect="plain">{{ itemText(x.item_id, x.link) }} · chance {{ x.chance }} · {{ x.prob_text }}</el-tag>
              </div>
              <div v-if="preview.removed.length" class="pv-list">
                <span class="pv-lbl">删除条目（{{ preview.removed.length }}）</span>
                <el-tag v-for="x in preview.removed" :key="'r' + x.key" size="small" type="danger" effect="plain">{{ itemText(x.item_id, x.link) }} · chance {{ x.chance }} · {{ x.prob_text }}</el-tag>
              </div>
              <div v-if="preview.changed.length" class="pv-list">
                <span class="pv-lbl">修改条目（{{ preview.changed.length }}）</span>
                <el-tag v-for="x in preview.changed" :key="'c' + x.key" size="small" type="warning" effect="plain">{{ itemText(x.item_id, x.link) }}：{{ changeText(x) }}</el-tag>
              </div>
              <div v-if="preview.affected_items.length" class="pv-list">
                <span class="pv-lbl">受影响物品（{{ preview.affected_items.length }}）</span>
                <el-tag v-for="a in preview.affected_items" :key="a.item_id" size="small" :type="a.link.exists ? 'info' : 'danger'" effect="plain">{{ itemText(a.item_id, a.link) }} · {{ a.actions.join('/') }}</el-tag>
              </div>
            </div>
          </el-card>

          <div class="ops">
            <el-button link type="primary" size="small" @click="addRow">+ 添加掉落</el-button>
            <el-button type="primary" size="small" :loading="saving" :disabled="!activeGroup" @click="save">保存本组（草稿）</el-button>
            <el-button size="small" :disabled="preview.dirty || !activeGroup" :title="preview.dirty ? '先保存草稿，再去发布页确认 diff' : ''" @click="gotoPublish">去发布页确认 diff</el-button>
            <span class="hint">保存只改库内草稿（PUT /api/assets/:id）；写回 original/monsters.json 需到「系统 → 发布回写」确认 diff</span>
          </div>
        </div>
      </el-tab-pane>

      <!-- ── Q-2 链路与影响：按单行概率排序的掉落链 + 组内健康度/异常告警 ── -->
      <el-tab-pane :label="`链路与影响（${summary.total} 条 · 异常 ${summary.issue_count}）`" name="chain">
        <div class="metrics">
          <div class="metric"><span class="m-lbl">组内条目</span><b>{{ summary.total }}</b></div>
          <div class="metric">
            <span class="m-lbl">启用 / 停用</span>
            <b>{{ summary.enabled_count }} / {{ summary.disabled_count }}</b>
            <span class="sub">启用占比 {{ (summary.enabled_ratio * 100).toFixed(1) }}%</span>
          </div>
          <div class="metric"><span class="m-lbl">期望命中条数（Σp）</span><b>{{ fmtNum(summary.prob_sum) }}</b></div>
          <div class="metric"><span class="m-lbl">至少掉 1 件概率</span><b>{{ summary.any_drop_text }}</b></div>
          <div class="metric">
            <span class="m-lbl">异常</span>
            <b :class="{ bad: summary.issue_count > 0 }">{{ summary.issue_count }}</b>
            <span class="sub">重复 {{ summary.duplicates.length }} · 数量 {{ summary.amount_anomalies.length }} · 几率 {{ summary.chance_anomalies.length }} · 缺关联 {{ summary.missing_items.length }}</span>
          </div>
        </div>

        <el-table :data="summary.sorted" size="small" max-height="360">
          <el-table-column label="#" width="46">
            <template #default="{ $index }">{{ $index + 1 }}</template>
          </el-table-column>
          <el-table-column label="物品（按单行概率降序）" min-width="210">
            <template #default="{ row }">
              <span>{{ row.item_id }}</span>
              <el-tag v-if="!row.link.exists && !row.link.unknown" size="small" type="danger" effect="plain" :title="row.link.reason" style="margin-left: 4px">未找到</el-tag>
              <span v-else-if="row.link.exists" class="sub"> · {{ row.link.name }}</span>
              <span v-else class="sub"> · 索引未加载</span>
            </template>
          </el-table-column>
          <el-table-column label="chance" prop="chance" width="90" />
          <el-table-column label="单行概率" prop="prob_text" width="100" />
          <el-table-column label="数量" prop="amount" width="80" />
          <el-table-column label="启用" width="72">
            <template #default="{ row }">
              <el-tag size="small" :type="row.enabled ? 'success' : 'info'" effect="plain">{{ row.enabled ? '启用' : '停用' }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column label="标记" min-width="170">
            <template #default="{ row }">
              <el-tag v-for="t in row.issues" :key="t" size="small" :type="issueType(t)" effect="plain" :title="ISSUE_TEXT[t]" style="margin-right: 4px">{{ ISSUE_SHORT[t] || t }}</el-tag>
            </template>
          </el-table-column>
        </el-table>

        <div v-if="summary.issue_count > 0" class="anomalies">
          <div v-if="summary.duplicates.length" class="an-row">
            <b>重复道具（{{ summary.duplicates.length }} 组）</b>
            <el-tag v-for="d in summary.duplicates" :key="d.item_id" size="small" type="warning" effect="plain">{{ d.item_id }} ×{{ d.count }}（启用 {{ d.enabled_count }}）</el-tag>
          </div>
          <div v-if="summary.amount_anomalies.length" class="an-row">
            <b>数量异常（{{ summary.amount_anomalies.length }}）</b>
            <el-tag v-for="a in summary.amount_anomalies.slice(0, 12)" :key="'amt' + a.index" size="small" type="danger" effect="plain" :title="a.reason">{{ a.item_id }} · amount={{ a.amount }}</el-tag>
            <span v-if="summary.amount_anomalies.length > 12" class="sub">… 另有 {{ summary.amount_anomalies.length - 12 }} 条</span>
          </div>
          <div v-if="summary.chance_anomalies.length" class="an-row">
            <b>几率异常（{{ summary.chance_anomalies.length }}）</b>
            <el-tag v-for="c in summary.chance_anomalies.slice(0, 12)" :key="'ch' + c.index" size="small" type="danger" effect="plain" :title="c.reason">{{ c.item_id }} · chance={{ c.chance }}</el-tag>
            <span v-if="summary.chance_anomalies.length > 12" class="sub">… 另有 {{ summary.chance_anomalies.length - 12 }} 条</span>
          </div>
          <div v-if="summary.missing_items.length" class="an-row">
            <b>缺关联道具（{{ summary.missing_items.length }}）</b>
            <el-tag v-for="m in summary.missing_items.slice(0, 12)" :key="'ms' + m.index" size="small" type="danger" effect="plain" :title="m.reason">{{ m.item_id }} · 未找到</el-tag>
            <span v-if="summary.missing_items.length > 12" class="sub">… 另有 {{ summary.missing_items.length - 12 }} 条</span>
          </div>
        </div>
        <div v-else class="hint">本组无重复道具 / 数量与几率异常 / 缺关联道具。</div>
      </el-tab-pane>
    </el-tabs>
  </el-card>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { api, qs } from '../api.js';
import {
  CHANCE_NOTE, DROP_PATHS, ISSUE_SHORT, ISSUE_TEXT, PATH_WARNING,
  analyzeOriginalGroup, buildItemIndex, formatDelta, formatPercent, previewChange,
} from '../lib/dropImpact.js';

const props = defineProps({
  monsterId: { type: [Number, String], required: true },
  monsterName: { type: String, default: '' },
});
const emit = defineEmits(['changed']);
const router = useRouter();

// Q-1：本组件只对应「逐怪掉落」路径（original/monsters.json），不与公共表 drops/drops.json 混算
const pathMeta = DROP_PATHS.original;

const groups = ref([]);
const activeSet = ref('');
const rows = ref([]);
const savedRows = ref([]);
const loading = ref(false);
const saving = ref(false);
const tab = ref('edit');
const itemIndex = ref(null);
const indexReady = ref(false);

const activeGroup = computed(() => groups.value.find((x) => x.biz_key === activeSet.value) || null);
const groupKey = computed(() => (activeGroup.value ? String(activeGroup.value.biz_key) : ''));
// AB-040：父组件可能传字符串 monster_id（MonsterDetailPanel 传 primary.biz_key），
// 后端 json_extract(data,'$.original_monster_id') = ? 是数字比数字，字符串会恒不命中 → 数值型统一转数字
const monsterIdParam = computed(() => {
  const raw = props.monsterId;
  if (raw === '' || raw === null || raw === undefined) return raw;
  const n = Number(raw);
  return Number.isFinite(n) ? n : raw;
});

// 链路与影响（Q-2）：索引未加载时传 null → 关联状态为 unknown，不把全部道具误报成「未找到」
const summary = computed(() => analyzeOriginalGroup(rows.value, indexReady.value ? itemIndex.value : null));
const info = computed(() => summary.value.rows);
// 保存前 vs 保存后（Q-3）：只读预演，不发请求、不改源文件
const preview = computed(() => previewChange(savedRows.value, rows.value, indexReady.value ? itemIndex.value : null));

function fmtNum(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '0';
  return n >= 1 ? n.toFixed(4).replace(/0+$/, '').replace(/\.$/, '') : n.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
}
function deltaType(d) {
  if (!d) return 'info';
  return d > 0 ? 'danger' : 'success';
}
function issueType(t) {
  if (t === 'disabled') return 'info';
  if (t === 'item_missing') return 'danger';
  return 'danger';
}
function itemText(itemId, link) {
  if (link && link.exists) return `${itemId}（${link.name}）`;
  return `${itemId}（未找到）`;
}
function changeText(x) {
  const label = { item_id: '物品', chance: 'chance', amount: '数量', enabled: '启用', part_only: '部件', drop_set: '组' };
  return (x.fields || []).map((f) => `${label[f.field] || f.field} ${f.before}→${f.after}`).join('，');
}

function dropSetOf(g) {
  if (!g) return '';
  if (g.cols && g.cols.drop_set !== undefined && g.cols.drop_set !== null) return g.cols.drop_set;
  const m = /#(\d+)$/.exec(String(g.biz_key || ''));
  return m ? Number(m[1]) : '';
}
// AB-039：列表接口不会自动带 drops 字段，必须显式请求 columns=drops，否则分组条数取不到
function dropCount(g) {
  const drops = g && g.cols && Array.isArray(g.cols.drops) ? g.cols.drops : null;
  if (drops) return drops.length;
  return Array.isArray(g && g.drops) ? g.drops.length : 0;
}

// 道具台账索引（original_item + item）：只读，用于「物品 → 道具台账」关联与缺关联标注
async function loadIndex() {
  try {
    const orig = [];
    for (let p = 1; p <= 8; p++) {
      const d = await api('/assets' + qs({ category: 'original_item', limit: 500, page: p, columns: 'item_id' }));
      orig.push(...(d.items || []));
      if (!d.has_more) break;
    }
    const items = await api('/assets' + qs({ category: 'item', limit: 500 }));
    itemIndex.value = buildItemIndex(orig, items.items || []);
    indexReady.value = true;
  } catch (e) {
    // 索引失败时保持 unknown（不把全部道具误报为未找到）
    ElMessage.warning('道具台账索引加载失败，链路视图的「未找到」标记暂不可用：' + e.message);
  }
}

async function loadGroups() {
  loading.value = true;
  try {
    const d = await api('/assets' + qs({
      category: 'original_drop', limit: 200,
      filter: JSON.stringify({ original_monster_id: monsterIdParam.value }),
      columns: 'id,biz_key,drop_set,drops',
    }));
    const items = d.items || [];
    groups.value = items;
    // 默认选中 drop_set=0 的组（原版主组），其余为附加组
    if (!activeSet.value || !items.some((g) => g.biz_key === activeSet.value)) {
      const first = items.slice().sort((a, b) => Number(dropSetOf(a)) - Number(dropSetOf(b)))[0] || {};
      activeSet.value = first.biz_key || '';
    }
    await loadRows();
  } catch (e) { ElMessage.error(e.message); } finally { loading.value = false; }
}

async function loadRows() {
  const g = activeGroup.value;
  if (!g) { rows.value = []; savedRows.value = []; return; }
  const d = await api(`/assets/${g.id}`);
  const drops = JSON.parse(JSON.stringify((d.data && d.data.data && d.data.data.drops) || []));
  rows.value = drops;
  savedRows.value = JSON.parse(JSON.stringify(drops));
}

function addRow() {
  rows.value.push({
    drop_index: (rows.value.reduce((m, r) => Math.max(m, Number(r.drop_index || 0)), 0) + 1),
    original_monster_id: monsterIdParam.value,
    item_id: 'original_',
    original_item_id: null,
    chance: 10,
    amount: 1,
    drop_set: activeGroup.value ? Number(dropSetOf(activeGroup.value)) || 0 : 0,
    part_only: false,
    easter_event: false,
    enabled: true,
    disabled_reason: '',
    monster_name: props.monsterName,
  });
}

function removeRow(index) {
  rows.value.splice(index, 1);
}

// 保存仍走既有 PUT /api/assets/:id（草稿）→ 去发布页 diff/发布；不直写源文件、不绕过回归钩子
async function save() {
  const g = activeGroup.value;
  if (!g) return;
  saving.value = true;
  try {
    const cur = await api(`/assets/${g.id}`);
    const body = { data: { ...(cur.data || {}), drops: rows.value } };
    // AB-038：api() 成功即返回响应信封里的 data（资产对象，不含 success 字段），失败会抛错
    await api(`/assets/${g.id}`, { method: 'PUT', body });
    ElMessage.success('已保存到库（草稿）');
    savedRows.value = JSON.parse(JSON.stringify(rows.value));
    emit('changed');
  } catch (e) {
    ElMessage.error(e.message || '保存失败');
  } finally { saving.value = false; }
}

function gotoPublish() {
  const g = activeGroup.value;
  if (!g) return;
  router.push({ path: '/system/publish', query: { asset: g.id } });
}

watch(() => props.monsterId, () => { activeSet.value = ''; loadGroups(); }, { immediate: true });
loadIndex();
</script>

<style scoped>
.drop-card { margin-bottom: 12px; }
.head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.sub { color: var(--text-secondary); font-size: 12px; }
.path-note { margin-bottom: 10px; }
.path-line { font-size: 12px; line-height: 18px; }
.path-warn { font-weight: 600; color: var(--warning, #b88230); }
.drop-tabs :deep(.el-tabs__header) { margin-bottom: 8px; }
.ops { display: flex; gap: 10px; align-items: center; margin-top: 10px; flex-wrap: wrap; }
.hint { color: var(--text-secondary); font-size: 12px; }
.preview-card { margin-top: 10px; background: var(--bg-secondary); }
.pv-head { display: flex; align-items: center; gap: 8px; }
.pv-grid { display: flex; flex-wrap: wrap; gap: 8px 20px; font-size: 13px; }
.pv-item { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.pv-lbl { color: var(--text-secondary); font-size: 12px; }
.pv-lists { margin-top: 8px; display: flex; flex-direction: column; gap: 6px; }
.pv-list { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.metrics { display: flex; flex-wrap: wrap; gap: 10px 22px; margin-bottom: 10px; }
.metric { display: flex; align-items: baseline; gap: 6px; flex-wrap: wrap; }
.m-lbl { color: var(--text-secondary); font-size: 12px; }
.metric b { font-size: 14px; }
.bad { color: var(--danger, #d03050); }
.anomalies { margin-top: 10px; display: flex; flex-direction: column; gap: 6px; }
.an-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 12px; }
</style>
