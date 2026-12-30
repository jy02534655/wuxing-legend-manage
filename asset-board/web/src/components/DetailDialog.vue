<template>
  <el-dialog
    :model-value="modelValue"
    :class="['detail-dialog', 'asset-detail-dialog', size === 'wide' ? 'is-wide' : 'is-default']"
    :width="width"
    top="5vh"
    :show-close="false"
    :close-on-click-modal="false"
    :close-on-press-escape="true"
    :before-close="onBeforeClose"
    append-to-body
    destroy-on-close
    @update:model-value="onVisible"
    @close="onClose"
    @closed="onClosed"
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
      <div ref="scrollBox" class="detail-scroll ad-scroll">
        <slot :name="'tab-' + localTab" :tab="currentTab">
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

<script>
// DetailDialog 纯逻辑（不依赖 Vue / DOM）：hash 路由 query 读写与焦点可恢复性判定。
// X-1：不引 vue-router（各业务页自有路由写法），深链读写走 history API，避免与页面级路由互相覆盖。
export const DETAIL_QUERY_KEY = 'detail';

function safeDecode(text) {
  const raw = String(text == null ? '' : text).replace(/\+/g, ' ');
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

// 解析 hash 路由 query：'#/items?detail=ri:1&page=2' → { path: '#/items', params: { detail: 'ri:1', page: '2' } }
export function splitHashQuery(hash) {
  const h = String(hash || '');
  const i = h.indexOf('?');
  if (i < 0) return { path: h, params: {} };
  const params = {};
  for (const seg of h.slice(i + 1).split('&')) {
    if (!seg) continue;
    const j = seg.indexOf('=');
    const key = safeDecode(j < 0 ? seg : seg.slice(0, j));
    const value = j < 0 ? '' : safeDecode(seg.slice(j + 1));
    if (key) params[key] = value;
  }
  return { path: h.slice(0, i), params };
}

// 写回 hash query：value 为 null / '' 时删除该参数；其余参数原样保留
export function setHashQueryParam(hash, name, value) {
  const parsed = splitHashQuery(hash);
  const params = parsed.params;
  if (value === null || value === undefined || value === '') delete params[name];
  else params[name] = String(value);
  const keys = Object.keys(params);
  if (!keys.length) return parsed.path;
  return parsed.path + '?' + keys.map((k) => encodeURIComponent(k) + '=' + encodeURIComponent(params[k])).join('&');
}

// 焦点是否仍可恢复（元素仍在文档中且可聚焦）
export function canRestoreFocus(el) {
  if (!el || typeof el.focus !== 'function') return false;
  if (el.isConnected === false) return false;
  return true;
}
</script>

<script setup>
// DetailDialog — 大弹窗骨架（参考 dev-board plan/detail.vue）：自绘头部（图 + 名称 + 徽标）+ el-tabs + 滚动区 + 底部操作。
// X-1 统一口径：
//   1) ESC 关闭（close-on-press-escape + before-close，未保存时二次确认，与 ✕ / 关闭按钮同一路径）；
//   2) 打开时记录焦点元素与页面滚动位置，关闭后恢复；
//   3) ?detail= 深链：打开时记录 URL 上的深链值，关闭时按「路径 + 值」一致才清理，避免误删别的页面同名字段；
//   4) 头部自绘 + el-tabs + footer 按 publishable 显示「保存并发布」；
//   5) 本组件不渲染整包 JSON（页面级「完整 JSON」页签由各业务页自行决定）。
import { computed, nextTick, ref, watch } from 'vue';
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
  // 深链键：传入后由本组件统一写入 ?detail=<detailKey> 并在关闭时清理（不传则不接管 URL）
  detailKey: { type: String, default: '' },
  // 焦点回退选择器：打开前的焦点元素已失效时使用
  focusFallback: { type: String, default: '' },
});
const emit = defineEmits(['update:modelValue', 'update:activeTab', 'close', 'save-and-publish']);

const width = computed(() => (props.size === 'wide' ? 'min(1480px, 96vw)' : 'min(1280px, 94vw)'));
const localTab = ref(props.activeTab || (props.tabs[0] && props.tabs[0].name) || '');
const currentTab = computed(() => (props.tabs || []).find((t) => t.name === localTab.value) || props.tabs[0] || { name: '', label: '' });
// 内部记录是否有未保存更改由面板通过 slot 自行提示；这里提供显式 dirty 标记供页面使用
const dirty = ref(false);
defineExpose({ setDirty: (v) => { dirty.value = !!v; } });

const scrollBox = ref(null);       // 弹窗内部滚动区
let openerEl = null;               // 打开前的焦点元素
let savedScroll = null;            // 打开前的页面滚动位置 { el, top, left }
let closedEmitted = false;         // 同一次关闭只发一次 close
let deepLinkParam = null;          // 打开时 URL 上的 ?detail= 值
let deepLinkPath = '';             // 打开时的路由路径
const tabScroll = new Map();       // 页签 → 内部滚动位置

