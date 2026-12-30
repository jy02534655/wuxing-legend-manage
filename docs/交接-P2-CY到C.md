# 交接 P2 · CY → C：写锁覆盖矩阵与接线方案（AB-PLAN-119 / AB-REQ-123 / A225 / Bug AB-071）

> 会话 CY，2026-12-30 23:29–23:50（+08:00）。依据 `docs/并行开发分工-剩余合规与体验落地四会话-2026-12-30.md` §3、`reports/权限与写路径合规审计-2026-12-30.md` §2 CN-R5、`core/writeLock.js`（BS 定稿）。
> 独占交付：`server/src/core/writeScope.js`（新）、`asset-board/tests/write_scope_matrix.test.mjs`（新，5197）、`reports/写锁覆盖矩阵与接线方案-2026-12-30.md`（新）、`docs/交接-P2-CY到C.md`（本文件）。
> 红线自查：**未改 `core/writeLock.js` 与任何业务路由**；未重启 5280/5180（dev-board 5180 当时已停止，本会话启动它仅用于 REST 登记/触发）；未写真实项目库/游戏仓（隔离 `os.tmpdir()` + 5197）；未直改 `.dev-board` 库；未手工改 `test_run.status`；只 `git add` 本会话 4 个独占文件。

## 1. 开工与范围

- 开工经 `PUT /api/plans/plan_693bf72a-fa68-4580-b677-1f8824f6cbe4` 将 `AB-PLAN-119` 由 `planning` 置为 `in_progress`（对应 `AB-REQ-123` / `A225` / Bug `AB-071` / `bug_57b5050d-6375-4dd3-a767-691d4c0d4495`）。
- 只读参照：CN-R5 清单、`routes/{assets,configs,prob,probEntries,categories,backup,saves,media,search,project,import}.js`、`server/src/index.js`、`core/writeLock.js`、`routes/_ctx.js`。
- 未新增需求/Bug：沿用既有 `AB-REQ-123` / `A225` / `AB-071`。

## 2. 交付物

| 文件 | 说明 |
|---|---|
| `server/src/core/writeScope.js`（新） | `WRITE_SCOPE_REGISTRY`（15 项，冻结）、`WIRING` 三类标注、`GLOBAL_PROJECT`、`EXISTING_LOCKED_ENTRIES`（既有三入口基线）、`validateRegistry`、`resolveScope`、`scopeKeyOf`、`withScopedWriteLock`（async，透传 BS `withWriteLock`）、`acquireScopedWriteLock`/`releaseScopedWriteLock`（同步薄封装，适配同步 `withProject`）。每条含 level / lockScope / keyHint / idempotency / conflict(409, write_conflict) / conflictResponse / queue+timeout / source+routes(文件:行号) / mount / currentLock+evidence / wiring+wiringLabel+wiringNote。 |
| `asset-board/tests/write_scope_matrix.test.mjs`（新，5197） | CY1 结构 13 + CY2 真实源码逐行核对 5 + CY3 包装器契约 28 + CY4 隔离 5197 进程内服务既有三入口 HTTP 7 = **53 通过 / 0 失败**。 |
| `reports/写锁覆盖矩阵与接线方案-2026-12-30.md`（新） | 15 项矩阵、源码核对与 CN 审计行号漂移说明、三分类精确接线表、包装器语义、零回归证据、边界。 |
| `docs/交接-P2-CY到C.md`（本文件） | 交接步骤、登记与台账、提交记录。 |

## 3. 核心事实（实测可溯源）

