# 交接 · 会话 BW → D 与 C（AB-PLAN-91：地图真缩略图前端渲染与缓存，M02 / R6）

> 写入者：会话 BW（独占写 `asset-board/web/src/lib/mapThumbCache.js`（新）、`asset-board/web/src/components/MapThumb.vue`（新）、`asset-board/tests/map_thumb.test.mjs`（新）、本文件；以及 dev-board 脚本登记/关联/test_run/计划状态）。
> 依据：`docs/并行开发分工-跨仓收口与核心视图四会话-2026-12-30.md` §3、`AB-REQ-95` / `A197`、BQ 清单 M02、用户原始需求 R6（地图缩略图与大致怪物分布）。
> 计划：`AB-PLAN-91`（`plan_dbfb39a2-cb43-41a9-b5de-9b649e68f12e`）；需求：`AB-REQ-95`；验收：`A197`。
> **BW-0 只读核对结论**：开工时 `asset-board/web/src/components/MapThumb.vue` 在工作树与 git 中均**不存在**（`glob` 无匹配），故按分工由 BW 独占新建；未覆盖任何 D 已落盘文件。
> **红线自查**：**未修改** `web/src/views/MapList.vue`、`server/src/routes/domain.js`、`web/src/router.js`（也未改 `MapDetailPanel.vue`、`App.vue`、`routes/p2Maps.js`）；**未重启 5280**（作业期间 5280 未监听，未对活服务下任何结论）；未写真实库/游戏仓（测试使用独立临时项目与临时数据目录）；仅 `git add` 本会话 4 个独占路径，commit message 带 `plan-91`。

## 1. 交付物（BW-1 / BW-2 / BW-3）

| 编号 | 文件 | 说明 |
|---|---|---|
| BW-1 | `asset-board/web/src/lib/mapThumbCache.js`（新） | 按 `source_hash` 内容寻址缓存已渲染缩略图（`data_url` + `width/height/downsampled/total_cells/saved_at/seq`）。优先 IndexedDB（库 `assetboard-map-thumbs`，store `thumbs`，keyPath `source_hash`）；IndexedDB 缺失/open 失败/运行期报错自动降级为内存 `Map`，`get/put/evictOld` 语义一致且不抛未处理异常。导出 `createThumbCache`（可注入 mock `indexedDB`）与默认单例 `getCachedThumb`/`putCachedThumb`/`evictOld`/`removeCachedThumb`/`isThumbCacheDegraded`。拒绝空 hash 或无 `data_url` 的坏条目；`evictOld(limit)` 按 `saved_at/seq` 淘汰最旧条目并返回移除数量；不同 `source_hash`（新版本瓦片包）天然不命中旧图。 |
| BW-2 | `asset-board/web/src/components/MapThumb.vue`（新） | 调用 `GET /api/domain/maps/:assetId/thumb-data` → `normalizeThumbData` 校验契约 → 按 `source_hash` 查缓存；未命中时加载 `atlas_urls` 并在 Canvas 用 `drawImage(img, sx, sy, sw, sh, dx, dy, cellW, cellH)` 绘制真瓦片（非假图/不借用他图），`canvas.toDataURL('image/png')` 后写入缓存并 `evictOld()`；`cells > 4096`（或后端 `downsampled`）走确定性等步长降采样并显示「已降采样 x/y 单元格」；SVG 热点覆盖层按网格坐标展示怪种/区域/出入口（另含入口点/玩家出生/BOSS 祭坛/安全区），点击 `emit('hotspot-click', payload)`；`loading`/`error`（含重试）/`empty` 显式占位，缺数据不渲染 `fallback_url` 假缩略图。普通 `<script>` 块导出纯函数（`normalizeThumbData` / `sampleCells` / `planThumbCells` / `computeCanvasSize` / `buildHotspots` / `hotspotCounts` / `hotspotEvent` / `placeholderText`）供 Node 测试直接 import。 |
| BW-3 | `asset-board/tests/map_thumb.test.mjs`（新）+ 本文件 | 端口 5225，共 **77 通过 / 0 失败（exit 0）**：`[1]` 缓存命中/失效/淘汰/内存降级（含 open 抛错与 onerror 两种降级）；`[2]` thumb-data 归一化、4096 阈值降采样（4096/4097/5000/自定义 maxCells）、Canvas 尺寸、区域/怪种/出入口热点聚合与 `hotspot-click` 契约、缺数据占位文案；`[3]` 临时 5225 服务 + 临时项目 + 合成 5000 单元格瓦片包（`spec.json`+`cells.json.gz`+`frames.json.gz`）实测 `thumb-data` 契约（sha256 `source_hash`、5000→2500 降采样、`atlas_urls`、缺包 `missing/no_spec`、未知资产 404）；`[4]` 组件源码接线与 `@vue/compiler-sfc` parse/compileScript/compileTemplate 静态编译断言。 |

