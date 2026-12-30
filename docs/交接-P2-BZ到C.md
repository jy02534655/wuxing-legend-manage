# 交接 · 会话 BZ → 会话 C（AB-PLAN-94 / AB-REQ-98 / A200 · 6519 资产规模并发与 soak 容量基线）

> 写入者：会话 BZ（独占写 `asset-board/tests/soak_capacity.test.mjs`（新）、`reports/容量与并发压测-2026-12-30.md`（新）、本文件）
> 契约来源：`docs/并行开发分工-全链路保障与关系视图四会话-2026-12-30.md` §2（AB-PLAN-94 / A200）、`reports/性能基线与优化方案-2026-12-30.md` §7、`AGENTS.md` §2/§3/§6/§7/§8。
> 更新日期：2026-12-30。
> 红线自查：**未改业务源码、未写真实项目库/真实游戏仓、未重启 5280、未共用其他会话端口或临时数据目录**（端口固定 5222，数据目录 `os.tmpdir()/assetboard-bz-soak-*`）；仅 `git add` 本会话 3 个独占路径，未夹带其他会话未提交改动；未手工改 `test_run.status`、未手改 `.dev-board` 库。

---

## 1. 交付状态（BZ-1 ~ BZ-4）

| 任务 | 状态 | 文件 / 证据 | 说明 |
|---|---|---|---|
| BZ-1 基线复测框架 | **完成** | `asset-board/tests/soak_capacity.test.mjs`（新，端口 5222） | 自建隔离临时项目（复制 `resources/data` + `assets` 只读目录联接，全量导入 6519 资产 / 1115 媒体 / 290 关联），与 AB+ §7 / `perf_budget.test.mjs` **同名端点同口径**采集 p50/p95/p99、吞吐、错误率、响应体字节，另记排序前冷首请求与缓存命中头；采样量：assets:60 100、assets:item:60 50、domain/items 60、validate 60、search 60、publish/diff 50、其余 30/5，预热 1–3 次 |
| BZ-2 并发与混合负载 | **完成** | 同上 [P2a]/[P2b]/[P3] | 读密集 8 并发×14（112 请求）与「4 读 worker + 草稿 PUT + diff + 2 轮发布/回滚」混合并发（69 请求）：**全部 200、零 500、零死锁、零污染**；摘要逐端点对拍一致、w3 对照未变、w1 末次写入一致、w2 回滚逐字节还原且 diff=0。结合 `writeLock.js` 测拒绝 409/排队 FIFO/超时 409/租约回收/HTTP 持锁 409/stale_write 竞技；结合 BA 发布互斥测持锁冲突（可读拒绝、不建 job、锁释放）与回滚外部漂移拒绝+external 备份+恢复回滚 |
| BZ-3 soak 与容量拐点 | **完成** | 同上 [P4]/[P5]/[P6] + 报告 §5/§6/§7 | 8 轮 176 请求 0 错误：RSS 453.6→177.1MB（峰值 465.3MB，GC 后回落）、heapUsed 峰值 141.5MB、OS 句柄 291→289（无增长）、WAL 恒定 ~4.33MB、SQLite 单连接复用、`.tmp-*` 残留 0；validateCache 2→9 有界、diff 结果缓存 6→24 触顶 `DIFF_CACHE_MAX=24`、fileCache 263 恒定 → **无缓存膨胀/泄漏**。并发阶梯饱和点 c=2（20.57rps@c1 → p95 翻倍）；冷路径规模拐点 validate≈2,280 资产、publish/diff≈3,808 资产；预算建议见报告 §7 |
| BZ-4 报告/交接/登记/提交 | **完成** | `reports/容量与并发压测-2026-12-30.md`、本文件、dev-board 脚本/链接/test_run、Bug AB-063、commit 见 §7 | 官方终跑 `run_141f003f-cd40-4c98-91eb-97c6d4092ec9` **passed / exit 0 / 208.2s / 64 通过 0 失败**；超阈项如实列风险不篡改；未改业务源码、未重启 5280 |

## 2. 关键结论（给 C 的要点）

