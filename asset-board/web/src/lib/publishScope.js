// publishScope.js — 发布范围与「源文件中已删除条目」的处理（纯逻辑，可被 Node 直接 import 做单测）
//
// AB-PLAN-08 起，后端在 diff 里返回 removed_in_source（源文件里已被删除、默认不写回的条目），
// 且必须显式 allow_restore=true 才会写回。界面上必须把这条安全阀做成可见、可选的开关（AB-024）。

export function summarizeRemoved(list) {
  const items = Array.isArray(list) ? list : [];
  return {
    count: items.length,
    items: items.map((x) => ({
      asset_id: x.asset_id || '',
      category: x.category || '',
      biz_key: x.biz_key || '',
      name: x.name || x.biz_key || '',
      reason: x.reason || '',
      source_path: x.source_path || '',
    })),
  };
}

export function removedConfirmText(summary) {
  const s = summary || { count: 0 };
  if (!s.count) return '';
  return '将把 ' + s.count + ' 条源文件中已删除的条目写回源文件（allow_restore=true），确认继续？';
}

export function buildPublishScope(opts = {}) {
  const body = {};
  if (opts.category) body.category = opts.category;
  if (Array.isArray(opts.assetIds) && opts.assetIds.length) body.asset_ids = opts.assetIds;
  if (opts.allowRestore) body.allow_restore = true;
  if (opts.includeProb === false) body.include_prob = false;
  if (opts.includeConfig === false) body.include_config = false;
  return body;
}