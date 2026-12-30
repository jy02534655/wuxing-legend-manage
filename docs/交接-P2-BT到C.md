# 交接 · 任务依赖边可视化编辑与 R7 深化会话 BT → 会话 C（AB-PLAN-88 / AB-REQ-92 / A194）

> 写入者：会话 BT（独占写 `web/src/components/QuestGraph.vue`、`web/src/views/QuestBoard.vue`、`asset-board/tests/quest_edit.test.mjs`、本文件；以及 dev-board 脚本登记/关联/test_run）
> 契约来源：`docs/并行开发分工-集成编排与质量深化四会话-2026-12-30.md` §4、`docs/验收清单.md` A194、用户原始需求 R7（任务连线图可调依赖边、同屏改三段台词/目标/奖励/NPC，仅写草稿、两步发布）
> 计划：AB-PLAN-88（`plan_d49690d3-5793-4318-bad7-ad12d9767608`）；需求：AB-REQ-92；验收：A194
> 更新时间：2026-12-30
> **未改动**：`server/src/routes/quests.js`（只读 R 层任务源）、任何 `server/src/**`、`tests/quest_graph.test.mjs`、`tests/run_all.mjs`、C/D 独占文件（`index.js`、`routes/domain.js`、web 路由/导航/App 等）；**未重启 5280**；真实游戏仓与真实 `.asset-board` 库零写入（HTTP 草稿实测在真实库副本 + 独立临时数据目录 5228 上进行）；仅写 `category=quest` 库内草稿，未调用任何发布 API。

## 1. 给 C 的整合说明与集成后复验点

1. **无需后端改动/挂载**：本轮只改两个前端 SFC（`QuestGraph.vue`、`QuestBoard.vue`），复用既有 `GET /api/quests/chain`、`GET /api/assets/:id`、`GET /api/categories/quest`、`PUT /api/assets/:id`、`POST /api/assets`；`routes/quests.js` 仅 `GET /chain` 未动。
2. **需 C/BH 构建并重启 5280 后复验（BT 未重启 5280，`web/dist` 未重建）**：`cd asset-board/web && npm run build` 后重启 5280，浏览器打开 `/quests?view=graph`：
   - **只读默认态零回退**：默认 `editing=false`，节点单击仍弹 `DetailDialog`（可打开详情/复制向导）、双击聚焦子图、筛选（章节/等级/发布 NPC/异常）、滚轮缩放、空白拖拽平移、适应窗口、导出 SVG 全部与改造前一致；无 `.qg-edge-hit` 命中层渲染。
   - **编辑模式（BT-1）**：工具栏「编辑模式」→ 出现编辑条（`add_edges` / `remove_edges` 标签）；点击任意连线（含断链幽灵边）选中并在编辑条显示 `from → to`：
     * 「改依赖」选择新前置/新目标后「应用修改」→ 若成环/自环/重复/不存在任务，弹警告并保持边集不变；合法时图立即按暂存变更重排（仍用 `layoutQuestGraph`），断链幽灵与成环高亮沿用；
     * 「删除依赖」→ 当前边从暂存边集移除、变更集 `remove_edges` +1（删后再加回同一自动抵消）；「新增前置边」→ `add_edges` +1；
     * 「退出编辑」会清空未保存的暂存依赖边并恢复原始图。
   - **节点快捷编辑（BT-2）**：编辑模式下点击节点 → 右侧出现快捷面板（「三段台词」「NPC 引用」「目标」「奖励」+ 依赖边待保存变更集 + 受影响任务）；修改后点「保存草稿（合并依赖边）」→ 前端按计划顺序 `PUT /api/assets/:id`（body `{ data, status: 'draft' }`，受影响其它任务仅改 `prerequisites`），成功后提示「任务草稿已保存，请到发布页完成 diff 二次确认」，可点「去发布页确认 diff」跳 `/system/publish?asset=<assetId>` 走既有两步发布；**发布页 diff 二次确认与写回 quests.json 仍由发布页/发布 API 完成，本会话不触碰**。
   - **复验断言（HTTP，测后可用临时或真实只读对照）**：保存后 `GET /api/assets/:id` 返回 `status='draft'` 且 `data.accept_text/progress_text/completed_text/objectives/rewards/giver_npc/turn_in_npc/prerequisites` 为新值；`GET /api/quests/chain` 依赖边更新且 `summary.cycles=0`；`GET /api/publish/jobs` 数量不变（未产生发布作业）；`resources/data/quests/quests.json` 内容未被前端直写。
