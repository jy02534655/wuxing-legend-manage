# 交接 · P2 会话 Q → 会话 C（AB-PLAN-35：怪物掉落链路与爆率影响评估 · 双路径口径）

> 写入者：会话 Q（独占写 `asset-board/web/src/components/{OriginalDropList,DropList}.vue`、`asset-board/web/src/lib/dropImpact.js`、`asset-board/tests/drop_impact.test.mjs`、本文件）。
> 需求 / 验收：`AB-REQ-39` / `A141`；计划：`AB-PLAN-35`（`plan_33587d6a-dd0b-4ee7-ace2-27f40fccdb76`）。
> 依据：`AGENTS.md` 自定义约束三（原版数值层与掉落双路径）、`docs/并行开发分工-纵深补齐四会话-2026-12-30.md` §0/§1/§5/§6、`docs/文件权威源归属.md` §2.2。
> 更新时间：2026-12-30。

## 1. Q-1～Q-4 交付状态

| 任务 | 状态 | 文件 | 说明 |
|---|---|---|---|
| Q-1 双路径显式标注 | **完成** | `web/src/components/OriginalDropList.vue`、`web/src/components/DropList.vue`、`web/src/lib/dropImpact.js` | 两个组件顶部 `el-alert` 明确当前来源路径：OriginalDropList = `original/monsters.json` 逐怪掉落（组 `monster_id#drop_set`）；DropList = `drops/drops.json` 公共表（只服务未映射原版 ID 的 Demo kind）。两者都渲染 `PATH_WARNING`：「评估爆率改动必须区分两条路径…两条路径的掉率不得混算」+ `CHANCE_NOTE`（chance 是分母不是百分比）。两条路径各算各的，纯函数也做了「不混算」反向断言 |
| Q-2 组健康度与链路视图 | **完成** | `web/src/lib/dropImpact.js`、`OriginalDropList.vue`、`DropList.vue` | `dropImpact.js` 沉淀纯函数（见 §3）；OriginalDropList 增「链路与影响」页签（组内条目/启用占比/期望命中条数 Σp/至少掉 1 件概率/异常计数 + 按单行概率降序的掉落链 + 重复道具/数量异常/几率异常/缺关联告警）；DropList 增同款页签（整池概率合计=1、期望掉落件数 ×roll_count、重复/数量区间/权重/缺关联）。物品→道具台账 `item_exists` 命中给台账名字，缺关联显式「未找到」且**不伪造名字** |
| Q-3 改动影响预演（只读） | **完成** | `OriginalDropList.vue`、`DropList.vue`、`dropImpact.js` | OriginalDropList 编辑区下方「保存前 vs 保存后（只读预演，未保存不改源文件）」：期望命中条数 Σp 前后+差值、至少掉 1 件概率前后、条目/启用数、新增/删除/修改条目（字段级）、受影响物品；DropList 弹窗内同款预演（权重合计 / 本行概率 / 池内概率合计 / 期望件数 / 受影响物品）+ `validatePublicDraft` 校验（与后端 prob.js 同文案）。预演纯本地计算，不发请求、不改源文件；保存仍走既有 `PUT /api/assets/:id` 草稿 → `/system/publish?asset=<组 id>` 确认 diff；DropList 仍走既有 `prob-entries` / `prob-tables/:id/entries` 接口，不直写 `drops.json` |
| Q-4 回归与交接 | **完成** | `tests/drop_impact.test.mjs`、本文件 | 端口 5284；纯函数 + 真实数据对账（407 组/14754 条、11 张公共表 134 条 + 8 卡池 61 条=195）+ mini express 保存链路 + 组件源码接线；脚本已登记并关联 `AB-PLAN-35`，经 dev-board 触发 `test_run passed`；`npm run build` exit 0 |

## 2. 双路径口径与数据事实（给 C 的核对基准）

