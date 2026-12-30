# 交接 · 会话 BL → 会话 C（AB-PLAN-80：遗留数据缺陷决策清单与临时项目预演 AB-047/048/049/050/051/053）

> 写入者：会话 BL（独占写 `reports/数据缺陷决策清单-2026-12-30.md`、`asset-board/tests/data_decision_drill.test.mjs`、本文件；其余文件未改）。  
> 计划：**AB-PLAN-80**（`plan_a2208bff-8a4f-42bc-bbe1-b5b3ff5ec0f4`）｜需求：**AB-REQ-84**｜验收：**A186**。  
> 契约：`docs/并行开发分工-依赖锁与遗留缺陷四会话-2026-12-30.md` §4/§5/§6、`docs/文件权威源归属.md`、`AGENTS.md` 第二/三/六/七/八节。  
> 更新时间：2026-12-30。  
> 红线自查：**未改真实库与游戏仓源文件、未调用 `/api/publish`、未点最终发布、未臆造任何权威值、未修改 6 个 Bug 的状态/fix_info**；预演仅在 5236 临时项目副本；`original/monsters.json` 与 `original/npcs.json` 现状分别由并发 BO（AB-PLAN-83）与外部 BN（AB-PLAN-82）改动/处置，本会话只读并如实记录。

## 1. 交付与结果

| 编号 | 任务 | 结果 / 证据 |
|---|---|---|
| BL-1 | 6 项缺陷逐条决策清单 | **完成**：`reports/数据缺陷决策清单-2026-12-30.md`。逐项含精确 `file/line/biz_key/数量`、运行期影响（游戏仓 `g_monster_rewards.gd` / `g_original_monster_table.gd` / `ls_npc_base.gd` / `ls_shop_npc.gd` / `g_auto_player.gd` / `g_loot_service.gd` 证据行号）、2–3 个选项（含「保留并标注为设计意图」）与推荐、决策归属、格式指纹与回滚方式。 |
| BL-2 | 5236 临时副本预演 | **完成**：`asset-board/tests/data_decision_drill.test.mjs`。临时项目副本预演 AB-047 完全同参重复签名去重（保留每组最小 `drop_index` 1 行、14,754→14,106 行、删 648 块/9,072 行、字节 5,641,444→5,445,157、概率 167.39698→37.49750 / 172.39698→39.99750、指纹 TAB/LF/无尾换行/无 BOM 保持、97 个 `original_drop` 资产草稿→diff 命中 `resources/data/original/monsters.json`、`removed_in_source=0`/`blocked=0`）；AB-051 追加 `{"type":"shop","shop_id":"shop_town_blacksmith"}` 草稿→diff 命中 `resources/data/npcs/npcs.json`、旧 2 项→新 3 项、指纹 2sp/LF/尾换行/无 BOM；**全程未调用 `/api/publish`**，临时项目 `type=publish` 作业为空（仅导入作业），临时源文件字节不变；本地直跑 67 通过 / 0 失败（5280 离线跳过项已如实记录）。 |
| BL-3 | 交接 + 登记 + test_run + 提交 | **完成（回填见 §5）**：本交接；dev-board `POST /api/scripts`、`POST /api/links` 关联 AB-PLAN-80、经服务端 `POST /api/test-runs/run/:scriptId` 触发至 `passed`；只 `git add` 本会话 3 个独占路径提交（message 带 `plan-80`）。 |

**固定基线（2026-12-30 18:40；报告 §0.1 有完整 7 文件 sha256 表）**

- `original/monsters.json`：`fb3f4d2b…`，5,641,444 B / 268,331 行，TAB/LF/无尾换行/无 BOM（含 BO 18:34 重算后的 meta）。
- `original/items.json`：`a6167915…`，4,970,547 B / 196,792 行，2sp/LF/无尾换行/无 BOM。
- `original/npcs.json`：`6749ef5c…`，3,524,830 B / 115,417 行，2sp/LF/无尾换行/无 BOM（截至复核未变）。
- `npcs/npcs.json`：`cbc295e9…`，43,100 B / 1,443 行，2sp/LF/尾换行/无 BOM。
- `shops/shops.json`：`6005f2f2…`，8,561 B / 365 行，2sp/CRLF/尾换行/无 BOM。
- `drops/drops.json`：`ae8f9428…`，18,469 B / 868 行，2sp/LF/尾换行/无 BOM（BG 已修 AB-052：11 表 / 133 条）。
- `quests/quests.json`：`622ef548…`，73,545 B / 2,614 行，2sp/LF/尾换行/无 BOM。

