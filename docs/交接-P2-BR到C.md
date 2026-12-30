# 交接 · 会话 BR → 会话 C（AB-PLAN-86：管理台可观测性端点模块）

> 写入者：会话 BR（独占写 `asset-board/server/src/core/metrics.js`（新）、`asset-board/server/src/routes/observability.js`（新，**未自行挂载**）、`asset-board/tests/observability.test.mjs`（新）、`docs/可观测性设计-2026-12-30.md`、本文件；dev-board 脚本登记与 test_run）。  
> 契约：`docs/并行开发分工-集成编排与质量深化四会话-2026-12-30.md` §2、`AGENTS.md` 第二/三/六/七/八节。  
> 更新时间：2026-12-30。  
> 红线自查：未修改 `server/src/index.js`；未重启 5280；未写真实游戏仓/真实项目库；未绕过鉴权；未自行挂载或宣称线上已生效；仅 `git add` 本会话独占路径；未手工改 `test_run.status`。

## 1. 交付与结果

| 编号 | 任务 | 结果 / 证据 |
|---|---|---|
| BR-1 | 指标采集纯模块 `core/metrics.js` | **完成**。只读有界采集（`DatabaseSync({readOnly:true})`，不调用 `getDb`、不建目录/库）：项目数与分类/资产计数（含有资产分类、草稿/已发布）、最近 100 条 `publish_job` 成功/失败/回滚/待定/其它计数与 last、只读分类 blocked（`READONLY_BROWSE`∪`READONLY_CATEGORIES` 与 `category_def` 交集，分类数与资产数）、BE/BF 缓存命中（可选 provider，缺失时 `{stats:null, reason}`）、有界慢请求环形缓冲（默认容量 200 / 阈值 500ms）与 TopN（默认 10 / 上限 50）。零持久化、零阻塞主链路；测试证明采集前后项目库文件字节零变化。 |
| BR-2 | 独立路由 `routes/observability.js`（不自行挂载） | **完成**。`r.get('/healthz')`（无 DB/IO 轻量存活）、`r.get('/readyz')`（注册库+项目库可读+导入覆盖，ready 200 / not_ready 503）、`r.get('/metrics')`（JSON 指标，`?top=N` 钳制 1..50）；导出 `slowRequestMiddleware` / `createSlowRequestMiddleware` / 环形缓冲工具。未修改 `server/src/index.js`。设计文档 `docs/可观测性设计-2026-12-30.md` 与源码字段/常量/口径一致，含 C 一行挂载示例。 |
| BR-3 | 测试与交接 | **完成**。`asset-board/tests/observability.test.mjs`（5230，临时项目）全绿；已在 dev-board 登记脚本并关联 `AB-PLAN-86`，`test_run` passed（见 §3）；提交带 `plan-86`。 |

## 2. 给 C 的挂载说明（一行示例）

`server/src/index.js` 由 C 独占，BR **未修改也未自行挂载**。待 C 集成时在 `index.js` 增加导入并挂载：

```js
import observabilityRoutes, { slowRequestMiddleware } from './routes/observability.js';
```

**一行挂载示例**（放在业务路由区，例如现有 `app.use('/api/projects', projectRoutes);` 之前或之后均可）：

```js
app.use('/api/observability', observabilityRoutes);
```

- 可选慢请求中间件（放在业务路由之前，若需要慢请求观测）：`app.use(slowRequestMiddleware);`（默认 500ms 阈值 / 200 条缓冲；可在导入后 `app.use(createSlowRequestMiddleware({ thresholdMs: 500 }))` 自定义）。也可自行用 `createSlowRequestMiddleware({ thresholdMs })` 只挂在需要的路由上。
- 挂载后端点：`GET /api/observability/healthz`、`GET /api/observability/readyz`、`GET /api/observability/metrics`（`?top=N` 1..50）。
- **鉴权提醒**：当前 `index.js` 的 token 中间件只豁免 `/api/health`；若挂在 `/api` 下且启用 `ASSETBOARD_TOKEN`，探针需要 token。若要让探针免鉴权，由 C 在鉴权白名单显式加入对应路径（建议只放开 `healthz`，`/metrics` 保留鉴权；本模块未改鉴权逻辑）。
- **不冲突**：本模块路径为 `healthz/readyz/metrics`，不覆写现有 `/api/health`；未挂载前端点不存在，不得写成线上已生效。
- 挂载后建议复验：`GET /api/observability/healthz` 200；`GET /api/observability/readyz` 200（无项目时 503）；`GET /api/observability/metrics?top=5` 200 且 `schema_version=1`；`/api/health` 原响应不变。

## 3. dev-board 登记、test_run 与提交

- 计划：`AB-PLAN-86`（`plan_aad1f8fc-25f2-47ef-a9b1-2a03d02be5db`）开工置 `in_progress`；测试门槛通过后经 REST PUT 置 **`done`**，checklist 三项回填完成。
- 脚本：`script_c3618ef0-96bb-4935-afeb-11aa0e38c726` — `node "E:/游戏/我的传奇管理台/asset-board/tests/observability.test.mjs"`（type=integration，timeout=300，端口 5230）。
- 关联：`link_686177dc-245f-4a20-9699-e61a4612014d`（verify → `AB-PLAN-86`）。
- `test_run`：`run_c272013c-a045-40d3-b4ed-35177fb2e420` **passed / exit_code=0**（1848ms，stdout 72 行，通过 64 / 失败 0；本地直跑亦 64/0）。
- 提交：主提交见 git（仅 `git add` 本会话 5 个独占路径：`asset-board/server/src/core/metrics.js`、`asset-board/server/src/routes/observability.js`、`asset-board/tests/observability.test.mjs`、`docs/可观测性设计-2026-12-30.md`、`docs/交接-P2-BR到C.md`；message 内联带 `plan-86` / `AB-PLAN-86` / `AB-REQ-90` / `A192`）。
- 验证命令与结果（本地直跑 + dev-board 触发）如实记录于设计文档 §7 与本文件 §3 回填行；未运行/未挂载项已明确标注。

## 4. 关键决定与限制

1. **不调用 `getDb()`**：`getDb()` 会 `mkdir` 并执行 DDL/WAL，与只读零副作用冲突；`metrics.js` 统一用只读 `DatabaseSync`（无活跃 `-wal` 时 `file:...?immutable=1&mode=ro` 避免 SQLite 创建 `-wal/-shm` 旁路文件，有活跃 WAL 时 `{ readOnly: true }` 读最新数据），项目库不存在时返回 `db_ok=false` + `db_reason`，不创建文件。
2. **只读分类 blocked 口径**：动态读取 `core/publisher.js` 的 `READONLY_BROWSE` 与 `READONLY_CATEGORIES`，与项目 `category_def` 取交集后统计分类数和资产数；不复制硬编码清单，避免与 publisher 漂移。
3. **缓存缺失降级**：BE 领域缓存与 BF 校验缓存通过动态 import 获取统计函数；模块不存在/导出缺失/抛错/返回空时对应项 `{ stats: null, reason }`，`/metrics` 仍 200；测试通过 `collectMetrics({ cacheProviders })` 验证。
4. **慢请求**：环形缓冲只存内存、重启清空；path 自动剥离 query/hash，避免 token 进入指标；中间件仅在 `finish/close` 回调内计时，不阻塞响应。
5. **未做/未验证**：未挂载到 5280 / `index.js`（按分工交给 C），因此线上 `5280` 目前无这三个端点；未在真实游戏仓写入任何数据；本会话未改 dev-board 自身源码。
