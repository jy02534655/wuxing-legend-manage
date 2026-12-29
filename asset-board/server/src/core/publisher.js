// publisher.js — 发布回写链路（模块 C）：diff → 备份 → 原子替换 → 哈希 → 回滚
// P1 只允许 JSON 类源文件写回；.tres（map / monster）明确拒绝并给出提示。
import fs from 'node:fs';
import path from 'node:path';
import { sha256, nowIso, newId, logChange, projectDir } from './db.js';
import { labelOf } from './mir3.js';

// JSON 可写回的分类：文件、根节点、主键
export const WRITABLE = {
  item: { file: 'resources/data/items/items.json', root: 'entries', key: 'item_id' },
  card: { file: 'resources/data/cards/cards.json', root: 'cards', key: 'card_id' },
  quest: { file: 'resources/data/quests/quests.json', root: 'entries', key: 'quest_id' },
  npc: { file: 'resources/data/npcs/npcs.json', root: 'entries', key: 'npc_id' },
  shop: { file: 'resources/data/shops/shops.json', root: 'entries', key: 'shop_id' },
  skill: { file: 'resources/data/skills/skills.json', root: 'entries', key: 'skill_id' },
  achievement: { file: 'resources/data/achievements/achievements.json', root: 'achievements', key: 'id' },
  treasure: { file: 'resources/data/treasure/treasure_spots.json', root: 'entries', key: 'spot_id' },
  divination: { file: 'resources/data/divination/fortune_pool.json', root: 'fortunes', key: 'fortune_id' },
  spawn: { file: 'resources/data/spawn/town_density.json', root: 'regions', key: 'region', map: true },
};
export const READONLY_CATEGORIES = ['map', 'monster']; // .tres 源文件，P1 禁止写回

// 掉落表（drops.json）也可发布：table_key → 文件里的 table_id
export const PROB_WRITABLE = {
  drop: { file: 'resources/data/drops/drops.json', root: 'entries' },
};

// 配置项也可发布（JSON 类源文件）：config_item.key → 文件里的路径
// balance.json：key = balance.<a>.<b>…；base_stat.json：key = base_stat.<职业>
export const CONFIG_WRITABLE = {
  'resources/data/balance.json': { file: 'resources/data/balance.json', prefix: 'balance.' },
  'resources/data/base_stat.json': { file: 'resources/data/base_stat.json', prefix: 'base_stat.' },
};

function configPath(key, w) {
  return String(key).slice(w.prefix.length).split('.').filter((x) => x !== '');
}
function getPath(obj, segs) {
  let cur = obj;
  for (const s of segs) { if (cur === null || cur === undefined || typeof cur !== 'object') return undefined; cur = cur[s]; }
  return cur;
}
function setPath(root, segs, value) {
  let cur = root;
  for (let i = 0; i < segs.length - 1; i++) {
    const s = segs[i];
    if (cur[s] === null || cur[s] === undefined || typeof cur[s] !== 'object') cur[s] = {};
    cur = cur[s];
  }
  cur[segs[segs.length - 1]] = value;
}
const configWritableOf = (file) => Object.values(CONFIG_WRITABLE).find((x) => x.file === file) || null;

function loadFile(files, project, file) {
  if (!files.has(file)) {
    const abs = path.join(project.path, file);
    const text = fs.readFileSync(abs, 'utf8');
    files.set(file, { path: file, json: JSON.parse(text.replace(/^\uFEFF/, '')), sha: sha256(text), changes: [] });
  }
  return files.get(file);
}

function dropEntriesOf(entries) {
  return entries.map((e) => {
    const cond = JSON.parse(e.cond || '{}');
    const o = { item_id: e.target_key, weight: e.weight, min_qty: e.min_qty, max_qty: e.max_qty };
    if (cond.class_filter !== undefined && cond.class_filter !== null && cond.class_filter !== '') o.class_filter = cond.class_filter;
    return o;
  });
}

