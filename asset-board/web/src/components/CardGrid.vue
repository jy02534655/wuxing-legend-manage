<template>
  <div class="card-grid-wrap" :data-storage-key="resolvedKey">
    <div v-if="loading" class="card-grid card-grid--loading" aria-label="加载中">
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

<script setup>
// CardGrid — 卡片网格容器：内部渲染 AssetCard；分页（每页 60）；加载骨架；空态；滚动位置保存。
// 契约（§4.4）：props items/loading/total/page/pageSize/selectable/selected/emptyText/emptyHint；
// emits update:page / open(item) / update:selected(ids)。
import { computed, onActivated, onBeforeUnmount, onMounted, watch } from 'vue';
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

// 滚动容器：asset-board 的 .content 是实际滚动区，退化为 window
function scrollEl() {
  return document.querySelector('.content') || document.scrollingElement || document.documentElement;
}
let routePath = '';
try { routePath = (useRoute() && useRoute().path) || ''; } catch { routePath = ''; }
const resolvedKey = computed(() => 'cardgrid:scroll:' + (routePath || (typeof location !== 'undefined' ? location.hash.split('?')[0] : '')));
let savedTop = 0;

onMounted(() => {
  try {
    const v = sessionStorage.getItem(resolvedKey.value);
    if (v !== null) savedTop = Number(v) || 0;
  } catch { /* 忽略 */ }
});
// 数据渲染后恢复滚动位置（仅首次加载完成时，翻页/筛选由页面决定是否复位）
let restored = false;
watch(() => props.loading, (v) => {
  if (v || restored) return;
  restored = true;
  if (savedTop > 0) requestAnimationFrame(() => { const el = scrollEl(); if (el) el.scrollTop = savedTop; });
}, { immediate: true });

function saveScroll() {
  try {
    const el = scrollEl();
    const top = el ? Number(el.scrollTop) || 0 : 0;
    sessionStorage.setItem(resolvedKey.value, String(top));
  } catch { /* 忽略 */ }
}
onBeforeUnmount(saveScroll);
onActivated(() => { if (savedTop > 0) { const el = scrollEl(); if (el) el.scrollTop = savedTop; } });

function onToggle(item) {
  const uid = String(item.uid);
  const cur = (props.selected || []).map(String);
  const next = cur.includes(uid) ? cur.filter((x) => x !== uid) : [...cur, uid];
  emit('update:selected', next);
}
function onPage(p) {
  saveScroll();
  // 翻页后回到顶部，避免新页停在上页底部
  try { const el = scrollEl(); if (el) el.scrollTop = 0; } catch { /* 忽略 */ }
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
