# asset-board · 素材（数据）管理台

> 设计文档：`../素材管理系统设计文档.md`（v1.3）｜ 目标项目：`E:/游戏/我的传奇`（`resources/data`）
> 定位：**本机优先、一项目一库、配置驱动、文件可回写**。`resources/data` 文件是运行期权威，DB 是管理/校验/编辑层。

## 当前进度（P0）

| P0 项 | 状态 |
|---|---|
| 项目登记 / 一项目一库（`<项目>/.asset-board/asset-board.db`） | ✅ |
| §4.1 建表：`category_def / asset / asset_relation / prob_table / prob_entry / config_def / config_item / config_history / change_log / media / publish_job / sync_*` | ✅ |
| 按 §4.3 清单导入（items / cards / quests / npcs / shops / skills / achievements / maps / monsters / treasure / divination / spawn；排除 sim / legacy；original 默认不导） | ✅ 1133 条 |
| 概率表导入（drops 11 + card_pools 8，195 条目） | ✅ |
| 配置项导入（balance 展开 + base_stat + 5 个 .tres） | ✅ 324 项 |
| 动态字段校验器（读 `schema_json`）+ 跨表校验（引用/概率/漂移/媒体） | ✅ |
| 素材索引 + **批量预览**（怪物 329 / NPC 15 序列帧，地图瓦片包 250，头像 232，道具图标 180，技能图标 109；`item/micon_*.png` 历史残留不计入） | ✅ 1115 条 |
| 本地快照（WAL checkpoint → 复制 → 轮转）+ 全表 JSON 导出/导入 | ✅ |
| 通用列表 / 详情 / 表单（网格与列表切换，schema 驱动） | ✅ |

## P1 已做（本次）

| 模块 | 内容 |
|---|---|
| A 传奇3 语义映射 | `core/mir3.js`：物品/装备（Idx/Name/StdMode/Shape/Weight/AC/AC2/DC/DC2/MC/MC2/SC/SC2/Need/NeedLevel/DuraMax/Quality…）与怪物（Name/HP/Exp/DC/DC2/AC/AC2/Race/…）映射到源 key；中文标签、分组、成对上下限、只读、枚举引用；源数据没有的传奇3字段显式列出（`unmapped`） |
| B 专用编辑器 | `ObjectEditor.vue`：分组折叠表单（常改组默认展开，只读字段单独归到「只读」）+ 成对输入（下限≤上限）+ 实时校验（范围/32 位上限/必填/重名查重）；预览在详情页头部，引用影响在详情页侧栏 |
| C 发布回写 | `POST /api/publish/diff` → `POST /api/publish`（备份 → 原子替换 → 哈希 → publish_job/change_log）→ `POST /api/publish/:id/rollback`；`.tres`（map/monster）拒绝写回并提示 |
| D 批量与筛选 | `POST /api/assets/batch`（set/mul/add）；`filter` / `range` 语义筛选（StdMode、NeedLevel、Lv/Exp/HP 区间）；名称搜索高亮 |
| E 引用与影响 | `GET /api/assets/:id/impact`（掉落表/商店/任务/刷怪）；改主键时 409 + 影响清单，`cascade=true` 级联更新引用 |
| F 预览联动 | 素材卡片「编辑属性」直达对应道具 / 怪物 / 地图详情；列表卡片带图标与关键数值（HP/Exp/DC） |
| H 配置项历史与回滚 | `GET /api/configs/:key/history`（config_history，导入记 v1 基线，首次保存自动补记基线）；`POST /api/configs/:key/rollback {version}` 生成新版本不丢历史；配置项页按 `value_type` 给数字 / 布尔 / 字符串 / JSON 编辑器，抽屉内看历史版本并一键回滚 |
| I 配置项发布回写 | `balance.json` / `base_stat.json` 纳入发布 diff（`category=config`，按 key 路径定位嵌套值）；发布写回文件并置 `published`，回滚同时恢复源文件与配置项值 |
| J 概率表编辑器 | 概率表页直接新增 / 修改 / 删除条目（概率、期望随权重实时重算），按物品 / 卡牌反查出现在哪些表，可跳转到物品详情 |
| K 通用编辑器增强 | 字符串数组（NPC 台词 `dialog_lines`、商店 `stock_template` 等）改为逐行编辑（增 / 删行），其余数组 / 对象仍为 JSON 文本域 |
| G 发布后回归钩子（§6.7） | 发布成功后异步跑 `python -B tools/sim/run_sim.py resources/data/sim/<场景>.json`：退出码 `0`→`passed`、`1`→`failed`、`2`（找不到 Godot 等环境错误）→`skipped` 不阻断、`124/125`→`failed`（超时）；场景按发布范围自动选（动到 drops/cards/shops → `town_smoke_chain`，只动 items/balance → `human_smoke`）；结果写 `publish_job.verify_status / verify_report / verify_cmd`；`POST /api/publish/:id/verify` 可重跑；发布页失败时红色横幅 + 一键回滚 |

