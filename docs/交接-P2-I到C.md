# 交接 · P2 追加会话 I → 会话 C（AB-PLAN-27：任务连线图与任务/NPC 域 P2 增强）

> 写入者：会话 I（只写 `web/src/lib/questGraph.js`、`components/QuestGraph.vue`、`views/{QuestBoard,NpcBoard}.vue`、`components/panels/{QuestDetailPanel,NpcDetailPanel}.vue`、`tests/quest_graph.test.mjs`、本文件）。
> 契约来源：`docs/并行开发分工-追加两会话-任务域与运营工具-2026-12-30.md` §2（I-1～I-4）、§5（A133 / AB-REQ-31 / AB-PLAN-27）。
> 更新时间：2026-12-30。

## 1. I-1～I-4 交付状态

| 任务 | 状态 | 文件 | 说明 |
|---|---|---|---|
| I-1 任务连线图交互增强 | **完成** | `web/src/lib/questGraph.js`、`web/src/components/QuestGraph.vue`、`web/src/views/QuestBoard.vue` | 顶部计数（任务/泳道/前置边/断链/成环/停用）；按章节、等级区间、发布 NPC、异常状态（断链/成环/停用/任意异常）筛选并淡化非命中节点/边；滚轮缩放（锚点保持）、空白拖拽平移、按钮缩放/适应窗口；双击节点聚焦子图（递归前置链 + 递归后续链 + 后续链前置闭包），可退出聚焦；离线导出当前视图 SVG（`buildGraphExportSvg` + `new Blob` + `URL.createObjectURL` 下载，不调后端）；`?view=graph` 深链保留 |
| I-2 任务弹窗增强 | **完成** | `web/src/components/panels/QuestDetailPanel.vue`、`web/src/views/QuestBoard.vue` | 三段台词 `accept_text/progress_text/completed_text` 三列并排对照，已填/空段标记 + 空段提示；目标（kind/target_id/required/optional/map_id）与奖励（gold/xp/items）结构化增删行编辑；前置任务多选可编辑，实时自引用/成环检测并在保存前拦截，后续任务自动推导；「复制为新任务」向导（`openCopy` 预填模板：标题/ID/等级/章节/类型/NPC/前置/三段台词/目标/奖励），两步 `el-steps`：创建草稿 `POST /api/assets` → 去 `/system/publish?asset=<id>` 确认 diff 发布，不绕过发布链路；保存仍只走 `PUT /api/assets/:id` |
| I-3 NPC 弹窗与地图位置 | **完成** | `web/src/views/NpcBoard.vue`、`web/src/components/panels/NpcDetailPanel.vue` | `NpcBoard.load()` 读取 `GET /api/assets?category=map&limit=500&columns=map_id,grid_w,grid_h` 建真实地图索引并传给面板；位置页匹配 `map_id`/`biz_key` 后按真实 `grid_w × grid_h` 与 NPC `grid` 绘简化 SVG 网格（10 等分线 + 十字准星 + 圆点标记），可点击网格/按钮跳到 `/maps?detail=map:<biz_key>` 并带 `from=npc&npc=<npc_id>` 上下文；无匹配地图或缺少有效 `grid_w/grid_h` 只显示 `map_id / grid` 文本并明确说明不伪造坐标；`dialog_lines` 保存与 `DialogueEntriesEditor.vue` 条件台词入口保留复用，相关任务→任务图/任务 NPC 页签→NPC 双向跳转保留；`npc_board`/`npc_guard` 仍标「未找到 NPC：」 |
| I-4 测试与交接 | **完成** | `tests/quest_graph.test.mjs`、`docs/交接-P2-I到C.md` | 保留原 78 节点/40 根/38 边/无重叠/断链/成环/NPC 缺失断言；新增 W4 纯函数（章节/等级/发布 NPC/异常筛选、聚焦子图含前置+后续且无幽灵、SVG 导出可打开/边与节点数/XML 转义、边路径、NPC 网格坐标、地图匹配）、W5 NPC 网格、W6 源码接线断言；共 63 条断言全绿；`npc_dialogue.test.mjs` 45 条回归全绿；`npm run build` exit 0 |

### 新增/扩展的纯函数（`web/src/lib/questGraph.js`）

