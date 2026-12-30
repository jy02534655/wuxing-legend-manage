// validateCache.js — AB-056：/api/validate 结果缓存（数据版本 + 源文件 mtime/size + 媒体存在性）
//
// 设计：
//   - 结果缓存按 (project.id, category) 维度缓存 validateProject() 的完整 { issues, summary }；
//   - 失效不依赖手工钩子，由「输入全量变化检测」保证：
//       · DB：PRAGMA data_version（其它连接提交）+ total_changes()（本连接任意写入），覆盖导入/保存草稿/发布/回滚；
//       · 源文件：JSON_SOURCE_MAP 全部文件、非派生 asset.source_path、派生域源文件（codex/*、groups.json、map_sets.json）的 mtimeMs+size；
//       · 媒体：上次校验实际引用到的 res:// 路径的 exists 位图（只关心存在性）；
//     任一变化 → 自动重算；未变 → 直接返回缓存结果（热路径不重新读取/解析 6519 资产）。
//   - 也导出 invalidateValidateCache(projectId) 供写入路径显式失效（可选）。
//   - 分页 / severity / code 过滤放在 routes/validate.js 基于缓存结果做，不重复校验。
import fs from 'node:fs';
import path from 'node:path';
import { validateProject } from './crossValidators.js';
import { JSON_SOURCE_MAP } from './sourceIndex.js';
import { DERIVED_CATEGORIES } from './derivedSources.js';

const cache = new Map(); // `${projectId}|${category || ''}` -> { dbGate, watchRels, fileGate, result, mediaAbs, mediaBits }
const stats = { hits: 0, misses: 0, invalidations: 0, lastKey: '', lastCheckMs: 0, lastComputeMs: 0 };

const C = 'resources/data';
const DERIVED_FIXED_FILES = [C + '/codex/groups.json', C + '/achievements/map_sets.json'];
const JSON_SOURCE_FILES = [...new Set(Object.values(JSON_SOURCE_MAP).map((w) => w.file))];

export function getValidateCacheStats() {
  return { ...stats, size: cache.size };
}

export function clearValidateCache() {
  cache.clear();
}

export function invalidateValidateCache(projectId) {
  let n = 0;
  for (const k of [...cache.keys()]) {
    if (!projectId || k.startsWith(projectId + '|')) { cache.delete(k); n++; }
  }
  stats.invalidations += n;
  return n;
}

// 数据库版本闸门：本连接任意写入（total_changes）+ 其它连接提交（PRAGMA data_version）+ DB/WAL 文件 mtime/size
// 三者组合可覆盖「同连接保存/发布/回滚」「其它连接/进程写入」「新建只读连接」等全部写入路径
function dbGate(project, db) {
  let dv = 0; let tc = 0;
  try { const r = db.prepare('PRAGMA data_version').get(); dv = r ? Object.values(r)[0] : 0; } catch { /* noop */ }
  try { const r = db.prepare('SELECT total_changes() AS n').get(); tc = r ? Number(r.n) : 0; } catch { /* noop */ }
  let fsig = '';
  for (const name of ['asset-board.db', 'asset-board.db-wal']) {
    try { const st = fs.statSync(path.join(project.path, '.asset-board', name)); fsig += `${st.mtimeMs}:${st.size};`; } catch { fsig += 'missing;'; }
  }
  return `${dv}:${tc}|${fsig}`;
}

function statSig(projectPath, rel) {
  try {
    const st = fs.statSync(path.resolve(projectPath, rel));
    return st.isFile() ? `${st.mtimeMs}:${st.size}` : 'nonfile';
  } catch { return 'missing'; }
}

function codexDirFiles(projectPath) {
  const dir = path.join(projectPath, C, 'codex');
  try {
    return fs.readdirSync(dir)
      .filter((f) => /^codex_(monster|npc|area)\.json$/.test(f) || f.endsWith('.tres')).sort()
      .map((f) => C + '/codex/' + f);
  } catch { return []; }
}

// 会影响校验结果的全部源文件（mtimeMs + size）
function collectWatchRels(project, db) {
  const rows = db.prepare('SELECT DISTINCT source_path, category FROM asset WHERE project_id = ? AND source_path IS NOT NULL').all(project.id);
  const rels = new Set(JSON_SOURCE_FILES);
  for (const a of rows) {
    if (a.source_path && !DERIVED_CATEGORIES.includes(a.category)) rels.add(a.source_path);
  }
  for (const f of DERIVED_FIXED_FILES) rels.add(f);
  for (const f of codexDirFiles(project.path)) rels.add(f);
  return [...rels].sort();
}

function fileGateOf(projectPath, rels) {
  let s = '';
  for (const rel of rels) s += rel + '=' + statSig(projectPath, rel) + ';';
  return s;
}

function mediaBitsOf(mediaAbs) {
  let bits = '';
  for (const abs of mediaAbs) bits += fs.existsSync(abs) ? '1' : '0';
  return bits;
}

/**
 * 取校验结果（带缓存）。返回结构与 validateProject 完全一致：{ issues, summary }。
 * @param {object} project
 * @param {object} db
 * @param {object} opts { category? }
 */
export function getValidateResult(project, db, opts = {}) {
  const category = opts.category || '';
  const key = project.id + '|' + category;
  const t0 = performance.now();
  const gate = dbGate(project, db);
  const entry = cache.get(key);
  if (entry && entry.dbGate === gate && fileGateOf(project.path, entry.watchRels) === entry.fileGate) {
    if (mediaBitsOf(entry.mediaAbs) === entry.mediaBits) {
      stats.hits++;
      stats.lastKey = key;
      stats.lastCheckMs = Math.round((performance.now() - t0) * 100) / 100;
      try { Object.defineProperty(entry.result, '__cacheHit', { value: true, configurable: true, enumerable: false }); } catch { /* noop */ }
      return entry.result;
    }
  }
  stats.misses++;
  const watchRels = collectWatchRels(project, db);
  const fileGate = fileGateOf(project.path, watchRels);
  const mediaRefs = [];
  const t1 = performance.now();
  const result = validateProject(project, db, { ...opts, _mediaRefs: mediaRefs });
  const computeMs = performance.now() - t1;
  const uniqRels = [...new Set(mediaRefs)].sort();
  const mediaAbs = uniqRels.map((rel) => path.resolve(project.path, rel));
  const mediaBits = mediaBitsOf(mediaAbs);
  try { Object.defineProperty(result, '__cacheHit', { value: false, configurable: true, enumerable: false }); } catch { /* noop */ }
  cache.set(key, { dbGate: gate, watchRels, fileGate, result, mediaAbs, mediaBits });
  stats.lastKey = key;
  stats.lastCheckMs = Math.round((t1 - t0) * 100) / 100;
  stats.lastComputeMs = Math.round(computeMs * 100) / 100;
  return result;
}
