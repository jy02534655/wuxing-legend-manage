// categories.js — 分类定义（category_def）与字段定义（field_def）
import express from 'express';
import { withProject, badRequest } from './_ctx.js';
import { getEditorModel } from '../core/mir3.js';
import { READONLY_BROWSE, READONLY_CATEGORIES } from '../core/publisher.js';

const r = express.Router();

function parseCat(c) {
  return { ...c, schema: JSON.parse(c.schema_json || '[]'), list_columns: JSON.parse(c.list_columns || '[]') };
}

r.get('/', (req, res) => withProject(req, res, (project, db) => {
  const counts = new Map(db.prepare('SELECT category, COUNT(*) c FROM asset WHERE project_id = ? GROUP BY category').all(project.id).map((x) => [x.category, x.c]));
  const rows = db.prepare('SELECT * FROM category_def ORDER BY sort, key').all();
  return rows.map((c) => ({ ...parseCat(c), asset_count: counts.get(c.key) || 0 }));
}));

r.get('/:key', (req, res) => withProject(req, res, (project, db) => {
  const c = db.prepare('SELECT * FROM category_def WHERE key = ?').get(req.params.key);
  if (!c) return undefined;
  const subtypeRows = db.prepare('SELECT subtype, COUNT(*) c FROM asset WHERE project_id = ? AND category = ? GROUP BY subtype').all(project.id, c.key);
  const assetCount = db.prepare('SELECT COUNT(*) c FROM asset WHERE project_id = ? AND category = ?').get(project.id, c.key).c;
  return { ...parseCat(c), subtypes: subtypeRows, asset_count: assetCount };
}));

// 传奇3 语义编辑器模型（模块 A/B）：分组 + 中文标签 + 成对上下限 + 枚举 + 未映射字段
r.get('/:key/editor', (req, res) => withProject(req, res, (project, db) => {
  const model = getEditorModel(db, req.params.key);
  if (!model) return undefined;
  // 只读浏览域（.tres 源 / 派生域）：前端据此提示「新建的记录无法发布回源文件」
  const reason = READONLY_BROWSE[req.params.key]
    || (READONLY_CATEGORIES.includes(req.params.key) ? '该分类的源文件是 .tres，发布链路只支持 JSON 源文件写回；新建的记录无法发布回源文件（只读浏览）' : '');
  return { ...model, read_only: !!reason, read_only_reason: reason };
}));

r.put('/:key', (req, res) => withProject(req, res, (project, db) => {
  const c = db.prepare('SELECT * FROM category_def WHERE key = ?').get(req.params.key);
  if (!c) return undefined;
  const body = req.body || {};
  let schema = c.schema_json;
  let listColumns = c.list_columns;
  if (body.schema_json !== undefined) {
    try {
      const s = typeof body.schema_json === 'string' ? JSON.parse(body.schema_json) : body.schema_json;
      if (!Array.isArray(s)) throw new Error('schema_json 必须是数组');
      schema = JSON.stringify(s);
    } catch (e) { return badRequest(res, [{ field: 'schema_json', message: String(e.message || e) }]); }
  }
  if (body.list_columns !== undefined) {
    try {
      const l = typeof body.list_columns === 'string' ? JSON.parse(body.list_columns) : body.list_columns;
      if (!Array.isArray(l)) throw new Error('list_columns 必须是数组');
      listColumns = JSON.stringify(l);
    } catch (e) { return badRequest(res, [{ field: 'list_columns', message: String(e.message || e) }]); }
  }
  db.prepare(`UPDATE category_def SET name=?, group_name=?, schema_json=?, list_columns=?, editor=?, enabled=? WHERE key=?`)
    .run(body.name ?? c.name, body.group_name ?? c.group_name, schema, listColumns, body.editor ?? c.editor, body.enabled ?? c.enabled, c.key);
  return parseCat(db.prepare('SELECT * FROM category_def WHERE key = ?').get(c.key));
}));

// 枚举分布（§4.3.5）
r.get('/:key/enum-stats', (req, res) => withProject(req, res, (project, db) => {
  const c = db.prepare('SELECT * FROM category_def WHERE key = ?').get(req.params.key);
  if (!c) return undefined;
  const schema = JSON.parse(c.schema_json || '[]');
  const rows = db.prepare('SELECT data FROM asset WHERE project_id = ? AND category = ?').all(project.id, c.key);
  const out = {};
  for (const f of schema) {
    if (f.type !== 'enum') continue;
    const counts = {};
    for (const row of rows) {
      try {
        const v = JSON.parse(row.data)[f.key];
        if (v !== undefined && v !== null) counts[String(v)] = (counts[String(v)] || 0) + 1;
      } catch { /* noop */ }
    }
    out[f.key] = counts;
  }
  return out;
}));

export default r;
