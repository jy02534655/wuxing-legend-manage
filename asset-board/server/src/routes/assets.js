// assets.js — 资产（asset）列表 / 详情 / 增删改 / 批量 / 引用与影响（模块 B/D/E）
import express from 'express';
import { newId, nowIso, logChange } from '../core/db.js';
import { withProject, badRequest } from './_ctx.js';
import { validateAssetData, compileSchema } from '../core/fieldValidator.js';
import { resolvePreview, statsOf, getEditorModel } from '../core/mir3.js';
import { getImpact, cascadeRename } from '../core/publisher.js';
import { rebuildRelations, rewriteReferences, monsterKind } from '../core/relations.js';
import { validateDialogueEntries } from '../core/npcDialogue.js';
import { readOnlyRejection, readOnlyReasonOf, readOnlySkippedItem, isReadOnlyCategory } from '../core/readOnlyGuard.js';
import {
  acquireWriteLock, releaseWriteLock, expectedHashOf, verifyExpectedHash, assetVersionHash, nextUpdatedAt,
  idempotencyKeyOf, beginIdempotent, completeIdempotent, abortIdempotent, conflictPayload,
} from '../core/writeLock.js';

const r = express.Router();
const SAFE_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;

function schemaOf(db, category) {
  const c = db.prepare('SELECT schema_json FROM category_def WHERE key = ?').get(category);
  return c ? compileSchema(category, c.schema_json) : [];
}

// 任务前置自引用 / 成环校验（§4.6）：两处调用（POST / PUT）共用
function questPrereqErrors(project, db, keyOverride, data) {
  const rows = db.prepare("SELECT biz_key, data FROM asset WHERE project_id = ? AND category = 'quest'").all(project.id);
  const graph = new Map();
  for (const row of rows) {
    if (keyOverride && row.biz_key === keyOverride) continue;
    let d = {};
    try { d = JSON.parse(row.data || '{}'); } catch { /* noop */ }
    graph.set(row.biz_key, Array.isArray(d.prerequisites) ? d.prerequisites.map(String) : []);
  }
  const selfKey = String(keyOverride || (data && data.quest_id) || '');
  const pres = Array.isArray(data && data.prerequisites) ? data.prerequisites.map(String) : [];
  if (selfKey && pres.includes(selfKey)) {
    return [{ severity: 'error', code: 'quest_cycle', field: 'data.prerequisites', message: `任务不能把自己设为前置：${selfKey}` }];
  }
  graph.set(selfKey, pres);
  const seen = new Set();
  const stack = [...pres];
  while (stack.length) {
    const k = stack.pop();
    if (selfKey && k === selfKey) {
      return [{ severity: 'error', code: 'quest_cycle', field: 'data.prerequisites', message: `前置关系成环，涉及任务：${selfKey}` }];
    }
    if (seen.has(k)) continue;
    seen.add(k);
    for (const p of (graph.get(k) || [])) stack.push(p);
  }
  return [];
}

// 分类专属的结构校验（AB-PLAN-16 / §4.6）
function validationExtras(project, db, category, data, keyOverride) {
  if (category === 'npc') {
    const quests = new Set(db.prepare("SELECT biz_key FROM asset WHERE project_id = ? AND category = 'quest'").all(project.id).map((r) => r.biz_key));
    return validateDialogueEntries(data && data.dialogue_entries, { quests })
      .map((e) => ({ severity: 'error', code: 'dialogue_invalid', field: e.field, message: e.message }));
  }
  if (category === 'quest') return questPrereqErrors(project, db, keyOverride, data);
  return [];
}

function searchText(name, bizKey, data) {
  return [name, bizKey, data.description || data.desc || data.title_key || ''].join(' ').toLowerCase();
}

function parseJsonParam(v) {
  if (!v) return null;
  if (typeof v === 'object') return v;
  try { return JSON.parse(String(v)); } catch { return null; }
}

// AB-035：统一分页参数解析（与 media/validate 同口径）
// 有限数字 → Math.floor → 夹紧 [1, max]；缺省/非法回退 fallback（limit 默认 50，page 默认 1）
function parsePagingInt(raw, fallback, max) {
  if (raw === undefined || raw === null) return fallback;
  const s = Array.isArray(raw) ? String(raw[raw.length - 1]) : String(raw);
  if (s.trim() === '') return fallback;
  const n = Number(s.trim());
  if (!Number.isFinite(n)) return fallback;
  const f = Math.floor(n);
  return Math.max(1, Math.min(max, f));
}

