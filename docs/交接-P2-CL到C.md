# 交接 P2 · CL → C：全量数据字典（AB-PLAN-106 / AB-REQ-110 / A212）

> 会话 CL，2026-12-30。依据 `docs/并行开发分工-集成预检与交付文档四会话-2026-12-30.md` §2、`AGENTS.md` 第二/四/七/八节及自定义约束一～四。
> 独占交付：`docs/数据字典-2026-12-30.md`（新）、`asset-board/tests/data_dictionary.test.mjs`（新，5210）、`docs/交接-P2-CL到C.md`（本文件）。
> 红线自查：只读采集源码与数据源；**未改**任何业务源码 / schema / `docs/文件权威源归属.md`；**未重启 5280**；未写真实游戏仓（测试用隔离临时目录 + junction 只读引用 `E:/游戏/我的传奇/resources/data`）；未手工改 `test_run.status`；未直改 `.dev-board` 库。

---

## 1. 开工与范围

- 开工经 `PUT /api/plans/plan_6dc31bee-f25c-468c-b829-dc6c7a39b649` 将 `AB-PLAN-106` 置为 `in_progress`（对应 `AB-REQ-110` / `A212`）。
- 只读采集来源：`asset-board/server/src/core/schemaGen.js`、`core/crossValidators.js`、`core/fieldValidator.js`、`core/importers/index.js`、`core/publisher.js`、`core/ownershipGuard.js`、`core/formatFingerprint.js`、`core/npcDialogue.js`、`web/src/lib/fieldLabels.js`、`web/src/lib/configGroups.js`、`docs/文件权威源归属.md`。
- 字段 schema 口径：在隔离临时项目 + 临时注册库中对真实数据源执行同一套 `importSources()` 现算 33 分类 `category_def.schema_json`，不手工补字段/枚举。

## 2. 交付物

| 交付物 | 内容 |
|---|---|
| `docs/数据字典-2026-12-30.md` | 33 分类字段表（字段/中文名/类型/必填/分组/枚举取值/校验器）+ 只读分类清单 + 60 项枚举字典 + 全局配置分组 + 校验器索引 + 编辑红线 + **待确认项单列 §9** |
| `asset-board/tests/data_dictionary.test.mjs` | 端口 5210 只读预留；校验 33 分类覆盖、字段与现算 schema 一致、中文名与 `fieldLabels.js` 一致、枚举字典与 `options`/`options_source` 一致、只读口径与 `READONLY_CATEGORIES`/`READONLY_BROWSE`/`WRITABLE` 一致、`configGroups.js` 一致、归属指纹与 `ownershipGuard` 实测一致、文档内 113 个路径/锚点无死链 |
| `docs/交接-P2-CL到C.md` | 本交接（复验点、缺口清单、脚本/run 证据） |

## 3. 字典核心事实（全部源码/实测可溯源）

- 快照规模：**33 分类 / 535 字段 / 6519 资产 / 60 个枚举字段 / 11 个只读分类**；必填字段 58 个（全部来自 `inferSchema` 的 key/name 规则，`schemaGen.js:121`）。
- 中文标签：`fieldLabels.js` 覆盖 **181/535** 字段；缺口 **354** 字段（其中 60 个有 `schemaGen.LABELS` 中文回退，294 个前后端均无中文、界面显示原始 key）；`fieldLabels` 与 `schemaGen.LABELS` 口径差异 **25** 项（§9.5）。
- 写边界：JSON `WRITABLE` 20 个 + `original_drop`（`DROP_GROUP_WRITABLE`）+ `map`（仅 `spawn_regions`/`spawn_key`，`publisher.js:233`）= 22 个可写分类；只读 11 个（`READONLY_CATEGORIES=["monster"]` ∪ `READONLY_BROWSE` 11 键）。
- 校验器：字段级 `validateAssetData`（`fieldValidator.js:68-93`）+ 跨表引用（`crossValidators.js:198-260`）+ 条件台词结构（`npcDialogue.js`）+ 概率表/任务环（`crossValidators.js:263-303`）+ 漂移/媒体（`crossValidators.js:162-196`）；逐字段映射见字典 §3「校验器」列与 §7 索引。
- 格式指纹：已登记且带指纹的归属条目实测 **`fingerprint_mismatch = 0`**；`maps/*.tres` 234 文件均为 `SPACE(2)/LF/尾换行✓/无 BOM`，`original/monsters.json` 为 `TAB/LF/尾换行✗/无 BOM`，`achievements/series.json` 为 `SPACE(2)/CRLF/尾换行✗/无 BOM`，codex 目录混有 LF/CRLF（54 LF + 1 CRLF）。

## 4. 四类缺口与待确认项（单列于字典 §9，未改动现状）

