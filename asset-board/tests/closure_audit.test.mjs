// closure_audit.test.mjs — 会话 AM（AB-PLAN-57 / A163）
// 只读经 dev-board REST GET 复算「需求 → 计划 → 测试用例 → 测试记录 / 验收 / 脚本 / checklist」闭环缺口，
// 并与 reports/闭环缺口-2026-12-30.md 内嵌的机器可读快照逐条核对。
// 与分工 §5 一致：AM 段端口 5261；本脚本为纯只读 GET 核对，不监听端口、不写库、不改 test_run.status。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const BASE = process.env.DEV_BOARD_API || 'http://127.0.0.1:5180/api';
const PID = 'proj_e0d471e8-1093-4c53-b16d-c9a47feca098';
const REPORT = path.join(ROOT, 'reports', '闭环缺口-2026-12-30.md');
const SNAPSHOT_MARKERS = ['<!-- closure-audit-snapshot:start -->', '<!-- closure-audit-snapshot:end -->'];
const GAP_TYPES = ['no_requirement', 'no_test_case', 'no_test_record', 'acceptance_unverified', 'script_unlinked', 'checklist_open'];
const AM3_RESOLVED = {
  no_test_record: ['AB-PLAN-57'],
  acceptance_unverified: ['A163'],
  checklist_open: ['AB-PLAN-57'],
};

let passed = 0;
const check = (name, fn) => {
  try { fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; throw e; }
};

async function getJson(p) {
  const r = await fetch(BASE + p);
  const body = await r.json();
  assert.equal(r.status, 200, `GET ${p} 返回 ${r.status}`);
  assert.equal(body.success, true, `GET ${p} success=false`);
  return body.data;
}

async function pool(items, fn, size = 8) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]); }
  }));
  return out;
}

async function collect() {
  const [health, requirements, acceptance, plans, scripts, links, testRuns, bugs] = await Promise.all([
    getJson('/health'),
    getJson(`/requirements?project_id=${PID}`),
    getJson(`/acceptance?project_id=${PID}`),
    getJson(`/plans?project_id=${PID}`),
    getJson('/scripts'),
    getJson('/links'),
    getJson('/test-runs'),
    getJson('/bugs'),
  ]);
  const mine = arr => arr.filter(x => x.project_id === PID);
  const planDetails = await pool(plans, p => getJson(`/plans/${p.id}`));
  const reqChanges = await pool(requirements, r => getJson(`/requirements/${encodeURIComponent(r.key)}/changes?project_id=${PID}`));
  const accChanges = await pool(acceptance, a => getJson(`/acceptance/${encodeURIComponent(a.key)}/changes?project_id=${PID}`));
  return {
    health,
    requirements: mine(requirements),
    acceptance: mine(acceptance),
    plans: mine(plans),
    planDetails,
    scripts: mine(scripts),
    links: mine(links),
    testRuns: mine(testRuns),
    bugs: mine(bugs),
    change_logs: {
      requirement: reqChanges.reduce((n, rows) => n + rows.length, 0),
      acceptance: accChanges.reduce((n, rows) => n + rows.length, 0),
    },
  };
}

const planLabel = p => (p.title.match(/AB-PLAN-\d+/) || [p.title.split(' ')[0]])[0];

