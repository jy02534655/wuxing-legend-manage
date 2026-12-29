<template>
  <div class="sem">
    <div class="preview-row">
      <div class="pv-box">
        <img v-if="previewPath" :src="mediaUrl(previewPath)" :alt="asset.biz_key" class="pv-img" />
        <div v-else class="pv-empty">无图标</div>
      </div>
      <div class="pv-info">
        <div class="pv-name">{{ form.display_name || form.title_key || form.name || asset.biz_key }}</div>
        <div class="pv-sub">{{ asset.category }} · {{ asset.biz_key }}</div>
        <div class="pv-sub" v-if="asset.source_path">{{ asset.source_path }}</div>
        <el-button v-if="previewPath" link type="primary" size="small" @click="$emit('open-media', previewPath)">查看完整素材 →</el-button>
      </div>
    </div>

    <el-alert v-if="saveError" :title="saveError" type="error" :closable="false" show-icon style="margin-bottom: 8px" />

    <el-form label-width="150px" size="small">
      <template v-for="grp in editor.groups" :key="grp.name">
        <el-divider content-position="left">{{ grp.name }}</el-divider>
        <template v-for="f in grp.fields" :key="f.key">
          <!-- 成对上下限：一行两个输入 -->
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
            <el-input v-else v-model="form[f.key]" :disabled="!!f.required && f.key === editor.key_field" @input="touch" />
            <div class="hint" v-if="f.mir3">{{ f.mir3 }}<span v-if="f.hint"> · {{ f.hint }}</span></div>
          </el-form-item>
        </template>
      </template>
    </el-form>

    <div v-if="editor.unmapped && editor.unmapped.length" class="unmapped">
      <div class="unmapped-title">传奇3 字段中源数据没有的（不可编辑，仅说明）</div>
      <el-tag v-for="u in editor.unmapped" :key="u.mir3" type="info" size="small" style="margin: 2px 6px 2px 0">
        {{ u.mir3 }} {{ u.label }}：{{ u.reason }}
      </el-tag>
    </div>

    <div v-if="impact && impact.total" class="impact">
      <div class="impact-title">被引用 {{ impact.total }} 处</div>
      <div class="impact-row">
        <el-tag v-if="impact.drops.length" type="warning" size="small">掉落表 {{ impact.drops.length }}：{{ impact.drops.map((d) => d.table_key).join('、') }}</el-tag>
        <el-tag v-if="impact.shops.length" type="success" size="small">商店 {{ impact.shops.length }}：{{ impact.shops.map((d) => d.biz_key).join('、') }}</el-tag>
        <el-tag v-if="impact.quests.length" type="primary" size="small">任务 {{ impact.quests.length }}：{{ impact.quests.map((d) => d.biz_key).join('、') }}</el-tag>
        <el-tag v-if="impact.spawns.length" size="small">刷怪 {{ impact.spawns.length }}：{{ [...new Set(impact.spawns.map((s) => s.map))].join('、') }}</el-tag>
      </div>
      <div class="hint">改名称不影响引用；改「编号」会触发引用级联（保存时会要求确认）。</div>
    </div>

    <div class="actions">
      <el-button @click="$emit('cancel')">取消</el-button>
      <el-button type="primary" :loading="saving" @click="save">保存（草稿）</el-button>
      <span class="hint">保存后到「发布回写」页确认 diff 再写回源文件</span>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api, mediaUrl } from '../api.js';

const props = defineProps({ asset: { type: Object, required: true } });
const emit = defineEmits(['saved', 'cancel', 'open-media']);

const form = reactive({});
const saving = ref(false);
const saveError = ref('');
const impact = ref(null);
const nameConflict = ref(false);

const editor = computed(() => props.asset.editor || { groups: [], unmapped: [], filters: [], key_field: 'id' });
const previewPath = computed(() => (props.asset.preview && props.asset.preview.path) || '');
const allFields = computed(() => editor.value.groups.flatMap((g) => g.fields));
const fieldOf = (k) => allFields.value.find((f) => f.key === k) || {};
const labelOf = (k) => fieldOf(k).label || k;
const pairField = (k) => fieldOf(k);

