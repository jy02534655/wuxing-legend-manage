# 交接 · P2 补充会话 G → 会话 C（AB-PLAN-25：系统分组四页运维可视化）

> 写入者：会话 G（只写 `web/src/views/{Publish,Validate,ImportBackup,Logs}.vue`、`tests/system_pages.test.mjs`、本文件）。
> 契约来源：`docs/并行开发分工-补充两会话-系统页与一致性巡检-2026-12-30.md` §2 G-1～G-5、§5（A131 / AB-REQ-29 / AB-PLAN-25）。
> 更新时间：2026-12-30。

## 1. G-1～G-5 交付状态

| 任务 | 状态 | 文件 | 说明 |
|---|---|---|---|
| G-1 发布页 `Publish.vue` | **完成** | `asset-board/web/src/views/Publish.vue` | 逐字段「字段名（field）｜旧值 → 新值」；格式指纹保持提示（缩进/换行 LF·CRLF/尾换行/BOM，不整份重排）；blocked/只读分类独立分组并展示后端真实原因与示例资产；`?asset=` 预选与范围标签/只读原因；继续复用 `publishStats.formatJobStats`；保留 `allow_restore` 二次确认、回滚确认、重跑回归 |
| G-2 校验中心 `Validate.vue` | **完成** | `asset-board/web/src/views/Validate.vue` | 一次拉全量 `/api/validate` 后本地按 `severity`/`code`/`category` 筛选与计数分组（不吞 issue）；4 条真实 `dangling_ref`（`npc_board`/`npc_guard`）高亮 + `跳转 /npcs` 与行内「去 /npcs」；`missing_media` 按来源分类 `el-collapse` 折叠；前端 Blob 导出 CSV（字段 7 列完整、逗号/引号/换行转义） |
| G-3 导入与备份 `ImportBackup.vue` | **完成** | `asset-board/web/src/views/ImportBackup.vue` | 接入 `GET /api/import/status`：分类覆盖表（分类名 / `source_glob` / 资产数 / 已导入 / 源文件存在，动态展示 33 分类）；`missing_categories` 顶部显式告警并给一键导入入口；导入复用 `POST /api/projects/:id/import`，完成后展示 `stats.by_category`、`errors`、`missing_categories`；备份与恢复分区、文案与恢复二次确认清晰化 |
| G-4 变更日志 `Logs.vue` | **完成** | `asset-board/web/src/views/Logs.vue` | 实体 / 动作 / 日期范围 / 关键词筛选；点击行展示字段级旧值→新值摘要（支持 `{old,new}`/`{before,after}`/`{from,to}`、diff 数组、嵌套 stats 展平）+ 原始 JSON；客户端分页与刷新/limit 保持；继续使用后端 `/change-log/entities` 取值 |
| G-5 测试与交接 | **完成** | `asset-board/tests/system_pages.test.mjs`、`docs/交接-P2-G到C.md` | 不占端口：4 页源码接线断言 + `<pure-helpers>` 纯函数断言（diff 展平/blocked 分组/真实缺失 4 条/CSV/missing_media 折叠/33 分类覆盖表/日志筛选与 diff 摘要）；脚本登记并关联 AB-PLAN-25；`npm run build` exit 0 |

### 关键实现口径

