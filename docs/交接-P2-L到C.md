# 交接 · 缺陷修复会话 L → 会话 C（AB-PLAN-30：AB-036 回滚换形 + AB-037 活服务 33 分类）

> 写入者：会话 L（只写 `asset-board/server/src/core/publisher.js`（有条件）、`asset-board/tests/rollback_status.test.mjs`、本交接；另持锁重启 5280 复验）。
> 契约来源：`docs/并行开发分工-缺陷修复两会话-AB034-037-2026-12-30.md` §0/§3/§4/§5、`reports/一致性巡检-2026-12-30.md` §5/§8、dev-board Bug AB-036 / AB-037。
> 更新时间：2026-12-30。

## 1. L-0～L-4 交付状态

| 任务 | 状态 | 说明 |
|---|---|---|
| L-0 所有权前置 | **完成** | 开工读取了 `docs/交接-P2-E到C.md`（E-2 已声明完成并提交 `a4b3dd2`，`publisher.js` 无未提交改动）；AB-PLAN-23 计划虽仍为 `in_progress`，但 E 的交接文档已声明移交且当前工作区无 E 的 publisher.js 改动。按分工要求先完成 L-2（重启复验）再改 `publisher.js`，仅修改 `rollbackPublish()` 一处，完整保留 E 的 5 个 R 层只读分类剔除逻辑（`WRITABLE` 中删除 `original_npc/original_dialog_page/original_map/original_map_link/original_safe_zone` 与 `READONLY_BROWSE` 文案）；回归脚本断言 R 层只读 diff 仍 blocked |
| L-1 AB-036 回滚换形 | **完成** | `publisher.js rollbackPublish()`：`const flatEntry = w.forward ? w.forward(entry) : entry;`，写库 `data` 用 `flatEntry`；`entry_hash` 仍用文件原始条目 `entryHash(entry)` 保持漂移判定口径。`original_item #126`（木剑）改 `price` 发布→回滚后：源文件 Buffer 逐字节还原、格式指纹保持、`asset.data` 含 `stats.max_dc`/`stats.min_dc` 平铺字段且与 `flattenItem(源条目)` 完全一致、紧接 `/api/publish/diff` `files=[] / total_changes=0`；`original_monster #1` 改 `stats.max_dc` 同口径通过（`flattenMonster`） |
| L-2 AB-037 活服务复验 | **完成** | 持 `.dev-board/locks/asset-board-live.lock` 重启（锁获取 `2026-12-30T05:14:34.096Z` UTC = 13:14:34 +08；旧 PID 38192 → 新 PID 15356；健康检查 `2026-12-30T05:14:35.091Z`；锁已释放）。重启前 `/api/import/status` 28/28、`/api/categories` 33（合计 6519）；重启后 `total_categories=33`、`imported_categories=33`、`missing_categories=[]`、`/api/categories` 33 条、资产合计 6519，逐分类计数一致 |
| L-3 回归脚本 | **完成** | `asset-board/tests/rollback_status.test.mjs`（端口 5289，临时项目副本隔离，只读真实游戏仓）：35 条断言全绿 exit 0；脚本已登记 `script_8326dd88-127c-4d56-bc8a-bcab0a3c4994`，关联 `AB-PLAN-30`：`link_71af416a-46be-4138-ad74-feb529be23ec`；dev-board test_run `run_58572bc2-ccc1-43cb-9573-1d25b2e495ab` status=passed / exit 0 / 35.6s（排队后执行） |
| L-4 闭环 | **完成** | 本文件；AB-036 / AB-037 更新为 `fixed` + 完整 `fix_info`；仅提交自己的 3 个路径，commit message 含 `plan-30` 与 AB 编号 |

## 2. 5280 重启与复验明细（L-2 / AB-037）

