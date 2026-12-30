# 交接 P2 · DA → C（及 BF）：字面量保真全量回归矩阵与 `publisher.js` 精确接线方案

> 写入者：会话 DA（`AB-PLAN-121` / `AB-REQ-125` / `A227` / `AB-073`）
> 独占写：`asset-board/tests/literal_preserve_matrix.test.mjs`（新）、`reports/字面量保真全量回归-2026-12-30.md`（新）、本文件
> 红线自查：**未改 `publisher.js` / `literalPreserve.js` / 真实游戏仓 / 真实项目库**；未重启 5280 / 5180；隔离副本全部在 `os.tmpdir()`；未绕过两步发布红线；未手工改 `test_run.status`。

## 1. 现场事实（2026-12-30 22:55–23:05 +08:00）

| 项 | 实测 |
|---|---|
| `AB-PLAN-74`（BF，性能 P0-2 / AB-057） | `status=in_progress`，`updated_at=2026-12-30T09:17:06.787Z`，`test_run_total=0` |
| BF 书面移交 | 不存在 `docs/交接-P2-BF到C.md`（`docs/交接-P2-BF*` 无文件） |
| `asset-board/server/src/core/publisher.js` 工作树 | `git status` 为 `M`（BF 的 AB-057 未提交改动）；本会话只读未写 |
| `publisher.js` JSON 写回点 | `publishLocked()` 预演循环 `else` 分支（当前 821–824 行）：`const json = applyToJson(JSON.parse(originalText.replace(/^\uFEFF/, '')), w, f.changes); newText = serializeWithFingerprint(json, fp);` |
| `literalPreserve.js` | CO 已落盘（commit `9074cbb`）：`preserveSerialize` / `preserveSerializeDetailed` / `scanJsonSpans` / `parseJsonTolerant` / `RawLiteral` / `formatJsonLiteral`；本会话直接复用，未改 |
| `formatFingerprint.js` | `detectFingerprint` / `sameFingerprint` / `describeFingerprint` / `serializeWithFingerprint`；未改 |
| `writeLock.js` `expected_hash` | 乐观并发校验对象是**草稿资产**：`assetVersionHash(row) = sha256(source_hash + updated_at + data)`（`writeLock.js:198-253`、`routes/assets.js:297-304`）；与发布文件序列化字节无关 |

**结论**：BF 未移交，`publisher.js` 的写回接线**必须等 BF 完成/提交 `AB-PLAN-74` 或书面移交后**由 C（或 BF 自行）执行；本会话按分工交付全量矩阵、报告与下方精确接线方案，`AB-073` 如实标注「普查 + 矩阵 + 接线预演已交付；线上接线待 BF 移交/C」。

## 2. 交付物与证据

| 编号 | 文件 / 记录 | 说明 |
|---|---|---|
| DA-1 | `reports/字面量保真全量回归-2026-12-30.md` | 33 分类源普查（79 JSON / 24.34 MB）：N.0 8,415、尾随零 8、科学计数法 0、-0.0 0、高风险数值 8,423、内联数组/对象 64/501；16 个高风险文件排名（Top5：`original/npcs.json` 6,083 > `original/items.json` 1,704 > `skills/skills.json` 354 > `items/items.json` 157 > `cards/cards.json` 46） |
| DA-2 | `asset-board/tests/literal_preserve_matrix.test.mjs`（新） | 5195 端口占用检查 + 纯模块矩阵（不起 HTTP）；59 组（真实 51 + 合成 8），**82 断言通过 / 0 失败** |
| DA-3 | 本文件 | `publisher.js` 接线方案、BF 移交前置、`expected_hash` 兼容、接线后复验命令、边界与未做项 |
| 脚本登记 | `script_53b03b79-f070-4af0-b01b-1b4b5302fa9a` | `POST /api/scripts`：`type=integration`、`timeout=300`、`gate=none`、`command=node "E:/游戏/我的传奇管理台/asset-board/tests/literal_preserve_matrix.test.mjs"` |
| 计划关联 | `link_4e68f16b-5d1f-4d7b-a9a7-9c2c42968cbf` | `source_type=plan` → `plan_05ae2450-85f9-40ca-8811-553562ea029d`、`relation_type=verify` |
| test_run | `run_db266e76-514e-4e44-8f69-b3264a0eb54a` | `POST /api/test-runs/run/script_53b03b79-…`（`plan_id=AB-PLAN-121`）→ **passed / exit_code=0** |
| Bug | `AB-073`（`bug_b7a3e54c-1f20-4a4e-9e7b-cfe37f058394`） | 更新 `fix_info`（如实写明线上接线待 BF/C）；不重复建 Bug |
| 验收 | `A227` | 回填「已验证（2026-12-30；run_db266e76-…；reports/字面量保真全量回归-2026-12-30.md + tests/literal_preserve_matrix.test.mjs）」 |

