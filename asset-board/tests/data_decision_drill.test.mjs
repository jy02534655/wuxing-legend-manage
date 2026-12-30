// tests/data_decision_drill.test.mjs — 会话 BL（AB-PLAN-80 / AB-REQ-84 / A186）：数据缺陷决策清单与临时项目预演
// 端口 5236 临时项目（真实 resources/data 副本 + g_original_monster_table.gd 夹具）；不写真实库/游戏仓、不调用 /api/publish。
// 覆盖：
//   1) 报告/交接/归属与只读锁定静态口径；
//   2) AB-047 完全同参重复签名去重：精确计数、四类运行期路径、前后概率差、去重文本/指纹保持，以及临时项目 97 资产草稿→diff；
//   3) AB-051 在临时项目 npc_town_blacksmith.services 追加 shop 服务→diff（不发布）；
//   4) 真实游戏仓源文件运行前后 sha256+mtime 不变、临时项目无 publish 作业、5280 可达时核对无新增发布作业（不可达如实跳过）、dev-board 6 Bug 状态容错核对。
// 用法：node asset-board/tests/data_decision_drill.test.mjs
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectFingerprint, serializeWithFingerprint, sameFingerprint } from '../server/src/core/formatFingerprint.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const WORKSPACE = path.resolve(ROOT, '..');
const GAME = process.env.BL_GAME_PROJECT || 'E:/游戏/我的传奇';
const PORT = Number(process.env.BL_PORT || 5236);
const BASE = `http://127.0.0.1:${PORT}`;
const LIVE_BASE = (process.env.LIVE_BASE || 'http://127.0.0.1:5280').replace(/\/+$/, '');
const DEVBOARD_BASE = (process.env.DEVBOARD_BASE || 'http://127.0.0.1:5180/api').replace(/\/+$/, '');
const DEV_PROJECT = process.env.DEVBOARD_PROJECT_ID || 'proj_e0d471e8-1093-4c53-b16d-c9a47feca098';
const PLAN_ID = 'plan_a2208bff-8a4f-42bc-bbe1-b5b3ff5ec0f4';
const BO_PLAN = 'plan_f0ba30e1-20a9-43c6-9cf5-ebf453ad949c';
const BN_PLAN = 'plan_0d93f3d2-c8c0-4ebe-b78e-72c900158357';

const REPORT_PATH = path.join(WORKSPACE, 'reports', '数据缺陷决策清单-2026-12-30.md');
const HANDOFF_PATH = path.join(WORKSPACE, 'docs', '交接-P2-BL到C.md');
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-bl-'));
const PROJECT_PATH = path.join(DATA_DIR, 'proj');
const TEMP_MON = path.join(PROJECT_PATH, 'resources', 'data', 'original', 'monsters.json');
const TEMP_NPC = path.join(PROJECT_PATH, 'resources', 'data', 'npcs', 'npcs.json');

const SOURCE_FILES = [
  'original/monsters.json',
  'original/items.json',
  'original/npcs.json',
  'npcs/npcs.json',
  'shops/shops.json',
  'drops/drops.json',
  'quests/quests.json',
];

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const shaBuf = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const shaFile = (p) => shaBuf(fs.readFileSync(p));
const readText = (p) => fs.readFileSync(p, 'utf8');
const readJson = (p) => JSON.parse(readText(p).replace(/^\uFEFF/, ''));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 手写递归复制（与 run_all.mjs / data_quality.test.mjs 同因：fs.cpSync 在本机复制该目录会原生崩溃）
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

function checkFreePort(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.listen(port, '127.0.0.1', () => srv.close(() => resolve(true)));
  });
}

