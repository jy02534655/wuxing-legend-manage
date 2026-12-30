<template>
  <el-card shadow="never" class="dlg-card">
    <template #header>
      <div class="hd">
        <span>条件台词（dialogue_entries）<span class="sub">{{ rows.length }} 条 · priority 越大越先命中，同优先级按配置顺序</span></span>
        <div>
          <el-button link type="primary" size="small" @click="addEntry">+ 添加台词</el-button>
          <el-button type="primary" size="small" :loading="saving" @click="save">保存（草稿）</el-button>
        </div>
      </div>
    </template>

    <el-alert v-if="errorMsg" :title="errorMsg" type="error" :closable="false" show-icon style="margin-bottom: 8px" />

    <div v-for="(r, ri) in rows" :key="ri" class="entry">
      <div class="entry-head">
        <el-input v-model="r.id" size="small" style="width: 140px" placeholder="id（可选）" />
        <span class="lbl">优先级</span>
        <el-input-number v-model="r.priority" :controls="false" size="small" style="width: 90px" />
        <el-button link type="danger" size="small" @click="rows.splice(ri, 1)">删除条目</el-button>
      </div>
      <el-input v-model="r.text" type="textarea" :rows="2" maxlength="60" show-word-limit placeholder="命中时显示的台词（≤60 字）" />
      <div class="cond-row">
        <span class="lbl">最低等级</span>
        <el-input-number v-model="r.min_level" :controls="false" :min="0" size="small" style="width: 86px" />
        <span class="lbl">任务</span>
        <el-select v-model="r.quest_id" size="small" filterable clearable allow-create default-first-option placeholder="不限 / 选择任务" style="width: 190px">
          <el-option v-for="q in quests" :key="q.id" :label="q.label" :value="q.id" />
        </el-select>
        <span class="lbl">任务状态</span>
        <el-select v-model="r.quest_status" size="small" clearable placeholder="任意" style="width: 120px">
          <el-option v-for="s in statuses" :key="s" :label="s" :value="s" />
        </el-select>
        <span class="lbl">flags_all</span>
        <el-input v-model="r.flags_all" size="small" style="width: 130px" placeholder="逗号分隔" />
        <span class="lbl">flags_none</span>
        <el-input v-model="r.flags_none" size="small" style="width: 130px" placeholder="逗号分隔" />
      </div>
    </div>
    <el-empty v-if="!rows.length" :image-size="52" description="没有条件台词；未命中时回退 dialog_lines / default_dialog_text" />
    <div class="hint">保存后到「系统 → 发布回写」确认 diff 再写回 npcs.json；条件台词命中时优先于 dialog_lines 轮换。</div>
  </el-card>
</template>

<script setup>
import { ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { api } from '../api.js';
import {
  DIALOGUE_QUEST_STATUSES, newDialogueEntry, hydrateDialogueEntries,
  buildDialogueEntries, validateDialogueRows,
} from '../lib/dialogueEntries.js';

const props = defineProps({ asset: { type: Object, required: true } });
const emit = defineEmits(['changed']);

const rows = ref([]);
const quests = ref([]);
const saving = ref(false);
const errorMsg = ref('');
const statuses = DIALOGUE_QUEST_STATUSES;

function hydrate() {
  const d = props.asset && props.asset.data ? props.asset.data : {};
  rows.value = hydrateDialogueEntries(d.dialogue_entries);
  errorMsg.value = '';
}
function addEntry() { rows.value.push(newDialogueEntry()); }

async function save() {
  errorMsg.value = '';
  const errs = validateDialogueRows(rows.value);
  if (errs.length) { errorMsg.value = errs[0].message; return; }
  const entries = buildDialogueEntries(rows.value);
  saving.value = true;
  try {
    const body = { data: { ...(props.asset.data || {}), dialogue_entries: entries } };
    await api(`/assets/${props.asset.id}`, { method: 'PUT', body });
    ElMessage.success('已保存到库（草稿）');
    emit('changed');
  } catch (e) {
    errorMsg.value = e.message || '保存失败';
    ElMessage.error(errorMsg.value);
  } finally {
    saving.value = false;
  }
}

watch(() => `${props.asset && props.asset.id}|${props.asset && props.asset.updated_at}`, hydrate, { immediate: true });

// 任务下拉：可选已有任务，也允许手填（allow-create），最终以后端引用存在性校验为准
api('/assets?category=quest&limit=500').then((d) => {
  quests.value = (d.items || []).map((a) => ({ id: a.biz_key, label: `${a.name}（${a.biz_key}）` }));
}).catch(() => {});
</script>

<style scoped>
.dlg-card { margin-bottom: 12px; }
.hd { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.sub { color: var(--text-secondary); font-size: 12px; font-weight: 400; margin-left: 4px; }
.entry { border: 1px solid var(--border); border-radius: 6px; padding: 8px 10px; margin-bottom: 10px; }
.entry-head { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-bottom: 6px; }
.cond-row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-top: 6px; }
.lbl { color: var(--text-secondary); font-size: 12px; }
.hint { color: var(--text-secondary); font-size: 12px; margin-top: 6px; }
</style>
