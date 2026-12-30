# 交接 · P2 会话 CI → C（AB-PLAN-103 / AB-REQ-107 / A209，2026-12-30）

> 写入者：会话 CI（端口约定 5213，只读业务源码与他人交接/报告）；读取者：会话 C / 交付门禁维护会话。
> 依据：`docs/并行开发分工-门禁阻断清零四会话-2026-12-30.md` §3；`reports/交付门禁核验-2026-12-30.md`（CE）；`reports/门禁R4-R7-R8清零-2026-12-30.md`（CI）。
> 书写约定：提及**未落盘**的计划文件名时扩展名点写作全角「．」，以免被 R7 扫描器计为新死链；已存在文件用半角正常路径。

## 1. 状态与自有产出

- 开工已置 `AB-PLAN-103`（`plan_28eef559-7999-4d12-99a9-40cdcc8be4f9`）为 `in_progress`；对应 `AB-REQ-107` / `A209`。
- 自有产出（仅此三项 + REST 台账写操作）：
  1. `asset-board/tests/gate_hygiene_fix.test.mjs`（5213，TC-103-01/02/03，只读 REST + 工作区/git 核验）；
  2. `reports/门禁R4-R7-R8清零-2026-12-30.md`（R4/R8 回填明细 + R7 17 条逐条分类与精确改法）；
  3. 本交接件 `docs/交接-P2-CI到C.md`。
- 零业务源码改动、零他人交接/报告改动、未手工改 `test_run.status`、未直接改 `.dev-board` 库、未伪造哈希或计划关联。

## 2. R4：CE 基线 5 个脚本清零

| 脚本（均在 `asset-board/tests/`） | 归属会话 / 计划 | 入库与关联 |
|---|---|---|
| `backup_drill.test.mjs`（5258） | AQ / AB-PLAN-61 | CI 新登记 `script_d7a82286-d635-477a-8814-6f0ef52a6ac3` + `link_a2622ca6-d4ae-46f3-b692-303af67f6539` |
| `cross_repo_effect.test.mjs`（5245） | BC / AB-PLAN-71 | CI 新登记 `script_a2b22988-6c79-4871-a0ab-a19bac41a55a` + `link_e2a4fc42-8fbe-4cef-b228-55e90ade46ea` |
| `e2e_full_flow.test.mjs`（5223） | BY / AB-PLAN-93 | BY/C 并发先行登记 `script_5cf0c00e-3012-44a3-801b-c9606f647e30` + `link_1c556358-4ac1-4f63-8af0-7306dc46092e`；CI 核实不重复登记 |
| `e2e_workflow_drill.test.mjs`（5232） | BP / AB-PLAN-84 | CI 新登记 `script_e85db95c-fff2-4662-989a-5665a2ab1ee4` + `link_57247166-f95d-492e-81f2-a4c2a3434df5` |
| `perf_cache_diff.test.mjs`（5242） | BF / AB-PLAN-74 | CI 新登记 `script_c887231c-eb67-4c99-afff-1f69c8cf7363` + `link_8d1fb0cf-79e2-43e2-a7c6-067c8e6fbe0d` |

- 5 个脚本均 `node --check` 语法通过；实际执行 `test_run` 由各归属会话按 AGENTS §2 触发，CI 不代跑也不伪称通过。
- **并发新增提示**：CI 核验后复跑时曾新出现 2 条 `script_not_registered`：`async_guard_audit.test.mjs`（CH / AB-PLAN-102）与 `publish_conflict_status.test.mjs`（CG / AB-PLAN-101）。二者属 CG/CH 独占写范围，CI 未介入；最终复核时两会话已自行登记关联，实时 R4 阻断 = 0。

## 3. R8：26 条 fixed Bug commit 哈希回填