**拍板结论速览（详见报告 §0.2 与各节）**

- **AB-047**（252 组/多余 648 行）：**推荐 A** 去重 + 生成器校验（游戏仓改源重导入，或管理台 97 个 `original_drop` 两步发布；演练已证可行）。当前生效 216 组/567 行（普通击杀 213/564 + `roll_part_only` 296 尸采 3/3），未来 part 33/78，禁用其他 3/3。**订正 AY**：`349#0#1088`（n=47）当前运行期 **0 影响**；未来接 part 才 1128→24。**不混算**公共 `drops/drops.json`（11 表/133 条）。
- **AB-048**（16 零血量 / 14 全零属性 / 10 `level=0` / 30 无逐怪掉落 / 272 `image=0`）：**推荐 A** 策划/游戏仓逐类确认占位/召唤/活动/废弃并给权威值；无值不发布、不臆造；12 个已映射 kind 无掉落需单独确认。
- **AB-049**（meta 漂移）：外部并发 **BO（AB-PLAN-83）已重算并置 `fixed`**（`part_only=1040`、`missing_health=16`、`missing_drop_item_refs=1191`、`without_stats=9`），**BL 未改其状态/fix_info**。口径提示：`missing_drop_item_refs` 有效语义是 drops 引用的 1,191 项 distinct 道具（其补集 408 为从未掉落）；`without_stats` 9 是 `stats_raw=[]` 口径，与 AB-048 全零 14 是两口径。meta 运行期不读取、管理台不可两步发布（非资产字段）。
- **AB-050**（3 NPC 无 entry_page + 159 不可达页）：**R 层只读锁定，不可经管理台两步发布修**（`publisher.js:19/24-33/421`、`docs/文件权威源归属.md` §2.7）；**推荐 A** 游戏仓/策划按权威补入口并逐页分类，或 B 标注占位设计意图。外部 BN（AB-PLAN-82）已接管；当前台账 `status=open`、`fix_info` 空（BL 未改）；截至复核 `original/npcs.json` sha256 未变。
- **AB-051**（孤链商店 `shop_town_blacksmith`）：**推荐 A（若策划确认铁匠应售货）** 管理台 `npc_town_blacksmith.services` 追加 `{"type":"shop","shop_id":"shop_town_blacksmith"}` → diff → 两步发布；否则 B 标注暂不开放 / C 确认后删除。演练 diff 指纹 2sp/LF/尾换行/无 BOM；发布后需游戏内回归铁匠服务菜单 2→3 项/进入 `shop_npc` 组。格式风险：`npcs.json` 内联短数组会被 `serializeWithFingerprint` 展开为多行（指纹保持、格式归一化 diff 需知悉）。
- **AB-053**（7 条 `image=0`）：**推荐 A** `1` 金币保留 `image=0` 并标注设计意图；其余 6 条待游戏仓给权威图标编号/策划确认存废后管理台 `original_item` 两步发布；**不臆造编号**。注意 `items.json` 序列化格式归一化风险（指纹保持）。

## 2. 关键决定与给 C / 归属方的提示

