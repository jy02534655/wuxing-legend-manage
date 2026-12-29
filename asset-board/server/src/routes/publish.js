// publish.js — 发布回写：diff / publish / jobs / rollback（模块 C）
import express from 'express';
import { withProject, badRequest, findProject } from './_ctx.js';
import { getDb } from '../core/db.js';
import { computePublishDiff, publish, listPublishJobs, rollbackPublish } from '../core/publisher.js';
import { runRegression } from '../core/regression.js';

const r = express.Router();

function parseScope(req) {
  const src = req.method === 'GET' ? req.query : (req.body || {});
  let assetIds = src.asset_ids;
  if (typeof assetIds === 'string') {
    try { assetIds = JSON.parse(assetIds); } catch { assetIds = assetIds.split(',').filter(Boolean); }
  }
  return {
    asset_ids: Array.isArray(assetIds) ? assetIds : undefined,
    category: src.category || undefined,
    // 源文件里已被删掉的条目：默认不写回，显式确认才写回（AB-008）
    allow_restore: src.allow_restore === true || src.allow_restore === 'true' || src.allow_restore === '1',
    // 发布范围开关：界面与脚本都可以只发布某一类内容
    include_prob: src.include_prob === false || src.include_prob === 'false' || src.include_prob === '0' ? false : undefined,
    include_config: src.include_config === false || src.include_config === 'false' || src.include_config === '0' ? false : undefined,
  };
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
  // §6.7 发布后回归钩子：异步启动，不阻塞发布响应；结果写 publish_job.verify_*
  const jobId = out.job_id;
  setImmediate(() => {
    runRegression(project, db, jobId).catch((e) => {
      try { db.prepare('UPDATE publish_job SET verify_status=?, verify_report=? WHERE id=?').run('failed', JSON.stringify({ reason: String((e && e.message) || e) }), jobId); } catch { /* noop */ }
    });
  });
  return forDisplay(out);
}));

// 手动重跑回归（失败后修好环境 / 场景选择后复验）
r.post('/:id/verify', async (req, res) => {
  try {
    const project = findProject(req);
    if (!project) return res.status(400).json({ success: false, errors: [{ field: 'project', message: '尚未登记项目' }] });
    const db = getDb(project);
    const out = await runRegression(project, db, req.params.id, { scenarios: Array.isArray(req.body && req.body.scenarios) ? req.body.scenarios : undefined });
    res.json({ success: true, data: out });
  } catch (e) {
    res.status(400).json({ success: false, errors: [{ field: '', message: String((e && e.message) || e) }] });
  }
});

r.post('/:id/rollback', (req, res) => withProject(req, res, (project, db) => {
  try { return rollbackPublish(project, db, req.params.id); } catch (e) { return badRequest(res, [{ field: '', message: String(e.message || e) }]); }
}));

export default r;
