# 交接 · P2 DC → 会话 C（AB-PLAN-123：10 视图键盘可达性与无障碍专项）

> 写入者：会话 DC（独占写 `web/src/lib/a11yFocus.js`、`web/src/views/{Overview,SearchBoard,RelationBoard,PlayerBoard,OriginalMapBoard,OriginalNpcBoard,Saves,ImportBackup,Gm,Validate}.vue`、`asset-board/tests/a11y_keyboard.test.mjs`、`reports/前端无障碍与键盘可达性-2026-12-30.md`、本文件；以及 dev-board 登记/关联/test_run）
> 契约来源：`docs/并行开发分工-保真回归与终检四会话-2026-12-30.md` §3、`docs/交接-P2-CF到C.md`、`reports/全站状态占位审计-2026-12-30.md`
> 更新时间：2026-12-30
> 红线自查：未改 `stateModels.js`/`StatePlaceholder.vue`/`main.js`/`router.js`/`App.vue`；与 CX 持有的 10 视图零文件重叠；未引入新依赖或外部图片；不重启 5280。

## 1. DC-1～DC-3 交付状态

| 任务 | 状态 | 文件 / 证据 |
|---|---|---|
| DC-1 共用焦点工具 | **完成** | `web/src/lib/a11yFocus.js`（trapFocus / restoreFocus / saveFocus / ariaLiveAnnounce / rovingTabIndex / bindRoving，零外部依赖） |
| DC-2 10 视图无障碍改造 | **完成** | 见 §2 清单 |
| DC-3 契约测试与交接 | **完成**（本地 + dev-board passed） | `tests/a11y_keyboard.test.mjs`（5193）67/0；`ui_states.test.mjs` 34/0；`ui_e2e_smoke.mjs` 58/0（真实浏览器） |

## 2. 十视图改造清单

- **Overview** / **SearchBoard** / **RelationBoard** / **PlayerBoard** / **ImportBackup** / **Gm** / **Validate**：关键按钮补 `aria-label`，异步完成/失败经 `ariaLiveAnnounce` 播报（指标数、搜索结果数、关系图资产/边数、目录职业组合数、导入/快照/恢复结果、桥接连接与动作成败、校验汇总）。
- **OriginalMapBoard** / **OriginalNpcBoard**：查询按钮 `aria-label` + **弹窗焦点陷阱**（`trapFocus` 容器内 Tab 循环、ESC 关闭）+ **关闭后焦点恢复**（`saveFocus`/`restoreFocus`）。
- **Saves**：刷新按钮 `aria-label` + **三个弹窗（详情/恢复/导入）焦点陷阱与焦点恢复**；恢复/导入成功 aria-live 播报。
- **Gm**：未连接时下发动作按钮 `:disabled` + `title` 禁用态同步（既有 `dispatchDisabled` 纯函数保持可用）。

## 3. 给 C 的集成提示

- `a11yFocus.js` 为纯 DOM 工具，C 在其余视图接入时可直接 import 复用；`trapFocus` 返回解绑函数，弹窗卸载时务必调用避免监听泄漏。
- 弹窗焦点陷阱依赖 `.el-dialog` 选择器（Element Plus 全局类），若后续更换 Dialog 组件需同步调整 `trapDialog()` 中的选择器。
- 与 CX 的 10 视图零重叠，C 集成时两批改动可并行合并，无冲突面。

## 4. dev-board 台账

- 计划 `AB-PLAN-123`（`plan_10476271-3b35-4a97-89a2-c7f03dbe235e`）已置 `in_progress` → 验证后 `done`。
- 脚本 `script_9122ea39-5d1c-4823-92d9-6660b676bf9b` 已入库并关联计划 + Bug AB-075。
- dev-board 触发 `run_278959fc-7644-4efc-868a-119f278d2cf0` **passed**（exit 0，181ms）。
- Bug `[AB-075]` 已置 `fixed` + `fix_info`。

## 5. 提交

仅提交本会话独占路径（`a11yFocus.js`、10 个 Vue、`a11y_keyboard.test.mjs`、两份报告/交接文档），commit message 带 `plan-123`/`AB-075`。
