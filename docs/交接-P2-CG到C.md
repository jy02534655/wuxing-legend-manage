# 交接 · 会话 CG → 会话 C（AB-PLAN-101：修复 AB-063 发布/回滚冲突 HTTP 状态码映射）

> 写入者：会话 CG（独占写 `asset-board/server/src/routes/publish.js` 的回滚路由、`asset-board/server/src/routes/_ctx.js`、新增 `asset-board/tests/publish_conflict_status.test.mjs`、本文件）
> 契约来源：`docs/交接-P2-BA到C.md` §4.2/§4.3、`docs/并行开发分工-门禁阻断清零四会话-2026-12-30.md` §1/§5/§6、`AGENTS.md` 第二/三/六/七节、`docs/需求台账.md` AB-REQ-105、`docs/验收清单.md` A207
> 更新时间：2026-12-30
> 红线自查：未改 `core/publisher.js`；未放宽锁与漂移保护（拒绝条件、备份时机、force 语义全部沿用 BA 实现）；未重启 5280 活服务；未写真实项目库与真实游戏仓；未改 `run_all.mjs` 与其他会话测试脚本；仅经 dev-board REST 登记脚本/关联/触发与更新台账。

## 1. 交付状态

| 编号 | 内容 | 状态 / 证据 |
|---|---|---|
| CG-1a | `routes/_ctx.js` `withProject` catch：异常带数值 `err.status`（400–599）时按该状态码响应，并透出结构化字段 `code` / `lock_key` / `lock` / `conflicts` / `external_backup_dir` / `external_backup` / `job_id`（`errors[0].message` 保持原可读中文）；无 `err.status` 的异常保持原有 500 + 可读 message 不变。新增内部函数 `errorPayload(e)`（不导出）；`badRequest` 未改 | `publish_conflict`（`status=409/code=publish_conflict/lock_key/lock`）→ 409；`rollback_conflict`（`status=409/code=rollback_conflict/conflicts/external_backup_dir/...`）→ 409；新测试 C1/C2 断言 |
| CG-1b | `routes/publish.js` `POST /:id/rollback`：透传 `body.force`（`true / 'true' / 1 / '1'` 视为显式确认，其余为 false）给 BA 的 `rollbackPublish(project, db, id, { force })`；捕获后 `err.status` 为 400–599 的冲突错误原样重抛，交 `withProject` 映射 409（不再被 `badRequest` 吞成 400）；其余错误（如发布记录不存在）保持原有 400 + 可读信息 | 新测试 C2（409 + conflicts + external_backup_dir）、C3（force=true 200 + 二次外部备份 + restored + rolled_back）、C4（不存在记录仍 400 + 「发布记录不存在」） |
| CG-1c | `POST /api/publish`（`routes/publish.js:213` 起）行为核验：`publish()` 抛 `publish_conflict` 时原样冒泡到 `withProject` → 409 + `lock_key`/`lock`；不新建 `publish_job`、不写盘、不写 `change_log`（由 BA 的 `acquirePublishLock` 在写盘前拒绝，CG 未改该逻辑，仅映射状态码） | 新测试 C1（HTTP 409、`lock.owner=CG-holder`、job/change_log/源文件字节均零变化）；锁释放后同请求 200 发布成功（C2 前提） |
| CG-2 | 新增 `asset-board/tests/publish_conflict_status.test.mjs`（端口 5215，`os.tmpdir()` 独立临时项目 + 真实源副本 `original/items.json`，经子进程 IPC 在临时服务进程内真实持有/释放 publisher 互斥锁，不改 `publisher.js`）：C1 持锁发布 409 且不新建 job / 不写盘 / 不写 change_log；C2 外部漂移回滚 409 + 外部备份留存；C3 `force=true` 按 BA 语义先备份后回滚；C4 非冲突错误保持 400；CG5 真实库/真实游戏仓零写入核对 | 见 §2（手工 32 通过 / 0 失败，dev-board `run_56dacb49-a6f5-4243-a5ba-8450e4b82efc` passed / exit 0） |
| CG-3 | 回归复跑 + `docs/交接-P2-CG到C.md` + dev-board 脚本/关联/test_run + `AB-063` fixed + `fix_info` + 提交 | 见 §2/§3/§5；`AB-063` 无重复 Bug，计划关联沿用 `AB-PLAN-101` |

### 409 响应契约（实测）

