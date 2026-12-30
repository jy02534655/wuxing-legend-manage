<template>
  <el-dialog
    :model-value="modelValue"
    :class="['detail-dialog', 'asset-detail-dialog', size === 'wide' ? 'is-wide' : 'is-default']"
    :width="width"
    top="5vh"
    :show-close="false"
    :close-on-click-modal="false"
    :close-on-press-escape="false"
    append-to-body
    destroy-on-close
    @update:model-value="onVisible"
    @close="onClose"
  >
    <template #header>
      <div class="ad-head">
        <div class="ad-head__media">
          <PreviewImage :image="image" :alt="title" ratio="1 / 1" fit="contain" />
        </div>
        <div class="ad-head__info">
          <div class="ad-head__title">
            <span class="ad-head__name">{{ title || '加载中…' }}</span>
            <el-tag v-for="b in badges || []" :key="b.label" size="small" :type="b.type || 'info'" effect="plain">{{ b.label }}</el-tag>
          </div>
          <div v-if="subtitle" class="ad-head__subtitle">{{ subtitle }}</div>
        </div>
        <el-button class="ad-head__close" text circle aria-label="关闭" @click="requestClose">✕</el-button>
      </div>
    </template>

    <div v-loading="loading" class="ad-body">
      <el-tabs v-if="(tabs || []).length" :model-value="localTab" class="ad-tabs ad-tabs--bar" @update:model-value="onTab">
        <el-tab-pane v-for="tab in tabs" :key="tab.name" :name="tab.name" :label="tab.label" />
      </el-tabs>
      <!-- 页签内容只实例化一次（面板内状态在切换页签时保持：如地图区域点选联动） -->
      <div class="detail-scroll ad-scroll">
        <slot :name="`tab-${localTab}`" :tab="currentTab">
          <slot :active-tab="localTab" :tab="currentTab" />
        </slot>
      </div>
    </div>

    <template #footer>
      <div class="detail-actions ad-actions">
        <slot name="footer">
          <el-button @click="requestClose">关闭</el-button>
        </slot>
        <el-button v-if="publishable" type="success" @click="emit('save-and-publish')">保存并发布</el-button>
      </div>
    </template>
  </el-dialog>
</template>

<script setup>
// DetailDialog — 大弹窗骨架（参考 dev-board plan/detail.vue）：自绘头部（图 + 名称 + 徽标）+ el-tabs + 滚动区 + 底部操作。
// 不负责 URL 同步（由调用页面写 ?detail=<uid>）。
import { computed, ref, watch } from 'vue';
import { ElMessageBox } from 'element-plus';
import PreviewImage from './PreviewImage.vue';

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  title: { type: String, default: '' },
  subtitle: { type: String, default: '' },
  image: { type: Object, default: null },
  badges: { type: Array, default: () => [] },
  tabs: { type: Array, default: () => [] },
  activeTab: { type: String, default: '' },
  loading: { type: Boolean, default: false },
  size: { type: String, default: 'default' },
  dirty: { type: Boolean, default: false },
  // P2（AB-PLAN-24）：只读分类（equip_set / 5 个 R 层分类 / monster）不传或传 false → 隐藏「保存并发布」
  publishable: { type: Boolean, default: false },
});
const emit = defineEmits(['update:modelValue', 'update:activeTab', 'close', 'save-and-publish']);

const width = computed(() => (props.size === 'wide' ? 'min(1480px, 96vw)' : 'min(1280px, 94vw)'));
const localTab = ref(props.activeTab || (props.tabs[0] && props.tabs[0].name) || '');
const currentTab = computed(() => (props.tabs || []).find((t) => t.name === localTab.value) || props.tabs[0] || { name: '', label: '' });
// 内部记录是否有未保存更改由面板通过 slot 自行提示；这里提供显式 dirty 标记供页面使用
const dirty = ref(false);
defineExpose({ setDirty: (v) => { dirty.value = !!v; } });

watch(() => props.activeTab, (v) => { if (v !== undefined && v !== null) localTab.value = v; }, { immediate: true });
watch(() => props.modelValue, (v) => { if (v) localTab.value = props.activeTab || localTab.value || (props.tabs[0] && props.tabs[0].name) || ''; });

function onVisible(v) {
  emit('update:modelValue', v);
  if (!v) emit('close');
}
function onTab(name) {
  localTab.value = name;
  emit('update:activeTab', name);
}

const isDirty = computed(() => props.dirty || dirty.value);

async function requestClose() {
  if (isDirty.value) {
    try {
      await ElMessageBox.confirm('有未保存的修改，确定关闭？', '关闭确认', { type: 'warning', confirmButtonText: '关闭', cancelButtonText: '继续编辑' });
    } catch { return; }
  }
  emit('update:modelValue', false);
  emit('close');
}
function onClose() {
  emit('close');
}
</script>

<style scoped>
.ad-head { display: flex; align-items: center; gap: 12px; min-width: 0; }
.ad-head__media { width: 56px; height: 56px; flex: none; }
.ad-head__media :deep(.preview-image) { width: 56px; height: 56px; }
.ad-head__info { flex: 1; min-width: 0; }
.ad-head__title { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.ad-head__name { font-size: 18px; font-weight: 700; line-height: 1.3; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
.ad-head__subtitle { color: var(--text-secondary); font-size: 12px; margin-top: 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ad-head__close { flex: none; font-size: 16px; }
.ad-body { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }
.ad-tabs--bar { flex: none; }
.ad-tabs--bar :deep(.el-tabs__header) { margin-bottom: 6px; }
.ad-scroll { flex: 1; min-height: 0; overflow-y: auto; padding-right: 4px; padding-bottom: 8px; }
.ad-actions { display: flex; gap: 8px; justify-content: center; flex-wrap: wrap; }
</style>

<style>
.el-dialog.asset-detail-dialog {
  display: flex; flex-direction: column; height: 90vh; max-height: 90vh; margin: 0 auto; padding: 0; overflow: hidden; border-radius: 10px;
}
.el-dialog.asset-detail-dialog .el-dialog__header { flex: none; margin: 0; padding: 12px 16px; border-bottom: 1px solid var(--border); background: var(--bg-secondary); }
.el-dialog.asset-detail-dialog .el-dialog__body { flex: 1; min-height: 0; overflow: hidden; display: flex; flex-direction: column; padding: 10px 16px 0; }
.el-dialog.asset-detail-dialog .el-dialog__footer { flex: none; padding: 10px 16px; border-top: 1px solid var(--border); background: var(--bg-primary); }
</style>
