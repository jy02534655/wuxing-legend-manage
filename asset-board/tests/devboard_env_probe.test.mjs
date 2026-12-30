// devboard_env_probe.test.mjs — 会话 CP（AB-PLAN-110 / AB-REQ-114 / A216）
// 只读校验 dev-board Node v24 执行环境崩溃取证：12 份崩溃日志归类、test_run 环境指纹字段完整、
// 隔离临时目录子进程启动探针、报告与交接交付物完整。不修改 dev-board 服务代码、不重启 5180。
// 用法：node asset-board/tests/devboard_env_probe.test.mjs（端口 5206 预留，只读）
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const PORT = Number(process.env.CP_PORT || 5206);
const BASE = (process.env.DEV_BOARD_API || process.env.DEVBOARD_BASE || 'http://127.0.0.1:5180/api').replace(/\/+$/, '');
const PROJECT = 'proj_e0d471e8-1093-4c53-b16d-c9a47feca098';
const PLAN_ID = 'plan_209f6598-1b0d-4dab-9545-9f57a4294bc8';
const BUG_ID = 'bug_2e038a9b-cad1-4fa9-acb9-7f86982d6138';
const REPORT = path.join(ROOT, 'reports', 'dev-board执行环境稳定性-2026-12-30.md');
const HANDOFF = path.join(ROOT, 'docs', '交接-P2-CP到C.md');

