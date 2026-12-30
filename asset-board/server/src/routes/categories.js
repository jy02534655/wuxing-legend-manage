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

// S-1（AB-PLAN-37）：元数据健康度只读汇总 — 必须置于 /:key 之前避免路由吞并
r.get('/health', (req, res) => withProject(req, res, (project, db) => {
  const catRows = db.prepare('SELECT * FROM category_def ORDER BY sort, key').all();
  const countRows = db.prepare('SELECT category, COUNT(*) c FROM asset WHERE project_id = ? GROUP BY category').all(project.id);
  const countMap = new Map(countRows.map((x) => [x.category, x.c]));

  const categories = [];
  const genericGroups = [];
  const fieldGaps = [];
  const withListColumns = [];
  const withoutListColumns = [];
  const withFilters = [];
  const withoutFilters = [];
  const withGroups = [];
  const withoutGroups = [];
  const readonlyKeys = [];

  for (const c of catRows) {
    const parsed = parseCat(c);
    const assetCount = countMap.get(c.key) || 0;
    // 编辑器映射状态（专用/通用）：以 getEditorModel 的 mapped 字段为准，不伪造
    const model = getEditorModel(db, c.key);
    const editorMapped = model ? !!model.mapped : false;
    // 只读口径：与 /:key/editor 同一来源（READONLY_BROWSE ∪ READONLY_CATEGORIES）
    const reason = READONLY_BROWSE[c.key]
      || (READONLY_CATEGORIES.includes(c.key) ? '该分类的源文件是 .tres，发布链路只支持 JSON 源文件写回；新建的记录无法发布回源文件（只读浏览）' : '');
    const readOnly = !!reason;
    if (readOnly) readonlyKeys.push(c.key);

    const listCols = parsed.list_columns || [];
    const filters = model ? (model.filters || []) : [];
    const groups = model ? (model.groups || []) : [];
    const unmappedFields = groups.filter((g) => g.name === '其他').flatMap((g) => g.fields.map((f) => f.key));

    const entry = {
      key: c.key,
      name: c.name,
      group_name: c.group_name,
      asset_count: assetCount,
      editor_mapped: editorMapped,
      read_only: readOnly,
      read_only_reason: reason,
      list_columns: listCols,
      list_columns_count: listCols.length,
      filters_count: filters.length,
      groups_count: groups.length,
      schema_count: parsed.schema.length,
      unmapped_field_count: unmappedFields.length,
      unmapped_field_keys: unmappedFields,
    };
    categories.push(entry);

    if (!editorMapped) {
      genericGroups.push({ key: c.key, name: c.name, asset_count: assetCount, schema_count: parsed.schema.length, unmapped_field_count: unmappedFields.length });
    }
    if (unmappedFields.length) {
      fieldGaps.push({ key: c.key, name: c.name, unmapped_fields: unmappedFields });
    }
    if (listCols.length) withListColumns.push(c.key); else withoutListColumns.push(c.key);
    if (filters.length) withFilters.push(c.key); else withoutFilters.push(c.key);
    if (groups.length) withGroups.push(c.key); else withoutGroups.push(c.key);
  }

  const totalAssets = categories.reduce((n, c) => n + c.asset_count, 0);

  return {
    total_categories: categories.length,
    total_assets: totalAssets,
    categories,
    readonly_summary: {
      total: readonlyKeys.length,
      keys: readonlyKeys.sort(),
    },
    generic_group_categories: genericGroups,
    field_gaps: fieldGaps,
    coverage: {
      with_list_columns: withListColumns,
      without_list_columns: withoutListColumns,
      with_filters: withFilters,
      without_filters: withoutFilters,
      with_groups: withGroups,
      without_groups: withoutGroups,
    },
  };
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
