// dropImpact.js — 怪物掉落链路与爆率影响评估纯函数（不依赖 Vue / DOM / 网络）
// 供 OriginalDropList.vue / DropList.vue 与 tests/drop_impact.test.mjs 共用。
//
// 口径（AGENTS.md 自定义约束三 + 游戏侧 g_monster_rewards.gd / g_drop_rate_stats.gd）：
// 1. 双路径不得混算：
//    - 原版怪逐怪掉落走 resources/data/original/monsters.json（按 monster_id#drop_set 分组，14754 条 / 407 组）；
//    - 公共表 resources/data/drops/drops.json 只服务「未映射原版 ID 的 Demo kind」（376 个 kind 已映射原版 ID，走逐怪掉落）。
//    评估爆率改动必须区分这两条路径。
// 2. 逐怪掉落的 chance 是「分母」不是百分比：游戏侧 threshold = floor(RANDOM_MAX / chance)，
//    单行命中概率 = (threshold + 1) / RANDOM_MAX ≈ 1/chance（倍率 1.0 口径）；各行独立判定，
//    所以组内 Σp 是「期望命中条数」，>1 并不等于配置错误；「至少掉 1 件」= 1 - Π(1 - p)。
// 3. 公共表 probability = weight / Σweight（整池归一，与后端 prob.js entryProb 同口径）。
// 4. 物品 → 道具台账：命中返回台账里的 name / asset_id；缺关联显式 exists:false（未找到），绝不伪造道具名。
// 5. 这里只做只读计算：不改任何行、不发请求、不写文件。

export const RANDOM_MAX = 2147483647;

// 双路径元数据（组件顶部标注 + 测试断言共用同一份文案）
export const DROP_PATHS = {
  original: {
    id: 'original',
    file: 'resources/data/original/monsters.json',
    label: '逐怪掉落（original/monsters.json）',
    group_key: 'monster_id#drop_set',
    note: '原版怪物逐怪 DropInfo：按 monster_id#drop_set 分组（实测 14754 条 / 407 组），是原版怪掉落与怪物数值的唯一数据源。',
  },
  demo: {
    id: 'demo',
    file: 'resources/data/drops/drops.json',
    label: '公共掉落表（drops/drops.json）',
    group_key: 'table_key（11 表 / 134 条；AB-052 合并重复后 133 条）',
    note: '公共表只服务未映射原版 ID 的 Demo kind（376 个 kind 已映射原版 ID → 走 original/monsters.json 逐怪掉落）；probability = weight / Σweight（整池归一）。',
  },
};

export const ISSUE_SHORT = {
  chance_invalid: '几率≤0',
  chance_non_integer: '几率非整数',
  amount_invalid: '数量≤0',
  amount_non_integer: '数量非整数',
  item_missing: '未找到',
  disabled: '停用',
  weight_invalid: '权重≤0',
  qty_invalid: '数量非整数',
  qty_range: '区间倒置',
};

export const PATH_WARNING = '评估爆率改动必须区分两条路径：原版怪走 original/monsters.json 逐怪掉落，公共表 drops/drops.json 只服务未映射原版 ID 的 Demo kind；两条路径的掉率不得混算。';

export const CHANCE_NOTE = 'chance 是分母不是百分比：命中概率 = (floor(2147483647 / chance) + 1) / 2147483647 ≈ 1/chance（倍率 1.0 口径）；各行独立判定，组内 Σ 概率是期望命中条数。';

export const ISSUE_TEXT = {
  chance_invalid: '几率值 ≤ 0 或非数字：该行永不掉落（chance 是分母，须 ≥ 1）',
  chance_non_integer: '几率值不是整数（游戏侧按 int 截断）',
  amount_invalid: '数量 ≤ 0 或非数字：游戏侧按 1 件处理，建议确认',
  amount_non_integer: '数量不是整数',
  item_missing: '未找到道具台账条目',
  disabled: '已停用（不参与掉落）',
  weight_invalid: '权重 ≤ 0 或非数字（不参与整池归一）',
  qty_invalid: '数量不是 ≥ 1 的整数',
  qty_range: '数量区间异常：min_qty > max_qty',
};