## 3. `publisher.js` 精确接线方案（BF 移交后执行）

### 3.1 移交前置（缺一不可）

1. BF（`AB-PLAN-74`）完成或提交其 `publisher.js` 改动（AB-057 发布 diff 缓存），并给出书面移交（`docs/交接-P2-BF到C.md` 或计划备注）；确认 `git status -- asset-board/server/src/core/publisher.js` 干净，或明确以 BF 提交后的 HEAD 为基线。
2. 在 BF 的 HEAD 上复核锚点（行号可能因 BF 重构变化，以语义定位）：
   ```js
   // publishLocked() 内 plans 循环的 JSON 分支
   const json = applyToJson(JSON.parse(originalText.replace(/^\uFEFF/, '')), w, f.changes);
   newText = serializeWithFingerprint(json, fp);
   ```
   前置分支 `f.changes.some((c) => c.category === 'map')` 与 `isTresSource(f.path)` 走 `writeTresFields`，**不要动**。
3. 确认 `core/literalPreserve.js` 与 `core/formatFingerprint.js` 未被并发修改（`git log -1 -- asset-board/server/src/core/literalPreserve.js` 应为 CO 的 `9074cbb` 或其后兼容提交）。

### 3.2 改动（两处，最小 diff）

```js
// ① publisher.js 顶部 import 区（当前第 7 行 import formatFingerprint 旁）
import { preserveSerialize } from './literalPreserve.js';

// ② publishLocked() JSON 写回点（当前 822-823 行）
const json = applyToJson(JSON.parse(originalText.replace(/^\uFEFF/, '')), w, f.changes);
newText = preserveSerialize(originalText, json, fp);   // 原：serializeWithFingerprint(json, fp)
```

- 签名：`preserveSerialize(originalText, updatedJson, fp?)`，`fp` 沿用同循环上一行 `detectFingerprint(originalText)`；`fp` 缺省时内部自动探测，但建议显式传入保持与 manifest `fingerprint` 同一来源。
- 语义：按源文本跨度只替换变化字段字面量；未改子树返回原文切片；输出前回读校验语义与指纹，失败自动降级回 `serializeWithFingerprint` 并仍保指纹，**绝不产出坏 JSON**。
- 可选（不改行为）：若需观测是否发生降级，可把该行换成
  ```js
  const _ser = preserveSerializeDetailed(originalText, json, fp);
  if (_ser.mode === 'fallback') { /* 可选：写入 manifest 或日志，不改 newText */ }
  newText = _ser.text;
  ```
  或直接用 `preserveSerialize`（推荐最小接线）。
- 不需要改 `applyToJson`、`computePublishDiff`（`/api/publish/diff` 两步确认仍基于草稿与磁盘 JSON 语义比较）、`publish_job` 状态机、互斥锁（`acquirePublishLock`）、`rollbackPublish`、`refreshFileHashes`、manifest 字段、`.tres` 写回分支。

### 3.3 回滚与 `publish_job` 兼容

- 备份仍写 `originalText` 原始字节（`.bak` 不变），回滚从 `.bak` 逐字节还原；本会话已在隔离副本对 `original/items.json`、`original/npcs.json`、`original/monsters.json` 验证「备份→写回→还原」`Buffer.equals` 成立。
- `manifest.files[].before_hash = sha256(originalText)`、`after_hash = sha256(newText)`：`after_hash` 仍按新文本真实计算，不用旧 `serializeWithFingerprint` 结果；回滚漂移判定（AB-045）以 `after_hash`/`before_hash` + `fingerprint` 比对，接线后三者自洽。
- `refreshFileHashes` 从 `newText` 重新解析并按条目重算 `entry_hash`：非目标条目字节未变 → `entry_hash` 完全不变（矩阵 `I-01` 已验证同文件其它条目哈希一致）；目标条目哈希等于新值条目哈希 → 不再误报 drift（R1 语义保持）。

## 4. `expected_hash` 兼容性说明

