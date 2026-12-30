# 交接 · P2 易用性终局会话 AG → 会话 C（AB-PLAN-51：常用任务向导）

> 写入者：会话 AG（独占写 `web/src/components/QuickWizard.vue`、`web/src/views/CatalogDetail.vue`、`tests/quick_wizard.test.mjs`、本文件；以及 dev-board 登记 / test_run）
> 契约来源：`docs/并行开发分工-向导与徽标两会话-2026-12-30.md` §0/§1/§3/§4、`docs/易用性评审-2026-12-30.md` §5 P2、`docs/并行开发分工-管理台卡片化-2026-12-30.md` §4.5（两步发布红线）、`docs/验收清单.md` A157（需求 `AB-REQ-52` 之 `AB-REQ-55` / 计划 `AB-PLAN-51`）
> 更新时间：2026-12-30
> **未改动**：后端（`routes/assets.js`、`routes/configs.js`、`routes/publish.js`、`core/publisher.js` 等）、`web/src/router.js` / `navigation.js` / `App.vue`、`tests/run_all.mjs`、其他业务视图；未新增依赖；未重启 5280 活服务；真实游戏仓零写入。

## 1. AG-1～AG-3 交付状态

| 任务 | 状态 | 文件 / 证据 |
|---|---|---|
| AG-1 三条分步向导 | **完成** | `web/src/components/QuickWizard.vue`（结构化草案纯逻辑 + 3 步 UI + AC `fieldLabels.js` 主副标签） |
| AG-2 CatalogDetail 接入与两步发布 | **完成** | `web/src/views/CatalogDetail.vue`（「常用向导」入口按 `read_only` 隐藏；提交只写草稿并引导「去发布」） |
| AG-3 回归与交接 | **完成** | `tests/quick_wizard.test.mjs`（5267）、`npm run build`、dev-board 登记与 test_run |

### AG-1 三条向导的真实字段口径

| 向导 | 步骤 | 真实数据口径（只读核对 5280） | 草案产出 |
|---|---|---|---|
| **加掉落** | 选怪物 → 选掉落组 → 选物品 → 填几率/数量 → 草案预览 | `original_monster`（410）→ `original_drop`（407 组，`biz_key=<monster_id>#<drop_set>`，`data.drops[]` 含 `drop_index / original_monster_id / item_id / original_item_id / chance / amount / drop_set / part_only / easter_event / enabled / disabled_reason / monster_name`）→ `original_item` | `PUT /api/assets/<drop_group_id>` `{ data: { drops: [...原有, 新增行] } }`；`drop_index = max(现有)+1`；`chance` 是分母（1=100%，100≈1%，与 `lib/dropImpact.js` 一致），非百分比；怪物无掉落组时显式提示不臆造新资产 |
| **改商店** | 选商店 → 选商品（新增/移除）或价格/限购 → 草案预览 | `shop`（8 条，`data.stock_template: string[]`、`buy_markup`、`sell_ratio`、`level_range`、`refresh_days`、`reputation_required`、`daily_limit` 仅部分商店有） | `PUT /api/assets/<shop_id>` `{ data: patch }`；patch 只含真实存在的字段；商店无 `buy_markup` / `daily_limit` 时显式提示「已忽略，不臆造字段」；单品价格/数量字段不存在时不伪装（「数量」按商品条目数或已有 `daily_limit` 表达） |
| **改经验表** | 选经验配置条目 → 填等级/经验值 → 草案预览 | `GET /api/configs?limit=500` 中 `value.exp_to_next` 为数组的条目（实测 `exp_table`，200 级，源文件 `resources/data/exp_table.tres`，`writable=true`） | `PUT /api/configs/exp_table` `{ value: { ...原值, exp_to_next: [...仅改 level-1] }, note: 'quick-wizard' }`；`publishAssetId = 'cfg:exp_table'` 供发布页 `?asset=` 预选 |

- **中文主标签 + key 副标题**：复用 AC 的 `lib/fieldLabels.js` `displayLabel(key, category, fallback)`；已知字段（如 `original_monster_id` → `原版编号（original_monster_id）`）用 AC 字典，向导专属字段（`chance` / `stock_template` / `exp_to_next` 等）提供明确中文 fallback，未知项显式提示不臆造。
- **禁止自由写 JSON**：模板无 `<textarea>` / `JSON.parse` 编辑框，只提供下拉选择与数值输入，草案表格展示结构化字段。

### AG-2 两步发布与只读收敛

- `CatalogDetail.vue` 头部「常用向导」按钮仅在 `!readOnlyInfo.readOnly` 时渲染；`readOnlyInfo` 仍由 `resolveReadOnly(catMeta, editorMeta)` 按 `/api/categories` 的 `read_only` 字段动态判定（M 的只读收敛零倒退）。
- `QuickWizard` 在 `onSaveDraft()` 中按 `draftRequest(draft)` 调用既有草稿接口 `PUT /api/assets/:id` 或 `PUT /api/configs/:key`；**不调用 `/api/publish`，不创建 publish_job，不绕过 diff / 事务 / 回归钩子**。
- 保存成功后发 `submitted` / `goto-publish` 事件，`CatalogDetail` 展示「草稿已保存（未发布）」提示与「去发布」按钮，跳转 `/system/publish?asset=<publishAssetId>` 做 diff 二次确认。
- 原「只读字段（只读分类）」「完整 JSON（只读）」「关联（RefPanel）」与 `ObjectEditor` / `DialogueEntriesEditor` 完全保留。

