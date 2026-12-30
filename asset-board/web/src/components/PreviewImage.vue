<template>
  <div
    class="preview-image"
    :style="{ aspectRatio: ratio }"
    :data-missing="missing ? '1' : '0'"
    :data-reason="missing ? reason : ''"
    :data-state="missing ? 'missing' : 'ready'"
    role="img"
    :aria-label="missing ? missingTitle : (alt || '')"
  >
    <img
      v-if="!missing"
      :src="img.url"
      :alt="alt || ''"
      loading="lazy"
      decoding="async"
      :style="{ objectFit: fit }"
      @error="onError"
    />
    <div v-else class="preview-missing" :title="missingTitle">
      <span class="preview-missing__icon">▧</span>
      <span class="preview-missing__label">缺图</span>
    </div>
  </div>
</template>

<script>
// PreviewImage 纯逻辑（不依赖 Vue / DOM）：缺图原因文案。
// 与服务端 resolvePreview 的 reason 口径一致：no_icon / no_face / no_atlas / no_image / load_error。
export const MISSING_REASON_TEXT = {
  no_icon: '无图标',
  no_face: '无头像',
  no_atlas: '无图集',
  no_image: '无图片',
  load_error: '图片加载失败',
};

export function missingReasonText(reason) {
  const key = String(reason || '');
  return MISSING_REASON_TEXT[key] || key || '无图片';
}
</script>

<script setup>
// PreviewImage — 统一预览图：有图懒加载；缺图/无 url/加载失败一律显式占位 + 「缺图」标签，不伪造他图。
// X-2：占位带 data-missing=1 与 data-reason 原因；图片加载失败只回落到占位，绝不换用其他图片冒充。
import { computed, ref, watch } from 'vue';
import { normalizeImage, MISSING_LABEL } from '../lib/cardModels.js';

const props = defineProps({
  image: { type: Object, default: null },
  alt: { type: String, default: '' },
  ratio: { type: String, default: '1 / 1' },
  fit: { type: String, default: 'contain' },
});

const loadFailed = ref(false);
const img = computed(() => normalizeImage(props.image));
const missing = computed(() => img.value.missing || loadFailed.value);
const reason = computed(() => (img.value.missing ? img.value.reason : (loadFailed.value ? 'load_error' : '')));
const missingTitle = computed(() => `${MISSING_LABEL}：${missingReasonText(reason.value)}`);

function onError() {
  // 加载失败：显式占位（不换用其他图片，不伪造能显示的图）
  loadFailed.value = true;
}

watch(() => props.image && props.image.url, () => { loadFailed.value = false; });
</script>

<style scoped>
.preview-image {
  width: 100%;
  background: var(--bg-tertiary);
  border-radius: 6px;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  position: relative;
  border: 1px solid var(--border);
}
.preview-image img {
  width: 100%;
  height: 100%;
  display: block;
  image-rendering: pixelated;
}
.preview-missing {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  color: var(--text-secondary);
  background:
    repeating-linear-gradient(45deg, transparent, transparent 8px, rgba(128, 128, 128, 0.08) 8px, rgba(128, 128, 128, 0.08) 16px),
    var(--bg-tertiary);
}
.preview-missing__icon { font-size: 22px; opacity: 0.55; line-height: 1; }
.preview-missing__label {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 8px;
  border: 1px solid var(--border);
  color: var(--text-secondary);
  background: var(--bg-card);
}
</style>
