// tests/security_paging.test.mjs — 会话 K（AB-PLAN-29 / A135）：AB-034 路径穿越 + AB-035 分页边界回归
// 用法：node asset-board/tests/security_paging.test.mjs（自起临时服务，端口 5290，临时项目副本，不写真实游戏仓）
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PORT = Number(process.env.SECURITY_PAGING_PORT || 5290);
const BASE = `http://127.0.0.1:${PORT}`;
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-security-paging-'));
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

// 与 run_all.mjs 顶部一致：临时项目复制 resources/data，assets 用目录联接只读
fs.mkdirSync(path.join(PROJECT_PATH, 'resources'), { recursive: true });
fs.mkdirSync(SAVE_DIR, { recursive: true });
copyTree(path.join(SOURCE_PROJECT, 'resources', 'data'), path.join(PROJECT_PATH, 'resources', 'data'));
try {
  fs.symlinkSync(path.join(SOURCE_PROJECT, 'assets'), path.join(PROJECT_PATH, 'assets'), process.platform === 'win32' ? 'junction' : 'dir');
} catch { /* noop：媒体索引可能为空，测试按实际 total 断言 */ }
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

const saveJson = (marker) => JSON.stringify({
  char_id: 'c_ok', save_version: 10, map_id: 'town', world_day: 3, updated_at: 1798500000,
  player: { level: 5, experience: 120 },
  solo: { player_name: '测试存档', level: 5, char_class: 'warrior', gender: 'male', gold: 100, location: 'town' },
  inventory: { equipment: { weapon: 'iron_sword' } },
  quests: {}, collection: { achievement_unlocked: [], codex_unlocked: [] },
  marker,
});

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
    ok('服务已启动（5290）', health && health.success === true, srvLog.slice(0, 200));
    if (!health) throw new Error('服务未启动：' + srvLog);

    const reg = await j('POST', '/api/projects', { name: '安全分页测试项目', path: PROJECT_PATH });
    ok('临时项目登记成功', reg.success === true && !!reg.data.id, JSON.stringify(reg).slice(0, 200));
    const pid = reg.data.id;
    const q = `?project=${encodeURIComponent(pid)}`;

    console.log('\n[K0] 临时项目全量导入（真实数据夹具）');
    const imp = await j('POST', `/api/projects/${pid}/import`, {});
    const assetTotal = (await j('GET', `/api/assets${q}`)).data.total;
    ok('导入成功且资产总数 > 500（分页上限可测）', imp.success === true && assetTotal > 500, JSON.stringify({ errors: imp.data && imp.data.errors, assetTotal }).slice(0, 240));

    // ─────────────── AB-034：存档恢复路径穿越 ───────────────
    console.log('\n[K1] AB-034 存档恢复 bak_dir 路径穿越防护');
    const saveName = 'char_ok.sav';
    const savePath = path.join(SAVE_DIR, saveName);
    const originalText = saveJson('ORIGINAL_BACKUP');
    const modifiedText = saveJson('CURRENT_MODIFIED');
    fs.writeFileSync(savePath, originalText, 'utf8');
    const bakRes = await j('POST', `/api/saves/${saveName}/backup${q}`, {});
    const bakDir = bakRes.data && bakRes.data.backup ? path.basename(bakRes.data.backup) : '';
    ok('合法备份生成 saves_* 备份目录', bakRes.success === true && /^saves_[A-Za-z0-9._-]+$/.test(bakDir), JSON.stringify(bakRes).slice(0, 200));

    // 修改当前档，随后验证非法恢复不会改动它
    const impSave = await j('POST', `/api/saves/import${q}`, { file: saveName, content: modifiedText });
    ok('导入改动存档成功（当前档 marker=CURRENT_MODIFIED）', impSave.success === true && fs.readFileSync(savePath, 'utf8') === modifiedText);

    // 在备份根之外准备同名越界文件（对应 Bug 复现步骤）
    const outsideDir = path.join(PROJECT_PATH, 'outside');
    fs.mkdirSync(outsideDir, { recursive: true });
    fs.writeFileSync(path.join(outsideDir, saveName), saveJson('OUTSIDE_TRAVERSAL'), 'utf8');

    const badBakDirs = [
      { label: '../../outside', value: '../../outside' },
      { label: '..', value: '..' },
      { label: '/abs/path', value: '/abs/path' },
      { label: 'C:\\Windows\\Temp', value: 'C:\\Windows\\Temp' },
      { label: 'C:/Windows/Temp', value: 'C:/Windows/Temp' },
      { label: 'a/../b', value: 'a/../b' },
      { label: 'saves_x/../../outside', value: 'saves_x/../../outside' },
      { label: 'saves_x\\..\\..\\outside', value: 'saves_x\\..\\..\\outside' },
      { label: '空字节 saves_x\\0evil', value: 'saves_x\0evil' },
      { label: '非 saves_ 前缀目录名', value: 'other_dir' },
      { label: 'URL 编码字面量', value: '%2e%2e%2foutside' },
    ];
    for (const bad of badBakDirs) {
      const r = await j('POST', `/api/saves/${saveName}/restore${q}`, { bak_dir: bad.value });
      ok(`非法 bak_dir ${bad.label} → 400`, r.status === 400 && r.success === false && Array.isArray(r.errors), JSON.stringify(r).slice(0, 220));
    }
    ok('多次非法恢复后当前档未被改写', fs.readFileSync(savePath, 'utf8') === modifiedText, '');
    const missingBody = await j('POST', `/api/saves/${saveName}/restore${q}`, {});
    ok('缺少 bak_dir → 400', missingBody.status === 400 && missingBody.success === false, JSON.stringify(missingBody).slice(0, 180));
    const badType = await j('POST', `/api/saves/${saveName}/restore${q}`, { bak_dir: 123 });
    ok('非字符串 bak_dir → 400', badType.status === 400 && badType.success === false, JSON.stringify(badType).slice(0, 180));
    const noExist = await j('POST', `/api/saves/${saveName}/restore${q}`, { bak_dir: 'saves_not_exists' });
    ok('合法格式但不存在的备份目录 → 404', noExist.status === 404 && noExist.success === false, JSON.stringify(noExist).slice(0, 180));
    ok('404 后当前档未被改写', fs.readFileSync(savePath, 'utf8') === modifiedText);

    // 合法恢复对照：必须逐字节一致
    const backupText = fs.readFileSync(path.join(PROJECT_PATH, '.asset-board', 'file_backups', bakDir, saveName), 'utf8');
    const restoreOk = await j('POST', `/api/saves/${saveName}/restore${q}`, { bak_dir: bakDir });
    ok('合法 bak_dir 恢复成功', restoreOk.status === 200 && restoreOk.success === true && restoreOk.data.restored === saveName && restoreOk.data.bak_dir === bakDir, JSON.stringify(restoreOk).slice(0, 220));
    ok('合法恢复逐字节一致（= 备份文本）', fs.readFileSync(savePath, 'utf8') === backupText && backupText === originalText, '');

    // 既有 isSafeSaveName 保护不倒退
    const travSave = await fetch(`${BASE}/api/saves/${encodeURIComponent('../../etc/passwd')}${q}`);
    ok('非法存档名仍被 400 拒绝（isSafeSaveName 不倒退）', travSave.status === 400, String(travSave.status));

    // core/saveFile.js 直接单测：白名单 + path.resolve 根目录边界
    const sf = await import(pathToFileURL(path.join(ROOT, 'server', 'src', 'core', 'saveFile.js')).href);
    ok('readSaveBackup 对越界 bak_dir 返回 null（根边界兜底）', sf.readSaveBackup(PROJECT_PATH, SAVE_DIR, saveName, '../../outside') === null);
    ok('readSaveBackup 对合法备份返回原文', sf.readSaveBackup(PROJECT_PATH, SAVE_DIR, saveName, bakDir) === backupText);
    ok('isSafeBackupDirName 白名单校验准确',
      sf.isSafeBackupDirName('saves_2026-12-30T01-02-03-000Z') === true
      && sf.isSafeBackupDirName('../../outside') === false
      && sf.isSafeBackupDirName('/abs') === false
      && sf.isSafeBackupDirName('C:\\temp') === false
      && sf.isSafeBackupDirName('saves_x/../saves_y') === false
      && sf.isSafeBackupDirName('saves_x\0evil') === false
      && sf.isSafeBackupDirName('') === false && sf.isSafeBackupDirName(null) === false);
    ok('isSafeSaveName 不倒退（合法 char_*.sav 通过，穿越/非 sav 拒绝）',
      sf.isSafeSaveName('char_ok.sav') === true
      && sf.isSafeSaveName('char_a-b_1.sav') === true
      && sf.isSafeSaveName('../char_ok.sav') === false
      && sf.isSafeSaveName('char_a.txt') === false
      && sf.isSafeSaveName('') === false && sf.isSafeSaveName(null) === false);

    // ─────────────── AB-035：三路由分页边界归一 ───────────────
    console.log('\n[K2] AB-035 /api/assets 分页边界');
    const allAssets = await j('GET', `/api/assets${q}`);
    ok('不传 page/limit 仍返回全部（既有语义不倒退）', allAssets.status === 200 && allAssets.data.paginated === false && allAssets.data.items.length === assetTotal && allAssets.data.total === assetTotal, JSON.stringify({ n: allAssets.data && allAssets.data.items && allAssets.data.items.length, total: assetTotal }).slice(0, 180));

    const aNeg = await j('GET', `/api/assets${q}&limit=-5&page=1`);
    ok('/api/assets limit=-5 夹到 1（不再拉全量）', aNeg.status === 200 && aNeg.data.limit === 1 && aNeg.data.items.length === 1 && aNeg.data.paginated === true && aNeg.data.total === assetTotal, JSON.stringify({ limit: aNeg.data && aNeg.data.limit, n: aNeg.data && aNeg.data.items && aNeg.data.items.length }).slice(0, 200));
    const aZero = await j('GET', `/api/assets${q}&limit=0&page=1`);
    ok('/api/assets limit=0 夹到 1', aZero.status === 200 && aZero.data.limit === 1 && aZero.data.items.length === 1, JSON.stringify({ limit: aZero.data && aZero.data.limit, n: aZero.data && aZero.data.items && aZero.data.items.length }));
    const aFrac = await j('GET', `/api/assets${q}&limit=2.5&page=1`);
    ok('/api/assets limit=2.5 向下取整为 2（不再 500 datatype mismatch）', aFrac.status === 200 && aFrac.data.limit === 2 && aFrac.data.items.length === 2, JSON.stringify({ status: aFrac.status, limit: aFrac.data && aFrac.data.limit, n: aFrac.data && aFrac.data.items && aFrac.data.items.length }).slice(0, 200));
    const aAbc = await j('GET', `/api/assets${q}&limit=abc&page=1`);
    ok('/api/assets limit=abc 回退默认 50（不 500）', aAbc.status === 200 && aAbc.data.limit === 50 && aAbc.data.items.length === 50, JSON.stringify({ status: aAbc.status, limit: aAbc.data && aAbc.data.limit, n: aAbc.data && aAbc.data.items && aAbc.data.items.length }).slice(0, 200));
    const aBig = await j('GET', `/api/assets${q}&limit=1e9&page=1`);
    ok('/api/assets limit=1e9 封顶 500', aBig.status === 200 && aBig.data.limit === 500 && aBig.data.items.length === 500 && aBig.data.has_more === true, JSON.stringify({ limit: aBig.data && aBig.data.limit, n: aBig.data && aBig.data.items && aBig.data.items.length }).slice(0, 200));
    const aLimitOnly = await j('GET', `/api/assets${q}&limit=99999`);
    ok('/api/assets limit=99999（无 page）仍封顶 500', aLimitOnly.status === 200 && aLimitOnly.data.limit === 500 && aLimitOnly.data.items.length === 500, JSON.stringify({ limit: aLimitOnly.data && aLimitOnly.data.limit, n: aLimitOnly.data && aLimitOnly.data.items && aLimitOnly.data.items.length }));
    const aPageNeg = await j('GET', `/api/assets${q}&limit=10&page=-1`);
    const aPage1 = await j('GET', `/api/assets${q}&limit=10&page=1`);
    ok('/api/assets page=-1 夹到 1（结果同 page=1）', aPageNeg.status === 200 && aPageNeg.data.page === 1 && aPageNeg.data.items.length === 10
      && aPageNeg.data.items.map((x) => x.id).join(',') === aPage1.data.items.map((x) => x.id).join(','), JSON.stringify({ page: aPageNeg.data && aPageNeg.data.page }));
    const aPageFrac = await j('GET', `/api/assets${q}&limit=10&page=1.5`);
    const aPageAbc = await j('GET', `/api/assets${q}&limit=10&page=abc`);
    ok('/api/assets page=1.5 / abc 归一为 1', aPageFrac.status === 200 && aPageFrac.data.page === 1 && aPageAbc.status === 200 && aPageAbc.data.page === 1
      && aPageAbc.data.items.map((x) => x.id).join(',') === aPage1.data.items.map((x) => x.id).join(','), JSON.stringify({ frac: aPageFrac.data && aPageFrac.data.page, abc: aPageAbc.data && aPageAbc.data.page }));
    const aPage2 = await j('GET', `/api/assets${q}&limit=10&page=2`);
    ok('/api/assets 正常分页 page=2 返回不同条目', aPage2.status === 200 && aPage2.data.page === 2 && aPage2.data.items.length === 10
      && aPage2.data.items[0].id !== aPage1.data.items[0].id);
    const aInf = await j('GET', `/api/assets${q}&limit=Infinity&page=1`);
    ok('/api/assets limit=Infinity 回退默认 50', aInf.status === 200 && aInf.data.limit === 50 && aInf.data.items.length === 50, JSON.stringify({ status: aInf.status, limit: aInf.data && aInf.data.limit }));

    console.log('\n[K3] AB-035 /api/media 分页边界（同口径）');
    const mediaBase = await j('GET', `/api/media${q}`);
    const mediaTotal = mediaBase.data.total;
    const mAll = await j('GET', `/api/media?limit=500&page=1${q ? '&project=' + encodeURIComponent(pid) : ''}`);
    ok('/api/media 基准 total 可读且默认 limit=50', mediaBase.status === 200 && mediaBase.data.limit === 50 && mediaBase.data.paginated === false && mediaBase.data.items.length === mediaTotal && mAll.status === 200, JSON.stringify({ total: mediaTotal, limit: mediaBase.data && mediaBase.data.limit }).slice(0, 200));
    const mNeg = await j('GET', `/api/media${q}&limit=-5&page=1`);
    ok('/api/media limit=-5 夹到 1（不再 slice(0,-1)）', mNeg.status === 200 && mNeg.data.limit === 1 && mNeg.data.items.length === Math.min(1, mediaTotal), JSON.stringify({ limit: mNeg.data && mNeg.data.limit, n: mNeg.data && mNeg.data.items && mNeg.data.items.length }));
    const mZero = await j('GET', `/api/media${q}&limit=0&page=1`);
    ok('/api/media limit=0 夹到 1', mZero.status === 200 && mZero.data.limit === 1 && mZero.data.items.length === Math.min(1, mediaTotal), JSON.stringify({ limit: mZero.data && mZero.data.limit }));
    const mFrac = await j('GET', `/api/media${q}&limit=2.5&page=1`);
    ok('/api/media limit=2.5 向下取整 2（不 500）', mFrac.status === 200 && mFrac.data.limit === 2 && mFrac.data.items.length === Math.min(2, mediaTotal), JSON.stringify({ status: mFrac.status, limit: mFrac.data && mFrac.data.limit }));
    const mAbc = await j('GET', `/api/media${q}&limit=abc&page=1`);
    ok('/api/media limit=abc 回退默认 50（不 500）', mAbc.status === 200 && mAbc.data.limit === 50 && mAbc.data.items.length === Math.min(50, mediaTotal), JSON.stringify({ status: mAbc.status, limit: mAbc.data && mAbc.data.limit }));
    const mBig = await j('GET', `/api/media${q}&limit=1e9&page=1`);
    ok('/api/media limit=1e9 封顶 500', mBig.status === 200 && mBig.data.limit === 500 && mBig.data.items.length === Math.min(500, mediaTotal), JSON.stringify({ limit: mBig.data && mBig.data.limit, n: mBig.data && mBig.data.items && mBig.data.items.length }));
    const mPageNeg = await j('GET', `/api/media${q}&limit=5&page=-1`);
    const mPage1 = await j('GET', `/api/media${q}&limit=5&page=1`);
    const mPageFrac = await j('GET', `/api/media${q}&limit=5&page=1.5`);
    const mPageAbc = await j('GET', `/api/media${q}&limit=5&page=abc`);
    ok('/api/media page=-1 / 1.5 / abc 均归一为 1', mPageNeg.status === 200 && mPageNeg.data.page === 1
      && mPageFrac.status === 200 && mPageFrac.data.page === 1
      && mPageAbc.status === 200 && mPageAbc.data.page === 1
      && mPageAbc.data.items.length === Math.min(5, mediaTotal)
      && mPageNeg.data.items.map((x) => x.id).join(',') === mPage1.data.items.map((x) => x.id).join(','),
      JSON.stringify({ neg: mPageNeg.data && mPageNeg.data.page, frac: mPageFrac.data && mPageFrac.data.page, abc: mPageAbc.data && mPageAbc.data.page }));
    const mPage2 = await j('GET', `/api/media${q}&limit=5&page=2`);
    ok('/api/media 正常分页 page=2 与 page=1 不重叠', mPage2.status === 200 && mPage2.data.page === 2
      && (mediaTotal <= 5 || mPage2.data.items[0].id !== mPage1.data.items[0].id));

    console.log('\n[K4] AB-035 /api/validate 分页边界（同口径）');
    const valBase = await j('GET', `/api/validate${q}`);
    const valTotal = valBase.data.total;
    ok('/api/validate 不传分页参数仍返回全部 issue 与 summary', valBase.status === 200 && valBase.data.paginated === false
      && valBase.data.issues.length === valTotal && valBase.data.summary && valBase.data.summary.total > 0, JSON.stringify({ total: valTotal, n: valBase.data && valBase.data.issues && valBase.data.issues.length }).slice(0, 200));

    const vNeg = await j('GET', `/api/validate${q}&limit=-1&page=1`);
    ok('/api/validate limit=-1 夹到 1（不再返回负 limit/截断全部）', vNeg.status === 200 && vNeg.data.limit === 1 && vNeg.data.issues.length === Math.min(1, valTotal), JSON.stringify({ limit: vNeg.data && vNeg.data.limit, n: vNeg.data && vNeg.data.issues && vNeg.data.issues.length }).slice(0, 200));
    const vZero = await j('GET', `/api/validate${q}&limit=0&page=1`);
    ok('/api/validate limit=0 夹到 1', vZero.status === 200 && vZero.data.limit === 1 && vZero.data.issues.length === Math.min(1, valTotal), JSON.stringify({ limit: vZero.data && vZero.data.limit }));
    const vFrac = await j('GET', `/api/validate${q}&limit=2.5&page=1`);
    ok('/api/validate limit=2.5 向下取整 2（不 500）', vFrac.status === 200 && vFrac.data.limit === 2 && vFrac.data.issues.length === Math.min(2, valTotal), JSON.stringify({ status: vFrac.status, limit: vFrac.data && vFrac.data.limit }));
    const vAbc = await j('GET', `/api/validate${q}&limit=abc&page=1`);
    ok('/api/validate limit=abc 回退默认 50（不 500）', vAbc.status === 200 && vAbc.data.limit === 50 && vAbc.data.issues.length === Math.min(50, valTotal), JSON.stringify({ status: vAbc.status, limit: vAbc.data && vAbc.data.limit }));
    const vBig = await j('GET', `/api/validate${q}&limit=1e9&page=1`);
    ok('/api/validate limit=1e9 封顶 500', vBig.status === 200 && vBig.data.limit === 500 && vBig.data.issues.length === Math.min(500, valTotal), JSON.stringify({ limit: vBig.data && vBig.data.limit, n: vBig.data && vBig.data.issues && vBig.data.issues.length }));
    const vPageNeg = await j('GET', `/api/validate${q}&limit=5&page=-1`);
    const vPage1 = await j('GET', `/api/validate${q}&limit=5&page=1`);
    const vPageFrac = await j('GET', `/api/validate${q}&limit=5&page=1.5`);
    const vPageAbc = await j('GET', `/api/validate${q}&limit=5&page=abc`);
    ok('/api/validate page=-1 / 1.5 / abc 均归一为 1', vPageNeg.status === 200 && vPageNeg.data.page === 1
      && vPageFrac.status === 200 && vPageFrac.data.page === 1
      && vPageAbc.status === 200 && vPageAbc.data.page === 1
      && vPageNeg.data.issues.length === Math.min(5, valTotal)
      && vPageAbc.data.issues.map((x) => `${x.code}|${x.biz_key}|${x.field}`).join(',') === vPage1.data.issues.map((x) => `${x.code}|${x.biz_key}|${x.field}`).join(','),
      JSON.stringify({ neg: vPageNeg.data && vPageNeg.data.page, frac: vPageFrac.data && vPageFrac.data.page, abc: vPageAbc.data && vPageAbc.data.page }));
    const vPage2 = await j('GET', `/api/validate${q}&limit=5&page=2`);
    ok('/api/validate 正常分页 page=2 返回后续条目', vPage2.status === 200 && vPage2.data.page === 2
      && (valTotal <= 5 || vPage2.data.issues[0].biz_key !== vPage1.data.issues[0].biz_key || vPage2.data.issues[0].field !== vPage1.data.issues[0].field || vPage2.data.issues[0].code !== vPage1.data.issues[0].code));

    console.log(`\n通过 ${pass} / 失败 ${fail}`);
    if (fail > 0) process.exitCode = 1;
  } finally {
    srv.kill('SIGTERM');
    await sleep(300);
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* noop */ }
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
