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

// AB-063（CG）：冲突类异常按 err.status / err.code 映射 HTTP 状态码，并透出结构化冲突信息
// （锁信息：lock_key / lock；回滚外部漂移：conflicts / external_backup_dir / external_backup / job_id）。
// 只映射状态码与附加字段，不改变 BA 的拒绝语义，也不吞掉可读错误信息。
function errorPayload(e) {
  const payload = {
    success: false,
    errors: [{ field: '', message: String((e && e.message) || e) }],
  };
  if (e && typeof e === 'object') {
    if (e.code !== undefined) payload.code = e.code;
    if (e.lock_key !== undefined) payload.lock_key = e.lock_key;
    if (e.lock !== undefined) payload.lock = e.lock;
    if (e.conflicts !== undefined) payload.conflicts = e.conflicts;
    if (e.external_backup_dir !== undefined) payload.external_backup_dir = e.external_backup_dir;
    if (e.external_backup !== undefined) payload.external_backup = e.external_backup;
    if (e.job_id !== undefined) payload.job_id = e.job_id;
  }
  return payload;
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
    const status = Number(e && e.status);
    if (Number.isInteger(status) && status >= 400 && status <= 599) {
      res.status(status).json(errorPayload(e));
      return;
    }
    res.status(500).json({ success: false, errors: [{ field: '', message: String(e && e.message || e) }] });
  }
}

export function badRequest(res, errors) {
  res.status(400).json({ success: false, errors: Array.isArray(errors) ? errors : [{ field: '', message: String(errors) }] });
}
