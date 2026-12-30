<template>
  <div class="page quest-board">
    <div class="bar">
      <el-radio-group v-model="view" size="small" @change="onViewChange">
        <el-radio-button label="card">卡片</el-radio-button>
        <el-radio-button label="graph">连线图</el-radio-button>
      </el-radio-group>
      <el-input v-if="view === 'card'" v-model="q" placeholder="按任务名称 / ID 搜索" clearable style="width: 220px" @keyup.enter="applyFilters" @clear="applyFilters" />
      <el-tag size="small">任务 {{ chain.quests.length }}</el-tag>
      <el-tag size="small" type="info">前置边 {{ chain.summary.edges }}</el-tag>
      <el-tag size="small" :type="chain.summary.missing ? 'danger' : 'success'">断链 {{ chain.summary.missing }}</el-tag>
      <el-tag size="small" :type="chain.summary.cycles ? 'danger' : 'success'">循环 {{ chain.summary.cycles }}</el-tag>
      <el-tag size="small" type="warning">停用 {{ chain.summary.retired }}</el-tag>
      <span class="spacer" />
      <el-button @click="load">刷新</el-button>
      <el-button type="success" @click="openCreate">新增任务</el-button>
    </div>

    <CardGrid
      v-if="view === 'card'"
      :items="pagedCards"
      :loading="loading"
      :total="filteredCards.length"
      :page="page"
      :page-size="limit"
      empty-text="没有任务数据"
      empty-hint="请到 系统 → 导入与备份 执行导入，或点击「新增任务」"
      @update:page="onPage"
      @open="openByKey($event.biz_key)"
    />

    <QuestGraph
      v-else
      ref="graphRef"
      :quests="chain.quests"
      :issues="chain.issues"
      :npc-names="npcNames"
      :highlight-key="detailKey"
      @open="openByKey"
    />

    <!-- 任务大弹窗 -->
    <DetailDialog
      :model-value="detailOpen"
      :title="detail?.title || detail?.title_key || detailKey"
      :subtitle="detailKey ? `#${detailKey}` : ''"
      :image="null"
      :badges="detailBadges"
      :tabs="detailTabs"
      v-model:active-tab="activeTab"
      :loading="detailLoading"
      :dirty="dirty"
      size="wide"
      @close="closeDetail"
    >
      <template #tab-overview>
        <QuestDetailPanel v-if="detail" :uid="detailKey" :data="detail" :assets="panelAssets" tab="overview" @saved="onSaved" @open="onPanelOpen" @dirty="onDirty" @copy="openCopy" />
      </template>
      <template #tab-dialogue>
        <QuestDetailPanel v-if="detail" :uid="detailKey" :data="detail" :assets="panelAssets" tab="dialogue" @saved="onSaved" @open="onPanelOpen" @dirty="onDirty" />
      </template>
      <template #tab-objectives>
        <QuestDetailPanel v-if="detail" :uid="detailKey" :data="detail" :assets="panelAssets" tab="objectives" @saved="onSaved" @open="onPanelOpen" @dirty="onDirty" />
      </template>
      <template #tab-rewards>
        <QuestDetailPanel v-if="detail" :uid="detailKey" :data="detail" :assets="panelAssets" tab="rewards" @saved="onSaved" @open="onPanelOpen" @dirty="onDirty" />
      </template>
      <template #tab-npc>
        <QuestDetailPanel v-if="detail" :uid="detailKey" :data="detail" :assets="panelAssets" tab="npc" @saved="onSaved" @open="onPanelOpen" @dirty="onDirty" />
      </template>
      <template #tab-refs>
        <QuestDetailPanel v-if="detail" :uid="detailKey" :data="detail" :assets="panelAssets" tab="refs" @saved="onSaved" @open="onPanelOpen" @dirty="onDirty" />
      </template>
      <template #footer>
        <el-button @click="closeDetail">关闭</el-button>
        <el-button @click="locateInGraph">在图中定位</el-button>
        <el-button type="primary" :disabled="!publishAssetId" @click="goPublish">去发布</el-button>
      </template>
    </DetailDialog>

    <!-- 新增 / 复制为新任务向导（草稿 → 发布两步） -->
    <el-dialog v-model="createOpen" :title="copyMode ? '复制为新任务（草稿 → 发布）' : '新增任务（category=quest）'" width="760px" append-to-body :close-on-click-modal="false">
      <el-steps :active="createStep" finish-status="success" simple style="margin-bottom: 12px">
        <el-step title="编辑模板 / 创建草稿" />
        <el-step title="去发布回写（diff 确认）" />
      </el-steps>
      <el-alert v-if="createError" :title="createError" type="error" :closable="false" show-icon style="margin-bottom: 10px" />
      <template v-if="createStep === 0">
        <el-alert v-if="copyMode" type="info" :closable="false" show-icon style="margin-bottom: 10px">
          <template #title>已按「{{ copySourceKey }}」预填模板：{{ form.objectives.length }} 个目标 / 奖励 {{ form.rewards?.gold ?? 0 }} 金、{{ form.rewards?.xp ?? 0 }} 经验{{ (form.rewards?.items || []).length ? `、${form.rewards.items.length} 个物品` : '' }}；创建后为库内草稿，需经发布页 diff 确认写回 quests.json。</template>
        </el-alert>
        <div class="form-grid">
          <div class="field"><label>quest_id（唯一）</label><el-input v-model="form.quest_id" placeholder="如 q_custom_01" /></div>
          <div class="field"><label>标题（title_key）</label><el-input v-model="form.title_key" placeholder="任务标题" /></div>
          <div class="field"><label>发布 NPC</label><el-select v-model="form.giver_npc" filterable clearable placeholder="选择 NPC">
            <el-option v-for="id in questNpcOptions" :key="id" :label="`${npcNames[id] || id}（${id}）`" :value="id" />
          </el-select></div>
          <div class="field"><label>交付 NPC</label><el-select v-model="form.turn_in_npc" filterable clearable placeholder="选择 NPC">
            <el-option v-for="id in questNpcOptions" :key="id" :label="`${npcNames[id] || id}（${id}）`" :value="id" />
          </el-select></div>
          <div class="field"><label>最低等级</label><el-input-number v-model="form.min_level" :controls="false" :min="0" style="width: 100%" /></div>
          <div class="field"><label>最高等级</label><el-input-number v-model="form.max_level" :controls="false" :min="0" style="width: 100%" /></div>
          <div class="field"><label>章节（chapter）</label><el-input-number v-model="form.chapter" :controls="false" :min="0" style="width: 100%" /></div>
          <div class="field"><label>类型（quest_type）</label><el-input-number v-model="form.quest_type" :controls="false" :min="0" style="width: 100%" /></div>
          <div class="field"><label>前置任务（可多选）</label>
            <el-select v-model="form.prerequisites" multiple filterable clearable placeholder="无前置">
              <el-option v-for="q in chain.quests" :key="q.biz_key" :label="`${q.title}（${q.biz_key}）`" :value="q.biz_key" />
            </el-select>
          </div>
        </div>
        <div class="field" style="margin-top: 10px"><label>接取台词（accept_text）</label><el-input v-model="form.accept_text" type="textarea" :rows="2" /></div>
        <div class="field" style="margin-top: 8px"><label>进行中台词（progress_text）</label><el-input v-model="form.progress_text" type="textarea" :rows="2" /></div>
        <div class="field" style="margin-top: 8px"><label>完成台词（completed_text）</label><el-input v-model="form.completed_text" type="textarea" :rows="2" /></div>
      </template>
      <template v-else>
        <el-result icon="success" title="任务草稿已创建" :sub-title="`${createdAsset?.biz_key || form.quest_id} 已写入库内草稿；下一步到发布页确认 diff 后写回 quests.json。`">
          <template #extra>
            <el-button @click="openCreated">查看任务</el-button>
            <el-button type="primary" @click="goPublishCreated">去发布回写</el-button>
          </template>
        </el-result>
      </template>
      <template #footer>
        <template v-if="createStep === 0">
          <el-button @click="createOpen = false">取消</el-button>
          <el-button type="primary" :loading="createBusy" @click="submitCreate">创建草稿</el-button>
        </template>
        <template v-else>
          <el-button @click="createOpen = false">关闭</el-button>
          <el-button type="primary" @click="goPublishCreated">去发布回写</el-button>
        </template>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
