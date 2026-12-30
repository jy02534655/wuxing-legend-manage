// tests/ops_pages.test.mjs — P2 追加会话 J（AB-PLAN-28）：总览与运营工具页增强
// 不占端口：源码接线断言 + 从各视图 <pure-helpers> 块提取纯函数做单测。
// 用法：node asset-board/tests/ops_pages.test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const WEB = path.join(ROOT, 'web', 'src');
const DOCS = path.resolve(ROOT, '..', 'docs');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-ops-pages-'));

const readView = (name) => fs.readFileSync(path.join(WEB, 'views', name), 'utf8');
const existsView = (name) => fs.existsSync(path.join(WEB, 'views', name));

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const includesAll = (src, arr) => arr.every((x) => src.includes(x));

async function loadPure(viewFile, exportNames) {
  const src = readView(viewFile);
  const m = src.match(/\/\/ <pure-helpers>\s*([\s\S]*?)\s*\/\/ <\/pure-helpers>/);
  if (!m) throw new Error(`${viewFile} 缺少 pure-helpers 块`);
  const file = path.join(TMP, viewFile.replace(/\.vue$/, '.mjs'));
  fs.writeFileSync(file, `${m[1]}\nexport { ${exportNames.join(', ')} };\n`, 'utf8');
  return import(pathToFileURL(file).href);
}

