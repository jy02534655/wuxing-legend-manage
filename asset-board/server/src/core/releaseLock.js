// core/releaseLock.js — CN-R4（AB-PLAN-117 / AB-069）：发布 / 回滚共享互斥封装
//
// 复用 BA（core/publisher.js）既有 acquirePublishLock / releasePublishLock 契约：
//   - 不改 publisher.js、不重复实现锁表、不弱化 publish_conflict 409 与 scope 规范化；
//   - withReleaseLock(project, opts, fn, owner) 在进入 fn 前取锁，fn 同步返回 / Promise 结算 /
//     抛错三种路径都在 finally 释放锁（无泄漏）；
//   - 同时覆盖 publish 与 rollback：两者使用同一把项目级锁（publisher 按 project.id 互斥），
//     回滚与发布交错时后到者得到 publish_conflict 409，并透出持有者/范围/开始时间；
//   - 冲突错误与 fn 返回结果原样透传（含 rollback 的 rollback_conflict 409 / force 语义 /
//     external_backup_dir 等，不改写、不吞掉）。
//
// 接线点由 C 在 routes/publish.js 执行（见 docs/交接-P2-CW到C.md §3）。
// 重要（实测发现）：publisher.publish() 内部已自行 acquirePublishLock/releasePublishLock，
// 因此不要把 publisher.publish() 再包一层 withReleaseLock（会自冲突 409 publish_conflict）；
// 发布侧由 publish() 内部锁覆盖，回滚侧必须用 withReleaseLock/runRollbackLocked 包裹 rollbackPublish()，
// 两者共用同一把项目级锁即形成 publish/rollback 共享互斥。withReleaseLock 也可包裹其它需与发布互斥的
// 非 publish() 发布步骤（例如前置校验/补偿动作）。
import {
  acquirePublishLock,
  releasePublishLock,
  publishLockKey,
  getActivePublishLocks,
} from './publisher.js';

// 只有这些 scope 字段参与 publishLockKey；force / operator / action 等控制字段不改变锁 key。
export const RELEASE_SCOPE_KEYS = Object.freeze(['asset_ids', 'category', 'include_prob', 'include_config', 'allow_restore']);

/** 规范化锁范围：只保留 publishLockKey 认识的字段（与 routes/publish.parseScope 口径一致） */
export function normalizeReleaseScope(opts = {}) {
  const src = opts && typeof opts === 'object' ? opts : {};
  const out = {};
  if (Array.isArray(src.asset_ids)) out.asset_ids = src.asset_ids;
  if (src.category !== undefined && src.category !== null && src.category !== '') out.category = src.category;
  if (src.include_prob === false || src.include_prob === 'false' || src.include_prob === '0') out.include_prob = false;
  if (src.include_config === false || src.include_config === 'false' || src.include_config === '0') out.include_config = false;
  if (src.allow_restore === true || src.allow_restore === 'true' || src.allow_restore === '1') out.allow_restore = true;
  return out;
}

/** 当前生效的锁（可按 projectId 过滤；透传 publisher 的锁结构：owner/started_at/scope/lock_id/key） */
export function getActiveReleaseLocks(projectId) {
  const all = getActivePublishLocks();
  if (projectId === undefined || projectId === null) return all;
  const pid = String(projectId);
  return all.filter((l) => String(l && l.lock_id) === pid || String(l && l.project_id) === pid);
}

/** 当前项目是否被发布/回滚锁占用（返回锁副本或 null） */
export function getReleaseLock(projectId) {
  const list = getActiveReleaseLocks(projectId);
  return list.length ? list[0] : null;
}

export function isReleaseLocked(projectId) {
  return getActiveReleaseLocks(projectId).length > 0;
}

/** 计算给定 scope 的锁 key（与 acquirePublishLock 内部使用的 publishLockKey 完全一致） */
export function releaseLockKey(project, opts = {}) {
  return publishLockKey(project, normalizeReleaseScope(opts));
}

/**
 * 以 BA 发布锁包裹一次发布/回滚操作。
 * 支持两种调用形态：
 *   withReleaseLock(project, fn, owner?)
 *   withReleaseLock(project, opts, fn, owner?)
 * @param {{id: string}} project
 * @param {object} [opts] 发布/回滚 scope（asset_ids/category/include_prob/include_config/allow_restore）
 *                        以及可选控制字段 action('publish'|'rollback') / operator / owner
 * @param {Function} fn (lock, meta) => any | Promise<any>
 * @param {string} [owner] 锁持有者标识，缺省取 opts.operator / opts.owner / opts.action / 'release-lock'
 * @returns 返回 fn 的结果（Promise 则保持 Promise）
 */
export function withReleaseLock(project, opts, fn, owner) {
  if (typeof opts === 'function') {
    owner = fn;
    fn = opts;
    opts = {};
  }
  if (typeof fn !== 'function') {
    throw new TypeError('withReleaseLock(project, [opts], fn, [owner]) 需要回调函数 fn');
  }
  if (!project || !project.id) {
    throw new TypeError('withReleaseLock 需要包含 id 的 project 对象');
  }
  const raw = opts && typeof opts === 'object' ? opts : {};
  const normalized = normalizeReleaseScope(raw);
  const lockOwner = String(owner || raw.operator || raw.owner || raw.action || 'release-lock');

  let lock;
  try {
    lock = acquirePublishLock(project, normalized, lockOwner);
  } catch (e) {
    // 原样保留 publisher 的 publish_conflict / status=409 / lock_key / lock，并补充封装层信息便于排查
    if (e && typeof e === 'object') {
      try {
        e.release_lock = true;
        e.release_operation = lockOwner;
        e.release_scope = normalized;
        if (e.status === undefined) e.status = 409;
      } catch { /* noop */ }
    }
    throw e;
  }

  let released = false;
  const release = () => {
    if (released) return false;
    released = true;
    releasePublishLock(lock);
    return true;
  };
  const meta = {
    lock,
    lock_key: lock.key,
    owner: lockOwner,
    operation: String(raw.action || lockOwner),
    scope: normalized,
    release,
  };

  let result;
  try {
    result = fn(lock, meta);
  } catch (e) {
    release();
    throw e;
  }
  if (result && typeof result.then === 'function') {
    return Promise.resolve(result).finally(() => { release(); });
  }
  release();
  return result;
}

/** publish 侧便捷包装：默认 owner=publish（可被 opts.operator 覆盖）。
 *  注意：仅用于不内部自持锁的发布步骤；直接包裹 publisher.publish() 会与内部锁自冲突。 */
export function runPublishLocked(project, opts, fn) {
  const raw = opts && typeof opts === 'object' ? { ...opts, action: (opts && opts.action) || 'publish' } : {};
  const owner = (opts && (opts.operator || opts.owner)) || 'publish';
  return withReleaseLock(project, raw, fn, owner);
}

/** rollback 语义便捷包装：默认 owner=rollback；force/operator 等透传给 fn，不参与锁 key */
export function runRollbackLocked(project, opts, fn) {
  const raw = opts && typeof opts === 'object' ? { ...opts, action: (opts && opts.action) || 'rollback' } : {};
  const owner = (opts && (opts.operator || opts.owner)) || 'rollback';
  return withReleaseLock(project, raw, fn, owner);
}

export default {
  withReleaseLock,
  runPublishLocked,
  runRollbackLocked,
  normalizeReleaseScope,
  releaseLockKey,
  getActiveReleaseLocks,
  getReleaseLock,
  isReleaseLocked,
  RELEASE_SCOPE_KEYS,
};
