// publish.js — 发布回写：diff / publish / jobs / rollback（模块 C）
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { withProject, badRequest, findProject, resolveProject } from './_ctx.js';
import { getDb } from '../core/db.js';
import { computePublishDiff, publish, listPublishJobs, rollbackPublish, getCachedFileProbe } from '../core/publisher.js';
import { runRegression } from '../core/regression.js';
// AB-PLAN-32（N-1）：复用格式指纹口径（缩进 / 换行 / 尾换行 / BOM），只读探测，不改 publisher.js
import { detectFingerprint, describeFingerprint } from '../core/formatFingerprint.js';

const r = express.Router();

// 指纹探测上限：超过视为过大，不读入内存（返回 null + 原因，不抛错）
const FINGERPRINT_MAX_BYTES = 64 * 1024 * 1024;

/**
 * 只读探测单个源文件的真实格式指纹（AB-REQ-36 / A138）。
 * 口径与 core/formatFingerprint.js（docs/文件权威源归属.md §3）一致；不写盘、不伪造、绝不抛错：
 * 文件不存在 / 非普通文件 / 空文件 / 二进制（含 NUL）/ 非 UTF-8 / 越出项目目录 / 过大 → fingerprint=null + 原因。
 * @returns {{exists: boolean, fingerprint: object|null, fingerprint_desc: string|null, fingerprint_reason: string|null}}
 */
export function probeFileFingerprint(projectPath, relPath) {
  const none = (reason, exists = false) => ({ exists, fingerprint: null, fingerprint_desc: null, fingerprint_reason: reason });
  try {
    const rel = String(relPath || '');
    if (!rel) return none('缺少源文件相对路径');
    const root = path.resolve(String(projectPath || ''));
    const abs = path.resolve(root, rel);
    if (abs !== root && !abs.startsWith(root + path.sep)) return none('路径越出项目目录，拒绝探测：' + rel);
    let st;
    try { st = fs.statSync(abs); } catch (e) {
      const code = e && e.code;
      return none(code === 'ENOENT' ? '源文件不存在：' + rel : '源文件不可读（' + (code || (e && e.message) || e) + '）：' + rel);
    }
    if (!st.isFile()) return none('源路径不是普通文件：' + rel, true);
    if (st.size === 0) return none('源文件为空（0 字节），无法探测格式指纹：' + rel, true);
    if (st.size > FINGERPRINT_MAX_BYTES) return none('源文件过大（' + st.size + ' 字节 > ' + FINGERPRINT_MAX_BYTES + '），跳过指纹探测：' + rel, true);
    const buf = fs.readFileSync(abs);
    const nul = buf.indexOf(0);
    if (nul >= 0) return none('非文本文件（第 ' + nul + ' 字节为 NUL，二进制），跳过指纹探测：' + rel, true);
    const text = buf.toString('utf8');
    if (!Buffer.from(text, 'utf8').equals(buf)) return none('非 UTF-8 文本文件，跳过指纹探测：' + rel, true);
    const fp = detectFingerprint(text);
    return { exists: true, fingerprint: fp, fingerprint_desc: describeFingerprint(fp), fingerprint_reason: null };
  } catch (e) {
    return none('探测失败：' + String((e && e.message) || e));
  }
}

// 单文件展示对象：path + 真实指纹（或 null + 原因）+ 去掉 data 的 changes
// AB-057：优先复用 diff 阶段已读源文件内容算出的指纹（文件 mtime/size 一致才复用），否则回退实时探测
function fileDisplay(f, project) {
  const probe = getCachedFileProbe(project && project.path, f && f.path) || probeFileFingerprint(project && project.path, f && f.path);
  return {
    path: f.path,
    fingerprint: probe.fingerprint,
    fingerprint_desc: probe.fingerprint_desc,
    fingerprint_reason: probe.fingerprint_reason,
    changes: (f.changes || []).map(({ data, ...rest }) => rest),
  };
}

// AB-057：blocked 汇总（全局 diff 默认按分类聚合，控制响应体积 ≤200KB）；分类/资产 scope 保留完整明细
function parseBlockedInt(raw, fallback, max) {
  if (raw === undefined || raw === null) return fallback;
  const s = Array.isArray(raw) ? String(raw[raw.length - 1]) : String(raw);
  if (s.trim() === '') return fallback;
  const n = Number(s.trim());
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(max, Math.floor(n)));
}

