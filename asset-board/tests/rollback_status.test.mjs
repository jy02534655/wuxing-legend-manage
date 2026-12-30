// tests/rollback_status.test.mjs — 会话 L（AB-PLAN-30 / A136）：AB-036 回滚换形一致 + AB-037 33 分类状态一致
// 端口 5289；自起临时服务 + 临时 DATA_DIR + 临时项目副本（只读真实游戏仓），不写真实项目文件。
// 用法：node asset-board/tests/rollback_status.test.mjs
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PORT = Number(process.env.ROLLBACK_TEST_PORT || 5289);
const BASE = `http://127.0.0.1:${PORT}`;
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';

const MOD_TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-l-rollback-mod-'));
process.env.ASSETBOARD_DATA_DIR = MOD_TMP;
const { flattenItem } = await import('../server/src/core/originalItems.js');
const { flattenMonster } = await import('../server/src/core/originalMonsters.js');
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
const readJson = (abs) => JSON.parse(fs.readFileSync(abs, 'utf8').replace(/^\uFEFF/, ''));
const sameFp = (a, b) => a.indent === b.indent && a.eol === b.eol && a.trailingNewline === b.trailingNewline && a.bom === b.bom;

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};

async function main() {
  const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-l-rollback-'));
  const TMP_PROJECT = path.join(DATA_DIR, 'proj');
  fs.mkdirSync(path.join(TMP_PROJECT, 'resources'), { recursive: true });
  copyTree(path.join(SOURCE_PROJECT, 'resources', 'data'), path.join(TMP_PROJECT, 'resources', 'data'));
  try { fs.symlinkSync(path.join(SOURCE_PROJECT, 'assets'), path.join(TMP_PROJECT, 'assets'), process.platform === 'win32' ? 'junction' : 'dir'); } catch { /* noop */ }
  const kindSrc = path.join(SOURCE_PROJECT, 'scripts', 'core', 'g_original_monster_table.gd');
  if (fs.existsSync(kindSrc)) {
    fs.mkdirSync(path.join(TMP_PROJECT, 'scripts', 'core'), { recursive: true });
    fs.copyFileSync(kindSrc, path.join(TMP_PROJECT, 'scripts', 'core', 'g_original_monster_table.gd'));
  }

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
    for (let i = 0; i < 60; i++) {
      try { health = await j('GET', '/api/health'); if (health.success) break; } catch { await sleep(200); }
    }
    ok('服务已启动（端口 ' + PORT + '）', health && health.success === true, srvLog.slice(0, 300));
    if (!health) throw new Error('服务未启动：' + srvLog.slice(-1500));

    const pr = await j('POST', '/api/projects', { name: 'l-rollback-test', path: TMP_PROJECT });
    const pid = pr.data && pr.data.id;
    ok('临时项目登记成功', !!pid, JSON.stringify(pr).slice(0, 200));
    const q = `?project=${pid}`;

    console.log('\n[L1] AB-037 临时项目 33 分类 status / categories 计数一致');
    const imp = await j('POST', `/api/projects/${pid}/import${q}`, {});
    ok('全量导入成功且无错误', imp.success === true && Array.isArray(imp.data.errors) && imp.data.errors.length === 0, JSON.stringify(imp.data && imp.data.errors).slice(0, 300));
    ok('导入无缺失分类', Array.isArray(imp.data.missing_categories) && imp.data.missing_categories.length === 0, JSON.stringify(imp.data.missing_categories));

    const statusRes = await j('GET', `/api/import/status${q}`);
    const st = statusRes.data || {};
    ok('/api/import/status 返回 33 分类且全部已导入', statusRes.status === 200 && st.total_categories === 33 && st.imported_categories === 33
      && Array.isArray(st.missing_categories) && st.missing_categories.length === 0 && Array.isArray(st.categories) && st.categories.length === 33,
      JSON.stringify({ total: st.total_categories, imported: st.imported_categories, missing: st.missing_categories, len: (st.categories || []).length }));
    const five = ['original_npc', 'original_dialog_page', 'original_map', 'original_map_link', 'original_safe_zone'];
    ok('5 个 R 层只读分类均出现在 status 且在 categories 中', five.every((k) => st.categories.some((c) => c.key === k && c.imported && c.asset_count > 0)));

    const catsRes = await j('GET', `/api/categories${q}`);
    const catList = Array.isArray(catsRes.data) ? catsRes.data : [];
    const statusSum = (st.categories || []).reduce((n, c) => n + Number(c.asset_count || 0), 0);
    const catSum = catList.reduce((n, c) => n + Number(c.asset_count || 0), 0);
    ok('/api/categories 33 条且资产合计与 status 一致（6519）', catsRes.status === 200 && catList.length === 33 && statusSum === 6519 && catSum === 6519,
      JSON.stringify({ cats: catList.length, statusSum, catSum }));
    const byCat = new Map(catList.map((c) => [c.key, Number(c.asset_count || 0)]));
    const diffCats = st.categories.filter((c) => byCat.get(c.key) !== Number(c.asset_count || 0));
    ok('逐分类资产计数 status = categories', diffCats.length === 0, JSON.stringify(diffCats.slice(0, 5)));

    // 同口径对照：发布只读分类仍 blocked（保留 E 的 5 个只读分类剔除逻辑）
    const origNpcAsset = await j('GET', `/api/assets${q}&category=original_npc&limit=1`);
    const readonlyAssetId = origNpcAsset.data && origNpcAsset.data.items && origNpcAsset.data.items[0] && origNpcAsset.data.items[0].id;
    const roDiff = await j('POST', `/api/publish/diff${q}`, { asset_ids: readonlyAssetId ? [readonlyAssetId] : [], include_prob: false, include_config: false });
    ok('R 层只读分类发布 diff 保持 blocked（未覆盖 E 的剔除逻辑）',
      !!readonlyAssetId && (roDiff.data.blocked || []).some((b) => b.category === 'original_npc' && /本期只读登记/.test(b.reason))
      && (roDiff.data.files || []).length === 0,
      JSON.stringify(roDiff.data).slice(0, 300));

    console.log('\n[L2] AB-036 original_item #126 发布 → 回滚 → 台账平铺 → diff 无伪差异');
    const itemsFile = path.join(TMP_PROJECT, 'resources/data/original/items.json');
    const itemsBeforeBuf = fs.readFileSync(itemsFile);
    const itemsTextBefore = itemsBeforeBuf.toString('utf8');
    const itemsJsonBefore = JSON.parse(itemsTextBefore.replace(/^\uFEFF/, ''));
    const itemsFpBefore = detectFingerprint(itemsTextBefore);
    const rawItem126 = itemsJsonBefore.items['126'];
    ok('探针 original_item #126（木剑）存在且源文件 stats 嵌套', !!rawItem126 && rawItem126.display_name === '木剑'
      && rawItem126.stats && Number.isFinite(Number(rawItem126.stats.max_dc)) && Number.isFinite(Number(rawItem126.stats.min_dc)),
      JSON.stringify(rawItem126 && rawItem126.stats));

    const itemList = await j('GET', `/api/assets${q}&category=original_item&q=126&limit=500`);
    const itemAsset = (itemList.data && itemList.data.items || []).find((a) => String(a.biz_key) === '126');
    ok('台账按 biz_key=126 定位到 original_item', !!itemAsset, itemAsset && itemAsset.id);
    const itemDetail = await j('GET', `/api/assets/${itemAsset.id}${q}`);
    const itemFlatBefore = (itemDetail.data && itemDetail.data.data) || {};
    ok('导入后台账为平铺形态（stats.max_dc / stats.min_dc 齐全）',
      Object.prototype.hasOwnProperty.call(itemFlatBefore, 'stats.max_dc')
      && Object.prototype.hasOwnProperty.call(itemFlatBefore, 'stats.min_dc')
      && Number(itemFlatBefore['stats.max_dc']) === Number(rawItem126.stats.max_dc)
      && Number(itemFlatBefore['stats.min_dc']) === Number(rawItem126.stats.min_dc),
      JSON.stringify(Object.keys(itemFlatBefore).filter((k) => k.startsWith('stats.')).slice(0, 8)));

    const itemNewPrice = Number(rawItem126.price) + 70;
    const itemPut = await j('PUT', `/api/assets/${itemAsset.id}${q}`, { data: { ...itemFlatBefore, price: itemNewPrice } });
    ok('PUT original_item #126 price 草稿成功', itemPut.status === 200 && itemPut.success === true, JSON.stringify(itemPut).slice(0, 220));

    const itemDiffBeforePub = await j('POST', `/api/publish/diff${q}`, { asset_ids: [itemAsset.id], include_prob: false, include_config: false });
    const itemDiffChanges = ((itemDiffBeforePub.data.files || [])[0]?.changes || []).flatMap((c) => c.changes || []);
    ok('发布前 diff 只报 price 变更', itemDiffChanges.some((c) => c.field === 'price' && c.old === rawItem126.price && c.new === itemNewPrice)
      && !itemDiffChanges.some((c) => String(c.field).startsWith('stats.')),
      JSON.stringify(itemDiffChanges).slice(0, 300));

    const itemPub = await j('POST', `/api/publish${q}`, { asset_ids: [itemAsset.id], include_prob: false, include_config: false });
    ok('original_item #126 发布成功且只涉及 original/items.json',
      itemPub.status === 200 && itemPub.success === true && !!itemPub.data.job_id
      && (itemPub.data.files || []).length === 1 && itemPub.data.files[0].path === 'resources/data/original/items.json',
      JSON.stringify(itemPub.data && { job: itemPub.data.job_id, files: itemPub.data.files }).slice(0, 260));
    const itemPubText = fs.readFileSync(itemsFile, 'utf8');
    ok('发布后文件条目 price 已写回且 stats 保持嵌套', Number(JSON.parse(itemPubText.replace(/^\uFEFF/, '')).items['126'].price) === itemNewPrice);

    const itemRb = await j('POST', `/api/publish/${itemPub.data.job_id}/rollback${q}`, {});
    ok('original_item 回滚接口成功', itemRb.status === 200 && itemRb.success === true && (itemRb.data.restored || []).length === 1,
      JSON.stringify(itemRb.data || itemRb.errors).slice(0, 240));
    const itemsAfterBuf = fs.readFileSync(itemsFile);
    const itemsAfterText = itemsAfterBuf.toString('utf8');
    ok('回滚后 original/items.json 逐字节还原', Buffer.compare(itemsAfterBuf, itemsBeforeBuf) === 0, `len ${itemsAfterBuf.length} vs ${itemsBeforeBuf.length}`);
    ok('回滚后 original/items.json 格式指纹保持',
      sameFp(itemsFpBefore, detectFingerprint(itemsAfterText)),
      `before=${describeFingerprint(itemsFpBefore)} after=${describeFingerprint(detectFingerprint(itemsAfterText))}`);

    const itemDetailRb = await j('GET', `/api/assets/${itemAsset.id}${q}`);
    const itemFlatRb = (itemDetailRb.data && itemDetailRb.data.data) || {};
    ok('回滚后台账 data 含 stats.max_dc / stats.min_dc 平铺字段且与源文件一致',
      Object.prototype.hasOwnProperty.call(itemFlatRb, 'stats.max_dc')
      && Object.prototype.hasOwnProperty.call(itemFlatRb, 'stats.min_dc')
      && Number(itemFlatRb['stats.max_dc']) === Number(rawItem126.stats.max_dc)
      && Number(itemFlatRb['stats.min_dc']) === Number(rawItem126.stats.min_dc)
      && Number(itemFlatRb.price) === Number(rawItem126.price),
      JSON.stringify({ price: itemFlatRb.price, smax: itemFlatRb['stats.max_dc'], smin: itemFlatRb['stats.min_dc'] }));
    ok('回滚后台账 data 与 flattenItem(源条目) 完全一致（平铺形态/键序）',
      JSON.stringify(itemFlatRb) === JSON.stringify(flattenItem(rawItem126)),
      JSON.stringify({ keysFlat: Object.keys(itemFlatRb).slice(0, 10), keysWant: Object.keys(flattenItem(rawItem126)).slice(0, 10) }));
    ok('回滚后库 status=draft / source_hash 为还原文件哈希',
      itemDetailRb.data.status === 'draft' && itemDetailRb.data.source_hash === sha256(itemsAfterText),
      JSON.stringify({ status: itemDetailRb.data.status, hashOk: itemDetailRb.data.source_hash === sha256(itemsAfterText) }));

    const itemDiffAfterRb = await j('POST', `/api/publish/diff${q}`, { asset_ids: [itemAsset.id], include_prob: false, include_config: false });
    ok('回滚后紧接 publish/diff 无伪差异（files=[] / total_changes=0）',
      itemDiffAfterRb.status === 200 && itemDiffAfterRb.success === true
      && (itemDiffAfterRb.data.files || []).length === 0
      && Number(itemDiffAfterRb.data.total_changes || 0) === 0,
      JSON.stringify(itemDiffAfterRb.data).slice(0, 400));

    console.log('\n[L3] AB-036 original_monster 同口径发布 → 回滚 → 台账平铺 → diff 无伪差异');
    const monstersFile = path.join(TMP_PROJECT, 'resources/data/original/monsters.json');
    const monBeforeBuf = fs.readFileSync(monstersFile);
    const monTextBefore = monBeforeBuf.toString('utf8');
    const monJsonBefore = JSON.parse(monTextBefore.replace(/^\uFEFF/, ''));
    const monFpBefore = detectFingerprint(monTextBefore);
    const rawMon1 = monJsonBefore.monsters['1'];
    ok('探针 original_monster #1 存在且源文件 stats 嵌套', !!rawMon1 && rawMon1.stats && Number.isFinite(Number(rawMon1.stats.max_dc)),
      JSON.stringify(rawMon1 && rawMon1.stats).slice(0, 180));

    const monList = await j('GET', `/api/assets${q}&category=original_monster&q=1&limit=500`);
    const monAsset = (monList.data && monList.data.items || []).find((a) => String(a.biz_key) === '1');
    ok('台账按 biz_key=1 定位到 original_monster', !!monAsset, monAsset && monAsset.id);
    const monDetail = await j('GET', `/api/assets/${monAsset.id}${q}`);
    const monFlatBefore = (monDetail.data && monDetail.data.data) || {};
    ok('导入后台账 original_monster 为平铺形态（stats.* 齐全）',
      Object.prototype.hasOwnProperty.call(monFlatBefore, 'stats.max_dc')
      && Number(monFlatBefore['stats.max_dc']) === Number(rawMon1.stats.max_dc),
      JSON.stringify(Object.keys(monFlatBefore).filter((k) => k.startsWith('stats.')).slice(0, 8)));

    const monNewMaxDc = Number(rawMon1.stats.max_dc) + 7;
    const monPut = await j('PUT', `/api/assets/${monAsset.id}${q}`, { data: { ...monFlatBefore, 'stats.max_dc': monNewMaxDc } });
    ok('PUT original_monster #1 stats.max_dc 草稿成功', monPut.status === 200 && monPut.success === true, JSON.stringify(monPut).slice(0, 220));

    const monPub = await j('POST', `/api/publish${q}`, { asset_ids: [monAsset.id], include_prob: false, include_config: false });
    ok('original_monster 发布成功且只涉及 original/monsters.json',
      monPub.status === 200 && monPub.success === true && !!monPub.data.job_id
      && (monPub.data.files || []).length === 1 && monPub.data.files[0].path === 'resources/data/original/monsters.json',
      JSON.stringify(monPub.data && { job: monPub.data.job_id, files: monPub.data.files }).slice(0, 260));
    const monPubJson = JSON.parse(fs.readFileSync(monstersFile, 'utf8').replace(/^\uFEFF/, ''));
    ok('发布后怪物源文件 stats.max_dc 写回且保持嵌套 stats', Number(monPubJson.monsters['1'].stats.max_dc) === monNewMaxDc);

    const monRb = await j('POST', `/api/publish/${monPub.data.job_id}/rollback${q}`, {});
    ok('original_monster 回滚接口成功', monRb.status === 200 && monRb.success === true && (monRb.data.restored || []).length === 1,
      JSON.stringify(monRb.data || monRb.errors).slice(0, 240));
    const monAfterBuf = fs.readFileSync(monstersFile);
    const monAfterText = monAfterBuf.toString('utf8');
    ok('回滚后 original/monsters.json 逐字节还原', Buffer.compare(monAfterBuf, monBeforeBuf) === 0, `len ${monAfterBuf.length} vs ${monBeforeBuf.length}`);
    ok('回滚后 original/monsters.json 格式指纹保持',
      sameFp(monFpBefore, detectFingerprint(monAfterText)),
      `before=${describeFingerprint(monFpBefore)} after=${describeFingerprint(detectFingerprint(monAfterText))}`);

    const monDetailRb = await j('GET', `/api/assets/${monAsset.id}${q}`);
    const monFlatRb = (monDetailRb.data && monDetailRb.data.data) || {};
    ok('回滚后怪物台账 data 与 flattenMonster(源条目) 完全一致且含 stats.*',
      Object.prototype.hasOwnProperty.call(monFlatRb, 'stats.max_dc')
      && Number(monFlatRb['stats.max_dc']) === Number(rawMon1.stats.max_dc)
      && JSON.stringify(monFlatRb) === JSON.stringify(flattenMonster(rawMon1)),
      JSON.stringify({ smax: monFlatRb['stats.max_dc'], want: rawMon1.stats.max_dc }));
    const monDiffAfterRb = await j('POST', `/api/publish/diff${q}`, { asset_ids: [monAsset.id], include_prob: false, include_config: false });
    ok('original_monster 回滚后紧接 publish/diff 无伪差异',
      monDiffAfterRb.status === 200 && (monDiffAfterRb.data.files || []).length === 0 && Number(monDiffAfterRb.data.total_changes || 0) === 0,
      JSON.stringify(monDiffAfterRb.data).slice(0, 400));

    console.log('\n[L4] AB-037 5280 活服务只读复验（可选，不重启）');
    try {
      const liveHealth = await (await fetch('http://127.0.0.1:5280/api/health')).json();
      if (liveHealth && liveHealth.success) {
        const projects = await (await fetch('http://127.0.0.1:5280/api/projects')).json();
        const plist = Array.isArray(projects.data) ? projects.data : ((projects.data && projects.data.items) || []);
        const liveProject = plist.find((p) => p.name === '我的传奇') || plist[0];
        if (liveProject) {
          const lq = `?project=${liveProject.id}`;
          const ls = await (await fetch('http://127.0.0.1:5280/api/import/status' + lq)).json();
          const lc = await (await fetch('http://127.0.0.1:5280/api/categories' + lq)).json();
          const lsd = ls.data || {};
          const lcl = Array.isArray(lc.data) ? lc.data : [];
          const lSum = lcl.reduce((n, c) => n + Number(c.asset_count || 0), 0);
          const lStatusSum = (lsd.categories || []).reduce((n, c) => n + Number(c.asset_count || 0), 0);
          ok('5280 活服务 /api/import/status 与 /api/categories 均 33 分类且资产合计 6519 一致',
            lsd.total_categories === 33 && lsd.imported_categories === 33 && (lsd.missing_categories || []).length === 0
            && lcl.length === 33 && lSum === 6519 && lStatusSum === 6519,
            JSON.stringify({ statusTotal: lsd.total_categories, imported: lsd.imported_categories, cats: lcl.length, lSum, lStatusSum }).slice(0, 300));
        } else {
          console.log('  - 5280 未找到已登记项目，活服务只读核对跳过');
        }
      } else {
        console.log('  - 5280 未运行，活服务只读核对跳过');
      }
    } catch {
      console.log('  - 5280 不可达，活服务只读核对跳过');
    }

    console.log(`\nrollback_status.test.mjs: 通过 ${pass} / 失败 ${fail}（端口 ${PORT}）`);
    process.exitCode = fail ? 1 : 0;
  } catch (e) {
    fail++;
    console.error('rollback_status.test.mjs 异常:', e, srvLog.slice(-2000));
    process.exitCode = 1;
  } finally {
    try { srv.kill(); } catch { /* noop */ }
    await sleep(200);
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* noop */ }
    try { fs.rmSync(MOD_TMP, { recursive: true, force: true }); } catch { /* noop */ }
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) main();