- **发布页不新增写接口**：仍为 `POST /api/publish/diff`、`GET /api/publish/jobs`、`POST /api/publish`（`buildPublishScope` 带 `allow_restore`）、`POST /api/publish/:id/verify`、`POST /api/publish/:id/rollback`。
- **格式指纹提示**：diff 接口本身不回传每个文件的 fingerprint，页面以 `FINGERPRINT_NOTE` 明确提示「写回保持源文件格式指纹：缩进 / 换行（LF/CRLF）/ 尾换行 / BOM」，并在确认框再次展示；per-file 卡片也有「格式指纹保持」标签。
- **blocked 分组**：`groupBlocked(diff.blocked)` 按 `category` 聚合 `count/reasons/items`，原因完全来自后端 `reason`，不把只读分类混进可发布列表。
- **校验中心不吞 issue**：`load()` 调 `GET /api/validate` 无参数拉全量，`filterIssues` 只做本地过滤；汇总卡片使用后端 `summary`，筛选计数使用本地 `countBy`，都基于同一份 `issues`。
- **真实缺失识别**：`isRealMissingIssue` 仅命中 `code=dangling_ref` 且引用 `npc:npc_board` / `npc:npc_guard`（当前真实数据为 4 条：`q_bounty_wolf_fang.giver_npc/turn_in_npc`、`q_main_01_01.giver_npc/turn_in_npc`）。
- **导入覆盖表**：以 `/api/import/status` 的 `total_categories/imported_categories/missing_categories/categories[]` 为准；当前 5280 常驻进程仍是改动前的旧代码（28 分类），**C 集成重启后会按 33 分类返回**，前端无需改。
- **日志摘要**：`summarizeChanges` 不硬编码实体，兼容现有 `logChange` 写入的各类 `changes` 对象；详情只读展示，不修改后端日志接口。

## 2. 红线自查

- 未修改 `server/**`、`web/src/router.js`、`web/src/navigation.js`、`web/src/App.vue`、`web/src/components/DetailDialog.vue`、`tests/run_all.mjs`。
- 未绕过发布 diff / 二次确认 / 回滚链路；未把只读分类展示为可发布。
- 未重启 5280 活服务、未修改 `docs/需求台账.md`、`docs/文件权威源归属.md` 或 dev-board 库文件（只走 API）。

## 3. 交接给 C 的观察 / 建议（均未自行改动）

1. **5280 旧进程**：`/api/import/status` 当前返回 `total_categories=28`（旧代码未含 R 层 5 分类）；C 集成重启 5280 后应返回 33 分类，导入页会动态显示 `共 33 类`。
2. **diff 指纹回传**：若希望发布页直接显示每个文件的具体指纹值（而不是统一保证文案），建议后续在 `computePublishDiff` 的 `files[]` 增加 `fingerprint` 字段（`describeFingerprint(detectFingerprint(text))`）；本期 G 不改后端，仅显示保证文案，不伪造指纹值。
3. **`/api/import/status` 路由形态**：前端按 `GET /api/import/status` 调用（`routes/import.js` 挂载于 `/api/import`）；若 C 后续调整为 `/api/projects/:id/import/status`，需同步改 `ImportBackup.vue` 一处。
4. **router.js 路由**：四页沿用 `/system/{publish,validate,import,logs}` 既有路径（`Publish.vue` 清除范围 `router.replace({ path: '/system/publish' })`），确认 C 在 `router.js` 中保持该路径；`Validate.vue` 跳转依赖 `/npcs` 路由（既有 Demo NPC 页）。

## 4. `run_all.mjs` 断言清单（仅 C 可写，建议 Y 段并入）

可直接复用 `tests/system_pages.test.mjs` 的口径，或作为独立脚本挂入：

- **Publish**：
  - 源码含 `formatJobStats` 且任务统计列对 `{ assets: { inserted, updated, unchanged }, changes, files }` 输出「新增 x / 更新 y / 未变 z」且不含 JSON 花括号（AB-030 回归）；
  - `groupBlocked` 按 category 聚合计数量与 reasons 去重，`original_npc` 等只读分类出现在独立分组而非可发布 files；
  - `buildPublishConfirmText` 含逐字段「旧值 → 新值」、`FINGERPRINT_NOTE`（缩进/换行/尾换行/BOM）与 `allow_restore` 文案；
  - 保留 `allowRestore` 开关、`removedConfirmText` 二次确认、`rollback` 回滚确认；
  - `?asset=<id>` 触发 `POST /api/publish/diff { asset_ids: [id] }` 且显示范围标签；
  - 不新增发布写接口调用（仅 diff/jobs/publish/verify/rollback）。