r.get('/', (req, res) => withProject(req, res, (project, db) => {
  const { category, subtype, status, q } = req.query;
  const filter = parseJsonParam(req.query.filter);
  const range = parseJsonParam(req.query.range);
  const where = ['project_id = ?'];
  const params = [project.id];
  if (category) { where.push('category = ?'); params.push(category); }
  if (subtype) {
    const list = String(subtype).split(',').map((x) => x.trim()).filter(Boolean);
    if (list.length === 1) { where.push('subtype = ?'); params.push(list[0]); }
    else if (list.length > 1) { where.push(`subtype IN (${list.map(() => '?').join(',')})`); params.push(...list); }
  }
  if (status) { where.push('status = ?'); params.push(status); }
  if (q) { where.push('(search_text LIKE ? OR biz_key LIKE ? OR name LIKE ?)'); const like = `%${String(q).toLowerCase()}%`; params.push(like, like, like); }
  if (filter && typeof filter === 'object') {
    for (const [k, v] of Object.entries(filter)) {
      if (!SAFE_KEY.test(k) || v === '' || v === null || v === undefined) continue;
      where.push(`json_extract(data, '$.${k}') = ?`); params.push(typeof v === 'boolean' ? (v ? 1 : 0) : v);
    }
  }
  if (range && typeof range === 'object') {
    for (const [k, rv] of Object.entries(range)) {
      if (!SAFE_KEY.test(k) || !rv || typeof rv !== 'object') continue;
      if (rv.min !== undefined && rv.min !== '' && rv.min !== null) { where.push(`json_extract(data, '$.${k}') >= ?`); params.push(Number(rv.min)); }
      if (rv.max !== undefined && rv.max !== '' && rv.max !== null) { where.push(`json_extract(data, '$.${k}') <= ?`); params.push(Number(rv.max)); }
    }
  }
  const w = where.join(' AND ');
  const total = db.prepare(`SELECT COUNT(*) c FROM asset WHERE ${w}`).get(...params).c;

  const hasPaging = req.query.page !== undefined || req.query.limit !== undefined;
  const limit = parsePagingInt(req.query.limit, 50, 500);
  const page = parsePagingInt(req.query.page, 1, Number.MAX_SAFE_INTEGER);
  const sql = `SELECT id, category, biz_key, name, subtype, status, source_path, source_hash, source_kind, updated_at, created_at, data
               FROM asset WHERE ${w} ORDER BY category, name, biz_key` + (hasPaging ? ' LIMIT ? OFFSET ?' : '');
  const rows = db.prepare(sql).all(...params, ...(hasPaging ? [limit, (page - 1) * limit] : []));
  // 列表页只取自己声明的核心列（cols），不把整份 data 发到前端
  const cols = String(req.query.columns || '').split(',').map((x) => x.trim()).filter((k) => SAFE_KEY.test(k));
  const withMeta = rows.map(({ data, ...rest }) => {
    let d = {};
    try { d = JSON.parse(data); } catch { /* noop */ }
    const pv = resolvePreview(project.path, rest.category, d);
    const row = { ...rest, stats: statsOf(rest.category, d), preview_path: pv ? pv.path : '' };
    if (cols.length) row.cols = Object.fromEntries(cols.map((k) => [k, d[k] === undefined ? null : d[k]]));
    return row;
  });
  return {
    items: withMeta, total, page, limit,
    paginated: hasPaging,
    has_more: hasPaging ? page * limit < total : false,
  };
}));

// 名称查重（模块 B 实时校验）
r.get('/check-name', (req, res) => withProject(req, res, (project, db) => {
  const { category, name, exclude_id: excludeId } = req.query;
  if (!category || !name) return { exists: false };
  const row = db.prepare('SELECT id, biz_key FROM asset WHERE project_id = ? AND category = ? AND name = ? AND id <> ?')
    .get(project.id, String(category), String(name), String(excludeId || ''));
  return { exists: !!row, conflict: row ? row.biz_key : null };
}));

