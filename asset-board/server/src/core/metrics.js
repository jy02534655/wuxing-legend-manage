// core/metrics.js — AB-PLAN-86 / AB-REQ-90 / A192（会话 BR）：只读、有界、零副作用的可观测性指标采集
//
// 设计约束：
//   - 只读：采集只对项目库使用 SQLite readOnly 连接执行 SELECT；项目库不存在时不创建、不 mkdir、不跑 DDL；
//   - 有界：项目最多采集 MAX_PROJECTS 个、事件窗口最多 MAX_PUBLISH_JOBS 条、慢请求环形缓冲固定容量（默认 200）；
//   - 零持久化：不写库、不落盘、不发网络请求；慢请求仅保存在进程内固定大小环形缓冲；
//   - 不阻塞主链路：慢请求中间件只挂 res.once('finish'/'close') 计时回调，回调内部全程 try/catch，不干预业务响应；
//   - 无缓存模块时优雅降级：BE 领域缓存（core/domain.js）与 BF 校验缓存（core/validateCache.js）统计通过
//     可注入 provider 动态加载，模块缺失 / 导出缺失 / 抛错时返回 { stats: null, reason }，不影响其它指标。
//
// 导出：
//   collectMetrics(options)             — 返回完整 JSON 指标对象（只读）
//   collectReadiness(options)           — 返回 /readyz 就绪状态（只读）
//   createSlowRequestStore(options)     — 有界环形缓冲（capacity / thresholdMs）
//   createSlowRequestMiddleware(options) — 慢请求记录中间件（默认使用模块级默认 store）
//   recordSlowRequest / getSlowRequests / getSlowRequestTopN / getSlowRequestStats / resetSlowRequests
//   getObservabilityUptimeSeconds()
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

export const OBSERVABILITY_SCHEMA_VERSION = 1;
export const DEFAULT_SLOW_CAPACITY = 200;
export const DEFAULT_SLOW_THRESHOLD_MS = 500;
export const DEFAULT_SLOW_TOP_N = 10;
export const MAX_SLOW_TOP_N = 50;
export const MAX_PROJECTS = 100;
export const MAX_PUBLISH_JOBS = 100;
export const MAX_RECENT_SLOW = 20;

const PROCESS_STARTED_AT = Date.now();
export function getObservabilityUptimeSeconds() {
  return Math.round((Date.now() - PROCESS_STARTED_AT) / 100) / 10;
}

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function clampNumber(value, min, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, n);
}

function sanitizePath(raw) {
  let p = String(raw || '/');
  const q = p.indexOf('?');
  if (q >= 0) p = p.slice(0, q); // 丢弃 query，避免 token / 敏感参数进入观测缓冲
  const h = p.indexOf('#');
  if (h >= 0) p = p.slice(0, h);
  p = p.replace(/[\u0000-\u001f]/g, '');
  if (p.length > 200) p = p.slice(0, 200);
  return p || '/';
}

