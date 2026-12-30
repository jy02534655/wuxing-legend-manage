# 交接 · 性能 P0-1 索引 DDL 与领域/预览缓存会话 BE → 会话 C（AB-PLAN-73 / AB-REQ-77 / A179）

> 写入者：会话 BE（独占写 `server/src/core/db.js`、`server/src/core/domain.js`、`asset-board/tests/perf_index_domain.test.mjs`、`reports/性能优化-P0-1-2026-12-30.md`、本文件；另最小必要改动 `server/src/core/preview.js` 1 行委托与 `asset-board/tests/perf_budget.test.mjs` 适配迁移后索引）
> 契约来源：`docs/并行开发分工-缺陷清零与集成全绿四会话-2026-12-30.md` §1/§2/§6（BE）、`reports/性能基线与优化方案-2026-12-30.md` §4.2/§4.3/§4.5/§7 P0-1/P0-2
> 计划：AB-PLAN-73（`plan_db7dcbbc-3a68-4907-bb49-431b730f8317`）；需求：AB-REQ-77；验收：A179；关联 Bug：AB-061 / AB-055（均已 fixed）
> 更新时间：2026-12-30
> **未改动**：C 独占的 `routes/domain.js` 与 `server/src/index.js`、`tests/run_all.mjs`、web 前端；未重启 5280；真实游戏仓与真实 `.asset-board` 库零写入（测试/实验均为临时副本）。

## 1. 给 C 的整合说明（必读）

1. **本轮无需挂载新路由**，`/api/domain/*` 即刻受益：
   - `core/preview.js` 的 `existsRel()` 已改为调用 `core/domain.js` 的 `previewExistsCached(projectPath, rel)`（按父目录 readdir 索引 + mtime/size 校验 + 500ms 复检窗口 + 负缓存），`/api/domain/items` p95 从 0.50–0.60s 降到 **58.6–164.7ms**（不同负载），同族 monsters/sets/maps/npcs 全部进预算；字段口径与未缓存逐条一致（393 条目对拍）。
   - 缓存开关：`ASSETBOARD_DOMAIN_CACHE=off` 旁路全部缓存（对拍/排障）；`ASSETBOARD_PREVIEW_DIR_TTL_MS`（默认 500）调目录 mtime 复检窗口。
2. **5 条索引已随 `core/db.js` `PROJECT_SCHEMA` 自动迁移**：5280 仍运行旧构建（未重启），真实项目库尚未建这 5 条索引（我们未写真实库）；C/BH 在持锁重启 5280 后 `getDb()` 会在真实库首次打开时幂等补齐（一次性约 0.1–0.25s）。重启后请复测：
   - `GET /api/assets?category=original_item&limit=60` p95 应 ~3–10ms（旧 87–122ms/并发 360ms）；
   - `GET /api/domain/items?limit=60` p95 应 ≤250ms（旧 0.50–0.60s）。
3. **领域索引结果缓存 `domainView` 已就绪但按分工未接入 `routes/domain.js`**（该文件 C 独占，BE 未改）。当前 AB-055 已由预览探测缓存达标；若要让 items/monsters 热路径再降到 ~10–30ms，C 可在 `routes/domain.js` 的 5 个列表路由把构建调用包一层（字段口径不变，值即原 build 返回值）：
   ```js
   import { domainView } from '../core/domain.js';
   // 例：items
   const { entries, rRows, dRows } = domainView(project, db, 'items', { categories: ['original_item', 'item'] }, () => buildItemEntries(project, db));
   // 其余：monsters→['original_monster','monster']；sets→['equip_set','original_item']；maps→['map']；npcs→['npc']
   ```
   版本戳由 `asset(分类范围) COUNT/MAX(updated_at)/SUM(LENGTH(data))` + `media COUNT/MAX(created_at)` + `asset_relation COUNT/MAX(updated_at)` 组成：导入/保存草稿/发布/回滚/媒体重建后自动重建；另导出显式钩子 `invalidateAfterImport/Save/Publish/Rollback/MediaRebuild`（及 `invalidateDomainCache({projectId, projectPath, reason})`、`onDomainInvalidated(fn)`、`getDomainCacheStats()`）供各写路径调用（可选，自动版本戳已兜底）。**注意**：接入后 `domainView` 缓存值内嵌 `_data/_primary/_linked` 引用，勿在路由外部原地修改（当前路由只读）。
