// lib/auditTimeline.js — AB-PLAN-98 / AB-REQ-102 / A204（会话 CD）：审计时间线纯函数
// 纯函数，无 Vue / DOM / fetch 依赖，可被 Node 单测直接 import。
// 口径：
//   - 动作 / 实体中文标签与全站术语一致；字段标签沿用 fieldLabels.js（labelOf / hasLabel），未知字段原样返回。
//   - 敏感操作规则与 server/src/routes/auditAnalytics.js 的 isSensitiveOperation 完全一致（见 SENSITIVE_ACTIONS）。
//   - 敏感字段遮蔽与服务端同口径：key 命中 token/secret/password/authorization/cookie/session/api_key… → '***'；
//     内联 Bearer/Basic、JWT、?token= 查询串、常见前缀密钥同样遮蔽。
//   - 日期按 created_at 的 UTC 字符串前 10 位比较（与 Logs.vue 一致，不做本地时区换算）。
//   - CSV 导出：UTF-8 BOM（\uFEFF）+ CRLF（\r\n），列顺序与后端 CSV_COLUMNS 一致，可在前后端互相复算。
import { labelOf, hasLabel } from './fieldLabels.js';

export const MASK = '***';

export const ACTIONS = Object.freeze([
  'create', 'update', 'delete', 'batch_update', 'rename_cascade',
  'import', 'publish', 'rollback', 'restore', 'backup', 'action', 'regression',
]);

/** 动作中文标签（与 fieldLabels.js 术语口径一致；未登记动作原样返回，不臆造） */
export const ACTION_LABELS = Object.freeze({
  create: '新建',
  update: '更新',
  delete: '删除',
  batch_update: '批量更新',
  rename_cascade: '级联改名',
  import: '导入',
  publish: '发布',
  rollback: '回滚',
  restore: '恢复',
  backup: '备份',
  action: 'GM 动作',
  regression: '回归',
});

/** 实体中文标签（change_log.entity 实际写入值 + 常见分类名；未登记实体原样返回） */
export const ENTITY_LABELS = Object.freeze({
  asset: '资产',
  item: '道具',
  monster: '怪物',
  map: '地图',
  npc: 'NPC',
  quest: '任务',
  shop: '商店',
  skill: '技能',
  config: '配置',
  prob_entry: '概率条目',
  prob_table: '概率表',
  publish: '发布',
  save: '存档',
  gm: 'GM 动作',
  import: '导入',
  import_json: 'JSON 导入',
  media: '素材',
  category: '分类',
  project: '项目',
});

/** 审计变更里常见、fieldLabels.js 未登记的字段中文标签（已知字段一律优先 fieldLabels.js） */
export const AUDIT_FIELD_LABELS = Object.freeze({
  entity: '实体',
  entity_id: '对象 ID',
  action: '动作',
  operator: '来源',
  created_at: '时间',
  category: '分类',
  biz_key: '业务主键',
  backup: '备份目录',
  bak_dir: '备份目录',
  pre_restore_backup: '恢复前快照',
  version: '版本',
  updated: '更新数',
  skipped: '跳过数',
  status: '状态',
  exit_code: '退出码',
  stats: '统计',
  files: '文件数',
  assets: '资产数',
  changes: '变更数',
  relations: '关联数',
  refs: '引用数',
  force: '强制删除',
  cleaned: '已清理',
  prob_removed: '已移除掉落条目',
  to: '目标版本',
  from: '原值',
  cascaded: '级联项',
  target_key: '目标键',
  table_key: '概率表',
  min_qty: '最小数量',
  max_qty: '最大数量',
  save_version: '存档版本',
});

// 敏感操作规则（与 server/src/routes/auditAnalytics.js 保持逐条一致）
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

export function actionLabel(action) {
  const a = String(action === undefined || action === null ? '' : action).trim();
  if (!a) return '—';
  return Object.prototype.hasOwnProperty.call(ACTION_LABELS, a) ? ACTION_LABELS[a] : a;
}

export function entityLabel(entity) {
  const e = String(entity === undefined || entity === null ? '' : entity).trim();
  if (!e) return '—';
  return Object.prototype.hasOwnProperty.call(ENTITY_LABELS, e) ? ENTITY_LABELS[e] : e;
}