1. **草稿写锁（`writeLock.js` / `routes/assets.js`）**：`expected_hash` 校验的是 `assetVersionHash(row) = sha256(source_hash + updated_at + data)`，只覆盖草稿 PUT 阶段；`literalPreserve` 只影响发布时源文件序列化，不修改草稿 `data`、`updated_at`、`source_hash`，也不改 `writeLock.js`/`assets.js`，因此 `expected_hash` 的 200/409 `stale_write` 行为、幂等键行为完全不变。
2. **发布期无 `expected_hash` 参数**：`publish()`/`publishLocked()` 不接受 `expected_hash`；`POST /api/publish/diff` 的二次确认、`publish_conflict` 进程内互斥锁（AB-044，409）均不经过该序列化函数，接线不影响。
3. **文件/条目哈希口径**：`after_hash` 是完整新文件 sha256（接线后文件字节仍只在目标字段处不同，但哈希照常变化，故发布后可被 `rollbackPublish` 的预期哈希正确识别）；未改条目 `entry_hash` 不变、目标条目 `entry_hash` 与新条目一致 —— 与 `sourceIndex.js` 口径兼容。
4. **幂等/重放**：`preserveSerialize` 为纯函数，同一 `(originalText, updatedJson, fp)` 输出确定一致；重复发布同一草稿时 `computePublishDiff` 仍按条目语义判等（无新变化即无 diff），不会因字面量形态产生伪变更。
5. **接线后建议补记**：在 `AB-064`/`AB-073` 的 `fix_info.wiring_done` 写入接线 commit 与原计划/新 run id；复跑下述回归并把结果回填验收 `A215`（CO）与本会话 `A227` 无需改动（DA 证据已成立）。

## 5. 接线后复验命令与预期

```powershell
node "E:/游戏/我的传奇管理台/asset-board/tests/literal_preserve_matrix.test.mjs"   # 5195：期望 82/0，exit 0
node "E:/游戏/我的传奇管理台/asset-board/tests/literal_preserve.test.mjs"          # 5207：期望 48/0；[CO-2] 观察行 churn 由 13 → 0
node "E:/游戏/我的传奇管理台/asset-board/tests/e2e_workflow_drill.test.mjs"        # 5232：期望 81/0；S5 changed=2（仅目标 2 行）
node "E:/游戏/我的传奇管理台/asset-board/tests/publish_transaction_guard.test.mjs" # 5247：期望 57/0
node "E:/游戏/我的传奇管理台/asset-board/tests/publish_fingerprint.test.mjs"       # 期望 75/0
```

- 脚本 `script_53b03b79-f070-4af0-b01b-1b4b5302fa9a` 可经 dev-board `POST /api/test-runs/run/:scriptId` 再次触发，记录接线后新 run。
- 若 BF 重构了写回分支导致锚点变化：按语义定位 `publishLocked()` 中 `applyToJson(...)` 之后那一行 `serializeWithFingerprint` 替换即可；`.tres` 分支与本方案无关。

## 6. 边界与未做项（如实）

1. **未接线**：本会话未改 `publisher.js`（BF 未移交）；线上 JSON 写回仍走旧 `serializeWithFingerprint`，N.0 重排问题在真实发布路径仍存在，直至 BF/C 执行 §3。
2. **`.tres` 不覆盖**：`map`/`monster`/`dungeon`/`teleport_profile` 走 `writeTresFields`，不属于 `literalPreserve` JSON 分支；其字段级保真由既有 `.tres` 写回测试负责。
3. **真实仓无科学计数法 / `-0.0` / 非标准字面量**：由 `SYN-01`～`SYN-08` 合成样本显式覆盖；`EDGE-01` 畸形源按设计 `fallback` 且输出合法 JSON + 指纹；`EDGE-02` `-0.0 → 0` 因数值比较 `-0 === 0` 视为同值保留原字节（已知边界，如需清负号需单独需求）。
4. **目标字段自身变化按新值规范化**：如 `1.0 → 2` 输出 `2`（`JSON.stringify` 形态），非目标 N.0 不受影响；符合「仅被改字段那一行有差异」。
5. **未改文件**：未改 `literalPreserve.js`、`formatFingerprint.js`、`publisher.js`、任何 C/BF/CO 持有文件与 V1/共享台账；未重启 5280/5180；未写真实游戏仓或真实项目库。

## 7. 提交

- 待提交路径（仅本会话独占）：`asset-board/tests/literal_preserve_matrix.test.mjs`、`reports/字面量保真全量回归-2026-12-30.md`、`docs/交接-P2-DA到C.md`；commit message 带 `plan-121` / `AB-073` / `AB-REQ-125` / `A227`。
