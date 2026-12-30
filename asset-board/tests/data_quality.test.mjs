// tests/data_quality.test.mjs — P2 大工作量会话 AY（AB-PLAN-67）：数据质量治理只读核对
// 覆盖：
//   1) web/src/lib/dataQuality.js 纯函数在真实游戏源数据上的全量复算（真实缺陷 vs 校验口径误报分开，逐怪掉落与公共表不混算）；
//   2) 独立 5252 端口临时项目（真实 resources/data 副本 + g_original_monster_table.gd 夹具）导入/校验复算：
//      校验中心 error 恒为 4 条任务 NPC 引用缺失，商店 original_<N> 引用不产生 dangling_ref（口径误报对照）；
//      在临时项目保存草稿 → POST /api/publish/diff 验证两步发布可识别 quests.json 且格式指纹=2sp/LF/尾换行/无 BOM；
//   3) 全程只读真实库与游戏仓：关键源文件运行前后 sha256 一致。
// 用法：node asset-board/tests/data_quality.test.mjs
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const DOCS = path.resolve(ROOT, '..', 'docs');
const REPORTS = path.resolve(ROOT, '..', 'reports');
const LIB_PATH = path.join(ROOT, 'web', 'src', 'lib', 'dataQuality.js');
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const PORT = Number(process.env.TEST_PORT || 5252);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-dq-'));
const PROJECT_PATH = path.join(DATA_DIR, 'proj');

const REL_FILES = [
  'resources/data/quests/quests.json',
  'resources/data/original/items.json',
  'resources/data/original/monsters.json',
  'resources/data/original/set_bonuses.json',
  'resources/data/original/npcs.json',
  'resources/data/drops/drops.json',
  'resources/data/items/items.json',
  'resources/data/npcs/npcs.json',
  'resources/data/shops/shops.json',
];
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const readText = (p) => fs.readFileSync(p, 'utf8');
const readJson = (p) => JSON.parse(readText(p).replace(/^\uFEFF/, ''));

