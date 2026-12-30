import { summarizeRemoved, removedConfirmText } from './publishScope.js';
import { formatJobStats, formatFileStat, formatChangeStat, statCount } from './publishStats.js';

export const REDLINE_STEPS = Object.freeze(['保存草稿', 'diff 二次确认', '发布']);
export const REDLINE_TEXT = REDLINE_STEPS.join(' → ');
export const REDLINE_HINT = '发布红线：' + REDLINE_TEXT + '；必须先保存草稿，再以 POST /api/publish/diff 结果二次确认后发布，本面板只读预演，不提供绕过 diff 的直接发布入口。';

export const FIELD_KINDS = Object.freeze(['numeric', 'text', 'reference', 'drop']);
export const FIELD_KIND_LABELS = Object.freeze({
  numeric: '数值',
  text: '文本',
  reference: '引用',
  drop: '掉落',
});

export const RISK_LEVEL_ORDER = Object.freeze(['high', 'medium', 'low', 'info']);
export const RISK_LEVEL_LABELS = Object.freeze({
  high: '高风险',
  medium: '中风险',
  low: '低风险',
  info: '提示',
  none: '无风险',
});
export const RISK_LEVEL_WEIGHT = Object.freeze({ high: 3, medium: 2, low: 1, info: 0, none: -1 });

export const RISK_CODE_LABELS = Object.freeze({
  fingerprint_drift: '格式指纹漂移',
  fingerprint_legacy: '指纹未回传',
  allow_restore_on: 'allow_restore 写回',
  allow_restore_off: '源文件删除条目不写回',
  blocked_readonly: '只读分类 blocked',
  drop_change: '掉落变更',
  reference_change: '引用变更',
  new_entry: '新增条目',
});

export const FINGERPRINT_STATUS_LABELS = Object.freeze({
  ok: '格式指纹保持（写回原格式）',
  drift: '格式指纹漂移',
  unavailable: '格式指纹不可用',
  legacy: '旧版后端未回传指纹',
});

export function riskTagType(level) {
  if (level === 'high') return 'danger';
  if (level === 'medium') return 'warning';
  if (level === 'low') return 'primary';
  if (level === 'info') return 'info';
  return 'success';
}

export function fpTagType(status) {
  if (status === 'ok') return 'success';
  if (status === 'drift' || status === 'unavailable') return 'danger';
  return 'info';
}

export function kindTagType(kind) {
  if (kind === 'drop') return 'danger';
  if (kind === 'reference') return 'warning';
  if (kind === 'text') return 'info';
  return 'primary';
}

export function refDirectionLabel(direction) {
  if (direction === 'field') return '引用字段';
  if (direction === 'inbound') return '入引用';
  if (direction === 'outbound') return '出引用';
  if (direction === 'prob') return '掉落表引用';
  if (direction === 'text') return '文本引用';
  return String(direction || '引用');
}

export function riskCodeLabel(code) {
  return RISK_CODE_LABELS[code] || String(code || '风险');
}

export function fingerprintStatusLabel(status) {
  return FINGERPRINT_STATUS_LABELS[status] || String(status || '未知');
}

const hasOwn = (obj, key) => !!obj && Object.prototype.hasOwnProperty.call(obj, key);
const isPlainObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

export function formatImpactValue(v, maxLen = 120) {
  if (v === undefined || v === null) return '（空）';
  if (typeof v === 'string') return v.length > maxLen ? v.slice(0, maxLen) + '…' : v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  let s;
  try { s = JSON.stringify(v); } catch { s = undefined; }
  if (s === undefined) s = String(v);
  return s.length > maxLen ? s.slice(0, maxLen) + '…' : s;
}

function isDropField(field, label, category) {
  const f = String(field || '').toLowerCase();
  const l = String(label || '');
  if (f === 'drops' || f.includes('drop')) return true;
  if (String(category || '') === 'original_drop' && f.includes('drop')) return true;
  if (l.includes('掉落')) return true;
  return false;
}

const REF_EXACT_FIELDS = new Set([
  'giver_npc', 'turn_in_npc', 'target_id', 'target_key', 'target_map',
  'stock_template', 'prerequisites', 'objectives', 'rewards',
  'spawn_regions', 'external_links', 'services', 'dialogue_entries',
  'kind', 'kinds', 'pool',
]);

