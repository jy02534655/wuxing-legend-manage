---
AIGC:
  Label: "1"
  ContentProducer: 001191340100MA8QP9WJ5400000
  ProduceID: d990f5fb-f05d-4ca1-bf74-93b1d935a10a:60d8b2cb-436e-44b7-9e37-0e83ab82240c
  ReservedCode1: ""
  ContentPropagator: 001191340100MA8QP9WJ5400000
  PropagateID: d990f5fb-f05d-4ca1-bf74-93b1d935a10a:60d8b2cb-436e-44b7-9e37-0e83ab82240c
  ReservedCode2: ""
---
# 交接 P2 会话 AS → C：列表行内快速改值（仅写草稿）

> 计划：`AB-PLAN-63`（`plan_7620abe5-60e1-43ff-85de-97f1c119cfe5`）· 需求 `AB-REQ-67` · 验收 `A169`
> 契约来源：`docs/并行开发分工-未落地能力与保障四会话-2026-12-30.md` §0 / §1 / §5 / §6；`AGENTS.md` §2 / §5 / §6。
> 测试：`asset-board/tests/inline_edit.test.mjs`（端口 5256 只读预留）；前端构建：`npm run build` 通过。

---

## 1. 交付文件（仅 AS 独占写）

| 路径 | 说明 |
|---|---|
| `web/src/lib/inlineEdit.js`（新） | 数值字段白名单 `INLINE_NUMERIC_FIELDS`（14 字段，含道具/怪物主要数值）、`validateInlineValue`、`buildInlinePatch(asset, field, rawText, opts)`、`isInlineEditBlocked`、`ITEM_TABLE_INLINE_FIELDS` 等纯函数 |
| `web/src/components/InlineValueEditor.vue`（新） | 双击进入编辑、Enter 保存、ESC 取消、失焦同 Enter 提交；非法值中文报错不落盘；保存中态；保存成功提示「已入草稿，待去发布（不会自动发布）」 |
| `web/src/views/ItemList.vue` | 表格视图新增 4 个常用数值列（价格 / 堆叠 / 重量 / 需求等级）并接入组件；`onMounted` 动态读 `/api/categories/item/editor` 与 `/api/categories/original_item/editor` 的 `read_only` 判定只读分类 |
| `asset-board/tests/inline_edit.test.mjs`（新） | 12 项断言：白名单、边界、patch 结构、中文报错、只读拦截、源码契约、隔离 mock PUT 仅草稿 |
| `docs/交接-P2-AS到C.md` | 本文件 |

**未触碰**：C 独占的 `server/src/index.js`、`routes/domain.js`、`web/src/router.js`、`navigation.js`、`App.vue`、`tests/run_all.mjs`；未改 `DetailDialog.vue`、后端源码、发布链路、真实游戏仓与 5280 活服务。

---

## 2. 口径与红线

1. **白名单与校验**：`price` / `max_stack` / `weight` / `max_durability` / `required_amount` / `rarity` / `heal_amount` / `heal_mp` / `level` / `exp` / `atk` / `def` / `hp` / `chance`；范围与 `/api/categories/:key/editor` 真实 schema 对齐（如 `price` 0～2147483647 整数、`weight` 0～65535 小数、`max_stack` 1～9999999；演示层 `item` 的 `max_stack` 上限 99999 由 `ItemList.vue` 传 `spec` 覆盖）。禁主键、只读元数据、`stats.*` 嵌套对象、JSON 原文；空值/非数字/科学计数法/单位/越界/非整数均中文报错且 `patch=null`。
2. **仅草稿不发布**：保存只调既有 `PUT /api/assets/:id`，body `{ data: { ...原 data, [field]: 新值 }, status: 'draft' }`；**零** `/api/publish`、`/api/publish/diff` 调用；成功后提示「已入草稿，待去发布（不会自动发布）」，并在详情弹窗 footer 保留既有「去发布（主数据）」入口，用户需按两步发布红线自行确认。
3. **只读分类零入口**：按 `/api/categories/:key/editor` 的 `read_only` 动态判定（不硬编码清单），`read_only=true` 时不进入编辑态；`buildInlinePatch` 亦对 `readOnly` / `asset.read_only` 兜底拦截。
4. **交互**：表格行 `@row-click` 打开详情大弹窗；行内编辑器 `@dblclick.stop` / `@keyup.enter.stop.prevent` / `@keyup.esc.stop.prevent` 均阻止冒泡，避免双击改值误触详情弹窗。ESC 取消不落盘，非法值中文 `ElMessage.error` 提示并退出编辑态。

---

## 3. C 集成建议

- 无需挂载路由或后端：`ItemList.vue` 已在表格视图直接接入；`ItemList.vue` 的 `router`/`App.vue` 仍由 C 统一维护。
- 建议验收断言：`node asset-board/tests/inline_edit.test.mjs` 全绿（12/12 exit 0）＋ `npm run build` 通过；页面上双击「价格」列 → 输入 `250` Enter → 显示「已入草稿，待去发布」、状态列变「草稿」且 `publish_job` 为空；输入 `abc` / `-1` / `12.5` 显示中文报错且无 PUT 请求；只读分类（如 `monster` 对应分类）行内提示只读原因、不可编辑。
- 术语沿用：`draft→草稿`、`publish→发布`；待发布徽标「待发布 N」不变。

---

## 4. dev-board 登记证据

| 项目 | 值 |
|---|---|
| 脚本 | `asset-board/tests/inline_edit.test.mjs`（5256，绝对路径命令） |
| 注册 / 链接 | `POST /api/scripts` + `POST /api/links`（`AB-PLAN-63`, `relation_type=verify`） |
| `test_run` | `run_72699e35-f218-47e2-be4e-bdd0e4e8ad79`，`status=passed` / `exit_code=0` / `duration_ms=239`；12 项断言全绿（dev-board 日志可复核） |
| 计划 | `AB-PLAN-63` checklist 3/3 勾齐并置 `done` |
| 提交 | commit message 带 `plan-63` |
