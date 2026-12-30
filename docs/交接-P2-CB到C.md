# 交接 · 会话 CB 到 C（AB-PLAN-96：两步发布影响面预演与逐字段 diff 面板）

> 写入者：会话 CB（独占写 `asset-board/web/src/lib/publishImpact.js`（新）、`asset-board/web/src/components/PublishImpactPanel.vue`（新）、`asset-board/tests/publish_impact.test.mjs`（新）、本文件；以及 dev-board 脚本登记 / 关联 / test_run / 计划状态）.
> 依据：`docs/并行开发分工-全链路保障与关系视图四会话-2026-12-30.md` §4、`AB-REQ-100` / `A202`、`docs/交接-P2-AP到C.md`、`docs/交接-P2-N到C.md`。
> 计划：`AB-PLAN-96`（`plan_a98d6450-7cdf-4a4c-8d41-d3f9e19b55f5`）；需求：`AB-REQ-100`；验收：`A202`。
> 红线自查：**未修改** `server/src/core/publisher.js`、`server/src/routes/publish.js`、`web/src/views/Publish.vue`、`web/src/lib/publishScope.js`；未绕过「保存草稿 → POST /api/publish/diff 二次确认 → 发布」；**未重启 5280**；只 `git add` 本会话独占路径，commit message 内联 `plan-96` / `AB-PLAN-96`；新组件未挂载前不宣称线上可见。

## 1. 交付物

| 编号 | 文件 | 说明 |
|---|---|---|
| CB-1 | `asset-board/web/src/lib/publishImpact.js`（新） | 纯函数（无 Vue/DOM/fetch）：消费 `POST /api/publish/diff` 结果，复用 `publishScope.js`（`summarizeRemoved` / `removedConfirmText`）与 `publishStats.js`（`formatJobStats` / `formatFileStat` / `formatChangeStat` / `statCount`）口径。导出 `buildPublishImpact(diff, opts)`：① 逐文件格式指纹变化摘要（`ok / drift / unavailable / legacy`，缩进 / 换行 / 尾换行 / BOM 逐项 chips；支持 `file.expected_fingerprint` 或 `opts.expectedFingerprints[path]` 对比漂移，也识别 `fingerprint_drift=true`）；② 逐条目字段级 `old→new` 归类为 `numeric / text / reference / drop` 并保留原值不篡改；③ 受影响引用统计（diff 内引用字段 + 可选 `opts.references` 传入 `GET /api/assets/:id/refs` 的 `in/out/prob/textRefs` 或 `inbound/outbound/textual`，按方向 / 关系 / 分类聚合）；④ 风险分级（`high/medium/low/info`）：只读分类 `blocked`（兼容逐条明细与 AB-057 按分类汇总 `count/items/reasons`）、格式指纹漂移 / 不可用（high，需二次确认）、旧版指纹未回传（low）、源文件删除条目 `allow_restore`（开启 high + 需二次确认，关闭 medium 默认不写回）、掉落变更（medium）、引用变更（low）、新增条目（info）。另导出 `filterFiles / filterEntries / filterReferenceItems / filterRisks` 与标签映射辅助，常量 `REDLINE_STEPS / REDLINE_TEXT / REDLINE_HINT`。 |
| CB-2 | `asset-board/web/src/components/PublishImpactPanel.vue`（新） | 「逐文件 / 逐条目 / 引用影响」三视图（el-tabs）；风险级别、字段类型、引用方向筛选与关键字搜索；风险标记逐项展示（级别 / 计数 / 需二次确认）；顶部**常驻**两步发布红线 `el-alert`（`:closable="false"`，`data-redline="1"`，展示 `保存草稿 → diff 二次确认 → 发布` 步骤与「不提供绕过 diff 的直接发布入口」）；`allow_restore` 区块复用 `removedConfirmText` 文案，开关开启先 `ElMessageBox.confirm` 二次确认再 `emit('update:allowRestore')`，取消回退；**全组件无任何发布按钮 / 无 `/api/publish` 调用 / 无写请求**，只读预演。 |
| CB-3 | `asset-board/tests/publish_impact.test.mjs`（新） | 端口 5220；覆盖：diff 样本归类（数值 / 文本 / 引用 / 掉落）、字段级 old→new 与输入零篡改、指纹摘要 / 漂移 / 不可用 / legacy、风险分级排序与只读 blocked（原始 + 汇总）、`allow_restore` 开关两种风险提示、`references` 补充引用统计、筛选函数、空 diff 安全、组件源码契约与 `@vue/compiler-sfc` 静态编译、临时项目真实 `POST /api/publish/diff`（item 数值/文本、original_drop 掉落、只读 original_npc blocked、源文件删条目 removed_in_source）、真实游戏仓零写入、交接文档断言。 |
| 交接 | `docs/交接-P2-CB到C.md`（本文件） | C 在 `Publish.vue` 的一行接入说明、接口与注意事项。 |

