import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const WEB = path.join(ROOT, 'web', 'src');
const DOCS = path.resolve(ROOT, '..', 'docs');
const PORT = Number(process.env.PUBLISH_IMPACT_PORT || 5220);
const BASE = `http://127.0.0.1:${PORT}`;
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const PROJECT_ID = 'proj_publish_impact_test';
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-publish-impact-'));
const PROJECT_PATH = path.join(DATA_DIR, 'proj');
const LINK_ASSETS = path.join(PROJECT_PATH, 'assets');
const DOC_SELF = path.join(DOCS, '交接-P2-CB到C.md');

process.env.ASSETBOARD_DATA_DIR = DATA_DIR;

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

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

function makeSampleDiff() {
  return {
    files: [
      {
        path: 'resources/data/items/items.json',
        fingerprint: { indent: '  ', eol: '\r\n', trailingNewline: true, bom: false },
        fingerprint_desc: 'indent=2sp eol=CRLF trailingNewline=Y bom=N',
        changes: [
          {
            asset_id: 'ast_item_1', category: 'item', biz_key: 'health_potion_small', name: '小血瓶', is_new: false,
            changes: [
              { field: 'price', label: '价格', old: 10, new: 12 },
              { field: 'name', label: '名称', old: '小血瓶', new: '小型血瓶' },
              { field: 'stock_template', label: '商品模板', old: ['wood_sword'], new: ['wood_sword', 'iron_sword'] },
            ],
          },
        ],
      },
      {
        path: 'resources/data/original/monsters.json',
        fingerprint: null,
        fingerprint_reason: '源文件不存在：resources/data/original/monsters.json',
        changes: [
          {
            asset_id: 'ast_drop_1', category: 'original_drop', biz_key: 'mob_1_set0', name: '掉落组 1', is_new: false,
            changes: [
              { field: 'drops', label: '掉落条目', old: [{ item_id: 'wood_sword', chance: 10 }], new: [{ item_id: 'wood_sword', chance: 20 }] },
            ],
          },
        ],
      },
      {
        path: 'resources/data/balance.json',
        fingerprint: { indent: '\t', eol: '\r\n', trailingNewline: true, bom: false },
        changes: [
          {
            asset_id: 'cfg:balance', category: 'config', biz_key: 'balance', name: '数值平衡', is_new: true,
            changes: [
              { field: 'gold_rate', label: '金币倍率', old: 1, new: 1.5 },
              { field: 'note', label: '说明', old: '旧说明', new: '新说明' },
            ],
          },
        ],
      },
    ],
    blocked: [
      { asset_id: 'ast_ro_1', category: 'original_npc', biz_key: 'npc_1', reason: '只读浏览分类，尚未开放发布写回' },
      {
        category: 'equip_set', count: 3, reasons: ['只读分类，不参与发布写回'],
        items: [{ asset_id: 'ast_set_1', biz_key: 'set_1', name: '套装 1' }],
      },
    ],
    removed_in_source: [
      {
        asset_id: 'ast_removed', category: 'item', biz_key: 'ghost_item', name: '幽灵道具',
        source_path: 'resources/data/items/items.json', reason: '源文件里已经没有该条目，需要显式确认才会写回',
      },
    ],
    total_changes: 6,
    total_assets: 3,
  };
}

function makeRefs() {
  return {
    ast_item_1: {
      in: [
        { from_id: 'ast_shop_1', from_name: '杂货店', from_biz_key: 'shop_general', from_category: 'shop', relation: 'stock_template' },
      ],
      out: [
        { to_id: 'ast_item_9', to_name: '铁剑', to_biz_key: 'iron_sword', to_category: 'item', relation: 'drop' },
      ],
      prob: [{ id: 'pe_1', table_key: 'drop_item_01', weight: 5 }],
      textRefs: [{ id: 'ast_quest_1', category: 'quest', biz_key: 'q_newbie', name: '新手任务' }],
    },
  };
}

