// questGraph.js — 任务连线图布局纯函数（A-0 桩，A-11 实现完整布局）
// 契约：layoutQuestGraph(quests, issues) → { nodes, edges, ghosts, width, height }
export const NODE_W = 200;
export const NODE_H = 78;
export const GAP_X = 220;
export const GAP_Y = 110;

export function layoutQuestGraph(quests = [], issues = []) {
  return { nodes: [], edges: [], ghosts: [], width: 0, height: 0 };
}

export default { layoutQuestGraph, NODE_W, NODE_H, GAP_X, GAP_Y };
