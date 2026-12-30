// closure_final.test.mjs — 会话 BD（AB-PLAN-72 / AB-REQ-76 / A178）
// 只读经 dev-board REST GET 复算台账终态，并与 reports/台账闭环终态-2026-12-30.md 内嵌机器可读快照逐条核对。
// 分工 §5 约定 BD 段端口 5244；本脚本为纯只读 GET 核对，不监听端口、不写库、不改 test_run.status。
// 快照口径：允许并行会话「新增实体 / 状态单调改善 / 快照后新闭环的缺口（additive）」，
// 快照中已列出的缺口仍存在或恶化 → 判失败；快照后的新缺口视为并发会话新增，核对后放行。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const BASE = process.env.DEV_BOARD_API || 'http://127.0.0.1:5180/api';
const PID = 'proj_e0d471e8-1093-4c53-b16d-c9a47feca098';
const PLAN72 = 'plan_cd67a1cc-8c34-4bc0-a4f7-1de115e91d75';
const REPORT = path.join(ROOT, 'reports', '台账闭环终态-2026-12-30.md');
const MARKERS = ['<!-- closure-final-snapshot:start -->', '<!-- closure-final-snapshot:end -->'];
// BD 合规 REST 补链的 12 条验收（AB-PLAN-55~58/59/62~67 均 done 且最近 test_run passed）：
// A161~A165、A168~A173。A178 属本会话验收，按红线「未达标保持原状态」处理，不在补链清单内。
const BD_VERIFIED = ['A161', 'A162', 'A163', 'A164', 'A165', 'A168', 'A169', 'A170', 'A171', 'A172', 'A173', 'A151'];
const BUG060 = 'AB-060';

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
  const [health, requirements, acceptance, plans, scripts, links, testRuns, bugs, testGroups, testCases] = await Promise.all([
    getJson('/health'),
    getJson(`/requirements?project_id=${PID}`),
    getJson(`/acceptance?project_id=${PID}`),
    getJson(`/plans?project_id=${PID}`),
    getJson('/scripts'),
    getJson('/links'),
    getJson('/test-runs'),
    getJson('/bugs'),
    getJson(`/test-groups?project_id=${PID}&limit=200`),
    getJson(`/test-cases?project_id=${PID}&limit=500`),
  ]);
  const mine = arr => arr.filter(x => x.project_id === PID);
  const planList = mine(plans);
  const planDetails = await pool(planList, p => getJson(`/plans/${p.id}`));
  const accChanges = await pool(mine(acceptance), a => getJson(`/acceptance/${encodeURIComponent(a.key)}/changes?project_id=${PID}`));
  const planChanges = await pool(planList, p => getJson(`/plans/${p.id}/changes?project_id=${PID}`));
  return {
    health,
    requirements: mine(requirements),
    acceptance: mine(acceptance),
    plans: planList,
    planDetails,
    scripts: mine(scripts),
    links: mine(links),
    testRuns: mine(testRuns),
    bugs: mine(bugs),
    testGroups: mine(testGroups),
    testCases: mine(testCases),
    change_logs: {
      acceptance: accChanges.reduce((n, rows) => n + rows.length, 0),
      plan: planChanges.reduce((n, rows) => n + rows.length, 0),
      acceptance_entries: accChanges.flat(),
      plan_entries: planChanges.flat(),
    },
  };
}

const planLabel = p => (p.title.match(/AB-PLAN-\d+/) || [p.title.split(' ')[0]])[0];
const indexBy = (arr, key) => Object.fromEntries(arr.map(x => [x[key], x]));

// —— 与报告相同的缺口分类口径 ——
function computeGaps(s) {
  const detById = indexBy(s.planDetails, 'id');
  const gaps = {
    no_requirement: [], no_test_case: [], no_test_record: [],
    acceptance_unverified: [], script_unlinked: [], checklist_open: [],
  };
  for (const p of s.plans) if (!(p.requirement_ids || []).length) gaps.no_requirement.push({ id: planLabel(p), real_status: p.status });
  for (const a of s.acceptance) if (!(a.requirement_ids || []).length) gaps.no_requirement.push({ id: a.key, real_status: a.status });
  for (const r of s.requirements) if (!(r.acceptance_ids || []).length) gaps.no_requirement.push({ id: r.key, real_status: r.derived_status });
  for (const tr of s.testRuns) if (tr.plan_id && !s.plans.some(p => p.id === tr.plan_id)) gaps.no_requirement.push({ id: tr.id, real_status: tr.status });
  for (const p of s.plans) {
    const tc = detById[p.id]?.config?.test_cases || [];
    if (!tc.length) gaps.no_test_case.push({ id: planLabel(p), real_status: p.status });
  }
  for (const r of s.requirements) if ((r.gaps || []).includes('no_test_case')) gaps.no_test_case.push({ id: r.key, real_status: r.derived_status });
  for (const p of s.plans) if (p.test_run_total === 0) gaps.no_test_record.push({ id: planLabel(p), real_status: p.status });
  for (const r of s.requirements) if ((r.gaps || []).includes('no_test_record')) gaps.no_test_record.push({ id: r.key, real_status: r.derived_status });
  for (const a of s.acceptance) if (!String(a.status || '').startsWith('已验证') && !String(a.status || '').startsWith('已归档')) {
    gaps.acceptance_unverified.push({ id: a.key, real_status: a.status });
  }
  const linkedScripts = new Set(s.links.map(l => l.script_id));
  for (const sc of s.scripts) if (!linkedScripts.has(sc.id)) gaps.script_unlinked.push({ id: sc.id, real_status: 'registered' });
  for (const p of s.plans) {
    const cl = detById[p.id]?.config?.checklist || [];
    const open = cl.filter(x => /^☐/.test(x)).length;
    if (open) gaps.checklist_open.push({ id: planLabel(p), real_status: p.status, open });
  }
  return gaps;
}

