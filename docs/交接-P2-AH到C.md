---
AIGC:
  Label: "1"
  ContentProducer: 001191340100MA8QP9WJ5400000
  ProduceID: 43a21720-7497-4171-a019-2f9dba53275b:5d73cc36-56ae-4e99-b697-3fc92d0a1f1c
  ReservedCode1: ""
  ContentPropagator: 001191340100MA8QP9WJ5400000
  PropagateID: 43a21720-7497-4171-a019-2f9dba53275b:5d73cc36-56ae-4e99-b697-3fc92d0a1f1c
  ReservedCode2: ""
---
# 交接 · P2 向导与徽标会话 AH → 会话 C（AB-PLAN-52：待发布计数徽标）

> 写入者：会话 AH（独占写 `asset-board/server/src/routes/publish.js`、`asset-board/web/src/components/PendingBadge.vue`、`asset-board/tests/pending_badge.test.mjs`、本文件；以及 dev-board 登记/关联/test_run）
> 契约来源：`docs/并行开发分工-向导与徽标两会话-2026-12-30.md` §0/§2/§3/§4、`docs/易用性评审-2026-12-30.md` §5 P0 #4、`docs/交接-P2-AC到C.md` §3（术语口径）、`docs/验收清单.md` A158、`docs/需求台账.md` AB-REQ-56。
> 更新时间：2026-12-30
> 红线自查：未改 `server/src/index.js`、`navigation.js`、`App.vue`、`Publish.vue`、`core/publisher.js`、`tests/run_all.mjs`；未重启 5280、未写真实游戏仓、未新增依赖；只 `git add` 本会话独占路径。

## 1. AH-1～AH-3 交付状态

| 任务 | 状态 | 文件 / 证据 |
|---|---|---|
| AH-1 轻量只读端点 | **完成**（与既有 `/api/publish/*` 同前缀自动挂载） | `asset-board/server/src/routes/publish.js`：`GET /api/publish/pending-count` |
| AH-2 独立徽标组件 | **完成**（无 navigation/App 依赖） | `asset-board/web/src/components/PendingBadge.vue` |
| AH-3 交接与回归 | **完成**（本地 21 通过 / 0 失败；dev-board `passed`；build exit 0） | `asset-board/tests/pending_badge.test.mjs`、本文件 |

## 2. AH-1：`GET /api/publish/pending-count` 契约

- 由既有 `index.js` 的 `app.use('/api/publish', publishRouter)` 自动挂载，**未改 `index.js`**；路由注册在 `/jobs` 之后、动态 `/:id/*` 之前，零冲突。
- **默认轻量口径**（`exact=false`）：`draft_count` 由 SQLite `SELECT COUNT(*) c, MAX(updated_at) ... FROM asset WHERE project_id = ? AND status = 'draft'` 给出，不跑 `computePublishDiff`、不读源文件、不写盘、不建 `publish_job`；`pending_count = draft_count`，`updated_at` 为草稿最近更新时间（无草稿为 `null`），另附 `checked_at`。
- **`exact=1`（或 `exact=true`）精确口径**：在轻量结果基础上复用 `computePublishDiff(project, db, parseScope(req))`，与 `GET/POST /api/publish/diff` 完全同口径（支持 `asset_ids` / `category` / `include_prob` / `include_config` 范围过滤）；`pending_count = diff.total_changes`，并附 `diff_files` / `diff_changes` / `blocked_count`，`exact=true`。
- **异常安全**：项目未登记、`getDb` 或 `computePublishDiff` 抛错时一律返回 **200** `{ success:true, data:{ draft_count:0, pending_count:0, updated_at:null, exact:false, checked_at, degraded:true, reason } }`，绝不 500、绝不拖慢发布页。
- 只读保证：处理函数内仅 `SELECT` 与 `computePublishDiff`，无 `INSERT/UPDATE/DELETE`、无 `publish()`、无 `runRegression()`。

## 3. AH-2：`PendingBadge.vue` 使用说明

