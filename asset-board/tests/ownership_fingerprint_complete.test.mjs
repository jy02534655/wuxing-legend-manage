// tests/ownership_fingerprint_complete.test.mjs — 会话 CV（AB-PLAN-116 / AB-REQ-120 / A222 / AB-068）
// 校验 CN-R7 / CN-R9 修复：
//   1) docs/文件权威源归属.md §2.5 增补格式指纹列，登记 maps/index.json、codex/{geo_rules,rewards,volumes}.json；
//   2) 实测（只读）指纹与登记值逐项一致，buildOwnershipReport 复算 fingerprint_mismatch=0、JSON 不再 unregistered；
//   3) 隔离临时项目（5200）strict 导入不产生新增 unregistered（strict 语义不放宽，未纳管 .tres 仍 409）；
//   4) tools/asset_manager/README.md 为只读模式口径，与 server.js 全部 writable:false 一致；
//   5) 真实游戏仓 5 个文件只读前后指纹不变（不修改游戏仓源文件内容）。
// 用法：node asset-board/tests/ownership_fingerprint_complete.test.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import crypto from 'node:crypto';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ASSET_ROOT = path.resolve(HERE, '..');
const WORKSPACE = path.resolve(ASSET_ROOT, '..');
const DOC_PATH = process.env.ASSETBOARD_DOC_PATH || path.join(WORKSPACE, 'docs', '文件权威源归属.md');
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const README_PATH = path.join(SOURCE_PROJECT, 'tools', 'asset_manager', 'README.md');
const SERVER_JS = path.join(SOURCE_PROJECT, 'tools', 'asset_manager', 'server', 'server.js');
const PORT = Number(process.env.CV_TEST_PORT || 5200);
const BASE = `http://127.0.0.1:${PORT}`;

const NEW_FILES = ['maps/index.json', 'codex/geo_rules.json', 'codex/rewards.json', 'codex/volumes.json'];
const KEY_FILES = [...NEW_FILES, 'original/items.json'];
const EXTRA_SECTION_25_JSON = [
  'achievements/categories.json', 'achievements/series.json', 'achievements/map_sets.json',
  'achievements/titles.json', 'achievements/reward_packs.json', 'achievements/milestones.json',
  'achievements/cosmetics.json', 'achievements/shop.json',
  'codex/codex_monster.json', 'codex/codex_npc.json', 'codex/codex_area.json', 'codex/groups.json',
];
const EXPECTED = {
  'maps/index.json': { indent: '  ', eol: '\n', trailingNewline: false, bom: false },
  'codex/geo_rules.json': { indent: '  ', eol: '\n', trailingNewline: true, bom: false },
  'codex/rewards.json': { indent: '  ', eol: '\n', trailingNewline: true, bom: false },
  'codex/volumes.json': { indent: '  ', eol: '\n', trailingNewline: true, bom: false },
  'original/items.json': { indent: '  ', eol: '\n', trailingNewline: false, bom: false },
};

const sha256File = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const snapHashes = () => Object.fromEntries(KEY_FILES.map((rel) => [rel, sha256File(path.join(SOURCE_PROJECT, 'resources', 'data', rel))]));
const portFree = () => new Promise((resolve) => {
  const s = net.createServer();
  s.once('error', () => resolve(false));
  s.once('listening', () => s.close(() => resolve(true)));
  s.listen(PORT, '127.0.0.1');
});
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

const MOD_TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-cv-mod-'));
process.env.ASSETBOARD_DATA_DIR = MOD_TMP;
const { parseOwnershipDoc, buildOwnershipReport, deriveManagedRelPaths } = await import('../server/src/core/ownershipGuard.js');
const { detectFingerprint } = await import('../server/src/core/formatFingerprint.js');

const fpEq = (a, b) => !!a && !!b && a.indent === b.indent && a.eol === b.eol && a.trailingNewline === b.trailingNewline && a.bom === b.bom;
const fpStr = (f) => JSON.stringify(f);

