# 交接：P2 会话 BB → C（AB-PLAN-70 / AB-REQ-74 / A176）

> 日期：2026-12-30。写者：会话 BB。读者：会话 C（终局收口）与后续运维。
> 分工依据：`docs/并行开发分工-事务加固与终局治理四会话-2026-12-30.md` §2。
> 本会话性质：**只读核查 + 仓库归口治理**，未改任何业务源码，未重启 5280，未删除 `.workbuddy-ai/`，未 `git push`。

---

## 1. 交付物一览

| 编号 | 交付物 | 路径 / 证据 | 状态 |
|---|---|---|---|
| BB-1 | 根 `.gitignore` 补 4 项忽略：`.loomy-skill-*/`、`.loomy-browser-downloads/`、`.workbuddy-ai/`、`*.lnk` | `.gitignore` 第 6–9 行；`git check-ignore -v` 四项全部命中；`git status --porcelain -uall` 不再出现上述产物 | 完成 |
| BB-1 | `temp/`、`.temp/` 顶层无主 `*.log` → `log/`：**40 个**（temp 31 + .temp 9），合计 275,642 B，逐文件 sha256 迁移后复核一致 | 迁移清单表：`docs/仓库归口与运维-2026-12-30.md` §3.2；机器清单：`temp/bb_log_manifest.json`（完整 64 位 sha256）；迁移脚本 `temp/bb_migrate.mjs`；迁移后 `temp/`、`.temp/` 顶层 `*.log` = 0 | 完成 |
| BB-2 | 只读核查 `start.bat` / `start-all.mjs` / `server/src/index.js` / `db.js` / 两份 `package.json` + `package-lock.json`，产出归口运维文档 | `docs/仓库归口与运维-2026-12-30.md`（§4 启动链、§5 依赖复现） | 完成 |
| BB-2 | web 锁文件漂移如实录入 Bug | **AB-061**（open / normal / 流程缺陷）：`[AB-061] asset-board/web/package.json 声明 @element-plus/icons-vue，但 package-lock.json 根依赖未同步（npm ci 复现风险）`；dev-board id `bug_b9f444f7-783a-4a37-91b7-39d9be0fbe34` | 完成（保持 open，待锁修复 + `npm ci` 实测） |
| BB-3 | 守卫脚本（端口约定 5246，纯只读静态检查、不 listen） | `asset-board/tests/repo_hygiene.test.mjs`（8 段 55 断言）；本地 + dev-board 均全绿 exit 0 | 完成 |
| BB-3 | dev-board 登记 / 关联 / test_run | script `script_0f505c36-3705-4ac7-a989-7add253472b0`；link `link_05740b2a-0c30-41a8-8646-6b3e61d1adeb`（plan verify）；run `run_903ea5ce-6325-43af-b717-fbd167c4ed42` **passed**（exit 0，duration 843ms） | 完成 |
| BB-3 | 计划与验收状态 | AB-PLAN-70 → **done**（config checklist BB-1/2/3 ☑，test_cases TC-70-01/02/03 原样保留）；A176 验收 → **已验证（2026-12-30，run_903ea5ce… exit 0，55/0）** | 完成 |
| BB-3 | 提交 | 见 §5（message 内联 `plan-70`；`log/` 被 gitignore 不入库） | 完成 |

## 2. 迁移摘要（给 C 复核用）

- 范围：仅 `temp/`、`.temp/` **顶层** `*.log`（非递归）；迁移前逐文件验证未被占用（FileShare.None 试开全部通过）、在 docs/reports/temp 脚本中无引用方在写。
- 40 个文件均为无主日志（构建输出 / 测试 stdout / DevTools stderr / npm warn），按文件名前缀与内容头标归属：ac-*→AC（AB-PLAN-43）、ah-*→AH（45）、aj-*→AJ（47）、al-*→AL（49）、ao_gut→AO（51）、ap-chrome.log→AP（浏览器 stderr 残留）、ar_guard_*→AR（59）、av-fault→AV（66）、w-*→W（24/25）、test_*/run_all*/n-run-all/ops_pages/system_pages→早期 W/集成会话、.temp 的 consistency-*/l-after/obg-test/run_*→早期会话。
- **未迁移（有意保留）**：嵌套 `.log` 42 个 —— AP/UI-E2E Chrome profile 内部 LevelDB 日志（`temp/ap-chrome-9411`、`temp/ap-chrome-bg`、`temp/ap-chrome-manual`、`temp/ui-e2e-chrome-15364`）与 AY 会话在写的 `temp/ay/dq_test.log`、`temp/ay/dq_test2.log`。
- **他人 temp 非日志零改动**：迁移前后快照对照（`temp/bb_snapshot_before.json` / `temp/bb_snapshot_after.json`）——`temp` 非日志 1553→1557（+4 为本会话 `bb_*` 临时脚本）、missing=0、changed=0；`.temp` 10→10、missing=0、changed=0。
- `.workbuddy-ai/` 保留原样（只加忽略，未删除未修改）。
- 另：早期 ACL 诊断误落根目录的 `.acl-recovery/` 已移入 `temp/bb-acl-recovery/`，`git status` 已无该目录。

