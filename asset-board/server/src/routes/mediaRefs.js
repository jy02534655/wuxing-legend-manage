// mediaRefs.js — 素材「未被任何资产引用」只读分析（AB-PLAN-64 / AB-REQ-68 / A170，会话 AT）
// 数据基础：media 与 asset_relation（不写任何表、不触碰源文件、不重启 5280）。
// 由会话 C 在 server/src/index.js 挂载：app.use('/api/media-refs', mediaRefsRoutes) → GET /api/media-refs/media/unused
// 分页口径与 routes/media.js（K）一致：limit ∈ [1,500]（默认 50）、page >= 1（默认 1），非法值回落而非 500。
import express from 'express';
import { withProject } from './_ctx.js';

const r = express.Router();

// K 的统一分页参数解析口径（与 routes/media.js 完全一致）
export function parsePagingInt(raw, fallback, max) {
  if (raw === undefined || raw === null) return fallback;
  const s = Array.isArray(raw) ? String(raw[raw.length - 1]) : String(raw);
  if (s.trim() === '') return fallback;
  const n = Number(s.trim());
  if (!Number.isFinite(n)) return fallback;
  const f = Math.floor(n);
  return Math.max(1, Math.min(max, f));
}

// 归一化素材分组：优先 meta.group，缺失时按路径首段归类
export function mediaGroupOf(meta, path) {
  const g = meta && meta.group ? String(meta.group).trim() : '';
  if (g) return g;
  const p = String(path || '').replace(/\\/g, '/');
  const seg = p.split('/');
  return seg.length > 2 ? seg[1] : (seg[0] || 'other');
}

// 未引用原因标签（只读说明，不臆造引用）
export function unusedReasonOf(m, relInfo) {
  if (!relInfo.edgeCount) return 'no_relation_table';
  if (m.asset_id) return 'asset_not_referenced';
  return 'no_asset_match';
}

export const UNUSED_REASON_TEXT = {
  no_relation_table: '项目尚无引用关系边（asset_relation 为空）',
  asset_not_referenced: '索引关联的资产未被任何 asset_relation 引用',
  no_asset_match: '未关联资产，且素材名未出现在任何引用值中',
};

// 引用判定（可复算，全部来自 media + asset_relation）：
//   1) asset_relation 直接以 media.id 为 from_id / to_id；
//   2) media.asset_id 被某条 asset_relation 指向（to_id = media.asset_id）；
//   3) asset_relation.meta.value 命中素材 meta.name 或路径文件名（无 asset_id 索引时兜底）。
// 口径边界：asset_relation 是资产间引用图，media 是素材索引；「未引用」指未出现在上述任一引用链上，
// 不等同于磁盘文件是否被 Godot 场景加载（本工具不读游戏仓场景文件）。
export function computeUnusedMedia(db, projectId, opts = {}) {
  const pid = String(projectId || '');
  const rels = db.prepare('SELECT from_id, to_id, meta FROM asset_relation WHERE project_id = ?').all(pid);
  const mediaRows = db.prepare('SELECT id, asset_id, kind, path, meta FROM media WHERE project_id = ? ORDER BY kind, path').all(pid);
  const directIds = new Set();
  const toIds = new Set();
  const values = new Set();
  for (const rel of rels) {
    if (rel.from_id) directIds.add(rel.from_id);
    if (rel.to_id) { directIds.add(rel.to_id); toIds.add(rel.to_id); }
    let m = null;
    try { m = JSON.parse(rel.meta || '{}'); } catch { /* 坏 meta 忽略，不影响计算 */ }
    if (m && typeof m.value === 'string' && m.value.trim()) values.add(m.value.trim());
  }
  const relInfo = { edgeCount: rels.length, valueCount: values.size };
  const groupFilter = opts.group ? String(opts.group).trim() : '';
  const qFilter = opts.q ? String(opts.q).trim().toLowerCase() : '';
  const unused = [];
  for (const row of mediaRows) {
    let meta = {};
    try { meta = JSON.parse(row.meta || '{}'); } catch { meta = {}; }
    const stem = String(row.path || '').split('/').pop().replace(/\.[^.]+$/, '');
    const name = meta && meta.name ? String(meta.name).trim() : '';
    const referenced = directIds.has(row.id)
      || (!!row.asset_id && toIds.has(row.asset_id))
      || (!!name && values.has(name))
      || (!!stem && values.has(stem));
    if (referenced) continue;
    const group = mediaGroupOf(meta, row.path);
    if (groupFilter && group !== groupFilter) continue;
    if (qFilter && !String(row.path || '').toLowerCase().includes(qFilter)
      && !name.toLowerCase().includes(qFilter)) continue;
    const reason = unusedReasonOf(row, relInfo);
    unused.push({
      media_id: row.id,
      path: row.path,
      group,
      kind: row.kind,
      name,
      asset_id: row.asset_id || null,
      reason,
      reason_text: UNUSED_REASON_TEXT[reason] || reason,
    });
  }
  const limit = parsePagingInt(opts.limit, 50, 500);
  const page = parsePagingInt(opts.page, 1, Number.MAX_SAFE_INTEGER);
  const total = unused.length;
  const items = unused.slice((page - 1) * limit, page * limit);
  return {
    items,
    total,
    page,
    limit,
    has_more: page * limit < total,
    groups: [...new Set(unused.map((x) => x.group))].sort(),
    reason_text: UNUSED_REASON_TEXT,
    relation_edges: rels.length,
    media_total: mediaRows.length,
  };
}

r.get('/media/unused', (req, res) => withProject(req, res, (project, db) => {
  const { group, q, limit, page } = req.query;
  return computeUnusedMedia(db, project.id, { group, q, limit, page });
}));

export default r;
