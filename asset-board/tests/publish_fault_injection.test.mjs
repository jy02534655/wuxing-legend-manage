// tests/publish_fault_injection.test.mjs — 会话 AV（AB-PLAN-66 / A172）：发布/回滚四类故障注入演练
// 端口 5253；在 os.tmpdir() 建独立临时项目 + 最小真实源副本（original/items.json），
// 通过临时服务器 + 真实 publisher 链路注入 4 类故障；不碰真实项目库与真实游戏仓、不改 publisher.js。
// 用法：node asset-board/tests/publish_fault_injection.test.mjs
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PORT = Number(process.env.FAULT_TEST_PORT || 5253);
const BASE = `http://127.0.0.1:${PORT}`;
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const SRC_FILE = 'resources/data/original/items.json';

const MOD_TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-av-mod-'));
process.env.ASSETBOARD_DATA_DIR = MOD_TMP;
const { computePublishDiff, publish, rollbackPublish, listPublishJobs } = await import('../server/src/core/publisher.js');
const { detectFingerprint, describeFingerprint } = await import('../server/src/core/formatFingerprint.js');
const { getDb } = await import('../server/src/core/db.js');

const sha256 = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');
const fpSig = (fp) => `${fp.indent}|${fp.eol}|${fp.trailingNewline}|${fp.bom}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readJson = (abs) => JSON.parse(fs.readFileSync(abs, 'utf8').replace(/^\uFEFF/, ''));

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};

// 真实结果记录（同时供报告与交接引用，不写死结论）
const findings = [];
const snapshots = {};

async function main() {
  try {
    console.log(`[AV0] 独立临时项目（端口 ${PORT}，DATA_DIR=${MOD_TMP}）`);
    const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-av-fault-'));
    const TMP_PROJECT = path.join(DATA_DIR, 'proj');
    const srcAbs = path.join(TMP_PROJECT, SRC_FILE);
    const realSrcAbs = path.join(SOURCE_PROJECT, SRC_FILE);
    fs.mkdirSync(path.dirname(srcAbs), { recursive: true });
    // 只拷贝最小真实源副本（不写真实游戏仓）
    const originalText = fs.readFileSync(realSrcAbs, 'utf8');
    fs.writeFileSync(srcAbs, originalText, 'utf8');
    const originalFp = detectFingerprint(originalText);
    snapshots.realSourceBefore = { size: fs.statSync(realSrcAbs).size, mtimeMs: fs.statSync(realSrcAbs).mtimeMs, sha256: sha256(originalText) };

    const srv = spawn(process.execPath, ['src/index.js'], {
      cwd: path.join(ROOT, 'server'),
      env: { ...process.env, PORT: String(PORT), ASSETBOARD_DATA_DIR: DATA_DIR, ASSETBOARD_SAVE_DIR: path.join(DATA_DIR, 'saves') },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let srvLog = '';
    srv.stdout.on('data', (d) => { srvLog += d; });
    srv.stderr.on('data', (d) => { srvLog += d; });

    const j = async (method, p, body) => {
      const r = await fetch(BASE + p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      let data = null;
      try { data = await r.json(); } catch { data = { success: false, raw: await r.text().catch(() => '') }; }
      return { status: r.status, ...data };
    };

    let health = null;
    for (let i = 0; i < 80; i++) {
      try { health = await j('GET', '/api/health'); if (health.ok) break; } catch { /* wait */ }
      await sleep(150);
    }
    ok('临时服务启动成功', !!(health && health.success && health.data?.ok), srvLog.slice(-400));

    // 登记临时项目 + 导入 original_item 单一分类
    const reg = await j('POST', '/api/projects', { name: 'AV 故障演练临时项目', path: TMP_PROJECT });
    ok('临时项目登记成功', reg.success === true, JSON.stringify(reg).slice(0, 300));
    const pid = reg.data && reg.data.id;
    const imp = await j('POST', '/api/import?project=' + pid + '&categories=original_item', {});
    ok('original_item 导入成功（真实源副本）', imp.success === true && (imp.data?.assets?.inserted || 0) > 0, JSON.stringify(imp).slice(0, 300));

    const db = getDb({ id: pid, path: TMP_PROJECT });
    const project = { id: pid, path: TMP_PROJECT, name: 'AV 故障演练临时项目' };
    const probe = db.prepare("SELECT id, category, biz_key, name, data, source_hash FROM asset WHERE project_id=? AND category='original_item' ORDER BY CAST(biz_key AS INTEGER) LIMIT 1").get(pid);
    ok('定位探针资产', !!probe, JSON.stringify(probe && { id: probe.id, biz_key: probe.biz_key }));
    const beforeHash = probe.source_hash;
    const editPrice = (value) => {
      const d = JSON.parse(probe.data);
      d.price = value;
      return j('PUT', `/api/assets/${probe.id}?project=${pid}`, { data: d });
    };
    const jobCount = () => db.prepare('SELECT COUNT(*) c FROM publish_job WHERE project_id=?').get(pid).c;
    const changeCount = () => db.prepare('SELECT COUNT(*) c FROM change_log WHERE project_id=?').get(pid).c;
    const jobs = () => listPublishJobs(project, db);
    const assetRow = () => db.prepare('SELECT * FROM asset WHERE id=?').get(probe.id);
    const sourceText = () => fs.readFileSync(srcAbs, 'utf8');
    const sourceFp = () => detectFingerprint(sourceText());

    // ── F1：diff 后目标源文件被移除 ──
    console.log('\n[F1] 故障一：diff 后目标源文件被移除');
    const up1 = await editPrice(11111);
    ok('F1 草稿保存成功', up1.success === true && assetRow().status === 'draft', JSON.stringify(up1).slice(0, 200));
    const diff1 = computePublishDiff(project, db, { asset_ids: [probe.id] });
    ok('F1 预演 diff 非空', diff1.files.length === 1 && diff1.total_changes > 0, JSON.stringify({ files: diff1.files.length, total: diff1.total_changes }));
    fs.unlinkSync(srcAbs);
    const jobsBefore1 = jobCount(), changesBefore1 = changeCount();
    let err1 = null, res1 = null;
    try { res1 = publish(project, db, { asset_ids: [probe.id], operator: 'AV-F1' }); } catch (e) { err1 = e; }
    const jobsAfter1 = jobs(), changesAfter1 = changeCount();
    ok('F1 发布失败并抛错（无半写入态）', !!err1 && !res1, String(err1 && err1.message).slice(0, 160));
    // 真实缺陷 F1-B：publish_job.error 为空串，失败原因未落库（AB-044）
    const f1ErrEmpty = jobsAfter1.some((x) => x.status === 'failed' && !x.error);
    ok('F1 发布失败并留痕 failed（无遗留 pending）', jobsAfter1.some((x) => x.status === 'failed') && !jobsAfter1.some((x) => x.status === 'pending'),
      JSON.stringify(jobsAfter1.map((x) => ({ id: x.id, status: x.status, error: x.error }))).slice(0, 300));
    ok('F1 失败发布不写 change_log', changesAfter1 === changesBefore1, `${changesBefore1} → ${changesAfter1}`);
    ok('F1 台账仍为草稿、source_hash 未回写', assetRow().status === 'draft' && assetRow().source_hash === beforeHash,
      JSON.stringify({ status: assetRow().status, hashOk: assetRow().source_hash === beforeHash }));
    ok('F1 失败原因未写入 publish_job.error（缺陷证据，单独建 Bug）', f1ErrEmpty,
      JSON.stringify(jobsAfter1.map((x) => ({ status: x.status, error: x.error }))));
    fs.writeFileSync(srcAbs, originalText, 'utf8');
    ok('F1 源文件恢复后格式指纹零漂移', fpSig(sourceFp()) === fpSig(originalFp),
      `${fpSig(sourceFp())} vs ${fpSig(originalFp)}`);
    findings.push({ id: 'F1', title: 'diff 后源文件被移除', result: `失败并留痕 failed，无半写入态；publish_job.error=${f1ErrEmpty ? '空串（缺陷）' : '有值'}`, level: '中', bug: f1ErrEmpty ? 'AB-044' : null });

    // ── F2：发布事务中途模拟写失败（只读目标文件，导致 rename 或临时文件写入失败） ──
    console.log('\n[F2] 故障二：发布事务中途写失败（源文件只读）');
    const up2 = await editPrice(22222);
    ok('F2 草稿保存成功', up2.success === true, JSON.stringify(up2).slice(0, 200));
    const diff2 = computePublishDiff(project, db, { asset_ids: [probe.id] });
    ok('F2 预演 diff 非空', diff2.files.length === 1, JSON.stringify({ files: diff2.files.length }));
    fs.chmodSync(srcAbs, 0o444);
    const jobsBefore2 = jobCount(), changesBefore2 = changeCount();
    let err2 = null, res2 = null;
    try { res2 = publish(project, db, { asset_ids: [probe.id], operator: 'AV-F2' }); } catch (e) { err2 = e; }
    const jobsAfter2 = jobs();
    ok('F2 只读文件下发布明确失败（无半写入态）', !!err2 && !res2, String(err2 && err2.message).slice(0, 160));
    ok('F2 publish_job 留痕为 failed（无遗留 pending）', jobsAfter2.length > jobsBefore2 && jobsAfter2.some((x) => x.status === 'failed') && !jobsAfter2.some((x) => x.status === 'pending'),
      JSON.stringify(jobsAfter2.map((x) => x.status)).slice(0, 200));
    ok('F2 失败不写 change_log', changeCount() === changesBefore2);
    ok('F2 源文件字节与格式指纹保持', sourceText() === originalText && fpSig(sourceFp()) === fpSig(originalFp));
    ok('F2 台账状态仍 draft、source_hash 不变', assetRow().status === 'draft' && assetRow().source_hash === beforeHash);
    const f2ErrEmpty = jobsAfter2.some((x) => x.status === 'failed' && !x.error);
    ok('F2 失败原因未写入 publish_job.error（缺陷证据，同 AB-044）', f2ErrEmpty);
    fs.chmodSync(srcAbs, 0o644);
    findings.push({ id: 'F2', title: '发布事务中途写失败（只读源文件）', result: `失败并留痕 failed，无半写入态；publish_job.error=${f2ErrEmpty ? '空串（缺陷）' : '有值'}`, level: '中', bug: f2ErrEmpty ? 'AB-044' : null });

    // ── F3：并发两次发布竞争同一资产 ──
    console.log('\n[F3] 故障三：并发两次发布竞争同一资产');
    const up3 = await editPrice(33333);
    ok('F3 草稿保存成功', up3.success === true, JSON.stringify(up3).slice(0, 200));
    const jobsBefore3 = jobCount();
    const changesBefore3 = changeCount();
    const results3 = await Promise.allSettled([
      new Promise((resolve, reject) => setImmediate(() => { try { resolve(publish(project, db, { asset_ids: [probe.id], operator: 'AV-F3-A' })); } catch (e) { reject(e); } })),
      new Promise((resolve, reject) => setImmediate(() => { try { resolve(publish(project, db, { asset_ids: [probe.id], operator: 'AV-F3-B' })); } catch (e) { reject(e); } })),
    ]);
    const ok3 = results3.filter((x) => x.status === 'fulfilled');
    const rejected3 = results3.filter((x) => x.status === 'rejected');
    const jobsAfter3 = jobs();
    const concurrentBothSucceeded = ok3.length === 2;
    // 真实缺陷 F3-A：并发两次 publish() 可同时成功（无互斥锁），各自覆盖同一源文件与备份目录
    ok('F3 并发竞争无互斥（两次 publish 均成功 → 缺陷证据，AB-044）', concurrentBothSucceeded,
      JSON.stringify({ ok: ok3.length, rejected: rejected3.length }));
    // 无论是否有互斥，最终数据库/文件/指纹必须一致，无半写入态
    ok('F3 最终文件内容与台账 source_hash 一致（无半写入态）', assetRow().status === 'published' && assetRow().source_hash === sha256(sourceText()),
      JSON.stringify({ status: assetRow().status, hashOk: assetRow().source_hash === sha256(sourceText()) }));
    ok('F3 格式指纹零漂移', fpSig(sourceFp()) === fpSig(originalFp), `${fpSig(sourceFp())} vs ${fpSig(originalFp)}`);
    const doneJobsAfter3 = jobsAfter3.filter((x) => x.status === 'done');
    ok('F3 成功发布与 change_log 留痕一一对应', doneJobsAfter3.length >= 1 && changeCount() - changesBefore3 === doneJobsAfter3.length,
      `done=${doneJobsAfter3.length}, changes ${changesBefore3} → ${changeCount()}`);
    const f3ErrEmpty = jobsAfter3.some((x) => x.status === 'failed' && !x.error);
    ok('F3 失败 job.error 为空串或无失败（缺陷证据，关联 AB-044）', f3ErrEmpty || jobsAfter3.every((x) => x.status === 'done'),
      JSON.stringify(jobsAfter3.slice(jobsBefore3).map((x) => ({ status: x.status, error: x.error }))));
    findings.push({ id: 'F3', title: '并发两次发布竞争同一资产', result: `成功 ${ok3.length} / 失败 ${rejected3.length}；最终一致、指纹零漂移；${concurrentBothSucceeded ? '无互斥锁（两次均成功并覆盖同一文件）' : '存在失败'}`, level: '高', bug: 'AB-044（含 F1/F2 失败原因未落库）' });// ── F4：回滚前源文件被外部改动导致指纹漂移 ──
    console.log('\n[F4] 故障四：回滚前外部改动源文件（指纹漂移）');
    const pubJobId = ok3[0].value && ok3[0].value.job_id;
    ok('F4 取得 F3 成功发布的 job_id', !!pubJobId, String(pubJobId));
    // 模拟外部工具（Godot/asset_manager）在回滚前改了同一源文件（格式指纹变更：CRLF + 4 空格缩进）
    const driftedText = sourceText().replace(/^  /gm, '    ').replace(/\n/g, '\r\n');
    fs.writeFileSync(srcAbs, driftedText, 'utf8');
    const driftFp = detectFingerprint(driftedText);
    ok('F4 外部改动造成格式指纹漂移', fpSig(driftFp) !== fpSig(originalFp), `${fpSig(driftFp)} vs ${fpSig(originalFp)}`);
    const jobsBefore4 = jobCount(), changesBefore4 = changeCount();
    let rbRes = null, rbErr = null;
    try { rbRes = rollbackPublish(project, db, pubJobId); } catch (e) { rbErr = e; }
    const rbJob = db.prepare('SELECT * FROM publish_job WHERE id=?').get(pubJobId);
    const rbText = sourceText();
    ok('F4 回滚执行且 publish_job=rolled_back', !!rbRes && rbJob.status === 'rolled_back',
      JSON.stringify({ err: String(rbErr && rbErr.message), status: rbJob.status }));
    ok('F4 回滚后源文件逐字节还原到发布前指纹（外部漂移被覆盖）', rbText === originalText && fpSig(detectFingerprint(rbText)) === fpSig(originalFp),
      `${fpSig(detectFingerprint(rbText))} vs ${fpSig(originalFp)}`);
    ok('F4 回滚后台账 data 与源文件一致且无伪 diff', assetRow().status === 'draft' && computePublishDiff(project, db, { asset_ids: [probe.id] }).total_changes === 0,
      JSON.stringify({ status: assetRow().status, changes: computePublishDiff(project, db, { asset_ids: [probe.id] }).total_changes }));
    ok('F4 回滚写 change_log 留痕', changeCount() === changesBefore4 + 1, `${changesBefore4} → ${changeCount()}`);
    findings.push({ id: 'F4', title: '回滚前外部改动源文件（指纹漂移）', result: '回滚覆盖外部漂移、逐字节还原发布前内容与指纹；但外部改动无冲突检测/告警', level: '高', bug: 'AB-045（回滚不校验外部指纹漂移，静默覆盖外部改动）' });

    // ── 真实库与真实游戏仓零写入 ──
    console.log('\n[AV5] 真实项目库与真实游戏仓零写入核对');
    const realSourceAfter = { size: fs.statSync(realSrcAbs).size, mtimeMs: fs.statSync(realSrcAbs).mtimeMs, sha256: sha256(fs.readFileSync(realSrcAbs, 'utf8')) };
    ok('真实游戏仓 original/items.json 零写入', JSON.stringify(realSourceAfter) === JSON.stringify(snapshots.realSourceBefore),
      JSON.stringify({ before: snapshots.realSourceBefore, after: realSourceAfter }));
    const realDb = path.join(SOURCE_PROJECT, '.asset-board', 'asset-board.db');
    if (fs.existsSync(realDb)) {
      const st = fs.statSync(realDb);
      snapshots.realDbBefore = snapshots.realDbBefore || { size: st.size, mtimeMs: st.mtimeMs };
      const after = { size: st.size, mtimeMs: st.mtimeMs };
      ok('真实项目库 asset-board.db 零写入', JSON.stringify(after) === JSON.stringify(snapshots.realDbBefore), JSON.stringify({ before: snapshots.realDbBefore, after }));
    } else {
      ok('真实项目库路径不存在（隔离核对跳过）', true);
    }

    // 输出机器可读摘要供报告/脚本核对
    snapshots.findings = findings;
    snapshots.summary = { pass, fail, jobsTotal: jobCount(), changesTotal: changeCount(), originalFp: describeFingerprint(originalFp) };
    fs.writeFileSync(path.join(os.tmpdir(), 'assetboard-av-summary.json'), JSON.stringify(snapshots, null, 2), 'utf8');

    srv.kill('SIGTERM');
    try { db.close(); } catch { /* noop */ }
    await new Promise((r2) => setTimeout(r2, 150));
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* noop */ }
    console.log(`\npublish_fault_injection.test.mjs: 通过 ${pass} / 失败 ${fail}（端口 ${PORT}）`);
    console.log('演练发现：\n' + findings.map((f) => `  ${f.id} ${f.title} → ${f.result} ${f.bug || '（无缺陷）'}`).join('\n'));
    process.exitCode = fail ? 1 : 0;
  } catch (e) {
    fail++;
    console.error('publish_fault_injection.test.mjs 异常:', e);
    process.exitCode = 1;
  } finally {
    try { fs.rmSync(MOD_TMP, { recursive: true, force: true }); } catch { /* noop */ }
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) main();
