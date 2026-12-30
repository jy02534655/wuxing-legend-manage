// tests/domain.test.mjs — V 段：领域只读接口 / 派生分类 / 预览 / 缺陷 A 组（AB-PLAN-17）
// 用法：node tests/domain.test.mjs    （自起临时服务，端口 5297，独立临时夹具）
// 也可被 run_all.mjs import 后调用 runDomainAssertions({ j, q, pid, ok, projectPath, sourceProject })。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { classifyItem, GROUPS, GROUP_LABEL, POTION_RULES, TAXONOMY_VERSION, isPotion } from '../server/src/core/taxonomy.js';
import { resolvePreview } from '../server/src/core/preview.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PORT = Number(process.env.DOMAIN_TEST_PORT || 5297);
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

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 公共断言函数（run_all 可直接复用，避免两处口径漂移） */
export async function runDomainAssertions({ j, q, pid, ok, projectPath, sourceProject = SOURCE_PROJECT }) {
  const check = (name, cond, extra = '') => { ok(name, cond, extra); return !!cond; };
  const eq = (name, a, b, extra = '') => check(name, a === b, extra || `got=${JSON.stringify(a)} want=${JSON.stringify(b)}`);
  const near = (name, a, b, tol = 0.001, extra = '') => check(name, Math.abs(Number(a) - Number(b)) <= tol, extra || `got=${a} want≈${b}`);

  // ── V1：taxonomy 全类型映射 + 药品二次规则 ──
  eq('V1 taxonomy 版本与分组数', TAXONOMY_VERSION, 1);
  eq('V1 taxonomy 二级分类顺序', GROUPS.map((g) => g.key).join(','),
    'all,potion,consumable,weapon,armor,helmet,accessory,belt_boots,skillbook,material,card,treasure_map,costume,companion,quest_item,other');
  eq('V1 taxonomy 分组标签', GROUP_LABEL.weapon, '武器');
  eq('V1 taxonomy 导出 POTION_RULES', Array.isArray(POTION_RULES.namePatterns) && POTION_RULES.namePatterns.length > 0, true);

  const cases = [
    ['item', { item_type: 'potion' }, 'potion'],
    ['item', { item_type: 'consumable' }, 'consumable'],
    ['item', { item_type: 'charm' }, 'consumable'],
    ['item', { item_type: 'poison' }, 'consumable'],
    ['item', { item_type: 'weapon' }, 'weapon'],
    ['item', { item_type: 'armor' }, 'armor'],
    ['item', { item_type: 'shield' }, 'armor'],
    ['item', { item_type: 'helmet' }, 'helmet'],
    ['item', { item_type: 'ring' }, 'accessory'],
    ['item', { item_type: 'amulet' }, 'accessory'],
    ['item', { item_type: 'bracelet' }, 'accessory'],
    ['item', { item_type: 'belt' }, 'belt_boots'],
    ['item', { item_type: 'boots' }, 'belt_boots'],
    ['item', { item_type: 'scroll' }, 'skillbook'],
    ['item', { item_type: 'material' }, 'material'],
    ['item', { item_type: 'card' }, 'card'],
    ['item', { item_type: 'treasure_map' }, 'treasure_map'],
    ['item', { item_type: 'costume' }, 'costume'],
    ['item', { item_type: 'nothing', item_id: 'quest_item_poison_fang' }, 'quest_item'],
    ['item', { item_type: 'nothing' }, 'other'],
    ['original_item', { item_type: 'weapon' }, 'weapon'],
    ['original_item', { item_type: 'armor' }, 'armor'],
    ['original_item', { item_type: 'shield' }, 'armor'],
    ['original_item', { item_type: 'helmet' }, 'helmet'],
    ['original_item', { item_type: 'ring' }, 'accessory'],
    ['original_item', { item_type: 'amulet' }, 'accessory'],
    ['original_item', { item_type: 'bracelet' }, 'accessory'],
    ['original_item', { item_type: 'boots' }, 'belt_boots'],
    ['original_item', { item_type: 'book' }, 'skillbook'],
    ['original_item', { item_type: 'ore' }, 'material'],
    ['original_item', { item_type: 'darkstone' }, 'material'],
    ['original_item', { item_type: 'emblem' }, 'material'],
    ['original_item', { item_type: 'refinespecial' }, 'material'],
    ['original_item', { item_type: 'itempart' }, 'material'],
    ['original_item', { item_type: 'costume' }, 'costume'],
    ['original_item', { item_type: 'companionfood' }, 'companion'],
    ['original_item', { item_type: 'horsearmour' }, 'companion'],
    ['original_item', { item_type: 'torch' }, 'consumable'],
    ['original_item', { item_type: 'system' }, 'consumable'],
    ['original_item', { item_type: 'consumable', can_auto_pot: true }, 'potion'],
    ['original_item', { item_type: 'consumable', heal_amount: 30 }, 'potion'],
    ['original_item', { item_type: 'consumable', stats: { max_mp: 20 } }, 'potion'],
    ['original_item', { item_type: 'consumable', display_name: '金创药（小）' }, 'potion'],
    ['original_item', { item_type: 'consumable', use_effect: 'restore_hp' }, 'potion'],
    ['original_item', { item_type: 'consumable', use_effect: 'town_portal' }, 'consumable'],
    ['original_item', { item_type: 'nothing', item_id: 'quest_item_x' }, 'quest_item'],
    ['original_item', { item_type: 'meat' }, 'other'],
  ];
  for (const [cat, data, expected] of cases) {
    const got = classifyItem(cat, data);
    ok(`V1 classify ${cat}/${data.item_type}${data.can_auto_pot ? '/auto' : ''}${data.use_effect ? '/' + data.use_effect : ''} → ${expected}`,
      got.group === expected && got.group_label === GROUP_LABEL[expected], JSON.stringify(got));
  }
  const unknown = classifyItem('original_item', { item_type: 'brand_new_unknown_type' });
  ok('V1 未知类型落 other + unclassified', unknown.group === 'other' && unknown.tags.includes('unclassified'), JSON.stringify(unknown));
  ok('V1 isPotion 规则表可评审', isPotion({ can_auto_pot: true }) === true && isPotion({ item_type: 'weapon' }) === false);

  // ── V2：preview original_item ≥1496 与缺图标记 ──
  const origItemsRaw = readJson(path.join(sourceProject, 'resources/data/original/items.json'));
  const origArr = Array.isArray(origItemsRaw && origItemsRaw.items) ? origItemsRaw.items : Object.values((origItemsRaw && origItemsRaw.items) || {});
  let storeHits = 0;
  for (const it of origArr) {
    const pv = resolvePreview(projectPath, 'original_item', it);
    if (pv && !pv.missing && pv.path.startsWith('assets/ui/icons/item_store/store_')) storeHits++;
  }
  ok('V2 resolvePreview original_item 命中 ≥1496/1599', origArr.length === 1599 && storeHits >= 1496, `${storeHits}/${origArr.length}`);
  const missIcon = resolvePreview(projectPath, 'original_item', { image: 9999999 });
  ok('V2 原版装备缺图返回 missing:true 而非 null', missIcon && missIcon.missing === true && missIcon.reason === 'no_icon' && missIcon.path === '', JSON.stringify(missIcon));
  const missDemo = resolvePreview(projectPath, 'item', { item_id: 'no_such_item_png' });
  ok('V2 Demo 道具缺图标记 no_icon', missDemo && missDemo.missing === true && missDemo.reason === 'no_icon', JSON.stringify(missDemo));
  const origMonRaw = readJson(path.join(sourceProject, 'resources/data/original/monsters.json'));
  const monMap = (origMonRaw && origMonRaw.monsters) || {};
  const monArr = Array.isArray(monMap) ? monMap : Object.values(monMap);
  const faceHits = monArr.filter((m) => { const pv = resolvePreview(projectPath, 'original_monster', m); return pv && !pv.missing; }).length;
  ok('V2 original_monster 头像按 manifest index 命中 ≥43', faceHits >= 43, `${faceHits}/${monArr.length}`);
  const npcRaw = readJson(path.join(sourceProject, 'resources/data/npcs/npcs.json'));
  const npcEntries = (npcRaw && (npcRaw.entries || npcRaw.npcs)) || {};
  const npcArr = Array.isArray(npcEntries) ? npcEntries : Object.values(npcEntries);
  const npcFaceHits = npcArr.filter((n) => { const pv = resolvePreview(projectPath, 'npc', n); return pv && !pv.missing; }).length;
  ok('V2 npc 头像按 manifest index 命中 ≥1 且缺图显式', npcFaceHits >= 1 && npcArr.some((n) => { const pv = resolvePreview(projectPath, 'npc', n); return pv && pv.missing === true && pv.reason === 'no_face'; }), `${npcFaceHits}/${npcArr.length}`);

  // ── V3：AB-025 导入统计 / 33 分类（P2 新增 5 个 R 层只读分类）/ 幂等 ──
  const st = await j('GET', `/api/import/status${q}`);
  eq('V3 导入状态 33 分类且无缺失', st.data && st.data.total_categories, 33, JSON.stringify(st.data && st.data.missing_categories));
  eq('V3 导入状态 missing_categories 为空', (st.data && st.data.missing_categories || []).length, 0);
  const imp = await j('POST', `/api/projects/${pid}/import`, {});
  ok('V3 导入统计含 categories/assets/missing_categories', imp.success === true && imp.data
    && typeof imp.data.categories === 'object' && typeof imp.data.categories.inserted === 'number'
    && typeof imp.data.categories.updated === 'number' && typeof imp.data.categories.unchanged === 'number'
    && Array.isArray(imp.data.missing_categories) && typeof imp.data.by_category === 'object', JSON.stringify(imp.data && imp.data.categories));
  eq('V3 重复导入 inserted=0', imp.data.categories.inserted, 0);
  eq('V3 重复导入 updated=0', imp.data.categories.updated, 0);
  ok('V3 重复导入 unchanged>0', imp.data.categories.unchanged > 0, JSON.stringify(imp.data.categories));
  eq('V3 equip_set 幂等 144 条', imp.data.by_category.equip_set && imp.data.by_category.equip_set.loaded, 144, JSON.stringify(imp.data.by_category.equip_set));
  eq('V3 equip_set 重复导入 inserted=0/updated=0/unchanged=144',
    `${imp.data.by_category.equip_set.inserted}/${imp.data.by_category.equip_set.updated}/${imp.data.by_category.equip_set.unchanged}`, '0/0/144');

  // ── V4：domain items 计数 / source / Card 字段 / facets / meta / 反查 ──
  const items = await j('GET', `/api/domain/items${q}&limit=3`);
  const itData = items.data;
  eq('V4 items total=1671', itData && itData.total, 1671);
  eq('V4 items sources runtime/merged/demo', itData && JSON.stringify(itData.facets.sources), JSON.stringify({ runtime: 1374, merged: 225, demo: 72 }));
  eq('V4 items meta', itData && JSON.stringify(itData.meta), JSON.stringify({ imported: true, categories: { original_item: 1599, item: 297 }, taxonomy_version: 1 }));
  eq('V4 facets.groups 首项 all=1671', itData && itData.facets.groups[0] && itData.facets.groups[0].count, 1671);
  ok('V4 facets.groups 含全部二级分类', (itData.facets.groups || []).length >= 12, JSON.stringify((itData.facets.groups || []).map((g) => g.key)));
  const card = itData.items[0];
  const cardKeys = ['uid', 'kind', 'title', 'subtitle', 'group', 'group_label', 'source', 'source_category', 'asset_id', 'linked_asset_id', 'biz_key', 'image', 'badges', 'stats', 'status', 'tags'];
  ok('V4 Card 字段齐全', cardKeys.every((k) => k in card), JSON.stringify(Object.keys(card)));
  ok('V4 Card.image 结构含 url/missing/reason', typeof card.image.url === 'string' && typeof card.image.missing === 'boolean' && typeof card.image.reason === 'string', JSON.stringify(card.image));
  ok('V4 Card.stats 2–4 项', Array.isArray(card.stats) && card.stats.length >= 2 && card.stats.length <= 4, JSON.stringify(card.stats));
  const allItems = [];
  for (let p = 1; p <= 10; p++) {
    const pg = await j('GET', `/api/domain/items${q}&limit=200&page=${p}`);
    allItems.push(...pg.data.items);
    if (pg.data.items.length < 200) break;
  }
  eq('V4 全量道具可分页取回', allItems.length, 1671);
  const origCards = allItems.filter((x) => x.source_category === 'original_item');
  const origMissing = origCards.filter((x) => x.image.missing).length;
  eq('V4 R 层道具 1599 条', origCards.length, 1599);
  eq('V4 R 层道具缺图 103 条（图标命中 1496）', origMissing, 103);
  eq('V4 facets.missing_image 一致', itData.facets.missing_image, allItems.filter((x) => x.image.missing).length);
  const demoOnly = allItems.filter((x) => x.source === 'demo');
  eq('V4 Demo-only 72 条且带演示徽标', demoOnly.length, 72);
  ok('V4 Demo-only 卡片 badges 含演示', demoOnly.every((x) => (x.badges || []).some((b) => b.label === '演示')));
  const merged = allItems.filter((x) => x.source === 'merged');
  eq('V4 merged 225 条', merged.length, 225);
  const sampleMerged = merged.find((x) => !!x.linked_asset_id);
  const rev = await j('GET', `/api/domain/items${q}&asset_id=${encodeURIComponent(sampleMerged.linked_asset_id)}`);
  eq('V4 asset_id 反查命中 1 条', rev.data && rev.data.total, 1);
  eq('V4 asset_id 反查 uid 一致', rev.data.items[0].uid, sampleMerged.uid);
  const dem = await j('GET', `/api/domain/items/${encodeURIComponent(sampleMerged.uid)}${q}`);
  ok('V4 合并详情含 primary/linked/set/card', dem.success === true && dem.data.primary && dem.data.primary.category === 'original_item'
    && dem.data.linked && dem.data.linked.category === 'item' && 'set' in dem.data && dem.data.card, JSON.stringify(Object.keys(dem.data || {})));
  const demOnly = await j('GET', `/api/domain/items/${encodeURIComponent(demoOnly[0].uid)}${q}`);
  eq('V4 Demo-only 详情 source=demo', demOnly.data.source, 'demo');
  eq('V4 Demo-only 详情 linked=null', demOnly.data.linked, null);
  const grp = await j('GET', `/api/domain/items${q}&group=weapon&limit=5`);
  ok('V4 group 筛选全部武器', grp.data.total > 0 && grp.data.items.every((x) => x.group === 'weapon'), JSON.stringify(grp.data.facets.sources));
  const srcDemo = await j('GET', `/api/domain/items${q}&source=demo&limit=5`);
  eq('V4 source=demo 筛选 72', srcDemo.data.total, 72);
  const missQ = await j('GET', `/api/domain/items${q}&missing=1&limit=5`);
  eq('V4 missing=1 筛选与 facets 一致', missQ.data.total, itData.facets.missing_image);
  const zQ = await j('GET', `/api/domain/items${q}&q=${encodeURIComponent('布衣')}&limit=5`);
  ok('V4 名称搜索可用', zQ.data.total > 0, String(zQ.data.total));
  const lim = await j('GET', `/api/domain/items${q}&limit=500`);
  eq('V4 limit 上限 200', lim.data.limit, 200);

  // ── V5：domain monsters ──
  const mons = await j('GET', `/api/domain/monsters${q}&limit=3`);
  eq('V5 monsters total=411', mons.data && mons.data.total, 411);
  eq('V5 monsters sources', mons.data && JSON.stringify(mons.data.facets.sources), JSON.stringify({ runtime: 410, merged: 0, demo: 1 }));
  const mDemo = await j('GET', `/api/domain/monsters${q}&source=demo`);
  eq('V5 Demo-only 怪物 dm:mob_wolf_01', mDemo.data.items[0] && mDemo.data.items[0].uid, 'dm:mob_wolf_01');
  ok('V5 Demo 怪物带演示徽标', (mDemo.data.items[0].badges || []).some((b) => b.label === '演示'));
  const mBoss = await j('GET', `/api/domain/monsters${q}&boss=1&limit=10`);
  ok('V5 boss=1 筛选与 BOSS 徽标一致', mBoss.data.total > 0 && mBoss.data.items.every((x) => (x.badges || []).some((b) => b.label === 'BOSS')), String(mBoss.data.total));
  const mDet = await j('GET', `/api/domain/monsters/rm:8${q}`);
  ok('V5 怪物详情含 drop_group 与 maps', mDet.success === true && mDet.data.drop_group && Array.isArray(mDet.data.drop_group.rows)
    && mDet.data.drop_group.rows.length > 0 && Array.isArray(mDet.data.maps) && mDet.data.maps.length > 0, JSON.stringify(Object.keys(mDet.data || {})));
  const mRev = await j('GET', `/api/domain/monsters${q}&asset_id=${encodeURIComponent(mons.data.items[0].asset_id)}`);
  eq('V5 怪物 asset_id 反查', mRev.data.total, 1);

  // ── V6：equip_set 144 套 / 306 成员 ──
  const setList = await j('GET', `/api/domain/sets${q}&limit=200`);
  eq('V6 sets total=144', setList.data && setList.data.total, 144);
  let memberTotal = 0;
  let memberHit = 0;
  let bonusTotal = 0;
  let firstBonus = null;
  let sampleMemberItemId = null;
  for (const c of setList.data.items) {
    const d = await j('GET', `/api/domain/sets/${encodeURIComponent(c.biz_key)}${q}`);
    ok(`V6 set:${c.biz_key} 详情可读`, d.success === true && Array.isArray(d.data.members) && Array.isArray(d.data.bonuses));
    memberTotal += d.data.members.length;
    memberHit += d.data.members.filter((m) => m.uid && m.uid.startsWith('ri:')).length;
    bonusTotal += d.data.bonuses.length;
    if (!firstBonus && d.data.bonuses.length) firstBonus = d.data.bonuses[0];
    if (!sampleMemberItemId && d.data.members.length) sampleMemberItemId = d.data.members[0].item_id;
  }
  eq('V6 306 成员', memberTotal, 306);
  eq('V6 306/306 成员命中 R 层', memberHit, 306);
  ok('V6 加成字段齐全', bonusTotal > 0 && firstBonus && ['stat', 'field', 'amount', 'class', 'level'].every((k) => k in firstBonus), JSON.stringify(firstBonus));
  // Demo 层道具经 original_item_id 关联到合并条目后显示所属套装
  let linkedSetItem = null;
  for (let p = 1; p <= 2 && !linkedSetItem; p++) {
    const pg = await j('GET', `/api/domain/items${q}&source=merged&limit=200&page=${p}`);
    linkedSetItem = pg.data.items.find((x) => x.biz_key === String(sampleMemberItemId));
  }
  ok('V6 套装成员在合并道具列表中存在', !!linkedSetItem, String(sampleMemberItemId));
  if (linkedSetItem) {
    const d = await j('GET', `/api/domain/items/${encodeURIComponent(linkedSetItem.uid)}${q}`);
    ok('V6 道具详情显示所属套装', d.data.set && String(d.data.set.set_id) === String(setList.data.items[0].biz_key), JSON.stringify(d.data.set));
  }

  // ── V7：maps 234 + 聚合摘要 ──
  const maps = await j('GET', `/api/domain/maps${q}&limit=5`);
  eq('V7 maps total=234', maps.data && maps.data.total, 234);
  const m1 = await j('GET', `/api/domain/maps/${encodeURIComponent(maps.data.items[0].asset_id)}${q}`);
  ok('V7 地图详情摘要字段齐全', m1.success === true && ['regions', 'kinds', 'total_cap', 'lv_min', 'lv_max', 'has_boss', 'top_kinds'].every((k) => k in m1.data.summary)
    && Array.isArray(m1.data.by_kind) && Array.isArray(m1.data.exits) && Array.isArray(m1.data.entry_spawns), JSON.stringify(m1.data.summary));
  const allMaps = [];
  for (let p = 1; p <= 2; p++) {
    const pg = await j('GET', `/api/domain/maps${q}&limit=200&page=${p}`);
    allMaps.push(...pg.data.items);
  }
  eq('V7 全量地图卡片可取回', allMaps.length, 234);
  const noSpawn = allMaps.find((x) => (x.stats || []).some((s) => s.label === '刷怪' && s.value === '无刷怪区'));
  ok('V7 无刷怪区显式显示「无刷怪区」', !!noSpawn, JSON.stringify(noSpawn && noSpawn.stats));
  const safeMaps = await j('GET', `/api/domain/maps${q}&safe=1&limit=10`);
  ok('V7 safe=1 筛选与安全区徽标一致', safeMaps.data.total > 0 && safeMaps.data.items.every((x) => (x.badges || []).some((b) => b.label === '安全区')), String(safeMaps.data.total));
  const bossMaps = await j('GET', `/api/domain/maps${q}&boss=1&limit=10`);
  ok('V7 boss=1 筛选与 BOSS 徽标一致', bossMaps.data.total > 0 && bossMaps.data.items.every((x) => (x.badges || []).some((b) => b.label === 'BOSS')), String(bossMaps.data.total));
  const lvMaps = await j('GET', `/api/domain/maps${q}&lv=10-30&limit=10`);
  ok('V7 lv=10-30 筛选可用', lvMaps.data.total > 0, String(lvMaps.data.total));

  // ── V8：npcs 47 + 相关任务 ──
  const npcs = await j('GET', `/api/domain/npcs${q}&limit=200`);
  eq('V8 npcs total=47', npcs.data && npcs.data.total, 47);
  const chain = await j('GET', `/api/quests/chain${q}`);
  ok('V8 任务链 78 条', chain.data && chain.data.quests.length === 78, String(chain.data && chain.data.quests.length));
  const referencedNpc = (chain.data.quests || []).map((x) => x.giver_npc || x.turn_in_npc).find((k) => npcs.data.items.some((n) => n.biz_key === k));
  const npcDet = await j('GET', `/api/domain/npcs/${encodeURIComponent(npcs.data.items.find((n) => n.biz_key === referencedNpc).asset_id)}${q}`);
  ok('V8 NPC 详情含 related_quests 与 services', npcDet.success === true && npcDet.data.related_quests.length > 0 && Array.isArray(npcDet.data.services), JSON.stringify(npcDet.data.related_quests.slice(0, 2)));
  ok('V8 npc_board / npc_guard 确为真实缺失', !npcs.data.items.some((n) => ['npc_board', 'npc_guard'].includes(n.biz_key)));

  // ── V9：AB-026 /api/validate error=4 ──
  const val = await j('GET', `/api/validate${q}`);
  const errs = (val.data.issues || []).filter((i) => i.severity === 'error');
  eq('V9 validate error=43 → 4', val.data && val.data.summary.error, 4, JSON.stringify(val.data && val.data.summary));
  eq('V9 4 条均为 dangling_ref', errs.filter((e) => e.code === 'dangling_ref').length, 4);
  ok('V9 仅剩 npc_board / npc_guard 真实缺失', errs.every((e) => e.category === 'quest' && ['giver_npc', 'turn_in_npc'].includes(e.field)
    && /npc_board|npc_guard/.test(e.message)), errs.map((e) => `${e.biz_key}:${e.field}`).join(' | '));

  // ── V10：AB-027 概率整池归一 ──
  const boss = await j('GET', `/api/prob-tables/by-key/pool_boss${q}`);
  const probs = (boss.data.entries || []).map((e) => e.probability);
  eq('V10 pool_boss 条目数 7', probs.length, 7, JSON.stringify(probs));
  ok('V10 pool_boss 概率 ≈ 10/10/15/25/15/15/10%',
    probs.every((p, i) => near(`V10 pool_boss[${i}]`, p, [0.1, 0.1, 0.15, 0.25, 0.15, 0.15, 0.1][i]) !== false),
    JSON.stringify(probs));
  near('V10 pool_boss 池内求和 ≈ 1', probs.reduce((s, x) => s + x, 0), 1);

  // ── V11：AB-031 发布 blocked 文案准确 ──
  const diff = await j('GET', `/api/publish/diff${q}`);
  const blockedMonster = ((diff.data && diff.data.blocked) || []).find((b) => b.category === 'monster');
  const blockedSet = ((diff.data && diff.data.blocked) || []).find((b) => b.category === 'equip_set');
  ok('V11 AB-031 monster blocked 文案准确', blockedMonster && blockedMonster.reason.includes('怪物属性尚未开放写回')
    && !blockedMonster.reason.includes('.tres 都不支持') && !blockedMonster.reason.includes('P1 阶段禁止写回'), blockedMonster && blockedMonster.reason);
  ok('V11 equip_set 只读 blocked 文案明确', blockedSet && blockedSet.reason.includes('本期只读登记'), blockedSet && blockedSet.reason);
}

async function main() {
  const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-domain-'));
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
  let pass = 0, fail = 0;
  const ok = (name, cond, extra = '') => {
    if (cond) { pass++; }
    else { fail++; console.log(`  ✗ ${name} ${extra}`); }
  };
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
    const pr = await j('POST', '/api/projects', { name: 'domain-test', path: TMP_PROJECT });
    const pid = pr.data && pr.data.id;
    const first = await j('POST', `/api/projects/${pid}/import`, {});
    ok('首次全量导入 33 分类无错误', first.success === true && first.data.errors.length === 0 && (first.data.missing_categories || []).length === 0, JSON.stringify(first.data && first.data.errors));
    await runDomainAssertions({ j, q: `?project=${pid}`, pid, ok, projectPath: TMP_PROJECT, sourceProject: SOURCE_PROJECT });
    console.log(`domain.test.mjs: 通过 ${pass} / 失败 ${fail}（端口 ${PORT}）`);
    process.exitCode = fail ? 1 : 0;
  } catch (e) {
    console.error('domain.test.mjs 异常:', e, srvLog.slice(-1500));
    process.exitCode = 1;
  } finally {
    srv.kill();
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) main();
