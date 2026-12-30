# 交接 · P2 大工作量会话 AY → 会话 C（AB-PLAN-67：数据质量治理）

> 写入者：会话 AY（独占写 `asset-board/web/src/lib/dataQuality.js`、`asset-board/tests/data_quality.test.mjs`、`reports/数据质量治理-2026-12-30.md`、本文件；dev-board 登记 AB-046～AB-054 为 `open`）。
> 契约来源：`docs/并行开发分工-大工作量递增四会话-2026-12-30.md` §3；计划：`AB-PLAN-67`（`plan_c4bd2c05-c2ff-43f7-84b4-4c710b1614d0`）。
> 更新时间：2026-12-30。

## AY-1～AY-5 状态

| 编号 | 任务 | 状态 | 文件 / 证据 |
|---|---|---|---|
| AY-1 | 只读纯函数 `web/src/lib/dataQuality.js`，全量核对任务/逐怪掉落/套装/items/monsters/NPC 链/公共表，严格分类真实缺陷 vs 口径误报，逐怪掉落与公共表不混算 | ✅ 完成 | `reports/数据质量治理-2026-12-30.md` §1～§8 |
| AY-2 | `tests/data_quality.test.mjs`（5252，临时项目真实源副本复算 + 校验/两步发布 diff 验证 + 真实源只读哈希复核） | ✅ 完成 | 见 §验证与登记 |
| AY-3 | 超范围问题建 Bug（open）并关联 AB-PLAN-67 | ✅ 完成 | Bug AB-046～AB-054（9 条，均 `open`） |
| AY-4 | 本交接 + 登记脚本 / 关联计划 / 触发 `test_run`（passed）/ 计划置 `done` | ✅ 完成 | 见 §验证与登记 |
| AY-5 | 提交带 `plan-67`（仅 `git add` 本次独占路径，不写真实库/游戏仓源、不点最终发布） | ✅ 完成 | 本次 commit message 含 `plan-67 / AB-PLAN-67` |

## 关键结论（给 C）

1. **真缺失仅 4 处（error）**：`quests/quests.json:2533-2534`（`q_bounty_wolf_fang` → `npc_board` ×2）、`:2558-2559`（`q_main_01_01` → `npc_guard` ×2）。建议修 `npc_town_notice_board` / `npc_town_guard_01`（或新增 NPC）；`quest` 可写，临时项目已实测草稿→`/api/publish/diff` 命中 `quests.json`（2sp/LF/尾换行/无 BOM），校验 error 4→2，**真实库未改未发布**，待确认后按两步发布。
2. **逐怪掉落 14754 行**：缺 item/monster 关联 **0**；真实缺陷为**完全同参重复 252 组 / 多余 648 行（启用中 246 组 / 642 行）**，独立掷骰导致概率叠加（例 `349#0#1088` ×47、`30#0#153` ×10 等）；`chance>100`（10483 行）、`amount<=0`（1334 行全启用）、`chance<=0`（37 行全禁用）、禁用 597 行（含 part_only 快照禁用 302）均为**口径误报**（游戏 `g_monster_rewards.gd:283,296,305,343,392`）。
3. **套装 144 套 / 306 成员 / 1632 bonus 完整**（缺 0/重 0/错配 0）；`Necklace→amulet` 等 83 处枚举命名差异与键 0 基/set_id 1 基 144 处均为口径误报，`complete=true`。
4. **items 1599 / monsters 410 关键字段缺失 0**：真实缺口为 items `image=0` 7 条（金币 + 6 条待补图标，AB-053）；monsters `max_health<=0` 16 / 全零属性 14 / `level=0` 10（189-198）/ 无掉落 30 / 无图 272（AB-048）；另 `monsters.json` meta 漂移（part_only 1049 vs 1040、missing_drop_item_refs 含 49 个非法编号、without_stats/missing_health 名单各偏 5/10 项，AB-049）。
5. **NPC/对话页/商店链**：R 层 170 NPC / 1006 页 / 96 商店，按钮 1373、success 108、商店商品 3132 行全部可解析（dangling 0）；真实缺口为 3 个 NPC 无 `entry_page`（177/179/180，`original/npcs.json:77807/77904/77945`）+ 159 页入口 BFS 不可达（前 5 个 30/38/50/84/104），R 层只读不可两步发布（AB-050）。Demo 层 47/8/251 仅 `shop_town_blacksmith` 孤链（`npcs/npcs.json:332-339` 只有 repair/enhance），可写待策划确认（AB-051）；33 个 `original_<N>` 引用 33/33 解析成功属口径误报。
6. **公共掉落表独立**：`drops/drops.json` 11 表 134 条（不与 14754 混算）；仅 `boss_dragon_guard:crystal_sword` ×2（权重 15+10，`:116/:134`）重复（AB-052），文档/注释写 195 条与实际 134 条不一致（AB-054）。

## 验证与登记

