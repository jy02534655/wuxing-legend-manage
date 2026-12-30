# 交接 · 会话 BK → 会话 C（AB-PLAN-79：性能 P1-2 `/api/search` 紧凑 `search_blob` 索引）

> 写入者：会话 BK（独占写 `asset-board/server/src/core/searchIndex.js`（新）、`asset-board/server/src/routes/search.js`、`asset-board/server/src/core/db.js`（BE 已移交）、`asset-board/tests/search_index.test.mjs`（新）、`reports/搜索性能优化-2026-12-30.md`、本文件；dev-board `AB-058` 更新、脚本/关联/test_run 登记）  
> 契约：`docs/并行开发分工-依赖锁与遗留缺陷四会话-2026-12-30.md` §3、`AGENTS.md` 第二/三/五/六/七/八节  
> 计划：**AB-PLAN-79**（`plan_2d833f2f-cad1-4fb6-9b29-38a8f4b6c471`）｜需求：**AB-REQ-83**｜验收：**A185**｜关联 Bug：**AB-058**（`bug_ae5f7e6b-86f3-4da2-af3b-b6cc86c11300`）  
> 更新时间：2026-12-30  
> 红线自查：**未写真实游戏仓源文件与真实 `.asset-board` 库**；全部测试/实验在临时项目副本（真实库副本 + `resources/data` 副本 + `assets` 只读目录联接）；**未把 FTS5 trigram 当唯一索引（本方案未使用 FTS5）**；未改其他会话独占文件（`routes/p2Search.js`、`core/importers/**`、`routes/assets.js`、`core/publisher.js`、`core/relations.js`、`core/backup.js`、`tests/run_all.mjs` 等均未动）；仅 `git add` 本会话独占路径，未 push 远端。

## 1. 交付与结果

| 编号 | 任务 | 结果 / 证据 |
|---|---|---|
| BK-1 | 紧凑 `search_blob` 设计与迁移 | **完成**。`core/searchIndex.js` 新增：从 `name / biz_key / search_text` + `data` 递归叶子值生成紧凑文本（去键名/去结构，去重，`\n` 连接）；`ensureSearchBlob` 幂等补列/刷新触发器/回填/建索引；`rebuildSearchBlobs` 幂等重索引。`core/db.js` 接入 `search_blob` 列、`ensureSearchBlob(db)`、`PRAGMA cache_size=-16384` + `mmap_size=268435456`。老库副本补列回填 15143 行、重复调用 `addedColumn=false/backfilled=0`、`rebuild updated=0`；全库 `blob_chars=4,026,656` vs `data_chars=27,663,552`（ratio 0.1456）；项目层 6519 行 ratio 0.1479。维护触发器覆盖导入/保存/批量/关系重写/发布回滚/备份恢复/任意外部 SQL。 |
| BK-2 | 检索改道与对拍 | **完成**。`routes/search.js` 改道 `WHERE project_id = ? AND search_blob LIKE ? ESCAPE '\'`，保留 `q<2` 400、limit 上限 100、`kind` 七类白名单、rank 0..2 与 `localeCompare` 排序、Card 兼容字段；切片后仅对 ≤100 条按 id 取 `data` 构造 snippet/preview。2/3/4 字及 9 组变体对拍 **23/23 一致**（`parity.total=23,bad=0`）；顺序 p95 **15.3ms**、并发（6×8=48）p95 **73.2ms / max 74ms**（预算 250ms）；新增 `POST /api/search/reindex`。 |
| BK-3 | 测试 / Bug / 报告 / 交接 / 提交 | **完成（回填见 §5）**。`tests/search_index.test.mjs`（5237）73 通过 / 0 失败；经 dev-board 触发 `test_run` **passed / exit_code=0 / 38,413ms / 73 通过 0 失败**；`p2_search_publish.test.mjs` 44/0；`run_all.mjs` 711/9（失败项与归因见 §3.3，均与搜索无关，如实未写成全绿）；报告与本交接落盘；`AB-058` 更新 `fixed` + `fix_info`；计划 `AB-PLAN-79` 置 `done`；只提交本会话路径。 |

## 2. 给 C 的整合说明（必读）

