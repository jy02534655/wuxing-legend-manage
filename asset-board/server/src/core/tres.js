// tres.js — Godot .tres 文本资源解析（只读，P0/P1 用）
// 支持：字符串 / &StringName / 数字 / bool / Array[T]([...]) / [...] / {k: v} /
//       Vector2(i) / Rect2i / Color / Packed*Array / ExtResource("id") / SubResource("id")
// 返回：{ type, scriptClass, extResources: {id: path}, resource: {...} }

export function parseTres(text) {
  if (typeof text !== 'string') throw new Error('parseTres: 需要文本');
  const src = text.replace(/^\uFEFF/, '');
  const lines = src.split(/\r?\n/);

  let type = '';
  let scriptClass = '';
  const extResources = {};
  let resourceBody = '';
  let inResource = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const sec = /^\[(\w+)(.*)\]\s*$/.exec(line);
    if (sec) {
      const kind = sec[1];
      const attrs = sec[2];
      if (kind === 'gd_resource') {
        type = attr(attrs, 'type') || '';
        scriptClass = attr(attrs, 'script_class') || '';
      } else if (kind === 'ext_resource') {
        const id = attr(attrs, 'id');
        const p = attr(attrs, 'path');
        if (id) extResources[id] = p || '';
      }
      inResource = kind === 'resource';
      continue;
    }
    if (inResource) resourceBody += line + '\n';
  }

  const resource = {};
  let i = 0;
  const n = resourceBody.length;
  while (i < n) {
    // 跳过空白
    while (i < n && /\s/.test(resourceBody[i])) i++;
    if (i >= n) break;
    const keyMatch = /^([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(resourceBody.slice(i));
    if (!keyMatch) { i++; continue; }
    const key = keyMatch[1];
    i += keyMatch[0].length;
    const [val, next] = parseValue(resourceBody, i);
    resource[key] = val;
    i = next;
  }

  // 解析 ExtResource 引用为路径
  resolveExt(resource, extResources);

  return { type, scriptClass, extResources, resource };
}

function attr(attrs, name) {
  const m = new RegExp(`\\b${name}="([^"]*)"`).exec(attrs || '');
  return m ? m[1] : '';
}

function resolveExt(obj, ext) {
  if (Array.isArray(obj)) { for (const v of obj) resolveExt(v, ext); return; }
  if (obj && typeof obj === 'object') {
    if (obj.__ext !== undefined) { obj.path = ext[obj.__ext] ?? obj.__ext; return; }
    for (const k of Object.keys(obj)) resolveExt(obj[k], ext);
  }
}

function skipWs(s, i) { while (i < s.length && /\s/.test(s[i])) i++; return i; }

function parseValue(s, i) {
  i = skipWs(s, i);
  const c = s[i];
  if (c === undefined) return [null, i];

  // 字符串 / StringName / NodePath
  if (c === '"') return parseString(s, i);
  if ((c === '&' || c === '^') && s[i + 1] === '"') return parseString(s, i + 1);

  // 数组
  if (c === '[') return parseArray(s, i);
  // 字典
  if (c === '{') return parseDict(s, i);

  // 数字
  const num = /^-?(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?/.exec(s.slice(i));
  if (num) {
    const raw = num[0];
    return [raw.includes('.') || /[eE]/.test(raw) ? Number(raw) : parseInt(raw, 10), i + raw.length];
  }

  // 标识符：true/false/null / 构造器
  const idm = /^([A-Za-z_][A-Za-z0-9_]*)/.exec(s.slice(i));
  if (idm) {
    const name = idm[1];
    let j = i + name.length;
    // 类型参数 Array[Dictionary](...) / Array[Vector2i](...)
    if (s[j] === '[') {
      const close = s.indexOf(']', j);
      if (close > 0) j = close + 1;
    }
    const after = skipWs(s, j);
    if (s[after] === '(') {
      const args = parseCallArgs(s, after);
      const val = construct(name, args[0]);
      return [val, args[1]];
    }
    if (name === 'true') return [true, j];
    if (name === 'false') return [false, j];
    if (name === 'null') return [null, j];
    // 未识别标识符（枚举常量等）→ 保留字符串
    return [name, j];
  }
  // 兜底：跳到行尾
  const eol = s.indexOf('\n', i);
  return [s.slice(i, eol < 0 ? s.length : eol).trim(), eol < 0 ? s.length : eol];
}

function parseString(s, i) {
  // s[i] === '"'
  let j = i + 1;
  let out = '';
  while (j < s.length) {
    const ch = s[j];
    if (ch === '\\') {
      const nx = s[j + 1];
      if (nx === 'n') out += '\n';
      else if (nx === 't') out += '\t';
      else if (nx === 'r') out += '\r';
      else if (nx === '"') out += '"';
      else if (nx === '\\') out += '\\';
      else out += nx ?? '';
      j += 2; continue;
    }
    if (ch === '"') { j++; break; }
    out += ch; j++;
  }
  return [out, j];
}

function parseArray(s, i) {
  // s[i] === '['
  const arr = [];
  i++;
  while (i < s.length) {
    i = skipWs(s, i);
    if (s[i] === ']') return [arr, i + 1];
    if (s[i] === ',') { i++; continue; }
    const [v, ni] = parseValue(s, i);
    arr.push(v);
    i = ni;
  }
  return [arr, i];
}

function parseDict(s, i) {
  // s[i] === '{'
  const obj = {};
  i++;
  while (i < s.length) {
    i = skipWs(s, i);
    if (s[i] === '}') return [obj, i + 1];
    if (s[i] === ',') { i++; continue; }
    let key;
    if (s[i] === '"') { [key, i] = parseString(s, i); }
    else if ((s[i] === '&' || s[i] === '^') && s[i + 1] === '"') { [key, i] = parseString(s, i + 1); }
    else {
      const km = /^[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(i));
      if (!km) { i++; continue; }
      key = km[0]; i += km[0].length;
    }
    i = skipWs(s, i);
    if (s[i] === ':') i++;
    const [v, ni] = parseValue(s, i);
    obj[key] = v;
    i = ni;
  }
  return [obj, i];
}

function parseCallArgs(s, i) {
  // s[i] === '('
  const args = [];
  i++;
  while (i < s.length) {
    i = skipWs(s, i);
    if (s[i] === ')') return [args, i + 1];
    if (s[i] === ',') { i++; continue; }
    const [v, ni] = parseValue(s, i);
    args.push(v);
    i = ni;
  }
  return [args, i];
}

function construct(name, args) {
  switch (name) {
    case 'Array': case 'Dictionary':
      return Array.isArray(args[0]) ? args[0] : args;
    case 'ExtResource':
      return { __ext: String(args[0] ?? '') };
    case 'SubResource':
      return { __sub: String(args[0] ?? '') };
    case 'Vector2': case 'Vector2i':
      return [args[0], args[1]];
    case 'Vector3': case 'Vector3i':
      return [args[0], args[1], args[2]];
    case 'Rect2': case 'Rect2i':
      return [args[0], args[1], args[2], args[3]];
    case 'Color':
      return [args[0], args[1], args[2], args[3]];
    case 'PackedInt32Array': case 'PackedInt64Array': case 'PackedFloat32Array': case 'PackedFloat64Array':
    case 'PackedStringArray': case 'PackedByteArray': case 'PackedVector2Array':
      return Array.isArray(args[0]) ? args[0] : args;
    case 'Resource':
      return { __resource: String(args[0] ?? '') };
    default:
      return { __type: name, args };
  }
}

// ─────────────────────────────────────────────────────────────────────
// A5 · .tres 字段级写回（数值表可发布）
//
// 约束：
//   1. 只重写「值真的变了」的字段；其余字段的字节（含注释 / 空行 / 顺序 / 缩进）原样保留
//   2. 保留原字面量形态：PackedInt64Array(...) 仍是 PackedInt64Array(...)，不会被写成普通数组
//   3. 保留格式指纹：CRLF / LF、末尾换行、BOM 原样
//   4. [resource] 之前的头部（gd_resource / ext_resource / sub_resource）与其余段完全不动
// ─────────────────────────────────────────────────────────────────────

/** 5 个 .tres 数值表：与 importers 的配置导入口径一致（单一来源） */
export const TRES_CONFIG_FILES = ['exp_table', 'set_bonuses', 'skill_progression', 'equip_visual_config', 'death_penalty'];

/** 数值表对应的相对路径 */
export const tresConfigRel = (name) => `resources/data/${name}.tres`;

/** 深比较（对象键序无关）：判断字段值是否真的变了 */
export function deepEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    return a.every((x, i) => deepEqual(x, b[i]));
  }
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepEqual(a[k], b[k]));
}