| 路径 | 源文件 | 口径 | 实测（临时项目导入 / 5280 只读核对） |
|---|---|---|---|
| 逐怪掉落（`original_drop`） | `resources/data/original/monsters.json` | 按 `monster_id#drop_set` 分组；`chance` 是**分母**：`threshold = floor(2147483647 / chance)`，单行命中概率 `= (threshold + 1) / 2147483647 ≈ 1/chance`（倍率 1.0 口径，镜像 `g_monster_rewards.gd::_normal_drop_threshold` 与 `g_drop_rate_stats.gd::expected_probability`）；各行**独立判定**；`enabled` 缺省为 **false**（`row.get("enabled", false)`）；`part_only=true` 只走尸体采集；`drop_set` 是位掩码（组 0 默认，其余为附加组） | 407 组 / 14754 条；启用 14157 / 停用 597；重复道具 233 组；数量 ≤0 共 1334 条；chance ≤0 共 37 条；缺关联 332 条（全部是 `gold`，不在 `item` 台账）；Σp=0 的组 12 个（全停用） |
| 公共表（`drops/drops.json` → `prob_table.kind=drop`） | `resources/data/drops/drops.json` | 只服务**未映射原版 ID 的 Demo kind**（376 个 kind 已映射原版 ID → 走逐怪掉落）；`probability = weight / Σweight`（整池归一，与后端 `routes/prob.js::entryProb` 同口径，6 位小数）；`expected = probability × roll_count` | 11 张 drop 表 / 134 条（+ 8 张卡池 61 条 = 195 条，与归属登记「11 表 / 195 条」一致）；Demo 层怪物只有 1 条（`mob_wolf_01`，`drop_table_id` 为空） |

**重要口径说明**：逐怪掉落的 `chance` 不是百分比。组件原列头「几率%（max=100）」与数据不符（R 层 chance 实测有 500 / 2000 / 900000 / 10000000 等），本次改为「chance（分母）」+「单行概率」两列，输入框去掉 `max=100`（改为 `max=2147483647`）；`amount` 输入下限由 1 改为 0（数据里有 1334 条 `amount=0`，游戏侧按 1 件处理；改下限避免编辑时被静默改写）。**组内 Σp 是「期望命中条数」**（各行独立判定，>1 不代表配置错误）；「至少掉 1 件概率」= 1 − Π(1 − p)。

## 3. `web/src/lib/dropImpact.js` 纯函数清单

- 常量：`RANDOM_MAX`、`DROP_PATHS`（original / demo 的 file / label / group_key / note）、`PATH_WARNING`、`CHANCE_NOTE`、`ISSUE_TEXT`、`ISSUE_SHORT`。
- 概率：`expectedProbability(chance, multiplier=1)`（镜像游戏公式）、`formatPercent(p)`（极小概率显示 `<0.0001%` 不显示成 0.00%）、`formatDelta(n)`。
- 台账关联：`buildItemIndex(originalItems, items)`、`resolveItemLink(row, index)` → `{ exists, category, biz_key, asset_id, name, reason }`；`index=null`（未加载）返回 `unknown:true`，不把全部道具误报成「未找到」。
- 逐怪掉落：`describeOriginalRow`、`analyzeOriginalGroup(rows, index)` → `{ total, enabled_count, disabled_count, enabled_ratio, prob_sum, any_drop_prob, any_drop_text, rows, sorted, duplicates, amount_anomalies, chance_anomalies, missing_items, issue_count, ok }`。
- 影响预演：`rowKey(row, index)`（优先 `drop_index`）、`previewChange(beforeRows, afterRows, index)` → `{ before, after, prob_sum_delta, any_drop_delta, added, removed, changed, affected_items, after_summary, changed_count, dirty }`。
- 公共表：`describePublicRow`、`analyzePublicTable(table, index)` → `{ total, weight_sum, prob_sum, expected_drops, any_drop_prob, rows, sorted, duplicates, qty_anomalies, weight_anomalies, missing_items, issue_count, ok }`；`validatePublicDraft(draft)`（与后端 prob.js 同文案）；`previewPublicChange(table, draft, index)`（整池重新归一后对比）。

## 4. 组件改动与顺带修复的 Bug

