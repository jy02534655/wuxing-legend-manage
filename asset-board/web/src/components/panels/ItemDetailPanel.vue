<template>
  <div v-loading="loading" class="detail-panel">
    <!-- 属性：只显示玩家可见字段；演示层补充字段折叠区单独保存到 linked asset -->
    <template v-if="tab === 'attrs'">
      <!-- AI（A159）：药品专用视图 —— 默认只读玩家可见属性 + 真实关联配置；完整字段仍可展开编辑（两步发布） -->
      <template v-if="potionBranch">
        <el-card shadow="never" class="potion-visible">
          <template #header>
            <div class="section-title" style="margin: 0">
              <span>玩家可见属性（只读）</span>
              <el-tag size="small" type="success" effect="plain">药品 · {{ card.sub_label || data.sub_label || '其他药品' }}</el-tag>
            </div>
          </template>
          <el-descriptions :column="2" border size="small">
            <el-descriptions-item v-for="row in potionVisible" :key="row.key" :label="row.displayLabel">
              {{ row.text }}
            </el-descriptions-item>
          </el-descriptions>
          <div class="hint" style="margin-top: 8px">只展示玩家能感知的属性；重量、价格、耐久、内部标记与原始字段不在此区展示。</div>
        </el-card>

        <el-collapse class="demo-layer" :model-value="['relations']">
          <el-collapse-item name="relations">
            <template #title>
              <span class="section-title__inline">关联配置</span>
              <el-tag v-if="potionRelated.hasAny" size="small" type="info" style="margin-left: 8px">
                {{ potionRelated.groups.reduce((n, g) => n + g.count, 0) }} 处
              </el-tag>
            </template>
            <template v-if="potionRelated.hasAny">
              <div v-for="g in potionRelated.groups" :key="g.kind" class="potion-rel-group">
                <div class="sub">{{ g.label }}（{{ g.count }}）</div>
                <div class="stats-row" style="margin: 4px 0">
                  <el-tag v-for="(it, i) in g.items" :key="it.id || i" size="small" type="info" effect="plain">
                    {{ it.name }}<span v-if="it.detail" class="sub"> · {{ it.detail }}</span>
                  </el-tag>
                </div>
              </div>
            </template>
            <el-empty v-else :image-size="48" :description="potionRelated.emptyText" />
          </el-collapse-item>
        </el-collapse>

        <el-collapse class="demo-layer">
          <el-collapse-item name="editor">
            <template #title>
              <span class="section-title__inline">完整字段（草稿编辑）</span>
              <el-tag size="small" type="warning" style="margin-left: 8px">策划内部字段 · 两步发布</el-tag>
            </template>
            <el-alert type="info" :closable="false" show-icon style="margin-bottom: 8px"
              title="以下为完整可编辑字段；保存只改库内草稿，仍须到「系统 → 发布回写」确认 diff 并二次确认发布。" />
            <template v-if="primaryAsset">
              <ObjectEditor
                ref="primaryEditor"
                :key="`primary:${primaryAsset.id}:${primaryAsset.updated_at || ''}`"
                :asset="primaryAsset"
                :visible-fields="primaryVisibleFields"
                @saved="onPrimarySaved"
                @dirty="(v) => setDirty('primary', v)"
              />
              <div class="publish-row">
                <el-button v-if="canPublish(primaryAsset)" type="success" plain size="small" :loading="publishing" @click="saveAndPublish('primary')">保存并发布</el-button>
                <span class="hint">严格三步：保存草稿（PUT）→ 展示 diff 二次确认 → 发布；写前自动备份，可回滚</span>
              </div>
            </template>
          </el-collapse-item>
        </el-collapse>
      </template>

      <template v-else>
      <div v-if="data.set" class="set-chip-row">
        <span class="hint">所属套装：</span>
        <el-button size="small" type="primary" plain @click="$emit('open', { kind: 'set', uid: `set:${data.set.set_id}` })">
          {{ data.set.name || ('套装 #' + data.set.set_id) }}（#{{ data.set.set_id }}）
        </el-button>
      </div>
      <div class="stats-row">
        <el-tag v-for="s in card.stats || []" :key="s.label" size="small" type="info" effect="plain">{{ s.label }}：{{ s.value }}</el-tag>
      </div>

      <template v-if="primaryAsset">
        <div class="section-title">
          <span>{{ sourceLabel }}</span>
          <span class="sub">草稿保存只改库内数据；发布仍需到「系统 → 发布回写」确认 diff</span>
        </div>
        <ObjectEditor
          ref="primaryEditor"
          :key="`primary:${primaryAsset.id}:${primaryAsset.updated_at || ''}`"
          :asset="primaryAsset"
          :visible-fields="primaryVisibleFields"
          @saved="onPrimarySaved"
          @dirty="(v) => setDirty('primary', v)"
        />
        <div class="publish-row">
          <el-button v-if="canPublish(primaryAsset)" type="success" plain size="small" :loading="publishing" @click="saveAndPublish('primary')">保存并发布</el-button>
          <span class="hint">严格三步：保存草稿（PUT）→ 展示 diff 二次确认 → 发布；写前自动备份，可回滚</span>
        </div>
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
            title="演示层字段只写入 Demo 层（items/items.json），不会覆盖运行期主数据。保存草稿后需分别发布对应资产。"
          />
          <ObjectEditor
            ref="linkedEditor"
            :key="`linked:${linkedAsset.id}:${linkedAsset.updated_at || ''}`"
            :asset="linkedAsset"
            @saved="onLinkedSaved"
            @dirty="(v) => setDirty('linked', v)"
          />
          <div class="publish-row">
            <el-button v-if="canPublish(linkedAsset)" type="success" plain size="small" :loading="publishing" @click="saveAndPublish('linked')">保存并发布（演示层）</el-button>
            <span class="hint">只发布演示层对应资产，不覆盖运行期主数据</span>
          </div>
        </el-collapse-item>
      </el-collapse>
      </template>
    </template>

    <!-- 关联：复用现有 RefPanel（asset_relation + impact） -->
    <template v-else-if="tab === 'refs'">
      <RefPanel
        v-if="data.asset_id"
        :asset-id="data.asset_id"
        :category="data.primary?.category || ''"
        :refresh="refsTick"
      />
      <div v-if="linkedAsset" class="linked-refs">
        <div class="section-title">演示层资产引用</div>
        <RefPanel :asset-id="linkedAsset.id" :category="linkedAsset.category || 'item'" :refresh="refsTick" />
      </div>
    </template>

    <!-- 来源：写回透明度，不作为导航维度 -->
    <template v-else-if="tab === 'source'">
      <el-descriptions :column="2" border size="small">
        <el-descriptions-item label="统一 uid">{{ data.uid || '—' }}</el-descriptions-item>
        <el-descriptions-item label="来源">
          <el-tag size="small" :type="sourceTagType">{{ sourceText }}</el-tag>
        </el-descriptions-item>
        <el-descriptions-item label="二级分类">{{ data.group_label || '—' }}（{{ data.group || '—' }}）</el-descriptions-item>
        <el-descriptions-item label="标签">
          <el-tag v-for="t in data.tags || []" :key="t" size="small" style="margin-right: 4px">{{ t }}</el-tag>
          <span v-if="!(data.tags || []).length">—</span>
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
            <span class="sub" style="margin-left: 6px">原因：{{ img.reason || 'no_image' }}（不伪造其他图片）</span>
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
// ItemDetailPanel — 道具详情页签内容 + 草稿保存（主数据 / 演示层分别 PUT 各自 asset）
import { computed, h, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api } from '../../api.js';
import ObjectEditor from '../ObjectEditor.vue';
import RefPanel from '../RefPanel.vue';
import { visibleFieldsFor } from '../../lib/panelFields.js';
import { normalizeImage } from '../../lib/cardModels.js';
import { isPotion, playerVisibleFields, relatedConfigs } from '../../lib/potionView.js';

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
const primaryEditor = ref(null);
const linkedEditor = ref(null);
const pendingPublish = ref('');
const publishing = ref(false);
const potionRelations = ref(null);

