// tests/quest_graph.test.mjs — W 段（任务图与任务/NPC 前端接线，AB-PLAN-17 A-11）
// 不占端口：纯函数布局 + 源码接线断言。
// 用法：node asset-board/tests/quest_graph.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  layoutQuestGraph, NODE_W, NODE_H, GAP_X, GAP_Y,
  questChapterLabel, questIssueFlags, filterQuestKeys, buildQuestSubgraph,
  buildGraphExportSvg, questEdgePath, npcGridPoint, findNpcMap,
} from '../web/src/lib/questGraph.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const WEB = path.join(ROOT, 'web', 'src');
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const read = (...p) => fs.readFileSync(path.join(WEB, ...p), 'utf8');

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};

export function runQuestGraphAssertions({ ok: check = ok } = {}) {
  const questFile = path.join(SOURCE_PROJECT, 'resources/data/quests/quests.json');
  const raw = JSON.parse(fs.readFileSync(questFile, 'utf8').replace(/^\uFEFF/, '')).entries;
  const quests = raw.map((q) => ({
    biz_key: q.quest_id,
    title: q.title_key,
    chapter: q.chapter === undefined ? null : q.chapter,
    quest_type: q.quest_type ?? null,
    min_level: q.min_level ?? null,
    max_level: q.max_level ?? null,
    prerequisites: Array.isArray(q.prerequisites) ? q.prerequisites.map(String) : [],
    giver_npc: q.giver_npc || '',
    turn_in_npc: q.turn_in_npc || '',
    objective_count: (q.objectives || []).length,
    reward: { gold: (q.rewards && q.rewards.gold) || 0, xp: (q.rewards && q.rewards.xp) || 0 },
    retired: !!q.retired,
    repeatable: !!q.repeatable,
  }));
  const npcFile = path.join(SOURCE_PROJECT, 'resources/data/npcs/npcs.json');
  const npcRaw = JSON.parse(fs.readFileSync(npcFile, 'utf8').replace(/^\uFEFF/, '')).entries;
  const npcNames = Object.fromEntries(npcRaw.map((n) => [n.npc_id, n.display_name || n.npc_id]));

  console.log('\n[W1] layoutQuestGraph（78 条真实任务链）');
  check('间距与节点尺寸契约 220×110 / 200×78', NODE_W === 200 && NODE_H === 78 && GAP_X === 220 && GAP_Y === 110);
  const g = layoutQuestGraph(quests, [], npcNames);
  check('78 个节点', g.nodes.length === 78, `got ${g.nodes.length}`);
  check('40 条根泳道（无前置任务）', new Set(g.nodes.map((n) => n.root)).size === 40);
  check('38 条前置边', g.edges.length === 38 && g.edges.every((e) => e.kind === 'normal'), `got ${g.edges.length}`);
  check('无幽灵节点（真实数据前置完整）', g.ghosts.length === 0);
  check('画布尺寸覆盖所有节点', g.width >= Math.max(...g.nodes.map((n) => n.x + NODE_W)) && g.height >= Math.max(...g.nodes.map((n) => n.y + NODE_H)));
  const boxes = [...g.nodes, ...g.ghosts];
  let overlaps = 0;
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      if (a.x < b.x + NODE_W && b.x < a.x + NODE_W && a.y < b.y + NODE_H && b.y < a.y + NODE_H) overlaps++;
    }
  }
  check('节点之间无重叠', overlaps === 0, `overlaps=${overlaps}`);
  const byKey = new Map(quests.map((q) => [q.biz_key, q]));
  const depthOk = g.nodes.every((n) => {
    const pres = (byKey.get(n.key).prerequisites || []).map(String);
    const expected = pres.reduce((mx, p) => {
      const pn = g.nodes.find((x) => x.key === p);
      return Math.max(mx, (pn ? pn.depth : -1) + 1);
    }, 0);
    return n.depth === expected;
  });
  check('深度 = 前置链最长路径', depthOk);
  check('root 与泳道一致（同根同泳道）', g.nodes.every((n) => {
    const rootNode = g.nodes.find((x) => x.key === n.root);
    return rootNode && rootNode.lane <= n.lane;
  }));
  check('npc_board / npc_guard 显式标为缺失 NPC', (() => {
    const a = g.nodes.find((n) => n.key === 'q_bounty_wolf_fang');
    const b = g.nodes.find((n) => n.key === 'q_main_01_01');
    return a && b && a.missingNpc.includes('npc_board') && b.missingNpc.includes('npc_guard');
  })());
  check('retired 节点保留 quest.retired 标记', g.nodes.some((n) => n.quest && n.quest.retired));

  console.log('\n[W2] 断链幽灵与成环标记');
  const broken = [
    ...quests.slice(0, 5),
    { biz_key: 'q_broken', title: '断链测试', prerequisites: ['q_not_exist'], giver_npc: 'npc_board', turn_in_npc: 'npc_guard' },
    { biz_key: 'q_c1', title: '环 A', prerequisites: ['q_c2'] },
    { biz_key: 'q_c2', title: '环 B', prerequisites: ['q_c1'] },
  ];
  const gb = layoutQuestGraph(broken, [{ code: 'cycle', quest: 'q_c1', cycle: ['q_c1', 'q_c2'], message: '前置成环' }], npcNames);
  check('缺失前置生成幽灵节点', gb.ghosts.length === 1 && gb.ghosts[0].missing === true && gb.ghosts[0].key === 'q_not_exist');
  check('缺失前置生成 missing 边', gb.edges.some((e) => e.kind === 'missing' && e.to === 'q_broken' && e.from === 'q_not_exist'));
  check('成环边标 cycle', gb.edges.filter((e) => e.kind === 'cycle').length >= 2);
  check('成环节点标 inCycle 且位于单独成环区', gb.nodes.filter((n) => n.inCycle).length === 2 && gb.nodes.filter((n) => n.inCycle).every((n) => n.root === 'cycle' && n.lane > 0));
  check('成环区与正常节点不重叠', (() => {
    const cycleNodes = gb.nodes.filter((n) => n.inCycle);
    const normal = gb.nodes.filter((n) => !n.inCycle);
    return cycleNodes.every((c) => normal.every((n) => c.y >= n.y + NODE_H || c.x >= n.x + NODE_W));
  })());
  check('未传 npcNames 时不臆断缺失 NPC', layoutQuestGraph(broken, []).nodes.find((n) => n.key === 'q_broken').missingNpc.length === 0);

  console.log('\n[W3] 前端组件与后端校验接线');
  const qGraph = read('components/QuestGraph.vue');
  check('QuestGraph 使用 layoutQuestGraph + SVG 连线 + HTML 节点', qGraph.includes('layoutQuestGraph') && qGraph.includes('<svg') && qGraph.includes('<button'));
  check('QuestGraph 断链红虚线 / 成环红边 / 停用虚线 / 未找到 NPC 标红',
    qGraph.includes('qg-edge--missing') && qGraph.includes('stroke-dasharray') && qGraph.includes('qg-edge--cycle')
    && qGraph.includes('is-retired') && qGraph.includes('未找到 NPC：') && qGraph.includes('qg-ghost'));
  check('QuestGraph props/emit 符合 §4.6', ['defineProps', 'quests:', 'issues:', 'npcNames:', 'highlightKey:', "defineEmits(['open'])"].every((k) => qGraph.includes(k)));
  const qBoard = read('views/QuestBoard.vue');
  check('QuestBoard 接入 /quests/chain + 卡片/连线图切换 + ?detail 深链',
    qBoard.includes('/quests/chain') && qBoard.includes("view === 'graph'") && qBoard.includes('<QuestGraph') && qBoard.includes('<CardGrid') && qBoard.includes('route.query.detail'));
  check('QuestBoard 接入 DetailDialog + QuestDetailPanel + 新增任务 POST /api/assets',
    qBoard.includes('<DetailDialog') && qBoard.includes('<QuestDetailPanel') && qBoard.includes("method: 'POST'") && qBoard.includes("category: 'quest'"));
  check('QuestBoard 前端校验自引用/成环/重名',
    qBoard.includes('已存在') && qBoard.includes('自引用') && qBoard.includes('循环'));
  const qPanel = read('components/panels/QuestDetailPanel.vue');
  check('QuestDetailPanel 含三段台词 + 目标/奖励/NPC/前置后续页签',
    ['accept_text', 'progress_text', 'completed_text', 'objectives', 'rewards', 'giver_npc', 'turn_in_npc', 'prerequisites', 'dependents'].every((k) => qPanel.includes(k)));
  check('QuestDetailPanel 保存草稿 PUT /api/assets/:id 且缺失 NPC 标红',
    qPanel.includes("method: 'PUT'") && qPanel.includes('未找到 NPC：'));
  const nBoard = read('views/NpcBoard.vue');
  check('NpcBoard 接入 /domain/npcs + CardGrid + DetailDialog + ?detail',
    nBoard.includes('/domain/npcs') && nBoard.includes('<CardGrid') && nBoard.includes('<DetailDialog') && nBoard.includes('route.query.detail'));
  const nPanel = read('components/panels/NpcDetailPanel.vue');
  check('NpcDetailPanel 含 dialog_lines + DialogueEntriesEditor + 相关任务 + 位置',
    nPanel.includes('dialog_lines') && nPanel.includes('<DialogueEntriesEditor') && nPanel.includes('related_quests') && nPanel.includes('map_id') && nPanel.includes('grid'));
  const questRoute = fs.readFileSync(path.join(ROOT, 'server/src/routes/quests.js'), 'utf8');
  check('routes/quests.js 未删现有字段',
    ['biz_key', 'giver_npc', 'turn_in_npc', 'prerequisites', 'dependents', 'objective_count', 'reward', 'retired', 'issues'].every((k) => questRoute.includes(k)));
  const assetsRoute = fs.readFileSync(path.join(ROOT, 'server/src/routes/assets.js'), 'utf8');
  check('routes/assets.js 补任务自引用/成环校验（400）',
    assetsRoute.includes('questPrereqErrors') && assetsRoute.includes('quest_cycle') && assetsRoute.includes('前置关系成环'));

  console.log('\n[W4] P2 会话 I：筛选 / 聚焦子图 / SVG 导出 / NPC 网格纯函数');
  const questByKey = new Map(quests.map((q) => [q.biz_key, q]));
  const chapterSample = quests.find((q) => q.chapter !== null && q.chapter !== undefined && q.chapter !== '');
  const chapFilter = filterQuestKeys(quests, [], { chapter: String(chapterSample.chapter) });
  const chapExpected = quests.filter((q) => String(q.chapter ?? '') === String(chapterSample.chapter)).map((q) => q.biz_key);
  check('按章节筛选命中且仅命中该章节', chapFilter.length === chapExpected.length && chapFilter.every((k) => chapExpected.includes(k)), `${chapFilter.length}/${chapExpected.length}`);
  check('章节标签函数（数字 / 未分章）', questChapterLabel(chapterSample) === `第 ${chapterSample.chapter} 章` && questChapterLabel({ chapter: null }) === '未分章');
  const lvFilter = filterQuestKeys(quests, [], { minLevel: 5, maxLevel: 20 });
  check('按等级区间筛选（min_level 5–20）', lvFilter.length > 0 && lvFilter.every((k) => {
    const lv = Number(questByKey.get(k).min_level);
    return Number.isFinite(lv) && lv >= 5 && lv <= 20;
  }), `got ${lvFilter.length}`);
  const giverSample = quests.find((q) => q.giver_npc);
  const giverFilter = filterQuestKeys(quests, [], { giver: giverSample.giver_npc });
  check('按发布 NPC 筛选', giverFilter.length > 0 && giverFilter.every((k) => questByKey.get(k).giver_npc === giverSample.giver_npc), `got ${giverFilter.length}`);
  const flagsBroken = questIssueFlags(broken, [{ code: 'cycle', quest: 'q_c1', cycle: ['q_c1', 'q_c2'] }]);
  check('异常标记：断链/成环/停用可分别筛选',
    filterQuestKeys(broken, [{ code: 'cycle', quest: 'q_c1', cycle: ['q_c1', 'q_c2'] }], { anomaly: 'missing' }).includes('q_broken')
    && filterQuestKeys(broken, [{ code: 'cycle', quest: 'q_c1', cycle: ['q_c1', 'q_c2'] }], { anomaly: 'cycle' }).includes('q_c1')
    && flagsBroken.get('q_c1').has('cycle') && flagsBroken.get('q_broken').has('missing'));
  check('无筛选返回全部任务', filterQuestKeys(quests, [], {}).length === quests.length);

  const focusQuest = quests.find((q) => q.prerequisites.length > 0);
  const focusKey = focusQuest.biz_key;
  const ancestorKey = focusQuest.prerequisites[0];
  const childKey = Object.keys(Object.fromEntries(quests.map((q) => [q.biz_key, q]))).find((k) => (questByKey.get(k).prerequisites || []).includes(focusKey));
  const sub = buildQuestSubgraph(quests, [], focusKey);
  check('双击聚焦子图包含自身与前置链', sub.keys.includes(focusKey) && sub.keys.includes(ancestorKey), JSON.stringify({ focusKey, ancestorKey, n: sub.keys.length }));
  check('子图包含后续链', !childKey || sub.keys.includes(childKey), JSON.stringify({ focusKey, childKey }));
  const subLayout = layoutQuestGraph(sub.quests, sub.issues, npcNames);
  check('子图布局无断链幽灵且边端点都在子图内',
    subLayout.ghosts.length === 0 && subLayout.edges.every((e) => sub.keys.includes(e.from) && sub.keys.includes(e.to)),
    `ghosts=${subLayout.ghosts.length} edges=${subLayout.edges.length}`);
  check('子图未命中的 key 返回空集', buildQuestSubgraph(quests, [], 'q_not_exist').keys.length === 0);

  const svg = buildGraphExportSvg(g, { title: '导出测试' });
  check('导出 SVG 可独立打开（xmlns / viewBox / 节点文本 / 闭合）',
    svg.startsWith('<svg ') && svg.includes('xmlns="http://www.w3.org/2000/svg"') && svg.includes(`viewBox="0 0 ${g.width} ${g.height}"`)
    && svg.includes('</svg>') && svg.includes(g.nodes[0].key) && svg.includes('导出测试'));
  check('导出 SVG 包含全部边路径与节点矩形', (svg.match(/<path d="[^"]*" fill="none"/g) || []).length === g.edges.length && (svg.match(/<rect /g) || []).length >= g.nodes.length + 1, `paths=${(svg.match(/<path d="[^"]*" fill="none"/g) || []).length} edges=${g.edges.length} rects=${(svg.match(/<rect /g) || []).length}`);
  check('导出 SVG 转义 XML 特殊字符', escapeCheck());
  function escapeCheck() {
    const s = buildGraphExportSvg({ width: 300, height: 200, nodes: [{ key: 'q_x', x: 0, y: 0, quest: { title: 'A < B & "C"', prerequisites: [], giver_npc: 'npc_x', objective_count: 0, reward: { gold: 0, xp: 0 } }, missingNpc: [] }], edges: [], ghosts: [] });
    return s.includes('A &lt; B &amp; &quot;C&quot;') && !s.includes('<title>A < B');
  }
  check('边路径纯函数对成环/回边走折线', (() => {
    const pos = new Map([['a', { x: 300, y: 40 }], ['b', { x: 36, y: 40 }]]);
    const d = questEdgePath({ from: 'a', to: 'b', kind: 'cycle' }, pos, []);
    return d.includes('M ') && d.includes(' C ');
  })());

  console.log('\n[W5] NPC 网格坐标纯函数与真实地图匹配');
  const p = npcGridPoint([25, 50], 100, 200);
  check('NPC 网格坐标按真实宽高换算（25,50 / 100x200 → 25%/25%）', p && p.x === 25 && p.y === 50 && p.px === 25 && p.py === 25, JSON.stringify(p));
  check('越界网格坐标夹取到边界', (() => { const q = npcGridPoint([250, -5], 100, 200); return q && q.x === 100 && q.y === 0; })());
  check('缺少 grid / 无效宽高返回 null（不伪造坐标）', npcGridPoint(null, 100, 200) === null && npcGridPoint([1, 2], 0, 200) === null && npcGridPoint([1, 2], 100, null) === null);
  const sampleMaps = [
    { biz_key: 'boss_lair', map_id: 'boss_lair', grid_w: 60, grid_h: 80, title: '龙巢' },
    { biz_key: 'town_asset', data: { map_id: 'town', grid_w: 400, grid_h: 300, title_text: '比奇县' } },
  ];
  const hit1 = findNpcMap(sampleMaps, 'boss_lair');
  const hit2 = findNpcMap(sampleMaps, 'town');
  const hit3 = findNpcMap({ town: { biz_key: 'town_asset', map_id: 'town', grid_w: 400, grid_h: 300 } }, 'town');
  check('按真实 map_id / biz_key 匹配地图并带出 grid_w / grid_h',
    hit1 && hit1.biz_key === 'boss_lair' && hit1.grid_w === 60 && hit1.grid_h === 80
    && hit2 && hit2.biz_key === 'town_asset' && hit2.grid_w === 400 && hit2.grid_h === 300
    && hit3 && hit3.grid_w === 400);
  check('无匹配地图返回 null（不伪造）', findNpcMap(sampleMaps, 'no_such_map') === null && findNpcMap(sampleMaps, '') === null);

  console.log('\n[W6] P2 会话 I 源码接线（筛选/聚焦/导出/台词并排/复制向导/NPC 网格）');
  const qg = read('components/QuestGraph.vue');
  check('QuestGraph 筛选：章节/等级/发布 NPC/异常状态联动高亮',
    qg.includes('filters.chapter') && qg.includes('filters.minLevel') && qg.includes('filters.maxLevel')
    && qg.includes('filters.giver') && qg.includes('filters.anomaly') && qg.includes('activeKeys')
    && qg.includes('is-dimmed') && qg.includes('filterQuestKeys'));
  check('QuestGraph 支持滚轮缩放、空白拖拽、双击聚焦子图与退出聚焦',
    qg.includes('@wheel.prevent="onWheel"') && qg.includes('onPanStart') && qg.includes('@dblclick.stop="focusSubgraph')
    && qg.includes('buildQuestSubgraph') && qg.includes('退出聚焦') && qg.includes('focusKey'));
  check('QuestGraph 离线导出当前视图 SVG（Blob + 下载）',
    qg.includes('function exportSvg') && qg.includes('buildGraphExportSvg') && qg.includes('new Blob')
    && qg.includes('URL.createObjectURL') && qg.includes('a.download') && qg.includes('导出 SVG'));
  check('QuestGraph 顶部计数含任务/泳道/边/断链/成环',
    ['任务 {{', '泳道 {{', '前置边 {{', '断链 {{', '成环 {{'].every((k) => qg.includes(k)));
  const qb2 = read('views/QuestBoard.vue');
  check('QuestBoard 保留 ?view=graph 深链并接入复制为新任务向导（草稿→发布两步）',
    qb2.includes("route.query.view === 'graph'") && qb2.includes('复制为新任务') && qb2.includes('function openCopy')
    && qb2.includes('el-steps') && qb2.includes('创建草稿') && qb2.includes('/system/publish')
    && qb2.includes('@copy="openCopy"'));
  check('QuestBoard 透传任务列表给面板（前置多选/成环校验）',
    qb2.includes('quests: chain.value.quests'));
  const qp = read('components/panels/QuestDetailPanel.vue');
  check('QuestDetailPanel 三段台词并排对照 + 空段提示',
    qp.includes('dialogue-grid') && qp.includes('三段台词并排对照') && qp.includes('empty-hint')
    && qp.includes('accept_text') && qp.includes('progress_text') && qp.includes('completed_text') && qp.includes('segEmpty'));
  check('QuestDetailPanel 目标与奖励结构化可编辑（增删行）',
    qp.includes('addObjective') && qp.includes('removeObjective') && qp.includes('addRewardItem') && qp.includes('removeRewardItem')
    && qp.includes('row.target_id') && qp.includes('row.map_id') && qp.includes('row.item_id'));
  check('QuestDetailPanel 前置多选自引用/成环前端拦截并在保存前阻断',
    qp.includes('prereqError') && qp.includes('自引用') && qp.includes('成环')
    && qp.includes(':disabled="!!prereqError"') && qp.includes('if (prereqError.value)') && qp.includes('allow-create'));
  check('QuestDetailPanel 保存草稿仍走 PUT /api/assets/:id 且包含 prerequisites/objectives/rewards',
    qp.includes("method: 'PUT'") && qp.includes('/assets/${assetId.value}') && qp.includes('prerequisites: cleanPrereqs')
    && qp.includes('objectives: cleanObjectives()') && qp.includes('rewards: { gold:'));
  const nb = read('views/NpcBoard.vue');
  check('NpcBoard 加载 map 资产真实网格尺寸并传给 NPC 面板',
    nb.includes("category: 'map'") && nb.includes('grid_w') && nb.includes('grid_h') && nb.includes('maps: maps.value')
    && nb.includes('columns:'));
  check('NpcBoard 支持跳地图弹窗 ?detail=map:<biz_key> 并保留 NPC 上下文',
    nb.includes("target.kind === 'map'") && nb.includes('map:${target.biz_key}') && nb.includes("path: '/maps'") && nb.includes('from: \'npc\''));
  const np = read('components/panels/NpcDetailPanel.vue');
  check('NpcDetailPanel 位置页按真实 grid_w/grid_h 绘 SVG 网格并点击跳地图',
    np.includes('<svg') && np.includes('grid_w') && np.includes('grid_h') && np.includes('npcGridPoint')
    && np.includes('findNpcMap') && np.includes('grid-marker') && np.includes('jumpMap') && np.includes('跳转到地图弹窗'));
  check('NpcDetailPanel 无匹配只显示 map_id / grid 文本，不伪造坐标',
    np.includes('grid-fallback') && np.includes('map_id：') && np.includes('grid：') && np.includes('不伪造坐标')
    && np.includes('不绘制示意坐标') && np.includes('v-if="npcMap && gridPoint"'));
  check('NpcDetailPanel 复用条件台词编辑器与相关任务双向入口',
    np.includes('<DialogueEntriesEditor') && np.includes('dialog_lines') && np.includes('related_quests')
    && np.includes("kind: 'quest'"));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log('=== W 段 · 任务图与任务/NPC 前端断言 ===');
  runQuestGraphAssertions({ ok });
  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
}
