<template>
  <div class="detail-panel">
    <!-- 概览 -->
    <template v-if="tab === 'overview'">
      <div class="form-grid">
        <div class="field"><label>任务 ID（quest_id）</label><el-input :model-value="d.quest_id || uid" disabled /></div>
        <div class="field"><label>标题（title_key）</label><el-input v-model="d.title_key" placeholder="任务标题" /></div>
        <div class="field"><label>类型（quest_type）</label><el-input-number v-model="d.quest_type" :controls="false" style="width: 100%" /></div>
        <div class="field"><label>最低等级</label><el-input-number v-model="d.min_level" :controls="false" :min="0" style="width: 100%" /></div>
        <div class="field"><label>最高等级</label><el-input-number v-model="d.max_level" :controls="false" :min="0" style="width: 100%" /></div>
        <div class="field"><label>章节（chapter · int）</label><el-input-number v-model="d.chapter" :controls="false" style="width: 100%" /></div>
        <div class="field"><label>追踪文本键（tracking_text_key）</label><el-input v-model="d.tracking_text_key" placeholder="选填" /></div>
      </div>
      <div class="switches">
        <el-checkbox v-model="d.repeatable" @change="markDirty">可重复（repeatable）</el-checkbox>
        <el-checkbox v-model="d.retired" @change="markDirty">停用（retired）</el-checkbox>
      </div>
      <div class="actions">
        <el-button type="primary" :loading="saving" @click="save()">保存草稿</el-button>
        <el-button @click="$emit('copy')">复制为新任务</el-button>
        <span class="hint">保存只改库内草稿；写回 quests.json 请到「系统 → 发布回写」确认 diff。</span>
      </div>
    </template>

    <!-- 三段台词：并排对照 + 空段提示 -->
    <template v-else-if="tab === 'dialogue'">
      <div class="dialogue-title">三段台词并排对照（接取 / 进行中 / 完成）</div>
      <div class="dialogue-grid">
        <div class="dialogue-block">
          <label>接取台词（accept_text）<span v-if="!segEmpty(d.accept_text)" class="seg-ok">已填写</span><span v-else class="seg-empty">空段</span></label>
          <el-input v-model="d.accept_text" type="textarea" :rows="6" placeholder="接取任务时显示的文本" />
          <div v-if="segEmpty(d.accept_text)" class="empty-hint">未填写：接取任务时该段台词为空</div>
        </div>
        <div class="dialogue-block">
          <label>进行中台词（progress_text）<span v-if="!segEmpty(d.progress_text)" class="seg-ok">已填写</span><span v-else class="seg-empty">空段</span></label>
          <el-input v-model="d.progress_text" type="textarea" :rows="6" placeholder="进行中提示；支持 {n} 等占位符" />
          <div v-if="segEmpty(d.progress_text)" class="empty-hint">未填写：任务进行中不会显示追踪提示</div>
        </div>
        <div class="dialogue-block">
          <label>完成台词（completed_text）<span v-if="!segEmpty(d.completed_text)" class="seg-ok">已填写</span><span v-else class="seg-empty">空段</span></label>
          <el-input v-model="d.completed_text" type="textarea" :rows="6" placeholder="交付完成时显示的文本" />
          <div v-if="segEmpty(d.completed_text)" class="empty-hint">未填写：交付完成时该段台词为空</div>
        </div>
      </div>
      <div class="actions">
        <el-button type="primary" :loading="saving" @click="save()">保存三段台词</el-button>
        <span class="hint">三段并排便于对照文案；保存仍走 PUT /api/assets/:id 草稿。</span>
      </div>
    </template>

    <!-- 目标：结构化编辑 -->
    <template v-else-if="tab === 'objectives'">
      <el-table v-if="(d.objectives || []).length" :data="d.objectives" size="small">
        <el-table-column label="类型" width="140">
          <template #default="{ row }">
            <el-select v-model="row.kind" size="small" @change="markDirty">
              <el-option v-for="k in OBJ_KINDS" :key="k" :label="k" :value="k" />
            </el-select>
          </template>
        </el-table-column>
        <el-table-column label="目标（target_id）" min-width="170">
          <template #default="{ row }"><el-input v-model="row.target_id" size="small" placeholder="目标 id / 刷怪 kind" /></template>
        </el-table-column>
        <el-table-column label="数量" width="100">
          <template #default="{ row }"><el-input-number v-model="row.required" size="small" :controls="false" :min="0" style="width: 100%" /></template>
        </el-table-column>
        <el-table-column label="可选" width="70">
          <template #default="{ row }"><el-checkbox v-model="row.optional" size="small" /></template>
        </el-table-column>
        <el-table-column label="地图（map_id）" width="150">
          <template #default="{ row }"><el-input v-model="row.map_id" size="small" placeholder="可选，如 town" /></template>
        </el-table-column>
        <el-table-column label="操作" width="70">
          <template #default="{ $index }">
            <el-button link type="danger" size="small" @click="removeObjective($index)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-empty v-else :image-size="56" description="没有目标条目" />
      <div style="margin-top: 8px">
        <el-button link type="primary" size="small" @click="addObjective">+ 添加目标</el-button>
      </div>
      <div v-if="(d.fail_conditions || []).length" class="hint" style="margin-top: 8px">失败条件：{{ JSON.stringify(d.fail_conditions) }}</div>
      <div class="actions">
        <el-button type="primary" :loading="saving" @click="save()">保存目标</el-button>
        <span class="hint">目标结构：kind / target_id / required / optional / map_id（空 map_id 不写回）。</span>
      </div>
    </template>

    <!-- 奖励：结构化编辑 -->
    <template v-else-if="tab === 'rewards'">
      <div class="form-grid">
        <div class="field"><label>金币（gold）</label><el-input-number v-model="d.rewards.gold" :controls="false" :min="0" style="width: 100%" /></div>
        <div class="field"><label>经验（xp）</label><el-input-number v-model="d.rewards.xp" :controls="false" :min="0" style="width: 100%" /></div>
      </div>
      <div class="block-title">物品奖励（rewards.items）</div>
      <el-table v-if="(d.rewards.items || []).length" :data="d.rewards.items" size="small">
        <el-table-column label="物品 ID（item_id）" min-width="200">
          <template #default="{ row }"><el-input v-model="row.item_id" size="small" placeholder="如 health_potion" /></template>
        </el-table-column>
        <el-table-column label="数量（count）" width="130">
          <template #default="{ row }"><el-input-number v-model="row.count" size="small" :controls="false" :min="1" style="width: 100%" /></template>
        </el-table-column>
        <el-table-column label="操作" width="80">
          <template #default="{ $index }">
            <el-button link type="danger" size="small" @click="removeRewardItem($index)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
      <div v-else class="hint">无物品奖励</div>
      <div style="margin-top: 8px">
        <el-button link type="primary" size="small" @click="addRewardItem">+ 添加奖励物品</el-button>
      </div>
      <div class="actions">
        <el-button type="primary" :loading="saving" @click="save()">保存奖励</el-button>
        <span class="hint">保存只改库内草稿，不绕过发布 diff 链路。</span>
      </div>
    </template>

    <!-- NPC -->
    <template v-else-if="tab === 'npc'">
      <el-descriptions :column="1" border size="small">
        <el-descriptions-item label="发布 NPC（giver_npc）">
          <el-button v-if="d.giver_npc && npcName(d.giver_npc)" link type="primary" @click="$emit('open', { kind: 'npc', biz_key: d.giver_npc })">{{ npcName(d.giver_npc) }}（{{ d.giver_npc }}）</el-button>
          <span v-else-if="d.giver_npc" class="err">未找到 NPC：{{ d.giver_npc }}</span>
          <span v-else class="hint">未配置</span>
        </el-descriptions-item>
        <el-descriptions-item label="交付 NPC（turn_in_npc）">
          <el-button v-if="d.turn_in_npc && npcName(d.turn_in_npc)" link type="primary" @click="$emit('open', { kind: 'npc', biz_key: d.turn_in_npc })">{{ npcName(d.turn_in_npc) }}（{{ d.turn_in_npc }}）</el-button>
          <span v-else-if="d.turn_in_npc" class="err">未找到 NPC：{{ d.turn_in_npc }}</span>
          <span v-else class="hint">未配置</span>
        </el-descriptions-item>
      </el-descriptions>
      <div class="hint" style="margin-top: 8px">点击已存在的 NPC 名称可跳转 NPC 弹窗；标红的 ID 在 npc 资产中不存在（如 npc_board / npc_guard）。</div>
    </template>

    <!-- 前置后续：多选编辑 + 自引用/成环前端拦截 -->
    <template v-else-if="tab === 'refs'">
      <div class="ref-block">
        <div class="ref-title">前置任务（prerequisites · 多选可编辑）</div>
        <el-select
          v-model="d.prerequisites"
          multiple
          filterable
          allow-create
          default-first-option
          placeholder="无前置（起始任务）"
          style="width: 100%"
          @change="markDirty"
        >
          <el-option v-for="q in prereqOptions" :key="q.biz_key" :label="`${q.title || q.biz_key}（${q.biz_key}）`" :value="q.biz_key" />
        </el-select>
        <el-alert v-if="prereqError" :title="prereqError" type="error" :closable="false" show-icon class="prereq-alert" />
        <div v-if="prereqList.length" class="tags">
          <el-button v-for="p in prereqList" :key="p" link type="primary" @click="$emit('open', { kind: 'quest', key: p })">{{ p }}</el-button>
        </div>
        <span v-else class="hint">无（起始任务）</span>
      </div>
      <div class="ref-block">
        <div class="ref-title">后续任务（dependents · 自动推导）</div>
        <div v-if="dependentsList.length" class="tags">
          <el-button v-for="p in dependentsList" :key="p" link type="primary" @click="$emit('open', { kind: 'quest', key: p })">{{ p }}</el-button>
        </div>
        <span v-else class="hint">无</span>
      </div>
      <div class="actions">
        <el-button type="primary" :loading="saving" :disabled="!!prereqError" @click="save()">保存前置关系</el-button>
        <span class="hint">自引用或成环会由前端直接拦截，后端 routes/assets.js 也有同样校验。</span>
      </div>
      <div v-if="(issues || []).length" class="issues">
        <el-alert v-for="(it, i) in issues" :key="i" :title="it.message" :type="it.code === 'cycle' ? 'error' : 'warning'" :closable="false" show-icon />
      </div>
    </template>
  </div>
