# 交接 · 会话 BS → 会话 C（AB-PLAN-87 / AB-REQ-91 / A193 · 写接口并发幂等与冲突防护）

> 写入者：会话 BS（独占写 `asset-board/server/src/core/writeLock.js`、`server/src/routes/assets.js`、`server/src/routes/import.js`、`server/src/routes/saves.js`、`asset-board/tests/write_guard.test.mjs`、本文件）。
> 契约来源：`docs/并行开发分工-集成编排与质量深化四会话-2026-12-30.md` §3（AB-PLAN-87）；`AGENTS.md` §2/§3/§6/§7/§8。
> 更新日期：2026-12-30。
> 红线自查：**未改 `core/publisher.js`**、未改前端契约/前端源码、未改 K 的 `bak_dir` 白名单与 R 的 preflight/strict 语义、未写真实项目库/真实游戏仓、未重启 5280。

---

## 1. 交付状态（BS-1 / BS-2 / BS-3）

| 任务 | 状态 | 文件 / 证据 | 说明 |
|---|---|---|---|
| BS-1 通用写锁与幂等工具 | **完成** | `asset-board/server/src/core/writeLock.js`（新） | 按 `project_id + scope` 的进程内互斥（key 格式 `projectId|scope`，记录 owner/started_at/expires_at/ttl_ms，冲突 409 `write_conflict` 带 lock_key/lock）；支持排队（`acquireWriteLockAsync` / `withWriteLock mode='wait'`，FIFO、超时 409 `timed_out=true` 不泄漏等待者）与租约过期自动回收（防死锁）；乐观并发校验（`assetVersionHash`=`sha256(source_hash + '\\n' + updated_at + '\\n' + data)`，兼容 `updated_at`、data 哈希、未改动资产 `source_hash`）；`nextUpdatedAt` 单调递增；幂等键内存有界 TTL 存储（默认 10 分钟，同键同载荷重放、同键异载荷 409 `idempotency_conflict`、执行中 409 `idempotency_in_progress`、失败 abort 可重试） |
| BS-2 三路由接线 | **完成** | `routes/assets.js`（PUT `/:id`）、`routes/import.js`（POST `/`）、`routes/saves.js`（POST `/:name/restore`） | **PUT 草稿**：`asset:<id>` 互斥 + 可选 `expected_hash`（body 或 `If-Match`/`X-Expected-Hash`）陈旧写 409 `stale_write` 不覆盖/不写日志 + 可选 `Idempotency-Key`；**导入**：`import` 互斥（默认显式 409，`?lock_mode=wait&lock_timeout_ms=` 可排队）+ 幂等键重放（`idempotent_replay:true`，不新增导入任务/快照）+ 保留 strict=1 preflight 409 形状；**存档恢复**：`save:<name>` 互斥 + 可选幂等键 + 写前快照（当前档存在但快照失败则 500 中止，不覆盖；`change_log` 记录 `pre_restore_backup`）+ 保留 `isSafeBackupDirName()` 白名单（非法 `bak_dir` 仍先 400）与 404 语义 |
| BS-3 测试 / 登记 / 交接 | **完成** | `asset-board/tests/write_guard.test.mjs`（新，端口 5229）；dev-board 脚本 `script_e63f5d14-e1a1-4984-b387-99a6e66fd345`、链接 `link_a1b98fb8-c645-4933-8dea-67b3417d939b`、test_run `run_cb7dc135-abbc-4ba2-80ff-3345b8911d57`（passed / exit 0 / 35.7s / 83 通过 0 失败）；计划 `AB-PLAN-87` 置 `done` checklist 3/3 | 详见 §4、§5 |

## 2. 路由契约与「正常请求零行为变化」边界

### 2.1 `PUT /api/assets/:id`（assets.js）
- 锁：`asset:<id>`，owner `PUT /api/assets/<id>`，ttl 30s，显式 409；`finally` 释放（含 400/404/校验失败/抛错路径）。
- 锁占用冲突响应（409）：
  `{ success:false, code:'write_conflict', errors:[{field:'',message}], lock_key, lock:{...owner/started_at/expires_at/scope...}, retry_after_ms }`。
- 乐观并发：请求可带 `expected_hash`（body）或 `If-Match` / `X-Expected-Hash` 头（去 `W/` 与引号）。接受值：规范版本哈希、当前 `updated_at`、当前 data 哈希（原文或 JSON 往返）、以及**未被草稿修改过**（`updated_at` 为空或等于 `created_at`）资产的当前 `source_hash`。不匹配（陈旧写）→ **409**：
  `{ success:false, code:'stale_write', errors:[{field:'expected_hash', message}], current_updated_at, current_source_hash, current_version }`，不覆盖任何字段、不写 `change_log`。
