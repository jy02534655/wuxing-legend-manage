# 交接 P2 · DB → C：待验证验收证据补链与门禁 R1～R8 复核（AB-PLAN-122 / AB-REQ-126 / A228 / Bug AB-074）

> 会话 DB，2026-12-30。依据 `docs/并行开发分工-保真回归与终检四会话-2026-12-30.md` §2、`AGENTS.md` 第二/三/五/六/七/八节、`reports/交付门禁核验-2026-12-30.md`（CE / AB-PLAN-99）的 R1～R8 口径与 `docs/文件权威源归属.md`。
> 独占交付：`asset-board/tests/acceptance_gap_audit.test.mjs`（新，5194）、`reports/验收证据补链与门禁复核-2026-12-30.md`（新）、`docs/交接-P2-DB到C.md`（本文件）。
> 红线自查：只读源码/台账采集；**未改**任何业务源码；**未重启 5280/5180**；**未直改 `.dev-board` 库**；**未手工改 `test_run.status`**；未写真实游戏仓；未在无真实 passed 证据时回填验收；仅对「可补证」条目经 REST 回填 12 条（+并发转可补证的 A229 1 条）。

---

## 1. 开工与范围

- 开工经 `PUT /api/plans/plan_8abc0d31-7577-4b21-a755-1d76428a8e90` 将 `AB-PLAN-122` 置为 `in_progress`（对应 `AB-REQ-126` / `A228` / Bug `AB-074`）。
- 只读采集：`GET /requirements`、`/acceptance`、`/plans`、`/test-runs`、`/scripts`、`/links`、`/health`；主仓与游戏仓 `git log`；工作区文件存在性；门禁复算以只读 `--emit` 调用 `asset-board/tests/delivery_gate.test.mjs`（不改 CE 文件）。
- 分工文档写「32 条待验证验收」为下发时点数；实测 `2026-12-30T14:52:58Z` dev-board 共 **35 条**以「待验证」开头的验收（34 条严格等于「待验证」+ A174「待验证（回归失败，阻塞：…）」），差额来自 14:13–14:49 并发会话新增的 `A217`～`A230` 等。巡检脚本按实时清单动态三分类，不写死 32。

## 2. 交付物

| 交付物 | 内容 |
|---|---|
| `asset-board/tests/acceptance_gap_audit.test.mjs` | 端口约定 5194（只读预留，不启服务）；只读巡检全部待验证验收 → 三分类（可补证 / 集成阻塞 / 证据缺失）；校验 12 条已回填证据链（run passed + 提交哈希 + 证据文件）、9 条阻塞项保持待验证、全库已验证 run 真实性；以 CE 门禁 `--emit` 复算 R1～R8 并与回填前基线对比；6 例纯函数样本断言；脚本自登记/关联断言 |
| `reports/验收证据补链与门禁复核-2026-12-30.md` | 35 条逐条三分类表、12 条回填记录、9 条阻塞保持、R1～R8 前后真实对比（含并发会话变动分解）、复跑方式 |
| `docs/交接-P2-DB到C.md` | 本交接 |

## 3. 核心事实（全部实测可溯源）

- **三分类（14:52:58Z 基线清单，35 条）**：可补证 **12**、集成阻塞 **9**、证据缺失 **14**。
  - 可补证 12：`A220 A219 A208 A207 A206 A203 A200 A195 A193 A190 A188 A185`（关联计划均 done，有真实 passed run + 主仓/游戏仓提交哈希 + 证据文件）。
  - 集成阻塞 9（保持待验证）：`A124 A125 A126 A127 A128 A143`（键在 C 集成验收清单）、`A182`（关联 BH 计划 planning/0 run）、`A211`（M01–M13 挂载口径）、`A217`（C 集成后活服务复验口径）。
  - 证据缺失 14（保持待验证）：`A230 A229 A228 A227 A226 A225 A224 A223 A221 A174 A199 A180 A177 A167`；其中 `A174` 为回归失败（2 次 failed），`A199` 为 plan_not_done_tested（BY 计划仍 planning 且含 failed/error），其余为无测试记录/计划未完成。
- **回填**：12 条经 `PUT /api/acceptance/:key` → `已验证（2026-12-30；run_xxx passed；AB-PLAN-xxx / AB-REQ-xxx；commit <hash>；证据路径）`；并发转可补证的 `A229` 已按同标准回填（第 13 条）。`A188` 为游戏仓人工 run（`script_id=null`、`exit_code=null`），文案明确标注游戏仓提交 `4f8f72a0` 与游戏仓证据路径。
- **无无据回填**：全库 37 条「已验证（…run_…）」状态引用的 run 逐条真实存在且 `status=passed`。
- **门禁阻断（CE 核验器 `--emit` 实测）**：
  - 基线 `14:53:29.623Z`：阻断 **92**（P0=10 / P1=82 / P2=0），告警 38；R1=15，R2=18，R3=35，R4=2，R5=0，R6=0，R7=22，R8=0；待验证 35。
  - 中间态 `15:03:25.623Z`（13 条回填完成、本计划尚未收口）：阻断 **84**（P0=10 / P1=74 / P2=0），告警 39；R1=15，R2=19，R3=24，R4=2，R5=0，R6=0，R7=24，R8=0；待验证 24。
  - 分解：本会话消除 R3 **13 条**（12 清单 + A229）；并发会话关闭 12 条（R1×4、R2×3、R3×2、R4×2 + A227 旧 key 升级）、新增 17 条（R1×4、R2×4、R3×5 含 A227 新 key、R4×2、R7×2）；恒等 `92−25+17=84`。
  - 终态（本计划 done、`A228` 回填、`AB-074` fixed）：见 §7。

