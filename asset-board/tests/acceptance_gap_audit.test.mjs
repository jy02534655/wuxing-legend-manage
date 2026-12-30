// tests/acceptance_gap_audit.test.mjs — 会话 DB（AB-PLAN-122 / AB-REQ-126 / A228 / Bug AB-074）
// 端口 5194（只读预留，仅做可用性检查，不启常驻服务）；只读：dev-board REST(GET) + 主仓/游戏仓 git log + 工作区文件存在性。
// 职责：
//   1) 对当前全部「待验证」验收逐条比对 关联需求→计划（状态/测试记录）→ script 注册表→ link 关联→ 提交哈希/证据文件，
//      分为 可补证 / 集成阻塞 / 证据缺失 三类（集成阻塞口径与 CE 门禁 delivery_gate.test.mjs R3 完全一致）；
//   2) 校验本会话已回填证据的 12 条（BACKFILLED）：状态为已验证且带 run_xxx passed + 提交哈希 + 证据路径；run 真实 passed；
//      不再属于待验证、不再是门禁 R3 阻断项；
//   3) 校验 C/BH 集成阻塞项（A124–A128 / A143 / A182 / A211 / A217）保持待验证且仍是 R3 P0 c_integration_blocked；
//   4) 校验全库「已验证（…run_…）」状态里引用的 run 全部真实 passed（无无据回填）；
//   5) 复算 R1~R8：以只读 --emit 调用 CE 门禁核验器取实时快照，与本会话回填前基线（2026-12-30T14:53:29.623Z）做真实前后对比；
//   6) 纯函数样本断言（TC-122-01）与脚本自身登记/关联校验（TC-122-02）。
// 用法：node "E:/游戏/我的传奇管理台/asset-board/tests/acceptance_gap_audit.test.mjs"
// 红线：只读不写台账与源码；不直接改 .dev-board 库；不手工改 test_run.status；不把未运行/跳过写成通过。
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');           // 项目根（我的传奇管理台）
const AB_ROOT = path.join(ROOT, 'asset-board');
const GAME_ROOT = process.env.GAME_REPO || 'E:/游戏/我的传奇';
const DEVBOARD_ROOT = process.env.DEVBOARD_REPO || 'E:/游戏/dev-board';
const BASE = (process.env.DEVBOARD_BASE || process.env.DEV_BOARD_API || 'http://127.0.0.1:5180/api').replace(/\/+$/, '');
const PID = process.env.DEVBOARD_PROJECT_ID || 'proj_e0d471e8-1093-4c53-b16d-c9a47feca098';
const PLAN_ID = process.env.DEVBOARD_PLAN_ID || 'plan_8abc0d31-7577-4b21-a755-1d76428a8e90'; // AB-PLAN-122
const GATE_PORT = 5194;
const GATE_SCRIPT = path.join(AB_ROOT, 'tests', 'delivery_gate.test.mjs');
const REPORT = path.join(ROOT, 'reports', '验收证据补链与门禁复核-2026-12-30.md');
const HANDOFF = path.join(ROOT, 'docs', '交接-P2-DB到C.md');

// 回填前基线：CE 门禁核验器 --emit 只读快照（2026-12-30T14:53:29.623Z，保存于 temp/db_gate_before.json，用于真实前后对比）
const BASELINE = {
  at: '2026-12-30T14:53:29.623Z',
  blocking: 92, by_level: { P0: 10, P1: 82, P2: 0 }, warnings: 38,
  rules: { R1: 15, R2: 18, R3: 35, R4: 2, R5: 0, R6: 0, R7: 22, R8: 0 },
  pending: ['A230', 'A229', 'A228', 'A227', 'A226', 'A225', 'A224', 'A223', 'A221', 'A220', 'A219', 'A217', 'A174', 'A211', 'A208', 'A207', 'A206', 'A203', 'A200', 'A199', 'A195', 'A193', 'A190', 'A188', 'A185', 'A182', 'A180', 'A177', 'A167', 'A143', 'A128', 'A127', 'A126', 'A125', 'A124'],
};

