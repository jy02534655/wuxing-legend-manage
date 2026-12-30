# 交接 · P2 会话 E → 会话 C（AB-PLAN-23：R 层只读纳管与浏览）

> 写入者：会话 E（只写本文件）；读取者：会话 C / 集成回归。
> 契约来源：`docs/并行开发分工-P2-角色外观与R层只读-2026-12-30.md` §4.1、§7、§9、§11。
> 更新时间：2026-12-30。

## E-1～E-5 状态

| 编号 | 任务 | 状态 | 文件 / 证据 |
|---|---|---|---|
| E-1 | 归属登记 3 个 R 层只读源与格式指纹实测 | ✅ 完成 | `docs/文件权威源归属.md` §2.7（v1.11）：`original/npcs.json`、`maps.json`、`map_links.json`，asset-board 独占 / 只读 / 写回待议；实测 SPACE(2) / LF / 无 BOM，npcs 与 maps 无尾换行、map_links 有尾换行 |
| E-2 | 5 个只读分类导入适配 + publisher 剔除 + 持锁真实导入（先备份） | ✅ 完成 | `server/src/core/{importers/index.js,sourceIndex.js,publisher.js}`；真实库已导入 33 分类（170/1006/289/729/13），二次导入全 `unchanged`；备份 `backup/asset-board-pre-E2-2026-12-30T03-45-24-223Z.db`（另 `.asset-board/backups/asset-board-2026-12-30T03-45-24-558Z.db`） |
| E-3 | 替换 `routes/p2Original.js`：`/api/domain/original-npcs(/:id)`、`original-maps(/:id)` | ✅ 完成 | `server/src/routes/p2Original.js`（列表/详情/关联，详见下节） |
| E-4 | 替换两个只读浏览页 | ✅ 完成 | `web/src/views/OriginalNpcBoard.vue`、`OriginalMapBoard.vue`（分页/搜索/详情/「只读」徽标，无保存/发布/编辑控件） |
| E-5 | `tests/p2_original.test.mjs`（端口 5295）+ 本交接 | ✅ 完成 | 脚本见 §3；dev-board 脚本登记与 test_run 见 §5 |

## 1. 真实项目库导入（E-2）

- 项目：`我的传奇`（`proj_1111fe95-dcb4-4e88-ad3d-b9ce6f06cf21`，`E:/游戏/我的传奇`）。
- 过程：持 `.dev-board/locks/asset-board-live.lock` → `VACUUM INTO` 一致性备份到 `backup/` + `snapshot()` 到项目 `.asset-board/backups/` → `importSources({categories:[5 个只读分类]})` → 复跑验证幂等 → 释放锁。
- 结果：
  - `CATEGORIES.length = 33`；`category_def` 33；
  - 首次：`original_npc` 170、`original_dialog_page` 1006、`original_map` 289、`original_map_link` 729、`original_safe_zone` 13（`inserted` 合计 2207，`errors=[]`）；
  - 复跑：5 分类全部 `inserted=0 / updated=0 / unchanged=各自总数`；
  - `publisher.WRITABLE` 不含 5 个只读分类；`READONLY_BROWSE` 5/5 含「本期只读登记…只读浏览」文案；`computePublishDiff` 对这 5 类全部返回 `blocked`、`files=[]`。
- ⚠️ **5280 常驻进程提示**：导入时 5280 上运行的进程是改动前启动的旧代码，`/api/import/status` 仍显示 28 分类；**C 集成重启 5280 后即按 33 分类暴露**（库内数据已就绪）。本会话未重启该进程（非本会话启动）。

## 2. 接口实现与契约偏差（E-3）

