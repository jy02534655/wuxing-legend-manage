# 交接 P2 · CX → C：CF 六态占位在 10 个核心视图真实落地（AB-PLAN-118 / AB-REQ-122 / A224 / AB-070）

> 写入者：会话 CX（独占写 10 个视图 + `asset-board/tests/state_placeholder_views.test.mjs`（新）+ `reports/六态占位落地验收-2026-12-30.md`（新）+ 本文件；dev-board 登记/关联/test_run 经 REST 落库）。
> 依据：`docs/并行开发分工-剩余合规与体验落地四会话-2026-12-30.md` §2/§5/§6、`docs/交接-P2-CF到C.md` §4、`reports/全站状态占位审计-2026-12-30.md`、`docs/需求台账.md` AB-REQ-122 / A224。
> 红线自查：**未改** `stateModels.js`、`StatePlaceholder.vue`、`main.js`、`router.js`、`App.vue`（5 文件 sha256 与基线一致，测试 `[CX-0]` 断言）；未改两步发布流程（`PUT 草稿 → POST /api/publish/diff 二次确认 → POST /api/publish`，`doPublish` 仍只由确认弹窗触发）；未改既有卡片/筛选/分页行为（`CardGrid` 既有属性、`query.missing`、`missingOnly`、分页器原样保留）；未写真实项目库/游戏仓（测试用 `os.tmpdir()` 隔离项目，跑完清理）；未重启 5280 / 5180；未手改 `test_run.status`；只 `git add` 本会话独占路径（不用 `-A`）。

## 1. 交付物

| 编号 | 文件 / 记录 | 说明 |
|---|---|---|
| CX-1 | 7 个列表/看板视图（见 §2） | `ItemList` / `MonsterList` / `MapList` / `SetList` / `CatalogList` / `QuestBoard` / `NpcBoard`：按需 import `StatePlaceholder.vue` 与 `stateModels.STATE_TEXT`，补齐 loading / empty / error(retry) / readonly_blocked 四态 |
| CX-2 | `Publish.vue` / `Configs.vue` / `Logs.vue` | error / offline / forbidden 三态（`stateFromError` 映射 401/403→forbidden、断网/超时→offline、≥500→error，标题用 `STATE_TEXT[errorState] \|\| STATE_TEXT[error]` + 重试）；Publish 另补 readonly_blocked 横幅与 409 冲突提示（`publish_conflict` 发布互斥 / `rollback_conflict` 外部漂移） |
| CX-3 | `asset-board/tests/state_placeholder_views.test.mjs`（新，436 行） | 5198 端口；静态契约（10 视图 compiler-sfc 编译 0 错、占位块/动态只读来源/回归标记/零外部图片/5 禁用文件基线 sha）+ 隔离服务端接口断言（editor `read_only` 实测、`apiError` 状态映射、空库域接口、`/api/publish/diff` 零变更）；**113 通过 / 0 失败 / exit 0** |
| CX-3 | `reports/六态占位落地验收-2026-12-30.md`（新，100 行） | 逐视图落地结论、口径、红线清单、回归结果与未通过的本会话外旧失败说明 |
| 脚本登记 | `script_35bf43b3-0286-446a-93fa-3b416b085ead` | `POST /api/scripts`：`type=integration`，`gate=none`，`timeout=300`，`command=node "E:/游戏/我的传奇管理台/asset-board/tests/state_placeholder_views.test.mjs"` |
| 计划关联 | `link_7a6f307d-53a0-481d-b2ac-0ab3fe1eea06` | `POST /api/links`：`source_type=plan` → `plan_3a28a14b-9e78-44ac-86e5-8b3e67bb335c`（AB-PLAN-118），`relation_type=verify` |
| test_run | `run_a2470839-44c4-488a-a7b6-d2d9f57dde98` | 新脚本，官方触发（body `plan_id=AB-PLAN-118`）→ **passed / exit_code=0 / 1176ms** |
| test_run | `run_763fbdac-b038-44c8-91e1-bef01216298b` | `ui_states.test.mjs` 复跑 → **passed / exit_code=0**（34 通过 / 0 失败） |
| test_run | `run_0fef1e60-a60d-4aa7-9e72-35ae6a5c740e` | `ui_e2e_smoke.mjs` 复跑（真实浏览器只读访问 5280）→ **passed / exit_code=0**（58 通过 / 0 失败） |
| 需求 / 验收 | `AB-REQ-122` / `A224` | 计划 `in_progress → done`；`A224` 置 `已验证`（服务端自动回写 `docs/验收清单.md`） |
| Bug | `AB-070`（`bug_dd898926-6d18-41fe-8bce-61c21753a149`） | 未重复建 Bug；置 `fixed` + `fix_info`（commit / files / verify_cmd / verify_result / test_run） |