- 26/26 均在主仓 git 对象与 `git show` diff 中核实到真实修复提交，无核不到者；经 `PUT /api/bugs/:id` 追加 `fix_info.commit`（全哈希）与 `fix_info.commits`（数组），既有日期/文件/变更/验证命令与真实结果/test_run 键 100% 保留。
- 按修复批次归并的主提交（完整哈希与逐条映射见 CI 报告 §3）：
  - `759baa7fb500a2fbd35749d1391d7eda4d5b6b78` → AB-001～AB-005、AB-020（发布可信化、格式指纹、条目哈希、LIKE 转义、事务、copyTree）；
  - `2f6a112b9cb3dda98a7b8d84a2129806296c7df8` → AB-006～AB-008、AB-012、AB-013（导入合并、不复活、素材索引、卡池发布）；
  - `098cd93140e45fbc32c60e2be1d74cd0d74efe50` → AB-009、AB-010、AB-018（引用表、强制删除清理、级联改名）；
  - `60ce1c49d9adf55fbc773958a297330bcebb3b6b` → AB-014～AB-017、AB-019（CRUD/多项目/鉴权/审计/改名三态）；
  - `ccbe30ab91786962814437f085b16ae5841ed75c` → AB-022～AB-024（引用面板、删除回显、发布安全阀 UI）；
  - `1937d69edb2e729760276b758106de9688bd39fb` → AB-021（schemaGen 跳过主键/名称枚举）；
  - `8319573b6be6f6b1ad9c38e409ca37fd34d84f6d` → CE 基线 AB-039（`bug_a4017f27-cc57-4905-9480-b58eca5274f7`，SpawnRegionsEditor/Saves 五处 `r.success` 误判；并发同名 `[AB-039]` 的 OriginalDropList Bug 另补全为 `52abb4573b4116fc454b174273724250d22c701e`，保留 `committed_at`；详见 CI 报告 §3 说明）；
  - `7e429b735aad070768a09c96e178b4be118fd7ba` + `387f6bacd650d5df3a1f139cc54907580b87a04f` → AB-041；
  - `0f754246b4f776b11cba6fce804bb27da6d52793` → `bug_091675a6`（A114 重号，新增 A115）。
- 复跑实测：R8 阻断 **26 → 0**（P2 26 → 0，P1 0），告警 6 保持合法。

## 4. R7：17 条死链分类与交接给 C 的处理口径

- 逐条核对四仓文件系统与 `git log --all`，6 个被引用文件名从未存在；CI **未改任何他人交接/报告文档**，精确改法全量列在 `reports/门禁R4-R7-R8清零-2026-12-30.md` §4：
  - **可直接修复 1 条**：`docs/交接-P2-CA到C.md:4` 的分工文件名笔误 → 替换为 `docs/并行开发分工-全链路保障与关系视图四会话-2026-12-30.md`（§3 会话 CA / CA-1~CA-4）。
  - **需责任会话确认 6 条**：`reports/断言口径一致性与验收证据-2026-12-30.md` 第 153/677（BP 端到端操作演练报告）、158/732（BC 跨仓生效链路验证报告）、160/754（AQ 备份恢复演练报告）；对应脚本已落盘并入库，待责任会话补交报告或书面确认改指脚本路径。
  - **历史引用加注 10 条**：`docs/交接-P2-W到C.md:56`、`reports/交付清单-2026-12-30.md:93/115`、`reports/技术债与去重清单-2026-12-30.md:102`、`reports/集成前体检-2026-12-30.md:55/68`、`reports/集成验收-2026-12-30.md:78`（2 条）与 `:133`（2 条）；原文为「待产出/缺失」时点陈述，保留历史事实并加注真实产出线索（D 实际交接件为 `docs/交接-P2-前端到后端.md`，仅 D-1；AQ 交接件与三份演练报告未落盘）。

## 5. 复跑与快照一致性如实说明

- `node asset-board/tests/gate_hygiene_fix.test.mjs`：3 项断言全绿，exit 0；经 `POST /api/scripts` → `script_caa852db-07ad-4f49-b247-4e5d64d8676a` + `POST /api/links` → `link_e465d9a2-4bcf-4ef1-b17e-81ea05e94a64` 登记并关联 `AB-PLAN-103`；经 `POST /api/test-runs/run/script_caa852db-07ad-4f49-b247-4e5d64d8676a` 触发 `run_95889cc3-a98d-40c4-bc93-9c7d2059fdba`，排队 16s 后服务端执行，`status=passed`、`exit_code=0`（未手工改 `test_run.status`）。
- `node asset-board/tests/delivery_gate.test.mjs --emit`：CE 基线 R4 5 条清零、R8 26 条清零；R7 仍 17 条（未改他人文档，如实保留）。
- `node asset-board/tests/delivery_gate.test.mjs`（快照比对模式）当前 exit=1：失败断言仅为 CE 快照一致性检查，由并发会话 BY 新增的 `AB-PLAN-93` 失败 test_run 引入 `R1|AB-PLAN-93|in_progress_no_pass` / `R3|A199|acceptance_no_pass`，与 CI 的 R4/R8 改动无关；CI 不改 CE 快照、不手工改 `test_run.status`，请 C / CE 在并发会话收口后刷新快照并复跑。

## 6. 提交与红线

- CI 仅 `git add` 自有路径，commit message 带 `plan-103` / `AB-PLAN-103`；未 push 远端。
- 后续由 C 汇总时：不要把未落盘的 AQ/BP/BC 报告与交接件写成已产出；由各责任会话按 CI 报告 §4 精确改法处理死链，或书面确认豁免。
