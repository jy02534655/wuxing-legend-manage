# 交接 P2 · CK → C：C 集成挂载预检与路由契约冲突对拍（AB-PLAN-105 / AB-REQ-109 / A211）

> 会话 CK，2026-12-30 22:05–22:20（+08:00）。依据 `docs/并行开发分工-集成预检与交付文档四会话-2026-12-30.md` §1、`reports/C集成挂载清单与冲突矩阵-2026-12-30.md`（BQ）。
> 完整逐项清单、26 个路由文件契约全量对拍与 13 条冲突定位见 `reports/C集成挂载预检-2026-12-30.md`；机器可核对附录由 `asset-board/tests/mount_preflight.test.mjs`（5211）读取校验。

---

## 1. 开工与红线

- 开工经 `PUT /api/plans/plan_e3a22b8c-efc0-4578-b30c-74b55a5e0f61` 置 `AB-PLAN-105` 为 `in_progress`（对应 `AB-REQ-109` / `A211`）。
- **只读源码**：未改 `server/src/index.js`、`web/src/router.js`、`web/src/navigation.js`、`web/src/App.vue`、`tests/run_all.mjs` 及任何业务源码；未重启 5280；未写真实游戏仓/项目库；未手工改 dev-board 库。
- **5280 只读探测**：`http://127.0.0.1:5280/api/health` → `000 / exit=7`（连接拒绝）。全部「已挂载」结论仅为**源码态**，活服务生效须 C/BH 持锁重启后复验，不臆造线上结论。

---

## 2. 重算结论一览

| 分组 | 已挂载（源码态） | 文件已落盘待接线 | 未挂载（未收敛/未应用/可选） | 文件仍缺失 |
|---|---|---|---|---|
| BQ M01–M13 | 1（M05） | 9（M01/M02/M03/M04/M06/M07/M08/M09/M13） | 3（M10/M11/M12） | 0（M02 附带可选 `routes/p2Maps.js` 仍缺失，不阻塞） |
| 新增 5 路由 + 8 前端组件/视图组 | 0 | 13（N01–N12 + M01/M02 组件层已覆盖） | 0 | 0 |

**关键变化（相对 19:44 BQ 快照）**：BV 的 `PlayerPreview.vue`/`PlayerBoard.vue`、BW 的 `MapThumb.vue`/`mapThumbCache.js` 已落盘；新增 `routes/projectOps.js`、`auditAnalytics.js`、`relationGraph.js` 与 `views/RelationBoard.vue`、`AuditTimeline.vue`、`ProjectOps.vue`、`components/PublishImpactPanel.vue`、`StatePlaceholder.vue` 等；`observability.js` 路径口径由 BQ 旧 `/obs` 更新为 BR 权威 `/api/observability`。

---

## 3. 给 C 的推荐挂载顺序（按依赖与风险分级）

### P0 — 后端独立只读模块（零路径重叠，可一次 import + 挂载）

```js
// server/src/index.js:25 之后新增 import，:86 之后 / :88 静态资源之前新增挂载
import mediaRefsRoutes from './routes/mediaRefs.js';
import auditAnalyticsRoutes from './routes/auditAnalytics.js';
import relationGraphRoutes from './routes/relationGraph.js';
import observabilityRoutes, { slowRequestMiddleware } from './routes/observability.js';

app.use('/api/media-refs', mediaRefsRoutes);        // M08 / N02：GET /api/media-refs/media/unused
app.use('/api/audit-analytics', auditAnalyticsRoutes); // N04：GET /timeline|summary|export
app.use('/api', relationGraphRoutes);               // N05：GET /api/relation-graph
app.use(slowRequestMiddleware);                     // M13 / N01：可选，仅内存环形缓冲
app.use('/api/observability', observabilityRoutes); // M13 / N01：GET /healthz|readyz|metrics
```

- 全部继承 `index.js:42-62` Host + `ASSETBOARD_TOKEN` 鉴权（因在 `/api` 下）；`mediaRefs`/`auditAnalytics`/`relationGraph` 已用 `withProject`；`observability` 按只读采集职责豁免。
- **禁止**将 `observability` 挂到 `/obs`（BQ M13 旧示例）：会脱离 `/api` 鉴权（见 C5）。
- `auditAnalytics.js:19` 注释措辞易误读，但 Router 只定义 `/timeline` `/summary` `/export`，必须与 `web/src/views/AuditTimeline.vue:285,286,349` 的 `/api/audit-analytics/*` 对齐（见 C6）。

### P1 — 后端原版只读收敛（有严格顺序依赖）

