# 交接 · P2 集成前补齐会话 W → 会话 C（AB-PLAN-41：诊断断言升级为硬断言 + 集成前只读门禁体检）

> 写入者：会话 W（独占写 `asset-board/tests/consistency.test.mjs`、`asset-board/tests/edge_cases.test.mjs`、`asset-board/tests/integration_gate.test.mjs`、`reports/集成前体检-2026-12-30.md`、本文件；以及 dev-board 登记/关联/test_run）
> 契约来源：`docs/并行开发分工-集成前补齐四会话-2026-12-30.md` §0/§3/§5/§6、`docs/交接-P2-H到C.md` §3/§4、`docs/交接-P2-K到C.md` §3/§4、`docs/交接-P2-L到C.md` §4、`docs/验收清单.md` A147、`docs/需求台账.md` AB-REQ-45。
> 更新时间：2026-12-30
> 红线自查：未改 `tests/run_all.mjs`（C 独占）、未改任何业务源码、未重启 5280 活服务、未写真实游戏仓；改既有两脚本前已确认 dev-board `running=0 / queued=0 / retrying=0` 且无会话在跑它们；仅 `git add` 本会话独占路径。

## 1. W-1～W-4 交付状态

| 任务 | 状态 | 文件 / 证据 |
|---|---|---|
| W-1 `consistency.test.mjs` 升级 | **完成**（本地与 dev-board 均 57 通过 / 0 失败；test_run passed） | AB-036 换形精确断言 + 回滚后 `/api/publish/diff` 为空 + C5 负向自检 |
| W-2 `edge_cases.test.mjs` 升级 | **完成**（本地与 dev-board 均 102 通过 / 0 失败；test_run passed） | AB-034 穿越 400 / AB-035 三路由 limit 硬断言 + E10 负向自检 |
| W-3 集成前只读门禁体检 | **完成**（硬检查 25 通过 / 0 失败；未完成项 10 条） | `asset-board/tests/integration_gate.test.mjs`（5277）、`reports/集成前体检-2026-12-30.md` |
| W-4 登记 / 关联 / test_run / 交接 | **完成** | 见 §2、§3、本文件；提交 message 带 `plan-41` |

## 2. 两个既有脚本的升级点

### 2.1 `tests/consistency.test.mjs`（W-1 / AB-036 / 端口 5292）

- **C4 回滚换形硬断言**：原 H 时期比对源文件嵌套形态 `JSON.stringify(rbData) === JSON.stringify(probeEntryBefore)` 改为
  `JSON.stringify(rbData) === JSON.stringify(flattenItem(probeEntryBefore))`（封装为 `rollbackShapeMatches(actual, expected)`，正向断言与负向自检共用同一谓词），并额外断言 `stats.*` 平铺字段（含 `stats.max_dc`）仍在、`status=draft`、`source_hash` 为还原后文件哈希。
- **C4 回滚后 diff 为空**：新增 `POST /api/publish/diff {asset_ids:[probeAsset.id], include_prob:false, include_config:false}` 断言 `status=200` 且 `files=[]`、`total_changes=0`（`diffIsEmpty`），捕获 AB-036 修复前的 `stats.max_dc old→null` 伪差异。
- **C5 负向自检**：把 `server/src` 复制到临时目录，仅改副本中 `publisher.js` 的 `const flatEntry = w.forward ? w.forward(entry) : entry;` 为 `const flatEntry = entry;`（等价 AB-036 修复前行为），用空闲端口起副本服务复跑「发布 → 回滚」：
  - 验证副本回滚后源文件仍逐字节还原、台账缺少 `stats.*` 平铺字段（回归态成立）；
  - 验证 `!rollbackShapeMatches(...)` 与 `!diffIsEmpty(...)` 均成立，即两条硬断言确实能捕获回归。
