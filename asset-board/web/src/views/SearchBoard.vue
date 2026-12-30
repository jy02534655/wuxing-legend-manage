<template>
  <div class="page search-board">
    <div class="search-bar">
      <el-input
        v-model="q"
        class="search-input"
        placeholder="全局搜索：道具 / 怪物 / 套装 / 地图 / 任务 / NPC（至少 2 个字符）"
        clearable
        :prefix-icon="Search"
        @keyup.enter="runSearch"
        @clear="clearSearch"
      />
      <el-button type="primary" :loading="loading" @click="runSearch">搜索</el-button>
    </div>

    <div class="kind-row">
      <el-radio-group v-model="kind" size="small" @change="onKindChange">
        <el-radio-button v-for="k in KIND_OPTIONS" :key="k.value" :label="k.value">{{ k.label }}</el-radio-button>
      </el-radio-group>
      <span v-if="searched" class="total">共 {{ total }} 条<span v-if="qTrim"> · 关键词「{{ qTrim }}」</span></span>
    </div>

    <el-alert v-if="error" class="mb" type="error" :closable="false" show-icon :title="error" />

    <div v-if="hint && !loading" class="guide">
      <el-empty :image-size="64" :description="hint" />
    </div>

    <div v-else-if="!loading && searched && !items.length" class="guide">
      <el-empty :image-size="64" :description="`没有找到与「${qTrim}」匹配的${kindLabel}结果`">
        <div class="hint">可尝试缩短关键词，或切换到「全部」分类；当前只搜索已导入数据。</div>
      </el-empty>
    </div>

    <div v-loading="loading" class="result-list">
      <div
        v-for="it in items"
        :key="it.uid || it.asset_id || it.biz_key"
        class="result-row"
        role="button"
        tabindex="0"
        @click="openResult(it)"
        @keyup.enter="openResult(it)"
      >
        <div class="result-thumb">
          <PreviewImage :image="it.image" :alt="it.title" :ratio="it.kind === 'map' ? '16 / 9' : '1 / 1'" />
        </div>
        <div class="result-body">
          <div class="result-title">
            <span class="name">{{ it.title || it.biz_key }}</span>
            <el-tag size="small" :type="kindTagType(it.kind)" effect="plain">{{ kindLabelOf(it.kind) }}</el-tag>
            <el-tag v-if="it.source === 'demo'" size="small" type="info" effect="plain">演示</el-tag>
            <el-tag v-if="it.image && it.image.missing" size="small" type="warning" effect="plain">缺图</el-tag>
          </div>
          <div class="result-sub">{{ it.subtitle || ('#' + (it.biz_key || '') + ' · ' + (it.category || '')) }}</div>
          <div v-if="it.snippet" class="result-snippet">{{ it.snippet }}</div>
        </div>
        <div class="result-go">查看详情 →</div>
      </div>
    </div>
  </div>
</template>

<script setup>
// SearchBoard — /search：全局搜索（GET /api/search），按 kind 过滤，点击结果跳对应列表详情弹窗/只读页。
// 只读页面：本页不写数据；结果跳转口径与各列表页的 ?detail= / 只读页深链保持一致。
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Search } from '@element-plus/icons-vue';
import { api, qs } from '../api.js';
import PreviewImage from '../components/PreviewImage.vue';
import { ariaLiveAnnounce } from '../lib/a11yFocus.js';

const route = useRoute();
const router = useRouter();

const KIND_OPTIONS = [
  { value: '', label: '全部' },
  { value: 'item', label: '道具' },
  { value: 'monster', label: '怪物' },
  { value: 'set', label: '套装' },
  { value: 'map', label: '地图' },
  { value: 'quest', label: '任务' },
  { value: 'npc', label: 'NPC' },
  { value: 'asset', label: '其他' },
];
const KIND_LABEL = Object.fromEntries(KIND_OPTIONS.map((k) => [k.value, k.label]));

const q = ref(String(route.query.q || ''));
const kind = ref(String(route.query.kind || ''));
const items = ref([]);
const total = ref(0);
const loading = ref(false);
const searched = ref(false);
const error = ref('');

const qTrim = computed(() => String(q.value || '').trim());
const kindLabel = computed(() => (kind.value ? `「${KIND_LABEL[kind.value] || kind.value}」` : ''));
const hint = computed(() => {
  if (error.value) return '';
  if (!qTrim.value) return '输入至少 2 个字符开始全局搜索（跨道具 / 怪物 / 套装 / 地图 / 任务 / NPC 等分类）';
  if (qTrim.value.length < 2) return '关键词至少需要 2 个字符';
  return '';
});

