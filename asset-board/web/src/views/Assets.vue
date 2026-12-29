<template>
  <div>
    <el-card shadow="never" class="bar">
      <div class="row">
        <el-select v-model="category" placeholder="分类" style="width: 170px" @change="onCategory">
          <el-option v-for="c in categories" :key="c.key" :label="`${c.name} (${c.asset_count})`" :value="c.key" />
        </el-select>
        <el-input v-model="q" placeholder="搜索名称 / 主键 / 描述" style="width: 240px" clearable @keyup.enter="reload" @clear="reload" />
        <template v-for="f in filters" :key="f.key">
          <el-select v-if="f.kind === 'enum'" v-model="filterVals[f.key]" :placeholder="f.label" clearable style="width: 160px" @change="reload">
            <el-option v-for="o in f.options || []" :key="o" :label="o" :value="o" />
          </el-select>
          <el-select v-else-if="f.kind === 'bool'" v-model="filterVals[f.key]" :placeholder="f.label" clearable style="width: 130px" @change="reload">
            <el-option label="是" :value="true" />
            <el-option label="否" :value="false" />
          </el-select>
          <span v-else-if="f.kind === 'range'" class="range">
            <span class="range-label">{{ f.label }}</span>
            <el-input-number v-model="rangeVals[f.key].min" :controls="false" placeholder="最小" style="width: 84px" @change="reload" />
            <span>–</span>
            <el-input-number v-model="rangeVals[f.key].max" :controls="false" placeholder="最大" style="width: 84px" @change="reload" />
          </span>
        </template>
        <el-button type="primary" @click="reload">搜索</el-button>
        <el-radio-group v-model="view" size="small" style="margin-left: auto">
          <el-radio-button label="grid">网格</el-radio-button>
          <el-radio-button label="table">列表</el-radio-button>
        </el-radio-group>
        <span class="total">共 {{ total }} 条</span>
      </div>
      <div v-if="selected.length" class="batchbar">
        <b>已选 {{ selected.length }} 项</b>
        <el-select v-model="batchField" placeholder="字段" style="width: 170px">
          <el-option v-for="f in batchFields" :key="f.key" :label="f.label" :value="f.key" />
        </el-select>
        <el-select v-model="batchOp" style="width: 110px">
          <el-option label="设为 set" value="set" />
          <el-option label="乘以 mul" value="mul" />
          <el-option label="加上 add" value="add" />
        </el-select>
        <el-input v-model="batchValue" placeholder="值" style="width: 110px" />
        <el-button type="primary" :loading="batching" @click="doBatch">批量修改</el-button>
        <el-button @click="selected = []">清空选择</el-button>
      </div>
    </el-card>

    <div v-if="view === 'grid'" class="grid">
      <el-card v-for="it in items" :key="it.id" shadow="hover" class="cell" :body-style="{ padding: '10px' }" @click="open(it)">
        <div class="cell-top">
          <el-checkbox :model-value="selected.includes(it.id)" @click.stop @change="(v) => toggleSelect(it.id, v)" />
          <div class="thumb">
            <img v-if="it.preview_path" :src="mediaUrl(it.preview_path)" loading="lazy" :alt="it.name" />
            <span v-else>{{ (it.name || it.biz_key).slice(0, 1) }}</span>
          </div>
        </div>
        <div class="cell-name" v-html="highlight(it.name || it.biz_key)"></div>
        <div class="cell-key">{{ it.biz_key }}</div>
        <div class="cell-tags">
          <el-tag v-if="it.subtype" size="small" type="info">{{ it.subtype }}</el-tag>
          <el-tag v-for="s in it.stats" :key="s.label" size="small" type="success">{{ s.label }} {{ s.value }}</el-tag>
        </div>
      </el-card>
    </div>
    <el-card v-else shadow="never">
      <el-table :data="items" size="small" @row-click="open" height="560">
        <el-table-column width="46">
          <template #default="{ row }"><el-checkbox :model-value="selected.includes(row.id)" @click.stop @change="(v) => toggleSelect(row.id, v)" /></template>
        </el-table-column>
        <el-table-column prop="name" label="名称" min-width="180" show-overflow-tooltip />
        <el-table-column prop="biz_key" label="主键" min-width="180" show-overflow-tooltip />
        <el-table-column prop="subtype" label="子类" width="120" />
        <el-table-column label="关键数值" min-width="180">
          <template #default="{ row }"><span v-for="s in row.stats" :key="s.label" class="stat">{{ s.label }} {{ s.value }}</span></template>
        </el-table-column>
        <el-table-column prop="source_path" label="来源" min-width="220" show-overflow-tooltip />
      </el-table>
    </el-card>

    <div class="pager">
      <el-pagination v-model:current-page="page" :page-size="limit" :total="total" layout="prev, pager, next, jumper" @current-change="load" />
    </div>

    <el-drawer v-model="drawer" :title="detail ? `${detail.category} · ${detail.biz_key}` : ''" size="760px">
      <div v-if="detail">
        <!-- 专用编辑器（物品/装备、怪物） -->
        <SemanticEditor v-if="detail.editor" :asset="detail" @saved="onSaved" @cancel="drawer = false" @open-media="openMedia" />
        <!-- 通用表单 -->
        <div v-else>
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
            <el-button type="primary" :loading="saving" @click="save">保存（草稿）</el-button>
          </div>
        </div>
      </div>
    </el-drawer>
  </div>