const round6 = (n) => Math.round((Number(n) || 0) * 1e6) / 1e6;
const round4 = (n) => Math.round((Number(n) || 0) * 1e4) / 1e4;
const norm = (v) => (v === undefined || v === null ? '' : String(v));

// 单行命中概率（镜像游戏侧 g_monster_rewards.gd::_normal_drop_threshold + g_drop_rate_stats.gd::expected_probability）
// chance 是分母：chance=1 → 100%，chance=100 → ≈1%，chance=10000000 → ≈0.00001%。
export function expectedProbability(chance, multiplier = 1) {
  const c = Number(chance);
  const m = Number(multiplier);
  if (!Number.isFinite(c) || c <= 0) return 0;
  if (!Number.isFinite(m) || m <= 0) return 0;
  let threshold;
  if (m === 1) threshold = Math.floor(RANDOM_MAX / c);
  else if (m >= c) threshold = RANDOM_MAX - 1;
  else threshold = Math.min(RANDOM_MAX - 1, Math.floor((RANDOM_MAX / c) * m));
  return Math.min(1, (threshold + 1) / RANDOM_MAX);
}

// 概率 → 文本（极小概率不显示成 0.00% 造成「没配」的误解）
export function formatPercent(p) {
  const v = Number(p);
  if (!Number.isFinite(v) || v <= 0) return '0%';
  const pct = v * 100;
  if (pct >= 1) return pct.toFixed(2) + '%';
  if (pct >= 0.01) return pct.toFixed(3) + '%';
  if (pct >= 0.0001) return pct.toFixed(5) + '%';
  return '<0.0001%';
}

// 带符号的差值文本（如 +0.25 / -0.10）
export function formatDelta(n, digits = 4) {
  const v = Number(n);
  if (!Number.isFinite(v) || v === 0) return '0';
  const s = Math.abs(v).toFixed(digits);
  return (v > 0 ? '+' : '-') + s;
}

// ── 物品 → 道具台账 ──

// 把 /api/assets?category=original_item 与 ?category=item 的列表行整理成查表索引
export function buildItemIndex(originalItems, items) {
  const index = { original: {}, item: {} };
  for (const a of Array.isArray(originalItems) ? originalItems : []) {
    if (!a || a.biz_key === undefined || a.biz_key === null) continue;
    index.original[String(a.biz_key)] = { id: a.id || '', name: a.name || '', biz_key: String(a.biz_key) };
  }
  for (const a of Array.isArray(items) ? items : []) {
    if (!a || a.biz_key === undefined || a.biz_key === null) continue;
    index.item[String(a.biz_key)] = { id: a.id || '', name: a.name || '', biz_key: String(a.biz_key) };
  }
  return index;
}

// 单行物品 → 台账关联。命中：{ exists:true, category, biz_key, asset_id, name }；缺关联：{ exists:false, reason }（不伪造名字）
// index 传 null/undefined 表示索引尚未加载：返回 unknown:true（不把全部道具误报成未找到）
export function resolveItemLink(row, index) {
  const r = row && typeof row === 'object' ? row : {};
  const original = (index && index.original) || {};
  const items = (index && index.item) || {};
  const cat = String(r.target_category || '');
  const itemId = String(r.item_id !== undefined && r.item_id !== null ? r.item_id : (r.target_key !== undefined && r.target_key !== null ? r.target_key : '')).trim();
  if (!index || typeof index !== 'object') {
    return { exists: false, unknown: true, category: '', biz_key: itemId, asset_id: '', name: '', reason: '道具台账索引未加载' };
  }

  if (cat === 'original_item' || /^original_\d+$/.test(itemId)) {
    const m = /^original_(\d+)$/.exec(itemId);
    const key = cat === 'original_item' && !m ? itemId.replace(/^original_/, '') : (m ? m[1] : itemId);
    const hit = original[key];
    if (hit) return { exists: true, category: 'original_item', biz_key: key, asset_id: hit.id, name: hit.name, reason: '' };
    return { exists: false, category: 'original_item', biz_key: key, asset_id: '', name: '', reason: `未找到原版道具 #${key}` };
  }
  const hit = items[itemId];
  if (hit) return { exists: true, category: 'item', biz_key: itemId, asset_id: hit.id, name: hit.name, reason: '' };
  if (!itemId) return { exists: false, category: 'item', biz_key: '', asset_id: '', name: '', reason: '未找到道具台账条目（item_id 为空）' };
  return { exists: false, category: 'item', biz_key: itemId, asset_id: '', name: '', reason: '未找到道具台账条目（非 original_* 且不在 item 台账，可能是货币或未入库的 Demo 道具）' };
}

