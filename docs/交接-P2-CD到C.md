# 交接 · 会话 CD → 会话 C（AB-PLAN-98 操作审计时间线与合规导出视图）

> 写入者：会话 CD（`AB-PLAN-98` / `AB-REQ-102` / `A204`）。
> 依据：`docs/并行开发分工-多项目审计与交付守门四会话-2026-12-30.md` §2 会话 CD（CD-1～CD-4）；`AGENTS.md` 第二/三/五/六/八节与约束块。
> 占用范围（全部新增）：`asset-board/server/src/routes/auditAnalytics.js`、`asset-board/web/src/lib/auditTimeline.js`、`asset-board/web/src/views/AuditTimeline.vue`、`asset-board/tests/audit_timeline.test.mjs`、本文件。
> 只读边界：**未修改** `server/src/index.js`、`server/src/routes/project.js`、`server/src/routes/gm.js`、`web/src/views/Logs.vue`、`web/src/router.js`、`web/src/navigation.js`、`web/src/App.vue`；未写真实项目库 / 真实游戏仓；未重启或触碰 5280；路由模块**未自行挂载**，挂载前不宣称线上可见。

## 1. 交付物

| 编号 | 文件 | 说明 |
|---|---|---|
| CD-1 | `asset-board/server/src/routes/auditAnalytics.js`（新，**不自行挂载**） | 独立只读 express Router（default export），仅 `SELECT change_log`，不写任何表、不调用 `logChange`。提供 `GET /api/audit-analytics/timeline`（按实体/动作/操作者/关键词/时间范围/敏感筛选 + 分页，limit 1–500 与 K 的 `security_paging.test.mjs` 口径逐条一致，`fields` 字段白名单）、`GET /api/audit-analytics/summary`（按实体/动作/日期聚合 + 敏感操作计数）、`GET /api/audit-analytics/export?format=csv\|json`（有界导出，默认 500 行、上限 5000 行；CSV 带 BOM/CRLF；敏感字段遮蔽）。 |
| CD-2 | `asset-board/web/src/lib/auditTimeline.js`（新） | 纯函数（无 Vue/DOM/fetch）：动作中文标签 `actionLabel` / 实体标签 `entityLabel`、字段标签优先走 `fieldLabels.js` 的 `labelOf/hasLabel`（未知原样返回）、敏感操作规则 `isSensitiveOperation`（与后端逐条一致）、`normalizeRow`、`summarizeChanges`（old→new 摘要 + 遮蔽）、`filterTimeline`、`groupTimeline`（按日/按实体）、`timelineStats`、`buildCsv/buildJson/buildExportText/exportFilename`、`jumpTarget`（按实体跳详情）、`actionTagType`。 |
| CD-3 | `asset-board/web/src/views/AuditTimeline.vue`（新） | 只读审计视图：筛选栏（实体/动作/操作者/日期范围/关键词/仅敏感操作/每页 20–500）、时间线卡片/表格切换、卡片按日/按实体分组、敏感操作高亮与计数、按实体跳转详情（`router.push` + `?detail=`）、CSV/JSON 导出（走 `/api/audit-analytics/export` 附件下载）。无任何写入口；未改 `Logs.vue` / `router.js` / `navigation.js` / `App.vue`。 |
| CD-4 | `asset-board/tests/audit_timeline.test.mjs`（新，端口 5218）<br>`docs/交接-P2-CD到C.md` | 临时目录 + 临时项目写入样本 `change_log`（537 条：17 条具名 + 520 条批量；含令牌/密码/Authorization/api_key/内联 Bearer/?token=/坏 JSON 样本）后只读查询：筛选/分页/K 口径/聚合/导出/敏感字段遮蔽/只读零写入/lib 纯函数/SFC 编译/交接文档。脚本已登记 dev-board 并关联 `AB-PLAN-98`，`test_run passed`（见 §5）。 |

## 2. 给 C 的一行挂载说明（C 独占文件，CD 未修改）

`server/src/index.js` 在项目解析中间件（`app.use('/api', (req, res, next) => { req.project = findProject(req); next(); });`）之后增加一行挂载即可（模块内挂载路径为 `/audit-analytics` 下的 `/timeline`、`/summary`、`/export`，对外即 `/api/audit-analytics/*`；只读、无中间件副作用）：