- 锁：`.dev-board/locks/asset-board-live.lock` 以 `wx` 独占创建，内容 `{session:"L", plan:"AB-PLAN-30", purpose:"restart 5280 and verify 33 categories", started_at:"2026-12-30T05:14:34.096Z"}`；重启前确认锁不存在、仅 5280 在监听，未占用 C/D/K 测试端口（5289/5290/5295/5296/5297/5299 均空闲）；脚本 `finally` 释放锁。
- 启动方式：复用现有方式 `cwd=asset-board/server`、`node src/index.js`、`PORT=5280`（默认数据目录与 `ASSETBOARD_DATA_DIR` 保持一致），stdout/stderr 追加到 `log/asset-board-5280.log`；完整结果 `log/restart-5280-result.json`，过程日志 `log/restart-5280-run.log`。
- 重启前：`/api/import/status` `total_categories=28 / imported=28 / missing=[]`，缺少 5 个 R 层分类；`/api/categories` 33 条、资产合计 6519 → 复现 AB-037。
- 重启后：旧 PID 38192 结束，新 PID 15356 监听 5280；`/api/import/status` `total_categories=33 / imported_categories=33 / missing_categories=[]`；`/api/categories` 33 条、资产合计 6519、逐分类计数与 status 完全一致；5 个 R 层分类 `original_npc=170 / original_dialog_page=1006 / original_map=289 / original_map_link=729 / original_safe_zone=13` 均出现且 `imported=true`。
- 未改 `core/importers/*`；未影响其他会话测试端口。

## 3. 测试与验证记录

- 本地直接运行：`node asset-board/tests/rollback_status.test.mjs` → **35 通过 / 0 失败**（exit 0，端口 5289）。
  - L1：临时项目全量导入 33 分类、`/api/import/status` 33/33/无缺失、`/api/categories` 33 条与 status 逐分类一致、合计 6519；R 层只读 `original_npc` diff 仍 blocked。
  - L2：`original_item #126`（木剑）改 price 70 → 发布 → 回滚；源文件逐字节还原、指纹保持、台账 `data` 与 `flattenItem(源条目)` 完全一致、含 `stats.max_dc/stats.min_dc`、`status=draft`、`source_hash` 一致、回滚后 diff 为空。
  - L3：`original_monster #1` 改 `stats.max_dc` → 发布 → 回滚；文件逐字节还原、指纹保持、台账与 `flattenMonster(源条目)` 完全一致、回滚后 diff 为空。
  - L4：5280 活服务只读复验 33/33/6519 一致（不重启）。
- dev-board 触发：`run_58572bc2-ccc1-43cb-9573-1d25b2e495ab`，`status=passed`，`exit_code=0`，`duration_ms=35551`，`started_at=2026-12-30T05:17:34.403Z`，`finished_at=2026-12-30T05:18:09.954Z`，stdout 42 行（进入队列时状态为 `queued`，等待门禁后执行通过，未绕过互斥）。
- 脚本登记修正：首次 `POST /api/scripts` 因终端编码把中文路径写坏，已用 UTF-8 JSON `PUT /api/scripts/script_8326dd88-127c-4d56-bc8a-bcab0a3c4994` 修正命令/名称/描述后触发（dev-board 中脚本命令为 `node "E:/游戏/我的传奇管理台/asset-board/tests/rollback_status.test.mjs"`）。

## 4. 交接给 C 的注意事项（重要）

1. **`consistency.test.mjs` 旧断言需随 AB-036 修复同步更新（H 文件，L 未改）**：
   - 现文件约 L298 断言 `JSON.stringify(rbData) === JSON.stringify(probeEntryBefore)`（`probeEntryBefore` 是源文件嵌套形态）。AB-036 修复后台账按设计为**平铺形态**（含 `stats.*`，同时保留 `stats` 对象），因此该断言在本地复跑 `consistency.test.mjs` 时为 `44 通过 / 1 失败`（仅此一条）；这是旧断言与 A136 口径冲突，不是回滚失败。
   - 请 C 集成时将该断言改为 `JSON.stringify(rbData) === JSON.stringify(flattenItem(probeEntryBefore))`（脚本已导入 `flattenItem`），并可在 C4 补「回滚后 `/api/publish/diff` 为空」正式断言；H 交接 §3 第 3 条也建议由 C 在 AB-036 修复后升级。
   - `tests/run_all.mjs` 由 C 独占，L 未改；如其中有相同 raw-entry 断言需一并调整。
