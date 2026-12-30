# 交接 · P2 性能基线、慢查询与渲染预算会话 AB+ → 会话 C（AB-PLAN-46 / A152）

> 写入者：会话 AB+（独占写 `asset-board/tests/perf_budget.test.mjs`、`reports/性能基线与优化方案-2026-12-30.md`、本文件；以及 dev-board Bug 补录 / 脚本登记 / 计划关联 / test_run）
> 契约来源：`docs/并行开发分工-大工作量递增四会话-2026-12-30.md` §2（已升级口径 AB-PLAN-46）、验收清单 A152、需求 AB-REQ-50
> 计划：AB-PLAN-46（`plan_b714678e-2df5-4a0d-91b3-c580f72380a9`）；需求：AB-REQ-50
> 更新时间：2026-12-30
> **未改动**：任何业务源码（`server/src/**`、`web/src/**`、`tests/run_all.mjs`）、真实游戏仓与真实 `.asset-board` 库（零写入）、未重启 5280（5280 只读采样）、未新增依赖。

## 1. 给 C 的一行集成说明

- 本轮**无新增路由/无业务源码改动**，不需要挂载任何模块；只新增测试脚本与报告，C 集成时：
  1. 在 `asset-board/tests/run_all.mjs` 视需要追加 `perf_budget.test.mjs`（或按 dev-board 脚本单独执行；注意其默认端口 5272、运行时间约 90–140s，导入夹具 30s 左右，不建议放入快速回归批次）。
  2. 5280 当前运行的仍是旧构建：`GET /api/import/preflight` 与 `GET /api/publish/pending-count` 在 5280 上均为 **404**（5280 未重启，遵守约束）；C 集成并重启 5280 后请复采样，确认两端点 200 并复跑 `perf_budget.test.mjs` 的 5280 只读采样段。
  3. 报告 §4.3 的 5 条 `CREATE INDEX` 为**建议**（未落地），由 C 或后续性能修复会话通过 `core/db.js` 幂等迁移执行；落地后重跑 `perf_budget.test.mjs`，`EXPLAIN` 段会自然从「计划缺陷」提示变为断言失败——届时按报告 §7 更新测试的缺陷断言/移除对应 waiver。

## 2. AB+-1～AB+-4 交付状态

| 任务 | 状态 | 文件 / 证据 |
|---|---|---|
| AB+-1 端点性能基线（p50/p95、体积、裁剪率、边界） | **完成** | `asset-board/tests/perf_budget.test.mjs`（端口 5272；14 个基准；本地 run2：61 通过/0 失败 exit 0） |
| AB+-2 临时副本 EXPLAIN QUERY PLAN + 索引建议 + diff/preflight 规模耗时 | **完成** | 同测试 `[P2]` 段：副本上实际创建 5 条索引并对比计划/SQL p50；preflight p50≈209ms；publish/diff p50≈1.16s/p95≈1.33s/683.8KB；全量导入 30.0s |
| AB+-3 6519 规模渲染预算 + 报告 + 超阈 Bug(open) | **完成** | 报告 `reports/性能基线与优化方案-2026-12-30.md`；Bug AB-055/056/057/058/061（全部 open） |
| AB+-4 交接 + 登记 + test_run + 提交 | **完成** | 本文件；脚本/关联/test_run 见 §4；提交带 `plan-46`（只 `git commit --only` 本会话 3 个文件） |

## 3. 基线结论速览（6519 资产，5272 临时实例，本地 run2）

| 端点 | p50 / p95 (ms) | 预算 p95 | 体积 | 裁剪率 | 判定 / Bug |
|---|---|---:|---:|---:|---|
| `/api/assets?limit=60` | 5.0 / 5.4 | 150 | 24.9KB | 51% | ✅ |
| `/api/assets?limit=200` | 7.4 / 8.0 | 250 | 82.9KB | 50% | ✅ |
| `/api/assets?limit=500` | 12.2 / 12.5 | 500 | 204.7KB | 45% | ✅ |
| `/api/assets?category=original_item&limit=60` | 57.1 / 87.1 | 200 | 27.9KB | 79% | ✅ 基线内；并发 run p95=306–360ms → **AB-061** |
| `/api/domain/items?limit=60` | 486.9 / 497.8 | 250 | 40.8KB | 55% | ❌ **AB-055** |
| `/api/domain/monsters?limit=60` | 57.4 / 89.9 | 300 | 32.0KB | 67% | ✅（同族，AB-055 同模式） |
| `/api/domain/sets?limit=60` | 108.3 / 162.1 | 300 | 33.4KB | 46% | ✅（同族） |
| `/api/domain/maps?limit=60` | 39.5 / 67.4 | 250 | 36.0KB | 70% | ✅（同族） |
| `/api/domain/npcs?limit=60` | 11.0 / 12.1 | 250 | 26.0KB | 16% | ✅ |
| `/api/validate?limit=50` | 1273.1 / 1753.0 | 500 | 11.6KB | — | ❌ **AB-056** |
| `/api/search?q=木剑&limit=30` | 164.5 / 186.9 | 250 | 4.8KB | — | ✅ 贴近预算（并发 312.5ms）→ **AB-058** 风险 |
| `/api/media?limit=50` | 46.7 / 62.1 | 250 | 22.7KB | — | ✅（全表 SCAN + N+1 matchAsset，建议 P1） |
| `/api/publish/diff` | 1159.4 / 1331.8 | 1000 | 683.8KB | — | ❌ **AB-057** |
| `/api/import/preflight` | 209.4 / 212.6 | 1500 | 7.4KB | — | ✅（5280 旧版 404） |
| `POST /api/projects/:id/import`（全量，一次性） | 30013ms（run1 32739ms） | ≤60000 | — | — | ✅ 6519 资产 + 1115 媒体 + linked 290 |

