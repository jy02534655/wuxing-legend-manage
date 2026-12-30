# 交接 · 会话 CA → 会话 C（AB-PLAN-95 全局引用拓扑与孤立资产排查视图）

> 写入者：会话 CA（`AB-PLAN-95` / `AB-REQ-99` / `A201`），用户 R7「关心图」深化。  
> 依据：`docs/并行开发分工-全链路引用关系图会话-2026-12-30.md` §3 会话 CA（CA-1~CA-4）；`AGENTS.md` 第二/三/五/六/八节与约束块。  
> 占用范围：新增 `web/src/lib/relationGraph.js`、`web/src/components/RelationGraph.vue`、`web/src/views/RelationBoard.vue`、`server/src/routes/relationGraph.js`、`asset-board/tests/relation_graph.test.mjs`、本文件。  
> 只读边界：**未修改** `server/src/index.js`、`server/src/routes/assets.js`、`web/src/router.js`、`web/src/navigation.js`、`web/src/App.vue`、`web/src/lib/questGraph.js`、`server/src/core/relations.js`；未修改任何游戏/真实项目数据；未启动或触碰 5280。

## 1. 交付物

| 编号 | 文件 | 说明 |
|---|---|---|
| CA-1 | `asset-board/server/src/routes/relationGraph.js`（新） | 只读聚合路由模块（独立 express Router）：`GET /api/relation-graph`，基于 `asset_relation` + `asset`，按分类/深度/孤立/断链筛选；返回紧凑节点/边、分类统计、环/孤立/断链清单；参数有界（depth 1-6、limit 1-500、category 最多 16 个、focus 白名单字符），不写任何表、不返回 `asset.data` 全量字段；断链区分悬空关系行 `dangling_relation` 与未解析引用 `missing_reference`（槽位与 `core/relations.js` 同口径）。 |
| CA-2 | `asset-board/web/src/lib/relationGraph.js`（新） | 纯逻辑无第三方依赖：图规约 `normalizeRelationGraph`、Tarjan 环检测 `detectCycles`、异常标记 `markAnomalies`（入/出度、孤立、断链、成环）、按分类聚合 `aggregateByCategory`、本地筛选 `filterRelationGraph`、聚焦子图 `buildEgoSubgraph`、SCC 缩点分层布局 `layoutRelationGraph`（含孤立带与断链幽灵带）、边路径 `relationEdgePath`、独立 SVG 导出 `buildRelationGraphExportSvg`、`GET /api/assets/:id/refs` 降级适配 `fromRefsPayload`。 |
| CA-3 | `asset-board/web/src/components/RelationGraph.vue`（新）<br>`asset-board/web/src/views/RelationBoard.vue`（新） | 组件：SVG 节点/边（含箭头 marker）、分类/深度/孤立/断链/成环/关键词筛选、滚轮缩放 + 拖拽平移 + 适应窗口、双击聚焦子图、`?id=` 定位（`focusId`/`applyLocate`）、SVG 导出、断链幽灵节点/成环红边/孤立/选中高亮，风格对齐 `QuestGraph.vue`（`--bg-card` / `--border` / `--accent` / `--danger` 变量、同构工具条）。页面：统计卡片、分类统计表、孤立资产/断链/成环清单、跳详情（`router.push` + `?detail=<id>`）、`?id=` 与 URL `router.replace` 同步、全局接口不可用且带 `?id=` 时降级单资产 refs 并明示。 |
| CA-4 | `asset-board/tests/relation_graph.test.mjs`（新，端口 5221）<br>`docs/交接-P2-CA到C.md` | 覆盖环检测、孤立/断链、聚合/筛选/聚焦/布局/SVG、只读路由契约（参数边界、不返回 data、POST 不可用、请求前后项目库字节零写入）、`GET /api/assets/:id/refs` 真实降级、组件/页面静态与 SFC 编译、交接文档挂载说明；脚本登记 dev-board 并关联 `AB-PLAN-95`，`test_run passed`。 |

