# 交接 · P2 终局会话 AE → 会话 C（AB-PLAN-49：统一爆率反查面板 · 概率表 ↔ 原版掉落双路径）

> 写入者：会话 AE（只写 `web/src/components/DropReversePanel.vue`（新）、`web/src/views/Prob.vue`、`tests/drop_reverse.test.mjs`（新）、本文件；以及 dev-board 登记 / test_run）
> 契约来源：`docs/并行开发分工-易用性终局四会话-2026-12-30.md` §0/§3/§5/§6、`docs/验收清单.md` A155（需求 `AB-REQ-53` / 计划 `AB-PLAN-49`）
> 依据：`AGENTS.md` 自定义约束三（原版数值层与掉落双路径）、`docs/易用性评审-2026-12-30.md` §5 P1 #2、`docs/交接-P2-Q到C.md`（Q 会话双路径口径）
> 更新时间：2026-12-30
> **未改动**：`web/src/navigation.js` / `router.js` / `App.vue`（C 独占）、`web/src/lib/dropImpact.js`（Q 已定稿，只读引用）、`web/src/components/{OriginalDropList,DropList}.vue`（Q 已定稿）、`server/**`、`tests/run_all.mjs`、`tests/ui_cards.test.mjs`、`tests/ops_pages.test.mjs`、未新增任何依赖、未重启 5280 活服务。

## 1. AE-1～AE-3 交付状态

| 任务 | 状态 | 文件 / 证据 |
|---|---|---|
| AE-1 只读反查面板（双路径） | **完成** | `web/src/components/DropReversePanel.vue`（新） |
| AE-2 Prob.vue 接入反查页签与双向跳转 | **完成**（build exit 0；`ops_pages.test.mjs` 63/0 回归全绿） | `web/src/views/Prob.vue` |
| AE-3 回归与交接 | **完成**（`tests/drop_reverse.test.mjs` 全绿 exit 0；dev-board test_run passed） | `tests/drop_reverse.test.mjs`、本文件 |

### AE-1 覆盖口径（`DropReversePanel.vue`）

- **两条路径显式分组，掉率不混算**：面板分 `data-path="original"` / `data-path="demo"` 两块，各自带来源文件与口径标签；逐怪掉落列用 **chance（分母）+ 单行概率**，公共表列用 **权重 + 整池概率**；路径告警与口径文案直接复用 Q 会话 `lib/dropImpact.js` 的 `DROP_PATHS` / `PATH_WARNING` / `CHANCE_NOTE`（同一份文案，不另造一套）。计数用 `pathTotals()` **按路径分别给出**（`totals.original.*` / `totals.public.*`），**没有跨路径合计字段**。
- **逐怪掉落路径**：`GET /api/assets?category=original_drop&limit=500&columns=id,biz_key,name,original_monster_id,drops,drop_set` → 407 组（`monster_id#drop_set`），在浏览器侧建索引：
  - 按怪物 → `matchMonsterGroups()` 命中该 `original_monster_id` 的全部组（组 0 + 附加 drop_set 分组展示，不跨组合并）；
  - 按物品 → `matchItemHits()` 同时按 `item_id`（`original_<id>` / Demo key）与 `original_item_id` 数值索引命中，返回「哪些怪掉这个物品」；候选 id 由 `itemIdCandidates()` 推导（原版道具 → `original_<id>` + 裸 id；Demo 道具 → 自身 key），去重后同一行只命中一次。
