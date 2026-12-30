// core/domain.js — 领域视图缓存 + 预览存在性探测缓存 + 失效钩子（AB-PLAN-73 / AB-055 / AB-061）
//
// 背景：reports/性能基线与优化方案-2026-12-30.md §4.5 / §7 P0-2
//   - /api/domain/items 每次请求对 1671 道具逐条 resolvePreview → fs.existsSync 探测预览图（约 1700 次同步 FS/请求），
//     p95 ≈ 0.50–0.60s 超 250ms 预算（AB-055）；
//   - 同族 monsters / sets / maps / npcs 采用同一投影模式。
// 本模块提供两层缓存（不改 routes/domain.js 对外契约与字段口径）：
//   1) 预览存在性探测缓存（previewExistsCached）：按父目录 readdir 建 Set 索引，并用 stat(mtimeMs+size) 校验，
//      目录变更（媒体重建/导入/外部改盘）自动失效；被 core/preview.js 的 existsRel 使用。
//   2) 领域视图缓存（domainView）：按「项目数据版本」缓存领域索引构建结果（build 回调）；
//      数据版本取 asset（分类范围）行数/MAX(updated_at)/data 总长 + media 行数/MAX(created_at) + asset_relation 行数/MAX(updated_at)，
//      导入/保存草稿/发布/回滚/媒体重建后版本戳变化即自动重建；同时提供显式失效钩子（invalidateDomainCache）：
//        - 导入完成（importSources/indexMedia 后）
//        - 保存草稿（PUT /api/assets/:id 等写库后）
//        - 发布完成（publish job 写回后）
//        - 回滚完成（rollback 后）
//        - 媒体重建（POST /api/media/index 后）
//      说明：本轮按分工不改 C 独占的 routes/domain.js；routes/domain.js 后续接入 domainView 时无需改动字段口径
//      （把现有 buildItemEntries/buildMonsterEntries/… 作为 build 回调传入即可，字段逐条一致，见 tests/perf_index_domain.test.mjs 对拍）。
// 开关：环境变量 ASSETBOARD_DOMAIN_CACHE=off 时两层缓存均旁路（逐条走原始逻辑，用于对拍与排障）。
import fs from 'node:fs';
import path from 'node:path';

const cacheDisabled = () => String(process.env.ASSETBOARD_DOMAIN_CACHE || '').toLowerCase() === 'off';

// ─── 统计（供测试/交接观测命中率；不参与业务口径） ───
const stats = {
  preview: { calls: 0, hits: 0, misses: 0, dirHits: 0, dirScans: 0, byPass: 0, invalidations: 0 },
  domain: { hits: 0, misses: 0, builds: 0, byPass: 0, invalidations: 0 },
  invalidations: [], // 最近失效记录（{ at, reason, projectId, projectPath, views, dirs }）
};
export function resetDomainCacheStats() {
  stats.preview = { calls: 0, hits: 0, misses: 0, dirHits: 0, dirScans: 0, byPass: 0, invalidations: 0 };
  stats.domain = { hits: 0, misses: 0, builds: 0, byPass: 0, invalidations: 0 };
  stats.invalidations.length = 0;
}
export function getDomainCacheStats() {
  return {
    preview: { ...stats.preview },
    domain: { ...stats.domain, views: domainViews.size },
    dirs: dirCache.size,
    invalidations: stats.invalidations.slice(-20),
  };
}

// ─── 1) 预览存在性探测缓存 ───
// absDir -> { mtimeMs, size, names: Set<string>, checkedAt }
const dirCache = new Map();
const MAX_DIR_CACHE = 512;
// 目录 mtime 复检间隔（ms）：窗口内直接复用目录索引（避免逐文件 statSync）；窗口外重新 stat 校验，
// 目录 mtime/size 变化（媒体重建/导入/外部改盘）即重扫；显式 invalidateDomainCache 立即清空。
const DIR_REVALIDATE_MS = Number(process.env.ASSETBOARD_PREVIEW_DIR_TTL_MS || 500);