// 只读分类契约（§4.4）：equip_set、5 个 R 层分类、monster 不显示「保存并发布」
const READONLY_PUBLISH_CATEGORIES = new Set([
  'equip_set', 'original_npc', 'original_dialog_page', 'original_map', 'original_map_link', 'original_safe_zone', 'monster',
]);
const canPublish = (asset) => !!asset && !!asset.id && !READONLY_PUBLISH_CATEGORIES.has(String(asset.category || ''));

const card = computed(() => props.data.card || {});
const img = computed(() => normalizeImage(card.value.image));
const primaryVisibleFields = computed(() => visibleFieldsFor('item', props.data.source_category || props.data.primary?.category));

// 药品分支：与服务端 taxonomy 的 group==='potion' 严格一致；非药品渲染/编辑零变化
const mergedPotionData = computed(() => ({ ...(props.data.primary?.data || {}), ...(props.data.linked?.data || {}) }));
const potionBranch = computed(() => isPotion(card.value, mergedPotionData.value));
const potionVisible = computed(() => (potionBranch.value ? playerVisibleFields(mergedPotionData.value) : []));
const potionRelated = computed(() => (potionBranch.value ? relatedConfigs(mergedPotionData.value, potionRelations.value) : { hasAny: false, emptyText: '无关联配置', groups: [] }));

