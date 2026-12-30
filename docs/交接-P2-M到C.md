# 交接 · P2 会话 M → 会话 C（AB-PLAN-31：通用分类页卡片化 + 只读分类入口收敛）

> 写入者：会话 M（独占写 `asset-board/web/src/views/{CatalogList,CatalogDetail}.vue`、`asset-board/web/src/components/{ObjectEditor,AssetCreateDialog}.vue`、`asset-board/web/src/lib/catalogCardModel.js`、`asset-board/tests/catalog_cards_readonly.test.mjs`、本文件）。
> 需求 / 验收：`AB-REQ-35` / `A137`；计划：`AB-PLAN-31`（`plan_7984ec60-8bf5-4ca1-b8bd-14cead85e211`）。
> 依据：`docs/并行开发分工-长尾补齐四会话-2026-12-30.md` §0/§1/§5/§6、`docs/交接-P2-E到C.md` §6、`docs/交接-P2-F到C.md` §2、dev-board `AB-REQ-35` / `A137`。
> 更新时间：2026-12-30。

## 1. M-1～M-4 交付状态

| 任务 | 状态 | 文件 | 说明 |
|---|---|---|---|
| M-1 卡片/表格双视图 | **完成** | `web/src/views/CatalogList.vue`、`web/src/lib/catalogCardModel.js` | 保留表格视图 / 分页（每页 50）/ 搜索 / 枚举筛选 / 成就 8 表页签；新增卡片视图，复用 `CardGrid` + `AssetCard` + `PreviewImage`；视图切换（`?view=card\|table`）并记住选择（`localStorage['assetboard.catalog.view']`）；纯函数沉淀在 `catalogCardModel.js`（`catalogCard` / `catalogImage` / `statsFromRow` / `fmtValue` / `catalogEmptyText` / `pickView` / `catalogListQuery`） |
| M-2 只读分类入口收敛 | **完成** | 同上 + `web/src/views/CatalogDetail.vue`、`web/src/components/ObjectEditor.vue`、`web/src/components/AssetCreateDialog.vue` | 只读判定全部来自 `read_only` / `read_only_reason` 字段（不硬编码清单）：CatalogList 隐藏「新建」+ 显示「只读浏览」徽标与原因 alert；CatalogDetail 不挂可写 `ObjectEditor`（只读字段 + 完整 JSON）、隐藏删除；`ObjectEditor` 新增 `readOnly` / `readOnlyReason` props 兜底（禁用表单、隐藏保存按钮、`save()` 直接拦截不发 PUT、只读不发 `check-name`）；`AssetCreateDialog` 对 `editor.read_only=true` 禁用提交并在 `save()` 拦截不发 POST |
| M-3 详情大弹窗 + 深链 | **完成** | `web/src/views/CatalogList.vue`、`web/src/views/CatalogDetail.vue` | 卡片/表格点击进 `DetailDialog` 大弹窗，URL 写 `?detail=<asset id>`（关闭清 query，列表页码/滚动不回退）；`DetailDialog` 传 `:publishable="false"`（不出现「保存并发布」）；可写分类属性页签挂 `ObjectEditor`（PUT 草稿）→ footer「去发布（写回源文件）」跳 `/system/publish?asset=<id>`；只读分类 footer 只有「关闭」；`/catalog/:cat/:id` 深链页（CatalogDetail）同步收敛只读口径 |
| M-4 回归与交接 | **完成** | `tests/catalog_cards_readonly.test.mjs`、本文件 | 端口 5288；纯函数 + mini express 只读元数据 + 源码接线断言；脚本已登记并关联 `AB-PLAN-31`，经 dev-board 触发 `test_run passed`；`npm run build` exit 0 |

### 关键口径（M-1）

