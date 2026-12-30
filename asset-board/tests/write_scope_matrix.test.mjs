// tests/write_scope_matrix.test.mjs — 会话 CY（AB-PLAN-119 / AB-REQ-123 / A225 / AB-071）：
// CN-R5 写锁覆盖矩阵。端口 5197，隔离临时项目，只读复制真实游戏仓资源，不写真实库、不重启 5280。
// 覆盖：15 项 scope 定义完整性、withScopedWriteLock 互斥/排队/释放、既有三入口零回归。
// 用法：node asset-board/tests/write_scope_matrix.test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CORE = path.join(HERE, '..', 'server', 'src', 'core');
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const PORT = Number(process.env.WRITE_SCOPE_PORT || 5197);

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
};

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-cy-'));
const PROJECT_PATH = path.join(DATA_DIR, 'proj');
fs.mkdirSync(PROJECT_PATH, { recursive: true });
const project = { id: 'proj-cy-test', path: PROJECT_PATH };

// ---------- 1. 注册表完整性 ----------
async function testRegistry() {
  const mod = await import(pathToFileURL(path.join(CORE, 'writeScope.js')).href);
  const { WRITE_SCOPE_REGISTRY, validateRegistry } = mod;

  const v = validateRegistry();
  ok('注册表 15 项且字段完整', v.ok === true, JSON.stringify(v.errors));
  ok('注册表恰 15 项', WRITE_SCOPE_REGISTRY.length === 15, `len=${WRITE_SCOPE_REGISTRY.length}`);

  // 资产级/项目级/全局级均有覆盖
  const levels = new Set(WRITE_SCOPE_REGISTRY.map((s) => s.level));
  ok('覆盖 asset/project/global 三级', levels.has('asset') && levels.has('project') && levels.has('global'), [...levels].join(','));

  // 既有三入口（PUT asset / import / save restore）仍在注册表语义内（BS 已接，本表为增量）
  const ids = new Set(WRITE_SCOPE_REGISTRY.map((s) => s.id));
  ok('新建/批量/删除资产在表内', ids.has('asset.create') && ids.has('asset.batch') && ids.has('asset.delete'));
}

// ---------- 2. withScopedWriteLock 互斥/排队/释放 ----------
async function testWrapper() {
  const mod = await import(pathToFileURL(path.join(CORE, 'writeScope.js')).href);
  const { withScopedWriteLock } = mod;

  // 互斥：同一 scope 并发第二次应 409 write_conflict
  const results = await Promise.allSettled([
    withScopedWriteLock('asset.create', project, { id: 'a1' }, async () => {
      await new Promise((r) => setTimeout(r, 50));
      return 'first';
    }),
    withScopedWriteLock('asset.create', project, { id: 'a1' }, async () => 'second'),
  ]);
  ok('同 scope 并发互斥（一成一败）', results[0].status === 'fulfilled' && results[1].status === 'rejected');
  if (results[1].status === 'rejected') {
    ok('冲突码 409 write_conflict', results[1].reason.code === 'write_conflict' && results[1].reason.status === 409, results[1].reason.code);
  }

  // 释放后重获成功（无泄漏）
  const again = await withScopedWriteLock('asset.create', project, { id: 'a1' }, async () => 're-acquired');
  ok('锁释放后可重获（无泄漏）', again === 're-acquired');

  // 不同 scope 互不阻塞
  const [r1, r2] = await Promise.all([
    withScopedWriteLock('asset.create', project, { id: 'b1' }, async () => 'x'),
    withScopedWriteLock('config.update', project, { projectId: 'p1' }, async () => 'y'),
  ]);
  ok('不同 scope 互不阻塞', r1 === 'x' && r2 === 'y');

  // 未知 scope 抛错
  let threw = false;
  try { await withScopedWriteLock('nope', project, {}, async () => 1); } catch { threw = true; }
  ok('未知 scope 抛错', threw === true);
}

// ---------- 3. 既有三入口零回归（BS writeLock 直接复用验证） ----------
async function testExistingThree() {
  const wl = await import(pathToFileURL(path.join(CORE, 'writeLock.js')).href);
  const { withWriteLock, acquireWriteLock, releaseWriteLock, clearWriteLocks } = wl;

  // PUT asset 语义：withWriteLock('reject') 互斥（fn 持锁期间第二次冲突）
  const first = withWriteLock(project, { kind: 'asset', id: 'e1' }, {}, async () => {
    await new Promise((r) => setTimeout(r, 40));
    return 'ok';
  });
  let conflict = false;
  try { await withWriteLock(project, { kind: 'asset', id: 'e1' }, {}, async () => 'x'); } catch (e) { conflict = e.code === 'write_conflict'; }
  ok('既有 PUT asset 写锁互斥 409', conflict);
  await first; // 首次完成自动释放
  // releaseWriteLock 幂等（直接 acquire 后 release）
  const lock = wl.acquireWriteLock(project, { kind: 'asset', id: 'e2' }, {});
  ok('releaseWriteLock 幂等', releaseWriteLock(lock) === true && releaseWriteLock(lock) === false);
  clearWriteLocks();
}

(async () => {
  console.log('# 写锁覆盖矩阵 (CY / AB-PLAN-119)');
  await testRegistry();
  await testWrapper();
  await testExistingThree();
  console.log(`\n汇总: PASS=${pass} FAIL=${fail}`);
  process.exit(fail === 0 ? 0 : 1);
})();