// importers/index.js — 各分类导入适配器（§4.3 数据源清单）+ 导入执行器
// 约定：只读源文件；幂等 upsert（按 (category, biz_key)）；文件里没有的条目不动。
import fs from 'node:fs';
import path from 'node:path';
import { parseTres } from '../tres.js';
import { inferSchema, defaultListColumns } from '../schemaGen.js';
import { nowIso, newId, sha256, logChange } from '../db.js';
import { JSON_SOURCE_MAP, entryHash } from '../sourceIndex.js';
import { ensureRegressionConfig } from '../regression.js';

const R = 'resources/data';

// 分类元配置（§4.3.1）；schema 由真实数据推断（§4.3.5）
export const CATEGORIES = [
  { key: 'item', name: '道具', group_name: '素材', id_prefix: 'ITEM', key_field: 'item_id', editor: 'generic', source_glob: `${R}/items/items.json`, sort: 10, name_field: 'display_name', subtype_field: 'item_type' },
  { key: 'card', name: '卡牌', group_name: '玩法', id_prefix: 'CARD', key_field: 'card_id', editor: 'card', source_glob: `${R}/cards/cards.json`, sort: 20, name_field: 'name', subtype_field: 'quality' },
  { key: 'quest', name: '任务', group_name: '玩法', id_prefix: 'QUEST', key_field: 'quest_id', editor: 'quest', source_glob: `${R}/quests/quests.json`, sort: 30, name_field: 'title_key', subtype_field: 'quest_type' },
  { key: 'npc', name: 'NPC', group_name: '素材', id_prefix: 'NPC', key_field: 'npc_id', editor: 'generic', source_glob: `${R}/npcs/npcs.json`, sort: 40, name_field: 'display_name', subtype_field: 'category' },
  { key: 'shop', name: '商店', group_name: '玩法', id_prefix: 'SHOP', key_field: 'shop_id', editor: 'generic', source_glob: `${R}/shops/shops.json`, sort: 50, name_field: 'shop_id', subtype_field: '' },
  { key: 'skill', name: '技能', group_name: '玩法', id_prefix: 'SKILL', key_field: 'skill_id', editor: 'generic', source_glob: `${R}/skills/skills.json`, sort: 60, name_field: 'display_name', subtype_field: 'skill_type' },
  { key: 'achievement', name: '成就', group_name: '玩法', id_prefix: 'ACH', key_field: 'id', editor: 'generic', source_glob: `${R}/achievements/achievements.json`, sort: 70, name_field: 'name', subtype_field: 'category' },
  { key: 'map', name: '地图', group_name: '素材', id_prefix: 'MAP', key_field: 'map_id', editor: 'map', source_glob: `${R}/maps/*.tres`, sort: 80, name_field: 'title_text', subtype_field: 'map_pack_id' },
  { key: 'monster', name: '怪物', group_name: '素材', id_prefix: 'MON', key_field: 'monster_id', editor: 'generic', source_glob: `${R}/monsters/*.tres`, sort: 90, name_field: 'display_name', subtype_field: 'element' },
  { key: 'treasure', name: '挖宝点', group_name: '玩法', id_prefix: 'TREASURE', key_field: 'spot_id', editor: 'generic', source_glob: `${R}/treasure/treasure_spots.json`, sort: 100, name_field: 'spot_id', subtype_field: 'tier' },
  { key: 'divination', name: '卜卦运势', group_name: '玩法', id_prefix: 'FORTUNE', key_field: 'fortune_id', editor: 'generic', source_glob: `${R}/divination/fortune_pool.json`, sort: 110, name_field: 'name', subtype_field: 'quality' },
  { key: 'spawn', name: '刷怪密度', group_name: '数值', id_prefix: 'SPAWN', key_field: 'region', editor: 'generic', source_glob: `${R}/spawn/town_density.json`, sort: 120, name_field: 'region', subtype_field: '' },
];

function readText(projectPath, rel) {
  return fs.readFileSync(path.join(projectPath, rel), 'utf8');
}
function readJson(projectPath, rel) {
  return JSON.parse(readText(projectPath, rel).replace(/^\uFEFF/, ''));
}
function fileHash(projectPath, rel) {
  try { return sha256(readText(projectPath, rel)); } catch { return ''; }
}
function makeAsset(cat, bizKey, name, subtype, data, sourcePath, sourceHash) {
  // 条目级哈希：只有 JSON 源文件能按条目定位；.tres 源保持文件级哈希
  const eHash = JSON_SOURCE_MAP[cat] ? entryHash(data) : '';
  return { category: cat, biz_key: String(bizKey), name: String(name ?? ''), subtype: String(subtype ?? ''), data, source_path: sourcePath, source_hash: sourceHash, entry_hash: eHash };
}

