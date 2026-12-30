<template>
  <!-- AJ-2（AB-PLAN-54 / A160）：快捷键帮助浮层，键位与中文说明全部来自 lib/shortcuts.js 单一来源 -->
  <el-dialog
    :model-value="modelValue"
    class="shortcut-overlay"
    title="键盘快捷键"
    width="min(620px, 92vw)"
    top="10vh"
    :close-on-click-modal="true"
    :close-on-press-escape="false"
    append-to-body
    destroy-on-close
    @update:model-value="onVisible"
    @close="onClose"
    @closed="onClosed"
  >
    <div class="shortcut-overlay__intro">仅在非输入区触发单键快捷键；Ctrl/⌘ + K 等组合键在输入框内同样可用。所有快捷键均为只读导航能力，不执行保存或发布。</div>
    <div v-for="g in groups" :key="g.group" class="shortcut-overlay__group">
      <div class="shortcut-overlay__group-title">{{ g.group }}</div>
      <div v-for="item in g.items" :key="item.action" class="shortcut-overlay__row">
        <div class="shortcut-overlay__keys">
          <kbd v-for="(cap, i) in item.keyCaps" :key="i" class="shortcut-overlay__cap">{{ cap }}</kbd>
        </div>
        <div class="shortcut-overlay__desc">
          <span class="shortcut-overlay__label">{{ item.label }}</span>
          <span class="shortcut-overlay__hint">{{ item.description }}</span>
        </div>
      </div>
    </div>
    <template #footer>
      <span class="shortcut-overlay__foot">按 Esc 关闭（大弹窗打开时先关大弹窗）</span>
      <el-button @click="close">关闭</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { DEFAULT_SHORTCUTS, groupedShortcuts, isEditableTarget, matchShortcut } from '../lib/shortcuts.js';

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  // C 挂载时传入：大弹窗（DetailDialog）打开时为 true，ESC 优先交给大弹窗
  dialogOpen: { type: Boolean, default: false },
  // 可选：由宿主传入自定义键位表（默认使用 DEFAULT_SHORTCUTS 单一来源）
  bindings: { type: Array, default: () => DEFAULT_SHORTCUTS },
});
const emit = defineEmits(['update:modelValue', 'close']);

const groups = computed(() => groupedShortcuts(props.bindings));
let openerEl = null;

// 与 X 的 DetailDialog.vue 一致：焦点元素仍在文档中且可聚焦才恢复
function canRestoreFocus(el) {
  if (!el || typeof el.focus !== 'function') return false;
  if (el.isConnected === false) return false;
  return true;
}

function captureOpener() {
  try {
    const active = document.activeElement;
    openerEl = active && active !== document.body && typeof active.focus === 'function' ? active : null;
  } catch {
    openerEl = null;
  }
}

function restoreFocus() {
  if (!canRestoreFocus(openerEl)) return;
  try { openerEl.focus({ preventScroll: true }); } catch { try { openerEl.focus(); } catch { /* 忽略 */ } }
  openerEl = null;
}

function close() {
  emit('update:modelValue', false);
  emit('close');
}

function onVisible(v) {
  if (v === false) emit('update:modelValue', false);
}
function onClose() {
  nextTick(() => { setTimeout(restoreFocus, 0); });
}
function onClosed() {
  nextTick(() => { setTimeout(restoreFocus, 0); });
}

// ESC 优先级：大弹窗先关（由 DetailDialog 的 before-close / close-on-press-escape 处理，含未保存二次确认）；
// 本浮层仅在没有大弹窗打开时消费 ESC；输入框内不触发单键帮忙键。
function onKeydown(e) {
  if (!props.modelValue) return;
  if (e.key === 'Escape' && !props.dialogOpen) {
    e.preventDefault();
    close();
    return;
  }
  if (isEditableTarget(e)) return;
  const action = matchShortcut(e, [{ action: 'help', group: '通用', label: '帮助', bindings: [{ key: '?', shift: true }, { key: 'F1' }] }]);
  if (action === 'help') {
    e.preventDefault();
    close();
  }
}

watch(() => props.modelValue, (v) => { if (v) captureOpener(); }, { immediate: true });
onMounted(() => { window.addEventListener('keydown', onKeydown, true); });
onUnmounted(() => { window.removeEventListener('keydown', onKeydown, true); });

// 宿主可用 ref 调用 open/close
defineExpose({ open: () => emit('update:modelValue', true), close });
</script>

<style scoped>
.shortcut-overlay__intro { color: var(--text-secondary); font-size: 12px; margin-bottom: 14px; line-height: 1.6; }
.shortcut-overlay__group { margin-bottom: 14px; }
.shortcut-overlay__group-title { font-weight: 600; font-size: 13px; margin-bottom: 8px; padding-left: 8px; border-left: 3px solid var(--primary, #409eff); }
.shortcut-overlay__row { display: flex; align-items: center; gap: 14px; padding: 6px 4px; border-bottom: 1px dashed var(--border); }
.shortcut-overlay__keys { flex: none; min-width: 136px; display: flex; gap: 4px; flex-wrap: wrap; }
.shortcut-overlay__cap { display: inline-block; padding: 2px 7px; border: 1px solid var(--border); border-bottom-width: 2px; border-radius: 4px; background: var(--bg-secondary); font-family: Consolas, monospace; font-size: 12px; line-height: 18px; }
.shortcut-overlay__desc { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.shortcut-overlay__label { font-size: 13px; font-weight: 500; }
.shortcut-overlay__hint { color: var(--text-secondary); font-size: 11px; }
.shortcut-overlay__foot { color: var(--text-secondary); font-size: 12px; margin-right: 12px; }
</style>