// QuestBoard — /quests：卡片 / 连线图切换（?view=graph）、?detail= 深链、三段台词/目标/奖励/NPC/前置后续弹窗、新增任务。
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { api, qs } from '../api.js';
import CardGrid from '../components/CardGrid.vue';
import DetailDialog from '../components/DetailDialog.vue';
import QuestGraph from '../components/QuestGraph.vue';
import QuestDetailPanel from '../components/panels/QuestDetailPanel.vue';

const route = useRoute();
const router = useRouter();
const limit = 60;
const view = ref(route.query.view === 'graph' ? 'graph' : 'card');
const q = ref(String(route.query.q || ''));
const page = ref(Number(route.query.page) || 1);
const loading = ref(false);

const chain = ref({ quests: [], issues: [], chapters: [], summary: { quests: 0, edges: 0, missing: 0, cycles: 0, retired: 0 } });
const npcNames = ref({});
const questNpcOptions = ref([]);

const issueByQuest = computed(() => {
  const m = new Map();
  for (const it of chain.value.issues || []) {
    for (const k of [it.quest, ...(Array.isArray(it.cycle) ? it.cycle : [])]) {
      if (!k) continue;
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(it);
    }
  }
  return m;
});
const npcName = (id) => (id && npcNames.value[String(id)]) || '';

