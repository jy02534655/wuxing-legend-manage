// tests/p2_backend.test.mjs — P2 Y 段：R 层只读纳管 / 缩略图数据 / 全局搜索 / R 层领域视图（AB-PLAN-19）
// 用法：node asset-board/tests/p2_backend.test.mjs （端口 5296，独立临时 DATA_DIR + 临时项目）
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSON_SOURCE_MAP } from '../server/src/core/sourceIndex.js';
import { WRITABLE, READONLY_BROWSE } from '../server/src/core/publisher.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PORT = Number(process.env.P2_BACKEND_TEST_PORT || 5296);
const BASE = `http://127.0.0.1:${PORT}`;
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';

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

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'p2-backend-'));
  const TMP_PROJECT = path.join(DATA_DIR, 'proj');
  fs.mkdirSync(path.join(TMP_PROJECT, 'resources'), { recursive: true });
  copyTree(path.join(SOURCE_PROJECT, 'resources', 'data'), path.join(TMP_PROJECT, 'resources', 'data'));
  fs.symlinkSync(path.join(SOURCE_PROJECT, 'assets'), path.join(TMP_PROJECT, 'assets'), process.platform === 'win32' ? 'junction' : 'dir');
  fs.mkdirSync(path.join(TMP_PROJECT, 'scripts', 'core'), { recursive: true });
  fs.copyFileSync(path.join(SOURCE_PROJECT, 'scripts', 'core', 'g_original_monster_table.gd'), path.join(TMP_PROJECT, 'scripts', 'core', 'g_original_monster_table.gd'));

  const srv = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(ROOT, 'server'),
    env: { ...process.env, PORT: String(PORT), ASSETBOARD_DATA_DIR: DATA_DIR },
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
    ok('health', health && health.success === true);
    if (!health) throw new Error('服务未启动：' + srvLog);
    const pr = await j('POST', '/api/projects', { name: 'p2-backend-test', path: TMP_PROJECT });
    const pid = pr.data && pr.data.id;
    ok('项目已登记', !!pid);
    const q = `?project=${pid}`;

    console.log('\n[Y1] 归属登记 / 33 分类 / 幂等导入 / 只读发布拦截');
    const doc = fs.readFileSync(path.resolve(ROOT, '..', 'docs', '文件权威源归属.md'), 'utf8');
    ok('归属登记含 3 个 R 层源与格式指纹', doc.includes('original/npcs.json') && doc.includes('original/maps.json') && doc.includes('original/map_links.json') && doc.includes('SPACE(2)') && doc.includes('无 BOM') && doc.includes('2.7'));
    const imp = await j('POST', `/api/projects/${pid}/import`, {});
    ok('首次导入成功且无错误/无缺失分类', imp.success === true && imp.data.errors.length === 0 && (imp.data.missing_categories || []).length === 0, JSON.stringify(imp.data && imp.data.errors));
    const expectedCounts = { original_npc: 170, original_dialog_page: 1006, original_map: 289, original_map_link: 729, original_safe_zone: 13 };
    for (const [k, n] of Object.entries(expectedCounts)) {
      ok(`${k} 导入计数 ${n}`, imp.data.by_category[k] && imp.data.by_category[k].loaded === n, JSON.stringify(imp.data.by_category[k]));
      const c = await j('GET', `/api/categories/${k}${q}`);
      ok(`分类接口 ${k} = ${n}`, c.data && c.data.asset_count === n, `got ${c.data && c.data.asset_count}`);
    }
    const st = await j('GET', `/api/import/status${q}`);
    ok('分类总数 33', st.data && st.data.total_categories === 33, `got ${st.data && st.data.total_categories}`);
    const cats = await j('GET', `/api/categories${q}`);
    ok('category_def 行数 33', Array.isArray(cats.data) && cats.data.length === 33, String(cats.data && cats.data.length));
    const allAssets = await j('GET', `/api/assets${q}`);
    ok('资产总数 6519（4312 + 2207）', allAssets.data && allAssets.data.total === 6519, `got ${allAssets.data && allAssets.data.total}`);
    const imp2 = await j('POST', `/api/projects/${pid}/import`, {});
    ok('重复导入幂等 inserted=0/updated=0', imp2.data.categories.inserted === 0 && imp2.data.categories.updated === 0 && imp2.data.categories.unchanged > 0, JSON.stringify(imp2.data.categories));

    for (const k of Object.keys(expectedCounts)) {
      ok(`${k} 在 JSON_SOURCE_MAP 但不在 WRITABLE`, !!JSON_SOURCE_MAP[k] && !WRITABLE[k]);
      ok(`${k} READONLY_BROWSE 文案明确只读`, typeof READONLY_BROWSE[k] === 'string' && READONLY_BROWSE[k].includes('本期只读登记') && READONLY_BROWSE[k].includes('尚未开放发布写回'), READONLY_BROWSE[k]);
      const ed = await j('GET', `/api/categories/${k}/editor${q}`);
      ok(`${k} 编辑器 read_only=true`, ed.data && ed.data.read_only === true && String(ed.data.read_only_reason).includes('只读登记'), JSON.stringify(ed.data && { ro: ed.data.read_only, rs: ed.data.read_only_reason }));
      const list = await j('GET', `/api/assets${q}&category=${k}&limit=1`);
      const aid = list.data.items[0] && list.data.items[0].id;
      const diff = await j('POST', `/api/publish/diff${q}`, { asset_ids: [aid], include_prob: false, include_config: false });
      ok(`${k} 发布 diff blocked 且带原因`, diff.success === true && diff.data.blocked.length === 1 && diff.data.blocked[0].reason.includes('尚未开放发布写回'), JSON.stringify(diff.data.blocked).slice(0, 200));
    }

    console.log('\n[Y2] 地图真缩略图 thumb-data');
    const th = await j('GET', `/api/domain/maps/bicheng_town/thumb-data${q}`);
    const td = th.data || {};
    ok('真实地图 thumb-data 200 且非 missing', th.status === 200 && td.missing === false && Array.isArray(td.cells), JSON.stringify({ s: th.status, m: td.missing, r: td.reason }));
    ok('thumb-data 尺寸/瓦片字段齐全', td.width > 0 && td.height > 0 && td.tile_w > 0 && td.tile_h > 0 && td.grid_w > 0 && td.grid_h > 0, JSON.stringify({ w: td.width, h: td.height, tw: td.tile_w, th: td.tile_h }));
    ok('thumb-data cells 非空且 ≤4096（降采样标记正确）', td.cells.length > 0 && td.cells.length <= 4096 && (td.total_cells > 4096 ? td.downsampled === true : td.downsampled === false), JSON.stringify({ len: td.cells.length, total: td.total_cells, ds: td.downsampled }));
    ok('thumb-data cells 字段完整', td.cells.every((c) => Number.isFinite(c.x) && Number.isFinite(c.y) && typeof c.atlas === 'string' && Number.isFinite(c.page) && Number.isFinite(c.sx) && Number.isFinite(c.sy) && Number.isFinite(c.sw) && Number.isFinite(c.sh)));
    ok('thumb-data atlas_urls 非空且覆盖 cells.atlas', Array.isArray(td.atlas_urls) && td.atlas_urls.length > 0 && td.cells.every((c) => td.atlas_urls.includes(c.atlas)));
    ok('thumb-data source_hash 为 64 位 sha256 且 too_large=false', /^[0-9a-f]{64}$/.test(td.source_hash || '') && td.too_large === false, td.source_hash);
    ok('thumb-data fallback_url 字段存在', typeof td.fallback_url === 'string');
    // 资产 id 方式
    const bcDet = await j('GET', `/api/domain/maps/bicheng_town${q}`);
    const bcAsset = bcDet.data && { id: bcDet.data.asset_id, biz_key: bcDet.data.biz_key };
    const thById = await j('GET', `/api/domain/maps/${bcAsset && bcAsset.id}/thumb-data${q}`);
    ok('thumb-data 支持资产 id 查询', thById.status === 200 && thById.data.biz_key === 'bicheng_town' && thById.data.source_hash === td.source_hash, JSON.stringify({ s: thById.status, biz: thById.data && thById.data.biz_key, id: bcAsset, err: thById.errors || thById.message }));
    // 缺文件回退
    const thMiss = await j('GET', `/api/domain/maps/boss_lair/thumb-data${q}`);
    ok('缺 cells 地图返回 missing + reason + fallback_url', thMiss.status === 200 && thMiss.data.missing === true && thMiss.data.reason === 'no_spec' && 'fallback_url' in thMiss.data, JSON.stringify(thMiss.data));
    const th404 = await j('GET', `/api/domain/maps/no_such_map_x/thumb-data${q}`);
    ok('不存在地图返回 404', th404.status === 404 && th404.success === false);

    console.log('\n[Y3] 全局搜索 /api/search');
    const searchTerms = [['木剑', (it) => it.some((x) => x.kind === 'item' && /木剑/.test(x.title))], ['比奇', (it) => it.some((x) => /比奇/.test(x.title))], ['药店', (it) => it.some((x) => /药店/.test(x.title))]];
    for (const [term, pred] of searchTerms) {
      const s = await j('GET', `/api/search${q}&q=${encodeURIComponent(term)}`);
      const d = s.data || {};
      ok(`搜索「${term}」有结果`, s.status === 200 && s.success === true && d.total > 0 && Array.isArray(d.items) && d.items.length > 0, JSON.stringify({ t: d.total, n: d.items && d.items.length }));
      ok(`搜索「${term}」结果字段 Card 兼容`, (d.items || []).every((it) => ['uid', 'kind', 'title', 'subtitle', 'source', 'asset_id', 'image', 'category', 'snippet'].every((k) => k in it) && ['item', 'monster', 'set', 'map', 'quest', 'npc', 'asset'].includes(it.kind) && it.image && typeof it.image.missing === 'boolean'));
      ok(`搜索「${term}」命中标题`, pred(d.items || []), JSON.stringify((d.items || []).slice(0, 5).map((x) => x.title)));
    }
    const sq = await j('GET', `/api/search${q}&q=${encodeURIComponent('木剑')}&kind=item`);
    ok('kind=item 过滤生效', sq.data.items.length > 0 && sq.data.items.every((x) => x.kind === 'item'));
    const sShort = await j('GET', `/api/search${q}&q=${encodeURIComponent('木')}`);
    ok('q<2 返回 400', sShort.status === 400 && sShort.success === false);
    const sLimit = await j('GET', `/api/search${q}&q=${encodeURIComponent('比奇')}&limit=1000`);
    ok('limit 上限 100', sLimit.status === 200 && sLimit.data.items.length <= 100 && sLimit.data.items.length === Math.min(100, sLimit.data.total));
    const sInj = await j('GET', `/api/search${q}&q=${encodeURIComponent("%_' OR 1=1 --")}`);
    ok('特殊字符不导致 SQL 错误或注入', sInj.status === 200 && sInj.success === true && Array.isArray(sInj.data.items), JSON.stringify(sInj).slice(0, 160));

    console.log('\n[Y4] R 层领域只读视图（NPC / 地图）');
    const npcs = await j('GET', `/api/domain/original-npcs${q}&limit=200`);
    ok('NPC 列表 170 条且带「只读」徽标', npcs.status === 200 && npcs.data.total === 170 && npcs.data.items.length === 170 && npcs.data.items.every((c) => c.uid.startsWith('onpc:') && c.kind === 'original_npc' && (c.badges || []).some((b) => b.label === '只读')), JSON.stringify({ t: npcs.data.total, n: npcs.data.items.length }));
    ok('NPC 列表分页/facets 字段完整', typeof npcs.data.page === 'number' && typeof npcs.data.limit === 'number' && npcs.data.facets && Array.isArray(npcs.data.facets.groups));
    const npcsPg = await j('GET', `/api/domain/original-npcs${q}&limit=50&page=2`);
    ok('NPC 分页 page=2 limit=50', npcsPg.data.items.length === 50 && npcsPg.data.page === 2 && npcsPg.data.total === 170);
    const npcQ = await j('GET', `/api/domain/original-npcs${q}&q=${encodeURIComponent('药店')}`);
    ok('NPC 搜索「药店」有结果', npcQ.data.total > 0 && npcQ.data.items.every((c) => (c.badges || []).some((b) => b.label === '只读')));
    const npcDet = await j('GET', `/api/domain/original-npcs/13${q}`);
    const nd = npcDet.data || {};
    ok('NPC 详情 13：卡/数据/区域/只读徽标', npcDet.status === 200 && nd.original_npc_id === 13 && nd.card && nd.card.badges.some((b) => b.label === '只读') && nd.data && nd.region && nd.region.description === '武器店');
    ok('NPC 详情 pages 按跳转链整理且字段完整', Array.isArray(nd.pages) && nd.pages.length >= 2 && nd.pages.some((p) => p.original_page_id === 5) && nd.pages.some((p) => p.original_page_id === 6) && nd.pages.every((p) => 'name' in p && 'say' in p && Array.isArray(p.buttons) && 'dialog_type' in p), JSON.stringify((nd.pages || []).map((p) => p.original_page_id)));
    ok('NPC 详情 shops 关联真实（page 6 含木剑）', Array.isArray(nd.shops) && nd.shops.length >= 1 && nd.shops.some((s) => s.page_id === 6 && s.items.some((it) => it.display_name === '木剑')));
    const npc404 = await j('GET', `/api/domain/original-npcs/999999${q}`);
    ok('NPC 不存在返回 404', npc404.status === 404 && npc404.success === false);

    const mapsList = await j('GET', `/api/domain/original-maps${q}&limit=200`);
    ok('原版地图列表 289 条且带「只读」徽标', mapsList.status === 200 && mapsList.data.total === 289 && mapsList.data.items.length === 200 && mapsList.data.items.every((c) => c.uid.startsWith('omap:') && c.kind === 'original_map' && (c.badges || []).some((b) => b.label === '只读')), JSON.stringify({ t: mapsList.data.total, n: mapsList.data.items.length }));
    const mapQ = await j('GET', `/api/domain/original-maps${q}&q=${encodeURIComponent('比奇')}`);
    ok('原版地图搜索「比奇」有结果', mapQ.data.total > 0);
    const mapDet = await j('GET', `/api/domain/original-maps/1${q}`);
    const md = mapDet.data || {};
    ok('地图详情 1：卡/区域/出入口/安全区/只读', mapDet.status === 200 && md.original_map_id === 1 && md.card && md.card.badges.some((b) => b.label === '只读') && Array.isArray(md.regions) && md.regions.length > 0 && Array.isArray(md.exits) && Array.isArray(md.incoming) && Array.isArray(md.safe_zones));
    ok('地图详情 regions 真实（均 map_id=1）', md.regions.every((r) => String(r.map_id) === '1') && md.regions.every((r) => r.original_region_id !== undefined && 'description' in r));
    ok('地图详情 exits/incoming/safe_zones 关联真实', md.exits.length > 0 && md.exits.every((m) => String(m.source_map_id) === '1') && md.incoming.every((m) => String(m.destination_map_id) === '1') && md.safe_zones.length >= 1, JSON.stringify({ e: md.exits.length, i: md.incoming.length, s: md.safe_zones.length }));
    const exitTo2 = md.exits.find((m) => String(m.destination_map_id) === '2');
    if (exitTo2) {
      const mapDet2 = await j('GET', `/api/domain/original-maps/2${q}`);
      ok('出入口双向关联一致（1→2 出现在 2.incoming）', mapDet2.status === 200 && mapDet2.data.incoming.some((m) => String(m.original_movement_id) === String(exitTo2.original_movement_id)), JSON.stringify(exitTo2));
    } else {
      ok('出入口双向关联一致（存在 1→2 出口）', false, '未找到 destination_map_id=2 的出口');
    }
    const map404 = await j('GET', `/api/domain/original-maps/999999${q}`);
    ok('原版地图不存在返回 404', map404.status === 404 && map404.success === false);
  } catch (e) {
    fail++;
    console.error('p2_backend.test.mjs 异常:', e, srvLog.slice(-2000));
  } finally {
    srv.kill();
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* noop */ }
  }
  console.log(`\np2_backend.test.mjs: 通过 ${pass} / 失败 ${fail}（端口 ${PORT}）`);
  process.exitCode = fail ? 1 : 0;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) main();