- `OriginalDropList.vue`：props/emits 契约不变（`monsterId` / `monsterName` / `changed`），仍按 `category: 'original_drop'` + `original_monster_id` 过滤加载，`columns` 改为 `id,biz_key,drop_set,drops`；保存仍 `PUT /api/assets/:id` 草稿；新增「去发布页确认 diff」跳 `/system/publish?asset=<组 id>`（有未保存改动时禁用，先存草稿再去发布）；删除/新增行、启用开关、部件勾选等既有编辑能力保留。
- `DropList.vue`：props/emits 契约不变（`asset` / `changed`）；保留 `prob-tables/by-key`、`prob-entries` PUT/DELETE、`prob-tables/:id/entries` POST、绑定掉落表 `PUT /assets/:id`；条目缺关联不再用 `target_key` 冒充道具名（改显式「未找到」标签）；弹窗新增只读预演与校验；新增「去发布页确认 diff」跳 `/system/publish`。
- **AB-038（已修复，Bug 台账 `bug_b44dff9a-4700-42d5-8a7b-86076ff6b5dc`）**：`OriginalDropList.save()` 原来写 `if (r.success)`，但 `api()` 返回的是响应信封里的 `data`（资产对象，不含 `success`）→ 保存成功也弹「保存失败」且不 `emit('changed')`。已改为成功即提示并 `emit('changed')`，失败走 `catch` 显示服务端真实错误。
- **AB-039（已修复，Bug 台账 `bug_8ddeef72-7f0e-475f-af17-dc6d66a1fe97`）**：分组下拉 `g.drops.length` / `g.drop_set` 读的是列表行顶层字段，而 `/api/assets` 列表不返回 `drops`（只有显式 `columns` 才回 `cols`）→ 条数取不到/渲染报错；默认组排序 `b.drops - a.drops` 也是 NaN。已改为显式请求 `columns=drops`，条数用 `cols.drops.length`、组号用 `cols.drop_set`（回退 `biz_key` 解析），默认组按 drop_set 升序选。
- **AB-040（已修复，Bug 台账 `bug_3c568ed2-6ff3-4b10-93a9-acf0b1a6f125`）**：`MonsterDetailPanel` 传的 `monsterId` 是 `primary.biz_key`（字符串 `"82"`），OriginalDropList 直接用它做 `filter: {"original_monster_id":"82"}`；后端 `json_extract(data,'$.original_monster_id') = ?` 是数字比数字，字符串恒不命中（实测字符串 total 0 / 数字 total 1）→ 怪物详情弹窗里原版怪掉落组恒为 0 条。组件侧改为 `monsterIdParam`（数值型统一转数字，非数值保留原值）再过滤与新建行（不改父组件）。

## 5. 保存链路（不绕过 diff / 回归钩子）

- 逐怪掉落：`PUT /api/assets/<group id>`（草稿，库内）→ `/system/publish?asset=<group id>`（发布页 `?asset=` 预选，逐文件指纹 + diff 二次确认 + 回归钩子）。测试断言：PUT 200 且响应 `data` 无 `success` 字段、`status='draft'`；源文件 `original/monsters.json` 哈希在「保存草稿」与「diff」后都不变；`POST /api/publish/diff {asset_ids:[id]}` 的 `files[]` 出现 `resources/data/original/monsters.json` 且含该组字段级变更、不在 `blocked`。
- 公共表：DropList 保持既有 `prob-entries` / `prob-tables/:id/entries` 写入（库内草稿），再经 `/system/publish` 发布 `drops.json`；组件不调用 `/api/publish`（源码反向断言）。

## 6. 建议并入 `run_all.mjs` 的断言（仅 C 可写）

- **双路径与数据事实**：
  - `original_drop` 407 组；逐组对账 14754 条 / 启用 14157 / 停用 597；组键 `biz_key` 与 rows 的 `drop_set` 一致；
  - 重复道具 233 组、数量 ≤0 共 1334 条、chance ≤0 共 37 条、缺关联 332 条且全是 `gold`；
  - `GET /api/prob-tables?kind=drop` 11 张、条目 134 条；`kind=card_pool` 8 张 / 61 条；合计 195；
  - `monster` 分类仅 1 条（`mob_wolf_01`）。
