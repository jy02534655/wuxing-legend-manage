// gate_hygiene_fix.test.mjs — 会话 CI（AB-PLAN-103 / AB-REQ-107 / A209；端口约定 5213）
// 交付门禁 R4/R7/R8 台账硬缺口清零校验器（只读：dev-board REST GET + 工作区/git 只读扫描）：
//   TC-103-01 R4：CE 报告列出的 5 个脚本文件存在、命令已登记、与归属计划关联；
//   TC-103-02 R8：26 条历史 fixed Bug 的 fix_info.commit/commits 命中真实 git 对象且既有字段保留；
//   TC-103-03 R7：17 条死链清单三类齐全、逐条溯源完整，自有报告与交接不制造新死链。
// 红线：只读不写台账与源码；不直接改 .dev-board 库；不把未运行/跳过写成通过。
// 复跑：node asset-board/tests/gate_hygiene_fix.test.mjs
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
const GATE_PORT = 5213;
const CE_REPORT = path.join(ROOT, 'reports', '交付门禁核验-2026-12-30.md');
const CI_REPORT = path.join(ROOT, 'reports', '门禁R4-R7-R8清零-2026-12-30.md');
const CI_HANDOFF = path.join(ROOT, 'docs', '交接-P2-CI到C.md');
const SIBLING_REPOS = [
  { name: 'dev-board', dir: 'E:/游戏/dev-board' },
  { name: 'game', dir: 'E:/游戏/我的传奇' },
];

const R4_EXPECT = [
  { name: 'backup_drill.test.mjs', plan: 'AB-PLAN-61', session: 'AQ', port: '5258' },
  { name: 'cross_repo_effect.test.mjs', plan: 'AB-PLAN-71', session: 'BC', port: '5245' },
  { name: 'e2e_full_flow.test.mjs', plan: 'AB-PLAN-93', session: 'BY', port: '5223' },
  { name: 'e2e_workflow_drill.test.mjs', plan: 'AB-PLAN-84', session: 'BP', port: '5232' },
  { name: 'perf_cache_diff.test.mjs', plan: 'AB-PLAN-74', session: 'BF', port: '5242' },
];

// 既有 fix_info 键（不含 CI 追加的 commit/commits），逐条断言零丢失
const R8_EXPECT = {
  'AB-001': ['date', 'files', 'verification', 'result'],
  'AB-002': ['date', 'files', 'verification', 'result'],
  'AB-003': ['date', 'files', 'verification', 'result'],
  'AB-004': ['date', 'files', 'verification', 'result'],
  'AB-005': ['date', 'files', 'verification', 'result'],
  'AB-006': ['fix_date', 'files', 'change', 'verify_cmd', 'verify_result', 'test_run'],
  'AB-007': ['fix_date', 'files', 'change', 'verify_cmd', 'verify_result', 'test_run'],
  'AB-008': ['fix_date', 'files', 'change', 'verify_cmd', 'verify_result', 'test_run'],
  'AB-009': ['fix_date', 'files', 'change', 'verify_cmd', 'verify_result', 'test_run'],
  'AB-010': ['fix_date', 'files', 'change', 'verify_cmd', 'verify_result', 'test_run'],
  'AB-012': ['fix_date', 'files', 'change', 'verify_cmd', 'verify_result', 'test_run'],
  'AB-013': ['fix_date', 'files', 'change', 'verify_cmd', 'verify_result', 'test_run'],
  'AB-014': ['fix_date', 'files', 'change', 'verify_cmd', 'verify_result', 'test_run'],
  'AB-015': ['fix_date', 'files', 'change', 'verify_cmd', 'verify_result', 'test_run'],
  'AB-016': ['fix_date', 'files', 'change', 'verify_cmd', 'verify_result', 'test_run'],
  'AB-017': ['fix_date', 'files', 'change', 'verify_cmd', 'verify_result', 'test_run'],
  'AB-018': ['fix_date', 'files', 'change', 'verify_cmd', 'verify_result', 'test_run'],
  'AB-019': ['fix_date', 'files', 'change', 'verify_cmd', 'verify_result', 'test_run'],
  'AB-020': ['date', 'files', 'verification', 'result'],
  'AB-021': ['fix_date', 'files', 'change', 'verify_cmd', 'verify_result', 'test_run'],
  'AB-022': ['fix_date', 'files', 'change', 'verify_cmd', 'verify_result', 'test_run'],
  'AB-023': ['fix_date', 'files', 'change', 'verify_cmd', 'verify_result', 'test_run'],
  'AB-024': ['fix_date', 'files', 'change', 'verify_cmd', 'verify_result', 'test_run'],
  'AB-039': ['fix_date', 'change', 'files', 'verify_cmd', 'verify_result', 'test_run'],
  'AB-041': ['date', 'files', 'fix', 'verify'],
  'bug_091675a6': ['date', 'action', 'files', 'verification', 'result'],
};

