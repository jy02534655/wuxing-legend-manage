// tests/data_authoritative_drill.test.mjs — 会话 CR（AB-PLAN-112 / AB-REQ-116 / A218）
// 数据缺陷权威修复预演：在 os.tmpdir() 隔离副本上按 BL 推荐生成 AB-047/048/051/053 四类可审查补丁与字节级 diff，
// 验算逐怪掉落概率归一 / meta 统计与 Σ drop_row_count / Godot float()/int() 读取兼容，并运行游戏仓只读 GUT 回归。
// 硬红线：不改真实游戏仓源文件、不擅自落地未确认权威值、不重启 5280；隔离副本执行后清理。
// 用法：node asset-board/tests/data_authoritative_drill.test.mjs
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectFingerprint, sameFingerprint } from '../server/src/core/formatFingerprint.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const WORKSPACE = path.resolve(ROOT, '..');
const GAME = process.env.CR_GAME_PROJECT || 'E:/游戏/我的传奇';
const GODOT = process.env.CR_GODOT_BIN || process.env.GODOT_BIN || 'E:/Tools/Godot472/Godot_v4.7.2-stable_win64_console.exe';
const PORT = Number(process.env.CR_PORT || 5204);
const LIVE_BASE = (process.env.LIVE_BASE || 'http://127.0.0.1:5280').replace(/\/+$/, '');
const DEVBOARD_BASE = (process.env.DEVBOARD_BASE || 'http://127.0.0.1:5180/api').replace(/\/+$/, '');
const DEV_PROJECT = process.env.DEVBOARD_PROJECT_ID || 'proj_e0d471e8-1093-4c53-b16d-c9a47feca098';
const PLAN_ID = 'plan_41166926-6545-4e97-8fdc-1a3c858195d1';

const REPORT_PATH = path.join(WORKSPACE, 'reports', '数据缺陷权威修复预演-2026-12-30.md');
const HANDOFF_PATH = path.join(WORKSPACE, 'docs', '交接-P2-CR到C.md');
const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-cr-'));
const WORK_DATA = path.join(SANDBOX, 'resources', 'data');
const PATCH_ROOT = path.join(SANDBOX, 'patches');
const GODOT_PROJECT = path.join(SANDBOX, 'godot_probe');

const SOURCE_FILES = [
  'original/monsters.json',
  'original/items.json',
  'original/npcs.json',
  'npcs/npcs.json',
  'shops/shops.json',
  'drops/drops.json',
  'quests/quests.json',
];
const GAME_READ_SCRIPTS = [
  'scripts/core/g_monster_rewards.gd',
  'scripts/core/g_original_monster_table.gd',
  'scripts/core/g_monster_combat_stats.gd',
  'scripts/core/g_loot_service.gd',
  'scripts/entities/ls_npc_base.gd',
  'scripts/entities/ls_shop_npc.gd',
  'scripts/core/g_auto_player.gd',
];
const GUT_SCRIPT_FILES = [
  'tests/unit/test_monsters_meta.gd',
  'tests/unit/test_monster_rewards.gd',
  'tests/unit/test_monster_combat_stats.gd',
  'tests/unit/test_original_shops.gd',
  'tests/unit/test_npc_shop_repair_routing.gd',
];

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const shaBuf = (b) => crypto.createHash('sha256').update(b).digest('hex');
const shaFile = (p) => shaBuf(fs.readFileSync(p));
const readText = (p) => fs.readFileSync(p, 'utf8');
const readJson = (p) => JSON.parse(readText(p).replace(/^\uFEFF/, ''));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
async function ext(url, timeoutMs = 1500) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    const text = await r.text();
    let body; try { body = JSON.parse(text); } catch { body = { raw: text }; }
    return { status: r.status, ok: r.ok, body };
  } catch (e) { return { status: 0, ok: false, body: { error: String(e && e.message || e) } }; }
}
function listOfBody(body) {
  if (!body) return [];
  const d = body.data !== undefined ? body.data : body;
  if (Array.isArray(d)) return d;
  if (d && Array.isArray(d.items)) return d.items;
  if (Array.isArray(body.items)) return body.items;
  return [];
}

// ── 概率模型：与 scripts/core/g_monster_rewards.gd 现行实现一致 ──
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

const STAT_FIELDS = ['ac_max', 'ac_min', 'accuracy', 'agility', 'luck', 'mac_max', 'mac_min', 'max_dc', 'max_health', 'max_mc', 'max_sc', 'min_dc', 'min_mc', 'min_sc'];

function snapshotFiles(base, rels) {
  const out = {};
  for (const rel of rels) {
    const p = path.join(base, rel);
    const st = fs.statSync(p);
    out[rel] = { sha256: shaFile(p), size: st.size, mtimeMs: st.mtimeMs };
  }
  return out;
}
function gitStatusOf(rels) {
  const res = spawnSync('git', ['-C', GAME, 'status', '--porcelain', '--', ...rels], { encoding: 'utf8', timeout: 30000 });
  return res.status === 0 ? res.stdout : `ERR:${res.status}:${(res.stderr || '').slice(0, 200)}`;
}

function writeNote(dir, name, text) {
  const p = path.join(dir, name);
  fs.writeFileSync(p, text);
  return { path: p, bytes: Buffer.byteLength(text, 'utf8'), sha256: shaBuf(Buffer.from(text, 'utf8')) };
}
function gitDiff(dir, oldRel, newRel) {
  const res = spawnSync('git', ['-c', 'core.quotepath=false', 'diff', '--no-index', '--no-color', '--unified=3', '--', oldRel, newRel], {
    cwd: dir, encoding: 'utf8', timeout: 120000, maxBuffer: 128 * 1024 * 1024,
  });
  if (res.status === 1 || res.status === 0) return res.stdout || '';
  throw new Error('git diff failed: ' + (res.stderr || '').slice(0, 300));
}
function makePatchPair(bug, filename, oldText, newText) {
  const dir = path.join(PATCH_ROOT, bug);
  fs.mkdirSync(path.join(dir, 'old'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'new'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'old', filename), oldText);
  fs.writeFileSync(path.join(dir, 'new', filename), newText);
  const oldRel = `old/${filename}`;
  const newRel = `new/${filename}`;
  const diff = gitDiff(dir, oldRel, newRel);
  const diffName = `${filename}.diff`;
  fs.writeFileSync(path.join(dir, diffName), diff);
  const added = (diff.match(/^\+(?!\+\+)/gm) || []).length;
  const removed = (diff.match(/^-(?!--)/gm) || []).length;
  const hunks = (diff.match(/^@@ /gm) || []).length;
  return {
    dir, oldPath: path.join(dir, oldRel), newPath: path.join(dir, newRel),
    diffPath: path.join(dir, diffName), diff, diffName,
    oldBytes: Buffer.byteLength(oldText, 'utf8'), newBytes: Buffer.byteLength(newText, 'utf8'),
    oldLines: oldText.split('\n').length, newLines: newText.split('\n').length,
    added, removed, hunks,
  };
}

// 复刻 tests/unit/test_monsters_meta.gd 的 live 统计契约（AB-049），验证去重补丁同步重算 meta 后仍满足 GUT 约束
function validateMonsterMetaContract(j, rawText) {
  const errors = [];
  const meta = j.meta || {};
  const monsters = j.monsters || {};
  const drops = j.drops || [];
  const orphans = j.orphan_drops || [];
  const orphanStats = j.orphan_monster_stats || [];
  const expectedKeys = ['schema', 'snapshot', 'source', 'monster_count', 'drop_row_count', 'valid_drop_row_count', 'orphan_drop_rows', 'drop_monster_count',
    'monsters_with_stats', 'monsters_without_stats', 'monsters_missing_health', 'monster_stat_row_count', 'orphan_monster_stat_rows',
    'disabled_drop_rows', 'disabled_drop_reasons', 'part_only_drop_rows', 'field_missing', 'missing_drop_item_refs', 'cross_check', 'monster_rewards_compat'];
  if (!eq(Object.keys(meta), expectedKeys)) errors.push('meta key order/keys');
  const dropMonsterIds = new Set(drops.map((d) => Number(d.original_monster_id)));
  const disabledReasons = {};
  let partOnly = 0;
  let totalStatsRows = 0;
  const referenced = new Set();
  for (const d of drops) {
    if (d.part_only === true) partOnly++;
    if (d.enabled !== true) {
      const r = String(d.disabled_reason || '');
      disabledReasons[r] = (disabledReasons[r] || 0) + 1;
    }
    referenced.add(Number(d.original_item_id));
  }
  const idsByStats = { null: [], empty: [] };
  const missingHealth = [];
  const missingFields = {};
  const fieldMap = { name: 'MonsterName', level: 'Level', experience: 'Experience', image: 'Image' };
  for (const [k, mo] of Object.entries(monsters)) {
    const sr = mo.stats_raw || [];
    totalStatsRows += sr.length;
    if (sr.length === 0) idsByStats.null.push(Number(k));
    else idsByStats.empty.push(Number(k));
    if (Number((mo.stats || {}).max_health || 0) <= 0) missingHealth.push(Number(k));
    const sf = mo.source_fields || {};
    for (const [f, src] of Object.entries(fieldMap)) {
      if (String(sf[src] ?? '').trim() === '') missingFields[f] = (missingFields[f] || 0) + 1;
    }
  }
  idsByStats.empty.sort((a, b) => a - b);
  missingHealth.sort((a, b) => a - b);
  const expected = {
    monster_count: Object.keys(monsters).length,
    drop_row_count: drops.length + orphans.length,
    valid_drop_row_count: drops.length,
    orphan_drop_rows: orphans.length,
    drop_monster_count: dropMonsterIds.size,
    monsters_with_stats: idsByStats.empty.length,
    monster_stat_row_count: totalStatsRows + orphanStats.length,
    orphan_monster_stat_rows: orphanStats.length,
    disabled_drop_rows: Object.values(disabledReasons).reduce((a, b) => a + b, 0),
    part_only_drop_rows: partOnly,
  };
  for (const [k, v] of Object.entries(expected)) if (Number(meta[k]) !== Number(v)) errors.push(`meta.${k} ${meta[k]} != ${v}`);
  if (!eq((meta.monsters_without_stats || []).map(Number), idsByStats.null.sort((a, b) => a - b))) errors.push('monsters_without_stats');
  if (!eq((meta.monsters_missing_health || []).map(Number), missingHealth)) errors.push('monsters_missing_health');
  if (!eq((meta.missing_drop_item_refs || []).map(Number), [...referenced].sort((a, b) => a - b))) errors.push('missing_drop_item_refs');
  if (!eq(meta.disabled_drop_reasons || {}, disabledReasons)) errors.push('disabled_drop_reasons');
  if (!eq(meta.field_missing || {}, missingFields)) errors.push('field_missing');
  const fp = detectFingerprint(rawText);
  if (!sameFingerprint(fp, { indent: '\t', eol: '\n', trailingNewline: false, bom: false })) errors.push('fingerprint');
  if (JSON.stringify(j, null, '\t') !== rawText) errors.push('roundtrip serialization');
  return { errors, expected };
}

