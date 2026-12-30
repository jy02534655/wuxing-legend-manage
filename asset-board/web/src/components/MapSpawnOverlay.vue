<template>
  <div class="map-spawn-overlay" :class="{ 'is-hidden': !visible }">
    <div class="map-spawn-overlay__legend">
      <span class="legend-item"><i class="dot dot--high"></i>高密</span>
      <span class="legend-item"><i class="dot dot--mid"></i>中密</span>
      <span class="legend-item"><i class="dot dot--low"></i>低密</span>
      <span class="legend-item"><i class="dot dot--none"></i>无刷怪数据</span>
    </div>
    <div class="map-spawn-overlay__regions">
      <div
        v-for="r in layout"
        :key="`${r.map_id}:${r.region_id}`"
        class="region-chip"
        :class="[`heat-${r.heat_level}`, { 'is-boss': r.is_boss_region }]"
        :title="regionTitle(r)"
      >
        <span class="region-chip__name">{{ r.region_description || r.region_id }}</span>
        <span class="region-chip__meta">
          <template v-if="r.no_spawn_data">无刷怪数据</template>
          <template v-else>
            {{ r.total_weight }} 只
            <template v-if="r.top_monsters.length"> · {{ topLabel(r) }}</template>
          </template>
        </span>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { buildSpawnOverlayLayout } from '../lib/mapSpawnOverlay.js';

const props = defineProps({
  spawnModel: { type: Object, default: () => ({}) },
  visible: { type: Boolean, default: true },
  topN: { type: Number, default: 3 },
});

const layout = computed(() => buildSpawnOverlayLayout(props.spawnModel, { topN: props.topN }));

function topLabel(r) {
  return r.top_monsters.map((m) => `${m.kind} ${Math.round(m.share * 100)}%`).join(' · ');
}
function regionTitle(r) {
  if (r.no_spawn_data) return `${r.region_description || r.region_id}：无刷怪数据`;
  return `${r.region_description || r.region_id}（${r.total_weight} 只）${r.top_monsters.length ? ' · ' + topLabel(r) : ''}`;
}
</script>

<style scoped>
.map-spawn-overlay { padding: 8px 10px; }
.map-spawn-overlay.is-hidden { display: none; }
.legend-item { display: inline-flex; align-items: center; gap: 4px; margin-right: 12px; font-size: 12px; }
.dot { width: 10px; height: 10px; border-radius: 50%; display: inline-block; }
.dot--high { background: rgba(180, 60, 40, 0.55); }
.dot--mid { background: rgba(200, 150, 60, 0.5); }
.dot--low { background: rgba(120, 160, 120, 0.5); }
.dot--none { background: rgba(150, 150, 150, 0.35); }
.region-chip { display: flex; justify-content: space-between; gap: 8px; padding: 4px 8px; margin: 3px 0; border-radius: 6px; font-size: 12px; border: 1px solid rgba(0,0,0,0.08); }
.heat-3 { background: rgba(180, 60, 40, 0.12); }
.heat-2 { background: rgba(200, 150, 60, 0.12); }
.heat-1 { background: rgba(120, 160, 120, 0.12); }
.heat-0 { background: rgba(150, 150, 150, 0.08); }
.is-boss { border-color: rgba(180, 60, 40, 0.5); }
.region-chip__name { font-weight: 600; }
.region-chip__meta { opacity: 0.8; }
</style>