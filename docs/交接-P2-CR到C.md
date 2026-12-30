# 交接 · 会话 CR → 会话 C（AB-PLAN-112：数据缺陷权威修复预演与游戏侧回归包）

> 写入者：会话 CR（独占写 `reports/数据缺陷权威修复预演-2026-12-30.md`、`asset-board/tests/data_authoritative_drill.test.mjs`、本文件；其余文件未改）。  
> 计划：**AB-PLAN-112**（`plan_41166926-6545-4e97-8fdc-1a3c858195d1`）｜需求：**AB-REQ-116**｜验收：**A218**。  
> 契约：`docs/并行开发分工-字面量保真与环境稳定四会话-2026-12-30.md` §4、`reports/数据缺陷决策清单-2026-12-30.md`、`docs/文件权威源归属.md`、`AGENTS.md` 自定义约束三。  
> 红线自查：**未改真实游戏仓任何源文件、未擅自落地未确认权威值、未调用 `/api/publish`、未重启/未写入 5280、未修改 AB-047/048/051/053 的 Bug 状态（均 `open`）**；仅 `os.tmpdir()` 隔离副本生成候选补丁与 diff。

## 1. 交付与结果

| 编号 | 任务 | 结果 / 证据 |
|---|---|---|
| CR-1 | 权威口径核对 | **完成**：四类缺陷逐条核对 BL 决策清单、`docs/文件权威源归属.md`、`AGENTS.md` 自定义约束三与游戏侧读取点：AB-047 `original/monsters.json` `drops[]`（TAB/LF/无尾换行/无BOM，asset-board 独占可写）vs 公共 `drops/drops.json`（11 表 / 133 条，不混算）；AB-048 `monsters{}`（16 零血/14 全零属性/10 级零/30 无掉落/272 image=0，16/14/10 均未映射，30 中 12 已映射无掉落）；AB-051 `npcs/npcs.json:310` 铁匠缺 shop 服务 + `shops/shops.json:131` 孤链商店（2 库存/限购 3）；AB-053 `original/items.json` 7 条 image=0。区分可确定性生成补丁（047/051）与仅候选项待权威值（048/053）。 |
| CR-2 | 隔离副本补丁预演 | **完成**：`asset-board/tests/data_authoritative_drill.test.mjs`（5204）。在 `os.tmpdir()/assetboard-cr-*` 生成四类候选补丁与字节级 diff：AB-047 去重（14,754→14,106，删 648 行/9,072 行文本；5,641,443→5,445,151 B；268,331→259,259 行；diff +103/−9,175、317 hunks，净删 9,072 行；指纹保持 TAB/LF/无尾换行/无BOM；同步 meta live 与 97 怪 `drop_row_count`，Σ=14,106、meta.drop=14,107、part_only=959、disabled=591；概率归一含装备 5× 普通 167.615886→37.606955 / 数量 172.615886→40.106955，BL 无装备口径 167.336984→37.467504 / 172.336984→39.967504，当前生效 167.396984→37.497504 → 167.675886→37.636955）；AB-048/AB-053 仅 manifest（0 个臆造值、diff 0 字节）；AB-051 隔离补丁 services 2→3 项 `repair,enhance,shop`（43,100→43,191 B，1,443→1,447 行，diff +4/−0，指纹保持 2sp/LF/尾换行/无BOM）；Godot headless 隔离探针验证补丁副本 `float()`/`int()` 读取兼容；游戏仓只读 GUT 定向回归 29 用例全通过（meta 6 / shops 6 / combat 6 / npc 4 / rewards 7）。 |
| CR-3 | 测试、报告、交接与登记 | **完成（回填见 §4）**：本文件 + `reports/数据缺陷权威修复预演-2026-12-30.md`；dev-board 登记脚本、关联 AB-PLAN-112、经服务端触发 `test_run` 至 `passed`；`git add` 仅本会话 3 个独占路径提交（message 带 `plan-112`）。 |

**关键实测（当前快照，较 BL 漂移见报告 §0）**

- `original/monsters.json` 当前 sha256 `3dfc2b21…`、5,641,443 B / 268,331 行（BL 后由并发游戏仓提交 `d3e8dfbb` / plan-89 重算 41 怪 `drop_row_count`，行号整体 −1；重复 252 组/648 行与四类计数不变）。
- `original/items.json` `a6167915…`；`original/npcs.json` `6749ef5c…`；`npcs/npcs.json` `cbc295e9…`；`shops/shops.json` `6005f2f2…`；`drops/drops.json` `ae8f9428…`；`quests/quests.json` `622ef548…`。
- 对 BL 的两处订正：① BL 普通击杀合计 167.33698→37.46750 为**未含装备 5×** 口径，真实运行期含装备 5× 为 167.615886→37.606955 / 172.615886→40.106955；② 未来 part_only `amount=3` 的 32 组平均数量按游戏整数公式为 2，数量合计 1128.085333→24.042667（BL 1128.04267）。
- AB-047 补丁同步更新 meta live 统计，因此新字节 5,445,151（BL 纯删行为 5,445,157，差 6 B 来自 103 行 meta/怪物计数修改）；若不更新 meta 会违反 `test_monsters_meta.gd` live 契约。

## 2. 关键决定与给 C 的提示