</template>

<script setup>
// QuestDetailPanel — 任务大弹窗页签面板：概览/三段台词并排对照/目标/奖励/NPC/前置后续。
// P2（AB-PLAN-27 / I-2）：三段台词并排+空段提示、目标/奖励结构化编辑、前置多选自引用/成环前端拦截、复制向导入口；
// 保存草稿仍只走 PUT /api/assets/:id，不绕过发布链路。
import { computed, nextTick, reactive, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { api } from '../../api.js';

const OBJ_KINDS = ['kill', 'collect', 'talk', 'explore', 'learn_skill', 'skill_train', 'equip_count'];

const props = defineProps({
  uid: { type: String, default: '' },
  data: { type: Object, required: true },
  assets: { type: Object, default: null },
  tab: { type: String, default: 'overview' },
});
const emit = defineEmits(['open', 'saved', 'dirty', 'copy']);

const saving = ref(false);
let hydrating = false;
const d = reactive({
  quest_id: '', title_key: '', quest_type: 0, min_level: null, max_level: null,
  chapter: '', desc_key: '', tracking_text_key: '', repeatable: false, retired: false,
  accept_text: '', progress_text: '', completed_text: '',
  giver_npc: '', turn_in_npc: '', objectives: [], rewards: { gold: 0, xp: 0, items: [] },
  prerequisites: [],
});
const assetId = computed(() => props.data?.asset_id || props.data?.asset?.id || '');
const currentKey = computed(() => String(d.quest_id || props.uid || ''));
const prereqList = computed(() => (Array.isArray(d.prerequisites) ? d.prerequisites : [])
  .map((p) => String(p ?? '').trim()).filter(Boolean));
const issues = computed(() => (props.assets && props.assets.issues) || []);
const npcNames = computed(() => (props.assets && props.assets.npcNames) || {});

const allQuests = computed(() => {
  const list = Array.isArray(props.assets && props.assets.quests) ? props.assets.quests : [];
  if (!currentKey.value) return list;
  if (list.some((q) => String(q.biz_key ?? q.quest_id ?? '') === currentKey.value)) return list;
  return [...list, {
    biz_key: currentKey.value,
    title: d.title_key || props.data?.title || currentKey.value,
    prerequisites: [...prereqList.value],
  }];
});
const prereqOptions = computed(() => allQuests.value.filter((q) => String(q.biz_key ?? q.quest_id ?? '') !== currentKey.value));

// 前置成环/自引用前端校验（与后端 routes/assets.js::questPrereqErrors 同口径）
const prereqError = computed(() => {
  const key = currentKey.value;
  const pres = prereqList.value;
  if (!key) return '';
  if (pres.includes(key)) return `任务不能把自己设为前置（自引用）：${key}`;
  const graph = new Map();
  for (const q of allQuests.value) {
    const k = String(q.biz_key ?? q.quest_id ?? '');
    if (!k) continue;
    graph.set(k, Array.isArray(q.prerequisites) ? q.prerequisites.map(String) : []);
  }
  graph.set(key, pres);
  const seen = new Set();
  const stack = [...pres];
  while (stack.length) {
    const k = stack.pop();
    if (k === key) return `前置关系将形成循环（成环），请调整前置任务：${[...new Set(pres)].join('、')} → ${key}`;
    if (seen.has(k)) continue;
    seen.add(k);
    for (const p of (graph.get(k) || [])) stack.push(p);
  }
  return '';
});

const dependentsList = computed(() => {
  const key = currentKey.value;
  const set = new Set();
  for (const p of (Array.isArray(props.data?.dependents) ? props.data.dependents : [])) set.add(String(p));
  if (key) {
    for (const q of allQuests.value) {
      const k = String(q.biz_key ?? q.quest_id ?? '');
      if (!k || k === key) continue;
      const pres = Array.isArray(q.prerequisites) ? q.prerequisites.map(String) : [];
      if (pres.includes(key)) set.add(k);
    }
  }
  return [...set].sort((a, b) => a.localeCompare(b, 'zh-CN'));
});

function segEmpty(v) {
  return !String(v ?? '').trim();
}

function hydrate() {
  hydrating = true;
  const raw = (props.data && props.data.asset && props.data.asset.data) || (props.data && props.data.data) || {};
  const rewards = raw.rewards && typeof raw.rewards === 'object' ? raw.rewards : {};
  Object.assign(d, {
    quest_id: raw.quest_id ?? props.data?.biz_key ?? '',
    title_key: raw.title_key ?? props.data?.title ?? '',
    quest_type: raw.quest_type ?? 0,
    min_level: raw.min_level ?? null,
    max_level: raw.max_level ?? null,
    chapter: raw.chapter ?? '',
    desc_key: raw.desc_key ?? '',
    tracking_text_key: raw.tracking_text_key ?? '',
    repeatable: !!raw.repeatable,
    retired: !!raw.retired,
    accept_text: raw.accept_text ?? '',
    progress_text: raw.progress_text ?? '',
    completed_text: raw.completed_text ?? '',
    giver_npc: raw.giver_npc ?? '',
    turn_in_npc: raw.turn_in_npc ?? '',
    objectives: Array.isArray(raw.objectives) ? JSON.parse(JSON.stringify(raw.objectives)) : [],
    prerequisites: Array.isArray(raw.prerequisites) ? raw.prerequisites.map(String) : [],
    rewards: {
      gold: rewards.gold ?? 0,
      xp: rewards.xp ?? 0,
      items: Array.isArray(rewards.items) ? JSON.parse(JSON.stringify(rewards.items)) : [],
    },
  });
  emit('dirty', false);
  nextTick(() => { hydrating = false; });
}
watch(() => [props.uid, props.data?.asset?.updated_at, props.data?.asset_id], hydrate, { immediate: true });

function markDirty() { emit('dirty', true); }
watch(d, () => { if (!hydrating) emit('dirty', true); }, { deep: true });

function npcName(id) {
  const v = npcNames.value && npcNames.value[String(id)];
  return v || '';
}

function addObjective() {
  if (!Array.isArray(d.objectives)) d.objectives = [];
  d.objectives.push({ kind: 'kill', target_id: '', required: 1, optional: false, map_id: '' });
  markDirty();
}
function removeObjective(i) {
  if (Array.isArray(d.objectives)) d.objectives.splice(i, 1);
  markDirty();
}
function addRewardItem() {
  if (!d.rewards || typeof d.rewards !== 'object') d.rewards = { gold: 0, xp: 0, items: [] };
  if (!Array.isArray(d.rewards.items)) d.rewards.items = [];
  d.rewards.items.push({ item_id: '', count: 1 });
  markDirty();
}
function removeRewardItem(i) {
  if (d.rewards && Array.isArray(d.rewards.items)) d.rewards.items.splice(i, 1);
  markDirty();
}

function cleanObjectives() {
  return (Array.isArray(d.objectives) ? d.objectives : []).map((o) => {
    const out = {
      kind: String(o.kind ?? 'kill'),
      target_id: String(o.target_id ?? '').trim(),
      required: Number(o.required ?? 0),
      optional: !!o.optional,
    };
    const mapId = String(o.map_id ?? '').trim();
    if (mapId) out.map_id = mapId;
    return out;
  });
}
function cleanRewardItems() {
  const items = Array.isArray(d.rewards?.items) ? d.rewards.items : [];
  return items
    .map((it) => ({ item_id: String(it.item_id ?? '').trim(), count: Number(it.count ?? 1) }))
    .filter((it) => it.item_id);
}

async function save() {
  if (!assetId.value) { ElMessage.warning('未找到该任务的资产 ID'); return; }
  if (prereqError.value) { ElMessage.error(prereqError.value); return; }
  const raw = (props.data && props.data.asset && props.data.asset.data) || {};
  const cleanPrereqs = [...new Set(prereqList.value)];
  const next = {
    ...raw,
    ...{
      title_key: d.title_key,
      quest_type: Number(d.quest_type ?? 0),
      min_level: d.min_level === '' || d.min_level === null ? undefined : Number(d.min_level),
      max_level: d.max_level === '' || d.max_level === null ? undefined : Number(d.max_level),
      chapter: d.chapter === '' || d.chapter === null || d.chapter === undefined ? undefined : Number(d.chapter),
      desc_key: d.desc_key || undefined,
      tracking_text_key: d.tracking_text_key || undefined,
      repeatable: !!d.repeatable,
      retired: !!d.retired,
      accept_text: d.accept_text,
      progress_text: d.progress_text,
      completed_text: d.completed_text,
      prerequisites: cleanPrereqs,
      objectives: cleanObjectives(),
      rewards: { gold: Number(d.rewards.gold ?? 0), xp: Number(d.rewards.xp ?? 0), items: cleanRewardItems() },
    },
  };
  // 去掉 undefined，保持源文件字段形态
  for (const [k, v] of Object.entries(next)) if (v === undefined) delete next[k];
  saving.value = true;
  try {
    const updated = await api(`/assets/${assetId.value}`, { method: 'PUT', body: { data: next } });
    emit('saved', { asset_id: assetId.value, data: next, asset: updated });
    emit('dirty', false);
    ElMessage.success('已保存草稿');
  } catch (e) {
    ElMessage.error(e.message || '保存失败');
  } finally {
    saving.value = false;
  }
}
</script>

<style scoped>
.detail-panel { padding: 2px 2px 14px; }
.form-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 10px 14px; }
.field { display: flex; flex-direction: column; gap: 4px; }
.field label, .dialogue-block label, .ref-title { color: var(--text-secondary); font-size: 12px; }
.switches { display: flex; gap: 18px; margin-top: 12px; }
.actions { display: flex; align-items: center; gap: 10px; margin-top: 14px; flex-wrap: wrap; }
.hint { color: var(--text-secondary); font-size: 12px; }
.err { color: var(--danger); font-size: 12px; font-weight: 600; }
.dialogue-title { font-size: 13px; font-weight: 600; margin-bottom: 8px; }
.dialogue-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.dialogue-block { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.dialogue-block label { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.seg-ok { color: var(--success, #16a34a); font-size: 11px; }
.seg-empty { color: var(--warning); font-size: 11px; }
.empty-hint { color: var(--warning); font-size: 12px; padding: 2px 6px; border-left: 2px solid var(--warning); background: var(--bg-tertiary); border-radius: 3px; }
.block-title { font-weight: 600; font-size: 13px; margin: 12px 0 6px; }
.ref-block { margin-bottom: 12px; }
.tags { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 4px; }
.issues { display: flex; flex-direction: column; gap: 6px; margin-top: 10px; }
.prereq-alert { margin-top: 6px; }
@media (max-width: 960px) { .dialogue-grid { grid-template-columns: 1fr; } }
</style>