- **Validate**：
  - 真实数据 `GET /api/validate` 中 `dangling_ref` 恰好 4 条且均被 `isRealMissingIssue` 命中（`npc_board`/`npc_guard`），其他 `dangling_ref` 不误判；
  - `filterIssues` 无筛选返回全量；按 severity/code/category 组合筛选结果与 `countBy` 计数一致；
  - `groupMissingMedia` 按 category 折叠，合计条数等于当前筛选 `missing_media` 总数（当前真实数据 51 = card 49 + divination 2）；
  - `issuesToCsv` 表头 `severity,code,category,asset_id,biz_key,field,message`、行数 = issues + 1、逗号/引号/换行正确转义；页面使用 `new Blob` + `URL.createObjectURL`，无后端导出接口。
- **ImportBackup**：
  - `coverageSummary` 对 33 分类 fixture（30 已导入 / 3 缺失）返回 `{total:33, imported:30, missingCount:3, percent:91}`，缺失时 `missingCategoriesAlertText` 含「缺失分类告警」和缺失 key；
  - 源码调用 `GET /api/import/status`，覆盖表列含 `name/key/source_glob/asset_count/imported`；顶部缺失分类告警可触发导入；
  - 导入调用 `POST /api/projects/:id/import`，结果区渲染 `stats.by_category`（`loaded/inserted/updated/unchanged/removed`）与 `missing_categories`；
  - 恢复按钮仍走 `ElMessageBox.confirm` + `POST /api/backups/restore`，文案明确覆盖当前库。
- **Logs**：
  - `summarizeChanges` 对 `{price:{old:100,new:120}}` 输出 `price: 100 → 120`，嵌套 `stats.assets.inserted` 展平为字段路径，diff 数组 `{field,label,old,new}` 保留中文 label；
  - `filterChangeRows` 按 entity/action/keyword/dateRange 及组合筛选结果正确（日期按 ISO `YYYY-MM-DD` 比较）；
  - 源码含 `el-date-picker`、关键词输入、动作下拉、`el-pagination`、`@row-click` 详情面板与刷新按钮；仍调用 `/change-log?limit=` 与 `/change-log/entities`。
- **页面接线**：4 页均存在；`Validate.vue` 含 `/npcs` 跳转；`Publish.vue` 含 `?asset=` 预选；`docs/交接-P2-G到C.md` 存在且含 `AB-PLAN-25` 与断言清单。

## 5. dev-board 登记与测试记录

- 计划：`AB-PLAN-25`（`plan_ffe67a8e-6104-4967-b4a1-add608baf698`），开工已置 `in_progress`，测试通过后置 `done`。
- 测试脚本：`asset-board/tests/system_pages.test.mjs`（命令 `node "E:/游戏/我的传奇管理台/asset-board/tests/system_pages.test.mjs"`，不占端口）。
- 脚本登记：`script_97a3bdf1-70b3-47a6-841a-b0846bbbada4`（`type=integration`，`gate=none`，`timeout=120`，`client_request_id=ab-plan-25-system-pages-script`）。
- 关联计划：`link_0bc130dc-339c-45d4-8351-2111c265a2d8` → `plan_ffe67a8e-6104-4967-b4a1-add608baf698`（`relation_type=verify`，`client_request_id=ab-plan-25-system-pages-link`）。
- dev-board 触发测试记录：`run_7a8c5d27-bad4-4947-95a1-a0d6d7364c8d` — **status=passed，exit_code=0，57 通过 / 0 失败，耗时 0.2s**（stdout 64 行，日志 `.dev-board/logs/run_7a8c5d27-bad4-4947-95a1-a0d6d7364c8d.log`）。
- 本地直接运行 `node asset-board/tests/system_pages.test.mjs`：57 通过 / 0 失败；`cd asset-board/web && npm run build` exit 0（vite 6.4.6，1714 modules transformed，built in 6.22s）。
- 未重启 5280 活服务；只读核对了 5280 当前 `/api/validate`（4 条真实 `dangling_ref` + 51 条 `missing_media`）与 `/api/import/status`（旧进程仍返回 28 分类，待 C 重启后按 33 分类）。
