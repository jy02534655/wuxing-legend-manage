// tests/shortcuts.test.mjs — 会话 AJ（AB-PLAN-54 / A160）：快捷键纯函数 + 帮助浮层源码断言
// 端口 5264（只读预留，不启服务）：纯函数 + 组件源码断言；不改后端、不写真实游戏仓、不引入新依赖。
// 用法：node asset-board/tests/shortcuts.test.mjs
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const WEB = path.join(ROOT, 'web', 'src');
const PORT = Number(process.env.SHORTCUTS_TEST_PORT || 5264);

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const read = (...p) => fs.readFileSync(path.join(WEB, ...p), 'utf8');
const includesAll = (text, keys) => keys.every((k) => text.includes(k));

const {
  ALLOWED_ACTIONS, DEFAULT_SHORTCUTS, SHORTCUT_GROUPS,
  isEditableTarget, matchShortcut, formatShortcut, groupedShortcuts,
} = await import('../web/src/lib/shortcuts.js');

const ev = (key, extra = {}) => ({
  key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false,
  defaultPrevented: false, repeat: false, isComposing: false, target: null, ...extra,
});
const target = (tag, extra = {}) => ({ tagName: tag, isContentEditable: false, ...extra });

async function main() {
  try {
    console.log(`[AJ0] 端口 ${PORT} 只读预留（不启服务）`);
    const free = await new Promise((resolve) => {
      const srv = net.createServer();
      srv.once('error', () => resolve(false));
      srv.listen(PORT, '127.0.0.1', () => srv.close(() => resolve(true)));
    });
    ok(`端口 ${PORT} 可用且不占用业务端口`, free);

    console.log('\n[AJ1] 输入聚焦抑制单键、组合键跨平台');
    ok('input 聚焦时单键 V 不触发 toggle_view', matchShortcut(ev('v', { target: target('INPUT') })) === null);
    ok('textarea 聚焦时 Shift+? 不触发 help', matchShortcut(ev('?', { shiftKey: true, target: target('TEXTAREA') })) === null);
    ok('contenteditable 聚焦时单键不触发', matchShortcut(ev('v', { target: target('DIV', { isContentEditable: true }) })) === null);
    ok('select 聚焦时单键不触发', matchShortcut(ev('v', { target: target('SELECT') })) === null);
    ok('普通区域单键 V 命中 toggle_view', matchShortcut(ev('v', { target: target('BODY') })) === 'toggle_view');
    ok('普通区域 Shift+? 命中 help', matchShortcut(ev('?', { shiftKey: true, target: target('BODY') })) === 'help');
    ok('F1 命中 help', matchShortcut(ev('F1')) === 'help');
    ok('input 聚焦下 Ctrl+K 命中 open_search', matchShortcut(ev('k', { ctrlKey: true, target: target('INPUT') })) === 'open_search');
    ok('input 聚焦下 ⌘+K（metaKey）命中 open_search', matchShortcut(ev('k', { metaKey: true, target: target('INPUT') })) === 'open_search');
    ok('input 聚焦下 Esc 命中 close_dialog（允许关闭弹窗）', matchShortcut(ev('Escape', { target: target('INPUT') })) === 'close_dialog');
    ok('Alt+← / Alt+→ 命中 prev_page / next_page',
      matchShortcut(ev('ArrowLeft', { altKey: true })) === 'prev_page'
      && matchShortcut(ev('ArrowRight', { altKey: true })) === 'next_page');
    ok('未登记的修饰键组合不误命中', matchShortcut(ev('k', { shiftKey: true, ctrlKey: true })) === null);
    ok('IME 组合输入 / 键盘重复 / 已 preventDefault 不触发',
      matchShortcut(ev('v', { isComposing: true })) === null
      && matchShortcut(ev('v', { repeat: true })) === null
      && matchShortcut(ev('v', { defaultPrevented: true })) === null);
    ok('isEditableTarget 识别 input / textarea / contenteditable',
      isEditableTarget({ target: target('INPUT') })
      && isEditableTarget({ target: target('TEXTAREA') })
      && isEditableTarget({ target: target('DIV', { isContentEditable: true }) })
      && !isEditableTarget({ target: target('BODY') }));

    console.log('\n[AJ2] 键位单一来源、中文说明与格式');
    ok('DEFAULT_SHORTCUTS 分组与 SHORTCUT_GROUPS 一致',
      SHORTCUT_GROUPS.every((g) => DEFAULT_SHORTCUTS.some((s) => s.group === g)));
    ok('所有条目均有中文说明与键位绑定',
      DEFAULT_SHORTCUTS.every((s) => s.label && s.description && Array.isArray(s.bindings) && s.bindings.length));
    ok('groupedShortcuts 按分组产出键帽文本',
      groupedShortcuts().length === SHORTCUT_GROUPS.length
      && groupedShortcuts().every((g) => g.items.every((i) => i.keyCaps.length > 0 && i.keyCaps.every((c) => typeof c === 'string' && c.length))));
    ok('formatShortcut 跨平台输出（Ctrl/⌘）',
      formatShortcut({ key: 'k', mod: true }, { mac: false }) === 'Ctrl + K'
      && formatShortcut({ key: 'k', mod: true }, { mac: true }) === '⌘ + K');
    ok('formatShortcut 键帽可读化（Esc / ← / →）',
      formatShortcut({ key: 'Escape' }) === 'Esc'
      && formatShortcut({ key: 'ArrowLeft', alt: true }) === 'Alt + ←');
    ok('formatShortcut 空绑定返回空串', formatShortcut(null) === '');

    console.log('\n[AJ3] 无写动作、不绕过发布确认');
    const expected = ['open_search', 'close_dialog', 'help', 'prev_page', 'next_page', 'toggle_view'];
    ok('ALLOWED_ACTIONS 仅 6 项只读/导航动作', ALLOWED_ACTIONS.join(',') === expected.join(','));
    ok('DEFAULT_SHORTCUTS 动作全在白名单内', DEFAULT_SHORTCUTS.every((s) => ALLOWED_ACTIONS.includes(s.action)));
    ok('无写/发布/保存/删除类动作',
      !DEFAULT_SHORTCUTS.some((s) => /save|publish|delete|restore|rollback|import|write|commit|put|post/i.test(s.action))
      && ALLOWED_ACTIONS.every((a) => expected.includes(a)));
    ok('自定义未授权动作被 matchShortcut 拒绝',
      matchShortcut(ev('k', { ctrlKey: true }), [{ action: 'publish_all', bindings: [{ key: 'k', mod: true }] }]) === null);

    console.log('\n[AJ4] ShortcutOverlay.vue 组件源码断言');
    const overlay = read('components', 'ShortcutOverlay.vue');
    ok('ShortcutOverlay.vue 存在且使用 DEFAULT_SHORTCUTS / groupedShortcuts 单一来源',
      includesAll(overlay, ["from '../lib/shortcuts.js'", 'groupedShortcuts', 'DEFAULT_SHORTCUTS']));
    ok('支持 v-model（modelValue / update:modelValue）与外部 open/close',
      includesAll(overlay, ['modelValue', 'update:modelValue', "emit('close')", 'defineExpose']));
    ok('ESC 关闭且 dialogOpen 时让位给大弹窗',
      includesAll(overlay, ["e.key === 'Escape'", '!props.dialogOpen', 'props.dialogOpen']));
    ok('焦点恢复与 DetailDialog 一致（captureOpener / restoreFocus / canRestoreFocus）',
      includesAll(overlay, ['captureOpener', 'restoreFocus', 'canRestoreFocus', 'isConnected === false']));
    ok('不依赖 App.vue / router.js，不引入新依赖',
      !/App\.vue|router\.js|vue-router|element-plus.*extra/.test(overlay)
      && !/import .* from ['"](?!vue|element-plus|\.\.\/lib\/shortcuts\.js)/.test(overlay));
    ok('快捷键不遮挡发布二次确认（close-on-press-escape=false，由 ESC 优先级控制）',
      overlay.includes(':close-on-press-escape="false"'));

    console.log('\n[AJ5] 红线：未改 C 独占与后端');
    const nav = read('navigation.js');
    ok('NAV_GROUPS.fixed 仍为 9 项（AJ 未改 navigation.js）',
      (nav.match(/fixed:\s*\[([^\]]+)\]/) || ['', ''])[1].split(',').filter((s) => s.trim()).length === 9);
    ok('shortcuts.js 无后端请求与写操作 API', !/fetch|axios|api\(|localStorage/i.test(read('lib', 'shortcuts.js')));

    console.log(`\nshortcuts.test.mjs: 通过 ${pass} / 失败 ${fail}（端口 ${PORT}）`);
    process.exitCode = fail ? 1 : 0;
  } catch (e) {
    fail++;
    console.error('shortcuts.test.mjs 异常:', e);
    process.exitCode = 1;
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) main();