// ── 逐怪掉落（original/monsters.json 的 drops 行）──

export function describeOriginalRow(raw, index, itemIndex) {
  const r = raw && typeof raw === 'object' ? raw : {};
  // 游戏侧 `bool(row.get("enabled", false))`：缺省视为未启用
  const enabled = r.enabled === true;
  const chance = Number(r.chance);
  const amount = Number(r.amount);
  const prob = enabled && Number.isFinite(chance) && chance > 0 ? expectedProbability(chance) : 0;
  const link = resolveItemLink(r, itemIndex);
  const issues = [];
  if (!Number.isFinite(chance) || chance <= 0) issues.push('chance_invalid');
  else if (!Number.isInteger(chance)) issues.push('chance_non_integer');
  if (!Number.isFinite(amount) || amount <= 0) issues.push('amount_invalid');
  else if (!Number.isInteger(amount)) issues.push('amount_non_integer');
  if (!link.exists && !link.unknown) issues.push('item_missing');
  if (!enabled) issues.push('disabled');
  return {
    index: typeof index === 'number' ? index : 0,
    drop_index: r.drop_index === undefined ? null : r.drop_index,
    item_id: String(r.item_id === undefined || r.item_id === null ? '' : r.item_id),
    original_item_id: r.original_item_id === undefined ? null : r.original_item_id,
    drop_set: r.drop_set === undefined ? null : r.drop_set,
    chance: r.chance === undefined ? null : r.chance,
    amount: r.amount === undefined ? null : r.amount,
    enabled,
    part_only: r.part_only === true,
    prob: round6(prob),
    prob_text: formatPercent(prob),
    link,
    issues,
  };
}

function findDuplicates(rows, key) {
  const map = new Map();
  for (const r of rows) {
    const k = norm(r[key]);
    if (!k) continue;
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(r);
  }
  const out = [];
  for (const [k, list] of map) {
    if (list.length < 2) continue;
    out.push({
      item_id: k,
      count: list.length,
      enabled_count: list.filter((x) => x.enabled !== false).length,
      indexes: list.map((x) => x.index),
      link: list[0].link,
    });
  }
  return out;
}

// 组内健康度（逐怪掉落）：几率合计（期望命中条数）、至少掉 1 件概率、重复道具、数量/几率异常、启用占比、缺关联
export function analyzeOriginalGroup(rows, itemIndex) {
  const list = Array.isArray(rows) ? rows : [];
  const items = list.map((raw, i) => describeOriginalRow(raw, i, itemIndex));
  const total = items.length;
  const enabled = items.filter((it) => it.enabled);
  const active = enabled.filter((it) => it.prob > 0);
  const probSum = round6(active.reduce((s, it) => s + it.prob, 0));
  const anyDrop = round6(1 - active.reduce((s, it) => s * (1 - it.prob), 1));
  const duplicates = findDuplicates(items, 'item_id');
  const amountAnomalies = items.filter((it) => it.issues.includes('amount_invalid') || it.issues.includes('amount_non_integer'))
    .map((it) => ({ index: it.index, drop_index: it.drop_index, item_id: it.item_id, amount: it.amount, reason: ISSUE_TEXT[it.issues.includes('amount_invalid') ? 'amount_invalid' : 'amount_non_integer'] }));
  const chanceAnomalies = items.filter((it) => it.issues.includes('chance_invalid') || it.issues.includes('chance_non_integer'))
    .map((it) => ({ index: it.index, drop_index: it.drop_index, item_id: it.item_id, chance: it.chance, reason: ISSUE_TEXT[it.issues.includes('chance_invalid') ? 'chance_invalid' : 'chance_non_integer'] }));
  const missingItems = items.filter((it) => !it.link.exists && !it.link.unknown)
    .map((it) => ({ index: it.index, drop_index: it.drop_index, item_id: it.item_id, reason: it.link.reason }));
  const issueCount = duplicates.length + amountAnomalies.length + chanceAnomalies.length + missingItems.length;
  const sorted = items.slice().sort((a, b) => (b.prob - a.prob) || (a.index - b.index));
  return {
    total,
    enabled_count: enabled.length,
    disabled_count: total - enabled.length,
    enabled_ratio: total ? round4(enabled.length / total) : 0,
    prob_sum: probSum,
    any_drop_prob: anyDrop,
    any_drop_text: formatPercent(anyDrop),
    rows: items,
    sorted,
    duplicates,
    amount_anomalies: amountAnomalies,
    chance_anomalies: chanceAnomalies,
    missing_items: missingItems,
    issue_count: issueCount,
    ok: issueCount === 0,
  };
}

