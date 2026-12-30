# 交接 · 会话 BO → 会话 C（AB-PLAN-83：游戏仓 AB-049 meta 统计漂移确定性重算）

> 写入者：会话 BO（独占写游戏仓 `resources/data/original/monsters.json`（仅 meta 段重算）、`tests/unit/test_monsters_meta.gd`（新）、本文件；管理台 dev-board `AB-049` 状态/fix_info 更新与脚本登记）。  
> 契约：`docs/并行开发分工-用户视角与跨仓终检四会话-2026-12-30.md` §3、`AGENTS.md` 第一~三/六~八节、游戏仓 `AGENTS.md` §2/§7~§8、`docs/文件权威源归属.md` §2.2/§3。  
> 更新时间：2026-12-30（18:33 写回，18:38 绿跑）。  
> 红线自查：开工前实测指纹与归属登记一致并备份（sha256 `de464b91…`）；确认 `asset_manager`（5174 未监听）与 asset-board 均未写该文件；写回仅改 meta 段、非 meta 逐字节零改动、TAB/LF/无尾换行/无 BOM 逐字节保持；未改管理台业务源码、未重启 5280；门禁经 dev-board 触发（排队/失败如实记录）；仅 `git add` 本会话独占路径；未手工改 `test_run.status`。

## 1. 交付与结果

| 编号 | 任务 | 结果 / 证据 |
|---|---|---|
| BO-1 | 归属核对 + 备份 | **完成**。指纹实测 = 归属登记 §2.2：TAB 缩进 / LF（CR=0）/ 无尾换行（末字节 `}`）/ 无 BOM（首 3 字节 `7b 0a 09`）；`asset_manager` 5174 未监听、游戏仓与镜像 `.dev-board/locks/` 均空、无 Godot 进程；备份 `backup/monsters-pre-BO-2026-12-30T10-26-25Z.json`（5,641,924 B，sha256 `de464b913bcd317d139dc88f55ab00cec808a7443ad124ea698b90b0492d1d8a`，`cmp` 与源一致）。 |
| BO-2 | meta 重算 + 指纹保持 + GUT | **完成**。重算脚本干跑 V1~V8 全过（含「旧 meta 重序列化 == 原 meta 段字节」保真校验）；写回后新 sha256 `fb3f4d2be1c708c78e527ec58e8a86a55f1be338af5040463c9d00b62ddbc5f5`（5,641,444 B）；`git diff --numstat` = **2 insertions / 56 deletions**；非 meta 尾段（5,629,925 B，从 meta 闭合行起）与备份逐字节相等；Python 独立解析 3 字段均与实况一致。新增 `tests/unit/test_monsters_meta.gd`：**修前红 4/6**（恰为 3 个漂移字段断言，log/bo_gut_red_prefix_20261230T103336Z.log）、**修后绿 6/6**（14831 断言，经 dev-board 触发 `check_all.py --gut --test`，exit 0）。 |
| BO-3 | 闭环与交接 | **完成（dev-board 5180 于 18:38 后被其他会话停机，REST 收尾动作见 §3 待办说明）**。`AB-049` 更新 `fixed` + `fix_info`（文件/命令/真实结果/commit）；遗留联动项已建 Bug（§2.4）；提交见 §3。 |

## 2. 关键决定与给 C / 归属方的提示

### 2.1 old→new 全字段对照（口径 = 游戏仓 `tools/asset_library/import_original_monsters_drops.py` `build_payload()`）

