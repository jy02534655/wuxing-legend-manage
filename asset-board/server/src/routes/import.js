// import.js — 导入源清单与导入执行（文件 → 库）
import express from 'express';
import { withProject } from './_ctx.js';
import { importSources, listSources } from '../core/importers/index.js';
import { indexMedia } from '../core/mediaIndex.js';
import { snapshot } from '../core/backup.js';

const r = express.Router();

r.get('/sources', (req, res) => withProject(req, res, (project) => listSources(project.path)));

r.post('/', (req, res) => withProject(req, res, (project, db) => {
  const snap = snapshot(project, db, 'pre-import');
  const stats = importSources(project, db, { categories: req.body && req.body.categories });
  const media = indexMedia(project, db);
  return { ...stats, media, backup: snap.name };
}));

export default r;
