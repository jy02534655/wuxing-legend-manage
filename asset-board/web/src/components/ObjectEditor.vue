<template>
  <div class="obj-editor">
    <el-alert
      v-if="isReadOnly"
      class="ro-alert"
      type="warning"
      :closable="false"
      show-icon
      :title="`只读分类：${roReason}`"
      description="只读分类不提供保存入口，本编辑器不会发出任何写请求（PUT / POST）。"
    />
    <el-alert v-if="saveError" :title="saveError" type="error" :closable="false" show-icon style="margin-bottom: 8px" />

    <el-collapse v-model="open">
      <el-collapse-item v-for="grp in displayGroups" :key="grp.name" :name="grp.name">
        <template #title>
          <span class="grp-title" :title="uiGroupHint(grp)">{{ uiGroupLabel(grp) }}</span>
          <el-tag v-if="grp.quick" size="small" type="success" style="margin-left: 8px">常改</el-tag>
          <el-tag v-else size="small" type="info" style="margin-left: 8px">{{ grp.fields.length }} 项</el-tag>
        </template>
        <el-form label-width="150px" size="small" :disabled="isReadOnly">
          <div class="field-grid">
          <template v-for="f in grp.fields" :key="f.key">
            <el-form-item v-if="f.pairLead" class="fi-pair" :error="err(f.key) || err(f.pair)" :title="uiHint(f.key)">
              <template #label>
                <span class="field-label">{{ fieldMainLabel(f.key) }} / {{ fieldMainLabel(f.pair) }}</span>
                <span class="field-key">{{ f.key }} / {{ f.pair }}</span>
              </template>
              <div class="pair">
                <el-input-number v-model="form[f.key]" :controls="false" :min="f.min" :max="f.max" @change="touch" />
                <span class="dash">–</span>
                <el-input-number v-model="form[f.pair]" :controls="false" :min="pairField(f.pair).min" :max="pairField(f.pair).max" @change="touch" />
              </div>
              <div class="hint">{{ f.mir3 }} / {{ pairField(f.pair).mir3 }} · {{ f.hint || '下限 ≤ 上限' }}</div>
            </el-form-item>
            <el-form-item v-else-if="!f.pair" :class="{ 'fi-wide': isWideField(f) }" :error="err(f.key)" :title="uiHint(f.key)">
              <template #label>
                <span class="field-label">{{ fieldMainLabel(f.key, f.label) }}</span>
                <span class="field-key">{{ f.key }}</span>
              </template>
              <el-input v-if="f.readonly" :model-value="form[f.key]" disabled />
              <el-select v-else-if="f.type === 'enum'" v-model="form[f.key]" clearable filterable style="width: 100%" @change="touch">
                <el-option v-for="o in f.options || []" :key="o" :label="o" :value="o" />
              </el-select>
              <el-input-number v-else-if="f.type === 'int' || f.type === 'float'" v-model="form[f.key]" :controls="false" :min="f.min" :max="f.max" class="fi-num" @change="touch" />
              <el-switch v-else-if="f.type === 'bool'" v-model="form[f.key]" @change="touch" />
              <el-input v-else-if="f.type === 'text'" v-model="form[f.key]" type="textarea" :rows="3" @input="touch" />
              <el-input v-else-if="f.multiline" v-model="form[f.key]" type="textarea" :rows="2" @input="touch" />
              <div v-else-if="isListField(f)" class="list-edit">
                <div v-for="(_, i) in form[f.key]" :key="i" class="list-row">
                  <el-input v-model="form[f.key][i]" size="small" @input="touch" />
                  <el-button link type="danger" size="small" @click="form[f.key].splice(i, 1)">删除</el-button>
                </div>
                <el-button link type="primary" size="small" @click="form[f.key].push('')">+ 添加一行</el-button>
              </div>
              <!-- 任务目标：kind / target_id / required / optional -->
              <div v-else-if="f.widget === 'objectives'" class="sub-edit">
                <div v-for="(o, i) in form[f.key]" :key="i" class="sub-row">
                  <el-select v-model="o.kind" size="small" style="width: 108px" @change="touch">
                    <el-option v-for="k in OBJ_KINDS" :key="k" :label="k" :value="k" />
                  </el-select>
                  <el-input v-model="o.target_id" size="small" placeholder="目标 id / 刷怪 kind" style="width: 170px" @input="touch" />
                  <el-input-number v-model="o.required" size="small" :controls="false" :min="0" style="width: 66px" @change="touch" />
                  <el-checkbox v-model="o.optional" size="small">可选</el-checkbox>
                  <el-button link type="danger" size="small" @click="form[f.key].splice(i, 1)">删除</el-button>
                </div>
                <el-button link type="primary" size="small" @click="addObjective(f.key)">+ 添加目标</el-button>
              </div>
              <!-- 任务奖励：gold / xp / items[] -->
              <div v-else-if="f.widget === 'rewards'" class="sub-edit">
                <div class="sub-row">
                  <span class="sub-lbl">金币</span>
                  <el-input-number v-model="form[f.key].gold" size="small" :controls="false" :min="0" style="width: 100px" @change="touch" />
                  <span class="sub-lbl">经验</span>
                  <el-input-number v-model="form[f.key].xp" size="small" :controls="false" :min="0" style="width: 100px" @change="touch" />
                </div>
                <div v-for="(it, i) in form[f.key].items" :key="i" class="sub-row">
                  <span class="sub-lbl">物品</span>
                  <el-input v-model="it.item_id" size="small" placeholder="物品 id，如 health_potion" style="width: 200px" @input="touch" />
                  <span class="sub-lbl">数量</span>
                  <el-input-number v-model="it.count" size="small" :controls="false" :min="1" style="width: 70px" @change="touch" />
                  <el-button link type="danger" size="small" @click="form[f.key].items.splice(i, 1)">删除</el-button>
                </div>
                <el-button link type="primary" size="small" @click="addRewardItem(f.key)">+ 添加奖励物品</el-button>
              </div>
              <!-- 卡牌效果：stat / base / is_percent / scale_with_level -->
              <div v-else-if="f.widget === 'effects'" class="sub-edit">
                <div v-for="(e, i) in form[f.key]" :key="i" class="sub-row">
                  <el-input v-model="e.stat" size="small" placeholder="stat，如 max_dc" style="width: 150px" @input="touch" />
                  <el-input-number v-model="e.base" size="small" :controls="false" style="width: 76px" @change="touch" />
                  <el-checkbox v-model="e.is_percent" size="small">百分比</el-checkbox>
                  <el-checkbox v-model="e.scale_with_level" size="small">随等级</el-checkbox>
                  <el-button link type="danger" size="small" @click="form[f.key].splice(i, 1)">删除</el-button>
                </div>
                <el-button link type="primary" size="small" @click="addEffect(f.key)">+ 添加效果</el-button>
              </div>
              <!-- 前置任务：任务 id 列表 -->
              <div v-else-if="f.widget === 'prereq'" class="list-edit">
                <div v-for="(_, i) in form[f.key]" :key="i" class="list-row">
                  <el-input v-model="form[f.key][i]" size="small" placeholder="前置任务 id" @input="touch" />
                  <el-button link type="danger" size="small" @click="form[f.key].splice(i, 1)">删除</el-button>
                </div>
                <el-button link type="primary" size="small" @click="form[f.key].push('')">+ 添加前置</el-button>
              </div>
              <div v-else-if="f.widget === 'dialogue_entries'" class="hint">条件台词由下方「条件台词（dialogue_entries）」专用子表编辑，此处不重复修改。</div>
              <el-input v-else-if="['object', 'array', 'json', 'string[]'].includes(f.type)" v-model="jsonText[f.key]" type="textarea" :rows="5" class="mono" />
              <el-input v-else v-model="form[f.key]" :disabled="!!f.required && f.key === editor.key_field" @input="touch" />
              <div class="hint" v-if="f.mir3">{{ f.mir3 }}<span v-if="f.hint"> · {{ f.hint }}</span></div>
            </el-form-item>
          </template>
          </div>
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
      <!-- 只读兜底：readOnly 时不渲染保存按钮，save() 也会直接拦截不发写请求 -->
      <el-button v-if="!isReadOnly" type="primary" :loading="saving" @click="save">保存（草稿）</el-button>
      <span class="hint">{{ isReadOnly ? '只读分类：已隐藏保存入口，不会发出写请求' : '保存后到「系统 → 发布回写」确认 diff 再写回源文件' }}</span>
    </div>
  </div>
