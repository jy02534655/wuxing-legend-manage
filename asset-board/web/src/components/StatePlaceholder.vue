<template>
  <div
    class="state-placeholder"
    :class="[`is-${size}`, `state-${state}`]"
    :data-state="state"
    role="status"
    :aria-live="state === 'loading' ? 'polite' : 'assertive'"
  >
    <!-- 图标区：纯内联 SVG，零外部图片依赖；loading 用 CSS 旋转，不引入任何图片资源 -->
    <span class="state-placeholder__icon">
      <svg
        v-if="state !== 'loading'"
        class="state-icon"
        viewBox="0 0 24 24"
        width="28"
        height="28"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <!-- empty -->
        <template v-if="state === 'empty'">
          <path d="M4 7h16M4 12h16M4 17h10" />
        </template>
        <!-- error -->
        <template v-else-if="state === 'error'">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 8v5" />
          <circle cx="12" cy="16.5" r="0.6" fill="currentColor" stroke="none" />
        </template>
        <!-- forbidden -->
        <template v-else-if="state === 'forbidden'">
          <circle cx="12" cy="12" r="9" />
          <path d="M5.5 8.5 18.5 15.5M18.5 8.5 5.5 15.5" />
        </template>
        <!-- readonly_blocked -->
        <template v-else-if="state === 'readonly_blocked'">
          <rect x="4" y="5" width="16" height="14" rx="2" />
          <path d="M9 10h6M12 10v5" />
        </template>
        <!-- offline -->
        <template v-else-if="state === 'offline'">
          <path d="M3 12a9 9 0 0 1 15.5-6.2M21 12a9 9 0 0 1-15.5 6.2" />
          <path d="M18 5l3 3-3 3M6 19l-3-3 3-3" />
        </template>
      </svg>
      <span v-else class="state-spinner" aria-hidden="true"></span>
    </span>

    <div class="state-placeholder__body">
      <div class="state-placeholder__title">{{ title || display.text }}</div>
      <div v-if="description || display.suggestion" class="state-placeholder__desc">
        {{ description || display.suggestion }}
      </div>
      <div v-if="error || display.error" class="state-placeholder__error">
        {{ error || display.error }}
      </div>
      <!-- 缺图显式占位：与 PreviewImage.vue / cardModels.MISSING_LABEL 口径一致 -->
      <div v-if="missingImage" class="state-placeholder__missing">缺图</div>
    </div>

    <div class="state-placeholder__actions">
      <el-button
        v-if="retry"
        size="small"
        type="primary"
        plain
        @click="$emit('retry')"
      >{{ retryText }}</el-button>
      <slot name="actions" :state="state"></slot>
    </div>
  </div>
</template>

<script setup>
// StatePlaceholder — 全站状态占位基座（会话 CF / AB-PLAN-100 / AB-REQ-104 / A206）
// 六态：empty / loading / error / forbidden / readonly_blocked / offline
// 两尺寸：compact（行内/卡片内）/ full（整页空态）
// 可选重试动作（emit retry）与跳转动作插槽（#actions）；零外部图片依赖，缺图显式占位。
import { computed } from 'vue';
import { STATE, STATE_TEXT, STATE_SUGGESTION, describeState } from '../lib/stateModels.js';

const props = defineProps({
  state: { type: String, default: STATE.EMPTY },
  size: { type: String, default: 'compact' }, // 'compact' | 'full'
  title: { type: String, default: '' },
  description: { type: String, default: '' },
  error: { type: String, default: '' },
  retry: { type: Boolean, default: false },
  retryText: { type: String, default: '重试' },
  missingImage: { type: Boolean, default: false },
});

defineEmits(['retry']);

const display = computed(() => describeState(null, props.state));
</script>

<style scoped>
.state-placeholder {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 16px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--bg-card);
  color: var(--text-secondary);
}
.state-placeholder.is-full {
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  min-height: 220px;
  padding: 32px 20px;
}
.state-placeholder__icon {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  color: var(--text-tertiary);
}
.state-placeholder.is-full .state-placeholder__icon {
  width: 56px;
  height: 56px;
}
.state-icon { width: 28px; height: 28px; }
.state-placeholder__body { flex: 1 1 auto; min-width: 0; }
.state-placeholder.is-full .state-placeholder__body { width: 100%; }
.state-placeholder__title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
}
.state-placeholder.is-full .state-placeholder__title { font-size: 17px; }
.state-placeholder__desc {
  margin-top: 4px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-secondary);
}
.state-placeholder__error {
  margin-top: 6px;
  font-size: 12px;
  color: var(--danger);
}
.state-placeholder__missing {
  display: inline-block;
  margin-top: 6px;
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 8px;
  border: 1px solid var(--border);
  color: var(--text-secondary);
  background: var(--bg-tertiary);
}
.state-placeholder__actions {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 8px;
}
.state-placeholder.is-full .state-placeholder__actions { margin-top: 12px; }

.state-loading .state-placeholder__icon { color: var(--accent); }
.state-error .state-placeholder__icon { color: var(--danger); }
.state-forbidden .state-placeholder__icon { color: var(--warning); }
.state-readonly_blocked .state-placeholder__icon { color: var(--info); }
.state-offline .state-placeholder__icon { color: var(--warning); }
.state-empty .state-placeholder__icon { color: var(--text-tertiary); }

.state-spinner {
  width: 22px;
  height: 22px;
  border: 2px solid var(--border);
  border-top-color: var(--accent);
  border-radius: 50%;
  animation: state-spin 0.8s linear infinite;
}
@keyframes state-spin { to { transform: rotate(360deg); } }
</style>
