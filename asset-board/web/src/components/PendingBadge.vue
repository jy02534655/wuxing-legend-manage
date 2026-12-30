<template>
  <!-- AH-2（AB-PLAN-52 / A158）：仅 count>0 时渲染「待发布 N」；加载失败静默降级为 0，不显示假数字 -->
  <button
    v-if="displayCount > 0"
    type="button"
    class="pending-badge"
    :title="tooltip"
    @click="onClick"
  >待发布 {{ displayCount }}</button>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { api } from '../api.js';

const props = defineProps({
  // 可选：由宿主注入计数（供 C 集成时复用），传入后组件不再自行轮询
  count: { type: Number, default: null },
  // 可选：仅精确模式向 /api/publish/pending-count 传 exact=1（默认轻量）
  exact: { type: Boolean, default: false },
  // 轮询间隔（毫秒），<=0 关闭自动轮询
  pollMs: { type: Number, default: 30000 },
  // 点击跳转目标；传空字符串则只 emit('click') 不跳转
  to: { type: String, default: '/system/publish' },
  // 可选：跳转时附带的 project 参数
  projectId: { type: String, default: '' },
});
const emit = defineEmits(['click', 'navigate']);

const router = useRouter();
const liveCount = ref(0);
let timer = null;

const injected = computed(() => props.count !== null && props.count !== undefined && Number.isFinite(Number(props.count)));
const displayCount = computed(() => {
  const raw = injected.value ? Number(props.count) : Number(liveCount.value);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
});
const tooltip = computed(() => `待发布 ${displayCount.value}（点击前往「发布回写」核对 diff）`);

async function fetchCount() {
  try {
    const q = props.exact ? '?exact=1' : '';
    const data = await api('/publish/pending-count' + q);
    const n = Number(data && (data.pending_count ?? data.draft_count));
    liveCount.value = Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  } catch {
    // 加载失败静默降级：不弹错、不显示假数字
    liveCount.value = 0;
  }
}

function stopPolling() {
  if (timer) { clearInterval(timer); timer = null; }
}
function startPolling() {
  stopPolling();
  if (!injected.value && props.pollMs > 0) timer = setInterval(fetchCount, props.pollMs);
}

function onClick() {
  emit('click', displayCount.value);
  if (props.to) {
    const target = props.projectId ? `${props.to}?project=${encodeURIComponent(props.projectId)}` : props.to;
    emit('navigate', target);
    if (router && typeof router.push === 'function') router.push(target).catch(() => {});
  }
}

watch(() => [props.count, props.pollMs, props.exact], () => {
  if (injected.value) { stopPolling(); return; }
  startPolling();
  if (!injected.value) fetchCount();
});
onMounted(() => {
  if (injected.value) return;
  fetchCount();
  startPolling();
});
onUnmounted(stopPolling);
</script>

<style scoped>
.pending-badge {
  margin-left: auto;
  padding: 1px 7px;
  border: 1px solid var(--el-color-warning, #e6a23c);
  border-radius: 10px;
  background: var(--el-color-warning-light-9, #fdf6ec);
  color: var(--el-color-warning-dark-2, #b88230);
  font-size: 11px;
  line-height: 16px;
  cursor: pointer;
  white-space: nowrap;
}
.pending-badge:hover { filter: brightness(0.96); }
</style>
