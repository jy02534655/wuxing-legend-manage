// regression.js — 发布后回归钩子（设计文档 §6.7）
// 发布成功后异步跑一次 sim 冒烟：`python -B tools/sim/run_sim.py resources/data/sim/<场景>.json`，
// 进程退出码即判据：0 通过 / 1 失败 / 2 环境错误（降级 skipped）/ 124·125 超时（失败）。
// 结果写 publish_job.verify_status / verify_report / verify_cmd。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { newId, nowIso, logChange } from './db.js';

const GROUP = '发布/回归';

// 系统配置（不来自源文件）：缺失时补默认值，存在时不覆盖用户修改
export const REGRESSION_DEFAULTS = [
  { key: 'publish.regression.mode', label: '发布后回归模式', value_type: 'string', value: 'smoke', description: 'off=不跑；smoke=按发布范围选 1 个冒烟场景；full=跑全部场景' },
  { key: 'publish.regression.timeout_sec', label: '回归超时（秒）', value_type: 'int', value: 600, description: '超时判失败（退出码 124）' },
  { key: 'publish.regression.scenarios', label: '回归场景（覆盖）', value_type: 'json', value: [], description: '为空时按范围自动选：动到 drops / cards / shops → town_smoke_chain；只动 items / balance → human_smoke' },
  { key: 'publish.regression.python', label: 'Python 解释器', value_type: 'string', value: 'python', description: '运行 tools/sim/run_sim.py 的解释器' },
  { key: 'publish.regression.sim_root', label: 'sim 工具目录', value_type: 'string', value: 'tools/sim', description: '相对项目根目录' },
  { key: 'publish.regression.runner', label: '自定义回归命令（已废弃，不再生效）', value_type: 'string', value: '', description: '已废弃：为消除配置驱动任意进程执行高危（CN-R1），runner 覆盖不再被 buildCommand 使用；回归固定走 python -B <sim_root>/run_sim.py <场景>' },
];

export function ensureRegressionConfig(project, db) {
  for (const c of REGRESSION_DEFAULTS) {
    if (!db.prepare('SELECT key FROM config_def WHERE key=?').get(c.key)) {
      db.prepare(`INSERT INTO config_def (key,group_key,label,value_type,schema_json,default_value,description,source_path) VALUES (?,?,?,?,?,?,?,?)`)
        .run(c.key, GROUP, c.label, c.value_type, JSON.stringify(c.value_type === 'json' ? {} : { type: c.value_type }), JSON.stringify(c.value), c.description, '');
    }
    if (!db.prepare('SELECT id FROM config_item WHERE project_id=? AND key=?').get(project.id, c.key)) {
      db.prepare(`INSERT INTO config_item (id,project_id,key,group_key,value,status,version,source_hash,updated_at,updated_by) VALUES (?,?,?,?,?,?,?,?,?,?)`)
        .run(newId('cfg_'), project.id, c.key, GROUP, JSON.stringify(c.value), 'published', 1, '', nowIso(), 'system');
    }
  }
}

export function regressionConfig(db) {
  const out = {};
  for (const c of REGRESSION_DEFAULTS) out[c.key.slice('publish.regression.'.length)] = c.value;
  for (const row of db.prepare(`SELECT key, value FROM config_item WHERE key LIKE 'publish.regression.%'`).all()) {
    try { out[row.key.slice('publish.regression.'.length)] = JSON.parse(row.value); } catch { /* 保留默认值 */ }
  }
  return {
    mode: ['off', 'smoke', 'full'].includes(out.mode) ? out.mode : 'smoke',
    timeout_sec: Number(out.timeout_sec) > 0 ? Number(out.timeout_sec) : 600,
    scenarios: Array.isArray(out.scenarios) ? out.scenarios.filter((x) => typeof x === 'string' && x) : [],
    python: String(out.python || 'python'),
    sim_root: String(out.sim_root || 'tools/sim').replace(/[\\/]+$/, ''),
    runner: String(out.runner || '').trim(),
  };
}

