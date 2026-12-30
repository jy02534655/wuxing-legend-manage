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

// ─── P2 会话 I（AB-PLAN-27）：筛选 / 子图 / 导出 / NPC 网格纯函数 ───

export function questChapterLabel(q) {
  const c = q && q.chapter;
  return c === null || c === undefined || c === '' ? '未分章' : `第 ${c} 章`;
}

/** 每个任务命中的异常标记：missing / cycle / retired（issues 缺省时也从前置图兜底推导） */
export function questIssueFlags(quests = [], issues = []) {
  const list = Array.isArray(quests) ? quests : [];
  const byKey = new Map(list.map((q) => [String(q.biz_key ?? q.quest_id ?? ''), q]));
  const flags = new Map();
  const add = (k, code) => {
    const key = String(k);
    if (!byKey.has(key)) return;
    if (!flags.has(key)) flags.set(key, new Set());
    flags.get(key).add(code);
  };
  for (const it of (Array.isArray(issues) ? issues : [])) {
    if (!it) continue;
    if (it.code === 'cycle') {
      for (const k of (Array.isArray(it.cycle) ? it.cycle : [])) add(k, 'cycle');
      if (it.quest) add(it.quest, 'cycle');
    } else if (it.code === 'missing' && it.quest) {
      add(it.quest, 'missing');
    }
  }
  const preOf = (k) => {
    const q = byKey.get(k);
    return Array.isArray(q && q.prerequisites) ? q.prerequisites.map(String) : [];
  };
  for (const [k, q] of byKey.entries()) {
    for (const p of preOf(k)) if (!byKey.has(p)) add(k, 'missing');
    if (q && q.retired) add(k, 'retired');
  }
  // DFS 兜底成环（调用方漏传 issues 时仍能筛选成环）
  const color = new Map();
  const stack = [];
  const visit = (k) => {
    color.set(k, 1);
    stack.push(k);
    for (const p of preOf(k)) {
      if (!byKey.has(p)) continue;
      if (color.get(p) === 1) {
        const idx = stack.indexOf(p);
        for (const x of stack.slice(idx)) add(x, 'cycle');
      } else if (!color.get(p)) visit(p);
    }
    stack.pop();
    color.set(k, 2);
  };
  for (const k of byKey.keys()) if (!color.get(k)) visit(k);
  return flags;
}

/**
 * 按条件筛选任务 key 列表。filters:
 * chapter（'第 1 章' 或 '1' / '未分章'）、minLevel、maxLevel、giver（发布 NPC）、
 * anomaly（'missing' | 'cycle' | 'retired' | 'any'）。
 */
export function filterQuestKeys(quests = [], issues = [], filters = {}) {
  const list = Array.isArray(quests) ? quests : [];
  const f = filters && typeof filters === 'object' ? filters : {};
  const flags = questIssueFlags(list, issues);
  const chapter = f.chapter === null || f.chapter === undefined ? '' : String(f.chapter).trim();
  const num = (v) => (v === '' || v === null || v === undefined ? null : Number(v));
  const minLevel = num(f.minLevel);
  const maxLevel = num(f.maxLevel);
  const giver = String(f.giver ?? f.npc ?? '').trim();
  const anomaly = String(f.anomaly ?? '').trim();
  const out = [];
  for (const q of list) {
    const key = String(q.biz_key ?? q.quest_id ?? '');
    if (!key) continue;
    if (chapter) {
      const label = questChapterLabel(q);
      const rawChapter = q.chapter === null || q.chapter === undefined ? '' : String(q.chapter);
      if (label !== chapter && rawChapter !== chapter) continue;
    }
    const lvRaw = q.min_level;
    const lv = lvRaw === null || lvRaw === undefined || lvRaw === '' ? null : Number(lvRaw);
    if (Number.isFinite(minLevel) && (lv === null || !Number.isFinite(lv) || lv < minLevel)) continue;
    if (Number.isFinite(maxLevel) && (lv === null || !Number.isFinite(lv) || lv > maxLevel)) continue;
    if (giver && String(q.giver_npc ?? '') !== giver) continue;
    if (anomaly) {
      const hit = flags.get(key);
      if (anomaly === 'any') { if (!hit || !hit.size) continue; }
      else if (!hit || !hit.has(anomaly)) continue;
    }
    out.push(key);
  }
  return out.sort((a, b) => a.localeCompare(b, 'zh-CN'));
}