1. **热路径已大幅改善且官方终跑全过 AB+ 预算**：`domain/items` p95 497.8→94.5ms、`search` 186.9→63.2ms、`publish/diff` 1331.8→102.4ms 且体积 683.8KB→6.0KB、`validate` 热 67.6ms、`assets:item:60` 87.1→10.3ms。
2. **冷路径（写后/进程首次）仍超 AB+ 预算**：`validate` 冷 1429.3ms（预算 500ms；runA 2742.2ms）、`publish/diff` 冷 1712.0ms（预算 1000ms；runA 1685.7ms）——对应 **AB-056 / AB-057 仍 open**。任一草稿 PUT 使全项目缓存失效（`total_changes` 门禁），混合读写下 15/19 缓存响应为 miss，p95 2749ms、p99 3826ms，且同步重算阻塞事件循环造成头阻塞。**建议 P0：validate/diff 冷路径单飞（同 key 合并重算）/写入去抖/按分类/源文件增量失效**；否则 6519 规模下每次编辑后的首请求都阻塞 1.4–2.7s。
3. **新 Bug AB-063（open，`bug_6985cf4d-e2bc-4234-bad2-9590081ca472`）**：发布互斥冲突与回滚外部漂移冲突的业务拒绝都正确（不写盘、不建 job、不覆盖外部版本、留档 `external_*`），但 HTTP 层映射不符合 BA 交接：`POST /api/publish` 冲突返回 **500**（应 409），`POST /api/publish/:id/rollback` 冲突返回 **400**（应 409，未透传 `force`）。根因 `routes/publish.js` + `_ctx.js` `withProject` 统一 catch，C 集成时按 `err.status`/`err.code` 映射即可（`publish_conflict`→409 带 `lock_key/lock`；`rollback_conflict`→409 带 `conflicts/external_backup_dir` 并支持 `body.force=true`）。
4. **并发/锁行为健康**：`writeLock.js` 拒绝 409、wait FIFO 排队、超时 409 不泄漏、租约过期回收、HTTP PUT 持锁 409、同 `expected_hash` 并发 1×200+1×409 无丢写；无锁残留。
5. **soak 无泄漏/无缓存膨胀**：RSS/heap 呈 GC 波动无单调增长、句柄稳定、WAL 恒定、单连接复用、临时文件 0、缓存触顶后恒定；`.asset-board/file_backups` 随发布线性增长（soak 计 1.25MB/8 次），建议后续加保留策略（R7，非超阈）。
6. **容量拐点**：单进程同步事件循环饱和并发 **c=2**（峰值 20.57rps@c1；c=32 p95 5.45s）→ 调用方避免并发重请求，validate/diff/publish 加单飞/节流。规模拐点按冷路径：validate≈2,280 资产、publish/diff≈3,808 资产；热路径可支撑 1.7–6.4 万；search 线性探针投影 0.8–4.3 万（共享机噪声，需安静机复测）。
7. **风险（如实，不篡改）**：runA 重负载下 `domain/items` 269.3ms（>250）、`domain/monsters` 422.5ms（>300）、`domain/maps` 冷 258.9ms（>250）超 AB+ 预算；官方终跑均达标 → 负载敏感风险，建议给 domain 投影加数据版本缓存（R4）。`import/preflight` 466ms 在预算内但较 AB+ 慢约 2×（R8 观察）。
8. **测量环境如实说明**：压测时工作区含其他并行会话**未提交**的优化（`validateCache.js`/`searchIndex.js` 新文件，`db.js`/`publisher.js`/`routes/domain.js`/`routes/publish.js`/`routes/validate.js`/`index.js`/`crossValidators.js` 等修改）；本报告是当前工作树（优化后）实测，**不代表已合并主干或 5280 运行态**。服务与压测脚本同进程（同 `write_guard` 做法），内存为进程级（服务+客户端）合计。

## 3. dev-board 登记与执行记录

| 项目 | 值 |
|---|---|
| 需求 / 验收 | `AB-REQ-98` / `A200`（计划 `AB-PLAN-94` = `plan_b47a3216-ffa8-4337-9967-d34edccfdbf3`） |
| 计划状态 | `in_progress` → `done`（checklist 4/4 勾选；经 `PUT /api/plans/plan_b47a3216-ffa8-4337-9967-d34edccfdbf3`，服务端自动留痕） |
| 脚本登记 | `script_7b2dfc3b-7975-483b-a518-dd486288af22`（`POST /api/scripts`：type=integration、gate=none、timeout=600、tags=[integration,other]、client_request_id=`ab-plan-94-bz-soak-capacity-script-v1`；命令 `node "E:/游戏/我的传奇管理台/asset-board/tests/soak_capacity.test.mjs"`） |
| 计划关联 | `link_35e1d931-5fea-41a3-afba-ed73c2608c3c`（`POST /api/links`：source_type=plan、source_id=AB-PLAN-94、relation_type=verify） |
| test_run（官方） | **`run_141f003f-cd40-4c98-91eb-97c6d4092ec9`** — `status=passed`、`exit_code=0`、`duration_ms=208200`、stdout 106 行、`output_bytes=45226`、**64 通过 / 0 失败**；触发前 `/api/health` running=0 / queued=0（未排队/未跳过）；日志 `.dev-board/logs/run_141f003f-cd40-4c98-91eb-97c6d4092ec9.log`，副本 `log/bz-soak-devboard-run_141f003f.log` |
| 本地直跑 | `f:\nvm4w\nodejs\node.exe" asset-board/tests/soak_capacity.test.mjs` → **通过 64 / 失败 0**（runA 13:00:58，日志 `log/bz-soak-local2.log`）；本机 `node` 别名可能指向 bun（不支持 `node:sqlite`），本地直跑请用真实 Node v24（dev-board 触发已自动使用 `F:\nvm4w\nodejs\node.exe`） |
| Bug | 新建 **AB-063 open**（`bug_6985cf4d-e2bc-4234-bad2-9590081ca472`，plan_id=AB-PLAN-94，source=报告 §4.3）；**AB-056 / AB-057 保持 open 未改**；未改其他 Bug 状态 |
| 机器可读指标 | 运行日志 `SOAK_METRICS_JSON:` 单行 JSON（baseline / concurrent_read / mixed / lock_observation / soak / soak_summary / capacity_sweep / scale_probe / capacity_inflection / budget_recommendation / risks / real_source_guard / summary） |

