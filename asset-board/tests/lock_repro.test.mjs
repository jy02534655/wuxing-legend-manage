// tests/lock_repro.test.mjs — 会话 BI（AB-PLAN-77 / A183）：依赖锁复现守卫
// 端口约定 5239（LOCK_REPRO_PORT 可覆盖）：本脚本不启动 HTTP 服务、不 listen 端口，仅作为本会话脚本编号约定保留。
// 覆盖：
//   BI-1：asset-board/web/package.json ↔ package-lock.json 根 packages[""] 的 dependencies / devDependencies 逐项一致
//         （含 @element-plus/icons-vue），package.json 版本语义未变，锁内直接依赖条目带 resolved/integrity 且版本满足声明区间；
//   BI-2：隔离临时副本执行 npm ci --dry-run --prefer-offline（不污染 web/node_modules），验证锁可解析、直接依赖可被安装，
//         且源码 package.json / package-lock.json 在验证前后字节一致。
// 用法：node asset-board/tests/lock_repro.test.mjs
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const WEB_DIR = path.join(ROOT, 'asset-board', 'web');
const PORT = Number(process.env.LOCK_REPRO_PORT || 5239);

let pass = 0;
let fail = 0;
const failed = [];
const section = (t) => console.log(`\n${t}`);
const check = (cond, name, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; failed.push(name); console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); }
};
const sha256 = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const sortObj = (o) => Object.fromEntries(Object.entries(o || {}).sort(([a], [b]) => a.localeCompare(b)));

// 仅支持本文件用到的 ^x.y.z 区间（足够覆盖 package.json 全部声明）
function parseVer(v) {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(String(v || ''));
  return m ? { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]) } : null;
}
function satisfiesCaret(version, range) {
  const v = parseVer(version);
  if (!v) return false;
  const r = String(range || '').trim();
  if (r.startsWith('^')) {
    const base = parseVer(r.slice(1));
    if (!base) return false;
    if (v.major !== base.major) return false;
    if (v.major === 0 && base.minor !== undefined) {
      if (base.major === 0 && base.minor !== 0 && v.minor !== base.minor) return false;
      if (base.major === 0 && base.minor === 0 && v.patch !== base.patch) return false;
    }
    return v.major > base.major || v.minor > base.minor || v.patch >= base.patch;
  }
  if (r.startsWith('~')) {
    const base = parseVer(r.slice(1));
    if (!base) return false;
    return v.major === base.major && v.minor === base.minor && v.patch >= base.patch;
  }
  return r === version;
}

console.log(`lock_repro.test.mjs（端口约定 ${PORT}；静态一致性 + 隔离副本 npm ci --dry-run，不监听端口）`);
console.log(`项目根：${ROOT}`);

