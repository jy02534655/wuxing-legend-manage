// writeLock.js — AB-PLAN-87（会话 BS）：写接口并发互斥 + 乐观并发校验 + 幂等键
//
// 设计口径与 BA（publisher.js）的发布互斥对齐：
//   - 进程内互斥，键 = project_id + 规范化 scope（如 asset:<id> / import / save:<name>）；
//   - 竞争时默认显式 409 冲突（err.code='write_conflict', err.status=409, 带 lock_key/lock 详情），
//     也可排队等待（acquireWriteLockAsync / withWriteLock mode='wait'，超时同样 409 且不泄漏等待者）；
//   - 锁记录 owner / started_at / expires_at / ttl_ms，支持租约超时自动回收（防死锁），release 幂等；
//   - 乐观并发：assetVersionHash(row) = sha256(source_hash + updated_at + data)；expected_hash 也兼容
//     直接使用 updated_at、当前数据哈希、以及「未被草稿修改过的资产」的 source_hash；
//   - 幂等键：进程内有界 TTL 存储（默认 10 分钟），同键同载荷返回首次结果，同键异载荷 409，执行中重复 409；
//   - 不修改 core/publisher.js；不改前端契约；正常无并发/无 expected_hash/无幂等键请求零行为变化。
import crypto from 'node:crypto';

const DEFAULT_TTL_MS = 30 * 1000;
const MAX_TTL_MS = 10 * 60 * 1000;
const IDEM_TTL_MS = 10 * 60 * 1000;
const IDEM_MAX = 500;

const locks = new Map(); // key -> lock
const waiters = new Map(); // key -> [{ resolve, reject, owner, ttlMs, timer, queued_at }]
const idemStore = new Map(); // `${projectId}|${scope}|${key}` -> record
const stats = { acquired: 0, released: 0, conflicts: 0, queued: 0, timeouts: 0, stale_released: 0, idem_replays: 0, idem_conflicts: 0 };

const sha256 = (s) => crypto.createHash('sha256').update(String(s), 'utf8').digest('hex');
const nowIso = () => new Date().toISOString();
const protoId = (project) => String((project && typeof project === 'object' ? project.id : project) ?? '');

export function normalizeScope(scope) {
  if (typeof scope === 'string') return scope.trim();
  if (scope && typeof scope === 'object') {
    const sorted = {};
    for (const k of Object.keys(scope).sort()) sorted[k] = scope[k];
    return JSON.stringify(sorted);
  }
  return String(scope ?? '');
}

export function writeLockKey(project, scope) {
  return `${protoId(project)}|${normalizeScope(scope)}`;
}

function makeLock(project, scope, owner, ttlMs) {
  const ttl = Math.max(1, Math.min(MAX_TTL_MS, Number.isFinite(Number(ttlMs)) ? Number(ttlMs) : DEFAULT_TTL_MS));
  const now = Date.now();
  const key = writeLockKey(project, scope);
  return {
    key,
    lock_id: key,
    project_id: protoId(project),
    scope: normalizeScope(scope),
    owner: String(owner || 'write'),
    started_at: new Date(now).toISOString(),
    expires_at: new Date(now + ttl).toISOString(),
    expires_at_ms: now + ttl,
    ttl_ms: ttl,
  };
}

function publicLock(lock) {
  if (!lock) return null;
  const { expires_at_ms, ...rest } = lock;
  return { ...rest };
}

function conflictError(project, scope, held, extra = {}) {
  const err = new Error(
    `写冲突：项目 ${protoId(project)} 的作用域 ${normalizeScope(scope)} 正在被 ${held.owner} 执行` +
    `（开始于 ${held.started_at}，租约至 ${held.expires_at}）。请等待当前写入完成后重试`
  );
  err.code = 'write_conflict';
  err.status = 409;
  err.lock_key = held.key;
  err.lock = publicLock(held);
  err.retry_after_ms = Math.max(1, held.expires_at_ms - Date.now());
  Object.assign(err, extra);
  return err;
}

