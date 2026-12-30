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
        <div class="field"><label>章节（chapter）</label><el-input v-model="d.chapter" placeholder="选填" /></div>
        <div class="field"><label>描述键（desc_key）</label><el-input v-model="d.desc_key" placeholder="选填" /></div>
        <div class="field"><label>追踪文本键（tracking_text_key）</label><el-input v-model="d.tracking_text_key" placeholder="选填" /></div>
      </div>
      <div class="switches">
        <el-checkbox v-model="d.repeatable" @change="markDirty">可重复（repeatable）</el-checkbox>
        <el-checkbox v-model="d.retired" @change="markDirty">停用（retired）</el-checkbox>
      </div>
      <div class="actions">
        <el-button type="primary" :loading="saving" @click="save()">保存草稿</el-button>
        <span class="hint">保存只改库内草稿；写回 quests.json 请到「系统 → 发布回写」确认 diff。</span>
      </div>
    </template>

    <!-- 三段台词 -->
    <template v-else-if="tab === 'dialogue'">
      <div class="dialogue-block">
        <label>接取台词（accept_text）</label>
        <el-input v-model="d.accept_text" type="textarea" :rows="3" placeholder="接取任务时显示的文本" />
      </div>
      <div class="dialogue-block">
        <label>进行中台词（progress_text）</label>
        <el-input v-model="d.progress_text" type="textarea" :rows="3" placeholder="进行中提示；支持 {n} 等占位符" />
      </div>
      <div class="dialogue-block">
        <label>完成台词（completed_text）</label>
        <el-input v-model="d.completed_text" type="textarea" :rows="3" placeholder="交付完成时显示的文本" />
      </div>
      <div class="actions">
        <el-button type="primary" :loading="saving" @click="save()">保存三段台词</el-button>
      </div>
    </template>

    <!-- 目标 -->
    <template v-else-if="tab === 'objectives'">
      <el-table v-if="(d.objectives || []).length" :data="d.objectives" size="small">
        <el-table-column label="类型" prop="kind" width="110" />
        <el-table-column label="目标" prop="target_id" min-width="160" />
        <el-table-column label="数量" prop="required" width="90" />
        <el-table-column label="可选" width="80">
          <template #default="{ row }">{{ row.optional ? '是' : '否' }}</template>
        </el-table-column>
        <el-table-column label="地图" prop="map_id" width="140" />
      </el-table>
      <el-empty v-else :image-size="56" description="没有目标条目" />
      <div v-if="(d.fail_conditions || []).length" class="hint" style="margin-top: 8px">失败条件：{{ JSON.stringify(d.fail_conditions) }}</div>
    </template>

    <!-- 奖励 -->
    <template v-else-if="tab === 'rewards'">
      <div class="form-grid">
        <div class="field"><label>金币（gold）</label><el-input-number v-model="d.rewards.gold" :controls="false" style="width: 100%" /></div>
        <div class="field"><label>经验（xp）</label><el-input-number v-model="d.rewards.xp" :controls="false" style="width: 100%" /></div>
      </div>
      <el-table v-if="(d.rewards.items || []).length" :data="d.rewards.items" size="small" style="margin-top: 10px">
        <el-table-column label="物品 ID" prop="item_id" min-width="180" />
        <el-table-column label="数量" prop="count" width="100" />
      </el-table>
      <div v-else class="hint">无物品奖励</div>
      <div class="actions"><el-button type="primary" :loading="saving" @click="save()">保存奖励</el-button></div>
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

    <!-- 前置后续 -->
    <template v-else-if="tab === 'refs'">
      <div class="ref-block">
        <div class="ref-title">前置任务（prerequisites）</div>
        <div v-if="(prerequisites || []).length" class="tags">
          <el-button v-for="p in prerequisites" :key="p" link type="primary" @click="$emit('open', { kind: 'quest', key: p })">{{ p }}</el-button>
        </div>
        <span v-else class="hint">无（起始任务）</span>
      </div>
      <div class="ref-block">
        <div class="ref-title">后续任务（dependents）</div>
        <div v-if="(data.dependents || []).length" class="tags">
          <el-button v-for="p in data.dependents" :key="p" link type="primary" @click="$emit('open', { kind: 'quest', key: p })">{{ p }}</el-button>
        </div>
        <span v-else class="hint">无</span>
      </div>
      <div v-if="(issues || []).length" class="issues">
        <el-alert v-for="(it, i) in issues" :key="i" :title="it.message" :type="it.code === 'cycle' ? 'error' : 'warning'" :closable="false" show-icon />
      </div>
    </template>
  </div>
