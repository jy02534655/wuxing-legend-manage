# 交接 P2 · CQ → C：C 集成后活服务复验剧本与一键门禁包（AB-PLAN-111 / AB-REQ-115 / A217）

> 会话 CQ，2026-12-30 22:20–22:45（+08:00）。依据 `docs/并行开发分工-字面量保真与环境稳定四会话-2026-12-30.md` §3、`reports/C集成后活服务复验剧本-2026-12-30.md`、`reports/C集成挂载预检-2026-12-30.md`（CK，源码态互补）、Bug `CJ-P0-68`（`bug_fd36d9b0-c9d8-499f-84de-b0112f97e5e4`，open）。

---

## 1. 开工与红线

- 开工经 `PUT /api/plans/plan_28d59cc0-0d0b-4f45-a216-c3d015e9a0f1` 置 `AB-PLAN-111` 为 `in_progress`（对应 `AB-REQ-115` / `A217`）。
- **红线**：未改 C 独占 `asset-board/server/src/index.js`、`asset-board/web/src/router.js`、`asset-board/web/src/navigation.js`、`asset-board/web/src/App.vue`、`asset-board/tests/run_all.mjs`；**未重启 5280**（也未启动/停止任何 5280 进程）；未改真实项目库/游戏仓；未手工改 dev-board `test_run.status` 或 `.dev-board` 库。
- 5280 探测时点不可达（`status=0`）；本会话所有活服务项如实输出 **`SKIP=live_service_unready`**，**不写成通过**、不宣称已上线。

---

## 2. 交付物

| 文件 | 说明 |
|---|---|
| `asset-board/tests/c_integration_recheck.test.mjs` | 一键复验脚本（端口 5205 预留；默认读取 `ASSETBOARD_URL`，缺省 `http://127.0.0.1:5280`；支持 `ASSETBOARD_TOKEN`；可选 `CQ_EVIDENCE_OUT` 另存证据）。逐项输出 `PASS / FAIL / SKIP` 与响应证据。 |
| `reports/C集成后活服务复验剧本-2026-12-30.md` | 活服务复验矩阵（22 项，真实断言 / 失败判定 / 责任会话 / A124–A128/A143 映射）、持锁重启要点、逐项命令、失败归因、A174/A182 回填路径、机器可核对 JSON 附录（`cq:data`）。 |
| `docs/交接-P2-CQ到C.md` | 本文件。 |

脚本行为：
1. 活服务 `/api/health` 不可达（`status=0`）时，22 项活服务检查全部打印 `SKIP=live_service_unready` 并计入 `跳过`，**不计入通过**；静态与文档检查照常硬校验；全部通过时 exit 0。
2. 活服务可达时逐项按真实响应字段断言；任一不符计 FAIL 并输出 `owner=责任会话`，exit 1。`project_ops_compare` 仅 1 个可用项目时成功形状输出 `SKIP=compare_requires_two_projects`（不写成通过），同时硬校验 compare 路由已挂载且同项目 400 守卫生效。
3. **单列 run_all 断言对齐核对项**：`ALIGN-303`（`run_all.mjs:303` `>= 200` → `>= 180`）与 `ALIGN-121`（`run_all.mjs:121` `195` → `194`）；未对齐时输出 `PENDING ... owner=C/BH`（不判通过也不判失败），C/BH 修改后自动输出 `PASS`。报告 §4 提供 `- [ ]` 复选框供处理后勾选。
4. 静态复跑 `integration_acceptance.test.mjs` 的只读硬检查口径：9 固定一级顺序/标签、无「原版装备/原版怪物」一级、ItemList/MonsterList/MapList 的 `DetailDialog` 与 `?detailAsset=` 深链、`routeMap.js`、11 个 P2 前端文件存在性。

---

## 3. 复验矩阵（22 项，详见报告 §3）