1. `server/src/index.js:23` 后 `import p2OriginalRoutes from './routes/p2Original.js';`，**在 `index.js:84` `app.use('/api/domain', domainRoutes)` 之前**插入 `app.use('/api/domain', p2OriginalRoutes);`。若放在之后，`domain.js:1021/1045/1137/1158` 会覆盖增强版（C1）。
2. 再执行 M10：删除 `routes/domain.js:972-1230` P2 C-6 段，**保留** `:965-970` `GET /maps/:assetId/thumb-data` 与 `:11` `getMapThumbData` 导入（M02 后端锚点）。
3. 应用 M11：`routes/domain.js:1013` 改为 `image: previewImage(project, project.id, 'original_npc', data),`（可选同步 `web/src/lib/mediaCoverage.js:30` 去 `faceFromMedia: true`）。
4. M12 `domainView` 为可选性能项，非阻塞。

> **M09 不要按 BQ 直接替换后端**：`index.js:86` 的 `searchRoutes` 已由 BK（AB-PLAN-79）改为 `search_blob` 索引并新增 `POST /api/search/reindex`，`tests/search_index.test.mjs:405` 依赖该端点；`p2Search.js` 替换会丢失索引优化与 reindex、破坏 A185/AB-058（C2）。只做前端静态 `/search` 路由并清理回退；若需 R 层富字段，另立需求对拍后合并。

### P2 — 后端含写路径（按写接口管控）

```js
// server/src/index.js:25 后 import、:86 后挂载
import projectOpsRoutes from './routes/projectOps.js';
app.use('/api/project-ops', projectOpsRoutes); // GET /compare|status 只读；POST /clone 写沙盒 + 注册库
```

- `POST /clone`（`projectOps.js:283`）会写注册库 `INSERT INTO project`、新建沙盒库、写前快照并写沙盒 `asset`/`config_item`/`change_log`；源库只读、不碰真实游戏仓，但**不是只读端点**（C11），须纳入 token 鉴权与审计口径。

### P3 — 前端静态路由与导航（一次批次，`NAV_GROUPS.fixed=9` 不变）

```js
// web/src/router.js:47 后（P2 页面）与 :73 后（系统分组）
{ path: '/player', component: () => import('./views/PlayerBoard.vue'), meta: { title: '角色模型', menu: '/player' } },
{ path: '/original-npcs', component: () => import('./views/OriginalNpcBoard.vue'), meta: { title: '原版 NPC', menu: '/original-npcs' } },
{ path: '/original-maps', component: () => import('./views/OriginalMapBoard.vue'), meta: { title: '原版地图', menu: '/original-maps' } },
{ path: '/search', component: () => import('./views/SearchBoard.vue'), meta: { title: '全局搜索' } },
{ path: '/relations', component: () => import('./views/RelationBoard.vue'), meta: { title: '引用关系图', menu: '/relations' } },
{ path: '/system/audit-timeline', component: () => import('./views/AuditTimeline.vue'), meta: { title: '审计时间线', menu: '/system/audit-timeline' } },
{ path: '/system/project-ops', component: () => import('./views/ProjectOps.vue'), meta: { title: '多项目工具', menu: '/system/project-ops' } },
```

- 7 个新路径与 `router.js:33-83` 既有 38 条路由**零重名**；`/search` 落地后 `App.vue:154-156` 条件回退自动跳过，可删除回退块及 `SearchBoard` 静态 import。
- `web/src/navigation.js:43` `NAV_GROUPS.fixed` 保持 9 项；上述入口进 `ALL_NAV_ITEMS`（`:14-36`）并加入 `NAV_GROUPS.system`（`:44`）或 `more`（`:45`）。**C7**：BV 交接示例 `{ label:'角色模型', path:'/player' }` 与 `App.vue:96-107` 的 `moreCats` 渲染不兼容（其 `:to` 固定拼 `/catalog/${c.key}`），须走 `ALL_NAV_ITEMS.player` + `system` 分组，或扩展 `moreCats` 显式 `path` 支持。

### P4 — 前端内嵌组件接线

| 顺序 | 目标文件与行号 | 一行示例 | 注意事项 |
|---|---|---|---|
| 1 | `web/src/App.vue:69-79`（`:78` 后）、`:143-151` | `<PendingBadge v-if="key === 'publish'" :project-id="projectId" />` | **C8**：AH 示例的 `currentProjectId` 不存在，App.vue:185 实际为 `projectId` |
| 2 | `web/src/App.vue:121` 后、`:124` 同级，`:143-151`、`:241-257` | `<ShortcutOverlay v-model="shortcutHelpOpen" :dialog-open="dialogOpen" />` | **C9**：AJ 示例模板里的 `document.querySelector(...)` 不在 Vue 模板作用域，须用 `dialogOpen` ref/computed；keydown 在 `onMounted`/`onUnmounted` 注册/移除 |
| 3 | `web/src/views/Publish.vue`（源文件中已删除的条目卡片之后） | `<PublishImpactPanel :diff="diff" v-model:allow-restore="allowRestore" />` | 保持两步发布红线；面板零发布按钮、零 `/api/publish` 写调用 |
| 4 | `web/src/views/MapList.vue:57,155`、`components/panels/MapDetailPanel.vue` | `<MapThumb :asset-id="row.asset_id" compact :show-hotspots="false" />` | 后端 `domain.js:966` 已就绪；缺瓦片包须保留显式占位，不借用他图 |
| 5 | `web/src/main.js`、`web/src/api.js` 与 51 视图（按 CF 审计清单） | `app.component('StatePlaceholder', StatePlaceholder)` | 六态统一，api.js 错误态 `offline`/`forbidden` 映射 |

