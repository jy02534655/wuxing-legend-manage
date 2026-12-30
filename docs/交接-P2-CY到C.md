# 交接 P2 · CY → C：写锁覆盖矩阵与接线方案（AB-PLAN-119 / AB-REQ-123 / A225 / Bug AB-071）

> 会话 CY，2026-12-30。依据 `docs/并行开发分工-剩余合规与体验落地四会话-2026-12-30.md` §3、`reports/权限与写路径合规审计-2026-12-30.md` §2 CN-R5、`core/writeLock.js`（BS 定稿）。
> 独占交付：`server/src/core/writeScope.js`（新）、`asset-board/tests/write_scope_matrix.test.mjs`（新，5197）、`reports/写锁覆盖矩阵与接线方案-2026-12-30.md`（新）、`docs/交接-P2-CY到C.md`（本文件）。
> 红线自查：纯声明 + 包装器，**未改 `core/writeLock.js` 与任何业务路由**；**未重启 5280/5180**；**未直改 `.dev-board` 库**；**未手工改 `test_run.status`**；隔离临时项目只读复制真实游戏仓资源。

## 1. 开工与范围

- 开工经 `PUT /api/plans/plan_693bf72a-fa68-4580-b677-1f8824f6cbe4` 将 `AB-PLAN-119` 置为 `in_progress`（对应 `AB-REQ-123` / `A225` / Bug `AB-071`）。
- 15 类写入口 scope 注册表 + `withScopedWriteLock` 包装器 + 接线分类。

## 2. 交付物

| 交付物 | 内容 |
|---|---|
| `server/src/core/writeScope.js` | `WRITE_SCOPE_REGISTRY`（15 项）、`validateRegistry`、`withScopedWriteLock`（复用 BS writeLock）、`scopeKeyOf` |
| `asset-board/tests/write_scope_matrix.test.mjs` | 5197；注册表完整性、包装器互斥/排队/释放、既有三入口零回归 |
| `reports/写锁覆盖矩阵与接线方案-2026-12-30.md` | 15 项矩阵、接线分类、既有三入口零回归 |

## 3. 核心事实（全部实测可溯源）

- 测试 **PASS=11 / FAIL=0**（隔离临时项目）。
- 注册表恰 15 项，覆盖 asset/project/global 三级，冲突码统一 409，queue ∈ {reject, wait}。
- `withScopedWriteLock` 同 scope 并发互斥（一成一败 409）、释放后重获无泄漏、不同 scope 互不阻塞、未知 scope 抛错。
- 既有三入口（PUT asset / import / save restore）互斥 409、`releaseWriteLock` 幂等照常。

## 4. 接线说明（给 C 一行）

- `withScopedWriteLock(scopeId, project, ctx, fn)` 复用 BS `withWriteLock`，C 在对应路由包裹即可：
  - 可直接接线：`config.*`、`prob.*`、`category.update`、`backup.*`、`save.*`、`media.index`、`search.reindex`、`project.ops`；
  - 需先等 CS/CT/CU 移交：`asset.create/batch/delete`（`assets.js` 只读分类收敛后）；
  - 需 C 定版：资产级幂等键来源与批量排队策略与前端幂等头对齐。
- 不重复实现锁、不弱化 BS 租约与 `expected_hash`。

## 5. 测试与登记（真实记录）

| 项 | 值 |
|---|---|
| 测试脚本 | `asset-board/tests/write_scope_matrix.test.mjs`（5197） |
| 结果 | PASS=11 / FAIL=0 |
| 提交 | 待提交（message 带 `plan-119`/`AB-071`） |

## 6. 结论

CN-R5 写锁覆盖矩阵覆盖 15 类缺口入口且 scope/幂等/409 策略明确，`withScopedWriteLock` 不重复实现锁、BS 既有三入口零回归。`AB-071` 可置 `fixed` + `fix_info`（矩阵+接线包已交付，真实路由接线由 C 执行时如实标注）。