## 2. 给 C 的一行接入说明（`views/Publish.vue`，CB 未改）

`Publish.vue` 模板在「源文件中已删除的条目」卡片之后、逐文件卡片之前加一行组件标签即可（另在 `<script setup>` 加一行 import）：

```vue
<PublishImpactPanel :diff="diff" v-model:allow-restore="allowRestore" />
```

```js
import PublishImpactPanel from '../components/PublishImpactPanel.vue';
```

- **为什么是 `v-model:allow-restore="allowRestore"`**：面板与现有 `Publish.vue` 的 `allowRestore` 开关共用同一状态；面板内切换开启时先弹 `removedConfirmText` 二次确认，确认后才写回，取消保持关闭；正式发布的 `doPublish` 仍会在 `allowRestore=true` 时再次确认并走 `buildPublishScope({ ..., allowRestore })`，语义衔接、不降级。
- 若不希望共用一个开关，也可只写 `<PublishImpactPanel :diff="diff" />`（面板内部自带 `allow_restore` 预演开关，仅影响风险提示展示，不发任何请求；正式请求仍由 `Publish.vue` 现有逻辑决定）。
- 可选增强（跨分类入/出引用）：若希望「引用影响」视图展示 `GET /api/assets/:id/refs` 的 `in/out/prob/textRefs`，把已拉到的结果按 `asset_id` 映射传给 `:references="refsByAsset"` 即可（纯 props，组件内部不自行请求）；不传时只按 diff 中的引用字段统计，并在界面明确提示。
- 组件不引入新路由 / 导航 / 后端路由，不需要改 `router.js` / `navigation.js` / `App.vue` / `main.js`；`vite build` 随 `Publish.vue` 打包。
- 组件 props：`diff`（`POST /api/publish/diff` 的 `data`，必传）、`allowRestore`（Boolean，默认 false）、`references`（Object，默认 null）、`expectedFingerprints`（Object，默认 null，可选按 `path → 指纹` 基线做漂移对比）；emits：`update:allowRestore`、`restore-confirmed`、`restore-blocked`。
- **无直接发布入口**：面板没有任何发布按钮，不调用 `/api/publish`；C 接入时也请勿在面板内新增绕过 diff 的发布动作，发布入口继续只保留 `Publish.vue` 现有 `doPublish` 二次确认链路。

## 3. 契约与口径（`buildPublishImpact` 返回值摘要）

- `redline`：`{ steps: ['保存草稿','diff 二次确认','发布'], text: '保存草稿 → diff 二次确认 → 发布', hint, enforced: true, direct_publish: false }`。
- `totals`：`{ files, assets, field_changes, kinds: { numeric, text, reference, drop }, blocked, removed_in_source, references_affected, risks, diff_total_changes, diff_total_assets }`；`stats_text` 通过 `publishStats.formatJobStats({ files, assets, changes })` 生成，和现有发布页口径一致。
- `files[]`：`{ path, asset_count, field_count, kind_counts, fingerprint: { status: 'ok'|'drift'|'unavailable'|'legacy', ok, drift, mismatch, available, chips:[{key,label,value}], text, reason, expected, changed, fingerprint? }, entries, risk_codes, risk_level }`。
- `entries[]`：`{ file_path, asset_id, category, biz_key, name, is_new, fields: [{ field, label, old, new, old_text, new_text, kind, kind_label }], field_count, kind_counts, has_reference, has_drop, risks, risk_codes, risk_level }`。`old/new` 原样保留 diff 值，不重算、不修改输入对象。
- 字段归类规则（优先级 掉落 > 引用 > 数值 > 文本）：`drops` / 字段或标签含 `drop` / 标签含「掉落」→ `drop`；`_id/_ids/_ref/_key` 后缀与 `giver_npc/turn_in_npc/target_*/stock_template/prerequisites/objectives/rewards/spawn_regions/external_links/services/dialogue_entries/kind/kinds/pool` → `reference`；新旧值均为有限数字（或数字数组，允许一侧空）→ `numeric`；其余（字符串、布尔、对象、混合数组）→ `text`。
- `blocked`：`{ count, raw_count, categories, grouped:[{ category, count, reasons, items }], text }`，同时兼容逐条 blocked 明细与 AB-057 汇总项（`count` 权重）。
- `removed`：`{ count, items, allow_restore, confirm_text, requires_confirm, hint }`，`confirm_text` 直接来自 `publishScope.removedConfirmText`。
- `references`：`{ total, field_count, inbound_count, outbound_count, prob_count, text_count, relation_count, external_available, field_refs, items, by_relation, by_category, by_source }`。
- `risks[]`：`{ code, kind, level, requires_confirm, count, title, detail, items }`，按 `high → medium → low → info` 排序；`risk_level` 为最高级别（无风险为 `none`）。
- 风险分级规则：`fingerprint_drift`（high，指纹漂移或不可用，需二次确认）；`allow_restore_on`（high，需二次确认）；`allow_restore_off`（medium，默认不写回）；`blocked_readonly`（medium）；`drop_change`（medium）；`reference_change`（low）；`fingerprint_legacy`（low）；`new_entry`（info）。

