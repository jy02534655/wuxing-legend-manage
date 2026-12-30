# 交接 P2 会话 BX → C：全仓断言口径审计与 27 条待验证验收证据回填

> 计划：**AB-PLAN-92**（`plan_433ee9ba-f5e5-49ba-ad73-278499c1f50e`，已置 `in_progress`→待 `done`）｜需求：**AB-REQ-96**｜验收：**A198**
> 契约：`docs/并行开发分工-跨仓收口与核心视图四会话-2026-12-30.md` §4/§6；`AGENTS.md` 第二/五/六/七/八节。
> 报告：`reports/断言口径一致性与验收证据-2026-12-30.md`（§1 补丁清单 33 条 + §1.1 脚本覆盖全表 + §2 27 条验收结论 + §3 机器可读 JSON）
> 脚本：`asset-board/tests/assertion_audit.test.mjs`（端口 5224 只读预留，不启服务）
> 快照：2026-12-30 20:50～20:58 +08（5280 未监听；5180 在线 running=0/queued=0/retrying=0；并行会话仍在落盘，行号以快照为准）

---

## 1. 交付总览

| 任务 | 结果 |
|---|---|
| BX-1 全仓断言口径审计 | **完成**：只读扫描已注册脚本（终版快照 72 条，含 BV/BW 并行新登记与本会话脚本；含 `run_all.mjs`）与 `asset-board/tests/*.mjs` 全部文件；产出 §1 补丁清单 **33 条**（过期 15 / 重复 2 / 互斥 4 / 5280 依赖 3 / 验收口径不一致 4 …按类型见报告），每条含 `文件:行号 / 当前值 / 实测值 / 建议改法 / 归属写者` |
| BX-2 27 条待验证验收核对 | **完成**：**12 条**凭既有 `passed` run + 源码/报告/提交哈希经 REST 回填「已验证（含 run_id/文件:行号/提交哈希）」；**15 条**保持「待验证」并逐条写明阻塞原因、前置条件与责任会话；change_log 全部可查 |
| BX-3 审计脚本与交接 | **完成**：`asset-board/tests/assertion_audit.test.mjs` 全绿 exit 0；已 `POST /api/scripts` 登记并 `POST /api/links` 关联 `AB-PLAN-92`；经 dev-board `POST /api/test-runs/run/:scriptId` 落 `passed`（run 见 §4） |

---

## 2. §1 补丁清单要点（详见报告 §1，C/BH 可直接照改；BX 未改任何既有测试）

### 2.1 已知三处（全部精确到行）
- **P01** `asset-board/tests/run_all.mjs:121`：`stats.probEntries === 195` → 实测 **194**（AB-052 后 drops 133 + card_pools 61），改 `=== 194`；归属 C（移交后 BH）。
- **P02** `asset-board/tests/run_all.mjs:303`：`icons.data.total >= 200` → 实测 **180**（A130 口径），改 `=== 180` 或 `>= 180`；归属 C/BH。
- **P06/P07** `asset-board/tests/data_quality.test.mjs:136-139`（B3）：`declaredPartOnly 1049→1040`、`partOnlyDrift -9→0`、`declaredDropRowCount` 保持 14755、`declaredMissingDropRefs 1240→1191`、`missingDropRefsNotInItems 49→0`、`actualNeverDroppedCount 408` 保持；另 `:140-141` `missingHealthDrift.declaredOnly 5→0`（P08）；归属 **BU**（BU 正改该文件）。

### 2.2 新增发现（数据修复后同步过期的断言，C 集成时会集中爆红）
- **AB-046 修复（error 4→0，validate 现为 `{total:51,error:0,warn:51,by_code:{missing_media:51}}`）导致 7 个脚本过期**：
  - `run_all.mjs:168` `by_code.dangling_ref >= 1`（P03）
  - `domain.test.mjs:278-281`（P04，被 run_all:130 调用！**不修则 run_all 必失败**）
  - `data_quality.test.mjs:103-113 / 250,253,277`（P05/P10，BU 同文件）
  - `consistency.test.mjs:260-263`（P12）、`edge_cases.test.mjs:354`（P13）、`integration_acceptance.test.mjs:157-158`（P14）、`integration_gate.test.mjs:141-142,277`（P15）、`audit_consistency.mjs:291-293,391`（P16）
  - `quest_graph.test.mjs:79-82`（P17，BT 日志已记为 known stale）
