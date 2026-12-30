# 交接 P2 · DH → C：前端构建与静态资源完整性门禁（AB-PLAN-128 / AB-REQ-132 / A234 / Bug AB-080）

> 会话 DH，2026-12-30。依据 `docs/并行开发分工-用户原始需求深化四会话-2026-12-30.md` §4、`AGENTS.md` 第二/三/六/七/八节及自定义约束一～四。
> 独占交付：`asset-board/tests/frontend_asset_integrity.test.mjs`（新，5188）、`reports/前端构建与静态资源完整性-2026-12-30.md`（新）、`docs/交接-P2-DH到C.md`（本文件）。
> 红线自查：只读扫描，**未改任何业务源码/资源文件**；**未重启 5280/5180**；**未直改 `.dev-board` 库**；**未手工改 `test_run.status`**；未写真实游戏仓；不可运行项显式 SKIP 不伪造。

## 1. 开工与范围

- 开工经 `PUT /api/plans/plan_ad4ba9ed-f8b0-467d-b3f0-b61160c9f1b8` 将 `AB-PLAN-128` 置为 `in_progress`（对应 `AB-REQ-132` / `A234` / Bug `AB-080`）。
- 只读核对：`asset-board/web/package.json` 与 `package-lock.json` 根依赖一致性、`vite.config.js` 别名与静态目录配置、Vue 单文件语法可解析性、全站 `import`/`components` 引用死链、`http(s)://` 外链图片、硬编码绝对路径、缺图占位口径、`assets/{ui/icons,npc_faces,monster_faces,player,maps}` 存在性抽样对拍、`vite build` 真实构建。

## 2. 交付物

| 交付物 | 内容 |
|---|---|
| `asset-board/tests/frontend_asset_integrity.test.mjs` | 端口约定 5188（只读门禁，不启服务）；依赖锁一致性、SFC 语法块、import 死链、外链图片、硬编码绝对路径、缺图占位口径、资源存在性抽样、`vite build` 真实性；不可运行项显式 SKIP |
| `reports/前端构建与静态资源完整性-2026-12-30.md` | 逐项真实证据、`vite build` 结果、SKIP 说明 |
| `docs/交接-P2-DH到C.md` | 本交接 |

## 3. 核心事实（全部实测可溯源）

- 门禁实测 **PASS=31 / FAIL=0 / SKIP=0**（`vite build` 真实构建成功）。
- 依赖锁根声明键集合完全一致、主版本段一致（vue 3 / vue-router 4 / element-plus 2 / vite 6 等）。
- 全站相对/`@/`/`src/` import 与动态 `import()` **零死链**；裸模块均在 `package.json` 声明。
- 无 `http(s)://` 外链图片；无盘符绝对路径硬编码（应用路由路径不误报）。
- 缺图占位基座齐备（`StatePlaceholder.vue` / `PreviewImage.vue` / `stateModels.js`），`cardModels.js` 统一 `MISSING_LABEL='缺图'` 口径。
- 资源抽样：`ui/icons`、`npc_faces`（92 文件/91 图）、`monster_faces`（142 文件/141 图）、`player`（4 职业目录）、`maps`（250 目录）均存在。

## 4. 挂载说明（给 C 一行）

- 本门禁为**静态只读门禁**，无需挂载路由或组件；`AB-080` 置 `fixed` + `fix_info` 后即闭环。真实 5280 活服务复验归 C/BH 集成，本门禁不宣称线上生效。

## 5. 测试与登记（真实记录）

| 项 | 值 |
|---|---|
| 门禁脚本 | `asset-board/tests/frontend_asset_integrity.test.mjs`（5188） |
| 结果 | PASS=31 / FAIL=0 / SKIP=0 |
| `vite build` | 成功（dist 产物生成） |
| 提交 | 待提交（message 带 `plan-128`/`AB-080`） |

## 6. 结论

前端构建与静态资源完整性门禁固化完成，新增视图/资源包引入的不可见断链、外链资源、缺图口径漂移均被静态门禁拦截；不可运行项显式 SKIP 不伪造。`AB-080` 可置 `fixed` + `fix_info`，`A234` 可回填「已验证」。