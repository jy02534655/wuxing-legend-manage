// core/writeScope.js — 会话 CY（AB-PLAN-119 / AB-REQ-123 / A225 / AB-071）CN-R5：
// 15 类缺口写入口的声明式写 scope 注册表 + withScopedWriteLock 包装器。
//
// 红线：
//   - 只做声明与薄包装，复用 BS core/writeLock.js 既有锁 API（withWriteLock / acquireWriteLock /
//     releaseWriteLock / writeLockKey），不重复实现锁、不弱化租约与 expected_hash；
//   - 不改 core/writeLock.js、不改任何业务路由；线上接线由 C 按本表执行；
//   - 每条 scope 的源码行号与当前锁状态均为 2026-12-30 对真实路由源码逐行核对结果（测试会再校验）。
//
// 锁键级别：
//   - asset  资产级：asset:<id>（与既有 PUT /api/assets/:id 的 asset:<id> 同键互斥）或 asset:create:<category>:<bizKey>
//   - project 项目级：BS writeLockKey(project, scope) = <projectId>|<scope>
//   - global 全局级：以 GLOBAL_PROJECT（__global__）为锁项目，跨项目共享（saves 全局目录 / 项目注册库）
import {
  withWriteLock, acquireWriteLock, releaseWriteLock, writeLockKey,
} from './writeLock.js';

/** 接线分类（三选一，逐项标注）。 */
export const WIRING = Object.freeze({
  direct: Object.freeze({ code: 'direct', label: '可直接接线' }),
  handoff: Object.freeze({ code: 'handoff', label: '待 CS·CT·CU 移交' }),
  pending_c: Object.freeze({ code: 'pending_c', label: '待 C 定版' }),
});

/** 全局级 scope 使用的锁项目（BS writeLockKey 需要 project.id）。 */
export const GLOBAL_PROJECT = Object.freeze({ id: '__global__' });

const IDEM_BOTH = 'Idempotency-Key / X-Idempotency-Key 头优先，回退 body.idempotency_key（BS idempotencyKeyOf）';
const IDEM_HEADER = 'Idempotency-Key / X-Idempotency-Key 头（BS idempotencyKeyOf）';
const CONFLICT_BODY = 'conflictPayload(err) → { success:false, code:"write_conflict", lock_key, lock, retry_after_ms, errors }';

/**
 * CN-R5 15 类缺口写入口 scope 注册表。
 *
 * 字段：
 *   id / method / path        入口标识与对外路径
 *   level                     锁级别：'asset' | 'project' | 'global'
 *   lockScope                 锁 scope 模板（{field} 由 ctx 填充；也可用 ctx.key 显式覆盖）
 *   keyHint                   锁键说明
 *   idempotency               幂等键来源（统一走 BS idempotencyKeyOf）
 *   conflict / conflictCode   冲突码：409 / 'write_conflict'
 *   conflictResponse          409 响应体口径（BS conflictPayload）
 *   queue                     'reject'（立即 409）| 'wait'（FIFO 排队，超时仍 409）
 *   queueTimeoutMs            wait 模式默认排队超时（透传 BS timeoutMs）
 *   source / routes           真实路由源码文件:行号与逐路由证据（测试逐行校验）
 *   mount                     index.js 挂载行（测试校验前缀）
 *   currentLock               当前锁状态：'none' | 'acquireWriteLock'
 *   currentLockEvidence       当前锁/无锁的源码证据
 *   lockLines                 已接线项的关键行（acquire/release）
 *   wiring / wiringLabel      接线分类：direct/handoff/pending_c 及其中文标注
 *   wiringNote                给 C 的接线前置条件与一行写法提示
 *   note                      语义补充
 */
