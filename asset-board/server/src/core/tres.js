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
