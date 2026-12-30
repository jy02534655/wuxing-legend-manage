# 交接 · 会话 BA → 会话 C（AB-PLAN-69：修复 AB-044 / AB-045 发布事务加固）

> 写入者：会话 BA（独占写 `asset-board/server/src/core/publisher.js`、新增 `asset-board/tests/publish_transaction_guard.test.mjs`、本文件、dev-board `AB-044`/`AB-045` 更新）
> 契约来源：`docs/并行开发分工-事务加固与终局治理四会话-2026-12-30.md` §1、`AGENTS.md` 第二/三/六/七节、`docs/验收清单.md` A175、`docs/需求台账.md` AB-REQ-73
> 更新时间：2026-12-30
> 红线自查：未改 `publish_fault_injection.test.mjs`、未重启 5280 活服务（PID 15356）、未写真实项目库与真实游戏仓、未改 `routes/publish.js` 或其他会话独占文件；仅通过 dev-board REST 登记脚本/关联/触发与更新台账。

## 1. 交付状态

| 编号 | 内容 | 状态 / 证据 |
|---|---|---|
| BA-1 | 失败原因留痕：`formatPublishError()` 将异常标准化写入 `publish_job.error`（覆盖预演失败、写盘/库事务失败、收尾 manifest/状态失败三处）；`Error`/字符串/普通对象/Windows `node:sqlite` 形态（`message` 空 + `errstr`/`code`/`errno`）均可读非空；失败不写 `change_log`、台账 `draft` 与 `source_hash` 不回写、无 `pending` 遗留 | 新测试 F1（ENOENT 源文件缺失）、F2（只读源文件 EPERM/EACCES）、BA-0 单元断言全绿 |
| BA-2 | 并发互斥与显式冲突：`publish()` 持有项目级进程内互斥锁（同项目一律互斥，锁记录带规范化的 `project.id + scope`：`asset_ids`/`category`/`include_prob`/`include_config`/`allow_restore`，用于冲突提示）；锁被占用时抛 `code='publish_conflict'` / `status=409` 的可读冲突错误（含持有者、开始时间、当前范围、等待提示），不写盘、不建 job、不写 `change_log`；`finally` 释放锁 | 新测试 F3（两次并发 setImmediate 仅一次写盘成功、仅 1 条 done、change_log 一一对应、仅 1 个新增备份目录）、F3-B（锁占用时明确冲突） |
| BA-3 | 回滚前外部漂移检测：`rollbackPublish(project, db, jobId, opts)` 逐文件比对当前源文件哈希（`after_hash` / `before_hash`）、存在性与 `describeFingerprint(detectFingerprint(text))` 与 manifest `fingerprint`；任一不一致或文件缺失即视为外部漂移：先**全量**检查（任一冲突整体不写盘），再把当前外部版本备份到 `.asset-board/file_backups/external_<时间戳>_<job后8位>/`（含 `manifest.json`，`kind='external_drift'`），默认抛 `code='rollback_conflict'` / `status=409`（含冲突项路径与原因、外部备份路径、`force=true` 重试提示）；`opts.force === true` 时先备份外部版本再回滚，回滚结果与 `change_log` 记录 `external_backup_dir`/`force_override`/`conflicts`；无漂移的正常回滚照常执行 | 新测试 F4（默认拒绝且外部版本未覆盖、备份文件逐字节=外部版本）、F4-B（force 先备份后回滚、源文件逐字节还原、指纹保持、blind diff=0）、F4-C（无漂移正常回滚不误报） |
| BA-4 | 新测试 `asset-board/tests/publish_transaction_guard.test.mjs`（5247）+ dev-board 登记/关联/test_run + 两 Bug `fixed` + 交接 + 提交 | 57 通过 / 0 失败（exit 0）；dev-board `run_801bae39-8b76-4e50-a380-1ac4baba1a27` passed；见 §2/§3 |

## 2. 真实测试结果（2026-12-30，按实际执行记录）