export const WRITE_SCOPE_REGISTRY = Object.freeze([
  // ── 1. 新建资产 ───────────────────────────────────────────────────────────────
  {
    id: 'asset.create',
    method: 'POST',
    path: '/api/assets',
    level: 'asset',
    lockScope: 'asset:create:{category}:{bizKey}',
    keyHint: '资产级：按 category + bizKey 加锁，防同一业务主键并发重复新建',
    idempotency: IDEM_BOTH,
    conflict: 409,
    conflictCode: 'write_conflict',
    conflictResponse: CONFLICT_BODY,
    queue: 'reject',
    source: 'routes/assets.js:238-263',
    routes: [{ file: 'routes/assets.js', line: 238, endLine: 263, method: 'POST', path: '/' }],
    mount: { file: 'index.js', line: 70, prefix: '/api/assets' },
    currentLock: 'none',
    currentLockEvidence: 'assets.js:238-263 无 writeLock 调用（同文件 PUT 的锁在 :277，不在本段）',
    wiring: 'handoff',
    wiringLabel: '待 CS·CT·CU 移交',
    wiringNote: 'routes/assets.js 由 CS/CT/CU 独占（分工 §0）；移交后 C 在 :238 的 withProject 回调内包裹 INSERT。',
    note: '幂等键由 BS idempotencyKeyOf(req) 提取；同键同载荷重放首次结果，同键异载荷 409。',
  },
  // ── 2. 批量修改资产 ───────────────────────────────────────────────────────────
  {
    id: 'asset.batch',
    method: 'POST',
    path: '/api/assets/batch',
    level: 'project',
    lockScope: 'asset:batch',
    keyHint: '项目级：asset:batch（与单资产 asset:<id> 锁分开，避免批量长事务饿死单写）',
    idempotency: IDEM_BOTH,
    conflict: 409,
    conflictCode: 'write_conflict',
    conflictResponse: CONFLICT_BODY,
    queue: 'wait',
    queueTimeoutMs: 5000,
    source: 'routes/assets.js:150-217',
    routes: [{ file: 'routes/assets.js', line: 150, endLine: 217, method: 'POST', path: '/batch' }],
    mount: { file: 'index.js', line: 70, prefix: '/api/assets' },
    currentLock: 'none',
    currentLockEvidence: 'assets.js:150-217 无 writeLock 调用',
    wiring: 'pending_c',
    wiringLabel: '待 C 定版',
    wiringNote: '批量写采用 project 级锁 + FIFO 排队（wait，默认 5s 超时）与是否强制幂等键需 C 与前端对齐；且 routes/assets.js 当前由 CS/CT/CU 持有，接线前需先移交。',
    note: '批量写可能触及多个资产，取项目级锁串行化整批；wait 模式透传 BS acquireWriteLockAsync。',
  },
  // ── 3. 删除资产 ───────────────────────────────────────────────────────────────
  {
    id: 'asset.delete',
    method: 'DELETE',
    path: '/api/assets/:id',
    level: 'asset',
    lockScope: 'asset:{id}',
    keyHint: '资产级：asset:<id>，与既有 PUT /api/assets/:id（assets.js:277）同键互斥',
    idempotency: IDEM_HEADER,
    conflict: 409,
    conflictCode: 'write_conflict',
    conflictResponse: CONFLICT_BODY,
    queue: 'reject',
    source: 'routes/assets.js:367-398',
    routes: [{ file: 'routes/assets.js', line: 367, endLine: 398, method: 'DELETE', path: '/:id' }],
    mount: { file: 'index.js', line: 70, prefix: '/api/assets' },
    currentLock: 'none',
    currentLockEvidence: 'assets.js:367-398 无 writeLock 调用',
    wiring: 'handoff',
    wiringLabel: '待 CS·CT·CU 移交',
    wiringNote: 'routes/assets.js 由 CS/CT/CU 独占；移交后包裹 :367 删除逻辑，锁键与既有 PUT 资产锁一致，更新/删除互斥。',
    note: '删除前的影响清单与 force 语义保持不变；锁只串行化写，不改变 409 引用拦截语义。',
  },
  // ── 4. 配置更新 ───────────────────────────────────────────────────────────────
  {
    id: 'config.update',
    method: 'PUT',
    path: '/api/configs/:key',
    level: 'project',
    lockScope: 'config',
    keyHint: '项目级：config（与 config.rollback 共用，更新/回滚互斥）',
    idempotency: IDEM_BOTH,
    conflict: 409,
    conflictCode: 'write_conflict',
    conflictResponse: CONFLICT_BODY,
    queue: 'reject',
    source: 'routes/configs.js:77-100',
    routes: [{ file: 'routes/configs.js', line: 77, endLine: 100, method: 'PUT', path: '/:key' }],
    mount: { file: 'index.js', line: 72, prefix: '/api/configs' },
    currentLock: 'none',
    currentLockEvidence: 'configs.js:77-100 无 writeLock 调用（仅 :81-83 系统键只读校验）',
    wiring: 'handoff',
    wiringLabel: '待 CS·CT·CU 移交',
    wiringNote: 'routes/configs.js 由 CS 独占（AB-PLAN-113/CN-R1/R8 已加只读校验）；移交后包裹 :77，保留 :81-83 系统键只读拒绝。',
    note: '配置值校验与历史版本写入在锁内完成，避免并发更新产生版本号交错。',
  },
  // ── 5. 配置回滚 ───────────────────────────────────────────────────────────────
  {
    id: 'config.rollback',
    method: 'POST',
    path: '/api/configs/:key/rollback',
    level: 'project',
    lockScope: 'config',
    keyHint: '项目级：config（与 config.update 共用，更新/回滚互斥）',
    idempotency: IDEM_BOTH,
    conflict: 409,
    conflictCode: 'write_conflict',
    conflictResponse: CONFLICT_BODY,
    queue: 'reject',
    source: 'routes/configs.js:58-75',
    routes: [{ file: 'routes/configs.js', line: 58, endLine: 75, method: 'POST', path: '/:key/rollback' }],
    mount: { file: 'index.js', line: 72, prefix: '/api/configs' },
    currentLock: 'none',
    currentLockEvidence: 'configs.js:58-75 无 writeLock 调用（仅 :62-64 系统键只读校验）',
    wiring: 'handoff',
    wiringLabel: '待 CS·CT·CU 移交',
    wiringNote: 'routes/configs.js 由 CS 独占；移交后包裹 :58，与 config.update 共用 project 级 config 锁。',
    note: '回滚生成新版本，不覆盖历史；锁内完成版本号递增与 history 插入。',
  },
  // ── 6. 概率表新增条目 ─────────────────────────────────────────────────────────
  {
    id: 'prob.entry.create',
    method: 'POST',
    path: '/api/prob-tables/:id/entries',
    level: 'project',
    lockScope: 'prob',
    keyHint: '项目级：prob（与 prob.entries.mutate 共用，条目增/改/删互斥）',
    idempotency: IDEM_BOTH,
    conflict: 409,
    conflictCode: 'write_conflict',
    conflictResponse: CONFLICT_BODY,
    queue: 'reject',
    source: 'routes/prob.js:48-73',
    routes: [{ file: 'routes/prob.js', line: 48, endLine: 73, method: 'POST', path: '/:id/entries' }],
    mount: { file: 'index.js', line: 71, prefix: '/api/prob-tables' },
    currentLock: 'none',
    currentLockEvidence: 'prob.js:48-73 无 writeLock 调用',
    wiring: 'direct',
    wiringLabel: '可直接接线',
    wiringNote: 'routes/prob.js 无他人独占；C 可直接在 :48 包裹（同步 withProject 回调用 acquireScopedWriteLock + try/finally release，或改 async 后 await withScopedWriteLock）。',
    note: '新增掉落条目并更新 prob_table.updated_at；与 prob-entries 写共用 project 级 prob 锁。',
  },
  // ── 7. 概率条目修改/删除 ──────────────────────────────────────────────────────
  {
    id: 'prob.entries.mutate',
    method: 'PUT/DELETE',
    path: '/api/prob-entries/:id',
    level: 'project',
    lockScope: 'prob',
    keyHint: '项目级：prob（与 prob.entry.create 共用）',
    idempotency: IDEM_BOTH,
    conflict: 409,
    conflictCode: 'write_conflict',
    conflictResponse: CONFLICT_BODY,
    queue: 'reject',
    source: 'routes/probEntries.js:8-24,26-33',
    routes: [
      { file: 'routes/probEntries.js', line: 8, endLine: 24, method: 'PUT', path: '/:id' },
      { file: 'routes/probEntries.js', line: 26, endLine: 33, method: 'DELETE', path: '/:id' },
    ],
    mount: { file: 'index.js', line: 79, prefix: '/api/prob-entries' },
    currentLock: 'none',
    currentLockEvidence: 'probEntries.js:8-24,26-33 无 writeLock 调用',
    wiring: 'direct',
    wiringLabel: '可直接接线',
    wiringNote: 'routes/probEntries.js 无他人独占；C 可直接在 :8 与 :26 两条路由包裹同一 scope（PUT 可用 body/header 幂等键，DELETE 仅 header）。',
    note: '同一 scope 覆盖 PUT/DELETE；CN-R5 文本将 /api/prob-entries PUT/DELETE 合为一类。',
  },
  // ── 8. 分类更新 ───────────────────────────────────────────────────────────────
  {
    id: 'category.update',
    method: 'PUT',
    path: '/api/categories/:key',
    level: 'project',
    lockScope: 'category',
    keyHint: '项目级：category',
    idempotency: IDEM_BOTH,
    conflict: 409,
    conflictCode: 'write_conflict',
    conflictResponse: CONFLICT_BODY,
    queue: 'reject',
    source: 'routes/categories.js:123-146',
    routes: [{ file: 'routes/categories.js', line: 123, endLine: 146, method: 'PUT', path: '/:key' }],
    mount: { file: 'index.js', line: 69, prefix: '/api/categories' },
    currentLock: 'none',
    currentLockEvidence: 'categories.js:123-146 无 writeLock 调用',
    wiring: 'direct',
    wiringLabel: '可直接接线',
    wiringNote: 'routes/categories.js 无他人独占；C 可直接在 :123 包裹，project 级 category 锁。',
    note: '分类 schema/列/编辑器配置更新；锁内完成 UPDATE 与返回。',
  },
  // ── 9. 备份恢复 ───────────────────────────────────────────────────────────────
  {
    id: 'backup.restore',
    method: 'POST',
    path: '/api/backups/restore',
    level: 'project',
    lockScope: 'backup',
    keyHint: '项目级：backup（restore 与 import-json 共用；迁移后替换现有 backup:restore 键，不叠加）',
    idempotency: IDEM_BOTH,
    conflict: 409,
    conflictCode: 'write_conflict',
    conflictResponse: CONFLICT_BODY,
    queue: 'reject',
    source: 'routes/backup.js:17-39',
    routes: [{ file: 'routes/backup.js', line: 17, endLine: 39, method: 'POST', path: '/restore' }],
    mount: { file: 'index.js', line: 76, prefix: '/api/backups' },
    currentLock: 'acquireWriteLock',
    currentLockEvidence: 'backup.js:25 acquireWriteLock(project, "backup:restore")；:27 409 conflictPayload；:37 releaseWriteLock',
    lockLines: [
      { line: 25, pattern: 'acquireWriteLock' },
      { line: 37, pattern: 'releaseWriteLock' },
    ],
    wiring: 'handoff',
    wiringLabel: '待 CS·CT·CU 移交',
    wiringNote: 'routes/backup.js 由 CS/CT/CU 独占（AB-PLAN-114 提交 8b600b3 已接线 acquireWriteLock）；移交后如需统一为 wrapper，应替换 :23-38 的锁代码而非叠加，避免同键自冲突。',
    note: '当前已具备写锁 + 写前快照（backup.js:31）；本表声明其 scope/幂等/409 口径，便于统一迁移。',
  },
  // ── 10. 备份 JSON 导入 ────────────────────────────────────────────────────────
  {
    id: 'backup.import',
    method: 'POST',
    path: '/api/backups/import-json',
    level: 'project',
    lockScope: 'backup',
    keyHint: '项目级：backup（与 backup.restore 共用；迁移后替换现有 backup:import-json 键，不叠加）',
    idempotency: IDEM_BOTH,
    conflict: 409,
    conflictCode: 'write_conflict',
    conflictResponse: CONFLICT_BODY,
    queue: 'reject',
    source: 'routes/backup.js:42-65',
    routes: [{ file: 'routes/backup.js', line: 42, endLine: 65, method: 'POST', path: '/import-json' }],
    mount: { file: 'index.js', line: 76, prefix: '/api/backups' },
    currentLock: 'acquireWriteLock',
    currentLockEvidence: 'backup.js:48 acquireWriteLock(project, "backup:import-json")；:50 409 conflictPayload；:63 releaseWriteLock',
    lockLines: [
      { line: 48, pattern: 'acquireWriteLock' },
      { line: 63, pattern: 'releaseWriteLock' },
    ],
    wiring: 'handoff',
    wiringLabel: '待 CS·CT·CU 移交',
    wiringNote: 'routes/backup.js 由 CS/CT/CU 独占（AB-PLAN-114 提交 8b600b3 已接线 acquireWriteLock）；移交后如需统一为 wrapper，应替换 :46-64 的锁代码而非叠加。',
    note: '当前已具备写锁；confirm/schema_version 校验错误仍 400 的既有语义不变。',
  },
  // ── 11. 存档导入 ──────────────────────────────────────────────────────────────
  {
    id: 'save.import',
    method: 'POST',
    path: '/api/saves/import',
    level: 'global',
    lockScope: 'save',
    keyHint: '全局级：__global__|save（CN-R12：存档目录 saveDirOf 忽略 projectPath，多项目共享同一目录）',
    idempotency: IDEM_BOTH,
    conflict: 409,
    conflictCode: 'write_conflict',
    conflictResponse: CONFLICT_BODY,
    queue: 'reject',
    source: 'routes/saves.js:158-171',
    routes: [{ file: 'routes/saves.js', line: 158, endLine: 171, method: 'POST', path: '/import' }],
    mount: { file: 'index.js', line: 82, prefix: '/api/saves' },
    currentLock: 'none',
    currentLockEvidence: 'saves.js:158-171 无 writeLock 调用（同文件 restore 锁在 :104）',
    wiring: 'pending_c',
    wiringLabel: '待 C 定版',
    wiringNote: 'routes/saves.js 无他人独占，但 saveDirOf 忽略 projectPath（CN-R12）；采用全局级锁（__global__|save）还是先做项目隔离需 C 定版，确定后可直接在 :158 包裹。',
    note: '全局级锁跨项目互斥；是否保留全局豁免需在 CN-R12 口径中一并确认。',
  },
  // ── 12. 存档删除 ──────────────────────────────────────────────────────────────
  {
    id: 'save.delete',
    method: 'DELETE',
    path: '/api/saves/:name',
    level: 'global',
    lockScope: 'save',
    keyHint: '全局级：__global__|save（与 save.import 共用）',
    idempotency: IDEM_HEADER,
    conflict: 409,
    conflictCode: 'write_conflict',
    conflictResponse: CONFLICT_BODY,
    queue: 'reject',
    source: 'routes/saves.js:174-183',
    routes: [{ file: 'routes/saves.js', line: 174, endLine: 183, method: 'DELETE', path: '/:name' }],
    mount: { file: 'index.js', line: 82, prefix: '/api/saves' },
    currentLock: 'none',
    currentLockEvidence: 'saves.js:174-183 无 writeLock 调用',
    wiring: 'pending_c',
    wiringLabel: '待 C 定版',
    wiringNote: '真实路由为 DELETE /api/saves/:name（CN-R5 文本 /api/saves/:name/delete 为旧口径）；全局级锁范围同 save.import 待 C 定版，确定后可直接在 :174 包裹。',
    note: '删除前先备份（saves.js:179）；锁内完成备份与 unlink，避免与 import/restore 交错。',
  },
  // ── 13. 媒体索引重建 ──────────────────────────────────────────────────────────
  {
    id: 'media.index',
    method: 'POST',
    path: '/api/media/index',
    level: 'project',
    lockScope: 'media',
    keyHint: '项目级：media',
    idempotency: IDEM_BOTH,
    conflict: 409,
    conflictCode: 'write_conflict',
    conflictResponse: CONFLICT_BODY,
    queue: 'reject',
    source: 'routes/media.js:117',
    routes: [{ file: 'routes/media.js', line: 117, endLine: 117, method: 'POST', path: '/index' }],
    mount: { file: 'index.js', line: 77, prefix: '/api/media' },
    currentLock: 'none',
    currentLockEvidence: 'media.js:117 单行路由，无 writeLock 调用',
    wiring: 'direct',
    wiringLabel: '可直接接线',
    wiringNote: 'routes/media.js 无他人独占；C 可直接在 :117 包裹，project 级 media 锁。',
    note: '单行路由 r.post("/index", ... => indexMedia(project, db))，可改为块体包裹。',
  },
  // ── 14. 搜索索引重建 ──────────────────────────────────────────────────────────
  {
    id: 'search.reindex',
    method: 'POST',
    path: '/api/search/reindex',
    level: 'project',
    lockScope: 'search',
    keyHint: '项目级：search',
    idempotency: IDEM_BOTH,
    conflict: 409,
    conflictCode: 'write_conflict',
    conflictResponse: CONFLICT_BODY,
    queue: 'wait',
    queueTimeoutMs: 5000,
    source: 'routes/search.js:137',
    routes: [{ file: 'routes/search.js', line: 137, endLine: 137, method: 'POST', path: '/reindex' }],
    mount: { file: 'index.js', line: 86, prefix: '/api/search' },
    currentLock: 'none',
    currentLockEvidence: 'search.js:137 单行路由，无 writeLock 调用',
    wiring: 'direct',
    wiringLabel: '可直接接线',
    wiringNote: 'routes/search.js 无他人独占；C 可直接在 :137 包裹，queue=wait 排队重建（默认 5s 超时，超时仍 409）。',
    note: '单行路由 r.post("/reindex", ... => rebuildSearchBlobs(db, project.id))。',
  },
  // ── 15. 项目登记增删 ──────────────────────────────────────────────────────────
  {
    id: 'project.ops',
    method: 'POST/DELETE',
    path: '/api/projects',
    level: 'global',
    lockScope: 'project',
    keyHint: '全局级：__global__|project（POST /api/projects 创建时无 project 上下文，锁项目注册库）',
    idempotency: IDEM_BOTH,
    conflict: 409,
    conflictCode: 'write_conflict',
    conflictResponse: CONFLICT_BODY,
    queue: 'reject',
    source: 'routes/project.js:35-46,48-53',
    routes: [
      { file: 'routes/project.js', line: 35, endLine: 46, method: 'POST', path: '/' },
      { file: 'routes/project.js', line: 48, endLine: 53, method: 'DELETE', path: '/:id' },
    ],
    mount: { file: 'index.js', line: 68, prefix: '/api/projects' },
    currentLock: 'none',
    currentLockEvidence: 'project.js:35-46,48-53 无 writeLock 调用（仅 legacy import :76/:80 有锁）',
    wiring: 'pending_c',
    wiringLabel: '待 C 定版',
    wiringNote: 'routes/project.js 由 CS/CT/CU 独占，且 POST /api/projects 无项目上下文；全局注册库锁（__global__|project）与幂等键来源需 C 定版，移交后再接线。',
    note: '同一 scope 覆盖 POST /api/projects 与 DELETE /api/projects/:id；不影响 project.js:64 的 legacy import 锁。',
  },
]);