- **负向自检的隔离要求（重要）**：副本服务必须使用**独立注册库（ASSETBOARD_DATA_DIR）+ 独立项目副本**。早期版本让副本服务与主服务共用同一 SQLite 库，副本的首个写请求会被主服务的连接锁住，导致门禁挂起（见 §4）。现在副本服务自行登记项目并自行导入，主服务与副本互不共享数据库。
- **负向自检端口修复**：`findFreePort()` 改为在 `40000..59999` 随机探测空闲端口，避开 undici 禁用端口（实测 `listen(0)` 曾分配到 `2049`，`fetch` 报 `bad port`）与 52xx 会话端口；`edge_cases.test.mjs` 同步采用同一实现。
- **子进程回收修复**：Windows 下 `child.kill()` 偶发不生效，副本服务的 stdio 管道不关闭会让父进程无法退出（门禁卡在 `running`）。现统一用 `stopServer()`：`SIGKILL` + 断开 stdout/stderr，并在收尾显式 `process.exit(process.exitCode || 0)`。

### 2.2 `tests/edge_cases.test.mjs`（W-2 / AB-034 · AB-035 / 端口 5291）

- **AB-034（`bak_dir` 穿越）**：移除 H 时期的非阻断诊断，改为硬断言：
  - 非法 `bak_dir` 10 类（`../../outside`、`..\..\outside`、`..`、`../`、`/etc/passwd`、`C:\Windows\Temp`、`a/../b`、`saves_x\0evil`、`file_backups`、`saves_../evil`）与缺 `bak_dir` 一律 `400` 且 `errors[0].field === 'bak_dir'`（`bakDirRejected`）；
  - 合法格式但备份不存在 → `404`；非法尝试后当前存档字节不变；
  - 合法 `bak_dir` 恢复 → `200` 且当前存档与备份文件逐字节一致。
- **AB-035（三路由 limit 边界）**：移除 H 时期 `/api/assets limit=2.5/-5` 的非阻断诊断，改为对 `/api/assets`、`/api/media`、`/api/validate` 三路由 × `limit=-5/0/2.5/abc/1e9` 的 15 条硬断言：
  - `200` 且 `limit` 归一到 `[1,500]`（期望值依次 `1/1/2/50/500`）、无 500；
  - 列表长度 `items.length === Math.min(limit, total)`（validate 用 `issues`）。
- **E10 负向自检**：临时副本服务分别按正则锚点移除 `parsePagingInt` 归一与 `isSafeBackupDirName` 白名单（并移除 `readSaveBackup` 的根目录边界，等价 AB-034/AB-035 修复前），副本使用独立注册库与独立项目（不与主服务共享 SQLite）：
  - 验证 `bak_dir=../../outside` 回归态恢复 200 且外部标记 `OUTSIDE_TRAVERSAL` 被写回当前存档，`!bakDirRejected(...)` 成立；
  - 验证 `limit=2.5` 触发 500 / `limit=-5` 越界，`!pagingNormalized(...)` 成立。
- 端口选取与子进程回收与 §2.1 同款修复（`findFreePort` 40000+ 段、`stopServer` + 显式退出）。

## 3. 集成前只读体检结论（`integration_gate.test.mjs` / 端口 5277）

- 端口 5277 只读预留、不启服务；对 5280 活服务与 dev-board 只发 GET，对真实游戏仓只读源文件与 `asset-board.db`（`readOnly:true`），唯一写入 `reports/集成前体检-2026-12-30.md`。
- **硬检查 25 通过 / 0 失败**：
  - 33 分类 / 6519 资产、`/api/import/status` 33/33 无缺失、逐分类计数一致；5 个 R 层分类 `170/1006/289/729/13`；`/api/validate` error=4 仅 `quest` 真实缺失；活库 `asset_relation` 悬空=0；
  - 5 个 R 层分类 `/api/publish/diff` 均 `files=0` + `blocked` 且原因含只读、job 数不变；7 个指定只读分类 `/:key/editor` 均 `read_only=true` 且原因非空；后端只读全集 11 个与 live 实测一致；前端 4 个通用分类文件无硬编码只读清单；
  - AB-032～AB-039 台账 8/8 可查，其中 AB-034/035/036 已 fixed；C/D/E/Q/R/S/T 7 个计划与交接/占用清单可查。