const j = async (method, p, body) => {
  const r = await fetch(BASE + p, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = null;
  try { data = await r.json(); } catch { data = { success: false, raw: await r.text().catch(() => '') }; }
  return { status: r.status, ...data };
};

async function ext(url, method = 'GET', body) {
  try {
    const r = await fetch(url, {
      method,
      headers: { accept: 'application/json', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    let parsed;
    try { parsed = JSON.parse(text); } catch { parsed = { success: false, raw: text }; }
    return { status: r.status, ok: r.ok, body: parsed };
  } catch (e) {
    return { status: 0, ok: false, body: { success: false, error: String((e && e.message) || e) } };
  }
}

function listOfBody(body) {
  if (!body) return [];
  const d = body.data !== undefined ? body.data : body;
  if (Array.isArray(d)) return d;
  if (d && Array.isArray(d.items)) return d.items;
  if (Array.isArray(body.items)) return body.items;
  return [];
}

// ── AB-047 概率模型（与 g_monster_rewards.gd 现行实现一致）──
const RANDOM_MAX = 2147483647;
const EQUIP_MULT = 5;
function pRow(chance, mul = 1) {
  if (!(chance > 0)) return 0;
  let th;
  if (mul === 1) th = Math.floor(RANDOM_MAX / chance);
  else if (mul >= chance) th = RANDOM_MAX - 1;
  else th = Math.floor((RANDOM_MAX / chance) * mul);
  th = Math.min(th, RANDOM_MAX - 1);
  return Math.min(1, (th + 1) / RANDOM_MAX);
}
function avgQty(amount) {
  const a = Math.max(0, amount | 0);
  if (a <= 0) return 1;
  return Math.max(1, Math.floor(a / 2) + (a - 1) / 2);
}
const sigOf = (d) => [d.original_monster_id, d.drop_set, d.original_item_id, d.chance, d.amount, d.enabled === true, d.part_only === true, d.easter_event === true].join('#');

let srv = null;
async function cleanup() {
  if (srv) { try { srv.kill(); } catch { /* noop */ } srv = null; await sleep(200); }
  try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* noop */ }
}

async function main() {
  console.log(`[BL] 数据缺陷决策清单与临时项目预演（端口 ${PORT}，真实源只读）`);

  // ── [A] 交付物与静态口径 ──
  console.log('\n[A] 交付物、报告口径与只读锁定静态核对');
  const portFree = await checkFreePort(PORT);
  ok(`端口 ${PORT} 空闲（占用则按门禁先排队/跳过，不绕过）`, portFree);
  if (!portFree) return;

  ok('reports/数据缺陷决策清单-2026-12-30.md 存在', fs.existsSync(REPORT_PATH));
  ok('docs/交接-P2-BL到C.md 存在', fs.existsSync(HANDOFF_PATH));
  ok('本测试脚本 asset-board/tests/data_decision_drill.test.mjs 存在', fs.existsSync(fileURLToPath(import.meta.url)));
  const report = readText(REPORT_PATH);
  const handoff = readText(HANDOFF_PATH);
  const reportChecks = [
    ['覆盖 AB-047/048/049/050/051/053 六项', ['AB-047', 'AB-048', 'AB-049', 'AB-050', 'AB-051', 'AB-053'].every((k) => report.includes(k))],
    ['AB-047 重复规模 252 组 / 多余 648 行与概率差 167.33698→37.46750 / 172.39698→39.99750', report.includes('252 组 / 多余 648 行') && report.includes('167.33698 → 37.46750') && report.includes('167.39698 → 37.49750') && report.includes('172.39698 → 39.99750')],
    ['AB-047 订正 349#0#1088 当前运行期 0 影响（part_only）', report.includes('349#0#1088') && report.includes('当前运行期 0 影响') && report.includes('part_only')],
    ['明确逐怪掉落与公共 drops.json 不混算（11 表 / 133 条）', report.includes('不混算') && report.includes('drops/drops.json') && report.includes('11 表 / 133 条')],
    ['AB-050 明确 R 层只读锁定且不可经管理台修', report.includes('R 层只读锁定') && report.includes('不可经管理台修') && report.includes('177@77807') && report.includes('31937')],
    ['每项含选项/推荐/决策归属/保留并标注为设计意图/不臆造/指纹/回滚', ['决策归属', '保留并标注为设计意图', '不臆造', '格式指纹', '回滚'].every((s) => report.includes(s))],
    ['AB-051 含 shop_town_blacksmith 与追加服务 JSON 片段', report.includes('shop_town_blacksmith') && report.includes('{"type":"shop","shop_id":"shop_town_blacksmith"}')],
    ['AB-053 列出金币保留与 7 条 image=0', report.includes('image=0') && report.includes('金币') && report.includes('1126') && report.includes('113706')],
    ['AB-049 记录 BO 重算结果 1040/16/1191 与 408 口径', report.includes('1191') && report.includes('1040') && report.includes('408') && report.includes('missing_drop_item_refs')],
    ['并发状态如实记录：BO/BN 与 AB-PLAN-83/AB-PLAN-82', report.includes('BO') && report.includes('BN') && report.includes('AB-PLAN-83') && report.includes('AB-PLAN-82')],
  ];
  for (const [name, cond] of reportChecks) ok(name, cond);
  ok('交接包含 AB-PLAN-80 / AB-REQ-84 / A186 / 计划编号与 BL 红线说明',
    handoff.includes('AB-PLAN-80') && handoff.includes('AB-REQ-84') && handoff.includes('A186') && handoff.includes(PLAN_ID) && handoff.includes('BL') && handoff.includes('test_run'));

  const publisherSrc = readText(path.join(ROOT, 'server', 'src', 'core', 'publisher.js'));
  ok('publisher.js READONLY_BROWSE 含 original_npc / original_dialog_page 且文案只读',
    publisherSrc.includes('READONLY_BROWSE') && /original_npc:/.test(publisherSrc) && /original_dialog_page:/.test(publisherSrc)
    && publisherSrc.includes('本期只读登记，尚未开放发布写回'));
  const ownerDoc = readText(path.join(WORKSPACE, 'docs', '文件权威源归属.md'));
  ok('docs/文件权威源归属.md §2.7 登记 original/npcs.json 只读纳管',
    ownerDoc.includes('resources/data/original/npcs.json') && ownerDoc.includes('本期只读登记，尚未开放发布写回') && ownerDoc.includes('publisher.WRITABLE'));

  const gameRewards = readText(path.join(GAME, 'scripts', 'core', 'g_monster_rewards.gd'));
  ok('游戏仓 roll_drops 逐行独立判定 + 装备 5× + roll_part_only 不看 enabled 且只收 296 的静态证据',
    gameRewards.includes('func roll_drops') && gameRewards.includes('RANDOM_MAX') && gameRewards.includes('rng.randi_range(0, RANDOM_MAX - 1) <= threshold')
    && gameRewards.includes('func roll_part_only')
    && gameRewards.includes('尸体采集不受 enabled 约束') && gameRewards.includes('part_item_id != 296'));
  const gameLoot = readText(path.join(GAME, 'scripts', 'core', 'g_loot_service.gd'));
  ok('DROP-005 公共表只服务未映射原版 ID 的静态证据存在', gameLoot.includes('DROP-005'));
  const shopNpc = readText(path.join(GAME, 'scripts', 'entities', 'ls_shop_npc.gd'));
  const npcBase = readText(path.join(GAME, 'scripts', 'entities', 'ls_npc_base.gd'));
  ok('Demo 商店运行期只读 service_config.shop.shop_id、且需 service_config.has("shop") 才入 shop_npc 组',
    shopNpc.includes('service_config.get("shop", {}).get("shop_id", "")') && npcBase.includes('service_config.has("shop")'));

  // ── [B] 真实源只读基线 + 静态数据复算 ──
  console.log('\n[B] 真实游戏仓只读基线、AB-047/048/049/050/053 复核与 AB-051 定位');
  const beforeSource = {};
  for (const rel of SOURCE_FILES) {
    const p = path.join(GAME, 'resources', 'data', rel);
    const st = fs.statSync(p);
    beforeSource[rel] = { sha: shaFile(p), mtimeMs: st.mtimeMs, size: st.size };
  }
  const monText = readText(path.join(GAME, 'resources', 'data', 'original', 'monsters.json'));
  const monJson = JSON.parse(monText.replace(/^\uFEFF/, ''));
  const itemsText = readText(path.join(GAME, 'resources', 'data', 'original', 'items.json'));
  const itemsJson = JSON.parse(itemsText.replace(/^\uFEFF/, ''));
  const origNpcText = readText(path.join(GAME, 'resources', 'data', 'original', 'npcs.json'));
  const origNpcJson = JSON.parse(origNpcText.replace(/^\uFEFF/, ''));
  const demoNpcText = readText(path.join(GAME, 'resources', 'data', 'npcs', 'npcs.json'));
  const demoNpcJson = JSON.parse(demoNpcText.replace(/^\uFEFF/, ''));

  ok('original/monsters.json 指纹 TAB/LF/无尾换行/无 BOM', sameFingerprint(detectFingerprint(monText), { indent: '\t', eol: '\n', trailingNewline: false, bom: false }), JSON.stringify(detectFingerprint(monText)));
  ok('original/items.json 指纹 2sp/LF/无尾换行/无 BOM', sameFingerprint(detectFingerprint(itemsText), { indent: '  ', eol: '\n', trailingNewline: false, bom: false }), JSON.stringify(detectFingerprint(itemsText)));
  ok('original/npcs.json 指纹 2sp/LF/无尾换行/无 BOM', sameFingerprint(detectFingerprint(origNpcText), { indent: '  ', eol: '\n', trailingNewline: false, bom: false }), JSON.stringify(detectFingerprint(origNpcText)));
  ok('npcs/npcs.json 指纹 2sp/LF/尾换行/无 BOM', sameFingerprint(detectFingerprint(demoNpcText), { indent: '  ', eol: '\n', trailingNewline: true, bom: false }), JSON.stringify(detectFingerprint(demoNpcText)));

  // AB-047 静态复算
  const monLines = monText.split('\n');
  const dropLine = {};
  for (let i = 0; i < monLines.length; i++) {
    const mm = monLines[i].match(/^\t\t\t"drop_index": (\d+),$/);
    if (mm && dropLine[mm[1]] === undefined) dropLine[mm[1]] = i + 1;
  }
  const groups = new Map();
  for (const d of monJson.drops) {
    const s = sigOf(d);
    if (!groups.has(s)) groups.set(s, []);
    groups.get(s).push(d);
  }
  const dupGroups = [...groups.entries()].filter(([, rows]) => rows.length >= 2);
  const dupExcess = dupGroups.reduce((n, [, rows]) => n + rows.length - 1, 0);
  const degDist = {};
  for (const [, rows] of dupGroups) degDist[rows.length] = (degDist[rows.length] || 0) + 1;
  ok('AB-047 完全同参重复 252 组 / 多余 648 行，重复度分布 {2:166,3:38,4:1,5:9,8:2,9:8,10:27,47:1}',
    dupGroups.length === 252 && dupExcess === 648 && eq(degDist, { 2: 166, 3: 38, 4: 1, 5: 9, 8: 2, 9: 8, 10: 27, 47: 1 }),
    JSON.stringify(degDist));

  const itemMap = itemsJson.items || {};
  const sums = {
    normal: { g: 0, ex: 0, bh: 0, ah: 0, bq: 0, aq: 0 },
    disabled296: { g: 0, ex: 0, bh: 0, ah: 0, bq: 0, aq: 0 },
    partOther: { g: 0, ex: 0 },
    disabledOther: { g: 0, ex: 0 },
    equip: { g: 0, ex: 0, bh: 0, ah: 0, bq: 0, aq: 0 },
  };
  const dupAssetKeys = new Set();
  const normalAssetKeys = new Set();
  const activeAssetKeys = new Set();
  const chance4ByN = {};
  for (const [s, rows] of dupGroups) {
    const r = rows[0];
    const n = rows.length;
    const excess = n - 1;
    const key = `${r.original_monster_id}#${r.drop_set}`;
    dupAssetKeys.add(key);
    const item = itemMap[String(r.original_item_id)] || {};
    const isEquip = String(item.equip_slot ?? '') !== '';
    const p = pRow(r.chance);
    const pm = isEquip ? pRow(r.chance, EQUIP_MULT) : p;
    const q = avgQty(r.amount);
    if (r.enabled !== false && r.part_only !== true && r.chance > 0) {
      sums.normal.g++; sums.normal.ex += excess;
      sums.normal.bh += n * p; sums.normal.ah += p;
      sums.normal.bq += n * p * q; sums.normal.aq += p * q;
      normalAssetKeys.add(key); activeAssetKeys.add(key);
      if (isEquip) {
        sums.equip.g++; sums.equip.ex += excess;
        sums.equip.bh += n * pm; sums.equip.ah += pm;
        sums.equip.bq += n * pm * q; sums.equip.aq += pm * q;
      }
      if (r.chance === 4) chance4ByN[n] = (chance4ByN[n] || 0) + 1;
    } else if (r.part_only === true && r.original_item_id === 296) {
      sums.disabled296.g++; sums.disabled296.ex += excess;
      sums.disabled296.bh += n * p; sums.disabled296.ah += p;
      sums.disabled296.bq += n * p * q; sums.disabled296.aq += p * q;
      activeAssetKeys.add(key);
    } else if (r.part_only === true) {
      sums.partOther.g++; sums.partOther.ex += excess;
    } else if (r.enabled === false) {
      sums.disabledOther.g++; sums.disabledOther.ex += excess;
    }
    // keep TS referencable
    void s;
  }
  ok('AB-047 四类路径：普通击杀 213/564、296 尸采 3/3、未来 part 33/78、禁用其他 3/3（合计 252/648）',
    sums.normal.g === 213 && sums.normal.ex === 564 && sums.disabled296.g === 3 && sums.disabled296.ex === 3
    && sums.partOther.g === 33 && sums.partOther.ex === 78 && sums.disabledOther.g === 3 && sums.disabledOther.ex === 3,
    JSON.stringify(sums));
  ok('AB-047 受影响资产 97；普通生效 95；当前生效并集 96（仅 349#0 无当前生效重复）',
    dupAssetKeys.size === 97 && normalAssetKeys.size === 95 && activeAssetKeys.size === 96
    && !activeAssetKeys.has('349#0') && dupAssetKeys.has('349#0'), JSON.stringify({ all: dupAssetKeys.size, normal: normalAssetKeys.size, active: activeAssetKeys.size }));
  ok('AB-047 装备 8 组（5× 倍率）期望命中 0.348627→0.174314',
    sums.equip.g === 8 && sums.equip.ex === 8 && Math.abs(sums.equip.bh - 0.3486274547635706) < 1e-9 && Math.abs(sums.equip.ah - 0.1743137273817853) < 1e-9,
    JSON.stringify(sums.equip));
  const curBeforeHit = sums.normal.bh + sums.disabled296.bh;
  const curAfterHit = sums.normal.ah + sums.disabled296.ah;
  const curBeforeQty = sums.normal.bq + sums.disabled296.bq;
  const curAfterQty = sums.normal.aq + sums.disabled296.aq;
  ok('AB-047 普通击杀期望 命中 167.33698→37.46750 / 数量 172.33698→39.96750',
    Math.abs(sums.normal.bh - 167.33698356912328) < 1e-6 && Math.abs(sums.normal.ah - 37.46750361401001) < 1e-6
    && Math.abs(sums.normal.bq - 172.33698356912328) < 1e-6 && Math.abs(sums.normal.aq - 39.96750361401) < 1e-6,
    JSON.stringify({ bh: sums.normal.bh, ah: sums.normal.ah, bq: sums.normal.bq, aq: sums.normal.aq }));
  ok('AB-047 当前生效（普通 + 296 尸采）期望 命中 167.39698→37.49750 / 数量 172.39698→39.99750',
    Math.abs(curBeforeHit - 167.396983571) < 1e-4 && Math.abs(curAfterHit - 37.497503615) < 1e-4
    && Math.abs(curBeforeQty - 172.396983571) < 1e-4 && Math.abs(curAfterQty - 39.997503615) < 1e-4,
    JSON.stringify({ curBeforeHit, curAfterHit, curBeforeQty, curAfterQty }));
  const g30 = dupGroups.find(([s]) => s.startsWith('30#0#153#'));
  const p30 = g30 ? pRow(g30[1][0].chance) : 0;
  const q30 = g30 ? avgQty(g30[1][0].amount) : 0;
  ok('AB-047 代表组 30#0#153 n=10：P(≥1) 94.3686%→25%，期望数量 2.50→0.25',
    g30 && g30[1].length === 10 && Math.abs((1 - Math.pow(1 - p30, 10)) * 100 - 94.3686) < 1e-4
    && Math.abs(10 * p30 * q30 - 2.5) < 1e-6 && Math.abs(p30 * q30 - 0.25) < 1e-6,
    JSON.stringify({ p: p30, beforeP: 1 - Math.pow(1 - p30, 10), q: q30 }));
  ok('AB-047 chance=4 分布：n=10 共 27 组 / n=9 共 8 组 / n=5 共 4 组 / n=2 共 11 组',
    eq(chance4ByN, { 2: 11, 5: 4, 9: 8, 10: 27 }), JSON.stringify(chance4ByN));
  const g349 = dupGroups.find(([s]) => s.startsWith('349#0#1088#'));
  const g349rows = g349 ? g349[1] : [];
  const p349CurrentActive = g349rows.some((r) => (r.enabled !== false && r.part_only !== true && r.chance > 0) || (r.part_only === true && r.original_item_id === 296));
  ok('AB-047 349#0#1088 part_only n=47：当前运行期 0 影响；未来 part 接入期望数量 1128→24',
    g349 && g349rows.length === 47 && g349rows[0].part_only === true && g349rows[0].enabled === true && g349rows[0].chance === 1
    && g349rows[0].amount === 25 && g349rows[0].original_item_id === 1088 && !p349CurrentActive
    && 47 * avgQty(25) === 1128 && avgQty(25) === 24, JSON.stringify({ n: g349 && g349rows.length, active: p349CurrentActive }));

  // AB-047 总计去重模拟
  const keepBySig = new Set();
  const sortedDrops = [...monJson.drops].sort((a, b) => a.drop_index - b.drop_index);
  const seenSig = new Set();
  for (const d of sortedDrops) {
    const s = sigOf(d);
    if (!seenSig.has(s)) { seenSig.add(s); keepBySig.add(d.drop_index); }
  }
  const removedBlocks = monJson.drops.filter((d) => !keepBySig.has(d.drop_index));
  const removedLineSet = new Set();
  for (const d of removedBlocks) {
    const ln = dropLine[String(d.drop_index)];
    if (!ln) continue;
    for (let k = ln - 2; k <= ln + 11; k++) removedLineSet.add(k);
  }
  const keptLines = monLines.filter((_, i) => !removedLineSet.has(i + 1));
  const keptText = keptLines.join('\n');
  const keptJson = JSON.parse(keptText);
  const keptFp = detectFingerprint(keptText);
  const origMonFp = detectFingerprint(monText);
  ok('AB-047 去重保留 14,106 行 / 删 648 块 / 9,072 行；268,331→259,259 行；5,641,444→5,445,157 字节',
    keepBySig.size === 14106 && removedBlocks.length === 648 && removedLineSet.size === 9072
    && keptLines.length === 259259 && Buffer.byteLength(keptText) === 5445157,
    JSON.stringify({ keep: keepBySig.size, blocks: removedBlocks.length, lines: removedLineSet.size, newLines: keptLines.length, bytes: Buffer.byteLength(keptText) }));
  const keptSigs = new Set(keptJson.drops.map(sigOf));
  ok('AB-047 去重后 drops=14,106 且签名唯一；指纹保持 TAB/LF/无尾换行/无 BOM；按指纹序列化与原文本一致',
    keptJson.drops.length === 14106 && keptSigs.size === 14106 && sameFingerprint(keptFp, { indent: '\t', eol: '\n', trailingNewline: false, bom: false })
    && sameFingerprint(keptFp, origMonFp) && serializeWithFingerprint(keptJson, keptFp) === keptText);

  // AB-048
  const stFields = ['ac_max', 'ac_min', 'accuracy', 'agility', 'luck', 'mac_max', 'mac_min', 'max_dc', 'max_health', 'max_mc', 'max_sc', 'min_dc', 'min_mc', 'min_sc'];
  const dropMonIds = new Set(monJson.drops.map((d) => String(d.original_monster_id)));
  let zeroHp = 0, zeroStats = 0, levelZero = 0, noDrops = 0, noImage = 0;
  for (const mo of Object.values(monJson.monsters)) {
    const st = mo.stats || {};
    if (!(Number(st.max_health) > 0)) zeroHp++;
    if (stFields.every((f) => Number(st[f] || 0) === 0)) zeroStats++;
    if (Number(mo.level) === 0) levelZero++;
    if (!dropMonIds.has(String(mo.original_monster_id))) noDrops++;
    if (Number(mo.image) === 0) noImage++;
  }
  ok('AB-048 复核：max_health<=0 16 / 全零属性 14 / level=0 10 / 无逐怪掉落 30 / image=0 272（怪物 410）',
    Object.keys(monJson.monsters).length === 410 && zeroHp === 16 && zeroStats === 14 && levelZero === 10 && noDrops === 30 && noImage === 272,
    JSON.stringify({ zeroHp, zeroStats, levelZero, noDrops, noImage }));

  // AB-049 meta 现行状态
  const meta = monJson.meta || {};
  const dropItemIds = new Set(monJson.drops.map((d) => d.original_item_id));
  const missingRefs = Array.isArray(meta.missing_drop_item_refs) ? meta.missing_drop_item_refs : [];
  ok('AB-049 meta 现行重算值：part_only 1040 / missing_health 16 / missing_drop_item_refs 1191 且全为 drops 引用 / without_stats 9',
    meta.part_only_drop_rows === 1040 && Array.isArray(meta.monsters_missing_health) && meta.monsters_missing_health.length === 16
    && missingRefs.length === 1191 && missingRefs.every((id) => dropItemIds.has(id)) && missingRefs.length === dropItemIds.size
    && Array.isArray(meta.monsters_without_stats) && meta.monsters_without_stats.length === 9,
    JSON.stringify({ partOnly: meta.part_only_drop_rows, missingHealth: meta.monsters_missing_health && meta.monsters_missing_health.length, refs: missingRefs.length, dropItems: dropItemIds.size }));
  ok('AB-049 未引用道具口径 408 = 1599 - 1191（独立于 missing_drop_item_refs）', Object.keys(itemMap).length === 1599 && 1599 - 1191 === 408);

  // AB-050 原版 NPC 链
  const pages = origNpcJson.pages || {};
  const npcMap = origNpcJson.npcs || {};
  const pageIds = new Set(Object.keys(pages));
  const noEntryIds = Object.values(npcMap).filter((n) => !n || !n.entry_page).map((n) => String(n.original_npc_id)).sort((a, b) => Number(a) - Number(b));
  const reach = new Set();
  const queue = [];
  for (const n of Object.values(npcMap)) {
    if (!n || !n.entry_page) continue;
    const s = String(n.entry_page);
    if (pageIds.has(s) && !reach.has(s)) { reach.add(s); queue.push(s); }
  }
  for (let i = 0; i < queue.length; i++) {
    const p = pages[queue[i]] || {};
    const next = [];
    for (const b of p.buttons || []) {
      const d = b && b.destination_page !== undefined ? String(b.destination_page) : '';
      if (d && d !== '0' && pageIds.has(d)) next.push(d);
    }
    const sp = String(p.success_page || 0);
    if (sp && sp !== '0' && pageIds.has(sp)) next.push(sp);
    for (const d of next) if (!reach.has(d)) { reach.add(d); queue.push(d); }
  }
  ok('AB-050 静态复核：170 NPC / 1006 页；无 entry_page 3 个（177/179/180）；可达 847 / 不可达 159',
    Object.keys(npcMap).length === 170 && pageIds.size === 1006 && eq(noEntryIds, ['177', '179', '180']) && reach.size === 847 && pageIds.size - reach.size === 159,
    JSON.stringify({ npcs: Object.keys(npcMap).length, pages: pageIds.size, noEntryIds, reach: reach.size }));

  // AB-053
  const zeroImageIds = Object.entries(itemMap).filter(([, it]) => Number(it.image) === 0).map(([id]) => id).sort((a, b) => Number(a) - Number(b));
  ok('AB-053 复核：原版道具 1599 条，image=0 共 7 条（1/294/588/933/1098/1099/1126）',
    Object.keys(itemMap).length === 1599 && eq(zeroImageIds, ['1', '294', '588', '933', '1098', '1099', '1126']), JSON.stringify(zeroImageIds));

  // AB-051 静态定位
  const shopsText = readText(path.join(GAME, 'resources', 'data', 'shops', 'shops.json'));
  const shopsJson = JSON.parse(shopsText.replace(/^\uFEFF/, ''));
  const shopEntries = Array.isArray(shopsJson.entries) ? shopsJson.entries : [];
  const blacksmithShop = shopEntries.find((s) => s.shop_id === 'shop_town_blacksmith');
  const demoNpcEntries = Array.isArray(demoNpcJson.entries) ? demoNpcJson.entries : [];
  const blacksmithNpc = demoNpcEntries.find((n) => n.npc_id === 'npc_town_blacksmith');
  const shopLine = shopsText.split(/\r?\n/).findIndex((l) => l.includes('"shop_id": "shop_town_blacksmith"')) + 1;
  const npcLine = demoNpcText.split('\n').findIndex((l) => l.includes('"npc_id": "npc_town_blacksmith"')) + 1;
  ok('AB-051 静态定位：shops.json:131 shop_town_blacksmith（2 库存 + daily_limit health_potion_small=3）、npcs.json:310 铁匠 services 仅 repair/enhance',
    shopLine === 131 && npcLine === 310 && !!blacksmithShop && blacksmithShop.npc_id === 'npc_town_blacksmith'
    && eq(blacksmithShop.stock_template, ['health_potion_small', 'iron_sword']) && blacksmithShop.daily_limit && blacksmithShop.daily_limit.health_potion_small === 3
    && !!blacksmithNpc && Array.isArray(blacksmithNpc.services) && blacksmithNpc.services.map((s) => s.type).join(',') === 'repair,enhance'
    && !blacksmithNpc.services.some((s) => s.type === 'shop'),
    JSON.stringify({ shopLine, npcLine, stock: blacksmithShop && blacksmithShop.stock_template, services: blacksmithNpc && blacksmithNpc.services }));
  ok('shops/shops.json 指纹 2sp/CRLF/尾换行/无 BOM（AB-051 报告口径）',
    sameFingerprint(detectFingerprint(shopsText), { indent: '  ', eol: '\r\n', trailingNewline: true, bom: false }), JSON.stringify(detectFingerprint(shopsText)));

  // ── [C] 临时项目：导入 + 两步发布草稿→diff 预演 ──
  console.log('\n[C] 5236 临时项目副本导入与草稿→diff 预演（不调用 /api/publish）');
  copyTree(path.join(GAME, 'resources', 'data'), path.join(PROJECT_PATH, 'resources', 'data'));
  fs.mkdirSync(path.join(PROJECT_PATH, 'scripts', 'core'), { recursive: true });
  fs.copyFileSync(path.join(GAME, 'scripts', 'core', 'g_original_monster_table.gd'), path.join(PROJECT_PATH, 'scripts', 'core', 'g_original_monster_table.gd'));
  const tempBefore = {
    monsters: shaFile(TEMP_MON),
    npcs: shaFile(TEMP_NPC),
    shops: shaFile(path.join(PROJECT_PATH, 'resources', 'data', 'shops', 'shops.json')),
  };
  ok('临时副本关键源文件与真实基线 sha256 一致',
    tempBefore.monsters === beforeSource['original/monsters.json'].sha && tempBefore.npcs === beforeSource['npcs/npcs.json'].sha && tempBefore.shops === beforeSource['shops/shops.json'].sha);

  // 部分调度器会给子进程精简环境，Windows 上 Node 启动 CSPRNG/OpenSSL 需要 SystemRoot、用户目录等基础变量，缺失时补齐
  const WIN_ROOT = process.env.SystemRoot || process.env.WINDIR || process.env.windir || 'C:\\Windows';
  const WIN_DRIVE = WIN_ROOT.slice(0, 2);
  const HOME_DIR = process.env.USERPROFILE || os.homedir();
  const HOME_DRIVE = path.parse(HOME_DIR).root.replace(/[\\/]+$/, '') || WIN_DRIVE;
  const HOME_PATH = HOME_DIR.slice(HOME_DRIVE.length) || '\\';
  const PROGRAM_DATA = process.env.ProgramData || process.env.ALLUSERSPROFILE || path.join(`${WIN_DRIVE}\\`, 'ProgramData');
  const childEnv = {
    ...process.env,
    SystemRoot: process.env.SystemRoot || WIN_ROOT,
    windir: process.env.windir || WIN_ROOT,
    SystemDrive: process.env.SystemDrive || WIN_DRIVE,
    ComSpec: process.env.ComSpec || path.join(WIN_ROOT, 'System32', 'cmd.exe'),
    PATHEXT: process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD',
    PATH: process.env.PATH || process.env.Path || [path.join(WIN_ROOT, 'System32'), WIN_ROOT].join(';'),
    TEMP: process.env.TEMP || process.env.TMP || os.tmpdir(),
    TMP: process.env.TMP || process.env.TEMP || os.tmpdir(),
    USERPROFILE: process.env.USERPROFILE || HOME_DIR,
    HOMEDRIVE: process.env.HOMEDRIVE || HOME_DRIVE,
    HOMEPATH: process.env.HOMEPATH || HOME_PATH,
    APPDATA: process.env.APPDATA || path.join(HOME_DIR, 'AppData', 'Roaming'),
    LOCALAPPDATA: process.env.LOCALAPPDATA || path.join(HOME_DIR, 'AppData', 'Local'),
    ProgramData: PROGRAM_DATA,
    ALLUSERSPROFILE: process.env.ALLUSERSPROFILE || PROGRAM_DATA,
    PUBLIC: process.env.PUBLIC || path.join(`${WIN_DRIVE}\\`, 'Users', 'Public'),
    PORT: String(PORT),
    ASSETBOARD_DATA_DIR: DATA_DIR,
    ASSETBOARD_SAVE_DIR: path.join(DATA_DIR, 'saves'),
  };
  srv = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(ROOT, 'server'),
    env: childEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let srvLog = '';
  let srvExited = false;
  srv.on('exit', () => { srvExited = true; });
  srv.stdout.on('data', (d) => { srvLog += d; });
  srv.stderr.on('data', (d) => { srvLog += d; });
  let health = null;
  for (let i = 0; i < 40; i++) {
    if (srvExited) break;
    try { health = await j('GET', '/api/health'); break; } catch { await sleep(250); }
  }
  ok('5236 临时服务启动成功', !!health && health.success === true, srvLog.slice(0, 300));
  if (!health) throw new Error('5236 服务未启动：' + srvLog.slice(0, 300));

  const reg = await j('POST', '/api/projects', { name: 'BL 决策预演临时项目', path: PROJECT_PATH });
  ok('临时项目登记成功', reg.success === true && reg.data && reg.data.id, JSON.stringify(reg).slice(0, 200));
  const pid = reg.data.id;
  const imp = await j('POST', `/api/projects/${pid}/import`, {});
  ok('真实源副本全分类导入成功且 errors 为空', imp.success === true && Array.isArray(imp.data && imp.data.errors) && imp.data.errors.length === 0, JSON.stringify(imp).slice(0, 300));

  const countOf = async (category) => {
    const r = await j('GET', `/api/assets?category=${category}&page=1&limit=100000&project=${pid}`);
    const d = r.data || {};
    return d.total !== undefined ? d.total : (d.items ? d.items.length : -1);
  };
  const counts = {
    quest: await countOf('quest'), npc: await countOf('npc'), shop: await countOf('shop'), item: await countOf('item'),
    original_item: await countOf('original_item'), original_monster: await countOf('original_monster'), original_drop: await countOf('original_drop'),
    equip_set: await countOf('equip_set'), original_npc: await countOf('original_npc'), original_dialog_page: await countOf('original_dialog_page'),
  };
  ok('导入计数：quest 78 / npc 47 / shop 8 / item 297；original_item 1599 / original_monster 410 / original_drop 407 / equip_set 144；original_npc 170 / original_dialog_page 1006',
    eq(counts, { quest: 78, npc: 47, shop: 8, item: 297, original_item: 1599, original_monster: 410, original_drop: 407, equip_set: 144, original_npc: 170, original_dialog_page: 1006 }),
    JSON.stringify(counts));

  // listPublishJobs 返回 publish_job 全部行（导入作业 type=import 也会记录），只统计真正 publish 作业
  const jobsOf = async () => listOfBody((await j('GET', `/api/publish/jobs?project=${pid}`))).filter((x) => x && x.type === 'publish');
  ok('临时项目初始无发布作业（publish；导入作业不计）', (await jobsOf()).length === 0);

  // ── [D] AB-047 临时项目：97 个 original_drop 资产签名去重草稿 → diff ──
  console.log('\n[D] AB-047 临时项目签名去重草稿→diff（97 资产，不发布）');
  const dropList = await j('GET', `/api/assets?category=original_drop&project=${pid}&limit=100000`);
  const dropItems = (dropList.data && dropList.data.items) || [];
  ok('临时项目 original_drop 资产列表共 407 个', dropItems.length === 407);
  const dropIdByKey = new Map(dropItems.map((a) => [a.biz_key, a.id]));
  const missingKeys = [...dupAssetKeys].filter((k) => !dropIdByKey.has(k));
  ok('97 个受影响 original_drop 资产（monster#drop_set）全部可在临时项目定位', missingKeys.length === 0, JSON.stringify(missingKeys.slice(0, 5)));

  const putFails = [];
  const updatedIds = [];
  for (const key of [...dupAssetKeys].sort()) {
    const id = dropIdByKey.get(key);
    if (!id) continue;
    const det = await j('GET', `/api/assets/${id}?project=${pid}`);
    const d = det.data && det.data.data;
    if (!d || !Array.isArray(d.drops)) { putFails.push(`${key}:no-data`); continue; }
    const minBySig = new Map();
    for (const row of d.drops) {
      const s = sigOf(row);
      const cur = minBySig.get(s);
      if (cur === undefined || row.drop_index < cur) minBySig.set(s, row.drop_index);
    }
    const newDrops = d.drops.filter((row) => minBySig.get(sigOf(row)) === row.drop_index);
    if (newDrops.length === d.drops.length) { putFails.push(`${key}:unchanged`); continue; }
    const put = await j('PUT', `/api/assets/${id}?project=${pid}`, { data: { ...d, drops: newDrops } });
    if (put.success !== true) { putFails.push(`${key}:${JSON.stringify(put).slice(0, 160)}`); continue; }
    updatedIds.push(id);
  }
  ok('97 个受影响 original_drop 资产签名去重草稿 PUT 全部成功（仅写临时库，未写源文件）', putFails.length === 0 && updatedIds.length === 97, JSON.stringify(putFails.slice(0, 3)));

  const dropDiff = await j('POST', `/api/publish/diff?project=${pid}`, { asset_ids: updatedIds, include_prob: false, include_config: false });
  const dd = dropDiff.data || {};
  const dFiles = dd.files || [];
  const dFile = dFiles[0];
  ok('AB-047 diff 仅命中 resources/data/original/monsters.json',
    dropDiff.status === 200 && dropDiff.success === true && dFiles.length === 1 && dFile && dFile.path === 'resources/data/original/monsters.json',
    JSON.stringify({ status: dropDiff.status, files: dFiles.map((x) => x.path) }));
  ok('AB-047 diff 指纹保持 TAB/LF/无尾换行/无 BOM',
    !!dFile && sameFingerprint(dFile.fingerprint, { indent: '\t', eol: '\n', trailingNewline: false, bom: false }), JSON.stringify(dFile && dFile.fingerprint));
  const dChanges = (dFile && dFile.changes) || [];
  ok('AB-047 diff 覆盖 97 资产 / total_changes=97 / total_assets=97 / removed_in_source=0 / blocked=0',
    dChanges.length === 97 && dd.total_changes === 97 && dd.total_assets === 97
    && Array.isArray(dd.removed_in_source) && dd.removed_in_source.length === 0 && Array.isArray(dd.blocked) && dd.blocked.length === 0,
    JSON.stringify({ changes: dChanges.length, total_changes: dd.total_changes, total_assets: dd.total_assets, removed: (dd.removed_in_source || []).length, blocked: (dd.blocked || []).length }));
  let dropOldRows = 0, dropNewRows = 0, dropBad = 0, dropDupAfter = 0;
  for (const ch of dChanges) {
    const inner = Array.isArray(ch.changes) ? ch.changes[0] : null;
    if (!inner || inner.field !== 'drops' || !Array.isArray(inner.old) || !Array.isArray(inner.new)) { dropBad++; continue; }
    if (inner.old.length <= inner.new.length) dropBad++;
    dropOldRows += inner.old.length;
    dropNewRows += inner.new.length;
    const newSigs = inner.new.map(sigOf);
    if (new Set(newSigs).size !== newSigs.length) dropDupAfter++;
  }
  ok('AB-047 diff 每个变更资产 drops 只减不增，合计减少 648 行且去重后签名唯一',
    dropBad === 0 && dropDupAfter === 0 && dropOldRows - dropNewRows === 648,
    JSON.stringify({ dropBad, dropDupAfter, dropOldRows, dropNewRows, delta: dropOldRows - dropNewRows }));
  ok('AB-047 预演后临时源 monsters.json 字节未变（未发布）；临时项目仍无发布作业',
    shaFile(TEMP_MON) === tempBefore.monsters && (await jobsOf()).length === 0, JSON.stringify({ hash: shaFile(TEMP_MON) === tempBefore.monsters }));

  // ── [E] AB-051 临时项目：追加 shop 服务草稿 → diff ──
  console.log('\n[E] AB-051 临时项目 npc 追加 shop 服务草稿→diff（不发布）');
  const npcList = await j('GET', `/api/assets?category=npc&project=${pid}&limit=1000`);
  const npcItems = (npcList.data && npcList.data.items) || [];
  const npcAsset = npcItems.find((a) => a.biz_key === 'npc_town_blacksmith');
  ok('临时项目定位 npc 资产 npc_town_blacksmith', !!npcAsset, `npc assets=${npcItems.length}`);
  const npcDet = await j('GET', `/api/assets/${npcAsset.id}?project=${pid}`);
  const npcData = npcDet.data && npcDet.data.data;
  ok('临时项目 npc_town_blacksmith 原 services 仅 repair/enhance（无 shop 服务）',
    Array.isArray(npcData && npcData.services) && npcData.services.length === 2
    && npcData.services.map((s) => s.type).join(',') === 'repair,enhance' && !npcData.services.some((s) => s.type === 'shop'),
    JSON.stringify(npcData && npcData.services));
  const newServices = [...npcData.services, { type: 'shop', shop_id: 'shop_town_blacksmith' }];
  const npcPut = await j('PUT', `/api/assets/${npcAsset.id}?project=${pid}`, { data: { ...npcData, services: newServices } });
  ok('临时项目 npc 草稿追加 {"type":"shop","shop_id":"shop_town_blacksmith"} PUT 成功（仅临时库）', npcPut.success === true, JSON.stringify(npcPut).slice(0, 200));
  const npcDiff = await j('POST', `/api/publish/diff?project=${pid}`, { asset_ids: [npcAsset.id], include_prob: false, include_config: false });
  const nd = npcDiff.data || {};
  const nFiles = nd.files || [];
  const nFile = nFiles[0];
  ok('AB-051 diff 仅命中 resources/data/npcs/npcs.json',
    npcDiff.status === 200 && npcDiff.success === true && nFiles.length === 1 && nFile && nFile.path === 'resources/data/npcs/npcs.json',
    JSON.stringify({ status: npcDiff.status, files: nFiles.map((x) => x.path) }));
  ok('AB-051 diff 指纹保持 2sp/LF/尾换行/无 BOM',
    !!nFile && sameFingerprint(nFile.fingerprint, { indent: '  ', eol: '\n', trailingNewline: true, bom: false }), JSON.stringify(nFile && nFile.fingerprint));
  const svcChanges = (nFile && nFile.changes ? nFile.changes.flatMap((c) => c.changes || []) : []).filter((x) => x.field === 'services');
  const svcChange = svcChanges[0];
  ok('AB-051 diff 含 services：旧 2 项 repair/enhance → 新 3 项且末尾追加 shop/shop_town_blacksmith；removed_in_source=0 / blocked=0',
    svcChanges.length === 1 && !!svcChange && Array.isArray(svcChange.old) && Array.isArray(svcChange.new)
    && svcChange.old.length === 2 && svcChange.new.length === 3
    && svcChange.old.map((x) => x.type).join(',') === 'repair,enhance'
    && svcChange.new.map((x) => x.type).join(',') === 'repair,enhance,shop'
    && svcChange.new[2].shop_id === 'shop_town_blacksmith'
    && Array.isArray(nd.removed_in_source) && nd.removed_in_source.length === 0 && Array.isArray(nd.blocked) && nd.blocked.length === 0,
    JSON.stringify({ svc: svcChange && { old: svcChange.old.map((x) => x.type), new: svcChange.new.map((x) => x.type), last: svcChange.new[svcChange.new.length - 1] } }));
  ok('AB-051 预演后临时源 npcs/npcs.json 与 shops/shops.json 字节未变（未发布）；临时项目仍无发布作业',
    shaFile(TEMP_NPC) === tempBefore.npcs && shaFile(path.join(PROJECT_PATH, 'resources', 'data', 'shops', 'shops.json')) === tempBefore.shops && (await jobsOf()).length === 0);

  // ── [F] 只读保护 + dev-board 台账 ──
  console.log('\n[F] 只读保护、5280 无新增发布作业、dev-board 6 Bug 状态');
  const afterSource = {};
  for (const rel of SOURCE_FILES) {
    const p = path.join(GAME, 'resources', 'data', rel);
    const st = fs.statSync(p);
    afterSource[rel] = { sha: shaFile(p), mtimeMs: st.mtimeMs, size: st.size };
  }
  const changedSources = SOURCE_FILES.filter((rel) => !eq(beforeSource[rel], afterSource[rel]));
  ok('真实游戏仓 7 个关键源文件运行前后 sha256 + mtime + size 完全一致（未改源）', changedSources.length === 0, JSON.stringify(changedSources));

  const liveProjResp = await ext(`${LIVE_BASE}/api/projects`);
  const liveProjects = listOfBody(liveProjResp.body);
  const liveProj = liveProjects.find((p) => p.name === '我的传奇') || liveProjects[0];
  const livePid = liveProj && liveProj.id;
  const liveJobsBefore = livePid ? listOfBody((await ext(`${LIVE_BASE}/api/publish/jobs?project=${encodeURIComponent(livePid)}`)).body) : [];
  const liveHealth = await ext(`${LIVE_BASE}/api/health`);
  const liveReachable = liveHealth.ok && liveHealth.body && liveHealth.body.success !== false;
  if (liveReachable && livePid) {
    const liveJobsAfter = listOfBody((await ext(`${LIVE_BASE}/api/publish/jobs?project=${encodeURIComponent(livePid)}`)).body);
    const jobIdsBefore = liveJobsBefore.map((x) => x.id).sort();
    const jobIdsAfter = liveJobsAfter.map((x) => x.id).sort();
    ok('5280 活服务只读健康可达且登记项目可定位', true);
    ok('真实 5280 发布作业列表运行前后一致（本会话未点最终发布/未新建发布 job）', eq(jobIdsBefore, jobIdsAfter), JSON.stringify({ before: jobIdsBefore.length, after: jobIdsAfter.length }));
  } else {
    console.log(`  - 5280 活服务当前未启动（status=${liveHealth.status}），跳过真实服务发布作业前后核对；只读保护以真实源 7 文件 sha256+mtime+size 与临时项目无 publish 作业为准`);
  }

  const bugsResp = await ext(`${DEVBOARD_BASE}/bugs?project_id=${DEV_PROJECT}&limit=400`);
  const bugs = listOfBody(bugsResp.body);
  const findBug = (key) => bugs.find((x) => String(x.title || '').includes(`[${key}]`));
  const fixText = (b) => JSON.stringify((b && b.fix_info) || {});
  const fixInfoEmpty = (b) => {
    const f = b && b.fix_info;
    if (!f) return true;
    if (typeof f === 'string') return f.trim() === '';
    if (typeof f === 'object') return Object.keys(f).length === 0;
    return true;
  };
  const pendingKeys = ['AB-047', 'AB-048', 'AB-051', 'AB-053'];
  const pending = pendingKeys.map((key) => {
    const b = findBug(key);
    return { key, found: !!b, status: b && b.status, plan: b && b.plan_id, fix: fixText(b) };
  });
  ok('AB-047/048/051/053 台账存在、status=open、仍关联 AB-PLAN-80 且 fix_info 无本计划修复',
    pending.every((x) => x.found && x.status === 'open' && x.plan === PLAN_ID && !x.fix.includes('AB-PLAN-80') && !x.fix.includes(PLAN_ID)),
    JSON.stringify(pending.map((x) => [x.key, x.status, x.plan])));
  const b49 = findBug('AB-049');
  const b50 = findBug('AB-050');
  ok('AB-049/AB-050 已由并发会话接管（AB-049→BO/AB-PLAN-83，AB-050→BN/AB-PLAN-82），plan 不在 AB-PLAN-80 且无本计划修复痕迹',
    !!b49 && !!b50 && b49.plan_id === BO_PLAN && b50.plan_id === BN_PLAN
    && b49.plan_id !== PLAN_ID && b50.plan_id !== PLAN_ID
    && !fixText(b49).includes('AB-PLAN-80') && !fixText(b49).includes(PLAN_ID)
    && !fixText(b50).includes('AB-PLAN-80') && !fixText(b50).includes(PLAN_ID),
    JSON.stringify([{ key: 'AB-049', status: b49 && b49.status, plan: b49 && b49.plan_id }, { key: 'AB-050', status: b50 && b50.status, plan: b50 && b50.plan_id }]));
  ok('6 个 Bug 均未被本计划/本会话写入修复记录（fix_info 不含 AB-PLAN-80 / plan_a2208bff）且 047/048/051/053 仍 open',
    [b49, b50, ...pendingKeys.map(findBug)].every((b) => b && !fixText(b).includes('AB-PLAN-80') && !fixText(b).includes(PLAN_ID))
    && pending.every((x) => x.status === 'open') && fixInfoEmpty(findBug('AB-047')) && fixInfoEmpty(findBug('AB-048')) && fixInfoEmpty(findBug('AB-051')) && fixInfoEmpty(findBug('AB-053')),
    JSON.stringify({ AB049: b49 && b49.status, AB050: b50 && b50.status, pending: pending.map((x) => [x.key, x.status]) }));
}

main()
  .catch((e) => {
    fail++;
    console.error('\n[BL] 脚本异常：', e && e.stack ? e.stack : e);
  })
  .finally(async () => {
    await cleanup();
    console.log(`\n[BL] data_decision_drill.test.mjs：通过 ${pass} / 失败 ${fail}`);
    process.exitCode = fail ? 1 : 0;
  });
