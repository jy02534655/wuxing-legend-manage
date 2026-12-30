# 交接 P2 · CZ → C：低危合规收敛包（AB-PLAN-120 / AB-REQ-124 / A226 / Bug AB-072）

> 会话 CZ，2026-12-30。依据 `docs/并行开发分工-剩余合规与体验落地四会话-2026-12-30.md` §4、`AGENTS.md` 第二/三/六/七/八节及自定义约束一～四、`reports/权限与写路径合规审计-2026-12-30.md` §2 CN-R10～R15。
> 独占交付：`server/src/core/tokenHygiene.js`（新）、`server/src/core/mediaPathGuard.js`（新）、`server/src/core/gmArgSchema.js`（新）、`asset-board/tests/low_risk_hardening.test.mjs`（新，5196）、`reports/低危合规收敛-2026-12-30.md`（新）、`docs/交接-P2-CZ到C.md`（本文件）。
> 红线自查：三枚纯函数零新增依赖；**未改 index.js/media.js/gm.js/search.js/web/src/api.js**；**三模块未挂载，线上行为未变，未写成线上生效**；未重启 5280 活服务；未写真实项目库/真实游戏仓；未直改 `.dev-board` 库；未手工改 `test_run.status`；测试使用隔离临时目录并清理。

## 1. 开工与范围

- 分工文档 §4 与 CN-R10～R15 已逐条核对（证据见报告 §1）。
- 计划 `AB-PLAN-120`（`plan_f9a884f5-e865-4955-a80d-290d6e15fb59`）经 dev-board REST `PUT /api/plans/:id` 置为 `in_progress`（对应 `AB-REQ-124` / `A226` / Bug `AB-072`）。
- 三枚防御纯函数 + 挂载红线/豁免声明；测试 5196 不启服务（纯函数契约 + 源码级对拍）。

## 2. 交付物

| 交付物 | 内容 |
|---|---|
| `server/src/core/tokenHygiene.js` | `redactTokenInUrl`（绝对/相对 URL + query 多键 + fragment 脱敏）、`looksLikeTokenLeak`、`signMediaUrl`/`verifyMediaUrl`（短期 HMAC-SHA256，过期/篡改/错 secret/缺参拒绝，缺 secret/非法 TTL 抛错，支持注入 `nowSeconds`） |
| `server/src/core/mediaPathGuard.js` | `assertPathWithinRoot`（词法前缀 + `realpathSync` 二次边界校验，符号链接/junction 逃逸拒绝；不存在路径按最近已存在祖先 realpath 与悬空链接 readlink 预判；空字节/空路径拒绝）、`findSymlinkEscapes` 巡检 |
| `server/src/core/gmArgSchema.js` | `GM_ARG_CONTRACTS`（镜像 gm.js 29 动作 + min/max/maxLength）、`validateGmArgs`（未知动作/缺必填/类型/范围/超长/未知参数，返回结构化 errors）、`buildGmAudit`（拒绝留痕字段 kind/phase/operator/at/error_count/fields/codes/errors/args_keys）、`buildArgSchema` |
| `asset-board/tests/low_risk_hardening.test.mjs` | 5196 预留；87 断言：符号链接越界、token 脱敏与短期签名过期/篡改、GM 参数类型/范围拒绝与留痕字段、挂载红线与豁免声明源码级对拍、报告/交接口径门禁 |
| `reports/低危合规收敛-2026-12-30.md` | CN-R10～R15 源码行号证据、三模块 API、挂载红线表、无 token loopback / saves 全局豁免声明、口径边界 |
| `docs/交接-P2-CZ到C.md` | 本文件 |

## 3. 核心事实（实测可溯源）

- 测试 **PASS=87 / FAIL=0，exit 0**（本地直跑 `node asset-board/tests/low_risk_hardening.test.mjs`，5196 端口未启动服务，隔离临时目录清理）。
- `mediaPathGuard`：目录穿越、绝对路径越界、符号链接目录逃逸（Windows junction 实测）、符号链接下未来文件均返回 `outside_root`；根内合法符号链接不误杀；`findSymlinkEscapes` 检出逃逸并在移除后恢复 `ok`。
- `tokenHygiene`：多键 query 令牌与 fragment 脱敏；已脱敏文本不误报；签名在有效期内通过，过期/篡改 sig/query/expires/错 secret 分别拒绝；缺 secret 抛 `media_sign_secret_missing`；非法 TTL 抛 `invalid_ttl`。
- `gmArgSchema`：29 动作与 gm.js `ACTION_CONTRACTS` 的动作名/参数名/kind/required 静态对拍一致；`set_level=201/0`、`minutes=1440`、刷怪 count=0/level=201、qty=0 均 `out_of_range`；拒绝结果含结构化 `audit` 留痕字段；`buildGmAudit` 支持 `phase='bridge'`。
- 挂载红线源码对拍：`index.js:51-62` token 中间件早于 `:68-86` 路由挂载，仅 `/api/health` 放行；`observability.js` 仅 `healthz/readyz/metrics` 且不收路径参数；`mediaRefs.js` `/media/unused` + 注释 `/api/media-refs` -> `/api/media-refs/media/unused`；`projectOps.js` `POST /clone` 无写锁而 `core/writeLock.js` 提供 `withWriteLock/acquireWriteLock`；`saveFile.js:9-13` 忽略 `projectPath`；`index.js:34-37` 非 loopback 无 TOKEN 拒绝启动。

## 4. 挂载红线与豁免声明（摘要，详见报告 §3/§4）

