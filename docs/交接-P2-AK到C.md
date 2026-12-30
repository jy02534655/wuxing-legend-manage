# 交接 · P2 交付收口会话 AK → 会话 C（AB-PLAN-55：用户手册与链接自动校验）

> 写入者：会话 AK（独占写 `docs/管理台使用手册-2026-12-30.md`、`asset-board/tests/manual_links.test.mjs`、本文件；以及 dev-board 登记 / test_run）
> 契约来源：`docs/并行开发分工-交付收口四会话-2026-12-30.md` §0/§1/§5/§6、`docs/验收清单.md` A161（需求 `AB-REQ-59` / 计划 `AB-PLAN-55`）
> 依据：`docs/需求评审稿-管理台卡片化与领域细化-2026-12-30.md` §1 R1–R10、`web/src/router.js`、`web/src/navigation.js`、`asset-board/server/src/index.js` 与 `routes/*.js`
> 更新时间：2026-12-30
> **未改动**：业务源码（`server/**`、`web/src/**`）、`tests/run_all.mjs`、`docs/需求台账.md`、`docs/文件权威源归属.md`、`docs/验收清单.md`、dev-board 库文件，未重启 5280，真实游戏仓零写入，未新增依赖。

## 1. 交付内容

| 任务 | 状态 | 文件 / 证据 |
|---|---|---|
| AK-1 用户视角手册 | **完成** | `docs/管理台使用手册-2026-12-30.md`（9 固定一级 + 系统分组 + 更多分类；道具/药品/八面图近似、怪物与掉落双路径、地图真缩略图与热点、任务连线图/三段台词/新增任务、NPC 卡片与位置网格/条件台词、素材覆盖度与只看缺图、全局搜索与快捷键、大弹窗与两步发布、11 个只读分类与原因、发布记录/回滚/回归、存档恢复白名单与 GM 白名单） |
| AK-2 链接自检脚本 | **完成**（本地 24 通过 / 0 失败，exit 0） | `asset-board/tests/manual_links.test.mjs`（端口 5263，纯源码解析不绑定端口；手册全部前端路由 / `/api` 端点 / 菜单文案 / 按钮名 / 快捷键 / 负向断言逐项比对） |
| AK-3 交接与登记 | **完成** | 本文件 + dev-board 脚本登记 / 关联 / `test_run passed` |

### 手册口径纪律

- 去「原版 / 非原版」用户概念：菜单只按业务对象组织；旧地址 `/original-items` / `/original-monsters` / `/shops` 由 `router.js` 重定向。
- 缺图显式占位 +「缺图」标签（`data-missing=1` + 原因），不冒充有图；加载失败只回落占位。
- 两步发布红线：`PUT /api/assets/:id` / `PUT /api/configs/:key` 只写草稿 → `/system/publish` 核对 diff 二次确认 → `POST /api/publish`（含 diff / 事务 / 回归钩子）；不直接发布。
- 只读分类按 `GET /api/categories` 的 `read_only` / `read_only_reason` 字段动态判定（缺失回退 `/api/categories/:key/editor`），不硬编码清单；手册列出当前 `publisher.js` 实测 11 个分类与原因口径。
- **未承诺未实现能力**：纸娃娃按 `variants` 偏移近似预览、无错位自动检测；`AB-032`（游戏侧跨仓）未宣称已修复；不承诺「错位自动检测」等能力。

## 2. dev-board 登记与测试记录

### 脚本登记（`POST /api/scripts`）与计划关联（`POST /api/links`）

| 项 | 值 |
|---|---|
| 计划 | `AB-PLAN-55` / `plan_d883a46c-cf60-42aa-9f9c-614e21bd077e` |
| 脚本 | `asset-board/tests/manual_links.test.mjs`（端口 5263） |
| 命令 | `node "E:/游戏/我的传奇管理台/asset-board/tests/manual_links.test.mjs"` |
| 登记 / 关联 / test_run | `script_ce88fd41-cfca-43c2-9521-d9e3f19133d2` / `link_ece52d0f-6552-4ef7-aeea-d517e02480f5` / `run_5c7b9e24-9a19-43ca-8311-51dc88933175` |