1. **需拍板（BL 不代拍、不臆造）**：6 项均待负责人确认选项；AB-047 的 `roll_part_only` 忽略 `enabled` 且只收 item 296（`g_monster_rewards.gd:366-395`）与 3 组 `disabled_reason="PRD 禁止祝福油"` 存在语义冲突，**建议游戏仓确认是否属代码/配置缺陷**（BL 未开第七个 Bug、未改游戏仓代码）；若游戏仓确认 `enabled=false` 应阻止 296 尸采并修代码，则 AB-047 当前生效范围收敛为普通击杀 213/564（概率 167.33698→37.46750 / 172.33698→39.96750）。
2. **并发会话状态（勿误读为 BL 修复）**：dev-board 实测 AB-049 已由 BO 置 `fixed`（`plan_f0ba30e1-20a9-43c6-9cf5-ebf453ad949c`，`fix_info` 含 BO/AB-PLAN-83/test_run）；AB-050 已转外部 BN 的 `plan_0d93f3d2-c8c0-4ebe-b78e-72c900158357`（当前 `status=open`、`fix_info` 空）；AB-047/048/051/053 仍 `open` 且挂 `AB-PLAN-80`。BL 未写入任何 Bug 状态。
3. **行号基线**：报告所有 `original/monsters.json` 行号以 BO 18:34 写回后的快照为准（较 AY 报告旧行号整体 −54）；`temp/bl_final_data*.out.txt` 为只读分析输出（temp 不入库）。若后续游戏仓数据变更导致行号漂移，以报告 §0.1 sha256 定位基线并重算。
4. **AB-047 预演口径**：签名 = `original_monster_id#drop_set#original_item_id#chance#amount#enabled#part_only#easter_event`；保留每组 `drop_index` 最小行；概率按现行游戏整数阈值公式（`_normal_drop_threshold` 与装备 5×），多行独立判定叠加；文本模拟删整块 14 行（`\t\t{…\t\t},`），去重后 `drops[]` 14,106 行且 `JSON.parse→JSON.stringify(...,'\t')` 与删后文本逐字节一致。
5. **AB-051 发布注意**：`npcs/npcs.json` 指纹虽保持 2sp/LF/尾换行/无 BOM，但 publisher 重写会展开 `grid`/`fallback_grid` 等内联短数组产生格式归一化 diff；发布前须 `POST /api/publish/diff` 二次确认目标路径/指纹/changes/`removed_in_source=0`/`blocked` 空；执行前锁 `.dev-board/locks/asset-board-live.lock` + DB 备份 `backup/asset-board-pre-BL-<ts>.db`，发布后游戏内回归铁匠菜单/购买。
6. **回滚**：管理台两步发布由 publisher 自动备份 `E:/游戏/我的传奇/.asset-board/file_backups/<ts>_<job>/manifest.json`，可 `POST /api/publish/rollback` 或按备份还原；执行前 DB 备份还原；游戏仓改源用 git revert/BO 备份；AB-050/AB-049 无管理台发布路径，回滚分别由游戏仓 git/BO 负责。
7. **给 C 的后续顺序建议**：先拍板/收集权威值（AB-053 图标号 → AB-051 是否售货 → AB-047 概率意图/生成器 → AB-048 怪物性质/权威数值 → AB-050 入口/页分类）；每项修复须更新对应 Bug `fix_info`、登记需求/计划/测试用例并重跑证据；AB-049 由 BO 后续小计划收尾（字段命名/408 口径），不阻塞。

## 3. 测试与证据（5236 临时项目）

- 命令：`node "E:/游戏/我的传奇管理台/asset-board/tests/data_decision_drill.test.mjs"`（端口 5236，临时目录 `os.tmpdir()/assetboard-bl-*`，执行后清理）。
- 只读与安全：真实游戏仓 7 个关键源文件运行前后 sha256+mtime+size 一致；临时项目源文件字节前后一致；未调用 `/api/publish`，临时项目 `type=publish` 作业列表为空（导入作业 `type=import` 不计）；真实 5280 活服务本会话期间未启动（health 不可达）→ 脚本**如实跳过**真实服务发布作业前后核对（未写成通过），只读保护以 7 源文件 hash+mtime+size 与临时项目无 publish 作业为证；dev-board 6 Bug 状态经 REST 只读核对（047/048/051/053 `open`+plan-80，049 `fixed`+plan-83，050 `open`+plan-82 且 `fix_info` 空，均无 AB-PLAN-80 修复记录）。本地直跑通过 67 / 失败 0。
- 覆盖断言（对应 TC-80-01/02/03）：报告/交接/R 层只读静态口径；AB-047 重复度/四分类/97-95-96 资产/概率差/代表组/装备 8 组/349#1088/全量去重文本与指纹/临时项目 97 资产草稿→diff（97 变更、共删 648 行、指纹保持、`removed_in_source=0`/`blocked=0`）；AB-051 静态定位（`shops.json:131`、`npcs.json:310`、2 库存、services 仅 repair/enhance）与临时项目草稿→diff（过 `npcs/npcs.json`、services 2→3、指纹保持）；AB-048/049/050/053 静态复核基线；导入计数（quest 78 / npc 47 / shop 8 / item 297 / original_item 1599 / original_monster 410 / original_drop 407 / equip_set 144 / original_npc 170 / original_dialog_page 1006）。

