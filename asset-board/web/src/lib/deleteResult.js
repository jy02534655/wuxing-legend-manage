// deleteResult.js — 删除结果文案（纯逻辑，不依赖 Vue，可被 Node 直接 import 做单测）
//
// DELETE /api/assets/:id?force=1 会同步清理引用方的悬空引用与 prob_entry 掉落条目，
// 结果在响应体的 cleaned / prob_entries_removed 里。界面必须回显，
// 否则用户以为只删了一条记录，实际可能连带清理了多处引用（AB-023）。

export function formatDeleteResult(res) {
  const r = res || {};
  const cleaned = Number(r.cleaned || 0);
  const probRemoved = Number(r.prob_entries_removed || 0);
  const forced = !!r.forced;
  const details = [];
  if (cleaned > 0) details.push({ label: '清理的引用', value: cleaned + ' 处' });
  if (probRemoved > 0) details.push({ label: '删除的掉落条目', value: probRemoved + ' 条' });
  const title = forced ? '已强制删除' : '已删除';
  const message = details.length
    ? title + '：' + details.map((d) => d.label + ' ' + d.value).join('、')
    : title + '（没有引用需要清理）';
  return {
    title,
    message,
    details,
    forced,
    cleaned,
    probEntriesRemoved: probRemoved,
    hasCleanup: details.length > 0,
  };
}