// ─── 有界慢请求环形缓冲（纯内存、零持久化） ───
export function createSlowRequestStore(options = {}) {
  const capacity = clampInt(options.capacity, 1, 1000, DEFAULT_SLOW_CAPACITY);
  const thresholdMs = clampNumber(options.thresholdMs, 0, DEFAULT_SLOW_THRESHOLD_MS);
  const ring = new Array(capacity).fill(null);
  let head = 0; // 下一次写入位置
  let size = 0;
  let totalRecorded = 0;
  let overwritten = 0;

  function normalize(entry) {
    const e = entry && typeof entry === 'object' ? entry : {};
    const duration = Math.round(Number(e.duration_ms) * 100) / 100;
    if (!Number.isFinite(duration) || duration < 0) return null;
    const statusNum = Number(e.status);
    const at = typeof e.at === 'string' && e.at ? e.at : new Date().toISOString();
    return {
      method: String(e.method || 'GET').toUpperCase().slice(0, 16),
      path: sanitizePath(e.path),
      status: Number.isFinite(statusNum) ? Math.trunc(statusNum) : 0,
      duration_ms: duration,
      at,
    };
  }

  function record(entry) {
    const item = normalize(entry);
    if (!item || item.duration_ms < thresholdMs) return false;
    if (size < capacity) size += 1;
    else overwritten += 1;
    ring[head] = item;
    head = (head + 1) % capacity;
    totalRecorded += 1;
    return true;
  }

  function list(limit) {
    if (!size) return [];
    const start = (head - size + capacity) % capacity;
    const all = [];
    for (let i = 0; i < size; i += 1) all.push(ring[(start + i) % capacity]);
    const lim = limit === undefined || limit === null ? size : clampInt(limit, 1, size, size);
    return lim >= size ? all : all.slice(-lim);
  }

  function top(n) {
    const lim = clampInt(n, 1, Math.max(1, capacity), DEFAULT_SLOW_TOP_N);
    return list().slice()
      .sort((a, b) => (b.duration_ms - a.duration_ms) || String(b.at).localeCompare(String(a.at)))
      .slice(0, lim);
  }

  function stats() {
    let maxMs = 0;
    for (let i = 0; i < size; i += 1) {
      const item = ring[i];
      if (item && item.duration_ms > maxMs) maxMs = item.duration_ms;
    }
    return {
      capacity,
      threshold_ms: thresholdMs,
      size,
      total_recorded: totalRecorded,
      overwritten,
      max_ms: maxMs,
    };
  }

  function reset() {
    ring.fill(null);
    head = 0;
    size = 0;
    totalRecorded = 0;
    overwritten = 0;
  }

  return { capacity, thresholdMs, record, list, top, stats, reset };
}

// 模块级默认缓冲（中间件与 /metrics 共用）
const defaultSlowStore = createSlowRequestStore({
  capacity: process.env.ASSETBOARD_SLOW_CAPACITY,
  thresholdMs: process.env.ASSETBOARD_SLOW_MS,
});

export function recordSlowRequest(entry) { return defaultSlowStore.record(entry); }
export function getSlowRequests(limit) { return defaultSlowStore.list(limit); }
export function getSlowRequestTopN(n) { return defaultSlowStore.top(n); }
export function getSlowRequestStats() { return defaultSlowStore.stats(); }
export function resetSlowRequests() { defaultSlowStore.reset(); }
export function getSlowRequestStore() { return defaultSlowStore; }

/**
 * 慢请求记录中间件（可选挂载）：只在响应 finish/close 时计算耗时并写入有界环形缓冲；
 * 不修改请求/响应、不延迟 next()、任何异常都吞掉，保证零阻塞主链路。
 * @param {object} options { store?, thresholdMs? }
 */
export function createSlowRequestMiddleware(options = {}) {
  const store = options.store && typeof options.store.record === 'function' ? options.store : defaultSlowStore;
  const storeThreshold = typeof store.stats === 'function' ? Number(store.stats().threshold_ms) : DEFAULT_SLOW_THRESHOLD_MS;
  const thresholdMs = options.thresholdMs === undefined
    ? (Number.isFinite(storeThreshold) ? storeThreshold : DEFAULT_SLOW_THRESHOLD_MS)
    : clampNumber(options.thresholdMs, 0, DEFAULT_SLOW_THRESHOLD_MS);
  return function slowRequestMiddleware(req, res, next) {
    let started;
    try { started = process.hrtime.bigint(); } catch { started = null; }
    let settled = false;
    const onDone = () => {
      if (settled) return;
      settled = true;
      try {
        if (started === null) return;
        const durationMs = Number(process.hrtime.bigint() - started) / 1e6;
        if (durationMs < thresholdMs) return;
        store.record({
          method: req.method,
          path: req.originalUrl || req.url || req.path || '/',
          status: res.statusCode,
          duration_ms: Math.round(durationMs * 100) / 100,
          at: new Date().toISOString(),
        });
      } catch { /* 观测失败不得影响业务 */ }
    };
    try {
      res.once('finish', onDone);
      res.once('close', onDone);
    } catch { /* noop */ }
    return next();
  };
}

export const slowRequestMiddleware = createSlowRequestMiddleware();

// ─── 只读项目库访问（不创建、不 mkdir、不跑 DDL） ───
function projectDbAbsPath(projectPath) {
  return path.join(String(projectPath || ''), '.asset-board', 'asset-board.db');
}