- 发布互斥冲突 `POST /api/publish`：HTTP **409**，body = `{ success:false, code:"publish_conflict", errors:[{field:"", message:"发布冲突：…持有者=<owner>，开始于 <ISO>…请等待当前发布完成后再试"}], lock_key:"<projectId>|cat=…|assets=…|prob=…|cfg=…|restore=…", lock:{ key, lock_id, owner, started_at, project_id, scope:{asset_ids, category} } }`
- 回滚外部漂移 `POST /api/publish/:id/rollback`（不带/带 `force=false`）：HTTP **409**，body = `{ success:false, code:"rollback_conflict", errors:[{field:"", message:"回滚被拒绝：…冲突文件 N 项：<路径>（<原因>）。外部版本已备份至 <external_backup_dir>；确认覆盖外部改动后请显式传 force=true 重试回滚"}], conflicts:[{ path, kind:"hash_mismatch"|"fingerprint_mismatch"|"missing", reason, … }], external_backup_dir:"<项目相对路径>", external_backup:{ dir, abs_dir, manifest }, job_id:"<jobId>" }`
- 带 `{ "force": true }`（或 `"true"`/`1`）重试：HTTP **200**，`data` 为 BA `rollbackPublish` 原返回值（含 `restored`、`external_backup_dir`（再次留档的外部版本备份）、`force_override`、`conflicts`）。
- 非冲突错误（如 `POST /api/publish/pub_xxx/rollback` 记录不存在）：HTTP **400**，`errors[0].message="发布记录不存在：…"`（与修复前一致）。

## 2. 真实测试结果（2026-12-30，按实际执行记录）

| 测试 | 命令 / 端口 | 真实结果 |
|---|---|---|
| 新回归（手工） | `node asset-board/tests/publish_conflict_status.test.mjs`（5215） | **通过 32 / 失败 0**，exit 0 |
| 新回归（dev-board 官方触发） | `POST /api/test-runs/run/script_eed76bb7-4d3f-4403-93e4-d4d54d10ef5b` | `run_56dacb49-a6f5-4243-a5ba-8450e4b82efc` **passed / exit 0**（耗时 26.6s；触发前 `running=0/queued=0`） |
| 事务加固回归 | `node asset-board/tests/publish_transaction_guard.test.mjs`（5247） | **通过 57 / 失败 0**，exit 0 |
| AV 故障注入（不改） | `node asset-board/tests/publish_fault_injection.test.mjs`（5253） | **通过 30 / 失败 4**，exit 1 —— 与 BA 交接 §2 记录完全一致的既有基线：该脚本 4 条断言仍校验 AB-044/AB-045 修复前的旧缺陷（`error` 空串、无互斥双成功、回滚静默覆盖）；脚本直调 `publisher.js` 不走 HTTP 路由，CG 改动不影响其执行路径与结果，按分工未改该脚本 |
| 安全分页回归 | `node asset-board/tests/security_paging.test.mjs`（5290） | 第 1 次 exit 1：输出在断言阶段出现 `ECONNRESET`（`TCP.onStreamRead`，临时服务关闭空闲 keep-alive 连接的瞬态错误，非业务断言）；第 2、3 次 **通过 55 / 失败 0**，exit 0 |
| 端到端演练 | `node asset-board/tests/e2e_workflow_drill.test.mjs`（5232） | **通过 73 / 失败 1**，exit 1 —— 唯一失败为 `[S8]` 断言「回滚被拒（400，消息含「回滚被拒绝」…）」（脚本第 402–403 行写死 `res.status === 400`）；实际修复后已按 AB-063 返回 **409**（消息含「回滚被拒绝」、`external_` 路径与 `force=true` 提示，且现场观察 `external_*` 留档、源文件未被覆盖、后续恢复点步骤全部通过）。该脚本属会话 BP（`AB-PLAN-84`）独占，CG 未改，请 C/BP 将第 403 行改为 `[400, 409].includes(res.status)` 或 `res.status === 409`，并同步第 402 行文案 |
| SOAK 冒烟（只读核对结论，未改） | 比对 `soak_capacity.test.mjs` 断言 | BZ 脚本断言 `status >= 400` 且仅以 `status !== 409` 记风险项；修复后其「发布冲突/回滚漂移」观察值将变为 409，断言仍成立，风险项消失（未重跑，C 复验时确认） |

## 3. dev-board 登记与执行记录

