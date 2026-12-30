// literalPreserve.js — JSON 写回时保留源文件数值字面量形态与未改行字节（AB-PLAN-109 / AB-064）
//
// 背景（AB-064）：publisher 写回 JSON 走 `JSON.stringify(json, null, indent)`，会把源文件里的
// `1000.0` / `0.0` / `1.0` 等 N.0 浮点写法重排成 `1000` / `0` / `1`，导致非目标条目整行字节变化，
// 与 docs/文件权威源归属.md §3「仅被改字段那一行有差异」不一致（语义不变、游戏侧 float() 读取不受影响）。
//
// 做法：不重排整份文件，而是对「源文件文本」做跨度级最小替换：
//   1) 用带偏移的容错解析器扫描源文本，记录每个值的 [start, end) 与数值原始字面量（含非标准字面量）；
//   2) 把目标 JSON 与源节点逐层比对：语义相等的子树直接返回原文切片（数值字面量/空白/键序逐字节保留）；
//      只有真正变化的字段替换其值跨度；结构变化（增删键/元素）才按原缩进风格局部重建；
//   3) 输出前按 formatFingerprint.js 校验并保持缩进 / 换行 / 尾换行 / BOM 指纹一致，并做语义回读校验，
//      任一环节不满足安全条件时降级回 serializeWithFingerprint（绝不产出坏 JSON）。
//
// 与 sourceIndex.js 兼容：未改条目原文字节不变 → JSON.parse 后条目哈希（entryHash）不变；
// 目标条目写回后解析值即 publisher applyToJson 后的目标值 → entryHash 口径一致。
//
// 纯函数模块：不读写磁盘、不依赖数据库、不修改入参。

import { detectFingerprint, sameFingerprint, serializeWithFingerprint } from './formatFingerprint.js';

/** 非标准字面量占位（如 PackedInt64Array(1, 2, 3) / NaN 等）：容错解析时原样保留 raw，写回时不改写。 */
export class RawLiteral {
  constructor(raw) {
    this.raw = String(raw);
  }
  toString() {
    return this.raw;
  }
}

function isWs(ch) {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\uFEFF';
}

function isDelimiter(ch) {
  return ch === undefined || isWs(ch) || ch === ',' || ch === ':' || ch === '}' || ch === ']';
}

const NUMBER_RE = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

// ─── 带偏移的容错 JSON 扫描器 ────────────────────────────────────────────────
class SpanParser {
  constructor(text) {
    this.text = text;
    this.pos = 0;
    this.n = text.length;
  }

  skipWs() {
    while (this.pos < this.n && isWs(this.text[this.pos])) this.pos++;
  }

  parseRoot() {
    this.skipWs();
    if (this.pos >= this.n) throw new Error('空文本');
    const node = this.parseValue(0);
    this.skipWs();
    if (this.pos < this.n) throw new Error(`JSON 尾部存在多余字符 @${this.pos}`);
    return node;
  }

  parseValue(depth) {
    if (depth > 200) throw new Error('JSON 嵌套过深');
    this.skipWs();
    const ch = this.text[this.pos];
    if (ch === '{') return this.parseObject(depth);
    if (ch === '[') return this.parseArray(depth);
    if (ch === '"') return this.parseString();
    for (const [word, val] of [['true', true], ['false', false], ['null', null]]) {
      if (this.text.startsWith(word, this.pos) && isDelimiter(this.text[this.pos + word.length])) {
        const start = this.pos;
        this.pos += word.length;
        return { type: 'literal', start, end: this.pos, raw: word, value: val };
      }
    }
    NUMBER_RE.lastIndex = this.pos;
    const m = NUMBER_RE.exec(this.text);
    if (m && m[0].length > 0 && isDelimiter(this.text[NUMBER_RE.lastIndex])) {
      const start = this.pos;
      const raw = m[0];
      this.pos = NUMBER_RE.lastIndex;
      return { type: 'number', start, end: this.pos, raw, value: Number(raw) };
    }
    return this.parseRawToken();
  }