// 批量修改（模块 D）：op = set | mul | add
r.post('/batch', (req, res) => withProject(req, res, (project, db) => {
  const { ids, op = 'set', field, value } = req.body || {};
  if (!Array.isArray(ids) || !ids.length) return badRequest(res, [{ field: 'ids', message: 'ids 必填' }]);
  if (!SAFE_KEY.test(String(field || ''))) return badRequest(res, [{ field: 'field', message: 'field 非法' }]);
  if (!['set', 'mul', 'add'].includes(op)) return badRequest(res, [{ field: 'op', message: 'op 仅支持 set / mul / add' }]);

  // CN-R6：前置扫描只读分类（唯一口径 publisher.js READONLY_BROWSE ∪ READONLY_CATEGORIES）
  const existingBatch = new Map();
  const readOnlyBatch = new Map();
  for (const id of ids) {
    const a = db.prepare('SELECT id, category, biz_key FROM asset WHERE project_id = ? AND id = ?').get(project.id, id);
    if (!a) continue;
    if (!existingBatch.has(a.id)) existingBatch.set(a.id, a);
    if (isReadOnlyCategory(a.category) && !readOnlyBatch.has(a.id)) readOnlyBatch.set(a.id, a);
  }
  if (readOnlyBatch.size && readOnlyBatch.size === existingBatch.size) {
    const rows = [...readOnlyBatch.values()];
    const reasons = [...new Set(rows.map((a) => readOnlyReasonOf(a.category)))];
    const reasonText = reasons.join('；');
    res.status(403).json({
      success: false,
      code: 'read_only_category',
      read_only_reason: reasonText,
      errors: [{ field: 'ids', message: `只读分类服务端禁止写入（${[...new Set(rows.map((a) => a.category))].join(', ')}）：${reasonText}`, read_only_reason: reasonText }],
      rejected: rows.map((a) => readOnlySkippedItem(a)),
    });
    return;
  }

  const updated = [];
  const skipped = [];
  for (const id of ids) {
    const a = db.prepare('SELECT * FROM asset WHERE project_id = ? AND id = ?').get(project.id, id);
    if (!a) { skipped.push({ id, reason: '不存在' }); continue; }
    if (readOnlyBatch.has(id)) { skipped.push(readOnlySkippedItem(a)); continue; }
    const schema = schemaOf(db, a.category);
    const def = schema.find((f) => f.key === field);
    if (!def) { skipped.push({ id, biz_key: a.biz_key, reason: `字段 ${field} 不在 ${a.category} 的字段定义中` }); continue; }
    const data = JSON.parse(a.data);
    const before = data[field];
    let next = value;
    if (op !== 'set') {
      const cur = Number(before ?? 0);
      const v = Number(value);
      if (!Number.isFinite(cur) || !Number.isFinite(v)) { skipped.push({ id, biz_key: a.biz_key, reason: '原值或操作数不是数字' }); continue; }
      next = op === 'mul' ? cur * v : cur + v;
      if (def.type === 'int') next = Math.round(next);
      next = Number(next.toFixed(6));
    }
    if (def.type === 'int' || def.type === 'float') {
      if (typeof next !== 'number' || !Number.isFinite(next)) { skipped.push({ id, biz_key: a.biz_key, reason: '结果不是数字' }); continue; }
      if (def.min !== undefined && next < def.min) { skipped.push({ id, biz_key: a.biz_key, reason: `结果 ${next} < 最小值 ${def.min}` }); continue; }
      if (def.max !== undefined && next > def.max) { skipped.push({ id, biz_key: a.biz_key, reason: `结果 ${next} > 最大值 ${def.max}` }); continue; }
      if (next > 2147483647) { skipped.push({ id, biz_key: a.biz_key, reason: '超出 32 位上限' }); continue; }
    }
    data[field] = next;
    const errs = validateAssetData(data, schema, { mode: 'write' }).filter((e) => e.severity === 'error');
    if (errs.length) { skipped.push({ id, biz_key: a.biz_key, reason: errs[0].message }); continue; }
    db.prepare('UPDATE asset SET data=?, search_text=?, updated_at=?, status=? WHERE id=?')
      .run(JSON.stringify(data), searchText(a.name, a.biz_key, data), nowIso(), 'draft', a.id);
    updated.push({ id: a.id, biz_key: a.biz_key, name: a.name, old: before ?? null, new: next });
  }
  logChange(db, project.id, 'asset', 'batch', 'batch_update', { op, field, value, updated: updated.length, skipped: skipped.length }, 'user');
  rebuildRelations(project, db);
  const batchResult = { updated: updated.length, skipped, preview: updated };
  if (readOnlyBatch.size) batchResult.read_only_rejected = readOnlyBatch.size;
  return batchResult;
}));

