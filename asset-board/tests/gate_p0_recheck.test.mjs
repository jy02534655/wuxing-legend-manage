// gate_p0_recheck.test.mjs — 会话 CJ（AB-PLAN-104 / AB-REQ-108 / A210）
// 校验采集到的 P0 计划（AB-PLAN-29 / AB-PLAN-68）最近 test_run 状态与报告一致、
// 验收状态与证据（run_id / change_log / Bug）一一对应。
// 用法：node asset-board/tests/gate_p0_recheck.test.mjs（端口 5212 预留，只读 dev-board REST + 报告/台账）
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const PORT = Number(process.env.CJ_PORT || 5212);
const BASE = (process.env.DEV_BOARD_API || process.env.DEVBOARD_BASE || 'http://127.0.0.1:5180/api').replace(/\/+$/, '');
const PROJECT = 'proj_e0d471e8-1093-4c53-b16d-c9a47feca098';
const PLAN104 = 'plan_013ec630-6659-424f-a6dc-237a3e6ad14c';
const REPORT = path.join(ROOT, 'reports', 'P0硬闸复跑-2026-12-30.md');
const HANDOFF = path.join(ROOT, 'docs', '交接-P2-CJ到C.md');
const LEDGER = path.join(ROOT, 'docs', '验收清单.md');

const P0 = [
  {
    code: 'AB-PLAN-29',
    plan_id: 'plan_04e85d60-e322-41b9-aeae-8bf3601a6edc',
    script_id: 'script_1d4e908c-a369-4a70-ae5f-2f9cb9b0cfbf',
    acceptance: 'A135',
    bug_id: 'bug_2e038a9b-cad1-4fa9-acb9-7f86982d6138',
    report_run: 'run_51f490d0-f308-49d0-b0d2-325fc8bfbb7f',
    report_status: 'passed',
    report_exit: 0,
    cj_runs: [
      { id: 'run_e2e28dfd-ccb0-4b45-8a5a-fac63f12132e', status: 'failed', exit: 1 },
      { id: 'run_51f490d0-f308-49d0-b0d2-325fc8bfbb7f', status: 'passed', exit: 0 },
    ],
    wait_text: '126.691s',
  },
  {
    code: 'AB-PLAN-68',
    plan_id: 'plan_4c32476a-64ea-4049-bf64-29ba1c7b99a0',
    script_id: 'script_02c2ed8e-6093-4e88-8400-e42b6087851b',
    acceptance: 'A174',
    bug_id: 'bug_fd36d9b0-c9d8-499f-84de-b0112f97e5e4',
    report_run: 'run_f378cf77-b05d-4ad1-818d-7032a542632d',
    report_status: 'failed',
    report_exit: 1,
    cj_runs: [
      { id: 'run_f378cf77-b05d-4ad1-818d-7032a542632d', status: 'failed', exit: 1 },
    ],
    wait_text: '39.224s',
  },
];

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const get = async (p) => {
  const r = await fetch(BASE + p, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`GET ${p} -> HTTP ${r.status}`);
  return (await r.json()).data;
};
const portFree = () => new Promise((resolve) => {
  const s = net.createServer();
  s.once('error', () => resolve(false));
  s.once('listening', () => s.close(() => resolve(true)));
  s.listen(PORT, '127.0.0.1');
});

