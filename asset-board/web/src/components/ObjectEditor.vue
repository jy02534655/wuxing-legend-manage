<template>
  <div class="obj-editor">
    <el-alert v-if="saveError" :title="saveError" type="error" :closable="false" show-icon style="margin-bottom: 8px" />

    <el-collapse v-model="open">
      <el-collapse-item v-for="grp in displayGroups" :key="grp.name" :name="grp.name">
        <template #title>
          <span class="grp-title">{{ grp.name }}</span>
          <el-tag v-if="grp.quick" size="small" type="success" style="margin-left: 8px">常改</el-tag>
          <el-tag v-else size="small" type="info" style="margin-left: 8px">{{ grp.fields.length }} 项</el-tag>
        </template>
        <el-form label-width="150px" size="small">
          <template v-for="f in grp.fields" :key="f.key">
            <el-form-item v-if="f.pairLead" :label="`${f.label} / ${labelOf(f.pair)}`" :error="err(f.key) || err(f.pair)">
              <div class="pair">
                <el-input-number v-model="form[f.key]" :controls="false" :min="f.min" :max="f.max" @change="touch" />
                <span class="dash">–</span>
                <el-input-number v-model="form[f.pair]" :controls="false" :min="pairField(f.pair).min" :max="pairField(f.pair).max" @change="touch" />
              </div>
              <div class="hint">{{ f.mir3 }} / {{ pairField(f.pair).mir3 }} · {{ f.hint || '下限 ≤ 上限' }}</div>
            </el-form-item>
            <el-form-item v-else-if="!f.pair" :label="f.label" :error="err(f.key)">
              <el-input v-if="f.readonly" :model-value="form[f.key]" disabled />
              <el-select v-else-if="f.type === 'enum'" v-model="form[f.key]" clearable filterable style="width: 100%" @change="touch">
                <el-option v-for="o in f.options || []" :key="o" :label="o" :value="o" />
              </el-select>
              <el-input-number v-else-if="f.type === 'int' || f.type === 'float'" v-model="form[f.key]" :controls="false" :min="f.min" :max="f.max" style="width: 100%" @change="touch" />
              <el-switch v-else-if="f.type === 'bool'" v-model="form[f.key]" @change="touch" />
              <el-input v-else-if="f.type === 'text'" v-model="form[f.key]" type="textarea" :rows="3" @input="touch" />
              <div v-else-if="isListField(f)" class="list-edit">
                <div v-for="(_, i) in form[f.key]" :key="i" class="list-row">
                  <el-input v-model="form[f.key][i]" size="small" @input="touch" />
                  <el-button link type="danger" size="small" @click="form[f.key].splice(i, 1)">删除</el-button>
                </div>
                <el-button link type="primary" size="small" @click="form[f.key].push('')">+ 添加一行</el-button>
              </div>
              <el-input v-else-if="['object', 'array', 'json', 'string[]'].includes(f.type)" v-model="jsonText[f.key]" type="textarea" :rows="5" class="mono" />
              <el-input v-else v-model="form[f.key]" :disabled="!!f.required && f.key === editor.key_field" @input="touch" />
              <div class="hint" v-if="f.mir3">{{ f.mir3 }}<span v-if="f.hint"> · {{ f.hint }}</span></div>
            </el-form-item>
          </template>
        </el-form>
      </el-collapse-item>
    </el-collapse>

    <div v-if="editor.unmapped && editor.unmapped.length" class="unmapped">
      <div class="unmapped-title">传奇3 字段中源数据没有的（不可编辑，仅说明）</div>
      <el-tag v-for="u in editor.unmapped" :key="u.mir3" type="info" size="small" style="margin: 2px 6px 2px 0">
        {{ u.mir3 }} {{ u.label }}：{{ u.reason }}
      </el-tag>
    </div>

    <div class="actions">
      <el-button type="primary" :loading="saving" @click="save">保存（草稿）</el-button>
      <span class="hint">保存后到「系统 → 发布回写」确认 diff 再写回源文件</span>
    </div>
  </div>
</template>

<script setup>
import { computed, reactive, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api } from '../api.js';

const props = defineProps({ asset: { type: Object, required: true } });
const emit = defineEmits(['saved']);

const form = reactive({});
const jsonText = reactive({});
const saving = ref(false);
const saveError = ref('');
const nameConflict = ref(false);
const open = ref([]);

const editor = computed(() => props.asset.editor || { groups: [], unmapped: [], key_field: 'id', quick: [] });
const allFields = computed(() => editor.value.groups.flatMap((g) => g.fields));
const fieldOf = (k) => allFields.value.find((f) => f.key === k) || {};
const labelOf = (k) => fieldOf(k).label || k;
const pairField = (k) => fieldOf(k);

// 分组：只读字段单独归到「只读」；「常改」组排在最前并默认展开
const displayGroups = computed(() => {
  const quick = new Set(editor.value.quick || []);
  const ro = [];
  const out = [];
  for (const g of editor.value.groups) {
    const fields = g.fields.filter((f) => (f.readonly ? (ro.push(f), false) : true));
    if (fields.length) out.push({ name: g.name, quick: quick.has(g.name), fields });
  }
  out.sort((a, b) => (b.quick ? 1 : 0) - (a.quick ? 1 : 0));
  if (ro.length) out.push({ name: '只读', quick: false, fields: ro });
  return out;
});