const kindLabelOf = (k) => KIND_LABEL[k] || k || '其他';
const kindTagType = (k) => ({ item: 'success', monster: 'danger', set: 'warning', map: 'primary', quest: 'success', npc: 'info' }[k] || 'info');

function syncUrl() {
  const query = {};
  if (qTrim.value) query.q = qTrim.value;
  if (kind.value) query.kind = kind.value;
  router.replace({ path: '/search', query }).catch(() => {});
}

async function load() {
  error.value = '';
  const query = qTrim.value;
  if (query.length < 2) {
    items.value = [];
    total.value = 0;
    searched.value = false;
    return;
  }
  loading.value = true;
  try {
    const d = await api('/search' + qs({ q: query, kind: kind.value, limit: 100 }));
    items.value = Array.isArray(d.items) ? d.items : [];
    total.value = Number(d.total) || items.value.length;
    searched.value = true;
    ariaLiveAnnounce(`搜索完成，共 ${total.value} 条结果`);
  } catch (e) {
    error.value = e.message || '搜索失败';
    items.value = [];
    total.value = 0;
    searched.value = false;
    ariaLiveAnnounce('搜索失败：' + (e.message || '未知错误'));
  } finally {
    loading.value = false;
  }
}

function runSearch() {
  const next = qTrim.value;
  if (next.length < 2) {
    error.value = '';
    items.value = [];
    total.value = 0;
    searched.value = false;
    syncUrl();
    return;
  }
  syncUrl();
  load();
}

function clearSearch() {
  q.value = '';
  runSearch();
}

function onKindChange() {
  syncUrl();
  if (qTrim.value.length >= 2) load();
}

function resultRoute(it) {
  const uid = String(it.uid || '');
  const biz = String(it.biz_key || '');
  const cat = String(it.category || '');
  if (cat === 'original_npc' && biz) return { path: '/original-npcs', query: { detail: biz } };
  if (cat === 'original_map' && biz) return { path: '/original-maps', query: { detail: biz } };
  if (it.kind === 'item' && uid) return { path: '/items', query: { detail: uid } };
  if (it.kind === 'monster' && uid) return { path: '/monsters', query: { detail: uid } };
  if (it.kind === 'set' && uid) return { path: '/sets', query: { detail: uid } };
  if (it.kind === 'map' && uid) return { path: '/maps', query: { detail: uid } };
  if (it.kind === 'quest') return { path: '/quests', query: { detail: biz || uid } };
  if (it.kind === 'npc' && cat === 'npc') return { path: '/npcs', query: { detail: biz || uid } };
  if (cat && it.asset_id) return { path: `/catalog/${encodeURIComponent(cat)}/${encodeURIComponent(it.asset_id)}` };
  return null;
}

function openResult(it) {
  const target = resultRoute(it || {});
  if (!target) return;
  router.push(target).catch(() => {});
}

watch(() => [route.query.q, route.query.kind], ([nextQ, nextKind]) => {
  const nextQs = nextQ === undefined ? '' : String(nextQ);
  const nextKs = nextKind === undefined ? '' : String(nextKind);
  if (nextQs === qTrim.value && nextKs === kind.value) return;
  q.value = nextQs;
  kind.value = nextKs;
  load();
});

onMounted(load);
</script>

<style scoped>
.search-board { padding: 12px 16px 20px; }
.search-bar { display: flex; gap: 8px; align-items: center; margin-bottom: 10px; }
.search-input { max-width: 620px; }
.kind-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 10px; }
.total { margin-left: auto; color: var(--text-secondary); font-size: 12px; }
.mb { margin-bottom: 10px; }
.guide { padding: 40px 0; }
.hint { color: var(--text-secondary); font-size: 12px; }
.result-list { display: flex; flex-direction: column; gap: 8px; min-height: 80px; }
.result-row { display: flex; align-items: center; gap: 12px; padding: 10px 12px; background: var(--bg-card); border: 1px solid var(--border); border-radius: 8px; cursor: pointer; transition: border-color 0.15s, box-shadow 0.15s; }
.result-row:hover, .result-row:focus-visible { border-color: var(--accent); box-shadow: 0 2px 10px rgba(0, 0, 0, 0.08); outline: none; }
.result-thumb { width: 56px; height: 56px; flex: none; }
.result-thumb :deep(.preview-image) { width: 56px; height: 56px; }
.result-body { flex: 1; min-width: 0; }
.result-title { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.result-title .name { font-weight: 600; font-size: 14px; }
.result-sub { color: var(--text-secondary); font-size: 12px; margin-top: 3px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.result-snippet { color: var(--text-secondary); font-size: 12px; margin-top: 3px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.result-go { flex: none; color: var(--accent); font-size: 12px; }
</style>
