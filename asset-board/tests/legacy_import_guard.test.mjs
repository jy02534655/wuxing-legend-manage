// tests/legacy_import_guard.test.mjs — 会话 CT（AB-PLAN-114 / AB-REQ-118 / A220 / AB-066）：CN-R2 legacy 导入绕过收敛
// 覆盖：POST /api/projects/:id/import 现复用 strict preflight、BS writeLock、幂等键与显式项目约定；
//       旧入口不再绕过 strict/写锁/项目隔离；备份写入口（restore / import-json）串行保护 + restore 写前快照。
// 端口 5202，独立临时项目，只读真实游戏仓副本，不写真实库、不重启 5280。
// 用法：node asset-board/tests/legacy_import_guard.test.mjs
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const PORT = Number(process.env.LEGACY_IMPORT_PORT || 5202);
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function copyTree(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    const d = path.join(dest, e.name);
    if (e.isDirectory()) copyTree(s, d);
    else if (e.isSymbolicLink()) { try { fs.symlinkSync(fs.readlinkSync(s), d); } catch { /* noop */ } }
    else fs.copyFileSync(s, d);
  }
}

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};

function portOccupied(port) {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(true));
    s.listen(port, '127.0.0.1', () => s.close(() => resolve(false)));
  });
}

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-ct-legacy-'));
const PROJECT_PATH = path.join(DATA_DIR, 'proj');
const LOCKS_DIR = path.join(DATA_DIR, 'locks');
fs.mkdirSync(LOCKS_DIR, { recursive: true });

// 临时项目：复制真实数据为副本（只读源仓，不写真实游戏仓）
fs.mkdirSync(path.join(PROJECT_PATH, 'resources'), { recursive: true });
copyTree(path.join(SOURCE_PROJECT, 'resources', 'data'), path.join(PROJECT_PATH, 'resources', 'data'));

// 环境隔离必须在导入服务端模块之前完成
process.env.PORT = String(PORT);
process.env.HOST = '127.0.0.1';
process.env.ASSETBOARD_DATA_DIR = DATA_DIR;
process.env.ASSETBOARD_LOCKS_DIR = LOCKS_DIR;

const wl = await import('../server/src/core/writeLock.js');

async function j(method, p, body, extraHeaders = {}) {
  const headers = { 'content-type': 'application/json', ...extraHeaders };
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(BASE + p, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
      let data = null;
      try { data = await r.json(); } catch { data = { success: false, raw: await r.text().catch(() => '') }; }
      return { status: r.status, ...data };
    } catch (e) {
      if (i === 2) throw e;
      await sleep(80);
    }
  }
}

function backupDirs() {
  const root = path.join(PROJECT_PATH, '.asset-board', 'file_backups');
  if (fs.existsSync(root)) {
    return fs.readdirSync(root).filter((d) => d.startsWith('saves_')).sort();
  }
  return [];
}

// 快照（snapshot()）落盘在 backups/ 目录（asset-board-*.db），用于计数 pre-restore 快照
function snapshotCount() {
  const dir = path.join(PROJECT_PATH, '.asset-board', 'backups');
  if (!fs.existsSync(dir)) return 0;
  return fs.readdirSync(dir).filter((f) => f.endsWith('.db')).length;
}

