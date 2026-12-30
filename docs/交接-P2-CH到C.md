# 交接 · P2 · 会话 CH → 会话 C（AB-PLAN-102 / BY-E2E 药品弹窗 TypeError 修复与全站异步守卫审计）

> 写入方：会话 CH｜独占写入：`asset-board/web/src/components/panels/ItemDetailPanel.vue`、`asset-board/tests/async_guard_audit.test.mjs`（新）、`reports/异步加载守卫与零console-error审计-2026-12-30.md`（新）、`docs/交接-P2-CH到C.md`（本文件）；另经 dev-board REST 登记脚本/关联/test_run、更新 Bug `[BY-E2E]` 与计划 `AB-PLAN-102`。
> 契约来源：`docs/并行开发分工-门禁阻断清零四会话-2026-12-30.md` §2/§6；`AGENTS.md` 第二/三/六/七/八节。
> 开工/完成时间：2026-12-30（本机）。
> 红线自查：未修改 BY 的 `asset-board/tests/e2e_full_flow.test.mjs`（只复跑）｜未改 C 独占文件（`server/src/index.js`、`routes/domain.js`、`web/src/router.js`、`navigation.js`、`App.vue`、`tests/run_all.mjs`）｜未修改其他既有 Vue 文件｜未重启 5280｜未写真实游戏仓运行期数据。

---

## 1. CH-1：药品分支 `primaryAsset` 空值守卫修复（`[BY-E2E]`）

| 项 | 内容 |
|---|---|
| 文件:行号 | `asset-board/web/src/components/panels/ItemDetailPanel.vue:52-65`（修复前 `:52-59`） |
| 根因 | 药品分支（`potionBranch`）中 `ObjectEditor` 的 `:key="`primary:${primaryAsset.id}:${primaryAsset.updated_at || ''}`"` / `:asset="primaryAsset"` 无 `v-if` 守卫；`loadAssets()` 异步返回前 `primaryAsset=null`，进入药品分支即求值 `primaryAsset.id` 抛 `TypeError: Cannot read properties of null (reading 'id')` |
| 修复 | 与非药品分支 `:81-98` 对齐，改为 `<template v-if="primaryAsset">` 包裹 `ObjectEditor` 与 `publish-row`（`canPublish(primaryAsset)` 仍在守卫块内）；`primaryAsset=null` 时不渲染编辑器/保存并发布按钮，`:key` 不求值 |
| 零回退 | 玩家可见属性（只读，`:7-20`）、关联配置（`:22-42`）、完整字段（草稿编辑，`:44-66`）三视图与 `potionVisible` / `potionRelated` / `potionBranch` 逻辑零改动；`saveAndPublish` / `onPrimarySaved` / `onLinkedSaved` / 两步发布链路零改动；非药品分支、演示层 `linkedAsset` 守卫保持原样 |
| 验证 | BY E2E 复跑：`node "E:/游戏/我的传奇管理台/asset-board/tests/e2e_full_flow.test.mjs"`（经 dev-board，只复跑不改脚本）→ **passed / exit 0 / 111 通过 / 0 失败**，`[S0c] 前端构建成功`，`[S5] 全程零 console error — 0`，`MODE=browser（真实浏览器 CDP 点击）`，覆盖 `/#/items?detail=ri:133` 药品深链 |

## 2. CH-2：全站 Vue 异步加载守卫只读审计

- 报告：`reports/异步加载守卫与零console-error审计-2026-12-30.md`
- 范围：`asset-board/web/src/**/*.vue` 共 **61** 个文件，**61/61 覆盖**（路径逐条列出）；只读审计，除 `ItemDetailPanel.vue` 修复外**未修改其他既有 Vue 文件**。
- 风险清单（文件:行号 / 触发条件 / 是否已守卫 / 风险等级 / 建议改法）共 9 条：
  - **R-01（高，已修复）**：`components/panels/ItemDetailPanel.vue:52-65`（修复前 `:52-59`）药品分支 `primaryAsset.id`。
  - **R-02（低，未改）**：`views/Publish.vue:23-28` `v-if="failedJob"` 内 `failedJob.verify.*`（服务端 `core/publisher.js:921` 已归一化默认 `{}`）。
  - **R-03（低，未改）**：`views/Publish.vue:135-140` `v-if="row.type === 'publish'"` 内 `row.verify.*`（同上）。
  - **R-04（低，未改）**：`components/QuickWizard.vue:55-58`（另 `:110`、`:118`）`v-if="selectedShop"` 内 `selectedShop.data.*`。
  - **R-05（低，未改）**：`views/ProjectOps.vue:46-50` `cloneResult.success` 分支内 `cloneResult.sandbox/assets/configs/snapshot.*`。
  - **R-06（低，未改）**：`views/Categories.vue:14-16` `v-if="healthData"` 内 `healthData.readonly_summary.total` 等嵌套字段。
  - **R-07（低，未改）**：`components/panels/MapDetailPanel.vue:5-17` `summary.*`（computed 默认 `{}`，不崩溃但缺 summary 时进入错误分支显示 undefined）。
  - **R-08（提示，未改）**：`views/Media.vue:180,186,187`（预览 `:202,:220`）`m.meta.*` / `preview.meta.*`（`mediaIndex.js` 构造时始终带 `meta`）。
  - **R-09（低，未改）**：`views/QuestChain.vue:46`（DEPRECATED 遗留视图）`q.reward.gold/xp`（`routes/quests.js:20` 始终归一化 `reward` 对象）。