2. **R 层 5 个只读分类剔除逻辑完好**：`WRITABLE` 仍不含 `original_npc/original_dialog_page/original_map/original_map_link/original_safe_zone` 与 `equip_set`；`READONLY_BROWSE` 文案未动；`rollback_status.test.mjs` L1 已断言 `original_npc` diff blocked 且 `files=[]`。
3. **5280 活服务当前 PID 15356**（2026-12-30 13:14:34 +08 重启）已加载最新代码；C 后续若再次集成重启，请照旧持 `.dev-board/locks/asset-board-live.lock`，重启后 `/api/import/status` 应仍为 33/33 且合计 6519。
4. **`publisher.js` 变更仅一处**：`rollbackPublish()` 中新增 `flatEntry = w.forward ? w.forward(entry) : entry` 并用于 `UPDATE asset SET data`，`entry_hash` 仍按原始源条目计算；未改 E 的任何其他逻辑、未改 `core/importers/*`、未改 `tests/run_all.mjs`。
5. **长尾会话 N 约束**：`docs/并行开发分工-长尾补齐四会话-2026-12-30.md` 声明 N 不改 `core/publisher.js`；当前 L 的修改已提交，N 的发布指纹改动应只动 `routes/publish.js` 与 `Publish.vue`。

## 5. `run_all.mjs` 建议断言清单（仅 C 可写）

可复用 `tests/rollback_status.test.mjs` 的断言口径，或在 `run_all.mjs` Y/Z 段追加：

1. **AB-036 original_item 回滚换形**：
   - 临时项目单条 `original_item #126` 改 `price` → `PUT` 草稿 → `POST /api/publish {asset_ids:[id], include_prob:false, include_config:false}` → `POST /api/publish/:job/rollback`；
   - 源文件 Buffer 与发布前逐字节相等；格式指纹（缩进/EOL/尾换行/BOM）与发布前一致；
   - `GET /api/assets/:id` 的 `data` 含 `stats.max_dc` / `stats.min_dc` 平铺字段且 `JSON.stringify(data) === JSON.stringify(flattenItem(原始源条目))`；`status=draft`、`source_hash=sha256` 还原文件；
   - 紧接 `POST /api/publish/diff {asset_ids:[id], include_prob:false, include_config:false}` 返回 `files=[]`、`total_changes=0`。
2. **AB-036 original_monster 同口径**：
   - 临时项目 `original_monster #1` 改 `stats.max_dc` → 发布 → 回滚；源文件逐字节还原/指纹保持；`data` 与 `flattenMonster(原始源条目)` 一致（含 `stats.*`）；回滚后 diff 为空。
3. **AB-037 分类状态一致性**：
   - 临时项目全量导入后 `GET /api/import/status` → `total_categories=33`、`imported_categories=33`、`missing_categories=[]`、`categories.length=33`；
   - `GET /api/categories` → 33 条、逐分类 `asset_count` 与 status 一致、两边合计均 6519；
   - 5 个 R 层分类均出现且 `imported=true`；可选对 5280 活服务做只读核对（33/33/6519），不重启。
4. **只读分类不倒退**：`publisher.WRITABLE` 不含 `original_npc/original_dialog_page/original_map/original_map_link/original_safe_zone/equip_set`；R 层分类发布 diff 返回 `blocked` 且 `files=[]`。
5. **H 脚本同步**：C 将 `tests/consistency.test.mjs` C4 的 raw 条目比较改为 `flattenItem(probeEntryBefore)` 后，应回到 44（或更多）全绿；`run_all.mjs` 若含相同断言同步调整。

## 6. 提交与 Bug 台账

- 代码/测试/交接提交：`f32df1b`（`plan-30: L 会话 AB-036 回滚换形修复与 AB-037 5280 33 分类复验`；后续哈希补记提交见 git log）。
- AB-036（`bug_5e491f50-6836-4342-b1a9-25bf88d41089`）→ `fixed`，`fix_info` 已含 fix_date/change/files/verify_cmd/verify_result/test_run=`run_58572bc2-ccc1-43cb-9573-1d25b2e495ab`/commit=`f32df1b`。
- AB-037（`bug_d970a1ea-01de-416e-870a-c9f034303052`）→ `fixed`，`fix_info` 已含 5280 重启前后 28→33/6519 复验、verify_cmd/verify_result/test_run/commit。
- 计划 AB-PLAN-30 checklist 全勾并置 `done`；AB-PLAN-23 未由本会话改动（E 的交接文档已声明 E-2 完成并提交 `a4b3dd2`）。
- 未改 `tests/run_all.mjs`、`core/importers/*`、C/D/K 文件及真实游戏仓源文件（测试均在临时副本）。
