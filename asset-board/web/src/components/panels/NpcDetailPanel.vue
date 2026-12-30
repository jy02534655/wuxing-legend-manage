<template>
  <div class="detail-panel">
    <!-- 概览 -->
    <template v-if="tab === 'overview'">
      <el-descriptions :column="2" border size="small">
        <el-descriptions-item label="NPC ID">{{ d.npc_id || uid }}</el-descriptions-item>
        <el-descriptions-item label="显示名">{{ d.display_name || '—' }}</el-descriptions-item>
        <el-descriptions-item label="地图">{{ d.map_id || '—' }}</el-descriptions-item>
        <el-descriptions-item label="坐标">{{ fmtGrid(d.grid) }}</el-descriptions-item>
        <el-descriptions-item label="分类">{{ d.category ?? '—' }}</el-descriptions-item>
        <el-descriptions-item label="外观皮肤">{{ d.skin || '—' }}</el-descriptions-item>
        <el-descriptions-item label="交互提示">{{ d.interact_hint || '—' }}</el-descriptions-item>
        <el-descriptions-item label="地标">{{ d.landmark || '—' }}</el-descriptions-item>
        <el-descriptions-item label="默认台词" :span="2">{{ d.default_dialog_text || '—' }}</el-descriptions-item>
        <el-descriptions-item label="头像" :span="2">{{ d.npc_image || '未配置' }}</el-descriptions-item>
      </el-descriptions>
      <div class="block-title">普通台词（dialog_lines · {{ (d.dialog_lines || []).length }} 条）</div>
      <ol v-if="(d.dialog_lines || []).length" class="lines">
        <li v-for="(line, i) in d.dialog_lines" :key="i">{{ line }}</li>
      </ol>
      <div v-else class="hint">无 dialog_lines</div>
    </template>

    <!-- 台词 + 条件台词 -->
    <template v-else-if="tab === 'dialogue'">
      <el-card shadow="never" class="mb">
        <template #header>
          <div class="hd">
            <span>普通台词（dialog_lines）</span>
            <el-button type="primary" size="small" :loading="saving" @click="saveLines">保存台词（草稿）</el-button>
          </div>
        </template>
        <div v-for="(line, i) in lines" :key="i" class="line-row">
          <el-input v-model="lines[i]" size="small" placeholder="台词内容" />
          <el-button link type="danger" size="small" @click="lines.splice(i, 1)">删</el-button>
        </div>
        <el-button link type="primary" size="small" @click="lines.push('')">+ 添加普通台词</el-button>
      </el-card>
      <DialogueEntriesEditor
        v-if="editorAsset"
        :asset="editorAsset"
        @changed="$emit('saved', { kind: 'dialogue_entries', asset_id: data.asset_id })"
      />
    </template>

    <!-- 相关任务 -->
    <template v-else-if="tab === 'quests'">
      <el-table v-if="(data.related_quests || []).length" :data="data.related_quests" size="small">
        <el-table-column label="角色" width="110">
          <template #default="{ row }"><el-tag size="small" :type="row.role === 'giver' ? 'primary' : 'success'">{{ row.role === 'giver' ? '发布' : '交付' }}</el-tag></template>
        </el-table-column>
        <el-table-column label="任务" min-width="200">
          <template #default="{ row }"><el-button link type="primary" @click="$emit('open', { kind: 'quest', quest_id: row.quest_id })">{{ row.title || row.quest_id }}</el-button></template>
        </el-table-column>
        <el-table-column label="任务 ID" prop="quest_id" min-width="180" />
      </el-table>
      <el-empty v-else :image-size="56" description="没有关联任务" />
    </template>

    <!-- 位置与服务 -->
    <template v-else-if="tab === 'location'">
      <el-descriptions :column="2" border size="small">
        <el-descriptions-item label="地图 ID">{{ d.map_id || '—' }}</el-descriptions-item>
        <el-descriptions-item label="网格坐标">{{ fmtGrid(d.grid) }}</el-descriptions-item>
        <el-descriptions-item label="服务锚点">{{ fmtGrid(d.service_anchor) }}</el-descriptions-item>
        <el-descriptions-item label="锚点类型">{{ d.anchor_kind || '—' }}</el-descriptions-item>
        <el-descriptions-item label="地标" :span="2">{{ d.landmark || '—' }}</el-descriptions-item>
      </el-descriptions>
      <div class="block-title">服务清单（services）</div>
      <el-table v-if="(data.services || []).length" :data="data.services" size="small">
        <el-table-column label="类型" prop="type" width="150" />
        <el-table-column label="配置">
          <template #default="{ row }"><span class="mono">{{ JSON.stringify(row) }}</span></template>
        </el-table-column>
      </el-table>
      <div v-else class="hint">无服务配置</div>
      <div class="hint" style="margin-top: 8px">位置以 map_id + grid 文本展示；网格可视化属 P2。</div>
    </template>
  </div>
</template>

<script setup>
// NpcDetailPanel — NPC 大弹窗页签：概览 / 台词（dialog_lines + DialogueEntriesEditor 条件台词）/ 相关任务 / 位置。
import { computed, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { api } from '../../api.js';
import DialogueEntriesEditor from '../DialogueEntriesEditor.vue';

const props = defineProps({
  uid: { type: String, default: '' },
  data: { type: Object, required: true },
  assets: { type: Object, default: null },
  tab: { type: String, default: 'overview' },
});
const emit = defineEmits(['open', 'saved', 'dirty']);

const saving = ref(false);
const lines = ref([]);
const d = computed(() => (props.data && props.data.data) || {});
const editorAsset = computed(() => (props.data && props.data.asset_id)
  ? { id: props.data.asset_id, data: d.value, updated_at: (props.assets && props.assets.updated_at) || '' }
  : null);

function hydrate() {
  lines.value = Array.isArray(d.value.dialog_lines) ? [...d.value.dialog_lines] : [];
}
watch(() => [props.uid, props.data?.asset_id, props.assets?.updated_at], hydrate, { immediate: true });
watch(lines, () => emit('dirty', true), { deep: true });

function fmtGrid(v) {
  return Array.isArray(v) ? `[${v.join(', ')}]` : (v === undefined || v === null ? '—' : String(v));
}

async function saveLines() {
  if (!props.data?.asset_id) { ElMessage.warning('未找到 NPC 资产 ID'); return; }
  const next = { ...d.value, dialog_lines: lines.value.map(String) };
  saving.value = true;
  try {
    await api(`/assets/${props.data.asset_id}`, { method: 'PUT', body: { data: next } });
    emit('saved', { kind: 'dialog_lines', asset_id: props.data.asset_id, updated_at: String(Date.now()) });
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
.mb { margin-bottom: 12px; }
.hd { display: flex; justify-content: space-between; align-items: center; }
.block-title { font-weight: 600; font-size: 13px; margin: 12px 0 6px; }
.lines { margin: 0; padding-left: 20px; font-size: 13px; line-height: 1.8; }
.line-row { display: flex; gap: 6px; align-items: center; margin-bottom: 6px; }
.hint { color: var(--text-secondary); font-size: 12px; }
.mono { font-family: Consolas, monospace; font-size: 12px; }
</style>
