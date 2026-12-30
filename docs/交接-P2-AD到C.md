# 交接 · P2 易用性终局会话 AD → 会话 C（AB-PLAN-48：全局参数 330 条业务分组与中文说明）

> 写入者：会话 AD（独占写 `web/src/lib/configGroups.js`、`web/src/views/Configs.vue`、`tests/config_groups.test.mjs`、本文件；以及 dev-board 登记 / test_run）
> 契约来源：`docs/并行开发分工-易用性终局四会话-2026-12-30.md` §0/§2/§5/§6、`docs/验收清单.md` A154（需求 `AB-REQ-52` / 计划 `AB-PLAN-48`）
> 依据：`docs/易用性评审-2026-12-30.md` §5 P1 #3（330 条配置按业务分组、中文标签与说明、key 只作副标题）
> 更新时间：2026-12-30
> **未改动**：`routes/configs.js` 等后端与发布链路、`web/src/router.js` / `navigation.js` / `App.vue`、`tests/run_all.mjs`、`tests/ops_pages.test.mjs`；未新增依赖；未重启 5280 活服务；未写真实游戏仓。

## 1. AD-1～AD-3 交付状态

| 任务 | 状态 | 文件 / 证据 |
|---|---|---|
| AD-1 业务分组映射 | **完成** | `web/src/lib/configGroups.js`（22 个真实 `group_key` 全覆盖，未知组归桶） |
| AD-2 Configs.vue 中文业务分组视图 | **完成** | `web/src/views/Configs.vue`（中文组导航 + 真实条目数、中文 label 主列 + key 副标题 + 说明列，保留既有编辑/发布/历史） |
| AD-3 回归与交接 | **完成** | `tests/config_groups.test.mjs`（5270）、`tests/ops_pages.test.mjs` 回归、`npm run build`、dev-board 登记与 test_run |

### 真实 `GET /api/configs` 330 条 `group_key` 分布与中文业务组映射

| 排序 | 后端 `group_key`（原样保留） | 中文业务组名 | 条目数 | 说明 |
|---:|---|---|---:|---|
| 1 | `数值/leveling` | 经验与升级 | 7 | 等级上限、怪物经验倍率、任务经验分配与初始金币 |
| 2 | `数值/职业` | 职业基础属性 | 3 | 战士 / 法师 / 道士基础属性表（base_stat.json） |
| 3 | `数值/表` | 数值表文件 | 5 | exp_table / death_penalty / equip_visual_config / set_bonuses / skill_progression 等 .tres 数值表 |
| 4 | `数值/player` | 角色移动 | 2 | 角色行走速度与奔跑速度倍率 |
| 5 | `数值/hit` | 命中钳制 | 2 | 命中/数值上下限钳制 |
| 6 | `数值/enemy` | 怪物行为与导航 | 29 | 怪物活动半径、寻路重寻路、搜索与漫游行为 |
| 7 | `数值/boss` | BOSS 属性 | 12 | BOSS 与守卫的生命、攻击、防御与重生时间 |
| 8 | `数值/summon` | 召唤物 | 7 | 召唤物基础属性、等级与成长经验 |
| 9 | `数值/shop` | 商店与金币 | 6 | 买卖汇率、回购加价、修理费用与声望折扣 |
| 10 | `数值/guide` | 新手引导 | 5 | 起程引导的金币、经验与物品奖励 |
| 11 | `数值/drop` | 掉落与爆率 | 133 | 掉落分层、爆率倍率、爆发掉落、装备/宝石掉落与掉落组 |
| 12 | `数值/death` | 死亡惩罚 | 8 | 死亡掉落、耐久损失与经验损失/保护等级 |
| 13 | `数值/enhance` | 装备强化 | 18 | 强化成功率、金币/黑铁矿消耗与主属性成长 |
| 14 | `数值/affix` | 装备词缀 | 12 | 按稀有度词缀数量与各部位词缀池 |
| 15 | `数值/special_equipment` | 特殊装备 | 25 | 祈祷套装、传送戒指等特殊装备的触发与掉率 |
| 16 | `数值/combat_feedback` | 战斗反馈 | 22 | 受击停顿、闪白、震屏与动作取消 |
| 17 | `数值/combat_fx` | 战斗特效 | 12 | 特效层级与性能预算（火花、刀光、伤害字、音效） |
| 18 | `数值/damage_text` | 伤害数字 | 13 | 伤害字分级阈值、字号、位置与存活时间 |
| 19 | `数值/poison` | 中毒效果 | 1 | 红毒威力倍率 |
| 20 | `数值/spawn` | 刷新抖动 | 1 | 怪物刷新时间抖动比例 |
| 21 | `卡牌` | 卡牌默认池 | 1 | 卡牌卡池默认映射（cards/card_pools.json） |
| 22 | `发布/回归` | 发布回归 | 6 | 发布后回归模式、场景、sim 工具目录与超时配置 |
| — | **合计** | **22 组** | **330** | 覆盖率 100%（无未分组 raw key） |