/** id → scope 定义（只读）。 */
export const WRITE_SCOPE_BY_ID = new Map(WRITE_SCOPE_REGISTRY.map((s) => [s.id, s]));

/** BS 既有已接入写锁的三入口（零回归基线，仅声明供测试/报告核对）。 */
export const EXISTING_LOCKED_ENTRIES = Object.freeze([
  {
    id: 'asset.update',
    method: 'PUT',
    path: '/api/assets/:id',
    source: 'routes/assets.js:265-364',
    lockSource: 'routes/assets.js:277',
    lockKey: 'asset:{id}',
    owner: 'PUT /api/assets/${id}',
    note: 'BS AB-PLAN-87 既有锁：acquireWriteLock(project, `asset:${assetId}`) + expected_hash + 幂等键。',
  },
  {
    id: 'import',
    method: 'POST',
    path: '/api/import',
    source: 'routes/import.js:48-106',
    lockSource: 'routes/import.js:62,66',
    lockKey: 'import',
    owner: 'POST /api/import',
    note: 'BS AB-PLAN-87 既有锁：acquireWriteLock/Async(project, "import") + 幂等键 + strict preflight。',
  },
  {
    id: 'save.restore',
    method: 'POST',
    path: '/api/saves/:name/restore',
    source: 'routes/saves.js:91-141',
    lockSource: 'routes/saves.js:104',
    lockKey: 'save:{name}',
    owner: 'POST /api/saves/${name}/restore',
    note: 'BS AB-PLAN-87 既有锁：acquireWriteLock(project, `save:${name}`) + 幂等键 + 写前快照。',
  },
]);