## 2. 给 D 的一行 `MapList.vue` 接线示例（D 独占文件，BW 未改）

列表/表格缩略图（推荐列表卡片先不加载热点详情，避免每卡额外一次 `/domain/maps/:assetId`；传 `:show-hotspots="false"`）：

```vue
<!-- MapList.vue 表格「图」列或卡片图位（row 为 /domain/maps 返回的 map card，含 row.asset_id） -->
<MapThumb :asset-id="row.asset_id" compact :show-hotspots="false" />
```

若卡片也要展示怪种/区域/出入口热点并联动详情，直接省略 `show-hotspots`（默认 `true`，组件自动补拉 `/api/domain/maps/:assetId` 地图数据）：

```vue
<MapThumb :asset-id="row.asset_id" compact @hotspot-click="(e) => openItem(row)" />
```

- `import MapThumb from '../components/MapThumb.vue';`（相对 `views/MapList.vue`）。
- 若需把热点事件转成打开刷怪区/出入口页签，可在 `MapList.vue` 增加处理器并在 `openItem(row)` 后按 `e.type === 'region' | 'kind' | 'exit'` 切 `activeTab`（`spawn` / `exits` / `hotspot`）；事件字段见 §4。
- 原 `PreviewImage` 可保留为首图兜底展示，但 `MapThumb` 缺数据时显式占位、不借用其他地图图片。

## 3. 给 C 的挂载说明（C 独占文件，BW 未改）

1. **无需新增路由/导航**：`MapThumb.vue` 不是独立页面，是 D 的 `MapList.vue` / `MapDetailPanel.vue` 内嵌组件；C **无需改 `router.js` / `navigation.js` / `App.vue`**，也无需新增后端挂载（`GET /api/domain/maps/:assetId/thumb-data` 已在 `routes/domain.js:966` 就绪）。
2. **集成时保留本会话两个前端文件**：`web/src/lib/mapThumbCache.js`、`web/src/components/MapThumb.vue`；C 构建 `npm run build` 后只要 D 在 `MapList.vue`/`MapDetailPanel.vue` 引入 `MapThumb` 即随包打包。
3. **`MapDetailPanel.vue` 挂载示例**（信息最全：直接复用面板已有的 `asset.data` / `data.exits` / `data.entry_spawns`，无需二次拉取）：

```vue
<MapThumb
  :asset-id="data.asset_id"
  :map-data="asset?.data || null"
  :exits="data.exits || null"
  :entry-spawns="data.entry_spawns || null"
  @hotspot-click="onThumbHotspot"
/>
```

```js
import MapThumb from '../MapThumb.vue';
function onThumbHotspot(e) {
  if (e.type === 'region' && e.region_id) selectRegion(e.region_id);
  else if (e.type === 'kind' && e.kind) toggleKind(e.kind);
}
```

4. **集成后复验点**（5280 未由 BW 重启；以下需 C/D 构建并重启后浏览器复验）：`/maps` 卡片/表格显示真瓦片缩略图；热点页签显示区域/怪种/出入口标记且点击能联动刷怪区或怪种筛选；缺瓦片包地图显示「无缩略图数据 + 缺 spec/cells/frames 说明」占位；同一地图二次打开命中 IndexedDB 缓存（显示「缓存命中」）；>4096 单元格地图显示「已降采样」标签。
5. **测试同步提示**：本会话未改 `tests/run_all.mjs`；`map_thumb.test.mjs` 已独立登记 dev-board 脚本。C 如将其并入 `run_all.mjs`，注意脚本会临时占用 5225 端口并 spawn 临时服务（已用最小净化环境变量，规避 dev-board 运行器环境变量继承导致的 node 启动崩溃）。

