# 交接 P2 · CV → C：CN-R7 归属登记指纹补齐 + CN-R9 asset_manager README 纠偏（AB-PLAN-116 / AB-REQ-120 / A222 / AB-068）

> 会话 CV，2026-12-30 22:33–23:00（+08:00）。依据 `docs/并行开发分工-合规缺口修复四会话-2026-12-30.md` §4、`reports/权限与写路径合规审计-2026-12-30.md` §2（CN-R7 / CN-R9）、`docs/文件权威源归属.md` §2.5、`AGENTS.md` 第二/三/六/七/八节及自定义约束一～四。
> 独占交付：`docs/文件权威源归属.md`（§2.5 指纹列 + 4 个 JSON 登记）、`asset-board/tests/ownership_guard.test.mjs`（断言同步翻转）、`tools/asset_manager/README.md`（只读口径）、`asset-board/tests/ownership_fingerprint_complete.test.mjs`（新，5200）、`docs/交接-P2-CV到C.md`（本文件）。
> 红线自查：**未修改任何游戏仓源文件内容**（`resources/data/**` 5 个实测文件 sha256 前后一致）；仅改 `tools/asset_manager/README.md` 文档口径（任务指定）；未改 `ownershipGuard.js` / `publisher.js` / 导入路由等服务代码；未重启 5280/5180；未写真实项目库（测试用隔离临时项目 + 5200 服务）；未手工改 `test_run.status`；未直改 `.dev-board` 库。

## 1. 开工与范围

- 开工经 `PUT /api/plans/plan_754e6f21-e09f-4e26-a5a1-090682b51968` 将 `AB-PLAN-116` 由 `planning` 置为 `in_progress`（对应 `AB-REQ-120` / `A222` / Bug `AB-068`）。
- 只读取证范围：`docs/文件权威源归属.md` §2.5、`asset-board/server/src/core/ownershipGuard.js`、`asset-board/server/src/core/formatFingerprint.js`、`asset-board/tests/ownership_guard.test.mjs`、`E:/游戏/我的传奇/tools/asset_manager/{README.md,server/server.js}`，以及 `E:/游戏/我的传奇/resources/data/**` 对应源文件（只读实测）。
- 本轮未新增需求/Bug：CN 审计已建 `[AB-068]`（`bug_4c77e0f2-a06e-4688-a3e3-4afae9767a25`，`open`），本会话按 Bug 先行流程修复后更新为 `fixed` + `fix_info`。

## 2. 修复内容

### 2.1 CN-R7：§2.5 指纹列补齐 + 4 个未登记 JSON 登记

- `docs/文件权威源归属.md` 版本 `v1.12 → v1.13`；`### 2.5` 表新增「格式指纹（实测）」列（6 列），逐行按只读实测填写四项（缩进字符与宽度 / 换行风格 / 末尾换行 / BOM）：
  - 既有 JSON 行补齐：`achievements/*.json`（8 个，其中 `series.json` 实测 **CRLF / 无尾换行**）、`codex/codex_monster.json`（**CRLF / 有尾换行**，原「三卷合一行」拆为 3 行）、`codex/codex_npc.json`、`codex/codex_area.json`、`codex/groups.json`、`original/items.json`（**LF / 无尾换行 / 无 BOM**）、`original/monsters.json`（TAB / LF / 无尾换行，与 §2.2 一致）。
  - 新增登记 4 个 JSON（全部 **SPACE(2) / LF / 无 BOM**）：
    | 文件 | 规模 | 末尾换行 | 归属 / 可写 | 台账分类 |
    |---|---|---|---|---|
    | `maps/index.json` | 234 ids | ✗ | asset-board 独占 / **只读**（导入扫描只读，不写回） | 无独立分类（`map` 素材域只读索引） |
    | `codex/geo_rules.json` | 1 份规则（13 顶层键） | ✓ | asset-board 独占 / **只读**（`codex` 派生域前置） | 无独立分类 |
    | `codex/rewards.json` | 11 档 | ✓ | asset-board 独占 / **只读**（D-2 草案，体验默认值） | 无独立分类 |
    | `codex/volumes.json` | 4 卷 | ✓ | asset-board 独占 / **只读** | 无独立分类 |
  - `.tres` 行与通配行标注 `—（.tres，不走 JSON 指纹体检）`，不进入 `detectFingerprint` 比对（避免通配路径被误判「文件缺失」）；A5 的 5 个 `.tres` 数值表原有指纹描述保留在单元格文字与下方说明中。
  - 同步更新 §3：新增「逐文件登记值」引用段（§2.1/2.2/2.3/2.5/2.6/2.7/2.8 指纹列为登记值，§2.5 本次补齐说明）。
