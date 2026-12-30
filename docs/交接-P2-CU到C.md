# 交接 P2 · CU → C：CN-R6 只读分类服务端写拦截（AB-PLAN-115 / AB-REQ-119 / A221 / AB-067）

> 会话 CU，2026-12-30。依据 `docs/并行开发分工-合规缺口修复四会话-2026-12-30.md` §3、`reports/权限与写路径合规审计-2026-12-30.md` §2 CN-R6、`AGENTS.md` 第二/三/六/七/八节及自定义约束一～四。
> 独占交付：`asset-board/server/src/core/readOnlyGuard.js`（新）、`asset-board/server/src/routes/assets.js`、`asset-board/tests/read_only_guard.test.mjs`（新，5201）、`docs/交接-P2-CU到C.md`（本文件）。
> 红线自查：**未修改 `publisher.js`、未改前端契约、未维护第二份只读分类清单**；未改 `writeLock.js` / `import.js` / `configs.js` 等他人文件；未写真实项目库/真实游戏仓；未重启 5280/5180；未手工改 `test_run.status`；未直改 `.dev-board` 库（仅经 dev-board REST 更新计划/验收/Bug、登记脚本与关联、触发自身脚本）。

## 1. 开工与范围

- 开工经 `PUT /api/plans/plan_4f8a18ed-695d-4cf0-8862-4956151050cb` 将 `AB-PLAN-115` 由 `planning` 置为 `in_progress`（对应 `AB-REQ-119` / `A221` / Bug `AB-067`）。
- 本轮未新增需求/Bug：CN 审计已建 `[AB-067]`（`bug_4a7af3e1-fc7e-46c5-a26f-60092b723f88`，`open`），本会话按 Bug 先行流程修复验证后更新为 `fixed` + `fix_info`。

## 2. 修复内容

### 2.1 CN-R6：统一服务端只读守卫 `core/readOnlyGuard.js`（新）

- **唯一口径来源**：直接 import `publisher.js` 既有 `READONLY_BROWSE` / `READONLY_CATEGORIES`，导出 `READONLY_CATEGORY_REASON`（与 `routes/categories.js:44,119` 的 `.tres` 分支提示语一致），派生：
  - `readOnlyReasonOf(category)`：`READONLY_BROWSE[key] || (READONLY_CATEGORIES.includes(key) ? READONLY_CATEGORY_REASON : '')`，与 `routes/categories.js` 的 `read_only` / `read_only_reason` 公式同源同值；可写/空/未知分类返回空串。
  - `readOnlyCategoryKeys()`：由 `Object.keys(READONLY_BROWSE) ∪ READONLY_CATEGORIES` 实时派生（11 项：`codex, codex_group, dungeon, equip_set, monster, original_dialog_page, original_map, original_map_link, original_npc, original_safe_zone, teleport_profile`），**不维护第二份清单**。
  - `isReadOnlyCategory(category)`、`readOnlyRejection(category, opts)`（纯函数，返回 `{status:403, body:{success:false, code:'read_only_category', read_only_reason, errors:[{field:'category', message, read_only_reason}]}}`；可写分类返回 `null`）、`readOnlySkippedItem(asset)`（批量 `skipped` 条目，携带 `code / reason / read_only_reason`）。
- 未修改 `publisher.js`：仅只读引用其现有导出。

### 2.2 CN-R6：`routes/assets.js` 四类写入口前置守卫

| 路由 | 行为 |
|---|---|
| `POST /api/assets` | 取 `category` 后、查 `category_def`/schema 前调用 `readOnlyRejection`，只读分类返回 **403** + `code=read_only_category` + `read_only_reason` + 中文可读 `errors[0].message`；可写/未知分类原逻辑不变（未知仍 400）。 |
| `PUT /api/assets/:id` | 处理器入口先按 `(project_id,id)` 取分类并前置拒绝只读分类（在写锁/幂等/expected_hash 之前返回 403）；可写分类完整保留 BS 的 `writeLock`、幂等键、`expected_hash` / `If-Match`（陈旧仍 409 `stale_write`）与校验流程。 |
| `DELETE /api/assets/:id` | 找到资产后、引用影响/force 逻辑前拒绝只读分类（含 `force=1`）；可写分类删除语义不变。 |
| `POST /api/assets/batch` | 参数校验后预扫描 `ids` 中现存资产的分类：① **全部现存资产均为只读** → 整体 **403** + `code=read_only_category` + `read_only_reason` + `rejected[]` 逐项明细（不执行更新、不写 `change_log`、不重建关系）；② **混合批量**（可写+只读）→ 可写资产照常更新，只读资产进入既有 `skipped` 数组并带 `code/reason/read_only_reason`，响应附加 `read_only_rejected` 计数（不改变既有字段/前端契约）；③ 无只读时响应字段与旧版完全一致；仅不存在 id 仍 200 `skipped reason=不存在`。 |

