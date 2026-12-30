// tests/relation_graph.test.mjs — 会话 CA（AB-PLAN-95 / AB-REQ-99 / A201）
// 端口 5221（RELATION_GRAPH_TEST_PORT 可覆盖）；隔离临时项目（自建库/夹具，不触碰真实项目）。
// 覆盖：环检测（Tarjan）、孤立/断链标记、分类聚合、筛选、聚焦子图、分层布局与 SVG 导出、
//       只读路由 GET /api/relation-graph 契约（参数有界/不返回 data/零写入）、refs 降级数据源、
//       组件/页面静态契约与 SFC 编译、交接文档挂载说明。
// 用法：node asset-board/tests/relation_graph.test.mjs
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  NODE_W, NODE_H, MAX_DEPTH, categoryColor,
  normalizeRelationGraph, markAnomalies, detectCycles, fromRefsPayload,
  aggregateByCategory, filterRelationGraph, buildEgoSubgraph,
  layoutRelationGraph, relationPositions, relationEdgePath, buildRelationGraphExportSvg,
} from '../web/src/lib/relationGraph.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const WEB = path.join(ROOT, 'web', 'src');
const DOCS = path.resolve(ROOT, '..', 'docs');
const DOC_SELF = path.join(DOCS, '交接-P2-CA到C.md');
const PORT = Number(process.env.RELATION_GRAPH_TEST_PORT || 5221);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-ca95-'));
process.env.ASSETBOARD_DATA_DIR = DATA_DIR;
const PROJECT_ID = 'proj_relation_graph_test';
const PROJECT_PATH = path.join(DATA_DIR, 'proj');
const SECRET_MARKER = 'SECRET_DATA_MARKER_CA_ONLY';

let pass = 0;
let fail = 0;
const failed = [];
const section = (t) => console.log(`\n${t}`);
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; failed.push(name); console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); }
};
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const readWeb = (...p) => fs.readFileSync(path.join(WEB, ...p), 'utf8');
const sha256 = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

function snapshotDir(dir) {
  const out = {};
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const abs = path.join(d, e.name);
      if (e.isDirectory()) walk(abs);
      else out[path.relative(dir, abs).replace(/\\/g, '/')] = sha256(abs);
    }
  };
  walk(dir);
  return out;
}

function snapshotDbContent(dbMod, project) {
  const db = dbMod.getDb(project);
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map((x) => x.name);
  const out = {};
  for (const t of tables) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(t)) continue;
    out[t] = db.prepare(`SELECT * FROM "${t}"`).all().map((row) => JSON.stringify(row)).sort();
  }
  dbMod.closeDb(project.id);
  return JSON.stringify(out);
}

function syntheticGraph() {
  return normalizeRelationGraph({
    source: 'unit',
    nodes: [
      { id: 'n1', category: 'quest', biz_key: 'q1', name: '任务一' },
      { id: 'n2', category: 'quest', biz_key: 'q2', name: '任务二' },
      { id: 'n3', category: 'item', biz_key: 'i3', name: '道具三' },
      { id: 'n4', category: 'item', biz_key: 'i4', name: '孤立四' },
    ],
    edges: [
      { from: 'n1', to: 'n2', relation: 'prerequisites' },
      { from: 'n2', to: 'n1', relation: 'prerequisites' },
      { from: 'n2', to: 'n3', relation: 'rewards.items' },
    ],
    broken: [
      { kind: 'missing_reference', from_id: 'n3', from_category: 'item', from_biz_key: 'i3', relation: 'npc_id', target_category: 'npc', value: 'npc_missing' },
    ],
  });
}

