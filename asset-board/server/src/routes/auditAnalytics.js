// routes/auditAnalytics.js — AB-PLAN-98 / AB-REQ-102 / A204（会话 CD）：操作审计时间线与合规导出（只读）
//
// 边界说明：本文件**不自行挂载**到 server/src/index.js（该文件由会话 C 独占），由 C/BH 按
// docs/交接-P2-CD到C.md 的一行示例决定是否挂载。未挂载前这些端点在线上不存在，文档不得写成已生效。
//
// 只读：仅 SELECT change_log，不 INSERT/UPDATE/DELETE，不调用 logChange，不触碰 asset / publish_job 等表。
// 数据源：change_log（project_id, entity, entity_id, action, changes, operator, created_at）。
//
// 挂载（由 C 在 server/src/index.js 的项目解析中间件 `app.use('/api', (req,res,next)=>{ req.project = findProject(req); next(); })`
// 之后增加一行）：
//   import auditAnalyticsRoutes from './routes/auditAnalytics.js';
//   app.use('/api/audit-analytics', auditAnalyticsRoutes);
//
// 端点契约（default export 为 express.Router，返回 { success:true, data } 信封；导出为附件流）：
//   GET {mount}/timeline?project=&entity=&action=&operator=&keyword=&from=&to=&sensitive=&limit=&page=&fields=
//        - entity / action / operator：精确匹配（单值，长度 ≤128）
//        - keyword：包含匹配 entity/entity_id/action/operator/changes（LIKE 通配符已转义；输出仍遮蔽敏感字段）
//        - from / to：YYYY-MM-DD（按 UTC 日起止）或 ISO 时间；非法 → 400
//        - sensitive：1|true 仅敏感操作，0|false 仅非敏感操作，缺省为全部
//        - limit：1–500，口径与 K 的 security_paging 一致（非有限→默认 50，有限向下取整并夹紧）
//        - page：≥1（同上归一：负数/0/小数/非数字 → 1）
//        - fields：返回字段子集，仅接受白名单 ROW_FIELDS；非法字段 → 400；缺省返回全部白名单字段
//        - changes 内敏感字段按 MASK 遮蔽（token/secret/password/authorization/cookie/api_key…）
//        返回：{ read_only, source:'change_log', filters, total, page, limit, paginated:true, has_more, fields, items[] }
//   GET {mount}/summary?project=&entity=&action=&operator=&from=&to=&sensitive=
//        - 与 timeline 同一套筛选口径；按实体 / 动作 / 日期（UTC YYYY-MM-DD）聚合，附敏感操作计数
//        返回：{ read_only, source:'change_log', generated_at, filters, total, sensitive_total,
//               by_entity[{entity,count,sensitive_count}], by_action[{action,count,sensitive_count,sensitive}],
//               by_date[{date,count,sensitive_count}] }
//   GET {mount}/export?format=csv|json&project=&entity=&action=&operator=&from=&to=&sensitive=&limit=
//        - 有界导出：limit 1–5000，默认 500；超界夹紧，超出 total 的截断在 truncated 标出
//        - csv：UTF-8 BOM（\uFEFF）+ CRLF（\r\n）；列顺序见 CSV_COLUMNS；changes 为遮蔽后的 JSON 文本
//        - json：附件下载，UTF-8；items 与 timeline 同构（白名单字段 + 遮蔽后的 changes）
//        - 响应头：X-Audit-Export-{Format,Rows,Total,Limit,Truncated}
//        - format 缺省 csv；非 csv|json → 400
import express from 'express';
import { withProject, badRequest } from './_ctx.js';

const r = express.Router();

export const MAX_LIMIT = 500;
export const DEFAULT_LIMIT = 50;
export const DEFAULT_EXPORT_ROWS = 500;
export const MAX_EXPORT_ROWS = 5000;
export const MAX_FILTER_LEN = 128;
export const MASK = '***';

// 返回字段白名单：不包含 project_id，也不透传 change_log 之外的任何列
export const ROW_FIELDS = Object.freeze([
  'id', 'entity', 'entity_id', 'action', 'operator', 'created_at', 'date', 'changes', 'sensitive',
]);
export const DEFAULT_FIELDS = Object.freeze([
  'id', 'entity', 'entity_id', 'action', 'operator', 'created_at', 'date', 'changes', 'sensitive',
]);

