// prob.js — 概率表（爆率 / 卡池）：查询 + 概率计算 + 反查 + 掉落条目增删改
import express from 'express';
import { withProject, badRequest } from './_ctx.js';
import { newId, nowIso, logChange } from '../core/db.js';

const r = express.Router();

function entryProb(entries, rollCount) {
  const groups = new Map();
  for (const e of entries) {
    const k = e.cond || '{}';
    groups.set(k, (groups.get(k) || 0) + Number(e.weight || 0));
  }
  return entries.map((e) => {
    const sum = groups.get(e.cond || '{}') || 1;
    const p = Number(e.weight || 0) / sum;
    return { ...e, cond: JSON.parse(e.cond || '{}'), probability: Number(p.toFixed(6)), expected: Number((p * (rollCount || 1)).toFixed(4)) };
  });
}

function tableDetail(db, project, t) {
  const entries = db.prepare('SELECT * FROM prob_entry WHERE table_id = ? ORDER BY sort, id').all(t.id);
  return { ...t, defaults: JSON.parse(t.defaults || '{}'), meta: JSON.parse(t.meta || '{}'), entries: entryProb(entries, t.roll_count) };
}

r.get('/', (req, res) => withProject(req, res, (project, db) => {
  const { kind } = req.query;
  const rows = kind
    ? db.prepare(`SELECT t.*, (SELECT COUNT(*) FROM prob_entry e WHERE e.table_id = t.id) AS entry_count FROM prob_table t WHERE t.project_id = ? AND t.kind = ? ORDER BY t.table_key`).all(project.id, kind)
    : db.prepare(`SELECT t.*, (SELECT COUNT(*) FROM prob_entry e WHERE e.table_id = t.id) AS entry_count FROM prob_table t WHERE t.project_id = ? ORDER BY t.kind, t.table_key`).all(project.id);
  return rows.map((t) => ({ ...t, defaults: JSON.parse(t.defaults || '{}'), meta: JSON.parse(t.meta || '{}') }));
}));

r.get('/by-target', (req, res) => withProject(req, res, (project, db) => {
  const { category, key } = req.query;
  if (!category || !key) return [];
  const rows = db.prepare(`SELECT t.table_key, t.kind, t.name, e.weight, e.min_qty, e.max_qty, e.cond, e.sort
                           FROM prob_entry e JOIN prob_table t ON t.id = e.table_id
                           WHERE e.project_id = ? AND e.target_category = ? AND e.target_key = ? ORDER BY t.table_key, e.sort`)
    .all(project.id, String(category), String(key));
  return rows.map((x) => ({ ...x, cond: JSON.parse(x.cond || '{}') }));
}));

r.get('/by-key/:key', (req, res) => withProject(req, res, (project, db) => {
  const t = db.prepare('SELECT * FROM prob_table WHERE project_id = ? AND table_key = ?').get(project.id, req.params.key);
  if (!t) return undefined;
  return tableDetail(db, project, t);
}));

// 新增掉落条目（怪物详情页「掉落清单」）
r.post('/:id/entries', (req, res) => withProject(req, res, (project, db) => {
  const t = db.prepare('SELECT * FROM prob_table WHERE project_id = ? AND id = ?').get(project.id, req.params.id);
  if (!t) return undefined;
  const b = req.body || {};
  const targetCategory = String(b.target_category || 'item');
  const targetKey = String(b.target_key || '').trim();
  const weight = Number(b.weight);
  const minQty = Number(b.min_qty ?? 1);
  const maxQty = Number(b.max_qty ?? 1);
  const errs = [];
  if (!targetKey) errs.push({ field: 'target_key', message: '目标物品不能为空' });
  if (!(weight > 0)) errs.push({ field: 'weight', message: '权重必须 > 0' });
  if (!Number.isInteger(minQty) || !Number.isInteger(maxQty) || minQty < 1 || minQty > maxQty) errs.push({ field: 'min_qty', message: '数量需为整数且 1 ≤ min ≤ max' });
  if (errs.length) return badRequest(res, errs);
  const exists = db.prepare('SELECT id FROM asset WHERE project_id = ? AND category = ? AND biz_key = ?').get(project.id, targetCategory, targetKey);
  if (!exists) return badRequest(res, [{ field: 'target_key', message: `${targetCategory}:${targetKey} 不存在` }]);
  const sort = (db.prepare('SELECT COALESCE(MAX(sort), -1) m FROM prob_entry WHERE table_id = ?').get(t.id).m) + 1;
  const cond = b.cond && typeof b.cond === 'object' ? b.cond : {};
  const id = newId('pe_');
  db.prepare(`INSERT INTO prob_entry (id,project_id,table_id,target_category,target_key,weight,min_qty,max_qty,cond,sort,created_at)
              VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
    .run(id, project.id, t.id, targetCategory, targetKey, weight, minQty, maxQty, JSON.stringify(cond), sort, nowIso());
  db.prepare('UPDATE prob_table SET updated_at = ? WHERE id = ?').run(nowIso(), t.id);
  logChange(db, project.id, 'prob_entry', id, 'create', { table_key: t.table_key, target_key: targetKey, weight }, 'user');
  return db.prepare('SELECT * FROM prob_entry WHERE id = ?').get(id);
}));

r.get('/:id', (req, res) => withProject(req, res, (project, db) => {
  const t = db.prepare('SELECT * FROM prob_table WHERE project_id = ? AND id = ?').get(project.id, req.params.id);
  if (!t) return undefined;
  return tableDetail(db, project, t);
}));

export default r;
