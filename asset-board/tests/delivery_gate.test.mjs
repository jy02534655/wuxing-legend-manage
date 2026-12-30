// delivery_gate.test.mjs — 会话 CE（AB-PLAN-99 / AB-REQ-103 / A205）
// 交付终态自动化守门与跨仓合规核验器（只读）：
//   1) 经 dev-board REST(GET) 采集 plans / requirements / acceptance / bugs / scripts / links / test-runs / change_log / constraints-status；
//   2) 只读扫描工作区 AGENTS.md 托管块版本、docs/文件权威源归属.md、docs/交接*.md 与 reports/*.md；
//   3) 按八类阻断项规则分级输出（阻断 P0/P1/P2 与告警 WARN），每条带 REST 字段或 文件:行号 溯源；
//   4) 校验 reports/交付门禁核验-2026-12-30.md 内的机器可读快照与当前实测一致（允许并发推进会/新增，不允许回退或伪造）；
//   5) 对纯函数规则集做样本断言（TC-99-02）。
// 红线：只读不写台账与源码；不直接改 .dev-board 库；不把未运行/跳过写成通过。
// 复跑：node asset-board/tests/delivery_gate.test.mjs
// 刷新快照：node asset-board/tests/delivery_gate.test.mjs --emit  （只向 stdout 输出 JSON，不写任何文件）
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const AB = path.join(ROOT, 'asset-board');
const BASE = (process.env.DEVBOARD_BASE || process.env.DEV_BOARD_API || 'http://127.0.0.1:5180/api').replace(/\/+$/, '');
const PID = process.env.DEVBOARD_PROJECT_ID || 'proj_e0d471e8-1093-4c53-b16d-c9a47feca098';
const GATE_PORT = 5217;
const REPORT = path.join(ROOT, 'reports', '交付门禁核验-2026-12-30.md');
const SNAP_START = '<!-- delivery-gate-snapshot:start -->';
const SNAP_END = '<!-- delivery-gate-snapshot:end -->';
const SIBLING_REPOS = [
  { name: 'dev-board', dir: 'E:/游戏/dev-board' },
  { name: 'game', dir: 'E:/游戏/我的传奇' },
];
const EMIT = process.argv.includes('--emit') || process.env.DELIVERY_GATE_EMIT === '1';

const RULE_DEFS = [
  { id: 'R1', name: '计划闭环（非 done/archived 计划真实缺口，区分 no_test_record/no_pass/排队跳过与合法进行中）' },
  { id: 'R2', name: '未 fixed Bug 归属与是否伪装已修复' },
  { id: 'R3', name: '待验证验收缺证据或被 C/BH 集成阻塞' },
  { id: 'R4', name: '新测试脚本是否入库并关联计划' },
  { id: 'R5', name: 'change_log 留痕与归档口径' },
  { id: 'R6', name: 'AGENTS.md 托管块版本一致性（含文件权威源归属登记）' },
  { id: 'R7', name: '交接件/报告引用死链' },
  { id: 'R8', name: 'commit 哈希与 fix_info 衔接' },
];
const LEVELS = ['P0', 'P1', 'P2'];
const LEVEL_RANK = { P0: 3, P1: 2, P2: 1 };
const C_INTEGRATION_ACCEPTANCE = new Set(['A124', 'A125', 'A126', 'A127', 'A128', 'A143']);

// ---------- 通用小工具 ----------
const planLabel = p => (String(p.title || '').match(/AB-PLAN-\d+/) || [String(p.id || '').slice(0, 12)])[0];
const sessionOf = p => {
  const m = String(p.title || '').match(/会话\s*([A-Za-z0-9+]+)/);
  return m ? m[1] : '未标注';
};
const bugLabel = b => (String(b.title || '').match(/AB-\d+/) || [String(b.id || '').slice(0, 12)])[0];
const isVerifiedStatus = s => String(s || '').startsWith('已验证');
const isArchivedStatus = s => /已归档/.test(String(s || ''));
const fixInfoEmpty = fi => !fi || (typeof fi === 'object' && Object.keys(fi).length === 0) || (typeof fi === 'string' && !fi.trim());
const fixInfoText = fi => (typeof fi === 'string' ? fi : JSON.stringify(fi || {}));

function mk(rule, level, id, kind, session, summary, evidence, action, ts) {
  return { rule, level, id, kind, session: session || '未标注', summary, evidence, action, ts: ts || null };
}
function mkRule(rule, blockers, warnings) {
  return { blockers: blockers || [], warnings: warnings || [] };
}

// ---------- R1：计划闭环 ----------
export function classifyPlans({ plans, runs }) {
  const blockers = [], warnings = [];
  const runsBy = {};
  for (const r of runs) (runsBy[r.plan_id] = runsBy[r.plan_id] || []).push(r);
  for (const p of plans) {
    const id = planLabel(p), session = sessionOf(p), ts = p.updated_at || null;
    // in-flight running 记录不计入判定（脚本正在经 dev-board 执行时自引用不产生新缺口）
    const rs = (runsBy[p.id] || []).filter(r => r.status !== 'running');
    const statuses = rs.map(r => r.status);
    const passed = statuses.filter(s => s === 'passed').length;
    const ev = `GET /plans?project_id=${PID} → ${id}(id=${p.id}) status=${p.status}, test_run_total=${p.test_run_total}, test_passed_total=${p.test_passed_total}, last_test_status=${p.last_test_status || '∅'}, closure_gaps=${JSON.stringify(p.closure_gaps || [])}`;
    const tsEv = ts ? `${ev}, updated_at=${ts}` : ev;
    if (p.status === 'done' || p.status === 'archived') {
      if (p.status === 'done' && (p.last_test_status === 'failed' || p.last_test_status === 'skipped' || (p.closure_gaps || []).some(g => ['last_run_failed', 'no_pass', 'done_without_pass'].includes(g)))) {
        blockers.push(mk('R1', 'P0', id, p.last_test_status === 'failed' ? 'done_last_run_failed' : 'done_last_run_not_pass', session,
          `计划已置 done，但最近一次 test_run 为 ${p.last_test_status || '无通过'}（${(p.closure_gaps || []).join(',') || 'no_pass'}）；按 AGENTS §2「最近一次失败即判测试未通过」不得算完成`,
          tsEv,
          `由责任会话补跑最近失败脚本并留 passed test_run（或把计划回退 in_progress），并核对对应需求派生状态与验收「已验证」口径`, ts));
      }
      // archived 计划带 no_test_record 属于合法归档，不阻断；仅告警说明
      if (p.status === 'archived' && (p.closure_gaps || []).length) {
        warnings.push(mk('R1', 'WARN', id, 'archived_without_test', session,
          `已归档计划保留 closure_gaps=${JSON.stringify(p.closure_gaps)}（合法归档，不作为阻断）`, tsEv, '无需动作；如需可补归档说明', ts));
      }
      continue;
    }
    // 非 done/archived（合法进行中 / 未启动）
    if (rs.length === 0) {
      const integration = ['C', 'BH'].includes(session);
      blockers.push(mk('R1', 'P1', id, 'no_test_record', session,
        `${integration ? 'C 集成阻塞：' : ''}计划 ${p.status} 且无任何测试记录（no_test_record）`,
        `${tsEv}, runs=0`,
        integration ? '由 C/BH 在集成完成后执行对应脚本并登记 test_run，再置 done' : `由责任会话 ${session} 完成开发后登记 script/link 并触发 test_run，再推进状态`, ts));
    } else if (passed === 0) {
      if (statuses.every(s => s === 'skipped' || s === 'queued')) {
        blockers.push(mk('R1', 'P1', id, 'skipped_not_pass', session,
          `计划 ${p.status} 仅有排队/跳过记录（${statuses.join(',')}），未真实执行通过，不得算通过`,
          `${tsEv}, runs=${statuses.join('|')}`, '重新排期执行并留 passed 记录；明确写明跳过原因', ts));
      } else {
        const hasFailed = statuses.includes('failed');
        blockers.push(mk('R1', hasFailed ? 'P0' : 'P1', id, hasFailed ? 'in_progress_no_pass' : 'no_pass', session,
          `计划 ${p.status} 无通过记录（last=${p.last_test_status || '∅'}，${passed}/${rs.length} passed）`,
          `${tsEv}, runs=${statuses.join('|')}`, `定位失败原因并修复后重跑，留 passed test_run；不得手工改 test_run.status`, ts));
      }
    } else {
      // 有 passed 但非 done：合法进行中（告警）
      warnings.push(mk('R1', 'WARN', id, 'tested_pending_done', session,
        `计划 ${p.status} 已有 passed 记录（${passed}/${rs.length}），属合法进行中/待收口`,
        `${tsEv}, runs=${statuses.join('|')}`, `由责任会话 ${session} 完成 checklist 后置 done 并回填验收`, ts));
    }
  }
  return mkRule('R1', blockers, warnings);
}