- 已正确守卫样例 S-01～S-12 列于报告 §2.1（`MonsterDetailPanel`、`MapDetailPanel`、`NpcDetailPanel`、`DropReversePanel`、`ItemDetailPanel` 非药品/演示层、`CatalogDetail`、`RelationBoard`、`PlayerPreview`、`QuickWizard`、`AuditTimeline`、`Validate`/`Logs`/`Prob`）。
- 结论：唯一必然运行时崩溃点为 R-01（已修）；其余为服务端契约依赖/默认值提示，**未修项没有写成已修**，交 C 统一处理。

## 3. CH-3：测试、登记与测试记录

| 项 | 值 |
|---|---|
| 新增测试 | `asset-board/tests/async_guard_audit.test.mjs`（临时只读回环端口 **5214**，用后即关；不写真实游戏仓、不占 5280） |
| 直接运行 | `node "E:/游戏/我的传奇管理台/asset-board/tests/async_guard_audit.test.mjs"` → **31 passed / 0 failed，exit 0** |
| 注册脚本 | `script_bafd81dd-1216-4710-961c-e357f557d6fd`（名称：CH 异步加载守卫与零 console-error 审计（async_guard_audit.test.mjs，5214）） |
| 脚本关联 | `link_29fe97dc-7d64-4a7f-ac40-f0fd29316e94`：`source_type=plan`、`source_id=plan_85e66945-3f83-4407-9c33-aa58f15d6277`（AB-PLAN-102）、`relation_type=verify` |
| 本计划 test_run（新脚本，dev-board 触发） | `run_b9f71604-d95e-4630-9e3d-3c7bd3b4a381` → **status=passed / exit_code=0 / duration_ms=363**，输出 `async_guard_audit: 31 passed, 0 failed` |
| BY E2E 复跑（dev-board 触发，脚本未修改） | `run_4fed1766-f42c-452f-a53e-539c0e793b1b` → **status=passed / exit_code=0 / duration_ms=139340**，输出 `[S0c] 前端构建成功`、`[S5] 全程零 console error — 0`、`[BY] 结果：通过 111 / 失败 0 / 未执行 0 · MODE=browser`；`plan_id=AB-PLAN-102`、`bug_id=bug_bf4b75b2-d768-4a0b-a869-3fe4e0e3bb94` |
| 新测试覆盖点 | ① `ItemDetailPanel.vue` 药品分支 `<template v-if="primaryAsset">` 守卫存在、`:key`/`:asset` 均位于守卫块内、移除守卫块后无 `primaryAsset.id` 直接求值、非药品守卫与空态保留、三视图与草稿保存回调零回退；② 审计报告必需列/R-01～R-09/每条 `文件:行号` 真实存在且该行确有对应表达式 token/风险等级合法/R-01 之外未写成已修复/S-01～S-12；③ 61/61 Vue 文件路径覆盖；④ BY E2E 脚本含 `?detail=ri:133` 与「全程零 console error」断言、只读校验并打印 SHA-256 |

## 4. dev-board 台账

- 计划：`AB-PLAN-102` / `plan_85e66945-3f83-4407-9c33-aa58f15d6277`，开工置 `in_progress`，测试与闭环完成后置 `done`。
- 需求/验收：`AB-REQ-106` / `A208`。
- Bug：`bug_bf4b75b2-d768-4a0b-a869-3fe4e0e3bb94`（`[BY-E2E]`），已转关联 `AB-PLAN-102`，修复验证后置 `fixed` + `fix_info`（含日期、文件、验证命令、真实结果与提交哈希）。

## 5. 给 C 的复验点

1. 复跑 `node asset-board/tests/async_guard_audit.test.mjs`（端口 5214）应 31/0；复跑 BY `e2e_full_flow.test.mjs`（端口 5223，可经 dev-board `script_5cf0c00e-3012-44a3-801b-c9606f647e30`）应 `111 通过 / 0 失败` 且 `[S5] 全程零 console error — 0`。
2. 审计报告 R-02～R-09 为低风险/提示项（未修改源码），可按需统一加可选链或归一化默认值；R-07 为默认值显示口径问题（不崩溃）。
3. 本次未触碰 `tests/run_all.mjs`、`router.js`、`navigation.js`、`App.vue`、`server/src/**` 与 5280；脚本、关联与 test_run 均已通过 dev-board 写入，未手工修改 `test_run.status`。

## 6. 提交

- 主提交：`a854b9d` — `fix(item): plan-102/BY-E2E 药品详情弹窗异步空值守卫与全站异步守卫审计（AB-PLAN-102 / AB-REQ-106 / A208 / bug_bf4b75b2）`（4 files changed：`ItemDetailPanel.vue`、`tests/async_guard_audit.test.mjs`、审计报告、本交接）。
- 回填提交：本交接文档哈希回填（`docs(handoff): plan-102 CH 交接回填提交哈希 a854b9d`）。