// 行身份：优先 drop_index（全局唯一），无 drop_index 时退化为位置
export function rowKey(row, index) {
  const r = row && typeof row === 'object' ? row : {};
  if (r.drop_index !== undefined && r.drop_index !== null && r.drop_index !== '') return 'di:' + String(r.drop_index);
  return 'ix:' + String(index);
}

const ROW_FIELDS = ['item_id', 'chance', 'amount', 'enabled', 'part_only', 'drop_set'];

// 保存前 vs 保存后（只读预演）：几率合计变化、至少掉 1 件概率变化、新增/删除/修改条目、受影响物品
export function previewChange(beforeRows, afterRows, itemIndex) {
  const beforeList = Array.isArray(beforeRows) ? beforeRows : [];
  const afterList = Array.isArray(afterRows) ? afterRows : [];
  const before = analyzeOriginalGroup(beforeList, itemIndex);
  const after = analyzeOriginalGroup(afterList, itemIndex);
  const bMap = new Map();
  for (const it of before.rows) bMap.set(rowKey(beforeList[it.index], it.index), it);
  const aMap = new Map();
  for (const it of after.rows) aMap.set(rowKey(afterList[it.index], it.index), it);

  const added = [];
  const removed = [];
  const changed = [];
  for (const [k, a] of aMap) {
    if (bMap.has(k)) continue;
    added.push({ key: k, index: a.index, drop_index: a.drop_index, item_id: a.item_id, amount: a.amount, chance: a.chance, enabled: a.enabled, prob: a.prob, prob_text: a.prob_text, link: a.link });
  }
  for (const [k, b] of bMap) {
    if (!aMap.has(k)) {
      removed.push({ key: k, index: b.index, drop_index: b.drop_index, item_id: b.item_id, amount: b.amount, chance: b.chance, enabled: b.enabled, prob: b.prob, prob_text: b.prob_text, link: b.link });
      continue;
    }
    const a = aMap.get(k);
    const fields = [];
    for (const f of ROW_FIELDS) {
      if (norm(b[f]) !== norm(a[f])) fields.push({ field: f, before: b[f], after: a[f] });
    }
    if (fields.length) {
      changed.push({
        key: k, index: a.index, drop_index: a.drop_index, item_id: a.item_id, link: a.link,
        fields, prob_before: b.prob, prob_after: a.prob,
        prob_text_before: b.prob_text, prob_text_after: a.prob_text,
        prob_delta: round6(a.prob - b.prob),
      });
    }
  }

  const affected = new Map();
  const touch = (it, action) => {
    const key = it.item_id || '(空 item_id)';
    if (!affected.has(key)) affected.set(key, { item_id: key, link: it.link, actions: [] });
    const e = affected.get(key);
    if (!e.actions.includes(action)) e.actions.push(action);
  };
  for (const x of added) touch(x, '新增');
  for (const x of removed) touch(x, '删除');
  for (const x of changed) touch(x, x.prob_before !== x.prob_after ? '几率变化' : '修改');

  const changedCount = added.length + removed.length + changed.length;
  return {
    before: { total: before.total, enabled_count: before.enabled_count, prob_sum: before.prob_sum, any_drop_prob: before.any_drop_prob, issue_count: before.issue_count },
    after: { total: after.total, enabled_count: after.enabled_count, prob_sum: after.prob_sum, any_drop_prob: after.any_drop_prob, issue_count: after.issue_count },
    prob_sum_delta: round6(after.prob_sum - before.prob_sum),
    any_drop_delta: round6(after.any_drop_prob - before.any_drop_prob),
    added,
    removed,
    changed,
    affected_items: Array.from(affected.values()),
    after_summary: after,
    changed_count: changedCount,
    dirty: changedCount > 0,
  };
}