`server/src/routes/p2Original.js` 导出 `express.Router()`，内部路径：
- `GET /original-npcs`：`{items:[Card],total,page,limit,facets,meta}`；Card `uid='onpc:<id>'`、`kind='original_npc'`、`badges:[{label:'只读',type:'info'}]`；支持 `q` / `page` / `limit`(默认 60 上限 200) / `sort` / `has_shop=1`；`facets` 额外给出 `has_shop`(96)、`dialog_pages`(1006)。
- `GET /original-npcs/:npcId`：`{original_npc_id,card,data,pages,shops,region}`；`pages` 由 `entry_page` BFS ∪ `reachable_page_ids` 得出，保留 `say/buttons/dialog_type`，按钮额外带 `destination_exists`/`terminal`；`shops` 来自 `data.shop.pages`，每个商品额外带 `item_exists`/`item_asset_id`（关联 `original_item` 台账）；`region` 额外带 `map_exists`/`map_asset_id`。
- `GET /original-maps`：`{items:[Card],total,page,limit,facets,meta}`；Card `uid='omap:<id>'`、`kind='original_map'`、`badges:[{label:'只读',...}]`；`facets` 额外给出 `regions`(2131)、`map_links`(729)、`safe_zones`(13)。
- `GET /original-maps/:mapId`：`{original_map_id,card,data,regions,exits,incoming,safe_zones}`；`regions` 读 `maps.json` 的 `root.regions`（按 `map_id` 过滤，不单列分类）；`exits`/`incoming` 来自 `original_map_link` 台账并附 `source_exists`/`destination_exists`/地图名/区域信息；`safe_zones` 来自 `original_safe_zone` 台账；14 条 `source_map_id=0` 的未解析移动连接被显式标 `source_exists=false`（仅出现在 `destination_map_id=630` 的 incoming），不伪造来源地图。
- 只读：模块只做 SELECT + 读只读源，不写文件/库。

### ⚠️ C 集成必读（当前工作树差异）

1. **路由挂载**：当前工作树的 `server/src/index.js` 只挂 `app.use('/api/domain', domainRoutes)`，且 `routes/domain.js` 里已有一份并行的 `P2 C-6` `/original-npcs` `/original-maps` 路由实现（未提交改动，不在 E 所有权内）。请 C 二选一收敛：
   - 在 `server/src/index.js` 中 **在 `domainRoutes` 之前** 增加 `app.use('/api/domain', p2OriginalRoutes)`（`import p2OriginalRoutes from './routes/p2Original.js'`），并移除 `domain.js` 中重复的 `P2 C-6` 段；或
   - 确认保留 `domain.js` 实现时，核对与本节字段口径差异（`p2Original.js` 才有 `destination_exists`/`item_exists`/`map_exists`/`facets.regions` 等增强字段）。
   - 分工约定是 `p2Original.js` 归 E、由 C-0 挂载；当前树未见 C-0 桩文件（`p2Original.js` 由本会话新建，视图桩同理由本会话直接落位）。
2. **前端路由**：当前 `web/src/router.js` 未包含 `/original-npcs`、`/original-maps`（也未建桩文件，已由本会话直接创建两个 `.vue`）。请 C 在 `router.js` 注册：
   - `{ path: '/original-npcs', component: OriginalNpcBoard, meta: { title: '原版 NPC', menu: '/original-npcs' } }`
   - `{ path: '/original-maps', component: OriginalMapBoard, meta: { title: '原版地图', menu: '/original-maps' } }`
   - 并在 `navigation.js` 更多分类区顶部附加 3 个 P2 入口（含「原版 NPC」「原版地图」）；`NAV_GROUPS.fixed` 保持 9 项。
3. **块外文件未改**：本会话未修改 `server/src/index.js`、`routes/domain.js`、`web/src/router.js`、`web/src/navigation.js`（分别属 C / 并行会话）。
4. **发布只读**：5 个分类在 `publisher.WRITABLE` 之外，发布 diff 返回 `blocked`；F 的「保存并发布」对只读分类应 `publishable=false`（分工 §4.4 已约定 `monster` / `equip_set` / 5 个 R 层分类）。

## 3. 独立测试脚本

```bash
node "E:/游戏/我的传奇管理台/asset-board/tests/p2_original.test.mjs"
```

- 端口 5295（`ORIGINAL_TEST_PORT` 可覆盖）；自起 mini express（只挂 `p2Original` + `withProject`）；临时注册库 + 临时项目仅复制 `resources/data/original/{npcs,maps,map_links}.json`。
- 覆盖：X1 归属登记与实测格式指纹；X2 33 分类 / 5 只读分类计数 170/1006/289/729/13 / 幂等导入 / `WRITABLE` 剔除 / `READONLY_BROWSE` 文案 / `computePublishDiff` 全 blocked；X3 `original-npcs` 列表/分页/搜索 + 全量 170 NPC 详情（pages/buttons 跳转链无断链、3132 条商店道具全部关联 `original_item`、区域地图存在）；X4 `original-maps` 列表 289 + 全量 289 详情（regions 2131 / exits 729 / incoming 729 / safe_zones 13，无断链，14 条未解析来源显式标注）；X5 两个只读页源码断言（只读徽标、无保存/发布/编辑控件、对话页与商店/区域/出入口/安全区展示）；X6 交接文件存在且含断言清单。
- 期望：全绿 exit 0（实测结果见 §5 回填）。

