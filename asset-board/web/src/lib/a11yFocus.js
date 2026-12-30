// a11yFocus.js — 键盘焦点与 ARIA 播报工具（DC · AB-PLAN-123 / AB-REQ-127 / A229）
// 纯 DOM 工具，零外部依赖；兼容既有 ESC 关闭与 ?detail= 深链清理契约。
// 导出：trapFocus / restoreFocus / saveFocus / ariaLiveAnnounce / rovingTabIndex / bindRoving

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  '[tabindex]:not([tabindex="-1"])',
  '[contenteditable="true"]',
].join(',');

// 弹窗焦点陷阱：Tab/Shift+Tab 在容器内循环，ESC 交给 onEscape；返回解绑函数
export function trapFocus(container, { onEscape } = {}) {
  if (!container || typeof container.addEventListener !== 'function') return () => {};
  const focusable = () => Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR))
    .filter((el) => el.offsetParent !== null || el.getClientRects().length > 0 || el === document.activeElement);
  const onKeyDown = (ev) => {
    if (ev.key === 'Escape') {
      if (typeof onEscape === 'function') { onEscape(ev); return; }
      return;
    }
    if (ev.key !== 'Tab') return;
    const items = focusable();
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (ev.shiftKey) {
      if (active === first || !container.contains(active)) { ev.preventDefault(); last.focus(); }
    } else {
      if (active === last || !container.contains(active)) { ev.preventDefault(); first.focus(); }
    }
  };
  container.addEventListener('keydown', onKeyDown, true);
  return () => container.removeEventListener('keydown', onKeyDown, true);
}

// 焦点保存 / 恢复（弹窗关闭后把焦点还给触发元素）
let savedFocus = null;
export function saveFocus() {
  savedFocus = (typeof document !== 'undefined' && document.activeElement) || null;
  return savedFocus;
}
export function restoreFocus() {
  const el = savedFocus;
  savedFocus = null;
  if (el && typeof el.focus === 'function' && document && document.contains(el)) {
    try { el.focus(); } catch { /* noop */ }
  }
}

// 异步状态 aria-live 播报（惰性创建全局播报容器）
let liveRegion = null;
export function ariaLiveAnnounce(msg, { politeness = 'polite' } = {}) {
  if (msg === null || msg === undefined || msg === '') return;
  if (typeof document === 'undefined' || !document.body) return;
  if (!liveRegion || !liveRegion.isConnected) {
    liveRegion = document.createElement('div');
    liveRegion.setAttribute('aria-live', politeness);
    liveRegion.setAttribute('role', 'status');
    liveRegion.setAttribute('aria-atomic', 'true');
    liveRegion.style.cssText = 'position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0';
    document.body.appendChild(liveRegion);
  }
  liveRegion.textContent = '';
  setTimeout(() => { liveRegion.textContent = String(msg); }, 0);
}

// 漫游 tabindex：当前项 tabindex=0，其余 -1；返回当前索引
export function rovingTabIndex(items, { current = null } = {}) {
  const list = Array.isArray(items) ? items : [];
  let idx = list.findIndex((el) => el === current || (el && el.dataset && el.dataset.roving === 'true'));
  if (idx < 0) idx = list.findIndex((el) => el && el.tabIndex === 0);
  list.forEach((el, i) => { if (el) el.tabIndex = i === idx ? 0 : -1; });
  return idx;
}

// 漫游键盘绑定：左右/上下在项间移动，Enter/Space 激活；返回解绑函数
export function bindRoving(items, { onActivate } = {}) {
  const list = Array.isArray(items) ? items.filter(Boolean) : [];
  if (!list.length) return () => {};
  const onKeyDown = (ev) => {
    const idx = list.findIndex((el) => el === document.activeElement);
    if (idx < 0) return;
    if (ev.key === 'ArrowRight' || ev.key === 'ArrowDown') { ev.preventDefault(); const n = (idx + 1) % list.length; list[n].focus(); }
    else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowUp') { ev.preventDefault(); const n = (idx - 1 + list.length) % list.length; list[n].focus(); }
    else if (ev.key === 'Home') { ev.preventDefault(); list[0].focus(); }
    else if (ev.key === 'End') { ev.preventDefault(); list[list.length - 1].focus(); }
    else if ((ev.key === 'Enter' || ev.key === ' ') && typeof onActivate === 'function') { onActivate(list[idx], ev); }
  };
  const root = list[0] && list[0].parentElement;
  if (root) root.addEventListener('keydown', onKeyDown, true);
  return () => { if (root) root.removeEventListener('keydown', onKeyDown, true); };
}
