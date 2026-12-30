// core/gmArgSchema.js — 会话 CZ（AB-PLAN-120 / AB-REQ-124 / A226 / AB-072）CN-R15：
// GM 动作参数合同校验（与 routes/gm.js ACTION_CONTRACTS / web Gm.vue validateActionArgs 同口径）。
// 红线：纯函数，不修改 gm.js；校验失败与拒绝均可留痕（返回结构化 errors）。

const KIND_RULES = {
  int: (v) => typeof v === 'number' && Number.isInteger(v),
  string: (v) => typeof v === 'string' && v.trim() !== '',
  bool: (v) => typeof v === 'boolean',
};

/**
 * 校验 GM 动作参数。
 * @param {string} action 动作名
 * @param {object} args 调用参数
 * @param {object} contracts ACTION_CONTRACTS 同构表（action -> { args:[{name,kind,required,...}] }）
 * @returns {{ ok: boolean, errors: Array<{field,message}>, normalized: object }}
 */
export function validateGmArgs(action, args, contracts) {
  const errors = [];
  const normalized = {};
  const contract = (contracts && contracts[action]) || null;
  if (!contract) {
    return { ok: false, errors: [{ field: 'action', message: `未知动作：${action}` }], normalized };
  }
  const argDefs = Array.isArray(contract.args) ? contract.args : [];
  const provided = args && typeof args === 'object' ? args : {};

  // 必填校验
  for (const a of argDefs) {
    if (a.required && provided[a.name] === undefined) {
      errors.push({ field: a.name, message: `缺少必填参数：${a.label || a.name}` });
    }
  }
  // 类型校验（仅对已提供的参数）
  for (const a of argDefs) {
    if (provided[a.name] === undefined) continue;
    const rule = KIND_RULES[a.kind];
    if (!rule) {
      errors.push({ field: a.name, message: `未知参数类型：${a.kind}` });
      continue;
    }
    if (!rule(provided[a.name])) {
      errors.push({ field: a.name, message: `参数 ${a.label || a.name} 应为 ${a.kind}（收到 ${typeof provided[a.name]}）` });
      continue;
    }
    // bool 缺省归一为 false
    normalized[a.name] = a.kind === 'bool' ? (provided[a.name] === true || provided[a.name] === 'true' || provided[a.name] === 1) : provided[a.name];
  }
  // 拒绝未知参数（防注入额外字段）
  const known = new Set(argDefs.map((a) => a.name));
  for (const key of Object.keys(provided)) {
    if (!known.has(key)) {
      errors.push({ field: key, message: `未知参数：${key}` });
    }
  }
  return { ok: errors.length === 0, errors, normalized };
}

/** 从 ACTION_CONTRACTS 派生 schema（与 gm.js buildSchema 同口径，供前端/审计复用）。 */
export function buildArgSchema(action, contract) {
  const args = Array.isArray(contract && contract.args) ? contract.args : [];
  return {
    action,
    label: (contract && contract.label) || action,
    group: (contract && contract.group) || '未分组',
    readonly: !!(contract && contract.readonly),
    required: args.filter((a) => a.required).map((a) => a.name),
    arg_types: Object.fromEntries(args.map((a) => [a.name, a.kind])),
  };
}

export default { validateGmArgs, buildArgSchema };