async function main() {
  const viewNames = ['Overview.vue', 'Gm.vue', 'Prob.vue', 'Saves.vue', 'Configs.vue', 'Categories.vue'];
  const src = Object.fromEntries(viewNames.map((n) => [n, existsView(n) ? readView(n) : '']));

  console.log('\n[J0] 6 个运营视图与交接文件存在');
  ok('6 个运营视图文件存在', viewNames.every(existsView));
  const handoffPath = path.join(DOCS, '交接-P2-J到C.md');
  ok('docs/交接-P2-J到C.md 存在', fs.existsSync(handoffPath));
  const handoff = fs.existsSync(handoffPath) ? fs.readFileSync(handoffPath, 'utf8') : '';
  ok('交接文件含 AB-PLAN-28 与 run_all 断言清单', handoff.includes('AB-PLAN-28') && handoff.includes('run_all.mjs') && /断言清单/.test(handoff));

  console.log('\n[J1] Overview.vue 领域指标卡（真实接口、无硬编码、失败占位）');
  {
    const ov = await loadPure('Overview.vue', [
      'asNumber', 'domainTotal', 'domainSources', 'domainMissingImage', 'sumMissingImages',
      'buildOverviewMetrics', 'fmtMetric', 'sourcesText',
    ]);
    const domains = {
      items: { total: 1671, facets: { sources: { runtime: 1374, merged: 225, demo: 72 }, missing_image: 103 } },
      monsters: { total: 411, facets: { sources: { runtime: 410, merged: 0, demo: 1 }, missing_image: 367 } },
      sets: { total: 144, facets: { sources: { runtime: 144, merged: 0, demo: 0 }, missing_image: 0 } },
      maps: { total: 234, facets: { sources: { runtime: 234, merged: 0, demo: 0 }, missing_image: 12 } },
      npcs: { total: 47, facets: { sources: { runtime: 0, merged: 0, demo: 47 }, missing_image: 10 } },
    };
    const status = { total_categories: 33, imported_categories: 33, missing_categories: [], categories: [] };
    const validate = { summary: { total: 55, error: 4, warn: 51, info: 0, by_code: { missing_media: 51, dangling_ref: 4 } } };
    const gaps = { no_icon: 160, no_price: 2, no_drop_source: [{}, {}, {}], no_quest_reward: 5 };
    const m = ov.buildOverviewMetrics({ status, validate, gaps, domains });
    ok('分类总数 / 已导入 / 缺失来自 /api/import/status', m.categories.total === 33 && m.categories.imported === 33 && m.categories.missingCount === 0, JSON.stringify(m.categories));
    ok('道具 1671 与 runtime/merged/demo 分布精确', m.items.total === 1671 && m.items.sources.runtime === 1374 && m.items.sources.merged === 225 && m.items.sources.demo === 72, JSON.stringify(m.items));
    ok('怪物 411 / 套装 144 / 地图 234 / NPC 47 精确', m.monsters.total === 411 && m.sets.total === 144 && m.maps.total === 234 && m.npcs.total === 47);
    ok('校验 error 4 / missing_media 51 / dangling_ref 4', m.validation.error === 4 && m.validation.missing_media === 51 && m.validation.dangling_ref === 4);
    ok('缺图统计按领域 facets.missing_image 合计（103+367+0+12+10=492）', m.missingImages.total === 492 && m.missingImages.by.items === 103 && m.missingImages.by.monsters === 367, JSON.stringify(m.missingImages));
    ok('缺口统计来自 /api/validate/gaps（数组转长度）', m.gaps.no_icon === 160 && m.gaps.no_price === 2 && m.gaps.no_drop_source === 3 && m.gaps.no_quest_reward === 5, JSON.stringify(m.gaps));

    const empty = ov.buildOverviewMetrics({});
    ok('接口缺失时全部为 null 占位，不伪造 0/假数', empty.categories.total === null && empty.items.total === null && empty.monsters.total === null && empty.validation.error === null && empty.missingImages.total === null, JSON.stringify(empty));
    ok('fmtMetric(null) 显示「—」', ov.fmtMetric(null) === '—' && ov.fmtMetric(0) === '0' && ov.fmtMetric(144) === '144');
    ok('domainSources 缺失时返回 null（不虚构分布）', ov.domainSources(null) === null && ov.domainTotal({ total: 12 }) === 12);
    ok('sourcesText 可读', ov.sourcesText({ runtime: 1374, merged: 225, demo: 72 }) === 'runtime 1374 / merged 225 / demo 72');

    ok('Overview.vue 消费真实接口（domain/import status/validate/gaps/publish jobs）',
      includesAll(src['Overview.vue'], ["'/import/status'", "'/validate'", "'/validate/gaps'", "'/publish/jobs'", "'/domain/items?limit=1'", "'/domain/monsters?limit=1'", "'/domain/sets?limit=1'", "'/domain/maps?limit=1'", "'/domain/npcs?limit=1'"]));
    ok('Overview.vue 无硬编码领域假数（1671/411/144/234）', !/1671|411|144|234/.test(src['Overview.vue']));
    ok('Overview.vue 失败显示明确占位与失败列表', includesAll(src['Overview.vue'], ['部分指标加载失败', 'failed', 'fmtMetric', '快捷入口', '/system/validate', '/system/prob', '/system/categories']));
  }

  console.log('\n[J2] Gm.vue 15 动作分组 / 参数校验 / 结果历史 / 未连通提示');
  {
    const gm = await loadPure('Gm.vue', ['CORE_ACTION_GROUPS', 'CORE_GROUP_ORDER', 'CORE_ACTION_TYPES', 'validateActionArgs', 'groupActions', 'summarizeResult', 'formatArgsShort']);
    const core15 = ['set_level', 'set_xp_current', 'set_xp_total', 'set_gold', 'add_gold', 'set_capacity', 'teleport', 'unstuck', 'give_item', 'equip_item', 'list_items', 'spawn_monsters', 'clear_enemies', 'undo', 'rollback'];
    ok('核心动作清单为 15 个且与 AB-028 一致', gm.CORE_ACTION_TYPES.length === 15 && core15.every((t) => gm.CORE_ACTION_TYPES.includes(t)), JSON.stringify(gm.CORE_ACTION_TYPES));
    ok('分组名精确为 角色 / 道具装备 / 刷怪 / 撤销回滚', ['角色', '道具装备', '刷怪', '撤销回滚'].every((g) => Object.values(gm.CORE_ACTION_GROUPS).includes(g)));

    const grouped = gm.groupActions([
      { type: 'set_level', group: '角色', args: [] },
      { type: 'give_item', group: '道具装备', args: [] },
      { type: 'spawn_monsters', group: '刷怪', args: [] },
      { type: 'rollback', group: '撤销回滚', args: [] },
      { type: 'learn_skill', group: '时间与成长', args: [] },
    ]);
    ok('groupActions 按固定顺序分组且保留动作', grouped.map((g) => g.name).join(',') === '角色,道具装备,刷怪,撤销回滚,时间与成长' && grouped[0].actions[0].type === 'set_level', JSON.stringify(grouped.map((g) => g.name)));

    const setLevel = { type: 'set_level', args: [{ name: 'level', kind: 'int', required: true, label: '等级' }] };
    ok('必填缺失被前端拦截', gm.validateActionArgs(setLevel, {}).ok === false && gm.validateActionArgs(setLevel, {}).errors[0].field === 'level');
    ok('int 非整数 / 非法字符串被前端拦截', gm.validateActionArgs(setLevel, { 'set_level.level': 'abc' }).ok === false
      && gm.validateActionArgs(setLevel, { 'set_level.level': '1.5' }).ok === false);
    const good = gm.validateActionArgs(setLevel, { 'set_level.level': '42' });
    ok('int 合法值转换为数字', good.ok === true && good.args.level === 42);

    const giveItem = { type: 'give_item', args: [
      { name: 'item_id', kind: 'string', required: true, label: '物品 ID' },
      { name: 'qty', kind: 'int', required: false, label: '数量' },
      { name: 'equip', kind: 'bool', required: false, label: '自动装备' },
    ] };
    ok('string 必填空白被拦截', gm.validateActionArgs(giveItem, { 'give_item.item_id': '  ' }).ok === false);
    const gi = gm.validateActionArgs(giveItem, { 'give_item.item_id': ' iron_sword ', 'give_item.qty': '3', 'give_item.equip': true });
    ok('string/int/bool 合法参数组装正确', gi.ok && gi.args.item_id === 'iron_sword' && gi.args.qty === 3 && gi.args.equip === true, JSON.stringify(gi));
    ok('可选参数缺省不产生 NaN/空串，bool 缺省 false', (() => {
      const r = gm.validateActionArgs(giveItem, { 'give_item.item_id': 'iron_sword' });
      return r.ok && r.args.item_id === 'iron_sword' && r.args.equip === false && !Object.prototype.hasOwnProperty.call(r.args, 'qty');
    })());

    ok('Gm.vue 覆盖 15 个核心动作字符串与参数名（AB-028 回归）',
      includesAll(src['Gm.vue'], core15.map((t) => `'${t}'`)) && includesAll(src['Gm.vue'], ["name: 'value'", "name: 'total'", "name: 'n'", "name: 'amount'", "name: 'item_id'", "name: 'kind'", "name: 'count'", "name: 'level'"]));
    ok('Gm.vue 分组渲染 + 参数示例 + 前端校验 + 结果历史 + 未连通提示',
      includesAll(src['Gm.vue'], ['v-for="a in g.actions"', 'example', 'validateActionArgs', 'localHistory', '本次会话动作历史', '操作历史（桥接侧）', '游戏桥接未连接', "api('/gm/action'", 'runAction']));
    ok('Gm.vue 不改后端白名单/令牌定义', !src['Gm.vue'].includes('ALLOWED_ACTIONS = new Set') && !src['Gm.vue'].includes('ASSETBOARD_GM_TOKEN'));
    ok('summarizeResult 区分成功与失败摘要', gm.summarizeResult({ ok: true, result: { level: 10 } }).includes('level') && gm.summarizeResult({ ok: false, error: 'action_not_allowed', message: 'x' }).includes('action_not_allowed'));
  }

  console.log('\n[J3] Prob.vue 权重条 / 百分比 / cond 区间 / 搜索 / CSV');
  {
    const pb = await loadPure('Prob.vue', ['totalWeightOf', 'entryProbRatio', 'entryPercent', 'entryPercents', 'formatPercent', 'formatCond', 'filterTables', 'csvCell', 'entriesToCsv', 'downloadCsvText']);
    const poolBoss = {
      table_key: 'pool_boss', kind: 'card_pool',
      entries: [10, 10, 15, 25, 15, 15, 10].map((w, i) => ({
        id: `e${i}`, target_category: 'card', target_key: String(9006 + i), weight: w, min_qty: 1, max_qty: 1,
        probability: w / 100, expected: w / 100,
        cond: [
          { min_level: 20, max_level: 70 }, { min_level: 30, max_level: 80 }, { min_level: 25, max_level: 80 },
          { min_level: 30, max_level: 90 }, { min_level: 40, max_level: 100 }, { min_level: 50, max_level: 150 },
          { min_level: 40, max_level: 120 },
        ][i],
      })),
    };
    ok('pool_boss 权重合计 100', pb.totalWeightOf(poolBoss.entries) === 100);
    ok('pool_boss 百分比精确为 10/10/15/25/15/15/10%', JSON.stringify(pb.entryPercents(poolBoss.entries)) === JSON.stringify([10, 10, 15, 25, 15, 15, 10]), JSON.stringify(pb.entryPercents(poolBoss.entries)));
    ok('formatPercent 输出 10% / 25% / 12.5%', pb.formatPercent(10) === '10%' && pb.formatPercent(25) === '25%' && pb.formatPercent(12.5) === '12.5%');
    const noProb = [{ weight: 10 }, { weight: 30 }];
    ok('probability/prob 缺失时回退 weight/total', JSON.stringify(pb.entryPercents(noProb)) === JSON.stringify([25, 75]), JSON.stringify(pb.entryPercents(noProb)));
    ok('兼容 prob 字段', pb.entryPercent({ prob: 0.25 }, 100) === 25);
    ok('formatCond 展示 min/max_level 区间与职业过滤',
      pb.formatCond({ min_level: 20, max_level: 70 }) === 'Lv 20–70'
      && pb.formatCond({ min_level: 30, max_level: 90, class_filter: ['Warrior', 'Mage'] }) === 'Lv 30–90 · 职业: Warrior/Mage'
      && pb.formatCond('{"min_level":1,"max_level":10}') === 'Lv 1–10' && pb.formatCond({}) === '—');
    const tables = [
      { table_key: 'pool_boss', kind: 'card_pool', name: 'BOSS 卡池' },
      { table_key: 'drop_hen', kind: 'drop', name: '小鸡掉落' },
      { table_key: 'drop_wolf', kind: 'drop', name: '狼掉落' },
    ];
    ok('表间搜索按 table_key / name / kind 命中', pb.filterTables(tables, 'boss').length === 1 && pb.filterTables(tables, 'boss')[0].table_key === 'pool_boss'
      && pb.filterTables(tables, 'drop').length === 2 && pb.filterTables(tables, 'card_pool').length === 1 && pb.filterTables(tables, '').length === 3);
    const csv = pb.entriesToCsv(poolBoss);
    const lines = csv.split('\r\n');
    ok('CSV 表头字段完整且导出 7 条 pool_boss 条目', lines[0] === 'table_key,kind,target_category,target_key,weight,percent,probability,min_qty,max_qty,cond,expected' && lines.length === 8, lines[0]);
    ok('CSV 含精确百分比与条件区间', csv.includes('pool_boss,card_pool,card,9006,10,10%,0.1') && csv.includes('9009,25,25%,0.25') && csv.includes('Lv 30–90'));
    ok('CSV 转义特殊字符', pb.csvCell('a,b"c\nd') === '"a,b""c\nd"');
    ok('Prob.vue 接线：权重条 / 百分比 / cond 区间 / 表搜索 / CSV Blob',
      includesAll(src['Prob.vue'], ['weight-bar', 'weight-fill', 'entryPercent', 'formatPercent', 'formatCond', 'weightTotal', 'filteredTables', 'tableQuery', 'entriesToCsv', 'new Blob(', 'URL.createObjectURL', '/prob-tables']));
    ok('Prob.vue 不新增后端概率接口/不前端改概率计算（仍调用既有新增/修改/删除）',
      includesAll(src['Prob.vue'], ['/prob-tables/', '/prob-entries/', '/prob-tables/by-target']) && !src['Prob.vue'].includes('/api/prob-calc'));
  }

  console.log('\n[J4a] Saves.vue 差异摘要与二次确认');
  {
    const sv = await loadPure('Saves.vue', ['numOrDash', 'saveSummaryRows', 'diffSaveSummary', 'buildBackupConfirmText', 'buildRestoreConfirmText']);
    const cur = { file: 'char_a.sav', name: '测试人', level: 20, char_class: 'warrior', gold: 300, map_id: 'town', world_day: 1, save_version: 10, size: 13595, updated_at: '2026-12-30T03:16:32.689Z' };
    const bakWithSummary = { dir: 'saves_2026-12-30T02-00-00', size: 13000, mtime: '2026-12-30T02:00:00.000Z', summary: { level: 18, char_class: 'warrior', gold: 500, map_id: 'town', world_day: 1, save_version: 10 } };
    const diff = sv.diffSaveSummary(cur, bakWithSummary);
    ok('备份带 summary 时做字段级差异对比', diff.hasBackupSummary === true
      && diff.items.find((x) => x.field === 'level').changed === true
      && diff.items.find((x) => x.field === 'level').current === '20'
      && diff.items.find((x) => x.field === 'level').target === '18'
      && diff.items.find((x) => x.field === 'gold').changed === true
      && diff.items.find((x) => x.field === 'map_id').changed === false
      && diff.items.find((x) => x.field === 'size').changed === true, JSON.stringify(diff.items));

    const bakMeta = { dir: 'saves_2026-12-29T00-00-00', size: 13595, mtime: '2026-12-29T00:00:00.000Z' };
    const diffMeta = sv.diffSaveSummary(cur, bakMeta);
    ok('备份无 summary 时只比较 size/time，不伪造字段差异', diffMeta.hasBackupSummary === false
      && !diffMeta.items.some((x) => x.field === 'level')
      && diffMeta.items.find((x) => x.field === 'size').changed === false
      && diffMeta.items.find((x) => x.field === 'time').changed === true, JSON.stringify(diffMeta.items));

    const restoreText = sv.buildRestoreConfirmText(cur, bakWithSummary);
    ok('恢复确认文案含差异摘要与自动备份提醒',
      restoreText.includes('saves_2026-12-30T02-00-00') && restoreText.includes('等级：20 → 18（有差异）') && restoreText.includes('自动备份') && restoreText.includes('确认恢复'), restoreText);
    const restoreMetaText = sv.buildRestoreConfirmText(cur, bakMeta);
    ok('无备份内字段摘要时明确说明不伪造', restoreMetaText.includes('未返回备份内字段摘要') && restoreMetaText.includes('不伪造'));

    const backupText = sv.buildBackupConfirmText(cur, bakMeta);
    ok('备份确认文案含当前档摘要、最近备份与大小差', backupText.includes('char_a.sav') && backupText.includes('等级 20') && backupText.includes('saves_2026-12-29T00-00-00') && backupText.includes('大小差：0 B') && backupText.includes('确认备份'), backupText);
    const backupFirst = sv.buildBackupConfirmText(cur, null);
    ok('无历史备份时提示创建首个备份', backupFirst.includes('尚无台账备份') && backupFirst.includes('确认备份'));

    ok('Saves.vue 接线：备份/恢复二次确认与差异摘要，保留既有入口',
      includesAll(src['Saves.vue'], ['/saves', '/backup', '/restore', '备份存档确认', '恢复存档（二次确认）', '导入存档确认', 'ElMessageBox.confirm', 'buildBackupConfirmText', 'buildRestoreConfirmText', 'diffSaveSummary', '备份', '恢复', '导入存档', '导出', '删除']));
  }

  console.log('\n[J4b] Configs.vue 按组搜索与只读预览');
  {
    const cf = await loadPure('Configs.vue', ['isWritable', 'sourceTag', 'filterConfigs', 'groupOptionsOf', 'formatConfigValue']);
    const items = [
      { key: 'balance.hit.clamp_max', label: '命中上限', group_key: '数值/战斗', writable: true, source_path: 'resources/data/balance.json', value: 5 },
      { key: 'balance.hit.min', label: '命中下限', group_key: '数值/战斗', writable: true, source_path: 'resources/data/balance.json', value: 1 },
      { key: 'cards.pools.defaults', label: '卡池默认', group_key: '卡牌', writable: false, source_path: 'resources/data/cards/card_pools.json', value: { a: 1 } },
      { key: 'exp_table', label: '经验表', group_key: '数值/成长', writable: true, source_path: 'resources/data/exp_table.tres', value: { kills_per_level: 12 } },
    ];
    ok('按组前缀筛选（数值/）', cf.filterConfigs(items, { group: '数值' }).length === 3);
    ok('按关键词搜索 key / 标签 / 说明', cf.filterConfigs(items, { q: '命中' }).length === 2 && cf.filterConfigs(items, { q: 'exp' }).length === 1);
    ok('组 + 关键词组合筛选', cf.filterConfigs(items, { group: '卡牌', q: 'cards' }).length === 1 && cf.filterConfigs(items, { group: '数值/战斗', q: '卡牌' }).length === 0);
    const groups = cf.groupOptionsOf(items);
    ok('分组选项与计数正确（数值/战斗 2 第一）', groups[0].group_key === '数值/战斗' && groups[0].count === 2 && groups.length === 3, JSON.stringify(groups));
    ok('可发布口径为 row.writable === true，TRES 标签区分', cf.isWritable({ writable: true }) === true && cf.isWritable({ writable: false }) === false && cf.isWritable({}) === false
      && cf.sourceTag({ source_path: 'resources/data/exp_table.tres' }) === 'TRES' && cf.sourceTag({ source_path: 'resources/data/balance.json' }) === 'JSON');
    ok('formatConfigValue 对象格式化预览', cf.formatConfigValue({ a: 1, b: [1, 2] }).includes('\n') && cf.formatConfigValue(null) === '（空）');

    ok('Configs.vue 接线：按组搜索 + 只读预览 + 保留后端 writable/TRES 断言',
      includesAll(src['Configs.vue'], ['groupOptions', 'filterConfigs', '只读预览', 'openPreview', 'previewOpen', '/configs?limit=500', 'row.writable === true', "endsWith('.tres')", '/history', '/rollback']));
  }

  console.log('\n[J4c] Categories.vue 33 分类 / 导入状态 / 只读视图');
  {
    const ct = await loadPure('Categories.vue', ['parseJsonArray', 'parseSchema', 'parseListColumns', 'mergeCategoryStatus', 'summarizeCategories', 'filterCategories']);
    ok('schema 兼容数组与旧接口 schema_json 字符串', ct.parseSchema({ schema: [{ key: 'a' }] }).length === 1
      && ct.parseSchema({ schema_json: '[{"key":"b"}]' }).length === 1
      && ct.parseSchema({ schema_json: '{bad' }).length === 0 && ct.parseSchema(null).length === 0);
    ok('list_columns 兼容字符串', ct.parseListColumns({ list_columns: '["a","b"]' }).join(',') === 'a,b');

    const cats = Array.from({ length: 33 }, (_, i) => ({
      key: i < 32 ? `c${i + 1}` : 'original_npc',
      name: `分类${i + 1}`, group_name: '组', key_field: 'id', editor: 'generic',
      asset_count: i < 32 ? 10 : 0, schema_json: '[{"key":"id"}]',
      source_glob: i < 32 ? `resources/data/c${i + 1}.json` : 'resources/data/original/npcs.json',
    }));
    const status = {
      total_categories: 33, imported_categories: 32, missing_categories: ['original_npc'],
      categories: cats.map((c, i) => ({ key: c.key, name: c.name, source_glob: c.source_glob, asset_count: c.asset_count, imported: i < 32 })),
    };
    const merged = ct.mergeCategoryStatus(cats, status, { original_npc: { read_only: true, reason: 'R层只读' } });
    ok('合并 33 分类的 source_glob / asset_count / imported', merged.length === 33
      && merged[0].imported === true && merged[0].asset_count === 10
      && merged[32].key === 'original_npc' && merged[32].imported === false && merged[32].source_glob === 'resources/data/original/npcs.json');
    ok('只读标记来自分类编辑器口径', merged[32].read_only === true && merged[32].read_only_reason === 'R层只读' && merged[0].read_only === null);
    ok('字段数用解析后的 schema 长度', merged[0].schema.length === 1);
    const sum = ct.summarizeCategories(merged, status);
    ok('汇总 33 类 / 已导入 32 / 缺失 1 / 只读 1', sum.total === 33 && sum.imported === 32 && sum.missingCount === 1 && sum.missingKeys[0] === 'original_npc' && sum.readonlyCount === 1, JSON.stringify(sum));
    ok('筛选：缺失分类 / 只看只读 / 关键词', ct.filterCategories(merged, { importFilter: 'missing' }).length === 1
      && ct.filterCategories(merged, { importFilter: 'missing' })[0].key === 'original_npc'
      && ct.filterCategories(merged, { readonlyOnly: true }).length === 1
      && ct.filterCategories(merged, { q: 'npcs.json' }).length === 1
      && ct.filterCategories(merged, { importFilter: 'imported' }).length === 32);

    ok('Categories.vue 接线：/categories + /import/status + editor read_only + 只读视图',
      includesAll(src['Categories.vue'], ["api('/categories')", "api('/import/status')", '/editor', 'source_glob', 'asset_count', 'row.imported', 'read_only', '只读', 'mergeCategoryStatus', 'summarizeCategories', 'filterCategories', 'el-switch', '只读分类']));
  }

  console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
