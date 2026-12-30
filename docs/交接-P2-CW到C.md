# 交接 P2 · CW → C：发布 diff 令牌与共享互斥整改包（AB-PLAN-117 / AB-REQ-121 / A223 / AB-069）

> 会话 CW，2026-12-30 22:46–23:20（+08:00）。依据 `AGENTS.md` 第二/三/六/七/八节与自定义约束、`docs/并行开发分工-剩余合规与体验落地四会话-2026-12-30.md` §1、`reports/权限与写路径合规审计-2026-12-30.md` §2（CN-R3 / CN-R4）。
> 独占交付：`asset-board/server/src/core/diffToken.js`（新）、`asset-board/server/src/core/releaseLock.js`（新）、`asset-board/tests/release_atomicity.test.mjs`（新，5199）、`reports/发布原子性与互斥整改预演-2026-12-30.md`（新）、`docs/交接-P2-CW到C.md`（本文件）。
> 红线自查：**未修改 `publisher.js`、未修改 `routes/publish.js`**；未重启 5280/5180；未写真实游戏仓与真实项目库（临时项目 + 隔离 `ASSETBOARD_DATA_DIR` + 端口 5199）；未手工改 `test_run.status`；未直改 `.dev-board` 库；只 `git add` 本会话 5 个独占文件。

## 1. 开工与范围

- 开工经 `PUT /api/plans/plan_e1fb6041-7a18-49ba-abb7-ea24579f1bef` 将 `AB-PLAN-117` 由 `planning` 置为 `in_progress`（对应 `AB-REQ-121` / `A223` / Bug `AB-069` / `bug_6d2a50e7-2c16-4a0f-8cee-10bb74a019d7`）。
- 只读参照：`reports/权限与写路径合规审计-2026-12-30.md`（CN-R3/R4）、`asset-board/server/src/core/publisher.js`（`acquirePublishLock` / `releasePublishLock` / `publish` / `rollbackPublish`）、`routes/publish.js`（`/diff`、`/`、`/:id/rollback`）、`core/formatFingerprint.js`。
- 未新增需求/Bug：CN 审计已建 `[AB-069]`（`open`），本会话完成整改包与契约测试后按分工更新为 `fixed` + `fix_info`（如实写「整改包已验证 / 线上未挂载」）。

## 2. 交付物与结论

| 文件 | 说明 |
|---|---|
| `server/src/core/diffToken.js`（新） | CN-R3 一次性 diff 确认令牌：`dt1.<payload>.<sig>`，HMAC-SHA256 + `timingSafeEqual`；绑定项目 / 目标文件格式指纹（兼容 `formatFingerprint` 对象与 `describeFingerprint` 字符串）/ 逐字段变更规范化摘要 / scope / 短期 TTL（默认 5min、上限 15min）/ 一次性 `jti`。错误码：`diff_token_required / malformed / invalid / project_required / project_mismatch / expired / scope_mismatch / fingerprint_mismatch / summary_mismatch / replayed(409) / invalid_ttl / empty_diff`。校验失败不消耗令牌；成功消费后重放 409。零外部依赖。 |
| `server/src/core/releaseLock.js`（新） | CN-R4 共享互斥封装：`withReleaseLock(project, [opts], fn, [owner])` 复用 `publisher.acquirePublishLock / releasePublishLock / publishLockKey`；同步/Promise/抛错一律 `finally` 释放；冲突原样透传 `publish_conflict` 409 + `lock_key/lock(owner,started_at,scope)` 并补 `release_lock/release_operation/release_scope`；`runPublishLocked` / `runRollbackLocked` 便捷入口；`force/operator/action` 不进入锁 key、不改冲突判定、不改 rollback 语义。不新建锁表。 |
| `tests/release_atomicity.test.mjs`（新，5199） | 105 通过 / 0 失败；CW0 环境 1 项、CW1 令牌纯函数 30 项、CW2 锁契约 17 项、CW3 静态边界+服务初始化 11 项、CW4 真实 diff→令牌→两步发布 14 项、CW5 进程内 IPC 持锁/回滚冲突/force 13 项、CW6 第二循环与既有路由零回归 11 项、CW7 交付文档门禁 6 项、CW8 真仓零写入 2 项。 |
| `reports/发布原子性与互斥整改预演-2026-12-30.md`（新） | 设计、错误码表、测试矩阵、精确接线表、残余风险。 |
| `docs/交接-P2-CW到C.md`（本文件） | 接线步骤、登记/台账、口径边界、提交记录。 |

## 3. 给 C 的精确接线点（本会话未执行，勿把整改包当线上生效）