## P2 已做（玩法模块与素材）

| 项 | 内容 |
|---|---|
| 删除引用拦截 | `DELETE /api/assets/:id` 被掉落表 / 商店 / 任务 / 刷怪 / 关系表引用时返回 **409 + 影响清单**，`?force=1` 才强制删除；道具 / 怪物 / 通用详情页头部有「删除」入口（拦截时弹出引用来源，可确认强制删除） |
| 任务链视图 | `GET /api/quests/chain`：按 `chapter` 分章，节点带前置 / 后续依赖 / 等级 / 目标数 / 奖励；`issues` 标出**断链**（前置不存在）与**循环**（前置成环）；页面 `#/quests/chain`（任务列表顶部「任务链视图」进入），问题任务红框标出，可点进任务详情 |
| 校验规则 | 跨表校验新增 `quest_chain_cycle`（error），断链沿用 `dangling_ref`（field=prerequisites） |
| 任务专用编辑器 | `mir3` 新增 `EDITORS.quest`：常改 基础 / 目标与奖励（目标表：kind / target_id / 数量 / 可选；奖励：金币 / 经验 / 物品列表），折叠 前置与条件 / 文本；文本字段多行输入 |
| 卡牌专用编辑器 | `mir3` 新增 `EDITORS.card`：常改 基础 / 效果（效果表：stat / base / 百分比 / 随等级），折叠 限制与来源 |
| 地图缩略图与热点 | 地图详情顶部「图集缩略图 + 热点示意」：左侧瓦片图集首图（`assets/maps/<pack>/atlases/00_000.png`），右侧按网格坐标画 SVG（玩家出生点、安全区、入口点、出入口、刷怪点、BOSS 祭坛，悬停看详情）；`/api/assets/:id` 的 `preview.kind = map_atlas` |
| 序列帧播放 | `GET /api/media/frames?path=` 返回当前动作全部帧 + 同 `strips/` 下其它动作；素材预览对话框支持动作切换（idle / walk / attack / death / hurt）、播放 / 暂停、逐帧、4/6/8/12 fps |

未做（后续分期）：MCP 工具（P1）、NPC 术语表校验、云同步（P3）、`.tres`（map/monster）写回（P3）。

NPC 条件台词子表（`dialogue_entries`：priority / text / conditions，含 min_level / quest_id / quest_status / flags_all / flags_none）已落地（AB-PLAN-16）：NPC 详情页专用子表编辑，写入与校验中心按游戏侧契约校验，引用图记录对任务的引用，发布写回 `npcs.json` 保留格式指纹。

## 信息架构（本次重构）

一级导航按**业务对象**划分，不再按数据分类平铺：

