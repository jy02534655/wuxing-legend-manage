// crossValidators.js — 跨表校验器（引用存在性 / 概率表 / 漂移 / 媒体 / 缺口）
// 输出统一：{ severity, code, category, asset_id, biz_key, field, message }
import fs from 'node:fs';
import path from 'node:path';
import { validateAssetData, compileSchema } from './fieldValidator.js';
import { sha256 } from './db.js';
import { JSON_SOURCE_MAP, entryHashFromJson } from './sourceIndex.js';
import { DERIVED_CATEGORIES, computeDerivedEntries } from './derivedSources.js';
import { validateDialogueEntries } from './npcDialogue.js';

const RES_PREFIX = 'res://';

// AB-056：compileSchema 记忆化（按 category + schema_json 哈希）与源文件哈希缓存（按 mtime+size）
const schemaMemo = new Map(); // `${category}|${schemaHash}` -> compiled schema
const schemaStats = { hits: 0, misses: 0 };
const fileHashCache = new Map(); // absPath -> { mtimeMs, size, hash }
const fileHashStats = { hits: 0, misses: 0 };

export function getCrossValidatorCacheStats() {
  return {
    schema: { hits: schemaStats.hits, misses: schemaStats.misses, size: schemaMemo.size },
    fileHash: { hits: fileHashStats.hits, misses: fileHashStats.misses, size: fileHashCache.size },
  };
}

export function clearCrossValidatorCaches() {
  schemaMemo.clear();
  fileHashCache.clear();
  schemaStats.hits = 0; schemaStats.misses = 0;
  fileHashStats.hits = 0; fileHashStats.misses = 0;
}

function compileSchemaMemo(category, schemaJson) {
  const raw = typeof schemaJson === 'string' ? schemaJson : JSON.stringify(schemaJson);
  const key = String(category || '') + '|' + sha256(raw);
  const hit = schemaMemo.get(key);
  if (hit) { schemaStats.hits++; return hit; }
  schemaStats.misses++;
  const compiled = compileSchema(category, raw);
  schemaMemo.set(key, compiled);
  return compiled;
}

function fileHash(projectPath, rel) {
  const abs = path.resolve(projectPath, rel);
  let st;
  try { st = fs.statSync(abs); } catch { return null; }
  if (!st.isFile()) return null;
  const cached = fileHashCache.get(abs);
  if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) { fileHashStats.hits++; return cached.hash; }
  try {
    const hash = sha256(fs.readFileSync(abs, 'utf8'));
    fileHashStats.misses++;
    fileHashCache.set(abs, { mtimeMs: st.mtimeMs, size: st.size, hash });
    return hash;
  } catch { return null; }
}