## 4. 验证与 dev-board 记录

- 本地直跑：`node asset-board/tests/publish_impact.test.mjs`（端口 5220，独立临时 `ASSETBOARD_DATA_DIR` 与临时项目，真实游戏仓只读）→ **见下方回填结果**。
- SFC 静态编译：`@vue/compiler-sfc` `parse` / `compileScript` / `compileTemplate` 均无错误。
- dev-board 脚本登记、关联、`test_run` 与提交哈希：见下方回填（服务端 REST 执行，未手改库）。

### 4.1 回填（执行后更新）

- 测试结果：本地直跑（真实 node v24.24.0）`publish_impact.test.mjs: 通过 79 / 失败 0（端口 5220）`，exit 0；经 dev-board 触发同结果 **status=passed / exit_code=0 / 耗时 45484ms**。
- 脚本登记：`script_66df95d7-750b-4d04-b309-c710c2e79e65`（`POST /api/scripts`，type=integration，timeout=300，gate=none，command=`node "E:/游戏/我的传奇管理台/asset-board/tests/publish_impact.test.mjs"`，client_request_id=`ab-plan-96-cb-publish-impact-script-v1`）。
- 计划关联：`link_bbf2b075-7a4f-470e-87c0-0d8806c9b4fb`（`POST /api/links`，source_type=plan → `plan_a98d6450-7cdf-4a4c-8d41-d3f9e19b55f5`，relation_type=verify）。
- `test_run`：`run_a38fbb12-92aa-4121-8a72-9b5c1b21f1aa`（`POST /api/test-runs/run/script_66df95d7-750b-4d04-b309-c710c2e79e65`，plan_id=`plan_a98d6450-7cdf-4a4c-8d41-d3f9e19b55f5`）**status=passed，exit_code=0，耗时 45484ms**；触发前 `/api/health` `running=0, queued=0, retrying=0`，无排队 / 跳过。
- 提交通知：主提交 `f8b9e83`（message 含 `plan-96` / `AB-PLAN-96` / `AB-REQ-100` / `A202`），仅 `git add` 本会话 4 个独占路径；本行哈希更新为后续文档提交。
- 计划状态：`AB-PLAN-96` 开工置 `in_progress`，测试门槛通过后已置 `done`（checklist 3/3 ☑，`closure_gaps=[]`，`test_run_total=1 / test_passed_total=1`）；验收 `A202` 经 REST 置 `已验证（2026-12-30）`；需求 `AB-REQ-100` 派生状态 `implemented`。

## 5. 已知限制与注意事项

1. **未在浏览器实机挂载**：按分工 CB 不修改 `Publish.vue` / `router.js` / `navigation.js` / `App.vue`，也未重启 5280；组件行为通过纯函数单测、源码契约断言与 SFC 静态编译验证，C 接入并重启/构建后请在 `/system/publish` 复验三视图与风险筛选。
2. **引用影响数据源**：不传 `references` 时按 diff 中引用字段统计（`field_count` 等），不会凭空声称跨分类入/出引用；传入 `GET /api/assets/:id/refs` 结果后补充真实的 `in/out/prob/textRefs` 计数。
3. **格式指纹漂移基线**：diff 后端只回传当前源文件真实指纹；要与历史基线比较时需在 diff 文件对象附 `expected_fingerprint`/`baseline_fingerprint`/`previous_fingerprint`，或通过 `opts.expectedFingerprints[path]` 传入；未提供时仅按指纹可用性与后端漂移标记分级，不伪造基线。
4. **测试隔离**：`publish_impact.test.mjs` 使用 5220、系统临时目录与临时项目；真实游戏仓只读，源文件 sha256 在测试前后比对不变。