function computeGaps(s) {
  const planById = Object.fromEntries(s.plans.map(p => [p.id, p]));
  const detById = Object.fromEntries(s.planDetails.map(p => [p.id, p]));
  const gaps = Object.fromEntries(GAP_TYPES.map(t => [t, []]));
  const add = (type, entry) => gaps[type].push(entry);

  // 1. no_requirement：计划无需求 / 验收无需求 / 需求无验收编号 / 孤儿 test_run
  for (const p of s.plans) if (!p.requirement_ids.length) add('no_requirement', { id: planLabel(p), uuid: p.id, real_status: p.status, kind: 'plan', class: '真缺口' });
  for (const a of s.acceptance) if (!a.requirement_ids.length) add('no_requirement', { id: a.key, real_status: a.status, kind: 'acceptance', class: '真缺口' });
  for (const r of s.requirements) if (!r.acceptance_ids.length) add('no_requirement', { id: r.key, real_status: r.derived_status, kind: 'requirement_no_acceptance', class: '真缺口' });
  for (const tr of s.testRuns) if (tr.plan_id && !planById[tr.plan_id]) add('no_requirement', { id: tr.id, real_status: tr.status, kind: 'orphan_test_run', class: '真缺口' });

  // 2. no_test_case：计划侧 config.test_cases（真缺口）与需求侧 test_group_ids（派生口径滞后）
  for (const p of s.plans) {
    const tc = detById[p.id]?.config?.test_cases || [];
    if (!tc.length) add('no_test_case', { id: planLabel(p), uuid: p.id, real_status: p.status, kind: 'plan_test_cases', class: '真缺口' });
  }
  for (const r of s.requirements) {
    if (r.gaps.includes('no_test_case')) add('no_test_case', { id: r.key, real_status: r.derived_status, kind: 'requirement_test_group_ids', class: '派生口径滞后' });
  }

  // 3. no_test_record：计划与需求两侧都没有测试记录
  for (const p of s.plans) if (p.test_run_total === 0) add('no_test_record', { id: planLabel(p), uuid: p.id, real_status: p.status, kind: 'plan', class: '真缺口' });
  for (const r of s.requirements) if (r.gaps.includes('no_test_record')) add('no_test_record', { id: r.key, real_status: r.derived_status, kind: 'requirement', class: '真缺口' });

  // 4. acceptance_unverified：状态非「已验证*」
  for (const a of s.acceptance) if (!String(a.status || '').startsWith('已验证')) add('acceptance_unverified', { id: a.key, real_status: a.status, kind: 'acceptance', class: '真缺口' });

  // 5. script_unlinked：脚本未关联，或计划有 passed test_run 引用的脚本却缺 verify 链接
  const linkedScriptIds = new Set(s.links.map(l => l.script_id));
  for (const sc of s.scripts) if (!linkedScriptIds.has(sc.id)) add('script_unlinked', { id: sc.id, real_status: 'registered', kind: 'script', class: '真缺口' });
  for (const p of s.plans) {
    const hasLink = s.links.some(l => l.source_type === 'plan' && l.source_id === p.id && l.script_id);
    const passedScripts = [...new Set(s.testRuns.filter(tr => tr.plan_id === p.id && tr.status === 'passed' && tr.script_id).map(tr => tr.script_id))];
    if (!hasLink && passedScripts.length) add('script_unlinked', { id: planLabel(p), uuid: p.id, real_status: p.status, kind: 'plan_passed_run_without_link', class: '真缺口', script_id: passedScripts[0] });
  }

  // 6. checklist_open：计划 checklist 仍有 ☐ 未勾选（done 为勾选滞后，未完成计划为真缺口）
  for (const p of s.plans) {
    const cl = detById[p.id]?.config?.checklist || [];
    const open = cl.filter(x => /^☐/.test(x));
    if (open.length) add('checklist_open', { id: planLabel(p), uuid: p.id, real_status: p.status, kind: 'plan', open: open.length, total: cl.length, class: p.status === 'done' ? '派生口径滞后（勾选未同步）' : '真缺口（计划未完成）' });
  }
  return gaps;
}

const STATUS_RANK = {
  planned: 0, unplanned: 0, in_progress: 1, partial: 1, pending_test: 2,
  implemented: 3, archived: 3, test_failed: -1, done: 2, registered: 0,
};
const rankStatus = (v) => {
  const s = String(v || '');
  if (s.startsWith('已验证')) return 3;
  if (s === '待验证') return 0;
  return STATUS_RANK[s] ?? 0;
};

function readReportSnapshot() {
  assert.ok(fs.existsSync(REPORT), `报告不存在：${REPORT}`);
  const text = fs.readFileSync(REPORT, 'utf8');
  const a = text.indexOf(SNAPSHOT_MARKERS[0]);
  const b = text.indexOf(SNAPSHOT_MARKERS[1]);
  assert.ok(a >= 0 && b > a, '报告缺少 closure-audit-snapshot 机器可读块');
  const json = text.slice(a + SNAPSHOT_MARKERS[0].length, b).trim()
    .replace(/^```json\s*/, '').replace(/\s*```$/, '').trim();
  return JSON.parse(json);
}