r.get('/:id', (req, res) => withProject(req, res, (project, db) => {
  const a = db.prepare('SELECT * FROM asset WHERE project_id = ? AND id = ?').get(project.id, req.params.id);
  if (!a) return undefined;
  const data = JSON.parse(a.data || '{}');
  return {
    ...a, data,
    schema: schemaOf(db, a.category),
    preview: resolvePreview(project.path, a.category, data),
    stats: statsOf(a.category, data),
    editor: getEditorModel(db, a.category),
  };
}));

r.get('/:id/impact', (req, res) => withProject(req, res, (project, db) => {
  const a = db.prepare('SELECT * FROM asset WHERE project_id = ? AND id = ?').get(project.id, req.params.id);
  if (!a) return undefined;
  return getImpact(project, db, a);
}));

r.post('/', (req, res) => withProject(req, res, (project, db) => {
  const body = req.body || {};
  const category = String(body.category || '');
  // CN-R6：只读分类服务端前置拒绝（唯一口径来自 publisher.js 既有只读集合）
  const ro = readOnlyRejection(category);
  if (ro) { res.status(ro.status).json(ro.body); return; }
  const cat = db.prepare('SELECT * FROM category_def WHERE key = ?').get(category);
  if (!cat) return badRequest(res, [{ field: 'category', message: `未知分类：${category}` }]);
  const schema = compileSchema(category, cat.schema_json);
  const data = body.data && typeof body.data === 'object' ? body.data : {};
  const bizKey = String(body.biz_key ?? data[cat.key_field] ?? '');
  if (!bizKey) return badRequest(res, [{ field: cat.key_field, message: '业务主键不能为空' }]);
  const errors = [...validateAssetData(data, schema, { mode: 'write' }), ...validationExtras(project, db, category, data, bizKey)];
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
  rebuildRelations(project, db); // 引用图随资产增删改同步（AB-010）
  return db.prepare('SELECT * FROM asset WHERE id = ?').get(id);
}));