async function main() {
  console.log(`relation_graph.test.mjs（端口 ${PORT}，隔离临时项目 ${DATA_DIR}）`);

  // ─────────────── 夹具 ───────────────
  const dbMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/db.js')).href);
  const relationsMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/relations.js')).href);
  const routeMod = await import(pathToFileURL(path.join(ROOT, 'server/src/routes/relationGraph.js')).href);
  const assetsMod = await import(pathToFileURL(path.join(ROOT, 'server/src/routes/assets.js')).href);
  const routeSrc = fs.readFileSync(path.join(ROOT, 'server/src/routes/relationGraph.js'), 'utf8');
  const indexSrc = fs.readFileSync(path.join(ROOT, 'server/src/index.js'), 'utf8');

  fs.mkdirSync(PROJECT_PATH, { recursive: true });
  dbMod.registry.prepare('INSERT OR REPLACE INTO project (id,name,path,created_at) VALUES (?,?,?,?)')
    .run(PROJECT_ID, 'relation-graph-test', PROJECT_PATH, '2026-12-30T00:00:00.000Z');
  const project = { id: PROJECT_ID, name: 'relation-graph-test', path: PROJECT_PATH };
  const db = dbMod.getDb(project);
  const insCat = db.prepare('INSERT INTO category_def (key,name,group_name,id_prefix,key_field,schema_json,list_columns,editor,source_glob,default_source_kind,sort,enabled) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  for (const [key, name] of [['item', '道具'], ['monster', '怪物'], ['quest', '任务'], ['npc', 'NPC'], ['map', '地图'], ['shop', '商店']]) {
    insCat.run(key, name, '', key.toUpperCase(), 'id', '[]', '[]', 'generic', '', 'live', 1, 1);
  }
  const insAsset = db.prepare('INSERT INTO asset (id,project_id,category,biz_key,name,subtype,status,data,search_text,source_path,source_hash,entry_hash,source_kind,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
  const TS = '2026-12-30T00:00:00.000Z';
  const assets = [
    ['npc_a', 'npc', 'npc_a', '铁匠甲', {}],
    ['npc_b', 'npc', 'npc_b', '药师乙', { services: [{ shop_id: 'shop_a' }] }],
    ['npc_iso', 'npc', 'npc_iso', '无人引用NPC', {}],
    ['item_a', 'item', 'item_a', '金创药', { original_item_id: 10 }],
    ['item_iso', 'item', 'item_iso', '孤立道具', {}],
    ['monster_a', 'monster', 'mob_wolf_01', '狼', {}],
    ['quest_1', 'quest', 'q_cycle_a', '循环任务甲', {
      giver_npc: 'npc_a',
      prerequisites: ['q_cycle_b'],
      objectives: [{ kind: 'kill', target_id: 'wolf' }, { kind: 'collect', target_id: 'item_missing' }],
      marker_note: SECRET_MARKER,
    }],
    ['quest_2', 'quest', 'q_cycle_b', '循环任务乙', { giver_npc: 'npc_a', prerequisites: ['q_cycle_a'] }],
    ['quest_3', 'quest', 'q_leaf', '下游任务', { giver_npc: 'npc_b', prerequisites: ['q_cycle_a'] }],
    ['shop_a', 'shop', 'shop_a', '杂货店', { npc_id: 'npc_a', stock_template: ['item_a', 'item_missing_2'] }],
    ['map_a', 'map', 'map_a', '比奇', { external_links: [{ target_map: 'map_missing' }], spawn_regions: [{ pool: [{ kind: 'wolf' }] }] }],
  ];
  for (const [id, category, biz, name, data] of assets) {
    insAsset.run(id, PROJECT_ID, category, biz, name, '', 'draft', JSON.stringify(data), '', '', '', '', 'live', TS, TS);
  }
  // 由 core/relations.js 建图（口径来源），再手工补一条悬空关系行
  relationsMod.rebuildRelations(project, db);
  db.prepare('INSERT INTO asset_relation (id, project_id, from_id, to_id, relation, meta, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)')
    .run('rel_dangling_ca', PROJECT_ID, 'quest_3', 'ast_deleted', 'giver_npc', '{}', TS, TS);
  dbMod.closeDb(PROJECT_ID);
  const contentBefore = snapshotDbContent(dbMod, project);
  const fileSnapshotBefore = snapshotDir(path.join(PROJECT_PATH, '.asset-board'));
  ok('临时项目库已生成（请求前内容/文件快照）', contentBefore.length > 100 && Object.keys(fileSnapshotBefore).includes('asset-board.db'));

  // ─────────────── [1] 图算法与纯函数 ───────────────
  section('[1] 环检测 / 孤立·断链标记 / 聚合 / 筛选 / 聚焦 / 布局 / SVG');
  {
    ok('detectCycles：无环图返回空', eq(detectCycles(['a', 'b', 'c'], [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }]), []));
    const c2 = detectCycles(['a', 'b', 'c', 'd', 'e'], [
      { from: 'a', to: 'b' }, { from: 'b', to: 'a' },
      { from: 'c', to: 'd' }, { from: 'd', to: 'e' }, { from: 'e', to: 'c' },
      { from: 'a', to: 'c' },
    ]);
    ok('detectCycles：识别 2 环与 3 环且成员排序', eq(c2, [['a', 'b'], ['c', 'd', 'e']]), JSON.stringify(c2));
    ok('detectCycles：自环识别为单元素环', eq(detectCycles(['x', 'y'], [{ from: 'x', to: 'x' }, { from: 'x', to: 'y' }]), [['x']]));
    ok('detectCycles：重复边/缺失端点不误报', eq(detectCycles(['a', 'b'], [{ from: 'a', to: 'b' }, { from: 'a', to: 'b' }, { from: 'b', to: 'zzz' }]), []));

    const g = syntheticGraph();
    ok('normalize：环成员节点标记 in_cycle', g.nodes.filter((n) => n.in_cycle).map((n) => n.id).sort().join(',') === 'n1,n2', JSON.stringify(g.cycles));
    ok('normalize：环内边标记 in_cycle，跨环边不标', g.edges.find((e) => e.from === 'n1' && e.to === 'n2').in_cycle === true
      && g.edges.find((e) => e.from === 'n2' && e.to === 'n3').in_cycle === false);
    ok('normalize：孤立节点仅 n4', eq(g.isolated.map((n) => n.id), ['n4']));
    ok('normalize：断链来源节点标记 broken', g.nodes.find((n) => n.id === 'n3').broken === true && g.broken.length === 1);
    const n2 = g.nodes.find((n) => n.id === 'n2');
    ok('normalize：入/出度正确', n2.in_degree === 1 && n2.out_degree === 2, JSON.stringify({ in: n2.in_degree, out: n2.out_degree }));
    const withData = normalizeRelationGraph({
      nodes: [{ id: 'a', category: 'item', biz_key: 'a', name: 'A', data: { leak: SECRET_MARKER } }],
      edges: [], broken: [],
    });
    ok('normalize：丢弃 data 全量字段', !Object.prototype.hasOwnProperty.call(withData.nodes[0], 'data') && !JSON.stringify(withData).includes(SECRET_MARKER));
    const dangling = markAnomalies({
      nodes: ['a'], edges: [{ from: 'a', to: 'ghost' }], broken: [],
    });
    ok('markAnomalies：悬空端点边转入断链清单并保留节点', dangling.edges.length === 0 && dangling.broken.length === 1
      && dangling.broken[0].kind === 'dangling_relation' && dangling.broken[0].to_id === 'ghost');

    const agg = aggregateByCategory(g);
    const rowQ = agg.find((r) => r.category === 'quest');
    const rowI = agg.find((r) => r.category === 'item');
    ok('聚合：分类行排序稳定', eq(agg.map((r) => r.category), ['item', 'quest']));
    ok('聚合：quest 出边 3 / 入边 2 / 内部 2 / 跨分类 1', rowQ.edges_out === 3 && rowQ.edges_in === 2 && rowQ.internal === 2 && rowQ.cross === 1, JSON.stringify(rowQ));
    ok('聚合：item 孤立 1 / 断链 1 / 成环 0', rowI.assets === 2 && rowI.isolated === 1 && rowI.broken === 1 && rowI.cycle_nodes === 0 && rowI.edges_in === 1, JSON.stringify(rowI));

    const fQuest = filterRelationGraph(g, { category: 'quest' });
    ok('筛选：分类=quest 仅保留 quest 节点与内部边', eq(fQuest.nodes.map((n) => n.id).sort(), ['n1', 'n2']) && fQuest.edges.length === 2);
    const fIso = filterRelationGraph(g, { isolated: true });
    ok('筛选：孤立', eq(fIso.nodes.map((n) => n.id), ['n4']) && fIso.edges.length === 0 && fIso.isolated.length === 1);
    const fBroken = filterRelationGraph(g, { broken: true });
    ok('筛选：断链', eq(fBroken.nodes.map((n) => n.id), ['n3']) && fBroken.broken.length === 1);
    const fCycle = filterRelationGraph(g, { cycle: true });
    ok('筛选：成环', eq(fCycle.nodes.map((n) => n.id).sort(), ['n1', 'n2']) && fCycle.cycles.length === 1 && fCycle.cycles[0].length === 2);
    const fAny = filterRelationGraph(g, { isolated: true, broken: true, cycle: true });
    ok('筛选：多异常条件取并集', eq(fAny.nodes.map((n) => n.id).sort(), ['n1', 'n2', 'n3', 'n4']));
    const fQ = filterRelationGraph(g, { q: '孤立' });
    ok('筛选：关键词命中名称', eq(fQ.nodes.map((n) => n.id), ['n4']));
    ok('筛选：空条件不裁剪断链清单', filterRelationGraph(g, {}).broken.length === 1);

    const ego1 = buildEgoSubgraph(g, 'n2', 1);
    ok('聚焦：depth=1 仅根与其一跳邻居', eq(ego1.nodes.map((n) => n.id).sort(), ['n1', 'n2', 'n3']) && ego1.focus_found === true, JSON.stringify(ego1.nodes.map((n) => n.id)));
    const missing = buildEgoSubgraph(g, 'nope', 2);
    ok('聚焦：根不存在返回空且 focus_found=false', missing.nodes.length === 0 && missing.focus_found === false);

    const refsPayload = {
      out: [
        { from_id: 'q1', from_category: 'quest', from_biz_key: 'qc1', from_name: '甲', to_id: 'q2', to_category: 'quest', to_biz_key: 'qc2', to_name: '乙', relation: 'prerequisites' },
        { from_id: 'q1', from_category: 'quest', from_biz_key: 'qc1', from_name: '甲', to_id: 'item_x', to_category: '', to_biz_key: '', to_name: '', relation: 'rewards.items' },
      ],
      in: [
        { from_id: 'q3', from_category: 'quest', from_biz_key: 'qc3', from_name: '丙', to_id: 'q1', to_category: 'quest', to_biz_key: 'qc1', to_name: '甲', relation: 'prerequisites' },
      ],
      prob: [{ id: 'p1' }],
      textRefs: [{ id: 't1' }, { id: 't2' }],
    };
    const deg = fromRefsPayload(refsPayload, { id: 'q1', category: 'quest', biz_key: 'qc1', name: '甲' });
    ok('refs 降级：source=refs 且节点/边合并 out+in', deg.source === 'refs' && eq(deg.nodes.map((n) => n.id).sort(), ['item_x', 'q1', 'q2', 'q3'])
      && deg.edges.length === 3, JSON.stringify({ nodes: deg.nodes.map((n) => n.id), edges: deg.edges.length }));
    ok('refs 降级：缺失分类的同行识别为断链', deg.broken.length === 1 && deg.broken[0].kind === 'dangling_relation' && deg.broken[0].to_id === 'item_x');
    ok('refs 降级：统计保留 prob/textRefs 计数', deg.stats.refs.out === 2 && deg.stats.refs.in === 1 && deg.stats.refs.prob === 1 && deg.stats.refs.text_refs === 2);
    const degEmpty = fromRefsPayload({ out: [], in: [] }, { id: 'solo', category: 'item', biz_key: 'solo', name: '独行' });
    ok('refs 降级：无引用时根资产为孤立节点', degEmpty.nodes.length === 1 && degEmpty.isolated.length === 1 && degEmpty.edges.length === 0);

    // 布局：带环 + 孤立 + 断链目标
    const layoutGraph = normalizeRelationGraph({
      source: 'layout',
      nodes: [
        { id: 'a', category: 'quest', biz_key: 'qa', name: 'A' },
        { id: 'b', category: 'quest', biz_key: 'qb', name: 'B' },
        { id: 'c', category: 'item', biz_key: 'ic', name: 'C' },
        { id: 'd', category: 'map', biz_key: 'md', name: 'D' },
        { id: 'e', category: 'npc', biz_key: 'ne', name: 'E' },
        { id: 'iso1', category: 'item', biz_key: 'iso1', name: '孤立一' },
        { id: 'iso2', category: 'item', biz_key: 'iso2', name: '孤立二' },
      ],
      edges: [
        { from: 'a', to: 'b', relation: 'prerequisites' },
        { from: 'b', to: 'a', relation: 'prerequisites' },
        { from: 'b', to: 'c', relation: 'rewards.items' },
        { from: 'd', to: 'e', relation: 'map_id' },
      ],
      broken: [
        { kind: 'missing_reference', from_id: 'c', from_category: 'item', from_biz_key: 'ic', relation: 'npc_id', target_category: 'npc', value: 'npc_missing' },
      ],
    });
    const lay1 = layoutRelationGraph(layoutGraph);
    const lay2 = layoutRelationGraph(layoutGraph);
    ok('布局：结果确定性（两次一致）', eq(lay1, lay2));
    ok('布局：覆盖全部节点与孤立节点', lay1.nodes.length === 7 && lay1.isolated_count === 2);
    const posMap = relationPositions(lay1);
    ok('布局：节点与幽灵均在位置索引中', [...lay1.nodes.map((n) => n.id), ...lay1.ghosts.map((gg) => gg.key)].every((k) => posMap.has(k)));
    const boxes = [...lay1.nodes, ...lay1.ghosts];
    let overlaps = 0;
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const p = boxes[i];
        const q = boxes[j];
        if (p.x < q.x + NODE_W && q.x < p.x + NODE_W && p.y < q.y + NODE_H && q.y < p.y + NODE_H) overlaps++;
      }
    }
    ok('布局：节点/幽灵矩形互不重叠', overlaps === 0, `overlaps=${overlaps}`);
    const layerOf = new Map(lay1.nodes.map((n) => [n.id, n.layer]));
    ok('布局：分层满足普通边 from.layer ≤ to.layer', lay1.edges.filter((e) => e.kind !== 'broken' && layerOf.has(e.from) && layerOf.has(e.to))
      .every((e) => layerOf.get(e.from) <= layerOf.get(e.to)));
    ok('布局：成环边 kind=cycle', lay1.edges.filter((e) => e.kind === 'cycle').length === 2);
    ok('布局：成环节点同层（SCC 缩点）', layerOf.get('a') === layerOf.get('b'));
    ok('布局：孤立节点位于主图层之后', layerOf.get('iso1') > Math.max(layerOf.get('a'), layerOf.get('c'), layerOf.get('d'), layerOf.get('e')));
    ok('布局：断链目标生成幽灵节点与 broken 边', lay1.ghosts.length === 1 && lay1.ghosts[0].key === 'ghost:npc:npc_missing'
      && lay1.edges.some((e) => e.kind === 'broken' && e.to === 'ghost:npc:npc_missing' && e.from === 'c'));
    ok('布局：尺寸覆盖最右/最下元素', lay1.width >= Math.max(...boxes.map((n) => n.x + NODE_W)) && lay1.height >= Math.max(...boxes.map((n) => n.y + NODE_H)));
    const normalEdge = lay1.edges.find((e) => e.from === 'b' && e.to === 'c');
    const brokenEdge = lay1.edges.find((e) => e.kind === 'broken');
    ok('路径：普通边/断链边均产出贝塞尔路径', /^M .* C /.test(relationEdgePath(normalEdge, posMap)) && /^M .* C /.test(relationEdgePath(brokenEdge, posMap)));
    ok('路径：缺端点返回空字符串', relationEdgePath({ from: 'no', to: 'pe' }, posMap) === '');

    const escGraph = normalizeRelationGraph({
      nodes: [{ id: 'x', category: 'item', biz_key: 'x&y', name: 'A & <B>' }],
      edges: [], broken: [],
    });
    const svg = buildRelationGraphExportSvg(layoutRelationGraph(escGraph), { title: '图 <测试> & 导出', highlightId: 'x' });
    ok('SVG 导出：含 svg 根/标题/节点/高亮/关闭标签', svg.startsWith('<svg ') && svg.endsWith('</svg>') && svg.includes('data-highlight="1"') && svg.includes('&lt;测试&gt;'));
    ok('SVG 导出：XML 转义（& < >）', svg.includes('A &amp; &lt;B&gt;') && svg.includes('x&amp;y') && !svg.includes('<B>'));
    const svgFull = buildRelationGraphExportSvg(lay1, { title: '引用关系图' });
    ok('SVG 导出：含断链幽灵与成环/断链标注', svgFull.includes('断链目标') && svgFull.includes('成环') && svgFull.includes('npc_missing'));
    ok('分类配色确定性', categoryColor('quest') === categoryColor('quest') && /^#[0-9a-f]{6}$/i.test(categoryColor('item')));
  }

  // ─────────────── 路由挂载（mini express，不改 index.js） ───────────────
  const require = createRequire(path.join(ROOT, 'server', 'package.json'));
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/api', routeMod.default);
  app.use('/api/assets', assetsMod.default);
  const srv = app.listen(PORT, '127.0.0.1');
  await new Promise((resolve, reject) => { srv.once('listening', resolve); srv.once('error', reject); });

  const j = async (method, p, body) => {
    const r = await fetch(BASE + p, {
      method,
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000),
    });
    let data = null;
    try { data = await r.json(); } catch { data = null; }
    return { status: r.status, body: data };
  };

  try {
    // ─────────────── [2] 只读路由契约 ───────────────
    section('[2] GET /api/relation-graph 只读契约与筛选');
    const res = await j('GET', '/api/relation-graph');
    const d = res.body && res.body.data;
    ok('默认请求 200 且 success=true', res.status === 200 && res.body && res.body.success === true);
    ok('read_only=true / source=asset_relation+asset', d && d.read_only === true && d.source === 'asset_relation+asset');
    ok('默认 query：depth=2 / limit=200 / 无分类筛选', d.query.depth === 2 && d.query.limit === 200 && eq(d.query.category, []) && d.query.depth_applied === false);
    ok('资产总数 11 / 有效边 11 / 分类 6', d.stats.asset_total === 11 && d.stats.edge_total === 11 && d.stats.category_count === 6,
      JSON.stringify({ a: d.stats.asset_total, e: d.stats.edge_total, c: d.stats.category_count }));
    ok('分类统计含 6 类且 quest=3 / item=2', d.stats.categories.length === 6
      && d.stats.categories.find((c) => c.category === 'quest').assets === 3
      && d.stats.categories.find((c) => c.category === 'item').assets === 2);
    ok('孤立资产 2 个（item_iso / npc_iso）', d.stats.isolated_total === 2 && eq(d.isolated.map((n) => n.id).sort(), ['item_iso', 'npc_iso']));
    ok('断链 4 条（3 未解析引用 + 1 悬空关系）', d.stats.broken_total === 4 && d.broken.length === 4
      && d.broken.filter((b) => b.kind === 'missing_reference').length === 3
      && d.broken.filter((b) => b.kind === 'dangling_relation').length === 1, JSON.stringify(d.broken.map((b) => [b.kind, b.from_id, b.value])));
    ok('断链定位：quest_1→item_missing / shop_a→item_missing_2 / map_a→map_missing / quest_3→ast_deleted',
      d.broken.some((b) => b.from_id === 'quest_1' && b.relation === 'objectives.target_id' && b.value === 'item_missing' && b.target_category === 'item')
      && d.broken.some((b) => b.from_id === 'shop_a' && b.relation === 'stock_template' && b.value === 'item_missing_2')
      && d.broken.some((b) => b.from_id === 'map_a' && b.relation === 'external_links.target_map' && b.value === 'map_missing')
      && d.broken.some((b) => b.kind === 'dangling_relation' && b.from_id === 'quest_3' && b.to_id === 'ast_deleted'));
    ok('环清单：quest_1 ↔ quest_2', eq(d.cycles, [['quest_1', 'quest_2']]) && d.stats.cycle_count === 1 && d.stats.cycle_node_count === 2);
    ok('节点成环标记与分类一致', d.nodes.find((n) => n.id === 'quest_1').in_cycle === true && d.nodes.find((n) => n.id === 'quest_3').in_cycle === false);
    const nodeKeys = new Set(['id', 'category', 'biz_key', 'name', 'subtype', 'status', 'in_degree', 'out_degree', 'isolated', 'broken', 'in_cycle']);
    ok('节点字段紧凑（无 data 字段）', d.nodes.every((n) => Object.keys(n).every((k) => nodeKeys.has(k)) && !Object.prototype.hasOwnProperty.call(n, 'data')));
    ok('响应不含 asset.data 全量内容（标记串不泄露）', !JSON.stringify(res.body).includes(SECRET_MARKER));
    ok('边字段紧凑（from/to/relation/in_cycle）', d.edges.every((e) => Object.keys(e).sort().join(',') === 'from,in_cycle,relation,to'));
    ok('有效边与 core/relations.js 口径一致（quest_1 出边 3 条）',
      d.edges.filter((e) => e.from === 'quest_1').map((e) => `${e.to}:${e.relation}`).sort().join('|')
      === 'monster_a:objectives.target_id|npc_a:giver_npc|quest_2:prerequisites');

    const cNpc = await j('GET', '/api/relation-graph?category=npc');
    ok('分类筛选 ?category=npc：仅 npc 节点', cNpc.status === 200 && cNpc.body.data.nodes.length === 3 && cNpc.body.data.nodes.every((n) => n.category === 'npc'));
    ok('分类筛选：孤立清单按分类收敛到 npc_iso', eq(cNpc.body.data.isolated.map((n) => n.id), ['npc_iso']) && cNpc.body.data.stats.isolated_total === 1, JSON.stringify({ iso: cNpc.body.data.isolated, total: cNpc.body.data.stats.isolated_total }));
    ok('分类筛选：全局统计仍为项目口径', cNpc.body.data.stats.asset_total === 11 && cNpc.body.data.stats.nodes_returned === 3);
    const cMulti = await j('GET', '/api/relation-graph?category=npc,quest');
    ok('多分类筛选 ?category=npc,quest：6 节点 6 条内部边', cMulti.status === 200 && cMulti.body.data.nodes.length === 6 && cMulti.body.data.edges.length === 6,
      JSON.stringify({ n: cMulti.body.data?.nodes.length, e: cMulti.body.data?.edges.length }));

    const iso = await j('GET', '/api/relation-graph?isolated=1');
    ok('孤立筛选 ?isolated=1：仅孤立节点且无有效边', iso.status === 200 && eq(iso.body.data.nodes.map((n) => n.id).sort(), ['item_iso', 'npc_iso'])
      && iso.body.data.edges.length === 0 && iso.body.data.nodes.every((n) => n.isolated === true));
    const brk = await j('GET', '/api/relation-graph?broken=1');
    ok('断链筛选 ?broken=1：仅断链相关节点', brk.status === 200 && eq(brk.body.data.nodes.map((n) => n.id).sort(), ['map_a', 'quest_1', 'quest_3', 'shop_a'])
      && brk.body.data.nodes.every((n) => n.broken === true) && brk.body.data.broken.length === 4);

    const f1 = await j('GET', '/api/relation-graph?focus=quest_3&depth=1');
    const f1ids = f1.body && f1.body.data ? f1.body.data.nodes.map((n) => n.id).sort() : [];
    ok('聚焦+深度 ?focus=quest_3&depth=1：一跳邻域', f1.status === 200 && eq(f1ids, ['npc_b', 'quest_1', 'quest_3']) && f1.body.data.query.depth_applied === true, JSON.stringify(f1ids));
    const f2 = await j('GET', '/api/relation-graph?focus=quest_3&depth=2');
    const f2ids = f2.body && f2.body.data ? f2.body.data.nodes.map((n) => n.id) : [];
    ok('聚焦+深度 depth=2 扩展到二跳且不越界', f2.status === 200 && f2ids.includes('shop_a') && f2ids.includes('npc_a') && !f2ids.includes('map_a'), JSON.stringify(f2ids));
    const f0 = await j('GET', '/api/relation-graph?focus=no_such_asset');
    ok('聚焦不存在的资产返回 404', f0.status === 404 && f0.body.success === false);

    const lim = await j('GET', '/api/relation-graph?limit=1');
    ok('limit=1：节点截断且 truncated.nodes=true', lim.status === 200 && lim.body.data.nodes.length === 1 && lim.body.data.stats.truncated.nodes === true
      && lim.body.data.stats.nodes_returned === 1);
    const limMax = await j('GET', '/api/relation-graph?limit=500');
    ok('limit=500 上界合法', limMax.status === 200 && limMax.body.data.query.limit === 500);

    const badCases = [
      ['depth=0', '/api/relation-graph?depth=0'],
      ['depth=7', '/api/relation-graph?depth=7'],
      ['depth=abc', '/api/relation-graph?depth=abc'],
      ['limit=0', '/api/relation-graph?limit=0'],
      ['limit=501', '/api/relation-graph?limit=501'],
      ['limit=abc', '/api/relation-graph?limit=abc'],
      ['isolated=yes', '/api/relation-graph?isolated=yes'],
      ['broken=2', '/api/relation-graph?broken=2'],
      ['category=bad cat', '/api/relation-graph?category=bad%20cat'],
      ['category 超 16 个', '/api/relation-graph?category=' + Array.from({ length: 17 }, (_, i) => `c${i}`).join(',')],
      ['focus=<script>', '/api/relation-graph?focus=%3Cscript%3E'],
      ['depth 重复数组', '/api/relation-graph?depth=1&depth=2'],
    ];
    let badOk = true;
    const badDetail = [];
    for (const [name, url] of badCases) {
      const r = await j('GET', url);
      if (!(r.status === 400 && r.body && r.body.success === false && Array.isArray(r.body.errors) && r.body.errors.length > 0)) {
        badOk = false;
        badDetail.push(`${name}:${r.status}`);
      }
    }
    ok('参数有界：非法参数统一 400 + errors', badOk, badDetail.join(','));

    const methodNotAllowed = await j('POST', '/api/relation-graph', { x: 1 });
    ok('只读：POST 不可用（404）', methodNotAllowed.status === 404);
    ok('路由源码无写 SQL 动词', !/\b(INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|CREATE\s+TABLE|DROP\s+TABLE|ALTER\s+TABLE)\b/i.test(routeSrc));
    ok('路由模块独立导出且路径为 /relation-graph', routeSrc.includes("r.get('/relation-graph'") && routeSrc.includes('export default r'));
    ok('index.js 未被 CA 擅自改写：仅当已挂载时必须是单行约定', !indexSrc.includes('relationGraph')
      || indexSrc.includes("app.use('/api', relationGraphRoutes)"));
    const contentAfter = snapshotDbContent(dbMod, project);
    const afterTables = JSON.parse(contentAfter);
    ok('只读零写入：所有 GET 请求前后项目库全部表内容一致（含 asset/asset_relation）', contentBefore === contentAfter
      && afterTables.asset.length === 11 && afterTables.asset_relation.length === 12);

    // ─────────────── [3] refs 降级真实接口 ───────────────
    section('[3] GET /api/assets/:id/refs 降级数据源');
    const refsRes = await j('GET', '/api/assets/quest_1/refs');
    ok('refs 接口可用（out/in 结构）', refsRes.status === 200 && Array.isArray(refsRes.body.data.out) && Array.isArray(refsRes.body.data.in)
      && refsRes.body.data.out.length === 3 && refsRes.body.data.in.length === 2, JSON.stringify({ out: refsRes.body?.data?.out?.length, in: refsRes.body?.data?.in?.length }));
    const degraded = fromRefsPayload(refsRes.body.data, { id: 'quest_1', category: 'quest', biz_key: 'q_cycle_a', name: '循环任务甲' });
    ok('refs 降级构图：节点含 quest_1/npc_a/quest_2/monster_a/quest_3', ['quest_1', 'npc_a', 'quest_2', 'monster_a', 'quest_3'].every((id) => degraded.nodes.some((n) => n.id === id)), JSON.stringify(degraded.nodes.map((n) => n.id)));
    ok('refs 降级构图：边去重后 5 条（3 出 + 2 入）', degraded.edges.length === 5 && degraded.edges.some((e) => e.from === 'quest_1' && e.to === 'quest_2'));
    ok('refs 降级构图：仍能检测 quest_1 ↔ quest_2 成环', degraded.cycles.length === 1 && eq(degraded.cycles[0], ['quest_1', 'quest_2']));
    ok('refs 降级构图：可继续布局与导出 SVG', layoutRelationGraph(degraded).nodes.length === degraded.nodes.length
      && buildRelationGraphExportSvg(layoutRelationGraph(degraded), { title: '降级视图' }).includes('降级视图'));
  } finally {
    await new Promise((resolve) => srv.close(resolve));
  }

  // ─────────────── [4] 组件/页面/文档契约 ───────────────
  section('[4] RelationGraph.vue / RelationBoard.vue / 交接文档');
  {
    const graphVue = readWeb('components', 'RelationGraph.vue');
    const boardVue = readWeb('views', 'RelationBoard.vue');
    const libSrc = readWeb('lib', 'relationGraph.js');
    ok('RelationGraph：SVG 节点/边与箭头 marker', graphVue.includes('<svg') && graphVue.includes('rg-arrow') && graphVue.includes('rg-edge') && graphVue.includes('rg-node'));
    ok('RelationGraph：筛选（分类/深度/孤立/断链/成环/关键词）', ['filters.category', 'egoDepth', 'filters.isolated', 'filters.broken', 'filters.cycle', 'filters.q'].every((k) => graphVue.includes(k)));
    ok('RelationGraph：缩放/适应窗口', graphVue.includes('zoomIn') && graphVue.includes('zoomOut') && graphVue.includes('fit()') && graphVue.includes('onWheel'));
    ok('RelationGraph：聚焦子图与深度', graphVue.includes('focusSubgraph') && graphVue.includes('buildEgoSubgraph') && graphVue.includes('egoRoot'));
    ok('RelationGraph：?id= 定位（focusId/applyLocate）', graphVue.includes('focusId') && graphVue.includes('applyLocate') && graphVue.includes('scrollTo'));
    ok('RelationGraph：SVG 导出', graphVue.includes('exportSvg') && graphVue.includes('buildRelationGraphExportSvg') && graphVue.includes('image/svg+xml'));
    ok('RelationGraph：断链/成环高亮样式', graphVue.includes('is-cycle') && graphVue.includes('is-broken') && graphVue.includes('rg-edge--broken') && graphVue.includes('rg-ghost'));
    ok('RelationGraph：无第三方图库依赖', !/from\s+['"](d3|cytoscape|vis-network|echarts|sigma|graphology|three)/i.test(graphVue)
      && !/\b(d3|cytoscape|vis-network|echarts|sigma|graphology)\b/i.test(libSrc));
    ok('lib：与 core/relations.js 同口径注释/无数据写入', libSrc.includes('core/relations.js') && libSrc.includes('fromRefsPayload') && libSrc.includes('detectCycles') && libSrc.includes('layoutRelationGraph'));

    ok('RelationBoard：引用 RelationGraph 且加载 /relation-graph 只读接口', boardVue.includes('RelationGraph') && boardVue.includes("api('/relation-graph'"));
    ok('RelationBoard：refs 降级（/refs + fromRefsPayload）', boardVue.includes('/refs') && boardVue.includes('fromRefsPayload') && boardVue.includes('降级'));
    ok('RelationBoard：分类统计（aggregateByCategory）', boardVue.includes('aggregateByCategory') && boardVue.includes('categoryRows'));
    ok('RelationBoard：孤立/断链/成环清单', boardVue.includes('孤立资产清单') && boardVue.includes('断链清单') && boardVue.includes('成环清单')
      && boardVue.includes('isolatedList') && boardVue.includes('brokenList') && boardVue.includes('cyclesList'));
    ok('RelationBoard：?id= 定位与路由同步', boardVue.includes('route.query.id') && boardVue.includes('router.replace') && boardVue.includes(':focus-id="locateId"'));
    ok('RelationBoard：跳详情（router.push + detail）', boardVue.includes('router.push') && boardVue.includes('detailPath') && boardVue.includes('跳详情'));
    ok('未占用 C 的路由/导航/入口文件（保留待 C 注册）', !readWeb('router.js').includes('RelationBoard')
      && !readWeb('navigation.js').includes('RelationBoard') && !readWeb('App.vue').includes('RelationBoard'));

    const webPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'web', 'package.json'), 'utf8'));
    ok('web 依赖未引入第三方图布局库', Object.keys({ ...(webPkg.dependencies || {}), ...(webPkg.devDependencies || {}) })
      .every((k) => !/d3|cytoscape|vis-network|echarts|sigma|graphology/i.test(k)));

    // SFC 编译校验（@vue/compiler-sfc）
    const webRequire = createRequire(path.join(ROOT, 'web', 'package.json'));
    const sfc = webRequire('@vue/compiler-sfc');
    for (const rel of ['components/RelationGraph.vue', 'views/RelationBoard.vue']) {
      const src = readWeb(...rel.split('/'));
      const { descriptor, errors } = sfc.parse(src, { filename: rel });
      ok(`${rel} SFC 解析无错误`, errors.length === 0, errors.map(String).join('; '));
      try {
        const id = `ca-${rel.replace(/[^a-z]/gi, '')}`;
        const script = sfc.compileScript(descriptor, { id });
        ok(`${rel} script setup 编译通过`, !!script && typeof script.content === 'string' && script.content.length > 0);
        const tpl = sfc.compileTemplate({ source: descriptor.template.content, filename: rel, id, compilerOptions: { bindingMetadata: script.bindings } });
        ok(`${rel} template 编译无错误`, tpl.errors.length === 0, tpl.errors.map(String).join('; '));
      } catch (e) {
        ok(`${rel} SFC 编译通过`, false, String(e && e.message || e));
      }
    }

    ok('交接文档 docs/交接-P2-CA到C.md 存在', fs.existsSync(DOC_SELF));
    if (fs.existsSync(DOC_SELF)) {
      const doc = fs.readFileSync(DOC_SELF, 'utf8');
      ok('交接文档含 index.js 一行挂载说明', doc.includes("app.use('/api', relationGraphRoutes)") && doc.includes("import relationGraphRoutes from './routes/relationGraph.js'"));
      ok('交接文档含 C 路由/导航挂载建议（/relations）', doc.includes('/relations') && doc.includes('RelationBoard.vue') && doc.includes('router.js') && doc.includes('navigation.js'));
      ok('交接文档声明未改 index.js/routes/assets.js/5280 与脚本登记', doc.includes('未修改') && doc.includes('5280') && doc.includes('tests/relation_graph.test.mjs') && doc.includes('AB-PLAN-95'));
    }
  }

  console.log(`\n通过 ${pass} / 失败 ${fail}`);
  if (fail) {
    console.log('失败项：');
    for (const f of failed) console.log(`  - ${f}`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