## 4. 契约（MapThumb props / emit / 缓存 / 热点）

### 4.1 `MapThumb.vue` props / emit / expose

| 名称 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `assetId` | String/Number（必填） | — | 地图资产 id 或 biz_key（透传给 `thumb-data` 与 `/domain/maps/:assetId`） |
| `mapData` | Object | `null` | 地图原始 data（`spawn_regions` / `spawn_points` / `external_links` / `entry_spawns` / `player_spawn_grid` / `boss_altar_grid` / `local_safe_rect`）；传入后不再自动拉取地图详情 |
| `exits` | Array | `null` | 显式出入口列表（`[{grid:[x,y], label, target_map, target_spawn}]`）；也可由组件自动拉取的 detail.exits 提供 |
| `entrySpawns` | Array/Object | `null` | 显式入口点（`[{key,label,grid:[x,y]}]` 或对象映射） |
| `showHotspots` | Boolean | `true` | 是否加载/展示热点；列表场景建议传 `false` |
| `compact` | Boolean | `false` | 紧凑模式（Canvas 最大宽取 `min(160, maxWidth)`） |
| `maxCells` | Number | `4096` | 前端降采样阈值 |
| `maxWidth` | Number | `256` | Canvas 输出最大宽（最大边硬上限 512） |
| emit `hotspot-click` | 事件 | — | 点击区域矩形/热点圆点触发，载荷见 4.3 |

- `defineExpose({ load, reload })`；`status` 内部态 `idle | loading | ready | empty | error`；错误占位带「重试」按钮。
- 占位原因：`no_spec`（缺 `spec.json`）→「缺少地图瓦片包规格（spec.json），无缩略图数据」；`no_cells` / `no_frames` 对应文案；空 cells/无效响应 → `no_data`；未知地图/404 → error 占位。**任何缺失都不把 `fallback_url` 当缩略图渲染**。

### 4.2 缓存 API（`web/src/lib/mapThumbCache.js`）

- `createThumbCache({ indexedDB, dbName, storeName, maxEntries = 60, forceMemory })` → `{ get, put, evictOld, remove, clear, isDegraded, size, maxEntries }`。
- `get(source_hash)` → `entry | null`；`entry = { source_hash, data_url, width, height, downsampled, total_cells, saved_at, seq }`。
- `put(source_hash, { data_url, width, height, downsampled, total_cells })` → `boolean`（空 hash/空 data_url 返回 false，不写缓存）。
- `evictOld(limit = maxEntries)` → `Promise<number>` 被淘汰条数（保留最新 `limit` 条，按 `saved_at/seq` 最旧先删）。
- 降级：`indexedDB` 不存在 / `open` 同步抛错 / `open onerror` / 事务失败 → `isDegraded() === true`，自动转内存 `Map`（put/get/evictOld 仍可用）。

### 4.3 热点与 `hotspot-click` 契约

- 热点类型 `type`：`region`（区域，带 `rect`）、`kind`（怪种）、`exit`（出入口）、`entry`（入口点）、`player`（玩家出生）、`boss`（BOSS 祭坛）、`safe`（安全区）。
- 聚合规则：`region` 取 `spawn_regions[].rects[0]` 中心（无坐标跳过，不臆造）；`kind` 合并 `spawn_regions[].pool` 与 `spawn_points[].kinds`，锚点优先取真实 `spawn_points[].grid_pos`，其次区域中心；`exit` 取 `external_links[].grid`；空数据返回空数组。
- 事件载荷（`hotspotEvent`）：必有 `{ type, id, label, x, y, grid_x, grid_y, asset_id, source_hash }`（`x/y` 为地图网格坐标，`grid_x/grid_y` 为同值别名）；按类型附加 `kind` / `region_id` / `target_map` / `target_spawn` / `is_boss` / `is_safe` / `rect`。
- 示例：`{ type: 'exit', id: 'exit_0', label: '前往洞穴 → cave_1', x: 50, y: 60, grid_x: 50, grid_y: 60, target_map: 'cave_1', target_spawn: 'from_town', asset_id: 'ast_...', source_hash: '...' }`；`{ type: 'region', id: 'town_core', region_id: 'town_core', label: '城镇中心', x: 50, y: 25, rect: [0,0,100,50], is_safe: true, ... }`；`{ type: 'kind', id: 'chicken', kind: 'chicken', region_id: 'town_core', ... }`。

