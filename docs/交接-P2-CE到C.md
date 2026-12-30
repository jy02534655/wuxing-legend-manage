# 交接 · 会话 CE → C / BH（AB-PLAN-99 / AB-REQ-103 / A205）：交付终态自动化守门与跨仓合规核验器

> 日期：2026-12-30 ｜ 会话：CE ｜ 计划：`AB-PLAN-99`（`plan_72a1206a-cb7c-4809-a44f-cb42283c2ab2`，已置 `done`）
> 需求 / 验收：`AB-REQ-103` / `A205`（`A205` 经 REST 置「已验证（2026-12-30）」，服务端自动写 `change_log`）
> 红线遵守：只读核验——未改业务源码、未改台账文件、未手工改 `test_run.status`、未直接改 `.dev-board` 库、未重启 5280、未写游戏仓；只 `git add` 本会话三个路径；未宣称任何未挂载能力线上生效。

---

## 1. 交付物

| 文件 | 说明 |
|---|---|
| `asset-board/tests/delivery_gate.test.mjs`（新，端口约定 5217，只读） | 八类阻断项规则集 + 只读全量采集器 + 报告快照一致性校验 + 规则样本断言（TC-99-01/02/03）。经 dev-board REST GET 读 `plans/requirements/acceptance/bugs/scripts/links/test-runs/change_log/constraints-status`，只读扫描 `AGENTS.md` 托管块版本、`docs/文件权威源归属.md`、`docs/交接*.md`、`reports/*.md`、`git log/status`；零写入。 |
| `reports/交付门禁核验-2026-12-30.md`（新） | 当前全量阻断清单（按 R1–R8 分级 P0/P1/P2）、责任会话、最小修复路径、「达到交付条件」判定口径、告警清单、文末 `delivery-gate-snapshot` 机器可读快照。 |
| `docs/交接-P2-CE到C.md`（本文件） | C/BH 集成后复跑方式与预期闭环项。 |

### 1.1 dev-board 登记与测试记录（全部经 REST，未改库）

| 项 | 值 |
|---|---|
| 计划 | `AB-PLAN-99` = `plan_72a1206a-cb7c-4809-a44f-cb42283c2ab2`（开工 `PUT /api/plans/:id` → `in_progress`；`test_run` passed 后 → `done`，`closure_gaps=[]`） |
| 脚本 | `script_f0953817-4ebd-481f-b569-78b2fa682516`（`POST /api/scripts`，type=integration，`node "E:/游戏/我的传奇管理台/asset-board/tests/delivery_gate.test.mjs"`，gate=none，timeout=300） |
| 关联 | `link_e199617d-587f-4b7a-84fc-f6c3f257949e`（`POST /api/links`，source_type=plan，source_id=`plan_72a1206a-…`，relation_type=verify） |
| 测试记录（如实保留） | ① `run_b43e4baa-0292-4735-a7de-f1c1cd667125` **failed / exit 1**（首跑：脚本在自身执行期间把 `status=running` 的 test_run 误判为无通过 → 修正为 in-flight `running` 不计入判定后复跑；失败记录保留，未改状态）；② `run_aacfd0b4-8842-484a-bb70-aa4028c0a4a2` **passed / exit 0**（14 项断言通过） |
| 验收 | `A205`：`PUT /api/acceptance/A205` `{project_id, status:'已验证（2026-12-30）'}`，`coverage=covered`，`change_log` 新增留痕 |

---

## 2. 当前结论（2026-12-30 快照）

**判定：未达交付条件（NOT READY）** —— 阻断 87 条（P0=10 / P1=51 / P2=26），告警 37 条；详见 `reports/交付门禁核验-2026-12-30.md` §1/§4/§6。