- 注册表恰 **15 项**（CN-R5 的 14 条文字口径把 `configs` PUT/rollback 拆为 2 项 = 15）：`asset.create/asset.batch/asset.delete`、`config.update/config.rollback`、`prob.entry.create/prob.entries.mutate`、`category.update`、`backup.restore/backup.import`、`save.import/save.delete`、`media.index`、`search.reindex`、`project.ops`。
- 级别分布：资产级 2、项目级 10、全局级 3（`save.import`、`save.delete`、`project.ops`）。
- 接线分类：**可直接接线 5**（`prob.entry.create`、`prob.entries.mutate`、`category.update`、`media.index`、`search.reindex`）；**待 CS·CT·CU 移交 6**（`asset.create`、`asset.delete`、`config.update`、`config.rollback`、`backup.restore`、`backup.import`）；**待 C 定版 4**（`asset.batch`、`save.import`、`save.delete`、`project.ops`）。
- **源码行号已按当前真实路由修正**（CN 审计报告部分行号为旧版本）：`POST /api/assets` = `assets.js:238-263`、`POST /api/assets/batch` = `assets.js:150-217`、`DELETE /api/assets/:id` = `assets.js:367-398`、`prob` 新增条目 = `POST prob.js:48-73`、`prob-entries` = `PUT probEntries.js:8-24` / `DELETE :26-33`、`save.delete` 实际为 `DELETE /api/saves/:name`（`saves.js:174-183`）。测试 CY2 逐行校验 15 项 17 条路由声明行 + 挂载行 + currentLock 状态。
- **`backup.restore`/`backup.import` 当前已接线**：`backup.js:25`/`:48` 已用 `acquireWriteLock`（AB-PLAN-114 提交 `8b600b3`），409 在 `:27`/`:50`、释放 `:37`/`:63`；注册表 `currentLock='acquireWriteLock'` 如实记录，迁移时**替换而非叠加**。
- 包装器实测：同 scope 并发一成一败 409 `write_conflict`（带 `lock_key/lock/retry_after_ms`）；`fn` 抛错释放无泄漏；不同资产不阻塞；`config.update` 与 `config.rollback` 共用 `config` 锁互斥；`prob` 两类入口共用 `prob` 锁；`asset.batch`/`search.reindex` wait 模式 FIFO 排队且超时 409 `timed_out`；全局级 `save.import` 跨两个不同 project 互斥（`__global__|save`）；`asset.delete` 与 BS 既有 `PUT asset` 同键 `asset:<id>` 双向互斥；`acquireScopedWriteLock` 透传 `owner/ttlMs`；未知 scope/缺键/缺项目/缺 fn 均有可读错误码。
- 既有三入口零回归：隔离 5197 进程内服务（共享 BS 锁模块）实测 `PUT /api/assets/:id`、`POST /api/import`、`POST /api/saves/:name/restore` 持锁期间真实 HTTP 409 `write_conflict`，释放后分别恢复 404 既有语义；本地直跑 `write_guard.test.mjs` **83 / 0**。

## 4. 给 C 的精确接线点（本会话未执行，勿把接线包当线上生效）

> 统一导入：`import { withScopedWriteLock, acquireScopedWriteLock, releaseScopedWriteLock } from '../core/writeScope.js';`
> **同步 `withProject` 限制**：`_ctx.js:49-69` 的 `withProject` 不 await Promise，同步回调路由请用 `acquireScopedWriteLock` + `try/finally releaseScopedWriteLock`；`wait` scope（`asset.batch`、`search.reindex`）需改 async handler 用 `await withScopedWriteLock`。冲突异常由 `withProject` 的 `errorPayload` 透出 409 + `code/lock_key/lock`；需要 `retry_after_ms` 时在路由内 catch 后 `res.status(409).json(conflictPayload(e))`（与 `assets.js:279`、`import.js:68` 一致）。

### 4.1 可直接接线（5 项）