4. **需同步的测试期望（非 BE 引入，重要）**：会话 BG 已修复 AB-046（真实库 4 处任务 NPC 真缺失，`/api/validate` error 4→0，见 `reports/数据缺陷修复-2026-12-30.md`），但 `tests/domain.test.mjs` 与 `tests/consistency.test.mjs` 的 V9 仍期望 `error=4 dangling_ref`，因此当前分别 274/2、54/3（失败项全是 V9 validate 4→0）。请 C/BH 或测试归属会话把 V9 期望更新为当前真实数据（error=0）或改为可控夹具构造 dangling_ref 场景。BE 未改这两个测试。
5. **`tests/perf_budget.test.mjs`（AB+）已由 BE 适配**：迁移后其 EXPLAIN「before 缺陷」分支会因索引已存在而误报，现改为「已迁移→before 已走索引」断言并保留「未迁移老库」缺陷分支；同时移除了 AB-055/AB-061 waiver（两 Bug 已 fixed）。在整机被其它会话压满时该脚本仍可能因 p95 尖峰出现 domain/items 或 import/preflight 超预算（与 BE 变更无关），建议 BH 在安静窗口复跑并以其结果为准。

## 2. BE-1～BE-3 交付状态

| 任务 | 状态 | 文件 / 证据 |
|---|---|---|
| BE-1 5 条索引 DDL 幂等迁移 + EXPLAIN 切换 | **完成** | `server/src/core/db.js`；临时老库副本 5/5 新增、重复 `PROJECT_SCHEMA` 幂等；`EXPLAIN` 全部切入索引；SQL 52.7→0.26ms、HTTP assets:item:60 p50 2.8/p95 3.8ms（**AB-061 fixed**） |
| BE-2 领域索引 + 预览探测缓存 + 失效钩子 + 字段对拍 | **完成** | `server/src/core/domain.js`（新）；`core/preview.js` `existsRel` 委托；`/api/domain/items` p95 58.6ms（dev-board 164.7ms）≤250ms；5 类失效钩子+版本戳单测；缓存开/关 393 条目全字段对拍一致、resolvePreview 120 条对拍一致（**AB-055 fixed**） |
| BE-3 测试/Bug/交接/提交 | **完成** | `tests/perf_index_domain.test.mjs` 63/0 exit 0；dev-board 脚本/关联/test_run（§4）；AB-061/AB-055 fixed + fix_info；本文件；提交带 plan-73 / AB-061 / AB-055 |

## 3. 关键实测（6519 资产，5243 临时实例）

| 项 | 基线 | 修复后 | 说明 |
|---|---:|---:|---|
| SQL 分类分页 p50（OFFSET 0 / 300） | 52.7 / 48.7ms | **0.26 / 0.29ms**（dev-board 0.51/0.62ms） | `idx_asset_order`，EXPLAIN 无 TEMP B-TREE |
| HTTP `/api/assets?category=original_item&limit=60` p50/p95 | 57–71 / 87–122ms（并发 360） | **2.8 / 3.8ms**（dev-board 5.2/7.0ms） | AB-061 预算 200ms |
| `/api/domain/items` p50/p95 | 486.9 / 497.8ms（run1 540.7/602.6，并发 3051） | **50.2 / 58.6ms**（dev-board 133.6/164.7ms） | AB-055 预算 250ms |
| `/api/domain/monsters` p50/p95 | 57.4 / 89.9ms | 56.6 / 70.4ms（dev-board 81.3/110.2） | 预算 300ms |
| `/api/domain/sets` p50/p95 | 108.3 / 162.1ms | 64.3 / 77.2ms（dev-board 117.8/202.0） | 预算 300ms |
| `/api/domain/maps` p50/p95 | 39.5 / 67.4ms | 13.7 / 16.3ms（dev-board 19.0/35.3） | 预算 250ms |
| `/api/domain/npcs` p50/p95 | 11.0 / 12.1ms | 8.0 / 8.9ms（dev-board 11.8/14.6） | 预算 250ms |
| 对拍（缓存 vs `ASSETBOARD_DOMAIN_CACHE=off`） | — | 8 个 URL / 393 条目全字段+字节一致 | items / items?q=剑 / monsters / sets / maps / npcs / assets?category=original_item / search?q=木剑；resolvePreview 120 条一致 |
| 索引迁移 | 迁移前缺 5/5 | 迁移后 5/5；重复 exec 幂等 | 资产行数 6519 不变 |

## 4. 测试、登记与 dev-board 记录

