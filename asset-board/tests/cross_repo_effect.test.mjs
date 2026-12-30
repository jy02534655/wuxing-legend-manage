// tests/cross_repo_effect.test.mjs — 会话 BC（AB-PLAN-71 / AB-REQ-75 / A177）：跨仓生效链路端到端验证
// 端口 5245（CROSS_REPO_TEST_PORT 可覆盖）；自起临时服务 + 临时 DATA_DIR + os.tmpdir() 临时项目（真实源文件只读复制）。
// 红线：不改真实游戏仓 E:/游戏/我的传奇 的任何文件；不点真实 5280 发布；不写真实项目库；
//       技能描述 JSON 的运行时命中为 JS 口径仿真（非 Godot 实机验证），AO GUT 7/7 仅作既有证据引用。
// 覆盖 4 条链路：original/items.json、original/monsters.json（逐怪掉落）、original/skill_descriptions.json、drops/drops.json（公共表）。
// 用法：node asset-board/tests/cross_repo_effect.test.mjs
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..'); // 管理台/asset-board
const GAME = process.env.TEST_GAME_PROJECT || 'E:/游戏/我的传奇';
const PORT = Number(process.env.CROSS_REPO_TEST_PORT || 5245);
const BASE = `http://127.0.0.1:${PORT}`;

const MOD_TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-bc-cross-repo-mod-'));
process.env.ASSETBOARD_DATA_DIR = MOD_TMP; // 必须在动态 import 前
const { detectFingerprint, describeFingerprint, sameFingerprint, serializeWithFingerprint } = await import('../server/src/core/formatFingerprint.js');
const { JSON_SOURCE_MAP } = await import('../server/src/core/sourceIndex.js');
const { parseKindMap } = await import('../server/src/core/originalMonsters.js');
const { getDb, closeDb } = await import('../server/src/core/db.js');
const { validateProject } = await import('../server/src/core/crossValidators.js');

const sha256Text = (t) => crypto.createHash('sha256').update(t, 'utf8').digest('hex');
const sha256Buf = (b) => crypto.createHash('sha256').update(b).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readJson = (abs) => JSON.parse(fs.readFileSync(abs, 'utf8').replace(/^\uFEFF/, ''));
const copyFileTo = (srcAbs, projDir, rel) => {
  const dest = path.join(projDir, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(srcAbs, dest);
};
const lineCount = (t) => t.split('\n').length;
function countDiffLines(a, b) {
  const A = a.split('\n'); const B = b.split('\n');
  const n = Math.max(A.length, B.length);
  let c = 0;
  for (let i = 0; i < n; i++) if (A[i] !== B[i]) c += 1;
  return c;
}
const sameFp = (a, b) => sameFingerprint(a, b);

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
};
const section = (t) => console.log(`\n[${t}]`);

// ── 真实文件快照（只读测量，测试结束后复核零改动）──
const REAL_FILES = [
  'resources/data/original/items.json',
  'resources/data/original/monsters.json',
  'resources/data/original/skill_descriptions.json',
  'resources/data/drops/drops.json',
  'scripts/core/g_original_monster_table.gd',
  'scripts/core/g_monster_rewards.gd',
  'scripts/core/g_loot_service.gd',
  'scripts/core/g_drop_table.gd',
  'scripts/core/g_item_catalog.gd',
  '原版资料库/数据/技能魔法/魔法技能.csv',
];
function snapshotReal() {
  const out = {};
  for (const rel of REAL_FILES) {
    const abs = path.join(GAME, rel);
    const buf = fs.readFileSync(abs);
    const st = fs.statSync(abs);
    out[rel] = { sha: sha256Buf(buf), size: st.size, mtimeMs: st.mtimeMs };
  }
  return out;
}
const REAL_DB = path.join(GAME, '.asset-board', 'asset-board.db');
function snapshotRealDb() {
  try {
    const st = fs.statSync(REAL_DB);
    return { exists: true, size: st.size, mtimeMs: st.mtimeMs };
  } catch { return { exists: false }; }
}
const realBefore = snapshotReal();
const realDbBefore = snapshotRealDb();

// ── RFC4180 口径的 CSV 解析（技能描述 CSV：UTF-8 BOM、含引号内逗号）──
function parseCsvRows(text) {
  const rows = [];
  let row = []; let field = ''; let inQuote = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuote) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuote = false;
      } else field += c;
    } else if (c === '"') inQuote = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); field = ''; rows.push(row); row = []; }
    else if (c === '\r') { /* skip */ }
    else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

// ── 游戏侧读取规则仿真（只用于反查断言，非 Godot 实机）──
// g_original_monster_table.gd _load_items：按 str(item.get("item_id")) 建 runtime id 索引
function buildRuntimeItemIndex(itemsJson) {
  const map = new Map();
  for (const e of Object.values(itemsJson.items || {})) {
    const rid = String(e.item_id || '');
    if (rid) map.set(rid, e);
  }
  return map;
}
// g_original_monster_table.gd _ensure_loaded：drops 按 str(int(original_monster_id)) 分组，仅保留 9 字段，按 drop_index 升序
const DROP_ROW_FIELDS = ['drop_index', 'item_id', 'original_item_id', 'chance', 'amount', 'drop_set', 'part_only', 'easter_event', 'enabled', 'disabled_reason'];
function buildMonsterDropView(monJson) {
  const grouped = new Map();
  for (const row of monJson.drops || []) {
    if (!row || row.original_monster_id === undefined) continue;
    const key = String(Math.trunc(Number(row.original_monster_id)));
    if (!grouped.has(key)) grouped.set(key, []);
    const kept = {};
    for (const f of DROP_ROW_FIELDS) if (f in row) kept[f] = row[f];
    grouped.get(key).push(kept);
  }
  for (const list of grouped.values()) list.sort((a, b) => Number(a.drop_index) - Number(b.drop_index));
  return grouped;
}