```js
// server/src/index.js
import auditAnalyticsRoutes from './routes/auditAnalytics.js';
app.use('/api/audit-analytics', auditAnalyticsRoutes);
```

> 一行挂载：`app.use('/api/audit-analytics', auditAnalyticsRoutes);`（与其他 `app.use('/api/...', ...)` 顺序一致即可，无路由冲突；鉴权沿用 `index.js` 既有的 `ASSETBOARD_TOKEN` 中间件）。

前端页面路由由 C 注册（CD 未改 `router.js` / `navigation.js` / `App.vue`，固定一级 9 项不变）：

```js
// web/src/router.js（示例路径 /system/audit-timeline，放在系统分组；动态 import 避免影响既有打包）
{ path: '/system/audit-timeline', component: () => import('./views/AuditTimeline.vue'), meta: { title: '审计时间线', menu: '/system/audit-timeline' } },
```

```js
// web/src/navigation.js：ALL_NAV_ITEMS 增加并放入 NAV_GROUPS.system（与「变更日志」并列，C 决定）
auditTimeline: { route: 'audit-timeline', path: '/system/audit-timeline', icon: markRaw(Document), label: '审计时间线' },
```

- 视图内部调用：`api('/audit-analytics/timeline?...')`、`api('/audit-analytics/summary?...')`；导出直接 `fetch('/api/audit-analytics/export?...', { method:'GET', headers })` 后触发浏览器下载。
- 未挂载时视图会显示请求失败提示（404），不提供任何写入口；**挂载前不得宣称线上可见**。

## 3. 接口契约（只读）

项目解析沿用 `routes/_ctx.js` 的 `withProject`：`?project=<id>` / `x-project-id` 请求头 / `body.project_id`；返回 `{ success:true, data }` 信封（导出为附件流）。

### 3.1 `GET /api/audit-analytics/timeline`

| 参数 | 取值 | 默认 | 说明 |
|---|---|---|---|
| `entity` | 单值，长度 ≤128 | 空 | 精确匹配 `change_log.entity` |
| `action` | 单值，长度 ≤128 | 空 | 精确匹配 `change_log.action` |
| `operator` | 单值，长度 ≤128 | 空 | 精确匹配 `change_log.operator` |
| `keyword` | 单值，长度 ≤128 | 空 | 对 `entity/entity_id/action/operator/changes` 做包含匹配（LIKE 的 `\ % _` 已转义；输出仍遮蔽敏感字段） |
| `from` / `to` | `YYYY-MM-DD`（UTC 日起止）或 ISO 时间 | 空 | 非法日期（含 `2026-13-45`/`2026-02-30`）→ 400；`from > to` → 400 |
| `sensitive` | `1\|true` 仅敏感 / `0\|false` 仅非敏感 | 空（全部） | 其他值 → 400 |
| `limit` | 整数 1–500 | 50 | 与 K / `security_paging.test.mjs` 同口径：非有限（含 `abc`/`Infinity`）→ 默认 50；有限值 `Math.floor` 后夹紧 `[1,500]`（`-5`/`0` → 1，`2.5` → 2，`1e9` → 500）；重复参数取末值 |
| `page` | 整数 ≥1 | 1 | 负数/0/小数/非数字 → 1（与 K 口径一致） |
| `fields` | 逗号分隔，白名单 `ROW_FIELDS` | 全部白名单字段 | 非法字段（如 `project_id`）→ 400；去重保序 |

响应 `data`：

- `read_only:true / source:"change_log" / filters{entity,action,operator,keyword,from,to,from_iso,to_iso,sensitive} / total / page / limit / paginated:true / has_more / fields[] / items[]`
- `items[]` 字段白名单：`id, entity, entity_id, action, operator, created_at, date, changes, sensitive`；**不含 `project_id`**。
- 排序：`created_at DESC, id DESC`。`date = created_at.slice(0,10)`（UTC 日，与 `Logs.vue` 字符串日期口径一致）。
- `changes` 为解析并遮蔽后的对象（非法 JSON 回退 `{}`）。

### 3.2 `GET /api/audit-analytics/summary`

参数同 timeline（`entity/action/operator/keyword/from/to/sensitive`，无分页）。响应 `data`：