- `buildOwnershipReport` 复算（真实项目只读，`managedRelPaths = deriveManagedRelPaths`）：
  - 修复前：`registered=20 / unregistered=26 / fingerprint_mismatch=0`（CN 审计基线）。
  - 修复后：**`registered=37 / unregistered=7 / fingerprint_mismatch=0`**；`unregistered` 仅剩 7 条未纳管 `.tres` / 通配条目（`skills/skill_sword_slash_01.tres`、`maps/*.tres`、`monsters/*.tres`、`codex/codex_card_*.tres`、`dungeons/dungeon_cave_1.tres`、`npcs/teleport_profiles/region.tres`、`*.tres`），**没有任何 `.json`**。
  - 未改 `ownershipGuard.js`：解析仍按文档列读取，未硬编码清单、未放宽 `strict` 语义。

### 2.2 CN-R7：`ownership_guard.test.mjs` 断言同步翻转（不弱化其余安全断言）

- O1：`original/items.json` 由「无显式指纹」翻转为「带显式指纹且四项与实测一致」。
- O2：新增断言 `registered` 含 `original/items.json` 与 4 个补登 JSON；保留「篡改换行 → fingerprint_mismatch」「registered 不再含」等安全断言。
- O3：由「items.json 在 unregistered」翻转为「不再在 unregistered / 4 个补登 JSON 不在 / unregistered 无任何 `.json` / 仅剩 `.tres` 且 `registered=true`」。
- O4：由「preflight unregistered 含 items.json」翻转为「不含 items.json 与 4 个补登 JSON」；**保留**「conflicts 仍保留未纳管 `.tres` 的 unregistered 告警（未放宽 strict 语义）」。
- O5～O7（锁冲突 409、持锁禁止导入、非 strict 兼容、幂等、真实仓零写入）**逐条保留未改**。

### 2.3 CN-R9：`tools/asset_manager/README.md` 纠偏为只读口径

- 与 `server/server.js:42-75` 对齐（4 个数据域全部 `writable: false`，无 `writable: true`）：
  - 简介改为「当前为**只读模式**（全部域 `writable: false`）」；
  - 安全模型表补充「当前 4 个数据域全部 `writable: false`，即使配了令牌 `PUT` 也返回 400（无可用写域）」；
  - 「写路径」标题标注「当前全部域只读，写路径休眠」；
  - `## 首期功能` 表 4 行全部 `❌ 只读`（怪物数值 / 装备属性注明「已归 asset-board 独占，本工具侧只读」，并写清 `original/**` 是运行期唯一数据源、故不提供写回），删除「编辑弹窗保存后直接回写原 JSON」的旧说明；
  - 保留写路径/格式指纹代码说明为「仅将来某域重新 `writable: true` 时生效」。

## 3. 测试与实测证据

| 测试 | 命令 | 结果 |
|---|---|---|
| 新增 CV 探针 | `node asset-board/tests/ownership_fingerprint_complete.test.mjs` | **通过 61 / 失败 0**（exit 0，端口 5200 隔离临时项目；V1 文档结构 / V2 实测=登记 / V3 复算 / V4 strict 不新增 unregistered / V5 README 与 server.js 一致 / V6 真仓 sha256 前后一致） |
| 断言翻转回归 | `node asset-board/tests/ownership_guard.test.mjs` | **通过 29 / 失败 0**（exit 0，端口 5293；O5 锁/strict 409、O6 非 strict 幂等、O7 真实仓零写入均保留通过） |

- 新增脚本 `ownership_fingerprint_complete.test.mjs` 覆盖点：
  1. §2.5 表头含「格式指纹」列；4 个新登记与 `original/items.json` 解析出显式指纹；成就 8 + codex 4 JSON 均有显式指纹；4 个新登记行标注只读；版本 v1.13 注明 AB-PLAN-116；
  2. `detectFingerprint` 只读实测与登记值逐项一致（含 `maps/index.json` LF/无尾换行/无 BOM）；
  3. `buildOwnershipReport`：`fingerprint_mismatch=0`、`registered>=37`、4 个新登记与 `original/items.json` 在 `registered`、`unregistered` 无任何 `.json`；
  4. 隔离临时项目 + 5200 服务：`GET /api/import/preflight` 的 `unregistered` 与直算基线一致且无 `.json`；`POST /api/import?strict=1` 仍返回 409（未纳管 `.tres` 未被放过，语义未放宽），409 错误不含 5 个已补齐文件、不含任何 `.json` 路径、未执行导入；篡改临时副本 `codex/geo_rules.json` 换行后 `fingerprint_mismatch` 命中（登记指纹仍强制比对）；
  5. README 与 `server.js` 口径一致：4 域全 `writable:false` 且无 `writable:true`，README 4 行全 `❌ 只读`，无旧「怪物/装备 ✅」口径；
  6. 真实游戏仓 5 个源文件 sha256 前后一致（只读，未写入）。

## 4. 脚本登记 / 关联 / test_run / 台账（真实记录）

