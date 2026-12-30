# 交接 P2 · CP → C：dev-board Node v24 执行环境崩溃诊断与稳定化方案（AB-PLAN-110 / AB-REQ-114 / A216）

> 会话 CP，2026-12-30。依据 `docs/并行开发分工-字面量保真与环境稳定四会话-2026-12-30.md` §2、`AGENTS.md` 第二/三/六/七/八节及自定义约束一～四。
> 独占交付：`reports/dev-board执行环境稳定性-2026-12-30.md`（新）、`asset-board/tests/devboard_env_probe.test.mjs`（新，5206）、`docs/交接-P2-CP到C.md`（本文件）。
> 红线自查：**未修改 dev-board 服务代码/配置**；**未重启 5180**；未写真实游戏仓或真实业务数据；未手工改 `test_run.status`；未直改 `.dev-board` 库（仅经 dev-board REST 置计划状态、登记脚本/关联、触发自身探针）；未把环境崩溃写成业务修复。

## 1. 开工与范围

- 开工经 `PUT /api/plans/plan_209f6598-1b0d-4dab-9545-9f57a4294bc8` 将 `AB-PLAN-110` 置为 `in_progress`（对应 `AB-REQ-114` / `A216`）。
- 引用 Bug：`CJ-P0-ENV`（`bug_2e038a9b-cad1-4fa9-acb9-7f86982d6138`，`open`，环境/运行时缺陷，非业务缺陷）；未重复建 Bug、未改其业务归因。
- 取证对象：管理台 dev-board 实际数据目录 `.dev-board/logs/` 中 **12 份** 崩溃日志（10 份 `ncrypto::CSPRNG(nullptr, 0)` 直接断言 + 2 份 `ECONNRESET` 下游症状）与对应 `test_run.env_fingerprint`。
  - 目录纠偏：实际日志在 `E:/游戏/我的传奇管理台/.dev-board/logs/`（5180 服务挂载的管理台项目库），任务文字所写 `E:/游戏/dev-board/.dev-board/logs/` 实测仅 16 份普通日志、0 份崩溃签名；脚本已校验并记录该差异。

## 2. 核心结论（详见报告）

1. **签名**：10 份为 `F:\nvm\v24.24.0\node.exe`（`win32-x64`，Python 3.13.7）被脚本 `spawn(process.execPath, ['src/index.js'])` 拉起的孙进程在启动初始化阶段 `src\node.cc:1271 InitializeOncePerProcessInternal` 触发 `Assertion failed: ncrypto::CSPRNG(nullptr, 0)`（exit 134）；2 份为 `ECONNRESET` 连接层下游症状（1 份 v24.15.0、1 份 v24.24.0），无直接 CSPRNG 文本，不定性为业务断言失败。
2. **分类**：12 份均为环境崩溃/环境不稳定下游症状，**0 份为业务/断言缺陷**；崩溃前业务断言均 ✓，且同脚本在 v24.24.0 下存在 passed 对照 `run_51f490d0`（另 v24.15.0 对照 `run_e8b1f9a3`），属非确定性运行时问题。
3. **触发链**：dev-board 5180（v24.24.0）→ `node <test>.test.mjs`（正常启动）→ 测试脚本 `spawn(process.execPath, ['src/index.js'], {...})` → 孙进程 abort。崩溃集中于 19:52–20:22（另 21:46 1 份 ECONNRESET），与 v24.24.0 切换窗口一致；`quest_edit` 最小 env、`data_decision_drill` 补齐 Windows 变量均仍崩溃，`run_96ed362a` env 诊断显示 `NODE_OPTIONS=""`。
4. **隔离复现**：本机会话普通环境用 v24.24.0 子进程启动 267 次全部 exit 0，未复现；v24.15.0 本机未安装（nvm 列表无），无法二进制 A/B，只能引用历史指纹对照（v24.15.0 77 passed 无 CSPRNG 日志 vs v24.24.0 33 passed/19 failed/1 error 含 10 份 CSPRNG）。
5. **推荐**：低峰授权窗口将 dev-board 运行时固定回 v24.15.0（首选；需 `nvm install 24.15.0`）或本机已装 v22.23.1（零安装备选）；**不推荐 `NODE_OPTIONS`/`--openssl-legacy-provider`**（与现场无因果关系且有安全/全局副作用）；脚本内/`retry_policy` 重试仅可作临时缓解，必须显式记录且不得掩盖业务失败。**上述执行与回退步骤仅写入报告 §7，本会话未执行任何重启/切换。**