function summarizeBlocked(blocked) {
  const map = new Map();
  for (const b of blocked) {
    const cat = String((b && b.category) || 'unknown');
    if (!map.has(cat)) map.set(cat, { category: cat, count: 0, reasons: [], items: [] });
    const g = map.get(cat);
    g.count += 1;
    const reason = String((b && b.reason) || '只读分类，不参与发布写回');
    if (!g.reasons.includes(reason)) g.reasons.push(reason);
    if (g.items.length < 3) g.items.push({ asset_id: b.asset_id, biz_key: b.biz_key, name: b.name });
  }
  return [...map.values()]
    .sort((a, b) => b.count - a.count || a.category.localeCompare(b.category))
    .map((g) => ({ category: g.category, count: g.count, reason: g.reasons[0] || '', reasons: g.reasons, items: g.items }));
}

// 当前 scope 在台账里登记的源文件（去重、排序）：只读端点用，不调 computePublishDiff（源文件缺失也不 500）
function scopeSourcePaths(project, db, scope) {
  let rows = db.prepare('SELECT id, category, source_path FROM asset WHERE project_id = ?').all(project.id);
  if (scope.asset_ids && scope.asset_ids.length) { const set = new Set(scope.asset_ids); rows = rows.filter((x) => set.has(x.id)); }
  if (scope.category) rows = rows.filter((x) => x.category === scope.category);
  const paths = [];
  for (const x of rows) { if (x.source_path && !paths.includes(x.source_path)) paths.push(x.source_path); }
  return paths.sort();
}

function parseScope(req) {
  const src = req.method === 'GET' ? req.query : (req.body || {});
  let assetIds = src.asset_ids;
  if (typeof assetIds === 'string') {
    try { assetIds = JSON.parse(assetIds); } catch { assetIds = assetIds.split(',').filter(Boolean); }
  }
  const scope = {
    asset_ids: Array.isArray(assetIds) ? assetIds : undefined,
    category: src.category || undefined,
    // 源文件里已被删掉的条目：默认不写回，显式确认才写回（AB-008）
    allow_restore: src.allow_restore === true || src.allow_restore === 'true' || src.allow_restore === '1',
    // 发布范围开关：界面与脚本都可以只发布某一类内容
    include_prob: src.include_prob === false || src.include_prob === 'false' || src.include_prob === '0' ? false : undefined,
    include_config: src.include_config === false || src.include_config === 'false' || src.include_config === '0' ? false : undefined,
  };
  // AB-057：非枚举附带 query（供 forDisplay 识别 blocked_detail/page/limit），不影响 scope 签名与既有结构
  try { Object.defineProperty(scope, '__query', { value: req.query || {}, configurable: true, enumerable: false }); } catch { /* noop */ }
  return scope;
}

// diff 展示不返回整份 data（内部发布才用）；files[] 逐文件带源文件真实格式指纹（只读探测，异常 → null + 原因）
// AB-057：全局 diff 的 blocked 默认按分类汇总（控制响应 ≤200KB）；分类/资产 scope 与 publish 返回保留完整明细
function forDisplay(d, project) {
  const files = Array.isArray(d && d.files) ? d.files : [];
  const rawBlocked = Array.isArray(d && d.blocked) ? d.blocked : [];
  const isDiff = !!(d && d.__isDiff);
  const scope = d && d.__scope;
  const query = (d && d.__query) || {};
  const scoped = !isDiff || !!(scope && ((scope.asset_ids && scope.asset_ids.length) || scope.category));
  const mode = String(query.blocked_detail || query.blocked_mode || '').toLowerCase();
  let blocked;
  const extra = { blocked_total: rawBlocked.length };
  if (scoped || rawBlocked.length <= 50) {
    blocked = rawBlocked;
    extra.blocked_detail = 'full';
  } else if (mode === 'full' || mode === 'paged' || query.blocked_page !== undefined || query.blocked_limit !== undefined) {
    const limit = parseBlockedInt(query.blocked_limit, 100, 500);
    const page = parseBlockedInt(query.blocked_page, 1, Number.MAX_SAFE_INTEGER);
    blocked = rawBlocked.slice((page - 1) * limit, page * limit);
    extra.blocked_detail = 'paged';
    extra.blocked_page = page;
    extra.blocked_limit = limit;
    extra.blocked_has_more = page * limit < rawBlocked.length;
  } else {
    blocked = summarizeBlocked(rawBlocked);
    extra.blocked_detail = 'summary';
    extra.blocked_categories = blocked.length;
  }
  return { ...d, files: files.map((f) => fileDisplay(f, project)), blocked, ...extra };
}