- 新测试：`asset-board/tests/perf_index_domain.test.mjs`（默认端口 5243，`PERF_INDEX_DOMAIN_PORT` 可覆盖；夹具=真实库副本 + assets 只读目录联接；`TEST_PROJECT` 可覆盖；**不自动删除临时目录**——含目录联接，避免递归清理误触真实素材）。
- 本地：`node "E:/游戏/我的传奇管理台/asset-board/tests/perf_index_domain.test.mjs"` → **63 通过 / 0 失败，exit 0**（约 19–22s）。
- 脚本登记：`script_69ce82a2-ba92-4ab1-89b4-776ecf49c0e6`（type=integration，timeout=300，tags=[audit,integration]，client_request_id=`be-plan-73-perf-index-domain-2026-12-30`）。
- 计划关联：`link_465dd6fa-810a-4a41-8983-1274f0879632` → `plan_db7dcbbc-3a68-4907-bb49-431b730f8317`（relation_type=verify）。
- dev-board test_run：`run_f9872241-df22-4b92-b60b-8ba87159cec2` — **status=passed / exit_code=0 / 耗时 19529ms / 63 通过 0 失败**（触发前 running=0、queued=0，无排队/跳过）。
- 回归复跑（如实）：
  - `tests/security_paging.test.mjs`：**55 通过 / 0 失败**（本地输出通过；其 finally `rmSync` 清理含 junction 的临时目录在本沙箱触发删除保护提示，真实 assets 未受影响）。
  - `tests/domain.test.mjs`：**274 通过 / 2 失败**；`tests/consistency.test.mjs`：**54 通过 / 3 失败**——失败项全部为 V9 validate 期望 `error=4 dangling_ref`，实测 `error=0`，根因是会话 BG 已按 AB-PLAN-75/AB-046 在真实库修复 4 处任务 NPC 真缺失（`/api/validate` error 4→0，BG 报告与 commit `33504c6`、test_run passed）；与 BE 改动无关，需测试归属方更新期望（见 §1.4）。
  - `tests/perf_budget.test.mjs`（已适配）：索引迁移断言通过（`migrated=true`，before/after 均走索引）；一次高并发负载窗口出现 domain/items p95=393.7ms、import/preflight p95=2536.6ms 两项超预算（同窗口 5280 采样 domain/items 3482.7ms、validate 2810.7ms、diff 2854.3ms，整机被其它会话压满），非确定性回归；建议 BH 安静窗口复跑。
- 5280：未重启、未写真实库；5280 当前仍为旧构建（`/api/import/preflight`、`/api/publish/pending-count` 仍 404），重启后 5 条索引才会在真实库补齐。

## 5. Bug 闭环

| Bug | 状态 | fix_info 要点 |
|---|---|---|
| AB-061（`bug_4ee0fa18-541c-4613-8f9b-859fd534c535`） | **fixed** | `core/db.js` `PROJECT_SCHEMA` 增 5 条 `CREATE INDEX IF NOT EXISTS`；老库副本迁移 5/5、重复初始化幂等；EXPLAIN 分类分页/深翻页/全量排序走 `idx_asset_order` 无 TEMP B-TREE；SQL 52.7→0.26ms、HTTP p95 3.8–7.0ms；验证 `perf_index_domain.test.mjs` 63/0（dev-board run_f9872241… passed） |
| AB-055（`bug_9996632b-d96c-4de7-8ee9-1ace5eec09d9`） | **fixed** | 新增 `core/domain.js`（预览探测缓存 `previewExistsCached` + 领域视图缓存 `domainView` + 导入/保存/发布/回滚/媒体重建失效钩子/版本戳/旁路开关），`core/preview.js` `existsRel` 委托缓存探测；`/api/domain/items` p95 497.8→58.6ms（dev-board 164.7ms）≤250ms，同族全进预算；缓存vs未缓存 393 条目全字段对拍一致；钩子/失效单元验证；验证命令同上 |

## 6. 提交

- `git commit --only -- asset-board/server/src/core/db.js asset-board/server/src/core/domain.js asset-board/server/src/core/preview.js asset-board/tests/perf_index_domain.test.mjs asset-board/tests/perf_budget.test.mjs reports/性能优化-P0-1-2026-12-30.md docs/交接-P2-BE到C.md`，message 带 `plan-73` / `AB-061` / `AB-055`（不动其它会话工作区文件；提交哈希见交付说明与 Bug fix_info）。