## 2. 给 C 的一行挂载说明（C 独占文件，CA 未修改）

`server/src/index.js` 增加一行挂载即可（模块内已写死路径 `/relation-graph`，挂载到 `/api` 后对外为 `GET /api/relation-graph`，只读、无中间件副作用）：

```js
// server/src/index.js
import relationGraphRoutes from './routes/relationGraph.js';
app.use('/api', relationGraphRoutes);
```

> 一行挂载：`app.use('/api', relationGraphRoutes);`（与现有 `app.use('/api', ...)` 顺序一致即可，无路由冲突）。

前端页面路由由 C 注册（CA 未改 `router.js` / `navigation.js` / `App.vue`，固定一级 9 项不变）：

```js
// web/src/router.js（动态 import，示例路径 /relations）
{ path: '/relations', component: () => import('./views/RelationBoard.vue'), meta: { title: '引用关系图', menu: '/relations' } },
```

```js
// web/src/navigation.js：ALL_NAV_ITEMS 增加（Connection 图标已导入），并加入 NAV_GROUPS.system（或 more，C 决定；不动 fixed 9 项）
relations: { route: 'relations', path: '/relations', icon: markRaw(Connection), label: '引用关系图' },
```

页面内部调用：`api('/relation-graph' + qs({ limit: 300 }))`；带 `?id=<资产id>` 进入页面时组件自动定位并高亮该节点；全局接口 404/失败且存在 `?id=` 时自动降级 `api('/assets/:id/refs')` + `fromRefsPayload`，并显示「降级数据源」提示。

## 3. 接口契约（只读）

`GET /api/relation-graph`（项目解析沿用 `routes/_ctx.js` 的 `withProject`：`?project=` / `x-project-id`）

| 参数 | 取值 | 默认 | 说明 |
|---|---|---|---|
| `category` | 逗号分隔分类，`/^[A-Za-z0-9_]{1,64}$/`，1–16 个 | 空（全部） | 节点与边按分类收敛；孤立/断链清单同步按分类收敛 |
| `depth` | 整数 1–6 | 2 | 仅在 `focus` 存在时生效（focus 无向邻域跳数） |
| `limit` | 整数 1–500 | 200 | 返回节点上限（孤立/断链清单同时受其与各自上限约束） |
| `isolated` | `0/1/true/false` | false | 仅孤立节点（无有效入/出边） |
| `broken` | `0/1/true/false` | false | 仅断链涉及节点；与 `isolated` 同时开启取并集 |
| `focus` | 资产 id（`/^[A-Za-z0-9_.:-]{1,128}$/`） | 空 | 不存在返回 404 |

非法/重复/越界参数统一 `400 { success:false, errors:[{field,message}] }`。只读模块仅有 `r.get('/relation-graph', ...)`，`POST` 返回 404；源码无写 SQL 动词。

响应 `data` 字段（紧凑，不含 `asset.data`）：

- `generated_at / project_id / read_only:true / source:"asset_relation+asset" / query{...}`
- `stats`: `asset_total / edge_total / category_count / isolated_total / broken_total / cycle_count / cycle_node_count / nodes_returned / edges_returned / truncated{nodes,edges,isolated,broken,cycles,scan} / categories[{category,assets,edges_out,edges_in,internal,isolated,broken,cycle_nodes}]`
- `nodes[]`: `{ id, category, biz_key, name, subtype, status, in_degree, out_degree, isolated, broken, in_cycle }`
- `edges[]`: `{ from, to, relation, in_cycle }`（`from`=引用方，`to`=被引用方）
- `isolated[]`: `{ id, category, biz_key, name }`（上限 200）
- `broken[]`: `{ kind:"missing_reference"|"dangling_relation", from_id, from_category, from_biz_key, relation, target_category, value, to_id }`（上限 200）
- `cycles[]`: 环成员 id 数组（Tarjan SCC，成员与环清单排序确定；上限 50）

