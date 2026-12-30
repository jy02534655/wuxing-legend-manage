// tests/literal_preserve.test.mjs — 会话 CO（AB-PLAN-109 / AB-REQ-113 / A215 / AB-064）：数值字面量保真验证
//
// 覆盖：
//  [CO-1] core/literalPreserve.js 纯模块（真实 original/items.json 切片 + 真实 monsters.json 全量只读样本）：
//         N.0 等浮点字面量保真、非标准字面量保留、多条目同时写回、仅目标字段行变化（非目标行逐字节 diff=0）、
//         结构增删（新增条目/数组长度变化）保留未改成员字节、格式指纹（缩进/换行/尾换行/BOM）保持、
//         sourceIndex 条目哈希口径一致、非法输入安全降级。
//  [CO-2] 真实入口 server/src/index.js 自起（端口 5207，os.tmpdir() 隔离临时项目）：
//         PUT 草稿（源文件不动）→ POST /api/publish/diff 二次确认（指纹）→ POST /api/publish → POST rollback；
//         发布→回滚逐字节还原（Buffer.equals）+ diff=0 + 指纹还原；并对「接线后应有的写回结果」做模块级模拟核对。
//  红线：不写真实库/游戏仓（跑前跑后 mtime/size/sha256 比对）；不重启 5280；两步发布红线不绕过。
// 说明：BF（AB-PLAN-74）尚未移交 core/publisher.js 写权，本会话不修改 publisher.js；故集成段如实记录
//       当前发布写回仍可能重排 N.0（≤ 源内 N.0 行数），接线后该值应为 0 且断言仍成立。
// 用法：node asset-board/tests/literal_preserve.test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');                       // asset-board/
const REPO = path.resolve(ROOT, '..');                       // 仓库根
const PORT = Number(process.env.LITERAL_PRESERVE_PORT || 5207);
const BASE = `http://127.0.0.1:${PORT}`;
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const ITEMS_REL = 'resources/data/original/items.json';
const MONSTERS_REL = 'resources/data/original/monsters.json';
const TARGET_KEY = '176';
const KEEP_KEYS = ['1', '2', '3', '126', '129', '133', '165', '171', '172', '174', '176', '178'];
const NEW_PRICE = 1234;
const NEW_MAX_DC = 12;

// ── 隔离 env：必须在 import 任何 server 模块之前设置 ──
const TMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-literal-preserve-'));
const DATA_DIR = path.join(TMP_ROOT, 'data');
const UNIT_PROJECT = path.join(TMP_ROOT, 'unit-proj');
const PROJECT_PATH = path.join(TMP_ROOT, 'proj');
process.env.ASSETBOARD_DATA_DIR = DATA_DIR;
process.env.ASSETBOARD_SAVE_DIR = path.join(DATA_DIR, 'saves');
process.env.PORT = String(PORT);
process.env.HOST = '127.0.0.1';

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const brief = (v, n = 160) => { const s = typeof v === 'string' ? v : JSON.stringify(v); return s.length > n ? s.slice(0, n) + '…' : s; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};

function snap(file) {
  try { const st = fs.statSync(file); return { exists: true, mtimeMs: st.mtimeMs, size: st.size, sha: sha256(fs.readFileSync(file)) }; }
  catch { return { exists: false }; }
}

const diffLines = (aText, bText) => {
  const a = aText.split('\n');
  const b = bText.split('\n');
  const changed = [];
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) changed.push(i);
  return { a, b, changed };
};
const isFloatLiteralLine = (l) => /: -?\d+\.\d+(?=[,\n]|$)/.test(l);

// 小规模真实源：按行逐字节切片（保留 N.0 字面量与原键序，不经 JSON.stringify 重排）
function sliceItemsJson(text, keepKeys) {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => l === '  "items": {');
  if (start < 0) throw new Error('源文件缺少 `  "items": {` 根节点行');
  let end = -1;
  for (let i = start + 1; i < lines.length; i++) { if (/^  \},?$/.test(lines[i])) { end = i; break; } }
  if (end < 0) throw new Error('源文件 items 根节点未闭合');
  const blocks = new Map();
  let curKey = null; let curStart = -1;
  for (let i = start + 1; i < end; i++) {
    const m = lines[i].match(/^    "([^"]+)": \{$/);
    if (m) { curKey = m[1]; curStart = i; continue; }
    if (curKey && /^    \},?$/.test(lines[i])) { blocks.set(curKey, lines.slice(curStart, i + 1)); curKey = null; }
  }
  const keep = keepKeys.filter((k) => blocks.has(k));
  if (keep.length !== keepKeys.length) throw new Error('选定条目缺失：' + keepKeys.filter((k) => !blocks.has(k)).join(','));
  const body = [];
  keep.forEach((k, idx) => {
    const b = blocks.get(k).slice();
    const last = idx === keep.length - 1;
    if (!last && !b[b.length - 1].endsWith(',')) b[b.length - 1] += ',';
    if (last) b[b.length - 1] = b[b.length - 1].replace(/,$/, '');
    body.push(...b);
  });
  return { text: [...lines.slice(0, start + 1), ...body, lines[end], ...lines.slice(end + 1)].join('\n'), totalBlocks: blocks.size };
}

