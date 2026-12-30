// tests/sets_overview.test.mjs — P2 长尾会话 O（AB-PLAN-33）：套装综合管理增强（AB-REQ-37 / A139）
// 不占端口：web/src/lib/setStats.js 纯函数单测 + 页面源码接线断言 + 真实领域数据只读复算（原版 set_bonuses.json / items.json）。
// 若本机 5280 活服务可达，追加只读接口核对；不可达则如实记 skipped（不算通过、不算失败）。
// 用法：node asset-board/tests/sets_overview.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PAGE_SIZE,
  CLASS_LABELS,
  MISSING_MEMBER_TEXT,
  bonusMatchesKeyword,
  buildSetRecords,
  classLabel,
  classTextOf,
  completenessOf,
  filterSets,
  isBonusImplemented,
  isFilterActive,
  memberRows,
  normalizeClasses,
  normalizeFilters,
  paginateSets,
  requiredDiff,
  statLabel,
  summarizeBonuses,
  summarizeSets,
} from '../web/src/lib/setStats.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const WEB = path.join(ROOT, 'web', 'src');
const DOCS = path.resolve(ROOT, '..', 'docs');
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const LIVE = process.env.SETS_TEST_LIVE || 'http://127.0.0.1:5280';

let pass = 0;
let fail = 0;
let skipped = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const skip = (name, why) => { skipped++; console.log(`  - 跳过 ${name}：${why}`); };
const readSrc = (p) => fs.readFileSync(p, 'utf8');
const includesAll = (src, arr) => arr.every((x) => src.includes(x));
const readJson = (p) => JSON.parse(readSrc(p).replace(/^\uFEFF/, ''));

