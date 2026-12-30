# 交接 · 会话 AP → 会话 C（AB-PLAN-60 / AB-REQ-64 / A166 · 真实浏览器 E2E UI 冒烟与交互基线）

> 写入者：会话 AP（新增/独占：`reports/UI冒烟-2026-12-30.md`、`reports/images/ui-smoke-2026-12-30/*`、`asset-board/tests/ui_e2e_smoke.mjs`、`docs/交接-P2-AP到C.md`；dev-board 计划 / 脚本登记 / 关联 / test_run / 新 Bug）。
> 契约来源：`docs/并行开发分工-跨仓与保障四会话-2026-12-30.md` §2（AB-PLAN-60）；`AGENTS.md` §2/§3/§6/§8。
> 更新日期：2026-12-30。

---

## 1. 交付状态（AP-1 / AP-2 / AP-3）

| 任务 | 状态 | 文件 / 证据 | 说明 |
|---|---|---|---|
| AP-1 5280 真实浏览器逐页点击冒烟 | **完成** | `reports/UI冒烟-2026-12-30.md` §3/§4；`reports/images/ui-smoke-2026-12-30/` 30 张 | Chrome 无头 + CDP（1600×1000，真实鼠标坐标点击 + `Escape` 键）逐页点击 19 页：9 固定一级 + 系统分组 9 页 + 只读分类 equip_set；90/90 断言通过；卡片/表格切换、药品二级分类、只看缺图、4 个 `?detail=` 弹窗 + ESC（含深链直达复开）、任务连线图/台词、素材覆盖度 + 搜索 `skill`；发布页仅 diff 预览 |
| AP-2 报告与截图基线 + 真实问题建 Bug | **完成** | 报告 §5.2、§7；dev-board `AB-059`（`bug_04f8ded5-2fb1-41f2-8632-26c4b3634d57`，open / low / 易用性缺陷） | 只读零写入：全程非 GET 仅 `POST /api/publish/diff`；未点最终发布；真实游戏仓 `resources/data` 1069 文件 size/mtime 零变化；**未改任何业务源码**；发现 1 个统计口径展示问题已建 AB-059（open，待 B 评估修复） |
| AP-3 自动化脚本 + 交接 + 登记 / test_run / 提交 | **完成** | `asset-board/tests/ui_e2e_smoke.mjs`（登记端口 5259）；`script_25fe0f8f-8c50-48a9-993e-b6a75fbbfad1`；`link_965dde40-1036-4de7-a756-50cdabd0aa82`；`run_ebf093ed-bc55-4e35-8458-3d7a34e676d0` | 真实浏览器模式 `passed`，exit 0，58 / 0，耗时 67.6s（排队 57s）；计划 AB-PLAN-60 置 `done` 勾选 checklist 3/3；提交带 `plan-60`（仅本会话 4 个路径） |

## 2. 给 C 的集成注意（必读）

1. **5280 运行进程早于 S 后端改动（非代码缺陷，需重启后复验）**：
   - 实测 `GET /api/categories/health → 404`，分类与字段页「元数据健康度」区域暂不可用；工作区源码 `asset-board/server/src/routes/categories.js:7-12` 已注册 `GET /health`（在 `/:key` 之前）。
   - AP 未重启 5280（遵守只读采样约束）。**C 重启/集成 5280 后请复跑 `ui_e2e_smoke.mjs`**，预期 `catHealth404` 告警消失、其余断言保持全绿；若重启后仍 404，再按真实缺陷建 Bug。
2. **GM 503 为设计降级**：`/api/gm/state`、`/api/gm/history` 返回 503，页面已有「未连接」告警 + 三步排查（与 AB-043 一致）；脚本按白名单记为告警，不判失败。
3. **校验中心 4 error 红色告警为真实数据提示**：4 条 NPC 引用缺失（`npc_board` / `npc_guard`），页面高亮并提示跳转 `/npcs`；不属页面错误。
4. **favicon**：首轮采样曾记录 `/favicon.ico → 404`；随后（约 08:17 后）复采返回 200（SPA fallback HTML，6880 字节），当前不可复现，未建 Bug；建议 C 重启后顺带复核。
5. **AB-059（open，待 B）**：道具「药品」二级分类下显示「共 47 条 · 缺图 163」（全库口径），但药品组实际 0 缺图（勾「只看缺图」= 0 卡；API `group=potion` total=47 / facets.missing_image=163）。根因 `server/src/routes/domain.js:316-323` facets 在 group 过滤前计算、`web/src/views/ItemList.vue:26` 未标注口径；筛选本身正确，属 low 易用性展示问题。AP 未改代码。
6. **并行提交注意**：工作区含其他会话未提交改动（`asset-board/server/src/**`、`docs/**`、`reports/**` 等）；AP 提交只 `git add` 本会话 4 个路径，未夹带他人文件。

