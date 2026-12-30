# 交接 · 会话 BY → 会话 C / BH（AB-PLAN-93：真实浏览器全链路 E2E 自动化套件）

> 写入者：会话 BY（独占写 `asset-board/tests/e2e_full_flow.test.mjs`、`reports/E2E全链路自动化报告-2026-12-30.md`、本文件）。
> 依据：`docs/并行开发分工-全链路保障与关系视图四会话-2026-12-30.md` §1、`AB-REQ-97` / `A199`、`AGENTS.md` 第二/三/六/七/八节。
> 红线自查：未写真实库/游戏仓；未重启 5280；未绕过两步发布；未改 `web/dist`（临时构建）；**未提交/不修改业务源码**（E2E 发现的 `ItemDetailPanel.vue` 空引用 Bug 已转 AB-PLAN-102/CH 修复）。

## 1. 交付物

| 编号 | 文件 | 说明 |
|---|---|---|
| BY-1 | `asset-board/tests/e2e_full_flow.test.mjs`（新，约 1200 行） | 隔离临时服务 + 真实 Chrome/Edge CDP 全链路 E2E；端口 5223；自动检测 bun 并用真实 Node 重执行；浏览器不可用显式 `MODE=fallback` 且标注「未执行浏览器点击」 |
| BY-2 | `reports/E2E全链路自动化报告-2026-12-30.md` | 覆盖矩阵、真实/降级模式、复跑记录（含一次 dev-board 重启中断与一次 400→409 断言演进）、与 A117–A198 映射、零写入证据 |
| BY-3 | `docs/交接-P2-BY到C.md`（本文件） | C/BH 集成后 5280 复跑方式与挂载后预期 |
| Bug | `bug_bf4b75b2-d768-4a0b-a869-3fe4e0e3bb94` | 药品详情弹窗空 `primaryAsset` 导致 console TypeError；BY 发现并登记，已转 `AB-PLAN-102`（会话 CH）修复（`ItemDetailPanel.vue` 药品分支 `v-if="primaryAsset"`）；BY 未改该业务文件 |
| 脚本登记 | `script_5cf0c00e-3012-44a3-801b-c9606f647e30` | `POST /api/scripts`，command `node "E:/游戏/我的传奇管理台/asset-board/tests/e2e_full_flow.test.mjs"`，type=integration，timeout=600 |
| 计划关联 | `link_1c556358-4ac1-4f63-8af0-7306dc46092e` | `POST /api/links`，source_type=plan → `plan_129a4637-e8e6-4231-80ab-64d67be806ee`，relation_type=verify |
| test_run | `run_5fd2f253-f186-4d5e-a2fc-e8f76d52f0d3` | **passed / exit 0 / 157488ms**，111 通过 / 0 失败 / 0 未执行，`MODE=browser` |
| 证据 | `temp/e2e-full-flow/`（gitignored） | 16 张关键路径截图 + `trace.json`（111 条断言、API trace、网络状态、未挂载组件分类）；**不入库**，需要时按 §4 复跑重新生成 |

## 2. 脚本行为（给 C/BH 的关键口径）

1. **完全隔离**：不依赖、不重启 5280；自起后端（随机端口）+ 5223 入口代理；`ASSETBOARD_DATA_DIR` 指向 `os.tmpdir()` 临时目录；只导入小规模真实源切片（12 道具 / 2 怪 / 2 套 / 3 店 / 3 任务 / 3 NPC / 2 地图）。
2. **前端构建**：每次运行把**当前 `web/src`** 构建到临时 `dist`（`vite build`），因此 C 集成后的前端改动会被真实覆盖；**不会覆盖共享 `asset-board/web/dist`**，不需要先手工 build。
3. **浏览器**：优先本机 Chrome/Edge 无头 + CDP 真实点击。找不到浏览器 / CDP 不可用 / `E2E_FORCE_FALLBACK=1` 时输出 `MODE=fallback（未执行浏览器点击，非真实 E2E 通过）`，只做 HTTP 契约 + API 写链路，界面点击项标记「未执行」。
4. **Node 运行时**：本机 PATH 的 `node` 可能是 bun shim（无 `node:sqlite`）。脚本检测到 `process.versions.bun` 时自动用真实 Node 重新执行自身；dev-board 无需改命令。
5. **端口互斥**：启动前探测 5223；已被占用直接 `exit 2`，不换端口绕过（符合 AGENTS 门禁互斥）。运行前确认没有其它门禁/脚本占用 5223。
6. **写链路**：只在临时项目内 `PUT 草稿 → POST /api/publish/diff（逐文件指纹二次确认）→ POST /api/publish → GET /api/validate → 发布页回滚（逐字节还原）→ 外部漂移拒滚（400/409 均接受）→ 恢复点`；真实库/游戏仓跑前跑后 mtime+size+sha256 全比对。
7. **预期结果**：真实浏览器 `111 通过 / 0 失败 / 0 未执行 / exit 0`；fallback `50 通过 / 0 失败 / 2 未执行 / exit 0`。

## 3. C 集成后如何在 5280 复跑（安全方式）

> **不要**把本套件的写链路指向真实 5280 真实项目：它会在真实游戏仓 `resources/data/original/items.json` 做发布/回滚演练。5280 的活服务复验只做**只读**冒烟；写链路一律用本套件的隔离临时项目。

### 3.1 集成后的完整复验顺序（建议 C/BH）