r.put('/:id', (req, res) => withProject(req, res, (project, db) => {
  const assetId = req.params.id;
  // CN-R6：只读分类服务端前置拒绝（在写锁/幂等校验前拦截；可写分类路径零变化）
  const preAsset = db.prepare('SELECT category FROM asset WHERE project_id = ? AND id = ?').get(project.id, assetId);
  if (preAsset) {
    const ro = readOnlyRejection(preAsset.category);
    if (ro) { res.status(ro.status).json(ro.body); return; }
  }
  const scope = `asset:${assetId}`;
  // AB-PLAN-87：同资产草稿写进程内互斥（显式 409）；finally 保证异常也释放
  let lock = null;
  try {
    lock = acquireWriteLock(project, scope, { owner: `PUT /api/assets/${assetId}`, ttlMs: 30000 });
  } catch (e) {
    if (e && e.status === 409) { res.status(409).json(conflictPayload(e)); return; }
    throw e;
  }
  let idemToken = null;
  let idemDone = false;
  try {
    const body = req.body || {};
    const idemKey = idempotencyKeyOf(req);
    if (idemKey) {
      try { idemToken = beginIdempotent(project, scope, idemKey, { method: 'PUT', asset_id: assetId, body }); }
      catch (e) {
        if (e && e.status === 409) { res.status(409).json(conflictPayload(e)); return; }
        throw e;
      }
      if (idemToken.replay) return idemToken.result;
    }
    const a = db.prepare('SELECT * FROM asset WHERE project_id = ? AND id = ?').get(project.id, assetId);
    if (!a) return undefined;
    // AB-PLAN-87：可选 expected_hash 乐观并发校验（陈旧写 409 且不覆盖任何字段/不写变更日志）
    const expected = expectedHashOf(req);
    if (expected !== undefined) {
      const chk = verifyExpectedHash(a, expected);
      if (!chk.ok) {
        res.status(409).json({
          success: false, code: 'stale_write',
          errors: [{ field: 'expected_hash', message: chk.message }],
          current_updated_at: a.updated_at || null,
          current_source_hash: a.source_hash || '',
          current_version: assetVersionHash(a),
        });
        return;
      }
    }
    const cat = db.prepare('SELECT * FROM category_def WHERE key = ?').get(a.category);
    const schema = cat ? compileSchema(a.category, cat.schema_json) : [];
    let data = body.data !== undefined ? body.data : JSON.parse(a.data || '{}');
    if (typeof data !== 'object' || data === null || Array.isArray(data)) return badRequest(res, [{ field: 'data', message: 'data 必须是对象' }]);

    // 改名（biz_key）影响分析（模块 E）
    let newKey = a.biz_key;
    if (body.biz_key !== undefined && String(body.biz_key) !== a.biz_key) {
      newKey = String(body.biz_key);
      if (!newKey) return badRequest(res, [{ field: 'biz_key', message: '业务主键不能为空' }]);
      // 怪物按 kind 聚合引用：改名会改变 kind 时无法自动同步 → 明确拒绝并说明（AB-018）
      if (a.category === 'monster' && monsterKind(a.biz_key) !== monsterKind(newKey)) {
        return res.status(409).json({
          success: false,
          errors: [{ field: 'biz_key', message: `改主键会改变刷怪 kind（${monsterKind(a.biz_key)} → ${monsterKind(newKey)}）：地图刷怪区 pool[].kind 与任务击杀目标按 kind 聚合引用，无法自动同步；请保持 kind 不变，或先手动调整引用` }],
          impact: getImpact(project, db, a),
        });
      }
      const impact = getImpact(project, db, a);
      if (impact.total > 0 && !body.cascade) {
        return res.status(409).json({ success: false, errors: [{ field: 'biz_key', message: `改主键会影响 ${impact.total} 处引用，需确认同步更新（cascade=true）` }], impact });
      }
      if (impact.total > 0) {
        try {
          const cascaded = cascadeRename(project, db, a, newKey);
          logChange(db, project.id, 'asset', a.id, 'rename_cascade', { from: a.biz_key, to: newKey, cascaded }, 'user');
        } catch (e) {
          // 该分类不支持自动级联 → 明确拒绝并说明原因，不静默断链（AB-018）
          if (e && e.code === 'cascade_unsupported') {
            return res.status(409).json({ success: false, errors: [{ field: 'biz_key', message: e.message }], impact });
          }
          throw e;
        }
      }
    }

    const errors = [...validateAssetData(data, schema, { mode: 'write' }), ...validationExtras(project, db, a.category, data, newKey)];
    if (errors.some((e) => e.severity === 'error')) return res.status(400).json({ success: false, errors });
    const name = String(body.name ?? data[cat && cat.name_field ? cat.name_field : ''] ?? a.name) || a.name;
    const subtype = String(body.subtype ?? a.subtype);
    const savedAt = nextUpdatedAt(a.updated_at || a.created_at);
    db.prepare(`UPDATE asset SET name=?, subtype=?, biz_key=?, data=?, search_text=?, status=?, updated_at=? WHERE id=?`)
      .run(name, subtype, newKey, JSON.stringify(data), searchText(name, newKey, data), body.status || 'draft', savedAt, a.id);
    logChange(db, project.id, 'asset', a.id, 'update', { category: a.category, biz_key: newKey }, 'user');
    rebuildRelations(project, db);
    const saved = db.prepare('SELECT * FROM asset WHERE id = ?').get(a.id);
    if (idemToken && !idemToken.replay) { completeIdempotent(idemToken, saved); idemDone = true; }
    return saved;
  } finally {
    if (idemToken && !idemToken.replay && !idemDone) abortIdempotent(idemToken);
    releaseWriteLock(lock);
  }
}));

