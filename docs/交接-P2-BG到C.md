# 交接 · 会话 BG → 会话 C（AB-PLAN-75：数据缺陷可修组 AB-046 / AB-052 / AB-054 / AB-059）

> 写入者：会话 BG（独占写 `asset-board/tests/data_fix_verify.test.mjs`、`reports/数据缺陷修复-2026-12-30.md`、本文件；`docs/文件权威源归属.md` 与 `web/src/lib/dropImpact.js` 的 AB-054 注释、`web/src/views/ItemList.vue` 的 AB-059 统计文案；以及 dev-board 四 Bug 状态与脚本登记）。  
> 契约：`docs/并行开发分工-缺陷清零与集成全绿四会话-2026-12-30.md` §3、`reports/数据质量治理-2026-12-30.md` §8、`AGENTS.md` 第二/三/五/六/七节。  
> 更新时间：2026-12-30。  
> 红线自查：未改业务源码（仅 ItemList.vue 统计文案与 dropImpact.js 注释）；未直接写游戏仓源文件（quotes/drops 写回均由 5280 publisher 按两步发布完成）；未绕过 diff 二次确认；未擅改 AB-047/048/050/051/053；未手工改 `test_run.status`。

## 1. 交付与结果

| 编号 | 任务 | 结果 / 证据 |
|---|---|---|
| BG-1 | AB-046 high 任务 NPC 真缺失修复 | **完成**。临时项目（5241 临时项目副本）：validate error 4→2→0、diff 命中 quests.json（2 任务/4 字段）、指纹 2sp/LF/尾换行/无 BOM。真实库持 `.dev-board/locks/asset-board-live.lock` + `VACUUM INTO` 备份 `backup/asset-board-pre-BG-2026-12-30T09-30-11-465Z.db` 后两步发布：`POST /api/publish/diff` 命中 2 文件 5 处变更、`removed_in_source=0` → `POST /api/publish` job **`pub_782a0b8f-ac57-4954-96d8-b8c0a74972ab` done**（stats files=2/assets=3/changes=5）。发布后 `/api/validate` error **4→0**、diff=0、`quests.json` 指纹保持；锁已释放。 |
| BG-2a | AB-052 公共掉落 crystal_sword 合并 | **完成**。`boss_dragon_guard` 内两条（weight 15+10）合并为 1 条 `weight=25`（qty 1-1）；drops.json 11 表 **133 条**（修复前 134）；全文件 crystal_sword 保留 3 条（boss:5 / boss_dragon_guard:25 / volcano:8）；指纹保持 2sp/LF/尾换行/无 BOM；DB prob_entry 与源文件一致。 |
| BG-2b | AB-054 文档/注释 195→134 订正 | **完成**。`docs/文件权威源归属.md` drops 行与 `web/src/lib/dropImpact.js` demo.group_key 均改为「11 表 / 134 条」，并注明 AB-052 合并后 133 条、另 card_pools 8 池 61 条合计 195。 |
| BG-2c | AB-059 ItemList 二级分类统计口径 | **完成**。`web/src/views/ItemList.vue` 工具栏缺图文案：无搜索显示「全库缺图 M」，有搜索词显示「当前搜索范围缺图 M」，tooltip 明确「全库口径（按当前搜索词过滤，不含二级分类/来源筛选）」。5280 实测 group=potion total=47 / facets.missing_image=163 / missing=1 total=0。 |
| BG-3 | 测试 / Bug 闭环 / 报告 / 交接 | **完成**。`tests/data_fix_verify.test.mjs`（5241）通过；四 Bug 更新 `fixed` + `fix_info`；报告 `reports/数据缺陷修复-2026-12-30.md`；本交接；dev-board 登记/test_run/提交见 §3。 |

## 2. 关键决定与给 C / 归属方的提示