  parseString() {
    const start = this.pos;
    if (this.text[start] !== '"') throw new Error(`期望字符串 @${start}`);
    let i = start + 1;
    while (i < this.n) {
      const c = this.text[i];
      if (c === '\\') { i += 2; continue; }
      if (c === '"') {
        i++;
        const raw = this.text.slice(start, i);
        let value;
        try { value = JSON.parse(raw); } catch (e) { throw new Error(`字符串解析失败 @${start}: ${e.message}`); }
        this.pos = i;
        return { type: 'string', start, end: i, raw, value };
      }
      if (c === '\n' || c === '\r') throw new Error(`字符串未闭合 @${start}`);
      i++;
    }
    throw new Error(`字符串未闭合 @${start}`);
  }

  parseRawToken() {
    const start = this.pos;
    let i = start;
    let paren = 0;
    while (i < this.n) {
      const c = this.text[i];
      if (c === '"') {
        // 跳过 raw 字面量内部的字符串
        i++;
        while (i < this.n) {
          if (this.text[i] === '\\') { i += 2; continue; }
          if (this.text[i] === '"') { i++; break; }
          i++;
        }
        continue;
      }
      if (c === '(') { paren++; i++; continue; }
      if (c === ')') { if (paren > 0) paren--; i++; continue; }
      if (paren === 0 && (isWs(c) || c === ',' || c === '}' || c === ']' || c === ':')) break;
      if (paren === 0 && (c === '{' || c === '[')) break;
      i++;
    }
    if (i === start) throw new Error(`无法识别的 JSON 记号 @${start}`);
    const raw = this.text.slice(start, i);
    this.pos = i;
    return { type: 'raw', start, end: i, raw, value: undefined };
  }

  parseObject(depth) {
    const start = this.pos;
    this.pos++; // {
    const members = [];
    this.skipWs();
    if (this.text[this.pos] === '}') {
      this.pos++;
      return { type: 'object', start, end: this.pos, openPos: start, closePos: this.pos - 1, members };
    }
    while (true) {
      this.skipWs();
      if (this.text[this.pos] !== '"') throw new Error(`对象键必须是字符串 @${this.pos}`);
      const keyNode = this.parseString();
      this.skipWs();
      if (this.text[this.pos] !== ':') throw new Error(`缺少冒号 @${this.pos}`);
      this.pos++;
      this.skipWs();
      const valueStart = this.pos;
      const valueNode = this.parseValue(depth + 1);
      members.push({
        key: keyNode.value,
        keyRaw: keyNode.raw,
        keyStart: keyNode.start,
        keyEnd: keyNode.end,
        valueStart,
        node: valueNode,
      });
      this.skipWs();
      const c = this.text[this.pos];
      if (c === ',') { this.pos++; continue; }
      if (c === '}') { this.pos++; break; }
      throw new Error(`对象未闭合 @${this.pos}`);
    }
    return { type: 'object', start, end: this.pos, openPos: start, closePos: this.pos - 1, members };
  }

  parseArray(depth) {
    const start = this.pos;
    this.pos++; // [
    const elements = [];
    this.skipWs();
    if (this.text[this.pos] === ']') {
      this.pos++;
      return { type: 'array', start, end: this.pos, openPos: start, closePos: this.pos - 1, elements };
    }
    while (true) {
      this.skipWs();
      const node = this.parseValue(depth + 1);
      elements.push({ node });
      this.skipWs();
      const c = this.text[this.pos];
      if (c === ',') { this.pos++; continue; }
      if (c === ']') { this.pos++; break; }
      throw new Error(`数组未闭合 @${this.pos}`);
    }
    return { type: 'array', start, end: this.pos, openPos: start, closePos: this.pos - 1, elements };
  }
}

/** 扫描文本为带偏移的节点树（导出供诊断/测试；一般调用方直接用 preserveSerialize）。 */
export function scanJsonSpans(text) {
  return new SpanParser(String(text ?? '')).parseRoot();
}

