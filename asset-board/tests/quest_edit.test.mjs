// tests/quest_edit.test.mjs — 会话 BT（AB-PLAN-88 / AB-REQ-92 / A194）：任务依赖边可视化编辑 + 三段台词快捷编辑
// 用法：node asset-board/tests/quest_edit.test.mjs（默认自起临时服务 5228；临时项目=真实库副本，不写真实游戏仓/真实库）
// 覆盖：
//   BT-1：QuestGraph.vue 普通 <script> 纯函数（变更集 add_edges/remove_edges、增/删/改依赖、自环/成环即时拦截、
//         layoutQuestGraph 布局与断链/成环高亮沿用）；只读编辑默认关 + 筛选/缩放/聚焦/SVG 导出零回退（源码契约）
//   BT-2：QuestBoard.vue 普通 <script> 纯函数（依赖边变更合并、快捷编辑 data 合并、PUT 草稿 payload 计划、POST 新任务 payload），
//         与真实 HTTP 草稿保存（仅 category=quest、status=draft、不产生 publish_job、不改只读任务源）对拍
//   BT-3：与 quest_graph.test.mjs 断言兼容（逐项收集：仅允许 BG 已修 AB-046 造成的 1 条真实数据旧期望）
// 说明：临时目录不自动删除（避免递归清理误伤真实素材/仓库）。
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import {
  layoutQuestGraph, NODE_W, NODE_H,
} from '../web/src/lib/questGraph.js';
import { runQuestGraphAssertions } from './quest_graph.test.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const SERVER_DIR = path.join(ROOT, 'server');
const WEB = path.join(ROOT, 'web', 'src');
const PORT = Number(process.env.QUEST_EDIT_PORT || 5228);
const BASE = `http://127.0.0.1:${PORT}`;
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-bt88-'));
const PROJECT_PATH = path.join(DATA_DIR, 'proj');
const SAVE_DIR = path.join(DATA_DIR, 'saves');

