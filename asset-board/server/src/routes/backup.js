// backup.js — 本地快照 / 恢复 / JSON 导出 / JSON 导入
import express from 'express';
import { withProject, badRequest } from './_ctx.js';
import { snapshot, listBackups, restoreBackup, exportProjectData, importProjectData } from '../core/backup.js';

const r = express.Router();

r.post('/', (req, res) => withProject(req, res, (project, db) => snapshot(project, db, (req.body && req.body.reason) || 'manual')));
r.get('/', (req, res) => withProject(req, res, (project) => listBackups(project)));
r.post('/restore', (req, res) => withProject(req, res, (project) => {
  const name = req.body && req.body.name;
  if (!name) return badRequest(res, [{ field: 'name', message: 'name 必填' }]);
  return restoreBackup(project, name);
}));
r.get('/export', (req, res) => withProject(req, res, (project, db) => exportProjectData(project, db)));
r.post('/import-json', (req, res) => withProject(req, res, (project, db) => {
  const { payload, confirm } = req.body || {};
  try {
    return importProjectData(project, db, payload, { confirm });
  } catch (e) {
    return badRequest(res, [{ field: '', message: String(e.message || e) }]);
  }
}));

export default r;
