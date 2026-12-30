// tests/read_only_guard.test.mjs — 会话 CU（AB-PLAN-115 / AB-REQ-119 / A221 / AB-067）：CN-R6 只读分类服务端写拦截
// 覆盖：core/readOnlyGuard.js 从 publisher.js 既有 READONLY_BROWSE/READONLY_CATEGORIES 同源派生（11 项全集）、
// 与 /api/categories/health 及 /api/categories/:key/editor 的 read_only 口径一致；
// POST/PUT/DELETE/batch 对 11 个只读分类逐项拦截并返回 read_only_reason；批量混合部分拒绝；可写分类 CRUD、
// expected_hash/writeLock/幂等零回归。端口 5201，隔离临时项目，只读复制真实游戏仓资源，不写真实库、不重启 5280。
// 用法：node asset-board/tests/read_only_guard.test.mjs
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const PORT = Number(process.env.READ_ONLY_GUARD_PORT || 5201);
const BASE = `http://127.0.0.1:${PORT}`;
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

function portOccupied(port) {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(true));
    s.listen(port, '127.0.0.1', () => s.close(() => resolve(false)));
  });
}

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-cu-readonly-'));
const PROJECT_PATH = path.join(DATA_DIR, 'proj');
const SAVE_DIR = path.join(DATA_DIR, 'saves');
const LOCKS_DIR = path.join(DATA_DIR, 'locks');
fs.mkdirSync(SAVE_DIR, { recursive: true });
fs.mkdirSync(LOCKS_DIR, { recursive: true });
fs.mkdirSync(path.join(PROJECT_PATH, 'resources'), { recursive: true });
// 临时项目：只读复制真实数据夹具（不写真实游戏仓）
copyTree(path.join(SOURCE_PROJECT, 'resources', 'data'), path.join(PROJECT_PATH, 'resources', 'data'));

// 环境隔离必须在导入服务端模块之前完成
process.env.PORT = String(PORT);
process.env.HOST = '127.0.0.1';
process.env.ASSETBOARD_DATA_DIR = DATA_DIR;
process.env.ASSETBOARD_SAVE_DIR = SAVE_DIR;
process.env.ASSETBOARD_LOCKS_DIR = LOCKS_DIR;

const EXPECTED_READONLY = [
  'codex', 'codex_group', 'dungeon', 'equip_set', 'monster',
  'original_dialog_page', 'original_map', 'original_map_link', 'original_npc', 'original_safe_zone', 'teleport_profile',
];

const guard = await import('../server/src/core/readOnlyGuard.js');
const pub = await import('../server/src/core/publisher.js');
const wl = await import('../server/src/core/writeLock.js');

async function j(method, p, body, extraHeaders = {}) {
  const headers = { 'content-type': 'application/json', ...extraHeaders };
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(BASE + p, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
      let data = null;
      try { data = await r.json(); } catch { data = { success: false, raw: await r.text().catch(() => '') }; }
      return { status: r.status, ...data };
    } catch (e) {
      if (i === 2) throw e;
      await sleep(80);
    }
  }
}

