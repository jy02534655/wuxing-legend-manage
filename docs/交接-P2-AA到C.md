# 交接 · P2 大工作量递增会话 AA+ → 会话 C（AB-PLAN-45 升级：路由深链、遗留视图与全站文案术语收口）

> 写入者：会话 AA+（独占写 `web/src/lib/routeMap.js`（新）、4 个遗留视图弃用注释、`views/Publish.vue`/`Overview.vue`/`OriginalMapBoard.vue`/`OriginalNpcBoard.vue` 用户可见文案、`asset-board/tests/legacy_routes.test.mjs`（5273）、`docs/全站文案与术语对照-2026-12-30.md`、本文件；以及 dev-board 登记 / test_run）
> 契约来源：`docs/并行开发分工-大工作量递增四会话-2026-12-30.md` §0/§1/§5/§6、`docs/验收清单.md` A151（需求 `AB-REQ-49` / 计划 `AB-PLAN-45`）
> 依据：`web/src/router.js`、`web/src/lib/fieldLabels.js`、`docs/管理台使用手册-2026-12-30.md`、`docs/易用性评审-2026-12-30.md` §3.3 / §5 P1-6
> 更新时间：2026-12-30
> **未改动**：`web/src/router.js` / `navigation.js` / `App.vue`、`tests/run_all.mjs`、后端 `server/**`、真实游戏仓；不重启 5280、未新增依赖。

## 1. AA+-1：`lib/routeMap.js` 11 条 redirect 与三类 `detailAsset` 核对

`router.js` 当前共 11 条函数/常量式 redirect（与 `lib/routeMap.js` 的 `LEGACY_REDIRECTS` 一一对应，零偏差）：

| # | 旧地址 | 目标 | 导出函数/常量 | 深链与参数 |
|---|---|---|---|---|
| 1 | `/original-items` | `/items` | `legacyItemRedirect` | 列表入口收敛 |
| 2 | `/original-items/:id` | `/items?detailAsset=<id>` | `legacyItemDetailRedirect` | 保留 id 解析 |
| 3 | `/original-monsters` | `/monsters` | `legacyMonsterRedirect` | 列表入口收敛 |
| 4 | `/original-monsters/:id` | `/monsters?detailAsset=<id>` | `legacyMonsterDetailRedirect` | 保留 id 解析 |
| 5 | `/quests/chain` | `/quests?view=graph` | `legacyQuestChainRedirect` | 保留 query + 连线图 |
| 6 | `/shops` | `/catalog/shop` | `LEGACY_SHOPS_REDIRECT` | 商店收敛 |
| 7 | `/catalog/quest` | `/quests` | `LEGACY_CATALOG_QUEST_REDIRECT` | 任务收敛 |
| 8 | `/catalog/npc` | `/npcs` | `LEGACY_CATALOG_NPC_REDIRECT` | NPC 收敛 |
| 9 | `/items/:id` | `/items?detailAsset=<id>` | `legacyItemDetailRedirect` | 旧详情深链（保留 id） |
| 10 | `/monsters/:id` | `/monsters?detailAsset=<id>` | `legacyMonsterDetailRedirect` | 旧详情深链（保留 id） |
| 11 | `/maps/:id` | `/maps?detailAsset=<id>` | `legacyMapDetailRedirect` | 旧详情深链（保留 id） |

另有 7 条静态系统 redirect（`/assets→/items`、`/publish→/system/publish`、`/import→/system/import`、`/validate→/system/validate`、`/prob→/system/prob`、`/configs→/system/configs`、`/categories→/system/categories`）与 `/`→`/overview` 均在 `routeMap.js` 的 `LEGACY_SYSTEM_REDIRECTS` 登记核对。

**`detailAsset` 三类解析（`classifyDetailAsset` / `resolveDetailAsset`）**
- `uuid`（`ast_` 开头 UUID 或标准 UUID）：返回 `kind='uuid'`，可经 `lookup(key, kind)` 定位到对象详情；未命中则回退列表页并保留 `?detailAsset=<key>`，不 404/不白屏。
- `biz_key`（其余非空串）：返回 `kind='biz_key'`，按业务 key 定位；未命中同样回退列表页并保留 `?detailAsset=`。
- 无效输入（空串 / `undefined` / 非字符串 / 仅空白）：返回 `kind='invalid'`、去列表页且不带 `detailAsset`，不抛错。

**需 C 挂载/复核**：`router.js` 已 import `routeMap.js`，`routeMap.js` 无需挂载；`ItemList`/`MonsterList`/`MapList` 的 `?detailAsset=` 解析已在各业务页中，C 集成后复验三类输入不 404/不白屏即可。

## 2. AA+-2：4 个遗留视图能力覆盖与处置清单（默认不硬删）

