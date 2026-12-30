---
AIGC:
  Label: "1"
  ContentProducer: 001191340100MA8QP9WJ5400000
  ProduceID: 49c06ab1-f375-4101-96ac-925aa2c8364c:cm-handoff-2026-12-30
  ReservedCode1: ""
  ContentPropagator: 001191340100MA8QP9WJ5400000
  PropagateID: 49c06ab1-f375-4101-96ac-925aa2c8364c:cm-handoff-2026-12-30
  ReservedCode2: ""
---
# 交接：会话 CM → 会话 C（使用手册与总验收矩阵 V2 全量增补）

> 来源会话：CM（`AB-PLAN-107` / `AB-REQ-111` / `A213`）｜日期：2026-12-30
> 交付物：`docs/管理台使用手册-V2-2026-12-30.md`、`docs/总验收矩阵-V2-2026-12-30.md`、`reports/交付清单-V2-2026-12-30.md`、`asset-board/tests/manual_links_v2.test.mjs`（端口 5209 预留）。
> 本会话**未改**任何业务源码与 C 独占文件（`asset-board/server/src/index.js`、`asset-board/web/src/router.js`、`asset-board/web/src/navigation.js`、`asset-board/web/src/App.vue`、`asset-board/tests/run_all.mjs`），**未覆盖** V1 三份文档（`docs/管理台使用手册-2026-12-30.md`、`docs/总验收矩阵-2026-12-30.md`、`reports/交付清单-2026-12-30.md`），未重启 5280。

## 1. 交付文件与用途

| 文件 | 给 C 的用途 |
|---|---|
| `docs/管理台使用手册-V2-2026-12-30.md` | 用户视角 V2 手册；21:57 前每项新增能力已标「源码已就绪」或「待 C 集成复验」，并写明集成后的入口、按钮与红线 |
| `docs/总验收矩阵-V2-2026-12-30.md` | 98 条验收（A117–A214）逐条映射实现文件 / 测试脚本 / `test_run` / 真实状态；§3 为「21:57 前新增能力与挂载阻塞映射」，可直接作为 C 的挂载核对底表 |
| `reports/交付清单-V2-2026-12-30.md` | 交付文件、已知限制、放行前置条件；与 `reports/交付门禁核验-2026-12-30.md` 的 NOT READY（阻断 87：P0=10 / P1=51 / P2=26，告警 37）口径一致 |
| `asset-board/tests/manual_links_v2.test.mjs` | 文档守卫：路径死链、路由/端点核对、待挂载项确未挂载、编号命中 dev-board、越界措辞零容忍 |

## 2. 待 C 集成复验清单（以 `reports/C集成挂载预检-2026-12-30.md` 为权威）

本会话只读复核，结论与 BQ 编目、CK 预检一致；**当前缺口仍在**，以下均待 C 集成复验（路径与一行接入示例见 CK 预检报告与 `reports/C集成挂载清单与冲突矩阵-2026-12-30.md`，本文件不重复推导）：

| 类别 | 缺口 | 复验后涉及的验收 |
|---|---|---|
| 后端路由挂载 | `p2Original`（`/api/domain/original-npcs`、`/api/domain/original-maps`，须在 `domainRoutes` 前）与 `domain.js` 旧只读段收敛 | A126、A127 |
| 后端路由挂载 | `p2Search` 替换 `searchRoutes`（`GET /api/search`） | A128 |
| 后端路由挂载 | `mediaRefs`（`GET /api/media-refs/media/unused`） | A170 |
| 后端路由挂载 | `observability`（`GET /api/observability/healthz`、`GET /api/observability/readyz`、`GET /api/observability/metrics`，不得挂 `/obs`） | A192 |
| 后端路由挂载 | `projectOps`（`GET /api/project-ops/compare`、`GET /api/project-ops/status`、`POST /api/project-ops/clone`）、`auditAnalytics`（`GET /api/audit-analytics/timeline`、`GET /api/audit-analytics/summary`、`GET /api/audit-analytics/export`）、`relationGraph`（`GET /api/relation-graph`） | A203、A204、A201 |
| 前端路由注册 | `/player`（`PlayerBoard`）、`/relations`（`RelationBoard`）、`/system/audit-timeline`（`AuditTimeline`）、`/system/project-ops`（`ProjectOps`）、`/original-npcs`、`/original-maps`、`/search` 静态路由（并清理 `asset-board/web/src/App.vue` 条件回退） | A124、A196、A201、A204、A203、A126、A127、A128 |
| 前端组件接线 | `MapThumb` 接入 `asset-board/web/src/views/MapList.vue` | A125、A197 |
| 前端组件接线 | `PublishImpactPanel` 接入 `asset-board/web/src/views/Publish.vue` | A202 |
| 前端组件接线 | `PendingBadge`、`ShortcutOverlay` 在 `asset-board/web/src/App.vue` 挂载 | A158、A160 |
| 前端组件接线 | `StatePlaceholder` 接入既有视图（按 `reports/全站状态占位审计-2026-12-30.md` 优先级） | A206 |
| 活服务复验 | 5280 未运行：`GET /api/categories/health`、409 冲突前端交互、GM 未连接禁用态、发布/回滚界面 | A143、A207、A171、A174、A182 |
| 断言对齐 | `asset-board/tests/run_all.mjs` 中图标断言 200→180（实测 180）、概率条目 195→194 等待 C 对齐；全量 exit 0 | A174、A182 |

