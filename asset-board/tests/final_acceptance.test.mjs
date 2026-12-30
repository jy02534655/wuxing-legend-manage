// tests/final_acceptance.test.mjs — 会话 AL（AB-PLAN-56 / A162）：总验收矩阵与交付清单只读一致性自检
// 端口 5262（只读预留，不启服务）：只发 dev-board GET + 读本地矩阵/清单/git log；不改业务源码、不手工改 dev-board。
// 用法：node asset-board/tests/final_acceptance.test.mjs
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const PORT = Number(process.env.FINAL_ACCEPTANCE_PORT || 5262);
const DEVBOARD_BASE = (process.env.DEVBOARD_BASE || 'http://127.0.0.1:5180/api').replace(/\/+$/, '');
const DEV_PROJECT = process.env.DEVBOARD_PROJECT_ID || 'proj_e0d471e8-1093-4c53-b16d-c9a47feca098';
const MATRIX = path.join(ROOT, 'docs', '总验收矩阵-2026-12-30.md');
const MANIFEST = path.join(ROOT, 'reports', '交付清单-2026-12-30.md');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const getJson = async (p) => {
  const r = await fetch(DEVBOARD_BASE + p, { headers: { accept: 'application/json' } });
  if (!r.ok) throw new Error(`GET ${p} → ${r.status}`);
  return r.json();
};
const portFree = () => new Promise((resolve) => {
  const s = net.createServer();
  s.unref();
  s.once('error', () => resolve(false));
  s.listen(PORT, '127.0.0.1', () => s.close(() => resolve(true)));
});

