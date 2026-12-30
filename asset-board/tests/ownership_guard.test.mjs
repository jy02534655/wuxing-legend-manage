// tests/ownership_guard.test.mjs — 会话 R（AB-PLAN-36 / A142）：导入前安全体检与文件归属/双写冲突守卫
// 用法：node asset-board/tests/ownership_guard.test.mjs   （自起临时服务，端口 5283，独立临时 DATA_DIR + 临时项目 + 临时锁目录）
// 只读真实游戏仓：所有导入/体检都在临时副本上执行，不写真实项目源文件。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const DOC_PATH = process.env.ASSETBOARD_DOC_PATH || path.resolve(ROOT, '..', 'docs', '文件权威源归属.md');
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';

// 端口：默认 5283（分工文档 R 段）；若被占用（如 QQ 等进程临时占端口）自动顺延到 5293/5294/5295
function portBusy(port) {
  return new Promise((resolve) => {
    const s = net.connect({ host: '127.0.0.1', port }, () => { s.destroy(); resolve(true); });
    s.once('error', () => resolve(false));
  });
}
let PORT = Number(process.env.OWNERSHIP_TEST_PORT);
if (!PORT) {
  for (const cand of [5283, 5293, 5294, 5295]) { if (!(await portBusy(cand))) { PORT = cand; break; } }
  if (!PORT) PORT = 0;
}
const BASE = `http://127.0.0.1:${PORT}`;

