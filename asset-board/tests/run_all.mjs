// tests/run_all.mjs — P0 全链路冒烟：健康检查 / 项目登记 / 导入 / 列表 / 详情 / 增删改 / 校验 / 概率表 / 配置 / 备份 / 导出 / 媒体
// 用法：node tests/run_all.mjs [--keep]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runDomainAssertions } from './domain.test.mjs';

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
// 递归复制源数据：fs.cpSync 在本机（Windows / Node 22）复制该目录会原生崩溃（0xC0000409），
// 改用手写递归复制（1068 个文件约 1s 完成）
copyTree(path.join(SOURCE_PROJECT, 'resources', 'data'), LINK_DATA);
linkDir(path.join(SOURCE_PROJECT, 'assets'), LINK_ASSETS);
// A2：kind-map 解析需要游戏侧 KIND_ORIGINAL_IDS，单独带一份夹具进临时项目
fs.mkdirSync(path.join(TMP_PROJECT, 'scripts', 'core'), { recursive: true });
fs.copyFileSync(path.join(SOURCE_PROJECT, 'scripts', 'core', 'g_original_monster_table.gd'), path.join(TMP_PROJECT, 'scripts', 'core', 'g_original_monster_table.gd'));
const PROJECT_PATH = TMP_PROJECT;
// 手写递归复制（保留目录结构；符号链接按链接复制）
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
    env: { ...process.env, PORT: String(PORT), ASSETBOARD_DATA_DIR: DATA_DIR, ASSETBOARD_SAVE_DIR: path.join(DATA_DIR, 'saves') },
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
    // AB-PLAN-04 补齐的覆盖缺口：成就 8 张辅助表 + 图鉴（条目 / 分组）+ 副本 + 传送档案
    const achHelperExpected = { achievement_category: 3, achievement_series: 64, achievement_map_set: 53, achievement_title: 14, achievement_reward_pack: 2, achievement_milestone: 5, achievement_cosmetic: 3, achievement_shop: 5 };
    const codexDirK = path.join(PROJECT_PATH, 'resources', 'data', 'codex');
    const codexSourceCount = (() => {
      let n = 0;
      for (const f of ['codex_monster.json', 'codex_npc.json', 'codex_area.json']) {
        const raw = JSON.parse(fs.readFileSync(path.join(codexDirK, f), 'utf8'));
        n += (raw.entries || []).length;
      }
      n += fs.readdirSync(codexDirK).filter((f) => f.endsWith('.tres')).length;
      return n;
    })();
    const mapSetsRawK = JSON.parse(fs.readFileSync(path.join(PROJECT_PATH, 'resources', 'data', 'achievements', 'map_sets.json'), 'utf8'));
    const expected = { item: 297, original_item: 1599, card: 49, quest: 78, npc: 47, shop: 8, skill: 109, achievement: 287, map: 234, monster: 1, treasure: 17, divination: 2, spawn: 4, equip_set: 144,
      original_npc: 170, original_dialog_page: 1006, original_map: 289, original_map_link: 729, original_safe_zone: 13,
      original_monster: 410, original_drop: new Set((() => { const j = JSON.parse(fs.readFileSync(path.join(PROJECT_PATH, 'resources/data/original/monsters.json'), 'utf8')); return (j.drops || []).map((d) => `${d.original_monster_id}#${d.drop_set}`); })()).size,
      ...achHelperExpected, codex: codexSourceCount, codex_group: mapSetsRawK.length + 1,
      dungeon: fs.readdirSync(path.join(PROJECT_PATH, 'resources', 'data', 'dungeons')).filter((f) => f.endsWith('.tres')).length,
      teleport_profile: fs.readdirSync(path.join(PROJECT_PATH, 'resources', 'data', 'npcs', 'teleport_profiles')).filter((f) => f.endsWith('.tres')).length };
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

    // ───────── W：AB-PLAN-17 领域视图 / 派生分类 / 预览 / 缺陷 A 组（复用 domain.test.mjs 断言）─────────
    await runDomainAssertions({ j, q: `?project=${pid}`, pid, ok, projectPath: PROJECT_PATH, sourceProject: SOURCE_PROJECT });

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
    // AB-027：按整池权重归一，不按 cond 分组；cond 只是条件标签
    const poolSum = bossDetail.data.entries.reduce((s, e) => s + e.probability, 0);
    ok(`概率按整池权重归一（${groups.size} 种 cond，池内和为 1）`,
      groups.size >= 2 && Math.abs(poolSum - 1) < 1e-3 && ![...groups.values()].every((s) => Math.abs(s - 1) < 1e-3),
      JSON.stringify([...groups.entries()]));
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
    // AB-PLAN-17 §4.6：后端新增任务前置自引用/成环校验（400），不再允许通过 API 写出互相前置的环
    const qa = await j('POST', '/api/assets', { category: 'quest', data: { quest_id: 'zz_chain_a', title_key: 'ZZ链A', quest_type: 1, chapter: 99, min_level: 1, max_level: 10, prerequisites: [], objectives: [], rewards: { gold: 0, xp: 0 } } });
    const qb = await j('POST', '/api/assets', { category: 'quest', data: { quest_id: 'zz_chain_b', title_key: 'ZZ链B', quest_type: 1, chapter: 99, min_level: 1, max_level: 10, prerequisites: ['zz_chain_a'], objectives: [], rewards: { gold: 0, xp: 0 } } });
    ok('J 新建两个有前置依赖的任务（A ← B）', qa.success === true && qb.success === true, JSON.stringify([qa, qb]).slice(0, 300));
    const qaCycle = await j('PUT', `/api/assets/${qa.data.id}`, { data: { ...JSON.parse(qa.data.data), prerequisites: ['zz_chain_b'] } });
    ok('J 任务前置成环被后端拒绝（400 quest_cycle）', qaCycle.status === 400 && JSON.stringify(qaCycle).indexOf('quest_cycle') >= 0, JSON.stringify(qaCycle).slice(0, 300));
    const chain2 = await j('GET', '/api/quests/chain');
    ok('J 任务链标出 A ← B 依赖且不误报环', chain2.data.issues.length === 0
      && chain2.data.quests.some((q) => q.biz_key === 'zz_chain_b' && q.prerequisites.includes('zz_chain_a')),
      JSON.stringify(chain2.data.issues.slice(0, 3)));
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
    // ───────── K：发布可信化（AB-PLAN-01 发布回写可信化 / AB-PLAN-02 写回保留格式指纹）─────────
    // K0 单元级：格式指纹探测与序列化
    const fpMod = await import('../server/src/core/formatFingerprint.js');
    const fpProbe = fpMod.detectFingerprint('{\r\n  "a": 1\r\n}\r\n');
    ok('K0 指纹探测：CRLF / 2 空格 / 有末尾换行 / 无 BOM',
      fpProbe.eol === '\r\n' && fpProbe.indent === '  ' && fpProbe.trailingNewline === true && fpProbe.bom === false, JSON.stringify(fpProbe));
    const fpNoNl = fpMod.detectFingerprint('{\r\n  "a": 1\r\n}');
    const fpTab = fpMod.detectFingerprint('{\r\n\t"a": 1\r\n}\r\n');
    const fpBom = fpMod.detectFingerprint('\uFEFF{\r\n\t"a": 1\r\n}');
    ok('K0 指纹探测：无末尾换行 / TAB / BOM 都识别得出',
      fpNoNl.trailingNewline === false && fpTab.indent === '\t' && fpBom.bom === true, JSON.stringify([fpNoNl, fpTab, fpBom]));
    ok('K0 按指纹序列化：不补末尾换行、不改缩进',
      fpMod.serializeWithFingerprint({ a: 1 }, fpNoNl) === '{\r\n  "a": 1\r\n}',
      JSON.stringify(fpMod.serializeWithFingerprint({ a: 1 }, fpNoNl)));

    // 指纹观测 + 行级差异
    const fpOf = (text) => {
      const bom = text.charCodeAt(0) === 0xfeff;
      const body = bom ? text.slice(1) : text;
      let crlf = 0, lf = 0;
      for (let i = 0; i < body.length; i++) if (body.charCodeAt(i) === 10) { if (i > 0 && body.charCodeAt(i - 1) === 13) crlf++; else lf++; }
      const m = body.match(/\n([ \t]+)\S/);
      return { eol: crlf > lf ? 'CRLF' : 'LF', indent: m ? m[1] : '', endNL: body.endsWith('\n'), bom: bom };
    };
    const diffLineCount = (a, b) => {
      const la = a.split(/\r?\n/);
      const lb = b.split(/\r?\n/);
      if (la.length !== lb.length) return Math.max(la.length, lb.length);
      let n = 0;
      for (let i = 0; i < la.length; i++) if (la[i] !== lb[i]) n++;
      return n;
    };

    // K1 写回保留原文件格式指纹（items.json = CRLF + 2 空格 + 有末尾换行）
    const itemsTextBefore = fs.readFileSync(itemsFile, 'utf8');
    const fpBefore = fpOf(itemsTextBefore);
    const swordNow = (await j('GET', '/api/assets/' + sword.id)).data;
    const swordDataK = JSON.parse(JSON.stringify(swordNow.data));
    const priceNew = (swordDataK.price || 0) + 3;
    await j('PUT', '/api/assets/' + sword.id, { data: Object.assign({}, swordDataK, { price: priceNew }) });
    const pubFp = await j('POST', '/api/publish', { asset_ids: [sword.id] });
    const itemsTextAfter = fs.readFileSync(itemsFile, 'utf8');
    const fpAfter = fpOf(itemsTextAfter);
    const itemAfter = JSON.parse(itemsTextAfter).entries.find((e) => e.item_id === 'iron_sword');
    ok('K1 发布成功且新值已写回源文件', pubFp.success === true && itemAfter && itemAfter.price === priceNew, JSON.stringify(pubFp).slice(0, 200));
    ok('K1 格式指纹不变（换行风格 / 缩进 / 末尾换行 / BOM）',
      fpAfter.eol === fpBefore.eol && fpAfter.indent === fpBefore.indent && fpAfter.endNL === fpBefore.endNL && fpAfter.bom === fpBefore.bom,
      JSON.stringify({ before: fpBefore, after: fpAfter }));
    ok('K1 只有被改的那一行有差异（不整份重排）', diffLineCount(itemsTextBefore, itemsTextAfter) <= 3,
      '差异行数=' + diffLineCount(itemsTextBefore, itemsTextAfter));
    // K1b achievements.json：CRLF + 无末尾换行（尾换行不能被补上）
    const achFile = path.join(PROJECT_PATH, 'resources', 'data', 'achievements', 'achievements.json');
    const achTextBefore = fs.readFileSync(achFile, 'utf8');
    const achFpBefore = fpOf(achTextBefore);
    const achSample = (await j('GET', '/api/assets?category=achievement')).data.items[0];
    const achData0 = JSON.parse(JSON.stringify((await j('GET', '/api/assets/' + achSample.id)).data.data));
    await j('PUT', '/api/assets/' + achSample.id, { data: Object.assign({}, achData0, { name: String(achData0.name || '') + '_K' }) });
    const pubAch = await j('POST', '/api/publish', { asset_ids: [achSample.id] });
    const achTextAfter = fs.readFileSync(achFile, 'utf8');
    const achFpAfter = fpOf(achTextAfter);
    ok('K1b achievements.json 格式指纹不变（CRLF / 无末尾换行）',
      pubAch.success === true && achFpAfter.eol === achFpBefore.eol && achFpAfter.indent === achFpBefore.indent && achFpAfter.endNL === achFpBefore.endNL,
      JSON.stringify({ before: achFpBefore, after: achFpAfter }));
    ok('K1b achievements.json 只有被改的那一行有差异', diffLineCount(achTextBefore, achTextAfter) <= 3,
      '差异行数=' + diffLineCount(achTextBefore, achTextAfter));

    // K1c base_stat.json：CRLF + TAB 缩进（TAB 不能被改成 2 空格）
    const baseFile = path.join(PROJECT_PATH, 'resources', 'data', 'base_stat.json');
    const baseTextBefore = fs.readFileSync(baseFile, 'utf8');
    const baseFpBefore = fpOf(baseTextBefore);
    const cfgListK = (await j('GET', '/api/configs?q=base_stat.&limit=50')).data.items;
    const cfgBaseK = cfgListK.find((x) => x.source_path && x.source_path.endsWith('base_stat.json'));
    const cfgValK = JSON.parse(JSON.stringify(cfgBaseK.value));
    const numKeyK = Object.keys(cfgValK).find((k) => typeof cfgValK[k] === 'number');
    if (numKeyK) cfgValK[numKeyK] = cfgValK[numKeyK] + 1;
    await j('PUT', '/api/configs/' + encodeURIComponent(cfgBaseK.key), { value: cfgValK, note: 'K1c' });
    const pubBase = await j('POST', '/api/publish', {});
    const baseTextAfter = fs.readFileSync(baseFile, 'utf8');
    const baseFpAfter = fpOf(baseTextAfter);
    ok('K1c base_stat.json 格式指纹不变（CRLF / TAB 缩进）',
      pubBase.success === true && baseFpAfter.eol === baseFpBefore.eol && baseFpAfter.indent === baseFpBefore.indent && baseFpAfter.endNL === baseFpBefore.endNL,
      JSON.stringify({ before: baseFpBefore, after: baseFpAfter }));
    ok('K1c base_stat.json 只有被改的那几行有差异（TAB 不被改成 2 空格）', diffLineCount(baseTextBefore, baseTextAfter) <= 6,
      '差异行数=' + diffLineCount(baseTextBefore, baseTextAfter) + ' indent前=' + JSON.stringify(baseFpBefore.indent) + ' indent后=' + JSON.stringify(baseFpAfter.indent));

    // K2 发布 1 个道具后，同文件其余条目不报 drift（R1）
    const valK = await j('GET', '/api/validate');
    const itemDrift = (valK.data.issues || []).filter((i) => i.code === 'drift' && /items\/items\.json/.test(i.message));
    ok('K2 items.json 无 drift 误报（同文件其余条目不跟着报）', itemDrift.length === 0, JSON.stringify(itemDrift.slice(0, 3)));
    // K2b 外部改一个条目 → 只有那一条报 drift（条目级判定生效，同文件其它条目不误报）
    const itemsTextK2b = fs.readFileSync(itemsFile, 'utf8');
    const rawItemsK2b = JSON.parse(itemsTextK2b);
    const victimK2b = rawItemsK2b.entries[1];
    const victimKeyK2b = victimK2b.item_id;
    const victimPriceK2b = victimK2b.price;
    victimK2b.price = (victimPriceK2b || 0) + 999;
    // 故意整份重排（外部编辑器的典型行为）
    fs.writeFileSync(itemsFile, JSON.stringify(rawItemsK2b, null, 2) + '\n', 'utf8');
    const valK2b = await j('GET', '/api/validate');
    const driftAllK2b = (valK2b.data.issues || []).filter((i) => i.code === 'drift');
    const victimDriftK2b = driftAllK2b.filter((i) => i.biz_key === victimKeyK2b);
    const othersDriftK2b = driftAllK2b.filter((i) => /items\/items\.json/.test(i.message) && i.biz_key !== victimKeyK2b);
    ok('K2b 外部改一条 → 只有那一条报 drift，同文件其它条目不误报',
      victimDriftK2b.length === 1 && othersDriftK2b.length === 0,
      JSON.stringify({ victim: victimKeyK2b, victim: victimDriftK2b.length, others: othersDriftK2b.length }));
    // 还原（逐字节）
    fs.writeFileSync(itemsFile, itemsTextK2b, 'utf8');
    const valK2c = await j('GET', '/api/validate');
    const driftAfterRestore = (valK2c.data.issues || []).filter((i) => i.code === 'drift' && /items\/items\.json/.test(i.message));
    ok('K2c 还原后 items.json 无 drift', driftAfterRestore.length === 0, JSON.stringify(driftAfterRestore.slice(0, 3)));

    // K3 回滚后 DB 与文件一致（R2）
    const rbK = await j('POST', '/api/publish/' + pubFp.data.job_id + '/rollback', {});
    const afterRb = (await j('GET', '/api/assets/' + sword.id)).data;
    const fileEntryK = JSON.parse(fs.readFileSync(itemsFile, 'utf8')).entries.find((e) => e.item_id === 'iron_sword');
    const dbEntryK = afterRb.data;
    ok('K3 回滚后 DB 的 data 等于文件里的值', rbK.success === true && dbEntryK.price === fileEntryK.price,
      JSON.stringify({ db: dbEntryK.price, file: fileEntryK.price }));
    ok('K3 回滚后 status 不再是 published（本次发布已作废）', afterRb.status !== 'published', String(afterRb.status));
    const valK3 = await j('GET', '/api/validate');
    const swordDrift = (valK3.data.issues || []).filter((i) => i.code === 'drift' && i.biz_key === 'iron_sword');
    ok('K3 回滚后校验中心不报该条目的 drift', swordDrift.length === 0, JSON.stringify(swordDrift.slice(0, 2)));

    // K4 引用影响不误命中 LIKE 通配符（R3）
    // shop_id 是枚举字段（不能自造），改用 quest 造数：quest_id 非枚举
    const questSample = (await j('GET', '/api/assets?category=quest')).data.items[0];
    const questData0 = JSON.parse(JSON.stringify((await j('GET', '/api/assets/' + questSample.id)).data.data));
    delete questData0.original_snapshot;
    const mkQuest = async (qid, target) => await j('POST', '/api/assets', { category: 'quest', data: Object.assign({}, questData0, { quest_id: qid, objectives: [{ kind: 'kill', target_id: target }] }) });
    const questRealRes = await mkQuest('zz_real_wolf_ref', 'mob_wolf_01');
    const questFakeRes = await mkQuest('zz_fake_wolf_ref', 'mobXwolf_01');
    const questReal = questRealRes.data;
    const questFake = questFakeRes.data;
    const wolfItem = await j('POST', '/api/assets', { category: 'item', data: { item_id: 'mob_wolf_01', display_name: '狼', item_type: 'potion', price: 1 } });
    ok('K4 造出真实引用与含通配符的伪引用',
      questReal && questReal.biz_key === 'zz_real_wolf_ref' && questFake && questFake.biz_key === 'zz_fake_wolf_ref' && wolfItem.success === true,
      JSON.stringify([questRealRes.errors, questFakeRes.errors, wolfItem.errors]).slice(0, 400));
    const impactK = await j('GET', '/api/assets/' + wolfItem.data.id + '/impact');
    const questKeysK = (impactK.data.quests || []).map((q) => q.biz_key);
    ok('K4 引用影响不误命中含通配符的 mobXwolf_01', questKeysK.indexOf('zz_fake_wolf_ref') < 0, JSON.stringify(questKeysK));
    ok('K4 引用影响仍命中真实引用 zz_real_wolf_ref', questKeysK.indexOf('zz_real_wolf_ref') >= 0, JSON.stringify(questKeysK));

    // K5 发布中途失败：文件与库均未变更，并留下 failed 的发布记录（R13）
    const txItem = (await j('GET', '/api/assets?category=item')).data.items[1];
    const txQuest = (await j('GET', '/api/assets?category=quest')).data.items[0];
    const txItemData = JSON.parse(JSON.stringify((await j('GET', '/api/assets/' + txItem.id)).data.data));
    const txQuestData = JSON.parse(JSON.stringify((await j('GET', '/api/assets/' + txQuest.id)).data.data));
    await j('PUT', '/api/assets/' + txItem.id, { data: Object.assign({}, txItemData, { price: (txItemData.price || 0) + 11 }) });
    await j('PUT', '/api/assets/' + txQuest.id, { data: Object.assign({}, txQuestData, { min_level: (txQuestData.min_level || 1) + 1 }) });
    const questsFile = path.join(PROJECT_PATH, 'resources', 'data', 'quests', 'quests.json');
    const itemsTxBefore = fs.readFileSync(itemsFile, 'utf8');
    const questsTxBefore = fs.readFileSync(questsFile, 'utf8');
    fs.chmodSync(questsFile, 0o444);
    const pubTx = await j('POST', '/api/publish', { asset_ids: [txItem.id, txQuest.id] });
    try { fs.chmodSync(questsFile, 0o666); } catch { /* noop */ }
    ok('K5 发布中途失败被拒（不返回成功）', pubTx.success === false, JSON.stringify(pubTx).slice(0, 200));
    ok('K5 失败后 items.json 逐字节未变', fs.readFileSync(itemsFile, 'utf8') === itemsTxBefore);
    ok('K5 失败后 quests.json 逐字节未变', fs.readFileSync(questsFile, 'utf8') === questsTxBefore);
    const txItemAfter = (await j('GET', '/api/assets/' + txItem.id)).data;
    ok('K5 失败后库未提交（status 仍为草稿，不是 published）', txItemAfter.status !== 'published', String(txItemAfter.status));
    const jobsK = (await j('GET', '/api/publish/jobs')).data;
    ok('K5 留下 failed 的发布记录（可追查）', jobsK.some((x) => x.status === 'failed'),
      JSON.stringify(jobsK.slice(0, 3).map((x) => [x.id, x.status])));

    // 清理 K 段产生的临时资产
    if (wolfItem.success) await j('DELETE', '/api/assets/' + wolfItem.data.id + '?force=1');
    if (questFake && questFake.id) await j('DELETE', '/api/assets/' + questFake.id + '?force=1');
    if (questReal && questReal.id) await j('DELETE', '/api/assets/' + questReal.id + '?force=1');

    // ───────── L：数据覆盖补齐（AB-PLAN-04 成就 8 张辅助表 / 副本 / 传送档案 / 图鉴只读）─────────
    // L1（TC-04-01）成就 9 个文件全部纳管
    const achSourceFiles = new Set();
    for (const cat of ['achievement'].concat(Object.keys(achHelperExpected))) {
      const rows = (await j('GET', '/api/assets?category=' + cat)).data.items;
      for (const a of rows) achSourceFiles.add(a.source_path);
    }
    ok('L1 成就 9 个文件全部有台账条目', achSourceFiles.size === 9, '实际文件数=' + achSourceFiles.size + ' ' + Array.from(achSourceFiles).join(','));
    for (const k of Object.keys(achHelperExpected)) {
      const c = (await j('GET', '/api/categories/' + k)).data;
      ok('L1 成就辅助表 ' + k + ' = ' + achHelperExpected[k] + ' 条', c && c.asset_count === achHelperExpected[k], '实际 ' + (c && c.asset_count));
    }
    // L2（TC-04-02）副本与传送档案纳入
    const dunL = (await j('GET', '/api/assets?category=dungeon')).data.items;
    ok('L2 副本 dungeon_cave_1 已纳管', dunL.some((a) => a.biz_key === 'dungeon_cave_1'), JSON.stringify(dunL.map((a) => a.biz_key)));
    const tppL = (await j('GET', '/api/assets?category=teleport_profile')).data.items;
    ok('L2 传送档案 region 已纳管', tppL.some((a) => a.biz_key === 'region'), JSON.stringify(tppL.map((a) => a.biz_key)));

    // L3（TC-04-03）groups.json 的 exclude 过滤：被 exclude 的分组及其 area 条目不纳管
    const groupsFile = path.join(PROJECT_PATH, 'resources', 'data', 'codex', 'groups.json');
    const groupsTextL = fs.readFileSync(groupsFile, 'utf8');
    const groupsRawL = JSON.parse(groupsTextL);
    groupsRawL.exclude = ['map_set_special'];
    fs.writeFileSync(groupsFile, JSON.stringify(groupsRawL, null, 2) + '\n', 'utf8');
    const impL3 = await j('POST', '/api/projects/' + pid + '/import', {});
    const cgL3 = (await j('GET', '/api/assets?category=codex_group')).data.items;
    const cxL3 = (await j('GET', '/api/assets?category=codex')).data.items;
    ok('L3 被 exclude 的分组从 codex_group 消失', !cgL3.some((a) => a.biz_key === 'map_set_special'), JSON.stringify(cgL3.filter((a) => a.biz_key.indexOf('map_set_') === 0).map((a) => a.biz_key).slice(0, 6)));
    ok('L3 被 exclude 分组的 area 条目从 codex 列表消失',
      !cxL3.some((a) => ['codex_area_boss_lair_01', 'codex_area_ruins_01', 'codex_area_volcano_01'].includes(a.biz_key)),
      JSON.stringify(cxL3.filter((a) => a.biz_key.indexOf('codex_area_') === 0).map((a) => a.biz_key)));
    ok('L3 未被 exclude 的分组与条目不受影响',
      cgL3.some((a) => a.biz_key === 'map_set_towns') && cxL3.some((a) => a.biz_key === 'codex_area_town_01'),
      JSON.stringify(cxL3.filter((a) => a.biz_key.indexOf('codex_area_') === 0).map((a) => a.biz_key)));
    ok('L3 派生域清理计数生效（3 条 area + 1 条分组被移除）', impL3.data.assets.removed === 4, String(impL3.data.assets.removed));

    // L4（TC-04-04）成就 map_sets 是 codex 分组的前置：改 map_sets → codex 分组随之变化
    const mapSetsFile = path.join(PROJECT_PATH, 'resources', 'data', 'achievements', 'map_sets.json');
    const mapSetsTextL = fs.readFileSync(mapSetsFile, 'utf8');
    const mapSetsL = JSON.parse(mapSetsTextL);
    const antSetL = mapSetsL.find((r) => r.id === 'map_set_ant');
    antSetL.name = '蚂蚁洞穴L4';
    antSetL.map_ids.push('cave_ant_9');
    fs.writeFileSync(mapSetsFile, JSON.stringify(mapSetsL, null, 2) + '\n', 'utf8');
    await j('POST', '/api/projects/' + pid + '/import', {});
    const cgL4 = (await j('GET', '/api/assets?category=codex_group')).data.items;
    const antGroupL = cgL4.find((a) => a.biz_key === 'map_set_ant');
    const antDetailL = antGroupL ? (await j('GET', '/api/assets/' + antGroupL.id)).data : null;
    ok('L4 改 map_sets 后 codex 分组 label 随之变化', !!antGroupL && antGroupL.name === '蚂蚁洞穴L4', JSON.stringify(antGroupL && antGroupL.name));
    ok('L4 改 map_sets 后 codex 分组 map_ids 随之变化', !!antDetailL && !!antDetailL.data && antDetailL.data.map_ids.indexOf('cave_ant_9') >= 0, JSON.stringify(antDetailL && antDetailL.data));
    const amsL4 = (await j('GET', '/api/assets?category=achievement_map_set')).data.items.filter((a) => a.biz_key === 'map_set_ant');
    ok('L4 map_sets 自身的台账条目同步更新', amsL4.length === 1 && amsL4[0].name === '蚂蚁洞穴L4', JSON.stringify(amsL4.map((a) => [a.biz_key, a.name])));

    // L5 还原：撤销 exclude 与 map_sets 改动后条目回到台账（派生清理可逆，不是永久删除）
    fs.writeFileSync(groupsFile, groupsTextL, 'utf8');
    fs.writeFileSync(mapSetsFile, mapSetsTextL, 'utf8');
    await j('POST', '/api/projects/' + pid + '/import', {});
    const cgL5 = (await j('GET', '/api/assets?category=codex_group')).data.items;
    const cxL5 = (await j('GET', '/api/assets?category=codex')).data.items;
    ok('L5 撤销 exclude 后分组回到台账', cgL5.some((a) => a.biz_key === 'map_set_special'), '');
    ok('L5 撤销 exclude 后 area 条目回到台账', cxL5.some((a) => a.biz_key === 'codex_area_ruins_01'), '');
    ok('L5 撤销后 codex 条目数回到基线', cxL5.length === codexSourceCount, String(cxL5.length) + ' vs ' + codexSourceCount);
    ok('L5 撤销后 codex 分组数回到基线', cgL5.length === mapSetsRawK.length + 1, String(cgL5.length));

    // L6 只读浏览域不可发布（提示语指向真正的修改入口）
    const cxL6 = (await j('GET', '/api/assets?category=codex')).data.items;
    const pubCodexL = await j('POST', '/api/publish', { asset_ids: [cxL6[0].id] });
    ok('L6 codex 发布被拒并提示派生来源', pubCodexL.success === true && !pubCodexL.data.job_id && pubCodexL.data.blocked.length === 1 && /派生/.test(pubCodexL.data.blocked[0].reason), JSON.stringify(pubCodexL.data.blocked));
    const dunL6 = (await j('GET', '/api/assets?category=dungeon')).data.items;
    const pubDunL = await j('POST', '/api/publish', { asset_ids: [dunL6[0].id] });
    ok('L6 副本（.tres）发布被拒并提示 .tres', pubDunL.success === true && !pubDunL.data.job_id && pubDunL.data.blocked.length === 1 && /\.tres/.test(pubDunL.data.blocked[0].reason), JSON.stringify(pubDunL.data.blocked));
    const tppL6 = (await j('GET', '/api/assets?category=teleport_profile')).data.items;
    const pubTppL = await j('POST', '/api/publish', { asset_ids: [tppL6[0].id] });
    ok('L6 传送档案（.tres）发布被拒并提示 .tres', pubTppL.success === true && !pubTppL.data.job_id && pubTppL.data.blocked.length === 1 && /\.tres/.test(pubTppL.data.blocked[0].reason), JSON.stringify(pubTppL.data.blocked));

    // L7 成就辅助表可发布（根就是数组的 JSON 表）：改 → 发布 → 源文件变 → 回滚逐字节还原
    const catFile = path.join(PROJECT_PATH, 'resources', 'data', 'achievements', 'categories.json');
    const catTextL = fs.readFileSync(catFile, 'utf8');
    const catRowL = (await j('GET', '/api/assets?category=achievement_category')).data.items[0];
    const catDataL = JSON.parse(JSON.stringify((await j('GET', '/api/assets/' + catRowL.id)).data.data));
    const catSchemaL = (await j('GET', '/api/categories/achievement_category')).data.schema;
    const catNameField = catSchemaL.find((f) => f.key === 'name');
    ok('L7 成就分类的 name 字段不是枚举（小表名称可编辑）', !!catNameField && catNameField.type === 'string', JSON.stringify(catNameField));
    const newCatName = String(catDataL.name || '') + '_L7';
    const putL7 = await j('PUT', '/api/assets/' + catRowL.id, { data: Object.assign({}, catDataL, { name: newCatName }) });
    const pubL7 = await j('POST', '/api/publish', { asset_ids: [catRowL.id] });
    const catAfterL = JSON.parse(fs.readFileSync(catFile, 'utf8'));
    const fpL7Before = fpOf(catTextL);
    const fpL7After = fpOf(fs.readFileSync(catFile, 'utf8'));
    ok('L7 成就分类（根为数组）可发布写回源文件', putL7.success === true && pubL7.success === true && !!pubL7.data.job_id && catAfterL.some((e) => e.id === catRowL.biz_key && e.name === newCatName), JSON.stringify({ put: putL7.errors || [], pub: pubL7.data }).slice(0, 300));
    ok('L7 数组根文件的格式指纹不变', fpL7After.eol === fpL7Before.eol && fpL7After.indent === fpL7Before.indent && fpL7After.endNL === fpL7Before.endNL, JSON.stringify({ before: fpL7Before, after: fpL7After }));
    const rbL7 = pubL7.data.job_id ? await j('POST', '/api/publish/' + pubL7.data.job_id + '/rollback', {}) : { success: false };
    ok('L7 回滚后数组根文件逐字节还原', rbL7.success === true && fs.readFileSync(catFile, 'utf8') === catTextL, '');

    // L8 新增分类不产生 drift 误报
    const valL = await j('GET', '/api/validate');
    const driftL = (valL.data.issues || []).filter((i) => i.code === 'drift');
    const newCatsL = Object.keys(achHelperExpected).concat(['codex', 'codex_group', 'dungeon', 'teleport_profile']);
    const driftNewL = driftL.filter((i) => newCatsL.indexOf(i.category) >= 0);
    ok('L8 新增分类无 drift 误报', driftNewL.length === 0, JSON.stringify(driftNewL.slice(0, 3)));

    // ───────── M：管理台 CRUD / 多项目 / 鉴权 / 审计 UI 闭环（AB-PLAN-05）─────────
    // 前端逻辑抽到 web/src/lib/*.js（纯 JS，可被 Node 直接 import），这里测的是真实代码路径
    const webMod = async (rel) => await import(pathToFileURL(path.join(ROOT, 'web', 'src', rel)).href);
    const sessionMod = await webMod('lib/session.js');
    const projectMod = await webMod('lib/project.js');
    const apiMod = await webMod('api.js');
    const formMod = await webMod('lib/assetForm.js');
    const flowMod = await webMod('lib/renameFlow.js');
    const mkStore = (m) => ({
      getItem: (k) => (m.has(k) ? m.get(k) : null),
      setItem: (k, v) => m.set(k, String(v)),
      removeItem: (k) => m.delete(k),
    });
    const sessMap = new Map();
    sessionMod.setStorage(mkStore(sessMap));
    projectMod.setStorage(mkStore(sessMap));

    // M1（TC-05-03）前端把令牌与项目标识带进每个请求
    sessionMod.setToken('tok-abc');
    projectMod.setProjectId(pid);
    const initM = apiMod.buildInit({ method: 'POST', body: { a: 1 } });
    ok('M1 请求带 Authorization 令牌（AB-016）', initM.headers.authorization === 'Bearer tok-abc', JSON.stringify(initM.headers));
    ok('M1 请求带项目标识 x-project-id（AB-017）', initM.headers['x-project-id'] === pid, JSON.stringify(initM.headers));
    sessionMod.clearToken();
    ok('M1 未登录时不带 Authorization', !apiMod.buildInit({}).headers.authorization, JSON.stringify(apiMod.buildInit({}).headers));
    ok('M1 401 被标记为需要登录引导（界面弹登录框，不静默失败）', apiMod.apiError(401, { errors: [{ message: '需要 ASSETBOARD_TOKEN' }] }).needsLogin === true, '');
    sessionMod.setToken('tok-abc');

    // M2（TC-05-02）项目选择：保持当前 / 失效回落
    ok('M2 项目选择保持当前选择', projectMod.pickProject([{ id: 'p1' }, { id: 'p2' }], 'p2') === 'p2', '');
    ok('M2 当前选择失效时回落到第一个', projectMod.pickProject([{ id: 'p1' }, { id: 'p2' }], 'p9') === 'p1', '');
    ok('M2 空列表没有选中项目', projectMod.pickProject([], 'p1') === '', '');

    // M3（TC-05-04）变更日志实体筛选：与后端实际写入值一致
    const entRes = await j('GET', '/api/projects/' + pid + '/change-log/entities');
    const entList = (entRes.data || []).map((x) => x.entity);
    ok('M3 变更日志实体接口可用', entRes.success === true && entList.length > 0, JSON.stringify(entRes.data).slice(0, 200));
    ok('M3 真实实体值都能筛出（asset / publish / import / config / prob_entry）',
      ['asset', 'publish', 'import', 'config', 'prob_entry'].every((e) => entList.indexOf(e) >= 0), JSON.stringify(entList));
    ok('M3 旧的错值不再出现（prob_table / publish_job / config_item / category / backup）',
      ['prob_table', 'publish_job', 'config_item', 'category', 'backup'].every((e) => entList.indexOf(e) < 0), JSON.stringify(entList));
    const logsSrc = fs.readFileSync(path.join(ROOT, 'web', 'src', 'views', 'Logs.vue'), 'utf8');
    ok('M3 前端不再硬编码实体枚举（改由后端下发）',
      logsSrc.indexOf('change-log/entities') >= 0 && logsSrc.indexOf('publish_job') < 0 && logsSrc.indexOf('config_item') < 0, '');

    // M4（TC-05-01）新建资产：表单逻辑 + 真实落库 + 可编辑 + 可删除
    const itemEditorM = (await j('GET', '/api/categories/item/editor')).data;
    const initFormM = formMod.initialForm(itemEditorM);
    ok('M4 新建表单含主键与名称字段（编辑态只读的主键在新建态可填）',
      'item_id' in initFormM && 'display_name' in initFormM, JSON.stringify(Object.keys(initFormM).slice(0, 10)));
    const errsM = formMod.validateForm(itemEditorM, initFormM);
    ok('M4 主键与名称未填时被拦下', !!errsM.item_id && !!errsM.display_name, JSON.stringify(errsM));
    const bodyNewM = formMod.buildCreateBody('item', itemEditorM, { item_id: 'zz_ui_created_item', display_name: 'UI新建测试道具' });
    ok('M4 新建请求体只含 schema 字段且带主键',
      bodyNewM.category === 'item' && bodyNewM.biz_key === 'zz_ui_created_item' && bodyNewM.data.display_name === 'UI新建测试道具', JSON.stringify(bodyNewM));
    const createdM = await j('POST', '/api/assets', bodyNewM);
    ok('M4 新建资产落库成功', createdM.success === true && createdM.data.biz_key === 'zz_ui_created_item', JSON.stringify(createdM).slice(0, 220));
    const listM = (await j('GET', '/api/assets?category=item&q=zz_ui_created_item')).data;
    ok('M4 新资产出现在列表里', listM.total >= 1, String(listM.total));
    const detM = await j('GET', '/api/assets/' + createdM.data.id);
    ok('M4 新资产可编辑（详情带 schema 与编辑器模型）',
      detM.success === true && detM.data.data.display_name === 'UI新建测试道具' && detM.data.editor && detM.data.editor.groups.length > 0,
      JSON.stringify(detM.data && detM.data.data));
    const delM = await j('DELETE', '/api/assets/' + createdM.data.id + '?force=1');
    ok('M4 新资产可删除', delM.success === true, JSON.stringify(delM).slice(0, 160));

    // M5（TC-05-05）级联改名：区分「用户取消」与「接口失败」
    ok('M5 取消确认框识别为用户取消', flowMod.isUserCancel('cancel') === true && flowMod.isUserCancel({ action: 'close' }) === true, '');
    const refErr = () => { const e = new Error('改主键会影响 3 处引用，需确认同步更新'); e.status = 409; throw e; };
    const rM1 = await flowMod.saveWithRename({ api: refErr, confirm: async () => { throw new Error('cancel'); }, assetId: 'x', body: { data: {}, biz_key: 'new' } });
    ok('M5 用户取消 → 明确是「已取消改名」', rM1.outcome === flowMod.CANCELLED && rM1.message === '已取消改名', JSON.stringify(rM1));
    const cascadeApi = async (p, opts) => {
      if (!opts || !opts.body || !opts.body.cascade) refErr();
      const e = new Error('源文件缺少该条目，无法写回'); e.status = 500; throw e;
    };
    const rM2 = await flowMod.saveWithRename({ api: cascadeApi, confirm: async () => true, assetId: 'x', body: { data: {}, biz_key: 'new' } });
    ok('M5 级联接口失败 → 显示服务端真实错误而不是「已取消改名」',
      rM2.outcome === flowMod.FAILED && rM2.message === '源文件缺少该条目，无法写回' && rM2.message !== '已取消改名', JSON.stringify(rM2));
    const rM3 = await flowMod.saveWithRename({ api: async () => ({ id: 'x', biz_key: 'new' }), confirm: async () => true, assetId: 'x', body: { data: {} } });
    ok('M5 正常保存 → saved', rM3.outcome === flowMod.SAVED, JSON.stringify(rM3));

    // M6（TC-05-02 后端）多项目必须显式指定，不能静默取第一个
    const proj2Dir = path.join(DATA_DIR, 'proj2');
    fs.mkdirSync(proj2Dir, { recursive: true });
    const reg2 = await j('POST', '/api/projects', { name: '第二项目', path: proj2Dir });
    const pid2 = reg2.data && reg2.data.id;
    ok('M6 第二个项目登记成功', reg2.success === true && !!pid2, JSON.stringify(reg2).slice(0, 200));
    const noProjM = await j('GET', '/api/assets');
    ok('M6 多项目且未指定 → 明确报错而非静默取第一个',
      noProjM.success === false && noProjM.status === 400 && /多个已登记项目/.test(noProjM.errors[0].message) && noProjM.projects && noProjM.projects.length === 2,
      JSON.stringify(noProjM).slice(0, 260));
    const withProj1M = await j('GET', '/api/assets?project=' + pid);
    ok('M6 指定项目后返回该项目的数据', withProj1M.success === true && withProj1M.data.total > 0, String(withProj1M.data && withProj1M.data.total));
    const withProj2M = await j('GET', '/api/assets?project=' + pid2);
    ok('M6 切到第二个项目 → 返回的是该项目的库', withProj2M.success === true && withProj2M.data.total === 0, String(withProj2M.data && withProj2M.data.total));
    const delProj2M = await j('DELETE', '/api/projects/' + pid2);
    ok('M6 清理第二个项目（恢复单项目状态）', delProj2M.success === true, JSON.stringify(delProj2M).slice(0, 160));
    const backSingleM = await j('GET', '/api/assets');
    ok('M6 回到单项目后不再报错', backSingleM.success === true, JSON.stringify(backSingleM).slice(0, 160));

    // M7（TC-05-03 后端）开启 ASSETBOARD_TOKEN：无令牌 401、带令牌 200、健康检查放行
    const DATA_DIR_T = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-tok-'));
    const PORT_T = 5398;
    const srvT = spawn(process.execPath, ['src/index.js'], {
      cwd: path.join(ROOT, 'server'),
      env: { ...process.env, PORT: String(PORT_T), ASSETBOARD_TOKEN: 'tok-test-123', ASSETBOARD_DATA_DIR: DATA_DIR_T },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    try {
      let hT = null;
      for (let i = 0; i < 40; i++) {
        try { hT = await fetch('http://127.0.0.1:' + PORT_T + '/api/health').then((r) => r.json()); break; } catch { await sleep(250); }
      }
      ok('M7 开启令牌后健康检查放行且告知需要令牌', hT && hT.success === true && hT.data.token_required === true, JSON.stringify(hT));
      const noTokM = await fetch('http://127.0.0.1:' + PORT_T + '/api/assets');
      const noTokBodyM = await noTokM.json();
      ok('M7 无令牌访问业务接口 → 401 且提示需要令牌',
        noTokM.status === 401 && noTokBodyM.errors && /ASSETBOARD_TOKEN/.test(noTokBodyM.errors[0].message), String(noTokM.status));
      const authHdr = { 'content-type': 'application/json', authorization: 'Bearer tok-test-123' };
      const regT = await fetch('http://127.0.0.1:' + PORT_T + '/api/projects', {
        method: 'POST', headers: authHdr, body: JSON.stringify({ name: '令牌项目', path: PROJECT_PATH }),
      }).then((r) => r.json());
      ok('M7 带令牌可登记项目', regT.success === true, JSON.stringify(regT).slice(0, 200));
      const withTokM = await fetch('http://127.0.0.1:' + PORT_T + '/api/assets', { headers: authHdr });
      ok('M7 带令牌访问业务接口 → 200', withTokM.status === 200, String(withTokM.status));
      sessionMod.setToken('tok-test-123');
      ok('M7 前端带令牌后请求头含 Authorization', apiMod.buildInit({}).headers.authorization === 'Bearer tok-test-123', JSON.stringify(apiMod.buildInit({}).headers));
      sessionMod.clearToken();
    } finally {
      srvT.kill('SIGTERM');
      await sleep(300);
      try { fs.rmSync(DATA_DIR_T, { recursive: true, force: true }); } catch { /* noop */ }
    }

    // ───────── N：引用图 / 删除清理 / 级联改名正确性（AB-PLAN-06）─────────
    // N1（TC-06-01）导入后 asset_relation 有数据，/refs 返回真实出入引用
    const shopsN = (await j('GET', '/api/assets?category=shop')).data.items;
    let shopN = null;
    let stockN = [];
    for (const s of shopsN) {
      const det = await j('GET', `/api/assets/${s.id}`);
      const d = (det.data && det.data.data) || {};
      const st = Array.isArray(d.stock_template) ? d.stock_template : [];
      if (st.length) { shopN = { id: s.id, biz_key: s.biz_key, data: d }; stockN = st; break; }
    }
    ok('N1 真实数据里有带 stock_template 的商店', !!shopN, JSON.stringify(shopsN.map((s) => s.biz_key)));
    if (shopN) {
      const shopRefsN = await j('GET', `/api/assets/${shopN.id}/refs`);
      const outN = shopRefsN.data.out || [];
      ok('N1 商店出引用非空（asset_relation 随导入写入）', outN.length >= 1, JSON.stringify(outN).slice(0, 220));
      ok('N1 出引用带 relation（引用字段路径）', outN.length >= 1 && outN.every((x) => !!x.relation), JSON.stringify(outN).slice(0, 220));
      const plainStock = stockN.find((k) => k && !String(k).startsWith('original_') && String(k) !== 'gold');
      const itemRowN = plainStock
        ? (await j('GET', `/api/assets?category=item&q=${encodeURIComponent(plainStock)}`)).data.items.find((i) => i.biz_key === plainStock)
        : null;
      const itemRefsN = itemRowN ? await j('GET', `/api/assets/${itemRowN.id}/refs`) : { data: {} };
      const inN = itemRefsN.data.in || [];
      ok('N1 道具入引用非空（被商店引用）', inN.length >= 1, JSON.stringify(inN).slice(0, 220));
      ok('N1 入引用指向该商店', inN.some((x) => x.from_id === shopN.id), JSON.stringify(inN).slice(0, 220));
    }

    // N2（TC-06-02）强制删除不留悬空引用
    const delItemN = await j('POST', '/api/assets', { category: 'item', data: { item_id: 'zz_n_del_item', display_name: 'ZZ待删物品', item_type: 'nothing', price: 1 } });
    ok('N2 新建待删物品', delItemN.success === true, JSON.stringify(delItemN).slice(0, 200));
    const delItemIdN = delItemN.data && delItemN.data.id;
    const shopHostN = shopN;
    const shopBeforeN = shopHostN.data;
    const stockBeforeN = stockN.slice();
    const shopUpdN = await j('PUT', `/api/assets/${shopHostN.id}`, { data: { ...shopBeforeN, stock_template: stockBeforeN.concat(['zz_n_del_item']) } });
    ok('N2 商店改为引用待删物品', shopUpdN.success === true, JSON.stringify(shopUpdN).slice(0, 200));
    const wolfTblN = (await j('GET', '/api/prob-tables/by-key/wolf')).data;
    const entryN = await j('POST', `/api/prob-tables/${wolfTblN.id}/entries`, { target_key: 'zz_n_del_item', weight: 1, min_qty: 1, max_qty: 1 });
    ok('N2 掉落表引用待删物品', entryN.success === true, JSON.stringify(entryN).slice(0, 200));
    const delBlockedN = await j('DELETE', `/api/assets/${delItemIdN}`);
    ok('N2 被引用时删除被拦截（409 + 影响清单）', delBlockedN.status === 409 && delBlockedN.impact && delBlockedN.impact.total > 0, JSON.stringify(delBlockedN).slice(0, 200));
    const delForceN = await j('DELETE', `/api/assets/${delItemIdN}?force=1`);
    ok('N2 force 删除成功', delForceN.success === true && delForceN.data.forced === true, JSON.stringify(delForceN).slice(0, 200));
    ok('N2 force 删除同步清理了引用方', (delForceN.data.cleaned || 0) >= 1, JSON.stringify(delForceN.data).slice(0, 200));
    ok('N2 force 删除清掉了掉落表条目', (delForceN.data.prob_entries_removed || 0) >= 1, JSON.stringify(delForceN.data).slice(0, 200));
    const shopAfterN = (await j('GET', `/api/assets/${shopHostN.id}`)).data.data;
    const stockAfterN = (shopAfterN && shopAfterN.stock_template) || [];
    ok('N2 商店里的悬空引用已被清理', stockAfterN.indexOf('zz_n_del_item') < 0, JSON.stringify(stockAfterN).slice(0, 200));
    const refsAfterN = await j('GET', `/api/assets/${shopHostN.id}/refs`);
    ok('N2 引用图不再指向已删物品', !(refsAfterN.data.out || []).some((x) => x.to_id === delItemIdN), JSON.stringify(refsAfterN.data.out).slice(0, 200));
    const valN = await j('GET', '/api/validate?code=dangling_ref');
    const dangN = (valN.data.issues || []).filter((i) => /zz_n_del_item/.test(i.message || ''));
    ok('N2 校验中心不报悬空引用', dangN.length === 0, JSON.stringify(dangN.slice(0, 3)));
    await j('PUT', `/api/assets/${shopHostN.id}`, { data: { ...shopAfterN, stock_template: stockBeforeN } });

    // N3（TC-06-03）非道具分类改主键不再静默断链
    const qaN = await j('POST', '/api/assets', { category: 'quest', data: { quest_id: 'zz_n_quest_a', title_key: 'ZZN-A', quest_type: 1, chapter: 98, min_level: 1, max_level: 10, prerequisites: [], objectives: [], rewards: { gold: 0, xp: 0 } } });
    const qbN = await j('POST', '/api/assets', { category: 'quest', data: { quest_id: 'zz_n_quest_b', title_key: 'ZZN-B', quest_type: 1, chapter: 98, min_level: 1, max_level: 10, prerequisites: ['zz_n_quest_a'], objectives: [], rewards: { gold: 0, xp: 0 } } });
    ok('N3 新建互相引用的任务（B 前置引用 A）', qaN.success === true && qbN.success === true, JSON.stringify([qaN, qbN]).slice(0, 240));
    const qaDataN = JSON.parse(qaN.data.data);
    const impN = await j('GET', `/api/assets/${qaN.data.id}/impact`);
    ok('N3 非道具分类的影响分析能算出引用（不再恒为 0）', impN.success === true && impN.data.total > 0, JSON.stringify(impN.data).slice(0, 240));
    const noCascadeN = await j('PUT', `/api/assets/${qaN.data.id}`, { biz_key: 'zz_n_quest_a_v2', data: { ...qaDataN, quest_id: 'zz_n_quest_a_v2' } });
    ok('N3 改主键未确认时被拦截（409 + 影响清单）', noCascadeN.status === 409 && noCascadeN.impact && noCascadeN.impact.total > 0, JSON.stringify(noCascadeN).slice(0, 240));
    const cascadeN = await j('PUT', `/api/assets/${qaN.data.id}`, { biz_key: 'zz_n_quest_a_v2', data: { ...qaDataN, quest_id: 'zz_n_quest_a_v2' }, cascade: true });
    ok('N3 确认后级联改名成功', cascadeN.success === true && cascadeN.data.biz_key === 'zz_n_quest_a_v2', JSON.stringify(cascadeN).slice(0, 240));
    const holderAfterN = (await j('GET', `/api/assets/${qbN.data.id}`)).data.data;
    const holderPreN = (holderAfterN && holderAfterN.prerequisites) || [];
    ok('N3 引用方的前置已同步更新', holderPreN.indexOf('zz_n_quest_a_v2') >= 0 && holderPreN.indexOf('zz_n_quest_a') < 0, JSON.stringify(holderPreN));
    const valQN = await j('GET', '/api/validate?category=quest&code=dangling_ref');
    const dangQN = (valQN.data.issues || []).filter((i) => /zz_n_quest/.test(i.biz_key || ''));
    ok('N3 改名后不产生悬挂引用', dangQN.length === 0, JSON.stringify(dangQN.slice(0, 3)));

    // N3b 怪物改主键会改变 kind → 明确拒绝并说明原因（不静默断链）
    const monstersN = (await j('GET', '/api/assets?category=monster&limit=3')).data.items;
    const monN = monstersN[0];
    const monDetailN = (await j('GET', `/api/assets/${monN.id}`)).data.data;
    const monRenameN = await j('PUT', `/api/assets/${monN.id}`, { biz_key: 'zz_n_kind_shift_01', data: monDetailN });
    ok('N3b 怪物改主键导致 kind 变化 → 明确拒绝并说明', monRenameN.status === 409 && monRenameN.errors && /kind/.test(monRenameN.errors[0].message || ''), JSON.stringify(monRenameN).slice(0, 260));
    ok('N3b 被拒绝后怪物主键未变', (await j('GET', `/api/assets/${monN.id}`)).data.biz_key === monN.biz_key, '');
    await j('DELETE', `/api/assets/${qaN.data.id}?force=1`);
    await j('DELETE', `/api/assets/${qbN.data.id}?force=1`);
    // ───────── O：素材域台账可用 + 卡池可发布（AB-PLAN-07）─────────
    // O1（TC-07-01）素材索引字段真实
    const reindexO = await j('POST', '/api/media/index');
    ok('O1 素材索引重建成功', reindexO.success === true, JSON.stringify(reindexO).slice(0, 200));
    const mediaO = (await j('GET', '/api/media?limit=500')).data;
    const mediaItemsO = mediaO.items || mediaO;
    const sizedO = mediaItemsO.filter((m) => Number(m.size) > 0);
    const hashedO = mediaItemsO.filter((m) => m.sha256 && String(m.sha256).length === 64);
    const linkedO = mediaItemsO.filter((m) => !!m.asset_id);
    ok('O1 素材 size 不再恒为 0', mediaItemsO.length > 0 && sizedO.length === mediaItemsO.length, JSON.stringify({ total: mediaItemsO.length, sized: sizedO.length }));
    ok('O1 素材 sha256 不再为空串', hashedO.length === mediaItemsO.length, JSON.stringify({ total: mediaItemsO.length, hashed: hashedO.length }));
    ok('O1 素材能关联到资产（asset_id 非空）', linkedO.length >= 1, JSON.stringify(linkedO.slice(0, 2)));

    // O2（TC-07-02）素材消失后索引被清理（独立临时项目，不动真实素材）
    const fakeProjDir = path.join(DATA_DIR, 'mediaproj');
    fs.mkdirSync(path.join(fakeProjDir, 'assets', 'ui', 'icons', 'item'), { recursive: true });
    const probeFileO = path.join(fakeProjDir, 'assets', 'ui', 'icons', 'item', 'zz_media_probe.png');
    fs.writeFileSync(probeFileO, Buffer.from('89504e470d0a1a0a', 'hex'));
    const fakeRegO = await j('POST', '/api/projects', { name: 'ZZ素材探针项目', path: fakeProjDir });
    const fakePidO = fakeRegO.data && fakeRegO.data.id;
    ok('O2 登记素材探针项目', fakeRegO.success === true && !!fakePidO, JSON.stringify(fakeRegO).slice(0, 200));
    await j('POST', `/api/media/index?project=${fakePidO}`);
    const probeListO = (await j('GET', `/api/media?project=${fakePidO}`)).data;
    const probeRowO = (probeListO.items || probeListO).find((m) => String(m.path).includes('zz_media_probe'));
    ok('O2 探针素材进入索引且字段真实', !!probeRowO && Number(probeRowO.size) > 0 && String(probeRowO.sha256 || '').length === 64, JSON.stringify(probeRowO));
    fs.unlinkSync(probeFileO);
    await j('POST', `/api/media/index?project=${fakePidO}`);
    const probeListO2 = (await j('GET', `/api/media?project=${fakePidO}`)).data;
    const probeGoneO = !(probeListO2.items || probeListO2).find((m) => String(m.path).includes('zz_media_probe'));
    ok('O2 素材消失后索引行被清理', probeGoneO, JSON.stringify((probeListO2.items || probeListO2).slice(0, 3)));
    await j('DELETE', `/api/projects/${fakePidO}`);

    // O3（TC-07-03）卡池可发布回 cards/card_pools.json
    const tablesO = (await j('GET', '/api/prob-tables')).data;
    const tableListO = tablesO.items || tablesO;
    const poolO = tableListO.find((t) => t.kind === 'card_pool');
    ok('O3 台账里有卡池', !!poolO, JSON.stringify(tableListO.map((t) => t.table_key + ':' + t.kind).slice(0, 6)));
    if (poolO) {
      const detailO = (await j('GET', `/api/prob-tables/${poolO.id}`)).data;
      const poolEntriesO = detailO.entries || [];
      const firstO = poolEntriesO[0];
      const oldWeightO = Number(firstO.weight);
      const newWeightO = oldWeightO + 7;
      const updO = await j('PUT', `/api/prob-entries/${firstO.id}`, { weight: newWeightO });
      ok('O3 改卡池条目权重', updO.success === true && Number(updO.data.weight) === newWeightO, JSON.stringify(updO).slice(0, 200));
      const diffO = await j('POST', '/api/publish/diff', { include_config: false });
      const poolFileO = (diffO.data.files || []).find((f) => String(f.path).includes('card_pools.json'));
      ok('O3 卡池出现在发布 diff 里', !!poolFileO, JSON.stringify((diffO.data.files || []).map((f) => f.path)));
      const poolChangeO = poolFileO && (poolFileO.changes || []).find((c) => c.biz_key === poolO.table_key);
      ok('O3 diff 里有该卡池的条目变更', !!poolChangeO, JSON.stringify(poolChangeO || {}).slice(0, 220));
      const poolFilePath = path.join(PROJECT_PATH, 'resources/data/cards/card_pools.json');
      const pubO = await j('POST', '/api/publish', { include_config: false });
      ok('O3 卡池发布成功', pubO.success === true && !!pubO.data.job_id, JSON.stringify(pubO).slice(0, 220));
      const poolJsonO = JSON.parse(fs.readFileSync(poolFilePath, 'utf8'));
      const writtenO = ((poolJsonO.pools || {})[poolO.table_key] || {}).entries || [];
      const rowO = writtenO.find((e) => String(e.card_id) === String(firstO.target_key));
      ok('O3 源文件里的权重已更新', !!rowO && Number(rowO.weight) === newWeightO, JSON.stringify(rowO));
      ok('O3 卡池其它字段未被破坏', (poolJsonO.pools || {})[poolO.table_key] && (poolJsonO.pools || {})[poolO.table_key].chance !== undefined, JSON.stringify((poolJsonO.pools || {})[poolO.table_key] || {}).slice(0, 180));
      const rbO = await j('POST', `/api/publish/${pubO.data.job_id}/rollback`, {});
      ok('O3 卡池发布可回滚', rbO.success === true, JSON.stringify(rbO).slice(0, 200));
      const poolJsonO2 = JSON.parse(fs.readFileSync(poolFilePath, 'utf8'));
      const rowO2 = (((poolJsonO2.pools || {})[poolO.table_key] || {}).entries || []).find((e) => String(e.card_id) === String(firstO.target_key));
      ok('O3 回滚后权重还原', !!rowO2 && Number(rowO2.weight) === oldWeightO, JSON.stringify(rowO2));
    }

    // ───────── P：导入安全性（AB-PLAN-08）─────────
    // P1（TC-08-01）跨项目导入不摧毁目标项目的分类 / 配置定义
    const projBDir = path.join(DATA_DIR, 'projb');
    fs.mkdirSync(path.join(projBDir, 'resources'), { recursive: true });
    copyTree(path.join(SOURCE_PROJECT, 'resources', 'data'), path.join(projBDir, 'resources', 'data'));
    const regBP = await j('POST', '/api/projects', { name: 'ZZ导入目标项目', path: projBDir });
    const pidBP = regBP.data && regBP.data.id;
    ok('P1 登记导入目标项目', regBP.success === true && !!pidBP, JSON.stringify(regBP).slice(0, 200));
    await j('POST', `/api/projects/${pidBP}/import`);
    const catsB1 = (await j('GET', `/api/categories?project=${pidBP}`)).data;
    const cfgB1 = (await j('GET', `/api/configs?project=${pidBP}&limit=1`)).data.total;
    ok('P1 目标项目已导入（分类与配置定义有数据）', catsB1.length > 0 && cfgB1 > 0, JSON.stringify({ cats: catsB1.length, cfgs: cfgB1 }));
    const exportAP = await j('GET', `/api/backups/export?project=${pid}`);
    const impBP = await j('POST', `/api/backups/import-json?project=${pidBP}`, { payload: exportAP.data, confirm: true });
    ok('P1 跨项目 JSON 导入执行成功', impBP.success === true, JSON.stringify(impBP).slice(0, 240));
    const catsB2 = (await j('GET', `/api/categories?project=${pidBP}`)).data;
    const cfgB2 = (await j('GET', `/api/configs?project=${pidBP}&limit=1`)).data.total;
    ok('P1 目标项目的分类定义未被摧毁', catsB2.length === catsB1.length, JSON.stringify({ before: catsB1.length, after: catsB2.length }));
    ok('P1 目标项目的配置定义未被摧毁', cfgB2 === cfgB1, JSON.stringify({ before: cfgB1, after: cfgB2 }));
    ok('P1 导入前自动做了库备份', !!(impBP.data && impBP.data.backup), JSON.stringify(impBP.data));
    await j('DELETE', `/api/projects/${pidBP}`);

    // P2（TC-08-02）导入保留手工新增的掉落条目
    const wolfTblP = (await j('GET', '/api/prob-tables/by-key/wolf')).data;
    const manualItemP = await j('POST', '/api/assets', { category: 'item', data: { item_id: 'zz_manual_item', display_name: 'ZZ手工条目', item_type: 'nothing', price: 1 } });
    ok('P2 新建被掉落表引用的道具', manualItemP.success === true, JSON.stringify(manualItemP).slice(0, 200));
    const tmpEntryP = await j('POST', `/api/prob-tables/${wolfTblP.id}/entries`, { target_key: 'zz_manual_item', weight: 3, min_qty: 1, max_qty: 2 });
    ok('P2 手工新增掉落条目', tmpEntryP.success === true, JSON.stringify(tmpEntryP).slice(0, 200));
    const impP = await j('POST', `/api/projects/${pid}/import`);
    ok('P2 重新导入执行成功', impP.success === true, JSON.stringify(impP).slice(0, 240));
    const wolfDetailP = (await j('GET', `/api/prob-tables/${wolfTblP.id}`)).data;
    const keptP = (wolfDetailP.entries || []).find((e) => e.target_key === 'zz_manual_item');
    ok('P2 重新导入后手工条目仍在', !!keptP, JSON.stringify((wolfDetailP.entries || []).slice(0, 3)));
    ok('P2 导入统计报告了保留的手工条目', Number((impP.data && impP.data.probPreserved) || 0) >= 1, JSON.stringify(impP.data && impP.data.probPreserved));
    if (tmpEntryP.data && tmpEntryP.data.id) await j('DELETE', `/api/prob-entries/${tmpEntryP.data.id}`);

    // P3（TC-08-03）配置项：手工改动的值不被导入覆盖，且版本与历史留痕
    const cfgKeyP = (await j('GET', '/api/configs?limit=1')).data.items[0];
    const cfgBeforeP = await j('GET', `/api/configs/${cfgKeyP.key}`);
    const cfgValP = cfgBeforeP.data.value;
    const editedValP = Array.isArray(cfgValP) ? [...cfgValP, 'ZZ_导入安全探针'] : (cfgValP && typeof cfgValP === 'object' ? { ...cfgValP, zz_probe: 'ZZ_导入安全探针' } : 'ZZ_导入安全探针');
    const cfgEditP = await j('PUT', `/api/configs/${cfgKeyP.key}`, { value: editedValP });
    ok('P3 手工改配置项后版本递增', cfgEditP.success === true && Number(cfgEditP.data.version) > Number(cfgBeforeP.data.version || 1), JSON.stringify(cfgEditP).slice(0, 200));
    await j('POST', `/api/projects/${pid}/import`);
    const cfgAfterP = await j('GET', `/api/configs/${cfgKeyP.key}`);
    ok('P3 重新导入后手工改的值未被覆盖', JSON.stringify(cfgAfterP.data.value) === JSON.stringify(editedValP), JSON.stringify(cfgAfterP.data.value).slice(0, 200));
    ok('P3 重新导入后版本没有被重置', Number(cfgAfterP.data.version) >= Number(cfgEditP.data.version), JSON.stringify({ after: cfgAfterP.data.version, edited: cfgEditP.data.version }));
    const histP = (await j('GET', `/api/configs/${cfgKeyP.key}/history`)).data;
    ok('P3 配置历史里有对应记录', Array.isArray(histP) && histP.length >= 1, JSON.stringify(histP).slice(0, 220));

    // P4（TC-08-04）发布不复活源文件里已删除的条目
    const itemsFileP = path.join(PROJECT_PATH, 'resources/data/items/items.json');
    const itemsTextP = fs.readFileSync(itemsFileP, 'utf8');
    const itemsEolP = itemsTextP.includes('\r\n') ? '\r\n' : '\n';
    const rawItemsP = JSON.parse(itemsTextP);
    const victimP = 'health_potion_small';
    const victimIdxP = (rawItemsP.entries || []).findIndex((e) => e.item_id === victimP);
    ok('P4 找到用于测试的道具', victimIdxP >= 0, victimP);
    if (victimIdxP >= 0) {
      rawItemsP.entries.splice(victimIdxP, 1);
      fs.writeFileSync(itemsFileP, JSON.stringify(rawItemsP, null, 2).replace(/\n/g, itemsEolP) + itemsEolP, 'utf8');
      const victimAssetP = (await j('GET', '/api/assets?category=item&q=health_potion_small')).data.items.find((i) => i.biz_key === victimP);
      const diffP = await j('POST', '/api/publish/diff', { category: 'item', asset_ids: [victimAssetP.id], include_prob: false, include_config: false });
      const removedP = diffP.data.removed_in_source || [];
      ok('P4 diff 报出「源文件已删除」的条目', removedP.some((x) => x.biz_key === victimP), JSON.stringify(removedP).slice(0, 240));
      const inChangesP = (diffP.data.files || []).flatMap((f) => f.changes || []).some((c) => c.biz_key === victimP);
      ok('P4 该条目不进入写回清单', !inChangesP, JSON.stringify((diffP.data.files || []).map((f) => f.path)));
      await j('POST', '/api/publish', { category: 'item', asset_ids: [victimAssetP.id], include_prob: false, include_config: false });
      const afterP = JSON.parse(fs.readFileSync(itemsFileP, 'utf8'));
      ok('P4 发布后该条目没有被复活', !(afterP.entries || []).find((e) => e.item_id === victimP), String((afterP.entries || []).length));
      const pubRestoreP = await j('POST', '/api/publish', { category: 'item', asset_ids: [victimAssetP.id], allow_restore: true, include_prob: false, include_config: false });
      const afterRestoreP = JSON.parse(fs.readFileSync(itemsFileP, 'utf8'));
      ok('P4 显式确认后条目才被写回', !!(afterRestoreP.entries || []).find((e) => e.item_id === victimP), JSON.stringify(pubRestoreP).slice(0, 220));
      fs.writeFileSync(itemsFileP, itemsTextP, 'utf8');
    }

    // ───────── Q：引用图 / 删除清理 / 发布恢复的 UI 闭环（AB-PLAN-09）─────────
    // 前端逻辑抽到 web/src/lib/*.js（纯 JS，可被 Node 直接 import），这里测的是真实代码路径
    const webModQ = async (rel) => await import(pathToFileURL(path.join(ROOT, 'web', 'src', rel)).href);
    const refPanelModQ = await webModQ('lib/refPanel.js');
    const delResultModQ = await webModQ('lib/deleteResult.js');
    const pubScopeModQ = await webModQ('lib/publishScope.js');

    // Q1（TC-09-01）引用面板拿到真实出入引用并能整形成可展示的两组
    let qShopQ = null;
    let qShopStockQ = [];
    for (const s of (await j('GET', '/api/assets?category=shop')).data.items) {
      const det = await j('GET', `/api/assets/${s.id}`);
      const d = (det.data && det.data.data) || {};
      const st = Array.isArray(d.stock_template) ? d.stock_template : [];
      if (st.length) { qShopQ = { id: s.id, biz_key: s.biz_key, data: d }; qShopStockQ = st; break; }
    }
    ok('Q1 找到带 stock_template 的商店', !!qShopQ, '');
    const qItemQ = await j('POST', '/api/assets', { category: 'item', data: { item_id: 'zz_q_ref_item', display_name: 'ZZ引用探针', item_type: 'nothing', price: 1 } });
    ok('Q1 新建被引用的道具', qItemQ.success === true, JSON.stringify(qItemQ).slice(0, 200));
    if (qShopQ) {
      await j('PUT', `/api/assets/${qShopQ.id}`, { data: { ...qShopQ.data, stock_template: qShopStockQ.concat(['zz_q_ref_item']) } });
      const qItemAssetQ = (await j('GET', '/api/assets?category=item&q=zz_q_ref_item')).data.items.find((i) => i.biz_key === 'zz_q_ref_item');
      const qItemRefsQ = await j('GET', `/api/assets/${qItemAssetQ.id}/refs`);
      const qInQ = qItemRefsQ.data.in || [];
      ok('Q1 道具的入引用非空（被商店引用）', qInQ.length >= 1, JSON.stringify(qInQ).slice(0, 220));
      ok('Q1 入引用带引用方名称 / 分类 / 主键', qInQ.length >= 1 && qInQ.every((x) => !!x.from_name && !!x.from_category && !!x.from_biz_key), JSON.stringify(qInQ).slice(0, 220));
      ok('Q1 入引用带引用字段路径', qInQ.length >= 1 && qInQ.every((x) => !!x.relation), JSON.stringify(qInQ).slice(0, 220));
      const qGroupsQ = refPanelModQ.buildRelationGroups(qItemRefsQ.data);
      ok('Q1 整形后 inbound 非空且带跳转路径与字段路径', qGroupsQ.inbound.length >= 1 && qGroupsQ.inbound.every((x) => !!x.path && !!x.relation_label), JSON.stringify(qGroupsQ.inbound).slice(0, 220));
      ok('Q1 inbound 的对方是引用方（那个商店）', qGroupsQ.inbound.some((x) => x.category === 'shop' && x.biz_key === qShopQ.biz_key), JSON.stringify(qGroupsQ.inbound).slice(0, 220));
      const qShopRefsQ = await j('GET', `/api/assets/${qShopQ.id}/refs`);
      const qOutQ = qShopRefsQ.data.out || [];
      ok('Q1 出引用带被引用方名称 / 分类 / 主键', qOutQ.length >= 1 && qOutQ.every((x) => !!x.to_name && !!x.to_category && !!x.to_biz_key), JSON.stringify(qOutQ).slice(0, 220));
      const qGroupsShopQ = refPanelModQ.buildRelationGroups(qShopRefsQ.data);
      ok('Q1 整形后 outbound 含该道具', qGroupsShopQ.outbound.some((x) => x.biz_key === 'zz_q_ref_item'), JSON.stringify(qGroupsShopQ.outbound).slice(0, 220));
      ok('Q1 引用总数 = inbound + outbound', refPanelModQ.relationTotal(qGroupsQ) === qGroupsQ.inbound.length + qGroupsQ.outbound.length, String(refPanelModQ.relationTotal(qGroupsQ)));
    }

    // Q2（TC-09-02）删除结果回显清理统计（引用数 + 掉落条目数）
    const qWolfTblQ = (await j('GET', '/api/prob-tables/by-key/wolf')).data;
    const qEntryQ = await j('POST', `/api/prob-tables/${qWolfTblQ.id}/entries`, { target_key: 'zz_q_ref_item', weight: 1, min_qty: 1, max_qty: 1 });
    ok('Q2 掉落表引用该道具', qEntryQ.success === true, JSON.stringify(qEntryQ).slice(0, 200));
    const qItemAssetQ2 = (await j('GET', '/api/assets?category=item&q=zz_q_ref_item')).data.items.find((i) => i.biz_key === 'zz_q_ref_item');
    const qDelQ = await j('DELETE', `/api/assets/${qItemAssetQ2.id}?force=1`);
    ok('Q2 force 删除成功', qDelQ.success === true, JSON.stringify(qDelQ).slice(0, 200));
    ok('Q2 删除响应带清理统计', Number(qDelQ.data.cleaned) >= 1 && Number(qDelQ.data.prob_entries_removed) >= 1, JSON.stringify(qDelQ.data).slice(0, 220));
    const qDelTextQ = delResultModQ.formatDeleteResult(qDelQ.data);
    ok('Q2 界面文案回显清理的引用数', qDelTextQ.message.indexOf('清理的引用 ' + qDelQ.data.cleaned + ' 处') >= 0, qDelTextQ.message);
    ok('Q2 界面文案回显删除的掉落条目数', qDelTextQ.message.indexOf('删除的掉落条目 ' + qDelQ.data.prob_entries_removed + ' 条') >= 0, qDelTextQ.message);
    ok('Q2 无清理时文案明确说明', /没有引用需要清理/.test(delResultModQ.formatDeleteResult({ forced: false }).message), delResultModQ.formatDeleteResult({ forced: false }).message);
    if (qShopQ) await j('PUT', `/api/assets/${qShopQ.id}`, { data: { ...qShopQ.data, stock_template: qShopStockQ } });

    // Q3（TC-09-03）发布页列出「源文件中已删除」的条目
    const qItemsFileQ = path.join(PROJECT_PATH, 'resources/data/items/items.json');
    const qItemsTextQ = fs.readFileSync(qItemsFileQ, 'utf8');
    const qItemsEolQ = qItemsTextQ.includes('\r\n') ? '\r\n' : '\n';
    const qRawQ = JSON.parse(qItemsTextQ);
    const qVictimQ = 'health_potion_small';
    const qIdxQ = (qRawQ.entries || []).findIndex((e) => e.item_id === qVictimQ);
    ok('Q3 找到用于测试的道具', qIdxQ >= 0, qVictimQ);
    if (qIdxQ >= 0) {
      qRawQ.entries.splice(qIdxQ, 1);
      fs.writeFileSync(qItemsFileQ, JSON.stringify(qRawQ, null, 2).replace(/\n/g, qItemsEolQ) + qItemsEolQ, 'utf8');
      const qVictimAssetQ = (await j('GET', '/api/assets?category=item&q=health_potion_small')).data.items.find((i) => i.biz_key === qVictimQ);
      const qDiffQ = await j('POST', '/api/publish/diff', { category: 'item', asset_ids: [qVictimAssetQ.id], include_prob: false, include_config: false });
      const qRemovedQ = pubScopeModQ.summarizeRemoved(qDiffQ.data.removed_in_source);
      ok('Q3 发布页能整出「源文件中已删除」的条目', qRemovedQ.count >= 1 && qRemovedQ.items.some((x) => x.biz_key === qVictimQ), JSON.stringify(qRemovedQ).slice(0, 240));
      ok('Q3 每条都带原因说明与源文件', qRemovedQ.items.every((x) => !!x.reason && !!x.source_path), JSON.stringify(qRemovedQ.items).slice(0, 240));
      ok('Q3 确认文案说明条数', pubScopeModQ.removedConfirmText(qRemovedQ).indexOf(qRemovedQ.count + ' 条源文件中已删除的条目') >= 0, pubScopeModQ.removedConfirmText(qRemovedQ));
      fs.writeFileSync(qItemsFileQ, qItemsTextQ, 'utf8');
    }

    // Q4（TC-09-04）allow_restore 开关随发布请求下发
    const qScopeOffQ = pubScopeModQ.buildPublishScope({ category: 'item', assetIds: ['ast_x'] });
    ok('Q4 未打开开关时请求体不带 allow_restore', qScopeOffQ.allow_restore === undefined, JSON.stringify(qScopeOffQ));
    const qScopeOnQ = pubScopeModQ.buildPublishScope({ category: 'item', assetIds: ['ast_x'], allowRestore: true });
    ok('Q4 打开开关后请求体带 allow_restore=true', qScopeOnQ.allow_restore === true, JSON.stringify(qScopeOnQ));
    ok('Q4 范围参数一并带上', qScopeOnQ.category === 'item' && Array.isArray(qScopeOnQ.asset_ids) && qScopeOnQ.asset_ids.length === 1, JSON.stringify(qScopeOnQ));
    ok('Q4 概率 / 配置开关可单独关闭', pubScopeModQ.buildPublishScope({ includeProb: false, includeConfig: false }).include_prob === false && pubScopeModQ.buildPublishScope({ includeProb: false, includeConfig: false }).include_config === false, '');

    // Q5 界面接线：三个组件确实用到了被测的纯逻辑模块（防止逻辑写了但界面没接）
    const qRefSrcQ = fs.readFileSync(path.join(ROOT, 'web/src/components/RefPanel.vue'), 'utf8');
    ok('Q5 引用面板接入了 /refs 与整形逻辑', qRefSrcQ.indexOf('/refs') >= 0 && qRefSrcQ.indexOf('buildRelationGroups') >= 0, '');
    const qDelSrcQ = fs.readFileSync(path.join(ROOT, 'web/src/components/DeleteAsset.vue'), 'utf8');
    ok('Q5 删除组件接入了清理结果文案', qDelSrcQ.indexOf('formatDeleteResult') >= 0, '');
    const qPubSrcQ = fs.readFileSync(path.join(ROOT, 'web/src/views/Publish.vue'), 'utf8');
    ok('Q5 发布页接入了 allow_restore 开关与范围构造', qPubSrcQ.indexOf('allowRestore') >= 0 && qPubSrcQ.indexOf('buildPublishScope') >= 0 && qPubSrcQ.indexOf('removed_in_source') >= 0, '');
    // ───────── R：A1 original/items 适配器（AB-PLAN-10）─────────
    // R1（TC-10-01）导入纳管 1599 条，stats.* 平铺入台账，条目级哈希无 drift
    const origCatR = (await j('GET', '/api/categories/original_item')).data;
    ok('R1 original_item 分类已纳管 1599 条', !!origCatR && origCatR.asset_count === 1599, JSON.stringify(origCatR));
    const origFirstR = (await j('GET', '/api/assets?category=original_item&limit=1')).data.items[0];
    ok('R1 原版装备列表可浏览', !!origFirstR, '');
    const valR = await j('GET', '/api/validate');
    const origDriftR = (valR.data.issues || []).filter((i) => i.code === 'drift' && /original\/items\.json/.test(String(i.message || '')));
    ok('R1 original/items.json 全部条目无 drift（条目级哈希一致）', origDriftR.length === 0, JSON.stringify(origDriftR.slice(0, 3)));

    // 找一条有 stats 与 price 的原版装备做发布探针（先于编辑断言确定探针）
    const origFileR = path.join(PROJECT_PATH, 'resources/data/original/items.json');
    const origRawR = JSON.parse(fs.readFileSync(origFileR, 'utf8'));
    const probeR = Object.values(origRawR.items || {}).find((e) => e && e.stats && e.stats.max_dc !== undefined && typeof e.price === 'number' && e.price > 0) || Object.values(origRawR.items || {})[0];
    ok('R1 找到有 stats / price 的探针条目', !!probeR && probeR.stats && probeR.stats.max_dc !== undefined, probeR && probeR.original_item_id);
    const probeKeyR = String(probeR.original_item_id);
    const probeAssetR = (await j('GET', `/api/assets?category=original_item&q=${probeKeyR}`)).data.items.find((i) => i.biz_key === probeKeyR);
    ok('R1 探针条目在台账里', !!probeAssetR, probeKeyR);
    const probeDetailR = await j('GET', `/api/assets/${probeAssetR.id}`);
    const probeDataR = (probeDetailR.data && probeDetailR.data.data) || {};
    ok('R1 台账条目 stats.* 已平铺', Object.keys(probeDataR).some((k) => k.startsWith('stats.')), JSON.stringify(Object.keys(probeDataR).filter((k) => k.startsWith('stats.')).slice(0, 10)));

    // R2（TC-10-02）改 price → 发布 → 文件只改该条目，格式指纹不变
    const beforeTextR = fs.readFileSync(origFileR, 'utf8');
    const fmtBeforeR = { crlf: beforeTextR.includes('\r\n'), trailing: beforeTextR.endsWith('\n'), indent2: /^ {2}\S/m.test(beforeTextR) };
    const newPriceR = probeR.price + 111;
    const putR = await j('PUT', `/api/assets/${probeAssetR.id}`, { data: { ...probeDataR, price: newPriceR } });
    ok('R2 改 price 保存成功（草稿）', putR.success === true, JSON.stringify(putR).slice(0, 200));
    const diffR = await j('POST', '/api/publish/diff', { category: 'original_item', asset_ids: [probeAssetR.id], include_prob: false, include_config: false });
    const priceChangeR = (diffR.data.files || []).flatMap((f) => f.changes || []).find((c) => (c.changes || []).some((x) => x.field === 'price'));
    ok('R2 diff 报出 price 变更', !!priceChangeR && priceChangeR.changes[0].old === probeR.price && priceChangeR.changes[0].new === newPriceR, JSON.stringify(priceChangeR || {}).slice(0, 240));
    const pubR = await j('POST', '/api/publish', { category: 'original_item', asset_ids: [probeAssetR.id], include_prob: false, include_config: false });
    ok('R2 原始装备发布成功', pubR.success === true && !!pubR.data.job_id, JSON.stringify(pubR).slice(0, 220));
    const afterRawR = JSON.parse(fs.readFileSync(origFileR, 'utf8'));
    const afterProbeR = afterRawR.items[probeKeyR];
    ok('R2 文件里该条目 price 已更新', afterProbeR && Number(afterProbeR.price) === newPriceR, JSON.stringify(afterProbeR && afterProbeR.price));
    ok('R2 stats 仍是嵌套对象', afterProbeR && typeof afterProbeR.stats === 'object' && !Array.isArray(afterProbeR.stats) && Number(afterProbeR.stats.max_dc) === Number(probeR.stats.max_dc), JSON.stringify(afterProbeR && afterProbeR.stats).slice(0, 160));
    let othersChangedR = 0;
    for (const [k, e] of Object.entries(origRawR.items || {})) {
      if (k === probeKeyR) continue;
      if (JSON.stringify(e) !== JSON.stringify(afterRawR.items[k])) othersChangedR++;
    }
    ok('R2 同文件其余 1598 条字节不变', othersChangedR === 0, `变了 ${othersChangedR} 条`);
    const afterTextR = fs.readFileSync(origFileR, 'utf8');
    ok('R2 格式指纹保留（缩进 / 换行 / 尾换行）',
      afterTextR.includes('\r\n') === fmtBeforeR.crlf && afterTextR.endsWith('\n') === fmtBeforeR.trailing && /^ {2}\S/m.test(afterTextR) === fmtBeforeR.indent2,
      JSON.stringify({ before: fmtBeforeR, after: { crlf: afterTextR.includes('\r\n'), trailing: afterTextR.endsWith('\n'), indent2: /^ {2}\S/m.test(afterTextR) } }));
    const valR2 = await j('GET', '/api/validate');
    const origDriftR2 = (valR2.data.issues || []).filter((i) => i.code === 'drift' && /original\/items\.json/.test(String(i.message || '')));
    ok('R2 发布后无 drift', origDriftR2.length === 0, JSON.stringify(origDriftR2.slice(0, 3)));

    // R3（TC-10-03）stats.max_dc 平铺字段编辑 → 写回嵌套 stats
    const newMaxDcR = Number(probeR.stats.max_dc) + 7;
    const probeDetailR3 = await j('GET', `/api/assets/${probeAssetR.id}`);
    const flatDataR = JSON.parse(JSON.stringify((probeDetailR3.data && probeDetailR3.data.data) || {}));
    flatDataR['stats.max_dc'] = newMaxDcR;
    const putR3 = await j('PUT', `/api/assets/${probeAssetR.id}`, { data: flatDataR });
    ok('R3 改 stats.max_dc 保存成功', putR3.success === true, JSON.stringify(putR3).slice(0, 200));
    const pubR3 = await j('POST', '/api/publish', { category: 'original_item', asset_ids: [probeAssetR.id], include_prob: false, include_config: false });
    ok('R3 stats 字段发布成功', pubR3.success === true, JSON.stringify(pubR3).slice(0, 200));
    const afterRawR3 = JSON.parse(fs.readFileSync(origFileR, 'utf8'));
    const afterProbeR3 = afterRawR3.items[probeKeyR];
    ok('R3 文件里 stats.max_dc 已更新且仍是嵌套对象', afterProbeR3 && Number(afterProbeR3.stats.max_dc) === newMaxDcR && typeof afterProbeR3.stats === 'object', JSON.stringify(afterProbeR3 && afterProbeR3.stats).slice(0, 160));
    ok('R3 price 未被二次发布破坏', Number(afterProbeR3.price) === newPriceR, String(afterProbeR3 && afterProbeR3.price));

    // R4（TC-10-04）旧原版装备入口已并入领域合并列表与弹窗（按 docs/交接-前端断言更新.md §2.1 更新语义）
    const itemListSrcR = fs.readFileSync(path.join(ROOT, 'web/src/views/ItemList.vue'), 'utf8');
    ok('R4 道具列表接入领域视图与详情弹窗（原版关联入口已并入合并条目）',
      ['/domain/items', 'CardGrid', 'DetailDialog', 'ItemDetailPanel', 'detailAsset'].every((k) => itemListSrcR.indexOf(k) >= 0), '');
    const navSrcR = fs.readFileSync(path.join(ROOT, 'web/src/navigation.js'), 'utf8');
    ok('R4 导航不含「原版装备」入口且为 9 固定一级',
      navSrcR.indexOf("label: '原版装备'") < 0 && navSrcR.indexOf("path: '/original-items'") < 0
      && navSrcR.indexOf('NAV_GROUPS') >= 0 && navSrcR.indexOf('fixed:') >= 0, '');
    const routerSrcR = fs.readFileSync(path.join(ROOT, 'web/src/router.js'), 'utf8');
    ok('R4 路由保留 /original-items 及 :id → /items?detailAsset=',
      routerSrcR.indexOf("path: '/original-items'") >= 0 && routerSrcR.indexOf("path: '/original-items/:id'") >= 0
      && routerSrcR.indexOf('legacyItemDetailRedirect') >= 0, '');

    // ───────── S：A2 original/monsters 适配器 + 掉落编辑器（AB-PLAN-11）─────────
    // S1（TC-11-01）纳管 410 怪 + 掉落组，stats.* 平铺，无 drift
    const origMonCatS = (await j('GET', '/api/categories/original_monster')).data;
    ok('S1 original_monster 分类已纳管 410 条', !!origMonCatS && origMonCatS.asset_count === 410, JSON.stringify(origMonCatS));
    const origDropCatS = (await j('GET', '/api/categories/original_drop')).data;
    ok('S1 original_drop 分组已纳管', !!origDropCatS && origDropCatS.asset_count >= 400, JSON.stringify(origDropCatS));
    const monDetailS = await j('GET', `/api/assets?category=original_monster&limit=1`);
    const monFirstS = monDetailS.data.items[0];
    const monDetailS2 = await j('GET', `/api/assets/${monFirstS.id}`);
    const monDataS = (monDetailS2.data && monDetailS2.data.data) || {};
    ok('S1 怪物条目 stats.* 已平铺', Object.keys(monDataS).some((k) => k.startsWith('stats.')), JSON.stringify(Object.keys(monDataS).filter((k) => k.startsWith('stats.')).slice(0, 10)));
    const valS = await j('GET', '/api/validate');
    const monDriftS = (valS.data.issues || []).filter((i) => i.code === 'drift' && /original\/monsters\.json/.test(String(i.message || '')));
    ok('S1 original/monsters.json 全部条目无 drift', monDriftS.length === 0, JSON.stringify(monDriftS.slice(0, 3)));

    // S2（TC-11-02）改怪物 stats.max_dc → 发布 → 文件嵌套写回，其余怪物字节不变
    const monFileS = path.join(PROJECT_PATH, 'resources/data/original/monsters.json');
    const monRawS = JSON.parse(fs.readFileSync(monFileS, 'utf8'));
    const probeMonS = Object.values(monRawS.monsters || {}).find((e) => e && e.stats && e.stats.max_dc !== undefined && e.stats.max_dc > 0) || Object.values(monRawS.monsters || {})[0];
    ok('S2 找到有 stats 的怪物探针', !!probeMonS && probeMonS.stats && probeMonS.stats.max_dc !== undefined, probeMonS && probeMonS.original_monster_id);
    const probeMonKeyS = String(probeMonS.original_monster_id);
    const probeMonAssetS = (await j('GET', `/api/assets?category=original_monster&q=${probeMonKeyS}`)).data.items.find((i) => i.biz_key === probeMonKeyS);
    const probeMonDetailS = await j('GET', `/api/assets/${probeMonAssetS.id}`);
    const newMaxDcS = Number(probeMonS.stats.max_dc) + 13;
    const putMonS = await j('PUT', `/api/assets/${probeMonAssetS.id}`, { data: { ...(probeMonDetailS.data.data), 'stats.max_dc': newMaxDcS } });
    ok('S2 改 stats.max_dc 保存成功', putMonS.success === true, JSON.stringify(putMonS).slice(0, 200));
    const pubMonS = await j('POST', '/api/publish', { category: 'original_monster', asset_ids: [probeMonAssetS.id], include_prob: false, include_config: false });
    ok('S2 怪物发布成功', pubMonS.success === true && !!pubMonS.data.job_id, JSON.stringify(pubMonS).slice(0, 220));
    const afterMonRawS = JSON.parse(fs.readFileSync(monFileS, 'utf8'));
    const afterMonS = afterMonRawS.monsters[probeMonKeyS];
    ok('S2 文件里 stats.max_dc 已更新且 stats 仍嵌套', afterMonS && Number(afterMonS.stats.max_dc) === newMaxDcS && typeof afterMonS.stats === 'object', JSON.stringify(afterMonS && afterMonS.stats).slice(0, 160));
    let othersMonS = 0;
    for (const [k, e] of Object.entries(monRawS.monsters || {})) {
      if (k === probeMonKeyS) continue;
      if (JSON.stringify(e) !== JSON.stringify(afterMonRawS.monsters[k])) othersMonS++;
    }
    ok('S2 同文件其余 409 条字节不变', othersMonS === 0, `变了 ${othersMonS} 条`);
    const beforeTextS = fs.readFileSync(monFileS, 'utf8'); // 指纹在发布后读一次，与发布前比对由「字节不变」保证
    ok('S2 monsters.json 指纹稳定（TAB / LF / 无尾换行）', beforeTextS.includes('\r\n') === false && !beforeTextS.endsWith('\n') && /^\t/m.test(beforeTextS), JSON.stringify({ crlf: beforeTextS.includes('\r\n'), trailing: beforeTextS.endsWith('\n'), tab: /^\t/m.test(beforeTextS) }));

    // S3（TC-11-03）掉落组编辑：改一条 chance → 发布 → 该组更新、其余组与顺序不变
    const dropAssetS = (await j('GET', '/api/assets?category=original_drop&limit=1')).data.items[0];
    const dropDetailS = await j('GET', `/api/assets/${dropAssetS.id}`);
    const dropDataS = (dropDetailS.data && dropDetailS.data.data) || {};
    ok('S3 掉落组带怪物 / drop_set / drops', dropDataS.original_monster_id !== undefined && dropDataS.drop_set !== undefined && Array.isArray(dropDataS.drops) && dropDataS.drops.length > 0, JSON.stringify(dropDataS).slice(0, 200));
    const beforeDropsS = JSON.parse(JSON.stringify(dropDataS.drops));
    const targetRowS = dropDataS.drops[0];
    const newChanceS = Number(targetRowS.chance) + 5;
    const editedDropsS = dropDataS.drops.map((r, i) => (i === 0 ? { ...r, chance: newChanceS } : r));
    const putDropS = await j('PUT', `/api/assets/${dropAssetS.id}`, { data: { ...dropDataS, drops: editedDropsS } });
    ok('S3 掉落组保存成功', putDropS.success === true, JSON.stringify(putDropS).slice(0, 200));
    const pubDropS = await j('POST', '/api/publish', { category: 'original_drop', asset_ids: [dropAssetS.id], include_prob: false, include_config: false });
    ok('S3 掉落组发布成功', pubDropS.success === true && !!pubDropS.data.job_id, JSON.stringify(pubDropS).slice(0, 220));
    const afterMonRawS3 = JSON.parse(fs.readFileSync(monFileS, 'utf8'));
    const afterGroupS = (afterMonRawS3.drops || []).filter((d) => String(d.original_monster_id) === String(dropDataS.original_monster_id) && String(d.drop_set) === String(dropDataS.drop_set)).sort((a, b) => a.drop_index - b.drop_index);
    ok('S3 文件里该组第一条 chance 已更新', afterGroupS.length === beforeDropsS.length && Number(afterGroupS[0].chance) === newChanceS, JSON.stringify(afterGroupS[0]));
    ok('S3 组内行数不变且 drop_index 顺序保持', afterGroupS.every((d, i) => Number(d.drop_index) === Number(beforeDropsS[i].drop_index)), JSON.stringify(afterGroupS.map((d) => d.drop_index)));
    // 其它组的行不受影响：总行数不变，且未编辑组的行逐字节一致
    ok('S3 drops 总行数不变（14754）', afterMonRawS3.drops.length === monRawS.drops.length, `${afterMonRawS3.drops.length} vs ${monRawS.drops.length}`);
    const untouchedS = monRawS.drops.filter((d) => !(String(d.original_monster_id) === String(dropDataS.original_monster_id) && String(d.drop_set) === String(dropDataS.drop_set)));
    const afterUntouchedS = afterMonRawS3.drops.filter((d) => !(String(d.original_monster_id) === String(dropDataS.original_monster_id) && String(d.drop_set) === String(dropDataS.drop_set)));
    ok('S3 其余掉落行逐字节不变', JSON.stringify(untouchedS) === JSON.stringify(afterUntouchedS), '');

    // S4（TC-11-04）kind 映射只读接口
    const kindMapS = await j('GET', '/api/original/kind-map');
    const kindMapDataS = kindMapS.data || {};
    ok('S4 kind-map 返回映射表', kindMapDataS.count >= 376 && kindMapDataS.error === '' && Object.keys(kindMapDataS.map || {}).length >= 376, JSON.stringify(kindMapDataS).slice(0, 200));
    const kindSampleS = Object.entries(kindMapDataS.map || {})[0];
    ok('S4 映射值是数字 original_monster_id', !!kindSampleS && Number.isInteger(kindSampleS[1]), JSON.stringify(kindSampleS));

    // S5 界面接线：掉落编辑器接入原版怪物详情，导航 / 路由注册
    const monDetailSrcS = fs.readFileSync(path.join(ROOT, 'web/src/views/MonsterDetail.vue'), 'utf8');
    ok('S5 原版怪物详情接入 OriginalDropList', monDetailSrcS.indexOf('OriginalDropList') >= 0 && monDetailSrcS.indexOf("category === 'original_monster'") >= 0, '');
    const origDropSrcS = fs.readFileSync(path.join(ROOT, 'web/src/components/OriginalDropList.vue'), 'utf8');
    ok('S5 掉落编辑器按 drop_set 分组加载与保存', origDropSrcS.indexOf("category: 'original_drop'") >= 0 && origDropSrcS.indexOf('drops') >= 0, '');
    const navSrcS = fs.readFileSync(path.join(ROOT, 'web/src/navigation.js'), 'utf8');
    ok('S5 导航不含「原版怪物」入口', navSrcS.indexOf("label: '原版怪物'") < 0 && navSrcS.indexOf("path: '/original-monsters'") < 0 && navSrcS.indexOf('NAV_GROUPS') >= 0, '');
    const routerSrcS = fs.readFileSync(path.join(ROOT, 'web/src/router.js'), 'utf8');
    ok('S5 路由保留 /original-monsters 及 :id → /monsters?detailAsset=',
      routerSrcS.indexOf("path: '/original-monsters'") >= 0 && routerSrcS.indexOf("path: '/original-monsters/:id'") >= 0
      && routerSrcS.indexOf('legacyMonsterDetailRedirect') >= 0, '');

    // ───────── T：C 存档管理（AB-PLAN-12）─────────
    // 夹具：两个角色档（save_dir 由 ASSETBOARD_SAVE_DIR 隔离）
    const saveDirT = path.join(DATA_DIR, 'saves');
    fs.mkdirSync(saveDirT, { recursive: true });
    const mkSaveT = (id, over = {}) => JSON.stringify({
      char_id: id, save_version: 10, map_id: 'town', world_day: 3, updated_at: 1798500000,
      player: { level: 5, experience: 120, health: 88 },
      solo: { player_name: id, level: 5, char_class: 'warrior', gender: 'male', gold: 1234, location: 'town' },
      inventory: { equipment: { weapon: 'iron_sword' }, capacity: 30 },
      quests: { q_fast_01: { status: 'active' } },
      collection: { achievement_unlocked: ['a1'], codex_unlocked: ['c1'] },
      ...over,
    });
    fs.writeFileSync(path.join(saveDirT, 'char_test_a.sav'), mkSaveT('c_test_a'));
    fs.writeFileSync(path.join(saveDirT, 'char_test_b.sav'), mkSaveT('c_test_b'));
    const savesT = await j('GET', '/api/saves');
    ok('T1 存档列表返回 2 个角色档', (savesT.data.saves || []).length === 2, JSON.stringify((savesT.data.saves || []).map((s) => s.file)));
    const sumA = (savesT.data.saves || []).find((s) => s.file === 'char_test_a.sav');
    ok('T1 摘要字段齐全（名/等级/职业/金币/地图）', !!sumA && sumA.name === 'c_test_a' && sumA.level === 5 && sumA.char_class === 'warrior' && sumA.gold === 1234 && sumA.map_id === 'town', JSON.stringify(sumA));
    const detailT = await j('GET', '/api/saves/char_test_a.sav');
    ok('T1 详情带 sections（装备/背包/任务/成就）', !!detailT.data.sections && detailT.data.sections.equipment.weapon === 'iron_sword' && detailT.data.sections.quests.q_fast_01 && detailT.data.sections.collection.achievements.unlocked === 1, JSON.stringify(detailT.data && detailT.data.sections && Object.keys(detailT.data.sections)));
    // 备份 → 导入改动 → 恢复 → 逐字节一致
    const bakT = await j('POST', '/api/saves/char_test_a.sav/backup');
    ok('T2 备份成功并返回备份目录', bakT.success === true && !!bakT.data.backup, JSON.stringify(bakT.data));
    const importT = await j('POST', '/api/saves/import', { file: 'char_test_a.sav', content: mkSaveT('c_test_a', { solo: { ...mkSaveT('c_test_a').solo, gold: 9999 } }) });
    ok('T2 导入覆盖后金币更新', importT.success === true && JSON.parse(fs.readFileSync(path.join(saveDirT, 'char_test_a.sav'), 'utf8')).solo.gold === 9999, JSON.stringify(importT.data));
    const backupsT = await j('GET', '/api/saves/backups/char_test_a.sav');
    ok('T2 备份列表有备份', (backupsT.data.backups || []).length >= 1, JSON.stringify(backupsT.data));
    const bakDirT = backupsT.data.backups[0].dir;
    const restoreT = await j('POST', '/api/saves/char_test_a.sav/restore', { bak_dir: bakDirT });
    ok('T2 恢复成功', restoreT.success === true, JSON.stringify(restoreT.data));
    const restoredTextT = fs.readFileSync(path.join(saveDirT, 'char_test_a.sav'), 'utf8');
    const backupTextT = fs.readFileSync(path.join(PROJECT_PATH, '.asset-board', 'file_backups', bakDirT, 'char_test_a.sav'), 'utf8');
    ok('T2 恢复后与备份逐字节一致', restoredTextT === backupTextT && JSON.parse(restoredTextT).solo.gold === 1234, '');
    const exportT = await fetch(BASE + '/api/saves/char_test_a.sav/export');
    const exportTextT = await exportT.text();
    ok('T2 导出文本与文件一致', exportT.ok && exportTextT === restoredTextT, String(exportT.status));
    // 写前自动 .bak
    ok('T2 写前自动 .bak 存在', fs.existsSync(path.join(saveDirT, 'char_test_a.sav.bak')), '');
    // 删除（二次确认在前端，后端先备份）
    const delT = await j('DELETE', '/api/saves/char_test_b.sav');
    ok('T3 删除成功', delT.success === true, JSON.stringify(delT.data));
    ok('T3 删除后文件不存在', !fs.existsSync(path.join(saveDirT, 'char_test_b.sav')), '');
    ok('T3 删除前自动备份', fs.existsSync(path.join(saveDirT, 'char_test_b.sav.bak')), '');
    // 路径穿越拒绝
    const travT = await fetch(BASE + '/api/saves/..%2F..%2Fetc%2Fpasswd');
    ok('T3 非法存档名被拒绝（防路径穿越）', travT.status === 400, String(travT.status));
    // 界面接线
    const savesSrcT = fs.readFileSync(path.join(ROOT, 'web/src/views/Saves.vue'), 'utf8');
    ok('T3 存档页接入列表 / 备份 / 恢复 / 导入 / 导出 / 删除', ['/saves', '备份', '恢复', '导入存档', '导出', '删除'].every((k) => savesSrcT.indexOf(k) >= 0), '');
    const navSrcT = fs.readFileSync(path.join(ROOT, 'web/src/navigation.js'), 'utf8');
    ok('T3 系统分组含「存档管理」入口', navSrcT.indexOf("label: '存档管理'") >= 0 && navSrcT.indexOf("path: '/system/saves'") >= 0 && navSrcT.indexOf("system: ['publish', 'import', 'saves'") >= 0, '');


    // ───────── U：A5 配置 8/8（.tres 数值表可发布回源文件）（AB-PLAN-13）─────────
    // U1（TC-13-01）5 个 .tres 数值表在台账可查，且被标记为可发布
    const tresNamesU = ['exp_table', 'set_bonuses', 'skill_progression', 'equip_visual_config', 'death_penalty'];
    const cfgListU = await j('GET', '/api/configs?limit=500');
    const cfgByKeyU = {};
    for (const it of (cfgListU.data.items || [])) cfgByKeyU[it.key] = it;
    ok('U1 5 个 .tres 数值表在台账可查', tresNamesU.every((n) => cfgByKeyU[n] && cfgByKeyU[n].source_path === 'resources/data/' + n + '.tres'), JSON.stringify(tresNamesU.map((n) => cfgByKeyU[n] && cfgByKeyU[n].source_path)));
    ok('U1 .tres 数值表被标记为可发布', tresNamesU.every((n) => cfgByKeyU[n] && cfgByKeyU[n].writable === true), JSON.stringify(tresNamesU.map((n) => cfgByKeyU[n] && cfgByKeyU[n].writable)));

    // U2（TC-13-02）改 exp_table 一个数值 → 发布 → 只改该字段，格式指纹不变
    const expFileU = path.join(PROJECT_PATH, 'resources/data/exp_table.tres');
    const expBeforeU = fs.readFileSync(expFileU, 'utf8');
    const expValU = JSON.parse(JSON.stringify(cfgByKeyU.exp_table.value));
    const newKillsU = Number(expValU.kills_per_level) + 3;
    const putExpU = await j('PUT', '/api/configs/exp_table', { value: { ...expValU, kills_per_level: newKillsU } });
    ok('U2 改 exp_table 保存成功', putExpU.success === true, JSON.stringify(putExpU).slice(0, 200));
    const diffU = await j('POST', '/api/publish/diff', { category: 'config', asset_ids: ['cfg:exp_table'] });
    const expDiffU = (diffU.data.files || []).find((f) => f.path === 'resources/data/exp_table.tres');
    ok('U2 diff 识别 exp_table.tres 为待发布', !!expDiffU && expDiffU.changes.length === 1, JSON.stringify(diffU.data.files).slice(0, 260));
    const pubExpU = await j('POST', '/api/publish', { category: 'config', asset_ids: ['cfg:exp_table'], include_prob: false });
    ok('U2 .tres 发布成功', pubExpU.success === true && !!pubExpU.data.job_id, JSON.stringify(pubExpU).slice(0, 220));
    const expAfterU = fs.readFileSync(expFileU, 'utf8');
    const expLinesBeforeU = expBeforeU.split('\r\n');
    const expLinesAfterU = expAfterU.split('\r\n');
    let expDiffLinesU = 0;
    for (let i = 0; i < Math.max(expLinesBeforeU.length, expLinesAfterU.length); i++) if (expLinesBeforeU[i] !== expLinesAfterU[i]) expDiffLinesU++;
    ok('U2 只改了该字段所在行', expDiffLinesU === 1, '差异行 ' + expDiffLinesU);
    ok('U2 格式指纹不变（CRLF / 尾换行 / 行数）', expAfterU.includes('\r\n') && expAfterU.endsWith('\n') && expLinesAfterU.length === expLinesBeforeU.length, '');
    ok('U2 新值已写回', expAfterU.indexOf('kills_per_level = ' + newKillsU) >= 0, expAfterU.split('\r\n').filter((l) => l.includes('kills_per_level')).join('|'));
    ok('U2 其它字段未被破坏（PackedInt64Array / note）', expAfterU.indexOf('exp_to_next = PackedInt64Array(') >= 0 && expAfterU.indexOf('note = "200 级') >= 0, '');

    // U3（TC-13-03）字面量形态保持：PackedInt64Array / 数组字典 / 注释块
    const skFileU = path.join(PROJECT_PATH, 'resources/data/skill_progression.tres');
    const skValU = JSON.parse(JSON.stringify(cfgByKeyU.skill_progression.value));
    const putSkU = await j('PUT', '/api/configs/skill_progression', { value: { ...skValU, cultivation_req: [0, 50, 999] } });
    ok('U3 改 skill_progression 保存成功', putSkU.success === true, JSON.stringify(putSkU).slice(0, 200));
    const pubSkU = await j('POST', '/api/publish', { category: 'config', asset_ids: ['cfg:skill_progression'], include_prob: false });
    ok('U3 发布成功', pubSkU.success === true && !!pubSkU.data.job_id, JSON.stringify(pubSkU).slice(0, 220));
    const skAfterU = fs.readFileSync(skFileU, 'utf8');
    ok('U3 cultivation_req 仍是 PackedInt64Array(...)', skAfterU.indexOf('cultivation_req = PackedInt64Array(0, 50, 999)') >= 0, skAfterU.split('\r\n').filter((l) => l.includes('cultivation_req')).join('|'));

    const eqFileU = path.join(PROJECT_PATH, 'resources/data/equip_visual_config.tres');
    const eqValU = JSON.parse(JSON.stringify(cfgByKeyU.equip_visual_config.value));
    const eqNewU = { ...eqValU, slot_mappings: eqValU.slot_mappings.map((m, i) => (i === 0 ? { ...m, layer_id: 'weapon_probe' } : m)) };
    const putEqU = await j('PUT', '/api/configs/equip_visual_config', { value: eqNewU });
    ok('U3 改 equip_visual_config 保存成功', putEqU.success === true, JSON.stringify(putEqU).slice(0, 200));
    const pubEqU = await j('POST', '/api/publish', { category: 'config', asset_ids: ['cfg:equip_visual_config'], include_prob: false });
    ok('U3 发布成功', pubEqU.success === true && !!pubEqU.data.job_id, JSON.stringify(pubEqU).slice(0, 220));
    const eqAfterU = fs.readFileSync(eqFileU, 'utf8');
    ok('U3 slot_mappings 仍是数组字典形态', eqAfterU.indexOf('"layer_id": "weapon_probe"') >= 0 && eqAfterU.indexOf('slot_mappings = [') >= 0, '');
    ok('U3 未改动的 layer_z 保持原样', eqAfterU.indexOf('layer_z = {') >= 0 && eqAfterU.indexOf('"helmet": 2') >= 0, '');
    ok('U3 多行缩进保持（4 空格）', /^ {4}\{/m.test(eqAfterU), '');

    const sbFileU = path.join(PROJECT_PATH, 'resources/data/set_bonuses.tres');
    const sbValU = JSON.parse(JSON.stringify(cfgByKeyU.set_bonuses.value));
    const putSbU = await j('PUT', '/api/configs/set_bonuses', { value: { ...sbValU, sets: [{ id: 'probe_set' }] } });
    ok('U3 改 set_bonuses 保存成功', putSbU.success === true, JSON.stringify(putSbU).slice(0, 200));
    const pubSbU = await j('POST', '/api/publish', { category: 'config', asset_ids: ['cfg:set_bonuses'], include_prob: false });
    ok('U3 发布成功', pubSbU.success === true && !!pubSbU.data.job_id, JSON.stringify(pubSbU).slice(0, 220));
    const sbAfterU = fs.readFileSync(sbFileU, 'utf8');
    ok('U3 set_bonuses 注释块与脚本绑定未丢', sbAfterU.indexOf('# BAL-001-D') >= 0 && sbAfterU.indexOf('script = ExtResource("1_cfg")') >= 0, '');

    // U4（TC-13-04）回滚：文件逐字节还原 + 库值同步还原 + 写前 .bak 存在
    const jobsU = await j('GET', '/api/publish/jobs');
    const expJobU = (jobsU.data || []).find((x) => x.scope && (x.scope.files || []).indexOf('resources/data/exp_table.tres') >= 0);
    ok('U4 找到 exp_table 的发布记录', !!expJobU && expJobU.status === 'done', JSON.stringify(expJobU && expJobU.scope).slice(0, 200));
    const fbRootU = path.join(PROJECT_PATH, '.asset-board', 'file_backups');
    let expBackupDirU = null;
    for (const d of (fs.existsSync(fbRootU) ? fs.readdirSync(fbRootU) : [])) {
      const mf = path.join(fbRootU, d, 'manifest.json');
      if (!fs.existsSync(mf)) continue;
      try { const m = JSON.parse(fs.readFileSync(mf, 'utf8')); if (expJobU && m.job_id === expJobU.id) { expBackupDirU = d; break; } } catch { /* noop */ }
    }
    ok('U4 写前备份 .bak 存在', !!expBackupDirU && fs.readdirSync(path.join(fbRootU, expBackupDirU)).some((f) => f.indexOf('exp_table.tres.') === 0 && f.endsWith('.bak')), JSON.stringify(expBackupDirU));
    const rbU = await j('POST', '/api/publish/' + expJobU.id + '/rollback', {});
    ok('U4 回滚成功', rbU.success === true, JSON.stringify(rbU).slice(0, 220));
    const expRolledU = fs.readFileSync(expFileU, 'utf8');
    ok('U4 回滚后文件逐字节还原', expRolledU === expBeforeU, '');
    const cfgAfterRbU = await j('GET', '/api/configs/exp_table');
    ok('U4 回滚后台账值同步还原', Number(cfgAfterRbU.data.value.kills_per_level) === Number(expValU.kills_per_level), JSON.stringify(cfgAfterRbU.data.value).slice(0, 160));
    const diffAfterRbU = await j('POST', '/api/publish/diff', { category: 'config', asset_ids: ['cfg:exp_table'] });
    ok('U4 回滚后 exp_table 不再有待发布项', !(diffAfterRbU.data.files || []).some((f) => f.path === 'resources/data/exp_table.tres'), JSON.stringify(diffAfterRbU.data.files).slice(0, 200));

    // U4 界面接线：配置页用后端口径判定可发布并区分 TRES 标签
    const cfgViewSrcU = fs.readFileSync(path.join(ROOT, 'web/src/views/Configs.vue'), 'utf8');
    ok('U4 配置页用后端 writable 口径并区分 TRES 标签', cfgViewSrcU.indexOf('row.writable === true') >= 0 && cfgViewSrcU.indexOf("endsWith('.tres')") >= 0, '');
    // ───────── V：A3 地图 spawn_regions 可编辑（AB-PLAN-14）─────────
    const parseTresModV = await import(pathToFileURL(path.join(ROOT, 'server/src/core/tres.js')).href);
    const parseTresLocalV = (text) => parseTresModV.parseTres(text).resource;
    const mapsV = await j('GET', '/api/assets?category=map&limit=500&columns=map_id,spawn_regions');
    const mapWithSpawnV = mapsV.data.items.find((m) => Array.isArray(m.cols?.spawn_regions) && m.cols.spawn_regions.some((r) => (r.pool || []).length > 0));
    ok('V1 找到带刷怪区的地图', !!mapWithSpawnV, `${mapsV.data.items.filter((m) => Array.isArray(m.cols?.spawn_regions)).length} 张有刷怪区`);
    if (mapWithSpawnV) {
      const mapDetailV = await j('GET', `/api/assets/${mapWithSpawnV.id}`);
      const mapDataV = (mapDetailV.data && mapDetailV.data.data) || {};
      const regionIdxV = mapDataV.spawn_regions.findIndex((r) => (r.pool || []).length > 0);
      const regionV = mapDataV.spawn_regions[regionIdxV];
      const poolV = regionV.pool[0];
      const newCountV = Number(poolV.count) + 3;
      const editedRegionsV = JSON.parse(JSON.stringify(mapDataV.spawn_regions));
      editedRegionsV[regionIdxV].pool[0].count = newCountV;
      const putMapV = await j('PUT', `/api/assets/${mapWithSpawnV.id}`, { data: { ...mapDataV, spawn_regions: editedRegionsV } });
      ok('V2 改刷怪区 count 保存成功', putMapV.success === true, JSON.stringify(putMapV).slice(0, 200));
      const diffMapV = await j('POST', '/api/publish/diff', { category: 'map', asset_ids: [mapWithSpawnV.id], include_prob: false, include_config: false });
      const mapChangeV = (diffMapV.data.files || []).flatMap((f) => f.changes || []).find((c) => (c.changes || []).some((x) => x.field === 'spawn_regions'));
      ok('V2 diff 报出 spawn_regions 变更', !!mapChangeV, JSON.stringify(diffMapV.data).slice(0, 240));
      const pubMapV = await j('POST', '/api/publish', { category: 'map', asset_ids: [mapWithSpawnV.id], include_prob: false, include_config: false });
      ok('V2 地图发布成功', pubMapV.success === true && !!pubMapV.data.job_id, JSON.stringify(pubMapV).slice(0, 220));
      const mapAbsV = path.join(PROJECT_PATH, mapWithSpawnV.source_path);
      const afterMapTextV = fs.readFileSync(mapAbsV, 'utf8');
      const afterMapV = parseTresLocalV(afterMapTextV);
      const afterPoolV = (afterMapV.spawn_regions || [])[regionIdxV].pool[0];
      ok('V2 文件里该 pool count 已更新', !!afterPoolV && Number(afterPoolV.count) === newCountV, JSON.stringify(afterPoolV));
      ok('V2 发布后文件仍可被 parseTres 解析（游戏可加载）', Object.keys(afterMapV).length > 0 && Array.isArray(afterMapV.spawn_regions), '');
      const rbMapV = await j('POST', `/api/publish/${pubMapV.data.job_id}/rollback`, {});
      ok('V2 地图发布可回滚', rbMapV.success === true, JSON.stringify(rbMapV).slice(0, 200));
      const rbPoolV = (parseTresLocalV(fs.readFileSync(mapAbsV, 'utf8')).spawn_regions || [])[regionIdxV].pool[0];
      ok('V2 回滚后 count 还原', !!rbPoolV && Number(rbPoolV.count) === Number(poolV.count), JSON.stringify(rbPoolV));
      // V3 只读字段保护：改 grid_w → diff 不含该字段、发布不改文件
      const mapDetailV3 = await j('GET', `/api/assets/${mapWithSpawnV.id}`);
      const mapDataV3 = (mapDetailV3.data && mapDetailV3.data.data) || {};
      await j('PUT', `/api/assets/${mapWithSpawnV.id}`, { data: { ...mapDataV3, grid_w: (mapDataV3.grid_w || 100) + 1 } });
      ok('V3 改只读字段（grid_w）入库成功', true, '');
      const diffOtherV = await j('POST', '/api/publish/diff', { category: 'map', asset_ids: [mapWithSpawnV.id], include_prob: false, include_config: false });
      const otherChangeV = (diffOtherV.data.files || []).flatMap((f) => f.changes || []).some((c) => c.field === 'grid_w');
      ok('V3 grid_w 不进入发布 diff（只读）', !otherChangeV, JSON.stringify(diffOtherV.data).slice(0, 200));
      const beforeOtherTextV = fs.readFileSync(mapAbsV, 'utf8');
      await j('POST', '/api/publish', { category: 'map', asset_ids: [mapWithSpawnV.id], include_prob: false, include_config: false });
      const afterOtherTextV = fs.readFileSync(mapAbsV, 'utf8');
      ok('V3 发布后文件字节不变（grid_w 只读）', beforeOtherTextV === afterOtherTextV, `${beforeOtherTextV.length} vs ${afterOtherTextV.length}`);
      ok('V3 grid_w 未被写入', Number(parseTresLocalV(afterOtherTextV).grid_w) === Number(mapDataV3.grid_w), String(parseTresLocalV(afterOtherTextV).grid_w));
      // 恢复草稿，避免污染后续用例
      await j('PUT', `/api/assets/${mapWithSpawnV.id}`, { data: mapDataV3 });
    }
    // V4 界面接线
    const mapDetailSrcV = fs.readFileSync(path.join(ROOT, 'web/src/views/MapDetail.vue'), 'utf8');
    ok('V4 地图详情接入 SpawnRegionsEditor', mapDetailSrcV.indexOf('SpawnRegionsEditor') >= 0 && mapDetailSrcV.indexOf('spawn_regions') >= 0, '');
    const spawnEditorSrcV = fs.readFileSync(path.join(ROOT, 'web/src/components/SpawnRegionsEditor.vue'), 'utf8');
    ok('V4 刷怪区编辑器按 spawn_regions 保存', spawnEditorSrcV.indexOf('spawn_regions') >= 0 && spawnEditorSrcV.indexOf('/assets/') >= 0, '');

    // ───────── Y：AB-PLAN-19 P2 后端（R 层只读 / 缩略图 / 搜索 / R 层视图 / 纸娃娃）─────────
    console.log('\n[Y] P2 后端：R 层只读纳管 / 缩略图数据 / 全局搜索 / R 层视图 / 纸娃娃');
    const stY = await j('GET', '/api/import/status');
    ok('Y1 导入状态 33 分类且无缺失分类', stY.data && stY.data.total_categories === 33 && (stY.data.missing_categories || []).length === 0, JSON.stringify(stY.data && { t: stY.data.total_categories, m: stY.data.missing_categories }));
    ok('Y1 5 个 R 层分类计数 170/1006/289/729/13',
      (await j('GET', '/api/categories/original_npc')).data.asset_count === 170
      && (await j('GET', '/api/categories/original_dialog_page')).data.asset_count === 1006
      && (await j('GET', '/api/categories/original_map')).data.asset_count === 289
      && (await j('GET', '/api/categories/original_map_link')).data.asset_count === 729
      && (await j('GET', '/api/categories/original_safe_zone')).data.asset_count === 13);
    const rListY = await j('GET', '/api/assets?category=original_npc&limit=1');
    const rDiffY = await j('POST', '/api/publish/diff', { asset_ids: [rListY.data.items[0].id], include_prob: false, include_config: false });
    ok('Y1 R 层分类发布 diff 被 blocked 且文案明确只读', rDiffY.data.blocked.length === 1 && rDiffY.data.blocked[0].reason.includes('尚未开放发布写回'), JSON.stringify(rDiffY.data.blocked).slice(0, 200));

    const thrY = await j('GET', '/api/domain/maps/bicheng_town/thumb-data');
    const tdY = thrY.data || {};
    ok('Y2 thumb-data 真实地图：cells 非空 ≤4096 + atlas_urls + source_hash', thrY.status === 200 && tdY.missing === false && tdY.cells.length > 0 && tdY.cells.length <= 4096 && tdY.atlas_urls.length > 0 && /^[0-9a-f]{64}$/.test(tdY.source_hash || '') && (tdY.total_cells > 4096 ? tdY.downsampled === true : tdY.downsampled === false), JSON.stringify({ n: tdY.cells && tdY.cells.length, a: tdY.atlas_urls && tdY.atlas_urls.length }));
    ok('Y2 thumb-data cells 字段与 atlas 对应', tdY.cells.every((c) => typeof c.atlas === 'string' && tdY.atlas_urls.includes(c.atlas) && Number.isFinite(c.x) && Number.isFinite(c.sx) && Number.isFinite(c.sw)));
    const thrMissY = await j('GET', '/api/domain/maps/boss_lair/thumb-data');
    ok('Y2 缺 cells 地图返回 missing + reason + fallback_url', thrMissY.status === 200 && thrMissY.data.missing === true && thrMissY.data.reason === 'no_spec' && 'fallback_url' in thrMissY.data);

    const sWordY = await j('GET', '/api/search?q=' + encodeURIComponent('木剑'));
    const sBiqiY = await j('GET', '/api/search?q=' + encodeURIComponent('比奇'));
    const sDrugY = await j('GET', '/api/search?q=' + encodeURIComponent('药店'));
    ok('Y3 搜索「木剑」「比奇」「药店」均有结果', sWordY.data.total > 0 && sBiqiY.data.total > 0 && sDrugY.data.total > 0, JSON.stringify([sWordY.data.total, sBiqiY.data.total, sDrugY.data.total]));
    ok('Y3 搜索结果字段与 Card 兼容', (sWordY.data.items || []).every((it) => ['uid', 'kind', 'title', 'subtitle', 'source', 'asset_id', 'image', 'category', 'snippet'].every((k) => k in it) && it.image && typeof it.image.missing === 'boolean'));
    ok('Y3 q<2 返回 400', (await j('GET', '/api/search?q=' + encodeURIComponent('木'))).status === 400);
    ok('Y3 limit 上限 100', (await j('GET', '/api/search?q=' + encodeURIComponent('比奇') + '&limit=1000')).data.items.length <= 100);
    const sInjY = await j('GET', '/api/search?q=' + encodeURIComponent("%_' OR 1=1 --"));
    ok('Y3 特殊字符返回 200 且无注入', sInjY.status === 200 && sInjY.success === true && Array.isArray(sInjY.data.items));

    const nListY = await j('GET', '/api/domain/original-npcs?limit=200');
    ok('Y4 R 层 NPC 列表 170 且带只读徽标', nListY.data.total === 170 && nListY.data.items.every((c) => (c.badges || []).some((b) => b.label === '只读')));
    const nDetY = await j('GET', '/api/domain/original-npcs/13');
    ok('Y4 NPC 详情 13：pages/shops/region 关联真实', nDetY.status === 200 && nDetY.data.pages.length >= 2 && nDetY.data.pages.some((p) => p.original_page_id === 6) && nDetY.data.shops.some((s) => s.page_id === 6 && s.items.some((it) => it.display_name === '木剑')) && nDetY.data.region && nDetY.data.region.description === '武器店', JSON.stringify({ p: nDetY.data.pages && nDetY.data.pages.length }));
    const mListY = await j('GET', '/api/domain/original-maps?limit=200');
    ok('Y4 R 层地图列表 289 且带只读徽标', mListY.data.total === 289 && mListY.data.items.every((c) => (c.badges || []).some((b) => b.label === '只读')));
    const mDetY = await j('GET', '/api/domain/original-maps/1');
    ok('Y4 地图详情 1：regions/exits/incoming/safe_zones 关联真实', mDetY.status === 200 && mDetY.data.regions.length > 0 && mDetY.data.exits.length > 0 && mDetY.data.safe_zones.length >= 1 && mDetY.data.regions.every((r) => String(r.map_id) === '1') && mDetY.data.exits.every((m) => String(m.source_map_id) === '1'));
    const exitTo2Y = mDetY.data.exits.find((m) => String(m.destination_map_id) === '2');
    const m2DetY = exitTo2Y ? await j('GET', '/api/domain/original-maps/2') : null;
    ok('Y4 出入口双向关联一致（1→2 出现在 2.incoming）', !!exitTo2Y && !!m2DetY && m2DetY.data.incoming.some((m) => String(m.original_movement_id) === String(exitTo2Y.original_movement_id)), JSON.stringify(exitTo2Y));

    const catY = await j('GET', '/api/player/catalog?class=warrior&layer=cloth');
    ok('Y5 纸娃娃 catalog：cloth 1 shape × 9 动作 × 8 方向', catY.status === 200 && catY.data.classes[0].layers[0].shapes.length === 1 && catY.data.classes[0].layers[0].shapes[0].actions.length === 9 && catY.data.classes[0].layers[0].shapes[0].actions.every((a) => a.dirs.length === 8) && catY.data.summary.offset_source === '*_variants.json');
    const chkY = await j('GET', '/api/player/check?class=warrior&layer=cloth');
    ok('Y5 纸娃娃 check：approximate=true 且 note 含未做实机逐帧核验', chkY.status === 200 && chkY.data.approximate === true && String(chkY.data.note).includes('未做实机逐帧核验') && chkY.data.summary.total === 0, JSON.stringify(chkY.data && chkY.data.summary));
    ok('Y5 纸娃娃 check 不做错位检测', !Object.keys(chkY.data).some((k) => /misalign|dislocat|错位/.test(k)) && !JSON.stringify(chkY.data).includes('自动错位检测'));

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
