<template>
  <div>
    <el-card shadow="never" class="bar">
      <div class="row">
        <el-select v-model="category" placeholder="分类" style="width: 170px" @change="reload">
          <el-option v-for="c in categories" :key="c.key" :label="`${c.name} (${c.asset_count})`" :value="c.key" />
        </el-select>
        <el-input v-model="q" placeholder="搜索名称 / 主键 / 描述" style="width: 280px" clearable @keyup.enter="reload" @clear="reload" />
        <el-button type="primary" @click="reload">搜索</el-button>
        <el-radio-group v-model="view" size="small" style="margin-left: auto">
          <el-radio-button label="grid">网格</el-radio-button>
          <el-radio-button label="table">列表</el-radio-button>
        </el-radio-group>
        <span class="total">共 {{ total }} 条</span>
      </div>
    </el-card>

    <div v-if="view === 'grid'" class="grid">
      <el-card v-for="it in items" :key="it.id" shadow="hover" class="cell" @click="open(it)">
        <div class="cell-name">{{ it.name || it.biz_key }}</div>
        <div class="cell-key">{{ it.biz_key }}</div>
        <el-tag v-if="it.subtype" size="small" type="info">{{ it.subtype }}</el-tag>
      </el-card>
    </div>
    <el-card v-else shadow="never">
      <el-table :data="items" size="small" @row-click="open" height="560">
        <el-table-column prop="name" label="名称" min-width="180" show-overflow-tooltip />
        <el-table-column prop="biz_key" label="主键" min-width="180" show-overflow-tooltip />
        <el-table-column prop="subtype" label="子类" width="120" />
        <el-table-column prop="status" label="状态" width="90" />
        <el-table-column prop="source_path" label="来源" min-width="220" show-overflow-tooltip />
      </el-table>
    </el-card>

    <div class="pager">
      <el-pagination v-model:current-page="page" :page-size="limit" :total="total" layout="prev, pager, next, jumper" @current-change="load" />
    </div>

    <el-drawer v-model="drawer" :title="detail ? `${detail.category} · ${detail.biz_key}` : ''" size="720px">
      <div v-if="detail">
        <div class="meta">
          <el-tag>{{ detail.status }}</el-tag>
          <span class="path">{{ detail.source_path }}</span>
        </div>
        <el-form label-width="140px" size="small">
          <template v-for="grp in groups" :key="grp.name">
            <el-divider content-position="left">{{ grp.name }}</el-divider>
            <template v-for="f in grp.fields" :key="f.key">
              <el-form-item v-if="visible(f)" :label="f.label || f.key">
                <el-select v-if="f.type === 'enum'" v-model="form[f.key]" clearable filterable style="width: 100%">
                  <el-option v-for="o in f.options || []" :key="o" :label="o" :value="o" />
                </el-select>
                <el-input-number v-else-if="f.type === 'int' || f.type === 'float'" v-model="form[f.key]" :controls="false" style="width: 100%" />
                <el-switch v-else-if="f.type === 'bool'" v-model="form[f.key]" />
                <el-input v-else-if="f.type === 'text'" v-model="form[f.key]" type="textarea" :rows="3" />
                <el-input v-else-if="['object', 'array', 'json'].includes(f.type)" v-model="jsonText[f.key]" type="textarea" :rows="4" class="mono" />
                <el-input v-else v-model="form[f.key]" :disabled="f.required && f.key === keyField" />
              </el-form-item>
            </template>
          </template>
        </el-form>
        <div class="actions">
          <el-button type="primary" :loading="saving" @click="save">保存（草稿，P0 不回写文件）</el-button>
        </div>
      </div>
    </el-drawer>
  </div>
</template>

<script setup>
import { onMounted, ref, computed } from 'vue';
import { ElMessage } from 'element-plus';
import { api, qs } from '../api.js';

const categories = ref([]);
const category = ref('item');
const q = ref('');
const view = ref('grid');
const items = ref([]);
const total = ref(0);
const page = ref(1);
const limit = ref(60);
const drawer = ref(false);
const detail = ref(null);
const form = ref({});
const jsonText = ref({});
const saving = ref(false);

const keyField = computed(() => categories.value.find((c) => c.key === category.value)?.key_field || 'id');
const groups = computed(() => {
  const map = new Map();
  for (const f of detail.value?.schema || []) {
    const g = f.group || '其他';
    if (!map.has(g)) map.set(g, { name: g, fields: [] });
    map.get(g).fields.push(f);
  }
  return [...map.values()];
});

function visible(f) {
  if (!f.visible_if) return true;
  return Object.entries(f.visible_if).every(([k, v]) => String(form.value[k]) === String(v));
}

async function load() {
  try {
    const d = await api('/assets' + qs({ category: category.value, q: q.value, page: page.value, limit: limit.value }));
    items.value = d.items;
    total.value = d.total;
  } catch (e) { ElMessage.error(e.message); }
}
function reload() { page.value = 1; load(); }

async function open(row) {
  try {
    const d = await api('/assets/' + row.id);
    detail.value = d;
    form.value = JSON.parse(JSON.stringify(d.data || {}));
    jsonText.value = {};
    for (const f of d.schema) {
      if (['object', 'array', 'json'].includes(f.type)) jsonText.value[f.key] = JSON.stringify(form.value[f.key] ?? (f.type === 'array' ? [] : {}), null, 2);
    }
    drawer.value = true;
  } catch (e) { ElMessage.error(e.message); }
}

async function save() {
  const data = { ...form.value };
  for (const [k, t] of Object.entries(jsonText.value)) {
    try { data[k] = JSON.parse(t); } catch { ElMessage.error(`${k} 不是合法 JSON`); return; }
  }
  saving.value = true;
  try {
    await api('/assets/' + detail.value.id, { method: 'PUT', body: { data } });
    ElMessage.success('已保存到库（草稿）');
    load();
  } catch (e) { ElMessage.error(e.message); } finally { saving.value = false; }
}

onMounted(async () => {
  try {
    categories.value = await api('/categories');
    if (!categories.value.some((c) => c.key === category.value)) category.value = categories.value[0]?.key;
    await load();
  } catch (e) { ElMessage.error(e.message); }
});
</script>

<style scoped>
.bar { margin-bottom: 12px; }
.row { display: flex; gap: 10px; align-items: center; }
.total { color: #909399; font-size: 12px; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 10px; }
.cell { cursor: pointer; }
.cell-name { font-weight: 600; margin-bottom: 2px; }
.cell-key { color: #909399; font-size: 12px; margin-bottom: 6px; word-break: break-all; }
.pager { display: flex; justify-content: flex-end; margin-top: 12px; }
.meta { display: flex; gap: 10px; align-items: center; margin-bottom: 10px; }
.path { color: #909399; font-size: 12px; }
.actions { margin-top: 12px; }
.mono :deep(textarea) { font-family: Consolas, monospace; font-size: 12px; }
</style>