> 说明：`asset-board/web/src/views/OriginalNpcBoard.vue`、`asset-board/web/src/views/OriginalMapBoard.vue`、`asset-board/web/src/views/PlayerBoard.vue`、`asset-board/web/src/views/RelationBoard.vue`、`asset-board/web/src/views/ProjectOps.vue`、`asset-board/web/src/views/AuditTimeline.vue`、`asset-board/web/src/components/MapThumb.vue`、`asset-board/web/src/components/PublishImpactPanel.vue`、`asset-board/web/src/components/PendingBadge.vue`、`asset-board/web/src/components/ShortcutOverlay.vue`、`asset-board/web/src/components/StatePlaceholder.vue` 源码已就绪但未接线，**当前不计为已验证**；对应手册与矩阵均已标「待 C 集成复验」。

## 3. 建议的复验顺序（C 挂载完成后）

1. 按 CK 预检报告完成 M01–M13 与 N01–N08 一次性挂载/收敛，保持 `asset-board/web/src/navigation.js` 固定一级为 9 项（新增入口只进系统分组 / 更多分类）。
2. 复跑本次涉及的源码级脚本：`asset-board/tests/player_board.test.mjs`、`asset-board/tests/map_thumb.test.mjs`、`asset-board/tests/relation_graph.test.mjs`、`asset-board/tests/project_ops.test.mjs`、`asset-board/tests/audit_timeline.test.mjs`、`asset-board/tests/media_unused.test.mjs`、`asset-board/tests/observability.test.mjs`、`asset-board/tests/publish_impact.test.mjs`、`asset-board/tests/pending_badge.test.mjs`、`asset-board/tests/shortcuts.test.mjs`、`asset-board/tests/ui_states.test.mjs`、`asset-board/tests/p2_original.test.mjs`、`asset-board/tests/p2_search_publish.test.mjs`、`asset-board/tests/publish_conflict_status.test.mjs`。
3. 持 `.dev-board/locks/asset-board-live.lock` 低峰重启 5280，按上表逐项复验活服务端点与界面。
4. 复跑 `asset-board/tests/run_all.mjs` 取得 exit 0 并经 dev-board 触发留 passed `test_run`。
5. 按各验收 `method` 用 REST 回填台账状态；随后复跑 `asset-board/tests/manual_links_v2.test.mjs` 与 `asset-board/tests/delivery_gate.test.mjs`。

## 4. 口径提醒（请 C / BH / 门禁复核时保持）

- 未挂载、未通过不得写成「已验证」或上线/生效类结论；V2 文档显式禁用此类越界措辞（由 `asset-board/tests/manual_links_v2.test.mjs` 守卫）。
- 手册与矩阵中「待 C 集成复验」不计入「已验证」；台账中已有的「已验证」仅为脚本/源码级记录，两者分列不矛盾。
- 纸娃娃 / 八面图仅近似预览、不做错位自动检测；`AB-032` 由会话 AO 处理，本手册不宣称其已修复；缺图显式占位不冒充；逐怪掉落与公共掉落表不混算。
- 交付判定以 `reports/交付门禁核验-2026-12-30.md` 为准（当前 NOT READY）；本会话不代改他人台账状态（如 A211 等「脚本 passed 待回填」条目由归属会话按 method 回填）。

## 5. 本会话边界自查

- 只写本会话独占路径：`docs/管理台使用手册-V2-2026-12-30.md`、`docs/总验收矩阵-V2-2026-12-30.md`、`reports/交付清单-V2-2026-12-30.md`、`asset-board/tests/manual_links_v2.test.mjs`、本交接文件；`temp/` 下生成器与快照不提交。
- 未改 V1 三份文档、未改业务源码、未改 C 独占文件；未重启 5280；dev-board 仅经 REST 登记脚本 / 关联 / 触发 `test_run`，未直接改库。