// 模块导入隔离：sourceIndex / importers 会经 db.js 打开注册库，先把 ASSETBOARD_DATA_DIR 指向临时目录
const MOD_TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-r-obg-mod-'));
process.env.ASSETBOARD_DATA_DIR = MOD_TMP;
const { parseOwnershipDoc, buildOwnershipReport, deriveManagedRelPaths, listLockFiles } = await import('../server/src/core/ownershipGuard.js');
const { detectFingerprint } = await import('../server/src/core/formatFingerprint.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};

async function main() {
  const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-r-obg-'));
  const LOCKS_DIR = path.join(DATA_DIR, 'locks');
  fs.mkdirSync(LOCKS_DIR, { recursive: true });
  const TMP_PROJECT = path.join(DATA_DIR, 'proj');
  fs.mkdirSync(path.join(TMP_PROJECT, 'resources'), { recursive: true });
  copyTree(path.join(SOURCE_PROJECT, 'resources', 'data'), path.join(TMP_PROJECT, 'resources', 'data'));

  const srv = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(ROOT, 'server'),
    env: {
      ...process.env,
      PORT: String(PORT),
      ASSETBOARD_DATA_DIR: DATA_DIR,
      ASSETBOARD_SAVE_DIR: path.join(DATA_DIR, 'saves'),
      ASSETBOARD_LOCKS_DIR: LOCKS_DIR,
      ASSETBOARD_DOC_PATH: DOC_PATH,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let srvLog = '';
  srv.stdout.on('data', (d) => { srvLog += d; });
  srv.stderr.on('data', (d) => { srvLog += d; });
  const j = async (method, p, body) => {
    const r = await fetch(BASE + p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    let data = null;
    try { data = await r.json(); } catch { data = { success: false, raw: await r.text().catch(() => '') }; }
    return { status: r.status, ...data };
  };

  try {
    let health = null;
    for (let i = 0; i < 60; i++) { try { health = await j('GET', '/api/health'); if (health.success) break; } catch { await sleep(200); } }
    ok('服务已启动（端口 ' + PORT + '）', health && health.success === true, srvLog.slice(0, 300));
    if (!health) throw new Error('服务未启动：' + srvLog.slice(-1500));

    const pr = await j('POST', '/api/projects', { name: 'r-ownership-test', path: TMP_PROJECT });
    const pid = pr.data && pr.data.id;
    ok('临时项目登记成功', !!pid, JSON.stringify(pr).slice(0, 200));
    const q = `?project=${pid}`;

    console.log('\n[O1] 归属文档解析（纯函数）');
    const docText = fs.readFileSync(DOC_PATH, 'utf8');
    const { entries, dualWrite } = parseOwnershipDoc(docText);
    ok('解析出已登记条目（含 original/items.json）', entries.some((e) => e.path === 'original/items.json'), `entries=${entries.length}`);
    const itemsEntry = entries.find((e) => e.path === 'original/items.json');
    ok('original/items.json 为已登记条目且带显式指纹（AB-PLAN-116 / AB-068 后）', itemsEntry && itemsEntry.fingerprint !== null && itemsEntry.fingerprint.indent === '  ' && itemsEntry.fingerprint.eol === '\n' && itemsEntry.fingerprint.trailingNewline === false && itemsEntry.fingerprint.bom === false, JSON.stringify(itemsEntry));
    ok('双写文件 base_stat.json 被识别', dualWrite.includes('base_stat.json'), JSON.stringify(dualWrite));

    console.log('\n[O2] 指纹实测：一致 / 不符');
    const report0 = buildOwnershipReport({ projectPath: TMP_PROJECT, docText, managedRelPaths: deriveManagedRelPaths(TMP_PROJECT) });
    ok('registered 含 items/items.json 且指纹一致', report0.registered.some((r) => r.path === 'items/items.json'), JSON.stringify(report0.registered.map((r) => r.path)));
    ok('registered 含 original/items.json 且指纹一致', report0.registered.some((r) => r.path === 'original/items.json'), JSON.stringify(report0.registered.map((r) => r.path)));
    ok('registered 含 maps/index.json 与 codex/{geo_rules,rewards,volumes}.json（4 个补登 JSON）', ['maps/index.json', 'codex/geo_rules.json', 'codex/rewards.json', 'codex/volumes.json'].every((p) => report0.registered.some((r) => r.path === p)), JSON.stringify(report0.registered.map((r) => r.path)));
    ok('registered 含 original/monsters.json（TAB/LF/无尾换行）', report0.registered.some((r) => r.path === 'original/monsters.json'), '');
    ok('指纹不符为空（未篡改）', report0.fingerprint_mismatch.length === 0, JSON.stringify(report0.fingerprint_mismatch.map((r) => r.path)));

    // 篡改 items.json 的换行风格（CRLF→LF）→ 指纹不符
    const itemsAbs = path.join(TMP_PROJECT, 'resources/data/items/items.json');
    const before = fs.readFileSync(itemsAbs, 'utf8');
    fs.writeFileSync(itemsAbs, before.replace(/\r\n/g, '\n'), 'utf8');
    const report1 = buildOwnershipReport({ projectPath: TMP_PROJECT, docText, managedRelPaths: deriveManagedRelPaths(TMP_PROJECT) });
    ok('篡改换行后 items/items.json 进入 fingerprint_mismatch', report1.fingerprint_mismatch.some((m) => m.path === 'items/items.json'), JSON.stringify(report1.fingerprint_mismatch.map((m) => m.path)));
    ok('篡改后 registered 不再含 items/items.json', !report1.registered.some((r) => r.path === 'items/items.json'), '');
    // 还原
    fs.writeFileSync(itemsAbs, before, 'utf8');

    console.log('\n[O3] 未登记项收敛（登记缺口修复后：JSON 全部已登记，仅剩未纳管的 .tres / 通配项）');
    ok('original/items.json 不再落入 unregistered（AB-PLAN-116 / AB-068）', !report0.unregistered.some((u) => u.path === 'original/items.json'), JSON.stringify(report0.unregistered.map((u) => u.path)));
    ok('4 个补登 JSON 不再落入 unregistered', !report0.unregistered.some((u) => ['maps/index.json', 'codex/geo_rules.json', 'codex/rewards.json', 'codex/volumes.json'].includes(u.path)), JSON.stringify(report0.unregistered.map((u) => u.path)));
    ok('unregistered 中不再有任何 managed JSON（仅剩 .tres / 通配）', report0.unregistered.every((u) => !u.path.endsWith('.json')), JSON.stringify(report0.unregistered.map((u) => u.path)));
    ok('unregistered 仅剩 .tres 相关条目且均为文档已登记行（registered=true）', report0.unregistered.every((u) => u.path.endsWith('.tres') && u.registered === true), JSON.stringify(report0.unregistered.map((u) => `${u.path}:${u.registered}`)));

    console.log('\n[O4] preflight 只读接口（HTTP）');
    const pf = await j('GET', `/api/import/preflight${q}`);
    const pfData = pf.data || {};
    ok('GET /api/import/preflight 200 且 success', pf.status === 200 && pf.success === true, JSON.stringify(pf).slice(0, 200));
    ok('preflight.ownership 含 dual_write=base_stat.json', (pfData.ownership && pfData.ownership.dual_write || []).some((d) => d.path === 'base_stat.json'), JSON.stringify(pfData.ownership && pfData.ownership.dual_write));
    ok('preflight.ownership.unregistered 不含 original/items.json（指纹已登记）', !(pfData.ownership && pfData.ownership.unregistered || []).some((u) => u.path === 'original/items.json'), JSON.stringify((pfData.ownership || {}).unregistered));
    ok('preflight.conflicts unregistered 不含 original/items.json 与 4 个补登 JSON', !(pfData.conflicts || []).some((c) => c.type === 'unregistered' && ['original/items.json', 'maps/index.json', 'codex/geo_rules.json', 'codex/rewards.json', 'codex/volumes.json'].some((p) => c.paths.includes(p))), JSON.stringify((pfData.conflicts || []).map((c) => c.type)));
    ok('preflight.conflicts 仍保留未纳管 .tres 的 unregistered 告警（未放宽 strict 语义）', (pfData.conflicts || []).some((c) => c.type === 'unregistered' && c.paths.length > 0), JSON.stringify((pfData.conflicts || []).map((c) => c.type)));

    console.log('\n[O5] 锁冲突检测（HTTP strict）');
    const lockPath = path.join(LOCKS_DIR, 'asset-board-live.lock');
    fs.writeFileSync(lockPath, JSON.stringify({ session: 'r-test', pid: process.pid, started: new Date().toISOString() }), 'utf8');
    const pfLocked = await j('GET', `/api/import/preflight${q}`);
    ok('持锁后 preflight.conflicts 含 lock', (pfLocked.data.conflicts || []).some((c) => c.type === 'lock' && c.paths.includes('asset-board-live.lock')), JSON.stringify((pfLocked.data.conflicts || []).map((c) => c.type)));
    const strictLocked = await j('POST', `/api/import${q}&strict=1`, {});
    ok('持锁时 strict=1 返回 409', strictLocked.status === 409, JSON.stringify(strictLocked).slice(0, 200));
    ok('409 错误含 lock 冲突与路径/建议', (strictLocked.errors || []).some((e) => e.field === 'lock' && (e.paths || []).includes('asset-board-live.lock') && /锁/.test(e.message || '')), JSON.stringify(strictLocked.errors));
    const strictNoImport = await j('POST', `/api/import${q}&strict=1`, {});
    ok('strict 拒绝时不执行导入（无 stats/backup 字段）', !((strictNoImport.data && strictNoImport.data.backup) || (strictNoImport.data && strictNoImport.data.categories)), '');
    fs.unlinkSync(lockPath);

    console.log('\n[O6] 非 strict 兼容性（默认导入不倒退）');
    const imp = await j('POST', `/api/import${q}`, {});
    ok('默认 POST /api/import 成功且沿用 snapshot 备份', imp.status === 200 && imp.success === true && !!imp.data.backup, JSON.stringify(imp).slice(0, 200));
    ok('导入返回 stats（categories/assets 结构不变）', imp.data && imp.data.categories && imp.data.assets && typeof imp.data.media === 'object', JSON.stringify(Object.keys(imp.data || {})));
    const imp2 = await j('POST', `/api/import${q}`, {});
    ok('重复导入幂等（inserted=0/updated=0/unchanged>0）', imp2.success === true && imp2.data.categories.inserted === 0 && imp2.data.categories.updated === 0 && imp2.data.categories.unchanged > 0, JSON.stringify(imp2.data && imp2.data.categories));

    console.log('\n[O7] 真实游戏仓零写入核对');
    const realItems = path.join(SOURCE_PROJECT, 'resources/data/items/items.json');
    ok('真实 items/items.json 未被篡改（仍 CRLF）', detectFingerprint(fs.readFileSync(realItems, 'utf8')).eol === '\r\n', '');

    console.log(`\nownership_guard.test.mjs: 通过 ${pass} / 失败 ${fail}（端口 ${PORT}）`);
    process.exitCode = fail ? 1 : 0;
  } catch (e) {
    fail++;
    console.error('ownership_guard.test.mjs 异常:', e, srvLog.slice(-2000));
    process.exitCode = 1;
  } finally {
    try { srv.kill(); } catch { /* noop */ }
    await sleep(150);
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* noop */ }
    try { fs.rmSync(MOD_TMP, { recursive: true, force: true }); } catch { /* noop */ }
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  // 全局超时保护：任何步骤卡死 4 分钟即判失败，避免后台悬挂
  const watchdog = setTimeout(() => {
    console.error(`\nownership_guard.test.mjs 超时（>240s）未完成，强制退出`);
    process.exit(1);
  }, 240000);
  watchdog.unref();
  await main();
  clearTimeout(watchdog);
}
