// configs.js — 配置项（config_def / config_item / config_history）
import express from 'express';
import { newId, nowIso, logChange } from '../core/db.js';
import { withProject, badRequest } from './_ctx.js';
import { CONFIG_WRITABLE, TRES_CONFIG_WRITABLE } from '../core/publisher.js';

// 可发布口径：JSON 配置源（balance / base_stat）+ .tres 数值表（A5）
const writableSource = (file) => !!(file && (CONFIG_WRITABLE[file] || TRES_CONFIG_WRITABLE[file]));

const r = express.Router();

function checkValue(def, value) {
  const errs = [];
  const t = def ? def.value_type : 'json';
  if (t === 'number' || t === 'float') { if (typeof value !== 'number' || !Number.isFinite(value)) errs.push({ field: 'value', message: '必须是数字' }); }
  else if (t === 'int') { if (typeof value !== 'number' || !Number.isInteger(value)) errs.push({ field: 'value', message: '必须是整数' }); }
  else if (t === 'bool') { if (typeof value !== 'boolean') errs.push({ field: 'value', message: '必须是布尔值' }); }
  else if (t === 'string') { if (typeof value !== 'string') errs.push({ field: 'value', message: '必须是字符串' }); }
  return errs;
}

r.get('/', (req, res) => withProject(req, res, (project, db) => {
  const { group, q } = req.query;
  const where = ['i.project_id = ?'];
  const params = [project.id];
  if (group) { where.push('i.group_key LIKE ?'); params.push(`${group}%`); }
  if (q) { where.push('(i.key LIKE ? OR d.label LIKE ?)'); params.push(`%${q}%`, `%${q}%`); }
  const rows = db.prepare(`SELECT i.id, i.key, i.group_key, i.value, i.status, i.version, i.source_hash, i.updated_at,
                                  d.label, d.value_type, d.description, d.source_path
                           FROM config_item i LEFT JOIN config_def d ON d.key = i.key
                           WHERE ${where.join(' AND ')} ORDER BY i.group_key, i.key`).all(...params);
  const hasPaging = req.query.page !== undefined || req.query.limit !== undefined;
  const limit = Math.min(Number(req.query.limit || 100), 500);
  const page = Math.max(Number(req.query.page || 1), 1);
  const slice = hasPaging ? rows.slice((page - 1) * limit, page * limit) : rows;
  return {
    items: slice.map((x) => ({ ...x, value: JSON.parse(x.value), writable: writableSource(x.source_path) })),
    total: rows.length, page, limit, paginated: hasPaging, has_more: hasPaging ? page * limit < rows.length : false,
  };
}));

r.get('/:key', (req, res) => withProject(req, res, (project, db) => {
  const row = db.prepare(`SELECT i.*, d.label, d.value_type, d.description, d.source_path, d.group_key AS def_group
                          FROM config_item i LEFT JOIN config_def d ON d.key = i.key
                          WHERE i.project_id = ? AND i.key = ?`).get(project.id, req.params.key);
  if (!row) return undefined;
  return { ...row, value: JSON.parse(row.value), writable: writableSource(row.source_path) };
}));

// 历史版本（config_history，按版本号倒序）
r.get('/:key/history', (req, res) => withProject(req, res, (project, db) => {
  const rows = db.prepare('SELECT version, value, note, operator, created_at FROM config_history WHERE project_id = ? AND key = ? ORDER BY version DESC LIMIT 50')
    .all(project.id, req.params.key);
  return rows.map((x) => ({ ...x, value: JSON.parse(x.value) }));
}));

// 回滚到某个历史版本（生成新版本，不覆盖历史）
r.post('/:key/rollback', (req, res) => withProject(req, res, (project, db) => {
  const row = db.prepare('SELECT * FROM config_item WHERE project_id = ? AND key = ?').get(project.id, req.params.key);
  if (!row) return undefined;
  const def = db.prepare('SELECT * FROM config_def WHERE key = ?').get(req.params.key);
  if (!writableSource(def && def.source_path)) {
    return badRequest(res, [{ field: 'key', message: `系统配置键只读，不可回滚：${req.params.key}`, read_only_reason: 'system_config_readonly' }]);
  }
  const version = Number(req.body && req.body.version);
  const h = db.prepare('SELECT * FROM config_history WHERE project_id = ? AND key = ? AND version = ?').get(project.id, req.params.key, version);
  if (!h) return badRequest(res, [{ field: 'version', message: `版本 v${version} 不存在` }]);
  const next = (row.version || 1) + 1;
  db.prepare('UPDATE config_item SET value=?, version=?, status=?, updated_at=?, updated_by=? WHERE id=?')
    .run(h.value, next, 'draft', nowIso(), 'user', row.id);
  db.prepare('INSERT INTO config_history (id,project_id,key,version,value,note,operator,created_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(newId('cfgh_'), project.id, req.params.key, next, h.value, `rollback to v${version}`, 'user', nowIso());
  logChange(db, project.id, 'config', req.params.key, 'rollback', { to: version, version: next }, 'user');
  return { key: req.params.key, version: next, value: JSON.parse(h.value), rolled_back_to: version };
}));

r.put('/:key', (req, res) => withProject(req, res, (project, db) => {
  const row = db.prepare('SELECT * FROM config_item WHERE project_id = ? AND key = ?').get(project.id, req.params.key);
  if (!row) return undefined;
  const def = db.prepare('SELECT * FROM config_def WHERE key = ?').get(req.params.key);
  if (!writableSource(def && def.source_path)) {
    return badRequest(res, [{ field: 'key', message: `系统配置键只读，不可改写：${req.params.key}`, read_only_reason: 'system_config_readonly' }]);
  }
  const value = req.body && req.body.value;
  const errs = checkValue(def, value);
  if (errs.length) return badRequest(res, errs);
  const curVersion = row.version || 1;
  // 首次保存时补记当前版本的基线，保证能回滚到导入时的值
  if (!db.prepare('SELECT 1 FROM config_history WHERE project_id=? AND key=? AND version=?').get(project.id, req.params.key, curVersion)) {
    db.prepare('INSERT INTO config_history (id,project_id,key,version,value,note,operator,created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(newId('cfgh_'), project.id, req.params.key, curVersion, row.value, '基线', 'system', nowIso());
  }
  const version = curVersion + 1;
  db.prepare('UPDATE config_item SET value=?, version=?, status=?, updated_at=?, updated_by=? WHERE id=?')
    .run(JSON.stringify(value), version, 'draft', nowIso(), 'user', row.id);
  db.prepare('INSERT INTO config_history (id,project_id,key,version,value,note,operator,created_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(newId('cfgh_'), project.id, req.params.key, version, JSON.stringify(value), (req.body && req.body.note) || '', 'user', nowIso());
  logChange(db, project.id, 'config', req.params.key, 'update', { version }, 'user');
  return { key: req.params.key, version, value };
}));

export default r;
