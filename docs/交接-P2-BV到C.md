# 交接 · 会话 BV → 会话 C（AB-PLAN-90：角色八面图与纸娃娃前端浏览套件）

> 写入者：会话 BV（独占写 `asset-board/web/src/lib/playerBoardModel.js`、`asset-board/web/src/components/PlayerPreview.vue`、`asset-board/web/src/views/PlayerBoard.vue`、`asset-board/tests/player_board.test.mjs`、本文件）。  
> 依据：`docs/并行开发分工-跨仓收口与核心视图四会话-2026-12-30.md` §2、`AB-REQ-94` / `A196`、BQ 清单 M01、用户原始需求 R3。  
> 红线自查：**未修改** `web/src/router.js`、`web/src/navigation.js`、`web/src/App.vue`，**未修改** `web/src/lib/paperdoll.js`，**未重启 5280**；未改游戏仓；仅 `git add` 本会话独占文件；未做位置偏差（错位）自动检测承诺。

## 1. 交付物

| 编号 | 文件 | 说明 |
|---|---|---|
| BV-1 | `asset-board/web/src/lib/playerBoardModel.js`（新） | 纯模型层：职业/性别/四层/9 动作/8 方向状态规范化；`spec.json.direction_order` → `d00..d07` 映射；复用 `paperdoll.js` 的 `composeOffsets` 生成逐层 + 合计偏移参数；`buildDirectionMatrix` / `buildOverviewMatrix`（9×8=72 格）；`summarizeCatalog`（与 `paperdoll.checkIssues` 同口径）；`buildGlanceReport`「一眼扫视」异常清单（分组、计数、`jump` 定位）。固定返回 `approximate:true` 与 `note` 常量。 |
| BV-2 | `asset-board/web/src/components/PlayerPreview.vue`（新） | Canvas 四层叠层（body → cloth → helmet → weapon，偏移取自 `*_variants.json layer_offsets`）；职业/性别/动作/方向/帧切换与播放；「八面图总览（当前动作）」8 方向缩略矩阵并排 + 「9 动作 × 八面矩阵」；缺帧/缺层红框高亮；点击格子跳单帧并 emit `update:action`/`update:dir`/`update:frame`（缺失时同时 emit `issue-select`）；缺素材绘制显式占位框，不借用其他角色/图层图片；近似声明 `按 variants 偏移近似，未做实机逐帧核验` 常驻（`data-approx="1"`）；仅标注缺失/尺寸，不判断位置偏差。 |
| BV-3 | `asset-board/web/src/views/PlayerBoard.vue`（新） | `/player` 页面：三职业 × 男女选择、四层显示开关、分层 shape 选择、`PlayerPreview` 组合、右侧「一眼扫视 · 异常摘要」（统计卡片、分层状态、按 code 分组异常列表，点击条目联动预览跳到对应 layer/shape/action/dir/frame）。调用 C 已交付 `GET /api/player/catalog` 与 `GET /api/player/check`；加载失败显式报错占位，不伪造素材。 |
| 测试 | `asset-board/tests/player_board.test.mjs`（新） | 覆盖方向顺序解析、三职业×男女全量 9×8 矩阵复算、叠层/偏移合成与 `paperdoll.composeOffsets` 对齐、缺层/缺动作/缺方向/缺帧/短帧/尺寸异常统计与 `checkIssues` 逐项一致、一眼扫视清单与交互跳转字段、组件/页面源码契约、未改 C 独占文件与交接文档断言。 |

## 2. 给 C 的一行挂载说明（C 独占文件，BV 未改）

`web/src/router.js` 增加一行路由（`PlayerBoard` 用动态导入即可，也可在顶部静态 import）：

```js
{ path: '/player', component: () => import('./views/PlayerBoard.vue'), meta: { title: '角色模型', menu: '/player' } },
```

`web/src/navigation.js` 的「更多分类」区顶部增加入口（保持 `NAV_GROUPS.fixed` 9 项不变）：

```js
{ label: '角色模型', path: '/player' },
```

- 页面自身通过 `api('/player/catalog' + qs({ class, sex }))` 与 `api('/player/check' + qs({ class, sex }))` 请求数据，不依赖额外路由/代理；`/api/player` 后端已由 C 挂载。
- 无需修改 `App.vue`；`PlayerPreview.vue` / `PlayerBoard.vue` / `playerBoardModel.js` 为纯前端文件，`vite build` 可直接打包。

## 3. dev-board 登记、test_run 与提交

- 计划：`AB-PLAN-90`（`plan_954384ea-10fc-4c88-bd7c-34363d0fb956`）开工置 `in_progress`，测试门槛通过后已置 `done`（checklist 三项已回填 ☑）；验收 `A196` 经 REST 置 `已验证（2026-12-30）`。
- 测试脚本：`script_ede1e4d0-e840-4411-9063-c2376bd3e60b`（`POST /api/scripts`，命令 `node "E:/游戏/我的传奇管理台/asset-board/tests/player_board.test.mjs"`，type=integration，timeout=300，gate=none，client_request_id=`ab-plan-90-bv-player-board-v1`）。
- 计划关联：`link_a49c22f7-6884-46e2-abda-0cd9de25cc08`（`POST /api/links`，source_type=plan → `plan_954384ea-10fc-4c88-bd7c-34363d0fb956`，relation_type=verify）。
- test_run：`run_f4bbf230-e07e-4440-9244-215c7386b401`，经 `POST /api/test-runs/run/script_ede1e4d0-e840-4411-9063-c2376bd3e60b` 触发，**status=passed，exit_code=0，耗时 507ms**，本地直跑同结果 **通过 90 / 失败 0**。
- 构建守卫：`vite build`（输出到 `temp/bv-build-check`，不污染 `web/dist`）exit 0；`@vue/compiler-sfc` 单独编译校验 `PlayerPreview.vue` / `PlayerBoard.vue` 通过（两文件尚未被 router 引用，需单独校验 SFC）。
- 提交：仅 `git add` 本会话 5 个独占路径，主提交 `3914626bbd0514737323433d3e31c9da82cf13d3`（message 带 `plan-90` / `AB-PLAN-90` / `AB-REQ-94` / `A196`）；本行哈希回填为后续文档提交。

## 4. 关键口径与限制

1. **偏移合成口径**：逐层/合计偏移全部调用 `paperdoll.js` 的 `composeOffsets`；方向文件 token 以 `spec.json.direction_order`（或目录 `dirs`）为准，缺省回落标准 8 方向；`APPROX_NOTE` / `APPROXIMATE` 直接复用 `paperdoll.js` 常量。
2. **缺失统计口径**：`summarizeCatalog` 直接调用 `paperdoll.checkIssues`，仅做 class/sex 过滤；与 `/api/player/check` 的五类 issue 口径一致（测试逐项对拍）。
3. **一眼扫视**：`buildGlanceReport` 优先消费 `/api/player/check` 的 `issues`（`source='check'`），未传时回落本地 `checkIssues`（`source='catalog'`）；每条异常带 `jump{layer,shape,action,dir,frame}` 供页面联动预览。
4. **不做的内容**：不做位置偏差（错位）自动检测、不做逐帧实机视觉核验；未挂载 `router.js` / `navigation.js` / `App.vue`，未重启 5280（当前 5280 未运行，本轮未触碰）；未在浏览器实机点击验证（5280 未启动），组件行为通过源码契约与模型单测验证，C 挂载后可在 `/player` 页面复验。