</template>

<script setup>
import { onMounted, ref, computed, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage } from 'element-plus';
import { api, qs, mediaUrl } from '../api.js';
import SemanticEditor from '../components/SemanticEditor.vue';

const route = useRoute();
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
const editorModel = ref(null);
const filters = ref([]);
const filterVals = ref({});
const rangeVals = ref({});
const selected = ref([]);
const batchField = ref('');
const batchOp = ref('mul');
const batchValue = ref('');
const batching = ref(false);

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
const batchFields = computed(() => {
  if (editorModel.value) return editorModel.value.groups.flatMap((g) => g.fields).filter((f) => !f.readonly && f.type !== 'object' && f.type !== 'array' && f.type !== 'json');
  return [];
});

function visible(f) {
  if (!f.visible_if) return true;
  return Object.entries(f.visible_if).every(([k, v]) => String(form.value[k]) === String(v));
}

function highlight(text) {
  const s = String(text ?? '');
  const kw = q.value.trim();
  if (!kw) return escapeHtml(s);
  const i = s.toLowerCase().indexOf(kw.toLowerCase());
  if (i < 0) return escapeHtml(s);
  return escapeHtml(s.slice(0, i)) + '<mark>' + escapeHtml(s.slice(i, i + kw.length)) + '</mark>' + escapeHtml(s.slice(i + kw.length));
}
const escapeHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

async function loadEditorModel() {
  editorModel.value = null;
  filters.value = [];
  filterVals.value = {};
  rangeVals.value = {};
  try {
    const m = await api(`/categories/${category.value}/editor`);
    editorModel.value = m;
    filters.value = m.filters || [];
    for (const f of filters.value) {
      if (f.kind === 'range') rangeVals.value[f.key] = { min: undefined, max: undefined };
      else filterVals.value[f.key] = '';
    }
  } catch { /* 该分类没有专用编辑器 */ }
}

async function load() {
  try {
    const filter = {};
    for (const [k, v] of Object.entries(filterVals.value)) {
      if (v !== '' && v !== undefined && v !== null) filter[k] = v;
    }
    const range = {};
    for (const [k, v] of Object.entries(rangeVals.value)) {
      if (v.min !== undefined && v.min !== null) range[k] = { ...(range[k] || {}), min: v.min };
      if (v.max !== undefined && v.max !== null) range[k] = { ...(range[k] || {}), max: v.max };
    }
    const d = await api('/assets' + qs({
      category: category.value, q: q.value, page: page.value, limit: limit.value,
      filter: Object.keys(filter).length ? JSON.stringify(filter) : undefined,
      range: Object.keys(range).length ? JSON.stringify(range) : undefined,
    }));
    items.value = d.items;
    total.value = d.total;
  } catch (e) { ElMessage.error(e.message); }
}
function reload() { page.value = 1; load(); }
function onCategory() { selected.value = []; reload(); loadEditorModel(); }

