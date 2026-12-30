---
AIGC:
  Label: "1"
  ContentProducer: 001191340100MA8QP9WJ5400000
  ProduceID: e8ac3316-1b1f-4a43-804f-340b243a150c:e31e6c36-e5fb-4662-bab7-34696db640ed
  ReservedCode1: ""
  ContentPropagator: 001191340100MA8QP9WJ5400000
  PropagateID: e8ac3316-1b1f-4a43-804f-340b243a150c:e31e6c36-e5fb-4662-bab7-34696db640ed
  ReservedCode2: ""
---
# 交接 · P2 易用性终局会话 AC → 会话 C（AB-PLAN-47：字段中文主标签与术语本地化）

> 写入者：会话 AC（独占写 `asset-board/web/src/lib/fieldLabels.js`、`asset-board/web/src/components/ObjectEditor.vue`、`asset-board/tests/field_labels.test.mjs`、本文件；以及 dev-board 登记/关联/test_run）
> 契约来源：`docs/并行开发分工-易用性终局四会话-2026-12-30.md` §0/§1/§5/§6、`docs/易用性评审-2026-12-30.md` §5 P1 #6、`docs/验收清单.md` A153、`docs/需求台账.md` AB-REQ-51。
> 更新时间：2026-12-30
> 红线自查：未改后端、未改 `router.js` / `navigation.js` / `App.vue`、未改 `tests/run_all.mjs`、未重启 5280、未写真实游戏仓、未新增依赖；只 `git add` 本会话独占路径。

## 1. AC-1～AC-3 交付状态

| 任务 | 状态 | 文件 / 证据 |
|---|---|---|
| AC-1 字段中文标签字典 | **完成**（93/93 可见字段 100% 覆盖） | `asset-board/web/src/lib/fieldLabels.js` |
| AC-2 ObjectEditor 接入 | **完成**（主副标签 + tooltip、只读与 payload 零变化） | `asset-board/web/src/components/ObjectEditor.vue` |
| AC-3 术语对照表与回归 | **完成**（本地 46 通过 / 0 失败；dev-board `passed`；build exit 0） | `asset-board/tests/field_labels.test.mjs`、本文件 §3 |

## 2. 字段标签与编辑器接入要点

### 2.1 `lib/fieldLabels.js`（纯函数，零依赖）

- 导出 `labelOf(key, category)` / `groupOf(key, category)` / `hintOf(key, category)`，另导出 `hasLabel` / `displayLabel` / `KNOWN_KEYS` 供回归统计与展示。
- **覆盖率**：`panelFields.js` 五组可见字段共 **93** 个唯一 key —— `ITEM_ORIGINAL_VISIBLE` 35、`ITEM_DEMO_VISIBLE` 40、`MONSTER_ORIGINAL_VISIBLE` 28、`MONSTER_DEMO_VISIBLE` 22、`MAP_VISIBLE` 11，全部有中文主标签与中文分组；中文口径与 `server/src/core/mir3.js` 语义映射一致（如 `min_dc`/`stats.min_dc` → 「攻击下限」、`item_type` → 「物品类型」、`required_amount` → 「需要等级 / 数量」）。
- **常见配置项**：`Idx` / `StdMode` / `NeedLevel` / `AcMin` / `AcMax` / `MacMin` / `MacMax` / `MinDc..MaxSc` / `Looks` 及小写 `min_dc` / `ac_min` / `mac_min` 等别名均映射为中文主标签；`Idx` 按分类消歧（`item`→物品编号、`original_item`→原版编号、`monster`→怪物编号）。
- **副标题与 tooltip**：`displayLabel(key)` 返回「攻击下限（min_dc）」主副标签；`hintOf(key)` 返回「原始字段：min_dc · DC · 物理攻击下限」。`Looks` 按 `mir3.js` unmapped 说明标注「源数据以 weapon_shape / armor_shape / helmet_shape 表达」，不伪造可编辑字段。
- **未知 key 原样返回**：`labelOf` / `groupOf` / `hintOf` / `displayLabel` 对未登记 key（含空串、null、undefined、数字）一律原样返回且不抛异常；有后端 schema 标签时 ObjectEditor 仅沿用 schema 标签，不臆造中文名。

### 2.2 `ObjectEditor.vue`

- 表单项使用 `#label` 槽渲染 `.field-label`（中文主标签）+ `.field-key`（英文 key 副标题），成对字段同样显示「攻击下限 / 攻击上限」+ `min_dc / max_dc`；`el-form-item :title="uiHint(f.key)"` 保留原始 key 与传奇3 字段名 tooltip。
- 分组标题走 `uiGroupLabel(grp)`：用首字段 `groupOf` 生成中文主标题并保留后端原始分组名作副标题（如「战斗属性（战斗）」），只读组显示「只读字段（只读）」。
- **保存链路零变化**：`const data = JSON.parse(JSON.stringify(form))`、`const body = { data }`、`saveWithRename(...)`、`biz_key` 改名逻辑完全未动；标签计算不写入 payload，字段名与值零变化。
- **M 的只读收敛不倒退**：`readOnly` / `readOnlyReason` props、`isReadOnly` 计算（`props.readOnly || asset.read_only`）、`:disabled="isReadOnly"`、只读 alert 文案、隐藏保存按钮、`save()` 前置拦截、`check-name` 只读跳过均保持原样。

