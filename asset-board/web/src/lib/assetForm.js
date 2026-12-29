// assetForm.js — 新建资产的表单逻辑（纯逻辑，可被 Node 直接 import 做单测）
//
// 新建走 POST /api/assets：data 只能含该分类 schema 里的字段，主键必填。
// 后端还会再做一次字段校验，这里只做前置提示，避免用户白跑一趟。
//
// 注意：编辑器模型里「主键字段」是只读的（改编号要走级联改名流程），
// 但新建时编号必须由用户填写 → 主键字段在新建态是可编辑的。

function allFields(editor) {
  const out = [];
  for (const g of (editor && editor.groups) || []) {
    for (const f of g.fields || []) if (f) out.push(f);
  }
  return out;
}

// 参与「数据」的字段：排除只读字段（主键除外）
export function dataFields(editor) {
  const keyField = (editor && editor.key_field) || '';
  return allFields(editor).filter((f) => !(f.readonly && f.key !== keyField));
}

// 表单上要渲染的字段：成对字段只渲染前导那个（第二个由它带着一起编辑）
export function editableFields(editor) {
  const keyField = (editor && editor.key_field) || '';
  return dataFields(editor).filter((f) => !(f.pair && !f.pairLead));
}

export function initialForm(editor) {
  const form = {};
  for (const f of dataFields(editor)) {
    if (f.type === 'bool') form[f.key] = false;
    else if (f.type === 'int' || f.type === 'float') form[f.key] = undefined;
    else if (f.type === 'enum') form[f.key] = '';
    else if (f.type === 'array') form[f.key] = [];
    else if (f.type === 'object') form[f.key] = {};
    else form[f.key] = '';
  }
  return form;
}

export function validateForm(editor, form) {
  const errors = {};
  const keyField = (editor && editor.key_field) || '';
  for (const f of dataFields(editor)) {
    const v = form ? form[f.key] : undefined;
    const empty = v === undefined || v === null || String(v).trim() === '';
    if (f.required && empty) { errors[f.key] = '必填'; continue; }
    if (empty) continue;
    if (f.type === 'enum' && Array.isArray(f.options) && f.options.length && !f.options.includes(v)) {
      errors[f.key] = '取值不在候选范围内';
      continue;
    }
    if (f.type === 'int' || f.type === 'float') {
      if (typeof v !== 'number' || !Number.isFinite(v)) { errors[f.key] = '必须是数字'; continue; }
      if (f.min !== undefined && v < f.min) { errors[f.key] = '不能小于 ' + f.min; continue; }
      if (f.max !== undefined && v > f.max) { errors[f.key] = '不能大于 ' + f.max; continue; }
    }
  }
  if (keyField && !errors[keyField]) {
    const v = form ? form[keyField] : undefined;
    if (v === undefined || v === null || String(v).trim() === '') errors[keyField] = '必填（业务主键）';
  }
  return errors;
}

export function buildCreateBody(category, editor, form) {
  const data = {};
  for (const f of dataFields(editor)) {
    const v = form ? form[f.key] : undefined;
    if (v === undefined || v === null || v === '') continue;
    data[f.key] = v;
  }
  const keyField = (editor && editor.key_field) || '';
  const bizKey = keyField ? String(data[keyField] ?? '') : '';
  return { category: String(category || ''), biz_key: bizKey, data };
}
