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
      <div class="hint" style="margin-top: 8px">点击任务名称跳到任务弹窗（并在任务连线图中定位）；任务弹窗的 NPC 页签也可跳回本 NPC，双向入口保留。</div>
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

      <div class="block-title">地图位置示意（按真实 map_id / grid）</div>
      <div v-if="npcMap && gridPoint" class="npc-grid-card">
        <div class="grid-head">
          <span class="grid-map-name">{{ npcMap.title }}（{{ npcMap.biz_key }}）</span>
          <el-button link type="primary" size="small" @click="jumpMap">跳转到地图弹窗 →</el-button>
        </div>
        <div class="grid-canvas" role="button" tabindex="0" title="点击跳转到地图弹窗" @click="jumpMap" @keyup.enter="jumpMap">
          <svg
            class="npc-grid-svg"
            :viewBox="`0 0 ${gridW} ${gridH}`"
            preserveAspectRatio="none"
            :aria-label="`地图 ${npcMap.biz_key} 网格 ${gridW}×${gridH}，NPC 坐标 ${fmtGrid(d.grid)}`"
          >
            <rect x="0" y="0" :width="gridW" :height="gridH" class="grid-bg" />
            <line v-for="x in gridLinesX" :key="'gx-' + x" :x1="x" y1="0" :x2="x" :y2="gridH" class="grid-line" />
            <line v-for="y in gridLinesY" :key="'gy-' + y" x1="0" :y1="y" :x2="gridW" :y2="y" class="grid-line" />
            <line :x1="gridPoint.x - markerRadius * 2" :y1="gridPoint.y" :x2="gridPoint.x + markerRadius * 2" :y2="gridPoint.y" class="grid-cross" />
            <line :x1="gridPoint.x" :y1="gridPoint.y - markerRadius * 2" :x2="gridPoint.x" :y2="gridPoint.y + markerRadius * 2" class="grid-cross" />
            <circle :cx="gridPoint.x" :cy="gridPoint.y" :r="markerRadius" class="grid-marker" />
          </svg>
        </div>
        <div class="grid-meta">
          <span>地图尺寸：{{ gridW }} × {{ gridH }}</span>
          <span>NPC 坐标：{{ fmtGrid(d.grid) }}（{{ gridPoint.px }}% / {{ gridPoint.py }}%）</span>
          <span v-if="d.facing">朝向：{{ d.facing }}</span>
        </div>
        <div class="hint">网格只按地图资产真实 grid_w / grid_h 与 NPC grid 定位；点击网格或右上角按钮跳转地图弹窗（?detail=map:{{ npcMap.biz_key }}）。</div>
      </div>
      <div v-else class="grid-fallback">
        <div class="mono">map_id：{{ d.map_id || '—' }} / grid：{{ fmtGrid(d.grid) }}</div>
        <div class="hint">
          {{ npcMap
            ? '地图资产缺少有效 grid_w / grid_h（或 NPC grid 缺失），仅显示文本字段，不绘制示意坐标。'
            : '未匹配到 map 分类资产（map_id 无对应地图），仅显示文本字段，不伪造坐标。' }}
        </div>
      </div>

      <div class="block-title">服务清单（services）</div>
      <el-table v-if="(data.services || []).length" :data="data.services" size="small">
        <el-table-column label="类型" prop="type" width="150" />
        <el-table-column label="配置">
          <template #default="{ row }"><span class="mono">{{ JSON.stringify(row) }}</span></template>
        </el-table-column>
      </el-table>
      <div v-else class="hint">无服务配置</div>
    </template>
  </div>
</template>

<script setup>
// NpcDetailPanel — NPC 大弹窗页签：概览 / 台词（dialog_lines + DialogueEntriesEditor 条件台词）/ 相关任务 / 位置。
// P2（AB-PLAN-27 / I-3）：位置页按真实 map_id/grid 与匹配地图资产的 grid_w/grid_h 绘简化 SVG 网格并可跳地图弹窗；
// 无匹配或缺少真实网格尺寸时只显示文本，不伪造坐标。
import { computed, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { api } from '../../api.js';
import DialogueEntriesEditor from '../DialogueEntriesEditor.vue';
import { npcGridPoint, findNpcMap } from '../../lib/questGraph.js';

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
  ? { id: props.data.asset_id, data: d.value, updated_at: (props.assets && (props.assets.rev || props.assets.updated_at)) || '' }
  : null);

const npcMap = computed(() => findNpcMap(props.assets && props.assets.maps, d.value.map_id));
const gridPoint = computed(() => {
  const m = npcMap.value;
  if (!m) return null;
  return npcGridPoint(d.value.grid, m.grid_w, m.grid_h);
});
const gridW = computed(() => (gridPoint.value ? gridPoint.value.gridW : 0));
const gridH = computed(() => (gridPoint.value ? gridPoint.value.gridH : 0));
const gridLinesX = computed(() => {
  const w = gridW.value;
  if (!w) return [];
  return Array.from({ length: 9 }, (_, i) => Number(((i + 1) * w / 10).toFixed(2)));
});
const gridLinesY = computed(() => {
  const h = gridH.value;
  if (!h) return [];
  return Array.from({ length: 9 }, (_, i) => Number(((i + 1) * h / 10).toFixed(2)));
});
const markerRadius = computed(() => {
  const w = gridW.value;
  const h = gridH.value;
  if (!w || !h) return 0;
  return Number(Math.max(2, Math.min(w, h) / 36).toFixed(2));
});

function hydrate() {
  lines.value = Array.isArray(d.value.dialog_lines) ? [...d.value.dialog_lines] : [];
}
watch(() => [props.uid, props.data?.asset_id, props.assets?.updated_at, props.assets?.rev], hydrate, { immediate: true });
watch(lines, () => emit('dirty', true), { deep: true });

function fmtGrid(v) {
  return Array.isArray(v) ? `[${v.join(', ')}]` : (v === undefined || v === null ? '—' : String(v));
}

function jumpMap() {
  if (!npcMap.value) return;
  emit('open', { kind: 'map', biz_key: npcMap.value.biz_key });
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
.npc-grid-card { border: 1px solid var(--border); border-radius: 8px; padding: 10px; background: var(--bg-secondary); }
.grid-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 8px; }
.grid-map-name { font-weight: 600; font-size: 13px; }
.grid-canvas { cursor: pointer; border: 1px solid var(--border); border-radius: 6px; overflow: hidden; background: #0f172a; }
.npc-grid-svg { display: block; width: 100%; height: 260px; }
.grid-bg { fill: #0f172a; }
.grid-line { stroke: #334155; stroke-width: 0.5; vector-effect: non-scaling-stroke; }
.grid-cross { stroke: #f59e0b; stroke-width: 1.2; vector-effect: non-scaling-stroke; }
.grid-marker { fill: #f59e0b; stroke: #fff7ed; stroke-width: 1; vector-effect: non-scaling-stroke; }
.grid-meta { display: flex; gap: 14px; flex-wrap: wrap; font-size: 12px; color: var(--text-primary); margin-top: 8px; }
.grid-fallback { border: 1px dashed var(--border); border-radius: 8px; padding: 10px; background: var(--bg-secondary); }
</style>
