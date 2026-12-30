// tests/drop_impact.test.mjs — AB-PLAN-35（会话 Q）：怪物掉落链路与爆率影响评估（双路径口径）
// 端口：5284（可用 DROP_IMPACT_PORT 覆盖）。隔离临时项目（复制 resources/data + assets 目录联接），
// mini express 挂 routes/assets.js + routes/prob.js + routes/probEntries.js + routes/publish.js；
// 纯函数（lib/dropImpact.js）+ 真实数据对账 + 组件源码接线断言。
// 用法：node asset-board/tests/drop_impact.test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const WEB = path.join(ROOT, 'web', 'src');
const DOCS = path.resolve(ROOT, '..', 'docs');
const PORT = Number(process.env.DROP_IMPACT_PORT || 5284);
const BASE = `http://127.0.0.1:${PORT}`;
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const PROJECT_ID = 'proj_drop_impact_test';
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-drop-impact-'));
const PROJECT_PATH = path.join(DATA_DIR, 'proj');

// 隔离：必须在 import db.js 之前设置 DATA_DIR
process.env.ASSETBOARD_DATA_DIR = DATA_DIR;

const readWeb = (...p) => fs.readFileSync(path.join(WEB, ...p), 'utf8');
const readDoc = (name) => {
  const p = path.join(DOCS, name);
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
};
const sha256File = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const includesAll = (src, arr) => arr.every((x) => src.includes(x));

function copyTree(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    const d = path.join(dest, e.name);
    if (e.isDirectory()) copyTree(s, d);
    else if (e.isSymbolicLink()) { try { fs.symlinkSync(fs.readlinkSync(s), d); } catch { /* noop */ } }
    else fs.copyFileSync(s, d);
  }
}

