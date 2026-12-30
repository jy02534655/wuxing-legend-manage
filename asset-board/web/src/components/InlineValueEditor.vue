<template>
  <span class="inline-value" :class="{ 'is-editing': editing }" @dblclick.stop="startEdit" :title="editing ? '' : hint">
    <template v-if="editing">
      <el-input
        ref="inputRef"
        v-model="draft"
        size="small"
        class="inline-input"
        :disabled="saving"
        @keyup.enter.stop.prevent="commit"
        @keyup.esc.stop.prevent="cancel"
        @blur="onBlur"
      />
    </template>
    <template v-else>
      <span class="inline-display">{{ displayValue }}</span>
      <span v-if="error" class="inline-error" role="alert">{{ error }}</span>
    </template>
  </span>
</template>

<script setup>
// InlineValueEditor — 会话 AS（AB-PLAN-63 / A169）：列表常用数值双击行内改值
// 只写草稿（PUT /api/assets/:id），绝不触发发布；只读分类零入口；ESC / 非法值不落盘。
import { computed, nextTick, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { api } from '../api.js';
import { buildInlinePatch, isInlineEditBlocked, inlineFieldSpec } from '../lib/inlineEdit.js';

const props = defineProps({
  row: { type: Object, required: true },
  field: { type: String, required: true },
  label: { type: String, default: '' },
  readOnly: { type: Boolean, default: false },
  readOnlyReason: { type: String, default: '' },
  // 由 ItemList 动态传入的 /api/categories/:key/editor 元数据（read_only 权威口径）
  editorMeta: { type: Object, default: null },
  // 分类级数值上限覆盖（如演示层 max_stack 上限 99999）
  spec: { type: Object, default: null },
});
const emit = defineEmits(['saved']);

const editing = ref(false);
const draft = ref('');
const saving = ref(false);
const error = ref('');
const inputRef = ref(null);

const spec = computed(() => inlineFieldSpec(props.field));
const ro = computed(() => {
  if (props.readOnly) return { blocked: true, reason: props.readOnlyReason || '该分类为只读浏览（未开放写回）' };
  return isInlineEditBlocked(props.editorMeta);
});
const hint = computed(() => {
  if (ro.value.blocked) return ro.value.reason;
  const label = props.label || spec.value?.label || props.field;
  return `双击修改「${label}」（只写草稿，需去发布）`;
});
const displayValue = computed(() => {
  const d = props.row?.data && typeof props.row.data === 'object' ? props.row.data : props.row;
  const v = d && Object.prototype.hasOwnProperty.call(d, props.field) ? d[props.field] : undefined;
  return v === undefined || v === null || v === '' ? '—' : String(v);
});

function startEdit() {
  if (ro.value.blocked || saving.value) return;
  if (!props.row?.asset_id) {
    error.value = '该行没有可编辑的资产 ID';
    ElMessage.error(error.value);
    return;
  }
  error.value = '';
  draft.value = displayValue.value === '—' ? '' : displayValue.value;
  editing.value = true;
  nextTick(() => inputRef.value?.focus?.());
}

function cancel() {
  editing.value = false;
  draft.value = '';
  error.value = '';
}

function onBlur() {
  if (!editing.value || saving.value) return;
  // 失焦按 Enter 同口径提交；非法值显示中文报错并退出编辑态（不落盘）
  commit();
}

async function commit() {
  if (!editing.value || saving.value) return;
  const built = buildInlinePatch(props.row, props.field, draft.value, {
    readOnly: ro.value.blocked,
    readOnlyReason: ro.value.reason,
    spec: props.spec || undefined,
  });
  if (!built.ok) {
    error.value = built.error;
    ElMessage.error(built.error);
    editing.value = false;
    draft.value = '';
    return;
  }
  saving.value = true;
  try {
    const current = props.row.data && typeof props.row.data === 'object' ? props.row.data : {};
    // 严格只 PUT 既有 /api/assets/:id 写草稿，绝不调用 /api/publish 或 /api/publish/diff
    const saved = await api('/assets/' + encodeURIComponent(props.row.asset_id), {
      method: 'PUT',
      body: { data: { ...current, ...built.patch }, status: 'draft' },
    });
    editing.value = false;
    draft.value = '';
    error.value = '';
    ElMessage.success('已入草稿，待去发布（不会自动发布）');
    emit('saved', { assetId: saved?.id || props.row.asset_id, field: props.field, patch: built.patch, asset: saved });
  } catch (e) {
    error.value = e?.message || '保存草稿失败';
    ElMessage.error(error.value);
    editing.value = false;
    draft.value = '';
  } finally {
    saving.value = false;
  }
}
</script>

<style scoped>
.inline-value { display: inline-flex; align-items: center; gap: 4px; max-width: 100%; }
.inline-value:not(.is-editing) { cursor: text; }
.inline-display { font-variant-numeric: tabular-nums; }
.inline-input { width: 92px; }
.inline-error { color: var(--el-color-danger, #f56c6c); font-size: 11px; }
</style>
