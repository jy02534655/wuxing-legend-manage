// probEntries.js — 掉落条目修改 / 删除（怪物详情页「掉落清单」）
import express from 'express';
import { withProject, badRequest } from './_ctx.js';
import { nowIso, logChange } from '../core/db.js';

const r = express.Router();

r.put('/:id', (req, res) => withProject(req, res, (project, db) => {
  const e = db.prepare('SELECT * FROM prob_entry WHERE project_id = ? AND id = ?').get(project.id, req.params.id);
  if (!e) return undefined;
  const b = req.body || {};
  const weight = b.weight !== undefined ? Number(b.weight) : e.weight;
  const minQty = b.min_qty !== undefined ? Number(b.min_qty) : e.min_qty;
  const maxQty = b.max_qty !== undefined ? Number(b.max_qty) : e.max_qty;
  const errs = [];
  if (!(weight > 0)) errs.push({ field: 'weight', message: '权重必须 > 0' });
  if (!Number.isInteger(minQty) || !Number.isInteger(maxQty) || minQty < 1 || minQty > maxQty) errs.push({ field: 'min_qty', message: '数量需为整数且 1 ≤ min ≤ max' });
  if (errs.length) return badRequest(res, errs);
  const cond = b.cond !== undefined ? JSON.stringify(b.cond || {}) : e.cond;
  db.prepare('UPDATE prob_entry SET weight=?, min_qty=?, max_qty=?, cond=?, updated_at=? WHERE id=?').run(weight, minQty, maxQty, cond, nowIso(), e.id);
  db.prepare('UPDATE prob_table SET updated_at = ? WHERE id = ?').run(nowIso(), e.table_id);
  logChange(db, project.id, 'prob_entry', e.id, 'update', { target_key: e.target_key, weight, min_qty: minQty, max_qty: maxQty }, 'user');
  return db.prepare('SELECT * FROM prob_entry WHERE id = ?').get(e.id);
}));

r.delete('/:id', (req, res) => withProject(req, res, (project, db) => {
  const e = db.prepare('SELECT * FROM prob_entry WHERE project_id = ? AND id = ?').get(project.id, req.params.id);
  if (!e) return undefined;
  db.prepare('DELETE FROM prob_entry WHERE id = ?').run(e.id);
  db.prepare('UPDATE prob_table SET updated_at = ? WHERE id = ?').run(nowIso(), e.table_id);
  logChange(db, project.id, 'prob_entry', e.id, 'delete', { target_key: e.target_key }, 'user');
  return { deleted: e.id };
}));

export default r;
