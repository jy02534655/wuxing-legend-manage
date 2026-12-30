# 交接-P2-R到C（会话 R · AB-PLAN-36 / A142）

> 写入者：会话 R（只写 `server/src/core/ownershipGuard.js`（新）、`server/src/routes/import.js`、`tests/ownership_guard.test.mjs`、`docs/交接-P2-R到C.md`）
> 未改动：`core/importers/index.js`、`docs/文件权威源归属.md`、`core/publisher.js`、`tests/run_all.mjs`、`web/**`、5280 活服务（未重启）。
> 承接：`AB-REQ-40` / `A142`；计划 `AB-PLAN-36`（`plan_9ec1a34f-724d-4027-bebf-2cb2d1aaebe3`，开工已置 `in_progress`）。

---

## 1. 交付摘要

| 任务 | 结果 | 产物 |
|---|---|---|
| R-1 归属与格式指纹体检 | **完成** | `server/src/core/ownershipGuard.js`（纯函数 + 只读文件读取） |
| R-2 双写与并发守卫 | **完成** | `server/src/routes/import.js`：`GET /api/import/preflight` + `POST /api/import?strict=1` |
| R-3 回归与交接 | **完成** | `tests/ownership_guard.test.mjs`（23 通过 / 0 失败）+ 本文件 |

### R-1 ownershipGuard.js

- `parseOwnershipDoc(docText)`：解析 `docs/文件权威源归属.md` 的**表格行**（文件路径取首列、指纹取含「 / 」+ 缩进/EOL/尾换行关键词的单元格），按章节号归组；**不硬编码归属清单**。
- `buildOwnershipReport({projectPath, docText, managedRelPaths})`：对已登记条目用 `detectFingerprint` 实测对比，输出四桶：
  - `registered`：已登记且指纹一致；
  - `unregistered`：文档已登记但无显式指纹（`original/items.json` 显式标「未登记（仅列实测）」）或管理范围内未登记文件；
  - `fingerprint_mismatch`：实测与登记不符；
  - `dual_write`：双写文件（`base_stat.json`，章节 2.3）。
- `deriveManagedRelPaths(projectPath)`：从 `importers.CATEGORIES` + 概率表/配置项派生 asset-board 管理的 JSON 源文件清单（单一来源，不另造清单）。
- `preflight({projectPath, docPath, locksDir})`：汇总归属体检 + `.dev-board/locks` 锁文件 + `tools/asset_manager` 5174 端口探测，输出 `conflicts`（unregistered / fingerprint_mismatch / lock / dual_write）。
- **零写入**：只读文档与源文件；不擅自改归属文档、不改源文件。

### R-2 routes/import.js

- 新增 `GET /api/import/preflight`（只读体检，需 `?project=`）。
- `POST /api/import?strict=1`：先体检，命中双写/锁冲突/未登记归属/指纹不符 → **409** + 每条冲突的 `type/paths/suggestion`，不执行导入。
- **默认非 strict**：保持既有 `snapshot()` 备份 + `importSources` 行为不变（E/K/L/H 既有脚本不倒退）。
- 归属文档与锁目录支持 `ASSETBOARD_DOC_PATH` / `ASSETBOARD_LOCKS_DIR` 环境变量覆盖（测试隔离）。

### R-3 tests/ownership_guard.test.mjs（端口 5283，被占自动顺延 5293/5294/5295）

覆盖：归属解析（含 `original/items.json` 无指纹）、双写识别、指纹一致/篡改不符、未登记项显式列出、preflight HTTP、持锁 strict 409、默认导入幂等、真实游戏仓零写入。**23 通过 / 0 失败，exit 0**。

---

## 2. dev-board 登记与测试记录

### 脚本登记（`POST /api/scripts`）与计划关联（`POST /api/links`，source=AB-PLAN-36）

| 脚本 | script_id | link_id | 命令 |
|---|---|---|---|
| 导入前安全体检与归属/双写守卫回归 | `script_a3f9f858-a402-42b5-a0cd-81b47c1c2dc2` | `link_fdee462e-1244-4a48-96a5-050cc2c9f408` | `node "E:/游戏/我的传奇管理台/asset-board/tests/ownership_guard.test.mjs"` |

### 经 dev-board 触发落地的 test_run

| 脚本 | test_run_id | status | exit_code | 结果 |
|---|---|---|---|---|
| `ownership_guard.test.mjs` | `run_22a4c591-5e40-433f-beb0-aef223e55aa0` | **passed** | 0 | 本地 23 通过 / 0 失败（端口 5293） |

> test_run 由 `POST /api/test-runs/run/:scriptId` 触发（plan_id 指向 `plan_9ec1a34f-724d-4027-bebf-2cb2d1aaebe3`），无 skipped / queued。

---

## 3. `original/items.json` 补登建议（**R 未改归属文档**，请 C/后续会话补登）

`docs/文件权威源归属.md` §2.5 已把 `original/items.json` 登记为「asset-board 独占 / ✅ 可写」，但**未登记格式指纹**；巡检 §6 与本守卫实测：

```
original/items.json：indent=2sp eol=LF trailingNewline=N bom=N
```

建议在 §2.5 该行补「格式指纹」列：`SPACE(2) / LF / 尾换行✗ / 无 BOM`（与 `original/monsters.json` 同为 LF 无尾换行）。补登后 `preflight` 的 `unregistered` 不再把它列为冲突。

---

## 4. 给 C 的集成提示

1. **run_all.mjs 建议断言**（R 未改，C 可并入）：
   - `GET /api/import/preflight` 返回 `ownership.{registered,unregistered,fingerprint_mismatch,dual_write}` 四桶；`unregistered` 显式含 `original/items.json`（note=未登记（仅列实测））。
   - `POST /api/import?strict=1` 在持 `.dev-board/locks/*.lock` 时返回 **409** 且 `errors` 含 `lock` + 路径 + 建议；默认 `POST /api/import` 仍成功并带 `backup`（snapshot）。
   - 篡改临时副本 `items/items.json` 换行后，preflight 的 `fingerprint_mismatch` 含该文件。
2. **5280 活服务**：R 未重启 5280；preflight 对活项目同样可用（只读）。
3. **AB-036 联动**：`consistency.test.mjs` 的「回滚后库 data 与源文件条目一致」断言在 L 的 plan-30 回滚换形修复后**口径已变**（回滚后台账为 `stats.*` 平铺形态，不再与嵌套源条目逐字节相等）——该断言需按 H 交接 §5.2 口径更新（回滚后 `stats.*` 平铺存在 + `/api/publish/diff` 为空），与 R 无关，未由 R 改动。

---

## 5. 未改动清单与边界

- 未改 `core/importers/index.js`、`docs/文件权威源归属.md`、`core/publisher.js`、`tests/run_all.mjs`、`web/**`。
- 未重启 5280 活服务；未写真实游戏仓（测试全部在临时副本）。
- 提交 message 带 `plan-36`；只 `git add` 本会话四个文件。