- 测试脚本：`asset-board/tests/data_quality.test.mjs`（标签 5252，不写真实库、不改游戏仓；临时目录用真实 `resources/data` 手写递归复制副本 + `g_original_monster_table.gd` 夹具）。
- 命令：`node "E:/游戏/我的传奇管理台/asset-board/tests/data_quality.test.mjs"`。
- 本地直跑结果：**`pass=60 / fail=0`，exit 0**（dev-board test_run 复跑同结果，耗时 31297ms；详细输出见 `run_cc3047a7-2fc3-4238-af39-6e7aedac884a`）。
- 断言清单（脚本内通过 `ok(...)` 分 4 段）：
  - **[A] 交付物与静态约束（4）**：dataQuality.js / 报告 / 交接存在；纯函数库无 `node:*`/`require`/`fetch` 且导出 `summarizeDataQuality`。
  - **[B] 真实源数据全量复算（39）**：任务 78 + 4 处缺失 + 建议值；逐怪掉落 14754/启用 14157/禁用 597/原因桶 293·268·36/缺关联 0/chance<=0 37 全禁用/chance>100 10483/amount<=0 1334 全启用/part_only 1040(302/738)/多档 656·1782/直接相加>100 10327/Σ1/chance>1 168/完全同参重复 252·648·246·642/最大组 `349#0#1088`×47；meta 漂移 1049 vs 1040、-9、49 非法、408 从未掉落、名单 5/10/5；套装 144/306/306/1632、缺 0/重 0/错配 0/非法 0、反向 306 全一致、枚举差异 83、键偏移 144、complete；items 1599、唯一 1599、缺 0、image=0 7 条、重名 31；monsters 410、唯一 410、缺 0、16/14/10/30/272/7、level0=189-198、无掉落含 378/452；R 层 NPC 170/1006/96、dangling 0、按钮 1373、success 108、商品 3132、无入口 3（177/179/180）、可达 847/不可达 159/共享 418、chainOk=false；Demo 47/8/251、双向缺 0、库存缺 0、original_ 33 全解析、孤链 1（shop_town_blacksmith, stock 2）；公共表 11/134 独立不混算、异常 0、重复 1（crystal_sword 15+10=25）；findings 7 真缺陷 + 7 误报 id 精确匹配、输入不被改写。
  - **[C] 5252 临时项目真实源副本（15）**：health 启动；项目登记；全分类导入无错误；计数复算 78/47/8/297 与 1599/410/407（`original_drop` 按怪物×drop_set 聚合资产=407，行级仍 14754）/144 与 170/1006；`/api/validate?severity=error`=4 且 4 条均 quest dangling_ref（2 quest × giver/turn_in）；全量校验 shop dangling=0；定位 `q_bounty_wolf_fang`；保存草稿成功；`POST /api/publish/diff` 命中 `resources/data/quests/quests.json`；指纹 `{2sp, LF, trailingNewline:true, bom:false}`；diff 含 `giver_npc` 与 `turn_in_npc`；草稿后临时项目 error 4→2（不点最终发布）。
  - **[D] 只读保护复核（2）**：游戏仓 9 个关键源文件 sha256 前后一致；5280 真实库校验仍 `summary.error=4`。
- dev-board 登记：
  - 脚本 `script_842c3064-e2dc-4fd2-a955-2c61a1f99307`（type=integration，command 指向本测试）；link `link_93d8a445-ea2d-43e2-9eed-f557c52ecf48`（`verify` → `AB-PLAN-67`）；`test_run` `run_cc3047a7-2fc3-4238-af39-6e7aedac884a` **passed**（exit 0，31297ms，60 通过 / 0 失败）。
  - Bug（均 open，plan_id=AB-PLAN-67）：AB-046 `bug_18cb7bee-4598-4783-8e3d-7abfbb202351`、AB-047 `bug_9d34e36c-fe3c-42d6-825b-7b3c8c8d4859`、AB-048 `bug_ccb9ad4e-57a9-4952-8d4e-fe5072d26376`、AB-049 `bug_0c5e38d0-3b5a-44f7-ab1e-019c426de164`、AB-050 `bug_69028731-b4cd-4764-801a-79b7db055275`、AB-051 `bug_692927f6-f8e8-41c1-8496-613addbc0d53`、AB-052 `bug_ba4efada-b188-48ee-aaae-8faf927fdde1`、AB-053 `bug_898202db-2666-439a-a5c5-3ac0995ff99d`、AB-054 `bug_dd79172f-0e7b-44ca-bfa9-4edd81b355e3`。
  - 计划 `AB-PLAN-67` 状态：`in_progress` → **`done`**（已回读确认）。

## 给 C 的集成提示

- 本会话未改任何后端路由 / 前端页面 / 真实项目库 / 游戏仓源文件，无需重启 5280 或重新构建前端（`dataQuality.js` 目前仅由测试引用，不挂路由/页面；若后续要在页面展示，可沿用同一纯函数，避免另写一套口径）。
- 若后续要执行修复：优先 AB-046（quest 草稿两步发布，临时项目已验证可行）；AB-051/AB-052 需策划/负责人确认后再走两步发布；AB-047/AB-048/AB-049/AB-050 属游戏仓源数据范围，管理台只读或缺少可信修复值，勿在管理台手改/批量删行。
- **零越权**：未改 C/D/E/S/AO/AP/AQ/AR/AS/AT/AU/AX 等他人独占文件；未 `git add -A`；仅 `git add` 本次 4 个交付路径。
