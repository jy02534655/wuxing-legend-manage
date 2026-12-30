# 交接 · P2 会话 V → 会话 C（AB-PLAN-40：`resolvePreview` 补 `original_npc` 头像规则）

> 写入者：会话 V（只写 `server/src/core/preview.js`、`tests/preview_original_npc.test.mjs`、本文件）。
> 契约来源：`docs/并行开发分工-集成前补齐四会话-2026-12-30.md` §0/§2/§5/§6；`AB-REQ-44` / `A146`；`docs/交接-P2-P到C.md` §3.1。
> 更新时间：2026-12-30。

## 1. V-1 / V-2 交付状态

| 任务 | 状态 | 文件 / 位置 | 说明 |
|---|---|---|---|
| V-1 `original_npc` 规则 | **完成** | `asset-board/server/src/core/preview.js` | 新增分支：`data.image` → `loadFaceManifest(projectPath, 'npc_faces')` → `assets/ui/npc_faces/<file>`；命中 `{ kind:'face', path:'assets/ui/npc_faces/frame_XXXXXX.png', missing:false, reason:'' }`，缺图/空 image/未命中/文件缺失统一 `{ kind:'face', path:'', missing:true, reason:'no_face' }` |
| V-2 不回退 + 缓存复用 | **完成** | 同上 | 仅精确 index 映射，无模糊匹配、不借用其他 NPC 头像；调用与 `npc` 规则同一个 `loadFaceManifest` 缓存（按 absPath + mtimeMs 失效）；空/非法 `image` 直接返回 `no_face`，连 `statSync` 都跳过 |

- 返回值口径与 `npc` / `original_monster` **完全一致**：`resolvePreview` 返回 `path`（相对路径），由调用方（如 `domain.js` 的 `previewImage`）转成卡片 `{ url, missing, reason }`；缺图时 `path=''`、`url=''`、`reason='no_face'`。
- 真实 170 个 R 层 NPC（`resources/data/original/npcs.json` 的 `npcs`）实测：**99 命中 / 71 `no_face`**，与 P 的覆盖基线（`REVIEW_BASELINE.original_npc = 99/170`）及 `faceName` + media `npc_face` 文件名独立复算完全一致；170 条连续解析**只读 1 次** `npc_faces/export-manifest.json`。

## 2. 给 C 的集成改法（均未自行改动）

### 2.1 `routes/domain.js` 的 `originalNpcCard` 一行改法（C 独占）

`asset-board/server/src/routes/domain.js:989` 的 `originalNpcCard(project, row)` 当前硬编码：

```js
    image: { url: '', missing: true, reason: 'no_face' },
```

把这一行改为复用同文件已有的 `previewImage(project, project.id, 'original_npc', data)`（`domain.js:36`，内部已调用 `resolvePreview` 并把 `path` 转 `mediaFileUrl`）：

```js
    image: previewImage(project, project.id, 'original_npc', data),
```

改完后：
- `/api/domain/original-npcs` 与 `/api/domain/original-npcs/:key` 的 99 个 NPC 自动带真实头像 URL，71 个仍显式 `{ url: '', missing: true, reason: 'no_face' }`，不借用其他头像；
- `/api/assets?category=original_npc` 的 `preview_path` 也由 `routes/assets.js:123` 自动填为 `assets/ui/npc_faces/frame_XXXXXX.png`（99/170），无需改 `routes/assets.js`；
- `/api/search` 与 `/api/p2/search` 同样走 `resolvePreview(project.path, row.category, data)`，自动生效。

> 提示：`asset-board/server/src/routes/p2Original.js:75` 的 `originalNpcCard(row)` 也有一处硬编码 `image: { url:'', missing:true, reason:'no_face' }`，该文件非 V 独占、未改动；若 C 一并整理 `/api/p2/original-npcs`，需给它传入 `project.path` 后调用 `resolvePreview`（同一口径），或交由对应文件所有者处理。

### 2.2 `lib/mediaCoverage.js` 的 `faceFromMedia` 建议（P 已定稿，V 未改）

C 集成 2.1 后，把 `asset-board/web/src/lib/mediaCoverage.js:30` 中 `original_npc` 分组的 `faceFromMedia: true` 移除或置 `false`：

```js
  { key: 'original_npc', label: 'NPC 头像', layer: 'R 层 original_npc', reason: 'no_face', sourceField: 'image' },
```

