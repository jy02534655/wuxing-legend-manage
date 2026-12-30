---
AIGC:
  Label: "1"
  ContentProducer: 001191340100MA8QP9WJ5400000
  ProduceID: e85e1839-3da7-4c14-8237-99cab20b54eb:f2e9b860-e563-4fea-ad6a-5fda0c96a8ce
  ReservedCode1: ""
  ContentPropagator: 001191340100MA8QP9WJ5400000
  PropagateID: e85e1839-3da7-4c14-8237-99cab20b54eb:f2e9b860-e563-4fea-ad6a-5fda0c96a8ce
  ReservedCode2: ""
---
# 交接 · P2 未落地能力与保障会话 AV → 会话 C（AB-PLAN-66：发布/回滚故障注入演练）

> 写入者：会话 AV（独占写 `asset-board/tests/publish_fault_injection.test.mjs`、`reports/发布故障演练-2026-12-30.md`、本文件；以及 dev-board Bug 登记/脚本登记/关联/test_run）
> 契约来源：`docs/并行开发分工-未落地能力与保障四会话-2026-12-30.md` §0/§4/§5/§6、`AGENTS.md` 第二/三/六/七/八节、`docs/验收清单.md` A172、`docs/需求台账.md` AB-REQ-70。
> 更新时间：2026-12-30
> 红线自查：未改 `publisher.js`、未改 `server/src/index.js` / `tests/run_all.mjs`、未重启 5280、未写真实项目库与真实游戏仓；
> 仅通过 dev-board REST 新建 2 个 `open` Bug（`AB-044`、`AB-045`）与登记/关联脚本，未手工改 dev-board 状态库。

## 1. 交付状态

| 编号 | 内容 | 状态 / 证据 |
|---|---|---|
| AV-1 | `asset-board/tests/publish_fault_injection.test.mjs`（5253） | **完成**：`os.tmpdir()` 独立项目 + 最小真实源副本，四类故障 F1～F4；34 通过 / 0 失败（exit 0） |
| AV-2 | `reports/发布故障演练-2026-12-30.md` | **完成**：构造方式、真实结果、恢复点、风险评级与 2 个 open Bug 可复核 |
| AV-3 | 交接 + 登记 + `test_run` | **完成**：脚本关联 `AB-PLAN-66`，dev-board `test_run passed`（见 §3） |

## 2. 四类故障真实结论

| 故障 | 真实结果 | 事务 / 指纹 | 关联 Bug |
|---|---|---|---|
| F1 diff 后源文件移除 | 抛错；`publish_job=failed`（`error` 空串），无 `change_log` | 无半写入态；恢复后指纹零漂移 | **AB-044** |
| F2 写盘失败（只读源文件） | 抛错；`publish_job=failed`（`error` 空串），无 `change_log` | 无半写入态；指纹零漂移 | **AB-044** |
| F3 并发两次发布竞争 | **两次均 fulfilled（2 done）**，无互斥锁；最终文件与 `source_hash` 一致 | 无半写入态；指纹零漂移；2 条 `change_log` | **AB-044** |
| F4 回滚前外部指纹漂移 | 回滚 `rolled_back` 并逐字节还原发布前文件/指纹；**外部改动被静默覆盖** | 台账与文件一致、diff=0；1 条 `change_log` | **AB-045** |

**新登记 Bug（均 `open`，不改 `publisher.js`）**：
- `AB-044`（`bug_0c35ef15-9cd4-4613-a251-d33ea3215e9e`）：发布失败时 `publish_job.error` 未记录失败原因，并发发布无互斥与显式冲突提示。
- `AB-045`（`bug_4011031d-0bb9-4d31-89bd-7c723db6d66f`）：回滚前源文件被外部改动导致指纹漂移时静默覆盖外部改动，无冲突检测或告警。

## 3. dev-board 登记与证据

- 脚本：`script_e32371a2-8137-481c-adfb-c7d4a365cc8c`（`link_90cfaa63-8407-49c0-81cd-ca75ffb416b3` 关联 `AB-PLAN-66`）——命令 `node "E:/游戏/我的传奇管理台/asset-board/tests/publish_fault_injection.test.mjs"`。
- 闭环说明：本脚本把当前观测到的缺陷行为（F1/F2 `error` 空串、F3 无互斥双 done）作为**证据断言**写入，当前全绿表示「故障矩阵已真实复现并留痕」，**不是**表示缺陷已修复；修复 AB-044 / AB-045 后需同步翻转对应断言再复跑。
- dev-board `test_run`：`run_30ba4224-b533-489f-a664-5b9ede60d73d` **passed / exit_code=0**（31.0s）。

## 4. 给 C 的集成期建议复跑顺序

1. `node asset-board/tests/publish_fault_injection.test.mjs`（5253）——复现四类故障，确认无半写入态。
2. `node asset-board/tests/consistency.test.mjs`（5292）、`node asset-board/tests/rollback_status.test.mjs`（5289）——确认 AB-036 换形与格式指纹未倒退。
3. `node asset-board/tests/integration_gate.test.mjs`（5277）——只读核对 33 分类/6519、只读口径与台账状态。
4. 后续修复 AB-044 / AB-045 的会话需先翻本脚本断言为期望行为，再按 dev-board 闭环把 Bug 置 `fixed`。

## 5. 提交

- 仅 `git add` 本会话 3 个独占路径 + 本交接，commit message 带 `plan-66`；commit 哈希见 `git log`（`plan-66: AV 会话 ...`）。
