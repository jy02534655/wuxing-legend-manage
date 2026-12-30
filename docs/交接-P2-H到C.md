# 交接 · P2 补充会话 H → 会话 C（AB-PLAN-26：一致性回归集与只读巡检）

> 写入者：会话 H（只写 `tests/consistency.test.mjs`、`tests/edge_cases.test.mjs`、`tests/audit_consistency.mjs`、`reports/一致性巡检-2026-12-30.md`、本文件；以及 dev-board 登记/Bug/test_run）
> 契约来源：`docs/并行开发分工-补充两会话-系统页与一致性巡检-2026-12-30.md` §3、`docs/验收清单.md` A132（AB-REQ-30 / AB-PLAN-26）
> 更新时间：2026-12-30
> 未改动：`server/**`、`web/**`、`tests/run_all.mjs`、`docs/文件权威源归属.md`、`docs/需求台账.md`、既有脚本与 5280 活服务均未改动；巡检对真实游戏仓严格只读（发布/导入只在临时副本）。

## 1. H-1～H-5 交付状态

| 任务 | 状态 | 文件 / 证据 |
|---|---|---|
| H-1 一致性回归（端口 5292） | **完成**（本地 44 通过 / 0 失败；dev-board test_run passed） | `asset-board/tests/consistency.test.mjs` |
| H-2 安全与边界回归（端口 5291） | **完成**（本地 66 通过 / 0 失败；dev-board test_run passed） | `asset-board/tests/edge_cases.test.mjs` |
| H-3 只读巡检 + 报告 | **完成**（dev-board test_run passed；零写入） | `asset-board/tests/audit_consistency.mjs`、`reports/一致性巡检-2026-12-30.md` |
| H-4 登记 / 关联 / test_run / 交接 | **完成** | 见 §2、§3、本文件 |
| H-5 问题录入 | **完成**（新建 4 个 open Bug：AB-034～AB-037，未自行改业务代码） | 见 §4；dev-board Bug 台账 |

### H-1 覆盖口径（`tests/consistency.test.mjs`）

- 自起临时服务（5292）+ 临时 `ASSETBOARD_DATA_DIR` + 临时项目副本（复制 `resources/data`、`assets` 目录联接、`g_original_monster_table.gd`）；真实游戏仓关键源文件前后 size/mtime/sha256 核对零写入。
- DB ↔ 源文件计数：分类与计数全部从 `GET /api/import/status` 动态读取，按 `sourceIndex.JSON_SOURCE_MAP` / `derivedSources.computeDerivedEntries` / `.tres` 目录 / `original_drop` 分组规则动态计算源条目数，逐分类比对；不写死数量。同时核对 `/api/categories`、重复导入幂等（`inserted=0 / updated=0 / unchanged>0`）、DB `asset` 总行数 = 分类计数之和。
- `asset_relation`：直接只读临时库查询，`from_id`/`to_id` 悬空=0、跨项目=0、边数非空。
- `/api/validate`：`summary.error=4`，4 条均为 `quest` 的 `giver_npc`/`turn_in_npc` `dangling_ref`（仅 `npc_board`/`npc_guard`）；`code=dangling_ref&severity=error` 过滤=4；无 `drift` 误报。
- 单条 `original_item` 发布：临时副本上改 `price` → `POST /api/publish`（`asset_ids=[id], include_prob:false, include_config:false`）→
  - 文件顶层键序、其它根节点、其余 1598 条目逐条内容不变；
  - 格式指纹四要素（缩进/换行/尾换行/BOM）逐项一致，EOL 无混入，BOM/尾换行逐字节保持；
  - 目标条目写回嵌套 `stats`，库 `status=published`、`data` 为新值、`source_hash` 与 `entry_hash` 按新文件/条目同步；发布后 `original/items.json` 无 drift。
- 回滚：源文件 `Buffer` 逐字节等于发布前；库 `data` 与回滚后文件条目一致、`status=draft`、`source_hash` 为还原后文件哈希。
  - ⚠ 注：`original_item` 回滚后台账 `data` 未按 `flattenItem` 还原 `stats.*` 平铺字段的问题已建 **AB-036（open）**，脚本中为非阻断诊断打印，未由 H 改业务代码。

### H-2 覆盖口径（`tests/edge_cases.test.mjs`）