| meta 字段 | old | new | 差异原因 |
|---|---|---|---|
| schema / snapshot / source | `original_monsters_v1` / `2025-05-28_datas` / CSV 三源 | 同 | 生成期常量，保留 |
| monster_count | 410 | 410 | 无漂移 |
| drop_row_count / valid_drop_row_count / orphan_drop_rows | 14755 / 14754 / 1 | 同 | `ec1f0179` 已手工修正过，无漂移 |
| drop_monster_count | 380 | 380 | 无漂移 |
| monsters_with_stats / monsters_without_stats | 401 / 9 项 `[96,150,177,271,314,331,354,355,445]` | 同 | 无漂移（`stats_raw` 为空口径） |
| **monsters_missing_health** | 21 项（含 `96/177/354/355/445`） | **16 项** `[1,150,189~198,271,314,331,350]` | 声明停留在 `ec1f0179` 手工把 5 个传送门怪 `max_health` 0→1 之前；按 `stats.max_health<=0` 实况重算移除该 5 项 |
| monster_stat_row_count / orphan_monster_stat_rows | 5955 / 0 | 同 | 无漂移 |
| disabled_drop_rows / disabled_drop_reasons | 597 / `{PRD 禁止祝福油:293, 复活节事件:268, 无效概率:36}` | 同 | 无漂移 |
| **part_only_drop_rows** | 1049 | **1040** | 声明停留在 151 行删除前；被删行中 9 行 `part_only=true` |
| field_missing | `{}` | 同 | 无漂移 |
| **missing_drop_item_refs** | 1240 项 | **1191 项** | 见 2.2：字段有效语义 =「drops[] 引用过的全部原版道具 ID（去重升序）」；151 行删除使 49 个道具不再被引用 |
| cross_check / monster_rewards_compat | 生成期溯源记录 | 同（原样保留） | 记录生成那一刻与旧快照/monster_rewards 的比对结果，不应随后续手工增删行变化 |

### 2.2 根因链（三段，均有 git 证据）

1. **`cd8a91cb`（生成）→ `fe90fd8b`（删行）**：生成时 drops=14905、meta 与实况一致（旧 `missing_drop_item_refs` 与旧 drops 去重引用 1240 项**逐项相等**）；`fe90fd8b` 删除 61 本技能书时清掉 151 行掉落引用（14905→14754）但未重算 meta → part_only 漂移 9、49 个道具编号残留。
2. **`ec1f0179`（半修）**：手工修正 `drop_row_count`/`valid_drop_row_count` 两项并把 5 个传送门怪 `max_health` 0→1，但 `monsters_missing_health` 名单与其余统计未重算 → 该名单多列 5 项。
3. **生成器语义缺陷（源头）**：`import_original_monsters_drops.py` 的 `missing_drop_item_refs` 分支用 `int not in set[str]` 比较（`drop["original_item_id"]` 是 int，`item_indexes` 是 str 集合）→ 条件恒真，字段实际产出 = **drops[] 引用过的全部道具 ID**，而非命名所指「缺失的道具引用」（用 int 集合复算真实缺失 = 0）。AY 报告 §4.3 观察到的「49 项非法编号」即残留的过期引用（49/49 都在道具 CSV 里存在）。**本次按生成器的有效口径重算（不做语义改名）**——改语义须改生成脚本并整文件重生成，不在本计划「仅 meta 段、非 meta 零改动」范围内，已列入遗留 Bug。

### 2.3 非 meta 零改动的独立证据链

- 逐字节：写回文件从 meta 闭合行（`\t},\n\t"monsters": {`，偏移 11,519）起的 5,629,925 字节与备份同偏移段**逐字节相等**（含尾段 sha256 `1430440a…` 双侧一致）。
- `git diff --no-index` 复核候选文件：2 insertions / 56 deletions（5 行 missing_health + 49 行 refs 删除 + part_only 1 行改值）；`git diff --numstat`（vs HEAD）同值。
- 语义：`monsters{}`（410）/`drops[]`（14754）/`orphan_drops[]`（1）/`orphan_monster_stats[]`（0）深比较相等；顶层键与顺序不变。
- 指纹：首 3 字节 `7b 0a 09`（无 BOM）、CR=0、LF=268330、末字节 `}`（无尾换行）、TAB 缩进行 268329 / 空格缩进行 0。

### 2.4 遗留项（已按 AGENTS.md 第三节建 Bug，勿重复登记）

**Bug [AB-062]（open，建议归属 C 集成会话/游戏仓负责人）**，四个子项：

