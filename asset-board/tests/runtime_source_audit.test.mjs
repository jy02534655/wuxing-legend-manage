// runtime_source_audit.test.mjs — 会话 DD / AB-PLAN-124 / AB-REQ-128 / A230（端口 5192 预留，只读真实游戏仓）
// 运行期数据源一致性总校验：
//   1) 33 分类源路径 / 格式指纹 / 条目计数 / R-Demo 层级 / 读写边界（对拍数据字典 + 归属文档 + 真实项目库）；
//   2) 逐怪掉落（original/monsters.json）与公共掉落表（drops/drops.json）两条路径严格区分、不混算；
//   3) 跨文件引用完整性（道具图标、怪物图像、NPC 对话入口、地图连接、套装成员、商店服务、任务地图/NPC、卡池）；
//   4) Godot 脚本实际读路径对拍（g_*.gd 与相关 loader），列孤儿文件与未登记路径，离线「原版资料库」不计入运行期源；
//   5) 校验 reports/运行期数据源一致性总校验-2026-12-30.md 机器可核对附录与 docs/交接-P2-DD到C.md；
//   6) 真实游戏仓 resources/data/** 全程只读（前后整树 sha256 一致）。
// 默认只读；设置 DD_EMIT_JSON=<path> 时把审计事实另存（仅用于生成报告附录，不写游戏仓）。
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const AB = path.resolve(HERE, '..');
const ROOT = path.resolve(AB, '..');
const GAME = process.env.DD_GAME_REPO || 'E:/游戏/我的传奇';
const R = 'resources/data';
const PORT = Number(process.env.DD_PORT || 5192);
const REPORT = path.join(ROOT, 'reports', '运行期数据源一致性总校验-2026-12-30.md');
const HANDOFF = path.join(ROOT, 'docs', '交接-P2-DD到C.md');
const REGISTRY_DB = path.join(AB, 'server/data/registry.db');

process.env.ASSETBOARD_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'dd-audit-'));
const { CATEGORIES } = await import('../server/src/core/importers/index.js');
const { buildOwnershipReport, deriveManagedRelPaths, parseOwnershipDoc } = await import('../server/src/core/ownershipGuard.js');
const { detectFingerprint } = await import('../server/src/core/formatFingerprint.js');
const { computeDerivedEntries } = await import('../server/src/core/derivedSources.js');
const pub = await import('../server/src/core/publisher.js');

let pass = 0;
let fail = 0;
const failures = [];
const ok = (name, cond, detail = '') => {
  if (cond) { pass += 1; console.log(`  ✓ PASS ${name}`); }
  else { fail += 1; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.error(`  ✗ FAIL ${name}${detail ? ' :: ' + detail : ''}`); }
};
const readRel = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const exists = (p) => fs.existsSync(p);
const clip = (v, n = 300) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > n ? s.slice(0, n) + '…' : s;
};
const checkPortFree = (port) => new Promise((resolve) => {
  const srv = net.createServer();
  srv.once('error', () => resolve(false));
  srv.listen(port, '127.0.0.1', () => srv.close(() => resolve(true)));
});
function hashTree(dir) {
  const files = [];
  const walk = (d, base) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const abs = path.join(d, e.name);
      const rel = base ? `${base}/${e.name}` : e.name;
      if (e.isDirectory()) walk(abs, rel);
      else files.push(rel);
    }
  };
  walk(dir, '');
  files.sort();
  const h = crypto.createHash('sha256');
  for (const rel of files) {
    h.update(rel);
    h.update('\0');
    h.update(fs.readFileSync(path.join(dir, rel)));
    h.update('\0');
  }
  return { files: files.length, sha256: h.digest('hex') };
}

function walkData(dir, relBase = '') {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = relBase ? `${relBase}/${e.name}` : e.name;
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === 'legacy' || e.name === 'sim') continue;
      out.push(...walkData(abs, rel));
    } else if (/\.(json|tres)$/.test(e.name)) out.push(rel);
  }
  return out.sort();
}
function walkGd(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.name === 'addons') continue;
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walkGd(abs));
    else if (e.name.endsWith('.gd')) out.push(abs);
  }
  return out;
}
function canonicalFp(text) {
  const fp = detectFingerprint(text);
  const indent = fp.indent === '\t' ? 'TAB' : `SPACE(${fp.indent.length})`;
  return `${indent} / ${fp.eol === '\r\n' ? 'CRLF' : 'LF'} / 尾换行${fp.trailingNewline ? '✓' : '✗'} / ${fp.bom ? 'BOM✓' : '无 BOM'}`;
}
function parseDictFp(cell) {
  const out = [];
  for (const part of String(cell || '').split(/[；;]/)) {
    const s = part.trim();
    if (!s) continue;
    const ind = s.match(/SPACE\((\d+)\)/) ? `SPACE(${s.match(/SPACE\((\d+)\)/)[1]})` : (/\bTAB\b/.test(s) ? 'TAB' : '');
    const eol = /CRLF/.test(s) ? 'CRLF' : (/LF/.test(s) ? 'LF' : '');
    const tn = /(?:尾换行|末尾换行)\s*✓/.test(s) ? '尾换行✓' : (/(?:尾换行|末尾换行)\s*✗/.test(s) ? '尾换行✗' : '');
    const bom = /无\s*BOM/.test(s) ? '无 BOM' : (/BOM\s*✓/.test(s) ? 'BOM✓' : '');
    const countM = s.match(/（\s*(\d+)\s*文件\s*）/);
    out.push({ canon: `${ind} / ${eol} / ${tn} / ${bom}`, count: countM ? Number(countM[1]) : null });
  }
  return out;
}

