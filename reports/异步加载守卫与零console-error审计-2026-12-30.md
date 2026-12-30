# 异步加载守卫与零 console-error 审计（2026-12-30）

> 会话：CH（`AB-PLAN-102` / `AB-REQ-106` / `A208`）｜关联 Bug：`bug_bf4b75b2-d768-4a0b-a869-3fe4e0e3bb94`（`[BY-E2E]` 药品详情弹窗异步空值 TypeError）
> 范围：`asset-board/web/src/**/*.vue` 共 **61** 个文件（全部模板表达式只读扫描 + 逐文件人工复核）
> 口径：只读审计，**除 `ItemDetailPanel.vue` 药品分支守卫修复外未修改任何其他既有 Vue 文件**；未修/低风险项如实列在下表，交 C 后续统一处理。

---

## 1. 修复项（Bug `[BY-E2E]`）

| 项 | 修复前 | 修复后 | 结论 |
|---|---|---|---|
| 药品分支 `ObjectEditor` 守卫 | `ItemDetailPanel.vue:52-59`：`<ObjectEditor :key="`primary:${primaryAsset.id}:...`" :asset="primaryAsset">` 无 `v-if`，`loadAssets()` 返回前 `primaryAsset=null`，模板在 `potionBranch` 分支直接求值 `primaryAsset.id` 抛 `TypeError: Cannot read properties of null (reading 'id')` | `ItemDetailPanel.vue:52-65`：与非药品分支 `:81-98` 一致改为 `<template v-if="primaryAsset">` 包裹 `ObjectEditor` 与 `publish-row`，`primaryAsset` 为空时不渲染编辑器和发布按钮 | **已修复**；玩家可见属性（`:7-20`）/ 关联配置（`:22-42`）/ 完整字段草稿编辑三视图与 `saveAndPublish`/`onPrimarySaved` 草稿保存链路零改动 |

- 修改文件：`asset-board/web/src/components/panels/ItemDetailPanel.vue`（仅此 1 个 Vue 文件）。
- 回归验证：`asset-board/tests/async_guard_audit.test.mjs`；复跑 BY 的 `asset-board/tests/e2e_full_flow.test.mjs`（未修改脚本）核对 `/#/items?detail=ri:133` 全程零 console error。

## 2. 风险与守卫清单（文件:行号 / 触发条件 / 是否已守卫 / 风险等级 / 建议改法）

> 风险等级：高 = 必然运行时崩溃；中 = 特定数据形态可复现崩溃；低 = 依赖服务端契约/默认值，当前不可复现；提示 = 防御性建议。
> 「是否已守卫」严格按当前源码填写；除 R-01 外均**未修改**。