function isReferenceField(field) {
  const f = String(field || '').toLowerCase();
  if (!f) return false;
  if (REF_EXACT_FIELDS.has(f)) return true;
  if (f === 'id' || f === 'ids') return true;
  if (/(^|[._])(id|ids)$/.test(f)) return true;
  if (/(^|[._])(ref|refs|key|keys)$/.test(f)) return true;
  return false;
}

function isNumberLikeValue(v) {
  if (typeof v === 'number') return Number.isFinite(v);
  if (Array.isArray(v)) return v.length > 0 && v.every((x) => typeof x === 'number' && Number.isFinite(x));
  return false;
}

function isEmptyLike(v) {
  return v === null || v === undefined || (Array.isArray(v) && v.length === 0);
}

function isNumericChange(oldVal, newVal) {
  const a = isNumberLikeValue(oldVal);
  const b = isNumberLikeValue(newVal);
  if (a && b) return true;
  if (isEmptyLike(oldVal) && b) return true;
  if (isEmptyLike(newVal) && a) return true;
  return false;
}

export function classifyFieldKind(field, oldVal, newVal, opts = {}) {
  if (isDropField(field, opts.label, opts.category)) return 'drop';
  if (isReferenceField(field)) return 'reference';
  if (isNumericChange(oldVal, newVal)) return 'numeric';
  return 'text';
}

export function classifyField(change, category) {
  const c = change && typeof change === 'object' ? change : {};
  const field = String(c.field || '');
  const label = c.label || field;
  const kind = classifyFieldKind(field, c.old, c.new, { label, category });
  return {
    field,
    label,
    old: c.old,
    new: c.new,
    old_text: formatImpactValue(c.old),
    new_text: formatImpactValue(c.new),
    kind,
    kind_label: FIELD_KIND_LABELS[kind],
  };
}

function describeIndent(indent) {
  const s = String(indent === null || indent === undefined ? '' : indent);
  if (!s) return '无缩进';
  if (s === '\t') return 'TAB';
  if (/^ +$/.test(s)) return s.length + ' 空格';
  return '混合空白';
}

export function fingerprintChips(fp) {
  if (!fp || typeof fp !== 'object') return [];
  return [
    { key: 'indent', label: '缩进', value: describeIndent(fp.indent) },
    { key: 'eol', label: '换行', value: fp.eol === '\r\n' ? 'CRLF' : 'LF' },
    { key: 'trailingNewline', label: '尾换行', value: fp.trailingNewline ? '是' : '否' },
    { key: 'bom', label: 'BOM', value: fp.bom ? '有' : '无' },
  ];
}

function sameFingerprintValues(a, b) {
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  return a.indent === b.indent
    && a.eol === b.eol
    && (a.trailingNewline === true) === (b.trailingNewline === true)
    && (a.bom === true) === (b.bom === true);
}

export function describeFileFingerprint(file, opts = {}) {
  const f = file && typeof file === 'object' ? file : {};
  const expected = f.expected_fingerprint || f.baseline_fingerprint || f.previous_fingerprint
    || (isPlainObject(opts.expectedFingerprints) ? opts.expectedFingerprints[f.path] : null)
    || null;
  if (!hasOwn(f, 'fingerprint')) {
    return {
      status: 'legacy',
      ok: false,
      legacy: true,
      drift: false,
      mismatch: false,
      available: false,
      chips: [],
      text: '',
      reason: '后端未返回该文件指纹（旧版服务进程，重启后显示逐文件真实指纹）',
      expected,
      changed: false,
    };
  }
  const fp = f.fingerprint;
  if (!fp || typeof fp !== 'object') {
    const reason = String(f.fingerprint_reason || '源文件不存在或非文本，未探测到指纹');
    return {
      status: 'unavailable',
      ok: false,
      legacy: false,
      drift: true,
      mismatch: false,
      available: false,
      chips: [],
      text: '',
      reason,
      expected,
      changed: false,
    };
  }
  const chips = fingerprintChips(fp);
  const text = chips.map((c) => c.label + '=' + c.value).join(' · ');
  const explicitDrift = f.fingerprint_drift === true;
  const mismatch = !!expected && !sameFingerprintValues(fp, expected);
  const drift = explicitDrift || mismatch;
  const status = drift ? 'drift' : 'ok';
  return {
    status,
    ok: status === 'ok',
    legacy: false,
    drift,
    mismatch,
    available: true,
    chips,
    text,
    reason: drift ? '格式指纹与预期基线不一致或后端标记漂移，写回可能重排源文件格式' : '',
    expected,
    changed: drift,
    fingerprint: {
      indent: fp.indent,
      eol: fp.eol,
      trailingNewline: fp.trailingNewline === true,
      bom: fp.bom === true,
    },
  };
}