| 测试 | 命令 / 端口 | 真实结果 |
|---|---|---|
| 新回归 | `node asset-board/tests/publish_transaction_guard.test.mjs`（5247） | **通过 57 / 失败 0**，exit 0 |
| dev-board 触发 | `POST /api/test-runs/run/script_4d59d853-3791-4c60-9ebe-a79fd5e5b615` | 第 1 次 `run_527f80f4-4814-4487-9885-c2f261bb3f78` **failed/exit 1**（耗时 35.4s；脚本收尾阶段 `fetch` 报 `ECONNRESET`，临时服务关闭空闲 keep-alive 连接，非业务断言失败，F1～F4-B 均已通过，失败在 F4-C 草稿保存的 HTTP 调用）；给测试的 HTTP 辅助函数加瞬态连接重试后第 2 次 `run_801bae39-8b76-4e50-a380-1ac4baba1a27` **passed/exit 0**（耗时 37.4s） |
| 一致性 | `node asset-board/tests/consistency.test.mjs`（5292） | **通过 57 / 失败 0**，exit 0（含负向自检） |
| 回滚/换形 | `node asset-board/tests/rollback_status.test.mjs`（5289） | **通过 35 / 失败 0**，exit 0（5280 只读复验通过，不重启） |
| 集成前门禁 | `node asset-board/tests/integration_gate.test.mjs`（5277） | **硬检查通过 25 / 失败 0**；未完成项 9 条（均为 C/D/E/S 集成期与 5280 重启相关，非 BA 范围；报告被脚本重写至 `reports/集成前体检-2026-12-30.md`） |
| AV 故障注入（不改） | `node asset-board/tests/publish_fault_injection.test.mjs`（5253） | 当前 **通过 30 / 失败 4**（exit 1）——这是**断言口径尚未翻转**的结果：该脚本把「F1/F2 `error` 空串」「F3 两次均成功（无互斥）」「F4 回滚静默覆盖外部改动」作为**旧缺陷证据**断言。BA 修复后旧缺陷不再出现，故这些断言失败；F4 的真实失败输出为「回滚被拒绝：…外部版本已备份至 …force=true…」正是修复后的期望行为。BA 按分工未改该脚本，见 §4 |

## 3. dev-board 登记与执行记录

- 需求：`AB-REQ-73`（状态随计划闭环由派生状态体现）。
- 计划：`AB-PLAN-69` / `plan_a225ceab-9e94-4e3a-b913-996481c20972`（开工置 `in_progress`，交付后置 `done`）。
- 脚本登记：`POST /api/scripts` → `script_4d59d853-3791-4c60-9ebe-a79fd5e5b615`（`type=integration`，命令 `node "E:/游戏/我的传奇管理台/asset-board/tests/publish_transaction_guard.test.mjs"`，`gate=none`）。
- 计划关联：`POST /api/links` → `link_ffff8fda-8ee3-4db2-aa68-7ab39ff488f1`（`source_type=plan`、`relation_type=verify`）。
- 测试记录：`POST /api/test-runs/run/<scriptId>` → `run_801bae39-8b76-4e50-a380-1ac4baba1a27` **passed / exit_code=0**（首跑 failed 记录保留作历史，原因见 §2）。
- 触发前已查 dev-board `GET /api/test-runs` 无 `running/queued`，`.dev-board/runs.lock` 对应进程为空闲后触发；三次手工回归按顺序串行执行，未并发两个门禁。
- Bug 台账：`AB-044`（`bug_0c35ef15-9cd4-4613-a251-d33ea3215e9e`）、`AB-045`（`bug_4011031d-0bb9-4d31-89bd-7c723db6d66f`）更新为 `fixed` 并写 `fix_info`（含日期、涉及文件、验证命令与真实结果、commit 哈希、test_run id）。

## 4. 给 C 的集成提示与未完成项

