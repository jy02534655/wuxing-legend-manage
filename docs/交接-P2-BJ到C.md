# 交接 · 会话 BJ 到 C（AB-PLAN-78 / AB-REQ-82 / A184 / AB-060）

> 日期：2026-12-30  
> 关联：`AB-PLAN-78`（`plan_ebd1cf4f-9de1-4009-bcda-ca4a14b27834`）、`AB-REQ-82`、`A184`、Bug `AB-060`（`bug_afffd4bb-457e-489e-8502-2c29bd31fbe0`）  
> 详细报告：`reports/用例组能力补强-2026-12-30.md`  
> dev-board 侧交接：`E:/游戏/dev-board/docs/交接-用例组写入点-2026-12-30.md`

## 1. 交付内容

1. **dev-board 合规写入点**（独立仓 `E:/游戏/dev-board`）
   - 新接口：`PUT /api/requirements/:key/test-groups`，body `{ project_id, test_group_ids: string[] }`。
   - 校验：`test_group_ids` 必须为字符串数组且元素非空；组 ID 必须存在于 `test_group` 且属于同一项目；未知字段/缺 `project_id`/不存在组/跨项目组均 400。
   - 写入：更新 `requirement.test_group_ids`（去重保序）；有实际变化时由服务端自动写字段级 `change_log`（`action=update`、`changes=[{field:'test_group_ids', old, new}]`、`created_at`）；无变化不写空记录。
   - 白名单：`core/validation.js` 的 `REQUIREMENT_FIELDS` 加入 `test_group_ids`，并新增 `validateRequirementTestGroups`；通用 `POST/PUT /api/requirements` 携带该字段时同样走预校验与联动写入。
   - 同步保留：`tools/sync_legend_library.py` 重建 `requirement` 表时带回 `test_group_ids`，`POST /api/library/sync` 不清空绑定，既有派生缺口口径不变。
   - 回归：`tests/requirement_test_groups.test.mjs`（38 断言，5238 起空闲端口 + 临时数据目录，真实库零写入），已接入 `tests/run_all.mjs`。
2. **5180 低峰重启**：确认 `/api/health` `running=0 / queued=0 / retrying=0` 后重启，旧 PID `32544` → 重启后 PID `6460`，重启后健康；未影响在跑门禁。收尾复核时监听 PID 为 `25984`（期间有其他会话再次重启），新接口经实测仍生效。
3. **真实需求补链**：仅对确有真实用例组证据的 `AB-REQ-01..08/16/28` 共 10 条经接口补链（每条 200 + change_log old→new）；`no_test_case` 缺口 88 → 78；其余 78 条保持缺口，未补造用例组。
4. **闭环与 Bug**：`AB-PLAN-78` → `done`（`closure_gaps=[]`）；`AB-REQ-82` 派生 `implemented`（仍保留 `no_test_case`）；脚本 `script_17a5e4d0-3b44-4813-9c06-003fb99667c3`、link `link_cdbc738a-b549-46b8-a798-3cba7eaebd11`、test_run `run_3dab67cc-ab84-4acd-b5ef-32f37652e901`（passed / exit 0）；`AB-060` → `fixed` + `fix_info`。

## 2. 提交

- dev-board：`257cdcdeb6c6d6b04bced96ec0a7f30d473a1666`（代码/测试/工具）、`ea07a26f11dde921c8abf1e24a494a2a7b03d122`（dev-board 交接文档）。
- 管理台：本文件与 `reports/用例组能力补强-2026-12-30.md` 提交（哈希见 `AB-060.fix_info` 与管理台 `git log`）。

## 3. 给 C / 后续会话的注意事项

- **不要回退 `tools/sync_legend_library.py` 对 `test_group_ids` 的保留逻辑**，否则一次资料同步/需求编辑就会清空已补链的用例组。
- 5180 当前监听 PID `25984`（收尾复核时）已加载新接口；如后续集成需再次重启，请先确认 `/api/health` 无 running/queued/retrying，并按低峰协调执行。
- 仍存在 `no_test_case` 缺口的需求属于**确无用例组证据**，不得通过新建空用例组或直接改库消除；需如实保留缺口。
- dev-board 仓内另有其它会话未提交的 `server/src/core/sync.js` 与 `web/src/**` 改动，本会话未触碰、未纳入提交，请勿误归属。