/** 字段中文标签：优先 fieldLabels.js 术语，其次审计常见字段表，未知原样返回 */
export function fieldLabel(field) {
  const f = String(field === undefined || field === null ? '' : field).trim();
  if (!f) return '';
  if (hasLabel(f)) return labelOf(f);
  const last = f.includes('.') ? f.slice(f.lastIndexOf('.') + 1) : f;
  if (hasLabel(last)) return labelOf(last);
  if (Object.prototype.hasOwnProperty.call(AUDIT_FIELD_LABELS, f)) return AUDIT_FIELD_LABELS[f];
  if (Object.prototype.hasOwnProperty.call(AUDIT_FIELD_LABELS, last)) return AUDIT_FIELD_LABELS[last];
  return f;
}

export function actionDisplay(action) {
  const a = String(action || '');
  const label = actionLabel(a);
  return label === a ? a : `${label}（${a}）`;
}

export function entityDisplay(entity) {
  const e = String(entity || '');
  const label = entityLabel(e);
  return label === e ? e : `${label}（${e}）`;
}

// ─── 敏感字段遮蔽（与后端同口径） ───
const SENSITIVE_KEY_RE = /(token|secret|password|passwd|pwd|authorization|cookie|session|credential|api[_-]?key|private[_-]?key|salt|signature)/i;