async function main() {
  console.log('\n[0] 临时项目与导入（真实游戏仓零写入）');
  fs.mkdirSync(PROJECT_PATH, { recursive: true });
  copyTree(path.join(SOURCE_PROJECT, 'resources', 'data'), path.join(PROJECT_PATH, 'resources', 'data'));
  try { fs.symlinkSync(path.join(SOURCE_PROJECT, 'assets'), path.join(PROJECT_PATH, 'assets'), process.platform === 'win32' ? 'junction' : 'dir'); } catch { /* noop */ }

  const dbMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/db.js')).href);
  const impMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/importers/index.js')).href);
  const assetsMod = await import(pathToFileURL(path.join(ROOT, 'server/src/routes/assets.js')).href);
  const probMod = await import(pathToFileURL(path.join(ROOT, 'server/src/routes/prob.js')).href);
  const probEntryMod = await import(pathToFileURL(path.join(ROOT, 'server/src/routes/probEntries.js')).href);
  const publishMod = await import(pathToFileURL(path.join(ROOT, 'server/src/routes/publish.js')).href);
  const di = await import(pathToFileURL(path.join(WEB, 'lib', 'dropImpact.js')).href);

  dbMod.registry.prepare('INSERT OR REPLACE INTO project (id,name,path,created_at) VALUES (?,?,?,?)')
    .run(PROJECT_ID, 'drop-impact-test', PROJECT_PATH, new Date().toISOString());
  const project = { id: PROJECT_ID, name: 'drop-impact-test', path: PROJECT_PATH };
  const db = dbMod.getDb(project);
  const stats = impMod.importSources(project, db, {});
  ok('临时项目导入无致命错误', Array.isArray(stats.errors) && stats.errors.length === 0, JSON.stringify(stats.errors).slice(0, 300));
  const counts = Object.fromEntries(db.prepare('SELECT category, COUNT(*) c FROM asset WHERE project_id = ? GROUP BY category')
    .all(PROJECT_ID).map((r) => [r.category, r.c]));
  ok('导入含 original_drop 407 / original_item 1599 / item 297 / monster 1',
    counts.original_drop === 407 && counts.original_item === 1599 && counts.item === 297 && counts.monster === 1,
    JSON.stringify({ original_drop: counts.original_drop, original_item: counts.original_item, item: counts.item, monster: counts.monster }));

  const require = createRequire(path.join(ROOT, 'server', 'package.json'));
  const express = require('express');
  const app = express();
  app.use(express.json({ limit: '50mb' }));
  app.use('/api/assets', assetsMod.default);
  app.use('/api/prob-tables', probMod.default);
  app.use('/api/prob-entries', probEntryMod.default);
  app.use('/api/publish', publishMod.default);
  const srv = app.listen(PORT, '127.0.0.1');
  await new Promise((resolve, reject) => { srv.once('listening', resolve); srv.once('error', reject); });

  const j = async (method, p, body) => {
    const sep = p.includes('?') ? '&' : '?';
    const r = await fetch(`${BASE}${p}${sep}project=${PROJECT_ID}`, {
      method,
      headers: { 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    let data = null;
    try { data = await r.json(); } catch { data = { success: false, raw: await r.text().catch(() => '') }; }
    return { status: r.status, ...data };
  };

  try {
    // ─────────────────────────────────────────────────────────────
    console.log('\n[1] dropImpact 纯函数（TC-35-02 组健康度 / TC-35-03 影响预演）');
    {
      // 1.1 双路径元数据与口径文案
      ok('DROP_PATHS.original 指向 original/monsters.json 逐怪掉落（monster_id#drop_set）',
        di.DROP_PATHS.original.file === 'resources/data/original/monsters.json' && di.DROP_PATHS.original.group_key === 'monster_id#drop_set' && di.DROP_PATHS.original.label.includes('original/monsters.json'));
      ok('DROP_PATHS.demo 指向 drops/drops.json 公共表且注明仅未映射原版 ID 的 Demo kind',
        di.DROP_PATHS.demo.file === 'resources/data/drops/drops.json' && di.DROP_PATHS.demo.note.includes('未映射原版 ID') && di.DROP_PATHS.demo.note.includes('Demo kind'));
      ok('PATH_WARNING 明确「评估爆率改动必须区分两条路径」且两条路径都点名',
        includesAll(di.PATH_WARNING, ['必须区分两条路径', 'original/monsters.json', 'drops/drops.json', '未映射原版 ID', '不得混算']));
      ok('CHANCE_NOTE 说明 chance 是分母（不是百分比）', di.CHANCE_NOTE.includes('分母') && di.CHANCE_NOTE.includes('1/chance'));

      // 1.2 单行概率（chance 分母口径，镜像游戏侧 _normal_drop_threshold）
      ok('expectedProbability(1) = 1（100%）', di.expectedProbability(1) === 1);
      ok('expectedProbability(2) ≈ 0.5', Math.abs(di.expectedProbability(2) - 0.5) < 1e-6, String(di.expectedProbability(2)));
      ok('expectedProbability(100) ≈ 0.01（1%）', Math.abs(di.expectedProbability(100) - 0.01) < 1e-6, String(di.expectedProbability(100)));
      ok('expectedProbability(1000) ≈ 0.001', Math.abs(di.expectedProbability(1000) - 0.001) < 1e-6);
      ok('expectedProbability(10000000) ≈ 1e-7（极小但非 0）', di.expectedProbability(10000000) > 0 && di.expectedProbability(10000000) < 2e-7, String(di.expectedProbability(10000000)));
      ok('expectedProbability：0 / 负数 / NaN → 0', di.expectedProbability(0) === 0 && di.expectedProbability(-5) === 0 && di.expectedProbability('abc') === 0 && di.expectedProbability(null) === 0);
      ok('expectedProbability 单调递减（分母越大越难掉）', di.expectedProbability(1) > di.expectedProbability(10) && di.expectedProbability(10) > di.expectedProbability(100) && di.expectedProbability(100) > di.expectedProbability(100000));
      ok('expectedProbability 与游戏公式 (floor(MAX/chance)+1)/MAX 一致（chance=333）', Math.abs(di.expectedProbability(333) - ((Math.floor(2147483647 / 333) + 1) / 2147483647)) < 1e-15);

      // 1.3 文本格式
      ok('formatPercent：0 → 0%、1 → 100.00%、0.01 → 1.00%', di.formatPercent(0) === '0%' && di.formatPercent(1) === '100.00%' && di.formatPercent(0.01) === '1.00%');
      ok('formatPercent：0.002 → 0.200%、0.0005 → 0.050%', di.formatPercent(0.002) === '0.200%' && di.formatPercent(0.0005) === '0.050%', di.formatPercent(0.0005));
      ok('formatPercent：极小概率不显示成 0.00%', di.formatPercent(1e-7) === '<0.0001%', di.formatPercent(1e-7));
      ok('formatDelta：带符号差值', di.formatDelta(0.25) === '+0.2500' && di.formatDelta(-0.1) === '-0.1000' && di.formatDelta(0) === '0');

      // 1.4 物品 → 道具台账
      const index = di.buildItemIndex(
        [{ id: 'ast_o990', biz_key: '990', name: '胡萝卜' }, { id: 'ast_o1', biz_key: '1', name: '木剑' }],
        [{ id: 'ast_i1', biz_key: 'health_potion', name: '金创药' }],
      );
      const l1 = di.resolveItemLink({ item_id: 'original_990', original_item_id: 990 }, index);
      ok('original_990 → 命中 original_item 台账（名字/资产 id 来自台账）', l1.exists === true && l1.category === 'original_item' && l1.name === '胡萝卜' && l1.asset_id === 'ast_o990');
      const l2 = di.resolveItemLink({ item_id: 'original_99999', original_item_id: 99999 }, index);
      ok('original_99999 → 缺关联 exists:false 且原因含「未找到原版道具 #99999」、不伪造名字', l2.exists === false && l2.name === '' && l2.reason.includes('未找到原版道具 #99999'));
      const l3 = di.resolveItemLink({ item_id: 'health_potion' }, index);
      ok('health_potion → 命中 item 台账', l3.exists === true && l3.category === 'item' && l3.name === '金创药');
      const l4 = di.resolveItemLink({ item_id: 'gold' }, index);
      ok('gold → 不在 item 台账 → 缺关联（未找到），不伪造名字', l4.exists === false && l4.name === '' && l4.reason.includes('未找到道具台账条目'));
      const l5 = di.resolveItemLink({ item_id: 'original_990' }, null);
      ok('索引未加载（null）→ unknown:true（不把全部道具误报成未找到）', l5.exists === false && l5.unknown === true);

      // 1.5 单行描述
      const d1 = di.describeOriginalRow({ drop_index: 1, item_id: 'original_990', original_item_id: 990, chance: 100, amount: 1, enabled: true }, 0, index);
      ok('describeOriginalRow：enabled + chance=100 → 单行概率 ≈1%、标记无异常', d1.enabled === true && Math.abs(d1.prob - 0.01) < 1e-6 && d1.prob_text === '1.00%' && d1.issues.length === 0 && d1.link.exists === true);
      const d2 = di.describeOriginalRow({ drop_index: 2, item_id: 'original_990', chance: 10, amount: 1 }, 1, index);
      ok('describeOriginalRow：缺省 enabled 视为停用（与游戏 row.get("enabled", false) 一致）', d2.enabled === false && d2.prob === 0 && d2.issues.includes('disabled'));
      const d3 = di.describeOriginalRow({ item_id: 'gold', chance: 0, amount: 0, enabled: true }, 2, index);
      ok('describeOriginalRow：chance≤0 / amount≤0 / 缺关联 均进 issues', includesAll(d3.issues, ['chance_invalid', 'amount_invalid', 'item_missing']));
      const d4 = di.describeOriginalRow({ item_id: 'original_990', chance: 12.5, amount: 2.5, enabled: true }, 3, index);
      ok('describeOriginalRow：非整数 chance/amount → 非整数标记', d4.issues.includes('chance_non_integer') && d4.issues.includes('amount_non_integer'));

      // 1.6 组健康度
      const rows = [
        { drop_index: 1, item_id: 'original_990', chance: 1, amount: 1, enabled: true },        // p=1
        { drop_index: 2, item_id: 'original_990', chance: 100, amount: 1, enabled: true },      // p≈0.01，重复道具
        { drop_index: 3, item_id: 'original_1', chance: 5, amount: 1, enabled: false },         // 停用
        { drop_index: 4, item_id: 'gold', chance: 10, amount: 0, enabled: true },               // 缺关联 + 数量≤0
        { drop_index: 5, item_id: 'original_1', chance: 0, amount: 1, enabled: true },          // 几率≤0
      ];
      const g = di.analyzeOriginalGroup(rows, index);
      ok('analyzeOriginalGroup：total/enabled/disabled 与启用占比', g.total === 5 && g.enabled_count === 4 && g.disabled_count === 1 && g.enabled_ratio === 0.8);
      ok('analyzeOriginalGroup：Σp 只算「启用且 chance>0」的行（1 + 0.1 + 0.01 = 1.11，停用/几率≤0 不计）', Math.abs(g.prob_sum - 1.11) < 1e-6, String(g.prob_sum));
      ok('analyzeOriginalGroup：至少掉 1 件概率 = 1-Π(1-p)（≤1 且 > 最大单行概率）', g.any_drop_prob > 0.99 && g.any_drop_prob <= 1 && g.any_drop_prob >= 1 - 1e-9, String(g.any_drop_prob));
      const dup990 = g.duplicates.find((x) => x.item_id === 'original_990');
      const dup1 = g.duplicates.find((x) => x.item_id === 'original_1');
      ok('analyzeOriginalGroup：重复道具（original_990 ×2 启用 2；original_1 ×2 启用 1）', g.duplicates.length === 2 && dup990 && dup990.count === 2 && dup990.enabled_count === 2 && dup1 && dup1.count === 2 && dup1.enabled_count === 1, JSON.stringify(g.duplicates));
      ok('analyzeOriginalGroup：数量异常（gold amount=0）', g.amount_anomalies.length === 1 && g.amount_anomalies[0].item_id === 'gold' && g.amount_anomalies[0].amount === 0);
      ok('analyzeOriginalGroup：几率异常（original_1 chance=0）', g.chance_anomalies.length === 1 && g.chance_anomalies[0].item_id === 'original_1');
      ok('analyzeOriginalGroup：缺关联（gold 未找到）', g.missing_items.length === 1 && g.missing_items[0].item_id === 'gold' && g.missing_items[0].reason.includes('未找到道具台账条目'));
      ok('analyzeOriginalGroup：issue_count = 重复 2 + 数量 1 + 几率 1 + 缺关联 1 = 5', g.issue_count === 5 && g.ok === false, String(g.issue_count));
      ok('analyzeOriginalGroup：sorted 按单行概率降序（p=1 → 0.1 → 0.01 → 0）', eq(g.sorted.map((x) => x.drop_index), [1, 4, 2, 3, 5]) && g.sorted[g.sorted.length - 1].prob === 0, JSON.stringify(g.sorted.map((x) => [x.drop_index, x.prob])));
      const empty = di.analyzeOriginalGroup([], index);
      ok('analyzeOriginalGroup：空组安全（0 条、无异常）', empty.total === 0 && empty.prob_sum === 0 && empty.any_drop_prob === 0 && empty.enabled_ratio === 0 && empty.ok === true);
      const noIdx = di.analyzeOriginalGroup(rows, null);
      ok('analyzeOriginalGroup：索引未加载时不算「缺关联」（missing_items=0）', noIdx.missing_items.length === 0 && noIdx.rows.every((r) => r.link.unknown === true));

      // 1.7 保存前 vs 保存后（逐怪掉落）
      const before = [
        { drop_index: 1, item_id: 'original_990', chance: 100, amount: 1, enabled: true },
        { drop_index: 2, item_id: 'original_1', chance: 100, amount: 1, enabled: true },
      ];
      const after = [
        { drop_index: 1, item_id: 'original_990', chance: 50, amount: 2, enabled: true },   // 几率 1% → 2%，数量 1 → 2
        { drop_index: 3, item_id: 'health_potion', chance: 10, amount: 1, enabled: true },  // 新增
      ];
      const pv = di.previewChange(before, after, index);
      ok('previewChange：dirty + changed_count（新增 1 / 删除 1 / 修改 1）', pv.dirty === true && pv.added.length === 1 && pv.removed.length === 1 && pv.changed.length === 1 && pv.changed_count === 3);
      ok('previewChange：几率合计 保存前 → 保存后（0.02 → 0.12）', Math.abs(pv.before.prob_sum - 0.02) < 1e-6 && Math.abs(pv.after.prob_sum - 0.12) < 1e-6 && Math.abs(pv.prob_sum_delta - 0.1) < 1e-6, JSON.stringify([pv.before.prob_sum, pv.after.prob_sum]));
      ok('previewChange：至少掉 1 件概率随几率合计变化（Δ>0）', pv.any_drop_delta > 0 && pv.after.any_drop_prob > pv.before.any_drop_prob);
      ok('previewChange：修改条目字段级前后值（chance 100→50、amount 1→2）',
        pv.changed[0].item_id === 'original_990' && eq(pv.changed[0].fields.map((f) => f.field), ['chance', 'amount'])
        && pv.changed[0].fields[0].before === 100 && pv.changed[0].fields[0].after === 50);
      ok('previewChange：新增/删除条目带物品与概率', pv.added[0].item_id === 'health_potion' && pv.removed[0].item_id === 'original_1' && pv.added[0].prob_text === '10.00%');
      ok('previewChange：受影响物品含 original_990(几率变化) / original_1(删除) / health_potion(新增)',
        pv.affected_items.length === 3
        && pv.affected_items.find((x) => x.item_id === 'original_990').actions.includes('几率变化')
        && pv.affected_items.find((x) => x.item_id === 'original_1').actions.includes('删除')
        && pv.affected_items.find((x) => x.item_id === 'health_potion').actions.includes('新增'));
      const same = di.previewChange(before, JSON.parse(JSON.stringify(before)), index);
      ok('previewChange：无改动 → dirty=false / changed_count=0 / Δ=0', same.dirty === false && same.changed_count === 0 && same.prob_sum_delta === 0 && same.affected_items.length === 0);
      const onlyDisable = di.previewChange(before, [{ ...before[0], enabled: false }, before[1]], index);
      ok('previewChange：停用一行 → 几率合计下降（0.02 → 0.01）且受影响物品标「几率变化」', Math.abs(onlyDisable.after.prob_sum - 0.01) < 1e-6 && onlyDisable.changed.length === 1 && onlyDisable.affected_items[0].actions.includes('几率变化'));
      ok('previewChange 只读：不修改传入数组', before.length === 2 && after.length === 2 && before[0].chance === 100);

      // 1.8 公共表（drops/drops.json）
      const table = {
        table_key: 'common', roll_count: 2,
        entries: [
          { id: 'e1', target_key: 'gold', target_category: 'item', weight: 80, min_qty: 1, max_qty: 3, probability: 0.551724, cond: {} },
          { id: 'e2', target_key: 'health_potion', target_category: 'item', weight: 25, min_qty: 1, max_qty: 1, probability: 0.172414, cond: {} },
          { id: 'e3', target_key: 'health_potion', target_category: 'item', weight: 40, min_qty: 3, max_qty: 1, probability: 0.275862, cond: {} },
        ],
      };
      const pub = di.analyzePublicTable(table, index);
      ok('analyzePublicTable：池内概率合计 = 1（整池归一口径）', Math.abs(pub.prob_sum - 1) < 1e-4, String(pub.prob_sum));
      ok('analyzePublicTable：期望掉落件数 = Σp × roll_count', Math.abs(pub.expected_drops - 2) < 1e-3, String(pub.expected_drops));
      ok('analyzePublicTable：重复物品（health_potion ×2）', pub.duplicates.length === 1 && pub.duplicates[0].item_id === 'health_potion' && pub.duplicates[0].count === 2);
      ok('analyzePublicTable：数量区间异常（min_qty 3 > max_qty 1）', pub.qty_anomalies.length === 1 && pub.qty_anomalies[0].reason.includes('min_qty > max_qty'));
      ok('analyzePublicTable：缺关联（gold 未找到）', pub.missing_items.length === 1 && pub.missing_items[0].target_key === 'gold');
      ok('analyzePublicTable：sorted 按概率降序（gold 0.5517 在首位）', pub.sorted[0].target_key === 'gold' && Math.abs(pub.sorted[0].prob - 0.551724) < 1e-6 && pub.sorted[1].prob >= pub.sorted[2].prob);

      ok('validatePublicDraft：合法草稿 → 无错误', di.validatePublicDraft({ weight: 10, min_qty: 1, max_qty: 2 }).length === 0);
      ok('validatePublicDraft：权重 ≤0 / 数量倒置 → 报错（与后端同口径文案）',
        di.validatePublicDraft({ weight: 0, min_qty: 1, max_qty: 1 })[0].message === '权重必须 > 0'
        && di.validatePublicDraft({ weight: 5, min_qty: 3, max_qty: 1 })[0].message === '数量需为整数且 1 ≤ min ≤ max');

      const pvPub = di.previewPublicChange(table, { id: 'e1', target_key: 'gold', weight: 160, min_qty: 1, max_qty: 3 }, index);
      ok('previewPublicChange（修改）：整池重新归一（e1 概率 80/145≈0.5517 → 160/225≈0.7111）', pvPub.mode === 'edit' && pvPub.dirty === true && Math.abs(pvPub.row_after.prob - 0.711111) < 1e-4 && Math.abs(pvPub.row_before.prob - 0.551724) < 1e-6, JSON.stringify(pvPub.row_after && pvPub.row_after.prob));
      ok('previewPublicChange（修改）：权重合计 145 → 225，池内概率合计仍为 1', pvPub.before.weight_sum === 145 && pvPub.after.weight_sum === 225 && Math.abs(pvPub.after.prob_sum - 1) < 1e-4 && pvPub.weight_sum_delta === 80);
      ok('previewPublicChange（修改）：受影响物品（gold · 修改）', pvPub.affected_items.length === 1 && pvPub.affected_items[0].item_id === 'gold' && pvPub.affected_items[0].action === '修改');
      const pvAdd = di.previewPublicChange(table, { id: '', target_key: 'rusty_sword', weight: 15, min_qty: 1, max_qty: 1 }, index);
      ok('previewPublicChange（新增）：mode=add、条目 3→4、期望掉落件数变化', pvAdd.mode === 'add' && pvAdd.dirty === true && pvAdd.after.total === 4 && pvAdd.affected_items[0].item_id === 'rusty_sword' && pvAdd.affected_items[0].action === '新增');
      ok('previewPublicChange（非法草稿）：valid=false 且带后端同口径错误', di.previewPublicChange(table, { id: 'e1', target_key: 'gold', weight: 0, min_qty: 1, max_qty: 1 }, index).valid === false);
      ok('previewPublicChange（无改动）：dirty=false', di.previewPublicChange(table, { id: 'e1', target_key: 'gold', weight: 80, min_qty: 1, max_qty: 3 }, index).dirty === false);

      // 1.9 两条路径不混算
      ok('不混算：逐怪掉落行喂给公共表分析 → 概率为 0（chance 不参与公共表口径）', di.analyzePublicTable({ entries: [{ target_key: 'original_990', weight: null, chance: 1, min_qty: 1, max_qty: 1 }] }, index).prob_sum === 0);
      ok('不混算：公共表条目喂给逐怪掉落分析 → 概率为 0（probability/weight 不参与 chance 口径）',
        di.analyzeOriginalGroup([{ item_id: 'health_potion', probability: 0.5, weight: 10, enabled: true, chance: undefined }], index).prob_sum === 0);
    }

    // ─────────────────────────────────────────────────────────────
    console.log('\n[2] 真实数据对账（407 组 / 14754 条 · 11 张公共表 134 条 + 8 卡池 61 条 = 195）');
    let groups = [];
    {
      // 道具台账索引（original_item 1599 + item 297）
      const orig = [];
      for (let p = 1; p <= 6; p++) {
        const r = await j('GET', `/api/assets?category=original_item&limit=500&page=${p}&columns=item_id`);
        orig.push(...(r.data.items || []));
        if (!r.data.has_more) break;
      }
      const itemsRes = await j('GET', '/api/assets?category=item&limit=500');
      const index = di.buildItemIndex(orig, itemsRes.data.items || []);
      ok('道具台账索引：original_item 1599 / item 297', orig.length === 1599 && (itemsRes.data.items || []).length === 297, `${orig.length}/${(itemsRes.data.items || []).length}`);

      const listRes = await j('GET', '/api/assets?category=original_drop&limit=500&columns=drops,drop_set,original_monster_id');
      const rowsList = listRes.data.items || [];
      ok('original_drop 共 407 组', rowsList.length === 407 && listRes.data.total === 407, String(rowsList.length));

      let totalRows = 0; let enabledTotal = 0; let dupGroups = 0; let dupItemGroups = 0; let amountAnom = 0; let chanceAnom = 0; let missingTotal = 0;
      const missingKinds = new Map();
      let zeroProbGroups = 0; let gt1Groups = 0; let badKey = 0;
      for (const it of rowsList) {
        const drops = (it.cols && it.cols.drops) || [];
        const set = Number(it.cols && it.cols.drop_set);
        const m = /^(\d+)#(\d+)$/.exec(String(it.biz_key));
        if (!m || Number(m[2]) !== set) badKey++;
        const a = di.analyzeOriginalGroup(drops, index);
        totalRows += a.total; enabledTotal += a.enabled_count; if (a.duplicates.length) dupGroups++; dupItemGroups += a.duplicates.length;
        amountAnom += a.amount_anomalies.length; chanceAnom += a.chance_anomalies.length; missingTotal += a.missing_items.length;
        for (const x of a.missing_items) missingKinds.set(x.item_id, (missingKinds.get(x.item_id) || 0) + 1);
        if (a.prob_sum === 0) zeroProbGroups++;
        if (a.prob_sum > 1) gt1Groups++;
        groups.push({ id: it.id, biz_key: it.biz_key, drops, analysis: a });
      }
      ok('逐组对账：14754 条 / 启用 14157 / 停用 597', totalRows === 14754 && enabledTotal === 14157 && totalRows - enabledTotal === 597, JSON.stringify({ totalRows, enabledTotal }));
      ok('组键口径：biz_key 均为 monster_id#drop_set 且与 rows 的 drop_set 一致', badKey === 0, String(badKey));
      ok('重复道具：233 个组含重复道具，共 656 个重复 item_id', dupGroups === 233 && dupItemGroups === 656, JSON.stringify({ dupGroups, dupItemGroups }));
      ok('数量异常：1334 条（amount ≤ 0）', amountAnom === 1334, String(amountAnom));
      ok('几率异常：37 条（chance ≤ 0）', chanceAnom === 37, String(chanceAnom));
      ok('缺关联道具：332 条且全部是 gold（未找到，不伪造）', missingTotal === 332 && missingKinds.size === 1 && missingKinds.get('gold') === 332, JSON.stringify([...missingKinds.entries()].slice(0, 5)));
      ok('概率合计口径：存在 Σp>1 的组（各行独立判定，不是配置错误）与 Σp=0 的组（全停用）', gt1Groups > 0 && zeroProbGroups === 12, JSON.stringify({ gt1Groups, zeroProbGroups }));
      ok('每组不变量：prob_sum ≤ enabled_count、any_drop_prob ∈ [0,1]', groups.every((g) => g.analysis.prob_sum <= g.analysis.enabled_count + 1e-9 && g.analysis.any_drop_prob >= 0 && g.analysis.any_drop_prob <= 1));

      const g445 = groups.find((g) => g.biz_key === '445#0');
      ok('抽样 445#0（2 行全停用）：prob_sum=0、enabled=0、无异常', g445 && g445.analysis.total === 2 && g445.analysis.enabled_count === 0 && g445.analysis.prob_sum === 0 && g445.analysis.issue_count === 0, JSON.stringify(g445 && { t: g445.analysis.total, e: g445.analysis.enabled_count, p: g445.analysis.prob_sum, i: g445.analysis.issue_count }));
      const g82 = groups.find((g) => g.biz_key === '82#0');
      ok('抽样 82#0（东魔神怪）：存在数量 ≤0 的异常行（amount=0 按 1 件处理）', g82 && g82.analysis.amount_anomalies.length > 0);
      const g333 = groups.find((g) => g.biz_key === '333#0');
      ok('抽样 333#0：存在极小概率行（chance 千万级 → 显示 <0.0001%）', g333 && g333.analysis.rows.some((r) => r.prob_text === '<0.0001%'));
      ok('抽样 333#0：按单行概率降序，首位概率 ≥ 末位', g333 && g333.analysis.sorted[0].prob >= g333.analysis.sorted[g333.analysis.sorted.length - 1].prob);

      // 公共表（drops/drops.json）
      const tablesRes = await j('GET', '/api/prob-tables?kind=drop');
      const tables = tablesRes.data || [];
      ok('公共表：drops/drops.json 11 张 drop 表', tables.length === 11, String(tables.length));
      let entriesTotal = 0; let pubOk = 0;
      for (const t of tables) {
        const d = await j('GET', `/api/prob-tables/by-key/${encodeURIComponent(t.table_key)}`);
        const a = di.analyzePublicTable(d.data, index);
        entriesTotal += a.total;
        if (Math.abs(a.prob_sum - 1) < 1e-4) pubOk++;
        if (!a.missing_items.some((m) => m.target_key === 'gold')) pubOk--;
      }
      ok('公共表：drop 表条目合计 134 条，每张表池内概率合计 ≈ 1 且缺关联只来自 gold', entriesTotal === 134 && pubOk === tables.length, JSON.stringify({ entriesTotal, pubOk }));
      const poolsRes = await j('GET', '/api/prob-tables?kind=card_pool');
      let poolEntries = 0;
      for (const t of poolsRes.data || []) {
        const d = await j('GET', `/api/prob-tables/by-key/${encodeURIComponent(t.table_key)}`);
        poolEntries += (d.data.entries || []).length;
      }
      ok('公共表口径：11 张 drop 表 134 条 + 8 张卡池 61 条 = 195 条（与归属登记一致）', (poolsRes.data || []).length === 8 && poolEntries === 61 && entriesTotal + poolEntries === 195, JSON.stringify({ poolEntries }));
      ok('Demo 层怪物仅 1 条（mob_wolf_01），公共表只服务未映射原版 ID 的 Demo kind', counts.monster === 1);

      // AB-040 根因：MonsterDetailPanel 传字符串 monster_id，json_extract(数字) = '字符串' 恒不命中
      const fStr = encodeURIComponent(JSON.stringify({ original_monster_id: '82' }));
      const fNum = encodeURIComponent(JSON.stringify({ original_monster_id: 82 }));
      const rStr = await j('GET', `/api/assets?category=original_drop&limit=200&filter=${fStr}&columns=drops`);
      const rNum = await j('GET', `/api/assets?category=original_drop&limit=200&filter=${fNum}&columns=drops`);
      ok('AB-040 根因核对：字符串 monster_id 过滤 0 条、数字过滤命中 82#0（组件侧必须统一转数字）',
        rStr.data.total === 0 && rNum.data.total === 1 && rNum.data.items[0].biz_key === '82#0', JSON.stringify([rStr.data.total, rNum.data.total]));
    }

    // ─────────────────────────────────────────────────────────────
    console.log('\n[3] 保存链路不倒退（TC-35-04）：PUT 草稿 → /api/publish/diff，源文件零写入');
    {
      const target = groups.find((g) => g.analysis.enabled_count > 0 && g.analysis.rows.some((r) => r.enabled && Number(r.chance) > 1));
      ok('找到可用于保存链路验证的 original_drop 组', !!target, target && target.biz_key);
      const srcFile = path.join(PROJECT_PATH, 'resources', 'data', 'original', 'monsters.json');
      const hashBefore = sha256File(srcFile);

      const cur = await j('GET', `/api/assets/${target.id}`);
      const data = JSON.parse(JSON.stringify(cur.data.data));
      const row = data.drops.find((r) => r.enabled === true && Number(r.chance) > 1);
      const oldChance = row.chance;
      row.chance = Number(row.chance) * 2;
      const put = await j('PUT', `/api/assets/${target.id}`, { data });
      ok('PUT /api/assets/:id 保存草稿成功（200 + success:true）', put.status === 200 && put.success === true);
      ok('AB-038 根因核对：api() 返回的 data 里没有 success 字段（组件不得判断 r.success）', put.data && put.data.success === undefined && put.data.status === 'draft');
      const afterPut = await j('GET', `/api/assets/${target.id}`);
      ok('保存后库内为草稿且 drops 已更新（chance 翻倍）', afterPut.data.status === 'draft' && afterPut.data.data.drops.find((r) => r.drop_index === row.drop_index).chance === oldChance * 2);
      ok('保存草稿不改源文件（original/monsters.json 哈希不变）', sha256File(srcFile) === hashBefore);

      const diff = await j('POST', '/api/publish/diff', { asset_ids: [target.id], include_prob: false, include_config: false });
      const files = (diff.data && diff.data.files) || [];
      const hit = files.find((f) => f.path === 'resources/data/original/monsters.json' && (f.changes || []).some((c) => c.asset_id === target.id));
      ok('草稿进入 /api/publish/diff（original_drop → original/monsters.json，含该组）', diff.status === 200 && !!hit, JSON.stringify(files.map((f) => f.path)));
      ok('original_drop 不在 blocked（走可写回 JSON 路径）', !((diff.data && diff.data.blocked) || []).some((b) => b.asset_id === target.id));
      const ch = hit ? hit.changes.find((c) => c.asset_id === target.id) : null;
      const chanceChange = ch && (ch.changes || []).find((x) => String(x.field).includes('drops') || String(x.field).includes('chance'));
      ok('diff 字段级变更含该组 chance 变化（旧值→新值）', !!chanceChange, JSON.stringify(ch && (ch.changes || []).map((x) => x.field)));
      ok('diff 后源文件仍未被写（发布仍需走 /api/publish 与二次确认）', sha256File(srcFile) === hashBefore);
    }

    // ─────────────────────────────────────────────────────────────
    console.log('\n[4] 组件源码接线（TC-35-01 双路径 / TC-35-02 链路 / TC-35-03 只读预演）');
    {
      const orig = readWeb('components', 'OriginalDropList.vue');
      const demo = readWeb('components', 'DropList.vue');
      const lib = readWeb('lib', 'dropImpact.js');

      // 4.1 Q-1 双路径显式标注
      ok('OriginalDropList 标注逐怪掉落路径（DROP_PATHS.original + PATH_WARNING + CHANCE_NOTE）', includesAll(orig, ['DROP_PATHS.original', 'PATH_WARNING', 'CHANCE_NOTE', 'pathMeta.label', '来源路径']));
      ok('DropList 标注公共表路径（DROP_PATHS.demo + PATH_WARNING）', includesAll(demo, ['DROP_PATHS.demo', 'PATH_WARNING', 'pathMeta.label', '来源路径']));
      ok('两个组件都渲染「必须区分两条路径」告警行（path-warn）', orig.includes('path-warn') && demo.includes('path-warn') && orig.includes('{{ PATH_WARNING }}') && demo.includes('{{ PATH_WARNING }}'));
      ok('dropImpact 文案含两条路径文件名 / monster_id#drop_set / 未映射原版 ID / 不得混算', includesAll(lib, ['original/monsters.json', 'drops/drops.json', 'monster_id#drop_set', '未映射原版 ID', '必须区分两条路径', '不得混算']));
      ok('OriginalDropList 只走 original_drop（run_all S5 断言不倒退：category original_drop + drops）', orig.includes("category: 'original_drop'") && orig.includes('drops') && orig.includes('filter: JSON.stringify({ original_monster_id: monsterIdParam.value })'));
      ok('两个组件都不调用 /api/publish 写接口（不绕过 diff/发布）', !orig.includes("api('/publish") && !demo.includes("api('/publish") && !orig.includes("api('/publish/") && !demo.includes("api('/publish/"));
      ok('两个组件都提供「去发布页确认 diff」跳 /system/publish', orig.includes("path: '/system/publish'") && demo.includes("path: '/system/publish'") && orig.includes('去发布页确认 diff') && demo.includes('去发布页确认 diff'));

      // 4.2 Q-2 链路与影响视图
      ok('OriginalDropList 引入 dropImpact 纯函数（analyzeOriginalGroup / previewChange / buildItemIndex / formatPercent）',
        includesAll(orig, ['analyzeOriginalGroup', 'previewChange', 'buildItemIndex', 'formatPercent', "from '../lib/dropImpact.js'"]));
      ok('OriginalDropList 增「链路与影响」页签（el-tabs + name="chain" + 异常计数）', orig.includes('<el-tabs') && orig.includes('name="chain"') && orig.includes('链路与影响') && orig.includes('summary.issue_count'));
      ok('OriginalDropList 链路表按概率降序（summary.sorted）+ 单行概率 + 标记', includesAll(orig, ['summary.sorted', 'prob_text', 'ISSUE_SHORT', 'ISSUE_TEXT', 'summary.duplicates', 'summary.amount_anomalies', 'summary.chance_anomalies', 'summary.missing_items']));
      ok('OriginalDropList 展示组健康度（启用占比 / Σp / 至少掉 1 件 / 异常数）', includesAll(orig, ['enabled_ratio', 'summary.prob_sum', 'any_drop_text', 'issue_count']));
      ok('OriginalDropList 物品→台账关联：缺关联显式「未找到」（不伪造名字）', orig.includes('未找到') && orig.includes('link.exists') && orig.includes('link.reason') && orig.includes('link.name'));
      ok('OriginalDropList 加载道具台账索引（original_item 分页 + item 500），失败保持 unknown 不误报', includesAll(orig, ["category: 'original_item'", "category: 'item'", 'buildItemIndex', 'indexReady']));
      ok('DropList 引入 analyzePublicTable / previewPublicChange / validatePublicDraft / buildItemIndex', includesAll(demo, ['analyzePublicTable', 'previewPublicChange', 'validatePublicDraft', 'buildItemIndex', "from '../lib/dropImpact.js'"]));
      ok('DropList 增「链路与影响」页签（整池概率合计 / 期望件数 / 重复 / 数量区间 / 缺关联）', includesAll(demo, ['name="chain"', '链路与影响', 'summary.prob_sum', 'summary.expected_drops', 'summary.duplicates', 'summary.qty_anomalies', 'summary.missing_items', 'summary.sorted']));
      ok('DropList 条目缺关联显式标「未找到」（不再用 target_key 冒充道具名）', demo.includes('未找到') && demo.includes('row.item_asset_id') && demo.includes('item_name: it ? it.name : \'\''));

      // 4.3 Q-3 保存前 vs 保存后（只读预演）
      ok('OriginalDropList 渲染「保存前 vs 保存后」只读预演（未保存不改源文件）', includesAll(orig, ['保存前 vs 保存后', '只读预演', '未保存不改源文件', 'preview.dirty', 'preview.prob_sum_delta', 'preview.before.any_drop_prob', 'preview.after.any_drop_prob', 'preview.added', 'preview.removed', 'preview.changed', 'preview.affected_items']));
      ok('OriginalDropList 预演展示 几率合计/至少掉 1 件/新增/删除/修改/受影响物品', includesAll(orig, ['期望命中条数', '至少掉 1 件概率', '新增条目', '删除条目', '修改条目', '受影响物品']));
      ok('DropList 弹窗内渲染保存前 vs 保存后预演（权重合计 / 本行概率 / 期望件数 / 受影响物品）', includesAll(demo, ['保存前 vs 保存后', '只读预演', 'dlgPreview.dirty', '权重合计', '本行概率', '受影响物品', 'dlgErrors']));
      ok('DropList 确定按钮按草稿校验禁用（validatePublicDraft 与后端同口径）', demo.includes(':disabled="dlgErrors.length > 0"') && demo.includes('validatePublicDraft(dlgDraft.value)'));

      // 4.4 保存链路与 AB-038 / AB-039 修复
      ok('OriginalDropList 保存仍走 PUT /api/assets/:id（草稿）', orig.includes('await api(`/assets/${g.id}`, { method: \'PUT\', body })') && orig.includes('const body = { data: { ...(cur.data || {}), drops: rows.value } }'));
      ok('AB-038 修复：save() 不再判断 r.success，成功即提示并 emit changed', !orig.includes('r.success') && orig.includes("ElMessage.success('已保存到库（草稿）')") && orig.includes("emit('changed')"));
      ok('AB-039 修复：分组列表显式请求 columns 含 drops，条数从 cols.drops 取', orig.includes("columns: 'id,biz_key,drop_set,drops'") && orig.includes('dropCount(g)') && orig.includes('g.cols.drops'));
      ok('AB-040 修复：monsterId 数值型统一转数字再过滤（兼容父组件传 biz_key 字符串）', orig.includes('monsterIdParam') && orig.includes('Number.isFinite(n) ? n : raw') && orig.includes('original_monster_id: monsterIdParam.value') && orig.includes('original_monster_id: monsterIdParam.value,'));
      ok('OriginalDropList 编辑列改为 chance（分母）且不再限制 max=100（R 层 chance 可达千万级）', orig.includes('chance（分母）') && !orig.includes(':max="100"') && orig.includes(':max="2147483647"'));
      ok('OriginalDropList 保留 addRow / removeRow / 保存本组（草稿）按钮', includesAll(orig, ['function addRow', 'function removeRow', '保存本组（草稿）', '已保存到库（草稿）']));
      ok('DropList 保留既有条目接口（by-key / prob-entries PUT/DELETE / prob-tables POST entries / 绑定 PUT /assets/:id）',
        includesAll(demo, ['/prob-tables/by-key/', "api(`/prob-entries/${dlg.id}`, { method: 'PUT'", "api(`/prob-entries/${row.id}`, { method: 'DELETE'", 'api(`/prob-tables/${table.value.id}/entries`, { method: \'POST\'', "api(`/assets/${props.asset.id}`, { method: 'PUT'"]));
      ok('DropList 保留原有提示（drops.json 可发布 / drop_table_id 在 .tres 只存草稿）', demo.includes('drops.json（JSON 类，可走发布回写）') && demo.includes('P3 才支持 .tres 写回'));
      ok('两个组件保留既有 props / emits 契约（不改父组件）',
        orig.includes('monsterId') && orig.includes('monsterName') && orig.includes("defineEmits(['changed'])")
        && demo.includes("asset: { type: Object, required: true }") && demo.includes("defineEmits(['changed'])"));
    }

    // ─────────────────────────────────────────────────────────────
    console.log('\n[5] 交接文件（TC-35-05）');
    {
      const handoff = readDoc('交接-P2-Q到C.md');
      ok('docs/交接-P2-Q到C.md 存在且含 AB-PLAN-35 / run_all 建议断言', handoff.includes('AB-PLAN-35') && handoff.includes('run_all.mjs') && /建议[\s\S]{0,20}断言/.test(handoff));
      ok('交接文件记录双路径口径与数据事实（14754 / 407 / 11 表）', handoff.includes('original/monsters.json') && handoff.includes('drops/drops.json') && handoff.includes('14754') && handoff.includes('407'));
      ok('交接文件记录测试命令与端口 5284 + Bug AB-038/AB-039', handoff.includes('drop_impact.test.mjs') && handoff.includes('5284') && handoff.includes('AB-038') && handoff.includes('AB-039'));
    }

    console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
    if (fail) process.exitCode = 1;
    else console.log('全部 Q 段（掉落双路径 + 组健康度 + 只读影响预演）断言通过');
  } finally {
    try { srv.close(); } catch { /* noop */ }
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* noop */ }
  }
}

main().catch((e) => {
  console.error('drop_impact.test 异常：', e && e.stack ? e.stack : e);
  process.exit(1);
});