1. **中文标签缺口（§9.1 / §9.5）**：354 字段未在 `fieldLabels.js` 登记；25 项标签与 `schemaGen.LABELS` 不一致。
2. **类型与校验器缺口（§9.2）**：`G-T1` `original_drop.key_field=drop_group`、`spawn.key_field=region` 未落入 schema 字段；`G-T2` 60 个枚举均为数据 distinct 推断（含 7 个含空字符串 `""`、11 个含整句/长文本）；`G-T3` 仅 6 分类有语义分组、27 分类全落「其他」；`G-T4` object/array/json 子结构不校验；`G-T5` 跨表引用口径与业务键混用；`G-T6` 媒体检查仅顶层 icon/portrait/sprite/image 且值为 `res://`。
3. **只读边界待确认（§9.3）**：`G-R1` `monster` 同时列于 `READONLY_CATEGORIES` 与 `READONLY_BROWSE`（`categories.js:42-44` 优先 BROWSE 文案）；`G-R2` `map` 半写边界（仅 2 字段）；`G-R3` `original_drop` 走 `DROP_GROUP_WRITABLE` 独立路径；`G-R4` 6 个分类属本期只读登记待开放写回。
4. **归属登记与指纹缺口（§9.4）**：管理范围内 JSON 在归属文档**完全未登记** 6 个：`maps/index.json`、`codex/codex_area.json`、`codex/codex_npc.json`、`codex/geo_rules.json`、`codex/rewards.json`、`codex/volumes.json`；归属文档已列但**缺指纹单元格** 20 条（含 `original/items.json`、成就 8 辅助表、`.tres`/`*.tres` 等）；§2.5 把 codex 三份图鉴 JSON 写在一格导致解析出 `codex_npc.json`/`codex_area.json` 两个实际不存在的路径。**本会话未改归属文档**，请 C / 后续治理会话决策。

## 5. 测试与登记（真实记录）

| 项 | 值 |
|---|---|
| 直接运行 | `node "E:/游戏/我的传奇管理台/asset-board/tests/data_dictionary.test.mjs"` → **55 passed / 0 failed，exit 0**（隔离导入约 6-12s，临时目录不写游戏仓） |
| 注册脚本 | `script_d312e1cd-7c86-4686-9936-6124b3085378`（名称：CL 全量数据字典一致性校验（data_dictionary.test.mjs，5210）） |
| 脚本关联 | `link_e0554104-34d2-4ba8-997a-c55d02fe87f6`：`source_type=plan`、`source_id=plan_6dc31bee-f25c-468c-b829-dc6c7a39b649`（AB-PLAN-106）、`relation_type=verify` |
| dev-board 触发 test_run | `run_56ec8027-ef11-4839-928e-82e939f4fc1e` → **status=passed / exit_code=0 / duration_ms=6876**，stdout 67 行，输出 `[CL] 结果：通过 55 / 失败 0` |
| 覆盖点 | 33 分类零遗漏（§2 总览 + §3 33 小节逐字段行序一致）；中文名逐格等于 `fieldLabels.labelOf` 或 `—`；§5 枚举 60 行逐项 options/顺序/source 一致；§4 只读 11 行与 `READONLY_CATEGORIES`/`READONLY_BROWSE`/`WRITABLE` 常量一致；§6 配置分组与 `configGroups.js` 一致；§9.1 354 行与缺口集合一致；§9.5 25 项差异一致；§9.4 未登记 6 个/缺指纹 20 条与 `ownershipGuard.buildOwnershipReport` 实测一致；113 个路径/行号锚点无死链 |

## 6. dev-board 台账状态

- `AB-PLAN-106`：`in_progress` → 测试通过后置 `done`（checklist 三项回填）；`AB-REQ-110` 派生实现状态随计划/测试记录更新。
- `A212`：经 `PUT /api/acceptance/A212` 回填 `已验证（2026-12-30；run_56ec8027-ef11-4839-928e-82e939f4fc1e）`（dev-board 自动回写 `docs/验收清单.md` 第 A212 行，**该共享文件未纳入本会话提交**，请 C 统一纳入并勿回滚）。
- 无新增 Bug（本任务为只读字典与缺口登记，缺口见字典 §9 待确认项，不属可验证缺陷）。

## 7. 给 C 的复验点

1. 复跑 `node "E:/游戏/我的传奇管理台/asset-board/tests/data_dictionary.test.mjs"`（5210）应 55/0；dev-board 脚本 `script_d312e1cd-7c86-4686-9936-6124b3085378` 可直接复用。
2. 字典字段表来自隔离临时项目现算 schema；若后续会话改动 `resources/data/**` 数据或 `schemaGen.js` 推断规则，需同步重生成字典并复跑脚本（脚本会逐字段/逐枚举拦截漂移）。
3. §9 待确认项均未改动源码/数据/归属文档：`original_drop`/`spawn` 主键字段缺口、枚举推断异常、27 分类无分组、归属文档 6 个未登记 JSON 与 20 条缺指纹单元格、25 项标签口径差异，请 C 按分工决定修复或归档。
4. 本会话未触碰 `tests/run_all.mjs`、`server/src/index.js`、`routes/*`、`web/src/router.js`、`navigation.js`、`App.vue`，未重启 5280。

## 8. 提交

- 主提交：`37af2e3` — `docs(dict): plan-106 全量数据字典（33 分类×字段×归属×指纹）与一致性守卫（AB-PLAN-106 / AB-REQ-110 / A212）`（3 files changed：`docs/数据字典-2026-12-30.md`、`asset-board/tests/data_dictionary.test.mjs`、`docs/交接-P2-CL到C.md`；仅 `git add` 本会话独占路径，未带入并行会话改动）。
- 回填提交：本交接文档哈希回填（`docs(handoff): plan-106 CL 交接回填主提交哈希 37af2e3`）。