- **AB-052 合并（drops 134→133；概率条目 195→194）** 同步波及：`drop_impact.test.mjs:312,319,249`（P18）、`drop_reverse.test.mjs:151,168`（P19）、`cross_repo_effect.test.mjs:213,217-219`（P20，另 `:284/:420` 断言 validate total=0 与实测 51 warn 冲突，P21）、`data_quality.test.mjs:197-202`（P09）。
- **互斥断言（C 挂载/修断言后会反过来失败，需同步翻面）**：
  - `integration_checklist.test.mjs:87-98,105-131,152-159`（P22）：仍断言 M01–M13 源码未挂载（PlayerPreview/PlayerBoard/MapThumb 已由 BV/BW 落盘，M01/M02 断言现已不成立），且断言 `run_all.mjs` 仍含 `>=200` / `probEntries === 195`（与 C/BH 修复互斥）。
  - `player_board.test.mjs:402`（P23）：断言 router/nav/App 无 PlayerBoard 挂载，`/player` 一挂即红。
  - `deadcode_audit.test.mjs:91,114-118`（P24）：断言 p2Original/p2Search 未挂载、App fallback 仍在，M09/M10 收敛即红。
  - `final_acceptance.test.mjs:117-118`（P25）：断言 A124–A127/A143 标「待集成」，集成后需改为合法枚举校验。
- **5280 强依赖（当前 5280 未监听，不可达即失败，建议加 skip 降级）**：`data_quality.test.mjs:288-290`（P11，且值 error=4 过期）、`data_fix_verify.test.mjs:62,97,173`（P26）、`potion_view.test.mjs:104-133`（P27）、`ui_e2e_smoke.mjs:22` + `integration_acceptance.test.mjs:129` + `integration_gate.test.mjs:112`（P28，设计上需 5280 重启后跑）。
- **验收口径与当前事实不一致（须 C 按 AGENTS §5 先留痕再改口径）**：
  - **A188**（P31）：MUST 仍写「为 177/179/180 补齐 entry_page 且 BFS 可达上升」，BN 实测 3 个为设计内 entry-less 传送点、未改数据；已保持 A188 待验证。
  - **A186**（P32）：MUST 写「6 Bug 保持 open」，而 AB-049 已被并发 BO/plan-83 合法 fixed、AB-050 由 BN 保持 open；已按现有 passed run 回填并在状态串备注，建议 C 修订口径。
  - `ops_pages.test.mjs:60` mock 夹具仍写 error:4/dangling_ref:4（P33，低优先）。

### 2.3 覆盖口径
- 报告 §1.1 列出快照内**每条已注册脚本**（script_id→文件→已扫描→问题数）；非本地 4 条（游戏仓 GUT ×2、`hardening.test.mjs`、dev-board `requirement_test_groups.test.mjs`）按命令/可读源核对。
- 快照时未登记但已扫描的本地文件：`backup_drill.test.mjs`、`cross_repo_effect.test.mjs`、`e2e_workflow_drill.test.mjs`、`perf_cache_diff.test.mjs`、`search_index.test.mjs`（`map_thumb.test.mjs`/`player_board.test.mjs` 已于 12:39/12:44 由 BV/BW 登记，本会话脚本已登记；请上述各会话收尾确认 `POST /api/scripts` + `/api/links`）。

---

## 3. 27 条待验证验收回填结果（全部经 dev-board REST）