## 3. 测试与实测证据

| 测试 | 命令 / 触发 | 结果 |
|---|---|---|
| 新增 CU 脚本（5201，隔离临时项目） | `node asset-board/tests/read_only_guard.test.mjs`（直接） | **通过 97 / 失败 0，exit 0** |
| dev-board 触发同一脚本 | `POST /api/test-runs/run/script_0fdda88f-9b0d-437e-be89-ea710dc746ef`（`plan_id=plan_4f8a18ed-695d-4cf0-8862-4956151050cb`） | `run_025424da-62e1-4742-ad34-70973e9964d0` → **passed / exit_code=0 / duration_ms=33945**，输出 `通过 97 / 失败 0` |
| 写锁回归 `write_guard.test.mjs` | `node asset-board/tests/write_guard.test.mjs` | **通过 83 / 失败 0，exit 0** |
| 安全分页回归 `security_paging.test.mjs` | `node asset-board/tests/security_paging.test.mjs` | **通过 55 / 失败 0，exit 0** |
| 一致性回归 `consistency.test.mjs` | `node asset-board/tests/consistency.test.mjs` | **通过 54 / 失败 3，exit 1**（如实记录：3 条失败均在 C2 validate 口径——脚本期望 `summary.error=4 / dangling_ref error=4`，实测 `{"total":51,"error":0,"warn":51,"by_code":{"missing_media":51}}`、`errors=[]`；失败段不经过 `routes/assets.js` / `readOnlyGuard.js`，属当前数据/并行改动下的既有断言漂移，非本会话改动引入；未修改该脚本或放宽断言，交 C 收口） |

- 新增脚本 `read_only_guard.test.mjs` 覆盖点：
  1. **纯函数/同源**：只读全集恰 11 项且与 `publisher.js READONLY_BROWSE ∪ READONLY_CATEGORIES` 实时派生一致；11 项 `readOnlyReasonOf` 与 publisher 原因逐项一致；可写/未知/空分类返回空原因；`readOnlyRejection` / `readOnlySkippedItem` 结构与中文提示；可写分类返回 `null`。
  2. **运行时同源**：临时项目导入后 `/api/categories/health` 的 `readonly_summary.total=11` 与 keys 和守卫一致，逐分类 `read_only=true` 且 `read_only_reason` 一致；`/api/categories/:key/editor` 逐项一致。
  3. **11 个只读分类逐项拦截**：每类取真实只读资产（临时副本），`POST`（403 + reason）、`PUT`（403 + reason）、`DELETE?force=1`（403 + reason）、`batch` 单只读（403 + reason + `rejected`）全部拒绝；每次尝试后资产 `data`/`updated_at` 逐字节不变、分类总数不变、新建 `biz_key` 未落库。
  4. **批量**：两只读分类混合整体 403 + 逐项 `rejected`；可写 `item` + 只读 `monster` 混合批量 → 200 `updated=1`、`read_only_rejected=1`、只读进 `skipped`（含 `read_only_reason` / 中文原因）、可写字段写入成功、只读资产不变。
  5. **可写零回归**：`item` POST 新建 200；PUT 正常保存、陈旧 `expected_hash` 409 `stale_write` 不覆盖、`Idempotency-Key` 重放不重复写；写锁占用时 PUT 409 `write_conflict`（`lock_key`/`lock.owner` 保留），释放后带当前 `expected_hash` 保存 200；批量更新成功且无 `read_only_rejected` 字段；DELETE 成功且 GET 404。
  6. **边界**：未知分类 POST 仍 400；不存在资产 PUT/DELETE 仍 404；批量仅不存在 id 仍 200 `skipped reason=不存在`；进程内写锁无残留。
- dev-board run 环境指纹：`{os:win32-x64,node:v24.24.0,python:Python 3.13.7,git_head:e83caac648095a8040c331c8e579ca0511723e07,git_dirty:true}`（运行期并行会话未提交改动存在，故 dirty=true）；日志 `.dev-board/logs/run_025424da-62e1-4742-ad34-70973e9964d0.log`。

## 4. 脚本登记 / 关联 / test_run / 台账（真实记录）

