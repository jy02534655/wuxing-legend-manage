# 交接 · P2 长尾会话 P → 会话 C（AB-PLAN-34：素材中心覆盖度与缺图归因看板）

> 写入者：会话 P（只写 `web/src/views/Media.vue`、`web/src/lib/mediaCoverage.js`、`tests/media_coverage.test.mjs`、本文件）。
> 契约来源：`docs/并行开发分工-长尾补齐四会话-2026-12-30.md` §4（P-1～P-3）、§5（端口 5285）、§6（`AB-REQ-38` / `A140` / `AB-PLAN-34`）。
> 更新时间：2026-12-30。

## 1. P-1～P-3 交付状态

| 任务 | 状态 | 文件 | 说明 |
|---|---|---|---|
| P-1 覆盖度看板 | **完成** | `asset-board/web/src/lib/mediaCoverage.js`、`asset-board/web/src/views/Media.vue` | Media.vue 顶部只读「素材覆盖度看板」：7 个分组（道具图标 R 层 / 道具图标 Demo 层 / 怪物头像 R 层 / NPC 头像 R 层 / NPC 头像 Demo 层 / 技能图标 / 地图缩略图）显示 命中 / 总数 / 覆盖率 / 缺图数 / 缺图原因 / 未命中归因 / 与复算基线是否一致；缺图用条纹占位块（`▧` + 原因 + `#biz_key`）显式标注，不借用任何其他图 |
| P-2 缺图归因与导出 | **完成** | 同上 | 「缺图归因 · missing_media」卡片：51 条（49 `card.icon` + 2 `divination.icon`）按 **分类**（全部 / card / divination）、**原因**（全部 / missing_media）、关键字筛选；表格展示 分类 / biz_key / 字段 / 原始 `res://` 路径 / 原因；「复制清单」（制表符文本）与「导出 CSV」（BOM + CRLF，Blob 本地下载）；固定提示「真实缺文件，不可在本管理台补齐」 |
| P-3 回归与交接 | **完成** | `asset-board/tests/media_coverage.test.mjs`（5285）、本文件 | 90 断言全绿 exit 0（见 §4）；`npm run build` exit 0；脚本已登记并关联 `AB-PLAN-34`；`test_run` passed |

### 1.1 覆盖度口径（全部来自现有只读接口，无新增后端）

取数路径与 Media.vue 完全一致：

| 分组 | 数据源 | 命中判据 | 复算结果 | 缺图原因 |
|---|---|---|---|---|
| 道具图标（R 层 `original_item`） | `GET /api/assets?category=original_item&columns=image,...` | `preview_path` 非空（后端 `resolvePreview` → `assets/ui/icons/item_store/store_<image>.png` 存在） | **1496 / 1599（93.6%）**，缺 103 | `no_icon` |
| 道具图标（Demo 层 `item`） | `GET /api/assets?category=item` | `preview_path` 非空（`assets/ui/icons/item/<item_id>.png`） | **180 / 297（60.6%）**，缺 117 | `no_icon` |
| 怪物头像（R 层 `original_monster`） | `GET /api/assets?category=original_monster` | `preview_path` 非空（`monster_faces/export-manifest.json` 的 `index`） | **43 / 410（10.5%）**，缺 367 | `no_face` |
| NPC 头像（R 层 `original_npc`） | `GET /api/assets?category=original_npc&columns=image` + `GET /api/media` 的 `npc_face` 文件名 | `image` → `frame_<index:06d>` ∈ media `npc_face` 名称集合 | **99 / 170（58.2%）**，缺 71 | `no_face` |
| NPC 头像（Demo 层 `npc`） | `GET /api/assets?category=npc` | `preview_path` 非空（`npc_image` → `npc_faces/export-manifest.json`） | **12 / 47（25.5%）**，缺 35 | `no_face` |
| 技能图标（`skill`） | `GET /api/assets?category=skill` | `preview_path` 非空（`assets/ui/icons/skill_2x/<slug>.png`，AB-PLAN-21） | **109 / 109（100%）** | — |
| 地图缩略图（`map`） | `GET /api/assets?category=map` | `preview_path` 非空（`assets/maps/<pack>/atlases/00_000.png`） | **48 / 234（20.5%）**，缺 186 | `no_atlas` |
| 引用缺文件 `missing_media` | `GET /api/validate?code=missing_media` | `code=missing_media` 的 issue | **51 条** = 49 `card.icon` + 2 `divination.icon` | `missing_media` |