// CN-R1 高危消除：解释器只能是裸名称（无路径分隔符/盘符/..），sim_root 必须是项目内相对路径（无绝对路径/..）。
// 出现 shell 元字符一律拒绝；runner 覆盖已废弃，不再参与命令拼装。
const SHELL_META = /[;&|`$(){}[\]<>!~*?\\]/;
export function assertSafeInterpreter(name) {
  const v = String(name || '').trim();
  if (!v) return 'python';
  if (/[/\\:]/.test(v) || v.includes('..') || SHELL_META.test(v)) {
    throw new Error(`回归解释器非法（含路径/../shell 元字符），已拒绝：${v}`);
  }
  return v;
}
export function assertSafeSimRoot(root) {
  const v = String(root || '').trim().replace(/[\\/]+$/, '');
  if (!v) return 'tools/sim';
  if (/^[a-zA-Z]:/.test(v) || v.startsWith('/') || v.includes('..') || SHELL_META.test(v)) {
    throw new Error(`sim_root 非法（绝对路径/../shell 元字符），已拒绝：${v}`);
  }
  return v;
}

// 发布范围 → 场景选择：动到 drops / cards / shops 走整链，其余走 human_smoke
const CHAIN_CATEGORIES = new Set(['card', 'shop', 'prob_table', 'card_pool']);
export function pickScenarios(projectPath, cfg, scope = {}) {
  if (cfg.scenarios.length) return cfg.scenarios;
  const dir = path.join(projectPath, 'resources', 'data', 'sim');
  const exists = (n) => fs.existsSync(path.join(dir, `${n}.json`));
  if (cfg.mode === 'full') {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).filter((n) => !/watchdog|stall/.test(n)).sort();
  }
  const cats = new Set(scope.categories || []);
  if (scope.category) cats.add(scope.category);
  const want = [...cats].some((c) => CHAIN_CATEGORIES.has(c)) ? 'town_smoke_chain' : 'human_smoke';
  return exists(want) ? [want] : [];
}

export function buildCommand(projectPath, cfg, scenario) {
  const scenarioRel = `resources/data/sim/${scenario}.json`;
  if (!fs.existsSync(path.join(projectPath, scenarioRel))) return null;
  const python = assertSafeInterpreter(cfg.python);
  const simRoot = assertSafeSimRoot(cfg.sim_root);
  const scriptRel = `${simRoot}/run_sim.py`;
  if (!fs.existsSync(path.join(projectPath, scriptRel))) return null;
  const args = ['-B', scriptRel, scenarioRel];
  return { bin: python, args, display: `${python} ${args.join(' ')}` };
}

function killTree(child) {
  try {
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
    else child.kill('SIGKILL');
  } catch { /* noop */ }
}

function runProcess(run, cwd, timeoutMs) {
  return new Promise((resolve) => {
    const started = Date.now();
    let child;
    try {
      child = spawn(run.bin, run.args, { cwd, env: { ...process.env }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      resolve({ code: -1, spawnError: String((e && e.message) || e), out: '', duration_ms: 0 });
      return;
    }
    let out = '';
    const push = (d) => { out += d.toString(); if (out.length > 20000) out = out.slice(-20000); };
    child.stdout.on('data', push);
    child.stderr.on('data', push);
    let timedOut = false;
    let done = false;
    const finish = (r) => { if (done) return; done = true; clearTimeout(timer); resolve(r); };
    const timer = setTimeout(() => { timedOut = true; killTree(child); }, timeoutMs);
    child.on('error', (e) => finish({ code: -1, spawnError: String((e && e.message) || e), out, duration_ms: Date.now() - started }));
    child.on('close', (code, signal) => finish({ code: timedOut ? 124 : code, signal, out, timedOut, duration_ms: Date.now() - started }));
  });
}

// 退出码 → verify_status（仅 0 记 passed；2 是环境错误，降级 skipped 不阻断发布）
export function statusOfExit(code, spawnError) {
  if (spawnError) return 'skipped';
  if (code === 0) return 'passed';
  if (code === 2) return 'skipped';
  return 'failed';
}

function extractReportPath(out) {
  const m = [...String(out || '').matchAll(/([A-Za-z]:)?[^\s"']*report\.json/g)];
  return m.length ? m[m.length - 1][0] : '';
}

/**
 * 跑回归并写回 publish_job。返回 { job_id, verify_status, verify_report, verify_cmd }。
 * opts.scenarios 可临时覆盖场景（重跑时用）。
 */
export async function runRegression(project, db, jobId, opts = {}) {
  const job = db.prepare('SELECT * FROM publish_job WHERE project_id=? AND id=?').get(project.id, jobId);
  if (!job) throw new Error(`发布记录不存在：${jobId}`);
  ensureRegressionConfig(project, db);
  const cfg = regressionConfig(db);
  const scope = JSON.parse(job.scope || '{}');
  const base = { job_id: jobId, mode: cfg.mode, started_at: nowIso() };

  const finish = (status, report, cmd = '') => {
    db.prepare('UPDATE publish_job SET verify_status=?, verify_report=?, verify_cmd=? WHERE id=?').run(status, JSON.stringify(report), cmd, jobId);
    logChange(db, project.id, 'publish', jobId, 'regression', { status, exit_code: report.exit_code ?? null, scenarios: report.scenarios || [] }, 'system');
    return { job_id: jobId, verify_status: status, verify_report: report, verify_cmd: cmd };
  };

  if (cfg.mode === 'off') return finish('skipped', { ...base, reason: 'publish.regression.mode=off', scenarios: [] });
  const scenarios = Array.isArray(opts.scenarios) && opts.scenarios.length ? opts.scenarios : pickScenarios(project.path, cfg, scope);
  if (!scenarios.length) return finish('skipped', { ...base, reason: '没有可运行的场景（resources/data/sim 下找不到对应文件）', scenarios: [] });
  let run;
  try {
    run = buildCommand(project.path, cfg, scenarios[0]);
  } catch (e) {
    return finish('failed', { ...base, scenarios, status: 'failed', exit_code: -1, reason: String((e && e.message) || e), finished_at: nowIso() }, '');
  }
  if (!run) return finish('skipped', { ...base, reason: `找不到 ${cfg.sim_root}/run_sim.py 或场景文件`, scenarios }, '');

  const running = { ...base, scenarios };
  db.prepare('UPDATE publish_job SET verify_status=?, verify_report=?, verify_cmd=? WHERE id=?').run('running', JSON.stringify(running), run.display, jobId);

  const r = await runProcess(run, project.path, cfg.timeout_sec * 1000);
  const status = statusOfExit(r.code, r.spawnError);
  const report = {
    ...running,
    status,
    exit_code: r.code,
    signal: r.signal || null,
    timed_out: !!r.timedOut,
    duration_ms: r.duration_ms,
    report_path: extractReportPath(r.out),
    spawn_error: r.spawnError || '',
    reason: r.spawnError ? `无法启动 ${run.bin}：${r.spawnError}` : r.code === 2 ? '环境错误（找不到 Godot / 场景缺失），已降级为 skipped' : r.timedOut ? `超时 ${cfg.timeout_sec}s` : '',
    stdout_tail: String(r.out || '').slice(-4000),
    finished_at: nowIso(),
  };
  return finish(status, report, run.display);
}