> 依据当前 `asset-board/server/src/routes/publish.js`（`/diff` 在 **151**、`POST /` 在 **213**、rollback 在 **242**）与 `core/publisher.js`（锁 583-632、`publish` 743-751 自持锁、`rollbackPublish` 933）。

### 3.1 导入（`routes/publish.js:7` 附近）

```js
import { createDiffToken, verifyDiffToken, DiffTokenError } from '../core/diffToken.js';
import { runRollbackLocked } from '../core/releaseLock.js';
```

### 3.2 `POST /api/publish/diff` 签发令牌（`routes/publish.js:151`）

- 在 `forDisplay(...)` 得出展示结果后，用**同一份带 `fingerprint` 的 `files`** 签发：

```js
r.post('/diff', (req, res) => withProject(req, res, (project, db) => {
  const scope = parseScope(req);
  const first = computePublishDiff(project, db, scope);
  res.setHeader('X-Diff-Cache', first.__cacheHit ? 'hit' : 'miss');
  const disp = forDisplay(computePublishDiff(project, db, scope), project);
  if (!disp.files.length) return disp; // 无待发布变更不签发
  const diff_token = createDiffToken({ project_id: project.id, files: disp.files, scope }, { ttlMs: 5 * 60 * 1000 });
  return { ...disp, diff_token, diff_expires_at: Date.now() + 5 * 60 * 1000 };
}));
```

- 要点：
  1. `files` 必须是 `forDisplay` 返回的（含 `path` / `fingerprint` / `changes`）；`diffToken.js` 会忽略 `fingerprint_desc/name/label/data` 等展示字段，与 publish 侧重算的 `computePublishDiff` 原始 files **只要指纹一致即摘要一致**（CW4 已实测 `/diff` 展示 files 可直接签发/校验）。
  2. `scope` 必须与客户端随后 `POST /api/publish` 的 `parseScope(req)` **完全一致**（`asset_ids/category/include_prob/include_config/allow_restore`），否则 `diff_token_scope_mismatch`。
  3. 可选：把 `GET /diff` 也签发（同一逻辑），但 `POST /diff` 至少必须返回 `diff_token`。
  4. 未传 `ASSETBOARD_DIFF_TOKEN_SECRET` 时密钥为进程级随机：单进程重启后旧令牌全部失效（安全默认，客户端重新 diff 即可）；如需多实例/重启不失效，配置共享环境变量。

### 3.3 `POST /api/publish` 强制校验令牌（`routes/publish.js:213-215`）

```js
r.post('/', (req, res) => withProject(req, res, (project, db) => {
  const scope = parseScope(req);
  // 1) 以当前 diff + 与 /diff 同口径的指纹重建校验输入（同步，不 await）
  const rawDiff = computePublishDiff(project, db, scope);
  const currentFiles = rawDiff.files.map((f) => fileDisplay(f, project)); // 与 /diff 同形（含 fingerprint）
  // 2) 强制校验一次性令牌；失败抛 DiffTokenError → 映射为可读 4xx
  let verified;
  try {
    verified = verifyDiffToken(req.body && req.body.diff_token, { project_id: project.id, files: currentFiles, scope });
  } catch (e) {
    if (e instanceof DiffTokenError) throw e; // withProject / 统一错误处理按 e.status / e.code 输出
    throw e;
  }
  // 3) 同一同步调用栈内立即 publish（publish 内部自持锁，不要再套 withReleaseLock！）
  const out = publish(project, db, scope);
  // ...原逻辑不变（job_id / forDisplay / 回归钩子）
}));
```

- 要点：
  1. **不要**把 `publish(...)` 包进 `withReleaseLock`：`publisher.js:745` 内部已 `acquirePublishLock`，再包会自冲突 409 `publish_conflict`（CW 实测复现）。
  2. `verifyDiffToken` 默认 `consume:true`：令牌在 publish 前即被消费；若 publish 随后因 409 冲突或异常失败，客户端需重新 `/diff` 拿新令牌（安全优先；如需「失败不烧令牌」见 §5 待决策）。
  3. `DiffTokenError` 含 `status`（400/409）与 `code`；请确认 `withProject`/全局错误中间件把 `e.status` 与 `e.code/e.detail` 透出（与现有 `rollback_conflict` / `publish_conflict` 映射一致）。
  4. 保留原有 `POST /api/publish` 的只读 blocked、发布锁、回归钩子逻辑；只读分类 blocked 变更不会进入 `files`，令牌仅覆盖可写文件。
  5. 如果 scope 里有 `asset_ids`，客户端发布时须原样回传同一组 `asset_ids`（顺序无关、去重等价，已规范化）。