async function main() {
  console.log('=== closure_audit.test.mjs（AM / AB-PLAN-57，只读 REST GET 复算）===');
  const s = await collect();
  const live = computeGaps(s);
  const snap = readReportSnapshot();

  check('REST /health 无运行中门禁阻塞', () => {
    assert.equal(s.health.status, 'ok');
  });
  check('报告快照与当前台账基线一致（不低于快照，并发新增单列提示）', () => {
    const pairs = [
      ['requirements', s.requirements.length], ['acceptance', s.acceptance.length], ['plans', s.plans.length],
      ['scripts', s.scripts.length], ['test_runs', s.testRuns.length],
    ];
    for (const [k, n] of pairs) {
      assert.ok(n >= snap.counts[k], `${k} 低于快照：${n} < ${snap.counts[k]}`);
      if (n > snap.counts[k]) console.log(`    · 并发新增 ${k}: +${n - snap.counts[k]}（快照后由其他会话登记）`);
    }
    assert.ok(s.change_logs.requirement >= snap.counts.change_logs.requirement, '需求 change_log 低于快照');
    assert.ok(s.change_logs.acceptance >= snap.counts.change_logs.acceptance, '验收 change_log 低于快照');
  });
  check('需求先行 + 计划测试用例非空（no_requirement / plan no_test_case 真缺口为 0）', () => {
    assert.equal(live.no_requirement.length, 0);
    assert.equal(live.no_test_case.filter(x => x.kind === 'plan_test_cases').length, 0);
  });
  check('已登记脚本均已关联（script_unlinked 为 0）', () => {
    assert.equal(live.script_unlinked.length, 0);
  });
  check('已完成计划最近一次 test_run 均非失败/跳过', () => {
    const bad = s.plans.filter(p => p.status === 'done' && (p.last_test_status === 'failed' || p.last_test_status === 'skipped'));
    assert.equal(bad.length, 0, bad.map(p => p.title).join(', '));
  });
  check('AM-2 已凭 passed test_run 补链 24 条验收状态', () => {
    assert.equal(snap.am2.rest_calls, 28);
    assert.equal(snap.am2.acceptance_updated.length, 24);
    for (const k of snap.am2.acceptance_updated) {
      const a = s.acceptance.find(x => x.key === k);
      assert.ok(a && String(a.status).startsWith('已验证'), `${k} 未处于已验证状态`);
    }
  });

  for (const t of GAP_TYPES) {
    check(`缺口 ${t} 与报告快照逐条一致（允许 AM-3 自闭环与快照后并发新增/闭环）`, () => {
      const expected = snap.gaps[t] || [];
      const expectIds = new Set(expected.map(x => x.id));
      const liveIds = new Set(live[t].map(x => x.id));
      const allowed = new Set(AM3_RESOLVED[t] || []);
      const resolvedByOthers = [];
      for (const e of expected) {
        const cur = live[t].find(x => x.id === e.id);
        if (!cur) {
          if (allowed.has(e.id)) continue;
          assert.ok(!snap.am2.acceptance_updated.includes(e.id), `${t}: AM-2 已补链条目 ${e.id} 不应回退为缺口`);
          resolvedByOthers.push(e.id);
          continue;
        }
        const improvedClass = t === 'checklist_open' && e.class.startsWith('真缺口') && cur.class.includes('滞后') && rankStatus(cur.real_status) >= rankStatus(e.real_status);
        assert.ok(improvedClass || cur.class === e.class, `${t}: ${e.id} 分类不一致（报告 ${e.class} / 实时 ${cur.class}）`);
        assert.ok(rankStatus(cur.real_status) >= rankStatus(e.real_status), `${t}: ${e.id} 真实状态倒退（报告 ${e.real_status} / 实时 ${cur.real_status}）`);
        if (e.open !== undefined) assert.ok(cur.open <= e.open, `${t}: ${e.id} 未勾选项数增加（报告 ${e.open} / 实时 ${cur.open}）`);
      }
      const unexpected = [...liveIds].filter(id => !expectIds.has(id) && !allowed.has(id));
      assert.equal(unexpected.length, 0, `${t}: 快照后出现未登记缺口 ${unexpected.join(', ')}（若为并行会话新增，请刷新报告快照）`);
      if (resolvedByOthers.length) console.log(`    · 并发闭环 ${t}: ${resolvedByOthers.join(', ')}`);
    });
  }

  console.log(`\n复算完成：${passed} 项断言通过；需求 ${s.requirements.length} / 验收 ${s.acceptance.length} / 计划 ${s.plans.length} / 脚本 ${s.scripts.length} / test_run ${s.testRuns.length} / change_log ${s.change_logs.requirement + s.change_logs.acceptance}`);
  for (const t of GAP_TYPES) console.log(`  ${t}: ${live[t].length}（真缺口 ${live[t].filter(x => x.class.startsWith('真')).length} / 派生口径滞后 ${live[t].filter(x => x.class.includes('滞后')).length}）`);
}

main().catch(e => { console.error(e); process.exit(1); });