### test_run 汇总

> 触发前已查 dev-board `GET /api/health` 与 `GET /api/test-runs?status=running/queued`，如实记录排队 / 跳过 / 等待。

| 脚本 | run_id | 状态 | exit_code | 说明 |
|---|---|---|---|---|
| `manual_links.test.mjs` | `run_5c7b9e24-9a19-43ca-8311-51dc88933175` | **passed** | 0 | 本地 24 通过 / 0 失败；触发前 `running=0, queued=0`，无排队 / 跳过 |

## 3. 依赖 C（`AB-PLAN-19`）集成后复核项

手册按「真实功能 + 已知上线形态」撰写，以下能力已由各会话交付代码或接口，但需 C 完成集成并在 5280 重启后复核挂载与文案：

1. **33 分类与更多分类动态区**：C 集成 R 层 33 分类后，复核 `/api/categories` 返回 33 条、`App.vue` 侧边栏「更多分类」计数与 `buildMoreCategories()` 合并「成就」入口一致；`GET /api/categories` 若补上 `read_only` / `read_only_reason`，前端自动优先使用（M 段口径）。
2. **待发布计数徽标（`PendingBadge.vue`）**：会话 AH（AB-PLAN-52）交付组件与 `/api/publish/pending-count` 轻量/精确端点；需 C 在侧边栏「发布回写」挂载后复核 `count>0` 显示「待发布 N」、失败静默降级为 0，与手册 §1.2 / §9.3 一致。
3. **快捷键与帮助浮层（`ShortcutOverlay.vue` / `lib/shortcuts.js`）**：会话 AJ（AB-PLAN-54）交付纯函数与浮层；当前 `App.vue` 尚未挂载监听与浮层，需 C 挂载后复核 `Ctrl/⌘+K`、`Shift+?` / `F1`、`Esc`（大弹窗优先）、`Alt+←/→`、`v` 与手册 §1.5 一致，且不绕过两步发布。
4. **`/search` 静态路由**：当前 `App.vue` 以条件回退注册 `/search`；C 在 `router.js` 补静态路由后 `App.vue` 自动跳过，复核 `GET /api/search` 与手册 §1.4 一致。
5. **纸娃娃 / 角色模型八面图预览与真缩略图**：会话 C（纸娃娃）与 D（地图真缩略图）集成后，复核手册 §2.3 / §4 的「近似预览、不做错位自动检测」「真缩略图、图集首图缺失显示占位」口径与实际页面一致。
6. **常用向导（`/catalog/:category/:id` 的「常用向导」）**：会话 AG（AB-PLAN-51）已接入 `CatalogDetail.vue`；复核只读分类隐藏入口、三条向导只写草稿并引导 `/system/publish?asset=<id>`。
7. **只读分类原因与后端 blocked 口径一致**：复核 `GET /api/categories/:key/editor` 的 `read_only_reason` 与手册 §9.2 的 11 个分类摘要一致；若后续开放某分类写回，需同步更新手册表格与 `manual_links.test.mjs` 负向断言。

## 4. 给会话 C 的 `run_all.mjs` 建议断言（可追加，不阻塞集成）

1. `docs/管理台使用手册-2026-12-30.md` 存在且涵盖 9 固定一级 + 系统分组 + 更多分类去「原版」概念。
2. `asset-board/tests/manual_links.test.mjs` 全绿（前端路由、后端 `/api` 端点、菜单与按钮名逐项核对）。
3. 手册不承诺「错位自动检测」「AB-032 已修复」，并写明「显式占位，不冒充」与两步发布红线。

## 5. 提交

- 计划 `AB-PLAN-55`（`plan_d883a46c-cf60-42aa-9f9c-614e21bd077e`）：开工置 `in_progress`，交付完成后置 `done`。
- 提交：`ee83d4b`（plan-55，3 文件 +507，message 带 `plan-55`）；只 `git add docs/管理台使用手册-2026-12-30.md asset-board/tests/manual_links.test.mjs docs/交接-P2-AK到C.md`。