function listDirCached(absDir) {
  const now = performance.now();
  const hit = dirCache.get(absDir);
  if (hit && (now - hit.checkedAt) < DIR_REVALIDATE_MS) {
    stats.preview.dirHits += 1;
    return hit.names; // 不存在目录缓存为 names:null，同样受 TTL 保护
  }
  if (hit && hit.names === null && (now - hit.checkedAt) < DIR_REVALIDATE_MS) return null;
  let st;
  try { st = fs.statSync(absDir); } catch {
    // 负缓存：目录暂不存在时按 TTL 记忆，避免每次探测都失败 statSync
    dirCache.set(absDir, { mtimeMs: 0, size: 0, names: null, checkedAt: now });
    return null;
  }
  if (!st.isDirectory()) {
    dirCache.set(absDir, { mtimeMs: 0, size: 0, names: null, checkedAt: now });
    return null;
  }
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {
    hit.checkedAt = now;
    stats.preview.dirHits += 1;
    return hit.names;
  }
  let names;
  try { names = fs.readdirSync(absDir); } catch { return null; }
  const entry = { mtimeMs: st.mtimeMs, size: st.size, names: new Set(names), checkedAt: now };
  if (dirCache.size >= MAX_DIR_CACHE && !dirCache.has(absDir)) {
    // 简单淘汰最旧一条（Map 保持插入顺序）
    const first = dirCache.keys().next().value;
    if (first !== undefined) dirCache.delete(first);
  }
  dirCache.set(absDir, entry);
  stats.preview.dirScans += 1;
  return entry.names;
}

/**
 * 预览路径存在性探测（语义等价于 fs.existsSync(path.join(projectPath, rel))，针对预览图片文件）。
 * 以「父目录 readdir 索引 + 目录 mtimeMs/size 校验（500ms 复检窗口）」替代逐文件 existsSync：
 *   - 命中：O(1) Set.has（窗口内零 stat；窗口外每目录最多一次 stat 校验）；
 *   - 目录新增/删除文件（媒体重建、导入、外部改盘）→ 目录 mtime/size 变化 → 自动重扫；
 *   - 显式失效：invalidateDomainCache({ projectPath }) / invalidateAfterMediaRebuild(project)。
 */
export function previewExistsCached(projectPath, rel) {
  stats.preview.calls += 1;
  if (cacheDisabled()) {
    stats.preview.byPass += 1;
    return fs.existsSync(path.join(projectPath, rel));
  }
  const abs = path.join(projectPath, rel);
  const names = listDirCached(path.dirname(abs));
  if (names === null) { stats.preview.misses += 1; return false; }
  const ok = names.has(path.basename(abs));
  if (ok) stats.preview.hits += 1; else stats.preview.misses += 1;
  return ok;
}

/** 显式失效预览目录缓存；projectPath 省略则清空全部目录缓存。 */
export function invalidatePreviewCache(projectPath) {
  let removed = 0;
  if (!projectPath) {
    removed = dirCache.size;
    dirCache.clear();
  } else {
    const root = path.resolve(projectPath);
    for (const k of [...dirCache.keys()]) {
      const abs = path.resolve(k);
      if (abs === root || abs.startsWith(root + path.sep)) { dirCache.delete(k); removed += 1; }
    }
  }
  stats.preview.invalidations += 1;
  return removed;
}

// ─── 2) 领域视图缓存（按数据版本） ───
// key `${projectId}:${view}` -> { version, value, projectPath, builtAt, hits, versionMs }
const domainViews = new Map();
const MAX_DOMAIN_VIEWS = 64;
const projectPaths = new Map(); // projectId -> projectPath（供按 projectId 失效预览目录缓存）

function registerProjectPath(projectId, projectPath) {
  if (projectId && projectPath) projectPaths.set(String(projectId), path.resolve(projectPath));
}
export function knownProjectPath(projectId) {
  return projectPaths.get(String(projectId)) || null;
}

/**
 * 计算领域数据版本戳（轻量 SQL 聚合，用于缓存键与跨进程/外部写入自动失效）。
 * 覆盖写路径：导入（行增/改）、保存草稿（updated_at/data 变）、发布（status/updated_at 变）、回滚（status/updated_at 变）、
 * 媒体重建（media 行增删/created_at 变）、引用重建（asset_relation 行变）。
 */
export function domainDataVersion(db, projectId, { categories = null } = {}) {
  const t0 = performance.now();
  let a;
  if (Array.isArray(categories) && categories.length) {
    const marks = categories.map(() => '?').join(',');
    a = db.prepare(`SELECT COUNT(*) c, COALESCE(MAX(updated_at), '') m, COALESCE(SUM(LENGTH(data)), 0) l
                    FROM asset WHERE project_id = ? AND category IN (${marks})`).get(projectId, ...categories);
  } else {
    a = db.prepare(`SELECT COUNT(*) c, COALESCE(MAX(updated_at), '') m, COALESCE(SUM(LENGTH(data)), 0) l
                    FROM asset WHERE project_id = ?`).get(projectId);
  }
  const m = db.prepare("SELECT COUNT(*) c, COALESCE(MAX(created_at), '') m FROM media WHERE project_id = ?").get(projectId);
  const r = db.prepare("SELECT COUNT(*) c, COALESCE(MAX(updated_at), '') m FROM asset_relation WHERE project_id = ?").get(projectId);
  const version = `a:${a.c}:${a.m}:${a.l}|m:${m.c}:${m.m}|r:${r.c}:${r.m}`;
  return { version, versionMs: Math.round((performance.now() - t0) * 100) / 100 };
}