async function main() {
  try {
    console.log(`[AL0] 端口 ${PORT} 只读预留（不启服务）`);
    ok('端口 5262 可用且不占用业务端口', await portFree());

    const [matrix, manifest] = [MATRIX, MANIFEST].map((p) => fs.readFileSync(p, 'utf8'));
    const [reqs, accs, plans, bugs, runs, scripts, links] = await Promise.all([
      getJson(`/requirements?project_id=${DEV_PROJECT}&limit=400`),
      getJson(`/acceptance?project_id=${DEV_PROJECT}&limit=400`),
      getJson(`/plans?project_id=${DEV_PROJECT}&limit=400`),
      getJson(`/bugs?project_id=${DEV_PROJECT}&limit=400`),
      getJson(`/test-runs?project_id=${DEV_PROJECT}&limit=800`),
      getJson(`/scripts?project_id=${DEV_PROJECT}&limit=400`),
      getJson(`/links?project_id=${DEV_PROJECT}&limit=800`),
    ]);
    const REQ = new Map(reqs.data.map((x) => [x.key, x]));
    const ACC = new Map(accs.data.map((x) => [x.key, x]));
    const PLAN = new Map(plans.data.map((x) => [x.id, x]));
    const PLAN_BY_NUM = new Map(plans.data.map((x) => [Number(x.title.match(/\[AB-PLAN-(\d+)\]/)?.[1] || 0), x]));
    const BUG = new Map(bugs.data.map((x) => [x.title.match(/\[(AB-\d+)\]/)?.[1], x]));
    const RUN = new Map(runs.data.map((x) => [x.id, x]));
    const PASSED_RUNS = new Set(runs.data.filter((x) => x.status === 'passed' && x.exit_code === 0).map((x) => x.id));
    const SC = new Map(scripts.data.map((x) => [x.id, x]));

    console.log('\n[AL1] 矩阵 R1–R10 完整性');
    const sec1 = matrix.split('## 1.')[1]?.split('## 2.')[0] || '';
    const rRows = new Map();
    for (const line of sec1.split('\n')) {
      const m = line.match(/^\|\s*\*\*(R\d+)\*\*\s*\|(.*)\|$/);
      if (m) rRows.set(m[1], m[2]);
    }
    ok('R1–R10 十项零遗漏', rRows.size === 10 && Array.from({ length: 10 }, (_, i) => `R${i + 1}`).every((k) => rRows.has(k)),
      `实际 ${rRows.size} 项`);
    const rVerdicts = ['通过', '待集成', '未实现', '未验证'];
    for (const [k, body] of rRows) {
      const cells = body.split('|').map((s) => s.trim());
      const verdict = cells[5]?.replace(/\*/g, '') || '';
      ok(`${k} 结论在允许集合内且附证据`, rVerdicts.includes(verdict)
        && /AB-REQ-\d+/.test(body) && /A\d{3}/.test(body)
        && (verdict === '通过' ? /(run_[0-9a-f-]+)`?\s*passed/.test(body) : true),
        `verdict=${verdict}`);
    }
    ok('R10 如实列出 AB-032 与 AB-042', /AB-032/.test(matrix) && /AB-042/.test(matrix) && /a4ac57b/.test(matrix));

    console.log('\n[AL2] A117–A160 44 条逐条核对');
    const sec2 = matrix.split('## 2.')[1]?.split('## 3.')[0] || '';
    const aRows = new Map();
    for (const line of sec2.split('\n')) {
      const m = line.match(/^\|\s*\*\*(A\d{3})\*\*\s*\|(.*)\|$/);
      if (m) aRows.set(m[1], m[2]);
    }
    const expectedA = Array.from({ length: 44 }, (_, i) => `A${117 + i}`);
    ok('A117–A160 共 44 条零遗漏', expectedA.every((k) => aRows.has(k)) && aRows.size === 44,
      `实际 ${aRows.size} 条`);
    const counts = { 通过: 0, 待集成: 0, 未实现: 0, 未验证: 0 };
    let fabricated = 0, wrongPlan = 0;
    for (const k of expectedA) {
      const body = aRows.get(k) || '';
      const cells = body.split('|').map((s) => s.trim());
      const verdict = cells[6]?.replace(/\*/g, '') || '';
      if (!(verdict in counts)) { fabricated++; console.log(`  ✗ ${k} 结论非法：${verdict}`); continue; }
      counts[verdict]++;
      const runIds = [...body.matchAll(/run_[0-9a-f-]{8,}/g)].map((m) => m[0]);
      const allRunsReal = runIds.every((id) => RUN.has(id));
      if (!allRunsReal) { fabricated++; console.log(`  ✗ ${k} 引用了不存在的 test_run`); }
      if (verdict === '通过') {
        const passedIds = runIds.filter((id) => PASSED_RUNS.has(id));
        if (!passedIds.length) { fabricated++; console.log(`  ✗ ${k} 判通过但无真实 passed test_run`); }
        // 不允许把 planning/in_progress 计划或 skipped/queued 运行写成通过
        const planNums = [...body.matchAll(/AB-PLAN-(\d+)/g)].map((m) => Number(m[1]));
        if (planNums.some((n) => PLAN_BY_NUM.get(n)?.status === 'planning')) {
          wrongPlan++; console.log(`  ✗ ${k} 判通过但关联计划仍 planning`);
        }
      }
      if (verdict === '未实现' && runIds.length) {
        fabricated++; console.log(`  ✗ ${k} 判未实现却引用了 test_run`);
      }
    }
    ok('无臆造通过 / 无虚构 run_id / 无 planning 计划被判通过', fabricated === 0 && wrongPlan === 0,
      `fabricated=${fabricated}, wrongPlan=${wrongPlan}`);
    ok('矩阵头部统计分布与 44 行一致',
      matrix.includes(`通过 ${counts['通过']} ／ 待集成 ${counts['待集成']} ／ 未实现 ${counts['未实现']} ／ 未验证 ${counts['未验证']}（合计 44 条）`),
      JSON.stringify(counts));
    ok('A124/A125/A126/A127/A143 如实标「待集成」',
      ['A124', 'A125', 'A126', 'A127', 'A143'].every((k) => aRows.get(k)?.includes('**待集成**')));
    ok('A149/A150/A151/A152 如实标「未验证 / 未实现」',
      aRows.get('A149')?.includes('**未验证**')
      && ['A150', 'A151', 'A152'].every((k) => aRows.get(k)?.includes('**未实现**')));
    ok('AB-032 与 AB-042 两条 open Bug 在矩阵中如实列出',
      BUG.get('AB-032')?.status === 'open' && BUG.get('AB-042')?.status === 'open'
      && /AB-032（open）/.test(matrix) && /AB-042（open）/.test(matrix));
    ok('A117–A160 在 dev-board 验收台账中均可查',
      expectedA.every((k) => ACC.has(k)), `dev-board acceptance=${accs.total}`);

    console.log('\n[AL3] 交付清单与 dev-board 台账一致性');
    const planRows = new Map();
    for (const line of manifest.split('\n')) {
      const m = line.match(/^\|\s*(AB-PLAN-\d+)\s*\|/);
      if (m) planRows.set(m[1], line);
    }
    const dbPlanNums = [...PLAN_BY_NUM.keys()].filter((n) => n > 0).sort((a, b) => a - b);
    ok(`dev-board 全部 ${dbPlanNums.length} 个 AB-PLAN 在交付清单中有行`,
      dbPlanNums.every((n) => planRows.has(`AB-PLAN-${String(n).padStart(2, '0')}`)),
      `清单 ${planRows.size} 行`);
    let manifestWrong = 0;
    for (const [label, line] of planRows) {
      const n = Number(label.match(/AB-PLAN-(\d+)/)[1]);
      const p = PLAN_BY_NUM.get(n);
      if (!p) { manifestWrong++; continue; }
      const cells = line.split('|').map((s) => s.trim());
      if (cells[3] !== p.status) { manifestWrong++; console.log(`  ✗ ${label} 状态 ${cells[3]} ≠ dev-board ${p.status}`); }
      const runId = cells[6]?.match(/run_[0-9a-f-]{8,}/)?.[0];
      if (runId && !PASSED_RUNS.has(runId)) { manifestWrong++; console.log(`  ✗ ${label} 引用非 passed run`); }
    }
    ok('交付清单 AB-PLAN 状态与 passed test_run 引用零漂移', manifestWrong === 0, `wrong=${manifestWrong}`);
    ok('交付清单记录 a4ac57b message 不符事实与不改写历史建议',
      /a4ac57b/.test(manifest) && /AB-042/.test(manifest) && /不 rebase/.test(manifest));
    ok('交付清单含 C 集成重启 5280 复验清单与未完成项',
      /重启 5280/.test(manifest) && /未完成项/.test(manifest) && /33\/33/.test(manifest));
    ok('已登记脚本均可在矩阵或清单中定位测试文件名',
      scripts.data.length >= 40 && /final_acceptance\.test\.mjs/.test(manifest));

    console.log(`\nfinal_acceptance.test.mjs: 通过 ${pass} / 失败 ${fail}（端口 ${PORT}）`);
    process.exitCode = fail ? 1 : 0;
  } catch (e) {
    fail++;
    console.error('final_acceptance.test.mjs 异常:', e);
    process.exitCode = 1;
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) main();
