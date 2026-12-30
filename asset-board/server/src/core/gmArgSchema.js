// core/gmArgSchema.js — 会话 CZ（AB-PLAN-120 / AB-REQ-124 / A226 / AB-072）CN-R15：
// GM 动作参数合同校验（动作/参数名/类型/必填/范围，镜像 routes/gm.js ACTION_CONTRACTS）
// 并输出拒绝留痕字段。零新增外部依赖。
// 红线：纯函数，不修改 gm.js；本模块未挂载到 gm.js，线上参数校验行为未变。

// 类型规则与 gm.js / web Gm.vue validateActionArgs 同口径：int=整数 / string=非空字符串 / bool=布尔。
const KIND_RULES = {
  int: (v) => typeof v === 'number' && Number.isInteger(v) && Number.isSafeInteger(v),
  string: (v) => typeof v === 'string' && v.trim() !== '',
  bool: (v) => typeof v === 'boolean',
};

// 范围约束：gm.js 示例明确「等级 1–200」，其余按语义（当天分钟数 / 正增负减）与桥接整数安全边界收敛。
const INT_BOUNDS = {
  set_level: { level: { min: 1, max: 200 } },
  set_xp_current: { value: { min: 0, max: 1_000_000_000_000 } },
  set_xp_total: { total: { min: 0, max: 1_000_000_000_000 } },
  set_gold: { value: { min: 0, max: 1_000_000_000 } },
  add_gold: { amount: { min: -1_000_000_000, max: 1_000_000_000 } },
  set_capacity: { n: { min: 1, max: 1000 } },
  give_item: { qty: { min: 1, max: 9999 } },
  spawn_monsters: { count: { min: 1, max: 200 }, level: { min: 1, max: 200 } },
  set_game_day: { value: { min: 1, max: 100000 } },
  set_game_time: { minutes: { min: 0, max: 1439 } },
};

const STRING_MAX = {
  teleport: { map_id: 64 },
  give_item: { item_id: 128 },
  equip_item: { item_id: 128 },
  spawn_monsters: { kind: 64 },
  learn_skill: { skill_name: 128 },
  upgrade_skill: { skill_name: 128 },
  quest_accept: { quest_id: 128 },
  quest_turn_in: { quest_id: 128 },
  achievement_claim: { achievement_id: 128 },
};

