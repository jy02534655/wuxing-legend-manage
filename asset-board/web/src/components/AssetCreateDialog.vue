<template>
  <el-dialog v-model="visible" :title="title" width="760px" destroy-on-close>
    <div v-if="loading" class="hint">加载字段定义…</div>
    <template v-else>
      <el-alert
        v-if="isReadOnly"
        :title="`只读分类：${readOnlyReason}`"
        description="只读分类（read_only=true）不允许新建；提交已禁用，不会发出 POST /api/assets 请求。"
        type="warning"
        :closable="false"
        show-icon
        style="margin-bottom: 10px"
      />
      <el-form label-width="150px" size="small" :disabled="isReadOnly">
        <el-form-item
          v-for="f in fields"
          :key="f.key"
          :label="f.pairLead ? f.label + ' / ' + pairLabel(f) : f.label"
          :error="errors[f.key]"
        >
          <div v-if="f.pairLead" class="pair">
            <el-input-number v-model="form[f.key]" :controls="false" style="width: 44%" />
            <span class="dash">–</span>
            <el-input-number v-model="form[f.pair]" :controls="false" style="width: 44%" />
          </div>
          <el-select v-else-if="f.type === 'enum'" v-model="form[f.key]" clearable filterable style="width: 100%">
            <el-option v-for="o in f.options || []" :key="o" :label="o" :value="o" />
          </el-select>
          <el-input-number v-else-if="f.type === 'int' || f.type === 'float'" v-model="form[f.key]" :controls="false" style="width: 100%" />
          <el-switch v-else-if="f.type === 'bool'" v-model="form[f.key]" />
          <el-input v-else-if="f.type === 'text'" v-model="form[f.key]" type="textarea" :rows="3" />
          <el-input
            v-else-if="['object', 'array', 'json', 'string[]'].includes(f.type)"
            v-model="jsonText[f.key]"
            type="textarea"
            :rows="4"
            class="mono"
          />
          <el-input v-else v-model="form[f.key]" />
          <div v-if="f.mir3" class="hint">{{ f.mir3 }}</div>
        </el-form-item>
      </el-form>
    </template>
    <div v-if="saveError" class="err">{{ saveError }}</div>
    <template #footer>
      <el-button @click="visible = false">取消</el-button>
      <el-button type="primary" :loading="saving" :disabled="isReadOnly" @click="save">创建（草稿）</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { computed, reactive, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { api } from '../api.js';
import { buildCreateBody, editableFields, initialForm, validateForm } from '../lib/assetForm.js';

const props = defineProps({
  category: { type: String, required: true },
  modelValue: { type: Boolean, default: false },
});
const emit = defineEmits(['update:modelValue', 'created']);

const visible = computed({
  get: () => props.modelValue,
  set: (v) => emit('update:modelValue', v),
});
const editor = ref(null);
const loading = ref(false);
const saving = ref(false);
const saveError = ref('');
const form = reactive({});
const jsonText = reactive({});

const fields = computed(() => (editor.value ? editableFields(editor.value) : []));
const errors = computed(() => (editor.value ? validateForm(editor.value, form) : {}));
// 只读兜底（AB-PLAN-31）：read_only=true 的分类禁止提交（按钮禁用 + save() 拦截）
const isReadOnly = computed(() => !!(editor.value && editor.value.read_only === true));
const readOnlyReason = computed(() => {
  if (!isReadOnly.value) return '';
  return String((editor.value && editor.value.read_only_reason) || '该分类为只读浏览（未开放写回），不能新建');
});
const title = computed(() => (isReadOnly.value ? '只读分类 · ' : '新建 ') + ((editor.value && editor.value.title) || props.category));
const fieldOf = (k) => fields.value.find((x) => x.key === k) || {};
const pairLabel = (f) => fieldOf(f.pair).label || f.pair;

async function loadEditor() {
  loading.value = true;
  saveError.value = '';
  editor.value = null;
  for (const k of Object.keys(form)) delete form[k];
  for (const k of Object.keys(jsonText)) delete jsonText[k];
  try {
    editor.value = await api('/categories/' + encodeURIComponent(props.category) + '/editor');
    Object.assign(form, initialForm(editor.value));
    for (const f of fields.value) {
      if (['object', 'array', 'json', 'string[]'].includes(f.type)) {
        jsonText[f.key] = JSON.stringify(form[f.key] ?? (f.type === 'array' ? [] : {}), null, 2);
      }
    }
  } catch (e) {
    saveError.value = e.message;
  } finally {
    loading.value = false;
  }
}

async function save() {
  saveError.value = '';
  // 只读兜底：不发出 POST /api/assets
  if (isReadOnly.value) { saveError.value = readOnlyReason.value; return; }
  if (Object.keys(errors.value).length) { saveError.value = '有字段未填或不合规，请先修正'; return; }
  const data = Object.assign({}, form);
  for (const [k, t] of Object.entries(jsonText)) {
    try { data[k] = JSON.parse(t); } catch { saveError.value = k + ' 不是合法 JSON'; return; }
  }
  const body = buildCreateBody(props.category, editor.value, data);
  saving.value = true;
  try {
    const created = await api('/assets', { method: 'POST', body });
    ElMessage.success('已创建（草稿）：' + created.biz_key);
    visible.value = false;
    emit('created', created);
  } catch (e) {
    saveError.value = e.message;
  } finally {
    saving.value = false;
  }
}

watch(() => props.modelValue, (v) => { if (v) loadEditor(); });
</script>

<style scoped>
.hint { font-size: 12px; color: var(--text-secondary); margin-top: 2px; }
.err { color: var(--danger); font-size: 13px; margin-top: 8px; }
.pair { display: flex; align-items: center; gap: 8px; width: 100%; }
.dash { color: var(--text-secondary); }
.mono :deep(textarea) { font-family: Consolas, monospace; font-size: 12px; }
</style>