// ── 公共掉落表（drops/drops.json → prob_table / prob_entry）──

export function describePublicRow(entry, index, itemIndex, rollCount = 1) {
  const e = entry && typeof entry === 'object' ? entry : {};
  const weight = Number(e.weight);
  const prob = round6(Number(e.probability) || 0);
  const link = resolveItemLink({ item_id: e.target_key, target_category: e.target_category || 'item' }, itemIndex);
  const min = Number(e.min_qty);
  const max = Number(e.max_qty);
  const issues = [];
  if (!Number.isFinite(weight) || weight <= 0) issues.push('weight_invalid');
  if (!Number.isInteger(min) || !Number.isInteger(max) || min < 1) issues.push('qty_invalid');
  if (Number.isFinite(min) && Number.isFinite(max) && min > max) issues.push('qty_range');
  if (!link.exists && !link.unknown) issues.push('item_missing');
  return {
    index: typeof index === 'number' ? index : 0,
    id: e.id || '',
    target_key: String(e.target_key === undefined || e.target_key === null ? '' : e.target_key),
    target_category: e.target_category || 'item',
    weight: e.weight === undefined ? null : e.weight,
    min_qty: e.min_qty === undefined ? null : e.min_qty,
    max_qty: e.max_qty === undefined ? null : e.max_qty,
    cond: e.cond || {},
    prob,
    prob_text: formatPercent(prob),
    expected: round4(prob * (Number(rollCount) > 0 ? Number(rollCount) : 1)),
    link,
    issues,
  };
}

// 公共表健康度：概率合计（每掷应为 1）、期望掉落件数（× roll_count）、重复物品、数量区间异常、缺关联
export function analyzePublicTable(table, itemIndex) {
  const t = table && typeof table === 'object' ? table : {};
  const entries = Array.isArray(t.entries) ? t.entries : [];
  const rollCount = Number(t.roll_count) > 0 ? Number(t.roll_count) : 1;
  const rows = entries.map((e, i) => describePublicRow(e, i, itemIndex, rollCount));
  const probSum = round6(rows.reduce((s, r) => s + r.prob, 0));
  const perRollAny = round6(1 - rows.reduce((s, r) => s * (1 - r.prob), 1));
  const anyDrop = round6(1 - Math.pow(1 - perRollAny, rollCount));
  const weightSum = round4(rows.reduce((s, r) => s + (Number(r.weight) || 0), 0));
  const duplicates = findDuplicates(rows.map((r) => ({ ...r, item_id: r.target_key })), 'item_id');
  const qtyAnomalies = rows.filter((r) => r.issues.includes('qty_invalid') || r.issues.includes('qty_range'))
    .map((r) => ({ index: r.index, target_key: r.target_key, min_qty: r.min_qty, max_qty: r.max_qty, reason: r.issues.includes('qty_range') ? ISSUE_TEXT.qty_range : ISSUE_TEXT.qty_invalid }));
  const weightAnomalies = rows.filter((r) => r.issues.includes('weight_invalid'))
    .map((r) => ({ index: r.index, target_key: r.target_key, weight: r.weight, reason: ISSUE_TEXT.weight_invalid }));
  const missingItems = rows.filter((r) => !r.link.exists && !r.link.unknown)
    .map((r) => ({ index: r.index, target_key: r.target_key, reason: r.link.reason }));
  const issueCount = duplicates.length + qtyAnomalies.length + weightAnomalies.length + missingItems.length;
  const sorted = rows.slice().sort((a, b) => (b.prob - a.prob) || (a.index - b.index));
  return {
    table_key: String(t.table_key || ''),
    roll_count: rollCount,
    total: rows.length,
    weight_sum: weightSum,
    prob_sum: probSum,
    expected_drops: round4(probSum * rollCount),
    any_drop_prob: anyDrop,
    any_drop_text: formatPercent(anyDrop),
    rows,
    sorted,
    duplicates,
    qty_anomalies: qtyAnomalies,
    weight_anomalies: weightAnomalies,
    missing_items: missingItems,
    issue_count: issueCount,
    ok: issueCount === 0,
  };
}

