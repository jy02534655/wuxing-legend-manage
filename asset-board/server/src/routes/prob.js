// prob.js — 概率表（爆率 / 卡池）只读查询 + 概率计算 + 反查
import express from 'express';
import { withProject } from './_ctx.js';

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

r.get('/:id', (req, res) => withProject(req, res, (project, db) => {
  const t = db.prepare('SELECT * FROM prob_table WHERE project_id = ? AND id = ?').get(project.id, req.params.id);
  if (!t) return undefined;
  const entries = db.prepare('SELECT * FROM prob_entry WHERE table_id = ? ORDER BY sort, id').all(t.id);
  return { ...t, defaults: JSON.parse(t.defaults || '{}'), meta: JSON.parse(t.meta || '{}'), entries: entryProb(entries, t.roll_count) };
}));

export default r;