/** 节点 → JS 值（非标准字面量 → RawLiteral；键序保持） */
export function nodeToValue(node) {
  if (!node) return undefined;
  if (node.type === 'object') {
    const out = {};
    for (const m of node.members) out[m.key] = nodeToValue(m.node);
    return out;
  }
  if (node.type === 'array') return node.elements.map((e) => nodeToValue(e.node));
  if (node.type === 'raw') return new RawLiteral(node.raw);
  return node.value;
}

/**
 * 容错解析：严格 JSON 得到普通 JS 值；非标准字面量（如 PackedInt64Array(1, 2, 3)）解析为 RawLiteral，
 * 交给 preserveSerialize 时可原样保留在未改区域。
 */
export function parseJsonTolerant(text) {
  return nodeToValue(scanJsonSpans(text));
}

const MEMBER_MAP_CACHE = new WeakMap();
function memberMapOf(node) {
  let map = MEMBER_MAP_CACHE.get(node);
  if (!map) {
    map = new Map();
    for (const m of node.members) map.set(m.key, m);
    MEMBER_MAP_CACHE.set(node, map);
  }
  return map;
}

function isPlainObj(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof RawLiteral);
}

function jsonKeys(val) {
  return Object.keys(val).filter((k) => val[k] !== undefined);
}

/** 节点解析值与目标 JS 值语义是否相等（数值按数值比较，因此 1000.0 与 1000 相等 → 保留原字面量） */
function nodeEquals(node, val) {
  if (!node) return false;
  if (node.type === 'raw') return val instanceof RawLiteral && val.raw === node.raw;
  if (node.type === 'object') {
    if (!isPlainObj(val)) return false;
    const keys = jsonKeys(val);
    if (keys.length !== node.members.length) return false;
    const map = memberMapOf(node);
    for (const k of keys) {
      const m = map.get(k);
      if (!m) return false;
      if (!nodeEquals(m.node, val[k])) return false;
    }
    return true;
  }
  if (node.type === 'array') {
    if (!Array.isArray(val) || val.length !== node.elements.length) return false;
    for (let i = 0; i < val.length; i++) {
      if (!nodeEquals(node.elements[i].node, val[i])) return false;
    }
    return true;
  }
  if (node.type === 'number') return typeof val === 'number' && node.value === val;
  if (node.type === 'string') return typeof val === 'string' && node.value === val;
  if (node.type === 'literal') return val === node.value;
  return false;
}

// ─── 格式化输出 ──────────────────────────────────────────────────────────────
function formatPrimitive(val) {
  if (val instanceof RawLiteral) return val.raw;
  if (val === null) return 'null';
  if (typeof val === 'boolean') return val ? 'true' : 'false';
  if (typeof val === 'number') return JSON.stringify(val);
  if (typeof val === 'string') return JSON.stringify(val);
  return undefined;
}

function serializeCompact(val) {
  if (val instanceof RawLiteral) return val.raw;
  if (val === null || typeof val !== 'object') return formatPrimitive(val) ?? 'null';
  if (Array.isArray(val)) return '[' + val.map((v) => serializeCompact(v)).join(',') + ']';
  const keys = jsonKeys(val);
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + serializeCompact(val[k])).join(',') + '}';
}

function serializeFormatted(val, ctx, depth) {
  if (val instanceof RawLiteral) return val.raw;
  if (val === null || typeof val !== 'object') return formatPrimitive(val) ?? 'null';
  const unit = ctx.indentUnit;
  const eol = ctx.eol;
  if (!unit) return serializeCompact(val);
  const pad = (d) => unit.repeat(Math.max(0, d));
  if (Array.isArray(val)) {
    if (!val.length) return '[]';
    return '[' + eol
      + val.map((v) => pad(depth + 1) + serializeFormatted(v, ctx, depth + 1)).join(',' + eol)
      + eol + pad(depth) + ']';
  }
  const keys = jsonKeys(val);
  if (!keys.length) return '{}';
  return '{' + eol
    + keys.map((k) => pad(depth + 1) + JSON.stringify(k) + ': ' + serializeFormatted(val[k], ctx, depth + 1)).join(',' + eol)
    + eol + pad(depth) + '}';
}

