// validate.js — 校验中心：问题列表 + 缺口视图
import express from 'express';
import { withProject } from './_ctx.js';
import { getGaps } from '../core/crossValidators.js';
import { getValidateResult } from '../core/validateCache.js';

const r = express.Router();

// AB-035：统一分页参数解析（与 assets/media 同口径）
function parsePagingInt(raw, fallback, max) {
  if (raw === undefined || raw === null) return fallback;
  const s = Array.isArray(raw) ? String(raw[raw.length - 1]) : String(raw);
  if (s.trim() === '') return fallback;
  const n = Number(s.trim());
  if (!Number.isFinite(n)) return fallback;
  const f = Math.floor(n);
  return Math.max(1, Math.min(max, f));
}

r.get('/', (req, res) => withProject(req, res, (project, db) => {
  const { category, severity, code } = req.query;
  // AB-056：完整校验结果走 validateCache（数据版本 + 源文件 mtime/size + 媒体存在性指纹自动失效），
  // 分页与 severity/code 过滤基于缓存结果进行，不重复全量校验。
  const cached = getValidateResult(project, db, { category });
  res.setHeader('X-Validate-Cache', cached.__cacheHit ? 'hit' : 'miss');
  const { issues, summary } = cached;
  const filtered = issues.filter((i) => (!severity || i.severity === severity) && (!code || i.code === code));
  const hasPaging = req.query.page !== undefined || req.query.limit !== undefined;
  const limit = parsePagingInt(req.query.limit, 50, 500);
  const page = parsePagingInt(req.query.page, 1, Number.MAX_SAFE_INTEGER);
  const slice = hasPaging ? filtered.slice((page - 1) * limit, page * limit) : filtered;
  return { issues: slice, summary, total: filtered.length, page, limit, paginated: hasPaging, has_more: hasPaging ? page * limit < filtered.length : false };
}));

r.get('/gaps', (req, res) => withProject(req, res, (project, db) => getGaps(project, db)));

export default r;
