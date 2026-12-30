# 交接 · 会话 BP → 会话 C（AB-PLAN-84：端到端业务操作演练与交付演示）

> 写入者：会话 BP（独占写 `asset-board/tests/e2e_workflow_drill.test.mjs`、`docs/端到端操作演练-2026-12-30.md`、本文件）。
> 依据：`docs/并行开发分工-用户视角与跨仓终检四会话-2026-12-30.md` §4、`AB-REQ-88` / `A190`、`AGENTS.md` 第二/三/六/七/八节。
> 红线自查：未写真实库与游戏仓（跑前跑后 mtime/size/sha256 零变化）；未重启 5280；未改业务源码；未绕过「PUT 草稿 → diff 二次确认 → 发布」；只提交本人路径。

## 1. 交付物与登记

| 编号 | 文件 / 记录 | 说明 |
|---|---|---|
| BP-1 | `asset-board/tests/e2e_workflow_drill.test.mjs`（新） | 5232 端口；`os.tmpdir()` 独立项目 + 真实源 `original/items.json` 逐字节切片 12 条；真实入口 `server/src/index.js` 自起整服务；全流程 + 外部漂移恢复点；**81 通过 / 0 失败 / exit 0** |
| BP-2 | `docs/端到端操作演练-2026-12-30.md` | 逐步界面路径 + 等价接口 + 预期 + 实测 + 常见错误 + 恢复点 + 只读分类与两步发布红线 + 《管理台使用手册》索引 |
| BP-3 | `docs/交接-P2-BP到C.md`（本文件） | C 集成重启 5280 后复验步骤与遗留项 |
| 需求 / 验收 | `AB-REQ-88` / `A190` | `AB-PLAN-84`（`plan_4cfdf5e8-2f01-414e-8e0f-54f331769ff7`） |
| 脚本登记 | `script_e85db95c-fff2-4662-989a-5665a2ab1ee4` | `node "E:/游戏/我的传奇管理台/asset-board/tests/e2e_workflow_drill.test.mjs"`，type=e2e，timeout=600；由前置 CI 会话登记，BP 复核命令一致 |
| 计划关联 | `link_57247166-f95d-492e-81f2-a4c2a3434df5` | source_type=plan → `plan_4cfdf5e8-2f01-414e-8e0f-54f331769ff7`，relation_type=verify（已存在，BP 复核） |
| test_run | `run_15e596dd-657b-4f58-9fae-3a7e559ad6a1` | **passed / exit 0 / 1925ms**，81 通过 / 0 失败；日志 `.dev-board/logs/run_15e596dd-657b-4f58-9fae-3a7e559ad6a1.log`；`temp/e2e-drill/trace.json` 留 50 条命令摘要 |
| 新增 Bug | `AB-064`（`bug_ec5c4c56-c6bf-459e-9171-62dc1ce57d08`，`open` / `low` / `数据一致性`） | 发布写回把非目标条目的 `N.0` 浮点字面量重排为 `N`，字节级改动超出「仅被改字段那一行」；语义与格式指纹不变；关联 `AB-PLAN-84` |
| 关联既有 Bug | `AB-063`（`open`，CG 计划在修） | 本脚本旧版按「回滚漂移冲突返回 400」断言；联调时路由已按 AB-063 映射为 **409 + `code=rollback_conflict` + `conflicts` + `external_backup_dir` + `force` 透传**，BP 已把断言对齐为当前契约并新增 `force=true` 覆盖回滚实测（S8b）；未改 AB-063 状态 |

## 2. 脚本行为与关键口径（给 C）

1. **完全隔离**：`ASSETBOARD_DATA_DIR` 指 `os.tmpdir()/assetboard-e2e-drill-*/data`，项目路径 `…/proj`，只放切片后的 `resources/data/original/items.json`（12 条、保留 `N.0` 字面量、`SPACE(2)/LF/无尾换行/无 BOM`）；导入 `original_item` 后目标铁剑 `original_176`：`price 1000→1234`、`stats.max_dc 9→12`。
2. **真实入口 + 互斥**：`import server/src/index.js` 自起 5232；启动前探测 `5232/api/health`，被占用 `exit 2` 不换端口。
3. **写链路只走红线**：`PUT` 非法值被拒 400 → 合法草稿 `status=draft` 且源文件字节不变 → `POST /api/publish/diff`（逐文件真实指纹，只读不写盘）→ `POST /api/publish` → 指纹零漂移 + 目标写回 + 非目标语义零变化 + 游戏侧 `g_original_monster_table.gd::_load_items()` 镜像核对 + 台账/同文件哈希同步 + 备份 manifest → `GET /api/validate`（缓存 miss、error=0、issue 集合与基线相等）→ `POST /api/publish/:id/rollback`（源文件逐字节还原、指纹还原、台账还原、**diff=0**）。
4. **恢复点已测**：外部漂移 → 回滚 `409 rollback_conflict` + `external_*` 留档 + 源文件不被覆盖 → 从发布备份 `.bak` 手工还原 + `POST /api/import` 重导入 → diff=0；另测 `POST rollback {force:true}` → 200、`force_override=true`、外部版本先留档、逐字节还原 + diff=0。
5. **零写入**：跑前跑后比对游戏仓 `original/items.json`、`g_original_monster_table.gd`、真实 `server/data/registry.db`、真实项目库 `.asset-board/asset-board.db` 的 mtime/size/sha256 全相等；真实注册库不含临时项目路径。回归钩子在临时项目如实 `skipped`（无 `resources/data/sim` 场景），不伪装 passed。
6. **预期结果**：`[BP] 结果：通过 81 / 失败 0`，exit 0；日志中唯一「观察」为 `AB-064`（13 行 `N.0` 字面量重排）与回滚后 `draft_count=1 / pending_count=0` 的口径提示。
7. **运行时**：本机 `node v22.23.4` 直接可跑（依赖 `node:sqlite`）；若 PATH 的 `node` 是 bun shim，用真实 Node 执行或经 dev-board 触发（dev-board 节点为 v24.24.0）。