- **如实列出未完成项 10 条（未计为通过）**，详见报告 §5，重点：
  1. 5280 活服务尚未加载 S 的 `GET /api/categories/health`（S 不重启 5280，待 C 持锁重启复验）；
  2. `AB-032` 仍 open（游戏侧跨游戏仓 `g_item_catalog.gd`）；
  3. `AB-PLAN-19`（C）、`AB-PLAN-20`（D）、`AB-PLAN-23`（E）、`AB-PLAN-37`（S）仍 `in_progress`；
  4. `docs/交接-P2-D到C.md` 尚未产出（D `in_progress`）；
  5. C/D 独占写范围仍有少量未提交改动（报告 §4 为体检时刻快照）；
  6. W 未改 `tests/run_all.mjs`（C 独占），H/K/L/S/W 的建议断言待 C 合并后复跑全量门禁。

## 4. dev-board 登记 / 关联 / test_run

- 计划：`AB-PLAN-41`（`plan_632e9bcb-f3d2-4899-9db7-42f65acb3c4f`），开工已置 `in_progress`，三脚本全 passed 后置 `done`。
- 脚本登记与关联（三脚本均以 `source_type=plan, relation_type=verify` 关联 `AB-PLAN-41`）：

| 脚本 | script_id | link_id | 端口 |
|---|---|---|---:|
| `consistency.test.mjs` | `script_f0e08456-81ff-4940-b9fb-958558987e64` | `link_939af084-6326-40fe-883d-cd32ad488e68` | 5292 |
| `edge_cases.test.mjs` | `script_47b4ae96-5d36-4a4a-bdd4-42770a08125e` | `link_7d307e57-f445-4aab-bc48-68bd16b9df1d` | 5291 |
| `integration_gate.test.mjs`（新） | `script_b87fd098-89a3-4f79-9dc2-142c0b6009c0` | `link_ec8c857b-d818-4b74-9216-6b79d4128b07` | 5277 |

- **最终 test_run（均经 `POST /api/test-runs/run/:scriptId` 触发，`plan_id` 指向 `AB-PLAN-41`，未手改状态）**：

| 脚本 | 最终 test_run_id | status | exit_code | 耗时 | 结果 |
|---|---|---|---:|---:|---|
| `consistency.test.mjs` | `run_ade07ad9-f5fc-4e7d-80e8-abc5c56fe2c0` | **passed** | 0 | 102.1s | 57 通过 / 0 失败（含 C5 负向自检） |
| `edge_cases.test.mjs` | `run_5724dbdc-bbc4-4e62-b396-e0b065199ed0` | **passed** | 0 | 78.1s | 102 通过 / 0 失败（含 E10 负向自检） |
| `integration_gate.test.mjs` | `run_91b1095a-1762-42d7-8b74-ed4d0671b187` | **passed** | 0 | 3.3s | 硬检查 25/0，未完成项 10 条 |

> 上表为**最终一轮**（对应本会话最后一次提交的两脚本：负向自检改独立注册库 + 独立项目副本、子进程 `SIGKILL` 回收 + 自然退出冲刷 stdout）。上一轮 `run_9c937878` / `run_2bc91b4f` / `run_25a881d3` 同样 passed，但跑的是修复前的版本，故以本表为准。

- **如实记录本轮触发失败与修复（均保留在 dev-board 历史中，未删除、未改状态）**：
  1. `run_d7d666f5-78a7-4486-8510-7ce7e301a68c`（gate）：首轮硬断言 `dev-board running=0` 在由 dev-board 自身触发时必然为 `running=1` 而失败 → 已改为如实记录触发态。
  2. `run_fb3aeced-8c40-4837-89a6-3cb1d31fefe1`（consistency）：`findFreePort()` 分配到 undici 禁用端口 `2049`（`fetch` 报 `bad port`）→ 已改为 40000+ 段探测。
  3. `run_f51f6745-c481-485d-abd8-7a5772a381db`（consistency）：负向自检副本服务与主服务共享同一 SQLite 库，副本写请求被锁阻塞，进程挂起 → 已改为独立注册库 + 独立项目副本，并加 `stopServer` + 显式退出。
  4. `run_8f3236b0-d1ee-4068-b4fc-360d84122dcc`（edge）首次即 passed。