// 逐条内容匹配的主提交（主仓真实对象，经 git show diff 核实）
const R8_COMMIT = {
  'AB-001': '759baa7fb500a2fbd35749d1391d7eda4d5b6b78',
  'AB-002': '759baa7fb500a2fbd35749d1391d7eda4d5b6b78',
  'AB-003': '759baa7fb500a2fbd35749d1391d7eda4d5b6b78',
  'AB-004': '759baa7fb500a2fbd35749d1391d7eda4d5b6b78',
  'AB-005': '759baa7fb500a2fbd35749d1391d7eda4d5b6b78',
  'AB-020': '759baa7fb500a2fbd35749d1391d7eda4d5b6b78',
  'AB-006': '2f6a112b9cb3dda98a7b8d84a2129806296c7df8',
  'AB-007': '2f6a112b9cb3dda98a7b8d84a2129806296c7df8',
  'AB-008': '2f6a112b9cb3dda98a7b8d84a2129806296c7df8',
  'AB-012': '2f6a112b9cb3dda98a7b8d84a2129806296c7df8',
  'AB-013': '2f6a112b9cb3dda98a7b8d84a2129806296c7df8',
  'AB-009': '098cd93140e45fbc32c60e2be1d74cd0d74efe50',
  'AB-010': '098cd93140e45fbc32c60e2be1d74cd0d74efe50',
  'AB-018': '098cd93140e45fbc32c60e2be1d74cd0d74efe50',
  'AB-014': '60ce1c49d9adf55fbc773958a297330bcebb3b6b',
  'AB-015': '60ce1c49d9adf55fbc773958a297330bcebb3b6b',
  'AB-016': '60ce1c49d9adf55fbc773958a297330bcebb3b6b',
  'AB-017': '60ce1c49d9adf55fbc773958a297330bcebb3b6b',
  'AB-019': '60ce1c49d9adf55fbc773958a297330bcebb3b6b',
  'AB-022': 'ccbe30ab91786962814437f085b16ae5841ed75c',
  'AB-023': 'ccbe30ab91786962814437f085b16ae5841ed75c',
  'AB-024': 'ccbe30ab91786962814437f085b16ae5841ed75c',
  'AB-021': '1937d69edb2e729760276b758106de9688bd39fb',
  'AB-039': '8319573b6be6f6b1ad9c38e409ca37fd34d84f6d',
  'AB-041': '7e429b735aad070768a09c96e178b4be118fd7ba',
  'bug_091675a6': '0f754246b4f776b11cba6fce804bb27da6d52793',
};