1. **41 怪 `monsters.<id>.drop_row_count` 过期**（非 meta 字段，本计划红线「非 meta 零改动」故未动）：`Σ monsters[*].drop_row_count = 14905 ≠ drops.length = 14754`。运行期无消费（`g_original_monster_table.gd:592-612` 按 drops[] 现场累加，不读该字段），但台账/文档引用会失真。修法 = 重算各怪计数（同一重算逻辑，按怪分组），需先备份、保指纹。
2. **生成器 `missing_drop_item_refs` 语义缺陷**：`import_original_monsters_drops.py` 的 int-vs-str 恒真比较（见 2.2）。修法 = `as_int(row["Index"])` 建 int 集合或统一 str 比较，并决定字段名/语义（真实缺失 = 0 项，该字段或将变空数组）；须整文件重生成验证指纹与 14905→14754 历史差异的兼容。
3. **管理台 `asset-board/tests/data_quality.test.mjs` B3 断言过期**（AY / AB-PLAN-67，不在本会话独占写范围）：meta 重算后 `declaredPartOnly=1040`、`partOnlyDrift=0`、`declaredMissingDropRefs=1191`、`missingDropRefsNotInItems=0`、`missingHealthDrift.declaredOnly=[]`——B3 三条 `ok(...)` 断言（期待 1049/-9/1240/49/独有5项）**将失败**。`withoutStatsDrift`（声明口径 stats_raw 空 9 项 vs AY 口径全零 14 项）不受影响仍通过。修法 = 更新 B3 断言为修后值或改「漂移=0」守卫；该脚本已注册 dev-board（`script_842c3064`，关联 AB-PLAN-67），C 更新后需重跑留新记录。
4. **游戏仓 `docs/验收清单.md` §12 映射待补**：`tests/unit/test_monsters_meta.gd` 按游戏仓 `docs/规范/自动测试规范.md` §8 应登记 §12 映射（AO 的 `test_original_skill_desc.gd` 亦未登记，同批补）。另 `test_monsters_meta.gd` / BN 的 `test_original_npc_entry.gd` 的 `.uid` 文件待 Godot 编辑器扫描生成后一并入库。

### 2.5 其他提示

- **重算脚本**：`temp/bo_recalc_monsters_meta.mjs`（gitignored，temp 会被清理；核心算法已内联到 §2.1 口径与 `test_monsters_meta.gd`，可随时重写）。要点：字节级定位 meta 段（首行约定 + 唯一 `\t},` 闭合 + 下一行必须是 `\t"monsters": {`）、按 Python `json.dumps(indent='\t')` 风格重序列化（先「旧 meta 重序列化 == 原字节」保真校验再写）、写前校验备份 sha 与干跑 sha 一致、fsync + rename 原子替换、写后复读复核。修前红跑日志 `log/bo_gut_red_prefix_20261230T103336Z.log`。
- **dev-board 中文编码坑**：Git Bash 下 curl 发送含中文的 JSON 请求体会按 ANSI 转码，存入 dev-board 的命令路径变乱码导致 spawn 失败（第一次触发 `run_fd023f1d…` exit 2，53ms，`python: can't open file 'E:\…'`）。已用 UTF-8 文件体（`--data-binary @file` + `charset=utf-8`）修正脚本登记后重跑通过。**该 failed 记录如实保留，未手改。**后续会话注册含中文路径脚本时注意。
- **门禁排队记录**：18:15~18:17 期间另一会话的 `check_static`（`log/static_20261230_181547/`）在跑，本会话未并发起门禁，写回延至其结束后（18:33）。绿跑触发前已加 `.dev-board/locks/bo-gut-test_monsters_meta.lock`（用完即删，已确认删除）。
- **AY 报告口径勘误**：`reports/数据质量治理-2026-12-30.md` §4.3 的「实测全零 14 个」是 stats 全零口径，与生成器 `monsters_without_stats`（`stats_raw` 为空）口径不同——两者本来就不是同一口径，AB-049 描述中的「名单偏差」应按生成器口径理解（`monsters_without_stats` 无漂移、`monsters_missing_health` 漂移 5 项）。

## 3. dev-board 登记、test_run 与提交