## 4. 关键口径（与 `core/relations.js` 一致）

1. **边口径**：有效边直接读 `asset_relation`（由 `core/relations.js` `rebuildRelations` 生成）；`from = 引用方`、`to = 被引用方`、`relation = 引用字段路径`；自环边忽略。
2. **断链两类**：① `dangling_relation`：`asset_relation` 行端点已不在 `asset` 表；② `missing_reference`：`asset.data` 引用槽位（quest/npc/shop/treasure/map，与 `slotsOf` 同槽位）解析不到目标——解析规则同为 `category+biz_key`、怪物 `monsterKind` 唯一映射、道具 `original_<N>` 别名；歧义 kind 不解析。扫描上限 `MAX_SCAN_ASSETS=20000`，超限置 `truncated.scan=true`。
3. **孤立**：无任何有效入边且无有效出边（仅有断链引用仍记孤立，同时出现在断链清单）。
4. **成环**：Tarjan 强连通分量（>1 或自环）；前端 `detectCycles` 用同一算法，对服务端数据、筛选后子图、refs 降级数据均可独立复算。
5. **前端一致性**：`markAnomalies` 依据有效边重新计算入/出度、孤立、成环、断链标记；服务端字段仅作输入与统计展示，不盲信。
6. **布局**：SCC 缩点为 DAG 后按最长路径分层（左→右），层内按 `category,biz_key,id` 稳定排序；孤立节点与断链目标幽灵节点各占独立于主图的网格带；同层/回边走弧线，矩形不重叠，结果确定可复测。
7. **降级**：`fromRefsPayload(refs, rootAsset)` 使用 `GET /api/assets/:id/refs` 的 `out/in` 行（`from_*/to_*` 字段）合并构图、去重边、检测环；缺失端点/分类记悬空断链；保留 `prob/textRefs` 计数；`source='refs'`。

## 5. dev-board 登记、测试与提交

- 计划：`AB-PLAN-95`（`plan_21e19cfa-19b6-4190-8267-cadecbbeacb4`）`in_progress` → `done`，checklist 4 项已勾选；需求 `AB-REQ-99` / 验收 `A201`（`已验证（2026-12-30）`）。
- 测试脚本：`asset-board/tests/relation_graph.test.mjs`（端口 5221，临时项目隔离，`RELATION_GRAPH_TEST_PORT` 可覆盖）；`POST /api/scripts` 注册 `script_225ff5c0-4542-453f-84b7-d1fc97f3c756`，`POST /api/links` 关联 `AB-PLAN-95`：`link_6318ef4d-bf26-459f-a16e-248603c0655b`（`relation_type=verify`）。
- test_run：`run_1e014bf9-827f-4a43-9081-617c6bf23c35`（`POST /api/test-runs/run/script_225ff5c0-4542-453f-84b7-d1fc97f3c756`）→ **status=passed、exit_code=0、耗时 1206ms**，输出 **通过 107 / 失败 0**（见 `.dev-board/logs/run_1e014bf9-827f-4a43-9081-617c6bf23c35.log`）。
- 本地复核：`node asset-board/tests/relation_graph.test.mjs` → 通过 107 / 失败 0，exit 0；`vite build`（输出到 `temp/ca-vite-build`，不污染 `web/dist`）成功；两份 SFC 经 `@vue/compiler-sfc` parse/compileScript/compileTemplate 无错误。
- 提交：主提交 `57d223896e4d3e9e3235f2c028a5ccd05e9e19f9`（`feat(relation-graph): 全局引用拓扑与孤立资产排查视图（plan-95 / AB-PLAN-95 / AB-REQ-99 / A201）`，6 文件 +2681 行）；仅暂存本会话归属文件（上述 5 个新增文件 + 本交接）。未触碰 5280、未改 C 占用文件、未写真实项目数据。
