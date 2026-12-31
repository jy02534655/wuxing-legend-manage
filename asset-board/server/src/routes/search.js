// search.js — 全局搜索（跨 R 层 / Demo 层 / 其他分类，只读）· TD-02 收敛后的唯一实现
// 契约：docs/并行开发分工-P2-角色外观与R层只读-2026-12-30.md §4.1（F 交付的 Card 兼容字段 + R 层 kind/uid 映射）
//       + AB-PLAN-79 / AB-058（检索走紧凑列 search_blob，保留 ESCAPE、2 字校验与 rank 排序口径）
// 挂载：app.use('/api/search', searchRoutes) → GET /api/search；POST /api/search/reindex 重建索引
// 收敛记录（TD-02）：routes/p2Search.js 的字段口径（source_category/biz_key/status/updated_at/badges/stats、
//   original_dialog_page/original_map_link/original_safe_zone 的 kind 与 opage:/omlink:/osafe:/rdrop: uid）
//   已并入本文件，重复实现 p2Search.js 已删除；检索 SQL 仍走 search_blob（不退回 data LIKE 全表扫描）。
// 安全：所有查询走 SQLite 参数绑定；LIKE 通配符 % _ \ 统一转义，无字符串拼接查询面。
import express from 'express';
import { withProject, badRequest } from './_ctx.js';
import { resolvePreview } from '../core/preview.js';
import { rebuildSearchBlobs } from '../core/searchIndex.js';

const r = express.Router();
export const KINDS = ['item', 'monster', 'set', 'map', 'quest', 'npc', 'asset'];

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
    case 'item': return 'item';
    case 'original_monster':
    case 'monster': return 'monster';
    case 'equip_set': return 'set';
    case 'map':
    case 'original_map':
    case 'original_map_link':
    case 'original_safe_zone': return 'map';
    case 'quest': return 'quest';
    case 'npc':
    case 'original_npc':
    case 'original_dialog_page': return 'npc';
    default: return 'asset';
  }
}

export function uidOf(category, row) {
  switch (category) {
    case 'original_item': return `ri:${row.biz_key}`;
    case 'item': return `di:${row.biz_key}`;
    case 'original_monster': return `rm:${row.biz_key}`;
    case 'monster': return `dm:${row.biz_key}`;
    case 'equip_set': return `set:${row.biz_key}`;
    case 'map': return `map:${row.biz_key}`;
    case 'original_map': return `omap:${row.biz_key}`;
    case 'original_npc': return `onpc:${row.biz_key}`;
    case 'original_dialog_page': return `opage:${row.biz_key}`;
    case 'original_map_link': return `omlink:${row.biz_key}`;
    case 'original_safe_zone': return `osafe:${row.biz_key}`;
    case 'original_drop': return `rdrop:${row.biz_key}`;
    case 'quest': return `quest:${row.biz_key}`;
    case 'npc': return `npc:${row.biz_key}`;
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

r.get('/', (req, res) => withProject(req, res, (project, db) => {
  const rawQ = String(req.query.q || '').trim();
  if (rawQ.length < 2) {
    badRequest(res, [{ field: 'q', message: 'q 至少 2 个字符' }]);
    return undefined;
  }
  const q = rawQ.slice(0, 100);
  let limit = Number(req.query.limit === undefined ? 30 : req.query.limit);
  if (!Number.isFinite(limit) || limit <= 0) limit = 30;
  limit = Math.min(Math.floor(limit), 100);
  const kind = req.query.kind === undefined ? '' : String(req.query.kind || '').trim();
  if (kind && !KINDS.includes(kind)) {
    badRequest(res, [{ field: 'kind', message: `kind 仅支持 ${KINDS.join('|')}` }]);
    return undefined;
  }

  const pat = `%${escapeLike(q)}%`;
  const all = db.prepare(`SELECT id, category, biz_key, name, status, updated_at FROM asset WHERE project_id = ? AND search_blob LIKE ? ESCAPE '\\'`)
    .all(project.id, pat);
  const filtered = kind ? all.filter((row) => kindOf(row.category) === kind) : all;
  const needle = q.toLowerCase();
  const rank = (row) => {
    const nm = String(row.name || '').toLowerCase();
    if (nm.includes(needle)) return 0;
    if (String(row.biz_key || '').toLowerCase().includes(needle)) return 1;
    return 2;
  };
  filtered.sort((a, b) => rank(a) - rank(b) || String(a.category).localeCompare(String(b.category)) || String(a.biz_key).localeCompare(String(b.biz_key)));
  const slice = filtered.slice(0, limit);
  const dataStmt = db.prepare('SELECT data FROM asset WHERE id = ?');

  const items = slice.map((row) => {
    let data = {};
    const fetched = dataStmt.get(row.id);
    try { data = JSON.parse((fetched && fetched.data) || '{}'); } catch { /* noop */ }
    const pv = resolvePreview(project.path, row.category, data);
    const image = pv && !pv.missing && pv.path
      ? { url: mediaFileUrl(project.id, pv.path), missing: false, reason: '' }
      : { url: '', missing: true, reason: (pv && pv.reason) || 'no_image' };
    const k = kindOf(row.category);
    const title = titleOf(row, data);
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

r.post('/reindex', (req, res) => withProject(req, res, (project, db) => rebuildSearchBlobs(db, project.id)));

export default r;