- 合计 1987 / 2866（69.3%），缺图 879；素材索引 1115 个文件（`npc_face` 91 · `monster_face` 141）。
- 看板每组带「✓ 与复算基线一致（评审 §0.4 / AB-PLAN-21 / 2026-12-30 实测）」，基线常量在 `lib/mediaCoverage.js` 的 `REVIEW_BASELINE`；**数据变化时页面如实显示「≠ 基线 x/y」**，不会自动改写基线。

### 1.2 R 层 NPC 头像的特殊口径（重要，请 C 复核）

- 后端 `core/preview.js` 的 `resolvePreview` **尚无 `original_npc` 规则**，`/api/assets?category=original_npc` 的 `preview_path` 恒为空、`/api/domain/original-npcs` 的 `image` 恒为 `{ missing:true, reason:'no_face' }`（`routes/domain.js` 的 `originalNpcCard` 硬编码）。
- 因此覆盖度看板对 `original_npc` 改用：`/api/assets?category=original_npc&columns=image` 的 `image` 字段 对照 `/api/media` 中 `meta.group=npc_face` 的文件名 `frame_<index:06d>`。
- 该对照是**精确映射而非启发式**：实测 `assets/ui/npc_faces/export-manifest.json` 与 `monster_faces/export-manifest.json` 的全部帧 `index` 与文件名 `frame_<index>.png` **一一对应（91/91、141/141，0 例外）**，测试已断言；复算结果 **99/170** 与评审 §0.4 一致。
- 未改后端（`preview.js` 非本会话所有）。建议 C 后续在 `preview.js` 补 `original_npc` 规则（`image` → manifest index → 文件存在），届时看板可去掉这一特例（`lib/mediaCoverage.js` 的 `COVERAGE_GROUPS[original_npc].faceFromMedia` 置 `false` 即可走统一 `preview_path` 口径）。

### 1.3 未命中归因（P-2 要求的「源数据缺失 vs 索引未命中」）

`evalAssetCoverage` 对缺图资产再分两类并计数展示（每组卡片下方一行）：

| 分组 | 源数据缺失（索引字段为空） | 索引未命中 / 文件缺失（有索引但文件或 manifest 未命中） |
|---|---:|---:|
| 道具图标（R 层） | 0 | 103 |
| 道具图标（Demo 层） | 0 | 117 |
| 怪物头像（R 层） | 0 | 367 |
| NPC 头像（R 层） | 0 | 71 |
| NPC 头像（Demo 层） | 32 | 3 |
| 地图缩略图 | 4 | 182 |

结论：R 层 3 组「源数据缺失 = 0」，即源数据都有 `image` 索引，缺图全部是**图标/头像文件本身不存在**（不是索引未命中）；Demo 层 NPC 主要是源数据无 `npc_image`（32/35）。

### 1.4 missing_media 51 条（与巡检 §4 一致）

- 49 条 `card.icon`：`res://resources/data/cards/icons/card_<biz_key>.png`（biz_key 9001–9012、9101–9103、9201–9210、9301–9308、9401–9408、9501–9508）。
- 2 条 `divination.icon`：`res://resources/data/divination/icons/fortune_9101.png`、`fortune_9102.png`。
- 测试逐条核对 **51/51 在真实游戏仓磁盘上确实不存在**（`fs.existsSync` 全 false），所以页面固定提示「真实缺文件，不可在本管理台补齐」，只读展示/导出，**不新建、不替换、不借用其他图标**。
- 导出格式：
  - CSV：表头 `分类,biz_key,字段,缺图原因,原始路径,资产ID,校验消息`，`\uFEFF` BOM + CRLF，RFC4180 转义；全量 = 1 表头 + 51 行，按 card 筛选 = 1 + 49 行。
  - 复制清单：首行 `# missing_media N 条（真实缺文件，不可在本管理台补齐…）`，其后每行 `分类\tbiz_key\t字段\t原因\tres://路径`。

### 1.5 缺图显式占位（不冒充）

