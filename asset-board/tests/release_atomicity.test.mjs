// tests/release_atomicity.test.mjs — 会话 CW（AB-PLAN-117 / AB-REQ-121 / A223 / AB-069）
// CN-R3/R4 整改包契约测试（端口 5199，隔离临时项目）：
//   CW1 diffToken 纯函数：合法签发/校验；篡改载荷/签名/字段摘要/文件指纹/项目/范围、过期、重放全部拒绝且错误码可读；
//       校验失败不消耗令牌；与 formatFingerprint 对象/描述两种形态兼容；一次性令牌不可复用。
//   CW2 releaseLock：复用 publisher.acquirePublishLock 契约；同步/异步/抛错路径 finally 释放无泄漏；
//       并发 publish+rollback 互斥 409 publish_conflict 且透出持有者/范围/锁 key；rollback force 语义原样透传。
//   CW3 隔离临时项目 + 5199 临时服务：真实 diff → 令牌绑定 → 发布；草稿变更/格式漂移使旧令牌失效；
//       既有两步发布（diff → publish → rollback 409/force）零回归；服务进程内 IPC 交叉持锁验证。
//   不改 publisher.js / routes/publish.js；测试只读真实游戏仓，只在 os.tmpdir() 临时项目与临时 DATA_DIR 内写入。
// 用法：node asset-board/tests/release_atomicity.test.mjs
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PORT = Number(process.env.RELEASE_ATOMICITY_PORT || 5199);
const BASE = `http://127.0.0.1:${PORT}`;
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const SRC_FILE = 'resources/data/original/items.json';
// 如后续 C 接线在服务端校验令牌，测试进程与临时服务需共享同一签发密钥（未设置时回退进程随机密钥）
process.env.ASSETBOARD_DIFF_TOKEN_SECRET = process.env.ASSETBOARD_DIFF_TOKEN_SECRET || 'cw-release-atomicity-test-secret';

const MOD_TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-cw-mod-'));
process.env.ASSETBOARD_DATA_DIR = MOD_TMP;

const DT = await import('../server/src/core/diffToken.js');
const RL = await import('../server/src/core/releaseLock.js');
const FP = await import('../server/src/core/formatFingerprint.js');
const PUB = await import('../server/src/core/publisher.js');
const { getDb } = await import('../server/src/core/db.js');

const {
  createDiffToken, verifyDiffToken, checkDiffToken, resetDiffTokenStore, getDiffTokenStoreSize,
  canonicalDiffSummary, canonicalFingerprint, fingerprintOfText, DiffTokenError,
  DIFF_TOKEN_CODES, DEFAULT_TTL_MS, MAX_TTL_MS,
} = DT;
const { withReleaseLock, runPublishLocked, runRollbackLocked, normalizeReleaseScope, releaseLockKey, getActiveReleaseLocks, getReleaseLock, isReleaseLocked } = RL;
const { detectFingerprint, describeFingerprint } = FP;

const sha256 = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

function writeBootstrap(dir) {
  const url = (rel) => pathToFileURL(fs.realpathSync(path.join(ROOT, rel))).href;
  const code = `import { getDb } from ${JSON.stringify(url('server/src/core/db.js'))};
import { acquirePublishLock, releasePublishLock, getActivePublishLocks, publish, rollbackPublish } from ${JSON.stringify(url('server/src/core/publisher.js'))};
import { withReleaseLock, runRollbackLocked } from ${JSON.stringify(url('server/src/core/releaseLock.js'))};
import ${JSON.stringify(url('server/src/index.js'))};

let held = null;
let settled = false;
const reply = (id, payload) => { try { process.send({ id, ...payload }); } catch { /* noop */ } };
const errInfo = (e) => ({
  ok: false,
  error: String((e && e.message) || e),
  code: e && e.code,
  status: e && e.status,
  lock: e && e.lock ? { owner: e.lock.owner, started_at: e.lock.started_at, lock_id: e.lock.lock_id, scope: e.lock.scope } : null,
  lock_key: e && e.lock_key,
  release_operation: e && e.release_operation,
  conflicts: e && e.conflicts,
  external_backup_dir: e && e.external_backup_dir,
  active: getActivePublishLocks(),
});

process.on('message', async (msg) => {
  const id = msg && msg.id;
  try {
    if (msg.cmd === 'locks') return reply(id, { ok: true, active: getActivePublishLocks() });
    if (msg.cmd === 'hold') {
      settled = false;
      withReleaseLock(msg.project, msg.opts || {}, (lock) => {
        reply(id, { ok: true, event: 'held', lock: { owner: lock.owner, started_at: lock.started_at, key: lock.key, scope: lock.scope } });
        return new Promise((resolve) => { held = { resolve }; });
      }, msg.owner)
        .then(() => { settled = true; })
        .catch(() => { settled = true; });
      return;
    }
    if (msg.cmd === 'unhold') {
      if (!held) return reply(id, { ok: false, error: 'no held lock' });
      const r = held; held = null; r.resolve('released');
      setImmediate(() => reply(id, { ok: true, settled, active: getActivePublishLocks() }));
      return;
    }
    if (msg.cmd === 'throwSync') {
      try {
        withReleaseLock(msg.project, msg.opts || {}, () => { throw new Error(msg.message || 'boom-sync'); }, msg.owner);
        return reply(id, { ok: true, unexpected: true, active: getActivePublishLocks() });
      } catch (e) { return reply(id, { ...errInfo(e), active: getActivePublishLocks() }); }
    }
    if (msg.cmd === 'throwAsync') {
      try {
        await withReleaseLock(msg.project, msg.opts || {}, async () => {
          await new Promise((r) => setTimeout(r, msg.delay || 20));
          throw new Error(msg.message || 'boom-async');
        }, msg.owner);
        return reply(id, { ok: true, unexpected: true, active: getActivePublishLocks() });
      } catch (e) { return reply(id, { ...errInfo(e), active: getActivePublishLocks() }); }
    }
    if (msg.cmd === 'rollbackWrapped') {
      const project = msg.project;
      const db = getDb(project);
      const force = msg.force === true;
      const result = runRollbackLocked(project, { ...(msg.opts || {}), operator: msg.operator || 'CW-rollback' }, () => rollbackPublish(project, db, msg.jobId, { force }));
      return reply(id, { ok: true, result, active: getActivePublishLocks() });
    }
    return reply(id, { ok: false, error: 'unknown cmd: ' + String(msg.cmd) });
  } catch (e) {
    reply(id, errInfo(e));
  }
});
`;
  const f = path.join(dir, 'cw-bootstrap.mjs');
  fs.writeFileSync(f, code, 'utf8');
  return f;
}

function sampleFixture() {
  const textLf = '{\n  "100": {\n    "name": "木剑",\n    "price": 100\n  }\n}';
  const fpA = detectFingerprint(textLf);
  const textCrlf = textLf.replace(/\n/g, '\r\n');
  const fpB = detectFingerprint(textCrlf);
  const files = [
    {
      path: 'resources/data/original/items.json',
      fingerprint: fpA,
      changes: [
        {
          asset_id: 'a1', category: 'original_item', biz_key: '100', name: '木剑', is_new: false,
          changes: [
            { field: 'price', label: '价格', old: 100, new: 200 },
            { field: 'name', label: '名称', old: '木剑', new: '铁剑' },
          ],
          data: '{"name":"铁剑","price":200}',
        },
      ],
    },
    {
      path: 'resources/data/original/monsters.json',
      fingerprint: detectFingerprint('{\n\t"a": 1\n}'),
      changes: [
        {
          asset_id: 'm1', category: 'original_monster', biz_key: '1', name: '鸡', is_new: true,
          changes: [{ field: 'hp', label: '血量', old: null, new: 50 }],
          data: '{"hp":50}',
        },
      ],
    },
  ];
  return { textLf, textCrlf, fpA, fpB, files };
}