## 4. dev-board 登记与 test_run（已登记，回填记录见 §5）

- 脚本：`script_332bee89-454e-4637-836d-1777f6e0a4f1` — `node "E:/游戏/我的传奇管理台/asset-board/tests/data_decision_drill.test.mjs"`（type=integration，timeout=300，tags=[integration,audit]，gate=none）。
- 关联：`link_36999b2e-aa31-42fd-9776-70f5035ed071`（verify → `AB-PLAN-80` / `plan_a2208bff-8a4f-42bc-bbe1-b5b3ff5ec0f4`）。
- `test_run`：最终 `run_d48e59fd-e89a-4f1f-add0-52ebbfe615ee` — **passed**（exit 0，duration 84,701 ms，67 通过 / 0 失败；经服务端 `POST /api/test-runs/run/:scriptId` 触发，未手工改 status）。
- 历史失败记录（如实保留，均未改成通过）：`run_67aab827` / `run_9078bac0` / `run_8ff67481` / `run_51ff85ee` / `run_96ed362a` failed（dev-board 旧进程精简环境下子进程 Node 启动 CSPRNG 断言；非最终脚本断言失败）；`run_7862ca3f` 为清理诊断前 passed；最终以清理后 `run_d48e59fd` 为准。
- 计划：`AB-PLAN-80` 回填 checklist 三项 ☑ 并置 `done`（详情见 §5）。
- 提交：主提交 `74fea12`（`74fea12709562b06efc701017f4025e49f7c3155`，只 `git add` 本会话 3 个独占路径：`reports/数据缺陷决策清单-2026-12-30.md`、`asset-board/tests/data_decision_drill.test.mjs`、`docs/交接-P2-BL到C.md`；message 内联 `plan-80` / `AB-PLAN-80` / `AB-REQ-84` / `A186`）；本文件随后补记哈希并二次提交；未 push 远端。

## 5. 回填记录

- 计划闭环：`AB-PLAN-80` checklist 三项已勾选并置 `done`（经 `PUT /api/plans/plan_a2208bff-8a4f-42bc-bbe1-b5b3ff5ec0f4`，未手改库）。
- 脚本/关联/test_run：`script_332bee89-454e-4637-836d-1777f6e0a4f1` / `link_36999b2e-aa31-42fd-9776-70f5035ed071` / 最终 `run_d48e59fd-e89a-4f1f-add0-52ebbfe615ee`（passed，exit 0，67/0）。
- 环境备注：测试期间 5180 后端曾离线（无监听），已在确认无监听后恢复（`node src/index.js`，`/api/health` ok）再继续；5280 仍未启动，脚本如实跳过真实服务发布作业核对。未改真实库/游戏仓、未调用 `/api/publish`。
- 并发状态复核：AB-049 `fixed` + `AB-PLAN-83`（BO）；AB-050 当前 `open` + `AB-PLAN-82`（BN，`fix_info` 空）；AB-047/048/051/053 `open` + `AB-PLAN-80`；6 项均无 AB-PLAN-80 修复痕迹。
- 提交哈希：主提交 `74fea12709562b06efc701017f4025e49f7c3155`（短 `74fea12`，提交 message 带 `plan-80` / `AB-PLAN-80` / `AB-REQ-84` / `A186`）；本提交仅回填交接/报告证据，未 push 远端。