- 正常请求（无 `expected_hash`/无幂等键）响应结构、校验顺序与 400/404/409(改名级联/重名)语义不变；唯一差异是 `updated_at` 使用 `nextUpdatedAt(prev)` 严格递增（防同毫秒连续保存导致版本不可区分）。
- 可选幂等键（`Idempotency-Key`/`X-Idempotency-Key`/`body.idempotency_key`）：同键同载荷重放首次保存结果不再写库；同键异载荷 409 `idempotency_conflict`；失败请求 abort 后可重试。

### 2.2 `POST /api/import`（import.js）
- 锁：`import`，owner `POST /api/import`，ttl 10 分钟；默认显式 409 `write_conflict`（不执行导入/不产生新备份）；`?lock_mode=wait&lock_timeout_ms=` 时进程内排队，超时 409 `timed_out:true`。
- 幂等：`Idempotency-Key` / `X-Idempotency-Key` / `body.idempotency_key`；载荷指纹 = `{strict, categories}`（与键序无关）。首次成功返回既有 `{success:true,data:{...stats,media,backup}}`；同键同载荷重放返回 `data` + `idempotent_replay:true`（同一 `backup`，不新增 `publish_job` 导入记录）；同键异载荷 409 `idempotency_conflict`；执行中重复 409 `idempotency_in_progress`（或锁 409）。
- 保留 R 语义：`strict=1` 仍先 `preflight()`，命中归属/指纹/锁/双写冲突仍按原 409 结构（`errors[].field/paths/message` + `data.conflicts/ownership`）返回且不执行导入；普通导入仍 `snapshot(pre-import)` + `importSources` + `indexMedia`。无幂等键正常请求响应与旧版一致。

### 2.3 `POST /api/saves/:name/restore`（saves.js）
- 校验顺序：非法存档名（400）→ 缺 `bak_dir`（400）→ **`isSafeBackupDirName()` 白名单（400，先于锁/幂等）** → 取锁 `save:<name>`（409 `write_conflict`）→ 幂等键（重放/冲突）→ `readSaveBackup` 不存在（404）/非 JSON/缺 `save_version`（400）→ 写前快照 `backupSave()` → `writeSaveAtomic()` → `logChange`。
- 写前快照：保留原 `backupSave`（同目录 `.bak` + `.asset-board/file_backups/saves_<timestamp>/`）；若当前档存在但快照返回 null → 500 `{field:'snapshot'}` 中止，不覆盖；`change_log` 的 restore 记录新增 `pre_restore_backup` 路径字段（响应体保持 `{success,restored,bak_dir}` 不变）。
- 幂等键可选，同键同载荷重放直接返回首次 `{success,restored,bak_dir}` 且不重复写盘/不重复备份；同键异载荷 409 `idempotency_conflict`。

### 2.4 已知边界（给 C 的如实说明）
1. **进程内锁**：`writeLock.js` 与 BA 的 `publisher.js` 锁都是单进程内存互斥；多进程/多实例并发写同一项目仍依赖单活服务部署约定（与 BA 交接 §4.4 同口径）。
2. **与发布锁相互独立**：按红线未改 `publisher.js`；`writeLock.js` 的 scope（`asset:<id>`/`import`/`save:<name>`）与 publisher 的项目级发布锁是两套锁，草稿 PUT / 导入 / 存档恢复不会查询 publisher 的 `getActivePublishLocks()`。若 C 希望「发布进行中禁止草稿写/导入」，可在 `routes/assets.js`/`routes/import.js` 增加一行 `getActivePublishLocks(project.id)` 检查（不改 publisher.js），或后续统一到 writeLock；本期按分工保持独立并记录边界。
3. **幂等存储为内存态**：TTL 默认 10 分钟、有界（500 条，超限淘汰最旧），进程重启后清空；幂等键值长度 >200 时按 sha256 归一化。跨重启的幂等保证不在本会话范围。
4. **`expected_hash` 语义**：对外主推「规范版本哈希」或当前 `updated_at`；未改动资产可直接用 `source_hash`，一旦草稿修改过，旧 `source_hash` 一律视为陈旧（防旧草稿覆盖）。未改 GET 响应字段（不改前端契约），前端可继续不传；如需启用乐观锁，可把 GET 详情中的 `updated_at` 回传为 `expected_hash` 或 `If-Match`。
5. **`updated_at` 单调递增**：正常 PUT 的 `updated_at` 现在保证严格大于旧值/`created_at`，响应字段语义不变，便于版本区分。
6. **存档恢复快照命名**沿用 K 的 `saves_<ISO时间戳>`（毫秒级）；同毫秒极端连续恢复可能复用同一备份目录名（既有 `backupSave` 行为，未改 `saveFile.js`），锁只保证同存档串行。

