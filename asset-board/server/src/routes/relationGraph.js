// relationGraph.js — P2 CA / AB-PLAN-95 / AB-REQ-99：全局引用拓扑只读接口（GET /api/relation-graph）
//
// 口径与 core/relations.js 一致：from = 引用方，to = 被引用方，relation = 引用字段路径。
// 有效边来自 asset_relation（core/relations.js rebuildRelations 维护）；断链分两类：
//   1) dangling_relation：asset_relation 行端点已不存在（悬空关系行）；
//   2) missing_reference：asset.data 中的引用槽位（与 relations.js slotsOf 同一套槽位）解析不到目标资产。
// 本模块只读：不写任何表、不返回 asset.data 全量字段；节点/边/清单均为紧凑字段且有数量上界。
// 挂载（由 C 在 server/src/index.js 增加一行）：app.use('/api', relationGraphRoutes);
import express from 'express';
import { withProject, badRequest } from './_ctx.js';

const r = express.Router();

export const MAX_DEPTH = 6;
export const DEFAULT_DEPTH = 2;
export const MAX_LIMIT = 500;
export const DEFAULT_LIMIT = 200;
export const MAX_CATEGORIES = 16;
export const MAX_CYCLES = 50;
export const MAX_BROKEN = 200;
export const MAX_ISOLATED = 200;
export const MAX_EDGES = 2000;
export const MAX_SCAN_ASSETS = 20000;

const CATEGORY_RE = /^[A-Za-z0-9_]{1,64}$/;
const FOCUS_RE = /^[A-Za-z0-9_.:-]{1,128}$/;

// 任务目标类型 → 被引用分类（与 core/relations.js / crossValidators 一致）
const OBJECTIVE_TARGET = {
  kill: 'monster',
  collect: 'item',
  talk: 'npc',
  explore: 'map',
  learn_skill: 'skill',
  skill_train: 'skill',
  equip_count: 'item',
};

// 与 core/relations.js slotsOf 同口径的引用槽位（只读扫描未解析引用，不写回 data）
function referenceSlotsOf(category, data) {
  const out = [];
  const scalar = (target, field, get) => out.push({ mode: 'scalar', target, field, get });
  const valueList = (target, field, get) => out.push({ mode: 'valueList', target, field, get });
  const objectList = (field, get, targetOf, valueOf) => out.push({ mode: 'objectList', field, get, targetOf, valueOf });
  if (category === 'quest') {
    scalar('npc', 'giver_npc', () => data.giver_npc);
    scalar('npc', 'turn_in_npc', () => data.turn_in_npc);
    if (Array.isArray(data.prerequisites)) valueList('quest', 'prerequisites', () => data.prerequisites);
    if (Array.isArray(data.objectives)) {
      objectList('objectives.target_id', () => data.objectives,
        (el) => OBJECTIVE_TARGET[String((el && el.kind) || '')] || '',
        (el) => (el.target_id !== undefined ? el.target_id : el.target));
    }
    const items = data.rewards && Array.isArray(data.rewards.items) ? data.rewards.items : null;
    if (items) objectList('rewards.items', () => items, () => 'item', (el) => el.item_id);
  } else if (category === 'npc') {
    if (Array.isArray(data.services)) {
      objectList('services.shop_id', () => data.services, () => 'shop', (el) => el.shop_id);
    }
    if (Array.isArray(data.dialogue_entries)) {
      objectList('dialogue_entries.conditions.quest_id', () => data.dialogue_entries,
        (el) => (el && el.conditions && el.conditions.quest_id ? 'quest' : ''),
        (el) => (el && el.conditions ? el.conditions.quest_id : undefined));
    }
  } else if (category === 'shop') {
    scalar('npc', 'npc_id', () => data.npc_id);
    if (Array.isArray(data.stock_template)) valueList('item', 'stock_template', () => data.stock_template);
  } else if (category === 'treasure') {
    scalar('map', 'map_id', () => data.map_id);
  } else if (category === 'map') {
    if (Array.isArray(data.external_links)) {
      objectList('external_links.target_map', () => data.external_links, () => 'map', (el) => el.target_map);
    }
    if (Array.isArray(data.spawn_regions)) {
      for (const region of data.spawn_regions) {
        if (!region || !Array.isArray(region.pool)) continue;
        objectList('spawn_regions.pool.kind', () => region.pool, () => 'monster', (el) => el.kind);
      }
    }
  }
  return out;
}