function same(a, b) {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

function diffFields(oldObj, newObj, category) {
  const keys = new Set([...Object.keys(oldObj || {}), ...Object.keys(newObj || {})]);
  const out = [];
  for (const k of keys) {
    if (k === 'original_snapshot') continue;
    const a = oldObj ? oldObj[k] : undefined;
    const b = newObj ? newObj[k] : undefined;
    if (!same(a, b)) out.push({ field: k, label: labelOf(category, k), old: a === undefined ? null : a, new: b === undefined ? null : b });
  }
  return out;
}

function findEntry(entries, w, bizKey) {
  if (w.map) return entries[bizKey];
  return (entries || []).find((e) => String(e[w.key]) === String(bizKey));
}

/**
 * 计算发布 diff（不写文件）。
 * @returns {{ files: Array<{path, changes: Array}>, blocked: Array, total_changes: number }}
 */
export function computePublishDiff(project, db, opts = {}) {
  const { asset_ids: assetIds, category } = opts;
  let rows = db.prepare('SELECT id, category, biz_key, name, data, status FROM asset WHERE project_id = ?').all(project.id);
  if (assetIds && assetIds.length) { const set = new Set(assetIds); rows = rows.filter((r) => set.has(r.id)); }
  if (category) rows = rows.filter((r) => r.category === category);

  const files = new Map();
  const blocked = [];
  let totalChanges = 0;

  for (const a of rows) {
    const w = WRITABLE[a.category];
    if (!w) {
      blocked.push({ asset_id: a.id, category: a.category, biz_key: a.biz_key, reason: `${a.category} 的源文件是 .tres，P1 阶段禁止写回（需 Godot 侧模板 + 回归测试，留待 P3）` });
      continue;
    }
    if (!files.has(w.file)) {
      const abs = path.join(project.path, w.file);
      const text = fs.readFileSync(abs, 'utf8');
      files.set(w.file, { path: w.file, json: JSON.parse(text.replace(/^\uFEFF/, '')), sha: sha256(text), changes: [] });
    }
    const f = files.get(w.file);
    const data = JSON.parse(a.data);
    const cur = findEntry(f.json[w.root], w, a.biz_key);
    const changes = diffFields(cur || {}, data, a.category);
    if (changes.length) {
      f.changes.push({ asset_id: a.id, category: a.category, biz_key: a.biz_key, name: a.name, is_new: cur === undefined, changes, data: a.data });
      totalChanges += changes.length;
    }
  }

  // 掉落表（drops.json）diff
  if (opts.include_prob !== false) {
    const w = PROB_WRITABLE.drop;
    for (const t of db.prepare(`SELECT * FROM prob_table WHERE project_id = ? AND kind = 'drop'`).all(project.id)) {
      const entries = db.prepare('SELECT * FROM prob_entry WHERE table_id = ? ORDER BY sort, id').all(t.id);
      const f = loadFile(files, project, w.file);
      const cur = (f.json.entries || []).find((e) => e.table_id === t.table_key);
      const oldEntries = cur ? (cur.entries || []) : [];
      const newEntries = dropEntriesOf(entries);
      if (JSON.stringify(oldEntries) !== JSON.stringify(newEntries)) {
        f.changes.push({
          asset_id: `prob:${t.id}`, category: 'prob_table', biz_key: t.table_key, name: `掉落表 ${t.table_key}`, is_new: false,
          changes: [{ field: 'entries', label: '掉落条目', old: oldEntries, new: newEntries }],
          data: JSON.stringify({ table_key: t.table_key, entries: newEntries }),
        });
        totalChanges++;
      }
    }
  }

  // 配置项（balance.json / base_stat.json）diff：DB 值与源文件当前值不同即视为待发布
  if (opts.include_config !== false) {
    const only = assetIds && assetIds.length ? new Set(assetIds) : null;
    if (!category || category === 'config') {
      const cfgRows = db.prepare(`SELECT i.key, i.value, d.source_path, d.label FROM config_item i LEFT JOIN config_def d ON d.key = i.key
                                  WHERE i.project_id = ? ORDER BY i.key`).all(project.id);
      for (const row of cfgRows) {
        const w = CONFIG_WRITABLE[row.source_path];
        if (!w) continue;
        const cid = `cfg:${row.key}`;
        if (only && !only.has(cid)) continue;
        let val;
        try { val = JSON.parse(row.value); } catch { continue; }
        const f = loadFile(files, project, w.file);
        const segs = configPath(row.key, w);
        const fileVal = getPath(f.json, segs);
        if (same(fileVal, val)) continue;
        f.changes.push({
          asset_id: cid, category: 'config', biz_key: row.key, name: row.label || row.key, is_new: fileVal === undefined,
          changes: [{ field: row.key, label: row.label || row.key, old: fileVal === undefined ? null : fileVal, new: val }],
          data: JSON.stringify({ key: row.key, path: segs, value: val }),
        });
        totalChanges++;
      }
    }
  }

  return {
    files: [...files.values()].filter((f) => f.changes.length).map((f) => ({ path: f.path, changes: f.changes })),
    blocked,
    total_changes: totalChanges,
    total_assets: [...files.values()].reduce((n, f) => n + f.changes.length, 0),
  };
}

function applyToJson(json, w, changes) {
  const entries = w && w.root ? json[w.root] : undefined;
  for (const c of changes) {
    if (String(c.asset_id).startsWith('cfg:')) {
      const d = JSON.parse(c.data);
      setPath(json, d.path, d.value);
      continue;
    }
    if (String(c.asset_id).startsWith('prob:')) {
      const data = JSON.parse(c.data);
      const idx = (entries || []).findIndex((e) => e.table_id === data.table_key);
      if (idx >= 0) entries[idx].entries = data.entries;
      continue;
    }
    const data = JSON.parse(c.data);
    if (w.map) {
      entries[c.biz_key] = data;
    } else {
      const idx = (entries || []).findIndex((e) => String(e[w.key]) === String(c.biz_key));
      if (idx >= 0) entries[idx] = data;
      else entries.push(data);
    }
  }
  return json;
}

/**
 * 发布：diff 已在 UI 确认 → 备份 → 原子替换 → 更新哈希 → publish_job / change_log。
 */
export function publish(project, db, opts = {}) {
  const diff = computePublishDiff(project, db, opts);
  if (!diff.files.length) return { job_id: null, files: [], blocked: diff.blocked, stats: { files: 0, assets: 0, changes: 0 } };

  const jobId = newId('pub_');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupRoot = path.join(projectDir(project), 'file_backups', `${stamp}_${jobId.slice(-8)}`);
  fs.mkdirSync(backupRoot, { recursive: true });
  const manifest = { job_id: jobId, created_at: nowIso(), files: [] };

  for (const f of diff.files) {
    const w = Object.values(WRITABLE).find((x) => x.file === f.path) || Object.values(PROB_WRITABLE).find((x) => x.file === f.path) || configWritableOf(f.path);
    const abs = path.join(project.path, f.path);
    const originalText = fs.readFileSync(abs, 'utf8');
    const beforeHash = sha256(originalText);
    const bakName = `${path.basename(abs)}.${stamp}.${beforeHash.slice(0, 8)}.bak`;
    fs.writeFileSync(path.join(backupRoot, bakName), originalText, 'utf8');

    const json = applyToJson(JSON.parse(originalText.replace(/^\uFEFF/, '')), w, f.changes);
    const newText = JSON.stringify(json, null, 2) + '\n';
    const tmp = `${abs}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmp, newText, 'utf8');
    fs.renameSync(tmp, abs); // 原子替换
    const afterHash = sha256(newText);

    for (const c of f.changes) {
      if (String(c.asset_id).startsWith('prob:')) {
        db.prepare('UPDATE prob_table SET source_hash=?, updated_at=? WHERE id=?').run(afterHash, nowIso(), c.asset_id.slice(5));
      } else if (String(c.asset_id).startsWith('cfg:')) {
        db.prepare('UPDATE config_item SET status=?, source_hash=?, updated_at=?, updated_by=? WHERE project_id=? AND key=?')
          .run('published', afterHash, nowIso(), opts.operator || 'user', project.id, c.asset_id.slice(4));
      } else {
        db.prepare('UPDATE asset SET source_hash=?, status=?, updated_at=? WHERE id=?').run(afterHash, 'published', nowIso(), c.asset_id);
      }
    }
    manifest.files.push({ path: f.path, backup: bakName, before_hash: beforeHash, after_hash: afterHash, assets: f.changes.map((c) => c.asset_id) });
  }
  fs.writeFileSync(path.join(backupRoot, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');

  const stats = { files: diff.files.length, assets: diff.files.reduce((n, f) => n + f.changes.length, 0), changes: diff.total_changes };
  // scope 里记下本次涉及的分类与文件，发布后回归钩子据此选场景（§6.7）
  const categories = [...new Set(diff.files.flatMap((f) => f.changes.map((c) => c.category)))];
  const scope = { asset_ids: opts.asset_ids || null, category: opts.category || null, categories, files: diff.files.map((f) => f.path) };
  db.prepare(`INSERT INTO publish_job (id,project_id,type,scope,status,stats,created_at,finished_at) VALUES (?,?,?,?,?,?,?,?)`)
    .run(jobId, project.id, 'publish', JSON.stringify(scope), 'done', JSON.stringify(stats), nowIso(), nowIso());
  logChange(db, project.id, 'publish', jobId, 'publish', { ...stats, backup: path.relative(project.path, backupRoot) }, opts.operator || 'user');

  return { job_id: jobId, backup_dir: path.relative(project.path, backupRoot).replace(/\\/g, '/'), files: diff.files.map((f) => ({ path: f.path, changes: f.changes })), blocked: diff.blocked, stats };
}

export function listPublishJobs(project, db) {
  return db.prepare('SELECT * FROM publish_job WHERE project_id = ? ORDER BY created_at DESC LIMIT 100').all(project.id)
    .map((j) => ({ ...j, scope: JSON.parse(j.scope || '{}'), stats: JSON.parse(j.stats || '{}'), verify: JSON.parse(j.verify_report || '{}') }));
}

/**
 * 回滚：从 file_backups 恢复某次发布前的文件（原子替换），并把相关资产哈希改回。
 */
export function rollbackPublish(project, db, jobId) {
  const job = db.prepare('SELECT * FROM publish_job WHERE project_id = ? AND id = ?').get(project.id, jobId);
  if (!job) throw new Error(`发布记录不存在：${jobId}`);
  const root = path.join(projectDir(project), 'file_backups');
  const dirs = fs.existsSync(root) ? fs.readdirSync(root) : [];
  let dir = null, manifest = null;
  for (const d of dirs) {
    const mf = path.join(root, d, 'manifest.json');
    if (!fs.existsSync(mf)) continue;
    const m = JSON.parse(fs.readFileSync(mf, 'utf8'));
    if (m.job_id === jobId) { dir = path.join(root, d); manifest = m; break; }
  }
  if (!dir) throw new Error('找不到该次发布的文件备份');

  const restored = [];
  for (const f of manifest.files) {
    const abs = path.join(project.path, f.path);
    const bak = path.join(dir, f.backup);
    const text = fs.readFileSync(bak, 'utf8');
    const tmp = `${abs}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmp, text, 'utf8');
    fs.renameSync(tmp, abs);
    const hash = sha256(text);
    let restoredJson = null;
    try { restoredJson = JSON.parse(text.replace(/^﻿/, '')); } catch { /* noop */ }
    for (const id of f.assets || []) {
      if (String(id).startsWith('prob:')) db.prepare('UPDATE prob_table SET source_hash=?, updated_at=? WHERE id=?').run(hash, nowIso(), String(id).slice(5));
      else if (String(id).startsWith('cfg:')) {
        const key = String(id).slice(4);
        const cw = configWritableOf(f.path);
        let val = null;
        if (restoredJson && cw) val = getPath(restoredJson, configPath(key, cw));
        if (val !== undefined) {
          db.prepare('UPDATE config_item SET value=?, status=?, source_hash=?, updated_at=? WHERE project_id=? AND key=?')
            .run(JSON.stringify(val), 'published', hash, nowIso(), project.id, key);
        } else {
          db.prepare('UPDATE config_item SET source_hash=?, updated_at=? WHERE project_id=? AND key=?').run(hash, nowIso(), project.id, key);
        }
      } else db.prepare('UPDATE asset SET source_hash=?, updated_at=? WHERE id=?').run(hash, nowIso(), id);
    }
    restored.push({ path: f.path, hash });
  }
  db.prepare('UPDATE publish_job SET status = ? WHERE id = ?').run('rolled_back', jobId);
  logChange(db, project.id, 'publish', jobId, 'rollback', { restored: restored.map((r) => r.path) }, 'user');
  return { job_id: jobId, restored };
}

