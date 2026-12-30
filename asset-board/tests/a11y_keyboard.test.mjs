// tests/a11y_keyboard.test.mjs — 会话 DC（AB-PLAN-123 / AB-REQ-127 / A229）：10 视图键盘可达性与无障碍契约
// 用法：node asset-board/tests/a11y_keyboard.test.mjs（静态源码契约 + a11yFocus.js 导出核对，不依赖 5280）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const WEB = path.join(ROOT, 'web', 'src');
const LIB = path.join(WEB, 'lib', 'a11yFocus.js');

const VIEWS = [
  'Overview.vue', 'SearchBoard.vue', 'RelationBoard.vue', 'PlayerBoard.vue',
  'OriginalMapBoard.vue', 'OriginalNpcBoard.vue', 'Saves.vue',
  'ImportBackup.vue', 'Gm.vue', 'Validate.vue',
];

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const read = (rel) => fs.readFileSync(path.join(WEB, 'views', rel), 'utf8');

// ── 0. a11yFocus.js 导出与纯函数可加载 ──
const mod = await import(pathToFileURL(LIB).href);
ok('a11yFocus.js 导出 trapFocus', typeof mod.trapFocus === 'function');
ok('a11yFocus.js 导出 restoreFocus', typeof mod.restoreFocus === 'function');
ok('a11yFocus.js 导出 saveFocus', typeof mod.saveFocus === 'function');
ok('a11yFocus.js 导出 ariaLiveAnnounce', typeof mod.ariaLiveAnnounce === 'function');
ok('a11yFocus.js 导出 rovingTabIndex', typeof mod.rovingTabIndex === 'function');
ok('a11yFocus.js 零外部依赖（无 import 语句）', !/^\s*import\s/m.test(fs.readFileSync(LIB, 'utf8')) && !/^\s*require\(/m.test(fs.readFileSync(LIB, 'utf8')));

// ── 1. 十视图静态契约 ──
for (const v of VIEWS) {
  const src = read(v);
  ok(`${v} import a11yFocus.js`, /from\s+['"]\.\.\/lib\/a11yFocus\.js['"]/.test(src));
  ok(`${v} 使用焦点工具或 aria-live 播报`, /trapFocus|restoreFocus|saveFocus|ariaLiveAnnounce/.test(src));
  ok(`${v} 含 ARIA 语义（aria-live/aria-label/role）`, /aria-live|aria-label|role=/.test(src));
  ok(`${v} 无 tabindex>0 滥用`, !/tabindex=["']?[1-9]/.test(src));
  ok(`${v} 无外部图片（禁外链）`, !/<img[^>]+src=["']https?:\/\//.test(src));
}

// ── 2. 弹窗视图焦点陷阱与恢复接线 ──
for (const v of ['OriginalMapBoard.vue', 'OriginalNpcBoard.vue', 'Saves.vue']) {
  const src = read(v);
  ok(`${v} 弹窗 trapFocus + restoreFocus`, /trapFocus/.test(src) && /restoreFocus/.test(src));
  ok(`${v} 弹窗 ESC/关闭后焦点恢复（saveFocus + release）`, /saveFocus/.test(src));
}

// ── 3. 禁用态同步（Gm 桥接未连接时下发动作禁用） ──
{
  const src = read('Gm.vue');
  ok('Gm.vue 禁用态纯函数 dispatchDisabled', /function dispatchDisabled/.test(src));
  ok('Gm.vue 按钮 :disabled 绑定 dispatchDisabled', /:disabled="dispatchDisabled/.test(src));
}

// ── 4. 焦点陷阱行为（离线 DOM 模拟） ──
{
  const calls = [];
  const fakeEl = () => ({
    addEventListener: (t, fn, o) => calls.push(['add', t]),
    removeEventListener: () => {},
    querySelectorAll: () => [],
  });
  const un = mod.trapFocus(fakeEl(), { onEscape: () => calls.push(['esc']) });
  ok('trapFocus 返回解绑函数', typeof un === 'function');
  ok('trapFocus 注册 keydown 捕获', calls.some((c) => c[0] === 'add' && c[1] === 'keydown'));
  un();
  ok('trapFocus 解绑函数可调用', true);
}

console.log(`\na11y_keyboard: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
