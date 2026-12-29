// validate.js — 校验中心：问题列表 + 缺口视图
import express from 'express';
import { withProject } from './_ctx.js';
import { validateProject, getGaps } from '../core/crossValidators.js';

const r = express.Router();

r.get('/', (req, res) => withProject(req, res, (project, db) => {
  const { category, severity, code } = req.query;
  const { issues, summary } = validateProject(project, db, { category });
  const filtered = issues.filter((i) => (!severity || i.severity === severity) && (!code || i.code === code));
  const hasPaging = req.query.page !== undefined || req.query.limit !== undefined;
  const limit = Math.min(Number(req.query.limit || 200), 1000);
  const page = Math.max(Number(req.query.page || 1), 1);
  const slice = hasPaging ? filtered.slice((page - 1) * limit, page * limit) : filtered;
  return { issues: slice, summary, total: filtered.length, page, limit, paginated: hasPaging, has_more: hasPaging ? page * limit < filtered.length : false };
}));

r.get('/gaps', (req, res) => withProject(req, res, (project, db) => getGaps(project, db)));

export default r;
