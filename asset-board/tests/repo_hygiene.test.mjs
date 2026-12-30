// tests/repo_hygiene.test.mjs — 会话 BB（AB-PLAN-70 / A176）：仓库归口与运维健壮性只读守卫
// 端口 5246（REPO_HYGIENE_PORT 可覆盖）。本脚本为纯静态只读检查：不启动 HTTP 服务、不 listen 端口、
// 不写任何文件；端口仅作为本会话测试脚本的编号约定保留（与分工文档 §5 一致）。
// 覆盖：根 .gitignore 四项忽略 + git check-ignore/status 实测、temp/.temp 顶层无 *.log、
//       迁移清单 40 项与 log/ 逐文件 sha256 一致、.workbuddy-ai 保留、归口运维文档关键事实、
//       package.json / package-lock.json 一致性（含 web 锁漂移 AB-061 口径）。
// 用法：node asset-board/tests/repo_hygiene.test.mjs
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const PORT = Number(process.env.REPO_HYGIENE_PORT || 5246); // 端口约定 5246，可环境变量覆盖（本脚本不监听）

let pass = 0;
let fail = 0;
const ok = (name) => { pass++; console.log(`  ✓ ${name}`); };
const bad = (name, extra) => { fail++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); };
const check = (cond, name, extra) => (cond ? ok(name) : bad(name, extra));
const section = (t) => console.log(`\n${t}`);
const sha256 = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

console.log(`repo_hygiene.test.mjs（端口约定 ${PORT}；只读静态检查，不启动服务）`);
console.log(`项目根：${ROOT}`);

// ─────────────────────────────────────────────────────────────
section('[1] 根 .gitignore 补充忽略项（.loomy-skill-*/、.loomy-browser-downloads/、.workbuddy-ai/、*.lnk）');
const giPath = path.join(ROOT, '.gitignore');
const gi = fs.existsSync(giPath) ? fs.readFileSync(giPath, 'utf8') : '';
check(gi.length > 0, '根 .gitignore 存在');
for (const rule of ['.loomy-skill-*/', '.loomy-browser-downloads/', '.workbuddy-ai/', '*.lnk']) {
  check(gi.split(/\r?\n/).some((l) => l.trim() === rule), `.gitignore 含规则 ${rule}`);
}

section('[2] git check-ignore 实测四类本地产物均被忽略');
let gitOk = true;
const ignoreTargets = [
  ['.loomy-skill-hygiene-probe/x', '.loomy-skill-*/'],
  ['.loomy-browser-downloads/hygiene-probe', '.loomy-browser-downloads/'],
  ['.workbuddy-ai/hygiene-probe', '.workbuddy-ai/'],
  ['repo_hygiene_probe.lnk', '*.lnk'],
];
for (const [probe, rule] of ignoreTargets) {
  try {
    const out = execFileSync('git', ['check-ignore', '-v', probe], { cwd: ROOT, encoding: 'utf8' });
    const line = out.trim().split(/\r?\n/)[0] || '';
    const hit = line.includes(rule);
    check(hit, `check-ignore 命中 ${rule}`, `实际输出：${line}`);
  } catch (e) {
    gitOk = false;
    bad(`check-ignore 未命中 ${rule}`, String(e.stdout || e.message).trim());
  }
}

section('[3] git status 不再出现本地工具/会话目录与 *.lnk');
let statusOut = '';
try {
  statusOut = execFileSync('git', ['status', '--porcelain', '-uall'], { cwd: ROOT, encoding: 'utf8' });
} catch (e) {
  gitOk = false;
  bad('git status 可执行', String(e.message));
}
const offending = statusOut.split(/\r?\n/).filter((l) =>
  /(^|\s)\.loomy-|(^|\s)\.workbuddy-ai\/|\.lnk($|\s)/.test(l));
check(offending.length === 0, 'status 无 .loomy-* / .workbuddy-ai / *.lnk',
  offending.slice(0, 3).join(' | '));