1. **不得把本预演补丁当已落地**：AB-047 与 AB-051 仅为隔离副本 `candidate_patch_isolated_not_applied`；AB-048/AB-053 仅 manifest，`proposed_*` 全为 null，0 个臆造值。真实游戏仓 7 数据源 + 7 读取脚本 + 5 GUT 脚本前后 sha256+size+mtime 完全一致，真实仓零写入。
2. **待策划/游戏仓拍板项（报告 §9 单列）**：AB-047 概率设计意图 + `roll_part_only` 忽略 enabled 的 296 尸采是否修代码 + 执行路径（生成器改源或管理台 97 资产两步发布，须同步 meta）；AB-048 逐类性质与权威 stats/level/掉落/图像（优先 12 个已映射无掉落 kind）；AB-051 铁匠是否售货（A 追加 shop / B 标注暂不开放 / C 删除归档）；AB-053 金币保留 `image=0` 确认 + 6 条权威图标编号/存废。
3. **发布注意**：AB-047 若走管理台两步发布，publisher 只替换 97 个 `original_drop` 的 `drops` 组，**不会重算 meta**；必须由生成器或后续方案同步重算 meta live 字段，否则触发 AB-049 类 GUT 失败。AB-051 若走管理台发布，`npcs.json` 内联短数组会被 `serializeWithFingerprint` 展开（指纹保持、额外格式归一化 diff 需 diff 复核）；本轮隔离补丁为精确插入无额外 diff。执行前锁、备份、`POST /api/publish/diff` 二次确认与游戏内冒烟回归按 BL 报告 §7.2。
4. **5280 状态**：本次预演期间 5280 有外部进程监听（只读 `GET /api/health` 可达）；CR 未启动/重启/写入 5280、未调用 `/api/publish`、未改真实库。
5. **并发状态**：CR 复核 dev-board AB-047/048/051/053 仍 `open`、无本计划 AB-PLAN-112 修复记录；未改其状态/fix_info。
6. **脚本与端口**：`asset-board/tests/data_authoritative_drill.test.mjs`（端口 5204，先查空闲；不启动服务）；依赖 Godot `E:/Tools/Godot472/Godot_v4.7.2-stable_win64_console.exe`（可用 `CR_GODOT_BIN` 覆盖）；GUT 仅运行定向相关用例（`test_monster_rewards.gd` 全量存在历史基线耗时/失败，本脚本按相关用例过滤）。

## 3. 测试与证据

- 命令：`node "E:/游戏/我的传奇管理台/asset-board/tests/data_authoritative_drill.test.mjs"`（端口 5204；隔离目录 `os.tmpdir()/assetboard-cr-*`，执行后清理）。
- 覆盖：A 端口/权威口径静态核对（归属文档 §2.1/§2.2/§2.7、自定义约束三、BL 决策清单、游戏读取点 roll_drops/roll_part_only/DROP-005/float(weight)/monsters 仅读 monsters+drops/max_health 兜底/service_config.shop.shop_id）；B 隔离副本与 7 文件基线指纹/规模；C AB-047 252 组/648 行、四类路径 213/564+3/3+33/78+3/3、装备 8 组 5×、概率归一与 BL 订正、补丁生成、meta 重算/Σ=14,106/drop=14,107/part=959/disabled=591/refs=1191、GUT meta 契约复算、diff 字段与字节/行数；D AB-048 16/14/10/30/272、12 映射无掉落/18 未映射、proposed null、diff 0 字节；E AB-051 定位/补丁 2→3 项/指纹/diff +4/−0/字节行数；F AB-053 7 条/金币保留/6 条 null/diff 0 字节；G Godot 探针（drops 14106/unique 14106/dup 0/meta 14107/Σ 14106/float-int 兼容/npcs shop/public drops 11 表 133 条）；H 真实游戏仓只读 GUT 29 用例；I 真实仓零写入、5280 未重启、dev-board Bug 仍 open；J 报告/交接静态口径。
- 本地直跑与 dev-board `test_run` 记录：见 §4 回填。

## 4. dev-board 登记与 test_run（回填）

- 脚本：`script_f96aeee8-8bf2-403e-8b9c-5201c2726075` — `node "E:/游戏/我的传奇管理台/asset-board/tests/data_authoritative_drill.test.mjs"`（type=integration，timeout=600，tags=[integration,audit]，gate=none）。
- 关联：`link_45791239-d5ce-4c8e-b483-4418b61cc1b8`（relation_type=verify → `AB-PLAN-112` / `plan_41166926-6545-4e97-8fdc-1a3c858195d1`）。
- `test_run`：`run_cecafcc2-8105-4119-9caf-aa83a25a20b9` — **passed**（exit 0，duration 94,849 ms，经服务端 `POST /api/test-runs/run/:scriptId` 触发，未手工改 status；stdout 106 行，通过 79 / 失败 0；GUT 29 用例全通过）。
- 计划：`AB-PLAN-112` 已置 `done`（checklist 3/3 勾选，`test_run_total=1 / test_passed_total=1`）；`AB-REQ-116` 派生状态随计划/测试更新；`A218` 经 `PUT /api/acceptance/A218` 回填「已验证（2026-12-30；run_cecafcc2-8105-4119-9caf-aa83a25a20b9 passed；AB-PLAN-112 / AB-REQ-116 / 报告 reports/数据缺陷权威修复预演-2026-12-30.md）」（dev-board 自动回写共享 `docs/验收清单.md`，该共享文件不在本会话提交内，由 C 统一纳入）。
- 提交：仅 `git add` 本会话 3 个独占路径（`asset-board/tests/data_authoritative_drill.test.mjs`、`reports/数据缺陷权威修复预演-2026-12-30.md`、`docs/交接-P2-CR到C.md`），message 内联 `plan-112` / `AB-PLAN-112` / `AB-REQ-116` / `A218`；提交哈希见下条回填提交。未 push 远端。
- 提交哈希：主提交 `7b564ccd78c77fe6eaf0b0a7b55c94554be80c8f`（短 `7b564cc`，仅本会话 3 个独占路径；message 内联 `AB-PLAN-112` / `plan-112` / `AB-REQ-116` / `A218`）。本文件随后仅补记该哈希并二次提交，未 push 远端。