// ---------- R2：Bug 归属与伪装 ----------
export function classifyBugs({ bugs, plans }) {
  const blockers = [], warnings = [];
  const planById = Object.fromEntries(plans.map(p => [p.id, p]));
  for (const b of bugs) {
    const id = bugLabel(b), ts = b.updated_at || null;
    const fi = b.fix_info;
    const evBase = `GET /bugs → ${id}(id=${b.id}) status=${b.status}, severity=${b.severity || '∅'}, plan_id=${b.plan_id || '∅'}, fix_info=${fixInfoEmpty(fi) ? '{}' : '非空'}`;
    if (b.status === 'fixed') {
      if (fixInfoEmpty(fi)) {
        blockers.push(mk('R2', 'P1', id, 'fixed_without_fix_info', '未标注',
          'Bug 已标 fixed 但 fix_info 为空（缺修复日期/文件/验证证据）', evBase,
          '通过 dev-board REST 补写 fix_info（日期/文件/验证命令与真实结果/commit）', ts));
      }
      continue;
    }
    const ownerPlan = b.plan_id ? planById[b.plan_id] : null;
    if (!b.plan_id || !ownerPlan) {
      blockers.push(mk('R2', 'P0', id, 'bug_unowned', '未标注',
        `未 fixed Bug 无有效归属计划（status=${b.status}）`, evBase,
        '录入/关联归属计划并通过 REST 关联，明确责任会话与修复路径', ts));
    }
    const claimsFixed = !fixInfoEmpty(fi) || !!b.verified_at || /已修复|已解决|fixed/i.test(fixInfoText(fi));
    if (claimsFixed) {
      blockers.push(mk('R2', 'P0', id, 'bug_disguised_fixed', ownerPlan ? sessionOf(ownerPlan) : '未标注',
        `Bug 状态=${b.status} 但 fix_info/verified_at 疑似已修复口径（伪装已修复）`, evBase,
        '保持真实 open 状态并清空/澄清 fix_info，或补齐真实验证后经 REST 置 fixed', ts));
    } else if (ownerPlan) {
      blockers.push(mk('R2', 'P1', id, 'bug_open_tracked', sessionOf(ownerPlan),
        `未 fixed（${b.status}，severity=${b.severity}），已归属 ${planLabel(ownerPlan)}（${ownerPlan.status}）——待修复或书面决策豁免`,
        `${evBase}, linked_plan=${planLabel(ownerPlan)}/${ownerPlan.status}`,
        `由责任会话 ${sessionOf(ownerPlan)} 完成修复并验证后经 REST 置 fixed + fix_info；若保留 open 须在交付清单写明决策依据`, ts));
    }
  }
  return mkRule('R2', blockers, warnings);
}

// ---------- R3：待验证验收 ----------
export function classifyAcceptance({ acceptance, requirements, plans, runs }) {
  const blockers = [], warnings = [];
  const reqByKey = Object.fromEntries(requirements.map(r => [r.key, r]));
  const planBy = Object.fromEntries(plans.map(p => [p.id, p]));
  for (const a of acceptance) {
    const st = String(a.status || ''), ts = a.updated_at || null;
    const evBase = `GET /acceptance?project_id=${PID} → ${a.key} status=${st.slice(0, 40)}, coverage=${a.coverage || '∅'}, requirement_ids=${JSON.stringify(a.requirement_ids || [])}`;
    if (isArchivedStatus(st)) continue;
    if (!isVerifiedStatus(st)) {
      if (st !== '待验证') {
        blockers.push(mk('R3', 'P1', a.key, 'acceptance_unrecognized_status', '未标注', `验收状态非预期：${st}`, evBase, '核对验收状态口径后经 REST 统一', ts));
        continue;
      }
      const reqs = (a.requirement_ids || []).map(k => reqByKey[k]).filter(Boolean);
      const pids = [...new Set(reqs.flatMap(r => r.plan_ids || []))];
      const aps = pids.map(id => planBy[id]).filter(Boolean);
      const sessions = [...new Set(aps.map(sessionOf))];
      const session = sessions.join('/') || '未标注';
      const methodText = `${a.must || ''} ${a.method || ''}`;
      const cBlocked = C_INTEGRATION_ACCEPTANCE.has(a.key)
        || sessions.some(s => s === 'C' || s === 'BH')
        || /C\s*(?:[/、与]?\s*BH)?\s*(?:集成|挂载|复验)|待\s*C(?:\s*[/、]\s*BH)?\s*(?:集成|挂载|复验|后)|集成后复验|重启\s*5280|5280\s*重启|M0\d|M1\d/.test(methodText)
        || (/(?<!不自行)(?<!不)挂载/.test(methodText) && /C\s*[一二]?行|交接\s*C/.test(methodText));
      const rsOf = p => runs.filter(r => r.plan_id === p.id && r.status !== 'running');
      const anyPassed = aps.some(p => rsOf(p).some(r => r.status === 'passed'));
      const allDone = aps.length > 0 && aps.every(p => p.status === 'done' || p.status === 'archived');
      const anyFailedNoPass = aps.some(p => { const rs = rsOf(p); return rs.length > 0 && rs.every(x => x.status !== 'passed'); });
      const planEv = aps.map(p => `${planLabel(p)}(${p.status},${sessionOf(p)},runs:${rsOf(p).map(x => x.status).join('|') || '0'})`).join(' ');
      if (anyFailedNoPass) {
        blockers.push(mk('R3', 'P1', a.key, 'acceptance_no_pass', session,
          `关联计划最近测试未通过（no_pass），验收缺通过证据（${planEv || '无关联计划'}）`,
          `${evBase}; ${planEv}`, `先解决失败测试并留 passed 记录，再回填验收；责任会话 ${session}`, ts));
      } else if (cBlocked) {
        blockers.push(mk('R3', 'P0', a.key, 'c_integration_blocked', session || 'C/BH',
          `待验证验收被 C/BH 集成挂载阻塞（${planEv || '无关联计划'}）`,
          `${evBase}; ${planEv || 'plans=none'}`,
          '由 C/BH 完成 M01–M13 挂载并重启 5280 复验后，经 REST 回填验收证据并置已验证', ts));
      } else if (allDone && anyPassed) {
        blockers.push(mk('R3', 'P1', a.key, 'evidence_missing', session,
          `关联计划已完成且有 passed 记录，但验收仍待验证（缺证据回填）`,
          `${evBase}; ${planEv}`,
          `由责任会话 ${session} 按 method 核对 test_run 证据后经 REST 置已验证并写明证据/commit`, ts));
      } else if (anyPassed) {
        blockers.push(mk('R3', 'P1', a.key, 'plan_not_done_tested', session,
          `已有 passed 记录但计划未置 done / 验收未回填`,
          `${evBase}; ${planEv}`, `由责任会话 ${session} 推进计划收口并回填验收证据`, ts));
      } else {
        blockers.push(mk('R3', 'P1', a.key, 'no_evidence', session,
          `待验证验收无通过测试记录（计划未完成或进行中）`,
          `${evBase}; ${planEv || 'plans=none'}`, `由责任会话 ${session} 完成对应脚本/test_run 后补充验收证据`, ts));
      }
      continue;
    }
    // 已验证态
    if (a.coverage === 'failed') {
      blockers.push(mk('R3', 'P0', a.key, 'verified_but_coverage_failed', '未标注',
        `验收状态为「已验证」但 coverage=failed（状态与回归结果矛盾，疑似最近 test_run 失败后未回落）`,
        `${evBase} (${st.slice(0, 60)})`,
        '核对最近一次失败 test_run，修复回归后重跑；未通过前不得保留「已验证」口径', ts));
    } else if (a.coverage && a.coverage !== 'covered') {
      warnings.push(mk('R3', 'WARN', a.key, 'verified_coverage_partial', '未标注', `已验证但 coverage=${a.coverage}`, evBase, '复核验收覆盖口径', ts));
    }
  }
  return mkRule('R3', blockers, warnings);
}