### P5 — 断言翻面、构建与持锁重启复验

- **C12 互斥断言**：`tests/integration_checklist.test.mjs:87-98,105-131,152-159`（仍断言 M01–M13 未挂载）、`tests/player_board.test.mjs:402`（断言 `/player` 未挂）、`tests/deadcode_audit.test.mjs:91,114-118`（断言 p2Original/p2Search 未挂）在挂载后需同步翻面；`tests/run_all.mjs:121` `probEntries===195`→194、`:303` `>=200`→`>=180/===180`，`domain.test.mjs:278-279` 按 AB-046 后 `error=0` 口径调整。
- 门禁：`npm run build`；持锁重启 5280 后按依赖顺序复跑 `security_paging`、`p2_original`、`p2_search_publish`、`search_index`、`observability`、`audit_analytics`、`project_ops`、`relation_graph`、`publish_impact`、`ui_states`、`run_all`、`integration_acceptance`，再回填 `reports/集成验收-2026-12-30.md` §7 与 A124–A128 / A143 / A146 / A158 / A160 / A170 / A192 / A196 / A197 / A201–A204 / A206。
- 未重启 5280 前，以上验收一律保持「待 C 集成复验」，不得写成已上线。

---

## 4. 冲突速查（完整 13 条见报告 §4）

| 编号 | 一句话 | 定位 |
|---|---|---|
| C1 | `p2OriginalRoutes` 必须在 `domainRoutes` 前挂，否则 C-6 弱口径覆盖增强版 | `p2Original.js:109,142,273,306` ↔ `domain.js:1021,1045,1137,1158` |
| C2 | 勿用 `p2Search` 直接替换 `searchRoutes`，会丢 `search_blob` 与 `POST /reindex` | `p2Search.js:126` ↔ `index.js:86` + `search.js:80,137` |
| C5 | 可观测性挂 `/api/observability`，不用 BQ 旧 `/obs`（脱离 token 鉴权） | `BR 交接:27` ↔ `BQ 报告:38`、`index.js:48-62` |
| C7 | BV「更多分类」示例与 `App.vue:96-107` 不支持自定义 `path` | `BV 交接:24-27` ↔ `navigation.js:42-46` |
| C8/C9 | `currentProjectId`→`projectId`；模板禁直接访问 `document` | `AH 交接:46`、`AJ 交接:44` ↔ `App.vue:185` |
| C11 | `projectOps.js POST /clone` 为写路径，非只读 | `projectOps.js:283-333` |

---

## 5. 测试与登记

- 脚本：`asset-board/tests/mount_preflight.test.mjs`（端口 5211，只读源码 + 报告附录 JSON 对拍，不启服务、不碰 5280）；本地直跑 **50 通过 / 0 失败，exit 0**。
- dev-board 登记：`POST /api/scripts` → `script_fd7a6fa0-8942-4c84-9167-29f1b2557dd3`；`POST /api/links` → `link_4147e386-40c3-4654-b432-2647f1ddb53d`（`source_type=plan`，`source_id=plan_e3a22b8c-efc0-4578-b30c-74b55a5e0f61`，`relation_type=verify`）；经 `POST /api/test-runs/run/script_fd7a6fa0-8942-4c84-9167-29f1b2557dd3` 触发 `run_3ea4839e-d15f-444a-8dd8-73ee58b7af6a` → **status=passed / exit_code=0 / 261ms / 50 通过 0 失败**（触发前 running=0、queued=0，无排队/跳过/绕过）。
- 关联：`AB-PLAN-105`（`plan_e3a22b8c-efc0-4578-b30c-74b55a5e0f61`，已回填 checklist 并置 `done`）/ `AB-REQ-109` / `A211`。
- 提交：仅 `git add` 本会话独占路径（`reports/C集成挂载预检-2026-12-30.md`、`docs/交接-P2-CK到C.md`、`asset-board/tests/mount_preflight.test.mjs`），主提交 `e9da561`（message 内联带 `plan-105`）；本行哈希回填为后续文档提交。
