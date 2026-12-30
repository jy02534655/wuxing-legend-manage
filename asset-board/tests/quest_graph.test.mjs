// tests/quest_graph.test.mjs — W 段（任务图与任务/NPC 前端接线，AB-PLAN-17 A-11）
// 不占端口：纯函数布局 + 源码接线断言。
// 用法：node asset-board/tests/quest_graph.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  layoutQuestGraph, NODE_W, NODE_H, GAP_X, GAP_Y,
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
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log('=== W 段 · 任务图与任务/NPC 前端断言 ===');
  runQuestGraphAssertions({ ok });
  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
}