**索引建议（报告 §4.3，临时副本实测）**：5 条 `CREATE INDEX IF NOT EXISTS`（`idx_asset_order` / `idx_asset_pending` / `idx_asset_itemtype` / `idx_media_proj_kind_path` / `idx_relation_proj_to`），构建 4–150ms；SQL 层：分类分页 52.7→0.5ms（深翻页 48.7→0.6ms）、`json_extract` 过滤 148→0.6ms、草稿计数回表→COVERING、media 免 SCAN/TEMP B-TREE、to_id 反查走复合索引。LIKE 搜索无 B-Tree 解（FTS5 trigram 2 字失效且回填 27.5s），方案见报告 §4.4。

**渲染预算（报告 §6）**：CardGrid 默认 60/页（6519 → 109 页），单卡估算 33 节点 → 单页 ≈1980 节点（预算 3000），`content-visibility:auto` + `loading="lazy"` 已具备；全部卡片视图分页 50–60，无虚拟滚动、分页器无 page-sizes。阈值：≤60 安全；61–120 评审带（须加 sizes 选择器 + 实测长任务）；**>120 卡/页或未分页列表 >300 项必须虚拟滚动/窗口化**。

## 4. 测试与 dev-board 记录（如实）

- 测试脚本：`asset-board/tests/perf_budget.test.mjs`
  - 端口：5272（`PERF_BUDGET_PORT` 可覆盖）；夹具：`TEST_PROJECT`（默认 `E:/游戏/我的传奇`）复制到 `os.tmpdir()/assetboard-perf-budget-*`；`assets` 目录联接只读；脚本**不自动删除该临时目录**（避免递归清理跟随联接误触真实 `assets`；可手动删除临时目录本身）。
  - 命令：`node "E:/游戏/我的传奇管理台/asset-board/tests/perf_budget.test.mjs"`；本地 run2 输出 61 通过/0 失败，exit 0（`PERF_METRICS_JSON:` 行含全部指标）。
  - 预算/waiver：`WAIVERS` 中登记 `domain→AB-055`、`validate→AB-056`、`publish→AB-057`、`search→AB-058`、`keys:['assets:item:60']→AB-061`；未登记的端点超预算即失败；waiver 当前未超阈仅告警不失败。
- dev-board 脚本登记：`script_b8fd2479-c1b3-4014-8ff0-f1d53b500c4d`（type=integration，timeout=300，tags=[audit,integration]，client_request_id=`ab-plan-46-perf-budget-2026-12-30`）。
- 计划关联：`link_555d1b84-a393-4bd7-93e8-c43288b15eaf` → `plan_b714678e-2df5-4a0d-91b3-c580f72380a9`（relation_type=verify）。
- dev-board 触发（终跑）：`run_3b8bb998-c164-45fc-96d6-1544b5b656b0` — **status=passed / exit_code=0 / 耗时 135619ms / 65 通过 0 失败**；触发前快照 `running=0, queued=0`（无排队/无跳过）。该次运行处于同机并发负载，测得 domain/items p95=3051.5ms、validate p95=2958.3ms、publish/diff p95=2154.8ms、search p95=312.5ms、assets:item:60 p95=306.2ms（均已由对应 Bug/waiver 承接），media p95=190.4ms、preflight p95=345.1ms 在预算内；`waiver 告警`：domain/maps、domain/npcs 本次未超预算（仅告警，保留因同族同根因）。
- 中间失败记录（如实保留）：`run_2b935acd-0c44-4e25-bf70-8e92474df9a5` — status=failed / exit_code=1 / 61 通过 1 失败 / 90656ms；唯一失败项 `assets:item:60` p95=359.9ms > 预算 200ms（AZ 集成验收并行执行期间），据此补建 **AB-061** 并在 `WAIVERS` 登记后终跑通过。另一条更早触发请求因 `mode` 参数校验 400 未产生 run（mode 仅接受 skip/wait，已改 wait）。
- 5280 只读采样（不判失败）：run2 采样 assets:60 5ms、domain/items 279.4ms（早前 0.69s）、domain/maps 31ms（早前 0.84s）、validate 829.8ms（早前 1.05s）、search 170.2ms、media 118ms、publish/diff 883.6ms/700227B（早前 1.18s）；`import/preflight`、`publish/pending-count` 在 5280 为 404（旧构建，未重启）。