r.post('/diff', (req, res) => withProject(req, res, (project, db) => {
  const first = computePublishDiff(project, db, parseScope(req));
  res.setHeader('X-Diff-Cache', first.__cacheHit ? 'hit' : 'miss');
  return forDisplay(computePublishDiff(project, db, parseScope(req)), project);
}));
r.get('/diff', (req, res) => withProject(req, res, (project, db) => {
  const first = computePublishDiff(project, db, parseScope(req));
  res.setHeader('X-Diff-Cache', first.__cacheHit ? 'hit' : 'miss');
  return forDisplay(computePublishDiff(project, db, parseScope(req)), project);
}));

// 只读：按当前 scope（asset_ids / category）列出台账登记的源文件真实格式指纹；
// 不写盘、不触发 diff 写回路径；文件不存在 / 非文本 → fingerprint=null + fingerprint_reason（不 500、不伪造）
r.get('/fingerprints', (req, res) => withProject(req, res, (project, db) => {
  const scope = parseScope(req);
  const files = scopeSourcePaths(project, db, scope).map((p) => {
    const probe = probeFileFingerprint(project.path, p);
    return { path: p, exists: probe.exists, fingerprint: probe.fingerprint, fingerprint_desc: probe.fingerprint_desc, fingerprint_reason: probe.fingerprint_reason };
  });
  return { files, total: files.length, unavailable: files.filter((f) => !f.fingerprint).length };
}));

r.get('/jobs', (req, res) => withProject(req, res, (project, db) => listPublishJobs(project, db)));

// AH-1（AB-PLAN-52 / A158）：侧边栏「待发布」徽标的轻量只读计数端点。
// 默认 O(1) 级 SQLite COUNT(*) WHERE status='draft'（不跑 diff、不读源文件、不写盘、不建 publish_job）；
// exact=1 时复用 computePublishDiff + parseScope，与 GET/POST /api/publish/diff 同口径给出精确待发布变更数。
// 异常安全：项目缺失 / 查询或 diff 报错一律返回 200 + 0 + reason，绝不 500、绝不拖慢发布页。
r.get('/pending-count', (req, res) => {
  const zero = (reason) => ({
    draft_count: 0, pending_count: 0, updated_at: null, exact: false,
    checked_at: new Date().toISOString(), degraded: true, reason,
  });
  try {
    const { project, error } = resolveProject(req);
    if (!project) return res.json({ success: true, data: zero(error || '尚未登记项目') });
    const db = getDb(project);
    const row = db.prepare("SELECT COUNT(*) c, MAX(updated_at) updated_at FROM asset WHERE project_id = ? AND status = 'draft'").get(project.id);
    const draftCount = Number(row && row.c) || 0;
    const exact = req.query.exact === '1' || req.query.exact === 'true';
    const data = {
      draft_count: draftCount,
      pending_count: draftCount,
      updated_at: (row && row.updated_at) || null,
      exact,
      checked_at: new Date().toISOString(),
    };
    if (exact) {
      const diff = computePublishDiff(project, db, parseScope(req));
      const files = Array.isArray(diff && diff.files) ? diff.files : [];
      const blocked = Array.isArray(diff && diff.blocked) ? diff.blocked : [];
      data.pending_count = Number(diff && diff.total_changes) || 0;
      data.diff_files = files.length;
      data.diff_changes = data.pending_count;
      data.blocked_count = blocked.length;
    }
    return res.json({ success: true, data });
  } catch (e) {
    return res.json({ success: true, data: zero('待发布计数计算失败：' + String((e && e.message) || e)) });
  }
});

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
  return forDisplay(out, project);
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
  // AB-063（CG）：按 BA 交接 §4.2 透传 body.force（显式确认才覆盖外部漂移）；
  // 冲突异常（err.status/err.code，如 rollback_conflict）交由 withProject 映射 409 并透出 conflicts/external_backup_dir；
  // 其余错误保持原有 400 + 可读信息，不吞掉。
  const raw = req.body && req.body.force;
  const force = raw === true || raw === 'true' || raw === 1 || raw === '1';
  try { return rollbackPublish(project, db, req.params.id, { force }); } catch (e) {
    const status = Number(e && e.status);
    if (Number.isInteger(status) && status >= 400 && status <= 599) throw e;
    return badRequest(res, [{ field: '', message: String(e.message || e) }]);
  }
}));

export default r;
