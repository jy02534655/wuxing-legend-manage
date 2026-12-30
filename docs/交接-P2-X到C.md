# 交接 · P2 补充会话 X → 会话 C（AB-PLAN-42：卡片 / 大弹窗共用基座一致性与可访问性打磨）

> 写入者：会话 X（只写 `web/src/components/{CardGrid,AssetCard,PreviewImage,DetailDialog}.vue`、`tests/card_shell.test.mjs`、本文件；以及 dev-board 登记 / test_run）
> 契约来源：`docs/并行开发分工-集成前补齐四会话-2026-12-30.md` §4、`docs/验收清单.md` A148（需求 `AB-REQ-46` / 计划 `AB-PLAN-42`）
> 依据：用户原始需求 R3 / R4（卡片形式 + 详情大弹窗，参考 `E:/游戏/dev-board`）、评审 §2 Q3 / Q5
> 更新时间：2026-12-30
> **未改动**：各业务视图（ItemList / MonsterList / MapList / SetList / CatalogList / NpcBoard / OriginalNpcBoard / OriginalMapBoard / QuestBoard）、`web/src/router.js` / `navigation.js` / `App.vue`、`web/src/lib/cardModels.js`、`tests/run_all.mjs`、`tests/ui_cards.test.mjs`、`server/**`、未新增任何依赖、未重启 5280 活服务。

## 1. X-1～X-3 交付状态

| 任务 | 状态 | 文件 / 证据 |
|---|---|---|
| X-1 弹窗可访问性与交互一致性 | **完成**（build exit 0；回归全绿） | `web/src/components/DetailDialog.vue` |
| X-2 卡片网格与图片兜底 | **完成**（build exit 0；回归全绿） | `web/src/components/{CardGrid,AssetCard,PreviewImage}.vue` |
| X-3 回归与交接 | **完成**（`tests/card_shell.test.mjs` 全绿 exit 0；`tests/ui_cards.test.mjs` 110 通过 / 0 失败；dev-board test_run passed） | `tests/card_shell.test.mjs`、本文件 |

### X-1 覆盖口径（`DetailDialog.vue`）

- **ESC 统一关闭**：`:close-on-press-escape="true"` + `:before-close="onBeforeClose"`；ESC / 头部 ✕ / 底部「关闭」走**同一条** `requestClose()` 路径，未保存时统一弹 `ElMessageBox.confirm`（取消则不关闭）。此前 ESC 无效，属可见行为变化，已在本文件与交付说明中写明。
- **焦点恢复**：打开时记录 `document.activeElement`（排除 `body`）为 `openerEl`；关闭后 `onClose` + `onClosed`（动画结束、焦点陷阱释放后）各恢复一次，`target.focus({ preventScroll: true })` 不跳动页面；原元素已卸载时回落到新 prop `focus-fallback`（CSS 选择器）。
- **页面滚动位置恢复**：打开时记录滚动容器（`.content`，退化 `document.scrollingElement`）的 `scrollTop / scrollLeft`，关闭后还原。
- **弹窗内部滚动**：页签切换时记忆每个页签的 `.detail-scroll` 滚动位置（`tabScroll` Map），切回该页签即恢复。
- **`?detail=` 深链与关闭清理**：不引 vue-router（避免与各业务页自有路由写法互相覆盖），用 `history.replaceState` 直接改 hash query。清理条件为**「路径 + 深链值都与打开时一致」**才删除，避免误删别的页面同名字段；各业务页现有的 `router.replace` 清理逻辑不受影响。
- **新 prop（可选，默认不影响现有页面）**：`detail-key`（传入后由基座统一写入 `?detail=<key>` 并在关闭时清理）、`focus-fallback`（焦点回退选择器）。现有 9 个业务页均未传这两个 prop，行为与改动前一致。
- **footer 按 publishable 显示**：`v-if="publishable"` 的「保存并发布」按钮保留；默认 footer（页面未给 `#footer` 插槽时）仍渲染「关闭」。
- **不渲染整包 JSON**：基座不含 `JSON.stringify`，只渲染自绘头部 + `el-tabs` + 插槽内容；页面级「完整 JSON」页签（CatalogList 的 `raw` 页签）属业务视图，本次未改。
- **不破坏既有面板**：页签插槽写法 `<slot :name="'tab-' + localTab">` 与 `<slot :active-tab="localTab">`、`#footer` 插槽、`setDirty` 暴露、`update:activeTab` 事件全部保留。