async function main() {
  const hashBefore = snapHashes();
  const docText = fs.readFileSync(DOC_PATH, 'utf8');

  console.log('\n[V1] §2.5 指纹列与 4 个 JSON 登记（文档结构）');
  const sec25 = docText.slice(docText.indexOf('### 2.5'), docText.indexOf('### 2.6'));
  ok('§2.5 表头含「格式指纹」列', /###\s*2\.5[\s\S]*\|[^\n]*格式指纹/.test(docText), '');
  const { entries } = parseOwnershipDoc(docText);
  const entryMap = new Map(entries.map((e) => [e.path, e]));
  for (const p of KEY_FILES) {
    const e = entryMap.get(p);
    ok(`§2.5 已登记且解析出显式指纹：${p}`, sec25.includes(p) && !!e && e.fingerprint !== null, JSON.stringify(e));
  }
  for (const p of NEW_FILES) {
    ok(`新增登记行位于 §2.5 表内：${p}`, sec25.includes('`' + p + '`'), '');
  }
  ok('§2.5 其余 JSON 行（成就 8 + codex 4）均带显式指纹', EXTRA_SECTION_25_JSON.every((p) => entryMap.get(p) && entryMap.get(p).fingerprint !== null), JSON.stringify(EXTRA_SECTION_25_JSON.filter((p) => !entryMap.get(p) || !entryMap.get(p).fingerprint)));
  ok('4 个新登记项标注只读（不放开写回）', NEW_FILES.every((p) => /只读/.test((sec25.split('\n').find((l) => l.includes('`' + p + '`')) || ''))), '');
  ok('版本号已递增到 v1.13 并注明 AB-PLAN-116', /版本：v1\.13/.test(docText.slice(0, 600)) && /AB-PLAN-116/.test(docText.slice(0, 600)), '');

  console.log('\n[V2] 只读实测指纹与登记值逐项一致');
  for (const p of KEY_FILES) {
    const abs = path.join(SOURCE_PROJECT, 'resources', 'data', p);
    const actual = detectFingerprint(fs.readFileSync(abs, 'utf8'));
    const reg = entryMap.get(p).fingerprint;
    ok(`实测=登记：${p}（缩进/换行/尾换行/BOM）`, fpEq(actual, reg) && fpEq(actual, EXPECTED[p]), `actual=${fpStr(actual)} reg=${fpStr(reg)}`);
  }
  ok('maps/index.json 实测 LF / 无尾换行 / 无 BOM', detectFingerprint(fs.readFileSync(path.join(SOURCE_PROJECT, 'resources/data/maps/index.json'), 'utf8')).eol === '\n' && detectFingerprint(fs.readFileSync(path.join(SOURCE_PROJECT, 'resources/data/maps/index.json'), 'utf8')).trailingNewline === false, '');
  for (const p of EXTRA_SECTION_25_JSON) {
    const abs = path.join(SOURCE_PROJECT, 'resources', 'data', p);
    if (!fs.existsSync(abs)) { ok(`§2.5 JSON 文件存在：${p}`, false, '缺失'); continue; }
    const actual = detectFingerprint(fs.readFileSync(abs, 'utf8'));
    ok(`实测=登记：${p}`, fpEq(actual, entryMap.get(p).fingerprint), `actual=${fpStr(actual)} reg=${fpStr(entryMap.get(p).fingerprint)}`);
  }

  console.log('\n[V3] buildOwnershipReport 复算（真实项目只读）');
  const managed = deriveManagedRelPaths(SOURCE_PROJECT);
  const report = buildOwnershipReport({ projectPath: SOURCE_PROJECT, docText, managedRelPaths: managed });
  ok('fingerprint_mismatch = 0', report.fingerprint_mismatch.length === 0, JSON.stringify(report.fingerprint_mismatch));
  for (const p of KEY_FILES) {
    ok(`registered 含：${p}`, report.registered.some((r) => r.path === p), '');
  }
  ok('4 个新登记 JSON 不再出现在 unregistered', !report.unregistered.some((u) => NEW_FILES.includes(u.path)), JSON.stringify(report.unregistered.map((u) => u.path)));
  ok('original/items.json 不再出现在 unregistered', !report.unregistered.some((u) => u.path === 'original/items.json'), '');
  ok('unregistered 中没有任何 managed JSON（仅剩未纳管 .tres / 通配）', report.unregistered.every((u) => !u.path.endsWith('.json')), JSON.stringify(report.unregistered.map((u) => u.path)));
  ok('registered 数量由基线 20 提升到 >= 37', report.registered.length >= 37, `registered=${report.registered.length}`);

  console.log('\n[V4] 隔离临时项目：strict 导入不产生新增 unregistered（端口 ' + PORT + '）');
  const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-cv-'));
  const LOCKS_DIR = path.join(DATA_DIR, 'locks');
  fs.mkdirSync(LOCKS_DIR, { recursive: true });
  const TMP_PROJECT = path.join(DATA_DIR, 'proj');
  fs.mkdirSync(path.join(TMP_PROJECT, 'resources'), { recursive: true });
  copyTree(path.join(SOURCE_PROJECT, 'resources', 'data'), path.join(TMP_PROJECT, 'resources', 'data'));

  const free = await portFree();
  ok(`端口 ${PORT} 空闲`, free, '端口被占用，请确认无其他门禁在跑');
  let srv = null;
  let srvLog = '';
  try {
    if (!free) throw new Error(`端口 ${PORT} 被占用`);
    srv = spawn(process.execPath, ['src/index.js'], {
      cwd: path.join(ASSET_ROOT, 'server'),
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
    srv.stdout.on('data', (d) => { srvLog += d; });
    srv.stderr.on('data', (d) => { srvLog += d; });
    const j = async (method, p, body) => {
      const r = await fetch(BASE + p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      let data = null;
      try { data = await r.json(); } catch { data = { success: false, raw: await r.text().catch(() => '') }; }
      return { status: r.status, ...data };
    };
    let health = null;
    for (let i = 0; i < 60; i++) { try { health = await j('GET', '/api/health'); if (health.success) break; } catch { await sleep(200); } }
    ok('隔离服务已启动', health && health.success === true, srvLog.slice(0, 300));
    if (!health) throw new Error('服务未启动：' + srvLog.slice(-1200));

    const pr = await j('POST', '/api/projects', { name: 'cv-fingerprint-test', path: TMP_PROJECT });
    const pid = pr.data && pr.data.id;
    ok('临时项目登记成功', !!pid, JSON.stringify(pr).slice(0, 200));
    const q = `?project=${pid}`;

    const pf = await j('GET', `/api/import/preflight${q}`);
    const own = (pf.data && pf.data.ownership) || {};
    ok('preflight 200 且 ownership 存在', pf.status === 200 && !!own.registered, JSON.stringify(pf).slice(0, 200));
    const pfUn = own.unregistered || [];
    ok('preflight.unregistered 不含 4 个新登记 JSON 与 original/items.json', !pfUn.some((u) => [...NEW_FILES, 'original/items.json'].includes(u.path)), JSON.stringify(pfUn.map((u) => u.path)));
    ok('preflight.unregistered 不含任何 .json（仅剩未纳管 .tres / 通配）', pfUn.every((u) => !String(u.path).endsWith('.json')), JSON.stringify(pfUn.map((u) => u.path)));
    ok('preflight.ownership.fingerprint_mismatch = 0', (own.fingerprint_mismatch || []).length === 0, JSON.stringify(own.fingerprint_mismatch));
    ok('preflight.unregistered 与直算基线一致（无新增）', JSON.stringify(pfUn.map((u) => u.path).sort()) === JSON.stringify(report.unregistered.map((u) => u.path).sort()), `${JSON.stringify(pfUn.map((u) => u.path))} vs ${JSON.stringify(report.unregistered.map((u) => u.path))}`);

    const strict = await j('POST', `/api/import${q}&strict=1`, {});
    ok('strict=1 语义未放宽：未纳管 .tres 仍返回 409', strict.status === 409, JSON.stringify(strict).slice(0, 200));
    const errs = strict.errors || [];
    ok('409 错误不含 4 个新登记 JSON 与 original/items.json', !errs.some((e) => (e.paths || []).some((p) => [...NEW_FILES, 'original/items.json'].includes(p))), JSON.stringify(errs).slice(0, 300));
    ok('409 错误不含任何 .json 路径（无新增 unregistered）', !errs.some((e) => (e.paths || []).some((p) => String(p).endsWith('.json'))), JSON.stringify(errs).slice(0, 400));
    ok('strict 拒绝时未执行导入（无 stats/backup）', !(strict.data && (strict.data.stats || strict.data.backup)), '');

    // 篡改临时副本的 geo_rules.json 换行（LF→CRLF），验证登记指纹仍受强制比对（判定未弱化）
    const geoAbs = path.join(TMP_PROJECT, 'resources/data/codex/geo_rules.json');
    const geoBefore = fs.readFileSync(geoAbs, 'utf8');
    fs.writeFileSync(geoAbs, geoBefore.replace(/\n/g, '\r\n'), 'utf8');
    const repTamper = buildOwnershipReport({ projectPath: TMP_PROJECT, docText, managedRelPaths: deriveManagedRelPaths(TMP_PROJECT) });
    ok('篡改临时副本 geo_rules.json 换行 → fingerprint_mismatch 命中', repTamper.fingerprint_mismatch.some((m) => m.path === 'codex/geo_rules.json'), JSON.stringify(repTamper.fingerprint_mismatch.map((m) => m.path)));
    fs.writeFileSync(geoAbs, geoBefore, 'utf8');
  } finally {
    try { if (srv) srv.kill(); } catch { /* noop */ }
    await sleep(150);
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* noop */ }
  }

  console.log('\n[V5] README 只读口径与 server.js 一致（CN-R9）');
  const readme = fs.readFileSync(README_PATH, 'utf8');
  const serverJs = fs.readFileSync(SERVER_JS, 'utf8');
  const readmeLines = readme.split(/\r?\n/);
  const tblStart = readmeLines.findIndex((l) => /^\|\s*数据域\s*\|/.test(l));
  const tblLines = [];
  for (let i = tblStart; i >= 0 && i < readmeLines.length && readmeLines[i].startsWith('|'); i++) tblLines.push(readmeLines[i]);
  const table = tblLines.join('\n');
  ok('README 首期功能标明「只读模式」', /首期功能（只读模式）/.test(readme), '');
  const rows = table.split('\n').filter((l) => l.startsWith('|') && !/^\|\s*-+/.test(l) && !/数据域 \|/.test(l));
  ok('README 首期功能表 4 行全部 ❌ 只读', rows.length === 4 && rows.every((l) => /❌\s*只读/.test(l) && !/\|\s*✅\s*\|/.test(l)), JSON.stringify(rows));
  ok('README 不再出现「怪物数值 / 装备属性 ✅」旧口径', !/\|\s*怪物数值\s*\|[^\n]*\|\s*✅/.test(readme) && !/\|\s*装备属性\s*\|[^\n]*\|\s*✅/.test(readme), '');
  ok('README 明确全部域 writable:false / 无比可写域', /4 个数据域全部 `writable: false`/.test(readme) && /不是写入口/.test(readme), '');
  const writableFalse = (serverJs.match(/writable:\s*false/g) || []).length;
  const writableTrue = (serverJs.match(/writable:\s*true/g) || []).length;
  ok('server.js 4 个域全部 writable:false 且无 writable:true', writableFalse === 4 && writableTrue === 0, `false=${writableFalse} true=${writableTrue}`);
  ok('README 两个只读域来源与 server.js 一致（original/monsters.json、original/items.json）', /original\/monsters\.json/.test(table) && /original\/items\.json/.test(table) && /original\/monsters\.json/.test(serverJs) && /original\/items\.json/.test(serverJs), '');

  console.log('\n[V6] 真实游戏仓只读核对（内容未改）');
  const hashAfter = snapHashes();
  ok('真实游戏仓 5 个源文件 sha256 前后一致（测试未写入）', KEY_FILES.every((p) => hashBefore[p] === hashAfter[p]), JSON.stringify({ before: hashBefore, after: hashAfter }));

  console.log(`\nownership_fingerprint_complete.test.mjs: 通过 ${pass} / 失败 ${fail}（端口 ${PORT}）`);
  process.exitCode = fail ? 1 : 0;
}

try {
  await main();
} catch (e) {
  fail++;
  console.error('ownership_fingerprint_complete.test.mjs 异常:', e);
  process.exitCode = 1;
} finally {
  try { fs.rmSync(MOD_TMP, { recursive: true, force: true }); } catch { /* noop */ }
}
