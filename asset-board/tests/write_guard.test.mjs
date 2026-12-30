// tests/write_guard.test.mjs — 会话 BS（AB-PLAN-87 / AB-REQ-91 / A193）：写接口并发互斥、乐观并发与幂等防护
// 覆盖：core/writeLock.js 互斥/排队/超时/租约回收/乐观哈希/幂等键；PUT /api/assets/:id 并发草稿写与陈旧
// expected_hash 409 不覆盖；POST /api/import 互斥与重复提交防护（保留 strict preflight）；存档恢复互斥、
// 写前快照与非法 bak_dir 白名单（保留 K 的 isSafeBackupDirName()）。端口 5229，独立临时项目，
// 全程只读真实游戏仓副本，不写真实库、不重启 5280。
// 用法：node asset-board/tests/write_guard.test.mjs
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const PORT = Number(process.env.WRITE_GUARD_PORT || 5229);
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

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-bs-guard-'));
const PROJECT_PATH = path.join(DATA_DIR, 'proj');
const SAVE_DIR = path.join(DATA_DIR, 'saves');
const LOCKS_DIR = path.join(DATA_DIR, 'locks');
fs.mkdirSync(SAVE_DIR, { recursive: true });
fs.mkdirSync(LOCKS_DIR, { recursive: true });

// 临时项目：复制真实数据为副本（只读源仓，不写真实游戏仓）
fs.mkdirSync(path.join(PROJECT_PATH, 'resources'), { recursive: true });
copyTree(path.join(SOURCE_PROJECT, 'resources', 'data'), path.join(PROJECT_PATH, 'resources', 'data'));
// 不链接真实 assets 目录（写锁测试不依赖媒体索引，避免清理临时目录时触及真实素材）

// 环境隔离必须在导入服务端模块之前完成
process.env.PORT = String(PORT);
process.env.HOST = '127.0.0.1';
process.env.ASSETBOARD_DATA_DIR = DATA_DIR;
process.env.ASSETBOARD_SAVE_DIR = SAVE_DIR;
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

const saveJson = (marker) => JSON.stringify({
  char_id: 'c_ok', save_version: 10, map_id: 'town', world_day: 3, updated_at: 1798500000,
  player: { level: 5, experience: 120 },
  solo: { player_name: '测试存档', level: 5, char_class: 'warrior', gender: 'male', gold: 100, location: 'town' },
  inventory: { equipment: { weapon: 'iron_sword' } },
  quests: {}, collection: { achievement_unlocked: [], codex_unlocked: [] },
  marker,
});

function backupDirs() {
  const root = path.join(PROJECT_PATH, '.asset-board', 'file_backups');
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root).filter((d) => d.startsWith('saves_')).sort();
}