## 3. dev-board 登记与证据

| 项目 | 值 |
|---|---|
| 计划 | `AB-PLAN-87`（`plan_562a4c16-6886-49b4-b61d-1b973d983d9b`）：`in_progress` → 测试通过后 `done`，checklist 3/3 勾选 |
| 脚本登记 | `script_e63f5d14-e1a1-4984-b387-99a6e66fd345`（`type=integration`、`gate=none`、`timeout=300`、`tags=[integration,e2e]`；命令 `node "E:/游戏/我的传奇管理台/asset-board/tests/write_guard.test.mjs"`；`client_request_id=ab-plan-87-write-guard-script-v1`） |
| 计划关联 | `link_a1b98fb8-c645-4933-8dea-67b3417d939b`（`source_type=plan`、`source_id=plan_562a4c16-6886-49b4-b61d-1b973d983d9b`、`relation_type=verify`） |
| test_run | **`run_cb7dc135-abbc-4ba2-80ff-3345b8911d57`** — `status=passed`、`exit_code=0`、`duration_ms=35698`，**83 通过 / 0 失败**；触发前 `/api/health` running=0/queued=0（无排队/跳过） |
| 本地直接运行 | `node asset-board/tests/write_guard.test.mjs` → **通过 82 / 失败 0**，exit 0，约 39.7s（脚本后加固 1 条断言后 dev-board 复跑为 83/0） |

## 4. 回归复跑结果（真实结果，如实记录）

| 脚本 | 结果 | 说明 |
|---|---|---|
| `tests/security_paging.test.mjs`（5290） | **通过 55 / 失败 0** | AB-034/AB-035 路径穿越与分页边界全过；收尾清理阶段受沙箱对目录联接删除的保护提示，断言均已执行完成，真实游戏仓 `assets` 13 项完好 |
| `tests/ownership_guard.test.mjs`（5293） | **通过 23 / 失败 0** | R 的 preflight/strict=1 锁冲突 409、非 strict 兼容导入、真实 items.json 只读核对全过 |
| `tests/consistency.test.mjs`（5292） | **通过 54 / 失败 3** | 3 条失败均为**基线数据期望漂移**：脚本仍断言 `validate summary.error = 4`（4 条 quest dangling_ref），但当前 `resources/data` 导入后实测 `summary.error=0`、issue 总数 51（全部 missing_media，无 dangling_ref）——与 AB-046 任务 NPC 引用修复后的现状一致，**非 BS 改动回归**（BS 未改校验/导入数据口径；validateCache 返回与未缓存实现逐条一致已由功能测试覆盖）。请 C 或 BG 按修复后口径更新该脚本基线期望；本会话未改该脚本（非独占文件）。 |
| dev-board 触发回归 | **受阻（环境）** | 经 dev-board 触发 `security_paging` 时其子进程 `node src/index.js` 在启动阶段报 `Assertion failed: ncrypto::CSPRNG(nullptr, 0)`（Node 启动即失败，连续 3 次），非脚本断言/业务代码问题；随后改用本机直接运行上述三条脚本完成复跑，结果见上表。`write_guard.test.mjs` 经 dev-board 触发正常 passed（见 §3）。 |

## 5. 本会话提交

- 仅 `git add` 本会话独占 6 路径：`asset-board/server/src/core/writeLock.js`、`asset-board/server/src/routes/assets.js`、`asset-board/server/src/routes/import.js`、`asset-board/server/src/routes/saves.js`、`asset-board/tests/write_guard.test.mjs`、`docs/交接-P2-BS到C.md`。
- commit message 内联带 `plan-87` / `AB-REQ-91` / `A193`、改动摘要与验证命令/结果、`run_cb7dc135-abbc-4ba2-80ff-3345b8911d57`。
- 未改 `core/publisher.js`、未改前端、未重启 5280、未写真实项目库/真实游戏仓；未 push 远端。
- 备注：工作区存在并行会话未提交改动（如 BF 的 validate/publish 相关文件），提交按路径白名单隔离，未夹带。