function purgeStale(key) {
  const held = locks.get(key);
  if (held && held.expires_at_ms <= Date.now()) {
    locks.delete(key);
    stats.stale_released++;
    return true;
  }
  return false;
}

function grantNext(key) {
  if (locks.has(key)) return;
  const q = waiters.get(key);
  if (!q || !q.length) return;
  const w = q.shift();
  if (!q.length) waiters.delete(key);
  clearTimeout(w.timer);
  const lock = makeLock(w.project, w.scope, w.owner, w.ttlMs);
  locks.set(key, lock);
  stats.acquired++;
  w.resolve(lock);
}

/** 立即尝试获取写锁；被占用时抛 409 write_conflict（不等待）。 */
export function acquireWriteLock(project, scope, opts = {}) {
  const key = writeLockKey(project, scope);
  purgeStale(key);
  const held = locks.get(key);
  if (held) {
    stats.conflicts++;
    throw conflictError(project, scope, held);
  }
  const lock = makeLock(project, scope, opts.owner, opts.ttlMs ?? opts.ttl_ms);
  locks.set(key, lock);
  stats.acquired++;
  return publicLock(lock);
}

/** 排队获取写锁（FIFO）；超时抛 409（timed_out=true），不泄漏等待者与定时器。 */
export function acquireWriteLockAsync(project, scope, opts = {}) {
  const key = writeLockKey(project, scope);
  purgeStale(key);
  if (!locks.has(key)) {
    const lock = makeLock(project, scope, opts.owner, opts.ttlMs ?? opts.ttl_ms);
    locks.set(key, lock);
    stats.acquired++;
    return Promise.resolve(publicLock(lock));
  }
  const timeoutMs = Math.max(1, Number.isFinite(Number(opts.timeoutMs ?? opts.timeout_ms)) ? Number(opts.timeoutMs ?? opts.timeout_ms) : 5000);
  return new Promise((resolve, reject) => {
    const waiter = {
      key, project: { id: protoId(project) }, scope, owner: opts.owner, ttlMs: opts.ttlMs ?? opts.ttl_ms,
      resolve, reject, queued_at: nowIso(), timer: null,
    };
    waiter.timer = setTimeout(() => {
      const q = waiters.get(key);
      if (q) {
        const i = q.indexOf(waiter);
        if (i >= 0) q.splice(i, 1);
        if (!q.length) waiters.delete(key);
      }
      stats.timeouts++;
      stats.conflicts++;
      const held = locks.get(key) || makeLock(project, scope, 'unknown', DEFAULT_TTL_MS);
      reject(conflictError(project, scope, held, { timed_out: true, wait_ms: timeoutMs }));
    }, timeoutMs);
    if (!waiters.has(key)) waiters.set(key, []);
    waiters.get(key).push(waiter);
    stats.queued++;
  });
}

/** 释放写锁；幂等；若有排队者则按 FIFO 移交锁。 */
export function releaseWriteLock(lockOrKey) {
  const key = typeof lockOrKey === 'string' ? lockOrKey : (lockOrKey && (lockOrKey.key || lockOrKey.lock_id));
  if (!key) return false;
  const had = locks.delete(key);
  if (had) stats.released++;
  grantNext(key);
  return had;
}

/** withWriteLock：mode='reject'（默认）或 'wait'；fn 抛错也会释放锁。 */
export async function withWriteLock(project, scope, opts, fn) {
  const mode = String((opts && opts.mode) || 'reject').toLowerCase();
  const lock = mode === 'wait' || mode === 'queue'
    ? await acquireWriteLockAsync(project, scope, opts)
    : acquireWriteLock(project, scope, opts);
  try {
    return await fn(lock);
  } finally {
    releaseWriteLock(lock);
  }
}

export function getActiveWriteLocks(project) {
  const pid = project ? protoId(project) : null;
  return [...locks.values()].filter((l) => !pid || l.project_id === pid).map(publicLock);
}

