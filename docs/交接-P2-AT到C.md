# 交接 · P2 未落地能力与保障会话 AT → 会话 C（AB-PLAN-64：未引用素材筛选与引用溯源）

> 写入者：会话 AT（独占写 `server/src/routes/mediaRefs.js`、`web/src/lib/mediaRefFilter.js`、`web/src/views/Media.vue`、`asset-board/tests/media_unused.test.mjs`、本文件；以及 dev-board 登记 / test_run）
> 契约来源：`docs/并行开发分工-未落地能力与保障四会话-2026-12-30.md` §2/§5/§6、`docs/验收清单.md` A170（需求 `AB-REQ-68` / 计划 `AB-PLAN-64`）
> 依据：`docs/易用性评审-2026-12-30.md` §3.5 / §5 P2；P（AB-PLAN-34）覆盖度与 AF（AB-PLAN-50）缺图归因；K 的 `routes/media.js` 分页口径
> 更新时间：2026-12-30
> **未改动**：`server/src/index.js`（C 独占）、`routes/media.js` / `core/mediaIndex.js` / `core/relations.js` / `core/publisher.js`、`web/src/router.js` / `navigation.js` / `App.vue`、`tests/run_all.mjs`、未重启 5280、真实游戏仓零写入、未新增依赖。

## 1. 给 C 的一行挂载说明

在 `asset-board/server/src/index.js` 导入 `mediaRefsRoutes`（`import mediaRefsRoutes from './routes/mediaRefs.js';`）后，在 `app.use('/api/media', mediaRoutes)` 附近加一行：

```js
app.use('/api/media-refs', mediaRefsRoutes); // GET /api/media-refs/media/unused
```

前端 `views/Media.vue` 已按该路径调用 `GET /api/media-refs/media/unused`；挂载前页面平缓降级显示「未引用素材：待集成」，不弹错、不覆盖覆盖度与缺图归因。

## 2. AT-1～AT-3 交付状态

| 任务 | 状态 | 文件 / 证据 |
|---|---|---|
| AT-1 只读引用分析端点模块 | **完成** | `server/src/routes/mediaRefs.js`（仅 `r.get('/media/unused')`，不自行挂载） |
| AT-2 前端筛选与溯源 | **完成** | `web/src/lib/mediaRefFilter.js`、`web/src/views/Media.vue` |
| AT-3 测试与交接 | **完成**（`tests/media_unused.test.mjs` 全绿 exit 0） | `asset-board/tests/media_unused.test.mjs`、本文件 |

### 口径说明（可复算）

- **数据源**：只查 `media` 与 `asset_relation`（按 `project_id` 隔离），无 INSERT / UPDATE / DELETE、不读游戏仓场景文件。
- **未引用判定**（任一命中即视为「已引用」）：
  1. `asset_relation.from_id` 或 `to_id` 直接等于 `media.id`；
  2. `media.asset_id` 非空且被 `asset_relation.to_id` 指向；
  3. `asset_relation.meta.value` 命中 `media.meta.name` 或路径文件名（无 `asset_id` 索引时的兜底）。
- **原因标签**：`no_relation_table`（项目无引用边）、`asset_not_referenced`（索引资产未被引用）、`no_asset_match`（无资产索引且名称未命中引用值），每项附中文 `reason_text`。
- **分页口径**（与 K 的 `routes/media.js` 一致）：`limit ∈ [1,500]`（默认 50）、`page >= 1`（默认 1），非法值回落不 500；支持 `group`、`q` 过滤；返回 `{ success:true, data:{ items,total,page,limit,has_more,groups,reason_text,relation_edges,media_total } }`，每项含 `media_id/path/group/reason`。
- **边界**：`asset_relation` 为空或 `media` 为空均返回 200 且结构稳定；`asset_relation` 是资产间引用图，故「未引用」指未出现在上述引用链上，不等同于 Godot 场景是否加载（界面溯源提示已写明）。

## 3. 前端接线与零回退

- `Media.vue` 在原有筛选栏新增「未引用素材」复选框；勾选后展示独立只读卡片（分组下拉、路径关键字、可展开「引用溯源」与原因标签、分页），并隐藏原素材网格。
- 覆盖度看板（`素材覆盖度看板` / `重新复算`）、缺图归因（`missing_media` / `复制清单` / `导出 CSV`）、序列帧播放与「编辑属性」入口全部保留；未新增任何写入口。
- 端点未挂载或不可用时捕获异常并置 `unusedStatus='pending'`，显示「待集成」info 提示，不弹 `ElMessage.error`，不改动 `coverage` / `missingMedia`。

## 4. 测试与登记

- 脚本：`asset-board/tests/media_unused.test.mjs`（端口 5255，隔离 `ASSETBOARD_DATA_DIR` + 临时 SQLite + mini express 挂载，不写真实库）。
- 命令：`node "E:/游戏/我的传奇管理台/asset-board/tests/media_unused.test.mjs"`。
- 登记：`script_c95ada18-0da6-4314-86e7-90cdd74901e8`（`type=integration`，`gate=none`，`timeout=300`，`client_request_id=ab-plan-64-media-unused-script`）。
- 关联计划：`link_dff9c54d-2801-481e-8107-8e141ad42ae7` → `plan_b2bd669d-5c42-4ab9-8b01-5ce119d6c56c`（`relation_type=verify`）。
- dev-board 触发：`run_0c5a8f75-28b8-4c62-949d-601d1ed79909` — **status=passed / exit_code=0**（触发前 `running=0, queued=0`，无排队 / 跳过；本地 34 通过 / 0 失败，回归 `media_coverage.test.mjs` 90/0）。

### 给 C 的 `run_all.mjs` 建议断言（可追加，不阻塞集成）

1. `web/src/lib/mediaRefFilter.js` 导出 `filterUnusedMedia` / `unusedGroupOptions` / `summarizeUnused` / `traceHint` / `unusedFallbackMessage`，且前端不 import 后端 express 模块。
2. `web/src/views/Media.vue` 含「未引用素材」、`/media-refs/media/unused`、平缓降级文案，且覆盖度与缺图归因断言零回退。
3. C 挂载 `app.use('/api/media-refs', mediaRefsRoutes)` 后复跑 `media_unused.test.mjs` 与 `media_coverage.test.mjs`，确认 5280 `GET /api/media-refs/media/unused?limit=1&page=1` 返回 200。

## 5. dev-board 与提交

- 计划 `AB-PLAN-64`（`plan_b2bd669d-5c42-4ab9-8b01-5ce119d6c56c`）：开工置 `in_progress`，交付完成后置 `done`。
- 脚本登记 / 关联 / test_run：见 §4。
- 提交：`b499034`（plan-64，5 文件 +540 / -1，message 带 `plan-64`）；只 `git commit --only -- asset-board/server/src/routes/mediaRefs.js asset-board/web/src/lib/mediaRefFilter.js asset-board/web/src/views/Media.vue asset-board/tests/media_unused.test.mjs docs/交接-P2-AT到C.md`（并发会话同仓暂存区隔离）。