const TRES_FIELD_RE = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/;

/** 拆成内容行（不带换行符），同时记下 BOM / 末尾换行 / 换行风格 */
function splitContent(text) {
  const src = String(text ?? '');
  const bom = src.charCodeAt(0) === 0xfeff;
  const body = bom ? src.slice(1) : src;
  const eol = body.includes('\r\n') ? '\r\n' : '\n';
  const trailingNewline = /\r?\n$/.test(body);
  const lines = body.replace(/\r?\n$/, '').split(/\r\n|\n/);
  return { bom, eol, trailingNewline, lines };
}

/** 一行里的括号净深度（字符串内的括号不算） */
function depthDelta(s) {
  let d = 0; let inStr = false; let quote = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (c === '\\') { i++; continue; }
      if (c === quote) inStr = false;
      continue;
    }
    if (c === '"' || c === "'") { inStr = true; quote = c; continue; }
    if (c === '[' || c === '{' || c === '(') d++;
    else if (c === ']' || c === '}' || c === ')') d--;
  }
  return d;
}

/** 定位 [resource] 段 */
function findResourceSection(lines) {
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*\[resource\]\s*$/.test(lines[i])) { start = i; break; }
  }
  if (start < 0) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^\s*\[[^\]]+\]/.test(lines[i])) { end = i; break; }
  }
  return { start, end };
}