export function getWriteLockStats() {
  return { ...stats, active: locks.size, waiting: [...waiters.values()].reduce((n, q) => n + q.length, 0), idem_size: idemStore.size };
}

export function clearWriteLocks() {
  for (const [, q] of waiters) {
    for (const w of q) {
      clearTimeout(w.timer);
      const err = new Error('写锁队列已清空（测试清理）');
      err.code = 'write_lock_cleared';
      err.status = 409;
      w.reject(err);
    }
  }
  waiters.clear();
  locks.clear();
  idemStore.clear();
}

// ───────────────────────── 乐观并发（expected_hash / updated_at / source_hash） ─────────────────────────

/** 规范资产版本哈希：source_hash + updated_at + data 三者任一变化都会改变 */
export function assetVersionHash(row) {
  const r = row || {};
  return sha256([r.source_hash || '', r.updated_at || '', r.data || ''].join('\n'));
}

/** 资产 data 字符串/对象哈希 */
export function assetDataHash(dataOrRow) {
  let s;
  if (typeof dataOrRow === 'string') s = dataOrRow;
  else if (dataOrRow && typeof dataOrRow === 'object' && typeof dataOrRow.data === 'string') s = dataOrRow.data;
  else s = JSON.stringify(dataOrRow ?? {});
  return sha256(s);
}

/**
 * 校验 PUT 草稿的 expected_hash（可选）：
 * 接受：规范版本哈希 assetVersionHash(row)、当前 updated_at、当前 data 哈希（原文或 JSON.stringify(parse)），
 *       以及「未被草稿修改过的资产」（updated_at 为空或等于 created_at）的当前 source_hash。
 */
export function verifyExpectedHash(row, expected) {
  if (expected === undefined || expected === null || String(expected).trim() === '') return { ok: true };
  const exp = String(expected).trim();
  const stale = {
    ok: false, code: 'stale_write',
    message: `陈旧写入被拒绝：资产已被修改（当前 updated_at=${row && row.updated_at ? row.updated_at : '（无）'}），expected_hash 已过期，请刷新后重试`,
  };
  if (!row) return stale;
  if (exp === assetVersionHash(row)) return { ok: true, matched: 'version' };
  if (row.updated_at && exp === String(row.updated_at)) return { ok: true, matched: 'updated_at' };
  if (row.data && exp === sha256(row.data)) return { ok: true, matched: 'data_hash' };
  if (row.data) {
    try {
      const parsed = JSON.parse(row.data);
      if (exp === sha256(JSON.stringify(parsed))) return { ok: true, matched: 'data_hash' };
    } catch { /* noop */ }
  }
  if (row.source_hash && exp === String(row.source_hash)) {
    const pristine = !row.updated_at || row.updated_at === row.created_at;
    if (pristine) return { ok: true, matched: 'source_hash' };
    return stale;
  }
  return stale;
}

/** 单调递增的 updated_at（同一毫秒连续保存也能区分版本，保证乐观校验有效） */
export function nextUpdatedAt(prevIso) {
  const now = Date.now();
  let next = now;
  const prev = prevIso ? Date.parse(prevIso) : NaN;
  if (Number.isFinite(prev) && next <= prev) next = prev + 1;
  return new Date(next).toISOString();
}

/** 从请求中取可选 expected_hash：body.expected_hash 或 If-Match 头（去引号/弱前缀） */
export function expectedHashOf(req) {
  const body = (req && req.body) || {};
  if (body.expected_hash !== undefined && body.expected_hash !== null && String(body.expected_hash).trim() !== '') return String(body.expected_hash).trim();
  const h = req && req.headers ? (req.headers['if-match'] || req.headers['x-expected-hash']) : '';
  if (!h) return undefined;
  return String(h).trim().replace(/^W\//, '').replace(/^"|"$/g, '');
}

// ───────────────────────── 幂等键 ─────────────────────────

export function stableStringify(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
  return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stableStringify(v[k])).join(',') + '}';
}

