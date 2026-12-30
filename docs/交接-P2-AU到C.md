---
AIGC:
  Label: "1"
  ContentProducer: 001191340100MA8QP9WJ5400000
  ProduceID: 17fbe9a2-27b7-4ea2-b5d1-93d2a24f2fba:f13db47b-9f58-4d25-9f31-4a8ba8b37bc0
  ReservedCode1: ""
  ContentPropagator: 001191340100MA8QP9WJ5400000
  PropagateID: 17fbe9a2-27b7-4ea2-b5d1-93d2a24f2fba:f13db47b-9f58-4d25-9f31-4a8ba8b37bc0
  ReservedCode2: ""
---
# 交接 · P2 未落地能力会话 AU → 会话 C（AB-PLAN-65：修复 AB-043）

> 写入者：会话 AU（独占写 `web/src/views/Gm.vue`、`asset-board/tests/gm_disabled.test.mjs`、本文件；dev-board `AB-043` 更新为 `fixed`）。
> 契约来源：`docs/并行开发分工-未落地能力与保障四会话-2026-12-30.md` §3 / §5 / §6；Bug `AB-043`（`bug_9a78178e-85c8-4fc3-bdec-0222f5299f48`）。
> 需求 / 验收：`AB-REQ-69` / `A171`；计划：`AB-PLAN-65`（`plan_012952bd-979f-44ae-87d3-1dee640a72cd`）。
> 更新时间：2026-12-30。

## AU-1～AU-3 状态

| 编号 | 任务 | 状态 | 文件 / 证据 |
|---|---|---|---|
| AU-1 | 全部下发类动作按钮未连接禁用 + 前置条件说明，刷新与只读查询保持可用 | ✅ 完成 | `asset-board/web/src/views/Gm.vue` |
| AU-2 | `tests/gm_disabled.test.mjs`（5254，21/0）+ dev-board `AB-043` `fixed` + `fix_info` | ✅ 完成 | `script_46b5fb8d-b5e5-46c9-acfe-ef414bdcc637`、`run_3f43ab24-2627-445b-88a6-80f0a9ed1910` |
| AU-3 | 本交接 + 登记关联 `AB-PLAN-65` + `test_run passed` + 提交带 `plan-65` / `AB-043` | ✅ 完成 | 本交接 §验证与登记、commit message 带 `plan-65 / AB-043` |

### 变更明细（Gm.vue）

1. **禁用态统一纯函数**（252–260 行）：新增 `DISCONNECTED_ACTION_TIP`、`dispatchDisabled(busy, connected)`（`Boolean(busy || !connected)`）与 `dispatchTooltip(connected)`（未连接返回前置条件全文，已连接返回空串）。
2. **全部下发入口**：核心动作 44 行（`quickRun`）与动作面板 85 行（`runAction`）均由 `:disabled="busy"` 改为 `:disabled="dispatchDisabled(busy, connected)"` 并加 `:title="dispatchTooltip(connected)"`；模板已无残留 `:disabled="busy"`。
3. **可见前置条件说明**：42 行未连接时在动作区上方显示 `DISCONNECTED_ACTION_TIP`（① 启动游戏并启用本地 GM 桥接；② 配置 `LEGEND_GM_TOKEN` 与 `ASSETBOARD_GM_URL`（仅回环地址）；③ 点击「刷新」重新检测）；顶部 11 行告警同步补记「未连接时全部下发类动作按钮禁用并提示前置条件，连接恢复后自动可点」。
4. **运行时兜底**（414 行 `runAction`、463 行 `quickRun`）：入口先判 `!connected.value`，弹中文告警并直接 return，确保任何程序化触发路径在未连接时零 `/gm/action` 下发请求。
5. **刷新与只读查询不误禁**：7 行「刷新」仅 `:loading="busy"`、无 disabled，加 `title` 注明「只读查询，未连接时仍可点击」；`loadAll` 的 `/gm/health`、`/gm/state`、`/gm/history` 与后端 `/gm/schema`、本地历史「清空/查看」均未受影响。
6. **口径澄清**：面板中标记「只读」的 `list_*` 动作仍需经 `/api/gm/action` 下发到游戏桥接查询（桥接不可达时后端同样 503），因此未连接时一并禁用；管理侧只读端点（health/state/history/schema）与「刷新」保持可用。后端 `server/src/routes/gm.js` 与 `ALLOWED_ACTIONS` 一字未改。

## 验证与登记

- 前端构建：`cd asset-board/web && npm run build` → `✓ built in 29.81s`（1727 modules，exit 0）。
- 测试脚本：`asset-board/tests/gm_disabled.test.mjs`（5254 标签，不绑端口、不请求 5280、不写真实库）；命令 `node "E:/游戏/我的传奇管理台/asset-board/tests/gm_disabled.test.mjs"` → **21 通过 / 0 失败，exit 0**（G1 模板契约 7 项含 Vue SFC 编译、G2 刷新/只读不误禁 4 项、G3 组件状态仿真 8 项、G4 后端白名单 2 项）。
- dev-board：脚本 `script_46b5fb8d-b5e5-46c9-acfe-ef414bdcc637`，关联 `link_c72774b5-79db-47b2-9c06-abfc54cce5c9`（`source_type=plan, relation_type=verify` → `AB-PLAN-65`），`test_run run_3f43ab24-2627-445b-88a6-80f0a9ed1910` **passed**（exit 0，506ms，plan_id 已关联）；Bug `AB-043` `fixed` + `fix_info`。

## 给 C 的集成提示

- 无需额外挂载或路由改动；`Gm.vue` 在 C 集成重启 5280 后即可按 `/api/gm/health` 的 `connected` 自动联动禁用态，连接恢复后动作按钮自动可点。
- 如后续调整 `/api/gm/action` 的只读动作语义（例如新增桥接侧只读直查端点），需同步更新 `Gm.vue` 的 `dispatchDisabled` 口径与本测试 G1.6 / G2.4 断言，不得放宽写动作禁用条件。
- **零越权**：未改 `server/src/routes/gm.js` 与 `ALLOWED_ACTIONS`、未改 C/D/E/S/AO/AP/AQ/AR 独占文件、未重启 5280、未写真实游戏仓、未 `git add -A`、未替他人提交未提交改动；只 `git add` 本次 3 个独占路径。