| 一级菜单 | 列表页 | 详情/编辑页 | 联动区块 |
|---|---|---|---|
| 道具 / 装备 | `#/items`：Idx / 名称 / StdMode / DC / NeedLevel / Looks / 价格，搜索 + StdMode + NeedLevel 区间，多选批量（set / mul / add） | `#/items/:id`：只显示道具字段，按 基础 / 需求 / 战斗 / 类型与外观 / 特殊 / 只读 分组，**基础·需求·战斗（常改）默认展开** | 「被引用」：掉落它的怪物（可点进怪物详情）、掉落表（可跳概率表）、商店、任务 |
| 怪物 | `#/monsters`：名称 / HP / AC / DC / Race / Exp / 类型 / 掉落表，搜索 + 精英 + HP/Exp 区间 | `#/monsters/:id`：只显示怪物字段，基础·战斗默认展开；`.tres` 暂不可发布有标注 | 「掉落清单」：按 `drop_table_id` 查表，条目支持新增 / 修改 / 删除；「被引用」列刷怪配置（可跳地图） |
| 素材 | `#/media`：批量预览（序列帧 / 瓦片 / 头像 / 道具图标），保持原能力 | — | 卡片「编辑属性 → 名称」按名称或 Idx 匹配后跳到 `/items/:id`、`/monsters/:id`、`/maps/:id` |
| 地图 / 刷怪 | `#/maps`：地图列表（瓦片包 / 大小 / 等级要求 / 安全区 / 刷怪区 / 怪种 / 怪物数）；tab「城镇刷怪密度」 | `#/maps/:id`：地图字段（基础默认展开）；刷怪概览（区域 / 怪种 / 等级 / 数量 / 上限，可筛、可跳怪物）；出入口（可跳目标地图） | — |
| 系统 | 发布回写 `/system/publish`、导入与备份（快照）`/system/import`、校验中心 `/system/validate`、概率表 `/system/prob`、配置项 `/system/configs`、分类与字段 `/system/categories`、变更日志 `/system/logs`、其他分类（任务 / NPC / 商店 / 卡牌 / 技能 / 成就 / 挖宝点 / 卜卦） | — | — |

- **路由**：列表页与详情页各有独立地址（hash 路由），浏览器前进 / 后退可用；详情页左侧菜单仍高亮所属一级菜单。
- **不跨分类拉平**：详情页只渲染当前 `category` 的字段；没有专用映射的分类（任务 / NPC / 商店 / 卡牌 / 技能 / 成就 / 挖宝点 / 卜卦 / 刷怪密度）走 `/catalog/:category` 与 `/catalog/:category/:id`，按 `schema_json` 自带的 `label` / `group` 分组（第一组默认展开），**不退回大页面**。
- **不改后端数据模型**：`category_def` / `schema_json` 结构未动；为列表页新增了只读的 `columns=` 投影参数、`/api/prob-tables/by-key/:key`、`/api/prob-tables/:id/entries`、`/api/prob-entries/:id`，发布 diff 支持掉落表（`drops.json`）。

## 发布后回归钩子（§6.7）

`core/regression.js`，系统配置在「系统 → 配置项 → 发布/回归」（导入时自动补齐默认值，存在则不覆盖）：

| 配置键 | 默认 | 说明 |
|---|---|---|
| `publish.regression.mode` | `smoke` | `off` 不跑；`smoke` 按范围选 1 个场景；`full` 跑 `resources/data/sim/*.json` 全部场景（跳过 watchdog/stall 演练场景） |
| `publish.regression.timeout_sec` | `600` | 超时 kill 进程树并判失败（退出码 124） |
| `publish.regression.scenarios` | `[]` | 非空时覆盖自动选择，如 `["town_smoke_chain","human_smoke"]` |
| `publish.regression.python` | `python` | 解释器 |
| `publish.regression.sim_root` | `tools/sim` | 相对项目根目录 |
| `publish.regression.runner` | `""` | 可选：自定义命令（空格拆分，`{scenario}` 替换为场景相对路径），用于本机没有 python 或测试桩 |