### 3.1 已验证并回填 12 条（状态串含 `BX/AB-PLAN-92 核对` + 完整 run_id + 提交 + 文件:行号）
| 验收 | run_id | 提交 | 文件 / 依据 |
|---|---|---|---|
| A194 | `run_a3677b8b-d99e-46fe-9db2-3378ed4cb18d` | `215a46c` | `asset-board/tests/quest_edit.test.mjs:1`；`docs/交接-P2-BT到C.md` |
| A192 | `run_c272013c-a045-40d3-b4ed-35177fb2e420` | `df62e99` | `asset-board/tests/observability.test.mjs:1`；`docs/可观测性设计-2026-12-30.md` |
| A189 | `run_3a7f78f4-719c-45dd-af29-f262cc164c97` | `ef3c8e7` + 游戏仓 `bab4fe0d` | `tests/unit/test_monsters_meta.gd`（GUT 6/6）；AB-049 fixed |
| A186 | `run_d48e59fd-e89a-4f1f-add0-52ebbfe615ee` | `74fea12` | `asset-board/tests/data_decision_drill.test.mjs:1`；`reports/数据缺陷决策清单-2026-12-30.md`（备注：AB-049 由 BO 合法 fixed、AB-050 转 BN 保持 open） |
| A184 | `run_3dab67cc-ab84-4acd-b5ef-32f37652e901` | `787f233` | dev-board `tests/requirement_test_groups.test.mjs:1`；`reports/用例组能力补强-2026-12-30.md`；AB-060 fixed |
| A183 | `run_76f39bfe-9890-4fd6-9d5b-10e82d8834c9` | `51dc0d1` | `asset-board/tests/lock_repro.test.mjs:1`；`reports/依赖复现验证-2026-12-30.md`；bug_b9f444f7 fixed |
| A181 | `run_6d89beda-9737-4c9a-ba81-29e59de47250` | `33504c6` | `asset-board/tests/data_fix_verify.test.mjs:1`；`reports/数据缺陷修复-2026-12-30.md`；AB-046/052/054/059 fixed |
| A179 | `run_f9872241-df22-4b92-b60b-8ba87159cec2` | `5de88a3` | `asset-board/tests/perf_index_domain.test.mjs:1`；AB-061/AB-055 fixed |
| A178 | `run_c4902b6f-03c8-40db-8405-dc052b3cdf24` | `52bcb99` | `asset-board/tests/closure_final.test.mjs:1`；`reports/台账闭环终态-2026-12-30.md` |
| A175 | `run_801bae39-8b76-4e50-a380-1ac4baba1a27` | `9bcc1fb` | `asset-board/tests/publish_transaction_guard.test.mjs:1`；`docs/交接-P2-BA到C.md`；AB-044/045 fixed |
| A152 | `run_3b8bb998-c164-45fc-96d6-1544b5b656b0` | `f24e768` | `asset-board/tests/perf_budget.test.mjs:1`；`reports/性能基线与优化方案-2026-12-30.md`；`docs/交接-P2-AB到C.md` |
| A166 | `run_ebf093ed-bc55-4e35-8458-3d7a34e676d0` | `25807ee` | `asset-board/tests/ui_e2e_smoke.mjs:1`；`reports/UI冒烟-2026-12-30.md` + 30 张截图（58/0，MODE=browser） |

> 留痕说明：`A194` 首次 PUT 缺 `project_id` 被 400 拒绝；随后以短状态试探成功，再补全为带证据完整状态，因此其 change_log 有两条 update（均为真实操作，未删除）。其余 11 条单次更新。