3. **测试旧期望提醒（非 BT 引入）**：`tests/quest_graph.test.mjs` 的 W1 断言「npc_board / npc_guard 显式标为缺失 NPC」仍按 AB-046 修复前的真实数据编写；BG 会话已在真实库修复 4 处任务 NPC 缺失（`q_bounty_wolf_fang`→`npc_town_notice_board`、`q_main_01_01`→`npc_town_guard_square`，见 `reports/数据缺陷修复-2026-12-30.md`），故该测试现在有且仅有这 1 条真实数据旧期望失败（与 BE 交接提到的 V9 validate `error=4→0` 同一根因）。`tests/quest_edit.test.mjs` 的 BT-3 逐项收集 `quest_graph.test.mjs` 全部 63 项断言，仅白名单放行这 1 条已知旧期望，并断言**所有 QuestGraph/QuestBoard 源码接线断言与其余 62 项全通过**；建议 C/BH 或测试归属方把该旧断言更新为「已修复后不再缺失」或改为可控夹具。
4. **dev-board 运行环境注意**：dev-board 运行器会向脚本注入特殊环境变量，本测试中子进程（临时 5228 服务、quest_graph 子进程）曾因此出现 `ncrypto::CSPRNG` 启动断言崩溃；测试已改为给子进程传**最小净化环境**（仅系统必需变量 + `PORT`/`ASSETBOARD_DATA_DIR`/`ASSETBOARD_SAVE_DIR`），复跑稳定通过。其它需要 spawn 子 node 的测试可参考。

## 2. BT-1～BT-3 交付状态

| 任务 | 状态 | 文件 / 证据 |
|---|---|---|
| BT-1 连线图依赖边编辑模式与变更集 | **完成** | `web/src/components/QuestGraph.vue`：默认只读 + 工具栏「编辑模式/退出编辑」；点击边命中层选择；新增/删除/改依赖；即时拦截自环/成环/重复/不存在（纯函数 `applyQuestEdgeChange`）；`{ add_edges, remove_edges }` 结构化变更集（相对原始 quests 可复算、删后加回归零）；暂存边经 `questsWithEdges` 重算 `deriveQuestIssues` 后仍用 `layoutQuestGraph` 渲染，断链幽灵/成环红边高亮沿用；筛选/缩放/聚焦/SVG 导出未动 |
| BT-2 节点快捷编辑与合并草稿保存 | **完成** | `web/src/views/QuestBoard.vue`：连线图右侧快捷面板（三段台词 accept/progress/completed、目标 objectives 增删改、奖励 gold/xp/items 增删改、NPC 引用 giver_npc/turn_in_npc + 未找到 NPC 提示）；依赖边变更集与快捷编辑合并为一次草稿保存计划（`buildQuestSavePlan` → 多条 `PUT /api/assets/:id` `{data,status:'draft'}`）；仅写 `category=quest` 草稿；引导去 `/system/publish?asset=…` 做 diff 二次确认；既有新增/复制向导与详情弹窗保留 |
| BT-3 测试、登记、交接 | **完成** | `asset-board/tests/quest_edit.test.mjs`（5228，本地 **57 通过 / 0 失败 exit 0**；dev-board `run_a3677b8b-d99e-46fe-9db2-3378ed4cb18d` **passed/exit 0/2719ms**）；脚本关联 AB-PLAN-88（§4）；本文件；提交带 `plan-88` |

## 3. 关键设计与口径（可复算）

- **边方向**：`{ from: 前置任务, to: 目标任务 }` 表示「to 依赖 from」（即 `to.prerequisites` 含 `from`）；与既有 `layoutQuestGraph`/`quest_graph.test.mjs` 方向一致（`A→B` 表示 B 的前置含 A）。
- **纯函数导出位置（便于 Node 测试直接 import）**：
  - `QuestGraph.vue` 普通 `<script>`（无 import，测试以 data: URL import）：`questBaseEdges`、`normalizeQuestEdgeList`、`applyQuestEdgePatch`、`diffQuestEdges`、`findQuestPrereqPath`、`applyQuestEdgeChange`、`questsWithEdges`、`deriveQuestIssues`。
  - `QuestBoard.vue` 普通 `<script>`（无 import）：`QUEST_OBJECTIVE_KINDS`、`cleanQuestObjectives`、`cleanQuestRewardItems`、`mergeEdgePatchIntoQuests`、`findQuestPrereqConflict`、`buildQuestDraftData`、`buildQuestSavePlan`、`buildQuestCreateDraftData`。