function normalizeBlocked(list) {
  const raw = Array.isArray(list) ? list : [];
  const map = new Map();
  let total = 0;
  for (const b of raw) {
    if (!b || typeof b !== 'object') continue;
    const category = String(b.category || 'unknown');
    if (!map.has(category)) map.set(category, { category, count: 0, reasons: [], items: [] });
    const g = map.get(category);
    const weight = Number(b.count);
    const n = Number.isFinite(weight) && weight > 0 ? weight : 1;
    g.count += n;
    total += n;
    const reasons = Array.isArray(b.reasons) && b.reasons.length ? b.reasons : [String(b.reason || '只读分类，不参与发布写回')];
    for (const r of reasons) {
      const t = String(r || '');
      if (t && !g.reasons.includes(t)) g.reasons.push(t);
    }
    if (Array.isArray(b.items)) {
      for (const it of b.items) {
        if (!it || typeof it !== 'object') continue;
        g.items.push({ asset_id: String(it.asset_id || ''), biz_key: String(it.biz_key || ''), name: String(it.name || '') });
      }
    } else if (b.asset_id || b.biz_key) {
      g.items.push({ asset_id: String(b.asset_id || ''), biz_key: String(b.biz_key || ''), name: String(b.name || '') });
    }
  }
  const grouped = [...map.values()].sort((a, b) => b.count - a.count || a.category.localeCompare(b.category));
  return {
    count: total,
    raw_count: raw.length,
    categories: grouped.map((g) => g.category),
    grouped,
    text: grouped.map((g) => g.category + '（' + g.count + ' 条）：' + g.reasons.join('；')).join('\n'),
  };
}

function normalizeReferencesInput(references) {
  const map = new Map();
  if (!references) return map;
  if (Array.isArray(references)) {
    for (const row of references) {
      if (!row || typeof row !== 'object') continue;
      const id = row.asset_id || row.assetId || row.id;
      if (id) map.set(String(id), row);
    }
    return map;
  }
  if (!isPlainObject(references)) return map;
  const looksLikeSingle = ['in', 'out', 'prob', 'textRefs', 'inbound', 'outbound'].some((k) => Array.isArray(references[k]));
  if (looksLikeSingle) {
    if (references.asset_id) map.set(String(references.asset_id), references);
    return map;
  }
  for (const [id, refs] of Object.entries(references)) {
    if (id && refs && typeof refs === 'object') map.set(String(id), refs);
  }
  return map;
}

function normalizeRelationRow(row, direction, entry) {
  const r = row && typeof row === 'object' ? row : {};
  const pre = direction === 'outbound' ? 'to' : 'from';
  const peer_id = r[pre + '_id'] || r.peer_id || r.id || '';
  const peer_name = r[pre + '_name'] || r.peer_name || r.name || '';
  const peer_biz_key = r[pre + '_biz_key'] || r.peer_biz_key || r.biz_key || '';
  const peer_category = r[pre + '_category'] || r.peer_category || r.category || '';
  const relation = String(r.relation || direction);
  return {
    source: 'relation',
    direction,
    relation,
    asset_id: entry.asset_id,
    category: entry.category,
    biz_key: entry.biz_key,
    name: entry.name,
    file_path: entry.file_path,
    peer_id: String(peer_id),
    peer_name: String(peer_name),
    peer_biz_key: String(peer_biz_key),
    peer_category: String(peer_category),
    label: String(peer_name || peer_biz_key || peer_id || relation),
  };
}

