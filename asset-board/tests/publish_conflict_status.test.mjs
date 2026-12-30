// tests/publish_conflict_status.test.mjs — 会话 CG（AB-PLAN-101 / AB-REQ-105 / A207）：AB-063 发布/回滚冲突 HTTP 409 映射
// 验证：
//   C1 持有发布锁时 POST /api/publish → 409（code=publish_conflict，带 lock_key/持有者信息），不新建 publish_job、不写盘、不写 change_log；
//   C2 外部漂移时 POST /api/publish/:id/rollback → 409（code=rollback_conflict，透出 conflicts / external_backup_dir），外部版本已留存备份；
//   C3 同一漂移回滚带 body.force=true → 按 BA 语义先备份外部版本再回滚（200，restored、external_backup_dir、rolled_back）；
//   C4 非冲突错误保持原行为（发布记录不存在 → 400 + 可读信息，不吞掉）。
// 端口 5215；在 os.tmpdir() 建独立临时项目 + 最小真实源副本（original/items.json）；
// 通过子进程 IPC 在临时服务进程内持有/释放 publisher 互斥锁（不改 publisher.js），不碰真实项目库与真实游戏仓，不重启 5280。
// 用法：node asset-board/tests/publish_conflict_status.test.mjs
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PORT = Number(process.env.PUBLISH_CONFLICT_PORT || 5215);
const BASE = `http://127.0.0.1:${PORT}`;
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const SRC_FILE = 'resources/data/original/items.json';

const MOD_TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-cg-mod-'));
process.env.ASSETBOARD_DATA_DIR = MOD_TMP;
const {
  computePublishDiff, publish, publishLockKey, getActivePublishLocks,
} = await import('../server/src/core/publisher.js');
const { detectFingerprint } = await import('../server/src/core/formatFingerprint.js');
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

// 临时服务引导：同一进程内加载真实 server（index.js）与 publisher（同一 ESM 模块实例），
// 经 IPC 提供 acquire/release/locks 三个控制命令，仅用于在服务进程内真实持有/释放发布锁。
function writeBootstrap(dir) {
  const pubUrl = pathToFileURL(fs.realpathSync(path.join(ROOT, 'server/src/core/publisher.js'))).href;
  const idxUrl = pathToFileURL(fs.realpathSync(path.join(ROOT, 'server/src/index.js'))).href;
  const code = `import { acquirePublishLock, releasePublishLock, getActivePublishLocks } from ${JSON.stringify(pubUrl)};
import ${JSON.stringify(idxUrl)};
process.on('message', (msg) => {
  try {
    if (msg && msg.cmd === 'acquire') {
      const lock = acquirePublishLock(msg.project, msg.opts || {}, msg.owner || 'cg-test');
      process.send({ ok: true, lock, active: getActivePublishLocks() });
    } else if (msg && msg.cmd === 'release') {
      releasePublishLock(msg.lock);
      process.send({ ok: true, active: getActivePublishLocks() });
    } else if (msg && msg.cmd === 'locks') {
      process.send({ ok: true, active: getActivePublishLocks() });
    } else {
      process.send({ ok: false, error: 'unknown cmd' });
    }
  } catch (e) {
    process.send({ ok: false, error: String((e && e.message) || e), code: e && e.code });
  }
});
`;
  const f = path.join(dir, 'cg-bootstrap.mjs');
  fs.writeFileSync(f, code, 'utf8');
  return f;
}