function testPureGuard() {
  console.log('\n[CU-0] core/readOnlyGuard.js 纯函数与同源派生（不维护第二份清单）');
  const keys = guard.readOnlyCategoryKeys();
  ok('只读全集恰 11 项且为期望全集', keys.length === 11 && keys.join(',') === EXPECTED_READONLY.join(','), JSON.stringify(keys));
  const derived = [...new Set([...Object.keys(pub.READONLY_BROWSE), ...pub.READONLY_CATEGORIES])].sort();
  ok('readOnlyCategoryKeys() 与 publisher.js READONLY_BROWSE ∪ READONLY_CATEGORIES 完全同源', keys.join(',') === derived.join(','), `${keys.join(',')} vs ${derived.join(',')}`);
  let allReasonMatch = true;
  for (const k of EXPECTED_READONLY) {
    const expected = String(pub.READONLY_BROWSE[k] || (pub.READONLY_CATEGORIES.includes(k) ? guard.READONLY_CATEGORY_REASON : ''));
    const actual = guard.readOnlyReasonOf(k);
    if (!actual || actual !== expected || !guard.isReadOnlyCategory(k)) { allReasonMatch = false; break; }
  }
  ok('11 项逐项 readOnlyReasonOf 与 READONLY_BROWSE/READONLY_CATEGORIES 原因一致', allReasonMatch);

  let writableClean = true;
  for (const k of ['item', 'map', 'npc', 'quest', 'config', 'config_item', 'unknown_category', '', null, undefined]) {
    if (guard.readOnlyReasonOf(k) !== '' || guard.isReadOnlyCategory(k) !== false) { writableClean = false; break; }
  }
  ok('可写/未知/空分类返回空原因且非只读', writableClean, JSON.stringify(['item', 'unknown'].map((k) => guard.readOnlyReasonOf(k))));

  const rejRo = guard.readOnlyRejection('monster');
  ok('readOnlyRejection 返回 403 + read_only_reason + 可读中文提示', !!rejRo && rejRo.status === 403
    && rejRo.body.success === false && rejRo.body.code === 'read_only_category'
    && rejRo.body.read_only_reason === guard.readOnlyReasonOf('monster')
    && Array.isArray(rejRo.body.errors) && rejRo.body.errors[0].field === 'category'
    && rejRo.body.errors[0].read_only_reason === guard.readOnlyReasonOf('monster')
    && /只读/.test(rejRo.body.errors[0].message) && rejRo.body.errors[0].message.includes(guard.readOnlyReasonOf('monster')),
    JSON.stringify(rejRo).slice(0, 260));
  ok('readOnlyRejection 对可写分类返回 null（零行为变化）', guard.readOnlyRejection('item') === null && guard.readOnlyRejection('') === null);

  const skip = guard.readOnlySkippedItem({ id: 'a1', biz_key: 'bk1', category: 'codex' });
  ok('readOnlySkippedItem 携带 code / reason / read_only_reason', skip.id === 'a1' && skip.biz_key === 'bk1' && skip.code === 'read_only_category'
    && skip.read_only_reason === guard.readOnlyReasonOf('codex') && /只读分类禁止写入/.test(skip.reason), JSON.stringify(skip));
}

