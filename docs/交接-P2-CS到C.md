# 交接-P2-CS到C（AB-PLAN-113 / AB-REQ-117 / A219 / Bug AB-065）

> 会话 CS（合规缺口修复四会话之一）收工交接。目标：消除 CN-R1 高危「配置驱动任意进程执行」与 CN-R8「系统配置键可被普通配置接口改写」。
> 红线自查：未改 `core/publisher.js`、`routes/publish.js`（BF/CG 持有）；未写真实项目库/真实游戏仓；未重启 5280/5180；只提交自有路径。

## 1. 改动清单（仅 CS 独占路径）

| 文件 | 改动 |
|---|---|
| `asset-board/server/src/routes/configs.js` | `PUT /api/configs/:key` 与 `POST /api/configs/:key/rollback` 增加服务端 `writableSource(def.source_path)` 校验：`!writableSource`（`source_path=''` 的系统键，如 `publish.regression.*`）一律 400 + `read_only_reason: 'system_config_readonly'`；可写配置（balance/base_stat/.tres 数值表）零行为变化 |
| `asset-board/server/src/core/regression.js` | ① `REGRESSION_DEFAULTS` 中 `publish.regression.runner` 标记「已废弃，不再生效」；② `buildCommand` 移除 `cfg.runner` 覆盖分支，回归固定走 `python -B <sim_root>/run_sim.py <场景>`；③ 新增 `assertSafeInterpreter`（解释器仅允许裸名，拒绝 `/`、`\`、`:`、`..`、shell 元字符）与 `assertSafeSimRoot`（sim_root 仅允许项目内相对路径，拒绝盘符/绝对路径/`..`/元字符）；④ `runRegression` 对 `buildCommand` 抛错捕获为 `failed` + 可读原因（不再静默跳过） |
| `asset-board/tests/config_hardening.test.mjs`（新，5203） | 系统键 PUT/rollback 拒绝、注入绝对路径/元字符到系统键仍被拒、runner 覆盖被忽略、解释器/sim_root 危险值逐项拒绝、白名单内命令可组装、可写配置 PUT 零回归 |

## 2. 验证结果（隔离临时项目 5203，真实数据夹具只读复制）

| 脚本 | 结果 |
|---|---|
| `config_hardening.test.mjs` | 通过 32 / 失败 0，exit 0 |
| `publish_transaction_guard.test.mjs`（复跑） | 通过 57 / 失败 0，exit 0 |
| `security_paging.test.mjs`（复跑） | 通过 55 / 失败 0，exit 0 |
| dev-board 触发 `script_39c1cf98-af7e-4926-bb15-e5a5c6c21381` | `run_9f50af55-effd-4097-a2de-df913cb08ad9` passed（exit 0，36.8s） |

## 3. dev-board 台账

- 计划 `AB-PLAN-113`（`plan_7acdaadb-faaa-4473-bf74-73fa046ffbf9`）已置 `in_progress` → 修复验证后置 `done`。
- 脚本 `script_39c1cf98-af7e-4926-bb15-e5a5c6c21381` 已入库并关联计划 + Bug AB-065（`link` 两条）。
- Bug `[AB-065]` 已置 `fixed` + `fix_info`（含日期/文件/命令/真实结果/提交哈希）。

## 4. 给 C 的集成提示

- `regression.js` 导出的 `assertSafeInterpreter` / `assertSafeSimRoot` 为纯函数，若后续需要在别处复用解释器白名单口径可直接引用。
- `publish.regression.runner` 键仍存在于 `config_item`（历史兼容），但 `buildCommand` 不再消费它；前端若展示该配置建议标注「已废弃」。
- 本轮未触碰 `publish.js` 的回归触发点（`runRegression` 调用签名不变），C 集成时无需改调用侧。