| 遗留视图 | 弃用注释 | 替代组件 | 能力覆盖与处置 |
|---|---|---|---|
| `views/ItemDetail.vue` | ✅ 顶部 DEPRECATED 注释 | `ItemList.vue` + `DetailDialog.vue` + `panels/ItemDetailPanel.vue` | 属性/演示层折叠/来源/套装/关联/草稿保存/两步发布/药品玩家可见属性均已覆盖；旧 `/items/:id`、`/original-items/:id` 重定向到 `/items?detail=`。保留文件作迁移参考，不硬删。 |
| `views/MonsterDetail.vue` | ✅ | `MonsterList.vue` + `DetailDialog.vue` + `panels/MonsterDetailPanel.vue` | 属性/掉落组/出没地图跳转覆盖；旧 `/monsters/:id`、`/original-monsters/:id` 重定向。保留作迁移参考。 |
| `views/MapDetail.vue` | ✅ | `MapList.vue` + `DetailDialog.vue` + `panels/MapDetailPanel.vue` + `SpawnRegionsEditor.vue` | 真缩略图/SVG 热点/刷怪区联动/按怪种汇总覆盖；旧 `/maps/:id` 重定向。保留作迁移参考。 |
| `views/QuestChain.vue` | ✅ | `QuestBoard.vue` | 卡片/连线图（?view=graph）/新增任务/三段台词/前置后续弹窗覆盖；旧 `/quests/chain` 重定向。保留作迁移参考。 |

## 3. AA+-3：全站文案与术语收口

逐处 old→new、文件行号与是否改动见 `docs/全站文案与术语对照-2026-12-30.md`；扫描 26 个 views + 高频组件，直接改动 18 处（`Publish.vue` 13、`Overview.vue` 2、`OriginalMapBoard.vue` 2、`OriginalNpcBoard.vue` 1），将 `diff/job/verify passed/blocked/R 层只读` 统一为「待发布变更 / 发布记录 / 回归通过 / 受限分类 / 运行期数据只读」，与 `fieldLabels.js` 和手册一致；接口路径、变量名与按钮路由语义零变化。

**需 C 集成后复核（不碰 C 独占文件）**
1. `navigation.js` / `App.vue`：确认 9 系统分组文案与手册一致、无「原版装备 / 原版怪物」一级菜单。
2. 手册 §9.3「刷新 diff」与 `Publish.vue` 已改按钮「刷新待发布变更」同步（由 C/AZ 统一手册措辞，本会话不改手册）。
3. `OriginalNpcBoard.vue` / `OriginalMapBoard.vue` 仍是内部只读浏览页，如 C 集成后要求全站去「原版」概念，可改标题为「运行期 NPC / 运行期地图」或移除入口。

## 4. AA+-4：测试与登记

- 脚本：`asset-board/tests/legacy_routes.test.mjs`（端口 5273，纯源码 + 纯函数断言，不占端口）。
- 命令：`node "E:/游戏/我的传奇管理台/asset-board/tests/legacy_routes.test.mjs"`。
- 登记：`script_a2e0291f-e1e2-4765-903d-6207f465ad2e`（`type=integration`，`gate=none`，`timeout=300`，`client_request_id=ab-plan-45-legacy-routes-script`）。
- 关联计划：`link_346dc957-25d3-4f02-82c6-de482758015f` → `plan_0b60cbee-0c79-46df-ad5c-d06ad79b5250`（`relation_type=verify`）。
- dev-board 触发：`run_00e5799c-5966-49b9-bb17-ad582e37a4e6` — **status=passed / exit_code=0**（触发前 `running=0, queued=0`，无排队 / 跳过；本地 42 通过 / 0 失败，`ui_cards.test.mjs` 回归 110/0，`npm run build` exit 0）。

## 5. 给会话 C 的 `run_all.mjs` 建议断言

```js
// AA+（A151）：11 redirect + 三类 detailAsset + 4 遗留视图 + 术语对照
const rm = await import(pathToFileURL(path.join(WEB, 'lib', 'routeMap.js')).href);
assert.equal(rm.LEGACY_REDIRECTS.length, 11);
assert.equal(rm.classifyDetailAsset('ast_00000000-0000-0000-0000-000000000001'), 'uuid');
assert.equal(rm.classifyDetailAsset('health_potion'), 'biz_key');
assert.equal(rm.classifyDetailAsset(''), 'invalid');
for (const f of ['ItemDetail.vue', 'MonsterDetail.vue', 'MapDetail.vue', 'QuestChain.vue'])
  assert.ok(readWeb('views', f).includes('DEPRECATED'));
assert.ok(!readWeb('views', 'Publish.vue').includes('刷新 diff'));
```

## 6. 提交与状态

- 计划 `AB-PLAN-45`（`plan_0b60cbee-0c79-46df-ad5c-d06ad79b5250`）：开工置 `in_progress`，完成后置 `done`。
- 脚本登记 / 关联 / test_run：见 §4。
- 提交：只 `git commit --only -- web/src/lib/routeMap.js web/src/views/{ItemDetail,MonsterDetail,MapDetail,QuestChain,Publish,Overview,OriginalMapBoard,OriginalNpcBoard}.vue asset-board/tests/legacy_routes.test.mjs docs/全站文案与术语对照-2026-12-30.md docs/交接-P2-AA到C.md`，commit message 带 `plan-45`（哈希交付时补记）。