## 3. C 集成重启 5280 后复验步骤

> 写链路禁止指向真实 5280 真实项目（会改真实游戏仓 `original/items.json`）。5280 页面只做只读核对；写链路一律走本脚本的隔离临时项目。

1. **重启与静态门禁**：C 完成挂载并重启 5280 后，先跑既有只读/门禁（`ui_e2e_smoke.mjs`、`run_all.mjs` 等按既有分工），确认 5280 健康。
2. **隔离全流程复验（必跑）**：
   ```powershell
   node "E:/游戏/我的传奇管理台/asset-board/tests/e2e_workflow_drill.test.mjs"
   ```
   预期 `81 通过 / 0 失败 / exit 0`；确认 5232 未被占用（被占用脚本会 exit 2，等占用方结束，不换端口绕过）。也可在 dev-board 触发脚本 `script_e85db95c-fff2-4662-989a-5665a2ab1ee4`，按服务端返回如实记录 `passed / skipped / queued`。
3. **5280 页面只读对照（不点发布/回滚）**：按 `docs/端到端操作演练-2026-12-30.md` §2 的界面路径逐屏核对控件是否可见、文案一致：
   - `/items` 搜「铁剑」→ 详情大弹窗含「完整字段（草稿编辑）」与「保存（草稿）」「去发布（主数据）」；
   - `/system/publish` 有「刷新待发布变更」「发布该资产 / 发布全部」、文件卡片显示真实格式指纹、发布记录表有「回滚」「重跑回归」；
   - `/system/validate` 校验中心、`/system/import` 导入与备份、`/system/logs` 变更日志可达。
4. **如要在页面上完整演练写链路**：另开临时克隆项目（复制真实源到 `os.tmpdir()` 并登记临时项目，按 `docs/端到端操作演练-2026-12-30.md` 步骤操作），不得在真实项目点最终发布/回滚；真实游戏仓零写入红线不变。
5. **CI/文档联动**：集成后如发布/回滚接口契约再变（状态码、`force` 透传、指纹字段），先跑本脚本；若断言因合理契约变化失败，按真实行为更新断言并在交付说明写明，不得把未跑写成通过。

## 4. 遗留项与后续建议（如实）

| 项 | 状态 | 建议 |
|---|---|---|
| `AB-064` 写回重排 `N.0` 浮点字面量 | open / low | 后续修 publisher 序列化（只替换目标字段值、保留其它行字节），或由归属登记/验收口径明确接受数字规范化；修复后 `e2e_workflow_drill.test.mjs` 的「字节级改动有界」应改为「仅目标 2 行变化」并重跑 |
| `AB-063` 回滚 409 / `force` | open（CG 在修，代码已生效） | CG 按自身流程收口并更新台账；BP 脚本已对齐 409/`force` 契约 |
| 界面回滚无 `force` 入口 | 现状（仅接口支持） | 若运维需要界面恢复外部漂移，另立需求在发布页冲突提示中提供显式确认入口；当前文档只把 `force` 记为接口恢复点 |
| 回滚后 `draft_count=1`（状态置 `draft`） | 观察项，精确 diff=0 | 属现有状态机口径；如需精确徽标可在回滚后重导入或后续统一状态口径 |
| 真实项目回归 `passed` 路径 | 本演练在临时项目 `skipped` | 由具备 `resources/data/sim` 场景的项目发布时验证；不在本计划范围 |
| 5280 真实浏览器逐屏复验 | 未做（只读页面路径已列在 §3） | 由 C/BH 在集成重启后按 §3 步骤 3 执行；或并入后续 UI 冒烟 |

## 5. 复跑与排障速查

| 现象 | 处理 |
|---|---|
| `端口 5232 已被占用…exit 2` | 等占用方结束；不要 kill 他人进程或换端口绕过 |
| `node:sqlite` 缺失 / bun shim | 换真实 Node ≥ 22.5 执行，或走 dev-board 触发 |
| 回滚断言失败（期望 409 得 400 或反之） | 核对当前路由是否已按 AB-063 映射 `err.status`；以真实响应为准更新断言并在交接说明 |
| dev-board `error` 且 duration/exit 为空 | 看 `.dev-board/logs/run_*.log` 是否被重启截断，重跑并如实记录 |
| 写回行数超出「目标 2 行」 | 命中 `AB-064`；脚本按 `≤ 源内 N.0 行数` 作有界断言并在日志标注，不是新回归 |

## 6. dev-board 状态

- `AB-PLAN-84`：`in_progress → done`（测试记录 `run_15e596dd-657b-4f58-9fae-3a7e559ad6a1` `passed` 后置 done）。
- `AB-REQ-88`：由关联计划状态 + 测试记录派生；最近一次 `test_run` 为 `passed`。
- 主提交：`21f764e`（`feat(asset-board): BP 端到端业务操作演练与交付文档（AB-PLAN-84 / AB-REQ-88 / A190 / plan-84）`，仅含 `asset-board/tests/e2e_workflow_drill.test.mjs`、`docs/端到端操作演练-2026-12-30.md`、本文件）；本文件哈希回填说明见后续 `plan-84` 提交（`git log --grep "plan-84"`）。