const sourceText = computed(() => {
  const s = props.data.source;
  if (s === 'merged') return '合并（运行期 + 演示层）';
  if (s === 'runtime') return '运行期数据层';
  if (s === 'demo') return '演示层（Demo-only）';
  return s || '—';
});
const sourceTagType = computed(() => (props.data.source === 'demo' ? 'info' : props.data.source === 'merged' ? 'primary' : 'success'));
const sourceLabel = computed(() => (props.data.primary?.category === 'item' ? '演示层道具属性' : '运行期道具属性（玩家可见字段）'));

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

function fmtDiffVal(v) {
  if (v === null || v === undefined) return '（空）';
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s && s.length > 120 ? s.slice(0, 120) + '…' : (s ?? '');
}

function buildDiffSummary(diff) {
  const lines = [];
  for (const f of (diff && diff.files) || []) {
    lines.push(`文件：${f.path}`);
    for (const c of f.changes || []) {
      lines.push(`  · ${c.name || c.biz_key || c.category}${c.is_new ? '（新增）' : ''}`);
      for (const ch of c.changes || []) lines.push(`      ${ch.label || ch.field}: ${fmtDiffVal(ch.old)} → ${fmtDiffVal(ch.new)}`);
    }
  }
  if (diff && (diff.blocked || []).length) {
    lines.push(`已阻止：${diff.blocked.map((b) => `${b.category}（${b.reason || '只读'}）`).join('；')}`);
  }
  lines.push(`共 ${(diff && diff.total_changes) || 0} 处变更；确认后写回源文件（写前自动备份，可回滚）。`);
  return lines.join('\n');
}

// 把「保存并发布」转发到现有 ObjectEditor 的保存按钮：先完成 PUT 草稿，再在 @saved 里进入 diff 确认。
function editorRoot(editorRef) {
  const inst = editorRef && editorRef.value !== undefined ? editorRef.value : editorRef;
  return inst && (inst.$el || inst);
}

function saveAndPublish(scope) {
  const asset = scope === 'linked' ? linkedAsset.value : primaryAsset.value;
  const editorRef = scope === 'linked' ? linkedEditor : primaryEditor;
  if (!canPublish(asset)) { ElMessage.warning('该资产分类只读，不支持保存并发布'); return; }
  const root = editorRoot(editorRef);
  const btn = root && root.querySelector ? root.querySelector('.actions button') : null;
  if (!btn) { ElMessage.warning('未找到保存草稿按钮，请先展开属性编辑'); return; }
  pendingPublish.value = asset.id;
  btn.click();
  setTimeout(() => { if (pendingPublish.value === asset.id) pendingPublish.value = ''; }, 10000);
}

