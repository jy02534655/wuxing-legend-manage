# 交接 · 会话 CT → C（AB-PLAN-114 / AB-REQ-118 / A220 / AB-066）

> 会话：CT（合规缺口修复四会话之一）
> 计划：`AB-PLAN-114`（`plan_10b16bbc-4362-4331-addf-45a1b7c30cfd`）
> 需求 / 验收：`AB-REQ-118` / `A220`
> Bug：`AB-066`（`bug_3fbd11bf-d623-4241-b99e-0c76c341024d`）→ 已置 `fixed` + `fix_info`

## 做了什么

1. **收敛旧导入入口**（CN-R2）：`asset-board/server/src/routes/project.js` 的 `POST /api/projects/:id/import`
   由「直接 `snapshot + importSources + indexMedia`」改为**内部复用合规流程**：
   - 复用 `strict=1` preflight（`core/ownershipGuard.js` 的 `preflight`）；
   - 复用 BS `writeLock`（`core/writeLock.js` 的 `acquireWriteLock` / `acquireWriteLockAsync` / `releaseWriteLock`）；
   - 复用幂等键（`idempotencyKeyOf` / `beginIdempotent` / `completeIdempotent` / `abortIdempotent`）；
   - 项目仍按路径 `:id` 显式直取（多项目隔离语义不变）。
   - **未改 `routes/import.js`、`core/writeLock.js`、`core/saves.js`**。
2. **相邻备份写入口保护**（CT-2）：`asset-board/server/src/routes/backup.js`
   - `POST /api/backups/restore`：加 `backup:restore` 写锁 + **写前快照**（`snapshot(..., 'pre-restore')`），返回体带 `backup` 字段；
   - `POST /api/backups/import-json`：加 `backup:import-json` 写锁；保留既有 `confirm` / `schema_version` 400 校验语义。
   - **未改 `core/backup.js`、`core/saves.js`**。
3. **新增测试**：`asset-board/tests/legacy_import_guard.test.mjs`（端口 5202，隔离临时项目，只读真实游戏仓副本）。
4. **回归复跑**：`ownership_guard.test.mjs`（29/0）、`security_paging.test.mjs`（55/0）、`write_guard.test.mjs`（82/0，唯一失败为该脚本末尾硬编码 `PORT === 5229` 断言——因 5229 被占改用 5230 复跑，属脚本自身端口假设，非本次改动回归）。

## 关键结论

- 旧入口**不再绕过** strict / preflight / 写锁 / 项目隔离：写锁被占用 → 409 `write_conflict`；`strict=1` 命中冲突 → 409 且不导入、不新增备份；幂等键重放不再重复导入。
- 备份写入口 `restore` / `import-json` 纳入串行写锁，`restore` 另加写前快照，与既有 `saves restore` 口径一致。
- 真实 5280 未重启、未写真实库；测试全程隔离临时项目。

## 改动文件（CT 独占）

- `asset-board/server/src/routes/project.js`（旧导入入口收敛）
- `asset-board/server/src/routes/backup.js`（restore / import-json 写保护）
- `asset-board/tests/legacy_import_guard.test.mjs`（新增）
- `docs/交接-P2-CT到C.md`（本文件）

## 给 C 的集成提示

- `project.js` 与 `import.js` 的导入逻辑现已同口径，建议后续把 `project.js` 的 `/:id/import` 收敛为对 `import.js` 的薄转发（当前为内联复用，未引入循环依赖；如需统一可再抽公共函数，但不在 CT 独占范围）。
- `backup.js` 的写锁 scope 为 `backup:restore` / `backup:import-json`，与 `import` / `save:<name>` 互不冲突；如需与 `import` 共享同一把锁（防止「导入中恢复快照」交错），可在集成阶段统一 scope 口径。
- 前端 `ImportBackup.vue` 仍调 `POST /api/projects/:id/import`（body `{}`），行为不变，仅多了写锁/幂等壳；如需前端改用 `POST /api/import?project=...`，属前端契约改动，不在 CT 范围。

## 提交

- commit message 内联 `plan-114` / `AB-066`；只 `git add` 本会话独占路径（project.js / backup.js / legacy_import_guard.test.mjs / 交接文档）。提交哈希见 `git log`（message 带 plan-114 / AB-066）。