- **卡片模型**：`catalogCard(row, { category, columns, toUrl: mediaUrl, readOnly })` → 与 `lib/cardModels.js` 的 `toCardModel` 兼容的 Card（`uid/kind/title/subtitle/image/badges/stats/status`），`AssetCard` 直接可渲染。
- **关键属性**：服务端 `stats`（`map`/`monster` 等）优先，其余从列表列 `row.cols`（editor 常改组前 5 个字段）补足，**去重、去空、封顶 4 项**（`CARD_STAT_LIMIT = 4`，落在 3–5 项内）；空值如实省略，不补 0、不编造。
- **缺图**：`catalogImage(row, category, toUrl)` 只认 `preview_path`（列表）或 `preview{path,missing,reason}`（详情）；没有就 `missing:true` + 原因（`skill→no_icon`、`npc/original_npc/original_monster/monster→no_face`、`map→no_atlas`、其余 `no_image`），**不回退到别的图**；`AssetCard`/`PreviewImage` 渲染统一「缺图」占位并自动补「缺图」徽标。
- **表格不倒退**：表格列、`el-pagination`、`/assets?category&q&page&limit&columns&filter` 查询参数与 `filters` 枚举下拉、成就 8 表页签（`ACHIEVEMENT_CATEGORIES`）全部保留；表格行点击改为打开大弹窗（原来跳 `/catalog/:cat/:id`，该路由页面仍保留可用）。
- **视图记忆**：`pickView(route.query.view, localStorage, 'card')`，默认卡片；`view=card` 不写进 URL（`catalogListQuery`）。

## 2. 只读分类口径（重要，给 C 的接线说明）

1. **判定来源**：`resolveReadOnly(catMeta, editorMeta)` —— 先看 `GET /api/categories` 行的 `read_only`（权威），该字段缺失时回退 `GET /api/categories/:key/editor` 的 `read_only`，两者都缺失才按可写。**前端没有任何只读分类硬编码清单**（测试有反向断言）。
2. **现状实测**：当前 `GET /api/categories`（`server/src/routes/categories.js` 的 `GET /`）**不返回 `read_only` / `read_only_reason`**（只有 `/:key/editor` 带），所以线上实际走的是 editor 回退分支，效果一致；若 C 后续在 `GET /api/categories` 补上这两个字段，前端自动优先使用，无需再改（测试对两种形态都做了断言）。
   - 可选建议（所有权在 C / 后端会话）：`GET /api/categories` 的每行补 `read_only` / `read_only_reason`（与 `/:key/editor` 同一份 `READONLY_BROWSE` / `READONLY_CATEGORIES` 口径），前端已兼容。
3. **read_only=true 的实测集合（12 个）**：任务书点名的 7 个 = `equip_set`、`original_npc`、`original_dialog_page`、`original_map`、`original_map_link`、`original_safe_zone`、`monster`；另有 4 个同字段只读分类 `dungeon`、`teleport_profile`、`codex`、`codex_group`（`READONLY_BROWSE` 里原本就有）。测试断言 `read_only` 集合 == `publisher.READONLY_BROWSE ∪ READONLY_CATEGORIES`（当前 12 个），即 7 个必含、其余按字段自动收敛，**与后端 blocked 口径完全一致**。
4. **与 `DetailDialog publishable=false` 一致**：CatalogList 的详情弹窗恒传 `:publishable="false"`，从不渲染「保存并发布」；可写分类写回只走「PUT 草稿 → 去发布页」两步，只读分类 footer 只有「关闭」。
5. **三层兜底**：`CatalogList`（隐藏新建/不挂 `AssetCreateDialog`/不挂可写 `ObjectEditor`）→ `CatalogDetail`（不挂可写 `ObjectEditor`、隐藏 `DeleteAsset`、只读字段 + 完整 JSON 默认展开）→ `ObjectEditor` / `AssetCreateDialog`（自身对 `readOnly` / `editor.read_only` 兜底，即使被别处调用也不发写请求）。

## 3. 卡片/表格双视图与详情大弹窗

- 入口：`/catalog/:category`（`CatalogList.vue`），成就合并入口 `/catalog/achievement`（内部 8 表页签，URL 仍是 `/catalog/achievement`，`?detail=` 同样可用）。
- URL query：`?view=table`（默认卡片不写）、`?q=`、`?page=`、`?detail=<asset id>`；`router.replace` 同步，不新增路由、不改 `router.js` / `navigation.js` / `App.vue`。
- 弹窗页签：`attrs`（可写=属性编辑器 / 只读=只读详情）、`refs`（`RefPanel`）、`raw`（完整 JSON 只读）；`ObjectEditor` 保存后 `saved` → 刷新详情与列表（`updated_at` 变化触发重新 hydrate），`dirty` 传给 `DetailDialog` 做关闭确认。
- 新建成功（仅可写分类）：`onCreated` 刷新列表并在同一页打开新记录的大弹窗（不再跳独立详情页）。
- `/catalog/:cat/:id`（`CatalogDetail.vue`）保留可用：可写分类仍是 `ObjectEditor` + `DialogueEntriesEditor`（npc）+ `RefPanel`；只读分类改为「只读字段 + 完整 JSON（默认展开）」并隐藏删除按钮。

