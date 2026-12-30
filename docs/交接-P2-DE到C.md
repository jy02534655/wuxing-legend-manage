# 交接 P2 · DE → C：八面图异常自动巡检与问题标注（AB-PLAN-125 / AB-REQ-129 / A231 / Bug AB-077）

> 会话 DE，2026-12-30。依据 `docs/并行开发分工-用户原始需求深化四会话-2026-12-30.md` §1、`AGENTS.md` 第二/三/六/七/八节及自定义约束一～四。
> 独占交付：`server/src/core/playerAnomaly.js`（新）、`web/src/lib/playerAnomalyView.js`（新）、`web/src/components/PlayerAnomalyBadge.vue`（新）、`asset-board/tests/player_anomaly.test.mjs`（新，5191）、`reports/八面图异常巡检-2026-12-30.md`（新）、`docs/交接-P2-DE到C.md`（本文件）。
> 红线自查：纯函数零新增依赖，**未改 PlayerBoard.vue/PlayerPreview.vue**，只读真实 `assets/player/**`；**未重启 5280/5180**；**未直改 `.dev-board` 库**；**未手工改 `test_run.status`**。

## 1. 开工与范围

- 开工经 `PUT /api/plans/plan_5b0f15cf-bf59-4d3c-bbdc-206ffa36e512` 将 `AB-PLAN-125` 置为 `in_progress`（对应 `AB-REQ-129` / `A231` / Bug `AB-077`）。
- 只读 `assets/player/{warrior,mage,taoist}/layers/**` PNG 头、`spec.json.direction_order`、`*_variants.json`、`body_variants.json`。

## 2. 交付物

| 交付物 | 内容 |
|---|---|
| `server/src/core/playerAnomaly.js` | `auditPlayerClass` / `auditPlayerAnomalies`：missing_frame / size_mismatch / direction_order_mismatch / offset_outlier（近似比对）/ all_transparent（unverified note） |
| `web/src/lib/playerAnomalyView.js` | 按职业/层/动作聚合、严重度分级、中文巡检摘要 |
| `web/src/components/PlayerAnomalyBadge.vue` | 内联 SVG 徽标，点击展开逐帧问题清单，零外部图片 |
| `asset-board/tests/player_anomaly.test.mjs` | 5191；检测口径稳定、保留近似边界 |
| `reports/八面图异常巡检-2026-12-30.md` | 汇总 + 按严重度异常明细 |

## 3. 核心事实（全部实测可溯源）

- 测试 **PASS=12 / FAIL=0**。
- 实测：3 职业 × 4 层 × 1035 动作 × 8280 帧；异常合计 **3105**（size_mismatch 3105），unverified 注 3105（all_transparent 像素解码未做，显式标注）。
- 检测口径稳定（重跑一致）；`all_transparent` 计为 note 不误报。

## 4. 挂载说明（给 C 一行）

- `auditPlayerAnomalies` 可作为 `/api/player/anomaly` 只读端点纯函数（C 新挂载调用，不改 PlayerBoard.vue/PlayerPreview.vue）。
- `PlayerAnomalyBadge.vue` 在交接中给 C 一行挂载说明：作为八面图视图的问题徽标，点击展开逐帧清单。
- 真实挂载与 5280 复验归 C/BH 集成，本会话不宣称线上生效。

## 5. 测试与登记（真实记录）

| 项 | 值 |
|---|---|
| 测试脚本 | `asset-board/tests/player_anomaly.test.mjs`（5191） |
| 结果 | PASS=12 / FAIL=0 |
| 提交 | 待提交（message 带 `plan-125`/`AB-077`） |

## 6. 结论

八面图异常自动巡检可检出帧缺失/尺寸不一致/方向顺序错位/偏移离群并输出中文汇总与徽标，保留「近似偏移未做实机逐帧核验」边界。`AB-077` 可置 `fixed` + `fix_info`（巡检能力已验证，线上挂载待 C）。