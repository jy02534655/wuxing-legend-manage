# 交接 · P2 会话 F → 会话 C（AB-PLAN-24：全局搜索与保存并发布）

> 写入者：会话 F（只写本文件与 §2 分配给我的文件）；读取者：会话 C / 集成回归。
> 契约来源：`docs/并行开发分工-P2-角色外观与R层只读-2026-12-30.md` §2、§4、§8、§9、§10（A128 / A129）。
> 更新时间：2026-12-30。

## 1. F-1～F-5 交付状态

| 任务 | 状态 | 文件 |
|---|---|---|
| F-1 `/api/search` | **完成**（测试全绿） | `asset-board/server/src/routes/p2Search.js`（路由内定义 `GET /search`，挂载方式 `app.use('/api', p2Search)`） |
| F-2 搜索页 + 顶栏入口 | **完成**（含路由条件回退，`/search` 当前可达） | `asset-board/web/src/views/SearchBoard.vue`、`asset-board/web/src/App.vue`（顶栏 `.global-search` → `/search?q=`；`router.js` 未注册时自动 `router.addRoute` 回退） |
| F-3 DetailDialog 契约 | **完成** | `asset-board/web/src/components/DetailDialog.vue`（`publishable` 默认 `false`；`save-and-publish` emit；footer 仅在 `publishable=true` 显示「保存并发布」；原关闭/footer 入口保留） |
| F-4 面板「保存并发布」 | **完成** | `asset-board/web/src/components/panels/ItemDetailPanel.vue`、`MonsterDetailPanel.vue`、`SetDetailPanel.vue` |
| F-5 测试与交接 | **完成**（脚本已登记并关联 AB-PLAN-24，见 §5） | `asset-board/tests/p2_search_publish.test.mjs`（端口 5294）、`docs/交接-P2-F到C.md` |

### F-1 接口口径

- `GET /api/search?q=<≥2>&limit=<默认30，上限100>&kind=item|monster|set|map|quest|npc|asset&project=<pid>`
- 返回 `{ success:true, data:{ items:[Card], total, q } }`；`items[]` 含契约字段
  `uid/kind/title/subtitle/source/asset_id/image/category/snippet`，并补充 Card 兼容字段 `biz_key/source_category/status/updated_at/badges/stats`。
- 跨 R 层 / Demo 层 / 其他分类：`asset` 表全分类 LIKE（`name/biz_key/search_text/data`），`kind` 映射：
  `original_item|item→item`、`original_monster|monster→monster`、`equip_set→set`、`map|original_map|original_map_link|original_safe_zone→map`、`quest→quest`、`npc|original_npc|original_dialog_page→npc`、其他→`asset`。
- 安全：全部 SQLite 参数绑定；`% _ \` 转义 + `ESCAPE '\'`；`q<2` 返回 400（`field=q`）；非法 `kind` 返回 400；`limit` 解析后夹到 1..100。
- 实测关键词：「木剑」命中运行期道具（`original_item`，uid `ri:*`）；「比奇」命中 `original_map` / `map`；「药店」命中 `original_npc`（170 NPC 导入后）。

### F-2 搜索页与顶栏

- `SearchBoard.vue`：`q` 与 `kind` 写入 URL query；kind radio 过滤；结果左图右文 + snippet；空态/错误态明确；
  跳转口径：
  - `item` → `/items?detail=<uid>`；`monster` → `/monsters?detail=<uid>`；`set` → `/sets?detail=<uid>`；`map` → `/maps?detail=<uid>`；
  - `quest` → `/quests?detail=<biz_key>`；`npc`（Demo `npc`）→ `/npcs?detail=<biz_key>`；
  - `original_npc` → `/original-npcs?detail=<biz_key>`；`original_map` → `/original-maps?detail=<biz_key>`；
  - 其他分类 → `/catalog/<category>/<asset_id>`。
- `App.vue` 顶栏新增搜索框（≥2 字回车或点击进入 `/search?q=`）；`NAV_GROUPS.fixed` 仍为 9 项，未改导航结构。
- 路由保护：因 `router.js` 属 C 独占且开工时发现 C-0 尚未写入 `/search`，`App.vue` 在模块加载时检查 `router.resolve('/search').matched.length`，为空才 `router.addRoute({ path:'/search', name:'p2-search-fallback', component: SearchBoard, meta:{title:'全局搜索'} })`；C 在 `router.js` 补静态路由后该回退自动跳过，不产生重复路由。

### F-3 / F-4 保存并发布（严格三步）

- `DetailDialog.vue`：新增 `publishable`（Boolean，默认 false）与 `save-and-publish` emit；默认 footer 在 `publishable=true` 时追加「保存并发布」。
- `ItemDetailPanel.vue` / `MonsterDetailPanel.vue`：
  1. **PUT 草稿**：按钮不直接拼数据/不直写文件，而是触发现有 `ObjectEditor` 的「保存（草稿）」按钮（`ObjectEditor` → `saveWithRename` → `PUT /api/assets/:id`）；`@saved` 收到已保存资产后才继续。
  2. **diff 二次确认**：`POST /api/publish/diff { asset_ids:[id], include_prob:false, include_config:false }`，用 `ElMessageBox.confirm` 展示文件/字段 old→new（`buildDiffSummary`），用户确认前不调用 publish；无变更/被 blocked 时只提示不发布。
  3. **发布**：确认后 `POST /api/publish { asset_ids:[id], include_prob:false, include_config:false }`；不绕过 diff / 事务 / 回归钩子。