### X-2 覆盖口径（`CardGrid.vue` / `AssetCard.vue` / `PreviewImage.vue`）

- **统一分页**：`el-pagination` 固定 `:current-page="page"`、`:page-size="pageSize || 60"`、`@current-change="onPage"`；翻页时先存旧页位置，新页取自己的记忆位置（无记忆则回到顶部）。
- **滚动位置保存**：按**路由 + 页码**分别记忆（`cardgrid:scroll:<path>:p<page>`，`sessionStorage`），首次加载恢复本页位置，返回该页恢复、离开时保存。旧键 `cardgrid:scroll:<path>` 自然失效，无副作用。
- **空态 / 加载态**：骨架屏（`el-skeleton` + `aria-busy`）、空态（`el-empty` + `emptyText` / `emptyHint`）保留；容器新增 `data-state`（`loading` / `ready` / `empty`）便于测试与样式定位。
- **懒加载**：`PreviewImage` 的 `loading="lazy"` + `decoding="async"` 保留；`AssetCard` 增加 `content-visibility: auto` + `contain-intrinsic-size`（长列表减少渲染开销）。
- **缺图显式占位**：`PreviewImage` 统一输出 `data-missing="1"` + `data-reason="<原因>"`（`no_icon / no_face / no_atlas / no_image / load_error`）+ 「缺图」占位块；`AssetCard` 把缺图状态透出到卡片根节点（`data-missing` / `data-missing-reason`）。
- **加载失败不回退其他图**：图片 `@error` 只切到占位（`loadFailed`），组件内**无任何硬编码图片路径**（反向断言已入测试），不换用他图冒充。
- **长标题省略与关键属性裁剪**：卡片标题 / 副标题 / 属性值 `text-overflow: ellipsis`；卡片渲染属性再裁一层 `model.stats.slice(0, 4)`（`cardModels.pickStats` 已按 kind 限 2–4 项，本层为兜底，未改 `cardModels.js`）。

### X-3 覆盖口径（`tests/card_shell.test.mjs`，分工端口 5276）

- 本脚本为**纯断言脚本，不绑定端口**（与 `ui_cards.test.mjs` 同口径；分工分配的 5276 未被占用）。
- 用法：`node asset-board/tests/card_shell.test.mjs`。
- 8 组共 88 条断言：
  1. **DetailDialog 纯逻辑**：`splitHashQuery` / `setHashQueryParam` / `canRestoreFocus`（从 SFC 普通 `<script>` 块以 data: URL 直接 import，不靠正则截源码）；
  2. **CardGrid 纯逻辑**：`cardScrollKey` / `readScroll` / `writeScroll`（分页记忆 + 存储异常兜底）；
  3. **PreviewImage 纯逻辑**：`MISSING_REASON_TEXT` / `missingReasonText`；
  4. **DetailDialog 源码契约**（ESC / 焦点 / 滚动 / 深链 / footer / 不渲染整包 JSON / 不引 vue-router）；
  5. **CardGrid 源码契约**（分页 / 滚动 / 空态 / 加载态 / 状态标记）；
  6. **AssetCard + PreviewImage 源码契约**（缺图占位 / 懒加载 / 裁剪 / 无硬编码兜底图）；
  7. **各业务页接线不倒退**（9 个页面仍用 CardGrid + DetailDialog 且契约不变；页面仍自行维护 `?detail=`；基座未在页面重复实现 ESC）；
  8. **交接文件自检**（本文件存在且含计划 / 验收 / 端口 / `run_all.mjs` 建议断言）。
- 回归：`node asset-board/tests/ui_cards.test.mjs` → **110 通过 / 0 失败**（exit 0），既有 W 段断言零回归。
- `npm run build`（`asset-board/web`）→ **exit 0**（vite 6.4.6，1719 modules）。

### X-2 后续修复（AB-041，首帧 loading 竞态）

