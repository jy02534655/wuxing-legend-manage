// quests.js — 任务链视图（§6.3 / P2）：章节分组、前置边、断链与循环检测
import express from 'express';
import { withProject } from './_ctx.js';

const r = express.Router();

r.get('/chain', (req, res) => withProject(req, res, (project, db) => {
  const rows = db.prepare(`SELECT id, biz_key, name, data FROM asset WHERE project_id = ? AND category = 'quest' ORDER BY biz_key`).all(project.id);
  const quests = rows.map((row) => {
    let d = {};
    try { d = JSON.parse(row.data || '{}'); } catch { /* noop */ }
    return {
      id: row.id, biz_key: row.biz_key, name: row.name, title: d.title_key || row.name,
      chapter: d.chapter === undefined ? null : d.chapter, quest_type: d.quest_type ?? null,
      min_level: d.min_level ?? null, max_level: d.max_level ?? null,
      giver_npc: d.giver_npc || '', turn_in_npc: d.turn_in_npc || '',
      retired: !!d.retired, repeatable: !!d.repeatable,
      prerequisites: Array.isArray(d.prerequisites) ? d.prerequisites.map(String) : [],
      objective_count: Array.isArray(d.objectives) ? d.objectives.length : 0,
      reward: { gold: (d.rewards && d.rewards.gold) ?? 0, xp: (d.rewards && d.rewards.xp) ?? 0, items: ((d.rewards && d.rewards.items) || []).length },
    };
  });
  const byKey = new Map(quests.map((q) => [q.biz_key, q]));

  const issues = [];
  // 断链：前置任务不存在
  for (const q of quests) {
    for (const p of q.prerequisites) {
      if (!byKey.has(p)) issues.push({ code: 'missing', quest: q.biz_key, target: p, message: `${q.biz_key} 的前置任务 ${p} 不存在` });
    }
  }
  // 循环：前置成环
  const state = new Map();
  const reported = new Set();
  const visit = (key, stack) => {
    if (state.get(key) === 2) return;
    if (state.get(key) === 1) {
      const cycle = stack.slice(stack.indexOf(key)).concat(key);
      const sig = [...new Set(cycle)].sort().join('|');
      if (!reported.has(sig)) {
        reported.add(sig);
        issues.push({ code: 'cycle', quest: key, cycle, message: `前置成环：${cycle.join(' → ')}` });
      }
      return;
    }
    state.set(key, 1);
    const q = byKey.get(key);
    for (const p of (q ? q.prerequisites : [])) if (byKey.has(p)) visit(p, stack.concat(key));
    state.set(key, 2);
  };
  for (const q of quests) if (!state.has(q.biz_key)) visit(q.biz_key, []);

  const dependents = new Map();
  for (const q of quests) for (const p of q.prerequisites) {
    if (!dependents.has(p)) dependents.set(p, []);
    dependents.get(p).push(q.biz_key);
  }
  const chapterOf = (q) => (q.chapter === null || q.chapter === undefined || q.chapter === '' ? '未分章' : `第 ${q.chapter} 章`);
  const chapters = [...new Set(quests.map(chapterOf))].sort((a, b) => {
    const na = Number((a.match(/\d+/) || [])[0] ?? 1e9);
    const nb = Number((b.match(/\d+/) || [])[0] ?? 1e9);
    return na - nb || a.localeCompare(b);
  });

  return {
    quests: quests.map((q) => ({ ...q, chapter_label: chapterOf(q), dependents: dependents.get(q.biz_key) || [] })),
    chapters,
    issues,
    summary: {
      quests: quests.length,
      edges: quests.reduce((n, q) => n + q.prerequisites.length, 0),
      missing: issues.filter((i) => i.code === 'missing').length,
      cycles: issues.filter((i) => i.code === 'cycle').length,
      retired: quests.filter((q) => q.retired).length,
    },
  };
}));

export default r;