// ─── 各分类适配器 ───
const LOADERS = {
  item(ctx) {
    const rel = `${R}/items/items.json`; const raw = readJson(ctx.projectPath, rel); const h = fileHash(ctx.projectPath, rel);
    return { entries: (raw.entries || []).map((e) => makeAsset('item', e.item_id, e.display_name, e.item_type, e, rel, h)) };
  },
  card(ctx) {
    const rel = `${R}/cards/cards.json`; const raw = readJson(ctx.projectPath, rel); const h = fileHash(ctx.projectPath, rel);
    return { entries: (raw.cards || []).map((e) => makeAsset('card', e.card_id, e.name, e.quality, e, rel, h)) };
  },
  quest(ctx) {
    const rel = `${R}/quests/quests.json`; const raw = readJson(ctx.projectPath, rel); const h = fileHash(ctx.projectPath, rel);
    return { entries: (raw.entries || []).map((e) => makeAsset('quest', e.quest_id, e.title_key, e.quest_type, e, rel, h)) };
  },
  npc(ctx) {
    const rel = `${R}/npcs/npcs.json`; const raw = readJson(ctx.projectPath, rel); const h = fileHash(ctx.projectPath, rel);
    return { entries: (raw.entries || []).map((e) => makeAsset('npc', e.npc_id, e.display_name, e.category, e, rel, h)) };
  },
  shop(ctx) {
    const rel = `${R}/shops/shops.json`; const raw = readJson(ctx.projectPath, rel); const h = fileHash(ctx.projectPath, rel);
    return { entries: (raw.entries || []).map((e) => makeAsset('shop', e.shop_id, e.shop_id, '', e, rel, h)) };
  },
  skill(ctx) {
    const rel = `${R}/skills/skills.json`; const raw = readJson(ctx.projectPath, rel); const h = fileHash(ctx.projectPath, rel);
    return { entries: (raw.entries || []).map((e) => makeAsset('skill', e.skill_id, e.display_name, e.skill_type, e, rel, h)) };
  },
  achievement(ctx) {
    const rel = `${R}/achievements/achievements.json`; const raw = readJson(ctx.projectPath, rel); const h = fileHash(ctx.projectPath, rel);
    return { entries: (raw.achievements || []).map((e) => makeAsset('achievement', e.id, e.name, e.category, e, rel, h)) };
  },
  treasure(ctx) {
    const rel = `${R}/treasure/treasure_spots.json`; const raw = readJson(ctx.projectPath, rel); const h = fileHash(ctx.projectPath, rel);
    return { entries: (raw.entries || []).map((e) => makeAsset('treasure', e.spot_id, e.spot_id, e.tier, e, rel, h)) };
  },
  divination(ctx) {
    const rel = `${R}/divination/fortune_pool.json`; const raw = readJson(ctx.projectPath, rel); const h = fileHash(ctx.projectPath, rel);
    return { entries: (raw.fortunes || []).map((e) => makeAsset('divination', e.fortune_id, e.name, e.quality, e, rel, h)) };
  },
  spawn(ctx) {
    const rel = `${R}/spawn/town_density.json`; const raw = readJson(ctx.projectPath, rel); const h = fileHash(ctx.projectPath, rel);
    // data 就是 region 对象本身（与源文件一致，避免 diff 出现伪差异）
    const entries = Object.entries(raw.regions || {}).map(([region, v]) => makeAsset('spawn', region, region, '', { ...v }, rel, h));
    return { entries };
  },
  map(ctx) {
    const rel = `${R}/maps`;
    const dir = path.join(ctx.projectPath, rel);
    const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.tres')).sort() : [];
    const entries = [];
    for (const f of files) {
      const text = fs.readFileSync(path.join(dir, f), 'utf8');
      const { resource } = parseTres(text);
      delete resource.script;
      const key = resource.map_id || f.replace(/\.tres$/, '');
      entries.push(makeAsset('map', key, resource.title_text || key, resource.map_pack_id, resource, `${rel}/${f}`, sha256(text)));
    }
    return { entries };
  },
  monster(ctx) {
    const rel = `${R}/monsters`;
    const dir = path.join(ctx.projectPath, rel);
    const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.tres')).sort() : [];
    const entries = [];
    for (const f of files) {
      const text = fs.readFileSync(path.join(dir, f), 'utf8');
      const { resource } = parseTres(text);
      delete resource.script;
      const key = resource.monster_id || f.replace(/\.tres$/, '');
      entries.push(makeAsset('monster', key, resource.display_name || key, resource.element, resource, `${rel}/${f}`, sha256(text)));
    }
    return { entries };
  },
};

