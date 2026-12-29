// _ctx.js — 路由公共上下文：解析项目（一项目一库）
import { regAll, getDb } from '../core/db.js';

// 多项目时必须显式指定项目：静默取第一个会造成误操作（AB-017）
export function resolveProject(req) {
  const id = String(req.query.project || req.get('x-project-id') || (req.body && req.body.project_id) || '');
  const list = regAll('SELECT * FROM project ORDER BY created_at');
  const brief = () => list.map((p) => ({ id: p.id, name: p.name, path: p.path }));
  if (!list.length) return { project: null, error: '尚未登记项目，请先在 /api/projects 登记' };
  if (!id) {
    if (list.length > 1) {
      return {
        project: null,
        error: '存在多个已登记项目，请显式指定项目：?project=<id> 或 x-project-id 请求头或 body.project_id',
        projects: brief(),
      };
    }
    return { project: list[0] };
  }
  const p = list.find((x) => x.id === id);
  if (!p) return { project: null, error: '指定的项目不存在：' + id, projects: brief() };
  return { project: p };
}

export function findProject(req) {
  return resolveProject(req).project;
}

export function withProject(req, res, fn) {
  const { project, error, projects } = resolveProject(req);
  if (!project) {
    res.status(400).json({ success: false, errors: [{ field: 'project', message: error }], projects: projects || [] });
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
