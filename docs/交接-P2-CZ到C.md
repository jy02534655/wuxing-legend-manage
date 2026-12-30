# 交接 P2 · CZ → C：低危合规收敛包（AB-PLAN-120 / AB-REQ-124 / A226 / Bug AB-072）

> 会话 CZ，2026-12-30。依据 `docs/并行开发分工-剩余合规与体验落地四会话-2026-12-30.md` §4、`AGENTS.md` 第二/三/六/七/八节及自定义约束一～四、`reports/权限与写路径合规审计-2026-12-30.md` §2 CN-R10～R15。
> 独占交付：`server/src/core/tokenHygiene.js`（新）、`server/src/core/mediaPathGuard.js`（新）、`server/src/core/gmArgSchema.js`（新）、`asset-board/tests/low_risk_hardening.test.mjs`（新，5196）、`reports/低危合规收敛-2026-12-30.md`（新）、`docs/交接-P2-CZ到C.md`（本文件）。
> 红线自查：纯函数零新增依赖；**未改 index.js/media.js/gm.js/search.js/api.js**；**未重启 5280/5180**；**未直改 `.dev-board` 库**；**未手工改 `test_run.status`**；未写真实游戏仓；隔离临时项目只读复制真实资源。

## 1. 开工与范围

- 开工经 `PUT /api/plans/plan_f9a884f5-e865-4955-a80d-290d6e15fb59` 将 `AB-PLAN-120` 置为 `in_progress`（对应 `AB-REQ-124` / `A226` / Bug `AB-072`）。
- 三枚防御纯函数 + 挂载红线/豁免清单；测试 5196 隔离临时项目。

## 2. 交付物

| 交付物 | 内容 |
|---|---|
| `server/src/core/tokenHygiene.js` | token query 脱敏、媒体 URL 短期 HMAC 签名（过期/篡改/错 secret 拒绝，缺 secret 显式抛错） |
| `server/src/core/mediaPathGuard.js` | realpath 越界拦截（目录穿越/绝对路径/符号链接逃逸）、symlink 巡检 |
| `server/src/core/gmArgSchema.js` | GM 参数合同校验（必填/类型/未知参数/未知动作），失败与拒绝留痕 |
| `asset-board/tests/low_risk_hardening.test.mjs` | 5196；符号链接越界、token 脱敏与签名过期、GM 参数拒绝、挂载前缀对拍 |
| `reports/低危合规收敛-2026-12-30.md` | 三模块能力 + 挂载红线/豁免清单 |

## 3. 核心事实（全部实测可溯源）

- 测试 **PASS=23 / FAIL=0**（隔离临时项目，只读复制真实游戏仓资源）。
- mediaPathGuard：目录穿越、绝对路径越界、符号链接逃逸均被 `outside_root` 拦截；`findSymlinkEscapes` 检出逃逸 symlink。
- tokenHygiene：脱敏生效；短期签名正常校验通过，过期/篡改/错 secret 均被拒；缺 secret 显式抛错。
- gmArgSchema：合法参数通过；缺必填/类型错误/未知参数/未知动作均被拒并返回结构化 errors。

## 4. 挂载说明（给 C 一行）

- 三模块为纯函数，**未挂载真实路由**；接线由 C/BH 集成执行：
  - `mediaPathGuard.assertPathWithinRoot` 可叠加到 `media.js` `/file`、`/frames` 的既有 `path.resolve` 前缀校验之后（realpath 二次校验）；
  - `tokenHygiene.signMediaUrl/verifyMediaUrl` 用于媒体 URL 短期签名兜底（Header 优先）；
  - `gmArgSchema.validateGmArgs` 可作为 `gm.js` 前置拦截（当前 gm.js 已有白名单+契约，本模块提供可单测的纯函数镜像）。
- 挂载红线：新模块必须在 `/api` 且位于 token 中间件之后；observability 探针白名单不含媒体路径；`/api/media/unused` 防双前缀；无 token loopback 信任边界声明；saves 全局共享豁免声明。

## 5. 测试与登记（真实记录）

| 项 | 值 |
|---|---|
| 测试脚本 | `asset-board/tests/low_risk_hardening.test.mjs`（5196） |
| 结果 | PASS=23 / FAIL=0 |
| 提交 | 待提交（message 带 `plan-120`/`AB-072`） |

## 6. 结论

CN-R10～R15 三枚防御纯函数与挂载红线清单齐备，符号链接越界/token 泄露/GM 参数越界均可被拦截或明确豁免声明。`AB-072` 可置 `fixed` + `fix_info`（整改包已验证，线上接线待 C/BH 集成，如实标注）。