// 本会话经 REST 回填「已验证」的 12 条可补证验收（每条均要求 run 真实 passed + 提交哈希 + 证据路径）
const BACKFILLED = [
  { key: 'A220', plan: 'AB-PLAN-114', run: 'run_9a097277-0485-4ef8-8abc-7917b84eb6cc', commit: '8b600b351a', commitRepo: 'main', files: ['asset-board/tests/legacy_import_guard.test.mjs'] },
  { key: 'A219', plan: 'AB-PLAN-113', run: 'run_9f50af55-effd-4097-a2de-df913cb08ad9', commit: '68b72e63f8', commitRepo: 'main', files: ['asset-board/tests/config_hardening.test.mjs'] },
  { key: 'A208', plan: 'AB-PLAN-102', run: 'run_b9f71604-d95e-4630-9e3d-3c7bd3b4a381', commit: 'a854b9d275', commitRepo: 'main', files: ['asset-board/tests/async_guard_audit.test.mjs', 'reports/异步加载守卫与零console-error审计-2026-12-30.md'] },
  { key: 'A207', plan: 'AB-PLAN-101', run: 'run_56dacb49-a6f5-4243-a5ba-8450e4b82efc', commit: 'f2a02f8e4c', commitRepo: 'main', files: ['asset-board/tests/publish_conflict_status.test.mjs', 'docs/交接-P2-CG到C.md'] },
  { key: 'A206', plan: 'AB-PLAN-100', run: 'run_1ac9d8a1-600f-4a75-8c79-d86f671f7a2f', commit: '034a67b589', commitRepo: 'main', files: ['asset-board/tests/ui_states.test.mjs', 'reports/全站状态占位审计-2026-12-30.md'] },
  { key: 'A203', plan: 'AB-PLAN-97', run: 'run_922828d7-ae87-4d7f-a7d4-1266b2f16652', commit: '6172af1cb5', commitRepo: 'main', files: ['asset-board/tests/project_ops.test.mjs', 'docs/交接-P2-CC到C.md'] },
  { key: 'A200', plan: 'AB-PLAN-94', run: 'run_141f003f-cd40-4c98-91eb-97c6d4092ec9', commit: '585a57ff65', commitRepo: 'main', files: ['asset-board/tests/soak_capacity.test.mjs', 'reports/容量与并发压测-2026-12-30.md'] },
  { key: 'A195', plan: 'AB-PLAN-89', run: 'run_204fe936-bb31-4650-94a8-4565586122a8', commit: '34169a9d5c', commitRepo: 'main', files: ['asset-board/tests/data_quality.test.mjs', 'reports/AB-062闭环-2026-12-30.md'] },
  { key: 'A193', plan: 'AB-PLAN-87', run: 'run_cb7dc135-abbc-4ba2-80ff-3345b8911d57', commit: '1beec239dc', commitRepo: 'main', files: ['asset-board/tests/write_guard.test.mjs'] },
  { key: 'A190', plan: 'AB-PLAN-84', run: 'run_15e596dd-657b-4f58-9fae-3a7e559ad6a1', commit: '21f764ea67', commitRepo: 'main', files: ['asset-board/tests/e2e_workflow_drill.test.mjs', 'docs/端到端操作演练-2026-12-30.md'] },
  { key: 'A188', plan: 'AB-PLAN-82', run: 'run_b9977fe3-480a-4664-bd4f-79570d1703df', commit: '4f8f72a0', commitRepo: 'game', files: ['E:/游戏/我的传奇/tests/unit/test_original_npc_entry.gd', 'E:/游戏/我的传奇/docs/交接-P2-BN到C.md'] },
  { key: 'A185', plan: 'AB-PLAN-79', run: 'run_639a8935-d8d3-42d1-8acd-661e61319108', commit: 'c6f57c6920', commitRepo: 'main', files: ['asset-board/tests/search_index.test.mjs', 'reports/搜索性能优化-2026-12-30.md'] },
];
// 本会话自身验收 A228：由 AB-PLAN-122 的 dev-board 触发 run 通过后回填（提交哈希在主提交后才存在，故只校验 run 与证据路径）
const SELF_ACCEPTANCE = { key: 'A228', run: process.env.DB_SELF_RUN_ID || '', files: ['asset-board/tests/acceptance_gap_audit.test.mjs', 'reports/验收证据补链与门禁复核-2026-12-30.md'] };

// C/BH 集成挂载阻塞项：按 CE 门禁 R3 口径保持「待验证」，禁止回填
const BLOCKED_KEYS = ['A124', 'A125', 'A126', 'A127', 'A128', 'A143', 'A182', 'A211', 'A217'];
const C_INTEGRATION_ACCEPTANCE = new Set(['A124', 'A125', 'A126', 'A127', 'A128', 'A143']);

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function checkFreePort(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.listen(port, '127.0.0.1', () => srv.close(() => resolve(true)));
  });
}

async function getJson(p) {
  let lastErr = null;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(BASE + p);
      const body = await r.json();
      if (r.status !== 200 || body.success !== true) throw new Error(`GET ${p} -> HTTP ${r.status} success=${body && body.success}`);
      return body.data;
    } catch (e) { lastErr = e; await sleep(300); }
  }
  throw lastErr;
}

const labelOf = (p) => (String(p.title || '').match(/AB-PLAN-\d+/) || [String(p.id || '').slice(0, 12)])[0];
const sessionOf = (p) => { const m = String(p.title || '').match(/会话\s*([A-Za-z0-9+]+)/); return m ? m[1] : '未标注'; };
const runIdsIn = (s) => [...String(s || '').matchAll(/run_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g)].map((m) => m[0]);

function gitCommits(dir) {
  try {
    return execFileSync('git', ['log', '--format=%H%x09%s', '-n', '800'], { cwd: dir, encoding: 'utf8' })
      .split(/\r?\n/).filter(Boolean).map((l) => { const [h, ...s] = l.split('\t'); return { h, s: s.join('\t') }; });
  } catch { return []; }
}

