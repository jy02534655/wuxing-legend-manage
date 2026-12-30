// shortcuts.js — 会话 AJ（AB-PLAN-54 / A160）：全局键盘快捷键单一来源与匹配纯函数
// 口径：仅导航/只读动作（open_search / close_dialog / help / prev_page / next_page / toggle_view），
// 无写操作、不绕过两步发布确认；输入聚焦时抑制单键，Ctrl/Cmd 组合键跨平台可用。
// 与 DetailDialog.vue 的 ESC 优先级：大弹窗打开时先由弹窗消费 ESC 关闭，帮助浮层仅在没有打开弹窗时响应。

export const ALLOWED_ACTIONS = Object.freeze([
  'open_search', 'close_dialog', 'help', 'prev_page', 'next_page', 'toggle_view',
]);

// 分组顺序即帮助浮层展示顺序
export const SHORTCUT_GROUPS = Object.freeze(['通用', '导航与视图']);

// 键位、中文说明与分组单一来源（binding: { key, mod?, ctrl?, meta?, alt?, shift? }）
// mod 表示跨平台命令键：Windows/Linux 为 Ctrl，macOS 为 ⌘，匹配时两者都接受。
export const DEFAULT_SHORTCUTS = Object.freeze([
  {
    action: 'open_search', group: '通用', label: '打开全局搜索',
    description: '聚焦搜索框；不含任何写操作', allowInInput: true,
    bindings: [{ key: 'k', mod: true }],
  },
  {
    action: 'help', group: '通用', label: '打开 / 关闭快捷键帮助',
    description: '按分组查看键帽与中文说明', allowInInput: false,
    bindings: [{ key: '?', shift: true }, { key: 'F1' }],
  },
  {
    action: 'close_dialog', group: '通用', label: '关闭当前弹窗',
    description: '大弹窗打开时优先关闭弹窗（未保存时仍走二次确认）', allowInInput: true,
    bindings: [{ key: 'Escape' }],
  },
  {
    action: 'prev_page', group: '导航与视图', label: '上一页',
    description: '列表分页向前翻页', allowInInput: false,
    bindings: [{ key: 'ArrowLeft', alt: true }],
  },
  {
    action: 'next_page', group: '导航与视图', label: '下一页',
    description: '列表分页向后翻页', allowInInput: false,
    bindings: [{ key: 'ArrowRight', alt: true }],
  },
  {
    action: 'toggle_view', group: '导航与视图', label: '切换卡片 / 表格视图',
    description: '仅切换展示形态，不修改数据', allowInInput: false,
    bindings: [{ key: 'v' }],
  },
]);

/** 判断事件目标是否处于可编辑输入区（input / textarea / select / contenteditable） */
export function isEditableTarget(event) {
  const t = event && event.target;
  if (!t || typeof t !== 'object') return false;
  const tag = typeof t.tagName === 'string' ? t.tagName.toUpperCase() : '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (t.isContentEditable === true) return true;
  if (typeof t.getAttribute === 'function' && t.getAttribute('contenteditable') === 'true') return true;
  if (typeof t.closest === 'function') {
    try { if (t.closest('input, textarea, select, [contenteditable="true"]')) return true; } catch { /* noop */ }
  }
  return false;
}

/** 是否带有命令类修饰键（Ctrl / Cmd / Alt）；Shift 单独不算命令键（打字会带 Shift） */
function hasCommandModifier(b) {
  return !!(b.mod || b.ctrl || b.meta || b.alt);
}

/** 规范化 event.key：'Esc' → 'Escape'，'/' 等保持原样 */
function normalizeKey(key) {
  const k = String(key == null ? '' : key);
  if (k === 'Esc') return 'Escape';
  return k.length === 1 ? k.toLowerCase() : k;
}

/** 单条 binding 是否命中键盘事件（跨平台 Ctrl/Cmd 用 mod 表达） */
function bindingMatches(event, binding) {
  if (!binding || !binding.key) return false;
  const wantKey = normalizeKey(binding.key);
  const gotKey = normalizeKey(event.key);
  if (wantKey !== gotKey) return false;
  const ctrl = !!event.ctrlKey;
  const meta = !!event.metaKey;
  const alt = !!event.altKey;
  const shift = !!event.shiftKey;
  if (binding.mod) {
    if (!(ctrl || meta)) return false;
  } else {
    if (binding.ctrl && !ctrl) return false;
    if (binding.meta && !meta) return false;
    if (!binding.ctrl && !binding.meta && !binding.mod && (ctrl || meta)) return false;
  }
  if (!!binding.alt !== alt) return false;
  if (!!binding.shift !== shift) return false;
  return true;
}

/**
 * 匹配快捷键，返回命中动作字符串或 null。
 * - 输入聚焦时抑制单键快捷键（如 V、?），但允许 Ctrl/Cmd/Alt 组合键与显式 allowInInput 的绑定（如 Esc / Ctrl+K）；
 * - 忽略键盘重复、IME 组合输入与已 preventDefault 的事件。
 * @param {KeyboardEvent|object} event
 * @param {Array} bindings DEFAULT_SHORTCUTS 或自定义条目数组
 * @returns {string|null}
 */
export function matchShortcut(event, bindings = DEFAULT_SHORTCUTS) {
  if (!event || event.defaultPrevented || event.repeat || event.isComposing) return null;
  if (!Array.isArray(bindings)) return null;
  const editable = isEditableTarget(event);
  for (const item of bindings) {
    if (!item || !ALLOWED_ACTIONS.includes(item.action)) continue;
    for (const b of (Array.isArray(item.bindings) ? item.bindings : [item.binding || item])) {
      if (editable && !hasCommandModifier(b) && !item.allowInInput) continue;
      if (bindingMatches(event, b)) return item.action;
    }
  }
  return null;
}

/** 格式化键帽中文说明：mod → Ctrl/⌘（显式 mac 时输出 ⌘），强制使用单一来源的 key */
export function formatShortcut(binding, opts = {}) {
  if (!binding || !binding.key) return '';
  const mac = opts.mac === undefined
    ? (typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || ''))
    : !!opts.mac;
  const parts = [];
  if (binding.mod) parts.push(mac ? '⌘' : 'Ctrl');
  if (binding.ctrl) parts.push('Ctrl');
  if (binding.meta) parts.push('⌘');
  if (binding.alt) parts.push('Alt');
  if (binding.shift) parts.push('Shift');
  const raw = String(binding.key);
  const keyCap = raw === 'Escape' ? 'Esc' : raw === 'ArrowLeft' ? '←' : raw === 'ArrowRight' ? '→' : raw.toUpperCase();
  parts.push(keyCap);
  return parts.join(' + ');
}

/** 按分组汇总帮助条目（键帽文本从 bindings 派生，与 matchShortcut 同源） */
export function groupedShortcuts(bindings = DEFAULT_SHORTCUTS) {
  const map = new Map();
  for (const item of bindings) {
    if (!map.has(item.group)) map.set(item.group, []);
    map.get(item.group).push({ ...item, keyCaps: (item.bindings || []).map((b) => formatShortcut(b)) });
  }
  return Array.from(map, ([group, items]) => ({ group, items }));
}