let passed = 0;
function check(name, fn) {
  try { fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; throw e; }
}
async function getJson(p) {
  const r = await fetch(BASE + p);
  const j = await r.json();
  assert.equal(r.status, 200, `GET ${p} HTTP ${r.status}`);
  assert.equal(j.success, true, `GET ${p} success=false`);
  return j.data;
}
function gitCommitSet(repoDir) {
  try {
    return new Set(execFileSync('git', ['log', '--format=%H'], { cwd: repoDir, encoding: 'utf8' }).split(/\s+/).filter(Boolean));
  } catch { return new Set(); }
}
function existsIn(set, h) {
  const short7 = new Set([...set].map(c => c.slice(0, 7)));
  return set.has(h) || short7.has(h.slice(0, 7)) || [...set].some(c => c.startsWith(h));
}
function readCeSnapshot() {
  const SNAP_START = '<!-- delivery-gate-snapshot:start -->';
  const t = fs.readFileSync(CE_REPORT, 'utf8');
  const a = t.indexOf(SNAP_START);
  const b = t.indexOf('<!-- delivery-gate-snapshot:end -->');
  assert.ok(a >= 0 && b > a, 'CE 报告缺少 delivery-gate-snapshot 机器可读块');
  return JSON.parse(t.slice(a + SNAP_START.length, b).trim().replace(/^```json\s*/, '').replace(/\s*```$/, '').trim());
}
function deadLinkTokens(text) {
  return (String(text || '').match(/(?:asset-board\/|docs\/|reports\/|tests\/|web\/src\/|server\/src\/|scripts\/)[A-Za-z0-9_\-\u4e00-\u9fa5./]+/g) || [])
    .map(t => t.replace(/[`，。；：、）)】,.;:*]+$/g, ''))
    .filter(t => /\.(md|mjs|js|vue|json|py|gd|sh|bat|css|html)$/.test(t))
    .filter(t => !/[*<>…]|\.\.\./.test(t))
    .filter(t => !/^(scripts|resources|tests\/unit)\//.test(t));
}

async function main() {
  console.log(`=== gate_hygiene_fix.test.mjs（CI / AB-PLAN-103 / A209；端口约定 ${GATE_PORT}，只读 REST + git）===`);
  console.log(`  dev-board: ${BASE}  project: ${PID}`);
  const snap = readCeSnapshot();
  const [scripts, links, bugs, plans] = await Promise.all([
    getJson('/scripts'), getJson('/links'), getJson('/bugs'), getJson('/plans'),
  ]);
  const mine = a => a.filter(x => x.project_id === PID);
  const myScripts = mine(scripts), myLinks = mine(links), myBugs = mine(bugs), myPlans = mine(plans);
  const planById = Object.fromEntries(myPlans.map(p => [p.id, p]));
  const gitSets = {
    main: gitCommitSet(ROOT),
    board: gitCommitSet(SIBLING_REPOS[0].dir),
    game: gitCommitSet(SIBLING_REPOS[1].dir),
  };

  // TC-103-01：R4 脚本入库、命令、计划关联与文件语法
  check('TC-103-01 R4：CE 列出的 5 个脚本文件存在、命令已登记且关联归属计划', () => {
    for (const it of R4_EXPECT) {
      const fp = path.join(AB, 'tests', it.name);
      assert.ok(fs.existsSync(fp), `文件不存在：${fp}`);
      const s = myScripts.find(x => String(x.command || '').includes(it.name));
      assert.ok(s, `${it.name} 未在 dev-board 脚本注册表登记`);
      assert.ok(fs.existsSync(path.join(AB, 'tests', it.name)), `${it.name} 命令路径无效`);
      const ls = myLinks.filter(l => l.script_id === s.id && l.source_type === 'plan');
      assert.ok(ls.length > 0, `${it.name}(${s.id}) 未关联任何计划`);
      assert.ok(ls.some(l => String(planById[l.source_id]?.title || '').includes(it.plan)),
        `${it.name} 未关联归属计划 ${it.plan}（实际：${ls.map(l => planById[l.source_id]?.title).join('; ')}）`);
      const header = fs.readFileSync(fp, 'utf8').slice(0, 1200);
      assert.ok(header.includes(it.session) && header.includes(it.plan) && header.includes(it.port),
        `${it.name} 头部注释与归属会话/计划/端口不一致`);
    }
    const ceR4Names = snap.blockers.filter(b => b.rule === 'R4' && b.kind === 'script_not_registered').map(b => b.id);
    assert.equal(ceR4Names.length, 5, 'CE 快照 R4 基线应为 5');
    for (const name of ceR4Names) assert.ok(myScripts.some(s => String(s.command || '').includes(name)), `CE 基线脚本仍未入库：${name}`);
  });

  // TC-103-02：R8 哈希真实性与既有字段保留（按 CE 证据中的精确 bug id 定位，避免标题重号歧义）
  check('TC-103-02 R8：26 条 fixed Bug 的 fix_info.commit/commits 命中真实 git 对象且既有字段零丢失', () => {
    const ceR8Items = snap.blockers.filter(b => b.rule === 'R8' && b.level === 'P2' && b.kind === 'fixed_missing_commit');
    const ceR8 = ceR8Items.map(b => b.id);
    assert.equal(ceR8.length, 26, 'CE 快照 R8 P2 基线应为 26');
    assert.deepEqual(Object.keys(R8_EXPECT).sort(), [...ceR8].sort(), 'CI 校验清单与 CE 26 条基线不一致');
    const bugById = Object.fromEntries(myBugs.map(x => [x.id, x]));
    for (const item of ceR8Items) {
      const key = item.id;
      const m = String(item.evidence || '').match(/id=([a-z0-9_\-]+)/);
      assert.ok(m, `${key} CE 证据缺精确 bug id`);
      const b = bugById[m[1]];
      assert.ok(b, `Bug 未找到：${key}`);
      assert.equal(b.status, 'fixed', `${key} 状态不再是 fixed`);
      const fi = b.fix_info;
      assert.ok(fi && typeof fi === 'object', `${key} fix_info 非对象`);
      assert.match(String(fi.commit || ''), /^[0-9a-f]{7,40}$/, `${key} 缺合法 fix_info.commit`);
      assert.ok(Array.isArray(fi.commits) && fi.commits.length > 0, `${key} 缺 fix_info.commits`);
      assert.ok(fi.commits.includes(fi.commit), `${key} commit 不在 commits 数组内`);
      assert.equal(fi.commit, R8_COMMIT[key], `${key} 主提交与 fix_info 修复内容不匹配`);
      for (const h of [fi.commit, ...fi.commits]) {
        assert.match(String(h), /^[0-9a-f]{7,40}$/, `${key} 非法哈希 ${h}`);
        assert.ok(existsIn(gitSets.main, h) || existsIn(gitSets.board, h) || existsIn(gitSets.game, h),
          `${key} 哈希在三仓 git 对象中均不存在：${h}`);
      }
      for (const k of R8_EXPECT[key]) {
        assert.ok(k in fi, `${key} 既有 fix_info.${k} 丢失`);
        assert.ok(fi[k] !== '' && fi[k] != null, `${key} 既有 fix_info.${k} 为空`);
      }
    }
  });

  // TC-103-03：R7 清单完整性与自有产出零新死链
  check('TC-103-03 R7：17 条死链三类清单完整，自有报告与交接不制造新死链', () => {
    assert.ok(fs.existsSync(CI_REPORT), 'CI 报告不存在');
    assert.ok(fs.existsSync(CI_HANDOFF), 'CI 交接件不存在');
    const report = fs.readFileSync(CI_REPORT, 'utf8');
    const handoff = fs.readFileSync(CI_HANDOFF, 'utf8');
    for (const [cat, n] of [['可直接修复', 1], ['需责任会话确认', 6], ['历史引用加注', 10]]) {
      assert.ok(report.includes(`### 4.${['可直接修复', '需责任会话确认', '历史引用加注'].indexOf(cat) + 1} ${cat}（${n} 条）`), `报告缺少分类「${cat}（${n} 条）」`);
    }
    assert.ok(report.includes('合计 **17** 条'), '报告未给出 17 条合计');
    const ceR7 = snap.blockers.filter(b => b.rule === 'R7' && b.kind === 'dead_link').map(b => b.id);
    assert.equal(ceR7.length, 17, 'CE 快照 R7 基线应为 17');
    for (const id of ceR7) assert.ok(report.includes(`\`${id}\``), `报告漏列死链 ${id}`);
    // R7 扫描器同源口径：自有产出不得包含不存在的路径 token
    for (const [name, text] of [['CI 报告', report], ['CI 交接', handoff]]) {
      for (const tok of deadLinkTokens(text)) {
        const p = tok.replace(/^asset-board\//, '');
        const found = [path.join(ROOT, tok), path.join(AB, p), ...SIBLING_REPOS.map(s => path.join(s.dir, tok))].some(f => fs.existsSync(f));
        assert.ok(found, `${name} 出现新死链：${tok}`);
      }
    }
  });

  console.log(`=== 全部 ${passed} 项断言通过，exit 0 ===`);
}

main().catch(e => { console.error(String(e.stack || e)); process.exit(1); });
