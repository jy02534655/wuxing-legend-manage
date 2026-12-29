<template>
  <el-card shadow="never">
    <template #header>
      <div class="hd">
        <span>掉落清单 <span class="sub">掉落表：{{ tableKey || '未绑定' }}</span></span>
        <div class="ops">
          <el-select v-model="bindKey" placeholder="绑定掉落表" size="small" style="width: 170px" @change="bind">
            <el-option v-for="t in dropTables" :key="t.table_key" :label="t.table_key" :value="t.table_key" />
          </el-select>
          <el-button type="primary" size="small" :disabled="!table" @click="openAdd">新增掉落</el-button>
        </div>
      </div>
    </template>

    <el-alert
      type="info"
      :closable="false"
      show-icon
      style="margin-bottom: 8px"
      title="掉落条目写入 drops.json（JSON 类，可走发布回写）；怪物自身的 drop_table_id 在 .tres 里，只存草稿（P3 才支持 .tres 写回）。"
    />

    <div v-loading="loading">
      <el-empty v-if="!tableKey" :image-size="56" description="该怪物没有绑定掉落表，先在上方选择一张" />
      <el-empty v-else-if="notFound" :image-size="56" :description="`掉落表 ${tableKey} 在库里不存在`" />
      <template v-else-if="table">
        <div class="sum">共 {{ table.entries.length }} 条 · roll_count={{ table.roll_count }}<span v-if="table.chance !== null && table.chance !== undefined"> · chance={{ table.chance }}</span></div>
        <el-table :data="table.entries" size="small" max-height="420">
          <el-table-column label="物品" min-width="180">
            <template #default="{ row }">
              <el-link type="primary" @click="$router.push(`/items/${row.item_asset_id}`)" v-if="row.item_asset_id">{{ row.item_name }}<span class="sub"> · {{ row.target_key }}</span></el-link>
              <span v-else>{{ row.target_key }}</span>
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

    <el-dialog v-model="dlgOpen" :title="dlg.id ? '修改掉落条目' : '新增掉落条目'" width="520px">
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
      <template #footer>
        <el-button @click="dlgOpen = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="save">确定</el-button>
      </template>
    </el-dialog>
  </el-card>
</template>

<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api } from '../api.js';

const props = defineProps({ asset: { type: Object, required: true } });
const emit = defineEmits(['changed']);

const loading = ref(false);
const saving = ref(false);
const table = ref(null);
const notFound = ref(false);
const dropTables = ref([]);
const items = ref([]);
const bindKey = ref('');
const dlgOpen = ref(false);
const dlg = reactive({ id: '', target_key: '', weight: 10, min_qty: 1, max_qty: 1, cond: '' });

const tableKey = computed(() => String(props.asset.data?.drop_table_id || ''));

async function loadTable() {
  notFound.value = false;
  table.value = null;
  if (!tableKey.value) return;
  loading.value = true;
  try {
    const t = await api(`/prob-tables/by-key/${encodeURIComponent(tableKey.value)}`);
    // 给每个条目补上物品名称 / 资产 id（点击跳道具详情）
    const byKey = new Map(items.value.map((i) => [i.biz_key, i]));
    t.entries = t.entries.map((e) => {
      const it = byKey.get(e.target_key);
      return { ...e, item_name: it ? it.name : e.target_key, item_asset_id: it ? it.id : '' };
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

watch(tableKey, loadTable);

onMounted(async () => {
  try {
    const [tables, list] = await Promise.all([
      api('/prob-tables?kind=drop'),
      api('/assets?category=item&limit=500&columns=item_type'),
    ]);
    dropTables.value = tables;
    items.value = list.items;
  } catch (e) { ElMessage.error(e.message); }
  await loadTable();
});
</script>

<style scoped>
.hd { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.ops { display: flex; gap: 6px; align-items: center; }
.sub { color: var(--text-secondary); font-size: 12px; font-weight: 400; }
.sum { color: var(--text-secondary); font-size: 12px; margin-bottom: 6px; }
.pair { display: flex; align-items: center; gap: 8px; }
</style>