const cards = computed(() => chain.value.quests.map((quest) => {
  const issues = issueByQuest.value.get(quest.biz_key) || [];
  const badges = [];
  if (quest.retired) badges.push({ label: '停用', type: 'warning' });
  if (quest.repeatable) badges.push({ label: '可重复', type: 'info' });
  if (issues.some((i) => i.code === 'cycle')) badges.push({ label: '成环', type: 'danger' });
  if (issues.some((i) => i.code === 'missing')) badges.push({ label: '断链', type: 'danger' });
  const stats = [
    { label: '类型', value: quest.quest_type ?? '—' },
    { label: '等级', value: quest.min_level !== null && quest.min_level !== undefined ? `Lv${quest.min_level}` : '—' },
    { label: '发布 NPC', value: npcName(quest.giver_npc) || (quest.giver_npc ? `未找到 NPC：${quest.giver_npc}` : '—') },
    { label: '目标数', value: String(quest.objective_count ?? 0) },
  ];
  return {
    uid: `quest:${quest.biz_key}`,
    kind: 'quest',
    title: quest.title || quest.biz_key,
    subtitle: `#${quest.biz_key}${quest.chapter_label ? ` · ${quest.chapter_label}` : ''}`,
    group: 'quest',
    group_label: '任务',
    source: 'demo',
    source_category: 'quest',
    asset_id: quest.id,
    linked_asset_id: null,
    biz_key: quest.biz_key,
    image: { url: '', missing: true, reason: 'no_image' },
    badges,
    stats,
    status: quest.retired ? 'draft' : 'published',
    tags: ['quest'],
  };
}));
const filteredCards = computed(() => {
  const needle = String(q.value || '').trim().toLowerCase();
  if (!needle) return cards.value;
  return cards.value.filter((c) => `${c.title} ${c.biz_key} ${c.subtitle}`.toLowerCase().includes(needle));
});
const pagedCards = computed(() => filteredCards.value.slice((page.value - 1) * limit, page.value * limit));

