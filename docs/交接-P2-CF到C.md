---
AIGC:
  Label: "1"
  ContentProducer: 001191340100MA8QP9WJ5400000
  ProduceID: cf-handoff-ab-plan-100:2026-12-30
  ReservedCode1: ""
  ContentPropagator: 001191340100MA8QP9WJ5400000
  PropagateID: cf-handoff-ab-plan-100:2026-12-30
  ReservedCode2: ""
---
# 交接 · P2 状态占位基座会话 CF → 会话 C（AB-PLAN-100：全站状态占位基座与 51 视图逐页体验审计）

> 写入者：会话 CF（独占写 `asset-board/web/src/lib/stateModels.js`、`asset-board/web/src/components/StatePlaceholder.vue`、`asset-board/tests/ui_states.test.mjs`、`reports/全站状态占位审计-2026-12-30.md`、本文件；以及 dev-board 登记/关联/test_run）
> 契约来源：`docs/并行开发分工-易用性终局四会话-2026-12-30.md` §0/§1/§5/§6、`docs/易用性评审-2026-12-30.md` §5、`docs/需求台账.md` AB-REQ-104 / A206
> 更新时间：2026-12-30
> 红线自查：未改任何既有 Vue、未改 `router.js` / `navigation.js` / `App.vue`、未改 `tests/run_all.mjs`、未重启 5280、未写真机数据、未新增依赖；只 `git add` 本会话独占路径。

## 1. CF-1～CF-4 交付状态

| 任务 | 状态 | 文件 / 证据 |
|---|---|---|
| CF-1 六态模型 | **完成** | `asset-board/web/src/lib/stateModels.js`（六态枚举 + 中文文案 + 建议操作 + 错误码映射，纯函数零依赖） |
| CF-2 占位组件 | **完成** | `asset-board/web/src/components/StatePlaceholder.vue`（六态 / compact+full / retry emit / #actions 插槽 / 零外部图片 / 缺图占位） |
| CF-3 逐页审计 | **完成**（56 页：28 视图 + 22 组件 + 6 面板） | `reports/全站状态占位审计-2026-12-30.md` |
| CF-4 契约测试 | **完成**（本地通过） | `asset-board/tests/ui_states.test.mjs`（六态模型 / 组件契约 / 审计清单字段完整性） |

## 2. 六态模型口径（与 fieldLabels.js / publishStats.js 一致）

- 状态键：`empty` / `loading` / `error` / `forbidden` / `readonly_blocked` / `offline`（小写 snake）。
- 主文案：`暂无数据` / `加载中…` / `加载失败` / `无权限访问` / `只读浏览` / `网络连接已断开`。
- 建议操作：每态一条中文建议（empty→导入提示、error→重试、forbidden→开通权限、readonly_blocked→只读说明、offline→检查网络）。
- 错误码映射：`401/403/404/429/500/502/503` + `network_error/timeout`，未知码回退通用文案不抛异常。
- 只读 / 待发布 / 已拦截 / 草稿 等术语沿用 fieldLabels.js / publishStats.js 主文案，不另起炉灶。

## 3. StatePlaceholder.vue 契约

- props：`state`（默认 empty）、`size`（compact/full，默认 compact）、`title`、`description`、`error`、`retry`、`retryText`、`missingImage`。
- emits：`retry`；插槽：`#actions`（透传 state）。
- 零外部图片：图标全部内联 SVG，loading 用 CSS 旋转，无任何 `<img src=http...>`。
- 缺图口径：`missingImage=true` 渲染 `缺图` 标签，与 `PreviewImage.vue` / `cardModels.MISSING_LABEL` 一致。
- 建议接入：`<StatePlaceholder :state="state" size="full" :retry="true" @retry="load" />`

## 4. 给 C 的全局注册 / 逐页接入建议

1. **全局注册**：在 `main.js` `app.component('StatePlaceholder', StatePlaceholder)`（或按需 import），供 51 视图统一引用。
2. **api.js 统一错误态**：fetch 失败/超时抛出 `state=offline` 的错误；401/403 抛 `state=forbidden`，各页用 StatePlaceholder 渲染（P0）。
3. **列表页**（ItemList/MonsterList/MapList/SetList/CatalogList/QuestBoard/NpcBoard/OriginalMapBoard/OriginalNpcBoard）：loading→StatePlaceholder(loading)、empty→StatePlaceholder(empty)、error→StatePlaceholder(error, retry)。
4. **详情页**（ItemDetail/MonsterDetail/MapDetail/CatalogDetail）：三态 + 只读分支用 StatePlaceholder(readonly_blocked)。
5. **系统页**（Publish/Saves/ImportBackup/Gm/Validate/Prob/Configs/Categories/Logs/SearchBoard/RelationBoard/PlayerBoard/Overview）：优先补 error + offline 占位。
6. **只读页**（OriginalMapBoard/OriginalNpcBoard/SetList 只读分支）：外层用 StatePlaceholder(readonly_blocked) 统一徽标。
7. **空态文案统一**：替换散落"暂无/没有/未找到/加载中…"为 `stateModels.STATE_TEXT`。

## 5. dev-board 登记 / 关联 / test_run

- 计划：`AB-PLAN-100`（`plan_3754aa54-736c-4ce3-b2d6-ef60dc21dcfe`），开工置 `in_progress`，闭环后置 `done`。
- 脚本：`script_5485219d-1713-4f99-bc2a-b5f63e7674a8`；关联：`link_d051b6e1-d643-45a3-9741-a96fd2baf718`（`source_type=plan, relation_type=verify` → `AB-PLAN-100`）。
- 命令：`node "E:/游戏/我的传奇管理台/asset-board/tests/ui_states.test.mjs"`
- `test_run`：`run_1ac9d8a1-600f-4a75-8c79-d86f671f7a2f` → **status=passed, exit_code=0**（34 passed / 0 failed；本地静态契约测试，不依赖 5280 服务）。

## 6. 提交

仅提交本会话 5 个独占路径，commit message 带 `plan-100`；`git add` 不使用 `-A`。