## 3. 运维发现（BB-2 结论速览）

1. `start.bat`：`npm install`（非 `npm ci`）；校验 Node.js ≥ 22.5（`node:sqlite`）；`node_modules` 存在则跳过安装、`dist/index.html` 存在则跳过构建；最终 `node start-all.mjs`。
2. `start-all.mjs`：默认 PORT 5280，win32 下 `netstat` 找占用 PID 后 **`taskkill /F` 强杀再重启** —— 多会话期间禁止随意运行（本会话未运行、5280 未重启，仍为 PID 15356）。
3. server 依赖：`package.json`（express ^4.21.2）与锁根一致，锁定 4.22.3 带 integrity —— 静态一致。
4. **web 依赖锁漂移（Bug AB-061，open）**：`package.json` 声明 `@element-plus/icons-vue ^2.3.1`，锁根 `packages[""].dependencies` 缺该键（仅作 element-plus 传递依赖存在，2.3.2 带 integrity）；已安装版本与锁条目一致（icons 2.3.2 / element-plus 2.14.10 / vue 3.5.48 / vue-router 4.6.5 / plugin-vue 5.2.4 / vite 6.4.6）。时间线：a1dc091（2026-12-29 22:55）加依赖未同步锁。
5. **`npm ci` 未实际运行**：所有可行性表述均为静态推断，文档与本文均标注「未验证」；修复 AB-061 时须先更新锁再实测 `npm ci`，不得把推断写成已验证。
6. 无根 `package.json` / 根锁文件；数据目录 `ASSETBOARD_DATA_DIR`（默认 `asset-board/server/data`）。

## 4. 给 C 的复跑命令

```bash
# 守卫脚本（只读静态检查，不占端口，几秒完成）
node "E:/游戏/我的传奇管理台/asset-board/tests/repo_hygiene.test.mjs"

# dev-board 侧复跑（脚本已登记，同脚本在跑会 skipped，同项目在跑会 queued——照实记录）
#   POST http://127.0.0.1:5180/api/test-runs/run/script_0f505c36-3705-4ac7-a989-7add253472b0
#   body: {"plan_id":"plan_cb1b7a02-68b1-405f-be37-417cd2916535","mode":"wait"}

# 归口复核
git check-ignore -v .loomy-skill-x/a .loomy-browser-downloads/x .workbuddy-ai/x start.bat.lnk
git status --porcelain -uall        # 不应再出现 .loomy-* / .workbuddy-ai / *.lnk
Get-ChildItem temp,\.temp -Filter *.log -File   # 顶层应为 0 个（PowerShell）
```

## 5. 提交记录

| 提交 | 内容 | message |
|---|---|---|
| `40061e5`（主提交） | `.gitignore` + `docs/仓库归口与运维-2026-12-30.md` + `docs/交接-P2-BB到C.md` + `asset-board/tests/repo_hygiene.test.mjs`（486 行新增，仅 BB 独占路径） | `plan-70: BB 会话仓库归口治理与启动运维健壮性（.gitignore 补四项、40 个无主 *.log 迁 log/、归口运维文档、repo_hygiene 5246）` |
| 哈希补记提交（紧随主提交） | 本节哈希补记（复用 AE 会话先例：不 rebase 他人提交，用小提交补记） | `plan-70: BB 交接补记主提交哈希` |

> 说明：本次提交仅含 BB 独占写范围四个路径；`log/`、`temp/`、`.temp/` 均被 gitignore 不入库；工作区中其他会话的改动未 add、未提交。

## 6. 红线自检（BB 收尾）

- [x] 未删除/未修改 `.workbuddy-ai/`（仅加忽略）
- [x] 未动他人 temp 工作脚本/夹具（快照对照 missing=0 changed=0；嵌套 profile 与 AY 活动日志未迁移）
- [x] 未改业务源码（改动仅 `.gitignore`、两份 docs、一个新测试脚本）
- [x] 未重启 5280、未运行 `start.bat` / `start-all.mjs`
- [x] `npm ci` 未运行，全部标注「未验证」
- [x] 未 `git add -A` / 未 `git push`；共享 `temp/commit_msg.txt` 未使用（message 内联 plan-70）
- [x] test_run 经 dev-board 触发并如实记录 passed（未手工改 run 状态）；Bug AB-061 保持 open
- [x] AB-PLAN-70 done 前满足：脚本已入库（registered + linked）、test_run passed、TC-70-01/02/03 留存