// 证据路径解析：主仓 → asset-board → 游戏仓 → dev-board
const FILE_ROOTS = [
  { repo: 'main', dir: ROOT },
  { repo: 'asset-board', dir: AB_ROOT },
  { repo: 'game', dir: GAME_ROOT },
  { repo: 'dev-board', dir: DEVBOARD_ROOT },
];
function resolveFile(tok) {
  if (!tok || /[*<>…]|\.\.\./.test(tok)) return null;
  for (const r of FILE_ROOTS) {
    const p = path.isAbsolute(tok) ? tok : path.join(r.dir, tok);
    if (fs.existsSync(p)) return { repo: r.repo, path: p };
  }
  return null;
}

function methodTokens(a) {
  const txt = `${a.must || ''} ${a.method || ''}`;
  const toks = txt.match(/(?:tests\/|docs\/|reports\/)[A-Za-z0-9_\-\u4e00-\u9fa5./]+\.(?:mjs|js|md|gd|py|json)/g) || [];
  return [...new Set(toks.map((t) => t.replace(/[`，。；：、）)]+$/g, '')))];
}

// 集成阻塞判定（与 delivery_gate.test.mjs classifyAcceptance 的 cBlocked 口径逐字一致）
export function isIntegrationBlocked(a, sessions, methodText) {
  return C_INTEGRATION_ACCEPTANCE.has(a.key)
    || sessions.some((s) => s === 'C' || s === 'BH')
    || /C\s*(?:[/、与]?\s*BH)?\s*(?:集成|挂载|复验)|待\s*C(?:\s*[/、]\s*BH)?\s*(?:集成|挂载|复验|后)|集成后复验|重启\s*5280|5280\s*重启|M0\d|M1\d/.test(methodText)
    || (/(?<!不自行)(?<!不)挂载/.test(methodText) && /C\s*[一二]?行|交接\s*C/.test(methodText));
}

// 单一计划证据链：done/archived + 至少一条真实 passed run + 提交哈希可核验 + 脚本/链接或人工证据文件可核验
export function planChain(p, ctx) {
  const rs = ctx.runsByPlan[p.id] || [];
  const passed = rs.filter((r) => r.status === 'passed');
  if (!passed.length) return { ok: false, why: 'no_passed_run', runs: rs.map((r) => r.status) };
  const label = labelOf(p);
  const num = (label.match(/(\d+)/) || [])[1];
  if (!num) return { ok: false, why: 'plan_label_missing', runs: rs.map((r) => r.status) };
  const re = new RegExp(`(?:AB-)?PLAN[-_ ]?0*${num}(?!\\d)|plan-0*${num}(?!\\d)`, 'i');
  const commits = ctx.commits.filter((c) => re.test(c.s));
  if (!commits.length) return { ok: false, why: 'no_plan_commit', runs: rs.map((r) => r.status) };
  const links = ctx.linksByPlan[p.id] || [];
  const fileExists = ctx.fileExists || ((x) => fs.existsSync(x));
  // 路径 A：plan 关联脚本的 passed run（script 已登记、link 已关联、command 所指文件存在）
  for (const r of passed) {
    if (!r.script_id) continue;
    const sc = (ctx.scripts || []).find((s) => s.id === r.script_id);
    if (!sc) continue;
    if (!links.some((l) => l.script_id === r.script_id)) continue;
    const m = String(sc.command || '').match(/[A-Za-z]:[^"]+?\.(?:mjs|js|py|gd)/);
    const cmdFile = m ? m[0].trim() : null;
    if (!cmdFile || !fileExists(cmdFile)) continue;
    return { ok: true, kind: 'script', run: r, script: sc, commit: commits[0], files: [cmdFile] };
  }
  // 路径 B：人工登记的 passed run（如游戏仓 GUT）→ 要求 method 所列证据文件可在主仓/游戏仓解析
  const manual = passed.find((r) => !r.script_id);
  if (manual) {
    const resolved = methodTokens(ctx.a || {}).map((t) => ({ tok: t, hit: (ctx.resolveFile || resolveFile)(t) })).filter((x) => x.hit);
    if (resolved.length >= 1 && resolved.some((x) => /\.(md|gd|mjs|js|py)$/.test(x.tok))) {
      return { ok: true, kind: 'manual', run: manual, script: null, commit: commits[0], files: resolved.map((x) => (x.hit.repo === 'game' ? '游戏仓 ' : x.hit.repo === 'asset-board' ? 'asset-board/' : '') + x.tok) };
    }
    return { ok: false, why: 'manual_run_without_resolvable_evidence_files', runs: rs.map((r) => r.status) };
  }
  return { ok: false, why: 'passed_run_not_linked_or_script_missing', runs: rs.map((r) => r.status) };
}

// 对待验证验收做三分类（纯函数，样本可测）
export function classifyPending(ctx) {
  const out = [];
  for (const a of ctx.acceptance) {
    const st = String(a.status || '');
    if (!st.startsWith('待验证')) continue;
    const reqs = (a.requirement_ids || []).map((k) => ctx.reqBy[k]).filter(Boolean);
    const pids = [...new Set(reqs.flatMap((r) => r.plan_ids || []))];
    const aps = pids.map((id) => ctx.planBy[id]).filter(Boolean);
    const sessions = [...new Set(aps.map(sessionOf))];
    const session = sessions.join('/') || '未标注';
    const methodText = `${a.must || ''} ${a.method || ''}`;
    const rsAll = (p) => (ctx.runsByPlan[p.id] || []).filter((r) => r.status !== 'running'); // in-flight running 不参与判定（与 CE 门禁一致）
    const anyFailedOnly = aps.some((p) => { const rs = rsAll(p); return rs.length > 0 && rs.every((r) => r.status !== 'passed'); });
    const anyPassed = aps.some((p) => rsAll(p).some((r) => r.status === 'passed'));
    const allDone = aps.length > 0 && aps.every((p) => p.status === 'done' || p.status === 'archived');
    const planEv = aps.map((p) => `${labelOf(p)}(${p.status},${sessionOf(p)},runs:${rsAll(p).map((r) => r.status).join('|') || '0'})`).join(' ') || 'plans=none';
    let cls; let kind; let reason = ''; let evidence = null;
    if (anyFailedOnly) {
      cls = '证据缺失'; kind = 'acceptance_no_pass'; reason = '关联计划存在无通过记录的测试（失败/错误）';
    } else if (isIntegrationBlocked(a, sessions, methodText)) {
      cls = '集成阻塞'; kind = 'c_integration_blocked'; reason = 'CE 门禁 R3 同口径命中 C/BH 集成挂载阻塞';
    } else if (!allDone || !anyPassed) {
      cls = '证据缺失'; kind = anyPassed ? 'plan_not_done_tested' : 'no_evidence';
      reason = anyPassed ? '已有 passed 记录但关联计划未全部 done' : '无 passed test_run / 关联计划未完成';
      if (!aps.length) reason = '无关联需求或计划';
    } else {
      const chains = aps.map((p) => ({ p, chain: planChain(p, { ...ctx, a }) }));
      const bad = chains.filter((x) => !x.chain.ok);
      if (bad.length === 0) {
        cls = '可补证'; kind = 'evidence_ready';
        evidence = chains.map((x) => ({ plan: labelOf(x.p), chain: x.chain }));
      } else {
        cls = '证据缺失'; kind = 'evidence_chain_incomplete';
        reason = bad.map((x) => `${labelOf(x.p)}: ${x.chain.why}`).join('；');
      }
    }
    out.push({ key: a.key, cls, kind, session, reason, planEv, plans: aps.map(labelOf), evidence, updated_at: a.updated_at || null });
  }
  return out;
}

function buildCtx({ acceptance, requirements, plans, runs, scripts, links, commits, fileExists, resolveFileFn }) {
  const runsByPlan = {};
  for (const r of runs) (runsByPlan[r.plan_id] = runsByPlan[r.plan_id] || []).push(r);
  const linksByPlan = {};
  for (const l of links) if (l.source_type === 'plan') (linksByPlan[l.source_id] = linksByPlan[l.source_id] || []).push(l);
  return {
    acceptance, runsByPlan, linksByPlan, scripts,
    reqBy: Object.fromEntries(requirements.map((r) => [r.key, r])),
    planBy: Object.fromEntries(plans.map((p) => [p.id, p])),
    commits: commits || [], fileExists, resolveFile: resolveFileFn,
  };
}

function gateEmit() {
  const out = execFileSync(process.execPath, [GATE_SCRIPT, '--emit'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 180000 });
  return JSON.parse(out);
}

// ---------- 样本断言（TC-122-01：三分类与证据链纯函数） ----------
function fixtureTests() {
  const baseP = { id: 'plan_fx', title: '[AB-PLAN-901] 会话 ZZ：样本', status: 'done', updated_at: '2026-12-30T00:00:00Z' };
  const mkAcc = (key, method = 'tests/fx.test.mjs') => ({ key, status: '待验证', coverage: 'covered', requirement_ids: ['AB-REQ-FX'], must: '样本', method });
  const baseCtx = {
    acceptance: [mkAcc('A901')],
    requirements: [{ key: 'AB-REQ-FX', plan_ids: ['plan_fx'] }],
    plans: [baseP],
    runs: [{ id: 'run_fx_passed_00000000000000000000000000', plan_id: 'plan_fx', script_id: 'script_fx', status: 'passed', exit_code: 0 }],
    scripts: [{ id: 'script_fx', command: 'node "E:/fx/fx.test.mjs"', name: 'fx' }],
    links: [{ script_id: 'script_fx', source_type: 'plan', source_id: 'plan_fx', relation_type: 'verify' }],
    commits: [{ h: 'abcdef1234567890', s: 'test: plan-901 样本（AB-PLAN-901）' }],
    fileExists: (p) => p === 'E:/fx/fx.test.mjs',
    resolveFileFn: () => null,
  };
  const run = (patch) => classifyPending(buildCtx({ ...baseCtx, ...patch }));
  const a = run({});
  if (!(a.length === 1 && a[0].cls === '可补证')) throw new Error(`样本1 期望可补证，得 ${JSON.stringify(a.map((x) => [x.cls, x.kind]))}`);

  const b = run({ acceptance: [mkAcc('A902', 'tests/fx.test.mjs；需 C 集成后复验（M01 挂载）')] });
  if (!(b[0].cls === '集成阻塞' && b[0].kind === 'c_integration_blocked')) throw new Error(`样本2 期望集成阻塞，得 ${b[0].cls}/${b[0].kind}`);

  const c = run({ runs: [{ id: 'run_fx_failed', plan_id: 'plan_fx', script_id: 'script_fx', status: 'failed' }] });
  if (!(c[0].cls === '证据缺失' && c[0].kind === 'acceptance_no_pass')) throw new Error(`样本3 期望证据缺失(no_pass)，得 ${c[0].cls}/${c[0].kind}`);

  const d = run({ plans: [{ ...baseP, status: 'in_progress' }], runs: [], links: [] });
  if (!(d[0].cls === '证据缺失' && d[0].kind === 'no_evidence')) throw new Error(`样本4 期望证据缺失(no_evidence)，得 ${d[0].cls}/${d[0].kind}`);

  const e = run({ commits: [] });
  if (!(e[0].cls === '证据缺失' && e[0].kind === 'evidence_chain_incomplete')) throw new Error(`样本5 期望证据缺失(缺提交)，得 ${e[0].cls}/${e[0].kind}`);

  const f = run({ commits: [{ h: 'abc', s: 'fix(plan-901): 游戏仓人工 run' }], runs: [{ id: 'run_fx_manual', plan_id: 'plan_fx', script_id: null, status: 'passed' }], resolveFileFn: (t) => (t === 'tests/unit/fx.gd' || t === 'docs/fx.md' ? { repo: 'game' } : null), acceptance: [mkAcc('A903', 'tests/unit/fx.gd + docs/fx.md')] });
  if (!(f[0].cls === '可补证' && f[0].evidence[0].chain.kind === 'manual')) throw new Error(`样本6 期望人工证据可补证，得 ${f[0].cls}/${f[0].kind}`);
}

async function main() {
  console.log(`=== acceptance_gap_audit.test.mjs（DB / AB-PLAN-122 / AB-REQ-126 / A228；端口约定 ${GATE_PORT}，只读 REST+git+文件扫描）===`);
  console.log(`  dev-board: ${BASE}  project: ${PID}`);
  const free = await checkFreePort(GATE_PORT);
  console.log(`  · 约定端口 ${GATE_PORT} 可用性：${free ? '空闲' : '被占用'}（只读测试，不启服务，仅作约定提示）`);

  // 1) 采集（全部 GET）
  const [health, requirements, acceptance, plans, runs, scripts, links] = await Promise.all([
    getJson('/health'),
    getJson(`/requirements?project_id=${PID}`),
    getJson(`/acceptance?project_id=${PID}`),
    getJson(`/plans?project_id=${PID}`),
    getJson('/test-runs'),
    getJson('/scripts'),
    getJson('/links'),
  ]);
  const mineRuns = runs.filter((r) => r.project_id === PID);
  const mineScripts = scripts.filter((s) => s.project_id === PID);
  const mineLinks = links.filter((l) => l.project_id === PID);
  ok('REST /health 可用（只读采集成功）', health && health.status === 'ok');

  // 2) 截图前分类（基于与门禁快照同一时刻附近的数据）
  const commits = [
    ...gitCommits(ROOT).map((c) => ({ ...c, repo: 'main' })),
    ...gitCommits(GAME_ROOT).map((c) => ({ ...c, repo: 'game' })),
  ];
  const ctx = buildCtx({ acceptance, requirements, plans, runs: mineRuns, scripts: mineScripts, links: mineLinks, commits });
  const cls = classifyPending(ctx);
  const byCls = (c) => cls.filter((x) => x.cls === c);
  const ready = byCls('可补证');
  const blocked = byCls('集成阻塞');
  const missing = byCls('证据缺失');
  console.log(`\n  · 待验证验收 ${cls.length} 条：可补证 ${ready.length} / 集成阻塞 ${blocked.length} / 证据缺失 ${missing.length}`);
  for (const x of cls) {
    if (x.cls === '可补证') console.log(`      [可补证] ${x.key} ${x.plans.join(',')} ${x.evidence.map((e) => e.chain.kind + ':' + e.chain.run.id).join(';')}`);
  }
  if (ready.length) console.log(`      （仍有未回填可补证项：${ready.map((x) => x.key).join(',')}）`);

  // 3) 三分类断言
  ok('待验证验收逐条可三分类：每条约有且仅有一个分类（无遗漏、无重复）',
    cls.length === new Set(cls.map((x) => x.key)).size && cls.every((x) => ['可补证', '集成阻塞', '证据缺失'].includes(x.cls)),
    JSON.stringify(cls.map((x) => x.key)));
  ok('每一条分类均带可溯源证据（关联计划状态/测试记录或 method 证据文件）',
    cls.every((x) => x.planEv && (x.cls !== '可补证' || (x.evidence && x.evidence.length > 0)) && (x.cls !== '证据缺失' || x.reason)),
    JSON.stringify(cls.filter((x) => !x.planEv || (x.cls === '证据缺失' && !x.reason)).map((x) => x.key)));
  ok('实时无遗留「可补证」项（可补证项已全部按证据回填，无遗漏）', ready.length === 0, ready.map((x) => x.key).join(','));

  // 4) 回填项证据链逐条校验
  const accBy = Object.fromEntries(acceptance.map((a) => [a.key, a]));
  const runBy = Object.fromEntries(mineRuns.map((r) => [r.id, r]));
  const planByLabel = {};
  for (const p of plans) planByLabel[labelOf(p)] = p;
  const commitSet = new Map();
  for (const c of commits) commitSet.set(c.h, c);
  const badBack = [];
  for (const b of BACKFILLED) {
    const a = accBy[b.key];
    if (!a) { badBack.push(`${b.key}: 验收不存在`); continue; }
    const st = String(a.status || '');
    if (!st.startsWith('已验证')) badBack.push(`${b.key}: 状态非已验证（${st.slice(0, 20)}）`);
    if (!st.includes(b.run)) badBack.push(`${b.key}: 状态未含 run ${b.run}`);
    if (!/passed/.test(st)) badBack.push(`${b.key}: 状态未标 passed`);
    if (!st.includes(b.commit)) badBack.push(`${b.key}: 状态未含提交哈希 ${b.commit}`);
    const r = runBy[b.run];
    if (!r) badBack.push(`${b.key}: run 不存在 ${b.run}`);
    else {
      if (r.status !== 'passed') badBack.push(`${b.key}: run 状态=${r.status}`);
      if (r.exit_code !== 0 && b.key !== 'A188') badBack.push(`${b.key}: run exit_code=${r.exit_code}`);
      const p = planByLabel[b.plan];
      if (!p) badBack.push(`${b.key}: 关联计划 ${b.plan} 不存在`);
      else {
        if (r.plan_id !== p.id) badBack.push(`${b.key}: run.plan_id 不属于 ${b.plan}`);
        if (!['done', 'archived'].includes(p.status)) badBack.push(`${b.key}: 计划 ${b.plan} 状态=${p.status}`);
      }
    }
    if (![...commitSet.keys()].some((h) => h.startsWith(b.commit))) badBack.push(`${b.key}: 提交 ${b.commit} 不在 ${b.commitRepo} 仓 git 历史`);
    for (const f of b.files) {
      const abs = path.isAbsolute(f) ? f : path.join(ROOT, f);
      if (!fs.existsSync(abs)) badBack.push(`${b.key}: 证据文件不存在 ${f}`);
    }
  }
  ok(`已回填 ${BACKFILLED.length} 条：状态=已验证且带 run_xxx passed + 提交哈希 + 证据路径；run 真实 passed、计划 done、提交在 git 历史`,
    badBack.length === 0, JSON.stringify(badBack.slice(0, 8)));

  // 5) 阻塞项保持待验证
  const badBlocked = [];
  for (const k of BLOCKED_KEYS) {
    const a = accBy[k];
    if (!a) { badBlocked.push(`${k}: 不存在`); continue; }
    if (!String(a.status || '').startsWith('待验证')) badBlocked.push(`${k}: 状态被改为 ${String(a.status).slice(0, 24)}`);
    const c = cls.find((x) => x.key === k);
    if (!c || c.cls !== '集成阻塞') badBlocked.push(`${k}: 分类=${c ? c.cls : '缺失'}`);
  }
  ok(`C/BH 集成阻塞 ${BLOCKED_KEYS.length} 项（${BLOCKED_KEYS.join('/')}）保持「待验证」且分类=集成阻塞`, badBlocked.length === 0, JSON.stringify(badBlocked));

  // 6) 全库已验证引用 run 真实性（无无据回填）
  const fakeRefs = [];
  const verifiedWithRun = acceptance.filter((a) => /^已验证/.test(String(a.status || '')) && runIdsIn(a.status).length > 0);
  for (const a of verifiedWithRun) {
    for (const rid of runIdsIn(a.status)) {
      const r = runBy[rid];
      if (!r) fakeRefs.push(`${a.key}: run ${rid} 不存在`);
      else if (r.status !== 'passed') fakeRefs.push(`${a.key}: run ${rid} status=${r.status}`);
    }
  }
  ok(`全库 ${verifiedWithRun.length} 条「已验证（…run_…）」引用的 run 全部真实存在且 status=passed（无无据回填）`,
    fakeRefs.length === 0, JSON.stringify(fakeRefs.slice(0, 8)));

  // 7) 复算 R1~R8：CE 门禁核验器 --emit 实时快照（只读）；并发会话在途改动可能造成快照与再次拉取不同步，最多重试 4 次对齐
  let gate = null; let accAfter = null; let pendingAfter = []; let pendingKeys = new Set(); let gateR3 = []; let gateR3By = {}; let aligned = false;
  for (let attempt = 0; attempt < 4 && !aligned; attempt++) {
    gate = gateEmit();
    accAfter = await getJson(`/acceptance?project_id=${PID}`);
    pendingAfter = accAfter.filter((a) => /^待验证/.test(String(a.status || '')));
    pendingKeys = new Set(pendingAfter.map((a) => a.key));
    gateR3 = gate.blockers.filter((x) => x.rule === 'R3');
    gateR3By = Object.fromEntries(gateR3.map((x) => [x.id, x]));
    aligned = gateR3.length === pendingKeys.size && gateR3.every((x) => pendingKeys.has(x.id)) && [...pendingKeys].every((k) => gateR3By[k]);
    if (!aligned) await sleep(800);
  }
  const gateTime = gate.generated_at;
  const after = {
    blocking: gate.verdict.blocking, by_level: gate.verdict.by_level, warnings: gate.verdict.warnings,
    rules: Object.fromEntries(gate.rules.map((r) => [r.id, r.blocking])),
    warningsByRule: Object.fromEntries(gate.rules.map((r) => [r.id, r.warnings])),
  };
  console.log(`\n  · R1~R8 复算（CE 门禁核验器 --emit，generated_at=${gateTime}；口径与 delivery_gate.test.mjs 一致）`);
  console.log('      规则    回填前 → 当前   变化   说明（本会话直接贡献）');
  const notes = { R1: 'AB-PLAN-122 通过并收口后脱离 no_test_record', R2: 'AB-074 置 fixed 后脱离', R3: '12 条证据补链 → 已验证（另有 A228 自身回填）', R4: '本次新脚本已登记并关联 → 不新增未登记', R5: '归档留痕', R6: '托管块版本一致', R7: '交接/报告死链（他人范围）', R8: 'fix_info 提交哈希（本 Bug 置 fixed 前先提交）' };
  for (const id of ['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8']) {
    const before = BASELINE.rules[id]; const now = after.rules[id]; const d = now - before;
    console.log(`      ${id}      ${String(before).padStart(3)} → ${String(now).padStart(3)}    ${(d === 0 ? '0' : (d > 0 ? '+' + d : String(d))).padStart(4)}   ${notes[id]}`);
  }
  const closedFromBaseline = BASELINE.pending.filter((k) => !pendingKeys.has(k));
  const newPending = [...pendingKeys].filter((k) => !BASELINE.pending.includes(k));
  console.log(`      合计    ${String(BASELINE.blocking).padStart(3)} → ${String(after.blocking).padStart(3)}    ${String(after.blocking - BASELINE.blocking).padStart(4)}   P0=${after.by_level.P0}/P1=${after.by_level.P1}/P2=${after.by_level.P2}，告警 ${BASELINE.warnings}→${after.warnings}`);
  console.log(`      待验证  ${String(BASELINE.pending.length).padStart(3)} → ${String(pendingKeys.size).padStart(3)}    ${String(pendingKeys.size - BASELINE.pending.length).padStart(4)}   基线中已关闭 ${closedFromBaseline.length} 条；并发会话新增 ${newPending.length} 条（${newPending.join(',') || '无'}）`);

  ok('八类规则（R1~R8）复算齐备，verdict 与阻断清单一致',
    gate.schema === 'delivery-gate/1' && gate.rules.length === 8 && gate.rules.map((r) => r.id).join(',') === 'R1,R2,R3,R4,R5,R6,R7,R8'
    && gate.verdict.blocking === gate.blockers.length && gate.verdict.ready === (gate.blockers.length === 0));
  ok('R3 口径一致：门禁 R3 阻断集合 = 当前待验证验收集合（逐键相等，已对齐' + (aligned ? '' : '失败') + '）',
    aligned, `gateR3=${gateR3.length} pending=${pendingKeys.size} 差集=${[...pendingKeys].filter((k) => !gateR3By[k]).join(',')}`);

  // 8) 与回填前基线对比（真实前后）
  ok(`回填前基线 ${BASELINE.at} 的 ${BASELINE.pending.length} 条待验证中已关闭 ${closedFromBaseline.length} 条（含本会话回填 ${BACKFILLED.length} 条），并发新增 ${newPending.length} 条`,
    closedFromBaseline.length >= BACKFILLED.length && BACKFILLED.every((x) => closedFromBaseline.includes(x.key)),
    `closed=${closedFromBaseline.length} new=${newPending.length}（${newPending.join(',')}）`);
  ok('12 条证据补链项均不在门禁 R3 阻断清单中',
    BACKFILLED.every((x) => !gateR3By[x.key]), BACKFILLED.filter((x) => gateR3By[x.key]).map((x) => x.key).join(','));
  ok('9 条 C/BH 集成阻塞项仍在门禁 R3 阻断清单且为 P0 c_integration_blocked',
    BLOCKED_KEYS.every((k) => gateR3By[k] && gateR3By[k].level === 'P0' && gateR3By[k].kind === 'c_integration_blocked'),
    JSON.stringify(BLOCKED_KEYS.filter((k) => !(gateR3By[k] && gateR3By[k].level === 'P0' && gateR3By[k].kind === 'c_integration_blocked')).map((k) => [k, gateR3By[k] && gateR3By[k].level, gateR3By[k] && gateR3By[k].kind])));
  ok('R3 阻断数=待验证验收数（逐条待验证均有且仅有一条 R3 阻断）',
    after.rules.R3 === pendingKeys.size, `R3=${after.rules.R3} pending=${pendingKeys.size}`);
  // 本会话直接贡献校验：AB-PLAN-122 不在 R1 阻断；AB-074 不在 R2 阻断；本脚本不在 R4 阻断
  const r1b = gate.blockers.filter((x) => x.rule === 'R1').map((x) => x.id);
  const r2b = gate.blockers.filter((x) => x.rule === 'R2').map((x) => x.id);
  const r4b = gate.blockers.filter((x) => x.rule === 'R4').map((x) => x.id);
  // 本脚本经 dev-board 运行时，当前 run 为 running，门禁 R1 按设计将本计划视为无记录（in-flight），故仅在无在途自执行 run 时才要求 AB-PLAN-122 不在 R1 阻断
  const selfScript = mineScripts.find((s) => String(s.command || '').includes('acceptance_gap_audit.test.mjs'));
  const selfExecuting = !!(selfScript && mineRuns.some((r) => r.plan_id === PLAN_ID && r.script_id === selfScript.id && r.status === 'running'));
  ok('本会话收口项不再构成阻断：R1 不含 AB-PLAN-122（自执行在途 run 除外）；R2 不含 AB-074；R4 不含 acceptance_gap_audit.test.mjs',
    (!r1b.includes('AB-PLAN-122') || selfExecuting) && !r2b.includes('AB-074') && !r4b.includes('acceptance_gap_audit.test.mjs'),
    JSON.stringify({ r1_122: r1b.includes('AB-PLAN-122'), selfExecuting, r2_074: r2b.includes('AB-074'), r4_self: r4b.includes('acceptance_gap_audit.test.mjs'), r1b, r2b, r4b }));

  // 9) 自身验收 A228（若已回填则校验证据链；未回填时由本计划收口流程回填）
  {
    const a = accBy['A228'];
    const st = String((a && a.status) || '');
    if (st.startsWith('已验证')) {
      const ids = runIdsIn(st);
      const bad = [];
      if (!ids.length) bad.push('未含 run id');
      for (const rid of ids) { const r = runBy[rid]; if (!r || r.status !== 'passed' || r.plan_id !== PLAN_ID) bad.push(`run ${rid} 非本计划 passed`); }
      for (const f of SELF_ACCEPTANCE.files) if (!fs.existsSync(path.join(ROOT, f))) bad.push(`证据不存在 ${f}`);
      ok('A228（本会话自身验收）已回填且引用 run 真实 passed + 证据路径存在', bad.length === 0, JSON.stringify(bad));
    } else {
      ok('A228（本会话自身验收）尚未回填（待本计划 run passed 后经 REST 回填）', st.startsWith('待验证') || st === '', `status=${st.slice(0, 30)}`);
    }
  }

  // 10) 脚本自身已登记并关联 AB-PLAN-122；交付文档存在
  const mine = mineScripts.find((s) => String(s.command || '').includes('acceptance_gap_audit.test.mjs'));
  ok('脚本自身已登记 dev-board 脚本注册表并关联 AB-PLAN-122（link source_type=plan）',
    !!mine && mineLinks.some((l) => l.script_id === mine.id && l.source_type === 'plan' && l.source_id === PLAN_ID),
    mine ? `script=${mine.id}` : '未登记');
  ok('交付报告与交接文档已落盘（reports/ 与 docs/）',
    fs.existsSync(REPORT) && fs.existsSync(HANDOFF));

  // 11) 纯函数样本断言
  try { fixtureTests(); ok('样本断言（TC-122-01：三分类样本 6 例：可补证/集成阻塞/失败/无记录/缺提交/人工证据）', true); }
  catch (e) { ok('样本断言（TC-122-01：三分类样本 6 例）', false, e.message); }

  console.log(`\n  [DB] 三分类：待验证 ${cls.length} = 可补证 ${ready.length} / 集成阻塞 ${blocked.length} / 证据缺失 ${missing.length}`);
  if (missing.length) console.log(`      证据缺失：${missing.map((x) => `${x.key}(${x.kind})`).join(' ')}`);
  if (blocked.length) console.log(`      集成阻塞：${blocked.map((x) => x.key).join(' ')}`);
  console.log(`  [DB] 门禁：阻断 ${BASELINE.blocking} → ${after.blocking}（P0=${after.by_level.P0}/P1=${after.by_level.P1}/P2=${after.by_level.P2}），R3 ${BASELINE.rules.R3} → ${after.rules.R3}`);
  console.log(`\n[DB] 结果：通过 ${pass} / 失败 ${fail}`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('FATAL', (e && e.stack) || e);
  process.exit(1);
});
