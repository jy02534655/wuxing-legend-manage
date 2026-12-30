# 交接 P2 · CO → C：AB-064 数值字面量保真纯模块与一行接线方案（AB-PLAN-109 / AB-REQ-113 / A215）

> 写入者：会话 CO（独占写 `asset-board/server/src/core/literalPreserve.js`（新）、`asset-board/tests/literal_preserve.test.mjs`（新）、本文件）。
> 依据：`docs/并行开发分工-字面量保真与环境稳定四会话-2026-12-30.md` §1/§5/§6、`AGENTS.md` 第二/三/六/七/八节、`docs/文件权威源归属.md` §3。
> 红线自查：**未改 `core/publisher.js`**（BF 未移交写权）；未写真实项目库与真实游戏仓（跑前跑后 mtime/size/sha256 零变化）；未重启 5280；未绕过「PUT 草稿 → POST /api/publish/diff 二次确认 → 发布」；未手工改 `test_run.status`。

## 1. 前置确认：BF（AB-PLAN-74）未移交 `core/publisher.js`

开工核查（2026-12-30 22:15–22:20 +08:00）事实：

| 项 | 实测 |
|---|---|
| `AB-PLAN-74`（`plan_fb06f53a-f209-48e7-8bdd-b629301bdb48`） | `status=in_progress`，`updated_at=2026-12-30T09:17:06.787Z`，`test_run_total=0` |
| BF 书面移交 | 不存在 `docs/交接-P2-BF到C.md`；`docs/交接-P2-*.md` 无 BF 移交件 |
| `core/publisher.js` 工作树 | 有 BF 未提交改动（`git diff --stat`：+324 / -116，源文件 mtime 17:47），属 AB-057 发布 diff 缓存实现中 |
| 既有分工纪律 | `reports/C集成挂载清单与冲突矩阵-2026-12-30.md`：publisher.js 为 BF 独占，「BF 完成计划并提交/交接后」方可复验/编辑 |

**结论：BF 未移交，本会话严格不写 `core/publisher.js`**，按分支要求交付纯模块、测试与下方一行接线方案；`AB-064` 待 BF 移交后由接线方执行 §3 并复跑本脚本即可关闭写回路径问题。

## 2. 交付物

| 编号 | 文件 / 记录 | 说明 |
|---|---|---|
| CO-1 | `asset-board/server/src/core/literalPreserve.js`（新） | 纯函数字面量保真模块：跨度级最小替换、N.0/非标准字面量保留、指纹保持、`sourceIndex` 条目哈希口径兼容、安全降级 |
| CO-2 | `asset-board/tests/literal_preserve.test.mjs`（新） | 5207 端口 / `os.tmpdir()` 隔离临时项目；纯模块对拍（真实 `original/items.json` 切片 + 真实 `original/monsters.json` 全量只读样本）+ 真实入口整服务发布→回滚逐字节还原；**48 通过 / 0 失败 / exit 0** |
| CO-3 | `docs/交接-P2-CO到C.md`（本文件） | 一行接线方案 + 验收证据 + 交接复验步骤 |
| 脚本登记 | `script_9180aba3-e999-4dc4-ba93-d51bdf3cd945` | `POST /api/scripts`：`type=integration`，`gate=none`，`timeout=300`，`command=node "E:/游戏/我的传奇管理台/asset-board/tests/literal_preserve.test.mjs"` |
| 计划关联 | `link_0afc2d77-86b6-4d91-b728-da65c5836718` | `POST /api/links`：`source_type=plan` → `plan_6464e8e0-d9f8-472e-bafa-fde09009fc54`，`relation_type=verify` |
| test_run | `run_fa31a43e-2a41-46fa-8b5f-c813f53e566c` | `POST /api/test-runs/run/script_9180aba3-…`（body `plan_id=AB-PLAN-109`）→ **passed / exit_code=0 / 2170ms**，日志 `.dev-board/logs/run_fa31a43e-2a41-46fa-8b5f-c813f53e566c.log`（触发前服务端自动调度，无跳过；未手工改状态） |
| 需求 / 验收 | `AB-REQ-113` / `A215` | 计划已置 `in_progress → done`；`A215` 回填已验证与 run_id |
| Bug | `AB-064`（`bug_ec5c4c56-c6bf-459e-9171-62dc1ce57d08`） | 未重复建 Bug；置 `fixed` + `fix_info`（如实写明 publisher 接线待 BF 移交） |

