// tests/write_scope_matrix.test.mjs — 会话 CY（AB-PLAN-119 / AB-REQ-123 / A225 / AB-071）：
// CN-R5 写锁覆盖矩阵契约测试。端口 5197，隔离临时项目（os.tmpdir()），不写真实库、不重启 5280。
//
// 覆盖：
//   CY1 注册表结构：15 项、三级 scope、幂等键/409/排队策略、三类接线标注齐全；
//   CY2 真实源码逐项核对：routes 文件:行号确实是对应 r.<method>('<path>') 声明，
//       index.js 挂载行一致，currentLock 状态与路由段内实际 writeLock 调用一致；
//   CY3 包装器契约：withScopedWriteLock 互斥 409 / FIFO 排队 / 超时 409 / finally 释放 /
//       全局级跨项目互斥 / 资产级与既有 PUT asset 同键互斥 / 透传 BS owner+ttl；
//   CY4 既有三入口零回归（隔离 5197 进程内服务 + 共享 BS 锁模块）：PUT asset / POST import /
//       POST saves/:name/restore 持锁期间真实 HTTP 409 write_conflict，释放后恢复原语义。
//
// 用法：node asset-board/tests/write_scope_matrix.test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER_SRC = path.resolve(HERE, '..', 'server', 'src');
const CORE = path.join(SERVER_SRC, 'core');
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const PORT = Number(process.env.WRITE_SCOPE_PORT || 5197);

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? ' :: ' + extra : ''}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 隔离临时项目（不读写真实项目库）
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-cy-'));
const PROJECT_PATH = path.join(DATA_DIR, 'proj');
fs.mkdirSync(PROJECT_PATH, { recursive: true });
process.env.PORT = String(PORT);
process.env.ASSETBOARD_DATA_DIR = DATA_DIR;
process.env.ASSETBOARD_SAVE_DIR = path.join(DATA_DIR, 'saves');
process.env.ASSETBOARD_TOKEN = '';

function portOccupied(port) {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(true));
    s.once('listening', () => s.close(() => resolve(false)));
    s.listen(port, '127.0.0.1');
  });
}

const readSrc = (rel) => fs.readFileSync(path.join(SERVER_SRC, rel), 'utf8').split(/\r?\n/);
const normPath = (p) => String(p).replace(/\/+$/, '') || '/';

// ---------- CY1. 注册表结构 ----------
async function testRegistry() {
  console.log('[CY1] 注册表结构与接线标注');
  const mod = await import(pathToFileURL(path.join(CORE, 'writeScope.js')).href);
  const { WRITE_SCOPE_REGISTRY: reg, WIRING, validateRegistry } = mod;

  const v = validateRegistry();
  ok('注册表校验通过（15 项字段完整）', v.ok === true, JSON.stringify(v.errors));
  ok('注册表恰 15 项', reg.length === 15, `len=${reg.length}`);

  const expectedIds = [
    'asset.create', 'asset.batch', 'asset.delete',
    'config.update', 'config.rollback',
    'prob.entry.create', 'prob.entries.mutate',
    'category.update',
    'backup.restore', 'backup.import',
    'save.import', 'save.delete',
    'media.index', 'search.reindex', 'project.ops',
  ];
  ok('15 类入口 id 与 CN-R5 清单一一对应', expectedIds.every((id) => reg.some((s) => s.id === id)) && new Set(reg.map((s) => s.id)).size === 15);

  const levels = reg.reduce((m, s) => { m[s.level] = (m[s.level] || 0) + 1; return m; }, {});
  ok('覆盖资产级/项目级/全局级', levels.asset >= 2 && levels.project >= 8 && levels.global >= 3, JSON.stringify(levels));

  const wiringCounts = reg.reduce((m, s) => { m[s.wiring] = (m[s.wiring] || 0) + 1; return m; }, {});
  ok('三类接线标注齐全', wiringCounts.direct >= 1 && wiringCounts.handoff >= 1 && wiringCounts.pending_c >= 1, JSON.stringify(wiringCounts));
  ok('三类接线中文标注与 WIRING 常量一致',
    reg.every((s) => s.wiringLabel === WIRING[s.wiring].label)
    && WIRING.direct.label === '可直接接线'
    && WIRING.handoff.label === '待 CS·CT·CU 移交'
    && WIRING.pending_c.label === '待 C 定版');

  ok('全部 conflict=409 / conflictCode=write_conflict', reg.every((s) => s.conflict === 409 && s.conflictCode === 'write_conflict'));
  ok('全部声明幂等键来源（BS idempotencyKeyOf）', reg.every((s) => /Idempotency-Key/.test(s.idempotency) && /idempotencyKeyOf/.test(s.idempotency)));
  ok('排队策略仅 reject/wait 且 wait 带超时', reg.every((s) => ['reject', 'wait'].includes(s.queue) && (s.queue !== 'wait' || s.queueTimeoutMs > 0)));
  ok('wait 策略项为 asset.batch 与 search.reindex', reg.filter((s) => s.queue === 'wait').map((s) => s.id).sort().join(',') === 'asset.batch,search.reindex');

  const wired = reg.filter((s) => s.currentLock === 'acquireWriteLock').map((s) => s.id).sort();
  ok('currentLock 实测已接线项为 backup.restore/backup.import', wired.join(',') === 'backup.import,backup.restore', wired.join(','));
  ok('每个条目均带 wiringNote 与 source', reg.every((s) => s.wiringNote && s.source && s.routes && s.routes.length > 0));

  // validateRegistry 反例：篡改字段应报错
  const bad = validateRegistry([{ id: 'x', method: 'GET', path: '/x', level: 'bad', lockScope: 'x', keyHint: '', idempotency: '', conflict: 500, conflictCode: 'x', queue: 'wait', source: 's', wiring: 'nope', wiringLabel: 'x', wiringNote: '', currentLock: 'weird', currentLockEvidence: '' }]);
  ok('validateRegistry 能识别非法条目', bad.ok === false && bad.errors.length >= 5, JSON.stringify(bad.errors));
}

