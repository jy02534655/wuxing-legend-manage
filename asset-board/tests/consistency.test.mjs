// tests/consistency.test.mjs — 会话 H（AB-PLAN-26 / A132）：一致性回归测试集
// 用法：node asset-board/tests/consistency.test.mjs   （自起临时服务，端口 5292，独立临时 DATA_DIR + 临时项目）
// 只读真实游戏仓：所有导入/发布/回滚都在临时副本上执行，不写真实项目源文件。
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PORT = Number(process.env.CONSISTENCY_TEST_PORT || 5292);
const BASE = `http://127.0.0.1:${PORT}`;
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';

// 模块导入隔离：sourceIndex / derivedSources 会经 db.js 打开注册库（默认 server/data），
// 测试进程先把 ASSETBOARD_DATA_DIR 指向临时目录，避免碰真实 server/data。
const MOD_TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-h-consistency-mod-'));
process.env.ASSETBOARD_DATA_DIR = MOD_TMP;
const { JSON_SOURCE_MAP, rootEntries } = await import('../server/src/core/sourceIndex.js');
const { computeDerivedEntries } = await import('../server/src/core/derivedSources.js');
const { flattenItem } = await import('../server/src/core/originalItems.js');
const { detectFingerprint, describeFingerprint } = await import('../server/src/core/formatFingerprint.js');

const sha256 = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');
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
function readJson(abs) {
  return JSON.parse(fs.readFileSync(abs, 'utf8').replace(/^\uFEFF/, ''));
}
function countTresFiles(dir) {
  if (!fs.existsSync(dir)) return 0;
  return fs.readdirSync(dir).filter((f) => f.endsWith('.tres')).length;
}

/** 按分类源码口径计算源文件条目数（不写死计数；分类清单从 /api/import/status 动态读取） */
function expectedSourceCount(projectPath, key, sourceGlob, derivedCache) {
  if (key === 'original_drop') {
    const raw = readJson(path.join(projectPath, 'resources/data/original/monsters.json'));
    const groups = new Set();
    for (const d of raw.drops || []) {
      if (!d || d.original_monster_id === undefined) continue;
      groups.add(`${d.original_monster_id}#${d.drop_set}`);
    }
    return groups.size;
  }
  if (key === 'codex' || key === 'codex_group') {
    if (!derivedCache.value) derivedCache.value = computeDerivedEntries(projectPath);
    return (derivedCache.value[key] || []).length;
  }
  const w = JSON_SOURCE_MAP[key];
  if (w) {
    const json = readJson(path.join(projectPath, w.file));
    const root = rootEntries(json, w);
    if (w.map) return root && typeof root === 'object' ? Object.keys(root).length : 0;
    return Array.isArray(root) ? root.length : 0;
  }
  if (['map', 'monster', 'dungeon', 'teleport_profile'].includes(key)) {
    const dirRel = String(sourceGlob || '').split('/*')[0];
    return countTresFiles(path.join(projectPath, dirRel));
  }
  return null;
}

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};

// ── AB-036 硬断言谓词（正向断言与负向自检共用同一套判定，避免自检与断言口径漂移） ──
/** 回滚后台账形态：必须与 flattenItem 换形后的台账形态逐字段（含 JSON 键序）一致 */
function rollbackShapeMatches(actual, expected) {
  if (!actual || typeof actual !== 'object' || Array.isArray(actual)) return false;
  if (!expected || typeof expected !== 'object' || Array.isArray(expected)) return false;
  return JSON.stringify(actual) === JSON.stringify(expected);
}
/** 回滚后 publish diff 必须为空：无文件、无变更条目 */
function diffIsEmpty(diffBody) {
  if (!diffBody || typeof diffBody !== 'object') return false;
  const files = Array.isArray(diffBody.files) ? diffBody.files : [];
  const total = diffBody.total_changes;
  const totalOk = total === undefined || total === null || total === 0;
  const fileOk = files.every((f) => !(Array.isArray(f.changes) && f.changes.length > 0));
  return files.length === 0 && totalOk && fileOk;
}

