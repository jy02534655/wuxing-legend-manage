// publish.js — 发布回写：diff / publish / jobs / rollback（模块 C）
import express from 'express';
import { withProject, badRequest } from './_ctx.js';
import { computePublishDiff, publish, listPublishJobs, rollbackPublish } from '../core/publisher.js';

const r = express.Router();

function parseScope(req) {
  const src = req.method === 'GET' ? req.query : (req.body || {});
  let assetIds = src.asset_ids;
  if (typeof assetIds === 'string') {
    try { assetIds = JSON.parse(assetIds); } catch { assetIds = assetIds.split(',').filter(Boolean); }
  }
  return { asset_ids: Array.isArray(assetIds) ? assetIds : undefined, category: src.category || undefined };
}

// diff 展示不返回整份 data（内部发布才用）
function forDisplay(d) {
  return { ...d, files: d.files.map((f) => ({ path: f.path, changes: f.changes.map(({ data, ...rest }) => rest) })) };
}

r.post('/diff', (req, res) => withProject(req, res, (project, db) => forDisplay(computePublishDiff(project, db, parseScope(req)))));
r.get('/diff', (req, res) => withProject(req, res, (project, db) => forDisplay(computePublishDiff(project, db, parseScope(req)))));

r.get('/jobs', (req, res) => withProject(req, res, (project, db) => listPublishJobs(project, db)));

r.post('/', (req, res) => withProject(req, res, (project, db) => {
  const scope = parseScope(req);
  const out = publish(project, db, scope);
  if (!out.job_id && !out.files.length) {
    return { job_id: null, files: [], blocked: out.blocked, stats: out.stats, message: out.blocked.length ? '没有可发布的 JSON 变更（.tres 分类被拒绝）' : '没有需要发布的变更' };
  }
  return forDisplay(out);
}));

r.post('/:id/rollback', (req, res) => withProject(req, res, (project, db) => {
  try { return rollbackPublish(project, db, req.params.id); } catch (e) { return badRequest(res, [{ field: '', message: String(e.message || e) }]); }
}));

export default r;