| 编号 | 文件:行号 | 模板表达式与触发条件 | 是否已守卫 | 风险等级 | 建议改法 |
|---|---|---|---|---|---|
| R-01 | `asset-board/web/src/components/panels/ItemDetailPanel.vue:52-65`（修复前 `:52-59`） | 药品分支 `ObjectEditor` 的 `:key`（`primary:${primaryAsset.id}:${primaryAsset.updated_at}`，updated_at 缺省空串）与 `:asset="primaryAsset"`：`primaryAsset` 异步加载前为 `null`，`potionBranch` 已为真 | **已守卫**（新增 `<template v-if="primaryAsset">`，与非药品分支 `:81-98` 一致） | **高（已修复）** | 保持 `<template v-if="primaryAsset">` 包裹整块（含 `:key` 与发布行）；同类异步 ref 一律用模板守卫而不是在 `:key` 里做可选链 |
| R-02 | `asset-board/web/src/views/Publish.vue:23-28` | `v-if="failedJob"` 分支内 `failedJob.verify.exit_code` / `.timed_out` / `.reason` / `.report_path`：若 `publish_job.verify_report` 为空或非 JSON 对象，`verify` 可能为 `null`（当前服务端 `core/publisher.js:921` 统一 `JSON.parse(j.verify_report)`，缺省为 `{}`，实测为 `{}`） | 已守卫外层 `failedJob`；嵌套 `verify` 未守卫（依赖服务端契约） | 低 | `failedJob` computed 中归一化为 `{ ...j, verify: j.verify ?? {} }`，或模板改 `failedJob.verify?.exit_code` |
| R-03 | `asset-board/web/src/views/Publish.vue:135-140` | `v-if="row.type === 'publish'"` 分支内 `row.verify.scenarios` / `.exit_code` / `.duration_ms` / `.report_path` / `.reason` / `.stdout_tail`：`/api/publish/jobs` 行缺少 `verify_report` 时依赖服务端 `verify={}` | 已守卫 `row.type`；嵌套 `verify` 未守卫（同上，服务端保证对象） | 低 | 模板取 `const v = row.verify ?? {}`（可在 `statsText` 旁加纯函数）或逐项可选链 |
| R-04 | `asset-board/web/src/components/QuickWizard.vue:55-58`（同类 `:110`、`:118`） | `v-if="selectedShop"` 分支内 `selectedShop.data.stock_template` / `.buy_markup` / `.daily_limit`；`:118` 的 `Object.prototype.hasOwnProperty.call(selectedShop.data, 'daily_limit')`：资产记录缺少 `data` 对象时会抛错 | 已守卫 `selectedShop`；嵌套 `data` 未守卫（`/api/assets` 返回资产均带 `data`） | 低 | `selectedShop.data?.stock_template`、`selectedShop.data?.buy_markup`；或在 `shopOptions` 过滤 `s.data && typeof s.data === 'object'` |
| R-05 | `asset-board/web/src/views/ProjectOps.vue:46-50` | `v-if="cloneResult"` 且 `v-if="cloneResult.success"` 分支内 `cloneResult.sandbox.name` / `.id`、`cloneResult.assets.copied`、`cloneResult.configs.copied`、`cloneResult.snapshot.path`：成功响应缺任一嵌套对象时抛错 | 已守卫 `cloneResult` 与 `success`；嵌套成功体字段未守卫（`/api/project-ops/clone` 契约返回） | 低 | `doClone` 成功分支归一化 `{ sandbox: d.sandbox ?? {}, assets: d.assets ?? {}, configs: d.configs ?? {}, snapshot: d.snapshot ?? {} }` 或在模板使用可选链 |
| R-06 | `asset-board/web/src/views/Categories.vue:14-16` | `v-if="healthData"` 分支内 `healthData.readonly_summary.total`、`healthData.generic_group_categories.length`、`healthData.field_gaps.length`：`/api/categories/health` 返回结构变化或缺字段时会抛错 | 已守卫 `healthData`；嵌套字段未守卫（接口契约返回） | 低 | `v-if="healthData && healthData.readonly_summary"` 或 `healthData.readonly_summary?.total ?? 0`；`loadHealth` 归一化默认数组 |
| R-07 | `asset-board/web/src/components/panels/MapDetailPanel.vue:5-17` | `v-if="tab === 'summary'"` 分支内 `summary.regions` / `.kinds` / `.total_cap` / `.lv_min` / `.has_boss` 等；`summary = computed(() => props.data.summary ?? {})`，缺 `summary` 时不抛错，但 `undefined === 0` 为假会走 `v-else` 摘要卡片并显示 `undefined` | 无 `v-if="summary"`；computed 默认 `{}`，**不会崩溃** | 低 | `summary` 补默认 `{ regions: 0, kinds: 0, total_cap: 0, lv_min: null, lv_max: null, has_boss: false, top_kinds: [] }`，或整块加 `v-if="props.data.summary"` |
| R-08 | `asset-board/web/src/views/Media.vue:180,186,187`（预览弹窗 `:202,220`） | `m.meta.name` / `m.meta.actions`、`preview.meta.name`：媒体列表项缺 `meta` 对象时抛错（`server/src/core/mediaIndex.js` 构造时始终写入 `meta`） | 预览弹窗已守卫 `v-if="preview"`；列表项 `meta` 未守卫（服务端构造保证对象） | 提示 | `m.meta?.name`、`(m.meta?.actions ?? []).join('/')` 提升防御性 |
| R-09 | `asset-board/web/src/views/QuestChain.vue:46`（DEPRECATED 遗留视图，仅作迁移参考） | `q.reward.gold` / `q.reward.xp`：任务记录缺 `reward` 对象时抛错（`server/src/routes/quests.js:20` 始终归一化 `reward:{gold,xp,items}`） | 未守卫 `q.reward`（服务端保证对象；新入口 `QuestBoard`/`QuestGraph` 已用 `q.reward?.gold ?? 0`） | 低 | `q.reward?.gold ?? 0` / `q.reward?.xp ?? 0`（遗留视图不阻塞当前页面） |

