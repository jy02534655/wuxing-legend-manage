// assets.js — 资产（asset）列表 / 详情 / 增删改 / 引用
import express from 'express';
import { newId, nowIso, logChange } from '../core/db.js';
import { withProject, badRequest } from './_ctx.js';
import { validateAssetData, compileSchema } from '../core/fieldValidator.js';

const r = express.Router();

function schemaOf(db, category) {
  const c = db.prepare('SELECT schema_json FROM category_def WHERE key = ?').get(category);
  return c ? compileSchema(category, c.schema_json) : [];
}

function searchText(name, bizKey, data) {
  return [name, bizKey, data.description || data.desc || data.title_key || ''].join(' ').toLowerCase();
}

r.get('/', (req, res) => withProject(req, res, (project, db) => {
  const { category, subtype, status, q } = req.query;
  const where = ['project_id = ?'];
  const params = [project.id];
  if (category) { where.push('category = ?'); params.push(category); }
  if (subtype) { where.push('subtype = ?'); params.push(subtype); }
  if (status) { where.push('status = ?'); params.push(status); }
  if (q) { where.push('(search_text LIKE ? OR biz_key LIKE ? OR name LIKE ?)'); const like = `%${String(q).toLowerCase()}%`; params.push(like, like, like); }
  const w = where.join(' AND ');
  const total = db.prepare(`SELECT COUNT(*) c FROM asset WHERE ${w}`).get(...params).c;

  const hasPaging = req.query.page !== undefined || req.query.limit !== undefined;
  let limit = 0, page = 1;
  if (hasPaging) {
    limit = Math.min(Number(req.query.limit || 50), 500);
    page = Math.max(Number(req.query.page || 1), 1);
  }
  const sql = `SELECT id, category, biz_key, name, subtype, status, source_path, source_hash, source_kind, updated_at, created_at
               FROM asset WHERE ${w} ORDER BY category, name, biz_key` + (hasPaging ? ' LIMIT ? OFFSET ?' : '');
  const rows = db.prepare(sql).all(...params, ...(hasPaging ? [limit, (page - 1) * limit] : []));
  return {
    items: rows, total, page, limit,
    paginated: hasPaging,
    has_more: hasPaging ? page * limit < total : false,
  };
}));

r.get('/:id', (req, res) => withProject(req, res, (project, db) => {
  const a = db.prepare('SELECT * FROM asset WHERE project_id = ? AND id = ?').get(project.id, req.params.id);
  if (!a) return undefined;
  return { ...a, data: JSON.parse(a.data || '{}'), schema: schemaOf(db, a.category) };
}));