## 4. `run_all.mjs` 断言更新清单（仅 C 可写）

建议 C 在 Y 段（或独立调用本脚本）追加/合并以下断言（数据来自真实项目库，请用 `?project=`）：

1. 分类与只读：
   - `CATEGORIES.length === 33`（或 `GET /api/import/status` 的 `total_categories === 33`）；
   - 真实库 5 个只读分类资产计数：`original_npc=170`、`original_dialog_page=1006`、`original_map=289`、`original_map_link=729`、`original_safe_zone=13`；
   - `GET /api/publish/diff` 对 5 个 R 层分类各返回 `blocked`，文案含「本期只读登记」；5 分类无 `files` 待写回。
2. 领域接口：
   - `GET /api/domain/original-npcs?limit=200` → `total=170`、`items.length=170`，卡片 `uid` 前缀 `onpc:`、`kind='original_npc'`、`badges` 含「只读」，`facets.has_shop=96`、`facets.dialog_pages=1006`；
   - `GET /api/domain/original-npcs/13` → `pages` 含入口页 5 与跳转页、`buttons` 的 `destination_exists` 正确、`shops[0].items[0].item_exists=true`、`region.map_exists=true`；
   - `GET /api/domain/original-maps?limit=200&page=1/2` → `total=289`、两页合计 289，卡片 `uid` 前缀 `omap:`、`kind='original_map'`、`badges` 含「只读」，`facets.regions=2131`、`facets.map_links=729`、`facets.safe_zones=13`；
   - `GET /api/domain/original-maps/1` → `regions.length>0`、`exits`/`incoming` 为数组、`safe_zones.length>0`；
   - `GET /api/domain/original-maps/630` → `incoming` 中 14 条 `source_exists=false` 且 `source_map_id=0`（如实标注未解析来源，不伪造地图名）。
3. 只读页接线（源码断言）：
   - `web/src/views/OriginalNpcBoard.vue` / `OriginalMapBoard.vue` 存在，均含「只读」徽标与对应 `/domain/original-*` 调用，且不含保存/发布按钮（`save-and-publish`、`/publish`、`api('/assets`、编辑器组件）；
   - `web/src/router.js` 含 `/original-npcs`、`/original-maps` 路由（C-0 注册后断言）；`navigation.js` 更多分类区含两个 P2 入口且 `NAV_GROUPS.fixed` 仍为 9 项。
4. 脚本可直接 `import` 本文件复用（若 C 选择合并），或由 C 在 Y 段调用 `node tests/p2_original.test.mjs` 结果并入回归。

## 5. dev-board 登记与测试记录（已回填）

- 脚本登记：`script_053be9e3-3940-4adc-aaa9-41cc31ad8d99`（「P2 会话 E：R 层只读纳管与浏览契约用例（X 段）」，`type=integration`，`gate=none`，`timeout=600`，`client_request_id=ab-plan-23-p2-original-script`）
- 关联计划：`link_d333f3ff-59fc-411a-bd55-12ea29273f33` → `plan_c6ec737a-9750-4ae1-87b0-c34b137a560b`（AB-PLAN-23，`relation_type=regression`）
- test_run：`run_8b93588e-f1a0-4033-9ab2-f6dd870e4c3a`，`status=passed`，exit 0，耗时 25.8s，断言 74 通过 / 0 失败（经 dev-board `POST /api/test-runs/run/:scriptId` 触发）
- 前端编译守卫：`cd asset-board/web && npm run build` exit 0

## 6. 阻塞 / 风险

- 无后端阻塞；`p2Original.js` 可在当前 mini express 夹具中独立全绿。
- C 集成需处理 §2 的 1/2 两项挂载与路由收敛（所有权在 C），并在 5280 重启后核对 33 分类与真实接口计数。
- 只读分类仍可能在「分类与字段 / 通用编辑器」页面被尝试编辑：E 不改该页（不在所有权内），发布链路已 blocked；建议 C/F 在只读分类上不提供保存/发布入口（F 的 `publishable=false` 覆盖 5 个 R 层分类）。