看板即自动改走统一 `preview_path` 口径（`evalAssetCoverage` 的 `faceFromMedia` 分支不再启用），结果仍为 **99 / 170（58.2%）**、缺 71、原因 `no_face`，与 `docs/交接-P2-P到C.md` §1.2 的建议一致。`tests/media_coverage.test.mjs` A 段使用自行构造的 `faceFromMedia: true` 分组对象测试旧分支，C 段从 `/api/assets` 复算仍为 99/170，不受影响。

## 3. 红线自查

- 只改 `asset-board/server/src/core/preview.js`（加 1 条 `original_npc` 分支）、新增 `asset-board/tests/preview_original_npc.test.mjs`、写本文件；**未改 `routes/domain.js`（C 独占）**、**未改 `lib/mediaCoverage.js`（P 已定稿）**、未改 `tests/run_all.mjs` / `web/src/router.js` / `navigation.js` / `App.vue`。
- 未写真实游戏仓 `E:/游戏/我的传奇`：测试仅 `readdirSync` / `readFileSync` / `existsSync` 只读核对；边界用例全部在 `os.tmpdir()` 临时项目里创建并清理。
- 未重启 5280 活服务、未新增图标素材与依赖、未直接改 `.dev-board` 库（只走 REST API）。

## 4. 测试、构建与登记

- 脚本：`asset-board/tests/preview_original_npc.test.mjs`（预留端口 5278，`PREVIEW_ORIGINAL_NPC_PORT` 可覆盖；真实 170 NPC 只读核对 + 临时项目边界 + 5278 mini http 卡片契约 + 既有规则零回归）。
- 断言分布：A 真实 170 NPC 8 条（99 命中 / 71 `no_face` / 逐条路径与磁盘文件一致 / 与 P 独立复算一致 / 与 `npc` 同口径 / 170 条仅读 1 次 manifest）→ B 临时项目边界 14 条（空 image、null/undefined、非数字、负数、NaN、Infinity、对象、data 非法、manifest 未命中、文件缺失、无与坏 manifest、mtime 缓存失效、与 `npc` 共用缓存）→ C 5278 卡片 `{url, missing, reason}` 3 条 → D 既有规则零回归 5 条（`original_item` 1496/1599、`item` 180/297、`original_monster` 43/410、`npc` 12/47、`skill` 109/109）。
- 本地直跑：`node asset-board/tests/preview_original_npc.test.mjs` → **通过 37 / 失败 0，exit 0**。
- `cd asset-board/web && npm run build` → **exit 0**（`✓ built in 18.48s`，产物 `dist/assets/index-Cz-W8woj.js`）；未重启 5280。
- dev-board 登记：
  - 脚本 `script_31af1449-62f9-4e48-849d-5a96efdf7460`（`integration`，`node "E:/游戏/我的传奇管理台/asset-board/tests/preview_original_npc.test.mjs"`，timeout 300，gate none）
  - 关联 `link_6614561b-9678-42a1-a3a7-c7a822a29835`（`source_type=plan` → `AB-PLAN-40`，`relation_type=verify`）
  - `test_run` `run_e88cd546-877e-4402-914c-cdb1660fa852`：**status=passed，exit_code=0，耗时 627ms**，日志 `.dev-board/logs/run_e88cd546-877e-4402-914c-cdb1660fa852.log`（末行「结果：通过 37 / 失败 0」）。
  - `test_run` `run_31fcf4f6-4685-40c1-aecb-409792130d67`（复核复跑，2026-12-30T07:23:36Z 经 dev-board 门禁触发）：**status=passed，exit_code=0，耗时 565ms**，日志 `.dev-board/logs/run_31fcf4f6-4685-40c1-aecb-409792130d67.log`（末行「结果：通过 37 / 失败 0」）。

### 4.1 复核记录（本会话独立复算，未重复实现）

- 基线独立复算：直接读 `E:/游戏/我的传奇/resources/data/original/npcs.json` 的 `npcs`（对象，需 `Object.values`，共 170 条）与 `assets/ui/npc_faces/export-manifest.json`（91 frames，index 范围 1–901 非连续），按 `index → frame_<index:06d>.png` 映射并逐条校验磁盘存在性 → **命中 99 / `no_face` 71**；71 条全部是 manifest 未命中，**无一条因磁盘文件缺失**；91 个 PNG 全部存在，`frame_<index:06d>` 命名与 manifest `file` 字段 91/91 一致。
- 端到端复核：从 5280 活服务 `GET /api/assets?category=original_npc&limit=200&columns=image` 取真实 170 行 `cols.image`（全非空）逐条走新规则 → **99 命中 / 71 `no_face`**，无异常项；再复刻 §2.1 的 `previewImage` 改法 → 99 条非空 url + 71 条 `{url:'',missing:true,reason:'no_face'}`。
- 零回归：`node asset-board/tests/preview_original_npc.test.mjs` 本地直跑 → **通过 37 / 失败 0，exit 0**；既有 `original_item`/`item`/`original_monster`/`npc`/`skill` 五类规则命中率与改前一致。