- 脚本登记 `POST /api/scripts`：`script_10a269cf-c0f9-42f8-a459-c14f62f981f1`（名称：CV 归属指纹完整性探针（ownership_fingerprint_complete.test.mjs，5200）；`type=integration`，`timeout=240`，`retry_policy={}`）。
- 计划关联 `POST /api/links`：`link_11fce787-0cc6-482f-8e0f-b8df15ce5c58`（`source_type=plan`，`source_id=plan_754e6f21-e09f-4e26-a5a1-090682b51968`，`relation_type=verify`）。
- dev-board 触发 `POST /api/test-runs/run/script_10a269cf-c0f9-42f8-a459-c14f62f981f1`（`plan_id=plan_754e6f21-e09f-4e26-a5a1-090682b51968`）：`run_1de5e6ce-f85b-44ae-b5d8-5d1cc59d0ada` → **status=passed / exit_code=0 / duration_ms=5956**，`env_fingerprint={os:win32-x64,node:v24.24.0,python:Python 3.13.7,git_head:eb64d5d8a62677a7700454100a186654fba57bd4,git_dirty:true}`，输出 `ownership_fingerprint_complete.test.mjs: 通过 61 / 失败 0（端口 5200）`（脚本经 dev-board 在隔离临时项目 + 5200 自起服务完成，日志见 `.dev-board/logs/run_1de5e6ce-f85b-44ae-b5d8-5d1cc59d0ada.log`）。
- `AB-PLAN-116`：`in_progress` → 测试 passed 后置 `done`（checklist 3 项回填）；`A222` 经 `PUT /api/acceptance/A222` 回填「已验证」；`[AB-068]` 置 `fixed` + `fix_info`（含修复日期 / 涉及文件 / 验证命令与结果 / 提交哈希）。状态与回填结果见下方 §6 提交记录与 dev-board 台账。

## 5. 待决策项（交 C / 用户）

1. **strict=1 的剩余 409**：补齐后 `unregistered` 仍有 7 条未纳管 `.tres` / 通配条目（均 `registered=true`、无指纹，属只读 `.tres`，原口径就不走 JSON 指纹体检）。`strict=1` 导入在真实仓仍会因它们返回 409；本次按分工**未改** `ownershipGuard.js` 的判定口径与既有 `.tres` 登记方式。若后续希望 `strict=1` 在完整登记后放行，需单独建需求决定「通配/`.tres` 行是否跳过 unregistered 判定」或为单文件 `.tres` 补指纹——属服务代码改动，请 C 统一排期。
2. **4 个新登记 JSON 的归属口径**：当前登记为「asset-board 独占 / 只读（不写回）」，`publisher.WRITABLE` 外；如后续要把 `codex/{geo_rules,rewards,volumes}.json` 或 `maps/index.json` 纳入可写发布链，需另立需求并补写回/回滚/指纹保真测试。
3. **游戏仓 README 改动提交**：`E:/游戏/我的传奇/tools/asset_manager/README.md` 已按 CN-R9 修改（`git status` 显示 `M`）；按分工 CV 只提交管理台仓库独占文件，游戏仓改动请 C 统一纳入游戏仓提交（或由用户决定是否单独提交），本会话**未提交游戏仓**。
4. **文档漂移复核**：`docs/数据字典-2026-12-30.md`、`docs/交付门禁核验-2026-12-30.md` 若引用 `unregistered=26` 基线，请 C 在收口时按本交接 §2.1 的 `37/7/0` 更新（本次未改，非 CV 独占写范围）。

## 6. 提交

- 主提交：`cd66c93`（`docs(ownership): CN-R7/R9 归属指纹列补齐与 asset_manager 只读口径`，仅 `git add` 本会话 4 个独占文件：`docs/文件权威源归属.md`、`asset-board/tests/ownership_guard.test.mjs`、`asset-board/tests/ownership_fingerprint_complete.test.mjs`、`docs/交接-P2-CV到C.md`；`tools/asset_manager/README.md` 位于游戏仓，未随管理台提交；commit message 内联 `plan-116` / `AB-068` / `AB-PLAN-116` / `AB-REQ-120` / `A222`）。
- 回填提交：本交接文档回填哈希与台账状态（`docs(handoff): CV 交接回填主提交哈希 cd66c93（plan-116 / AB-068）`）。
- dev-board 台账回填结果（真实记录，未直改库）：`[AB-068]` → `fixed`（`fix_info` 含 fix_date/commit/files/change/verify/plan_ref）；`AB-PLAN-116` → `done`（checklist 3 项 ☑，`test_run` passed 记录 `run_1de5e6ce-f85b-44ae-b5d8-5d1cc59d0ada`）；`A222` → `已验证（2026-12-30；run_1de5e6ce-… passed；AB-PLAN-116 / AB-REQ-120 / AB-068 fixed；registered=37 / unregistered=7(仅 .tres) / fingerprint_mismatch=0）`（dev-board 自动回写共享文件 `docs/验收清单.md`，不随本会话提交）。