function computeAudit() {
  const dataDir = path.join(GAME, R);
  const docText = readRel('docs/文件权威源归属.md');
  const docEntries = parseOwnershipDoc(docText).entries;
  const ownershipRaw = buildOwnershipReport({ projectPath: GAME, docText, managedRelPaths: deriveManagedRelPaths(GAME) });
  const ownership = {
    registered: ownershipRaw.registered.length,
    unregistered: ownershipRaw.unregistered.length,
    fingerprint_mismatch: ownershipRaw.fingerprint_mismatch.length,
    unregistered_no_fingerprint_only: ownershipRaw.unregistered.every((u) => u.registered === true && u.actual === null),
    unregistered_json_count: ownershipRaw.unregistered.filter((u) => u.path.endsWith('.json')).length,
    unregistered_paths: ownershipRaw.unregistered.map((u) => u.path).sort(),
    doc_entries: docEntries.length,
    doc_entries_with_fp: docEntries.filter((e) => e.fingerprint).length,
  };

  // 真实项目库（只读）
  let projectId = '';
  if (exists(REGISTRY_DB)) {
    try {
      const rdb = new DatabaseSync(REGISTRY_DB, { readOnly: true });
      const row = rdb.prepare('SELECT id, path FROM project').all().find((p) => path.resolve(String(p.path || '')) === path.resolve(GAME));
      if (row) projectId = row.id;
      rdb.close();
    } catch { /* 项目库读取失败由后续计数断言暴露 */ }
  }
  const dbCounts = new Map();
  let dbTotal = 0;
  if (projectId) {
    const pdb = new DatabaseSync(path.join(GAME, '.asset-board', 'asset-board.db'), { readOnly: true });
    for (const r of pdb.prepare('SELECT category, COUNT(*) c FROM asset WHERE project_id = ? GROUP BY category').all(projectId)) {
      dbCounts.set(r.category, Number(r.c));
      dbTotal += Number(r.c);
    }
    pdb.close();
  }

  // 数据字典 33 分类表解析
  const dict = new Map();
  for (const l of readRel('docs/数据字典-2026-12-30.md').split(/\r?\n/)) {
    const cells = l.split('|').slice(1, -1).map((x) => x.trim());
    if (cells.length < 13 || !/^\d+$/.test(cells[0])) continue;
    const key = (cells[1].match(/`([^`]+)`/) || [])[1];
    if (!key) continue;
    dict.set(key, { no: Number(cells[0]), name: cells[2], count: Number(cells[7]), source: cells[10].replace(/`/g, ''), fp: cells[11], own: cells[12] });
  }

  // 派生域条目（图鉴）
  const derived = computeDerivedEntries(GAME);
  const J = (rel) => JSON.parse(fs.readFileSync(path.join(dataDir, rel), 'utf8').replace(/^\uFEFF/, ''));
  const itemsJson = J('items/items.json');
  const oiJson = J('original/items.json');
  const omJson = J('original/monsters.json');
  const onJson = J('original/npcs.json');
  const ompJson = J('original/maps.json');
  const omkJson = J('original/map_links.json');
  const setsJson = J('original/set_bonuses.json');
  const mapsTres = fs.readdirSync(path.join(dataDir, 'maps')).filter((f) => f.endsWith('.tres'));
  const monstersTres = fs.readdirSync(path.join(dataDir, 'monsters')).filter((f) => f.endsWith('.tres'));
  const dungeonsTres = fs.readdirSync(path.join(dataDir, 'dungeons')).filter((f) => f.endsWith('.tres'));
  const tpTres = fs.readdirSync(path.join(dataDir, 'npcs/teleport_profiles')).filter((f) => f.endsWith('.tres'));
  const countOfJson = (rel, rootKey, arrKey) => {
    const raw = J(rel);
    if (Array.isArray(raw)) return raw.length;
    if (rootKey) return Array.isArray(raw[rootKey]) ? raw[rootKey].length : 0;
    if (arrKey) return Array.isArray(raw[arrKey]) ? raw[arrKey].length : 0;
    return 0;
  };
  const sourceCounts = {
    item: itemsJson.entries.length,
    original_item: Object.keys(oiJson.items).length,
    original_monster: Object.keys(omJson.monsters).length,
    original_drop: new Set((omJson.drops || []).filter((d) => d && d.original_monster_id !== undefined).map((d) => `${d.original_monster_id}#${d.drop_set}`)).size,
    equip_set: setsJson.sets.length,
    original_npc: Object.keys(onJson.npcs).length,
    original_dialog_page: Object.keys(onJson.pages).length,
    original_map: Object.keys(ompJson.maps).length,
    original_map_link: omkJson.movement.length,
    original_safe_zone: omkJson.safe_zones.length,
    card: J('cards/cards.json').cards.length,
    quest: J('quests/quests.json').entries.length,
    npc: J('npcs/npcs.json').entries.length,
    shop: J('shops/shops.json').entries.length,
    skill: J('skills/skills.json').entries.length,
    achievement: J('achievements/achievements.json').achievements.length,
    map: mapsTres.length,
    monster: monstersTres.length,
    treasure: J('treasure/treasure_spots.json').entries.length,
    divination: J('divination/fortune_pool.json').fortunes.length,
    spawn: Object.keys(J('spawn/town_density.json').regions || {}).length,
    achievement_category: countOfJson('achievements/categories.json', 'categories', 'categories'),
    achievement_series: countOfJson('achievements/series.json', 'series', 'series'),
    achievement_map_set: countOfJson('achievements/map_sets.json', 'map_sets', 'map_sets'),
    achievement_title: countOfJson('achievements/titles.json', 'titles', 'titles'),
    achievement_reward_pack: countOfJson('achievements/reward_packs.json', 'packs', 'packs'),
    achievement_milestone: countOfJson('achievements/milestones.json', 'milestones', 'milestones'),
    achievement_cosmetic: countOfJson('achievements/cosmetics.json', 'cosmetics', 'cosmetics'),
    achievement_shop: countOfJson('achievements/shop.json', 'shop', 'shop'),
    codex_group: derived.codex_group.length,
    codex: derived.codex.length,
    dungeon: dungeonsTres.length,
    teleport_profile: tpTres.length,
  };

  function filesForCat(c) {
    const rel = c.source_glob.replace(/^resources\/data\//, '');
    const abs = path.join(dataDir, rel);
    if (rel.includes('*')) {
      const dir = path.dirname(abs);
      const suffix = rel.split('*')[1] || '';
      return fs.readdirSync(dir).filter((f) => f.endsWith(suffix)).sort().map((f) => `${path.dirname(rel)}/${f}`);
    }
    if (exists(abs) && fs.statSync(abs).isDirectory()) {
      return fs.readdirSync(abs).filter((f) => f.endsWith('.json') || f.endsWith('.tres')).sort().map((f) => `${rel}/${f}`);
    }
    return exists(abs) ? [rel] : [];
  }
  const ro = new Set([...Object.keys(pub.READONLY_BROWSE), ...pub.READONLY_CATEGORIES]);
  const boundaryOf = (key) => {
    if (key === 'original_drop') return 'DROP_GROUP_WRITABLE';
    if (key === 'map') return 'MAP_WRITABLE_FIELDS';
    if (ro.has(key)) return 'READONLY_BROWSE';
    if (key in pub.WRITABLE) return 'WRITABLE';
    return 'UNKNOWN';
  };
  function globMatch(rel, patterns) {
    for (const p of patterns) {
      if (p === rel) return p;
      if (p.includes('*')) {
        const rx = new RegExp('^' + p.split('*').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*') + '$');
        if (rx.test(rel)) return p;
      }
    }
    return null;
  }
  const categories = [];
  for (const c of CATEGORIES) {
    const relGlob = c.source_glob.replace(/^resources\/data\//, '');
    const files = filesForCat(c);
    const dist = {};
    for (const f of files) {
      const canon = canonicalFp(fs.readFileSync(path.join(dataDir, f), 'utf8'));
      dist[canon] = (dist[canon] || 0) + 1;
    }
    const fps = Object.keys(dist);
    const fp = fps.length === 1 ? fps[0] : fps.map((k) => `${k}（${dist[k]} 文件）`).join('；');
    const d = dict.get(c.key);
    let dictFpOk = false;
    if (d) {
      const parsed = parseDictFp(d.fp);
      if (fps.length === 1) dictFpOk = parsed.length >= 1 && parsed[0].canon === fps[0];
      else dictFpOk = parsed.length === fps.length && parsed.every((p) => dist[p.canon] !== undefined && (p.count === null || p.count === dist[p.canon]));
    }
    const layer = c.source_glob.includes('/original/') ? 'R' : 'Demo';
    const derivedFlag = !!c.derived;
    const owned = files.every((f) => !!globMatch(f, docEntries.map((e) => e.path)));
    categories.push({
      key: c.key,
      name: c.name,
      layer,
      derived: derivedFlag,
      source: relGlob,
      file_count: files.length,
      fingerprint: fp,
      fp_dist: dist,
      source_count: sourceCounts[c.key],
      db_count: dbCounts.get(c.key) ?? null,
      dict_count: d ? d.count : null,
      dict_fp_ok: dictFpOk,
      owned,
      boundary: boundaryOf(c.key),
    });
  }
  const catSummary = {
    total: categories.length,
    r_layer: categories.filter((c) => c.layer === 'R').length,
    demo_layer: categories.filter((c) => c.layer === 'Demo').length,
    derived: categories.filter((c) => c.derived).length,
    source_total: categories.reduce((n, c) => n + c.source_count, 0),
    db_total: dbTotal,
    dict_total: categories.reduce((n, c) => n + (c.dict_count || 0), 0),
    source_db_mismatch: categories.filter((c) => c.source_count !== c.db_count).map((c) => c.key),
    source_dict_mismatch: categories.filter((c) => c.source_count !== c.dict_count).map((c) => c.key),
    dict_fp_mismatch: categories.filter((c) => !c.dict_fp_ok).map((c) => c.key),
    unowned: categories.filter((c) => !c.owned).map((c) => c.key),
    boundary_counts: {
      WRITABLE: categories.filter((c) => c.boundary === 'WRITABLE').length,
      READONLY_BROWSE: categories.filter((c) => c.boundary === 'READONLY_BROWSE').length,
      DROP_GROUP_WRITABLE: categories.filter((c) => c.boundary === 'DROP_GROUP_WRITABLE').length,
      MAP_WRITABLE_FIELDS: categories.filter((c) => c.boundary === 'MAP_WRITABLE_FIELDS').length,
    },
  };

  // 双掉落路径
  const dropRows = omJson.drops || [];
  const origGroups = new Set(dropRows.filter((d) => d && d.original_monster_id !== undefined).map((d) => `${d.original_monster_id}#${d.drop_set}`));
  const oiKeys = new Set(Object.keys(oiJson.items));
  const itemKeys = new Set(itemsJson.entries.map((x) => String(x.item_id)));
  const demoDrops = J('drops/drops.json').entries;
  const demoDropRefs = demoDrops.flatMap((t) => (t.entries || []).map((e) => String(e.item_id)));
  const origDropMissingMonster = dropRows.filter((d) => d && d.original_monster_id !== undefined && !omJson.monsters[String(d.original_monster_id)]).length;
  const origDropMissingItem = dropRows.filter((d) => d && d.item_id && d.item_id !== 'gold' && !itemKeys.has(String(d.item_id)) && !oiKeys.has(String(d.item_id).replace(/^original_/, ''))).length;
  const demoDropMissing = [...new Set(demoDropRefs)].filter((id) => id !== 'gold' && !itemKeys.has(id) && !oiKeys.has(id.replace(/^original_/, ''))).length;
  const lootSrc = fs.readFileSync(path.join(GAME, 'scripts/core/g_loot_service.gd'), 'utf8');
  const origTableSrc = fs.readFileSync(path.join(GAME, 'scripts/core/g_original_monster_table.gd'), 'utf8');
  const drops = {
    original: {
      file: 'original/monsters.json',
      monsters: Object.keys(omJson.monsters).length,
      drop_rows: dropRows.length,
      groups: origGroups.size,
      missing_monster_refs: origDropMissingMonster,
      missing_item_refs: origDropMissingItem,
      non_original_item_targets_distinct: [...new Set(dropRows.filter((d) => d && d.item_id && !/^original_\d+$/.test(d.item_id)).map((d) => d.item_id))].length,
      source_category: CATEGORIES.find((c) => c.key === 'original_drop').source_glob.replace(/^resources\/data\//, ''),
    },
    demo: {
      file: 'drops/drops.json',
      tables: demoDrops.length,
      entries: demoDropRefs.length,
      distinct_targets: new Set(demoDropRefs).size,
      gold_rows: demoDropRefs.filter((x) => x === 'gold').length,
      missing_item_refs_excluding_gold: demoDropMissing,
      source_category_probe: pub.PROB_WRITABLE.drop.file.replace(/^resources\/data\//, ''),
    },
    separate: true,
    code_guard: /if MONSTER_REWARDS\.has_monster\(kind_or_id\):/.test(lootSrc) && /roll_drops\(kind_or_id/.test(lootSrc),
    original_table_reads: /MONSTER_PATH := "res:\/\/resources\/data\/original\/monsters\.json"/.test(origTableSrc) && /ITEM_PATH := "res:\/\/resources\/data\/original\/items\.json"/.test(origTableSrc),
    no_mix: CATEGORIES.find((c) => c.key === 'original_drop').source_glob.endsWith('original/monsters.json')
      && pub.PROB_WRITABLE.drop.file.endsWith('drops/drops.json')
      && CATEGORIES.find((c) => c.key === 'original_drop').source_glob !== pub.PROB_WRITABLE.drop.file,
  };

  // 跨文件引用完整性
  const pages = new Set(Object.keys(onJson.pages));
  const maps = new Set(Object.keys(ompJson.maps));
  const mapDir = path.join(dataDir, 'maps');
  const mapIds = new Set();
  for (const f of mapsTres) {
    const t = fs.readFileSync(path.join(mapDir, f), 'utf8');
    const m = t.match(/^map_id\s*=\s*"([^"]+)"/m);
    mapIds.add(m ? m[1] : f.replace(/\.tres$/, ''));
  }
  const npcDemo = new Set(J('npcs/npcs.json').entries.map((x) => String(x.npc_id)));
  let buttons = 0;
  let btnMissing = 0;
  for (const p of Object.values(onJson.pages)) for (const b of (p.buttons || [])) {
    buttons += 1;
    const dest = b && b.destination_page;
    if (dest !== undefined && dest !== null && Number(dest) !== 0 && !pages.has(String(dest))) btnMissing += 1;
  }
  let shopRows = 0;
  let shopItemMissing = 0;
  for (const n of Object.values(onJson.npcs)) {
    for (const pg of (n.shop && n.shop.pages) || []) for (const it of (pg.items || [])) {
      shopRows += 1;
      if (it.original_item_id !== undefined && !oiKeys.has(String(it.original_item_id))) shopItemMissing += 1;
    }
  }
  const shopStock = J('shops/shops.json').entries.flatMap((s) => s.stock_template || []);
  const gtableSrc = fs.readFileSync(path.join(GAME, 'scripts/core/g_original_monster_table.gd'), 'utf8');
  const start = gtableSrc.indexOf('const KIND_ORIGINAL_IDS');
  const block = gtableSrc.slice(start, gtableSrc.indexOf('\n}', start));
  const pairMatches = [...block.matchAll(/"([^"]+)"\s*:\s*(\d+)/g)];
  const kindIds = new Set(pairMatches.map((m) => m[1]));
  const spawnKinds = new Set();
  for (const f of mapsTres) {
    const t = fs.readFileSync(path.join(mapDir, f), 'utf8');
    for (const m of t.matchAll(/"kind"\s*:\s*"([^"]+)"/g)) spawnKinds.add(m[1]);
  }
  const questsJson = J('quests/quests.json').entries;
  const killTargets = new Set();
  for (const q of questsJson) for (const o of (q.objectives || [])) if (o.kind === 'kill' && o.target_id) killTargets.add(String(o.target_id));
  const demoMonsterSrc = fs.readFileSync(path.join(dataDir, 'monsters/mob_wolf_01.tres'), 'utf8');
  const demoMonsterIds = new Set([...(demoMonsterSrc.match(/monster_id\s*=\s*&?"([^"]+)"/) || [])].slice(1));
  const iconDir = path.join(GAME, 'assets/ui/icons/item');
  const iconFiles = fs.readdirSync(iconDir);
  const pools = J('cards/card_pools.json').pools || {};
  const poolEntries = Object.entries(pools).filter(([k]) => k !== 'defaults').flatMap(([, p]) => p.entries || []);
  const cardIds = new Set(J('cards/cards.json').cards.map((c) => String(c.card_id)));
  const references = {
    item_icon: {
      items: itemsJson.entries.length,
      present: itemsJson.entries.filter((x) => exists(path.join(iconDir, `${x.item_id}.png`))).length,
      missing: itemsJson.entries.filter((x) => !exists(path.join(iconDir, `${x.item_id}.png`))).length,
      icon_files: iconFiles.length,
      micon_files: iconFiles.filter((f) => f.startsWith('micon_')).length,
      sample_missing: itemsJson.entries.filter((x) => !exists(path.join(iconDir, `${x.item_id}.png`))).slice(0, 8).map((x) => x.item_id),
    },
    item_original_item: { refs: itemsJson.entries.filter((x) => x.original_item_id !== undefined).length, missing: itemsJson.entries.filter((x) => x.original_item_id !== undefined && !oiKeys.has(String(x.original_item_id))).length },
    monster_image: {
      total: Object.keys(omJson.monsters).length,
      image_nonzero: Object.values(omJson.monsters).filter((m) => m.image && Number(m.image) !== 0).length,
      image_id_nonzero: Object.values(omJson.monsters).filter((m) => m.image_id && Number(m.image_id) !== 0).length,
      kind_ids: kindIds.size,
      kind_ids_missing_monster: pairMatches.filter((m) => !omJson.monsters[String(m[2])]).length,
      spawn_kinds_distinct: spawnKinds.size,
      spawn_kinds_original_mapped: [...spawnKinds].filter((k) => kindIds.has(k)).length,
      spawn_kinds_unresolved: [...spawnKinds].filter((k) => !kindIds.has(k)).sort(),
    },
    npc_dialog: {
      npcs: Object.keys(onJson.npcs).length,
      pages: Object.keys(onJson.pages).length,
      entry_page_missing: Object.values(onJson.npcs).filter((n) => n.entry_page !== undefined && n.entry_page !== null && Number(n.entry_page) !== 0 && !pages.has(String(n.entry_page))).length,
      reachable_page_missing: Object.values(onJson.npcs).flatMap((n) => (n.reachable_page_ids || []).map(String)).filter((p) => p !== '0' && !pages.has(p)).length,
      buttons,
      button_dest_missing: btnMissing,
    },
    npc_shop: {
      shops: Object.keys(onJson.shops || {}).length,
      item_rows: shopRows,
      item_missing: shopItemMissing,
    },
    map_links: {
      maps: Object.keys(ompJson.maps).length,
      regions: Object.keys(ompJson.regions).length,
      movement: omkJson.movement.length,
      movement_missing_map: omkJson.movement.filter((m) => (m.source_map_id && String(m.source_map_id) !== '0' && !maps.has(String(m.source_map_id))) || (m.destination_map_id && String(m.destination_map_id) !== '0' && !maps.has(String(m.destination_map_id)))).length,
      movement_source_zero_sentinel: omkJson.movement.filter((m) => String(m.source_map_id) === '0').length,
      safe_zones: omkJson.safe_zones.length,
      safe_zones_missing_map: omkJson.safe_zones.filter((z) => (z.map_id && !maps.has(String(z.map_id))) || (z.bind_map_id && String(z.bind_map_id) !== '0' && !maps.has(String(z.bind_map_id)))).length,
    },
    equip_sets: {
      sets: setsJson.sets.length,
      members: setsJson.sets.flatMap((s) => s.members || []).length,
      member_item_missing: setsJson.sets.flatMap((s) => s.members || []).filter((m) => !oiKeys.has(String(m.item_id))).length,
    },
    demo_shops: {
      shops: J('shops/shops.json').entries.length,
      stock_refs: shopStock.length,
      stock_missing: shopStock.filter((id) => !itemKeys.has(String(id)) && !(String(id).startsWith('original_') && oiKeys.has(String(id).slice(9)))).length,
      npc_missing: J('shops/shops.json').entries.filter((s) => s.npc_id && !npcDemo.has(String(s.npc_id))).length,
    },
    demo_drops: {
      tables: demoDrops.length,
      entries: demoDropRefs.length,
      distinct_targets: new Set(demoDropRefs).size,
      gold_rows: demoDropRefs.filter((x) => x === 'gold').length,
      missing_item_refs_excluding_gold: demoDropMissing,
    },
    quests: {
      total: questsJson.length,
      npc_missing: questsJson.filter((q) => (q.giver_npc && !npcDemo.has(String(q.giver_npc))) || (q.turn_in_npc && !npcDemo.has(String(q.turn_in_npc)))).length,
      objective_map_missing: questsJson.flatMap((q) => q.objectives || []).filter((o) => o.map_id && !mapIds.has(String(o.map_id))).length,
      npc_map_missing: J('npcs/npcs.json').entries.filter((n) => n.map_id && !mapIds.has(String(n.map_id))).length,
      kill_targets: killTargets.size,
      kill_unresolved: [...killTargets].filter((k) => !kindIds.has(k) && !demoMonsterIds.has(k)).sort(),
      kill_demo_monster: [...killTargets].filter((k) => demoMonsterIds.has(k)).sort(),
    },
    card_pools: {
      pools: Object.keys(pools).filter((k) => k !== 'defaults').length,
      entries: poolEntries.length,
      card_missing: poolEntries.filter((e) => !cardIds.has(String(e.card_id))).length,
    },
  };

  // Godot 读路径对拍：g_*.gd 全量 + scripts/data/ls_*.gd 定义层 loader + scripts/utils/ls_sprite_factory.gd 配置读取
  const allGd = walkGd(path.join(GAME, 'scripts'));
  const gOnly = allGd.filter((f) => /(^|[\\/])g_[^\\/]+\.gd$/.test(f));
  const lsDataFiles = exists(path.join(GAME, 'scripts/data'))
    ? fs.readdirSync(path.join(GAME, 'scripts/data')).filter((f) => /^ls_.*\.gd$/.test(f)).sort().map((f) => path.join(GAME, 'scripts/data', f))
    : [];
  const extraGd = [path.join(GAME, 'scripts/utils/ls_sprite_factory.gd')].filter((f) => exists(f));
  const gdFiles = [...gOnly, ...lsDataFiles, ...extraGd];
  const read = new Map();
  const add = (rel, ev) => { if (!read.has(rel)) read.set(rel, []); read.get(rel).push(ev); };
  const dirRefs = [];
  const dynamicRefs = [];
  const missingRefs = [];
  let offlineRefs = 0;
  for (const abs of gdFiles) {
    const relGd = abs.slice(GAME.length + 1).replace(/\\/g, '/');
    const lines = fs.readFileSync(abs, 'utf8').split(/\r?\n/);
    lines.forEach((line, i) => {
      if (/^\s*#/.test(line)) return;
      if (/原版资料库/.test(line)) offlineRefs += 1;
      const where = `${relGd}:${i + 1}`;
      for (const m of line.matchAll(/res:\/\/resources\/data\/([A-Za-z0-9_./%{}*-]+)/g)) {
        const p = m[1].replace(/["')\s].*$/, '');
        if (/[%{}*]/.test(p)) { dynamicRefs.push({ pattern: p, where }); continue; }
        const full = path.join(dataDir, p);
        const isDir = p.endsWith('/') || (exists(full) && fs.statSync(full).isDirectory());
        if (isDir) {
          const dirRel = p.replace(/\/$/, '');
          const absDir = path.join(dataDir, dirRel);
          if (!exists(absDir)) { dirRefs.push({ dir: dirRel, where, exists: false, files: 0 }); continue; }
          const recursive = relGd.endsWith('g_data_manager.gd') && dirRel === 'quests';
          const hasLoader = /_load_dir\(/.test(line) || /DirAccess/.test(line) || relGd.endsWith('g_data_manager.gd');
          const list = recursive ? walkData(absDir, dirRel) : (hasLoader ? fs.readdirSync(absDir).filter((f) => f.endsWith('.tres')).sort().map((f) => `${dirRel}/${f}`) : []);
          const tres = list.filter((f) => f.endsWith('.tres'));
          dirRefs.push({ dir: dirRel, where, exists: true, files: tres.length, recursive });
          for (const f of tres) add(f, where);
        } else if (!exists(full)) {
          missingRefs.push({ path: p, where });
        } else {
          add(p, where);
        }
      }
    });
  }
  // 配置/清单 loader 读取（ls_*.gd）
  const lsDir = path.join(GAME, 'scripts/data');
  for (const f of fs.readdirSync(lsDir).filter((x) => /^ls_.*\.gd$/.test(x)).sort()) {
    const text = fs.readFileSync(path.join(lsDir, f), 'utf8');
    if (!text.includes('res://resources/data')) continue;
    const ev = `scripts/data/${f}`;
    const baseM = text.match(/DEFAULT_DIR\s*:?=\s*"res:\/\/resources\/data\/([^"]+)"/);
    const base = baseM ? baseM[1] : '';
    for (const m of text.matchAll(/res:\/\/resources\/data\/([A-Za-z0-9_./-]+)/g)) {
      const p = m[1];
      const full = path.join(dataDir, p);
      if (exists(full) && fs.statSync(full).isFile()) add(p, ev);
    }
    if (base) {
      for (const m of text.matchAll(/"([A-Za-z0-9_.-]+\.json)"/g)) {
        const cand = `${base}/${m[1]}`;
        const full = path.join(dataDir, cand);
        if (exists(full) && fs.statSync(full).isFile()) add(cand, ev);
      }
      if (/codex_%s\.json/.test(text)) {
        const vols = J(`${base}/volumes.json`);
        for (const v of vols.volumes || []) {
          const cand = `${base}/codex_${v.id}.json`;
          if (exists(path.join(dataDir, cand))) add(cand, ev);
        }
      }
    }
  }
  const dataFiles = walkData(dataDir);
  const readFiles = [...read.keys()].sort();
  const orphanFiles = dataFiles.filter((f) => !read.has(f));
  const unregisteredRead = readFiles.filter((f) => !globMatch(f, docEntries.map((e) => e.path))).map((f) => ({ path: f, evidence: read.get(f)[0] }));
  const orphanRegistered = orphanFiles.filter((f) => !!globMatch(f, docEntries.map((e) => e.path)));
  const orphanUnregistered = orphanFiles.filter((f) => !globMatch(f, docEntries.map((e) => e.path)));
  const godot = {
    gd_files_all: gdFiles.length,
    gd_files_g: gOnly.length,
    data_files: dataFiles.length,
    read_files: readFiles.length,
    direct_g_read: {
      patterns: readFiles.filter((f) => (read.get(f) || []).some((e) => /\/g_[^/]+\.gd:/.test(e))).length,
      dir_refs: dirRefs,
      dynamic_refs: dynamicRefs,
      missing_refs: missingRefs,
      offline_references: offlineRefs,
      offline_gdignore: exists(path.join(GAME, '原版资料库/.gdignore')),
    },
    orphans: orphanFiles,
    orphan_registered: orphanRegistered,
    orphan_unregistered: orphanUnregistered,
    unregistered_read: unregisteredRead,
    ls_loaders: fs.readdirSync(lsDir).filter((x) => /^ls_.*\.gd$/.test(x)).sort(),
  };

  const thresholds = {
    p0_fail_if: ['codex/ownership fingerprint_mismatch > 0', '33 分类 source_count != db_count / dict_count', 'critical cross-file missing > 0', 'dual drop paths mixed', 'game repo data tree changed'],
    p1_alert_if: ['unregistered_read > baseline 4', 'orphans > baseline 6', 'item_icon missing > 117', 'dict §2 ownership column stale wording'],
    baseline: {
      ownership_fingerprint_mismatch: ownership.fingerprint_mismatch,
      category_mismatches: catSummary.source_db_mismatch.length + catSummary.source_dict_mismatch.length,
      cross_file_missing: references.item_original_item.missing + references.item_icon.missing + references.npc_dialog.entry_page_missing + references.npc_dialog.reachable_page_missing + references.npc_dialog.button_dest_missing + references.npc_shop.item_missing + references.map_links.movement_missing_map + references.map_links.safe_zones_missing_map + references.equip_sets.member_item_missing + references.demo_shops.stock_missing + references.demo_shops.npc_missing + references.demo_drops.missing_item_refs_excluding_gold + references.quests.npc_missing + references.quests.objective_map_missing + references.quests.npc_map_missing + references.card_pools.card_missing,
      unregistered_read: unregisteredRead.length,
      orphans: orphanFiles.length,
      item_icon_missing: references.item_icon.missing,
    },
  };

  return {
    plan: 'AB-PLAN-124',
    requirement: 'AB-REQ-128',
    acceptance: 'A230',
    bug: 'AB-076 (bug_81afde96-1bb1-4abe-9537-b458e205f94d)',
    script: 'asset-board/tests/runtime_source_audit.test.mjs',
    port: PORT,
    game_repo: 'E:/游戏/我的传奇',
    project_id: projectId,
    ownership,
    categories,
    category_summary: catSummary,
    drops,
    references,
    godot,
    thresholds,
  };
}

async function main() {
  console.log(`=== runtime_source_audit.test.mjs（DD / AB-PLAN-124 / AB-REQ-128 / A230；端口 ${PORT}）===`);
  ok(`端口 ${PORT} 空闲且与其它会话不冲突`, await checkPortFree(PORT));

  const treeBefore = hashTree(path.join(GAME, R));
  const audit = computeAudit();

  if (process.env.DD_EMIT_JSON) {
    fs.writeFileSync(process.env.DD_EMIT_JSON, JSON.stringify(audit, null, 2));
    console.log(`  ⓘ 审计事实已写 ${process.env.DD_EMIT_JSON}`);
  }

  // ── [1] 交付文档 + 附录 ──
  const report = exists(REPORT) ? readRel('reports/运行期数据源一致性总校验-2026-12-30.md') : '';
  const handoff = exists(HANDOFF) ? readRel('docs/交接-P2-DD到C.md') : '';
  ok('[1] 总校验报告已落盘', !!report);
  ok('[1] 交接文档 docs/交接-P2-DD到C.md 已落盘', !!handoff);
  const m = report.match(/<!-- dd:data:start -->\s*```json\s*([\s\S]*?)\s*```\s*<!-- dd:data:end -->/);
  ok('[1] 报告含 dd:data 机器可核对 JSON 附录', !!m);
  let data = null;
  if (m) { try { data = JSON.parse(m[1]); } catch (e) { console.error('  附录 JSON 解析失败:', e.message); } }
  ok('[1] 附录 JSON 合法且元信息齐全',
    !!data && data.plan === 'AB-PLAN-124' && data.requirement === 'AB-REQ-128' && data.acceptance === 'A230' && String(data.bug || '').includes('AB-076') && data.port === PORT);
  ok('[1] 附录审计事实与本次只读实测一致（33 分类 / 指纹 / 计数 / 掉落 / 引用 / Godot 读路径）',
    !!data && JSON.stringify(data.categories) === JSON.stringify(audit.categories)
      && JSON.stringify(data.category_summary) === JSON.stringify(audit.category_summary)
      && JSON.stringify(data.ownership) === JSON.stringify(audit.ownership)
      && JSON.stringify(data.drops) === JSON.stringify(audit.drops)
      && JSON.stringify(data.references) === JSON.stringify(audit.references)
      && JSON.stringify(data.godot) === JSON.stringify(audit.godot),
    '附录数值与实时实测不一致，需重跑生成报告附录');
  ok('[1] 正文表格逐项列出 33 分类（| `key` | 行）',
    audit.categories.every((c) => report.split('\n').some((l) => l.trim().startsWith(`| \`${c.key}\``))));
  ok('[1] 报告写明双掉落路径、R/Demo 层、孤儿/未登记路径、原版资料库离线口径与告警阈值',
    /original\/monsters\.json/.test(report) && /drops\/drops\.json/.test(report) && /R 层|R层/.test(report)
    && /孤儿/.test(report) && /未登记/.test(report) && /原版资料库/.test(report) && /告警阈值/.test(report));
  ok('[1] 交接文档含 AB-PLAN-124 / AB-REQ-128 / A230 / AB-076 与真仓零改动声明',
    !!handoff && /AB-PLAN-124/.test(handoff) && /AB-REQ-128/.test(handoff) && /A230/.test(handoff)
    && /AB-076/.test(handoff) && /零改动|未改|只读/.test(handoff));

  // ── [2] 归属文档与格式指纹 ──
  console.log('\n[DD-1] 33 分类源归属 / 指纹 / 计数 / 层级');
  ok('归属文档解析 37 已登记（含指纹）且 fingerprint_mismatch=0', audit.ownership.registered === 37 && audit.ownership.fingerprint_mismatch === 0, JSON.stringify(audit.ownership));
  ok('unregistered 仅 7 条无指纹 .tres/通配行且不含任何 .json（CV 基线）',
    audit.ownership.unregistered === 7 && audit.ownership.unregistered_no_fingerprint_only && audit.ownership.unregistered_json_count === 0);
  ok('33 分类覆盖（CATEGORIES 33 与数据字典 33 一一对应）', audit.categories.length === 33 && audit.category_summary.total === 33);
  ok('33 分类 R 层 9 / Demo 层 24（派生域 2 表 codex/codex_group）',
    audit.category_summary.r_layer === 9 && audit.category_summary.demo_layer === 24 && audit.category_summary.derived === 2,
    JSON.stringify({ r: audit.category_summary.r_layer, demo: audit.category_summary.demo_layer }));
  ok('源条目合计 6519 且真实项目库 33 分类合计 6519（逐分类零差异）',
    audit.category_summary.source_total === 6519 && audit.category_summary.db_total === 6519 && audit.category_summary.source_db_mismatch.length === 0,
    JSON.stringify({ source: audit.category_summary.source_total, db: audit.category_summary.db_total, mismatch: audit.category_summary.source_db_mismatch }));
  ok('数据字典 33 分类资产数逐类一致且格式指纹逐类一致（dict mismatch=0）',
    audit.category_summary.source_dict_mismatch.length === 0 && audit.category_summary.dict_fp_mismatch.length === 0,
    JSON.stringify({ count: audit.category_summary.source_dict_mismatch, fp: audit.category_summary.dict_fp_mismatch }));
  ok('33 分类源文件全部可在归属文档匹配（owned 33/33）', audit.category_summary.unowned.length === 0, JSON.stringify(audit.category_summary.unowned));
  ok('读写边界与 publisher.js 口径一致（WRITABLE 20 / READONLY_BROWSE 11 / special 2）',
    audit.category_summary.boundary_counts.WRITABLE === 20 && audit.category_summary.boundary_counts.READONLY_BROWSE === 11
      && audit.category_summary.boundary_counts.DROP_GROUP_WRITABLE === 1 && audit.category_summary.boundary_counts.MAP_WRITABLE_FIELDS === 1,
    JSON.stringify(audit.category_summary.boundary_counts));
  const catByKey = new Map(audit.categories.map((c) => [c.key, c]));
  ok('关键分类指纹抽查：original/monsters.json TAB+LF+无尾换行、original/items.json SPACE(2)+LF+无尾换行、codex 55 文件=54 LF+1 CRLF',
    catByKey.get('original_monster').fingerprint === 'TAB / LF / 尾换行✗ / 无 BOM'
      && catByKey.get('original_item').fingerprint === 'SPACE(2) / LF / 尾换行✗ / 无 BOM'
      && catByKey.get('codex').file_count === 55 && Object.keys(catByKey.get('codex').fp_dist).length === 2
      && catByKey.get('codex').fp_dist['SPACE(2) / LF / 尾换行✓ / 无 BOM'] === 54
      && catByKey.get('codex').fp_dist['SPACE(2) / CRLF / 尾换行✓ / 无 BOM'] === 1);
  ok('R 层 9 分类源文件均在 resources/data/original/**，Demo 层其余 24 分类不混入 original/**',
    audit.categories.filter((c) => c.layer === 'R').every((c) => c.source.startsWith('original/'))
      && audit.categories.filter((c) => c.layer === 'Demo').every((c) => !c.source.startsWith('original/')));

  // ── [3] 双掉落路径 ──
  console.log('\n[DD-2] 逐怪掉落 vs 公共掉落表双路径');
  ok('逐怪掉落仅走 original/monsters.json（original_drop 源 = original/monsters.json，410 怪 / 14754 行 / 407 组）',
    audit.drops.original.file === 'original/monsters.json' && audit.drops.original.source_category === 'original/monsters.json'
      && audit.drops.original.monsters === 410 && audit.drops.original.drop_rows === 14754 && audit.drops.original.groups === 407
      && audit.drops.original.groups === catByKey.get('original_drop').source_count,
    JSON.stringify(audit.drops.original));
  ok('逐怪掉落引用完整：缺怪=0、缺物品=0（含 non-original 18 个目标可解析至 Demo 物品或 gold）',
    audit.drops.original.missing_monster_refs === 0 && audit.drops.original.missing_item_refs === 0
      && audit.drops.original.non_original_item_targets_distinct === 18);
  ok('公共掉落表仅走 drops/drops.json（11 表 / 133 条 / 唯一允许虚拟货币 gold 11 行 / 缺物品=0）',
    audit.drops.demo.file === 'drops/drops.json' && audit.drops.demo.tables === 11 && audit.drops.demo.entries === 133
      && audit.drops.demo.gold_rows === 11 && audit.drops.demo.missing_item_refs_excluding_gold === 0,
    JSON.stringify(audit.drops.demo));
  ok('g_loot_service DROP-005 分支：已映射原版怪走逐怪 roll_drops，未命中才回落公共表且两路径不混算',
    audit.drops.separate === true && audit.drops.code_guard === true && audit.drops.original_table_reads === true && audit.drops.no_mix === true);

  // ── [4] 跨文件引用 ──
  console.log('\n[DD-2] 跨文件引用完整性');
  const ref = audit.references;
  ok('道具图标：297 道具 / 图标目录 235 PNG（含 55 micon_*）= 已匹配 180 / 缺图 117（如实列告警，不伪报 0）',
    ref.item_icon.items === 297 && ref.item_icon.icon_files === 235 && ref.item_icon.micon_files === 55
      && ref.item_icon.present === 180 && ref.item_icon.missing === 117,
    JSON.stringify({ present: ref.item_icon.present, missing: ref.item_icon.missing }));
  ok('道具→原版装备 original_item_id 断链=0', ref.item_original_item.missing === 0);
  ok('怪物图像/KIND 映射：410 怪（image 138 / image_id 408），376 kind→怪物 id 缺失=0，地图刷怪 326 种仅 5 种 Demo/特殊未映射',
    ref.monster_image.total === 410 && ref.monster_image.kind_ids === 376 && ref.monster_image.kind_ids_missing_monster === 0
      && ref.monster_image.spawn_kinds_distinct === 326 && ref.monster_image.spawn_kinds_original_mapped === 321
      && ref.monster_image.spawn_kinds_unresolved.length === 5,
    JSON.stringify(ref.monster_image.spawn_kinds_unresolved));
  ok('NPC 对话入口：170 NPC / 1006 页 / 1373 按钮，entry_page 缺失=0、reachable 缺失=0、按钮目标缺失=0',
    ref.npc_dialog.npcs === 170 && ref.npc_dialog.pages === 1006 && ref.npc_dialog.buttons === 1373
      && ref.npc_dialog.entry_page_missing === 0 && ref.npc_dialog.reachable_page_missing === 0 && ref.npc_dialog.button_dest_missing === 0);
  ok('NPC 商店 96 个 / 3132 行道具→原版物品断链=0', ref.npc_shop.shops === 96 && ref.npc_shop.item_rows === 3132 && ref.npc_shop.item_missing === 0);
  ok('地图连接 729 / 安全区 13 / 地图 289 / 区域 2131：缺失=0（source_map_id=0 哨兵 14 条符合 meta）',
    ref.map_links.movement === 729 && ref.map_links.safe_zones === 13 && ref.map_links.movement_missing_map === 0
      && ref.map_links.safe_zones_missing_map === 0 && ref.map_links.movement_source_zero_sentinel === 14);
  ok('套装 144 / 成员 306→原版物品断链=0', ref.equip_sets.sets === 144 && ref.equip_sets.members === 306 && ref.equip_sets.member_item_missing === 0);
  ok('Demo 商店 8 / 库存 251（original_NNN 解析到原版物品）断链=0，NPC 引用缺失=0',
    ref.demo_shops.shops === 8 && ref.demo_shops.stock_refs === 251 && ref.demo_shops.stock_missing === 0 && ref.demo_shops.npc_missing === 0);
  ok('任务 78：NPC 引用缺失=0、目标地图缺失=0、NPC 地图缺失=0；kill 目标仅 charge/ranged 为特殊刷怪类（mob_wolf_01 落 Demo 怪）',
    ref.quests.total === 78 && ref.quests.npc_missing === 0 && ref.quests.objective_map_missing === 0 && ref.quests.npc_map_missing === 0
      && ref.quests.kill_unresolved.join(',') === 'charge,ranged' && ref.quests.kill_demo_monster.join(',') === 'mob_wolf_01');
  ok('卡池 8 / 条目 61→卡牌 card_id 断链=0', ref.card_pools.pools === 8 && ref.card_pools.entries === 61 && ref.card_pools.card_missing === 0);

  // ── [5] Godot 读路径对拍 ──
  console.log('\n[DD-2] Godot 读路径与孤儿/未登记路径');
  const g = audit.godot;
  ok('Godot 读路径扫描覆盖 179 个 g_*.gd + ls_*.gd loader 与配置读取，数据文件 336，被运行时/loader 读取 330',
    g.gd_files_g === 179 && g.gd_files_all >= 179 && g.data_files === 336 && g.read_files === 330,
    JSON.stringify({ gd: g.gd_files_all, g: g.gd_files_g, data: g.data_files, read: g.read_files }));
  ok('离线「原版资料库」不被计为运行期源：g_*.gd/loader 引用=0 且 原版资料库/.gdignore 存在',
    g.direct_g_read.offline_references === 0 && g.direct_g_read.offline_gdignore === true);
  ok('孤儿文件 6 个如实列出（已登记孤儿 2：original/maps.json、original/map_links.json；未登记孤儿 4：items/set_bonuses.tres、assassin_skills/skill_exp/skill_power）',
    g.orphans.length === 6 && g.orphan_registered.sort().join(',') === 'original/map_links.json,original/maps.json'
      && g.orphan_unregistered.sort().join(',') === 'items/set_bonuses.tres,original/assassin_skills.json,original/skill_exp.json,original/skill_power.json',
    JSON.stringify(g.orphans));
  ok('游戏侧读取但归属文档未登记路径 4 个如实列出（bal002_set_parts.json + quests 3 个 .tres）',
    g.unregistered_read.map((x) => x.path).sort().join(',') === 'original/bal002_set_parts.json,quests/q_bounty_wolf_fang.tres,quests/q_main_01_01.tres,quests/q_side_blacksmith.tres',
    JSON.stringify(g.unregistered_read));
  ok('目录/动态/缺失引用已分类：balance/global.tres 与 sim/baseline 为可选/测试路径，equipment/ 缺失静默跳过，不作为源文件断链',
    g.direct_g_read.missing_refs.some((x) => x.path === 'balance/global.tres')
      && g.direct_g_read.missing_refs.some((x) => x.path === 'sim/baseline')
      && g.direct_g_read.dir_refs.some((d) => d.dir === 'equipment' && d.exists === false)
      && g.direct_g_read.dynamic_refs.length === 2);
  ok('总告警阈值基线一致（P0 零失败项；P1 告警基线：未登记读 4 / 孤儿 6 / 缺图标 117）',
    audit.thresholds.baseline.ownership_fingerprint_mismatch === 0 && audit.thresholds.baseline.category_mismatches === 0
      && audit.thresholds.baseline.unregistered_read === 4 && audit.thresholds.baseline.orphans === 6
      && audit.thresholds.baseline.item_icon_missing === 117 && audit.thresholds.baseline.cross_file_missing === 117,
    JSON.stringify(audit.thresholds.baseline));

  // ── [6] 真实游戏仓零改动 ──
  const treeAfter = hashTree(path.join(GAME, R));
  ok('真实游戏仓 resources/data/** 全程只读：前后整树 sha256 一致（' + treeBefore.files + ' 个文件）',
    treeBefore.sha256 === treeAfter.sha256 && treeBefore.files === treeAfter.files,
    `${treeBefore.sha256.slice(0, 12)} vs ${treeAfter.sha256.slice(0, 12)}`);

  console.log(`\n=== runtime_source_audit.test.mjs 汇总：通过 ${pass} / 失败 ${fail} ===`);
  if (failures.length) console.log(`失败明细：\n${failures.map((f, i) => `  ${i + 1}. ${f}`).join('\n')}`);
  process.exitCode = fail ? 1 : 0;
}

main().catch((e) => {
  console.error('[DD] 审计异常：', e);
  process.exitCode = 1;
});