async function runGodotProbe() {
  fs.mkdirSync(path.join(GODOT_PROJECT, 'data', 'drops'), { recursive: true });
  fs.writeFileSync(path.join(GODOT_PROJECT, 'project.godot'), 'config_version=5\n\n[application]\nconfig/name="CRProbe"\n');
  fs.copyFileSync(path.join(PATCH_ROOT, 'AB-047', 'new', 'monsters.json'), path.join(GODOT_PROJECT, 'data', 'monsters.json'));
  fs.copyFileSync(path.join(PATCH_ROOT, 'AB-051', 'new', 'npcs.json'), path.join(GODOT_PROJECT, 'data', 'npcs.json'));
  fs.copyFileSync(path.join(WORK_DATA, 'original', 'items.json'), path.join(GODOT_PROJECT, 'data', 'items.json'));
  fs.copyFileSync(path.join(WORK_DATA, 'shops', 'shops.json'), path.join(GODOT_PROJECT, 'data', 'shops.json'));
  fs.copyFileSync(path.join(WORK_DATA, 'drops', 'drops.json'), path.join(GODOT_PROJECT, 'data', 'drops', 'drops.json'));
  const probe = `extends SceneTree

func _init() -> void:
\tvar errs: Array = []
\tvar m: Variant = JSON.parse_string(FileAccess.get_file_as_string("res://data/monsters.json"))
\tif not (m is Dictionary):
\t\terrs.append("monsters parse failed")
\t\treturn
\tvar drops: Array = m.get("drops", [])
\tvar meta: Dictionary = m.get("meta", {})
\tvar monsters: Dictionary = m.get("monsters", {})
\tvar seen: Dictionary = {}
\tvar dup_sigs: int = 0
\tvar all_float_ok: bool = true
\tfor row in drops:
\t\tvar chance: int = int(row.get("chance", 0))
\t\tvar amount: int = int(row.get("amount", 0))
\t\tvar drop_set: int = int(row.get("drop_set", 0))
\t\tvar fc: float = float(row.get("chance", 0))
\t\tvar fa: float = float(row.get("amount", 0))
\t\tvar fs: float = float(row.get("drop_set", 0))
\t\tif not is_finite(fc) or not is_finite(fa) or not is_finite(fs):
\t\t\tall_float_ok = false
\t\t\terrs.append("drop float non-finite")
\t\tif int(fc) != chance or int(fa) != amount or int(fs) != drop_set:
\t\t\terrs.append("float/int mismatch")
\t\tvar sig: String = "%s#%s#%s#%s#%s#%s#%s#%s" % [str(row.get("original_monster_id", "")), str(row.get("drop_set", "")), str(row.get("original_item_id", "")), str(row.get("chance", "")), str(row.get("amount", "")), str(row.get("enabled", false)), str(row.get("part_only", false)), str(row.get("easter_event", false))]
\t\tif seen.has(sig):
\t\t\tdup_sigs += 1
\t\telse:
\t\t\tseen[sig] = true
\tvar sum_monster_drop_counts: int = 0
\tfor k in monsters:
\t\tvar mrow: Dictionary = monsters[k]
\t\tvar dc: int = int(mrow.get("drop_row_count", 0))
\t\tvar dcf: float = float(mrow.get("drop_row_count", 0))
\t\tif not is_finite(dcf) or int(dcf) != dc:
\t\t\tall_float_ok = false
\t\tsum_monster_drop_counts += dc
\t\tvar hp_f: float = float((mrow.get("stats", {}) as Dictionary).get("max_health", 0))
\t\tif not is_finite(hp_f):
\t\t\tall_float_ok = false
\t\tvar lv_f: float = float(mrow.get("level", 0))
\t\tif not is_finite(lv_f):
\t\t\tall_float_ok = false
\tvar npcs: Variant = JSON.parse_string(FileAccess.get_file_as_string("res://data/npcs.json"))
\tvar blacksmith_services: Array = []
\tvar blacksmith_shop_id: String = ""
\tvar npc_float_ok: bool = true
\tif npcs is Dictionary:
\t\tfor e in (npcs as Dictionary).get("entries", []):
\t\t\tif str(e.get("npc_id", "")) == "npc_town_blacksmith":
\t\t\t\tvar svc_conf: Dictionary = {}
\t\t\t\tfor s in e.get("services", []):
\t\t\t\t\tsvc_conf[str(s.get("type", ""))] = s
\t\t\t\t\tblacksmith_services.append(str(s.get("type", "")))
\t\t\t\tif svc_conf.has("shop"):
\t\t\t\t\tblacksmith_shop_id = str(svc_conf.get("shop", {}).get("shop_id", ""))
\t\t\t\tfor v in e.get("grid", []):
\t\t\t\t\tif not is_finite(float(v)):
\t\t\t\t\t\tnpc_float_ok = false
\t\t\t\tif not is_finite(float(e.get("original_npc_id", 0))):
\t\t\t\t\tnpc_float_ok = false
\telse:
\t\terrs.append("npcs parse failed")
\tvar items: Variant = JSON.parse_string(FileAccess.get_file_as_string("res://data/items.json"))
\tvar item_total: int = 0
\tvar item_zero_image: int = 0
\tvar item_float_ok: bool = true
\tif items is Dictionary:
\t\tvar imap: Dictionary = (items as Dictionary).get("items", {})
\t\titem_total = imap.size()
\t\tfor k in imap:
\t\t\tvar it: Dictionary = imap[k]
\t\t\tvar img: float = float(it.get("image", 0))
\t\t\tif not is_finite(img):
\t\t\t\titem_float_ok = false
\t\t\tif int(img) == 0:
\t\t\t\titem_zero_image += 1
\telse:
\t\terrs.append("items parse failed")
\tvar drops_pub: Variant = JSON.parse_string(FileAccess.get_file_as_string("res://data/drops/drops.json"))
\tvar pub_tables: int = 0
\tvar pub_rows: int = 0
\tvar pub_float_ok: bool = true
\tif drops_pub is Dictionary:
\t\tfor t in (drops_pub as Dictionary).get("entries", []):
\t\t\tpub_tables += 1
\t\t\tfor ent in t.get("entries", []):
\t\t\t\tpub_rows += 1
\t\t\t\tfor key in ["weight", "min_qty", "max_qty"]:
\t\t\t\t\tvar fv: float = float(ent.get(key, 0))
\t\t\t\t\tif not is_finite(fv):
\t\t\t\t\t\tpub_float_ok = false
\telse:
\t\terrs.append("drops parse failed")
\tvar out: Dictionary = {
\t\t"errors": errs,
\t\t"drops": drops.size(),
\t\t"unique_sigs": seen.size(),
\t\t"dup_sigs": dup_sigs,
\t\t"meta_drop_row_count": int(meta.get("drop_row_count", -1)),
\t\t"meta_valid_drop_row_count": int(meta.get("valid_drop_row_count", -1)),
\t\t"meta_part_only_drop_rows": int(meta.get("part_only_drop_rows", -1)),
\t\t"orphan_drops": (m.get("orphan_drops", []) as Array).size(),
\t\t"sum_monster_drop_counts": sum_monster_drop_counts,
\t\t"all_float_ok": all_float_ok,
\t\t"npc_float_ok": npc_float_ok,
\t\t"blacksmith_services": blacksmith_services,
\t\t"blacksmith_shop_id": blacksmith_shop_id,
\t\t"item_total": item_total,
\t\t"item_zero_image": item_zero_image,
\t\t"item_float_ok": item_float_ok,
\t\t"pub_tables": pub_tables,
\t\t"pub_rows": pub_rows,
\t\t"pub_float_ok": pub_float_ok
\t}
\tprint("CR_PROBE:" + JSON.stringify(out))
\tquit(0)
`;
  fs.writeFileSync(path.join(GODOT_PROJECT, 'probe.gd'), probe);
  const env = { ...process.env };
  const sandboxHome = path.join(SANDBOX, 'godot_env');
  env.APPDATA = path.join(sandboxHome, 'appdata');
  env.XDG_DATA_HOME = env.APPDATA;
  env.XDG_CONFIG_HOME = path.join(sandboxHome, 'config');
  env.XDG_CACHE_HOME = path.join(sandboxHome, 'cache');
  env.HOME = path.join(sandboxHome, 'home');
  env.TEMP = path.join(sandboxHome, 'tmp'); env.TMP = env.TEMP; env.TMPDIR = env.TEMP;
  for (const d of [env.APPDATA, env.XDG_CONFIG_HOME, env.XDG_CACHE_HOME, env.HOME, env.TEMP]) fs.mkdirSync(d, { recursive: true });
  const logPath = path.join(SANDBOX, 'godot_probe.log');
  const res = spawnSync(GODOT, ['--headless', '--log-file', logPath, '--path', GODOT_PROJECT, '-s', 'res://probe.gd'], {
    env, encoding: 'utf8', timeout: 120000, maxBuffer: 20 * 1024 * 1024,
  });
  const out = (res.stdout || '') + '\n' + (res.stderr || '');
  const line = out.split(/\r?\n/).find((l) => l.startsWith('CR_PROBE:'));
  let parsed = null;
  try { parsed = line ? JSON.parse(line.slice('CR_PROBE:'.length)) : null; } catch { parsed = null; }
  return { status: res.status, parsed, rawTail: out.slice(-800) };
}

async function runGut(testPath, filter) {
  const env = { ...process.env };
  const base = path.join(SANDBOX, 'gut_env_' + crypto.randomBytes(3).toString('hex'));
  env.APPDATA = path.join(base, 'appdata');
  env.XDG_DATA_HOME = env.APPDATA;
  env.XDG_CONFIG_HOME = path.join(base, 'config');
  env.XDG_CACHE_HOME = path.join(base, 'cache');
  env.HOME = path.join(base, 'home');
  env.TEMP = path.join(base, 'tmp'); env.TMP = env.TEMP; env.TMPDIR = env.TEMP;
  for (const d of [env.APPDATA, env.XDG_CONFIG_HOME, env.XDG_CACHE_HOME, env.HOME, env.TEMP]) fs.mkdirSync(d, { recursive: true });
  const junit = path.join(base, 'junit.xml');
  const logFile = path.join(base, 'godot.log');
  const args = ['--headless', '--log-file', logFile, '-s', 'addons/gut/gut_cmdln.gd', '-gexit', '-gtest=' + testPath];
  if (filter) args.push('-gunit_test_name=' + filter);
  args.push('-gjunit_xml_file=' + junit, '--path', GAME);
  const t0 = Date.now();
  const res = spawnSync(GODOT, args, { env, encoding: 'utf8', timeout: 90000, maxBuffer: 20 * 1024 * 1024 });
  const sec = Number(((Date.now() - t0) / 1000).toFixed(1));
  let cases = 0, failures = -1;
  if (fs.existsSync(junit)) {
    const xml = readText(junit);
    cases = (xml.match(/<testcase /g) || []).length;
    failures = (xml.match(/<failure/g) || []).length;
  }
  return { testPath, filter: filter || '', status: res.status, sec, cases, failures, timedOut: res.error && res.error.code === 'ETIMEDOUT' };
}