## 2. 逐视图接入表

通用模式（7 个列表/看板）：`import StatePlaceholder from '../components/StatePlaceholder.vue'` + `import { STATE, STATE_TEXT, STATE_SUGGESTION, stateFromError, errorText } from '../lib/stateModels.js'`；`load()` 开头清 `loadError`、catch 记 `loadError = e`（保留原 `ElMessage`）；模板按 `v-if="loading && !列表.length"`（loading）→ `v-else-if="loadError"`（error + `:retry="true" @retry="load"`）→ `v-else-if="空条件"`（empty）→ `<template v-else>` 包住原 CardGrid/表格/分页（既有属性与行为零改动）。

| 视图 | 新增态 | 只读来源（动态，非硬编码） | 空态文案口径 | 备注 |
|---|---|---|---|---|
| `ItemList.vue` | loading/empty/error/readonly | `inlineReadOnly.original_item`（`isInlineEditBlocked`） | `empty.title/hint` 拼接，缺省 `STATE_SUGGESTION.empty` | CardGrid `:empty-text="empty.title"` 原样保留 |
| `MonsterList.vue` | 同上 | `GET /api/categories/monster/editor` 返回模型 → `isInlineEditBlocked` | 同上 | 新增 `readOnlyMap` ref，请求失败静默不阻塞列表 |
| `MapList.vue` | 同上 | `map` / `spawn` 双 editor 探活，按 `mode` 取对应 `isInlineEditBlocked` | spawn 模式定制（清空搜索 / 系统 → 导入与备份） | `hasRows` 统一 map 与 spawn 两模式空判定 |
| `SetList.vue` | 同上 | `GET /api/categories/equip_set/editor`；未取到前按只读（保守） | `empty.title/hint` 拼接 | 实测 5280 `equip_set` `read_only=true` → 显示只读浏览横幅 |
| `CatalogList.vue` | 同上（保留原 el-alert 只读提示） | `readOnlyInfo.readOnly`（`resolveReadOnly` 既有逻辑） | 卡片/表格视图各自空判定（`view==='card' ? !cards.length : !rows.length`） | 缺图筛选「本页没有缺图卡片」原样保留 |
| `QuestBoard.vue` | 同上 | `GET /api/categories/quest/editor` → `isInlineEditBlocked` | 有搜索词时提示清空搜索/切换视图；否则引导导入或新增 | 空判定基于 `filteredCards`，搜索无结果也给占位 |
| `NpcBoard.vue` | 同上 | `GET /api/categories/npc/editor` → `isInlineEditBlocked` | 引导导入或调整搜索/只看缺图 | 原 `empty-text="没有 NPC 数据"` 保留在 CardGrid 上 |
| `Publish.vue` | error/forbidden/offline + readonly_blocked + 409 冲突提示 | `scopeBlockedReasons`（所选资产分类只读）与 `blockedGroups`（只读分类分组）计算 | — | 409 仅捕获 `err.status===409`：`publish_conflict` 提示发布互斥锁未写入任何文件，`rollback_conflict` 提示外部漂移不覆盖；`markConflict(e)` 不弹窗拦截、不改变原确认流程；成功 `load()` 清 `conflict` |
| `Configs.vue` | error/forbidden/offline（含重试） | — | — | 根节点 `v-if="loadError"` 占位 / `v-else` 原布局 |
| `Logs.vue` | 同上 | — | — | 顶部 `.bar` 保留，主体 `v-else` 包裹 |

只读/离线口径：`readonly_blocked` 统一标题 `STATE_TEXT.readonly_blocked`（只读浏览），描述优先取后端 `read_only_reason` / 阻断原因，缺省 `STATE_SUGGESTION.readonly_blocked`；error 标题由 `stateFromError` 决定（401/403→无权限访问、断网/超时→网络连接已断开、其余→加载失败），错误详情走 `errorText(loadError)`，点重试重新调用原 `load()`。

## 3. 测试与证据（2026-12-30，真实执行）