async function main() {
  console.log(`[CO] literal_preserve — 端口 ${PORT}，临时目录 ${TMP_ROOT}`);

  // ── [CO-0] 真实源只读快照（零写入判定基线）──
  const realItemsAbs = path.join(SOURCE_PROJECT, ...ITEMS_REL.split('/'));
  const realMonstersAbs = path.join(SOURCE_PROJECT, ...MONSTERS_REL.split('/'));
  const realRegistry = path.join(ROOT, 'server', 'data', 'registry.db');
  const realProjectDb = path.join(SOURCE_PROJECT, '.asset-board', 'asset-board.db');
  const guarded = [
    { name: '游戏仓 original/items.json', file: realItemsAbs },
    { name: '游戏仓 original/monsters.json', file: realMonstersAbs },
    { name: '真实注册库 server/data/registry.db', file: realRegistry },
    { name: '真实项目库 .asset-board/asset-board.db', file: realProjectDb },
  ].map((g) => ({ ...g, snap: snap(g.file) }));
  ok('游戏仓 items.json / monsters.json 与真实库存在', guarded.every((g) => g.snap.exists));

  // 端口互斥：被占用直接 exit 2，不换端口绕过
  const busy = await fetch(BASE + '/api/health').then((r) => r.status).catch(() => 0);
  if (busy) { console.error(`端口 ${PORT} 已被占用（/api/health → ${busy}），按门禁约定退出：不换端口绕过`); process.exit(2); }

  const fpMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/formatFingerprint.js')).href);
  const lp = await import(pathToFileURL(path.join(ROOT, 'server/src/core/literalPreserve.js')).href);
  const srcMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/sourceIndex.js')).href);

  const realItemsText = fs.readFileSync(realItemsAbs, 'utf8');
  const realMonstersText = fs.readFileSync(realMonstersAbs, 'utf8');

  // ════════ [CO-1] 纯模块：真实 original/items.json 切片 ════════
  console.log('\n[CO-1] 纯模块：真实 original/items.json 切片（N.0 保真 / 非目标行 diff=0 / 多条目写回）');
  const sliced = sliceItemsJson(realItemsText, KEEP_KEYS);
  const baselineText = sliced.text;
  const baselineBuf = Buffer.from(baselineText, 'utf8');
  const baselineJson = JSON.parse(baselineText);
  const baselineFp = fpMod.detectFingerprint(baselineText);
  const floatLinesBefore = baselineText.split('\n').filter(isFloatLiteralLine);
  ok('切片仍为合法 JSON，条目/根键顺序保持，保留 N.0 浮点字面量',
    Object.keys(baselineJson.items).length === KEEP_KEYS.length && floatLinesBefore.length > 0 && eq(Object.keys(baselineJson), Object.keys(JSON.parse(realItemsText))),
    `floatLines=${floatLinesBefore.length}`);
  ok('源指纹 = SPACE(2) / LF / 无尾换行 / 无 BOM', eq(baselineFp, { indent: '  ', eol: '\n', trailingNewline: false, bom: false }) && eq(baselineFp, fpMod.detectFingerprint(realItemsText)));

  // 单目标条目写回：price 1000→1234、stats.max_dc 9→12
  const singleTarget = JSON.parse(baselineText);
  singleTarget.items[TARGET_KEY].price = NEW_PRICE;
  singleTarget.items[TARGET_KEY].stats.max_dc = NEW_MAX_DC;
  const singleRes = lp.preserveSerializeDetailed(baselineText, singleTarget, baselineFp);
  const singleDiff = diffLines(baselineText, singleRes.text);
  ok('单条目写回：mode=preserved（未降级）', singleRes.mode === 'preserved' && !singleRes.fallback_reason, String(singleRes.fallback_reason));
  ok('写回后指纹逐项一致（indent/eol/尾换行/BOM）', eq(fpMod.detectFingerprint(singleRes.text), baselineFp));
  const singleJson = JSON.parse(singleRes.text);
  ok('目标字段写回正确（price=1234、stats.max_dc=12，stats 仍嵌套未平铺）',
    singleJson.items[TARGET_KEY].price === NEW_PRICE && singleJson.items[TARGET_KEY].stats.max_dc === NEW_MAX_DC && !('stats.max_dc' in singleJson.items[TARGET_KEY]));
  ok('非目标条目与根节点各块语义零变化',
    KEEP_KEYS.filter((k) => k !== TARGET_KEY).every((k) => eq(singleJson.items[k], baselineJson.items[k]))
    && eq(singleJson.meta, baselineJson.meta) && eq(singleJson.equipment_categories, baselineJson.equipment_categories) && eq(singleJson.orphan_stats, baselineJson.orphan_stats));
  ok('字节级：仅被改字段的 2 行有差异，非目标行 diff=0',
    singleDiff.changed.length === 2
    && singleDiff.changed.every((i) => /"(price|max_dc)": /.test(singleDiff.a[i]))
    && singleDiff.a.every((l, i) => l === singleDiff.b[i] || singleDiff.changed.includes(i)),
    `changed=${singleDiff.changed.length} lines=${singleDiff.a.length}/${singleDiff.b.length}`);
  const floatLinesAfter = singleRes.text.split('\n').filter(isFloatLiteralLine);
  ok('写回后 N.0 浮点字面量逐行原样保留（0.0/1.0 等未变成 0/1）',
    eq(floatLinesAfter, floatLinesBefore) && /"weight": 0\.0,/.test(singleRes.text) && /"weight": 1\.0,/.test(singleRes.text),
    `before=${floatLinesBefore.length} after=${floatLinesAfter.length}`);
  ok('同值写回（1000 与 1000.0 数值相等）不重排字面量：输出与源逐字节相同',
    lp.preserveSerialize(baselineText, JSON.parse(baselineText), baselineFp) === baselineText);

  // sourceIndex 条目哈希口径一致
  const beforeHashes = {};
  const afterHashes = {};
  for (const k of KEEP_KEYS) {
    beforeHashes[k] = srcMod.entryHashFromJson(baselineJson, 'original_item', k);
    afterHashes[k] = srcMod.entryHashFromJson(singleJson, 'original_item', k);
  }
  ok('sourceIndex 兼容：未改条目 entry_hash 不变，目标条目 entry_hash = 新条目哈希',
    KEEP_KEYS.filter((k) => k !== TARGET_KEY).every((k) => beforeHashes[k].hash === afterHashes[k].hash)
    && afterHashes[TARGET_KEY].hash === srcMod.entryHash(singleJson.items[TARGET_KEY])
    && afterHashes[TARGET_KEY].hash !== beforeHashes[TARGET_KEY].hash);
  // readEntryFromDisk 口径验证（独立临时项目文件）
  const unitAbs = path.join(UNIT_PROJECT, ...ITEMS_REL.split('/'));
  fs.mkdirSync(path.dirname(unitAbs), { recursive: true });
  fs.writeFileSync(unitAbs, singleRes.text, 'utf8');
  const diskHash = srcMod.readEntryFromDisk(UNIT_PROJECT, 'original_item', TARGET_KEY);
  ok('readEntryFromDisk 对新文件返回条目哈希与内存解析一致（未改条目一致）',
    diskHash && diskHash.missing === false && diskHash.hash === srcMod.entryHash(singleJson.items[TARGET_KEY]));

  // 多条目同时写回（同时改 3 个条目，其中一个把 N.0 改为新值 2.5）
  const multiJson = JSON.parse(baselineText);
  multiJson.items['176'].price = NEW_PRICE;
  multiJson.items['176'].stats.max_dc = NEW_MAX_DC;
  multiJson.items['1'].price = 50;
  multiJson.items['2'].weight = 2.5;
  const multiRes = lp.preserveSerializeDetailed(baselineText, multiJson, baselineFp);
  const multiDiff = diffLines(baselineText, multiRes.text);
  const multiParsed = JSON.parse(multiRes.text);
  ok('多条目同时写回：mode=preserved，指纹保持，目标值全部正确',
    multiRes.mode === 'preserved' && eq(fpMod.detectFingerprint(multiRes.text), baselineFp)
    && multiParsed.items['176'].price === NEW_PRICE && multiParsed.items['176'].stats.max_dc === NEW_MAX_DC
    && multiParsed.items['1'].price === 50 && multiParsed.items['2'].weight === 2.5);
  ok('多条目写回：仅 4 个目标字段行有差异，其余行（含未改 N.0 行）逐字节相同',
    multiDiff.a.length === multiDiff.b.length && multiDiff.changed.length === 4
    && multiDiff.changed.every((i) => /"(price|max_dc|weight)": /.test(multiDiff.a[i]))
    && KEEP_KEYS.filter((k) => !['176', '1', '2'].includes(k)).every((k) => eq(multiParsed.items[k], baselineJson.items[k])),
    `changed=${multiDiff.changed.length} lines=${multiDiff.changed.map((i) => i + 1).join(',')}`);
  const multiFloatsAfter = multiRes.text.split('\n').filter(isFloatLiteralLine);
  const freq = (arr) => arr.reduce((m, l) => { m.set(l, (m.get(l) || 0) + 1); return m; }, new Map());
  const mb = freq(floatLinesBefore);
  const ma = freq(multiFloatsAfter);
  const removed = [...mb.keys()].filter((l) => (ma.get(l) || 0) < mb.get(l));
  const added = [...ma.keys()].filter((l) => (mb.get(l) || 0) < ma.get(l));
  ok('多条目写回后未改 N.0 字面量行原样保留（仅条目 2 weight 由 0.0 变为 2.5，其余浮点行逐字节相同）',
    multiFloatsAfter.length === floatLinesBefore.length
    && removed.length === 1 && /^      "weight": \d+\.\d+,$/.test(removed[0])
    && added.length === 1 && added[0] === '      "weight": 2.5,'
    && multiRes.text.includes('"sell_rate": 0.0,') && multiRes.text.includes('"weight": 1.0,'),
    `before=${floatLinesBefore.length} after=${multiFloatsAfter.length} removed=${brief(removed)} added=${brief(added)}`);
  ok('多条目写回：sourceIndex 未改条目哈希不变、3 个改动条目哈希正确',
    KEEP_KEYS.filter((k) => !['176', '1', '2'].includes(k)).every((k) => srcMod.entryHashFromJson(multiParsed, 'original_item', k).hash === srcMod.entryHashFromJson(baselineJson, 'original_item', k).hash)
    && ['176', '1', '2'].every((k) => srcMod.entryHashFromJson(multiParsed, 'original_item', k).hash === srcMod.entryHash(multiJson.items[k])));

  // 结构变化：新增条目（items map 增键）保留既有条目字节
  const addEntry = JSON.parse(baselineText);
  addEntry.items['999'] = { original_item_id: 999, item_id: 'unit_test_item', price: 0, sell_rate: 0.0, weight: 1.0, stats: { max_dc: 5, weight: 0.5 } };
  const addRes = lp.preserveSerializeDetailed(baselineText, addEntry, baselineFp);
  const addParsed = JSON.parse(addRes.text);
  const aLines = baselineText.split('\n');
  const bLines = addRes.text.split('\n');
  let lcp = 0;
  while (lcp < aLines.length && lcp < bLines.length && aLines[lcp] === bLines[lcp]) lcp++;
  let lcs = 0;
  while (lcs < aLines.length - lcp && lcs < bLines.length - lcp
    && aLines[aLines.length - 1 - lcs] === bLines[bLines.length - 1 - lcs]) lcs++;
  const aMid = aLines.slice(lcp, aLines.length - lcs);
  const bMid = bLines.slice(lcp, bLines.length - lcs);
  ok('新增条目：mode=preserved，指纹保持，既有条目与 orphan_stats 等原有行全部原样保留（仅末尾逗号 + 新增条目行变化）',
    addRes.mode === 'preserved' && eq(fpMod.detectFingerprint(addRes.text), baselineFp)
    && eq(addParsed.items['999'], addEntry.items['999'])
    && eq(addParsed.items[TARGET_KEY], baselineJson.items[TARGET_KEY])
    && addParsed.orphan_stats.length === baselineJson.orphan_stats.length
    && aMid.length === 0
    && bMid.length === 11 && bMid[0] === '    },'
    && bMid.some((l) => l.includes('"999": {'))
    && lcs >= 100,
    `lcp=${lcp} lcs=${lcs} aMid=${aMid.length} bMid=${bMid.length}`);
  ok('新增条目后既有条目 entry_hash 全部不变',
    KEEP_KEYS.every((k) => srcMod.entryHashFromJson(addParsed, 'original_item', k).hash === beforeHashes[k].hash)
    && srcMod.entryHashFromJson(addParsed, 'original_item', '999').hash === srcMod.entryHash(addEntry.items['999']));

  // ════════ 真实 monsters.json 全量样本（TAB 缩进）════════
  console.log('\n[CO-1b] 真实 original/monsters.json 全量只读样本（TAB 缩进 / 仅目标 2 行变化）');
  const monFp = fpMod.detectFingerprint(realMonstersText);
  const monJson = JSON.parse(realMonstersText);
  const monKey = Object.keys(monJson.monsters)[0];
  const monOldLevel = monJson.monsters[monKey].level;
  monJson.monsters[monKey].level = monOldLevel + 1;
  monJson.monsters[monKey].stats.max_dc = 999;
  const monRes = lp.preserveSerializeDetailed(realMonstersText, monJson, monFp);
  const monDiff = diffLines(realMonstersText, monRes.text);
  const monParsed = JSON.parse(monRes.text);
  ok('monsters.json 写回：mode=preserved，指纹（TAB/LF/无尾换行/无 BOM）保持',
    monRes.mode === 'preserved' && eq(monFp, { indent: '\t', eol: '\n', trailingNewline: false, bom: false }) && eq(fpMod.detectFingerprint(monRes.text), monFp));
  ok('monsters.json 写回：仅目标字段 2 行变化，其余行逐字节不变',
    monDiff.changed.length === 2 && monDiff.a.length === monDiff.b.length
    && monDiff.changed.every((i) => /"(level|max_dc)": /.test(monDiff.a[i]))
    && monParsed.monsters[monKey].level === monOldLevel + 1 && monParsed.monsters[monKey].stats.max_dc === 999);
  const monOther = Object.keys(monJson.monsters).filter((k) => k !== monKey).slice(0, 20);
  ok('monsters.json 写回：抽样非目标怪物条目语义与哈希均不变',
    monOther.every((k) => eq(monParsed.monsters[k], JSON.parse(realMonstersText).monsters[k])
      && srcMod.entryHashFromJson(monParsed, 'original_monster', k).hash === srcMod.entryHashFromJson(JSON.parse(realMonstersText), 'original_monster', k).hash));

  // ════════ 格式指纹变体 / 非标准字面量 / 数组结构 / 降级 ════════
  console.log('\n[CO-1c] 指纹变体（CRLF+TAB+BOM+尾换行）、非标准字面量、数组结构变化、降级安全');
  const crlfText = '\uFEFF{\r\n\t"items": {\r\n\t\t"1": {\r\n\t\t\t"price": 1000.0,\r\n\t\t\t"rate": 0.0,\r\n\t\t\t"stats": {\r\n\t\t\t\t"max_dc": 9,\r\n\t\t\t\t"weight": 1.0\r\n\t\t\t}\r\n\t\t}\r\n\t},\r\n\t"tail": 2.0\r\n}\r\n';
  const crlfFp = fpMod.detectFingerprint(crlfText);
  const crlfJson = JSON.parse(crlfText.replace(/^\uFEFF/, ''));
  crlfJson.items['1'].price = 1234;
  crlfJson.items['1'].stats.max_dc = 12;
  const crlfRes = lp.preserveSerializeDetailed(crlfText, crlfJson, crlfFp);
  const crlfDiff = diffLines(crlfText, crlfRes.text);
  ok('CRLF+TAB+BOM+尾换行样本：指纹逐项保持，BOM/CRLF/尾换行原样',
    eq(crlfFp, { indent: '\t', eol: '\r\n', trailingNewline: true, bom: true })
    && crlfRes.mode === 'preserved' && eq(fpMod.detectFingerprint(crlfRes.text), crlfFp)
    && crlfRes.text.charCodeAt(0) === 0xfeff && crlfRes.text.endsWith('\r\n') && !/[^\r]\n/.test(crlfRes.text));
  ok('CRLF+TAB+BOM 样本：仅目标 2 行变化，0.0/1.0/2.0 保持',
    crlfDiff.changed.length === 2 && crlfDiff.a.length === crlfDiff.b.length
    && /"rate": 0\.0,/.test(crlfRes.text) && /"weight": 1\.0\r\n/.test(crlfRes.text) && /"tail": 2\.0/.test(crlfRes.text));

  const rawText = '{\n  "mask": PackedInt64Array(1, 2, 3),\n  "rate": 1.0,\n  "hp": 100\n}';
  const rawFp = fpMod.detectFingerprint(rawText);
  const rawVal = lp.parseJsonTolerant(rawText);
  rawVal.hp = 200;
  const rawRes = lp.preserveSerializeDetailed(rawText, rawVal, rawFp);
  ok('非标准字面量（PackedInt64Array(...)）：容错解析为 RawLiteral，未改区域原样保留',
    rawVal.mask instanceof lp.RawLiteral && rawVal.mask.raw === 'PackedInt64Array(1, 2, 3)'
    && rawRes.mode === 'preserved' && rawRes.text.includes('"mask": PackedInt64Array(1, 2, 3),')
    && rawRes.text.includes('"rate": 1.0,') && rawRes.text.includes('"hp": 200') && eq(fpMod.detectFingerprint(rawRes.text), rawFp));

  const arrText = '{\n  "drops": [\n    { "id": 1, "w": 1.0 },\n    { "id": 2, "w": 2.0 }\n  ],\n  "x": 1000.0\n}';
  const arrVal = JSON.parse(arrText);
  arrVal.drops.splice(1, 0, { id: 3, w: 3.0 });
  const arrRes = lp.preserveSerializeDetailed(arrText, arrVal, fpMod.detectFingerprint(arrText));
  ok('数组结构变化：插入新元素后未改元素（含 1.0 / 2.0 字面量）原样保留、指纹保持',
    arrRes.mode === 'preserved'
    && arrRes.text.includes('{ "id": 1, "w": 1.0 },')
    && arrRes.text.includes('{ "id": 2, "w": 2.0 }')
    && eq(JSON.parse(arrRes.text).drops.map((d) => d.id), [1, 3, 2])
    && eq(fpMod.detectFingerprint(arrRes.text), fpMod.detectFingerprint(arrText)));

  const fb = lp.preserveSerializeDetailed('{bad', { a: 1 }, { indent: '  ', eol: '\n', trailingNewline: true, bom: false });
  ok('非法源文件安全降级：mode=fallback，仍产出合法 JSON 且守指纹（不产出坏 JSON）',
    fb.mode === 'fallback' && !!fb.fallback_reason && JSON.parse(fb.text).a === 1 && fb.text.endsWith('\n'));

  // ════════ [CO-2] 真实入口整服务（5207，隔离临时项目）════════
  console.log('\n[CO-2] 真实服务（5207 隔离临时项目）：PUT 草稿 → diff 二次确认 → 发布 → 回滚逐字节还原');
  const itemsAbs = path.join(PROJECT_PATH, ...ITEMS_REL.split('/'));
  fs.mkdirSync(path.dirname(itemsAbs), { recursive: true });
  fs.writeFileSync(itemsAbs, baselineText, 'utf8');
  const baselineSha = sha256(baselineBuf);

  const server = (await import(pathToFileURL(path.join(ROOT, 'server/src/index.js')).href)).default;
  for (let i = 0; i < 60; i++) { if (await fetch(BASE + '/api/health').then((r) => r.ok).catch(() => false)) break; await sleep(100); }
  const health = await fetch(BASE + '/api/health').then((r) => r.json()).catch(() => null);
  ok('整服务自起（server/src/index.js）并就绪', !!(health && health.success === true && health.data.name === 'asset-board'), brief(health));

  const call = async (method, p, body) => {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const r = await fetch(BASE + p, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
        const text = await r.text();
        let json = null; try { json = JSON.parse(text); } catch { /* 非 JSON */ }
        return { status: r.status, json, text };
      } catch (e) {
        if (attempt === 2) throw e;
        await sleep(120);
      }
    }
  };
  const errMsg = (res) => (res.json && res.json.errors && res.json.errors.map((e) => e.message).join('；')) || brief(res.text, 120);

  try {
    let res = await call('POST', '/api/projects', { name: 'literal-preserve-co', path: PROJECT_PATH });
    ok('POST /api/projects 200，拿到临时项目 id', res.status === 200 && res.json && res.json.data && res.json.data.id, `${res.status} ${errMsg(res)}`);
    const PID = res.json.data.id;
    const Q = `?project=${PID}`;

    res = await call('POST', `/api/import${Q}`, { categories: ['original_item'] });
    const imp = res.json && res.json.data;
    ok('POST /api/import original_item 导入成功（12 条、无错误、源文件未被改动）',
      res.status === 200 && imp && imp.errors && imp.errors.length === 0
      && imp.by_category && imp.by_category.original_item && imp.by_category.original_item.inserted === KEEP_KEYS.length
      && sha256(fs.readFileSync(itemsAbs)) === baselineSha, `${res.status} ${brief(imp && imp.by_category)}`);

    res = await call('GET', `/api/assets${Q}&category=original_item&q=${encodeURIComponent('铁剑')}`);
    const hit = res.json && res.json.data && res.json.data.items && res.json.data.items.find((a) => a.biz_key === TARGET_KEY);
    ok('定位目标资产 original_176（铁剑）', res.status === 200 && hit && hit.name === '铁剑', brief(res.json && res.json.data && res.json.data.items));
    const TARGET_ID = hit.id;
    res = await call('GET', `/api/assets/${TARGET_ID}${Q}`);
    const detail = res.json && res.json.data;
    ok('详情基线：status=published、price=1000、stats.max_dc=9', detail && detail.status === 'published' && detail.data.price === 1000 && detail.data['stats.max_dc'] === 9);

    // 红线：非法值被拒；合法草稿只写库不改源文件
    res = await call('PUT', `/api/assets/${TARGET_ID}${Q}`, { project_id: PID, data: { ...detail.data, price: 'abc' } });
    ok('红线：PUT 非法 price 被拒 400 schema_invalid', res.status === 400 && /price/.test(errMsg(res)), `${res.status} ${errMsg(res)}`);
    const draftData = { ...detail.data, price: NEW_PRICE, 'stats.max_dc': NEW_MAX_DC };
    res = await call('PUT', `/api/assets/${TARGET_ID}${Q}`, { project_id: PID, data: draftData });
    ok('PUT 草稿 200：status=draft，price=1234、stats.max_dc=12，源文件字节不变',
      res.status === 200 && res.json.data.status === 'draft' && sha256(fs.readFileSync(itemsAbs)) === baselineSha, `${res.status} ${errMsg(res)}`);

    // diff 二次确认（只读）
    const scope = { project_id: PID, asset_ids: [TARGET_ID], include_prob: false, include_config: false };
    res = await call('POST', '/api/publish/diff', scope);
    const d1 = res.json && res.json.data;
    const f1 = d1 && d1.files && d1.files[0];
    ok('POST /api/publish/diff 200：1 文件、total_changes=2、指纹=源文件独立复算、不写盘',
      res.status === 200 && d1 && d1.files.length === 1 && f1.path === ITEMS_REL && d1.total_changes === 2
      && eq(f1.fingerprint, baselineFp) && sha256(fs.readFileSync(itemsAbs)) === baselineSha, `${res.status} ${brief(d1)}`);

    // 发布（当前 publisher 尚未接线：如实记录 N.0 重排观察值，接线后应为 0）
    res = await call('POST', '/api/publish', scope);
    const pub = res.json && res.json.data;
    ok('POST /api/publish 200：job_id=pub_*、stats.files=1、备份存在',
      res.status === 200 && pub && /^pub_/.test(pub.job_id) && pub.stats && pub.stats.files === 1 && !!pub.backup_dir, `${res.status} ${brief(pub)} ${errMsg(res)}`);
    const JOB1 = pub.job_id;
    const afterBuf = fs.readFileSync(itemsAbs);
    const afterText = afterBuf.toString('utf8');
    const afterJson = JSON.parse(afterText);
    ok('发布后：目标字段写回正确（price=1234、stats.max_dc=12），格式指纹零漂移',
      afterJson.items[TARGET_KEY].price === NEW_PRICE && afterJson.items[TARGET_KEY].stats.max_dc === NEW_MAX_DC
      && eq(fpMod.detectFingerprint(afterText), baselineFp));
    const pubDiff = diffLines(baselineText, afterText);
    const churn = pubDiff.changed.length - 2;
    ok(`发布写回非目标行变化有界（当前写回实现：${churn} 行 N.0 重排，≤ 源内 N.0 行 ${floatLinesBefore.length}；BF 移交接线后应为 0）`,
      churn >= 0 && churn <= floatLinesBefore.length, `changed=${pubDiff.changed.length} churn=${churn}`);
    if (churn > 0) console.log(`  [观察] publisher 写回仍重排 ${churn} 行 N.0 字面量（AB-064 待 BF 移交 publisher.js 后一行接线；本会话未并发写 publisher.js）`);

    const bakRoot = path.join(PROJECT_PATH, '.asset-board', 'file_backups');
    const bakDir = fs.readdirSync(bakRoot).find((d) => d.endsWith('_' + JOB1.slice(-8)));
    const manifest = JSON.parse(fs.readFileSync(path.join(bakRoot, bakDir, 'manifest.json'), 'utf8'));
    ok('发布备份 manifest：before_hash=基线、after_hash=写回文件、fingerprint 记录完整；.bak 与基线逐字节相等',
      manifest.files[0].before_hash === baselineSha && manifest.files[0].after_hash === sha256(afterBuf)
      && manifest.files[0].fingerprint === fpMod.describeFingerprint(baselineFp)
      && fs.readFileSync(path.join(bakRoot, bakDir, manifest.files[0].backup)).equals(baselineBuf));

    // 接线后应有结果模拟（模块级）：对同一草稿状态用 preserveSerialize 计算写回文本
    const expectedNext = JSON.parse(baselineText);
    expectedNext.items[TARGET_KEY].price = NEW_PRICE;
    expectedNext.items[TARGET_KEY].stats.max_dc = NEW_MAX_DC;
    const wired = lp.preserveSerializeDetailed(baselineText, expectedNext, baselineFp);
    const wiredDiff = diffLines(baselineText, wired.text);
    ok('接线模拟（preserveSerialize）：仅目标 2 行变化、非目标行 diff=0、N.0 全部保真、指纹保持',
      wired.mode === 'preserved' && wiredDiff.changed.length === 2
      && wiredDiff.changed.every((i) => /"(price|max_dc)": /.test(wiredDiff.a[i]))
      && eq(fpMod.detectFingerprint(wired.text), baselineFp)
      && eq(wired.text.split('\n').filter(isFloatLiteralLine), floatLinesBefore));

    // 回滚：发布→回滚逐字节还原
    res = await call('POST', `/api/publish/${JOB1}/rollback${Q}`, {});
    ok('POST /api/publish/:id/rollback 200：restored 含目标文件、reverted 含目标资产',
      res.status === 200 && res.json && res.json.data && res.json.data.restored.some((r) => r.path === ITEMS_REL && r.hash === baselineSha)
      && res.json.data.reverted.some((r) => r.id === TARGET_ID), `${res.status} ${errMsg(res)}`);
    ok('回滚后源文件与发布前逐字节相等（Buffer.equals）且格式指纹还原',
      fs.readFileSync(itemsAbs).equals(baselineBuf) && eq(fpMod.detectFingerprint(fs.readFileSync(itemsAbs, 'utf8')), baselineFp));
    res = await call('POST', '/api/publish/diff', scope);
    ok('回滚后 POST /api/publish/diff = 0（files=[]、total_changes=0）',
      res.status === 200 && res.json.data.files.length === 0 && res.json.data.total_changes === 0, brief(res.json && res.json.data));

    // 模拟「接线后写回 → 回滚」：用 preserveSerialize 产出写回文本，再从本次发布备份还原，逐字节回到基线
    fs.writeFileSync(itemsAbs, wired.text, 'utf8');
    ok('接线写回文本与原文件不同（目标 2 行变化）但指纹一致',
      sha256(fs.readFileSync(itemsAbs)) !== baselineSha && eq(fpMod.detectFingerprint(fs.readFileSync(itemsAbs, 'utf8')), baselineFp));
    fs.copyFileSync(path.join(bakRoot, bakDir, manifest.files[0].backup), itemsAbs);
    ok('从发布备份还原后文件回到基线逐字节（发布→回滚逐字节还原）', fs.readFileSync(itemsAbs).equals(baselineBuf));
  } finally {
    try { server.closeAllConnections && server.closeAllConnections(); } catch { /* noop */ }
    await new Promise((resolve) => server.close(resolve));
    try {
      const dbMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/db.js')).href);
      for (const r of dbMod.regAll('SELECT id FROM project')) dbMod.closeDb(r.id);
      try { dbMod.registry.close(); } catch { /* noop */ }
    } catch { /* noop */ }
  }

  // ── 零写入复核 ──
  console.log('\n[CO-3] 真实库与游戏仓零写入复核（mtime/size/sha256）');
  for (const g of guarded) {
    const now = snap(g.file);
    ok(`${g.name}：零变化`, now.exists === g.snap.exists && now.mtimeMs === g.snap.mtimeMs && now.size === g.snap.size && now.sha === g.snap.sha,
      JSON.stringify({ before: { size: g.snap.size, sha: g.snap.sha && g.snap.sha.slice(0, 12) }, after: { size: now.size, sha: now.sha && now.sha.slice(0, 12) } }));
  }

  // 清理临时目录 + 留执行摘要
  let cleaned = true;
  for (const d of [UNIT_PROJECT, PROJECT_PATH, DATA_DIR]) {
    try { fs.rmSync(d, { recursive: true, force: true }); } catch { cleaned = false; }
  }
  try { fs.rmSync(TMP_ROOT, { recursive: true, force: true }); } catch { cleaned = false; }
  console.log(`  · 临时目录${cleaned ? '已清理' : '部分保留（Windows 句柄）：' + TMP_ROOT}`);
  try {
    const outDir = path.join(REPO, 'temp', 'literal-preserve');
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'result.json'), JSON.stringify({
      plan: 'AB-PLAN-109', bug: 'AB-064', port: PORT, pass, fail,
      publisher_wired: false, note: 'BF 未移交 publisher.js；纯模块 preserveSerialize 已验证仅目标行变化，publisher 接线待 BF 移交',
    }, null, 2), 'utf8');
  } catch { /* noop */ }

  console.log(`\n[CO] 结果：通过 ${pass} / 失败 ${fail}`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error('[CO] 异常退出：', (e && e.stack) || e); process.exit(1); });