- 脚本登记 `POST /api/scripts`：`script_0fdda88f-9b0d-437e-be89-ea710dc746ef`（名称：CU 只读分类服务端写拦截守卫（read_only_guard.test.mjs，5201）；`type=integration`，`timeout=300`，`retry_policy={}`）。
- 计划关联 `POST /api/links`：`link_919cf607-42af-40d0-9788-0bd1e7e05f2c`（`source_type=plan`，`source_id=plan_4f8a18ed-695d-4cf0-8862-4956151050cb`，`relation_type=verify`）。
- dev-board 触发 `run_025424da-62e1-4742-ad34-70973e9964d0` → **passed / exit_code=0 / 33945ms / 97 通过 0 失败**。
- 台账更新（均经 dev-board REST，见 §6 回填记录）：`AB-PLAN-115` → `done`（checklist 3 项 ☑）；`A221` → 已验证（含 run_id / 计划 / Bug / 交接）；`[AB-067]` → `fixed` + `fix_info`（修复日期、涉及文件、验证命令与真实结果、提交哈希）。

## 5. 待决策项（交 C / 用户）

1. **`consistency.test.mjs` 3 条既有失败**：失败集中于 C2 validate 期望（4 条 npc_board/npc_guard `dangling_ref` error）与当前实测（`error=0 / warn=51 missing_media`）不一致；与只读守卫无关，需 C 在集成收口时确认是数据修复后的断言更新还是并行改动回归。本会话未改该脚本、未放宽断言、未把失败写成通过。
2. **响应状态码选择**：只读写入统一使用 **403** + `code=read_only_category` + `read_only_reason`（分工允许 400/403），前端既有只读分类隐藏写入口的逻辑未改；若 C 希望与 `configs.js` 的 400 统一，只需调整 `readOnlyGuard.js` 默认 status（当前均为 403）。
3. **批量混合语义**：为确保「只读分类所有草稿写入被明确拒绝」且不破坏批量前端契约，采用「全只读→403 整体拒绝；混合→只读进 `skipped` + 顶层 `read_only_rejected` 计数」。如 C 希望混合也整体 403，可在 `routes/assets.js` batch 预扫描处调整，但需同步评估前端批量结果展示。
4. **其他同类写入口**：本次仅按分工覆盖 `/api/assets` POST/PUT/DELETE/batch；`/api/configs/:key` 归 CS，`/api/prob-entries`、`/api/categories/:key` 等其余写入口见 CN-R5/R8 清单，未在本会话越权改动。

## 6. 提交与台账回填

- 主提交：`72ba4b4`（`feat(security): AB-067 只读分类服务端写拦截 readOnlyGuard + 5201 测试（AB-PLAN-115 / plan-115 / AB-REQ-119 / A221）`；仅 `git add` 本会话 4 个独占文件：`asset-board/server/src/core/readOnlyGuard.js`、`asset-board/server/src/routes/assets.js`、`asset-board/tests/read_only_guard.test.mjs`、`docs/交接-P2-CU到C.md`，`git show --stat` 确认 4 files changed / 483 insertions / 1 deletion，无混入并行会话文件）。
- 回填提交：本交接文档回填主提交哈希与台账状态（`docs(handoff): CU 交接回填主提交哈希 72ba4b4（plan-115 / AB-067）`）。
- dev-board 台账回填结果（真实记录，未直改库）：
  - `[AB-067]`（`bug_4a7af3e1-fc7e-46c5-a26f-60092b723f88`）→ **`fixed`**，`fix_info` 已写入 `fix_date=2026-12-30` / `commit=72ba4b4` / `plan_ref=AB-PLAN-115 / AB-REQ-119 / A221` / 涉及文件 / 改动摘要 / 验证命令与真实结果（含 `run_025424da-62e1-4742-ad34-70973e9964d0` passed 97/0，及 consistency 3 条既有失败如实记录）。
  - `AB-PLAN-115`（`plan_4f8a18ed-695d-4cf0-8862-4956151050cb`）→ **`done`**，`config.checklist` 3 项已置 ☑，测试门槛由 `run_025424da-62e1-4742-ad34-70973e9964d0`（passed）满足；脚本 `script_0fdda88f-9b0d-437e-be89-ea710dc746ef` 已登记并关联 `link_919cf607-42af-40d0-9788-0bd1e7e05f2c`（`source_type=plan`，`relation_type=verify`）。
  - `A221` → **已验证（2026-12-30；`run_025424da-62e1-4742-ad34-70973e9964d0` passed；AB-PLAN-115 / AB-REQ-119 / AB-067 fixed；11 只读全集 POST/PUT/DELETE/batch 均 403+read_only_reason，可写零回归；commit 72ba4b4；交接 docs/交接-P2-CU到C.md）**（dev-board 自动回写共享文件 `docs/验收清单.md`，按分工不随本会话提交，请 C 统一纳入）。