function syncQuery(extra = {}) {
  const query = {};
  const base = {
    ...route.query,
    view: view.value === 'graph' ? 'graph' : undefined,
    q: q.value || undefined,
    page: page.value > 1 ? String(page.value) : undefined,
    ...extra,
  };
  for (const [k, v] of Object.entries(base)) if (v !== undefined && v !== null && v !== '') query[k] = v;
  router.replace({ path: '/quests', query });
}
function onViewChange() { syncQuery({}); }
function applyFilters() { page.value = 1; syncQuery({}); }
function onPage(p) { page.value = p; syncQuery({}); }

async function load() {
  loading.value = true;
  try {
    const [c, npc, cat] = await Promise.all([
      api('/quests/chain'),
      api('/assets' + qs({ category: 'npc', limit: 500 })),
      api('/categories/quest'),
    ]);
    chain.value = c;
    const map = {};
    for (const a of (npc.items || [])) {
      let d = {};
      try { d = JSON.parse(a.data || '{}'); } catch { /* noop */ }
      map[a.biz_key] = d.display_name || a.name || a.biz_key;
    }
    npcNames.value = map;
    const giverField = (cat.schema || []).find((f) => f.key === 'giver_npc');
    questNpcOptions.value = (giverField && Array.isArray(giverField.options) ? giverField.options : []).map(String);
  } catch (e) { ElMessage.error(e.message); } finally { loading.value = false; }
}

// 详情
const graphRef = ref(null);
const detailOpen = ref(false);
const detailLoading = ref(false);
const detailKey = ref('');
const detail = ref(null);
const activeTab = ref('overview');
const detailTabs = [
  { name: 'overview', label: '概览' },
  { name: 'dialogue', label: '台词' },
  { name: 'objectives', label: '目标' },
  { name: 'rewards', label: '奖励' },
  { name: 'npc', label: 'NPC' },
  { name: 'refs', label: '前置后续' },
];
const detailBadges = computed(() => {
  const issues = issueByQuest.value.get(detailKey.value) || [];
  const out = [];
  if (detail.value?.retired) out.push({ label: '停用', type: 'warning' });
  if (issues.some((i) => i.code === 'cycle')) out.push({ label: '成环', type: 'danger' });
  if (issues.some((i) => i.code === 'missing')) out.push({ label: '断链', type: 'danger' });
  return out;
});
const panelAssets = computed(() => ({ npcNames: npcNames.value, issues: issueByQuest.value.get(detailKey.value) || [], quests: chain.value.quests }));
const publishAssetId = computed(() => detail.value?.asset_id || '');

function openByKey(key) {
  if (!key) return;
  const next = { ...route.query, detail: key };
  if (String(route.query.detail || '') !== String(key)) router.push({ path: '/quests', query: next });
  fetchDetail(String(key));
}
async function fetchDetail(key) {
  if (!key) return;
  detailKey.value = String(key);
  detailOpen.value = true;
  detailLoading.value = true;
  try {
    const quest = chain.value.quests.find((x) => x.biz_key === key);
    if (!quest) throw new Error(`未找到任务：${key}`);
    let asset = null;
    if (quest.id) asset = await api(`/assets/${quest.id}`);
    detail.value = { ...quest, asset };
  } catch (e) {
    ElMessage.error(e.message);
    closeDetail();
  } finally {
    detailLoading.value = false;
  }
}
function closeDetail() {
  detailOpen.value = false;
  detail.value = null;
  detailKey.value = '';
  if (route.query.detail !== undefined) {
    router.replace({ path: '/quests', query: { ...route.query, detail: undefined } });
  }
}
function onDirty(v) {
  // DetailDialog 通过 setDirty 暴露；这里由页面保存状态传递
  if (typeof v === 'boolean') dirty.value = v;
}
const dirty = ref(false);
watch(detailOpen, (v) => { if (!v) dirty.value = false; });
function locateInGraph() {
  view.value = 'graph';
  syncQuery({});
  setTimeout(() => graphRef.value && graphRef.value.focus(detailKey.value), 60);
}
function goPublish() {
  if (publishAssetId.value) router.push({ path: '/system/publish', query: { asset: publishAssetId.value } });
}
function onPanelOpen(target) {
  if (!target) return;
  if (target.kind === 'npc' && target.biz_key) {
    router.push({ path: '/npcs', query: { detail: target.biz_key } });
  } else if (target.kind === 'quest' && target.key) {
    openByKey(target.key);
  }
}
async function onSaved() {
  await load();
  if (detailKey.value) fetchDetail(detailKey.value);
}
watch(() => route.query.detail, (uid) => {
  if (uid) {
    if (String(uid) !== detailKey.value || !detailOpen.value) fetchDetail(String(uid));
  } else if (detailOpen.value && !detailLoading.value) {
    detailOpen.value = false;
    detail.value = null;
    detailKey.value = '';
  }
});