| 规则 | 阻断 | 关键项（责任会话） |
|---|---:|---|
| R1 计划闭环 | 9 | P0：`AB-PLAN-29`(K) 已 done 但最近 test_run failed、`AB-PLAN-68`(AZ) failed；P1：`AB-PLAN-19`(C)/`AB-PLAN-76`(BH) 无测试记录（C 集成阻塞）、`AB-PLAN-93/84/74/71/61/98` 等在途计划 |
| R2 未 fixed Bug | 9 | 均有有效归属、**未伪装**（fix_info={}、verified_at=null）：AB-057/056(BF)、AB-047/048/051/053(BL)、AB-050(BN)、AB-063(BZ)、bug_bf4b75b2(BY) |
| R3 待验证验收 | 21 | P0：A124–A128、A143、A182 被 C/BH 集成阻塞；A135「已验证」但 coverage=failed（与 AB-PLAN-29/AB-REQ-33 失败矛盾）；P1：A174 failed、A203/A206/A200/A195/A193/A188/A185 缺证据回填、A167/A177/A180/A190/A199/A204 待测 |
| R4 脚本入库 | 5 | 5 个已落盘测试文件未在 dev-board 注册：`audit_timeline / backup_drill / cross_repo_effect / e2e_full_flow / e2e_workflow_drill`（`perf_cache_diff` 等由对应会话补登记；CE 自身已登记并关联） |
| R5 change_log/归档 | 0 | 告警 5：A103/A110/A111/A112/A115 已验证但 change_log=0（早期导入批次） |
| R6 托管块版本 | 0 | `AGENTS.md:10` 版本 `7a11beda0f19` 与 `GET /projects/constraints-status.version` 一致；`docs/文件权威源归属.md` 版本行与 2.1/2.2/2.3/2.5、`base_stat.json` 双写登记齐全 |
| R7 交接/报告死链 | 17 | 缺失文件引用（缺 `交接-P2-D到C.md`、`交接-P2-AQ到C.md`、`备份恢复演练-2026-12-30.md`、`跨仓生效链路验证-2026-12-30.md`、`端到端操作演练-2026-12-30.md`、`并行开发分工-全链路引用关系图会话-2026-12-30.md`，逐条位置见报告 §4 R7 表）需 AQ/D 等责任会话补齐或更正引用；跨仓引用未带仓名前缀 21 条仅告警 |
| R8 commit/fix_info 衔接 | 26 | P2：26 条历史 fixed Bug 的 fix_info 无 commit 哈希（可经 REST 回填，多为早期基线批次）；跨仓哈希 5 条已在 sibling 仓库校验存在；工作区 40+ 项未提交改动为并行会话在途 |

> 诚实性说明：`delivery_gate.test.mjs` 断言 `plan.test_run_total / test_passed_total` 与 `/api/test-runs` 实测逐计划一致（`skipped/queued/running` 不计入 passed）。

---

## 3. C / BH 集成完成后复跑方式

### 3.1 复跑前置（C/BH 完成集成动作后）

1. 按 `reports/C集成挂载清单与冲突矩阵-2026-12-30.md` §2 完成 M01–M13 挂载（`server/src/index.js`、`routes/domain.js`、`web/src/router.js`、`navigation.js`、`App.vue` 等由 C 独占文件）。
2. `tests/run_all.mjs` 真执行全绿并以 dev-board 触发留 `passed` `test_run`；持锁重启 **5280**（勿并发跑门禁）后复验 A124–A128 / A143。
3. 各责任会话通过 REST 回填验收证据（`PUT /api/acceptance/:key`，body 含 `project_id` + `status`）、未 fixed Bug 修复后置 `fixed`+`fix_info`、未登记脚本 `POST /api/scripts` + `POST /api/links`。

### 3.2 只读复跑（推荐先本地只读验证）

```powershell
# 只读复跑（默认 DEVBOARD_BASE=http://127.0.0.1:5180/api，仅 GET）
node asset-board/tests/delivery_gate.test.mjs
# exit 0 = 规则集与报告快照一致；末尾打印当前判定与八类阻断数
```

- 可选环境变量：`DEVBOARD_BASE`（或 `DEV_BOARD_API`）、`DEVBOARD_PROJECT_ID`（默认本管理台 `proj_e0d471e8-1093-4c53-b16d-c9a47feca098`）。
- 判定逻辑：快照中阻断项允许**已闭环消失**（打印「已闭环」）；**不允许等级降级/状态回退**；快照后并发新增仅当 `updated_at` 晚于快照时间才放行并提示；否则断言失败提示刷新快照。

