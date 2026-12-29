// tests/run_all.mjs — P0 全链路冒烟：健康检查 / 项目登记 / 导入 / 列表 / 详情 / 增删改 / 校验 / 概率表 / 配置 / 备份 / 导出 / 媒体
// 用法：node tests/run_all.mjs [--keep]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.TEST_PORT || 5299);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-test-'));
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';

// 测试隔离：临时项目目录 + 目录联接（junction）指向真实 resources/data 与 assets，
// 项目库落在临时目录里，不污染真实项目的 .asset-board。
const TMP_PROJECT = path.join(DATA_DIR, 'proj');
fs.mkdirSync(path.join(TMP_PROJECT, 'resources'), { recursive: true });
function linkDir(target, linkPath) {
  try { fs.symlinkSync(target, linkPath, process.platform === 'win32' ? 'junction' : 'dir'); return true; } catch { return false; }
}
const LINK_DATA = path.join(TMP_PROJECT, 'resources', 'data');
const LINK_ASSETS = path.join(TMP_PROJECT, 'assets');
linkDir(path.join(SOURCE_PROJECT, 'resources', 'data'), LINK_DATA);
linkDir(path.join(SOURCE_PROJECT, 'assets'), LINK_ASSETS);
const PROJECT_PATH = TMP_PROJECT;

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};

