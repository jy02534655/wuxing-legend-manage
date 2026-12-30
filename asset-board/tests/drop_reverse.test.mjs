// tests/drop_reverse.test.mjs — AB-PLAN-49 / A155（会话 AE）：统一爆率反查面板（概率表 ↔ 原版掉落双路径）
// 覆盖：组件纯逻辑（从 SFC 普通 <script> 块直接 import）+ 只读口径核对（源文件 / 5280 只读接口）+ 页面源码断言。
// 不占端口（分工指定 5269，实际不绑定端口）：纯函数 + 只读核对。
// 用法：node asset-board/tests/drop_reverse.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const WEB = path.join(ROOT, 'web', 'src');
const DOCS = path.resolve(ROOT, '..', 'docs');
const GAME = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const LIVE = 'http://127.0.0.1:5280';

const read = (...p) => fs.readFileSync(path.join(WEB, ...p), 'utf8');
const exists = (...p) => fs.existsSync(path.join(WEB, ...p));
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const includesAll = (src, arr) => arr.every((x) => src.includes(x));

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const info = (text) => console.log(`  ℹ ${text}`);

// 从 SFC 的普通 <script> 块 import 纯函数（相对 import 改写为绝对 file URL）
async function importPlainSfc(relFile) {
  const src = fs.readFileSync(path.join(WEB, ...relFile), 'utf8');
  const m = src.match(/<script>([\s\S]*?)<\/script>/);
  if (!m) throw new Error(relFile.join('/') + ' 缺少普通 <script> 块');
  const abs = pathToFileURL(path.join(WEB, 'lib', 'dropImpact.js')).href;
  const code = m[1].replace(/from '\.\.\/lib\/dropImpact\.js'/, "from '" + abs + "'");
  return import('data:text/javascript;charset=utf-8,' + encodeURIComponent(code));
}

async function fetchJson(url) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(2500) });
    if (!r.ok) return null;
    const j = await r.json();
    return j && j.success ? j.data : null;
  } catch {
    return null;
  }
}

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

