// media.js — 素材索引查询 + 文件读取（批量预览）
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { withProject } from './_ctx.js';
import { indexMedia } from '../core/mediaIndex.js';
import { buildImageManifest } from '../core/imageResolver.js';

const r = express.Router();

// AB-035：统一分页参数解析（与 assets/validate 同口径）
function parsePagingInt(raw, fallback, max) {
  if (raw === undefined || raw === null) return fallback;
  const s = Array.isArray(raw) ? String(raw[raw.length - 1]) : String(raw);
  if (s.trim() === '') return fallback;
  const n = Number(s.trim());
  if (!Number.isFinite(n)) return fallback;
  const f = Math.floor(n);
  return Math.max(1, Math.min(max, f));
}

// 素材 ↔ 资产 匹配（模块 F：预览卡片上的「编辑属性」入口）
function matchAsset(db, projectId, m) {
  const g = m.meta && m.meta.group;
  const name = m.meta && m.meta.name;
  if (!name) return null;
  if (g === 'item_icon') {
    return db.prepare(`SELECT id, category, biz_key, name FROM asset WHERE project_id = ? AND category = 'item' AND biz_key = ?`).get(projectId, name) || null;
  }
  if (g === 'skill_icon') {
    const skillId = (m.meta && m.meta.skill_id) || '';
    if (!skillId) return null;
    return db.prepare(`SELECT id, category, biz_key, name FROM asset WHERE project_id = ? AND category = 'skill' AND biz_key = ?`).get(projectId, skillId) || null;
  }
  if (g === 'map') {
    return db.prepare(`SELECT id, category, biz_key, name FROM asset WHERE project_id = ? AND category = 'map' AND subtype = ?`).get(projectId, name) || null;
  }
  if (g === 'enemy') {
    for (const row of db.prepare(`SELECT id, category, biz_key, name, data FROM asset WHERE project_id = ? AND category = 'monster'`).all(projectId)) {
      let id = '';
      try { id = JSON.parse(row.data).monster_id || ''; } catch { /* noop */ }
      const guess = String(id).replace(/^mob_/, '').replace(/_\d+$/, '');
      if (guess === name || id === name) return { id: row.id, category: row.category, biz_key: row.biz_key, name: row.name };
    }
  }
  return null;
}

r.get('/', (req, res) => withProject(req, res, (project, db) => {
  const { kind, group, q } = req.query;
  const where = ['project_id = ?'];
  const params = [project.id];
  if (kind) { where.push('kind = ?'); params.push(kind); }
  const rows = db.prepare(`SELECT id, asset_id, kind, path, size, sha256, meta, created_at FROM media WHERE ${where.join(' AND ')} ORDER BY kind, path`).all(...params);
  let items = rows.map((x) => ({ ...x, meta: JSON.parse(x.meta || '{}') }));
  items = items.map((x) => ({ ...x, asset: matchAsset(db, project.id, x) }));
  if (group) items = items.filter((x) => x.meta.group === group);
  if (q) {
    const s = String(q).toLowerCase();
    items = items.filter((x) => (x.meta.name || '').toLowerCase().includes(s) || x.path.toLowerCase().includes(s));
  }
  const hasPaging = req.query.page !== undefined || req.query.limit !== undefined;
  const limit = parsePagingInt(req.query.limit, 50, 500);
  const page = parsePagingInt(req.query.page, 1, Number.MAX_SAFE_INTEGER);
  const slice = hasPaging ? items.slice((page - 1) * limit, page * limit) : items;
  return { items: slice, total: items.length, page, limit, paginated: hasPaging, has_more: hasPaging ? page * limit < items.length : false };
}));

// 读取项目内素材文件（防目录穿越）
r.get('/file', (req, res) => {
  const project = req.project;
  if (!project) return res.status(400).json({ success: false, errors: [{ field: '', message: '缺少项目' }] });
  const rel = String(req.query.path || '');
  const abs = path.resolve(project.path, rel);
  const root = path.resolve(project.path);
  if (!abs.startsWith(root + path.sep)) return res.status(400).json({ success: false, errors: [{ field: 'path', message: '非法路径' }] });
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return res.status(404).json({ success: false, errors: [{ field: 'path', message: '文件不存在' }] });
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.sendFile(abs);
});

// 序列帧：返回当前帧目录的全部帧 + 同 strips 下的其它动作（供前端播放 / 动作切换）
r.get('/frames', (req, res) => {
  const project = req.project;
  if (!project) return res.status(400).json({ success: false, errors: [{ field: '', message: '缺少项目' }] });
  const rel = String(req.query.path || '');
  const abs = path.resolve(project.path, rel);
  const root = path.resolve(project.path);
  if (!abs.startsWith(root + path.sep)) return res.status(400).json({ success: false, errors: [{ field: 'path', message: '非法路径' }] });
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return res.status(404).json({ success: false, errors: [{ field: 'path', message: '文件不存在' }] });
  const relOf = (p) => path.relative(project.path, p).replace(/\\/g, '/');
  const framesIn = (d) => fs.readdirSync(d).filter((f) => /\.png$/i.test(f))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .map((f) => relOf(path.join(d, f)));
  const actionDir = path.dirname(abs);       // .../strips/<action>
  const stripsDir = path.dirname(actionDir); // .../strips
  const actions = [];
  if (fs.existsSync(stripsDir) && fs.statSync(stripsDir).isDirectory()) {
    for (const name of fs.readdirSync(stripsDir).sort()) {
      const d = path.join(stripsDir, name);
      if (!fs.statSync(d).isDirectory()) continue;
      const frames = framesIn(d);
      if (frames.length) actions.push({ action: name, frames });
    }
  }
  res.json({
    success: true,
    data: {
      path: relOf(abs),
      dir: relOf(actionDir),
      default_action: path.basename(actionDir),
      frames: framesIn(actionDir),
      actions,
    },
  });
});

r.post('/index', (req, res) => withProject(req, res, (project, db) => indexMedia(project, db)));

// P1-5：图片解析链 manifest（图鉴 / 八面图覆盖报告）
r.get('/image-manifest', (req, res) => withProject(req, res, (project, db) => {
  const manifest = buildImageManifest(project.path);
  // 统计覆盖情况
  const codexCount = manifest.codex_monster.size;
  const eightFaceCount = manifest.eightface_monster.size;
  const mergedCount = new Set([...manifest.codex_monster.keys(), ...manifest.eightface_monster.keys()]).size;
  return {
    codex_monster: codexCount,
    eightface_monster: eightFaceCount,
    merged_coverage: mergedCount,
    kind_to_orig_id: manifest.kind_to_orig_id.size,
    orig_id_to_kind: manifest.orig_id_to_kind.size,
    unmapped_count: Math.max(0, 410 - manifest.orig_id_to_kind.size),
  };
}));

export default r;