// ─── 概率表适配器 ───
function loadDrops(ctx) {
  const rel = `${R}/drops/drops.json`; const raw = readJson(ctx.projectPath, rel); const h = fileHash(ctx.projectPath, rel);
  const tables = (raw.entries || []).map((t) => ({
    table_key: t.table_id, kind: 'drop', name: t.table_id, roll_count: Number(t.roll_count ?? 1),
    chance: t.chance ?? null, defaults: JSON.stringify(t.defaults ?? {}),
    meta: JSON.stringify({ source: 'drops.json' }),
    source_path: rel, source_hash: h,
    entries: (t.entries || []).map((e, i) => ({
      target_category: 'item', target_key: String(e.item_id), weight: Number(e.weight ?? 1),
      min_qty: Number(e.min_qty ?? 1), max_qty: Number(e.max_qty ?? 1),
      cond: JSON.stringify(e.class_filter ? { class_filter: e.class_filter } : {}), sort: i,
    })),
  }));
  return { tables, configs: [] };
}

function loadCardPools(ctx) {
  const rel = `${R}/cards/card_pools.json`; const raw = readJson(ctx.projectPath, rel); const h = fileHash(ctx.projectPath, rel);
  const pools = raw.pools || {};
  const tables = [];
  let defaults = null;
  for (const [key, pool] of Object.entries(pools)) {
    if (key === 'defaults') { defaults = pool; continue; }
    tables.push({
      table_key: key, kind: 'card_pool', name: key, roll_count: Number(pool.roll_count ?? 1),
      chance: pool.chance ?? null, defaults: '{}', meta: JSON.stringify({ source: 'card_pools.json' }),
      source_path: rel, source_hash: h,
      entries: (pool.entries || []).map((e, i) => ({
        target_category: 'card', target_key: String(e.card_id), weight: Number(e.weight ?? 1),
        min_qty: 1, max_qty: 1,
        cond: JSON.stringify({ min_level: e.min_level ?? null, max_level: e.max_level ?? null }), sort: i,
      })),
    });
  }
  const configs = [];
  if (defaults) {
    configs.push({ key: 'cards.pools.defaults', group_key: '卡牌', value_type: 'json', value: defaults, source_path: rel, source_hash: h });
  }
  return { tables, configs };
}

// ─── 配置项适配器 ───
function flatten(obj, prefix, out) {
  for (const [k, v] of Object.entries(obj || {})) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) flatten(v, key, out);
    else out.push([key, v]);
  }
  return out;
}

function loadConfigs(ctx) {
  const configs = [];
  const rel = `${R}/balance.json`;
  if (fs.existsSync(path.join(ctx.projectPath, rel))) {
    const raw = readJson(ctx.projectPath, rel); const h = fileHash(ctx.projectPath, rel);
    for (const [k, v] of flatten(raw, 'balance', [])) {
      const group = k.split('.')[1] || 'balance';
      configs.push({ key: k, group_key: `数值/${group}`, value_type: typeof v === 'number' ? (Number.isInteger(v) ? 'int' : 'float') : typeof v === 'boolean' ? 'bool' : typeof v === 'string' ? 'string' : 'json', value: v, source_path: rel, source_hash: h });
    }
  }
  const bs = `${R}/base_stat.json`;
  if (fs.existsSync(path.join(ctx.projectPath, bs))) {
    const raw = readJson(ctx.projectPath, bs); const h = fileHash(ctx.projectPath, bs);
    for (const [cls, v] of Object.entries(raw)) configs.push({ key: `base_stat.${cls}`, group_key: '数值/职业', value_type: 'json', value: v, source_path: bs, source_hash: h });
  }
  for (const [name, relPath] of [['exp_table', `${R}/exp_table.tres`], ['set_bonuses', `${R}/set_bonuses.tres`], ['skill_progression', `${R}/skill_progression.tres`], ['equip_visual_config', `${R}/equip_visual_config.tres`], ['death_penalty', `${R}/death_penalty.tres`]]) {
    const full = path.join(ctx.projectPath, relPath);
    if (!fs.existsSync(full)) continue;
    const text = fs.readFileSync(full, 'utf8');
    const { resource } = parseTres(text); delete resource.script;
    configs.push({ key: name, group_key: '数值/表', value_type: 'json', value: resource, source_path: relPath, source_hash: sha256(text) });
  }
  return configs;
}

