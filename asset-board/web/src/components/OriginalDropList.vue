<template>
  <el-card shadow="never" class="drop-card">
    <template #header>
      <div class="head">
        <span>原版掉落（按 drop_set 分组）</span>
        <el-select v-model="activeSet" size="small" style="width: 150px" @change="load">
          <el-option v-for="g in groups" :key="g.biz_key" :label="`#${g.drop_set} · ${g.drops.length} 条`" :value="g.biz_key" />
        </el-select>
      </div>
    </template>

    <div v-loading="loading">
      <el-table :data="rows" size="small" max-height="420">
        <el-table-column label="Idx" prop="drop_index" width="64" />
        <el-table-column label="物品" min-width="150">
          <template #default="{ row }">
            <span>{{ row.item_id }}</span>
            <span class="sub">（原版 #{{ row.original_item_id }}）</span>
          </template>
        </el-table-column>
        <el-table-column label="几率%" width="90">
          <template #default="{ row }">
            <el-input-number v-model="row.chance" :controls="false" :min="0" :max="100" size="small" style="width: 80px" @change="touch" />
          </template>
        </el-table-column>
        <el-table-column label="数量" width="90">
          <template #default="{ row }">
            <el-input-number v-model="row.amount" :controls="false" :min="1" size="small" style="width: 76px" @change="touch" />
          </template>
        </el-table-column>
        <el-table-column label="启用" width="70">
          <template #default="{ row }">
            <el-switch v-model="row.enabled" @change="touch" />
          </template>
        </el-table-column>
        <el-table-column label="部件" width="64">
          <template #default="{ row }">
            <el-checkbox v-model="row.part_only" @change="touch" />
          </template>
        </el-table-column>
        <el-table-column label="" width="60">
          <template #default="{ row, $index }">
            <el-button link type="danger" size="small" @click="removeRow($index)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
      <div class="ops">
        <el-button link type="primary" size="small" @click="addRow">+ 添加掉落</el-button>
        <el-button type="primary" size="small" :loading="saving" @click="save">保存本组（草稿）</el-button>
        <span class="hint">保存后到「系统 → 发布回写」确认 diff 再写回 original/monsters.json</span>
      </div>
    </div>
  </el-card>
</template>

<script setup>
import { ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api, qs } from '../api.js';

const props = defineProps({
  monsterId: { type: [Number, String], required: true },
  monsterName: { type: String, default: '' },
});
const emit = defineEmits(['changed']);

const groups = ref([]);
const activeSet = ref('');
const rows = ref([]);
const loading = ref(false);
const saving = ref(false);

async function loadGroups() {
  loading.value = true;
  try {
    const d = await api('/assets' + qs({
      category: 'original_drop', limit: 200,
      filter: JSON.stringify({ original_monster_id: props.monsterId }),
      columns: 'id,biz_key,drop_set',
    }));
    const items = d.items || [];
    groups.value = items;
    // 默认选中条目最多的组（drop_set=0）
    if (!activeSet.value || !items.some((g) => g.biz_key === activeSet.value)) {
      activeSet.value = (items.sort((a, b) => b.drops - a.drops)[0] || {}).biz_key || '';
    }
    await loadRows();
  } catch (e) { ElMessage.error(e.message); } finally { loading.value = false; }
}

async function loadRows() {
  const g = groups.value.find((x) => x.biz_key === activeSet.value);
  if (!g) { rows.value = []; return; }
  const d = await api(`/assets/${g.id}`);
  rows.value = JSON.parse(JSON.stringify((d.data && d.data.data && d.data.data.drops) || []));
}

function touch() { /* 触发保存可用 */ }

function addRow() {
  rows.value.push({
    drop_index: (rows.value.reduce((m, r) => Math.max(m, Number(r.drop_index || 0)), 0) + 1),
    original_monster_id: Number(props.monsterId),
    item_id: 'original_',
    original_item_id: null,
    chance: 10,
    amount: 1,
    drop_set: activeSet.value ? Number(String(activeSet.value).split('#')[1]) : 0,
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

async function save() {
  const g = groups.value.find((x) => x.biz_key === activeSet.value);
  if (!g) return;
  saving.value = true;
  try {
    const body = { data: { ...(await api(`/assets/${g.id}`)).data.data, drops: rows.value } };
    const r = await api(`/assets/${g.id}`, { method: 'PUT', body });
    if (r.success) {
      ElMessage.success('已保存到库（草稿）');
      emit('changed');
    } else {
      ElMessage.error((r.errors || [])[0]?.message || '保存失败');
    }
  } catch (e) { ElMessage.error(e.message); } finally { saving.value = false; }
}

watch(() => props.monsterId, () => { activeSet.value = ''; loadGroups(); }, { immediate: true });
</script>

<style scoped>
.drop-card { margin-bottom: 12px; }
.head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.sub { color: var(--text-secondary); font-size: 12px; }
.ops { display: flex; gap: 10px; align-items: center; margin-top: 10px; }
.hint { color: var(--text-secondary); font-size: 12px; }
</style>