- 术语沿用 AC 口径：计数 `>0` 时显示「待发布 N」；`0` 或加载失败时**不渲染**，不伪造数字。
- 按需/轮询：默认挂载即拉取 `/api/publish/pending-count`（经 `web/src/api.js` 自动带令牌与 `x-project-id`），每 `pollMs=30000` 刷新；`exact` prop 可切换精确口径；加载异常 `catch` 中静默置 `liveCount=0`。
- Props：`count`（Number|null，默认 null；宿主注入后停止自行轮询，便于 C 从已有草稿统计复用）、`exact`（Boolean）、`pollMs`（Number）、`to`（String，默认 `/system/publish`，传空则只发事件）、`projectId`（String，跳转附带 `?project=`）。
- Events：`click(count)`、`navigate(target)`；点击默认用 `useRouter().push(to)` 跳转发布回写页，同时触发两个事件。
- 组件不引入任何新依赖，不依赖 `navigation.js` / `App.vue`。

## 4. 给 C 的一行挂载示例（`navigation.js` / `App.vue` 不改 `NAV_GROUPS.fixed`）

`NAV_GROUPS.fixed` 仍为 9 项：`['overview','items','monsters','sets','maps','quests','npcs','shops','media']`（测试已断言 `fixed.length === 9`）；`publish` 在 `system` 组（`/system/publish`），徽标作为该项右侧附加元素，**不新增导航项、不改路由与分组结构**。

1. `App.vue` 顶部新增一行导入：
   ```js
   import PendingBadge from './components/PendingBadge.vue';
   ```
2. `App.vue` 系统分组 `v-for="key in systemItems"` 的 `nav-item` 内，在 `<span class="nav-label">{{ ALL_NAV_ITEMS[key].label }}</span>` 后加一行：
   ```vue
   <PendingBadge v-if="key === 'publish'" :project-id="currentProjectId" />
   ```
   （若宿主已有草稿计数，可改为 `<PendingBadge v-if="key === 'publish'" :count="draftCount" :project-id="currentProjectId" />`；折叠态下徽标仍可显示，也可加 `v-show="!sidebarCollapsed"`。）

这样侧边栏「发布回写」即出现待发布计数徽标，点击直达 `/system/publish` 做 diff 二次确认，**不绕过两步发布链路与回归钩子**。

## 5. dev-board 登记 / 关联 / test_run

- 计划：`AB-PLAN-52`（`plan_79f44e85-df8e-4188-be64-28a73ab0bcf1`），开工置 `in_progress`，闭环后置 `done`。
- 脚本：`script_e633da67-3f26-4e72-9756-9844f0da974a`；关联：`link_eec784eb-104b-465d-8253-754b15a0107a`（`source_type=plan, relation_type=verify` → `AB-PLAN-52`）。
- 命令：`node "E:/游戏/我的传奇管理台/asset-board/tests/pending_badge.test.mjs"`（端口 5266，临时项目隔离）。
- `test_run`：`run_7c988b9a-d917-4d16-bf5e-a748ec5d8d8f` — **status=passed，exit_code=0，duration_ms=23591，本地 21 通过 / 0 失败**（无 skipped/queued，未手改状态）。
- 构建：`cd asset-board/web && npm run build` → exit 0（vite 6.4.6，1726 modules transformed）。

## 6. 给 C 的 `run_all.mjs` 建议断言（AH 未改该文件）

1. **轻量口径**：`GET /api/publish/pending-count` 返回 `exact=false`、`draft_count === SELECT COUNT(*) FROM asset WHERE status='draft'`；0 草稿时 `pending_count=0`；6519 资产规模下轻量返回不触发 diff。
2. **精确口径**：`GET /api/publish/pending-count?exact=1` 的 `pending_count === GET /api/publish/diff` 的 `total_changes`，且支持 `asset_ids` / `category` 范围过滤。
3. **异常降级与零写入**：不存在项目 / 异常返回 200 + 计数 0 + `degraded:true` + `reason`；调用前后源文件 sha256 与 `publish_job` 数不变。
4. **徽标组件**：`PendingBadge.vue` 仅 `count>0` 渲染「待发布 N」、`catch` 静默降级为 0、支持 `:count` 注入、点击跳 `/system/publish` 或 emit 事件；`navigation.js` 的 `NAV_GROUPS.fixed` 仍 9 项。
5. **既有发布路由不倒退**：`/api/publish/diff`（GET/POST）、`/api/publish/jobs`、`/api/publish/fingerprints`、`POST /api/publish`、`/:id/verify`、`/:id/rollback` 行为不变。

## 7. 提交

仅提交本会话 4 个独占写路径，commit message 带 `plan-52`；`git add` 不使用 `-A`。本轮未新建 Bug（纯只读端点 + 独立徽标组件，无功能缺陷）。