/**
 * 领域视图缓存：同一数据版本内复用 build() 结果；版本变化/显式失效后重建。
 * @param {object} project { id, path }
 * @param {object} db 项目库
 * @param {string} view 视图名（items/monsters/sets/maps/npcs…）
 * @param {{ categories?: string[] }} options 版本所依赖的分类（不传=全项目 asset 行都参与版本）
 * @param {() => any} build 构建函数（未缓存实现）
 */
export function domainView(project, db, view, options, build) {
  registerProjectPath(project.id, project.path);
  if (cacheDisabled()) {
    stats.domain.byPass += 1;
    stats.domain.builds += 1;
    return build();
  }
  const { version, versionMs } = domainDataVersion(db, project.id, options || {});
  const key = `${project.id}:${view}`;
  const hit = domainViews.get(key);
  if (hit && hit.version === version) {
    hit.hits += 1;
    stats.domain.hits += 1;
    return hit.value;
  }
  const value = build();
  stats.domain.builds += 1;
  stats.domain.misses += 1;
  if (domainViews.size >= MAX_DOMAIN_VIEWS && !domainViews.has(key)) {
    const first = domainViews.keys().next().value;
    if (first !== undefined) domainViews.delete(first);
  }
  domainViews.set(key, { version, value, projectPath: path.resolve(project.path), builtAt: new Date().toISOString(), hits: 0, versionMs });
  return value;
}

// ─── 失效钩子（显式调用；数据版本戳另提供自动失效兜底） ───
const hooks = new Set();
/** 注册失效钩子（fn({ projectId, projectPath, reason, views, dirs })）；返回取消函数。 */
export function onDomainInvalidated(fn) {
  if (typeof fn !== 'function') return () => {};
  hooks.add(fn);
  return () => hooks.delete(fn);
}

/**
 * 失效领域视图缓存 + 预览目录缓存。
 * @param {{ projectId?: string, projectPath?: string, reason?: string }|string|undefined} target
 *   - 对象：按 projectId/projectPath 精准失效；
 *   - 字符串：视为 projectId 或路径；省略：全部清空。
 * @param {string} reason 原因（import/save/publish/rollback/media-rebuild/manual…）
 */
export function invalidateDomainCache(target, reason = 'manual') {
  let projectId = null;
  let projectPath = null;
  if (typeof target === 'string') {
    if (target.includes('/') || target.includes('\\')) projectPath = path.resolve(target);
    else projectId = target;
  } else if (target && typeof target === 'object') {
    projectId = target.projectId || null;
    if (target.projectPath) projectPath = path.resolve(target.projectPath);
    if (target.reason) reason = target.reason;
  }
  if (projectId && !projectPath) projectPath = projectPaths.get(String(projectId)) || null;

  let viewsRemoved = 0;
  for (const [key, entry] of [...domainViews.entries()]) {
    const hitByView = projectId ? key.startsWith(`${projectId}:`) : false;
    const hitByPath = projectPath && entry.projectPath === projectPath;
    const hitAll = !projectId && !projectPath;
    if (hitAll || hitByView || hitByPath) { domainViews.delete(key); viewsRemoved += 1; }
  }
  const dirsRemoved = invalidatePreviewCache(projectPath);
  stats.domain.invalidations += 1;
  const rec = { at: new Date().toISOString(), reason, projectId, projectPath, views: viewsRemoved, dirs: dirsRemoved };
  stats.invalidations.push(rec);
  if (stats.invalidations.length > 50) stats.invalidations.shift();
  for (const fn of hooks) { try { fn(rec); } catch { /* 钩子异常不影响主流程 */ } }
  return rec;
}

// 便捷语义化钩子（供导入/保存/发布/回滚/媒体重建路径显式调用；与数据版本戳自动失效互补）
export const invalidateAfterImport = (project, projectPath) => invalidateDomainCache({ projectId: project && project.id, projectPath: (project && project.path) || projectPath }, 'import');
export const invalidateAfterSave = (project) => invalidateDomainCache({ projectId: project && project.id, projectPath: project && project.path }, 'save');
export const invalidateAfterPublish = (project) => invalidateDomainCache({ projectId: project && project.id, projectPath: project && project.path }, 'publish');
export const invalidateAfterRollback = (project) => invalidateDomainCache({ projectId: project && project.id, projectPath: project && project.path }, 'rollback');
export const invalidateAfterMediaRebuild = (project) => invalidateDomainCache({ projectId: project && project.id, projectPath: project && project.path }, 'media-rebuild');