function openReadOnlyProjectDb(projectPath) {
  const abs = projectDbAbsPath(projectPath);
  try {
    if (!projectPath || !fs.existsSync(abs)) {
      return { db: null, db_path: abs, reason: '项目库不存在（只读采集不创建）' };
    }
    // 项目库是 WAL 模式：即使 readOnly 打开，SQLite 在缺少 -wal/-shm 时也可能创建这两个旁路文件。
    // - 无活跃 WAL（-wal 不存在或为空）→ 用 file: URI immutable=1 只读打开，零旁路文件、零写入；
    // - 有活跃 WAL（服务运行中，-wal 非空）→ 用普通 readOnly 连接读取最新 WAL 内容（-wal/-shm 已存在，不新建）。
    const walPath = abs + '-wal';
    let hasActiveWal = false;
    try { hasActiveWal = fs.existsSync(walPath) && fs.statSync(walPath).size > 0; } catch { hasActiveWal = false; }
    if (!hasActiveWal) {
      const uri = pathToFileURL(abs).href + '?immutable=1&mode=ro';
      const db = new DatabaseSync(uri, { readOnly: true });
      return { db, db_path: abs, reason: null };
    }
    const db = new DatabaseSync(abs, { readOnly: true });
    return { db, db_path: abs, reason: null };
  } catch (e) {
    return { db: null, db_path: abs, reason: String((e && e.message) || e) };
  }
}

async function loadRegistryProjects(options = {}) {
  if (Array.isArray(options.projects)) {
    return { ok: true, projects: options.projects, error: null, source: 'injected' };
  }
  try {
    const mod = await import('./db.js');
    const rows = mod.regAll('SELECT id, name, path, created_at FROM project ORDER BY created_at');
    return { ok: true, projects: rows, error: null, source: 'registry' };
  } catch (e) {
    return { ok: false, projects: [], error: String((e && e.message) || e), source: 'registry' };
  }
}

async function loadReadonlyCategoryKeys(options = {}) {
  if (Array.isArray(options.readonlyKeys)) {
    return { keys: [...new Set(options.readonlyKeys.map(String))].sort(), reason: null };
  }
  try {
    const mod = await import('./publisher.js');
    const browse = mod.READONLY_BROWSE && typeof mod.READONLY_BROWSE === 'object' ? Object.keys(mod.READONLY_BROWSE) : [];
    const readonly = Array.isArray(mod.READONLY_CATEGORIES) ? mod.READONLY_CATEGORIES : [];
    return { keys: [...new Set([...browse, ...readonly].map(String))].sort(), reason: null };
  } catch (e) {
    return { keys: [], reason: `只读分类口径不可用：${String((e && e.message) || e)}` };
  }
}

function summarizePublishJobs(rows) {
  const sorted = rows.slice().sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  const window = sorted.slice(0, MAX_PUBLISH_JOBS);
  const out = {
    window: MAX_PUBLISH_JOBS,
    total: window.length,
    success: 0,
    failed: 0,
    rolled_back: 0,
    pending: 0,
    other: 0,
    last: null,
  };
  for (const j of window) {
    if (j.status === 'done') out.success += 1;
    else if (j.status === 'failed') out.failed += 1;
    else if (j.status === 'rolled_back') out.rolled_back += 1;
    else if (j.status === 'pending') out.pending += 1;
    else out.other += 1;
  }
  if (window.length) {
    const latest = window[0];
    out.last = {
      id: latest.id,
      project_id: latest.project_id || null,
      type: latest.type || '',
      status: latest.status || '',
      created_at: latest.created_at || null,
      finished_at: latest.finished_at || null,
      error: String(latest.error || '').slice(0, 200),
    };
  }
  return out;
}