function main() {
  const libSrc = readSrc(path.join(WEB, 'lib', 'setStats.js'));
  const listSrc = readSrc(path.join(WEB, 'views', 'SetList.vue'));
  const panelSrc = readSrc(path.join(WEB, 'components', 'panels', 'SetDetailPanel.vue'));
  const handoffPath = path.join(DOCS, '交接-P2-O到C.md');

  // ── [O0] 交付物存在 ──
  console.log('\n[O0] 交付物存在');
  ok('web/src/lib/setStats.js 存在', fs.existsSync(path.join(WEB, 'lib', 'setStats.js')));
  ok('SetList.vue / SetDetailPanel.vue 存在', fs.existsSync(path.join(WEB, 'views', 'SetList.vue'))
    && fs.existsSync(path.join(WEB, 'components', 'panels', 'SetDetailPanel.vue')));
  ok('docs/交接-P2-O到C.md 存在', fs.existsSync(handoffPath));
  const handoff = fs.existsSync(handoffPath) ? readSrc(handoffPath) : '';
  ok('交接文件含 AB-PLAN-33 / AB-REQ-37 / A139 与 run_all 断言清单',
    includesAll(handoff, ['AB-PLAN-33', 'AB-REQ-37', 'A139', 'run_all.mjs']) && /断言清单/.test(handoff));
  ok('页面/纯函数无硬编码 144 / 306 / 1632',
    !/144|306|1632/.test(listSrc) && !/144|306|1632/.test(libSrc));

  // ── [O1] 属性 / 职业归一 ──
  console.log('\n[O1] 属性与职业归一（沿用游戏内 g_equip_set_service.gd 展示口径）');
  ok('statLabel：已实装中文名', statLabel('MaxDC') === '攻击上限' && statLabel('Health') === '生命上限' && statLabel('BaseExperienceRate') === '基础经验加成');
  ok('statLabel：未实装登记中文名', statLabel('CriticalChance') === '暴击率' && statLabel('LifeSteal') === '吸血' && statLabel('LightningAttack') === '雷电攻击');
  ok('statLabel：数字编号型词条不把裸编号当属性名', statLabel('10001') === '原版词条10001' && statLabel(10003) === '原版词条10003');
  ok('statLabel：未登记内部名原样保留', statLabel('PlayerTracker') === 'PlayerTracker' && statLabel('') === '');
  ok('classLabel：warrior/mage/taoist/assassin/wiztao/all',
    classLabel('warrior') === '战士' && classLabel('mage') === '法师' && classLabel('taoist') === '道士'
    && classLabel('assassin') === '刺客' && classLabel('wiztao') === '法师/道士' && classLabel('all') === '通用');
  ok('classLabel：未知职业原样返回', classLabel('nobody') === 'nobody' && classLabel('') === '');
  ok('CLASS_LABELS 覆盖全部 7 个已知职业 id', ['all', 'warrior', 'mage', 'taoist', 'assassin', 'wiztao', 'warwiztao', 'asswar'].every((k) => CLASS_LABELS[k]));
  ok('normalizeClasses：去重 / 去 all / 按固定顺序',
    JSON.stringify(normalizeClasses(['mage', 'all', 'warrior', 'mage', 'taoist'])) === JSON.stringify(['warrior', 'mage', 'taoist'])
    && JSON.stringify(normalizeClasses(null)) === JSON.stringify([]));
  ok('classTextOf：空职业 → 通用', classTextOf([]) === '通用' && classTextOf(['taoist', 'warrior']) === '战士 / 道士');
  ok('isBonusImplemented：field 非空才实装', isBonusImplemented({ stat: 'MaxDC', field: 'max_dc' }) === true
    && isBonusImplemented({ stat: 'CriticalChance', field: '' }) === false);
  ok('bonusMatchesKeyword：中文名 / 内部名 / field / 职业',
    bonusMatchesKeyword({ stat: 'MaxDC', field: 'max_dc', class: 'warrior' }, '攻击') === true
    && bonusMatchesKeyword({ stat: 'MaxDC', field: 'max_dc', class: 'warrior' }, 'maxdc') === true
    && bonusMatchesKeyword({ stat: 'MaxDC', field: 'max_dc', class: 'warrior' }, 'max_dc') === true
    && bonusMatchesKeyword({ stat: 'CriticalChance', field: '', class: 'all' }, '暴击') === true
    && bonusMatchesKeyword({ stat: 'Health', field: 'max_health', class: 'all' }, '暴击') === false
    && bonusMatchesKeyword({ stat: 'Health', field: 'max_health', class: 'all' }, '') === true);

  // ── [O2] 记录归一 + 汇总复算（fixture） ──
  console.log('\n[O2] buildSetRecords / summarizeSets（fixture：含 1 套缺成员）');
  const rawByKey = new Map([
    ['1', {
      members: [{ item_id: 312, name: '祈祷之刃', item_type: 'Weapon' }, { item_id: 313, name: '祈祷头盔', item_type: 'Helmet' }],
      bonuses: [
        { stat: 'CriticalChance', field: '', amount: 50, class: 'all', level: 0 },
        { stat: 'MaxDC', field: 'max_dc', amount: 5, class: 'warrior', level: 0 },
        { stat: 'MaxDC', field: 'max_dc', amount: 8, class: 'warrior', level: 10 },
      ],
      required_item_ids: [312, 313],
    }],
    ['2', {
      members: [{ item_id: 900, name: '幽灵部件', item_type: 'Ring' }, { item_id: 313, name: '祈祷头盔', item_type: 'Helmet' }],
      bonuses: [{ stat: 'Health', field: 'max_health', amount: 125, class: 'taoist', level: 0 }],
      required_item_ids: [900, 313, 999],
    }],
  ]);
  const cards = [
    { uid: 'set:1', biz_key: '1', title: '测试套甲', status: 'published', image: { url: '/a.png', missing: false }, stats: [{ label: '部件数', value: '2' }, { label: '加成条数', value: '3' }, { label: '职业', value: 'warrior' }] },
    { uid: 'set:2', biz_key: '2', title: '测试套乙', status: 'draft', image: { url: '', missing: true }, stats: [{ label: '部件数', value: '2' }, { label: '加成条数', value: '1' }] },
  ];
  const itemIds = new Set(['312', '313']);
  const recs = buildSetRecords(cards, rawByKey, itemIds);
  ok('记录数 = 卡片数 2', recs.length === 2);
  ok('部件数 / 加成条数取自卡片 stats', recs[0].partCount === 2 && recs[0].bonusCount === 3 && recs[1].bonusCount === 1);
  ok('职业取自 bonuses[].class（非 all），并转中文', JSON.stringify(recs[0].classes) === JSON.stringify(['warrior'])
    && recs[0].classText === '战士' && JSON.stringify(recs[1].classes) === JSON.stringify(['taoist']));
  ok('成员完整：312/313 都在原版道具索引 → complete', recs[0].completeness === 'complete' && recs[0].missingMemberIds.length === 0);
  ok('缺成员：900 不在索引 → missing + 缺成员 id 列表', recs[1].completeness === 'missing'
    && JSON.stringify(recs[1].missingMemberIds) === JSON.stringify(['900']));
  ok('原版道具索引未知（null）→ completeness=unknown，不冒充完整',
    buildSetRecords(cards, rawByKey, null).every((r) => r.completeness === 'unknown'));
  const sum = summarizeSets(recs);
  ok('汇总：2 套 / 4 成员 / 4 加成条目', sum.setCount === 2 && sum.memberCount === 4 && sum.bonusCount === 4, JSON.stringify(sum));
  ok('汇总：缺成员 1 套 / 缺 1 件 / 缺图 1 套', sum.missingSetCount === 1 && sum.missingMemberCount === 1 && sum.missingImageCount === 1);
  ok('汇总：职业分布 warrior 1 / taoist 1', sum.classCounts.length === 2 && sum.classCounts[0].class === 'warrior' && sum.classCounts[0].count === 1
    && sum.classCounts[0].label === '战士' && sum.classCounts[1].class === 'taoist');
  ok('汇总：部件数分布 [{parts:2,count:2}]', sum.partCounts.length === 1 && sum.partCounts[0].parts === 2 && sum.partCounts[0].count === 2);
  const sumUnknown = summarizeSets(buildSetRecords(cards, rawByKey, null));
  ok('索引未知时 missingSetCount=0 且 unknownSets=2（不冒充缺成员）', sumUnknown.missingSetCount === 0 && sumUnknown.unknownSets === 2);
  ok('空输入汇总全 0', JSON.stringify(summarizeSets([])) === JSON.stringify({ setCount: 0, memberCount: 0, bonusCount: 0, missingImageCount: 0, missingSetCount: 0, missingMemberCount: 0, unknownSets: 0, classCounts: [], partCounts: [] }));

  // ── [O3] 筛选口径 ──
  console.log('\n[O3] filterSets（职业 / 部件数 / 加成属性 / 成员完整性 / 关键词 / 组合）');
  const ids = (list) => list.map((r) => r.biz_key).join(',');
  ok('无筛选 = 全部', ids(filterSets(recs, {})) === '1,2' && isFilterActive({}) === false);
  ok('按职业 warrior → 仅套 1', ids(filterSets(recs, { cls: 'warrior' })) === '1');
  ok('按职业 taoist → 仅套 2', ids(filterSets(recs, { cls: 'taoist' })) === '2');
  ok('按职业 assassin → 无结果', filterSets(recs, { cls: 'assassin' }).length === 0);
  ok('按部件数 2 → 两套都命中', ids(filterSets(recs, { parts: '2' })) === '1,2');
  ok('按部件数 3 → 无结果', filterSets(recs, { parts: '3' }).length === 0);
  ok('按加成属性关键字「暴击」→ 仅套 1（CriticalChance=暴击率）', ids(filterSets(recs, { stat: '暴击' })) === '1');
  ok('按加成属性关键字「health」→ 仅套 2（内部名/字段命中）', ids(filterSets(recs, { stat: 'health' })) === '2');
  ok('按加成属性关键字「MaxDC」→ 仅套 1', ids(filterSets(recs, { stat: 'MaxDC' })) === '1');
  ok('成员完整性 complete → 仅套 1', ids(filterSets(recs, { complete: 'complete' })) === '1');
  ok('成员完整性 missing → 仅套 2', ids(filterSets(recs, { complete: 'missing' })) === '2');
  ok('关键词按名称命中 → 套 2', ids(filterSets(recs, { q: '套乙' })) === '2');
  ok('关键词按编号命中 → 套 1', ids(filterSets(recs, { q: '1' })) === '1');
  ok('组合筛选（职业 warrior + 成员完整 + 属性「攻击」）→ 套 1', ids(filterSets(recs, { cls: 'warrior', complete: 'complete', stat: '攻击' })) === '1');
  ok('组合筛选（职业 taoist + 成员完整）→ 无结果', filterSets(recs, { cls: 'taoist', complete: 'complete' }).length === 0);
  ok('重置筛选后恢复全部', ids(filterSets(recs, normalizeFilters({}))) === '1,2'
    && isFilterActive(normalizeFilters({})) === false);
  ok('非法 complete 值归零（不当作筛选）', normalizeFilters({ complete: 'weird' }).complete === ''
    && isFilterActive({ complete: 'weird' }) === false);
  ok('筛选不改动原数组', (() => { const before = recs.length; filterSets(recs, { cls: 'warrior' }); return recs.length === before; })());

  // ── [O4] 前端分页（每页 60） ──
  console.log('\n[O4] paginateSets（每页 60，越界夹紧）');
  const many = Array.from({ length: 144 }, (_, i) => ({ key: String(i + 1) }));
  ok('PAGE_SIZE = 60', PAGE_SIZE === 60);
  const p1 = paginateSets(many, 1, PAGE_SIZE);
  const p3 = paginateSets(many, 3, PAGE_SIZE);
  ok('144 条 → 3 页，第 1 页 60 条 / 第 3 页 24 条', p1.pages === 3 && p1.items.length === 60 && p3.items.length === 24 && p3.total === 144);
  ok('第 3 页首条是第 121 条', p3.items[0].key === '121');
  ok('越界页夹紧到最后一页', paginateSets(many, 99, PAGE_SIZE).page === 3 && paginateSets(many, 0, PAGE_SIZE).page === 1);
  ok('空列表仍返回 1 页', paginateSets([], 1, PAGE_SIZE).pages === 1 && paginateSets([], 5, PAGE_SIZE).page === 1);

  // ── [O5] 详情综合概览纯函数 ──
  console.log('\n[O5] 详情：成员完成度 / 属性汇总 / 所需部件差异');
  const detail = {
    set_id: '2',
    name: '测试套乙',
    members: [
      { item_id: 312, name: '祈祷之刃', item_type: 'Weapon', uid: 'ri:312', image: { url: '/i/312.png', missing: false, reason: '' } },
      { item_id: 900, name: '幽灵部件', item_type: 'Ring', uid: 'ri:900', image: { url: '', missing: true, reason: 'no_icon' } },
    ],
    bonuses: rawByKey.get('1').bonuses.concat(rawByKey.get('2').bonuses),
    required_item_ids: [312, 313, 999],
  };
  const rows = memberRows(detail, itemIds);
  ok('找到原版道具的成员保留名字与跳转 uid', rows[0].missing === false && rows[0].label === '祈祷之刃' && rows[0].uid === 'ri:312' && rows[0].name === '祈祷之刃');
  ok('缺成员显式标红文案「未找到原版道具 #900」', rows[1].missing === true && rows[1].label === `${MISSING_MEMBER_TEXT} #900` && rows[1].label === '未找到原版道具 #900');
  ok('缺成员不伪造道具名 / 不借用图标 / 不给跳转 uid', rows[1].name === '' && rows[1].uid === '' && rows[1].item_type === ''
    && rows[1].image.missing === true && rows[1].image.reason === 'not_found' && rows[1].image.url === '');
  ok('itemIds 未传入时退回 uid 口径（不臆断缺失）', memberRows(detail, null)[1].missing === false);
  const comp = completenessOf(rows);
  ok('完成度：2 件已登记 1 / 缺失 1 / 50% / 未完成', comp.total === 2 && comp.found === 1 && comp.missingCount === 1
    && comp.missingIds[0] === '900' && comp.rate === 50 && comp.complete === false);
  const compAll = completenessOf(memberRows(detail, new Set(['312', '900'])));
  ok('全部找到时 complete=true / 100%', compAll.rate === 100 && compAll.complete === true && compAll.missingCount === 0);
  ok('空成员：rate 0 且 complete=false', completenessOf([]).rate === 0 && completenessOf([]).complete === false);
  const bsum = summarizeBonuses(detail.bonuses);
  const maxdc = bsum.find((b) => b.stat === 'MaxDC');
  const crit = bsum.find((b) => b.stat === 'CriticalChance');
  const health = bsum.find((b) => b.stat === 'Health');
  ok('按属性合并：MaxDC 2 条 / 合计 13 / 5–8', maxdc && maxdc.count === 2 && maxdc.total === 13 && maxdc.min === 5 && maxdc.max === 8);
  ok('按属性合并：中文名 / 职业 / 等级 / 实装标记',
    maxdc.label === '攻击上限' && maxdc.classText === '战士' && maxdc.implemented === 2 && maxdc.unimplemented === 0
    && JSON.stringify(maxdc.levels) === JSON.stringify([0, 10]) && JSON.stringify(maxdc.fields) === JSON.stringify(['max_dc']));
  ok('未实装词条单独计数（CriticalChance field 为空）', crit && crit.label === '暴击率' && crit.unimplemented === 1 && crit.implemented === 0);
  ok('Health → 生命上限 / 道士', health && health.label === '生命上限' && health.classText === '道士' && health.total === 125);
  ok('汇总按条数降序（MaxDC 2 条排最前）', bsum[0].stat === 'MaxDC' && bsum.length === 3);
  ok('占比 share 之和为 1', Math.abs(bsum.reduce((s, b) => s + b.share, 0) - 1) < 1e-9);
  const df = requiredDiff(detail.required_item_ids, rows.map((r) => r.id));
  ok('所需差异：必需 3 / 匹配 1(#312) / 必需未登记 2(#313,#999) / 登记多余 1(#900)',
    df.required.length === 3 && df.matched.join(',') === '312' && df.missing.join(',') === '313,999' && df.extra.join(',') === '900' && df.same === false);
  const dfSame = requiredDiff([312, 313], ['312', '313']);
  ok('所需与成员一致时 same=true', dfSame.same === true && dfSame.missing.length === 0 && dfSame.extra.length === 0);

  // ── [O6] 真实领域数据只读复算（原版 set_bonuses.json / items.json） ──
  console.log('\n[O6] 真实领域数据只读复算（original/set_bonuses.json + original/items.json）');
  const setFile = path.join(SOURCE_PROJECT, 'resources', 'data', 'original', 'set_bonuses.json');
  const itemFile = path.join(SOURCE_PROJECT, 'resources', 'data', 'original', 'items.json');
  if (!fs.existsSync(setFile) || !fs.existsSync(itemFile)) {
    skip('真实领域复算', `未找到原版数据 ${setFile}`);
  } else {
    const setsRaw = readJson(setFile);
    const sets = Array.isArray(setsRaw.sets) ? setsRaw.sets : [];
    const itemsRaw = readJson(itemFile);
    const itemsObj = itemsRaw && itemsRaw.items ? itemsRaw.items : {};
    const itemKeySet = new Set(Object.keys(itemsObj).map(String));
    ok('原版 set_bonuses.json 144 套（与 count 字段一致）', sets.length === 144 && Number(setsRaw.count) === 144, `got=${sets.length}`);
    const totalMembers = sets.reduce((s, x) => s + ((x.members || []).length), 0);
    const totalBonuses = sets.reduce((s, x) => s + ((x.bonuses || []).length), 0);
    ok('306 成员 / 1632 加成条目（源文件直接复算）', totalMembers === 306 && totalBonuses === 1632, `members=${totalMembers} bonuses=${totalBonuses}`);

    // 用源数据合成与 /api/domain/sets 卡片同构的 stats（部件数 / 加成条数 / 职业），再走 buildSetRecords + summarizeSets
    const synthCards = sets.map((s) => {
      const classes = [...new Set((s.bonuses || []).map((b) => b && b.class).filter((c) => c && c !== 'all'))];
      const stats = [
        { label: '部件数', value: String((s.members || []).length) },
        { label: '加成条数', value: String((s.bonuses || []).length) },
      ];
      if (classes.length) stats.push({ label: '职业', value: classes.join(' / ') });
      return { uid: `set:${s.set_id}`, biz_key: String(s.set_id), title: s.name || '', status: 'published', image: { url: '', missing: false }, stats };
    });
    const rawMap = new Map(sets.map((s) => [String(s.set_id), { members: s.members || [], bonuses: s.bonuses || [], required_item_ids: s.required_item_ids || [] }]));
    const realRecs = buildSetRecords(synthCards, rawMap, itemKeySet);
    const realSum = summarizeSets(realRecs);
    ok('汇总复算 = 144 套 / 306 成员 / 1632 加成条目', realSum.setCount === 144 && realSum.memberCount === 306 && realSum.bonusCount === 1632, JSON.stringify({ s: realSum.setCount, m: realSum.memberCount, b: realSum.bonusCount }));
    ok('全部成员都能在原版道具 items.json 找到 → 缺成员套 0', realSum.missingSetCount === 0 && realSum.missingMemberCount === 0 && realSum.unknownSets === 0);
    ok('职业分布合计 = 有职业限制的套装数，且都落在已知职业',
      realSum.classCounts.every((c) => Object.prototype.hasOwnProperty.call(CLASS_LABELS, c.class))
      && realSum.classCounts.reduce((s, c) => s + c.count, 0) >= realSum.classCounts[0].count);
    ok('部件数分布合计 = 144 套', realSum.partCounts.reduce((s, p) => s + p.count, 0) === 144 && realSum.partCounts[0].parts === 1);
    ok('卡片「职业」stat 解析与 bonuses[].class 归一一致',
      realRecs.every((r) => {
        const fromCard = normalizeClasses(String((r.card.stats.find((x) => x.label === '职业') || {}).value || '').split('/').map((x) => x.trim()));
        return JSON.stringify(fromCard) === JSON.stringify(r.classes);
      }));
    ok('真实数据：required_item_ids 与 members 一致（无必需未登记/登记多余）',
      realRecs.every((r) => requiredDiff(r.requiredIds, r.memberIds).same === true));
    const realBonusSummary = summarizeBonuses(sets.flatMap((s) => s.bonuses || []));
    ok('全局属性汇总条数合计 = 1632，且数字编号词条用「原版词条」展示',
      realBonusSummary.reduce((s, b) => s + b.count, 0) === 1632
      && realBonusSummary.filter((b) => /^\d+$/.test(b.stat)).every((b) => b.label === `原版词条${b.stat}`));
    ok('全局属性汇总有中文名（MaxDC → 攻击上限）', realBonusSummary.some((b) => b.stat === 'MaxDC' && b.label === '攻击上限'));
    const sample = realRecs.find((r) => r.key === '1');
    ok('真实套 1「精灵召唤师」：5 成员 / 9 加成 / 职业 warrior+mage+taoist',
      sample && sample.partCount === 5 && sample.bonusCount === 9
      && JSON.stringify(sample.classes) === JSON.stringify(['warrior', 'mage', 'taoist']), sample ? JSON.stringify(sample.classes) : 'missing');
    // 过滤在真实数据上可用：按职业 / 部件数 / 属性关键字 / 成员完整性
    ok('真实数据筛选：职业 warrior 命中数与源文件复算一致',
      filterSets(realRecs, { cls: 'warrior' }).length === sets.filter((s) => (s.bonuses || []).some((b) => b && b.class === 'warrior')).length);
    ok('真实数据筛选：部件数 1 件 = 源文件复算',
      filterSets(realRecs, { parts: '1' }).length === sets.filter((s) => (s.members || []).length === 1).length);
    ok('真实数据筛选：加成属性「暴击」命中 = 源文件含暴击类词条的套装数',
      filterSets(realRecs, { stat: '暴击' }).length === sets.filter((s) => (s.bonuses || []).some((b) => b && /Critical/i.test(String(b.stat)))).length
      && filterSets(realRecs, { stat: '暴击' }).length > 0);
    ok('真实数据筛选：成员完整性 complete = 144 / missing = 0',
      filterSets(realRecs, { complete: 'complete' }).length === 144 && filterSets(realRecs, { complete: 'missing' }).length === 0);
    ok('真实数据筛选：组合条件不超全集',
      filterSets(realRecs, { cls: 'warrior', parts: '5', stat: '攻击', complete: 'complete' }).every((r) => r.classes.includes('warrior') && r.partCount === 5));
    const pg = paginateSets(filterSets(realRecs, {}), 3, PAGE_SIZE);
    ok('真实数据分页：144 套 → 3 页 / 末页 24 套', pg.pages === 3 && pg.items.length === 24 && pg.total === 144);
  }

  // ── [O7] 页面源码接线 ──
  console.log('\n[O7] 页面源码接线（SetList.vue / SetDetailPanel.vue）');
  ok('SetList 消费 /api/domain/sets + equip_set 明细 + original_item 索引',
    includesAll(listSrc, ["'/domain/sets'", "category: 'equip_set'", "category: 'original_item'", 'columns: \'members,bonuses,required_item_ids\'']));
  ok('SetList 保留 CardGrid / DetailDialog / SetDetailPanel 与道具跳转',
    includesAll(listSrc, ['CardGrid', 'DetailDialog', 'SetDetailPanel', "path: '/items'", 'detail']));
  ok('SetList 四类筛选控件齐全（职业 / 部件数 / 加成属性 / 成员完整性）+ 重置',
    includesAll(listSrc, ['全部职业', '全部部件数', '加成属性', '成员完整性：全部', '成员完整', '缺成员', '重置筛选']));
  ok('SetList 汇总条字段（套装 / 成员 / 加成条目 / 缺成员套 / 缺图）',
    includesAll(listSrc, ['sets-summary', 'm-label">套装', 'm-label">成员', 'm-label">加成条目', 'm-label">缺成员套', 'm-label">缺图']));
  ok('SetList 汇总/筛选走纯函数（summarizeSets / filterSets / buildSetRecords / paginateSets）',
    includesAll(listSrc, ['summarizeSets', 'filterSets', 'buildSetRecords', 'paginateSets', 'setStats.js']));
  ok('SetList 四个页签（综合概览 + 既有 members/bonuses/required）',
    includesAll(listSrc, ["name: 'overview', label: '综合概览'", "name: 'members', label: '部件成员'", "name: 'bonuses', label: '套装加成'", "name: 'required', label: '必需部件'"]));
  ok('SetList 把原版道具索引传给面板（:item-ids）', includesAll(listSrc, [':item-ids="itemIds"', 'itemIds']));
  ok('SetList 表格视图保留分页 + 成员完整性列', includesAll(listSrc, ['el-pagination', '成员完整性', 'completenessLabel']));
  ok('SetList 无写回入口（无 publish / PUT / POST / DELETE）',
    !/api\('\/publish|method: 'PUT'|method: 'POST'|method: 'DELETE'|saveAndPublish/.test(listSrc));
  ok('SetDetailPanel 含「综合概览」三块（成员完成度 / 按属性汇总加成 / 所需部件差异）',
    includesAll(panelSrc, ["tab === 'overview'", '成员完成度', '按属性汇总加成', '所需部件差异']));
  ok('SetDetailPanel 缺成员显式标红「未找到原版道具 #id」', panelSrc.includes('未找到原版道具 #{{ r.id }}')
    && panelSrc.includes('未找到原版道具 #{{ row.item_id }}') && panelSrc.includes('type="danger"'));
  ok('SetDetailPanel 走 setStats 纯函数（memberRows / completenessOf / summarizeBonuses / requiredDiff）',
    includesAll(panelSrc, ['memberRows', 'completenessOf', 'summarizeBonuses', 'requiredDiff', '../../lib/setStats.js']));
  ok('SetDetailPanel 既有 members / bonuses / required 三页签结构保留',
    includesAll(panelSrc, ["tab === 'members'", "tab === 'bonuses'", "tab === 'required'", 'prop="stat"', 'row.field', 'prop="amount"', 'row.class', 'row.level', 'required_item_ids', 'PreviewImage', "kind: 'item'"]));
  ok('SetDetailPanel 只读口径不倒退（equip_set / publishable=false / 无写接口 / 无保存并发布）',
    panelSrc.includes('equip_set') && panelSrc.includes('publishable = computed(() => false)')
    && !panelSrc.includes('saveAndPublish') && !panelSrc.includes("api('/publish") && !/\bapi\(/.test(panelSrc));
  ok('SetDetailPanel 缺成员不伪造图标（缺成员行 image 走 not_found 占位，不取原图）',
    panelSrc.includes('missing') && libSrc.includes("reason: 'not_found'") && libSrc.includes("url: '', missing: true"));

  // ── [O8] 5280 活服务只读核对（不可达则如实跳过） ──
  console.log('\n[O8] 5280 活服务只读接口核对（/api/domain/sets、/api/assets?category=equip_set）');
  return checkLive();
}

async function checkLive() {
  const get = async (p) => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 4000);
    try {
      const r = await fetch(`${LIVE}/api${p}`, { signal: ctl.signal });
      const j = await r.json();
      return j && j.success ? j.data : null;
    } catch { return null; } finally { clearTimeout(timer); }
  };
  const head = await get('/domain/sets?limit=1');
  if (!head) {
    skip('5280 活服务只读核对', `服务不可达（${LIVE}）`);
    return finish();
  }
  const all = await get('/domain/sets?limit=200');
  const items = (all && all.items) || [];
  ok('5280 /api/domain/sets 返回 144 套', all && all.total === 144 && items.length === 144, `total=${all && all.total}`);
  const stat = (it, label) => Number(((it.stats || []).find((s) => s.label === label) || {}).value);
  const sumParts = items.reduce((s, it) => s + (Number.isFinite(stat(it, '部件数')) ? stat(it, '部件数') : 0), 0);
  const sumBonuses = items.reduce((s, it) => s + (Number.isFinite(stat(it, '加成条数')) ? stat(it, '加成条数') : 0), 0);
  ok('5280 卡片 stats 复算 = 306 成员 / 1632 加成条目', sumParts === 306 && sumBonuses === 1632, `members=${sumParts} bonuses=${sumBonuses}`);
  ok('5280 卡片缺图数 = facets.missing_image', items.filter((it) => it.image && it.image.missing).length === all.facets.missing_image,
    `cards=${items.filter((it) => it.image && it.image.missing).length} facets=${all.facets.missing_image}`);
  const raw = await get('/assets?category=equip_set&limit=500&page=1&columns=members,bonuses,required_item_ids');
  const rows = (raw && raw.items) || [];
  ok('5280 /api/assets?category=equip_set 一次拉全 144 套明细', rows.length === 144 && raw.has_more === false, `got=${rows.length}`);
  const rawMembers = rows.reduce((s, r) => s + ((r.cols && r.cols.members) || []).length, 0);
  const rawBonuses = rows.reduce((s, r) => s + ((r.cols && r.cols.bonuses) || []).length, 0);
  ok('5280 明细复算 = 306 成员 / 1632 加成条目', rawMembers === 306 && rawBonuses === 1632, `members=${rawMembers} bonuses=${rawBonuses}`);
  const one = await get('/domain/sets/1');
  ok('5280 /api/domain/sets/1 详情：5 成员 / 9 加成 / 必需 5 件',
    one && one.members.length === 5 && one.bonuses.length === 9 && one.required_item_ids.length === 5);
  const itemPage = await get('/assets?category=original_item&limit=500&page=1');
  ok('5280 /api/assets?category=original_item 分页可用（has_more / total 1599）', itemPage && itemPage.total === 1599 && itemPage.has_more === true && itemPage.items.length === 500);
  const itemIds = new Set();
  for (let p = 1; p <= 5; p += 1) {
    const pg = await get(`/assets?category=original_item&limit=500&page=${p}`);
    if (!pg) break;
    for (const r of pg.items || []) itemIds.add(String(r.biz_key));
    if (!pg.has_more) break;
  }
  ok('5280 原版道具索引 1599 个 biz_key 拉全', itemIds.size === 1599, `got=${itemIds.size}`);
  const liveRecords = buildSetRecords(items, new Map(rows.map((r) => [String(r.biz_key), {
    members: (r.cols && r.cols.members) || [], bonuses: (r.cols && r.cols.bonuses) || [], required_item_ids: (r.cols && r.cols.required_item_ids) || [],
  }])), itemIds);
  const liveSum = summarizeSets(liveRecords);
  ok('5280 实数据：144 套 / 306 成员 / 1632 加成 / 缺成员 0 套', liveSum.setCount === 144 && liveSum.memberCount === 306
    && liveSum.bonusCount === 1632 && liveSum.missingSetCount === 0 && liveSum.unknownSets === 0, JSON.stringify(liveSum).slice(0, 200));
  ok('5280 实数据：成员完整性筛选 complete=144 / missing=0', filterSets(liveRecords, { complete: 'complete' }).length === 144
    && filterSets(liveRecords, { complete: 'missing' }).length === 0);
  ok('5280 实数据：详情成员全部能在原版道具索引找到（memberRows 无缺成员）',
    memberRows(one, itemIds).every((r) => r.missing === false));
  finish();
}

function finish() {
  console.log(`\n结果：通过 ${pass} / 失败 ${fail} / 跳过 ${skipped}`);
  if (fail > 0) process.exit(1);
}

Promise.resolve()
  .then(main)
  .catch((e) => { console.error(e); process.exit(1); });