/** 校验注册表完整性（可传入自定义列表用于反例测试）。 */
export function validateRegistry(list = WRITE_SCOPE_REGISTRY) {
  const errors = [];
  if (!Array.isArray(list)) return { ok: false, errors: ['注册表不是数组'] };
  if (list.length !== 15) errors.push(`注册表应为 15 项，实际 ${list.length}`);
  const ids = new Set();
  const levels = new Set();
  const wirings = new Set();
  const required = [
    'id', 'method', 'path', 'level', 'lockScope', 'keyHint', 'idempotency',
    'conflictCode', 'conflictResponse', 'queue', 'source', 'wiring', 'wiringLabel',
    'wiringNote', 'currentLock', 'currentLockEvidence',
  ];
  for (const s of list) {
    if (!s || typeof s !== 'object') { errors.push('存在非对象条目'); continue; }
    for (const f of required) {
      if (s[f] === undefined || s[f] === null || String(s[f]).trim() === '') errors.push(`字段缺失：${s.id || '(无 id)'}.${f}`);
    }
    if (!s.id || ids.has(s.id)) errors.push(`id 缺失或重复：${s.id}`);
    ids.add(s.id);
    if (!['asset', 'project', 'global'].includes(s.level)) errors.push(`level 非法：${s.id}=${s.level}`);
    levels.add(s.level);
    if (s.conflict !== 409) errors.push(`conflict 应为 409：${s.id}`);
    if (s.conflictCode !== 'write_conflict') errors.push(`conflictCode 应为 write_conflict：${s.id}`);
    if (!['reject', 'wait'].includes(s.queue)) errors.push(`queue 非法：${s.id}=${s.queue}`);
    if (s.queue === 'wait' && !(Number(s.queueTimeoutMs) > 0)) errors.push(`wait 需正数 queueTimeoutMs：${s.id}`);
    if (!WIRING[s.wiring]) errors.push(`wiring 非法：${s.id}=${s.wiring}`);
    else if (s.wiringLabel !== WIRING[s.wiring].label) errors.push(`wiringLabel 与 wiring 不一致：${s.id}`);
    wirings.add(s.wiring);
    if (!Array.isArray(s.routes) || !s.routes.length) errors.push(`routes 缺失：${s.id}`);
    else {
      for (const rt of s.routes) {
        if (!rt.file || !Number.isInteger(rt.line) || !Number.isInteger(rt.endLine) || rt.line > rt.endLine || !rt.method || !rt.path) {
          errors.push(`routes 项不完整：${s.id}`);
        }
      }
    }
    if (!s.mount || !s.mount.file || !Number.isInteger(s.mount.line) || !s.mount.prefix) errors.push(`mount 不完整：${s.id}`);
    if (!['none', 'acquireWriteLock'].includes(s.currentLock)) errors.push(`currentLock 非法：${s.id}`);
    if (s.currentLock === 'acquireWriteLock' && (!Array.isArray(s.lockLines) || !s.lockLines.length)) errors.push(`已接线项缺 lockLines：${s.id}`);
  }
  if (list.length === 15) {
    for (const lv of ['asset', 'project', 'global']) if (!levels.has(lv)) errors.push(`缺少 level=${lv}`);
    for (const w of ['direct', 'handoff', 'pending_c']) if (!wirings.has(w)) errors.push(`缺少接线分类 ${w}`);
  }
  return { ok: errors.length === 0, errors };
}