// CSV 列顺序（与 web/src/lib/auditTimeline.js 的 CSV_COLUMNS 保持一致，便于前端复算）
export const CSV_COLUMNS = Object.freeze([
  'id', 'created_at', 'entity', 'entity_id', 'action', 'operator', 'sensitive', 'changes',
]);

// 敏感操作：显式动作 + 实体规则（web/src/lib/auditTimeline.js 的 isSensitiveOperation 与此同口径）
export const SENSITIVE_ACTIONS = Object.freeze([
  'delete', 'rollback', 'restore', 'publish', 'import', 'rename_cascade', 'batch_update', 'action',
]);

export function isSensitiveOperation(entity, action) {
  const e = String(entity || '').trim().toLowerCase();
  const a = String(action || '').trim().toLowerCase();
  if (e === 'gm' || e === 'publish') return true;
  if (e === 'save') return a !== 'backup';
  if (e === 'config' && a === 'rollback') return true;
  return SENSITIVE_ACTIONS.includes(a);
}

// 与 isSensitiveOperation 同口径的 SQL 条件（用于按敏感/非敏感筛选，保证 total 与分页一致）
function sensitiveSql() {
  const marks = SENSITIVE_ACTIONS.map(() => '?').join(',');
  return `(lower(entity) = 'gm' OR lower(entity) = 'publish'`
    + ` OR (lower(entity) = 'save' AND lower(action) <> 'backup')`
    + ` OR (lower(entity) = 'config' AND lower(action) = 'rollback')`
    + ` OR lower(action) IN (${marks}))`;
}

// 敏感字段名（changes 内递归遮蔽）：token/secret/password/authorization/cookie/session/api_key…
const SENSITIVE_KEY_RE = /(token|secret|password|passwd|pwd|authorization|cookie|session|credential|api[_-]?key|private[_-]?key|salt|signature)/i;

