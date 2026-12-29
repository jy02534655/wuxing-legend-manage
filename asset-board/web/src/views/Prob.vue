<template>
  <el-row :gutter="12">
    <el-col :span="7">
      <el-card shadow="never" header="概率表（爆率 / 卡池）">
        <el-table :data="tables" size="small" highlight-current-row @row-click="pick" height="600">
          <el-table-column prop="table_key" label="table_key" min-width="150" show-overflow-tooltip />
          <el-table-column prop="kind" label="类型" width="90" />
          <el-table-column prop="entry_count" label="条目" width="60" />
        </el-table>
      </el-card>
    </el-col>
    <el-col :span="17">
      <el-card shadow="never">
        <template #header>
          <div class="hd">
            <span v-if="detail">{{ detail.table_key }} · {{ detail.kind }} · roll_count={{ detail.roll_count }}<span v-if="detail.chance !== null && detail.chance !== undefined"> · chance={{ detail.chance }}</span></span>
            <span v-else>选择左侧概率表</span>
            <el-button v-if="detail" type="primary" size="small" @click="openAdd">新增条目</el-button>
          </div>
        </template>
        <div v-if="detail">
          <el-table :data="detail.entries" size="small" max-height="460">
            <el-table-column label="目标" min-width="190">
              <template #default="{ row }">
                <el-link v-if="row.target_category === 'item'" type="primary" @click="goTarget(row)">{{ row.target_key }}</el-link>
                <span v-else>{{ row.target_category }} : {{ row.target_key }}</span>
              </template>
            </el-table-column>
            <el-table-column prop="weight" label="权重" width="70" />
            <el-table-column label="数量" width="76">
              <template #default="{ row }">{{ row.min_qty }}–{{ row.max_qty }}</template>
            </el-table-column>
            <el-table-column label="条件" min-width="140">
              <template #default="{ row }"><code v-if="Object.keys(row.cond).length">{{ JSON.stringify(row.cond) }}</code><span v-else>-</span></template>
            </el-table-column>
            <el-table-column label="概率" width="80">
              <template #default="{ row }">{{ (row.probability * 100).toFixed(2) }}%</template>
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
          <el-input v-model="dlg.cond" type="textarea" :rows="2" placeholder='可选 JSON，如 {"class_filter":["Warrior"]}' />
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
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api } from '../api.js';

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

const targetOptions = computed(() => (dlg.target_category === 'card' ? cardOpts.value : itemOpts.value));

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
.hd { display: flex; align-items: center; justify-content: space-between; }
.row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.hint { color: var(--text-secondary); font-size: 12px; margin-top: 6px; }
</style>