- **公共表路径**：`GET /api/prob-tables/by-target?category=item|card&key=<key>` 命中条目 → 再取 `GET /api/prob-tables/by-key/<table_key>` 的表详情算池内权重合计与整池概率（`buildPublicReverse()`，条目缺 `probability` 时回退 `weight/池内合计`）；**按怪物反查时只认 Demo kind 显式声明的 `drop_table_id` 绑定**（`GET /api/assets?category=monster&columns=drop_table_id`），**不按表名/怪物名猜表**。
- **缺关联不伪造**：道具名走 `dropImpact.resolveItemLink()`（命中给台账真名，未命中显示「未找到」+ 原始 id，不编名字）；怪物名取掉落行自带的 `monster_name`；查不到时目标行显式标「未找到」，并给出原因（如「未找到原版道具 #99999」「未找到怪物「xxx」」）。
- **只读**：面板只发 GET（`/api/assets`、`/api/prob-tables*`、`/api/domain/items|monsters`），**无 PUT/POST/DELETE、无 `/api/publish`、不直写源文件**；数据一次装载后复用（407 组 + 原版道具 1599 + Demo 道具 297 + 概率表清单）。
- **名称 → id 解析**：物品走 `/api/domain/items?q=`（拿 uid / biz_key / source_category）与道具台账精确 key 命中；怪物走 `/api/domain/monsters?q=`；数值 id 直接按 `original_monster_id` 命中（注意与 AB-040 同类的数值 / 字符串口径，索引侧一律数值化）。

### AE-2 覆盖口径（`Prob.vue`）

- **新增「反查」页签**：右列改为 `el-tabs`（`概率表` / `反查`），默认页签仍是 `概率表`，**原有概率表展示与编辑能力全部保留**（表列表、搜索、权重条 / 占比、cond 区间、期望数量、CSV 导出、新增 / 修改 / 删除条目、原有「反查：某个物品 / 卡牌出现在哪些表里」卡片）。`ops_pages.test.mjs` 的 Prob.vue 断言（权重条 / 百分比 / cond / 搜索 / CSV / `pure-helpers` 提取契约）**零回归**（63 通过 / 0 失败）。
- **从概率表行一键跳反查**：条目行「目标」列新增「反查」按钮 → 切到 `反查` 页签并按 `row.target_key` 预填反查（面板暴露 `setQuery(text, mode)`）。
- **从反查结果跳概率表 / 怪物 / 道具详情**：面板 emit `open-table` → 切回 `概率表` 页签并 `pickKey()` 选中该表，同时把表键写进 URL（`?table=<table_key>`，复用 Prob.vue 既有的 `route.query.table` 深链）；emit `open-detail` → 复用既有深链 `/monsters?detail=rm:<id>`、`/items?detail=ri:<biz_key>`（uid 口径与 `ItemList` / `MonsterList` 现有一致）。
- **不倒退**：`pool_boss` 7 条（权重 10/10/15/25/15/15/10 → 整池概率 0.1/0.1/0.15/0.25/0.15/0.15/0.1，AB-027 整池归一）实测未变；概率计算仍用既有 `entryProbRatio()`（优先后端 `probability/prob`，缺失时回退 `weight/total`），未新增后端概率接口。

### AE-3 覆盖口径（`tests/drop_reverse.test.mjs`，分工端口 5269）

- 本脚本为**纯断言脚本，不绑定端口**（分工分配的 5269 未被占用）。
- 用法：`node asset-board/tests/drop_reverse.test.mjs`。
- 5 组共 52 条断言：
  1. **反查纯逻辑**（从组件 SFC 普通 `<script>` 块以 data: URL 直接 import，相对 import 改写为绝对 file URL）：`numericItemId` / `itemIdCandidates` / `monsterIdCandidates` / `buildDropIndex` / `matchItemHits` / `matchMonsterGroups` / `buildPublicReverse` / `pathTotals` / `formatCond`；
  2. **双路径数据事实（只读）**：源文件 `resources/data/original/monsters.json`（14754 行 / 407 组 / 启用 14157 / 停用 597 / 物品 id 以 `original_<id>` 为主）、`resources/data/drops/drops.json`（11 表 / 134 条 / 目标全为 Demo key）；5280 只读（可达时）：`pool_boss` 7 条整池归一不倒退、`/api/prob-tables?kind=drop` 11 表 134 条、`/api/assets?category=original_drop` 407 组；
  3. **组件契约**：两条路径分区、chance 分母 vs 整池权重不混算、缺关联显式「未找到」、数据源限定既有只读接口、无写请求、暴露 `setQuery`、可跳概率表 / 详情、按路径分别计数；
  4. **Prob.vue 接入**：反查页签、一键跳反查、跳概率表 / 详情、既有展示与编辑能力不倒退、`pure-helpers` 块保留、未新增后端接口；
  5. **交接文件自检**。