function buildContracts() {
  const def = (name, kind, required, label, extra = {}) => ({ name, kind, required, label, ...extra });
  return {
    set_level: { label: '设置等级', group: '角色', args: [def('level', 'int', true, '等级', { default: 10, min: INT_BOUNDS.set_level.level.min, max: INT_BOUNDS.set_level.level.max })] },
    set_xp_current: { label: '设置当前经验', group: '角色', args: [def('value', 'int', true, '当前经验', { default: 0, min: INT_BOUNDS.set_xp_current.value.min, max: INT_BOUNDS.set_xp_current.value.max })] },
    set_xp_total: { label: '设置经验上限', group: '角色', args: [def('total', 'int', true, '经验上限', { default: 1000, min: INT_BOUNDS.set_xp_total.total.min, max: INT_BOUNDS.set_xp_total.total.max })] },
    set_gold: { label: '设置金币', group: '角色', args: [def('value', 'int', true, '金币', { default: 1000, min: INT_BOUNDS.set_gold.value.min, max: INT_BOUNDS.set_gold.value.max })] },
    add_gold: { label: '增减金币', group: '角色', args: [def('amount', 'int', true, '增减量', { default: 100, min: INT_BOUNDS.add_gold.amount.min, max: INT_BOUNDS.add_gold.amount.max })] },
    set_capacity: { label: '设置背包容量', group: '角色', args: [def('n', 'int', true, '容量', { default: 40, min: INT_BOUNDS.set_capacity.n.min, max: INT_BOUNDS.set_capacity.n.max })] },
    teleport: {
      label: '传送', group: '角色',
      args: [
        def('map_id', 'string', true, '地图 ID', { maxLength: STRING_MAX.teleport.map_id }),
        def('ignore_level', 'bool', false, '忽略等级', { default: false }),
      ],
    },
    unstuck: { label: '脱困', group: '角色', args: [] },
    give_item: {
      label: '给物品', group: '道具装备',
      args: [
        def('item_id', 'string', true, '物品 ID', { maxLength: STRING_MAX.give_item.item_id }),
        def('qty', 'int', false, '数量', { default: 1, min: INT_BOUNDS.give_item.qty.min, max: INT_BOUNDS.give_item.qty.max }),
        def('equip', 'bool', false, '自动装备', { default: false }),
      ],
    },
    equip_item: { label: '装备物品', group: '道具装备', args: [def('item_id', 'string', true, '物品 ID', { maxLength: STRING_MAX.equip_item.item_id })] },
    list_items: { label: '读取物品表（只读）', group: '道具装备', readonly: true, args: [] },
    spawn_monsters: {
      label: '刷怪', group: '刷怪',
      args: [
        def('kind', 'string', true, '怪种 kind', { maxLength: STRING_MAX.spawn_monsters.kind }),
        def('count', 'int', true, '数量', { default: 1, min: INT_BOUNDS.spawn_monsters.count.min, max: INT_BOUNDS.spawn_monsters.count.max }),
        def('level', 'int', true, '等级', { default: 1, min: INT_BOUNDS.spawn_monsters.level.min, max: INT_BOUNDS.spawn_monsters.level.max }),
        def('is_boss', 'bool', false, 'BOSS', { default: false }),
      ],
    },
    clear_enemies: { label: '清怪', group: '刷怪', args: [] },
    undo: { label: '撤销一步', group: '撤销回滚', args: [] },
    rollback: { label: '回滚整段', group: '撤销回滚', args: [] },
    set_game_day: { label: '设置游戏天数', group: '时间与成长', args: [def('value', 'int', true, '天数', { default: 1, min: INT_BOUNDS.set_game_day.value.min, max: INT_BOUNDS.set_game_day.value.max })] },
    set_game_time: { label: '设置游戏时间', group: '时间与成长', args: [def('minutes', 'int', true, '分钟', { default: 0, min: INT_BOUNDS.set_game_time.minutes.min, max: INT_BOUNDS.set_game_time.minutes.max })] },
    learn_skill: { label: '学习技能', group: '时间与成长', args: [def('skill_name', 'string', true, '技能名', { maxLength: STRING_MAX.learn_skill.skill_name })] },
    upgrade_skill: { label: '升级技能', group: '时间与成长', args: [def('skill_name', 'string', true, '技能名', { maxLength: STRING_MAX.upgrade_skill.skill_name })] },
    quest_accept: { label: '接受任务', group: '时间与成长', args: [def('quest_id', 'string', true, '任务 ID', { maxLength: STRING_MAX.quest_accept.quest_id })] },
    quest_turn_in: { label: '交付任务', group: '时间与成长', args: [def('quest_id', 'string', true, '任务 ID', { maxLength: STRING_MAX.quest_turn_in.quest_id })] },
    achievement_claim: { label: '领取成就', group: '时间与成长', args: [def('achievement_id', 'string', true, '成就 ID', { maxLength: STRING_MAX.achievement_claim.achievement_id })] },
    list_maps: { label: '读取地图表', group: '只读查询', readonly: true, args: [] },
    list_monsters: { label: '读取怪物表', group: '只读查询', readonly: true, args: [] },
    list_npcs: { label: '读取 NPC 表', group: '只读查询', readonly: true, args: [] },
    list_skills: { label: '读取技能表', group: '只读查询', readonly: true, args: [] },
    list_quests: { label: '读取任务表', group: '只读查询', readonly: true, args: [] },
    list_achievements: { label: '读取成就表', group: '只读查询', readonly: true, args: [] },
    list_spawn_regions: { label: '读取刷怪区', group: '只读查询', readonly: true, args: [] },
  };
}

/**
 * 与 routes/gm.js ACTION_CONTRACTS 同口径的合同镜像（29 动作）；
 * 额外补充 min/max/maxLength 范围约束供服务端校验，不改变动作白名单。
 */
export const GM_ARG_CONTRACTS = Object.freeze(buildContracts());

function fail(field, code, message, errors) {
  errors.push({ field, code, message });
}

/**
 * 输出结构化拒绝/通过留痕字段（可直接落 change_log / 日志 / 审计）。
 * @param {{ action?: string, args?: object, errors?: Array, operator?: string, phase?: string, now?: string }} p
 */
export function buildGmAudit({ action, args, errors = [], operator = 'user', phase = 'validation', now } = {}) {
  const ok = errors.length === 0;
  const at = typeof now === 'string' && now ? now : new Date().toISOString();
  const cleanErrors = errors.map((e) => ({
    field: String((e && e.field) || ''),
    code: String((e && e.code) || 'rejected'),
    message: String((e && e.message) || ''),
  }));
  const codes = [...new Set(cleanErrors.map((e) => e.code))];
  const fields = [...new Set(cleanErrors.map((e) => e.field).filter(Boolean))];
  const safeArgs = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
  return {
    kind: ok ? 'gm_arg_accepted' : 'gm_arg_rejected',
    ok,
    rejected: !ok,
    phase: String(phase || 'validation'),
    action: String(action || ''),
    operator: String(operator || 'user'),
    at,
    error_count: cleanErrors.length,
    fields,
    codes,
    errors: cleanErrors,
    args_keys: Object.keys(safeArgs).sort(),
  };
}