| scope | 文件:行号 | 一行包装写法 |
|---|---|---|
| `prob.entry.create` | `routes/prob.js:48` | `r.post('/:id/entries', (req, res) => withProject(req, res, (project, db) => { const l = acquireScopedWriteLock('prob.entry.create', project, { owner: 'POST /api/prob-tables/:id/entries' }); try { /* 原体 49-72 */ } finally { releaseScopedWriteLock(l); } }));` |
| `prob.entries.mutate` | `routes/probEntries.js:8`、`:26` | 两条路由同 scope：`const l = acquireScopedWriteLock('prob.entries.mutate', project, { owner: 'PUT /api/prob-entries/:id' }); try { /* 原体 */ } finally { releaseScopedWriteLock(l); }`（`:26` DELETE 同写法） |
| `category.update` | `routes/categories.js:123` | `const l = acquireScopedWriteLock('category.update', project, { owner: 'PUT /api/categories/:key' }); try { /* 原体 124-145 */ } finally { releaseScopedWriteLock(l); }` |
| `media.index` | `routes/media.js:117` | `r.post('/index', (req, res) => withProject(req, res, (project, db) => { const l = acquireScopedWriteLock('media.index', project, { owner: 'POST /api/media/index' }); try { return indexMedia(project, db); } finally { releaseScopedWriteLock(l); } }));` |
| `search.reindex` | `routes/search.js:137` | 单行路由改 async 块体：`await withScopedWriteLock('search.reindex', project, {}, () => rebuildSearchBlobs(db, project.id))`，catch 按 `e.status` 输出 409/500（保留 `withProject` 解析与响应形状）。 |

### 4.2 待 CS·CT·CU 移交（6 项，文件当前被 CS/CT/CU 独占）

| scope | 文件:行号 | 移交后写法 / 注意 |
|---|---|---|
| `asset.create` | `routes/assets.js:238` | `acquireScopedWriteLock('asset.create', project, { category, bizKey })` 包 INSERT；幂等键 `idempotencyKeyOf(req)`。 |
| `asset.delete` | `routes/assets.js:367` | `acquireScopedWriteLock('asset.delete', project, { id: req.params.id })`，与 PUT asset 同键互斥。 |
| `config.update` | `routes/configs.js:77` | `acquireScopedWriteLock('config.update', project, { owner: 'PUT /api/configs/:key' })`；保留 `:81-83` 系统键只读拒绝。 |
| `config.rollback` | `routes/configs.js:58` | `acquireScopedWriteLock('config.rollback', project, { owner: 'POST /api/configs/:key/rollback' })`；与 update 共用 `config` 锁。 |
| `backup.restore` | `routes/backup.js:17`（锁 `:25`） | 当前已 `acquireWriteLock('backup:restore')`；统一迁移时**替换** `:23-38` 为 `acquireScopedWriteLock('backup.restore', project, ...)` + `finally releaseScopedWriteLock`，勿叠加。 |
| `backup.import` | `routes/backup.js:42`（锁 `:48`） | 当前已 `acquireWriteLock('backup:import-json')`；统一迁移时**替换** `:46-64` 为 `acquireScopedWriteLock('backup.import', project, ...)` + `finally releaseScopedWriteLock`，勿叠加。 |

### 4.3 待 C 定版（4 项）

| scope | 文件:行号 | 需 C 决策 / 定版后写法 |
|---|---|---|
| `asset.batch` | `routes/assets.js:150` | 批量写是否强制幂等键、wait 排队超时（默认 5000ms）与前端幂等头对齐；且 `assets.js` 待 CS/CT/CU 移交。定版后改 async：`await withScopedWriteLock('asset.batch', project, { owner: 'POST /api/assets/batch' }, async () => { /* 原体 */ })`。 |
| `save.import` | `routes/saves.js:158` | 存档目录全局共享（CN-R12）：用全局级锁（`__global__|save`）还是先做项目隔离。定版后：`const l = acquireScopedWriteLock('save.import', project, { owner: 'POST /api/saves/import' }); try { /* 原体 */ } finally { releaseScopedWriteLock(l); }`。 |
| `save.delete` | `routes/saves.js:174` | 同 `save.import` 全局口径；实际路由为 `DELETE /api/saves/:name`。定版后同写法包 `:174`。 |
| `project.ops` | `routes/project.js:35`、`:48` | `POST /api/projects` 无 project 上下文；全局注册库锁键（`__global__|project`）与幂等键来源需 C 定版；且 `project.js` 待 CS/CT/CU 移交。定版后 `acquireScopedWriteLock('project.ops', null, { owner: 'POST /api/projects' })` / DELETE `:48` 同写法。 |

## 5. 测试与登记（真实记录）