// 新增 / 复制为新任务向导（草稿 → 发布两步）
const createOpen = ref(false);
const createBusy = ref(false);
const createError = ref('');
const copyMode = ref(false);
const copySourceKey = ref('');
const createStep = ref(0);
const createdAsset = ref(null);
const form = reactive({
  quest_id: '', title_key: '', quest_type: 0, chapter: null,
  giver_npc: '', turn_in_npc: '', min_level: 1, max_level: null, prerequisites: [],
  accept_text: '', progress_text: '', completed_text: '',
  objectives: [], rewards: { gold: 0, xp: 0, items: [] },
});
function resetForm() {
  Object.assign(form, {
    quest_id: '', title_key: '', quest_type: 0, chapter: null,
    giver_npc: '', turn_in_npc: '', min_level: 1, max_level: null, prerequisites: [],
    accept_text: '', progress_text: '', completed_text: '',
    objectives: [], rewards: { gold: 0, xp: 0, items: [] },
  });
  createError.value = '';
  copyMode.value = false;
  copySourceKey.value = '';
  createStep.value = 0;
  createdAsset.value = null;
}
function openCreate() { resetForm(); createOpen.value = true; }
function openCopy() {
  resetForm();
  copyMode.value = true;
  const src = (detail.value && detail.value.asset && detail.value.asset.data) || {};
  const srcKey = String(src.quest_id || detailKey.value || '');
  copySourceKey.value = srcKey;
  const baseId = `${srcKey.replace(/_copy\d*$/, '')}_copy`;
  let candidate = baseId;
  let n = 2;
  while (chain.value.quests.some((x) => x.biz_key === candidate)) candidate = `${baseId}_${n++}`;
  const rewards = src.rewards && typeof src.rewards === 'object' ? src.rewards : {};
  Object.assign(form, {
    quest_id: candidate,
    title_key: `${src.title_key || detail.value?.title || srcKey}（副本）`,
    quest_type: src.quest_type ?? 0,
    chapter: src.chapter ?? null,
    min_level: src.min_level ?? 1,
    max_level: src.max_level ?? null,
    giver_npc: src.giver_npc || '',
    turn_in_npc: src.turn_in_npc || '',
    prerequisites: Array.isArray(src.prerequisites) ? src.prerequisites.map(String) : [],
    accept_text: src.accept_text || '',
    progress_text: src.progress_text || '',
    completed_text: src.completed_text || '',
    objectives: Array.isArray(src.objectives) ? JSON.parse(JSON.stringify(src.objectives)) : [],
    rewards: {
      gold: Number(rewards.gold ?? 0),
      xp: Number(rewards.xp ?? 0),
      items: Array.isArray(rewards.items) ? JSON.parse(JSON.stringify(rewards.items)) : [],
    },
  });
  createStep.value = 0;
  createOpen.value = true;
}