/**
 * 把 [resource] 段拆成字段条目。
 * 每个条目 = 前置注释 / 空行 + 字段行（值可跨多行）。
 */
function parseEntries(sectionLines) {
  const entries = [];
  let pending = [];
  let cur = null;
  let depth = 0;
  const flush = () => {
    if (!cur) return;
    cur.valueText = cur.lines.length > 1
      ? cur.raw + '\n' + cur.lines.slice(1).join('\n')
      : cur.raw;
    entries.push(cur);
    cur = null;
    depth = 0;
  };
  for (const line of sectionLines) {
    if (!cur) {
      const t = line.trim();
      if (t === '' || t.startsWith('#')) { pending.push(line); continue; }
      const m = TRES_FIELD_RE.exec(line);
      if (!m) { pending.push(line); continue; }
      cur = { key: m[1], prefix: pending, raw: m[2], lines: [line] };
      pending = [];
      depth = depthDelta(m[2]);
      if (depth <= 0) flush();
      continue;
    }
    cur.lines.push(line);
    depth += depthDelta(line);
    if (depth <= 0) flush();
  }
  flush();
  return { entries, trailing: pending };
}

/** 缩进单位：取文件里第一个缩进行的前导空白（默认 4 空格） */
function detectIndentUnit(lines) {
  for (const line of lines) {
    const m = /^([ \t]+)\S/.exec(line);
    if (m) return m[1];
  }
  return '    ';
}

/** 字面量形态：ctor（PackedInt64Array / Vector2 …）或普通数组 / 字典 / 标量 */
function detectShape(valueText) {
  const t = String(valueText || '').trim();
  const ctor = /^([A-Za-z_][A-Za-z0-9_]*(?:\[[^\]]*\])?)\s*\(/.exec(t);
  if (ctor) return { kind: 'ctor', ctor: ctor[1] };
  if (t.startsWith('[')) return { kind: 'array' };
  if (t.startsWith('{')) return { kind: 'dict' };
  return { kind: 'scalar' };
}

function quoteTres(s) {
  return '"' + String(s)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t') + '"';
}

function renderScalar(v) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '0';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'string') return quoteTres(v);
  return quoteTres(JSON.stringify(v));
}

