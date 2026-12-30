# 交接 · 长尾补齐会话 N → 会话 C（AB-PLAN-32：发布 diff 逐文件真实指纹回传与可视化）

> 写入者：会话 N（独占写 `asset-board/server/src/routes/publish.js`、`asset-board/web/src/views/Publish.vue`、`asset-board/tests/publish_fingerprint.test.mjs`、本文件）。
> 契约来源：`docs/并行开发分工-长尾补齐四会话-2026-12-30.md` §0 / §2（N-1～N-3）/ §5 / §6（`AB-REQ-36` / `A138` / `AB-PLAN-32`）、`docs/交接-P2-G到C.md` §3.2。
> 更新时间：2026-12-30。

## 1. N-1～N-3 交付状态

| 任务 | 状态 | 文件 | 说明 |
|---|---|---|---|
| N-1 路由层只读指纹增强 | **完成** | `asset-board/server/src/routes/publish.js` | 复用 `core/formatFingerprint.js` 的 `detectFingerprint` / `describeFingerprint`；新增导出只读探针 `probeFileFingerprint(projectPath, relPath)`；`forDisplay(d, project)` 给 `files[]` 每个文件补 `fingerprint` / `fingerprint_desc` / `fingerprint_reason`；新增只读端点 `GET /api/publish/fingerprints`；`changes` / `blocked` / `stats` / `total_changes` / `removed_in_source` 既有结构原样保留（仅 `files[]` 多 3 个字段） |
| N-2 发布页逐文件指纹展示 | **完成** | `asset-board/web/src/views/Publish.vue` | 逐文件卡片展示真实指纹标签（缩进 / 换行 / 尾换行 / BOM）+「写回保持原格式」提示；`fingerprint=null` 时只显示后端给出的原因（不伪造）；旧版后端未回传字段时降级为「格式指纹保持（旧版后端未回传逐文件值）」；确认框逐文件列出真实指纹；大文件默认只显示前 20 条资产变更摘要 + 字段变更计数（展开才看全部），不渲染整包 JSON；`groupBlocked` 分组、`formatJobStats`（AB-030）、`allow_restore` 二次确认、回滚、重跑回归、`?asset=` 预选全部保留 |
| N-3 回归与交接 | **完成** | `asset-board/tests/publish_fingerprint.test.mjs`、`docs/交接-P2-N到C.md` | 5287 端口 + 临时项目隔离（复制 `resources/data` + `assets` 目录联接 + 独立 `ASSETBOARD_DATA_DIR`，真实游戏仓零写入）；75 条断言全绿；脚本已登记并关联 `AB-PLAN-32`；`npm run build` exit 0；提交 message 带 `plan-32` |

### 关键实现口径

- **指纹字段（`files[]` 每项）**
  - `fingerprint`: `{ indent, eol, trailingNewline, bom }`（与 `detectFingerprint(text)` 返回一致）或 `null`；
  - `fingerprint_desc`: `describeFingerprint(fp)` 原文，如 `indent=2sp eol=CRLF trailingNewline=Y bom=N`；`null` 时同为空；
  - `fingerprint_reason`: 成功为 `null`；失败为中文原因（不伪造指纹值）。
- **降级规则（`probeFileFingerprint` 永不抛错）**：源文件不存在 / 不可读（ENOENT 等）/ 非普通文件（目录）/ 空文件（0 字节）/ 含 NUL 的二进制 / 非 UTF-8 文本 / 路径越出项目目录 / 超过 64 MiB → `fingerprint=null` + `fingerprint_reason`；路由不返回 500。
- **只读端点 `GET /api/publish/fingerprints`**：按 `asset_ids` / `category`（与 diff 同口径的 `parseScope`）列出台账登记的源文件（`asset.source_path` 去重排序）并逐个探测，返回 `{ files: [{ path, exists, fingerprint, fingerprint_desc, fingerprint_reason }], total, unavailable }`。它**不调用 `computePublishDiff`**，因此源文件缺失时仍返回 200（`computePublishDiff` 对缺失文件本身的行为属 `core/publisher.js`，本次未改）。
- **前端纯函数**（`<pure-helpers>`，可被测试直接提取）：`describeIndent`、`fingerprintChips`、`fingerprintConfirmLines`、`fileFieldCount`、`capChanges`、`CHANGE_ROW_LIMIT = 20`；既有 `FINGERPRINT_NOTE` / `groupBlocked` / `flattenDiffFieldRows` / `buildPublishConfirmText` 保留并增强（确认框新增逐文件指纹行）。
- **与归属登记一致（实测）**：`items/items.json` = 2sp/CRLF/尾换行✓/无 BOM；`original/monsters.json` = TAB/LF/尾换行✗/无 BOM；`achievements/achievements.json` = 2sp/CRLF/尾换行✗/无 BOM；`original/npcs.json` = 2sp/LF/末尾换行✗/无 BOM；BOM 用例在临时副本的 `treasure_spots.json` 前置 `\uFEFF` 验证 `bom=Y`（真实源文件无 BOM，未伪造）。