- 只读分类（`equip_set`、`original_npc`、`original_dialog_page`、`original_map`、`original_map_link`、`original_safe_zone`、`monster`）：
  `canPublish(asset) === false` → 不渲染「保存并发布」按钮；`SetDetailPanel`（equip_set 专用）无任何 publish API/按钮。
- 原「保存草稿（ObjectEditor）」「去发布（各列表页 footer）」入口未改动、未删除。

## 2. 交接给 C 的接线缺口（重要，当前工作区实测）

开工时按分工文档约定「C-0 已建桩」核对工作区，实测 C-0 尚未完全落地（未改 C 的独占文件，只在此登记）：

1. **后端挂载**：`asset-board/server/src/index.js` 当前仍为
   `import searchRoutes from './routes/search.js'; app.use('/api/search', searchRoutes);`
   （且工作区存在未跟踪的 `routes/search.js`），未挂载 `routes/p2Search.js`。
   请 C 在 `index.js` 改为：
   ```js
   import p2Search from './routes/p2Search.js';
   app.use('/api', p2Search);
   ```
   并移除/停止使用旧的 `routes/search.js`（避免两份搜索实现并存；旧文件非 F 所有，F 未删除）。
2. **前端路由**：`asset-board/web/src/router.js` 当前未导入 `SearchBoard.vue`、未注册 `/search`；F 未改 C 独占的 `router.js`，已在 `App.vue` 加条件回退注册（见 §1 F-2），当前 `/search` 已可达。建议 C 在 C-0/C-5 仍补静态路由（回退会自动跳过）：
   ```js
   import SearchBoard from './views/SearchBoard.vue';
   // routes:
   { path: '/search', component: SearchBoard, meta: { title: '全局搜索' } },
   ```
   顶栏入口已在 `App.vue` 指向 `/search`；无需新增导航分组，9 固定一级保持不变。
3. 未发现其他阻塞；`p2_search_publish.test.mjs` 已 44/44 全绿（含路由可达断言：`router.js` 静态注册或 `App.vue` 条件回退二者其一）。

## 3. `run_all.mjs` 断言更新清单（仅 C 可写）

建议 C 在 Y 段合并以下断言（可直接复用 `tests/p2_search_publish.test.mjs` 的断言函数或口径）：

- `/api/search`：
  - `q<2` → 400 + `errors[0].field === 'q'`；非法 `kind` → 400；
  - `q=木剑` 命中 `kind=item` 且 `category=original_item`、uid `ri:*`、`snippet` 含关键词；
  - `q=比奇` 跨分类命中 `kind=map`；`q=药店` 命中 `kind=npc`（`original_npc`）；
  - 结果字段齐：`uid/kind/title/subtitle/source/asset_id/image/category/snippet`，`image.missing` 为 boolean；
  - `kind` 过滤生效；`limit=1` 生效、`limit>100` 封顶 100；`total` 为过滤后总数；
  - 注入/通配符：`' OR 1=1 --`、`%%`、`木剑' OR '1'='1` 均 200 且不返回注入结果。
- 前端接线（源码断言，不占端口）：
  - `SearchBoard.vue` 存在，调用 `/search`，有 kind 过滤、跳转映射、空态/错误态；
  - `App.vue` 有顶栏搜索入口指向 `/search`；`navigation.js` 固定一级仍为 9 项；
  - `router.js` 注册 `/search` → `SearchBoard`（C 补路由后应通过）；
  - `DetailDialog.vue`：`publishable` 默认 false、`save-and-publish` emit、`v-if="publishable"`「保存并发布」、原关闭入口保留；
  - `ItemDetailPanel.vue` / `MonsterDetailPanel.vue`：只读分类集合、`canPublish` 按钮隐藏、`ObjectEditor` 保存草稿（PUT）→ `@saved` → `POST /api/publish/diff` + `ElMessageBox.confirm` 展示 diff → 确认后 `POST /api/publish` 且 `include_prob/include_config=false`；diff 调用位置早于 publish；
  - `SetDetailPanel.vue` 无保存并发布按钮/无 publish API（equip_set 只读）。

## 4. 契约偏差 / 说明

- 面板的「保存并发布」按钮放在属性页签内（ObjectEditor 下方），而不是只依赖 `DetailDialog` footer：
  列表页（`ItemList.vue`/`MonsterList.vue`/`SetList.vue`）不在 F 的文件所有权内，F 未改它们；
  通过面板内按钮 + `DetailDialog` 可选契约同时满足「原 footer 入口不变」与「只读隐藏」。
- `MonsterDetailPanel` 中 `monster`（Demo 层 .tres）按 §4.4 设为不可发布；`original_monster` 可发布。
- 搜索只读，不写任何源文件；不引入新依赖。

## 5. dev-board 登记与测试记录

- 测试脚本：`asset-board/tests/p2_search_publish.test.mjs`（命令 `node "E:/游戏/我的传奇管理台/asset-board/tests/p2_search_publish.test.mjs"`，端口 5294）。
- 脚本已登记：`script_52dc791b-7043-422f-8bf7-104d7c5b3259`；关联 `AB-PLAN-24`：`link_5c2497ea-dd29-4ddd-9a30-5b14571106d5`（`relation_type=verify`）。
- dev-board 触发测试记录：`run_daf10e67-7532-4850-8cc5-5e0c4651564b` — **status=passed，exit_code=0，44 通过 / 0 失败，耗时 26.3s**（stdout 52 行，日志 `.dev-board/logs/run_daf10e67-7532-4850-8cc5-5e0c4651564b.log`）。
- 本地直接运行 `node asset-board/tests/p2_search_publish.test.mjs`：44 通过 / 0 失败；`cd asset-board/web && npm run build` exit 0。
<!-- FILL-AFTER-DEVBOARD -->