// ─────────────────────────────────────────────────────────────
section('[4] temp/ 与 .temp/ 顶层无散落 *.log');
for (const dir of ['temp', '.temp']) {
  const abs = path.join(ROOT, dir);
  const logs = fs.existsSync(abs)
    ? fs.readdirSync(abs, { withFileTypes: true })
        .filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.log'))
        .map((e) => e.name)
    : null;
  check(logs !== null, `${dir}/ 目录存在`);
  if (logs) check(logs.length === 0, `${dir}/ 顶层无 *.log`, logs.join(', '));
}

// ─────────────────────────────────────────────────────────────
section('[5] 迁移清单与 log/ 逐文件一致（含 sha256）');
const manifestPath = path.join(ROOT, 'temp', 'bb_log_manifest.json');
check(fs.existsSync(manifestPath), '迁移清单 temp/bb_log_manifest.json 存在');
let manifest = null;
try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); } catch { /* handled below */ }
check(!!manifest && manifest.count === 40, '清单记录 40 项', `实际 ${manifest ? manifest.count : '解析失败'}`);
if (manifest && Array.isArray(manifest.items)) {
  let missing = 0, hashBad = 0, sizeBad = 0, srcLeft = 0;
  for (const it of manifest.items) {
    const dst = path.join(ROOT, it.new);
    if (!fs.existsSync(dst)) { missing++; continue; }
    if (sha256(dst) !== it.sha256) hashBad++;
    if (fs.statSync(dst).size !== it.size) sizeBad++;
    if (fs.existsSync(path.join(ROOT, it.old))) srcLeft++;
  }
  check(missing === 0, '清单中每项目标文件都在 log/', `${missing} 个缺失`);
  check(hashBad === 0, 'log/ 中 40 文件 sha256 与清单一致', `${hashBad} 个不一致`);
  check(sizeBad === 0, 'log/ 中 40 文件大小与清单一致', `${sizeBad} 个不一致`);
  check(srcLeft === 0, '原 temp/.temp 顶层路径无残留', `${srcLeft} 个残留`);
}

// ─────────────────────────────────────────────────────────────
section('[6] 归口运维文档关键事实齐备');
const docPath = path.join(ROOT, 'docs', '仓库归口与运维-2026-12-30.md');
const doc = fs.existsSync(docPath) ? fs.readFileSync(docPath, 'utf8') : '';
check(doc.length > 0, 'docs/仓库归口与运维-2026-12-30.md 存在');
if (manifest && Array.isArray(manifest.items)) {
  const missOld = manifest.items.filter((it) => !doc.includes(it.old));
  const missNew = manifest.items.filter((it) => !doc.includes(it.new));
  check(missOld.length === 0, '文档迁移清单含全部 40 条原路径', missOld.slice(0, 3).map((i) => i.old).join(', '));
  check(missNew.length === 0, '文档迁移清单含全部 40 条新路径', missNew.slice(0, 3).map((i) => i.new).join(', '));
}
for (const kw of ['.loomy-skill-*/', '.loomy-browser-downloads/', '.workbuddy-ai/', '*.lnk',
  'npm install', 'npm ci', '未验证', 'taskkill', '5280', '22.5', 'start-all.mjs',
  '@element-plus/icons-vue', '锁文件漂移']) {
  check(doc.includes(kw), `文档含关键信息「${kw}」`);
}
check(fs.existsSync(path.join(ROOT, '.workbuddy-ai')), '.workbuddy-ai/ 目录保留（未删除）');

// ─────────────────────────────────────────────────────────────
section('[7] start.bat / start-all.mjs / server 入口关键事实');
const batPath = path.join(ROOT, 'start.bat');
const bat = fs.existsSync(batPath) ? fs.readFileSync(batPath, 'utf8') : '';
check(bat.includes('node start-all.mjs'), 'start.bat 最终调用 node start-all.mjs');
check(bat.includes('npm --prefix') && bat.includes('install'), 'start.bat 依赖缺失时 npm install');
check(!/npm\s+ci/.test(bat), 'start.bat 未使用 npm ci（与文档口径一致）');
check(bat.includes('22.5') || bat.includes('b >= 5'), 'start.bat 校验 Node.js ≥ 22.5（node:sqlite）');