- **成环/自环即时拦截**：`applyQuestEdgeChange` 支持 `add` / `remove` / `replace`（改依赖=删旧+加新）。`add` 校验：非空、`from!==to`（`self_loop`，含「自环」）、`from/to` 必须为已有任务（`missing`，禁止新增断链）、不可重复（`duplicate`）、沿 `from` 的前置链 DFS 若可达 `to` 则成环（`cycle`，消息含「循环」与路径）。基于当前暂存有效边集运算，所以暂存变更链上继续增边同样即时拦截。`replace` 允许把断链幽灵前置改成真实任务；删除断链边自动消除 missing。
- **变更集**：`diffQuestEdges(baseEdges, nextEdges)` → `{ add_edges, remove_edges }`（各为 `{from,to}` 数组，规范化去重排序）；`QuestGraph` 通过 prop `patchListener` 回调 + `defineExpose({ getEdgePatch, resetEdgePatch, toggleEdit, focus, fit, resetZoom, focusSubgraph, exitFocus, exportSvg })` 输出；既有 `defineEmits(['open'])` 字符串契约保留（新增回调用 props，不改 emit 契约）。
- **快捷面板字段口径**：目标清洗与 `QuestDetailPanel.cleanObjectives` 同口径（`kind/target_id/required/optional`，空 `map_id` 不写回）；物品奖励与 `cleanRewardItems` 同口径（过滤空 `item_id`）；`buildQuestDraftData` 保留 `baseData` 未编辑字段（如 `desc_key`/`trigger`/`fail_conditions`）不改写原对象；`giver_npc`/`turn_in_npc` 去空白，空值删除字段；`prerequisites` 按变更后有效边集覆盖。
- **保存计划 `buildQuestSavePlan`**：先 `mergeEdgePatchIntoQuests(chainQuests, patch)` 算受影响任务新 `prerequisites`（仅返回变化者）；对全任务最终前置图做自环/成环兜底校验（`findQuestPrereqConflict`，拦截返回 `ok:false,error`）；选中任务 = 快捷编辑字段 + 新前置；其它受影响任务 = 基于其最新 `data` 仅更新 `prerequisites`（缺少 data 则拒绝生成计划，避免覆盖丢字段）；每条 payload `method:'PUT', path:'/assets/<assetId>', body:{ data, status:'draft' }`；**无任何 publish 字段/动作**。
- **红线**：前端不直接写 `quests.json` 或任何源文件；保存后只落库内草稿并展示「去发布页确认 diff」引导；发布页 `POST /api/publish/diff` 二次确认与写回仍由既有发布链路负责。`routes/quests.js` 源码断言无 `r.post/put/delete/patch`（只读 R 层）。
- **既有新增任务**：`buildQuestCreateDraftData(form)` 抽取原 `submitCreate` 的 payload 构造（输出字段与改造前一致），`POST /api/assets`（`category:'quest'`、默认 draft）保留；快捷面板仅编辑既有任务草稿；新增/复制向导原样保留。

## 4. 测试与 dev-board 记录（如实）

- 测试脚本：`asset-board/tests/quest_edit.test.mjs`
  - 端口：5228（`QUEST_EDIT_PORT` 可覆盖）；夹具：复制真实项目 `.asset-board/asset-board.db*` 到临时项目 + 独立 `registry.db`/`saves`，仅对临时项目执行 PUT/POST 草稿，不写真实库；临时目录不自动删除（避免递归清理风险）。
  - 命令：`node "E:/游戏/我的传奇管理台/asset-board/tests/quest_edit.test.mjs"`；本地最终：**57 通过 / 0 失败，exit 0**（约 2–3s）。
  - 覆盖：BT-1 变更集纯函数 17 项（基线边、自环、成环+路径、暂存链再成环、重复、断链禁止新增、合法增/删/改、删后加回归零、改依赖成环、幽灵边删/改指向、`questsWithEdges` 不改原对象、`layoutQuestGraph` 沿用/断链幽灵/成环高亮）；BT-1b 源码零回退断言 6 项（默认只读、编辑条、命中层 v-if editing、既有 props/defineEmits、筛选/缩放/聚焦/SVG 导出保留等）；BT-2 合并 payload 纯函数 10 项 + 源码契约 5 项（面板字段、合并保存、仅 PUT 草稿、引导发布页、无发布 API、routes/quests 只读）；BT-2c 真实 HTTP 17 项（链读取 78 任务、构造合法变更集、读取完整资产 data、2 条 PUT 草稿成功、台词/目标/奖励/NPC/前置合并核对、受影响其它任务核对、chain 反映新依赖且 cycles=0、publish_job 数量不变、服务端自引用 400 兜底且草稿未改写、既有 POST 新任务草稿成功且不产生 publish_job）；BT-3 兼容 3 项（quest_graph 63 项断言中仅 W1 已知旧数据期望失败、全部源码接线断言零失败、独立子进程复跑结果一致）。