function lineLeadingWs(text, pos) {
  const ls = text.lastIndexOf('\n', pos - 1) + 1;
  let i = ls;
  while (i < pos && (text[i] === ' ' || text[i] === '\t')) i++;
  return { lineStart: ls, ws: text.slice(ls, i), onlyWs: i === pos || /^[ \t]*$/.test(text.slice(ls, pos)) };
}

function depthFromIndent(ws, unit) {
  if (!unit || !ws) return 0;
  if (unit.includes('\t')) return (ws.match(/\t/g) || []).length;
  return Math.floor(ws.length / unit.length);
}

function spliceEdits(text, start, end, edits) {
  const sorted = edits.slice().sort((a, b) => a.start - b.start);
  let out = '';
  let pos = start;
  for (const e of sorted) {
    if (e.start < pos || e.end > end || e.start > e.end) throw new Error('无效的替换区间（重叠或越界）');
    if (e.start === e.end && !e.text) continue;
    out += text.slice(pos, e.start) + e.text;
    pos = e.end;
  }
  out += text.slice(pos, end);
  return out;
}

function canonicalValue(v) {
  if (v instanceof RawLiteral) return '@raw:' + v.raw;
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return '[' + v.map(canonicalValue).join(',') + ']';
  return '{' + jsonKeys(v).sort().map((k) => JSON.stringify(k) + ':' + canonicalValue(v[k])).join(',') + '}';
}

function valueEquals(a, b) {
  if (a instanceof RawLiteral || b instanceof RawLiteral) {
    return a instanceof RawLiteral && b instanceof RawLiteral && a.raw === b.raw;
  }
  if (a === null || b === null) return a === b;
  if (typeof a !== typeof b) return false;
  if (typeof a !== 'object') return a === b;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!valueEquals(a[i], b[i])) return false;
    return true;
  }
  const ka = jsonKeys(a);
  const kb = jsonKeys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) {
    if (!Object.prototype.hasOwnProperty.call(b, k) || b[k] === undefined) return false;
    if (!valueEquals(a[k], b[k])) return false;
  }
  return true;
}

function renderValue(node, val, ctx, depth) {
  const text = ctx.text;
  if (node && nodeEquals(node, val)) return text.slice(node.start, node.end);
  if (val instanceof RawLiteral) return val.raw;
  if (val === null || typeof val !== 'object') {
    const s = formatPrimitive(val);
    if (s === undefined) return 'null';
    return s;
  }
  if (Array.isArray(val)) {
    if (node && node.type === 'array' && node.elements.length > 0) return renderArray(node, val, ctx, depth);
    return serializeFormatted(val, ctx, depth);
  }
  if (node && node.type === 'object' && node.members.length > 0) return renderObject(node, val, ctx, depth);
  return serializeFormatted(val, ctx, depth);
}