function unitDiffTokenTests() {
  console.log('\n[CW1] diffToken 一次性令牌纯函数契约');
  resetDiffTokenStore();
  const { files, fpA, fpB } = sampleFixture();
  const scope = { asset_ids: ['a1'], category: 'original_item', include_prob: true, include_config: true, allow_restore: false };
  const projectId = 'proj_cw_unit';
  const t0 = 1_700_000_000_000;

  ok('C1 无项目 → 拒绝（diff_token_project_required）', (() => { try { createDiffToken({ files }); return false; } catch (e) { return e instanceof DiffTokenError && e.code === DIFF_TOKEN_CODES.PROJECT_REQUIRED; } })());
  ok('C1 空 diff → 拒绝（diff_token_empty_diff）', (() => { try { createDiffToken({ project_id: projectId, files: [] }); return false; } catch (e) { return e.code === DIFF_TOKEN_CODES.EMPTY_DIFF; } })());
  ok('C1 ttl 越界（0 / 负数 / 超上限）→ 拒绝（diff_token_invalid_ttl）', [0, -5, MAX_TTL_MS + 1].every((ttl) => { try { createDiffToken({ project_id: projectId, files }, { ttlMs: ttl }); return false; } catch (e) { return e.code === DIFF_TOKEN_CODES.INVALID_TTL; } }));

  const token = createDiffToken({ project_id: projectId, files, scope }, { now: t0 });
  ok('C1 令牌格式为 dt1.<payload>.<sig> 三段', /^dt1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token), token.slice(0, 40));
  const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
  ok('C1 默认短期有效期=5 分钟（exp-iat === DEFAULT_TTL_MS）且带 jti', payload.exp - payload.iat === DEFAULT_TTL_MS && typeof payload.jti === 'string' && payload.jti.length === 32, JSON.stringify({ iat: payload.iat, exp: payload.exp, ttl: DEFAULT_TTL_MS }));

  const legal = checkDiffToken(token, { project_id: projectId, files, scope }, { now: t0 + 1000 });
  ok('C1 合法令牌校验通过（ok=true、remaining_ms、jti、scope）', legal.ok === true && legal.remaining_ms === DEFAULT_TTL_MS - 1000 && legal.jti === payload.jti && legal.scope.category === 'original_item', JSON.stringify(legal).slice(0, 200));
  ok('C1 首次校验消费成功、再次提交同一令牌 → diff_token_replayed 409', (() => { const r = checkDiffToken(token, { project_id: projectId, files, scope }, { now: t0 + 2000 }); return r.ok === false && r.error.code === DIFF_TOKEN_CODES.REPLAYED && r.error.status === 409; })());
  ok('C1 一次性消费表记录该 jti（数量 1）', getDiffTokenStoreSize() === 1, String(getDiffTokenStoreSize()));

  // 校验失败不消耗：篡改摘要失败后，合法提交仍可用，且之后才可判定重放
  const token2 = createDiffToken({ project_id: projectId, files, scope }, { now: t0 });
  const tamperedSummary = files.map((f, i) => i === 0 ? { ...f, changes: [{ ...f.changes[0], changes: [{ field: 'price', old: 100, new: 999 }] }] } : f);
  const rSum = checkDiffToken(token2, { project_id: projectId, files: tamperedSummary, scope }, { now: t0 + 1000 });
  ok('C1 篡改逐字段变更摘要（价格 200→999）→ diff_token_summary_mismatch', rSum.ok === false && rSum.error.code === DIFF_TOKEN_CODES.SUMMARY_MISMATCH, JSON.stringify(rSum).slice(0, 240));
  const rSumAgain = checkDiffToken(token2, { project_id: projectId, files, scope }, { now: t0 + 1100 });
  ok('C1 失败校验不消耗令牌：随后合法提交仍通过', rSumAgain.ok === true, JSON.stringify(rSumAgain).slice(0, 200));
  const rRep = checkDiffToken(token2, { project_id: projectId, files, scope }, { now: t0 + 1200 });
  ok('C1 合法消费后重放 → diff_token_replayed', rRep.ok === false && rRep.error.code === DIFF_TOKEN_CODES.REPLAYED, JSON.stringify(rRep).slice(0, 200));

  const tokenFp = createDiffToken({ project_id: projectId, files, scope }, { now: t0 });
  const wrongFp = files.map((f, i) => i === 0 ? { ...f, fingerprint: fpB } : f);
  const rFp = checkDiffToken(tokenFp, { project_id: projectId, files: wrongFp, scope }, { now: t0 + 1000 });
  ok('C1 篡改目标文件指纹（LF→CRLF）→ diff_token_fingerprint_mismatch', rFp.ok === false && rFp.error.code === DIFF_TOKEN_CODES.FINGERPRINT_MISMATCH && (rFp.error.detail.paths || []).includes(files[0].path), JSON.stringify(rFp).slice(0, 240));
  const rFpIndent = checkDiffToken(tokenFp, { project_id: projectId, files: files.map((f, i) => i === 0 ? { ...f, fingerprint: { ...fpA, indent: '    ' } } : f), scope }, { now: t0 + 1000 });
  ok('C1 仅缩进指纹变化（2sp→4sp）→ diff_token_fingerprint_mismatch', rFpIndent.ok === false && rFpIndent.error.code === DIFF_TOKEN_CODES.FINGERPRINT_MISMATCH);

  const rProj = checkDiffToken(tokenFp, { project_id: 'proj_other', files, scope }, { now: t0 + 1000 });
  ok('C1 错项目 → diff_token_project_mismatch', rProj.ok === false && rProj.error.code === DIFF_TOKEN_CODES.PROJECT_MISMATCH, JSON.stringify(rProj).slice(0, 200));
  const rScope = checkDiffToken(tokenFp, { project_id: projectId, files, scope: { ...scope, category: 'monster' } }, { now: t0 + 1000 });
  ok('C1 范围变化（category）→ diff_token_scope_mismatch', rScope.ok === false && rScope.error.code === DIFF_TOKEN_CODES.SCOPE_MISMATCH);
  const rScope2 = checkDiffToken(tokenFp, { project_id: projectId, files, scope: { ...scope, include_prob: false } }, { now: t0 + 1000 });
  ok('C1 范围变化（include_prob=false）→ diff_token_scope_mismatch', rScope2.ok === false && rScope2.error.code === DIFF_TOKEN_CODES.SCOPE_MISMATCH);

  const rExpired = checkDiffToken(tokenFp, { project_id: projectId, files, scope }, { now: t0 + DEFAULT_TTL_MS });
  ok('C1 到达过期时间（now>=exp）→ diff_token_expired', rExpired.ok === false && rExpired.error.code === DIFF_TOKEN_CODES.EXPIRED, JSON.stringify(rExpired).slice(0, 200));
  const rJustBefore = checkDiffToken(tokenFp, { project_id: projectId, files, scope }, { now: t0 + DEFAULT_TTL_MS - 1 });
  ok('C1 过期前 1ms 仍有效', rJustBefore.ok === true);

  // 载荷/签名篡改
  const parts = tokenFp.split('.');
  const pl = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  const tamperedPayload = Buffer.from(JSON.stringify({ ...pl, exp: pl.exp + 999999 }), 'utf8').toString('base64url');
  const rTamperPayload = checkDiffToken(`dt1.${tamperedPayload}.${parts[2]}`, { project_id: projectId, files, scope }, { now: t0 + 1000 });
  ok('C1 篡改载荷（延长 exp，保留旧签名）→ diff_token_invalid', rTamperPayload.ok === false && rTamperPayload.error.code === DIFF_TOKEN_CODES.INVALID);
  const badSig = parts[2].slice(0, -2) + (parts[2].slice(-2) === 'AA' ? 'BB' : 'AA');
  const rBadSig = checkDiffToken(`dt1.${parts[1]}.${badSig}`, { project_id: projectId, files, scope }, { now: t0 + 1000 });
  ok('C1 篡改签名 → diff_token_invalid', rBadSig.ok === false && rBadSig.error.code === DIFF_TOKEN_CODES.INVALID);
  ok('C1 空格/非字符串/缺令牌 → diff_token_required / malformed', checkDiffToken('', {}).error.code === DIFF_TOKEN_CODES.REQUIRED && checkDiffToken(null, {}).error.code === DIFF_TOKEN_CODES.REQUIRED && checkDiffToken('not-a-token', {}).error.code === DIFF_TOKEN_CODES.MALFORMED && checkDiffToken('dt2.a.b', {}).error.code === DIFF_TOKEN_CODES.MALFORMED);
  const wrongSecret = checkDiffToken(tokenFp, { project_id: projectId, files, scope }, { now: t0 + 1000, secret: 'other-secret' });
  ok('C1 其他密钥签发/校验 → diff_token_invalid', wrongSecret.ok === false && wrongSecret.error.code === DIFF_TOKEN_CODES.INVALID);
  const customTok = createDiffToken({ project_id: projectId, files, scope }, { now: t0, secret: 'cw-secret' });
  ok('C1 显式注入 secret 可独立签发/校验', checkDiffToken(customTok, { project_id: projectId, files, scope }, { now: t0 + 1000, secret: 'cw-secret', consume: false }).ok === true);

  // 规范化：展示额外字段 / 指纹对象与描述字符串 / 顺序无关
  const tokenNorm = createDiffToken({ project_id: projectId, files, scope }, { now: t0 });
  const displayFiles = files.map((f) => ({
    path: f.path,
    fingerprint: f.fingerprint,
    fingerprint_desc: describeFingerprint(f.fingerprint),
    fingerprint_reason: null,
    changes: f.changes.map((c) => ({ ...c, changes: [...c.changes].reverse(), name: '展示名' })),
  })).reverse();
  const altFiles = files.map((f, i) => i === 0 ? { ...f, fingerprint: describeFingerprint(f.fingerprint) } : f);
  ok('C1 展示层 files（倒序 + 额外字段 + 字段顺序变化）仍与令牌摘要一致',
    canonicalDiffSummary(displayFiles).map((f) => f.path).join(',') === canonicalDiffSummary(files).map((f) => f.path).join(',')
    && checkDiffToken(tokenNorm, { project_id: projectId, files: altFiles, scope }, { now: t0 + 1000, consume: false }).ok === true);
  ok('C1 指纹对象与 describeFingerprint 字符串等价（canonicalFingerprint）',
    canonicalFingerprint(fpA) === describeFingerprint(fpA) && canonicalFingerprint(describeFingerprint(fpA)) === describeFingerprint(fpA) && canonicalFingerprint(null) === null);
  ok('C1 fingerprintOfText 与 formatFingerprint 口径一致', fingerprintOfText(files[0] && '{\n  "a": 1\n}') === describeFingerprint(detectFingerprint('{\n  "a": 1\n}')));

  // 文件集合变化 & 范围规范化
  const rMissing = checkDiffToken(tokenNorm, { project_id: projectId, files: files.slice(0, 1), scope }, { now: t0 + 1000 });
  ok('C1 目标文件集合减少 → diff_token_summary_mismatch（file_set_changed）', rMissing.ok === false && rMissing.error.code === DIFF_TOKEN_CODES.SUMMARY_MISMATCH && rMissing.error.detail.reason === 'file_set_changed');
  const extraFile = { path: 'resources/data/original/shops.json', fingerprint: fpA, changes: [{ asset_id: 's1', category: 'shop', biz_key: '1', changes: [{ field: 'x', old: 1, new: 2 }] }] };
  const rExtra = checkDiffToken(tokenNorm, { project_id: projectId, files: [...files, extraFile], scope }, { now: t0 + 1000 });
  ok('C1 目标文件集合增加 → diff_token_summary_mismatch（file_set_changed）', rExtra.ok === false && rExtra.error.code === DIFF_TOKEN_CODES.SUMMARY_MISMATCH && rExtra.error.detail.reason === 'file_set_changed');
  ok('C1 scope 规范化（asset_ids 重复/乱序等价）', JSON.stringify(normalizeReleaseScope({ asset_ids: ['b', 'a'], operator: 'x', force: true })) === JSON.stringify({ asset_ids: ['b', 'a'] })
    && checkDiffToken(createDiffToken({ project_id: projectId, files, scope: { asset_ids: ['a1', 'a1'] } }, { now: t0 }), { project_id: projectId, files, scope: { asset_ids: ['a1'], include_prob: true } }, { now: t0 + 1, consume: false }).ok === true);

  // 两张同内容令牌互不干扰
  resetDiffTokenStore();
  const ta = createDiffToken({ project_id: projectId, files, scope }, { now: t0 });
  const tb = createDiffToken({ project_id: projectId, files, scope }, { now: t0 });
  ok('C1 同 diff 两次签发 jti 不同且各自一次性可用',
    checkDiffToken(ta, { project_id: projectId, files, scope }, { now: t0 + 1 }).ok === true
    && checkDiffToken(tb, { project_id: projectId, files, scope }, { now: t0 + 2 }).ok === true
    && checkDiffToken(ta, { project_id: projectId, files, scope }, { now: t0 + 3 }).error.code === DIFF_TOKEN_CODES.REPLAYED);
  resetDiffTokenStore();
}