## 5. `run_all.mjs` 建议断言（仅 C 可写，建议并入）

- 纯函数（直接 `import { resolvePreview } from '../server/src/core/preview.js'`）：
  - `resolvePreview(SOURCE_PROJECT, 'original_npc', { image: 56 })` → `{ kind:'face', path:'assets/ui/npc_faces/frame_000056.png', missing:false, reason:'' }`；
  - `resolvePreview(SOURCE_PROJECT, 'original_npc', {})` / `{ image: '' }` / `{ image: 9999999 }` → `{ kind:'face', path:'', missing:true, reason:'no_face' }`；
  - 与 `resolvePreview(SOURCE_PROJECT, 'npc', { npc_image: image })` 逐条同口径。
- 真实数据（只读）：`original/npcs.json` 170 条 → `resolvePreview(..., 'original_npc', n)` 命中 99 / `no_face` 71；与 `REVIEW_BASELINE.original_npc` 一致。
- 接口（C 集成 2.1 后）：`/api/assets?category=original_npc` 的 `preview_path` 非空 99 条；`/api/domain/original-npcs` 的 `image.url` 非空 99 条、其余 71 条 `url==='' && missing===true && reason==='no_face'`。

## 6. 提交与闭环

- 计划：`AB-PLAN-40`（`plan_d1cb1e89-d767-433c-8a50-ae499ad333ba`）；需求：`AB-REQ-44`；验收：`A146`；开工已置 `in_progress`，脚本与 `test_run passed` 已落库，闭环完成已置 `done`（`closure_gaps=[]`）。
- 提交：`2bb246d` — `plan-40: V 会话 resolvePreview 补 original_npc 头像规则（170 NPC 99/170，复用 npc_faces 缓存；preview_original_npc.test.mjs 37/0，run_e88cd546 passed）`，仅含本会话 3 个文件：`asset-board/server/src/core/preview.js`、`asset-board/tests/preview_original_npc.test.mjs`、`docs/交接-P2-V到C.md`（未 `git add -A`）。
  - 更正：`a4ef40c` 是 amend 前的游离提交（`git fsck` 报 dangling、分支上不可达），此处已更正为分支上可达的 `2bb246d`。
- 闭环台账：`AB-PLAN-40`（`plan_d1cb1e89-d767-433c-8a50-ae499ad333ba`）已置 `done` 且 `closure_gaps=[]`；`AB-REQ-44` 置「已实现」；`A146` 置「已验证（2026-12-30）」，`method` 已补实测证据；`config.checklist` 三项已勾选（`✓`）。
- 后续提交（同一 plan-40 闭环，均经 dev-board REST 留痕）：
  - `af099b1` — `plan-40: 交接-P2-V到C 补记复核记录并更正提交哈希 2bb246d（复跑 run_31fcf4f6 passed/0，37/0）`：本文件去水印 + §4 补 `run_31fcf4f6` + §4.1 复核记录 + §6 哈希更正。
  - `7166dc0` — `plan-40: 台账闭环 A146 已验证、AB-REQ-44 已实现（dev-board REST 更新，含实测证据）`：`docs/验收清单.md`、`docs/需求台账.md` 各 1 行（A146 状态+method、AB-REQ-44 状态+impl_status），服务端同步写 `change_log`（`cl_my9tg8ez_cvu1gn` / `cl_my9tgbil_j5q3sn`）。
- 遗留观察（不自行处理）：需求侧派生缺口 `no_test_case` 仍显示「计划缺测试用例」，其口径是**需求侧用例库用例组**（`requirement.test_group_ids`）未挂接，与计划侧 `config.test_cases`（本计划 4 条验收用例）不是同一概念；本项目 `AB-REQ-38` / `AB-REQ-21` 等已实现需求同样带此缺口，属用例库统一治理范围，由会话 AM（`AB-PLAN-57` dev-board 闭环缺口核对与 REST 补链）统一处理。