## 3. 交付物与测试

| 交付物 | 内容 |
|---|---|
| `reports/dev-board执行环境稳定性-2026-12-30.md` | 12 份日志逐份 run_id 归类表、签名归纳、触发参数、环境 vs 业务判定、隔离复现数字、方案对比（NODE_OPTIONS/版本固定/重试及副作用）、推荐、低峰授权执行与回退步骤 |
| `asset-board/tests/devboard_env_probe.test.mjs` | 端口 5206 只读预留；校验 12 份日志签名归类、版本分布、child PID、test_run 指纹字段（os/node/python 12/12、git 2/12 记录为缺口）、失败运行 attempt/max/retry_policy、对照 passed 运行、隔离临时目录孙进程探针（兼容成功或已知 CSPRNG 签名）、报告/交接内容门禁 |
| `docs/交接-P2-CP到C.md` | 本交接 |

- 直接运行：`node "E:/游戏/我的传奇管理台/asset-board/tests/devboard_env_probe.test.mjs"` → **通过 90 / 失败 0，exit 0**（隔离临时目录孙进程探针 2/2 exit 0）。
- 脚本登记 `POST /api/scripts`：`script_5dc25d8e-6179-49ff-a65b-7462f299d505`（名称：CP dev-board 执行环境崩溃取证与稳定化探针（devboard_env_probe.test.mjs，5206）；`type=integration`，`timeout=180`，`retry_policy={}`）。
- 计划关联 `POST /api/links`：`link_e886ea17-f7e9-4e5e-b6c5-7522f1d33560`（`source_type=plan`，`source_id=plan_209f6598-1b0d-4dab-9545-9f57a4294bc8`，`relation_type=verify`）。
- dev-board 触发 `POST /api/test-runs/run/script_5dc25d8e-6179-49ff-a65b-7462f299d505`（`plan_id=plan_209f6598-1b0d-4dab-9545-9f57a4294bc8`）：`run_dcbde718-a94e-4b6f-8331-2d22148a0b44` → **status=passed / exit_code=0 / duration_ms=695**，`env_fingerprint={os:win32-x64,node:v24.24.0,python:Python 3.13.7,git_head:b2c88b1e15438fe6afad2fbf04b102a3e6ec1bbe,git_dirty:true}`，stdout `[CP] 结果：通过 90 / 失败 0`。说明：本次 dev-board v24.24.0 上下文下自身与孙进程探针 2 次均 exit 0，再次佐证崩溃为非确定性，不能以单次 passed 宣称已修复。
- 计划 `AB-PLAN-110`：已置 `done`（checklist 3 项已勾选，测试门槛 passed）；`AB-REQ-114` 派生状态随计划/测试更新；`A216` 经 `PUT /api/acceptance/A216` 回填「已验证（2026-12-30；run_dcbde718-a94e-4b6f-8331-2d22148a0b44 passed）」（dev-board 自动回写 `docs/验收清单.md`，该共享文件不在本会话提交内，请 C 统一纳入）。
- 说明：首次触发 `run_dcbde718-a94e-4b6f-8331-2d22148a0b44` passed 后，因脚本把本探针自身 passed 日志里的签名字符串误计为第 13 份崩溃日志（发现并修正为仅统计 failed 运行日志），修正后最终版本复跑 `run_14fe9484-10c3-4057-9ccd-d79e27ba37ad` → **passed / exit 0 / 754ms**（v24.24.0，90/0）。两次运行均保留为历史记录。
- 隔离探针证据：`temp/cp-env-probe/`（`probe1.mjs`/`probe2.mjs`/`probe3.mjs`/`analyze.mjs`，仅临时文件，不入库）。
- 复验点（给 C）：
  1. 脚本应 exit 0、0 失败；如 5180 离线可只读降级 SQLite 读取 test_run。
  2. 若后续完成低峰运行时固定：复跑脚本应仍全绿；另触发 `security_paging.test.mjs`（`script_1d4e908c-a369-4a70-ae5f-2f9cb9b0cfbf`）确认新 `test_run.env_fingerprint.node` 为固定版本且日志无 CSPRNG。
  3. 若后续修改报告/交接/日志目录：脚本会拦截 12 个 run_id、关键字与红线口径缺失。
  4. **不**要求本会话对 dev-board 源码做任何改动；`CJ-P0-ENV` 仍为 open 环境缺陷，待低峰固定验证后再由 C 更新 `fix_info`/状态。

