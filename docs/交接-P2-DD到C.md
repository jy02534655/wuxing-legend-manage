# 交接 P2 · DD → C：运行期数据源一致性总校验套件（AB-PLAN-124 / AB-REQ-128 / A230 / AB-076）

> 会话 DD，2026-12-30 23:00–23:25（+08:00）。依据 `docs/并行开发分工-保真回归与终检四会话-2026-12-30.md` §4、`docs/数据字典-2026-12-30.md`、`docs/文件权威源归属.md`（CV 持有，只读）、`reports/运行期数据源一致性总校验-2026-12-30.md`。

---

## 1. 开工与红线

- 开工经 `PUT /api/plans/plan_bba8ddf0-d543-4f1c-9397-36fb4a7ff20b` 置 `AB-PLAN-124` 为 `in_progress`（对应 `AB-REQ-128` / `A230` / Bug `AB-076` `bug_81afde96-1bb1-4abe-9537-b458e205f94d`）。
- **红线自查**：**真实游戏仓零改动**（脚本对 `E:/游戏/我的传奇/resources/data/**` 1069 个文件运行前后整树 sha256 一致）；**未改 `docs/文件权威源归属.md`**；未改数据字典；未改任何业务源码与游戏脚本；未重启 5280/5180；未写真实项目库（只读 `readOnly:true`）；未手工改 dev-board 记录；离线 `原版资料库` 不计作运行期源（Godot 脚本引用 0 且 `.gdignore` 存在）。

---

## 2. 交付物

| 文件 | 说明 |
|---|---|
| `asset-board/tests/runtime_source_audit.test.mjs` | 总校验套件（端口 5192 预留，只读真实仓；`DD_EMIT_JSON` 可选另存审计事实，不写游戏仓）。 |
| `reports/运行期数据源一致性总校验-2026-12-30.md` | 总校验报告：33 分类总表、双掉落路径对照、跨文件引用、Godot 读路径/孤儿/未登记路径、告警阈值、机器可核对 `dd:data` 附录。 |
| `docs/交接-P2-DD到C.md` | 本文件。 |

---

## 3. 核心结论（详见报告）

1. **33 分类源归属/指纹/计数**：R 层 9 + Demo 层 24（派生 2：codex / codex_group）；源条目 **6519** = 真实项目库 33 分类合计 **6519** = 数据字典 **6519**（逐类零差异）；数据字典格式指纹逐类一致；归属文档 `registered=37 / unregistered=7（仅 .tres/通配无指纹行）/ fingerprint_mismatch=0`，33 分类源文件 **owned 33/33**；读写边界 `WRITABLE 20 / READONLY_BROWSE 11 / special 2（original_drop 走 DROP_GROUP_WRITABLE、map 仅 spawn_regions/spawn_key）` 与 `publisher.js` 一致。
2. **双掉落路径不混算**：逐怪掉落 `original/monsters.json`（410 怪 / 14754 行 / 407 组，缺怪=0、缺物品=0）；公共掉落表 `drops/drops.json`（11 表 / 133 条，唯一虚拟货币 `gold` 11 行，缺物品=0）；`g_loot_service.gd:146` DROP-005 分支互斥；`cards/card_pools.json`（8 池 / 61 条）独立走 card_pool，不混入。
3. **跨文件引用**：道具→原版装备 0 断链；怪物 KIND 376 映射 0 缺失（地图刷怪 326 种中 5 种 Demo/特殊：charge、ranged、boss_dragon_guard、boss_dragon_guard@boss_lair、boss_wolf_king）；NPC 对话 170/1006/1373 按钮 0 缺失；NPC 商店 96 / 3132 行 0 缺失；地图连接 729 / 安全区 13 / 地图 289 / 区域 2131 0 缺失（source_map_id=0 哨兵 14 符合 meta）；套装 144 / 306 成员 0 缺失；Demo 商店 8 / 251 库存 0 缺失；任务 78 NPC/地图 0 缺失；卡池 61 条 0 缺失。**P1 告警**：Demo 道具图标 297 个中 117 个无同名 PNG（图标目录 235 含 55 micon_*，已匹配 180），如实列为素材覆盖缺口。
4. **Godot 读路径对拍**：扫描 348 个 `.gd`（`g_*.gd` 179 个），数据文件 336（排除 legacy/sim），运行时/loader 读取 330。
   - **孤儿文件 6**：已登记但无 Godot 读取路径 2 个（`original/maps.json`、`original/map_links.json`，R 层只读管理台投影，**不得据此删除**）；未登记未读 4 个（`items/set_bonuses.tres`、`original/assassin_skills.json`、`original/skill_exp.json`、`original/skill_power.json`）。
   - **游戏侧读取但归属文档未登记 4**：`original/bal002_set_parts.json`（`g_original_monster_table.gd:10`）、`quests/q_bounty_wolf_fang.tres`、`quests/q_main_01_01.tres`、`quests/q_side_blacksmith.tres`（`g_data_manager.gd:373` 递归 `.tres` 兜底）。按红线未改归属文档，请 C/CV 评估补登或迁移。
   - 可选/非资产缺失引用：`balance/global.tres`（`ResourceLoader.exists` 守卫）、`sim/baseline`（`sim/` 测试夹具）；`equipment/` 目录缺失由 `_load_dir` 静默跳过。
   - 离线 `原版资料库`：Godot 脚本/loader 非注释引用 **0**，`.gdignore` 存在，不计作运行期源。