async function main() {
  console.log('[CR] 数据缺陷权威修复预演（AB-PLAN-112 / AB-REQ-116 / A218；隔离副本，真实游戏仓只读）');
  console.log(`[CR] 隔离目录：${SANDBOX}`);

  // ── [A] 端口、交付物与权威口径静态核对 ──
  console.log('\n[A] 端口 5204、交付物与权威源口径核对');
  const portFree = await checkFreePort(PORT);
  ok(`端口 ${PORT} 空闲（占用则排队/跳过，不绕过）`, portFree);
  if (!portFree) return;
  ok('报告 reports/数据缺陷权威修复预演-2026-12-30.md 存在', fs.existsSync(REPORT_PATH));
  ok('交接 docs/交接-P2-CR到C.md 存在', fs.existsSync(HANDOFF_PATH));
  ok('本测试脚本存在', fs.existsSync(fileURLToPath(import.meta.url)));
  ok('Godot 控制台可执行文件存在（用于只读 GUT 与隔离探针）', fs.existsSync(GODOT), GODOT);
  const gateLock = path.join(GAME, 'reports', 'latest', '.gate.lock');
  ok('游戏仓门禁锁 .gate.lock 不存在（若在跑应排队，不并发启动门禁）', !fs.existsSync(gateLock));

  const ownerDoc = readText(path.join(WORKSPACE, 'docs', '文件权威源归属.md'));
  const agentsDoc = readText(path.join(WORKSPACE, 'AGENTS.md'));
  const decisionDoc = readText(path.join(WORKSPACE, 'reports', '数据缺陷决策清单-2026-12-30.md'));
  ok('归属文档 §2.2/§2.5 登记 original/monsters.json（TAB/LF/无尾换行、可写）与 original/items.json（1599 条、可写）',
    ownerDoc.includes('`original/monsters.json`') && ownerDoc.includes('**TAB** / LF / 尾换行✗') && ownerDoc.includes('`original/items.json`') && ownerDoc.includes('1599 条'));
  ok('归属文档 §2.1/§2.7 登记 shops/shops.json、npcs/npcs.json 可写与 original/npcs.json 只读',
    ownerDoc.includes('`shops/shops.json`') && ownerDoc.includes('`npcs/npcs.json`') && ownerDoc.includes('`resources/data/original/npcs.json`') && ownerDoc.includes('本期只读登记，尚未开放发布写回') && ownerDoc.includes('只读'));
  ok('自定义约束三：original/** 为运行期唯一数据源，逐怪掉落走 monsters.json、公共 drops.json 只服务未映射原版 ID 的 Demo kind',
    agentsDoc.includes('原版数值层（`resources/data/original/**`）') && agentsDoc.includes('`original/monsters.json`') && agentsDoc.includes('`drops/drops.json` 公共表只服务未映射原版 ID 的 Demo kind') && agentsDoc.includes('必须区分这两条路径'));
  ok('BL 决策清单基线存在：AB-047 252 组/648 行（A 去重 + 生成器校验）、AB-048 不臆造、AB-051 追加 shop 服务、AB-053 金币保留/6 条待权威编号',
    decisionDoc.includes('252 组 / 多余 648 行') && decisionDoc.includes('去重 + 生成器修复') && decisionDoc.includes('不臆造') && decisionDoc.includes('{"type":"shop","shop_id":"shop_town_blacksmith"}') && decisionDoc.includes('金币保留 `image=0`'));

  const gameRewards = readText(path.join(GAME, 'scripts/core/g_monster_rewards.gd'));
  const gameTable = readText(path.join(GAME, 'scripts/core/g_original_monster_table.gd'));
  const gameCombat = readText(path.join(GAME, 'scripts/core/g_monster_combat_stats.gd'));
  const gameLoot = readText(path.join(GAME, 'scripts/core/g_loot_service.gd'));
  const npcBase = readText(path.join(GAME, 'scripts/entities/ls_npc_base.gd'));
  const shopNpc = readText(path.join(GAME, 'scripts/entities/ls_shop_npc.gd'));
  const autoPlayer = readText(path.join(GAME, 'scripts/core/g_auto_player.gd'));
  ok('游戏侧读取点：roll_drops 逐行独立判定/跳过 disabled+part_only + roll_part_only 只收 296 且不看 enabled',
    gameRewards.includes('func roll_drops') && gameRewards.includes('if bool(row.get("part_only", false)):') && gameRewards.includes('rng.randi_range(0, RANDOM_MAX - 1) <= threshold') && gameRewards.includes('func roll_part_only') && gameRewards.includes('尸体采集不受 enabled 约束') && gameRewards.includes('part_item_id != 296'));
  ok('游戏侧读取点：DROP-005 原版映射走逐怪 DropInfo、公共 drops.json 只服务未映射 Demo kind（float(entry.get("weight")) 公共路径）',
    gameLoot.includes('DROP-005') && gameLoot.includes('float(entry.get("weight", 0))'));
  ok('游戏侧读取点：monsters.json 仅读取 monsters/drops（meta 不参与运行期），战斗统计 int(max_health) 兜底 maxi(1,...)',
    gameTable.includes('parsed.get("monsters", {})') && gameTable.includes('parsed.get("drops", [])') && !/parsed\.get\("meta"/.test(gameTable) && gameCombat.includes('maxi(1, int(row.get("max_health", 1)))'));
  ok('游戏侧读取点：NPC 服务菜单按 services[].type 建 service_config，shop_npc 组与 _shop_id 只认 service_config.shop.shop_id',
    npcBase.includes('service_config.has("shop")') && npcBase.includes('add_to_group("shop_npc")') && shopNpc.includes('service_config.get("shop", {}).get("shop_id", "")'));
  ok('游戏侧读取点：g_auto_player._npc_shop_id 只读 _shop_id / service_config.shop.shop_id',
    autoPlayer.includes('func _npc_shop_id') && autoPlayer.includes('service_config') && autoPlayer.includes('get("shop_id", "")'));

  // ── [B] 真实游戏仓只读快照 + 隔离副本 ──
  console.log('\n[B] 真实游戏仓只读快照、隔离副本与基线指纹');
  const before = snapshotFiles(GAME, [...SOURCE_FILES.map((r) => `resources/data/${r}`), ...GAME_READ_SCRIPTS, ...GUT_SCRIPT_FILES]);
  const beforeStatus = gitStatusOf(SOURCE_FILES.map((r) => `resources/data/${r}`));
  copyTree(path.join(GAME, 'resources', 'data'), WORK_DATA);
  const tempBaseline = {};
  for (const rel of SOURCE_FILES) tempBaseline[rel] = shaFile(path.join(WORK_DATA, rel));
  ok('os.tmpdir() 隔离副本 7 文件与真实源 sha256 一致（真实路径未写）',
    SOURCE_FILES.every((rel) => tempBaseline[rel] === before[`resources/data/${rel}`].sha256),
    JSON.stringify(SOURCE_FILES.map((r) => [r, tempBaseline[r] === before[`resources/data/${r}`].sha256])));

  const monText = readText(path.join(WORK_DATA, 'original/monsters.json'));
  const monJson = JSON.parse(monText);
  const itemsText = readText(path.join(WORK_DATA, 'original/items.json'));
  const itemsJson = JSON.parse(itemsText);
  const demoNpcText = readText(path.join(WORK_DATA, 'npcs/npcs.json'));
  const demoNpcJson = JSON.parse(demoNpcText);
  const shopsText = readText(path.join(WORK_DATA, 'shops/shops.json'));
  const shopsJson = JSON.parse(shopsText);
  const dropsText = readText(path.join(WORK_DATA, 'drops/drops.json'));
  const dropsJson = JSON.parse(dropsText);
  const fpMon = detectFingerprint(monText);
  const fpItems = detectFingerprint(itemsText);
  const fpNpc = detectFingerprint(demoNpcText);
  const fpShops = detectFingerprint(shopsText);
  const fpDrops = detectFingerprint(dropsText);
  ok('格式指纹：monsters TAB/LF/无尾换行/无BOM；items 2sp/LF/无尾换行/无BOM；npcs 2sp/LF/尾换行/无BOM；shops 2sp/CRLF/尾换行/无BOM；drops 2sp/LF/尾换行/无BOM',
    sameFingerprint(fpMon, { indent: '\t', eol: '\n', trailingNewline: false, bom: false })
    && sameFingerprint(fpItems, { indent: '  ', eol: '\n', trailingNewline: false, bom: false })
    && sameFingerprint(fpNpc, { indent: '  ', eol: '\n', trailingNewline: true, bom: false })
    && sameFingerprint(fpShops, { indent: '  ', eol: '\r\n', trailingNewline: true, bom: false })
    && sameFingerprint(fpDrops, { indent: '  ', eol: '\n', trailingNewline: true, bom: false }),
    JSON.stringify({ mon: fpMon, items: fpItems, npc: fpNpc, shops: fpShops, drops: fpDrops }));
  ok('基线规模：original/monsters drops=14754 / monsters=410 / orphan_drops=1；original/items=1599；公共 drops.json 11 表/133 条（不混算）',
    monJson.drops.length === 14754 && Object.keys(monJson.monsters).length === 410 && monJson.orphan_drops.length === 1
    && Object.keys(itemsJson.items).length === 1599 && dropsJson.entries.length === 11 && dropsJson.entries.reduce((n, e) => n + e.entries.length, 0) === 133,
    JSON.stringify({ drops: monJson.drops.length, monsters: Object.keys(monJson.monsters).length, pubTables: dropsJson.entries.length }));
  ok('当前快照 sha256（报告基线）：monsters=' + before['resources/data/original/monsters.json'].sha256.slice(0, 16) + '… / items=' + before['resources/data/original/items.json'].sha256.slice(0, 12) + '… / npcs=' + before['resources/data/npcs/npcs.json'].sha256.slice(0, 12) + '…',
    before['resources/data/original/monsters.json'].sha256.length === 64 && before['resources/data/original/items.json'].sha256 === 'a616791568a08ad03ae3438ab8871737ae686015ce5802cb2d20930950df983d');

  // ── [C] AB-047 逐怪掉落重复签名去重（权重归一）补丁与验算 ──
  console.log('\n[C] AB-047 逐怪掉落重复去重补丁、字节 diff、概率归一与 meta/Σ drop_row_count 验算');
  const itemMap = itemsJson.items || {};
  const equipOf = (id) => { const it = itemMap[String(id)] || {}; return String(it.equip_slot ?? '') !== ''; };
  const groups = new Map();
  for (const d of monJson.drops) {
    const s = sigOf(d);
    if (!groups.has(s)) groups.set(s, []);
    groups.get(s).push(d);
  }
  const dupGroups = [...groups.entries()].filter(([, rows]) => rows.length >= 2);
  let dupExcess = 0;
  const dupDist = {};
  const groupFieldUniform = dupGroups.every(([, rows]) => rows.every((r) => r.item_id === rows[0].item_id && r.disabled_reason === rows[0].disabled_reason && r.monster_name === rows[0].monster_name));
  for (const [, rows] of dupGroups) { dupExcess += rows.length - 1; dupDist[rows.length] = (dupDist[rows.length] || 0) + 1; }
  ok('AB-047 当前快照完全同参重复 252 组 / 多余 648 行；分布 {2:166,3:38,4:1,5:9,8:2,9:8,10:27,47:1}；组内 item_id/disabled_reason/monster_name 一致',
    dupGroups.length === 252 && dupExcess === 648 && eq(dupDist, { 2: 166, 3: 38, 4: 1, 5: 9, 8: 2, 9: 8, 10: 27, 47: 1 }) && groupFieldUniform,
    JSON.stringify(dupDist));
  const uniqueDropIdx = new Set(monJson.drops.map((d) => d.drop_index)).size === monJson.drops.length;
  ok('AB-047 drop_index 全表唯一', uniqueDropIdx);

  const sums = {
    normal: { g: 0, ex: 0, bh: 0, ah: 0, bq: 0, aq: 0 },
    normalNoEq: { bh: 0, ah: 0, bq: 0, aq: 0 },
    equip: { g: 0, ex: 0, bh: 0, ah: 0, bq: 0, aq: 0 },
    part296: { g: 0, ex: 0, bh: 0, ah: 0, bq: 0, aq: 0 },
    partOther: { g: 0, ex: 0, bh: 0, ah: 0, bq: 0, aq: 0, bhOldQty: 0 },
    disabledOther: { g: 0, ex: 0 },
  };
  const dupAssetKeys = new Set();
  const normalAssetKeys = new Set();
  const activeAssetKeys = new Set();
  for (const [, rows] of dupGroups) {
    const r = rows[0];
    const n = rows.length;
    const ex = n - 1;
    const key = `${r.original_monster_id}#${r.drop_set}`;
    dupAssetKeys.add(key);
    if (r.enabled === true && r.part_only === false && r.chance > 0) {
      sums.normal.g++; sums.normal.ex += ex; normalAssetKeys.add(key); activeAssetKeys.add(key);
      const isEq = equipOf(r.original_item_id);
      const p = pRow(r.chance, isEq ? EQUIP_MULT : 1);
      const p0 = pRow(r.chance, 1);
      const q = avgQty(r.amount);
      sums.normal.bh += n * p; sums.normal.ah += p; sums.normal.bq += n * p * q; sums.normal.aq += p * q;
      sums.normalNoEq.bh += n * p0; sums.normalNoEq.ah += p0; sums.normalNoEq.bq += n * p0 * q; sums.normalNoEq.aq += p0 * q;
      if (isEq) {
        sums.equip.g++; sums.equip.ex += ex;
        const pm = pRow(r.chance, EQUIP_MULT);
        sums.equip.bh += n * pm; sums.equip.ah += pm; sums.equip.bq += n * pm * q; sums.equip.aq += pm * q;
      }
    } else if (r.part_only === true && Number(r.original_item_id) === 296) {
      sums.part296.g++; sums.part296.ex += ex; activeAssetKeys.add(key);
      const p = pRow(r.chance, 1); const q = avgQty(r.amount);
      sums.part296.bh += n * p; sums.part296.ah += p; sums.part296.bq += n * p * q; sums.part296.aq += p * q;
    } else if (r.part_only === true) {
      sums.partOther.g++; sums.partOther.ex += ex;
      const p = pRow(r.chance, 1); const q = avgQty(r.amount);
      sums.partOther.bh += n * p; sums.partOther.ah += p; sums.partOther.bq += n * p * q; sums.partOther.aq += p * q;
      sums.partOther.bhOldQty += n * p * (r.amount === 3 ? 1 : q);
    } else if (r.enabled === false) {
      sums.disabledOther.g++; sums.disabledOther.ex += ex;
    }
  }
  ok('AB-047 四类当前路径：普通击杀 213/564、296 尸采 3/3、未来 part_only 33/78、禁用其他 3/3（合计 252/648）；受影响资产 97，生效并集 96（349#0 无现行生效重复）',
    sums.normal.g === 213 && sums.normal.ex === 564 && sums.part296.g === 3 && sums.part296.ex === 3 && sums.partOther.g === 33 && sums.partOther.ex === 78 && sums.disabledOther.g === 3 && sums.disabledOther.ex === 3
    && dupAssetKeys.size === 97 && normalAssetKeys.size === 95 && activeAssetKeys.size === 96 && !activeAssetKeys.has('349#0') && dupAssetKeys.has('349#0'),
    JSON.stringify({ sums, assets: [dupAssetKeys.size, normalAssetKeys.size, activeAssetKeys.size] }));
  const eqHitBefore = sums.equip.bh, eqHitAfter = sums.equip.ah;
  ok('AB-047 装备 8 组 5× 倍率期望命中 0.348627→0.174314（含在普通击杀口径）',
    sums.equip.g === 8 && sums.equip.ex === 8 && Math.abs(eqHitBefore - 0.3486274547635706) < 1e-9 && Math.abs(eqHitAfter - 0.1743137273817853) < 1e-9,
    JSON.stringify({ g: sums.equip.g, bh: eqHitBefore, ah: eqHitAfter }));
  ok('AB-047 普通击杀（含装备 5×）期望命中 167.615886→37.606955 / 数量 172.615886→40.106955',
    Math.abs(sums.normal.bh - 167.615886) < 1e-5 && Math.abs(sums.normal.ah - 37.606955) < 1e-5
    && Math.abs(sums.normal.bq - 172.615886) < 1e-5 && Math.abs(sums.normal.aq - 40.106955) < 1e-5,
    JSON.stringify(sums.normal));
  ok('AB-047 BL 口径复算（不含装备 5×）：普通 167.336984→37.467504 / 172.336984→39.967504；当前生效含 296 尸采 167.396984→37.497504 / 172.396984→39.997504',
    Math.abs(sums.normalNoEq.bh - 167.336984) < 1e-5 && Math.abs(sums.normalNoEq.ah - 37.467504) < 1e-5
    && Math.abs(sums.normalNoEq.bq - 172.336984) < 1e-5 && Math.abs(sums.normalNoEq.aq - 39.967504) < 1e-5
    && Math.abs(sums.normalNoEq.bh + sums.part296.bh - 167.396984) < 1e-5 && Math.abs(sums.normalNoEq.ah + sums.part296.ah - 37.497504) < 1e-5
    && Math.abs(sums.normalNoEq.bq + sums.part296.bq - 172.396984) < 1e-5 && Math.abs(sums.normalNoEq.aq + sums.part296.aq - 39.997504) < 1e-5,
    JSON.stringify({ normalNoEq: sums.normalNoEq, part296: sums.part296 }));
  ok('AB-047 296 尸采（3 组 n=2）期望命中/数量 0.060000→0.030000；未来 part 33 组命中 47.042667→1.021333 / 数量 1128.085333→24.042667（修正 BL 数量 1128.04267）',
    Math.abs(sums.part296.bh - 0.06) < 1e-5 && Math.abs(sums.part296.ah - 0.03) < 1e-5
    && Math.abs(sums.partOther.bh - 47.042667) < 1e-5 && Math.abs(sums.partOther.ah - 1.021333) < 1e-5
    && Math.abs(sums.partOther.bq - 1128.085333) < 1e-5 && Math.abs(sums.partOther.aq - 24.042667) < 1e-5,
    JSON.stringify(sums.partOther));
  const g30 = dupGroups.find(([s]) => s.startsWith('30#0#153#'));
  const p30 = g30 ? pRow(g30[1][0].chance) : 0, q30 = g30 ? avgQty(g30[1][0].amount) : 0;
  ok('AB-047 代表组 30#0#153（n=10, chance=4, amount=1）P(≥1) 94.3686%→25%，期望数量 2.50→0.25',
    !!g30 && g30[1].length === 10 && Math.abs((1 - Math.pow(1 - p30, 10)) * 100 - 94.3686) < 1e-3 && Math.abs(10 * p30 * q30 - 2.5) < 1e-6 && Math.abs(p30 * q30 - 0.25) < 1e-6);
  const g349 = dupGroups.find(([s]) => s.startsWith('349#0#1088#'));
  ok('AB-047 349#0#1088（n=47, part_only, chance=1, amount=25）当前运行期 0 影响；未来 part 接入 1128→24',
    !!g349 && g349[1].length === 47 && g349[1][0].part_only === true && g349[1][0].enabled === true && g349[1][0].original_item_id === 1088 && 47 * avgQty(25) === 1128 && avgQty(25) === 24);

  // 生成 AB-047 补丁：每组保留 drop_index 最小 1 行 + 重算 meta live 统计 + 受影响怪物 drop_row_count
  const minIndexBySig = new Map();
  for (const [s, rows] of groups) minIndexBySig.set(s, Math.min(...rows.map((r) => r.drop_index)));
  const newDrops = monJson.drops.filter((d) => minIndexBySig.get(sigOf(d)) === d.drop_index);
  const removedRows = monJson.drops.length - newDrops.length;
  const patchedMon = JSON.parse(JSON.stringify(monJson));
  patchedMon.drops = newDrops;
  const dropCountByMonster = new Map();
  for (const d of newDrops) dropCountByMonster.set(d.original_monster_id, (dropCountByMonster.get(d.original_monster_id) || 0) + 1);
  let changedMonsterDropCount = 0;
  for (const [k, mo] of Object.entries(patchedMon.monsters)) {
    const c = dropCountByMonster.get(Number(k)) || 0;
    if (mo.drop_row_count !== c) changedMonsterDropCount++;
    mo.drop_row_count = c;
  }
  const m = patchedMon.meta;
  const disabledReasonsNew = {};
  let partOnlyNew = 0;
  for (const d of newDrops) {
    if (d.part_only === true) partOnlyNew++;
    if (d.enabled !== true) { const r = String(d.disabled_reason || ''); disabledReasonsNew[r] = (disabledReasonsNew[r] || 0) + 1; }
  }
  const statsEmptyIds = [], missingHealthIds = [];
  let statRows = 0;
  const fieldMissing = {};
  const fieldMap = { name: 'MonsterName', level: 'Level', experience: 'Experience', image: 'Image' };
  for (const [k, mo] of Object.entries(patchedMon.monsters)) {
    const sr = mo.stats_raw || [];
    statRows += sr.length;
    if (sr.length === 0) statsEmptyIds.push(Number(k));
    if (Number((mo.stats || {}).max_health || 0) <= 0) missingHealthIds.push(Number(k));
    const sf = mo.source_fields || {};
    for (const [f, src] of Object.entries(fieldMap)) if (String(sf[src] ?? '').trim() === '') fieldMissing[f] = (fieldMissing[f] || 0) + 1;
  }
  statsEmptyIds.sort((a, b) => a - b); missingHealthIds.sort((a, b) => a - b);
  m.drop_row_count = newDrops.length + patchedMon.orphan_drops.length;
  m.valid_drop_row_count = newDrops.length;
  m.orphan_drop_rows = patchedMon.orphan_drops.length;
  m.drop_monster_count = new Set(newDrops.map((d) => d.original_monster_id)).size;
  m.monsters_with_stats = Object.keys(patchedMon.monsters).length - statsEmptyIds.length;
  m.monsters_without_stats = statsEmptyIds;
  m.monsters_missing_health = missingHealthIds;
  m.monster_stat_row_count = statRows + patchedMon.orphan_monster_stats.length;
  m.orphan_monster_stat_rows = patchedMon.orphan_monster_stats.length;
  m.disabled_drop_rows = Object.values(disabledReasonsNew).reduce((a, b) => a + b, 0);
  // 保持原有 disabled_drop_reasons 键顺序
  const reasonOrder = Object.keys(m.disabled_drop_reasons || {});
  const orderedReasons = {};
  for (const k of reasonOrder) orderedReasons[k] = disabledReasonsNew[k] || 0;
  for (const k of Object.keys(disabledReasonsNew)) if (!(k in orderedReasons)) orderedReasons[k] = disabledReasonsNew[k];
  m.disabled_drop_reasons = orderedReasons;
  m.part_only_drop_rows = partOnlyNew;
  m.field_missing = fieldMissing;
  m.missing_drop_item_refs = [...new Set(newDrops.map((d) => Number(d.original_item_id)))].sort((a, b) => a - b);
  const patchedMonText = JSON.stringify(patchedMon, null, '\t');
  const metaCheck = validateMonsterMetaContract(patchedMon, patchedMonText);
  ok('AB-047 补丁：drops 14754→14106（删 648 行），保留每组最小 drop_index 1 行；所有保留行逐字段不变、去重后签名唯一',
    newDrops.length === 14106 && removedRows === 648 && new Set(newDrops.map(sigOf)).size === 14106
    && newDrops.every((d) => eq(d, monJson.drops.find((x) => x.drop_index === d.drop_index))),
    JSON.stringify({ newDrops: newDrops.length, removed: removedRows }));
  ok('AB-047 补丁：Σ monster.drop_row_count = 14106（97 怪计数更新）；meta.valid_drop_row_count=14106、drop_row_count=14107（含 1 orphan）、part_only=959、disabled=591、drop_monster=380、refs=1191',
    changedMonsterDropCount === 97 && Object.values(patchedMon.monsters).reduce((a, mo) => a + mo.drop_row_count, 0) === 14106
    && m.valid_drop_row_count === 14106 && m.drop_row_count === 14107 && m.part_only_drop_rows === 959 && m.disabled_drop_rows === 591 && m.drop_monster_count === 380 && m.missing_drop_item_refs.length === 1191,
    JSON.stringify({ changedMonsterDropCount, meta: { valid: m.valid_drop_row_count, drop: m.drop_row_count, part: m.part_only_drop_rows, disabled: m.disabled_drop_rows, refs: m.missing_drop_item_refs.length } }));
  ok('AB-047 补丁通过 GUT test_monsters_meta 同口径 live 统计/键序/指纹/往返序列化契约（错误 0）',
    metaCheck.errors.length === 0, JSON.stringify(metaCheck.errors));
  ok('AB-047 补丁指纹保持 TAB/LF/无尾换行/无BOM，且 JSON.parse→stringify(\\t) 与补丁文本逐字节一致',
    sameFingerprint(detectFingerprint(patchedMonText), fpMon) && JSON.stringify(JSON.parse(patchedMonText), null, '\t') === patchedMonText);
  ok('AB-047 补丁只改 original/monsters.json 的 drops/meta live/怪物 drop_row_count；公共 drops/drops.json 与 shops/items/npcs 未触碰',
    shaFile(path.join(WORK_DATA, 'drops/drops.json')) === tempBaseline['drops/drops.json'] && shaFile(path.join(WORK_DATA, 'original/items.json')) === tempBaseline['original/items.json']);

  const p047 = makePatchPair('AB-047', 'monsters.json', monText, patchedMonText);
  const diffHeaderOk047 = /^--- a\/old\/monsters\.json/m.test(p047.diff) && /^\+\+\+ b\/new\/monsters\.json/m.test(p047.diff) && /^@@ /m.test(p047.diff) && /^diff --git /m.test(p047.diff);
  ok('AB-047 字节级 unified diff 头部/文件头/hunk 字段完整；净删除行差 = 648 块×14 行 = 9072（removed − added = 9072，added=103）',
    diffHeaderOk047 && p047.hunks > 0 && p047.removed - p047.added === 9072 && p047.added === 103,
    JSON.stringify({ header: diffHeaderOk047, added: p047.added, removed: p047.removed, hunks: p047.hunks, delta: p047.removed - p047.added, head: p047.diff.slice(0, 200) }));
  ok('AB-047 补丁字节数/行数变化来自隔离补丁（修前 ' + p047.oldBytes + ' B / ' + p047.oldLines + ' 行 → 修后 ' + p047.newBytes + ' B / ' + p047.newLines + ' 行）',
    p047.newBytes < p047.oldBytes && p047.newLines === p047.oldLines - 9072,
    JSON.stringify({ oldBytes: p047.oldBytes, newBytes: p047.newBytes, oldLines: p047.oldLines, newLines: p047.newLines }));

  const ab047Summary = {
    schema: 'cr_authoritative_patch_summary_v1', bug: 'AB-047',
    title: '逐怪掉落完全同参重复签名去重（权重归一为每组 1 行标称权重）',
    authority_file: 'resources/data/original/monsters.json', authority_scope: 'drops[] 逐怪掉落（非公共 drops/drops.json）',
    source_sha256: tempBaseline['original/monsters.json'], patched_sha256: shaBuf(Buffer.from(patchedMonText, 'utf8')),
    status: 'candidate_patch_isolated_not_applied',
    patch: { oldBytes: p047.oldBytes, newBytes: p047.newBytes, oldLines: p047.oldLines, newLines: p047.newLines, diffAddedLines: p047.added, diffRemovedLines: p047.removed, diffHunks: p047.hunks, diffSha256: shaBuf(Buffer.from(p047.diff, 'utf8')) },
    rows: { before: monJson.drops.length, after: newDrops.length, removed: removedRows, dupGroups: dupGroups.length, dupDist, affectedAssets: dupAssetKeys.size, affectedMonsters: changedMonsterDropCount },
    meta: { before: { drop_row_count: 14755, valid_drop_row_count: 14754, part_only_drop_rows: 1040, disabled_drop_rows: 597 }, after: { drop_row_count: m.drop_row_count, valid_drop_row_count: m.valid_drop_row_count, part_only_drop_rows: m.part_only_drop_rows, disabled_drop_rows: m.disabled_drop_rows } },
    probability: { normalInclEquip: { beforeHit: sums.normal.bh, afterHit: sums.normal.ah, beforeQty: sums.normal.bq, afterQty: sums.normal.aq }, normalNoEquip: sums.normalNoEq, equip8: { beforeHit: eqHitBefore, afterHit: eqHitAfter }, part296: sums.part296, partOtherFuture: sums.partOther },
    verified: { metaLiveContract: true, uniqueSignaturesAfter: 14106, sumMonsterDropRowCounts: 14106 },
  };
  writeNote(PATCH_ROOT, 'AB-047-summary.json', JSON.stringify(ab047Summary, null, 2));
  console.log(`  · AB-047 patch: bytes ${p047.oldBytes}→${p047.newBytes}, lines ${p047.oldLines}→${p047.newLines}, diff +${p047.added}/-${p047.removed} (${p047.hunks} hunks)`);
  console.log(`  · AB-047 sha256: patched=${ab047Summary.patched_sha256} diff=${ab047Summary.patch.diffSha256}`);

  // ── [D] AB-048 怪物字段权威值候选（不臆造，manifest + 零源改动） ──
  console.log('\n[D] AB-048 怪物字段权威值候选（仅候选槽位/不落未确认值）');
  const monLines = monText.split('\n');
  const monstersStart = monLines.findIndex((l) => l === '\t"monsters": {');
  const dropsStart = monLines.findIndex((l, i) => i > monstersStart && /^\t\},?$/.test(l) && monLines[i + 1] === '\t"drops": [');
  const monsterLine = {};
  for (let i = monstersStart + 1; i < dropsStart; i++) {
    const mm = monLines[i].match(/^\t\t"(\d+)": \{$/);
    if (mm && monsterLine[mm[1]] === undefined) monsterLine[mm[1]] = i + 1;
  }
  const dropMonsterIds = new Set(monJson.drops.map((d) => String(d.original_monster_id)));
  const zeroHpIds = [], zeroStatsIds = [], levelZeroIds = [], noDropIds = [], noImageIds = [];
  for (const [id, mo] of Object.entries(monJson.monsters)) {
    const st = mo.stats || {};
    if (!(Number(st.max_health) > 0)) zeroHpIds.push(Number(id));
    if (STAT_FIELDS.every((f) => Number(st[f] || 0) === 0)) zeroStatsIds.push(Number(id));
    if (Number(mo.level) === 0) levelZeroIds.push(Number(id));
    if (!dropMonsterIds.has(id)) noDropIds.push(Number(id));
    if (Number(mo.image) === 0) noImageIds.push(Number(id));
  }
  for (const a of [zeroHpIds, zeroStatsIds, levelZeroIds, noDropIds, noImageIds]) a.sort((x, y) => x - y);
  ok('AB-048 当前快照复核：max_health<=0 16 / 14 项全零属性 14 / level=0 10 / 无逐怪掉落 30 / image=0 272（怪物 410）',
    zeroHpIds.length === 16 && zeroStatsIds.length === 14 && levelZeroIds.length === 10 && noDropIds.length === 30 && noImageIds.length === 272
    && eq(zeroHpIds, [1, 150, 189, 190, 191, 192, 193, 194, 195, 196, 197, 198, 271, 314, 331, 350])
    && eq(levelZeroIds, [189, 190, 191, 192, 193, 194, 195, 196, 197, 198]),
    JSON.stringify({ zeroHpIds, zeroStatsIds, levelZeroIds, noDropIds: noDropIds.length, noImageIds: noImageIds.length }));
  const kindBlock = gameTable.slice(gameTable.indexOf('const KIND_ORIGINAL_IDS'), gameTable.indexOf('const CONTEXT_ORIGINAL_IDS'));
  const ctxBlock = gameTable.slice(gameTable.indexOf('const CONTEXT_ORIGINAL_IDS'), gameTable.indexOf('const COMBAT_STATS'));
  const mappedIds = new Map();
  for (const mm of kindBlock.matchAll(/"([a-z0-9_@]+)":\s*(\d+)/g)) mappedIds.set(Number(mm[2]), mm[1]);
  for (const mm of ctxBlock.matchAll(/"([a-z0-9_@]+)":\s*(\d+)/g)) if (!mappedIds.has(Number(mm[2]))) mappedIds.set(Number(mm[2]), mm[1]);
  const mappedNoDrop = noDropIds.filter((id) => mappedIds.has(id));
  const unmappedNoDrop = noDropIds.filter((id) => !mappedIds.has(id));
  ok('AB-048 读取影响分类：16/14/10 均未映射 KIND_ORIGINAL_IDS；无逐怪掉落 30 中 12 个已映射可刷 kind（运行期空掉落池）、18 个未映射',
    zeroHpIds.every((id) => !mappedIds.has(id)) && zeroStatsIds.every((id) => !mappedIds.has(id)) && levelZeroIds.every((id) => !mappedIds.has(id))
    && mappedNoDrop.length === 12 && unmappedNoDrop.length === 18
    && eq(mappedNoDrop, [354, 355, 371, 372, 373, 374, 375, 376, 378, 438, 452, 456]),
    JSON.stringify({ mappedNoDrop, unmappedNoDrop }));
  const monFp = fpMon;
  const ab048Manifest = {
    schema: 'cr_authoritative_candidate_v1', bug: 'AB-048',
    title: '怪物关键字段权威值候选槽位（待策划/游戏仓给权威值；不臆造）',
    authority_file: 'resources/data/original/monsters.json', authority_scope: 'monsters{} 属性/等级/逐怪掉落/图像（逐怪路径，非公共 drops/drops.json）',
    source_sha256: tempBaseline['original/monsters.json'], fingerprint: monFp,
    status: 'pending_consultant_and_game_repo_authority', source_patch_applied: false,
    proposed_values_count: 0,
    candidate_policy: '不臆造任何 stats/level/掉落/图像值；仅登记候选槽位（proposed_value=null）、性质分类待确认、游戏侧读取点与 Godot float()/int() 兼容约束。',
    candidates: {
      zero_max_health: {
        count: zeroHpIds.length,
        fields: ['stats.max_health'],
        game_read: 'scripts/core/g_monster_combat_stats.gd:76 maxi(1, int(row.get("max_health", 1)))',
        runtime_note: '全部未映射 KIND_ORIGINAL_IDS，当前不刷出；未来映射时 0 血被 maxi(1) 兜底为 1',
        items: zeroHpIds.map((id) => ({ biz_key: String(id), line: monsterLine[String(id)], current: Number((monJson.monsters[String(id)].stats || {}).max_health), proposed_value: null, status: 'pending_authority', mapped_kind: mappedIds.has(id) ? mappedIds.get(id) : null })),
      },
      all_zero_stats: {
        count: zeroStatsIds.length, fields: STAT_FIELDS,
        game_read: 'scripts/core/g_monster_combat_stats.gd:76-99 int(row.get(...))',
        runtime_note: '全部未映射 KIND_ORIGINAL_IDS，当前不刷出；stats_raw 口径见 AB-049',
        items: zeroStatsIds.map((id) => ({ biz_key: String(id), line: monsterLine[String(id)], stats_raw_count: (monJson.monsters[String(id)].stats_raw || []).length, proposed_stats: null, status: 'pending_authority', mapped_kind: mappedIds.has(id) ? mappedIds.get(id) : null })),
      },
      level_zero: {
        count: levelZeroIds.length, fields: ['level'],
        game_read: 'scripts/core/g_original_monster_table.gd:507 int(record.get("level", 0)); g_monster_rewards.gd:65-79 exp multiplier band',
        runtime_note: '全部未映射 KIND_ORIGINAL_IDS，当前不刷出；balance leveling.monster_exp_multiplier_by_level 为空数组，当前 0 级无经验分段影响',
        items: levelZeroIds.map((id) => ({ biz_key: String(id), line: monsterLine[String(id)], current: Number(monJson.monsters[String(id)].level), proposed_value: null, status: 'pending_authority', mapped_kind: mappedIds.has(id) ? mappedIds.get(id) : null })),
      },
      no_drops: {
        count: noDropIds.length, mapped_kind_count: mappedNoDrop.length, unmapped_count: unmappedNoDrop.length,
        game_read: 'scripts/core/g_original_monster_table.gd:450-475 drops[] grouped by monster; g_monster_rewards.gd roll_drops/roll_part_only',
        runtime_note: '12 个已映射 kind 当前可刷出但逐怪掉落池为空（优先待权威确认）；18 个未映射当前不刷出；不混算公共 drops/drops.json',
        mapped_items: mappedNoDrop.map((id) => ({ biz_key: String(id), line: monsterLine[String(id)], kind: mappedIds.get(id), priority: 'runtime_visible_empty_drop', proposed_drops: null, status: 'pending_authority', mapped_kind: mappedIds.get(id) })),
        unmapped_items: unmappedNoDrop.map((id) => ({ biz_key: String(id), line: monsterLine[String(id)], proposed_drops: null, status: 'pending_authority', mapped_kind: null })),
      },
      image_zero_info: {
        count: noImageIds.length, game_read: '未检索到运行期消费（管理台/图鉴展示信息项）', items: noImageIds,
      },
    },
    godot_float_read_compat: {
      required_numeric_fields: ['stats.max_health', ...STAT_FIELDS, 'level', 'image', 'drops[].chance', 'drops[].amount', 'drops[].drop_set'],
      rule: '权威值必须为 JSON number（整数或有限小数）；Godot JSON 解析为 float，int()/float() 双向安全；禁止 null/字符串/NaN/Infinity',
    },
  };
  ok('AB-048 候选清单：16/14/10/30/272 槽位完整；proposed_value 全为 null（0 个臆造值）、12 个映射无掉落 kind 单列、18 未映射单列',
    ab048Manifest.candidates.zero_max_health.items.length === 16 && ab048Manifest.candidates.all_zero_stats.items.length === 14 && ab048Manifest.candidates.level_zero.items.length === 10
    && ab048Manifest.candidates.no_drops.mapped_items.length === 12 && ab048Manifest.candidates.no_drops.unmapped_items.length === 18 && ab048Manifest.candidates.image_zero_info.items.length === 272
    && ab048Manifest.proposed_values_count === 0
    && ab048Manifest.candidates.zero_max_health.items.every((x) => x.proposed_value === null)
    && ab048Manifest.candidates.all_zero_stats.items.every((x) => x.proposed_stats === null)
    && ab048Manifest.candidates.level_zero.items.every((x) => x.proposed_value === null)
    && ab048Manifest.candidates.no_drops.mapped_items.concat(ab048Manifest.candidates.no_drops.unmapped_items).every((x) => x.proposed_drops === null),
    JSON.stringify({ counts: { hp: ab048Manifest.candidates.zero_max_health.items.length, stats: ab048Manifest.candidates.all_zero_stats.items.length, level: ab048Manifest.candidates.level_zero.items.length, noDrop: noDropIds.length } }));
  writeNote(PATCH_ROOT, 'AB-048-candidates.json', JSON.stringify(ab048Manifest, null, 2));
  const p048 = makePatchPair('AB-048', 'monsters.json', monText, monText);
  ok('AB-048 候选不落源：old/new 与真实源 sha256 相同、字节级 diff 为空（0 字节，未擅自写未确认权威值）',
    shaFile(p048.oldPath) === tempBaseline['original/monsters.json'] && shaFile(p048.newPath) === tempBaseline['original/monsters.json'] && p048.diff === '' && p048.added === 0 && p048.removed === 0);
  const ab048Summary = { schema: 'cr_authoritative_patch_summary_v1', bug: 'AB-048', source_sha256: tempBaseline['original/monsters.json'], status: 'manifest_only_no_source_patch_pending_authority', proposed_values_count: 0, candidates_file: 'AB-048-candidates.json', candidates_sha256: shaFile(path.join(PATCH_ROOT, 'AB-048-candidates.json')), diffBytes: 0, diffAddedLines: 0, diffRemovedLines: 0, counts: { zero_max_health: 16, all_zero_stats: 14, level_zero: 10, no_drops: 30, mapped_no_drops: 12, image_zero: 272 } };
  writeNote(PATCH_ROOT, 'AB-048-summary.json', JSON.stringify(ab048Summary, null, 2));

  // ── [E] AB-051 孤链商店归属候选补丁（铁匠 services 追加 shop） ──
  console.log('\n[E] AB-051 孤链商店归属候选：npc_town_blacksmith.services 追加 shop 服务（隔离补丁）');
  const shopEntries = shopsJson.entries || [];
  const bsShop = shopEntries.find((s) => s.shop_id === 'shop_town_blacksmith');
  const npcEntries = demoNpcJson.entries || [];
  const bsNpc = npcEntries.find((n) => n.npc_id === 'npc_town_blacksmith');
  const shopLine = shopsText.split(/\r?\n/).findIndex((l) => l.includes('"shop_id": "shop_town_blacksmith"')) + 1;
  const npcLine = demoNpcText.split('\n').findIndex((l) => l.includes('"npc_id": "npc_town_blacksmith"')) + 1;
  ok('AB-051 静态定位：shops/shops.json:131 shop_town_blacksmith（2 库存 health_potion_small/iron_sword，daily_limit=3）；npcs/npcs.json:310 铁匠 services 仅 repair/enhance 无 shop',
    shopLine === 131 && npcLine === 310 && !!bsShop && bsShop.npc_id === 'npc_town_blacksmith'
    && eq(bsShop.stock_template, ['health_potion_small', 'iron_sword']) && bsShop.daily_limit && bsShop.daily_limit.health_potion_small === 3
    && !!bsNpc && Array.isArray(bsNpc.services) && bsNpc.services.map((s) => s.type).join(',') === 'repair,enhance',
    JSON.stringify({ shopLine, npcLine, services: bsNpc && bsNpc.services }));
  const npcBlockStart = demoNpcText.indexOf('"npc_id": "npc_town_blacksmith"');
  const nextNpc = demoNpcText.indexOf('"npc_id": "npc_town_bookstore"', npcBlockStart);
  const npcBlock = demoNpcText.slice(npcBlockStart, nextNpc > 0 ? nextNpc : undefined);
  const oldSvcTail = `        {\n          "type": "enhance"\n        }\n      ],`;
  const newSvcTail = `        {\n          "type": "enhance"\n        },\n        {\n          "type": "shop",\n          "shop_id": "shop_town_blacksmith"\n        }\n      ],`;
  const occ = npcBlock.split(oldSvcTail).length - 1;
  const patchedNpcText = occ === 1 ? demoNpcText.slice(0, npcBlockStart) + npcBlock.replace(oldSvcTail, newSvcTail) + demoNpcText.slice(nextNpc) : demoNpcText;
  const patchedNpcJson = JSON.parse(patchedNpcText);
  const patchedNpcEntry = (patchedNpcJson.entries || []).find((n) => n.npc_id === 'npc_town_blacksmith');
  ok('AB-051 隔离补丁：services 2 项→3 项，末尾精确追加 {"type":"shop","shop_id":"shop_town_blacksmith"}（其余字节不变、仅 +4 行）',
    occ === 1 && patchedNpcEntry.services.length === 3 && patchedNpcEntry.services.map((s) => s.type).join(',') === 'repair,enhance,shop'
    && patchedNpcEntry.services[2].shop_id === 'shop_town_blacksmith'
    && patchedNpcText.length - demoNpcText.length > 0 && patchedNpcText.split('\n').length === demoNpcText.split('\n').length + 4,
    JSON.stringify({ occ, services: patchedNpcEntry && patchedNpcEntry.services }));
  ok('AB-051 补丁指纹保持 2sp/LF/尾换行/无BOM，且除 services 插入块外与原文逐字节一致',
    sameFingerprint(detectFingerprint(patchedNpcText), fpNpc)
    && patchedNpcText.replace(newSvcTail, oldSvcTail) === demoNpcText
    && JSON.stringify(patchedNpcJson.entries.filter((n) => n.npc_id !== 'npc_town_blacksmith')) === JSON.stringify(demoNpcJson.entries.filter((n) => n.npc_id !== 'npc_town_blacksmith')));
  const p051 = makePatchPair('AB-051', 'npcs.json', demoNpcText, patchedNpcText);
  ok('AB-051 字节级 diff 头部/文件头/hunk 字段完整，仅 services 追加块且行净增 4（added=4 removed=0 纯插入），指纹保持 2sp/LF/尾换行/无BOM',
    /^diff --git /m.test(p051.diff) && /^--- a\/old\/npcs\.json/m.test(p051.diff) && /^\+\+\+ b\/new\/npcs\.json/m.test(p051.diff) && /^@@ /m.test(p051.diff)
    && p051.added === 4 && p051.removed === 0 && p051.hunks >= 1
    && sameFingerprint(detectFingerprint(patchedNpcText), { indent: '  ', eol: '\n', trailingNewline: true, bom: false }),
    JSON.stringify({ added: p051.added, removed: p051.removed, hunks: p051.hunks, head: p051.diff.slice(0, 200) }));
  ok('AB-051 补丁字节：' + p051.oldBytes + '→' + p051.newBytes + ' B / ' + p051.oldLines + '→' + p051.newLines + ' 行；shops.json 与公共 drops.json 未改',
    p051.newBytes > p051.oldBytes && p051.newLines === p051.oldLines + 4
    && shaFile(path.join(WORK_DATA, 'shops/shops.json')) === tempBaseline['shops/shops.json'] && shaFile(path.join(WORK_DATA, 'drops/drops.json')) === tempBaseline['drops/drops.json']);
  const ab051Summary = {
    schema: 'cr_authoritative_patch_summary_v1', bug: 'AB-051', title: '孤链商店归属候选：npc_town_blacksmith.services 追加 shop 服务',
    authority_file: 'resources/data/npcs/npcs.json', related_file: 'resources/data/shops/shops.json (未改)',
    source_sha256: tempBaseline['npcs/npcs.json'], patched_sha256: shaBuf(Buffer.from(patchedNpcText, 'utf8')),
    status: 'candidate_patch_isolated_not_applied',
    patch: { oldBytes: p051.oldBytes, newBytes: p051.newBytes, oldLines: p051.oldLines, newLines: p051.newLines, diffAddedLines: p051.added, diffRemovedLines: p051.removed, diffHunks: p051.hunks, diffSha256: shaBuf(Buffer.from(p051.diff, 'utf8')) },
    services_before: ['repair', 'enhance'], services_after: ['repair', 'enhance', 'shop'],
    shop_id: 'shop_town_blacksmith', stock: bsShop.stock_template, daily_limit: bsShop.daily_limit,
  };
  writeNote(PATCH_ROOT, 'AB-051-summary.json', JSON.stringify(ab051Summary, null, 2));
  console.log(`  · AB-051 patch: bytes ${p051.oldBytes}→${p051.newBytes}, lines ${p051.oldLines}→${p051.newLines}, diff +${p051.added}/-${p051.removed}`);
  console.log(`  · AB-051 sha256: patched=${ab051Summary.patched_sha256} diff=${ab051Summary.patch.diffSha256}`);

  // ── [F] AB-053 7 条 image=0 候选（金币保留 + 6 条待权威编号，不臆造） ──
  console.log('\n[F] AB-053 原版道具 7 条 image=0 候选（金币保留设计意图 + 6 条待权威图标编号）');
  const itemLines = itemsText.split('\n');
  const zeroImageItems = [];
  for (const it of Object.values(itemsJson.items)) {
    if (Number(it.image) === 0) {
      const id = String(it.original_item_id);
      const line = itemLines.findIndex((l) => l.includes('"original_item_id": ' + id + ',')) + 1;
      zeroImageItems.push({ biz_key: Number(it.original_item_id), name: it.display_name, item_type: it.item_type, equip_slot: it.equip_slot || '', line, current_image: Number(it.image) });
    }
  }
  zeroImageItems.sort((a, b) => a.biz_key - b.biz_key);
  ok('AB-053 当前快照复核：items=1599，image=0 共 7 条（1/294/588/933/1098/1099/1126），行号 1775/28314/58083/89890/109188/109273/113706',
    Object.keys(itemsJson.items).length === 1599 && eq(zeroImageItems.map((x) => x.biz_key), [1, 294, 588, 933, 1098, 1099, 1126])
    && eq(zeroImageItems.map((x) => x.line), [1775, 28314, 58083, 89890, 109188, 109273, 113706]),
    JSON.stringify(zeroImageItems));
  const ab053Candidates = zeroImageItems.map((it) => {
    if (it.biz_key === 1) {
      return { ...it, proposed_image: 0, status: 'keep_image_0_pending_design_confirmation', action: '保留 image=0 并在归属/文档标注设计意图（金币为货币/文本展示，无图标设计；待策划确认）', authority_needed: '策划确认保留' };
    }
    return { ...it, proposed_image: null, status: 'pending_authoritative_icon_id', action: '待游戏仓给权威图标编号，或策划确认废弃/无图设计后标注', authority_needed: '游戏仓权威图标编号 + 策划存废/展示意图' };
  });
  const ab053Manifest = {
    schema: 'cr_authoritative_candidate_v1', bug: 'AB-053',
    title: '原版道具 image=0 共 7 条候选（金币保留；6 条待权威图标编号；不臆造）',
    authority_file: 'resources/data/original/items.json', authority_scope: 'items{} image 字段（运行期未检索到消费，管理台/图鉴展示）',
    source_sha256: tempBaseline['original/items.json'], fingerprint: fpItems,
    status: 'pending_consultant_and_game_repo_authority', source_patch_applied: false,
    proposed_authoritative_icon_ids: 0,
    candidate_policy: '金币 1 保留 image=0（待策划确认设计意图）；其余 6 条 proposed_image=null，不臆造图标编号。',
    items: ab053Candidates,
  };
  ok('AB-053 候选：7 条齐全；金币 1 proposed_image=0（保留标注，未落盘）；其余 6 条 proposed_image=null（0 个臆造编号）',
    ab053Candidates.length === 7 && ab053Candidates[0].biz_key === 1 && ab053Candidates[0].proposed_image === 0
    && ab053Candidates.slice(1).every((x) => x.proposed_image === null) && ab053Manifest.proposed_authoritative_icon_ids === 0,
    JSON.stringify(ab053Candidates.map((x) => [x.biz_key, x.proposed_image, x.status])));
  writeNote(PATCH_ROOT, 'AB-053-candidates.json', JSON.stringify(ab053Manifest, null, 2));
  const p053 = makePatchPair('AB-053', 'items.json', itemsText, itemsText);
  ok('AB-053 候选不落源：old/new 与真实源 sha256 相同、字节级 diff 为空（0 字节，0 个未确认编号写入）',
    shaFile(p053.oldPath) === tempBaseline['original/items.json'] && shaFile(p053.newPath) === tempBaseline['original/items.json'] && p053.diff === '' && p053.added === 0 && p053.removed === 0);
  const ab053Summary = { schema: 'cr_authoritative_patch_summary_v1', bug: 'AB-053', source_sha256: tempBaseline['original/items.json'], status: 'manifest_only_no_source_patch_pending_authority', proposed_authoritative_icon_ids: 0, candidates_file: 'AB-053-candidates.json', candidates_sha256: shaFile(path.join(PATCH_ROOT, 'AB-053-candidates.json')), diffBytes: 0, diffAddedLines: 0, diffRemovedLines: 0, image_zero_count: 7, keep_by_design_candidate: [1], pending_authority_ids: [294, 588, 933, 1098, 1099, 1126] };
  writeNote(PATCH_ROOT, 'AB-053-summary.json', JSON.stringify(ab053Summary, null, 2));

  // ── [G] Godot headless 隔离探针：补丁副本 float()/int() 读取兼容与两条掉落路径 ──
  console.log('\n[G] Godot headless 隔离探针（补丁副本 float()/int() 读取兼容；公共 drops.json 未混算）');
  const probe = await runGodotProbe();
  ok('Godot 隔离探针运行成功并输出 CR_PROBE 结果、errors 为空',
    probe.status === 0 && !!probe.parsed && Array.isArray(probe.parsed.errors) && probe.parsed.errors.length === 0,
    JSON.stringify({ status: probe.status, errors: probe.parsed && probe.parsed.errors, tail: probe.rawTail.slice(0, 300) }));
  const pr = probe.parsed || {};
  ok('Godot 读取补丁后 monsters.json：drops=14106、唯一签名=14106、重复签名=0、meta.drop_row_count=14107、meta.valid=14106、Σ monster.drop_row_count=14106、orphan=1',
    pr.drops === 14106 && pr.unique_sigs === 14106 && pr.dup_sigs === 0 && pr.meta_drop_row_count === 14107 && pr.meta_valid_drop_row_count === 14106 && pr.sum_monster_drop_counts === 14106 && pr.orphan_drops === 1 && pr.meta_part_only_drop_rows === 959,
    JSON.stringify(pr));
  ok('Godot float()/int() 兼容：dropped row chance/amount/drop_set 与 monster max_health/level/drop_row_count、items image、npc grid/numeric 全部有限且 int(float)==int',
    pr.all_float_ok === true && pr.npc_float_ok === true && pr.item_float_ok === true && pr.pub_float_ok === true);
  ok('Godot 读取补丁后 npcs.json：铁匠 services=[repair,enhance,shop]、shop_id=shop_town_blacksmith（ls_npc_base service_config 口径）',
    eq(pr.blacksmith_services, ['repair', 'enhance', 'shop']) && pr.blacksmith_shop_id === 'shop_town_blacksmith');
  ok('Godot 读取 items.json：1599 条、image=0 共 7 条、image 全部可 float()；公共 drops.json 独立路径 11 表/133 条、weight/min_qty/max_qty 全部可 float() 且字节未变',
    pr.item_total === 1599 && pr.item_zero_image === 7 && pr.pub_tables === 11 && pr.pub_rows === 133
    && shaFile(path.join(WORK_DATA, 'drops/drops.json')) === tempBaseline['drops/drops.json']
    && shaFile(path.join(GAME, 'resources/data/drops/drops.json')) === tempBaseline['drops/drops.json']);

  // ── [H] 游戏仓只读 GUT 回归（定向用例，真实源文件前后哈希一致） ──
  console.log('\n[H] 游戏仓只读 GUT 回归（真实游戏仓未改；隔离 APPDATA/JUnit/日志）');
  const gutRuns = [];
  const gutPlan = [
    ['res://tests/unit/test_monsters_meta.gd', ''],
    ['res://tests/unit/test_original_shops.gd', ''],
    ['res://tests/unit/test_monster_combat_stats.gd', ''],
    ['res://tests/unit/test_npc_shop_repair_routing.gd', ''],
    ['res://tests/unit/test_monster_rewards.gd', 'test_chance_threshold_and_independent_rows'],
    ['res://tests/unit/test_monster_rewards.gd', 'test_drop005_chance'],
    ['res://tests/unit/test_monster_rewards.gd', 'test_part_only_is_independent_of_enabled_flag'],
    ['res://tests/unit/test_monster_rewards.gd', 'test_approved_equipment_multiplier'],
    ['res://tests/unit/test_monster_rewards.gd', 'test_five_x_threshold'],
  ];
  const fast = process.env.CR_FAST === '1';
  if (fast) {
    ok('CR_FAST=1 为开发快速模式，正式 test_run 不得启用（本次跳过 GUT 不计为通过）', false, 'fast mode');
  } else {
    for (const [tp, filter] of gutPlan) {
      const r = await runGut(tp, filter);
      gutRuns.push(r);
      console.log(`  · GUT ${tp.replace('res://tests/unit/', '')}${filter ? ' [' + filter + ']' : ''}: status=${r.status} cases=${r.cases} failures=${r.failures} ${r.sec}s`);
      ok(`GUT 只读通过：${tp.replace('res://tests/unit/', '')}${filter ? ' :: ' + filter : ''}（${r.cases} 用例 / 0 失败）`,
        r.status === 0 && r.failures === 0 && r.cases > 0 && !r.timedOut, JSON.stringify(r));
    }
    const totalCases = gutRuns.reduce((n, r) => n + r.cases, 0);
    ok('GUT 定向回归合计 29 用例全部通过（meta 6 + shops 6 + combat 6 + npc 4 + rewards 7）', totalCases === 29, String(totalCases));
  }

  // ── [I] 真实仓零写入 + 5280 只读 + dev-board 待拍板项状态 ──
  console.log('\n[I] 真实游戏仓零写入、5280 未重启核对与 dev-board 台账');
  const after = snapshotFiles(GAME, [...SOURCE_FILES.map((r) => `resources/data/${r}`), ...GAME_READ_SCRIPTS, ...GUT_SCRIPT_FILES]);
  const changed = Object.keys(before).filter((k) => !eq(before[k], after[k]));
  const afterStatus = gitStatusOf(SOURCE_FILES.map((r) => `resources/data/${r}`));
  ok('真实游戏仓 7 个数据源 + 7 个读取脚本 + 5 个 GUT 脚本运行前后 sha256+size+mtime 完全一致（零写入）', changed.length === 0, JSON.stringify(changed));
  ok('真实游戏仓上述 7 个数据源 git status 运行前后一致', beforeStatus === afterStatus, JSON.stringify({ beforeStatus, afterStatus }));
  ok('隔离补丁产物仅存在于 os.tmpdir()（不在真实游戏仓/工作区），且补丁目录含四类 diff/manifest',
    !SANDBOX.startsWith(GAME) && !SANDBOX.startsWith(WORKSPACE)
    && fs.existsSync(path.join(PATCH_ROOT, 'AB-047', 'monsters.json.diff'))
    && fs.existsSync(path.join(PATCH_ROOT, 'AB-048', 'monsters.json.diff'))
    && fs.existsSync(path.join(PATCH_ROOT, 'AB-051', 'npcs.json.diff'))
    && fs.existsSync(path.join(PATCH_ROOT, 'AB-053', 'items.json.diff')));
  const liveHealth = await ext(`${LIVE_BASE}/api/health`);
  const liveReachable = liveHealth.ok && liveHealth.body && liveHealth.body.success !== false;
  if (liveReachable) {
    ok('5280 当前可达（只读 health），测试未启动/重启/写入 5280', true, `status=${liveHealth.status}`);
  } else {
    console.log(`  - 5280 活服务当前未启动（status=${liveHealth.status}）；本测试未启动/重启 5280，未调用 /api/publish，跳过活服务发布 job 核对（不写成通过）`);
    ok('5280 未由本测试启动/重启（健康探测不可达，按只读约束如实记录跳过）', !liveReachable);
  }
  const bugsResp = await ext(`${DEVBOARD_BASE}/bugs?project_id=${DEV_PROJECT}&limit=400`);
  const bugList = listOfBody(bugsResp.body);
  const bugByKey = (key) => bugList.find((x) => String(x.title || '').includes(`[${key}]`));
  const pendingBugs = ['AB-047', 'AB-048', 'AB-051', 'AB-053'].map((k) => ({ key: k, b: bugByKey(k) }));
  const fixText = (b) => JSON.stringify((b && b.fix_info) || {});
  ok('dev-board 待拍板 4 Bug 仍存在、status=open、且 fix_info 无本计划 AB-PLAN-112 修复记录（未擅自改状态/未落地）',
    pendingBugs.every(({ b }) => !!b && b.status === 'open' && !fixText(b).includes('AB-PLAN-112') && !fixText(b).includes(PLAN_ID)),
    JSON.stringify(pendingBugs.map(({ key, b }) => [key, b && b.status, b && b.plan_id])));

  // ── [J] 报告/交接静态口径核对 ──
  console.log('\n[J] 报告与交接静态口径核对');
  const report = fs.existsSync(REPORT_PATH) ? readText(REPORT_PATH) : '';
  const handoff = fs.existsSync(HANDOFF_PATH) ? readText(HANDOFF_PATH) : '';
  const reportChecks = [
    ['报告含 AB-PLAN-112 / AB-REQ-116 / A218 / AB-047/048/051/053', ['AB-PLAN-112', 'AB-REQ-116', 'A218', 'AB-047', 'AB-048', 'AB-051', 'AB-053'].every((s) => report.includes(s))],
    ['报告区分两条掉落路径：original/monsters.json 逐怪掉落 vs 公共 drops/drops.json 11 表/133 条（不混算）', report.includes('original/monsters.json') && report.includes('drops/drops.json') && report.includes('11 表 / 133 条') && report.includes('不混算')],
    ['报告给出 AB-047 概率归一与装备 5× 修正口径（167.615886→37.606955 / 167.336984→37.467504 / 172.615886→40.106955）', report.includes('167.615886') && report.includes('37.606955') && report.includes('167.336984') && report.includes('37.467504') && report.includes('172.615886') && report.includes('40.106955')],
    ['报告给出 AB-047 Σ drop_row_count / meta 重算（14106 / 14107 / 959 / 591 / 97 怪）', report.includes('14106') && report.includes('14107') && report.includes('959') && report.includes('591') && report.includes('97')],
    ['报告给出 AB-047 字节 diff 统计（5,641,443→… / 删 9072 行 / 268,331→259,259 行）', report.includes('268,331') && report.includes('259,259') && report.includes('9,072') && report.includes(String(p047.oldBytes)) && report.includes(String(p047.newBytes))],
    ['报告给出 AB-048 计数 16/14/10/30/272 与 12 映射无掉落 / 18 未映射 / 0 臆造值', report.includes('16') && report.includes('14') && report.includes('10') && report.includes('30') && report.includes('272') && report.includes('12') && report.includes('0 个臆造值')],
    ['报告给出 AB-051 补丁：服务 2→3 项、+4 行、shop_town_blacksmith、指纹 2sp/LF/尾换行/无BOM', report.includes('shop_town_blacksmith') && report.includes('repair,enhance,shop') && report.includes(String(p051.oldBytes)) && report.includes(String(p051.newBytes))],
    ['报告给出 AB-053 7 条候选（金币保留、6 条待权威编号、不臆造）', report.includes('金币') && report.includes('不臆造') && report.includes('294') && report.includes('588') && report.includes('933') && report.includes('1098') && report.includes('1099') && report.includes('1126')],
    ['报告包含 Godot float()/int() 读取兼容探针结果与只读 GUT 回归结果（29 用例）', report.includes('float()') && report.includes('GUT') && report.includes('test_monsters_meta') && report.includes('29')],
    ['报告单列「待策划拍板项」', report.includes('待策划拍板')],
    ['报告声明真实游戏仓零写入与未重启 5280', report.includes('零写入') && report.includes('5280')],
  ];
  for (const [name, cond] of reportChecks) ok(name, cond);
  ok('交接 docs/交接-P2-CR到C.md 含 AB-PLAN-112 / plan_41166926 / 脚本路径 / 5204 / test_run / 红线 / 待确认项',
    handoff.includes('AB-PLAN-112') && handoff.includes(PLAN_ID) && handoff.includes('data_authoritative_drill.test.mjs') && handoff.includes('5204') && handoff.includes('test_run') && handoff.includes('5280') && handoff.includes('待策划'));

  // 汇总清单
  const manifest = {
    schema: 'cr_authoritative_drill_manifest_v1', generated_at: new Date().toISOString(),
    plan: 'AB-PLAN-112', requirement: 'AB-REQ-116', acceptance: 'A218',
    sandbox: 'os.tmpdir()/assetboard-cr-*',
    real_game_source_sha256: Object.fromEntries(SOURCE_FILES.map((r) => [r, before[`resources/data/${r}`].sha256])),
    patches: {
      'AB-047': { diff: p047.diffName, oldBytes: p047.oldBytes, newBytes: p047.newBytes, added: p047.added, removed: p047.removed, hunks: p047.hunks, status: 'candidate_patch_isolated_not_applied' },
      'AB-048': { diff: p048.diffName, oldBytes: p048.oldBytes, newBytes: p048.newBytes, added: 0, removed: 0, status: 'manifest_only_pending_authority' },
      'AB-051': { diff: p051.diffName, oldBytes: p051.oldBytes, newBytes: p051.newBytes, added: p051.added, removed: p051.removed, hunks: p051.hunks, status: 'candidate_patch_isolated_not_applied' },
      'AB-053': { diff: p053.diffName, oldBytes: p053.oldBytes, newBytes: p053.newBytes, added: 0, removed: 0, status: 'manifest_only_pending_authority' },
    },
    godot_probe: pr,
    gut: gutRuns.map((r) => ({ test: r.testPath, filter: r.filter, status: r.status, cases: r.cases, failures: r.failures, sec: r.sec })),
    zero_write: { changed_real_files: changed, real_git_status_unchanged: beforeStatus === afterStatus },
  };
  writeNote(SANDBOX, 'manifest.json', JSON.stringify(manifest, null, 2));
}

main()
  .catch((e) => { fail++; console.error('\n[CR] 脚本异常：', e && e.stack ? e.stack : e); })
  .finally(async () => {
    try { fs.rmSync(SANDBOX, { recursive: true, force: true }); } catch { /* noop */ }
    console.log(`\n[CR] data_authoritative_drill.test.mjs：通过 ${pass} / 失败 ${fail}`);
    process.exitCode = fail ? 1 : 0;
  });
