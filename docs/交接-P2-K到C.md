# 交接 · 缺陷修复会话 K → 会话 C（AB-PLAN-29 / AB-034 · AB-035）

> 写入者：会话 K（独占写 `asset-board/server/src/routes/{saves,assets,media,validate}.js`、`asset-board/server/src/core/saveFile.js`、`asset-board/tests/security_paging.test.mjs`、本文件）。
> 契约来源：`docs/并行开发分工-缺陷修复两会话-AB034-037-2026-12-30.md` §2 K-1～K-4、§5（A135 / AB-REQ-33 / AB-PLAN-29）、`reports/一致性巡检-2026-12-30.md` §5/§8、dev-board Bug AB-034 / AB-035。
> 更新时间：2026-12-30。

## 1. K-1～K-4 交付状态

| 任务 | 状态 | 文件 | 说明 |
|---|---|---|---|
| K-1 / AB-034 存档恢复路径穿越 | **完成** | `asset-board/server/src/core/saveFile.js`、`asset-board/server/src/routes/saves.js` | 新增 `isSafeBackupDirName()` 白名单（仅 `^saves_[A-Za-z0-9._-]+$`，禁 `..`、`/`、`\`、`:`、空字节、超长）；`POST /api/saves/:name/restore` 先校验 `bak_dir`，非法统一 400 `{field:'bak_dir'}`；`readSaveBackup()` 追加 `isSafeSaveName` + `path.resolve(root, bakDir, name)` 根目录边界 + `realpathSync` 防符号链接绕过，越界返回 `null` |
| K-2 / AB-035 三路由分页归一边界 | **完成** | `asset-board/server/src/routes/assets.js`、`media.js`、`validate.js` | 三路由各自内联同一份 `parsePagingInt()`（有限数字 → `Math.floor` → 夹紧 `[1, max]`，非法/空值回退默认）：`limit` 默认 50、上限 500、下限 1；`page` 默认 1、下限 1；无 `page/limit` 时保持「不分页返回全部」既有语义（assets/validate 的 summary 与列表不倒退） |
| K-3 回归脚本 | **完成** | `asset-board/tests/security_paging.test.mjs` | 端口 5290，临时项目隔离（复制 `resources/data` + `assets` junction + 临时存档目录），覆盖 AB-034 11 类非法 `bak_dir` + 合法恢复逐字节一致 + `isSafeSaveName` 不倒退 + `readSaveBackup` 根边界单测；AB-035 三路由 `limit=-5/0/2.5/abc/1e9/Infinity/99999`、`page=-1/1.5/abc`、page=2 正常分页 |
| K-4 闭环 | **完成** | 本文件 + dev-board Bug AB-034/AB-035 | 测试脚本已登记并关联 AB-PLAN-29；触发 test_run passed；AB-034/AB-035 置 `fixed` 并写 `fix_info`（含日期/文件/验证命令/真实结果/commit）；未改 `tests/run_all.mjs`，未重启 5280 活服务 |

### 分页统一口径（AB-035）

- 解析规则（三路由完全一致）：
  - 原始参数为数组时取最后一个值；
  - 空值/缺省、`Number` 非有限（`abc`/`Infinity`）→ 使用默认值（`limit=50`、`page=1`）；
  - 有限数字先 `Math.floor`，再夹紧：`limit ∈ [1, 500]`，`page >= 1`。
- 行为：`limit=-5` / `0` → `1`；`limit=2.5` → `2`；`limit=abc`/`Infinity` → `50`；`limit=1e9`/`99999` → `500`；`page=-1`/`1.5`/`abc` → `1`。
- 响应：三路由均返回 `{ limit, page, paginated, has_more }`；未传 `page/limit` 时 `paginated=false` 且返回全量，`limit` 回显默认 50（assets 之前为 0、media 60、validate 200，现已统一为 50）。
- 不再出现：负 `limit` 传 SQLite 导致全量、非整数/`NaN` 传 SQLite 导致 500 `datatype mismatch`、media `slice(0,-1)` 语义、validate 负 `limit` 截断异常。

## 2. 红线自查

- 只修改独占写范围内 4 个路由、`core/saveFile.js`、新增测试与交接文件；未改 `tests/run_all.mjs`、未改 `web/**`、未改 `core/publisher.js` 或 C/D/E 文件。
- 未重启 5280 活服务，未写真实游戏仓（测试仅在 `os.tmpdir()` 临时副本操作）。
- 未修改后端白名单、概率或存档格式；`isSafeSaveName`、`archive/备份/导入/导出/删除` 既有行为未变。

## 3. 给 C 的集成说明

1. **`readSaveBackup` 兼容性**：`listSaveBackups()` 生成的目录名固定为 `saves_<ISO时间戳>`，满足新白名单；若未来新增其它前缀备份目录需同步更新 `isSafeBackupDirName()` 与交接口径。
2. **分页默认值变化**：`/api/assets` 无分页时响应 `limit` 由 0 改为 50；`/api/media` 默认由 60 改为 50；`/api/validate` 默认由 200 改为 50（均只在无 `page/limit` 时影响响应回显，不截断全量返回）。前端现有调用均显式传 `limit` 或依赖全量返回，已核查不受影响。
3. **H 脚本**：`tests/edge_cases.test.mjs` 原对 `/api/assets limit=2.5/-5` 的诊断分支在本次修复后会走「保护性归一」成功分支（返回 200 且 limit≥1），C 集成时可将该诊断分支收紧为硬断言；K 未改 H 脚本。
4. **AB-034 返回码**：非法 `bak_dir` 固定 400（含缺少/非字符串/穿越/盘符/反斜杠/空字节/非 `saves_` 前缀）；合法格式但备份不存在返回 404，均不改写当前存档。

## 4. 建议并入 `run_all.mjs` 的断言（仅 C 可写）

可直接复用 `tests/security_paging.test.mjs` 的断言或以下最小集：

- **AB-034（存档恢复穿越）**：
  - `POST /api/saves/char_ok.sav/restore { bak_dir: '../../outside' }` → 400 且 `errors[0].field==='bak_dir'`；同断言覆盖 `/abs`、`C:\...`、`a/../b`、`saves_x\0evil`、缺 `bak_dir`；
  - 非法尝试后当前存档字节不变；
  - 合法备份 `bak_dir` 恢复 → 200 且当前存档与备份文件逐字节一致；
  - `isSafeSaveName('../../etc/passwd')` 仍 false、路由对非法存档名 400；
  - `readSaveBackup(..., '../../outside') === null`。
- **AB-035（三路由分页）**：
  - `/api/assets`：`limit=-5` → `200, limit=1, items.length=1`；`limit=0` → `limit=1`；`limit=2.5` → `limit=2`；`limit=abc` → `limit=50`；`limit=1e9`/`99999` → `limit=500`；`page=-1/1.5/abc` → `page=1`；不传分页仍 `paginated=false` 且 `items.length===total`；
  - `/api/media`：同上同口径（`limit=-5/0/2.5/abc/1e9`、`page=-1/1.5/abc`），`items.length === Math.min(limit, total)`；
  - `/api/validate`：同上同口径，且不传分页时 `issues.length===total` 且 `summary` 完整。
- **回归**：`tests/gm_bridge.test.mjs` 与既有 `run_all.mjs` 分页断言（`/api/assets?category=item&page=1&limit=10`、`/api/media?...&limit=5`、`/api/validate` 汇总）保持通过。

## 5. dev-board 登记与测试记录

- 计划：`AB-PLAN-29`（`plan_04e85d60-e322-41b9-aeae-8bf3601a6edc`），开工已置 `in_progress`，测试通过后置 `done`。
- 测试脚本：`asset-board/tests/security_paging.test.mjs`（命令 `node "E:/游戏/我的传奇管理台/asset-board/tests/security_paging.test.mjs"`，端口 5290，临时项目隔离）。
- 脚本登记：`script_1d4e908c-a369-4a70-ae5f-2f9cb9b0cfbf`（`type=integration`，`gate=none`，`timeout=600`，`client_request_id=ab-plan-29-security-paging-script`）。
- 关联计划：`link_e8956922-1ed0-4eac-9934-e8011c017c47` → `plan_04e85d60-e322-41b9-aeae-8bf3601a6edc`（`relation_type=verify`，`client_request_id=ab-plan-29-security-paging-link`）。
- dev-board 触发测试记录：`run_e8b1f9a3-87c2-4f78-a401-0a99a121821f` — **status=passed，exit_code=0，55 通过 / 0 失败，耗时 45.8s**（stdout 62 行，日志 `.dev-board/logs/run_e8b1f9a3-87c2-4f78-a401-0a99a121821f.log`）。
- 本地直接运行 `node asset-board/tests/security_paging.test.mjs`：55 通过 / 0 失败（exit 0）；回归 `node asset-board/tests/edge_cases.test.mjs`：68 通过 / 0 失败（端口 5291）；`cd asset-board/web && npm run build`：exit 0（vite 6.4.6，1715 modules transformed，built in 6.13s）。
- AB-034 / AB-035 已更新为 `fixed` 并写入 `fix_info`（验证命令与真实结果 / commit 哈希）。
- 未重启 5280 活服务；未写真实游戏仓（测试全部在 `os.tmpdir()` 临时副本）；未改 `tests/run_all.mjs`。
