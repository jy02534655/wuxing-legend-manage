// tests/backup_drill.test.mjs — 会话 AQ（AB-PLAN-61 / AB-REQ-65 / A167）：管理台备份/恢复灾难演练
//
// 覆盖：
//   AQ-1 临时项目（os.tmpdir()）小规模真实源副本 + assets 只读联接：
//        snapshot() 备份 → 记录 asset-board.db sha256 与全部资产条目 → 模拟误删/篡改资产与源文件副本
//        → 从备份恢复 → 逐条比对资产数、data、entry_hash 与格式指纹逐字节一致
//   AQ-2 存档恢复白名单联动（K：isSafeBackupDirName / readSaveBackup / POST /api/saves/:name/restore）：
//        合法 saves_<ISO> 备份逐字节恢复；../../outside 等非法 bak_dir 拒绝 400 且不改写当前存档
//   全程不碰真实项目库与真实游戏仓（演练前后核对真实库/真实源文件 mtime 不变）。
//
// 用法：node asset-board/tests/backup_drill.test.mjs（端口 5258，临时项目隔离）
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PORT = Number(process.env.BACKUP_DRILL_PORT || 5258);
const BASE = `http://127.0.0.1:${PORT}`;
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';

// 隔离必须在动态 import db.js/backup.js 之前完成
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-backup-drill-'));
process.env.ASSETBOARD_DATA_DIR = DATA_DIR;
const PROJECT_PATH = path.join(DATA_DIR, 'proj');
const SAVE_DIR = path.join(DATA_DIR, 'saves');
const COLD_SRC = path.join(DATA_DIR, 'cold_source_backup');

// 小规模真实源子集：覆盖 CRLF/LF、尾换行有无等真实格式指纹
const SUBSET = [
  'resources/data/items/items.json',          // 2sp / CRLF / 尾换行有 / 无 BOM
  'resources/data/achievements/achievements.json', // 2sp / CRLF / 尾换行无 / 无 BOM
  'resources/data/shops/shops.json',          // 2sp / CRLF / 尾换行有 / 无 BOM
  'resources/data/original/set_bonuses.json', // 2sp / CRLF / 尾换行有 / 无 BOM
  'resources/data/quests/quests.json',        // 2sp / LF   / 尾换行有 / 无 BOM
];
const SUBSET_CATEGORIES = ['item', 'shop', 'achievement', 'equip_set', 'quest'];

const sha256Buf = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const sha256Text = (text) => sha256Buf(Buffer.from(text, 'utf8'));
const sha256File = (file) => sha256Buf(fs.readFileSync(file));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};

