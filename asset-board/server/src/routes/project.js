// project.js — 项目登记（一项目一库）+ 导入触发
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { regAll, regGet, regRun, getDb, newId, nowIso } from '../core/db.js';
import { withProject, badRequest } from './_ctx.js';
import { importSources, listSources } from '../core/importers/index.js';
import { indexMedia } from '../core/mediaIndex.js';
import { snapshot } from '../core/backup.js';
import { preflight } from '../core/ownershipGuard.js';
import {
  acquireWriteLock, acquireWriteLockAsync, releaseWriteLock,
  idempotencyKeyOf, beginIdempotent, completeIdempotent, abortIdempotent, conflictPayload,
} from '../core/writeLock.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const r = express.Router();

// 与 routes/import.js 同口径的归属文档与锁目录（可用环境变量覆盖，测试隔离）
const IMPORT_DOC_PATH = process.env.ASSETBOARD_DOC_PATH
  || path.resolve(__dirname, '../../../../docs/文件权威源归属.md');
const IMPORT_LOCKS_DIR = process.env.ASSETBOARD_LOCKS_DIR
  || path.resolve(__dirname, '../../../../.dev-board/locks');

r.get('/', (req, res) => {
  const list = regAll('SELECT * FROM project ORDER BY created_at').map((p) => {
    let assets = 0;
    try { assets = getDb(p).prepare('SELECT COUNT(*) c FROM asset WHERE project_id = ?').get(p.id).c; } catch { /* noop */ }
    return { ...p, asset_count: assets };
  });
  res.json({ success: true, data: list });
});

r.post('/', (req, res) => {
  const { name, path: p } = req.body || {};
  if (!name || !p) return badRequest(res, [{ field: 'name', message: 'name 与 path 必填' }]);
  const abs = path.resolve(String(p));
  if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) return badRequest(res, [{ field: 'path', message: `目录不存在：${abs}` }]);
  const dup = regGet('SELECT id FROM project WHERE path = ?', [abs]);
  if (dup) return res.status(409).json({ success: false, errors: [{ field: 'path', message: '该项目已登记' }], data: dup });
  const id = newId('proj_');
  regRun('INSERT INTO project (id,name,path,created_at,client_request_id) VALUES (?,?,?,?,?)', [id, String(name), abs, nowIso(), req.body.client_request_id || null]);
  getDb({ id, path: abs });
  res.json({ success: true, data: regGet('SELECT * FROM project WHERE id = ?', [id]) });
});

r.delete('/:id', (req, res) => {
  const p = regGet('SELECT * FROM project WHERE id = ?', [req.params.id]);
  if (!p) return res.status(404).json({ success: false, errors: [{ field: 'id', message: '项目不存在' }] });
  regRun('DELETE FROM project WHERE id = ?', [req.params.id]);
  res.json({ success: true, data: { deleted: req.params.id } });
});

r.get('/:id/import-sources', (req, res) => {
  const p = regGet('SELECT * FROM project WHERE id = ?', [req.params.id]);
  if (!p) return res.status(404).json({ success: false, errors: [{ field: 'id', message: '项目不存在' }] });
  res.json({ success: true, data: listSources(p.path) });
});

// CN-R2 收敛：旧导入入口内部转发到合规流程，复用 strict preflight、BS writeLock、幂等键与
// 显式项目约定（路径 :id 已显式指定项目）。不再绕过 preflight/写锁/项目隔离。
// 与 routes/import.js 的 POST /api/import 行为对齐：不改 routes/import.js / core/writeLock.js。
r.post('/:id/import', async (req, res) => {
  const p = regGet('SELECT * FROM project WHERE id = ?', [req.params.id]);
  if (!p) return res.status(404).json({ success: false, errors: [{ field: 'id', message: '项目不存在' }] });
  const db = getDb(p);
  const strict = String(req.query.strict || '') === '1';
  const wantWait = String(req.query.lock_mode || '').toLowerCase() === 'wait' || req.query.wait === '1';
  let lock = null;
  let idem = null;
  let idemDone = false;
  try {
    try {
      lock = wantWait
        ? await acquireWriteLockAsync(p, 'import', {
          owner: 'POST /api/projects/:id/import', ttlMs: 10 * 60 * 1000,
          timeoutMs: Number(req.query.lock_timeout_ms) || 10000,
        })
        : acquireWriteLock(p, 'import', { owner: 'POST /api/projects/:id/import', ttlMs: 10 * 60 * 1000 });
    } catch (e) {
      if (e && e.status === 409) return res.status(409).json(conflictPayload(e));
      throw e;
    }
    const idemKey = idempotencyKeyOf(req);
    if (idemKey) {
      const payload = {
        strict,
        categories: req.body && Array.isArray(req.body.categories) ? [...req.body.categories] : null,
      };
      try { idem = beginIdempotent(p, 'import', idemKey, payload); }
      catch (e) {
        if (e && e.status === 409) return res.status(409).json(conflictPayload(e));
        throw e;
      }
      if (idem.replay) return res.json({ success: true, data: { ...idem.result, idempotent_replay: true } });
    }
    if (strict) {
      const report = await preflight({ projectPath: p.path, docPath: IMPORT_DOC_PATH, locksDir: IMPORT_LOCKS_DIR });
      if (report.conflicts.length) {
        return res.status(409).json({
          success: false,
          errors: report.conflicts.map((c) => ({ field: c.type, message: c.suggestion, paths: c.paths })),
          data: { conflicts: report.conflicts, ownership: report.ownership },
        });
      }
    }
    const snap = snapshot(p, db, 'pre-import');
    const stats = importSources(p, db, { categories: req.body && req.body.categories });
    const media = indexMedia(p, db);
    const data = { ...stats, media, backup: snap.name };
    if (idem) { completeIdempotent(idem, data); idemDone = true; }
    res.json({ success: true, data });
  } catch (e) {
    res.status(500).json({ success: false, errors: [{ field: '', message: String((e && e.message) || e) }] });
  } finally {
    if (idem && !idemDone) abortIdempotent(idem);
    if (lock) releaseWriteLock(lock);
  }
});

// 变更日志的实体取值：与后端实际写入值一致，前端据此渲染筛选项（AB-014）
r.get('/:id/change-log/entities', (req, res) => {
  const p = regGet('SELECT id FROM project WHERE id = ?', [req.params.id]);
  if (!p) return res.status(404).json({ success: false, errors: [{ field: 'id', message: '项目不存在' }] });
  const db = getDb(p);
  const rows = db.prepare('SELECT entity, COUNT(*) c FROM change_log WHERE project_id = ? GROUP BY entity ORDER BY c DESC, entity').all(p.id);
  res.json({ success: true, data: rows.map((x) => ({ entity: x.entity, count: x.c })) });
});

r.get('/:id/change-log', (req, res) => {
  const p = regGet('SELECT * FROM project WHERE id = ?', [req.params.id]);
  if (!p) return res.status(404).json({ success: false, errors: [{ field: 'id', message: '项目不存在' }] });
  const db = getDb(p);
  const limit = Math.min(Number(req.query.limit || 100), 1000);
  const rows = db.prepare('SELECT * FROM change_log WHERE project_id = ? ORDER BY created_at DESC LIMIT ?').all(p.id, limit);
  res.json({ success: true, data: rows.map((x) => ({ ...x, changes: JSON.parse(x.changes || '{}') })) });
});

export default r;