// 公共表新增/修改草稿的前置校验（与后端 routes/prob.js 的 POST/PUT 校验同口径，仅前端提示用）
export function validatePublicDraft(draft) {
  const d = draft && typeof draft === 'object' ? draft : {};
  const errs = [];
  const weight = Number(d.weight);
  if (!Number.isFinite(weight) || !(weight > 0)) errs.push({ field: 'weight', message: '权重必须 > 0' });
  const min = Number(d.min_qty);
  const max = Number(d.max_qty);
  if (!Number.isInteger(min) || !Number.isInteger(max) || min < 1 || min > max) {
    errs.push({ field: 'min_qty', message: '数量需为整数且 1 ≤ min ≤ max' });
  }
  return errs;
}

// 公共表保存前 vs 保存后（只读预演）：整池重新归一（weight / Σweight，6 位小数，与后端 entryProb 同口径）
export function previewPublicChange(table, draft, itemIndex) {
  const t = table && typeof table === 'object' ? table : {};
  const entries = Array.isArray(t.entries) ? t.entries : [];
  const before = analyzePublicTable(t, itemIndex);
  const d = draft && typeof draft === 'object' ? draft : {};
  const errors = validatePublicDraft(d);
  const next = entries.map((e) => ({ ...e }));
  let mode = 'none';
  let targetIndex = -1;
  if (d.id) {
    targetIndex = next.findIndex((e) => String(e.id) === String(d.id));
    if (targetIndex >= 0) {
      mode = 'edit';
      next[targetIndex] = { ...next[targetIndex], weight: Number(d.weight), min_qty: Number(d.min_qty), max_qty: Number(d.max_qty) };
    }
  } else if (d.target_key) {
    mode = 'add';
    next.push({ id: '__draft__', target_key: String(d.target_key), target_category: 'item', weight: Number(d.weight), min_qty: Number(d.min_qty), max_qty: Number(d.max_qty), cond: {} });
    targetIndex = next.length - 1;
  }
  const weightSum = next.reduce((s, e) => s + (Number(e.weight) || 0), 0);
  const denom = weightSum > 0 ? weightSum : 1;
  for (const e of next) e.probability = Number(((Number(e.weight) || 0) / denom).toFixed(6));
  const after = analyzePublicTable({ ...t, entries: next }, itemIndex);
  const rowBefore = mode === 'edit' && targetIndex >= 0 ? (before.rows.find((r) => String(r.id) === String(d.id)) || null) : null;
  const rowAfter = targetIndex >= 0 ? after.rows[targetIndex] : null;
  const pick = (r) => (r ? { target_key: r.target_key, weight: r.weight, min_qty: r.min_qty, max_qty: r.max_qty, prob: r.prob, prob_text: r.prob_text, link: r.link } : null);
  let dirty = false;
  if (mode === 'add') dirty = true;
  if (mode === 'edit' && rowBefore && rowAfter) {
    dirty = norm(rowBefore.weight) !== norm(rowAfter.weight) || norm(rowBefore.min_qty) !== norm(rowAfter.min_qty) || norm(rowBefore.max_qty) !== norm(rowAfter.max_qty);
  }
  return {
    mode,
    valid: errors.length === 0,
    errors,
    before: { total: before.total, weight_sum: before.weight_sum, prob_sum: before.prob_sum, expected_drops: before.expected_drops, any_drop_prob: before.any_drop_prob },
    after: { total: after.total, weight_sum: after.weight_sum, prob_sum: after.prob_sum, expected_drops: after.expected_drops, any_drop_prob: after.any_drop_prob },
    row_before: pick(rowBefore),
    row_after: pick(rowAfter),
    weight_sum_delta: round4(after.weight_sum - before.weight_sum),
    affected_items: mode === 'none' ? [] : [{
      item_id: (rowAfter && rowAfter.target_key) || String(d.target_key || ''),
      link: (rowAfter && rowAfter.link) || resolveItemLink({ item_id: d.target_key, target_category: 'item' }, itemIndex),
      action: mode === 'add' ? '新增' : '修改',
    }],
    after_summary: after,
    dirty,
  };
}
