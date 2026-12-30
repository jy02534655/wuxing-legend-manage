<template>
  <div class="card-grid-wrap" :data-storage-key="resolvedKey" :data-state="state">
    <div v-if="loading" class="card-grid card-grid--loading" aria-label="加载中" aria-busy="true">
      <div v-for="n in skeletonCount" :key="n" class="card-skeleton">
        <el-skeleton animated>
          <template #template>
            <el-skeleton-item variant="image" style="width: 100%; aspect-ratio: 1 / 1; border-radius: 6px" />
            <div style="padding: 8px 2px 0">
              <el-skeleton-item variant="h3" style="width: 65%" />
              <el-skeleton-item variant="text" style="width: 45%; margin-top: 6px" />
            </div>
          </template>
        </el-skeleton>
      </div>
    </div>

    <template v-else-if="items.length">
      <div class="card-grid" role="list">
        <AssetCard
          v-for="it in items"
          :key="it.uid || it.asset_id || it.biz_key"
          :item="it"
          :selectable="selectable"
          :selected="selectedSet.has(it.uid)"
          @open="$emit('open', $event)"
          @toggle-select="onToggle"
        />
      </div>
      <div v-if="total > 0" class="pager card-grid-pager">
        <el-pagination
          :current-page="page"
          :page-size="pageSize || 60"
          :total="total"
          layout="total, prev, pager, next, jumper"
          background
          @current-change="onPage"
        />
      </div>
    </template>

    <div v-else class="card-grid-empty">
      <el-empty :description="emptyText || '暂无数据'">
        <div v-if="emptyHint" class="card-grid-empty__hint">{{ emptyHint }}</div>
      </el-empty>
    </div>
  </div>
</template>

<script>
// CardGrid 纯逻辑（不依赖 Vue / DOM）：滚动位置存储键与读写。
// X-2：分页各自记忆滚动位置——同路由不同页各存一份，回到该页时恢复；无记忆则回到顶部。
export function cardScrollKey(path, page) {
  return 'cardgrid:scroll:' + (path || '') + ':p' + (Number(page) || 1);
}

export function readScroll(store, key) {
  try {
    const v = store.getItem(key);
    return v === null ? 0 : (Number(v) || 0);
  } catch {
    return 0;
  }
}

export function writeScroll(store, key, top) {
  try {
    store.setItem(key, String(Number(top) || 0));
  } catch {
    /* 忽略存储异常（隐私模式 / 配额满） */
  }
}
</script>

<script setup>
// CardGrid — 卡片网格容器：内部渲染 AssetCard；分页（每页 60）；加载骨架；空态；滚动位置保存（分页各自记忆）。
// 契约（§4.4）：props items/loading/total/page/pageSize/selectable/selected/emptyText/emptyHint；
// emits update:page / open(item) / update:selected(ids)。
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, watch } from 'vue';
import AssetCard from './AssetCard.vue';
import { useRoute } from 'vue-router';

const props = defineProps({
  items: { type: Array, default: () => [] },
  loading: { type: Boolean, default: false },
  total: { type: Number, default: 0 },
  page: { type: Number, default: 1 },
  pageSize: { type: Number, default: 60 },
  selectable: { type: Boolean, default: false },
  selected: { type: Array, default: () => [] },
  emptyText: { type: String, default: '' },
  emptyHint: { type: String, default: '' },
});
const emit = defineEmits(['update:page', 'open', 'update:selected']);

const skeletonCount = 12;
const selectedSet = computed(() => new Set((props.selected || []).map(String)));
// 容器状态：loading（骨架）/ ready（有卡片）/ empty（空态），便于测试与样式定位
const state = computed(() => (props.loading ? 'loading' : (props.items.length ? 'ready' : 'empty')));

// 滚动容器：asset-board 的 .content 是实际滚动区，退化为 window
function scrollEl() {
  if (typeof document === 'undefined') return null;
  return document.querySelector('.content') || document.scrollingElement || document.documentElement;
}
let routePath = '';
try { routePath = (useRoute() && useRoute().path) || ''; } catch { routePath = ''; }
const routeKey = computed(() => routePath || (typeof location !== 'undefined' ? location.hash.split('?')[0] : ''));
const resolvedKey = computed(() => 'cardgrid:scroll:' + routeKey.value);

function pageKey(p) {
  return cardScrollKey(routeKey.value, p);
}
function saveScrollFor(p) {
  const el = scrollEl();
  writeScroll(sessionStorage, pageKey(p), el ? el.scrollTop : 0);
}
function loadScrollFor(p) {
  return readScroll(sessionStorage, pageKey(p));
}
function applyScroll(top) {
  const value = Number(top);
  if (!Number.isFinite(value)) return;
  requestAnimationFrame(() => {
    const el = scrollEl();
    if (el) el.scrollTop = value;
  });
}

let pendingTop = null;      // 待恢复的滚动位置（null = 无待办）
let lastPage = props.page;  // 上一页（翻页时先存旧页位置）
let firstLoadDone = false;

function flushPendingScroll() {
  if (pendingTop === null) return;
  const top = pendingTop;
  pendingTop = null;
  applyScroll(top);
}

// 数据渲染后恢复滚动位置：首次加载恢复本页记忆位置；翻页用排队的新页位置
// AB-041：nextTick 回调须复核 props.loading，避免首帧 loading=false → onMounted 置 true 的竞态把 firstLoadDone 提前消耗
watch(() => props.loading, (v) => {
  if (v) return;
  nextTick(() => {
    if (props.loading) return;
    if (!firstLoadDone) {
      firstLoadDone = true;
      const top = pendingTop !== null ? pendingTop : loadScrollFor(props.page);
      pendingTop = null;
      applyScroll(top);
      return;
    }
    flushPendingScroll();
  });
}, { immediate: true });

// 翻页：先保存旧页位置，新页取自己的记忆位置（无记忆则回到顶部）
watch(() => props.page, (p) => {
  saveScrollFor(lastPage);
  lastPage = p;
  pendingTop = loadScrollFor(p);
  applyScroll(pendingTop);
});

onMounted(() => {
  if (pendingTop === null) pendingTop = loadScrollFor(props.page);
});
onActivated(() => {
  const top = loadScrollFor(props.page);
  if (top > 0) applyScroll(top);
});
onDeactivated(() => { saveScrollFor(props.page); });
onBeforeUnmount(() => { saveScrollFor(props.page); });

function onToggle(item) {
  const uid = String(item.uid);
  const cur = (props.selected || []).map(String);
  const next = cur.includes(uid) ? cur.filter((x) => x !== uid) : [...cur, uid];
  emit('update:selected', next);
}
function onPage(p) {
  // 翻页后回到顶部（或恢复该页记忆位置），由 page 监听统一处理
  emit('update:page', p);
}
</script>

<style scoped>
.card-grid-wrap { min-height: 200px; }
.card-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
  gap: 12px;
}
.card-grid--loading { pointer-events: none; }
.card-skeleton { background: var(--bg-card); border: 1px solid var(--border); border-radius: 8px; padding: 8px; }
.card-grid-pager { display: flex; justify-content: flex-end; margin-top: 14px; }
.card-grid-empty { padding: 40px 0; }
.card-grid-empty__hint { color: var(--text-secondary); font-size: 12px; margin-top: 4px; }
</style>
