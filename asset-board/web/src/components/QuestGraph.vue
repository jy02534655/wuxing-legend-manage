<template>
  <div class="quest-graph">
    <!-- A-0 桩：A-11 实现 SVG 边层 + HTML 节点层 -->
    <div v-if="!nodes.length" class="qg-empty">暂无任务图数据</div>
  </div>
</template>

<script setup>
import { computed } from 'vue';

const props = defineProps({
  quests: { type: Array, default: () => [] },
  issues: { type: Array, default: () => [] },
  npcNames: { type: Object, default: () => ({}) },
  highlightKey: { type: String, default: '' },
});
const emit = defineEmits(['open']);
const nodes = computed(() => []);
</script>

<style scoped>
.quest-graph { position: relative; overflow: auto; min-height: 240px; }
.qg-empty { color: var(--text-secondary); font-size: 12px; padding: 24px; text-align: center; }
</style>
