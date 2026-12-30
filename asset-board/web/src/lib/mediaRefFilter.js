// mediaRefFilter.js — 未引用素材筛选与引用溯源纯逻辑（AB-PLAN-64 / A170，会话 AT）
// 不依赖 Vue / DOM；口径与 server/src/routes/mediaRefs.js 的 computeUnusedMedia 对齐。
// 说明：只读筛选，不新增写入口，不修改覆盖度 / 缺图归因（P / AF）的任何计算。

// 与 server/src/routes/mediaRefs.js 的 UNUSED_REASON_TEXT 同口径（前端不 import express 后端模块）
export const UNUSED_REASON_TEXT = {
  no_relation_table: '项目尚无引用关系边（asset_relation 为空）',
  asset_not_referenced: '索引关联的资产未被任何 asset_relation 引用',
  no_asset_match: '未关联资产，且素材名未出现在任何引用值中',
};

export const UNUSED_PENDING_TEXT = '未引用素材：待集成（后端路由尚未挂载，已平缓降级；不影响覆盖度与缺图归因）';

export function reasonLabel(reason) {
  return UNUSED_REASON_TEXT[reason] || String(reason || '未知原因');
}

/** 按分组 / 路径关键字过滤（与端点透传参数同口径） */
export function filterUnusedMedia(items, { group = '', q = '' } = {}) {
  const list = Array.isArray(items) ? items : [];
  const g = String(group || '').trim();
  const kw = String(q || '').trim().toLowerCase();
  return list.filter((x) => {
    if (!x || typeof x !== 'object') return false;
    if (g && String(x.group || '') !== g) return false;
    if (kw) {
      const hay = [x.path, x.name, x.group, x.reason, x.media_id].join(' ').toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });
}

/** 未引用计数与原因标签汇总 */
export function summarizeUnused(items) {
  const list = Array.isArray(items) ? items : [];
  const byGroup = {};
  const byReason = {};
  for (const x of list) {
    const g = String((x && x.group) || '(none)');
    const r = String((x && x.reason) || 'unknown');
    byGroup[g] = (byGroup[g] || 0) + 1;
    byReason[r] = (byReason[r] || 0) + 1;
  }
  return { total: list.length, byGroup, byReason };
}

/** 分组选项（按条目数降序，稳定排序） */
export function unusedGroupOptions(items) {
  const { byGroup } = summarizeUnused(items);
  return Object.entries(byGroup)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([key, count]) => ({ key, count }));
}

/** 引用溯源提示：说明为何判为未引用，以及去哪里核对（不臆造具体引用方） */
export function traceHint(item) {
  if (!item) return '';
  const reason = String(item.reason || '');
  const base = reasonLabel(reason);
  if (reason === 'asset_not_referenced' && item.asset_id) {
    return `${base}（索引资产 ${item.asset_id}；可在「分类与字段」或对应资产详情的「被引用」区核对）`;
  }
  if (reason === 'no_asset_match') {
    return `${base}（素材名 ${item.name || item.path} 未命中 asset_relation.meta.value）`;
  }
  if (reason === 'no_relation_table') return base;
  return `${base}（按 media + asset_relation 复算，未读游戏仓场景文件）`;
}

/** 端点未挂载或不可用时平缓降级的展示文案 */
export function unusedFallbackMessage(status) {
  if (status === 'pending') return UNUSED_PENDING_TEXT;
  if (status === 'error') return '未引用素材：端点暂不可用（已平缓降级，不影响覆盖度与缺图归因）';
  return '';
}