// 手写递归复制（与 run_all.mjs 同因：fs.cpSync 在本机复制该目录会原生崩溃）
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

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const j = async (method, p, body) => {
  const r = await fetch(BASE + p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  let data = null;
  try { data = await r.json(); } catch { data = { success: false, raw: await r.text().catch(() => '') }; }
  return { status: r.status, ...data };
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  console.log('\n[A] 交付物与静态约束');
  ok('web/src/lib/dataQuality.js 存在', fs.existsSync(LIB_PATH));
  ok('reports/数据质量治理-2026-12-30.md 存在', fs.existsSync(path.join(REPORTS, '数据质量治理-2026-12-30.md')));
  ok('docs/交接-P2-AY到C.md 存在', fs.existsSync(path.join(DOCS, '交接-P2-AY到C.md')));
  const libSrc = readText(LIB_PATH);
  ok('纯函数库不含 fs/child_process/写库 import（浏览器可复用）',
    !/from\s+['"]node:/.test(libSrc) && !/require\(/.test(libSrc) && !/\bfetch\(/.test(libSrc) && /export function summarizeDataQuality/.test(libSrc));

  // 真实源副本 + 只读哈希基线
  const beforeHashes = Object.fromEntries(REL_FILES.map((rel) => [rel, sha(path.join(SOURCE_PROJECT, rel))]));
  copyTree(path.join(SOURCE_PROJECT, 'resources', 'data'), path.join(PROJECT_PATH, 'resources', 'data'));
  fs.mkdirSync(path.join(PROJECT_PATH, 'scripts', 'core'), { recursive: true });
  fs.copyFileSync(path.join(SOURCE_PROJECT, 'scripts', 'core', 'g_original_monster_table.gd'),
    path.join(PROJECT_PATH, 'scripts', 'core', 'g_original_monster_table.gd'));

  console.log('\n[B] 纯函数真实源数据全量复算（dataQuality.js）');
  const raw = {
    originalItems: readJson(path.join(SOURCE_PROJECT, REL_FILES[1])),
    originalMonsters: readJson(path.join(SOURCE_PROJECT, REL_FILES[2])),
    originalSetBonuses: readJson(path.join(SOURCE_PROJECT, REL_FILES[3])),
    originalNpcs: readJson(path.join(SOURCE_PROJECT, REL_FILES[4])),
    publicDrops: readJson(path.join(SOURCE_PROJECT, REL_FILES[5])),
    demoItems: readJson(path.join(SOURCE_PROJECT, REL_FILES[6])),
    demoNpcs: readJson(path.join(SOURCE_PROJECT, REL_FILES[7])),
    demoShops: readJson(path.join(SOURCE_PROJECT, REL_FILES[8])),
    quests: readJson(path.join(SOURCE_PROJECT, REL_FILES[0])),
  };
  const snapshotBefore = JSON.stringify(raw);
  const { summarizeDataQuality } = await import(pathToFileURL(LIB_PATH).href);
  const summary = summarizeDataQuality(raw);
  ok('纯函数不改写输入对象（只读）', JSON.stringify(raw) === snapshotBefore);

  // B1 任务
  ok('任务 78 条，NPC 全集 217（Demo 47 + R 170）', summary.quests.total === 78 && summary.quests.npcUniverseSize === 217);
  ok('任务 NPC 真缺失 4 处 / 2 条任务：q_bounty_wolf_fang(npc_board) 与 q_main_01_01(npc_guard)',
    summary.quests.danglingCount === 4 && summary.quests.affectedQuestCount === 2
    && eq(summary.quests.affectedQuestIds, ['q_bounty_wolf_fang', 'q_main_01_01'])
    && summary.quests.danglingRefs.filter((r) => r.npc_id === 'npc_board').length === 2
    && summary.quests.danglingRefs.filter((r) => r.npc_id === 'npc_guard').length === 2
    && summary.quests.danglingRefs.every((r) => r.field === 'giver_npc' || r.field === 'turn_in_npc'));
  const qBoard = summary.quests.danglingRefs.find((r) => r.quest_id === 'q_bounty_wolf_fang');
  const qGuard = summary.quests.danglingRefs.find((r) => r.quest_id === 'q_main_01_01');
  ok('建议修复值：npc_board→npc_town_notice_board；npc_guard→npc_town_guard_01',
    qBoard.suggested_npc === 'npc_town_notice_board' && qGuard.suggested_npc === 'npc_town_guard_01');

  // B2 逐怪掉落
  const dr = summary.originalDrops;
  ok('逐怪掉落 14754 行（另 orphan_drops 1 行），启用 14157 / 禁用 597',
    dr.totalRows === 14754 && dr.orphanRows === 1 && dr.enabledRows === 14157 && dr.disabledRows === 597);
  ok('禁用原因桶：PRD 禁止祝福油 293 / 复活节 268 / 无效概率 36',
    dr.disabledReasons['PRD 禁止祝福油'] === 293 && dr.disabledReasons['复活节事件掉落当前不开放'] === 268 && dr.disabledReasons['无效概率 Chance<=0，原版不执行判定'] === 36);
  ok('缺关联 0：item 引用缺失 0、monster 引用缺失 0', dr.missingItemRefCount === 0 && dr.missingMonsterRefCount === 0);
  ok('chance<=0 共 37 行且全部为禁用行（启用中 0）', dr.chanceNotPositive === 37 && dr.chanceNotPositiveEnabled === 0 && dr.chanceNotPositiveDisabled === 37);
  ok('chance>100 共 10483 行（分母口径，判为口径误报而非缺陷）', dr.chanceOver100 === 10483);
  ok('amount<=0 共 1334 行且全部启用（运行时按 1，判为口径误报）',
    dr.amountNotPositive === 1334 && dr.amountNotPositiveEnabled === 1334 && dr.amountNotPositiveDisabled === 0);
  ok('part_only 行 1040（禁用 302 / 启用 738）', dr.partOnly === 1040 && dr.partOnlyDisabled === 302 && dr.partOnlyEnabled === 738);
  ok('同怪同组同物品多行 656 组 / 1782 行；原始 chance 直接相加>100 的组 10327；Σ1/chance>1 的组 168',
    dr.multiRowGroups === 656 && dr.multiRowRows === 1782 && dr.groupsOverNaivePctSum === 10327 && dr.groupsExpectedDropsOver1 === 168);
  ok('完全同参重复 252 组 / 多余 648 行，其中启用中 246 组 / 多余 642 行',
    dr.exactDuplicateGroups === 252 && dr.exactExcessRows === 648 && dr.exactEnabledGroups === 246 && dr.exactEnabledExcessRows === 642);
  ok('最大重复组：349#0 original_1088 chance=1 amount=25 part_only ×47',
    dr.exactTop[0].signature === '349#0#1088#1#25#true#true#false' && dr.exactTop[0].count === 47);

  // B3 meta 漂移
  const mm = summary.monsterMeta;
  ok('meta 漂移：part_only 声明 1049 vs 实际 1040（-9）；drop_row_count 14755 对齐',
    mm.declaredPartOnly === 1049 && mm.actualPartOnly === 1040 && mm.partOnlyDrift === -9 && mm.declaredDropRowCount === 14755 && mm.actualDropRowCount === 14755);
  ok('meta 漂移：missing_drop_item_refs 1240 项中 49 项不是有效原版道具编号；实际从未掉落 408',
    mm.declaredMissingDropRefs === 1240 && mm.missingDropRefsNotInItems === 49 && mm.actualNeverDroppedCount === 408);
  ok('meta 漂移：without_stats 声明独有 5 项 / 实测独有 10 项；missing_health 声明独有 5 项',
    mm.withoutStatsDrift.declaredOnly.length === 5 && mm.withoutStatsDrift.actualOnly.length === 10 && mm.missingHealthDrift.declaredOnly.length === 5);

  // B4 套装
  const sb = summary.setBonuses;
  ok('套装 144 套 / 306 成员 / 306 必需项 / 1632 条 bonus；缺成员 0、重复 0、错配 0、非法 bonus 0',
    sb.setCount === 144 && sb.uniqueSetIdCount === 144 && sb.memberCount === 306 && sb.requiredCount === 306
    && sb.bonusCount === 1632 && sb.missingMembers === 0 && sb.duplicateMembers === 0 && sb.mismatch === 0 && sb.invalidBonus === 0);
  ok('套装成员存在性 306/306 且道具 set_id 反向一致 0 错配', sb.itemsWithSetId === 306 && sb.backrefMismatch === 0);
  ok('枚举命名差异 83 处（Necklace→amulet 55 / Shoes→boots 14 / Armour→armor 14）判为口径误报',
    sb.rawTypeMismatch === 83 && sb.rawTypeComparable === 306);
  ok('套装对象键 0 基 vs set_id 1 基差异 144 属快照命名（误报对照），complete=true',
    sb.keySetIdMismatch === 144 && sb.complete === true);

  // B5 道具
  const it = summary.items;
  ok('道具 1599 条，主键唯一 1599，关键字段缺失 0',
    it.total === 1599 && it.uniqueIdCount === 1599 && it.duplicateIds === 0 && it.missingKeyFieldCount === 0);
  ok('道具 image=0 共 7 条（1 金币 / 294 / 588 / 933 / 1098 / 1099 / 1126）',
    it.missingImageCount === 7 && eq(it.missingImage.map((x) => x.biz_key), ['1', '294', '588', '933', '1098', '1099', '1126']));
  ok('道具重名 31 组（业务主键唯一，判为非缺陷）', it.duplicateNameGroups === 31);

  // B6 怪物
  const mo = summary.monsters;
  ok('怪物 410 条，主键唯一 410，关键字段缺失 0',
    mo.total === 410 && mo.uniqueIdCount === 410 && mo.duplicateIds === 0 && mo.missingKeyFieldCount === 0);
  ok('怪物 max_health<=0 16 / 全零属性 14 / level=0 10 / 无掉落 30 / 无图 272 / 重名 7 组',
    mo.zeroHealthCount === 16 && mo.zeroStatsCount === 14 && mo.levelZeroCount === 10
    && mo.noDrops === 30 && mo.noImageCount === 272 && mo.duplicateNameGroupCount === 7);
  ok('level=0 恰为 189-198（小花猪…兔）；无掉落含 桃园火凤凰 378 / 大蛇丸 452',
    eq(mo.levelZero.map((x) => x.biz_key), ['189', '190', '191', '192', '193', '194', '195', '196', '197', '198'])
    && mo.noDropList.some((x) => x.biz_key === '378') && mo.noDropList.some((x) => x.biz_key === '452'));

  // B7 原版 NPC / 对话页 / 商店链
  const nc = summary.originalNpcChain;
  ok('原版 NPC 170 / 对话页 1006 / 商店 96；跳转引用缺链 0（按钮 1373、success_page 108）',
    nc.npcCount === 170 && nc.pageCount === 1006 && nc.shopCount === 96 && nc.danglingCount === 0
    && nc.buttonCount === 1373 && nc.successRefCount === 108);
  ok('原版商店 3132 行商品全部可解析（缺 0 / orphan 0），96 个商店均有 NPC',
    nc.shopItemRows === 3132 && nc.shopMissingItems === 0 && nc.shopOrphanItems === 0 && nc.dangling.shopNpc.length === 0);
  ok('无 entry_page 的 NPC 3 个（177/179/180）', nc.noEntryNpcCount === 3 && eq(nc.noEntryNpc.map((x) => x.biz_key), ['177', '179', '180']));
  ok('从入口 BFS 可达 847 页 / 不可达 159 页（首个 30）；共享页 418 属正常',
    nc.reachablePageCount === 847 && nc.unreachablePageCount === 159 && nc.unreachablePageIds[0] === '30' && nc.sharedPageCount === 418);
  ok('链完整性判定 chainOk=false（缺口来自 3 无入口 + 159 不可达页）', nc.chainOk === false);

  // B8 Demo 层 NPC / 商店链
  const dc = summary.demoChain;
  ok('Demo NPC 47 / 商店 8 / 库存行 251；NPC↔商店双向缺链 0；库存缺引用 0',
    dc.npcCount === 47 && dc.shopCount === 8 && dc.stockRows === 251 && dc.npcShopMissing.length === 0
    && dc.shopNpcMissing.length === 0 && dc.stockMissing.length === 0);
  ok('Demo 商店 original_<N> 前缀引用 33 个全部经 R 层解析成功（口径误报对照）',
    dc.originalPrefixedRefCount === 33 && dc.originalPrefixedUnresolved === 0);
  ok('孤链商店 1 个：shop_town_blacksmith（npc_town_blacksmith 仅有 repair/enhance，无 shop 服务）',
    dc.orphanShopCount === 1 && dc.orphanShops[0].biz_key === 'shop_town_blacksmith' && dc.orphanShops[0].stockCount === 2);

  // B9 公共掉落表（独立统计，不与逐怪掉落混算）
  const pd = summary.publicDrops;
  ok('公共掉落表 11 表 / 134 条，独立于逐怪掉落 14754 行（不混算）',
    pd.tableCount === 11 && pd.rowCount === 134 && summary.counts.perMonsterDropRows === 14754 && summary.counts.publicDropRows === 134);
  ok('公共掉落表 item/weight/qty 异常均为 0', pd.badItemCount === 0 && pd.badWeightCount === 0 && pd.badQtyCount === 0);
  ok('公共掉落重复 1 组：boss_dragon_guard:crystal_sword ×2 权重 15+10=25',
    pd.duplicateGroupCount === 1 && pd.duplicates[0].biz_key === 'boss_dragon_guard:crystal_sword'
    && eq(pd.duplicates[0].weights, [15, 10]) && pd.duplicates[0].combinedWeight === 25);

  // B10 分类清单
  const realIds = ['quest_npc_dangling', 'drop_exact_duplicates', 'monster_stat_gaps', 'monster_meta_drift', 'npc_chain_unreachable', 'demo_orphan_shop', 'public_drop_duplicate'];
  const fpIds = ['fp_drop_chance_over_100', 'fp_drop_amount_nonpositive', 'fp_drop_disabled_rows', 'fp_drop_zero_chance_disabled', 'fp_shop_original_prefix', 'fp_set_type_case', 'fp_duplicate_names'];
  ok('findings 严格分组：7 个真实缺陷 + 7 个口径误报/非缺陷，id 与分类无交叉',
    summary.counts.realDefectGroups === 7 && summary.counts.falsePositiveGroups === 7
    && eq(summary.findings.filter((f) => f.classification === 'real_defect').map((f) => f.id), realIds)
    && eq(summary.findings.filter((f) => f.classification === 'false_positive').map((f) => f.id), fpIds));

  // ── [C] 5252 临时项目真实源副本导入 + 校验复算 ──
  console.log('\n[C] 5252 临时项目真实源副本（导入 / 校验 / 两步发布 diff）');
  const srv = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(ROOT, 'server'),
    env: { ...process.env, PORT: String(PORT), ASSETBOARD_DATA_DIR: DATA_DIR, ASSETBOARD_SAVE_DIR: path.join(DATA_DIR, 'saves') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let srvLog = '';
  srv.stdout.on('data', (d) => { srvLog += d; });
  srv.stderr.on('data', (d) => { srvLog += d; });
  try {
    let health = null;
    for (let i = 0; i < 60; i++) {
      try { health = await j('GET', '/api/health'); break; } catch { await sleep(250); }
    }
    ok('5252 服务启动成功', health && health.success === true, srvLog.slice(0, 300));
    if (!health) throw new Error('服务未启动：' + srvLog.slice(0, 300));
    const reg = await j('POST', '/api/projects', { name: '数据质量治理临时复算项目', path: PROJECT_PATH });
    ok('临时项目登记成功', reg.success === true && reg.data && reg.data.id, JSON.stringify(reg).slice(0, 200));
    const pid = reg.data.id;
    const imp = await j('POST', `/api/projects/${pid}/import`, {});
    ok('真实源副本全分类导入成功且无导入错误', imp.success === true && Array.isArray(imp.data && imp.data.errors) && imp.data.errors.length === 0,
      JSON.stringify(imp).slice(0, 300));

    const countOf = async (category) => {
      const r = await j('GET', `/api/assets?category=${category}&page=1&limit=100000&project=${pid}`);
      return r.data && r.data.total !== undefined ? r.data.total : (r.data && r.data.items ? r.data.items.length : -1);
    };
    ok('导入计数复算：quest 78 / npc 47 / shop 8 / item 297',
      await countOf('quest') === 78 && await countOf('npc') === 47 && await countOf('shop') === 8 && await countOf('item') === 297);
    ok('导入计数复算：original_item 1599 / original_monster 410 / original_drop 407（怪物×掉落组聚合资产，行级仍 14754）/ equip_set 144',
      await countOf('original_item') === 1599 && await countOf('original_monster') === 410
      && await countOf('original_drop') === 407 && await countOf('equip_set') === 144);
    ok('导入计数复算：original_npc 170 / original_dialog_page 1006',
      await countOf('original_npc') === 170 && await countOf('original_dialog_page') === 1006);

    const val = await j('GET', `/api/validate?project=${pid}&severity=error`);
    const issues = (val.data && val.data.issues) || [];
    ok('临时项目校验 summary.error=4（仅任务 NPC 引用缺失）', val.success === true && val.data.summary.error === 4, JSON.stringify(val.data && val.data.summary));
    ok('4 条 error 全为 quest dangling_ref giver_npc/turn_in_npc（q_bounty_wolf_fang、q_main_01_01）',
      issues.length === 4 && issues.every((i) => i.category === 'quest' && i.code === 'dangling_ref'
        && (i.field === 'giver_npc' || i.field === 'turn_in_npc') && ['q_bounty_wolf_fang', 'q_main_01_01'].includes(i.biz_key)),
      JSON.stringify(issues.slice(0, 5)));
    const allVal = await j('GET', `/api/validate?project=${pid}&limit=500`);
    const shopDangling = ((allVal.data && allVal.data.issues) || []).filter((i) => i.category === 'shop' && i.code === 'dangling_ref');
    ok('校验器不把 Demo 商店 33 个 original_<N> 库存误报为 dangling_ref（shop dangling=0）', shopDangling.length === 0);

    // 两步发布可行性：临时项目草稿 → diff（不点最终发布）
    const qList = await j('GET', `/api/assets?category=quest&project=${pid}&limit=200`);
    const qAsset = ((qList.data && qList.data.items) || []).find((a) => a.biz_key === 'q_bounty_wolf_fang');
    ok('临时项目可定位 q_bounty_wolf_fang 任务资产', !!qAsset);
    if (qAsset) {
      const detail = await j('GET', `/api/assets/${qAsset.id}?project=${pid}`);
      const data = { ...detail.data.data, giver_npc: 'npc_town_notice_board', turn_in_npc: 'npc_town_notice_board' };
      const put = await j('PUT', `/api/assets/${qAsset.id}?project=${pid}`, { data });
      ok('临时项目保存任务草稿成功（仅改临时副本库，不写真实文件）', put.success === true, JSON.stringify(put).slice(0, 200));
      const diff = await j('POST', `/api/publish/diff?project=${pid}`, { asset_ids: [qAsset.id], include_prob: false, include_config: false });
      const f = diff.data && diff.data.files && diff.data.files[0];
      ok('POST /api/publish/diff 识别目标文件 resources/data/quests/quests.json',
        diff.status === 200 && diff.success === true && !!f && f.path === 'resources/data/quests/quests.json', JSON.stringify(diff).slice(0, 300));
      ok('任务文件格式指纹 = 2sp / LF / 尾换行有 / 无 BOM（两步发布需保持）',
        !!f && eq(f.fingerprint, { indent: '  ', eol: '\n', trailingNewline: true, bom: false }), JSON.stringify(f && f.fingerprint));
      ok('diff 含 giver_npc / turn_in_npc 两处变化', !!f && JSON.stringify(f.changes || f.diff || diff.data).includes('giver_npc')
        && JSON.stringify(f.changes || f.diff || diff.data).includes('turn_in_npc'));
      const val2 = await j('GET', `/api/validate?project=${pid}&severity=error`);
      ok('草稿生效后临时项目 error 由 4 降为 2（仅剩 npc_guard）', val2.success === true && val2.data.summary.error === 2,
        JSON.stringify(val2.data && val2.data.summary));
    }
  } finally {
    try { srv.kill(); } catch { /* noop */ }
    await sleep(150);
  }

  console.log('\n[D] 只读保护复核');
  const afterHashes = Object.fromEntries(REL_FILES.map((rel) => [rel, sha(path.join(SOURCE_PROJECT, rel))]));
  ok('真实游戏仓 9 个关键源文件运行前后 sha256 完全一致（未改源）', eq(beforeHashes, afterHashes));
  const liveVal = await fetch('http://127.0.0.1:5280/api/validate').then((r) => r.json()).catch(() => null);
  ok('5280 真实库校验仍为 summary.error=4（未编译/未点最终发布）', !!liveVal && liveVal.success === true && liveVal.data.summary.error === 4,
    liveVal ? JSON.stringify(liveVal.data && liveVal.data.summary) : 'unreachable');

  try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* noop */ }
  console.log(`\n[dq] pass=${pass} fail=${fail}`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* noop */ }
  process.exit(1);
});
