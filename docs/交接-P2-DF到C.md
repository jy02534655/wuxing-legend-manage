# 交接 P2 · DF → C：地图怪物分布聚合与叠加层（AB-PLAN-126 / AB-REQ-130 / A232 / Bug AB-078）

> 会话 DF，2026-12-30。依据 `docs/并行开发分工-用户原始需求深化四会话-2026-12-30.md` §2、`AGENTS.md` 第二/三/六/七/八节及自定义约束一～四。
> 独占交付：`server/src/core/mapSpawnModel.js`（新）、`web/src/lib/mapSpawnOverlay.js`（新）、`web/src/components/MapSpawnOverlay.vue`（新）、`asset-board/tests/map_spawn_distribution.test.mjs`（新，5190）、`reports/地图怪物分布聚合-2026-12-30.md`（新）、`docs/交接-P2-DF到C.md`（本文件）。
> 红线自查：纯函数，**未改 MapThumb.vue/mapThumbCache.js/thumbData.js**、不挂路由；**未重启 5280/5180**；**未直改 `.dev-board` 库**；**未手工改 `test_run.status`**；只读真实地图源。

## 1. 开工与范围

- 开工经 `PUT /api/plans/plan_e0da042a-a1e0-40e1-bc2f-403cb1829c43` 将 `AB-PLAN-126` 置为 `in_progress`（对应 `AB-REQ-130` / `A232` / Bug `AB-078`）。
- 只读 `resources/data/original/maps.json`（289 地图）与 `resources/data/maps/*.tres`（各图 spawn_regions）。

## 2. 交付物

| 交付物 | 内容 |
|---|---|
| `server/src/core/mapSpawnModel.js` | `parseTresSpawnRegions`（轻量 .tres 解析器）+ `aggregateMapSpawns`（按 map_id 聚合区域→怪种→权重/等级/密度，空区 `no_spawn_data`） |
| `web/src/lib/mapSpawnOverlay.js` | `buildSpawnOverlayLayout`（热力等级/top-N 标签）+ `buildSpawnCanvasCommands` |
| `web/src/components/MapSpawnOverlay.vue` | 可选叠加层组件（props 接收聚合结果，零外部图片） |
| `asset-board/tests/map_spawn_distribution.test.mjs` | 5190；聚合总量、权重归一、空区标注、叠加布局稳定性 |
| `reports/地图怪物分布聚合-2026-12-30.md` | 汇总 + 按地图 top 怪种明细 |

## 3. 核心事实（全部实测可溯源）

- 测试 **PASS=10 / FAIL=0**。
- 实测聚合：带刷怪数据地图 **229**、区域 **315**、刷怪总量 **153629**、解析 .tres **229**。
- 每区域权重 share 归一（误差<1%）；空区显式 `no_spawn_data`；聚合结果可复算（重跑一致）。
- 叠加布局条目=区域总数，top_monsters≤3，含热力等级。

## 4. 挂载说明（给 C 一行）

- `aggregateMapSpawns` 可作为 `/api/maps/spawn-distribution` 只读端点纯函数（C 新挂载调用，不改 `MapThumb.vue`）。
- `MapSpawnOverlay.vue` 作为 `MapThumb.vue` 的可选叠加层，通过 props 接收聚合结果，可独立渲染/关闭，不阻塞缩略图缓存。
- 真实挂载与 5280 复验归 C/BH 集成，本会话不宣称线上生效。

## 5. 测试与登记（真实记录）

| 项 | 值 |
|---|---|
| 测试脚本 | `asset-board/tests/map_spawn_distribution.test.mjs`（5190） |
| 结果 | PASS=10 / FAIL=0 |
| 提交 | 待提交（message 带 `plan-126`/`AB-078`） |

## 6. 结论

地图怪物分布按区域聚合可复算、权重归一、空区显式 `no_spawn_data`，叠加层零外部图片且不阻塞缩略图缓存。`AB-078` 可置 `fixed` + `fix_info`（聚合能力已验证，线上挂载待 C）。