async function publishAsset(assetId) {
  publishing.value = true;
  try {
    // 第二步：必须展示 diff，绝不跳过确认直接 publish
    const diff = await api('/publish/diff', { method: 'POST', body: { asset_ids: [assetId], include_prob: false, include_config: false } });
    const changeCount = Number((diff && diff.total_changes) || 0);
    const blocked = Array.isArray(diff && diff.blocked) ? diff.blocked : [];
    if (!changeCount) {
      if (blocked.length) ElMessage.warning(`该分类不可发布：${blocked[0].reason || blocked[0].category}`);
      else ElMessage.info('没有待发布的变更，无需发布');
      return;
    }
    try {
      await ElMessageBox.confirm(
        h('pre', { style: 'white-space: pre-wrap; max-height: 50vh; overflow: auto; font-size: 12px; margin: 0' }, buildDiffSummary(diff)),
        '发布确认（diff 二次确认）',
        { type: 'warning', confirmButtonText: '确认发布', cancelButtonText: '取消' },
      );
    } catch { return; }
    // 第三步：用户确认后才发布
    const res = await api('/publish', { method: 'POST', body: { asset_ids: [assetId], include_prob: false, include_config: false } });
    if (res && res.job_id) ElMessage.success(`发布成功：${res.stats?.files ?? 0} 个文件 / ${res.stats?.changes ?? 0} 处变更`);
    else ElMessage.warning((res && res.message) || '没有可发布的变更');
    emit('saved', { scope: 'publish', assetId });
  } catch (e) {
    ElMessage.error((e && e.message) || '发布失败');
  } finally {
    publishing.value = false;
  }
}

async function onPrimarySaved(asset) {
  if (asset && asset.id) primaryAsset.value = { ...primaryAsset.value, ...asset };
  refsTick.value++;
  ElMessage.success('主数据已保存（草稿）');
  emit('saved', { scope: 'primary', assetId: props.data.asset_id, asset });
  if (asset && asset.id && pendingPublish.value === asset.id) {
    pendingPublish.value = '';
    await publishAsset(asset.id);
  }
}

async function onLinkedSaved(asset) {
  if (asset && asset.id) linkedAsset.value = { ...linkedAsset.value, ...asset };
  refsTick.value++;
  ElMessage.success('演示层已保存（草稿）');
  emit('saved', { scope: 'linked', assetId: props.data.linked_asset_id, asset });
  if (asset && asset.id && pendingPublish.value === asset.id) {
    pendingPublish.value = '';
    await publishAsset(asset.id);
  }
}

watch(() => [props.uid, props.data && props.data.asset_id, props.data && props.data.linked_asset_id], loadAssets, { immediate: true });
watch(() => [props.data && props.data.asset_id, potionBranch.value], async ([assetId, isP]) => {
  potionRelations.value = null;
  if (!isP || !assetId) return;
  try { potionRelations.value = await api(`/assets/${assetId}/refs`); } catch { potionRelations.value = null; }
}, { immediate: true });
watch(() => props.uid, () => { dirtyMap.value = { primary: false, linked: false }; emit('dirty', false); });
</script>

<style scoped>
.detail-panel { padding: 2px 2px 12px; }
.set-chip-row { display: flex; align-items: center; gap: 6px; margin-bottom: 8px; }
.stats-row { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 10px; }
.section-title { display: flex; align-items: center; gap: 8px; font-weight: 600; font-size: 13px; margin: 6px 0 8px; }
.section-title__inline { font-weight: 600; }
.sub { color: var(--text-secondary); font-size: 12px; font-weight: 400; }
.mono { font-family: Consolas, monospace; font-size: 12px; word-break: break-all; }
.demo-layer { margin-top: 14px; }
.potion-visible { margin-bottom: 12px; }
.potion-rel-group { margin-bottom: 8px; }
.linked-refs { margin-top: 14px; }
.hint { color: var(--text-secondary); font-size: 12px; }
.publish-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 8px; }
</style>