/** 双击节点聚焦子图：前置链（递归前置）+ 后续链（递归后续）+ 后续链所需前置闭包 */
export function buildQuestSubgraph(quests = [], issues = [], focusKey = '') {
  const list = Array.isArray(quests) ? quests : [];
  const byKey = new Map(list.map((q) => [String(q.biz_key ?? q.quest_id ?? ''), q]));
  const focus = String(focusKey ?? '');
  if (!focus || !byKey.has(focus)) return { focus, keys: [], quests: [], issues: [] };
  const preOf = (k) => {
    const q = byKey.get(k);
    return (Array.isArray(q && q.prerequisites) ? q.prerequisites.map(String) : []).filter((p) => byKey.has(p));
  };
  const children = new Map();
  for (const k of byKey.keys()) children.set(k, []);
  for (const k of byKey.keys()) for (const p of preOf(k)) children.get(p).push(k);
  const preClosure = (seed) => {
    const seen = new Set();
    const stack = [seed];
    while (stack.length) {
      const k = stack.pop();
      for (const p of preOf(k)) if (!seen.has(p)) { seen.add(p); stack.push(p); }
    }
    return seen;
  };
  const postClosure = (seed) => {
    const seen = new Set();
    const stack = [seed];
    while (stack.length) {
      const k = stack.pop();
      for (const c of (children.get(k) || [])) if (!seen.has(c)) { seen.add(c); stack.push(c); }
    }
    return seen;
  };
  const include = new Set([focus, ...preClosure(focus), ...postClosure(focus)]);
  // 把后续链节点的其它前置也纳入，避免子图布局把已有前置误画成断链幽灵
  for (const k of [...include]) for (const p of preClosure(k)) include.add(p);
  const keys = [...include].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  const keySet = new Set(keys);
  const relevantIssues = (Array.isArray(issues) ? issues : []).filter((it) => {
    if (!it) return false;
    if (it.quest && keySet.has(String(it.quest))) return true;
    return Array.isArray(it.cycle) && it.cycle.some((k) => keySet.has(String(k)));
  });
  return { focus, keys, quests: keys.map((k) => byKey.get(k)), issues: relevantIssues };
}

/** 边路径（组件与导出共用） */
export function questEdgePath(edge, posByKey, ghosts = []) {
  if (!edge) return '';
  const getPos = (k) => (posByKey instanceof Map ? posByKey.get(k) : (posByKey && posByKey[k]));
  const from = getPos(edge.from) || (Array.isArray(ghosts) ? ghosts.find((g) => g.key === edge.from) : null);
  const to = getPos(edge.to);
  if (!from || !to) return '';
  const x1 = from.x + NODE_W;
  const y1 = from.y + NODE_H / 2;
  const x2 = to.x;
  const y2 = to.y + NODE_H / 2;
  const dx = Math.max(40, Math.abs(x2 - x1) * 0.45);
  if (x2 <= x1) {
    const bendY = Math.max(y1, y2) + NODE_H / 2 + 18;
    return `M ${x1} ${y1} C ${x1 + 60} ${y1} ${x1 + 60} ${bendY} ${(x1 + x2) / 2} ${bendY} S ${x2 - 60} ${y2} ${x2} ${y2}`;
  }
  return `M ${x1} ${y1} C ${x1 + dx} ${y1} ${x2 - dx} ${y2} ${x2} ${y2}`;
}