### 4.4 后端 `thumb-data` 契约（只读，未改）

`GET /api/domain/maps/:assetId/thumb-data`（`assetId` 支持资产 id 或 biz_key）→ `{ success: true, data: { asset_id, biz_key, source_hash, width, height, tile_w, tile_h, grid_w, grid_h, cells:[{x,y,atlas,page,sx,sy,sw,sh,library,atlas_path}], atlas_urls, fallback_url, too_large:false, downsampled, total_cells, missing:false } }`；缺包/缺文件返回 `{ missing: true, reason: 'no_spec' | 'no_cells' | 'no_frames', fallback_url }`；未知资产 404。后端 >4096 已先抽样（`step=ceil(total/4096)`），前端 `planThumbCells` 仍在收到 >4096 原始 cells 时再抽样并保留后端 `downsampled` 标记。

## 5. 验证与 dev-board 记录（如实）

- 本地直跑：`node "E:/游戏/我的传奇管理台/asset-board/tests/map_thumb.test.mjs"` → **通过 77 / 失败 0，exit 0**（端口 5225；临时项目与合成瓦片包位于系统临时目录，不写真实 `.asset-board` 库/游戏仓）。
- SFC 静态编译：`@vue/compiler-sfc` `parse` / `compileScript`（普通 script + script setup）/ `compileTemplate` 均无错误。
- dev-board 脚本登记：`script_ce176c02-7587-4e59-a895-a130b86e8b41`（`POST /api/scripts`，client_request_id=`ab-plan-91-bw-map-thumb-script-v1`，type=integration，timeout=180，gate=none）。
- 计划关联：`link_f78982c8-989e-417e-a2eb-cd99d57bd507`（`POST /api/links`，source_type=plan → `plan_dbfb39a2-cb43-41a9-b5de-9b649e68f12e`，relation_type=verify）。
- dev-board 触发（终跑）：`run_b2d4cfeb-6e1e-4217-8f4f-469277a172e1` — **status=passed / exit_code=0 / 耗时 1229ms**（本地直跑同结果 77/0；触发前 `/api/health` `running=0, queued=0, retrying=0`，无排队/跳过）。
- 计划：`AB-PLAN-91` 已置 `done`（checklist 4/4 ☑，`closure_gaps=[]`，`test_run_total=1 / test_passed_total=1`）；验收 `A197` 经 REST 置 `已验证（2026-12-30）`（`coverage=covered`，字段级 change_log 由服务端写入）。
- 提交：仅 `git add` 本会话 4 个独占路径，主提交 `b50a63a3fbf67ff58b9811ec3520a726f7554893`（`b50a63a`，message 带 `plan-91` / `AB-PLAN-91` / `AB-REQ-95` / `A197`）；本行哈希回填为后续文档提交。

## 6. 已知限制与注意事项

1. **未做真实浏览器交互/视觉自动化**：本会话未重启 5280（作业期间 5280 不可达），验证为纯函数单测 + 真实临时 5225 HTTP 契约 + SFC 静态编译；Canvas 实际出图与热点点击视觉需 C/D 构建并重启后在 `/maps` 复验。
2. **列表性能**：`MapThumb` 默认 `showHotspots=true` 且未传 `mapData/exits` 时会额外请求一次 `/api/domain/maps/:assetId` 取刷怪区/出入口；60 卡列表建议传 `:show-hotspots="false"` 或显式 `:map-data`，详情弹窗传 `mapData` 最完整。
3. **缓存键为 `source_hash`（内容哈希）**：同一瓦片包内容相同则跨地图/跨会话复用；瓦片包内容变更 → `source_hash` 变化 → 自动未命中并重绘，旧 hash 由 `evictOld()`（默认保留 60 条）淘汰。
4. **Canvas 尺寸**：按 `width×tile_w : height×tile_h` 保持地图宽高比，最大边 512；`drawCells` 使用 `imageSmoothingEnabled=false` 保证像素瓦片清晰。
5. **热点坐标缺失**：无 `rects/grid_pos/grid` 的区域/出入口不生成热点（不伪造坐标）；旧 `spawn_points` 地图已兼容聚合。