// ---------- R4：脚本入库与关联 ----------
export function classifyScripts({ scripts, links, plans, runs, fileExists, testFiles }) {
  const blockers = [], warnings = [];
  const linkedScriptIds = new Set(links.map(l => l.script_id));
  const linkedPlanIds = new Set(links.filter(l => l.source_type === 'plan' && l.script_id).map(l => l.source_id));
  for (const s of scripts) {
    const ev = `GET /scripts → ${s.id} name=${String(s.name || '').slice(0, 40)}, command=${String(s.command || '').slice(0, 80)}`;
    if (!linkedScriptIds.has(s.id)) {
      blockers.push(mk('R4', 'P1', s.id, 'script_unlinked', '未标注', `已登记脚本未关联任何计划/Bug（${s.name || s.id}）`, ev,
        '经 REST POST /api/links 关联到对应计划（source_type=plan）', s.updated_at || null));
    }
    const cmd = String(s.command || '');
    const m = cmd.match(/[A-Za-z]:[^"]+?\.(?:mjs|js|py|gd)/);
    if (m && !fileExists(m[0])) {
      blockers.push(mk('R4', 'P1', s.id, 'script_file_missing', '未标注', `脚本文件不存在：${m[0]}`, ev,
        '核对 command 路径与仓库结构并修正注册信息', s.updated_at || null));
    }
  }
  const runsBy = {};
  for (const r of runs) (runsBy[r.plan_id] = runsBy[r.plan_id] || []).push(r);
  for (const p of plans) {
    if (p.status !== 'done') continue;
    const passedScripts = [...new Set((runsBy[p.id] || []).filter(r => r.status === 'passed' && r.script_id).map(r => r.script_id))];
    if (passedScripts.length && !linkedPlanIds.has(p.id)) {
      blockers.push(mk('R4', 'P1', planLabel(p), 'passed_run_script_unlinked', sessionOf(p),
        `计划已 done 且有 passed test_run，但脚本未关联到计划`,
        `GET /plans?project_id=${PID} → ${planLabel(p)} status=done; passed script_id=${passedScripts[0]}`,
        '经 REST POST /api/links(source_type=plan, source_id=计划, script_id=脚本) 补链', p.updated_at || null));
    }
  }
  if (testFiles) {
    const allCmd = scripts.map(s => String(s.command || '')).join('\n');
    for (const f of testFiles) {
      const name = typeof f === 'string' ? f : f.name;
      const mtime = typeof f === 'string' ? null : (f.mtime || null);
      if (!allCmd.includes(name)) {
        blockers.push(mk('R4', 'P1', name, 'script_not_registered', '未标注',
          `工作区测试文件 asset-board/tests/${name} 未登记 dev-board 脚本注册表（脚本未入库）`,
          `扫描 asset-board/tests/${name}（文件存在）但 GET /scripts 的 command 均未引用该文件`,
          '写脚本的会话经 REST POST /api/scripts 登记并 POST /api/links 关联计划，再触发 test_run', mtime));
      }
    }
  }
  return mkRule('R4', blockers, warnings);
}

// ---------- R5：change_log 与归档口径 ----------
export function classifyChangeLog({ requirements, acceptance, reqLogs, accLogs }) {
  const blockers = [], warnings = [];
  requirements.forEach((r, i) => {
    const logs = reqLogs[i] || [];
    if (r.archived) {
      if (r.derived_status !== 'archived') {
        blockers.push(mk('R5', 'P1', r.key, 'archived_status_mismatch', '未标注',
          `需求 archived=true 但 derived_status=${r.derived_status}`, `GET /requirements?project_id=${PID} → ${r.key} archived=true, derived_status=${r.derived_status}`,
          '核对归档口径与派生表重建逻辑，不得手改派生状态', r.updated_at || null));
      }
      if (!logs.length) {
        blockers.push(mk('R5', 'P1', r.key, 'archived_without_change_log', '未标注',
          `需求已归档但无 change_log 留痕`, `GET /requirements/${r.key}/changes?project_id=${PID} → 0 条`,
          '补充归档动作留痕（走服务端写入点，不得手工改库）', r.updated_at || null));
      }
    }
  });
  acceptance.forEach((a, i) => {
    const logs = accLogs[i] || [];
    const st = String(a.status || '');
    if (isArchivedStatus(st) && !logs.length) {
      blockers.push(mk('R5', 'P1', a.key, 'acceptance_archived_without_change_log', '未标注',
        `验收已归档但无 change_log 留痕`, `GET /acceptance/${a.key}/changes?project_id=${PID} → 0 条`,
        '补充归档留痕，不得伪造历史记录', a.updated_at || null));
    }
    if (isVerifiedStatus(st) && !logs.length) {
      warnings.push(mk('R5', 'WARN', a.key, 'verified_acceptance_without_change_log', '未标注',
        `验收状态为已验证（${st.slice(0, 22)}…）但 change_log 无记录（疑早期同步/导入未留痕）`,
        `GET /acceptance/${a.key}/changes?project_id=${PID} → 0 条; status=${st.slice(0, 40)}`,
        '交付说明标注早期导入批次来源；后续状态变更必须留痕', a.updated_at || null));
    }
  });
  return mkRule('R5', blockers, warnings);
}

// ---------- R6：AGENTS.md 托管块版本一致性 ----------
export function classifyConstraints({ agentsText, constraintsStatus, authorityText, authorityExists }) {
  const blockers = [], warnings = [];
  const lines = String(agentsText || '').split(/\r?\n/);
  const startLine = lines.findIndex(l => l.includes('<!-- dev-board:constraints:start -->'));
  const endLine = lines.findIndex(l => l.includes('<!-- dev-board:constraints:end -->'));
  const verLine = lines.findIndex((l, i) => i > startLine && i < endLine && /版本[：:]/.test(l));
  const mVer = verLine >= 0 ? lines[verLine].match(/版本[：:]\s*([0-9a-f]{6,})/) : null;
  const blockVersion = mVer ? mVer[1] : null;
  const latest = constraintsStatus && constraintsStatus.version;
  const evBase = `AGENTS.md:${verLine + 1} 托管块版本=${blockVersion || '未解析'}; GET /projects/constraints-status → version=${latest || '∅'}`;
  if (startLine < 0 || endLine < 0 || endLine <= startLine) {
    blockers.push(mk('R6', 'P0', 'AGENTS.md', 'constraints_block_missing', '未标注',
      'AGENTS.md 缺少 dev-board:constraints 托管块起止标记', `AGENTS.md:${startLine + 1}/${endLine + 1}`, '由 dev-board 约束同步恢复托管块，禁止手改', null));
  } else if (!blockVersion || blockVersion !== latest) {
    blockers.push(mk('R6', 'P0', 'AGENTS.md', 'constraints_version_mismatch', '未标注',
      `AGENTS.md 托管块版本 ${blockVersion || '∅'} 与 dev-board 最新版本 ${latest || '∅'} 不一致`,
      evBase, '执行 POST /api/projects/sync-constraints 同步托管块后复核', null));
  }
  if (!String(agentsText || '').includes('<!-- dev-board:custom-constraints:start -->')) {
    warnings.push(mk('R6', 'WARN', 'AGENTS.md', 'custom_constraints_block_missing', '未标注',
      'AGENTS.md 缺少自定义约束托管块', `AGENTS.md 扫描`, '核对约束管理页维护状态', null));
  }
  if (Array.isArray(constraintsStatus && constraintsStatus.projects)) {
    const outdated = constraintsStatus.projects.filter(p => p && p.up_to_date === false && p.status !== 'no_file');
    for (const p of outdated) {
      warnings.push(mk('R6', 'WARN', p.name || p.project_id, 'constraint_project_outdated', '未标注',
        `其它已登记项目托管块未同步（${p.name}：${p.block_version || '无块'}）`, `GET /projects/constraints-status → ${p.project_id} status=${p.status}`,
        '由 dev-board 管理员同步该仓约束块（不属本仓交付阻断）', null));
    }
  }
  if (authorityExists !== undefined) {
    if (!authorityExists) {
      blockers.push(mk('R6', 'P1', 'docs/文件权威源归属.md', 'authority_doc_missing', '未标注',
        '缺少文件权威源归属登记文档', 'docs/文件权威源归属.md 不存在', '按 AGENTS 自定义约束一恢复登记文档', null));
    } else if (authorityText) {
      const al = String(authorityText).split(/\r?\n/);
      const need = ['2.1', '2.2', '2.3', '2.5'].filter(k => !String(authorityText).includes(`### ${k}`) && !String(authorityText).includes(`## ${k}`) && !new RegExp(`^#+\\s*${k.replace('.', '\\.')}\\s`).test(authorityText) && !new RegExp(`\\b${k.replace('.', '\\.')}\\b`).test(authorityText));
      const hasBaseStat = String(authorityText).includes('base_stat.json');
      if (need.length || !hasBaseStat) {
        blockers.push(mk('R6', 'P1', 'docs/文件权威源归属.md', 'authority_doc_incomplete', '未标注',
          `文件权威源归属登记缺失章节 ${need.join(',') || '-'} / base_stat.json 双写登记=${hasBaseStat}`,
          `docs/文件权威源归属.md:1-${al.length} 版本行=${al.findIndex(l => /版本：v/.test(l)) + 1}`, '补齐登记章节后再动写路径', null));
      }
    }
  }
  return mkRule('R6', blockers, warnings);
}

// ---------- R7：交接件/报告引用死链 ----------
export function classifyDeadLinks({ documents, resolve }) {
  const blockers = [], warnings = [];
  const sessionOfDoc = f => {
    const m = String(f).match(/交接-P2-([A-Za-z0-9+]+)(?:到|与)/);
    if (m) return `会话 ${m[1]}`;
    if (/^reports\//.test(String(f))) return '报告/交接维护会话';
    return '未标注';
  };
  for (const doc of documents) {
    const docSession = sessionOfDoc(doc.file);
    const lines = String(doc.text || '').split(/\r?\n/);
    lines.forEach((line, idx) => {
      const tokens = line.match(/(?:asset-board\/|docs\/|reports\/|tests\/|web\/src\/|server\/src\/|scripts\/)[A-Za-z0-9_\-\u4e00-\u9fa5./]+/g) || [];
      for (let tok of tokens) {
        tok = tok.replace(/[`，。；：、）)】,.;:*]+$/g, '');
        if (!/\.(md|mjs|js|vue|json|py|gd|sh|bat|css|html)$/.test(tok)) continue;
        if (/[*<>…]|\.\.\./.test(tok)) continue;
        if (/^(scripts|resources|tests\/unit)\//.test(tok)) continue; // 游戏仓脚本/资源或单测，按跨仓语境处理
        const where = resolve(tok);
        if (!where) {
          blockers.push(mk('R7', 'P1', `${doc.file}:${idx + 1}`, 'dead_link', docSession,
            `引用路径不存在（主仓/asset-board/dev-board/游戏仓均未找到）：${tok}`,
            `${doc.file}:${idx + 1} → ${tok}`, '修正交接/报告引用路径或更正文件名', doc.mtime || null));
        } else if (where === 'cross') {
          warnings.push(mk('R7', 'WARN', `${doc.file}:${idx + 1}`, 'cross_repo_unqualified', docSession,
            `跨仓引用未带仓库前缀（在 sibling 仓库可解析）：${tok}`,
            `${doc.file}:${idx + 1} → ${tok}`, '建议补全 dev-board/游戏仓 前缀以便定位（不阻断交付）', doc.mtime || null));
        }
      }
    });
  }
  return mkRule('R7', blockers, warnings);
}

// ---------- R8：commit 哈希与 fix_info 衔接 ----------
export function extractCommitHashes(bug, existsMain) {
  const fi = bug.fix_info;
  const hashes = new Set();
  const add = h => { if (h && /^[0-9a-f]{7,40}$/.test(h)) hashes.add(h); };
  const walk = (v, key) => {
    if (typeof v === 'string') return;
    if (Array.isArray(v)) { for (const x of v) walk(x, key); return; }
    if (v && typeof v === 'object') {
      for (const [k, vv] of Object.entries(v)) {
        const inCtx = /commit|hash|sha|提交/i.test(k);
        if (typeof vv === 'string') { if (inCtx) (vv.match(/\b[0-9a-f]{7,40}\b/g) || []).forEach(add); }
        else if (vv && typeof vv === 'object') { if (inCtx) (JSON.stringify(vv).match(/\b[0-9a-f]{7,40}\b/g) || []).forEach(add); else walk(vv, ''); }
      }
    }
  };
  if (fi && typeof fi === 'object') walk(fi, '');
  const text = fixInfoText(fi);
  const re = /(?:commit|提交哈希|提交|哈希)\s*[:：`'"]*\s*([0-9a-f]{7,40})/gi;
  let m; while ((m = re.exec(text))) add(m[1]);
  const re2 = /`([0-9a-f]{7,12})`/g;
  if (existsMain) while ((m = re2.exec(text))) if (existsMain(m[1])) add(m[1]);
  return [...hashes];
}

export function classifyCommits({ bugs, existsMain, existsGame, existsBoard, dirtyFiles }) {
  const blockers = [], warnings = [];
  const existsAny = h => existsMain(h) || (existsGame && existsGame(h)) || (existsBoard && existsBoard(h));
  for (const b of bugs) {
    if (b.status !== 'fixed') continue;
    const id = bugLabel(b), ts = b.updated_at || null;
    const hashes = extractCommitHashes(b, existsMain);
    if (!hashes.length) {
      blockers.push(mk('R8', 'P2', id, 'fixed_missing_commit', '未标注',
        `Bug 已 fixed 但 fix_info 无 commit 哈希（提交衔接缺失，可回填）`,
        `GET /bugs → ${id}(id=${b.id}) fix_info 键=${Object.keys(b.fix_info && typeof b.fix_info === 'object' ? b.fix_info : {}).join('|') || '∅'}`,
        '经 REST 在 fix_info 补记对应 commit 哈希（主仓或跨仓前缀）', ts));
      continue;
    }
    const missing = hashes.filter(h => !existsAny(h));
    if (missing.length) {
      blockers.push(mk('R8', 'P1', id, 'commit_hash_not_found', '未标注',
        `fix_info 中 commit 哈希在 主仓/dev-board/游戏仓 均不存在：${missing.join(',')}`,
        `GET /bugs → ${id}(id=${b.id}) fix_info 哈希=${hashes.join(',')}`,
        '核对提交哈希是否笔误/未推送/误引用，经 REST 更正 fix_info', ts));
    } else {
      const onlyCross = hashes.filter(h => !existsMain(h) && ((existsGame && existsGame(h)) || (existsBoard && existsBoard(h))));
      if (onlyCross.length) {
        warnings.push(mk('R8', 'WARN', id, 'cross_repo_commit', '未标注',
          `fix_info 的 commit 属跨仓提交（已在 sibling 仓库验证存在）：${onlyCross.join(',')}`,
          `GET /bugs → ${id}; git cat-file 命中 sibling 仓库`, '无需动作；建议保留仓名标注', ts));
      }
    }
  }
  if (dirtyFiles && dirtyFiles.length) {
    warnings.push(mk('R8', 'WARN', 'working-tree', 'working_tree_dirty', '并行会话',
      `主仓工作区存在 ${dirtyFiles.length} 项未提交改动（并行会话在途，交付前须由责任会话提交或说明归属）`,
      `git status --porcelain → ${dirtyFiles.length} 行（示例：${dirtyFiles.slice(0, 3).join('; ')}）`,
      '由各责任会话按分工只 add 自己的路径提交；C/BH 集成前复查工作区归属', null));
  }
  return mkRule('R8', blockers, warnings);
}

// ---------- 采集 ----------
async function getJson(p, opts) {
  const r = await fetch(BASE + p, opts);
  const body = await r.json();
  assert.equal(r.status, 200, `GET ${p} 返回 HTTP ${r.status}`);
  assert.equal(body.success, true, `GET ${p} success=false`);
  return body.data;
}
async function pool(items, fn, size = 10) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: size }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}
function gitCommitSet(repoDir) {
  try {
    return new Set(execFileSync('git', ['log', '--format=%H'], { cwd: repoDir, encoding: 'utf8' }).split(/\s+/).filter(Boolean));
  } catch { return new Set(); }
}
const startOf = h => h.slice(0, 7);
function commitExists(set) { const shorts = new Set([...set].map(startOf)); return h => set.has(h) || shorts.has(h.slice(0, 7)) || [...set].some(c => c.startsWith(h)); }

function scanDocuments(dir, filter) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir).filter(filter)) {
    const fp = path.join(dir, f);
    out.push({ file: path.relative(ROOT, fp).replace(/\\/g, '/'), text: fs.readFileSync(fp, 'utf8'), mtime: fs.statSync(fp).mtime.toISOString() });
  }
  return out;
}
function resolveRef(tok) {
  const mains = [path.join(ROOT, tok), path.join(AB, tok)];
  if (mains.some(c => fs.existsSync(c))) return 'local';
  for (const s of SIBLING_REPOS) {
    if (fs.existsSync(s.dir) && fs.existsSync(path.join(s.dir, tok))) return 'cross';
  }
  return null;
}

async function collect() {
  const [health, constraintsStatus, requirements, acceptance, allPlans, allBugs, allScripts, allRuns, allLinks] = await Promise.all([
    getJson('/health'),
    getJson('/projects/constraints-status'),
    getJson(`/requirements?project_id=${PID}`),
    getJson(`/acceptance?project_id=${PID}`),
    getJson(`/plans?project_id=${PID}`),
    getJson('/bugs'),
    getJson('/scripts'),
    getJson('/test-runs'),
    getJson('/links'),
  ]);
  const mine = arr => arr.filter(x => x.project_id === PID);
  const plans = mine(allPlans), bugs = mine(allBugs), scripts = mine(allScripts), runs = mine(allRuns), links = mine(allLinks);
  const [reqLogs, accLogs] = await Promise.all([
    pool(requirements, r => getJson(`/requirements/${encodeURIComponent(r.key)}/changes?project_id=${PID}`)),
    pool(acceptance, a => getJson(`/acceptance/${encodeURIComponent(a.key)}/changes?project_id=${PID}`)),
  ]);
  const projects = await getJson('/projects');
  const agentsText = fs.readFileSync(path.join(ROOT, 'AGENTS.md'), 'utf8');
  const authPath = path.join(ROOT, 'docs', '文件权威源归属.md');
  const authorityExists = fs.existsSync(authPath);
  const authorityText = authorityExists ? fs.readFileSync(authPath, 'utf8') : '';
  const mMain = gitCommitSet(ROOT);
  const mBoard = gitCommitSet(SIBLING_REPOS.find(s => s.name === 'dev-board').dir);
  const mGame = gitCommitSet(SIBLING_REPOS.find(s => s.name === 'game').dir);
  let dirtyFiles = [];
  try {
    dirtyFiles = execFileSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' }).split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  } catch { dirtyFiles = []; }
  const docs = [
    ...scanDocuments(path.join(ROOT, 'docs'), f => /^交接.*\.md$/.test(f)),
    ...scanDocuments(path.join(ROOT, 'reports'), f => /\.md$/.test(f) && f !== '交付门禁核验-2026-12-30.md'),
  ];
  const testFiles = fs.existsSync(path.join(AB, 'tests'))
    ? fs.readdirSync(path.join(AB, 'tests')).filter(f => /\.(mjs|js)$/.test(f) && !/^run_all\.mjs$/.test(f))
      .map(f => ({ name: f, mtime: fs.statSync(path.join(AB, 'tests', f)).mtime.toISOString() }))
    : [];
  return {
    health, constraintsStatus, requirements, acceptance, plans, bugs, scripts, runs, links, reqLogs, accLogs,
    projects, agentsText, authorityText, authorityExists, commits: { main: mMain, board: mBoard, game: mGame },
    dirtyFiles, docs, testFiles,
  };
}

// ---------- 计算八类规则 ----------
function evaluate(s) {
  const r1 = classifyPlans({ plans: s.plans, runs: s.runs });
  const r2 = classifyBugs({ bugs: s.bugs, plans: s.plans });
  const r3 = classifyAcceptance({ acceptance: s.acceptance, requirements: s.requirements, plans: s.plans, runs: s.runs });
  const r4 = classifyScripts({ scripts: s.scripts, links: s.links, plans: s.plans, runs: s.runs, fileExists: p => fs.existsSync(p), testFiles: s.testFiles });
  const r5 = classifyChangeLog({ requirements: s.requirements, acceptance: s.acceptance, reqLogs: s.reqLogs, accLogs: s.accLogs });
  const r6 = classifyConstraints({ agentsText: s.agentsText, constraintsStatus: s.constraintsStatus, authorityText: s.authorityText, authorityExists: s.authorityExists });
  const r7 = classifyDeadLinks({ documents: s.docs, resolve: resolveRef });
  const r8 = classifyCommits({
    bugs: s.bugs,
    existsMain: commitExists(s.commits.main),
    existsGame: commitExists(s.commits.game),
    existsBoard: commitExists(s.commits.board),
    dirtyFiles: s.dirtyFiles,
  });
  const byRule = { R1: r1, R2: r2, R3: r3, R4: r4, R5: r5, R6: r6, R7: r7, R8: r8 };
  const blockers = [], warnings = [];
  for (const def of RULE_DEFS) {
    const r = byRule[def.id];
    for (const b of r.blockers) blockers.push({ ...b, key: `${b.rule}|${b.id}|${b.kind}` });
    for (const w of r.warnings) warnings.push({ ...w, key: `${w.rule}|${w.id}|${w.kind}` });
  }
  const levelCount = { P0: 0, P1: 0, P2: 0 };
  for (const b of blockers) levelCount[b.level] = (levelCount[b.level] || 0) + 1;
  return { byRule, blockers, warnings, levelCount, ready: blockers.length === 0 };
}

function buildSnapshot(s, live, generatedAt) {
  const proj = (s.projects || []).find(p => p.id === PID) || {};
  return {
    schema: 'delivery-gate/1',
    generated_at: generatedAt,
    project: { id: PID, name: proj.name || '我的传奇管理台' },
    counts: {
      requirements: s.requirements.length,
      acceptance: s.acceptance.length,
      plans: s.plans.length,
      bugs: s.bugs.length,
      scripts: s.scripts.length,
      test_runs: s.runs.length,
      links: s.links.length,
      change_logs: {
        requirement: s.reqLogs.reduce((n, a) => n + (a || []).length, 0),
        acceptance: s.accLogs.reduce((n, a) => n + (a || []).length, 0),
      },
    },
    verdict: {
      ready: live.ready,
      label: live.ready ? '达到交付条件' : '未达交付条件',
      blocking: live.blockers.length,
      by_level: live.levelCount,
      warnings: live.warnings.length,
    },
    rules: RULE_DEFS.map(d => ({
      id: d.id, name: d.name,
      blocking: live.byRule[d.id].blockers.length,
      warnings: live.byRule[d.id].warnings.length,
    })),
    blockers: live.blockers,
    warnings: live.warnings,
  };
}

function readSnapshot() {
  assert.ok(fs.existsSync(REPORT), `报告不存在：${REPORT}`);
  const text = fs.readFileSync(REPORT, 'utf8');
  const a = text.indexOf(SNAP_START), b = text.indexOf(SNAP_END);
  assert.ok(a >= 0 && b > a, '报告缺少 delivery-gate-snapshot 机器可读块');
  const json = text.slice(a + SNAP_START.length, b).trim().replace(/^```json\s*/, '').replace(/\s*```$/, '').trim();
  return JSON.parse(json);
}

// ---------- 断言 ----------
let passed = 0;
const check = (name, fn) => {
  try { fn(); passed++; if (!EMIT) console.log(`  ✓ ${name}`); }
  catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; throw e; }
};

// TC-99-02 规则集样本断言（纯函数，不依赖线上台账）
function ruleFixtureTests() {
  const baseP = { id: 'plan_x', project_id: PID, title: '[AB-PLAN-900] 会话 ZZ：样本', status: 'in_progress', test_run_total: 0, test_passed_total: 0, last_test_status: '', closure_gaps: [], updated_at: '2026-12-30T00:00:00Z' };
  const mkRun = (planId, status) => ({ id: 'run_' + status + Math.random(), plan_id: planId, script_id: 's1', status, started_at: '2026-12-30T00:00:00Z' });

  check('R1 样本：in_progress 无记录→no_test_record(P1)；done 最近失败→P0；仅 skipped/queued 不得算通过', () => {
    const a = classifyPlans({ plans: [baseP], runs: [] });
    assert.equal(a.blockers[0].kind, 'no_test_record'); assert.equal(a.blockers[0].level, 'P1');
    const doneFail = { ...baseP, id: 'plan_y', title: '[AB-PLAN-901] 会话 ZZ：样本2', status: 'done', test_run_total: 2, test_passed_total: 1, last_test_status: 'failed', closure_gaps: ['last_run_failed'] };
    const b = classifyPlans({ plans: [doneFail], runs: [mkRun('plan_y', 'passed'), mkRun('plan_y', 'failed')] });
    assert.equal(b.blockers[0].kind, 'done_last_run_failed'); assert.equal(b.blockers[0].level, 'P0');
    const skipOnly = { ...baseP, id: 'plan_z', test_run_total: 1, test_passed_total: 0, last_test_status: 'queued', closure_gaps: ['no_pass'] };
    const c = classifyPlans({ plans: [skipOnly], runs: [mkRun('plan_z', 'queued')] });
    assert.equal(c.blockers[0].kind, 'skipped_not_pass'); assert.equal(c.blockers[0].level, 'P1');
    const okDone = { ...baseP, id: 'plan_ok', status: 'done', test_run_total: 1, test_passed_total: 1, last_test_status: 'passed' };
    const d = classifyPlans({ plans: [okDone], runs: [mkRun('plan_ok', 'passed')] });
    assert.equal(d.blockers.length, 0);
    const archived = { ...baseP, id: 'plan_arc', status: 'archived', closure_gaps: ['no_test_record'] };
    const e = classifyPlans({ plans: [archived], runs: [] });
    assert.equal(e.blockers.length, 0); assert.equal(e.warnings.length, 1);
  });

  check('R2 样本：未 fixed 无归属→P0；伪装已修复→P0；有归属→P1', () => {
    const plans = [{ ...baseP, status: 'in_progress' }];
    const owned = classifyBugs({ bugs: [{ id: 'b1', title: '[AB-901] x', status: 'open', severity: 'normal', plan_id: 'plan_x', fix_info: {} }], plans });
    assert.equal(owned.blockers[0].kind, 'bug_open_tracked'); assert.equal(owned.blockers[0].level, 'P1');
    const unowned = classifyBugs({ bugs: [{ id: 'b2', title: '[AB-902] x', status: 'open', plan_id: null, fix_info: {} }], plans });
    assert.ok(unowned.blockers.some(x => x.kind === 'bug_unowned' && x.level === 'P0'));
    const fake = classifyBugs({ bugs: [{ id: 'b3', title: '[AB-903] x', status: 'open', plan_id: 'plan_x', fix_info: { verification: '已通过' }, verified_at: '2026-12-30' }], plans });
    assert.ok(fake.blockers.some(x => x.kind === 'bug_disguised_fixed' && x.level === 'P0'));
  });

  check('R3 样本：C 集成阻塞→P0；done 有 passed 但待验证→evidence_missing；失败→no_pass；已验证+failed→P0', () => {
    const requirements = [{ key: 'AB-REQ-X', plan_ids: ['plan_x'] }, { key: 'AB-REQ-C', plan_ids: ['plan_c'] }];
    const plans = [
      { ...baseP, id: 'plan_x', status: 'done' },
      { ...baseP, id: 'plan_c', title: '[AB-PLAN-19] 会话 C：集成', status: 'in_progress' },
    ];
    const runs = [mkRun('plan_x', 'passed')];
    const mkAcc = (key, req, st = '待验证', cov = 'in_progress') => ({ key, status: st, coverage: cov, requirement_ids: [req], method: 'tests/x.test.mjs' });
    const a = classifyAcceptance({ acceptance: [mkAcc('A1', 'AB-REQ-X')], requirements, plans, runs });
    assert.equal(a.blockers[0].kind, 'evidence_missing');
    const b = classifyAcceptance({ acceptance: [mkAcc('A2', 'AB-REQ-C')], requirements, plans, runs });
    assert.equal(b.blockers[0].kind, 'c_integration_blocked'); assert.equal(b.blockers[0].level, 'P0');
    const plansFail = [{ ...baseP, id: 'plan_x', status: 'in_progress' }];
    const c = classifyAcceptance({ acceptance: [mkAcc('A3', 'AB-REQ-X')], requirements, plans: plansFail, runs: [mkRun('plan_x', 'failed')] });
    assert.equal(c.blockers[0].kind, 'acceptance_no_pass');
    const d = classifyAcceptance({ acceptance: [mkAcc('A4', 'AB-REQ-X', '已验证（2026-12-30）', 'failed')], requirements, plans, runs });
    assert.equal(d.blockers[0].kind, 'verified_but_coverage_failed'); assert.equal(d.blockers[0].level, 'P0');
    const e = classifyAcceptance({ acceptance: [mkAcc('A5', 'AB-REQ-X', '已归档（作废）')], requirements, plans, runs });
    assert.equal(e.blockers.length, 0);
  });

  check('R4 样本：未关联脚本→P1；未登记测试文件→P1；command 文件缺失→P1', () => {
    const scripts = [{ id: 's1', name: 'x', command: 'node "E:/not/exists.test.mjs"', updated_at: 't' }];
    const r = classifyScripts({ scripts, links: [], plans: [], runs: [], fileExists: () => false, testFiles: ['new.test.mjs'] });
    assert.ok(r.blockers.some(x => x.kind === 'script_unlinked' && x.level === 'P1'));
    assert.ok(r.blockers.some(x => x.kind === 'script_file_missing' && x.level === 'P1'));
    assert.ok(r.blockers.some(x => x.kind === 'script_not_registered' && x.level === 'P1'));
  });

  check('R5 样本：归档无留痕→P1；已验证无 change_log→WARN；归档派生不一致→P1', () => {
    const r = classifyChangeLog({
      requirements: [{ key: 'AB-REQ-A', archived: true, derived_status: 'planned' }, { key: 'AB-REQ-B', archived: false }],
      acceptance: [{ key: 'A1', status: '已归档', updated_at: 't' }, { key: 'A2', status: '已验证', updated_at: 't' }],
      reqLogs: [[], []], accLogs: [[], []],
    });
    assert.ok(r.blockers.some(x => x.id === 'AB-REQ-A' && x.kind === 'archived_without_change_log' && x.level === 'P1'));
    assert.ok(r.blockers.some(x => x.id === 'AB-REQ-A' && x.kind === 'archived_status_mismatch'));
    assert.ok(r.blockers.some(x => x.id === 'A1' && x.kind === 'acceptance_archived_without_change_log'));
    assert.ok(r.warnings.some(x => x.id === 'A2' && x.kind === 'verified_acceptance_without_change_log' && x.level === 'WARN'));
  });

  check('R6 样本：托管块版本不一致/缺失→P0；一致→0；权威源文档缺章节→P1', () => {
    const agents = 'x\n<!-- dev-board:constraints:start -->\n> 版本：aaaa1111 ｜ 来源\n<!-- dev-board:constraints:end -->\n<!-- dev-board:custom-constraints:start -->\n<!-- dev-board:custom-constraints:end -->';
    const ok = classifyConstraints({ agentsText: agents, constraintsStatus: { version: 'aaaa1111', projects: [] } });
    assert.equal(ok.blockers.length, 0);
    const bad = classifyConstraints({ agentsText: agents, constraintsStatus: { version: 'bbbb2222', projects: [] } });
    assert.ok(bad.blockers.some(x => x.kind === 'constraints_version_mismatch' && x.level === 'P0'));
    const miss = classifyConstraints({ agentsText: '无块', constraintsStatus: { version: 'aaaa1111' } });
    assert.ok(miss.blockers.some(x => x.kind === 'constraints_block_missing'));
    const doc = classifyConstraints({ agentsText: agents, constraintsStatus: { version: 'aaaa1111', projects: [] }, authorityExists: true, authorityText: '版本：v1.0\n## 2.1\n## 2.2' });
    assert.ok(doc.blockers.some(x => x.kind === 'authority_doc_incomplete'));
  });

  check('R7 样本：引用不存在→P1；跨仓可解析→WARN；通配/占位忽略', () => {
    const documents = [{ file: 'docs/交接-P2-ZZ到C.md', text: '- 见 `docs/不存在.md:12` 与 `assets/*.json` 与 `<hash>.md`\n- 见 `tests/cross.test.mjs`' }];
    const r = classifyDeadLinks({ documents, resolve: tok => (tok === 'tests/cross.test.mjs' ? 'cross' : null) });
    assert.ok(r.blockers.some(x => x.kind === 'dead_link' && x.level === 'P1' && x.id.startsWith('docs/交接-P2-ZZ到C.md:1')));
    assert.ok(r.warnings.some(x => x.kind === 'cross_repo_unqualified'));
  });

  check('R8 样本：无 commit 哈希→P2；哈希不存在→P1；跨仓存在→WARN', () => {
    const main = new Set(['abcdef1234567890abcdef1234567890abcdef12']);
    const existsMain = h => main.has(h) || [...main].some(c => c.startsWith(h));
    const b0 = classifyCommits({ bugs: [{ id: 'b1', title: '[AB-1] x', status: 'fixed', fix_info: { change: 'x', files: [] } }], existsMain });
    assert.ok(b0.blockers.some(x => x.kind === 'fixed_missing_commit' && x.level === 'P2'));
    const b1 = classifyCommits({ bugs: [{ id: 'b2', title: '[AB-2] x', status: 'fixed', fix_info: { commit: 'deadbeef' } }], existsMain });
    assert.ok(b1.blockers.some(x => x.kind === 'commit_hash_not_found' && x.level === 'P1'));
    const b2 = classifyCommits({ bugs: [{ id: 'b3', title: '[AB-3] x', status: 'fixed', fix_info: { commits: { game: '1234567' } } }], existsMain, existsGame: h => h === '1234567', existsBoard: () => false });
    assert.equal(b2.blockers.length, 0); assert.ok(b2.warnings.some(x => x.kind === 'cross_repo_commit'));
  });
}

async function main() {
  if (!EMIT) {
    console.log(`=== delivery_gate.test.mjs（CE / AB-PLAN-99 / A205；端口约定 ${GATE_PORT}，只读 REST+工作区扫描）===`);
    console.log(`  dev-board: ${BASE}  project: ${PID}`);
  }
  const s = await collect();
  const live = evaluate(s);
  const snapshot = buildSnapshot(s, live, new Date().toISOString());

  if (EMIT) {
    const emitFileArg = process.argv.find(a => a.startsWith('--emit-file='));
    const out = JSON.stringify(snapshot, null, 1) + '\n';
    if (emitFileArg) fs.writeFileSync(emitFileArg.slice('--emit-file='.length), out, 'utf8');
    else process.stdout.write(out);
    return;
  }

  const snap = readSnapshot();

  check('REST /health 可用且无运行中阻塞（只读采集成功）', () => {
    assert.equal(s.health.status, 'ok');
  });

  check('八类规则齐备且每条阻断/告警均有合法分级与可溯源证据（REST 字段或 文件:行号）', () => {
    assert.equal(snap.rules.length, 8, '快照规则数应为 8');
    assert.deepEqual(snap.rules.map(r => r.id), RULE_DEFS.map(r => r.id));
    for (const b of [...live.blockers, ...live.warnings]) {
      assert.ok(RULE_DEFS.some(r => r.id === b.rule), `未知规则 ${b.rule}`);
      assert.ok(LEVELS.includes(b.level) || b.level === 'WARN', `非法分级 ${b.level}`);
      assert.ok(String(b.id || '').trim(), '缺 id');
      assert.ok(String(b.summary || '').trim(), `缺 summary: ${b.key}`);
      const ev = String(b.evidence || '');
      assert.ok(/(GET \/|asset-board\/tests\/|docs\/|reports\/|AGENTS\.md:\d+|git status)/.test(ev), `证据不可溯源：${b.key} => ${ev}`);
    }
    for (const def of RULE_DEFS) {
      assert.ok(live.byRule[def.id], `规则 ${def.id} 未产出`);
    }
  });

  check('快照条数不低于基线（并发放行），且未把未运行/跳过写成通过', () => {
    for (const k of ['requirements', 'acceptance', 'plans', 'bugs', 'scripts', 'test_runs', 'links']) {
      assert.ok(snap.counts[k] !== undefined, `快照缺 counts.${k}`);
      assert.ok(snap.counts[k] <= s[k === 'test_runs' ? 'runs' : k].length, `${k} 低于快照：${s[k === 'test_runs' ? 'runs' : k].length} < ${snap.counts[k]}`);
      if (snap.counts[k] < s[k === 'test_runs' ? 'runs' : k].length) console.log(`    · 并发新增 ${k}: +${s[k === 'test_runs' ? 'runs' : k].length - snap.counts[k]}`);
    }
    const clReq = s.reqLogs.reduce((n, a) => n + (a || []).length, 0);
    const clAcc = s.accLogs.reduce((n, a) => n + (a || []).length, 0);
    assert.ok(clReq >= snap.counts.change_logs.requirement, '需求 change_log 低于快照');
    assert.ok(clAcc >= snap.counts.change_logs.acceptance, '验收 change_log 低于快照');
    // 台账统计与 test_run 实际记录一致（skipped/queued 不得计入通过）
    const byPlan = {};
    for (const r of s.runs) (byPlan[r.plan_id] = byPlan[r.plan_id] || []).push(r);
    for (const p of s.plans) {
      const rs = byPlan[p.id] || [];
      const passed = rs.filter(r => r.status === 'passed').length;
      assert.equal(p.test_run_total, rs.length, `${planLabel(p)} test_run_total 与记录数不一致`);
      assert.equal(p.test_passed_total, passed, `${planLabel(p)} test_passed_total 含非 passed 记录`);
    }
  });

  check('快照判定与实测一致：判定口径、阻断/告警不静默降级、不遗漏（允许已解决或快照后并发新增）', () => {
    assert.equal(snap.schema, 'delivery-gate/1');
    assert.equal(snap.verdict.ready, snap.blockers.length === 0, '快照 verdict.ready 与 blockers 不一致');
    assert.equal(snap.verdict.blocking, snap.blockers.length, '快照 verdict.blocking 计数不一致');
    assert.equal(live.ready, live.blockers.length === 0, '实测 verdict 计算不一致');
    if (snap.verdict.ready !== live.ready) {
      assert.ok(!live.ready, `快照判定 ready 但实测出现阻断项（${live.blockers.length}）`);
      console.log('    · 实测阻断已清零（快照后并发闭环），可刷新快照为「达到交付条件」');
    }
    const liveMap = new Map(live.blockers.map(b => [b.key, b]));
    const snapKeys = new Set();
    let resolved = 0;
    for (const sb of snap.blockers) {
      snapKeys.add(sb.key);
      const cur = liveMap.get(sb.key);
      if (!cur) { resolved++; continue; }
      assert.ok(LEVEL_RANK[cur.level] >= LEVEL_RANK[sb.level], `阻断等级被静默降级：${sb.key} ${sb.level}→${cur.level}`);
      assert.equal(cur.rule, sb.rule); assert.equal(cur.id, sb.id);
    }
    let concurrentNew = 0;
    const unresolvedNew = [];
    const snapTime = snap.generated_at || '';
    for (const lb of live.blockers) {
      if (snapKeys.has(lb.key)) continue;
      const isAfter = lb.ts && snapTime && lb.ts > snapTime;
      if (isAfter) { concurrentNew++; continue; }
      unresolvedNew.push(lb.key);
    }
    assert.equal(unresolvedNew.length, 0, `快照未登记且早于快照时间的阻断项（报告与实测不一致，请刷新快照）：${unresolvedNew.join(' | ')}`);
    if (resolved) console.log(`    · 快照后已闭环阻断 ${resolved} 条`);
    if (concurrentNew) console.log(`    · 快照后并发新增阻断 ${concurrentNew} 条（updated_at 晚于快照，允许并提示刷新）`);
    // 告警同样不允许新出现未登记项
    const snapWarnKeys = new Set((snap.warnings || []).map(w => w.key));
    const newWarn = live.warnings.filter(w => !snapWarnKeys.has(w.key) && !(w.ts && snapTime && w.ts > snapTime));
    assert.equal(newWarn.length, 0, `快照未登记的告警项：${newWarn.slice(0, 5).map(w => w.key).join(' | ')}`);
  });

  check('样本规则断言（TC-99-02：八类规则分级纯函数）', () => {
    ruleFixtureTests();
  });

  check('脚本自身已登记并关联计划 AB-PLAN-99（新脚本入库）', () => {
    const mine = s.scripts.find(sc => String(sc.command || '').includes('delivery_gate.test.mjs'));
    assert.ok(mine, 'delivery_gate.test.mjs 尚未在 dev-board 脚本注册表登记');
    const link = s.links.find(l => l.script_id === mine.id && l.source_type === 'plan' && l.source_id === 'plan_72a1206a-cb7c-4809-a44f-cb42283c2ab2');
    assert.ok(link, 'delivery_gate.test.mjs 尚未关联计划 plan_72a1206a-cb7c-4809-a44f-cb42283c2ab2');
  });

  console.log(`\n判定：${live.ready ? '达到交付条件' : '未达交付条件'} —— 阻断 ${live.blockers.length} 条（P0=${live.levelCount.P0} / P1=${live.levelCount.P1} / P2=${live.levelCount.P2}），告警 ${live.warnings.length} 条`);
  for (const def of RULE_DEFS) {
    const r = live.byRule[def.id];
    console.log(`  ${def.id} 阻断 ${r.blockers.length} / 告警 ${r.warnings.length}  ${def.name.slice(0, 42)}`);
  }
  console.log(`\n${passed} 项断言通过；采集：需求 ${s.requirements.length} / 验收 ${s.acceptance.length} / 计划 ${s.plans.length} / Bug ${s.bugs.length} / 脚本 ${s.scripts.length} / test_run ${s.runs.length} / 链接 ${s.links.length}`);
}

main().catch(e => { console.error(e); process.exit(1); });
