# 交接 · P2 药品视图会话 AI → 会话 C（AB-PLAN-53：药品专用玩家可见属性与关联配置视图）

> 写入者：会话 AI（独占写 `web/src/lib/potionView.js`、`web/src/components/panels/ItemDetailPanel.vue`、`tests/potion_view.test.mjs`、本文件；以及 dev-board 登记 / test_run）
> 契约来源：`docs/并行开发分工-药品视图与快捷键两会话-2026-12-30.md` §0/§1/§3/§4、`docs/验收清单.md` A159（需求 `AB-REQ-57` / 计划 `AB-PLAN-53`）
> 依据：`docs/易用性评审-2026-12-30.md` §5 P2、用户原始需求 `R2`（「消耗品分为药品和其他消耗品；药品只展示玩家可见属性，最多有关联配置」）、`docs/需求评审-管理台卡片化与领域细化-2026-12-30.md` §1 R2 / §2 Q2、`server/src/core/taxonomy.js`（`POTION_RULES`）
> 更新时间：2026-12-30
> **未改动**：`server/src/core/taxonomy.js` 及所有后端、`web/src/views/ItemList.vue`、`web/src/components/ObjectEditor.vue`、`web/src/router.js` / `navigation.js` / `App.vue`、`tests/run_all.mjs`；未重启 5280，未写真实游戏仓，未新增依赖。

## 1. AI-1～AI-3 交付状态

| 任务 | 状态 | 文件 |
|---|---|---|
| AI-1 药品纯函数模型 | **完成** | `web/src/lib/potionView.js`（新） |
| AI-2 ItemDetailPanel 药品分支 | **完成** | `web/src/components/panels/ItemDetailPanel.vue` |
| AI-3 回归与交接 | **完成** | `tests/potion_view.test.mjs`（新）、本文件 |

### AI-1 口径要点

- `isPotion(card, data)`：优先取 `card.group === 'potion'`；缺失时严格镜像 `taxonomy.classifyItem()`（Demo 层 `item_type=potion`；R 层 `consumable` 命中 `POTION_RULES` 的 `can_auto_pot` / 回复字段 / `stats` 回复字段 / 名称 / `use_effect` 语义），**与后端 `classifyItem().group === 'potion'` 严格一致**。
- `playerVisibleFields(data)`：只保留名称/图标/说明、回复 HP/MP（兼容顶层与 `stats` 嵌套）、自动喝药与冷却、使用等级/职业限制；白名单 `PLAYER_VISIBLE_KEYS`，明确排除 `weight / price / max_durability / flags / source_fields / stats_raw / item_type_id / internal_name / sell_rate / shape / part_count / equipment_categories / original_item_type` 等内部字段；未知字段不进玩家可见区；每行带 AC `labelOf` / `displayLabel` 的中文主标签 + 英文 key 副标题。
- `relatedConfigs(data, relations)`：只汇总真实存在的商店 / 掉落 / 任务 / 套装 / 概率表 / 刷怪关联（兼容 `GET /api/assets/:id/refs` 的 `out/in/prob/textRefs/impact`）；全部为空返回 `{ hasAny:false, emptyText:'无关联配置', groups:[] }`，绝不伪造关联。

### AI-2 ItemDetailPanel 药品分支

- `tab === 'attrs'` 在 `potionBranch` 为真时默认显示「玩家可见属性（只读）」摘要卡片 + 「关联配置」默认展开折叠区（按当前资产 `GET /api/assets/:id/refs` 读取），另保留「完整字段（草稿编辑）」折叠区，内部复用既有 `ObjectEditor` 与 `saveAndPublish` 两步（PUT 草稿 → `/publish/diff` 二次确认 → `/publish`）。
- 非药品道具完全落在原 `<template v-else>` 分支，渲染与编辑逻辑零变化；AC 中文主标签与 `READONLY_PUBLISH_CATEGORIES` / `canPublish` 只读收敛不倒退。

### AI-3 覆盖与回归