## 2. 红线自查

- 只改 `server/src/routes/publish.js`、`web/src/views/Publish.vue`，新增 `tests/publish_fingerprint.test.mjs` 与本文件；**未改 `core/publisher.js`**（L 独占 / AB-036）、未改 `core/formatFingerprint.js`、未改 `tests/run_all.mjs`、未改 `router.js` / `navigation.js` / `App.vue` / 其他路由。
- 未重启 5280 活服务；测试只在 `os.tmpdir()` 临时副本操作，真实游戏仓零写入；`routes/publish.js` 不含任何写盘调用（`writeFileSync/renameSync/unlinkSync` 均无）。
- 未改 `docs/需求台账.md` / `docs/文件权威源归属.md` / dev-board 库文件（只走 REST）。
- `git add` 仅加自己的 4 个路径，未 `git add -A`。

## 3. 给 C 的集成说明

1. **5280 重启前后**：本次 `npm run build` 已更新 5280 静态托管产物，但 5280 进程仍是旧 `routes/publish.js`（不返回 `fingerprint` 字段）。发布页对此已做降级：逐文件卡片显示「格式指纹保持（旧版后端未回传逐文件值）」+ 原有 `FINGERPRINT_NOTE`，不会出现假指纹或红色告警；C 重启 5280 后即显示逐文件真实指纹（缩进 / 换行 / 尾换行 / BOM）。
2. **响应字段增量（向后兼容）**：`POST/GET /api/publish/diff` 与 `POST /api/publish` 的 `files[]` 每项新增 `fingerprint` / `fingerprint_desc` / `fingerprint_reason` 三个字段；`path` / `changes` 及顶层 `blocked` / `removed_in_source` / `total_changes` / `total_assets` / `stats` 不变。已核查现有测试（`run_all.mjs`、`consistency`、`p2_backend`、`rollback_status` 等）只读 `files[].path` / `files[].changes`，不受影响。
3. **新只读端点**：`GET /api/publish/fingerprints?project=&asset_ids=[..]|category=` → `{ files:[{path,exists,fingerprint,fingerprint_desc,fingerprint_reason}], total, unavailable }`。可供后续「发布前指纹巡检」复用；不写盘、不触发 diff。
4. **`run_all.mjs` 现状（本会话实跑）**：`node asset-board/tests/run_all.mjs` → 通过 719 / 失败 1，exit 1。唯一失败项是 `F 素材卡片可匹配到资产（编辑属性入口）`（`/api/media?kind=icon&group=item_icon` 的 `total` 实测 180 < 断言阈值 200，5280 活服务同为 180），属 `/api/media` + 真实素材数量口径，与本次 `routes/publish.js` 改动无关（publish 路由不参与 media 索引）；发布相关断言（C .tres blocked / D 批量 diff / G 掉落表 / K5 发布事务 / 回滚 / H 回归钩子）全部通过。请 C 集成时核对该阈值或数据来源。
5. **前端既有断言**：`tests/system_pages.test.mjs`（57/0）与 `tests/ui_cards.test.mjs`（110/0）在本会话改动后复跑全绿。

## 4. `run_all.mjs` 断言清单（仅 C 可写，建议 Y 段并入）

可复用 `tests/publish_fingerprint.test.mjs` 的口径，或最小集：

- **N-1 diff 逐文件真实指纹**：
  - 临时项目改一条 `item.price` → `POST /api/publish/diff {asset_ids:[id], include_prob:false, include_config:false}` → `files[0].path === 'resources/data/items/items.json'`，`files[0].fingerprint` 深等于 `{indent:'  ', eol:'\r\n', trailingNewline:true, bom:false}`，`fingerprint_desc === 'indent=2sp eol=CRLF trailingNewline=Y bom=N'`，`fingerprint_reason === null`；
  - 同结果可由 `detectFingerprint(fs.readFileSync(path,'utf8'))` 复算；`GET /api/publish/diff` 同样带指纹；
  - `original_drop` 改一条 `drops[0].chance` → `resources/data/original/monsters.json` 指纹 `{indent:'\t', eol:'\n', trailingNewline:false, bom:false}`；`achievement` 改 `points` → `achievements.json` `{indent:'  ', eol:'\r\n', trailingNewline:false, bom:false}`；
  - 临时副本前置 BOM 的 `treasure_spots.json` → `fingerprint.bom === true` 且 `fingerprint_desc === 'indent=2sp eol=LF trailingNewline=Y bom=Y'`；
  - 既有结构不倒退：`files[0].changes[0].changes[0].field === 'price'`、`changes[0]` 不含 `data`、`Array.isArray(blocked)`、`typeof total_changes === 'number'`。
