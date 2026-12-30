// web/src/lib/mapSpawnOverlay.js — 会话 DF（AB-PLAN-126 / AB-REQ-130 / A232 / AB-078）：
// 按区域边界生成 Canvas 半透明热力/分级圆点与 top-N 怪种标签布局（零外部图片）。
// 红线：纯函数，不修改 MapThumb.vue/mapThumbCache.js/thumbData.js。

/** 计算每个区域的叠加布局：中心点、半径、热力等级、top-N 怪种标签。 */
export function buildSpawnOverlayLayout(spawnModel, { topN = 3, width = 500, height = 500 } = {}) {
  const maps = (spawnModel && spawnModel.maps) || [];
  const layout = [];
  for (const map of maps) {
    for (const region of map.regions || []) {
      const monsters = region.monsters || [];
      const total = region.total_weight || 0;
      // top-N 按权重降序
      const top = [...monsters].sort((a, b) => b.weight - a.weight).slice(0, topN);
      // 热力等级：按 total_weight 分桶（0=none, 1-100=low, 101-500=mid, >500=high）
      const heat = total === 0 ? 0 : total <= 100 ? 1 : total <= 500 ? 2 : 3;
      layout.push({
        map_id: map.map_id,
        region_id: region.region_id,
        region_description: region.region_description,
        is_boss_region: region.is_boss_region,
        total_weight: total,
        heat_level: heat,
        no_spawn_data: region.bounds && region.bounds.no_spawn_data,
        top_monsters: top.map((m) => ({ kind: m.kind, weight: m.weight, share: m.share })),
        center: { x: width / 2, y: height / 2 }, // 叠加层以地图中心为锚，实际坐标由 MapThumb 传入时覆盖
        radius: 18 + heat * 8,
      });
    }
  }
  return layout;
}

/** 生成 Canvas 绘制指令列表（供 MapSpawnOverlay.vue 消费）。 */
export function buildSpawnCanvasCommands(layout, { width = 500, height = 500 } = {}) {
  return layout.map((r) => ({
    type: r.no_spawn_data ? 'no_data' : 'heat',
    map_id: r.map_id,
    region_id: r.region_id,
    cx: r.center.x,
    cy: r.center.y,
    radius: r.radius,
    heat_level: r.heat_level,
    label: r.top_monsters.length ? r.top_monsters.map((m) => `${m.kind} ${Math.round(m.share * 100)}%`).join(' · ') : (r.region_description || r.region_id),
  }));
}

export default { buildSpawnOverlayLayout, buildSpawnCanvasCommands };