// 删除：被引用（掉落表 / 商店 / 任务 / 刷怪 / 关系表）时默认拦截并返回影响清单，force=true 才强制删除（模块 E / P2）
r.delete('/:id', (req, res) => withProject(req, res, (project, db) => {
  const a = db.prepare('SELECT * FROM asset WHERE project_id = ? AND id = ?').get(project.id, req.params.id);
  if (!a) return undefined;
  // CN-R6：只读分类服务端前置拒绝（含 force=true，不允许删除只读记录）
  const ro = readOnlyRejection(a.category);
  if (ro) { res.status(ro.status).json(ro.body); return; }
  const rels = db.prepare('SELECT COUNT(*) c FROM asset_relation WHERE project_id = ? AND (from_id = ? OR to_id = ?)').get(project.id, a.id, a.id).c;
  const impact = getImpact(project, db, a);
  const refs = (impact.total || 0) + rels;
  const force = req.query.force === '1' || req.query.force === 'true' || (req.body && req.body.force === true);
  if (!force && refs > 0) {
    return res.status(409).json({
      success: false,
      errors: [{ field: '', message: `${a.biz_key} 被 ${refs} 处引用，已拦截删除；请先解除引用，或确认后强制删除（force=true）` }],
      impact: { ...impact, relations: rels },
    });
  }
  // 强制删除必须同步清理引用，不能留下悬挂外键与悬空引用（AB-009）
  let cleaned = 0;
  let probRemoved = 0;
  if (force) {
    const changed = rewriteReferences(project, db, { category: a.category, oldKey: a.biz_key, newKey: null });
    cleaned = changed.length;
    probRemoved = db.prepare('DELETE FROM prob_entry WHERE project_id = ? AND target_category = ? AND target_key = ?')
      .run(project.id, a.category, a.biz_key).changes;
    db.prepare('DELETE FROM asset_relation WHERE project_id = ? AND (from_id = ? OR to_id = ?)').run(project.id, a.id, a.id);
  }
  db.prepare('DELETE FROM asset WHERE id = ?').run(a.id);
  rebuildRelations(project, db);
  logChange(db, project.id, 'asset', a.id, 'delete', { category: a.category, biz_key: a.biz_key, relations: rels, refs, force: !!force, cleaned, prob_removed: probRemoved }, 'user');
  return { deleted: a.id, relations: rels, refs, forced: !!force, cleaned, prob_entries_removed: probRemoved };
}));

r.get('/:id/refs', (req, res) => withProject(req, res, (project, db) => {
  const a = db.prepare('SELECT * FROM asset WHERE project_id = ? AND id = ?').get(project.id, req.params.id);
  if (!a) return undefined;
  // 引用行解析出对方资产的名称 / 分类 / 主键：光有 from_id / to_id 认不出人，
  // 界面没法显示「谁引用了它」（AB-022）。
  const nameStmt = db.prepare('SELECT id, category, biz_key, name FROM asset WHERE id = ?');
  const withPeer = (rows) => rows.map((row) => {
    const from = nameStmt.get(row.from_id) || {};
    const to = nameStmt.get(row.to_id) || {};
    return {
      ...row,
      from_name: from.name || '', from_biz_key: from.biz_key || '', from_category: from.category || '',
      to_name: to.name || '', to_biz_key: to.biz_key || '', to_category: to.category || '',
    };
  });
  const out = withPeer(db.prepare('SELECT * FROM asset_relation WHERE project_id = ? AND from_id = ?').all(project.id, a.id));
  const inc = withPeer(db.prepare('SELECT * FROM asset_relation WHERE project_id = ? AND to_id = ?').all(project.id, a.id));
  const prob = db.prepare('SELECT e.id, e.table_id, e.weight, e.min_qty, e.max_qty, e.cond, t.table_key, t.kind FROM prob_entry e JOIN prob_table t ON t.id = e.table_id WHERE e.project_id = ? AND e.target_category = ? AND e.target_key = ?')
    .all(project.id, a.category, a.biz_key);
  const like = `%"${a.biz_key}"%`;
  const textRefs = db.prepare(`SELECT id, category, biz_key, name FROM asset WHERE project_id = ? AND id <> ? AND category IN ('quest','shop','npc','treasure','monster','map') AND data LIKE ? LIMIT 50`)
    .all(project.id, a.id, like);
  return { out, in: inc, prob, textRefs, impact: getImpact(project, db, a) };
}));

export default r;