function copyFileInto(rel, destRoot) {
  const src = path.join(SOURCE_PROJECT, ...rel.split('/'));
  const dest = path.join(destRoot, ...rel.split('/'));
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

function statSig(p) {
  try {
    const st = fs.statSync(p);
    return { exists: true, mtimeMs: st.mtimeMs, size: st.size, isDir: st.isDirectory() };
  } catch { return { exists: false }; }
}

async function main() {
  const { detectFingerprint, describeFingerprint, sameFingerprint } = await import(
    pathToFileURL(path.join(ROOT, 'server', 'src', 'core', 'formatFingerprint.js')).href
  );
  const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  // ─────────────── 临时项目搭建（真实仓零写入） ───────────────
  console.log('\n[0] 临时项目搭建：小规模真实源副本 + assets 只读联接');
  fs.mkdirSync(PROJECT_PATH, { recursive: true });
  fs.mkdirSync(SAVE_DIR, { recursive: true });
  for (const rel of SUBSET) {
    copyFileInto(rel, PROJECT_PATH);
    copyFileInto(rel, COLD_SRC); // 演练用冷备副本（仅临时目录内）
  }
  let assetsLinked = false;
  try {
    fs.symlinkSync(path.join(SOURCE_PROJECT, 'assets'), path.join(PROJECT_PATH, 'assets'), process.platform === 'win32' ? 'junction' : 'dir');
    assetsLinked = true;
  } catch { /* noop */ }
  const kindSrc = path.join(SOURCE_PROJECT, 'scripts', 'core', 'g_original_monster_table.gd');
  if (fs.existsSync(kindSrc)) {
    fs.mkdirSync(path.join(PROJECT_PATH, 'scripts', 'core'), { recursive: true });
    fs.copyFileSync(kindSrc, path.join(PROJECT_PATH, 'scripts', 'core', 'g_original_monster_table.gd'));
  }

  ok('临时项目位于 os.tmpdir() 且与真实游戏仓目录隔离',
    path.resolve(PROJECT_PATH).startsWith(path.resolve(os.tmpdir()))
    && !path.resolve(PROJECT_PATH).startsWith(path.resolve(SOURCE_PROJECT)));
  ok('assets 只读目录联接已建立', assetsLinked || fs.existsSync(path.join(PROJECT_PATH, 'assets')));

  // 源文件基线：字节 sha256 + 格式指纹
  const sourceBaseline = {};
  for (const rel of SUBSET) {
    const abs = path.join(PROJECT_PATH, ...rel.split('/'));
    const buf = fs.readFileSync(abs);
    const fp = detectFingerprint(buf.toString('utf8'));
    sourceBaseline[rel] = { sha: sha256Buf(buf), size: buf.length, fp, fpDesc: describeFingerprint(fp) };
  }
  ok('基线源文件格式指纹符合真实值（items=2sp/CRLF/尾换行Y，achievements=尾换行N，quests=LF）',
    sourceBaseline[SUBSET[0]].fpDesc === 'indent=2sp eol=CRLF trailingNewline=Y bom=N'
    && sourceBaseline[SUBSET[1]].fpDesc === 'indent=2sp eol=CRLF trailingNewline=N bom=N'
    && sourceBaseline[SUBSET[4]].fpDesc === 'indent=2sp eol=LF trailingNewline=Y bom=N',
    JSON.stringify(SUBSET.map((r) => sourceBaseline[r].fpDesc)));

  // 真实库 / 真实游戏仓基线（只读 stat + 源文件 sha256），演练结束必须原样
  const REAL_DB = path.join(SOURCE_PROJECT, '.asset-board', 'asset-board.db');
  const realWatch = {
    db: statSig(REAL_DB),
    assetBoardDir: statSig(path.join(SOURCE_PROJECT, '.asset-board')),
    assetsDir: statSig(path.join(SOURCE_PROJECT, 'assets')),
    projectRoot: statSig(SOURCE_PROJECT),
  };
  const realSourceSigs = {};
  for (const rel of SUBSET) {
    const abs = path.join(SOURCE_PROJECT, ...rel.split('/'));
    realSourceSigs[rel] = { stat: statSig(abs), sha: sha256File(abs) };
  }

  const t0 = Date.now();
  const timings = {};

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
  let srvStopped = false;
  const stopSrv = async () => {
    if (srvStopped) return;
    srvStopped = true;
    try { srv.kill('SIGTERM'); } catch { /* noop */ }
    for (let i = 0; i < 30; i++) {
      if (srv.exitCode !== null) break;
      await sleep(100);
    }
  };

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

  try {
    let health = null;
    for (let i = 0; i < 60; i++) {
      try { health = await j('GET', '/api/health'); if (health.success) break; } catch { /* retry */ }
      await sleep(200);
    }
    ok(`服务已启动（${PORT}）`, health && health.success === true, srvLog.slice(0, 300));
    if (!health) throw new Error('服务未启动：' + srvLog.slice(-1200));

    const reg = await j('POST', '/api/projects', { name: 'AQ备份恢复演练临时项目', path: PROJECT_PATH });
    ok('临时项目登记成功', reg.success === true && !!reg.data.id, JSON.stringify(reg).slice(0, 200));
    const pid = reg.data.id;
    const q = `?project=${encodeURIComponent(pid)}`;

    // ─────────────── 导入（小规模真实源子集） ───────────────
    console.log('\n[AQ-1] 小规模真实源导入与 snapshot() 备份');
    const impT = Date.now();
    const imp = await j('POST', `/api/projects/${pid}/import${q}`, { categories: SUBSET_CATEGORIES });
    timings.import_ms = Date.now() - impT;
    ok('5 个分类导入成功且无错误', imp.success === true && Array.isArray(imp.data.errors) && imp.data.errors.length === 0,
      JSON.stringify(imp.data && imp.data.errors).slice(0, 300));
    ok('导入结果仅包含所选 5 个分类',
      imp.success === true && Object.keys(imp.data.by_category || {}).sort().join(',') === [...SUBSET_CATEGORIES].sort().join(','),
      JSON.stringify(Object.keys((imp.data && imp.data.by_category) || {})));

    const expBefore = await j('GET', `/api/backup/export${q}`);
    ok('导出接口可用且资产数 > 0', expBefore.status === 200 && expBefore.success === true && Array.isArray(expBefore.data.tables.asset) && expBefore.data.tables.asset.length > 0);
    const rowsBefore = [...expBefore.data.tables.asset].sort((a, b) => String(a.id).localeCompare(String(b.id)));
    const preCount = rowsBefore.length;
    const preByCat = rowsBefore.reduce((m, r) => { m[r.category] = (m[r.category] || 0) + 1; return m; }, {});
    const preEntryHash = rowsBefore.filter((r) => r.entry_hash && String(r.entry_hash).length > 0).length;
    ok('基线资产条目含 data 与 entry_hash（item 等分类条目级哈希非空）', preEntryHash > 0, `preEntryHash=${preEntryHash}`);

    // snapshot() 备份（POST /api/backup 内部即 snapshot()）
    const snapT = Date.now();
    const snap = await j('POST', `/api/backup${q}`, { reason: 'aq-drill-pre' });
    timings.snapshot_ms = Date.now() - snapT;
    const backupPath = snap.data && snap.data.path ? snap.data.path : '';
    ok('snapshot() 备份成功且文件落在临时项目 .asset-board/backups 下',
      snap.status === 200 && snap.success === true && /^asset-board-.+\.db$/.test(snap.data.name)
      && path.resolve(backupPath).startsWith(path.resolve(PROJECT_PATH, '.asset-board', 'backups'))
      && fs.existsSync(backupPath) && fs.statSync(backupPath).size > 0,
      JSON.stringify(snap).slice(0, 260));
    const backupSha = sha256File(backupPath);
    const dbPath = path.join(PROJECT_PATH, '.asset-board', 'asset-board.db');
    const dbShaAtBackup = sha256File(dbPath);
    ok('备份文件与快照时刻项目库逐字节一致（sha256 相同）', backupSha === dbShaAtBackup, `backup=${backupSha.slice(0, 12)} live=${dbShaAtBackup.slice(0, 12)}`);
    const snapCheck = new DatabaseSync(backupPath, { readOnly: true });
    const snapIntegrity = snapCheck.prepare('PRAGMA integrity_check').get();
    snapCheck.close();
    ok('备份库 PRAGMA integrity_check = ok', !!snapIntegrity && Object.values(snapIntegrity)[0] === 'ok', JSON.stringify(snapIntegrity));

    console.log(`  · 基线：资产 ${preCount} 条，entry_hash 非空 ${preEntryHash} 条，分类分布 ${JSON.stringify(preByCat)}`);
    console.log(`  · 备份：${snap.data.name}（${snap.data.size} 字节，sha256=${backupSha}）`);

    // ─────────────── 模拟灾难：误删 / 篡改资产 + 脏数据 + 源文件副本篡改 ───────────────
    console.log('\n[AQ-1] 模拟误删 / 篡改（资产 + 源文件副本）');
    const tamperT = Date.now();
    const victimDelete = [rowsBefore.find((r) => r.category === 'item'), rowsBefore.find((r) => r.category === 'quest')].filter(Boolean);
    ok('已选出 2 条待误删资产（item + quest）', victimDelete.length === 2 && new Set(victimDelete.map((r) => r.category)).size === 2);
    for (const v of victimDelete) {
      const del = await j('DELETE', `/api/assets/${v.id}${q}&force=1`);
      ok(`误删资产 ${v.category}/${v.biz_key} 成功`, del.status === 200 && del.success === true, JSON.stringify(del).slice(0, 200));
    }
    const victimTamper = [
      rowsBefore.find((r) => r.category === 'shop'),
      rowsBefore.find((r) => r.category === 'achievement'),
      rowsBefore.find((r) => r.category === 'equip_set'),
    ].filter(Boolean);
    ok('已选出 3 条待篡改资产（shop / achievement / equip_set）', victimTamper.length === 3, JSON.stringify(victimTamper.map((r) => r.category)));

    // 直接改临时项目库：篡改 data / entry_hash / source_hash，并插入 1 条脏资产
    const tdb = new DatabaseSync(dbPath);
    tdb.exec('PRAGMA busy_timeout = 5000;');
    for (const v of victimTamper) {
      tdb.prepare("UPDATE asset SET data = ?, entry_hash = ?, source_hash = ?, name = ? WHERE id = ?")
        .run(JSON.stringify({ drill_tampered: true, category: v.category }), 'TAMPERED_' + String(v.entry_hash || '').slice(0, 16), 'TAMPERED_SRC', 'TAMPERED_' + v.name, v.id);
    }
    tdb.prepare(`INSERT INTO asset (id, project_id, category, biz_key, name, subtype, status, data, search_text, source_path, source_hash, entry_hash, source_kind, created_at)
                 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run('ast_aq_drill_bogus', pid, 'item', 'aq_drill_bogus_item', '演练脏资产', '', 'draft', '{"bogus":true}', '', '', '', '', 'live', new Date().toISOString());
    tdb.close();

    const expTampered = await j('GET', `/api/backup/export${q}`);
    const rowsTampered = expTampered.data.tables.asset;
    ok('误删/篡改/脏数据在项目库中真实生效（资产数 = 基线 -2 +1）',
      rowsTampered.length === preCount - 1
      && victimDelete.every((v) => !rowsTampered.some((r) => r.id === v.id))
      && rowsTampered.some((r) => r.id === 'ast_aq_drill_bogus')
      && victimTamper.every((v) => {
        const cur = rowsTampered.find((r) => r.id === v.id);
        return cur && cur.data !== v.data && cur.entry_hash !== v.entry_hash;
      }),
      JSON.stringify({ before: preCount, now: rowsTampered.length }).slice(0, 200));
    ok('灾难后项目库文件 sha256 已偏离备份', sha256File(dbPath) !== backupSha);

    // 篡改临时项目里的源文件副本（不同故障形态：改换行 / 改尾换行并改内容 / 删除 / 仅改内容）
    const itemsAbs = path.join(PROJECT_PATH, ...SUBSET[0].split('/'));
    const achAbs = path.join(PROJECT_PATH, ...SUBSET[1].split('/'));
    const shopsAbs = path.join(PROJECT_PATH, ...SUBSET[2].split('/'));
    const questsAbs = path.join(PROJECT_PATH, ...SUBSET[4].split('/'));
    fs.writeFileSync(itemsAbs, fs.readFileSync(itemsAbs, 'utf8').replace(/\r\n/g, '\n'), 'utf8'); // CRLF → LF
    const achRaw = JSON.parse(fs.readFileSync(achAbs, 'utf8').replace(/^\uFEFF/, ''));
    achRaw.__drill_tampered = true;
    fs.writeFileSync(achAbs, JSON.stringify(achRaw, null, 2).split('\n').join('\r\n') + '\r\n', 'utf8'); // 新增尾换行 + 内容变异
    fs.unlinkSync(questsAbs); // 误删源文件副本
    const shopsRaw = JSON.parse(fs.readFileSync(shopsAbs, 'utf8').replace(/^\uFEFF/, ''));
    shopsRaw.__drill_tampered = true;
    fs.writeFileSync(shopsAbs, JSON.stringify(shopsRaw, null, 2).split('\n').join('\r\n') + '\r\n', 'utf8'); // 指纹保持、内容变异

    const itemsFpT = detectFingerprint(fs.readFileSync(itemsAbs, 'utf8'));
    const achFpT = detectFingerprint(fs.readFileSync(achAbs, 'utf8'));
    ok('源副本篡改已造成格式指纹漂移（items CRLF→LF；achievements 尾换行 N→Y）',
      itemsFpT.eol === '\n' && sourceBaseline[SUBSET[0]].fp.eol === '\r\n'
      && achFpT.trailingNewline === true && sourceBaseline[SUBSET[1]].fp.trailingNewline === false,
      JSON.stringify({ items: itemsFpT, ach: achFpT }));
    ok('源副本篡改/删除已造成字节偏离（quests 缺失；items/achievements/shops sha 变化）',
      !fs.existsSync(questsAbs)
      && sha256File(itemsAbs) !== sourceBaseline[SUBSET[0]].sha
      && sha256File(achAbs) !== sourceBaseline[SUBSET[1]].sha
      && sha256File(shopsAbs) !== sourceBaseline[SUBSET[2]].sha);
    timings.tamper_ms = Date.now() - tamperT;

    // ─────────────── 从 snapshot() 备份恢复 ───────────────
    console.log('\n[AQ-1] 从快照恢复（POST /api/backup/restore）并逐条比对');
    const restoreT = Date.now();
    const restored = await j('POST', `/api/backup/restore${q}`, { name: snap.data.name });
    timings.db_restore_ms = Date.now() - restoreT;
    ok('快照恢复接口成功返回', restored.status === 200 && restored.success === true && restored.data && restored.data.restored === snap.data.name, JSON.stringify(restored).slice(0, 220));

    const verifyT = Date.now();
    const dbShaAfterRestore = sha256File(dbPath);
    ok('恢复后项目库与备份文件逐字节一致（sha256 相同）', dbShaAfterRestore === backupSha, `after=${dbShaAfterRestore.slice(0, 12)} backup=${backupSha.slice(0, 12)}`);

    const expAfter = await j('GET', `/api/backup/export${q}`);
    const rowsAfter = [...expAfter.data.tables.asset].sort((a, b) => String(a.id).localeCompare(String(b.id)));
    ok('恢复后资产数完全一致', rowsAfter.length === preCount, `${rowsAfter.length} vs ${preCount}`);
    let mismatch = null;
    for (let i = 0; i < rowsBefore.length; i++) {
      const b = rowsBefore[i];
      const a = rowsAfter[i];
      if (!a || a.id !== b.id || a.data !== b.data || a.entry_hash !== b.entry_hash
        || a.source_hash !== b.source_hash || a.category !== b.category || a.biz_key !== b.biz_key
        || a.name !== b.name || a.status !== b.status) {
        mismatch = { index: i, before: b && { id: b.id, category: b.category, biz_key: b.biz_key }, after: a && { id: a.id, entry_hash: a.entry_hash } };
        break;
      }
    }
    ok('逐条比对 id/category/biz_key/name/status/data/entry_hash/source_hash 全部一致', mismatch === null, JSON.stringify(mismatch));
    ok('恢复后 entry_hash 非空条数与基线一致', rowsAfter.filter((r) => r.entry_hash && String(r.entry_hash).length > 0).length === preEntryHash);
    ok('被误删资产已回归、被篡改资产已还原、脏资产已消失',
      victimDelete.every((v) => rowsAfter.some((r) => r.id === v.id && r.data === v.data && r.entry_hash === v.entry_hash))
      && victimTamper.every((v) => { const cur = rowsAfter.find((r) => r.id === v.id); return cur && cur.data === v.data && cur.entry_hash === v.entry_hash; })
      && !rowsAfter.some((r) => r.id === 'ast_aq_drill_bogus'));
    const expCheck = new DatabaseSync(dbPath, { readOnly: true });
    const expIntegrity = expCheck.prepare('PRAGMA integrity_check').get();
    expCheck.close();
    ok('恢复后项目库 PRAGMA integrity_check = ok', !!expIntegrity && Object.values(expIntegrity)[0] === 'ok', JSON.stringify(expIntegrity));

    const apiList = await j('GET', `/api/assets?limit=1&page=1${'&project=' + encodeURIComponent(pid)}`);
    ok('恢复后 /api/assets total 与基线一致', apiList.status === 200 && apiList.data && apiList.data.total === preCount, JSON.stringify({ total: apiList.data && apiList.data.total, preCount }));

    // 源文件副本恢复：从演练冷备逐字节回拷，然后比对字节 + 格式指纹
    for (const rel of SUBSET) {
      const src = path.join(COLD_SRC, ...rel.split('/'));
      const dest = path.join(PROJECT_PATH, ...rel.split('/'));
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(src, dest);
    }
    let srcOk = true;
    const srcReport = {};
    for (const rel of SUBSET) {
      const abs = path.join(PROJECT_PATH, ...rel.split('/'));
      const buf = fs.readFileSync(abs);
      const fp = detectFingerprint(buf.toString('utf8'));
      const sameBytes = sha256Buf(buf) === sourceBaseline[rel].sha;
      const sameFp = sameFingerprint(fp, sourceBaseline[rel].fp) && eq(fp, sourceBaseline[rel].fp);
      srcReport[rel] = { shaOk: sameBytes, fpOk: sameFp, fp: describeFingerprint(fp) };
      if (!sameBytes || !sameFp) srcOk = false;
    }
    ok('源文件副本恢复后逐字节一致（sha256 相同）且格式指纹零漂移', srcOk, JSON.stringify(srcReport));
    ok('恢复后源文件格式指纹与基线逐项相等（indent/eol/trailingNewline/bom）',
      SUBSET.every((rel) => {
        const fp = detectFingerprint(fs.readFileSync(path.join(PROJECT_PATH, ...rel.split('/')), 'utf8'));
        return sameFingerprint(fp, sourceBaseline[rel].fp) && eq(fp, sourceBaseline[rel].fp);
      }),
      JSON.stringify(SUBSET.map((rel) => srcReport[rel] && srcReport[rel].fp)));
    timings.verify_ms = Date.now() - verifyT;

    // ─────────────── AQ-2：存档恢复白名单联动（K 的 isSafeBackupDirName / readSaveBackup） ───────────────
    console.log('\n[AQ-2] 存档恢复白名单联动（saves_<ISO> 合法恢复 / 非法 bak_dir 拒绝 400）');
    const sfT = Date.now();
    const sf = await import(pathToFileURL(path.join(ROOT, 'server', 'src', 'core', 'saveFile.js')).href);
    const saveName = 'char_aq_drill.sav';
    const savePath = path.join(SAVE_DIR, saveName);
    const saveObj = {
      char_id: 'c_aq_drill', save_version: 10, map_id: 'town', world_day: 3, updated_at: 1798500000,
      player: { level: 12, experience: 340 },
      solo: { player_name: 'AQ演练存档', level: 12, char_class: 'warrior', gender: 'male', gold: 520, location: 'town' },
      inventory: { equipment: { weapon: 'iron_sword' } },
      quests: {}, collection: { achievement_unlocked: [], codex_unlocked: [] },
    };
    const saveOriginalText = JSON.stringify(saveObj, null, 2).split('\n').join('\r\n') + '\r\n';
    const saveModifiedText = JSON.stringify({ ...saveObj, solo: { ...saveObj.solo, gold: 999 }, marker: 'CURRENT_MODIFIED' }, null, 2) + '\n';
    const saveOriginalBuf = Buffer.from(saveOriginalText, 'utf8');
    const saveModifiedBuf = Buffer.from(saveModifiedText, 'utf8');
    const saveFp = detectFingerprint(saveOriginalText);
    fs.writeFileSync(savePath, saveOriginalBuf);

    const bakRes = await j('POST', `/api/saves/${saveName}/backup${q}`, {});
    const bakDir = bakRes.data && bakRes.data.backup ? path.basename(bakRes.data.backup) : '';
    ok('合法备份生成 saves_<ISO> 备份目录且通过 isSafeBackupDirName()',
      bakRes.status === 200 && bakRes.success === true && /^saves_[A-Za-z0-9._-]+$/.test(bakDir) && sf.isSafeBackupDirName(bakDir) === true,
      JSON.stringify(bakRes).slice(0, 220));
    const bakFile = path.join(PROJECT_PATH, '.asset-board', 'file_backups', bakDir, saveName);
    ok('台账备份文件与当前存档逐字节一致', fs.existsSync(bakFile) && Buffer.compare(fs.readFileSync(bakFile), saveOriginalBuf) === 0);

    const listBackups = await j('GET', `/api/saves/backups/${saveName}${q}`);
    ok('备份列表包含该 saves_<ISO> 目录', listBackups.status === 200 && listBackups.success === true
      && Array.isArray(listBackups.data.backups) && listBackups.data.backups.some((b) => b.dir === bakDir && b.file === saveName),
      JSON.stringify(listBackups).slice(0, 220));

    const impSave = await j('POST', `/api/saves/import${q}`, { file: saveName, content: saveModifiedText });
    ok('导入改动当前存档成功（marker=CURRENT_MODIFIED）', impSave.status === 200 && impSave.success === true
      && Buffer.compare(fs.readFileSync(savePath), saveModifiedBuf) === 0, JSON.stringify(impSave).slice(0, 200));

    // 备份根目录之外准备同名越界文件（../../outside 解析到 PROJECT_PATH/outside/char_aq_drill.sav）
    const outsideDir = path.join(PROJECT_PATH, 'outside');
    fs.mkdirSync(outsideDir, { recursive: true });
    fs.writeFileSync(path.join(outsideDir, saveName), JSON.stringify({ ...saveObj, marker: 'OUTSIDE_TRAVERSAL' }), 'utf8');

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
      ok(`非法 bak_dir ${bad.label} → 400 且 field=bak_dir`,
        r.status === 400 && r.success === false && Array.isArray(r.errors) && r.errors[0] && r.errors[0].field === 'bak_dir',
        JSON.stringify(r).slice(0, 220));
    }
    ok('全部非法恢复尝试后当前存档字节未被改写', Buffer.compare(fs.readFileSync(savePath), saveModifiedBuf) === 0);
    const missingBody = await j('POST', `/api/saves/${saveName}/restore${q}`, {});
    ok('缺少 bak_dir → 400 field=bak_dir', missingBody.status === 400 && missingBody.success === false
      && missingBody.errors && missingBody.errors[0] && missingBody.errors[0].field === 'bak_dir', JSON.stringify(missingBody).slice(0, 180));
    const badType = await j('POST', `/api/saves/${saveName}/restore${q}`, { bak_dir: 123 });
    ok('非字符串 bak_dir → 400 field=bak_dir', badType.status === 400 && badType.success === false
      && badType.errors && badType.errors[0] && badType.errors[0].field === 'bak_dir', JSON.stringify(badType).slice(0, 180));
    const noExist = await j('POST', `/api/saves/${saveName}/restore${q}`, { bak_dir: 'saves_not_exists' });
    ok('合法格式但备份不存在 → 404 且不改写当前存档', noExist.status === 404 && noExist.success === false
      && Buffer.compare(fs.readFileSync(savePath), saveModifiedBuf) === 0, JSON.stringify(noExist).slice(0, 180));

    // core/saveFile.js 直接单测（K 的边界与白名单）
    ok('isSafeBackupDirName 白名单准确（合法 saves_<ISO> / 非法穿越、盘符、空字节、超长、null 全拒绝）',
      sf.isSafeBackupDirName('saves_2026-12-30T01-02-03-000Z') === true
      && sf.isSafeBackupDirName(bakDir) === true
      && sf.isSafeBackupDirName('../../outside') === false
      && sf.isSafeBackupDirName('..') === false
      && sf.isSafeBackupDirName('/abs') === false
      && sf.isSafeBackupDirName('C:\\temp') === false
      && sf.isSafeBackupDirName('C:/temp') === false
      && sf.isSafeBackupDirName('saves_x/../saves_y') === false
      && sf.isSafeBackupDirName('saves_x\\..\\saves_y') === false
      && sf.isSafeBackupDirName('saves_x\0evil') === false
      && sf.isSafeBackupDirName('other_dir') === false
      && sf.isSafeBackupDirName('saves_' + 'a'.repeat(210)) === false
      && sf.isSafeBackupDirName('') === false
      && sf.isSafeBackupDirName(null) === false
      && sf.isSafeBackupDirName(123) === false);
    ok('isSafeSaveName 不倒退（char_*.sav 合法；穿越/非 sav 拒绝）',
      sf.isSafeSaveName(saveName) === true
      && sf.isSafeSaveName('char_a-b_1.sav') === true
      && sf.isSafeSaveName('../char_ok.sav') === false
      && sf.isSafeSaveName('char_a.txt') === false
      && sf.isSafeSaveName('') === false && sf.isSafeSaveName(null) === false);
    ok('readSaveBackup 对越界/非法 bak_dir 与非法存档名均返回 null',
      sf.readSaveBackup(PROJECT_PATH, SAVE_DIR, saveName, '../../outside') === null
      && sf.readSaveBackup(PROJECT_PATH, SAVE_DIR, saveName, '..') === null
      && sf.readSaveBackup(PROJECT_PATH, SAVE_DIR, saveName, '/abs') === null
      && sf.readSaveBackup(PROJECT_PATH, SAVE_DIR, saveName, 'C:\\temp') === null
      && sf.readSaveBackup(PROJECT_PATH, SAVE_DIR, saveName, 'saves_x/../saves_y') === null
      && sf.readSaveBackup(PROJECT_PATH, SAVE_DIR, saveName, null) === null
      && sf.readSaveBackup(PROJECT_PATH, SAVE_DIR, '../char_aq_drill.sav', bakDir) === null);
    ok('readSaveBackup 对合法 saves_<ISO> 返回备份原文（逐字节等于原始存档文本）',
      sf.readSaveBackup(PROJECT_PATH, SAVE_DIR, saveName, bakDir) === saveOriginalText);

    // 合法恢复对照：逐字节一致 + 格式指纹零漂移
    const restoreOk = await j('POST', `/api/saves/${saveName}/restore${q}`, { bak_dir: bakDir });
    ok('合法 saves_<ISO> 恢复成功（200, restored/bak_dir 回显正确）',
      restoreOk.status === 200 && restoreOk.success === true && restoreOk.data.restored === saveName && restoreOk.data.bak_dir === bakDir,
      JSON.stringify(restoreOk).slice(0, 220));
    const restoredSaveBuf = fs.readFileSync(savePath);
    ok('合法恢复后当前存档与备份逐字节一致（Buffer 相同、sha256 相同）',
      Buffer.compare(restoredSaveBuf, saveOriginalBuf) === 0 && sha256Buf(restoredSaveBuf) === sha256Buf(saveOriginalBuf));
    const restoredFp = detectFingerprint(restoredSaveBuf.toString('utf8'));
    ok('合法恢复后格式指纹零漂移（2sp / CRLF / 尾换行Y / 无 BOM）',
      sameFingerprint(restoredFp, saveFp) && eq(restoredFp, saveFp)
      && describeFingerprint(restoredFp) === 'indent=2sp eol=CRLF trailingNewline=Y bom=N',
      describeFingerprint(restoredFp));
    timings.save_drill_ms = Date.now() - sfT;

    // ─────────────── 附加：物理损坏项目库后 core 层 restoreBackup 恢复 ───────────────
    console.log('\n[AQ-1+] 项目库物理损坏（写入垃圾字节）后 restoreBackup() 直接恢复');
    const physT = Date.now();
    await stopSrv();
    await sleep(250);
    for (const side of [`${dbPath}-wal`, `${dbPath}-shm`]) { try { fs.unlinkSync(side); } catch { /* noop */ } }
    fs.writeFileSync(dbPath, Buffer.alloc(4096, 0xab)); // 模拟数据库文件物理损坏
    let corruptFailed = false;
    try {
      const cd = new DatabaseSync(dbPath, { readOnly: true });
      try { cd.prepare('SELECT COUNT(*) c FROM asset').get(); } catch { corruptFailed = true; }
      try { cd.close(); } catch { /* noop */ }
    } catch { corruptFailed = true; }
    ok('损坏后的项目库无法正常读取（灾难场景成立）', corruptFailed && sha256File(dbPath) !== backupSha);

    const backupMod = await import(pathToFileURL(path.join(ROOT, 'server', 'src', 'core', 'backup.js')).href);
    const dbMod = await import(pathToFileURL(path.join(ROOT, 'server', 'src', 'core', 'db.js')).href);
    const drillProject = { id: pid, name: 'AQ备份恢复演练临时项目', path: PROJECT_PATH };
    const physRestore = backupMod.restoreBackup(drillProject, snap.data.name);
    ok('core restoreBackup() 返回 restored=快照名', physRestore && physRestore.restored === snap.data.name, JSON.stringify(physRestore).slice(0, 160));
    dbMod.closeDb(pid);
    ok('物理损坏恢复后项目库与备份文件逐字节一致（sha256 相同）', sha256File(dbPath) === backupSha, `${sha256File(dbPath).slice(0, 12)} vs ${backupSha.slice(0, 12)}`);
    const pdb = new DatabaseSync(dbPath, { readOnly: true });
    const pInt = pdb.prepare('PRAGMA integrity_check').get();
    const pRows = pdb.prepare('SELECT id, category, biz_key, name, status, data, entry_hash, source_hash, source_kind FROM asset WHERE project_id = ? ORDER BY id').all(pid);
    pdb.close();
    const strip = (rows) => rows.map((r) => ({ id: r.id, category: r.category, biz_key: r.biz_key, name: r.name, status: r.status, data: r.data, entry_hash: r.entry_hash, source_hash: r.source_hash, source_kind: r.source_kind }));
    ok('物理损坏恢复后 integrity_check=ok 且全部资产条目与基线逐条一致',
      Object.values(pInt)[0] === 'ok' && eq(strip(pRows), strip(rowsBefore)),
      JSON.stringify({ integrity: Object.values(pInt)[0], n: pRows.length, pre: preCount }).slice(0, 200));
    timings.physical_restore_ms = Date.now() - physT;

    // 关闭测试进程内打开的注册库句柄（便于清理临时目录）
    try { dbMod.registry.close(); } catch { /* noop */ }

    // ─────────────── 真实库 / 真实游戏仓只读校验 ───────────────
    console.log('\n[只读红线] 真实项目库与真实游戏仓 mtime / 字节未被演练触碰');
    const afterWatch = {
      db: statSig(REAL_DB),
      assetBoardDir: statSig(path.join(SOURCE_PROJECT, '.asset-board')),
      assetsDir: statSig(path.join(SOURCE_PROJECT, 'assets')),
      projectRoot: statSig(SOURCE_PROJECT),
    };
    ok('真实项目库 .asset-board/asset-board.db 的 mtime/size 未变', eq(realWatch.db, afterWatch.db), JSON.stringify({ before: realWatch.db, after: afterWatch.db }).slice(0, 220));
    ok('真实游戏仓 .asset-board / assets / 项目根目录 mtime 未变',
      eq(realWatch.assetBoardDir, afterWatch.assetBoardDir) && eq(realWatch.assetsDir, afterWatch.assetsDir) && eq(realWatch.projectRoot, afterWatch.projectRoot));
    let realSrcOk = true;
    const realSrcDrift = [];
    for (const rel of SUBSET) {
      const abs = path.join(SOURCE_PROJECT, ...rel.split('/'));
      const st = statSig(abs);
      const sha = sha256File(abs);
      if (!eq(st, realSourceSigs[rel].stat) || sha !== realSourceSigs[rel].sha) {
        realSrcOk = false;
        realSrcDrift.push({ rel, before: realSourceSigs[rel].stat, after: st });
      }
    }
    ok('真实游戏仓小规模源文件 mtime/size/sha256 全部未变', realSrcOk, JSON.stringify(realSrcDrift).slice(0, 260));

    timings.total_ms = Date.now() - t0;
    console.log('\n[耗时] ' + JSON.stringify(timings));
    console.log(`[摘要] baseline=${preCount} entry_hash_nonempty=${preEntryHash} backup=${snap.data.name} backup_sha256=${backupSha} save_bak_dir=${bakDir}`);
    console.log(`\n通过 ${pass} / 失败 ${fail}`);
    if (fail > 0) process.exitCode = 1;
  } finally {
    await stopSrv();
    await sleep(300);
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* noop */ }
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