function monsterKindOf(key) {
  return String(key).replace(/^mob_/, '').replace(/_\d+$/, '');
}

function parseBool(v, field, res) {
  if (v === undefined || v === null || v === '') return false;
  const s = String(v);
  if (s === '1' || s === 'true') return true;
  if (s === '0' || s === 'false') return false;
  badRequest(res, [{ field, message: `${field} 仅支持 0|1|true|false` }]);
  return null;
}

function parseParams(req, res) {
  const q = req.query || {};
  const single = (name, raw) => {
    if (raw === undefined || raw === null) return undefined;
    if (Array.isArray(raw)) {
      badRequest(res, [{ field: name, message: `${name} 只接受单个值` }]);
      return null;
    }
    return String(raw).trim();
  };
  let depth = DEFAULT_DEPTH;
  const depthRaw = single('depth', q.depth);
  if (depthRaw === null) return null;
  if (depthRaw !== undefined && depthRaw !== '') {
    if (!/^\d+$/.test(depthRaw)) {
      badRequest(res, [{ field: 'depth', message: `depth 需为 1-${MAX_DEPTH} 的整数` }]);
      return null;
    }
    depth = Number(depthRaw);
    if (depth < 1 || depth > MAX_DEPTH) {
      badRequest(res, [{ field: 'depth', message: `depth 需为 1-${MAX_DEPTH} 的整数` }]);
      return null;
    }
  }
  let limit = DEFAULT_LIMIT;
  const limitRaw = single('limit', q.limit);
  if (limitRaw === null) return null;
  if (limitRaw !== undefined && limitRaw !== '') {
    if (!/^\d+$/.test(limitRaw)) {
      badRequest(res, [{ field: 'limit', message: `limit 需为 1-${MAX_LIMIT} 的整数` }]);
      return null;
    }
    limit = Number(limitRaw);
    if (limit < 1 || limit > MAX_LIMIT) {
      badRequest(res, [{ field: 'limit', message: `limit 需为 1-${MAX_LIMIT} 的整数` }]);
      return null;
    }
  }
  let categories = [];
  const catRaw = single('category', q.category);
  if (catRaw === null) return null;
  if (catRaw !== undefined && catRaw !== '') {
    categories = catRaw.split(',').map((s) => s.trim()).filter(Boolean);
    if (!categories.length || categories.length > MAX_CATEGORIES) {
      badRequest(res, [{ field: 'category', message: `category 支持 1-${MAX_CATEGORIES} 个逗号分隔分类` }]);
      return null;
    }
    const bad = categories.find((c) => !CATEGORY_RE.test(c));
    if (bad) {
      badRequest(res, [{ field: 'category', message: `非法分类：${bad}` }]);
      return null;
    }
    categories = [...new Set(categories)];
  }
  const isolatedRaw = single('isolated', q.isolated);
  if (isolatedRaw === null) return null;
  const isolated = parseBool(isolatedRaw, 'isolated', res);
  if (isolated === null) return null;
  const brokenRaw = single('broken', q.broken);
  if (brokenRaw === null) return null;
  const broken = parseBool(brokenRaw, 'broken', res);
  if (broken === null) return null;
  let focus = '';
  const focusRaw = single('focus', q.focus);
  if (focusRaw === null) return null;
  if (focusRaw !== undefined && focusRaw !== '') {
    if (!FOCUS_RE.test(focusRaw)) {
      badRequest(res, [{ field: 'focus', message: 'focus 需为资产 id（字母数字 _ . : -）' }]);
      return null;
    }
    focus = focusRaw;
  }
  return { depth, limit, categories, isolated, broken, focus };
}