| 项 | 值 |
|---|---|
| 脚本 | `asset-board/tests/write_scope_matrix.test.mjs`（5197） |
| 本地直跑 | **PASS=53 / FAIL=0** |
| dev-board 脚本 ID | `script_05aef8d0-0e7d-4a7b-a170-aadfe86a226f`（名称：CY 写锁覆盖矩阵（write_scope_matrix.test.mjs，5197）；unit；timeout 300） |
| 关联 | `link_8c6e0ab1-d8ba-49c9-bca0-a0fca4c9cb6f`（plan `AB-PLAN-119` → script，verify）；`link_08c25ab1-0b5c-46e1-b96e-097da037dc67`（bug `AB-071` → script，verify） |
| dev-board 触发 | `POST /api/test-runs/run/script_05aef8d0-0e7d-4a7b-a170-aadfe86a226f`（`plan_id=plan_693bf72a-fa68-4580-b677-1f8824f6cbe4`）→ `run_7783c03f-1b4a-4886-baa8-fdfedfc30619`：**passed / exit_code=0 / duration_ms=1077**，`env_fingerprint={os:win32-x64,node:v22.23.4,python:Python 3.13.14,git_head:bea2890...,git_dirty:true}`，输出 `PASS=53 FAIL=0`（日志 `.dev-board/logs/run_7783c03f-1b4a-4886-baa8-fdfedfc30619.log`） |
| 既有 BS 回归 | 本地直跑 `node asset-board/tests/write_guard.test.mjs` → **通过 83 / 失败 0**（端口 5229，未占 dev-board 门禁） |

## 6. 口径边界与待决策

1. **接线包已验证 ≠ 线上已挂载**：15 项中 13 项当前仍无锁、2 项为 CS/CT/CU 既有 `acquireWriteLock`；本会话未改任何业务路由，`AB-071` 不得写成线上已修复。
2. **`backup.*` 已由 AB-PLAN-114 接线**：本表纳入统一 scope 口径，C 迁移时替换现有锁代码而非叠加。
3. **同步 `withProject`**：推荐直接接线用同步 `acquireScopedWriteLock`；`wait` scope 需改 async handler；本会话未改 `_ctx.js`（归 C）。
4. **未验证项（如实）**：未对 5280 活服务做并发写探针（不重启/不写真实库）；未逐条实跑 15 条路由的真实业务写请求（源码逐行核对 + 隔离 5197 验证既有三入口 409 + 包装器契约）。
5. **待 C 定版 4 项**：`asset.batch` 排队/幂等策略、`save.import`/`save.delete` 全局锁 vs 项目隔离（CN-R12）、`project.ops` 全局注册库锁与幂等键来源。

## 7. 台账回填（REST，未直改库）

- `AB-PLAN-119` → `done`（checklist 3 项 ☑，`config.test_cases` 3 条保留）；`A225` → `已验证（2026-12-30；run_7783c03f-1b4a-4886-baa8-fdfedfc30619 passed；AB-PLAN-119 / AB-REQ-123 / AB-071；整改包已验证 / 线上接线待 C；53 通过 / 0 失败，端口 5197）`；`[AB-071]` → `fixed` + `fix_info`（fix_date=2026-12-30、commit=bea2890、files、change、verify、plan_ref、scope_note：整改包已验证，业务路由未改、线上未挂载，待 C 按交接 §4 接线复验）。

## 8. 提交记录

- 代码/测试主提交：`bea2890`（`asset-board/server/src/core/writeScope.js`、`asset-board/tests/write_scope_matrix.test.mjs`；commit message 带 `plan-119` / `AB-071` / `A225`）。
- 文档提交：`9a15f1a`（`reports/写锁覆盖矩阵与接线方案-2026-12-30.md`、`docs/交接-P2-CY到C.md`；commit message 带 `plan-119` / `AB-071` / `AB-PLAN-119` / `AB-REQ-123` / `A225`）。
- 回填提交：`docs(handoff): CY 交接回填主提交哈希 bea2890 与台账状态（plan-119 / AB-071）`（本文件 §5/§7/§8 回填）。
