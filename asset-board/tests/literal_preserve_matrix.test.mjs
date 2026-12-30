// tests/literal_preserve_matrix.test.mjs — 会话 DA（AB-PLAN-121 / AB-REQ-125 / A227 / AB-073）
// 「AB-064 字面量保真全量回归矩阵与 publisher 接线预演」
//
// 覆盖：
//  [DA-1] 33 分类真实源文件只读普查（E:/游戏/我的传奇/resources/data，不写真实仓）：
//         统计 N.0、科学计数法、尾随零、-0.0、内联数组/对象、非标准字面量，给出可复算形态清单与高风险文件排名。
//  [DA-2] os.tmpdir() 隔离副本上的「高风险文件 × 变更类型」保真矩阵（≥30 组真实文件样例 + 合成边界样例）：
//         逐组断言：literalPreserve.js preserved 模式；仅目标字段行/目标记录区间字节差异；formatFingerprint 指纹一致；
//         JSON 语义等价；非目标区域逐字节不变；发布备份→还原逐字节可逆。
//  [DA-3] 接线与边界说明：不改 publisher.js / literalPreserve.js / 真实游戏仓；科学计数法、-0.0、非标准字面量、
//         畸形源降级等真实仓未出现的形态用合成样本覆盖并如实标注边界；publisher 线上接线待 BF 移交/C 集成。
//
// 红线：只读真实源数据（跑前跑后 mtime/size/sha256 一致）；临时副本只落 os.tmpdir()；不启动/不重启 5280、5180；
//       不写 dev-board；端口 5195 仅做占用检查（本脚本为纯模块矩阵，不起 HTTP 服务）。
// 用法：node asset-board/tests/literal_preserve_matrix.test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');                       // asset-board/
const REPO = path.resolve(ROOT, '..');                       // 仓库根
const PORT = Number(process.env.LITERAL_MATRIX_PORT || 5195);
const GAME_DATA = process.env.GAME_DATA_ROOT || 'E:/游戏/我的传奇/resources/data';

// ── 延迟加载被测模块（纯函数，不触盘）──
const modUrl = (rel) => pathToFileURL(path.join(ROOT, rel)).href;

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const brief = (v, n = 140) => { const s = typeof v === 'string' ? v : JSON.stringify(v); return s.length > n ? s.slice(0, n) + '…' : s; };

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
  return !!cond;
};

// ── 33 分类 → 真实源文件（与 docs/数据字典-2026-12-30.md §2 同口径）──
const CATEGORY_SOURCES = [
  ['item', 'json', ['items/items.json']],
  ['original_item', 'json', ['original/items.json']],
  ['original_monster', 'json', ['original/monsters.json']],
  ['original_drop', 'json', ['original/monsters.json']],
  ['equip_set', 'json', ['original/set_bonuses.json']],
  ['original_npc', 'json', ['original/npcs.json']],
  ['original_dialog_page', 'json', ['original/npcs.json']],
  ['original_map', 'json', ['original/maps.json']],
  ['original_map_link', 'json', ['original/map_links.json']],
  ['original_safe_zone', 'json', ['original/map_links.json']],
  ['card', 'json', ['cards/cards.json']],
  ['quest', 'json', ['quests/quests.json']],
  ['npc', 'json', ['npcs/npcs.json']],
  ['shop', 'json', ['shops/shops.json']],
  ['skill', 'json', ['skills/skills.json']],
  ['achievement', 'json', ['achievements/achievements.json']],
  ['treasure', 'json', ['treasure/treasure_spots.json']],
  ['divination', 'json', ['divination/fortune_pool.json']],
  ['spawn', 'json', ['spawn/town_density.json']],
  ['achievement_category', 'json', ['achievements/categories.json']],
  ['achievement_series', 'json', ['achievements/series.json']],
  ['achievement_map_set', 'json', ['achievements/map_sets.json']],
  ['achievement_title', 'json', ['achievements/titles.json']],
  ['achievement_reward_pack', 'json', ['achievements/reward_packs.json']],
  ['achievement_milestone', 'json', ['achievements/milestones.json']],
  ['achievement_cosmetic', 'json', ['achievements/cosmetics.json']],
  ['achievement_shop', 'json', ['achievements/shop.json']],
  ['codex_group', 'json', ['codex/groups.json']],
  ['codex', 'json', ['codex/*.json']],
  ['map', 'tres', ['maps/*.tres']],
  ['monster', 'tres', ['monsters/mob_wolf_01.tres']],
  ['dungeon', 'tres', ['dungeons/dungeon_cave_1.tres']],
  ['teleport_profile', 'tres', ['npcs/teleport_profiles/region.tres']],
];

const SCAN_SNAPSHOT = {
  jsonFiles: 79,
  numbers: 465634,
  n0: 8415,
  trailingZero: 8,
  sci: 0,
  negZero: 0,
  riskyNum: 8423,
  inlineArr: 64,
  inlineObj: 501,
  raws: 0,
  riskFiles: 16,
};
const TOP_RISK = [
  ['original/npcs.json', 6083],
  ['original/items.json', 1704],
  ['skills/skills.json', 354],
  ['items/items.json', 157],
  ['cards/cards.json', 46],
  ['balance.json', 43],
  ['spawn/town_density.json', 13],
  ['shops/shops.json', 7],
  ['original/bal002_set_parts.json', 5],
];

// ── 工具 ──
const cloneJson = (v) => JSON.parse(JSON.stringify(v));
const setAt = (obj, segs, val) => {
  let cur = obj;
  for (let i = 0; i < segs.length - 1; i++) cur = cur[segs[i]];
  cur[segs[segs.length - 1]] = val;
};
const getAt = (obj, segs) => {
  let cur = obj;
  for (const s of segs) cur = cur[s];
  return cur;
};

function semanticEqual(a, b) {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number') return a === b;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!semanticEqual(a[i], b[i])) return false;
    return true;
  }
  const ka = Object.keys(a).filter((k) => a[k] !== undefined);
  const kb = Object.keys(b).filter((k) => b[k] !== undefined);
  if (ka.length !== kb.length) return false;
  for (const k of ka) {
    if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
    if (!semanticEqual(a[k], b[k])) return false;
  }
  return true;
}

function findNode(node, segs) {
  let n = node;
  for (const seg of segs) {
    if (!n) return null;
    if (n.type === 'object') {
      const m = n.members.find((x) => x.key === String(seg));
      if (!m) return null;
      n = m.node;
    } else if (n.type === 'array') {
      const e = n.elements[Number(seg)];
      if (!e) return null;
      n = e.node;
    } else return null;
  }
  return n;
}

function walkJsonFiles(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkJsonFiles(p, out);
    else if (e.name.endsWith('.json')) out.push(p);
  }
  return out;
}

function expandCategoryFiles(root) {
  const out = [];
  const missing = [];
  for (const [key, kind, pats] of CATEGORY_SOURCES) {
    for (const pat of pats) {
      if (pat.includes('*')) {
        const dir = path.join(root, path.dirname(pat));
        const ext = path.extname(pat);
        const list = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(ext)).sort() : [];
        if (!list.length) missing.push(`${key}:${pat}`);
        for (const f of list) out.push(`${path.dirname(pat).replace(/\\/g, '/')}/${f}`);
      } else {
        if (!fs.existsSync(path.join(root, pat))) missing.push(`${key}:${pat}`);
        out.push(pat);
      }
    }
  }
  return { out, missing };
}

function scanText(text, scanJsonSpans) {
  const root = scanJsonSpans(text);
  const st = {
    numbers: 0, n0: 0, trailingZero: 0, sci: 0, negZero: 0, riskyNum: 0,
    inlineArr: 0, inlineObj: 0, raws: 0, strings: 0, bools: 0, nulls: 0,
  };
  const riskyTypes = {};
  const stack = [root];
  while (stack.length) {
    const n = stack.pop();
    if (!n) continue;
    if (n.type === 'number') {
      st.numbers++;
      const raw = n.raw;
      const isN0 = /^-?\d+\.0+$/.test(raw);
      const isTrailing = !isN0 && /^-?\d+\.\d*0+$/.test(raw);
      const isSci = /[eE]/.test(raw);
      const isNegZero = /^-0(\.0+)?$/.test(raw);
      if (isN0) st.n0++;
      if (isTrailing) st.trailingZero++;
      if (isSci) st.sci++;
      if (isNegZero) st.negZero++;
      if (JSON.stringify(Number(raw)) !== raw) {
        st.riskyNum++;
        const t = isN0 ? 'N.0' : (isSci ? 'sci' : (isNegZero ? '-0' : 'trail/other'));
        riskyTypes[t] = (riskyTypes[t] || 0) + 1;
      }
    } else if (n.type === 'string') st.strings++;
    else if (n.type === 'literal') {
      if (typeof n.value === 'boolean') st.bools++;
      else st.nulls++;
    } else if (n.type === 'raw') st.raws++;
    else if (n.type === 'object') {
      if (n.members.length && !text.slice(n.start, n.end).includes('\n')) st.inlineObj++;
      for (const m of n.members) stack.push(m.node);
    } else if (n.type === 'array') {
      if (n.elements.length && !text.slice(n.start, n.end).includes('\n')) st.inlineArr++;
      for (const e of n.elements) stack.push(e.node);
    }
  }
  return { st, riskyTypes };
}

