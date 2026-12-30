// inlineEdit.js — 会话 AS（AB-PLAN-63 / AB-REQ-67 / A169）：列表行内快速改值纯函数
// 口径：
//   1. 只允许数值字段白名单（原版/演示两层的真实分类字段），禁主键、只读元数据、嵌套 stats.*、JSON 原文；
//   2. 校验类型/范围/非空，非法输入一律中文报错且不产生 patch；
//   3. buildInlinePatch 返回 { ok, patch, error }，patch 只含单字段数值，供调用方 PUT /api/assets/:id 写草稿；
//   4. 本模块不触发任何发布动作，只读分类由调用方按 /api/categories/:key/editor 的 read_only 动态拦截。

const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// 数值字段规格：min / max 与 /api/categories/:key/editor 的真实 schema 一致；integer=true 拒绝小数
export const INLINE_NUMERIC_FIELDS = Object.freeze({
  price: { label: '价格', min: 0, max: 2147483647, integer: true },
  max_stack: { label: '堆叠上限', min: 1, max: 9999999, integer: true },
  weight: { label: '重量', min: 0, max: 65535, integer: false },
  max_durability: { label: '最大耐久', min: 0, max: 2147483647, integer: true },
  required_amount: { label: '需求等级', min: 0, max: 99999, integer: true },
  rarity: { label: '稀有度', min: 0, max: 10, integer: true },
  heal_amount: { label: '回复生命', min: 0, max: 2147483647, integer: true },
  heal_mp: { label: '回复魔法', min: 0, max: 2147483647, integer: true },
  level: { label: '等级', min: 0, max: 65535, integer: true },
  exp: { label: '经验', min: 0, max: 2147483647, integer: true },
  atk: { label: '攻击', min: 0, max: 2147483647, integer: true },
  def: { label: '防御', min: 0, max: 2147483647, integer: true },
  hp: { label: '生命', min: 0, max: 2147483647, integer: true },
  chance: { label: '概率', min: 0, max: 100, integer: false },
});

// 常见数值字段中文错误信息用字段中文主标签，未知 key 原样返回
const labelOf = (field) => INLINE_NUMERIC_FIELDS[field]?.label || String(field);

// 禁止清单（即使未来白名单误扩也硬拦截）
const FORBIDDEN_FIELDS = new Set([
  'id', 'asset_id', 'uid', 'biz_key', 'original_item_id', 'item_id', 'original_monster_id',
  'name', 'display_name', 'title', 'category', 'status', 'project_id', 'data',
  'stats', 'stats_raw', 'flags', 'source_fields', 'unsupported_stats', 'original_snapshot',
  'read_only', 'read_only_reason', 'publish_job', 'version',
]);

export const INLINE_EDITABLE_FIELDS = Object.freeze(Object.keys(INLINE_NUMERIC_FIELDS));

// 组件接入的「常用数值列」：按真实 ItemList.vue / category_def 字段，按分类区分上限
export const ITEM_TABLE_INLINE_FIELDS = Object.freeze([
  { field: 'price', label: '价格', categories: ['original_item', 'item'] },
  { field: 'max_stack', label: '堆叠', categories: ['original_item', 'item'] },
  { field: 'weight', label: '重量', categories: ['original_item', 'item'] },
  { field: 'required_amount', label: '需求等级', categories: ['original_item', 'item'] },
]);

export function isInlineEditableField(field) {
  return typeof field === 'string'
    && hasOwn(INLINE_NUMERIC_FIELDS, field)
    && !FORBIDDEN_FIELDS.has(field)
    && !field.includes('.')
    && !field.includes('[');
}

export function inlineFieldSpec(field) {
  return isInlineEditableField(field) ? INLINE_NUMERIC_FIELDS[field] : null;
}

export function inlineFieldsForCategory(category) {
  return ITEM_TABLE_INLINE_FIELDS.filter((f) => f.categories.includes(String(category || ''))).map((f) => f.field);
}

export function normalizeInlineText(rawText) {
  return String(rawText ?? '').trim().replace(/,/g, '').replace(/\s+/g, '');
}

// 解析并校验数值；返回 { ok, value, error }
export function validateInlineValue(field, rawText, opts = {}) {
  if (!isInlineEditableField(field)) {
    return { ok: false, value: null, error: `字段「${labelOf(field)}」不允许行内编辑` };
  }
  const spec = opts.spec && typeof opts.spec === 'object' ? opts.spec : INLINE_NUMERIC_FIELDS[field];
  const text = normalizeInlineText(rawText);
  if (!text) return { ok: false, value: null, error: `「${spec.label || labelOf(field)}」不能为空，请输入 ${spec.min}～${spec.max} 的数值` };
  // 明确接受十进制整数/小数（支持正负号），拒绝科学计数法、十六进制、单位、多小数点、脚本片段
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(text)) {
    return { ok: false, value: null, error: `「${spec.label || labelOf(field)}」必须是纯数字（不支持单位或表达式）` };
  }
  const value = Number(text);
  if (!Number.isFinite(value)) {
    return { ok: false, value: null, error: `「${spec.label || labelOf(field)}」不是有效数值` };
  }
  if (spec.integer && !Number.isInteger(value)) {
    return { ok: false, value: null, error: `「${spec.label || labelOf(field)}」必须是整数` };
  }
  if (value < spec.min || value > spec.max) {
    return { ok: false, value: null, error: `「${spec.label || labelOf(field)}」超出范围（${spec.min}～${spec.max}）` };
  }
  return { ok: true, value, error: '' };
}

// 构造 PUT /api/assets/:id 仅含单字段的 data patch；任何非法输入都不产生 patch
export function buildInlinePatch(asset, field, rawText, opts = {}) {
  const fail = (error) => ({ ok: false, patch: null, error });
  if (opts.readOnly === true) {
    return fail(opts.readOnlyReason
      ? `只读分类不可行内改值：${opts.readOnlyReason}`
      : '只读分类不可行内改值（未开放写回）');
  }
  if (!asset || typeof asset !== 'object' || Array.isArray(asset)) return fail('资产数据无效，无法编辑');
  if (asset.read_only === true) return fail('只读分类不可行内改值（未开放写回）');
  if (!isInlineEditableField(field)) return fail(`字段「${labelOf(field)}」不允许行内编辑（禁主键 / 嵌套对象 / JSON 原文）`);
  const spec = opts.spec && typeof opts.spec === 'object' ? opts.spec : INLINE_NUMERIC_FIELDS[field];
  const check = validateInlineValue(field, rawText, { spec });
  if (!check.ok) return fail(check.error);
  const current = asset.data && typeof asset.data === 'object' ? asset.data : asset;
  const oldValue = hasOwn(current, field) ? current[field] : undefined;
  if (oldValue === check.value) return fail(`「${spec.label || labelOf(field)}」未发生变化，无需保存`);
  return { ok: true, patch: { [field]: check.value }, error: '' };
}

// 分类 read_only（来自 /api/categories/:key/editor）→ 是否禁用全部行内入口
export function isInlineEditBlocked(editorMeta) {
  if (!editorMeta || typeof editorMeta !== 'object') return { blocked: false, reason: '' };
  const raw = editorMeta.read_only;
  const blocked = raw === true || raw === 1 || raw === 'true';
  return { blocked, reason: blocked ? String(editorMeta.read_only_reason || editorMeta.reason || '该分类为只读浏览（未开放写回）') : '' };
}