async function main() {
  const lib = await import(pathToFileURL(path.join(WEB, 'lib', 'publishImpact.js')).href);

  console.log('\n[1] publishImpact.js 纯函数：归类 / 指纹 / 引用 / 风险 / 筛选');
  {
    ok('红线步骤常量 = 保存草稿 → diff 二次确认 → 发布', eq(lib.REDLINE_STEPS, ['保存草稿', 'diff 二次确认', '发布']) && lib.REDLINE_TEXT === '保存草稿 → diff 二次确认 → 发布');
    ok('红线提示常驻文案含步骤且声明零直接发布入口', lib.REDLINE_HINT.includes(lib.REDLINE_TEXT) && lib.REDLINE_HINT.includes('不提供绕过 diff'));

    ok('字段归类：数值（price）', lib.classifyFieldKind('price', 10, 12) === 'numeric');
    ok('字段归类：文本（name）', lib.classifyFieldKind('name', '旧名', '新名') === 'text');
    ok('字段归类：引用（stock_template / map_id / rewards）',
      lib.classifyFieldKind('stock_template', ['a'], ['a', 'b']) === 'reference'
      && lib.classifyFieldKind('map_id', 'town', 'cave') === 'reference'
      && lib.classifyFieldKind('rewards', [], []) === 'reference');
    ok('字段归类：掉落（drops / 标签含掉落）',
      lib.classifyFieldKind('drops', [], [{ chance: 1 }]) === 'drop'
      && lib.classifyFieldKind('entries', [], [{ a: 1 }], { label: '掉落条目' }) === 'drop');
    ok('字段归类：数字数组 / 空值容错 / 布尔 / 普通对象数组',
      lib.classifyFieldKind('cultivation_req', [0, 50], [0, 50, 999]) === 'numeric'
      && lib.classifyFieldKind('config_value', null, 5) === 'numeric'
      && lib.classifyFieldKind('flag', true, false) === 'text'
      && lib.classifyFieldKind('entries', [{ a: 1 }], [{ a: 1 }], { label: '卡池条目' }) === 'text');
    const cf = lib.classifyField({ field: 'price', label: '价格', old: 10, new: 12 }, 'item');
    ok('classifyField 输出 kind/kind_label/old_text/new_text 且保留原值',
      cf.kind === 'numeric' && cf.kind_label === '数值' && cf.old === 10 && cf.new === 12 && cf.old_text === '10' && cf.new_text === '12');

    const sample = makeSampleDiff();
    const snapshot = JSON.stringify(sample);
    const impact = lib.buildPublishImpact(sample, { allowRestore: false });
    ok('输入 diff 对象零篡改（不重算 / 不改写源值）', JSON.stringify(sample) === snapshot);

    ok('红线契约：enforced=true 且 direct_publish=false',
      impact.redline.enforced === true && impact.redline.direct_publish === false && impact.redline.text === '保存草稿 → diff 二次确认 → 发布');
    ok('汇总计数：3 文件 / 3 资产 / 6 处字段变更',
      impact.totals.files === 3 && impact.totals.assets === 3 && impact.totals.field_changes === 6 && impact.fields.length === 6,
      JSON.stringify(impact.totals));
    ok('归类计数：数值 2 / 文本 2 / 引用 1 / 掉落 1',
      eq(impact.totals.kinds, { numeric: 2, text: 2, reference: 1, drop: 1 }), JSON.stringify(impact.totals.kinds));
    ok('stats_text 复用 publishStats 口径', impact.stats_text === '3 文件 / 3 资产 / 6 处变更', impact.stats_text);

    const f0 = impact.files[0];
    ok('逐文件指纹：items.json 状态 ok 且四维 chips 完整',
      f0.fingerprint.status === 'ok' && f0.fingerprint.ok === true && f0.fingerprint.chips.length === 4
      && f0.fingerprint.text.includes('2 空格') && f0.fingerprint.text.includes('CRLF')
      && f0.fingerprint.text.includes('尾换行=是') && f0.fingerprint.text.includes('BOM=无'),
      JSON.stringify(f0.fingerprint));
    const f1 = impact.files[1];
    ok('逐文件指纹：monsters.json 不可用时给出原始原因（不伪造指纹）',
      f1.fingerprint.status === 'unavailable' && f1.fingerprint.ok === false && f1.fingerprint.available === false
      && f1.fingerprint.reason.includes('源文件不存在') && f1.fingerprint.chips.length === 0,
      JSON.stringify(f1.fingerprint));
    ok('逐文件指纹：balance.json TAB / CRLF chips', impact.files[2].fingerprint.status === 'ok' && impact.files[2].fingerprint.text.includes('缩进=TAB'));

    const itemEntry = impact.entries.find((e) => e.asset_id === 'ast_item_1');
    const dropEntry = impact.entries.find((e) => e.asset_id === 'ast_drop_1');
    const cfgEntry = impact.entries.find((e) => e.asset_id === 'cfg:balance');
    ok('逐条目字段级 old→new 归类：item 条目三类字段按顺序',
      itemEntry.fields.map((x) => x.kind).join(',') === 'numeric,text,reference'
      && itemEntry.fields[0].old === 10 && itemEntry.fields[0].new === 12
      && itemEntry.fields[1].old_text === '小血瓶' && itemEntry.fields[1].new_text === '小型血瓶'
      && itemEntry.fields[2].old_text.includes('wood_sword') && itemEntry.fields[2].new_text.includes('iron_sword'));
    ok('逐条目：掉落条目字段 kind=drop、标签中文、风险 medium',
      dropEntry.fields.length === 1 && dropEntry.fields[0].kind === 'drop' && dropEntry.fields[0].kind_label === '掉落'
      && dropEntry.fields[0].field === 'drops' && dropEntry.risk_level === 'medium'
      && dropEntry.risk_codes.includes('drop_change'));
    ok('逐条目：新增条目 is_new 标记与 info 级别',
      cfgEntry.is_new === true && cfgEntry.risk_level === 'info' && cfgEntry.risk_codes.includes('new_entry'));
    ok('逐文件风险关联：file1 high / file0 low / file2 info',
      f1.risk_level === 'high' && f1.risk_codes.includes('fingerprint_drift')
      && f0.risk_level === 'low' && f0.risk_codes.includes('reference_change')
      && impact.files[2].risk_level === 'info');

    ok('只读 blocked：兼容逐条 + 按分类汇总权重（1 + 3 = 4）',
      impact.blocked.count === 4 && impact.blocked.raw_count === 2 && impact.totals.blocked === 4
      && impact.blocked.categories.includes('original_npc') && impact.blocked.categories.includes('equip_set')
      && impact.blocked.text.includes('只读浏览分类，尚未开放发布写回'));
    ok('只读 blocked：汇总项保留 reasons 与示例条目',
      impact.blocked.grouped.find((g) => g.category === 'equip_set').count === 3
      && impact.blocked.grouped.find((g) => g.category === 'equip_set').items[0].biz_key === 'set_1'
      && impact.blocked.grouped.find((g) => g.category === 'original_npc').count === 1);

    ok('removed_in_source：复用 summarizeRemoved 且默认不写回',
      impact.removed.count === 1 && impact.removed.allow_restore === false
      && impact.removed.items[0].biz_key === 'ghost_item' && impact.removed.items[0].source_path === 'resources/data/items/items.json'
      && impact.removed.requires_confirm === false && impact.removed.hint.includes('默认不写回'));
    ok('removed_in_source：确认文案来自 removedConfirmText（含条数与 allow_restore=true）',
      impact.removed.confirm_text.includes('1 条源文件中已删除的条目') && impact.removed.confirm_text.includes('allow_restore=true'),
      impact.removed.confirm_text);

    ok('风险分级：high 指纹漂移 / medium blocked + allow_restore_off；总体 high',
      impact.risk_level === 'high'
      && impact.risks[0].code === 'fingerprint_drift' && impact.risks[0].level === 'high' && impact.risks[0].requires_confirm === true
      && impact.risks.some((r) => r.code === 'blocked_readonly' && r.level === 'medium' && r.count === 4 && r.kind === 'blocked_readonly')
      && impact.risks.some((r) => r.code === 'allow_restore_off' && r.level === 'medium' && r.kind === 'allow_restore')
      && impact.risks.some((r) => r.code === 'drop_change' && r.level === 'medium')
      && impact.risks.some((r) => r.code === 'reference_change' && r.level === 'low')
      && impact.risks.some((r) => r.code === 'new_entry' && r.level === 'info'));
    ok('风险排序 high → medium → low → info',
      impact.risks.map((r) => r.level).join(',').startsWith('high,medium,medium,medium,low,info'),
      impact.risks.map((r) => r.code + ':' + r.level).join(','));

    const impactAllow = lib.buildPublishImpact(makeSampleDiff(), { allowRestore: true });
    ok('allow_restore 开启：removed 需二次确认、风险升为 high 且文案提示写回',
      impactAllow.removed.allow_restore === true && impactAllow.removed.requires_confirm === true
      && impactAllow.removed.hint.includes('二次确认')
      && impactAllow.risks.some((r) => r.code === 'allow_restore_on' && r.level === 'high' && r.requires_confirm === true && r.kind === 'allow_restore')
      && !impactAllow.risks.some((r) => r.code === 'allow_restore_off')
      && impactAllow.risk_level === 'high');

    const singleFile = () => ({
      files: [{
        path: 'resources/data/items/items.json',
        fingerprint: { indent: '  ', eol: '\r\n', trailingNewline: true, bom: false },
        changes: [],
      }],
      blocked: [],
      removed_in_source: [],
    });
    const baseFp = { indent: '  ', eol: '\r\n', trailingNewline: true, bom: false };
    const sameFp = lib.buildPublishImpact(singleFile(), { expectedFingerprints: { 'resources/data/items/items.json': baseFp } });
    ok('指纹对比：与预期基线一致 → ok 且 changed=false',
      sameFp.files[0].fingerprint.status === 'ok' && sameFp.files[0].fingerprint.drift === false && sameFp.files[0].fingerprint.changed === false);
    const driftFp = lib.buildPublishImpact(singleFile(), { expectedFingerprints: { 'resources/data/items/items.json': { ...baseFp, eol: '\n' } } });
    ok('指纹对比：与预期基线不等 → drift（high 风险 + mismatch）',
      driftFp.files[0].fingerprint.status === 'drift' && driftFp.files[0].fingerprint.ok === false
      && driftFp.files[0].fingerprint.drift === true && driftFp.files[0].fingerprint.mismatch === true && driftFp.files[0].fingerprint.changed === true
      && driftFp.files[0].risk_codes.includes('fingerprint_drift')
      && driftFp.risks.some((r) => r.code === 'fingerprint_drift' && r.level === 'high' && r.items.some((it) => it.path === 'resources/data/items/items.json'))
      && driftFp.risk_level === 'high');
    const flagged = singleFile();
    flagged.files[0].fingerprint_drift = true;
    const flagImpact = lib.buildPublishImpact(flagged);
    ok('指纹对比：后端标记 fingerprint_drift=true 也判漂移', flagImpact.files[0].fingerprint.status === 'drift' && flagImpact.risks.some((r) => r.code === 'fingerprint_drift'));
    const legacyImpact = lib.buildPublishImpact({ files: [{ path: 'x.json', changes: [] }], blocked: [], removed_in_source: [] });
    ok('旧版后端未回传 fingerprint 字段 → legacy（low 风险，不伪造指纹）',
      legacyImpact.files[0].fingerprint.status === 'legacy' && legacyImpact.files[0].fingerprint.legacy === true
      && legacyImpact.files[0].fingerprint.drift === false && legacyImpact.files[0].fingerprint.chips.length === 0
      && legacyImpact.risks.some((r) => r.code === 'fingerprint_legacy' && r.level === 'low')
      && legacyImpact.risk_level === 'low');

    ok('引用统计（仅 diff 字段）：field_count=1、total=1、external_available=false',
      impact.references.field_count === 1 && impact.references.total === 1 && impact.references.external_available === false
      && impact.references.items[0].source === 'field' && impact.references.items[0].field === 'stock_template'
      && impact.references.items[0].direction === 'field');
    const withRefs = lib.buildPublishImpact(makeSampleDiff(), { allowRestore: false, references: makeRefs() });
    const refs = withRefs.references;
    ok('引用统计（传入 refs）：total=5、字段 1 + 入 1 + 出 1 + 掉落表 1 + 文本 1',
      refs.external_available === true && refs.total === 5 && refs.field_count === 1
      && refs.inbound_count === 1 && refs.outbound_count === 1 && refs.prob_count === 1 && refs.text_count === 1,
      JSON.stringify({ total: refs.total, f: refs.field_count, i: refs.inbound_count, o: refs.outbound_count, p: refs.prob_count, t: refs.text_count }));
    const inItem = refs.items.find((it) => it.source === 'relation' && it.direction === 'inbound');
    const probItem = refs.items.find((it) => it.source === 'prob');
    const textItem = refs.items.find((it) => it.source === 'text');
    ok('引用明细：入引用指向引用方（杂货店 / shop / stock_template）',
      !!inItem && inItem.peer_name === '杂货店' && inItem.peer_biz_key === 'shop_general' && inItem.peer_category === 'shop'
      && inItem.relation === 'stock_template' && inItem.asset_id === 'ast_item_1');
    ok('引用明细：掉落表引用带 table_key 与 weight，文本引用带引用方名称',
      !!probItem && probItem.relation === 'drop_item_01' && probItem.weight === 5
      && !!textItem && textItem.peer_name === '新手任务' && textItem.peer_category === 'quest');
    ok('引用聚合：by_source / by_category / by_relation',
      eq(refs.by_source, { field: 1, relation: 2, prob: 1, text: 1 })
      && refs.by_category.find((c) => c.name === 'item').count === 3
      && refs.by_relation.find((r) => r.name === 'stock_template').count === 2,
      JSON.stringify({ by_source: refs.by_source, by_category: refs.by_category }));
    const refsArr = lib.buildPublishImpact(makeSampleDiff(), { references: [{ asset_id: 'ast_item_1', in: makeRefs().ast_item_1.in }] });
    ok('引用统计：references 传数组按 asset_id 映射也可用',
      refsArr.references.external_available === true && refsArr.references.inbound_count === 1 && refsArr.references.total === 2);
    const refsSingle = lib.buildPublishImpact(makeSampleDiff(), { references: { asset_id: 'ast_item_1', in: makeRefs().ast_item_1.in } });
    ok('引用统计：references 传单个 refs 对象（带 asset_id）也可用',
      refsSingle.references.external_available === true && refsSingle.references.inbound_count === 1);

    ok('筛选：filterEntries 按字段类型 / 风险级别 / 关键字',
      lib.filterEntries(impact.entries, { kind: 'drop' }).length === 1
      && lib.filterEntries(impact.entries, { kind: 'drop' })[0].asset_id === 'ast_drop_1'
      && lib.filterEntries(impact.entries, { kind: 'reference' }).length === 1
      && lib.filterEntries(impact.entries, { level: 'medium' }).length === 1
      && lib.filterEntries(impact.entries, { q: '价格' }).length === 1
      && lib.filterEntries(impact.entries, { q: '不存在关键字' }).length === 0);
    ok('筛选：filterFiles 按级别 / 关键字',
      lib.filterFiles(impact.files, { level: 'high' }).length === 1
      && lib.filterFiles(impact.files, { level: 'high' })[0].path.includes('monsters.json')
      && lib.filterFiles(impact.files, { q: 'balance' }).length === 1
      && lib.filterFiles(impact.files, { q: 'nmatch' }).length === 0);
    ok('筛选：filterReferenceItems 按方向/来源与关键字',
      lib.filterReferenceItems(refs.items, { direction: 'inbound' }).length === 1
      && lib.filterReferenceItems(refs.items, { direction: 'field' }).length === 1
      && lib.filterReferenceItems(refs.items, { q: '杂货店' }).length === 1
      && lib.filterReferenceItems(refs.items, { direction: 'text' }).length === 1);
    ok('筛选：filterRisks 按级别', lib.filterRisks(impact.risks, 'high').length === 1 && lib.filterRisks(impact.risks, 'all').length === impact.risks.length);

    const empty = lib.buildPublishImpact(null);
    ok('空 diff 安全：零计数、risk_level=none、红线仍常驻',
      empty.ok === true && empty.totals.files === 0 && empty.totals.field_changes === 0 && empty.totals.blocked === 0
      && empty.totals.removed_in_source === 0 && empty.risk_level === 'none' && empty.redline.enforced === true
      && empty.stats_text === '0 文件 / 0 资产 / 0 处变更');
    const noChanges = lib.buildPublishImpact({ files: [], blocked: [], removed_in_source: [] });
    ok('空数组 diff 安全', noChanges.files.length === 0 && noChanges.entries.length === 0 && noChanges.references.total === 0 && noChanges.risks.length === 0);
  }

  console.log('\n[2] PublishImpactPanel.vue 源码契约与 SFC 静态编译');
  {
    const compSrc = fs.readFileSync(path.join(WEB, 'components', 'PublishImpactPanel.vue'), 'utf8');
    const libSrc = fs.readFileSync(path.join(WEB, 'lib', 'publishImpact.js'), 'utf8');
    const includesAll = (src, arr) => arr.every((x) => src.includes(x));
    ok('三视图标签齐备：逐文件 / 逐条目 / 引用影响',
      includesAll(compSrc, ['label="逐文件"', 'label="逐条目"', 'label="引用影响"', 'name="files"', 'name="entries"', 'name="references"']));
    ok('常驻两步发布红线（不可关闭 el-alert + 步骤 + 红线文案）',
      includesAll(compSrc, ['REDLINE_HINT', 'REDLINE_STEPS', 'REDLINE_TEXT', 'data-redline="1"', ':closable="false"'])
      && /<el-alert[^>]*data-redline="1"[^>]*>/.test(compSrc)
      && compSrc.match(/<el-alert[^>]*data-redline="1"[^>]*>/)[0].includes(':closable="false"'));
    ok('风险标记与筛选：风险级别 / 字段类型 / 引用方向 / 关键字',
      includesAll(compSrc, ['riskTagType', 'riskCodeLabel', 'filterRisks', 'filterFiles', 'filterEntries', 'filterReferenceItems',
        'v-model="levelFilter"', 'v-model="kindFilter"', 'v-model="refDirection"', 'v-model="keyword"', 'data-risk', 'data-filter']));
    ok('allow_restore 语义衔接：switch + ElMessageBox 二次确认 + removedConfirmText 文案',
      includesAll(compSrc, ['allowRestore', 'onToggleRestore', 'ElMessageBox.confirm', 'impact.value.removed.confirm_text', 'update:allowRestore', "emit('restore-confirmed'", "emit('restore-blocked'", 'data-action="allow-restore"', 'data-confirm="allow-restore"']));
    ok('无直接发布按钮 / 无发布 API 调用 / 无写请求（零绕过入口）',
      !compSrc.includes('<el-button') && !compSrc.includes('/api/publish') && !compSrc.includes('api(')
      && !compSrc.includes('fetch(') && !/method:\s*['"](POST|post)['"]/.test(compSrc));
    ok('组件只读预览：显式提示「不提供绕过 diff 的直接发布按钮」', compSrc.includes('不提供绕过 diff 的直接发布按钮'));
    ok('组件消费 publishImpact 纯函数与既有口径', compSrc.includes("from '../lib/publishImpact.js'") && compSrc.includes('buildPublishImpact'));
    ok('lib 复用 publishScope / publishStats（不重造口径）',
      libSrc.includes("from './publishScope.js'") && libSrc.includes('summarizeRemoved') && libSrc.includes('removedConfirmText')
      && libSrc.includes("from './publishStats.js'") && libSrc.includes('formatJobStats'));
    ok('lib 纯函数无 Vue / DOM / fetch 依赖',
      !/from\s+['"]vue['"]/.test(libSrc) && !/\bdocument\./.test(libSrc) && !/\bwindow\./.test(libSrc)
      && !/\bfetch\(/.test(libSrc) && !/\bapi\(/.test(libSrc));
    ok('组件 props 显式声明 diff / allowRestore / references / expectedFingerprints',
      /diff:\s*\{[^}]*type:\s*Object/.test(compSrc) && /allowRestore:\s*\{[^}]*type:\s*Boolean/.test(compSrc)
      && /references:\s*\{[^}]*type:\s*Object/.test(compSrc) && /expectedFingerprints:\s*\{[^}]*type:\s*Object/.test(compSrc));

    const req = createRequire(path.join(ROOT, 'web', 'package.json'));
    let compiler = null;
    try { compiler = req('@vue/compiler-sfc'); } catch { compiler = null; }
    if (compiler) {
      const parsed = compiler.parse(compSrc, { filename: 'PublishImpactPanel.vue' });
      ok('SFC parse 无错误', parsed.errors.length === 0, JSON.stringify(parsed.errors).slice(0, 300));
      const descriptor = parsed.descriptor;
      let scriptRes = null;
      let scriptErr = '';
      try { scriptRes = compiler.compileScript(descriptor, { id: 'publish-impact-test' }); } catch (e) { scriptErr = String((e && e.message) || e); }
      ok('SFC compileScript 成功', !!scriptRes && !!scriptRes.content, scriptErr);
      if (scriptRes) {
        const tplRes = compiler.compileTemplate({
          source: descriptor.template.content,
          filename: 'PublishImpactPanel.vue',
          id: 'publish-impact-test',
          compilerOptions: { bindingMetadata: scriptRes.bindings },
        });
        ok('SFC compileTemplate 无错误', tplRes.errors.length === 0, JSON.stringify(tplRes.errors).slice(0, 300));
      }
    } else {
      ok('@vue/compiler-sfc 不可用，跳过 SFC 编译断言（源码契约已校验）', true);
    }
  }

  console.log('\n[3] 真实后端 POST /api/publish/diff（端口 5220，隔离临时项目）');
  const realItemsFile = path.join(SOURCE_PROJECT, 'resources', 'data', 'items', 'items.json');
  const realMonFile = path.join(SOURCE_PROJECT, 'resources', 'data', 'original', 'monsters.json');
  const realItemsHash = sha256(fs.readFileSync(realItemsFile));
  const realMonHash = sha256(fs.readFileSync(realMonFile));
  let srv = null;
  try {
    fs.mkdirSync(PROJECT_PATH, { recursive: true });
    copyTree(path.join(SOURCE_PROJECT, 'resources', 'data'), path.join(PROJECT_PATH, 'resources', 'data'));
    try { fs.symlinkSync(path.join(SOURCE_PROJECT, 'assets'), LINK_ASSETS, process.platform === 'win32' ? 'junction' : 'dir'); } catch { /* noop */ }

    const dbMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/db.js')).href);
    const impMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/importers/index.js')).href);
    const publishMod = await import(pathToFileURL(path.join(ROOT, 'server/src/routes/publish.js')).href);
    dbMod.registry.prepare('INSERT OR REPLACE INTO project (id,name,path,created_at) VALUES (?,?,?,?)')
      .run(PROJECT_ID, 'publish-impact-test', PROJECT_PATH, new Date().toISOString());
    const project = { id: PROJECT_ID, name: 'publish-impact-test', path: PROJECT_PATH };
    const db = dbMod.getDb(project);
    const stats = impMod.importSources(project, db, {});
    ok('临时项目导入无致命错误', Array.isArray(stats.errors) && stats.errors.length === 0, JSON.stringify(stats.errors).slice(0, 300));

    const express = createRequire(path.join(ROOT, 'server', 'package.json'))('express');
    const app = express();
    app.use(express.json({ limit: '50mb' }));
    app.use('/api/publish', publishMod.default);
    srv = app.listen(PORT, '127.0.0.1');
    await new Promise((resolve, reject) => { srv.once('listening', resolve); srv.once('error', reject); });
    const j = async (method, p, body) => {
      const r = await fetch(BASE + p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      let data = null;
      try { data = await r.json(); } catch { data = { success: false, raw: await r.text().catch(() => '') }; }
      return { status: r.status, ...data };
    };
    const q = `?project=${PROJECT_ID}`;
    const diffOf = (assetIds, extra = {}) => j('POST', `/api/publish/diff${q}`, { asset_ids: assetIds, include_prob: false, include_config: false, ...extra });

    const itemRow = db.prepare("SELECT id, biz_key, data FROM asset WHERE project_id = ? AND category = 'item' ORDER BY id").all(PROJECT_ID)
      .map((r) => ({ r, data: JSON.parse(r.data) }))
      .find((x) => typeof x.data.price === 'number' && typeof x.data.display_name === 'string');
    ok('找到 item 探针（含数值 price 与文本 display_name）', !!itemRow, '');
    const oldPrice = itemRow.data.price;
    const oldName = itemRow.data.display_name;
    itemRow.data.price = oldPrice + 7;
    itemRow.data.display_name = oldName + '（预演）';
    db.prepare('UPDATE asset SET data = ? WHERE id = ?').run(JSON.stringify(itemRow.data), itemRow.r.id);
    const dItem = await diffOf([itemRow.r.id]);
    ok('真实 diff 请求成功（POST /api/publish/diff 200 + success）',
      dItem.status === 200 && dItem.success === true && !!dItem.data, JSON.stringify(dItem).slice(0, 600));
    const dItemData = dItem.data || { files: [], blocked: [], removed_in_source: [] };
    const dItemFile = (dItemData.files || [])[0] || {};
    ok('真实 diff：item 文件回传真实指纹 + 字段差异',
      dItem.status === 200 && dItem.success === true && dItemData.files.length === 1
      && dItemFile.path === 'resources/data/items/items.json' && dItemFile.fingerprint
      && dItemFile.fingerprint.eol === '\r\n' && dItemFile.fingerprint.indent === '  ', JSON.stringify(dItem).slice(0, 300));
    const realItemImpact = lib.buildPublishImpact(dItemData, { allowRestore: false });
    const priceField = realItemImpact.fields.find((f) => f.field === 'price');
    const nameField = realItemImpact.fields.find((f) => f.field === 'display_name');
    ok('影响面归类真实 diff：price=数值（old/new 与源一致）、display_name=文本',
      !!priceField && priceField.kind === 'numeric' && priceField.old === oldPrice && priceField.new === oldPrice + 7
      && !!nameField && nameField.kind === 'text' && nameField.old === oldName && nameField.new === oldName + '（预演）',
      JSON.stringify({ price: priceField, name: nameField }).slice(0, 300));
    ok('真实 diff 指纹摘要：items.json 2 空格 / CRLF / 尾换行 / 无 BOM',
      realItemImpact.files[0].fingerprint.status === 'ok'
      && realItemImpact.files[0].fingerprint.text.includes('缩进=2 空格')
      && realItemImpact.files[0].fingerprint.text.includes('换行=CRLF')
      && realItemImpact.files[0].fingerprint.text.includes('尾换行=是')
      && realItemImpact.files[0].fingerprint.text.includes('BOM=无'));
    ok('真实 diff 无风险项且红线常驻（不重算 / 不篡改）',
      realItemImpact.risk_level === 'none' && realItemImpact.risks.length === 0 && realItemImpact.redline.enforced === true && realItemImpact.redline.direct_publish === false);

    const dropRow = db.prepare("SELECT id, biz_key, data FROM asset WHERE project_id = ? AND category = 'original_drop' ORDER BY id").all(PROJECT_ID)
      .map((r) => ({ r, data: JSON.parse(r.data) }))
      .find((x) => Array.isArray(x.data.drops) && x.data.drops.length > 0);
    ok('找到 original_drop 探针（含 drops 行）', !!dropRow, '');
    const oldChance = dropRow.data.drops[0].chance;
    dropRow.data.drops[0].chance = Number(oldChance || 0) + 5;
    db.prepare('UPDATE asset SET data = ? WHERE id = ?').run(JSON.stringify(dropRow.data), dropRow.r.id);
    const dDrop = await diffOf([dropRow.r.id]);
    const dropImpact = lib.buildPublishImpact(dDrop.data, { allowRestore: false });
    const dropField = dropImpact.fields.find((f) => f.field === 'drops');
    ok('真实 diff 掉落归类：drops=掉落、风险 medium、monsters.json 指纹 TAB/LF/无尾换行',
      !!dropField && dropField.kind === 'drop' && dropField.kind_label === '掉落'
      && dropImpact.files.some((f) => f.path === 'resources/data/original/monsters.json')
      && dropImpact.files.find((f) => f.path === 'resources/data/original/monsters.json').fingerprint.status === 'ok'
      && dropImpact.files.find((f) => f.path === 'resources/data/original/monsters.json').fingerprint.text.includes('缩进=TAB')
      && dropImpact.files.find((f) => f.path === 'resources/data/original/monsters.json').fingerprint.text.includes('换行=LF')
      && dropImpact.risks.some((r) => r.code === 'drop_change' && r.level === 'medium')
      && dropImpact.risk_level === 'medium',
      JSON.stringify({ files: dropImpact.files.map((f) => f.path), risks: dropImpact.risks.map((r) => r.code) }));

    const roRow = db.prepare("SELECT id, biz_key FROM asset WHERE project_id = ? AND category = 'original_npc' ORDER BY id LIMIT 1").get(PROJECT_ID);
    ok('找到只读 original_npc 探针', !!roRow, '');
    const dRo = await diffOf([roRow.id]);
    const roImpact = lib.buildPublishImpact(dRo.data, { allowRestore: false });
    ok('真实只读 blocked：diff 拒绝写回，影响面归为中风险 blocked_readonly 并保留原因',
      Array.isArray(dRo.data.blocked) && dRo.data.blocked.length >= 1 && dRo.data.files.length === 0
      && roImpact.blocked.count === dRo.data.blocked.length
      && roImpact.blocked.categories.includes('original_npc')
      && roImpact.blocked.grouped[0].reasons[0] === dRo.data.blocked[0].reason
      && roImpact.risks.some((r) => r.code === 'blocked_readonly' && r.level === 'medium')
      && roImpact.files.length === 0,
      JSON.stringify({ blocked: dRo.data.blocked, impact: roImpact.blocked }).slice(0, 320));

    const victimRow = db.prepare("SELECT id, biz_key FROM asset WHERE project_id = ? AND category = 'item' ORDER BY id").all(PROJECT_ID)
      .find((r) => r.id !== itemRow.r.id);
    ok('找到第二个 item 探针用于源文件删除场景', !!victimRow, '');
    const tmpItemsFile = path.join(PROJECT_PATH, 'resources', 'data', 'items', 'items.json');
    const itemsText = fs.readFileSync(tmpItemsFile, 'utf8');
    const itemsEol = itemsText.includes('\r\n') ? '\r\n' : '\n';
    const itemsRaw = JSON.parse(itemsText);
    const entryIdx = (itemsRaw.entries || []).findIndex((e) => String(e.item_id) === String(victimRow.biz_key));
    ok('临时项目 items.json 中找到待删条目', entryIdx >= 0, victimRow.biz_key);
    if (entryIdx >= 0) {
      itemsRaw.entries.splice(entryIdx, 1);
      fs.writeFileSync(tmpItemsFile, JSON.stringify(itemsRaw, null, 2).replace(/\n/g, itemsEol) + itemsEol, 'utf8');
      const dRemoved = await diffOf([victimRow.id]);
      ok('真实 removed_in_source：源文件已删除条目进入 diff.removed_in_source',
        Array.isArray(dRemoved.data.removed_in_source) && dRemoved.data.removed_in_source.some((x) => x.biz_key === victimRow.biz_key),
        JSON.stringify(dRemoved.data.removed_in_source).slice(0, 260));
      const remOff = lib.buildPublishImpact(dRemoved.data, { allowRestore: false });
      ok('真实 allow_restore 关闭：removed 默认不写回 + 确认文案 + medium 风险',
        remOff.removed.count === 1 && remOff.removed.allow_restore === false && remOff.removed.requires_confirm === false
        && remOff.removed.items[0].biz_key === victimRow.biz_key
        && remOff.removed.items[0].source_path === 'resources/data/items/items.json'
        && remOff.removed.confirm_text.includes('allow_restore=true')
        && remOff.risks.some((r) => r.code === 'allow_restore_off' && r.level === 'medium' && r.kind === 'allow_restore'));
      const remOn = lib.buildPublishImpact(dRemoved.data, { allowRestore: true });
      ok('真实 allow_restore 开启：removed 需二次确认 + high 风险',
        remOn.removed.allow_restore === true && remOn.removed.requires_confirm === true
        && remOn.risks.some((r) => r.code === 'allow_restore_on' && r.level === 'high' && r.requires_confirm === true)
        && remOn.risk_level === 'high');
    }

    const realItemsHashAfter = sha256(fs.readFileSync(realItemsFile));
    const realMonHashAfter = sha256(fs.readFileSync(realMonFile));
    ok('真实游戏仓零写入（items.json / monsters.json sha256 前后一致）',
      realItemsHashAfter === realItemsHash && realMonHashAfter === realMonHash);
  } finally {
    if (srv) await new Promise((resolve) => srv.close(resolve));
    try { fs.unlinkSync(LINK_ASSETS); } catch { try { fs.rmdirSync(LINK_ASSETS); } catch { /* noop */ } }
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* noop */ }
  }

  console.log('\n[4] 交接文档与未挂载红线');
  {
    const pubSrc = fs.readFileSync(path.join(WEB, 'views', 'Publish.vue'), 'utf8');
    ok('CB 未改 Publish.vue 挂载（组件未接入，由 C 一行接入）', !pubSrc.includes('PublishImpactPanel'));
    ok('交接文件 docs/交接-P2-CB到C.md 存在', fs.existsSync(DOC_SELF));
    if (fs.existsSync(DOC_SELF)) {
      const doc = fs.readFileSync(DOC_SELF, 'utf8');
      ok('交接含 Publish.vue 一行接入说明与 import 行',
        doc.includes('<PublishImpactPanel :diff="diff"') && doc.includes("import PublishImpactPanel from '../components/PublishImpactPanel.vue'")
        && doc.includes('Publish.vue') && doc.includes('v-model:allow-restore="allowRestore"'));
      ok('交接说明红线与未修改文件 / 未重启 5280',
        doc.includes('未修改') && doc.includes('5280') && doc.includes('publisher.js') && doc.includes('publishScope.js')
        && doc.includes('保存草稿') && doc.includes('diff 二次确认'));
      ok('交接含计划 / 需求 / 验收 / 测试脚本 / 提交标识',
        doc.includes('AB-PLAN-96') && doc.includes('AB-REQ-100') && doc.includes('A202')
        && doc.includes('publish_impact.test.mjs') && doc.includes('plan-96'));
    }
  }

  console.log(`\npublish_impact.test.mjs: 通过 ${pass} / 失败 ${fail}（端口 ${PORT}）`);
  process.exitCode = fail ? 1 : 0;
}

main().catch((e) => {
  console.error('publish_impact.test.mjs 异常:', e);
  process.exitCode = 1;
});
