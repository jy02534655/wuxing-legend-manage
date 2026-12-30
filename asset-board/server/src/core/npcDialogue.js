// npcDialogue.js — NPC 条件台词 dialogue_entries 的结构校验（AB-PLAN-16 / AB-REQ-16）
//
// 口径与游戏侧一致（scripts/data/ls_npc_data.gd::select_dialogue_text）：
//   dialogue_entries: Array[Dictionary] = [{ id?, priority, text, conditions }]
//   conditions 支持 min_level / quest_id / quest_status / flags_all / flags_none；
//   priority 越大越先命中，同优先级按配置顺序；未命中回退 dialog_lines / default_dialog_text。
//   quest_status 仅在有 quest_id 时生效，取值 locked / available / active / ready / completed。

export const DIALOGUE_QUEST_STATUSES = ['locked', 'available', 'active', 'ready', 'completed'];

const ENTRY_KEYS = new Set(['id', 'priority', 'text', 'conditions']);
const CONDITION_KEYS = new Set(['min_level', 'quest_id', 'quest_status', 'flags_all', 'flags_none']);

function isObj(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/**
 * 校验 dialogue_entries 结构（可选字段；undefined/null 视为未配置，返回空错误）。
 * @param {any} entries
 * @param {{ quests?: Set<string> }} opts quests = 已知任务 biz_key 集合；提供时校验 quest_id 存在性
 * @returns {{ field: string, message: string }[]}
 */
export function validateDialogueEntries(entries, opts = {}) {
  const errors = [];
  const push = (field, message) => errors.push({ field, message });
  if (entries === undefined || entries === null) return errors;
  if (!Array.isArray(entries)) {
    push('dialogue_entries', 'dialogue_entries 必须是数组');
    return errors;
  }
  const quests = opts.quests instanceof Set ? opts.quests : null;
  entries.forEach((e, i) => {
    const base = `dialogue_entries[${i}]`;
    if (!isObj(e)) {
      push(base, '每条条件台词必须是对象');
      return;
    }
    for (const k of Object.keys(e)) {
      if (!ENTRY_KEYS.has(k)) push(`${base}.${k}`, `不支持的字段：${k}`);
    }
    if (e.id !== undefined) {
      if (typeof e.id !== 'string' || !e.id.trim()) push(`${base}.id`, 'id 必须是非空字符串');
    }
    if (e.priority !== undefined) {
      if (typeof e.priority !== 'number' || !Number.isInteger(e.priority)) push(`${base}.priority`, 'priority 必须是整数');
      else if (e.priority > 2147483647 || e.priority < -2147483648) push(`${base}.priority`, 'priority 超出 32 位整数范围');
    }
    if (typeof e.text !== 'string' || !e.text.trim()) push(`${base}.text`, 'text 必填且非空');

    if (e.conditions !== undefined) {
      if (!isObj(e.conditions)) {
        push(`${base}.conditions`, 'conditions 必须是对象');
        return;
      }
      const c = e.conditions;
      for (const k of Object.keys(c)) {
        if (!CONDITION_KEYS.has(k)) push(`${base}.conditions.${k}`, `不支持的条件：${k}`);
      }
      if (c.min_level !== undefined) {
        if (typeof c.min_level !== 'number' || !Number.isInteger(c.min_level) || c.min_level < 0) {
          push(`${base}.conditions.min_level`, 'min_level 必须是非负整数');
        }
      }
      if (c.quest_id !== undefined) {
        if (typeof c.quest_id !== 'string' || !c.quest_id.trim()) push(`${base}.conditions.quest_id`, 'quest_id 必须是非空字符串');
      }
      if (c.quest_status !== undefined) {
        if (typeof c.quest_status !== 'string' || !DIALOGUE_QUEST_STATUSES.includes(c.quest_status)) {
          push(`${base}.conditions.quest_status`, `quest_status 必须是 ${DIALOGUE_QUEST_STATUSES.join(' / ')} 之一`);
        }
        if (typeof c.quest_id !== 'string' || !c.quest_id.trim()) {
          push(`${base}.conditions.quest_status`, 'quest_status 需要同时填写 quest_id（游戏侧只在有 quest_id 时检查任务状态）');
        }
      }
      for (const fk of ['flags_all', 'flags_none']) {
        if (c[fk] !== undefined) {
          if (!Array.isArray(c[fk]) || c[fk].some((x) => typeof x !== 'string' || !x.trim())) {
            push(`${base}.conditions.${fk}`, `${fk} 必须是非空字符串数组`);
          }
        }
      }
      if (quests && typeof c.quest_id === 'string' && c.quest_id.trim() && !quests.has(c.quest_id.trim())) {
        push(`${base}.conditions.quest_id`, `引用的任务 quest:${c.quest_id} 不存在`);
      }
    }
  });
  return errors;
}