- **`lib/dropImpact.js` 纯函数**（可直接 import `tests/drop_impact.test.mjs` 的口径或内联）：
  - `expectedProbability(1)=1`、`(2)≈0.5`、`(100)≈0.01`、`(1000)≈0.001`、`(10000000)≈1e-7`、`(0/-1/'abc')=0`；与 `(floor(2147483647/c)+1)/2147483647` 一致；
  - `resolveItemLink({item_id:'original_990'})` 命中 `original_item` 台账；`original_99999` → `exists:false` + 原因含「未找到原版道具 #99999」且 `name===''`；`gold` → `exists:false`（未找到道具台账条目）；
  - `analyzeOriginalGroup`：`enabled` 缺省 false；`prob_sum` 只算启用且 chance>0 的行；`any_drop_prob = 1-Π(1-p)`；duplicates / amount_anomalies / chance_anomalies / missing_items / issue_count / sorted 降序；
  - `previewChange`：新增/删除/修改（字段级）与 `prob_sum_delta`、`any_drop_delta`、`affected_items`；无改动 `dirty=false`；
  - `analyzePublicTable`：池内概率合计 ≈ 1、`expected_drops = Σp × roll_count`、数量区间异常 `min_qty > max_qty`、缺关联 gold；
  - `previewPublicChange`：修改后整池重新归一（权重合计变化、本行概率变化）、新增 `mode='add'`、非法草稿 `valid=false`；
  - 不混算：逐怪行喂公共表分析 `prob_sum===0`，公共表条目喂逐怪分析 `prob_sum===0`。
- **组件源码**：
  - `OriginalDropList.vue` / `DropList.vue` 均含 `DROP_PATHS.original|demo`、`PATH_WARNING`、`path-warn`、`来源路径`；
  - `OriginalDropList.vue` 含 `<el-tabs`、`name="chain"`、`链路与影响`、`summary.sorted`、`ISSUE_SHORT`、`summary.duplicates|amount_anomalies|chance_anomalies|missing_items`、`保存前 vs 保存后`、`只读预演`、`未保存不改源文件`、`preview.affected_items`、`PUT` 到 `/assets/${g.id}`、`path: '/system/publish'`；**不含** `r.success`、不含 `:max="100"`、不含 `api('/publish`；
  - `DropList.vue` 含 `name="chain"`、`analyzePublicTable`、`previewPublicChange`、`validatePublicDraft`、`dlgPreview.dirty`、`未找到`、`/prob-entries/`、`/prob-tables/by-key/`、`path: '/system/publish'`，不含 `api('/publish`；
  - AB-038/039/040 修复断言：OriginalDropList 不含 `r.success`、含 `columns: 'id,biz_key,drop_set,drops'` / `dropCount(g)` / `g.cols.drops` / `monsterIdParam` / `original_monster_id: monsterIdParam.value`；接口口径：`filter={"original_monster_id":"82"}` 得 0 条、`{"original_monster_id":82}` 得 1 条（`82#0`）；
  - 回归：`run_all.mjs` 既有 S5 断言「原版怪物详情接入 OriginalDropList」「掉落编辑器按 drop_set 分组加载与保存（`category: 'original_drop'` + `drops`）」仍成立。

## 7. 红线自查

- 只改独占写范围 4 个文件（2 个组件 + 1 个 lib + 1 个测试）+ 本交接文件；**未改**父组件 `MonsterDetailPanel.vue`、未改后端、未改 `tests/run_all.mjs`、未改 `router.js`/`navigation.js`/`App.vue`。
- 未重启 5280 活服务；未写真实游戏仓（测试只在 `os.tmpdir()` 临时副本操作，`assets` 目录联接只读）；未装新依赖。
- 未混算两条路径掉率；未伪造缺失道具名/图标；未绕过 diff/发布链路（组件不调用 `/api/publish`）。
- 发现并修复 3 个既有缺陷（AB-038 / AB-039 / AB-040），已先在 dev-board Bug 台账建单（`open`），修复验证后更新 `fixed` 并写 `fix_info`。