async function main() {
  // ─── 1. 反查纯逻辑（组件纯函数）───
  console.log('\n[1] DropReversePanel 纯逻辑');
  {
    const dr = await importPlainSfc(['components', 'DropReversePanel.vue']);
    ok('numericItemId：original_990 → 990；990 → 990；Demo key → 空',
      dr.numericItemId('original_990') === '990' && dr.numericItemId('990') === '990' && dr.numericItemId('iron_sword') === '');
    ok('itemIdCandidates：原版道具给出 original_<id> 与裸 id（不重复）',
      eq(dr.itemIdCandidates('1538', { biz_key: '1538', source_category: 'original_item' }), ['original_1538', '1538']));
    ok('itemIdCandidates：Demo 道具只给自身 key',
      eq(dr.itemIdCandidates('iron_sword', { biz_key: 'iron_sword', source_category: 'item' }), ['iron_sword']));
    ok('itemIdCandidates：裸数字查询补 original_ 前缀',
      dr.itemIdCandidates('990', null).includes('original_990') && dr.itemIdCandidates('990', null).includes('990'));
    ok('monsterIdCandidates：数值查询 → 数值 id', eq(dr.monsterIdCandidates('445', null), [445]));
    ok('monsterIdCandidates：名称查询不臆造 id', eq(dr.monsterIdCandidates('BOSS天堂之门', null), []));

    const groups = [
      { id: 'g1', biz_key: '8#0', name: '鸡 #0', monster_id: 8, monster_name: '鸡', drop_set: 0, rows: [
        { drop_index: 3, item_id: 'original_179', original_item_id: 179, chance: 10, amount: 1, enabled: true, part_only: false },
        { drop_index: 5, item_id: 'original_179', original_item_id: 179, chance: 30, amount: 1, enabled: true, part_only: false },
      ] },
      { id: 'g2', biz_key: '445#0', name: 'BOSS天堂之门 #0', monster_id: 445, monster_name: 'BOSS天堂之门', drop_set: 0, rows: [
        { drop_index: 22233, item_id: 'original_990', original_item_id: 990, chance: 1, amount: 1, enabled: false, part_only: false },
      ] },
    ];
    const idx = dr.buildDropIndex(groups);
    ok('buildDropIndex：按怪物分组（2 只怪各 1 组）', Object.keys(idx.byMonster).length === 2 && idx.byMonster['8'].length === 1 && idx.byMonster['445'].length === 1);
    ok('buildDropIndex：按物品 id 与数值 id 各建一张索引',
      idx.byItem['original_179'].length === 2 && idx.byItemNum['179'].length === 2 && idx.byItemNum['990'].length === 1);
    ok('matchItemHits：按 original_179 命中 2 行', dr.matchItemHits(idx, ['original_179']).length === 2);
    ok('matchItemHits：裸数值 id 同样命中（数值索引）', dr.matchItemHits(idx, ['179']).length === 2);
    ok('matchItemHits：候选重复不重复计行', dr.matchItemHits(idx, ['original_179', '179', 'original_179']).length === 2);
    ok('matchItemHits：未知物品 0 命中（不伪造）', dr.matchItemHits(idx, ['original_999999']).length === 0);
    ok('matchMonsterGroups：命中 1 组', dr.matchMonsterGroups(idx, [8]).length === 1 && dr.matchMonsterGroups(idx, [8])[0].biz_key === '8#0');
    ok('matchMonsterGroups：未知怪物返回空（不伪造）', dr.matchMonsterGroups(idx, [99999]).length === 0);

    const rows = [
      { table_key: 'wolf', kind: 'drop', name: '狼掉落', target_category: 'item', target_key: 'iron_sword', weight: 30, min_qty: 1, max_qty: 2, cond: {} },
      { table_key: 'wolf', kind: 'drop', name: '狼掉落', target_category: 'item', target_key: 'gold', weight: 70, min_qty: 1, max_qty: 1, cond: {} },
    ];
    const details = {
      wolf: { table_key: 'wolf', kind: 'drop', name: '狼掉落', roll_count: 1, entries: [
        { target_category: 'item', target_key: 'iron_sword', weight: 30, probability: 0.3 },
        { target_category: 'item', target_key: 'gold', weight: 70, probability: 0.7 },
      ] },
    };
    const pub = dr.buildPublicReverse(rows, details);
    ok('buildPublicReverse：按表分组且池内权重合计正确', pub.length === 1 && pub[0].table_key === 'wolf' && pub[0].weight_total === 100);
    ok('buildPublicReverse：整池概率取后端 probability', pub[0].entries[0].probability === 0.3 && pub[0].entries[1].probability === 0.7);
    const noProbDetails = {
      wolf: { table_key: 'wolf', kind: 'drop', name: '狼掉落', roll_count: 1, entries: [
        { target_category: 'item', target_key: 'iron_sword', weight: 30 },
        { target_category: 'item', target_key: 'gold', weight: 70 },
      ] },
    };
    ok('buildPublicReverse：条目缺 probability 时回退 weight/池内合计', dr.buildPublicReverse(rows, noProbDetails)[0].entries[0].probability === 0.3);
    ok('buildPublicReverse：缺表详情时如实为 0（无池内权重不伪造）', dr.buildPublicReverse(rows, {})[0].entries[0].probability === 0);
    ok('buildPublicReverse：空输入返回空数组', dr.buildPublicReverse([], {}).length === 0);

    const totals = dr.pathTotals({
      original: { groups: [{ rows: [1, 2] }], hits: [] },
      public: { tables: [{ entries: [1] }] },
    });
    ok('pathTotals：两条路径各自计数（无跨路径合计字段）',
      totals.original.rows === 2 && totals.public.entries === 1 && eq(Object.keys(totals), ['original', 'public']));
    ok('formatCond：Lv 区间 + 职业过滤',
      dr.formatCond({ min_level: 20, max_level: 70, class_filter: ['warrior'] }) === 'Lv 20–70 · 职业: warrior');
    ok('formatCond：空条件 → —', dr.formatCond({}) === '—');
  }

  // ─── 2. 双路径数据事实（源文件只读；5280 可达时再核对接口口径）───
  console.log('\n[2] 双路径数据事实（只读）');
  {
    let monsters = null;
    let drops = null;
    try {
      monsters = readJson(path.join(GAME, 'resources/data/original/monsters.json'));
      drops = readJson(path.join(GAME, 'resources/data/drops/drops.json'));
    } catch (e) {
      info('源项目不可读（' + e.message + '）：跳过源文件口径核对');
    }
    if (monsters) {
      const rows = Array.isArray(monsters.drops) ? monsters.drops : [];
      const groups = new Set(rows.map((r) => String(r.original_monster_id) + '#' + String(r.drop_set)));
      const enabled = rows.filter((r) => r.enabled === true).length;
      ok('逐怪掉落源文件 14754 行', rows.length === 14754, String(rows.length));
      ok('逐怪掉落 407 组（monster_id#drop_set）', groups.size === 407, String(groups.size));
      ok('逐怪掉落启用 14157 / 停用 597', enabled === 14157 && rows.length - enabled === 597, String(enabled));
      const demoKeys = [...new Set(rows.map((r) => String(r.item_id)))].filter((x) => !/^original_\d+$/.test(x));
      ok('逐怪掉落物品 id 以 original_<id> 为主（少数 Demo key）',
        demoKeys.length > 0 && demoKeys.length < 20 && demoKeys.includes('gold'), demoKeys.join(','));
    }
    if (drops) {
      const tables = Array.isArray(drops.entries) ? drops.entries : [];
      const entries = tables.reduce((s, t) => s + (Array.isArray(t.entries) ? t.entries.length : 0), 0);
      const targets = new Set();
      for (const t of tables) for (const e of (t.entries || [])) targets.add(String(e.item_id));
      ok('公共表 11 张表 / 134 条', tables.length === 11 && entries === 134, tables.length + '/' + entries);
      ok('公共表目标全是 Demo key（不含 original_*，只服务未映射原版 ID 的 Demo kind）',
        targets.size > 0 && ![...targets].some((x) => /^original_\d+$/.test(x)));
    }

    const pool = await fetchJson(LIVE + '/api/prob-tables/by-key/pool_boss');
    if (pool) {
      ok('pool_boss 7 条且整池归一不倒退（AB-027）',
        pool.entries.length === 7
        && eq(pool.entries.map((e) => Number(e.weight)), [10, 10, 15, 25, 15, 15, 10])
        && eq(pool.entries.map((e) => Number(e.probability)), [0.1, 0.1, 0.15, 0.25, 0.15, 0.15, 0.1]));
    } else {
      info('5280 不可达：跳过 pool_boss 接口口径核对（源文件口径仍已核对）');
    }
    const liveDropTables = await fetchJson(LIVE + '/api/prob-tables?kind=drop');
    if (liveDropTables) {
      const entries = liveDropTables.reduce((s, t) => s + Number(t.entry_count || 0), 0);
      ok('只读接口 /api/prob-tables?kind=drop → 11 张表 / 134 条', liveDropTables.length === 11 && entries === 134);
    } else {
      info('5280 不可达：跳过公共表接口口径核对');
    }
    const liveGroups = await fetchJson(LIVE + '/api/assets?category=original_drop&limit=1');
    if (liveGroups) {
      ok('只读接口 /api/assets?category=original_drop → 407 组', Number(liveGroups.total) === 407, String(liveGroups.total));
    } else {
      info('5280 不可达：跳过逐怪掉落组接口口径核对');
    }
  }

  // ─── 3. DropReversePanel 源码契约 ───
  console.log('\n[3] DropReversePanel 契约（双路径 / 缺关联 / 只读）');
  {
    const src = read('components', 'DropReversePanel.vue');
    ok('组件标注两条路径（复用 dropImpact 的 DROP_PATHS / PATH_WARNING / CHANCE_NOTE 文案）',
      includesAll(src, ['DROP_PATHS.original.label', 'DROP_PATHS.demo.label', 'PATH_WARNING', 'CHANCE_NOTE']));
    ok('两条路径分区渲染（data-path=original / demo）',
      src.includes('data-path="original"') && src.includes('data-path="demo"'));
    ok('逐怪掉落用 chance 分母 + 单行概率，公共表用权重 + 整池概率（不混算）',
      includesAll(src, ['chance（分母）', '单行概率', '整池概率', '不得混算']));
    ok('缺关联显式标「未找到」且不伪造名字',
      includesAll(src, ['未找到', 'row.link.exists', 'row.link.name || row.item_id']));
    ok('反查数据源限定既有只读接口',
      includesAll(src, ["fetchCategory('original_drop'", "'/assets?category='", '/prob-tables/by-target', '/prob-tables/by-key/', '/domain/items', '/domain/monsters']));
    ok('组件只读：不发写请求、不直写源文件',
      !src.includes("method: 'PUT'") && !src.includes("method: 'POST'") && !src.includes("method: 'DELETE'") && !src.includes('/api/publish'));
    ok('对外暴露 setQuery（概率表行一键跳反查）', src.includes('defineExpose') && src.includes('setQuery'));
    ok('反查结果可跳概率表 / 怪物 / 道具详情', includesAll(src, ["emit('open-table'", "emit('open-detail'"]));
    ok('两条路径各自计数，不给跨路径合计', src.includes('pathTotals') && src.includes('totals.original.rows') && src.includes('totals.public.entries'));
  }

  // ─── 4. Prob.vue 接入断言 ───
  console.log('\n[4] Prob.vue 接入（反查页签 / 双向跳转 / 不倒退）');
  {
    const src = read('views', 'Prob.vue');
    ok('Prob.vue 引入反查面板并加「反查」页签',
      includesAll(src, ['DropReversePanel', '<el-tab-pane label="反查" name="reverse">', 'activeView']));
    ok('概率表行可一键跳反查', includesAll(src, ['jumpReverse(row)', 'setQuery']));
    ok('反查结果可跳概率表（?table= 深链）',
      includesAll(src, ['onOpenTable', "path: '/system/prob'", 'table: tableKey']));
    ok('反查结果可跳怪物 / 道具详情（?detail= 深链）',
      includesAll(src, ['onOpenDetail', "path: '/monsters'", "path: '/items'", 'detail: payload.uid']));
    ok('既有概率表展示与编辑能力不倒退',
      includesAll(src, ['weight-bar', 'weight-fill', 'entryPercent', 'formatCond', 'weightTotal', 'filteredTables', 'tableQuery',
        'entriesToCsv', 'new Blob(', 'URL.createObjectURL', '/prob-tables/', '/prob-entries/', '/prob-tables/by-target',
        '反查：某个物品 / 卡牌出现在哪些表里', '导出当前表 CSV', '新增条目', 'openEdit', 'remove']));
    ok('Prob.vue 未改概率计算口径（仍用既有整池归一字段，未新增后端接口）',
      src.includes('entryProbRatio') && src.includes('probability') && !src.includes('/api/prob-calc'));
    ok('Prob.vue 仍保留 pure-helpers 块（ops_pages 提取契约）',
      /\/\/ <pure-helpers>[\s\S]*\/\/ <\/pure-helpers>/.test(src));
  }

  // ─── 5. 交接文件 ──
  console.log('\n[5] 交接文件');
  {
    const handoff = path.join(DOCS, '交接-P2-AE到C.md');
    ok('docs/交接-P2-AE到C.md 存在', fs.existsSync(handoff));
    if (fs.existsSync(handoff)) {
      const h = fs.readFileSync(handoff, 'utf8');
      ok('交接写明计划 / 验收 / 端口 / 脚本',
        includesAll(h, ['AB-PLAN-49', 'A155', '5269', 'drop_reverse.test.mjs']));
      ok('交接含给 C 的 run_all.mjs 建议断言', h.includes('run_all.mjs'));
      ok('交接含未来合并菜单建议（掉落与爆率）', h.includes('掉落与爆率'));
      ok('交接写明未改动清单（navigation.js / 后端 / 原版掉落组件）',
        includesAll(h, ['navigation.js', 'OriginalDropList', 'DropList']));
    }
  }

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  if (fail) process.exit(1);
  console.log('全部 AE 段（统一爆率反查）断言通过');
}

main().catch((e) => {
  console.error('drop_reverse.test 异常：', e && e.stack ? e.stack : e);
  process.exit(1);
});
