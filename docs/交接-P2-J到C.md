# 交接 · P2 追加会话 J → 会话 C（AB-PLAN-28：总览与运营工具页增强）

> 写入者：会话 J（只写 `web/src/views/{Overview,Gm,Prob,Saves,Configs,Categories}.vue`、`tests/ops_pages.test.mjs`、本文件）。
> 契约来源：`docs/并行开发分工-追加两会话-任务域与运营工具-2026-12-30.md` §3 J-1～J-5、§5（A134 / AB-REQ-32 / AB-PLAN-28）。
> 更新时间：2026-12-30。

## 1. J-1～J-5 交付状态

| 任务 | 状态 | 文件 | 说明 |
|---|---|---|---|
| J-1 总览 `Overview.vue` | **完成** | `asset-board/web/src/views/Overview.vue` | 指标卡：分类总数/已导入/缺失、道具总量与 runtime/merged/demo 分布、怪物/套装/地图/NPC、校验 error 与 missing_media、领域缺图合计、道具缺口（no_icon/no_price/no_drop_source/no_quest_reward）；全部来自 `/api/domain/*`、`/api/import/status`、`/api/validate`、`/api/validate/gaps`、`/api/publish/jobs`；单接口失败显示「—」+ 失败清单与重试，不编造数字；含最近导入/发布记录与快捷入口 |
| J-2 GM `Gm.vue` | **完成** | `asset-board/web/src/views/Gm.vue` | 15 个已批准核心动作按「角色 / 道具装备 / 刷怪 / 撤销回滚」分组（其余既有已批准动作保留在「时间与成长 / 只读查询」）；`validateActionArgs` 做必填/int 整数/string 非空/bool 前端校验（非法参数不调用 `/gm/action`）；每个参数提供示例；本次会话动作历史（localStorage 持久化）+ 桥接历史 + 最近结果详情；未连通提示给出排查步骤；未改后端白名单与令牌 |
| J-3 概率表 `Prob.vue` | **完成** | `asset-board/web/src/views/Prob.vue` | 条目权重条 + 百分比（优先 `probability`/`prob` 整池归一字段，缺失回退 weight/total）；`cond` 区间友好展示（`Lv min–max` / 职业）；表间搜索（table_key/name/kind）；当前表 CSV 前端 Blob 导出（含百分比与 cond 区间）；保留新增/修改/删除/反查与 `?table=` 深链；不改后端概率计算 |
| J-4 存档/配置/分类 | **完成** | `asset-board/web/src/views/Saves.vue`、`Configs.vue`、`Categories.vue` | Saves：备份前确认含当前档摘要与最近备份大小差，恢复前展示差异摘要（备份带 summary 时字段级对比；接口无备份内摘要时明确说明不伪造）并二次确认，导入增加确认；Configs：全量拉取后按组下拉 + 关键词本地筛选（分组选项不丢失），新增「只读预览」弹窗与只读提示，保留草稿保存/历史/回滚；Categories：合并 `/api/categories` + `/api/import/status` + 各分类 editor `read_only` 口径，展示 33 分类/source_glob/资产数/已导入/缺失/只读，支持状态与只看只读筛选、缺失告警 |
| J-5 测试与交接 | **完成** | `asset-board/tests/ops_pages.test.mjs`、`docs/交接-P2-J到C.md` | 不占端口：6 页源码接线 + `<pure-helpers>` 纯函数断言（总览指标/空值占位、GM 15 动作分组与参数校验、pool_boss 10/10/15/25/15/15/10%、CSV、存档差异摘要、配置筛选、33 分类覆盖与只读）；脚本登记并关联 AB-PLAN-28；`npm run build` exit 0 |

### 关键口径

