// tests/config_groups.test.mjs — AB-PLAN-48 / A154（会话 AD）：全局参数业务分组与中文说明回归
// 用法：node asset-board/tests/config_groups.test.mjs
// 端口 5270：本脚本为纯模块 + 只读接口核对，不绑定端口（与既有 ui_cards / card_shell 同口径）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB = path.join(ROOT, 'web', 'src');
const DOCS = path.resolve(ROOT, '..', 'docs');
const read = (...p) => fs.readFileSync(path.join(WEB, ...p), 'utf8');

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const includesAll = (src, arr) => arr.every((x) => src.includes(x));

// 真实 GET /api/configs 330 条的 group_key 分布快照（5280 不可达时用于离线核对）
const REAL_DISTRIBUTION = [
  ['数值/drop', 133], ['数值/enemy', 29], ['数值/special_equipment', 25], ['数值/combat_feedback', 22],
  ['数值/enhance', 18], ['数值/damage_text', 13], ['数值/affix', 12], ['数值/boss', 12],
  ['数值/combat_fx', 12], ['数值/death', 8], ['数值/leveling', 7], ['数值/summon', 7],
  ['发布/回归', 6], ['数值/shop', 6], ['数值/表', 5], ['数值/guide', 5],
  ['数值/职业', 3], ['数值/hit', 2], ['数值/player', 2], ['卡牌', 1],
  ['数值/poison', 1], ['数值/spawn', 1],
];

async function fetchLiveConfigs() {
  try {
    const r = await fetch('http://127.0.0.1:5280/api/configs?limit=500', { signal: AbortSignal.timeout(2500) });
    if (!r.ok) return null;
    const j = await r.json();
    const data = j.data || j;
    return Array.isArray(data.items) ? data.items : null;
  } catch {
    return null;
  }
}