## 3. 一行接线方案（BF 移交 `publisher.js` 写权后执行）

`asset-board/server/src/core/publisher.js` 的 JSON 写回分支（现第 821–824 行）：

```js
// ① 顶部 import 增加（现第 7 行 import formatFingerprint 旁）：
import { preserveSerialize } from './literalPreserve.js';
// ② publishLocked() 预演段：把
newText = serializeWithFingerprint(json, fp);
//    改成（一行）：
newText = preserveSerialize(originalText, json, fp);
```

- 语义：`preserveSerialize(originalText, json, fp)` 签名即原 `serializeWithFingerprint(json, fp)` 的 drop-in（多传源文 `originalText`）；内部按源文本跨度只替换变化字段字面量、未改子树返回原文切片；指纹（indent/eol/trailingNewline/bom）与 `formatFingerprint.js` 一致并回读校验，非法/异常自动降级回 `serializeWithFingerprint`。
- 零回归边界：`applyToJson`、`computePublishDiff`（条目级漂移判定）、`publish_job` 状态机、BA 发布互斥锁（`acquirePublishLock`）、`rollbackPublish` 换形/漂移检测、`refreshFileHashes`、manifest/change_log 均不改；`.tres` 写回分支（`writeTresFields`）不走该行；回滚从 `.bak` 逐字节还原。
- 接线后预期：`literal_preserve.test.mjs` [CO-2] 的「发布写回非目标行变化有界」观察值由 **13** 变为 **0**（`churn === 0`，当前断言 `0 ≤ churn ≤ floatLiteralLines` 两种状态都通过）；BP 的 `e2e_workflow_drill.test.mjs` S5 目标 2 行之外不再有 N.0 重排行，可把「字节级改动有界」进一步收紧为「恰好目标 2 行」（脚本属 BP/后续维护者，本会话未改）。
- 若 BF 已重构该分支：按语义找 `publishLocked` 里 `else` 的 JSON 写回（`applyToJson(...)` 之后那一行 `serializeWithFingerprint`）替换即可。

## 4. `literalPreserve.js` 模块说明（纯函数，无磁盘/DB 依赖）

| 导出 | 行为 |
|---|---|
| `preserveSerialize(originalText, updatedJson, fp?)` | 主入口：返回新文件文本；仅替换目标字段字面量，未改区域逐字节保留；`fp` 缺省自动 `detectFingerprint` |
| `preserveSerializeDetailed(originalText, updatedJson, fp?)` | 同主入口，返回 `{ text, mode:'preserved'|'fallback', fallback_reason }`（测试/排查用） |
| `parseJsonTolerant(text)` / `scanJsonSpans(text)` / `nodeToValue(node)` / `RawLiteral` | 容错解析：严格 JSON 得普通值；`PackedInt64Array(1, 2, 3)` 等非标准字面量解析为 `RawLiteral`，未改区域原样保留 |
| `formatJsonLiteral(value)` | 单值 JSON 字面量文本（数值规范化 `JSON.stringify` 形态） |

关键口径：

1. **N.0 保真**：数值按数值比较（`1000.0 === 1000`）；未改字段（含目标条目内未改字段）直接返回原文字面量 `1000.0` / `0.0` / `1.0`，同值写回输出与源逐字节相同；只有变化字段替换为新字面量。
2. **非目标行 diff=0**：真实 `original/items.json`（SPACE(2)/LF/无尾换行/无 BOM）单条目写回 `price 1000→1234`、`stats.max_dc 9→12` 实测 changed 仅 2 行（price、max_dc），24 行 N.0 浮点行逐字节不变；多条目同时写回 4 字段 changed 仅 4 行；真实 `original/monsters.json`（TAB/LF）写回 2 字段全量 268331 行中 changed 仅 2 行。
3. **指纹保持**：`detectFingerprint` / `sameFingerprint` 校验输出；另测 CRLF+TAB+BOM+尾换行样本与真实样本一致；输出前 BOM/尾换行按指纹归一。
4. **`sourceIndex.js` 兼容**：未改条目原文字节不变 → `entryHash` / `entryHashFromJson` 哈希不变；目标条目写回后解析值即 `applyToJson` 目标值 → 哈希 = `entryHash(新条目)`；`readEntryFromDisk` 新文件返回一致哈希（测试已断言）。
5. **结构变化**：新增条目/数组长度变化走局部重建（保留未改成员原文切片，指纹保持）；非法源文本安全降级 `fallback` 且仍产出合法 JSON + 指纹。