// 字符串数组（如 NPC 台词 dialog_lines、商店 stock_template）用逐行编辑，而不是整块 JSON
const isStrList = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string');
const isListField = (f) => (f.type === 'array' || f.type === 'string[]') && (isStrList(form[f.key]) || form[f.key] === undefined || form[f.key] === null);

function reset() {
  for (const k of Object.keys(form)) delete form[k];
  for (const k of Object.keys(jsonText)) delete jsonText[k];
  Object.assign(form, JSON.parse(JSON.stringify(props.asset.data || {})));
  for (const f of allFields.value) {
    if (['object', 'array', 'json', 'string[]'].includes(f.type) && !isListField(f)) jsonText[f.key] = JSON.stringify(form[f.key] ?? (f.type === 'array' ? [] : {}), null, 2);
    if (isListField(f) && !Array.isArray(form[f.key])) form[f.key] = [];
  }
  nameConflict.value = false;
  saveError.value = '';
  open.value = displayGroups.value.filter((g) => g.quick).map((g) => g.name);
}
reset();
watch(() => props.asset.id, reset);
watch(displayGroups, () => {
  if (!open.value.length) open.value = displayGroups.value.filter((g) => g.quick).map((g) => g.name);
});

function touch() { /* 触发校验重算 */ }

const errors = computed(() => {
  const e = {};
  for (const f of allFields.value) {
    if (f.pair && !f.pairLead) continue;
    if (f.readonly) continue;
    const v = form[f.key];
    if (f.pairLead) {
      const a = form[f.key], b = form[f.pair];
      if (typeof a === 'number' && typeof b === 'number' && a > b) { e[f.key] = '下限不能大于上限'; e[f.pair] = '上限不能小于下限'; }
      continue;
    }
    if (f.required && (v === undefined || v === null || String(v).trim() === '')) e[f.key] = '必填';
    if ((f.type === 'int' || f.type === 'float') && v !== undefined && v !== null && v !== '') {
      if (typeof v !== 'number' || !Number.isFinite(v)) e[f.key] = '必须是数字';
      else if (v > 2147483647) e[f.key] = '超出 32 位上限 2147483647';
      else if (f.min !== undefined && v < f.min) e[f.key] = `不能小于 ${f.min}`;
      else if (f.max !== undefined && v > f.max) e[f.key] = `不能大于 ${f.max}`;
    }
    if (f.unique && v && nameConflict.value) e[f.key] = '与同类资产重名';
  }
  return e;
});
const err = (k) => errors.value[k] || '';

let nameTimer = null;
watch(() => form[editor.value.name_field || 'display_name'], (nv) => {
  if (!editor.value.name_field) return;
  clearTimeout(nameTimer);
  nameTimer = setTimeout(async () => {
    if (!nv) { nameConflict.value = false; return; }
    try {
      const r = await api(`/assets/check-name?category=${encodeURIComponent(props.asset.category)}&name=${encodeURIComponent(nv)}&exclude_id=${encodeURIComponent(props.asset.id)}`);
      nameConflict.value = !!r.exists;
    } catch { /* 忽略 */ }
  }, 300);
});

async function save() {
  saveError.value = '';
  if (Object.keys(errors.value).length) { saveError.value = '有字段校验未通过，请先修正'; return; }
  const data = JSON.parse(JSON.stringify(form));
  for (const [k, t] of Object.entries(jsonText)) {
    try { data[k] = JSON.parse(t); } catch { saveError.value = `${k} 不是合法 JSON`; return; }
  }
  const keyField = editor.value.key_field;
  const newKey = data[keyField];
  const body = { data };
  if (newKey !== undefined && String(newKey) !== props.asset.biz_key) body.biz_key = String(newKey);
  saving.value = true;
  try {
    const r = await api(`/assets/${props.asset.id}`, { method: 'PUT', body });
    ElMessage.success('已保存到库（草稿）');
    emit('saved', r);
  } catch (e) {
    if (body.biz_key && /引用/.test(e.message || '')) {
      try {
        await ElMessageBox.confirm(`${e.message}。是否同步更新全部引用？`, '改编号影响引用', { type: 'warning', confirmButtonText: '同步更新', cancelButtonText: '取消' });
        const r = await api(`/assets/${props.asset.id}`, { method: 'PUT', body: { ...body, cascade: true } });
        ElMessage.success('已改名并级联更新引用（草稿）');
        emit('saved', r);
        return;
      } catch { saveError.value = '已取消改名'; return; }
    }
    saveError.value = e.message;
  } finally { saving.value = false; }
}
</script>

<style scoped>
.grp-title { font-weight: 600; }
.pair { display: flex; align-items: center; gap: 8px; }
.dash { color: #909399; }
.hint { color: #a8abb2; font-size: 11px; line-height: 16px; }
.unmapped { margin: 8px 0; padding: 8px; background: #fafafa; border-radius: 6px; }
.unmapped-title { font-size: 12px; color: #909399; margin-bottom: 4px; }
.actions { display: flex; gap: 10px; align-items: center; margin-top: 12px; }
.mono :deep(textarea) { font-family: Consolas, monospace; font-size: 12px; }
.list-edit { width: 100%; }
.list-row { display: flex; align-items: center; gap: 6px; margin-bottom: 4px; }
</style>
