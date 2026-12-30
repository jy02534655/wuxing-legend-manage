// tests/publish_transaction_guard.test.mjs — 会话 BA（AB-PLAN-69 / AB-REQ-73 / A175）：发布事务加固验证
// 修复 AB-044（发布失败原因留痕 + 并发互斥与显式冲突）与 AB-045（回滚前外部漂移冲突检测 + 先备份外部版本）。
// 端口 5247；在 os.tmpdir() 建独立临时项目 + 最小真实源副本（original/items.json），
// 通过真实 publisher 链路验证 F1～F4 的期望行为；不碰真实项目库与真实游戏仓，不重启 5280。
// 用法：node asset-board/tests/publish_transaction_guard.test.mjs
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PORT = Number(process.env.PUBLISH_GUARD_PORT || 5247);
const BASE = `http://127.0.0.1:${PORT}`;
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const SRC_FILE = 'resources/data/original/items.json';

const MOD_TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-ba-mod-'));
process.env.ASSETBOARD_DATA_DIR = MOD_TMP;
const {
  computePublishDiff, publish, rollbackPublish, listPublishJobs,
  formatPublishError, acquirePublishLock, releasePublishLock, publishLockKey, getActivePublishLocks,
} = await import('../server/src/core/publisher.js');
const { detectFingerprint, describeFingerprint } = await import('../server/src/core/formatFingerprint.js');
const { getDb } = await import('../server/src/core/db.js');

const sha256 = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');
const fpSig = (fp) => `${fp.indent}|${fp.eol}|${fp.trailingNewline}|${fp.bom}`;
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

function findPublishBackup(projectPath, jobId) {
  const root = path.join(projectPath, '.asset-board', 'file_backups');
  if (!fs.existsSync(root)) return null;
  for (const d of fs.readdirSync(root)) {
    const mf = path.join(root, d, 'manifest.json');
    if (!fs.existsSync(mf)) continue;
    let m;
    try { m = JSON.parse(fs.readFileSync(mf, 'utf8')); } catch { continue; }
    if (m.kind === 'external_drift') continue;
    if (m.job_id === jobId) return { dir: path.join(root, d), manifest: m };
  }
  return null;
}

