// tests/publish_fingerprint.test.mjs — AB-PLAN-32（会话 N）：发布 diff 逐文件真实格式指纹回传与可视化
// 端口：5287。后端自起 mini express（只挂载 routes/publish.js，临时 DATA_DIR + 临时项目副本，真实游戏仓零写入）；
// 前端为源码接线 + <pure-helpers> 纯函数断言（不占浏览器端口）。
// 用法：node asset-board/tests/publish_fingerprint.test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { detectFingerprint, describeFingerprint } from '../server/src/core/formatFingerprint.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const WEB = path.join(ROOT, 'web', 'src');
const DOCS = path.resolve(ROOT, '..', 'docs');
const PORT = Number(process.env.PUBLISH_FP_PORT || 5287);
const BASE = `http://127.0.0.1:${PORT}`;
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const PROJECT_ID = 'proj_publish_fp_test';
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-publish-fp-'));
const PROJECT_PATH = path.join(DATA_DIR, 'proj');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-publish-fp-web-'));

// 隔离：临时项目复制 resources/data，assets 用目录联接；必须在 import db.js 之前设置 DATA_DIR。
process.env.ASSETBOARD_DATA_DIR = DATA_DIR;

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

const readWeb = (...p) => fs.readFileSync(path.join(WEB, ...p), 'utf8');
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const abs = (rel) => path.join(PROJECT_PATH, ...String(rel).split('/'));

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const includesAll = (src, arr) => arr.every((x) => src.includes(x));
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// 从 .vue 的 // <pure-helpers> ... // </pure-helpers> 块提取纯函数，追加 export 后动态 import
async function loadPure(viewFile, exportNames) {
  const src = readWeb('views', viewFile);
  const m = src.match(/\/\/ <pure-helpers>\s*([\s\S]*?)\s*\/\/ <\/pure-helpers>/);
  if (!m) throw new Error(`${viewFile} 缺少 pure-helpers 块`);
  const file = path.join(TMP, viewFile.replace(/\.vue$/, '.mjs'));
  fs.writeFileSync(file, `${m[1]}\nexport { ${exportNames.join(', ')} };\n`, 'utf8');
  return import(pathToFileURL(file).href);
}

// 归属登记行断言：token 所在行必须包含全部片段（格式指纹口径以 docs/文件权威源归属.md 为准）
function docRow(doc, token, parts) {
  const line = doc.split(/\r?\n/).find((l) => l.includes(token) && parts.every((p) => l.includes(p)));
  return !!line;
}