- 计划：`AB-PLAN-83`（`plan_f0ba30e1-20a9-43c6-9cf5-ebf453ad949c`）开工已置 `in_progress`（18:21）；测试门槛已过（run_3a7f78f4 passed），`done` 与 checklist 回填为 **5180 恢复后的待办**（见下）。
- 脚本：`script_92cf2cd4-c66a-4ec7-8f94-f87dac5d0ed1` — `python -B "E:/游戏/我的传奇/tools/gate/check_all.py" --gut --test=tests/unit/test_monsters_meta.gd`（type=integration，timeout=600；首次登记因 curl 编码写入乱码路径，已 PUT 修正为 UTF-8）。
- 关联：`link_d0c3d8c6-a9b6-462d-83d7-a2610a527cab`（verify → `AB-PLAN-83`）、`link_89f36e2d-6f4c-458f-ad26-f2a9966a9c31`（regression → `AB-049`）。
- `test_run`：`run_fd023f1d-6420-4bea-bdd0-b54f2d4cc72d` **failed / exit 2**（53ms，脚本登记乱码导致的环境失败，非测试失败，如实保留）；`run_3a7f78f4-719c-45dd-af29-f262cc164c97` **passed / exit_code=0**（12.1s，GUT 6/6 通过、断言 14831，log `.dev-board/logs/run_3a7f78f4-…log`；游戏仓门禁日志 `log/legend_test_20261230_183748/gut.log`、`reports/latest/gate_report.json` 步骤 GUT=pass）。游戏仓 `check_all.py` 亦自动落了一条总体门禁记录（无 plan_id）。
- Bug：`AB-049`（`bug_0c5e38d0-3b5a-44f7-ab1e-019c426de164`）→ `fixed` + `fix_info`（修复日期、涉及文件、验证命令与真实结果、test_run、提交哈希）——**5180 恢复后执行**。遗留 Bug [AB-062]（§2.4）——同为 5180 恢复后执行，如届时仍未恢复，由 C 按本节清单补录。
- 提交：游戏仓 **`bab4fe0d`**（`fix(plan-83/AB-049): monsters.json meta 统计字段按实况重算并新增 GUT 回归`；仅 `git add` 本会话 2 个独占路径）；管理台提交（本文件，message 内联 `plan-83` / `AB-049` / `AB-REQ-87` / `A189`）哈希回填至 `AB-049` fix_info。
- **给 C 的 5180 恢复后清单**（本会话收工时 5180/5280 均被其他会话停机，无法经 REST 完成）：① `POST /api/bugs` 建遗留 Bug [AB-062]（§2.4 四子项）；② `PUT /api/bugs/bug_0c5e38d0…` 置 `fixed` + `fix_info`（内容按本节与 §2.1，含 `bab4fe0d` 与管理台提交哈希）；③ `PUT /api/plans/plan_f0ba30e1…` 回填 checklist 三项 + 置 `done`。

## 4. 5180 恢复后收尾回填（2026-12-30 续做）

- 遗留 Bug [AB-062] 已通过 `POST /api/bugs` 建为 `open`：`bug_7f6c12a6-358f-4771-a9b8-8ef209066d7e`（四子项见 §2.4）。
- `AB-049`（`bug_0c5e38d0-3b5a-44f7-ab1e-019c426de164`）已置 `fixed` 并写入 `fix_info`（文件、命令、真实结果、备份/目标 sha256、test_run、游戏仓 commit `bab4fe0d`、管理台交接提交）。
- `AB-PLAN-83`（`plan_f0ba30e1-20a9-43c6-9cf5-ebf453ad949c`）checklist 三项已置 ☑ 并置 `done`；`AB-REQ-87` 派生 `implemented`。
- 真实文件状态复核：`resources/data/original/monsters.json` sha256 = `fb3f4d2be1c708c78e527ec58e8a86a55f1be338af5040463c9d00b62ddbc5f5`（5,641,444 B），备份 sha256 = `de464b913bcd317d139dc88f55ab00cec808a7443ad124ea698b90b0492d1d8a`；TAB/LF/无尾换行/无 BOM 指纹保持；`tests/unit/test_monsters_meta.gd` 已随游戏仓提交 `bab4fe0d` 入库。
