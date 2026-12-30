// p2Search.js — P2 会话 F：全局搜索（只读，跨 R 层 / Demo 层 / 其他分类）
// 契约：docs/并行开发分工-P2-角色外观与R层只读-2026-12-30.md §4.1
//   GET /search（挂载点：app.use('/api', p2Search) → GET /api/search）
//   参数：q（≥2 字符，超过 100 截断）、limit（默认 30、上限 100）、kind（item|monster|set|map|quest|npc|asset）
//   返回：{ items:[{uid,kind,title,subtitle,source,asset_id,image,category,snippet,...Card兼容字段}], total, q }
// 安全：所有查询走 SQLite 参数绑定；LIKE 通配符 % _ \ 统一转义，无字符串拼接查询面。
import express from 'express';
import { withProject, badRequest } from './_ctx.js';
import { resolvePreview } from '../core/preview.js';

const r = express.Router();

export const KINDS = ['item', 'monster', 'set', 'map', 'quest', 'npc', 'asset'];
const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 100;

function escapeLike(s) {
  return String(s).replace(/[\\%_]/g, (m) => '\\' + m);
}

function mediaFileUrl(projectId, rel) {
  if (!rel) return '';
  let u = `/api/media/file?path=${encodeURIComponent(rel)}&project=${encodeURIComponent(projectId)}`;
  const token = process.env.ASSETBOARD_TOKEN || '';
  if (token) u += `&token=${encodeURIComponent(token)}`;
  return u;
}

export function kindOf(category) {
  switch (category) {
    case 'original_item':
    case 'item':
      return 'item';
    case 'original_monster':
    case 'monster':
      return 'monster';
    case 'equip_set':
      return 'set';
    case 'map':
    case 'original_map':
    case 'original_map_link':
    case 'original_safe_zone':
      return 'map';
    case 'quest':
      return 'quest';
    case 'npc':
    case 'original_npc':
    case 'original_dialog_page':
      return 'npc';
    default:
      return 'asset';
  }
}

export function uidOf(category, row) {
  const key = row.biz_key;
  switch (category) {
    case 'original_item': return `ri:${key}`;
    case 'item': return `di:${key}`;
    case 'original_monster': return `rm:${key}`;
    case 'monster': return `dm:${key}`;
    case 'equip_set': return `set:${key}`;
    case 'map': return `map:${key}`;
    case 'original_map': return `omap:${key}`;
    case 'original_npc': return `onpc:${key}`;
    case 'original_dialog_page': return `opage:${key}`;
    case 'original_map_link': return `omlink:${key}`;
    case 'original_safe_zone': return `osafe:${key}`;
    case 'original_drop': return `rdrop:${key}`;
    case 'quest': return `quest:${key}`;
    case 'npc': return `npc:${key}`;
    default: return `asset:${row.id}`;
  }
}

function sourceOf(category) {
  if (category === 'item' || category === 'monster' || category === 'npc') return 'demo';
  return 'runtime';
}

function titleOf(row, data) {
  return data.display_name || data.title_text || data.title_key || data.name || data.title || row.name || row.biz_key;
}

// 递归收集对象里的短字符串字段，用于定位命中字段并生成 snippet（不整段 JSON 塞给用户）
function collectStrings(value, out, depth = 0) {
  if (out.length >= 80 || depth > 4) return;
  if (typeof value === 'string') {
    const s = value.replace(/\s+/g, ' ').trim();
    if (s) out.push(s);
    return;
  }
  if (Array.isArray(value)) {
    for (const v of value) collectStrings(v, out, depth + 1);
    return;
  }
  if (value && typeof value === 'object') {
    for (const v of Object.values(value)) collectStrings(v, out, depth + 1);
  }
}

