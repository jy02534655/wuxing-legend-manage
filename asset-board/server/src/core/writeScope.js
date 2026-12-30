// core/writeScope.js — 会话 CY（AB-PLAN-119 / AB-REQ-123 / A225 / AB-071）CN-R5：
// 写锁覆盖矩阵注册表 + withScopedWriteLock 包装器（复用 BS core/writeLock.js，不改它）。
// 红线：纯声明 + 包装器；不重复实现锁、不弱化 BS 租约与 expected_hash；不业务路由。

import { withWriteLock, writeLockKey } from './writeLock.js';

/**
 * 15 类写入口 scope 注册表（CN-R5）。
 * 每个 scope：{ id, method, path, level, idempotency, conflict, queue, note }
 *  - level: 'asset'（资产级）| 'project'（项目级）| 'global'（全局级）
 *  - idempotency: 幂等键来源描述
 *  - conflict: 冲突码（409 write_conflict）
 *  - queue: 'reject'（默认显式 409）| 'wait'（FIFO 排队）
 */
export const WRITE_SCOPE_REGISTRY = [
  { id: 'asset.create', method: 'POST', path: '/api/assets', level: 'asset', idempotency: 'body.idempotency_key', conflict: 409, queue: 'reject', note: '新建资产，按 biz_key 资产级锁' },
  { id: 'asset.batch', method: 'POST', path: '/api/assets/batch', level: 'project', idempotency: 'body.idempotency_key', conflict: 409, queue: 'wait', note: '批量写，项目级锁，排队防饿死' },
  { id: 'asset.delete', method: 'DELETE', path: '/api/assets/:id', level: 'asset', idempotency: 'header.idempotency_key', conflict: 409, queue: 'reject', note: '删除资产，资产级锁' },
  { id: 'config.update', method: 'PUT', path: '/api/configs/:key', level: 'project', idempotency: 'header.idempotency_key', conflict: 409, queue: 'reject', note: '配置更新，项目级锁' },
  { id: 'config.rollback', method: 'POST', path: '/api/configs/:key/rollback', level: 'project', idempotency: 'header.idempotency_key', conflict: 409, queue: 'reject', note: '配置回滚，项目级锁' },
  { id: 'prob.entries.update', method: 'PUT', path: '/api/prob-tables/:id/entries', level: 'project', idempotency: 'header.idempotency_key', conflict: 409, queue: 'reject', note: '概率表条目更新，项目级锁' },
  { id: 'prob.entry.delete', method: 'DELETE', path: '/api/prob-entries/:id', level: 'project', idempotency: 'header.idempotency_key', conflict: 409, queue: 'reject', note: '概率条目删除，项目级锁' },
  { id: 'category.update', method: 'PUT', path: '/api/categories/:key', level: 'project', idempotency: 'header.idempotency_key', conflict: 409, queue: 'reject', note: '分类更新，项目级锁' },
  { id: 'backup.restore', method: 'POST', path: '/api/backups/restore', level: 'project', idempotency: 'header.idempotency_key', conflict: 409, queue: 'reject', note: '备份恢复，项目级锁' },
  { id: 'backup.import', method: 'POST', path: '/api/backups/import-json', level: 'project', idempotency: 'header.idempotency_key', conflict: 409, queue: 'reject', note: '备份导入，项目级锁' },
  { id: 'save.import', method: 'POST', path: '/api/saves/import', level: 'global', idempotency: 'header.idempotency_key', conflict: 409, queue: 'reject', note: '存档导入，全局级锁' },
  { id: 'save.delete', method: 'POST', path: '/api/saves/:name/delete', level: 'global', idempotency: 'header.idempotency_key', conflict: 409, queue: 'reject', note: '存档删除，全局级锁' },
  { id: 'media.index', method: 'POST', path: '/api/media/index', level: 'project', idempotency: 'header.idempotency_key', conflict: 409, queue: 'reject', note: '媒体索引重建，项目级锁' },
  { id: 'search.reindex', method: 'POST', path: '/api/search/reindex', level: 'project', idempotency: 'header.idempotency_key', conflict: 409, queue: 'wait', note: '搜索重建，项目级锁，排队' },
  { id: 'project.ops', method: 'POST/DELETE', path: '/api/projects', level: 'project', idempotency: 'header.idempotency_key', conflict: 409, queue: 'reject', note: '项目登记增删，项目级锁' },
];

/** 校验注册表完整性（15 项、每项字段齐全、level 合法）。 */
export function validateRegistry() {
  const levels = new Set(['asset', 'project', 'global']);
  const errors = [];
  if (WRITE_SCOPE_REGISTRY.length !== 15) errors.push(`注册表应为 15 项，实际 ${WRITE_SCOPE_REGISTRY.length}`);
  const ids = new Set();
  for (const s of WRITE_SCOPE_REGISTRY) {
    if (!s.id || ids.has(s.id)) errors.push(`id 缺失或重复：${s.id}`);
    ids.add(s.id);
    if (!['asset', 'project', 'global'].includes(s.level)) errors.push(`level 非法：${s.id}=${s.level}`);
    if (s.conflict !== 409) errors.push(`conflict 应为 409：${s.id}`);
    if (!['reject', 'wait'].includes(s.queue)) errors.push(`queue 非法：${s.id}=${s.queue}`);
    if (!s.method || !s.path || !s.idempotency) errors.push(`字段缺失：${s.id}`);
  }
  return { ok: errors.length === 0, errors };
}

/**
 * 声明式写锁包装器：复用 BS writeLock.js 的 withWriteLock。
 * @param {string} scopeId 注册表中的 scope id
 * @param {object} project 项目对象（含 id）
 * @param {object} ctx 上下文（{ id, key, ... } 用于构造锁 scope）
 * @param {function} fn 业务函数
 * @returns 业务 fn 的返回值；冲突抛 409 write_conflict
 */
export async function withScopedWriteLock(scopeId, project, ctx, fn) {
  const def = WRITE_SCOPE_REGISTRY.find((s) => s.id === scopeId);
  if (!def) throw new Error(`未知写 scope：${scopeId}`);
  const scope = buildScopeKey(def, ctx);
  const opts = { mode: def.queue === 'wait' ? 'wait' : 'reject' };
  return withWriteLock(project, scope, opts, fn);
}

/** 构造锁 scope 键（资产级用 id，其余用项目级）。 */
function buildScopeKey(def, ctx) {
  if (def.level === 'asset' && ctx && ctx.id != null) {
    return { kind: 'asset', id: String(ctx.id) };
  }
  return { kind: def.id, project: (ctx && ctx.projectId) || 'default' };
}

/** 便捷：直接取某 scope 的锁键（供路由接线）。 */
export function scopeKeyOf(scopeId, project, ctx) {
  const def = WRITE_SCOPE_REGISTRY.find((s) => s.id === scopeId);
  if (!def) throw new Error(`未知写 scope：${scopeId}`);
  return writeLockKey(project, buildScopeKey(def, ctx));
}

export default { WRITE_SCOPE_REGISTRY, validateRegistry, withScopedWriteLock, scopeKeyOf };