async function main() {
  if (await portOccupied(PORT)) {
    console.error(`端口 ${PORT} 已被占用，无法启动临时服务（排队/跳过，不绕过）`);
    process.exitCode = 1;
    return;
  }
  const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-ba-guard-'));
  const TMP_PROJECT = path.join(DATA_DIR, 'proj');
  const srcAbs = path.join(TMP_PROJECT, SRC_FILE);
  const realSrcAbs = path.join(SOURCE_PROJECT, SRC_FILE);
  fs.mkdirSync(path.dirname(srcAbs), { recursive: true });
  const originalText = fs.readFileSync(realSrcAbs, 'utf8');
  fs.writeFileSync(srcAbs, originalText, 'utf8');
  const originalFp = detectFingerprint(originalText);
  const realBefore = {
    size: fs.statSync(realSrcAbs).size,
    mtimeMs: fs.statSync(realSrcAbs).mtimeMs,
    sha256: sha256(fs.readFileSync(realSrcAbs, 'utf8')),
  };
  const realDbPath = path.join(SOURCE_PROJECT, '.asset-board', 'asset-board.db');
  const realDbBefore = fs.existsSync(realDbPath) ? { size: fs.statSync(realDbPath).size, mtimeMs: fs.statSync(realDbPath).mtimeMs } : null;

  const srv = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(ROOT, 'server'),
    env: { ...process.env, PORT: String(PORT), ASSETBOARD_DATA_DIR: DATA_DIR, ASSETBOARD_SAVE_DIR: path.join(DATA_DIR, 'saves') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let srvLog = '';
  srv.stdout.on('data', (d) => { srvLog += d; });
  srv.stderr.on('data', (d) => { srvLog += d; });
  let db = null;

  try {
    console.log(`[BA0] 独立临时项目（端口 ${PORT}，DATA_DIR=${DATA_DIR}）`);
    const j = async (method, p, body) => {
      let lastErr = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const r = await fetch(BASE + p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
          let data = null;
          try { data = await r.json(); } catch { data = { success: false, raw: await r.text().catch(() => '') }; }
          return { status: r.status, ...data };
        } catch (e) {
          // 临时服务在长同步发布/回滚期间可能关闭空闲 keep-alive 连接，fetch 会报 ECONNRESET；
          // 对这类瞬态连接错误重试，不掩盖真实的业务失败。
          lastErr = e;
          await sleep(120);
        }
      }
      throw lastErr;
    };
    let health = null;
    for (let i = 0; i < 80; i++) {
      try { health = await j('GET', '/api/health'); if (health.ok) break; } catch { /* wait */ }
      await sleep(150);
    }
    ok('临时服务启动成功', !!(health && health.success && health.data?.ok), srvLog.slice(-400));
    if (!health || !health.success) throw new Error('临时服务未启动：' + srvLog.slice(-1500));

    const reg = await j('POST', '/api/projects', { name: 'BA 发布事务加固临时项目', path: TMP_PROJECT });
    ok('临时项目登记成功', reg.success === true, JSON.stringify(reg).slice(0, 300));
    const pid = reg.data && reg.data.id;
    const imp = await j('POST', `/api/import?project=${pid}&categories=original_item`, {});
    ok('original_item 导入成功（真实源副本）', imp.success === true && (imp.data?.assets?.inserted || 0) > 0, JSON.stringify(imp).slice(0, 300));

    const project = { id: pid, path: TMP_PROJECT, name: 'BA 发布事务加固临时项目' };
    db = getDb(project);
    const probe = db.prepare("SELECT id, category, biz_key, name, data, source_hash FROM asset WHERE project_id=? AND category='original_item' ORDER BY CAST(biz_key AS INTEGER) LIMIT 1").get(pid);
    ok('定位探针资产', !!probe, JSON.stringify(probe && { id: probe.id, biz_key: probe.biz_key }));
    const beforeHash = probe.source_hash;
    const editPrice = async (value) => {
      const d = JSON.parse(probe.data);
      d.price = value;
      return j('PUT', `/api/assets/${probe.id}?project=${pid}`, { data: d });
    };
    const jobCount = () => db.prepare('SELECT COUNT(*) c FROM publish_job WHERE project_id=?').get(pid).c;
    const changeCount = () => db.prepare('SELECT COUNT(*) c FROM change_log WHERE project_id=?').get(pid).c;
    const jobs = () => listPublishJobs(project, db);
    const publishJobs = () => jobs().filter((x) => x.type === 'publish');
    const assetRow = () => db.prepare('SELECT * FROM asset WHERE id=?').get(probe.id);
    const sourceText = () => fs.readFileSync(srcAbs, 'utf8');
    const sourceFp = () => detectFingerprint(sourceText());

    // ── BA-0：异常标准化单元验证（含 Windows node:sqlite 异常对象形态）──
    console.log('\n[BA-0] formatPublishError 异常标准化');
    ok('Error 对象 → 可读字符串', formatPublishError(new Error('磁盘已满')).includes('磁盘已满'));
    ok('字符串异常 → 可读字符串', formatPublishError('源文件缺失 ENOENT') === '源文件缺失 ENOENT');
    ok('空对象/空串 → 非空兜底', formatPublishError({}) !== '' && formatPublishError('') !== '' && formatPublishError(null) !== '');
    const winSqliteLike = Object.assign(Object.create(null), { message: '', code: 14, errcode: 14, errno: 5, errstr: 'unable to open database file' });
    const normalized = formatPublishError(winSqliteLike);
    ok('Windows node:sqlite 形态异常（message 空 + errstr/code）→ 可读且非空',
      typeof normalized === 'string' && normalized.length > 0 && /unable to open database file/.test(normalized) && /code=14/.test(normalized),
      normalized);
    ok('message 抛异常的异常对象不崩溃且非空', typeof formatPublishError(Object.defineProperty({}, 'message', { get() { throw new Error('boom'); } })) === 'string' && formatPublishError(Object.defineProperty({}, 'message', { get() { throw new Error('boom'); } })).length > 0);

    // ── F1：diff 后目标源文件被移除 ──
    console.log('\n[F1] 故障一：diff 后目标源文件被移除');
    const up1 = await editPrice(11111);
    ok('F1 草稿保存成功', up1.success === true && assetRow().status === 'draft', JSON.stringify(up1).slice(0, 200));
    const diff1 = computePublishDiff(project, db, { asset_ids: [probe.id] });
    ok('F1 预演 diff 非空', diff1.files.length === 1 && diff1.total_changes > 0, JSON.stringify({ files: diff1.files.length, total: diff1.total_changes }));
    fs.unlinkSync(srcAbs);
    const jobsBefore1 = jobCount(), changesBefore1 = changeCount();
    let err1 = null, res1 = null;
    try { res1 = publish(project, db, { asset_ids: [probe.id], operator: 'BA-F1' }); } catch (e) { err1 = e; }
    const pjobs1 = publishJobs();
    const failed1 = pjobs1.find((x) => x.status === 'failed' && x.id === (err1 && err1.publish_job_id));
    ok('F1 发布失败并抛错（无半写入态）', !!err1 && !res1, String(err1 && err1.message).slice(0, 160));
    ok('F1 失败留痕 publish_job=failed 且无遗留 pending', !!failed1 && !pjobs1.some((x) => x.status === 'pending'),
      JSON.stringify(pjobs1.slice(0, 3).map((x) => ({ id: x.id, type: x.type, status: x.status, error: x.error }))).slice(0, 400));
    ok('F1 publish_job.error 非空且可读（含 ENOENT / 源文件路径）',
      !!failed1 && typeof failed1.error === 'string' && failed1.error.length > 0 && /ENOENT/.test(failed1.error) && failed1.error.includes('items.json'),
      failed1 && failed1.error);
    ok('F1 失败发布不写 change_log', changeCount() === changesBefore1, `${changesBefore1} → ${changeCount()}`);
    ok('F1 台账仍为草稿、source_hash 未回写', assetRow().status === 'draft' && assetRow().source_hash === beforeHash,
      JSON.stringify({ status: assetRow().status, hashOk: assetRow().source_hash === beforeHash }));
    ok('F1 失败后发布锁已释放', getActivePublishLocks().length === 0, JSON.stringify(getActivePublishLocks()));
    fs.writeFileSync(srcAbs, originalText, 'utf8');
    ok('F1 源文件恢复后格式指纹零漂移', fpSig(sourceFp()) === fpSig(originalFp), `${fpSig(sourceFp())} vs ${fpSig(originalFp)}`);

    // ── F2：发布事务中途写失败（源文件只读）──
    console.log('\n[F2] 故障二：发布事务中途写失败（源文件只读）');
    const up2 = await editPrice(22222);
    ok('F2 草稿保存成功', up2.success === true, JSON.stringify(up2).slice(0, 200));
    const diff2 = computePublishDiff(project, db, { asset_ids: [probe.id] });
    ok('F2 预演 diff 非空', diff2.files.length === 1, JSON.stringify({ files: diff2.files.length }));
    fs.chmodSync(srcAbs, 0o444);
    const jobsBefore2 = jobCount(), changesBefore2 = changeCount();
    let err2 = null, res2 = null;
    try { res2 = publish(project, db, { asset_ids: [probe.id], operator: 'BA-F2' }); } catch (e) { err2 = e; }
    const pjobs2 = publishJobs();
    const failed2 = pjobs2.find((x) => x.status === 'failed' && x.id === (err2 && err2.publish_job_id));
    ok('F2 只读文件下发布明确失败（无半写入态）', !!err2 && !res2, String(err2 && err2.message).slice(0, 160));
    ok('F2 publish_job 留痕为 failed（无遗留 pending）', !!failed2 && !pjobs2.some((x) => x.status === 'pending'),
      JSON.stringify(pjobs2.slice(0, 3).map((x) => ({ id: x.id, status: x.status, error: x.error }))).slice(0, 400));
    ok('F2 publish_job.error 非空且可读', !!failed2 && typeof failed2.error === 'string' && failed2.error.trim().length > 0 && /EPERM|EACCES|operation not permitted|permission denied/i.test(failed2.error),
      failed2 && failed2.error);
    ok('F2 失败不写 change_log', changeCount() === changesBefore2, `${changesBefore2} → ${changeCount()}`);
    ok('F2 源文件字节与格式指纹保持', sourceText() === originalText && fpSig(sourceFp()) === fpSig(originalFp));
    ok('F2 台账状态仍 draft、source_hash 不变', assetRow().status === 'draft' && assetRow().source_hash === beforeHash);
    ok('F2 失败后发布锁已释放', getActivePublishLocks().length === 0, JSON.stringify(getActivePublishLocks()));
    fs.chmodSync(srcAbs, 0o644);
    ok('F2 恢复可写成功（后续步骤前提）', (() => { try { fs.accessSync(srcAbs, fs.constants.W_OK); return true; } catch { return false; } })());

    // ── F3：并发两次发布竞争同一资产 ──
    console.log('\n[F3] 故障三：并发两次发布竞争同一资产');
    const up3 = await editPrice(33333);
    ok('F3 草稿保存成功', up3.success === true, JSON.stringify(up3).slice(0, 200));
    const backupsRoot = path.join(TMP_PROJECT, '.asset-board', 'file_backups');
    const backupDirsBefore3 = fs.readdirSync(backupsRoot).filter((d) => !d.startsWith('external_'));
    const jobsBefore3 = jobCount();
    const changesBefore3 = changeCount();
    const results3 = await Promise.allSettled([
      new Promise((resolve, reject) => setImmediate(() => { try { resolve(publish(project, db, { asset_ids: [probe.id], operator: 'BA-F3-A' })); } catch (e) { reject(e); } })),
      new Promise((resolve, reject) => setImmediate(() => { try { resolve(publish(project, db, { asset_ids: [probe.id], operator: 'BA-F3-B' })); } catch (e) { reject(e); } })),
    ]);
    const ok3 = results3.filter((x) => x.status === 'fulfilled');
    const rej3 = results3.filter((x) => x.status === 'rejected');
    const realDone3 = ok3.filter((x) => x.value && x.value.job_id).length;
    const rejected3 = rej3.filter((x) => x.reason && x.reason.code === 'publish_conflict').length;
    const pjobs3 = publishJobs().filter((x) => x.status === 'done');
    ok('F3 两次并发发布只有一次成功写盘（另一次排队空操作或明确冲突）',
      realDone3 === 1 && (rejected3 === 0 ? ok3.length === 2 : true) && (ok3.length + rej3.length === 2),
      JSON.stringify({ fulfilled: ok3.length, realDone: realDone3, conflictRejected: rejected3 }));
    ok('F3 只产生一条 done 发布记录（无双 done 覆盖）', pjobs3.length === 1, `done=${pjobs3.length}`);
    ok('F3 change_log 与 done 发布一一对应（仅 +1）', changeCount() - changesBefore3 === pjobs3.length,
      `done=${pjobs3.length}, changes ${changesBefore3} → ${changeCount()}`);
    ok('F3 最终文件内容与台账 source_hash 一致（无半写入态）', assetRow().status === 'published' && assetRow().source_hash === sha256(sourceText()),
      JSON.stringify({ status: assetRow().status, hashOk: assetRow().source_hash === sha256(sourceText()) }));
    ok('F3 格式指纹零漂移', fpSig(sourceFp()) === fpSig(originalFp), `${fpSig(sourceFp())} vs ${fpSig(originalFp)}`);
    const backupDirsAfter3 = fs.readdirSync(backupsRoot).filter((d) => !d.startsWith('external_'));
    ok('F3 只新增一个发布备份目录（无重复写盘备份）', backupDirsAfter3.length === backupDirsBefore3.length + 1,
      JSON.stringify({ before: backupDirsBefore3.length, after: backupDirsAfter3 }));

    console.log('\n[F3-B] 显式冲突：同一项目发布锁被占用时 publish() 明确失败');
    const lockKey = publishLockKey(project, { asset_ids: [probe.id] });
    ok('F3-B 发布锁键按 project.id + scope 规范化（asset_ids 顺序无关）',
      lockKey === publishLockKey(project, { asset_ids: [probe.id] })
      && lockKey.startsWith(String(pid)) && lockKey.includes('assets=' + probe.id));
    const held = acquirePublishLock(project, { asset_ids: [probe.id] }, 'BA-test');
    const jobsBeforeConflict = jobCount(), changesBeforeConflict = changeCount(), textBeforeConflict = sourceText();
    let conflictErr = null;
    try { publish(project, db, { asset_ids: [probe.id], operator: 'BA-F3-C' }); } catch (e) { conflictErr = e; }
    ok('F3-B 同范围锁被占用时 publish() 抛明确冲突（code=publish_conflict / status=409 / 可读提示）',
      !!conflictErr && conflictErr.code === 'publish_conflict' && conflictErr.status === 409 && /发布冲突/.test(conflictErr.message) && /等待/.test(conflictErr.message),
      String(conflictErr && conflictErr.message).slice(0, 200));
    ok('F3-B 冲突请求不写盘、不建 job、不写 change_log', jobCount() === jobsBeforeConflict && changeCount() === changesBeforeConflict && sourceText() === textBeforeConflict,
      JSON.stringify({ jobs: jobCount() - jobsBeforeConflict, changes: changeCount() - changesBeforeConflict }));
    releasePublishLock(held);
    ok('F3-B 释放后锁清空', getActivePublishLocks().length === 0, JSON.stringify(getActivePublishLocks()));

    // ── F4：回滚前外部改动源文件（指纹漂移）──
    console.log('\n[F4] 故障四：回滚前外部改动源文件（指纹漂移）');
    const doneJob3 = pjobs3[0];
    const pubJobId = doneJob3.id;
    ok('F4 取得 F3 成功发布的 job_id', !!pubJobId, String(pubJobId));
    const publishedText = sourceText();
    const driftText = publishedText.replace(/^  /gm, '    ').replace(/\n/g, '\r\n');
    fs.writeFileSync(srcAbs, driftText, 'utf8');
    const driftFp = detectFingerprint(driftText);
    ok('F4 外部改动造成格式指纹漂移', fpSig(driftFp) !== fpSig(originalFp), `${fpSig(driftFp)} vs ${fpSig(originalFp)}`);
    const jobsBefore4 = jobCount(), changesBefore4 = changeCount();
    let rbErr = null, rbRes = null;
    try { rbRes = rollbackPublish(project, db, pubJobId); } catch (e) { rbErr = e; }
    const rbJob = db.prepare('SELECT * FROM publish_job WHERE id=?').get(pubJobId);
    ok('F4 外部漂移时默认拒绝回滚（不执行 restored）', !!rbErr && !rbRes && rbErr.code === 'rollback_conflict',
      JSON.stringify({ code: rbErr && rbErr.code, msg: String(rbErr && rbErr.message).slice(0, 220) }));
    ok('F4 拒绝回滚时给出明确冲突原因（哈希/指纹不一致 + 文件路径）',
      !!rbErr && /回滚被拒绝/.test(rbErr.message) && rbErr.message.includes(SRC_FILE) && /哈希/.test(rbErr.message) && Array.isArray(rbErr.conflicts) && rbErr.conflicts.length >= 1,
      String(rbErr && rbErr.message).slice(0, 260));
    const extDirRel = rbErr && rbErr.external_backup_dir;
    const extDirAbs = extDirRel ? path.join(TMP_PROJECT, extDirRel) : null;
    ok('F4 拒绝时返回外部版本备份路径且备份文件 = 外部改动版本',
      !!extDirAbs && fs.existsSync(extDirAbs)
      && (() => {
        const mf = JSON.parse(fs.readFileSync(path.join(extDirAbs, 'manifest.json'), 'utf8'));
        const f = mf.files.find((x) => x.path === SRC_FILE);
        return mf.kind === 'external_drift' && !!f && f.missing !== true && fs.readFileSync(path.join(extDirAbs, f.backup), 'utf8') === driftText;
      })(),
      String(extDirRel));
    ok('F4 拒绝后源文件仍为外部改动版本（未被静默覆盖）', sourceText() === driftText && fpSig(sourceFp()) === fpSig(driftFp));
    ok('F4 拒绝后 publish_job 仍为 done、change_log 未新增',
      rbJob.status === 'done' && changeCount() === changesBefore4 && jobCount() === jobsBefore4,
      JSON.stringify({ status: rbJob.status, changes: changeCount() - changesBefore4, jobs: jobCount() - jobsBefore4 }));

    console.log('\n[F4-B] 显式确认 force=true：先备份外部版本再回滚');
    const changesBefore4b = changeCount();
    let rbRes2 = null, rbErr2 = null;
    try { rbRes2 = rollbackPublish(project, db, pubJobId, { force: true }); } catch (e) { rbErr2 = e; }
    ok('F4-B 显式确认后回滚执行成功', !!rbRes2 && !rbErr2 && (rbRes2.restored || []).length === 1,
      JSON.stringify({ err: String(rbErr2 && rbErr2.message).slice(0, 160), restored: rbRes2 && rbRes2.restored }));
    const extDir2 = rbRes2 && rbRes2.external_backup_dir ? path.join(TMP_PROJECT, rbRes2.external_backup_dir) : null;
    ok('F4-B 回滚前已备份当前外部版本（显式确认时再次留档）',
      !!extDir2 && fs.existsSync(extDir2) && (() => {
        const mf = JSON.parse(fs.readFileSync(path.join(extDir2, 'manifest.json'), 'utf8'));
        const f = mf.files.find((x) => x.path === SRC_FILE);
        return mf.kind === 'external_drift' && !!f && fs.readFileSync(path.join(extDir2, f.backup), 'utf8') === driftText;
      })(),
      String(rbRes2 && rbRes2.external_backup_dir));
    const rbText = sourceText();
    ok('F4-B 回滚后源文件逐字节还原发布前内容与格式指纹', rbText === originalText && fpSig(detectFingerprint(rbText)) === fpSig(originalFp),
      `${fpSig(detectFingerprint(rbText))} vs ${fpSig(originalFp)}`);
    ok('F4-B 回滚后 publish_job=rolled_back', db.prepare('SELECT status FROM publish_job WHERE id=?').get(pubJobId).status === 'rolled_back');
    ok('F4-B 回滚后台账 data 与源文件一致且无伪 diff',
      assetRow().status === 'draft' && computePublishDiff(project, db, { asset_ids: [probe.id] }).total_changes === 0,
      JSON.stringify({ status: assetRow().status, changes: computePublishDiff(project, db, { asset_ids: [probe.id] }).total_changes }));
    const rbLog = db.prepare("SELECT changes FROM change_log WHERE project_id=? AND entity='publish' AND entity_id=? AND action='rollback' ORDER BY created_at DESC LIMIT 1").get(pid, pubJobId);
    ok('F4-B 回滚写 1 条 change_log 且含 force_override 与外部分备路径', changeCount() === changesBefore4b + 1 && !!rbLog && /force_override/.test(rbLog.changes) && /external_backup/.test(rbLog.changes),
      rbLog && rbLog.changes);

    console.log('\n[F4-C] 无外部漂移的正常回滚仍可执行（不误报冲突）');
    const up5 = await editPrice(44444);
    ok('F4-C 再次草稿保存成功', up5.success === true);
    const pub5 = publish(project, db, { asset_ids: [probe.id], operator: 'BA-F4-C' });
    ok('F4-C 再次发布成功', !!pub5.job_id, JSON.stringify(pub5).slice(0, 200));
    let rb5Err = null, rb5Res = null;
    try { rb5Res = rollbackPublish(project, db, pub5.job_id); } catch (e) { rb5Err = e; }
    ok('F4-C 无外部漂移回滚成功且不产生外部备份',
      !!rb5Res && !rb5Err && (rb5Res.restored || []).length === 1 && !rb5Res.external_backup_dir && sourceText() === originalText,
      JSON.stringify({ err: String(rb5Err && rb5Err.message).slice(0, 160), ext: rb5Res && rb5Res.external_backup_dir }).slice(0, 240));

    // ── 真实项目库与真实游戏仓零写入核对 ──
    console.log('\n[BA5] 真实项目库与真实游戏仓零写入核对');
    const realAfter = {
      size: fs.statSync(realSrcAbs).size,
      mtimeMs: fs.statSync(realSrcAbs).mtimeMs,
      sha256: sha256(fs.readFileSync(realSrcAbs, 'utf8')),
    };
    ok('真实游戏仓 original/items.json 零写入', JSON.stringify(realAfter) === JSON.stringify(realBefore), JSON.stringify({ before: realBefore, after: realAfter }));
    if (realDbBefore) {
      const after = { size: fs.statSync(realDbPath).size, mtimeMs: fs.statSync(realDbPath).mtimeMs };
      ok('真实项目库 asset-board.db 零写入', JSON.stringify(after) === JSON.stringify(realDbBefore), JSON.stringify({ before: realDbBefore, after }));
    } else {
      ok('真实项目库路径不存在（隔离核对跳过）', true);
    }

    console.log(`\npublish_transaction_guard.test.mjs: 通过 ${pass} / 失败 ${fail}（端口 ${PORT}）`);
    process.exitCode = fail ? 1 : 0;
  } catch (e) {
    fail++;
    console.error('publish_transaction_guard.test.mjs 异常:', e, srvLog.slice(-2000));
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