</template>

<script setup>
import { computed, reactive, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api } from '../api.js';
import { saveWithRename, SAVED, CANCELLED } from '../lib/renameFlow.js';
import { filterVisibleFields } from '../lib/panelFields.js';
import { groupOf, hasLabel, hintOf, labelOf } from '../lib/fieldLabels.js';

const props = defineProps({
  asset: { type: Object, required: true },
  // 可选：只显示白名单字段（玩家可见属性）；不传 = 全部字段
  visibleFields: { type: Array, default: null },
  // 只读兜底（AB-PLAN-31）：只读分类不渲染保存按钮、表单禁用、save() 直接拦截不发写请求
  readOnly: { type: Boolean, default: false },
  readOnlyReason: { type: String, default: '' },
});
const emit = defineEmits(['saved', 'dirty']);

// 只读判定：显式 readOnly 优先；资产自带 read_only 字段（后端新增时）同样生效
const isReadOnly = computed(() => props.readOnly === true || !!(props.asset && props.asset.read_only === true));
const roReason = computed(() => props.readOnlyReason || (props.asset && props.asset.read_only_reason) || '该分类为只读浏览（未开放写回），仅可查看字段');

const form = reactive({});
const jsonText = reactive({});
const saving = ref(false);
const saveError = ref('');
const nameConflict = ref(false);
const open = ref([]);