- `questChapterLabel(q)`：章节标签（`第 N 章` / `未分章`）。
- `questIssueFlags(quests, issues)`：返回 `Map<key, Set<'missing'|'cycle'|'retired'>>`，issues 缺省时也从前置图 DFS 兜底推导成环。
- `filterQuestKeys(quests, issues, { chapter, minLevel, maxLevel, giver, anomaly })`：筛选任务 key 列表。
- `buildQuestSubgraph(quests, issues, focusKey)`：聚焦子图（前置链 + 后续链 + 后续链所需前置闭包，附相关 issues）。
- `questEdgePath(edge, posByKey, ghosts)`：边路径（组件与 SVG 导出共用）。
- `buildGraphExportSvg(layout, { activeKeys, highlightKey, title })`：独立可打开的 SVG 字符串。
- `npcGridPoint(grid, gridW, gridH)`：真实网格坐标→画布点与百分比，无效/缺省返回 `null`，越界夹取。
- `findNpcMap(maps, mapId)`：按真实 `map_id`/`biz_key` 匹配地图并带出 `grid_w/grid_h/title`，未匹配返回 `null`。

## 2. 红线自查

- 未修改 `asset-board/server/**`、`web/src/router.js`、`web/src/navigation.js`、`web/src/App.vue`、`tests/run_all.mjs`、`docs/文件权威源归属.md`、`docs/需求台账.md`、`docs/验收清单.md`。
- 未新增后端接口，只消费既有 `/api/quests/chain`、`/api/assets`、`/api/domain/npcs(/:id)`、`/api/domain/maps(/:id)`；未重启 5280 活服务；未改 dev-board 库文件（只走 REST）。
- 任务草稿/复制新任务均 `POST /api/assets` 生成草稿，随后经 `/system/publish?asset=` 走 diff/发布；未直接写源文件。
- 未改 `DialogueEntriesEditor.vue` / `ObjectEditor.vue` / `MapList.vue` / `MapDetailPanel.vue` 等共用文件，条件台词编辑器直接复用。
- 产物：本交接落 `docs/`；临时验证未落盘；`web/dist` 由 `npm run build` 更新（`.gitignore` 忽略）。

## 3. 交接给 C 的观察 / 建议（均未自行改动）

1. **分工文档 `NpcDetailPanel.vue` 归属描述冲突**：`docs/并行开发分工-追加两会话…md` §0 表 D 的独占写范围也列了 `NpcDetailPanel.vue`，与 §1 会话 I 独占写冲突；本会话按任务指令独占修改该文件，且开工时该文件无未提交改动。集成时请核对 D 的会话交接是否也对 `NpcDetailPanel.vue` 做了地图缩略图改动，如有请合并（当前内容已包含位置页网格 + 跳地图 + 条件台词 + 相关任务）。
2. **真实地图网格数据缺口**：只读核对 5280 当前数据，234 张 `map` 分类资产中 230 张有 `grid_w/grid_h`；47 位 NPC 匹配到有效网格 43 位，4 位（`npc_boss_lair_guardian`→`boss_lair`、`npc_forest_deep_elder`→`forest_deep`、`npc_ruins_guide`→`ruins`、`npc_volcano_guide`→`volcano`）对应地图资产 `grid_w=null`（仅 `grid_h=8`），按设计走文本兜底、不绘图。若后续补全这 4 张地图网格宽高，前端无需改动即可自动出图。
3. **5280 构建产物**：本会话 `npm run build` 后 5280 静态托管目录已是新构建（`assets/index-CTOlP2Pd.js`），未重启 5280；只读核对 `/api/quests/chain` 仍为 78 任务 / 38 边 / 0 断链 / 0 成环 / 3 停用。
4. **脚本说明未改**：`script_15355568-7965-4167-8f4e-2644003ba476` 的 `description` 仍是 AB-PLAN-17 W 段描述；本会话仅补了与 `AB-PLAN-27` 的 `verify` 关联（`link_2c4725c7-5883-400f-9ab0-2c4d254bd82f`），如希望说明同步包含 W4–W6，可在 dev-board 更新脚本描述。
5. **预览/焦点行为**：任务图筛选为「高亮 + 淡化非命中」保留全部上下文节点；双击聚焦时才切换为子图布局（退出聚焦恢复全图）。若后续希望筛选直接隐藏非命中节点，可复用 `filterQuestKeys` 结果作为 `layoutQuestGraph` 输入，无需改纯函数。

## 4. `run_all.mjs` 建议断言清单（仅 C 可写，建议并入 Y 段）

可直接 `import` `tests/quest_graph.test.mjs` 的 `runQuestGraphAssertions({ ok })`，或抽取以下口径：

