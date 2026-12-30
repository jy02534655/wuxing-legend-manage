// projectDiff.js — 跨项目差异归类与导出纯函数（不依赖 Vue / DOM，可被 Node 直接 import 做单测）
//
// 口径（AB-PLAN-97 / AB-REQ-101 / A203，与 missingFilter.js 同口径）：
// 1. 主键对齐：以 biz_key 为主键（与后端 compare 一致；entry_hash 亦为条目粒度哈希，二者同粒度）；
// 2. 字段级差异：data 对象按字段 diff，added / removed / changed 三类（old→new 展示值截断）；
// 3. 缺失/冲突统计：only_from（目标缺失=迁移候选）、only_to（源缺失=多余）、changed（字段不一致）；
// 4. 迁移候选清单：only_from + changed（去重 biz_key），供「把源资产迁移到目标」预选；
// 5. 导出口径与 mediaCoverage.js 一致：CSV 用 BOM + CRLF + RFC4180 转义，JSON 用紧凑数组。
// 不臆造差异原因：本模块只做归类与展示，不改写任何源数据。

// 与 mediaCoverage.js 完全一致的 CSV 转义口径（BOM + CRLF + RFC4180）
export function csvEscape(v) {
  const s = v === undefined || v === null ? '' : String(v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

const MAX_VALUE_DISPLAY = 400;

function displayValue(v) {
  if (v === undefined || v === null) return '';
  let s = typeof v === 'string' ? v : JSON.stringify(v);
  if (s === undefined) s = '';
  s = String(s);
  if (s.length > MAX_VALUE_DISPLAY) s = s.slice(0, MAX_VALUE_DISPLAY) + '…';
  return s;
}

// 字段级差异：返回 [{ field, change, old, new }]（added / removed / changed）
export function diffFields(oldObj, newObj) {
  const out = [];
  const ok = oldObj && typeof oldObj === 'object' ? oldObj : {};
  const nk = newObj && typeof newObj === 'object' ? newObj : {};
  const keys = new Set([...Object.keys(ok), ...Object.keys(nk)]);
  for (const k of keys) {
    const inOld = Object.prototype.hasOwnProperty.call(ok, k);
    const inNew = Object.prototype.hasOwnProperty.call(nk, k);
    if (inOld && !inNew) out.push({ field: k, change: 'removed', old: displayValue(ok[k]), new: '' });
    else if (!inOld && inNew) out.push({ field: k, change: 'added', old: '', new: displayValue(nk[k]) });
    else if (JSON.stringify(ok[k]) !== JSON.stringify(nk[k])) {
      out.push({ field: k, change: 'changed', old: displayValue(ok[k]), new: displayValue(nk[k]) });
    }
  }
  out.sort((a, b) => String(a.field).localeCompare(String(b.field)));
  return out;
}

// 主键对齐 + 分类汇总：把后端 /compare 返回的 categories 结构规整为统一视图
export function alignCategories(compareData) {
  const cats = Array.isArray(compareData && compareData.categories) ? compareData.categories : [];
  return cats.map((c) => {
    const changedKeys = new Set((c.changed || []).map((x) => x.biz_key));
    const onlyFromKeys = new Set((c.only_from || []).map((x) => x.biz_key));
    const onlyToKeys = new Set((c.only_to || []).map((x) => x.biz_key));
    // 迁移候选 = 目标缺失(only_from) + 字段不一致(changed)
    const migrateKeys = [...new Set([...onlyFromKeys, ...changedKeys])].sort();
    return {
      category: c.category,
      from_count: c.from_count,
      to_count: c.to_count,
      only_from_count: (c.only_from || []).length,
      only_to_count: (c.only_to || []).length,
      changed_count: c.changed_count,
      unchanged_count: c.unchanged_count,
      only_from: c.only_from || [],
      only_to: c.only_to || [],
      changed: c.changed || [],
      migrate_keys: migrateKeys,
      truncated: !!c.truncated,
    };
  });
}

// 冲突与缺失统计（跨全部分类）
export function summarizeDiff(aligned) {
  const list = Array.isArray(aligned) ? aligned : [];
  return {
    categories: list.length,
    only_from_total: list.reduce((n, c) => n + c.only_from_count, 0),
    only_to_total: list.reduce((n, c) => n + c.only_to_count, 0),
    changed_total: list.reduce((n, c) => n + c.changed_count, 0),
    unchanged_total: list.reduce((n, c) => n + c.unchanged_count, 0),
    migrate_candidate_total: list.reduce((n, c) => n + c.migrate_keys.length, 0),
    truncated_any: list.some((c) => c.truncated),
  };
}

// 迁移候选清单（扁平：分类 + biz_key + 差异类型 + 变更字段数）
export function buildMigrationCandidates(aligned) {
  const list = Array.isArray(aligned) ? aligned : [];
  const out = [];
  for (const c of list) {
    for (const k of c.only_from) {
      out.push({ category: c.category, biz_key: k.biz_key, name: k.name, kind: 'missing_in_target', changed_fields: 0 });
    }
    for (const ch of c.changed) {
      out.push({ category: c.category, biz_key: ch.biz_key, name: ch.name, kind: 'changed', changed_fields: ch.fields.length });
    }
  }
  return out;
}

export const PROJECT_DIFF_CSV_HEADER = ['分类', 'biz_key', '名称', '差异类型', '变更字段数', '字段', 'old', 'new'];

// CSV 导出：BOM + CRLF + RFC4180（与 mediaCoverage.js 同口径）
export function diffToCsv(aligned) {
  const list = Array.isArray(aligned) ? aligned : [];
  const lines = [PROJECT_DIFF_CSV_HEADER.map(csvEscape).join(',')];
  for (const c of list) {
    for (const k of c.only_from) {
      lines.push(['分类', 'biz_key', '名称', '差异类型', '变更字段数', '字段', 'old', 'new']
        .map((_, i) => csvEscape([c.category, k.biz_key, k.name, 'missing_in_target', 0, '', '', ''][i]))
        .join(','));
    }
    for (const ch of c.changed) {
      for (const f of ch.fields) {
        lines.push([c.category, ch.biz_key, ch.name, f.change, 1, f.field, f.old, f.new].map(csvEscape).join(','));
      }
    }
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

// JSON 导出：紧凑数组文本（供复制/下载）
export function diffToJson(aligned) {
  const list = Array.isArray(aligned) ? aligned : [];
  const payload = {
    schema_version: 1,
    exported_at: new Date().toISOString(),
    summary: summarizeDiff(list),
    categories: list.map((c) => ({
      category: c.category,
      only_from: c.only_from,
      only_to: c.only_to,
      changed: c.changed,
      migrate_keys: c.migrate_keys,
    })),
  };
  return JSON.stringify(payload, null, 2);
}

// 便捷总装：后端 compare data → 前端可直接渲染的 aligned + 统计 + 候选 + 导出文本
export function buildProjectDiff(compareData) {
  const aligned = alignCategories(compareData);
  return {
    aligned,
    summary: summarizeDiff(aligned),
    candidates: buildMigrationCandidates(aligned),
    csv: diffToCsv(aligned),
    json: diffToJson(aligned),
  };
}