1. **AB-046 的 NPC 取值偏差（必须知悉）**：治理报告建议 `npc_guard→npc_town_guard_01`，但 `quest.giver_npc/turn_in_npc` 的 schema 枚举是导入时按既有取值派生的（`options_source: distinct:quest.giver_npc`），`PUT /api/assets/:id` 写入校验对 `npc_town_guard_01` 返回 400 `enum_unknown`（`fieldValidator.js:48`），即使该 NPC 在 `npcs/npcs.json` 真实存在。为不绕过写入校验、不改分类 schema 元数据，BG 采用枚举内真实存在、已被 4 条任务引用的守卫 NPC **`npc_town_guard_square`（广场卫兵）**；`q_bounty_wolf_fang` 按建议用 `npc_town_notice_board`。发布后 validate error=0。若设计坚持 `npc_town_guard_01`，需归属方先将守卫枚举纳入 quest schema 或调整 NPC 设计后再走两步发布，并同步本测试断言与 Bug fix_info。
2. **跨会话断言同步**（BG 未改他人文件）：
   - `asset-board/tests/run_all.mjs:121`（C/BH）「概率条目 195 条」：合并后 133+61=**194**，请 BH/C 同步（与 `icons.data.total>=200→180` 一并处理）。
   - `asset-board/tests/drop_impact.test.mjs:319`（Q）「134+61=195」→ 133+61=194。
   - `asset-board/tests/data_quality.test.mjs`（AY）只读基线断言「11 表/134 条、重复 1 组 crystal_sword 15+10」基于修复前真实库；真实库已修复后该脚本会偏旧，请 AY/归属方同步为修复后状态或改用历史基线夹具。
3. **未擅改**：AB-047 / AB-048 / AB-050 / AB-051 / AB-053 保持 `open`，数据与 Bug 状态未动。
4. **真实库变更记录**：`E:/游戏/我的传奇/resources/data/quests/quests.json`（2 条任务 NPC 字段 4 处）与 `resources/data/drops/drops.json`（boss_dragon_guard crystal_sword 合并）；旧文件备份在 `E:/游戏/我的传奇/.asset-board/file_backups/`（publisher 自动生成），DB 备份 `backup/asset-board-pre-BG-2026-12-30T09-30-11-465Z.db`，可用回滚接口或备份还原。
5. **锁**：仅 BG 使用并已释放；未重启 5280、未改 C 独占文件。

## 3. dev-board 登记与 test_run（已回填）

- 脚本：`script_28986384-0960-431a-ab30-28dc7d6728c1` — `node "E:/游戏/我的传奇管理台/asset-board/tests/data_fix_verify.test.mjs"`（type=integration，timeout=120，tags=[audit,integration]）。
- 关联：`link_a8eb2231-6d09-4cec-a4c0-1a512300f628`（verify → `AB-PLAN-75` / `plan_28d16a3a-84f2-4c8e-8e93-e5e7674b13b4`）。
- Bug：AB-046（`bug_18cb7bee-4598-4783-8e3d-7abfbb202351`）、AB-052（`bug_ba4efada-b188-48ee-aaae-8faf927fdde1`）、AB-054（`bug_dd79172f-0e7b-44ca-bfa9-4edd81b355e3`）、AB-059（`bug_04f8ded5-2fb1-41f2-8632-26c4b3634d57`）经 REST PUT 更新 `status=fixed` + `fix_info`（含证据、发布 job、备份路径、test_run）。
- `test_run`：`run_6d89beda-9737-4c9a-ba81-29e59de47250` **passed / exit_code=0**（3197ms，stdout 36 行，26 通过 / 0 失败）。
- 计划：`AB-PLAN-75` 开工 `in_progress`；全量验证与四 Bug 闭环后置 `done`。
- 提交：主提交 **`33504c6`**（仅 `git add` 本会话 6 个独占路径：`asset-board/tests/data_fix_verify.test.mjs`、`reports/数据缺陷修复-2026-12-30.md`、`docs/交接-P2-BG到C.md`、`docs/文件权威源归属.md`、`asset-board/web/src/lib/dropImpact.js`、`asset-board/web/src/views/ItemList.vue`，message 内联带 `plan-75` / `AB-046` / `AB-052` / `AB-054` / `AB-059`）；Bug `fix_info.commit` 已回填 `33504c6` 与 `test_run`；本行补记哈希的提交亦带 `plan-75`。