const j = async (method, p, body) => {
  const r = await fetch(BASE + p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  let data = null;
  try { data = await r.json(); } catch { data = { success: false, raw: await r.text().catch(() => '') }; }
  return { status: r.status, ...data };
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const srv = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(ROOT, 'server'),
    env: { ...process.env, PORT: String(PORT), ASSETBOARD_DATA_DIR: DATA_DIR },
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
    ok('health', health && health.success === true);
    if (!health) throw new Error('服务未启动：' + srvLog);

    // 项目登记（幂等）
    let ps = await j('GET', '/api/projects');
    let proj = (ps.data || []).find((p) => p.path === path.resolve(PROJECT_PATH));
    if (!proj) {
      const r = await j('POST', '/api/projects', { name: '我的传奇', path: PROJECT_PATH });
      ok('登记项目', r.success === true, JSON.stringify(r));
      proj = r.data;
    }
    ok('项目已登记', !!proj);
    const pid = proj.id;

    // 导入（首次）
    const imp = await j('POST', `/api/projects/${pid}/import`, {});
    ok('导入成功', imp.success === true && imp.data.errors.length === 0, JSON.stringify(imp).slice(0, 300));
    const stats = imp.data;
    const expected = { item: 297, card: 49, quest: 78, npc: 47, shop: 8, skill: 109, achievement: 287, map: 234, monster: 1, treasure: 17, divination: 2, spawn: 4 };
    const totalAssets = Object.values(expected).reduce((a, b) => a + b, 0);
    const gotTotal = await (async () => (await j('GET', '/api/assets')).data.total)();
    ok(`资产总数 ${totalAssets}`, gotTotal === totalAssets, `实际 ${gotTotal}`);
    for (const [k, n] of Object.entries(expected)) {
      const c = (await j('GET', `/api/categories/${k}`)).data;
      ok(`分类 ${k} = ${n}`, c && c.asset_count === n, `实际 ${c && c.asset_count}`);
    }
    ok('概率表 19 张', stats.probTables === 19, String(stats.probTables));
    ok('概率条目 195 条', stats.probEntries === 195, String(stats.probEntries));
    ok('配置项 >= 300', stats.configs >= 300, String(stats.configs));
    ok('素材索引 > 500', stats.media.total > 500, String(stats.media.total));

    // 再次导入幂等
    const imp2 = await j('POST', `/api/projects/${pid}/import`, {});
    ok('重复导入幂等（全部 unchanged）', imp2.data.assets.inserted === 0 && imp2.data.assets.updated === 0, JSON.stringify(imp2.data.assets));

    // 枚举来自真实数据（item_type 17 种）
    const itemCat = (await j('GET', '/api/categories/item')).data;
    const itemType = itemCat.schema.find((f) => f.key === 'item_type');
    ok('item_type 枚举 17 项且来自 distinct', itemType && itemType.type === 'enum' && itemType.options.length === 17 && itemType.options_source === 'distinct:item.item_type', JSON.stringify(itemType && itemType.options));

    // 列表分页语义
    const all = await j('GET', '/api/assets?category=item');
    ok('不传 page/limit 返回全部', all.data.paginated === false && all.data.items.length === 297, String(all.data.items.length));
    const pg = await j('GET', '/api/assets?category=item&page=1&limit=10');
    ok('分页返回 page/has_more/paginated', pg.data.paginated === true && pg.data.items.length === 10 && pg.data.has_more === true && pg.data.total === 297);
    const q = await j('GET', '/api/assets?q=' + encodeURIComponent('铁剑'));
    ok('模糊搜索命中', q.data.total >= 1, String(q.data.total));

    // 详情 / 引用
    const sword = (await j('GET', '/api/assets?category=item&q=iron_sword')).data.items[0];
    const detail = await j('GET', `/api/assets/${sword.id}`);
    ok('详情含 data 与 schema', detail.data.data && detail.data.data.item_id === 'iron_sword' && detail.data.schema.length > 10);
    const refs = await j('GET', `/api/assets/${sword.id}/refs`);
    ok('引用反查（掉落来源）', refs.data.prob.length >= 1, JSON.stringify(refs.data.prob).slice(0, 120));

    // 写入校验：未知字段拒绝
    const bad = await j('POST', '/api/assets', { category: 'item', data: { item_id: 'test_x', display_name: '测试', not_a_field: 1 } });
    ok('写入拒绝未知字段', bad.success === false && bad.errors.some((e) => e.field === 'not_a_field'), JSON.stringify(bad).slice(0, 200));
    // 写入校验：类型错误拒绝
    const bad2 = await j('POST', '/api/assets', { category: 'item', data: { item_id: 'test_y', display_name: '测试', price: 'abc' } });
    ok('写入拒绝类型错误', bad2.success === false && bad2.errors.some((e) => e.field === 'price'), JSON.stringify(bad2).slice(0, 200));
    // 正常创建 / 更新 / 删除
    const created = await j('POST', '/api/assets', { category: 'item', data: { item_id: 'test_item_001', display_name: '测试道具', item_type: 'potion', price: 1 } });
    ok('创建资产', created.success === true && created.data.biz_key === 'test_item_001', JSON.stringify(created).slice(0, 200));
    const upd = await j('PUT', `/api/assets/${created.data.id}`, { data: { item_id: 'test_item_001', display_name: '测试道具2', item_type: 'potion', price: 2 } });
    ok('更新资产', upd.success === true && JSON.parse(upd.data.data).price === 2);
    const del = await j('DELETE', `/api/assets/${created.data.id}`);
    ok('删除资产', del.success === true);

    // 校验中心
    const val = await j('GET', '/api/validate');
    ok('校验有汇总', val.data.summary.total > 0 && val.data.summary.by_code.dangling_ref >= 1, JSON.stringify(val.data.summary));
    ok('读路径不产生 schema_invalid', !val.data.summary.by_code.schema_invalid, JSON.stringify(val.data.summary.by_code));
    const gaps = await j('GET', '/api/validate/gaps');
    ok('缺口视图', gaps.data && typeof gaps.data.no_icon === 'number');

    // 概率表
    const tables = await j('GET', '/api/prob-tables');
    ok('概率表列表 19', tables.data.length === 19, String(tables.data.length));
    const boss = tables.data.find((t) => t.table_key === 'boss');
    const bossDetail = await j('GET', `/api/prob-tables/${boss.id}`);
    const groups = new Map();
    for (const e of bossDetail.data.entries) {
      const k = JSON.stringify(e.cond || {});
      groups.set(k, (groups.get(k) || 0) + e.probability);
    }
    const allOne = [...groups.values()].every((s) => Math.abs(s - 1) < 1e-3);
    ok(`概率按 cond 分组归一（${groups.size} 组，每组和为 1）`, groups.size >= 2 && allOne, JSON.stringify([...groups.entries()]));
    const byTarget = await j('GET', '/api/prob-tables/by-target?category=item&key=iron_sword');
    ok('反查掉落来源', byTarget.data.length >= 1);

    // 配置项
    const cfg = await j('GET', '/api/configs/' + encodeURIComponent('balance.hit.clamp_max'));
    ok('读取配置项', cfg.success === true && typeof cfg.data.value === 'number', JSON.stringify(cfg).slice(0, 200));
    const cfgBad = await j('PUT', '/api/configs/' + encodeURIComponent('balance.hit.clamp_max'), { value: 'abc' });
    ok('配置类型校验', cfgBad.success === false);
    const cfgPut = await j('PUT', '/api/configs/' + encodeURIComponent('balance.hit.clamp_max'), { value: cfg.data.value, note: 'test' });
    ok('写入配置项并记版本', cfgPut.success === true && cfgPut.data.version === cfg.data.version + 1);

    // 备份 / 导出
    const snap = await j('POST', '/api/backup', { reason: 'test' });
    ok('本地快照', snap.success === true && snap.data.name.endsWith('.db'), JSON.stringify(snap).slice(0, 200));
    const backups = await j('GET', '/api/backups');
    ok('快照列表', backups.data.length >= 1);
    const exp = await j('GET', '/api/backup/export');
    ok('JSON 导出', exp.success === true && exp.data.schema_version === 1 && exp.data.counts.asset === totalAssets + 0, JSON.stringify(exp.data.counts));
    const impJsonNoConfirm = await j('POST', '/api/backup/import-json', { payload: exp.data });
    ok('JSON 导入需 confirm', impJsonNoConfirm.success === false);

    // 媒体
    const media = await j('GET', '/api/media?kind=sprite_strip&group=enemy&limit=5&page=1');
    ok('素材索引：怪物序列帧', media.data.total > 300 && media.data.items.length === 5, String(media.data.total));
    const fileRes = await fetch(BASE + '/api/media/file?path=' + encodeURIComponent(media.data.items[0].path));
    ok('素材文件可读', fileRes.status === 200 && (fileRes.headers.get('content-type') || '').includes('image/png'));
    const traversal = await fetch(BASE + '/api/media/file?path=' + encodeURIComponent('../../etc/passwd'));
    ok('目录穿越被拒', traversal.status === 400);

    console.log(`\n通过 ${pass} / 失败 ${fail}`);
    if (fail > 0) process.exitCode = 1;
  } finally {
    srv.kill('SIGTERM');
    await sleep(300);
    // 先摘掉 junction，再删临时目录，避免误删真实素材
    for (const l of [LINK_DATA, LINK_ASSETS]) { try { fs.unlinkSync(l); } catch { try { fs.rmdirSync(l); } catch { /* noop */ } } }
    if (!process.argv.includes('--keep')) { try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* noop */ } }
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