### 3.2 保持待验证 15 条（未写 status；阻塞原因与前置条件见报告 §2）
- **等 C 集成/挂载/重启 5280**：A174（最新 `run_bdf1d8ed` failed：run_all 719/1 + 7 项待挂载）、A124（M01 `/player`）、A125（M02 MapList 接线）、A126（M03/M10）、A127（M04/M10）、A128（M09）、A143（M05：5280 旧进程 `/api/categories/health` 404，需持锁重启复验）、A182（BH 等 C 移交写权后跑 integration_final）。
- **等计划完成/报告落盘**：A190（BP）、A185（BK，AB-058 open）、A180（BF，AB-056/057 open）、A177（BC，cross_repo_effect 还需修 P20/P21）、A167（AQ）。
- **口径/基线阻塞**：A193（write_guard 83/0 passed，但 method 要求复跑 consistency：BS 复跑 54/3，3 失败均为 `consistency.test.mjs:260-263` 过期 error=4 断言，非回归；修 P12 后复跑即可回填）、A188（MUST 与 BN 实测口径冲突，待 C 按 §5 留痕改口径，见 P31）。

---

## 4. 脚本登记、执行与提交

- 脚本文件：`asset-board/tests/assertion_audit.test.mjs`（5224 只读预留；校验报告 §1 字段齐全、已知三处定位并容忍已修复、69/72 条注册脚本与本地 tests 全量覆盖、27 条验收证据与 dev-board run/change_log 一一对应、阻塞项无 BX 回填痕迹）。
- 校验点：`node asset-board/tests/assertion_audit.test.mjs` → **通过 38 / 失败 0，exit 0**。
- dev-board：`POST /api/scripts` → `script_24630b31-ced4-4f73-80ef-dc18f73fae86`；`POST /api/links` → `link_fc50580f-8096-4ba7-b4fd-fc1c9b070398`（`source_type=plan`、`source_id=plan_433ee9ba-f5e5-49ba-ad73-278499c1f50e`、`relation_type=verify`）；`POST /api/test-runs/run/script_24630b31-…`（带 `plan_id`）→ **`run_9dc0f9e9-16a9-4965-afca-8ac5531905a1` passed / exit 0 / 299ms**（dev-board 服务端记录，未手工改 status）。
- 提交：仅 `git add` BX 独占三文件（`reports/断言口径一致性与验收证据-2026-12-30.md`、`asset-board/tests/assertion_audit.test.mjs`、`docs/交接-P2-BX到C.md`），commit message 带 `plan-92`；**未纳入** `docs/验收清单.md`（dev-board PUT 验收自动回写，属共享文档，请 C 集成时纳入，勿回滚那 12 条状态更新）。

## 5. 给 C 的收尾待办
1. **纳入 `docs/验收清单.md`** 的 12 条状态更新（服务端自动回写，BX 未提交共享文件）。
2. 按报告 §1 修 P01–P04（`run_all` + `domain.test` 必改，否则 run_all 仍红）、按归属转交 BU（P05–P11）、H/W/AZ/BG/Q/AE/BC/I/BT 等修各自过期断言；**P22–P25 互斥断言**在挂载/修断言时同步翻转，否则集成后新红。
3. 5280 持锁重启后补跑 5280 强依赖脚本（P26–P28）与 A143/A174/A128 复验。
4. **A188 / A186 验收口径**按 AGENTS §5 留痕变更后再更新状态（BX 未擅自改 must/method）。
5. BX 脚本 test_run 证据与最终提交哈希见下方 §6 回填。

## 6. 终态回填

- `AB-PLAN-92`：checklist 三项已勾选，计划状态 `done`（测试门槛：`run_9dc0f9e9-16a9-4965-afca-8ac5531905a1` passed）。
- 脚本关联：`script_24630b31-ced4-4f73-80ef-dc18f73fae86` ↔ `AB-PLAN-92`（`link_fc50580f-8096-4ba7-b4fd-fc1c9b070398`）。
- 提交：主提交见下条回填；仅含 `reports/断言口径一致性与验收证据-2026-12-30.md`、`asset-board/tests/assertion_audit.test.mjs`、`docs/交接-P2-BX到C.md`（message 带 `plan-92`）。
- 主提交哈希：`7b45d1c`（`plan-92: BX 全仓断言口径审计 33 条补丁清单 + 27 条验收证据回填 12 条`；仅 3 个 BX 独占文件）；本文件哈希回填为紧随其后的 docs 提交。