## 5. 给 C 的 `run_all.mjs` 建议断言（W 未改该文件，C 独占）

> 建议 C 在 Y/Z 段后新增 W 段，或直接复用 `consistency.test.mjs` / `edge_cases.test.mjs` 的断言谓词（`rollbackShapeMatches`、`diffIsEmpty`、`bakDirRejected`、`pagingNormalized`），避免与 A132/A135/A136/A147 口径漂移。

1. **AB-036 回滚换形与 diff 空（L §5 + W-1）**：临时项目单条 `original_item #126` 改 `price` → `PUT` 草稿 → `POST /api/publish`（`include_prob:false, include_config:false`）→ 回滚；源文件 Buffer 与发布前逐字节相等、格式指纹四要素保持；`GET /api/assets/:id` 的 `data` 含 `stats.max_dc/stats.min_dc` 且 `JSON.stringify(data) === JSON.stringify(flattenItem(原始源条目))`；紧接 `POST /api/publish/diff` 返回 `files=[]`、`total_changes=0`。`original_monster` 同口径（`flattenMonster`）。
2. **AB-037 分类状态（H §3 + L §5）**：`/api/import/status` 33/33/无缺失、`/api/categories` 33 条合计 6519、逐分类计数一致、5 个 R 层分类 `imported=true`；5280 持锁重启后只读复验；S 的 `/api/categories/health` 33/6519 与只读全集一致。
3. **AB-034 存档恢复穿越（H §3 + K §4 + W-2）**：非法 `bak_dir` 一律 400 且 `errors[0].field==='bak_dir'`、当前存档字节不变；合法备份恢复逐字节一致；合法格式但备份不存在 404；`isSafeSaveName('../...') === false`。
4. **AB-035 三路由分页（H §3 + K §4 + W-2）**：`/api/assets`、`/api/media`、`/api/validate` 各测 `limit=-5/0/2.5/abc/1e9` → `200` 且 `limit` 依次归一 `1/1/2/50/500`（`[1,500]` 内、无 500）；列表长度为 `Math.min(limit, total)`；不传分页仍 `paginated=false` 且返回全量。
5. **只读分类口径（E/M/S + W-3）**：5 个 R 层分类及 `equip_set`/`monster` 的 `/api/publish/diff` 均 `blocked` 且 `files=[]`；`publisher.WRITABLE` 不含 7 个只读分类；前端 `read_only` 动态判定、无硬编码清单。
6. **其余 H 段建议**：DB↔源文件动态计数、`asset_relation` 无悬空、校验 error=4、令牌鉴权开关、路径穿越、q 边界、非法 JSON 400、主键改名 409 影响清单、force 删除清理、GM 白名单拒绝非法动作。

## 6. 提交与 Bug 台账

- 仅提交本会话独占写路径，commit message 带 `plan-41`；`git add` 不使用 `-A`。
- 本轮未新建 Bug：AB-032～AB-039 已在 dev-board 台账核对（AB-032 open 为跨游戏仓待办，其余 fixed）；W-1/W-2 过程中暴露的 `findFreePort` 禁用端口、副本服务共享 SQLite 锁挂起、子进程回收不彻底三项均为**测试脚本自身问题**，已在本会话脚本内修复并复验通过，不涉及业务源码缺陷，故不新建 Bug。
- 若 C 后续修改 `consistency.test.mjs` / `edge_cases.test.mjs`，请保留 [C5]/[E10] 负向自检段落（它证明硬断言有效），改完后重跑 5292 / 5291 两个脚本。