## 3. dev-board 证据

| 项目 | 值 |
|---|---|
| 计划 | `AB-PLAN-60`（`plan_1a1c560b-e820-4b6c-9656-33aba53120aa`）：开工 `in_progress` → 测试通过后 `done`，checklist 3/3 勾选，`config.test_cases` 3 条保留 |
| 脚本登记 | `script_25fe0f8f-8c50-48a9-993e-b6a75fbbfad1`（`type=integration`、`gate=none`、`timeout=300`、`tags=[e2e,integration]`；命令 `node "E:/游戏/我的传奇管理台/asset-board/tests/ui_e2e_smoke.mjs"`；`client_request_id=ab-plan-60-ui-e2e-smoke-script-v1`） |
| 计划关联 | `link_965dde40-1036-4de7-a756-50cdabd0aa82`（`source_type=plan`、`source_id=plan_1a1c560b-e820-4b6c-9656-33aba53120aa`、`relation_type=verify`） |
| 最终 test_run | **`run_ebf093ed-bc55-4e35-8458-3d7a34e676d0`** — `status=passed`、`exit_code=0`、`duration_ms=67568`、`MODE=browser`、`PORT=5259`、58 通过 / 0 失败；触发前 `/api/health` running=1/queued=0，**排队 57s 后执行** |
| 前序迭代（如实记录） | 3 次失败均为脚本夹具问题：`run_ba432d41…`（分类 key 列表误含 `set`）、`run_9529a743…`（Chrome 临时 profile 放在工作区触发清理冲突，exit 3221226505）、`run_9e0818c6…`（素材覆盖度未等待异步渲染 `.cov-cell`）；均已修正，非业务缺陷 |
| 新 Bug | `AB-059` `bug_04f8ded5-2fb1-41f2-8632-26c4b3634d57`（`open`、`low`、`易用性缺陷`，source 指向 `reports/UI冒烟-2026-12-30.md` §4.2 + 截图 `04-items-potion.png`） |
| 本地直接运行 | `node "E:/游戏/我的传奇管理台/asset-board/tests/ui_e2e_smoke.mjs"`（真实浏览器模式；无浏览器时明确输出 `MODE=fallback` 并降级为 HTTP + DOM 源码契约检查，已写明限制，不伪装真实交互） |

## 4. 脚本口径与复跑

- 端口：**5259** 为登记标识（不监听端口，避免与 5280 等冲突）；默认目标 `http://127.0.0.1:5280`（`ASSETBOARD_URL` 可覆盖）；CDP 端口默认 9529（`UI_E2E_CDP_PORT` 可覆盖）；Chrome profile 在 `os.tmpdir()`，结束关闭并尽量清理。
- 只读断言：非 GET 请求必须是 `POST /api/publish/diff` 白名单；不点击「发布全部」；冒烟前后 `/api/publish/jobs` JSON 完全一致；不修改业务源码与真实游戏仓。
- 已知告警（不判失败）：`/api/gm/state|history` 503（设计降级）、`/api/categories/health` 404（旧进程，待 C 重启收敛）、`/favicon.ico` 404（若出现，当前已不可复现）。
- 采样时间窗口约 08:10–08:20（人工走查）与 08:56–08:58（最终 test_run）；期间并行会话仍在提交，C 重启后以最新运行结果为准。

## 5. 本会话提交

- `git add` 仅：`reports/UI冒烟-2026-12-30.md`、`reports/images/ui-smoke-2026-12-30/`（30 张 PNG）、`asset-board/tests/ui_e2e_smoke.mjs`、`docs/交接-P2-AP到C.md`。
- **并行提交覆盖说明（如实记录）**：AP 完成 `git add` 后、执行 `git commit` 期间，AZ 会话（plan-68）的并发提交把已暂存的本会话 34 个文件一并收进了 `9fcafd5`（提交信息为 plan-68 总控收口，非 AP 本意）。AP 不改写共享历史；随后新增本 follow-up 提交（message 带 `plan-60`）补记本说明并移除走查草稿误入目录的 `probe-overview.png`，本会话正式交付物以 `9fcafd5` + 本 follow-up 提交为准。
- 本会话交付文件清单：`reports/UI冒烟-2026-12-30.md`、`reports/images/ui-smoke-2026-12-30/01…29*.png`（30 张，索引见报告 §7）、`asset-board/tests/ui_e2e_smoke.mjs`、`docs/交接-P2-AP到C.md`。
- 提交信息内联并带 `plan-60` / `AB-059`、验证命令与 `run_ebf093ed…` 结果；提交哈希见 `git log --grep plan-60`（本文件不自我引用哈希以避免循环）。
- 未 push 远端；未改业务源码；未重启 5280；真实游戏仓零写入。
