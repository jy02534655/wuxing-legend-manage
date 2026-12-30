// import.js — 导入源清单与导入执行（文件 → 库）
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withProject, resolveProject } from './_ctx.js';
import { getDb } from '../core/db.js';
import { importSources, listSources, importStatus } from '../core/importers/index.js';
import { indexMedia } from '../core/mediaIndex.js';
import { snapshot } from '../core/backup.js';
import { preflight } from '../core/ownershipGuard.js';
import {
  acquireWriteLock, acquireWriteLockAsync, releaseWriteLock,
  idempotencyKeyOf, beginIdempotent, completeIdempotent, abortIdempotent, conflictPayload,
} from '../core/writeLock.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const r = express.Router();

// 归属文档与锁目录：默认相对本仓库（管理台根）解析，可用环境变量覆盖（测试隔离）
const DOC_PATH = process.env.ASSETBOARD_DOC_PATH
  || path.resolve(__dirname, '../../../../docs/文件权威源归属.md');
const LOCKS_DIR = process.env.ASSETBOARD_LOCKS_DIR
  || path.resolve(__dirname, '../../../../.dev-board/locks');

r.get('/sources', (req, res) => withProject(req, res, (project) => listSources(project.path)));

// AB-025：库覆盖状态（缺失分类检测，供页面提示 / 一键导入）
r.get('/status', (req, res) => withProject(req, res, (project, db) => importStatus(project, db)));

// AB-PLAN-36 / A142：导入前安全体检（只读）—— 归属/指纹/锁/写路径冲突预检
r.get('/preflight', async (req, res) => {
  const { project, error, projects } = resolveProject(req);
  if (!project) {
    return res.status(400).json({ success: false, errors: [{ field: 'project', message: error }], projects: projects || [] });
  }
  try {
    const report = await preflight({ projectPath: project.path, docPath: DOC_PATH, locksDir: LOCKS_DIR });
    res.json({ success: true, data: report });
  } catch (e) {
    res.status(500).json({ success: false, errors: [{ field: '', message: String((e && e.message) || e) }] });
  }
});

// 导入执行。strict=1 时先做安全体检，命中双写/锁冲突/未登记归属/指纹不符 → 409 + 路径与建议，不执行导入。
// 默认非 strict 保持既有导入与 snapshot() 备份行为（不破坏 E/K/L/H 测试）。
// AB-PLAN-87：进程内 import 互斥（默认显式 409；?lock_mode=wait 可排队）+ 幂等键防重复提交（同键重放首次结果）。
r.post('/', async (req, res) => {
  const { project, error, projects } = resolveProject(req);
  if (!project) {
    return res.status(400).json({ success: false, errors: [{ field: 'project', message: error }], projects: projects || [] });
  }
  const db = getDb(project);
  const strict = String(req.query.strict || '') === '1';
  const wantWait = String(req.query.lock_mode || '').toLowerCase() === 'wait' || req.query.wait === '1';
  let lock = null;
  let idem = null;
  let idemDone = false;
  try {
    try {
      lock = wantWait
        ? await acquireWriteLockAsync(project, 'import', {
          owner: 'POST /api/import', ttlMs: 10 * 60 * 1000,
          timeoutMs: Number(req.query.lock_timeout_ms) || 10000,
        })
        : acquireWriteLock(project, 'import', { owner: 'POST /api/import', ttlMs: 10 * 60 * 1000 });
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
      try { idem = beginIdempotent(project, 'import', idemKey, payload); }
      catch (e) {
        if (e && e.status === 409) return res.status(409).json(conflictPayload(e));
        throw e;
      }
      if (idem.replay) return res.json({ success: true, data: { ...idem.result, idempotent_replay: true } });
    }
    if (strict) {
      const report = await preflight({ projectPath: project.path, docPath: DOC_PATH, locksDir: LOCKS_DIR });
      if (report.conflicts.length) {
        return res.status(409).json({
          success: false,
          errors: report.conflicts.map((c) => ({ field: c.type, message: c.suggestion, paths: c.paths })),
          data: { conflicts: report.conflicts, ownership: report.ownership },
        });
      }
    }
    const snap = snapshot(project, db, 'pre-import');
    const stats = importSources(project, db, { categories: req.body && req.body.categories });
    const media = indexMedia(project, db);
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

export default r;