function renderObject(node, val, ctx, depth) {
  const text = ctx.text;
  const keys = jsonKeys(val);
  const map = memberMapOf(node);

  // 快速路径：键集合不变（只改值）→ 仅替换变化值跨度，其余字节原封不动
  let structural = keys.length !== node.members.length;
  if (!structural) {
    for (const m of node.members) {
      if (!Object.prototype.hasOwnProperty.call(val, m.key) || val[m.key] === undefined) { structural = true; break; }
    }
  }
  if (!structural) {
    const edits = [];
    for (const m of node.members) {
      const nv = val[m.key];
      if (nodeEquals(m.node, nv)) continue;
      const li = lineLeadingWs(text, m.keyStart);
      const memberDepth = depthFromIndent(li.ws, ctx.indentUnit);
      const repl = renderValue(m.node, nv, ctx, li.onlyWs ? Math.max(depth, memberDepth) : depth + 1);
      const orig = text.slice(m.node.start, m.node.end);
      if (repl !== orig) edits.push({ start: m.node.start, end: m.node.end, text: repl });
    }
    if (!edits.length) return text.slice(node.start, node.end);
    return spliceEdits(text, node.start, node.end, edits);
  }

  // 结构变化：按原缩进风格局部重建（未改成员仍用原文切片）
  const slice = text.slice(node.start, node.end);
  const multiline = slice.includes('\n');
  const unit = ctx.indentUnit || '  ';
  const eol = ctx.eol;

  let memberPad = null;
  for (const m of node.members) {
    const li = lineLeadingWs(text, m.keyStart);
    if (li.onlyWs) { memberPad = li.ws; break; }
  }
  if (memberPad === null) memberPad = unit.repeat(depth + 1);
  let closePad = null;
  const closeLineStart = text.lastIndexOf('\n', node.closePos - 1) + 1;
  if (closeLineStart > node.openPos) {
    const before = text.slice(closeLineStart, node.closePos);
    if (/^[ \t]*$/.test(before)) closePad = before;
  }
  if (closePad === null) closePad = unit.repeat(depth);
  const memberDepth = depthFromIndent(memberPad, ctx.indentUnit) || (depth + 1);

  const parts = [];
  for (const k of keys) {
    const m = map.get(k);
    if (m) {
      const valText = nodeEquals(m.node, val[k])
        ? text.slice(m.node.start, m.node.end)
        : renderValue(m.node, val[k], ctx, memberDepth);
      parts.push({ keyRaw: m.keyRaw, colonGap: text.slice(m.keyEnd, m.node.start), valText });
    } else {
      parts.push({ keyRaw: JSON.stringify(k), colonGap: ': ', valText: serializeFormatted(val[k], ctx, memberDepth) });
    }
  }
  if (!parts.length) return '{}';
  if (!multiline) {
    return '{ ' + parts.map((p) => `${p.keyRaw}${p.colonGap}${p.valText}`).join(', ') + ' }';
  }
  const body = parts.map((p) => `${memberPad}${p.keyRaw}${p.colonGap}${p.valText}`).join(',' + eol);
  return '{' + eol + body + eol + closePad + '}';
}

function renderArray(node, val, ctx, depth) {
  const text = ctx.text;

  // 等长（逐位替换）：保留数组原有分行/逗号/空白，只替换变化元素
  if (node.elements.length === val.length) {
    const edits = [];
    for (let i = 0; i < val.length; i++) {
      const en = node.elements[i].node;
      if (nodeEquals(en, val[i])) continue;
      const li = lineLeadingWs(text, en.start);
      const elemDepth = depthFromIndent(li.ws, ctx.indentUnit);
      const repl = renderValue(en, val[i], ctx, li.onlyWs ? Math.max(depth, elemDepth) : depth + 1);
      const orig = text.slice(en.start, en.end);
      if (repl !== orig) edits.push({ start: en.start, end: en.end, text: repl });
    }
    if (!edits.length) return text.slice(node.start, node.end);
    return spliceEdits(text, node.start, node.end, edits);
  }

  if (!val.length) return '[]';

  // 长度变化：按值贪心匹配保留未改元素原文字节
  const byCanon = new Map();
  node.elements.forEach((el, idx) => {
    const c = canonicalValue(nodeToValue(el.node));
    if (!byCanon.has(c)) byCanon.set(c, []);
    byCanon.get(c).push(idx);
  });
  const findNext = (arr, after) => {
    let lo = 0;
    let hi = arr.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (arr[mid] > after) hi = mid; else lo = mid + 1;
    }
    return lo < arr.length ? arr[lo] : -1;
  };

  const slice = text.slice(node.start, node.end);
  const multiline = slice.includes('\n');
  const unit = ctx.indentUnit || '  ';
  const eol = ctx.eol;
  let elemPad = null;
  for (const el of node.elements) {
    const li = lineLeadingWs(text, el.node.start);
    if (li.onlyWs) { elemPad = li.ws; break; }
  }
  if (elemPad === null) elemPad = unit.repeat(depth + 1);
  let closePad = null;
  const closeLineStart = text.lastIndexOf('\n', node.closePos - 1) + 1;
  if (closeLineStart > node.openPos) {
    const before = text.slice(closeLineStart, node.closePos);
    if (/^[ \t]*$/.test(before)) closePad = before;
  }
  if (closePad === null) closePad = unit.repeat(depth);
  const elemDepth = depthFromIndent(elemPad, ctx.indentUnit) || (depth + 1);

  let cursor = -1;
  const rendered = [];
  for (const nv of val) {
    const arr = byCanon.get(canonicalValue(nv));
    const idx = arr ? findNext(arr, cursor) : -1;
    if (idx >= 0) {
      cursor = idx;
      const oldNode = node.elements[idx].node;
      const txt = nodeEquals(oldNode, nv)
        ? text.slice(oldNode.start, oldNode.end)
        : renderValue(oldNode, nv, ctx, elemDepth);
      rendered.push(txt);
    } else {
      rendered.push(serializeFormatted(nv, ctx, elemDepth));
    }
  }
  if (!multiline) {
    const sep = slice.includes(', ') ? ', ' : ',';
    return '[' + rendered.join(sep) + ']';
  }
  return '[' + eol
    + rendered.map((t) => elemPad + t).join(',' + eol)
    + eol + closePad + ']';
}