- `read_only:true / source:"change_log" / generated_at / filters / total / sensitive_total`
- `by_entity[]`: `{ entity, count, sensitive_count }`（按 count 降序、entity 升序）
- `by_action[]`: `{ action, count, sensitive_count, sensitive }`（`sensitive=true` 表示该动作全部记录均敏感；部分敏感看 `sensitive_count`）
- `by_date[]`: `{ date, count, sensitive_count }`（date 降序，UTC `YYYY-MM-DD`）

### 3.3 `GET /api/audit-analytics/export?format=csv|json`

| 参数 | 取值 | 默认 | 说明 |
|---|---|---|---|
| `format` | `csv` / `json` | `csv` | 其他值 → 400 |
| `limit` | 整数 1–5000 | 500 | 有界导出：`Math.floor` 后夹紧 `[1,5000]`（`-5` → 1，`1e9` → 5000，`abc` → 500）；按 `created_at DESC, id DESC` 取前 N 行 |
| 其余筛选 | 同 timeline | — | `entity/action/operator/keyword/from/to/sensitive` |

响应：

- 响应头：`Content-Disposition: attachment; filename="audit-timeline-<ISO时间戳>.csv|json"`；`X-Audit-Export-Format`、`X-Audit-Export-Rows`（实际导出行数）、`X-Audit-Export-Total`（筛选后总数）、`X-Audit-Export-Limit`（夹紧后的上限）、`X-Audit-Export-Truncated`（`1` 表示 `total > rows`）。
- **CSV**：`text/csv; charset=utf-8`；以 UTF-8 BOM（`\uFEFF`）开头；行分隔 `CRLF`（`\r\n`），末行后同样带 CRLF；列顺序固定 `id, created_at, entity, entity_id, action, operator, sensitive, changes`（`sensitive` 为 `true|false`，`changes` 为遮蔽后的 JSON 文本，按 RFC 引号转义）；与前端 `auditTimeline.buildCsv(items)` 输出逐字节一致（可复算）。
- **JSON**：`application/json; charset=utf-8`；`{ read_only:true, source:"change_log", generated_at, format:"json", filters, total, exported, limit, truncated, fields[], items[] }`；`items[]` 与 timeline 同构（白名单字段 + 遮蔽后的 `changes`）。

## 4. 关键口径

1. **敏感操作规则**（前后端逐条一致，`SENSITIVE_ACTIONS = delete, rollback, restore, publish, import, rename_cascade, batch_update, action`）：
   - `entity = gm` 或 `entity = publish` → 敏感；
   - `entity = save` 且 `action ≠ backup` → 敏感（备份不算，恢复/导入/删除算）；
   - `entity = config` 且 `action = rollback` → 敏感（配置 `update` 不算）；
   - 其余按 `action ∈ SENSITIVE_ACTIONS` 判定；未知实体/动作按动作集合判定。
   - 后端 `isSensitiveOperation(entity, action)` 与 SQL 条件同口径，保证筛选/分页/聚合/导出与 `sensitive` 标记一致。
2. **敏感字段遮蔽**（前后端同口径）：`changes` 递归处理（深度上限 8，数组上限 200 项）；键名命中 `token|secret|password|passwd|pwd|authorization|cookie|session|credential|api_key|apikey|private_key|salt|signature`（大小写不敏感）→ 值替换为 `***`；字符串内联 `Bearer/Basic <凭据>`、`?token=/api_key=/secret=/key=` 查询参数、JWT、`sk-/pk-/ghp_/gho_/ghu_/glpat-/xox*` 前缀密钥同样遮蔽；其余字段原样保留。timeline / summary（本身不含 changes）/ export(csv/json) 均不出现原始令牌。
3. **字段白名单**：`ROW_FIELDS` 即返回字段全集，不透传 `change_log` 其他列；`fields` 只能收窄不能越界；`project_id` 永不返回。
4. **日期**：`created_at` 为 ISO 字符串（UTC，`nowIso()` 写入）；`YYYY-MM-DD` 起止按 `T00:00:00.000Z`～`T23:59:59.999Z` 比较；前端 `filterTimeline` 按字符串前 10 位比较（与 `Logs.vue` 一致，不做本地时区换算）。
5. **只读**：路由仅 `r.get(...)` 三处，仅 `SELECT change_log`；测试在全部查询前后对临时项目库逐表快照比对一致。
6. **与 `Logs.vue` 的关系**：`Logs.vue` 不变（原始日志表格）；`AuditTimeline.vue` 补充跨实体时间线、敏感标记与聚合、合规导出，二者互补不冲突。

