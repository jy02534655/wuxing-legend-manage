<template>
  <div
    class="asset-card"
    :class="{ selected, selectable }"
    :data-uid="model.uid"
    :data-kind="model.kind"
    :data-missing="model.image.missing ? '1' : '0'"
    :data-missing-reason="model.image.missing ? model.image.reason : ''"
    role="button"
    tabindex="0"
    :aria-label="model.title"
    @click="$emit('open', item)"
    @keyup.enter="$emit('open', item)"
  >
    <div class="asset-card__media">
      <MapThumb
        v-if="model.kind === 'map'"
        :asset-id="model.asset_id"
        :compact="true"
        :show-hotspots="true"
      />
      <PreviewImage
        v-else
        :image="model.image"
        :alt="model.title"
        :ratio="ratio"
        fit="contain"
      />
      <el-checkbox
        v-if="selectable"
        class="asset-card__check"
        :model-value="selected"
        @click.stop
        @change="$emit('toggle-select', item)"
      />
      <div v-if="model.badges.length" class="asset-card__badges">
        <el-tag v-for="b in model.badges" :key="b.label" size="small" :type="b.type" effect="plain">{{ b.label }}</el-tag>
      </div>
    </div>

    <div class="asset-card__body">
      <div class="asset-card__title" :title="model.title">
        <span class="asset-card__name">{{ model.title }}</span>
        <el-tag size="small" :type="model.statusType" effect="plain" class="asset-card__status">{{ model.statusLabel }}</el-tag>
      </div>
      <div class="asset-card__subtitle" :title="model.subtitle">{{ model.subtitle || '—' }}</div>
      <div v-if="model.stats.length" class="asset-card__stats">
        <div v-for="s in model.stats.slice(0, 4)" :key="s.label" class="asset-card__stat" :title="`${s.label}：${s.value}`">
          <span class="asset-card__stat-label">{{ s.label }}</span>
          <span class="asset-card__stat-value">{{ s.value }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
// AssetCard — 纯展示卡片：预览图（缺图占位）+ 标题 + 副标题 + 2–4 项关键属性 + 徽标 + 状态
// X-2：缺图状态透出到卡片根节点（data-missing=1 + data-missing-reason 原因）；长标题省略、关键属性最多 4 项。
import { computed } from 'vue';
import PreviewImage from './PreviewImage.vue';
import MapThumb from './MapThumb.vue';
import { toCardModel } from '../lib/cardModels.js';

const props = defineProps({
  item: { type: Object, required: true },
  selectable: { type: Boolean, default: false },
  selected: { type: Boolean, default: false },
});
defineEmits(['open', 'toggle-select']);

const model = computed(() => toCardModel(props.item));
const ratio = computed(() => (model.value.kind === 'map' ? '16 / 9' : '1 / 1'));
</script>

<style scoped>
.asset-card {
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: 8px;
  overflow: hidden;
  cursor: pointer;
  transition: box-shadow 0.15s, border-color 0.15s, transform 0.15s;
  display: flex;
  flex-direction: column;
  min-width: 0;
  content-visibility: auto;
  contain-intrinsic-size: 190px 250px;
}
.asset-card:hover { box-shadow: var(--shadow-sm, 0 2px 10px rgba(0, 0, 0, 0.12)); border-color: var(--accent); }
.asset-card:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.asset-card.selected { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent) inset; }
.asset-card__media { position: relative; padding: 8px 8px 0; }
.asset-card__check { position: absolute; left: 14px; top: 14px; z-index: 2; background: var(--bg-card); border-radius: 3px; padding: 0 2px; }
.asset-card__badges {
  position: absolute; right: 12px; top: 12px; z-index: 2; display: flex; gap: 4px; flex-wrap: wrap; justify-content: flex-end; max-width: 75%;
}
.asset-card__body { padding: 8px 10px 10px; display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.asset-card__title { display: flex; align-items: center; gap: 6px; min-width: 0; }
.asset-card__name { font-weight: 600; font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; min-width: 0; }
.asset-card__status { flex: none; }
.asset-card__subtitle { color: var(--text-secondary); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.asset-card__stats { display: flex; flex-wrap: wrap; gap: 4px 10px; margin-top: 2px; }
.asset-card__stat { display: flex; align-items: baseline; gap: 3px; font-size: 12px; min-width: 0; }
.asset-card__stat-label { color: var(--text-secondary); }
.asset-card__stat-value { color: var(--text-primary); font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 130px; }
</style>