## 4. 红线自查

- 只改独占写范围 5 个前端文件 + 1 个测试 + 本交接文件；**未改**后端、`router.js` / `navigation.js` / `App.vue`、`tests/run_all.mjs`、`DetailDialog.vue`、`CardGrid.vue` / `AssetCard.vue` / `PreviewImage.vue`。
- 未重启 5280 活服务；未写真实游戏仓（测试只在 `os.tmpdir()` 临时副本操作，`assets` 用目录联接只读）；未装新依赖。
- 未绕过「PUT 草稿 → 去发布页」两步：弹窗内不做「保存并发布」，`publishable` 恒 false。
- 未硬编码只读分类清单；缺图显式占位不冒充。

## 5. 建议并入 `run_all.mjs` 的断言（仅 C 可写）

可直接复用 `tests/catalog_cards_readonly.test.mjs` 的断言函数，或最小集：

- **只读分类元数据（后端口径）**：
  - `GET /api/categories` 返回 33 分类；
  - 对每个分类 `GET /api/categories/:key/editor` 均返回布尔 `read_only`；
  - `read_only=true` 的集合 ⊇ `['equip_set','original_npc','original_dialog_page','original_map','original_map_link','original_safe_zone','monster']`，且 == `publisher.READONLY_BROWSE ∪ READONLY_CATEGORIES`；
  - 每个只读分类 `read_only_reason` 非空；`monster` 原因含「怪物」「只读」且不含「都不支持」（AB-031 文案）；`equip_set` 原因含 `set_bonuses.json`；
  - 可写样本 `skill/card/shop/npc/quest/achievement/achievement_category/map/item/original_item/original_monster/original_drop` 的 `read_only === false`。
- **`lib/catalogCardModel.js` 纯函数**：
  - `catalogImage({preview_path:'x.png'}, 'skill', toUrl)` → `missing:false` 且 `url` 用 `toUrl` 拼；无 `preview_path` → `missing:true, reason:'no_icon', url:''`；`achievement_category` → `no_image`；`npc` → `no_face`；`map` → `no_atlas`；
  - `catalogCard` 关键属性 ≤4 项、去空去重、字符串值；`toCardModel` 后缺图自动带「缺图」徽标、只读卡片带「只读浏览」徽标；
  - `resolveReadOnly(categories行, editor行)`：categories 有 `read_only` 以其为准（source=`categories`），缺字段回退 editor（source=`editor`），都缺按可写（source=`none`）；对 33 分类逐类结果与后端 `read_only` 一致；
  - `readOnlyFieldGroups` 成对上下限合并一行、尾字段不重复、空值 `—`；`pickView` / `catalogListQuery` / `catalogEmptyText` 口径。
- **前端接线（源码断言，不占端口）**：
  - `CatalogList.vue`：含 `CardGrid` / `DetailDialog` / `ObjectEditor` / `RefPanel`；`v-model="view"` + `VIEW_STORAGE_KEY` + `pickView`；保留 `<el-table` / `<el-pagination` / `ACHIEVEMENT_CATEGORIES` / `filters` / `api('/assets' + qs({`；`<el-button v-if="!readOnlyInfo.readOnly" ... @click="createOpen = true">新建</el-button>`；`<AssetCreateDialog v-if="!readOnlyInfo.readOnly"`；`:publishable="false"`；`v-if="!detailReadOnly.readOnly"` 包 `ObjectEditor`；`route.query.detail` 深链 + `onDialogClose` 清 query；`path: '/system/publish'` 两步跳转；
  - `CatalogDetail.vue`：`v-if="!readOnlyInfo.readOnly"` 才渲染 `ObjectEditor` 与 `DeleteAsset`；只读时 `readOnlyFieldGroups` + 完整 JSON；`resolveReadOnly` 动态判定；
  - `ObjectEditor.vue`：`readOnly` / `readOnlyReason` props、`:disabled="isReadOnly"`、`<el-button v-if="!isReadOnly" ... 保存（草稿）`、`save()` 里 `if (isReadOnly.value)` 拦截在 `saveWithRename({` 之前；
  - `AssetCreateDialog.vue`：`:disabled="isReadOnly"`、`save()` 里 `if (isReadOnly.value)` 拦截在 `api('/assets', { method: 'POST'` 之前；
  - 反向断言：4 个页面/组件不出现只读分类清单字面量（`equip_set` / `original_dialog_page` / `original_map_link` / `original_safe_zone` / `original_npc` / `original_map` / `'monster'` / `READONLY_CATEGORIES`）。
