# 交接 · 会话 BI → 会话 C（AB-PLAN-77：依赖锁复现修复与编号勘误）

> 写入者：会话 BI（独占写 `asset-board/web/package-lock.json`、`asset-board/tests/lock_repro.test.mjs`（新）、`reports/依赖复现验证-2026-12-30.md`、本文件；dev-board `bug_b9f444f7` 标题/状态更新与脚本登记）。  
> 契约：`docs/并行开发分工-依赖锁与遗留缺陷四会话-2026-12-30.md` §1、`AGENTS.md` 第二/三/五/六/七节。  
> 更新时间：2026-12-30。  
> 红线自查：未改 `asset-board/web/package.json`（零语义变更）；未碰业务源码与在跑会话文件；未直接写游戏仓或真实库；未替换他人提交；未手工改 `test_run.status`；仅 `git add` 本会话独占路径。

## 1. 交付与结果

| 编号 | 任务 | 结果 / 证据 |
|---|---|---|
| BI-1 | 锁文件同步 | **完成**。`asset-board/web/` 执行 `node .../npm-cli.js install --package-lock-only` exit 0（up to date in 3s）；`package-lock.json` 仅新增 1 行 `"@element-plus/icons-vue": "^2.3.1"` 到 `packages[""].dependencies`，无其他依赖漂移；`package.json` 未改动（sha256 `95f2dc65…` 不变）。`packages[""]` 的 dependencies/devDependencies 与 `package.json` 6 项逐项一致；锁内 `node_modules/@element-plus/icons-vue@2.3.2` 条目与 integrity 保持。 |
| BI-2 | 可复现性真实验证 | **完成（未降级）**。独立临时副本 `temp/bi-lock-repro-1798624471`（不含 `node_modules`，不触碰 `web/node_modules`）：`npm ci --prefer-offline` exit 0（added 57 packages in 43s）→ `npm run build` exit 0（vite 6.4.6，1731 modules，built in 11.54s，dist 产物生成）。离线缓存充足，未触发降级兜底。完整命令/输出/哈希见 `reports/依赖复现验证-2026-12-30.md`。 |
| BI-3 | 守卫 / 勘误 / 交接 | **完成**。`asset-board/tests/lock_repro.test.mjs`（端口约定 5239，不监听）本地直跑 37 通过 / 0 失败；经 dev-board 注册并触发 `test_run` **passed / exit_code=0**（2147ms）；`bug_b9f444f7` 经 REST 修正标题误标 `[AB-061]`（保留原 id 与原文留痕）并置 `fixed` + `fix_info`；报告与交接落盘；提交见 §3。 |

## 2. 关键决定与给 C / 归属方的提示

1. **锁文件 diff 仅 1 行**：`asset-board/web/package-lock.json` 根 `dependencies` 补 `"@element-plus/icons-vue": "^2.3.1"`；`package.json` 零改动，版本语义保持 `^2.3.1 / ^2.9.1 / ^3.5.13 / ^4.5.0 / ^5.2.1 / ^6.0.5`。`npm install --package-lock-only` 未升级任何锁内包版本（108 个 `packages` 条目仅根声明新增 1 键；107 个 `node_modules/*` 条目均保持 `version/resolved/integrity`）。
2. **npm 调用方式**：Git Bash 下 `npm.cmd` 包装器输出编码异常，统一改用 `node "F:/nvm/v24.24.0/node_modules/npm/bin/npm-cli.js" ...`（npm 11.21.3），命令语义等同 `npm`。npm 11 提示 `esbuild@0.25.12` postinstall 未在 allowScripts 覆盖列表，但锁内 `@esbuild/win32-x64` 平台包正常安装，`vite build` 已实际成功，不影响可复现结论。
3. **Bug 编号勘误（保持留痕）**：`bug_b9f444f7-783a-4a37-91b7-39d9be0fbe34` 原标题误标 `[AB-061]`，实际与 BE（`AB-PLAN-73`）修复的 `/api/assets` 索引 `AB-061` 无关。经 REST `PUT /api/bugs/:id` 将标题前缀改为 `[锁漂移·AB-061误标勘误]`（去掉误导编号，保留「AB-061误标勘误」字样以便追溯），`id`、`client_request_id`、`plan_id`、描述/步骤/实际/期望原文全部保留，并在 `description` 末尾追加勘误说明；`fix_info` 记录修复日期、涉及文件、验证命令、test_run id 与提交哈希。
4. **跨会话断言（未改他人文件）**：
   - `asset-board/tests/repo_hygiene.test.mjs`（BB / 5246）§8 在锁根补齐 `@element-plus/icons-vue` 后走「已修复」分支，要求 `docs/仓库归口与运维-2026-12-30.md` 同时含 `AB-061` 与「已修复/已同步」口径；该文档仍写「锁文件漂移 / npm ci 未验证」，且不在 BI 独占写范围。请 BB/C 同步该文档（更新 §5.2/§5.4 现状、并标注本次 `npm ci` 已实测通过）。本会话实测 `repo_hygiene.test.mjs`：该单项失败；另 5 项失败为沙箱内 git dubious-ownership 环境限制导致 `git check-ignore/status` 无法执行，与本次改动无关。
   - 其他会话脚本若引用旧锁漂移/`[AB-061]` 口径，请同步改为「已修复，锁根含 `@element-plus/icons-vue ^2.3.1`，`test_run run_76f39bfe…`」。
5. **`package.json` 未改**：无新增依赖、无区间变更；后续如需依赖升级另走需求/计划。

## 3. dev-board 登记、test_run 与提交

- 计划：`AB-PLAN-77`（`plan_7f971eac-e5bb-4dee-9418-0a9584d7ae91`）开工置 `in_progress`；测试门槛通过且 Bug 闭环后经 REST PUT 置 **`done`**，checklist 三项回填完成。
- 脚本：`script_b781d1cc-f564-4047-9082-84804d7f3963` — `node "E:/游戏/我的传奇管理台/asset-board/tests/lock_repro.test.mjs"`（type=integration，timeout=300，tags=[integration,audit]）。
- 关联：`link_a87398a6-f69c-4bd9-8d1a-4a762a25e362`（regression → `AB-PLAN-77`）。
- `test_run`：`run_76f39bfe-9890-4fd6-9d5b-10e82d8834c9` **passed / exit_code=0**（2147ms，stdout 46 行，通过 37 / 失败 0）。
- Bug：`bug_b9f444f7-783a-4a37-91b7-39d9be0fbe34` 经 REST PUT 更新 `title`（勘误）+ `status=fixed` + `fix_info`（含 `test_run` 与提交哈希）。
- 提交：主提交 **`51dc0d1`**（仅 `git add` 本会话 4 个独占路径：`asset-board/web/package-lock.json`、`asset-board/tests/lock_repro.test.mjs`、`reports/依赖复现验证-2026-12-30.md`、`docs/交接-P2-BI到C.md`；message 内联带 `plan-77` / `AB-PLAN-77` / `AB-REQ-81` / `A183`）；回填哈希的补充提交亦带 `plan-77`。