async function main() {
  if (await portOccupied(PORT)) {
    console.error(`端口 ${PORT} 已被占用，无法启动临时服务（排队/跳过，不绕过）`);
    process.exitCode = 1;
    return;
  }
  const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-cg-conflict-'));
  const TMP_PROJECT = path.join(DATA_DIR, 'proj');
  const srcAbs = path.join(TMP_PROJECT, SRC_FILE);
  const realSrcAbs = path.join(SOURCE_PROJECT, SRC_FILE);
  fs.mkdirSync(path.dirname(srcAbs), { recursive: true });
  const originalText = fs.readFileSync(realSrcAbs, 'utf8');
  fs.writeFileSync(srcAbs, originalText, 'utf8');
  const originalFp = fpSig(detectFingerprint(originalText));
  const realBefore = {
    size: fs.statSync(realSrcAbs).size,
    mtimeMs: fs.statSync(realSrcAbs).mtimeMs,
    sha256: sha256(fs.readFileSync(realSrcAbs, 'utf8')),
  };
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
  const ipcPending = [];
  srv.on('message', (m) => { const p = ipcPending.shift(); if (p) p(m); });
  const ipc = (msg) => new Promise((resolve) => { ipcPending.push(resolve); srv.send(msg); });
  let db = null;

  try {
    console.log(`[CG0] 独立临时项目（端口 ${PORT}，DATA_DIR=${DATA_DIR}）`);
    const j = async (method, p, body) => {
      let lastErr = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const r = await fetch(BASE + p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
          let data = null;
          try { data = await r.json(); } catch { data = { success: false, raw: await r.text().catch(() => '') }; }
          return { status: r.status, ...data };
        } catch (e) {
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

    const reg = await j('POST', '/api/projects', { name: 'CG 发布冲突状态码临时项目', path: TMP_PROJECT });
    ok('临时项目登记成功', reg.success === true, JSON.stringify(reg).slice(0, 300));
    const pid = reg.data && reg.data.id;
    const imp = await j('POST', `/api/import?project=${pid}&categories=original_item`, {});
    ok('original_item 导入成功（真实源副本）', imp.success === true && (imp.data?.assets?.inserted || 0) > 0, JSON.stringify(imp).slice(0, 300));

    const project = { id: pid, path: TMP_PROJECT, name: 'CG 发布冲突状态码临时项目' };
    db = getDb(project);
    const probe = db.prepare("SELECT id, category, biz_key, name, data, source_hash FROM asset WHERE project_id=? AND category='original_item' ORDER BY CAST(biz_key AS INTEGER) LIMIT 1").get(pid);
    ok('定位探针资产', !!probe, JSON.stringify(probe && { id: probe.id, biz_key: probe.biz_key }));
    const editPrice = async (value) => {
      const d = JSON.parse(probe.data);
      d.price = value;
      return j('PUT', `/api/assets/${probe.id}?project=${pid}`, { data: d });
    };
    const jobCount = () => db.prepare('SELECT COUNT(*) c FROM publish_job WHERE project_id=?').get(pid).c;
    const changeCount = () => db.prepare('SELECT COUNT(*) c FROM change_log WHERE project_id=?').get(pid).c;
    const assetRow = () => db.prepare('SELECT * FROM asset WHERE id=?').get(probe.id);
    const sourceText = () => fs.readFileSync(srcAbs, 'utf8');
    const fpOf = (t) => fpSig(detectFingerprint(t));

    // ── C1：持有发布锁时 POST /api/publish → 409，不新建 publish_job / 不写盘 / 不写 change_log ──
    console.log('\n[C1] 持有发布锁时 POST /api/publish → 409');
    const up1 = await editPrice(55555);
    ok('C1 草稿保存成功', up1.success === true && assetRow().status === 'draft', JSON.stringify(up1).slice(0, 200));
    const diff1 = computePublishDiff(project, db, { asset_ids: [probe.id] });
    ok('C1 预演 diff 非空', diff1.files.length === 1 && diff1.total_changes > 0, JSON.stringify({ files: diff1.files.length, total: diff1.total_changes }));

    const held = await ipc({ cmd: 'acquire', project: { id: pid, path: TMP_PROJECT }, opts: { asset_ids: [probe.id] }, owner: 'CG-holder' });
    ok('C1 临时服务进程内成功持有发布锁（持有者 CG-holder）', held && held.ok === true && held.lock && held.lock.owner === 'CG-holder', JSON.stringify(held).slice(0, 300));
    const expectedLockKey = publishLockKey(project, { asset_ids: [probe.id] });
    const jobsBefore = jobCount(), changesBefore = changeCount(), textBefore = sourceText();
    const r1 = await j('POST', `/api/publish?project=${pid}`, { asset_ids: [probe.id] });
    ok('C1 POST /api/publish 返回 HTTP 409（不再是 500）', r1.status === 409, `status=${r1.status} body=${JSON.stringify(r1).slice(0, 300)}`);
    ok('C1 响应 success=false 且 code=publish_conflict', r1.success === false && r1.code === 'publish_conflict', JSON.stringify({ success: r1.success, code: r1.code }));
    ok('C1 响应透出 lock_key（与 scope 规范化键一致）', r1.lock_key === expectedLockKey && String(r1.lock_key).includes('assets=' + probe.id), String(r1.lock_key));
    ok('C1 响应透出持有者信息（lock.owner / started_at / 可读 message）',
      !!(r1.lock && r1.lock.owner === 'CG-holder' && r1.lock.started_at) && Array.isArray(r1.errors) && /发布冲突/.test(r1.errors[0]?.message || '') && /CG-holder/.test(r1.errors[0]?.message || ''),
      JSON.stringify({ lock: r1.lock, errors: r1.errors }).slice(0, 400));
    ok('C1 冲突拒绝不新建 publish_job、不写 change_log', jobCount() === jobsBefore && changeCount() === changesBefore,
      JSON.stringify({ jobs: jobCount() - jobsBefore, changes: changeCount() - changesBefore }));
    ok('C1 冲突拒绝不写盘（源文件字节不变）且台账仍为草稿', sourceText() === textBefore && assetRow().status === 'draft' && assetRow().source_hash === probe.source_hash,
      JSON.stringify({ textSame: sourceText() === textBefore, status: assetRow().status }));

    const rel = await ipc({ cmd: 'release', lock: held.lock });
    ok('C1 IPC 释放锁成功且服务进程内无残留锁', rel && rel.ok === true && Array.isArray(rel.active) && rel.active.length === 0, JSON.stringify(rel).slice(0, 200));

    // ── C2：无漂移发布成功（后续回滚漂移测试的前提）──
    console.log('\n[C2] 正常发布并制造外部漂移');
    const pub = await j('POST', `/api/publish?project=${pid}`, { asset_ids: [probe.id] });
    const pubJobId = pub.data && pub.data.job_id;
    ok('C2 释放锁后正常发布成功（200 + job_id）', pub.status === 200 && pub.success === true && !!pubJobId, JSON.stringify(pub).slice(0, 300));
    ok('C2 发布后源文件指纹零漂移', fpOf(sourceText()) === originalFp, `${fpOf(sourceText())} vs ${originalFp}`);

    const publishedText = sourceText();
    const driftText = publishedText.replace(/^  /gm, '    ').replace(/\n/g, '\r\n');
    fs.writeFileSync(srcAbs, driftText, 'utf8');
    const driftFp = fpOf(driftText);
    ok('C2 外部改动造成格式指纹漂移', driftFp !== originalFp, `${driftFp} vs ${originalFp}`);

    const jobsBeforeDrift = jobCount(), changesBeforeDrift = changeCount();
    const r2 = await j('POST', `/api/publish/${pubJobId}/rollback?project=${pid}`, {});
    ok('C2 外部漂移回滚返回 HTTP 409（不再是 400）', r2.status === 409, `status=${r2.status} body=${JSON.stringify(r2).slice(0, 300)}`);
    ok('C2 响应 success=false 且 code=rollback_conflict', r2.success === false && r2.code === 'rollback_conflict', JSON.stringify({ success: r2.success, code: r2.code }));
    ok('C2 响应透出 conflicts（含文件路径与原因）',
      Array.isArray(r2.conflicts) && r2.conflicts.length >= 1 && r2.conflicts.some((c) => c.path === SRC_FILE && typeof c.reason === 'string' && c.reason.length > 0),
      JSON.stringify(r2.conflicts).slice(0, 400));
    const extDirRel = r2.external_backup_dir;
    const extDirAbs = extDirRel ? path.join(TMP_PROJECT, extDirRel) : null;
    ok('C2 响应透出 external_backup_dir 且目录存在', typeof extDirRel === 'string' && !!extDirAbs && fs.existsSync(extDirAbs), String(extDirRel));
    ok('C2 外部版本已留存备份（manifest kind=external_drift，备份内容=外部改动版本）',
      !!extDirAbs && (() => {
        const mf = JSON.parse(fs.readFileSync(path.join(extDirAbs, 'manifest.json'), 'utf8'));
        const f = mf.files.find((x) => x.path === SRC_FILE);
        return mf.kind === 'external_drift' && !!f && f.missing !== true && fs.readFileSync(path.join(extDirAbs, f.backup), 'utf8') === driftText;
      })(), String(extDirRel));
    ok('C2 响应 message 可读（含拒绝原因与 force=true 提示）',
      Array.isArray(r2.errors) && /回滚被拒绝/.test(r2.errors[0]?.message || '') && /force=true/.test(r2.errors[0]?.message || '') && (r2.errors[0]?.message || '').includes(SRC_FILE),
      JSON.stringify(r2.errors).slice(0, 300));
    ok('C2 拒绝后源文件仍为外部改动版本（未被静默覆盖）', sourceText() === driftText && fpOf(sourceText()) === driftFp);
    ok('C2 拒绝后不新增 publish_job / change_log，发布记录仍为 done',
      jobCount() === jobsBeforeDrift && changeCount() === changesBeforeDrift && db.prepare('SELECT status FROM publish_job WHERE id=?').get(pubJobId).status === 'done',
      JSON.stringify({ jobs: jobCount() - jobsBeforeDrift, changes: changeCount() - changesBeforeDrift, status: db.prepare('SELECT status FROM publish_job WHERE id=?').get(pubJobId).status }));

    // ── C3：显式确认 force=true → 按 BA 语义先备份外部版本再回滚 ──
    console.log('\n[C3] body.force=true 显式重试回滚');
    const changesBeforeForce = changeCount();
    const r3 = await j('POST', `/api/publish/${pubJobId}/rollback?project=${pid}`, { force: true });
    ok('C3 force=true 回滚返回 200 且 restored 含 1 个文件', r3.status === 200 && r3.success === true && Array.isArray(r3.data?.restored) && r3.data.restored.length === 1,
      `status=${r3.status} body=${JSON.stringify(r3).slice(0, 400)}`);
    const extDir2Rel = r3.data && r3.data.external_backup_dir;
    const extDir2Abs = extDir2Rel ? path.join(TMP_PROJECT, extDir2Rel) : null;
    ok('C3 force 回滚前再次留存外部版本备份',
      !!extDir2Abs && fs.existsSync(extDir2Abs) && (() => {
        const mf = JSON.parse(fs.readFileSync(path.join(extDir2Abs, 'manifest.json'), 'utf8'));
        const f = mf.files.find((x) => x.path === SRC_FILE);
        return mf.kind === 'external_drift' && !!f && fs.readFileSync(path.join(extDir2Abs, f.backup), 'utf8') === driftText;
      })(), String(extDir2Rel));
    ok('C3 回滚后源文件逐字节还原发布前内容与格式指纹', sourceText() === originalText && fpOf(sourceText()) === originalFp,
      `${fpOf(sourceText())} vs ${originalFp}`);
    ok('C3 回滚后发布记录为 rolled_back、change_log 新增 1 条且含 force_override',
      db.prepare('SELECT status FROM publish_job WHERE id=?').get(pubJobId).status === 'rolled_back'
      && changeCount() === changesBeforeForce + 1
      && /force_override/.test(String(db.prepare("SELECT changes FROM change_log WHERE project_id=? AND entity='publish' AND entity_id=? AND action='rollback' ORDER BY created_at DESC LIMIT 1").get(pid, pubJobId)?.changes || '')),
      JSON.stringify({ status: db.prepare('SELECT status FROM publish_job WHERE id=?').get(pubJobId).status, changes: changeCount() - changesBeforeForce }));

    // ── C4：非冲突错误保持原有 400 + 可读信息（不吞掉、也未误映射 409）──
    console.log('\n[C4] 非冲突错误保持 400');
    const r4 = await j('POST', `/api/publish/pub_not_exists_cg/rollback?project=${pid}`, {});
    ok('C4 不存在的发布记录回滚仍为 400 且含可读错误信息',
      r4.status === 400 && r4.success === false && Array.isArray(r4.errors) && /发布记录不存在/.test(r4.errors[0]?.message || ''),
      `status=${r4.status} body=${JSON.stringify(r4).slice(0, 300)}`);

    // ── 真实项目库与真实游戏仓零写入核对 ──
    console.log('\n[CG5] 真实项目库与真实游戏仓零写入核对');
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

    console.log(`\npublish_conflict_status.test.mjs: 通过 ${pass} / 失败 ${fail}（端口 ${PORT}）`);
    process.exitCode = fail ? 1 : 0;
  } catch (e) {
    fail++;
    console.error('publish_conflict_status.test.mjs 异常:', e, srvLog.slice(-2000));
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