function collectOneProject(project, readonlyKeys) {
  const opened = openReadOnlyProjectDb(project.path);
  const base = { id: project.id, name: project.name || '', db_path: opened.db_path };
  if (!opened.db) {
    return {
      ...base,
      db_ok: false,
      db_reason: opened.reason,
      categories_total: null,
      categories_with_assets: null,
      assets_total: null,
      drafts: null,
      published: null,
      readonly_blocked: { category_count: null, asset_count: null, categories: [] },
      publish_jobs: [],
    };
  }
  const db = opened.db;
  try {
    const catRows = db.prepare('SELECT key FROM category_def ORDER BY key').all();
    const assetRow = db.prepare(
      `SELECT COUNT(*) AS total,
              COUNT(DISTINCT category) AS cats,
              COALESCE(SUM(CASE WHEN status = 'draft' THEN 1 ELSE 0 END), 0) AS drafts,
              COALESCE(SUM(CASE WHEN status = 'published' THEN 1 ELSE 0 END), 0) AS published
         FROM asset WHERE project_id = ?`,
    ).get(project.id) || {};
    const defined = new Set(catRows.map((r) => r.key));
    const blockedKeys = readonlyKeys.filter((k) => defined.has(k));
    let blockedAssets = 0;
    if (blockedKeys.length) {
      const ph = blockedKeys.map(() => '?').join(',');
      const row = db.prepare(`SELECT COUNT(*) AS c FROM asset WHERE project_id = ? AND category IN (${ph})`)
        .get(project.id, ...blockedKeys);
      blockedAssets = Number(row && row.c) || 0;
    }
    const jobRows = db.prepare(
      'SELECT id, project_id, type, status, error, created_at, finished_at FROM publish_job WHERE project_id = ? ORDER BY created_at DESC LIMIT ?',
    ).all(project.id, MAX_PUBLISH_JOBS);
    return {
      ...base,
      db_ok: true,
      db_reason: null,
      categories_total: Number(catRows.length),
      categories_with_assets: Number(assetRow.cats) || 0,
      assets_total: Number(assetRow.total) || 0,
      drafts: Number(assetRow.drafts) || 0,
      published: Number(assetRow.published) || 0,
      readonly_blocked: {
        category_count: blockedKeys.length,
        asset_count: blockedAssets,
        categories: blockedKeys,
      },
      publish_jobs: jobRows.map((j) => ({ ...j, project_id: project.id })),
    };
  } catch (e) {
    return {
      ...base,
      db_ok: false,
      db_reason: `采集失败：${String((e && e.message) || e)}`,
      categories_total: null,
      categories_with_assets: null,
      assets_total: null,
      drafts: null,
      published: null,
      readonly_blocked: { category_count: null, asset_count: null, categories: [] },
      publish_jobs: [],
    };
  } finally {
    try { db.close(); } catch { /* noop */ }
  }
}

const DEFAULT_CACHE_PROVIDERS = {
  domain: async () => {
    const mod = await import('./domain.js');
    if (typeof mod.getDomainCacheStats !== 'function') throw new Error('core/domain.js 未导出 getDomainCacheStats');
    return mod.getDomainCacheStats();
  },
  validate: async () => {
    const mod = await import('./validateCache.js');
    if (typeof mod.getValidateCacheStats !== 'function') throw new Error('core/validateCache.js 未导出 getValidateCacheStats');
    return mod.getValidateCacheStats();
  },
};

async function collectOneCache(name, provider) {
  const label = name === 'domain' ? 'BE 领域缓存（core/domain.js）' : 'BF 校验缓存（core/validateCache.js）';
  if (provider === null) {
    return { stats: null, reason: `${label} 未提供：缓存模块未加载（provider=null）` };
  }
  const fn = typeof provider === 'function' ? provider : DEFAULT_CACHE_PROVIDERS[name];
  if (typeof fn !== 'function') return { stats: null, reason: `${label} 未提供统计函数` };
  try {
    const stats = await fn();
    if (stats === null || stats === undefined) return { stats: null, reason: `${label} 暂无可统计信息（返回空）` };
    return { stats, reason: null };
  } catch (e) {
    return { stats: null, reason: `${label} 不可用：${String((e && e.message) || e)}` };
  }
}

/**
 * 只读采集完整运行指标。
 * @param {object} options {
 *   projects?: Array,           // 注入项目列表（默认读注册库）
 *   readonlyKeys?: string[],    // 注入只读分类键（默认读 core/publisher.js 常量）
 *   cacheProviders?: { domain?: Function|null, validate?: Function|null }, // 缓存统计 provider（null 模拟模块缺失）
 *   slowStore?: object,         // 注入慢请求缓冲（默认模块级默认缓冲）
 *   slowTopN?: number,          // TopN（1..50，默认 10）
 *   maxProjects?: number,       // 项目上限（1..MAX_PROJECTS）
 * }
 */