async function main() {
  console.log(`[CJ] gate_p0_recheck — 端口 ${PORT} 预留（不启服务，只读 dev-board REST）`);
  ok(`端口 ${PORT} 空闲且与其它会话不冲突`, await portFree());
  for (const f of [REPORT, HANDOFF, LEDGER]) {
    ok(`${path.relative(ROOT, f)} 存在`, fs.existsSync(f));
  }
  const report = fs.readFileSync(REPORT, 'utf8');
  const handoff = fs.readFileSync(HANDOFF, 'utf8');
  const ledger = fs.readFileSync(LEDGER, 'utf8');

  const [plans, runs, scripts, links, bugs] = await Promise.all([
    get('/plans?limit=500'),
    get('/test-runs?limit=500'),
    get('/scripts?limit=500'),
    get('/links?limit=500'),
    get('/bugs?limit=500'),
  ]);
  const plan104 = plans.find((x) => x.id === PLAN104);
  ok('AB-PLAN-104 计划存在且已开工（in_progress/done）', !!plan104 && ['in_progress', 'done'].includes(plan104.status), plan104 && plan104.status);

  const byPlan = (pid) => runs.filter((x) => x.plan_id === pid).sort((a, b) => String(b.started_at).localeCompare(String(a.started_at)));
  const ledgerRow = (key) => ledger.split('\n').find((l) => l.startsWith(`| ${key} |`)) || '';

  console.log('\n[CJ1] P0 计划最近 test_run 状态与报告一致');
  for (const p of P0) {
    const list = byPlan(p.plan_id);
    const latest = list[0];
    const captured = runs.find((x) => x.id === p.report_run);
    console.log(`  · ${p.code} 最新=${latest && latest.id} (${latest && latest.status})；报告采集=${p.report_run} (${p.report_status})`);

    ok(`${p.code} 报告采集 run_id 在 dev-board 中存在`, !!captured);
    ok(`${p.code} 报告采集 run_id 状态/退出码与报告一致`, !!captured && captured.status === p.report_status && captured.exit_code === p.report_exit,
      captured && `${captured.status}/${captured.exit_code}`);
    for (const c of p.cj_runs) {
      const r = runs.find((x) => x.id === c.id);
      ok(`${p.code} CJ 复跑 ${c.id} 状态真实为 ${c.status}`, !!r && r.status === c.status && r.exit_code === c.exit,
        r && `${r.status}/${r.exit_code}`);
      ok(`${p.code} 报告如实列出 ${c.id}`, report.includes(c.id));
      ok(`${p.code} dev-board summary 与 status 不矛盾（未手工改 test_run.status）`, !!r && (
        (r.status === 'passed' && r.exit_code === 0 && /"status":"passed"/.test(String(r.summary || '')) && /执行成功/.test(String(r.summary || ''))) ||
        (r.status === 'failed' && r.exit_code === 1 && /"status":"failed"/.test(String(r.summary || '')) && /执行失败/.test(String(r.summary || '')))
      ));
    }
    // 报告采集时点之后若其他会话触发了更新 run，报告仍保留历史快照口径；否则最新必须与报告一致
    const snapshotEnd = Date.parse('2026-12-30T14:00:00.000Z');
    const latestAfterSnapshot = latest && Date.parse(latest.started_at) > snapshotEnd;
    ok(`${p.code} 最近 test_run 与报告一致（或为报告后新触发的较新记录）`,
      !!latest && (latest.id === p.report_run || latestAfterSnapshot) &&
      (latest.id !== p.report_run || latest.status === p.report_status),
      latest && `${latest.id}/${latest.status}`);
    if (latestAfterSnapshot) console.log(`    ⓘ ${p.code} 存在报告后新 run ${latest.id}=${latest.status}，报告保留采集时点快照，不冒充最新`);
    ok(`${p.code} 排队等待时长在报告中如实记录（${p.wait_text}）`, report.includes(p.wait_text));
    ok(`${p.code} 注册脚本与计划匹配`, !!scripts.find((x) => x.id === p.script_id) && !!p.cj_runs.every((c) => runs.find((x) => x.id === c.id && x.script_id === p.script_id)));
  }

  console.log('\n[CJ2] 验收状态与证据 / change_log / Bug 一一对应');
  for (const p of P0) {
    const [acc, changes] = await Promise.all([
      get(`/acceptance/${p.acceptance}`),
      get(`/acceptance/${p.acceptance}/changes?project_id=${PROJECT}&entity=acceptance&entity_key=${p.acceptance}`),
    ]);
    const bug = bugs.find((x) => x.id === p.bug_id);
    const row = ledgerRow(p.acceptance);
    const hasChange = Array.isArray(changes) && changes.some((c) => (c.changes || []).some((ch) => ch.field === 'status' && String(ch.new).includes(p.report_run)));
    ok(`${p.acceptance} 状态含对应 run_id 且报告/台账一致`,
      String(acc.status).includes(p.report_run) && report.includes(String(acc.status)) && row.includes(String(acc.status)),
      `REST=${acc.status}`);
    ok(`${p.acceptance} 字段级 change_log 含 run_id 回填`, hasChange);
    ok(`${p.acceptance} 关联 Bug ${p.bug_id} 存在且为 open / 关联正确计划`,
      !!bug && bug.status === 'open' && bug.plan_id === p.plan_id, bug && `${bug.status}/${bug.plan_id}`);
    ok(`${p.acceptance} 报告与交接均列出 Bug ${p.bug_id}`, report.includes(p.bug_id) && handoff.includes(p.bug_id));
  }
  const a135 = await get('/acceptance/A135');
  const a174 = await get('/acceptance/A174');
  const latest29 = byPlan(P0[0].plan_id)[0];
  const latest68 = byPlan(P0[1].plan_id)[0];
  ok('A135 已验证口径仅在 AB-PLAN-29 最近 test_run passed 时成立',
    String(a135.status).startsWith('已验证') && latest29 && latest29.status === 'passed');
  ok('A174 仍为待验证且未伪造已验证，与 AB-PLAN-68 最近 failed 一致',
    String(a174.status).startsWith('待验证') && !String(a174.status).includes('已验证') && latest68 && latest68.status === 'failed');
  ok('报告明确区分三类根因（运行环境/断言过期/C 集成未完成）',
    /运行环境\/Node/.test(report) && /断言过期/.test(report) && /C 集成未完成/.test(report));
  ok('报告声明未改 C 独占 run_all.mjs 且未手工改 test_run.status',
    /未改 C 独占/.test(report) && /未手工改/.test(report));

  console.log('\n[CJ3] 脚本入库与关联（若已经 REST 登记则校验）');
  const self = scripts.find((x) => x.command && x.command.includes('gate_p0_recheck.test.mjs'));
  if (self) {
    ok('gate_p0_recheck.test.mjs 已登记 dev-board 脚本表', true);
    ok('gate_p0_recheck.test.mjs 经 /api/links 关联 AB-PLAN-104',
      links.some((l) => l.script_id === self.id && l.source_type === 'plan' && l.source_id === PLAN104));
  } else {
    console.log('  ⓘ 尚未登记（独立运行阶段允许；登记后本项自动转为硬校验）');
  }

  console.log(`\ngate_p0_recheck.test.mjs: 通过 ${pass} / 失败 ${fail}`);
  process.exitCode = fail ? 1 : 0;
}

main().catch((e) => {
  console.error('[CJ] 校验异常：', e);
  process.exitCode = 1;
});