/** 引用影响（模块 E） */
export function getImpact(project, db, asset) {
  const key = asset.biz_key;
  const drops = db.prepare(`SELECT t.table_key, e.weight, e.min_qty, e.max_qty, e.cond FROM prob_entry e JOIN prob_table t ON t.id = e.table_id
                            WHERE e.project_id = ? AND e.target_category = ? AND e.target_key = ?`).all(project.id, asset.category, key);
  const like = `%"${key}"%`;
  const shops = db.prepare(`SELECT id, biz_key, name FROM asset WHERE project_id = ? AND category = 'shop' AND data LIKE ?`).all(project.id, like);
  const quests = db.prepare(`SELECT id, biz_key, name FROM asset WHERE project_id = ? AND category = 'quest' AND data LIKE ?`).all(project.id, like);
  const monsters = [];
  if (asset.category === 'item') {
    for (const d of drops) {
      for (const m of db.prepare(`SELECT id, biz_key, name, data FROM asset WHERE project_id = ? AND category = 'monster' AND data LIKE ?`).all(project.id, `%"${d.table_key}"%`)) {
        try {
          if (JSON.parse(m.data).drop_table_id === d.table_key) monsters.push({ id: m.id, biz_key: m.biz_key, name: m.name, table_key: d.table_key });
        } catch { /* noop */ }
      }
    }
  }
  const spawns = [];
  if (asset.category === 'monster') {
    const kind = key.replace(/^mob_/, '').replace(/_\d+$/, '');
    for (const m of db.prepare(`SELECT id, biz_key, data FROM asset WHERE project_id = ? AND category = 'map'`).all(project.id)) {
      try {
        const d = JSON.parse(m.data);
        for (const r of d.spawn_regions || []) for (const p of r.pool || []) {
          if (p.kind === kind) spawns.push({ map: m.biz_key, map_asset_id: m.id, kind, level_min: p.level_min, level_max: p.level_max, count: p.count });
        }
      } catch { /* noop */ }
    }
  }
  return {
    drops: drops.map((d) => ({ table_key: d.table_key, weight: d.weight, min_qty: d.min_qty, max_qty: d.max_qty })),
    shops: shops.map((s) => ({ id: s.id, biz_key: s.biz_key, name: s.name })),
    quests: quests.map((q) => ({ id: q.id, biz_key: q.biz_key, name: q.name })),
    spawns,
    monsters,
    total: drops.length + shops.length + quests.length + spawns.length + monsters.length,
  };
}

