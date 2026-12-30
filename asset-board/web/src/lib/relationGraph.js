// relationGraph.js — 全局引用关系图纯逻辑（AB-PLAN-95 / AB-REQ-99 / A201）
// 无第三方依赖；口径与 server/src/core/relations.js 一致：from = 引用方，to = 被引用方，relation = 引用字段路径。
// 提供：图规约 / 断链·孤立·成环标记（Tarjan）/ 按分类聚合 / 筛选 / 自监督子图 / 分层布局 / SVG 导出；
// 兼容 GET /api/assets/:id/refs（out/in 结构）作为降级数据源（fromRefsPayload）。
export const NODE_W = 156;
export const NODE_H = 54;
export const GAP_X = 210;
export const GAP_Y = 80;
export const PAD_X = 32;
export const PAD_Y = 32;
export const MAX_DEPTH = 6;
export const GRID_COLS = 6;

const PALETTE = ['#c9a24b', '#4f8fd6', '#3fa27a', '#d67c3f', '#9b6bd1', '#c9557a', '#4fa6b8', '#8c8c4a', '#b85c5c'];
const DANGER = '#d64545';
const MUTED = '#8a94a3';

export function categoryColor(category) {
  const s = String(category || '');
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

function toInt(v) {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
}

function clampDepth(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 2;
  return Math.max(1, Math.min(MAX_DEPTH, Math.floor(n)));
}

function normalizeNode(n) {
  return {
    id: String(n.id ?? ''),
    category: String(n.category || ''),
    biz_key: String(n.biz_key ?? ''),
    name: String(n.name || ''),
    subtype: String(n.subtype || ''),
    status: String(n.status || ''),
    in_degree: toInt(n.in_degree),
    out_degree: toInt(n.out_degree),
    isolated: !!n.isolated,
    broken: !!n.broken,
    in_cycle: !!n.in_cycle,
  };
}

function normalizeBrokenEntry(b) {
  const to = String(b.to_id || '');
  return {
    kind: String(b.kind || 'missing_reference'),
    from_id: String(b.from_id || ''),
    from_category: String(b.from_category || ''),
    from_biz_key: String(b.from_biz_key || ''),
    relation: String(b.relation || ''),
    target_category: String(b.target_category || ''),
    value: String(b.value !== undefined && b.value !== null ? b.value : (to || '')),
    to_id: to,
  };
}

function brokenKey(b) {
  return [b.kind, b.from_id, b.to_id, b.relation, b.target_category, b.value].join('\u0000');
}

function compactNode(n) {
  return { id: n.id, category: n.category, biz_key: n.biz_key, name: n.name };
}

// 迭代 Tarjan 强连通分量（确定性排序）
function stronglyConnected(nodeIds, edges) {
  const adj = new Map();
  for (const id of nodeIds) adj.set(id, []);
  for (const e of edges) {
    if (!e || !adj.has(e.from) || !adj.has(e.to)) continue;
    adj.get(e.from).push(e.to);
  }
  for (const list of adj.values()) list.sort();
  let index = 0;
  const idx = new Map();
  const low = new Map();
  const onStack = new Set();
  const stack = [];
  const compOf = new Map();
  const comps = [];
  for (const start of [...nodeIds].sort()) {
    if (idx.has(start)) continue;
    const work = [{ v: start, i: 0 }];
    idx.set(start, index); low.set(start, index); index += 1;
    stack.push(start); onStack.add(start);
    while (work.length) {
      const frame = work[work.length - 1];
      const v = frame.v;
      const neighbors = adj.get(v) || [];
      if (frame.i < neighbors.length) {
        const w = neighbors[frame.i];
        frame.i += 1;
        if (!idx.has(w)) {
          idx.set(w, index); low.set(w, index); index += 1;
          stack.push(w); onStack.add(w);
          work.push({ v: w, i: 0 });
        } else if (onStack.has(w)) {
          low.set(v, Math.min(low.get(v), idx.get(w)));
        }
      } else {
        work.pop();
        if (work.length) {
          const parent = work[work.length - 1].v;
          low.set(parent, Math.min(low.get(parent), low.get(v)));
        }
        if (low.get(v) === idx.get(v)) {
          const comp = [];
          while (stack.length) {
            const w = stack.pop();
            onStack.delete(w);
            comp.push(w);
            compOf.set(w, comps.length);
            if (w === v) break;
          }
          comps.push(comp.sort());
        }
      }
    }
  }
  return { compOf, comps };
}

/** 环检测：返回按字典序排序的环成员数组（自环为单元素数组） */
export function detectCycles(nodes = [], edges = []) {
  const ids = new Set();
  for (const n of (Array.isArray(nodes) ? nodes : [])) {
    const id = String(typeof n === 'string' ? n : (n && n.id) ?? '');
    if (id) ids.add(id);
  }
  for (const e of (Array.isArray(edges) ? edges : [])) {
    if (!e) continue;
    if (e.from !== undefined && e.from !== null && e.from !== '') ids.add(String(e.from));
    if (e.to !== undefined && e.to !== null && e.to !== '') ids.add(String(e.to));
  }
  const validEdges = (Array.isArray(edges) ? edges : []).filter((e) => e && ids.has(String(e.from)) && ids.has(String(e.to)));
  const normEdges = validEdges.map((e) => ({ from: String(e.from), to: String(e.to) }));
  const { comps } = stronglyConnected([...ids], normEdges);
  const selfLoop = new Set();
  for (const e of normEdges) if (e.from === e.to) selfLoop.add(e.from);
  const cycles = [];
  for (const comp of comps) {
    if (comp.length > 1) cycles.push([...comp].sort());
    else if (selfLoop.has(comp[0])) cycles.push([comp[0]]);
  }
  cycles.sort((a, b) => a[0].localeCompare(b[0]));
  return cycles;
}

/** 标记：入/出度、孤立、断链、成环（节点与边都带标记） */
export function markAnomalies(graph = {}) {
  const src = graph && typeof graph === 'object' ? graph : {};
  const idSet = new Set();
  const baseNodes = [];
  for (const raw of (Array.isArray(src.nodes) ? src.nodes : [])) {
    const obj = typeof raw === 'string' ? { id: raw } : (raw || {});
    const id = String(obj.id ?? '');
    if (!id || idSet.has(id)) continue;
    idSet.add(id);
    baseNodes.push(normalizeNode({ ...obj, id }));
  }
  const edges = [];
  const seen = new Set();
  const brokenIn = Array.isArray(src.broken) ? src.broken.filter(Boolean).map(normalizeBrokenEntry) : [];
  for (const raw of (Array.isArray(src.edges) ? src.edges : [])) {
    if (!raw) continue;
    const from = String(raw.from ?? '');
    const to = String(raw.to ?? '');
    if (!from || !to) continue;
    const relation = String(raw.relation || '');
    if (!idSet.has(from) || !idSet.has(to)) {
      const entry = normalizeBrokenEntry({ kind: 'dangling_relation', from_id: from, to_id: to, relation, value: to });
      if (!brokenIn.some((b) => brokenKey(b) === brokenKey(entry))) brokenIn.push(entry);
      continue;
    }
    const key = from + '\u0000' + to + '\u0000' + relation;
    if (seen.has(key)) continue;
    seen.add(key);
    edges.push({ ...raw, from, to, relation });
  }
  const inDeg = new Map();
  const outDeg = new Map();
  for (const id of idSet) { inDeg.set(id, 0); outDeg.set(id, 0); }
  for (const e of edges) {
    outDeg.set(e.from, outDeg.get(e.from) + 1);
    inDeg.set(e.to, inDeg.get(e.to) + 1);
  }
  const cycles = detectCycles([...idSet], edges);
  const cycleOf = new Map();
  cycles.forEach((c, i) => { for (const id of c) cycleOf.set(id, i); });
  const brokenNodes = new Set();
  for (const b of brokenIn) {
    if (b.from_id && idSet.has(b.from_id)) brokenNodes.add(b.from_id);
    if (b.to_id && idSet.has(b.to_id)) brokenNodes.add(b.to_id);
  }
  const nodes = baseNodes.map((n) => ({
    ...n,
    in_degree: inDeg.get(n.id) || 0,
    out_degree: outDeg.get(n.id) || 0,
    isolated: (inDeg.get(n.id) || 0) === 0 && (outDeg.get(n.id) || 0) === 0,
    in_cycle: cycleOf.has(n.id),
    broken: !!n.broken || brokenNodes.has(n.id),
  }));
  const broken = [];
  const bSeen = new Set();
  for (const b of brokenIn) {
    const key = brokenKey(b);
    if (bSeen.has(key)) continue;
    bSeen.add(key);
    broken.push(b);
  }
  const markedEdges = edges.map((e) => ({
    ...e,
    in_cycle: cycleOf.has(e.from) && cycleOf.get(e.from) === cycleOf.get(e.to),
  }));
  return {
    ...src,
    source: String(src.source || 'relation-graph'),
    nodes,
    edges: markedEdges,
    cycles,
    isolated: nodes.filter((n) => n.isolated).map(compactNode),
    broken,
  };
}

/** 规约：兼容只读路由响应 / 规约后的图 / refs 降级结果（幂等） */
export function normalizeRelationGraph(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const nodes = [];
  const seenNode = new Set();
  for (const n of (Array.isArray(src.nodes) ? src.nodes : [])) {
    const obj = typeof n === 'string' ? { id: n } : (n || {});
    const id = String(obj.id ?? '');
    if (!id || seenNode.has(id)) continue;
    seenNode.add(id);
    nodes.push(normalizeNode({ ...obj, id }));
  }
  const edges = [];
  for (const e of (Array.isArray(src.edges) ? src.edges : [])) {
    if (!e) continue;
    const from = String(e.from ?? '');
    const to = String(e.to ?? '');
    if (!from || !to) continue;
    edges.push({ ...e, from, to, relation: String(e.relation || '') });
  }
  const broken = (Array.isArray(src.broken) ? src.broken : []).filter(Boolean).map(normalizeBrokenEntry);
  const graph = markAnomalies({
    source: String(src.source || 'relation-graph'),
    stats: src.stats && typeof src.stats === 'object' ? src.stats : {},
    query: src.query && typeof src.query === 'object' ? src.query : {},
    nodes,
    edges,
    broken,
  });
  return graph;
}

/** 降级适配：GET /api/assets/:id/refs（out/in/prob/textRefs/impact）→ 规约图 */
export function fromRefsPayload(refs, rootAsset = null) {
  const src = refs && typeof refs === 'object' ? refs : {};
  const outRows = Array.isArray(src.out) ? src.out : [];
  const inRows = Array.isArray(src.in) ? src.in : [];
  const nodeMap = new Map();
  const addNode = (id, category, bizKey, name) => {
    const key = String(id ?? '');
    if (!key) return null;
    if (!nodeMap.has(key)) {
      nodeMap.set(key, { id: key, category: String(category || ''), biz_key: String(bizKey || ''), name: String(name || '') });
    } else {
      const cur = nodeMap.get(key);
      if (!cur.category && category) cur.category = String(category);
      if (!cur.biz_key && bizKey) cur.biz_key = String(bizKey);
      if (!cur.name && name) cur.name = String(name);
    }
    return key;
  };
  const edges = [];
  const broken = [];
  const pushRow = (row, direction) => {
    if (!row) return;
    const fromId = addNode(row.from_id, row.from_category, row.from_biz_key, row.from_name);
    const toId = addNode(row.to_id, row.to_category, row.to_biz_key, row.to_name);
    const relation = String(row.relation || '');
    if (!fromId || !toId) {
      broken.push({
        kind: 'dangling_relation',
        from_id: String(row.from_id || ''),
        from_category: String(row.from_category || ''),
        from_biz_key: String(row.from_biz_key || ''),
        relation,
        target_category: String(row.to_category || ''),
        value: String(row.to_id || ''),
        to_id: String(row.to_id || ''),
      });
      return;
    }
    if (!row.from_category || !row.to_category) {
      broken.push({
        kind: 'dangling_relation',
        from_id: fromId,
        from_category: String(row.from_category || ''),
        from_biz_key: String(row.from_biz_key || ''),
        relation,
        target_category: String(row.to_category || ''),
        value: String(row.to_id || ''),
        to_id: toId,
      });
    }
    if (fromId !== toId) edges.push({ from: fromId, to: toId, relation });
  };
  for (const row of outRows) pushRow(row, 'out');
  for (const row of inRows) pushRow(row, 'in');
  if (rootAsset && rootAsset.id) {
    addNode(rootAsset.id, rootAsset.category, rootAsset.biz_key, rootAsset.name);
  }
  const graph = normalizeRelationGraph({
    source: 'refs',
    nodes: [...nodeMap.values()],
    edges,
    broken,
  });
  graph.stats = {
    ...graph.stats,
    refs: {
      out: outRows.length,
      in: inRows.length,
      prob: Array.isArray(src.prob) ? src.prob.length : 0,
      text_refs: Array.isArray(src.textRefs) ? src.textRefs.length : 0,
    },
    asset_total: graph.nodes.length,
    edge_total: graph.edges.length,
    isolated_total: graph.isolated.length,
    broken_total: graph.broken.length,
    cycle_count: graph.cycles.length,
    category_count: new Set(graph.nodes.map((n) => n.category)).size,
  };
  return graph;
}

/** 按分类聚合统计 */
export function aggregateByCategory(graph = {}) {
  const nodes = Array.isArray(graph.nodes) ? graph.nodes : [];
  const edges = Array.isArray(graph.edges) ? graph.edges : [];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const rows = new Map();
  const rowOf = (cat) => {
    const key = String(cat || '');
    if (!rows.has(key)) {
      rows.set(key, { category: key, assets: 0, edges_out: 0, edges_in: 0, internal: 0, cross: 0, isolated: 0, broken: 0, cycle_nodes: 0 });
    }
    return rows.get(key);
  };
  for (const n of nodes) {
    const row = rowOf(n.category);
    row.assets += 1;
    if (n.isolated) row.isolated += 1;
    if (n.broken) row.broken += 1;
    if (n.in_cycle) row.cycle_nodes += 1;
  }
  for (const e of edges) {
    const fa = byId.get(e.from);
    const ta = byId.get(e.to);
    if (!fa || !ta) continue;
    rowOf(fa.category).edges_out += 1;
    rowOf(ta.category).edges_in += 1;
    if (fa.category === ta.category) {
      rowOf(fa.category).internal += 1;
    } else {
      rowOf(fa.category).cross += 1;
      rowOf(ta.category).cross += 1;
    }
  }
  return [...rows.values()].sort((a, b) => a.category.localeCompare(b.category));
}

/** 筛选：分类 / 异常（孤立·断链·成环，多个条件取并集）/ 关键词 */
export function filterRelationGraph(graph = {}, filters = {}) {
  const f = filters && typeof filters === 'object' ? filters : {};
  const catFilter = Array.isArray(f.category) ? f.category.map(String).filter(Boolean)
    : (f.category ? [String(f.category)] : []);
  const catSet = new Set(catFilter);
  const flags = new Set();
  if (f.isolated) flags.add('isolated');
  if (f.broken) flags.add('broken');
  if (f.cycle) flags.add('cycle');
  if (f.anomaly === 'any') { flags.add('isolated'); flags.add('broken'); flags.add('cycle'); }
  else if (f.anomaly === 'isolated' || f.anomaly === 'broken' || f.anomaly === 'cycle') flags.add(f.anomaly);
  const q = String(f.q || '').trim().toLowerCase();
  const nodes = (Array.isArray(graph.nodes) ? graph.nodes : []).filter((n) => {
    if (catSet.size && !catSet.has(n.category)) return false;
    if (flags.size) {
      const hit = (flags.has('isolated') && n.isolated)
        || (flags.has('broken') && n.broken)
        || (flags.has('cycle') && n.in_cycle);
      if (!hit) return false;
    }
    if (q) {
      const hay = `${n.name || ''} ${n.biz_key || ''} ${n.id || ''} ${n.category || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  const ids = new Set(nodes.map((n) => n.id));
  const edges = (Array.isArray(graph.edges) ? graph.edges : []).filter((e) => ids.has(e.from) && ids.has(e.to));
  const cycles = (Array.isArray(graph.cycles) ? graph.cycles : []).filter((c) => c.every((id) => ids.has(id)));
  const narrowed = catSet.size > 0 || flags.size > 0 || !!q;
  const broken = (Array.isArray(graph.broken) ? graph.broken : []).filter((b) => {
    if (!narrowed) return true;
    if (ids.size === 0) return false;
    if (catSet.size) {
      const fromNode = (graph.nodes || []).find((n) => n.id === b.from_id);
      const catHit = (fromNode && catSet.has(fromNode.category))
        || (b.to_id && ids.has(b.to_id))
        || catSet.has(b.target_category);
      if (!catHit) return false;
    }
    return (b.from_id && ids.has(b.from_id)) || (b.to_id && ids.has(b.to_id));
  });
  const isolated = nodes.filter((n) => n.isolated).map(compactNode);
  return {
    ...graph,
    nodes,
    edges,
    cycles,
    isolated,
    broken,
  };
}

/** 以 focusId 为根的无向深度受限邻域（聚焦子图） */
export function buildEgoSubgraph(graph = {}, focusId = '', depth = 2) {
  const id = String(focusId || '');
  const maxDepth = clampDepth(depth);
  const nodes = Array.isArray(graph.nodes) ? graph.nodes : [];
  const edges = Array.isArray(graph.edges) ? graph.edges : [];
  if (!id || !nodes.some((n) => n.id === id)) {
    return {
      ...graph,
      nodes: [], edges: [], cycles: [], isolated: [], broken: [],
      focus_found: false,
    };
  }
  const adj = new Map();
  for (const e of edges) {
    if (!adj.has(e.from)) adj.set(e.from, []);
    if (!adj.has(e.to)) adj.set(e.to, []);
    adj.get(e.from).push(e.to);
    adj.get(e.to).push(e.from);
  }
  const visited = new Set([id]);
  let frontier = [id];
  for (let d = 0; d < maxDepth && frontier.length; d++) {
    const next = [];
    for (const cur of frontier) {
      for (const nb of (adj.get(cur) || [])) {
        if (visited.has(nb)) continue;
        visited.add(nb);
        next.push(nb);
      }
    }
    frontier = next;
  }
  const subNodes = nodes.filter((n) => visited.has(n.id));
  const subEdges = edges.filter((e) => visited.has(e.from) && visited.has(e.to));
  return {
    ...graph,
    nodes: subNodes,
    edges: subEdges,
    cycles: (Array.isArray(graph.cycles) ? graph.cycles : []).filter((c) => c.every((nid) => visited.has(nid))),
    isolated: subNodes.filter((n) => n.isolated).map(compactNode),
    broken: (Array.isArray(graph.broken) ? graph.broken : []).filter((b) => (b.from_id && visited.has(b.from_id)) || (b.to_id && visited.has(b.to_id))),
    focus_found: true,
  };
}

function ghostInfo(b) {
  const targetMissing = !b.to_id || b.kind === 'missing_reference';
  if (targetMissing) {
    const label = String(b.value || b.to_id || '?');
    const cat = String(b.target_category || '');
    return { key: `ghost:${cat}:${label}`, label, category: cat, relation: b.relation, sourceId: b.from_id, targetId: '', fromGhost: false };
  }
  const label = String(b.from_id || '?');
  const cat = String(b.from_category || '');
  return { key: `ghost:${cat}:${label}`, label, category: cat, relation: b.relation, sourceId: '', targetId: b.to_id, fromGhost: true };
}

/** 分层布局（无第三方依赖）：SCC 缩点 DAG 最长路径分层，孤立/断链目标分带网格排布 */
export function layoutRelationGraph(graph = {}, opts = {}) {
  const src = graph && typeof graph === 'object' ? graph : {};
  const nodesIn = Array.isArray(src.nodes) ? src.nodes : [];
  const edgesIn = (Array.isArray(src.edges) ? src.edges : []).filter((e) => e && e.from && e.to);
  const brokenIn = Array.isArray(opts.broken) ? opts.broken : (Array.isArray(src.broken) ? src.broken : []);
  const nodeById = new Map(nodesIn.map((n) => [n.id, n]));
  const nodeIds = nodesIn.map((n) => n.id);
  const scc = stronglyConnected(nodeIds, edgesIn);
  const compCount = scc.comps.length;
  const dagSucc = Array.from({ length: compCount }, () => new Set());
  const dagPred = Array.from({ length: compCount }, () => new Set());
  for (const e of edgesIn) {
    if (!scc.compOf.has(e.from) || !scc.compOf.has(e.to)) continue;
    const cf = scc.compOf.get(e.from);
    const ct = scc.compOf.get(e.to);
    if (cf === ct) continue;
    dagSucc[cf].add(ct);
    dagPred[ct].add(cf);
  }
  const indeg = dagPred.map((s) => s.size);
  const queue = [];
  for (let c = 0; c < compCount; c++) if (indeg[c] === 0) queue.push(c);
  queue.sort((a, b) => (a - b));
  const compLayer = new Array(compCount).fill(0);
  const topo = [];
  while (queue.length) {
    const c = queue.shift();
    topo.push(c);
    const succ = [...dagSucc[c]].sort((a, b) => (a - b));
    for (const s of succ) {
      compLayer[s] = Math.max(compLayer[s], compLayer[c] + 1);
      indeg[s] -= 1;
      if (indeg[s] === 0) queue.push(s);
    }
  }
  // 剩余含环分量（缩点后应为 DAG；兜底按出现顺序补层）
  for (let c = 0; c < compCount; c++) {
    if (topo.includes(c)) continue;
    compLayer[c] = 0;
  }
  const hasEdge = new Set();
  for (const e of edgesIn) { hasEdge.add(e.from); hasEdge.add(e.to); }
  const mainNodes = nodesIn.filter((n) => hasEdge.has(n.id));
  const isolatedNodes = nodesIn.filter((n) => !hasEdge.has(n.id));
  const maxLayer = mainNodes.reduce((mx, n) => Math.max(mx, compLayer[scc.compOf.get(n.id)] || 0), -1);
  const layerBuckets = new Map();
  for (const n of mainNodes) {
    const layer = compLayer[scc.compOf.get(n.id)] || 0;
    if (!layerBuckets.has(layer)) layerBuckets.set(layer, []);
    layerBuckets.get(layer).push(n);
  }
  const sortNodes = (a, b) => String(a.category).localeCompare(String(b.category))
    || String(a.biz_key).localeCompare(String(b.biz_key))
    || String(a.id).localeCompare(String(b.id));
  const nodes = [];
  let bottom = 0;
  for (const layer of [...layerBuckets.keys()].sort((a, b) => a - b)) {
    const list = layerBuckets.get(layer).sort(sortNodes);
    list.forEach((n, row) => {
      const x = PAD_X + layer * GAP_X;
      const y = PAD_Y + row * GAP_Y;
      bottom = Math.max(bottom, y + NODE_H);
      nodes.push({ ...n, x, y, layer, ghost: false });
    });
  }
  const isolatedBandLayer = maxLayer + 1;
  if (isolatedNodes.length) {
    const startY = nodes.length ? bottom + 44 : PAD_Y;
    const list = [...isolatedNodes].sort(sortNodes);
    list.forEach((n, i) => {
      const col = i % GRID_COLS;
      const row = Math.floor(i / GRID_COLS);
      const x = PAD_X + col * GAP_X;
      const y = startY + row * GAP_Y;
      bottom = Math.max(bottom, y + NODE_H);
      nodes.push({ ...n, x, y, layer: isolatedBandLayer, ghost: false });
    });
  }
  // 断链目标幽灵节点（缺失端点）
  const ghostMap = new Map();
  const brokenEdgeCandidates = [];
  for (const b of brokenIn) {
    if (!b) continue;
    const info = ghostInfo(b);
    const sourceExists = info.sourceId && nodeById.has(info.sourceId);
    const targetExists = info.targetId && nodeById.has(info.targetId);
    if (!info.fromGhost && !sourceExists) continue;
    if (info.fromGhost && !targetExists) continue;
    if (!ghostMap.has(info.key)) {
      ghostMap.set(info.key, {
        key: info.key,
        id: '',
        ghost: true,
        category: info.category,
        biz_key: info.label,
        name: info.label,
        label: info.label,
        marker: '断链目标',
      });
    }
    brokenEdgeCandidates.push(info.fromGhost
      ? { from: info.key, to: info.targetId, relation: info.relation, kind: 'broken', ghost: true }
      : { from: info.sourceId, to: info.key, relation: info.relation, kind: 'broken', ghost: true });
  }
  const ghosts = [];
  const ghostList = [...ghostMap.values()].sort((a, b) => a.key.localeCompare(b.key));
  if (ghostList.length) {
    const startY = bottom > 0 ? bottom + 44 : PAD_Y;
    ghostList.forEach((g, i) => {
      const col = i % GRID_COLS;
      const row = Math.floor(i / GRID_COLS);
      const x = PAD_X + col * GAP_X;
      const y = startY + row * GAP_Y;
      bottom = Math.max(bottom, y + NODE_H);
      ghosts.push({ ...g, x, y, layer: -1 });
    });
  }
  const edges = [];
  const seenGhostEdge = new Set();
  for (const e of edgesIn) {
    edges.push({ from: e.from, to: e.to, relation: String(e.relation || ''), kind: e.in_cycle ? 'cycle' : 'normal', in_cycle: !!e.in_cycle });
  }
  for (const e of brokenEdgeCandidates) {
    const key = `${e.from}\u0000${e.to}\u0000${e.relation}`;
    if (seenGhostEdge.has(key)) continue;
    seenGhostEdge.add(key);
    edges.push({ ...e, in_cycle: false });
  }
  let width = 320;
  let height = 220;
  for (const n of [...nodes, ...ghosts]) {
    width = Math.max(width, n.x + NODE_W + PAD_X);
    height = Math.max(height, n.y + NODE_H + PAD_Y);
  }
  return {
    nodes,
    ghosts,
    edges,
    width,
    height,
    layer_count: maxLayer + 1,
    isolated_count: isolatedNodes.length,
    ghost_count: ghosts.length,
  };
}

/** 布局后的位置索引：节点 id 与幽灵 key 都映射为 { x, y, w, h } */
export function relationPositions(layout = {}) {
  const pos = new Map();
  for (const n of (Array.isArray(layout.nodes) ? layout.nodes : [])) pos.set(n.id, { x: n.x, y: n.y, w: NODE_W, h: NODE_H });
  for (const g of (Array.isArray(layout.ghosts) ? layout.ghosts : [])) pos.set(g.key, { x: g.x, y: g.y, w: NODE_W, h: NODE_H });
  return pos;
}

/** 边路径（贝塞尔曲线；同层/回边弧线绕行） */
export function relationEdgePath(edge, pos) {
  if (!edge) return '';
  const get = (key) => (pos && typeof pos.get === 'function' ? pos.get(key) : (pos ? pos[key] : null));
  const a = get(edge.from);
  const b = get(edge.to);
  if (!a || !b) return '';
  const sx = a.x + NODE_W;
  const sy = a.y + NODE_H / 2;
  const tx = b.x;
  const ty = b.y + NODE_H / 2;
  if (tx > sx + 8) {
    const dx = Math.max(28, (tx - sx) / 2);
    return `M ${sx} ${sy} C ${sx + dx} ${sy}, ${tx - dx} ${ty}, ${tx} ${ty}`;
  }
  const dy = edge.kind === 'broken' ? 28 : 38;
  const c1x = Math.max(sx, tx) + 52;
  const c2x = Math.min(sx, tx) - 52;
  return `M ${sx} ${sy} C ${c1x} ${sy + dy}, ${c2x} ${ty + dy}, ${tx} ${ty}`;
}

function escapeXml(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function clipText(v, max) {
  const s = String(v ?? '');
  return s.length > max ? s.slice(0, Math.max(1, max - 1)) + '…' : s;
}

/** 导出当前视图为独立 SVG（含节点/边/断链幽灵/高亮） */
export function buildRelationGraphExportSvg(layout = {}, opts = {}) {
  const nodes = Array.isArray(layout.nodes) ? layout.nodes : [];
  const ghosts = Array.isArray(layout.ghosts) ? layout.ghosts : [];
  const edges = Array.isArray(layout.edges) ? layout.edges : [];
  const width = Math.max(320, Number(layout.width) || 320);
  const height = Math.max(220, Number(layout.height) || 220);
  const highlight = opts.highlightId ? String(opts.highlightId) : '';
  const active = opts.activeIds ? new Set([...opts.activeIds].map(String)) : null;
  const pos = relationPositions(layout);
  const title = String(opts.title || '引用关系图');
  const out = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`);
  out.push(`<rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff"/>`);
  out.push(`<text x="16" y="20" font-size="13" font-weight="600" fill="#1f2328">${escapeXml(title)}</text>`);
  out.push(`<text x="16" y="36" font-size="11" fill="${MUTED}">${escapeXml(`${nodes.length} 资产 / ${ghosts.length} 断链目标 / ${edges.length} 边`)}</text>`);
  const edgeStroke = (e) => (e.kind === 'broken' || e.kind === 'cycle' ? DANGER : MUTED);
  for (const e of edges) {
    const d = relationEdgePath(e, pos);
    if (!d) continue;
    const dim = active && !(active.has(String(e.from)) && active.has(String(e.to)));
    const dash = e.kind === 'broken' ? ' stroke-dasharray="6 4"' : '';
    out.push(`<path d="${escapeXml(d)}" fill="none" stroke="${edgeStroke(e)}" stroke-width="${e.kind === 'normal' ? 1.4 : 1.9}" opacity="${dim ? 0.18 : 0.85}"${dash}/>`);
  }
  for (const n of nodes) {
    const isCycle = n.in_cycle || n.cycle;
    const isBroken = n.broken;
    const stroke = isCycle || isBroken ? DANGER : categoryColor(n.category);
    const dim = active && !active.has(String(n.id));
    const hl = highlight && String(n.id) === highlight;
    out.push(`<g opacity="${dim ? 0.25 : 1}"${hl ? ' data-highlight="1"' : ''}>`);
    out.push(`<rect x="${n.x}" y="${n.y}" width="${NODE_W}" height="${NODE_H}" rx="7" fill="#f6f8fa" stroke="${stroke}" stroke-width="${hl ? 2.6 : (isCycle ? 2 : 1.2)}"${isCycle ? ' stroke-dasharray="5 3"' : ''}/>`);
    out.push(`<text x="${n.x + 8}" y="${n.y + 19}" font-size="12" font-weight="600" fill="#1f2328">${escapeXml(clipText(n.name || n.biz_key || n.id, 18))}</text>`);
    out.push(`<text x="${n.x + 8}" y="${n.y + 35}" font-size="10" fill="#57606a">${escapeXml(clipText(`${n.category} · ${n.biz_key || n.id}`, 26))}</text>`);
    const flags = [];
    if (isBroken) flags.push('断链');
    if (isCycle) flags.push('成环');
    if (n.isolated) flags.push('孤立');
    if (flags.length) {
      out.push(`<text x="${n.x + 8}" y="${n.y + 48}" font-size="9" fill="${isCycle || isBroken ? DANGER : '#8a6d1b'}">${escapeXml(flags.join(' / '))}</text>`);
    }
    out.push('</g>');
  }
  for (const g of ghosts) {
    const dim = active && !active.has(String(g.key));
    out.push(`<g opacity="${dim ? 0.25 : 1}">`);
    out.push(`<rect x="${g.x}" y="${g.y}" width="${NODE_W}" height="${NODE_H}" rx="7" fill="#fff5f5" stroke="${DANGER}" stroke-width="1.4" stroke-dasharray="6 4"/>`);
    out.push(`<text x="${g.x + 8}" y="${g.y + 19}" font-size="11" font-weight="600" fill="${DANGER}">断链目标</text>`);
    out.push(`<text x="${g.x + 8}" y="${g.y + 36}" font-size="10" fill="#57606a">${escapeXml(clipText(`${g.category || '?'} · ${g.label || g.biz_key || ''}`, 26))}</text>`);
    out.push('</g>');
  }
  out.push('</svg>');
  return out.join('\n');
}