/** 负向自检：把服务端源码复制到临时目录并按锚点人为破坏行为（只改副本，仓库业务源码零改动） */
function buildPatchedServer(destRoot, patches) {
  const srcServer = path.join(ROOT, 'server');
  fs.mkdirSync(destRoot, { recursive: true });
  fs.cpSync(path.join(srcServer, 'src'), path.join(destRoot, 'src'), { recursive: true });
  try { fs.copyFileSync(path.join(srcServer, 'package.json'), path.join(destRoot, 'package.json')); } catch { /* noop */ }
  try {
    fs.symlinkSync(path.join(srcServer, 'node_modules'), path.join(destRoot, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  } catch { /* noop */ }
  const applied = [];
  for (const p of patches) {
    const abs = path.join(destRoot, p.file);
    const text = fs.readFileSync(abs, 'utf8');
    if (!text.includes(p.anchor)) throw new Error(`补丁锚点未命中：${p.file} :: ${p.anchor.slice(0, 80)}`);
    fs.writeFileSync(abs, text.replace(p.anchor, p.replacement), 'utf8');
    applied.push(p.file);
  }
  return applied;
}

/** 可靠终止子服务：Windows 下 kill() 偶发不生效，需 SIGKILL + 断开 stdio，否则父进程会被管道挂住 */
function stopServer(srv) {
  if (!srv) return;
  try { srv.kill('SIGKILL'); } catch { /* noop */ }
  try { if (srv.stdout) srv.stdout.destroy(); } catch { /* noop */ }
  try { if (srv.stderr) srv.stderr.destroy(); } catch { /* noop */ }
}

/** 取一个空闲端口（负向自检的副本服务用，40000+ 避开 undici 禁用端口与 52xx 会话端口） */
function findFreePort() {
  return new Promise((resolve, reject) => {
    let tries = 0;
    const attempt = () => {
      const port = 40000 + Math.floor(Math.random() * 20000);
      const srv = net.createServer();
      srv.unref();
      srv.once('error', (e) => {
        if (++tries < 40) attempt(); else reject(e);
      });
      srv.listen(port, '127.0.0.1', () => srv.close(() => resolve(port)));
    };
    attempt();
  });
}

const REAL_FILES = [
  'resources/data/original/items.json',
  'resources/data/original/monsters.json',
  'resources/data/items/items.json',
  'resources/data/balance.json',
  'resources/data/base_stat.json',
  'resources/data/achievements/achievements.json',
];
function realFileSnapshot() {
  const out = {};
  for (const rel of REAL_FILES) {
    try {
      const st = fs.statSync(path.join(SOURCE_PROJECT, rel));
      out[rel] = { size: st.size, mtimeMs: st.mtimeMs, hash: sha256(fs.readFileSync(path.join(SOURCE_PROJECT, rel), 'utf8')) };
    } catch { out[rel] = null; }
  }
  return out;
}

async function main() {
  const REAL_BEFORE = realFileSnapshot();
  const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-h-consistency-'));
  const TMP_PROJECT = path.join(DATA_DIR, 'proj');
  fs.mkdirSync(path.join(TMP_PROJECT, 'resources'), { recursive: true });
  copyTree(path.join(SOURCE_PROJECT, 'resources', 'data'), path.join(TMP_PROJECT, 'resources', 'data'));
  try { fs.symlinkSync(path.join(SOURCE_PROJECT, 'assets'), path.join(TMP_PROJECT, 'assets'), process.platform === 'win32' ? 'junction' : 'dir'); } catch { /* noop */ }
  fs.mkdirSync(path.join(TMP_PROJECT, 'scripts', 'core'), { recursive: true });
  fs.copyFileSync(path.join(SOURCE_PROJECT, 'scripts', 'core', 'g_original_monster_table.gd'), path.join(TMP_PROJECT, 'scripts', 'core', 'g_original_monster_table.gd'));

  const srv = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(ROOT, 'server'),
    env: { ...process.env, PORT: String(PORT), ASSETBOARD_DATA_DIR: DATA_DIR, ASSETBOARD_SAVE_DIR: path.join(DATA_DIR, 'saves') },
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

    const pr = await j('POST', '/api/projects', { name: 'h-consistency-test', path: TMP_PROJECT });
    const pid = pr.data && pr.data.id;
    ok('临时项目登记成功', !!pid, JSON.stringify(pr).slice(0, 200));
    const q = `?project=${pid}`;

    console.log('\n[C1] DB ↔ 源文件条目数一致性（分类与计数动态读取）');
    const first = await j('POST', `/api/projects/${pid}/import`, {});
    ok('首次全量导入成功且无错误', first.success === true && Array.isArray(first.data.errors) && first.data.errors.length === 0, JSON.stringify(first.data && first.data.errors));
    ok('首次导入无缺失分类', Array.isArray(first.data.missing_categories) && first.data.missing_categories.length === 0, JSON.stringify(first.data.missing_categories));

    const status = await j('GET', `/api/import/status${q}`);
    const st = status.data || {};
    ok('/api/import/status 可用且含分类清单', status.status === 200 && Array.isArray(st.categories) && st.categories.length > 0, JSON.stringify(st).slice(0, 200));
    ok('total_categories 与分类清单长度一致', st.total_categories === st.categories.length, `${st.total_categories} vs ${st.categories.length}`);
    ok('imported_categories 与总数一致（无 missing）', st.imported_categories === st.total_categories && (st.missing_categories || []).length === 0, JSON.stringify(st.missing_categories));

    const derivedCache = { value: null };
    let countMismatch = 0;
    let unknownCat = 0;
    for (const c of st.categories) {
      const expected = expectedSourceCount(TMP_PROJECT, c.key, c.source_glob, derivedCache);
      if (expected === null) { unknownCat++; console.log(`    ? 未知分类无法计算源条目数：${c.key}`); continue; }
      if (c.asset_count !== expected) {
        countMismatch++;
        console.log(`    ✗ ${c.key} DB=${c.asset_count} 源文件=${expected}`);
      }
    }
    ok('每个分类的资产数=源文件条目数（动态逐项核对）', countMismatch === 0 && unknownCat === 0, `mismatch=${countMismatch} unknown=${unknownCat}`);
    ok('全部分类 imported=true', st.categories.every((c) => c.imported === true), JSON.stringify(st.categories.filter((c) => !c.imported).map((c) => c.key)));

    const cats = await j('GET', `/api/categories${q}`);
    const catMap = new Map((cats.data || []).map((c) => [c.key, c.asset_count]));
    const catMismatch = st.categories.filter((c) => catMap.get(c.key) !== c.asset_count);
    ok('/api/categories 计数与 /api/import/status 一致', cats.status === 200 && catMismatch.length === 0, JSON.stringify(catMismatch.slice(0, 5)));

    const imp2 = await j('POST', `/api/projects/${pid}/import${q}`, {});
    ok('重复导入幂等：inserted=0 / updated=0 / unchanged>0',
      imp2.success === true && imp2.data.categories.inserted === 0 && imp2.data.categories.updated === 0 && imp2.data.categories.unchanged > 0,
      JSON.stringify(imp2.data && imp2.data.categories));
    const status2 = await j('GET', `/api/import/status${q}`);
    const sameCounts = status2.data.categories.every((c, i) => c.asset_count === st.categories[i].asset_count);
    ok('重复导入后各分类计数不变', sameCounts && status2.data.missing_categories.length === 0, '');

    const db = new DatabaseSync(path.join(TMP_PROJECT, '.asset-board', 'asset-board.db'));
    const dbTotal = db.prepare('SELECT COUNT(*) c FROM asset WHERE project_id = ?').get(pid).c;
    const statusTotal = st.categories.reduce((s, c) => s + c.asset_count, 0);
    ok('DB asset 总行数 = 各分类计数之和', dbTotal === statusTotal, `db=${dbTotal} sum=${statusTotal}`);
    const danglingRel = db.prepare(`SELECT COUNT(*) c FROM asset_relation r
      WHERE NOT EXISTS (SELECT 1 FROM asset a WHERE a.id = r.from_id)
         OR NOT EXISTS (SELECT 1 FROM asset a WHERE a.id = r.to_id)`).get().c;
    const crossProjectRel = db.prepare(`SELECT COUNT(*) c FROM asset_relation r
      WHERE NOT EXISTS (SELECT 1 FROM asset a WHERE a.id = r.from_id AND a.project_id = r.project_id)
         OR NOT EXISTS (SELECT 1 FROM asset a WHERE a.id = r.to_id AND a.project_id = r.project_id)`).get().c;
    ok('asset_relation 无悬空 from_id/to_id', danglingRel === 0, `dangling=${danglingRel}`);
    ok('asset_relation 两端均在当前项目内', crossProjectRel === 0, `cross=${crossProjectRel}`);
    const relCount = db.prepare('SELECT COUNT(*) c FROM asset_relation WHERE project_id = ?').get(pid).c;
    ok('asset_relation 已建立非空引用图', relCount > 0, `relations=${relCount}`);
    db.close();

    console.log('\n[C2] 校验一致性（error 仅剩真实 npc_board / npc_guard 缺失）');
    const val = await j('GET', `/api/validate${q}`);
    const vd = val.data || {};
    const errs = (vd.issues || []).filter((i) => i.severity === 'error');
    ok('validate summary.error = 4', vd.summary && vd.summary.error === 4, JSON.stringify(vd.summary));
    ok('4 条 error 全为 dangling_ref', errs.length === 4 && errs.every((e) => e.code === 'dangling_ref'), JSON.stringify(errs.map((e) => e.code)));
    ok('仅剩 npc_board / npc_guard 真实缺失',
      errs.every((e) => e.category === 'quest' && ['giver_npc', 'turn_in_npc'].includes(e.field) && /npc_board|npc_guard/.test(e.message)),
      JSON.stringify(errs.map((e) => `${e.biz_key}:${e.field}`)));
    const valCode = await j('GET', `/api/validate${q}&code=dangling_ref&severity=error`);
    ok('按 code+severity 过滤 dangling_ref error = 4', valCode.status === 200 && valCode.data.total === 4, String(valCode.data && valCode.data.total));
    const driftIssues = (vd.issues || []).filter((i) => i.code === 'drift');
    ok('首次导入/重复导入后无 drift 误报', driftIssues.length === 0, JSON.stringify(driftIssues.slice(0, 3)));

    console.log('\n[C3] 单条 original_item 发布：同文件其余条目不变 + 格式指纹保持');
    const origFile = path.join(TMP_PROJECT, 'resources/data/original/items.json');
    const beforeBuf = fs.readFileSync(origFile);
    const originalText = beforeBuf.toString('utf8');
    const beforeJson = JSON.parse(originalText.replace(/^\uFEFF/, ''));
    const fpBefore = detectFingerprint(originalText);
    const probe = Object.values(beforeJson.items || {}).find((e) => e && e.stats && e.stats.max_dc !== undefined && typeof e.price === 'number' && e.price > 0)
      || Object.values(beforeJson.items || {})[0];
    ok('找到 original_item 探针条目（含 stats / price）', !!probe && typeof probe.original_item_id !== 'undefined' && probe.stats && probe.stats.max_dc !== undefined, probe && JSON.stringify(probe).slice(0, 120));
    const probeKey = String(probe.original_item_id);
    const probeEntryBefore = beforeJson.items[probeKey];
    const topKeysBefore = Object.keys(beforeJson);

    const probeList = await j('GET', `/api/assets${q}&category=original_item&q=${encodeURIComponent(probeKey)}`);
    const probeAsset = (probeList.data && probeList.data.items || []).find((x) => String(x.biz_key) === probeKey);
    ok('探针条目在台账中可按 biz_key 定位', !!probeAsset, probeKey);
    const probeDetail = await j('GET', `/api/assets/${probeAsset.id}${q}`);
    const flatData = (probeDetail.data && probeDetail.data.data) || {};
    ok('台账 original_item 为平铺形态（stats.* 升格）', Object.keys(flatData).some((k) => k.startsWith('stats.')), JSON.stringify(Object.keys(flatData).slice(0, 8)));

    const newPrice = Number(probeEntryBefore.price) + 111;
    const put = await j('PUT', `/api/assets/${probeAsset.id}${q}`, { data: { ...flatData, price: newPrice } });
    ok('PUT 保存草稿成功', put.status === 200 && put.success === true, JSON.stringify(put).slice(0, 200));

    const diff = await j('POST', `/api/publish/diff${q}`, { asset_ids: [probeAsset.id], include_prob: false, include_config: false });
    const diffFile = ((diff.data && diff.data.files) || []).find((f) => f.path === 'resources/data/original/items.json');
    const priceChange = diffFile && (diffFile.changes || []).flatMap((c) => c.changes || []).find((x) => x.field === 'price');
    ok('发布 diff 只报出该条 price 变更', !!priceChange && priceChange.old === probeEntryBefore.price && priceChange.new === newPrice,
      JSON.stringify(priceChange || diff.data).slice(0, 260));

    const pub = await j('POST', `/api/publish${q}`, { asset_ids: [probeAsset.id], include_prob: false, include_config: false });
    ok('单条 original_item 发布成功且只涉及 1 个文件', pub.status === 200 && pub.success === true && !!pub.data.job_id
      && pub.data.files.length === 1 && pub.data.files[0].path === 'resources/data/original/items.json', JSON.stringify(pub.data && { job: pub.data.job_id, files: pub.data.files && pub.data.files.length, blocked: pub.data.blocked }).slice(0, 260));
    ok('发布 blocked 为空', (pub.data.blocked || []).length === 0, JSON.stringify(pub.data.blocked));

    const afterBuf = fs.readFileSync(origFile);
    const afterText = afterBuf.toString('utf8');
    const afterJson = JSON.parse(afterText.replace(/^\uFEFF/, ''));
    const fpAfter = detectFingerprint(afterText);
    ok('发布后格式指纹四要素逐项一致',
      fpAfter.indent === fpBefore.indent && fpAfter.eol === fpBefore.eol
      && fpAfter.trailingNewline === fpBefore.trailingNewline && fpAfter.bom === fpBefore.bom,
      `before=${describeFingerprint(fpBefore)} after=${describeFingerprint(fpAfter)}`);
    const afterNoCrlf = afterText.replace(/\r\n/g, '');
    const eolClean = fpBefore.eol === '\r\n'
      ? !afterNoCrlf.includes('\n') && !afterNoCrlf.includes('\r')
      : !afterText.includes('\r');
    ok('发布后换行风格未混入其它 EOL', eolClean, `eol=${fpBefore.eol === '\r\n' ? 'CRLF' : 'LF'}`);
    ok('发布后 BOM 与尾换行逐字节保持',
      (afterText.charCodeAt(0) === 0xfeff) === fpBefore.bom && afterText.endsWith('\n') === fpBefore.trailingNewline, '');
    ok('发布后顶层键序不变（meta/equipment_categories/items/orphan_stats）', Object.keys(afterJson).join('|') === topKeysBefore.join('|'), Object.keys(afterJson).join('|'));
    let otherRootChanged = 0;
    for (const k of topKeysBefore) if (k !== 'items' && JSON.stringify(beforeJson[k]) !== JSON.stringify(afterJson[k])) otherRootChanged++;
    ok('同文件其它根节点内容不变', otherRootChanged === 0, `changed=${otherRootChanged}`);
    let otherChanged = 0;
    const keysBefore = Object.keys(beforeJson.items);
    const keysAfter = Object.keys(afterJson.items);
    for (const k of keysBefore) {
      if (k === probeKey) continue;
      if (JSON.stringify(beforeJson.items[k]) !== JSON.stringify(afterJson.items[k])) otherChanged++;
    }
    ok('同文件其余全部条目逐条内容不变', keysBefore.join('|') === keysAfter.join('|') && otherChanged === 0,
      `keyOrderSame=${keysBefore.join('|') === keysAfter.join('|')} changed=${otherChanged}`);
    const entryAfter = afterJson.items[probeKey];
    ok('目标条目 price 已写回且 stats 仍为嵌套对象',
      Number(entryAfter.price) === newPrice && entryAfter.stats && typeof entryAfter.stats === 'object'
      && Number(entryAfter.stats.max_dc) === Number(probeEntryBefore.stats.max_dc),
      JSON.stringify({ price: entryAfter.price, stats: entryAfter.stats }).slice(0, 160));

    const afterHash = sha256(afterText);
    const entryAfterHash = sha256(JSON.stringify(entryAfter));
    const detailAfter = await j('GET', `/api/assets/${probeAsset.id}${q}`);
    ok('发布后库状态 published / data 为新值 / source_hash 与文件一致',
      detailAfter.data.status === 'published' && Number(detailAfter.data.data.price) === newPrice
      && detailAfter.data.source_hash === afterHash,
      JSON.stringify({ status: detailAfter.data.status, price: detailAfter.data.data.price, hashOk: detailAfter.data.source_hash === afterHash }));
    ok('发布后同文件条目哈希同步（entry_hash 按条目重算）', detailAfter.data.entry_hash === entryAfterHash, `${detailAfter.data.entry_hash} vs ${entryAfterHash}`);
    const valAfterPub = await j('GET', `/api/validate${q}`);
    const driftAfterPub = (valAfterPub.data.issues || []).filter((i) => i.code === 'drift' && /original\/items\.json/.test(String(i.message || '')));
    ok('发布后 original/items.json 无 drift 误报', driftAfterPub.length === 0, JSON.stringify(driftAfterPub.slice(0, 2)));

    console.log('\n[C4] 回滚：源文件逐字节还原 + 库 data/status/source_hash 同步');
    const rb = await j('POST', `/api/publish/${pub.data.job_id}/rollback${q}`, {});
    ok('回滚接口成功', rb.status === 200 && rb.success === true && rb.data.restored && rb.data.restored.length === 1, JSON.stringify(rb.data || rb.errors).slice(0, 220));
    const rolledBuf = fs.readFileSync(origFile);
    ok('回滚后源文件逐字节还原（Buffer 完全相等）', Buffer.compare(rolledBuf, beforeBuf) === 0, `len ${rolledBuf.length} vs ${beforeBuf.length}`);
    const rolledText = rolledBuf.toString('utf8');
    const rolledJson = JSON.parse(rolledText.replace(/^\uFEFF/, ''));
    ok('回滚后文件条目内容还原', JSON.stringify(rolledJson.items[probeKey]) === JSON.stringify(probeEntryBefore), '');
    const detailRb = await j('GET', `/api/assets/${probeAsset.id}${q}`);
    const rbData = detailRb.data.data || {};
    // AB-036 硬断言：回滚后台账按 flattenItem 换形后的台账形态精确比对。
    // （旧断言比对源文件嵌套形态 probeEntryBefore，与 AB-036 修复后台账按 forward 换形的设计冲突，已在 AB-PLAN-41 升级为硬断言）
    const rbFlatExpected = flattenItem(probeEntryBefore);
    ok('回滚后库 data 与 flattenItem 换形后的台账形态精确一致（AB-036）',
      rollbackShapeMatches(rbData, rbFlatExpected),
      JSON.stringify({ price: rbData.price, orig: probeEntryBefore.price, flatKeys: Object.keys(rbData).filter((k) => k.startsWith('stats.')) }).slice(0, 220));
    const flatKeysAfterRb = Object.keys(rbData).filter((k) => k.startsWith('stats.'));
    ok('回滚后台账保持 stats.* 平铺字段（stats.max_dc 等）',
      flatKeysAfterRb.length > 0 && rbData['stats.max_dc'] !== undefined,
      JSON.stringify(flatKeysAfterRb));
    ok('回滚后库 status=draft 且 source_hash 为还原后文件哈希',
      detailRb.data.status === 'draft' && detailRb.data.source_hash === sha256(rolledText),
      JSON.stringify({ status: detailRb.data.status, hashOk: detailRb.data.source_hash === sha256(rolledText) }));
    // AB-036 硬断言：回滚后 /api/publish/diff 必须为空（不得出现 stats.max_dc old→null 之类伪差异）
    const diffAfterRb = await j('POST', `/api/publish/diff${q}`, { asset_ids: [probeAsset.id], include_prob: false, include_config: false });
    ok('回滚后 /api/publish/diff 为空（files=[] / total_changes=0）',
      diffAfterRb.status === 200 && diffAfterRb.success === true && diffIsEmpty(diffAfterRb.data),
      JSON.stringify({ status: diffAfterRb.status, files: (diffAfterRb.data && diffAfterRb.data.files || []).length, total: diffAfterRb.data && diffAfterRb.data.total_changes }).slice(0, 240));

    // 真实游戏仓零写入核对
    const REAL_AFTER = realFileSnapshot();
    const realChanged = REAL_FILES.filter((rel) => JSON.stringify(REAL_BEFORE[rel]) !== JSON.stringify(REAL_AFTER[rel]));
    ok('真实游戏仓关键源文件零写入（size/mtime/sha256 未变）', realChanged.length === 0, JSON.stringify(realChanged));

    console.log('\n[C5] 负向自检：人为破坏 AB-036 回滚换形，确认上面两条硬断言确实会失败');
    // 做法：把服务端源码复制到临时目录，在副本里人为去掉 publisher.rollbackPublish 的 forward 换形（等价 AB-036 修复前行为），
    // 再跑一遍「发布 → 回滚」：台账 data 不再等于 flattenItem 换形形态、回滚后 diff 非空 → 硬断言必须失败。
    // 只改临时副本：仓库业务源码零改动；副本服务使用独立注册库 + 独立项目副本（不与主服务共享 SQLite，避免跨进程锁竞争），真实游戏仓零写入。
    let negSrv = null;
    const negDirs = [];
    try {
      const NEG_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-w-neg-server-'));
      const NEG_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-w-neg-data-'));
      negDirs.push(NEG_ROOT, NEG_DATA);
      const NEG_PROJECT = path.join(NEG_DATA, 'proj');
      fs.mkdirSync(path.join(NEG_PROJECT, 'resources'), { recursive: true });
      copyTree(path.join(TMP_PROJECT, 'resources', 'data'), path.join(NEG_PROJECT, 'resources', 'data'));
      try { fs.symlinkSync(path.join(SOURCE_PROJECT, 'assets'), path.join(NEG_PROJECT, 'assets'), process.platform === 'win32' ? 'junction' : 'dir'); } catch { /* noop */ }
      fs.mkdirSync(path.join(NEG_PROJECT, 'scripts', 'core'), { recursive: true });
      fs.copyFileSync(path.join(SOURCE_PROJECT, 'scripts', 'core', 'g_original_monster_table.gd'), path.join(NEG_PROJECT, 'scripts', 'core', 'g_original_monster_table.gd'));
      buildPatchedServer(NEG_ROOT, [{
        file: 'src/core/publisher.js',
        anchor: 'const flatEntry = w.forward ? w.forward(entry) : entry;',
        replacement: 'const flatEntry = entry; // W 负向自检：人为破坏 AB-036 的 forward 换形（等价修复前行为）',
      }]);
      const negPort = await findFreePort();
      negSrv = spawn(process.execPath, ['src/index.js'], {
        cwd: NEG_ROOT,
        env: { ...process.env, PORT: String(negPort), ASSETBOARD_DATA_DIR: NEG_DATA, ASSETBOARD_SAVE_DIR: path.join(NEG_DATA, 'saves') },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let negLog = '';
      negSrv.stdout.on('data', (d) => { negLog += d; });
      negSrv.stderr.on('data', (d) => { negLog += d; });
      const nj = async (method, p, body) => {
        const r = await fetch(`http://127.0.0.1:${negPort}` + p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
        let data = null;
        try { data = await r.json(); } catch { data = { success: false, raw: await r.text().catch(() => '') }; }
        return { status: r.status, ...data };
      };
      let negHealth = null;
      for (let i = 0; i < 60; i++) { try { negHealth = await nj('GET', '/api/health'); if (negHealth.success) break; } catch { await sleep(200); } }
      ok('负向自检副本服务已启动（人为破坏换形的服务端副本）', !!(negHealth && negHealth.success), negLog.slice(-600));
      const negPr = await nj('POST', '/api/projects', { name: 'w-neg-consistency', path: NEG_PROJECT });
      const negPid = negPr.data && negPr.data.id;
      ok('负向自检副本服务登记独立临时项目成功', !!negPid, JSON.stringify(negPr).slice(0, 220));
      const nq = `?project=${negPid}`;
      const negImport = await nj('POST', `/api/projects/${negPid}/import${nq}`, {});
      ok('负向自检副本服务独立导入成功（独立 DATA_DIR 与项目副本，不与主服务共享 SQLite）',
        negImport.status === 200 && negImport.success === true,
        JSON.stringify(negImport.data && negImport.data.errors).slice(0, 200));
      const negOrigFile = path.join(NEG_PROJECT, 'resources/data/original/items.json');
      const negFileBefore = fs.readFileSync(negOrigFile);
      const negProbeList = await nj('GET', `/api/assets${nq}&category=original_item&q=${encodeURIComponent(probeKey)}`);
      const negAsset = (negProbeList.data && negProbeList.data.items || []).find((x) => String(x.biz_key) === probeKey);
      ok('负向自检副本服务可定位探针条目', !!negAsset, probeKey);
      const negDetail = await nj('GET', `/api/assets/${negAsset.id}${nq}`);
      const negFlat = (negDetail.data && negDetail.data.data) || {};
      const negNewPrice = Number(probeEntryBefore.price) + 222;
      const negPut = await nj('PUT', `/api/assets/${negAsset.id}${nq}`, { data: { ...negFlat, price: negNewPrice } });
      ok('负向自检副本服务 PUT 草稿成功', negPut.status === 200 && negPut.success === true, JSON.stringify(negPut).slice(0, 200));
      const negPub = await nj('POST', `/api/publish${nq}`, { asset_ids: [negAsset.id], include_prob: false, include_config: false });
      ok('负向自检副本服务发布成功', negPub.status === 200 && negPub.success === true && !!negPub.data.job_id, JSON.stringify(negPub.data || {}).slice(0, 200));
      const negRb = await nj('POST', `/api/publish/${negPub.data.job_id}/rollback${nq}`, {});
      ok('负向自检副本服务回滚成功', negRb.status === 200 && negRb.success === true, JSON.stringify(negRb.data || {}).slice(0, 200));
      const negDetailRb = await nj('GET', `/api/assets/${negAsset.id}${nq}`);
      const negRbData = negDetailRb.data.data || {};
      const negFileNow = fs.readFileSync(negOrigFile);
      ok('负向自检：副本回滚后源文件仍逐字节还原（仅台账换形被破坏）', Buffer.compare(negFileNow, negFileBefore) === 0, `len ${negFileNow.length} vs ${negFileBefore.length}`);
      const negFlatKeys = Object.keys(negRbData).filter((k) => k.startsWith('stats.'));
      ok('负向自检：破坏换形后台账确实缺少 stats.* 平铺字段（回归态成立）', negFlatKeys.length === 0, JSON.stringify(negFlatKeys));
      ok('负向自检：回滚形态硬断言在回归态下失败（能捕获 AB-036 回归）',
        !rollbackShapeMatches(negRbData, flattenItem(probeEntryBefore)),
        JSON.stringify({ keys: Object.keys(negRbData).slice(0, 8) }));
      const negDiff = await nj('POST', `/api/publish/diff${nq}`, { asset_ids: [negAsset.id], include_prob: false, include_config: false });
      ok('负向自检：回滚后 diff 为空硬断言在回归态下失败（能捕获伪差异）',
        !diffIsEmpty(negDiff.data),
        JSON.stringify({ status: negDiff.status, files: (negDiff.data && negDiff.data.files || []).length, total: negDiff.data && negDiff.data.total_changes }));
    } catch (e) {
      fail++;
      console.error('  ✗ 负向自检执行异常（不得记为通过）:', e);
    } finally {
      stopServer(negSrv);
      for (const d of negDirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* noop */ } }
    }

    console.log(`\nconsistency.test.mjs: 通过 ${pass} / 失败 ${fail}（端口 ${PORT}）`);
    process.exitCode = fail ? 1 : 0;
  } catch (e) {
    fail++;
    console.error('consistency.test.mjs 异常:', e, srvLog.slice(-2000));
    process.exitCode = 1;
  } finally {
    stopServer(srv);
    await sleep(150);
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* noop */ }
    try { fs.rmSync(MOD_TMP, { recursive: true, force: true }); } catch { /* noop */ }
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main().catch((e) => {
    console.error('consistency.test.mjs 未捕获异常:', e);
    process.exitCode = 1;
  }).finally(() => {
    // 正常走自然退出（stdout 完整冲刷，末行汇总不丢）；若仍有残留句柄把进程挂住，5s 后强制退出，避免门禁卡在 running
    setTimeout(() => process.exit(process.exitCode || 0), 5000).unref();
  });
}