async function main() {
  if (await portOccupied(PORT)) {
    console.error(`端口 ${PORT} 已被占用，无法启动临时服务（排队/跳过，不绕过）`);
    process.exitCode = 1;
    return;
  }
  testPureGuard();

  const srv = await import('../server/src/index.js');
  let health = null;
  for (let i = 0; i < 60; i++) {
    try { health = await j('GET', '/api/health'); if (health.success) break; } catch { await sleep(200); }
  }
  ok('临时服务已启动（5201，进程内实例）', health && health.success === true, JSON.stringify(health));
  if (!health) throw new Error('服务未启动');

  try {
    const reg = await j('POST', '/api/projects', { name: 'cu-read-only-guard', path: PROJECT_PATH });
    const pid = reg.data && reg.data.id;
    ok('临时项目登记成功', reg.status === 200 && !!pid, JSON.stringify(reg).slice(0, 200));
    const q = `?project=${encodeURIComponent(pid)}`;

    console.log('\n[CU-1] 临时项目导入 + categories.js read_only 运行时同源核对');
    const imp = await j('POST', `/api/import${q}`, {});
    ok('POST /api/import 临时项目导入成功', imp.status === 200 && imp.success === true, JSON.stringify(imp).slice(0, 240));

    const catHealth = await j('GET', `/api/categories/health${q}`);
    const healthKeys = catHealth.data && catHealth.data.readonly_summary ? catHealth.data.readonly_summary.keys : [];
    ok('/api/categories/health readonly_summary.keys 与守卫全集 11 项一致', catHealth.status === 200 && catHealth.data.readonly_summary.total === 11
      && healthKeys.join(',') === guard.readOnlyCategoryKeys().join(','), JSON.stringify(healthKeys));
    let healthReasonsMatch = true;
    let editorReasonsMatch = true;
    for (const key of EXPECTED_READONLY) {
      const row = catHealth.data.categories.find((c) => c.key === key);
      if (!row || row.read_only !== true || row.read_only_reason !== guard.readOnlyReasonOf(key)) { healthReasonsMatch = false; break; }
      const ed = await j('GET', `/api/categories/${key}/editor${q}`);
      if (!ed.success || !ed.data || ed.data.read_only !== true || ed.data.read_only_reason !== guard.readOnlyReasonOf(key)) { editorReasonsMatch = false; break; }
    }
    ok('/api/categories/health 逐分类 read_only_reason 与守卫一致（categories.js 同源）', healthReasonsMatch);
    ok('/api/categories/:key/editor 逐分类 read_only/read_only_reason 与守卫一致', editorReasonsMatch);

    console.log('\n[CU-2] 11 个只读分类逐项拦截：POST / PUT / DELETE / batch（单只读）');
    const roAssets = {};
    for (const key of EXPECTED_READONLY) {
      const reason = guard.readOnlyReasonOf(key);
      const list = await j('GET', `/api/assets${q}&category=${key}&limit=1`);
      const totalBefore = list.data && typeof list.data.total === 'number' ? list.data.total : -1;
      const roAsset = list.data && list.data.items && list.data.items[0];
      ok(`[${key}] 存在可测只读资产且总数可读`, !!roAsset && totalBefore > 0, JSON.stringify({ total: totalBefore }).slice(0, 120));
      if (!roAsset) continue;
      roAssets[key] = roAsset;
      const detBefore = await j('GET', `/api/assets/${roAsset.id}${q}`);
      const dataBefore = JSON.stringify(detBefore.data.data);
      const updatedBefore = detBefore.data.updated_at || detBefore.data.created_at;

      const postRes = await j('POST', `/api/assets${q}`, { category: key, biz_key: `ro_guard_new_${key}`, data: {} });
      ok(`[${key}] POST 新建被 403 拒绝且 read_only_reason 与 publisher 一致`, postRes.status === 403 && postRes.success === false
        && postRes.code === 'read_only_category' && postRes.read_only_reason === reason
        && postRes.errors && postRes.errors[0].read_only_reason === reason && /只读/.test(postRes.errors[0].message),
        JSON.stringify(postRes).slice(0, 220));

      const putRes = await j('PUT', `/api/assets/${roAsset.id}${q}`, { data: { ...detBefore.data.data, __ro_probe__: true } });
      ok(`[${key}] PUT 草稿写被 403 拒绝且 read_only_reason 一致`, putRes.status === 403 && putRes.success === false
        && putRes.code === 'read_only_category' && putRes.read_only_reason === reason,
        JSON.stringify(putRes).slice(0, 220));

      const delRes = await j('DELETE', `/api/assets/${roAsset.id}${q}&force=1`, {});
      ok(`[${key}] DELETE（含 force=1）被 403 拒绝且 read_only_reason 一致`, delRes.status === 403 && delRes.success === false
        && delRes.code === 'read_only_category' && delRes.read_only_reason === reason,
        JSON.stringify(delRes).slice(0, 220));

      const batchRes = await j('POST', `/api/assets/batch${q}`, { ids: [roAsset.id], op: 'set', field: 'price', value: 12345 });
      ok(`[${key}] batch 单只读请求被 403 拒绝且返回 read_only_reason`, batchRes.status === 403 && batchRes.success === false
        && batchRes.code === 'read_only_category' && batchRes.read_only_reason === reason
        && Array.isArray(batchRes.rejected) && batchRes.rejected[0].id === roAsset.id
        && batchRes.rejected[0].read_only_reason === reason,
        JSON.stringify(batchRes).slice(0, 240));

      const detAfter = await j('GET', `/api/assets/${roAsset.id}${q}`);
      const totalAfter = (await j('GET', `/api/assets${q}&category=${key}&limit=1`)).data.total;
      ok(`[${key}] 四类写尝试后数据/版本/总数零改动`, detAfter.status === 200
        && JSON.stringify(detAfter.data.data) === dataBefore
        && (detAfter.data.updated_at || detAfter.data.created_at) === updatedBefore
        && totalAfter === totalBefore,
        JSON.stringify({ totalBefore, totalAfter, updatedBefore }).slice(0, 180));
    }
    ok('11 个只读分类全部完成逐项拦截', Object.keys(roAssets).length === 11, JSON.stringify(Object.keys(roAssets)));

    console.log('\n[CU-3] 批量多只读整体拒绝 + 混合批量部分拒绝');
    const roMonster = roAssets.monster;
    const roCodex = roAssets.codex;
    if (roMonster && roCodex) {
      const multiRo = await j('POST', `/api/assets/batch${q}`, { ids: [roMonster.id, roCodex.id], op: 'set', field: 'price', value: 1 });
      ok('批量多只读分类整体 403 拒绝并逐项给出 read_only_reason', multiRo.status === 403 && multiRo.code === 'read_only_category'
        && Array.isArray(multiRo.rejected) && multiRo.rejected.length === 2
        && multiRo.rejected.every((x) => x.code === 'read_only_category' && !!x.read_only_reason)
        && typeof multiRo.read_only_reason === 'string' && multiRo.read_only_reason.length > 0,
        JSON.stringify(multiRo).slice(0, 260));
    }

    const itemList = await j('GET', `/api/assets${q}&category=item&limit=1`);
    const item0 = itemList.data && itemList.data.items && itemList.data.items[0];
    ok('存在可写分类 item 资产', !!item0, JSON.stringify(itemList).slice(0, 160));
    let mixedItemId = null;
    if (item0 && roMonster) {
      const detItemBefore = await j('GET', `/api/assets/${item0.id}${q}`);
      const roBefore = await j('GET', `/api/assets/${roMonster.id}${q}`);
      const mixed = await j('POST', `/api/assets/batch${q}`, {
        ids: [item0.id, roMonster.id], op: 'set', field: 'price', value: 7777,
      });
      const detItemAfter = await j('GET', `/api/assets/${item0.id}${q}`);
      const roAfter = await j('GET', `/api/assets/${roMonster.id}${q}`);
      ok('混合批量（可写+只读）：可写成功 1、只读进入 skipped 并带 read_only_reason', mixed.status === 200 && mixed.success === true
        && mixed.data.updated === 1 && mixed.data.read_only_rejected === 1
        && mixed.data.skipped.length === 1
        && mixed.data.skipped[0].id === roMonster.id
        && mixed.data.skipped[0].code === 'read_only_category'
        && mixed.data.skipped[0].read_only_reason === guard.readOnlyReasonOf('monster')
        && /只读分类禁止写入/.test(String(mixed.data.skipped[0].reason))
        && mixed.data.preview.length === 1 && mixed.data.preview[0].id === item0.id,
        JSON.stringify(mixed).slice(0, 320));
      ok('混合批量后可写字段已更新、只读资产数据与版本未变', detItemAfter.data.data.price === 7777
        && JSON.stringify(roAfter.data.data) === JSON.stringify(roBefore.data.data)
        && (roAfter.data.updated_at || roAfter.data.created_at) === (roBefore.data.updated_at || roBefore.data.created_at),
        JSON.stringify({ price: detItemAfter.data.data.price }).slice(0, 120));
    }

    console.log('\n[CU-4] 可写分类 CRUD / expected_hash / writeLock / 幂等零回归');
    const newKey = `ro_guard_writable_${Date.now()}`;
    const postW = await j('POST', `/api/assets${q}`, {
      category: 'item', biz_key: newKey,
      data: { item_id: newKey, display_name: 'RO Guard 可写回归物品', price: 10 },
    });
    ok('可写分类 POST 新建仍成功 200', postW.status === 200 && postW.success === true && !!postW.data.id && postW.data.category === 'item', JSON.stringify(postW).slice(0, 240));
    mixedItemId = postW.data && postW.data.id;
    if (mixedItemId) {
      const detW0 = await j('GET', `/api/assets/${mixedItemId}${q}`);
      const baseUpdated = detW0.data.updated_at || detW0.data.created_at;
      const putW1 = await j('PUT', `/api/assets/${mixedItemId}${q}`, { data: { ...detW0.data.data, price: 20 } });
      ok('可写分类 PUT 无 expected_hash 正常保存 200', putW1.status === 200 && putW1.success === true && !!putW1.data.updated_at
        && putW1.data.updated_at > baseUpdated, JSON.stringify(putW1).slice(0, 200));
      const hash1 = putW1.data.updated_at;
      const stale = await j('PUT', `/api/assets/${mixedItemId}${q}`, { data: { ...detW0.data.data, price: 999 }, expected_hash: baseUpdated });
      const detW1 = await j('GET', `/api/assets/${mixedItemId}${q}`);
      ok('可写分类陈旧 expected_hash 仍 409 stale_write 且不覆盖', stale.status === 409 && stale.code === 'stale_write'
        && stale.errors[0].field === 'expected_hash' && detW1.data.data.price === 20 && detW1.data.updated_at === hash1,
        JSON.stringify(stale).slice(0, 220));

      const idemPut1 = await j('PUT', `/api/assets/${mixedItemId}${q}`, { data: { ...detW0.data.data, price: 30 } }, { 'Idempotency-Key': 'cu-ro-guard-idem-1' });
      const idemPut2 = await j('PUT', `/api/assets/${mixedItemId}${q}`, { data: { ...detW0.data.data, price: 30 } }, { 'Idempotency-Key': 'cu-ro-guard-idem-1' });
      const detW2 = await j('GET', `/api/assets/${mixedItemId}${q}`);
      ok('可写分类幂等键重放仍返回首次结果且不重复写', idemPut1.status === 200 && idemPut2.status === 200
        && idemPut2.data.updated_at === idemPut1.data.updated_at && detW2.data.data.price === 30,
        JSON.stringify({ s: [idemPut1.status, idemPut2.status], p: detW2.data.data.price }).slice(0, 200));
      const hash2 = detW2.data.updated_at;

      const hold = wl.acquireWriteLock(pid, `asset:${mixedItemId}`, { owner: 'cu-ro-guard-lock', ttlMs: 5000 });
      const lockedPut = await j('PUT', `/api/assets/${mixedItemId}${q}`, { data: { ...detW0.data.data, price: 40 }, expected_hash: hash2 });
      ok('可写分类写锁被占用时 PUT 仍 409 write_conflict（lock_key/owner 保留）', lockedPut.status === 409 && lockedPut.code === 'write_conflict'
        && lockedPut.lock_key === `${pid}|asset:${mixedItemId}` && lockedPut.lock && lockedPut.lock.owner === 'cu-ro-guard-lock',
        JSON.stringify(lockedPut).slice(0, 240));
      wl.releaseWriteLock(hold);
      const goodPut = await j('PUT', `/api/assets/${mixedItemId}${q}`, { data: { ...detW0.data.data, price: 50 }, expected_hash: hash2 });
      ok('释放写锁后携带当前 expected_hash 保存成功 200', goodPut.status === 200 && goodPut.success === true, JSON.stringify(goodPut).slice(0, 180));

      const batchW = await j('POST', `/api/assets/batch${q}`, { ids: [mixedItemId], op: 'set', field: 'price', value: 60 });
      ok('可写分类批量更新仍成功且无 read_only_rejected 字段（零行为变化）', batchW.status === 200 && batchW.data.updated === 1
        && batchW.data.skipped.length === 0 && !('read_only_rejected' in batchW.data), JSON.stringify(batchW.data).slice(0, 180));

      const delW = await j('DELETE', `/api/assets/${mixedItemId}${q}&force=1`, {});
      const gone = await j('GET', `/api/assets/${mixedItemId}${q}`);
      ok('可写分类 DELETE 仍成功且记录已删除', delW.status === 200 && delW.success === true && delW.data.deleted === mixedItemId && gone.status === 404,
        JSON.stringify({ del: delW.status, gone: gone.status }));
    }

    console.log('\n[CU-5] 边界零行为变化');
    const unknownPost = await j('POST', `/api/assets${q}`, { category: 'not_a_category', biz_key: 'x', data: {} });
    ok('未知分类 POST 仍 400 未知分类（旧语义保留）', unknownPost.status === 400 && unknownPost.errors && /未知分类/.test(unknownPost.errors[0].message), JSON.stringify(unknownPost).slice(0, 200));
    const missPut = await j('PUT', `/api/assets/ast_not_exists${q}`, { data: {} });
    const missDel = await j('DELETE', `/api/assets/ast_not_exists${q}`, {});
    ok('不存在资产 PUT/DELETE 仍 404', missPut.status === 404 && missDel.status === 404, JSON.stringify({ put: missPut.status, del: missDel.status }));
    const missBatch = await j('POST', `/api/assets/batch${q}`, { ids: ['ast_not_exists'], op: 'set', field: 'price', value: 1 });
    ok('批量仅不存在 id 仍 200 且 skipped 原因=不存在（旧语义保留）', missBatch.status === 200 && missBatch.data.updated === 0
      && missBatch.data.skipped.length === 1 && missBatch.data.skipped[0].reason === '不存在', JSON.stringify(missBatch.data).slice(0, 180));

    ok('进程内写锁无残留', wl.getWriteLockStats().active === 0 && wl.getActiveWriteLocks(pid).length === 0, JSON.stringify(wl.getWriteLockStats()));
    ok('真实 5280 未受影响（本测试仅用 5201）', PORT === 5201);
  } finally {
    try { srv.close(); } catch { /* noop */ }
    await sleep(150);
  }
}

main().then(() => {
  console.log(`\n通过 ${pass} / 失败 ${fail}`);
  process.exit(fail > 0 ? 1 : 0);
}).catch((e) => { console.error(e); process.exit(1); });