function reset() {
  for (const k of Object.keys(form)) delete form[k];
  Object.assign(form, JSON.parse(JSON.stringify(props.asset.data || {})));
}
reset();
watch(() => props.asset.id, () => { reset(); nameConflict.value = false; loadImpact(); });

function touch() { /* 触发响应式重算 */ }

// 实时校验
const errors = computed(() => {
  const e = {};
  for (const f of allFields.value) {
    if (f.pair && !f.pairLead) continue;
    if (f.readonly) continue;
    const v = form[f.key];
    if (f.pairLead) {
      const a = form[f.key], b = form[f.pair];
      if (a !== undefined && a !== null && a !== '' && (a < 0 || a > 2147483647)) e[f.key] = '需在 0–2147483647 之间';
      if (b !== undefined && b !== null && b !== '' && (b < 0 || b > 2147483647)) e[f.pair] = '需在 0–2147483647 之间';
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

async function loadImpact() {
  try { impact.value = await api(`/assets/${props.asset.id}/impact`); } catch { impact.value = null; }
}
onMounted(loadImpact);

async function save() {
  saveError.value = '';
  if (Object.keys(errors.value).length) { saveError.value = '有字段校验未通过，请先修正'; return; }
  const data = JSON.parse(JSON.stringify(form));
  const keyField = editor.value.key_field;
  const newKey = data[keyField];
  const body = { data };
  if (newKey !== undefined && String(newKey) !== props.asset.biz_key) {
    body.biz_key = String(newKey);
  }
  saving.value = true;
  try {
    let r = await api(`/assets/${props.asset.id}`, { method: 'PUT', body });
    emit('saved', r);
    ElMessage.success('已保存到库（草稿）');
  } catch (e) {
    if (body.biz_key && /引用/.test(e.message || '')) {
      try {
        await ElMessageBox.confirm(`${e.message}。是否同步更新全部引用？`, '改编号影响引用', { type: 'warning', confirmButtonText: '同步更新', cancelButtonText: '取消' });
        const r = await api(`/assets/${props.asset.id}`, { method: 'PUT', body: { ...body, cascade: true } });
        emit('saved', r);
        ElMessage.success('已改名并级联更新引用（草稿）');
        saveError.value = '';
        return;
      } catch (e2) { saveError.value = '已取消改名'; return; }
    }
    saveError.value = e.message;
  } finally { saving.value = false; }
}
</script>

<style scoped>
.preview-row { display: flex; gap: 12px; align-items: center; padding: 8px 10px; background: #f5f7fa; border-radius: 6px; margin-bottom: 8px; }
.pv-box { width: 64px; height: 64px; display: flex; align-items: center; justify-content: center; background: #fff; border: 1px solid #e4e7ed; border-radius: 6px; overflow: hidden; }
.pv-img { max-width: 60px; max-height: 60px; image-rendering: pixelated; }
.pv-empty { color: #c0c4cc; font-size: 12px; }
.pv-name { font-weight: 600; font-size: 15px; }
.pv-sub { color: #909399; font-size: 12px; }
.pair { display: flex; align-items: center; gap: 8px; }
.dash { color: #909399; }
.hint { color: #a8abb2; font-size: 11px; line-height: 16px; }
.unmapped { margin: 8px 0; padding: 8px; background: #fafafa; border-radius: 6px; }
.unmapped-title { font-size: 12px; color: #909399; margin-bottom: 4px; }
.impact { margin: 8px 0; padding: 8px; background: #fdf6ec; border-radius: 6px; }
.impact-title { font-size: 12px; color: #b88230; margin-bottom: 4px; font-weight: 600; }
.impact-row { display: flex; flex-wrap: wrap; gap: 6px; }
.actions { display: flex; gap: 10px; align-items: center; margin-top: 12px; }
</style>