function countMapToPairs(map) {
  return [...map.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

function buildReferences(entries, opts) {
  const refMap = normalizeReferencesInput(opts.references);
  const field_refs = [];
  for (const e of entries) {
    for (const f of e.fields) {
      if (f.kind !== 'reference') continue;
      field_refs.push({
        source: 'field',
        direction: 'field',
        relation: f.field,
        asset_id: e.asset_id,
        category: e.category,
        biz_key: e.biz_key,
        name: e.name,
        file_path: e.file_path,
        field: f.field,
        label: f.label,
        old: f.old,
        new: f.new,
        old_text: f.old_text,
        new_text: f.new_text,
      });
    }
  }
  const items = [];
  let inbound_count = 0;
  let outbound_count = 0;
  let prob_count = 0;
  let text_count = 0;
  const seenAssetIds = new Set();
  for (const e of entries) {
    const id = String(e.asset_id || '');
    if (!id || seenAssetIds.has(id)) continue;
    seenAssetIds.add(id);
    const refs = refMap.get(id);
    if (!refs) continue;
    const inRows = Array.isArray(refs.in) ? refs.in : (Array.isArray(refs.inbound) ? refs.inbound : []);
    for (const row of inRows) {
      inbound_count += 1;
      items.push(normalizeRelationRow(row, 'inbound', e));
    }
    const outRows = Array.isArray(refs.out) ? refs.out : (Array.isArray(refs.outbound) ? refs.outbound : []);
    for (const row of outRows) {
      outbound_count += 1;
      items.push(normalizeRelationRow(row, 'outbound', e));
    }
    const probRows = Array.isArray(refs.prob) ? refs.prob : [];
    for (const row of probRows) {
      prob_count += 1;
      const pr = row && typeof row === 'object' ? row : {};
      const relation = String(pr.table_key || 'prob_entry');
      items.push({
        source: 'prob',
        direction: 'prob',
        relation,
        asset_id: e.asset_id,
        category: e.category,
        biz_key: e.biz_key,
        name: e.name,
        file_path: e.file_path,
        entry_id: String(pr.id || ''),
        weight: pr.weight,
        label: relation,
      });
    }
    const textRows = Array.isArray(refs.textRefs) ? refs.textRefs : (Array.isArray(refs.textual) ? refs.textual : []);
    for (const row of textRows) {
      text_count += 1;
      const tr = row && typeof row === 'object' ? row : {};
      const peer_id = String(tr.id || '');
      const peer_name = String(tr.name || '');
      const peer_biz_key = String(tr.biz_key || '');
      items.push({
        source: 'text',
        direction: 'text',
        relation: 'text_ref',
        asset_id: e.asset_id,
        category: e.category,
        biz_key: e.biz_key,
        name: e.name,
        file_path: e.file_path,
        peer_id,
        peer_name,
        peer_biz_key,
        peer_category: String(tr.category || ''),
        label: String(peer_name || peer_biz_key || peer_id || 'text_ref'),
      });
    }
  }
  const all = [...field_refs, ...items];
  const byRelationMap = new Map();
  const byCategoryMap = new Map();
  for (const it of all) {
    const rel = String(it.relation || 'unknown');
    byRelationMap.set(rel, (byRelationMap.get(rel) || 0) + 1);
    const cat = String(it.peer_category || it.category || 'unknown');
    byCategoryMap.set(cat, (byCategoryMap.get(cat) || 0) + 1);
  }
  return {
    total: all.length,
    field_count: field_refs.length,
    inbound_count,
    outbound_count,
    prob_count,
    text_count,
    relation_count: inbound_count + outbound_count,
    external_available: refMap.size > 0,
    field_refs,
    items: all,
    by_relation: countMapToPairs(byRelationMap),
    by_category: countMapToPairs(byCategoryMap),
    by_source: {
      field: field_refs.length,
      relation: inbound_count + outbound_count,
      prob: prob_count,
      text: text_count,
    },
  };
}

function sortRisks(risks) {
  return [...risks].sort((a, b) => {
    const wa = RISK_LEVEL_WEIGHT[a.level] ?? -1;
    const wb = RISK_LEVEL_WEIGHT[b.level] ?? -1;
    if (wb !== wa) return wb - wa;
    return String(a.code).localeCompare(String(b.code));
  });
}

function highestLevel(risks) {
  let best = 'none';
  for (const r of risks) {
    if ((RISK_LEVEL_WEIGHT[r.level] ?? -1) > (RISK_LEVEL_WEIGHT[best] ?? -1)) best = r.level;
  }
  return best;
}

function buildRisks(parts) {
  const { files, entries, blocked, removed, references, allowRestore } = parts;
  const risks = [];

  const badFpFiles = files.filter((f) => f.fingerprint.status === 'drift' || f.fingerprint.status === 'unavailable');
  if (badFpFiles.length) {
    risks.push({
      code: 'fingerprint_drift',
      kind: 'fingerprint_drift',
      level: 'high',
      requires_confirm: true,
      count: badFpFiles.length,
      title: '格式指纹漂移 / 不可用',
      detail: badFpFiles.map((f) => f.path + '：' + (f.fingerprint.reason || fingerprintStatusLabel(f.fingerprint.status))).join('；'),
      items: badFpFiles.map((f) => ({ path: f.path, status: f.fingerprint.status, reason: f.fingerprint.reason })),
    });
  }
  const legacyFpFiles = files.filter((f) => f.fingerprint.status === 'legacy');
  if (legacyFpFiles.length) {
    risks.push({
      code: 'fingerprint_legacy',
      kind: 'fingerprint_drift',
      level: 'low',
      requires_confirm: false,
      count: legacyFpFiles.length,
      title: '旧版后端未回传格式指纹',
      detail: legacyFpFiles.map((f) => f.path).join('；') + '：无法在 diff 阶段确认格式指纹，写回仍以源文件实际格式为准。',
      items: legacyFpFiles.map((f) => ({ path: f.path })),
    });
  }
  if (removed.count > 0) {
    if (allowRestore) {
      risks.push({
        code: 'allow_restore_on',
        kind: 'allow_restore',
        level: 'high',
        requires_confirm: true,
        count: removed.count,
        title: '源文件中已删除条目将被写回（allow_restore=true）',
        detail: removed.confirm_text + ' 必须二次确认后才会写回源文件。',
        items: removed.items,
      });
    } else {
      risks.push({
        code: 'allow_restore_off',
        kind: 'allow_restore',
        level: 'medium',
        requires_confirm: false,
        count: removed.count,
        title: '源文件中已删除的条目默认不写回（allow_restore=false）',
        detail: removed.count + ' 条条目在源文件中已删除，当前不会写回；如确需恢复，开启 allow_restore 并二次确认后才会写回源文件。',
        items: removed.items,
      });
    }
  }
  if (blocked.count > 0) {
    risks.push({
      code: 'blocked_readonly',
      kind: 'blocked_readonly',
      level: 'medium',
      requires_confirm: false,
      count: blocked.count,
      title: '只读 / 禁止写回分类被拒绝（blocked）',
      detail: blocked.text || '只读分类不参与发布写回。',
      items: blocked.grouped,
    });
  }
  const dropCount = entries.reduce((n, e) => n + e.fields.filter((f) => f.kind === 'drop').length, 0);
  if (dropCount > 0) {
    risks.push({
      code: 'drop_change',
      kind: 'drop_change',
      level: 'medium',
      requires_confirm: false,
      count: dropCount,
      title: '掉落条目变更',
      detail: dropCount + ' 处掉落字段变更，发布后会影响游戏爆率 / 掉落表，请复核 old → new 差异。',
      items: entries.filter((e) => e.has_drop).map((e) => ({ asset_id: e.asset_id, biz_key: e.biz_key, name: e.name })),
    });
  }
  if (references.field_count > 0) {
    risks.push({
      code: 'reference_change',
      kind: 'reference_change',
      level: 'low',
      requires_confirm: false,
      count: references.field_count,
      title: '引用字段变更',
      detail: references.field_count + ' 处引用字段发生变化，受影响引用共 ' + references.total + ' 条（字段级 ' + references.field_count + ' 条）。',
      items: references.field_refs.map((r) => ({ asset_id: r.asset_id, field: r.field, old_text: r.old_text, new_text: r.new_text })),
    });
  }
  const newEntries = entries.filter((e) => e.is_new);
  if (newEntries.length) {
    risks.push({
      code: 'new_entry',
      kind: 'new_entry',
      level: 'info',
      requires_confirm: false,
      count: newEntries.length,
      title: '新增条目',
      detail: newEntries.length + ' 条新增条目将写入源文件。',
      items: newEntries.map((e) => ({ asset_id: e.asset_id, biz_key: e.biz_key, name: e.name })),
    });
  }
  return sortRisks(risks);
}

function levelOfRiskCodes(codes) {
  const weights = codes.map((c) => {
    if (c === 'fingerprint_drift') return 3;
    if (c === 'allow_restore_on') return 3;
    if (c === 'allow_restore_off' || c === 'blocked_readonly' || c === 'drop_change') return 2;
    if (c === 'reference_change' || c === 'fingerprint_legacy') return 1;
    return 0;
  });
  const max = weights.length ? Math.max(...weights) : -1;
  if (max >= 3) return 'high';
  if (max === 2) return 'medium';
  if (max === 1) return 'low';
  if (max === 0) return 'info';
  return 'none';
}

export function buildPublishImpact(diff, opts = {}) {
  const d = diff && typeof diff === 'object' ? diff : {};
  const allowRestore = opts.allowRestore === true || opts.allow_restore === true;
  const rawFiles = Array.isArray(d.files) ? d.files : [];
  const entries = [];
  const files = rawFiles.map((file) => {
    const f = file && typeof file === 'object' ? file : {};
    const fp = describeFileFingerprint(f, opts);
    const fileEntries = [];
    for (const ch of (Array.isArray(f.changes) ? f.changes : [])) {
      if (!ch || typeof ch !== 'object') continue;
      const fields = (Array.isArray(ch.changes) ? ch.changes : [])
        .filter((x) => x && typeof x === 'object')
        .map((x) => classifyField(x, ch.category));
      const kind_counts = { numeric: 0, text: 0, reference: 0, drop: 0 };
      for (const fld of fields) kind_counts[fld.kind] += 1;
      const entryRisks = [];
      if (ch.is_new === true) entryRisks.push('new_entry');
      if (fields.some((x) => x.kind === 'reference')) entryRisks.push('reference_change');
      if (fields.some((x) => x.kind === 'drop')) entryRisks.push('drop_change');
      const entry = {
        file_path: String(f.path || ''),
        asset_id: String(ch.asset_id || ''),
        category: String(ch.category || ''),
        biz_key: String(ch.biz_key || ''),
        name: String(ch.name || ch.biz_key || ch.asset_id || ''),
        is_new: ch.is_new === true,
        fields,
        field_count: fields.length,
        kind_counts,
        has_reference: fields.some((x) => x.kind === 'reference'),
        has_drop: fields.some((x) => x.kind === 'drop'),
        risks: entryRisks,
        risk_codes: entryRisks,
        risk_level: levelOfRiskCodes(entryRisks),
        risk_level_label: RISK_LEVEL_LABELS[levelOfRiskCodes(entryRisks)],
      };
      entries.push(entry);
      fileEntries.push(entry);
    }
    const kind_counts = { numeric: 0, text: 0, reference: 0, drop: 0 };
    for (const e of fileEntries) {
      for (const k of FIELD_KINDS) kind_counts[k] += e.kind_counts[k];
    }
    const fileRisks = [];
    if (fp.status === 'drift' || fp.status === 'unavailable') fileRisks.push('fingerprint_drift');
    if (fp.status === 'legacy') fileRisks.push('fingerprint_legacy');
    if (kind_counts.reference > 0) fileRisks.push('reference_change');
    if (kind_counts.drop > 0) fileRisks.push('drop_change');
    if (fileEntries.some((e) => e.is_new)) fileRisks.push('new_entry');
    return {
      path: String(f.path || ''),
      asset_count: fileEntries.length,
      field_count: fileEntries.reduce((n, e) => n + e.field_count, 0),
      kind_counts,
      fingerprint: fp,
      entries: fileEntries,
      risk_codes: fileRisks,
      risk_level: levelOfRiskCodes(fileRisks),
      risk_level_label: RISK_LEVEL_LABELS[levelOfRiskCodes(fileRisks)],
    };
  });

  const removedBase = summarizeRemoved(d.removed_in_source);
  const removed = {
    ...removedBase,
    allow_restore: allowRestore,
    confirm_text: removedBase.count ? removedConfirmText(removedBase) : '',
    requires_confirm: allowRestore && removedBase.count > 0,
    hint: removedBase.count
      ? (allowRestore
        ? 'allow_restore 已开启：发布时会把源文件中已删除的条目写回源文件，需在发布确认框二次确认。'
        : '默认不写回源文件；如确需恢复，开启 allow_restore 并在发布确认框二次确认。')
      : '',
  };
  const blocked = normalizeBlocked(d.blocked);
  const references = buildReferences(entries, opts);
  const risks = buildRisks({ files, entries, blocked, removed, references, allowRestore });
  const riskLevel = highestLevel(risks);

  const totalsKinds = { numeric: 0, text: 0, reference: 0, drop: 0 };
  for (const e of entries) for (const k of FIELD_KINDS) totalsKinds[k] += e.kind_counts[k];
  const fieldChanges = entries.reduce((n, e) => n + e.field_count, 0);
  const totals = {
    files: files.length,
    assets: entries.length,
    field_changes: fieldChanges,
    kinds: totalsKinds,
    blocked: blocked.count,
    removed_in_source: removed.count,
    references_affected: references.total,
    risks: risks.length,
    diff_total_changes: statCount(d.total_changes),
    diff_total_assets: statCount(d.total_assets),
  };

  const fields = entries.flatMap((e) => e.fields.map((fld) => ({
    ...fld,
    file_path: e.file_path,
    asset_id: e.asset_id,
    category: e.category,
    biz_key: e.biz_key,
    name: e.name,
    is_new: e.is_new,
  })));

  const filesLabel = formatFileStat(totals.files);
  const changeLabel = formatChangeStat(fieldChanges);
  const stats_text = formatJobStats({ files: totals.files, assets: totals.assets, changes: fieldChanges });

  return {
    ok: true,
    redline: {
      steps: REDLINE_STEPS,
      text: REDLINE_TEXT,
      hint: REDLINE_HINT,
      enforced: true,
      direct_publish: false,
    },
    totals,
    stats_text,
    summary_text: filesLabel + ' / ' + totals.assets + ' 资产 / ' + changeLabel,
    files,
    entries,
    fields,
    references,
    blocked,
    removed,
    risks,
    risk_level: riskLevel,
    risk_level_label: RISK_LEVEL_LABELS[riskLevel],
  };
}

export function filterFiles(files, filters = {}) {
  const list = Array.isArray(files) ? files : [];
  const level = filters.level || 'all';
  const q = String(filters.q || '').trim().toLowerCase();
  return list.filter((f) => {
    if (level !== 'all' && f.risk_level !== level) return false;
    if (!q) return true;
    const hay = [f.path, ...(f.entries || []).flatMap((e) => [e.name, e.biz_key, e.asset_id, e.category, ...(e.fields || []).map((x) => x.field + ' ' + x.label + ' ' + x.old_text + ' ' + x.new_text)])]
      .join(' ').toLowerCase();
    return hay.includes(q);
  });
}

export function filterEntries(entries, filters = {}) {
  const list = Array.isArray(entries) ? entries : [];
  const level = filters.level || 'all';
  const kind = filters.kind || 'all';
  const q = String(filters.q || '').trim().toLowerCase();
  return list.filter((e) => {
    if (level !== 'all' && e.risk_level !== level) return false;
    if (kind !== 'all' && !(e.fields || []).some((f) => f.kind === kind)) return false;
    if (!q) return true;
    const hay = [e.name, e.biz_key, e.asset_id, e.category, e.file_path, ...(e.fields || []).map((f) => f.field + ' ' + f.label + ' ' + f.old_text + ' ' + f.new_text)]
      .join(' ').toLowerCase();
    return hay.includes(q);
  });
}

export function filterReferenceItems(items, filters = {}) {
  const list = Array.isArray(items) ? items : [];
  const direction = filters.direction || filters.source || 'all';
  const q = String(filters.q || '').trim().toLowerCase();
  return list.filter((it) => {
    if (direction !== 'all' && it.direction !== direction && it.source !== direction) return false;
    if (!q) return true;
    const hay = [it.asset_id, it.biz_key, it.name, it.category, it.field, it.label, it.relation, it.peer_id, it.peer_name, it.peer_biz_key, it.peer_category, it.old_text, it.new_text]
      .filter(Boolean).join(' ').toLowerCase();
    return hay.includes(q);
  });
}

export function filterRisks(risks, level = 'all') {
  const list = Array.isArray(risks) ? risks : [];
  if (!level || level === 'all') return list;
  return list.filter((r) => r.level === level);
}