let pass = 0;
let fail = 0;
const failed = [];
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; failed.push(name); console.log(`  ✗ ${name} ${extra}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const deepEqual = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const clone = (v) => JSON.parse(JSON.stringify(v));

async function importSfcPlainScript(relFile) {
  const src = fs.readFileSync(path.join(WEB, relFile), 'utf8');
  const m = src.match(/<script>([\s\S]*?)<\/script>/);
  if (!m) throw new Error(`缺少普通 <script> 块：${relFile}`);
  return import('data:text/javascript;charset=utf-8,' + encodeURIComponent(m[1]));
}

async function main() {
  const qg = await importSfcPlainScript('components/QuestGraph.vue');
  const qb = await importSfcPlainScript('views/QuestBoard.vue');
  const qgSrc = fs.readFileSync(path.join(WEB, 'components', 'QuestGraph.vue'), 'utf8');
  const qbSrc = fs.readFileSync(path.join(WEB, 'views', 'QuestBoard.vue'), 'utf8');

  // ═══════════════ BT-1：变更集纯函数（增/删/改、自环/成环即时拦截） ═══════════════
  console.log('\n[BT-1] 依赖边变更集纯函数（QuestGraph.vue 普通 <script>）');
  const fixture = [
    { biz_key: 'A', title: '任务A', prerequisites: [] },
    { biz_key: 'B', title: '任务B', prerequisites: ['A'] },
    { biz_key: 'C', title: '任务C', prerequisites: ['B'] },
    { biz_key: 'D', title: '任务D', prerequisites: [] },
    { biz_key: 'E', title: '任务E', prerequisites: ['q_missing'] },
  ];
  const baseEdges = qg.questBaseEdges(fixture);
  ok('基线边提取（含断链前置，规范化排序去重）',
    deepEqual(baseEdges, [{ from: 'A', to: 'B' }, { from: 'B', to: 'C' }, { from: 'q_missing', to: 'E' }]), JSON.stringify(baseEdges));

  // 自环即时拦截
  const selfRes = qg.applyQuestEdgeChange(fixture, baseEdges, { op: 'add', edge: { from: 'A', to: 'A' } });
  ok('自环拦截：add A→A → code=self_loop，message 含「自环」，不改边集',
    selfRes.ok === false && selfRes.code === 'self_loop' && /自环/.test(selfRes.message) && !selfRes.edges, JSON.stringify(selfRes));

  // 成环即时拦截：A→B→C，再加 C→A（A 依赖 C）应成环
  const cycRes = qg.applyQuestEdgeChange(fixture, baseEdges, { op: 'add', edge: { from: 'C', to: 'A' } });
  ok('成环拦截：A→B→C 后再加 C→A → code=cycle，message 含「循环」并给出路径',
    cycRes.ok === false && cycRes.code === 'cycle' && /循环/.test(cycRes.message) && cycRes.message.includes('C') && cycRes.message.includes('A'), JSON.stringify(cycRes));

  // 重复边拦截
  const dupRes = qg.applyQuestEdgeChange(fixture, baseEdges, { op: 'add', edge: { from: 'A', to: 'B' } });
  ok('重复依赖拦截：add A→B → code=duplicate', dupRes.ok === false && dupRes.code === 'duplicate', JSON.stringify(dupRes));

  // 不存在任务（不允许新增断链）
  const missingRes = qg.applyQuestEdgeChange(fixture, baseEdges, { op: 'add', edge: { from: 'q_ghost', to: 'D' } });
  ok('不允许新增断链依赖：add q_ghost→D → code=missing', missingRes.ok === false && missingRes.code === 'missing', JSON.stringify(missingRes));

  // 合法新增 D→A（A 依赖 D）
  const addRes = qg.applyQuestEdgeChange(fixture, baseEdges, { op: 'add', edge: { from: 'D', to: 'A' } });
  ok('合法新增 D→A：patch.add_edges=[D→A]、remove_edges=[]、边集 +1',
    addRes.ok === true && deepEqual(addRes.patch.add_edges, [{ from: 'D', to: 'A' }]) && deepEqual(addRes.patch.remove_edges, []) && addRes.edges.length === baseEdges.length + 1, JSON.stringify(addRes.patch));

  // 暂存变更链上继续成环检测：D→A 已生效（A 依赖 D），再加 E? 用 C→A 仍拦截；用 A→C? C 依赖 B，加 A→C（C 依赖 A）已有 A→B→C 路径：A 是 C 的前置，重复/成环；改用新边 E→D 后再加 D→A? 不；构造：基于 addRes.edges（D→A），尝试 C→A 仍 cycle
  const cycRes2 = qg.applyQuestEdgeChange(fixture, addRes.edges, { op: 'add', edge: { from: 'C', to: 'A' } });
  ok('基于暂存变更集继续校验：D→A 生效后再加 C→A 仍 intercepted cycle', cycRes2.ok === false && cycRes2.code === 'cycle');

  // 删除已有边 A→B
  const delRes = qg.applyQuestEdgeChange(fixture, baseEdges, { op: 'remove', edge: { from: 'A', to: 'B' } });
  ok('删除依赖 A→B：patch.remove_edges=[A→B]、add_edges=[]、B 无前置',
    delRes.ok === true && deepEqual(delRes.patch.remove_edges, [{ from: 'A', to: 'B' }]) && deepEqual(delRes.patch.add_edges, []) && !delRes.edges.some((e) => e.to === 'B'), JSON.stringify(delRes.patch));

  // 删除后可重新添加 A→B：已删除的边不再触发 duplicate；加回后相对基线 patch 归零（可复算）
  const readd = qg.applyQuestEdgeChange(fixture, delRes.edges, { op: 'add', edge: { from: 'A', to: 'B' } });
  ok('删后加回同一边：相对基线变更集归零（add_edges=[] remove_edges=[]）',
    readd.ok === true && readd.patch.add_edges.length === 0 && readd.patch.remove_edges.length === 0, JSON.stringify(readd.patch));

  // 改依赖：A→B 改为 D→B（替换前置来源）
  const repRes = qg.applyQuestEdgeChange(fixture, baseEdges, { op: 'replace', from: { from: 'A', to: 'B' }, to: { from: 'D', to: 'B' } });
  ok('改依赖 A→B ⇒ D→B：patch 同时 remove A→B 与 add D→B，B 前置变为 D',
    repRes.ok === true && deepEqual(repRes.patch.remove_edges, [{ from: 'A', to: 'B' }]) && deepEqual(repRes.patch.add_edges, [{ from: 'D', to: 'B' }]) && deepEqual(qg.questBaseEdges(qg.questsWithEdges(fixture, repRes.edges)).find((x) => x.to === 'B'), { from: 'D', to: 'B' }), JSON.stringify(repRes.patch));

  // 改依赖成环：A→B 改为 B→? 用 replace A→B ⇒ B→A? 语义：把边 A→B 改成 C→A（A 依赖 C，而 C 已依赖 B→A？原边删除后 B 无前置，C 前置 B；C→A：A 依赖 C；follow prereq(C) = B；B 前置变空，不到 A，合法?）换一个明确成环：replace A→B ⇒ B→A（A 依赖 B，而 B→? 原边已删则 B 无前置；follow prereq(B)=[] 不含 A → 合法但反向？ 等等语义：原 A→B 表示 B 依赖 A；删掉后 B 无前置；新增 B→A 表示 A 依赖 B → 合法（DAG A←B）。要成环需保留另一条路径：A→B→C，把 A→B? 不；用 A→B 改为 C→B：删 A→B 后 B 无前置，C 依赖 B；新增 C→B 表示 B 依赖 C，而 C 前置 B → follow prereq(C) = [B]（当前边 B→C 仍在）包含 to=B → cycle。好。
  const repCycle = qg.applyQuestEdgeChange(fixture, baseEdges, { op: 'replace', from: { from: 'A', to: 'B' }, to: { from: 'C', to: 'B' } });
  ok('改依赖成环拦截：A→B ⇒ C→B（C 已依赖 B）→ code=cycle', repCycle.ok === false && repCycle.code === 'cycle', JSON.stringify(repCycle));

  // 断链幽灵边可删除 / 可改指向真实任务（修复断链）
  const ghostDel = qg.applyQuestEdgeChange(fixture, baseEdges, { op: 'remove', edge: { from: 'q_missing', to: 'E' } });
  ok('断链幽灵边可删除：remove q_missing→E 成功且不再有 missing 边',
    ghostDel.ok === true && qg.deriveQuestIssues(qg.questsWithEdges(fixture, ghostDel.edges)).every((i) => i.code !== 'missing'), JSON.stringify(ghostDel.patch));
  const ghostFix = qg.applyQuestEdgeChange(fixture, baseEdges, { op: 'replace', from: { from: 'q_missing', to: 'E' }, to: { from: 'D', to: 'E' } });
  ok('断链幽灵边可改指向真实任务：q_missing→E ⇒ D→E 成功，patch remove+add',
    ghostFix.ok === true && deepEqual(ghostFix.patch.remove_edges, [{ from: 'q_missing', to: 'E' }]) && deepEqual(ghostFix.patch.add_edges, [{ from: 'D', to: 'E' }]), JSON.stringify(ghostFix.patch));

  // questsWithEdges + layoutQuestGraph 沿用与断链/成环高亮
  const patchedQuests = qg.questsWithEdges(fixture, addRes.edges);
  ok('questsWithEdges 只改 prerequisites、保留其它字段且不修改原对象',
    patchedQuests.find((q) => q.biz_key === 'A').prerequisites.includes('D')
    && patchedQuests.find((q) => q.biz_key === 'A').title === '任务A'
    && deepEqual(fixture.find((q) => q.biz_key === 'A').prerequisites, []));
  const layoutNormal = layoutQuestGraph(patchedQuests, qg.deriveQuestIssues(patchedQuests), {});
  ok('编辑后仍沿用 layoutQuestGraph：新增边 D→A 以 normal 边渲染',
    layoutNormal.edges.some((e) => e.from === 'D' && e.to === 'A' && e.kind === 'normal') && layoutNormal.nodes.length === fixture.length, JSON.stringify(layoutNormal.edges));
  ok('断链高亮沿用：未修复前 q_missing→E 为 missing 边并生成幽灵节点',
    layoutNormal.edges.some((e) => e.from === 'q_missing' && e.kind === 'missing') && layoutNormal.ghosts.some((g) => g.key === 'q_missing'));
  ok('成环高亮沿用：成环数据仍标 cycle/inCycle（既有 issues 透传）',
    (() => {
      const cycQuests = [{ biz_key: 'x', title: 'X', prerequisites: ['y'] }, { biz_key: 'y', title: 'Y', prerequisites: ['x'] }];
      const g = layoutQuestGraph(cycQuests, [{ code: 'cycle', quest: 'x', cycle: ['x', 'y'] }], {});
      return g.edges.filter((e) => e.kind === 'cycle').length >= 2 && g.nodes.filter((n) => n.inCycle).length === 2;
    })());

  // 只读默认态与既有能力零回退（源码契约）
  console.log('\n[BT-1b] QuestGraph.vue 编辑模式与只读默认态零回退（源码契约）');
  const srcHas = (src, arr) => arr.every((k) => src.includes(k));
  ok('编辑模式默认关闭（const editing = ref(false)），工具栏提供「编辑模式 / 退出编辑」切换',
    qgSrc.includes('const editing = ref(false)') && qgSrc.includes("editing ? '退出编辑' : '编辑模式'") && qgSrc.includes('@click="toggleEdit"'));
  ok('编辑模式点击边可增/删/改依赖（addNewEdge / applyEdgeEdit / removeSelectedEdge + 边命中层）',
    srcHas(qgSrc, ['@click.stop="onEdgeClick(e)"', 'qg-edge-hit', 'addNewEdge', 'applyEdgeEdit', 'removeSelectedEdge', 'applyQuestEdgeChange']));
  ok('变更集结构化输出 { add_edges, remove_edges } 并回调宿主（patchListener / getEdgePatch）',
    srcHas(qgSrc, ['add_edges', 'remove_edges', 'patchListener', 'getEdgePatch', 'commitPatch']));
  ok('沿用既有 layoutQuestGraph 与断链/成环高亮、筛选/缩放/聚焦/SVG 导出全部保留',
    srcHas(qgSrc, ['layoutQuestGraph', 'qg-edge--missing', 'qg-edge--cycle', 'stroke-dasharray', 'filterQuestKeys', 'buildQuestSubgraph',
      'applyScale', 'onPanStart', 'focusSubgraph', 'exportSvg', 'buildGraphExportSvg', 'new Blob', 'a.download']));
  ok('既有 props/emit 契约保持不变（defineEmits([\'open\']) 原样保留；默认态节点单击仍 emit open）',
    qgSrc.includes("defineEmits(['open'])") && qgSrc.includes('emit(\'open\', key)') && qgSrc.includes('quests: { type: Array') && qgSrc.includes('highlightKey: { type: String'));
  ok('只读默认态不渲染边命中层（v-if="editing" 包住 qg-edge-hit），节点标题/单击行为仅编辑模式分流',
    /<template v-if="editing">\s*<path[\s\S]*?qg-edge-hit/.test(qgSrc) && qgSrc.includes('function onNodeClick(key)'));

  // ═══════════════ BT-2a：QuestBoard 草稿合并纯函数 ═══════════════
  console.log('\n[BT-2] 快捷编辑 + 依赖边变更合并草稿 payload（QuestBoard.vue 普通 <script>）');
  const chainFixture = [
    { id: 'ast_a', biz_key: 'A', title: '任务A', prerequisites: [] },
    { id: 'ast_b', biz_key: 'B', title: '任务B', prerequisites: ['A'] },
    { id: 'ast_c', biz_key: 'C', title: '任务C', prerequisites: ['B'] },
    { id: 'ast_d', biz_key: 'D', title: '任务D', prerequisites: [] },
  ];
  const patch1 = { add_edges: [{ from: 'D', to: 'A' }], remove_edges: [{ from: 'A', to: 'B' }] };
  const merged = qb.mergeEdgePatchIntoQuests(chainFixture, patch1);
  ok('mergeEdgePatchIntoQuests：仅返回受影响任务的新前置（A=[D]、B=[]）',
    deepEqual(Object.keys(merged).sort(), ['A', 'B']) && deepEqual(merged.A, ['D']) && deepEqual(merged.B, []), JSON.stringify(merged));

  const baseB = {
    quest_id: 'B', title_key: '任务B', desc_key: 'keep_me', trigger: { on: 'kill' },
    accept_text: '旧接取', progress_text: '旧进行', completed_text: '旧完成',
    giver_npc: 'npc_a', turn_in_npc: 'npc_a',
    objectives: [{ kind: 'kill', target_id: 'chicken', required: 2, optional: false, map_id: 'town' }],
    rewards: { gold: 10, xp: 20, items: [{ item_id: 'potion', count: 1 }] },
    prerequisites: ['A'],
  };
  const baseC = { quest_id: 'C', title_key: '任务C', objectives: [], rewards: { gold: 0, xp: 0 }, prerequisites: ['B'] };
  const formB = {
    accept_text: '新接取台词', progress_text: '新进行台词', completed_text: '新完成台词',
    giver_npc: 'npc_b', turn_in_npc: 'npc_b',
    objectives: [{ kind: 'collect', target_id: ' wolf_fang ', required: 3, optional: true, map_id: '' }],
    rewards: { gold: 99, xp: 120, items: [{ item_id: ' wolf_fang ', count: 2 }, { item_id: '  ', count: 9 }] },
  };
  const draftData = qb.buildQuestDraftData(baseB, formB, ['D']);
  ok('buildQuestDraftData 合并三段台词/目标/奖励/NPC/前置，保留未知字段（desc_key/trigger）且不修改原对象',
    draftData.accept_text === '新接取台词' && draftData.progress_text === '新进行台词' && draftData.completed_text === '新完成台词'
    && draftData.giver_npc === 'npc_b' && draftData.turn_in_npc === 'npc_b'
    && draftData.desc_key === 'keep_me' && draftData.trigger && draftData.trigger.on === 'kill'
    && deepEqual(draftData.prerequisites, ['D'])
    && baseB.accept_text === '旧接取' && deepEqual(baseB.prerequisites, ['A']));
  ok('目标清洗同口径（trim target_id、空 map_id 不写回、optional 布尔）',
    draftData.objectives.length === 1 && draftData.objectives[0].target_id === 'wolf_fang' && !('map_id' in draftData.objectives[0]) && draftData.objectives[0].optional === true);
  ok('奖励清洗同口径（过滤空 item_id、count 数字、gold/xp）',
    deepEqual(draftData.rewards, { gold: 99, xp: 120, items: [{ item_id: 'wolf_fang', count: 2 }] }), JSON.stringify(draftData.rewards));

  // 保存计划：选中 B（台词/目标/NPC 编辑）+ 依赖边变更（remove A→B, add D→B 或 A→? 构造多目标任务）
  const patchPlan = { add_edges: [{ from: 'D', to: 'B' }, { from: 'B', to: 'D' }], remove_edges: [{ from: 'A', to: 'B' }] };
  // 注意 B→D 与 D→B 同时会成环（B 依赖 D 且 D 依赖 B）→ 应被保存计划兜底拦截
  const cyclePlan = qb.buildQuestSavePlan({
    chainQuests: chainFixture, assetsDataByKey: { D: { quest_id: 'D', prerequisites: [] } },
    selectedKey: 'B', baseData: baseB, form: formB, patch: patchPlan,
  });
  ok('保存计划兜底拦截成环：B→D + D→B → ok=false 且 error 含「循环」',
    cyclePlan.ok === false && /循环/.test(cyclePlan.error || ''), JSON.stringify(cyclePlan));

  // 合法多目标变更：删 A→B、加 D→B（B 依赖 D）、加 B→A（A 依赖 B）——最终 A: [B] / B: [D] / C: [B] / D: [] 无环
  const patchMulti = { add_edges: [{ from: 'D', to: 'B' }, { from: 'B', to: 'A' }], remove_edges: [{ from: 'A', to: 'B' }] };
  const plan = qb.buildQuestSavePlan({
    chainQuests: chainFixture,
    assetsDataByKey: { A: { quest_id: 'A', title_key: '任务A', prerequisites: ['B'], rewards: { gold: 0, xp: 0 } } },
    selectedKey: 'B', baseData: baseB, form: formB, patch: patchMulti,
  });
  ok('buildQuestSavePlan：生成 2 条 PUT 草稿 payload（选中 B + 受影响 A），全部 method=PUT/status=draft/category=quest 资产路径',
    plan.ok === true && plan.payloads.length === 2
    && plan.payloads.every((p) => p.method === 'PUT' && p.body.status === 'draft' && /^\/assets\/ast_/.test(p.path) && p.biz_key && p.body.data && typeof p.body.data === 'object'), JSON.stringify(plan).slice(0, 400));
  const payB = plan.ok && plan.payloads.find((p) => p.biz_key === 'B');
  const payA = plan.ok && plan.payloads.find((p) => p.biz_key === 'A');
  ok('选中任务 payload：三段台词/目标/奖励/NPC 已合并 + prerequisites=[D]、status=draft',
    payB && payB.path === '/assets/ast_b' && payB.body.data.accept_text === '新接取台词' && payB.body.data.giver_npc === 'npc_b'
    && deepEqual(payB.body.data.prerequisites, ['D']) && payB.body.data.desc_key === 'keep_me' && payB.body.status === 'draft');
  ok('受影响其它任务 payload：仅 prerequisites 更新（A=[B]），其它字段保留自最新 data，status=draft',
    payA && payA.path === '/assets/ast_a' && deepEqual(payA.body.data.prerequisites, ['B']) && payA.body.data.quest_id === 'A' && payA.changed.length === 1 && payA.changed[0] === 'prerequisites');
  const open = plan.ok && plan.payloads.filter((p) => !(p.method === 'PUT' && p.body.status === 'draft'));
  ok('保存计划不包含任何发布/非草稿动作（无 publish 字段；状态一律 draft）', plan.ok === true && open && open.length === 0);

  // 缺少受影响任务 data 时拒绝（避免覆盖其它任务 data 丢字段）
  const planMissing = qb.buildQuestSavePlan({ chainQuests: chainFixture, assetsDataByKey: {}, selectedKey: 'B', baseData: baseB, form: formB, patch: patchMulti });
  ok('缺少受影响任务 data 时拒绝生成计划（不冒险覆盖其它任务 data）', planMissing.ok === false && /缺少受影响任务的资产数据/.test(planMissing.error || ''), JSON.stringify(planMissing));

  // 新增任务 payload（既有 POST /api/assets 草稿；无发布字段）
  const createData = qb.buildQuestCreateDraftData({
    quest_id: 'q_bt_new', title_key: 'BT 新建', quest_type: 0, giver_npc: 'npc_a', turn_in_npc: 'npc_a', min_level: 1, max_level: null, chapter: null,
    prerequisites: ['B'], accept_text: 'a', progress_text: 'p', completed_text: 'c',
    objectives: [{ kind: 'kill', target_id: 'chicken', required: 1, optional: false, map_id: 'town' }],
    rewards: { gold: 1, xp: 2, items: [{ item_id: 'potion', count: 1 }] },
  });
  ok('buildQuestCreateDraftData：新增任务 payload 仅含任务草稿字段（无发布/文件路径字段）',
    createData.quest_id === 'q_bt_new' && createData.title_key === 'BT 新建' && deepEqual(createData.prerequisites, ['B'])
    && !('publish' in createData) && !('source_path' in createData) && createData.accept_text === 'a');

  // 源码契约：快捷编辑面板字段 + 合并保存 + 引导发布页 + 仅草稿
  console.log('\n[BT-2b] QuestBoard.vue 快捷编辑面板与保存红线（源码契约）');
  ok('连线图节点侧快捷编辑面板含三段台词 + 目标/奖励 + NPC 引用',
    srcHas(qbSrc, ['quest-quick-panel', '三段台词', 'accept_text', 'progress_text', 'completed_text',
      '目标（objectives）', '奖励（rewards）', 'NPC 引用', 'giver_npc', 'turn_in_npc', '未找到 NPC：']));
  ok('快捷编辑与依赖边变更集合并保存，并显示 add_edges/remove_edges 与受影响任务',
    srcHas(qbSrc, ['edgePatch', 'add_edges', 'remove_edges', 'mergeEdgePatchIntoQuests', 'buildQuestSavePlan', 'saveQuickDraft', '保存草稿（合并依赖边）', '受影响任务']));
  ok('保存仅 PUT category=quest 草稿并引导去发布页 diff 二次确认（不调用发布 API）',
    srcHas(qbSrc, ["method: item.method", "status: 'draft'", 'diff 二次确认', '/system/publish', 'goQuickPublish'])
    && !/api\(\s*['"`]\/publish/.test(qbSrc));
  ok('既有新增任务向导（POST /api/assets category=quest）与详情弹窗/复制向导保留',
    srcHas(qbSrc, ["method: 'POST'", "category: 'quest'", 'openCopy', 'DetailDialog', 'QuestDetailPanel', "route.query.view === 'graph'"]));
  const questsRouteSrc = fs.readFileSync(path.join(SERVER_DIR, 'src', 'routes', 'quests.js'), 'utf8');
  ok('routes/quests.js 未改（只读：仅 GET /chain，无 POST/PUT/DELETE 写入口）',
    questsRouteSrc.includes("r.get('/chain'") && !/\br\.(post|put|delete|patch)\(/.test(questsRouteSrc));

  // ═══════════════ BT-2c：真实 HTTP 草稿保存（临时项目 5228） ═══════════════
  console.log('\n[BT-2c] 临时服务 5228：草稿保存 payload 实测（仅写 category=quest 草稿）');
  fs.mkdirSync(path.join(PROJECT_PATH, '.asset-board'), { recursive: true });
  fs.mkdirSync(SAVE_DIR, { recursive: true });
  const srcBoard = path.join(SOURCE_PROJECT, '.asset-board');
  for (const f of ['asset-board.db', 'asset-board.db-wal', 'asset-board.db-shm']) {
    const s = path.join(srcBoard, f);
    if (fs.existsSync(s)) fs.copyFileSync(s, path.join(PROJECT_PATH, '.asset-board', f));
  }
  try { fs.symlinkSync(path.join(SOURCE_PROJECT, 'assets'), path.join(PROJECT_PATH, 'assets'), process.platform === 'win32' ? 'junction' : 'dir'); } catch { /* noop */ }
  const probe = new DatabaseSync(path.join(PROJECT_PATH, '.asset-board', 'asset-board.db'), { readOnly: true });
  const row = probe.prepare('SELECT project_id, COUNT(*) c FROM asset GROUP BY project_id ORDER BY c DESC LIMIT 1').get();
  const pid = row.project_id;
  probe.close();
  const reg = new DatabaseSync(path.join(DATA_DIR, 'registry.db'));
  reg.exec('CREATE TABLE IF NOT EXISTS project (id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL, created_at TEXT NOT NULL, client_request_id TEXT); CREATE TABLE IF NOT EXISTS nav_config (key TEXT PRIMARY KEY, value TEXT NOT NULL);');
  reg.prepare('INSERT OR REPLACE INTO project (id,name,path,created_at) VALUES (?,?,?,?)').run(pid, 'BT-88 临时项目', PROJECT_PATH, new Date().toISOString());
  reg.close();
  // 子进程使用最小净化环境（只保留系统必需变量 + 本测试参数）：
  // 避免 dev-board 运行器注入的 NODE_OPTIONS/NODE_CHANNEL_FD 等导致孙进程 node 启动异常（曾见 ncrypto::CSPRNG 断言）。
  const CHILD_ENV_KEYS = ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'windir', 'ComSpec', 'COMSPEC', 'TEMP', 'TMP',
    'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'ProgramFiles', 'ProgramFiles(x86)',
    'CommonProgramFiles', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS', 'PATHEXT'];
  const childEnv = {};
  for (const k of CHILD_ENV_KEYS) if (process.env[k] !== undefined) childEnv[k] = process.env[k];
  childEnv.PORT = String(PORT);
  childEnv.ASSETBOARD_DATA_DIR = DATA_DIR;
  childEnv.ASSETBOARD_SAVE_DIR = SAVE_DIR;
  const srv = spawn(process.execPath, ['src/index.js'], {
    cwd: SERVER_DIR,
    env: childEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let srvLog = '';
  srv.stdout.on('data', (d) => { srvLog += d; });
  srv.stderr.on('data', (d) => { srvLog += d; });
  try {
    let up = false;
    for (let i = 0; i < 80; i++) {
      try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1500) }); if (r.ok) { up = true; break; } } catch { /* retry */ }
      if (srv.exitCode !== null) break;
      await sleep(250);
    }
    ok('临时服务 5228 已启动', up, srvLog.slice(0, 240));
    if (!up) throw new Error('服务未启动：' + srvLog);
    const q = `?project=${encodeURIComponent(pid)}`;
    const api = async (method, p, body) => {
      const full = p.startsWith('/api/') ? p : '/api' + p;
      const r = await fetch(BASE + full + (full.includes('?') ? '&' + q.slice(1) : q), { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      const text = await r.text();
      let json = null; try { json = JSON.parse(text); } catch { /* noop */ }
      return { status: r.status, json, text };
    };
    const chainResp = await api('GET', '/api/quests/chain');
    const chainData = chainResp.json && chainResp.json.data;
    ok('GET /api/quests/chain 返回真实任务链（含 78 任务与前置边）',
      chainResp.status === 200 && chainData && chainData.quests.length >= 70 && chainData.summary.edges > 0, chainResp.text.slice(0, 180));
    const chainQuests = chainData.quests.map((x) => ({ ...x, prerequisites: (x.prerequisites || []).map(String) }));
    const jobsBefore = await api('GET', '/api/publish/jobs');
    const jobsCount = (resp) => {
      const d = resp.json && resp.json.data;
      if (Array.isArray(d)) return d.length;
      if (d && Array.isArray(d.jobs)) return d.jobs.length;
      if (d && Array.isArray(d.items)) return d.items.length;
      return 0;
    };
    const beforeCount = jobsCount(jobsBefore);

    // 目标：带前置的任务（B）；候选新前置（不与 B 成环）；其它受影响目标任务（无前置根任务）
    const target = chainQuests.find((x) => x.id && (x.prerequisites || []).length > 0 && x.biz_key);
    const oldPre = target.prerequisites[0];
    const baseEdgesReal = qg.questBaseEdges(chainQuests);
    let edges = qg.applyQuestEdgeChange(chainQuests, baseEdgesReal, { op: 'remove', edge: { from: oldPre, to: target.biz_key } }).edges;
    let candidate = '';
    for (const cand of chainQuests) {
      if (cand.biz_key === target.biz_key || cand.biz_key === oldPre) continue;
      const r = qg.applyQuestEdgeChange(chainQuests, edges, { op: 'add', edge: { from: cand.biz_key, to: target.biz_key } });
      if (r.ok) { candidate = cand.biz_key; edges = r.edges; break; }
    }
    let other = null;
    for (const cand of chainQuests) {
      if (cand.biz_key === target.biz_key || cand.biz_key === candidate) continue;
      if ((cand.prerequisites || []).length) continue;
      const r = qg.applyQuestEdgeChange(chainQuests, edges, { op: 'add', edge: { from: target.biz_key, to: cand.biz_key } });
      if (r.ok) { other = cand; edges = r.edges; break; }
    }
    ok('选定测试任务：目标带已有前置、候选新前置合法、另有可受影响目标任务',
      !!target && !!candidate && !!other, JSON.stringify({ target: target && target.biz_key, oldPre, candidate, other: other && other.biz_key }));
    const patchReal = qg.diffQuestEdges(baseEdgesReal, edges);
    ok('真实数据上变更集合法：remove_edges 含旧前置、add_edges 含新前置（无自环/成环/断链）',
      patchReal.remove_edges.some((e) => e.from === oldPre && e.to === target.biz_key)
      && patchReal.add_edges.some((e) => e.from === candidate && e.to === target.biz_key)
      && qg.deriveQuestIssues(qg.questsWithEdges(chainQuests, edges)).every((i) => i.code !== 'cycle'), JSON.stringify(patchReal));

    const tAssetResp = await api('GET', `/api/assets/${target.id}`);
    const otherAssetResp = await api('GET', `/api/assets/${other.id}`);
    const baseTarget = tAssetResp.json.data.data;
    const baseOther = otherAssetResp.json.data.data;
    ok('读取目标任务与受影响任务的完整 data', !!baseTarget && !!baseOther);
    const catResp = await api('GET', '/api/categories/quest');
    const schema = (catResp.json && catResp.json.data && catResp.json.data.schema) || [];
    const giverOpts = ((schema.find((f) => f.key === 'giver_npc') || {}).options || []).map(String);
    const turnOpts = ((schema.find((f) => f.key === 'turn_in_npc') || {}).options || giverOpts).map(String);
    const pickAlt = (opts, cur) => opts.find((x) => x && x !== cur) || cur;
    const giverNew = pickAlt(giverOpts, baseTarget.giver_npc);
    const turnNew = pickAlt(turnOpts, baseTarget.turn_in_npc);
    const baseObjectives = Array.isArray(baseTarget.objectives) ? baseTarget.objectives : [];
    const formReal = {
      accept_text: 'BT 快捷编辑：接取台词（草稿）',
      progress_text: 'BT 快捷编辑：进行中台词（草稿）',
      completed_text: 'BT 快捷编辑：完成台词（草稿）',
      giver_npc: String(giverNew || baseTarget.giver_npc || ''),
      turn_in_npc: String(turnNew || baseTarget.turn_in_npc || ''),
      objectives: baseObjectives.length
        ? baseObjectives.map((o, i) => (i === 0 ? { ...o, required: Number(o.required || 0) + 1 } : o))
        : [{ kind: 'kill', target_id: 'chicken', required: 1, optional: false, map_id: 'town' }],
      rewards: { gold: Number(baseTarget.rewards?.gold || 0) + 7, xp: Number(baseTarget.rewards?.xp || 0) + 11, items: Array.isArray(baseTarget.rewards?.items) ? baseTarget.rewards.items : [] },
    };
    const planReal = qb.buildQuestSavePlan({
      chainQuests,
      assetsDataByKey: { [other.biz_key]: baseOther },
      selectedKey: target.biz_key,
      baseData: baseTarget,
      form: formReal,
      patch: patchReal,
    });
    ok('真实数据保存计划：2 条 PUT 草稿（目标 + 受影响任务），status=draft',
      planReal.ok === true && planReal.payloads.length === 2 && planReal.payloads.every((p) => p.method === 'PUT' && p.body.status === 'draft'), JSON.stringify(planReal).slice(0, 300));

    let allPutOk = true;
    const putResults = [];
    for (const item of planReal.payloads) {
      const r = await api('PUT', item.path, item.body);
      putResults.push({ path: item.path, status: r.status, ok: r.json && r.json.success });
      if (!(r.status === 200 && r.json && r.json.success === true)) allPutOk = false;
    }
    ok('按计划执行 PUT 草稿保存全部成功（既有 PUT /api/assets/:id）', allPutOk, JSON.stringify(putResults));
    const tAfter = await api('GET', `/api/assets/${target.id}`);
    const oAfter = await api('GET', `/api/assets/${other.id}`);
    const dT = tAfter.json.data.data;
    const dO = oAfter.json.data.data;
    ok('目标任务草稿：三段台词/目标/奖励/NPC 合并成功，保留未编辑字段，status=draft',
      tAfter.json.data.status === 'draft'
      && dT.accept_text === formReal.accept_text && dT.progress_text === formReal.progress_text && dT.completed_text === formReal.completed_text
      && dT.giver_npc === formReal.giver_npc && dT.turn_in_npc === formReal.turn_in_npc
      && dT.rewards.gold === formReal.rewards.gold && dT.rewards.xp === formReal.rewards.xp
      && dT.objectives[0].required === formReal.objectives[0].required
      && dT.title_key === baseTarget.title_key && dT.quest_id === baseTarget.quest_id,
      JSON.stringify({ status: tAfter.json.data.status, giver: dT.giver_npc, wantG: formReal.giver_npc }));
    ok('目标任务草稿：依赖边合并结果 prerequisites = 旧前置移除 + 新前置加入',
      deepEqual([...dT.prerequisites].sort(), [...(planReal.prereqMap[target.biz_key] || [])].sort())
      && !dT.prerequisites.includes(oldPre) && dT.prerequisites.includes(candidate), JSON.stringify(dT.prerequisites));
    ok('受影响其它任务草稿：仅 prerequisites 更新（含目标作为前置），status=draft、其它字段保留',
      oAfter.json.data.status === 'draft' && dO.prerequisites.includes(target.biz_key)
      && deepEqual(oAfter.json.data.data.quest_id, baseOther.quest_id) && deepEqual(dO.rewards, baseOther.rewards), JSON.stringify({ status: oAfter.json.data.status, pre: dO.prerequisites }));

    const chainAfter = await api('GET', '/api/quests/chain');
    const cd2 = chainAfter.json.data;
    const t2 = cd2.quests.find((x) => x.biz_key === target.biz_key);
    const o2 = cd2.quests.find((x) => x.biz_key === other.biz_key);
    ok('保存后 /api/quests/chain 反映新依赖边，且无成环（cycles=0）',
      t2.prerequisites.includes(candidate) && !t2.prerequisites.includes(oldPre) && o2.prerequisites.includes(target.biz_key) && cd2.summary.cycles === 0,
      JSON.stringify({ t: t2.prerequisites, o: o2.prerequisites, cycles: cd2.summary.cycles }));

    const jobsAfter = await api('GET', '/api/publish/jobs');
    ok('草稿保存未产生 publish_job（未绕过两步发布红线）', jobsCount(jobsAfter) === beforeCount, `before=${beforeCount} after=${jobsCount(jobsAfter)}`);

    // 服务端兜底：自环/成环仍会被 PUT 校验拒绝（400），数据不被改写
    const badSelf = clone(baseTarget);
    badSelf.accept_text = '不应保存';
    badSelf.prerequisites = [target.biz_key];
    const badResp = await api('PUT', `/api/assets/${target.id}`, { data: badSelf, status: 'draft' });
    const tStill = await api('GET', `/api/assets/${target.id}`);
    ok('服务端兜底：自引用 PUT 被 400 拦截且草稿未被改写', badResp.status === 400 && badResp.json && badResp.json.success === false && tStill.json.data.data.accept_text === formReal.accept_text, JSON.stringify(badResp.json).slice(0, 220));

    // 既有 POST /api/assets 新增 category=quest 草稿（BT 未改坏新增链路）
    const newKey = `q_bt_edit_${Date.now()}`;
    const createDataReal = qb.buildQuestCreateDraftData({
      quest_id: newKey, title_key: 'BT 测试新任务', quest_type: 0, giver_npc: formReal.giver_npc, turn_in_npc: formReal.turn_in_npc,
      min_level: 1, max_level: null, chapter: null, prerequisites: [target.biz_key],
      accept_text: 'a', progress_text: 'p', completed_text: 'c',
      objectives: [{ kind: 'kill', target_id: 'chicken', required: 1, optional: false, map_id: 'town' }],
      rewards: { gold: 1, xp: 2, items: [] },
    });
    const postResp = await api('POST', '/api/assets', { category: 'quest', biz_key: newKey, name: createDataReal.title_key, data: createDataReal });
    ok('既有 POST /api/assets 新增 category=quest 草稿成功且 status=draft',
      postResp.status === 200 && postResp.json && postResp.json.success === true && postResp.json.data.category === 'quest' && postResp.json.data.status === 'draft', JSON.stringify(postResp.json).slice(0, 260));
    const jobsAfter2 = await api('GET', '/api/publish/jobs');
    ok('POST 新增任务同样未产生 publish_job', jobsCount(jobsAfter2) === beforeCount);
  } finally {
    try { srv.kill('SIGTERM'); } catch { /* noop */ }
    await sleep(300);
  }

  // ═══════════════ BT-3：与 quest_graph.test.mjs 断言兼容 ═══════════════
  console.log('\n[BT-3] 与既有 quest_graph.test.mjs 断言兼容（逐项收集）');
  const qgResults = { total: 0, failed: [] };
  const origLog = console.log;
  try {
    console.log = () => {};
    runQuestGraphAssertions({ ok: (name, cond, extra = '') => { qgResults.total += 1; if (!cond) qgResults.failed.push({ name, extra }); } });
  } finally {
    console.log = origLog;
  }
  // 已知旧期望（非 BT 引入）：会话 BG/AB-046 已在真实库修复 4 处任务 NPC 缺失，q_bounty_wolf_fang/q_main_01_01 不再引用 npc_board/npc_guard；
  // quest_graph.test.mjs 的 W1 仍按修复前数据断言（与 BE 交接提到 V9 同一根因），由测试归属方更新。
  const KNOWN_STALE = ['npc_board / npc_guard 显式标为缺失 NPC'];
  const unexpected = qgResults.failed.filter((f) => !KNOWN_STALE.some((k) => f.name.includes(k)));
  ok(`quest_graph.test.mjs 断言收集 ≥60 项且除已知真实数据旧期望外全部通过（total=${qgResults.total}，failed=${qgResults.failed.length}）`,
    qgResults.total >= 60 && unexpected.length === 0, JSON.stringify({ failed: qgResults.failed.map((f) => f.name), unexpected }));
  const wiringFailed = qgResults.failed.filter((f) => /QuestGraph|QuestBoard|QuestDetailPanel|NpcBoard|NpcDetailPanel|导出 SVG|筛选|聚焦|顶部计数|子图/.test(f.name) && !KNOWN_STALE.some((k) => f.name.includes(k)));
  ok('与本次改动相关的 QuestGraph/QuestBoard 源码接线断言（筛选/缩放/聚焦/SVG 导出/新增向导/复制）零失败',
    wiringFailed.length === 0 && qgResults.total >= 60, JSON.stringify(wiringFailed));
  // 额外独立跑一次 quest_graph.test.mjs 进程，确认其行为与收集一致（exit 1 仅因上述旧数据期望；若未来被修复则为 0）
  const sub = spawnSync(process.execPath, [path.join(HERE, 'quest_graph.test.mjs')], { encoding: 'utf8', timeout: 60000, env: childEnv });
  const subFailed = String(sub.stdout || '').split(/\r?\n/).filter((l) => l.includes('✗')).map((l) => l.replace(/^.*✗\s*/, ''));
  ok('独立进程复跑 quest_graph.test.mjs：失败项仅限已知 W1 真实数据旧期望（无新增失败）',
    subFailed.length === qgResults.failed.length && subFailed.every((n) => KNOWN_STALE.some((k) => n.includes(k))), JSON.stringify({ status: sub.status, subFailed }));

  console.log('\n' + JSON.stringify({ summary: { pass, fail }, metrics: { qg_assertions_total: qgResults.total, qg_known_stale: qgResults.failed.map((f) => f.name) } }));
  console.log(`\n通过 ${pass} / 失败 ${fail}`);
  if (fail > 0) { console.log('失败项：\n - ' + failed.join('\n - ')); process.exitCode = 1; }
}

main().catch((e) => { console.error(e); process.exit(1); });