- 回归：`node asset-board/tests/ops_pages.test.mjs` → **63 通过 / 0 失败**（exit 0，Prob.vue 断言零回归）。
- `npm run build`（`asset-board/web`）→ **exit 0**（vite 6.4.6，1724 modules transformed）。

## 2. dev-board 登记与测试记录

### 脚本登记（`POST /api/scripts`）与计划关联（`POST /api/links`，source_type=plan）

| 脚本 | script_id | link_id | 命令 |
|---|---|---|---|
| 统一爆率反查回归 | `script_c31ea010-1bd3-41ef-a522-268f49aebbd8` | `link_134c1373-87ae-47df-af32-7563a9f9cb39` | `node "E:/游戏/我的传奇管理台/asset-board/tests/drop_reverse.test.mjs"` |

### 经 dev-board 触发落地的 test_run

| 脚本 | test_run_id | status | exit_code | 结果 |
|---|---|---|---|---|
| `drop_reverse.test.mjs` | `run_dae9b714-3d46-4a00-980d-749b14439743` | **passed** | 0 | 本地 52 通过 / 0 失败 |

> 本次触发前已查 dev-board `GET /api/test-runs?status=running` → 无在跑脚本，无排队 / 跳过。
> 另有一条**重复触发**的 run `run_7880b748-7214-45a5-af2b-87825b1d13f4`（passed / exit 0 / 337ms）：AE 在收集结果时误多触发了一次同一脚本，非排队 / 跳过，如实记录在此。

## 3. 建议并入 `tests/run_all.mjs` 的断言清单（仅 C 可写，AE 未改）

1. **双路径不混算**：`DropReversePanel.vue` 同时含 `data-path="original"` 与 `data-path="demo"`；逐怪列用 `chance（分母）` + `单行概率`，公共表列用 `整池概率`；两处都含「不得混算」标签；**不含跨路径合计**（只有 `totals.original.*` / `totals.public.*`）。
2. **缺关联不伪造**：组件含「未找到」分支且渲染 `row.link.exists`；无命中时给原始 id 而非名字；`resolveItemLink` 命中才显示台账真名。
3. **只读**：组件源码**不含** `method: 'PUT'` / `method: 'POST'` / `method: 'DELETE'` / `/api/publish`；数据源只有 `/api/assets`、`/api/prob-tables*`、`/api/domain/items|monsters`。
4. **纯逻辑可 import**：组件普通 `<script>` 块导出 9 个纯函数（见 §1），C 可像 `ui_cards.test.mjs` 那样直接断言（导入需把相对 `../lib/dropImpact.js` 改写为绝对 file URL，或直接复用 `tests/drop_reverse.test.mjs` 的断言）。
5. **Prob.vue 接入**：含 `DropReversePanel` + `<el-tab-pane label="反查" name="reverse">` + `jumpReverse(row)` + `setQuery` + `onOpenTable`（`/system/prob?table=`）+ `onOpenDetail`（`/monsters?detail=` / `/items?detail=`）；既有 `weight-bar` / `entryPercent` / `formatCond` / `entriesToCsv` / `new Blob(` / `/prob-tables/` / `/prob-entries/` / `/prob-tables/by-target` 与 `pure-helpers` 块全部保留。
6. **数据事实（只读核对）**：`original_drop` 407 组 / 14754 行 / 启用 14157 / 停用 597；`/api/prob-tables?kind=drop` 11 表 134 条；`pool_boss` 7 条且整池归一 10/10/15/25/15/15/10 → 0.1/0.1/0.15/0.25/0.15/0.15/0.1（AB-027 不倒退）。