| 检查 | 端口 | 结果 |
|---|---|---|
| `node asset-board/tests/state_placeholder_views.test.mjs`（手工串行） | 5198 | **通过 113 / 失败 0**，exit 0 |
| 同上（dev-board 官方触发） | 5198 | `run_a2470839-44c4-488a-a7b6-d2d9f57dde98` **passed / exit 0 / 1176ms** |
| `ui_states.test.mjs` | — | **34 / 0**（官方 `run_763fbdac-…` passed） |
| `ui_e2e_smoke.mjs`（真实浏览器，只读访问 5280） | — | **58 / 0**（官方 `run_0fef1e60-…` passed；equip_set 只读浏览文本、只读页零写按钮、发布页唯一非 GET 为 `POST /api/publish/diff`、零控制台报错） |
| `ui_cards` / `card_shell` / `catalog_cards_readonly` / `missing_filter` / `sets_overview` / `ops_pages` / `system_pages` | 5268 等 | 110/0、88/0、93/0、64/0、109/0、63/0、57/0 |
| `publish_fingerprint` / `publish_impact` / `config_groups` / `quest_edit` / `inline_edit` / `audit_timeline` / `data_fix_verify` | 5220 等 | 75/0、79/0、36/0、57/0、12/0、138/0、26/0 |
| 10 视图 SFC 编译 | — | `@vue/compiler-sfc` `parse`/`compileScript`/`compileTemplate` 0 error（测试 `[CX-1]` 内断言） |

- 隔离与零写入：测试在 `os.tmpdir()/assetboard-state-views-*` 建隔离 `ASSETBOARD_DATA_DIR`/`ASSETBOARD_SAVE_DIR` 与临时项目（`POST /api/projects` + 仅插入 7 条最小 `category_def` 元数据行，不导入真实游戏数据），结束关闭服务/项目库并清理；真实注册库 `registry.db` 跑前后 sha256 一致；摘要落 `temp/state-placeholder-views/result.json`（temp 不入库）。
- 只读编辑器实测（隔离项目）：`monster` / `equip_set` 返回 `read_only=true` 且 `isInlineEditBlocked().blocked===true`；`item` / `original_item` / `map` / `quest` / `npc` 为 `false`（与 5280 实测一致）。
- **与本会话无关的既有失败（未修、未纳入，如实列在报告 §3）**：`quest_graph` 62/1、`legacy_routes` 41/1、`manual_links` 23/1、`user_perspective_check` 30/3、`security_posture_audit` 86/3、`skill_icon` exit 127；均非本会话 10 视图改动引起（同文件在改动前即失败或失败点不在本会话改动行）。

## 4. 给 C 的集成动作与复验步骤

1. **构建与重启**：`asset-board/web` 改动需 C 统一执行 `vite build` 并重启 5280 后才能在生产静态产物中看到新占位；本会话**未重启 5280**（`ui_e2e_smoke.mjs` 仍对当前运行的旧构建做只读回归并通过）。
2. **复验命令**（C 在集成窗口执行）：
   ```powershell
   node "E:/游戏/我的传奇管理台/asset-board/tests/state_placeholder_views.test.mjs"
   node "E:/游戏/我的传奇管理台/asset-board/tests/ui_states.test.mjs"
   node "E:/游戏/我的传奇管理台/asset-board/tests/ui_e2e_smoke.mjs"
   ```
   预期：113/0、34/0、58/0；`run_all.mjs` 由 C 统一跑（本会话未改、未跑）。
3. **共享文档**：`docs/验收清单.md`（A224 → 已验证）、`docs/需求台账.md` 由 dev-board 服务端自动回写；本会话**未**把这两份共享文档纳入提交，请 C 统一纳入且勿回滚。
4. **Publish.vue 含他会话既有增量**：工作树中 `Publish.vue` 在 CX 开工前已有 AB-057 的 `groupBlocked` 计数/明细 8 行未提交改动（功能：只读分组按资产去重累计），本会话原样保留随本次提交一并落库（同文件 69 增 5 删中约 8 行为该片段）；若 AB-057 会话后续有更新，以其为准合并。
5. **未做项（如实）**：未改 `stateModels.js` / `StatePlaceholder.vue` / `main.js` / `router.js` / `navigation.js` / `App.vue`；未改 `tests/run_all.mjs`；未改 5280/5180 服务；未做页面级 409 真实并发发布/外部漂移的浏览器端到端演练（409 通过 `apiError` 状态形状 + `markConflict` 接线 + 静态契约验证，`publish_transaction_guard.test.mjs` 覆盖服务端 409 返回）。

## 5. 提交

- 主提交：**`463a581`**（全哈希 `463a5814ccd7c193848e904e93e3de368aff3641`；13 个路径：10 视图 + `state_placeholder_views.test.mjs` + `reports/六态占位落地验收-2026-12-30.md` + 本文件；1132 增 / 12 删；commit message 内联 `plan-118` / `AB-070` / `AB-REQ-122` / `A224`）；本文件哈希回填见后续 `plan-118` 文档提交（`git log --grep "plan-118"`）。
