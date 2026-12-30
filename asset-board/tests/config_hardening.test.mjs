// tests/config_hardening.test.mjs — 会话 CS（AB-PLAN-113 / A219）：CN-R1 高危任意进程执行消除 + CN-R8 系统配置写保护
// 用法：node asset-board/tests/config_hardening.test.mjs（自起临时服务，端口 5203，临时项目副本，不写真实游戏仓）
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PORT = Number(process.env.CONFIG_HARDENING_PORT || 5203);
const BASE = `http://127.0.0.1:${PORT}`;
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-config-hardening-'));
const PROJECT_PATH = path.join(DATA_DIR, 'proj');
const SAVE_DIR = path.join(DATA_DIR, 'saves');

function copyTree(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    const d = path.join(dest, e.name);
    if (e.isDirectory()) copyTree(s, d);
    else if (e.isSymbolicLink()) { try { fs.symlinkSync(fs.readlinkSync(s), d); } catch { /* noop */ } }
    else fs.copyFileSync(s, d);
  }
}

fs.mkdirSync(path.join(PROJECT_PATH, 'resources'), { recursive: true });
fs.mkdirSync(SAVE_DIR, { recursive: true });
copyTree(path.join(SOURCE_PROJECT, 'resources', 'data'), path.join(PROJECT_PATH, 'resources', 'data'));
try {
  fs.symlinkSync(path.join(SOURCE_PROJECT, 'assets'), path.join(PROJECT_PATH, 'assets'), process.platform === 'win32' ? 'junction' : 'dir');
} catch { /* noop */ }
fs.mkdirSync(path.join(PROJECT_PATH, 'scripts', 'core'), { recursive: true });
try {
  fs.copyFileSync(
    path.join(SOURCE_PROJECT, 'scripts', 'core', 'g_original_monster_table.gd'),
    path.join(PROJECT_PATH, 'scripts', 'core', 'g_original_monster_table.gd'),
  );
} catch { /* noop */ }

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const j = async (method, p, body) => {
  const r = await fetch(BASE + p, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = null;
  try { data = await r.json(); } catch { data = { success: false, raw: await r.text().catch(() => '') }; }
  return { status: r.status, ...data };
};

async function main() {
  const srv = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(ROOT, 'server'),
    env: {
      ...process.env,
      PORT: String(PORT),
      ASSETBOARD_DATA_DIR: DATA_DIR,
      ASSETBOARD_SAVE_DIR: SAVE_DIR,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let srvLog = '';
  srv.stdout.on('data', (d) => { srvLog += d; });
  srv.stderr.on('data', (d) => { srvLog += d; });

  try {
    let health = null;
    for (let i = 0; i < 40; i++) {
      try { health = await j('GET', '/api/health'); break; } catch { await sleep(250); }
    }
    ok('服务已启动（5203）', health && health.success === true, srvLog.slice(0, 200));
    if (!health) throw new Error('服务未启动：' + srvLog);

    const reg = await j('POST', '/api/projects', { name: '配置加固测试项目', path: PROJECT_PATH });
    ok('临时项目登记成功', reg.success === true && !!reg.data.id, JSON.stringify(reg).slice(0, 200));
    const pid = reg.data.id;
    const q = `?project=${encodeURIComponent(pid)}`;

    console.log('\n[C0] 临时项目全量导入（真实数据夹具，建立可写配置）');
    const imp = await j('POST', `/api/projects/${pid}/import`, {});
    ok('导入成功', imp.success === true, JSON.stringify({ errors: imp.data && imp.data.errors }).slice(0, 240));

    // ─────────────── CN-R8：系统配置键写保护（PUT/rollback） ───────────────
    console.log('\n[C1] CN-R8 系统配置键 PUT/rollback 一律拒绝');
    const sysKeys = ['publish.regression.runner', 'publish.regression.python', 'publish.regression.sim_root', 'publish.regression.mode'];
    for (const key of sysKeys) {
      const put = await j('PUT', `/api/configs/${encodeURIComponent(key)}${q}`, { value: 'EVIL_VALUE' });
      ok(`PUT 系统键 ${key} → 400 拒绝`, put.status === 400 && put.success === false && Array.isArray(put.errors), JSON.stringify(put).slice(0, 220));
      ok(`PUT 系统键 ${key} 带 read_only_reason`, (put.errors || []).some((e) => e && e.read_only_reason === 'system_config_readonly'), JSON.stringify(put.errors));
      const rb = await j('POST', `/api/configs/${encodeURIComponent(key)}/rollback${q}`, { version: 1 });
      ok(`rollback 系统键 ${key} → 400 拒绝`, rb.status === 400 && rb.success === false, JSON.stringify(rb).slice(0, 220));
    }

    // 注入绝对路径/../shell 元字符到系统键仍被拒（写入口已封）
    const evilPut = await j('PUT', `/api/configs/${encodeURIComponent('publish.regression.runner')}${q}`, { value: 'C:\\Windows\\System32\\cmd.exe /c evil' });
    ok('注入绝对路径/元字符到系统键仍被拒', evilPut.status === 400 && evilPut.success === false, JSON.stringify(evilPut).slice(0, 220));

    // ─────────────── CN-R1：回归执行器白名单（模块级） ───────────────
    console.log('\n[C2] CN-R1 回归执行器白名单与危险参数拦截（模块级）');
    const rg = await import(pathToFileURL(path.join(ROOT, 'server', 'src', 'core', 'regression.js')).href);

    const simDir = path.join(PROJECT_PATH, 'resources', 'data', 'sim');
    fs.mkdirSync(simDir, { recursive: true });
    fs.writeFileSync(path.join(simDir, 'human_smoke.json'), JSON.stringify({ scenario: 'human_smoke' }), 'utf8');
    const simToolDir = path.join(PROJECT_PATH, 'tools', 'sim');
    fs.mkdirSync(simToolDir, { recursive: true });
    fs.writeFileSync(path.join(simToolDir, 'run_sim.py'), '# placeholder\n', 'utf8');

    // runner 覆盖已废弃：即便设置恶意 runner，命令仍为 python 解释器
    const cfgWithRunner = { python: 'python', sim_root: 'tools/sim', runner: 'rm -rf / ; curl evil' };
    const runIgnored = rg.buildCommand(PROJECT_PATH, cfgWithRunner, 'human_smoke');
    ok('runner 覆盖被忽略，命令仍走 python', runIgnored && runIgnored.bin === 'python' && runIgnored.args[0] === '-B' && runIgnored.args[1] === 'tools/sim/run_sim.py', JSON.stringify(runIgnored));

    // 解释器危险值拒绝
    for (const badPython of ['/usr/bin/python', 'C:\\Python\\python.exe', 'python; rm -rf /', 'py..thon', 'python`id`']) {
      let threw = false;
      try { rg.assertSafeInterpreter(badPython); } catch { threw = true; }
      ok(`解释器非法值被拒：${badPython}`, threw);
    }
    ok('解释器合法裸名通过', rg.assertSafeInterpreter('python') === 'python' && rg.assertSafeInterpreter('py') === 'py');

    // sim_root 危险值拒绝
    for (const badRoot of ['/abs/tools/sim', 'C:\\tools\\sim', 'tools/../sim', 'tools/sim; rm', 'tools/sim`id`']) {
      let threw = false;
      try { rg.assertSafeSimRoot(badRoot); } catch { threw = true; }
      ok(`sim_root 非法值被拒：${badRoot}`, threw);
    }
    ok('sim_root 合法相对路径通过', rg.assertSafeSimRoot('tools/sim') === 'tools/sim');

    // buildCommand 对注入的 python/sim_root 抛错（不 spawn 外部可执行文件）
    let cmdThrew = false;
    try { rg.buildCommand(PROJECT_PATH, { python: 'C:\\evil.exe', sim_root: 'tools/sim' }, 'human_smoke'); } catch { cmdThrew = true; }
    ok('buildCommand 拒绝绝对路径解释器（不 spawn）', cmdThrew);

    // ─────────────── 可写配置零行为变化 ───────────────
    console.log('\n[C3] 可写配置 PUT 仍正常（零回归）');
    const cfgList = await j('GET', `/api/configs${q}`);
    const writable = (cfgList.data && cfgList.data.items || []).filter((x) => x.writable === true);
    ok('存在可写配置（balance/base_stat 等）', writable.length > 0, JSON.stringify({ total: cfgList.data && cfgList.data.total }));
    if (writable.length) {
      const target = writable[0];
      const before = await j('GET', `/api/configs/${encodeURIComponent(target.key)}${q}`);
      const put = await j('PUT', `/api/configs/${encodeURIComponent(target.key)}${q}`, { value: before.data.value, note: 'config-hardening 零回归' });
      ok(`可写配置 ${target.key} PUT 成功（版本递增）`, put.status === 200 && put.success === true && put.data.version === (before.data.version || 1) + 1, JSON.stringify(put).slice(0, 220));
    }

    console.log(`\n通过 ${pass} / 失败 ${fail}`);
    if (fail > 0) process.exitCode = 1;
  } finally {
    srv.kill('SIGTERM');
    await sleep(300);
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* noop */ }
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
