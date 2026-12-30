// questGraph.js — 任务链线性图布局纯函数（§4.6 / 需求评审 §2 Q6）
// 森林（多条链）+ 少量分支：深度 = 前置链最长路径；按根分泳道；成环任务单独放「成环」区。
// 纯函数、无 DOM / Vue 依赖，供 QuestGraph.vue 与 quest_graph.test.mjs 共用。
export const NODE_W = 200;
export const NODE_H = 78;
export const GAP_X = 220;
export const GAP_Y = 110;
const PAD_X = 36;
const PAD_Y = 36;

export function layoutQuestGraph(quests = [], issues = [], npcNames = null) {
  const list = Array.isArray(quests) ? quests : [];
  const issueList = Array.isArray(issues) ? issues : [];
  const byKey = new Map(list.map((q) => [String(q.biz_key ?? q.quest_id ?? ''), q]));
  const preOf = (key) => {
    const q = byKey.get(key);
    const pre = Array.isArray(q && q.prerequisites) ? q.prerequisites.map(String) : [];
    return pre.filter((p) => byKey.has(p));
  };

  // 反向依赖表（前置 → 后续）
  const children = new Map();
  for (const k of byKey.keys()) children.set(k, []);
  for (const k of byKey.keys()) {
    for (const p of preOf(k)) {
      if (!children.has(p)) children.set(p, []);
      children.get(p).push(k);
    }
  }
  for (const arr of children.values()) arr.sort((a, b) => a.localeCompare(b, 'zh-CN'));

  // ① 成环集合：以 issues[code=cycle] 为准，并做 DFS 兜底（避免调用方漏传 issues）
  const cycleSet = new Set();
  for (const it of issueList) {
    if (it && it.code === 'cycle') {
      for (const k of (Array.isArray(it.cycle) ? it.cycle : [])) cycleSet.add(String(k));
      if (it.quest) cycleSet.add(String(it.quest));
    }
  }
  const color = new Map();
  const stack = [];
  const dfsCycle = (k) => {
    color.set(k, 1);
    stack.push(k);
    for (const p of preOf(k)) {
      if (color.get(p) === 1) {
        const idx = stack.indexOf(p);
        for (const x of stack.slice(idx)) cycleSet.add(x);
      } else if (!color.get(p)) {
        dfsCycle(p);
      }
    }
    stack.pop();
    color.set(k, 2);
  };
  for (const k of byKey.keys()) if (!color.get(k)) dfsCycle(k);

  // ② 深度（沿已知前置的最长路径）+ 根（沿第一条已知前置回溯）
  const depthMemo = new Map();
  const depthOf = (k, seen = new Set()) => {
    if (depthMemo.has(k)) return depthMemo.get(k);
    if (seen.has(k)) return 0;
    seen.add(k);
    let d = 0;
    for (const p of preOf(k)) d = Math.max(d, depthOf(p, seen) + 1);
    seen.delete(k);
    depthMemo.set(k, d);
    return d;
  };
  const rootOf = (k, seen = new Set()) => {
    if (seen.has(k)) return k;
    seen.add(k);
    const pre = preOf(k);
    return pre.length ? rootOf(pre[0], seen) : k;
  };

  // 已知 NPC 集合：用于标记缺失 NPC（未传 npcNames 时不臆断，仅沿用 quest.missing_npc）
  let knownNpcs = null;
  if (npcNames) {
    if (npcNames instanceof Set) knownNpcs = new Set([...npcNames].map(String));
    else if (Array.isArray(npcNames)) knownNpcs = new Set(npcNames.map(String));
    else knownNpcs = new Set(Object.keys(npcNames).map(String));
  }
  const missingNpcOf = (q) => {
    if (!knownNpcs) return Array.isArray(q && q.missing_npc) ? q.missing_npc.map(String) : [];
    const ids = [q && q.giver_npc, q && q.turn_in_npc].map((x) => String(x ?? '').trim()).filter(Boolean);
    return [...new Set(ids.filter((id) => !knownNpcs.has(id)))];
  };

  // ③ 泳道分配：每个根起一条泳道，分支在泳道内按 DFS 顺序避开重叠
  const occupied = new Set();
  const cell = (depth, lane) => `${depth}:${lane}`;
  const nodes = [];
  const nodeByKey = new Map();
  const roots = [...byKey.keys()].filter((k) => !cycleSet.has(k) && preOf(k).length === 0)
    .sort((a, b) => a.localeCompare(b, 'zh-CN'));
  let laneCursor = 0;

  const place = (key, depth, startLane, root, inCycle = false) => {
    let lane = startLane;
    while (occupied.has(cell(depth, lane))) lane += 1;
    occupied.add(cell(depth, lane));
    const node = {
      key,
      x: PAD_X + depth * GAP_X,
      y: PAD_Y + lane * GAP_Y,
      depth,
      lane,
      root,
      quest: byKey.get(key),
      missingNpc: missingNpcOf(byKey.get(key)),
    };
    if (inCycle) node.inCycle = true;
    nodes.push(node);
    nodeByKey.set(key, node);
    return lane;
  };

  for (const root of roots) {
    const startLane = laneCursor;
    const visited = new Set();
    const walk = (key) => {
      if (visited.has(key) || cycleSet.has(key) || !byKey.has(key)) return;
      visited.add(key);
      const used = place(key, depthOf(key), startLane, root);
      laneCursor = Math.max(laneCursor, used + 1);
      for (const c of (children.get(key) || [])) walk(c);
    };
    walk(root);
  }

  // 未挂到任何根上的非成环节点（理论上不存在，兜底单列泳道）
  for (const k of [...byKey.keys()].sort((a, b) => a.localeCompare(b, 'zh-CN'))) {
    if (cycleSet.has(k) || nodeByKey.has(k)) continue;
    place(k, depthOf(k), laneCursor, rootOf(k));
    laneCursor += 1;
  }

  // ④ 成环区：放在所有正常泳道之下，红框单独呈现
  const cycleKeys = [...cycleSet].filter((k) => byKey.has(k)).sort((a, b) => a.localeCompare(b, 'zh-CN'));
  if (cycleKeys.length) {
    const cycleStartLane = laneCursor + 1;
    cycleKeys.forEach((k, i) => {
      place(k, 0, cycleStartLane + Math.floor(i / 4), 'cycle', true);
    });
  }

  // ⑤ 边与断链幽灵节点
  const edges = [];
  const ghosts = [];
  const ghostMap = new Map();
  const ghostWanted = [];
  for (const q of list) {
    const to = String(q.biz_key ?? q.quest_id ?? '');
    const pres = Array.isArray(q.prerequisites) ? q.prerequisites.map(String) : [];
    for (const p of pres) {
      if (p === to || (cycleSet.has(p) && cycleSet.has(to))) {
        edges.push({ from: p, to, kind: 'cycle' });
      } else if (!byKey.has(p)) {
        edges.push({ from: p, to, kind: 'missing' });
        if (!ghostMap.has(p)) {
          ghostMap.set(p, true);
          const target = nodeByKey.get(to);
          ghostWanted.push({ key: p, depth: Math.max(0, (target ? target.depth : 1) - 1), lane: target ? target.lane : 0 });
        }
      } else {
        edges.push({ from: p, to, kind: 'normal' });
      }
    }
  }
  for (const g of ghostWanted.sort((a, b) => a.key.localeCompare(b.key, 'zh-CN'))) {
    let lane = g.lane;
    while (occupied.has(cell(g.depth, lane))) lane += 1;
    occupied.add(cell(g.depth, lane));
    ghosts.push({
      key: g.key,
      x: PAD_X + g.depth * GAP_X,
      y: PAD_Y + lane * GAP_Y,
      missing: true,
    });
  }

  let maxX = 0;
  let maxY = 0;
  for (const n of [...nodes, ...ghosts]) {
    maxX = Math.max(maxX, n.x + NODE_W);
    maxY = Math.max(maxY, n.y + NODE_H);
  }
  return {
    nodes,
    edges,
    ghosts,
    width: Math.max(maxX + PAD_X, PAD_X * 2),
    height: Math.max(maxY + PAD_Y, PAD_Y * 2),
  };
}