## 4. 给 C 的集成提示（未来合并菜单建议）

1. **易用性评审 §5 P1 #2 的落地形态**：本次受导航所有权限制，只在 `/system/prob` 页面内加了「反查」页签，**未改 `navigation.js`**。C 集成时建议把「概率表」与「原版掉落」合并成一个一级入口「**掉落与爆率**」：
   - 建议结构：`/system/prob` 升级为 `/system/drops`（或保留旧路径 + redirect），页内保留「概率表」「反查」两个页签，并补一个「原版掉落组」页签（逐怪 407 组，可复用 `OriginalDropList` 的分组口径）；
   - 建议菜单归属：固定一级「掉落与爆率」，替代当前分散的「概率表」入口；旧地址 `/system/prob` 做 redirect 保持书签可用（与 `routeMap.js` 的既有 redirect 口径一致）；
   - 反查面板本身与入口无关，**可直接复用**（`DropReversePanel.vue` 无路由依赖，跨页面挂载即可）。
2. **两条路径不要合并成一张表**：逐怪掉落（chance 分母）与公共表（整池权重）是两套口径，合并入口只应做「并列入口 + 交叉跳转」，不做「同表混算」（AGENTS.md 自定义约束三）。
3. **反查结果的深链口径**：怪物走 `/monsters?detail=rm:<original_monster_id>`，原版道具走 `/items?detail=ri:<biz_key>`，Demo 道具走 `/items?detail=di:<biz_key>`；C 若统一 uid 口径请同步核对这三个前缀。
4. **性能**：反查首次点击会装载 407 组 + 1896 条道具台账（约 3–5 MB JSON），建议 C 集成时保留组件内的「一次装载后复用」策略，不要在页面挂载时就预取。
5. **只读边界**：面板不发写请求；若未来要在反查结果上直接编辑，仍须走既有「草稿 → 发布 diff」链路（不得绕过 `/api/publish` 的 diff / 事务 / 回归钩子）。

## 5. 本地与台账核验记录

- 本地直接运行：`node asset-board/tests/drop_reverse.test.mjs` → 全部通过，exit 0。
- 回归：`node asset-board/tests/ops_pages.test.mjs` → 63 通过 / 0 失败，exit 0。
- `npm run build`（asset-board/web）→ exit 0。
- dev-board：计划 `AB-PLAN-49` 开工置 `in_progress`，交付完成后置 `done`；脚本登记 + 关联 + test_run passed（见 §2）。
- 关联 Bug：`bug_f7b24f39-f310-476e-88be-03ac6237aab5`（[AB-042] 提交 message 误用并行会话遗留的 `temp/commit_msg.txt`；流程缺陷，severity low，**open**——历史 message 未 rebase 修正，原因见本节上方说明）。
- 提交：`git add asset-board/web/src/components/DropReversePanel.vue asset-board/web/src/views/Prob.vue asset-board/tests/drop_reverse.test.mjs docs/交接-P2-AE到C.md`，commit message 带 `plan-49`。
- 主实现提交哈希：`a4ac57b`（4 文件：DropReversePanel.vue 新增 / Prob.vue 改造 / drop_reverse.test.mjs 新增 / 本交接文档；1214 增 / 82 删）。
- **message 更正说明（如实记录）**：首次提交时 `temp/commit_msg.txt` 里残留着并行会话的旧 message（AB-PLAN-04「数据覆盖补齐」），AE 未先读取该文件即用于 `git commit -F`，导致 `a4ac57b` 的 message 与本次改动不符。该提交之上已有并行会话的 `b032c24f`（docs 登记药品视图/快捷键两会话），为**避免改写他人提交历史**，AE 不做 rebase，改以本次更正提交纠正（message 正确带 `plan-49`），并在此留痕。
- 更正提交哈希：`27af1ba`（补记本行与上述说明，仅交接文档变更）。
