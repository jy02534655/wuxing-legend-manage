# 交接 P2 · CJ → C：P0 硬闸复跑与状态口径核正（AB-PLAN-104 / A210）

> 会话 CJ，2026-12-30 21:40–22:00（+08:00）。依据 `docs/并行开发分工-门禁阻断清零四会话-2026-12-30.md` §4、`reports/交付门禁核验-2026-12-30.md`（CE）§1 P0。
> 结论与全部证据见 `reports/P0硬闸复跑-2026-12-30.md`；校验脚本 `asset-board/tests/gate_p0_recheck.test.mjs`（5212）。

---

## 1. 开工与范围

- 开工经 `PUT /api/plans/plan_013ec630-6659-424f-a6dc-237a3e6ad14c` 置 `AB-PLAN-104` 为 `in_progress`（对应 `AB-REQ-108` / `A210`）。
- 独占写：`asset-board/tests/gate_p0_recheck.test.mjs`、`reports/P0硬闸复跑-2026-12-30.md`、`docs/交接-P2-CJ到C.md`；经 dev-board REST 触发既有注册门禁脚本并写 Bug / 验收状态。
- **未碰**：C 独占 `asset-board/tests/run_all.mjs`、`server/src/index.js`、`web/src/App.vue`、`navigation.js`、`routes/*`；未手工改 `test_run.status`；未直改 `.dev-board` 库。

## 2. 门禁互斥与复跑记录（真实）

| 触发（UTC） | 脚本 / 计划 | 初始 | 排队等待 | 执行耗时 | 最终 status / exit_code | run_id |
|---|---|---|---|---|---|---|
| 13:46:20.230Z | `security_paging` / AB-PLAN-29 | running | 0s | 70171ms | `failed` / 1 | `run_e2e28dfd-ccb0-4b45-8a5a-fac63f12132e` |
| 13:48:38.883Z | `integration_acceptance` / AB-PLAN-68 | queued(2) | **39.224s** | 201794ms | `failed` / 1 | `run_f378cf77-b05d-4ad1-818d-7032a542632d` |
| 13:54:00.591Z | `security_paging` / AB-PLAN-29 | queued(2) | **126.691s** | 34772ms | **`passed` / 0**（55/0） | `run_51f490d0-f308-49d0-b0d2-325fc8bfbb7f` |

- 均经 `POST /api/test-runs/run/:scriptId` 由服务端 FIFO 调度；无 `skipped`、无绕过执行。开工时 BY `run_fa1a15fe` 在跑，CJ 等待其 13:44:33.892Z 结束后才触发。

## 3. 根因分类与口径核正

### 3.1 AB-PLAN-29（K，A135）→ 已解除，留环境风险 Bug

- 原 CE 失败：`run_24f22862` 等 3 次 `Assertion failed: ncrypto::CSPRNG(nullptr, 0)`（`security_paging.test.mjs:92-93`），CJ 首跑 `run_e2e28dfd` 在 `:117` `POST /api/saves/import` 报 `ECONNRESET`。
- 根因：**运行环境/Node v24.24.0 原生 CSPRNG 崩溃**（同脚本 `script_version_hash` 不变，`run_e8b1f9a3` 在 v24.15.0 时 passed；同签名在 12 份 dev-board 日志中出现）。非业务代码缺陷、非断言过期、非 C 集成未完成。
- 第 2 次复跑 `run_51f490d0` **passed（55/0）** → `AB-PLAN-29` 最近 `test_run=passed`。
- `A135` 经 `PUT /api/acceptance/A135` 回填：`已验证（2026-12-30；run_51f490d0-f308-49d0-b0d2-325fc8bfbb7f）`，`change_log=cl_mya7cwo8_exha1f`。
- 建 `open` Bug：`bug_2e038a9b-cad1-4fa9-acb9-7f86982d6138`（`[CJ-P0-ENV]`）。

### 3.2 AB-PLAN-68（AZ，A174）→ 仍失败，保持待验证