// 迭代 Tarjan：返回强连通分量（含单点），用于成环检测
function stronglyConnected(nodeIds, edges) {
  const adj = new Map();
  for (const id of nodeIds) adj.set(id, []);
  for (const e of edges) {
    if (adj.has(e.from) && adj.has(e.to)) adj.get(e.from).push(e.to);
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

function findCycles(nodeIds, edges) {
  const { comps } = stronglyConnected(nodeIds, edges);
  const selfLoop = new Set();
  for (const e of edges) if (e.from === e.to) selfLoop.add(e.from);
  const cycles = [];
  for (const comp of comps) {
    if (comp.length > 1) cycles.push([...comp].sort());
    else if (selfLoop.has(comp[0])) cycles.push([comp[0]]);
  }
  cycles.sort((a, b) => a[0].localeCompare(b[0]));
  return cycles;
}

function buildProjectGraph(project, db) {
  const assets = db.prepare('SELECT id, category, biz_key, name, subtype, status, data FROM asset WHERE project_id = ? ORDER BY category, biz_key, id').all(project.id);
  const relations = db.prepare('SELECT from_id, to_id, relation FROM asset_relation WHERE project_id = ? ORDER BY from_id, to_id, relation').all(project.id);
  const assetById = new Map();
  const byCat = new Map();
  for (const a of assets) {
    const compact = {
      id: String(a.id),
      category: String(a.category || ''),
      biz_key: String(a.biz_key || ''),
      name: String(a.name || ''),
      subtype: String(a.subtype || ''),
      status: String(a.status || ''),
    };
    assetById.set(compact.id, compact);
    if (!byCat.has(compact.category)) byCat.set(compact.category, new Map());
    byCat.get(compact.category).set(compact.biz_key, compact.id);
  }
  const idOf = (cat, key) => {
    const m = byCat.get(cat);
    return m ? (m.get(String(key)) || null) : null;
  };
  const kindIndex = new Map();
  for (const a of assets) {
    if (a.category !== 'monster') continue;
    const k = monsterKindOf(a.biz_key);
    if (!kindIndex.has(k)) kindIndex.set(k, []);
    kindIndex.get(k).push(String(a.id));
  }
  const origIndex = new Map();
  const parsedData = [];
  for (const a of assets) {
    if (parsedData.length >= MAX_SCAN_ASSETS) break;
    let data;
    try { data = JSON.parse(a.data || '{}'); } catch { data = null; }
    if (!data || typeof data !== 'object' || Array.isArray(data)) continue;
    parsedData.push({ asset: a, data });
    if (a.category !== 'item') continue;
    if (data.original_item_id !== undefined && data.original_item_id !== null) {
      origIndex.set('original_' + data.original_item_id, String(a.id));
    }
  }
  const resolveMonster = (value) => {
    const exact = idOf('monster', value);
    if (exact) return exact;
    const ids = kindIndex.get(String(value));
    return ids && ids.length === 1 ? ids[0] : null;
  };
  const resolve = (target, value) => {
    if (target === 'monster') return resolveMonster(value);
    return idOf(target, value) || origIndex.get(String(value)) || null;
  };

  // 有效边 + 悬空关系行（断链）
  const edgeMap = new Map();
  const broken = [];
  for (const rel of relations) {
    const from = String(rel.from_id || '');
    const to = String(rel.to_id || '');
    const relation = String(rel.relation || '');
    if (!from || !to) continue;
    if (!assetById.has(from) || !assetById.has(to)) {
      const fa = assetById.get(from);
      broken.push({
        kind: 'dangling_relation',
        from_id: from,
        from_category: fa ? fa.category : '',
        from_biz_key: fa ? fa.biz_key : '',
        relation,
        target_category: assetById.has(to) ? assetById.get(to).category : '',
        value: to,
        to_id: to,
      });
      continue;
    }
    if (from === to) continue;
    const key = from + '\u0000' + to + '\u0000' + relation;
    if (!edgeMap.has(key)) edgeMap.set(key, { from, to, relation });
  }
  const edges = [...edgeMap.values()];

  // data 中未解析引用（与 core/relations.js 同槽位）
  let scanTruncated = false;
  if (assets.length > MAX_SCAN_ASSETS) scanTruncated = true;
  for (const { asset, data } of parsedData) {
    if (broken.length >= MAX_BROKEN * 5) { scanTruncated = true; break; }
    for (const slot of referenceSlotsOf(asset.category, data)) {
      if (slot.mode === 'scalar') {
        const v = slot.get();
        if (v === undefined || v === null || v === '') continue;
        if (!resolve(slot.target, v)) {
          broken.push({
            kind: 'missing_reference',
            from_id: String(asset.id),
            from_category: String(asset.category),
            from_biz_key: String(asset.biz_key),
            relation: slot.field,
            target_category: slot.target,
            value: String(v),
            to_id: '',
          });
        }
      } else if (slot.mode === 'valueList') {
        const arr = slot.get();
        if (!Array.isArray(arr)) continue;
        for (const v of arr) {
          if (v === undefined || v === null || v === '') continue;
          if (!resolve(slot.target, v)) {
            broken.push({
              kind: 'missing_reference',
              from_id: String(asset.id),
              from_category: String(asset.category),
              from_biz_key: String(asset.biz_key),
              relation: slot.field,
              target_category: slot.target,
              value: String(v),
              to_id: '',
            });
          }
        }
      } else {
        const arr = slot.get();
        if (!Array.isArray(arr)) continue;
        for (const el of arr) {
          const t = slot.targetOf(el);
          const v = slot.valueOf(el);
          if (!t || v === undefined || v === null || v === '') continue;
          if (!resolve(t, v)) {
            broken.push({
              kind: 'missing_reference',
              from_id: String(asset.id),
              from_category: String(asset.category),
              from_biz_key: String(asset.biz_key),
              relation: slot.field,
              target_category: t,
              value: String(v),
              to_id: '',
            });
          }
        }
      }
    }
  }

  const inDegree = new Map();
  const outDegree = new Map();
  for (const a of assets) { inDegree.set(a.id, 0); outDegree.set(a.id, 0); }
  for (const e of edges) {
    outDegree.set(e.from, (outDegree.get(e.from) || 0) + 1);
    inDegree.set(e.to, (inDegree.get(e.to) || 0) + 1);
  }
  const cycles = findCycles([...assetById.keys()], edges);
  const cycleNodeIds = new Set();
  const cycleOf = new Map();
  for (let i = 0; i < cycles.length; i++) {
    for (const id of cycles[i]) { cycleNodeIds.add(id); cycleOf.set(id, i); }
  }
  const brokenNodeIds = new Set();
  for (const b of broken) {
    if (b.from_id && assetById.has(b.from_id)) brokenNodeIds.add(b.from_id);
    if (b.to_id && assetById.has(b.to_id)) brokenNodeIds.add(b.to_id);
  }
  const nodes = assets.map((a) => ({
    id: String(a.id),
    category: String(a.category || ''),
    biz_key: String(a.biz_key || ''),
    name: String(a.name || ''),
    subtype: String(a.subtype || ''),
    status: String(a.status || ''),
    in_degree: inDegree.get(a.id) || 0,
    out_degree: outDegree.get(a.id) || 0,
    isolated: (inDegree.get(a.id) || 0) === 0 && (outDegree.get(a.id) || 0) === 0,
    broken: brokenNodeIds.has(a.id),
    in_cycle: cycleNodeIds.has(a.id),
  }));
  const categoryStats = new Map();
  const statOf = (cat) => {
    if (!categoryStats.has(cat)) {
      categoryStats.set(cat, { category: cat, assets: 0, edges_out: 0, edges_in: 0, internal: 0, isolated: 0, broken: 0, cycle_nodes: 0 });
    }
    return categoryStats.get(cat);
  };
  for (const n of nodes) {
    const st = statOf(n.category);
    st.assets += 1;
    if (n.isolated) st.isolated += 1;
    if (n.in_cycle) st.cycle_nodes += 1;
  }
  for (const e of edges) {
    const fc = assetById.get(e.from).category;
    const tc = assetById.get(e.to).category;
    statOf(fc).edges_out += 1;
    statOf(tc).edges_in += 1;
    if (fc === tc) statOf(fc).internal += 1;
  }
  for (const b of broken) {
    const cat = b.from_category || b.target_category || '';
    if (cat) statOf(cat).broken += 1;
  }
  return {
    nodes,
    edges,
    broken,
    cycles,
    cycleOf,
    assetById,
    categoryStats: [...categoryStats.values()].sort((a, b) => a.category.localeCompare(b.category)),
    scanTruncated,
  };
}

function egoIds(graph, focus, depth) {
  if (!graph.assetById.has(focus)) return null;
  const adj = new Map();
  for (const e of graph.edges) {
    if (!adj.has(e.from)) adj.set(e.from, []);
    if (!adj.has(e.to)) adj.set(e.to, []);
    adj.get(e.from).push(e.to);
    adj.get(e.to).push(e.from);
  }
  const visited = new Set([focus]);
  let frontier = [focus];
  for (let d = 0; d < depth && frontier.length; d++) {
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
  return visited;
}

export function buildRelationGraphPayload(project, db, params) {
  const graph = buildProjectGraph(project, db);
  const { depth, limit, categories, isolated, broken, focus } = params;
  const catSet = new Set(categories);
  const allIds = new Set(graph.assetById.keys());
  let allowed = new Set(allIds);
  let depthApplied = false;
  if (focus) {
    const ego = egoIds(graph, focus, depth);
    if (!ego) return null;
    allowed = ego;
    depthApplied = true;
  }
  if (catSet.size) {
    const next = new Set();
    for (const id of allowed) {
      const a = graph.assetById.get(id);
      if (a && catSet.has(a.category)) next.add(id);
    }
    allowed = next;
  }
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
  const anyAnomaly = isolated || broken;
  if (anyAnomaly) {
    const next = new Set();
    for (const id of allowed) {
      const n = nodeById.get(id);
      if (!n) continue;
      if (isolated && n.isolated) next.add(id);
      if (broken && n.broken) next.add(id);
    }
    allowed = next;
  }

  // 节点排序 + 上限截断
  const allAllowedNodes = [...allowed]
    .map((id) => nodeById.get(id))
    .filter(Boolean)
    .sort((a, b) => a.category.localeCompare(b.category) || a.biz_key.localeCompare(b.biz_key) || a.id.localeCompare(b.id));
  const returnedNodes = allAllowedNodes.slice(0, limit);
  const returnedIds = new Set(returnedNodes.map((n) => n.id));

  const candidateEdges = graph.edges
    .filter((e) => allowed.has(e.from) && allowed.has(e.to))
    .sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to) || a.relation.localeCompare(b.relation));
  const returnedEdges = [];
  for (const e of candidateEdges) {
    if (!returnedIds.has(e.from) || !returnedIds.has(e.to)) continue;
    if (returnedEdges.length >= MAX_EDGES) break;
    returnedEdges.push({
      from: e.from,
      to: e.to,
      relation: e.relation,
      in_cycle: graph.cycleOf.has(e.from) && graph.cycleOf.get(e.from) === graph.cycleOf.get(e.to),
    });
  }

  // 清单：孤立按分类范围；断链按分类范围；环按当前取值范围
  const isolatedAll = graph.nodes.filter((n) => (!catSet.size || catSet.has(n.category)) && n.isolated);
  const isolatedList = isolatedAll.slice(0, Math.min(limit, MAX_ISOLATED)).map((n) => ({
    id: n.id, category: n.category, biz_key: n.biz_key, name: n.name,
  }));
  const brokenScoped = graph.broken.filter((b) => !catSet.size || catSet.has(b.from_category) || catSet.has(b.target_category));
  const brokenList = brokenScoped.slice(0, Math.min(limit, MAX_BROKEN));
  const cyclesScoped = graph.cycles.filter((cycle) => {
    if (focus || anyAnomaly) return cycle.every((id) => allowed.has(id));
    if (catSet.size) return cycle.every((id) => catSet.has(nodeById.get(id)?.category));
    return true;
  });
  const cyclesList = cyclesScoped.slice(0, MAX_CYCLES);

  const isolatedTotal = isolatedAll.length;
  const brokenTotal = brokenScoped.length;
  const truncated = {
    nodes: allAllowedNodes.length > returnedNodes.length,
    edges: candidateEdges.length > returnedEdges.length,
    isolated: isolatedTotal > isolatedList.length,
    broken: brokenTotal > brokenList.length,
    cycles: cyclesScoped.length > cyclesList.length,
    scan: graph.scanTruncated,
  };

  return {
    generated_at: new Date().toISOString(),
    project_id: project.id,
    read_only: true,
    source: 'asset_relation+asset',
    query: {
      depth,
      limit,
      category: categories,
      isolated,
      broken,
      focus,
      depth_applied: depthApplied,
    },
    stats: {
      asset_total: graph.nodes.length,
      edge_total: graph.edges.length,
      category_count: graph.categoryStats.length,
      isolated_total: isolatedTotal,
      broken_total: brokenTotal,
      cycle_count: graph.cycles.length,
      cycle_node_count: graph.cycles.reduce((n, c) => n + c.length, 0),
      nodes_returned: returnedNodes.length,
      edges_returned: returnedEdges.length,
      truncated,
      categories: graph.categoryStats,
    },
    nodes: returnedNodes,
    edges: returnedEdges,
    isolated: isolatedList,
    broken: brokenList,
    cycles: cyclesList,
  };
}

r.get('/relation-graph', (req, res) => withProject(req, res, (project, db) => {
  const params = parseParams(req, res);
  if (!params) return undefined;
  const payload = buildRelationGraphPayload(project, db, params);
  if (!payload) return undefined;
  return payload;
}));

export default r;