const allPath = path.join(ROOT, 'asset-board', 'start-all.mjs');
const all = fs.existsSync(allPath) ? fs.readFileSync(allPath, 'utf8') : '';
check(all.includes('taskkill /F /PID'), 'start-all.mjs 会强杀占用端口的旧进程（风险已文档化）');
check(all.includes('PORT || 5280') || all.includes('PORT ||  5280'), 'start-all.mjs 默认端口 5280');
check(all.includes('/api/health'), 'start-all.mjs 启动后等待 /api/health');

const idxPath = path.join(ROOT, 'asset-board', 'server', 'src', 'index.js');
const idx = fs.existsSync(idxPath) ? fs.readFileSync(idxPath, 'utf8') : '';
check(idx.includes("process.env.PORT || 5280"), 'server 入口默认 PORT 5280');
check(idx.includes("HOST || '127.0.0.1'"), 'server 入口默认绑定 127.0.0.1');

// ─────────────────────────────────────────────────────────────
section('[8] package.json / package-lock.json 一致性（含 web 锁漂移 AB-061 口径）');
function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; }
}
const srvPkgPath = path.join(ROOT, 'asset-board', 'server', 'package.json');
const srvLockPath = path.join(ROOT, 'asset-board', 'server', 'package-lock.json');
const webPkgPath = path.join(ROOT, 'asset-board', 'web', 'package.json');
const webLockPath = path.join(ROOT, 'asset-board', 'web', 'package-lock.json');
for (const p of [srvPkgPath, srvLockPath, webPkgPath, webLockPath]) {
  check(fs.existsSync(p), `存在 ${path.relative(ROOT, p).replace(/\\/g, '/')}`);
}
const srvPkg = readJson(srvPkgPath);
const srvLock = readJson(srvLockPath);
const webPkg = readJson(webPkgPath);
const webLock = readJson(webLockPath);

if (srvPkg && srvLock) {
  const want = srvPkg.dependencies && srvPkg.dependencies.express;
  const lockedSpec = srvLock.packages && srvLock.packages[''] && srvLock.packages[''].dependencies
    && srvLock.packages[''].dependencies.express;
  check(want === lockedSpec, 'server 锁根 express 声明与 package.json 一致', `pkg=${want} lock=${lockedSpec}`);
  const lockedVer = srvLock.packages && srvLock.packages['node_modules/express'];
  check(!!lockedVer && !!lockedVer.integrity, 'server 锁中 express 带 integrity（可复现安装）');
}

if (webPkg && webLock) {
  const root = (webLock.packages && webLock.packages['']) || {};
  const rootDeps = { ...(root.dependencies || {}), ...(root.devDependencies || {}) };
  const declared = { ...(webPkg.dependencies || {}), ...(webPkg.devDependencies || {}) };
  // 除 icons-vue 外的 5 个主依赖必须锁根一致
  const driftAllow = '@element-plus/icons-vue'; // 已知漂移项（AB-061），单独口径断言
  const miss = Object.keys(declared).filter((k) => k !== driftAllow && rootDeps[k] !== declared[k]);
  check(miss.length === 0, 'web 锁根与其余主依赖声明一致（element-plus/vue/vue-router/vite/plugin-vue）',
    miss.join(', '));
  const nodeIcons = webLock.packages && webLock.packages['node_modules/@element-plus/icons-vue'];
  check(!!nodeIcons && !!nodeIcons.integrity, 'web 锁中 @element-plus/icons-vue 条目存在且带 integrity');
  if (rootDeps[driftAllow]) {
    // 锁已修复：要求文档同步更新口径，否则守卫失败提示
    check(doc.includes('AB-061') && (doc.includes('已修复') || doc.includes('已同步')),
      '锁漂移已修复：文档需同步更新 AB-061 口径');
  } else {
    check(doc.includes('AB-061') && doc.includes('未同步') && doc.includes('未验证'),
      '锁漂移现状已被文档如实记录（AB-061，npm ci 未验证）');
  }
}

// ─────────────────────────────────────────────────────────────
console.log(`\nrepo_hygiene.test.mjs: 通过 ${pass} / 失败 ${fail}（端口约定 ${PORT}，REPO_HYGIENE_PORT 可覆盖；只读静态检查未 listen 端口）`);
process.exitCode = fail ? 1 : 0;
