// tests/map_thumb.test.mjs — AB-PLAN-91 / BW-3（A197）：地图真缩略图前端渲染与缓存
// 覆盖：
//   [1] mapThumbCache 四态（命中 / 失效 / 淘汰 / IndexedDB 不可用内存降级）
//   [2] MapThumb.vue 纯函数（thumb-data 契约归一化、>4096 降采样、Canvas 尺寸、热点聚合与事件契约、缺数据占位）
//   [3] 真实后端 GET /api/domain/maps/:assetId/thumb-data 契约（端口 5225，临时项目 + 合成瓦片包）
//   [4] 组件源码接线与 SFC 静态编译（Canvas 真瓦片、缓存、热点 emit、显式占位）
// 用法：node asset-board/tests/map_thumb.test.mjs （端口 5225，可用 MAP_THUMB_PORT 覆盖）
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const WEB = path.join(ROOT, 'web', 'src');
const PORT = Number(process.env.MAP_THUMB_PORT || 5225);
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// 从 SFC 普通 <script> 块 import 纯函数（MapThumb.vue 普通 script 无相对 import）
async function importPlainSfc(relParts) {
  const src = fs.readFileSync(path.join(WEB, ...relParts), 'utf8');
  const m = src.match(/<script>([\s\S]*?)<\/script>/);
  if (!m) throw new Error(relParts.join('/') + ' 缺少普通 <script> 块');
  return import('data:text/javascript;charset=utf-8,' + encodeURIComponent(m[1]));
}

// ─── 模拟 IndexedDB（最小可用：open/onupgradeneeded/transaction/objectStore/get/put/delete/getAll/clear）───
function makeFakeIDB(opts = {}) {
  const dbs = new Map();
  function makeDb() {
    const stores = new Map();
    return {
      objectStoreNames: { contains: (n) => stores.has(n) },
      createObjectStore: (n) => { stores.set(n, new Map()); return {}; },
      transaction: (storeName) => {
        if (!stores.has(storeName)) stores.set(storeName, new Map());
        const storeMap = stores.get(storeName);
        const tx = { error: null, oncomplete: null, onerror: null, onabort: null };
        const finish = () => { if (typeof tx.oncomplete === 'function') tx.oncomplete(); };
        const store = {
          get: (key) => {
            const req = { result: undefined, error: null, onsuccess: null, onerror: null };
            queueMicrotask(() => {
              req.result = storeMap.has(key) ? storeMap.get(key) : undefined;
              if (req.onsuccess) req.onsuccess();
              finish();
            });
            return req;
          },
          put: (val) => {
            storeMap.set(val.source_hash, JSON.parse(JSON.stringify(val)));
            queueMicrotask(finish);
            return {};
          },
          delete: (key) => { storeMap.delete(key); queueMicrotask(finish); return {}; },
          getAll: () => {
            const req = { result: undefined, error: null, onsuccess: null, onerror: null };
            queueMicrotask(() => {
              req.result = [...storeMap.values()];
              if (req.onsuccess) req.onsuccess();
              finish();
            });
            return req;
          },
          clear: () => { storeMap.clear(); queueMicrotask(finish); return {}; },
        };
        tx.objectStore = () => store;
        return tx;
      },
      close: () => {},
      _stores: stores,
    };
  }
  return {
    open: (name) => {
      if (opts.throwOnOpen) throw new Error('IndexedDB 不可用（测试注入）');
      const req = { result: null, error: null, onupgradeneeded: null, onsuccess: null, onerror: null };
      const existing = dbs.get(name);
      const isNew = !existing;
      const db = existing || makeDb();
      if (isNew) dbs.set(name, db);
      queueMicrotask(() => {
        if (opts.failOpen) {
          req.error = new Error('open failed（测试注入）');
          if (req.onerror) req.onerror();
          return;
        }
        req.result = db;
        if (isNew && typeof req.onupgradeneeded === 'function') req.onupgradeneeded();
        if (typeof req.onsuccess === 'function') req.onsuccess();
      });
      return req;
    },
    _dbs: dbs,
  };
}

function makeCells(n, prefix = '') {
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push({ x: i % 100, y: Math.floor(i / 100), atlas: `/atlas/${prefix}a.png`, page: 0, sx: 0, sy: 0, sw: 16, sh: 16, library: '10', atlas_path: 'atlases/a.png' });
  }
  return out;
}