1. **无需额外挂载路由**：`routes/search.js` 已按既有路径 `r.get('/')` 与 `r.post('/reindex')` 实现，挂载点 `index.js` 已引用 `searchRoutes`（未改 `index.js`）。`POST /api/search/reindex` 为新增运维接口，按当前 query/body 的 `project` 重算该项目 `search_blob`，正常写入由触发器实时维护，一般无需调用。
2. **真实库首次打开自动迁移**：本会话未重启 5280、未写真实 `.asset-board`。C/BH 持锁重启 5280 后，首次 `getDb(project)` 会调用 `ensureSearchBlob`：为老库 `asset` 补 `search_blob` 列 → 回填存量（真实库共 15143 行，含两项目）→ 创建 `trg_asset_search_blob_ai/au` 与 `idx_asset_search_blob`。建议重启前先备份 `E:/游戏/我的传奇/.asset-board/asset-board.db`；重启后可用 `GET /api/search?q=木剑` 验证与 `EXPLAIN QUERY PLAN` 走 `idx_asset_search_blob`。
3. **`search_blob` 口径为「叶子值，不含 JSON 键名」**（性能报告 §4.4）：旧实现 `data LIKE` 可命中 JSON 键名（如 `description`）或标点，新实现只匹配内容值 + `name/biz_key/search_text`。所有 2/3/4 字内容查询 23/23 命中集合/顺序一致；如后续需要键名检索请另立需求，不要在本计划里直接扩列。
4. **维护由触发器实现**：未改导入器/资产路由/发布器/关系/备份等他会话文件；`asset` 表 `AFTER INSERT` 与 `AFTER UPDATE OF data,name,biz_key,search_text` 触发器自动重算，`UPDATE search_blob` 不会递归触发。发布/回滚写回 `data` 时自动更新；回滚只还原 `data` 不还原 `search_text` 属既有行为（若字段进入 `search_text`，旧/新实现都仍可能命中残留 `search_text`）。
5. **性能**：`PRAGMA cache_size=-16384` + `mmap_size=268435456` 在 `getDb` 启用，显著降低 LIKE 扫描耗时（实验约 5×）；顺序 p95 15.3ms，并发 p95 73.2ms（预算 250ms）。
6. **`paths` / 回归注意**：
   - `routes/p2Search.js` 未改，`p2_search_publish.test.mjs` 44/0 保持。
   - `tests/perf_budget.test.mjs` 的 `WAIVERS` 仍保留 `search→AB-058`（不在 BK 独占写范围，未改）；集成后建议 C/BH 复跑并移除该 waiver。
   - `run_all.mjs` 剩余 9 项失败见 §3.3，其中断言漂移需 C/BH 按 BX 报告 P01–P04 同步；V2/V3 地图发布回滚 4 项涉及工作区他会话未提交的 `publisher.js`/`routes/publish.js` 写回链路，需 C 集成时复跑确认。

## 3. 测试与实测证据

### 3.1 测试脚本

- 新增 `asset-board/tests/search_index.test.mjs`（默认端口 **5237**，可用 `SEARCH_INDEX_PORT` 覆盖；临时目录 `os.tmpdir()/assetboard-bk79-*`，复制真实 `.asset-board` 库与 `resources/data`，`assets` 用目录联接只读挂载；预注册临时 `ASSETBOARD_DATA_DIR` registry。含目录联接，不自动删除临时目录，避免误删真实素材）。
- 覆盖：
  - `[SI-0]` 夹具就绪与只读保护；
  - `[SI-1]` 老库形态迁移幂等、触发器/索引、体积、重复 ensure、rebuild 幂等、EXPLAIN、源码契约字面量；
  - `[SI-3]` 旧实现 `oldSearch`（四列 LIKE + 同排序）与 HTTP 响应 23 组对拍；
  - `[SI-2]` 导入（更新 1 + 新增 1）、保存草稿、发布/diff、回滚、独立连接篡改后 `/api/search/reindex` 恢复且幂等；
  - `[SI-4]` `q<2`/空 q/非法 kind 400、七类 kind 白名单、ESCAPE、顺序 24 次 p95、6 并发×8=48 次并发 p95、响应合法性与 metrics 输出。
- 本地直跑：`node "E:/游戏/我的传奇管理台/asset-board/tests/search_index.test.mjs"` → **通过 73 / 失败 0，exit 0**；输出指标：
  ```json
  {"asset_total":15143,"project_assets":6519,"blob_ratio":0.1456,"blob_chars":4026656,"data_chars":27663552,"parity":{"total":23,"bad":0},"search_http":{"seq_p50":11.1,"seq_p95":15.3,"conc_p50":56.1,"conc_p95":68.2,"conc_max":74.9}}
  ```
- dev-board 服务端触发：`run_639a8935-d8d3-42d1-8acd-661e61319108`（见 §4）→ **passed / exit_code=0 / 38,413ms / 73 通过 0 失败**；dev-board 输出指标 `seq_p50=13, seq_p95=15.3, conc_p50=66, conc_p95=73.2, conc_max=74`。

### 3.2 回归脚本