async function main() {
  console.log('\n[0] 临时项目与导入（真实游戏仓零写入）');
  fs.mkdirSync(PROJECT_PATH, { recursive: true });
  copyTree(path.join(SOURCE_PROJECT, 'resources', 'data'), path.join(PROJECT_PATH, 'resources', 'data'));
  try { fs.symlinkSync(path.join(SOURCE_PROJECT, 'assets'), path.join(PROJECT_PATH, 'assets'), process.platform === 'win32' ? 'junction' : 'dir'); } catch { /* noop */ }

  const dbMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/db.js')).href);
  const impMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/importers/index.js')).href);
  const publishMod = await import(pathToFileURL(path.join(ROOT, 'server/src/routes/publish.js')).href);
  const { probeFileFingerprint } = publishMod;

  dbMod.registry.prepare('INSERT OR REPLACE INTO project (id,name,path,created_at) VALUES (?,?,?,?)')
    .run(PROJECT_ID, 'publish-fp-test', PROJECT_PATH, new Date().toISOString());
  const project = { id: PROJECT_ID, name: 'publish-fp-test', path: PROJECT_PATH };
  const db = dbMod.getDb(project);
  const stats = impMod.importSources(project, db, {});
  ok('临时项目导入无致命错误', Array.isArray(stats.errors) && stats.errors.length === 0, JSON.stringify(stats.errors).slice(0, 300));
  const counts = Object.fromEntries(db.prepare('SELECT category, COUNT(*) c FROM asset WHERE project_id = ? GROUP BY category')
    .all(PROJECT_ID).map((r) => [r.category, r.c]));
  ok('导入含 item / original_drop / achievement / treasure / original_npc / equip_set',
    (counts.item || 0) > 0 && (counts.original_drop || 0) > 0 && (counts.achievement || 0) > 0 && (counts.treasure || 0) > 0
    && (counts.original_npc || 0) > 0 && (counts.equip_set || 0) > 0, JSON.stringify(counts).slice(0, 300));

  const require = createRequire(path.join(ROOT, 'server', 'package.json'));
  const express = require('express');
  const app = express();
  app.use(express.json({ limit: '50mb' }));
  app.use('/api/publish', publishMod.default);
  const srv = app.listen(PORT, '127.0.0.1');
  await new Promise((resolve, reject) => { srv.once('listening', resolve); srv.once('error', reject); });

  const j = async (method, p, body) => {
    const r = await fetch(BASE + p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    let data = null;
    try { data = await r.json(); } catch { data = { success: false, raw: await r.text().catch(() => '') }; }
    return { status: r.status, ...data };
  };
  const q = `?project=${PROJECT_ID}`;

  // 临时项目里直接改台账 data（等价于界面编辑后的草稿），不碰源文件
  const bumpAsset = (category, mutate) => {
    const rows = db.prepare('SELECT id, biz_key, data FROM asset WHERE project_id = ? AND category = ? ORDER BY id').all(PROJECT_ID, category);
    for (const row of rows) {
      const data = JSON.parse(row.data);
      if (mutate(data, row) === false) continue;
      db.prepare('UPDATE asset SET data = ? WHERE id = ?').run(JSON.stringify(data), row.id);
      return { id: row.id, biz_key: row.biz_key, data };
    }
    return null;
  };
  const diffOf = (assetId, extra = {}) => j('POST', `/api/publish/diff${q}`, { asset_ids: [assetId], include_prob: false, include_config: false, ...extra });

  const doc = fs.readFileSync(path.join(DOCS, '文件权威源归属.md'), 'utf8');

  try {
    console.log('\n[N1] routes/publish.js：files[] 逐文件真实指纹（2sp/CRLF · TAB/LF/无尾换行 · 无尾换行 · BOM）');

    // ① item → items/items.json：SPACE(2) / CRLF / 尾换行✓ / 无 BOM
    const itemBefore = fs.readFileSync(abs('resources/data/items/items.json'));
    const itemBeforeFp = detectFingerprint(itemBefore.toString('utf8'));
    ok('items/items.json 实测基线 = 2sp / CRLF / 尾换行有 / 无 BOM',
      eq(itemBeforeFp, { indent: '  ', eol: '\r\n', trailingNewline: true, bom: false }), JSON.stringify(itemBeforeFp));
    const itemChg = bumpAsset('item', (d) => { d.price = Number(d.price || 0) + 7; });
    ok('已造一条 item 台账变更（price +7）', !!itemChg);
    const dItem = await diffOf(itemChg.id);
    const fItem = dItem.data && dItem.data.files && dItem.data.files[0];
    ok('POST /api/publish/diff 200 且 files[0].path = items/items.json', dItem.status === 200 && dItem.success === true && dItem.data.files.length === 1
      && fItem.path === 'resources/data/items/items.json', JSON.stringify(dItem).slice(0, 300));
    ok('items 指纹 = {2 空格, CRLF, 尾换行 true, BOM false}（真实值，非伪造）',
      eq(fItem.fingerprint, { indent: '  ', eol: '\r\n', trailingNewline: true, bom: false }), JSON.stringify(fItem.fingerprint));
    ok('fingerprint_desc 与 describeFingerprint 一致', fItem.fingerprint_desc === 'indent=2sp eol=CRLF trailingNewline=Y bom=N', String(fItem.fingerprint_desc));
    ok('fingerprint_reason 为空（成功探测）', fItem.fingerprint_reason === null);
    ok('指纹可由源文件独立复算（detectFingerprint/describeFingerprint）',
      eq(detectFingerprint(fs.readFileSync(abs(fItem.path), 'utf8')), fItem.fingerprint)
      && describeFingerprint(detectFingerprint(fs.readFileSync(abs(fItem.path), 'utf8'))) === fItem.fingerprint_desc);
    ok('changes/blocked/total_changes 既有结构保持（逐字段 diff + 无 data 整包）',
      Array.isArray(fItem.changes) && fItem.changes.length === 1 && fItem.changes[0].changes[0].field === 'price'
      && fItem.changes[0].changes[0].new === Number(itemChg.data.price) && !('data' in fItem.changes[0])
      && Array.isArray(dItem.data.blocked) && dItem.data.blocked.length === 0
      && typeof dItem.data.total_changes === 'number' && dItem.data.total_changes >= 1);
    ok('与 docs/文件权威源归属.md 登记值一致：items/items.json SPACE(2) / CRLF / 尾换行✓',
      docRow(doc, '`items/items.json`', ['SPACE(2)', '**CRLF**', '尾换行✓']));

    // ② original_drop → original/monsters.json：TAB / LF / 无尾换行 / 无 BOM
    const dropChg = bumpAsset('original_drop', (d) => {
      if (!Array.isArray(d.drops) || !d.drops.length) return false;
      d.drops[0].chance = Number(d.drops[0].chance || 0) + 1;
      return true;
    });
    ok('已造一条 original_drop 台账变更（首条 drops.chance +1）', !!dropChg);
    const dDrop = await diffOf(dropChg.id);
    const fDrop = dDrop.data && dDrop.data.files && dDrop.data.files[0];
    ok('original_drop diff → resources/data/original/monsters.json', dDrop.status === 200 && fDrop && fDrop.path === 'resources/data/original/monsters.json',
      JSON.stringify(dDrop.data && dDrop.data.files && dDrop.data.files.map((f) => f.path)));
    ok('monsters 指纹 = {TAB, LF, 尾换行 false, BOM false}',
      eq(fDrop.fingerprint, { indent: '\t', eol: '\n', trailingNewline: false, bom: false }), JSON.stringify(fDrop.fingerprint));
    ok('monsters fingerprint_desc = indent=TAB eol=LF trailingNewline=N bom=N', fDrop.fingerprint_desc === 'indent=TAB eol=LF trailingNewline=N bom=N', String(fDrop.fingerprint_desc));
    ok('与归属登记一致：original/monsters.json TAB / LF / 尾换行✗', docRow(doc, '`original/monsters.json`', ['**TAB**', 'LF', '尾换行✗']));

    // ③ achievement → achievements/achievements.json：SPACE(2) / CRLF / 无尾换行
    const achChg = bumpAsset('achievement', (d) => { d.points = Number(d.points || 0) + 1; });
    const dAch = await diffOf(achChg.id);
    const fAch = dAch.data && dAch.data.files && dAch.data.files[0];
    ok('achievements 指纹 = {2 空格, CRLF, 尾换行 false, BOM false}',
      dAch.status === 200 && fAch && fAch.path === 'resources/data/achievements/achievements.json'
      && eq(fAch.fingerprint, { indent: '  ', eol: '\r\n', trailingNewline: false, bom: false }), JSON.stringify(fAch && fAch.fingerprint));
    ok('与归属登记一致：achievements/achievements.json SPACE(2) / CRLF / 尾换行✗', docRow(doc, '`achievements/achievements.json`', ['SPACE(2)', '**CRLF**', '尾换行✗']));

    // ④ BOM：临时副本的 treasure_spots.json 前置 BOM 后探测到 bom=true（源文件确实有 BOM 才报有）
    const treasureAbs = abs('resources/data/treasure/treasure_spots.json');
    const treasureRaw = fs.readFileSync(treasureAbs, 'utf8');
    ok('treasure 基线无 BOM', detectFingerprint(treasureRaw).bom === false);
    fs.writeFileSync(treasureAbs, '\uFEFF' + treasureRaw, 'utf8');
    const treasureChg = bumpAsset('treasure', (d) => { d.tier = String(d.tier || 'normal') === 'normal' ? 'rare' : 'normal'; });
    const dTre = await diffOf(treasureChg.id);
    const fTre = dTre.data && dTre.data.files && dTre.data.files[0];
    ok('带 BOM 的 treasure_spots.json 指纹 bom=true 且其余不变',
      dTre.status === 200 && fTre && fTre.path === 'resources/data/treasure/treasure_spots.json'
      && eq(fTre.fingerprint, { indent: '  ', eol: '\n', trailingNewline: true, bom: true })
      && fTre.fingerprint_desc === 'indent=2sp eol=LF trailingNewline=Y bom=Y', JSON.stringify(fTre && fTre.fingerprint));
    // 还原临时副本（不影响后续断言，只为保持临时项目与源文件一致）
    fs.writeFileSync(treasureAbs, treasureRaw, 'utf8');

    // ⑤ GET /diff 同样带指纹；?asset= 单资产范围不丢指纹
    const gDiff = await j('GET', `/api/publish/diff${q}&asset_ids=${encodeURIComponent(JSON.stringify([itemChg.id]))}`);
    ok('GET /api/publish/diff 也带逐文件真实指纹', gDiff.status === 200 && gDiff.data.files.length === 1
      && eq(gDiff.data.files[0].fingerprint, itemBeforeFp), JSON.stringify(gDiff.data && gDiff.data.files && gDiff.data.files[0]));

    console.log('\n[N2] 只读端点 GET /api/publish/fingerprints 与异常文件降级（不 500、不伪造）');
    const fpAll = await j('GET', `/api/publish/fingerprints${q}&category=original_npc`);
    const fpNpc = fpAll.data && fpAll.data.files && fpAll.data.files.find((f) => f.path === 'resources/data/original/npcs.json');
    ok('GET /fingerprints?category=original_npc → 200 且给出 npcs.json 真实指纹',
      fpAll.status === 200 && fpAll.success === true && fpNpc && fpNpc.exists === true
      && eq(fpNpc.fingerprint, { indent: '  ', eol: '\n', trailingNewline: false, bom: false })
      && fpNpc.fingerprint_desc === 'indent=2sp eol=LF trailingNewline=N bom=N', JSON.stringify(fpNpc));
    ok('与归属登记一致：original/npcs.json SPACE(2) / LF / 末尾换行 ✗ / 无 BOM',
      docRow(doc, 'resources/data/original/npcs.json', ['SPACE(2)', '**LF**', '末尾换行 ✗', '无 BOM']));
    ok('fingerprints 端点对正常文件 unavailable=0', fpAll.data.unavailable === 0 && fpAll.data.total >= 1);

    const fpScoped = await j('GET', `/api/publish/fingerprints${q}&asset_ids=${encodeURIComponent(JSON.stringify([itemChg.id]))}`);
    ok('fingerprints 支持 asset_ids 范围（只返回该资产的源文件）',
      fpScoped.status === 200 && fpScoped.data.files.length === 1 && fpScoped.data.files[0].path === 'resources/data/items/items.json'
      && eq(fpScoped.data.files[0].fingerprint, itemBeforeFp), JSON.stringify(fpScoped.data && fpScoped.data.files));

    // 异常 ①：源文件不存在（删掉临时副本里的 spawn/town_density.json）
    const spawnAbs = abs('resources/data/spawn/town_density.json');
    fs.unlinkSync(spawnAbs);
    const fpMissing = await j('GET', `/api/publish/fingerprints${q}&category=spawn`);
    const missRow = fpMissing.data && fpMissing.data.files && fpMissing.data.files[0];
    ok('源文件不存在：200（非 500）+ fingerprint=null + 原因含「不存在」',
      fpMissing.status === 200 && fpMissing.success === true && missRow && missRow.fingerprint === null && missRow.exists === false
      && missRow.fingerprint_desc === null && String(missRow.fingerprint_reason).includes('不存在'), JSON.stringify(fpMissing).slice(0, 300));
    ok('unavailable 计数如实反映缺失文件', fpMissing.data.unavailable === 1);

    // 异常 ②：非文本（二进制，含 NUL）
    const divAbs = abs('resources/data/divination/fortune_pool.json');
    const divRaw = fs.readFileSync(divAbs);
    fs.writeFileSync(divAbs, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02, 0x03, 0x0a]));
    const fpBin = await j('GET', `/api/publish/fingerprints${q}&category=divination`);
    const binRow = fpBin.data && fpBin.data.files && fpBin.data.files[0];
    ok('二进制（含 NUL）：200 + fingerprint=null + 原因含「非文本」/NUL',
      fpBin.status === 200 && binRow && binRow.fingerprint === null && /非文本/.test(String(binRow.fingerprint_reason))
      && /NUL/.test(String(binRow.fingerprint_reason)), JSON.stringify(binRow));
    // 异常 ③：非 UTF-8 文本（无 NUL）
    fs.writeFileSync(divAbs, Buffer.from([0xc3, 0x28, 0x0a, 0x7b, 0x7d]));
    const fpBadUtf = await j('GET', `/api/publish/fingerprints${q}&category=divination`);
    const badRow = fpBadUtf.data && fpBadUtf.data.files && fpBadUtf.data.files[0];
    ok('非 UTF-8 文本：200 + fingerprint=null + 原因含「非 UTF-8」',
      fpBadUtf.status === 200 && badRow && badRow.fingerprint === null && String(badRow.fingerprint_reason).includes('非 UTF-8'), JSON.stringify(badRow));
    // 异常 ④：空文件
    fs.writeFileSync(divAbs, '');
    const fpEmpty = await j('GET', `/api/publish/fingerprints${q}&category=divination`);
    const emptyRow = fpEmpty.data && fpEmpty.data.files && fpEmpty.data.files[0];
    ok('空文件（0 字节）：200 + fingerprint=null + 原因含「为空」',
      fpEmpty.status === 200 && emptyRow && emptyRow.fingerprint === null && String(emptyRow.fingerprint_reason).includes('为空'), JSON.stringify(emptyRow));
    fs.writeFileSync(divAbs, divRaw); // 还原

    // 探针单测：目录 / 越界 / 空参数 / 绝不抛错
    const dirProbe = probeFileFingerprint(PROJECT_PATH, 'resources/data/items');
    ok('目录路径 → fingerprint=null + 原因含「不是普通文件」', dirProbe.fingerprint === null && String(dirProbe.fingerprint_reason).includes('不是普通文件'), JSON.stringify(dirProbe));
    const escProbe = probeFileFingerprint(PROJECT_PATH, '../../../../etc/passwd');
    ok('越出项目目录 → fingerprint=null + 原因含「越出项目目录」', escProbe.fingerprint === null && String(escProbe.fingerprint_reason).includes('越出项目目录'), JSON.stringify(escProbe));
    let threw = false;
    let nullProbe = null;
    try { nullProbe = probeFileFingerprint(null, undefined); } catch { threw = true; }
    ok('空参数不抛错，返回 fingerprint=null + 原因', !threw && nullProbe && nullProbe.fingerprint === null && typeof nullProbe.fingerprint_reason === 'string');
    const goodProbe = probeFileFingerprint(PROJECT_PATH, 'resources/data/items/items.json');
    ok('探针正向：items.json 指纹可复算', eq(goodProbe.fingerprint, itemBeforeFp) && goodProbe.fingerprint_desc === 'indent=2sp eol=CRLF trailingNewline=Y bom=N');

    console.log('\n[N3] blocked 分类分组不倒退（只读分类不进入可发布 files）');
    const npcAsset = db.prepare("SELECT id, biz_key FROM asset WHERE project_id=? AND category='original_npc' LIMIT 1").get(PROJECT_ID);
    const dB = await diffOf(npcAsset.id);
    ok('只读分类 original_npc：200 + files=[] + blocked 带真实原因',
      dB.status === 200 && dB.data.files.length === 0 && dB.data.blocked.length === 1
      && dB.data.blocked[0].category === 'original_npc' && typeof dB.data.blocked[0].reason === 'string' && dB.data.blocked[0].reason.length > 0,
      JSON.stringify(dB.data && dB.data.blocked).slice(0, 200));
    const setAsset = db.prepare("SELECT id FROM asset WHERE project_id=? AND category='equip_set' LIMIT 1").get(PROJECT_ID);
    const dS = await diffOf(setAsset.id);
    ok('只读分类 equip_set：blocked 而非可发布', dS.status === 200 && dS.data.files.length === 0 && dS.data.blocked.length === 1 && dS.data.blocked[0].category === 'equip_set');

    console.log('\n[N4] 发布 / 回滚不倒退：写回后指纹逐字节保持，回滚后源文件逐字节还原');
    const prePublishSha = sha256(fs.readFileSync(abs('resources/data/items/items.json')));
    const pub = await j('POST', `/api/publish${q}`, { asset_ids: [itemChg.id], include_prob: false, include_config: false });
    ok('POST /api/publish 成功并返回 job_id', pub.status === 200 && pub.success === true && !!pub.data.job_id, JSON.stringify(pub).slice(0, 300));
    const pubFile = pub.data.files && pub.data.files[0];
    ok('发布响应的 files[0] 仍带真实指纹且与发布前一致',
      pubFile && pubFile.path === 'resources/data/items/items.json' && eq(pubFile.fingerprint, itemBeforeFp), JSON.stringify(pubFile && pubFile.fingerprint));
    ok('发布 stats 结构保持（files/assets/changes）',
      pub.data.stats && pub.data.stats.files === 1 && pub.data.stats.changes >= 1 && typeof pub.data.stats.assets === 'number', JSON.stringify(pub.data.stats));
    const afterBuf = fs.readFileSync(abs('resources/data/items/items.json'));
    const afterFp = detectFingerprint(afterBuf.toString('utf8'));
    ok('写回后源文件指纹不变（CRLF + 尾换行 + 2sp，逐字节保持）', eq(afterFp, itemBeforeFp) && sha256(afterBuf) !== prePublishSha);
    ok('写回后仍是 CRLF 且以换行结尾', afterBuf.includes('\r\n') && afterBuf.toString('utf8').endsWith('\r\n'));
    const afterDiff = await diffOf(itemChg.id);
    ok('发布后该资产 diff 归零', afterDiff.status === 200 && afterDiff.data.files.length === 0 && afterDiff.data.total_changes === 0, JSON.stringify(afterDiff.data && afterDiff.data.total_changes));
    const rb = await j('POST', `/api/publish/${pub.data.job_id}/rollback${q}`, {});
    ok('回滚成功并恢复源文件', rb.status === 200 && rb.success === true && Array.isArray(rb.data.restored) && rb.data.restored.length >= 1, JSON.stringify(rb).slice(0, 300));
    ok('回滚后源文件逐字节还原（sha256 与发布前一致）', sha256(fs.readFileSync(abs('resources/data/items/items.json'))) === prePublishSha);
    const rbDiff = await diffOf(itemChg.id);
    ok('回滚后台账与源文件重新一致（该资产 diff 归零，不残留脏数据）', rbDiff.status === 200 && rbDiff.data.files.length === 0 && rbDiff.data.total_changes === 0);
    const again = bumpAsset('item', (d) => { d.price = Number(d.price || 0) + 3; });
    const rbDiff2 = await diffOf(again.id);
    ok('回滚后再次改动：diff 指纹仍为源文件真实值（回滚不改变指纹口径）',
      rbDiff2.status === 200 && rbDiff2.data.files.length === 1 && eq(rbDiff2.data.files[0].fingerprint, itemBeforeFp), JSON.stringify(rbDiff2.data && rbDiff2.data.files && rbDiff2.data.files[0]));

    console.log('\n[N5] Publish.vue 逐文件真实指纹展示 / 保持原格式提示 / blocked / 统计不倒退');
    const pubSrc = readWeb('views', 'Publish.vue');
    const routeSrc = fs.readFileSync(path.join(ROOT, 'server', 'src', 'routes', 'publish.js'), 'utf8');

    const pure = await loadPure('Publish.vue', ['FINGERPRINT_NOTE', 'CHANGE_ROW_LIMIT', 'describeIndent', 'fingerprintChips', 'fingerprintConfirmLines', 'fileFieldCount', 'capChanges', 'groupBlocked', 'flattenDiffFieldRows', 'buildPublishConfirmText']);

    ok('FINGERPRINT_NOTE 仍列出缩进/换行/尾换行/BOM', includesAll(pure.FINGERPRINT_NOTE, ['缩进', '换行', '尾换行', 'BOM']));
    ok('describeIndent：TAB / 2 空格 / 无缩进 / 混合空白', pure.describeIndent('\t') === 'TAB' && pure.describeIndent('  ') === '2 空格'
      && pure.describeIndent('    ') === '4 空格' && pure.describeIndent('') === '无缩进' && pure.describeIndent(' \t') === '混合空白');

    const cItem = pure.fingerprintChips({ path: 'p', fingerprint: { indent: '  ', eol: '\r\n', trailingNewline: true, bom: false }, fingerprint_reason: null });
    ok('2sp/CRLF/尾换行 文件 → 缩进 2 空格 · 换行 CRLF · 尾换行 有 · BOM 无',
      cItem.ok === true && eq(cItem.chips, [{ label: '缩进', value: '2 空格' }, { label: '换行', value: 'CRLF' }, { label: '尾换行', value: '有' }, { label: 'BOM', value: '无' }])
      && cItem.text === '缩进=2 空格 · 换行=CRLF · 尾换行=有 · BOM=无', JSON.stringify(cItem));
    const cTab = pure.fingerprintChips({ path: 'p', fingerprint: { indent: '\t', eol: '\n', trailingNewline: false, bom: true } });
    ok('TAB/LF/无尾换行/BOM 文件 → TAB · LF · 无 · 有',
      cTab.ok === true && cTab.text === '缩进=TAB · 换行=LF · 尾换行=无 · BOM=有', cTab.text);
    const cNull = pure.fingerprintChips({ path: 'p', fingerprint: null, fingerprint_desc: null, fingerprint_reason: '源文件不存在：x.json' });
    ok('fingerprint=null → ok=false（非 legacy）且原因原样展示（不伪造指纹）', cNull.ok === false && cNull.legacy === false && cNull.chips.length === 0 && cNull.text === '' && cNull.reason === '源文件不存在：x.json');
    const cLegacy = pure.fingerprintChips({ path: 'p', changes: [] });
    ok('后端未返回 fingerprint 字段（旧进程）→ ok=false + legacy=true + 明确提示', cLegacy.ok === false && cLegacy.legacy === true && /未返回/.test(cLegacy.reason));
    ok('fingerprintChips(null) 不抛错', pure.fingerprintChips(null).ok === false);

    const sampleDiff = {
      total_changes: 2,
      files: [
        { path: 'resources/data/items/items.json', fingerprint: { indent: '  ', eol: '\r\n', trailingNewline: true, bom: false }, fingerprint_reason: null,
          changes: [{ asset_id: 'a1', biz_key: 'rusty_sword', name: '生锈短剑', changes: [{ field: 'price', label: '价格', old: 50, new: 57 }] }] },
        { path: 'resources/data/other.json', fingerprint: null, fingerprint_reason: '源文件不存在：resources/data/other.json',
          changes: [{ asset_id: 'a2', biz_key: 'x', name: 'X', changes: [{ field: 'name', label: '名称', old: '旧', new: '新' }] }] },
      ],
      blocked: [],
      removed_in_source: [],
    };
    const conf = pure.buildPublishConfirmText({ label: '发布全部', diff: sampleDiff, removedCount: 1, allowRestore: false });
    ok('确认框逐文件展示真实指纹（含 2 空格 / CRLF / 写回保持原格式）',
      conf.includes('resources/data/items/items.json') && conf.includes('缩进=2 空格 · 换行=CRLF · 尾换行=有 · BOM=无') && conf.includes('写回保持原格式'), conf);
    ok('确认框对指纹不可用的文件写明原因（不编造指纹）', conf.includes('不可用：源文件不存在：resources/data/other.json'), conf);
    ok('确认框仍含逐字段「旧值 → 新值」与 allow_restore 文案', conf.includes('价格') && conf.includes('50 → 57') && conf.includes('默认不写回'));

    const many = Array.from({ length: 45 }, (_, i) => ({ asset_id: 'a' + i, name: 'N' + i, changes: [{ field: 'f', label: 'F', old: 0, new: i }] }));
    const capped = pure.capChanges(many, false, 20);
    ok('大文件默认只给前 20 条摘要（hidden=25）', capped.rows.length === 20 && capped.hidden === 25);
    const expanded = pure.capChanges(many, true, 20);
    ok('展开后给全部 45 条（hidden=0）', expanded.rows.length === 45 && expanded.hidden === 0);
    ok('小文件不截断（3 条 → hidden=0）', pure.capChanges(many.slice(0, 3), false, 20).rows.length === 3 && pure.capChanges(many.slice(0, 3), false, 20).hidden === 0);
    ok('capChanges 非数组安全', pure.capChanges(null).rows.length === 0 && pure.capChanges(undefined).hidden === 0);
    ok('fileFieldCount 统计字段变更数', pure.fileFieldCount(sampleDiff.files[0]) === 1 && pure.fileFieldCount({ changes: [{ changes: [{}, {}] }, { changes: [{}] }] }) === 3 && pure.fileFieldCount(null) === 0);

    ok('blocked 分组不倒退（按分类聚合、原因去重、条目降序）', (() => {
      const g = pure.groupBlocked([
        { asset_id: 'a1', category: 'original_npc', biz_key: '1', reason: 'R 层只读' },
        { asset_id: 'a2', category: 'original_npc', biz_key: '2', reason: 'R 层只读' },
        { asset_id: 'a3', category: 'equip_set', biz_key: 's1', reason: '套装只读' },
      ]);
      return g.length === 2 && g[0].category === 'original_npc' && g[0].count === 2 && g[0].reasons.length === 1 && g[1].category === 'equip_set';
    })());
    ok('flattenDiffFieldRows 不倒退', pure.flattenDiffFieldRows(sampleDiff).length === 2 && pure.flattenDiffFieldRows(sampleDiff)[0].field === 'price');

    ok('Publish.vue 逐文件渲染指纹标签与「保持原格式」提示', includesAll(pubSrc, ['fpView(f)', 'fpView(f).chips', '写回保持原格式', '源文件真实格式指纹', '格式指纹不可用', 'fingerprint_reason', 'fileFieldCount(f)', 'changeRows(f)']));
    ok('Publish.vue 对旧版后端（无 fingerprint 字段）降级显示保持原格式文案，不伪造也不误报', includesAll(pubSrc, ['fpView(f).legacy', '格式指纹保持（旧版后端未回传逐文件值）']));
    ok('Publish.vue 保留 blocked 独立分组', includesAll(pubSrc, ['blockedGroups', 'groupBlocked', '只读 / 禁止写回分类', 'blocked-card']));
    ok('Publish.vue 保留 AB-030 formatJobStats 统计（新增 x / 更新 y / 未变 z）',
      pubSrc.includes("import { formatJobStats } from '../lib/publishStats.js'") && pubSrc.includes('return formatJobStats(s)') && pubSrc.includes('statsText(row.stats, row.type)'));
    ok('Publish.vue 保留 diff 二次确认 / allow_restore / 回滚 / 重跑回归 / ?asset= 预选',
      includesAll(pubSrc, ['ElMessageBox.confirm', '发布确认', '回滚确认', 'allowRestore', 'removedConfirmText', 'buildPublishScope',
        '/publish/${row.id}/rollback', '/publish/${row.id}/verify', 'route.query.asset', 'asset_ids: [assetScope.value]', '预选']));
    ok('Publish.vue 只调用既有 diff/jobs/publish/verify/rollback 接口（未新增写接口）',
      pubSrc.includes("api('/publish/diff'") && pubSrc.includes("api('/publish/jobs')") && pubSrc.includes("api('/publish', { method: 'POST'")
      && (pubSrc.match(/api\('\/publish'/g) || []).length === 1);
    ok('Publish.vue 不把整包 JSON 渲染进页面（无 diff/f 整对象插值、无 JSON.stringify(diff)）',
      !pubSrc.includes('JSON.stringify(diff') && !pubSrc.includes('JSON.stringify(f)') && !/\{\{\s*diff\s*\}\}/.test(pubSrc) && !pubSrc.includes('{{ f }}'));

    ok('routes/publish.js 复用 core/formatFingerprint.js 的 detectFingerprint/describeFingerprint',
      routeSrc.includes("import { detectFingerprint, describeFingerprint } from '../core/formatFingerprint.js'") && routeSrc.includes('detectFingerprint(text)') && routeSrc.includes('describeFingerprint(fp)'));
    ok('routes/publish.js 导出只读探针 probeFileFingerprint 且 files[] 带 fingerprint/fingerprint_desc/fingerprint_reason',
      routeSrc.includes('export function probeFileFingerprint') && includesAll(routeSrc, ['fingerprint: probe.fingerprint', 'fingerprint_desc: probe.fingerprint_desc', 'fingerprint_reason: probe.fingerprint_reason']));
    ok('routes/publish.js 只读（无写盘调用）且提供 GET /fingerprints',
      !/writeFileSync|appendFileSync|renameSync|unlinkSync|rmSync/.test(routeSrc) && routeSrc.includes("r.get('/fingerprints'"));
    ok('routes/publish.js 未改 diff/publish 的既有结构（forDisplay 保留 total_changes/blocked/removed_in_source 等展开）',
      routeSrc.includes('return { ...d, files:') && routeSrc.includes('forDisplay(computePublishDiff(project, db, parseScope(req)), project)') && routeSrc.includes('return forDisplay(out, project);'));

    ok('docs/交接-P2-N到C.md 已写（含 AB-PLAN-32 与 run_all 断言清单）',
      fs.existsSync(path.join(DOCS, '交接-P2-N到C.md'))
      && includesAll(fs.readFileSync(path.join(DOCS, '交接-P2-N到C.md'), 'utf8'), ['AB-PLAN-32', 'run_all.mjs', '断言清单']));
  } finally {
    try { srv.close(); } catch { /* noop */ }
  }

  console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
  if (fail) process.exitCode = 1;
}

main().catch((e) => { console.error('测试崩溃：', e); process.exitCode = 1; });
