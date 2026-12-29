// project.js — 项目登记（一项目一库）+ 导入触发
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { regAll, regGet, regRun, getDb, newId, nowIso } from '../core/db.js';
import { withProject, badRequest } from './_ctx.js';
import { importSources, listSources } from '../core/importers/index.js';
import { indexMedia } from '../core/mediaIndex.js';
import { snapshot } from '../core/backup.js';

const r = express.Router();

r.get('/', (req, res) => {
  const list = regAll('SELECT * FROM project ORDER BY created_at').map((p) => {
    let assets = 0;
    try { assets = getDb(p).prepare('SELECT COUNT(*) c FROM asset WHERE project_id = ?').get(p.id).c; } catch { /* noop */ }
    return { ...p, asset_count: assets };
  });
  res.json({ success: true, data: list });
});

r.post('/', (req, res) => {
  const { name, path: p } = req.body || {};
  if (!name || !p) return badRequest(res, [{ field: 'name', message: 'name 与 path 必填' }]);
  const abs = path.resolve(String(p));
  if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) return badRequest(res, [{ field: 'path', message: `目录不存在：${abs}` }]);
  const dup = regGet('SELECT id FROM project WHERE path = ?', [abs]);
  if (dup) return res.status(409).json({ success: false, errors: [{ field: 'path', message: '该项目已登记' }], data: dup });
  const id = newId('proj_');
  regRun('INSERT INTO project (id,name,path,created_at,client_request_id) VALUES (?,?,?,?,?)', [id, String(name), abs, nowIso(), req.body.client_request_id || null]);
  getDb({ id, path: abs });
  res.json({ success: true, data: regGet('SELECT * FROM project WHERE id = ?', [id]) });
});

r.delete('/:id', (req, res) => {
  const p = regGet('SELECT * FROM project WHERE id = ?', [req.params.id]);
  if (!p) return res.status(404).json({ success: false, errors: [{ field: 'id', message: '项目不存在' }] });
  regRun('DELETE FROM project WHERE id = ?', [req.params.id]);
  res.json({ success: true, data: { deleted: req.params.id } });
});

r.get('/:id/import-sources', (req, res) => {
  const p = regGet('SELECT * FROM project WHERE id = ?', [req.params.id]);
  if (!p) return res.status(404).json({ success: false, errors: [{ field: 'id', message: '项目不存在' }] });
  res.json({ success: true, data: listSources(p.path) });
});

r.post('/:id/import', (req, res) => {
  const p = regGet('SELECT * FROM project WHERE id = ?', [req.params.id]);
  if (!p) return res.status(404).json({ success: false, errors: [{ field: 'id', message: '项目不存在' }] });
  try {
    const db = getDb(p);
    const snap = snapshot(p, db, 'pre-import');
    const stats = importSources(p, db, { categories: req.body && req.body.categories });
    const media = indexMedia(p, db);
    res.json({ success: true, data: { ...stats, media, backup: snap.name } });
  } catch (e) {
    res.status(500).json({ success: false, errors: [{ field: '', message: String(e && e.message || e) }] });
  }
});

// 变更日志的实体取值：与后端实际写入值一致，前端据此渲染筛选项（AB-014）
r.get('/:id/change-log/entities', (req, res) => {
  const p = regGet('SELECT id FROM project WHERE id = ?', [req.params.id]);
  if (!p) return res.status(404).json({ success: false, errors: [{ field: 'id', message: '项目不存在' }] });
  const db = getDb(p);
  const rows = db.prepare('SELECT entity, COUNT(*) c FROM change_log WHERE project_id = ? GROUP BY entity ORDER BY c DESC, entity').all(p.id);
  res.json({ success: true, data: rows.map((x) => ({ entity: x.entity, count: x.c })) });
});

r.get('/:id/change-log', (req, res) => {
  const p = regGet('SELECT * FROM project WHERE id = ?', [req.params.id]);
  if (!p) return res.status(404).json({ success: false, errors: [{ field: 'id', message: '项目不存在' }] });
  const db = getDb(p);
  const limit = Math.min(Number(req.query.limit || 100), 1000);
  const rows = db.prepare('SELECT * FROM change_log WHERE project_id = ? ORDER BY created_at DESC LIMIT ?').all(p.id, limit);
  res.json({ success: true, data: rows.map((x) => ({ ...x, changes: JSON.parse(x.changes || '{}') })) });
});

export default r;