export async function collectMetrics(options = {}) {
  const t0 = performance.now();
  const registry = await loadRegistryProjects(options);
  const readonly = await loadReadonlyCategoryKeys(options);
  const maxProjects = clampInt(options.maxProjects, 1, MAX_PROJECTS, MAX_PROJECTS);
  const capped = registry.projects.slice(0, maxProjects);
  const rows = capped.map((p) => collectOneProject(p, readonly.keys));

  const totals = {
    projects: rows.length,
    projects_ready: rows.filter((r) => r.db_ok).length,
    categories: 0,
    categories_with_assets: 0,
    assets: 0,
    drafts: 0,
    published: 0,
    readonly_blocked_categories: 0,
    readonly_blocked_assets: 0,
  };
  const allJobs = [];
  for (const r of rows) {
    if (r.db_ok) {
      totals.categories += r.categories_total || 0;
      totals.categories_with_assets += r.categories_with_assets || 0;
      totals.assets += r.assets_total || 0;
      totals.drafts += r.drafts || 0;
      totals.published += r.published || 0;
      totals.readonly_blocked_categories += r.readonly_blocked.category_count || 0;
      totals.readonly_blocked_assets += r.readonly_blocked.asset_count || 0;
    }
    for (const j of r.publish_jobs || []) allJobs.push(j);
  }
  const publishJobs = summarizePublishJobs(allJobs);

  const providers = options.cacheProviders && typeof options.cacheProviders === 'object' ? options.cacheProviders : {};
  const [domainCache, validateCache] = await Promise.all([
    collectOneCache('domain', Object.prototype.hasOwnProperty.call(providers, 'domain') ? providers.domain : undefined),
    collectOneCache('validate', Object.prototype.hasOwnProperty.call(providers, 'validate') ? providers.validate : undefined),
  ]);

  const slowStore = options.slowStore || defaultSlowStore;
  const slowTopN = clampInt(options.slowTopN, 1, MAX_SLOW_TOP_N, DEFAULT_SLOW_TOP_N);
  const slowStats = typeof slowStore.stats === 'function' ? slowStore.stats() : {};
  const slowTop = typeof slowStore.top === 'function' ? slowStore.top(slowTopN) : [];
  const slowRecent = typeof slowStore.list === 'function' ? slowStore.list(MAX_RECENT_SLOW) : [];

  const projectsOut = rows.map(({ publish_jobs: _jobs, db_path: _dbPath, ...rest }) => rest);
  return {
    schema_version: OBSERVABILITY_SCHEMA_VERSION,
    generated_at: new Date().toISOString(),
    readonly: true,
    uptime_s: getObservabilityUptimeSeconds(),
    collection_ms: Math.round((performance.now() - t0) * 100) / 100,
    registry: {
      ok: registry.ok,
      source: registry.source,
      error: registry.error,
      projects_total: registry.projects.length,
      projects_truncated: registry.projects.length > rows.length,
      projects_cap: maxProjects,
    },
    projects_total: registry.projects.length,
    projects: projectsOut,
    totals,
    publish_jobs: publishJobs,
    readonly_scope: {
      source: Array.isArray(options.readonlyKeys) ? 'injected' : (readonly.reason ? 'unavailable' : 'publisher'),
      keys: readonly.keys,
      reason: readonly.reason,
    },
    cache: {
      domain: domainCache,
      validate: validateCache,
    },
    slow_requests: {
      ...slowStats,
      top_n: slowTopN,
      top: slowTop,
      recent_limit: MAX_RECENT_SLOW,
      recent: slowRecent,
    },
  };
}

let importStatusModule = null;
async function loadImportStatus() {
  if (importStatusModule !== null) return importStatusModule;
  try {
    const mod = await import('./importers/index.js');
    importStatusModule = typeof mod.importStatus === 'function'
      ? { fn: mod.importStatus, reason: null }
      : { fn: null, reason: 'core/importers/index.js 未导出 importStatus' };
  } catch (e) {
    importStatusModule = { fn: null, reason: `导入状态模块不可用：${String((e && e.message) || e)}` };
  }
  return importStatusModule;
}