- 后端端点（14）：`/api/health`、`/api/observability/healthz|readyz|metrics`（权威挂载，旧 `/obs/*` 仅安全探针，见 CK C5）、`/api/categories/health`（A143）、`/api/publish/pending-count`、`/api/media-refs/media/unused`、`/api/domain/original-npcs` + 详情（A126）、`/api/domain/original-maps` + 详情（A127）、`/api/relation-graph`、`/api/audit-analytics/timeline`、`/api/project-ops/status|compare`、`/api/domain/maps/bicheng_town/thumb-data`（A125）、`/api/player/catalog|check`（A124）、`/api/search`（A128）。
- 前端路由与组件（8）：`/player`（A124）、`/search`（A128）、`/original-npcs`（A126）、`/original-maps`（A127）、`navigation_fixed9`（A128 9 固定一级不变）、`pending_badge`（`App.vue` `<PendingBadge :project-id="projectId">`）、`shortcut_overlay`（`<ShortcutOverlay>` + `shortcutOpen/dialogOpen`）。
- 每项在报告 §3 与 `cq:data` JSON 附录中给出真实断言字段、失败判定、责任会话、验收编号与逐项命令。

---

## 4. 给 C / BH 的执行步骤（持锁重启后）

1. 完成集成并持锁重启 5280（报告 §2：查锁/查进程 → `.dev-board/locks/restart-5280.lock` → `npm run build` → 启动 → 轮询 `/api/health` → 复验 → 删锁）。
2. 一键复验：

```powershell
$env:ASSETBOARD_URL = 'http://127.0.0.1:5280'
node asset-board/tests/c_integration_recheck.test.mjs
```

3. 若 `run_all.mjs:303` / `:121` 仍输出 `PENDING`，先按报告 §4 两处对齐再跑 `run_all.mjs` 与 `integration_acceptance.test.mjs`；同步处理 CK C12 的断言翻面（`integration_checklist.test.mjs`、`player_board.test.mjs`、`deadcode_audit.test.mjs`、`domain.test.mjs:278-279`）。
4. 全部活服务项 PASS 后，按报告 §7 回填：
   - `A174`：`integration_acceptance.test.mjs` 产生新的 passed `test_run` 后 `PUT /api/acceptance/A174`（状态带 run_id），同步更新 `reports/集成验收-2026-12-30.md` §7；仅当 `run_all` 对齐且集成验收 passed 后把 `CJ-P0-68` 置 `fixed` + `fix_info`。
   - `A182`：7 项挂载 + 9 固定一级 + `run_all` 全绿 + `npm run build` + 33/33 + 6519 + 11/11 只读 blocked + `dangling=0` + 指纹零漂移 + AZ 报告 §7 逐条真实结论齐备后 `PUT /api/acceptance/A182`。
   - 任一未达标保持「待验证」，不得写成已验证。

---

## 5. 本次运行与登记

- 脚本登记与运行（dev-board REST）：
  - script：`script_f1d0cc98-b4ed-4c2c-a666-7c0c60e6593e`（`c_integration_recheck.test.mjs`，type=integration，timeout=120s，端口 5205）
  - link：`link_676208bd-001b-47ed-9d74-d84afbe24041`（`source_type=plan` → `AB-PLAN-111`）
  - test_run：`run_69934ded-fec9-43b8-aa56-01e3b7b3e397` = `passed` / exit_code=0（2026-12-30T14:28:18Z，耗时 255ms）
- 本次实测（5280 不可达）：通过 28 / 失败 0 / 跳过 22，静态/文档/对齐核对通过，22 项活服务检查全部 `SKIP=live_service_unready`；`ALIGN-303` / `ALIGN-121` 输出 `PENDING`（owner=C/BH），未写成通过；详见报告 §5。
- 计划：`AB-PLAN-111` 经 `PUT /api/plans/plan_28d59cc0-0d0b-4f45-a216-c3d015e9a0f1` 置 `done`，checklist 3/3 勾选，`test_run_total=1 / test_passed_total=1`。`A217` 保持「待验证」由 C/最终收口按证据回填（本会话不自我认证验收状态）。
- 提交：仅 `git add` 本会话独占路径 `asset-board/tests/c_integration_recheck.test.mjs`、`reports/C集成后活服务复验剧本-2026-12-30.md`、`docs/交接-P2-CQ到C.md`，主提交 `e8f406c`（commit message 内联带 `plan-111`，并引用 `AB-PLAN-111` / `AB-REQ-115` / `A217` / `CJ-P0-68`）；本行由交接回填提交补记哈希。