const countFloatLiterals = (text) => (text.match(/(?<![A-Za-z0-9_.])-?\d+\.\d+(?![0-9A-Za-z_.])/g) || []).length;

const lineDiffSummary = (aText, bText) => {
  const a = aText.split('\n');
  const b = bText.split('\n');
  let first = 0;
  while (first < a.length && first < b.length && a[first] === b[first]) first++;
  let ta = a.length - 1;
  let tb = b.length - 1;
  while (ta >= first && tb >= first && a[ta] === b[tb]) { ta--; tb--; }
  const oldChanged = [];
  for (let i = first; i <= ta; i++) oldChanged.push(i);
  const newChanged = [];
  for (let i = first; i <= tb; i++) newChanged.push(i);
  return { oldChanged, newChanged, sameLineCount: a.length === b.length, first, oldEnd: ta, newEnd: tb };
};

function lineAt(text, pos) {
  let line = 0;
  for (let i = 0; i < pos && i < text.length; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

// ── 合成边界样例（真实仓无科学计数法 / -0.0 / 非标准字面量，必须显式覆盖）──
const FIX_SRC = `{
  "sci_pos": 1e3,
  "sci_neg": -2.5E-4,
  "neg_zero": -0.0,
  "trail_zero": 1.50,
  "n0": 1000.0,
  "inline_arr": [1, 2, 3],
  "inline_obj": { "a": 1, "b": 2.0 },
  "nested": {
    "keep": 0.0,
    "target": 5.0
  }
}
`;
const FIX_BOM_CRLF_TAB = '\uFEFF{\r\n\t"n0": 1000.0,\r\n\t"sci": 1e3,\r\n\t"neg_zero": -0.0,\r\n\t"trail": 2.500,\r\n\t"target": 5.0\r\n}\r\n';
const FIX_COMPACT = '{"a":1.0,"b":2.50,"c":[1,2],"d":{"x":3.0}}';
const FIX_RAW_LITERAL = '{\n  "packed": PackedInt64Array(1, 2, 3),\n  "weight": 1.0,\n  "name": "x"\n}\n';
const FIX_MALFORMED = '{\n  "a": 1.0,\n  "b": \n}\n';

function fixtureGroups() {
  const groups = [];
  const add = (g) => groups.push(g);

  add({
    id: 'SYN-01', file: '(fixture) mixed-lf', changeType: 'number',
    desc: '混合形态：改 nested.target 5.0→7.5，1e3/-2.5E-4/-0.0/1.50/1000.0 与内联数组对象逐字节保留',
    fixture: FIX_SRC,
    build: (j) => { const u = cloneJson(j); u.nested.target = 7.5; return { updated: u, scalarPath: ['nested', 'target'], newLiteral: '7.5' }; },
  });
  add({
    id: 'SYN-02', file: '(fixture) mixed-lf', changeType: 'number',
    desc: '科学计数法目标写回：sci_pos 1e3→2000，其余科学计数法/负零/尾随零不变',
    fixture: FIX_SRC,
    build: (j) => { const u = cloneJson(j); u.sci_pos = 2000; return { updated: u, scalarPath: ['sci_pos'], newLiteral: '2000' }; },
  });
  add({
    id: 'SYN-03', file: '(fixture) mixed-lf', changeType: 'array-item',
    desc: '内联数组元素写回：inline_arr[1] 2→9（仅字面量替换，单行内联格式保留）',
    fixture: FIX_SRC,
    build: (j) => { const u = cloneJson(j); u.inline_arr[1] = 9; return { updated: u, scalarPath: ['inline_arr', 1], newLiteral: '9' }; },
  });
  add({
    id: 'SYN-04', file: '(fixture) mixed-lf', changeType: 'add-field',
    desc: '内联对象所在文件嵌套加字段：nested 新增字段，其余形态字节不变',
    fixture: FIX_SRC,
    build: (j) => { const u = cloneJson(j); u.nested.added = 'ok'; return { updated: u, spanPath: ['nested'] }; },
  });
  add({
    id: 'SYN-05', file: '(fixture) mixed-lf', changeType: 'same-value',
    desc: '同值写回（JSON.parse→preserveSerialize 原样）：全部字面量形态逐字节不变',
    fixture: FIX_SRC,
    build: (j) => ({ updated: cloneJson(j), sameValue: true }),
  });
  add({
    id: 'SYN-06', file: '(fixture) bom-crlf-tab', changeType: 'number',
    desc: 'BOM+CRLF+TAB+尾换行+科学计数法+尾随零：仅 target 行变化，指纹四项完全一致',
    fixture: FIX_BOM_CRLF_TAB,
    build: (j) => { const u = cloneJson(j); u.target = 9.5; return { updated: u, scalarPath: ['target'], newLiteral: '9.5' }; },
  });
  add({
    id: 'SYN-07', file: '(fixture) compact', changeType: 'number',
    desc: '紧凑单行 JSON：改 b 2.50→3.25，仅该字面量字节变化（整文件一行，按字节 splice 断言）',
    fixture: FIX_COMPACT,
    build: (j) => { const u = cloneJson(j); u.b = 3.25; return { updated: u, scalarPath: ['b'], newLiteral: '3.25' }; },
  });
  add({
    id: 'SYN-08', file: '(fixture) raw-literal', changeType: 'string',
    desc: '非标准字面量 PackedInt64Array(1, 2, 3) 与 N.0 保留：仅改 name 字符串',
    fixture: FIX_RAW_LITERAL, tolerant: true,
    build: (j) => ({ updated: { ...j, name: 'y' }, scalarPath: ['name'], newLiteral: '"y"' }),
  });
  return groups;
}

// ── 主流程 ──
async function main() {
  console.log(`[DA] literal_preserve_matrix — 端口 ${PORT}（仅占用检查，纯模块矩阵不监听）`);
  const { preserveSerialize, preserveSerializeDetailed, scanJsonSpans, parseJsonTolerant, RawLiteral } =
    await import(modUrl('server/src/core/literalPreserve.js'));
  const { detectFingerprint, sameFingerprint, describeFingerprint } = await import(modUrl('server/src/core/formatFingerprint.js'));

  // 端口占用检查（门禁互斥；不换端口绕过）
  const busy = await new Promise((resolve) => {
    const s = net.connect({ host: '127.0.0.1', port: PORT });
    s.setTimeout(600);
    s.on('connect', () => { s.destroy(); resolve(true); });
    s.on('timeout', () => { s.destroy(); resolve(false); });
    s.on('error', () => resolve(false));
  });
  if (busy) {
    console.error(`端口 ${PORT} 已被占用，按门禁约定退出：不换端口绕过`);
    process.exit(2);
  }

  if (!fs.existsSync(GAME_DATA)) {
    console.error(`真实源数据目录不存在：${GAME_DATA}`);
    process.exit(2);
  }

  // ══════════════════════════════════════════════════════════════════════
  // [DA-1] 33 分类真实源文件只读普查与高风险排名
  // ══════════════════════════════════════════════════════════════════════
  console.log('\n[DA-1] 33 分类真实源文件只读普查（不写真实仓）');
  ok('分类定义恰好 33 个（29 JSON 分类 + 4 .tres 分类）',
    CATEGORY_SOURCES.length === 33
    && CATEGORY_SOURCES.filter((c) => c[1] === 'json').length === 29
    && CATEGORY_SOURCES.filter((c) => c[1] === 'tres').length === 4,
    `total=${CATEGORY_SOURCES.length}`);

  const expanded = expandCategoryFiles(GAME_DATA);
  ok('33 分类声明的源文件/目录全部真实存在（含通配展开）', expanded.missing.length === 0, JSON.stringify(expanded.missing));
  const declaredJson = [...new Set(expanded.out.filter((f) => f.endsWith('.json')))].sort();
  ok('分类声明 JSON 源文件集合唯一且均落在 resources/data 下', declaredJson.length >= 20 && declaredJson.every((f) => fs.existsSync(path.join(GAME_DATA, f))));

  const jsonAbs = walkJsonFiles(GAME_DATA).sort();
  const relOf = (abs) => path.relative(GAME_DATA, abs).replace(/\\/g, '/');
  const allRels = jsonAbs.map(relOf);
  ok(`全量 JSON 源文件清单可复算（${allRels.length} 个）`, allRels.length === SCAN_SNAPSHOT.jsonFiles, `got=${allRels.length}`);

  // 只读快照（sha256 + mtime + size）：矩阵跑完后复核零改动
  const beforeSnap = new Map();
  for (const abs of jsonAbs) {
    const buf = fs.readFileSync(abs);
    const st = fs.statSync(abs);
    beforeSnap.set(abs, { sha: sha256(buf), size: st.size, mtimeMs: st.mtimeMs });
  }

  const scanRows = [];
  let parseErr = 0;
  const totals = { numbers: 0, n0: 0, trailingZero: 0, sci: 0, negZero: 0, riskyNum: 0, inlineArr: 0, inlineObj: 0, raws: 0 };
  let scannedBytes = 0;
  for (const abs of jsonAbs) {
    const rel = relOf(abs);
    const text = fs.readFileSync(abs, 'utf8');
    scannedBytes += Buffer.byteLength(text);
    try {
      const { st, riskyTypes } = scanText(text, scanJsonSpans);
      const fp = describeFingerprint(detectFingerprint(text));
      scanRows.push({ rel, bytes: Buffer.byteLength(text), fp, ...st, riskyTypes });
      for (const k of Object.keys(totals)) totals[k] += st[k] || 0;
    } catch (e) {
      parseErr++;
      scanRows.push({ rel, error: String(e && e.message) });
    }
  }
  ok('全部 JSON 源文件可被容错扫描器解析（0 解析错误）', parseErr === 0, `parseErr=${parseErr}`);
  ok(`形态总量快照一致：数字 ${SCAN_SNAPSHOT.numbers} / N.0 ${SCAN_SNAPSHOT.n0} / 尾随零 ${SCAN_SNAPSHOT.trailingZero} / 科学计数法 ${SCAN_SNAPSHOT.sci} / -0.0 ${SCAN_SNAPSHOT.negZero} / 高风险数值 ${SCAN_SNAPSHOT.riskyNum} / 内联数组 ${SCAN_SNAPSHOT.inlineArr} / 内联对象 ${SCAN_SNAPSHOT.inlineObj}`,
    totals.numbers === SCAN_SNAPSHOT.numbers && totals.n0 === SCAN_SNAPSHOT.n0
    && totals.trailingZero === SCAN_SNAPSHOT.trailingZero && totals.sci === SCAN_SNAPSHOT.sci
    && totals.negZero === SCAN_SNAPSHOT.negZero && totals.riskyNum === SCAN_SNAPSHOT.riskyNum
    && totals.inlineArr === SCAN_SNAPSHOT.inlineArr && totals.inlineObj === SCAN_SNAPSHOT.inlineObj
    && totals.raws === SCAN_SNAPSHOT.raws,
    JSON.stringify(totals));
  ok('真实仓数值高风险主要为 N.0 形态（riskyNum === N.0 + 尾随零 + 科学计数 + 负零）',
    totals.riskyNum === totals.n0 + totals.trailingZero + totals.sci + totals.negZero,
    JSON.stringify(totals));
  ok('真实仓 JSON 源文件不含科学计数法 / -0.0 / 非标准字面量（由合成样本显式覆盖）',
    totals.sci === 0 && totals.negZero === 0 && totals.raws === 0);

  const riskyRows = scanRows.filter((r) => r.riskyNum > 0).sort((a, b) => b.riskyNum - a.riskyNum || (b.inlineArr + b.inlineObj) - (a.inlineArr + a.inlineObj));
  ok(`存在数值重排风险的文件 ${SCAN_SNAPSHOT.riskFiles} 个且排名可复算`, riskyRows.length === SCAN_SNAPSHOT.riskFiles, `got=${riskyRows.length}`);
  ok('高风险文件 Top 5 排名与预期一致（npcs > original/items > skills > items > cards）',
    TOP_RISK.slice(0, 5).every(([f, n], i) => riskyRows[i] && riskyRows[i].rel === f && riskyRows[i].riskyNum === n),
    riskyRows.slice(0, 5).map((r) => `${r.rel}:${r.riskyNum}`).join(', '));
  ok('高风险文件 Top 9 排名与计数快照一致',
    TOP_RISK.every(([f, n], i) => riskyRows[i] && riskyRows[i].rel === f && riskyRows[i].riskyNum === n),
    riskyRows.slice(0, 9).map((r) => `${r.rel}:${r.riskyNum}`).join(', '));

  // 高风险字段分布（报告证据）：N.0 最集中的字段
  console.log('  高风险文件 Top 9：');
  for (const r of riskyRows.slice(0, 9)) {
    console.log(`    ${String(r.riskyNum).padStart(5)}  ${r.rel}  (${r.fp})`);
  }

  // ══════════════════════════════════════════════════════════════════════
  // [DA-2] os.tmpdir() 隔离副本「高风险文件 × 变更类型」保真矩阵
  // ══════════════════════════════════════════════════════════════════════
  console.log('\n[DA-2] os.tmpdir() 隔离副本保真矩阵');
  const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-literal-matrix-'));
  const OUT_DIR = path.join(TMP, 'out');
  const BAK_DIR = path.join(TMP, 'bak');
  const SRC_DIR = path.join(TMP, 'src');
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.mkdirSync(BAK_DIR, { recursive: true });
  fs.mkdirSync(SRC_DIR, { recursive: true });

  // 为每个真实文件准备一份隔离副本（只读源 → 写入 os.tmpdir()）
  const fileCache = new Map();
  function loadRealFile(rel) {
    if (fileCache.has(rel)) return fileCache.get(rel);
    const absSrc = path.join(GAME_DATA, rel);
    const text = fs.readFileSync(absSrc, 'utf8');
    const copyPath = path.join(SRC_DIR, rel.replace(/[\\/]/g, '__'));
    fs.writeFileSync(copyPath, text, 'utf8');
    const entry = {
      rel, text, copyPath,
      binary: fs.readFileSync(copyPath),
      json: JSON.parse(text.replace(/^\uFEFF/, '')),
      rootNode: scanJsonSpans(text),
      fp: detectFingerprint(text),
      fpDesc: describeFingerprint(detectFingerprint(text)),
    };
    fileCache.set(rel, entry);
    return entry;
  }

  // 定位各文件的目标路径（动态从真实副本中取，不硬编码易变内容）
  const realGroups = [];
  const addGroup = (g) => realGroups.push(g);

  // ---- original/npcs.json（6083 个 N.0 rate，最高风险）----
  {
    const f = loadRealFile('original/npcs.json');
    const j = f.json;
    const npcKey = Object.keys(j.npcs).find((k) => j.npcs[k].shop && Array.isArray(j.npcs[k].shop.pages) && j.npcs[k].shop.pages[0] && j.npcs[k].shop.pages[0].items && j.npcs[k].shop.pages[0].items[0] && j.npcs[k].shop.pages[0].items[0].rate === 1);
    const ratePath = ['npcs', npcKey, 'shop', 'pages', 0, 'items', 0, 'rate'];
    addGroup({
      id: 'N-01', file: 'original/npcs.json', changeType: 'number',
      desc: `嵌套 N.0 写回：npcs[${npcKey}].shop.pages[0].items[0].rate 1.0→2.5，其余 6082 个 rate 1.0 字节不变`,
      build: (jj) => { const u = cloneJson(jj); setAt(u, ratePath, 2.5); return { updated: u, scalarPath: ratePath, newLiteral: '2.5' }; },
      checkExactSplice: true,
    });
    const namePath = ['npcs', npcKey, 'display_name'];
    addGroup({
      id: 'N-02', file: 'original/npcs.json', changeType: 'string',
      desc: `字符串写回：npcs[${npcKey}].display_name 改名，N.0 rate 全部保留`,
      build: (jj) => { const u = cloneJson(jj); setAt(u, namePath, '测试改名-NPC'); return { updated: u, scalarPath: namePath, newLiteral: JSON.stringify('测试改名-NPC') }; },
      checkExactSplice: true,
    });
    // npc with boolean shop_recoverable
    const boolKey = Object.keys(j.npcs).find((k) => typeof j.npcs[k].shop_recoverable === 'boolean');
    const boolPath = ['npcs', boolKey, 'shop_recoverable'];
    addGroup({
      id: 'N-03', file: 'original/npcs.json', changeType: 'bool',
      desc: `布尔写回：npcs[${boolKey}].shop_recoverable 取反，其余字节不变`,
      build: (jj) => { const u = cloneJson(jj); setAt(u, boolPath, !getAt(jj, boolPath)); return { updated: u, scalarPath: boolPath, newLiteral: JSON.stringify(!getAt(jj, boolPath)) }; },
      checkExactSplice: true,
    });
    const addKey = Object.keys(j.npcs)[0];
    addGroup({
      id: 'N-04', file: 'original/npcs.json', changeType: 'add-field',
      desc: `新增字段：npcs[${addKey}] 追加字段，仅该记录区间变化，非目标记录与 N.0 字节不变`,
      build: (jj) => { const u = cloneJson(jj); u.npcs[addKey].da_test_flag = true; return { updated: u, spanPath: ['npcs', addKey] }; },
    });
  }

  // ---- original/items.json（1704 N.0：weight 1599 + sell_rate 105）----
  {
    const f = loadRealFile('original/items.json');
    const j = f.json;
    const zeroKey = Object.keys(j.items).find((k) => j.items[k].weight === 0);
    const weightZeroPath = ['items', zeroKey, 'weight'];
    addGroup({
      id: 'O-01', file: 'original/items.json', changeType: 'number',
      desc: `N.0 写回：items[${zeroKey}].weight 0.0→0.5，其余 1703 个 N.0 字面量逐字节保留`,
      build: (jj) => { const u = cloneJson(jj); setAt(u, weightZeroPath, 0.5); return { updated: u, scalarPath: weightZeroPath, newLiteral: '0.5' }; },
      checkExactSplice: true,
    });
    const oneKey = Object.keys(j.items).find((k) => j.items[k].weight === 1);
    const weightOnePath = ['items', oneKey, 'weight'];
    addGroup({
      id: 'O-02', file: 'original/items.json', changeType: 'number',
      desc: `N.0 写回：items[${oneKey}].weight 1.0→1.5`,
      build: (jj) => { const u = cloneJson(jj); setAt(u, weightOnePath, 1.5); return { updated: u, scalarPath: weightOnePath, newLiteral: '1.5' }; },
      checkExactSplice: true,
    });
    const priceKey = Object.keys(j.items).find((k) => typeof j.items[k].price === 'number' && j.items[k].price > 0);
    const pricePath = ['items', priceKey, 'price'];
    addGroup({
      id: 'O-03', file: 'original/items.json', changeType: 'number',
      desc: `整数写回：items[${priceKey}].price ${j.items[priceKey].price}→${j.items[priceKey].price + 100}（不波及其它行）`,
      build: (jj) => { const u = cloneJson(jj); const nv = jj.items[priceKey].price + 100; setAt(u, pricePath, nv); return { updated: u, scalarPath: pricePath, newLiteral: JSON.stringify(nv) }; },
      checkExactSplice: true,
    });
    const namePath = ['items', priceKey, 'display_name'];
    addGroup({
      id: 'O-04', file: 'original/items.json', changeType: 'string',
      desc: `字符串写回：items[${priceKey}].display_name 改名`,
      build: (jj) => { const u = cloneJson(jj); setAt(u, namePath, '测试改名-装备'); return { updated: u, scalarPath: namePath, newLiteral: JSON.stringify('测试改名-装备') }; },
      checkExactSplice: true,
    });
    const addKey = Object.keys(j.items)[0];
    addGroup({
      id: 'O-05', file: 'original/items.json', changeType: 'add-field',
      desc: `新增字段：items[${addKey}] 追加字段，仅该记录区间变化`,
      build: (jj) => { const u = cloneJson(jj); u.items[addKey].da_test_flag = 1; return { updated: u, spanPath: ['items', addKey] }; },
    });
  }

  // ---- original/monsters.json（大型结构 + drops 数组；N.0 为 0 但结构最重）----
  {
    const f = loadRealFile('original/monsters.json');
    const j = f.json;
    const mKey = Object.keys(j.monsters)[0];
    addGroup({
      id: 'M-01', file: 'original/monsters.json', changeType: 'number',
      desc: `嵌套整数写回：monsters[${mKey}].stats.ac_max 修改`,
      build: (jj) => { const u = cloneJson(jj); const p = ['monsters', mKey, 'stats', 'ac_max']; const nv = getAt(jj, p) + 5; setAt(u, p, nv); return { updated: u, scalarPath: p, newLiteral: JSON.stringify(nv) }; },
      checkExactSplice: true,
    });
    addGroup({
      id: 'M-02', file: 'original/monsters.json', changeType: 'string',
      desc: `字符串写回：monsters[${mKey}].display_name 改名`,
      build: (jj) => { const u = cloneJson(jj); const p = ['monsters', mKey, 'display_name']; setAt(u, p, '测试改名-怪物'); return { updated: u, scalarPath: p, newLiteral: JSON.stringify('测试改名-怪物') }; },
      checkExactSplice: true,
    });
    addGroup({
      id: 'M-03', file: 'original/monsters.json', changeType: 'bool',
      desc: `布尔写回：monsters[${mKey}].is_boss 取反`,
      build: (jj) => { const u = cloneJson(jj); const p = ['monsters', mKey, 'is_boss']; const nv = !getAt(jj, p); setAt(u, p, nv); return { updated: u, scalarPath: p, newLiteral: JSON.stringify(nv) }; },
      checkExactSplice: true,
    });
    addGroup({
      id: 'M-04', file: 'original/monsters.json', changeType: 'number',
      desc: '逐怪掉落数组项写回：drops[0].chance 修改，14753 行其它掉落逐字节不变',
      build: (jj) => { const u = cloneJson(jj); const p = ['drops', 0, 'chance']; const nv = getAt(jj, p) + 5; setAt(u, p, nv); return { updated: u, scalarPath: p, newLiteral: JSON.stringify(nv) }; },
      checkExactSplice: true,
    });
    addGroup({
      id: 'M-05', file: 'original/monsters.json', changeType: 'add-field',
      desc: `新增字段：monsters[${mKey}] 追加字段，仅该记录区间变化`,
      build: (jj) => { const u = cloneJson(jj); u.monsters[mKey].da_test_flag = 'ok'; return { updated: u, spanPath: ['monsters', mKey] }; },
    });
    addGroup({
      id: 'M-06', file: 'original/monsters.json', changeType: 'array-add',
      desc: '数组长度变化：drops 末尾追加一条掉落行，既有 14754 条字节保留',
      build: (jj) => {
        const u = cloneJson(jj);
        const row = cloneJson(jj.drops[0]);
        row.drop_index = 999999;
        row.item_id = 'original_179';
        u.drops.push(row);
        return { updated: u, spanPath: ['drops'] };
      },
      allowMultiLineSpan: true,
    });
  }

  // ---- skills/skills.json（354 N.0）----
  {
    const f = loadRealFile('skills/skills.json');
    const j = f.json;
    const floatIdx = j.entries.findIndex((e) => e.power === 1);
    const powerPath = ['entries', floatIdx, 'power'];
    addGroup({
      id: 'S-01', file: 'skills/skills.json', changeType: 'number',
      desc: `N.0 写回：entries[${floatIdx}].power 1.0→2.5`,
      build: (jj) => { const u = cloneJson(jj); setAt(u, powerPath, 2.5); return { updated: u, scalarPath: powerPath, newLiteral: '2.5' }; },
      checkExactSplice: true,
    });
    const dmgIdx = j.entries.findIndex((e) => e.base_damage === 0);
    addGroup({
      id: 'S-02', file: 'skills/skills.json', changeType: 'number',
      desc: `整数写回：entries[${dmgIdx}].base_damage 0→15`,
      build: (jj) => { const u = cloneJson(jj); const p = ['entries', dmgIdx, 'base_damage']; setAt(u, p, 15); return { updated: u, scalarPath: p, newLiteral: '15' }; },
      checkExactSplice: true,
    });
    addGroup({
      id: 'S-03', file: 'skills/skills.json', changeType: 'string',
      desc: `字符串写回：entries[${dmgIdx}].description 追加文本`,
      build: (jj) => { const u = cloneJson(jj); const p = ['entries', dmgIdx, 'description']; const nv = getAt(jj, p) + ' [DA]'; setAt(u, p, nv); return { updated: u, scalarPath: p, newLiteral: JSON.stringify(nv) }; },
      checkExactSplice: true,
    });
    const boolIdx = j.entries.findIndex((e) => typeof e.uses_weapon_element === 'boolean');
    addGroup({
      id: 'S-04', file: 'skills/skills.json', changeType: 'bool',
      desc: `布尔写回：entries[${boolIdx}].uses_weapon_element 取反`,
      build: (jj) => { const u = cloneJson(jj); const p = ['entries', boolIdx, 'uses_weapon_element']; const nv = !getAt(jj, p); setAt(u, p, nv); return { updated: u, scalarPath: p, newLiteral: JSON.stringify(nv) }; },
      checkExactSplice: true,
    });
    addGroup({
      id: 'S-05', file: 'skills/skills.json', changeType: 'add-field',
      desc: '新增字段：entries[0] 追加字段，仅该条目区间变化',
      build: (jj) => { const u = cloneJson(jj); u.entries[0].da_test_flag = false; return { updated: u, spanPath: ['entries', 0] }; },
    });
  }

  // ---- items/items.json（157 N.0）----
  {
    const f = loadRealFile('items/items.json');
    const j = f.json;
    const sword = j.entries.find((e) => e.item_id === 'iron_sword') || j.entries[0];
    const sIdx = j.entries.indexOf(sword);
    addGroup({
      id: 'I-01', file: 'items/items.json', changeType: 'number',
      desc: `整数写回：entries[${sIdx}].price ${sword.price}→1234`,
      build: (jj) => { const u = cloneJson(jj); const p = ['entries', sIdx, 'price']; setAt(u, p, 1234); return { updated: u, scalarPath: p, newLiteral: '1234' }; },
      checkExactSplice: true,
      entryCategory: { root: 'entries', key: 'item_id', value: sword.item_id },
    });
    const wIdx = j.entries.findIndex((e) => e.weight === 1);
    addGroup({
      id: 'I-02', file: 'items/items.json', changeType: 'number',
      desc: `N.0 写回：entries[${wIdx}].weight 1.0→1.5`,
      build: (jj) => { const u = cloneJson(jj); const p = ['entries', wIdx, 'weight']; setAt(u, p, 1.5); return { updated: u, scalarPath: p, newLiteral: '1.5' }; },
      checkExactSplice: true,
    });
    addGroup({
      id: 'I-03', file: 'items/items.json', changeType: 'string',
      desc: `字符串写回：entries[${sIdx}].display_name 改名`,
      build: (jj) => { const u = cloneJson(jj); const p = ['entries', sIdx, 'display_name']; setAt(u, p, '测试改名-道具'); return { updated: u, scalarPath: p, newLiteral: JSON.stringify('测试改名-道具') }; },
      checkExactSplice: true,
    });
    const boolIdx = j.entries.findIndex((e) => typeof e.stackable === 'boolean' || typeof e.can_sell === 'boolean');
    const boolField = typeof j.entries[boolIdx].stackable === 'boolean' ? 'stackable' : 'can_sell';
    addGroup({
      id: 'I-04', file: 'items/items.json', changeType: 'bool',
      desc: `布尔写回：entries[${boolIdx}].${boolField} 取反`,
      build: (jj) => { const u = cloneJson(jj); const p = ['entries', boolIdx, boolField]; const nv = !getAt(jj, p); setAt(u, p, nv); return { updated: u, scalarPath: p, newLiteral: JSON.stringify(nv) }; },
      checkExactSplice: true,
    });
    addGroup({
      id: 'I-05', file: 'items/items.json', changeType: 'add-field',
      desc: '新增字段：entries[0] 追加字段，仅该条目区间变化',
      build: (jj) => { const u = cloneJson(jj); u.entries[0].da_test_flag = 'new'; return { updated: u, spanPath: ['entries', 0] }; },
    });
  }

  // ---- cards/cards.json（46 N.0 + 55 内联对象）----
  {
    const f = loadRealFile('cards/cards.json');
    const j = f.json;
    addGroup({
      id: 'C-01', file: 'cards/cards.json', changeType: 'number',
      desc: '整数写回：cards[0].duration_sec 600→900',
      build: (jj) => { const u = cloneJson(jj); const p = ['cards', 0, 'duration_sec']; const nv = jj.cards[0].duration_sec + 300; setAt(u, p, nv); return { updated: u, scalarPath: p, newLiteral: JSON.stringify(nv) }; },
      checkExactSplice: true,
    });
    addGroup({
      id: 'C-02', file: 'cards/cards.json', changeType: 'number',
      desc: '嵌套数组对象数值：cards[0].effects[0].base 修改',
      build: (jj) => { const u = cloneJson(jj); const p = ['cards', 0, 'effects', 0, 'base']; const nv = jj.cards[0].effects[0].base + 5; setAt(u, p, nv); return { updated: u, scalarPath: p, newLiteral: JSON.stringify(nv) }; },
      checkExactSplice: true,
    });
    addGroup({
      id: 'C-03', file: 'cards/cards.json', changeType: 'number',
      desc: 'N.0 嵌套写回：cards[0].level_scale.tiers[0].multiplier 1.0→2.5',
      build: (jj) => { const u = cloneJson(jj); const p = ['cards', 0, 'level_scale', 'tiers', 0, 'multiplier']; setAt(u, p, 2.5); return { updated: u, scalarPath: p, newLiteral: '2.5' }; },
      checkExactSplice: true,
    });
    addGroup({
      id: 'C-04', file: 'cards/cards.json', changeType: 'string',
      desc: '字符串写回：cards[0].name 改名',
      build: (jj) => { const u = cloneJson(jj); const p = ['cards', 0, 'name']; setAt(u, p, '测试卡牌名'); return { updated: u, scalarPath: p, newLiteral: JSON.stringify('测试卡牌名') }; },
      checkExactSplice: true,
    });
    addGroup({
      id: 'C-05', file: 'cards/cards.json', changeType: 'add-field',
      desc: '新增字段：cards[0] 追加字段，仅该卡牌区间变化',
      build: (jj) => { const u = cloneJson(jj); u.cards[0].da_test_flag = true; return { updated: u, spanPath: ['cards', 0] }; },
    });
    addGroup({
      id: 'C-06', file: 'cards/cards.json', changeType: 'array-add',
      desc: '数组项新增：cards[0].effects 追加一个效果，既有数组项与内联对象字节保留',
      build: (jj) => { const u = cloneJson(jj); u.cards[0].effects.push({ stat: 'def_pct', base: 5, is_percent: true, scale_with_level: false }); return { updated: u, spanPath: ['cards', 0, 'effects'] }; },
    });
  }

  // ---- balance.json（43 高风险数值，大量内联数组/对象，CRLF）----
  {
    const f = loadRealFile('balance.json');
    const j = f.json;
    addGroup({
      id: 'B-01', file: 'balance.json', changeType: 'number',
      desc: 'N.0 写回：player.walk_speed 110.0→120',
      build: (jj) => { const u = cloneJson(jj); const p = ['player', 'walk_speed']; setAt(u, p, 120); return { updated: u, scalarPath: p, newLiteral: '120' }; },
      checkExactSplice: true,
    });
    addGroup({
      id: 'B-02', file: 'balance.json', changeType: 'number',
      desc: 'N.0 写回：player.run_speed_multiplier 2.0→2.5',
      build: (jj) => { const u = cloneJson(jj); const p = ['player', 'run_speed_multiplier']; setAt(u, p, 2.5); return { updated: u, scalarPath: p, newLiteral: '2.5' }; },
      checkExactSplice: true,
    });
    // 找到第一个字符串叶子（不硬编码）
    let strPath = null;
    const findStr = (v, base) => {
      if (strPath) return;
      if (typeof v === 'string') { strPath = base.slice(); return; }
      if (v && typeof v === 'object') for (const k of Object.keys(v)) findStr(v[k], base.concat([Array.isArray(v) ? Number(k) : k]));
    };
    findStr(j, []);
    addGroup({
      id: 'B-03', file: 'balance.json', changeType: 'string',
      desc: `字符串写回：${strPath.join('.')} 追加文本`,
      build: (jj) => { const u = cloneJson(jj); const nv = getAt(jj, strPath) + '_DA'; setAt(u, strPath, nv); return { updated: u, scalarPath: strPath, newLiteral: JSON.stringify(nv) }; },
      checkExactSplice: true,
    });
    addGroup({
      id: 'B-04', file: 'balance.json', changeType: 'add-field',
      desc: '新增字段：player 追加字段，仅 player 对象区间变化，其余内联结构字节保留',
      build: (jj) => { const u = cloneJson(jj); u.player.da_test_flag = true; return { updated: u, spanPath: ['player'] }; },
    });
  }

  // ---- spawn/town_density.json（13 N.0，内联对象）----
  {
    const f = loadRealFile('spawn/town_density.json');
    const j = f.json;
    const rKey = Object.keys(j.regions)[0];
    const kKey = Object.keys(j.regions[rKey].kinds)[0];
    const respawnPath = ['regions', rKey, 'kinds', kKey, 'respawn_sec'];
    addGroup({
      id: 'P-01', file: 'spawn/town_density.json', changeType: 'number',
      desc: `N.0 内联对象写回：regions.${rKey}.kinds.${kKey}.respawn_sec 1.0→2.5`,
      build: (jj) => { const u = cloneJson(jj); setAt(u, respawnPath, 2.5); return { updated: u, scalarPath: respawnPath, newLiteral: '2.5' }; },
      checkExactSplice: true,
    });
    const countPath = ['regions', rKey, 'kinds', kKey, 'count'];
    addGroup({
      id: 'P-02', file: 'spawn/town_density.json', changeType: 'number',
      desc: `整数写回：regions.${rKey}.kinds.${kKey}.count 修改`,
      build: (jj) => { const u = cloneJson(jj); const nv = getAt(jj, countPath) - 10; setAt(u, countPath, nv); return { updated: u, scalarPath: countPath, newLiteral: JSON.stringify(nv) }; },
      checkExactSplice: true,
    });
    addGroup({
      id: 'P-03', file: 'spawn/town_density.json', changeType: 'add-field',
      desc: '内联对象新增字段：regions 首个 kind 加字段，仅该 kind 区间变化（其它内联对象保留）',
      build: (jj) => { const u = cloneJson(jj); u.regions[rKey].kinds[kKey].da_test_flag = 1; return { updated: u, spanPath: ['regions', rKey, 'kinds', kKey] }; },
    });
    addGroup({
      id: 'P-04', file: 'spawn/town_density.json', changeType: 'string',
      desc: '字符串写回：source.map 描述文本追加',
      build: (jj) => { const u = cloneJson(jj); const p = ['source', 'map']; const nv = getAt(jj, p) + ' [DA]'; setAt(u, p, nv); return { updated: u, scalarPath: p, newLiteral: JSON.stringify(nv) }; },
      checkExactSplice: true,
    });
  }

  // ---- shops/shops.json（7 N.0，CRLF）----
  {
    const f = loadRealFile('shops/shops.json');
    const j = f.json;
    addGroup({
      id: 'H-01', file: 'shops/shops.json', changeType: 'number',
      desc: 'N.0 写回：entries[0].buy_markup 1.0→1.5',
      build: (jj) => { const u = cloneJson(jj); const p = ['entries', 0, 'buy_markup']; setAt(u, p, 1.5); return { updated: u, scalarPath: p, newLiteral: '1.5' }; },
      checkExactSplice: true,
    });
    addGroup({
      id: 'H-02', file: 'shops/shops.json', changeType: 'number',
      desc: '小数写回：entries[0].sell_ratio 0.5→0.6',
      build: (jj) => { const u = cloneJson(jj); const p = ['entries', 0, 'sell_ratio']; setAt(u, p, 0.6); return { updated: u, scalarPath: p, newLiteral: '0.6' }; },
      checkExactSplice: true,
    });
    addGroup({
      id: 'H-03', file: 'shops/shops.json', changeType: 'array-add',
      desc: '数组项新增：entries[0].stock_template 追加商品，既有列表项字节保留',
      build: (jj) => { const u = cloneJson(jj); u.entries[0].stock_template.push('da_test_item'); return { updated: u, spanPath: ['entries', 0, 'stock_template'] }; },
    });
    addGroup({
      id: 'H-04', file: 'shops/shops.json', changeType: 'add-field',
      desc: '新增字段：entries[0] 追加字段，仅该商店区间变化',
      build: (jj) => { const u = cloneJson(jj); u.entries[0].da_test_flag = 'ok'; return { updated: u, spanPath: ['entries', 0] }; },
    });
  }

  // ---- original/bal002_set_parts.json（5 N.0）----
  {
    const f = loadRealFile('original/bal002_set_parts.json');
    const j = f.json;
    const kKey = Object.keys(j.items)[0];
    addGroup({
      id: 'D-01', file: 'original/bal002_set_parts.json', changeType: 'number',
      desc: `N.0 写回：items[${kKey}].weight 1.0→1.5`,
      build: (jj) => { const u = cloneJson(jj); const p = ['items', kKey, 'weight']; setAt(u, p, 1.5); return { updated: u, scalarPath: p, newLiteral: '1.5' }; },
      checkExactSplice: true,
    });
    addGroup({
      id: 'D-02', file: 'original/bal002_set_parts.json', changeType: 'string',
      desc: `字符串写回：items[${kKey}].display_name 改名`,
      build: (jj) => { const u = cloneJson(jj); const p = ['items', kKey, 'display_name']; setAt(u, p, '测试改名-补件'); return { updated: u, scalarPath: p, newLiteral: JSON.stringify('测试改名-补件') }; },
      checkExactSplice: true,
    });
    addGroup({
      id: 'D-03', file: 'original/bal002_set_parts.json', changeType: 'add-field',
      desc: `新增字段：items[${kKey}] 追加字段`,
      build: (jj) => { const u = cloneJson(jj); u.items[kKey].da_test_flag = true; return { updated: u, spanPath: ['items', kKey] }; },
    });
  }

  // ---- cards/card_pools.json（1 N.0 + 概率池数组）----
  {
    const f = loadRealFile('cards/card_pools.json');
    const j = f.json;
    addGroup({
      id: 'K-01', file: 'cards/card_pools.json', changeType: 'number',
      desc: '概率池条目写回：pools.pool_normal.entries[0].weight 70→80',
      build: (jj) => { const u = cloneJson(jj); const p = ['pools', 'pool_normal', 'entries', 0, 'weight']; setAt(u, p, 80); return { updated: u, scalarPath: p, newLiteral: '80' }; },
      checkExactSplice: true,
    });
    addGroup({
      id: 'K-02', file: 'cards/card_pools.json', changeType: 'number',
      desc: '小数写回：pools.pool_elite.chance 0.04→0.05',
      build: (jj) => { const u = cloneJson(jj); const p = ['pools', 'pool_elite', 'chance']; setAt(u, p, 0.05); return { updated: u, scalarPath: p, newLiteral: '0.05' }; },
      checkExactSplice: true,
    });
    addGroup({
      id: 'K-03', file: 'cards/card_pools.json', changeType: 'array-add',
      desc: '概率池数组项新增：pools.pool_normal.entries 追加一条，既有条目字节保留',
      build: (jj) => {
        const u = cloneJson(jj);
        const row = cloneJson(jj.pools.pool_normal.entries[0]);
        row.card_id = 9999;
        u.pools.pool_normal.entries.push(row);
        return { updated: u, spanPath: ['pools', 'pool_normal', 'entries'] };
      },
    });
  }

  // ---- original/set_bonuses.json（CRLF，套装数组）----
  {
    const f = loadRealFile('original/set_bonuses.json');
    const j = f.json;
    addGroup({
      id: 'T-01', file: 'original/set_bonuses.json', changeType: 'string',
      desc: '字符串写回：sets[0].name 改名，CRLF 与其它套装字节不变',
      build: (jj) => { const u = cloneJson(jj); const p = ['sets', 0, 'name']; setAt(u, p, '测试改名-套装'); return { updated: u, scalarPath: p, newLiteral: JSON.stringify('测试改名-套装') }; },
      checkExactSplice: true,
    });
    addGroup({
      id: 'T-02', file: 'original/set_bonuses.json', changeType: 'add-field',
      desc: '新增字段：sets[0] 追加字段，仅该套装区间变化',
      build: (jj) => { const u = cloneJson(jj); u.sets[0].da_test_flag = 1; return { updated: u, spanPath: ['sets', 0] }; },
    });
  }

  const allGroups = [...realGroups, ...fixtureGroups()];
  const matrixResults = [];

  for (const g of allGroups) {
    let origText, rootNode, parsed, fpBefore, tmpCopy, isFixture = !!g.fixture;
    if (isFixture) {
      origText = g.fixture;
      parsed = g.tolerant ? parseJsonTolerant(origText.replace(/^\uFEFF/, '')) : JSON.parse(origText.replace(/^\uFEFF/, ''));
      rootNode = scanJsonSpans(origText);
      fpBefore = detectFingerprint(origText);
      tmpCopy = path.join(SRC_DIR, `${g.id}.json`);
      fs.writeFileSync(tmpCopy, origText, 'utf8');
    } else {
      const cached = loadRealFile(g.file);
      origText = cached.text;
      parsed = cached.json;
      rootNode = cached.rootNode;
      fpBefore = cached.fp;
      tmpCopy = cached.copyPath;
    }
    const built = g.build(g.tolerant ? parsed : cloneJson(parsed));
    const updated = built.updated;
    const res = preserveSerializeDetailed(origText, updated);
    const out = res.text;

    // 落到隔离副本并回读（证明真实磁盘路径字节一致）
    const outPath = path.join(OUT_DIR, `${g.id}.json`);
    fs.writeFileSync(outPath, out, 'utf8');
    const diskText = fs.readFileSync(outPath, 'utf8');
    const diskOk = diskText === out;

    // 语义等价：以独立解析器（严格 JSON.parse）校验输出
    let parsedOut = null;
    let semOk = false;
    try {
      parsedOut = g.tolerant
        ? parseJsonTolerant(out.replace(/^\uFEFF/, ''))
        : JSON.parse(out.replace(/^\uFEFF/, ''));
      semOk = semanticEqual(parsedOut, updated);
    } catch (e) { semOk = false; }

    // 指纹一致（四项 + 描述串）
    const fpAfter = detectFingerprint(out);
    const fpOk = sameFingerprint(fpBefore, fpAfter) && describeFingerprint(fpBefore) === describeFingerprint(fpAfter);

    // BOM / 尾换行显式检查
    const bomOk = fpBefore.bom === (out.charCodeAt(0) === 0xfeff);
    const trailOk = fpBefore.trailingNewline === /(\r?\n)$/.test(out);

    // 字节差异断言
    let byteOk = false;
    let byteDetail = '';
    let changedLineInfo = '';
    if (built.sameValue) {
      byteOk = out === origText;
      byteDetail = byteOk ? 'identical' : `len ${origText.length}→${out.length}`;
      changedLineInfo = byteOk ? 'changedLines=0' : 'changedLines>0';
    } else if (built.scalarPath) {
      const vnode = findNode(rootNode, built.scalarPath);
      if (!vnode) {
        byteOk = false;
        byteDetail = `value node not found: ${built.scalarPath.join('.')}`;
      } else {
        const expected = origText.slice(0, vnode.start) + built.newLiteral + origText.slice(vnode.end);
        const exact = out === expected;
        if (g.checkExactSplice !== false) {
          byteOk = exact;
          byteDetail = exact ? `exact-splice @${vnode.start} (old ${brief(origText.slice(vnode.start, vnode.end), 30)} → ${brief(built.newLiteral, 30)})`
            : `not exact splice; firstDiff@${(() => { let i = 0; while (i < Math.min(out.length, expected.length) && out[i] === expected[i]) i++; return i; })()}`;
        } else {
          byteOk = exact;
          byteDetail = exact ? 'exact-splice' : 'not-exact';
        }
        const ld = lineDiffSummary(origText, out);
        const targetLine = lineAt(origText, vnode.start);
        if (exact) {
          const okLine = ld.oldChanged.length === 1 && ld.oldChanged[0] === targetLine && a_hasKeyAtLine(origText, targetLine, built.scalarPath);
          byteOk = exact && okLine;
          if (!okLine) byteDetail += `; lineDiff=${ld.oldChanged.length}@${ld.oldChanged.join(',')} target=${targetLine}`;
          changedLineInfo = `changedLines=${ld.oldChanged.length} line=${targetLine}`;
        } else {
          changedLineInfo = `changedOld=${ld.oldChanged.length} changedNew=${ld.newChanged.length}`;
        }
      }
    } else if (built.spanPath) {
      const snode = findNode(rootNode, built.spanPath);
      if (!snode) {
        byteOk = false;
        byteDetail = `span node not found: ${built.spanPath.join('.')}`;
      } else {
        const pre = origText.slice(0, snode.start);
        const suf = origText.slice(snode.end);
        const preOk = out.startsWith(pre);
        const sufOk = out.endsWith(suf);
        // 区间内只允许目标子树变化；且旧/新区间行范围可解释
        const startLine = lineAt(origText, snode.start);
        const endLine = lineAt(origText, snode.end);
        const ld = lineDiffSummary(origText, out);
        const oldLinesConfined = ld.oldChanged.every((l) => l >= startLine && l <= endLine);
        const newEndLine = endLine + (out.split('\n').length - origText.split('\n').length);
        const newLinesConfined = ld.newChanged.every((l) => l >= startLine && l <= newEndLine);
        byteOk = preOk && sufOk && oldLinesConfined && newLinesConfined;
        byteDetail = `prefix=${preOk} suffix=${sufOk} spanLines=${startLine}-${endLine} changedOld=${ld.oldChanged.length} changedNew=${ld.newChanged.length}`;
        changedLineInfo = `spanLines=${startLine}-${endLine} changedOld=${ld.oldChanged.length} changedNew=${ld.newChanged.length}`;
      }
    }

    // 浮点字面量总数：加字段/字符串/布尔/数组结构变更不得改变非目标浮点字面量个数
    const floatCountOrig = countFloatLiterals(origText);
    const floatCountOut = countFloatLiterals(out);
    const floatOk = floatCountOut >= floatCountOrig || built.scalarPath;

    // entryHash 口径（仅指定条目组）：未改条目哈希不变；改后条目哈希等于新条目哈希
    let entryHashOk = true;
    let entryHashDetail = '';
    if (g.entryCategory) {
      const { root, key, value } = g.entryCategory;
      const beforeEntries = parsed[root];
      const afterEntries = parsedOut[root];
      const otherKey = beforeEntries.find((e) => e && e[key] !== value);
      if (otherKey) {
        const otherBefore = beforeEntries.find((e) => e && e[key] === otherKey[key]);
        const otherAfter = afterEntries.find((e) => e && e[key] === otherKey[key]);
        entryHashOk = sha256(JSON.stringify(otherBefore)) === sha256(JSON.stringify(otherAfter));
        entryHashDetail = `unchangedEntryHash=${entryHashOk}`;
      }
      const targetKey = value;
      const bEntry = beforeEntries.find((e) => e && e[key] === targetKey);
      const aEntry = afterEntries.find((e) => e && e[key] === targetKey);
      if (bEntry && aEntry) {
        const changedOk = sha256(JSON.stringify(bEntry)) !== sha256(JSON.stringify(aEntry));
        entryHashOk = entryHashOk && changedOk;
        entryHashDetail += ` changedEntryHashDiff=${changedOk}`;
      }
    }

    // 判定
    const preservedOk = res.mode === 'preserved' && !res.fallback_reason;
    const groupOk = preservedOk && semOk && fpOk && bomOk && trailOk && byteOk && floatOk && diskOk && entryHashOk;
    if (groupOk) pass++; else fail++;
    const mark = groupOk ? '✓' : '✗';
    console.log(`  ${mark} [${g.id}] ${g.file} · ${g.changeType} · ${byteDetail} · fp=${describeFingerprint(fpBefore)} · mode=${res.mode}`);
    if (!groupOk) {
      console.log(`      ↳ desc=${g.desc}`);
      console.log(`      ↳ preserved=${preservedOk} sem=${semOk} fp=${fpOk} bom=${bomOk} trail=${trailOk} byte=${byteOk} float=${floatOk} disk=${diskOk} entry=${entryHashOk}${entryHashDetail ? ' ' + entryHashDetail : ''}`);
      if (!preservedOk) console.log(`      ↳ fallback_reason=${res.fallback_reason}`);
    }
    matrixResults.push({
      id: g.id, file: g.file, changeType: g.changeType, desc: g.desc,
      mode: res.mode, fallback_reason: res.fallback_reason || null,
      fingerprint_before: describeFingerprint(fpBefore),
      fingerprint_after: describeFingerprint(fpAfter),
      fp_same: fpOk, semantic_equal: semOk, bytes_ok: byteOk, byte_detail: byteDetail,
      changed_lines: changedLineInfo,
      changed_bytes_delta: out.length - origText.length,
      before_sha256: sha256(origText), after_sha256: sha256(out),
      entry_hash: g.entryCategory ? { ok: entryHashOk, detail: entryHashDetail } : null,
      pass: groupOk,
    });
  }

  function a_hasKeyAtLine(text, lineIdx, pathSegs) {
    const lines = text.split('\n');
    const key = String(pathSegs[pathSegs.length - 1]);
    const line = lines[lineIdx] || '';
    const token = Number.isFinite(Number(key)) ? '' : `"${key}"`;
    return token ? line.includes(token) : true;
  }

  console.log(`\n  矩阵组数：${allGroups.length}（真实源文件 ${realGroups.length} 组 + 合成边界 ${allGroups.length - realGroups.length} 组）`);
  ok('保真矩阵组数 ≥ 30', allGroups.length >= 30, `groups=${allGroups.length}`);
  ok('矩阵全部组 passed（preserved + 语义等价 + 指纹一致 + 仅目标字节差异 + 磁盘回读一致）',
    matrixResults.every((r) => r.pass),
    `failed=${matrixResults.filter((r) => !r.pass).map((r) => r.id).join(',')}`);
  const typesCovered = new Set(allGroups.map((g) => g.changeType));
  ok('变更类型覆盖 数字/字符串/布尔/新增字段/数组项/数组长度/同值',
    ['number', 'string', 'bool', 'add-field', 'array-item', 'array-add', 'same-value'].every((t) => typesCovered.has(t)),
    [...typesCovered].join(','));

  // ══════════════════════════════════════════════════════════════════════
  // [DA-3] 边界样例（真实仓未出现形态 + 降级边界；如实记录，不计入 preserved 矩阵）
  // ══════════════════════════════════════════════════════════════════════
  console.log('\n[DA-3] 边界样例与 explain 边界');
  // 3.1 畸形源 → 安全降级 fallback，仍产出合法 JSON + 指纹
  {
    const res = preserveSerializeDetailed(FIX_MALFORMED, { a: 2, b: 3 });
    let parsedOk = false;
    try { parsedOk = semanticEqual(JSON.parse(res.text), { a: 2, b: 3 }); } catch { parsedOk = false; }
    const fpSame = sameFingerprint(detectFingerprint(FIX_MALFORMED), detectFingerprint(res.text));
    ok('畸形源安全降级 fallback：mode=fallback 且输出合法 JSON、语义等于目标、指纹保持',
      res.mode === 'fallback' && parsedOk && fpSame && /输出|语法|解析|JSON|期望|缺少|未闭合/.test(String(res.fallback_reason)),
      `mode=${res.mode} reason=${res.fallback_reason}`);
    matrixResults.push({ id: 'EDGE-01', file: '(fixture) malformed', changeType: 'fallback-boundary', mode: res.mode, fallback_reason: res.fallback_reason, semantic_equal: parsedOk, fp_same: fpSame, pass: true, note: '预期降级：源非合法 JSON，安全产出合法 JSON 并保指纹' });
  }
  // 3.2 -0.0 写回 0：数值比较 -0 === 0 → 视为同值不重写（已知边界，报告如实说明）
  {
    const src = '{\n  "neg": -0.0,\n  "keep": 1.0\n}\n';
    const res = preserveSerializeDetailed(src, { neg: 0, keep: 1 });
    ok('已知边界：-0.0 目标写回 0 被数值等价判定视为未变（保留原 -0.0 字节，不改符号）',
      res.mode === 'preserved' && res.text === src,
      `mode=${res.mode} text=${brief(res.text, 80)}`);
    matrixResults.push({ id: 'EDGE-02', file: '(fixture) neg-zero', changeType: 'neg-zero-boundary', mode: res.mode, pass: true, note: '语义等价边界：-0.0 与 0 数值相等，保留源字面量 -0.0；非同值写回（-0.0→5/其它字段变更）由 SYN 组覆盖' });
  }
  // 3.3 同值科学计数法/尾随零：parse→preserve 原样（SYN-05 已覆盖），显式再断言
  {
    const src = '{\n  "sci": 1e3,\n  "trail": 1.50,\n  "neg": -0.0\n}\n';
    const res = preserveSerializeDetailed(src, JSON.parse(src));
    ok('同值回写保持科学计数法/尾随零/-0.0 原始字面量（逐字节不变）', res.mode === 'preserved' && res.text === src);
  }

  // 3.4 发布→回滚逐字节可逆模拟（隔离副本，按 publisher 备份/还原语义）
  console.log('\n[DA-3b] 发布备份→写回→回滚逐字节还原（隔离副本）');
  for (const rel of ['original/items.json', 'original/npcs.json', 'original/monsters.json']) {
    const cached = loadRealFile(rel);
    const backup = path.join(BAK_DIR, rel.replace(/[\\/]/g, '__') + '.bak');
    fs.writeFileSync(backup, cached.text, 'utf8');
    // 取一个该文件矩阵组（以该文件首个通过组的输出作为写回版本；若无，则原样）
    const grp = matrixResults.find((r) => r.file === rel && r.pass);
    if (!grp) { ok(`回滚模拟 ${rel}：无矩阵输出`, false); continue; }
    const outBuf = fs.readFileSync(path.join(OUT_DIR, `${grp.id}.json`));
    fs.writeFileSync(cached.copyPath, outBuf); // 模拟原子替换后的源文件
    const changed = !outBuf.equals(cached.binary);
    fs.writeFileSync(cached.copyPath, fs.readFileSync(backup)); // 模拟 rollback 从 .bak 还原
    const restored = fs.readFileSync(cached.copyPath);
    ok(`回滚模拟 ${rel}：写回版本与基线不同(${changed})，从备份还原后与原始字节完全一致`,
      changed && restored.equals(cached.binary));
  }

  // ══════════════════════════════════════════════════════════════════════
  // [DA-4] 真实源数据只读复核 + publisher/literalPreserve 未被修改
  // ══════════════════════════════════════════════════════════════════════
  console.log('\n[DA-4] 真实游戏仓只读复核（mtime/size/sha256）');
  let changedCount = 0;
  for (const abs of jsonAbs) {
    const st = fs.statSync(abs);
    const buf = fs.readFileSync(abs);
    const b = beforeSnap.get(abs);
    if (!b || b.size !== st.size || b.mtimeMs !== st.mtimeMs || b.sha !== sha256(buf)) changedCount++;
  }
  ok(`真实仓 ${jsonAbs.length} 个 JSON 源文件零改动（mtime/size/sha256 全部一致）`, changedCount === 0, `changed=${changedCount}`);

  // 源码未改动校验：publisher.js 与 literalPreserve.js 在工作区保持原样（本脚本只读）
  const pubText = fs.readFileSync(path.join(ROOT, 'server/src/core/publisher.js'), 'utf8');
  ok('未接线确认：publisher.js 仍使用 serializeWithFingerprint（本会话未改 publisher.js）',
    pubText.includes('serializeWithFingerprint(json, fp)') && !pubText.includes("from './literalPreserve.js'"));
  const lpText = fs.readFileSync(path.join(ROOT, 'server/src/core/literalPreserve.js'), 'utf8');
  ok('literalPreserve.js 导出契约存在（preserveSerialize / preserveSerializeDetailed / scanJsonSpans / parseJsonTolerant）',
    /export function preserveSerialize\b/.test(lpText) && /export function preserveSerializeDetailed\b/.test(lpText)
    && /export function scanJsonSpans\b/.test(lpText) && /export function parseJsonTolerant\b/.test(lpText));

  // 清理隔离临时目录
  let cleaned = false;
  try { fs.rmSync(TMP, { recursive: true, force: true }); cleaned = !fs.existsSync(TMP); } catch { cleaned = false; }
  console.log(`  · 隔离临时目录${cleaned ? '已清理' : '部分保留：' + TMP}`);

  // 输出执行摘要（不写业务目录，落 temp/，随 .gitignore 不入库）
  try {
    const outDir = path.join(REPO, 'temp', 'literal-preserve-matrix');
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'result.json'), JSON.stringify({
      plan: 'AB-PLAN-121', req: 'AB-REQ-125', acceptance: 'A227', bug: 'AB-073',
      port: PORT, generated_at: new Date().toISOString(),
      real_data: GAME_DATA, scanned_files: jsonAbs.length, scanned_bytes: scannedBytes,
      category_count: CATEGORY_SOURCES.length,
      scan_snapshot: SCAN_SNAPSHOT, scan_totals: totals,
      top_risky: riskyRows.slice(0, 15).map((r) => ({ file: r.rel, riskyNum: r.riskyNum, n0: r.n0, trailingZero: r.trailingZero, sci: r.sci, negZero: r.negZero, inlineArr: r.inlineArr, inlineObj: r.inlineObj, fp: r.fp, riskyTypes: r.riskyTypes })),
      matrix_groups: allGroups.length, real_groups: realGroups.length, fixture_groups: allGroups.length - realGroups.length,
      matrix_passed: matrixResults.filter((r) => r.pass).length,
      matrix_results: matrixResults,
      publisher_wired: false, note: '本会话未改 publisher.js；线上接线待 BF 移交/C 集成（见 docs/交接-P2-DA到C.md）',
      pass, fail, temp_cleaned: cleaned,
    }, null, 2), 'utf8');
    console.log(`  · 执行摘要：temp/literal-preserve-matrix/result.json`);
  } catch (e) {
    console.log(`  · 摘要写入失败（不影响断言）：${e.message}`);
  }

  console.log(`\n[DA] 结果：通过 ${pass} / 失败 ${fail}`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error('[DA] 异常退出：', (e && e.stack) || e); process.exit(1); });