## 2. dev-board 登记与测试记录

### 脚本登记与关联

- 脚本：`asset-board/tests/quick_wizard.test.mjs`（分工端口 5267，纯逻辑 + 源码契约 + mini http 临时项目草稿保存，不写真实游戏仓）。
- 命令：`node "E:/游戏/我的传奇管理台/asset-board/tests/quick_wizard.test.mjs"`。
- 登记：`script_f2446c1e-0167-4cb4-8b07-e358307e44c2`（`type=integration`，`gate=none`，`timeout=300`，`client_request_id=ab-plan-51-quick-wizard-script`）。
- 关联计划：`link_5caf566e-d06e-48f3-bc91-182a28dee2e2` → `plan_96f3de2d-fe75-41ed-a600-912709d8ab24`（`relation_type=verify`）。
- dev-board 触发：`run_ae0bfb3c-1eab-4f5e-b42c-948293419813` — **status=passed，exit_code=0，43 通过 / 0 失败**（触发时 `running=0, queued=0`，无排队 / 跳过）。

### 本地回归

- `node asset-board/tests/quick_wizard.test.mjs`：43 通过 / 0 失败，exit 0。
- `node asset-board/tests/catalog_cards_readonly.test.mjs`：93 通过 / 0 失败（exit 0，M 段只读收敛零回归）。
- `cd asset-board/web && npm run build`：exit 0。
- mini http 临时项目三条 PUT 草稿断言全通过，零 `POST /api/publish`、零真实游戏仓写入。

## 3. 建议并入 `tests/run_all.mjs` 的断言清单（仅 C 可写，AG 未改）

1. **三条向导与纯逻辑**：`QuickWizard.vue` 普通 `<script>` 导出 `WIZARD_TYPES` / `WIZARD_FIELDS` / `fieldMeta` / `buildDropDraft` / `buildShopDraft` / `buildExpDraft` / `draftRequest`；`buildDropDraft` 按真实 `original_drop.drops[]` 字段生成且 `drop_index = max+1`、`chance` 为分母；`buildShopDraft` 不臆造不存在的 `buy_markup` / `daily_limit`；`buildExpDraft` 仅改 `exp_to_next[level-1]` 且保留其他字段。
2. **中文主标签 + key 副标题**：`QuickWizard.vue` 引用 `../lib/fieldLabels.js` 的 `displayLabel`，且模板无自由 JSON 编辑框（反向断言 `!/<textarea/.test(src) && !src.includes('JSON.parse')`）。
3. **两步发布红线**：`draftRequest` 仅产出 `PUT /assets/:id { data }` 或 `PUT /configs/:key { value, note }`；`QuickWizard.vue` 不含 `api('/publish'` 与 `asset_ids` POST 发布；`CatalogDetail.vue` 含「草稿已保存（未发布）」与 `path: '/system/publish'`。
4. **只读隐藏与既有页签不倒退**：`CatalogDetail.vue` 的「常用向导」按钮与 `<QuickWizard>` 均受 `!readOnlyInfo.readOnly` 约束，且保留 `只读字段（只读分类，不提供编辑）` / `完整 JSON（只读）` / `<RefPanel` / `resolveReadOnly`。
5. **可选收口**：若 C 希望 `run_all.mjs` 直接复用本脚本，建议 `spawn('node', ['asset-board/tests/quick_wizard.test.mjs'])` 并断言 exit 0，避免两处断言漂移。

## 4. 给 C 的集成提示

1. **无需后端改动**：本会话完全复用已有 `PUT /api/assets/:id` 与 `PUT /api/configs/:key`，不改 `routes/configs.js` / `routes/publish.js` / `core/publisher.js`。
2. **与 AC/AD 的复用关系**：`QuickWizard.vue` 直接 import AC 的 `lib/fieldLabels.js`（`displayLabel`）与 AD 的 `lib/configGroups.js`（`labelOf` 用于经验配置条目中文名），零交集、零重复字典。
3. **与 AH 的配合**：向导保存草稿后跳 `/system/publish?asset=<publishAssetId>`；AH 的待发布计数徽标可反映本次草稿变更，两者口径一致（`cfg:exp_table` 为配置类发布资产 ID）。
4. **怪物无掉落组**：加掉落向导仅枚举已存在的 `original_drop` 组，不臆造 `POST /api/assets`；若需给无掉落组怪物新建，请走怪物详情内的既有掉落组流程。

## 5. 本地与台账核验补记

- 计划 `AB-PLAN-51`（`plan_96f3de2d-fe75-41ed-a600-912709d8ab24`）：开工置 `in_progress`，交付完成后置 `done`。
- 脚本登记 / 关联 / test_run：见 §2。
- 提交：`7a28908`（plan-51，4 文件 +844 / -3，message 带 `plan-51`）；只 `git add asset-board/web/src/components/QuickWizard.vue asset-board/web/src/views/CatalogDetail.vue asset-board/tests/quick_wizard.test.mjs docs/交接-P2-AG到C.md`。
