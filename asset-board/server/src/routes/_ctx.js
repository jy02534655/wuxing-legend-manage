// _ctx.js — 路由公共上下文：解析项目（一项目一库）
import { regAll, getDb } from '../core/db.js';

export function findProject(req) {
  const id = String(req.query.project || req.get('x-project-id') || (req.body && req.body.project_id) || '');
  const list = regAll('SELECT * FROM project ORDER BY created_at');
  if (!list.length) return null;
  if (!id) return list[0];
  return list.find((p) => p.id === id) || null;
}

export function withProject(req, res, fn) {
  const project = findProject(req);
  if (!project) {
    res.status(400).json({ success: false, errors: [{ field: 'project', message: '尚未登记项目，请先在 /api/projects 登记' }] });
    return;
  }
  try {
    const db = getDb(project);
    const out = fn(project, db);
    if (res.headersSent) return;
    if (out !== undefined) res.json({ success: true, data: out });
    else res.status(404).json({ success: false, errors: [{ field: '', message: '未找到对应记录' }] });
  } catch (e) {
    res.status(500).json({ success: false, errors: [{ field: '', message: String(e && e.message || e) }] });
  }
}

export function badRequest(res, errors) {
  res.status(400).json({ success: false, errors: Array.isArray(errors) ? errors : [{ field: '', message: String(errors) }] });
}