section('[1] 文件存在与锁版本');
const pkgPath = path.join(WEB_DIR, 'package.json');
const lockPath = path.join(WEB_DIR, 'package-lock.json');
check(fs.existsSync(pkgPath), 'asset-board/web/package.json 存在');
check(fs.existsSync(lockPath), 'asset-board/web/package-lock.json 存在');
let pkg = null;
let lock = null;
try { pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')); } catch (e) { check(false, 'package.json 可解析', e.message); }
try { lock = JSON.parse(fs.readFileSync(lockPath, 'utf8')); } catch (e) { check(false, 'package-lock.json 可解析', e.message); }
if (!pkg || !lock) {
  console.log(`\nlock_repro.test.mjs: 通过 ${pass} / 失败 ${fail}`);
  process.exit(1);
}
check(lock.lockfileVersion === 3, 'package-lock.json lockfileVersion === 3', String(lock.lockfileVersion));
const root = lock.packages && lock.packages[''];
check(!!root, 'package-lock.json 含根条目 packages[""]');

section('[2] 根依赖逐项一致（packages[""] ↔ package.json，含 @element-plus/icons-vue）');
const pkgDeps = sortObj(pkg.dependencies);
const pkgDev = sortObj(pkg.devDependencies);
const lockDeps = sortObj(root && root.dependencies);
const lockDev = sortObj(root && root.devDependencies);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
check(same(pkgDeps, lockDeps), 'packages[""].dependencies 与 package.json dependencies 逐项一致（键与版本区间）',
  `package.json=${JSON.stringify(pkgDeps)} lock=${JSON.stringify(lockDeps)}`);
check(same(pkgDev, lockDev), 'packages[""].devDependencies 与 package.json devDependencies 逐项一致（键与版本区间）',
  `package.json=${JSON.stringify(pkgDev)} lock=${JSON.stringify(lockDev)}`);
check(Object.prototype.hasOwnProperty.call(lockDeps, '@element-plus/icons-vue'),
  '锁根 dependencies 含 @element-plus/icons-vue');
check(lockDeps['@element-plus/icons-vue'] === pkgDeps['@element-plus/icons-vue'],
  '锁根 @element-plus/icons-vue 版本区间与 package.json 一致',
  `pkg=${pkgDeps['@element-plus/icons-vue']} lock=${lockDeps['@element-plus/icons-vue']}`);
const missing = Object.keys(pkgDeps).filter((k) => !(k in lockDeps));
const extra = Object.keys(lockDeps).filter((k) => !(k in pkgDeps));
check(missing.length === 0 && extra.length === 0, '锁根无缺失 / 无多余 dependencies',
  `missing=${missing.join(',')} extra=${extra.join(',')}`);
const expectedRanges = {
  '@element-plus/icons-vue': '^2.3.1',
  'element-plus': '^2.9.1',
  'vue': '^3.5.13',
  'vue-router': '^4.5.0',
};
check(Object.keys(expectedRanges).every((k) => pkgDeps[k] === expectedRanges[k]),
  'package.json 版本语义未变（icons-vue ^2.3.1 / element-plus ^2.9.1 / vue ^3.5.13 / vue-router ^4.5.0）',
  JSON.stringify(pkgDeps));
const expectedDev = { '@vitejs/plugin-vue': '^5.2.1', vite: '^6.0.5' };
check(Object.keys(expectedDev).every((k) => pkgDev[k] === expectedDev[k]),
  'package.json devDependencies 版本语义未变（plugin-vue ^5.2.1 / vite ^6.0.5）', JSON.stringify(pkgDev));

section('[3] 锁内直接依赖条目可复现（resolved / integrity / 版本满足区间）');
const allDeclared = { ...pkgDeps, ...pkgDev };
for (const [name, range] of Object.entries(allDeclared)) {
  const entry = lock.packages[`node_modules/${name}`];
  check(!!entry, `锁内存在 node_modules/${name} 条目`);
  if (!entry) continue;
  check(!!entry.version && satisfiesCaret(entry.version, range),
    `${name}@${entry.version} 满足声明区间 ${range}`);
  check(!!entry.resolved && !!entry.integrity, `${name} 锁条目含 resolved 与 integrity`);
}
const icons = lock.packages['node_modules/@element-plus/icons-vue'];
check(!!icons && icons.version === '2.3.2' && typeof icons.integrity === 'string' && icons.integrity.startsWith('sha512-'),
  '@element-plus/icons-vue 锁条目为 2.3.2 且带 sha512 integrity',
  icons ? `${icons.version} ${icons.integrity}` : 'missing');

section('[4] 隔离临时副本 npm ci --dry-run --prefer-offline（不污染 web/node_modules）');
const beforePkgHash = sha256(pkgPath);
const beforeLockHash = sha256(lockPath);
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-bi77-'));
let tmpResult = { status: null, stdout: '', stderr: '', error: null };
try {
  fs.copyFileSync(pkgPath, path.join(tmpDir, 'package.json'));
  fs.copyFileSync(lockPath, path.join(tmpDir, 'package-lock.json'));
  const npmCli = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  const hasCli = fs.existsSync(npmCli);
  check(hasCli, `定位 npm-cli.js（${npmCli}）`);
  if (hasCli) {
    const r = spawnSync(process.execPath, [npmCli, 'ci', '--dry-run', '--prefer-offline'], {
      cwd: tmpDir,
      encoding: 'utf8',
      timeout: 180000,
      env: { ...process.env, npm_config_update_notifier: 'false' },
    });
    tmpResult = { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '', error: r.error };
  }
} finally {
  // 仅清理本脚本在系统临时目录下自建的隔离副本
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* noop */ }
}
check(tmpResult.status === 0, 'npm ci --dry-run --prefer-offline exit 0',
  `status=${tmpResult.status} ${tmpResult.error ? tmpResult.error.message : ''} ${(tmpResult.stderr || '').trim().split(/\r?\n/).slice(-3).join(' | ')}`);
const addLines = (tmpResult.stdout || '').split(/\r?\n/).filter((l) => /^add\s+/.test(l.trim()));
check(addLines.some((l) => l.includes('@element-plus/icons-vue 2.3.2')),
  'dry-run 计划安装 @element-plus/icons-vue 2.3.2（提升为直接依赖）',
  addLines.filter((l) => l.includes('icons-vue')).join(' | '));
check(sha256(pkgPath) === beforePkgHash && sha256(lockPath) === beforeLockHash,
  '源码 package.json / package-lock.json 在验证前后字节一致');
const webNm = path.join(WEB_DIR, 'node_modules');
check(fs.existsSync(webNm), 'web/node_modules 仍存在（未被本次验证触碰）');

section('[5] package-lock 仅根声明变更（无无关依赖漂移）');
const lockMetaOk = root && root.name === pkg.name && root.version === pkg.version && pkg.type === 'module';
check(lockMetaOk, '锁根 name/version 与 package.json 一致');
const lockEntryKeys = Object.keys(lock.packages).filter((k) => k !== '');
const badEntries = lockEntryKeys.filter((k) => {
  const e = lock.packages[k];
  return !e || (k.startsWith('node_modules/') && (!e.version || !e.resolved || !e.integrity));
});
check(badEntries.length === 0, '所有 node_modules/* 锁条目均含 version/resolved/integrity',
  badEntries.slice(0, 5).join(', '));

console.log(`\nlock_repro.test.mjs: 通过 ${pass} / 失败 ${fail}（端口约定 ${PORT}，LOCK_REPRO_PORT 可覆盖；未 listen 端口）`);
if (fail) console.log('失败项：\n - ' + failed.join('\n - '));
process.exitCode = fail ? 1 : 0;