- 触发：`POST /api/publish` 成功后 `setImmediate` 异步启动，`verify_status` 先写 `running`，结束后写终态；不阻塞发布响应。
- 降级：本机没有 Godot（`run_sim.py` 退出码 2）或找不到 `tools/sim/run_sim.py` / 场景文件 / 解释器 → `skipped`，在 `verify_report.reason` 说明，不阻断发布。
- 结果：`publish_job.verify_status / verify_report（JSON：exit_code、scenarios、duration_ms、report_path、stdout_tail、reason）/ verify_cmd`；`GET /api/publish/jobs` 每条带解析好的 `verify` 对象。
- 重跑：`POST /api/publish/:id/verify`（body 可带 `scenarios` 覆盖本次场景），返回终态结果。
- 前端：发布记录表「回归」列显示 passed / failed / running / skipped；最近一次已发布但回归失败时顶部红色横幅，提供「一键回滚」「重跑回归」；展开行看命令、场景、退出码、耗时、报告路径与 stdout 尾部。
- 本机实测：无 Godot 时 `run_sim.py` 立即退出 2 → `skipped`（原因「环境错误（找不到 Godot / 场景缺失），已降级为 skipped」）；测试用 node 桩验证了 0/1/2/超时四种退出码路径。

## 启动

**一键启用**：在项目根目录双击 `start.bat`（`../start.bat`）。脚本会依次：检查 Node ≥ 22.5 与 npm → 缺依赖自动 `npm install` → 缺 `web/dist` 自动构建 → 结束占用 5280 的旧进程 → 启动并等待健康检查通过。

手动启动：

```bash
# 1) 安装依赖（只需一次）
cd server && npm install
cd ../web && npm install && npm run build

# 2) 启动（后端 5280，同时托管已构建前端）
cd .. && node start-all.mjs
# 开发模式（前端热更新 5281）：
node start-all.mjs --dev
```

打开 http://127.0.0.1:5280 。

首次使用：`POST /api/projects` 登记项目（`{name, path}`）→ 页面「导入与备份」点「导入全部源」。

## 测试

```bash
cd asset-board
node tests/run_all.mjs        # 132 项全链路断言（健康/登记/导入/列表/增删改/校验/概率/配置/备份/导出/媒体/语义映射/发布回写/引用/掉落清单/发布后回归/配置历史与回写/反查/删除拦截/任务链/任务与卡牌编辑器/地图热点/序列帧）
```

## 目录

```
asset-board/
├── server/src/
│   ├── core/   db.js（§4.1 表） fieldValidator.js（动态字段校验） crossValidators.js（跨表/漂移/缺口） regression.js（发布后回归钩子）
│   │           schemaGen.js（从真实数据推断 field_def + 枚举 distinct） tres.js（.tres 解析）
│   │           backup.js  mediaIndex.js  importers/index.js（12 个分类适配器）
│   ├── routes/ project / categories / assets / prob / probEntries / quests / configs / validate / import / backup / media / publish
│   └── index.js
├── web/        Vue3 + Element Plus
│   ├── views/  ItemList ItemDetail / MonsterList MonsterDetail / MapList MapDetail / Media / QuestChain / CatalogList CatalogDetail /
│   │           Overview / Publish / ImportBackup / Validate / Prob / Configs / Categories / Logs
│   └── components/ ObjectEditor（分组折叠编辑 + 结构化子编辑器） RefPanel（被引用） DropList（掉落清单） DeleteAsset（删除拦截）
├── tests/run_all.mjs
└── start-all.mjs / start.bat
```

## 关键约定

- **数据不进 git**：注册库 `server/data/registry.db`、项目库 `<项目>/.asset-board/` 均已在 `.gitignore`。
- **枚举从真实数据生成**：`category_def.schema_json` 的 `options` 由导入时 `distinct` 得到（如 `item_type` 17 种）。
- **校验口径**：读路径宽松（warn）、写路径严格（error）；未知字段写路径拒绝。
- **引用解析**：任务 `kill` 目标按地图 `spawn_regions` 的 `kind` 解析；商店/掉落的 `original_<N>` 按 `item.original_item_id` 解析；`gold` 视为货币。
