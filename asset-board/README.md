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
| 素材索引 + **批量预览**（怪物 333 / NPC 15 / 玩家 3 序列帧，地图瓦片包 251，头像） | ✅ 826 条 |
| 本地快照（WAL checkpoint → 复制 → 轮转）+ 全表 JSON 导出/导入 | ✅ |
| 通用列表 / 详情 / 表单（网格与列表切换，schema 驱动） | ✅ |

未做（后续分期）：发布回写（P1）、发布后回归钩子（P1）、MCP（P1）、专用编辑器（P2）、云同步（P3）。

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
node tests/run_all.mjs        # 49 项全链路断言（健康/登记/导入/列表/增删改/校验/概率/配置/备份/导出/媒体）
```

## 目录

```
asset-board/
├── server/src/
│   ├── core/   db.js（§4.1 表） fieldValidator.js（动态字段校验） crossValidators.js（跨表/漂移/缺口）
│   │           schemaGen.js（从真实数据推断 field_def + 枚举 distinct） tres.js（.tres 解析）
│   │           backup.js  mediaIndex.js  importers/index.js（12 个分类适配器）
│   ├── routes/ project / categories / assets / prob / configs / validate / import / backup / media
│   └── index.js
├── web/        Vue3 + Element Plus（总览 / 素材库 / 批量预览 / 概率表 / 配置项 / 校验中心 / 导入与备份 / 分类与字段）
├── tests/run_all.mjs
└── start-all.mjs / start.bat
```

## 关键约定

- **数据不进 git**：注册库 `server/data/registry.db`、项目库 `<项目>/.asset-board/` 均已在 `.gitignore`。
- **枚举从真实数据生成**：`category_def.schema_json` 的 `options` 由导入时 `distinct` 得到（如 `item_type` 17 种）。
- **校验口径**：读路径宽松（warn）、写路径严格（error）；未知字段写路径拒绝。
- **引用解析**：任务 `kill` 目标按地图 `spawn_regions` 的 `kind` 解析；商店/掉落的 `original_<N>` 按 `item.original_item_id` 解析；`gold` 视为货币。