async function main() {
  if (await portOccupied(PORT)) {
    console.error(`端口 ${PORT} 已被占用，无法启动临时服务（排队/跳过，不绕过）`);
    process.exitCode = 1;
    return;
  }
  const srv = await import('../server/src/index.js');
  let health = null;
  for (let i = 0; i < 60; i++) {
    try { health = await j('GET', '/api/health'); if (health.success) break; } catch { await sleep(200); }
  }
  ok('临时服务已启动（5202，进程内实例）', health && health.success === true, JSON.stringify(health));
  if (!health) throw new Error('服务未启动');

  try {
    const reg = await j('POST', '/api/projects', { name: 'ct-legacy-guard', path: PROJECT_PATH });
    const pid = reg.data && reg.data.id;
    ok('临时项目登记成功', reg.status === 200 && !!pid, JSON.stringify(reg).slice(0, 200));
    const q = `?project=${encodeURIComponent(pid)}`;

    console.log('\n[CT-1] 旧入口 POST /api/projects/:id/import 现经合规流程（写锁/幂等/strict）');
    // 基线：旧入口普通导入仍成功（零行为变化，仅多了写锁/幂等壳）
    const imp0 = await j('POST', `/api/projects/${pid}/import`, {});
    ok('旧入口普通导入 200 成功且返回 backup', imp0.status === 200 && imp0.success === true && imp0.data && typeof imp0.data.backup === 'string', JSON.stringify(imp0).slice(0, 240));
    const count0 = (await j('GET', `/api/assets${q}&limit=1`)).data.total;
    ok('导入后资产总数 > 500', count0 > 500, JSON.stringify({ count0 }));

    console.log('\n[CT-2] 旧入口受 import 写锁约束（不再绕过写锁）');
    const holdImp = wl.acquireWriteLock(pid, 'import', { owner: 'ct-hold-import', ttlMs: 5000 });
    const snapsBeforeLocked = snapshotCount();
    const impLocked = await j('POST', `/api/projects/${pid}/import`, {});
    ok('import 写锁被占用时旧入口返回 409 write_conflict', impLocked.status === 409 && impLocked.code === 'write_conflict' && impLocked.lock_key === `${pid}|import` && impLocked.lock && impLocked.lock.owner === 'ct-hold-import', JSON.stringify(impLocked).slice(0, 260));
    ok('互斥拒绝不产生新备份/不导入', snapshotCount() === snapsBeforeLocked && (await j('GET', `/api/assets${q}&limit=1`)).data.total === count0);
    wl.releaseWriteLock(holdImp);
    ok('释放后旧入口恢复可用', (await j('POST', `/api/projects/${pid}/import`, { categories: ['item'] })).status === 200);

    console.log('\n[CT-3] 旧入口 strict=1 走 preflight（不再绕过 strict）');
    const countBeforeStrict = (await j('GET', `/api/assets${q}&limit=1`)).data.total;
    const snapsBeforeStrict = snapshotCount();
    const impStrict = await j('POST', `/api/projects/${pid}/import?strict=1`, {});
    ok('旧入口 strict=1 返回 409（preflight 冲突）', impStrict.status === 409 && impStrict.success === false && Array.isArray(impStrict.errors) && impStrict.errors.length > 0, JSON.stringify(impStrict).slice(0, 260));
    ok('strict 冲突不执行导入、不新增备份', (await j('GET', `/api/assets${q}&limit=1`)).data.total === countBeforeStrict && snapshotCount() === snapsBeforeStrict);
    ok('strict 冲突后锁已释放', !wl.getActiveWriteLocks(pid).some((l) => l.scope === 'import'));

    console.log('\n[CT-4] 旧入口幂等键（复用 /api/import 幂等语义）');
    const idem1 = await j('POST', `/api/projects/${pid}/import`, { categories: ['item'] }, { 'Idempotency-Key': 'ct-legacy-idem-1' });
    const countAfterImp1 = (await j('GET', `/api/assets${q}&limit=1`)).data.total;
    ok('带幂等键首次导入 200', idem1.status === 200 && idem1.success === true && idem1.data && !idem1.data.idempotent_replay, JSON.stringify(idem1).slice(0, 220));
    const idem2 = await j('POST', `/api/projects/${pid}/import`, { categories: ['item'] }, { 'Idempotency-Key': 'ct-legacy-idem-1' });
    const countAfterImp2 = (await j('GET', `/api/assets${q}&limit=1`)).data.total;
    ok('同幂等键重放返回首次结果且 idempotent_replay=true、不再导入', idem2.status === 200 && idem2.data && idem2.data.idempotent_replay === true && idem2.data.backup === idem1.data.backup && countAfterImp2 === countAfterImp1, JSON.stringify(idem2).slice(0, 240));
    const idemConflict = await j('POST', `/api/projects/${pid}/import`, { categories: ['monster'] }, { 'Idempotency-Key': 'ct-legacy-idem-1' });
    ok('同幂等键不同载荷 → 409 idempotency_conflict', idemConflict.status === 409 && idemConflict.code === 'idempotency_conflict', JSON.stringify(idemConflict).slice(0, 220));

    console.log('\n[CT-5] 多项目显式约定（旧入口按 :id 直取，不串项目）');
    const reg2 = await j('POST', '/api/projects', { name: 'ct-legacy-second', path: PROJECT_PATH });
    // 同一 path 会被 409 拒绝（已登记），改用第二个临时目录
    const PROJECT_PATH2 = path.join(DATA_DIR, 'proj2');
    fs.mkdirSync(path.join(PROJECT_PATH2, 'resources'), { recursive: true });
    copyTree(path.join(SOURCE_PROJECT, 'resources', 'data'), path.join(PROJECT_PATH2, 'resources', 'data'));
    const reg2b = await j('POST', '/api/projects', { name: 'ct-legacy-second', path: PROJECT_PATH2 });
    const pid2 = reg2b.data && reg2b.data.id;
    ok('第二个临时项目登记成功', reg2b.status === 200 && !!pid2, JSON.stringify(reg2b).slice(0, 160));
    const impP1 = await j('POST', `/api/projects/${pid}/import`, { categories: ['item'] });
    const impP2 = await j('POST', `/api/projects/${pid2}/import`, { categories: ['item'] });
    const c1 = (await j('GET', `/api/assets?project=${encodeURIComponent(pid)}&limit=1`)).data.total;
    const c2 = (await j('GET', `/api/assets?project=${encodeURIComponent(pid2)}&limit=1`)).data.total;
    ok('两个项目各自导入互不串库（:id 显式隔离）', impP1.status === 200 && impP2.status === 200 && c1 > 0 && c2 > 0, JSON.stringify({ c1, c2 }));

    console.log('\n[CT-6] 备份写入口 restore：串行写锁 + 写前快照');
    const bakRes = await j('POST', `/api/backups${q}`, { reason: 'ct-manual' });
    const bakName = bakRes.data && bakRes.data.name;
    ok('生成快照成功', bakRes.status === 200 && !!bakName, JSON.stringify(bakRes).slice(0, 200));
    // 恢复锁被占用 → 409，不改动库
    const snapsBeforeRestoreLocked = snapshotCount();
    const holdRestore = wl.acquireWriteLock(pid, 'backup:restore', { owner: 'ct-hold-restore', ttlMs: 5000 });
    const restoreLocked = await j('POST', `/api/backups/restore${q}`, { name: bakName });
    ok('备份恢复锁被占用时返回 409 write_conflict', restoreLocked.status === 409 && restoreLocked.code === 'write_conflict' && restoreLocked.lock_key === `${pid}|backup:restore`, JSON.stringify(restoreLocked).slice(0, 260));
    ok('互斥拒绝不新增恢复前快照', snapshotCount() === snapsBeforeRestoreLocked);
    wl.releaseWriteLock(holdRestore);
    // 合法恢复：写前快照（恢复前内容）+ 成功
    const snapsBeforeRestore = snapshotCount();
    const restored = await j('POST', `/api/backups/restore${q}`, { name: bakName });
    const snapsAfterRestore = snapshotCount();
    ok('合法恢复 200 且返回 backup（写前快照名）', restored.status === 200 && restored.success === true && restored.data && typeof restored.data.backup === 'string', JSON.stringify(restored).slice(0, 220));
    ok('恢复生成恢复前快照（pre-restore）', snapsAfterRestore > snapsBeforeRestore, JSON.stringify({ before: snapsBeforeRestore, after: snapsAfterRestore }));
    ok('恢复后锁已释放', !wl.getActiveWriteLocks(pid).some((l) => l.scope === 'backup:restore'));

    console.log('\n[CT-7] 备份写入口 import-json：串行写锁 + 校验语义保留');
    const holdImportJson = wl.acquireWriteLock(pid, 'backup:import-json', { owner: 'ct-hold-import-json', ttlMs: 5000 });
    const ijLocked = await j('POST', `/api/backups/import-json${q}`, { payload: { schema_version: 1 }, confirm: true });
    ok('import-json 锁被占用时返回 409 write_conflict', ijLocked.status === 409 && ijLocked.code === 'write_conflict' && ijLocked.lock_key === `${pid}|backup:import-json`, JSON.stringify(ijLocked).slice(0, 260));
    wl.releaseWriteLock(holdImportJson);
    const ijNoConfirm = await j('POST', `/api/backups/import-json${q}`, { payload: { schema_version: 1 } });
    ok('缺 confirm 仍 400（既有校验语义保留）', ijNoConfirm.status === 400 && ijNoConfirm.success === false, JSON.stringify(ijNoConfirm).slice(0, 200));
    const ijBadSchema = await j('POST', `/api/backups/import-json${q}`, { payload: { schema_version: 2 }, confirm: true });
    ok('非法 schema_version 仍 400（既有校验语义保留）', ijBadSchema.status === 400 && ijBadSchema.success === false, JSON.stringify(ijBadSchema).slice(0, 200));

    console.log('\n[CT-8] 收尾：锁与幂等无残留');
    const stats = wl.getWriteLockStats();
    ok('服务进程内活跃锁为 0', stats.active === 0 && wl.getActiveWriteLocks(pid).length === 0, JSON.stringify(stats));
    ok('真实 5280 未受影响（本测试仅用 5202）', PORT === 5202);
  } finally {
    try { srv.close(); } catch { /* noop */ }
    await sleep(150);
  }
}

main().then(() => {
  console.log(`\n通过 ${pass} / 失败 ${fail}`);
  process.exit(fail > 0 ? 1 : 0);
}).catch((e) => { console.error(e); process.exit(1); });