- **总览无硬编码**：所有数字经 `buildOverviewMetrics` 从接口响应汇总；接口缺失时保持 `null` 并显示「—」，页面顶部列出失败端点。
- **GM 15 动作**：`set_level / set_xp_current / set_xp_total / set_gold / add_gold / set_capacity / teleport / unstuck（角色）`、`give_item / equip_item / list_items（道具装备）`、`spawn_monsters / clear_enemies（刷怪）`、`undo / rollback（撤销回滚）`；其它 14 个已批准动作仍在「时间与成长 / 只读查询」分组，全部 29 个可触达。
- **概率**：`pool_boss` 7 条权重 10/10/15/25/15/15/10、`probability` 0.1/0.1/0.15/0.25/0.15/0.15/0.1 → 页面显示 10%/10%/15%/25%/15%/15%/10%。
- **存档差异**：`/api/saves/backups/:file` 当前只返回 `dir/size/mtime`，不返回备份内 JSON 摘要；`diffSaveSummary` 在无 `summary` 时只比较大小/时间并显式说明，不伪造等级/金币差异；若后续后端在备份列表增加 `summary` 字段，前端会自动做字段级对比。
- **分类只读**：逐分类调用既有 `/api/categories/:key/editor` 的 `read_only` / `read_only_reason`，不在前端硬编码只读清单；同时兼容旧服务返回 `schema_json` 字符串。

## 2. 红线自查

- 未修改 `server/**`、`web/src/router.js`、`web/src/navigation.js`、`web/src/App.vue`、`tests/run_all.mjs`、`docs/文件权威源归属.md`、`docs/需求台账.md`。
- 未新增后端接口，未改 GM 白名单/令牌；写操作仍走既有 GM 动作下发、存档备份/恢复/导入确认与配置保存/回滚接口。
- 未重启 5280 活服务；未修改 dev-board 库文件（只走 API）。

## 3. 交接给 C 的观察 / 建议（均未自行改动）

1. **5280 旧进程**：当前活服务仍是改动前进程，`/api/domain/*` 返回 404、`/api/import/status` 仍为 28 分类、`/api/categories` 的 schema 为原始 `schema_json` 字符串；本期前端已兼容 `schema_json`，C 集成重启 5280 后 `/api/domain/*` 与 33 分类即生效，总览失败占位会消失。
2. **存档备份摘要**：建议后续在 `listSaveBackups` 返回项增加备份内摘要（level/gold/map_id 等），Saves 页已有 `backup.summary` 兼容分支，可直接升级为完整字段级 diff；本期不碰后端。
3. **GM 历史**：桥接侧 `/api/gm/history` 仅在已连接时有数据；页面已加本次会话本地历史（localStorage）与管理台 `change_log` 留痕（后端既有），未新增接口。
4. **概率接口路径**：页面按现有挂载调用 `/api/prob-tables/*`（不是 `/api/prob`），如 C 后续改挂载路径需同步调整 `Prob.vue`。

## 4. `run_all.mjs` 断言清单（仅 C 可写，建议 Y 段并入）

- **Overview**：
  - 源码调用 `/api/import/status`、`/api/validate`、`/api/validate/gaps`、`/api/domain/{items,monsters,sets,maps,npcs}`、`/api/publish/jobs`；
  - `buildOverviewMetrics` 对 33 分类 / 道具 1671（runtime 1374 / merged 225 / demo 72）/ 怪物 411 / 套装 144 / 地图 234 / NPC 47 / error 4 / missing_media 51 的 fixture 输出一致；空输入全部 `null` 且 `fmtMetric(null)==='—'`；
  - 页面无领域假数硬编码，含失败占位与快捷入口。
- **GM**：
  - 15 个核心动作字符串全在 `Gm.vue` 中，分组名含 `角色 / 道具装备 / 刷怪 / 撤销回滚`，`v-for="a in g.actions"`、`api('/gm/action'`、`runAction` 保留；
  - `validateActionArgs`：必填缺失、int 非整数/非数字、string 空白均被拦截；合法参数转数字/布尔且可选缺失不产生 NaN；
  - 未改 `ALLOWED_ACTIONS` 白名单；`gm_bridge.test.mjs` 回归通过。