function renderLockScope(def, ctx = {}) {
  const c = ctx && typeof ctx === 'object' ? ctx : {};
  if (typeof c.key === 'string' && c.key.trim()) return c.key.trim();
  return String(def.lockScope).replace(/\{(\w+)\}/g, (_, name) => {
    let v = c[name];
    if (v === undefined && name === 'bizKey') v = c.biz_key;
    if (v === undefined && name === 'id') v = c.assetId ?? c.asset_id;
    if (v === undefined || v === null || String(v).trim() === '') {
      const err = new Error(`写 scope ${def.id} 缺少锁键字段：${name}`);
      err.code = 'missing_write_scope_key';
      err.status = 400;
      err.scope_id = def.id;
      err.field = name;
      throw err;
    }
    return String(v).trim();
  });
}

function buildOpts(def, ctx = {}) {
  const c = ctx && typeof ctx === 'object' ? ctx : {};
  const opts = {
    mode: def.queue === 'wait' ? 'wait' : 'reject',
    owner: c.owner || `writeScope:${def.id}`,
  };
  if (c.ttlMs !== undefined) opts.ttlMs = c.ttlMs;
  if (def.queue === 'wait') opts.timeoutMs = c.timeoutMs !== undefined ? c.timeoutMs : def.queueTimeoutMs;
  return opts;
}

