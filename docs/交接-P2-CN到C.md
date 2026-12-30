# 交接 · P2 合规审计会话 CN → 会话 C（AB-PLAN-108：权限、只读边界与写路径合规全局审计）

> 写入者：会话 CN（独占写 `reports/权限与写路径合规审计-2026-12-30.md`、`asset-board/tests/security_posture_audit.test.mjs`、本文件；dev-board 计划/脚本登记/关联/test_run 走 REST）
> 契约来源：`docs/并行开发分工-集成预检与交付文档四会话-2026-12-30.md` §4、`AGENTS.md` 自定义约束一～四、`docs/验收清单.md` A214、`docs/需求台账.md` AB-REQ-112
> 更新时间：2026-12-30
> 红线自查：未改鉴权/发布/写锁/路由实现、未写真实库与真实游戏仓、未重启 5280、未并发绕过门禁；仅通过 dev-board REST 设置计划状态与登记脚本/关联/test_run。

## 1. 交付状态

| 编号 | 内容 | 状态 / 证据 |
|---|---|---|
| CN-1 | `reports/权限与写路径合规审计-2026-12-30.md` | **完成**：约束一～四逐条对拍（文件:行号 / 脚本 / run_id）+ 11 项安全条款结论 + 15 条分级风险（CN-R1～R15） |
| CN-2 | 绕过口与风险清单 | **完成**：高 1（`publish.regression.runner` 配置驱动任意进程执行）、中 7（legacy 导入、publish 无 diff 绑定、回滚无互斥、写锁覆盖不全、只读分类草稿写入、归属登记缺指纹、系统配置键可写）、低 7（README 漂移、token query、无 token 本机开放、saves 全局共享、未挂载模块、media realpath、GM 参数） |
| CN-3 | `asset-board/tests/security_posture_audit.test.mjs`（5208）+ 交接 + 登记/test_run | 脚本完成；dev-board 登记与 test_run 见 §3 |

## 2. 审计结论摘要（给 C 的集成前必读）

1. **核心写路径红线成立**：源文件写回只有 `publisher.publish` 一条链路（备份 → 原子替换 → 事务 → manifest），只读分类在 `computePublishDiff` 一律 `blocked`（`publisher.js:419-432`），格式指纹写回保留（`formatFingerprint.js` + `.tres` 字段 writer），发布互斥 409 + 回滚漂移 409 + `force` 备份外部版本均已实现。
2. **必须先修 / 集成时收口的高危项**：`publish.regression.runner` / `python` 来自可写的 `config_item`（`configs.js:73-93` + `regression.js:17-20,67-78,92`），发布后自动 `spawn`；建议 C 在集成定版时限制系统配置键写入或收敛 runner 为项目内固定脚本（责任 BA + C）。
3. **C 集成时的路由收敛清单**：
   - `POST /api/projects/:id/import`（`project.js:48-60`）是旧导入入口，绕过 strict/preflight 与 import 写锁；请下线或转发到 `/api/import`。
   - 未挂载独立模块：`p2Original`、`p2Search`、`relationGraph`、`mediaRefs`、`observability`、`projectOps`、`auditAnalytics`。若挂载：必须挂在 `/api` 且在 token 中间件之后；`p2Original` 与 `domain.js` 的 `/original-npcs` 重复不要重复挂；`mediaRefs` 路径为 `/media/unused` 注意前缀；`projectOps` 的 `POST /clone` 需补写锁/沙盒清理；`observability` 的探针端点如需免鉴权请单独白名单。
   - `rollbackPublish` 未持 `publishLocks`，与并发 publish 有交错风险（BA 修复后再集成复验）。
4. **归属登记缺口（会阻断 strict 导入）**：只读复算 `registered=20 / unregistered=26 / mismatch=0`。`docs/文件权威源归属.md` §2.5 缺指纹列（`original/items.json`），且 `maps/index.json`、`codex/{geo_rules,rewards,volumes}.json` 未登记；补登后 `ownership_guard.test.mjs` 的「original/items.json 在 unregistered」断言需同步翻转。
5. **低风险项**：`search.js:17-23` / `api.js:56-60` 把 token 拼进媒体 URL；未设 `ASSETBOARD_TOKEN` 时本机全部写接口开放；saves 目录为全局 `%APPDATA%/.../saves`（不按项目隔离，属单机设计声明）。

## 3. dev-board 登记与证据

- 计划：`AB-PLAN-108` = `plan_e7413515-53f4-4adb-83ce-c9ec26347d27`（开工已置 `in_progress`）。
- 脚本：`security_posture_audit.test.mjs`，命令 `node "E:/游戏/我的传奇管理台/asset-board/tests/security_posture_audit.test.mjs"`，端口 5208，隔离临时目录，只读真实源码/归属文档，不写真实库。
- 脚本 ID：`script_aa7964f2-8ead-432d-909a-d464b68d329c`；关联：`link_da3c61da-fb3b-49a5-abd0-63d6b6112da8`（`source_type=plan` / `AB-PLAN-108` / `relation_type=verify`）。
- `test_run`：`run_bde5da84-389a-4024-b342-74aa84067eab` **passed / exit 0**（89 通过 / 0 失败，约 2.2s，dev-board FIFO 触发，未排队）。
- 复跑命令：`node asset-board/tests/security_posture_audit.test.mjs`（预期 exit 0）。
- 该脚本在修复 CN-R1～R8 后需要同步翻转对应断言（脚本内已用「缺口留痕」注释标出 4 处：`assets.js 只读拒绝`、`rollback 互斥`、`写锁覆盖`、`未挂载模块`），避免「修复后测试仍按旧缺口写死」。

## 4. C 的集成期建议复跑顺序

1. `node asset-board/tests/security_posture_audit.test.mjs`（5208）—— 合规审计静态 + 隔离服鉴权/多项目验证。
2. `node asset-board/tests/write_guard.test.mjs`（5229）→ `publish_transaction_guard.test.mjs`（5247）→ `publish_conflict_status.test.mjs` → `publish_fingerprint.test.mjs` —— 写锁/发布/指纹/409 回归。
3. `node asset-board/tests/ownership_guard.test.mjs`（5283）→ `consistency.test.mjs` —— 归属预检与格式指纹（补登归属文档后需重跑并翻转断言）。
4. 按 §2 修复 CN-R1/R2/R4 后经 dev-board 触发对应脚本，再更新本报告 §2 状态与 `A214` 验收口径（由 C 统一回填验收清单与提交）。

## 5. 提交

- 本会话仅提交 3 个独占路径（报告 + 交接 + 测试脚本）+ 其他并行会话未提交改动按 C 统一集成时处理；commit message 带 `plan-108`。commit 哈希见 `git log --grep plan-108`。
