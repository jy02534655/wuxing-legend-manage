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

// 测试隔离：临时项目目录；resources/data 复制一份（发布回写只改副本），assets 用目录联接（只读）。
// 项目库落在临时目录里，不污染真实项目的 .asset-board。
const TMP_PROJECT = path.join(DATA_DIR, 'proj');
fs.mkdirSync(path.join(TMP_PROJECT, 'resources'), { recursive: true });
function linkDir(target, linkPath) {
  try { fs.symlinkSync(target, linkPath, process.platform === 'win32' ? 'junction' : 'dir'); return true; } catch { return false; }
}
const LINK_DATA = path.join(TMP_PROJECT, 'resources', 'data');
const LINK_ASSETS = path.join(TMP_PROJECT, 'assets');
fs.cpSync(path.join(SOURCE_PROJECT, 'resources', 'data'), LINK_DATA, { recursive: true });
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

    // ───────── P1：A 语义映射 / B 专用编辑器 / C 发布回写 / D 批量与筛选 / E 引用影响 / F 预览联动 ─────────
    const itemEditor = (await j('GET', '/api/categories/item/editor')).data;
    const flat = (m) => m.groups.flatMap((g) => g.fields);
    const labelOfKey = (m, k) => (flat(m).find((f) => f.key === k) || {}).label;
    ok('A 物品编辑器：中文标签（攻击下限/攻击上限/需要等级/外观代码）',
      labelOfKey(itemEditor, 'min_dc') === '攻击下限' && labelOfKey(itemEditor, 'max_dc') === '攻击上限' && labelOfKey(itemEditor, 'required_amount') === '需要等级 / 数量' && labelOfKey(itemEditor, 'weapon_shape') === '外观代码（武器）',
      JSON.stringify([labelOfKey(itemEditor, 'min_dc'), labelOfKey(itemEditor, 'max_dc'), labelOfKey(itemEditor, 'required_amount'), labelOfKey(itemEditor, 'weapon_shape')]));
    const monEditor = (await j('GET', '/api/categories/monster/editor')).data;
    ok('A 怪物编辑器：HP/Exp/DC/Race 标签 + 未映射字段显式列出',
      labelOfKey(monEditor, 'max_health') === '生命上限' && labelOfKey(monEditor, 'exp_reward') === '经验' && labelOfKey(monEditor, 'element') === '种族 / 元素' && monEditor.unmapped.some((u) => u.mir3 === 'Lvl'),
      JSON.stringify([labelOfKey(monEditor, 'max_health'), labelOfKey(monEditor, 'exp_reward'), labelOfKey(monEditor, 'element')]));
    ok('A 编辑器字段带分组与成对关系', flat(itemEditor).find((f) => f.key === 'min_dc').pair === 'max_dc' && itemEditor.groups.map((g) => g.name).includes('战斗'));

    ok('A 物品编辑器：required_amount 只出现一次且不丢字段',
      flat(itemEditor).filter((f) => f.key === 'required_amount').length === 1 && flat(itemEditor).some((f) => f.key === 'learn_level'));
    ok('A 物品编辑器：常改组含 基础/需求/战斗', ['基础', '需求', '战斗'].every((g) => itemEditor.quick.includes(g)));
    const mapEditor = (await j('GET', '/api/categories/map/editor')).data;
    ok('A 地图编辑器：基础组为常改组', !!mapEditor && mapEditor.mapped === true && mapEditor.quick.includes('基础') && mapEditor.groups.some((g) => g.name === '基础'), JSON.stringify(mapEditor && mapEditor.quick));
    const npcEditor = (await j('GET', '/api/categories/npc/editor')).data;
    ok('A 通用编辑器：无专用映射的分类按 schema label/group 分组',
      !!npcEditor && npcEditor.mapped === false && npcEditor.groups.length > 1 && flat(npcEditor).every((f) => !!f.label) && flat(npcEditor).some((f) => f.key === 'dialog_lines'),
      JSON.stringify(npcEditor && npcEditor.groups.map((g) => g.name)));

    const swordDetail = (await j('GET', `/api/assets/${sword.id}`)).data;
    ok('B 详情内嵌素材预览（图标）', swordDetail.preview && swordDetail.preview.kind === 'icon' && swordDetail.preview.path.endsWith('iron_sword.png'), JSON.stringify(swordDetail.preview));
    ok('B 详情返回编辑器模型', !!swordDetail.editor && swordDetail.editor.groups.length > 0);
    const nameDup = await j('GET', `/api/assets/check-name?category=item&name=${encodeURIComponent('铁剑')}&exclude_id=${sword.id}`);
    ok('B 名称查重接口', nameDup.data && nameDup.data.exists === false);
    const nameHit = await j('GET', `/api/assets/check-name?category=item&name=${encodeURIComponent('铁剑')}`);
    ok('B 名称查重命中', nameHit.data && nameHit.data.exists === true);

    // C：改值 → diff → 发布 → 文件变化 → 备份存在 → 回滚恢复
    const itemsFile = path.join(PROJECT_PATH, 'resources', 'data', 'items', 'items.json');
    const beforeText = fs.readFileSync(itemsFile, 'utf8');
    const swordData = JSON.parse(JSON.stringify(swordDetail.data));
    swordData.min_dc = (swordData.min_dc ?? 0) + 5;
    const updSword = await j('PUT', `/api/assets/${sword.id}`, { data: swordData });
    ok('C 修改后保存为草稿', updSword.success === true);
    const diff1 = await j('POST', '/api/publish/diff', { asset_ids: [sword.id] });
    const chg = diff1.data.files[0] && diff1.data.files[0].changes[0].changes;
    ok('C diff 显示字段级变化（攻击下限 旧→新）', diff1.data.total_changes === 1 && chg[0].field === 'min_dc' && chg[0].label === '攻击下限' && chg[0].new === swordData.min_dc, JSON.stringify(diff1.data).slice(0, 300));
    const pub = await j('POST', '/api/publish', { asset_ids: [sword.id] });
    ok('C 发布成功', pub.success === true && !!pub.data.job_id && pub.data.stats.changes === 1, JSON.stringify(pub).slice(0, 200));
    const afterText = fs.readFileSync(itemsFile, 'utf8');
    const afterEntry = JSON.parse(afterText).entries.find((e) => e.item_id === 'iron_sword');
    ok('C 源文件内容确实改变', afterEntry.min_dc === swordData.min_dc && afterText !== beforeText);
    ok('C 备份目录存在发布前副本', fs.existsSync(path.join(PROJECT_PATH, pub.data.backup_dir, 'manifest.json')) && fs.readdirSync(path.join(PROJECT_PATH, pub.data.backup_dir)).some((f) => f.endsWith('.bak')));
    const diff2 = await j('POST', '/api/publish/diff', { asset_ids: [sword.id] });
    ok('C 发布后 diff 清空', diff2.data.total_changes === 0);
    const rb = await j('POST', `/api/publish/${pub.data.job_id}/rollback`, {});
    ok('C 回滚成功', rb.success === true && rb.data.restored.length === 1, JSON.stringify(rb).slice(0, 200));
    const restored = JSON.parse(fs.readFileSync(itemsFile, 'utf8')).entries.find((e) => e.item_id === 'iron_sword');
    ok('C 回滚后恢复原值', restored.min_dc === swordDetail.data.min_dc, `${restored.min_dc} vs ${swordDetail.data.min_dc}`);
    const jobs = await j('GET', '/api/publish/jobs');
    ok('C 发布记录含 rolled_back', jobs.data.some((x) => x.id === pub.data.job_id && x.status === 'rolled_back'));

    // C：.tres 分类禁止写回
    const mon = (await j('GET', '/api/assets?category=monster')).data.items[0];
    const pubTres = await j('POST', '/api/publish', { asset_ids: [mon.id] });
    ok('C .tres（monster）发布被拒绝并给出提示', pubTres.success === true && !pubTres.data.job_id && pubTres.data.blocked.length === 1 && /tres/.test(pubTres.data.blocked[0].reason), JSON.stringify(pubTres.data).slice(0, 200));

    // D：批量修改 + 语义筛选
    const weapons = (await j('GET', '/api/assets?category=item&filter=' + encodeURIComponent(JSON.stringify({ item_type: 'weapon' })) + '&range=' + encodeURIComponent(JSON.stringify({ price: { min: 1000 } })))).data.items;
    ok('D 语义筛选（item_type=weapon & price>=1000）', weapons.length > 0 && weapons.every((w) => w.subtype === 'weapon'), String(weapons.length));
    const batchIds = weapons.slice(0, 3).map((w) => w.id);
    const batch = await j('POST', '/api/assets/batch', { ids: batchIds, op: 'mul', field: 'price', value: 1.2 });
    ok('D 批量修改（price ×1.2）', batch.success === true && batch.data.updated === 3 && batch.data.preview.every((p) => p.new === Math.round(p.old * 1.2)), JSON.stringify(batch.data).slice(0, 200));
    const batchDiff = await j('POST', '/api/publish/diff', { asset_ids: batchIds });
    ok('D 批量修改进入发布 diff', batchDiff.data.total_changes === 3 && batchDiff.data.files[0].changes.every((c) => c.changes[0].field === 'price'));
    const batchBad = await j('POST', '/api/assets/batch', { ids: batchIds, op: 'set', field: 'not_a_field', value: 1 });
    ok('D 批量拒绝未知字段', batchBad.success === true && batchBad.data.updated === 0 && batchBad.data.skipped.length === 3);

    // E：引用影响 + 改名级联
    const impact = await j('GET', `/api/assets/${sword.id}/impact`);
    ok('E 影响分析（掉落表引用）', impact.data.drops.length >= 1 && impact.data.total >= 1, JSON.stringify(impact.data).slice(0, 160));
    const renamed = await j('PUT', `/api/assets/${sword.id}`, { biz_key: 'iron_sword_renamed', data: { ...swordDetail.data, item_id: 'iron_sword_renamed' } });
    ok('E 改名未确认时返回 409 + 影响清单', renamed.status === 409 && renamed.impact && renamed.impact.total >= 1, JSON.stringify(renamed).slice(0, 200));
    const renamed2 = await j('PUT', `/api/assets/${sword.id}`, { biz_key: 'iron_sword_renamed', data: { ...swordDetail.data, item_id: 'iron_sword_renamed' }, cascade: true });
    ok('E 确认后级联更新引用', renamed2.success === true && renamed2.data.biz_key === 'iron_sword_renamed');
    const probAfter = await j('GET', '/api/prob-tables/by-target?category=item&key=iron_sword_renamed');
    ok('E 掉落表条目已改到新 key', probAfter.data.length >= 1);
    // 改回去，避免影响后续
    await j('PUT', `/api/assets/${sword.id}`, { biz_key: 'iron_sword', data: { ...swordDetail.data }, cascade: true });

    // F：素材预览联动
    const icons = await j('GET', '/api/media?kind=icon&group=item_icon&limit=5&page=1');
    ok('F 素材卡片可匹配到资产（编辑属性入口）', icons.data.total >= 200 && icons.data.items.some((m) => m.asset && m.asset.category === 'item'), JSON.stringify(icons.data.items[0] && icons.data.items[0].asset));
    const wolfMedia = await j('GET', '/api/media?kind=sprite_strip&group=enemy&q=wolf&limit=5&page=1');
    ok('F 怪物序列帧匹配到 monster 资产', wolfMedia.data.items.some((m) => m.asset && m.asset.category === 'monster'), JSON.stringify(wolfMedia.data.items.map((m) => m.meta.name)));
    const listMon = (await j('GET', '/api/assets?category=monster')).data.items[0];
    ok('F 列表卡片带关键数值（HP/Exp/DC）', listMon.stats.some((s) => s.label === 'HP') && listMon.stats.some((s) => s.label === 'Exp'), JSON.stringify(listMon.stats));

    // ───────── P2：信息架构重构的支撑接口（掉落清单 CRUD + 掉落表发布 + 怪物反查）─────────
    const dropsFile = path.join(PROJECT_PATH, 'resources', 'data', 'drops', 'drops.json');
    const dropsBefore = fs.readFileSync(dropsFile, 'utf8');
    const wolfTable = (await j('GET', '/api/prob-tables/by-key/wolf')).data;
    ok('G 掉落表按 key 查询（怪物详情用）', !!wolfTable && wolfTable.entries.length > 0, JSON.stringify(wolfTable).slice(0, 120));
    const addEntry = await j('POST', `/api/prob-tables/${wolfTable.id}/entries`, { target_key: 'iron_sword', weight: 5, min_qty: 1, max_qty: 2 });
    ok('G 新增掉落条目', addEntry.success === true && addEntry.data.target_key === 'iron_sword', JSON.stringify(addEntry).slice(0, 160));
    const badEntry = await j('POST', `/api/prob-tables/${wolfTable.id}/entries`, { target_key: 'no_such_item_xyz', weight: 5 });
    ok('G 新增条目校验目标存在', badEntry.success === false);
    const dropDiff = await j('POST', '/api/publish/diff', {});
    const probChange = dropDiff.data.files.find((f) => f.path.endsWith('drops.json'));
    ok('G 掉落表变更进入发布 diff', !!probChange && probChange.changes.some((c) => c.category === 'prob_table' && c.biz_key === 'wolf'), JSON.stringify(dropDiff.data.files.map((f) => f.path)));
    const pubDrop = await j('POST', '/api/publish', {});
    const dropsAfter = fs.readFileSync(dropsFile, 'utf8');
    ok('G 发布掉落表写回 drops.json', pubDrop.success === true && JSON.parse(dropsAfter).entries.find((e) => e.table_id === 'wolf').entries.some((e) => e.item_id === 'iron_sword'), JSON.stringify(pubDrop).slice(0, 200));
    const rbDrop = await j('POST', `/api/publish/${pubDrop.data.job_id}/rollback`, {});
    ok('G 掉落表回滚恢复原文件', rbDrop.success === true && fs.readFileSync(dropsFile, 'utf8') === dropsBefore);
    await j('DELETE', `/api/prob-entries/${addEntry.data.id}`);
    const addEntry2 = await j('POST', `/api/prob-tables/${wolfTable.id}/entries`, { target_key: 'health_potion', weight: 3, min_qty: 1, max_qty: 1 });
    const updEntry = await j('PUT', `/api/prob-entries/${addEntry2.data.id}`, { weight: 7 });
    ok('G 修改掉落条目', updEntry.success === true && updEntry.data.weight === 7);
    const delEntry = await j('DELETE', `/api/prob-entries/${addEntry2.data.id}`);
    ok('G 删除掉落条目', delEntry.success === true);
    const monAsset = (await j('GET', '/api/assets?category=monster')).data.items[0];
    const monDetail = (await j('GET', `/api/assets/${monAsset.id}`)).data;
    const dropTableKey = impact.data.drops[0].table_key;
    await j('PUT', `/api/assets/${monAsset.id}`, { data: { ...monDetail.data, drop_table_id: dropTableKey } });
    const impact2 = await j('GET', `/api/assets/${sword.id}/impact`);
    ok('G 物品影响包含掉落它的怪物', impact2.data.monsters.some((m) => m.biz_key === monAsset.biz_key), JSON.stringify(impact2.data.monsters));
    await j('PUT', `/api/assets/${monAsset.id}`, { data: { ...monDetail.data } });


    // ───────── H：发布后回归钩子（§6.7）─────────
    const regCfg = (await j('GET', '/api/configs?group=' + encodeURIComponent('发布/回归'))).data;
    ok('H 回归配置项已初始化（6 项，默认 smoke）',
      regCfg.items.length >= 6 && regCfg.items.some((i) => i.key === 'publish.regression.mode' && i.value === 'smoke') && regCfg.items.some((i) => i.key === 'publish.regression.timeout_sec'),
      JSON.stringify(regCfg.items.map((i) => i.key)));
    // 桩 runner：pass_case → 0；fail_case → 1；skip_case → 2（环境错误）
    const simDir = path.join(PROJECT_PATH, 'resources', 'data', 'sim');
    const stubPath = path.join(PROJECT_PATH, 'stub_runner.mjs');
    fs.writeFileSync(stubPath, [
      "const sc = process.argv[2] || '';",
      "if (/fail_case/.test(sc)) { console.log('step failed: assertion hp'); process.exit(1); }",
      "if (/skip_case/.test(sc)) { console.error('godot not found'); process.exit(2); }",
      "console.log('[SIM-SUMMARY] {\"ok\":true}');",
      "console.log('report: reports/latest/sim/run_1/report.json');",
      "process.exit(0);",
    ].join('\n'));
    for (const n of ['fail_case', 'skip_case', 'pass_case']) fs.writeFileSync(path.join(simDir, `${n}.json`), '{"steps":[]}');
    const setCfg = (key, value) => j('PUT', `/api/configs/${key}`, { value });
    const runner = `${process.execPath} ${stubPath} {scenario}`;
    await setCfg('publish.regression.runner', runner);
    const bumpPrice = async () => {
      const d = (await j('GET', `/api/assets/${sword.id}`)).data;
      return j('PUT', `/api/assets/${sword.id}`, { data: { ...d.data, price: (d.data.price || 0) + 1 } });
    };
    const waitJob = async (jobId) => {
      const t0 = Date.now();
      while (Date.now() - t0 < 10000) {
        const jobs = (await j('GET', '/api/publish/jobs')).data;
        const job = jobs.find((x) => x.id === jobId);
        if (job && job.verify_status !== 'pending' && job.verify_status !== 'running') return job;
        await sleep(150);
      }
      return null;
    };
    // 1) 通过：发布后异步跑回归，退出码 0 → passed，场景按范围自动选 human_smoke（只动 items）
    await bumpPrice();
    const p1 = await j('POST', '/api/publish', {});
    const job1 = p1.success && p1.data.job_id ? await waitJob(p1.data.job_id) : null;
    ok('H 发布后自动回归：通过记 passed', !!job1 && job1.verify_status === 'passed' && job1.verify.exit_code === 0 && job1.verify.report_path.includes('report.json'),
      JSON.stringify(job1 && { s: job1.verify_status, v: job1.verify }));
    ok('H 回归场景按发布范围自动选（只动 items → human_smoke）', !!job1 && (job1.verify.scenarios || []).join(',') === 'human_smoke', JSON.stringify(job1 && job1.verify.scenarios));
    ok('H 回归命令与退出码写回 publish_job', !!job1 && job1.verify_cmd.includes('stub_runner.mjs') && job1.scope.categories.includes('item'), JSON.stringify(job1 && job1.scope));
    // 2) 失败：退出码 1 → failed；修好后可重跑
    await setCfg('publish.regression.scenarios', ['fail_case']);
    await bumpPrice();
    const p2 = await j('POST', '/api/publish', {});
    const job2 = p2.success && p2.data.job_id ? await waitJob(p2.data.job_id) : null;
    ok('H 退出码 1 记 failed 并带 stdout 尾部', !!job2 && job2.verify_status === 'failed' && job2.verify.exit_code === 1 && job2.verify.stdout_tail.includes('step failed'),
      JSON.stringify(job2 && job2.verify));
    const rerun = await j('POST', `/api/publish/${job2.id}/verify`, { scenarios: ['pass_case'] });
    ok('H 手动重跑回归（指定场景）', rerun.success === true && rerun.data.verify_status === 'passed', JSON.stringify(rerun).slice(0, 200));
    const jobsAfter = (await j('GET', '/api/publish/jobs')).data;
    ok('H 重跑结果落库', jobsAfter.find((x) => x.id === job2.id).verify_status === 'passed');
    // 3) 环境错误：退出码 2 → 降级 skipped，不阻断发布
    await setCfg('publish.regression.scenarios', ['skip_case']);
    await bumpPrice();
    const p3 = await j('POST', '/api/publish', {});
    const job3 = p3.success && p3.data.job_id ? await waitJob(p3.data.job_id) : null;
    ok('H 退出码 2 降级 skipped（环境错误不阻断发布）', !!job3 && job3.verify_status === 'skipped' && job3.verify.exit_code === 2 && /环境错误/.test(job3.verify.reason),
      JSON.stringify(job3 && job3.verify));
    // 4) 模式 off：不跑回归
    await setCfg('publish.regression.mode', 'off');
    await setCfg('publish.regression.scenarios', []);
    await bumpPrice();
    const p4 = await j('POST', '/api/publish', {});
    const job4 = p4.success && p4.data.job_id ? await waitJob(p4.data.job_id) : null;
    ok('H mode=off 时 skipped 且注明原因', !!job4 && job4.verify_status === 'skipped' && /mode=off/.test(job4.verify.reason), JSON.stringify(job4 && job4.verify));
    // 5) 恢复默认：没有 tools/sim/run_sim.py 的机器上 skipped（找不到脚本）
    await setCfg('publish.regression.mode', 'smoke');
    await setCfg('publish.regression.runner', '');
    await bumpPrice();
    const p5 = await j('POST', '/api/publish', {});
    const job5 = p5.success && p5.data.job_id ? await waitJob(p5.data.job_id) : null;
    ok('H 缺 run_sim.py 时 skipped（不阻断发布）', !!job5 && job5.verify_status === 'skipped' && /找不到/.test(job5.verify.reason), JSON.stringify(job5 && job5.verify));
    // 6) 场景选择：动到 drops（prob_table）→ town_smoke_chain
    const probJob = (await j('GET', '/api/publish/jobs')).data.find((x) => x.type === 'publish' && (x.scope.categories || []).includes('prob_table'));
    ok('H 动到 drops 的发布范围含 prob_table（会选 town_smoke_chain）', !!probJob && probJob.scope.categories.includes('prob_table'), JSON.stringify(probJob && probJob.scope.categories));


    // ───────── I：配置项历史 / 回滚 + 配置项发布回写（balance.json / base_stat.json）─────────
    const cfgList = (await j('GET', '/api/configs?q=balance.&limit=300')).data.items;
    const cfgItem = cfgList.find((x) => x.source_path && x.source_path.endsWith('balance.json') && typeof x.value === 'number');
    ok('I 找到数值型 balance 配置项', !!cfgItem, JSON.stringify(cfgList.slice(0, 3).map((x) => [x.key, x.value])));
    const cfgOldV = cfgItem.value;
    const put1 = await j('PUT', `/api/configs/${encodeURIComponent(cfgItem.key)}`, { value: cfgOldV + 1, note: 'test' });
    ok('I 保存配置项生成新版本', put1.success === true && put1.data.version === cfgItem.version + 1);
    const hist = (await j('GET', `/api/configs/${encodeURIComponent(cfgItem.key)}/history`)).data;
    ok('I 历史版本可查（值 / 备注 / 版本号）', hist.length >= 1 && hist[0].version === cfgItem.version + 1 && hist[0].value === cfgOldV + 1 && hist[0].note === 'test', JSON.stringify(hist.slice(0, 2)));
    const rb1 = await j('POST', `/api/configs/${encodeURIComponent(cfgItem.key)}/rollback`, { version: cfgItem.version });
    ok('I 回滚到历史版本（生成新版本，历史不丢）', rb1.success === true && rb1.data.value === cfgOldV && rb1.data.version === cfgItem.version + 2, JSON.stringify(rb1).slice(0, 200));
    // 发布回写
    const balFile = path.join(PROJECT_PATH, 'resources', 'data', 'balance.json');
    const balBefore = fs.readFileSync(balFile, 'utf8');
    await j('PUT', `/api/configs/${encodeURIComponent(cfgItem.key)}`, { value: cfgOldV + 2, note: 'publish test' });
    const cfgDiff = await j('POST', '/api/publish/diff', {});
    const balDiff = cfgDiff.data.files.find((f) => f.path.endsWith('balance.json'));
    ok('I 配置项变更进入发布 diff', !!balDiff && balDiff.changes.some((c) => c.category === 'config' && c.biz_key === cfgItem.key && c.changes[0].new === cfgOldV + 2),
      JSON.stringify(cfgDiff.data.files.map((f) => f.path)));
    const cfgPub = await j('POST', '/api/publish', {});
    const balJson = JSON.parse(fs.readFileSync(balFile, 'utf8'));
    const segs = cfgItem.key.slice('balance.'.length).split('.');
    let cur = balJson;
    for (const sgm of segs) cur = cur[sgm];
    ok('I 发布写回 balance.json（按 key 路径定位）', cfgPub.success === true && cur === cfgOldV + 2, JSON.stringify({ cur, key: cfgItem.key }));
    const cfgAfter = (await j('GET', `/api/configs/${encodeURIComponent(cfgItem.key)}`)).data;
    ok('I 发布后配置项状态为 published', cfgAfter.status === 'published', cfgAfter.status);
    const rbPub = await j('POST', `/api/publish/${cfgPub.data.job_id}/rollback`, {});
    const cfgRb = (await j('GET', `/api/configs/${encodeURIComponent(cfgItem.key)}`)).data;
    ok('I 发布回滚：源文件与配置项值都恢复', rbPub.success === true && fs.readFileSync(balFile, 'utf8') === balBefore && cfgRb.value === cfgOldV,
      JSON.stringify({ v: cfgRb.value, old: cfgOldV }));
    // 概率表反查
    const rev = await j('GET', '/api/prob-tables/by-target?category=item&key=iron_sword');
    ok('I 概率表反查（物品出现在哪些表）', rev.success === true && rev.data.length > 0 && rev.data.every((x) => x.table_key && x.kind), JSON.stringify(rev.data).slice(0, 140));
    // NPC 台词字段（字符串数组，前端用逐行编辑器）
    const npcEd = (await j('GET', '/api/categories/npc/editor')).data;
    const flatNpc = npcEd.groups.flatMap((g) => g.fields);
    ok('I NPC 编辑器含 dialog_lines（string[]，逐行编辑）与 services（array）', flatNpc.some((f) => f.key === 'dialog_lines' && f.type === 'string[]') && flatNpc.some((f) => f.key === 'services' && f.type === 'array'));


    // ───────── J：P2 玩法模块与素材（删除拦截 / 任务链 / 任务与卡牌专用编辑器 / 地图热点 / 序列帧）─────────
    // J1 删除被引用资产被拦截
    const delBlocked = await j('DELETE', `/api/assets/${sword.id}`);
    ok('J 删除被引用资产被拦截（409 + 影响清单）', delBlocked.status === 409 && delBlocked.success === false && delBlocked.impact && delBlocked.impact.total > 0 && /引用/.test(delBlocked.errors[0].message),
      JSON.stringify(delBlocked).slice(0, 200));
    const delNew = await j('POST', '/api/assets', { category: 'item', data: { item_id: 'zz_del_item', display_name: 'ZZ删除测试', item_type: 'nothing', price: 1 } });
    ok('J 新建临时物品', delNew.success === true, JSON.stringify(delNew).slice(0, 200));
    const delTmpId = delNew.data && delNew.data.id;
    const wt = (await j('GET', '/api/prob-tables/by-key/wolf')).data;
    const tmpEntry = await j('POST', `/api/prob-tables/${wt.id}/entries`, { target_key: 'zz_del_item', weight: 1, min_qty: 1, max_qty: 1 });
    ok('J 临时物品被掉落表引用', tmpEntry.success === true, JSON.stringify(tmpEntry).slice(0, 200));
    const delBlocked2 = await j('DELETE', `/api/assets/${delTmpId}`);
    ok('J 被掉落表引用时删除被拦截', delBlocked2.status === 409 && delBlocked2.impact && delBlocked2.impact.drops.length === 1, JSON.stringify(delBlocked2).slice(0, 200));
    const delForce = await j('DELETE', `/api/assets/${delTmpId}?force=1`);
    ok('J force=true 可强制删除', delForce.success === true && delForce.data.forced === true, JSON.stringify(delForce).slice(0, 200));
    await j('DELETE', `/api/prob-entries/${tmpEntry.data.id}`);

    // J2 任务链视图 + 断链 / 循环
    const chain = await j('GET', '/api/quests/chain');
    ok('J 任务链接口返回任务 / 章节 / 汇总', chain.success === true && chain.data.quests.length > 0 && chain.data.chapters.length > 0 && chain.data.summary.quests === chain.data.quests.length,
      JSON.stringify(chain.data && chain.data.summary));
    ok('J 任务节点带前置与后续依赖', chain.data.quests.every((q) => Array.isArray(q.prerequisites) && Array.isArray(q.dependents)) && chain.data.quests.some((q) => q.prerequisites.length > 0) && chain.data.quests.some((q) => q.dependents.length > 0));
    const qa = await j('POST', '/api/assets', { category: 'quest', data: { quest_id: 'zz_chain_a', title_key: 'ZZ链A', quest_type: 1, chapter: 99, min_level: 1, max_level: 10, prerequisites: ['zz_chain_b'], objectives: [], rewards: { gold: 0, xp: 0 } } });
    const qb = await j('POST', '/api/assets', { category: 'quest', data: { quest_id: 'zz_chain_b', title_key: 'ZZ链B', quest_type: 1, chapter: 99, min_level: 1, max_level: 10, prerequisites: ['zz_chain_a'], objectives: [], rewards: { gold: 0, xp: 0 } } });
    ok('J 新建两个互相前置的任务', qa.success === true && qb.success === true, JSON.stringify([qa, qb]).slice(0, 300));
    const chain2 = await j('GET', '/api/quests/chain');
    const cyc = chain2.data.issues.find((i) => i.code === 'cycle' && i.cycle.includes('zz_chain_a') && i.cycle.includes('zz_chain_b'));
    ok('J 任务链标出循环（A ↔ B）', !!cyc, JSON.stringify(chain2.data.issues.slice(0, 3)));
    const valCyc = await j('GET', '/api/validate?code=quest_chain_cycle');
    ok('J 校验中心含 quest_chain_cycle 规则', valCyc.success === true && valCyc.data.issues.some((i) => i.biz_key === 'zz_chain_a' || i.biz_key === 'zz_chain_b') && valCyc.data.summary.by_code.quest_chain_cycle >= 1,
      JSON.stringify(valCyc.data && valCyc.data.issues.slice(0, 2)));
    const chainMissing = await j('PUT', `/api/assets/${qa.data.id}`, { data: { ...JSON.parse(qa.data.data), prerequisites: ['zz_no_such_quest'] } });
    const chain3 = await j('GET', '/api/quests/chain');
    ok('J 任务链标出断链（前置不存在）', chainMissing.success === true && chain3.data.issues.some((i) => i.code === 'missing' && i.quest === 'zz_chain_a' && i.target === 'zz_no_such_quest'),
      JSON.stringify(chain3.data.issues.filter((i) => i.quest === 'zz_chain_a')));
    const valMissing = await j('GET', '/api/validate?category=quest&code=dangling_ref');
    ok('J 校验中心标出任务前置悬挂引用', valMissing.success === true && valMissing.data.issues.some((i) => i.biz_key === 'zz_chain_a' && i.field === 'prerequisites'));
    await j('DELETE', `/api/assets/${qa.data.id}?force=1`);
    await j('DELETE', `/api/assets/${qb.data.id}?force=1`);

    // J3 任务 / 卡牌专用编辑器
    const qEd = (await j('GET', '/api/categories/quest/editor')).data;
    const qf = qEd.groups.flatMap((g) => g.fields);
    ok('J 任务专用编辑器：常改组 + 结构化子编辑器', qEd.mapped === true && qEd.quick.includes('基础') && qEd.quick.includes('目标与奖励') && qf.some((f) => f.key === 'objectives' && f.widget === 'objectives') && qf.some((f) => f.key === 'rewards' && f.widget === 'rewards') && qf.some((f) => f.key === 'prerequisites' && f.widget === 'prereq'),
      JSON.stringify(qf.filter((f) => f.widget).map((f) => f.key)));
    const cEd = (await j('GET', '/api/categories/card/editor')).data;
    const cf = cEd.groups.flatMap((g) => g.fields);
    ok('J 卡牌专用编辑器：效果列表为结构化子编辑器', cEd.mapped === true && cEd.quick.includes('基础') && cEd.quick.includes('效果') && cf.some((f) => f.key === 'effects' && f.widget === 'effects'),
      JSON.stringify(cf.filter((f) => f.widget).map((f) => f.key)));
    const qAsset = (await j('GET', '/api/assets?category=quest&q=q_boss_prep')).data.items[0];
    const qDet = (await j('GET', `/api/assets/${qAsset.id}`)).data;
    const qData = JSON.parse(JSON.stringify(qDet.data));
    qData.rewards = { ...(qData.rewards || {}), gold: (qData.rewards && qData.rewards.gold || 0) + 5 };
    const qPut = await j('PUT', `/api/assets/${qAsset.id}`, { data: qData });
    ok('J 任务奖励可编辑并通过校验', qPut.success === true && JSON.parse(qPut.data.data).rewards.gold === qData.rewards.gold, JSON.stringify(qPut).slice(0, 200));
    const qDiff = await j('POST', '/api/publish/diff', {});
    ok('J 任务改动进入发布 diff（quests.json）', qDiff.success === true && qDiff.data.files.some((f) => f.path.endsWith('quests.json') && f.changes.some((c) => c.biz_key === 'q_boss_prep' && c.changes.some((x) => x.field === 'rewards'))),
      JSON.stringify(qDiff.data && qDiff.data.files.map((f) => f.path)));
    const cAsset = (await j('GET', '/api/assets?category=card')).data.items[0];
    const cDet = (await j('GET', `/api/assets/${cAsset.id}`)).data;
    const cData = JSON.parse(JSON.stringify(cDet.data));
    cData.effects = Array.isArray(cData.effects) && cData.effects.length ? cData.effects.map((e, i) => (i === 0 ? { ...e, base: (e.base || 0) + 1 } : e)) : [{ stat: 'max_dc', base: 1, is_percent: false, scale_with_level: false }];
    const cPut = await j('PUT', `/api/assets/${cAsset.id}`, { data: cData });
    ok('J 卡牌效果可编辑并通过校验', cPut.success === true, JSON.stringify(cPut).slice(0, 200));

    // J4 地图缩略图 + 热点数据
    const mapRow = (await j('GET', '/api/assets?category=map&q=town')).data.items[0];
    const mapDet = (await j('GET', `/api/assets/${mapRow.id}`)).data;
    ok('J 地图详情带图集缩略图（map_atlas）', !!mapDet.preview && mapDet.preview.kind === 'map_atlas' && mapDet.preview.path.endsWith('.png'), JSON.stringify(mapDet.preview));
    ok('J 地图热点数据可用（出生点 / 入口 / 刷怪点）', Array.isArray(mapDet.data.player_spawn_grid) && Object.keys(mapDet.data.entry_spawns || {}).length > 0 && Array.isArray(mapDet.data.spawn_points) && mapDet.data.spawn_points.some((p) => Array.isArray(p.grid_pos)));

    // J5 序列帧播放
    const frames = await j('GET', '/api/media/frames?path=' + encodeURIComponent('assets/enemy/wolf/strips/idle/idle_d00.png'));
    ok('J 序列帧接口：当前动作帧 + 其它动作', frames.success === true && frames.data.frames.length === 8 && frames.data.default_action === 'idle' && ['attack', 'death', 'hurt', 'idle', 'walk'].every((a) => frames.data.actions.some((x) => x.action === a && x.frames.length > 1)),
      JSON.stringify(frames.data && { n: frames.data.frames.length, actions: frames.data.actions.map((a) => a.action) }));
    const framesBad = await j('GET', '/api/media/frames?path=' + encodeURIComponent('../../etc/passwd'));
    ok('J 序列帧接口拒绝目录穿越', framesBad.success === false && framesBad.status === 400, JSON.stringify(framesBad).slice(0, 160));
    console.log(`\n通过 ${pass} / 失败 ${fail}`);
    if (fail > 0) process.exitCode = 1;
  } finally {
    srv.kill('SIGTERM');
    await sleep(300);
    // 先摘掉 junction，再删临时目录，避免误删真实素材
    try { fs.unlinkSync(LINK_ASSETS); } catch { try { fs.rmdirSync(LINK_ASSETS); } catch { /* noop */ } }
    if (!process.argv.includes('--keep')) { try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* noop */ } }
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