- 需求：`AB-REQ-105`（派生状态随计划闭环体现）。
- 计划：`AB-PLAN-101` / `plan_33aa5f31-e3b6-4bfb-8d38-98c95442e9d8`（开工置 `in_progress`；交付后置 `done` 由 C 或后续闭环确认）。
- Bug：`AB-063` / `bug_6985cf4d-e2bc-4234-bad2-9590081ca472`（原 `plan_id` 已为 `plan_33aa5f31-…`，未重复建 Bug；交付置 `fixed` + `fix_info`）。
- 脚本登记：`POST /api/scripts` → `script_eed76bb7-4d3f-4403-93e4-d4d54d10ef5b`（`type=integration`，`command=node "E:/游戏/我的传奇管理台/asset-board/tests/publish_conflict_status.test.mjs"`，`gate=none`，`timeout=300`）。
- 计划关联：`POST /api/links` → `link_a7bfb17d-55de-4a38-8f2e-243cc9d5ba38`（`source_type=plan`、`source_id=plan_33aa5f31-e3b6-4bfb-8d38-98c95442e9d8`、`relation_type=verify`）。
- 测试记录：`run_56dacb49-a6f5-4243-a5ba-8450e4b82efc` **passed / exit_code=0**（`plan_id=plan_33aa5f31-…`）。
- 手工回归串行执行（未并发两个门禁），触发前 `GET /api/test-runs?status=running|queued` 均为 0。

## 4. 给 C 的集成提示与复验点（含 BH/前端）

1. **5280 活服务需持锁重启后复验**：CG 按红线未重启 5280，运行期 `publish_conflict → 409`、`rollback_conflict → 409` 仅在第 5215 临时服务验证；C 重启后可用同流程（持锁发布 → 看 409；源文件外部漂移 → 回滚看 409；`{"force":true}` → 200）复验运行期生效。
2. **前端回滚按钮需按 409 契约适配（BH/C，CG 未改 `web`）**：遇 409 时读取 `code==='rollback_conflict'`、`conflicts[].path/reason`、`external_backup_dir` 展示「外部版本已备份到 <路径>」，二次确认后再提交 `{ force: true }`；发布遇 409 时展示 `errors[0].message` 并告知「已有发布在执行，请稍后重试」（可读 `lock.owner`/`lock.started_at` 便于排查）。修复前前端若按 500/400 分支处理，需同步调整。
3. **`e2e_workflow_drill.test.mjs` 第 402–403 行断言过期**（会话 BP 独占脚本）：写死 `res.status === 400`，修复后应为 409（或 `[400, 409]`），当前 73 通过 / 1 失败；请 C/BP 更新后复跑闭环。
4. **`publish_fault_injection.test.mjs` 仍为 30 通过 / 4 失败**：原因同 BA 交接 §4.1（4 条断言校验旧缺陷），非 CG 范围；建议 C 按 BA 交接 §4.1 翻转口径后复跑。
5. **不改变既有语义的边界**：`withProject` 仅在异常带数值 `err.status`（400–599）时改状态码，其余仍 500；回滚路由仅在冲突错误（`err.status` 存在）时重抛，其余仍 400 + 原消息；`_ctx.js` `errorPayload` 不改变 `errors[0].message` 文本，不吞错误、不追加堆栈。
6. **进程内锁边界不变**：互斥锁仍是进程内、按 `project.id` 粒度，由 BA 实现；CG 未改 `publisher.js`，未放宽锁与漂移保护的任何条件（`force` 仅在 `opts.force === true || 'true'` 时生效，且仍先全量检查、先备份外部版本再回滚）。
7. **未完成/未验证**：未跑 `tests/run_all.mjs`（C 独占）；未跑 `soak_capacity.test.mjs`、`e2e_full_flow.test.mjs` 复跑；未验证 5280 运行期；未改前端与其他会话测试脚本。

## 5. 提交

- 仅提交本会话路径：`asset-board/server/src/routes/_ctx.js`（+25）、`asset-board/server/src/routes/publish.js`（仅 CG 的回滚路由 hunk，+10/-1；该文件中其他未提交改动属其他会话，未纳入本提交，随后由 plan-93 的 `b013a8a` 单独提交）、`asset-board/tests/publish_conflict_status.test.mjs`（+286）、`docs/交接-P2-CG到C.md`（+60）。
- commit message 带 `plan-101` / `AB-063` / `AB-REQ-105`，主提交哈希 **`f2a02f8`**（4 文件，381 增 / 1 删）；已回填 `AB-063.fix_info`。
- 说明：提交期间其他会话在共享 git 暂存区并发提交，曾短暂把 CG 暂存文件连带提交（`6833753`），该提交随后被 CJ 自行 amend 为 `0b469e6` 并排除 CG 文件；CG 最终以路径限定方式提交 `f2a02f8`，内容经 `git show --stat` 核对仅含上述 4 个文件。本交接后续回填哈希的文档提交不改变主提交内容。