- dev-board 脚本登记：`script_923cdbff-3bd2-4eee-b991-0a07576641e0`（type=integration，timeout=180，tags=[audit,integration]，client_request_id=`bt-plan-88-quest-edit-2026-12-30`）。
- 计划关联：`link_ded5eae0-2aaf-44a7-b6b5-5d03ddd665ca` → `plan_d49690d3-5793-4318-bad7-ad12d9767608`（relation_type=verify）。
- dev-board 触发（终跑）：`run_a3677b8b-d99e-46fe-9db2-3378ed4cb18d` — **status=passed / exit_code=0 / 耗时 2719ms / 57 通过 0 失败**；触发前 `running=0, queued=0`（无排队/跳过）。
- 中间失败记录（如实保留，不手工改状态）：
  - `run_076aa85c-8f5a-4d0f-b4d3-4b7689c2911c`（failed/exit 1/966ms）与 `run_cf0b07a5-d105-4aca-956a-6ab73529435e`（failed/exit 1/1185ms）：临时 5228 子进程 node 启动即崩（`ncrypto::CSPRNG` 断言，dev-board 运行器环境变量被继承所致），本地同命令通过；修复：测试给子进程传净化最小环境。
  - `run_fad71a40-74dd-475a-b433-e71a6ea71bfa`（failed/exit 1/2608ms）：同上环境变量影响独立复跑 `quest_graph.test.mjs` 子进程（status 134）；修复：该子进程同样使用净化环境后终跑 passed。
- 静态编译验证：用 `@vue/compiler-sfc` 对 `QuestGraph.vue`、`QuestBoard.vue` 执行 `parse + compileScript + compileTemplate` 均无错误（未运行浏览器 E2E；见 §5 限制）。

## 5. 已知限制与注意事项

1. **未做真实浏览器交互自动化**：本会话验证为 SFC 静态编译 + 纯函数单测 + 真实 HTTP 草稿 payload 实测；UI 点击/拖拽/边命中层视觉效果需 C 构建后在浏览器按 §1.2 复验。
2. **多目标任务草稿为顺序多次 PUT（非单事务）**：一次「保存草稿」若依赖边变更影响多个任务，按计划顺序逐个 `PUT`；若中途网络/校验失败会提示错误且未全部落库（已成功部分已为草稿，可重试保存；再次保存幂等覆盖草稿）。服务端 `assets.js` PUT 对 quest 自引用/成环仍有 400 兜底（`questPrereqErrors`）。
3. **快捷面板只编辑既有任务资产**：新增任务仍走既有「新增任务 / 复制为新任务」向导 `POST /api/assets`（`category=quest` 草稿）；快捷面板依赖节点已有 `id`（`/api/quests/chain` 来自 category=quest 库表，均有 id）。
4. **编辑模式交互**：编辑模式下节点单击进入快捷编辑（不再弹详情大弹窗）、双击仍聚焦子图；退出编辑模式清空未保存依赖边 patch；只读默认态行为不变。
5. **`domainView`/BE 无关**：不涉及后端缓存/索引改动；`tests/quest_graph.test.mjs` 的 1 条 W1 旧期望待归属方更新（非 BT 引入，见 §1.3）。
6. 未重启 5280、未重建 `web/dist`；C/BH 集成时需 `npm run build` + 重启后复验。

## 6. 提交

- `git commit --only -- asset-board/web/src/components/QuestGraph.vue asset-board/web/src/views/QuestBoard.vue asset-board/tests/quest_edit.test.mjs docs/交接-P2-BT到C.md`，message 带 `plan-88`（只提交本会话 4 个文件；临时脚本/输出留 `temp/bt/`，不入库）。
