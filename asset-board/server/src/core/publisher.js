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

  return {
    files: [...files.values()].filter((f) => f.changes.length).map((f) => ({ path: f.path, changes: f.changes })),
    blocked,
    total_changes: totalChanges,
    total_assets: [...files.values()].reduce((n, f) => n + f.changes.length, 0),
  };
}

function applyToJson(json, w, changes) {
  const entries = json[w.root];
  for (const c of changes) {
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
    const w = Object.values(WRITABLE).find((x) => x.file === f.path);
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
      db.prepare('UPDATE asset SET source_hash=?, status=?, updated_at=? WHERE id=?').run(afterHash, 'published', nowIso(), c.asset_id);
    }
    manifest.files.push({ path: f.path, backup: bakName, before_hash: beforeHash, after_hash: afterHash, assets: f.changes.map((c) => c.asset_id) });
  }
  fs.writeFileSync(path.join(backupRoot, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');

  const stats = { files: diff.files.length, assets: diff.files.reduce((n, f) => n + f.changes.length, 0), changes: diff.total_changes };
  db.prepare(`INSERT INTO publish_job (id,project_id,type,scope,status,stats,created_at,finished_at) VALUES (?,?,?,?,?,?,?,?)`)
    .run(jobId, project.id, 'publish', JSON.stringify({ asset_ids: opts.asset_ids || null, category: opts.category || null }), 'done', JSON.stringify(stats), nowIso(), nowIso());
  logChange(db, project.id, 'publish', jobId, 'publish', { ...stats, backup: path.relative(project.path, backupRoot) }, opts.operator || 'user');

  return { job_id: jobId, backup_dir: path.relative(project.path, backupRoot).replace(/\\/g, '/'), files: diff.files.map((f) => ({ path: f.path, changes: f.changes })), blocked: diff.blocked, stats };
}

export function listPublishJobs(project, db) {
  return db.prepare('SELECT * FROM publish_job WHERE project_id = ? ORDER BY created_at DESC LIMIT 100').all(project.id)
    .map((j) => ({ ...j, scope: JSON.parse(j.scope || '{}'), stats: JSON.parse(j.stats || '{}') }));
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
    for (const id of f.assets || []) db.prepare('UPDATE asset SET source_hash=?, updated_at=? WHERE id=?').run(hash, nowIso(), id);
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
  const shops = db.prepare(`SELECT biz_key, name FROM asset WHERE project_id = ? AND category = 'shop' AND data LIKE ?`).all(project.id, like);
  const quests = db.prepare(`SELECT biz_key, name FROM asset WHERE project_id = ? AND category = 'quest' AND data LIKE ?`).all(project.id, like);
  const spawns = [];
  if (asset.category === 'monster') {
    const kind = key.replace(/^mob_/, '').replace(/_\d+$/, '');
    for (const m of db.prepare(`SELECT biz_key, data FROM asset WHERE project_id = ? AND category = 'map'`).all(project.id)) {
      try {
        const d = JSON.parse(m.data);
        for (const r of d.spawn_regions || []) for (const p of r.pool || []) {
          if (p.kind === kind) spawns.push({ map: m.biz_key, kind, level_min: p.level_min, level_max: p.level_max, count: p.count });
        }
      } catch { /* noop */ }
    }
  }
  return {
    drops: drops.map((d) => ({ table_key: d.table_key, weight: d.weight, min_qty: d.min_qty, max_qty: d.max_qty })),
    shops: shops.map((s) => ({ biz_key: s.biz_key, name: s.name })),
    quests: quests.map((q) => ({ biz_key: q.biz_key, name: q.name })),
    spawns,
    total: drops.length + shops.length + quests.length + spawns.length,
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
