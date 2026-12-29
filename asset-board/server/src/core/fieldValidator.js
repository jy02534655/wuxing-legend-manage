// fieldValidator.js — 动态字段校验器（重写，读 category_def.schema_json 生成规则）
// 读写两套口径（§5.1）：
//   write（新建/修改）：严格——未知字段、废弃字段、类型/枚举/必填不符均为 error
//   read（校验中心扫描旧数据）：宽松——旧值只报 warn，不阻断
// 输出统一：{ severity, code, field, message }

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function typeOk(type, v) {
  switch (type) {
    case 'string': case 'text': case 'ref': case 'media': case 'path': case 'color':
      return typeof v === 'string' || (type === 'color' && Array.isArray(v));
    case 'int': return typeof v === 'number' && Number.isInteger(v);
    case 'float': return typeof v === 'number' && Number.isFinite(v);
    case 'bool': return typeof v === 'boolean';
    case 'enum': return typeof v === 'string' || typeof v === 'number';
    case 'string[]': case 'ref[]': return Array.isArray(v) && v.every((x) => typeof x === 'string');
    case 'object': return isObj(v);
    case 'array': return Array.isArray(v);
    case 'json': return true;
    default: return true;
  }
}

const TYPE_NAME = { string: '字符串', text: '文本', int: '整数', float: '数字', bool: '布尔', enum: '枚举', 'string[]': '字符串数组', 'ref[]': '引用数组', object: '对象', array: '数组' };

export function validateField(field, value, opts = {}) {
  const mode = opts.mode || 'read';
  const errs = [];
  const sev = mode === 'write' ? 'error' : 'warn';
  const push = (code, message) => errs.push({ severity: sev, code, field: field.key, message });

  const present = value !== undefined && value !== null;
  if (!present) {
    if (field.required) push('schema_invalid', `${field.key} 为必填项`);
    return errs;
  }
  if (field.deprecated) {
    push('deprecated_field', `${field.key} 已废弃（自 ${field.deprecated_since || '?'}）`);
    if (mode === 'write' && !field.legacy_accept) return errs;
  }
  if (!typeOk(field.type, value)) {
    push('schema_invalid', `${field.key} 类型应为 ${TYPE_NAME[field.type] || field.type}`);
    return errs;
  }
  if (field.type === 'enum' && Array.isArray(field.options) && field.options.length) {
    const allowed = new Set(field.options.map(String));
    if (!allowed.has(String(value))) push('enum_unknown', `${field.key} 取值 "${value}" 不在枚举内（可选：${field.options.slice(0, 12).join(' / ')}${field.options.length > 12 ? ' …' : ''}）`);
  }
  if ((field.type === 'int' || field.type === 'float') && typeof value === 'number') {
    if (field.min !== undefined && value < field.min) push('schema_invalid', `${field.key} 不能小于 ${field.min}`);
    if (field.max !== undefined && value > field.max) push('schema_invalid', `${field.key} 不能大于 ${field.max}`);
  }
  if ((field.type === 'string' || field.type === 'text') && typeof value === 'string') {
    if (field.minLength !== undefined && value.length < field.minLength) push('schema_invalid', `${field.key} 长度不能小于 ${field.minLength}`);
    if (field.maxLength !== undefined && value.length > field.maxLength) push('schema_invalid', `${field.key} 长度不能大于 ${field.maxLength}`);
  }
  return errs;
}

/**
 * 校验一条资产的 data。
 * @param {object} data
 * @param {object[]} schema field_def 数组
 * @param {object} opts { mode: 'read'|'write' }
 * @returns {{severity:string, code:string, field:string, message:string}[]}
 */
export function validateAssetData(data, schema, opts = {}) {
  const mode = opts.mode || 'read';
  const sev = mode === 'write' ? 'error' : 'warn';
  const errs = [];
  const byKey = new Map(schema.map((f) => [f.key, f]));
  const obj = isObj(data) ? data : {};

  for (const field of schema) {
    errs.push(...validateField(field, obj[field.key], { mode }));
  }
  // 未知字段（§4.2：未知字段一律拒绝；读路径降级为 warn）
  for (const key of Object.keys(obj)) {
    if (!byKey.has(key)) errs.push({ severity: sev, code: 'schema_invalid', field: key, message: `${key} 不是已定义字段` });
  }
  // 去重（同字段同 code 只报一次）
  const seen = new Set();
  return errs.filter((e) => {
    const k = `${e.field}|${e.code}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// 按分类缓存编译后的 schema
const cache = new Map();
export function compileSchema(categoryKey, schemaJson) {
  const raw = typeof schemaJson === 'string' ? schemaJson : JSON.stringify(schemaJson);
  if (cache.has(categoryKey) && cache.get(categoryKey).raw === raw) return cache.get(categoryKey).schema;
  let schema = [];
  try { schema = JSON.parse(raw); } catch { schema = []; }
  if (!Array.isArray(schema)) schema = [];
  cache.set(categoryKey, { raw, schema });
  return schema;
}
