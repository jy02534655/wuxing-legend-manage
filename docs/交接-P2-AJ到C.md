---
AIGC:
  Label: "1"
  ContentProducer: 001191340100MA8QP9WJ5400000
  ProduceID: a7eacb9f-a0a7-4c67-bb84-adb3e69eff0d:b292e446-67ef-43ec-93ad-ed93d5b499a4
  ReservedCode1: ""
  ContentPropagator: 001191340100MA8QP9WJ5400000
  PropagateID: a7eacb9f-a0a7-4c67-bb84-adb3e69eff0d:b292e446-67ef-43ec-93ad-ed93d5b499a4
  ReservedCode2: ""
---
# 交接 · P2 药品视图与快捷键会话 AJ → 会话 C（AB-PLAN-54：全局键盘快捷键与帮助浮层）

> 写入者：会话 AJ（独占写 `asset-board/web/src/lib/shortcuts.js`、`asset-board/web/src/components/ShortcutOverlay.vue`、`asset-board/tests/shortcuts.test.mjs`、本文件；以及 dev-board 登记/关联/test_run）
> 契约来源：`docs/并行开发分工-药品视图与快捷键两会话-2026-12-30.md` §0/§2/§3/§4、`docs/易用性评审-2026-12-30.md` §5 P2「键盘快捷键」、`docs/验收清单.md` A160、`docs/需求台账.md` AB-REQ-58。
> 更新时间：2026-12-30
> 红线自查：未改 `App.vue` / `router.js` / `navigation.js`、未改 `DetailDialog.vue`、未改后端与 `tests/run_all.mjs`、未重启 5280、未写真实游戏仓、未新增依赖；只 `git add <自己的路径>`。

## 1. AJ-1～AJ-3 交付状态

| 任务 | 状态 | 文件 / 证据 |
|---|---|---|
| AJ-1 快捷键纯函数 | **完成** | `asset-board/web/src/lib/shortcuts.js`：导出 `DEFAULT_SHORTCUTS` / `SHORTCUT_GROUPS` / `ALLOWED_ACTIONS` / `matchShortcut` / `formatShortcut` / `groupedShortcuts` / `isEditableTarget` |
| AJ-2 帮助浮层组件 | **完成** | `asset-board/web/src/components/ShortcutOverlay.vue`：`v-model`、分组中文说明 + 键帽（与 `shortcuts.js` 单一来源）、ESC 关闭与焦点恢复、`dialogOpen` 让位大弹窗、不依赖 `App.vue`/`router.js` |
| AJ-3 回归与交接 | **完成** | `asset-board/tests/shortcuts.test.mjs`（5264）本地 33/0；dev-board `test_run passed`；`npm run build` exit 0；SFC 编译 0 错误；本文件 |

## 2. 键位表（单一来源：`DEFAULT_SHORTCUTS`）

| 分组 | 动作 | 键帽 | 中文说明 | 输入聚焦时 |
|---|---|---|---|---|
| 通用 | `open_search` | `Ctrl/⌘ + K` | 打开全局搜索 | 允许（组合键） |
| 通用 | `help` | `Shift + ?` / `F1` | 打开 / 关闭快捷键帮助 | 抑制单键 |
| 通用 | `close_dialog` | `Esc` | 关闭当前弹窗（仍走未保存二次确认） | 允许（例外） |
| 导航与视图 | `prev_page` | `Alt + ←` | 上一页 | 允许（组合键） |
| 导航与视图 | `next_page` | `Alt + →` | 下一页 | 允许（组合键） |
| 导航与视图 | `toggle_view` | `V` | 切换卡片 / 表格视图 | 抑制单键 |

- **动作白名单严格限定** 6 项只读/导航能力（`ALLOWED_ACTIONS`），无任何写操作、保存、发布、回滚或导入动作，不绕过两步发布确认（AC / AH 口径）。
- `matchShortcut(event, bindings)`：在 `input` / `textarea` / `select` / `contenteditable` 聚焦时抑制无命令修饰键的单键；`mod: true` 同时接受 `ctrlKey` 与 `metaKey`，跨平台一致；忽略 IME 组合输入、键盘重复与已 `preventDefault` 的事件；自定义未授权动作一律拒绝。
- `formatShortcut(binding, { mac })` 输出 `Ctrl + K` / `⌘ + K` / `Alt + ←` / `Esc` 等键帽文本，`groupedShortcuts()` 供帮助浮层按分组渲染。