function escapeXml(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

/** 前端离线导出的独立 SVG（不依赖 DOM，可直接打开）。opts: { activeKeys, highlightKey, title } */
export function buildGraphExportSvg(layout = {}, opts = {}) {
  const l = layout || {};
  const nodes = Array.isArray(l.nodes) ? l.nodes : [];
  const edges = Array.isArray(l.edges) ? l.edges : [];
  const ghosts = Array.isArray(l.ghosts) ? l.ghosts : [];
  const width = Math.max(Number(l.width) || 0, 100);
  const height = Math.max(Number(l.height) || 0, 100);
  const pos = new Map(nodes.map((n) => [n.key, n]));
  const active = opts.activeKeys
    ? (opts.activeKeys instanceof Set ? opts.activeKeys : new Set(opts.activeKeys))
    : null;
  const out = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`);
  out.push(`  <title>${escapeXml(opts.title || '任务连线图')}</title>`);
  out.push('  <defs>');
  out.push('    <marker id="qg-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#64748b"/></marker>');
  out.push('    <marker id="qg-arrow-danger" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#dc2626"/></marker>');
  out.push('  </defs>');
  out.push(`  <rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff"/>`);
  for (const e of edges) {
    const d = questEdgePath(e, pos, ghosts);
    if (!d) continue;
    const danger = e.kind === 'missing' || e.kind === 'cycle';
    const dim = active && !(active.has(e.from) && active.has(e.to));
    const stroke = danger ? '#dc2626' : '#64748b';
    const dash = e.kind === 'missing' ? ' stroke-dasharray="6 4"' : '';
    const sw = e.kind === 'cycle' ? 2 : (e.kind === 'missing' ? 1.8 : 1.4);
    out.push(`  <path d="${escapeXml(d)}" fill="none" stroke="${stroke}" stroke-width="${sw}"${dash} opacity="${dim ? 0.25 : 0.85}" marker-end="url(#${danger ? 'qg-arrow-danger' : 'qg-arrow'})"/>`);
  }
  for (const gnode of ghosts) {
    out.push(`  <g opacity="0.95"><rect x="${gnode.x}" y="${gnode.y}" width="${NODE_W}" height="${NODE_H}" rx="7" fill="#fff5f5" stroke="#dc2626" stroke-width="2" stroke-dasharray="6 4"/>`);
    out.push(`    <text x="${gnode.x + 9}" y="${gnode.y + 22}" font-size="13" font-weight="600" fill="#dc2626">缺失：${escapeXml(gnode.key)}</text>`);
    out.push(`    <text x="${gnode.x + 9}" y="${gnode.y + 42}" font-size="11" fill="#64748b">前置任务不存在（断链）</text></g>`);
  }
  for (const n of nodes) {
    const q = n.quest || {};
    const dim = active && !active.has(n.key);
    const isCycle = !!n.inCycle;
    const isRetired = !!q.retired;
    const highlight = opts.highlightKey && String(opts.highlightKey) === String(n.key);
    const fill = isCycle ? '#fff5f5' : (highlight ? '#fff7e6' : '#f8fafc');
    const stroke = isCycle ? '#dc2626' : (highlight ? '#c9a24b' : '#cbd5e1');
    const titleText = String(q.title || n.key).slice(0, 18);
    const lv = q.min_level !== null && q.min_level !== undefined ? `Lv${q.min_level}${q.max_level ? `-${q.max_level}` : ''}` : '';
    const npc = Array.isArray(n.missingNpc) && n.missingNpc.length ? `未找到 NPC：${n.missingNpc.join(', ')}` : `发布：${q.giver_npc || '—'}`;
    out.push(`  <g opacity="${dim ? 0.35 : 1}">`);
    out.push(`    <rect x="${n.x}" y="${n.y}" width="${NODE_W}" height="${NODE_H}" rx="7" fill="${fill}" stroke="${stroke}" stroke-width="${isCycle ? 2 : 1}"${isRetired ? ' stroke-dasharray="4 3"' : ''}/>`);
    out.push(`    <text x="${n.x + 9}" y="${n.y + 20}" font-size="13" font-weight="600" fill="#0f172a">${escapeXml(titleText)}</text>`);
    out.push(`    <text x="${n.x + 9}" y="${n.y + 38}" font-size="11" fill="#475569">${escapeXml(n.key)} ${escapeXml(lv)}${isCycle ? ' 成环' : ''}${isRetired ? ' 停用' : ''}${q.repeatable ? ' 可重复' : ''}</text>`);
    out.push(`    <text x="${n.x + 9}" y="${n.y + 54}" font-size="11" fill="${Array.isArray(n.missingNpc) && n.missingNpc.length ? '#dc2626' : '#475569'}">${escapeXml(npc)}</text>`);
    out.push(`    <text x="${n.x + 9}" y="${n.y + 70}" font-size="11" fill="#64748b">目标 ${q.objective_count ?? (Array.isArray(q.objectives) ? q.objectives.length : 0)} · ${q.reward?.gold ?? q.rewards?.gold ?? 0} 金 / ${q.reward?.xp ?? q.rewards?.xp ?? 0} 经验</text>`);
    out.push('  </g>');
  }
  out.push('</svg>');
  return out.join('\n');
}

/** NPC 网格坐标 → 真实画布点与百分比；无有效 grid / 宽高时返回 null（不伪造） */
export function npcGridPoint(grid, gridW, gridH) {
  const w = Number(gridW);
  const h = Number(gridH);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null;
  if (!Array.isArray(grid) || grid.length < 2) return null;
  const gx = Number(grid[0]);
  const gy = Number(grid[1]);
  if (!Number.isFinite(gx) || !Number.isFinite(gy)) return null;
  const x = Math.min(Math.max(gx, 0), w);
  const y = Math.min(Math.max(gy, 0), h);
  return {
    x, y,
    px: Number(((x / w) * 100).toFixed(4)),
    py: Number(((y / h) * 100).toFixed(4)),
    gridW: w, gridH: h,
  };
}

/** 按真实 map_id / biz_key 在地图索引中匹配；未匹配返回 null */
export function findNpcMap(maps, mapId) {
  const id = String(mapId ?? '').trim();
  if (!id) return null;
  const normalize = (m) => {
    if (!m) return null;
    const data = m.data && typeof m.data === 'object' ? m.data : {};
    const cols = m.cols && typeof m.cols === 'object' ? m.cols : {};
    const bizKey = String(m.biz_key ?? m.bizKey ?? m.key ?? data.map_id ?? '');
    const realMapId = String(m.map_id ?? data.map_id ?? m.biz_key ?? '');
    const gw = Number(m.grid_w ?? cols.grid_w ?? data.grid_w);
    const gh = Number(m.grid_h ?? cols.grid_h ?? data.grid_h);
    if (!bizKey && !realMapId) return null;
    return {
      biz_key: bizKey || realMapId,
      map_id: realMapId || bizKey,
      grid_w: Number.isFinite(gw) ? gw : 0,
      grid_h: Number.isFinite(gh) ? gh : 0,
      title: m.title || m.name || data.title_text || bizKey || realMapId,
    };
  };
  const matches = (n) => n && (n.map_id === id || n.biz_key === id);
  if (maps instanceof Map) {
    if (maps.has(id)) { const n = normalize(maps.get(id)); if (n) return n; }
    for (const v of maps.values()) { const n = normalize(v); if (matches(n)) return n; }
    return null;
  }
  if (Array.isArray(maps)) {
    for (const m of maps) { const n = normalize(m); if (matches(n)) return n; }
    return null;
  }
  if (maps && typeof maps === 'object') {
    if (maps[id]) { const n = normalize(maps[id]); if (n) return n; }
    for (const v of Object.values(maps)) { const n = normalize(v); if (matches(n)) return n; }
  }
  return null;
}
