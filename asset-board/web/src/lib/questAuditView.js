// web/src/lib/questAuditView.js — 会话 DG（AB-PLAN-127 / AB-REQ-131 / A233 / AB-079）：
// 将巡检问题按「任务 → 问题 → 建议」分组，生成可筛选问题清单与关系图高亮映射（node/edge ID 与 QuestGraph 对齐）。
// 红线：纯函数，不修改 QuestGraph.vue/QuestBoard.vue/routes/quests.js。

const SEVERITY_ORDER = { high: 0, medium: 1, low: 2 };

/** 将 auditQuests 结果转成视图模型：分组清单 + 高亮映射。 */
export function buildQuestAuditView(auditResult, questMeta = {}) {
  const { issues = [], byQuest = {}, summary = {} } = auditResult || {};
  const questTitle = (id) => (questMeta[id] && (questMeta[id].title || questMeta[id].name)) || id;

  // 分组清单
  const groups = [];
  for (const [questId, list] of Object.entries(byQuest)) {
    if (!list || !list.length) continue;
    groups.push({
      quest_id: questId,
      title: questTitle(questId),
      severity: list.some((i) => i.severity === 'high') ? 'high' : (list.some((i) => i.severity === 'medium') ? 'medium' : 'low'),
      issues: list.map((i) => ({
        code: i.code,
        severity: i.severity,
        field: i.field,
        message: i.message,
        suggestion: suggestionFor(i.code, i),
      })),
    });
  }
  groups.sort((a, b) => (SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]) || a.quest_id.localeCompare(b.quest_id));

  // 高亮映射：quest_id -> { highlighted: true, codes: [...] }，与 QuestGraph 节点主键（biz_key/quest_id）对齐
  const highlight = {};
  for (const i of issues) {
    if (!highlight[i.quest]) highlight[i.quest] = { highlighted: true, codes: [] };
    if (!highlight[i.quest].codes.includes(i.code)) highlight[i.quest].codes.push(i.code);
  }

  // 筛选
  const filterIssues = ({ severity, code } = {}) => {
    return issues
      .filter((i) => (!severity || i.severity === severity) && (!code || i.code === code))
      .map((i) => ({ ...i, quest_title: questTitle(i.quest), suggestion: suggestionFor(i.code, i) }));
  };

  return { groups, highlight, summary, filterIssues, count: issues.length };
}

function suggestionFor(code, issue) {
  switch (code) {
    case 'empty_or_placeholder_text': return `补全「${issue.field}」台词，避免占位/空值`;
    case 'broken_npc_ref': return `将「${issue.field}」指向存在的 NPC，或删除该引用`;
    case 'prereq_cycle': return `解除成环：${(issue.cycle || []).join(' → ')} 中的前置边`;
    case 'broken_prereq_ref': return `修正前置任务引用「${issue.message.match(/「(.+?)」/)?.[1] || ''}」`;
    case 'orphan_quest': return '确认是否为废弃任务，或为其补前置/被依赖边';
    case 'missing_chapter': return '为主线索任务补充分章编号';
    case 'duplicate_prereq': return '去重前置列表';
    default: return '人工核查';
  }
}

export default { buildQuestAuditView };