/** 解析 scope：返回定义、用于 BS 锁的项目（global 用 GLOBAL_PROJECT）、规范化 scope 与完整锁键。 */
export function resolveScope(scopeId, project, ctx = {}) {
  const def = WRITE_SCOPE_BY_ID.get(scopeId);
  if (!def) {
    const err = new Error(`未知写 scope：${scopeId}`);
    err.code = 'unknown_write_scope';
    err.status = 400;
    err.scope_id = scopeId;
    throw err;
  }
  const scope = renderLockScope(def, ctx);
  let lockProject;
  if (def.level === 'global') {
    lockProject = GLOBAL_PROJECT;
  } else {
    const pid = project && typeof project === 'object' ? project.id : project;
    if (!pid) {
      const err = new Error(`写 scope ${scopeId} 缺少项目上下文`);
      err.code = 'missing_write_project';
      err.status = 400;
      err.scope_id = scopeId;
      throw err;
    }
    lockProject = project && typeof project === 'object' ? project : { id: String(pid) };
  }
  return { def, project: lockProject, scope, lock_key: writeLockKey(lockProject, scope) };
}

/** 取某 scope 的完整锁键（供路由/测试核对，不取锁）。 */
export function scopeKeyOf(scopeId, project, ctx = {}) {
  return resolveScope(scopeId, project, ctx).lock_key;
}