function enforceFingerprint(text, fp) {
  let out = text;
  if (fp.bom) {
    if (out.charCodeAt(0) !== 0xfeff) out = '\uFEFF' + out;
  } else if (out.charCodeAt(0) === 0xfeff) {
    out = out.slice(1);
  }
  if (fp.trailingNewline) {
    if (!/(\r?\n)$/.test(out)) out += fp.eol;
  } else {
    out = out.replace(/(?:\r?\n)+$/, '');
  }
  return out;
}

/**
 * 保留源文件字面量与未改字节的 JSON 写回（formatFingerprint 兼容的 drop-in 替换）。
 * @param {string} originalText 源文件原文（可含 BOM）
 * @param {any} updatedJson 目标 JSON 值（与 applyToJson 之后的结构一致；可含 RawLiteral）
 * @param {{indent:string, eol:string, trailingNewline:boolean, bom:boolean}} [fp] 缺省自动探测
 * @returns {string} 新文件文本
 */
export function preserveSerialize(originalText, updatedJson, fp) {
  return preserveSerializeDetailed(originalText, updatedJson, fp).text;
}

/**
 * 同 preserveSerialize，另返回模式信息（preserved = 最小字面量替换成功；fallback = 降级整体序列化）。
 * @returns {{text:string, mode:'preserved'|'fallback', fallback_reason:string|null}}
 */
export function preserveSerializeDetailed(originalText, updatedJson, fp) {
  const text = String(originalText ?? '');
  const fingerprint = fp || detectFingerprint(text);
  try {
    const rootNode = new SpanParser(text).parseRoot();
    const ctx = {
      text,
      indentUnit: fingerprint.indent || '',
      eol: fingerprint.eol || '\n',
    };
    const target = updatedJson === undefined ? nodeToValue(rootNode) : updatedJson;
    const rendered = renderValue(rootNode, target, ctx, 0);
    let out = text.slice(0, rootNode.start) + rendered + text.slice(rootNode.end);
    out = enforceFingerprint(out, fingerprint);

    // 安全校验：回读语义一致 + 指纹一致，否则降级（绝不产出坏 JSON / 坏指纹）
    const parsed = parseJsonTolerant(out.replace(/^\uFEFF/, ''));
    if (!valueEquals(parsed, target)) throw new Error('输出与目标 JSON 语义不一致');
    if (!sameFingerprint(detectFingerprint(out), fingerprint)) throw new Error('输出格式指纹与源文件不一致');
    return { text: out, mode: 'preserved', fallback_reason: null };
  } catch (e) {
    const fallbackTarget = updatedJson === undefined ? parseSafeOriginal(text, fingerprint) : updatedJson;
    return {
      text: serializeWithFingerprint(fallbackTarget, fingerprint),
      mode: 'fallback',
      fallback_reason: String((e && e.message) || e),
    };
  }
}

function parseSafeOriginal(text, fp) {
  try { return parseJsonTolerant(text.replace(/^\uFEFF/, '')); } catch { return null; }
}

/** 生成单个 JSON 值的字面量文本（数值规范化为 JSON.stringify 形态；RawLiteral 原样输出） */
export function formatJsonLiteral(value) {
  return formatPrimitive(value) ?? 'null';
}