## 5. dev-board 登记、测试与提交

- 开工：`PUT /api/plans/plan_b5c475c2-e617-42ee-9f46-e5511ed6cd74` → `in_progress`（`AB-PLAN-98`）。
- 脚本登记：`POST /api/scripts` → `script_d63b0148-1d57-4c3b-b794-1f4a62b84b28`（`type=integration`，`timeout=300`，`gate=none`，`command=node "E:/游戏/我的传奇管理台/asset-board/tests/audit_timeline.test.mjs"`，`client_request_id=ab-plan-98-cd-audit-timeline-script-v1`）。
- 计划关联：`POST /api/links` → `link_f09e943f-06c5-49b8-9e0b-8717f0538925`（`source_type=plan` → `plan_b5c475c2-e617-42ee-9f46-e5511ed6cd74`，`relation_type=verify`，`client_request_id=ab-plan-98-cd-audit-timeline-link-v1`）。
- `test_run`：`POST /api/test-runs/run/script_d63b0148-1d57-4c3b-b794-1f4a62b84b28`（body `plan_id=plan_b5c475c2-e617-42ee-9f46-e5511ed6cd74`）→ `run_06c7ee12-4f35-49b4-8450-50ca71948d58`，**status=passed，exit_code=0，耗时 932ms**（dev-board 日志 `.dev-board/logs/run_06c7ee12-4f35-49b4-8450-50ca71948d58.log`，本地直跑同结果 **通过 138 / 失败 0**，exit 0）。
- 复跑 `asset-board/tests/security_paging.test.mjs`（端口 5290，未改 `routes/assets.js`/`media.js`/`validate.js`/`saves.js`/`core/saveFile.js`）：**通过 55 / 失败 0**，exit 0，零回归。
- 计划闭环：`AB-PLAN-98` 经 `PUT /api/plans/plan_b5c475c2-e617-42ee-9f46-e5511ed6cd74` 置 `done`，checklist 4/4 勾选，`closure_gaps=[]`，`test_run_total=1 / test_passed_total=1`；`A204` 经 `PUT /api/acceptance/A204` 置「已验证（2026-12-30）」（`docs/验收清单.md` 该行由 dev-board 服务端回写，未纳入本会话提交以免混入并发会话改动）。
- 提交：commit message 内联带 `plan-98` / `AB-PLAN-98` / `AB-REQ-102` / `A204`；仅暂存本会话新增文件（上述 5 个路径，`git add <路径>`，未 `git add -A`）。主提交 `1e9146315806008ee60060c23cb5459845aa7a15`（`feat(audit): 会话 CD 操作审计时间线与合规导出视图（plan-98 / AB-PLAN-98 / AB-REQ-102 / A204）`，5 文件 +2304 行：`auditAnalytics.js`、`auditTimeline.js`、`AuditTimeline.vue`、`audit_timeline.test.mjs`、本交接）；本文件回填哈希的文档提交紧随其后。

## 6. 已知边界与注意事项

1. **未挂载前线上不可见**：CD 未改 `server/src/index.js`、`web/src/router.js`、`web/src/navigation.js`、`web/src/App.vue`；C/BH 按 §2 挂载路由与页面后才对外可见。
2. **默认导出上限 500 行 / 最大 5000 行**：超过 500 行的全量合规导出需显式 `limit`（最大 5000）；超出 `total` 时 `truncated=1`（JSON 同时带 `truncated:true`）。
3. **`keyword` 对 `changes` 的匹配是原始 JSON 文本 LIKE**：可命中被遮蔽字段的键名/值所在行，但响应与导出始终返回遮蔽后的 `changes`，不泄露令牌原文。
4. **测试端口 5218**：以独立 express 应用在进程内挂载路由模块（不经过 `index.js`），临时项目库直接通过 `core/db.js` 写入样本夹具；不占用 5280，也不影响真实注册库（`ASSETBOARD_DATA_DIR` 指向临时目录）。
