# 交接 · P2 会话 AF → C（AB-PLAN-50 / A156 / AB-REQ-54）

> 会话 AF 独占写：`asset-board/web/src/lib/missingFilter.js`（新）、`asset-board/web/src/views/SetList.vue`、`asset-board/web/src/views/CatalogList.vue`、`asset-board/tests/missing_filter.test.mjs`（新）、本文件。
> 未改：`web/src/components/{CardGrid,AssetCard,PreviewImage,DetailDialog}.vue`、`web/src/views/MapList.vue`（D 独占）、`asset-board/tests/run_all.mjs`（C 独占）、`web/src/lib/{cardModels,catalogCardModel,setStats}.js`、任何后端源码与数据文件。
> 依据：`docs/并行开发分工-易用性终局四会话-2026-12-30.md` §4（AF 任务表）、`docs/需求评审-管理台卡片化与领域细化-2026-12-30.md` §7 第 10 项、`docs/易用性评审-2026-12-30.md`。

---

## 1. 本次改动

### 1.1 AF-1 缺图判定纯函数（`asset-board/web/src/lib/missingFilter.js`，新）

- 导出：`isCardMissing(card)` / `countMissing(cards)` / `filterMissing(cards, onlyMissing)`，另有 `isMissingFlag(value)` 与 `MISSING_ATTR = 'data-missing'`。
- **判定口径与 PreviewImage / AssetCard 完全一致**：复用 `lib/cardModels.js` 的 `normalizeImage`（PreviewImage 与 AssetCard 渲染缺图占位用的就是它），不另立判定、不重复实现。
  - `image.missing === true` → 缺图；`image` 有 `url` 且 `missing !== true` → 不缺图；`image` 为 `null` 或 `url` 为空串 → 缺图（与占位渲染一致）。
  - 兼容 DOM / 序列化标记：`data-missing === '1'`（PreviewImage / AssetCard 根节点属性）、`data_missing === 1`（资产行）、`imageMissing === true`（派生标记）→ 一律判为缺图，且**优先于** `image` 判定。
  - 资产行形态：`preview_path` 为空串 → 缺图；`preview.missing === true` → 缺图；`preview.path` 有值 → 不缺图。
  - 无任何图片字段的条目 → **不判缺图**（不臆造），`null` / `undefined` / 非对象输入安全降级为「不缺图」。
- **不臆造缺图原因**：模块只回答「是否缺图」，不导出原因表、不生成 `reason` 字段；原因仍由服务端 `resolvePreview` 给出（`no_icon` / `no_face` / `no_atlas` / `no_image` / `load_error`），与 PreviewImage 的 `MISSING_REASON_TEXT` 同源。
- `countMissing` / `filterMissing` 只对**传入的那一批**卡片负责（口径由调用方限定，页面负责说明），`filterMissing` 返回副本不改原数组。

### 1.2 AF-2 两页补齐「只看缺图（N）」筛选

**`web/src/views/SetList.vue`（套装 144 套）**

- 筛选栏新增 `<el-checkbox v-model="missingOnly" @change="onFilterChange">只看缺图（{{ missingCount }}）</el-checkbox>`，与搜索 / 职业 / 部件数 / 加成属性 / 成员完整性筛选并列，`<el-button 重置筛选>` 同时清掉该筛选。
- 计数口径（页面显式标注，不静默跨页误算）：**当前搜索/筛选结果内**的缺图套数。套装 144 套由 `/api/domain/sets` **一次性全量加载**（客户端分页），因此 N 是该结果集的真实缺图数，不是逐页累加的估算。
- 筛选作用于 `baseFiltered`（其它筛选后的结果集）再交给既有 `paginateSets` 分页 → **分页总数与实际展示卡片数始终一致**，不会出现「共 144 套但本页只有 3 张卡」的错位。
- 卡片 / 表格两视图共用同一筛选结果集；表格切换、分页、只读说明、汇总条（`sets-summary`）均未改。
- URL 同步：`?missing=1`（与既有 `q/cls/parts/stat/complete/page/detail` 并存），深链与前进后退可还原。

**`web/src/views/CatalogList.vue`（通用分类卡片视图）**

- 卡片视图工具栏新增 `<el-checkbox v-if="view === 'card'">只看缺图（{{ missingCount }}）</el-checkbox>`，并新增口径说明行：
  「计数口径：当前页缺图数（N / 本页 X 条）；缺图筛选只作用于当前页，分页总数（Y 条）不变。」
- 计数口径（显式）：**当前页**。通用分类走服务端分页（`/api/assets` 每页 50），服务端未提供缺图筛选参数，故筛选与计数都只作用于当前页，**不跨页估算**。
- 因此：表格视图保留服务端整页（切到表格时显示「缺图筛选只作用于卡片视图」提示）；卡片视图空态改为「本页没有缺图卡片 / 可翻页查看其它页或取消「只看缺图」」。
- 与既有能力共存：搜索、枚举筛选、表格/卡片切换、分页、新建入口、只读徽标 / 只读告警 / 只读详情（`readOnlyInfo` / `detailReadOnly`）全部保留。
- URL 同步：`?missing=1`；切换分类时重置该筛选。

### 1.3 缺图仍是显式占位

本次只加筛选，未改渲染：`PreviewImage.vue` 的缺图占位（`data-missing=1` + `data-reason` + 「缺图」标签）与 `AssetCard.vue` 的 `data-missing` / `data-missing-reason` 透出保持原样，缺图卡片不冒充有图。

---

## 2. dev-board 登记与测试记录