### 2.1 已正确守卫的同类样例（复核通过，不列入风险）

| 编号 | 文件:行号 | 守卫方式 |
|---|---|---|
| S-01 | `components/panels/MonsterDetailPanel.vue:8-25`、`:28-53` | `<template v-if="primaryAsset">` / `v-if="linkedAsset"` 包裹 `:key` 与 `ObjectEditor`，与修复后药品分支一致 |
| S-02 | `components/panels/MonsterDetailPanel.vue:58-62`、`:142-150` | `v-if="data.drop_group"` 包裹 `data.drop_group.drop_set`；`v-if="data.linked"` 包裹 `data.linked.*` |
| S-03 | `components/panels/MapDetailPanel.vue:110-112`、`:172-185` | `<template v-if="asset">` 包裹 `SpawnRegionsEditor` 与 `ObjectEditor`（`:key` 使用 `asset.id`） |
| S-04 | `components/panels/NpcDetailPanel.vue:72-98` | `<div v-if="npcMap && gridPoint">` 包裹 `gridPoint.x/y`、`npcMap.title` 等全部解引用 |
| S-05 | `components/DropReversePanel.vue:19-26`、`:39-144` | `<template v-if="result">` 包裹 `result.resolved.*` / `result.original.*` / `result.public.*`（构造器始终返回 `resolved` 对象） |
| S-06 | `components/panels/ItemDetailPanel.vue:71-76`、`:101-126` | `v-if="data.set"` 包裹 `data.set.set_id/name`；`v-if="linkedAsset"` 包裹 `linkedAsset.id` 与演示层 `ObjectEditor` |
| S-07 | `views/CatalogDetail.vue:9-85`、`:45-52` | `<template v-if="asset">` 包裹 `asset.*`；`v-if="wizardSaved"` 包裹 `wizardSaved.summary/publishAssetId` |
| S-08 | `views/RelationBoard.vue:47-73` | `v-if="selectedNode \|\| selectedEdge"` + 内层 `v-if="selectedNode"` / `v-else-if="selectedEdge"` 分支互斥守卫 |
| S-09 | `components/PlayerPreview.vue:76-121` | `currentRow`/`overview` computed 在 `board=null` 时返回 `{ cells: [] }` / `{ directions, rows: [], ... }` 默认对象，模板 `currentRow.cells` 与 `overview.rows` 安全 |
| S-10 | `components/QuickWizard.vue:66,69-71,128-134` | `expConfigOptions` 先过滤 `c.value && Array.isArray(c.value.exp_to_next)`，`selectedConfig` 仅从该集合取值；`v-if="selectedConfig"` 包裹后续解引用 |
| S-11 | `views/AuditTimeline.vue:101,108-117` | `row._jump` 有 `v-if="row._jump"` 守卫；`row._diff` 在 `displayGroups`/`tableRows` 映射时统一补 `summarizeChanges(...)` 数组，`row._diff.slice/length` 恒安全 |
| S-12 | `views/Validate.vue:4-7`、`views/Logs.vue:37-39`、`views/Prob.vue:25,33-35` | `summary` 默认 `{}`；`selected` 由 `v-if="selected"` 守卫；`detail` 由 `v-if="detail"` 守卫 |

