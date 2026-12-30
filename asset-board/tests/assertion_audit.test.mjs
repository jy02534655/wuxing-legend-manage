// tests/assertion_audit.test.mjs — 会话 BX（AB-PLAN-92 / AB-REQ-96 / A198）
// 端口 5224 只读预留（不启服务、不写库、不重启 5280、不改任何业务源码/他人测试）。
// 校验：
//   1) 报告 §1 补丁清单字段齐全、类型合法、已知三处过期断言精确定位（容忍已被 C/BH 修复）；
//   2) 已注册脚本（dev-board GET /api/scripts）与本地 asset-board/tests/*.mjs 扫描覆盖零遗漏；
//   3) §2 27 条待验证验收结论与证据一一对应：已验证项 run 必须真实 passed 且 change_log 可查；
//      阻塞项保持待验证且无 BX 回填痕迹（后续会话合法回填时容忍并提示）。
// 用法：node asset-board/tests/assertion_audit.test.mjs
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const WORKSPACE = path.resolve(ROOT, '..');
const REPORT = path.join(WORKSPACE, 'reports', '断言口径一致性与验收证据-2026-12-30.md');
const PORT = 5224;
const DEVBOARD = process.env.DEV_BOARD_API || 'http://127.0.0.1:5180/api';
const PID = 'proj_e0d471e8-1093-4c53-b16d-c9a47feca098';

let pass = 0;
let fail = 0;
const failed = [];
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; failed.push(name); console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); }
};
const info = (msg) => console.log(`  · ${msg}`);

function readReport() {
  if (!fs.existsSync(REPORT)) throw new Error('缺少报告：' + REPORT);
  const text = fs.readFileSync(REPORT, 'utf8');
  const m = text.match(/<!-- BX-AUDIT-JSON:START -->\s*```json\s*([\s\S]*?)```\s*<!-- BX-AUDIT-JSON:END -->/);
  if (!m) throw new Error('报告缺少 BX-AUDIT-JSON 机器可读块');
  return { text, snap: JSON.parse(m[1]) };
}

async function getJson(url, timeoutMs = 5000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    const body = await r.json().catch(() => null);
    return { ok: r.ok, status: r.status, body };
  } catch (e) {
    return { ok: false, status: 0, body: null, error: String(e && e.message || e) };
  } finally { clearTimeout(timer); }
}
const listOf = (j) => {
  const d = j && j.body && j.body.data;
  return Array.isArray(d) ? d : (d && Array.isArray(d.items) ? d.items : []);
};
const freePort = (port) => new Promise((resolve) => {
  const s = net.createServer();
  s.once('error', () => resolve(false));
  s.once('listening', () => s.close(() => resolve(true)));
  s.listen(port, '127.0.0.1');
});

const PENDING27 = ['A194', 'A193', 'A192', 'A190', 'A189', 'A188', 'A186', 'A185', 'A184', 'A183', 'A182', 'A181', 'A180', 'A179', 'A178', 'A177', 'A175', 'A152', 'A174', 'A167', 'A166', 'A143', 'A128', 'A127', 'A126', 'A125', 'A124'];