async function main() {
  const cg = await import(pathToFileURL(path.join(WEB, 'lib', 'configGroups.js')).href);

  // ─── 1. 映射表口径 ───
  console.log('\n[1] 业务分组映射（真实 group_key → 中文业务组名/说明/排序）');
  {
    const keys = cg.CONFIG_GROUPS.map((g) => g.key);
    ok('映射覆盖真实 22 个 group_key 且无重复', keys.length === 22 && new Set(keys).size === 22);
    ok('映射与真实分布集合完全一致（不臆造分组）', eq([...keys].sort(), REAL_DISTRIBUTION.map((x) => x[0]).sort()));
    ok('排序严格递增且唯一', cg.CONFIG_GROUPS.every((g, i) => Number.isFinite(g.order) && (i === 0 || g.order > cg.CONFIG_GROUPS[i - 1].order)));
    ok('每条映射均有中文业务组名与说明', cg.CONFIG_GROUPS.every((g) => /[\u4e00-\u9fa5]/.test(g.name) && g.description.length > 4));
    ok('经验/属性/金币/掉落/强化/卡牌/发布回归均按真实分布映射', ['数值/leveling', '数值/职业', '数值/shop', '数值/drop', '数值/enhance', '卡牌', '发布/回归']
      .every((k) => cg.CONFIG_GROUP_MAP[k] && cg.CONFIG_GROUP_MAP[k].name));
    ok('groupInfoOf 已知组返回中文名与 rawKey', cg.groupInfoOf('数值/drop').name === cg.CONFIG_GROUP_MAP['数值/drop'].name && cg.groupInfoOf('数值/drop').rawKey === '数值/drop');
    ok('groupInfoOf 未知组显式标记 known=false 并保留 rawKey', cg.groupInfoOf('未知/测试组').known === false && cg.groupInfoOf('未知/测试组').rawKey === '未知/测试组');
    ok('未分组桶常量存在且带说明', cg.UNGROUPED_KEY === '__ungrouped__' && cg.UNGROUPED_GROUP.name.includes('其他') && cg.UNGROUPED_GROUP.name.includes('未分组'));
  }

  // ─── 2. 真实 330 条覆盖核对（优先只读 5280，不可达用分布快照）───
  console.log('\n[2] 真实 330 条分组覆盖与导航计数');
  {
    const live = await fetchLiveConfigs();
    let items;
    if (live) {
      items = live;
      ok('只读 5280 GET /api/configs 返回 330 条', items.length === 330, `实际 ${items.length}`);
    } else {
      items = REAL_DISTRIBUTION.flatMap(([group_key, count]) => Array.from({ length: count }, (_, i) => ({ group_key, key: `${group_key}.#${i}` })));
      console.log('  ℹ 5280 不可达，使用真实分布快照（330 条）离线核对');
    }
    const cov = cg.groupCoverage(items);
    ok('330 条全部命中已知业务组（覆盖率 100%）', cov.total === 330 && cov.known === 330 && cov.unknown === 0 && cov.rawKeys.length === 0, JSON.stringify(cov));
    const nav = cg.buildGroupNav(items);
    ok('导航只列真实存在的 22 组，不臆造空分组', nav.length === 22 && nav.every((g) => g.count > 0));
    ok('导航条目数总和 = 330', nav.reduce((s, g) => s + g.count, 0) === 330);
    ok('导航按业务顺序排列且每组带真实条目数', nav.every((g, i) => i === 0 || g.order > nav[i - 1].order)
      && nav.find((g) => g.key === '数值/drop').count === 133 && nav.find((g) => g.key === '发布/回归').count === 6);
    ok('按任一业务组筛选的条目数与导航计数一致', nav.every((g) => cg.filterConfigs(items, { group: g.key }).length === g.count));
    ok('全部筛选（group=""）保留 330 条', cg.filterConfigs(items, { group: '' }).length === 330);
    if (live) {
      ok('中文业务组名参与搜索（如「掉落与爆率」命中 133 条）', cg.filterConfigs(items, { q: '掉落与爆率' }).length === 133);
      const dropRow = items.find((it) => it.key === 'balance.drop.amount_divisor');
      ok('中文 label 主列不以英文 key 直接充当', dropRow && /[\u4e00-\u9fa5]/.test(cg.labelOf(dropRow)), dropRow && cg.labelOf(dropRow));
      ok('后端中文 label 优先保留', cg.labelOf({ key: 'publish.regression.mode', label: '发布后回归模式', group_key: '发布/回归' }) === '发布后回归模式');
      ok('说明缺省回落到业务组说明', cg.descriptionOf({ key: 'balance.drop.amount_divisor', description: '', group_key: '数值/drop' }) === cg.CONFIG_GROUP_MAP['数值/drop'].description);
    }
  }

  // ─── 3. 未知组归桶 ───
  console.log('\n[3] 未知组显式归入「其他 / 未分组」并列出 raw key');
  {
    const mixed = [
      { key: 'balance.drop.amount_divisor', group_key: '数值/drop' },
      { key: 'future.new_config', group_key: '数值/未登记组' },
      { key: 'legacy.flag', group_key: '' },
      { key: 'other.x', group_key: '实验/自定义' },
    ];
    const cov = cg.groupCoverage(mixed);
    ok('覆盖率统计已知 1 / 未知 3（含空串）并列出 raw key', cov.total === 4 && cov.known === 1 && cov.unknown === 3 && eq(cov.rawKeys, ['', '实验/自定义', '数值/未登记组']), JSON.stringify(cov));
    const nav = cg.buildGroupNav(mixed);
    const other = nav.find((g) => g.key === cg.UNGROUPED_KEY);
    ok('导航含「其他 / 未分组」桶且 count=3', !!other && other.count === 3 && other.name.includes('未分组'));
    ok('未分组桶列出全部 raw key（含空串）', eq(other.rawKeys, ['', '实验/自定义', '数值/未登记组']) && other.rawKeys.includes('数值/未登记组'));
    ok('按未分组桶筛选只返回未知组条目', eq(cg.filterConfigs(mixed, { group: cg.UNGROUPED_KEY }).map((x) => x.key), ['future.new_config', 'legacy.flag', 'other.x']));
    ok('未知组不篡改后端 group_key', mixed[1].group_key === '数值/未登记组');
    ok('未知组 labelOf / descriptionOf 安全降级不崩', typeof cg.labelOf(mixed[1]) === 'string' && cg.labelOf(mixed[1]).includes('其他 / 未分组') && cg.descriptionOf(mixed[1]).includes('group_key'));
  }

  // ─── 4. Configs.vue 源码契约（AD-2）───
  console.log('\n[4] Configs.vue 中文业务分组视图与既有能力不倒退');
  {
    const src = read('views', 'Configs.vue');
    ok('接入 lib/configGroups.js 并用于导航/标签/说明', includesAll(src, [
      "from '../lib/configGroups.js'", 'UNGROUPED_KEY', 'buildGroupNav', 'groupInfoOf', 'labelOf', 'descriptionOf',
    ]));
    ok('中文业务分组导航 + 真实条目数', includesAll(src, ['业务分组', 'groupNav', 'group-nav__count', '全部配置', '{{ allItems.length }}']));
    ok('未知组导航展示 raw key', src.includes('group-nav__raw') && src.includes('g.rawKeys.join'));
    ok('表格中文 label 主列 + key 副标题 + 说明列', includesAll(src, ['labelOf(row)', '{{ row.key }}', 'descriptionOf(row)', '配置项（中文名称）']));
    ok('保留搜索 / 清空 / 刷新 / 总数显示', includesAll(src, ['v-model="q"', '清空筛选', '刷新', '显示 {{ items.length }} / 共 {{ allItems.length }} 项']));
    ok('保留版本 / 状态 / 可发布 /  editable 与历史对比', includesAll(src, [
      'v{{ row.version }}', '草稿', '已发布', 'row.writable === true', "endsWith('.tres')", '只读预览',
      '保存（草稿）', '历史版本（config_history）', '回滚',
    ]));
    ok('保留后端接口与发布链路口径', includesAll(src, ["api('/configs?limit=500')", '/configs/${encodeURIComponent(key)}/history', '/rollback', '确认 diff 再写回源文件']));
    ok('既有 ops_pages pure-helpers 契约保留', includesAll(src, ['// <pure-helpers>', 'function filterConfigs', 'function groupOptionsOf', 'function formatConfigValue']));
  }

  // ─── 5. 交接文件 ───
  console.log('\n[5] 交接文件');
  {
    const handoff = path.join(DOCS, '交接-P2-AD到C.md');
    ok('docs/交接-P2-AD到C.md 存在', fs.existsSync(handoff));
    if (fs.existsSync(handoff)) {
      const h = fs.readFileSync(handoff, 'utf8');
      ok('交接写明计划 / 验收 / 端口 / 脚本', includesAll(h, ['AB-PLAN-48', 'A154', '5270', 'config_groups.test.mjs']));
      ok('交接含给 C 的 run_all.mjs 建议断言', h.includes('run_all.mjs'));
    }
  }

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  if (fail) process.exit(1);
  console.log('全部 AD 段（全局参数 330 条业务分组与中文说明）断言通过');
}

main().catch((e) => {
  console.error('config_groups.test 异常：', e && e.stack ? e.stack : e);
  process.exit(1);
});