- CJ 复跑 `run_f378cf77`：**failed / exit=1**，硬检查 39/11，run_all **711/9**，待 C 集成 7 条，未完成/待收口 5 条。
- 根因：**断言过期 + C 集成未完成**。
  - 断言过期：C 独占 `asset-board/tests/run_all.mjs:303` 的 `icons.data.total >= 200` 与 `mediaIndex.js:151` 排除 55 张 `micon_*` 后的 `item_icon=180`（A130 口径）不符；资产匹配部分已返回 `attack_potion/category=item`。
  - C 集成未完成：5280 活服务不可达（`/api/health status=0`）、PendingBadge/ShortcutOverlay 未挂载、A124–A127/A143 后端接口未就绪、AQ 未收口、`mediaRefs.js` 未挂载；run_all 另 8 项失败随并行改动出现，需 C 定版后统一复测。
- `A174` 经 `PUT /api/acceptance/A174` 改为：`待验证（回归失败，阻塞：run_f378cf77-b05d-4ad1-818d-7032a542632d）`，`change_log=cl_mya7cxen_wmk6oj`，**未标已验证**。
- 建 `open` Bug：`bug_fd36d9b0-c9d8-499f-84de-b0112f97e5e4`（`[CJ-P0-68]`）。

## 4. 给 C 的复验点与建议动作

1. **环境稳定性**：修复或固定 dev-board Node 执行环境（v24.24.0 CSPRNG 原生崩溃），关闭 `bug_2e038a9b-cad1-4fa9-acb9-7f86982d6138`（`fix_info` 写明环境版本与稳定复跑证据）。
2. **断言同步**：将 C 独占 `asset-board/tests/run_all.mjs:303` 阈值改为按 A130 的 `item_icon=180` 口径（例如 `>= 180`），复跑 `run_all.mjs` 确认真实全绿（CJ 未改该文件）。
3. **集成收口**：完成 M01–M13 挂载并持锁重启 5280（含 PendingBadge/ShortcutOverlay、A124–A127/A143、`mediaRefs.js`、AQ 收口），再经 dev-board 复跑 `integration_acceptance.test.mjs` 得 `passed`，回填 `A174` 并将 `bug_fd36d9b0-c9d8-499f-84de-b0112f97e5e4` 置 `fixed` + `fix_info`。
4. **台账回写**：`PUT /api/acceptance/:key` 由 dev-board 自动回写 `docs/验收清单.md` 第 48 行（A135）、第 87 行（A174）与第 123 行（A210：`已验证（2026-12-30；run_c1e814c6-8201-45b9-92b0-a72b7452d61b）`），本会话未纳入提交，请 C 统一纳入并勿回滚；三份字段级 `change_log` 已由服务端写入（`cl_mya7cwo8_exha1f` / `cl_mya7cxen_wmk6oj` / A210 对应记录）。`AB-PLAN-104` 已置 `done`、`closure_gaps=[]`、`test_run_total=1 / test_passed_total=1`。
5. **回归守卫**：`asset-board/tests/gate_p0_recheck.test.mjs`（5212）已登记并关联 `AB-PLAN-104`，可在 C 集成后用于复核报告、最近 `test_run` 与验收状态/证据一致性；如 C 产生新的 AB-PLAN-68 passed run，请先更新 `reports/P0硬闸复跑-2026-12-30.md` 采集快照口径再复跑该守卫。

## 5. 交付与提交

- 报告：`reports/P0硬闸复跑-2026-12-30.md`；交接：`docs/交接-P2-CJ到C.md`；脚本：`asset-board/tests/gate_p0_recheck.test.mjs`（5212）。
- 脚本经 `POST /api/scripts`（`script_55822677-2f69-48c3-b567-1295e98a571c`）+ `POST /api/links`（`link_fba4d8ec-60f6-4844-8a0a-9cbea343c18e`）关联 `AB-PLAN-104`，经 dev-board 触发 `run_c1e814c6-8201-45b9-92b0-a72b7452d61b` **passed / exit=0**（875ms，38/0）。
- 仅 `git add` 本会话独占路径，commit message 内联带 `plan-104`：主提交 `0b469e6`（3 文件；首次提交曾误带入并行会话已暂存的文件，已立即 `reset --soft` 拆分并仅保留本会话 3 文件，其他会话工作区文件未改动）。