1. **AV 脚本断言口径需翻转（BA 不能改，请 C 或后续会话处理）**：`asset-board/tests/publish_fault_injection.test.mjs` 当前 F1/F2/F3/F4 中 4 条断言仍校验「旧缺陷行为」（`error` 空串、无互斥双 done、F4 静默覆盖），修复后按设计判失败（当前 30 通过 / 4 失败）。请把这几条改为期望行为断言（`error` 非空可读、仅 1 次写盘或明确冲突、F4 默认拒绝+外部版本备份、显式 `force` 才回滚），并同步 `reports/发布故障演练-2026-12-30.md` §2 的结论口径；BA 的新测试 `publish_transaction_guard.test.mjs` 已覆盖期望行为，可作为改写参照。
2. **回滚 `force` 的 HTTP 暴露**：BA 独占写范围内 `rollbackPublish(project, db, jobId, opts)` 已支持 `opts.force=true`，但 `routes/publish.js`（非 BA 独占）的 `POST /api/publish/:id/rollback` 当前只传 `(project, db, id)` 且任何异常经 `badRequest` 返回 400。C 集成时建议：
   - route 透传 `req.body && req.body.force`；冲突错误（`e.code === 'rollback_conflict'` / `e.status === 409`）返回 409 并把 `e.conflicts`、`e.external_backup_dir` 放入响应的 `errors`/附加字段，方便前端展示「外部版本已备份到某路径，确认覆盖请再次提交 force」。
   - 前端回滚按钮遇 409 时展示冲突原因与备份路径，二次确认后才带 `force: true`。
3. **并发冲突的 HTTP 暴露**：`publish()` 冲突抛 `e.code='publish_conflict'` / `e.status=409`；`routes/publish.js` 经 `withProject` 的 catch 目前会把未捕获异常返回 500（message 为可读中文）。C 集成时建议按 `e.status` 映射 HTTP 409 并透出 `lock_key`/持有者信息，或在前端提示「已有发布在执行，请稍后重试」。
4. **锁的边界**：互斥锁是**进程内**、按 `project.id` 粒度（同项目不同 scope 也互斥，因不同 scope 可能命中同一源文件）；多进程/多实例同时写同一项目不受此锁保护，仍依赖「两个工具不得同时写同一文件」的归属红线与单活服务部署约定。锁只在 `publish()` 同步执行期间持有，不会跨请求残留；异常路径 `finally` 释放，测试已断言失败/冲突后锁清空。
5. **失败收尾语义**：`publishLocked` 的收尾阶段（写 `manifest.json` / 更新 done / 写 `change_log`）失败时，`publish_job` 记为 `failed` 并写可读 `error`，不伪造 `done`；此时源文件与库可能已写入（文件写盘 + 库事务已提交），请 C 在运维/前端提示里避免承诺「failed 一定零写入」，如需彻底回滚需按备份 `manifest.json` 走 `rollbackPublish` 且注意外部漂移检测。
6. **`rollbackPublish` 的回滚写入不是单事务**：冲突检测为回滚前的全量前置检查（任一文件漂移默认拒绝，避免部分文件被覆盖）；但通过检查后的逐文件恢复仍按既有逻辑执行，若恢复中途磁盘异常，可能留下部分文件已还原的状态——BA 未改变该既有事务边界，仅按需求补齐冲突检测与外部版本备份，请 C 在交付说明中如实保留该已知限制。
7. **外部版本备份目录**：位于 `<项目>/.asset-board/file_backups/external_<ISO时间戳>_<jobId后8位>/`，含 `manifest.json`（`kind='external_drift'`）；正常发布备份扫描已跳过该目录，不会被误当作发布备份。拒绝回滚与 `force` 回滚都会先留档外部版本（拒绝时留档一份、force 时再留档一份），便于审计。
8. **未完成/未验证**：未跑 `tests/run_all.mjs`（C 独占）；未验证 5280 活服务加载新代码（BA 被禁止重启 5280，需 C 持锁重启后复验发布/回滚接口在运行期生效）；未改 AV 脚本与本交接外的文档。

## 5. 提交

- 仅 `git add` 本会话独占路径：`asset-board/server/src/core/publisher.js`、`asset-board/tests/publish_transaction_guard.test.mjs`、`docs/交接-P2-BA到C.md`（dev-board 台账经 REST 更新，不在 git 工作区）。
- commit message 带 `plan-69` / `AB-044` / `AB-045`，提交哈希 **`9bcc1fb`**（3 文件，691 增 / 11 删），已回填两 Bug `fix_info`。
- dev-board 终态：`AB-044`/`AB-045` = `fixed` + `fix_info`；`AB-PLAN-69` = `done`（4 项 checklist 全部勾选，`closure_gaps` 为空）；`AB-REQ-73` 派生状态「已实现」。