## 3. 全站 Vue 覆盖清单（61/61）

扫描方式：逐文件提取 `<template>` 内全部 `{{ }}` / `:prop` / `v-if` / `v-else-if` / `v-for` / `v-model` / `@event` / `v-show` 表达式，按 v-if 分支与 computed/默认值逐个复核是否会解引用可空对象属性。61 个文件全部覆盖，结果如下：

**有发现（8 个）：**

- `components/panels/ItemDetailPanel.vue` → R-01（**已修复**，三视图与草稿保存零回退）
- `views/Publish.vue` → R-02、R-03（低风险，未改）
- `components/QuickWizard.vue` → R-04（低风险，未改）
- `views/ProjectOps.vue` → R-05（低风险，未改）
- `views/Categories.vue` → R-06（低风险，未改）
- `components/panels/MapDetailPanel.vue` → R-07（低风险逻辑默认值，未改）
- `views/Media.vue` → R-08（提示，未改）
- `views/QuestChain.vue` → R-09（低风险遗留视图，未改）

**其余 53 个文件已扫描未发现可空对象解引用崩溃点（全部已守卫/默认值安全/仅循环变量）：**

`App.vue`、`components/AssetCard.vue`、`components/AssetCreateDialog.vue`、`components/CardGrid.vue`、`components/DeleteAsset.vue`、`components/DetailDialog.vue`、`components/DialogueEntriesEditor.vue`、`components/DropList.vue`、`components/DropReversePanel.vue`、`components/InlineValueEditor.vue`、`components/MapThumb.vue`、`components/ObjectEditor.vue`、`components/OriginalDropList.vue`、`components/panels/MonsterDetailPanel.vue`、`components/panels/NpcDetailPanel.vue`、`components/panels/QuestDetailPanel.vue`、`components/panels/SetDetailPanel.vue`、`components/PendingBadge.vue`、`components/PlayerPreview.vue`、`components/PreviewImage.vue`、`components/ProjectDiffPanel.vue`、`components/PublishImpactPanel.vue`、`components/QuestGraph.vue`、`components/RefPanel.vue`、`components/RelationGraph.vue`、`components/ShortcutOverlay.vue`、`components/SpawnRegionsEditor.vue`、`components/StatePlaceholder.vue`、`views/AuditTimeline.vue`、`views/CatalogDetail.vue`、`views/CatalogList.vue`、`views/Configs.vue`、`views/Gm.vue`、`views/ImportBackup.vue`、`views/ItemDetail.vue`、`views/ItemList.vue`、`views/Logs.vue`、`views/MapDetail.vue`、`views/MapList.vue`、`views/MonsterDetail.vue`、`views/MonsterList.vue`、`views/NpcBoard.vue`、`views/OriginalMapBoard.vue`、`views/OriginalNpcBoard.vue`、`views/Overview.vue`、`views/PlayerBoard.vue`、`views/Prob.vue`、`views/QuestBoard.vue`、`views/RelationBoard.vue`、`views/Saves.vue`、`views/SearchBoard.vue`、`views/SetList.vue`、`views/Validate.vue`

> 说明：`views/Publish.vue`、`components/QuickWizard.vue`、`views/ProjectOps.vue`、`views/Categories.vue` 已在「有发现」中列出，故不在其余列表重复；合计 8 + 53 = 61 个文件。

## 4. 结论

1. 唯一可复现的运行时 `console error` 为药品分支 `primaryAsset.id` 空值解引用（`[BY-E2E]`），已用 `<template v-if="primaryAsset">` 守卫修复，修复后与 `MonsterDetailPanel`/非药品分支保持一致。
2. 其余 8 处均为**依赖服务端契约的嵌套属性解引用或默认值提示**，当前接口契约下不可复现崩溃，按要求未改动其他既有 Vue 文件，已给出逐条改法与行号供 C 统一处理。
3. 全站 61 个 Vue 文件 100% 覆盖；所有发现均定位到 `文件:行号`，未把未修项写成已修。