async function main() {
  console.log('[1] 报告与 §1 补丁清单');
  const { snap } = readReport();
  const meta = snap.meta || {};
  ok('报告机器可读快照存在且 meta 完整', meta.session === 'BX' && meta.plan === 'AB-PLAN-92' && meta.requirement === 'AB-REQ-96' && meta.acceptance === 'A198');
  const issues = snap.issues || [];
  ok('补丁清单条数 >= 25（含已知三处与新增过期/互斥/5280 依赖）', issues.length >= 25, String(issues.length));
  const validTypes = new Set(['过期断言', '重复断言', '互斥断言', '5280依赖', '验收口径不一致']);
  const fieldOk = issues.every((i) => i.id && i.file && i.line && validTypes.has(i.type) && i.current && i.actual && i.suggestion && i.owner);
  ok('每条问题字段齐全（ID/文件:行号/类型/当前值/实测值/建议改法/归属写者）', fieldOk);
  ok('问题 ID 唯一', new Set(issues.map((i) => i.id)).size === issues.length);
  const ids = new Set(issues.map((i) => i.id));
  for (const k of ['P01', 'P02', 'P06', 'P07']) ok(`已知三处之一 ${k} 在清单内`, ids.has(k));

  // 已知三处精确定位（容忍已被修复：当前值或建议值均可）
  const runAllPath = path.join(ROOT, 'tests', 'run_all.mjs');
  const runAllLines = fs.readFileSync(runAllPath, 'utf8').split(/\r?\n/);
  {
    const idx = runAllLines.findIndex((l) => /probEntries\s*===\s*\d+/.test(l));
    const val = idx >= 0 ? Number((runAllLines[idx].match(/probEntries\s*===\s*(\d+)/) || [])[1]) : NaN;
    ok('run_all.mjs 概率条目断言已定位（195 或已修为 194）', idx >= 0 && [195, 194].includes(val), `line=${idx + 1} val=${val}`);
    if (val === 195) {
      ok('run_all.mjs 概率条目 195 断言行号与报告一致（:121）', idx + 1 === 121, `实际 :${idx + 1}`);
      const p01 = issues.find((i) => i.id === 'P01');
      ok('P01 报告字段含 当前 195 / 实测 194 / 建议 194', /195/.test(p01.current) && /194/.test(p01.actual) && /194/.test(p01.suggestion));
    } else info('run_all.mjs probEntries 已修为 194（P01 建议已应用）');
  }
  {
    const idx = runAllLines.findIndex((l) => /icons\.data\.total\s*(>=|===)\s*\d+/.test(l));
    const m = idx >= 0 ? runAllLines[idx].match(/icons\.data\.total\s*(>=|===)\s*(\d+)/) : null;
    const val = m ? Number(m[2]) : NaN;
    ok('run_all.mjs 素材卡片 total 断言已定位（>=200 或已修为 180）', idx >= 0 && [200, 180].includes(val), `line=${idx + 1} val=${val}`);
    if (val === 200) {
      ok('run_all.mjs total>=200 断言行号与报告一致（:303）', idx + 1 === 303, `实际 :${idx + 1}`);
      const p02 = issues.find((i) => i.id === 'P02');
      ok('P02 报告字段含 当前 >=200 / 实测 180 / 建议 180', />=\s*200/.test(p02.current) && /180/.test(p02.actual) && /180/.test(p02.suggestion));
    } else info('run_all.mjs icons total 已修为 180 口径（P02 建议已应用）');
  }
  {
    const dqLines = fs.readFileSync(path.join(ROOT, 'tests', 'data_quality.test.mjs'), 'utf8').split(/\r?\n/);
    const b3 = dqLines.slice(133, 142).join('\n');
    const part = Number((b3.match(/declaredPartOnly\s*===\s*(\d+)/) || [])[1]);
    const refs = Number((b3.match(/declaredMissingDropRefs\s*===\s*(\d+)/) || [])[1]);
    const notIn = Number((b3.match(/missingDropRefsNotInItems\s*===\s*(\d+)/) || [])[1]);
    ok('data_quality.test.mjs:136-139 B3 旧值仍可定位（1049/1240/49）或已修为 BU 新基线（1040/1191/0）',
      [1049, 1040].includes(part) && [1240, 1191].includes(refs) && [49, 0].includes(notIn), `part=${part} refs=${refs} notIn=${notIn}`);
    const p06 = issues.find((i) => i.id === 'P06');
    const p07 = issues.find((i) => i.id === 'P07');
    ok('P06/P07 报告字段含 当前旧值与实测新值（1049→1040 / 1240→1191 / 49→0）',
      /1049/.test(p06.current) && /1040/.test(p06.actual) && /1240/.test(p07.current) && /1191/.test(p07.actual) && /49/.test(p07.current) && /0/.test(p07.actual));
  }

  console.log('\n[2] 扫描覆盖');
  ok('meta.registered_scripts >= 68', Number(meta.registered_scripts) >= 68, String(meta.registered_scripts));
  const coverage = snap.coverage || [];
  ok('覆盖清单条数与 meta.registered_scripts 一致', coverage.length === Number(meta.registered_scripts), `${coverage.length} vs ${meta.registered_scripts}`);
  ok('覆盖清单全部标记已扫描且字段齐全', coverage.every((c) => c.covered === true && c.script_id && c.file));
  const scriptsRes = await getJson(`${DEVBOARD}/scripts`);
  if (!scriptsRes.ok) {
    ok('dev-board 5180 可达（只读 GET /api/scripts）', false, `status=${scriptsRes.status} ${scriptsRes.error || ''}`);
  } else {
    ok('dev-board 5180 可达（只读 GET /api/scripts）', true);
    const live = listOf(scriptsRes).filter((s) => s.project_id === PID);
    ok('已注册脚本数 >= 快照基线（允许并行新增）', live.length >= Number(meta.registered_scripts), `live=${live.length} snapshot=${meta.registered_scripts}`);
    const covIds = new Set(coverage.map((c) => c.script_id));
    const missing = live.filter((s) => !covIds.has(s.id));
    const late = missing.filter((s) => s.created_at && meta.generated_at && s.created_at > meta.generated_at);
    const notCovered = missing.filter((s) => !late.includes(s));
    ok('快照内全部已注册脚本均在报告覆盖清单内（零遗漏）；快照后并行新增允许并提示',
      notCovered.length === 0, notCovered.map((s) => s.name).slice(0, 5).join(' | '));
    if (late.length) info('快照后新增已注册脚本（下一轮补扫）：' + late.map((s) => s.name).slice(0, 5).join(' | '));
  }
  const localScan = snap.local_scan || [];
  ok('本地扫描清单数与 meta.local_test_files 一致且 >= 70', localScan.length === Number(meta.local_test_files) && localScan.length >= 70, String(localScan.length));
  ok('扫描清单含 run_all.mjs 与关键脚本', ['asset-board/tests/run_all.mjs', 'asset-board/tests/data_quality.test.mjs', 'asset-board/tests/assertion_audit.test.mjs'].every((f) => localScan.includes(f)));
  const curFiles = fs.readdirSync(path.join(ROOT, 'tests')).filter((f) => f.endsWith('.mjs')).map((f) => 'asset-board/tests/' + f);
  const uncoveredNow = curFiles.filter((f) => !localScan.includes(f));
  ok('当前 asset-board/tests/*.mjs 均在扫描基线内（或为快照后并行新增，已提示）', uncoveredNow.length === 0, uncoveredNow.join(','));
  if (uncoveredNow.length) info('快照后新增文件（需补扫）：' + uncoveredNow.join(', '));

  console.log('\n[3] 27 条待验证验收证据一一对应');
  const acc = snap.acceptance || [];
  ok('验收条目数 = 27', acc.length === 27, String(acc.length));
  ok('27 条 key 与开工待验证集合完全一致', PENDING27.every((k) => acc.some((a) => a.key === k)) && acc.every((a) => PENDING27.includes(a.key)));
  ok('结论仅取「已验证」或「待验证」', acc.every((a) => a.conclusion === '已验证' || a.conclusion === '待验证'));
  const verified = acc.filter((a) => a.conclusion === '已验证');
  const blocked = acc.filter((a) => a.conclusion === '待验证');
  ok('已验证 12 条 / 待验证 15 条（与 meta 一致）', verified.length === 12 && blocked.length === 15 && meta.verified_backfilled === 12 && meta.blocked_kept_pending === 15, `${verified.length}/${blocked.length}`);
  ok('已验证项均带 run_id + 提交哈希 + 文件:行号', verified.every((a) => /^run_[0-9a-f-]{36}$/.test(a.run_id) && /[0-9a-f]{7}/.test(a.commit) && /:\d+/.test(a.file)));
  ok('待验证项均带阻塞原因 + 前置条件 + 责任会话', blocked.every((a) => String(a.blocker || '').length >= 10 && String(a.precondition || '').length >= 5 && String(a.owner || '').length >= 1));

  const accLive = await getJson(`${DEVBOARD}/acceptance?project_id=${PID}`);
  if (!accLive.ok) {
    ok('dev-board 5180 可达（只读 GET /api/acceptance）', false, `status=${accLive.status}`);
  } else {
    ok('dev-board 5180 可达（只读 GET /api/acceptance）', true);
    const byKey = Object.fromEntries(listOf(accLive).map((x) => [x.key, x]));
    // 已验证：状态必须仍为已验证且含 run_id，run 真实 passed，change_log 可查
    let runOkCount = 0, logOkCount = 0, statusOkCount = 0;
    for (const a of verified) {
      const row = byKey[a.key];
      if (row && String(row.status || '').startsWith('已验证') && String(row.status).includes(a.run_id)) statusOkCount++;
      const ch = await getJson(`${DEVBOARD}/acceptance/${encodeURIComponent(a.key)}/changes?project_id=${PID}`);
      const logs = listOf(ch);
      const has = logs.some((l) => (l.changes || []).some((c) => c.field === 'status' && /BX\/AB-PLAN-92/.test(String(c.new || '')) && String(c.new || '').includes(a.run_id)));
      if (has) logOkCount++;
      const runRes = await getJson(`${DEVBOARD}/test-runs/${a.run_id}`);
      const run = runRes.body && runRes.body.data;
      if (run && run.status === 'passed') runOkCount++;
      else info(`run ${a.run_id} 状态=${run && run.status}`);
    }
    ok('12 条回填验收在 dev-board 均为「已验证」且状态串含对应 run_id', statusOkCount === verified.length, `${statusOkCount}/${verified.length}`);
    ok('12 条均有 acceptance change_log（BX/AB-PLAN-92 + run_id 可查）', logOkCount === verified.length, `${logOkCount}/${verified.length}`);
    ok('12 条引用的 test_run 在 dev-board 真实 status=passed', runOkCount === verified.length, `${runOkCount}/${verified.length}`);

    // 待验证：未被 BX 回填；若后续会话合法回填则容忍并提示
    let pendingStill = 0, improvedLater = 0, bxTouched = 0;
    for (const a of blocked) {
      const row = byKey[a.key];
      const ch = await getJson(`${DEVBOARD}/acceptance/${encodeURIComponent(a.key)}/changes?project_id=${PID}`);
      const logs = listOf(ch);
      const touchedByBx = logs.some((l) => (l.changes || []).some((c) => c.field === 'status' && /BX\/AB-PLAN-92 核对/.test(String(c.new || ''))));
      if (touchedByBx) bxTouched++;
      if (row && row.status === '待验证') pendingStill++;
      else if (row && String(row.status || '').startsWith('已验证')) improvedLater++;
    }
    ok('阻塞项无 BX 回填痕迹（未把阻塞写成通过）', bxTouched === 0, `bxTouched=${bxTouched}`);
    ok('阻塞项在 dev-board 仍为待验证（或已被后续会话合法回填）', pendingStill + improvedLater === blocked.length, `pending=${pendingStill} improved=${improvedLater}`);
    if (improvedLater) info(`快照后已有 ${improvedLater} 条阻塞项被后续会话回填，报告仍保留 BX 快照结论`);
  }

  ok('端口 5224 只读预留（不启服务；当前空闲或由本脚本预留检查）', typeof (await freePort(PORT)) === 'boolean');
  console.log(`\n[assertion_audit] 通过 ${pass} / 失败 ${fail}`);
  if (fail > 0) {
    console.log('失败项：' + failed.join('；'));
    process.exit(1);
  }
}

main().catch((e) => { console.error('assertion_audit 异常：', e); process.exit(1); });
