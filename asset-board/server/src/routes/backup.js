// backup.js — 本地快照 / 恢复 / JSON 导出 / JSON 导入
// CN-R2 / CN-R5 收敛：restore 与 import-json 两个写入口接入 BS writeLock 串行保护，
// restore 另加写前快照（整表覆盖不可逆，无备份即无回滚路径）。不改 core/backup.js / saves.js。
import express from 'express';
import { withProject, badRequest, resolveProject } from './_ctx.js';
import { getDb } from '../core/db.js';
import { snapshot, listBackups, restoreBackup, exportProjectData, importProjectData } from '../core/backup.js';
import { acquireWriteLock, releaseWriteLock, conflictPayload } from '../core/writeLock.js';

const r = express.Router();

r.post('/', (req, res) => withProject(req, res, (project, db) => snapshot(project, db, (req.body && req.body.reason) || 'manual')));
r.get('/', (req, res) => withProject(req, res, (project) => listBackups(project)));
r.get('/export', (req, res) => withProject(req, res, (project, db) => exportProjectData(project, db)));

// 恢复快照：写前快照 + 串行写锁（覆盖当前库，不可逆）
r.post('/restore', (req, res) => {
  const { project, error, projects } = resolveProject(req);
  if (!project) return res.status(400).json({ success: false, errors: [{ field: 'project', message: error }], projects: projects || [] });
  const name = req.body && req.body.name;
  if (!name) return badRequest(res, [{ field: 'name', message: 'name 必填' }]);
  const db = getDb(project);
  let lock;
  try {
    lock = acquireWriteLock(project, 'backup:restore', { owner: 'POST /api/backups/restore', ttlMs: 5 * 60 * 1000 });
  } catch (e) {
    if (e && e.status === 409) return res.status(409).json(conflictPayload(e));
    return res.status(500).json({ success: false, errors: [{ field: '', message: String((e && e.message) || e) }] });
  }
  try {
    const snap = snapshot(project, db, 'pre-restore');
    const result = restoreBackup(project, name);
    res.json({ success: true, data: { ...result, backup: snap.name } });
  } catch (e) {
    res.status(500).json({ success: false, errors: [{ field: '', message: String((e && e.message) || e) }] });
  } finally {
    releaseWriteLock(lock);
  }
});

// JSON 导入（整表覆盖）：串行写锁（导入内部已自带写前快照）
r.post('/import-json', (req, res) => {
  const { project, error, projects } = resolveProject(req);
  if (!project) return res.status(400).json({ success: false, errors: [{ field: 'project', message: error }], projects: projects || [] });
  const db = getDb(project);
  let lock;
  try {
    lock = acquireWriteLock(project, 'backup:import-json', { owner: 'POST /api/backups/import-json', ttlMs: 5 * 60 * 1000 });
  } catch (e) {
    if (e && e.status === 409) return res.status(409).json(conflictPayload(e));
    return res.status(500).json({ success: false, errors: [{ field: '', message: String((e && e.message) || e) }] });
  }
  try {
    const { payload, confirm } = req.body || {};
    const stats = importProjectData(project, db, payload, { confirm });
    res.json({ success: true, data: stats });
  } catch (e) {
    // 保留既有语义：confirm/schema 等校验错误仍 400，其余 500
    const msg = String((e && e.message) || e);
    if (/confirm|schema_version|覆盖|需/.test(msg)) return badRequest(res, [{ field: '', message: msg }]);
    return res.status(500).json({ success: false, errors: [{ field: '', message: msg }] });
  } finally {
    releaseWriteLock(lock);
  }
});

export default r;