- `node asset-board/tests/p2_search_publish.test.mjs`：**44 通过 / 0 失败，exit 0**（本地复跑；未改 `routes/p2Search.js`）。
- `node asset-board/tests/run_all.mjs`：**711 通过 / 9 失败，exit 1**（本地复跑；`Y1~Y5` 组全部通过，搜索 Y3 全部 ✓）。9 项失败如实记录：
  - `run_all.mjs:121`「概率条目 195 条」实际 194（AB-052 后 drops 133 + card_pools 61 = 194；BX P01 已登记，待 C/BH 同步断言）。
  - `run_all.mjs:303`「F 素材卡片可匹配到资产」`icons.data.total >= 200` 实际 180（BX P02 已登记，待同步为 ≥/===180）。
  - `run_all.mjs:329`「校验有汇总」期望 `by_code.dangling_ref >= 1`，实际 `{"total":51,"error":0,"warn":51,"by_code":{"missing_media":51}}`（AB-046 修复后口径漂移，BX P03）。
  - `domain.test.mjs:278`「V9 validate error=43 → 4」实际 0；`domain.test.mjs:279`「V9 4 条均为 dangling_ref」实际 0（AB-046 后漂移，BX P04）。
  - `V2 地图发布可回滚`、`V2 回滚后 count 还原`、`V3 发布后文件字节不变（grid_w 只读）3520 vs 224`、`V3 grid_w 未被写入`：地图发布/回滚文件写回链路问题（临时副本 `resources/data/maps/cave_boss5.tres` 回滚被拒为源文件格式指纹漂移、V3 发布后字节变化）；工作区 `publisher.js`/`routes/publish.js` 存在其他会话未提交改动，本会话未改这些文件，且与 `search_blob`/触发器/检索路由无交集，待 C 集成后复跑确认。
- 结论：BK 自身 73/0、p2 44/0；`run_all` 未全绿的原因不属于搜索改动，**未伪造或写成全绿**，请 C/BH 在整合其他会话改动与同步 BX 断言补齐后复跑 `run_all`。

## 4. dev-board 登记、test_run 与 Bug/计划

- 脚本（`POST /api/scripts`，client_request_id=`ab-plan-79-bk-search-index-2026-12-30`）：
  - `script_8f5d437a-8ba7-4a94-bbc4-d518a94c5c87`
  - 命令：`node "E:/游戏/我的传奇管理台/asset-board/tests/search_index.test.mjs"`
  - type=integration，timeout=300，gate=none，tags=[audit,integration]
  - 备注：首次 POST 时终端请求体中文被编码为乱码，随后用 UTF-8 JSON 文件 `PUT /api/scripts/script_8f5d437a...` 修正名称/描述/命令（保留原 id 与 client_request_id，未删建新脚本）。
- 计划关联（`POST /api/links`，source_type=plan，relation_type=verify）：
  - `link_ea7afffc-6e57-4554-8a33-6ac4608f84c4` → `plan_2d833f2f-cad1-4fb6-9b29-38a8f4b6c471`
- `test_run`（`POST /api/test-runs/run/script_8f5d437a...`，body 带 `plan_id` 与 `bug_id`）：
  - `run_639a8935-d8d3-42d1-8acd-661e61319108` — **status=passed，exit_code=0，duration_ms=38,413**，73 通过 / 0 失败；触发时服务端无 running/queued 冲突（未排队/跳过）；日志 `.dev-board/logs/run_639a8935-d8d3-42d1-8acd-661e61319108.log`。
- Bug `AB-058`：`open` → `fixed` + `fix_info`（经 REST `PUT /api/bugs/bug_ae5f7e6b-86f3-4da2-af3b-b6cc86c11300`，含修复日期、文件、验证命令/结果、test_run、commit；`fix_info` 中 `plan`=`AB-PLAN-79`，`report`=本报告）。
- 计划 `AB-PLAN-79`：`in_progress` → `done`（checklist 三项回填完成；测试门槛：关联需求 `AB-REQ-83`、3 条 `test_cases`、passed `test_run`；经 REST `PUT /api/plans/plan_2d833f2f-cad1-4fb6-9b29-38a8f4b6c471`）。

## 5. 提交与回填记录

- 主提交：**`c6f57c6`**（`c6f57c6`，只 `git add` 本会话独占路径：`asset-board/server/src/core/searchIndex.js`、`asset-board/server/src/core/db.js`、`asset-board/server/src/routes/search.js`、`asset-board/tests/search_index.test.mjs`、`reports/搜索性能优化-2026-12-30.md`、`docs/交接-P2-BK到C.md`；message 带 `plan-79` / `AB-PLAN-79` / `AB-REQ-83` / `A185` / `AB-058`；未混入其他会话改动）。
- 提交后回填：本文件与报告补记主提交哈希；`AB-058.fix_info.commit` 写入主提交哈希 `c6f57c6`；`AB-PLAN-79` 置 `done`；回填提交仅改本会话文档，同样带 `plan-79` / `AB-058`，不 push 远端。
- 未清理说明：临时实验脚本在 `temp/bk-search-exp/`（gitignored，不入库）；测试遗留 `os.tmpdir()/assetboard-bk79-*` 含目录联接，为安全不自动删除。
