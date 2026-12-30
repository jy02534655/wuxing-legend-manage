// import.js — 导入源清单与导入执行（文件 → 库）
import express from 'express';
import { withProject } from './_ctx.js';
import { importSources, listSources, importStatus } from '../core/importers/index.js';
import { indexMedia } from '../core/mediaIndex.js';
import { snapshot } from '../core/backup.js';

const r = express.Router();

r.get('/sources', (req, res) => withProject(req, res, (project) => listSources(project.path)));

// AB-025：库覆盖状态（缺失分类检测，供页面提示 / 一键导入）
r.get('/status', (req, res) => withProject(req, res, (project, db) => importStatus(project, db)));

r.post('/', (req, res) => withProject(req, res, (project, db) => {
  const snap = snapshot(project, db, 'pre-import');
  const stats = importSources(project, db, { categories: req.body && req.body.categories });
  const media = indexMedia(project, db);
  return { ...stats, media, backup: snap.name };
}));

export default r;
