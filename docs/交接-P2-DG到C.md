# 交接 P2 · DG → C：任务链完整性与台词巡检（AB-PLAN-127 / AB-REQ-131 / A233 / Bug AB-079）

> 会话 DG，2026-12-30。依据 `docs/并行开发分工-用户原始需求深化四会话-2026-12-30.md` §3、`AGENTS.md` 第二/三/六/七/八节及自定义约束一～四。
> 独占交付：`server/src/core/questAudit.js`（新）、`web/src/lib/questAuditView.js`（新）、`asset-board/tests/quest_audit.test.mjs`（新，5189）、`reports/任务链完整性与台词巡检-2026-12-30.md`（新）、`docs/交接-P2-DG到C.md`（本文件）。
> 红线自查：纯函数，**未改 routes/quests.js/QuestGraph.vue/QuestBoard.vue**；**未重启 5280/5180**；**未直改 `.dev-board` 库**；**未手工改 `test_run.status`**；只读真实任务源。

## 1. 开工与范围

- 开工经 `PUT /api/plans/plan_06dae8f1-ecd9-4a29-b6fb-d50ae87c2c0f` 将 `AB-PLAN-127` 置为 `in_progress`（对应 `AB-REQ-131` / `A233` / Bug `AB-079`）。
- 只读 `resources/data/quests/quests.json`（78 任务）与 `resources/data/npcs/npcs.json`（语义 NPC 注册表，47 项）巡检。

## 2. 交付物

| 交付物 | 内容 |
|---|---|
| `server/src/core/questAudit.js` | `auditQuests(questsRaw, npcIndex)`：台词空/占位、NPC 断链、前置成环、断前置、孤立任务、缺章、重复前置，按 severity 分级 |
| `web/src/lib/questAuditView.js` | `buildQuestAuditView`：按任务分组、可筛选清单、与 QuestGraph 节点主键对齐的高亮映射 |
| `asset-board/tests/quest_audit.test.mjs` | 5189；真实 78 任务巡检、计数可复算、视图模型契约 |
| `reports/任务链完整性与台词巡检-2026-12-30.md` | 汇总表 + 按任务问题明细 |

## 3. 核心事实（全部实测可溯源）

- 测试 **PASS=12 / FAIL=0**。
- 巡检实测：任务 78、问题 51 —— `missing_chapter 18`、`orphan_quest 33`，其余（台词空值、NPC 断链、前置环、断前置、重复前置）均为 0。
- 台词空值/占位 0：78 任务均三段台词齐全；NPC 引用 0 断链；前置无环无断链。
- 问题分类计数可复算（重跑一致），每条问题均含 quest 与 message，无假阳性强报。

## 4. 挂载说明（给 C 一行）

- `auditQuests` 可作为 `/api/quests/audit` 只读端点纯函数（不改 `routes/quests.js`，C 新挂载时调用）。
- `buildQuestAuditView` 供诊断视图消费；高亮映射 key 与 `QuestGraph` 节点主键（`quest_id`/`biz_key`）对齐。
- 真实挂载与 5280 复验归 C/BH 集成，本会话不宣称线上生效。

## 5. 测试与登记（真实记录）

| 项 | 值 |
|---|---|
| 测试脚本 | `asset-board/tests/quest_audit.test.mjs`（5189） |
| 结果 | PASS=12 / FAIL=0 |
| 提交 | 待提交（message 带 `plan-127`/`AB-079`） |

## 6. 结论

78 任务台词/NPC 引用/前置环/章节缺失/孤儿巡检可复算，问题清单与关系图高亮映射对齐节点主键。`AB-079` 可置 `fixed` + `fix_info`（巡检能力已验证，线上挂载待 C）。