function scrollRoot() {
  if (typeof document === 'undefined') return null;
  return document.querySelector('.content') || document.scrollingElement || document.documentElement;
}
function currentHash() {
  return (typeof location !== 'undefined' && location.hash) ? location.hash : '';
}

// 打开时记录：焦点元素 + 页面滚动位置 + 深链参数
function captureOpenState() {
  try {
    const active = document.activeElement;
    openerEl = active && active !== document.body && typeof active.focus === 'function' ? active : null;
  } catch {
    openerEl = null;
  }
  const el = scrollRoot();
  savedScroll = el ? { el: el, top: el.scrollTop || 0, left: el.scrollLeft || 0 } : null;
  closedEmitted = false;
  tabScroll.clear();
  const parsed = splitHashQuery(currentHash());
  deepLinkPath = parsed.path;
  deepLinkParam = Object.prototype.hasOwnProperty.call(parsed.params, DETAIL_QUERY_KEY)
    ? parsed.params[DETAIL_QUERY_KEY]
    : null;
  if (props.detailKey) writeDeepLink(props.detailKey);
}

// 写入深链 ?detail=<key>（由本组件接管 URL 时使用）
function writeDeepLink(key) {
  const next = setHashQueryParam(currentHash(), DETAIL_QUERY_KEY, key);
  if (next === currentHash()) return;
  try {
    history.replaceState(history.state, '', next);
    deepLinkParam = String(key);
  } catch {
    /* 忽略 history 写入失败（不影响弹窗本身） */
  }
}

// 关闭清理：仅当路径与深链值都与打开时一致才删除（避免误删别的页面同名字段）
function clearDeepLink() {
  const parsed = splitHashQuery(currentHash());
  if (parsed.path !== deepLinkPath) return;
  if (parsed.params[DETAIL_QUERY_KEY] !== deepLinkParam) return;
  if (deepLinkParam === null) return;
  const next = setHashQueryParam(currentHash(), DETAIL_QUERY_KEY, null);
  if (next === currentHash()) return;
  try {
    history.replaceState(history.state, '', next);
  } catch {
    /* 忽略 */
  }
}

// 关闭后恢复焦点与页面滚动位置
function restoreOpenState() {
  let target = openerEl;
  if (!canRestoreFocus(target) && props.focusFallback && typeof document !== 'undefined') {
    target = document.querySelector(props.focusFallback);
  }
  if (canRestoreFocus(target)) {
    try {
      target.focus({ preventScroll: true });
    } catch {
      try { target.focus(); } catch { /* 忽略 */ }
    }
  }
  if (savedScroll && savedScroll.el) {
    try {
      savedScroll.el.scrollTop = savedScroll.top;
      savedScroll.el.scrollLeft = savedScroll.left;
    } catch {
      /* 忽略 */
    }
  }
}

function emitCloseOnce() {
  if (closedEmitted) return;
  closedEmitted = true;
  emit('close');
}

function onVisible(v) {
  emit('update:modelValue', v);
  if (!v) emitCloseOnce();
}
function onClose() {
  emitCloseOnce();
  clearDeepLink();
  nextTick(() => { setTimeout(restoreOpenState, 0); });
}
function onClosed() {
  // 关闭动画结束后再恢复一次（焦点陷阱此时已释放）
  nextTick(() => { setTimeout(restoreOpenState, 0); });
}

const isDirty = computed(() => props.dirty || dirty.value);

// ESC / 右上角关闭 / 底部「关闭」统一走同一条路径：未保存时二次确认
async function requestClose() {
  if (isDirty.value) {
    try {
      await ElMessageBox.confirm('有未保存的修改，确定关闭？', '关闭确认', { type: 'warning', confirmButtonText: '关闭', cancelButtonText: '继续编辑' });
    } catch {
      return false;
    }
  }
  finishClose();
  return true;
}
function finishClose() {
  emit('update:modelValue', false);
  emitCloseOnce();
}
// Element Plus 的 ESC 关闭入口（before-close）：确认后调用 done 才会真正关闭
function onBeforeClose(done) {
  requestClose().then((proceed) => {
    if (proceed && typeof done === 'function') done();
  });
}

function saveTabScroll() {
  const el = scrollBox.value;
  if (el && localTab.value) tabScroll.set(localTab.value, el.scrollTop);
}
function restoreTabScroll() {
  const el = scrollBox.value;
  if (!el) return;
  const top = tabScroll.get(localTab.value);
  if (top) el.scrollTop = top;
}
function onTab(name) {
  saveTabScroll();
  localTab.value = name;
  emit('update:activeTab', name);
  nextTick(restoreTabScroll);
}

watch(() => props.activeTab, (v) => { if (v !== undefined && v !== null) localTab.value = v; }, { immediate: true });
watch(() => props.modelValue, (v) => {
  if (!v) return;
  localTab.value = props.activeTab || localTab.value || (props.tabs[0] && props.tabs[0].name) || '';
  captureOpenState();
});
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