export function validateProject(project, db, opts = {}) {
  const issues = [];
  const add = (severity, code, category, assetId, bizKey, field, message) =>
    issues.push({ severity, code, category: category || '', asset_id: assetId || '', biz_key: bizKey || '', field: field || '', message });

  const cats = new Map(db.prepare('SELECT * FROM category_def').all().map((c) => [c.key, c]));
  const assets = db.prepare('SELECT id, category, biz_key, name, data, source_path, source_hash, entry_hash, status FROM asset WHERE project_id = ?').all(project.id);
  const byCat = new Map();
  for (const a of assets) {
    if (!byCat.has(a.category)) byCat.set(a.category, new Map());
    byCat.get(a.category).set(a.biz_key, a);
  }
  const has = (cat, key) => byCat.has(cat) && byCat.get(cat).has(String(key));
  const dataOf = (a) => { try { return JSON.parse(a.data); } catch { return {}; } };

  // AB-026：地图刷怪 kind 口径 —— 新表 spawn_regions[].pool[].kind，旧表 spawn_points[].kinds[].kind
  const kinds = new Set();
  for (const m of (byCat.get('map') || new Map()).values()) {
    const md = dataOf(m);
    for (const r of Array.isArray(md.spawn_regions) ? md.spawn_regions : []) {
      for (const p of Array.isArray(r.pool) ? r.pool : []) if (p && p.kind) kinds.add(String(p.kind));
    }
    for (const sp of Array.isArray(md.spawn_points) ? md.spawn_points : []) {
      for (const k of Array.isArray(sp.kinds) ? sp.kinds : []) if (k && k.kind) kinds.add(String(k.kind));
    }
  }
  for (const k of (byCat.get('monster') || new Map()).keys()) kinds.add(String(k));
  // 商店/掉落里用 original_<N> 引用原版编号：AB-026 改为查 R 层 original_item（同时兼容 Demo 层 original_item_id）
  const origIndex = new Map();
  for (const a of (byCat.get('item') || new Map()).values()) {
    const oid = dataOf(a).original_item_id;
    if (oid !== undefined && oid !== null) origIndex.set(String(oid), a.biz_key);
  }
  const CURRENCY = new Set(['gold']);
  const wildcardMatch = (pat, key) => {
    const re = new RegExp('^' + String(pat).split('*').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$');
    return re.test(String(key));
  };
  const itemExists = (key) => {
    const k = String(key);
    if (CURRENCY.has(k) || has('item', k)) return true;
    if (k.startsWith('original_')) {
      const oid = k.slice('original_'.length);
      if (has('original_item', oid) || origIndex.has(oid)) return true;
      return false;
    }
    if (k.includes('*')) {
      for (const ik of (byCat.get('item') || new Map()).keys()) if (wildcardMatch(k, ik)) return true;
      for (const ik of (byCat.get('original_item') || new Map()).keys()) if (wildcardMatch(k, ik)) return true;
      return false;
    }
    return false;
  };
  const hashCache = new Map();
  const diskHash = (rel) => {
    if (!rel) return null;
    if (!hashCache.has(rel)) hashCache.set(rel, fileHash(project.path, rel));
    return hashCache.get(rel);
  };
  // JSON 源文件解析缓存：漂移按条目判定，但要避免每个资产重复解析整份文件
  const jsonCache = new Map();
  const loadSourceJson = (rel) => {
    if (!jsonCache.has(rel)) {
      let json = null;
      try { json = JSON.parse(fs.readFileSync(path.join(project.path, rel), 'utf8').replace(/^\uFEFF/, '')); } catch { json = null; }
      jsonCache.set(rel, json);
    }
    return jsonCache.get(rel);
  };
  // 派生域条目快照：每次校验按当前源文件重新派生一次（codex / codex_group）
  let derivedSnapshot = null;
  const derivedMap = () => {
    if (!derivedSnapshot) {
      derivedSnapshot = new Map();
      const rows = computeDerivedEntries(project.path);
      for (const cat of DERIVED_CATEGORIES) {
        const m = new Map();
        for (const e of rows[cat] || []) m.set(String(e.biz_key), e);
        derivedSnapshot.set(cat, m);
      }
    }
    return derivedSnapshot;
  };

  // AB-056：同一分类只编译一次（记忆化按 category + schema 哈希，跨请求/跨项目复用）
  const schemaByCategory = new Map();
  for (const a of assets) {
    if (opts.category && a.category !== opts.category) continue;
    const cat = cats.get(a.category);
    let schema = schemaByCategory.get(a.category);
    if (schema === undefined) {
      schema = cat ? compileSchemaMemo(a.category, cat.schema_json) : [];
      schemaByCategory.set(a.category, schema);
    }
    const data = dataOf(a);

    // 1) 字段校验（读路径：宽松，warn）
    if (schema.length) {
      for (const e of validateAssetData(data, schema, { mode: 'read' })) {
        add(e.severity, e.code, a.category, a.id, a.biz_key, e.field, e.message);
      }
    }

    // 2) 漂移 / 源文件缺失
    //    JSON 源文件按「条目」判定：同文件其它条目不跟着报 drift（R1）；
    //    .tres 源文件无法按条目定位，保持整文件哈希判定。
    if (a.source_path && DERIVED_CATEGORIES.includes(a.category)) {
      // 派生域：按「重新派生出的条目」比对 —— 只有源文件被外部改动才报 drift，
      // 同文件其它条目不跟着误报（沿用 R1 的条目级语义）。
      const cur = derivedMap().get(a.category).get(a.biz_key);
      if (!cur) add('warn', 'source_missing', a.category, a.id, a.biz_key, '', '源文件里已没有该条目：' + a.source_path + '（' + a.biz_key + '）');
      else if (a.entry_hash && cur.entry_hash !== a.entry_hash) add('warn', 'drift', a.category, a.id, a.biz_key, '', '源文件条目内容已变（被外部修改）：' + a.source_path + '（' + a.biz_key + '）');
    } else if (a.source_path) {
      const w = JSON_SOURCE_MAP[a.category];
      if (w) {
        const json = loadSourceJson(w.file);
        if (json === null) add('warn', 'source_missing', a.category, a.id, a.biz_key, '', `源文件不存在：${a.source_path}`);
        else {
          const r = entryHashFromJson(json, a.category, a.biz_key);
          if (r.missing) add('warn', 'source_missing', a.category, a.id, a.biz_key, '', `源文件里已没有该条目：${a.source_path}（${a.biz_key}）`);
          else if (a.entry_hash && r.hash !== a.entry_hash) add('warn', 'drift', a.category, a.id, a.biz_key, '', `源文件条目内容已变（被外部修改）：${a.source_path}（${a.biz_key}）`);
        }
      } else {
        const h = diskHash(a.source_path);
        if (h === null) add('warn', 'source_missing', a.category, a.id, a.biz_key, '', `源文件不存在：${a.source_path}`);
        else if (a.source_hash && h !== a.source_hash) add('warn', 'drift', a.category, a.id, a.biz_key, '', `源文件哈希已变（被外部修改）：${a.source_path}`);
      }
    }

    // 3) 媒体路径
    for (const k of ['icon', 'portrait', 'sprite', 'image']) {
      const v = data[k];
      if (typeof v === 'string' && v.startsWith(RES_PREFIX)) {
        const rel = v.slice(RES_PREFIX.length);
        if (Array.isArray(opts._mediaRefs)) opts._mediaRefs.push(rel);
        if (!fs.existsSync(path.join(project.path, rel))) add('warn', 'missing_media', a.category, a.id, a.biz_key, k, `引用的文件不存在：${v}`);
      }
    }

    // 4) 引用（悬挂）
    const ref = (targetCat, key, field, required = true) => {
      if (key === undefined || key === null || key === '') return;
      if (key === '*') return; // 通配（如 skill:*）
      if (!has(targetCat, key)) {
        add(required ? 'error' : 'warn', 'dangling_ref', a.category, a.id, a.biz_key, field, `引用的 ${targetCat}:${key} 不存在`);
      }
    };

    if (a.category === 'quest') {
      ref('npc', data.giver_npc, 'giver_npc');
      ref('npc', data.turn_in_npc, 'turn_in_npc');
      for (const p of Array.isArray(data.prerequisites) ? data.prerequisites : []) ref('quest', p, 'prerequisites');
      for (const o of Array.isArray(data.objectives) ? data.objectives : []) {
        const kind = String(o.kind || '');
        const target = o.target_id ?? o.target;
        if (kind === 'kill') {
          if (target === '*' || kinds.has(String(target)) || has('monster', target)) { /* ok */ }
          else ref('monster', target, 'objectives.target_id');
        } else if (kind === 'collect') {
          if (!itemExists(target)) ref('item', target, 'objectives.target_id');
        }
        else if (kind === 'talk') ref('npc', target, 'objectives.target_id');
        else if (kind === 'explore') ref('map', target, 'objectives.target_id');
        else if (kind === 'learn_skill' || kind === 'skill_train') ref('skill', target, 'objectives.target_id');
        else if (kind === 'equip_count' && target) ref('item', target, 'objectives.target_id', false);
      }
      const rw = data.rewards || {};
      for (const it of Array.isArray(rw.items) ? rw.items : []) ref('item', it.item_id, 'rewards.items');
    } else if (a.category === 'npc') {
      for (const s of Array.isArray(data.services) ? data.services : []) {
        if (s && s.shop_id) ref('shop', s.shop_id, 'services.shop_id');
      }
      // AB-PLAN-16：条件台词 dialogue_entries 的结构 + quest_id 引用校验
      if (data.dialogue_entries !== undefined) {
        const questKeys = new Set((byCat.get('quest') || new Map()).keys());
        for (const e of validateDialogueEntries(data.dialogue_entries, { quests: questKeys })) {
          add('error', 'dialogue_invalid', a.category, a.id, a.biz_key, e.field, e.message);
        }
      }
    } else if (a.category === 'shop') {
      ref('npc', data.npc_id, 'npc_id');
      for (const it of Array.isArray(data.stock_template) ? data.stock_template : []) {
        if (!itemExists(it)) add('error', 'dangling_ref', a.category, a.id, a.biz_key, 'stock_template', `引用的 item:${it} 不存在`);
      }
    } else if (a.category === 'treasure') {
      ref('map', data.map_id, 'map_id');
      if (data.drop_table_id) {
        const t = db.prepare('SELECT id FROM prob_table WHERE project_id=? AND table_key=?').get(project.id, data.drop_table_id);
        if (!t) add('error', 'dangling_ref', a.category, a.id, a.biz_key, 'drop_table_id', `引用的概率表 ${data.drop_table_id} 不存在`);
      }
    } else if (a.category === 'monster') {
      if (data.drop_table_id) {
        const t = db.prepare('SELECT id FROM prob_table WHERE project_id=? AND table_key=?').get(project.id, data.drop_table_id);
        if (!t) add('error', 'dangling_ref', a.category, a.id, a.biz_key, 'drop_table_id', `引用的概率表 ${data.drop_table_id} 不存在`);
      }
      if (data.card_pool) {
        const t = db.prepare('SELECT id FROM prob_table WHERE project_id=? AND table_key=?').get(project.id, data.card_pool);
        if (!t) add('error', 'dangling_ref', a.category, a.id, a.biz_key, 'card_pool', `引用的卡池 ${data.card_pool} 不存在`);
      }
    } else if (a.category === 'map') {
      for (const l of Array.isArray(data.external_links) ? data.external_links : []) ref('map', l.target_map, 'external_links.target_map');
    }
  }

  // 5) 概率表校验
  const tables = db.prepare('SELECT * FROM prob_table WHERE project_id = ?').all(project.id);
  for (const t of tables) {
    const entries = db.prepare('SELECT * FROM prob_entry WHERE table_id = ?').all(t.id);
    if (entries.length === 0) add('error', 'prob_invalid', 'prob_table', t.id, t.table_key, '', `概率表 ${t.table_key} 没有条目`);
    if (t.chance !== null && t.chance !== undefined && (t.chance < 0 || t.chance > 1)) add('error', 'prob_invalid', 'prob_table', t.id, t.table_key, 'chance', `chance=${t.chance} 超出 0–1`);
    for (const e of entries) {
      if (!(e.weight > 0)) add('error', 'prob_invalid', 'prob_table', t.id, t.table_key, 'weight', `${t.table_key}/${e.target_key} weight=${e.weight} 必须 > 0`);
      if (e.min_qty > e.max_qty) add('error', 'prob_invalid', 'prob_table', t.id, t.table_key, 'min_qty', `${t.table_key}/${e.target_key} min_qty=${e.min_qty} > max_qty=${e.max_qty}`);
      const ok = e.target_category === 'item' ? itemExists(e.target_key) : has(e.target_category, e.target_key);
      if (!ok) add('error', 'dangling_ref', 'prob_table', t.id, t.table_key, 'target_key', `概率表 ${t.table_key} 引用的 ${e.target_category}:${e.target_key} 不存在`);
    }
  }

  // 6) 任务链：前置成环（循环依赖）→ error quest_chain_cycle；断链（前置不存在）由 4) 的 dangling_ref 报
  if (!opts.category || opts.category === 'quest') {
    const quests = [...(byCat.get('quest') || new Map()).values()];
    const qmap = new Map(quests.map((q) => [q.biz_key, q]));
    const state = new Map(); // 1=访问中 2=已完成
    const reported = new Set();
    const visit = (key, stack) => {
      if (state.get(key) === 2) return;
      if (state.get(key) === 1) {
        const cycle = stack.slice(stack.indexOf(key)).concat(key);
        const sig = [...new Set(cycle)].sort().join('|');
        if (!reported.has(sig)) {
          reported.add(sig);
          const q = qmap.get(key);
          add('error', 'quest_chain_cycle', 'quest', q ? q.id : '', key, 'prerequisites', `任务前置成环：${cycle.join(' → ')}`);
        }
        return;
      }
      state.set(key, 1);
      const d = dataOf(qmap.get(key));
      for (const p of Array.isArray(d.prerequisites) ? d.prerequisites : []) {
        if (qmap.has(String(p))) visit(String(p), stack.concat(key));
      }
      state.set(key, 2);
    };
    for (const q of quests) if (!state.has(q.biz_key)) visit(q.biz_key, []);
  }

  // 汇总
  const summary = { total: issues.length, error: 0, warn: 0, info: 0, by_code: {} };
  for (const i of issues) {
    summary[i.severity] = (summary[i.severity] || 0) + 1;
    summary.by_code[i.code] = (summary.by_code[i.code] || 0) + 1;
  }
  return { issues, summary };
}

// 缺口视图（对应 dev-board 的 gap=）
export function getGaps(project, db) {
  const assets = db.prepare('SELECT id, category, biz_key, name, data FROM asset WHERE project_id = ?').all(project.id);
  const dataOf = (a) => { try { return JSON.parse(a.data); } catch { return {}; } };
  const droppedItems = new Set(db.prepare(`SELECT DISTINCT target_key FROM prob_entry WHERE project_id = ? AND target_category = 'item'`).all(project.id).map((r) => r.target_key));
  const soldItems = new Set();
  const questRewardItems = new Set();
  for (const a of assets) {
    const d = dataOf(a);
    if (a.category === 'shop') for (const it of d.stock_template || []) soldItems.add(it);
    if (a.category === 'quest') for (const it of (d.rewards && d.rewards.items) || []) questRewardItems.add(it.item_id);
  }
  const gaps = {
    no_icon: assets.filter((a) => ['item', 'card'].includes(a.category) && !dataOf(a).icon).length,
    no_drop_source: assets.filter((a) => a.category === 'item' && !droppedItems.has(a.biz_key)).map((a) => ({ id: a.id, biz_key: a.biz_key, name: a.name })),
    no_price: assets.filter((a) => a.category === 'item' && dataOf(a).price === undefined).length,
    no_quest_reward: assets.filter((a) => a.category === 'item' && !questRewardItems.has(a.biz_key) && !soldItems.has(a.biz_key)).length,
  };
  return gaps;
}