- **原能力不倒退**：真实 78 任务 `layoutQuestGraph` → 78 节点 / 40 根 / 38 边 / 0 幽灵 / 无重叠 / 深度正确；`npc_board`、`npc_guard` 缺失 NPC 仍标出；断链幽灵、成环区、未传 `npcNames` 不臆断。
- **筛选纯函数**：`filterQuestKeys` 按章节（`第 N 章`/数字）、等级区间（min_level）、发布 NPC、异常（missing/cycle/retired/any）分别命中且无筛选返回全部；`questIssueFlags` 在 issues 缺失时仍能从前置图 DFS 得出 cycle / missing。
- **聚焦子图**：`buildQuestSubgraph` 对含前置的真实任务返回自身 + 前置链 + 后续链，子图布局 0 幽灵且边端点都在子图内；不存在 key 返回空集。
- **SVG 导出**：`buildGraphExportSvg` 以 `<svg ` 开头、含 `xmlns` / 与布局一致的 `viewBox`、闭合 `</svg>`、包含所有边 `fill="none"` 路径与 ≥节点数的 `<rect`、含节点 key 文本、XML 特殊字符转义；源码含 `new Blob` / `URL.createObjectURL` / `a.download` / `buildGraphExportSvg`。
- **复制向导**：`QuestBoard.vue` 含 `复制为新任务` / `openCopy` / `el-steps` / `POST /api/assets`（`category: 'quest'`）/ `/system/publish`，且保留 `?view=graph` 深链和前端自引用/成环/重名校验。
- **任务弹窗**：`QuestDetailPanel.vue` 含三段台词并排（`dialogue-grid`）+ 空段提示（`empty-hint`/`segEmpty`）、目标/奖励增删行（`addObjective`/`addRewardItem`）、前置多选（`allow-create`）+ `prereqError` 自引用/成环拦截 + 保存前 `if (prereqError.value)` 阻断、保存仍 `PUT /api/assets/:id` 且携带 `prerequisites/objectives/rewards`。
- **NPC 网格**：`npcGridPoint` 真实换算/越界夹取/无效返回 null；`findNpcMap` 按真实 `map_id`/`biz_key`（含 `data.map_id` 与 `cols`）匹配并带 `grid_w/grid_h`，未匹配返回 null；源码断言 `NpcBoard.vue` 拉取 `category: 'map'` 的 `grid_w/grid_h` 并传 `maps`，`onPanelOpen` 跳 `/maps?detail=map:<biz_key>` 带 `from: 'npc'`；`NpcDetailPanel.vue` 含 `<svg` / `grid_w` / `grid_h` / `npcGridPoint` / `findNpcMap` / `grid-fallback`（只显示文本、不伪造坐标）/ `<DialogueEntriesEditor` / `related_quests`。

## 5. dev-board 登记与测试记录

- 计划：`AB-PLAN-27`（`plan_409692b9-44b0-4ecf-8a17-a33bdd84186f`）→ 已置 `in_progress`，测试通过后置 `done` 并勾选 checklist。
- 测试脚本：既有 `script_15355568-7965-4167-8f4e-2644003ba476`（`node "E:/游戏/我的传奇管理台/asset-board/tests/quest_graph.test.mjs"`，不占端口，`gate=none`，`timeout=300`）。
- 补充关联：`link_2c4725c7-5883-400f-9ab0-2c4d254bd82f` → `plan_409692b9-44b0-4ecf-8a17-a33bdd84186f`（`relation_type=verify`，`client_request_id=ab-plan-27-quest-graph-link`）；原 `AB-PLAN-17` 关联保留。
- dev-board 触发测试记录：`run_07404260-c6ee-478d-99c9-1b397a50e1cd` — **status=passed，exit_code=0，63 通过 / 0 失败，耗时 0.2s**（stdout 72 行，日志 `.dev-board/logs/run_07404260-c6ee-478d-99c9-1b397a50e1cd.log`）。
- 本地直接运行：`node asset-board/tests/quest_graph.test.mjs` → 63 通过 / 0 失败（exit 0）；`node asset-board/tests/npc_dialogue.test.mjs` → 45 通过 / 0 失败（exit 0）；`cd asset-board/web && npm run build` → exit 0（vite 6.4.6，1715 modules transformed，built in 4.60s）。
- 页面/接口只读自测（5280，不重启）：首页引用新构建 `assets/index-CTOlP2Pd.js`；`/api/quests/chain` 返回 78 任务 / 38 边 / 0 断链 / 0 成环 / 3 停用；`/api/assets?category=map&limit=500&columns=map_id,grid_w,grid_h` 返回 234 张地图（230 张有有效网格宽高）；47 位 NPC 中 43 位匹配有效网格，4 位（地图资产 `grid_w=null`）按设计文本兜底。
- 提交：`9fb85f5`（`plan-27: I 会话任务图交互与任务/NPC 域增强…`，仅含本会话 7 个前端/测试文件 + 本交接文档；提交后补记哈希并将 amend 保持单提交）。