r.post('/', (req, res) => withProject(req, res, (project, db) => {
  const body = req.body || {};
  const category = String(body.category || '');
  const cat = db.prepare('SELECT * FROM category_def WHERE key = ?').get(category);
  if (!cat) return badRequest(res, [{ field: 'category', message: `未知分类：${category}` }]);
  const schema = compileSchema(category, cat.schema_json);
  const data = body.data && typeof body.data === 'object' ? body.data : {};
  const bizKey = String(body.biz_key ?? data[cat.key_field] ?? '');
  if (!bizKey) return badRequest(res, [{ field: cat.key_field, message: '业务主键不能为空' }]);
  const errors = validateAssetData(data, schema, { mode: 'write' });
  if (errors.some((e) => e.severity === 'error')) return res.status(400).json({ success: false, errors });
  const dup = db.prepare('SELECT id FROM asset WHERE project_id = ? AND category = ? AND biz_key = ?').get(project.id, category, bizKey);
  if (dup) return res.status(409).json({ success: false, errors: [{ field: cat.key_field, message: `已存在：${bizKey}` }] });
  const id = newId('ast_');
  const name = String(body.name ?? data[cat.key_field] ?? bizKey);
  const subtype = String(body.subtype ?? data[cat.subtype_field || ''] ?? '');
  db.prepare(`INSERT INTO asset (id,project_id,category,biz_key,name,subtype,status,data,search_text,source_path,source_hash,source_kind,created_at,client_request_id)
              VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(id, project.id, category, bizKey, name, subtype, body.status || 'draft', JSON.stringify(data), searchText(name, bizKey, data), '', '', 'live', nowIso(), body.client_request_id || null);
  logChange(db, project.id, 'asset', id, 'create', { category, biz_key: bizKey }, 'user');
  return db.prepare('SELECT * FROM asset WHERE id = ?').get(id);
}));

r.put('/:id', (req, res) => withProject(req, res, (project, db) => {
  const a = db.prepare('SELECT * FROM asset WHERE project_id = ? AND id = ?').get(project.id, req.params.id);
  if (!a) return undefined;
  const body = req.body || {};
  const cat = db.prepare('SELECT * FROM category_def WHERE key = ?').get(a.category);
  const schema = cat ? compileSchema(a.category, cat.schema_json) : [];
  let data = body.data !== undefined ? body.data : JSON.parse(a.data || '{}');
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return badRequest(res, [{ field: 'data', message: 'data 必须是对象' }]);
  const errors = validateAssetData(data, schema, { mode: 'write' });
  if (errors.some((e) => e.severity === 'error')) return res.status(400).json({ success: false, errors });
  const name = String(body.name ?? a.name);
  const subtype = String(body.subtype ?? a.subtype);
  db.prepare(`UPDATE asset SET name=?, subtype=?, data=?, search_text=?, status=?, updated_at=? WHERE id=?`)
    .run(name, subtype, JSON.stringify(data), searchText(name, a.biz_key, data), body.status || a.status, nowIso(), a.id);
  logChange(db, project.id, 'asset', a.id, 'update', { category: a.category, biz_key: a.biz_key }, 'user');
  return db.prepare('SELECT * FROM asset WHERE id = ?').get(a.id);
}));

r.delete('/:id', (req, res) => withProject(req, res, (project, db) => {
  const a = db.prepare('SELECT * FROM asset WHERE project_id = ? AND id = ?').get(project.id, req.params.id);
  if (!a) return undefined;
  const rels = db.prepare('SELECT COUNT(*) c FROM asset_relation WHERE project_id = ? AND (from_id = ? OR to_id = ?)').get(project.id, a.id, a.id).c;
  db.prepare('DELETE FROM asset WHERE id = ?').run(a.id);
  logChange(db, project.id, 'asset', a.id, 'delete', { category: a.category, biz_key: a.biz_key, relations: rels }, 'user');
  return { deleted: a.id, relations: rels };
}));

r.get('/:id/refs', (req, res) => withProject(req, res, (project, db) => {
  const a = db.prepare('SELECT * FROM asset WHERE project_id = ? AND id = ?').get(project.id, req.params.id);
  if (!a) return undefined;
  const out = db.prepare('SELECT * FROM asset_relation WHERE project_id = ? AND from_id = ?').all(project.id, a.id);
  const inc = db.prepare('SELECT * FROM asset_relation WHERE project_id = ? AND to_id = ?').all(project.id, a.id);
  const prob = db.prepare('SELECT e.id, e.table_id, e.weight, e.min_qty, e.max_qty, e.cond, t.table_key, t.kind FROM prob_entry e JOIN prob_table t ON t.id = e.table_id WHERE e.project_id = ? AND e.target_category = ? AND e.target_key = ?')
    .all(project.id, a.category, a.biz_key);
  // 文本引用（JSON 内含 biz_key 的其他资产）
  const like = `%"${a.biz_key}"%`;
  const textRefs = db.prepare(`SELECT id, category, biz_key, name FROM asset WHERE project_id = ? AND id <> ? AND category IN ('quest','shop','npc','treasure','monster','map') AND data LIKE ? LIMIT 50`)
    .all(project.id, a.id, like);
  return { out, in: inc, prob, textRefs };
}));

export default r;