const editor = computed(() => props.asset.editor || { groups: [], unmapped: [], key_field: 'id', quick: [] });
const allFields = computed(() => editor.value.groups.flatMap((g) => g.fields));
const fieldOf = (k) => allFields.value.find((f) => f.key === k) || {};
const pairField = (k) => fieldOf(k);
// AC-2：字段中文主标签（已知 key 用 fieldLabels 字典；未知 key 沿用后端 schema 标签或原样返回），英文 key 作副标题/tooltip
const fieldCat = () => (props.asset && props.asset.category) || '';
const fieldMainLabel = (k, fallbackLabel) => (hasLabel(k, fieldCat()) ? labelOf(k, fieldCat()) : (fallbackLabel || k));
const uiHint = (k) => hintOf(k, fieldCat());
const uiGroupLabel = (grp) => {
  if (grp.name === '只读') return '只读字段（只读）';
  const first = grp.fields && grp.fields[0];
  return first && hasLabel(first.key, fieldCat()) ? `${groupOf(first.key, fieldCat())}（${grp.name}）` : grp.name;
};
const uiGroupHint = (grp) => (grp.fields && grp.fields[0] ? uiHint(grp.fields[0].key) : '');

// 分组：只读字段单独归到「只读」；「常改」组排在最前并默认展开
const displayGroups = computed(() => {
  const quick = new Set(editor.value.quick || []);
  const ro = [];
  const out = [];
  for (const g of editor.value.groups) {
    const visible = props.visibleFields && props.visibleFields.length
      ? filterVisibleFields(g.fields, props.visibleFields)
      : g.fields;
    const fields = visible.filter((f) => (f.readonly ? (ro.push(f), false) : true));
    if (fields.length) out.push({ name: g.name, quick: quick.has(g.name), fields });
  }
  out.sort((a, b) => (b.quick ? 1 : 0) - (a.quick ? 1 : 0));
  if (ro.length) out.push({ name: '只读', quick: false, fields: ro });
  return out;
});

// 字符串数组（如 NPC 台词 dialog_lines、商店 stock_template）用逐行编辑，而不是整块 JSON
const isStrList = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string');
const isListField = (f) => !f.widget && (f.type === 'array' || f.type === 'string[]') && (isStrList(form[f.key]) || form[f.key] === undefined || form[f.key] === null);
// 宽字段：多行文本 / 对象 / 数组 / 列表 / 专用控件 → 占满两列
const isWideField = (f) => {
  if (!f) return false;
  if (f.type === 'text' || f.multiline) return true;
  if (['object', 'array', 'json', 'string[]'].includes(f.type)) return true;
  if (f.widget) return true;
  if (isListField(f)) return true;
  return false;
};
const isWidgetField = (f) => !!f.widget;

const OBJ_KINDS = ['kill', 'collect', 'talk', 'explore', 'learn_skill', 'skill_train', 'equip_count'];
function addObjective(key) { if (!Array.isArray(form[key])) form[key] = []; form[key].push({ kind: 'kill', target_id: '', required: 1, optional: false }); }
function addRewardItem(key) { if (!form[key] || typeof form[key] !== 'object') form[key] = {}; if (!Array.isArray(form[key].items)) form[key].items = []; form[key].items.push({ item_id: '', count: 1 }); }
function addEffect(key) { if (!Array.isArray(form[key])) form[key] = []; form[key].push({ stat: '', base: 0, is_percent: false, scale_with_level: false }); }