const CORE_SIG = 'Assertion failed: ncrypto::CSPRNG(nullptr, 0)';
const CRASHES = [
  { id: 'run_076aa85c-8f5a-4d0f-b4d3-4b7689c2911c', script: 'quest_edit.test.mjs', scriptId: 'script_923cdbff-3bd2-4eee-b991-0a07576641e0', planId: 'plan_d49690d3-5793-4318-bad7-ad12d9767608', sig: 'CSPRNG', node: 'v24.24.0', py: 'Python 3.13.7', pid: '28984', phase: 'BT-2c 临时服务 5228 启动' },
  { id: 'run_cf0b07a5-d105-4aca-956a-6ab73529435e', script: 'quest_edit.test.mjs', scriptId: 'script_923cdbff-3bd2-4eee-b991-0a07576641e0', planId: 'plan_d49690d3-5793-4318-bad7-ad12d9767608', sig: 'CSPRNG', node: 'v24.24.0', py: 'Python 3.13.7', pid: '29064', phase: 'BT-2c 临时服务 5228 启动' },
  { id: 'run_0f02e098-8a20-4697-b0f2-5392535501bc', script: 'security_paging.test.mjs', scriptId: 'script_1d4e908c-a369-4a70-ae5f-2f9cb9b0cfbf', planId: 'plan_04e85d60-e322-41b9-aeae-8bf3601a6edc', sig: 'CSPRNG', node: 'v24.24.0', py: 'Python 3.13.7', pid: '28240', phase: '服务启动守卫 5290' },
  { id: 'run_1f72c63e-d8d9-405c-8fea-7d2d1f30fec2', script: 'security_paging.test.mjs', scriptId: 'script_1d4e908c-a369-4a70-ae5f-2f9cb9b0cfbf', planId: 'plan_04e85d60-e322-41b9-aeae-8bf3601a6edc', sig: 'CSPRNG', node: 'v24.24.0', py: 'Python 3.13.7', pid: '11512', phase: '服务启动守卫 5290' },
  { id: 'run_24f22862-0a19-4bc0-ae45-0da8a8f73c8b', script: 'security_paging.test.mjs', scriptId: 'script_1d4e908c-a369-4a70-ae5f-2f9cb9b0cfbf', planId: 'plan_04e85d60-e322-41b9-aeae-8bf3601a6edc', sig: 'CSPRNG', node: 'v24.24.0', py: 'Python 3.13.7', pid: '22696', phase: '服务启动守卫 5290' },
  { id: 'run_67aab827-8b86-4179-9e61-90b09603c207', script: 'data_decision_drill.test.mjs', scriptId: 'script_332bee89-454e-4637-836d-1777f6e0a4f1', planId: 'plan_a2208bff-8a4f-42bc-bbe1-b5b3ff5ec0f4', sig: 'CSPRNG', node: 'v24.24.0', py: 'Python 3.13.7', pid: '10420', phase: 'C 段临时服务 5236 启动' },
  { id: 'run_9078bac0-5413-4190-a9e5-767afd453b68', script: 'data_decision_drill.test.mjs', scriptId: 'script_332bee89-454e-4637-836d-1777f6e0a4f1', planId: 'plan_a2208bff-8a4f-42bc-bbe1-b5b3ff5ec0f4', sig: 'CSPRNG', node: 'v24.24.0', py: 'Python 3.13.7', pid: '6976', phase: 'C 段临时服务 5236 启动' },
  { id: 'run_8ff67481-eb2c-429f-b851-e7c243ad794c', script: 'data_decision_drill.test.mjs', scriptId: 'script_332bee89-454e-4637-836d-1777f6e0a4f1', planId: 'plan_a2208bff-8a4f-42bc-bbe1-b5b3ff5ec0f4', sig: 'CSPRNG', node: 'v24.24.0', py: 'Python 3.13.7', pid: '27668', phase: 'C 段临时服务 5236 启动' },
  { id: 'run_51ff85ee-ca73-4c18-9d9c-587169b71b2b', script: 'data_decision_drill.test.mjs', scriptId: 'script_332bee89-454e-4637-836d-1777f6e0a4f1', planId: 'plan_a2208bff-8a4f-42bc-bbe1-b5b3ff5ec0f4', sig: 'CSPRNG', node: 'v24.24.0', py: 'Python 3.13.7', pid: '29984', phase: 'C 段临时服务 5236 启动' },
  { id: 'run_96ed362a-662e-442e-8567-258102e6ff7e', script: 'data_decision_drill.test.mjs', scriptId: 'script_332bee89-454e-4637-836d-1777f6e0a4f1', planId: 'plan_a2208bff-8a4f-42bc-bbe1-b5b3ff5ec0f4', sig: 'CSPRNG', node: 'v24.24.0', py: 'Python 3.13.7', pid: '21356', phase: 'C 段临时服务 5236 启动' },
  { id: 'run_527f80f4-4814-4487-9885-c2f261bb3f78', script: 'publish_transaction_guard.test.mjs', scriptId: 'script_4d59d853-3791-4c60-9ebe-a79fd5e5b615', planId: 'plan_a225ceab-9e94-4e3a-b913-996481c20972', sig: 'ECONNRESET', node: 'v24.15.0', py: 'Python 3.12.6', pid: '', phase: 'F4-C 回滚请求前连接重置' },
  { id: 'run_e2e28dfd-ccb0-4b45-8a5a-fac63f12132e', script: 'security_paging.test.mjs', scriptId: 'script_1d4e908c-a369-4a70-ae5f-2f9cb9b0cfbf', planId: 'plan_04e85d60-e322-41b9-aeae-8bf3601a6edc', sig: 'ECONNRESET', node: 'v24.24.0', py: 'Python 3.13.7', pid: '', phase: 'K1 导入存档阶段连接重置' },
];
const CONTROL_RUNS = [
  { id: 'run_51f490d0-f308-49d0-b0d2-325fc8bfbb7f', node: 'v24.24.0', status: 'passed', exit: 0 },
  { id: 'run_e8b1f9a3-87c2-4f78-a401-0a99a121821f', node: 'v24.15.0', status: 'passed', exit: 0 },
];

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const portFree = () => new Promise((resolve) => {
  const s = net.createServer();
  s.once('error', () => resolve(false));
  s.once('listening', () => s.close(() => resolve(true)));
  s.listen(PORT, '127.0.0.1');
});
const readLog = (dir, id) => {
  const p = path.join(dir, `${id}.log`);
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
};
const findLogDir = () => {
  const cands = [
    process.env.CP_LOG_DIR,
    path.join(ROOT, '.dev-board', 'logs'),
    path.join('E:/游戏/dev-board/.dev-board/logs'),
  ].filter(Boolean);
  for (const d of cands) {
    if (fs.existsSync(d) && CRASHES.every((c) => fs.existsSync(path.join(d, `${c.id}.log`)))) return { dir: d, cands };
  }
  return { dir: cands.find((d) => fs.existsSync(d)) || cands[0], cands };
};
const getJson = async (p) => {
  const r = await fetch(BASE + p, { signal: AbortSignal.timeout(12000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return await r.json();
};
const getRun = async (id) => {
  try {
    const j = await getJson(`/test-runs/${id}?project_id=${PROJECT}&include_output=1`);
    if (j.success && j.data) return j.data;
  } catch { /* 降级读库 */ }
  const db = new DatabaseSync(path.join(ROOT, '.dev-board', 'dev-board.db'), { readOnly: true });
  try {
    const row = db.prepare('select * from test_run where id=? and project_id=?').get(id, PROJECT);
    return row || null;
  } finally { db.close(); }
};
const parseFp = (v) => {
  if (!v) return {};
  if (typeof v === 'object') return v;
  try { return JSON.parse(v); } catch { return {}; }
};

async function main() {
  console.log(`[CP] devboard_env_probe — 端口 ${PORT} 预留（只读日志 / test_run 指纹 / 报告）`);

  // ── CP-0 环境与端口 ──
  console.log('\n[CP-0] 环境与端口预留');
  ok(`端口 ${PORT} 空闲（不启服务，只读）`, await portFree());
  ok('平台为 Windows（win32）', process.platform === 'win32', `实际=${process.platform}`);
  console.log(`  # 运行时: ${process.version} | execPath=${process.execPath} | os=${process.platform}-${process.arch}`);
  const v2424 = 'F:/nvm/v24.24.0/node.exe';
  ok('Node v24.24.0 二进制存在（崩溃版本可复测）', fs.existsSync(v2424));
  const nvmDirs = fs.existsSync('F:/nvm') ? fs.readdirSync('F:/nvm').filter((x) => /^v\d+/.test(x)) : [];
  const has2415 = nvmDirs.includes('v24.15.0');
  console.log(`  # 本地 nvm 版本: ${nvmDirs.join(', ') || '(不可读)'} | v24.15.0 已安装=${has2415}`);

  // ── CP-1 12 份崩溃日志归类 ──
  console.log('\n[CP-1] 12 份崩溃日志归类（只读取证）');
  const { dir: LOG_DIR, cands } = findLogDir();
  console.log(`  # 日志目录: ${LOG_DIR}（候选: ${cands.join(' | ')}）`);
  ok('崩溃日志目录存在', !!LOG_DIR && fs.existsSync(LOG_DIR));
  const allLogs = fs.existsSync(LOG_DIR) ? fs.readdirSync(LOG_DIR).filter((f) => f.endsWith('.log')) : [];
  // 仅把「test_run 终态为 failed 且含崩溃签名」的日志计入崩溃样本，避免把本探针 passed 日志里的签名字符串误计
  const statusById = new Map();
  try {
    const db = new DatabaseSync(path.join(ROOT, '.dev-board', 'dev-board.db'), { readOnly: true });
    try { for (const row of db.prepare('select id, status from test_run').all()) statusById.set(row.id, row.status); } finally { db.close(); }
  } catch { /* 读不到库时按探针标记排除 */ }
  const sigLogs = allLogs.filter((f) => {
    const t = fs.readFileSync(path.join(LOG_DIR, f), 'utf8');
    const hasSig = t.includes(CORE_SIG) || t.includes('ECONNRESET');
    if (!hasSig) return false;
    const id = f.replace(/\.log$/, '');
    return statusById.size ? statusById.get(id) === 'failed' : !t.includes('devboard_env_probe');
  });
  ok('失败且含 CSPRNG/ECONNRESET 签名的日志恰为 12 份（本探针 passed 日志不计入）', sigLogs.length === 12, `实际=${sigLogs.length}`);
  const expectedNames = new Set(CRASHES.map((c) => `${c.id}.log`));
  ok('12 份日志 run_id 集合与取证清单完全一致', sigLogs.every((f) => expectedNames.has(f)) && CRASHES.every((c) => sigLogs.includes(`${c.id}.log`)));

  const repoDevBoardLogDir = path.join('E:/游戏/dev-board/.dev-board/logs');
  if (fs.existsSync(repoDevBoardLogDir)) {
    const repoLogs = fs.readdirSync(repoDevBoardLogDir).filter((f) => f.endsWith('.log'));
    const hit = CRASHES.filter((c) => repoLogs.includes(`${c.id}.log`)).length;
    ok('实际崩溃日志位于管理台 .dev-board/logs，而非 dev-board 仓库自带日志目录（报告中说明）', LOG_DIR !== repoDevBoardLogDir && hit === 0, `repoHit=${hit}`);
  }

  let csprng = 0, econn = 0, v2424Count = 0, v2415Count = 0;
  const directPids = [];
  for (const c of CRASHES) {
    const t = readLog(LOG_DIR, c.id) || '';
    const isCore = t.includes(CORE_SIG);
    const isReset = t.includes('ECONNRESET');
    if (c.sig === 'CSPRNG') {
      csprng++;
      ok(`${c.id} 归类 CSPRNG 原生断言（含 node.cc:1271 + InitializeOncePerProcessInternal + 子进程 PID ${c.pid}）`,
        isCore && t.includes('InitializeOncePerProcessInternal') && t.includes('node.cc:1271') && t.includes(`node.exe[${c.pid}]`),
        `core=${isCore}`);
      ok(`${c.id} 失败在临时服务启动阶段（${c.phase}），非业务断言不匹配`, t.includes('服务未启动') && t.includes(c.script) && /✗ (临时服务|服务已启动|5236 临时服务)/.test(t));
      directPids.push(c.pid);
    } else {
      econn++;
      ok(`${c.id} 归类 ECONNRESET 下游症状（含 fetch failed / read ECONNRESET，无直接 CSPRNG 文本）`,
        isReset && t.includes('fetch failed') && !isCore, `reset=${isReset} core=${isCore}`);
    }
    if (c.node === 'v24.24.0') v2424Count++; else if (c.node === 'v24.15.0') v2415Count++;
    ok(`${c.id} 节点版本标注与日志内可执行文件一致`, c.sig === 'CSPRNG' ? t.includes('v24.24.0') : true);
  }
  ok('版本分布：v24.24.0 共 11 份 / v24.15.0 共 1 份', v2424Count === 11 && v2415Count === 1, `${v2424Count}/${v2415Count}`);
  ok('签名分布：CSPRNG 直接断言 10 份 / ECONNRESET 下游症状 2 份', csprng === 10 && econn === 2, `${csprng}/${econn}`);
  ok('10 份直接断言均带独立子进程 PID（10 个不同 PID）', new Set(directPids).size === 10, `unique=${new Set(directPids).size}`);

  // ── CP-2 test_run 环境指纹与对照 ──
  console.log('\n[CP-2] test_run 环境指纹字段完整与对照运行');
  let fpCoreOk = 0, fpGit = 0, allAttemptOne = true;
  for (const c of CRASHES) {
    const r = await getRun(c.id);
    if (!r) { ok(`${c.id} 存在对应 test_run 记录`, false, '未找到'); allAttemptOne = false; continue; }
    if (r.attempt !== 1 || r.max_attempts !== 1) allAttemptOne = false;
    const fp = parseFp(r.env_fingerprint);
    const core = ['os', 'node', 'python'].every((k) => typeof fp[k] === 'string' && fp[k].length > 0);
    if (core) fpCoreOk++;
    if (fp.git_head && typeof fp.git_dirty === 'boolean') fpGit++;
    ok(`${c.id} 指纹字段完整（os/node/python）且版本吻合`, core && fp.os === 'win32-x64' && fp.node === c.node && fp.python === c.py, JSON.stringify(fp));
    ok(`${c.id} test_run 为 failed/exit=1/attempt=1/max=1/manual 且计划归属正确`,
      r.status === 'failed' && r.exit_code === 1 && r.attempt === 1 && r.max_attempts === 1 && r.trigger_source === 'manual' && r.plan_id === c.planId && r.script_id === c.scriptId,
      JSON.stringify({ status: r.status, exit: r.exit_code, attempt: r.attempt, max: r.max_attempts, trigger: r.trigger_source, plan: r.plan_id, script: r.script_id }));
  }
  ok('12/12 核心环境指纹字段完整（os=win32-x64、node、python）', fpCoreOk === 12, `complete=${fpCoreOk}`);
  ok('git 指纹仅 2 份存在（批量失败运行 git 探测缺失，报告已记录为指纹完整性缺口）', fpGit === 2, `git=${fpGit}`);
  ok('失败运行均未配置自动重试（全部 attempt=1 / max_attempts=1）', allAttemptOne);
  // 脚本命令与重试策略
  const seenScripts = [...new Map(CRASHES.map((c) => [c.scriptId, c.script])).entries()];
  for (const [sid, file] of seenScripts) {
    let sc = null;
    try { const j = await getJson(`/scripts/${sid}?project_id=${PROJECT}`); sc = j.data; } catch { /* ignore */ }
    ok(`脚本 ${file} 命令为 node 直启且 retry_policy 为空`, !!sc && sc.command.includes(file) && sc.retry_policy && Object.keys(parseFp(sc.retry_policy)).length === 0,
      JSON.stringify(sc ? { cmd: sc.command, retry: sc.retry_policy } : null));
  }
  for (const c of CONTROL_RUNS) {
    const r = await getRun(c.id);
    const fp = parseFp(r && r.env_fingerprint);
    ok(`对照运行 ${c.id} 为 passed/exit=0 且 node=${c.node}（同版本非确定性，非必然业务缺陷）`,
      !!r && r.status === c.status && r.exit_code === c.exit && fp.node === c.node, JSON.stringify(r ? { status: r.status, exit: r.exit_code, node: fp.node } : null));
  }

  // ── CP-3 隔离临时目录子进程启动探针 ──
  console.log('\n[CP-3] 隔离临时目录子进程启动探针（不写 dev-board）');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cp-env-probe-'));
  const probeResult = [];
  try {
    const probeFile = path.join(tmpDir, 'probe.js');
    fs.writeFileSync(probeFile, "const c=require('node:crypto'); const b=c.randomBytes(8); console.log('probe-ok', b.length);\n");
    const env = { SystemRoot: process.env.SystemRoot, windir: process.env.windir, PATH: process.env.PATH, ComSpec: process.env.ComSpec, TEMP: process.env.TEMP, TMP: process.env.TMP, USERPROFILE: process.env.USERPROFILE };
    for (let i = 0; i < 2; i++) {
      const r = spawnSync(process.execPath, [probeFile], { cwd: tmpDir, env, encoding: 'utf8', timeout: 15000, windowsHide: true });
      const err = String(r.stderr || '');
      probeResult.push({ attempt: i + 1, status: r.status, ok: r.status === 0 && /probe-ok 8/.test(String(r.stdout || '')), csprng: err.includes('ncrypto::CSPRNG') });
    }
    const allOk = probeResult.every((p) => p.ok);
    const allKnown = probeResult.every((p) => p.ok || p.csprng);
    ok('隔离目录子进程探针 2 次结果为「成功」或「已知 CSPRNG 断言签名」', allKnown, JSON.stringify(probeResult));
    console.log(`  # 探针结果: ${JSON.stringify(probeResult)}（本会话直接运行，未写入 dev-board）`);
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
  ok('隔离临时目录已清理', !fs.existsSync(tmpDir));

  // ── CP-4 报告与交接交付物 ──
  console.log('\n[CP-4] 报告 / 交接交付物完整');
  ok('报告 reports/dev-board执行环境稳定性-2026-12-30.md 存在', fs.existsSync(REPORT));
  ok('交接 docs/交接-P2-CP到C.md 存在', fs.existsSync(HANDOFF));
  const report = fs.existsSync(REPORT) ? fs.readFileSync(REPORT, 'utf8') : '';
  const handoff = fs.existsSync(HANDOFF) ? fs.readFileSync(HANDOFF, 'utf8') : '';
  ok('报告逐份列出 12 个 run_id', CRASHES.every((c) => report.includes(c.id)), `missing=${CRASHES.filter((c) => !report.includes(c.id)).map((c) => c.id).join(',')}`);
  ok('报告含计划/需求/验收/Bug 编号', ['AB-PLAN-110', 'plan_209f6598-1b0d-4dab-9545-9f57a4294bc8', 'AB-REQ-114', 'A216', 'CJ-P0-ENV', BUG_ID].every((s) => report.includes(s)));
  ok('报告含两类签名与两版本对照（v24.24.0 / v24.15.0 / CSPRNG / ECONNRESET）', [CORE_SIG, 'ECONNRESET', 'v24.24.0', 'v24.15.0', 'win32'].every((s) => report.includes(s)));
  ok('报告区分环境崩溃与业务/断言缺陷并说明子进程启动参数', ['环境崩溃', '业务', 'process.execPath', 'src/index.js', 'env_fingerprint'].every((s) => report.includes(s)));
  ok('报告含 NODE_OPTIONS / 版本固定 / 子进程重试方案对比及副作用', ['NODE_OPTIONS', 'openssl-legacy-provider', '版本固定', '重试', '副作用'].every((s) => report.includes(s)));
  ok('报告含低峰授权执行步骤与回退步骤', ['低峰', '授权', '回退', '5180'].every((s) => report.includes(s)));
  ok('报告未被写成「业务修复」或「已改服务/已重启」', !/已修改\s*dev-board\s*服务/.test(report) && !/已完成重启\s*5180/.test(report) && /未修改\s*dev-board\s*服务/.test(report) && /未重启\s*5180/.test(report));
  ok('交接含计划/需求/验收与复验步骤、回填路径', ['AB-PLAN-110', 'AB-REQ-114', 'A216', 'devboard_env_probe.test.mjs', 'dev-board执行环境稳定性-2026-12-30.md', '5206'].every((s) => handoff.includes(s)));
  ok('报告记录了实际日志目录与仓库自带日志目录差异', report.includes('.dev-board') && report.includes('E:/游戏/dev-board/.dev-board/logs'));

  console.log(`\n[CP] 结果：通过 ${pass} / 失败 ${fail}`);
  if (fail > 0) process.exitCode = 1;
}

main().catch((e) => {
  console.error('[CP] 脚本异常：', e);
  process.exitCode = 1;
});
