// search.js — P2 C-5：全局搜索（跨领域/分类，只读）
// 契约：docs/并行开发分工-P2-角色外观与R层只读-2026-12-30.md §4.1
// 使用参数化 SQL + LIKE 通配符转义，无 SQL 注入面。
// AB-PLAN-79 / AB-058：检索改道紧凑列 search_blob（保留 ESCAPE、2 字中文与 rank 排序口径）。
import express from 'express';
import { withProject, badRequest } from './_ctx.js';
import { resolvePreview } from '../core/preview.js';
import { rebuildSearchBlobs } from '../core/searchIndex.js';

const r = express.Router();
const KINDS = ['item', 'monster', 'set', 'map', 'quest', 'npc', 'asset'];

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

function kindOf(category) {
  switch (category) {
    case 'original_item':
    case 'item': return 'item';
    case 'original_monster':
    case 'monster': return 'monster';
    case 'equip_set': return 'set';
    case 'map':
    case 'original_map': return 'map';
    case 'quest': return 'quest';
    case 'npc':
    case 'original_npc': return 'npc';
    default: return 'asset';
  }
}

function uidOf(category, row) {
  switch (category) {
    case 'original_item': return `ri:${row.biz_key}`;
    case 'item': return `di:${row.biz_key}`;
    case 'original_monster': return `rm:${row.biz_key}`;
    case 'monster': return `dm:${row.biz_key}`;
    case 'equip_set': return `set:${row.biz_key}`;
    case 'map': return `map:${row.biz_key}`;
    case 'original_map': return `omap:${row.biz_key}`;
    case 'quest': return `quest:${row.biz_key}`;
    case 'npc': return `npc:${row.biz_key}`;
    case 'original_npc': return `onpc:${row.biz_key}`;
    default: return `asset:${row.id}`;
  }
}

function sourceOf(category) {
  if (category === 'item' || category === 'monster' || category === 'npc') return 'demo';
  if (category.startsWith('original_') || category === 'map') return 'runtime';
  return 'runtime';
}

function snippetOf(data, title, bizKey, q) {
  const srcs = [data.display_name, data.name, data.title_key, data.internal_name, data.description, data.desc, data.say,
    title, bizKey].filter((x) => typeof x === 'string' && x.trim());
  const needle = String(q).toLowerCase();
  for (const s of srcs) {
    const flat = s.replace(/\s+/g, ' ').trim();
    const idx = flat.toLowerCase().indexOf(needle);
    if (idx >= 0) {
      const from = Math.max(0, idx - 32);
      const to = Math.min(flat.length, idx + needle.length + 48);
      return `${from > 0 ? '…' : ''}${flat.slice(from, to)}${to < flat.length ? '…' : ''}`;
    }
  }
  const fallback = srcs[0] || '';
  return fallback.length > 100 ? fallback.slice(0, 100) + '…' : fallback;
}

r.get('/', (req, res) => withProject(req, res, (project, db) => {
  const rawQ = String(req.query.q || '').trim();
  if (rawQ.length < 2) {
    badRequest(res, [{ field: 'q', message: 'q 至少 2 个字符' }]);
    return undefined;
  }
  const q = rawQ.slice(0, 100);
  let limit = Number(req.query.limit || 30);
  if (!Number.isFinite(limit) || limit <= 0) limit = 30;
  limit = Math.min(Math.floor(limit), 100);
  const kind = req.query.kind ? String(req.query.kind) : '';
  if (kind && !KINDS.includes(kind)) {
    badRequest(res, [{ field: 'kind', message: `kind 仅支持 ${KINDS.join('|')}` }]);
    return undefined;
  }

  const pat = `%${escapeLike(q)}%`;
  const all = db.prepare(`SELECT id, category, biz_key, name FROM asset WHERE project_id = ? AND search_blob LIKE ? ESCAPE '\\'`)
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
    const title = data.display_name || data.name || data.title_key || row.name || row.biz_key;
    return {
      uid: uidOf(row.category, row),
      kind: k,
      title,
      subtitle: `#${row.biz_key} · ${row.category}`,
      source: sourceOf(row.category),
      asset_id: row.id,
      image,
      category: row.category,
      snippet: snippetOf(data, row.name || title, row.biz_key, q),
    };
  });

  return { items, total: filtered.length, q };
}));

r.post('/reindex', (req, res) => withProject(req, res, (project, db) => rebuildSearchBlobs(db, project.id)));

export default r;
