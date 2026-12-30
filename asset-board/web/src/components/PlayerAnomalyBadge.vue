<template>
  <div class="player-anomaly-badge" :class="`severity--${severity}`" :title="digest" @click="toggle">
    <svg class="badge-icon" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M12 9v4" />
      <circle cx="12" cy="16.5" r="0.6" fill="currentColor" stroke="none" />
      <path d="M10.3 3.8 2.6 17.2A2 2 0 0 0 4.3 20h15.4a2 2 0 0 0 1.7-2.8L13.7 3.8a2 2 0 0 0-3.4 0z" />
    </svg>
    <span class="badge-text">{{ label }}</span>
    <span v-if="expanded" class="badge-list">
      <div v-for="item in items" :key="item.key" class="badge-list__item">
        <strong>{{ item.class }} · {{ item.layer }} · {{ item.action }}</strong>
        <span>[{{ item.code }}] {{ item.message }}</span>
      </div>
      <div v-if="!items.length" class="badge-list__empty">未发现异常</div>
    </span>
  </div>
</template>

<script setup>
import { ref, computed } from 'vue';
import { buildPlayerAnomalyView, playerAnomalyDigest } from '../lib/playerAnomalyView.js';

const props = defineProps({
  results: { type: Array, default: () => [] },
});

const expanded = ref(false);
const view = computed(() => buildPlayerAnomalyView(props.results));
const digest = computed(() => playerAnomalyDigest(view.value));
const severity = computed(() => view.value.summary.overall);
const label = computed(() => {
  const s = view.value.summary;
  if (s.overall === 'clean') return '八面图正常';
  return `八面图异常 ${s.anomalyCount}`;
});
const items = computed(() =>
  view.value.all.slice(0, 50).map((a, i) => ({ key: i, ...a }))
);

function toggle() { expanded.value = !expanded.value; }
</script>

<style scoped>
.player-anomaly-badge { display: inline-flex; align-items: center; gap: 6px; padding: 2px 8px; border-radius: 999px; font-size: 12px; cursor: pointer; border: 1px solid rgba(0,0,0,0.12); }
.severity--high { color: #b03a2e; background: rgba(176,58,46,0.1); }
.severity--medium { color: #9a6a00; background: rgba(200,150,60,0.12); }
.severity--low { color: #6a7a5a; background: rgba(120,160,120,0.12); }
.severity--clean { color: #4a7a5a; background: rgba(90,150,110,0.1); }
.badge-list { position: absolute; margin-top: 6px; padding: 8px; border-radius: 8px; border: 1px solid rgba(0,0,0,0.12); background: var(--bg-card, #fff); min-width: 280px; max-height: 320px; overflow: auto; z-index: 20; }
.badge-list__item { display: flex; flex-direction: column; gap: 2px; padding: 4px 0; border-bottom: 1px dashed rgba(0,0,0,0.08); font-size: 12px; }
.badge-list__empty { padding: 8px; font-size: 12px; opacity: 0.7; }
</style>