- Bug：`AB-041`（`bug_2a4f2bd3-8d79-472d-a48f-dbc1f59e4d60`，`open`→`fixed`，关联 `AB-PLAN-42`）。
- 现象：各业务页 `loading` 初始为 `false`、`onMounted` 内 `load()` 置 `true` 时，`CardGrid.vue` 的 immediate watcher 排入的 `nextTick` 回调未复核 `props.loading`，把 `firstLoadDone` 提前置 `true` 且在骨架态恢复一次滚动；真正加载完成后不再恢复，分页滚动位置记忆失效。
- 修复：`watch(() => props.loading)` 的 `nextTick` 回调入口新增 `if (props.loading) return;`（仅在真正加载完成时才标记 `firstLoadDone` 并恢复滚动），并在 `tests/card_shell.test.mjs` 增加对应断言（88 条）。
- 复测：本地 `card_shell.test.mjs` 88/0、`ui_cards.test.mjs` 110/0、`npm run build` exit 0；dev-board 新 `test_run` 见 §2。

## 2. dev-board 登记与测试记录

### 脚本登记（`POST /api/scripts`）与计划关联（`POST /api/links`，source_type=plan）

| 脚本 | script_id | link_id | 命令 |
|---|---|---|---|
| 卡片 / 大弹窗共用基座回归 | `script_adf4bacd-7180-456b-b6ca-f24dd3d60565` | `link_ebddfbb1-73d3-4fdc-86e5-6e9e1f531b55` | `node "E:/游戏/我的传奇管理台/asset-board/tests/card_shell.test.mjs"` |

### 经 dev-board 触发落地的 test_run

| 脚本 | test_run_id | status | exit_code | 结果 |
|---|---|---|---|---|
| `card_shell.test.mjs`（首次） | `run_2ad6af55-5c7f-4d0d-b4a0-aa29213831b9` | **passed** | 0 | 本地 87 通过 / 0 失败 |
| `ui_cards.test.mjs`（回归复跑） | `run_bad64b22-d6a5-4a5b-a2ee-7e8c0eb438c2` | **passed** | 0 | 110 通过 / 0 失败 |
| `card_shell.test.mjs`（AB-041 修复后复测） | `run_596e713d-8644-4bfd-b640-3e384d5dac5f` | **passed** | 0 | 本地 88 通过 / 0 失败（触发时 dev-board `running=1`，排队约 48s 后由服务端队列执行） |

> 首次两条触发前已查 dev-board `GET /api/test-runs?status=running` → 无在跑脚本；第三条（AB-041 修复后复测）触发时 `running=1`，按服务端 FIFO 排队约 48s 后执行，未绕过手动另起。

## 3. 建议并入 `tests/run_all.mjs` 的断言清单（仅 C 可写，X 未改）

1. **弹窗 ESC / 焦点 / 滚动恢复**：`DetailDialog.vue` 含 `close-on-press-escape="true"` + `:before-close="onBeforeClose"` + `requestClose()` 的 `ElMessageBox.confirm` 二次确认；含 `document.activeElement` 记录与 `focus({ preventScroll: true })` 恢复；含 `.content` 滚动容器与 `scrollTop / scrollLeft` 还原。
2. **深链清理不越界**：`clearDeepLink()` 的两个守卫都在（`parsed.path !== deepLinkPath`、`parsed.params[DETAIL_QUERY_KEY] !== deepLinkParam`），且**不 import vue-router**（保持与既有 `ui_cards` 断言口径一致）。
3. **基座不渲染整包 JSON**：`DetailDialog.vue` 不含 `JSON.stringify`。
4. **footer 口径**：`v-if="publishable"` 的「保存并发布」存在；`CatalogList.vue` 仍传 `:publishable="false"`（只读分类无写回入口）。
5. **卡片缺图不冒充**：`PreviewImage.vue` 同时输出 `data-missing` 与 `data-reason`，且**不含任何硬编码图片路径**（`/\.(png|jpe?g|gif|svg|webp)['"]/` 反向断言）；`AssetCard.vue` 根节点透出 `data-missing` / `data-missing-reason`。
6. **分页 / 滚动 / 空态**：`CardGrid.vue` 含 `el-pagination`（`pageSize || 60`）、`el-skeleton`、`el-empty`、`data-state`、`sessionStorage` 与 `cardScrollKey`（分页记忆），且 `watch(() => props.loading)` 的 `nextTick` 回调复核 `props.loading`（AB-041）。
7. **纯逻辑可直接 import**：四个组件的普通 `<script>` 块导出纯函数（`splitHashQuery` / `setHashQueryParam` / `canRestoreFocus` / `cardScrollKey` / `readScroll` / `writeScroll` / `MISSING_REASON_TEXT` / `missingReasonText`），`run_all.mjs` 可像 `ui_cards.test.mjs` 那样直接断言（注意：`run_all.mjs` 是 `.mjs` 文件，导入 `.vue` 需走 data: URL 或直接复用 `tests/card_shell.test.mjs` 的断言）。
8. **可选收口**：若 C 希望 `run_all.mjs` 直接跑本脚本，建议 `spawn('node', ['asset-board/tests/card_shell.test.mjs'])` 并断言 exit 0，避免两处断言漂移。