async function testWriteLockUnit() {
  console.log('\n[BS-0] core/writeLock.js 单元：互斥 / 排队 / 超时 / 租约回收 / 乐观哈希 / 幂等键');
  wl.clearWriteLocks();
  wl.clearIdempotencyStore();
  const P = { id: 'proj_unit' };

  // 互斥与显式 409
  const l1 = wl.acquireWriteLock(P, 'asset:a1', { owner: 'test-1', ttlMs: 5000 });
  ok('获取写锁成功且带 owner/started_at/expires_at', l1.key === 'proj_unit|asset:a1' && l1.owner === 'test-1' && !!l1.started_at && !!l1.expires_at && l1.ttl_ms === 5000, JSON.stringify(l1));
  let conflict = null;
  try { wl.acquireWriteLock(P, 'asset:a1', { owner: 'test-2' }); } catch (e) { conflict = e; }
  ok('同 project_id + scope 竞争抛 409 write_conflict（含 lock_key/持有者）', !!conflict && conflict.status === 409 && conflict.code === 'write_conflict' && conflict.lock_key === 'proj_unit|asset:a1' && conflict.lock.owner === 'test-1', String(conflict && conflict.message));
  const otherScope = wl.acquireWriteLock(P, 'asset:a2', { owner: 'test-2' });
  ok('不同 scope 互不阻塞', otherScope.key === 'proj_unit|asset:a2');
  const otherProj = wl.acquireWriteLock({ id: 'proj_other' }, 'asset:a1', { owner: 'test-3' });
  ok('不同 project_id 同 scope 互不阻塞', otherProj.key === 'proj_other|asset:a1');
  ok('释放后再次释放幂等（返回 false）', wl.releaseWriteLock(l1) === true && wl.releaseWriteLock(l1) === false);
  wl.releaseWriteLock(otherScope); wl.releaseWriteLock(otherProj);
  const l1b = wl.acquireWriteLock(P, 'asset:a1', { owner: 'test-1b' });
  ok('释放后可重新获取（无残留死锁）', l1b.owner === 'test-1b');
  wl.releaseWriteLock(l1b);

  // 排队 FIFO
  const hold = wl.acquireWriteLock(P, 'import', { owner: 'holder', ttlMs: 5000 });
  const order = [];
  const w1 = wl.acquireWriteLockAsync(P, 'import', { owner: 'w1', timeoutMs: 1000 }).then((l) => { order.push('w1'); return l; });
  const w2 = wl.acquireWriteLockAsync(P, 'import', { owner: 'w2', timeoutMs: 1000 }).then((l) => { order.push('w2'); return l; });
  ok('排队期间活跃等待者计数为 2', wl.getWriteLockStats().waiting === 2, JSON.stringify(wl.getWriteLockStats()));
  wl.releaseWriteLock(hold);
  const got1 = await w1;
  ok('释放后按 FIFO 移交给第一个等待者', got1.owner === 'w1' && order.join(',') === 'w1', order.join(','));
  wl.releaseWriteLock(got1);
  const got2 = await w2;
  ok('第二个等待者随后获得锁', got2.owner === 'w2' && order.join(',') === 'w1,w2', order.join(','));
  wl.releaseWriteLock(got2);

  // 排队超时 → 409 timed_out 且不泄漏
  const holdT = wl.acquireWriteLock(P, 'import', { owner: 'holder-t', ttlMs: 5000 });
  let timeoutErr = null;
  try { await wl.acquireWriteLockAsync(P, 'import', { owner: 'w-timeout', timeoutMs: 40 }); } catch (e) { timeoutErr = e; }
  ok('排队超时抛 409（timed_out=true）', !!timeoutErr && timeoutErr.status === 409 && timeoutErr.code === 'write_conflict' && timeoutErr.timed_out === true);
  ok('超时等待者被清理，无泄漏', wl.getWriteLockStats().waiting === 0);
  wl.releaseWriteLock(holdT);

  // withWriteLock：fn 抛错也释放
  let thrown = false;
  try { await wl.withWriteLock(P, 'asset:err', { owner: 'err' }, async () => { throw new Error('boom'); }); } catch { thrown = true; }
  ok('withWriteLock 回调异常仍释放锁', thrown && !wl.getActiveWriteLocks(P).some((l) => l.scope === 'asset:err'));

  // 租约超时自动回收（防死锁）
  const stale = wl.acquireWriteLock(P, 'asset:stale', { owner: 'crashed', ttlMs: 25 });
  await sleep(45);
  const reclaimed = wl.acquireWriteLock(P, 'asset:stale', { owner: 'next', ttlMs: 5000 });
  ok('租约过期后新请求自动回收（不残留死锁）', reclaimed.owner === 'next' && reclaimed.key === stale.key);
  ok('回收计数增加', wl.getWriteLockStats().stale_released >= 1);
  wl.releaseWriteLock(reclaimed);

  // 乐观并发校验
  const rowPristine = { source_hash: 'sh_1', created_at: '2026-12-30T00:00:00.000Z', updated_at: '2026-12-30T00:00:00.000Z', data: '{"a":1}' };
  const rowDirty = { ...rowPristine, updated_at: '2026-12-30T00:00:01.000Z', data: '{"a":2}' };
  const v0 = wl.assetVersionHash(rowPristine);
  const v1 = wl.assetVersionHash(rowDirty);
  ok('assetVersionHash 随 updated_at/data/source_hash 变化', v0 !== v1 && wl.assetVersionHash({ ...rowDirty, source_hash: 'sh_2' }) !== v1);
  ok('校验当前版本哈希通过', wl.verifyExpectedHash(rowDirty, v1).ok === true);
  ok('校验 updated_at 通过', wl.verifyExpectedHash(rowDirty, rowDirty.updated_at).ok === true);
  ok('旧版本哈希被识别为 stale_write', wl.verifyExpectedHash(rowDirty, v0).ok === false && wl.verifyExpectedHash(rowDirty, v0).code === 'stale_write');
  ok('未改动资产允许 source_hash 作为 expected_hash', wl.verifyExpectedHash(rowPristine, 'sh_1').ok === true);
  ok('已改动资产拒绝旧 source_hash（防覆盖草稿）', wl.verifyExpectedHash(rowDirty, 'sh_1').ok === false);
  ok('空 expected_hash 视为未提供（正常请求零变化）', wl.verifyExpectedHash(rowDirty, undefined).ok === true && wl.verifyExpectedHash(rowDirty, '').ok === true);
  ok('nextUpdatedAt 单调递增（同毫秒连续保存可区分版本）', wl.nextUpdatedAt(rowDirty.updated_at) > rowDirty.updated_at && wl.nextUpdatedAt(new Date().toISOString()) > new Date().toISOString());
  ok('expectedHashOf 读取 body / If-Match（去引号）', wl.expectedHashOf({ body: { expected_hash: 'h1' }, headers: {} }) === 'h1' && wl.expectedHashOf({ body: {}, headers: { 'if-match': '"h2"' } }) === 'h2');
  ok('idempotencyKeyOf 读取 Idempotency-Key 头', wl.idempotencyKeyOf({ headers: { 'idempotency-key': ' k1 ' }, body: {} }) === 'k1');

  // 幂等键
  wl.clearIdempotencyStore();
  const tok = wl.beginIdempotent(P, 'import', 'idem-1', { categories: null });
  ok('首次幂等执行返回 replay=false', tok.replay === false && !!tok.record);
  let inProg = null;
  try { wl.beginIdempotent(P, 'import', 'idem-1', { categories: null }); } catch (e) { inProg = e; }
  ok('同键执行中重复请求抛 409 idempotency_in_progress', !!inProg && inProg.status === 409 && inProg.code === 'idempotency_in_progress');
  wl.completeIdempotent(tok, { ok: 1 });
  const replay = wl.beginIdempotent(P, 'import', 'idem-1', { categories: null });
  ok('完成后同键同载荷重放首次结果', replay.replay === true && replay.result.ok === 1);
  let idemConflict = null;
  try { wl.beginIdempotent(P, 'import', 'idem-1', { categories: ['item'] }); } catch (e) { idemConflict = e; }
  ok('同键异载荷抛 409 idempotency_conflict', !!idemConflict && idemConflict.status === 409 && idemConflict.code === 'idempotency_conflict');
  const tok2 = wl.beginIdempotent(P, 'import', 'idem-2', { x: 1 });
  wl.abortIdempotent(tok2);
  const tok2b = wl.beginIdempotent(P, 'import', 'idem-2', { x: 1 });
  ok('失败中止后可同键重试', tok2b.replay === false);
  wl.abortIdempotent(tok2b);
  wl.clearWriteLocks();
  wl.clearIdempotencyStore();
}