- **回归**：既有 `tests/ui_cards.test.mjs` 中 `CatalogList 其他分类保持表格`（含 `<el-table` 与 `/assets`）与 `CatalogList 成就合并入口`（`ACHIEVEMENT_CATEGORIES` / `el-tabs` / `achTab`）断言仍成立（本次未改这两处语义，卡片视图为新增，表格仍是 `v-else` 分支）。

## 6. dev-board 登记与测试记录

- 计划：`AB-PLAN-31`（`plan_7984ec60-8bf5-4ca1-b8bd-14cead85e211`），开工置 `in_progress`，测试通过后置 `done`（checklist 4 项已勾选）。
- 测试脚本：`asset-board/tests/catalog_cards_readonly.test.mjs`（命令 `node "E:/游戏/我的传奇管理台/asset-board/tests/catalog_cards_readonly.test.mjs"`，端口 5288，临时项目隔离）。
- 脚本登记：`script_c827ac80-28f3-43b6-a849-84d1cb19d908`（`type=integration`，`gate=none`，`timeout=600`，`client_request_id=ab-plan-31-script-catalog-cards-readonly`）。
- 关联计划：`link_23adbf79-eb43-4c8f-bc56-80aa7d8b86e8` → `plan_7984ec60-8bf5-4ca1-b8bd-14cead85e211`（`relation_type=verify`，`client_request_id=ab-plan-31-link-catalog-cards-readonly`）。
- dev-board 触发测试记录：`run_355b0204-5b02-48c0-a202-f842af9b6985` — **status=passed，exit_code=0，93 通过 / 0 失败，耗时 21.5s**（stdout 101 行，日志 `.dev-board/logs/run_355b0204-5b02-48c0-a202-f842af9b6985.log`）。
- 本地直接运行 `node asset-board/tests/catalog_cards_readonly.test.mjs`：93 通过 / 0 失败（exit 0）；回归 `node asset-board/tests/ui_cards.test.mjs`：110 通过 / 0 失败；`cd asset-board/web && npm run build`：exit 0（vite 6.4.6，1716 modules transformed，built in 8.10s）。
- 页面实测（5280 旧后端进程 + 新构建 dist，只读访问、未重启服务）：`#/catalog/equip_set` 无「新建」按钮、显示「只读浏览」徽标 + 原因 alert、卡片缺图占位（data-missing=1 / reason=no_image）、点卡片开大弹窗（`?detail=<id>`），页签「只读详情 / 关联 / 完整 JSON」，footer 仅「关闭」、无 ObjectEditor、无保存/发布按钮，关闭后 `?detail=` 清除；`#/catalog/skill` 有「新建」、50 张卡片有图标（data-missing=0），点卡片弹窗有 ObjectEditor「保存（草稿）」+ footer「去发布（写回源文件）」、无「保存并发布」；切「表格」→ `?view=table` + localStorage 记住，表格 50 行 + 分页 + 原有列头，行点击同样进大弹窗。
- 未重启 5280 活服务；未写真实游戏仓（测试全部在 `os.tmpdir()` 临时副本）；未改 `tests/run_all.mjs`。
- 提交：`9f32ef5`（`plan-31: M 会话通用分类页卡片化 + 只读分类入口收敛…`，只含本会话 7 个路径，未带入其他会话改动）。

## 7. 遗留 / 说明

- `CatalogList` 的卡片每页条数沿用既有 `limit = 50`（与表格分页一致，避免 `/assets` 查询参数变化）；`CardGrid` 的 `pageSize` 由页面传入 50，不改 `CardGrid.vue`。
- `AssetCreateDialog` 原本已显示 `read_only_reason` 的提示条，本次补上「禁用提交 + `save()` 拦截 + 表单禁用」，未改其它字段逻辑。
- `CatalogDetail.vue` 头部预览图从「仅 `skill`」改为「`asset.preview` 存在才渲染」（由后端 `resolvePreview` 决定，不硬编码分类）；无预览规则的分类不显示假图。
- 未发现需要后端配合的阻塞；`GET /api/categories` 补 `read_only` 字段是可选增强（前端已兼容）。