## 3. 给 C 与后续会话的「英文术语 → 中文文案」对照表（统一口径）

> 依据：`docs/易用性评审-2026-12-30.md` §5 P1 #6；供 `run_all.mjs`、发布页、总览/统计文案与交接文档统一使用。**源文件字段名 / API 参数 / JSON key 保持英文不变，仅界面文案中文化。**

| 英文术语（代码 / 接口 / 状态） | 中文主文案 | 使用场景与说明 |
|---|---|---|
| `diff` / `publish/diff` | **待发布**（变更预览 / 待发布变更） | 发布回写前逐字段「旧值 → 新值」与格式指纹预览；只读分类在 diff 中归 `blocked` 分组并展示真实原因 |
| `job` / `publish_job` | **发布记录** | 一次发布生成的后台任务记录；列表显示时间、范围、文件数、状态与回归结果 |
| `rollback` | **回滚** | 撤销某次发布，逐字节还原源文件并同步台账 `data/status/source_hash`；二次确认后执行 |
| `verify` / `regression` | **回归结果** | 发布后异步回归钩子结果（`passed` / `failed` / `skipped`），展示在发布记录行 |
| `draft` | **草稿** | 资产 `status=draft`：保存到台账但未写回源文件；「保存（草稿）」按钮文案 |
| `published` | **已发布** | 资产或配置已写回源文件并同步哈希 |
| `blocked` | **已拦截（只读）** | 只读分类 / `.tres` 不支持写回时由后端返回的拦截分组 |
| `passed` / `failed` / `skipped` | **通过 / 失败 / 已跳过** | 回归结果、测试运行与门禁状态；跳过须写清原因，不写成通过 |
| `exit_code` | **退出码** | 仅排障详情中保留原始英文/数字，主文案优先「执行成功 / 执行失败」 |
| `pending` / `queued` | **待处理 / 排队中** | 测试运行与门禁互斥队列状态 |
| `Idx` / `StdMode` / `NeedLevel` / `Looks` | **物品编号 / 物品类型 / 需要等级（数量） / 外观编号** | 保留英文 key 作副标题/tooltip（见 `fieldLabels.js` 与 `displayLabel`） |
| `missing_media` / `dangling_ref` | **缺图 / 悬空引用** | 校验页 `code` 的中文主文案，排障时保留原始 code |

## 4. dev-board 登记 / 关联 / test_run

- 计划：`AB-PLAN-47`（`plan_fc10a654-5b49-49fb-bde0-59e01e3bb0af`），开工置 `in_progress`，闭环后置 `done`。
- 脚本：`script_3f4e86b1-c941-41e3-8a38-88f12142bc2b`；关联：`link_2094009c-2c11-43ab-8493-098aff01a256`（`source_type=plan, relation_type=verify` → `AB-PLAN-47`）。
- 命令：`node "E:/游戏/我的传奇管理台/asset-board/tests/field_labels.test.mjs"`（端口 5271 只读预留，不启服务）。
- `test_run`：`run_4ac5ebee-6a54-4baf-9f33-988e0e0aa808` — **status=passed，exit_code=0，duration_ms=185，本地 46 通过 / 0 失败**（触发时 dev-board 另有其它会话脚本在跑/排队，本脚本未排队、未跳过，未手改状态）。
- 构建：`cd asset-board/web && npm run build` → exit 0（vite 6.4.6，1721 modules transformed）。
- 回归抽查：`catalog_cards_readonly.test.mjs` 93/0、`ui_cards.test.mjs` 110/0，均 exit 0。

## 5. 给 C 的 `run_all.mjs` 建议断言（W/AC 均未改该文件）

1. **字段中文主标签**：对 `panelFields.js` 五组可见字段共 93 个 key 调用 `labelOf` 均返回中文主标签、`hintOf` 保留原始 key、`displayLabel` 形如「攻击下限（min_dc）」。
2. **未知 key 降级**：未登记 key 与空值经 `labelOf/groupOf/hintOf/displayLabel` 原样返回、不抛异常、不臆造中文名。
3. **编辑器展示与 payload 不变**：`ObjectEditor.vue` 使用 `field-label` / `field-key` 主副标签、`hintOf` tooltip、`uiGroupLabel` 中文分组；`const body = { data }` 与 `saveWithRename` 保存链路不变。
4. **只读不倒退**：`readOnly` / `readOnlyReason` / `isReadOnly` / 隐藏保存按钮 / `save()` 前置拦截仍然存在。
5. **术语一致**：发布页与总览文案按 §3 对照表使用「待发布 / 发布记录 / 回滚 / 回归结果 / 草稿」，源文件 key 与接口参数不改名。

## 6. 提交

仅提交本会话 4 个独占写路径，commit message 带 `plan-47`；`git add` 不使用 `-A`。本轮未新建 Bug（纯展示层本地化，无功能缺陷）。