- 覆盖度看板：每组缺图样本（最多 3 个）用条纹占位块 `▧ + <reason> + #biz_key`，只标原因不显示任何替代图。
- 素材网格：`<img>` 加载失败（`@error`）→ 该卡片改显 `▧ 缺图 · load_error` 占位，不再显示破图，也不换别的图。
- 纯函数层：`evalAssetCoverage` 只看本资产自身的 `preview_path` / 索引字段，**没有任何回退到其他素材的分支**。

## 2. 红线自查

- 未修改 `asset-board/server/src/routes/media.js`（K 独占）、`core/mediaIndex.js`、`routes/domain.js`、`core/preview.js`、`routes/validate.js` 等任何后端文件；未改 `tests/run_all.mjs`、`web/src/router.js`、`navigation.js`、`App.vue`。
- 未写真实游戏仓（`E:/游戏/我的传奇`）：仅 `fs.existsSync` / 读 JSON 做只读复算；测试的服务与数据都在系统临时目录（`ASSETBOARD_DATA_DIR`），跑完删除。
- 未新增图标素材、未新增依赖（`package.json` 未改）。
- 未重启 5280 活服务（只做了 `npm run build`，5280 直接服务 `web/dist`，页面实测见 §4）；未改 dev-board 库文件（只走 REST API）。

## 3. 交接给 C 的观察 / 建议（均未自行改动）

1. **`resolvePreview` 缺 `original_npc` 规则**（§1.2）：建议在 `core/preview.js` 补一条 `original_npc`（`image` → `npc_faces/export-manifest.json`），同时 `routes/domain.js` 的 `originalNpcCard` 改为用 `resolvePreview`，可顺带修掉原版 NPC 列表「全部缺头像」的显示。补完后 `lib/mediaCoverage.js` 的 `original_npc.faceFromMedia` 可置 `false`，看板自动改走 `preview_path`，结果仍为 99/170。
2. **`/api/assets?category=X` 不带 `page/limit` 时返回全量**（`paginated:false`），看板依赖这个行为取全量（`original_item` 1599 条 / `map` 234 条等，实测单次 0.02–0.41s，9 个请求并发 < 1.5s）。若后续 K 对 `/api/assets` 加「强制分页」上限，看板需改为按 `total` 翻页，请知会。
3. **看板是全量口径**，不随下方 kind/group/q 浏览筛选变化（页面已写明）；刷新素材索引（`POST /api/media/index`）后点「重新复算」即可更新。
4. **`/api/validate?code=missing_media` 不带分页参数时返回全部 51 条**（`summary` 仍是全量 55 条口径），看板只取 `issues`。
5. **基线常量**：`REVIEW_BASELINE` 记录 2026-12-30 的复算基线（评审 §0.4 + 本次实测），后续补素材后数字会变，页面会如实显示「≠ 基线」，届时应由对应计划更新基线而非让测试静默通过（`tests/media_coverage.test.mjs` 的 C 段断言会随之失败，属预期提示）。

## 4. 测试、构建与登记

- 脚本：`asset-board/tests/media_coverage.test.mjs`（端口 5285，`MEDIA_COVERAGE_TEST_PORT` 可覆盖；自起临时服务 + 临时项目夹具）。
- 断言分布：A 纯函数 40 条（原因归一 / 覆盖度模型 / 归因 / CSV 与复制清单格式 / 合成数据总装）→ B 页面源码 14 条（只读接口、无写请求、看板与占位、筛选/复制/导出、F 的 skill_icon 与帧动画保留）→ C 真实数据只读核对 36 条（7 组覆盖度、归因、独立复算、51 条 missing_media、导出、summary）。
- 本地直跑：`node asset-board/tests/media_coverage.test.mjs` → **通过 90 / 失败 0，exit 0，约 38s**。
- `cd asset-board/web && npm run build` → **exit 0**（`✓ built in 7.38s`，产物 `dist/assets/index-BGlpVVdn.js`）。
- dev-board 登记：
  - 脚本 `script_3a8ae533-95e3-4aba-bdfc-b6d904d3aa71`（integration，`node "E:/游戏/我的传奇管理台/asset-board/tests/media_coverage.test.mjs"`，timeout 300）
  - 关联 `link_396b3da6-f5d8-40e1-9367-b5493e07625a`（`source_type=plan` → `AB-PLAN-34`，`relation_type=verify`）
  - `test_run` `run_1b00e347-fe89-4b1e-a5d8-dfc243fbe79f`：**status=passed，exit_code=0，耗时 34.4s**，日志 `.dev-board/logs/run_1b00e347-fe89-4b1e-a5d8-dfc243fbe79f.log`（末行「结果：通过 90 / 失败 0」）