</template>

<script setup>
// QuestDetailPanel — 任务大弹窗页签面板：概览/三段台词/目标/奖励/NPC/前置后续；保存草稿 PUT /api/assets/:id。
import { computed, nextTick, reactive, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { api } from '../../api.js';

const props = defineProps({
  uid: { type: String, default: '' },
  data: { type: Object, required: true },
  assets: { type: Object, default: null },
  tab: { type: String, default: 'overview' },
});
const emit = defineEmits(['open', 'saved', 'dirty']);

const saving = ref(false);
let hydrating = false;
const d = reactive({
  quest_id: '', title_key: '', quest_type: 0, min_level: null, max_level: null,
  chapter: '', desc_key: '', tracking_text_key: '', repeatable: false, retired: false,
  accept_text: '', progress_text: '', completed_text: '',
  giver_npc: '', turn_in_npc: '', objectives: [], rewards: { gold: 0, xp: 0, items: [] },
});
const assetId = computed(() => props.data?.asset_id || props.data?.asset?.id || '');
const prerequisites = computed(() => (Array.isArray(props.data?.prerequisites) ? props.data.prerequisites : (Array.isArray(d.prerequisites) ? d.prerequisites : [])));
const issues = computed(() => (props.assets && props.assets.issues) || []);
const npcNames = computed(() => (props.assets && props.assets.npcNames) || {});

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
    objectives: Array.isArray(raw.objectives) ? raw.objectives : [],
    prerequisites: Array.isArray(raw.prerequisites) ? raw.prerequisites : [],
    rewards: { gold: rewards.gold ?? 0, xp: rewards.xp ?? 0, items: Array.isArray(rewards.items) ? rewards.items : [] },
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

async function save() {
  if (!assetId.value) { ElMessage.warning('未找到该任务的资产 ID'); return; }
  const raw = (props.data && props.data.asset && props.data.asset.data) || {};
  const next = {
    ...raw,
    ...{
      title_key: d.title_key,
      quest_type: Number(d.quest_type ?? 0),
      min_level: d.min_level === '' || d.min_level === null ? undefined : Number(d.min_level),
      max_level: d.max_level === '' || d.max_level === null ? undefined : Number(d.max_level),
      chapter: d.chapter || undefined,
      desc_key: d.desc_key || undefined,
      tracking_text_key: d.tracking_text_key || undefined,
      repeatable: !!d.repeatable,
      retired: !!d.retired,
      accept_text: d.accept_text,
      progress_text: d.progress_text,
      completed_text: d.completed_text,
      objectives: d.objectives,
      rewards: { gold: Number(d.rewards.gold ?? 0), xp: Number(d.rewards.xp ?? 0), items: d.rewards.items || [] },
    },
  };
  // 去掉 undefined，保持源文件字段形态
  for (const [k, v] of Object.entries(next)) if (v === undefined) delete next[k];
  // 自引用/成环前端校验（与后端 routes/assets.js 一致）
  const key = String(d.quest_id || props.uid || '');
  const pres = Array.isArray(next.prerequisites) ? next.prerequisites.map(String) : [];
  if (pres.includes(key)) { ElMessage.error('任务不能把自己设为前置'); return; }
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
.actions { display: flex; align-items: center; gap: 10px; margin-top: 14px; }
.hint { color: var(--text-secondary); font-size: 12px; }
.err { color: var(--danger); font-size: 12px; font-weight: 600; }
.dialogue-block { margin-bottom: 12px; display: flex; flex-direction: column; gap: 4px; }
.ref-block { margin-bottom: 12px; }
.tags { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 4px; }
.issues { display: flex; flex-direction: column; gap: 6px; margin-top: 10px; }
</style>
