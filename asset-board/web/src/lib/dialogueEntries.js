// dialogueEntries.js — NPC 条件台词 dialogue_entries 的前端纯逻辑（AB-PLAN-16 / AB-REQ-16）
// 与游戏侧契约一致（scripts/data/ls_npc_data.gd::select_dialogue_text）：
//   priority 越大越先命中，同优先级保持配置顺序；conditions 缺省表示无条件命中。

export const DIALOGUE_QUEST_STATUSES = ['locked', 'available', 'active', 'ready', 'completed'];

export function newDialogueEntry() {
  return { id: '', priority: 0, text: '', min_level: null, quest_id: '', quest_status: '', flags_all: '', flags_none: '' };
}

function splitFlags(v) {
  return String(v ?? '').split(/[,，]/).map((s) => s.trim()).filter(Boolean);
}

/** 资产里的 dialogue_entries → 可编辑行（flags 数组转逗号分隔文本，缺省字段补空） */
export function hydrateDialogueEntries(entries) {
  return (Array.isArray(entries) ? entries : []).map((e) => {
    const c = (e && e.conditions) || {};
    return {
      id: e && e.id !== undefined && e.id !== null ? String(e.id) : '',
      priority: e && Number.isInteger(e.priority) ? e.priority : Number((e && e.priority) || 0),
      text: e && e.text !== undefined && e.text !== null ? String(e.text) : '',
      min_level: c.min_level !== undefined && c.min_level !== null ? c.min_level : null,
      quest_id: c.quest_id ? String(c.quest_id) : '',
      quest_status: c.quest_status ? String(c.quest_status) : '',
      flags_all: Array.isArray(c.flags_all) ? c.flags_all.join(', ') : '',
      flags_none: Array.isArray(c.flags_none) ? c.flags_none.join(', ') : '',
    };
  });
}

/** 可编辑行 → 写回 data 的 dialogue_entries（省略空条件，保持游戏侧字段形态） */
export function buildDialogueEntries(rows) {
  return (Array.isArray(rows) ? rows : []).map((r) => {
    const out = {};
    const id = String(r.id ?? '').trim();
    if (id) out.id = id;
    out.priority = Number(r.priority ?? 0);
    out.text = String(r.text ?? '');
    const c = {};
    if (r.min_level !== '' && r.min_level !== null && r.min_level !== undefined) c.min_level = Number(r.min_level);
    const qid = String(r.quest_id ?? '').trim();
    if (qid) c.quest_id = qid;
    if (r.quest_status) c.quest_status = String(r.quest_status);
    const fa = splitFlags(r.flags_all);
    if (fa.length) c.flags_all = fa;
    const fn = splitFlags(r.flags_none);
    if (fn.length) c.flags_none = fn;
    out.conditions = c;
    return out;
  });
}

/** 行级校验（保存前先在前端拦一层；后端仍会做权威校验含 quest_id 存在性） */
export function validateDialogueRows(rows) {
  const errors = [];
  const list = Array.isArray(rows) ? rows : [];
  list.forEach((r, i) => {
    const base = `dialogue_entries[${i}]`;
    if (!String(r.text ?? '').trim()) errors.push({ field: `${base}.text`, message: 'text 必填且非空' });
    if (!Number.isInteger(r.priority)) errors.push({ field: `${base}.priority`, message: 'priority 必须是整数' });
    if (r.min_level !== '' && r.min_level !== null && r.min_level !== undefined) {
      if (!Number.isInteger(Number(r.min_level)) || Number(r.min_level) < 0) {
        errors.push({ field: `${base}.conditions.min_level`, message: 'min_level 必须是非负整数' });
      }
    }
    if (r.quest_status && !DIALOGUE_QUEST_STATUSES.includes(String(r.quest_status))) {
      errors.push({ field: `${base}.conditions.quest_status`, message: `quest_status 必须是 ${DIALOGUE_QUEST_STATUSES.join(' / ')} 之一` });
    }
    if (r.quest_status && !String(r.quest_id ?? '').trim()) {
      errors.push({ field: `${base}.conditions.quest_status`, message: 'quest_status 需要同时填写 quest_id' });
    }
  });
  return errors;
}