- 5280 页面实测（只读浏览，新构建的 `web/dist` 已被 5280 直接服务）：`#/media` 覆盖度看板 7 组数字与基线全部「✓ 一致」，合计 1987 / 2866（69.3%）；缺图归因卡片 51 条（card 49 · divination 2，字段 icon 51），表格 51 行、原始 `res://` 路径与 biz_key 完整；「复制清单」「导出 CSV」按钮可用；下方素材浏览 1115 个、技能图标 skill_icon 选项与帧动画预览代码原样保留。

## 5. `run_all.mjs` 断言清单（仅 C 可写，建议并入）

- 纯函数（直接 `import { ... } from '../web/src/lib/mediaCoverage.js'`）：
  - `normalizeReason` 四类原样、其余 `unknown`；`reasonLabel('no_icon')==='图标缺失'`、`reasonLabel('missing_media')==='引用文件缺失'`；
  - `faceName(56)==='frame_000056'`、`faceName('')===''`；`fmtRate(1496,1599)==='93.6%'`、`fmtRate(0,0)==='—'`；
  - `evalAssetCoverage`：`preview_path` 非空 → hit；`image` 空 → `source_missing`；`image` 有值无文件 → `index_miss`；`original_npc` 用 `ctx.npcFaces` 命中/未命中；
  - `buildMissingMedia` 只收 `code==='missing_media'`，`res_path` 由 `message` 提取 `res://...`；`filterMissingMedia` 按 category / reason / q；
  - `missingMediaToCsv`：`\uFEFF` 开头、CRLF、表头 `分类,biz_key,字段,缺图原因,原始路径,资产ID,校验消息`、行数 = 1 + N；`missingMediaToText` 首行含「不可在本管理台补齐」。
- 页面源码（不占端口）：
  - `Media.vue` 引入 `../lib/mediaCoverage.js`，调用 `api('/media')`、`api('/validate?code=missing_media')`、`api('/assets' + qs({ category: g.key, columns: COVERAGE_COLUMNS }))`，无 `method: 'POST'|'PUT'|'DELETE'`；
  - 含 `缺图 {{ g.missing }}`、`{{ g.reason }}`、`class="ph"`、`缺图 · load_error`、`复制清单`、`导出 CSV`、`new Blob(`、`MISSING_MEDIA_NOTICE`；
  - 保留 `<el-option label="技能图标 skill_icon" value="skill_icon" />`、`api('/media/frames?path='`、`switchAction`、`stepFrame`、`anim.fps`（F 的能力不倒退）。
- 真实数据（可选，走 5280 只读或临时服务）：`original_item` 1496/1599、`item` 180/297、`original_monster` 43/410、`original_npc` 99/170、`npc` 12/47、`skill` 109/109、`map` 48/234；`/api/validate?code=missing_media` 51 条 = 49 card + 2 divination。

## 6. 提交与闭环

- 提交：`357d0a2` — `plan-34: P 会话素材中心覆盖度看板与 51 条 missing_media 归因导出（mediaCoverage 纯函数 + tests/media_coverage.test.mjs 90/0，run_1b00e347 passed）`，仅含本会话 4 个文件：`asset-board/web/src/views/Media.vue`、`asset-board/web/src/lib/mediaCoverage.js`、`asset-board/tests/media_coverage.test.mjs`、`docs/交接-P2-P到C.md`（未 `git add -A`）。
- dev-board：`AB-PLAN-34` → `done`（3/3 checklist 已勾，closure_gaps=[]）；`AB-REQ-38` → `已实现`；`A140` → `已验证（2026-12-30）`；脚本 `script_3a8ae533-95e3-4aba-bdfc-b6d904d3aa71` 关联 `link_396b3da6-f5d8-40e1-9367-b5493e07625a`；`test_run run_1b00e347-fe89-4b1e-a5d8-dfc243fbe79f` passed。
- 需求台账 / 验收清单的变更由 dev-board 回写（只动 AB-REQ-38 与 A140 两行），未随本次提交（与其他会话一致，留给台账同步提交）。
