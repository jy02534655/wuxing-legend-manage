// tests/p2_original.test.mjs — X 段（P2 会话 E，AB-PLAN-23：R 层只读纳管与浏览）
// 端口 5295；自起 mini express（只挂 p2Original 路由 + withProject）；临时项目夹具只复制 R 层 3 个只读源。
// 覆盖：E-1 归属/格式指纹、E-2 33 分类 + 5 只读分类计数/幂等/blocked、E-3 original-npcs|maps 详情关联、
//       E-4 只读页源码断言（只读徽标 / 无保存发布按钮）、E-5 交接文件。
// 用法：node asset-board/tests/p2_original.test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const REPO = path.resolve(ROOT, '..');
const PORT = Number(process.env.ORIGINAL_TEST_PORT || 5295);
const BASE = `http://127.0.0.1:${PORT}`;
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const FIVE = ['original_npc', 'original_dialog_page', 'original_map', 'original_map_link', 'original_safe_zone'];

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const eq = (name, a, b, extra = '') => ok(name, a === b, extra || `got=${JSON.stringify(a)} want=${JSON.stringify(b)}`);

function fingerprintOf(file) {
  const buf = fs.readFileSync(file);
  const bom = buf.length >= 3 && buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF;
  const text = buf.toString('utf8').replace(/^\uFEFF/, '');
  const crlf = (text.match(/\r\n/g) || []).length;
  const lf = (text.match(/\n/g) || []).length;
  const eol = crlf > 0 && crlf === lf ? 'CRLF' : 'LF';
  let indent = 0;
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^ +/);
    if (m && (indent === 0 || m[0].length < indent)) indent = m[0].length;
  }
  return { bom, eol, indent, trailingNewline: text.endsWith('\n') };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  // 必须在导入任何 db 模块前设置临时注册库目录（隔离真实库）
  const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-p2-original-'));
  const TMP_PROJECT = path.join(DATA_DIR, 'proj');
  const origSrc = path.join(SOURCE_PROJECT, 'resources', 'data', 'original');
  fs.mkdirSync(path.join(TMP_PROJECT, 'resources', 'data', 'original'), { recursive: true });
  for (const f of ['npcs.json', 'maps.json', 'map_links.json', 'items.json']) {
    fs.copyFileSync(path.join(origSrc, f), path.join(TMP_PROJECT, 'resources', 'data', 'original', f));
  }
  process.env.ASSETBOARD_DATA_DIR = DATA_DIR;
  process.env.ASSETBOARD_SAVE_DIR = path.join(DATA_DIR, 'saves');

  const dl = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);
  const require = createRequire(path.join(ROOT, 'server', 'package.json'));
  const express = require('express');
  const { regRun, getDb, closeDb, newId, nowIso } = await dl('server/src/core/db.js');
  const { importSources, CATEGORIES } = await dl('server/src/core/importers/index.js');
  const { JSON_SOURCE_MAP } = await dl('server/src/core/sourceIndex.js');
  const { WRITABLE, READONLY_BROWSE, computePublishDiff } = await dl('server/src/core/publisher.js');
  const { withProject } = await dl('server/src/routes/_ctx.js');
  const p2Original = (await dl('server/src/routes/p2Original.js')).default;

  let server = null;
  let dbPid = null;
  let closeDbFn = null;
  try {
    // ── [X1] E-1 归属登记与格式指纹 ──
    console.log('\n[X1] E-1 归属登记与格式指纹');
    const doc = fs.readFileSync(path.join(REPO, 'docs', '文件权威源归属.md'), 'utf8');
    ok('文档登记 3 个 R 层只读源', ['original/npcs.json', 'original/maps.json', 'original/map_links.json'].every((f) => doc.includes(f)));
    ok('文档写明 asset-board 独占 / 只读 / 写回待议', doc.includes('asset-board 独占') && doc.includes('只读') && /尚未开放发布写回|写回待议/.test(doc));
    const fpNpcs = fingerprintOf(path.join(origSrc, 'npcs.json'));
    const fpMaps = fingerprintOf(path.join(origSrc, 'maps.json'));
    const fpLinks = fingerprintOf(path.join(origSrc, 'map_links.json'));
    eq('npcs.json 实测指纹 SPACE(2) / LF / 无尾换行 / 无 BOM',
      JSON.stringify(fpNpcs), JSON.stringify({ bom: false, eol: 'LF', indent: 2, trailingNewline: false }));
    eq('maps.json 实测指纹 SPACE(2) / LF / 无尾换行 / 无 BOM',
      JSON.stringify(fpMaps), JSON.stringify({ bom: false, eol: 'LF', indent: 2, trailingNewline: false }));
    eq('map_links.json 实测指纹 SPACE(2) / LF / 有尾换行 / 无 BOM',
      JSON.stringify(fpLinks), JSON.stringify({ bom: false, eol: 'LF', indent: 2, trailingNewline: true }));
    ok('文档 §2.7 记录 npcs/maps 无尾换行 + map_links 有尾换行', /npcs\.json[\s\S]*?末尾换行 ✗/.test(doc) && /maps\.json[\s\S]*?末尾换行 ✗/.test(doc) && /map_links\.json[\s\S]*?末尾换行 ✓/.test(doc));

    // ── [X2] E-2 33 分类 + 5 个只读分类导入/幂等/blocked ──
    console.log('\n[X2] E-2 33 分类 / 5 个只读分类 / 幂等 / 只读拦截');
    eq('CATEGORIES 总数 33', CATEGORIES.length, 33);
    eq('CATEGORIES key 无重复', new Set(CATEGORIES.map((c) => c.key)).size, 33);
    ok('5 个 R 层分类已登记', FIVE.every((k) => CATEGORIES.some((c) => c.key === k)));
    ok('sourceIndex 5 个只读分类定位正确',
      JSON_SOURCE_MAP.original_npc.root === 'npcs' && JSON_SOURCE_MAP.original_npc.key === 'original_npc_id' && JSON_SOURCE_MAP.original_npc.map === true
      && JSON_SOURCE_MAP.original_dialog_page.root === 'pages' && JSON_SOURCE_MAP.original_dialog_page.map === true
      && JSON_SOURCE_MAP.original_map.root === 'maps' && JSON_SOURCE_MAP.original_map.map === true
      && JSON_SOURCE_MAP.original_map_link.root === 'movement' && JSON_SOURCE_MAP.original_map_link.key === 'original_movement_id'
      && JSON_SOURCE_MAP.original_safe_zone.root === 'safe_zones' && JSON_SOURCE_MAP.original_safe_zone.key === 'original_safezone_id');
    ok('publisher.WRITABLE 剔除 5 个只读分类', FIVE.every((k) => !(k in WRITABLE)) && 'equip_set' in WRITABLE === false);
    ok('publisher.READONLY_BROWSE 5 个分类均有只读 blocked 文案',
      FIVE.every((k) => typeof READONLY_BROWSE[k] === 'string' && READONLY_BROWSE[k].includes('本期只读登记') && READONLY_BROWSE[k].includes('只读浏览')));

    const pid = newId('proj_');
    regRun('INSERT INTO project (id,name,path,created_at) VALUES (?,?,?,?)', [pid, 'p2-original-test', TMP_PROJECT, nowIso()]);
    const project = { id: pid, name: 'p2-original-test', path: TMP_PROJECT };
    const db = getDb(project);
    dbPid = pid;
    closeDbFn = closeDb;

    // original_item 作为商店道具关联的对照台账一并导入（5 个只读分类本身仍只读）
    const IMPORT_CATS = [...FIVE, 'original_item'];
    const s1 = importSources(project, db, { categories: IMPORT_CATS });
    eq('首次导入无错误', (s1.errors || []).length, 0, JSON.stringify(s1.errors));
    eq('导入计数 170 NPC', s1.by_category.original_npc?.loaded, 170);
    eq('导入计数 1006 对话页', s1.by_category.original_dialog_page?.loaded, 1006);
    eq('导入计数 289 地图', s1.by_category.original_map?.loaded, 289);
    eq('导入计数 729 连接', s1.by_category.original_map_link?.loaded, 729);
    eq('导入计数 13 安全区', s1.by_category.original_safe_zone?.loaded, 13);
    eq('首次导入 R 层 5 分类 inserted 合计 2207', FIVE.reduce((n, k) => n + (s1.by_category[k]?.inserted || 0), 0), 170 + 1006 + 289 + 729 + 13);

    const s2 = importSources(project, db, { categories: IMPORT_CATS });
    eq('重复导入无错误', (s2.errors || []).length, 0, JSON.stringify(s2.errors));
    eq('重复导入 inserted=0', s2.assets.inserted, 0);
    eq('重复导入 updated=0', s2.assets.updated, 0);
    eq('重复导入 R 层 5 分类 counts 不变', FIVE.reduce((n, k) => n + (s2.by_category[k]?.unchanged || 0), 0), 2207);
    const dbCounts = Object.fromEntries(db.prepare('SELECT category, COUNT(*) c FROM asset WHERE project_id = ? GROUP BY category').all(pid).map((x) => [x.category, x.c]));
    eq('台账内 5 分类计数一致', JSON.stringify(FIVE.map((k) => dbCounts[k])), JSON.stringify([170, 1006, 289, 729, 13]));

    const diff = computePublishDiff(project, db, { include_prob: false, include_config: false });
    eq('发布 diff 对 5 分类资产逐条 blocked（2207 条 / 5 个分类）', diff.blocked.length, 2207);
    eq('blocked 覆盖全部 5 个只读分类', new Set(diff.blocked.map((b) => b.category)).size, 5);
    ok('blocked 均为只读登记文案', diff.blocked.every((b) => FIVE.includes(b.category) && b.reason.includes('本期只读登记')));
    eq('只读分类无待写回文件', diff.files.length, 0);
    eq('只读分类 total_changes=0', diff.total_changes, 0);

    // 仅保留 5 分类的 R 层源；启动 mini express 挂 p2Original
    const app = express();
    app.use(express.json());
    app.use('/api/domain', p2Original);
    server = app.listen(PORT, '127.0.0.1');
    await sleep(150);
    const q = `?project=${pid}`;
    const j = async (method, p) => {
      const res = await fetch(BASE + p, { method });
      let body = null;
      try { body = await res.json(); } catch { body = { success: false }; }
      return { status: res.status, ...body };
    };

    // ── [X3] E-3 R 层 NPC 列表与详情 ──
    console.log('\n[X3] E-3 /api/domain/original-npcs 列表与详情');
    const npcList = await j('GET', `/api/domain/original-npcs${q}&limit=200`);
    eq('NPC 列表 success', npcList.success, true);
    eq('NPC 列表 total=170', npcList.data?.total, 170);
    eq('NPC 列表 limit=200 时返回 170 条', npcList.data?.items?.length, 170);
    ok('NPC Card 结构：uid=onpc: / kind=original_npc / badges 含只读',
      npcList.data.items.every((c) => c.uid === `onpc:${c.biz_key}` && c.kind === 'original_npc'
        && (c.badges || []).some((b) => b.label === '只读')
        && Array.isArray(c.stats) && c.stats.length >= 2 && c.stats.length <= 4));
    eq('NPC facets.has_shop=96', npcList.data.facets?.has_shop, 96);
    eq('NPC facets.dialog_pages=1006', npcList.data.facets?.dialog_pages, 1006);
    const npcPage2 = await j('GET', `/api/domain/original-npcs${q}&limit=5&page=2`);
    eq('NPC 分页 limit=5 page=2 返回 5 条', npcPage2.data?.items?.length, 5);
    eq('NPC 分页 total 不变', npcPage2.data?.total, 170);
    const npcSearch = await j('GET', `/api/domain/original-npcs${q}&q=${encodeURIComponent('比奇')}`);
    ok('NPC 搜索「比奇」有结果', npcSearch.data?.total > 0, String(npcSearch.data?.total));

    const npcSamples = ['13', '12', '100', '170', '185'];
    let npcDetailOk = true;
    let npcPageTotal = 0;
    let npcPageLinked = 0;
    let npcButtonTotal = 0;
    let npcButtonBroken = 0;
    let npcShopNpc = 0;
    let npcShopItems = 0;
    let npcShopLinked = 0;
    for (const id of npcSamples) {
      const d = await j('GET', `/api/domain/original-npcs/${id}${q}`);
      if (!d.success || !d.data || String(d.data.original_npc_id) !== id) { npcDetailOk = false; continue; }
      if (!Array.isArray(d.data.pages) || !Array.isArray(d.data.shops) || !('region' in d.data) || !d.data.card) npcDetailOk = false;
      if (!(d.data.card.badges || []).some((b) => b.label === '只读')) npcDetailOk = false;
      if (d.data.region && d.data.region.map_exists !== true) npcDetailOk = false;
      npcPageTotal += d.data.pages.length;
      const pageIds = new Set(d.data.pages.map((p) => String(p.original_page_id)));
      for (const p of d.data.pages) {
        if (p.say !== undefined && Array.isArray(p.buttons)) npcPageLinked++;
        for (const b of p.buttons || []) {
          npcButtonTotal++;
          const dest = b.destination_page;
          if (dest !== null && dest !== undefined && Number(dest) !== 0) {
            if (!b.destination_exists || !pageIds.has(String(dest))) npcButtonBroken++;
          }
        }
      }
      if (d.data.shops.length) npcShopNpc++;
      for (const sp of d.data.shops) {
        for (const it of sp.items || []) {
          npcShopItems++;
          if (it.item_exists === true && it.item_asset_id) npcShopLinked++;
        }
      }
    }
    ok('NPC 详情（5 个样本）字段完整且只读徽标/区域地图关联正确', npcDetailOk);
    ok('NPC 对话页 say/buttons 跳转链真实（无断链）', npcPageTotal > 0 && npcPageLinked === npcPageTotal && npcButtonBroken === 0,
      `pages=${npcPageTotal} linked=${npcPageLinked} buttons=${npcButtonTotal} broken=${npcButtonBroken}`);
    ok('NPC 商店页道具关联真实（5 样本无断链）', npcShopNpc > 0 && npcShopItems > 0 && npcShopLinked === npcShopItems,
      `shops=${npcShopNpc} items=${npcShopItems} linked=${npcShopLinked}`);
    const npc13 = await j('GET', `/api/domain/original-npcs/13${q}`);
    ok('NPC 13（武器店）含入口页/对话页/商店', npc13.data?.pages?.length >= 3 && npc13.data?.shops?.length >= 1
      && npc13.data.pages.some((p) => p.original_page_id === 5 && p.say), JSON.stringify({ pages: npc13.data?.pages?.map((p) => p.original_page_id), shops: npc13.data?.shops?.map((s) => s.page_id) }));
    const npcMiss = await j('GET', `/api/domain/original-npcs/999999${q}`);
    eq('NPC 不存在返回 404', npcMiss.status, 404);

    // 全量 NPC 详情跳转链与商店关联无断链（170 个）
    let allNpcOk = true;
    let allPages = 0;
    let allButtons = 0;
    let allShopItems = 0;
    for (let p = 1; p <= 2; p++) {
      const pg = await j('GET', `/api/domain/original-npcs${q}&limit=200&page=${p}`);
      for (const c of pg.data?.items || []) {
        const d = await j('GET', `/api/domain/original-npcs/${encodeURIComponent(c.biz_key)}${q}`);
        if (!d.success) { allNpcOk = false; continue; }
        const ids = new Set((d.data.pages || []).map((x) => String(x.original_page_id)));
        for (const page of d.data.pages || []) {
          allPages++;
          for (const b of page.buttons || []) {
            allButtons++;
            const dest = b.destination_page;
            if (dest !== null && dest !== undefined && Number(dest) !== 0 && (!b.destination_exists || !ids.has(String(dest)))) allNpcOk = false;
          }
        }
        for (const sp of d.data.shops || []) for (const it of sp.items || []) {
          allShopItems++;
          if (!it.item_exists || !it.item_asset_id) allNpcOk = false;
        }
        if (d.data.region && d.data.region.map_exists !== true) allNpcOk = false;
      }
    }
    ok('全量 170 NPC 详情关联无断链', allNpcOk, `pages=${allPages} buttons=${allButtons} shopItems=${allShopItems}`);
    eq('全量 170 NPC 详情商店道具覆盖 3132 行', allShopItems, 3132);

    // ── [X4] E-3 R 层地图列表与详情 ──
    console.log('\n[X4] E-3 /api/domain/original-maps 列表与详情');
    const mapList1 = await j('GET', `/api/domain/original-maps${q}&limit=200&page=1`);
    const mapList2 = await j('GET', `/api/domain/original-maps${q}&limit=200&page=2`);
    eq('地图列表 total=289', mapList1.data?.total, 289);
    eq('地图列表两页合计 289', (mapList1.data?.items?.length || 0) + (mapList2.data?.items?.length || 0), 289);
    const allMapCards = [...(mapList1.data?.items || []), ...(mapList2.data?.items || [])];
    ok('地图 Card 结构：uid=omap: / kind=original_map / badges 含只读',
      allMapCards.every((c) => c.uid === `omap:${c.biz_key}` && c.kind === 'original_map'
        && (c.badges || []).some((b) => b.label === '只读')
        && Array.isArray(c.stats) && c.stats.length >= 2 && c.stats.length <= 4));
    eq('地图 facets.regions=2131', mapList1.data.facets?.regions, 2131);
    eq('地图 facets.map_links=729', mapList1.data.facets?.map_links, 729);
    eq('地图 facets.safe_zones=13', mapList1.data.facets?.safe_zones, 13);
    const mapSearch = await j('GET', `/api/domain/original-maps${q}&q=${encodeURIComponent('比奇')}`);
    ok('地图搜索「比奇」有结果', mapSearch.data?.total > 0, String(mapSearch.data?.total));
    const mapPage2 = await j('GET', `/api/domain/original-maps${q}&limit=5&page=2`);
    eq('地图分页 limit=5 page=2 返回 5 条', mapPage2.data?.items?.length, 5);

    // 全量 289 张地图详情：区域/出口/入口/安全区关联 + 无断链
    let allMapOk = true;
    let regionTotal = 0;
    let exitTotal = 0;
    let incomingTotal = 0;
    let safeTotal = 0;
    let unresolvedIncoming = 0;
    for (const c of allMapCards) {
      const d = await j('GET', `/api/domain/original-maps/${encodeURIComponent(c.biz_key)}${q}`);
      if (!d.success || !d.data) { allMapOk = false; continue; }
      const mid = String(d.data.original_map_id);
      if (String(c.biz_key) !== mid) allMapOk = false;
      if (!(d.data.card?.badges || []).some((b) => b.label === '只读')) allMapOk = false;
      if (!['regions', 'exits', 'incoming', 'safe_zones'].every((k) => Array.isArray(d.data[k]))) allMapOk = false;
      for (const reg of d.data.regions) {
        regionTotal++;
        if (String(reg.map_id) !== mid) allMapOk = false;
      }
      for (const ex of d.data.exits) {
        exitTotal++;
        if (String(ex.source_map_id) !== mid) allMapOk = false;
        if (!ex.destination_exists) allMapOk = false;
      }
      for (const inc of d.data.incoming) {
        incomingTotal++;
        if (String(inc.destination_map_id) !== mid) allMapOk = false;
        if (!inc.destination_exists) allMapOk = false;
        if (!inc.source_exists) {
          unresolvedIncoming++;
          if (Number(inc.source_map_id) !== 0) allMapOk = false;
        }
      }
      for (const sz of d.data.safe_zones) {
        safeTotal++;
        if (String(sz.map_id) !== mid && String(sz.bind_map_id) !== mid) allMapOk = false;
        if (sz.map_exists !== true) allMapOk = false;
      }
    }
    ok('全量 289 地图详情结构/关联字段正确（只读徽标 + 无断链）', allMapOk);
    eq('全量地图区域总数 2131', regionTotal, 2131);
    eq('全量地图出口总数 715（14 条 source_map_id=0 未解析连接不归属任何地图）', exitTotal, 715);
    eq('全量地图入口总数 729', incomingTotal, 729);
    ok('来源地图未解析的 14 条连接被显式标注（source_map_id=0）', unresolvedIncoming === 14, String(unresolvedIncoming));
    eq('全量地图安全区总数 13', safeTotal, 13);

    const map1 = await j('GET', `/api/domain/original-maps/1${q}`);
    ok('地图 1（比奇县）详情含区域/出入口/安全区', map1.success === true && map1.data.data?.display_name === '比奇县'
      && map1.data.regions.length > 0 && Array.isArray(map1.data.exits) && Array.isArray(map1.data.incoming) && map1.data.safe_zones.length > 0,
      JSON.stringify({ regions: map1.data?.regions?.length, exits: map1.data?.exits?.length, incoming: map1.data?.incoming?.length, safe: map1.data?.safe_zones?.length }));
    const map630 = await j('GET', `/api/domain/original-maps/630${q}`);
    ok('地图 630 入口含 14 条 source_map_id=0 未解析连接且显式标注 source_exists=false',
      map630.success === true && map630.data.incoming.filter((x) => !x.source_exists).length === 14
      && map630.data.incoming.filter((x) => !x.source_exists).every((x) => Number(x.source_map_id) === 0));
    const mapMiss = await j('GET', `/api/domain/original-maps/999999${q}`);
    eq('地图不存在返回 404', mapMiss.status, 404);

    // ── [X5] E-4 只读页源码断言 ──
    console.log('\n[X5] E-4 只读浏览页源码断言');
    const npcVuePath = path.join(ROOT, 'web', 'src', 'views', 'OriginalNpcBoard.vue');
    const mapVuePath = path.join(ROOT, 'web', 'src', 'views', 'OriginalMapBoard.vue');
    ok('OriginalNpcBoard.vue 存在', fs.existsSync(npcVuePath));
    ok('OriginalMapBoard.vue 存在', fs.existsSync(mapVuePath));
    const npcVue = fs.existsSync(npcVuePath) ? fs.readFileSync(npcVuePath, 'utf8') : '';
    const mapVue = fs.existsSync(mapVuePath) ? fs.readFileSync(mapVuePath, 'utf8') : '';
    ok('NPC 只读页：调 /domain/original-npcs + 「只读」徽标 + 分页/搜索', npcVue.includes('/domain/original-npcs')
      && /只读/.test(npcVue) && npcVue.includes('CardGrid') && npcVue.includes('el-input') && npcVue.includes('DetailDialog'));
    ok('NPC 只读页：对话页 say/buttons 跳转链 + 商店页展示', npcVue.includes('p.say') && npcVue.includes('p.buttons')
      && npcVue.includes('jumpPage') && npcVue.includes('detail.shops') && npcVue.includes('item_exists'));
    ok('地图只读页：调 /domain/original-maps + 「只读」徽标 + 分页/搜索', mapVue.includes('/domain/original-maps')
      && /只读/.test(mapVue) && mapVue.includes('CardGrid') && mapVue.includes('el-input') && mapVue.includes('DetailDialog'));
    ok('地图只读页：regions/exits/incoming/safe_zones 展示', ['detail.regions', 'detail.exits', 'detail.incoming', 'detail.safe_zones']
      .every((k) => mapVue.includes(k)));
    const hasWriteControls = (src) => /<(el-button|el-link)[^>]*>[^<]*(保存|发布)/.test(src)
      || /save-and-publish|\/publish\b|\/assets\/[^'"]*|api\(\s*['"]\/assets/.test(src)
      || /ObjectEditor|SpawnRegionsEditor|DialogueEntriesEditor/.test(src);
    ok('NPC 只读页无保存/发布/编辑控件', !hasWriteControls(npcVue));
    ok('地图只读页无保存/发布/编辑控件', !hasWriteControls(mapVue));
    ok('NPC 只读页 header 含「只读」tag', /<el-tag[^>]*>只读<\/el-tag>/.test(npcVue));
    ok('地图只读页 header 含「只读」tag', /<el-tag[^>]*>只读<\/el-tag>/.test(mapVue));

    // ── [X6] E-5 交接文件 ──
    console.log('\n[X6] E-5 交接文件');
    const handoffPath = path.join(REPO, 'docs', '交接-P2-E到C.md');
    ok('docs/交接-P2-E到C.md 存在', fs.existsSync(handoffPath));
    const handoff = fs.existsSync(handoffPath) ? fs.readFileSync(handoffPath, 'utf8') : '';
    ok('交接包含 AB-PLAN-23 / run_all.mjs 断言清单 / 契约偏差', handoff.includes('AB-PLAN-23') && handoff.includes('run_all.mjs')
      && /断言/.test(handoff) && /契约|偏差|阻塞/.test(handoff));

    console.log(`\np2_original.test.mjs: 通过 ${pass} / 失败 ${fail}（端口 ${PORT}）`);
    process.exitCode = fail ? 1 : 0;
  } catch (e) {
    console.error('p2_original.test.mjs 异常:', e);
    process.exitCode = 1;
  } finally {
    if (server) { try { server.close(); } catch { /* noop */ } }
    try { if (closeDbFn && dbPid) closeDbFn(dbPid); } catch { /* noop */ }
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* noop */ }
  }
}

main();