export function payloadHash(payload) {
  return sha256(stableStringify(payload ?? null));
}

/** 幂等键：Idempotency-Key / X-Idempotency-Key 头，或 body.idempotency_key */
export function idempotencyKeyOf(req) {
  if (!req) return '';
  const h = (req.headers && (req.headers['idempotency-key'] || req.headers['x-idempotency-key'])) || (req.get && (req.get('idempotency-key') || req.get('x-idempotency-key'))) || '';
  const b = req.body && req.body.idempotency_key;
  const key = String(h || b || '').trim();
  if (!key) return '';
  return key.length > 200 ? sha256(key) : key;
}

function pruneIdem(now = Date.now()) {
  for (const [k, rec] of idemStore) {
    if (rec.expires_ms <= now) idemStore.delete(k);
  }
  if (idemStore.size > IDEM_MAX) {
    const sorted = [...idemStore.entries()].sort((a, b) => a[1].created_ms - b[1].created_ms);
    for (let i = 0; i < sorted.length - IDEM_MAX; i++) idemStore.delete(sorted[i][0]);
  }
}

function idemError(code, message) {
  const err = new Error(message);
  err.code = code;
  err.status = 409;
  return err;
}

/**
 * 开始幂等操作：
 *   返回 { key, replay: true, result } → 直接返回首次成功结果；
 *   返回 { key, replay: false, record } → 首次执行，完成后 completeIdempotent / 失败 abortIdempotent。
 */
export function beginIdempotent(project, scope, key, payload, opts = {}) {
  if (!key) return { key: null, replay: false, record: null };
  pruneIdem();
  const k = `${protoId(project)}|${normalizeScope(scope)}|${key}`;
  const ph = payloadHash(payload);
  const ttl = Math.max(1000, Number(opts.ttlMs ?? opts.ttl_ms) || IDEM_TTL_MS);
  const now = Date.now();
  const rec = idemStore.get(k);
  if (rec && rec.expires_ms > now) {
    if (rec.payload_hash !== ph) {
      stats.idem_conflicts++;
      throw idemError('idempotency_conflict', '幂等键冲突：同一 Idempotency-Key 携带了不同的请求载荷，已拒绝执行');
    }
    if (rec.state === 'pending') {
      stats.idem_conflicts++;
      throw idemError('idempotency_in_progress', '幂等键执行中：相同 Idempotency-Key 的请求正在处理，请稍后重试或查询结果');
    }
    stats.idem_replays++;
    return { key: k, replay: true, result: rec.result, record: rec };
  }
  const record = { key: k, state: 'pending', payload_hash: ph, created_ms: now, expires_ms: now + ttl, result: null };
  idemStore.set(k, record);
  return { key: k, replay: false, record };
}

export function completeIdempotent(token, result) {
  if (!token || !token.record) return;
  token.record.state = 'done';
  token.record.result = result;
}

export function abortIdempotent(token) {
  if (!token || !token.record) return;
  if (token.record.state === 'pending') idemStore.delete(token.record.key);
}

export function getIdempotencyRecord(project, scope, key) {
  pruneIdem();
  return idemStore.get(`${protoId(project)}|${normalizeScope(scope)}|${key}`) || null;
}

export function clearIdempotencyStore() {
  idemStore.clear();
}

/** 统一冲突响应体（409） */
export function conflictPayload(err) {
  const e = err || {};
  const field = e.code === 'stale_write' ? 'expected_hash' : (e.code === 'idempotency_conflict' || e.code === 'idempotency_in_progress' ? 'idempotency_key' : '');
  const out = {
    success: false,
    code: e.code || 'write_conflict',
    errors: [{ field, message: String(e.message || '写冲突') }],
  };
  if (e.lock_key) out.lock_key = e.lock_key;
  if (e.lock) out.lock = e.lock;
  if (e.retry_after_ms !== undefined) out.retry_after_ms = e.retry_after_ms;
  if (e.timed_out) out.timed_out = true;
  return out;
}
