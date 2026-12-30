# 交接 · 缺陷修复会话 U → 会话 C（AB-PLAN-39 / AB-039 / A145）

> 写入者：会话 U（独占写 `asset-board/web/src/components/SpawnRegionsEditor.vue`、`asset-board/web/src/views/Saves.vue`、`asset-board/tests/api_contract.test.mjs`、本文件）。
> 契约来源：`docs/并行开发分工-集成前补齐四会话-2026-12-30.md` §1（U-0～U-3 / A145 / AB-REQ-43）、`asset-board/web/src/api.js` api() 返回契约核对；同源 Bug `AB-038`（归 Q，不改写）。
> 更新时间：2026-12-30。

## 1. U-0～U-3 交付状态

| 任务 | 状态 | 文件 | 说明 |
|---|---|---|---|
| U-0 先建 Bug | **完成** | dev-board Bug `AB-039`（`bug_a4017f27-cc57-4905-9480-b58eca5274f7`，`open`→`fixed`） | 登记 5 处同源位置与影响（现象/根因/影响/位置/来源），不触碰 `AB-038` |
| U-1 刷怪区保存契约 | **完成** | `SpawnRegionsEditor.vue:77` | 去掉 `r.success` 判断；`await api()` 成功即 `ElMessage.success('已保存到库（草稿）')` + `emit('changed')`；失败由 `catch` 显示服务端真实错误 |
| U-2 存档四类修复 | **完成** | `Saves.vue:278/306/327/350` | 备份/恢复/删除/导入全部改为「成功即提示/刷新/关闭弹窗」，导入仍读 `r.imported` / `r.save_version`；`AB-034` 的 `bak_dir` 白名单与 `isSafeSaveName` 未触碰 |
| U-3 回归与交接 | **完成** | `tests/api_contract.test.mjs`、`docs/交接-P2-U到C.md` | 端口 5279，源码契约扫描 + mini http 交互；脚本登记并关联 AB-PLAN-39 与 AB-039；test_run passed；`npm run build` exit 0 |

## 2. 契约口径（AB-039 / AB-038 同源）

`web/src/api.js` 的 `api()`：

```js
if (!j.success) { /* 抛错 */ throw apiError(...); }
return j.data;   // 调用方拿到的是数据本体，不含 success 字段
```

- 成功路径：调用方直接拿到 `j.data`（数据本体），**没有** `success` 字段可判断。
- 失败路径：`api()` 抛错，由 `catch` 显示服务端真实错误（`apiError` 已带 `status`/`needsLogin`/`needsProject`）。
- 因此任何 `if (r.success) {...} else {...}` 都是误判：成功恒走 else 分支（误报失败），且丢失 `emit('changed')` / 刷新 / 关弹窗等副作用。

修复口径：去掉 `r.success`，`await api()` 成功即按返回字段提示/刷新/关闭；失败交给 catch。导入仍读 `r.imported` / `r.save_version`（这些字段在成功 data 里，真实存在）。

## 3. 红线自查

- 只改独占写范围内的 `SpawnRegionsEditor.vue`、`Saves.vue`、新增测试与交接文件；未改 `OriginalDropList.vue`（Q 独占 / AB-038）、未改 `Categories.vue`（S 独占）、未改 `api.js` 返回契约、未重启 5280 活服务、未写真实游戏仓（测试仅读源码 + `127.0.0.1:5279` mini http）。
- `AB-034` 的 `bak_dir` 白名单、`isSafeSaveName`、`archive/备份/导入/导出/删除` 既有行为未变。
- 未改 `tests/run_all.mjs`、`web/src/router.js` / `navigation.js` / `App.vue`。

## 4. ⚠️ 给 S/C 的核对提醒（U 未改该文件）

- `asset-board/web/src/views/Categories.vue:301` 存在同类误判：`loadHealth()` 写的是
  `const res = await api('/categories/health'); if (res && res.success && res.data) healthData.value = res.data;`
  由于 `api()` 返回的是 `j.data`（数据本体），`res.success` 恒 `undefined`，导致 `/categories/health` 的健康度数据**永远加载不到**（`healthData` 保持空，分组健康度视图不可用）。
- 该文件属会话 S（`AB-PLAN-37`，`in_progress`），U **只登记不改**。请 S（或 C 集成时）按 §2 口径改为：`const res = await api('/categories/health'); if (res) healthData.value = res;`（失败由 catch 静默不阻塞主列表）。
- 建议 S/C 同步在 `tests/api_contract.test.mjs` 或 S 自己的分类元数据脚本里补一条「Categories.vue 零 `res.success` 误判」断言。

## 5. dev-board 登记与测试记录

- 计划：`AB-PLAN-39`（`plan_90117a16-0214-4567-a437-32d81aec854f`），开工已置 `in_progress`，测试通过后置 `done`。
- 测试脚本：`asset-board/tests/api_contract.test.mjs`（命令 `node "E:/游戏/我的传奇管理台/asset-board/tests/api_contract.test.mjs"`，端口 5279，临时 mini http 项目）。
- 脚本登记：`script_ea77572e-5b8b-425d-a917-60611ddc190e`（`type=integration`，`gate=none`，`timeout=300`，`client_request_id=ab-plan-39-api-contract-script`）。
- 关联计划：`link_6d43820e-2770-488e-b6b4-60c8594c6811` → `plan_90117a16-...`（`relation_type=verify`）；关联 Bug：`link_10463bcc-9237-443a-a263-0db5ccae2744` → `bug_a4017f27-...`（`relation_type=verify`）。
- dev-board 触发测试记录：`run_9a986ee5-9054-417c-82ea-99dceb334cee` — **status=passed，exit_code=0，15 通过 / 0 失败，耗时 0.6s**（stdout 20 行，日志 `.dev-board/logs/run_9a986ee5-9054-417c-82ea-99dceb334cee.log`）。
- 本地直接运行 `node asset-board/tests/api_contract.test.mjs`：15 通过 / 0 失败（exit 0）。
- `cd asset-board/web && npm run build`：exit 0。
- Bug `AB-039` 已置 `fixed` 并写入 `fix_info`（日期/文件/验证命令/真实结果/test_run）。
- 未重启 5280 活服务；未写真实游戏仓；未改 `tests/run_all.mjs`。
