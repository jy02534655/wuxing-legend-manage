# 交接 · P2 纵深补齐会话 T → 会话 C（AB-PLAN-38：GM 动作参数只读 schema 与审计留痕导出）

> 写入者：会话 T（独占写 `asset-board/server/src/routes/gm.js`、`asset-board/tests/gm_audit.test.mjs`、本文件）。
> 契约来源：`docs/并行开发分工-纵深补齐四会话-2026-12-30.md` §0/§4/§5/§6、`docs/交接-P2-J到C.md` §3、`docs/交接-P2-K到C.md` 分页统一口径（AB-035）、`docs/需求台账.md` AB-REQ-42、`docs/验收清单.md` A144。
> 更新时间：2026-12-30。

## 1. T-1～T-3 交付状态

| 任务 | 状态 | 文件 | 说明 |
|---|---|---|---|
| T-1 只读动作 schema | **完成** | `asset-board/server/src/routes/gm.js` | 新增 `GET /api/gm/schema`：动作集合严格按 `ALLOWED_ACTIONS` 迭代派生（29 个），每个动作含 `type / label / group / desc / readonly / required / arg_types / args / example`；参数契约（`kind` int/string/bool、`required`、`example`、`default`）与 `Gm.vue` 的 `ACTIONS` 和 `validateActionArgs` 同口径；不新增或放宽任何白名单动作；鉴权与回环桥接策略未改 |
| T-2 审计留痕查询/导出 | **完成** | `asset-board/server/src/routes/gm.js` | 新增 `GET /api/gm/audit`：只读查 `change_log` 中 `entity='gm'` 的记录，支持 `action`（匹配 `entity_id` 或 `action`）/`from`/`to`（`YYYY-MM-DD` 或 ISO 时间，含端点）/`limit`/`page`/`format=csv`；分页与 AB-035 同口径；响应含 `source:'local_change_log'` 与 `bridge.{available,message,label,history_count}`，桥接不可达时 `bridge.label/message` 与 `warning` 明确含「桥接历史不可用」，仍只返回本地留痕、不伪造远端记录 |
| T-3 回归与交接 | **完成** | `asset-board/tests/gm_audit.test.mjs`、本文件 | 端口 5281、临时项目隔离；65 通过 / 0 失败；`tests/gm_bridge.test.mjs` 回归 17 通过 / 0 失败；脚本已登记并关联 AB-PLAN-38，经 dev-board 触发 `test_run passed` |

### 接口口径摘要

- **`GET /api/gm/schema`**（需要项目上下文，沿用 `withProjectAsync`；受 `ASSETBOARD_TOKEN` 全局鉴权保护）
  - 响应 `data`：`{ count: 29, allowed_actions: [...], actions: [...], groups: [{name, hint, actions:[type...]}], validation: { rules, note } }`。
  - 每个 action：`required`（必填参数名数组）、`arg_types`（参数名→`int|string|bool`）、`args`（含 `name/kind/type/required/label/default?/example/example_value?`）、`example`（机器可用示例对象）、`group`（用途分组：角色 / 道具装备 / 刷怪 / 撤销回滚 / 时间与成长 / 只读查询）。
  - 契约表 `ACTION_CONTRACTS` 仅提供元数据；响应只遍历 `ALLOWED_ACTIONS`，契约表中多余键不会出现，白名单不会被扩大。
- **`GET /api/gm/audit`**（受全局鉴权保护）
  - 查询参数：`action`（精确匹配 GM 动作 type）、`from`/`to`（日期或 ISO 时间，含端点；非法返回 400 而非 500）、`limit`、`page`、`format=csv`。
  - 分页（与 AB-035 一致）：原始值为数组取末值；空/缺省/非有限（`abc`/`Infinity`）回退默认 `limit=50`、`page=1`；有限值先 `Math.floor` 再夹紧：`limit ∈ [1,500]`、`page ≥ 1`；始终 `LIMIT/OFFSET` 参数化查询，默认即分页（`paginated:true`），`limit=-5` 只返回 1 条、不拉全量、无 SQLite `datatype mismatch`。
  - JSON 响应 `data`：`{ source, bridge, warning, filters, total, limit, page, paginated, has_more, items }`；`items[]` 含 `id/time/created_at/action/action_kind/operator/args/changes`。
  - CSV（`format=csv`）：`text/csv; charset=utf-8`，表头 `id,time,action,action_kind,operator,args,changes`，行数与同参数 JSON 的 `items` 一致（同样遵守筛选与分页），附加响应头 `X-GM-Audit-Bridge: available|unavailable`。
  - 桥接状态：每次查询探测 `GET /gm/history`（不落库、不伪造）；不可达时返回 200 + 本地留痕，`bridge.available=false`、`bridge.label='桥接历史不可用'`、`warning` 含「桥接历史不可用」。