/**
 * 改名（biz_key）时的引用级联：把引用方数据里的旧 key 换成新 key。
 * 返回受影响条目数。
 */
export function cascadeRename(project, db, asset, newKey) {
  const oldKey = asset.biz_key;
  let n = 0;
  if (asset.category === 'item') {
    n += db.prepare(`UPDATE prob_entry SET target_key = ? WHERE project_id = ? AND target_category = 'item' AND target_key = ?`).run(newKey, project.id, oldKey).changes;
    for (const row of db.prepare(`SELECT id, data FROM asset WHERE project_id = ? AND category = 'shop'`).all(project.id)) {
      const d = JSON.parse(row.data);
      if (Array.isArray(d.stock_template) && d.stock_template.includes(oldKey)) {
        d.stock_template = d.stock_template.map((x) => (x === oldKey ? newKey : x));
        db.prepare('UPDATE asset SET data = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(d), nowIso(), row.id);
        n++;
      }
    }
    for (const row of db.prepare(`SELECT id, data FROM asset WHERE project_id = ? AND category = 'quest'`).all(project.id)) {
      const d = JSON.parse(row.data);
      let hit = false;
      for (const o of d.objectives || []) { if ((o.kind === 'collect') && o.target_id === oldKey) { o.target_id = newKey; hit = true; } }
      for (const it of (d.rewards && d.rewards.items) || []) { if (it.item_id === oldKey) { it.item_id = newKey; hit = true; } }
      if (hit) { db.prepare('UPDATE asset SET data = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(d), nowIso(), row.id); n++; }
    }
  }
  return n;
}