/**
 * 声明式写锁包装器（async）：复用 BS withWriteLock。
 *   withScopedWriteLock(scopeId, project, ctx, fn) 或 withScopedWriteLock(scopeId, project, fn)
 * 冲突原样抛出 BS 的 409（err.code='write_conflict', err.status=409, lock_key/lock/retry_after_ms）；
 * fn 抛错/返回均由 BS finally 释放锁，不重复实现锁。
 */
export async function withScopedWriteLock(scopeId, project, ctx, fn) {
  if (typeof ctx === 'function' && fn === undefined) { fn = ctx; ctx = {}; }
  if (typeof fn !== 'function') {
    const err = new Error('withScopedWriteLock 需要业务函数 fn');
    err.code = 'invalid_write_scope_fn';
    err.status = 400;
    throw err;
  }
  const { def, project: lockProject, scope } = resolveScope(scopeId, project, ctx);
  return withWriteLock(lockProject, scope, buildOpts(def, ctx), fn);
}

/**
 * 同步取锁薄封装（透传 BS acquireWriteLock）：供现有同步 withProject 回调路由一行接线。
 * 排队策略（queue='wait'）的 scope 需使用 async 的 withScopedWriteLock。
 */
export function acquireScopedWriteLock(scopeId, project, ctx = {}) {
  const { def, project: lockProject, scope } = resolveScope(scopeId, project, ctx);
  if (def.queue === 'wait') {
    const err = new Error(`scope ${scopeId} 为排队策略（wait），请使用 withScopedWriteLock（async）`);
    err.code = 'scope_requires_async';
    err.status = 400;
    throw err;
  }
  return acquireWriteLock(lockProject, scope, buildOpts(def, ctx));
}

/** 释放写锁薄封装（透传 BS releaseWriteLock，幂等）。 */
export function releaseScopedWriteLock(lock) {
  return releaseWriteLock(lock);
}

export default {
  WIRING,
  GLOBAL_PROJECT,
  WRITE_SCOPE_REGISTRY,
  WRITE_SCOPE_BY_ID,
  EXISTING_LOCKED_ENTRIES,
  validateRegistry,
  resolveScope,
  scopeKeyOf,
  withScopedWriteLock,
  acquireScopedWriteLock,
  releaseScopedWriteLock,
};