## 2. 红线自查

- 仅修改独占写路径 `asset-board/server/src/routes/gm.js`、新增 `asset-board/tests/gm_audit.test.mjs`、新增本文件；未改 `Gm.vue`、未改 `tests/run_all.mjs`、未改 `ALLOWED_ACTIONS` 内容、未改鉴权中间件与回环桥接策略、未改 `index.js`。
- 未重启 5280 活服务；未写真实游戏仓（测试全部在 `os.tmpdir()` 临时项目）。
- 未改 dev-board 库文件，只走 HTTP API 登记/关联/触发。

## 3. 给 C 的集成说明

1. **路由挂载**：`index.js` 已挂载 `app.use('/api/gm', gmRoutes)`，新增的 `/schema`、`/audit` 随既有挂载生效，无需改 `index.js`；`/health`、`/state`、`/history`、`/action` 行为不变。
2. **鉴权**：两个新接口均走既有全局 `ASSETBOARD_TOKEN` 鉴权（未鉴权返回 401）；未配置令牌的本机默认模式与既有路由一致。
3. **审计分页语义**：与 assets/media/validate 不同，`/audit` 始终分页（默认 `limit=50`），避免审计表拉全量；`paginated` 固定为 `true`。前端若需要全量可传 `limit=500` 翻页。
4. **桥接探测延迟**：`/audit` 每次会探测桥接 `/gm/history`；桥接不可达时受 `ASSETBOARD_GM_TIMEOUT_MS`（默认 5000ms）约束。测试环境可调小该值。
5. **前端未改**：`Gm.vue` 仍按 J 定稿使用 `/gm/health`、`/gm/state`、`/gm/history`、`/gm/action`；若后续页面要接 schema/审计，可直接调用上述只读接口。

## 4. `run_all.mjs` 建议断言（仅 C 可写）

- `GET /api/gm/schema`：`data.count === 29`，动作集合与源码 `ALLOWED_ACTIONS` 完全一致；每个动作含 `required` / `arg_types` / `example` / `group`；`set_level.arg_types.level === 'int'`、`teleport.arg_types.ignore_level === 'bool'`；与 `Gm.vue` 的 `ACTIONS` 动作集合一致。
- `GET /api/gm/audit`：未鉴权 401；默认 `limit=50`、`page=1`；`limit=-5 → 1`、`0 → 1`、`2.5 → 2`、`abc/Infinity → 50`、`99999/1e9 → 500`；`page=-1/1.5/abc → 1`；非法分页不 500 且不含 `datatype mismatch`；`action`/`from`/`to` 筛选生效；`format=csv` 表头 7 列且数据行数等于同参数 JSON `items.length`。
- 桥接不可达：`/api/gm/audit` 仍 200，`data.source==='local_change_log'`，`data.bridge.available===false` 且 `data.bridge.message` 含「桥接历史不可用」；`/api/gm/action` 仍返回 503；`/api/gm/state` 仍 503。
- 回归：`tests/gm_bridge.test.mjs` 17 条断言（health/state/action/白名单拦截/change_log 留痕/不可达 503）保持通过。

## 5. dev-board 登记与测试记录

- 计划：`AB-PLAN-38`（`plan_99f14a3d-5ad4-44ff-a78c-a27cd056bcc3`），开工已置 `in_progress`，测试通过后置 `done`。
- 测试脚本：`asset-board/tests/gm_audit.test.mjs`（命令 `node "E:/游戏/我的传奇管理台/asset-board/tests/gm_audit.test.mjs"`，端口 5281，临时项目隔离）。
- 脚本登记：`script_d40a1164-3a95-41f7-b769-ec47d7ff591a`（`type=integration`，`gate=none`，`timeout=300`，`client_request_id=ab-plan-38-gm-audit-script`）。
- 关联计划：`link_f54bc2fb-ed20-4101-9e42-41c2abde36ae` → `plan_99f14a3d-5ad4-44ff-a78c-a27cd056bcc3`（`relation_type=verify`，`client_request_id=ab-plan-38-gm-audit-link`）。
- dev-board 触发测试记录：`run_d49b8551-8b45-4ace-a302-02b660127c4a` — **status=passed，exit_code=0，65 通过 / 0 失败，耗时 1.6s**（stdout 67 行，日志 `.dev-board/logs/run_d49b8551-8b45-4ace-a302-02b660127c4a.log`）。
- 本地直接运行 `node asset-board/tests/gm_audit.test.mjs`：65 通过 / 0 失败（exit 0）；回归 `node asset-board/tests/gm_bridge.test.mjs`：17 通过 / 0 失败（exit 0）。
- 提交：`f0b857c`（`plan-38: GM 动作只读 schema 与审计留痕查询/CSV 导出（T）`；仅含本会话三个独占路径）。