function snippetOf(data, title, bizKey, q) {
  const candidates = [];
  collectStrings(data, candidates);
  candidates.push(title, bizKey);
  const needle = String(q).toLowerCase();
  for (const s of candidates) {
    const flat = String(s).replace(/\s+/g, ' ').trim();
    const idx = flat.toLowerCase().indexOf(needle);
    if (idx >= 0) {
      const from = Math.max(0, idx - 32);
      const to = Math.min(flat.length, idx + needle.length + 48);
      return `${from > 0 ? '…' : ''}${flat.slice(from, to)}${to < flat.length ? '…' : ''}`;
    }
  }
  const fallback = candidates[0] || title || bizKey || '';
  return fallback.length > 100 ? fallback.slice(0, 100) + '…' : fallback;
}

function parseLimit(raw) {
  let limit = Number(raw);
  if (!Number.isFinite(limit) || limit <= 0) limit = DEFAULT_LIMIT;
  return Math.min(Math.floor(limit), MAX_LIMIT);
}

r.get('/search', (req, res) => withProject(req, res, (project, db) => {
  const rawQ = String(req.query.q || '').trim();
  if (rawQ.length < 2) {
    badRequest(res, [{ field: 'q', message: 'q 至少 2 个字符' }]);
    return undefined;
  }
  const q = rawQ.slice(0, 100);
  const limit = parseLimit(req.query.limit === undefined ? DEFAULT_LIMIT : req.query.limit);
  const kind = req.query.kind === undefined ? '' : String(req.query.kind || '').trim();
  if (kind && !KINDS.includes(kind)) {
    badRequest(res, [{ field: 'kind', message: `kind 仅支持 ${KINDS.join('|')}` }]);
    return undefined;
  }

  const pat = `%${escapeLike(q)}%`;
  const where = `project_id = ? AND (
    name LIKE ? ESCAPE '\\' OR
    biz_key LIKE ? ESCAPE '\\' OR
    search_text LIKE ? ESCAPE '\\' OR
    data LIKE ? ESCAPE '\\'
  )`;
  const params = [project.id, pat, pat, pat, pat];
  const rows = db.prepare(`SELECT id, category, biz_key, name, subtype, status, data, updated_at
                           FROM asset WHERE ${where}`).all(...params);

  const needle = q.toLowerCase();
  const enriched = rows.map((row) => {
    let data = {};
    try { data = JSON.parse(row.data || '{}'); } catch { /* noop */ }
    return { row, data, kind: kindOf(row.category), title: String(titleOf(row, data) || '') };
  });
  const filtered = kind ? enriched.filter((x) => x.kind === kind) : enriched;

  const rank = (x) => {
    const title = x.title.toLowerCase();
    const key = String(x.row.biz_key || '').toLowerCase();
    if (title === needle) return 0;
    if (title.startsWith(needle)) return 1;
    if (title.includes(needle)) return 2;
    if (key === needle) return 3;
    if (key.includes(needle)) return 4;
    return 5;
  };
  filtered.sort((a, b) => rank(a) - rank(b)
    || String(a.row.category).localeCompare(String(b.row.category))
    || String(a.row.biz_key).localeCompare(String(b.row.biz_key)));

  const slice = filtered.slice(0, limit);
  const items = slice.map(({ row, data, kind: k, title }) => {
    const pv = resolvePreview(project.path, row.category, data);
    const image = pv && !pv.missing && pv.path
      ? { url: mediaFileUrl(project.id, pv.path), missing: false, reason: '' }
      : { url: '', missing: true, reason: (pv && pv.reason) || 'no_image' };
    return {
      uid: uidOf(row.category, row),
      kind: k,
      title,
      subtitle: `#${row.biz_key} · ${row.category}`,
      source: sourceOf(row.category),
      source_category: row.category,
      asset_id: row.id,
      biz_key: row.biz_key,
      status: row.status,
      updated_at: row.updated_at || '',
      image,
      badges: [],
      stats: [],
      category: row.category,
      snippet: snippetOf(data, title, row.biz_key, q),
    };
  });

  return { items, total: filtered.length, q };
}));

export default r;