## 8. dev-board 登记与测试记录

- 计划：`AB-PLAN-35`（`plan_33587d6a-dd0b-4ee7-ace2-27f40fccdb76`），开工置 `in_progress`，测试通过后置 `done`（checklist 4 项勾选）。
- 测试脚本：`asset-board/tests/drop_impact.test.mjs`（命令 `node "E:/游戏/我的传奇管理台/asset-board/tests/drop_impact.test.mjs"`，端口 5284，临时项目隔离）。
- 脚本登记：`script_7ac730d5-75cf-45c7-8532-c3d62a2516d0`（`type=integration`，`gate=none`，`timeout=600`，`client_request_id=ab-plan-35-script-drop-impact`）。
- 关联计划：`link_e3a8eae0-3b0d-4051-a34d-84017a256108` → `plan_33587d6a-dd0b-4ee7-ace2-27f40fccdb76`（`relation_type=verify`，`client_request_id=ab-plan-35-link-drop-impact`）。
- dev-board 触发测试记录：`run_b359b283-2b87-498d-89fc-9854b44c5e5b` — **status=passed，exit_code=0，123 通过 / 0 失败，耗时 29.4s**（stdout 139 行，日志 `.dev-board/logs/run_b359b283-2b87-498d-89fc-9854b44c5e5b.log`）。
- 本地直接运行 `node asset-board/tests/drop_impact.test.mjs`：123 通过 / 0 失败（exit 0）；`cd asset-board/web && npm run build`：exit 0（vite 6.4.6，1719 modules transformed，built in 11.70s）。
- 页面自测（5280 旧后端进程 + 新构建 dist，只读访问、未重启服务）：`#/monsters?detail=rm:82` → 掉落组页签的 OriginalDropList 已渲染来源路径告警（`original/monsters.json` 逐怪掉落 + 「必须区分两条路径」+ chance 分母口径）、「编辑（草稿）/ 链路与影响」页签、三个操作按钮（+ 添加掉落 / 保存本组（草稿）/ 去发布页确认 diff）；未修复前分组下拉为空（AB-040），接口层已核实字符串 `filter={"original_monster_id":"82"}` → total 0、数字 → total 1（`82#0`），组件已改为 `monsterIdParam` 转数字。**修复后的整页重渲染目视复查因浏览器被用户接管未完成**（可在 5280 重新打开 `#/monsters?detail=rm:82` 确认分组已加载）。
- 未重启 5280 活服务；未写真实游戏仓（测试全部在 `os.tmpdir()` 临时副本）；未改 `tests/run_all.mjs` 与父组件 `MonsterDetailPanel.vue`。
- Bug：`AB-038`（`bug_b44dff9a-4700-42d5-8a7b-86076ff6b5dc`）、`AB-039`（`bug_8ddeef72-7f0e-475f-af17-dc6d66a1fe97`）、`AB-040`（`bug_3c568ed2-6ff3-4b10-93a9-acf0b1a6f125`）已从 `open` 更新为 `fixed` 并写 `fix_info`。
- 提交：`git add` 仅本会话 5 个路径（2 组件 + lib + 测试 + 本文件），commit message 带 `plan-35`（哈希见下一行补记）。

## 9. 遗留 / 说明

- 运行期装备行另有 `balance.drop.original_equipment_chance_multiplier = 5.0`（`part_only=false` 且可装备的行）与体验倍率 `rate_multiplier`；本页「单行概率 / Σp」统一按**倍率 1.0** 的配置口径展示，未叠加运行期倍率（页面 `CHANCE_NOTE` 已写明「倍率 1.0 口径」），避免把未核实的倍率算进合计。
- `drop_set` 是位掩码（组 0 默认 + 其余为附加组），本页按组分别统计，不跨组相加。
- `original_item` 台账索引分页加载（1599 条，4 次 500 上限请求）；索引加载失败时关联状态保持 `unknown`，不会把全部道具误报成「未找到」。