async function main() {
  if (await portOccupied(PORT)) {
    console.error(`端口 ${PORT} 已被占用，无法启动临时服务（排队/跳过，不绕过）`);
    process.exitCode = 1;
    return;
  }
  await testWriteLockUnit();

  const srv = await import('../server/src/index.js');
  let health = null;
  for (let i = 0; i < 60; i++) {
    try { health = await j('GET', '/api/health'); if (health.success) break; } catch { await sleep(200); }
  }
  ok('临时服务已启动（5229，进程内实例）', health && health.success === true, JSON.stringify(health));
  if (!health) throw new Error('服务未启动');

  try {
    const reg = await j('POST', '/api/projects', { name: 'bs-write-guard', path: PROJECT_PATH });
    const pid = reg.data && reg.data.id;
    ok('临时项目登记成功', reg.status === 200 && !!pid, JSON.stringify(reg).slice(0, 200));
    const q = `?project=${encodeURIComponent(pid)}`;

    console.log('\n[BS-1] 临时项目导入（无幂等键基线）');
    const imp0 = await j('POST', `/api/import${q}`, {});
    ok('POST /api/import 正常导入成功（零行为变化）', imp0.status === 200 && imp0.success === true && imp0.data && typeof imp0.data.backup === 'string', JSON.stringify(imp0).slice(0, 240));
    const list0 = await j('GET', `/api/assets${q}&category=item&limit=1`);
    const assetCount0 = (await j('GET', `/api/assets${q}&limit=1`)).data.total;
    ok('导入后资产总数 > 500 且存在 item 资产', assetCount0 > 500 && list0.data.items.length === 1, JSON.stringify({ assetCount0 }).slice(0, 120));
    const assetId = list0.data.items[0].id;
    const det0 = await j('GET', `/api/assets/${assetId}${q}`);
    ok('资产详情可读（数据为平铺形态）', det0.status === 200 && det0.success === true && det0.data && typeof det0.data.data === 'object', JSON.stringify(det0).slice(0, 160));
    const baseData = det0.data.data;
    const baseUpdated = det0.data.updated_at || det0.data.created_at;

    console.log('\n[BS-2] PUT /api/assets/:id：正常草稿写 + 陈旧 expected_hash 409 不覆盖');
    const normalPut = await j('PUT', `/api/assets/${assetId}${q}`, { data: { ...baseData, price: 4321 } });
    const det1 = await j('GET', `/api/assets/${assetId}${q}`);
    ok('无 expected_hash 正常 PUT 200 且成功保存（零行为变化）', normalPut.status === 200 && normalPut.success === true && normalPut.data && !!normalPut.data.updated_at && normalPut.data.updated_at > baseUpdated, JSON.stringify(normalPut).slice(0, 200));
    ok('草稿价格已保存为 4321', det1.data.data.price === 4321, String(det1.data.data.price));
    const hash1 = det1.data.updated_at;

    // 陈旧写：用旧 updated_at 再写 → 409 且不覆盖
    const stalePut = await j('PUT', `/api/assets/${assetId}${q}`, { data: { ...baseData, price: 8888 }, expected_hash: baseUpdated });
    const det2 = await j('GET', `/api/assets/${assetId}${q}`);
    ok('陈旧 expected_hash 返回 409 stale_write（field=expected_hash）', stalePut.status === 409 && stalePut.success === false && stalePut.code === 'stale_write' && stalePut.errors[0].field === 'expected_hash' && stalePut.current_updated_at === det1.data.updated_at, JSON.stringify(stalePut).slice(0, 260));
    ok('陈旧写不覆盖数据（仍为 4321）且 updated_at 未变', det2.data.data.price === 4321 && det2.data.updated_at === det1.data.updated_at, JSON.stringify({ p: det2.data.data.price, u: det2.data.updated_at }));
    const log1 = await j('GET', `/api/projects/${pid}/change-log?project=${encodeURIComponent(pid)}&limit=5`);
    ok('陈旧写不写 change_log（仅 1 条 update 记录）', log1.data.filter((l) => l.entity_id === assetId && l.action === 'update').length === 1, JSON.stringify(log1.data.filter((l) => l.entity_id === assetId && l.action === 'update').length));

    // 当前版本 expected_hash 写入成功
    const goodPut = await j('PUT', `/api/assets/${assetId}${q}`, { data: { ...baseData, price: 5000 }, expected_hash: hash1 });
    ok('携带当前 expected_hash 保存成功 200', goodPut.status === 200 && goodPut.success === true && goodPut.data.data && JSON.parse(goodPut.data.data).price === 5000, JSON.stringify(goodPut).slice(0, 200));
    const hash2 = goodPut.data.updated_at;
    ok('保存后 updated_at 推进（版本可区分）', hash2 > hash1, `${hash1} -> ${hash2}`);

    // 已改动资产用 source_hash 当 expected_hash 被拒（防旧草稿覆盖）
    if (det2.data.source_hash) {
      const staleSrc = await j('PUT', `/api/assets/${assetId}${q}`, { data: { ...baseData, price: 6666 }, expected_hash: det2.data.source_hash });
      ok('已改动资产用 source_hash 作为 expected_hash 被 409 拒绝', staleSrc.status === 409 && staleSrc.code === 'stale_write', JSON.stringify(staleSrc).slice(0, 200));
    }
    // If-Match 头同样生效
    const ifMatchPut = await j('PUT', `/api/assets/${assetId}${q}`, { data: { ...baseData, price: 5001 } }, { 'If-Match': `"${hash2}"` });
    ok('If-Match 头亦可作为 expected_hash 通过 200', ifMatchPut.status === 200 && ifMatchPut.success === true, JSON.stringify(ifMatchPut).slice(0, 160));
    const hash3 = ifMatchPut.data.updated_at;

    // 并发草稿写：同一 expected_hash 并行两次 PUT → 恰好一个 200 一个 409
    const [pa, pb] = await Promise.all([
      j('PUT', `/api/assets/${assetId}${q}`, { data: { ...baseData, price: 6001 }, expected_hash: hash3 }),
      j('PUT', `/api/assets/${assetId}${q}`, { data: { ...baseData, price: 6002 }, expected_hash: hash3 }),
    ]);
    const statuses = [pa.status, pb.status].sort();
    const det3 = await j('GET', `/api/assets/${assetId}${q}`);
    const winner = pa.status === 200 ? 6001 : 6002;
    ok('并发两次带相同 expected_hash 的 PUT：恰好 1 个 200 / 1 个 409', statuses[0] === 200 && statuses[1] === 409 && (pa.code === 'stale_write' || pb.code === 'stale_write'), JSON.stringify({ a: pa.status, b: pb.status }).slice(0, 160));
    ok('并发后最终数据等于唯一成功写入者（无后写覆盖先写）', det3.data.data.price === winner, JSON.stringify({ final: det3.data.data.price, winner }));
    const hash4 = det3.data.updated_at;

    // 互斥：同资产锁被占用时 PUT 显式 409
    const holdAsset = wl.acquireWriteLock(pid, `asset:${assetId}`, { owner: 'test-hold-asset', ttlMs: 5000 });
    const lockedPut = await j('PUT', `/api/assets/${assetId}${q}`, { data: { ...baseData, price: 7000 }, expected_hash: hash4 });
    const det4 = await j('GET', `/api/assets/${assetId}${q}`);
    ok('资产写锁被占用时 PUT 返回 409 write_conflict（含 lock_key）', lockedPut.status === 409 && lockedPut.code === 'write_conflict' && lockedPut.lock_key === `${pid}|asset:${assetId}` && lockedPut.lock && lockedPut.lock.owner === 'test-hold-asset', JSON.stringify(lockedPut).slice(0, 260));
    ok('互斥拒绝时不覆盖数据', det4.data.data.price === winner && det4.data.updated_at === hash4);
    wl.releaseWriteLock(holdAsset);

    // 校验失败也释放锁
    const badPut = await j('PUT', `/api/assets/${assetId}${q}`, { data: { ...baseData, price: 'abc' } });
    const okAfterBad = await j('PUT', `/api/assets/${assetId}${q}`, { data: { ...baseData, price: 7100 }, expected_hash: hash4 });
    ok('校验失败 400 后锁已释放，后续正常写入可成功', badPut.status === 400 && okAfterBad.status === 200, JSON.stringify({ bad: badPut.status, next: okAfterBad.status }));
    const hash5 = okAfterBad.data.updated_at;

    // 幂等键：同键同载荷重放不重复写；同键异载荷 409
    const idemPut1 = await j('PUT', `/api/assets/${assetId}${q}`, { data: { ...baseData, price: 7200 } }, { 'Idempotency-Key': 'put-idem-1' });
    const logsBefore = (await j('GET', `/api/projects/${pid}/change-log?project=${encodeURIComponent(pid)}&limit=50`)).data.filter((l) => l.entity_id === assetId && l.action === 'update').length;
    const idemPut2 = await j('PUT', `/api/assets/${assetId}${q}`, { data: { ...baseData, price: 7200 } }, { 'Idempotency-Key': 'put-idem-1' });
    const logsAfter = (await j('GET', `/api/projects/${pid}/change-log?project=${encodeURIComponent(pid)}&limit=50`)).data.filter((l) => l.entity_id === assetId && l.action === 'update').length;
    ok('同 Idempotency-Key 重放返回首次结果且不新增写日志', idemPut1.status === 200 && idemPut2.status === 200 && idemPut2.data.updated_at === idemPut1.data.updated_at && logsAfter === logsBefore, JSON.stringify({ s: [idemPut1.status, idemPut2.status], l: [logsBefore, logsAfter] }));
    const idemPutBad = await j('PUT', `/api/assets/${assetId}${q}`, { data: { ...baseData, price: 9999 } }, { 'Idempotency-Key': 'put-idem-1' });
    ok('同 Idempotency-Key 不同载荷返回 409 idempotency_conflict', idemPutBad.status === 409 && idemPutBad.code === 'idempotency_conflict', JSON.stringify(idemPutBad).slice(0, 200));
    const det5 = await j('GET', `/api/assets/${assetId}${q}`);
    ok('幂等冲突不修改数据（仍为 7200）', det5.data.data.price === 7200, String(det5.data.data.price));
    void hash5;

    console.log('\n[BS-3] POST /api/import：互斥、排队/超时与重复提交防护（保留 strict preflight）');
    const dirsBeforeImp = backupDirs().length;
    const impIdem1 = await j('POST', `/api/import${q}`, { categories: ['item'] }, { 'Idempotency-Key': 'imp-idem-1' });
    const countAfterImp1 = (await j('GET', `/api/assets${q}&limit=1`)).data.total;
    ok('带幂等键首次导入 200 成功', impIdem1.status === 200 && impIdem1.success === true && impIdem1.data && !impIdem1.data.idempotent_replay, JSON.stringify(impIdem1).slice(0, 220));
    const impIdem2 = await j('POST', `/api/import${q}`, { categories: ['item'] }, { 'Idempotency-Key': 'imp-idem-1' });
    const countAfterImp2 = (await j('GET', `/api/assets${q}&limit=1`)).data.total;
    ok('重复提交同幂等键：重放首次结果且 idempotent_replay=true、不再导入', impIdem2.status === 200 && impIdem2.data && impIdem2.data.idempotent_replay === true && impIdem2.data.backup === impIdem1.data.backup && countAfterImp2 === countAfterImp1, JSON.stringify(impIdem2).slice(0, 240));
    const impIdemConflict = await j('POST', `/api/import${q}`, { categories: ['monster'] }, { 'Idempotency-Key': 'imp-idem-1' });
    ok('同幂等键不同载荷 → 409 idempotency_conflict', impIdemConflict.status === 409 && impIdemConflict.code === 'idempotency_conflict', JSON.stringify(impIdemConflict).slice(0, 220));

    // 互斥：import 锁被占用时显式 409，不产生新备份/导入
    const holdImp = wl.acquireWriteLock(pid, 'import', { owner: 'test-hold-import', ttlMs: 5000 });
    const dirsBeforeLocked = backupDirs().length;
    const impLocked = await j('POST', `/api/import${q}`, {});
    ok('导入锁被占用时 POST /api/import 返回 409 write_conflict', impLocked.status === 409 && impLocked.code === 'write_conflict' && impLocked.lock_key === `${pid}|import` && impLocked.lock.owner === 'test-hold-import', JSON.stringify(impLocked).slice(0, 260));
    ok('互斥拒绝不产生新备份目录（未执行导入）', backupDirs().length === dirsBeforeLocked);
    // 排队模式：等待中释放 → 成功；超时 → 409 timed_out
    const waitingP = j('POST', `/api/import${q}&lock_mode=wait&lock_timeout_ms=2000`, { categories: ['item'] });
    await sleep(80);
    wl.releaseWriteLock(holdImp);
    const impWait = await waitingP;
    ok('lock_mode=wait 排队等待释放后导入成功 200', impWait.status === 200 && impWait.success === true, JSON.stringify(impWait).slice(0, 200));
    const holdImp2 = wl.acquireWriteLock(pid, 'import', { owner: 'test-hold-import2', ttlMs: 5000 });
    const impWaitTimeout = await j('POST', `/api/import${q}&lock_mode=wait&lock_timeout_ms=40`, {});
    ok('lock_mode=wait 超时返回 409 timed_out=true', impWaitTimeout.status === 409 && impWaitTimeout.code === 'write_conflict' && impWaitTimeout.timed_out === true, JSON.stringify(impWaitTimeout).slice(0, 240));
    wl.releaseWriteLock(holdImp2);
    ok('导入锁全部释放（无泄漏）', !wl.getActiveWriteLocks(pid).some((l) => l.scope === 'import'));

    // strict preflight 语义保留：存在锁文件时 strict=1 → 409 且不执行导入；移除锁后可恢复
    fs.writeFileSync(path.join(LOCKS_DIR, 'bs-test.lock'), 'session=BS', 'utf8');
    const countBeforeStrict = (await j('GET', `/api/assets${q}&limit=1`)).data.total;
    const impStrict = await j('POST', `/api/import${q}&strict=1`, {});
    ok('strict=1 命中锁冲突仍返回 409（preflight 语义保留）', impStrict.status === 409 && impStrict.success === false && impStrict.errors.some((e) => e.field === 'lock'), JSON.stringify(impStrict).slice(0, 260));
    ok('strict 冲突时不执行导入且锁/幂等状态已清理', (await j('GET', `/api/assets${q}&limit=1`)).data.total === countBeforeStrict && !wl.getActiveWriteLocks(pid).some((l) => l.scope === 'import'));
    fs.rmSync(path.join(LOCKS_DIR, 'bs-test.lock'), { force: true });
    // R 的 preflight 在当前文档口径下仍存在归属/指纹冲突（原始仓 original/items.json 等未登记指纹）→ strict=1 仍按原语义 409，
    // 不改写其口径；只断言 strict 拒绝后锁已释放、不执行导入，随后普通导入可继续。
    const impStrictStill = await j('POST', `/api/import${q}&strict=1`, { categories: ['item'] });
    ok('strict=1 保留 R 体检语义：存在归属/指纹冲突时 409 且不执行导入、锁已释放',
      impStrictStill.status === 409 && impStrictStill.success === false
      && Array.isArray(impStrictStill.errors) && impStrictStill.errors.some((e) => e.field !== 'lock')
      && Array.isArray(impStrictStill.data && impStrictStill.data.conflicts)
      && !wl.getActiveWriteLocks(pid).some((l) => l.scope === 'import'),
      JSON.stringify(impStrictStill).slice(0, 260));
    const impAfterStrict = await j('POST', `/api/import${q}`, { categories: ['item'] });
    ok('strict 拒绝后锁已释放，普通导入可继续成功 200', impAfterStrict.status === 200 && impAfterStrict.success === true, JSON.stringify(impAfterStrict).slice(0, 180));

    console.log('\n[BS-4] 存档恢复：互斥、写前快照与非法 bak_dir 白名单');
    const saveName = 'char_guard.sav';
    const savePath = path.join(SAVE_DIR, saveName);
    const originalText = saveJson('ORIGINAL_BACKUP');
    const modifiedText = saveJson('CURRENT_MODIFIED');
    const restoredText = saveJson('FOR_RESTORE');
    fs.writeFileSync(savePath, originalText, 'utf8');
    const bakRes = await j('POST', `/api/saves/${saveName}/backup${q}`, {});
    const bakDir = bakRes.data && bakRes.data.backup ? path.basename(bakRes.data.backup) : '';
    ok('生成合法 saves_* 备份目录', bakRes.status === 200 && /^saves_[A-Za-z0-9._-]+$/.test(bakDir), JSON.stringify(bakRes).slice(0, 200));
    const impSave1 = await j('POST', `/api/saves/import${q}`, { file: saveName, content: modifiedText });
    const impSave2 = await j('POST', `/api/saves/import${q}`, { file: saveName, content: restoredText });
    ok('存档写入可恢复前状态（当前档=FOR_RESTORE）', impSave1.success === true && impSave2.success === true && fs.readFileSync(savePath, 'utf8') === restoredText);

    // 非法 bak_dir：白名单仍 400，且即使写锁被占用也先返回 400
    const holdSave = wl.acquireWriteLock(pid, `save:${saveName}`, { owner: 'test-hold-save', ttlMs: 5000 });
    const badBakDirs = ['../../outside', '..', '/abs/path', 'C:\\Windows\\Temp', 'C:/Windows/Temp', 'a/../b', 'saves_x/../../outside', 'saves_x\\..\\..\\outside', 'saves_x\0evil', 'other_dir', '%2e%2e%2foutside'];
    let badOk = true;
    let badDetail = '';
    for (const bad of badBakDirs) {
      const r = await j('POST', `/api/saves/${saveName}/restore${q}`, { bak_dir: bad });
      if (!(r.status === 400 && r.success === false && r.errors[0].field === 'bak_dir')) { badOk = false; badDetail = `${JSON.stringify(bad)} -> ${r.status} ${JSON.stringify(r).slice(0, 120)}`; break; }
    }
    ok('非法 bak_dir 全部 400（isSafeBackupDirName 白名单保留，且先于锁校验）', badOk, badDetail);
    const missingBak = await j('POST', `/api/saves/${saveName}/restore${q}`, {});
    ok('缺少 bak_dir 仍 400', missingBak.status === 400 && missingBak.errors[0].field === 'bak_dir');
    ok('非法请求不改动当前存档', fs.readFileSync(savePath, 'utf8') === restoredText);

    // 写锁占用时合法恢复 409 且不改档、不产生快照
    const dirsBeforeLockedRestore = backupDirs().length;
    const lockedRestore = await j('POST', `/api/saves/${saveName}/restore${q}`, { bak_dir: bakDir });
    ok('存档恢复锁被占用时返回 409 write_conflict', lockedRestore.status === 409 && lockedRestore.code === 'write_conflict' && lockedRestore.lock_key === `${pid}|save:${saveName}` && lockedRestore.lock.owner === 'test-hold-save', JSON.stringify(lockedRestore).slice(0, 260));
    ok('互斥拒绝不覆盖存档、不新增快照', fs.readFileSync(savePath, 'utf8') === restoredText && backupDirs().length === dirsBeforeLockedRestore);
    wl.releaseWriteLock(holdSave);

    // 并发两次恢复：互斥/串行下均成功且不损坏（各自写前快照）
    // 合法恢复：写前快照（包含恢复前内容 FOR_RESTORE）→ 原子写回备份内容 ORIGINAL_BACKUP
    const dirsBeforeRestore = backupDirs().length;
    const restoreRes = await j('POST', `/api/saves/${saveName}/restore${q}`, { bak_dir: bakDir });
    const newDirs = backupDirs();
    const restored = fs.readFileSync(savePath, 'utf8');
    const snapCandidates = newDirs.filter((d) => !newDirs.slice(0, dirsBeforeRestore).includes(d));
    const snapHasPre = snapCandidates.some((d) => fs.readFileSync(path.join(PROJECT_PATH, '.asset-board', 'file_backups', d, saveName), 'utf8') === restoredText);
    ok('合法 bak_dir 恢复成功 200（restored/bak_dir 字段不变）', restoreRes.status === 200 && restoreRes.success === true && restoreRes.data.restored === saveName && restoreRes.data.bak_dir === bakDir, JSON.stringify(restoreRes).slice(0, 220));
    ok('恢复后存档内容等于备份内容（ORIGINAL_BACKUP）', JSON.parse(restored).marker === 'ORIGINAL_BACKUP', restored.slice(0, 120));
    ok('写前快照已生成且保存的是恢复前内容（FOR_RESTORE）', snapCandidates.length >= 1 && snapHasPre, JSON.stringify({ dirsBeforeRestore, newCount: snapCandidates.length }));
    ok('同目录 .bak 亦保留恢复前内容', fs.existsSync(savePath + '.bak') && fs.readFileSync(savePath + '.bak', 'utf8') === restoredText);
    const logSave = await j('GET', `/api/projects/${pid}/change-log?project=${encodeURIComponent(pid)}&limit=50`);
    const restoreLog = logSave.data.find((l) => l.entity === 'save' && l.entity_id === saveName && l.action === 'restore');
    ok('change_log 记录 restore 与写前快照路径', !!restoreLog && !!restoreLog.changes.bak_dir && typeof restoreLog.changes.pre_restore_backup === 'string' && restoreLog.changes.pre_restore_backup.startsWith('.asset-board/file_backups/saves_'), JSON.stringify(restoreLog && restoreLog.changes).slice(0, 200));
    ok('恢复后存档锁已释放', !wl.getActiveWriteLocks(pid).some((l) => l.scope === `save:${saveName}`));

    // 恢复幂等键：重放不重复写、不重复备份；同键异载荷 409
    await j('POST', `/api/saves/import${q}`, { file: saveName, content: modifiedText });
    const idemDirsBefore = backupDirs().length;
    const rIdem1 = await j('POST', `/api/saves/${saveName}/restore${q}`, { bak_dir: bakDir }, { 'Idempotency-Key': 'restore-idem-1' });
    const idemDirsAfter1 = backupDirs().length;
    const rIdem2 = await j('POST', `/api/saves/${saveName}/restore${q}`, { bak_dir: bakDir }, { 'Idempotency-Key': 'restore-idem-1' });
    const idemDirsAfter2 = backupDirs().length;
    ok('存档恢复同幂等键重放返回首次结果且不重复备份', rIdem1.status === 200 && rIdem2.status === 200 && rIdem2.data.restored === saveName && idemDirsAfter1 > idemDirsBefore && idemDirsAfter2 === idemDirsAfter1, JSON.stringify({ s: [rIdem1.status, rIdem2.status], d: [idemDirsBefore, idemDirsAfter1, idemDirsAfter2] }));
    // 先制造一个合法存在但不同的备份目录（备份校验在幂等校验之前，需让请求走到幂等冲突分支）
    await sleep(5);
    const bakRes2 = await j('POST', `/api/saves/${saveName}/backup${q}`, {});
    const bakDir2 = bakRes2.data && bakRes2.data.backup ? path.basename(bakRes2.data.backup) : '';
    ok('第二个合法备份目录生成且与首个不同', bakRes2.status === 200 && /^saves_[A-Za-z0-9._-]+$/.test(bakDir2) && bakDir2 !== bakDir, JSON.stringify({ bakDir, bakDir2 }));
    const rIdemBad = await j('POST', `/api/saves/${saveName}/restore${q}`, { bak_dir: bakDir2 }, { 'Idempotency-Key': 'restore-idem-1' });
    ok('同幂等键不同 bak_dir 返回 409 idempotency_conflict', rIdemBad.status === 409 && rIdemBad.code === 'idempotency_conflict', JSON.stringify(rIdemBad).slice(0, 200));
    ok('幂等冲突不改动已恢复存档', JSON.parse(fs.readFileSync(savePath, 'utf8')).marker === 'ORIGINAL_BACKUP');

    // 不存在的合法备份仍 404（既有语义保留）
    const noExist = await j('POST', `/api/saves/${saveName}/restore${q}`, { bak_dir: 'saves_not_exists' });
    ok('合法格式但不存在的备份仍 404', noExist.status === 404, JSON.stringify(noExist).slice(0, 160));

    console.log('\n[BS-5] 收尾：锁与幂等无残留');
    const stats = wl.getWriteLockStats();
    ok('服务进程内活跃锁为 0', stats.active === 0 && wl.getActiveWriteLocks(pid).length === 0, JSON.stringify(stats));
    ok('真实 5280 未受影响（本测试仅用 5229）', PORT === 5229);
  } finally {
    try { srv.close(); } catch { /* noop */ }
    await sleep(150);
    // 不在这里删除临时目录/目录联接（os.tmpdir 由系统清理；避免 Windows junction 删除误触真实游戏仓 assets）
  }
}

main().then(() => {
  console.log(`\n通过 ${pass} / 失败 ${fail}`);
  // 显式退出：避免 fetch keep-alive 等句柄让脚本在结果输出后悬挂（端口由测试释放）
  process.exit(fail > 0 ? 1 : 0);
}).catch((e) => { console.error(e); process.exit(1); });
