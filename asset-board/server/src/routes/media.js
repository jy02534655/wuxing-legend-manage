// media.js — 素材索引查询 + 文件读取（批量预览）
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { withProject } from './_ctx.js';
import { indexMedia } from '../core/mediaIndex.js';

const r = express.Router();

r.get('/', (req, res) => withProject(req, res, (project, db) => {
  const { kind, group, q } = req.query;
  const where = ['project_id = ?'];
  const params = [project.id];
  if (kind) { where.push('kind = ?'); params.push(kind); }
  const rows = db.prepare(`SELECT id, asset_id, kind, path, size, sha256, meta, created_at FROM media WHERE ${where.join(' AND ')} ORDER BY kind, path`).all(...params);
  let items = rows.map((x) => ({ ...x, meta: JSON.parse(x.meta || '{}') }));
  if (group) items = items.filter((x) => x.meta.group === group);
  if (q) {
    const s = String(q).toLowerCase();
    items = items.filter((x) => (x.meta.name || '').toLowerCase().includes(s) || x.path.toLowerCase().includes(s));
  }
  const hasPaging = req.query.page !== undefined || req.query.limit !== undefined;
  const limit = Math.min(Number(req.query.limit || 60), 500);
  const page = Math.max(Number(req.query.page || 1), 1);
  const slice = hasPaging ? items.slice((page - 1) * limit, page * limit) : items;
  return { items: slice, total: items.length, page, limit, paginated: hasPaging, has_more: hasPaging ? page * limit < items.length : false };
}));

// 读取项目内素材文件（防目录穿越）
r.get('/file', (req, res) => {
  const project = req.project;
  if (!project) return res.status(400).json({ success: false, errors: [{ field: '', message: '缺少项目' }] });
  const rel = String(req.query.path || '');
  const abs = path.resolve(project.path, rel);
  const root = path.resolve(project.path);
  if (!abs.startsWith(root + path.sep)) return res.status(400).json({ success: false, errors: [{ field: 'path', message: '非法路径' }] });
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return res.status(404).json({ success: false, errors: [{ field: 'path', message: '文件不存在' }] });
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.sendFile(abs);
});

r.post('/index', (req, res) => withProject(req, res, (project, db) => indexMedia(project, db)));

export default r;