- **Prob**：
  - `entryPercents` 对 `pool_boss` 权重 [10,10,15,25,15,15,10] / probability 0.1… 输出 [10,10,15,25,15,15,10]；`formatPercent` 输出 `10%`；
  - `formatCond` 输出 `Lv 20–70`、含职业过滤；`filterTables` 按 table_key/name/kind 命中；`entriesToCsv` 表头 11 列、7 行数据、含 `10%`/`25%`/`Lv 30–90`、正确转义；
  - 源码含 `weight-bar`/`weight-fill`、`new Blob(`，不改后端概率计算。
- **Saves**：
  - `diffSaveSummary`：备份带 `summary` 时 level/gold 判定 changed、map_id 相同判定 false；无 summary 时仅 size/time 两项且不出现 level；
  - `buildRestoreConfirmText` 含差异摘要、「自动备份」、「确认恢复」；无 summary 时含「未返回备份内字段摘要」「不伪造」；`buildBackupConfirmText` 含最近备份大小差/首次备份；
  - 保留 `/saves`、`/backup`、`/restore`、`ElMessageBox.confirm`、导入/导出/删除入口。
- **Configs**：
  - `filterConfigs` 组前缀 + 关键词组合筛选；`groupOptionsOf` 计数排序；`isWritable` 为 `row.writable === true`、`sourceTag` 区分 TRES/JSON；
  - 源码含 `groupOptions`、`只读预览`、`previewOpen`、`/configs?limit=500`，保留历史/回滚。
- **Categories**：
  - `parseSchema` 兼容数组与 `schema_json` 字符串；`mergeCategoryStatus` 合并 33 分类的 source_glob/asset_count/imported/read_only；
  - `summarizeCategories` 输出 33/32/缺失 1/只读 1；`filterCategories` 支持已导入/缺失/只看只读/关键词；
  - 源码调用 `/api/categories`、`/api/import/status`、`/api/categories/:key/editor`，含只读标记与缺失告警。
- **页面接线**：6 页均存在；`docs/交接-P2-J到C.md` 存在且含 `AB-PLAN-28` 与断言清单。

## 5. dev-board 登记与测试记录

- 计划：`AB-PLAN-28`（`plan_99e24540-a674-4ced-8956-7345c71dc567`），开工已置 `in_progress`，测试通过后置 `done`。
- 测试脚本：`asset-board/tests/ops_pages.test.mjs`（命令 `node "E:/游戏/我的传奇管理台/asset-board/tests/ops_pages.test.mjs"`，不占端口）。
- 脚本登记：`script_ac201c56-deb8-42dd-bc74-965a4ca0b9c9`（`type=integration`，`gate=none`，`timeout=120`，`client_request_id=ab-plan-28-ops-pages-script`）。
- 关联计划：`link_c5ff3f52-b61d-4cda-a7df-8fc519c468fe` → `plan_99e24540-a674-4ced-8956-7345c71dc567`（`relation_type=verify`，`client_request_id=ab-plan-28-ops-pages-link`）。
- dev-board 触发测试记录：`run_5d8d2ff7-4803-4ba6-8724-5c1dc0e6168b` — **status=passed，exit_code=0，63 通过 / 0 失败，耗时 0.2s**（stdout 72 行，日志 `.dev-board/logs/run_5d8d2ff7-4803-4ba6-8724-5c1dc0e6168b.log`）。
- 本地直接运行 `node asset-board/tests/ops_pages.test.mjs`：63 通过 / 0 失败；`node asset-board/tests/gm_bridge.test.mjs`：17 通过 / 0 失败；`node asset-board/tests/ui_cards.test.mjs`：110 通过 / 0 失败；`cd asset-board/web && npm run build` exit 0（vite 6.4.6，1715 modules transformed，built in 4.86s）。
- 未重启 5280 活服务；只读核对了 5280 当前 `/api/validate`（4 error / 51 missing_media）、`/api/prob-tables`（pool_boss 7 条 0.1/0.1/0.15/0.25/0.15/0.15/0.1）、`/api/configs`（total 330）、`/api/saves`（10 个存档）、`/api/import/status`（旧进程 28 分类）与 `/api/domain/*`（旧进程 404，重启 C 集成后生效）。