## 4. 给 C 的集成提示

1. **行为变化（需知悉）**：弹窗现在 **ESC 可关闭**（此前 ESC 无效），未保存时弹二次确认；关闭后焦点回到触发卡片、页面滚动位置还原、`?detail=` 被清理（仅当路径与值与打开时一致）。若 C 认为与某页交互冲突，最小改法是把该页 `<DetailDialog>` 加 `:close-on-press-escape="false"`（仍保留 ✕ / 关闭按钮的确认路径）。
2. **各业务页未改**：9 个页面仍自行维护 `?detail=` 深链与 `@close` 清理；基座的自动清理只在「页面没清干净」时兜底，不会覆盖页面逻辑。C 若要把深链**完全**交给基座，可在页面加 `:detail-key="<uid>"`（组件会写入 `?detail=<uid>` 并在关闭时清理），并把页面里手写的 `router.replace` 清理去掉。
3. **`ui_cards.test.mjs` 现有断言仍成立**：其中「DetailDialog 不负责 URL 同步（不含 router / route.query）」按 **不含 vue-router import** 判定，本组件确实不 import vue-router（深链走 `history.replaceState`），故该断言继续通过。若 C 认为口径该更新为「基座可选接管深链」，请在同一次改动里同步改该断言，避免下次跑挂。
4. **`cardModels.js` 未改**：缺图归一仍以 `normalizeImage` 为唯一口径（`PreviewImage` 调用它），徽标与关键属性裁剪仍以 `toCardModel / pickStats` 为准；组件层只做展示兜底，没有第二套归一逻辑，无需 C 合并。
5. **未新增依赖**：四个组件只用 `vue` + `element-plus` 既有 API；纯函数放在 SFC 的普通 `<script>` 块里（与 `<script setup>` 并存，vite 编译通过）。
6. **构建产物**：`asset-board/web/dist/` 已被 `.gitignore` 忽略，`npm run build` 不污染仓库。

## 5. 本地与台账核验记录

- 本地直接运行：`node asset-board/tests/card_shell.test.mjs` → 全部通过，exit 0（AB-041 修复后 88/0）。
- 回归：`node asset-board/tests/ui_cards.test.mjs` → 110 通过 / 0 失败，exit 0。
- `npm run build`（asset-board/web）→ exit 0。
- dev-board：计划 `AB-PLAN-42` 开工置 `in_progress`，交付完成后置 `done`；脚本登记 + 关联 + 三条 test_run passed（见 §2）。
- 提交：主体 `5dcbf6b`（plan-42）；AB-041 后续修复 `git add asset-board/web/src/components/CardGrid.vue asset-board/tests/card_shell.test.mjs docs/交接-P2-X到C.md`，commit message 带 `plan-42` / `AB-041`。
- 提交哈希：`5dcbf6b4156a789f5949ada15d1f71c2871b2fa6`（plan-42，6 文件 +613 / -56）；`7e429b7`（AB-041 修复，2 文件 +3）；`f833485` / `387f6ba`（交接补记 AB-041、test_run 与提交哈希）。
- Bug **AB-041**（CardGrid 首帧 loading=false 竞态导致分页滚动恢复失效）：已修 → `fixed`，`fix_info` 写明日期 / 文件 / 验证命令与真实结果 / 提交 `7e429b7`；修复点为 `watch(() => props.loading)` 的 nextTick 回调内复核 `props.loading`，避免骨架态提前消耗 `firstLoadDone`。
- dev-board 需求侧：`AB-REQ-46` 派生状态 **已实现**（关联计划 done，test_run 2 条均 passed）；`gaps` 仍含 `no_test_case`，与 `AB-REQ-43` / `AB-REQ-44`（U / V 会话已完成）同款，为 dev-board 需求级用例组派生口径，非本次改动引入。