## 4. 脚本登记 / 关联 / test_run（真实记录）

- 脚本登记 `POST /api/scripts`：`script_5dc25d8e-6179-49ff-a65b-7462f299d505`（名称：CP dev-board 执行环境崩溃取证与稳定化探针（devboard_env_probe.test.mjs，5206）；`type=integration`，`timeout=180`，`retry_policy={}`）。
- 计划关联 `POST /api/links`：`link_e886ea17-f7e9-4e5e-b6c5-7522f1d33560`（`source_type=plan`，`source_id=plan_209f6598-1b0d-4dab-9545-9f57a4294bc8`，`relation_type=verify`）。
- dev-board 触发 `POST /api/test-runs/run/script_5dc25d8e-6179-49ff-a65b-7462f299d505`（`plan_id=plan_209f6598-1b0d-4dab-9545-9f57a4294bc8`）：`run_dcbde718-a94e-4b6f-8331-2d22148a0b44` → **status=passed / exit_code=0 / duration_ms=695**，`env_fingerprint={os:win32-x64,node:v24.24.0,python:Python 3.13.7,git_head:b2c88b1e15438fe6afad2fbf04b102a3e6ec1bbe,git_dirty:true}`，输出 `[CP] 结果：通过 90 / 失败 0`。
- 计划 `AB-PLAN-110`：已置 `done`（checklist 3 项已勾选，测试门槛 passed）；`AB-REQ-114` 派生状态随计划/测试更新；`A216` 经 `PUT /api/acceptance/A216` 回填「已验证（2026-12-30；run_dcbde718-a94e-4b6f-8331-2d22148a0b44 passed）」（dev-board 自动回写 `docs/验收清单.md`，该共享文件不在本会话提交内，请 C 统一纳入）。

## 5. 待决策项（交 C / 用户）

1. **低峰窗口与授权**：是否执行报告 §7.1（固定 v24.15.0，需要安装包/网络）或 §7.3（固定本机 v22.23.1，零安装）；执行前需所有会话停止触发 5180 并备份 `.dev-board/dev-board.db*`。
2. **`CJ-P0-ENV` 状态**：保持 `open` 直至低峰固定后验证；不写成业务修复。
3. **临时重试策略**：是否允许 4 个受影响脚本各自加「孙进程启动识别 CSPRNG 后重试 1 次并打印证据」，或经批准对脚本临时配置 `retry_policy`（注意 `retry_on:[1]` 会连带重试业务失败，不建议全局启用）。
4. **git 指纹缺口**：10 份直接 CSPRNG 失败运行 `env_fingerprint` 缺 `git_head/git_dirty`（仅 2 份有）；是否在低峰后排查 dev-board git 探测超时/缓存问题（不改服务代码前提下仅登记）。

## 6. 提交

- 主提交：`246e962`（`docs(env): dev-board Node v24 CSPRNG 崩溃取证与稳定化方案`，仅 `git add` 本会话 3 个独占文件；commit message 内联 `AB-PLAN-110` / `plan-110` / `AB-REQ-114` / `A216` / `CJ-P0-ENV`）。
- 回填提交：本交接文档回填哈希（`docs(handoff): CP 交接回填主提交哈希 246e962（plan-110）`）。