function writePack(projectDir, name, { width, height, tile_w, tile_h, cells }) {
  const dir = path.join(projectDir, 'assets', 'maps', name);
  fs.mkdirSync(path.join(dir, 'atlases'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'spec.json'), JSON.stringify({
    schema_version: 1, kind: 'map_pack', map_id: name, width, height, tile_w, tile_h,
  }));
  const frames = {
    10: {
      pages: ['atlases/a.png'],
      atlas: 'atlases/a.png',
      library: 'Tiles',
      frames: { 1: { page: 0, x: 0, y: 0, w: 32, h: 32 } },
    },
  };
  fs.writeFileSync(path.join(dir, 'frames.json.gz'), zlib.gzipSync(Buffer.from(JSON.stringify(frames))));
  fs.writeFileSync(path.join(dir, 'cells.json.gz'), zlib.gzipSync(Buffer.from(JSON.stringify({ background: [0, 0, 0], cells }))));
}

async function main() {
  // ═══════════════════════ [1] mapThumbCache 四态 ═══════════════════════
  console.log('\n[1] mapThumbCache（IndexedDB 按 source_hash 缓存 + 内存降级）');
  const cacheMod = await import(pathToFileURL(path.join(WEB, 'lib', 'mapThumbCache.js')).href);
  {
    const fake = makeFakeIDB();
    const cache = cacheMod.createThumbCache({ indexedDB: fake, maxEntries: 2, dbName: 'bw-test-db' });
    ok('缓存初始不降级（注入 IndexedDB 可用）', cache.isDegraded() === false);
    ok('缓存接口导出齐全', typeof cache.get === 'function' && typeof cache.put === 'function' && typeof cache.evictOld === 'function');
    ok('模块级便捷 API 导出 getCachedThumb/putCachedThumb/evictOld',
      typeof cacheMod.getCachedThumb === 'function' && typeof cacheMod.putCachedThumb === 'function' && typeof cacheMod.evictOld === 'function');

    const miss = await cache.get('hash_miss');
    ok('缓存未命中：未知 source_hash 返回 null', miss === null);

    const wroteA = await cache.put('hashA', { data_url: 'data:image/png;base64,AAA', width: 32, height: 16, downsampled: false, total_cells: 10 });
    ok('缓存写入：put 成功', wroteA === true);
    const hitA = await cache.get('hashA');
    ok('缓存命中：同 source_hash 取回 data_url 与元数据', !!hitA && hitA.data_url === 'data:image/png;base64,AAA' && hitA.width === 32 && hitA.height === 16 && hitA.total_cells === 10);
    ok('缓存命中来自 IndexedDB 存储（非仅内存镜像）', !!(fake._dbs.get('bw-test-db') && fake._dbs.get('bw-test-db')._stores.get('thumbs').get('hashA')));

    const missB = await cache.get('hashB');
    ok('失效：source_hash 变成新值后旧缓存不被新 hash 命中', missB === null);
    await cache.put('hashB', { data_url: 'data:image/png;base64,BBB', width: 32, height: 16 });
    const hitB = await cache.get('hashB');
    ok('失效后新 hash 写入可命中且内容为新图', !!hitB && hitB.data_url === 'data:image/png;base64,BBB');

    ok('拒绝空 hash / 无 data_url 的坏条目（不缓存）',
      (await cache.put('', { data_url: 'data:x' })) === false
      && (await cache.put('hashBad', { width: 1 })) === false
      && (await cache.get('hashBad')) === null);

    await cache.put('hashC', { data_url: 'data:image/png;base64,CCC' });
    const removed = await cache.evictOld(2);
    ok('淘汰：3 条缓存 evictOld(2) 移除最旧 1 条', removed === 1, `removed=${removed}`);
    ok('淘汰后 hashA 失效，hashB/hashC 仍命中',
      (await cache.get('hashA')) === null && !!(await cache.get('hashB')) && !!(await cache.get('hashC')));

    // 降级态 1：无 indexedDB
    const memCache = cacheMod.createThumbCache({ indexedDB: null, maxEntries: 1 });
    ok('降级：无 indexedDB 时 isDegraded=true', memCache.isDegraded() === true);
    await memCache.put('m1', { data_url: 'data:mem1' });
    await memCache.put('m2', { data_url: 'data:mem2' });
    ok('降级：内存 Map 可命中且不抛异常', (await memCache.get('m1')).data_url === 'data:mem1' && (await memCache.get('m2')).data_url === 'data:mem2');
    const memRemoved = await memCache.evictOld(1);
    ok('降级：evictOld(1) 内存淘汰最旧且最新保留',
      memRemoved === 1 && (await memCache.get('m1')) === null && !!(await memCache.get('m2')));

    // 降级态 2：open 抛错 / 失败 → 自动退内存
    const brokenCache = cacheMod.createThumbCache({ indexedDB: makeFakeIDB({ throwOnOpen: true }) });
    const wroteBroken = await brokenCache.put('bk1', { data_url: 'data:broken1' });
    ok('降级：IndexedDB open 抛错时自动退内存且 put 仍成功', wroteBroken === true && brokenCache.isDegraded() === true && !!((await brokenCache.get('bk1'))));
    const failOpenCache = cacheMod.createThumbCache({ indexedDB: makeFakeIDB({ failOpen: true }) });
    await failOpenCache.put('bk2', { data_url: 'data:broken2' });
    ok('降级：IndexedDB open onerror 时自动退内存', failOpenCache.isDegraded() === true && (await failOpenCache.get('bk2')).data_url === 'data:broken2');

    // 默认单例（Node 无 indexedDB → 内存降级）
    cacheMod.resetDefaultThumbCacheForTest();
    const defWrote = await cacheMod.putCachedThumb('node-hash-1', { data_url: 'data:node1' });
    const defHit = await cacheMod.getCachedThumb('node-hash-1');
    ok('默认单例：无 IndexedDB 环境自动内存降级且可用', defWrote === true && cacheMod.isThumbCacheDegraded() === true && defHit && defHit.data_url === 'data:node1');
  }

  // ═══════════════════════ [2] MapThumb 纯函数 ═══════════════════════
  console.log('\n[2] MapThumb 纯函数（契约 / 降采样 / 热点 / 占位）');
  const mt = await importPlainSfc(['components', 'MapThumb.vue']);
  {
    ok('降采样上限常量为 4096', mt.THUMB_MAX_CELLS === 4096);

    // 2.1 normalizeThumbData
    const validRaw = {
      asset_id: 'ast_1', source_hash: 'hash-abc', width: 200, height: 100, tile_w: 48, tile_h: 32,
      total_cells: 3, downsampled: false, missing: false, fallback_url: '/api/media/file?path=cover.png&project=p',
      cells: [
        { x: 1, y: 2, atlas: '/api/media/file?path=a.png&project=p', page: 0, sx: 0, sy: 0, sw: 96, sh: 64, library: '10', atlas_path: 'atlases/a.png' },
        { x: 3, y: 4, sx: 0, sy: 0, sw: 96, sh: 64 }, // 缺 atlas → 过滤
        { x: 5, y: 6, atlas: '/api/media/file?path=a.png&project=p', sx: 0, sy: 0, sw: 0, sh: 64 }, // sw=0 → 过滤
      ],
      atlas_urls: ['/api/media/file?path=a.png&project=p'],
    };
    const nd = mt.normalizeThumbData(validRaw);
    ok('normalizeThumbData：合法响应 ok=true，过滤无效 cell、保留 atlas_urls', nd.ok === true && nd.missing === false && nd.cells.length === 1 && nd.cells[0].x === 1 && nd.atlas_urls.length === 1 && nd.source_hash === 'hash-abc' && nd.width === 200 && nd.height === 100 && nd.tile_w === 48 && nd.tile_h === 32);
    ok('normalizeThumbData：仅从 cells 推导 atlas_urls（去重）', mt.normalizeThumbData({ ...validRaw, atlas_urls: [] }).atlas_urls.length === 1);
    const missResp = mt.normalizeThumbData({ asset_id: 'ast_2', missing: true, reason: 'no_cells', source_hash: '' });
    ok('normalizeThumbData：missing=true 保留显式 reason=no_cells', missResp.ok === false && missResp.missing === true && missResp.reason === 'no_cells' && missResp.cells.length === 0);
    ok('normalizeThumbData：空 cells → no_data（不借用 fallback_url）',
      mt.normalizeThumbData({ ...validRaw, cells: [], total_cells: 0 }).ok === false
      && mt.normalizeThumbData({ ...validRaw, cells: [], total_cells: 0 }).reason === 'no_data'
      && mt.normalizeThumbData({ ...validRaw, cells: [], total_cells: 0 }).fallback_url === validRaw.fallback_url);
    ok('normalizeThumbData：缺 width/height 或 source_hash → no_spec',
      mt.normalizeThumbData({ ...validRaw, width: 0 }).reason === 'no_spec'
      && mt.normalizeThumbData({ ...validRaw, source_hash: '' }).reason === 'no_spec');
    ok('normalizeThumbData：null/非法输入安全返回 no_spec', mt.normalizeThumbData(null).ok === false && mt.normalizeThumbData(undefined).missing === true);

    // 2.2 placeholderText
    ok('占位文案：no_spec 指明 spec.json', mt.placeholderText('no_spec').includes('spec.json'));
    ok('占位文案：no_cells 指明 cells.json.gz', mt.placeholderText('no_cells').includes('cells.json.gz'));
    ok('占位文案：no_frames 指明 frames.json.gz', mt.placeholderText('no_frames').includes('frames.json.gz'));
    ok('占位文案：no_data/未知原因非空且不借用他图', mt.placeholderText('no_data').length > 0 && mt.placeholderText('weird_reason').includes('weird_reason') && mt.placeholderText('').length > 0);

    // 2.3 降采样
    const cells4096 = makeCells(4096);
    const s4096 = mt.sampleCells(cells4096, 4096);
    ok('降采样：4096 单元格不降采样（step=1，全量 4096）', s4096.downsampled === false && s4096.step === 1 && s4096.sampled === 4096 && s4096.cells.length === 4096);
    const cells4097 = makeCells(4097);
    const s4097 = mt.sampleCells(cells4097, 4096);
    ok('降采样：4097 单元格触发降采样且 ≤4096', s4097.downsampled === true && s4097.step === 2 && s4097.sampled <= 4096 && s4097.cells.length === 2049);
    const cells5000 = makeCells(5000);
    const s5000 = mt.sampleCells(cells5000, 4096);
    ok('降采样：5000 单元格 → step=2、2500 单元格（确定性保序，首尾保留）', s5000.downsampled === true && s5000.step === 2 && s5000.sampled === 2500 && s5000.cells[0].x === cells5000[0].x && s5000.cells[s5000.cells.length - 1].x === cells5000[4998].x);
    ok('降采样：兼容 maxCells 参数（250 单元格 / maxCells=100 → ≤100）',
      (() => { const r = mt.sampleCells(makeCells(250), 100); return r.downsampled === true && r.step === 3 && r.sampled <= 100; })());
    const planBackend = mt.planThumbCells({ cells: makeCells(2500), total_cells: 5000, downsampled: true }, { maxCells: 4096 });
    ok('planThumbCells：保留后端 downsampled 标记与 total_cells', planBackend.downsampled === true && planBackend.backend_downsampled === true && planBackend.total_cells === 5000 && planBackend.sampled_cells === 2500);
    const planRaw = mt.planThumbCells({ cells: makeCells(5000), total_cells: 5000, downsampled: false }, { maxCells: 4096 });
    ok('planThumbCells：前端收到 5000 原始单元格也执行降采样', planRaw.downsampled === true && planRaw.backend_downsampled === false && planRaw.sampled_cells === 2500);

    // 2.4 computeCanvasSize
    const csz = mt.computeCanvasSize({ width: 200, height: 100, tile_w: 48, tile_h: 32 }, 256);
    ok('Canvas 尺寸：按瓦片宽高比（9600:3200=3:1 → 256×85）', csz.w === 256 && csz.h === 85, JSON.stringify(csz));
    const cszSq = mt.computeCanvasSize({ width: 100, height: 100 }, 256);
    ok('Canvas 尺寸：无 tile 尺寸时按网格宽高比（1:1 → 256×256）', cszSq.w === 256 && cszSq.h === 256);
    const cszTall = mt.computeCanvasSize({ width: 10, height: 200 }, 256);
    ok('Canvas 尺寸：极端窄高限制最大边 512', cszTall.h === 512 && cszTall.w <= 512 && cszTall.w > 0, JSON.stringify(cszTall));

    // 2.5 buildHotspots / hotspotEvent / hotspotCounts
    const mapData = {
      spawn_regions: [
        {
          region_id: 'town_core', region_description: '城镇中心', rects: [[0, 0, 100, 50]], is_safe: true,
          pool: [
            { kind: 'chicken', level_min: 10, level_max: 12, live_cap: 20 },
            { kind: 'pig', level_min: 10, level_max: 12, live_cap: 10 },
          ],
        },
        {
          region_id: 'boss_area', region_description: 'BOSS 区', rects: [[200, 200, 40, 40]], is_boss_region: true, total_cap: 1,
          pool: [{ kind: 'boss_dragon', level_min: 50, level_max: 60, live_cap: 1, is_boss: true }],
        },
      ],
      spawn_points: [{ grid_pos: [11, 22], kinds: [{ kind: 'chicken' }], level_min: 10, level_max: 12, max_alive: 5, is_boss: false, region_id: 'town_core' }],
      external_links: [{ grid: [50, 60], label: '前往洞穴', target_map: 'cave_1', target_spawn: 'from_town' }],
      entry_spawns: { from_cave: { grid: [51, 61], label: '洞穴回程' } },
      player_spawn_grid: [5, 6],
      boss_altar_grid: [220, 220],
      local_safe_rect: [0, 0, 20, 20],
    };
    const hs = mt.buildHotspots(mapData);
    const hc = mt.hotspotCounts(hs);
    ok('热点聚合：区域 2 / 怪种 3 / 出入口 1 / 入口 1 / 玩家 1 / BOSS 1 / 安全区 1',
      hc.region === 2 && hc.kind === 3 && hc.exit === 1 && hc.entry === 1 && hc.player === 1 && hc.boss === 1 && hc.safe === 1 && hc.total === hs.length, JSON.stringify(hc));
    const town = hs.find((h) => h.type === 'region' && h.id === 'town_core');
    ok('热点区域：锚点取 rects[0] 中心 (50,25)，带 rect/kinds/is_safe',
      !!town && town.x === 50 && town.y === 25 && eq(town.rect, [0, 0, 100, 50]) && eq(town.kinds, ['chicken', 'pig']) && town.is_safe === true && town.total_cap === 30);
    const chicken = hs.find((h) => h.type === 'kind' && h.id === 'chicken');
    ok('热点怪种：锚点优先真实 spawn_points.grid_pos (11,22)，合并区域池容量与等级',
      !!chicken && chicken.x === 11 && chicken.y === 22 && chicken.kind === 'chicken' && chicken.region_id === 'town_core' && chicken.total_cap === 20 && chicken.point_count === 1 && chicken.level_min === 10 && chicken.level_max === 12 && chicken.is_boss === false);
    const dragon = hs.find((h) => h.type === 'kind' && h.id === 'boss_dragon');
    ok('热点怪种：仅区域池的怪种锚点取区域中心 (220,220) 且标 BOSS',
      !!dragon && dragon.x === 220 && dragon.y === 220 && dragon.is_boss === true && dragon.total_cap === 1);
    const exit = hs.find((h) => h.type === 'exit');
    ok('热点出入口：带 grid 坐标、目标地图/入口与可读 label',
      !!exit && exit.x === 50 && exit.y === 60 && exit.target_map === 'cave_1' && exit.target_spawn === 'from_town' && exit.label.includes('前往洞穴') && exit.label.includes('cave_1'));
    const entry = hs.find((h) => h.type === 'entry');
    ok('热点入口点：来自 entry_spawns 对象并带 grid 坐标', !!entry && entry.x === 51 && entry.y === 61 && entry.label === '洞穴回程');

    const spMap = {
      spawn_points: [
        { grid_pos: [3, 3], is_boss: false, kinds: [{ kind: 'charge' }], level_min: 17, level_max: 18, max_alive: 2, region_id: 'lair' },
        { grid_pos: [4, 4], kinds: [{ kind: 'charge' }], max_alive: 3 },
      ],
    };
    const spHs = mt.buildHotspots(spMap);
    ok('热点兼容：旧 spawn_points-only 地图生成怪种热点（锚点 3,3，capacity 2+3=5）',
      spHs.length === 1 && spHs[0].type === 'kind' && spHs[0].id === 'charge' && spHs[0].x === 3 && spHs[0].y === 3 && spHs[0].total_cap === 5 && spHs[0].region_id === 'lair');
    ok('热点空数据：null/{} 返回空数组，不臆造热点', mt.buildHotspots(null).length === 0 && mt.buildHotspots({}).length === 0);
    ok('热点无坐标：无 rect/grid_pos 的区域被跳过，不造假坐标', mt.buildHotspots({ spawn_regions: [{ region_id: 'no_pos', pool: [{ kind: 'x' }] }] }).length === 0);
    ok('热点 extras：显式 exits / entry_spawns 可覆盖（供 MapDetailPanel 透传）',
      mt.hotspotCounts(mt.buildHotspots({}, { exits: [{ grid: [7, 8], label: '出口', target_map: 'm2' }], entry_spawns: [{ key: 'e1', grid: [9, 10], label: '入口' }] })).exit === 1
      && mt.hotspotCounts(mt.buildHotspots({}, { exits: [{ grid: [7, 8], label: '出口', target_map: 'm2' }] })).entry === 0);

    const ev = mt.hotspotEvent(exit, { assetId: 'ast_1', sourceHash: 'hashX' });
    ok('hotspot-click 契约：type/id/label/x/y/grid_x/grid_y/asset_id/source_hash/target_map 完整',
      ev.type === 'exit' && ev.id === 'exit_0' && ev.label.includes('前往洞穴') && ev.x === 50 && ev.y === 60 && ev.grid_x === 50 && ev.grid_y === 60 && ev.asset_id === 'ast_1' && ev.source_hash === 'hashX' && ev.target_map === 'cave_1');
    const evKind = mt.hotspotEvent(chicken, { assetId: 'ast_1', sourceHash: 'h' });
    ok('hotspot-click 契约：怪种事件带 kind/region_id', evKind.type === 'kind' && evKind.id === 'chicken' && evKind.kind === 'chicken' && evKind.region_id === 'town_core');
    const evRegion = mt.hotspotEvent(town, { assetId: 'ast_1' });
    ok('hotspot-click 契约：区域事件带 region_id/rect/is_boss/is_safe', evRegion.type === 'region' && evRegion.region_id === 'town_core' && eq(evRegion.rect, [0, 0, 100, 50]) && evRegion.is_safe === true);
  }

  // ═══════════════════════ [3] 真实 thumb-data HTTP 契约（5225） ═══════════════════════
  console.log(`\n[3] 真实 GET /api/domain/maps/:assetId/thumb-data 契约（端口 ${PORT}）`);
  const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'map-thumb-'));
  const TMP_PROJECT = path.join(DATA_DIR, 'proj');
  fs.mkdirSync(TMP_PROJECT, { recursive: true });
  writePack(TMP_PROJECT, 'pack_big', { width: 80, height: 60, tile_w: 48, tile_h: 32, cells: makeCells(5000).map((c, i) => ({ x: i % 80, y: Math.floor(i / 80) % 60, m: [10, 1] })) });
  writePack(TMP_PROJECT, 'pack_small', { width: 4, height: 4, tile_w: 32, tile_h: 32, cells: [{ x: 0, y: 0, m: [10, 1] }, { x: 1, y: 0, m: [10, 1] }, { x: 0, y: 1, m: [10, 1] }, { x: 1, y: 1, m: [10, 1] }] });

  const childEnv = {
    PATH: process.env.PATH || process.env.Path || '',
    SystemRoot: process.env.SystemRoot || process.env.SYSTEMROOT || '',
    TEMP: process.env.TEMP || os.tmpdir(),
    TMP: process.env.TMP || os.tmpdir(),
    COMSPEC: process.env.COMSPEC || '',
    PORT: String(PORT),
    ASSETBOARD_DATA_DIR: DATA_DIR,
    ASSETBOARD_SAVE_DIR: path.join(DATA_DIR, 'saves'),
  };
  const srv = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(ROOT, 'server'),
    env: childEnv,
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
      try { health = await j('GET', '/api/health'); if (health && health.success) break; } catch { await sleep(200); }
    }
    ok('临时服务 health（端口 5225）', !!(health && health.success), `log=${String(srvLog).slice(-300)}`);
    if (!health) throw new Error('服务未启动：' + srvLog);
    const pr = await j('POST', '/api/projects', { name: 'map-thumb-test', path: TMP_PROJECT });
    const pid = pr.data && pr.data.id;
    ok('注册临时项目成功', !!pid, JSON.stringify(pr).slice(0, 200));

    const dbPath = path.join(TMP_PROJECT, '.asset-board', 'asset-board.db');
    const db = new DatabaseSync(dbPath);
    const insertMapAsset = (id, bizKey, data) => {
      db.prepare(`INSERT INTO asset (id, project_id, category, biz_key, name, subtype, status, data, search_text, source_path, source_hash, source_kind, created_at)
                  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(id, pid, 'map', bizKey, bizKey, '', 'draft', JSON.stringify(data), '', '', '', 'live', new Date().toISOString());
    };
    insertMapAsset('ast_big', 'big_map', {
      title_text: '大图', map_pack_id: 'pack_big', grid_w: 80, grid_h: 60,
      spawn_regions: [{ region_id: 'r1', region_description: '区域 1', rects: [[0, 0, 80, 60]], pool: [{ kind: 'chicken', live_cap: 10, level_min: 1, level_max: 5 }] }],
      external_links: [{ grid: [10, 20], label: '出口', target_map: 'small_map' }],
    });
    insertMapAsset('ast_small', 'small_map', { title_text: '小图', map_pack_id: 'pack_small', grid_w: 4, grid_h: 4 });
    insertMapAsset('ast_missing_pack', 'missing_map', { title_text: '缺包图', map_pack_id: 'pack_not_exist' });
    insertMapAsset('ast_no_pack', 'nopack_map', { title_text: '无包字段' });
    db.close();

    const big = await j('GET', `/api/domain/maps/ast_big/thumb-data?project=${pid}`);
    const d = big.data || {};
    ok('thumb-data（大图）200 success=true 且 asset_id/biz_key 正确', big.status === 200 && big.success === true && d.asset_id === 'ast_big' && d.biz_key === 'big_map');
    ok('thumb-data 契约：source_hash 64 位 sha256、网格/瓦片尺寸来自 spec.json',
      typeof d.source_hash === 'string' && /^[0-9a-f]{64}$/.test(d.source_hash) && d.width === 80 && d.height === 60 && d.tile_w === 48 && d.tile_h === 32);
    ok('thumb-data 契约：5000 单元格后端已降采样（downsampled=true、cells≤4096、total_cells=5000）',
      d.total_cells === 5000 && d.downsampled === true && Array.isArray(d.cells) && d.cells.length === 2500 && d.cells.length <= 4096 && d.missing === false);
    ok('thumb-data 契约：cell 字段完整且 atlas 指向 /api/media/file',
      d.cells.length > 0 && ['x', 'y', 'atlas', 'sx', 'sy', 'sw', 'sh'].every((k) => k in d.cells[0]) && d.cells[0].atlas.includes('/api/media/file?path=') && d.cells[0].sw > 0 && d.cells[0].sh > 0);
    ok('thumb-data 契约：atlas_urls 去重数组且含 atlas 路径', Array.isArray(d.atlas_urls) && d.atlas_urls.length === 1 && d.atlas_urls[0].includes('pack_big') && d.atlas_urls[0].includes('atlases'));
    const bigNd = mt.normalizeThumbData(d);
    const bigPlan = mt.planThumbCells(bigNd, { maxCells: mt.THUMB_MAX_CELLS });
    const bigSize = mt.computeCanvasSize(bigNd, 256);
    ok('前端归一化真实响应：ok=true、downsampled=true、采样 2500/5000、Canvas 256×128（80×48 : 60×32 = 2:1）',
      bigNd.ok === true && bigPlan.downsampled === true && bigPlan.sampled_cells === 2500 && bigPlan.total_cells === 5000 && bigSize.w === 256 && bigSize.h === 128, JSON.stringify({ size: bigSize, sampled: bigPlan.sampled_cells }));

    const small = await j('GET', `/api/domain/maps/ast_small/thumb-data?project=${pid}`);
    const sd = small.data || {};
    ok('thumb-data（小图）：4 单元格不降采样', small.status === 200 && sd.missing === false && sd.downsampled === false && sd.total_cells === 4 && sd.cells.length === 4 && sd.source_hash !== d.source_hash);

    const noPack = await j('GET', `/api/domain/maps/ast_missing_pack/thumb-data?project=${pid}`);
    ok('thumb-data（瓦片包不存在）：missing=true / reason=no_spec / 不伪造 cells', noPack.status === 200 && noPack.data && noPack.data.missing === true && noPack.data.reason === 'no_spec' && !(noPack.data.cells && noPack.data.cells.length));
    const noPackNd = mt.normalizeThumbData(noPack.data);
    ok('缺数据占位：no_spec → normalize ok=false 且占位文案指明 spec.json', noPackNd.ok === false && mt.placeholderText(noPackNd.reason).includes('spec.json') && noPackNd.cells.length === 0);

    const fieldMissing = await j('GET', `/api/domain/maps/ast_no_pack/thumb-data?project=${pid}`);
    ok('thumb-data（无 map_pack_id 字段）：missing=true / reason=no_spec', fieldMissing.status === 200 && fieldMissing.data && fieldMissing.data.missing === true && fieldMissing.data.reason === 'no_spec');

    const notFound = await j('GET', `/api/domain/maps/ast_does_not_exist/thumb-data?project=${pid}`);
    ok('thumb-data（未知地图资产）：404 success=false（不返回假数据）', notFound.status === 404 && notFound.success === false);

    // 真实地图数据热点聚合（只读校验，不写库）：spawn_regions rects 中心 + 出口
    const realHotspots = mt.buildHotspots({ data: null });
    ok('热点聚合对空 mapData 安全（不臆造）', Array.isArray(realHotspots) && realHotspots.length === 0);
  } finally {
    srv.kill();
  }

  // ═══════════════════════ [4] 组件源码契约 + SFC 静态编译 ═══════════════════════
  console.log('\n[4] MapThumb.vue / mapThumbCache.js 源码接线与 SFC 编译');
  {
    const sfcSrc = fs.readFileSync(path.join(WEB, 'components', 'MapThumb.vue'), 'utf8');
    const templateSrc = (sfcSrc.match(/<template>([\s\S]*)<\/template>/) || [])[1] || '';
    const setupSrc = (sfcSrc.match(/<script setup>([\s\S]*?)<\/script>/) || [])[1] || '';
    const plainSrc = (sfcSrc.match(/<script>([\s\S]*?)<\/script>/) || [])[1] || '';
    const cacheSrc = fs.readFileSync(path.join(WEB, 'lib', 'mapThumbCache.js'), 'utf8');

    ok('组件：调用 GET /api/domain/maps/:assetId/thumb-data 接口', setupSrc.includes('/domain/maps/') && setupSrc.includes('/thumb-data') && setupSrc.includes('api('));
    ok('组件：Canvas 渲染真瓦片（canvas + 2d + drawImage + toDataURL）',
      templateSrc.includes('<canvas') && setupSrc.includes("getContext('2d')") && setupSrc.includes('drawImage') && setupSrc.includes("toDataURL('image/png')"));
    ok('组件：缓存接线（getCachedThumb / putCachedThumb / evictOld）',
      setupSrc.includes('getCachedThumb') && setupSrc.includes('putCachedThumb') && setupSrc.includes('evictOld') && setupSrc.includes("from '../lib/mapThumbCache.js'"));
    ok('组件：>4096 降采样接线（THUMB_MAX_CELLS / planThumbCells）',
      plainSrc.includes('THUMB_MAX_CELLS = 4096') && setupSrc.includes('planThumbCells') && setupSrc.includes('props.maxCells'));
    ok('组件：热点 emit 契约（defineEmits + emit hotspot-click + hotspotEvent）',
      setupSrc.includes("defineEmits(['hotspot-click'])") && setupSrc.includes("emit('hotspot-click'") && setupSrc.includes('hotspotEvent('));
    ok('组件：loading / error / 空数据显式占位（含重试）',
      templateSrc.includes('加载缩略图') && templateSrc.includes('缩略图加载失败') && templateSrc.includes('无缩略图数据') && templateSrc.includes('重试') && templateSrc.includes('placeholderReason'));
    ok('组件：不借用他图假缩略图（无 <img> / 模板不绑定 fallback_url）', !templateSrc.includes('<img') && !templateSrc.includes('fallback_url'));
    ok('组件：SVG 热点点击传给 onHotspotClick 并携带 type 类名', templateSrc.includes('@click.stop="onHotspotClick(h)"') && templateSrc.includes('mt-hot-'));
    ok('缓存模块：IndexedDB + 内存 Map 降级实现',
      cacheSrc.includes('createThumbCache') && cacheSrc.includes('indexedDB') && cacheSrc.includes('new Map()') && cacheSrc.includes('evictOld') && cacheSrc.includes('data_url'));

    // SFC 静态编译（@vue/compiler-sfc 可用时执行）
    const req = createRequire(path.join(ROOT, 'web', 'package.json'));
    let compiler = null;
    try { compiler = req('@vue/compiler-sfc'); } catch { compiler = null; }
    if (compiler) {
      const parsed = compiler.parse(sfcSrc, { filename: 'MapThumb.vue' });
      ok('SFC parse 无错误', parsed.errors.length === 0, JSON.stringify(parsed.errors).slice(0, 300));
      const { descriptor } = parsed;
      let scriptRes = null;
      let scriptErr = '';
      try { scriptRes = compiler.compileScript(descriptor, { id: 'map-thumb-test' }); } catch (e) { scriptErr = String(e && e.message || e); }
      ok('SFC compileScript 成功（普通 script + script setup）', !!scriptRes && !!scriptRes.content, scriptErr);
      if (scriptRes) {
        const tplRes = compiler.compileTemplate({
          source: descriptor.template.content,
          filename: 'MapThumb.vue',
          id: 'map-thumb-test',
          compilerOptions: { bindingMetadata: scriptRes.bindings },
        });
        ok('SFC compileTemplate 无错误', tplRes.errors.length === 0, JSON.stringify(tplRes.errors).slice(0, 300));
      }
    } else {
      ok('@vue/compiler-sfc 不可用，跳过 SFC 编译断言（源码契约已校验）', true);
    }
  }

  console.log(`\nmap_thumb.test.mjs: 通过 ${pass} / 失败 ${fail}（端口 ${PORT}）`);
  process.exitCode = fail ? 1 : 0;
}

main().catch((e) => {
  console.error('map_thumb.test.mjs 异常:', e);
  process.exitCode = 1;
});