### 3.4 `POST /api/publish/:id/rollback` 共享互斥（`routes/publish.js:242-250`）

```js
r.post('/:id/rollback', (req, res) => withProject(req, res, (project, db) => {
  const raw = req.body && req.body.force;
  const force = raw === true || raw === 'true' || raw === 1 || raw === '1';
  const operator = (req.body && req.body.operator) || 'rollback';
  try {
    return runRollbackLocked(project, { operator }, () =>
      rollbackPublish(project, db, req.params.id, { force }));
  } catch (e) {
    const status = Number(e && e.status);
    if (Number.isInteger(status) && status >= 400 && status <= 599) throw e; // 409 publish_conflict / rollback_conflict 交 withProject 映射
    return badRequest(res, [{ field: '', message: String(e.message || e) }]);
  }
}));
```

- 要点：
  1. `runRollbackLocked` 默认 owner=`operator`（缺省 'rollback'），锁 key 由 `normalizeReleaseScope({operator})` 得 `project|cat=|assets=|prob=1|cfg=1|restore=0`；**冲突判定按 project.id，scope 不同也互斥**（与 publish 同一把锁）。
  2. `rollbackPublish` 抛出的 `rollback_conflict`（默认漂移拒绝，`status=409`）与 `acquirePublishLock` 抛出的 `publish_conflict`（`status=409`）都带 `status=409` → 上面 `throw e` 后由 `withProject` 走既有 409 映射，响应结构（`code/conflicts/external_backup_dir/errors`）不变。
  3. `force` 只透传给 `rollbackPublish`，不进入锁 key、不绕过冲突校验（外部漂移仍需 `force=true` 才覆盖且先备份外部版本）。
  4. 反向互斥实测：持 rollback 锁期间 `POST /api/publish` 返回 409 `publish_conflict`（owner 透出持锁方）；持 publish 锁期间 rollback 包装返回 409 `publish_conflict`（CW5/CW6）。
  5. 可选增强（审计 CN-R3 另提）：rollback `force=true` 要求显式确认令牌 + `operator` 留痕；当前仅把 `operator` 记入锁 owner，如需强制 confirm 请另立需求。

### 3.5 接线后自检命令（供 C）

1. `node asset-board/tests/release_atomicity.test.mjs`（5199，应仍全绿；注意若接管了 `diff_token` 字段，C4 的 `POST /api/publish` 已带 `diff_token`，可直接兼容；若 C 改动响应结构，请同步更新脚本断言并登记新 test_run）。
2. `node asset-board/tests/publish_conflict_status.test.mjs`（5215）、`node asset-board/tests/rollback_status.test.mjs`（5289）、`node asset-board/tests/publish_impact.test.mjs` 回归既有发布/回滚/两步流程（若原脚本未携带 `diff_token`，C 强制校验后需按新契约补 token 步骤）。
3. 5280 活服务复验前先确认门禁互斥与低峰窗口（`AGENTS.md` 第一节），本会话未执行。

## 4. 测试与实测证据

- 本地直跑：`node asset-board/tests/release_atomicity.test.mjs` → `通过 105 / 失败 0（端口 5199）`，exit 0。
- 覆盖摘要（详见预演报告 §4）：CW0 环境 1 / CW1 令牌 30 / CW2 锁 17 / CW3 静态边界+服务初始化 11 / CW4 真实 diff+发布 14 / CW5 IPC 持锁+回滚 force 13 / CW6 反向互斥+既有路由 11 / CW7 交付文档门禁 6 / CW8 真仓零写入 2。
- 关键实测：持锁期间 `POST /api/publish` 409 且不建 job、回滚包装 409 且不写盘；源文件 LF/2sp→CRLF/4sp 漂移使旧令牌 `diff_token_fingerprint_mismatch`；草稿 55555→66666 使旧令牌 `diff_token_summary_mismatch`；失败校验不消耗、消费后重放 `diff_token_replayed` 409；`force=true` 回滚 `restored=1/force_override=true` 且源文件逐字节还原、指纹零漂移。
- 脚本 `POST /api/scripts`：`script_726804cb-9e04-4421-91f3-b3410f6fc526`（名称：CW 发布原子性与共享互斥契约测试（release_atomicity.test.mjs，5199）；`type=integration`，`timeout=240`，`retry_policy={}`）。
- 关联 `POST /api/links`：`link_a95a3fd9-52ec-44ea-88d8-49b6dd3aa10b`（`source_type=plan`，`source_id=plan_e1fb6041-7a18-49ba-abb7-ea24579f1bef`，`relation_type=verify`）。
- dev-board 触发 `POST /api/test-runs/run/script_726804cb-9e04-4421-91f3-b3410f6fc526`（`plan_id=plan_e1fb6041-7a18-49ba-abb7-ea24579f1bef`）：`run_8b0ee3f2-ebe3-43ee-8a17-bddf0031cc1e` → **status=passed / exit_code=0 / duration_ms=33233**，`env_fingerprint={os:win32-x64,node:v24.24.0,python:Python 3.13.7,git_head:72ba4b4a80e7c662cf1cb497cbd3103a3b31293a,git_dirty:true}`，输出 `release_atomicity.test.mjs: 通过 105 / 失败 0（端口 5199）`（日志 `.dev-board/logs/run_8b0ee3f2-ebe3-43ee-8a17-bddf0031cc1e.log`）。