/**
 * 只读就绪检查：注册库可读 + 已登记项目且项目库均可只读打开为 ready；
 * 同时给出每个项目的导入覆盖状态（importStatus，只读）与 warnings。
 * @param {object} options { projects?, importStatusLoader? }
 */
export async function collectReadiness(options = {}) {
  const registry = await loadRegistryProjects(options);
  const warnings = [];
  const checks = [
    { name: 'registry', ok: registry.ok, detail: registry.ok ? `已登记项目 ${registry.projects.length} 个` : `注册库不可读：${registry.error}` },
  ];
  if (!registry.ok) warnings.push(`registry: ${registry.error}`);
  if (registry.ok && registry.projects.length === 0) warnings.push('尚未登记任何项目');

  let impLoader = options.importStatusLoader;
  if (typeof impLoader !== 'function') {
    const loaded = await loadImportStatus();
    if (!loaded.fn) warnings.push(loaded.reason);
    impLoader = loaded.fn;
  }

  const projectsOut = [];
  for (const project of registry.projects) {
    const opened = openReadOnlyProjectDb(project.path);
    const item = {
      id: project.id,
      name: project.name || '',
      db_ok: !!opened.db,
      db_reason: opened.reason,
      import: null,
    };
    if (!opened.db) {
      item.import = { ready: false, reason: opened.reason };
      projectsOut.push(item);
      warnings.push(`项目 ${project.id} 项目库不可用：${opened.reason}`);
      continue;
    }
    try {
      if (typeof impLoader === 'function') {
        const st = impLoader(project, opened.db);
        const missing = Array.isArray(st.missing_categories) ? st.missing_categories : [];
        item.import = {
          expected_categories: st.total_categories,
          imported_categories: st.imported_categories,
          missing_categories: missing.length,
          missing_keys: missing.slice(0, 20),
          ready: missing.length === 0,
        };
      } else {
        const catCount = opened.db.prepare('SELECT COUNT(*) AS c FROM category_def').get().c;
        const withAssets = opened.db.prepare('SELECT COUNT(DISTINCT category) AS c FROM asset WHERE project_id = ?').get(project.id).c;
        item.import = {
          expected_categories: Number(catCount) || 0,
          imported_categories: Number(withAssets) || 0,
          missing_categories: Math.max(0, (Number(catCount) || 0) - (Number(withAssets) || 0)),
          missing_keys: [],
          ready: (Number(catCount) || 0) > 0 && (Number(catCount) || 0) === (Number(withAssets) || 0),
          reason: '降级统计（导入状态模块不可用）',
        };
      }
    } catch (e) {
      item.db_ok = true;
      item.import = { ready: false, reason: `导入状态读取失败：${String((e && e.message) || e)}` };
      warnings.push(`项目 ${project.id} 导入状态读取失败`);
    } finally {
      try { opened.db.close(); } catch { /* noop */ }
    }
    projectsOut.push(item);
  }

  const allDbOk = projectsOut.every((p) => p.db_ok);
  const ready = registry.ok && projectsOut.length > 0 && allDbOk;
  checks.push({
    name: 'projects',
    ok: allDbOk && projectsOut.length > 0,
    detail: projectsOut.length === 0
      ? '尚未登记项目'
      : `${projectsOut.filter((p) => p.db_ok).length}/${projectsOut.length} 个项目库可只读打开`,
  });
  const importReady = projectsOut.length > 0 && projectsOut.every((p) => p.import && p.import.ready);
  if (projectsOut.length > 0 && !importReady) warnings.push('部分项目尚未完成全部分类导入（见 projects[].import.missing_keys）');

  return {
    schema_version: OBSERVABILITY_SCHEMA_VERSION,
    checked_at: new Date().toISOString(),
    ready,
    status: ready ? 'ready' : 'not_ready',
    uptime_s: getObservabilityUptimeSeconds(),
    import_ready: importReady,
    checks,
    warnings,
    projects: projectsOut,
  };
}