- `node asset-board/tests/potion_view.test.mjs`：**30 通过 / 0 失败**，exit 0（含真实药品 6 条样本与 `taxonomy.classifyItem` 一致性核对、玩家可见字段裁剪、真实 `/assets/:id/refs` 汇总、非药品不倒退与交接自检）。
- 回归：`node asset-board/tests/field_labels.test.mjs` 46/0；`node asset-board/tests/ui_cards.test.mjs` 110/0。
- `npm run build`（`asset-board/web`）→ **exit 0**（vite 6.4.6，1727 modules）。

## 2. dev-board 登记与测试记录

### 脚本登记（`POST /api/scripts`）与计划关联（`POST /api/links`）

| 项 | 值 |
|---|---|
| 计划 | `AB-PLAN-53` / `plan_0b6a5981-b8bb-4b42-996f-b2a457ab4aa3` |
| 脚本 | `asset-board/tests/potion_view.test.mjs`（端口 5265） |
| 命令 | `node "E:/游戏/我的传奇管理台/asset-board/tests/potion_view.test.mjs"` |
| 登记脚本 ID | `script_16026cbb-c72d-4e02-ba02-e4a78b4a9de0`（`type=integration`，`gate=none`，`timeout=300`，`client_request_id=ab-plan-53-potion-view-script`） |
| 关联计划 ID | `link_5c11a1cd-bf32-40f5-81dc-72bb0cfb4cdf`（`relation_type=verify`） |

### test_run 汇总

> 触发前已查 dev-board `GET /api/health` 与 `GET /api/test-runs?status=running/queued`，如实记录排队 / 跳过 / 等待。

| 脚本 | run_id | 状态 | exit_code | 说明 |
|---|---|---|---|---|
| `potion_view.test.mjs` | `run_0f35cbab-2e13-4cce-9bfe-838e30155861` | **passed** | 0 | 本地 30 通过 / 0 失败；触发前 `running=0, queued=0`，无排队 / 跳过 |

## 3. 给会话 C 的 `run_all.mjs` 建议断言（可追加，不阻塞集成）

1. **药品纯函数**：`web/src/lib/potionView.js` 导出 `isPotion` / `playerVisibleFields` / `relatedConfigs`；`isPotion` 与 `server/src/core/taxonomy.js` 的 `classifyItem().group === 'potion'` 在真实药品样本与非药品样本上一致。
2. **玩家可见字段裁剪**：`playerVisibleFields()` 输出键均属于 `PLAYER_VISIBLE_KEYS`，不含 `weight` / `price` / `max_durability` / `flags` / `source_fields` / `stats_raw`；每行带 AC 中文主标签 + 英文 key 副标题。
3. **关联配置真实性**：`relatedConfigs()` 无关联时 `emptyText === '无关联配置'` 且 `groups.length === 0`；有关联时只汇总真实 `/assets/:id/refs` 条目。
4. **面板分支与两步发布**：`ItemDetailPanel.vue` 含 `potionBranch` / `玩家可见属性（只读）` / `关联配置` / `完整字段（草稿编辑）` / `ObjectEditor` / `saveAndPublish` / `publishAsset`；非药品 `<template v-else>` 分支与 `READONLY_PUBLISH_CATEGORIES` 保留。

## 4. 集成提示与红线

- 本会话只改 `potionView.js` 与 `ItemDetailPanel.vue`，`ItemList.vue` 传入的 `:data` 与 `:assets` 契约不变；`DetailDialog` 页签 `attrs` 逻辑不变。
- 药品分支的关联配置引用 `GET /api/assets/:id/refs`（已存在接口，只读），失败时降级显示「无关联配置」，不影响草稿编辑。
- dev-board：计划 `AB-PLAN-53` 开工置 `in_progress`，交付完成后置 `done`；脚本登记 + 关联 + test_run passed（见 §2）。
- 提交：`cce1b37`（plan-53，4 文件 +527，message 带 `plan-53`）；只 `git add asset-board/web/src/lib/potionView.js asset-board/web/src/components/panels/ItemDetailPanel.vue asset-board/tests/potion_view.test.mjs docs/交接-P2-AI到C.md`。
