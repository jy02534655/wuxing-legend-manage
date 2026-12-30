# 交接 · 会话 CC → 会话 C（AB-PLAN-97：多项目克隆、跨项目资产比对与迁移工具）

> 写入者：会话 CC（独占写 `asset-board/server/src/routes/projectOps.js`（新，**未自行挂载**）、`asset-board/web/src/lib/projectDiff.js`（新）、`asset-board/web/src/components/ProjectDiffPanel.vue`（新）、`asset-board/web/src/views/ProjectOps.vue`（新）、`asset-board/tests/project_ops.test.mjs`（新）、本文件；dev-board 脚本登记与 test_run）。  
> 契约：`docs/并行开发分工-多项目审计与交付守门四会话-2026-12-30.md` §2、`AGENTS.md` 第二/三/六/七/八节。  
> 更新时间：2026-12-30。  
> 红线自查：未修改 `server/src/index.js` / `router.js` / `navigation.js` / `App.vue` / `routes/assets.js`；未重启 5280；未写真实项目库与真实游戏仓；未新增 fixed 一级菜单；未自行挂载或宣称线上已生效；仅 `git add` 本会话独占路径；未手工改 `test_run.status`。

## 1. 交付与结果

| 编号 | 任务 | 结果 / 证据 |
|---|---|---|
| CC-1 | 独立路由 `routes/projectOps.js`（不自行挂载） | **完成**。`GET /compare?from=&to=&category=`（主键对齐 `asset.biz_key` + `data` 字段级 old→new，只返回摘要与差异条目、不下发全量 data，每类有界 200 条）、`GET /status`（只读注册库项目清单含 asset/category 计数）、`POST /clone`（强制新建沙盒项目 + 写前快照 + 源只读）。compare/status 对项目库一律只读（`readOnly`/`immutable`，不创建目录/库/旁路文件）。 |
| CC-2 | `web/src/lib/projectDiff.js` 纯函数 | **完成**。主键对齐、字段级 added/removed/changed 归类、冲突与缺失统计、迁移候选清单（only_from + changed）、CSV（BOM + CRLF + RFC4180，与 `mediaCoverage.js` 同口径）/ JSON 导出文本。 |
| CC-3 | `ProjectDiffPanel.vue` + `ProjectOps.vue` | **完成**。比对结果面板（分类折叠、缺失/变更/一致计数、字段级 old→new、CSV/JSON 导出）；主视图（源/目标选择 → 预演比对 → 确认克隆 → 结果与快照路径回显），预演与执行分离。 |
| CC-4 | 测试与交接 | **完成**。`asset-board/tests/project_ops.test.mjs`（5219，隔离临时项目）全绿；已在 dev-board 登记脚本并关联 `AB-PLAN-97`，`test_run` passed（见 §3）；提交带 `plan-97`。 |

## 2. 给 C 的挂载说明（一行示例）

`server/src/index.js` 由 C 独占，CC **未修改也未自行挂载**。待 C 集成时在 `index.js` 增加导入并挂载：

```js
import projectOpsRoutes from './routes/projectOps.js';
```

**一行挂载示例**（放在业务路由区，例如现有 `app.use('/api/projects', projectRoutes);` 之前或之后均可）：

```js
app.use('/api/project-ops', projectOpsRoutes);
```

- 挂载后端点：`GET /api/project-ops/compare?from=&to=&category=`、`GET /api/project-ops/status`、`POST /api/project-ops/clone`。
- **鉴权提醒**：当前 `index.js` 的 token 中间件只豁免 `/api/health`；若挂在 `/api` 下且启用 `ASSETBOARD_TOKEN`，这些端点需要 token。clone 会写注册库与新建沙盒库，建议保留鉴权。
- **不冲突**：本模块路径为 `project-ops/compare|status|clone`，不覆写现有路由；未挂载前端点不存在，不得写成线上已生效。
- **前端入口**：`web/src/views/ProjectOps.vue` 已就绪但**未注册路由**（`router.js`/`navigation.js` 由 C 独占，且红线禁止新增 fixed 一级菜单）。C 可按需在 `router.js` 注册 `/system/project-ops` 或其它非固定路径，并在 `navigation.js` 系统分组加入口（不得进 fixed 一级）。
- 挂载后建议复验：`GET /api/project-ops/status` 200；`GET /api/project-ops/compare?from=<A>&to=<B>` 200 且 `summary` 计数正确；`POST /api/project-ops/clone` 200 且返回 `sandbox` + `snapshot.path`。

## 3. dev-board 登记、test_run 与提交

- 计划：`AB-PLAN-97`（`plan_0e5a8912-24e9-4102-9d44-56198fb6872d`）开工置 `in_progress`；测试门槛通过后经 REST PUT 置 **`done`**，checklist 四项回填完成。
- 脚本：`script_ff0b81a9-f4e8-4750-b175-deec9bbd2ce4` — `node "E:/游戏/我的传奇管理台/asset-board/tests/project_ops.test.mjs"`（type=integration，timeout=300，端口 5219）。
- 关联：`link_8c6890ac-9a26-476c-8918-62c6c1dc50ae`（verify → `AB-PLAN-97`）。
- `test_run`：`run_922828d7-ae87-4d7f-a7d4-1266b2f16652` **passed / exit_code=0**（805ms，stdout 54 行，通过 46 / 失败 0；本地直跑亦 46/0）。
- 提交：主提交见 git（仅 `git add` 本会话 6 个独占路径：`server/src/routes/projectOps.js`、`web/src/lib/projectDiff.js`、`web/src/components/ProjectDiffPanel.vue`、`web/src/views/ProjectOps.vue`、`tests/project_ops.test.mjs`、`docs/交接-P2-CC到C.md`；message 内联带 `plan-97` / `AB-PLAN-97` / `AB-REQ-101` / `A203`）。

## 4. 关键决定与限制

1. **compare 只读**：项目库用只读连接（`-wal` 非空时 `readOnly`，否则 `immutable=1`），绝不创建目录/库/`-wal`/`-shm`；测试用源库文件前后哈希相等证明零写入。
2. **clone 强制新沙盒**：目标必须是新建项目（临时目录 + 注册进注册库），`categories` 必填非空；源库只读打开，克隆仅写沙盒库；写前对沙盒库做 `snapshot` 提供回滚路径（回滚后沙盒回到写前空态，测试已验证）。
3. **差异口径**：主键对齐用 `biz_key`（与 `entry_hash` 同条目粒度）；只返回变更字段的 old→new（值截断 400 字），不下发整条 `data`；每类差异条目有界 200，超出置 `truncated`。
4. **导出口径**：CSV 与 `mediaCoverage.js` 完全一致（BOM + CRLF + RFC4180），JSON 为紧凑数组文本。
5. **未做/未验证**：未挂载到 5280 / `index.js`（按分工交给 C），线上目前无这三个端点；未在真实游戏仓/真实项目库写入任何数据；未新增 fixed 一级菜单；本会话未改 dev-board 自身源码。
