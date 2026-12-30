<template>
  <div v-loading="loading" class="detail-panel">
    <!-- 属性 -->
    <template v-if="tab === 'attrs'">
      <div class="stats-row">
        <el-tag v-for="s in card.stats || []" :key="s.label" size="small" type="info" effect="plain">{{ s.label }}：{{ s.value }}</el-tag>
      </div>
      <template v-if="primaryAsset">
        <div class="section-title">
          <span>{{ sourceLabel }}</span>
          <span class="sub">草稿保存只改库内数据；发布仍需到「系统 → 发布回写」确认 diff</span>
        </div>
        <ObjectEditor
          :key="`primary:${primaryAsset.id}:${primaryAsset.updated_at || ''}`"
          :asset="primaryAsset"
          :visible-fields="primaryVisibleFields"
          @saved="onPrimarySaved"
          @dirty="(v) => setDirty('primary', v)"
        />
      </template>
      <el-empty v-else-if="!loading" :image-size="56" description="主数据资产未找到" />

      <el-collapse v-if="linkedAsset" class="demo-layer">
        <el-collapse-item name="demo">
          <template #title>
            <span class="section-title__inline">演示层（Demo 层补充字段）</span>
            <el-tag size="small" type="info" style="margin-left: 8px">单独保存到 linked asset</el-tag>
          </template>
          <el-alert
            type="warning"
            :closable="false"
            show-icon
            style="margin-bottom: 8px"
            title="演示层字段只写入 Demo 层怪物，不覆盖运行期主数据（original/monsters.json）。"
          />
          <ObjectEditor
            :key="`linked:${linkedAsset.id}:${linkedAsset.updated_at || ''}`"
            :asset="linkedAsset"
            @saved="onLinkedSaved"
            @dirty="(v) => setDirty('linked', v)"
          />
        </el-collapse-item>
      </el-collapse>
    </template>

    <!-- 掉落组 -->
    <template v-else-if="tab === 'drops'">
      <el-card v-if="data.drop_group" shadow="never" class="mb">
        <template #header>
          <span>掉落组摘要 <span class="sub">drop_set #{{ data.drop_group.drop_set }} · {{ (data.drop_group.rows || []).length }} 条</span></span>
        </template>
        <el-table :data="data.drop_group.rows || []" size="small" max-height="280">
          <el-table-column label="Idx" prop="drop_index" width="64" />
          <el-table-column label="物品" min-width="170">
            <template #default="{ row }">
              <span>{{ row.item_id || ('original_' + (row.original_item_id ?? '?')) }}</span>
              <span v-if="row.original_item_id !== undefined && row.original_item_id !== null" class="sub">（#{{ row.original_item_id }}）</span>
            </template>
          </el-table-column>
          <el-table-column label="几率%" prop="chance" width="84" />
          <el-table-column label="数量" prop="amount" width="72" />
          <el-table-column label="启用" width="68">
            <template #default="{ row }">
              <el-tag size="small" :type="row.enabled === false ? 'info' : 'success'">{{ row.enabled === false ? '停用' : '启用' }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column label="部件" width="68">
            <template #default="{ row }">{{ row.part_only ? '仅部件' : '—' }}</template>
          </el-table-column>
        </el-table>
      </el-card>
      <el-alert
        v-else
        type="info"
        :closable="false"
        show-icon
        style="margin-bottom: 10px"
        title="该怪物没有可用的原版掉落组（演示层怪物请使用下方掉落表）。"
      />
      <OriginalDropList
        v-if="primaryAsset && primaryAsset.category === 'original_monster' && monsterId"
        :monster-id="monsterId"
        :monster-name="primaryAsset.name || ''"
        @changed="onChildSaved"
      />
      <DropList v-else-if="primaryAsset" :key="`drop:${primaryAsset.id}`" :asset="primaryAsset" @changed="onChildSaved" />
    </template>

    <!-- 出没地图 -->
    <template v-else-if="tab === 'maps'">
      <div v-if="(data.maps || []).length" class="map-list">
        <el-table :data="data.maps" size="small">
          <el-table-column label="地图" min-width="180">
            <template #default="{ row }">
              <el-button link type="primary" @click="$emit('open', { kind: 'map', assetId: row.asset_id })">{{ row.title || row.map_id }}</el-button>
            </template>
          </el-table-column>
          <el-table-column label="MapId" prop="map_id" width="160" show-overflow-tooltip />
          <el-table-column label="刷怪区" prop="region" min-width="160" show-overflow-tooltip />
        </el-table>
        <div class="hint" style="margin-top: 6px">点击地图名可跳转到地图弹窗查看热点与刷怪区。</div>
      </div>
      <el-empty v-else :image-size="56" description="未在任何地图的刷怪区中找到该怪种" />
    </template>

    <!-- 关联 -->
    <template v-else-if="tab === 'refs'">
      <RefPanel
        v-if="data.asset_id"
        :asset-id="data.asset_id"
        :category="data.primary?.category || ''"
        :refresh="refsTick"
      />
      <div v-if="linkedAsset" class="linked-refs">
        <div class="section-title">演示层资产引用</div>
        <RefPanel :asset-id="linkedAsset.id" :category="linkedAsset.category || 'monster'" :refresh="refsTick" />
      </div>
    </template>

    <!-- 来源 -->
    <template v-else-if="tab === 'source'">
      <el-descriptions :column="2" border size="small">
        <el-descriptions-item label="统一 uid">{{ data.uid || '—' }}</el-descriptions-item>
        <el-descriptions-item label="来源">
          <el-tag size="small" :type="sourceTagType">{{ sourceText }}</el-tag>
        </el-descriptions-item>
        <el-descriptions-item label="主数据资产">
          {{ data.primary?.biz_key || '—' }} · {{ data.primary?.category || '—' }} · {{ data.primary?.status || '—' }}
          <div class="sub mono">{{ data.asset_id || '—' }}</div>
        </el-descriptions-item>
        <el-descriptions-item label="演示层资产">
          <template v-if="data.linked">
            {{ data.linked.biz_key || '—' }} · {{ data.linked.category || '—' }} · {{ data.linked.status || '—' }}
            <div class="sub mono">{{ data.linked_asset_id || '—' }}</div>
          </template>
          <span v-else>无（仅运行期数据）</span>
        </el-descriptions-item>
        <el-descriptions-item label="源文件" :span="2">
          <div><span class="sub">主数据：</span>{{ primaryAsset?.source_path || '—' }}</div>
          <div v-if="linkedAsset"><span class="sub">演示层：</span>{{ linkedAsset.source_path || '—' }}</div>
        </el-descriptions-item>
        <el-descriptions-item label="预览图" :span="2">
          <template v-if="img.missing">
            <el-tag size="small" type="warning">缺图</el-tag>
            <span class="sub" style="margin-left: 6px">原因：{{ img.reason || 'no_face' }}（不伪造其他图片）</span>
          </template>
          <template v-else>
            <el-tag size="small" type="success">有图</el-tag>
            <span class="sub mono" style="margin-left: 6px">{{ img.url }}</span>
          </template>
        </el-descriptions-item>
      </el-descriptions>
      <el-alert
        v-if="data.source === 'merged'"
        type="info"
        :closable="false"
        show-icon
        style="margin-top: 10px"
        title="合并条目：卡片字段以运行期数据层为主，演示层仅补充空字段；编辑时两个资产分别保存，绝不一次 PUT 写两个文件。"
      />
    </template>
  </div>
</template>

<script setup>
// MonsterDetailPanel — 怪物详情：属性 / 掉落组 / 出没地图 / 关联 / 来源
import { computed, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { api } from '../../api.js';
import ObjectEditor from '../ObjectEditor.vue';
import RefPanel from '../RefPanel.vue';
import OriginalDropList from '../OriginalDropList.vue';
import DropList from '../DropList.vue';
import { visibleFieldsFor } from '../../lib/panelFields.js';
import { normalizeImage } from '../../lib/cardModels.js';

const props = defineProps({
  uid: { type: String, default: '' },
  data: { type: Object, required: true },
  assets: { type: Object, default: null },
  tab: { type: String, default: 'attrs' },
});
const emit = defineEmits(['saved', 'open', 'dirty']);

const primaryAsset = ref(null);
const linkedAsset = ref(null);
const loading = ref(false);
const refsTick = ref(0);
const dirtyMap = ref({ primary: false, linked: false });

const card = computed(() => props.data.card || {});
const img = computed(() => normalizeImage(card.value.image));
const primaryVisibleFields = computed(() => visibleFieldsFor('monster', props.data.source_category || props.data.primary?.category));
const monsterId = computed(() => props.data.primary?.biz_key || props.data.asset_id || '');

const sourceText = computed(() => {
  const s = props.data.source;
  if (s === 'merged') return '合并（运行期 + 演示层）';
  if (s === 'runtime') return '运行期数据层';
  if (s === 'demo') return '演示层（Demo-only）';
  return s || '—';
});
const sourceTagType = computed(() => (props.data.source === 'demo' ? 'info' : props.data.source === 'merged' ? 'primary' : 'success'));
const sourceLabel = computed(() => (props.data.primary?.category === 'monster' ? '演示层怪物属性' : '运行期怪物属性'));

function setDirty(scope, v) {
  dirtyMap.value = { ...dirtyMap.value, [scope]: !!v };
  emit('dirty', dirtyMap.value.primary || dirtyMap.value.linked);
}

async function loadAssets() {
  loading.value = true;
  primaryAsset.value = null;
  linkedAsset.value = null;
  try {
    const tasks = [];
    const pid = props.data.asset_id || (props.assets && props.assets.primary && props.assets.primary.asset_id);
    const lid = props.data.linked_asset_id || (props.assets && props.assets.linked && props.assets.linked.asset_id);
    if (pid) tasks.push(api(`/assets/${pid}`).then((a) => { primaryAsset.value = a; }).catch(() => {}));
    if (lid) tasks.push(api(`/assets/${lid}`).then((a) => { linkedAsset.value = a; }).catch(() => {}));
    await Promise.all(tasks);
  } finally { loading.value = false; }
}

function onPrimarySaved(asset, payload) {
  if (asset && asset.id) primaryAsset.value = { ...primaryAsset.value, ...asset };
  refsTick.value++;
  emit('saved', payload || { scope: 'primary', assetId: props.data.asset_id, asset });
}
function onLinkedSaved(asset) {
  if (asset && asset.id) linkedAsset.value = { ...linkedAsset.value, ...asset };
  refsTick.value++;
  emit('saved', { scope: 'linked', assetId: props.data.linked_asset_id, asset });
}
function onChildSaved() {
  refsTick.value++;
  emit('saved', { scope: 'child', assetId: props.data.asset_id });
}

watch(() => [props.uid, props.data && props.data.asset_id, props.data && props.data.linked_asset_id], loadAssets, { immediate: true });
watch(() => props.uid, () => { dirtyMap.value = { primary: false, linked: false }; emit('dirty', false); });
</script>

<style scoped>
.detail-panel { padding: 2px 2px 12px; }
.stats-row { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 10px; }
.section-title { display: flex; align-items: center; gap: 8px; font-weight: 600; font-size: 13px; margin: 6px 0 8px; }
.section-title__inline { font-weight: 600; }
.sub { color: var(--text-secondary); font-size: 12px; font-weight: 400; }
.mono { font-family: Consolas, monospace; font-size: 12px; word-break: break-all; }
.mb { margin-bottom: 12px; }
.demo-layer { margin-top: 14px; }
.linked-refs { margin-top: 14px; }
.hint { color: var(--text-secondary); font-size: 12px; }
</style>