## 4. 测试与登记（真实记录）

| 项 | 值 |
|---|---|
| 脚本 | `asset-board/tests/acceptance_gap_audit.test.mjs` |
| 注册脚本 | `script_c766cdb8-56cb-4f74-8149-9bddfbb14e40`（名称：DB 待验证验收证据巡检与门禁复核（acceptance_gap_audit.test.mjs，5194）） |
| 脚本关联 | `link_18ed28f8-0d09-49a6-bf8a-c9554570ad2e`：`source_type=plan`、`source_id=plan_8abc0d31-7577-4b21-a755-1d76428a8e90`（AB-PLAN-122）、`relation_type=verify` |
| 直接运行 | 回填前：三分类 35 条（可补证 12 / 集成阻塞 9 / 证据缺失 14），断言按预期拦截未回填项；回填后本地：分类与断言通过（计划/缺陷收口项在收口后通过） |
| dev-board 触发 test_run | 见 §7（回填提交补记 run id / 状态 / 耗时） |
| 覆盖点 | 三分类逐条（含证据字段）；12 条回填证据链逐项；9 条阻塞项状态+门禁级别+kind；37 条已验证 run 真实性；R1～R8 与基线对比；脚本自登记/关联；6 例样本 |

## 5. dev-board 台账状态

- `AB-PLAN-122`：`in_progress` → 测试通过后置 `done`，checklist 三项回填（DB-1/DB-2/DB-3）。
- `A228`：由本计划 dev-board 触发 run 的 passed 证据回填为「已验证（2026-12-30；run_xxx passed；AB-PLAN-122 / AB-REQ-126；commit <主提交>；证据路径）」（dev-board 自动回写共享文件 `docs/验收清单.md`，**该共享文件未纳入本会话提交**）。
- `AB-074`（`bug_26b9241b-faaa-470b-a7ae-361b82848de7`）：置 `fixed` + `fix_info`（日期/文件/验证命令与真实结果/run/commit 哈希）。
- 回填的 13 条验收（12 清单 + A229）均经 dev-board 自动写入 `change_log` 字段级留痕，未手工补造。

## 6. 给 C 的复验点与遗留

1. 复跑 `node "E:/游戏/我的传奇管理台/asset-board/tests/acceptance_gap_audit.test.mjs"` 应全绿；dev-board 脚本 `script_c766cdb8-56cb-4f74-8149-9bddfbb14e40` 可直接复用。
2. **集成阻塞 9 条**（A124–A128、A143、A182、A211、A217）在 C/BH 完成 M01–M13 挂载并持锁重启 5280 后，由对应责任会话拿真实 passed run 证据经 REST 回填；在此之前脚本会持续拦截误回填（若被改为「已验证」而关联 run 未通过，`verified_but_coverage_failed` 与脚本全局 run 真实性断言会报错）。
3. **证据缺失 14 条**中，A227/A223/A221/A229 等在会话窗口内已被并发会话推进（A229 已回填，A223/A221 已并发回填）；剩余由各自责任会话完成后回填。脚本每次运行都会重算「实时可补证项」，若出现未回填的可补证项会直接失败，可作为 C 的入库守门。
4. CE 门禁报告 `reports/交付门禁核验-2026-12-30.md` 的文末快照（`generated_at=13:26:04Z`）已落后于并发会话进展：`delivery_gate.test.mjs` 当前运行会因 `A199(plan_not_done_tested)`、`A190(evidence_missing)` 两个「快照未登记且早于快照时间」的 key 变更而失败（并非本会话改动，本会话未触碰 CE 文件/快照）。建议 C 在集成收口后按 CE 脚本 `--emit` 规则刷新该报告快照。
5. 本会话未触碰 `asset-board/server/**`、`asset-board/web/**`、游戏仓 `resources/data/**`，未重启 5280/5180；`docs/验收清单.md` 的改动来自 dev-board 自动回写，请 C 统一纳入，勿回滚。

## 7. 终态实测与提交（回填提交补记）

待本会话收口后由回填提交补记：主提交哈希、dev-board 触发 run、终态 R1～R8 实测数与 `A228` / `AB-074` 回填证据。