5. **告警阈值**：P0 = 归属指纹 mismatch / 分类计数偏差 / 双路径混算 / 实质断链 / 真仓哈希变化（当前全 0，脚本 FAIL 阈值）；P1 基线 = 未登记读路径 4、孤儿 6、缺图标 117、数据字典 §2 归属列旧措辞（只告警）。
6. **文档漂移备注**：`docs/数据字典-2026-12-30.md` §2 归属登记列仍见「无指纹单元格 / 部分未登记 5/55」旧措辞，与归属文档 v1.13（37/7/0、无未登记 JSON）不一致；本会话未改文档，请 C 收口同步。

---

## 4. 给 C / 策划的后续项

- 评估 `original/bal002_set_parts.json` 与 `quests/q_*.tres`（3 个）是否补登 `docs/文件权威源归属.md`（CV 持有）或确认旧兜底可清理——本会话只读未改。
- 确认 6 个孤儿文件处置（尤其 `original/maps.json`、`original/map_links.json` 被 R 层只读视图使用，不可直接删除）；确认 117 个道具图标缺 PNG 的补齐或回退规则。
- 同步数据字典 §2 归属登记列措辞（C 收口）。

---

## 5. 测试与登记（真实记录）

- 脚本登记（dev-board REST）：
  - script：`script_b63d078f-b0d1-405b-bc17-5ee549d1aba4`（`runtime_source_audit.test.mjs`，type=audit，timeout=180s，端口 5192）
  - link：`link_7aadf216-ed7b-46d3-9685-f8cbb4a17c32`（`source_type=plan` → `AB-PLAN-124`）
  - test_run：`run_ca91de18-5344-4169-887c-0b512d7055c4` = `passed` / exit_code=0（2026-12-30T15:12Z 后，耗时 3986ms，输出 `通过 40 / 失败 0`）
- 本地实测：`node asset-board/tests/runtime_source_audit.test.mjs` → **通过 40 / 失败 0**（exit 0，端口 5192 预留；真实游戏仓 `resources/data/**` 1069 文件前后整树 sha256 一致）。
- Bug `AB-076`：经验证置 `fixed` + `fix_info`（含修复日期 / 涉及文件 / 验证命令与真实结果 / 主提交哈希）。
- 计划 `AB-PLAN-124`：测试 passed 后置 `done`，checklist 3 项勾选；`A230` 经 `PUT /api/acceptance/A230` 回填已验证（带 run_id）。

---

## 6. 提交

- 主提交：`edb584e`（`test(audit): 会话 DD 运行期数据源一致性总校验套件`），仅 `git add` 本会话独占路径 `asset-board/tests/runtime_source_audit.test.mjs`、`reports/运行期数据源一致性总校验-2026-12-30.md`、`docs/交接-P2-DD到C.md`；commit message 内联带 `plan-124` / `AB-076` / `AB-PLAN-124` / `AB-REQ-128` / `A230`。
- 回填提交：本交接文档回填主提交哈希与台账状态（`docs(handoff): DD 交接回填主提交哈希 edb584e（plan-124 / AB-076）`）；dev-board 台账回填：`[AB-076]` → `fixed` + `fix_info`、`AB-PLAN-124` → `done`（checklist 3/3，test_run passed）、`A230` → `已验证（2026-12-30；run_ca91de18-5344-4169-887c-0b512d7055c4 passed）`（`docs/验收清单.md` 由 dev-board 服务端回写，未纳入本会话提交，请 C 统一收口勿回滚）。