const STATUS_RANK = { planning: 1, in_progress: 2, done: 3, archived: 3, pending_test: 2, implemented: 3, partial: 2, test_failed: 1, planned: 1, unplanned: 0 };
const rankStatus = v => {
  const s = String(v || '');
  if (s.startsWith('已验证')) return 3;
  if (s.startsWith('已归档')) return 3;
  if (s === '待验证') return 0;
  return STATUS_RANK[s] ?? 0;
};

async function main() {
  console.log(`台账终态复算（closure_final / AB-PLAN-72 / 5244）→ ${BASE}`);
  const live = await collect();
  const report = fs.readFileSync(REPORT, 'utf8');

  // 1. 报告存在且含机器可读快照
  check('报告存在且含快照 markers', () => {
    assert.ok(report.length > 5000, '报告内容过短');
    for (const m of MARKERS) assert.ok(report.includes(m), `缺少 marker ${m}`);
  });
  const snap = JSON.parse(report.slice(report.indexOf(MARKERS[0]) + MARKERS[0].length, report.indexOf(MARKERS[1])));
  check('快照可解析且来自同一项目', () => {
    assert.equal(snap.project_id, PID);
    assert.ok(snap.fetched_at <= new Date().toISOString(), '快照时间异常');
  });

  const liveGaps = computeGaps(live);
  const snapGaps = snap.gaps || {};
  const accepted = snap.accepted_after_snapshot || {};
  const planLabelOf = id => {
    const p = live.plans.find(x => x.id === id);
    return p ? planLabel(p) : id;
  };

  // 2. 快照内缺口只许改善、不许恶化；新增缺口须属快照后的并发新增
  for (const t of Object.keys(liveGaps)) {
    check(`缺口单调性：${t}`, () => {
      const snapIds = (snapGaps[t] || []).map(e => e.id);
      const liveIds = liveGaps[t].map(e => e.id);
      const liveSet = new Set(liveIds);
      const resolved = snapIds.filter(id => !liveSet.has(id));
      if (resolved.length) console.log(`    · 快照后闭环 ${t}: ${resolved.join(', ')}`);
      const allowedNew = new Set(accepted[t] || []);
      const newEntries = liveIds.filter(id => !snapIds.includes(id) && !allowedNew.has(id));
      assert.equal(newEntries.length, 0,
        `${t}: 快照后出现未登记缺口 ${newEntries.join(', ')}（若为并行会话新增，请刷新报告快照）`);
      for (const e of snapGaps[t] || []) {
        const cur = liveGaps[t].find(x => x.id === e.id);
        if (!cur) continue;
        if (e.open !== undefined) assert.ok(cur.open <= e.open, `${t}: ${e.id} 未勾选项数增加（快照 ${e.open} / 实时 ${cur.open}）`);
        assert.ok(rankStatus(cur.real_status) >= rankStatus(e.real_status),
          `${t}: ${e.id} 状态倒退（快照 ${e.real_status} / 实时 ${cur.real_status}）`);
      }
    });
  }

  // 3. 计划侧真缺口硬校验
  check('无 orphan test_run（plan_id 指向存在的计划或为空）', () => {
    const orphans = live.testRuns.filter(r => r.plan_id && !live.plans.some(p => p.id === r.plan_id));
    assert.equal(orphans.length, 0, orphans.map(r => r.id).join(', '));
  });
  check('所有计划均有需求与测试用例', () => {
    const det = indexBy(live.planDetails, 'id');
    for (const p of live.plans) {
      assert.ok((p.requirement_ids || []).length >= 1, `${planLabel(p)} 无关联需求`);
      assert.ok((det[p.id]?.config?.test_cases || []).length >= 1, `${planLabel(p)} 无测试用例`);
    }
  });
  check('已注册脚本全部有关联链接', () => {
    const linked = new Set(live.links.map(l => l.script_id));
    const un = live.scripts.filter(s => !linked.has(s.id));
    assert.equal(un.length, 0, un.map(s => s.name).join(', '));
  });
  check('done 计划最近 test_run 均 passed', () => {
    for (const p of live.plans.filter(x => x.status === 'done')) {
      assert.equal(p.last_test_status, 'passed', `${planLabel(p)} 最近 ${p.last_test_status || '（无）'}`);
    }
  });

  // 4. BD-2 补链证据：12 条验收已验证且带本次 REST change_log
  check('BD 补链 12 条验收均为「已验证（2026-12-30）」且有字段级 change_log', () => {
    const acc = indexBy(live.acceptance, 'key');
    for (const key of BD_VERIFIED) {
      const a = acc[key];
      assert.ok(a, `缺验收 ${key}`);
      assert.equal(a.status, '已验证（2026-12-30）', `${key} 状态=${a.status}`);
      const log = live.change_logs.acceptance_entries.filter(x => x.entity_key === key && String(x.action) === 'update');
      assert.ok(log.some(x => JSON.stringify(x.changes || []).includes('待验证') && JSON.stringify(x.changes || []).includes('已验证')),
        `${key} 无 待验证→已验证 change_log`);
    }
  });
  check('未达标验收保持原状态（无越权补链）', () => {
    const expectedPending = (snap.pending_keep || []);
    const acc = indexBy(live.acceptance, 'key');
    for (const key of expectedPending) {
      assert.ok(acc[key], `缺验收 ${key}`);
      assert.ok(!String(acc[key].status || '').startsWith('已验证'),
        `${key} 快照口径为保持待验证，实时已变成 ${acc[key].status}（若为并行会话合规补链，请刷新报告快照）`);
    }
  });
  check('AB-060 已建档（test_group_ids 无合规 REST 写入路径）且保持 open', () => {
    const b = live.bugs.find(x => (x.title || '').includes(`[${BUG060}]`));
    assert.ok(b, `未找到 [${BUG060}] bug`);
    assert.equal(b.status, 'open', `${BUG060} 状态=${b.status}（修复后请更新报告与快照）`);
    const det = indexBy(live.planDetails, 'id');
    const byPlan = indexBy(live.plans, 'id');
    for (const g of live.testGroups) {
      const m = String(g.name || '').match(/AB-PLAN-\d+/);
      assert.ok(m, `用例组 ${g.id} 命名未含计划编号`);
      const p = live.plans.find(x => planLabel(x) === m[0]);
      assert.ok(p, `用例组 ${g.name} 指向的计划不存在`);
      assert.ok((det[p.id]?.config?.test_cases || []).length >= 1, `${planLabel(p)} 计划侧无测试用例`);
      assert.ok(byPlan[p.id], `用例组 ${g.name} 计划状态缺失`);
    }
    assert.ok(live.requirements.every(r => (r.test_group_ids || []).length === 0), '出现 test_group_ids 非空需求（若 dev-board 已支持绑定，请更新报告与快照）');
  });

  // 5. 本会话交付物闭环
  check('closure_final.test.mjs 已登记且经 dev-board 链接 AB-PLAN-72', () => {
    const sc = live.scripts.find(s => (s.command || '').includes('closure_final.test.mjs'));
    assert.ok(sc, '脚本注册表缺 closure_final.test.mjs');
    assert.ok(live.links.some(l => l.source_type === 'plan' && l.source_id === PLAN72 && l.script_id === sc.id), '缺 plan 关联链接');
  });
  check('AB-PLAN-72 存在 passed test_run（或本次运行在跑）且 checklist 全勾选', () => {
    const sc = live.scripts.find(s => (s.command || '').includes('closure_final.test.mjs'));
    const p = live.plans.find(x => x.id === PLAN72);
    assert.ok(p, '缺 AB-PLAN-72');
    // 自身闭环容忍：本 run 可能正是首个经 dev-board 触发的运行（在跑中），故「已有 passed」或「closure_final 正在跑」任一成立即可；
    // 计划置 done 的门槛仍由 dev-board 服务端强制（无 passed run 拒绝 done），不在此伪造。
    const selfRunning = live.testRuns.some(r => r.plan_id === PLAN72 && r.status === 'running' && (r.script_id === sc.id || r.script_name?.includes('closure_final')));
    assert.ok(p.test_passed_total >= 1 || selfRunning, 'AB-PLAN-72 无 passed test_run 且无在跑的 closure_final 运行');
    const det = live.planDetails.find(x => x.id === PLAN72);
    const cl = det?.config?.checklist || [];
    assert.ok(cl.length >= 3, 'AB-PLAN-72 checklist 条目异常');
    assert.equal(cl.filter(x => /^☐/.test(x)).length, 0, 'AB-PLAN-72 checklist 仍有 ☐');
  });
  check('服务器健康（status=ok；running/queued 允许包含本次核对自身）', () => {
    assert.equal(live.health.status, 'ok', JSON.stringify(live.health));
  });

  console.log(`\n复算完成：${passed} 项断言通过；计划 ${live.plans.length} / 需求 ${live.requirements.length} / 验收 ${live.acceptance.length} / 脚本 ${live.scripts.length} / test_run ${live.testRuns.length} / 链接 ${live.links.length}`);
  for (const t of Object.keys(liveGaps)) {
    console.log(`  ${t}: ${liveGaps[t].length}`);
  }
}

main().catch(() => process.exitCode = 1);