## 5. 口径边界与待决策（交 C / 用户）

1. **整改包已验证 ≠ 线上已挂载**：`routes/publish.js` 未改，线上 `/api/publish` 目前仍不校验令牌、`/:id/rollback` 仍未加锁；本会话测试证明的是模块契约与「接线后可达行为」。请勿在总验收/交付清单写成线上已生效；C 完成 §3 接线并复跑后再更新状态。
2. **锁与消费表的进程内边界**：`publishLocks`（publisher）与 `usedTokens`（diffToken）均为进程内 Map；当前单机单进程部署满足需求。多实例/集群需换共享存储（Redis/SQLite 租约）与共享 `ASSETBOARD_DIFF_TOKEN_SECRET`；本会话未实现（非本轮范围）。
3. **令牌失败即烧**：按安全优先，`verifyDiffToken` 在 publish 前消费；publish 失败（409 冲突等）需重新 `/diff`。若 C/产品希望冲突重试不重拍 diff，可后续新增「非消费校验 + 成功后 consume」两步 API（功能改动，先录需求再实现）。
4. **`rollback force` 显式确认**：CN-R3 提到 rollback force 应带显式确认标记与 operator 记录；本次保留 `force` 语义并允许 `operator` 透传到锁 owner，未强加 confirm 令牌/change_log 字段（避免改 `publisher.js`）；需 C 决定是否另立需求。
5. **多文件指纹口径**：`/diff` 签发的 `files` 必须带真实 `fingerprint`（`fileDisplay` 路径）；若 C 用 `computePublishDiff` 原始 files 签发而未附指纹，会得 `fp=null`，与 publish 侧只读探测出的指纹不一致（400 `diff_token_fingerprint_mismatch`）。请统一用 `fileDisplay` / `probeFileFingerprint` 的指纹。
6. **`__query` 非枚举字段**：`parseScope(req)` 返回带非枚举 `__query`，`canonicalScope` 只取白名单字段，不影响令牌校验；无需特殊处理。

## 6. 提交与台账（真实记录，触发/提交后回填）

- 主提交：`9db74a1`（仅 `git add` 本会话 5 个独占文件：`asset-board/server/src/core/diffToken.js`、`asset-board/server/src/core/releaseLock.js`、`asset-board/tests/release_atomicity.test.mjs`、`reports/发布原子性与互斥整改预演-2026-12-30.md`、`docs/交接-P2-CW到C.md`；commit message 内联 `plan-117` / `AB-069` / `AB-PLAN-117` / `AB-REQ-121` / `A223`）；提交前 `git diff --cached --name-only` 确认仅本会话 5 文件（工作区其他文件为并发会话改动，未纳入）。
- 回填提交：本交接/报告回填 run_id `run_8b0ee3f2-ebe3-43ee-8a17-bddf0031cc1e`、script/link ID、commit `9db74a1` 与台账状态（`docs(handoff): CW 交接回填主提交哈希 9db74a1（plan-117 / AB-069）`）。
- dev-board 台账回填（REST，未直改库）：`AB-PLAN-117` → `done`（checklist 3 项 ☑，`config.test_cases` 3 条保留）；`A223` → `已验证（2026-12-30；run_8b0ee3f2-ebe3-43ee-8a17-bddf0031cc1e passed；AB-PLAN-117 / AB-REQ-121 / AB-069 fixed；整改包已验证 / 线上未挂载，接线点见 docs/交接-P2-CW到C.md §3；105 通过 / 0 失败，端口 5199）`；`[AB-069]` → `fixed` + `fix_info`（fix_date、commit=9db74a1、files、change、verify、plan_ref、scope_note：整改包已验证，routes/publish.js 未改、线上未挂载，待 C/BH 接线复验）。