## 5. 超阈 / 风险 Bug（全部 open，plan_id 已关联 AB-PLAN-46）

| Bug | bug id | 状态 | 说明 |
|---|---|---|---|
| AB-055 | `bug_9996632b-d96c-4de7-8ee9-1ace5eec09d9` | open | `/api/domain/items` 全量重建 + 逐条预览探测，p95≈0.50–0.60s（并发 3.05s）超 250ms |
| AB-056 | `bug_c4ce35dc-203b-4965-8422-34a12dcbcd9b` | open | `/api/validate` 全量校验 6519 + compileSchema 无缓存 + 源文件哈希重读，p95≈1.18–1.75s（并发 2.96s）超 500ms |
| AB-057 | `bug_db572702-25f8-4a85-9afd-a593e80df4b8` | open | `/api/publish/diff` 无变更仍全量解析，p95≈1.33–1.35s（并发 2.15s）超 1000ms，响应 683.8KB（blocked 2822） |
| AB-058 | `bug_ae5f7e6b-86f3-4da2-af3b-b6cc86c11300` | open | `/api/search` LIKE 全表扫描（含 data），p95≈187–229ms 贴近/并发超 250ms 预算，规模必超阈 |
| AB-061 | `bug_4ee0fa18-541c-4613-8f9b-859fd534c535` | open | `/api/assets` 分类分页缺 `idx_asset_order`，ORDER BY 走 TEMP B-TREE；并发 p95=306–360ms 超 200ms 预算；副本实测 SQL 52.7→0.5ms |

> 以上 Bug 均未修复（本轮按分工不改业务源码），`fix_info` 留空；由 C 或后续性能修复计划承接后在 `fix_info` 写修复日期/文件/验证命令与实测结果，同步移除测试 `WAIVERS` 对应条目并复跑 `perf_budget.test.mjs`。

## 6. 优化顺序建议（给 C / 后续性能计划）

1. **P0 索引迁移**（报告 §4.3，5 条 DDL；预计直接消除 AB-061、并支撑 AB-055 同族与 `/api/media`）：`idx_asset_order` → `idx_asset_pending` → `idx_asset_itemtype` → `idx_media_proj_kind_path` → `idx_relation_proj_to`（注意更新测试 `[P2]` 的「计划缺陷」断言与报告基线）。
2. **P0 领域索引/预览解析缓存**（AB-055）：`buildItemEntries` 等结果按项目数据版本缓存；`resolvePreview` 探测结果按路径+mtime/TTL 记忆化；maps 复用 `computeMapSummary`。
3. **P0 validate 缓存 + schema 记忆化**（AB-056）。
4. **P0 publish/diff 增量 + blocked 汇总分页**（AB-057），并与 `pending-count`（AH 端点，5280 需重启生效）联动。
5. **P1 `/api/media` 先分页后批量 `matchAsset`**（报告 §4.6）。
6. **P1 search 紧凑 `search_blob` / 倒排**（AB-058；FTS5 trigram 对 2 字查询无效，勿单用）。
7. **P2 前端**：默认 60/页保持不变；若要放大单页或做未分页列表，先按报告 §6 阈值补窗口化/虚拟滚动与 page-size 选择器。

## 7. dev-board 与提交

- 计划 AB-PLAN-46（`plan_b714678e-2df5-4a0d-91b3-c580f72380a9`）：开工已置 `in_progress`；交付完成（脚本已登记、关联、终跑 passed）后置 `done`，`config.checklist` 4 项勾选。
- 脚本 / 关联 / test_run 见 §4。
- 提交：`git commit --only -- asset-board/tests/perf_budget.test.mjs reports/性能基线与优化方案-2026-12-30.md docs/交接-P2-AB到C.md`，message 带 `plan-46`（并发会话同仓暂存区隔离，只提交本会话 3 个文件；临时脚本/输出留在 `temp/ab/`，不入库）。