function validateForm() {
  const key = String(form.quest_id || '').trim();
  if (!/^[A-Za-z0-9_-]+$/.test(key)) return 'quest_id 必填，且仅允许字母/数字/下划线/连字符';
  if (chain.value.quests.some((x) => x.biz_key === key)) return `任务 ID 已存在：${key}`;
  const pres = (form.prerequisites || []).map(String);
  if (pres.includes(key)) return '任务不能把自己设为前置（自引用）';
  // 成环预检：模拟把新节点加入现有前置图后，从新节点回溯是否能回到自己
  const preMap = new Map(chain.value.quests.map((x) => [x.biz_key, (x.prerequisites || []).map(String)]));
  preMap.set(key, pres);
  const seen = new Set();
  const stack = [...pres];
  while (stack.length) {
    const k = stack.pop();
    if (k === key) return '前置关系将形成循环，请调整前置任务';
    if (seen.has(k)) continue;
    seen.add(k);
    for (const p of (preMap.get(k) || [])) stack.push(p);
  }
  return '';
}
async function submitCreate() {
  createError.value = validateForm();
  if (createError.value) return;
  createBusy.value = true;
  try {
    const key = String(form.quest_id).trim();
    const data = {
      quest_id: key,
      title_key: String(form.title_key || '').trim() || key,
      quest_type: Number(form.quest_type ?? 0),
      chapter: form.chapter === null || form.chapter === undefined || form.chapter === '' ? undefined : Number(form.chapter),
      giver_npc: form.giver_npc || undefined,
      turn_in_npc: form.turn_in_npc || undefined,
      min_level: form.min_level === null || form.min_level === undefined ? undefined : Number(form.min_level),
      max_level: form.max_level === null || form.max_level === undefined ? undefined : Number(form.max_level),
      prerequisites: form.prerequisites || [],
      objectives: Array.isArray(form.objectives) ? JSON.parse(JSON.stringify(form.objectives)) : [],
      rewards: {
        gold: Number(form.rewards?.gold ?? 0),
        xp: Number(form.rewards?.xp ?? 0),
        items: Array.isArray(form.rewards?.items) ? JSON.parse(JSON.stringify(form.rewards.items)) : [],
      },
      accept_text: form.accept_text || '',
      progress_text: form.progress_text || '',
      completed_text: form.completed_text || '',
    };
    for (const [k, v] of Object.entries(data)) if (v === undefined) delete data[k];
    const created = await api('/assets', { method: 'POST', body: { category: 'quest', biz_key: key, name: data.title_key, data } });
    createdAsset.value = created;
    createStep.value = 1;
    await load();
    ElMessage.success('任务草稿已创建，下一步到发布页确认 diff 后写回 quests.json');
    return created;
  } catch (e) {
    createError.value = e.message || '创建失败';
  } finally {
    createBusy.value = false;
  }
}

function openCreated() {
  const key = String(createdAsset.value?.biz_key || form.quest_id || '');
  createOpen.value = false;
  if (key) openByKey(key);
}
function goPublishCreated() {
  const id = createdAsset.value?.id || createdAsset.value?.asset_id;
  if (!id) { ElMessage.warning('未找到草稿资产 ID'); return; }
  createOpen.value = false;
  router.push({ path: '/system/publish', query: { asset: id } });
}

onMounted(async () => {
  await load();
  if (route.query.detail) fetchDetail(String(route.query.detail));
});
</script>

<style scoped>
.quest-board { padding: 12px 16px 20px; }
.bar { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; background: var(--bg-card); padding: 10px 12px; border-radius: 6px; margin-bottom: 10px; }
.spacer { margin-left: auto; }
.form-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 10px 14px; }
.field { display: flex; flex-direction: column; gap: 4px; }
.field label { color: var(--text-secondary); font-size: 12px; }
</style>