async function main() {
  // ═══ S 段：链路静态核对（BC-1 / TC-71-01）═══
  section('S1 游戏侧读取锚点存在（只读测量）');
  const gd = (rel) => fs.readFileSync(path.join(GAME, rel), 'utf8');
  const monsterTableGd = gd('scripts/core/g_original_monster_table.gd');
  const rewardsGd = gd('scripts/core/g_monster_rewards.gd');
  const lootGd = gd('scripts/core/g_loot_service.gd');
  const dropTableGd = gd('scripts/core/g_drop_table.gd');
  const dropConfigGd = gd('scripts/data/ls_drop_config.gd');
  const itemCatalogGd = gd('scripts/core/g_item_catalog.gd');
  ok('g_original_monster_table.gd 锚定 monsters.json / items.json',
    monsterTableGd.includes('MONSTER_PATH := "res://resources/data/original/monsters.json"')
    && monsterTableGd.includes('ITEM_PATH := "res://resources/data/original/items.json"'));
  ok('g_item_catalog.gd 锚定 skill_descriptions.json',
    itemCatalogGd.includes('ORIGINAL_SKILL_DESC_PATH := "res://resources/data/original/skill_descriptions.json"'));
  ok('g_monster_rewards.gd reward_view ← 原版怪物表',
    rewardsGd.includes('TABLE.reward_view()') && rewardsGd.includes('g_original_monster_table'));
  ok('g_loot_service.gd 存在双路径分流（has_monster → 逐怪；否则公共表）',
    lootGd.includes('MONSTER_REWARDS.has_monster(kind_or_id)') && lootGd.includes('KIND_TO_TABLE'));
  ok('g_loot_service.gd 公共表映射含 charge_enemy / ranged_enemy',
    lootGd.includes('"charge": "charge_enemy"') && lootGd.includes('"ranged": "ranged_enemy"'));
  ok('g_drop_table.gd 公共表清单含 charge_enemy', dropTableGd.includes('"charge_enemy"'));
  ok('ls_drop_config.gd 默认目录 = drops/（drops.json）',
    dropConfigGd.includes('DEFAULT_DIR := "res://resources/data/drops"') && dropConfigGd.includes('FILE_NAME := "drops.json"'));

  section('S2 双路径口径不混算（逐怪优先，映射 kind 不走公共表）');
  const kindParsed = parseKindMap(GAME); // 返回 { map: { kind: id }, error }
  const kindMap = kindParsed.map || {};
  const kindSize = Object.keys(kindMap).length;
  ok('KIND_ORIGINAL_IDS 解析 376 条且含 wolf=14 / chicken=8',
    kindParsed.error === '' && kindSize === 376 && Number(kindMap['wolf']) === 14 && Number(kindMap['chicken']) === 8,
    `size=${kindSize} wolf=${kindMap['wolf']} chicken=${kindMap['chicken']}`);
  const overlapKeys = ['cave_maggot', 'cave_zombie', 'cave_sorcerer', 'cave_numa', 'cave_phantom', 'cave_necromancer', 'claw_cat', 'scarecrow', 'boss_gold_white_tiger', 'boss_zombie_king'];
  ok('KIND_TO_TABLE 的 10 个重叠 kind 均在逐怪映射内（发布逐怪表即生效，公共表对它们不生效）',
    overlapKeys.every((k) => k in kindMap) && overlapKeys.every((k) => lootGd.includes(`"${k}"`)));
  ok('charge / ranged 不在逐怪映射（只能走公共表 charge_enemy / ranged_enemy）',
    !('charge' in kindMap) && !('ranged' in kindMap));

  section('S3 管理台写回目标与只读边界');
  ok('sourceIndex：original_item → original/items.json（key=original_item_id，map）',
    JSON_SOURCE_MAP.original_item && JSON_SOURCE_MAP.original_item.file === 'resources/data/original/items.json'
    && JSON_SOURCE_MAP.original_item.key === 'original_item_id' && JSON_SOURCE_MAP.original_item.map === true);
  ok('sourceIndex：original_monster → original/monsters.json（key=original_monster_id，map）',
    JSON_SOURCE_MAP.original_monster && JSON_SOURCE_MAP.original_monster.file === 'resources/data/original/monsters.json'
    && JSON_SOURCE_MAP.original_monster.key === 'original_monster_id' && JSON_SOURCE_MAP.original_monster.map === true);
  const { WRITABLE, DROP_GROUP_WRITABLE, PROB_WRITABLE } = await import('../server/src/core/publisher.js');
  ok('WRITABLE 含 original_item / original_monster；DROP_GROUP_WRITABLE → monsters.json drops；PROB_WRITABLE.drop → drops/drops.json',
    !!WRITABLE.original_item && !!WRITABLE.original_monster
    && DROP_GROUP_WRITABLE.file === 'resources/data/original/monsters.json' && DROP_GROUP_WRITABLE.root === 'drops'
    && PROB_WRITABLE.drop.file === 'resources/data/drops/drops.json');
  const SCAN_DIRS = [path.join(ROOT, 'server/src'), path.join(ROOT, 'web/src')];
  const skillDescRefs = [];
  const scanSkill = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) scanSkill(p);
      else if (/\.(js|mjs|vue|ts)$/.test(e.name) && fs.readFileSync(p, 'utf8').includes('skill_descriptions')) skillDescRefs.push(p);
    }
  };
  SCAN_DIRS.forEach(scanSkill);
  ok('skill_descriptions.json 无任何管理台写回目标（server/web 源码零引用，§2.8 只读游戏运行期数据）',
    skillDescRefs.length === 0, JSON.stringify(skillDescRefs));

  section('S4 真实源文件格式指纹与规模（写入临时项目前测量）');
  const itemsText = fs.readFileSync(path.join(GAME, 'resources/data/original/items.json'), 'utf8');
  const monstersText = fs.readFileSync(path.join(GAME, 'resources/data/original/monsters.json'), 'utf8');
  const dropsText = fs.readFileSync(path.join(GAME, 'resources/data/drops/drops.json'), 'utf8');
  const skillText = fs.readFileSync(path.join(GAME, 'resources/data/original/skill_descriptions.json'), 'utf8');
  const itemsFp = detectFingerprint(itemsText);
  const monstersFp = detectFingerprint(monstersText);
  const dropsFp = detectFingerprint(dropsText);
  const skillFp = detectFingerprint(skillText);
  ok('items.json 指纹 SPACE(2)+LF+无尾换行+无 BOM（196792 行）',
    itemsFp.indent === '  ' && itemsFp.eol === 'lf' && itemsFp.trailingNewline === false && itemsFp.bom === false
    && lineCount(itemsText) === 196792, describeFingerprint(itemsFp));
  ok('monsters.json 指纹 TAB+LF+无尾换行+无 BOM',
    monstersFp.indent === '\t' && monstersFp.eol === 'lf' && monstersFp.trailingNewline === false && monstersFp.bom === false,
    describeFingerprint(monstersFp));
  ok('drops.json 指纹 SPACE(2)+LF+有尾换行+无 BOM（11 张表 / 134 条目）',
    dropsFp.indent === '  ' && dropsFp.eol === 'lf' && dropsFp.trailingNewline === true && dropsFp.bom === false,
    describeFingerprint(dropsFp));
  const dropsJson = JSON.parse(dropsText);
  ok('drops.json schema_version=1 且 11 张表合计 134 条目（归属文档 §2.1 写 195 与实际不符，见 AB-054）',
    dropsJson.schema_version === 1 && Array.isArray(dropsJson.entries) && dropsJson.entries.length === 11
    && dropsJson.entries.reduce((n, t) => n + t.entries.length, 0) === 134,
    `tables=${dropsJson.entries.length} sum=${dropsJson.entries.reduce((n, t) => n + t.entries.length, 0)}`);
  const itemsJson0 = JSON.parse(itemsText);
  const monstersJson0 = JSON.parse(monstersText);
  ok('items.json 1599 条（meta/equipment_categories/items/orphan_stats）；monsters.json 410 怪 / 14754 掉落行',
    Object.keys(itemsJson0.items).length === 1599
    && Object.keys(monstersJson0.monsters).length === 410 && (monstersJson0.drops || []).length === 14754,
    `items=${Object.keys(itemsJson0.items).length} monsters=${Object.keys(monstersJson0.monsters).length} rows=${(monstersJson0.drops || []).length}`);

  // ═══ 环境准备：临时项目 + 临时服务（BC-2 前置）═══
  section('ENV 临时项目与服务（端口 5245）');
  const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-bc-cross-repo-'));
  const TMP_PROJECT = path.join(DATA_DIR, 'proj');
  for (const rel of REAL_FILES.slice(0, 4)) copyFileTo(path.join(GAME, rel), TMP_PROJECT, rel);
  copyFileTo(path.join(GAME, 'scripts/core/g_original_monster_table.gd'), TMP_PROJECT, 'scripts/core/g_original_monster_table.gd');
  copyFileTo(path.join(GAME, 'resources/data/cards/card_pools.json'), TMP_PROJECT, 'resources/data/cards/card_pools.json');
  // prob 条目引用 item:gold / card:* 等目标资产，需一并导入 Demo item / card 分类，否则校验中心报 dangling_ref（部分导入夹具噪音）
  copyFileTo(path.join(GAME, 'resources/data/items/items.json'), TMP_PROJECT, 'resources/data/items/items.json');
  copyFileTo(path.join(GAME, 'resources/data/cards/cards.json'), TMP_PROJECT, 'resources/data/cards/cards.json');

  const srv = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(ROOT, 'server'),
    env: { ...process.env, PORT: String(PORT), ASSETBOARD_DATA_DIR: DATA_DIR, ASSETBOARD_SAVE_DIR: path.join(DATA_DIR, 'saves') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let srvLog = '';
  srv.stdout.on('data', (d) => { srvLog += d; });
  srv.stderr.on('data', (d) => { srvLog += d; });

  const j = async (method, p, body) => {
    const r = await fetch(BASE + p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    let data = null;
    try { data = await r.json(); } catch { data = { success: false, raw: await r.text().catch(() => '') }; }
    return { status: r.status, ...data };
  };
  const q = () => `?project=${pid}`;

  let pid = '';
  let db = null;
  const tmpFile = (rel) => path.join(TMP_PROJECT, rel);
  try {
    let health = null;
    for (let i = 0; i < 60; i++) {
      try { health = await j('GET', '/api/health'); if (health.success) break; } catch { await sleep(200); }
    }
    ok('临时服务已启动（端口 5245）', !!health && health.success === true, srvLog.slice(0, 200));
    if (!health) throw new Error('服务未启动：' + srvLog.slice(-1200));

    const pr = await j('POST', '/api/projects', { name: 'bc-cross-repo-test', path: TMP_PROJECT });
    pid = pr.data && pr.data.id;
    ok('临时项目注册成功', !!pid, JSON.stringify(pr).slice(0, 160));

    const imp = await j('POST', `/api/import${q()}`, { categories: ['item', 'card', 'original_item', 'original_monster', 'original_drop', 'drops'] });
    const byCat = (imp.data && imp.data.by_category) || {};
    ok('导入成功且无错误（1599 物品 / 410 怪物 / 407 掉落组 / 11 公共概率表）',
      imp.status === 200 && imp.success === true && Array.isArray(imp.data.errors) && imp.data.errors.length === 0
      && Number(byCat.original_item && byCat.original_item.loaded) === 1599
      && Number(byCat.original_monster && byCat.original_monster.loaded) === 410
      && Number(byCat.original_drop && byCat.original_drop.loaded) === 407,
      JSON.stringify({ errors: imp.data && imp.data.errors, byCat }).slice(0, 300));
    db = getDb({ id: pid, path: TMP_PROJECT, name: 'bc-cross-repo-test' });
    const probCount = db.prepare("SELECT COUNT(*) c FROM prob_table WHERE project_id=? AND kind='drop'").get(pid).c;
    ok('公共掉落表 11 张全部入台账（含 charge_enemy）', probCount === 11, `prob_table(kind=drop)=${probCount}`);

    const v0 = validateProject({ id: pid, path: TMP_PROJECT }, db, {});
    ok('导入后校验中心 0 问题', Number(v0.summary.total) === 0, JSON.stringify(v0.summary));

    // 文件级基线（Buffer）
    const buf0 = {
      items: fs.readFileSync(tmpFile('resources/data/original/items.json')),
      monsters: fs.readFileSync(tmpFile('resources/data/original/monsters.json')),
      drops: fs.readFileSync(tmpFile('resources/data/drops/drops.json')),
      skill: fs.readFileSync(tmpFile('resources/data/original/skill_descriptions.json')),
    };
    const bufEq = (a, b) => Buffer.compare(a, b) === 0;

    // ═══ E1 链路①：original/items.json（original_item 126 木剑）═══
    section('E1 original_item → items.json → g_original_monster_table.get_item 反查 → 回滚还原');
    const itemList = await j('GET', `/api/assets${q()}&category=original_item&q=126&limit=20`);
    const itemAsset = (itemList.data.items || []).find((a) => String(a.biz_key) === '126');
    ok('定位台账资产 original_item biz_key=126（木剑）', !!itemAsset, JSON.stringify(itemList.data).slice(0, 160));
    const itemDetail = await j('GET', `/api/assets/${itemAsset.id}${q()}`);
    const itemFlat0 = itemDetail.data.data;
    ok('台账为平铺形态且 price=50 / stats.max_dc=5 / stats.min_dc=2（源文件嵌套）',
      Number(itemFlat0.price) === 50 && Number(itemFlat0['stats.max_dc']) === 5 && Number(itemFlat0['stats.min_dc']) === 2,
      JSON.stringify({ price: itemFlat0.price, smax: itemFlat0['stats.max_dc'] }));
    const put1 = await j('PUT', `/api/assets/${itemAsset.id}${q()}`, { data: { ...itemFlat0, price: 777 } });
    ok('PUT 草稿 price 50→777', put1.status === 200 && put1.success === true, JSON.stringify(put1).slice(0, 200));

    const diff1 = await j('POST', `/api/publish/diff${q()}`, { asset_ids: [itemAsset.id], include_prob: false, include_config: false });
    const diff1Files = (diff1.data.files || []);
    ok('publish/diff 仅涉 original/items.json 且字段级变更 price 50→777',
      diff1.status === 200 && diff1Files.length === 1 && diff1Files[0].path === 'resources/data/original/items.json'
      && JSON.stringify(diff1Files[0].changes[0].changes.find((c) => c.field === 'price') || {}).includes('777'),
      JSON.stringify(diff1.data).slice(0, 400));
    const preItemsText = buf0.items.toString('utf8');
    const roundTrip = serializeWithFingerprint(JSON.parse(preItemsText.replace(/^\uFEFF/, '')), itemsFp);
    const literalLines = countDiffLines(preItemsText, roundTrip);
    ok('已知缺陷取证：items.json 整文件回写差弧行 = 1704（1599 sell_rate + 1599 weight 的整数浮点字面量 0.0→0 等；数值等价，见 Bug 台账）',
      literalLines === 1704, `diffLines=${literalLines}`);

    const pub1 = await j('POST', `/api/publish${q()}`, { asset_ids: [itemAsset.id], include_prob: false, include_config: false });
    ok('发布成功且只涉 items.json', pub1.status === 200 && pub1.success === true && !!pub1.data.job_id
      && (pub1.data.files || []).length === 1 && pub1.data.files[0].path === 'resources/data/original/items.json',
      JSON.stringify(pub1.data && pub1.data.files).slice(0, 200));
    const itemsAfterPubText = fs.readFileSync(tmpFile('resources/data/original/items.json'), 'utf8');
    const itemsAfterPub = JSON.parse(itemsAfterPubText.replace(/^\uFEFF/, ''));
    ok('源文件 price=777 写回且 stats 嵌套保持（max_dc=5 / min_dc=2）',
      Number(itemsAfterPub.items['126'].price) === 777
      && Number(itemsAfterPub.items['126'].stats.max_dc) === 5 && Number(itemsAfterPub.items['126'].stats.min_dc) === 2,
      JSON.stringify(itemsAfterPub.items['126']).slice(0, 220));
    ok('发布后行数不变（196792）但 1705 行内容变化（1704 字面量归一化 + 1 行 price），整文件缩短 3407 字符（1704×2−1）',
      lineCount(itemsAfterPubText) === 196792
      && countDiffLines(preItemsText, itemsAfterPubText) === 1705
      && preItemsText.length - itemsAfterPubText.length === 3407,
      `lines=${lineCount(itemsAfterPubText)} diffLines=${countDiffLines(preItemsText, itemsAfterPubText)} shrink=${preItemsText.length - itemsAfterPubText.length}`);
    ok('格式指纹保持（SPACE(2)+LF+无尾换行+无 BOM）',
      sameFp(detectFingerprint(itemsAfterPubText), itemsFp), describeFingerprint(detectFingerprint(itemsAfterPubText)));
    ok('数值语义保持：weight=5 / sell_rate=0.5（float() 读取等价，仅字面量排版变化）',
      Number(itemsAfterPub.items['126'].weight) === 5 && Number(itemsAfterPub.items['126'].sell_rate) === 0.5,
      JSON.stringify({ w: itemsAfterPub.items['126'].weight, s: itemsAfterPub.items['126'].sell_rate }));

    // 游戏侧反查规则：_load_items 按 str(item_id) 建 runtime 索引；get_item('original_126') 命中
    const runtimeIdx = buildRuntimeItemIndex(itemsAfterPub);
    ok('游戏侧 runtime id 反查：get_item("original_126") price=777（_items_by_runtime_id 口径）',
      runtimeIdx.get('original_126') && Number(runtimeIdx.get('original_126').price) === 777,
      JSON.stringify(runtimeIdx.get('original_126') || {}).slice(0, 160));

    const val1 = validateProject({ id: pid, path: TMP_PROJECT }, db, {});
    const drift1 = val1.issues.filter((i) => i.code === 'drift' && i.category === 'original_item');
    ok('同文件其余 original_item 资产 0 误报 drift（发布时条目级哈希已重算）', drift1.length === 0, JSON.stringify(drift1.slice(0, 3)));

    const rb1 = await j('POST', `/api/publish/${pub1.data.job_id}/rollback${q()}`, {});
    ok('回滚成功', rb1.status === 200 && rb1.success === true && (rb1.data.restored || []).length === 1,
      JSON.stringify(rb1.data || rb1.errors).slice(0, 200));
    const itemsAfterRb = fs.readFileSync(tmpFile('resources/data/original/items.json'));
    ok('回滚后 items.json 逐字节还原（与发布前 Buffer 一致）', bufEq(itemsAfterRb, buf0.items));
    ok('回滚后格式指纹一致', sameFp(detectFingerprint(itemsAfterRb.toString('utf8')), itemsFp));
    const itemDetailRb = await j('GET', `/api/assets/${itemAsset.id}${q()}`);
    ok('回滚后台账 price 还原 50 / status=draft / diff 无伪差异',
      Number(itemDetailRb.data.data.price) === 50 && itemDetailRb.data.status === 'draft'
      && (await j('POST', `/api/publish/diff${q()}`, { asset_ids: [itemAsset.id], include_prob: false, include_config: false })).data.files.length === 0,
      JSON.stringify({ price: itemDetailRb.data.data.price, status: itemDetailRb.data.status }).slice(0, 160));

    // ═══ E2 链路②：original/monsters.json（original_monster 8 鸡，嵌套 stats）═══
    section('E2 original_monster → monsters.json stats 嵌套 → reward_view/_combat_row 反查 → 回滚还原');
    const monList = await j('GET', `/api/assets${q()}&category=original_monster&limit=500`);
    const monAsset = (monList.data.items || []).find((a) => String(a.biz_key) === '8');
    ok('定位台账资产 original_monster biz_key=8（鸡）', !!monAsset, JSON.stringify(monList.data).slice(0, 160));
    const monDetail = await j('GET', `/api/assets/${monAsset.id}${q()}`);
    const monFlat0 = monDetail.data.data;
    ok('台账平铺 stats.max_dc=1 / experience=11（源文件嵌套）',
      Number(monFlat0['stats.max_dc']) === 1 && Number(monFlat0.experience) === 11,
      JSON.stringify({ smax: monFlat0['stats.max_dc'], exp: monFlat0.experience }));
    const put2 = await j('PUT', `/api/assets/${monAsset.id}${q()}`, { data: { ...monFlat0, 'stats.max_dc': 4, experience: 99 } });
    ok('PUT 草稿 stats.max_dc 1→4 且 experience 11→99', put2.status === 200 && put2.success === true, JSON.stringify(put2).slice(0, 200));

    const diff2 = await j('POST', `/api/publish/diff${q()}`, { asset_ids: [monAsset.id], include_prob: false, include_config: false });
    ok('publish/diff 仅涉 monsters.json 且 max_dc / experience 字段级变更',
      (diff2.data.files || []).length === 1 && diff2.data.files[0].path === 'resources/data/original/monsters.json'
      && diff2.data.files[0].changes[0].changes.some((c) => c.field === 'stats.max_dc')
      && diff2.data.files[0].changes[0].changes.some((c) => c.field === 'experience'),
      JSON.stringify(diff2.data).slice(0, 300));

    const pub2 = await j('POST', `/api/publish${q()}`, { asset_ids: [monAsset.id], include_prob: false, include_config: false });
    ok('发布成功且只涉 monsters.json', pub2.status === 200 && pub2.success === true && !!pub2.data.job_id
      && (pub2.data.files || []).length === 1 && pub2.data.files[0].path === 'resources/data/original/monsters.json',
      JSON.stringify(pub2.data && pub2.data.files).slice(0, 200));
    const monAfterPubText = fs.readFileSync(tmpFile('resources/data/original/monsters.json'), 'utf8');
    const monAfterPub = JSON.parse(monAfterPubText.replace(/^\uFEFF/, ''));
    ok('源文件嵌套 stats.max_dc=4 / experience=99 写回（TAB+LF+无尾换行+无 BOM 保持）',
      Number(monAfterPub.monsters['8'].stats.max_dc) === 4 && Number(monAfterPub.monsters['8'].experience) === 99
      && sameFp(detectFingerprint(monAfterPubText), monstersFp),
      JSON.stringify({ m: monAfterPub.monsters['8'].stats.max_dc, fp: describeFingerprint(detectFingerprint(monAfterPubText)) }));

    // 游戏侧反查规则：_ensure_loaded 分组 + _combat_row 嵌套读取
    const dropView = buildMonsterDropView(monAfterPub);
    const row8 = dropView.get('8') || [];
    ok('游戏侧掉落分组反查：怪 8 组 5 行、按 drop_index 升序、字段口径与 _ensure_loaded 一致',
      row8.length === 5 && row8.every((r, i, arr) => i === 0 || Number(arr[i - 1].drop_index) <= Number(r.drop_index))
      && Object.keys(row8[0]).every((k) => DROP_ROW_FIELDS.includes(k))
      && String(row8[0].item_id) === 'original_179',
      JSON.stringify(row8).slice(0, 240));
    ok('游戏侧 _combat_row 嵌套读取：reward_view 的怪 8 stats.max_dc=4（嵌套结构命中）',
      monAfterPub.monsters['8'].stats && Number(monAfterPub.monsters['8'].stats.max_dc) === 4);

    const val2 = validateProject({ id: pid, path: TMP_PROJECT }, db, {});
    const drift2 = val2.issues.filter((i) => i.code === 'drift');
    const drift2Drop = drift2.filter((i) => i.category === 'original_drop');
    const drift2Other = drift2.filter((i) => i.category !== 'original_drop');
    ok('取证 Bug：发布 original_monster 后同文件 407 条 original_drop 全部误报 drift（源文件哈希已变；条目内容并未变）',
      drift2Drop.length === 407 && drift2Drop.every((i) => i.message.includes('源文件哈希已变')),
      `dropDrift=${drift2Drop.length}`);
    ok('对照组：original_item / original_monster 同文件资产 0 误报（漂移仅在 original_drop 分类）',
      drift2Other.length === 0, JSON.stringify(drift2Other.slice(0, 3)));

    const rb2 = await j('POST', `/api/publish/${pub2.data.job_id}/rollback${q()}`, {});
    ok('回滚成功', rb2.status === 200 && rb2.success === true, JSON.stringify(rb2.data || rb2.errors).slice(0, 200));
    const monstersAfterRb = fs.readFileSync(tmpFile('resources/data/original/monsters.json'));
    ok('回滚后 monsters.json 逐字节还原', bufEq(monstersAfterRb, buf0.monsters));
    ok('回滚后校验中心回到 0 问题（回滚路径会同步同文件资产哈希）',
      Number(validateProject({ id: pid, path: TMP_PROJECT }, db, {}).summary.total) === 0,
      JSON.stringify(validateProject({ id: pid, path: TMP_PROJECT }, db, {}).summary));

    // ═══ E3 链路③：original/monsters.json 逐怪掉落组（8#0）═══
    section('E3 original_drop（8#0）→ monsters.json drops 分组写回 → 游戏侧逐怪掉落反查 → 回滚还原');
    const dropList = await j('GET', `/api/assets${q()}&category=original_drop&limit=500`);
    const dropAsset = (dropList.data.items || []).find((a) => String(a.biz_key) === '8#0');
    ok('定位台账资产 original_drop biz_key=8#0', !!dropAsset, JSON.stringify(dropList.data).slice(0, 200));
    const dropDetail = await j('GET', `/api/assets/${dropAsset.id}${q()}`);
    const dropData0 = dropDetail.data.data;
    ok('组内 5 行且含 original_179（chance=10）/ original_1049（chance=10000000）',
      (dropData0.drops || []).length === 5
      && dropData0.drops.some((r) => String(r.item_id) === 'original_179' && Number(r.chance) === 10 && Number(r.drop_index) === 3)
      && dropData0.drops.some((r) => String(r.item_id) === 'original_1049' && Number(r.chance) === 10000000),
      JSON.stringify(dropData0.drops).slice(0, 300));
    const dropsNew = dropData0.drops.map((r) => (String(r.item_id) === 'original_179' && Number(r.drop_index) === 3 ? { ...r, chance: 15 } : r));
    const put3 = await j('PUT', `/api/assets/${dropAsset.id}${q()}`, { data: { ...dropData0, drops: dropsNew } });
    ok('PUT 草稿：drop_index=3 的 original_179 chance 10→15', put3.status === 200 && put3.success === true, JSON.stringify(put3).slice(0, 200));

    const dropsPubBufBefore = fs.readFileSync(tmpFile('resources/data/drops/drops.json'));
    const diff3 = await j('POST', `/api/publish/diff${q()}`, { asset_ids: [dropAsset.id], include_prob: false, include_config: false });
    ok('publish/diff 仅涉 monsters.json（公共表 drops.json 不在逐怪链路）',
      (diff3.data.files || []).length === 1 && diff3.data.files[0].path === 'resources/data/original/monsters.json'
      && diff3.data.files[0].changes[0].changes[0].field === 'drops',
      JSON.stringify(diff3.data).slice(0, 300));

    const pub3 = await j('POST', `/api/publish${q()}`, { asset_ids: [dropAsset.id], include_prob: false, include_config: false });
    ok('发布成功且只涉 monsters.json', pub3.status === 200 && pub3.success === true && !!pub3.data.job_id
      && (pub3.data.files || []).length === 1, JSON.stringify(pub3.data && pub3.data.files).slice(0, 200));
    const monAfterPub3 = JSON.parse(fs.readFileSync(tmpFile('resources/data/original/monsters.json'), 'utf8').replace(/^\uFEFF/, ''));
    const group8After = monAfterPub3.drops.filter((r) => String(r.original_monster_id) === '8' && Number(r.drop_set) === 0);
    const group14After = monAfterPub3.drops.filter((r) => String(r.original_monster_id) === '14' && Number(r.drop_set) === 0);
    const group8Before = JSON.parse(buf0.monsters.toString('utf8').replace(/^\uFEFF/, '')).drops.filter((r) => String(r.original_monster_id) === '8' && Number(r.drop_set) === 0);
    ok('组 8#0：original_179 chance=15 写回，其余行与顺序不动（组内按 drop_index 升序保持）',
      group8After.some((r) => String(r.item_id) === 'original_179' && Number(r.drop_index) === 3 && Number(r.chance) === 15)
      && JSON.stringify(group8After) === JSON.stringify(group8Before.map((r) => (String(r.item_id) === 'original_179' && Number(r.drop_index) === 3 ? { ...r, chance: 15 } : r))),
      JSON.stringify(group8After).slice(0, 240));
    ok('其它掉落组零波及：怪 14 组 9 行逐行不变', group14After.length === 9
      && JSON.stringify(group14After) === JSON.stringify(JSON.parse(buf0.monsters.toString('utf8').replace(/^\uFEFF/, '')).drops.filter((r) => String(r.original_monster_id) === '14' && Number(r.drop_set) === 0)),
      `len=${group14After.length}`);
    ok('公共表 drops.json 未被逐怪发布触碰（字节级一致）',
      bufEq(fs.readFileSync(tmpFile('resources/data/drops/drops.json')), dropsPubBufBefore));
    ok('游戏侧逐怪路径反查：chicken→8（KIND 映射）命中 chance=15 的 original_179',
      Number(kindMap['chicken']) === 8
      && buildMonsterDropView(monAfterPub3).get('8').some((r) => String(r.item_id) === 'original_179' && Number(r.chance) === 15));

    const rb3 = await j('POST', `/api/publish/${pub3.data.job_id}/rollback${q()}`, {});
    ok('回滚成功', rb3.status === 200 && rb3.success === true, JSON.stringify(rb3.data || rb3.errors).slice(0, 200));
    ok('回滚后 monsters.json 逐字节还原', bufEq(fs.readFileSync(tmpFile('resources/data/original/monsters.json')), buf0.monsters));
    const dropDetailRb = await j('GET', `/api/assets/${dropAsset.id}${q()}`);
    ok('回滚后台账组数据还原（chance 回 10）且 diff 无伪差异',
      dropDetailRb.data.data.drops.some((r) => String(r.item_id) === 'original_179' && Number(r.chance) === 10)
      && (await j('POST', `/api/publish/diff${q()}`, { asset_ids: [dropAsset.id], include_prob: false, include_config: false })).data.files.length === 0,
      JSON.stringify(dropDetailRb.data.data.drops).slice(0, 160));

    // ═══ E4 链路④：drops/drops.json 公共表（charge_enemy，未映射 kind 路径）═══
    section('E4 prob_entry → drops.json 公共表 → ls_drop_config/g_drop_table 反查（charge→charge_enemy）→ 回滚还原');
    const tables = await j('GET', `/api/prob-tables${q()}&kind=drop`);
    const charge = (tables.data || []).find((t) => t.table_key === 'charge_enemy');
    ok('公共表 charge_enemy 在台账（roll_count / entry_count 就绪）', !!charge && Number(charge.entry_count) === 9,
      JSON.stringify(tables.data && tables.data.map((t) => `${t.table_key}:${t.entry_count}`)).slice(0, 240));
    const detail = await j('GET', `/api/prob-tables/by-key/charge_enemy${q()}`);
    const goldEntry = (detail.data.entries || []).find((e) => e.target_key === 'gold');
    ok('charge_enemy 含 gold 条目 weight=100', !!goldEntry && Number(goldEntry.weight) === 100, JSON.stringify(detail.data.entries).slice(0, 300));
    const put4 = await j('PUT', `/api/prob-entries/${goldEntry.id}${q()}`, { weight: 130 });
    ok('PUT prob-entry gold weight 100→130（草稿口径）', put4.status === 200 && put4.success === true, JSON.stringify(put4).slice(0, 200));

    const diff4 = await j('POST', `/api/publish/diff${q()}`, { include_config: false });
    const diff4Files = (diff4.data.files || []);
    const diff4Prob = diff4Files.find((f) => f.path === 'resources/data/drops/drops.json');
    ok('publish/diff 涉 drops.json（prob: 变更）且仅此一个 JSON 目标',
      diff4.status === 200 && diff4Files.length === 1 && !!diff4Prob
      && diff4Prob.changes[0].asset_id.startsWith('prob:')
      && JSON.stringify(diff4Prob.changes[0].data.entries.find((e) => e.item_id === 'gold')).includes('130'),
      JSON.stringify(diff4Files).slice(0, 400));

    const monBufBeforeE4 = fs.readFileSync(tmpFile('resources/data/original/monsters.json'));
    const pub4 = await j('POST', `/api/publish${q()}`, { include_config: false });
    ok('发布成功且只涉 drops.json', pub4.status === 200 && pub4.success === true && !!pub4.data.job_id
      && (pub4.data.files || []).length === 1 && pub4.data.files[0].path === 'resources/data/drops/drops.json',
      JSON.stringify(pub4.data && pub4.data.files).slice(0, 200));
    const dropsAfterPubText = fs.readFileSync(tmpFile('resources/data/drops/drops.json'), 'utf8');
    const dropsAfterPub = JSON.parse(dropsAfterPubText.replace(/^\uFEFF/, ''));
    const chargeAfter = dropsAfterPub.entries.find((t) => t.table_id === 'charge_enemy');
    const wolfAfter = dropsAfterPub.entries.find((t) => t.table_id === 'wolf');
    ok('drops.json：charge_enemy 的 gold weight=130 写回；schema_version=1；指纹保持',
      Number(chargeAfter.entries.find((e) => e.item_id === 'gold').weight) === 130
      && dropsAfterPub.schema_version === 1 && sameFp(detectFingerprint(dropsAfterPubText), dropsFp),
      JSON.stringify(chargeAfter.entries).slice(0, 240));
    ok('其它 10 张表零波及（含 wolf 表逐条不变 → wolf=14 走逐怪路径不受公共表影响）',
      dropsAfterPub.entries.filter((t) => t.table_id !== 'charge_enemy').length === 10
      && JSON.stringify(wolfAfter) === JSON.stringify(dropsJson.entries.find((t) => t.table_id === 'wolf'))
      && dropsAfterPub.entries.filter((t) => t.table_id !== 'charge_enemy').every((t) => JSON.stringify(t) === JSON.stringify(dropsJson.entries.find((x) => x.table_id === t.table_id))));
    ok('逐怪侧 monsters.json 未被公共表发布触碰（字节级一致）',
      bufEq(fs.readFileSync(tmpFile('resources/data/original/monsters.json')), monBufBeforeE4));
    ok('游戏侧公共表路径反查：charge（未映射 kind）→ KIND_TO_TABLE.charge_enemy → gold=130 命中；ls_drop_config 字段口径保持',
      chargeAfter.entries.every((e) => 'item_id' in e && 'weight' in e && 'min_qty' in e && 'max_qty' in e)
      && lootGd.includes('"charge": "charge_enemy"')
      && Number(chargeAfter.entries.find((e) => e.item_id === 'gold').weight) === 130);

    const rb4 = await j('POST', `/api/publish/${pub4.data.job_id}/rollback${q()}`, {});
    ok('回滚成功', rb4.status === 200 && rb4.success === true, JSON.stringify(rb4.data || rb4.errors).slice(0, 200));
    ok('回滚后 drops.json 逐字节还原', bufEq(fs.readFileSync(tmpFile('resources/data/drops/drops.json')), buf0.drops));
    const detailRb4 = await j('GET', `/api/prob-tables/by-key/charge_enemy${q()}`);
    ok('回滚后台账 prob_entry weight 还原 100（restoreProbTable）且全量 diff 无伪差异',
      Number((detailRb4.data.entries || []).find((e) => e.target_key === 'gold').weight) === 100
      && (await j('POST', `/api/publish/diff${q()}`, { include_config: false })).data.files.length === 0,
      JSON.stringify({ gold: (detailRb4.data.entries || []).find((e) => e.target_key === 'gold').weight }).slice(0, 160));

    // ═══ E5 链路⑤：skill_descriptions.json（CSV 等价 + 运行时命中仿真 + 只读边界）═══
    section('E5 skill_descriptions.json：CSV↔JSON 双向等价 + 亡灵掌握命中仿真 + 无写回目标');
    const csvText = fs.readFileSync(path.join(GAME, '原版资料库/数据/技能魔法/魔法技能.csv'), 'utf8');
    const csvRows = parseCsvRows(csvText.replace(/^\uFEFF/, ''));
    const header = csvRows[0];
    const nameCol = header.indexOf('Name');
    const descCol = header.indexOf('Description');
    const csvMap = new Map();
    for (const r of csvRows.slice(1)) {
      if (!r || r.length <= Math.max(nameCol, descCol)) continue;
      if (r[nameCol] === '') continue;
      csvMap.set(r[nameCol], r[descCol]);
    }
    const jsonMap = JSON.parse(skillText);
    ok('CSV 145 行 ↔ JSON 145 条（Name/Description 列定位）',
      csvMap.size === 145 && Object.keys(jsonMap).length === 145,
      `csv=${csvMap.size} json=${Object.keys(jsonMap).length}`);
    let both = true;
    for (const [k, v] of csvMap) if (jsonMap[k] !== v) both = false;
    for (const [k, v] of Object.entries(jsonMap)) if (csvMap.get(k) !== v) both = false;
    ok('双向逐条等价（CSV ↔ JSON 含引号内逗号）', both);
    ok('skill_descriptions.json 指纹 SPACE(2)+LF+有尾换行+无 BOM；sha256 记录在案',
      skillFp.indent === 2 && skillFp.eol === 'lf' && skillFp.trailingNewline === true && skillFp.bom === false,
      describeFingerprint(skillFp));
    const itemIdx = buildRuntimeItemIndex(itemsJson0);
    ok('运行时命中仿真（JS 口径，非 Godot 实机）：original_104 亡灵掌握 → JSON 描述含「幽灵」且与 CSV 一致',
      itemIdx.get('original_104') && itemIdx.get('original_104').display_name === '亡灵掌握'
      && typeof jsonMap['亡灵掌握'] === 'string' && jsonMap['亡灵掌握'].includes('幽灵')
      && jsonMap['亡灵掌握'] === csvMap.get('亡灵掌握'),
      JSON.stringify(itemIdx.get('original_104') || {}).slice(0, 160));
    ok('测试全程 skill_descriptions.json 字节级未动（只读链路，无管理台写回目标）',
      bufEq(fs.readFileSync(tmpFile('resources/data/original/skill_descriptions.json')), buf0.skill));

    // ═══ 红线复核：真实游戏仓 / 真实项目库零改动 ═══
    section('Z1 红线复核：真实游戏仓与真实项目库零改动');
    const realAfter = snapshotReal();
    const changedReal = REAL_FILES.filter((rel) => {
      const a = realBefore[rel]; const b = realAfter[rel];
      return a.sha !== b.sha || a.size !== b.size || a.mtimeMs !== b.mtimeMs;
    });
    ok('真实游戏仓 10 个被读文件 sha/size/mtime 全部不变', changedReal.length === 0, JSON.stringify(changedReal));
    const realDbAfter = snapshotRealDb();
    ok('真实项目库 .asset-board/asset-board.db 不存在或 size/mtime 不变',
      (!realDbBefore.exists && !realDbAfter.exists)
      || (realDbBefore.exists && realDbAfter.exists && realDbBefore.size === realDbAfter.size && realDbBefore.mtimeMs === realDbAfter.mtimeMs),
      JSON.stringify({ before: realDbBefore, after: realDbAfter }));
  } catch (e) {
    fail++;
    console.log(`  FAIL 异常中断：${e && e.stack ? e.stack : e}`);
  } finally {
    try { if (db) closeDb(db); } catch { /* noop */ }
    try { srv.kill(); } catch { /* noop */ }
    await sleep(300);
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* noop */ }
    try { fs.rmSync(MOD_TMP, { recursive: true, force: true }); } catch { /* noop */ }
  }

  console.log(`\n===== 结果：通过 ${pass} / 失败 ${fail} =====`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