async function unitReleaseLockTests() {
  console.log('\n[CW2] releaseLock 共享互斥封装契约（纯模块级）');
  const project = { id: 'proj_cw_lock', path: 'E:/cw/not/used' };
  const scope = { asset_ids: ['a1'] };
  ok('C2 初始无锁', getActiveReleaseLocks(project.id).length === 0 && isReleaseLocked(project.id) === false);
  ok('C2 normalizeReleaseScope 仅保留 scope 字段（忽略 force/operator/action）', (() => {
    const n = normalizeReleaseScope({ ...scope, force: true, operator: 'alice', action: 'rollback', unknown: 1 });
    return JSON.stringify(n) === JSON.stringify({ asset_ids: ['a1'] });
  })());
  const expectedKey = PUB.publishLockKey(project, scope);
  ok('C2 releaseLockKey 与 publisher.publishLockKey 完全一致', releaseLockKey(project, { ...scope, force: true }) === expectedKey, `${releaseLockKey(project, scope)} vs ${expectedKey}`);
  ok('C2 normalizeReleaseScope 不改变 publishLockKey（force 不参与锁 key）',
    PUB.publishLockKey(project, normalizeReleaseScope({ ...scope, force: true })) === PUB.publishLockKey(project, scope));

  // 同步返回 + 锁在 fn 期间可见 + 释放
  let seenLock = null;
  const ret = withReleaseLock(project, { ...scope, operator: 'cw-sync' }, (lock, meta) => {
    seenLock = { owner: lock.owner, key: lock.key, active: getActiveReleaseLocks(project.id).length, metaKey: meta.lock_key };
    return 'ok-result';
  });
  ok('C2 同步 fn 返回原值、fn 内锁生效（owner/scope/key 透传）', ret === 'ok-result' && seenLock.owner === 'cw-sync' && seenLock.active === 1 && seenLock.key === expectedKey && seenLock.metaKey === expectedKey, JSON.stringify(seenLock));
  ok('C2 同步结束时 finally 释放无泄漏', getActiveReleaseLocks(project.id).length === 0);

  // 同步抛错
  let syncErr = null;
  try { withReleaseLock(project, scope, () => { throw new Error('sync-boom'); }); } catch (e) { syncErr = e; }
  ok('C2 同步抛错原样透传且锁已释放', !!syncErr && syncErr.message === 'sync-boom' && getActiveReleaseLocks(project.id).length === 0);

  // 双参形态 withReleaseLock(project, fn)
  let twoArgOwner = null;
  const twoArgRet = withReleaseLock(project, (lock) => { twoArgOwner = lock.owner; return 7; }, 'cw-two-arg');
  ok('C2 支持 withReleaseLock(project, fn, owner) 形态', twoArgRet === 7 && twoArgOwner === 'cw-two-arg' && getActiveReleaseLocks(project.id).length === 0);

  // 非法参数
  ok('C2 非函数 fn / 缺 project.id 抛 TypeError', (() => { try { withReleaseLock(project, {}, null); return false; } catch (e) { return e instanceof TypeError; } })() && (() => { try { withReleaseLock({}, () => 1); return false; } catch (e) { return e instanceof TypeError; } })());

  // 并发（异步）publish + rollback：同一把锁互斥，后到者 409 publish_conflict 且带锁信息
  let releaseFirst = null;
  const first = withReleaseLock(project, { ...scope, operator: 'cw-publisher', action: 'publish' }, () => new Promise((resolve) => { releaseFirst = () => resolve('publish-done'); }));
  let conflict = null;
  try {
    runRollbackLocked(project, { ...scope, force: true, operator: 'cw-rollback' }, () => 'should-not-run');
  } catch (e) { conflict = e; }
  ok('C2 并发 publish 持锁时 rollback 立即 409 publish_conflict（不执行 fn）', !!conflict && conflict.code === 'publish_conflict' && conflict.status === 409 && conflict.release_lock === true && conflict.release_operation === 'cw-rollback', JSON.stringify({ code: conflict && conflict.code, status: conflict && conflict.status, op: conflict && conflict.release_operation }));
  ok('C2 冲突错误透出持锁者 / 锁 key / 开始时间（原 publisher 锁结构保留）',
    !!conflict && conflict.lock && conflict.lock.owner === 'cw-publisher' && !!conflict.lock.started_at && typeof conflict.lock_key === 'string' && conflict.lock_key.includes('assets=a1') && !!(conflict.lock.scope && Array.isArray(conflict.lock.scope.asset_ids)),
    JSON.stringify(conflict && { lock: conflict.lock, key: conflict.lock_key }).slice(0, 300));
  ok('C2 冲突时 lock_key 与 scope 规范化键一致且 force 不改变冲突判定', conflict && conflict.lock_key === PUB.publishLockKey(project, scope));
  releaseFirst();
  await first;
  ok('C2 等待首个异步操作结束后锁释放（finally 无泄漏）', getActiveReleaseLocks(project.id).length === 0);

  // 异步抛错：finally 释放
  let asyncErr = null;
  try {
    await runPublishLocked(project, { ...scope, operator: 'cw-async-fail' }, async () => {
      await sleep(15);
      if (getActiveReleaseLocks(project.id).length !== 1) throw new Error('lock missing inside');
      throw new Error('async-boom');
    });
  } catch (e) { asyncErr = e; }
  ok('C2 异步抛错原样透传且锁释放（finally）', !!asyncErr && asyncErr.message === 'async-boom' && getActiveReleaseLocks(project.id).length === 0);

  // fn 内二次取锁（模拟 rollback 嵌套在已持锁 scope 内）→ 冲突，外层释放后内层可重试
  let retryOk = false;
  const outer = await (async () => {
    const r = await withReleaseLock(project, { ...scope, operator: 'cw-outer', action: 'publish' }, async () => {
      await sleep(10);
      try { runRollbackLocked(project, scope, () => 1); } catch (e) {
        if (!e || e.code !== 'publish_conflict') return 'unexpected';
        await sleep(5);
        return 'conflict-confirmed';
      }
      return 'no-conflict';
    });
    return r;
  })();
  ok('C2 持锁期间同项目回滚必然冲突（项目级互斥，scope 不同也互斥）', outer === 'conflict-confirmed' && getActiveReleaseLocks(project.id).length === 0);
  try {
    const r = runRollbackLocked(project, { ...scope, operator: 'cw-retry' }, () => 'retry-ok');
    retryOk = r === 'retry-ok' && getActiveReleaseLocks(project.id).length === 0;
  } catch { retryOk = false; }
  ok('C2 释放后同 scope 回滚重试成功且无残留锁', retryOk);

  // 不同 scope 仍互斥（项目级锁，scope 仅作冲突提示）
  const diffScopeConflict = await withReleaseLock(project, { category: 'original_item', operator: 'cw-cat' }, async () => {
    await sleep(5);
    try { withReleaseLock(project, { asset_ids: ['other'] }, () => 1, 'cw-other'); return null; } catch (e) { return e; }
  });
  ok('C2 不同 scope 同项目仍互斥（publish_conflict 409，scope 透传当前持有者范围）', !!diffScopeConflict && diffScopeConflict.code === 'publish_conflict' && diffScopeConflict.status === 409 && diffScopeConflict.lock.scope.category === 'original_item' && getActiveReleaseLocks(project.id).length === 0, JSON.stringify(diffScopeConflict && { code: diffScopeConflict.code, scope: diffScopeConflict.lock && diffScopeConflict.lock.scope }));
}