/** 文本内联令牌遮蔽：Bearer/Basic 凭据、URL 查询参数 token=/api_key=/secret=、JWT 与常见前缀密钥 */
export function maskString(value) {
  let s = value === null || value === undefined ? '' : String(value);
  s = s.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}/gi, (_, scheme) => `${scheme} ${MASK}`);
  s = s.replace(/([?&](?:token|access_token|api_key|apikey|secret|key)=)[^&\s#]+/gi, `$1${MASK}`);
  if (/^[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{8,}$/.test(s)) return MASK;
  if (/^(?:sk|pk|ghp|gho|ghu|glpat|xox[baprs])[-_][A-Za-z0-9_-]{8,}$/i.test(s)) return MASK;
  return s;
}

/** 递归遮蔽对象/数组中的敏感字段与内联令牌；深度上限 8，数组上限 200 项 */
export function sanitizeValue(value, depth = 0) {
  if (value === null || value === undefined) return value;
  if (depth > 8) return MASK;
  if (Array.isArray(value)) return value.slice(0, 200).map((v) => sanitizeValue(v, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = SENSITIVE_KEY_RE.test(k) ? MASK : sanitizeValue(v, depth + 1);
    }
    return out;
  }
  if (typeof value === 'string') return maskString(value);
  return value;
}

/** change_log.changes 文本/对象 → 遮蔽后的普通对象；非法 JSON 回退 {} */
export function sanitizeChanges(raw) {
  let parsed = raw;
  if (typeof raw === 'string') {
    try { parsed = JSON.parse(raw || '{}'); } catch { parsed = {}; }
  }
  if (!parsed || typeof parsed !== 'object') return {};
  return sanitizeValue(parsed, 0);
}

// AB-035 分页口径（与 routes/gm.js、security_paging.test.mjs 的 K 口径逐条一致）：
// 数组取末值；空/缺省/非有限 → 默认值；有限值 floor 后夹紧 [min,max]。
export function parsePagingInt(raw, def, min, max) {
  const v = Array.isArray(raw) ? raw[raw.length - 1] : raw;
  if (v === undefined || v === null || v === '') return def;
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  const f = Math.floor(n);
  if (f < min) return min;
  if (f > max) return max;
  return f;
}

/** YYYY-MM-DD（按 UTC 日起止）或 ISO 时间 → ISO 字符串；非法返回 null；空返回 '' */
export function normalizeAuditTime(raw, isEnd) {
  if (!raw) return '';
  const s = String(raw).trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    // 校验为真实日历日期（拒绝 2026-13-45 / 2026-02-30 这类会被 Date 归一滚动的字面量）
    const t0 = Date.parse(s + 'T00:00:00.000Z');
    if (!Number.isFinite(t0)) return null;
    const d = new Date(t0);
    const pad = (n) => String(n).padStart(2, '0');
    const norm = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
    if (norm !== s) return null;
    return s + (isEnd ? 'T23:59:59.999Z' : 'T00:00:00.000Z');
  }
  const t = Date.parse(s);
  if (!Number.isFinite(t)) return null;
  return new Date(t).toISOString();
}

function pickLast(v) {
  return Array.isArray(v) ? v[v.length - 1] : v;
}

function parseFilterText(raw, field, res) {
  const v = pickLast(raw);
  if (v === undefined || v === null) return '';
  const s = String(v).trim();
  if (s.length > MAX_FILTER_LEN) {
    badRequest(res, [{ field, message: `${field} 长度不能超过 ${MAX_FILTER_LEN}` }]);
    return null;
  }
  return s;
}

// 解析通用筛选条件（timeline / summary / export 共用）；任一非法 → 400 并返回 null
function parseFilters(query, res, projectId) {
  const q = query || {};
  const entity = parseFilterText(q.entity, 'entity', res);
  if (entity === null) return null;
  const action = parseFilterText(q.action, 'action', res);
  if (action === null) return null;
  const operator = parseFilterText(q.operator, 'operator', res);
  if (operator === null) return null;
  const keyword = parseFilterText(q.keyword, 'keyword', res);
  if (keyword === null) return null;

  const fromRaw = String(pickLast(q.from) === undefined || pickLast(q.from) === null ? '' : pickLast(q.from)).trim();
  const toRaw = String(pickLast(q.to) === undefined || pickLast(q.to) === null ? '' : pickLast(q.to)).trim();
  const from = normalizeAuditTime(fromRaw, false);
  const to = normalizeAuditTime(toRaw, true);
  if (from === null || to === null) {
    badRequest(res, [{
      field: from === null ? 'from' : 'to',
      message: `时间参数非法：${from === null ? 'from' : 'to'}（支持 YYYY-MM-DD 或 ISO 时间）`,
    }]);
    return null;
  }
  if (from && to && from > to) {
    badRequest(res, [{ field: 'from', message: 'from 不能晚于 to' }]);
    return null;
  }

  let sensitiveOnly = null;
  const sRaw = pickLast(q.sensitive);
  if (sRaw !== undefined && sRaw !== null && String(sRaw).trim() !== '') {
    const s = String(sRaw).trim().toLowerCase();
    if (s === '1' || s === 'true') sensitiveOnly = true;
    else if (s === '0' || s === 'false') sensitiveOnly = false;
    else {
      badRequest(res, [{ field: 'sensitive', message: 'sensitive 仅支持 1|0|true|false' }]);
      return null;
    }
  }

  const where = ['project_id = ?'];
  const params = [projectId];
  if (entity) { where.push('entity = ?'); params.push(entity); }
  if (action) { where.push('action = ?'); params.push(action); }
  if (operator) { where.push('operator = ?'); params.push(operator); }
  if (from) { where.push('created_at >= ?'); params.push(from); }
  if (to) { where.push('created_at <= ?'); params.push(to); }
  if (keyword) {
    // LIKE 通配符转义（与既有引用影响查询同口径），只做包含匹配
    const like = '%' + keyword.replace(/[\\%_]/g, '\\$&') + '%';
    where.push("(entity LIKE ? ESCAPE '\\' OR entity_id LIKE ? ESCAPE '\\' OR action LIKE ? ESCAPE '\\'"
      + " OR operator LIKE ? ESCAPE '\\' OR changes LIKE ? ESCAPE '\\')");
    params.push(like, like, like, like, like);
  }
  if (sensitiveOnly === true) {
    where.push(sensitiveSql());
    params.push(...SENSITIVE_ACTIONS);
  } else if (sensitiveOnly === false) {
    where.push('NOT ' + sensitiveSql());
    params.push(...SENSITIVE_ACTIONS);
  }

  return {
    whereSql: where.join(' AND '),
    params,
    filters: {
      entity,
      action,
      operator,
      keyword,
      from: fromRaw,
      to: toRaw,
      from_iso: from,
      to_iso: to,
      sensitive: sensitiveOnly,
    },
  };
}

function parseFields(raw, res) {
  const v = pickLast(raw);
  if (v === undefined || v === null || String(v).trim() === '') return [...DEFAULT_FIELDS];
  const list = String(v).split(',').map((s) => s.trim()).filter(Boolean);
  if (!list.length) {
    badRequest(res, [{ field: 'fields', message: `fields 仅支持白名单字段：${ROW_FIELDS.join(', ')}` }]);
    return null;
  }
  const bad = list.filter((f) => !ROW_FIELDS.includes(f));
  if (bad.length) {
    badRequest(res, [{ field: 'fields', message: `fields 仅支持白名单字段：${ROW_FIELDS.join(', ')}（非法：${bad.join(', ')}）` }]);
    return null;
  }
  return [...new Set(list)];
}

// 单行 → 白名单字段 + 遮蔽 changes + 敏感标记
function buildRow(row) {
  const created = String(row.created_at || '');
  return {
    id: String(row.id || ''),
    entity: String(row.entity || ''),
    entity_id: String(row.entity_id || ''),
    action: String(row.action || ''),
    operator: String(row.operator || ''),
    created_at: created,
    date: created.slice(0, 10),
    changes: sanitizeChanges(row.changes),
    sensitive: isSensitiveOperation(row.entity, row.action),
  };
}

function projectRow(row, fields) {
  const full = buildRow(row);
  const out = {};
  for (const f of fields) out[f] = full[f];
  return out;
}

export function csvCell(v) {
  const s = v === undefined || v === null ? '' : String(v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

/** 遮蔽后的行 → CSV 文本（UTF-8 BOM + CRLF） */
export function rowsToCsv(items) {
  const lines = [CSV_COLUMNS.join(',')];
  for (const it of items) {
    lines.push(CSV_COLUMNS.map((col) => {
      if (col === 'sensitive') return csvCell(it.sensitive ? 'true' : 'false');
      if (col === 'changes') return csvCell(JSON.stringify(it.changes === undefined ? {} : it.changes));
      return csvCell(it[col]);
    }).join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

const SELECT_COLS = 'id, entity, entity_id, action, changes, operator, created_at';

// ─── GET /timeline：跨实体审计时间线（筛选 + 分页 + 字段白名单） ───
r.get('/timeline', (req, res) => withProject(req, res, (project, db) => {
  const q = req.query || {};
  const f = parseFilters(q, res, project.id);
  if (!f) return undefined;
  const limit = parsePagingInt(q.limit, DEFAULT_LIMIT, 1, MAX_LIMIT);
  const page = parsePagingInt(q.page, 1, 1, Number.MAX_SAFE_INTEGER);
  const fields = parseFields(q.fields, res);
  if (!fields) return undefined;

  const total = Number(db.prepare(`SELECT COUNT(*) AS c FROM change_log WHERE ${f.whereSql}`).get(...f.params).c || 0);
  const offset = (page - 1) * limit;
  const rows = db.prepare(
    `SELECT ${SELECT_COLS} FROM change_log WHERE ${f.whereSql} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`
  ).all(...f.params, limit, offset);
  const items = rows.map((row) => projectRow(row, fields));

  return {
    read_only: true,
    source: 'change_log',
    filters: f.filters,
    total,
    page,
    limit,
    paginated: true,
    has_more: offset + items.length < total,
    fields,
    items,
  };
}));

// ─── GET /summary：按实体 / 动作 / 日期聚合 + 敏感操作计数 ───
r.get('/summary', (req, res) => withProject(req, res, (project, db) => {
  const f = parseFilters(req.query || {}, res, project.id);
  if (!f) return undefined;

  const raw = db.prepare(
    `SELECT entity, action, substr(created_at, 1, 10) AS day, COUNT(*) AS c
       FROM change_log WHERE ${f.whereSql}
      GROUP BY entity, action, day`
  ).all(...f.params);

  const entityMap = new Map();
  const actionMap = new Map();
  const dateMap = new Map();
  let total = 0;
  let sensitiveTotal = 0;
  for (const row of raw) {
    const entity = String(row.entity || '');
    const action = String(row.action || '');
    const day = String(row.day || '');
    const c = Number(row.c || 0);
    const sensitive = isSensitiveOperation(entity, action);
    total += c;
    if (sensitive) sensitiveTotal += c;

    if (!entityMap.has(entity)) entityMap.set(entity, { entity, count: 0, sensitive_count: 0 });
    const em = entityMap.get(entity);
    em.count += c;
    if (sensitive) em.sensitive_count += c;

    if (!actionMap.has(action)) actionMap.set(action, { action, count: 0, sensitive_count: 0 });
    const am = actionMap.get(action);
    am.count += c;
    if (sensitive) am.sensitive_count += c;

    if (!dateMap.has(day)) dateMap.set(day, { date: day, count: 0, sensitive_count: 0 });
    const dm = dateMap.get(day);
    dm.count += c;
    if (sensitive) dm.sensitive_count += c;
  }

  const byEntity = [...entityMap.values()].sort((a, b) => b.count - a.count || a.entity.localeCompare(b.entity));
  const byAction = [...actionMap.values()]
    .map((x) => ({ ...x, sensitive: x.count > 0 && x.sensitive_count === x.count }))
    .sort((a, b) => b.count - a.count || a.action.localeCompare(b.action));
  const byDate = [...dateMap.values()].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

  return {
    read_only: true,
    source: 'change_log',
    generated_at: new Date().toISOString(),
    filters: f.filters,
    total,
    sensitive_total: sensitiveTotal,
    by_entity: byEntity,
    by_action: byAction,
    by_date: byDate,
  };
}));

// ─── GET /export：有界导出（csv 带 BOM/CRLF；json 附件；均遮蔽敏感字段） ───
r.get('/export', (req, res) => withProject(req, res, (project, db) => {
  const q = req.query || {};
  const formatRaw = pickLast(q.format);
  const format = String(formatRaw === undefined || formatRaw === null || String(formatRaw).trim() === '' ? 'csv' : formatRaw)
    .trim().toLowerCase();
  if (format !== 'csv' && format !== 'json') {
    badRequest(res, [{ field: 'format', message: 'format 仅支持 csv|json' }]);
    return undefined;
  }
  const f = parseFilters(q, res, project.id);
  if (!f) return undefined;
  const limit = parsePagingInt(q.limit, DEFAULT_EXPORT_ROWS, 1, MAX_EXPORT_ROWS);

  const total = Number(db.prepare(`SELECT COUNT(*) AS c FROM change_log WHERE ${f.whereSql}`).get(...f.params).c || 0);
  const rows = db.prepare(
    `SELECT ${SELECT_COLS} FROM change_log WHERE ${f.whereSql} ORDER BY created_at DESC, id DESC LIMIT ?`
  ).all(...f.params, limit);
  const items = rows.map(buildRow);
  const truncated = total > items.length;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');

  res.setHeader('Content-Disposition', `attachment; filename="audit-timeline-${stamp}.${format}"`);
  res.setHeader('X-Audit-Export-Format', format);
  res.setHeader('X-Audit-Export-Rows', String(items.length));
  res.setHeader('X-Audit-Export-Total', String(total));
  res.setHeader('X-Audit-Export-Limit', String(limit));
  res.setHeader('X-Audit-Export-Truncated', truncated ? '1' : '0');
  res.setHeader('Cache-Control', 'no-store');

  if (format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.send(rowsToCsv(items));
    return undefined;
  }

  const payload = {
    read_only: true,
    source: 'change_log',
    generated_at: new Date().toISOString(),
    format: 'json',
    filters: f.filters,
    total,
    exported: items.length,
    limit,
    truncated,
    fields: [...DEFAULT_FIELDS],
    items,
  };
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.send(JSON.stringify(payload, null, 2));
  return undefined;
}));

export default r;