- **不臆造分组**：`CONFIG_GROUPS` 严格等于实测 22 个 `group_key`；UI 导航 `buildGroupNav()` 只列真实存在（count > 0）的组。
- **未知组归桶**：任何未在映射内的 `group_key`（含空串）归入 `UNGROUPED_KEY = '__ungrouped__'` → 「其他 / 未分组」，并在导航项副行与 tooltip 中列出原始 `rawKeys`；`groupCoverage()` 输出 `known / unknown / rawKeys`。不改写后端 `group_key`、不伪造中文组名。
- **后端前缀口径不变**：`GET /api/configs?group=` 仍为 `LIKE '<group>%'`；前端按组导航传递真实 `group_key` 做本地筛选（22 个 key 互不为前缀），未改后端接口。

### AD-2 页面与纯函数口径

- `lib/configGroups.js`：`CONFIG_GROUPS` / `CONFIG_GROUP_MAP` / `KEY_TERMS` / `UNGROUPED_KEY` / `UNGROUPED_GROUP` / `groupInfoOf` / `labelOf` / `descriptionOf` / `buildGroupNav` / `filterConfigs` / `groupCoverage`，均为纯函数（无 Vue / DOM 依赖，可直接单测）。
- `labelOf(row)`：后端已有中文 `label`（如 `发布后回归模式`）优先保留；324 条 `label === key` 的英文项按「中文业务组名 · 已译词元/原始尾段」生成中文主标签（如 `掉落与爆率 · 数量除数`），未知词元保持英文原样，不臆造译名；`key` 在表格中以等宽副标题完整展示。
- `descriptionOf(row)`：优先后端条目 `description`，缺省显示所属业务组说明；弹窗与只读预览同时展示中文业务组名与 raw `group_key`。
- 保留既有能力：`api('/configs?limit=500')` 全量加载、`row.writable === true` 可发布口径、`.tres` 区分 `TRES/JSON`、搜索/清空/刷新、显示 `X / 330`、草稿保存 `PUT`、`config_history` 历史版本与回滚、只读预览弹窗、保存后「系统 → 发布回写」提示，全部未改。
- `Configs.vue` 的 `// <pure-helpers>` 块继续导出 `isWritable / sourceTag / filterConfigs / groupOptionsOf / formatConfigValue`，保持 `tests/ops_pages.test.mjs` 的按组前缀筛选与只读预览断言零回归。

## 2. dev-board 登记与测试记录

### 脚本登记（`POST /api/scripts`）与计划关联（`POST /api/links`，source_type=plan）