export function maskString(value) {
  let s = value === null || value === undefined ? '' : String(value);
  s = s.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}/gi, (_, scheme) => `${scheme} ${MASK}`);
  s = s.replace(/([?&](?:token|access_token|api_key|apikey|secret|key)=)[^&\s#]+/gi, `$1${MASK}`);
  if (/^[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{8,}$/.test(s)) return MASK;
  if (/^(?:sk|pk|ghp|gho|ghu|glpat|xox[baprs])[-_][A-Za-z0-9_-]{8,}$/i.test(s)) return MASK;
  return s;
}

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

export function sanitizeChanges(changes) {
  let parsed = changes;
  if (typeof changes === 'string') {
    try { parsed = JSON.parse(changes || '{}'); } catch { parsed = {}; }
  }
  if (!parsed || typeof parsed !== 'object') return {};
  return sanitizeValue(parsed, 0);
}

// ─── 行归一化与摘要 ───
export function normalizeRow(row) {
  const src = row && typeof row === 'object' ? row : {};
  const created = String(src.created_at || '');
  const entity = String(src.entity || '');
  const action = String(src.action || '');
  const changes = sanitizeChanges(src.changes);
  const sensitive = typeof src.sensitive === 'boolean' ? src.sensitive : isSensitiveOperation(entity, action);
  return {
    id: String(src.id || ''),
    entity,
    entity_id: String(src.entity_id || ''),
    action,
    operator: String(src.operator || ''),
    created_at: created,
    date: created.slice(0, 10),
    changes,
    sensitive,
    entity_label: entityLabel(entity),
    action_label: actionLabel(action),
  };
}

export function normalizeRows(items) {
  return (Array.isArray(items) ? items : []).map(normalizeRow);
}

function valueText(v) {
  if (v === null || v === undefined) return '（空）';
  if (typeof v === 'string') return v.length > 120 ? v.slice(0, 120) + '…' : v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  let s;
  try { s = JSON.stringify(v); } catch { s = String(v); }
  return s && s.length > 120 ? s.slice(0, 120) + '…' : String(s);
}

function isPairObj(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const hasOld = Object.prototype.hasOwnProperty.call(v, 'old') || Object.prototype.hasOwnProperty.call(v, 'before')
    || Object.prototype.hasOwnProperty.call(v, 'from') || Object.prototype.hasOwnProperty.call(v, 'prev');
  const hasNew = Object.prototype.hasOwnProperty.call(v, 'new') || Object.prototype.hasOwnProperty.call(v, 'after')
    || Object.prototype.hasOwnProperty.call(v, 'to') || Object.prototype.hasOwnProperty.call(v, 'next');
  return hasOld && hasNew;
}

function pairValues(v) {
  const oldV = Object.prototype.hasOwnProperty.call(v, 'old') ? v.old
    : Object.prototype.hasOwnProperty.call(v, 'before') ? v.before
      : Object.prototype.hasOwnProperty.call(v, 'from') ? v.from : v.prev;
  const newV = Object.prototype.hasOwnProperty.call(v, 'new') ? v.new
    : Object.prototype.hasOwnProperty.call(v, 'after') ? v.after
      : Object.prototype.hasOwnProperty.call(v, 'to') ? v.to : v.next;
  return { old: oldV, new: newV };
}

function flattenNestedObj(obj, prefix, depth) {
  const out = [];
  for (const [k, v] of Object.entries(obj)) {
    const field = `${prefix}.${k}`;
    if (isPairObj(v)) {
      const p = pairValues(v);
      out.push({ field, label: fieldLabel(field), paired: true, old: valueText(p.old), new: valueText(p.new) });
      continue;
    }
    if (v && typeof v === 'object' && !Array.isArray(v) && depth < 1) {
      out.push(...flattenNestedObj(v, field, depth + 1));
      continue;
    }
    out.push({ field, label: fieldLabel(field), paired: false, value: valueText(v) });
  }
  return out;
}

/**
 * 把 changes 展开成字段级摘要：[{ field, label, paired, old, new, value, text }]
 * 支持 {old,new}/{before,after}/{from,to}、diff 数组与嵌套对象；输出前先做敏感字段遮蔽。
 */
export function summarizeChanges(changes) {
  const safe = sanitizeChanges(changes);
  if (Array.isArray(safe)) {
    return safe.map((x, idx) => {
      if (isPairObj(x)) {
        const p = pairValues(x);
        const field = String(x.field || x.label || `[${idx}]`);
        const label = fieldLabel(field);
        return { field, label, paired: true, old: valueText(p.old), new: valueText(p.new), text: `${label}: ${valueText(p.old)} → ${valueText(p.new)}` };
      }
      const v = valueText(x);
      return { field: `[${idx}]`, label: `[${idx}]`, paired: false, value: v, text: `[${idx}]: ${v}` };
    });
  }
  if (isPairObj(safe)) {
    const p = pairValues(safe);
    const field = String(safe.field || safe.label || 'changes');
    const label = fieldLabel(field);
    return [{ field, label, paired: true, old: valueText(p.old), new: valueText(p.new), text: `${label}: ${valueText(p.old)} → ${valueText(p.new)}` }];
  }
  const out = [];
  const skip = new Set();
  for (const key of ['changes', 'diff', 'fields']) {
    const arr = safe[key];
    if (Array.isArray(arr) && arr.some((x) => isPairObj(x))) {
      skip.add(key);
      for (const x of arr) {
        const p = pairValues(x);
        const field = String(x.field || key);
        const label = fieldLabel(field);
        const item = { field, label, paired: true, old: valueText(p.old), new: valueText(p.new), text: `${label}: ${valueText(p.old)} → ${valueText(p.new)}` };
        if (x.label && x.label !== label) item.hint = String(x.label);
        out.push(item);
      }
    }
  }
  for (const [k, v] of Object.entries(safe)) {
    if (skip.has(k)) continue;
    const label = fieldLabel(k);
    if (isPairObj(v)) {
      const p = pairValues(v);
      out.push({ field: k, label, paired: true, old: valueText(p.old), new: valueText(p.new), text: `${label}: ${valueText(p.old)} → ${valueText(p.new)}` });
      continue;
    }
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      for (const sub of flattenNestedObj(v, k, 0)) {
        sub.text = sub.paired ? `${sub.label}: ${sub.old} → ${sub.new}` : `${sub.label}: ${sub.value}`;
        out.push(sub);
      }
      continue;
    }
    const val = valueText(v);
    out.push({ field: k, label, paired: false, value: val, text: `${label}: ${val}` });
  }
  return out;
}

export function rowSummaryText(row, maxItems = 3) {
  const items = summarizeChanges(row && row.changes);
  if (!items.length) return '（无变更字段）';
  const parts = items.slice(0, maxItems).map((it) => it.text);
  if (items.length > maxItems) parts.push(`… 共 ${items.length} 项`);
  return parts.join('；');
}

// ─── 筛选（按日 / 敏感 / 关键词；与 Logs.vue 的字符串日期口径一致） ───
export function filterTimeline(items, filters = {}) {
  const ev = String(filters.entity || '').trim();
  const act = String(filters.action || '').trim();
  const op = String(filters.operator || '').trim();
  const kw = String(filters.keyword || '').trim().toLowerCase();
  const dr = Array.isArray(filters.dateRange) ? filters.dateRange : null;
  const startDay = String((filters.from || (dr && dr[0]) || '')).slice(0, 10);
  const endDay = String((filters.to || (dr && dr[1]) || '')).slice(0, 10);
  const sensitiveOnly = filters.sensitiveOnly === true || filters.sensitiveOnly === '1' || filters.sensitiveOnly === 'true';

  return normalizeRows(items).filter((r) => {
    if (ev && r.entity !== ev) return false;
    if (act && r.action !== act) return false;
    if (op && r.operator !== op) return false;
    if (sensitiveOnly && !r.sensitive) return false;
    if (startDay || endDay) {
      if (!r.date) return false;
      if (startDay && r.date < startDay) return false;
      if (endDay && r.date > endDay) return false;
    }
    if (kw) {
      const hay = [
        r.entity, r.entity_label, r.entity_id, r.action, r.action_label, r.operator,
        JSON.stringify(r.changes || {}), rowSummaryText(r, 20),
      ].join(' ').toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });
}

// ─── 分组（按日 / 按实体） ───
export function groupTimeline(items, groupBy = 'day') {
  const rows = normalizeRows(items).slice().sort((a, b) => {
    if (a.created_at !== b.created_at) return a.created_at < b.created_at ? 1 : -1;
    if (a.id !== b.id) return a.id < b.id ? 1 : -1;
    return 0;
  });
  const map = new Map();
  for (const r of rows) {
    const key = groupBy === 'entity' ? (r.entity || 'unknown') : (r.date || '未知日期');
    if (!map.has(key)) {
      map.set(key, {
        key,
        label: groupBy === 'entity' ? entityLabel(r.entity) : key,
        count: 0,
        sensitive_count: 0,
        items: [],
      });
    }
    const g = map.get(key);
    g.count += 1;
    if (r.sensitive) g.sensitive_count += 1;
    g.items.push(r);
  }
  const groups = [...map.values()];
  if (groupBy === 'entity') {
    groups.sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
  } else {
    groups.sort((a, b) => (a.key < b.key ? 1 : a.key > b.key ? -1 : 0));
  }
  return groups;
}

// ─── 客户端统计（与后端 /summary 同口径，可用于导出或离线复算） ───
export function timelineStats(items) {
  const rows = normalizeRows(items);
  const entityMap = new Map();
  const actionMap = new Map();
  const dateMap = new Map();
  let sensitiveTotal = 0;
  for (const r of rows) {
    if (r.sensitive) sensitiveTotal += 1;
    if (!entityMap.has(r.entity)) entityMap.set(r.entity, { entity: r.entity, label: entityLabel(r.entity), count: 0, sensitive_count: 0 });
    const em = entityMap.get(r.entity);
    em.count += 1;
    if (r.sensitive) em.sensitive_count += 1;
    if (!actionMap.has(r.action)) actionMap.set(r.action, { action: r.action, label: actionLabel(r.action), count: 0, sensitive_count: 0 });
    const am = actionMap.get(r.action);
    am.count += 1;
    if (r.sensitive) am.sensitive_count += 1;
    if (!dateMap.has(r.date)) dateMap.set(r.date, { date: r.date, count: 0, sensitive_count: 0 });
    const dm = dateMap.get(r.date);
    dm.count += 1;
    if (r.sensitive) dm.sensitive_count += 1;
  }
  return {
    total: rows.length,
    sensitive_total: sensitiveTotal,
    by_entity: [...entityMap.values()].sort((a, b) => b.count - a.count || a.entity.localeCompare(b.entity)),
    by_action: [...actionMap.values()]
      .map((x) => ({ ...x, sensitive: x.count > 0 && x.sensitive_count === x.count }))
      .sort((a, b) => b.count - a.count || a.action.localeCompare(b.action)),
    by_date: [...dateMap.values()].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)),
  };
}