function reset() {
  for (const k of Object.keys(form)) delete form[k];
  for (const k of Object.keys(jsonText)) delete jsonText[k];
  Object.assign(form, JSON.parse(JSON.stringify(props.asset.data || {})));
  for (const f of allFields.value) {
    if (['object', 'array', 'json', 'string[]'].includes(f.type) && !isListField(f) && !isWidgetField(f)) jsonText[f.key] = JSON.stringify(form[f.key] ?? (f.type === 'array' ? [] : {}), null, 2);
    if (isListField(f) && !Array.isArray(form[f.key])) form[f.key] = [];
    // 结构化子编辑器：保证数组 / 对象形态，缺省补空
    if (f.widget === 'objectives' || f.widget === 'effects' || f.widget === 'prereq') { if (!Array.isArray(form[f.key])) form[f.key] = []; }
    if (f.widget === 'rewards') {
      if (!form[f.key] || typeof form[f.key] !== 'object' || Array.isArray(form[f.key])) form[f.key] = {};
      if (!Array.isArray(form[f.key].items)) form[f.key].items = [];
      if (form[f.key].gold === undefined) form[f.key].gold = 0;
      if (form[f.key].xp === undefined) form[f.key].xp = 0;
    }
  }
  nameConflict.value = false;
  saveError.value = '';
  open.value = displayGroups.value.filter((g) => g.quick).map((g) => g.name);
  emit('dirty', false);
}
reset();
// 任何一次保存（updated_at 变化）都重新 hydrate，避免旧表单把专用子表刚保存的字段覆盖回去
watch(() => `${props.asset.id}|${props.asset.updated_at || ''}`, reset);
watch(displayGroups, () => {
  if (!open.value.length) open.value = displayGroups.value.filter((g) => g.quick).map((g) => g.name);
});

function touch() {
  // 触发校验重算 + 通知父级有未保存修改（关闭确认用）
  emit('dirty', true);
}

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
    if (isReadOnly.value || !nv) { nameConflict.value = false; return; }
    try {
      const r = await api(`/assets/check-name?category=${encodeURIComponent(props.asset.category)}&name=${encodeURIComponent(nv)}&exclude_id=${encodeURIComponent(props.asset.id)}`);
      nameConflict.value = !!r.exists;
    } catch { /* 忽略 */ }
  }, 300);
});

async function save() {
  saveError.value = '';
  // 只读兜底：即使有调用方绕过按钮，也不发写请求
  if (isReadOnly.value) { ElMessage.warning(roReason.value); return; }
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
    // 区分「用户取消」与「接口失败」：接口失败必须显示服务端返回的真实错误（AB-015）
    const res = await saveWithRename({
      api,
      confirm: (msg) => ElMessageBox.confirm(`${msg}。是否同步更新全部引用？`, '改编号影响引用', { type: 'warning', confirmButtonText: '同步更新', cancelButtonText: '取消' }),
      assetId: props.asset.id,
      body,
    });
    if (res.outcome === SAVED) {
      ElMessage.success(res.cascaded ? '已改名并级联更新引用（草稿）' : '已保存到库（草稿）');
      emit('dirty', false);
      emit('saved', res.asset);
    } else if (res.outcome === CANCELLED) {
      saveError.value = res.message || '已取消改名';
    } else {
      saveError.value = res.message || '保存失败';
    }
  } finally { saving.value = false; }
}
</script>

<style scoped>
.grp-title { font-weight: 600; }
.field-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: 20px; }
.field-grid > .el-form-item { margin-bottom: 14px; min-width: 0; }
.field-grid > .el-form-item.fi-wide, .field-grid > .el-form-item.fi-pair { grid-column: 1 / -1; }
.obj-editor :deep(.el-form-item__label) { display: flex; flex-direction: column; align-items: flex-start; justify-content: flex-start; line-height: 1.25; }
.fi-num { width: 100%; max-width: 240px; }
.field-label { display: block; font-weight: 500; line-height: 16px; }
.field-key { display: block; color: var(--text-secondary); font-size: 11px; font-weight: 400; line-height: 14px; font-family: Consolas, monospace; }
.pair { display: flex; align-items: center; gap: 8px; }
.dash { color: var(--text-secondary); }
.hint { color: var(--text-secondary); font-size: 11px; line-height: 16px; }
.unmapped { margin: 8px 0; padding: 8px; background: var(--bg-tertiary); border-radius: 6px; }
.unmapped-title { font-size: 12px; color: var(--text-secondary); margin-bottom: 4px; }
.actions { display: flex; gap: 10px; align-items: center; margin-top: 12px; }
.ro-alert { margin-bottom: 8px; }
.mono :deep(textarea) { font-family: Consolas, monospace; font-size: 12px; }
.list-edit { width: 100%; }
.list-row { display: flex; align-items: center; gap: 6px; margin-bottom: 4px; }
.sub-edit { width: 100%; }
.sub-row { display: flex; align-items: center; gap: 6px; margin-bottom: 4px; flex-wrap: wrap; }
.sub-lbl { color: var(--text-secondary); font-size: 12px; }
</style>
