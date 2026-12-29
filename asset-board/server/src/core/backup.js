// backup.js — 本地快照（WAL checkpoint → 复制 → 轮转）+ 全表 JSON 导出/导入
import fs from 'node:fs';
import path from 'node:path';
import { projectDbPath, projectDir, closeDb, getDb, nowIso, newId, logChange } from './db.js';
import { rebuildRelations } from './relations.js';

const DEFAULT_KEEP = Number(process.env.ASSETBOARD_BACKUP_KEEP || 20);

function backupDir(project) {
  const d = path.join(projectDir(project), 'backups');
  fs.mkdirSync(d, { recursive: true });
  return d;
}

export function snapshot(project, db, reason = 'manual') {
  const dir = backupDir(project);
  try { db.exec('PRAGMA wal_checkpoint(TRUNCATE);'); } catch { /* noop */ }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const name = `asset-board-${stamp}.db`;
  const dest = path.join(dir, name);
  fs.copyFileSync(projectDbPath(project.path), dest);
  // 轮转
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.db')).sort();
  while (files.length > DEFAULT_KEEP) {
    const old = files.shift();
    try { fs.unlinkSync(path.join(dir, old)); } catch { /* noop */ }
  }
  return { name, path: dest, size: fs.statSync(dest).size, reason, created_at: nowIso() };
}

export function listBackups(project) {
  const dir = backupDir(project);
  return fs.readdirSync(dir).filter((f) => f.endsWith('.db')).sort().reverse().map((f) => {
    const st = fs.statSync(path.join(dir, f));
    return { name: f, size: st.size, created_at: st.mtime.toISOString() };
  });
}

export function restoreBackup(project, name) {
  const src = path.join(backupDir(project), path.basename(name));
  if (!fs.existsSync(src)) throw new Error(`备份不存在：${name}`);
  closeDb(project.id);
  const dbPath = projectDbPath(project.path);
  for (const f of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) { try { fs.unlinkSync(f); } catch { /* noop */ } }
  fs.copyFileSync(src, dbPath);
  const db = getDb(project);
  return { restored: name, at: nowIso() };
}

const EXPORT_TABLES = ['category_def', 'asset', 'asset_relation', 'prob_table', 'prob_entry', 'config_def', 'config_item', 'config_history', 'media', 'change_log'];
// 带 project_id 的表：跨项目导入时必须改写成目标项目的 id
const PROJECT_SCOPED_TABLES = new Set(['asset', 'asset_relation', 'prob_table', 'prob_entry', 'config_item', 'config_history', 'media', 'change_log']);

export function exportProjectData(project, db) {
  const tables = {};
  const counts = {};
  for (const t of EXPORT_TABLES) {
    tables[t] = db.prepare(`SELECT * FROM ${t} WHERE ${t === 'category_def' || t === 'config_def' ? '1=1' : 'project_id = ?'}`).all(...(t === 'category_def' || t === 'config_def' ? [] : [project.id]));
    counts[t] = tables[t].length;
  }
  return { schema_version: 1, exported_at: nowIso(), project: { id: project.id, name: project.name }, counts, tables };
}

export function importProjectData(project, db, payload, opts = {}) {
  if (!opts.confirm) throw new Error('导入会覆盖现有数据，需 confirm=true');
  if (!payload || payload.schema_version !== 1) throw new Error('不支持的导出格式（schema_version 必须为 1）');
  const tables = payload.tables || {};
  const stats = {};
  // 导入前先做一次库快照：整表覆盖不可逆，没有备份就没有回滚路径（AB-006）
  try {
    const bak = snapshot(project, db, 'import-json');
    stats.backup = bak.name;
  } catch (e) {
    stats.backup = 'failed: ' + String((e && e.message) || e);
  }
  db.exec('BEGIN');
  try {
    // 先清后插（全量覆盖）
    for (const t of [...EXPORT_TABLES].reverse()) {
      // 分类定义 / 配置定义是项目本地定义（表里没有 project_id）：
      // 跨项目导入不得清空目标项目的定义（AB-006）
      if (t === 'category_def' || t === 'config_def') continue;
      db.prepare(`DELETE FROM ${t} WHERE project_id = ?`).run(project.id);
    }
    for (const t of EXPORT_TABLES) {
      const rows = tables[t] || [];
      let n = 0;
      for (const row of rows) {
        const cols = Object.keys(row);
        if (!cols.length) continue;
        if (t === 'category_def' || t === 'config_def') {
          // 定义表：只补目标项目没有的 key，不覆盖已有定义
          if (!row.key) continue;
          if (db.prepare(`SELECT 1 FROM ${t} WHERE key = ?`).get(row.key)) { n++; continue; }
        }
        // 项目内表的 project_id 必须改写成目标项目的：照抄源项目的 id 会让数据落到别的项目（AB-006）
        const vals = cols.map((c) => (c === 'project_id' && PROJECT_SCOPED_TABLES.has(t) ? project.id : row[c]));
        const sql = `INSERT INTO ${t} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`;
        try { db.prepare(sql).run(...vals); n++; } catch (e) { /* 跳过坏行 */ }
      }
      stats[t] = n;
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  // 导入后按当前资产重建引用图（导入的 asset_relation 可能是旧结构）
  stats.relations = rebuildRelations(project, db).count;
  logChange(db, project.id, 'import_json', 'all', 'import', stats, 'system');
  return stats;
}