### 3.3 刷新报告快照（阻断闭环后必须做，否则脚本会按规则失败）

```powershell
# 1) 只输出/落盘快照 JSON（不写仓库文件；temp/ 不入库）
node asset-board/tests/delivery_gate.test.mjs --emit --emit-file=temp/ce_snapshot.json
# 2) 用新 JSON 替换 reports/交付门禁核验-2026-12-30.md 文末
#    <!-- delivery-gate-snapshot:start --> ... <!-- delivery-gate-snapshot:end --> 标记块内 JSON
#    （并同步更新 §1 判定/计数与 §4 阻断清单；或重跑渲染步骤）
# 3) 再复跑一次确认 exit 0 且 verdict.ready=true
node asset-board/tests/delivery_gate.test.mjs
```

> `--emit` 只向 stdout（或 `--emit-file=` 指定路径）输出快照 JSON，不修改台账与源码。

### 3.4 经 dev-board 触发（留 test_run，必须，避免绕过互斥）

```powershell
# POST /api/test-runs/run/script_f0953817-4ebd-481f-b569-78b2fa682516
# 触发后 GET /api/test-runs/<run_id> 或 GET /api/test-runs/<run_id>/log 查看结果
# 先查 GET /api/health（running/queued）；如返回 skipped/queued 照实记录并重排，不得绕过手动再起
```

- 服务端触发时脚本处于 `status=running` 的记录**不计入**判定（in-flight 排除），因此自触发不会产生伪缺口；跑完后如为 `passed`，脚本内断言与快照一致即 exit 0。
- 如触发期间并发会话更新台账导致快照不一致，按 §3.3 刷新快照后复跑；**不得手工改 `test_run.status`**。

### 3.5 达到交付条件的验收口径（C/BH 交付前逐条核对）

1. `node asset-board/tests/delivery_gate.test.mjs` exit 0 且报告 `verdict.ready=true`（R1–R7 阻断=0；R8 P2=0 或交付清单逐条书面豁免）。
2. `AB-PLAN-19`(C)/`AB-PLAN-76`(BH) 经 dev-board 触发 `run_all` 得 `passed` 后置 done；R3 中 C 集成阻塞项（A124–A128/A143/A182）全部经 REST 回填「已验证」并附 `run_id`/commit 证据。
3. `AB-PLAN-29` 最近失败已修复重跑得 passed（A135 口径与 AB-REQ-33 派生状态回正）。
4. 未 fixed Bug 逐条修复置 fixed，或交付清单书面确认保留 open（含归属会话/理由）。
5. 5 个未登记测试文件全部入库关联；R7 死链补齐或更正；`git status --porcelain` 清零（各责任会话只 add 自己的路径，禁止 `git add -A`）。

---

## 4. 未纳入本次提交与边界声明

- 本次只新增/修改：`asset-board/tests/delivery_gate.test.mjs`、`reports/交付门禁核验-2026-12-30.md`、`docs/交接-P2-CE到C.md`；未触碰 `server/src`、`web/src`、既有测试、`tests/run_all.mjs`、路由/导航/App 等 C 独占文件。
- dev-board 侧仅通过 REST 写入：计划状态（`in_progress`→`done`）、脚本登记、计划关联、`test_run`（由服务端触发）、`A205` 状态更新（服务端自动写 `change_log`）；未直接读写 `.dev-board/dev-board.db`。
- 未运行 `npm run build`、未重启 5280、未写游戏仓；报告中所有「未运行/排队/跳过」均未写成通过。
- 提交：主提交 `5e80029`（message：`feat(gate): 会话 CE 交付终态自动化守门与跨仓合规核验器（plan-99 / AB-PLAN-99 / AB-REQ-103 / A205）`），含 3 个文件（`asset-board/tests/delivery_gate.test.mjs`、`reports/交付门禁核验-2026-12-30.md`、`docs/交接-P2-CE到C.md`）；本文件提交哈希回填见后续 docs 提交（message 带 `plan-99`）。