- **新模块/路由挂载**：必须在 `/api` 且位于 token 中间件（`index.js:51-62`）之后；仅 `/api/health` 显式放行；三枚纯函数模块不得直接 `app.use()` 暴露，须由业务路由 import 调用。
- **observability 探针**：白名单仅 `healthz/readyz/metrics`，不含路径/文件参数；当前未挂载、不可达。
- **`/api/media/unused` 防双前缀**：`mediaRefs` 必须挂 `/api/media-refs` -> `/api/media-refs/media/unused`，禁止挂 `/api/media` 形成 `/api/media/media/unused`；当前未挂载。
- **`projectOps.clone` 需写锁**：`POST /clone` 写注册库/沙盒/快照，挂载前必须用 `core/writeLock.js` 的 `withWriteLock`（或 `acquireWriteLock/releaseWriteLock`）包裹，且位于 `/api` + token 之后；当前未挂载。
- **无 token loopback 信任边界（CN-R11）**：默认 127.0.0.1 本机信任边界，未设 `ASSETBOARD_TOKEN` 时 loopback 全开放；非 loopback 无 token 拒绝启动；生产必须设置 token。**现状未改，不写成已修复**。
- **saves 全局共享豁免（CN-R12）**：`saveFile.saveDirOf(projectPath)` 忽略 projectPath，Godot `user://` 单机全局存档目录为显式豁免项，不按项目隔离；写操作仍走 writeLock；如要隔离另立需求。

## 5. 测试与登记（真实记录）

| 项 | 值 |
|---|---|
| 测试脚本 | `asset-board/tests/low_risk_hardening.test.mjs`（5196 预留，纯函数测试不启服务） |
| 本地直跑 | `node asset-board/tests/low_risk_hardening.test.mjs` → **PASS=87 / FAIL=0，exit 0** |
| dev-board 脚本 | `script_4ede853a-47a1-4736-8d9d-de79a5180336`（CZ 低危合规收敛，timeout=300） |
| dev-board 关联 | `link_899b555a-6243-4517-b7f8-e4f2790492fc`（plan `plan_f9a884f5-e865-4955-a80d-290d6e15fb59`，`relation_type=verify`） |
| dev-board test_run | `run_d40bc7d3-13c4-4e5a-b5a3-2a4ef565f39c` → **status=passed / exit_code=0 / duration_ms=357**，stdout 94 行，末行 `汇总: PASS=87 FAIL=0 (端口 5196 预留；纯函数测试不启服务)`；触发前 `/api/health` running=0/queued=0，无排队/跳过；日志 `.dev-board/logs/run_d40bc7d3-13c4-4e5a-b5a3-2a4ef565f39c.log` |
| 提交 | 主提交 `8cd58e0`（仅 add 本会话 6 路径：三模块 + 测试 + 报告 + 本交接；message 带 `plan-120`/`AB-072`/`A226`）；哈希回填见 §7 |

## 6. 口径边界（交 C/BH 集成）

1. **未挂载能力 ≠ 线上生效**：三枚模块未接入 `index.js`/`media.js`/`gm.js`/`search.js`/`web/src/api.js`，线上 CN-R10 的 `?token=`、CN-R14 的媒体读取无 realpath、CN-R15 的 GM 参数仅前端校验**行为未变**；本包仅为模块契约、测试与接线说明。
2. **接线顺序**：C/BH 按报告 §3 逐条挂载/接线后，需复跑 `low_risk_hardening.test.mjs` 与既有安全回归（`security_paging`/`write_guard`/`gm_*`/`media_*`），并更新 `A226`/`AB-072` 的接线状态；`AB-072` 的 `fix_info` 已注明「整改包已验证，线上接线待 C/BH」。
3. **范围约束口径**：`gmArgSchema` 的 min/max 除 `set_level` 1–200 来自 gm.js 示例、`set_game_time` 0–1439 来自语义外，其余为桥接安全的保守边界；C 若以游戏仓桥接最终规则为准，可传入自定义 `contracts` 覆盖范围，但动作名/参数名/kind/required 必须保持与 `gm.js` 对拍一致。
4. **短期签名 secret**：生产由 C/BH 通过环境变量 `ASSETBOARD_MEDIA_SIGN_SECRET` 注入；本包不做密钥管理。
5. **AB-072 状态**：整改包已验证置 `fixed` 时 `fix_info` 必须带 `scope_note` 说明线上未挂载、接线待 C/BH；不得写成线上已修复。

## 7. 后续回填（已回填）

- 主提交哈希：`8cd58e0`（`feat(security): CZ 低危合规收敛包补强（GM 类型/范围校验、挂载红线对拍、87 断言；plan-120 / AB-072 / A226）`；仅 6 个独占路径，前序初稿 `5e04a52`）。
- 回填提交：紧随主提交的 `docs(handoff)` 提交（仅更新本交接 §5/§7）。
- test_run：`run_d40bc7d3-13c4-4e5a-b5a3-2a4ef565f39c` → passed / exit_code=0 / duration_ms=357（`POST /api/test-runs/run/script_4ede853a-47a1-4736-8d9d-de79a5180336`，`plan_id=plan_f9a884f5-e865-4955-a80d-290d6e15fb59`）。
- 台账：`AB-PLAN-120` → `done`（checklist 3 项 ☑，`config.test_cases` 3 条保留）；`A226` → `已验证（2026-12-30；run_d40bc7d3… passed；三模块未挂载、线上行为未变、接线待 C/BH；87 通过 / 0 失败）`；`AB-072` → `fixed` + `fix_info`（commit=`8cd58e0`、files、change、verify、plan_ref、acceptance_ref、test_run、scope_note=整改包已验证/线上未挂载待 C/BH、wiring_status=pending_c_bh_integration）；`AB-REQ-124` 派生状态 `implemented`。