- 计划：`AB-PLAN-50`（`plan_7b12589c-a9e6-489c-82c0-4337e80ff5a5`）已置 `in_progress`（开工时），关联需求 `AB-REQ-54`、验收 `A156`，4 条 `config.test_cases` 已在册。
- 脚本登记（`POST /api/scripts`）：`script_1446d426-a200-47eb-9d9b-fd019f4560fb`
  - 命令：`node "E:/游戏/我的传奇管理台/asset-board/tests/missing_filter.test.mjs"`
  - `type=integration`、`gate=none`、`timeout=300`、`client_request_id=ab-plan-50-missing-filter-script`
  - 端口 5268 为分工只读预留，脚本不绑定端口（仅检查端口未被占用）。
- 计划关联（`POST /api/links`）：`link_8697a03e-1995-4bed-9ee0-3d3d749da94c` → `plan_7b12589c-a9e6-489c-82c0-4337e80ff5a5`（`source_type=plan`，`relation_type=verify`）。
- 测试记录：`run_e151d8f2-4377-404d-b444-50ce65edd3cd`（dev-board `POST /api/test-runs/run/:scriptId` 触发，`plan_id` 指向 AB-PLAN-50）—— **status=passed，exit_code=0，耗时 297ms**（stdout 75 行 / 4956 字节）。
  - 触发时同项目 W 会话 `edge_cases.test.mjs` 正在跑，本脚本先返回 **queued（queue_position=3）**，按服务端 FIFO 排队约 56s 后于 15:06:29 +08 自动执行，未绕过手动另起；无 skipped。

| 触发时刻 | running | queued | 最终结果 |
|---|---|---|---|
| 2026-12-30 15:05:33 +08 | 1（W：edge_cases） | 3 | 15:06:29 +08 执行 → **passed / exit 0** |

### 本地回归结果

- `node asset-board/tests/missing_filter.test.mjs`：**64 通过 / 0 失败，exit 0**（含 5280 活服务只读核对）。
  - 活服务核对：`GET 5280 /api/domain/sets?page=1&limit=200` → 服务端 `facets.missing_image = 46`，纯函数复算同为 **46**，且逐条卡片 `image.missing` 与 `isCardMissing` 结论一致。
- `cd asset-board/web && npm run build`：**exit 0**（vite 6.4.6，1722 模块，built in 17.00s）；构建前后确认无其它会话在跑 vite build，构建期间持 `.dev-board/locks/web-build.lock`，构建后已释放。
- 既有能力未回归：`ItemList.vue` / `MonsterList.vue` / `NpcBoard.vue` 的「只看缺图」原样保留；`MapList.vue`（D 独占）、`CardGrid/AssetCard/PreviewImage/DetailDialog`、`run_all.mjs` 未改。

---

## 3. 建议并入 `tests/run_all.mjs` 的断言清单（仅 C 可写，AF 未改）

1. **判定口径唯一**：`web/src/lib/missingFilter.js` 复用 `cardModels.normalizeImage`，不另立口径；对同一批卡片 `isCardMissing` 与 `normalizeImage(...).missing` 结论逐条一致；显式标记（`data-missing` / `data_missing` / `imageMissing`）优先判缺图。
2. **不臆造原因**：模块不导出原因表、不生成 `reason` 字段，原因仍来自服务端 `resolvePreview`。
3. **两页接线**：`SetList.vue` 与 `CatalogList.vue` 含「只看缺图（{{ missingCount }}）」复选框与「计数口径」说明；前者口径 = 服务端全量结果集（不过页求和），后者口径 = 当前页（服务端分页未过滤）；两页 URL 均同步 `missing=1`。
4. **与既有三页兼容**：`ItemList` / `MonsterList` / `NpcBoard` 的既有「只看缺图」仍在，且与搜索 / 分页 / 表格切换 / 只读徽标共存。
5. **可选收口**：如 C 希望 `run_all.mjs` 直接复用本脚本，建议 `spawn('node', ['asset-board/tests/missing_filter.test.mjs'])` 并断言 exit 0，避免两处断言漂移。

---

## 4. 给 C 的集成提示

1. **不需后端改动**：本次只动前端（新增 1 个纯函数模块 + 2 个页面 + 1 个测试脚本）。服务端 `/domain/sets` 已返回 `facets.missing_image`，本次只读核对即基于该字段。
2. **未触碰 C/D 独占文件**：`web/src/router.js`、`navigation.js`、`App.vue`、`run_all.mjs`、`MapList.vue`、`CardGrid/AssetCard/PreviewImage/DetailDialog` 均未改，集成时不会撞车。
3. **若 C 要统一两页口径**：现在两页口径**刻意不同**——套装页服务端一次性全量加载（口径 = 全量结果集内），通用分类页服务端分页（口径 = 当前页）。若后续通用分类也提供服务端缺图参数（`/api/assets` 加 `missing` 之类），把 CatalogList 的 `cards` 计算改成服务端过滤即可，`missingFilter.js` 无需改动。
4. **URL 参数**：两页新增 `missing=1`（与既有查询参数不冲突），若 C 后续统一路由参数命名，注意别与 `domain/sets` 的 `missing` 语义混淆。

---

## 5. 本地与台账核验补记

- 工作区混有其它会话（C/D/E/F 等）的未提交改动，本会话只用 `git add` 自己的 5 个路径，未使用 `git add -A`。
- 临时脚本（dev-board REST 调用助手、请求体）落 `temp/`（不入库）；构建锁 `.dev-board/locks/web-build.lock` 用完即删。
- 提交信息带 `plan-50`，提交哈希见交付说明（`git log -1`）。
