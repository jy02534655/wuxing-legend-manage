// core/questAudit.js — 会话 DG（AB-PLAN-127 / AB-REQ-131 / A233 / AB-079）R7：
// 任务链台词/NPC 引用完整性与关系图异常巡检（只读 quests.json + npcs 注册表）。
// 红线：纯函数，不修改任务/NPC 源数据；与既有 /api/quests/chain 的 issues 结构兼容。

const PLACEHOLDER_RE = /^(待补|占位|TODO|TBD|待填写|xxx+|-+|\s*)$/i;

/**
 * 巡检任务链。
 * @param {object} questsRaw quests.json 解析结果（含 entries[]）
 * @param {object} npcIndex npc 注册表（npc_id -> true）
 * @returns {{ issues: Array, summary: object, byQuest: object }}
 */
export function auditQuests(questsRaw, npcIndex) {
  const entries = Array.isArray(questsRaw && questsRaw.entries) ? questsRaw.entries : [];
  const byKey = new Map(entries.map((q) => [String(q.quest_id), q]));
  const issues = [];

  const push = (questId, code, severity, field, message, extra = {}) => {
    issues.push({ quest: String(questId), code, severity, field, message, ...extra });
  };

  // 1) 台词空值/占位
  for (const q of entries) {
    const id = String(q.quest_id);
    for (const field of ['accept_text', 'progress_text', 'completed_text']) {
      const v = q[field];
      if (v === undefined || v === null || String(v).trim() === '' || PLACEHOLDER_RE.test(String(v).trim())) {
        push(id, 'empty_or_placeholder_text', 'medium', field, `台词「${field}」为空或占位`);
      }
    }
  }

  // 2) NPC 引用失效
  for (const q of entries) {
    const id = String(q.quest_id);
    for (const field of ['giver_npc', 'turn_in_npc']) {
      const npc = String(q[field] || '');
      if (!npc) continue; // 允许空（如 Boss 准备类）
      if (!npcIndex || !npcIndex[npc]) {
        push(id, 'broken_npc_ref', 'high', field, `NPC 引用「${npc}」不存在`);
      }
    }
  }

  // 3) 前置成环（DFS）
  const state = new Map();
  const reported = new Set();
  const visit = (key, stack) => {
    if (state.get(key) === 2) return;
    if (state.get(key) === 1) {
      const cycle = stack.slice(stack.indexOf(key)).concat(key);
      const sig = [...new Set(cycle)].sort().join('|');
      if (!reported.has(sig)) {
        reported.add(sig);
        push(key, 'prereq_cycle', 'high', 'prerequisites', `前置成环：${cycle.join(' → ')}`, { cycle });
      }
      return;
    }
    state.set(key, 1);
    const q = byKey.get(key);
    for (const p of (q && Array.isArray(q.prerequisites) ? q.prerequisites : [])) {
      const ps = String(p);
      if (byKey.has(ps)) visit(ps, stack.concat(key));
      else push(key, 'broken_prereq_ref', 'high', 'prerequisites', `前置任务「${ps}」不存在`);
    }
    state.set(key, 2);
  };
  for (const q of entries) if (!state.has(String(q.quest_id))) visit(String(q.quest_id), []);

  // 4) 孤儿任务（无前置且无人依赖）
  const dependents = new Map();
  for (const q of entries) {
    for (const p of (Array.isArray(q.prerequisites) ? q.prerequisites : [])) {
      const ps = String(p);
      if (!dependents.has(ps)) dependents.set(ps, []);
      dependents.get(ps).push(String(q.quest_id));
    }
  }
  for (const q of entries) {
    const id = String(q.quest_id);
    const hasPrereq = (Array.isArray(q.prerequisites) ? q.prerequisites : []).length > 0;
    if (!hasPrereq && !(dependents.get(id) || []).length) {
      push(id, 'orphan_quest', 'low', 'prerequisites', '孤立任务：无前置且无人依赖');
    }
  }

  // 5) 章节缺失（主线 quest_type=0 无 chapter）
  for (const q of entries) {
    const id = String(q.quest_id);
    if (Number(q.quest_type) === 0 && (q.chapter === undefined || q.chapter === null || q.chapter === '')) {
      push(id, 'missing_chapter', 'medium', 'chapter', '主线任务缺章节编号');
    }
  }

  // 6) 重复前置
  for (const q of entries) {
    const id = String(q.quest_id);
    const seen = new Set();
    for (const p of (Array.isArray(q.prerequisites) ? q.prerequisites : [])) {
      const ps = String(p);
      if (seen.has(ps)) push(id, 'duplicate_prereq', 'low', 'prerequisites', `重复前置「${ps}」`);
      seen.add(ps);
    }
  }

  // 汇总
  const count = (code) => issues.filter((i) => i.code === code).length;
  const summary = {
    quests: entries.length,
    issues: issues.length,
    empty_or_placeholder_text: count('empty_or_placeholder_text'),
    broken_npc_ref: count('broken_npc_ref'),
    prereq_cycle: count('prereq_cycle'),
    broken_prereq_ref: count('broken_prereq_ref'),
    orphan_quest: count('orphan_quest'),
    missing_chapter: count('missing_chapter'),
    duplicate_prereq: count('duplicate_prereq'),
  };

  // 按任务分组（供视图）
  const byQuest = {};
  for (const q of entries) byQuest[String(q.quest_id)] = [];
  for (const i of issues) {
    if (!byQuest[i.quest]) byQuest[i.quest] = [];
    byQuest[i.quest].push(i);
  }

  return { issues, summary, byQuest };
}

export default { auditQuests };