/**
 * 校验 GM 动作参数（动作存在 / 必填 / 类型 / 范围 / 未知参数 / 未知动作）。
 * @param {string} action 动作名
 * @param {object} args 调用参数
 * @param {object} [contracts] ACTION_CONTRACTS 同构表（默认 GM_ARG_CONTRACTS）
 * @param {{ operator?: string, now?: string }} [auditOpts]
 * @returns {{ ok: boolean, action: string, errors: Array<{field:string,code:string,message:string}>, normalized: object, audit: object }}
 */
export function validateGmArgs(action, args, contracts = GM_ARG_CONTRACTS, auditOpts = {}) {
  const errors = [];
  const normalized = {};
  const act = typeof action === 'string' ? action : '';
  const table = contracts && typeof contracts === 'object' ? contracts : {};
  const contract = Object.prototype.hasOwnProperty.call(table, act) ? table[act] : null;
  if (!contract) {
    fail('action', 'unknown_action', `未知动作：${act}`, errors);
    return {
      ok: false,
      action: act,
      errors,
      normalized,
      audit: buildGmAudit({ action: act, args, errors, operator: auditOpts.operator, now: auditOpts.now }),
    };
  }
  if (args !== undefined && args !== null && (typeof args !== 'object' || Array.isArray(args))) {
    fail('args', 'invalid_args', 'args 必须为对象', errors);
  }
  const provided = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
  const argDefs = Array.isArray(contract.args) ? contract.args : [];
  const known = new Set();

  for (const a of argDefs) {
    if (!a || typeof a.name !== 'string') continue;
    known.add(a.name);
    const present = Object.prototype.hasOwnProperty.call(provided, a.name) && provided[a.name] !== undefined;
    if (!present) {
      if (a.required) {
        fail(a.name, 'missing_required', `缺少必填参数：${a.label || a.name}`, errors);
      } else if (a.default !== undefined) {
        normalized[a.name] = a.default;
      }
      continue;
    }
    const v = provided[a.name];
    const rule = KIND_RULES[a.kind];
    if (!rule) {
      fail(a.name, 'unknown_kind', `合同参数类型未知：${a.kind}`, errors);
      continue;
    }
    if (!rule(v)) {
      fail(a.name, 'invalid_type', `参数 ${a.label || a.name} 应为 ${a.kind}（收到 ${typeof v}）`, errors);
      continue;
    }
    if (a.kind === 'int') {
      if (Number.isFinite(a.min) && v < a.min) {
        fail(a.name, 'out_of_range', `参数 ${a.label || a.name} 小于下限 ${a.min}（收到 ${v}）`, errors);
        continue;
      }
      if (Number.isFinite(a.max) && v > a.max) {
        fail(a.name, 'out_of_range', `参数 ${a.label || a.name} 超过上限 ${a.max}（收到 ${v}）`, errors);
        continue;
      }
    }
    if (a.kind === 'string' && Number.isFinite(a.maxLength) && v.length > a.maxLength) {
      fail(a.name, 'too_long', `参数 ${a.label || a.name} 长度超过 ${a.maxLength}`, errors);
      continue;
    }
    if (Array.isArray(a.oneOf) && !a.oneOf.includes(v)) {
      fail(a.name, 'not_allowed', `参数 ${a.label || a.name} 不在允许值集合内`, errors);
      continue;
    }
    normalized[a.name] = v;
  }

  for (const key of Object.keys(provided)) {
    if (!known.has(key)) fail(key, 'unknown_arg', `未知参数：${key}`, errors);
  }

  const ok = errors.length === 0;
  return {
    ok,
    action: act,
    errors,
    normalized: ok ? normalized : {},
    audit: buildGmAudit({ action: act, args: provided, errors, operator: auditOpts.operator, now: auditOpts.now }),
  };
}

/** 派生 schema（与 gm.js buildActionSchema 同口径，附范围约束，供前端/审计复用）。 */
export function buildArgSchema(action, contract) {
  const c = contract || (GM_ARG_CONTRACTS && GM_ARG_CONTRACTS[action]) || null;
  const args = Array.isArray(c && c.args) ? c.args : [];
  return {
    action,
    label: (c && c.label) || action,
    group: (c && c.group) || '未分组',
    readonly: !!(c && c.readonly),
    required: args.filter((a) => a.required).map((a) => a.name),
    arg_types: Object.fromEntries(args.map((a) => [a.name, a.kind])),
    constraints: Object.fromEntries(args.map((a) => {
      const out = {};
      if (Number.isFinite(a.min)) out.min = a.min;
      if (Number.isFinite(a.max)) out.max = a.max;
      if (Number.isFinite(a.maxLength)) out.maxLength = a.maxLength;
      if (Array.isArray(a.oneOf)) out.oneOf = [...a.oneOf];
      if (a.default !== undefined) out.default = a.default;
      return [a.name, out];
    })),
  };
}

export default { validateGmArgs, buildArgSchema, buildGmAudit, GM_ARG_CONTRACTS };