## 4. 给 C 的集成与复验建议

1. **合并/重启后复跑**：C 持锁合并工作区改动并重启 5280 后，本脚本无需改代码即可复跑（仍用 5222，不碰 5280）：
   `node "E:/游戏/我的传奇管理台/asset-board/tests/soak_capacity.test.mjs"`；经 dev-board 触发 `POST /api/test-runs/run/script_7b2dfc3b-7975-483b-a518-dd486288af22`（带 `plan_id`）。建议把这条脚本加入 `tests/run_all.mjs`（C 独占；本会话未改）。
2. **AB-063 修复**（`routes/publish.js`）：发布/回滚路由捕获 `e.code==='publish_conflict'`→409（带 `lock_key`/`lock`/`retry_after_ms`），`e.code==='rollback_conflict'`→409（带 `conflicts`/`external_backup_dir` 并透传 `req.body.force`）。改完用本脚本 [P3] 段自动验收（当前观察 500/400，修复后应 409）。
3. **冷路径性能（AB-056 / AB-057）**：优先做 validate/diff 的单飞（同一 key 并发只重算一次）与写入去抖/增量失效；或在交付口径中明确「热路径 250/500ms + 写后冷路径 1000/1200ms」双预算并经用户确认。复测时看 `baseline.cold_ms`、`mixed.cache_miss_responses`、`mixed.per_operation['read:validate']`、`soak` 每轮 p95。
4. **domain 投影缓存**：runA 证明共享机负载下 `domain/items`/`monsters` 可超 AB+ 预算（官方终跑达标）；建议补数据版本缓存（p95 目标 ≤100–180ms）并复跑 `perf_budget.test.mjs` + 本脚本 [P1]。
5. **并发与 UI**：单进程饱和并发 c=2；对 validate/diff/publish 做前端单飞与 loading，避免多请求并发触发长同步任务；如需多人并发再评估 worker/读副本。
6. **运维**：`.asset-board/file_backups` 无自动清理（长期运行线性增长），建议加保留策略；临时目录 `os.tmpdir()/assetboard-bz-soak-*`（及 AB+ 的 `assetboard-perf-budget-*`）含真实素材目录联接，可按前缀手动清理但勿跟随联接。
7. **不改动本会话文件**：脚本当前注册 snapshot 基于提交内容；若 C 要改断言/预算，请同步更新 `script` 描述与 `perf_budget` 口径，避免两份预算漂移。

## 5. 未完成 / 限制（如实）

- 未在 5280 运行态复验（红线：不重启 5280）；5280 当前未监听，本会话未启动/未重启它。
- soak 为 8 轮短程（单次运行 208s 内），未做 ≥30 分钟长稳与独立进程内存隔离；当前趋势平稳，建议 C 在 CI/预发补长稳。
- 未覆盖多项目并发、浏览器端并发渲染（BY 负责 E2E）与真实多人网络负载；并发结论针对单进程 HTTP 服务。
- `search` 缩放探针在共享机受并行会话负载干扰，投影为 0.8–4.3 万区间而非精确值（R5）。
- 真实源零写入守卫仅比对真实 `asset-board.db` 与 `resources/data/items/items.json` 的 size/mtime；其他游戏仓文件可能被其他会话合法修改，未纳入断言。
- 本会话未运行 `tests/run_all.mjs`（C 独占），未修改 `perf_budget.test.mjs` 的 WAIVERS（AB-056/057 仍在其 waiver 中）。

## 6. 交付物清单

- `asset-board/tests/soak_capacity.test.mjs`（新，约 1000 行；端口 5222，隔离临时项目，64 断言）
- `reports/容量与并发压测-2026-12-30.md`（新，AB+ 同名对照基线 / 并发与混合负载 / 锁观测 / soak / 拐点 / 预算建议 / 风险 / 复算）
- `docs/交接-P2-BZ到C.md`（本文件）
- 运行证据：`log/bz-soak-devboard-run_141f003f.log`、`log/bz-soak-local2.log`（log 目录不入库）

## 7. 本次提交

- 仅 `git add` 本会话 3 个独占路径：`asset-board/tests/soak_capacity.test.mjs`、`reports/容量与并发压测-2026-12-30.md`、`docs/交接-P2-BZ到C.md`。
- 主提交：`plan-94 / AB-PLAN-94 / AB-REQ-98 / A200`，包含脚本、报告与本交接；commit 哈希 **`585a57f`**（2026-12-30 提交；`test(soak): 6519 资产规模并发与 soak 容量基线`）。
- 未 `git add -A`，未夹带其他会话未提交改动；未 push 远端；未改业务源码、未写真实库/真实游戏仓、未重启 5280。