/** Packed* 构造器与新值的元素类型是否仍然匹配 */
function packedCompatible(ctor, arr) {
  const c = String(ctor);
  const ints = /^Packed(?:Int|Byte)/.test(c);
  const floats = /^PackedFloat/.test(c);
  const strings = /^PackedString/.test(c);
  if (ints) return arr.every((x) => typeof x === 'number' && Number.isInteger(x));
  if (floats) return arr.every((x) => typeof x === 'number');
  if (strings) return arr.every((x) => typeof x === 'string');
  return false;
}

/**
 * 按 Godot 文本资源格式渲染一个值。
 * @param {any} v 值
 * @param {string} indentUnit 缩进单位
 * @param {number} level 当前层级
 * @param {object|null} shape 原字面量形态（保持 PackedInt64Array / Array[Dictionary] 等）
 */
function renderValue(v, indentUnit, level, shape) {
  const pad = indentUnit.repeat(level);
  if (Array.isArray(v)) {
    if (shape && shape.kind === 'ctor' && /^Packed/.test(shape.ctor) && packedCompatible(shape.ctor, v)) {
      return shape.ctor + '(' + v.map(renderScalar).join(', ') + ')';
    }
    if (shape && shape.kind === 'ctor' && /^Array\[/.test(shape.ctor)) {
      const inner = shape.ctor + '(' + renderValue(v, indentUnit, level, null) + ')';
      return inner;
    }
    if (!v.length) return '[]';
    const inner = pad + indentUnit;
    const parts = v.map((x) => inner + renderValue(x, indentUnit, level + 1, null));
    return '[\n' + parts.join(',\n') + '\n' + pad + ']';
  }
  if (v && typeof v === 'object') {
    const keys = Object.keys(v);
    if (!keys.length) return '{}';
    const inner = pad + indentUnit;
    const parts = keys.map((k) => inner + quoteTres(k) + ': ' + renderValue(v[k], indentUnit, level + 1, null));
    return '{\n' + parts.join(',\n') + '\n' + pad + '}';
  }
  return renderScalar(v);
}

/**
 * .tres 字段级写回。
 * @param {string} text 源文件全文
 * @param {Record<string, any>} fields 新的顶层字段集合（不含 script）
 * @returns {string} 写回后的全文
 */
export function writeTresFields(text, fields) {
  const { bom, eol, trailingNewline, lines } = splitContent(text);
  const sec = findResourceSection(lines);
  if (!sec) throw new Error('writeTresFields: 找不到 [resource] 段');
  const { entries, trailing } = parseEntries(lines.slice(sec.start + 1, sec.end));
  const indentUnit = detectIndentUnit(lines);
  const oldRes = parseTres(text).resource || {};

  const out = [];
  for (let i = 0; i <= sec.start; i++) out.push(lines[i]);

  const seen = new Set();
  for (const e of entries) {
    if (e.key === 'script') { out.push(...e.prefix, ...e.lines); continue; } // 脚本绑定不是配置字段：原样保留
    if (!Object.prototype.hasOwnProperty.call(fields, e.key)) continue;    // 台账里已删掉的字段：连同其注释一起移除
    seen.add(e.key);
    if (deepEqual(oldRes[e.key], fields[e.key])) { out.push(...e.prefix, ...e.lines); continue; } // 没变 → 字节原样
    const rendered = renderValue(fields[e.key], indentUnit, 0, detectShape(e.valueText));
    const vlines = rendered.split('\n');
    out.push(...e.prefix);
    out.push(e.key + ' = ' + vlines[0]);
    for (let i = 1; i < vlines.length; i++) out.push(vlines[i]);
  }

  // 台账里有、文件里没有的字段：追加到 [resource] 段末尾
  for (const [k, v] of Object.entries(fields || {})) {
    if (seen.has(k) || k === 'script' || v === undefined) continue;
    const rendered = renderValue(v, indentUnit, 0, null);
    const vlines = rendered.split('\n');
    out.push(k + ' = ' + vlines[0]);
    for (let i = 1; i < vlines.length; i++) out.push(vlines[i]);
  }

  out.push(...trailing);
  for (let i = sec.end; i < lines.length; i++) out.push(lines[i]);

  let body = out.join(eol);
  if (trailingNewline) body += eol;
  return (bom ? '\uFEFF' : '') + body;
}