1. **C 完成挂载并重启 5280**（C 独占动作；BY 未重启）。
   - 待挂载清单：`mediaRefs` 路由（`/api/media-refs/media/unused`，A170）、`PlayerBoard`/`PlayerPreview`（`/player`，A196）、`MapThumb`（MapList 接入，A197）、`PendingBadge`（导航徽标，A158）、`ShortcutOverlay`（快捷键，A160）。
   - 挂载说明分别见 `docs/交接-P2-AT到C.md`、`docs/交接-P2-BV到C.md`、`docs/交接-P2-BW到D与C.md`、`docs/交接-P2-AJ到C.md`、`docs/交接-P2-AL到C.md`。
2. **5280 只读真实浏览器冒烟**（已有脚本，零写业务数据）：
   ```powershell
   node "E:/游戏/我的传奇管理台/asset-board/tests/ui_e2e_smoke.mjs"
   ```
   预期 `MODE=browser`、全绿；它会验证 9 固定一级、系统分组、卡片/表格、药品分类、缺图、2 个 `?detail=` + ESC、equip_set 零写入口、发布页仅 diff 预览。**不点最终发布、不改数据。**
3. **本套件隔离写链路复验**（推荐每次集成后必跑；证明当前前端 + 后端两步发布/回滚未回退）：
   ```powershell
   node "E:/游戏/我的传奇管理台/asset-board/tests/e2e_full_flow.test.mjs"
   ```
   预期 111 / 0 / exit 0。它不访问 5280，但会构建并使用 C 集成后的最新 `web/src`，所以能捕获挂载引起的回归（如导航项变化、弹窗 props 变化、路由冲突）。
4. **C 集成后的验收口径变化（脚本会自动适应，报告需人工复核）**：
   - `mediaRefs` 挂载后：Media「未引用素材」从「待集成」变为可用表格（脚本同时接受 ready / fallback，不会误报；报告应改为「已挂载/ready」）。
   - `PlayerBoard` / `MapThumb` / `PendingBadge` / `ShortcutOverlay` 挂载后：脚本的「未挂载组件分类」会从「已创建但未挂载」变为「已集成/已挂载」；需要 C 在路由/导航/App 中真实引用后复跑确认。
   - 若 C 给列表/弹窗新增了 DOM 或改文案，优先跑本套件 + `ui_e2e_smoke.mjs`；失败先按真实行为改断言，不得把未跑写成通过。

### 3.2 只读 5280 的边界

- `ui_e2e_smoke.mjs` 只读；不要在本套件上增加「指向 5280 执行发布/回滚」的开关。
- 若确需在 5280 所在机器复验写链路，必须另开**克隆临时项目**（复制真实源到 `os.tmpdir()`，登记临时项目）并按本套件模式执行；真实项目库与游戏仓零写入是硬红线。
- 5280 重启/挂载属于 C 的写权范围；BY 未改 `router.js` / `navigation.js` / `App.vue` / `index.js` / `run_all.mjs`，也未重启 5280。

## 4. 复跑与排障

```powershell
# 真实浏览器（推荐）
node "E:/游戏/我的传奇管理台/asset-board/tests/e2e_full_flow.test.mjs"

# 只验证 fallback 标注（不执行浏览器点击）
$env:E2E_FORCE_FALLBACK='1'
node "E:/游戏/我的传奇管理台/asset-board/tests/e2e_full_flow.test.mjs"
Remove-Item Env:E2E_FORCE_FALLBACK

# 需要时改端口（仍须先确认空闲；默认 5223）
$env:E2E_FULL_FLOW_PORT='5223'
```

| 现象 | 处理 |
|---|---|
| `端口 5223 已被占用…exit 2` | 等占用方结束或换**空闲**端口并记录；不要 kill 他人进程/绕过门禁 |
| 控制台 `No such built-in module: node:sqlite` | `node` 是 bun shim；脚本会自动重执行真实 Node，若仍报错则用 `F:/nvm4w/nodejs/node.exe` 或安装 Node ≥ 22.5 |
| `MODE=fallback` | 检查 Chrome/Edge 是否存在、CDP 端口 9533+ 是否被占用；fallback 结果**不能**当作真实 E2E 通过 |
| dev-board 触发 `error` 且 duration/exit 为空 | 先看 `.dev-board/logs/run_*.log` 是否中途截断；dev-board 重启会中断 run（本次 `run_fa1a15fe…` 即此情况），重跑即可，不得写成通过 |
| 回滚被拒状态码变化 | 并发加固可能返回 **400 或 409**；脚本已接受两者，断言核心是「回滚被拒绝 + 源文件未被覆盖 + external_ 留档」 |

## 5. 证据、登记与提交

- 证据：`temp/e2e-full-flow/`（截图 + trace.json；不入库；复跑会重建）。
- 脚本/关联/test_run 见 §1；最终 test_run `run_5fd2f253-f186-4d5e-a2fc-e8f76d52f0d3` = **passed**。
- Bug `bug_bf4b75b2-d768-4a0b-a869-3fe4e0e3bb94`：BY 发现并登记 → 已转 `AB-PLAN-102`（会话 CH）修复；修复后本套件 console error 0、异常 0（修复提交由 CH 负责，BY 未提交该文件）。
- 主提交：`<待回填>`（message 含 `plan-93` / `AB-PLAN-93` / `AB-REQ-97` / `A199`；不含 `ItemDetailPanel.vue`）；哈希回填后见本行与报告 §8。
- 已知非本轮范围：切片源 75 条 `dangling_ref` 为基线遗留（发布前后 issue 集合相等）；6519 全量性能/并发见 BZ（`AB-PLAN-94`）；R 层/任务图/搜索/配置等专项不在本套件宣称范围（映射见报告 §7）。