async function main() {
  console.log(`[CW0] 环境与隔离目录（端口 ${PORT}，MOD_TMP=${MOD_TMP}）`);
  if (await portOccupied(PORT)) {
    console.error(`端口 ${PORT} 已被占用，无法启动临时服务（排队/跳过，不绕过）`);
    process.exitCode = 1;
    return;
  }
  const realSrcAbs = path.join(SOURCE_PROJECT, SRC_FILE);
  ok('真实游戏仓源文件存在（只读参照）', fs.existsSync(realSrcAbs), realSrcAbs);

  unitDiffTokenTests();
  await unitReleaseLockTests();

  // ── 模块源码边界静态核对 ──
  console.log('\n[CW3] 模块边界与接线边界静态核对');
  const dtSrc = fs.readFileSync(path.join(ROOT, 'server/src/core/diffToken.js'), 'utf8');
  const rlSrc = fs.readFileSync(path.join(ROOT, 'server/src/core/releaseLock.js'), 'utf8');
  const pubSrc = fs.readFileSync(path.join(ROOT, 'server/src/core/publisher.js'), 'utf8');
  const routeSrc = fs.readFileSync(path.join(ROOT, 'server/src/routes/publish.js'), 'utf8');
  ok('diffToken.js 零外部依赖（仅 node:crypto + formatFingerprint）', /from 'node:crypto'/.test(dtSrc) && /from '\.\/formatFingerprint\.js'/.test(dtSrc) && !/from '(?!node:|\.)/.test(dtSrc));
  ok('diffToken.js 使用 HMAC + timingSafeEqual + 一次性消费表', /createHmac\('sha256'/.test(dtSrc) && /timingSafeEqual/.test(dtSrc) && /usedTokens/.test(dtSrc));
  ok('releaseLock.js 复用 publisher 锁 API 且不另建锁表', /acquirePublishLock/.test(rlSrc) && /releasePublishLock/.test(rlSrc) && /from '\.\/publisher\.js'/.test(rlSrc) && !/new Map\(/.test(rlSrc));
  ok('releaseLock.js 含 finally 释放与 rollback/publish 双入口', /\.finally\(/.test(rlSrc) && /runPublishLocked/.test(rlSrc) && /runRollbackLocked/.test(rlSrc));
  ok('publisher.js 仍导出 acquirePublishLock/releasePublishLock/publishLockKey/getActivePublishLocks（契约未变）', ['acquirePublishLock', 'releasePublishLock', 'publishLockKey', 'getActivePublishLocks'].every((k) => typeof PUB[k] === 'function'));
  ok('publisher.js 未被本会话改写（发布锁/回滚冲突语义仍在原处）', /export function acquirePublishLock/.test(pubSrc) && /export function rollbackPublish/.test(pubSrc) && /rollback_conflict/.test(pubSrc));
  ok('routes/publish.js 仍保持原两步接口（未改接线，整改包未挂载）', /r\.post\('\/diff'/.test(routeSrc) && /r\.post\('\/'/.test(routeSrc) && /r\.post\('\/:id\/rollback'/.test(routeSrc));

  // ── 隔离临时项目 + 临时服务 ──
  const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-cw-data-'));
  const TMP_PROJECT = path.join(DATA_DIR, 'proj');
  const srcAbs = path.join(TMP_PROJECT, SRC_FILE);
  fs.mkdirSync(path.dirname(srcAbs), { recursive: true });
  const initialText = fs.readFileSync(realSrcAbs, 'utf8');
  fs.writeFileSync(srcAbs, initialText, 'utf8');
  const initialFp = detectFingerprint(initialText);
  const initialFpDesc = describeFingerprint(initialFp);
  const realBefore = { size: fs.statSync(realSrcAbs).size, mtimeMs: fs.statSync(realSrcAbs).mtimeMs, sha256: sha256(fs.readFileSync(realSrcAbs, 'utf8')) };
  const realDbPath = path.join(SOURCE_PROJECT, '.asset-board', 'asset-board.db');
  const realDbBefore = fs.existsSync(realDbPath) ? { size: fs.statSync(realDbPath).size, mtimeMs: fs.statSync(realDbPath).mtimeMs } : null;

  const bootstrap = writeBootstrap(DATA_DIR);
  const srv = spawn(process.execPath, [bootstrap], {
    cwd: path.join(ROOT, 'server'),
    env: { ...process.env, PORT: String(PORT), ASSETBOARD_DATA_DIR: DATA_DIR, ASSETBOARD_SAVE_DIR: path.join(DATA_DIR, 'saves') },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  let srvLog = '';
  srv.stdout.on('data', (d) => { srvLog += d; });
  srv.stderr.on('data', (d) => { srvLog += d; });
  const pendingIpc = new Map();
  let ipcSeq = 0;
  srv.on('message', (m) => {
    if (m && m.id && pendingIpc.has(m.id)) {
      const cb = pendingIpc.get(m.id);
      pendingIpc.delete(m.id);
      cb(m);
    }
  });
  const ipc = (msg) => new Promise((resolve, reject) => {
    const id = ++ipcSeq;
    pendingIpc.set(id, resolve);
    try { srv.send({ ...msg, id }); } catch (e) { pendingIpc.delete(id); reject(e); }
  });
  let db = null;

  try {
    const j = async (method, p, body) => {
      let lastErr = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const r = await fetch(BASE + p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
          let data = null;
          try { data = await r.json(); } catch { data = { success: false, raw: await r.text().catch(() => '') }; }
          return { status: r.status, ...data };
        } catch (e) { lastErr = e; await sleep(120); }
      }
      throw lastErr;
    };
    let health = null;
    for (let i = 0; i < 80; i++) {
      try { health = await j('GET', '/api/health'); if (health.ok) break; } catch { /* wait */ }
      await sleep(150);
    }
    ok('临时服务启动成功（5199，隔离 DATA_DIR）', !!(health && health.success && health.data && health.data.ok), srvLog.slice(-400));
    if (!health || !health.success) throw new Error('临时服务未启动：' + srvLog.slice(-1500));

    const reg = await j('POST', '/api/projects', { name: 'CW 发布原子性临时项目', path: TMP_PROJECT });
    ok('临时项目登记成功', reg.success === true && !!(reg.data && reg.data.id), JSON.stringify(reg).slice(0, 240));
    const pid = reg.data.id;
    const imp = await j('POST', `/api/import?project=${pid}&categories=original_item`, {});
    ok('original_item 导入成功（真实源副本）', imp.success === true && ((imp.data && imp.data.assets && imp.data.assets.inserted) || 0) > 0, JSON.stringify(imp).slice(0, 300));

    const project = { id: pid, path: TMP_PROJECT, name: 'CW 发布原子性临时项目' };
    db = getDb(project);
    const probe = db.prepare("SELECT id, category, biz_key, data, source_hash FROM asset WHERE project_id=? AND category='original_item' ORDER BY CAST(biz_key AS INTEGER) LIMIT 1").get(pid);
    ok('定位探针资产', !!probe, JSON.stringify(probe && { id: probe.id, biz_key: probe.biz_key }));
    const editPrice = async (value) => {
      const cur = db.prepare('SELECT data FROM asset WHERE id=?').get(probe.id);
      const d = JSON.parse(cur.data);
      d.price = value;
      return j('PUT', `/api/assets/${probe.id}?project=${pid}`, { data: d });
    };
    const jobCount = () => db.prepare('SELECT COUNT(*) c FROM publish_job WHERE project_id=?').get(pid).c;
    const jobRow = (id) => db.prepare('SELECT id, status FROM publish_job WHERE id=?').get(id);
    const sourceText = () => fs.readFileSync(srcAbs, 'utf8');
    const fpSig = (text) => describeFingerprint(detectFingerprint(text));
    const scopeFix = { asset_ids: [probe.id] };

    // ── CW4：真实 diff → 令牌绑定 → 篡改/过期/重放 → 两步发布回归 ──
    console.log('\n[CW4] 真实 diff 令牌绑定与两步发布（隔离临时项目）');
    const up1 = await editPrice(55555);
    ok('C4 草稿保存成功（price=55555）', up1.success === true && db.prepare('SELECT status FROM asset WHERE id=?').get(probe.id).status === 'draft', JSON.stringify(up1).slice(0, 200));
    const diff1 = await j('POST', `/api/publish/diff?project=${pid}`, scopeFix);
    const files1 = diff1.success && diff1.data && Array.isArray(diff1.data.files) ? diff1.data.files : [];
    ok('C4 POST /api/publish/diff 返回 1 个待发布文件且带真实格式指纹与逐字段变更', files1.length === 1 && files1[0].path === SRC_FILE && !!files1[0].fingerprint && Array.isArray(files1[0].changes) && files1[0].changes[0].changes.some((c) => c.field === 'price' && c.new === 55555), JSON.stringify(files1).slice(0, 320));
    ok('C4 diff 指纹与只读探测口径一致（初始指纹）', canonicalFingerprint(files1[0].fingerprint) === initialFpDesc, `${canonicalFingerprint(files1[0].fingerprint)} vs ${initialFpDesc}`);

    // 兼容性：用 detectFingerprint 对象签发，用 /diff 展示 files（含 fingerprint_desc）校验
    const tObj = createDiffToken({ project_id: pid, files: files1.map((f) => ({ ...f, fingerprint: detectFingerprint(sourceText()), fingerprint_desc: undefined })), scope: scopeFix }, { ttlMs: 60_000 });
    ok('C4 令牌兼容 formatFingerprint 对象/描述两形态（/diff 展示 files 可直接校验）', checkDiffToken(tObj, { project_id: pid, files: files1, scope: scopeFix }, { consume: false }).ok === true);

    // 过期（真实令牌 + 注入时间）
    const nowReal = Date.now();
    const tExp = createDiffToken({ project_id: pid, files: files1, scope: scopeFix }, { ttlMs: 1000, now: nowReal - 5000 });
    const rRealExpired = checkDiffToken(tExp, { project_id: pid, files: files1, scope: scopeFix }, { now: nowReal });
    ok('C4 真实 diff 令牌过期后被拒绝（diff_token_expired）', rRealExpired.ok === false && rRealExpired.error.code === DIFF_TOKEN_CODES.EXPIRED, JSON.stringify(rRealExpired).slice(0, 200));

    // 真实草稿变更 → 旧令牌摘要失效
    const tOld = createDiffToken({ project_id: pid, files: files1, scope: scopeFix }, { ttlMs: 60_000 });
    const up2 = await editPrice(66666);
    ok('C4 二次草稿修改成功（price=66666）', up2.success === true);
    const diff2 = await j('POST', `/api/publish/diff?project=${pid}`, scopeFix);
    const files2 = diff2.data.files;
    const rOld = checkDiffToken(tOld, { project_id: pid, files: files2, scope: scopeFix });
    ok('C4 草稿再次变更后旧令牌被拒绝（diff_token_summary_mismatch）', rOld.ok === false && rOld.error.code === DIFF_TOKEN_CODES.SUMMARY_MISMATCH, JSON.stringify(rOld).slice(0, 220));

    // 真实格式漂移 → 旧令牌指纹失效；恢复后原令牌仍可用（失败不消耗）
    const tDrift = createDiffToken({ project_id: pid, files: files2, scope: scopeFix }, { ttlMs: 60_000 });
    const driftPre = files2[0] ? sourceText() : '';
    const driftFmt = driftPre.replace(/^  /gm, '    ').replace(/\n/g, '\r\n');
    fs.writeFileSync(srcAbs, driftFmt, 'utf8');
    const diffDrift = await j('POST', `/api/publish/diff?project=${pid}`, scopeFix);
    const rDrift = checkDiffToken(tDrift, { project_id: pid, files: diffDrift.data.files, scope: scopeFix });
    ok('C4 源文件格式被外部漂移后（LF/2sp→CRLF/4sp）令牌指纹校验失败（diff_token_fingerprint_mismatch）', rDrift.ok === false && rDrift.error.code === DIFF_TOKEN_CODES.FINGERPRINT_MISMATCH, JSON.stringify(rDrift).slice(0, 260));
    fs.writeFileSync(srcAbs, driftPre, 'utf8');
    const diffBack = await j('POST', `/api/publish/diff?project=${pid}`, scopeFix);
    const rBack = checkDiffToken(tDrift, { project_id: pid, files: diffBack.data.files, scope: scopeFix });
    ok('C4 格式恢复后原令牌仍可通过（失败校验不消耗，且与 /diff 展示 files 同口径）', rBack.ok === true, JSON.stringify(rBack).slice(0, 200));
    const rReplayReal = checkDiffToken(tDrift, { project_id: pid, files: diffBack.data.files, scope: scopeFix });
    ok('C4 同一令牌二次提交 → diff_token_replayed 409', rReplayReal.ok === false && rReplayReal.error.code === DIFF_TOKEN_CODES.REPLAYED && rReplayReal.error.status === 409);

    // 合法 diff → 令牌 → 发布（附 diff_token 字段，便于 C 挂载后同一脚本无缝通过）
    const tPublish = createDiffToken({ project_id: pid, files: diffBack.data.files, scope: scopeFix }, { ttlMs: 60_000 });
    ok('C4 发布前令牌校验通过（合法路径）', checkDiffToken(tPublish, { project_id: pid, files: diffBack.data.files, scope: scopeFix }, { consume: false }).ok === true);
    const beforePubText = sourceText();
    const pub1 = await j('POST', `/api/publish?project=${pid}`, { ...scopeFix, diff_token: tPublish });
    const publishedText = sourceText();
    const job1 = pub1.data && pub1.data.job_id;
    ok('C4 POST /api/publish 成功（200 + job_id，既有两步发布零回归）', pub1.status === 200 && pub1.success === true && !!job1, JSON.stringify(pub1).slice(0, 320));
    ok('C4 发布后源文件含新值 66666 且格式指纹零漂移（字节已变化）', /66666/.test(publishedText) && publishedText !== beforePubText && fpSig(publishedText) === initialFpDesc, `${fpSig(publishedText)} vs ${initialFpDesc}`);
    ok('C4 发布记录 status=done、change_log 新增 1 条', jobRow(job1) && jobRow(job1).status === 'done' && db.prepare("SELECT COUNT(*) c FROM change_log WHERE project_id=? AND entity='publish' AND entity_id=? AND action='publish'").get(pid, job1).c === 1);

    // ── CW5：服务进程内 IPC 交叉持锁 + publish/rollback 共享互斥 + force 语义 ──
    console.log('\n[CW5] 服务进程内共享互斥（IPC 持锁 / 409 / finally 无泄漏 / force 语义）');
    // 发布已清空 diff，重新制造草稿供后续测试
    const up3 = await editPrice(77777);
    ok('C5 回滚前草稿准备成功（price=77777）', up3.success === true);
    const diffPending = await j('POST', `/api/publish/diff?project=${pid}`, scopeFix);
    const tPending = createDiffToken({ project_id: pid, files: diffPending.data.files, scope: scopeFix }, { ttlMs: 60_000 });
    const jobsHeldBefore = jobCount();
    const held1 = await ipc({ cmd: 'hold', project: { id: pid, path: TMP_PROJECT }, opts: scopeFix, owner: 'CW-slow-publish' });
    ok('C5 IPC 通过 withReleaseLock 持锁成功（owner=CW-slow-publish）', held1.ok === true && held1.lock && held1.lock.owner === 'CW-slow-publish' && String(held1.lock.key).includes('assets=' + probe.id), JSON.stringify(held1).slice(0, 260));

    const pubBlocked = await j('POST', `/api/publish?project=${pid}`, { ...scopeFix, diff_token: tPending });
    ok('C5 持锁期间 POST /api/publish → 409 publish_conflict（复用同一 BA 锁）', pubBlocked.status === 409 && pubBlocked.code === 'publish_conflict' && pubBlocked.lock && pubBlocked.lock.owner === 'CW-slow-publish', JSON.stringify(pubBlocked).slice(0, 320));
    ok('C5 冲突拒绝不新建 publish_job', jobCount() === jobsHeldBefore, `${jobCount()} vs ${jobsHeldBefore}`);

    const rollBlocked = await ipc({ cmd: 'rollbackWrapped', project: { id: pid, path: TMP_PROJECT }, jobId: job1, force: true, opts: scopeFix, operator: 'CW-rollback' });
    ok('C5 持锁期间 rollback（withReleaseLock 包装）→ 409 publish_conflict 且不执行回滚',
      rollBlocked.ok === false && rollBlocked.code === 'publish_conflict' && rollBlocked.status === 409 && rollBlocked.lock && rollBlocked.lock.owner === 'CW-slow-publish' && rollBlocked.release_operation === 'CW-rollback',
      JSON.stringify(rollBlocked).slice(0, 340));
    ok('C5 冲突时回滚未写盘（源文件仍为发布后内容、job 仍 done）', sourceText() === publishedText && jobRow(job1).status === 'done');

    const uh1 = await ipc({ cmd: 'unhold' });
    ok('C5 释放持锁后服务进程内无残留锁（active=0）', uh1.ok === true && uh1.settled === true && Array.isArray(uh1.active) && uh1.active.length === 0, JSON.stringify(uh1).slice(0, 220));

    const throwSync = await ipc({ cmd: 'throwSync', project: { id: pid, path: TMP_PROJECT }, opts: scopeFix, owner: 'CW-throw-sync', message: 'sync-boom' });
    ok('C5 withReleaseLock 内同步抛错 → 错误透传 + 无锁泄漏', throwSync.ok === false && throwSync.error === 'sync-boom' && throwSync.active.length === 0, JSON.stringify(throwSync).slice(0, 220));
    const throwAsync = await ipc({ cmd: 'throwAsync', project: { id: pid, path: TMP_PROJECT }, opts: scopeFix, owner: 'CW-throw-async', message: 'async-boom', delay: 25 });
    ok('C5 withReleaseLock 内异步抛错 → 错误透传 + 无锁泄漏', throwAsync.ok === false && throwAsync.error === 'async-boom' && throwAsync.active.length === 0, JSON.stringify(throwAsync).slice(0, 220));

    // 真实回滚：外部漂移 → withReleaseLock 包装 rollback 默认拒绝 409 rollback_conflict（锁仍释放），force=true 覆盖成功
    const driftText = sourceText().replace(/^  /gm, '    ').replace(/\n/g, '\r\n');
    fs.writeFileSync(srcAbs, driftText, 'utf8');
    const rbConflict = await ipc({ cmd: 'rollbackWrapped', project: { id: pid, path: TMP_PROJECT }, jobId: job1, force: false, opts: scopeFix, operator: 'CW-rollback' });
    ok('C5 外部漂移时 rollback（包装）默认拒绝：409 rollback_conflict + conflicts/external_backup_dir 透传',
      rbConflict.ok === false && rbConflict.code === 'rollback_conflict' && rbConflict.status === 409 && Array.isArray(rbConflict.conflicts) && rbConflict.conflicts.some((c) => c.path === SRC_FILE) && typeof rbConflict.external_backup_dir === 'string' && rbConflict.external_backup_dir.length > 0,
      JSON.stringify(rbConflict).slice(0, 360));
    ok('C5 拒绝后源文件未被覆盖（仍为漂移版本）且抛错路径锁已释放（active=0）', sourceText() === driftText && rbConflict.active.length === 0 && jobRow(job1).status === 'done');

    const rbForce = await ipc({ cmd: 'rollbackWrapped', project: { id: pid, path: TMP_PROJECT }, jobId: job1, force: true, opts: scopeFix, operator: 'CW-rollback' });
    ok('C5 force=true 回滚成功：restored=1、force_override、external_backup_dir，锁无泄漏',
      rbForce.ok === true && rbForce.result && Array.isArray(rbForce.result.restored) && rbForce.result.restored.length === 1 && rbForce.result.force_override === true && typeof rbForce.result.external_backup_dir === 'string' && rbForce.active.length === 0,
      JSON.stringify(rbForce).slice(0, 360));
    ok('C5 force 回滚后源文件还原为发布前内容与原始格式指纹、job=rolled_back', sourceText() === initialText && fpSig(sourceText()) === initialFpDesc && jobRow(job1).status === 'rolled_back', JSON.stringify({ fp: fpSig(sourceText()), status: jobRow(job1).status }).slice(0, 200));

    // 第二循环：包装 publish 成功 → 锁释放；漂移后用既有 HTTP 路由 rollback 验证 409/force 零回归
    console.log('\n[CW6] 包装 publish 成功 + 既有 HTTP 路由 rollback 409/force 零回归');
    const up4 = await editPrice(88888);
    ok('C6 第三轮草稿保存成功（price=88888）', up4.success === true);
    const diff4 = await j('POST', `/api/publish/diff?project=${pid}`, scopeFix);
    const t4 = createDiffToken({ project_id: pid, files: diff4.data.files, scope: scopeFix }, { ttlMs: 60_000 });
    ok('C6 第三轮令牌校验通过', checkDiffToken(t4, { project_id: pid, files: diff4.data.files, scope: scopeFix }).ok === true);
    // 注意：publisher.publish() 内部已 acquirePublishLock（自持锁），不能再套 withReleaseLock（会自冲突 409）；
    // 发布侧走既有路由（内部锁），回滚侧由 withReleaseLock 包同一把锁（见交接 §3 接线点）。
    const pub2 = await j('POST', `/api/publish?project=${pid}`, { ...scopeFix, diff_token: t4 });
    const job2 = pub2.data && pub2.data.job_id;
    const locksAfterPub2 = await ipc({ cmd: 'locks' });
    ok('C6 既有路由发布成功（内部 publish 锁）且发布结束后服务进程内无锁残留',
      pub2.status === 200 && pub2.success === true && !!job2 && jobRow(job2).status === 'done' && locksAfterPub2.ok === true && locksAfterPub2.active.length === 0,
      JSON.stringify({ status: pub2.status, job2, locks: locksAfterPub2 }).slice(0, 320));
    ok('C6 发布后源文件含 88888 且格式指纹保持', /88888/.test(sourceText()) && fpSig(sourceText()) === initialFpDesc);

    // 反向互斥：先持 rollback 锁（模拟回滚执行中），并发 publish 必须 409
    const heldRb = await ipc({ cmd: 'hold', project: { id: pid, path: TMP_PROJECT }, opts: { ...scopeFix, action: 'rollback' }, owner: 'CW-slow-rollback' });
    ok('C6 IPC 持 rollback 锁成功（owner=CW-slow-rollback）', heldRb.ok === true && heldRb.lock && heldRb.lock.owner === 'CW-slow-rollback');
    const jobsBeforeRbBlock = jobCount();
    const pubDuringRb = await j('POST', `/api/publish?project=${pid}`, scopeFix);
    const locksDuringRb = await ipc({ cmd: 'locks' });
    ok('C6 持 rollback 锁期间 publish → 409 publish_conflict（反向互斥）且不建 job',
      pubDuringRb.status === 409 && pubDuringRb.code === 'publish_conflict' && pubDuringRb.lock && pubDuringRb.lock.owner === 'CW-slow-rollback' && jobCount() === jobsBeforeRbBlock
      && locksDuringRb.ok === true && locksDuringRb.active.length === 1,
      JSON.stringify({ pub: pubDuringRb, locks: locksDuringRb }).slice(0, 380));
    const uhRb = await ipc({ cmd: 'unhold' });
    ok('C6 释放 rollback 锁后无残留（active=0）', uhRb.ok === true && uhRb.settled === true && uhRb.active.length === 0, JSON.stringify(uhRb).slice(0, 200));

    // 既有 HTTP 路由回归：漂移 → 409 rollback_conflict → force=true 200
    const drift2 = sourceText().replace(/^  /gm, '    ').replace(/\n/g, '\r\n');
    fs.writeFileSync(srcAbs, drift2, 'utf8');
    const rRouteConflict = await j('POST', `/api/publish/${job2}/rollback?project=${pid}`, {});
    ok('C6 既有路由 rollback 漂移仍返回 409 rollback_conflict + conflicts + external_backup_dir',
      rRouteConflict.status === 409 && rRouteConflict.code === 'rollback_conflict' && Array.isArray(rRouteConflict.conflicts) && typeof rRouteConflict.external_backup_dir === 'string' && /force=true/.test((rRouteConflict.errors && rRouteConflict.errors[0] && rRouteConflict.errors[0].message) || ''),
      JSON.stringify(rRouteConflict).slice(0, 340));
    ok('C6 既有路由冲突拒绝后源文件仍是漂移版本', sourceText() === drift2);
    const rRouteForce = await j('POST', `/api/publish/${job2}/rollback?project=${pid}`, { force: true });
    ok('C6 既有路由 force=true 回滚成功（200、restored=1、force_override）',
      rRouteForce.status === 200 && rRouteForce.success === true && Array.isArray(rRouteForce.data && rRouteForce.data.restored) && rRouteForce.data.restored.length === 1 && rRouteForce.data.force_override === true,
      JSON.stringify(rRouteForce).slice(0, 320));
    ok('C6 既有路由 force 回滚后源文件指纹回到原值、job=rolled_back',
      fpSig(sourceText()) === initialFpDesc && jobRow(job2).status === 'rolled_back');

    // ── CW7：交付文档与口径边界门禁 ──
    console.log('\n[CW7] 报告/交接文档与口径边界（整改包已验证 vs 线上未挂载）');
    const reportPath = path.join(ROOT, '..', 'reports', '发布原子性与互斥整改预演-2026-12-30.md');
    const handoffPath = path.join(ROOT, '..', 'docs', '交接-P2-CW到C.md');
    const reportText = fs.existsSync(reportPath) ? fs.readFileSync(reportPath, 'utf8') : '';
    const handoffText = fs.existsSync(handoffPath) ? fs.readFileSync(handoffPath, 'utf8') : '';
    ok('预演报告存在且记录 CN-R3/CN-R4 与 105 通过 / 0 失败', reportText.length > 0 && reportText.includes('CN-R3') && reportText.includes('CN-R4') && reportText.includes('105 通过 / 0 失败'));
    ok('预演报告如实区分「整改包已验证」与「线上未挂载」', reportText.includes('整改包已验证') && reportText.includes('线上未挂载') && reportText.includes('未修改 `publisher.js`、未修改 `routes/publish.js`'));
    ok('预演报告含错误码（重放/篡改/过期/指纹/摘要）与发布/回滚接线表', ['diff_token_replayed', 'diff_token_invalid', 'diff_token_expired', 'diff_token_fingerprint_mismatch', 'diff_token_summary_mismatch'].every((c) => reportText.includes(c)) && reportText.includes('routes/publish.js:151') && reportText.includes('routes/publish.js:242'));
    ok('交接文档存在且给出三处精确行号（/diff 151、publish 213、rollback 242）', handoffText.length > 0 && handoffText.includes('routes/publish.js:151') && handoffText.includes('routes/publish.js:213') && handoffText.includes('routes/publish.js:242'));
    ok('交接文档明确 diff_token 与 runRollbackLocked 接线范式，并警示 publish 内部已持锁不可再包', handoffText.includes('diff_token') && handoffText.includes('runRollbackLocked') && handoffText.includes('不要') && handoffText.includes('withReleaseLock'));
    ok('交接文档写明整改包已验证 ≠ 线上已挂载与进程内锁/一次性表边界', handoffText.includes('整改包已验证') && handoffText.includes('线上未挂载') && handoffText.includes('进程内'));

    // 真实项目库与真实游戏仓零写入
    console.log('\n[CW8] 真实项目库与真实游戏仓零写入核对');
    const realAfter = { size: fs.statSync(realSrcAbs).size, mtimeMs: fs.statSync(realSrcAbs).mtimeMs, sha256: sha256(fs.readFileSync(realSrcAbs, 'utf8')) };
    ok('真实游戏仓 items.json 零写入（size/mtime/sha256 前后一致）', JSON.stringify(realAfter) === JSON.stringify(realBefore), JSON.stringify({ before: realBefore, after: realAfter }));
    if (realDbBefore) {
      const after = { size: fs.statSync(realDbPath).size, mtimeMs: fs.statSync(realDbPath).mtimeMs };
      ok('真实游戏仓项目库 asset-board.db 零写入', JSON.stringify(after) === JSON.stringify(realDbBefore), JSON.stringify({ before: realDbBefore, after }));
    } else {
      ok('真实游戏仓项目库不存在（隔离核对跳过）', true);
    }

    console.log(`\nrelease_atomicity.test.mjs: 通过 ${pass} / 失败 ${fail}（端口 ${PORT}）`);
    process.exitCode = fail ? 1 : 0;
  } catch (e) {
    fail++;
    console.error('release_atomicity.test.mjs 异常:', e, srvLog.slice(-2000));
    process.exitCode = 1;
  } finally {
    try { if (db) db.close(); } catch { /* noop */ }
    try { srv.kill('SIGTERM'); } catch { /* noop */ }
    await sleep(200);
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* noop */ }
    try { fs.rmSync(MOD_TMP, { recursive: true, force: true }); } catch { /* noop */ }
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) main();