- 临时服务（5291）开启 `ASSETBOARD_TOKEN`，自建临时存档目录；GM 桥接地址指向未监听端口（5399），避免默认 5291 自打。
- 令牌鉴权：无令牌/错令牌 401；Bearer / `?token=` / Cookie 200；未鉴权写请求 401；`/api/health` 免鉴权且 `token_required=true`。
- 重复/并发导入：顺序重复幂等；两路并发导入均 200、`inserted=0/updated=0`、总资产数不变。
- 路径穿越：`/api/saves/import` 非 `char_*.sav`（`../`、`..\`、嵌套）400；存档详情 `../` 400；`/api/media/file`、`/api/media/frames` 越界 400。
  - ⚠ `POST /api/saves/:name/restore` 的 `bak_dir` 未校验可越界恢复已建 **AB-034（open）**，脚本中为非阻断诊断打印。
- limit/q 边界：`/api/search` 上限 100、负数回退 30、2.5 取整、abc 回退；`/api/domain/items` 负数夹 1、上限 200、2.5 不 500 且 ≤2；`/api/assets` 上限 500；`q` 1/0/缺失 400、2 字符 200、超长截断 100。
  - ⚠ `/api/assets`（及 `/api/media`、`/api/validate`）limit 负数/非整数问题已建 **AB-035（open）**，脚本中为非阻断诊断打印。
- 非法 JSON body 400（非 500）、缺 name/path 400、不存在 project 显式 400。
- 主键改名：`iron_sword` 未带 `cascade` → 409 + 完整影响清单（drops/shops/quests/spawns/monsters/relations/total），主键未被改；怪物改主键改变 kind → 409 并说明无法自动同步。
- force 删除：`health_potion` 无 force → 409 + 影响清单且资产仍在；`?force=1` → 200，`prob_entries_removed` 等于删除前条目数，删除后 `prob_entry=0`、`asset_relation` 零悬空、资产行移除、校验无新增悬挂引用。
- 异常发布路径：只读分类 `original_npc`/`equip_set`/`monster` 全部 blocked 且不建 job、源文件字节未变；不存在/异常路径 `asset_id` 为无变更 no-op；不存在 project 400。
- GM：`save_file`/`evil_action`/空动作被白名单拦截（`action_not_allowed`，不转发）；合法动作在桥接不可达时 503 + 明确提示（非 500）；未鉴权 GM 请求 401。

### H-3 巡检口径（`tests/audit_consistency.mjs`）

- 对 5280 与 dev-board 仅发 GET；对真实项目只读源文件与 `asset-board.db`（`readOnly:true`，已实测不改写 DB/WAL/SHM 的 mtime/size）；唯一写入为报告文件。
- 报告 `reports/一致性巡检-2026-12-30.md` 包含：活服务概览、33 分类 DB↔源文件计数表、领域只读计数、`/api/validate` 明细、活库 `asset_relation` 悬空检查、格式指纹实测 vs `docs/文件权威源归属.md` 登记、dev-board 计划/需求/验收/Bug/脚本/test_run 核对、open Bug 清单（AB-032 与新增）、未闭环项。
- 可重复运行：`node "E:/游戏/我的传奇管理台/asset-board/tests/audit_consistency.mjs"`（支持 `LIVE_BASE` / `DEVBOARD_BASE` / `DEVBOARD_PROJECT_ID` / `AUDIT_PLAN_ID` / `AUDIT_REPORT` 覆盖）。

## 2. dev-board 登记与测试记录

### 脚本登记（`POST /api/scripts`）与计划关联（`POST /api/links`，source=AB-PLAN-26）

| 脚本 | script_id | link_id | 命令 |
|---|---|---|---|
| 一致性与格式指纹回归 | `script_f0e08456-81ff-4940-b9fb-958558987e64` | `link_a54f2f7a-54ea-481f-95ff-4c99c9f17e5e` | `node "E:/游戏/我的传奇管理台/asset-board/tests/consistency.test.mjs"` |
| 安全与边界回归 | `script_47b4ae96-5d36-4a4a-bdd4-42770a08125e` | `link_d4751c74-f239-47f1-a553-ee8d7cb4772e` | `node "E:/游戏/我的传奇管理台/asset-board/tests/edge_cases.test.mjs"` |
| 只读一致性巡检 | `script_d61e1d62-ffa3-4c95-a8dd-2a9932e6afa5` | `link_e0c14bf9-0dfc-4701-bbdf-0bdd35f5443e` | `node "E:/游戏/我的传奇管理台/asset-board/tests/audit_consistency.mjs"` |

### 经 dev-board 触发落地的 test_run

| 脚本 | test_run_id | status | exit_code | 耗时 | 结果 |
|---|---|---|---|---:|---|
| `consistency.test.mjs` | `run_036daac2-107d-4fa9-b274-3db6b9a7f00d` | **passed** | 0 | 43.9s | 本地 44 通过 / 0 失败 |
| `edge_cases.test.mjs` | `run_9f613952-43c6-4833-97d3-b4f95c4d995c` | **passed** | 0 | 54.6s | 本地 66 通过 / 0 失败 |
| `audit_consistency.mjs` | `run_898982b5-7e9f-4d0b-abf0-f1966de7bec8` | **passed** | 0 | 2.6s | 生成巡检报告，零写入 |

> 三条 test_run 均由 `POST /api/test-runs/run/:scriptId` 触发（plan_id 指向 `plan_de9b70c9-3573-4250-b34e-02a6d0d4958e`），无 skipped / queued；未手改 test_run 状态。

## 3. 建议并入 `tests/run_all.mjs` 的断言清单（仅 C 可写，H 未改）

> 建议 C 在 Y/Z 段后新增 H 段（或直接调用本目录两个脚本的导出断言），避免与 A132 口径漂移：

1. **DB↔源文件动态计数**：从 `/api/import/status` 取分类清单，按 `JSON_SOURCE_MAP` / `original_drop` 分组 / `.tres` 目录 / 派生域计算源条目数逐项比对（不写死 28/33/1599 等数字）；`/api/categories` 计数一致；重复导入 `inserted=0/updated=0/unchanged>0`。
2. **asset_relation 无悬空**：临时库查询 `asset_relation` 两端均存在于当前项目资产；`/api/validate` error=4 且仅 `quest` 的 `npc_board`/`npc_guard` `dangling_ref`，无 drift。
3. **original_item 单条发布/回滚**：发布后顶层键序/其它根/其余条目内容不变、指纹四要素与 EOL/BOM/尾换行保持、库 `status/source_hash/entry_hash` 同步、发布后无 drift；回滚后文件 Buffer 逐字节还原、库 data/status/source_hash 同步。**AB-036 修复前**不要断言回滚后的 `stats.*` 平铺形态（会失败）；修复后补断言「回滚后 `/api/publish/diff` 为空」。
4. **令牌鉴权开关**（另一实例或 env）：401/200（Bearer、`?token=`、Cookie）、health 免鉴权且 `token_required` 如实。
5. **路径穿越**：存档名非 `char_*.sav` 400；媒体 `file/frames` 越界 400；**AB-034 修复后**补 `restore` `bak_dir=../../outside` 400/404。
6. **limit 边界**：search/domain 现有夹紧断言；**AB-035 修复后**补 `/api/assets` `limit=-5` 夹紧与 `limit=2.5/abc` 不 500（以及 media/validate 同类）。
7. **q 边界 / 非法 JSON**：search q 0/1/缺失 400、2/超长 200；非法 JSON body 400。
8. **主键改名 409 影响清单**：item 未带 cascade 409 + impact 全键 + 主键未改；monster 改 kind 409。
9. **force 删除清理**：无 force 409；`?force=1` 清理 `prob_entry`/关系边/资产行且无新增 dangling_ref。
10. **只读发布拒绝**：`original_npc`/`equip_set`/`monster` blocked 不建 job、源文件字节不变；不存在/异常路径 asset_id no-op 不建 job；不存在 project 400。
11. **GM 白名单**：非法动作 `action_not_allowed` 且不转发；合法动作桥接不可达 503（非 500）。

## 4. 本轮发现与新建 Bug（均为 open，未由 H 修改业务代码）

| 编号 | Bug id | 严重级 | 摘要 | 建议处理位 |
|---|---|---|---|---|
| **AB-034** | `bug_bac46d44-d3d5-4101-a3b0-02011debe9ad` | high | `POST /api/saves/:name/restore` 的 `bak_dir` 未校验，`../../outside` 可越出 `.asset-board/file_backups` 恢复任意目录同名 `char_*.sav`（实测 200） | `routes/saves.js` 校验 bak_dir、`core/saveFile.js` `readSaveBackup` 限制根目录 |
| **AB-035** | `bug_4cf76774-9078-406f-8a79-4c0d93c008be` | high | `/api/assets` `limit=-5` 返回全量 6519 条（`limit=-5`）、`limit=2.5/abc` 触发 500 `datatype mismatch`；`/api/media` 负数返回 total-1；`/api/validate` 负数/小数 slice 异常 | `routes/assets.js`（及 media/validate）limit 统一 `Number.isFinite→floor→clamp` |
| **AB-036** | `bug_5e491f50-6836-4342-b1a9-25bf88d41089` | high | `original_item` 回滚后库 `data` 为源文件嵌套形态（缺 `stats.*` 平铺字段），紧接着 diff 误报 `stats.max_dc/min_dc old→null`，再次发布会丢字段 | `core/publisher.js` `rollbackPublish` 按 `w.forward`（`flattenItem`）换形后再写库 |
| **AB-037** | `bug_d970a1ea-01de-416e-870a-c9f034303052` | normal | 5280 活服务 `/api/import/status` 仍为 28 分类，与 `/api/categories` 33 分类不一致（缺 5 个 original_* R 层分类）；源码与临时副本均 33 类 | 非代码缺陷：C 集成时持锁重启 5280 后复验 `total_categories=33`、`missing_categories=[]` |

> 既有 open Bug `AB-032`（游戏侧 `g_item_catalog.gd` 直接读离线仓库 CSV，跨游戏仓）仍 open，不属 H 范围。以上均未写成 fixed；H 未修改 `server/**` 与任何业务代码。

## 5. 给 C 的集成提示

1. **5280 活服务需持锁重启**：本轮只读巡检时 5280 进程仍是 28 分类旧清单（AB-037）；源码 `importers/index.js` 已是 33 类、临时副本测试 33/33 一致。请 C 在集成阶段持 `.dev-board/locks/asset-board-live.lock` 重启 5280 后复跑 `audit_consistency.mjs`，确认 `/api/import/status` 33 类且与 `/api/categories` 一致。
2. **AB-036 修复后**：`publisher.rollbackPublish` 对 `original_item`（同样建议检查 `original_monster` 等带 `forward` 的分类）回滚写库前先换形；修复后请同步在 `consistency.test.mjs` 把「非阻断诊断」升级为正式断言（回滚后 `stats.*` 平铺存在 + `/api/publish/diff` 为空），并复跑 `run_all.mjs`。
3. **AB-034 / AB-035 修复后**：`edge_cases.test.mjs` 中对应「非阻断诊断」分支会自动转为断言（`restore bak_dir 越界被拒绝`、`assets limit 负数/非整数已被保护性归一`），无需改测试脚本结构；修复后同时更新两条 Bug 的 `fix_info` 与 test_run。
4. **未改动清单**：`tests/run_all.mjs`、`server/**`、`web/**`、`docs/文件权威源归属.md`、`docs/需求台账.md`、`docs/验收清单.md` 均未由 H 修改；A132 验收状态未改写，留待集成核验。
5. 报告 `reports/一致性巡检-2026-12-30.md` 可随时重跑 `node asset-board/tests/audit_consistency.mjs` 刷新（只读活服务/dev-board，只写报告文件）。

## 6. 本地与台账核验记录

- 本地直接运行：`node asset-board/tests/consistency.test.mjs` → `通过 44 / 失败 0`，exit 0；`node asset-board/tests/edge_cases.test.mjs` → `通过 66 / 失败 0`，exit 0；`node asset-board/tests/audit_consistency.mjs` → 报告生成成功，exit 0。
- dev-board test_run：`run_036daac2-107d-4fa9-b274-3db6b9a7f00d`、`run_9f613952-43c6-4833-97d3-b4f95c4d995c`、`run_898982b5-7e9f-4d0b-abf0-f1966de7bec8` 均 `status=passed`、`exit_code=0`。
- 报告核对：33 分类源文件条目数逐项与 `/api/categories` 一致（source mismatch=0）；校验 error=4 仅 `npc_board`/`npc_guard`；`asset_relation` 悬空=0；登记格式指纹全部一致；活服务 status 28 vs categories 33 已记入报告 §2/§8 并建 AB-037。