## 5. 测试结果（2026-12-30，真实执行）

| 测试 | 端口 | 结果 |
|---|---|---|
| `node asset-board/tests/literal_preserve.test.mjs`（手工串行） | 5207 | **通过 48 / 失败 0**，exit 0 |
| 同上（dev-board 官方触发） | 5207 | `run_fa31a43e-2a41-46fa-8b5f-c813f53e566c` **passed / exit 0 / 2170ms** |
| `node asset-board/tests/e2e_workflow_drill.test.mjs`（S5 等复跑） | 5232 | **通过 81 / 失败 0**，exit 0（S5 如实观察 13 行 N.0 重排，≤ 24 行 N.0 源行；接线后应为 0） |
| `node asset-board/tests/publish_transaction_guard.test.mjs` | 5247 | **通过 57 / 失败 0**，exit 0 |
| `node asset-board/tests/publish_fingerprint.test.mjs`（`format_fingerprint` 相关断言） | — | **通过 75 / 失败 0**，exit 0 |

- 隔离与零写入：`literal_preserve` 跑前/跑后真实游戏仓 `original/items.json`、`original/monsters.json`、真实注册库 `server/data/registry.db`、真实项目库 `.asset-board/asset-board.db` 的 mtime/size/sha256 全部相等；临时项目/临时库均在 `os.tmpdir()`，结束时清理；摘要落 `temp/literal-preserve/result.json`。
- 当前发布路径（未接线）如实记录：5207 临时项目真实 `POST /api/publish` 仍由旧 `serializeWithFingerprint` 重排 13 行 N.0（语义/指纹不变，与 AB-064 描述一致）；发布备份 `.bak` 与基线逐字节相等；`POST /api/publish/:id/rollback` 后源文件 `Buffer.equals` 基线、指纹还原、diff=0；模块 `preserveSerialize` 对同一草稿状态输出仅目标 2 行变化、非目标行 diff=0。

## 6. 给 C 的集成提示与复验点

1. **接线前置**：等 BF 完成 `AB-PLAN-74` 并提交/书面移交 `core/publisher.js` 后，按 §3 两行（import + 替换调用）接入；接入前不要基于当前工作树发布真实项目（既有 AB-064 观察仍在）。
2. **接线后复跑**：
   ```powershell
   node "E:/游戏/我的传奇管理台/asset-board/tests/literal_preserve.test.mjs"
   node "E:/游戏/我的传奇管理台/asset-board/tests/e2e_workflow_drill.test.mjs"
   node "E:/游戏/我的传奇管理台/asset-board/tests/publish_transaction_guard.test.mjs"
   ```
   预期：`literal_preserve` 48/0 且日志中 `[观察]` 行消失（churn=0）；`e2e_workflow_drill` 81/0 且 S5 changed=2；`publish_transaction_guard` 57/0。dev-board 触发 `script_9180aba3-e999-4dc4-ba93-d51bdf3cd945` 记录新 run。
3. **台账回写说明**：`AB-064` 置 `fixed` 的 `fix_info` 已如实标注「纯模块/测试/一行接线方案已交付；publisher 写回路径接线因 BF 未移交而待执行」；C 在接线并复跑后建议在 `fix_info.wiring_done` 补记 commit 与 run_id。`docs/需求台账.md`、`docs/验收清单.md` 由 dev-board 服务端自动回写（A215 状态含 run_id），本会话未把这两份共享文档纳入提交，请 C 统一纳入且勿回滚。
4. **未做项（如实）**：未改 `core/publisher.js`（BF 未移交）；未改 BP 的 `e2e_workflow_drill.test.mjs`；未重启 5280 / 未在真实项目上执行写链路；`run_all.mjs` 属 C 独占未跑。

## 7. 提交

- 主提交：**`9074cbb`**（3 文件，1161 增；仅 `asset-board/server/src/core/literalPreserve.js`、`asset-board/tests/literal_preserve.test.mjs`、`docs/交接-P2-CO到C.md`；commit message 内联 `plan-109` / `AB-064` / `AB-REQ-113` / `A215`）；本文件哈希回填见后续 `plan-109` 文档提交（`git log --grep "plan-109"`）。