// ─── 执行器 ───
export function importSources(project, db, opts = {}) {
  const only = opts.categories ? new Set(opts.categories) : null;
  const ctx = { projectPath: project.path };
  const stats = { categories: {}, assets: { inserted: 0, updated: 0, unchanged: 0 }, probTables: 0, probEntries: 0, configs: 0, errors: [] };

  const upsertCategory = (meta, entries) => {
    const schema = inferSchema(entries.map((e) => e.data), { category: meta.key, keyField: meta.key_field, nameField: meta.name_field, subtypeField: meta.subtype_field });
    const existing = db.prepare('SELECT * FROM category_def WHERE key = ?').get(meta.key);
    if (existing) {
      db.prepare(`UPDATE category_def SET name=?, group_name=?, id_prefix=?, key_field=?, schema_json=?, source_glob=?, editor=?, sort=? WHERE key=?`)
        .run(meta.name, meta.group_name, meta.id_prefix, meta.key_field, JSON.stringify(schema), meta.source_glob, meta.editor, meta.sort, meta.key);
    } else {
      const listColumns = defaultListColumns(schema, meta.key_field, meta.name_field, meta.subtype_field);
      db.prepare(`INSERT INTO category_def (key,name,group_name,id_prefix,key_field,schema_json,list_columns,editor,source_glob,default_source_kind,sort,enabled)
                  VALUES (?,?,?,?,?,?,?,?,?,?,?,1)`)
        .run(meta.key, meta.name, meta.group_name, meta.id_prefix, meta.key_field, JSON.stringify(schema), JSON.stringify(listColumns), meta.editor, meta.source_glob, 'live', meta.sort);
    }
  };

  for (const meta of CATEGORIES) {
    if (only && !only.has(meta.key)) continue;
    const loader = LOADERS[meta.key];
    if (!loader) continue;
    try {
      const { entries } = loader(ctx);
      upsertCategory(meta, entries);
      let ins = 0, upd = 0, same = 0;
      for (const e of entries) {
        const dataJson = JSON.stringify(e.data);
        const row = db.prepare('SELECT id, data, source_hash, entry_hash FROM asset WHERE project_id=? AND category=? AND biz_key=?').get(project.id, e.category, e.biz_key);
        const searchText = [e.name, e.biz_key, e.data.description || e.data.desc || ''].join(' ').toLowerCase();
        if (!row) {
          db.prepare(`INSERT INTO asset (id,project_id,category,biz_key,name,subtype,status,data,search_text,source_path,source_hash,entry_hash,source_kind,created_at)
                      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
            .run(newId('ast_'), project.id, e.category, e.biz_key, e.name, e.subtype, 'published', dataJson, searchText, e.source_path, e.source_hash, e.entry_hash, 'live', nowIso());
          ins++;
        } else if (row.data === dataJson && row.source_hash === e.source_hash && row.entry_hash === e.entry_hash) {
          same++;
        } else {
          db.prepare(`UPDATE asset SET name=?, subtype=?, data=?, search_text=?, source_path=?, source_hash=?, entry_hash=?, updated_at=? WHERE id=?`)
            .run(e.name, e.subtype, dataJson, searchText, e.source_path, e.source_hash, e.entry_hash, nowIso(), row.id);
          upd++;
        }
      }
      stats.categories[meta.key] = { loaded: entries.length, inserted: ins, updated: upd, unchanged: same };
      stats.assets.inserted += ins; stats.assets.updated += upd; stats.assets.unchanged += same;
    } catch (err) {
      stats.errors.push({ category: meta.key, error: String(err && err.message || err) });
    }
  }

  // 概率表
  if (!only || only.has('drops') || only.has('card_pools')) {
    try {
      const dropRes = loadDrops(ctx);
      const poolRes = loadCardPools(ctx);
      for (const t of [...dropRes.tables, ...poolRes.tables]) {
        let row = db.prepare('SELECT id FROM prob_table WHERE project_id=? AND table_key=?').get(project.id, t.table_key);
        if (!row) {
          const id = newId('pt_');
          db.prepare(`INSERT INTO prob_table (id,project_id,table_key,kind,name,roll_count,chance,defaults,meta,source_path,source_hash,created_at)
                      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
            .run(id, project.id, t.table_key, t.kind, t.name, t.roll_count, t.chance, t.defaults, t.meta, t.source_path, t.source_hash, nowIso());
          row = { id };
        } else {
          db.prepare(`UPDATE prob_table SET kind=?, name=?, roll_count=?, chance=?, defaults=?, meta=?, source_path=?, source_hash=?, updated_at=? WHERE id=?`)
            .run(t.kind, t.name, t.roll_count, t.chance, t.defaults, t.meta, t.source_path, t.source_hash, nowIso(), row.id);
          db.prepare('DELETE FROM prob_entry WHERE table_id=?').run(row.id);
        }
        stats.probTables++;
        for (const e of t.entries) {
          db.prepare(`INSERT INTO prob_entry (id,project_id,table_id,target_category,target_key,weight,min_qty,max_qty,cond,sort,created_at)
                      VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
            .run(newId('pe_'), project.id, row.id, e.target_category, e.target_key, e.weight, e.min_qty, e.max_qty, e.cond, e.sort, nowIso());
          stats.probEntries++;
        }
      }
      const cfgList = [...dropRes.configs, ...poolRes.configs];
      for (const c of cfgList) upsertConfig(project, db, c);
      stats.configs += cfgList.length;
    } catch (err) {
      stats.errors.push({ category: 'prob', error: String(err && err.message || err) });
    }
  }

  // 配置项
  if (!only || only.has('config')) {
    try {
      const list = loadConfigs(ctx);
      for (const c of list) upsertConfig(project, db, c);
      stats.configs += list.length;
    } catch (err) {
      stats.errors.push({ category: 'config', error: String(err && err.message || err) });
    }
  }

  ensureRegressionConfig(project, db); // 系统配置：发布后回归钩子（不来自源文件，缺失才补）

  db.prepare(`INSERT INTO publish_job (id,project_id,type,scope,status,stats,created_at,finished_at)
              VALUES (?,?,?,?,?,?,?,?)`)
    .run(newId('job_'), project.id, 'import', JSON.stringify(opts.categories || 'all'), stats.errors.length ? 'failed' : 'done', JSON.stringify(stats), nowIso(), nowIso());
  logChange(db, project.id, 'import', 'all', 'import', { stats }, 'system');
  return stats;
}

function upsertConfig(project, db, c) {
  const def = db.prepare('SELECT key FROM config_def WHERE key=?').get(c.key);
  const schema = JSON.stringify(c.value_type === 'json' ? {} : { type: c.value_type });
  if (!def) {
    db.prepare(`INSERT INTO config_def (key,group_key,label,value_type,schema_json,default_value,description,source_path) VALUES (?,?,?,?,?,?,?,?)`)
      .run(c.key, c.group_key || '', c.key, c.value_type || 'json', schema, JSON.stringify(c.value), '', c.source_path || '');
  } else {
    db.prepare(`UPDATE config_def SET group_key=?, value_type=?, source_path=? WHERE key=?`).run(c.group_key || '', c.value_type || 'json', c.source_path || '', c.key);
  }
  const valueJson = JSON.stringify(c.value);
  const row = db.prepare('SELECT id, value, source_hash FROM config_item WHERE project_id=? AND key=?').get(project.id, c.key);
  if (!row) {
    db.prepare(`INSERT INTO config_item (id,project_id,key,group_key,value,status,version,source_hash,updated_at,updated_by) VALUES (?,?,?,?,?,?,?,?,?,?)`)
      .run(newId('cfg_'), project.id, c.key, c.group_key || '', valueJson, 'published', 1, c.source_hash || '', nowIso(), 'system');
    db.prepare(`INSERT INTO config_history (id,project_id,key,version,value,note,operator,created_at) VALUES (?,?,?,?,?,?,?,?)`)
      .run(newId('cfgh_'), project.id, c.key, 1, valueJson, 'import', 'system', nowIso());
  } else if (row.value !== valueJson) {
    db.prepare(`UPDATE config_item SET value=?, group_key=?, source_hash=?, updated_at=? WHERE id=?`).run(valueJson, c.group_key || '', c.source_hash || '', nowIso(), row.id);
  }
}

export function listSources(projectPath) {
  return CATEGORIES.map((c) => ({ key: c.key, name: c.name, source_glob: c.source_glob, exists: fs.existsSync(path.join(projectPath, c.source_glob.replace('/*.tres', ''))) }));
}