// ─── 导出文本构造（与后端 CSV_COLUMNS / BOM / CRLF 口径一致） ───
export const CSV_COLUMNS = Object.freeze([
  'id', 'created_at', 'entity', 'entity_id', 'action', 'operator', 'sensitive', 'changes',
]);

export function csvCell(v) {
  const s = v === undefined || v === null ? '' : String(v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function buildCsv(items) {
  const rows = normalizeRows(items);
  const lines = [CSV_COLUMNS.join(',')];
  for (const it of rows) {
    lines.push(CSV_COLUMNS.map((col) => {
      if (col === 'sensitive') return csvCell(it.sensitive ? 'true' : 'false');
      if (col === 'changes') return csvCell(JSON.stringify(it.changes === undefined ? {} : it.changes));
      return csvCell(it[col]);
    }).join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

export function buildJson(items, opts = {}) {
  const rows = normalizeRows(items);
  const payload = {
    read_only: true,
    source: 'change_log',
    generated_at: opts.generatedAt || new Date().toISOString(),
    format: 'json',
    total: opts.total === undefined ? rows.length : opts.total,
    exported: rows.length,
    items: rows.map((r) => ({
      id: r.id,
      entity: r.entity,
      entity_id: r.entity_id,
      action: r.action,
      operator: r.operator,
      created_at: r.created_at,
      date: r.date,
      changes: r.changes,
      sensitive: r.sensitive,
    })),
    // 与后端 /export?format=json 的 items 同构（白名单字段 + 遮蔽 changes）
  };
  return JSON.stringify(payload, null, 2);
}

export function buildExportText(items, format = 'csv', opts = {}) {
  const f = String(format || 'csv').toLowerCase();
  if (f === 'json') return buildJson(items, opts);
  if (f === 'csv') return buildCsv(items);
  throw new Error('导出格式仅支持 csv|json');
}

export function exportFilename(format = 'csv', now = new Date()) {
  const f = String(format || 'csv').toLowerCase() === 'json' ? 'json' : 'csv';
  const d = now instanceof Date ? now : new Date(now);
  const stamp = (Number.isFinite(d.getTime()) ? d : new Date()).toISOString().replace(/[:.]/g, '-');
  return `audit-timeline-${stamp}.${f}`;
}

// ─── 按实体跳详情（Vue 视图与纯函数测试共用） ───
export const DETAIL_PATHS = Object.freeze({
  item: '/items',
  monster: '/monsters',
  map: '/maps',
  quest: '/quests',
  npc: '/npcs',
  shop: '/catalog/shop',
  equip_set: '/sets',
  equipment_set: '/sets',
});

// 系统页实体（非资产）：跳到对应只读 / 操作页面
export const ENTITY_PAGES = Object.freeze({
  publish: '/system/publish',
  config: '/system/configs',
  save: '/system/saves',
  gm: '/system/gm',
  prob_entry: '/system/prob',
  import: '/system/import',
  import_json: '/system/import',
});

export function detailPath(category) {
  return DETAIL_PATHS[category] || `/catalog/${encodeURIComponent(category || 'unknown')}`;
}

/**
 * 按实体给出跳转目标：
 *   asset → 依据 changes.category 解析详情页（/items?detail=<id> 等）
 *   publish / config / save / gm / prob_entry / import → 对应系统页
 *   entity_id 为 batch/all（批量占位）或无法解析 → null（不跳转、不臆造）
 */
export function jumpTarget(row) {
  const r = normalizeRow(row);
  const entity = r.entity;
  const id = r.entity_id;
  if (!id || id === 'batch' || id === 'all') return null;
  if (entity === 'asset') {
    const category = String((r.changes && r.changes.category) || '');
    if (!category) return null;
    return { path: detailPath(category), query: { detail: id }, label: `查看${entityLabel(category)}详情` };
  }
  if (Object.prototype.hasOwnProperty.call(ENTITY_PAGES, entity)) {
    return { path: ENTITY_PAGES[entity], query: {}, label: `前往${entityLabel(entity)}页` };
  }
  return null;
}

export function actionTagType(action) {
  const a = String(action || '').toLowerCase();
  if (a === 'delete' || a === 'rollback') return 'danger';
  if (a === 'create') return 'success';
  if (a === 'update') return 'primary';
  if (['publish', 'import', 'restore', 'rename_cascade', 'batch_update', 'action'].includes(a)) return 'warning';
  return 'info';
}