- **N-1 异常降级（不 500、不伪造）**：
  - `GET /api/publish/fingerprints?category=spawn` 删除临时副本 `spawn/town_density.json` → 200、`fingerprint === null`、`exists === false`、`fingerprint_reason` 含「不存在」、`unavailable === 1`；
  - 写入含 NUL 的二进制到 `divination/fortune_pool.json` → 200、`fingerprint === null`、原因含「非文本」+「NUL」；写非法 UTF-8 字节 → 原因含「非 UTF-8」；写 0 字节 → 原因含「为空」；
  - `probeFileFingerprint`（从 `routes/publish.js` import）：目录 → 原因含「不是普通文件」；`'../../../../etc/passwd'` → 原因含「越出项目目录」；`probeFileFingerprint(null, undefined)` 不抛错且 `fingerprint === null`。
- **N-3 blocked 不倒退**：`original_npc` / `equip_set` 的 `POST /api/publish/diff {asset_ids:[id]}` → `files=[]`、`blocked.length===1`、`blocked[0].category` 正确且 `reason` 非空。
- **N-4 发布 / 回滚不倒退**：`POST /api/publish` 响应 `files[0].fingerprint` 与发布前一致；写回后源文件 `detectFingerprint` 不变且 sha256 变化；发布后该资产 diff 归零；`POST /api/publish/:job/rollback` 后源文件 sha256 与发布前逐字节一致、该资产 diff 归零；再次改动后 diff 指纹仍为真实值。
- **N-5 前端**：`Publish.vue` 的 `<pure-helpers>` 中 `fingerprintChips` 对 `{2 空格, CRLF, true, false}` 输出 `缩进=2 空格 · 换行=CRLF · 尾换行=有 · BOM=无`、对 `{TAB, LF, false, true}` 输出 `缩进=TAB · 换行=LF · 尾换行=无 · BOM=有`、`fingerprint=null` → `ok=false` 且原因原样、字段缺失 → `legacy=true` 不伪造；`capChanges(45 条, false, 20)` → 20 行 + hidden 25，展开 → 45 行；源码含 `fpView(f)` / `写回保持原格式` / `格式指纹不可用` / `fileFieldCount(f)`，仍含 `formatJobStats` / `groupBlocked` / `只读 / 禁止写回分类` / `ElMessageBox.confirm` / `回滚确认` / `allowRestore` / `route.query.asset`，且不含 `JSON.stringify(diff` 或 `{{ diff }}`。

## 5. dev-board 登记与测试记录

- 计划：`AB-PLAN-32`（`plan_262787b9-9592-4d06-9551-5ed2a6aa6100`），开工已置 `in_progress`，测试通过后置 `done`（checklist 三项全勾）。
- 测试脚本：`asset-board/tests/publish_fingerprint.test.mjs`（命令 `node "E:/游戏/我的传奇管理台/asset-board/tests/publish_fingerprint.test.mjs"`，端口 5287，临时项目隔离，不占活服务端口）。
- 脚本登记：`script_8e2534b3-77dd-4116-bbc2-c3154deb557d`（`type=integration`，`gate=none`，`timeout=600`，`client_request_id=ab-plan-32-script-publish-fingerprint`）。
- 关联计划：`link_37045a33-62e8-4a4b-8374-a19be7805cce` → `plan_262787b9-9592-4d06-9551-5ed2a6aa6100`（`relation_type=verify`，`client_request_id=ab-plan-32-link-publish-fingerprint`）。
- dev-board 触发测试记录：`run_e215f81d-736c-4577-87c2-8823ae93eab3` — **status=passed，exit_code=0，75 通过 / 0 失败，耗时 26.8s**（stdout 83 行，日志 `.dev-board/logs/run_e215f81d-736c-4577-87c2-8823ae93eab3.log`）。
- 本地直接运行 `node asset-board/tests/publish_fingerprint.test.mjs`：75 通过 / 0 失败；回归 `system_pages.test.mjs` 57/0、`ui_cards.test.mjs` 110/0；`run_all.mjs` 719 通过 / 1 失败（唯一失败项为 `/api/media` 素材数量阈值，与本次无关，见 §3.4）；`cd asset-board/web && npm run build` exit 0（vite 6.4.6，1717 modules transformed，built in 8.37s，产物 `assets/index-DHiVw_a8.js` / `assets/index-IaekBD5t.css`）。
- 未重启 5280 活服务；只读核对 5280 `/api/media?kind=icon&group=item_icon` total=180（用于确认 §3.4 的既有失败项与本次无关）。

## 6. 提交

- 代码/测试/交接提交：`d763a16` — `plan-32: N 会话发布 diff 逐文件真实指纹回传与发布页可视化（publish_fingerprint 75 passed，run_e215f81d passed）`（4 文件：`server/src/routes/publish.js`、`web/src/views/Publish.vue`、`tests/publish_fingerprint.test.mjs`、`docs/交接-P2-N到C.md`）。
- 仅 `git add` 本会话 4 个路径：`asset-board/server/src/routes/publish.js`、`asset-board/web/src/views/Publish.vue`、`asset-board/tests/publish_fingerprint.test.mjs`、`docs/交接-P2-N到C.md`；未 push 远端。