## 3. 给 C 在 `App.vue` 的一行挂载说明

**模板一行挂载**（放在 `App.vue` 根 `<div class="app-shell">` 之外、登录弹窗同级即可）：

```vue
<ShortcutOverlay v-model="shortcutHelpOpen" :dialog-open="!!document.querySelector('.asset-detail-dialog,.el-dialog__wrapper:not([style*=\"display: none\"])')" />
```

配套最小接线（C 自行按现有 `App.vue` 风格补入，不改动 AJ 文件）：

```js
import ShortcutOverlay from './components/ShortcutOverlay.vue';
import { matchShortcut, DEFAULT_SHORTCUTS } from './lib/shortcuts.js';
const shortcutHelpOpen = ref(false);
// 全局 keydown：仅处理 help 打开/关闭；其余动作由各业务页按现有能力接线
function onAppKeydown(e) {
  if (shortcutHelpOpen.value) return; // 浮层已打开时由 ShortcutOverlay 自己处理 ESC / ? / F1
  if (matchShortcut(e, [{ action: 'help', group: '通用', label: '帮助', bindings: [{ key: '?', shift: true }, { key: 'F1' }] }]) === 'help') {
    e.preventDefault();
    shortcutHelpOpen.value = true;
  }
}
onMounted(() => window.addEventListener('keydown', onAppKeydown));
onUnmounted(() => window.removeEventListener('keydown', onAppKeydown));
```

也可只挂浮层、由侧边栏「快捷键」按钮 `shortcutHelpOpen = true` 打开，不新增全局监听；`:dialog-open` 亦可改由 C 维护的详情弹窗状态传入。

### ESC 优先级（与 X 的 `DetailDialog.vue` 一致）

1. **大弹窗打开时先关大弹窗**：`DetailDialog.vue`（X-1）通过 `close-on-press-escape` + `before-close` → `requestClose()` 统一处理 ESC，未保存时弹 `ElMessageBox.confirm` 二次确认；AJ 不修改该组件、不绕过该确认。
2. `ShortcutOverlay` 仅在 `modelValue=true` 且 `dialogOpen=false` 时消费 ESC；`dialogOpen=true` 时直接 return、**不调用 `preventDefault`**，ESC 由 Element Plus 弹窗正常处理。
3. `ShortcutOverlay` 自身 `:close-on-press-escape="false"`，避免 Element Plus 与窗口捕获监听双重消费；ESC 关闭后按 X 的 `canRestoreFocus` 口径恢复打开前焦点元素（元素仍在文档中且可聚焦才恢复）。
4. 帮助浮层打开时不会遮挡发布二次确认：无写动作键位，`help` 单键与 `close_dialog` 均受输入聚焦/弹窗优先级约束。

## 4. 回归证据与给 C 的建议断言

- `node asset-board/tests/shortcuts.test.mjs`（5264，只读预留不启服务）：**33 通过 / 0 失败**，覆盖输入聚焦抑制、Ctrl/Cmd 跨平台组合键、分组帮助单一来源、ESC 优先级、无写动作、`NAV_GROUPS.fixed` 仍 9 项。
- dev-board：脚本 `script_d41bb805-03a2-459f-96d9-3c313d4e5d36` 关联 `AB-PLAN-54`（`link_1c46f9b7-7e08-46c7-83af-72b204142cdc`），`test_run run_5fb9db42-2598-4954-9da8-cf2d12851006` **passed**（exit_code 0）。
- `npm run build`（`asset-board/web`）：exit 0；`@vue/compiler-sfc` 解析/模板/脚本编译均 0 错误。
- 建议 C 集成后在全量门禁追加断言：`DEFAULT_SHORTCUTS` 动作 ⊆ `ALLOWED_ACTIONS`；帮助浮层挂载不增加 `NAV_GROUPS.fixed` 项数；详情弹窗打开时 ESC 仍先走 `DetailDialog` 的二次确认。