// ---------- CY2. 真实路由源码行号逐项核对 ----------
async function testSourceLines() {
  console.log('[CY2] 真实路由源码行号逐项核对');
  const mod = await import(pathToFileURL(path.join(CORE, 'writeScope.js')).href);
  const { WRITE_SCOPE_REGISTRY: reg, EXISTING_LOCKED_ENTRIES } = mod;
  const indexLines = readSrc('index.js');

  let routeLinesOk = 0, mountOk = 0, lockStateOk = 0;
  for (const s of reg) {
    // 1) 每条 route 的 file:line 必须是 r.<method>('<path>') 声明行，endLine 落在文件范围内
    for (const rt of s.routes) {
      const lines = readSrc(rt.file);
      const line = lines[rt.line - 1] || '';
      const re = new RegExp('^\\s*r\\.' + rt.method.toLowerCase() + '\\(\\s*[\'"]' + rt.path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[\'"]');
      const good = re.test(line) && rt.endLine >= rt.line && rt.endLine <= lines.length;
      if (!good) console.log(`    [route mismatch] ${s.id} ${rt.file}:${rt.line} => ${line.trim()}`);
      routeLinesOk += good ? 1 : 0;
    }
    // 2) 对外 path 与挂载前缀一致
    const mountLine = indexLines[s.mount.line - 1] || '';
    const mountGood = mountLine.includes(`app.use('${s.mount.prefix}'`);
    if (!mountGood) console.log(`    [mount mismatch] ${s.id} index.js:${s.mount.line} => ${mountLine.trim()}`);
    mountOk += mountGood ? 1 : 0;
    // 单路由条目：mount.prefix + route.path 应等于对外 path
    if (s.routes.length === 1) {
      const full = normPath(s.mount.prefix + s.routes[0].path);
      const pathGood = full === normPath(s.path) && s.path.startsWith(s.mount.prefix);
      if (!pathGood) console.log(`    [path mismatch] ${s.id} path=${s.path} full=${full}`);
      mountOk += pathGood ? 1 : 0;
    }

    // 3) currentLock 与路由处理段内的实际 writeLock 调用一致
    let lockGood = true;
    for (const rt of s.routes) {
      const lines = readSrc(rt.file);
      const block = lines.slice(rt.line - 1, rt.endLine).join('\n');
      if (s.currentLock === 'none') {
        if (/(acquireWriteLock|withWriteLock|withScopedWriteLock|acquireScopedWriteLock)/.test(block)) {
          lockGood = false;
          console.log(`    [lock mismatch] ${s.id} ${rt.file}:${rt.line}-${rt.endLine} 段内出现 writeLock 调用但声明 none`);
        }
      } else {
        if (!/acquireWriteLock/.test(block)) lockGood = false;
      }
    }
    if (s.currentLock === 'acquireWriteLock') {
      for (const ll of s.lockLines || []) {
        const line = (readSrc(s.routes[0].file)[ll.line - 1]) || '';
        if (!line.includes(ll.pattern)) { lockGood = false; console.log(`    [lock line mismatch] ${s.id} ${ll.line} => ${line.trim()}`); }
      }
    }
    lockStateOk += lockGood ? 1 : 0;
  }
  const totalRoutes = reg.reduce((n, s) => n + s.routes.length, 0);
  ok(`15 项 ${totalRoutes} 条路由声明行号与源码逐行一致`, routeLinesOk === totalRoutes, `${routeLinesOk}/${totalRoutes}`);
  ok('15 项挂载行/对外路径与 index.js 一致', mountOk === 15 + reg.filter((s) => s.routes.length === 1).length, `ok=${mountOk}`);
  ok('15 项 currentLock 声明与路由段实际调用一致', lockStateOk === 15, `${lockStateOk}/15`);

  // 既有三入口基线：源码行仍调用 acquireWriteLock，writeLock.js 导出未被破坏
  const wlSrc = fs.readFileSync(path.join(CORE, 'writeLock.js'), 'utf8');
  ok('writeLock.js 既有 API 导出完整（未改锁实现）',
    [/export (async )?function withWriteLock\b/, /export function acquireWriteLock\b/, /export function acquireWriteLockAsync\b/, /export function releaseWriteLock\b/, /export function verifyExpectedHash\b/, /export function beginIdempotent\b/].every((re) => re.test(wlSrc)));
  let baseOk = true;
  for (const e of EXISTING_LOCKED_ENTRIES) {
    const lines = readSrc(e.source.split(':')[0]);
    const lockLines = String(e.lockSource).split(':')[1].split(',').map(Number);
    for (const n of lockLines) {
      if (!(lines[n - 1] || '').includes('acquireWriteLock')) { baseOk = false; console.log(`    [baseline mismatch] ${e.id} ${e.lockSource} line ${n}`); }
    }
  }
  ok('既有三入口源码锁调用位置未漂移', baseOk === true);
}

// ---------- CY3. 包装器契约 ----------
async function testWrapper() {
  console.log('[CY3] withScopedWriteLock / acquireScopedWriteLock 契约');
  const mod = await import(pathToFileURL(path.join(CORE, 'writeScope.js')).href);
  const wl = await import(pathToFileURL(path.join(CORE, 'writeLock.js')).href);
  const {
    withScopedWriteLock, acquireScopedWriteLock, releaseScopedWriteLock,
    scopeKeyOf, resolveScope, GLOBAL_PROJECT, WRITE_SCOPE_REGISTRY,
  } = mod;
  const project = { id: 'proj-cy', path: PROJECT_PATH };
  const other = { id: 'proj-cy-other', path: PROJECT_PATH };
  wl.clearWriteLocks();

  // 锁键生成
  ok('asset.delete 锁键 = <project>|asset:<id>', scopeKeyOf('asset.delete', project, { id: 'a1' }) === 'proj-cy|asset:a1', scopeKeyOf('asset.delete', project, { id: 'a1' }));
  ok('asset.create 锁键按 category+bizKey', scopeKeyOf('asset.create', project, { category: 'item', bizKey: 'sword' }) === 'proj-cy|asset:create:item:sword');
  ok('config.update/rollback 共用 project 级 config 锁', scopeKeyOf('config.update', project) === 'proj-cy|config' && scopeKeyOf('config.rollback', project) === 'proj-cy|config');
  ok('prob 两类入口共用 project 级 prob 锁', scopeKeyOf('prob.entry.create', project) === 'proj-cy|prob' && scopeKeyOf('prob.entries.mutate', project) === 'proj-cy|prob');
  ok('save.import 为全局级锁（__global__|save）', scopeKeyOf('save.import', project) === '__global__|save' && scopeKeyOf('save.delete', other) === '__global__|save');
  ok('project.ops 为全局级锁（__global__|project）', scopeKeyOf('project.ops', project) === '__global__|project');
  ok('resolveScope 对 global 返回 GLOBAL_PROJECT', resolveScope('save.import', project).project === GLOBAL_PROJECT);

  // 互斥：同 scope 并发第二次 409 write_conflict
  const first = withScopedWriteLock('asset.delete', project, { id: 'a1', owner: 'cy-first' }, async () => {
    await sleep(60);
    return 'first';
  });
  await sleep(10);
  let conflict = null;
  try { await withScopedWriteLock('asset.delete', project, { id: 'a1' }, async () => 'second'); }
  catch (e) { conflict = e; }
  ok('同 scope 并发互斥（第二次 409 write_conflict）', conflict && conflict.code === 'write_conflict' && conflict.status === 409, conflict && conflict.code);
  ok('409 带 lock_key/lock/retry_after_ms', !!(conflict && conflict.lock_key === 'proj-cy|asset:a1' && conflict.lock && conflict.lock.owner === 'cy-first' && conflict.retry_after_ms > 0));
  ok('首次执行成功返回', (await first) === 'first');

  // 释放后可重获（无泄漏）
  const again = await withScopedWriteLock('asset.delete', project, { id: 'a1' }, async () => 're-acquired');
  ok('锁释放后可重获（无泄漏）', again === 're-acquired' && wl.getActiveWriteLocks(project).length === 0);

  // fn 抛错也释放
  let threw = false;
  try { await withScopedWriteLock('config.update', project, {}, async () => { throw new Error('boom'); }); } catch (e) { threw = e.message === 'boom'; }
  ok('fn 抛错后锁已释放', threw && wl.getActiveWriteLocks(project).length === 0);

  // 不同 scope 互不阻塞
  const [r1, r2] = await Promise.all([
    withScopedWriteLock('asset.delete', project, { id: 'b1' }, async () => { await sleep(20); return 'x'; }),
    withScopedWriteLock('asset.delete', project, { id: 'b2' }, async () => 'y'),
  ]);
  ok('不同资产锁互不阻塞', r1 === 'x' && r2 === 'y');

  // 共用 scope 的跨操作互斥：config.update 持锁 → config.rollback 409
  let sharedConflict = null;
  const holdConfig = withScopedWriteLock('config.update', project, { owner: 'cfg' }, async () => { await sleep(50); return 'cfg-done'; });
  await sleep(10);
  try { await withScopedWriteLock('config.rollback', project, {}, async () => 'rb'); } catch (e) { sharedConflict = e; }
  ok('config.update 持锁期间 config.rollback 409（共用 config scope）', sharedConflict && sharedConflict.code === 'write_conflict' && sharedConflict.status === 409);
  await holdConfig;

  // FIFO 排队（wait）：asset.batch
  const order = [];
  const statsBefore = wl.getWriteLockStats();
  const w1 = withScopedWriteLock('asset.batch', project, { owner: 'batch-1' }, async () => {
    order.push('1-start'); await sleep(70); order.push('1-end'); return 'w1';
  });
  await sleep(15);
  const w2 = withScopedWriteLock('asset.batch', project, { owner: 'batch-2' }, async () => {
    order.push('2-start'); return 'w2';
  });
  const [o1, o2] = await Promise.all([w1, w2]);
  ok('wait 模式 FIFO 排队（先后完成且顺序正确）', o1 === 'w1' && o2 === 'w2' && order.join(',') === '1-start,1-end,2-start', order.join(','));
  ok('排队计数透传 BS stats（queued 增加）', wl.getWriteLockStats().queued > statsBefore.queued);

  // wait 超时仍 409 且 timed_out=true（透传 BS timeoutMs）
  let timeoutErr = null;
  const wHold = withScopedWriteLock('search.reindex', project, { owner: 'reindex-hold' }, async () => { await sleep(100); return 'held'; });
  await sleep(10);
  try { await withScopedWriteLock('search.reindex', project, { timeoutMs: 25 }, async () => 'late'); }
  catch (e) { timeoutErr = e; }
  ok('wait 超时返回 409 timed_out', timeoutErr && timeoutErr.status === 409 && timeoutErr.code === 'write_conflict' && timeoutErr.timed_out === true);
  await wHold;

  // 全局级跨项目互斥：两个不同 project 写同一 save 锁冲突
  let globalErr = null;
  const g1 = withScopedWriteLock('save.import', project, { owner: 'save-a' }, async () => { await sleep(50); return 'ok'; });
  await sleep(10);
  try { await withScopedWriteLock('save.import', other, {}, async () => 'other'); } catch (e) { globalErr = e; }
  ok('全局级 save 锁跨项目互斥（__global__|save）', globalErr && globalErr.code === 'write_conflict' && globalErr.lock_key === '__global__|save');
  await g1;

  // 资产级锁与 BS 既有 PUT asset 同键互斥
  let interop1 = null;
  const putHold = wl.withWriteLock(project, 'asset:x9', {}, async () => { await sleep(50); return 'put'; });
  await sleep(10);
  try { await withScopedWriteLock('asset.delete', project, { id: 'x9' }, async () => 'del'); } catch (e) { interop1 = e; }
  ok('既有 PUT asset 持锁时 asset.delete 409（同键 asset:<id>）', interop1 && interop1.code === 'write_conflict' && interop1.lock_key === 'proj-cy|asset:x9');
  await putHold;
  let interop2 = null;
  const delHold = withScopedWriteLock('asset.delete', project, { id: 'x9' }, async () => { await sleep(50); return 'del'; });
  await sleep(10);
  try { wl.acquireWriteLock(project, 'asset:x9', {}); } catch (e) { interop2 = e; }
  ok('asset.delete 持锁时 BS acquireWriteLock 同键 409', interop2 && interop2.code === 'write_conflict');
  await delHold;

  // 同步薄封装：owner/ttl 透传、释放幂等、wait scope 需 async
  const syncLock = acquireScopedWriteLock('config.update', project, { owner: 'route-owner', ttlMs: 1234 });
  ok('acquireScopedWriteLock 透传 BS owner/ttl', syncLock.owner === 'route-owner' && syncLock.ttl_ms === 1234 && syncLock.scope === 'config');
  ok('releaseScopedWriteLock 幂等', releaseScopedWriteLock(syncLock) === true && releaseScopedWriteLock(syncLock) === false);
  let asyncErr = null;
  try { acquireScopedWriteLock('search.reindex', project, {}); } catch (e) { asyncErr = e; }
  ok('wait scope 调同步取锁返回 scope_requires_async', asyncErr && asyncErr.code === 'scope_requires_async');

  // 错误输入
  let eUnknown = null, eKey = null, eProj = null, eFn = null;
  try { await withScopedWriteLock('nope', project, {}, async () => 1); } catch (e) { eUnknown = e; }
  try { await withScopedWriteLock('asset.delete', project, {}, async () => 1); } catch (e) { eKey = e; }
  try { await withScopedWriteLock('config.update', null, {}, async () => 1); } catch (e) { eProj = e; }
  try { await withScopedWriteLock('config.update', project, {}); } catch (e) { eFn = e; }
  ok('未知 scope 抛 unknown_write_scope', eUnknown && eUnknown.code === 'unknown_write_scope');
  ok('缺锁键字段抛 missing_write_scope_key', eKey && eKey.code === 'missing_write_scope_key' && eKey.field === 'id');
  ok('缺项目上下文抛 missing_write_project', eProj && eProj.code === 'missing_write_project');
  ok('缺 fn 抛 invalid_write_scope_fn', eFn && eFn.code === 'invalid_write_scope_fn');

  ok('注册表冻结不可变（声明式只读）', Object.isFrozen(WRITE_SCOPE_REGISTRY) && WRITE_SCOPE_REGISTRY.length === 15);
  wl.clearWriteLocks();
}

// ---------- CY4. 既有三入口零回归（隔离 5197 进程内服务） ----------
async function testExistingThreeHttp() {
  console.log('[CY4] 既有三入口零回归（隔离 5197 服务）');
  const wl = await import(pathToFileURL(path.join(CORE, 'writeLock.js')).href);
  const base = `http://127.0.0.1:${PORT}`;
  const mod = await import(pathToFileURL(path.join(SERVER_SRC, 'index.js')).href);
  const server = mod.default;

  // 等待服务就绪
  let health = null;
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(base + '/api/health'); if (r.ok) { health = await r.json(); break; } } catch { /* retry */ }
    await sleep(100);
  }
  ok('隔离服务在 5197 启动（health ok）', !!(health && health.success && health.data && health.data.ok), JSON.stringify(health));

  const jpost = async (p, body) => {
    const r = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
    let j = null; try { j = await r.json(); } catch { /* noop */ }
    return { status: r.status, json: j };
  };
  const jput = async (p, body) => {
    const r = await fetch(base + p, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
    let j = null; try { j = await r.json(); } catch { /* noop */ }
    return { status: r.status, json: j };
  };

  // 注册隔离临时项目（也证明 project.ops 路由当前可用）
  const regRes = await jpost('/api/projects', { name: 'cy-write-scope-test', path: PROJECT_PATH });
  const projId = regRes.json && regRes.json.data && regRes.json.data.id;
  ok('隔离临时项目登记成功（POST /api/projects）', regRes.status === 200 && !!projId, JSON.stringify(regRes).slice(0, 300));
  const proj = { id: projId, path: PROJECT_PATH };

  // 1) PUT /api/assets/:id 持锁期间真实 HTTP 409；释放后回到 404（记录不存在）
  const l1 = wl.acquireWriteLock(proj, 'asset:ast_cy', { owner: 'cy-http-test' });
  const putLocked = await jput(`/api/assets/ast_cy?project=${projId}`, { data: {} });
  ok('PUT /api/assets/:id 持锁返回 409 write_conflict', putLocked.status === 409 && putLocked.json && putLocked.json.code === 'write_conflict', JSON.stringify(putLocked).slice(0, 200));
  wl.releaseWriteLock(l1);
  const putFree = await jput(`/api/assets/ast_cy?project=${projId}`, { data: {} });
  ok('PUT /api/assets/:id 释放锁后恢复既有语义（404 无记录）', putFree.status === 404, String(putFree.status));

  // 2) POST /api/import 持锁期间真实 HTTP 409
  const l2 = wl.acquireWriteLock(proj, 'import', { owner: 'cy-http-test' });
  const impLocked = await jpost(`/api/import?project=${projId}`, {});
  ok('POST /api/import 持锁返回 409 write_conflict', impLocked.status === 409 && impLocked.json && impLocked.json.code === 'write_conflict', JSON.stringify(impLocked).slice(0, 200));
  wl.releaseWriteLock(l2);

  // 3) POST /api/saves/:name/restore 持锁期间真实 HTTP 409；释放后 404（备份不存在）
  const l3 = wl.acquireWriteLock(proj, 'save:char_cy.sav', { owner: 'cy-http-test' });
  const resLocked = await jpost(`/api/saves/char_cy.sav/restore?project=${projId}`, { bak_dir: 'saves_x' });
  ok('POST /api/saves/:name/restore 持锁返回 409 write_conflict', resLocked.status === 409 && resLocked.json && resLocked.json.code === 'write_conflict', JSON.stringify(resLocked).slice(0, 200));
  wl.releaseWriteLock(l3);
  const resFree = await jpost(`/api/saves/char_cy.sav/restore?project=${projId}`, { bak_dir: 'saves_x' });
  ok('POST /api/saves/:name/restore 释放锁后恢复既有语义（404 备份不存在）', resFree.status === 404, String(resFree.status));

  // 清理：关闭隔离服务与锁
  wl.clearWriteLocks();
  try { server.closeAllConnections?.(); } catch { /* noop */ }
  await new Promise((resolve) => { try { server.close(() => resolve()); } catch { resolve(); } });
}

(async () => {
  console.log('# 写锁覆盖矩阵 (CY / AB-PLAN-119 / AB-071)');
  if (await portOccupied(PORT)) {
    console.error(`端口 ${PORT} 已被占用，无法启动隔离服务（排队/跳过，不绕过）`);
    process.exit(1);
  }
  await testRegistry();
  await testSourceLines();
  await testWrapper();
  await testExistingThreeHttp();
  console.log(`\n汇总: PASS=${pass} FAIL=${fail}`);
  try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* Windows 句柄未释放时忽略 */ }
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => {
  console.error('测试异常：', e);
  process.exit(1);
});