function toggleSelect(id, v) {
  if (v) { if (!selected.value.includes(id)) selected.value = [...selected.value, id]; }
  else selected.value = selected.value.filter((x) => x !== id);
}

async function doBatch() {
  if (!batchField.value) { ElMessage.warning('请选择要批量修改的字段'); return; }
  let value = batchValue.value;
  if (batchOp.value !== 'set') value = Number(value);
  if (batchOp.value === 'set' && value === '') { ElMessage.warning('请填写值'); return; }
  batching.value = true;
  try {
    const r = await api('/assets/batch', { method: 'POST', body: { ids: selected.value, op: batchOp.value, field: batchField.value, value } });
    ElMessage.success(`已修改 ${r.updated} 条${r.skipped.length ? `，跳过 ${r.skipped.length} 条（${r.skipped[0].reason}）` : ''}；到「发布回写」页确认 diff 后生效`);
    selected.value = [];
    await load();
  } catch (e) { ElMessage.error(e.message); } finally { batching.value = false; }
}

async function open(row) {
  try {
    const d = await api('/assets/' + row.id);
    detail.value = d;
    form.value = JSON.parse(JSON.stringify(d.data || {}));
    jsonText.value = {};
    for (const f of d.schema || []) {
      if (['object', 'array', 'json'].includes(f.type)) jsonText.value[f.key] = JSON.stringify(form.value[f.key] ?? (f.type === 'array' ? [] : {}), null, 2);
    }
    drawer.value = true;
  } catch (e) { ElMessage.error(e.message); }
}

async function onSaved() { drawer.value = false; await load(); }
function openMedia(path) { drawer.value = false; window.open(mediaUrl(path), '_blank'); }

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
    if (route.query.category && categories.value.some((c) => c.key === route.query.category)) category.value = route.query.category;
    else if (!categories.value.some((c) => c.key === category.value)) category.value = categories.value[0]?.key;
    await loadEditorModel();
    await load();
    if (route.query.open) {
      const d = await api('/assets/' + route.query.open);
      detail.value = d;
      form.value = JSON.parse(JSON.stringify(d.data || {}));
      jsonText.value = {};
      drawer.value = true;
    }
  } catch (e) { ElMessage.error(e.message); }
});
watch(() => route.query.open, async (id) => {
  if (!id) return;
  try { detail.value = await api('/assets/' + id); form.value = JSON.parse(JSON.stringify(detail.value.data || {})); drawer.value = true; } catch { /* noop */ }
});
</script>

<style scoped>
.bar { margin-bottom: 12px; }
.row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.range { display: inline-flex; align-items: center; gap: 4px; }
.range-label { font-size: 12px; color: #909399; }
.total { color: #909399; font-size: 12px; }
.batchbar { margin-top: 10px; padding: 8px 10px; background: #ecf5ff; border-radius: 6px; display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 10px; }
.cell { cursor: pointer; }
.cell-top { display: flex; align-items: center; gap: 6px; }
.thumb { width: 46px; height: 46px; display: flex; align-items: center; justify-content: center; background: #f5f7fa; border-radius: 6px; overflow: hidden; color: #909399; font-weight: 700; }
.thumb img { max-width: 44px; max-height: 44px; image-rendering: pixelated; }
.cell-name { font-weight: 600; margin-top: 6px; }
.cell-key { color: #909399; font-size: 12px; margin-bottom: 6px; word-break: break-all; }
.cell-tags { display: flex; flex-wrap: wrap; gap: 4px; }
.stat { margin-right: 8px; font-size: 12px; color: #606266; }
.pager { display: flex; justify-content: flex-end; margin-top: 12px; }
.meta { display: flex; gap: 10px; align-items: center; margin-bottom: 10px; }
.path { color: #909399; font-size: 12px; }
.actions { margin-top: 12px; }
.mono :deep(textarea) { font-family: Consolas, monospace; font-size: 12px; }
</style>