- 脚本：`asset-board/tests/config_groups.test.mjs`（分工端口 5270，纯模块 + 只读 5280 核对，不绑定端口）。
- 命令：`node "E:/游戏/我的传奇管理台/asset-board/tests/config_groups.test.mjs"`。
- 登记：`script_9bb0184a-09d1-4758-8186-425f59210e9e`（`type=integration`，`gate=none`，`timeout=300`，`client_request_id=ab-plan-48-config-groups-script`）。
- 关联计划：`link_b534ca54-3589-4213-b33d-4e7a682c7d8d` → `plan_58263710-6233-4f62-88f1-ee45de0dc64e`（`relation_type=verify`）。
- dev-board 触发：`run_f8ee75a2-2b90-4960-b105-f0f95826a6af` — **status=passed，exit_code=0，36 通过 / 0 失败**（触发时 `running=1, queued=2`，按服务端 FIFO 排队约 110s 后执行，未绕过手动另起）。

### 回归结果

- `node asset-board/tests/config_groups.test.mjs`：36 通过 / 0 失败，exit 0（含只读 5280 330 条核对）。
- `node asset-board/tests/ops_pages.test.mjs`：63 通过 / 0 失败（exit 0，J4b 配置页断言零回归）。
- `cd asset-board/web && npm run build`：exit 0。

## 3. 建议并入 `tests/run_all.mjs` 的断言清单（仅 C 可写，AD 未改）

1. **22 组映射零臆造**：`lib/configGroups.js` 的 `CONFIG_GROUPS` 恰好 22 项，key 集合等于真实 `GET /api/configs` 的 `group_key` 集合；`order` 严格递增，每项均有中文 `name` 与 `description`。
2. **330 条覆盖率**：`groupCoverage(items)` 对 330 条返回 `known=330, unknown=0`；`buildGroupNav(items)` 计数总和等于 330，且与 `filterConfigs(items, {group})` 每组结果条数一致。
3. **未知组归桶**：对合成 `{group_key:'实验/自定义'}` 与 `{group_key:''}` 断言 `buildGroupNav` 出现 `UNGROUPED_KEY`、`rawKeys` 列出原始 key、`filterConfigs(..., {group: UNGROUPED_KEY})` 只含未知组，且后端原始 `group_key` 字段未被改写。
4. **页面接线**：`Configs.vue` 含 `buildGroupNav` / `groupInfoOf` / `labelOf` / `descriptionOf` / `group-nav__count` / `group-nav__raw`；表格含 `labelOf(row)` 主列与 `{{ row.key }}` 副标题；同时保留 `/configs?limit=500`、`row.writable === true`、`endsWith('.tres')`、`/history`、`/rollback` 与 `// <pure-helpers>` 既有导出。
5. **可选收口**：若 C 希望 `run_all.mjs` 直接复用本脚本，建议 `spawn('node', ['asset-board/tests/config_groups.test.mjs'])` 并断言 exit 0，避免两处断言漂移。

## 4. 给 C 的集成提示

1. **宽屏布局变化**：`Configs.vue` 从单行筛选栏变为「左侧 220px 中文业务组导航 + 右侧筛选栏/表格」两栏（窄屏 @media 自动堆叠），未改导航/路由。
2. **不需后端改动**：`routes/configs.js` 与 `publisher.js` 未动；`group_key` 仍由后端下发，前端仅做展示映射与本地筛选。
3. **`ops_pages.test.mjs` 断言兼容**：J4b 仍从 `Configs.vue` 的 `<pure-helpers>` 提取 `filterConfigs` 等函数，函数签名与前缀筛选行为保持原样，故既有断言继续通过。
4. **与 AC 会话分工**：AC 的 `fieldLabels.js` 负责 `ObjectEditor` 字段本地化；AD 的 `configGroups.js` 仅负责配置页分组与配置项中文主标签，两者零交集。

## 5. 本地与台账核验补记

- 计划 `AB-PLAN-48`（`plan_58263710-6233-4f62-88f1-ee45de0dc64e`）：开工置 `in_progress`，交付完成后置 `done`。
- 脚本登记 / 关联 / test_run：见 §2。
- 提交：`9da05d7`（plan-48，4 文件 +523 / -53，message 带 `plan-48`）；只 `git add asset-board/web/src/lib/configGroups.js asset-board/web/src/views/Configs.vue asset-board/tests/config_groups.test.mjs docs/交接-P2-AD到C.md`。
