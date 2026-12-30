// web/src/lib/playerAnomalyView.js — 会话 DE（AB-PLAN-125 / AB-REQ-129 / A231 / AB-079）：
// 按职业/层/动作聚合异常计数与严重度分级，生成中文巡检摘要。
// 红线：纯函数，不修改 PlayerBoard.vue/PlayerPreview.vue。

const SEVERITY_RANK = { high: 0, medium: 1, low: 2 };

/** 将 auditPlayerClass 结果转成视图模型。 */
export function buildPlayerAnomalyView(results) {
  const byClass = {};
  const all = [];
  for (const r of results || []) {
    const cls = r.summary.class;
    byClass[cls] = byClass[cls] || { class: cls, layers: {}, anomalyCount: 0, notes: 0 };
    for (const a of r.anomalies || []) {
      all.push(a);
      const layer = (byClass[cls].layers[a.layer] = byClass[cls].layers[a.layer] || { layer: a.layer, actions: {}, count: 0 });
      layer.count++;
      layer.anomalyCount = (layer.anomalyCount || 0) + 1;
      const act = (layer.actions[a.action] = layer.actions[a.action] || { action: a.action, codes: {}, count: 0 });
      act.count++;
      act.codes[a.code] = (act.codes[a.code] || 0) + 1;
    }
    byClass[cls].notes = (byClass[cls].notes || 0) + (r.notes || []).length;
    byClass[cls].anomalyCount += r.summary.anomalies;
  }

  // 全局严重度
  const hasHigh = all.some((a) => a.severity === 'high');
  const hasMedium = all.some((a) => a.severity === 'medium');
  const overall = hasHigh ? 'high' : hasMedium ? 'medium' : all.length ? 'low' : 'clean';

  const summary = {
    classes: Object.keys(byClass).length,
    anomalyCount: all.length,
    notesCount: results.reduce((n, r) => n + (r.notes || []).length, 0),
    overall,
    byCode: all.reduce((m, a) => { m[a.code] = (m[a.code] || 0) + 1; return m; }, {}),
  };

  return { byClass, all, summary };
}

/** 中文巡检摘要。 */
export function playerAnomalyDigest(view) {
  const { summary, byClass } = view;
  if (summary.overall === 'clean') return '八面图巡检通过：未发现帧缺失/尺寸/方向顺序异常。';
  const parts = [];
  if (summary.byCode.missing_frame) parts.push(`帧缺失 ${summary.byCode.missing_frame} 处`);
  if (summary.byCode.size_mismatch) parts.push(`尺寸不一致 ${summary.byCode.size_mismatch} 处`);
  if (summary.byCode.direction_order_mismatch) parts.push(`方向顺序错位 ${summary.byCode.direction_order_mismatch} 处`);
  if (summary.byCode.offset_outlier) parts.push(`偏移离群 ${summary.byCode.offset_outlier} 处（近似比对，未实机核验）`);
  const clsList = Object.values(byClass).map((c) => `${c.class} ${c.anomalyCount} 异常`).join('、');
  return `八面图巡检发现 ${summary.anomalyCount} 处异常（${summary.overall}）：${parts.join('、')}。涉及：${clsList}。`;
}

export default { buildPlayerAnomalyView, playerAnomalyDigest };