// publishStats.js — 发布 / 导入任务统计的兼容渲染（纯函数，AB-030）
// 背景：publish_job.stats 历史上出现三种形态：
//   - 发布任务：{ files: 2, assets: 3, changes: 5 }
//   - 导入任务：{ assets: { inserted: 1133, updated: 0, unchanged: 0 }, changes: 0, files: 0 }
//   - 未来可能：数组 / 缺字段
// 界面不得把对象直接渲染成 JSON 串，一律转成可读字符串。

export function statCount(v) {
  if (v === null || v === undefined) return 0;
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (typeof v === 'string') {
    const s = v.trim();
    if (!s) return 0;
    // 兼容 "12" 这种数字串；对象串不猜，按 0
    return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : 0;
  }
  if (Array.isArray(v)) return v.length;
  if (typeof v === 'object') {
    // 统计对象（inserted / updated / unchanged）求和
    const keys = ['inserted', 'updated', 'unchanged', 'count', 'total'];
    const hit = keys.filter((k) => Object.prototype.hasOwnProperty.call(v, k));
    if (hit.length) return hit.reduce((n, k) => n + Number(v[k] || 0), 0);
    return Object.keys(v).length;
  }
  return 0;
}

// 资产统计：对象 {inserted,updated,unchanged} → "新增 x / 更新 y / 未变 z"
export function formatAssetStat(v) {
  if (v === null || v === undefined) return '0 资产';
  if (Array.isArray(v)) return `${v.length} 资产`;
  if (typeof v === 'object') {
    const hasParts = ['inserted', 'updated', 'unchanged'].some((k) => Object.prototype.hasOwnProperty.call(v, k));
    if (hasParts) {
      const i = Number(v.inserted || 0);
      const u = Number(v.updated || 0);
      const n = Number(v.unchanged || 0);
      return `新增 ${i} / 更新 ${u} / 未变 ${n}`;
    }
    const vals = Object.values(v).filter((x) => typeof x === 'number' || typeof x === 'string');
    if (vals.length && vals.every((x) => /^-?\d+(\.\d+)?$/.test(String(x).trim()))) {
      return `新增 0 / 更新 0 / 未变 ${vals.reduce((n, x) => n + Number(x || 0), 0)}`;
    }
    return '—';
  }
  return `${Number(v) || 0} 资产`;
}

export function formatChangeStat(v) {
  if (v === null || v === undefined) return '0 处变更';
  if (Array.isArray(v)) return `${v.length} 处变更`;
  if (typeof v === 'object') {
    if (Array.isArray(v.items)) return `${v.items.length} 处变更`;
    const n = statCount(v);
    return `${n} 处变更`;
  }
  return `${Number(v) || 0} 处变更`;
}

export function formatFileStat(v) {
  if (v === null || v === undefined) return '0 文件';
  if (Array.isArray(v)) return `${v.length} 文件`;
  if (typeof v === 'object') {
    if (Array.isArray(v.files)) return `${v.files.length} 文件`;
    const n = statCount(v);
    return `${n} 文件`;
  }
  return `${Number(v) || 0} 文件`;
}

// 给表格「统计」列用的一行文本：不直接渲染任何对象
export function formatJobStats(stats) {
  const s = stats && typeof stats === 'object' && !Array.isArray(stats) ? stats : {};
  const parts = [];
  const files = s.files;
  const hasObjAssets = s.assets && typeof s.assets === 'object' && !Array.isArray(s.assets);
  const fileText = formatFileStat(files);
  if (hasObjAssets) {
    // 导入记录：只给「新增 x / 更新 y / 未变 z」，不再加 "0 文件"
    const f = Number(files || 0);
    if (f > 0) parts.push(fileText);
    parts.push(formatAssetStat(s.assets));
  } else {
    parts.push(fileText);
    parts.push(formatAssetStat(s.assets));
  }
  parts.push(formatChangeStat(s.changes));
  return parts.join(' / ');
}

// 兼容旧调用名
export const renderJobStats = formatJobStats;
