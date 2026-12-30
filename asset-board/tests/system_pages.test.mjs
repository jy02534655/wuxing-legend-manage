// tests/system_pages.test.mjs — P2 补充会话 G（AB-PLAN-25）：系统分组四页运维可视化
// 不占端口：源码接线断言 + 从各视图 <pure-helpers> 块提取纯函数做单测。
// 用法：node asset-board/tests/system_pages.test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const WEB = path.join(ROOT, 'web', 'src');
const DOCS = path.resolve(ROOT, '..', 'docs');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-system-pages-'));

const readView = (name) => fs.readFileSync(path.join(WEB, 'views', name), 'utf8');
const existsView = (name) => fs.existsSync(path.join(WEB, 'views', name));

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const includesAll = (src, arr) => arr.every((x) => src.includes(x));

// 从 .vue 的 // <pure-helpers> ... // </pure-helpers> 块提取纯函数，追加 export 后动态 import
async function loadPure(viewFile, exportNames) {
  const src = readView(viewFile);
  const m = src.match(/\/\/ <pure-helpers>\s*([\s\S]*?)\s*\/\/ <\/pure-helpers>/);
  if (!m) throw new Error(`${viewFile} 缺少 pure-helpers 块`);
  const file = path.join(TMP, viewFile.replace(/\.vue$/, '.mjs'));
  fs.writeFileSync(file, `${m[1]}\nexport { ${exportNames.join(', ')} };\n`, 'utf8');
  return import(pathToFileURL(file).href);
}

async function main() {
  const publishSrc = existsView('Publish.vue') ? readView('Publish.vue') : '';
  const validateSrc = existsView('Validate.vue') ? readView('Validate.vue') : '';
  const importSrc = existsView('ImportBackup.vue') ? readView('ImportBackup.vue') : '';
  const logsSrc = existsView('Logs.vue') ? readView('Logs.vue') : '';

  console.log('\n[G0] 四个系统视图与交接文件存在');
  ok('4 个系统页文件存在', ['Publish.vue', 'Validate.vue', 'ImportBackup.vue', 'Logs.vue'].every(existsView));
  const handoffPath = path.join(DOCS, '交接-P2-G到C.md');
  ok('docs/交接-P2-G到C.md 存在', fs.existsSync(handoffPath));
  const handoff = fs.existsSync(handoffPath) ? fs.readFileSync(handoffPath, 'utf8') : '';
  ok('交接文件含 AB-PLAN-25 与 run_all 断言清单', handoff.includes('AB-PLAN-25') && handoff.includes('run_all.mjs') && /断言清单/.test(handoff));

  console.log('\n[G1] Publish.vue 逐字段 diff / 格式指纹 / blocked 分组 / ?asset= 预选');
  {
    const pub = await loadPure('Publish.vue', ['FINGERPRINT_NOTE', 'groupBlocked', 'flattenDiffFieldRows', 'buildPublishConfirmText']);
    ok('FINGERPRINT_NOTE 明确列出缩进/换行/尾换行/BOM',
      includesAll(pub.FINGERPRINT_NOTE, ['缩进', '换行', '尾换行', 'BOM']));

    const blocked = [
      { asset_id: 'a1', category: 'original_npc', biz_key: '1', reason: 'R层只读原因' },
      { asset_id: 'a2', category: 'original_npc', biz_key: '2', reason: 'R层只读原因' },
      { asset_id: 'a3', category: 'monster', biz_key: 'm1', reason: '怪物 .tres 只读' },
      { asset_id: 'a4', category: 'equip_set', biz_key: 's1', reason: '套装只读' },
    ];
    const groups = pub.groupBlocked(blocked);
    const npcGroup = groups.find((g) => g.category === 'original_npc');
    ok('blocked 按分类分组并计数', groups.length === 3 && npcGroup && npcGroup.count === 2, JSON.stringify(groups.map((g) => [g.category, g.count])));
    ok('同分类原因去重、示例资产保留', npcGroup && npcGroup.reasons.length === 1 && npcGroup.reasons[0] === 'R层只读原因' && npcGroup.items.length === 2);
    ok('分组按条目数降序（original_npc 在前）', groups[0].category === 'original_npc');
    ok('blocked 为空安全', pub.groupBlocked(null).length === 0 && pub.groupBlocked([]).length === 0);

    const diff = {
      total_changes: 3,
      files: [{
        path: 'resources/data/items/items.json',
        changes: [
          { asset_id: 'x1', biz_key: 'it_1', name: '木剑', changes: [{ field: 'price', label: '价格', old: 10, new: 12 }] },
          { asset_id: 'x2', biz_key: 'it_2', name: '铁剑', is_new: true, changes: [{ field: 'name', label: '名称', old: null, new: '铁剑' }, { field: 'desc', label: '描述', old: '旧', new: '新' }] },
        ],
      }],
      blocked: [],
      removed_in_source: [],
    };
    const flat = pub.flattenDiffFieldRows(diff);
    ok('逐字段 diff 展平为 3 条（含文件/资产/字段/旧值/新值）',
      flat.length === 3 && flat[0].path === 'resources/data/items/items.json' && flat[0].asset === '木剑'
      && flat[0].field === 'price' && flat[0].label === '价格' && flat[0].old === 10 && flat[0].new === 12
      && flat[1].is_new === undefined && flat[1].label === '名称', JSON.stringify(flat));
    const text = pub.buildPublishConfirmText({ label: '发布全部', diff, removedCount: 1, allowRestore: true });
    ok('发布确认文案含逐字段旧值→新值', text.includes('价格') && text.includes('10 → 12') && text.includes('旧 → 新'), text);
    ok('发布确认文案含格式指纹与 allow_restore 说明', text.includes('BOM') && text.includes('allow_restore') && text.includes('将写回'));
    const textNoRestore = pub.buildPublishConfirmText({ label: '发布该资产', diff, removedCount: 1, allowRestore: false });
    ok('未开 allow_restore 时确认文案明确默认不写回', textNoRestore.includes('默认不写回'));

    ok('Publish.vue 复用 formatJobStats（AB-030 不倒退）', publishSrc.includes("import { formatJobStats } from '../lib/publishStats.js'") && publishSrc.includes('return formatJobStats(s)'));
    ok('Publish.vue 保留 allow_restore / 二次确认 / 回滚入口',
      includesAll(publishSrc, ['allowRestore', 'removedConfirmText', 'buildPublishScope', '/publish/${row.id}/rollback', '回滚确认', '发布确认']));
    ok('Publish.vue 支持 ?asset= 预选与范围标签', includesAll(publishSrc, ['route.query.asset', 'assetScope', 'asset_ids: [assetScope.value]', '预选']));
    ok('Publish.vue 有 blocked 独立分组与格式指纹提示', includesAll(publishSrc, ['blockedGroups', '只读 / 禁止写回分类', 'FINGERPRINT_NOTE', '格式指纹']));
    ok('Publish.vue 仍只调用既有 diff/jobs/publish/verify/rollback 接口',
      publishSrc.includes("api('/publish/diff'") && publishSrc.includes("api('/publish/jobs')") && publishSrc.includes("api('/publish', { method: 'POST'")
      && publishSrc.includes('/publish/${row.id}/verify') && publishSrc.includes('/publish/${row.id}/rollback'));

    const ps = await import(pathToFileURL(path.join(WEB, 'lib', 'publishStats.js')).href);
    const st = ps.formatJobStats({ files: 0, changes: 0, assets: { inserted: 1133, updated: 2, unchanged: 5 } });
    ok('formatJobStats 对象统计输出「新增 x / 更新 y / 未变 z」', st.includes('新增 1133 / 更新 2 / 未变 5') && !st.includes('{'), st);
  }

  console.log('\n[G2] Validate.vue 筛选 / 4 条真实缺失高亮 / missing_media 折叠 / CSV');
  {
    const val = await loadPure('Validate.vue', ['isRealMissingIssue', 'countBy', 'filterIssues', 'groupMissingMedia', 'csvCell', 'issuesToCsv']);
    const realMissing = [
      { severity: 'error', code: 'dangling_ref', category: 'quest', asset_id: 'q1', biz_key: 'q_bounty_wolf_fang', field: 'giver_npc', message: '引用的 npc:npc_board 不存在' },
      { severity: 'error', code: 'dangling_ref', category: 'quest', asset_id: 'q1', biz_key: 'q_bounty_wolf_fang', field: 'turn_in_npc', message: '引用的 npc:npc_board 不存在' },
      { severity: 'error', code: 'dangling_ref', category: 'quest', asset_id: 'q2', biz_key: 'q_main_01_01', field: 'giver_npc', message: '引用的 npc:npc_guard 不存在' },
      { severity: 'error', code: 'dangling_ref', category: 'quest', asset_id: 'q2', biz_key: 'q_main_01_01', field: 'turn_in_npc', message: '引用的 npc:npc_guard 不存在' },
    ];
    const otherIssue = { severity: 'error', code: 'dangling_ref', category: 'shop', asset_id: 's1', biz_key: 'shop_1', field: 'npc_id', message: '引用的 npc:npc_other 不存在' };
    const media = [
      { severity: 'warn', code: 'missing_media', category: 'card', asset_id: 'c1', biz_key: 'card_1', field: 'icon', message: '引用的文件不存在：res://a.png' },
      { severity: 'warn', code: 'missing_media', category: 'card', asset_id: 'c2', biz_key: 'card_2', field: 'icon', message: '引用的文件不存在：res://b.png' },
      { severity: 'warn', code: 'missing_media', category: 'divination', asset_id: 'f1', biz_key: 'f_1', field: 'image', message: '引用的文件不存在：res://c.png' },
    ];
    const all = [...realMissing, otherIssue, ...media];

    ok('4 条真实缺失（npc_board/npc_guard）全部命中', realMissing.every((i) => val.isRealMissingIssue(i)));
    ok('其他 dangling_ref 不会被误判为真实缺失', !val.isRealMissingIssue(otherIssue) && !val.isRealMissingIssue(media[0]) && !val.isRealMissingIssue(null));
    ok('真实缺失计数为 4', all.filter((i) => val.isRealMissingIssue(i)).length === 4);

    const byCode = val.countBy(all, 'code');
    ok('按 code 计数分组一致（dangling_ref 5 / missing_media 3）',
      byCode.length === 2 && byCode.find((x) => x.value === 'dangling_ref').count === 5 && byCode.find((x) => x.value === 'missing_media').count === 3,
      JSON.stringify(byCode));
    const byCat = val.countBy(all, 'category');
    ok('按 category 计数分组一致（quest 4 / card 2 / shop 1 / divination 1）',
      byCat.find((x) => x.value === 'quest').count === 4 && byCat.find((x) => x.value === 'card').count === 2 && byCat.length === 4);

    ok('无筛选返回全部 issue（不吞任何 issue）', val.filterIssues(all, {}).length === all.length && val.filterIssues(all).length === all.length);
    ok('severity=error / code=dangling_ref / category=card 筛选正确',
      val.filterIssues(all, { severity: 'error' }).length === 5
      && val.filterIssues(all, { code: 'dangling_ref' }).length === 5
      && val.filterIssues(all, { category: 'card' }).length === 2);
    ok('组合筛选 code+category=quest 得到 4 条真实缺失',
      val.filterIssues(all, { code: 'dangling_ref', category: 'quest' }).length === 4
      && val.filterIssues(all, { severity: 'warn', code: 'missing_media' }).length === 3);
    ok('筛选结果 + 计数与原始数据一致（error 5 + warn 3 = 8）',
      val.filterIssues(all, { severity: 'error' }).length + val.filterIssues(all, { severity: 'warn' }).length === all.length);

    const groups = val.groupMissingMedia(all);
    ok('missing_media 按来源分类折叠分组（card 2 / divination 1，合计 3 条不丢）',
      groups.length === 2 && groups[0].category === 'card' && groups[0].count === 2 && groups[1].category === 'divination' && groups[1].count === 1
      && groups.reduce((n, g) => n + g.count, 0) === 3, JSON.stringify(groups.map((g) => [g.category, g.count])));

    const csv = val.issuesToCsv(all);
    const lines = csv.split('\r\n');
    ok('CSV 表头字段完整', lines[0] === 'severity,code,category,asset_id,biz_key,field,message', lines[0]);
    ok('CSV 行数完整（表头 + 8 条 issue）', lines.length === all.length + 1, String(lines.length));
    ok('CSV 行含真实缺失说明', csv.includes('引用的 npc:npc_board 不存在') && csv.includes('引用的 npc:npc_guard 不存在'));
    ok('CSV 正确转义逗号/引号/换行',
      val.csvCell('a,b"c\nd') === '"a,b""c\nd"' && val.csvCell('plain') === 'plain' && val.csvCell(null) === '');
    ok('CSV 导出使用前端 Blob（不新增后端接口）', val.issuesToCsv([{ ...media[0], message: 'x,y"z' }]).includes('"x,y""z"'));

    ok('Validate.vue 接线：/validate、code/category/severity 筛选、missing_media 折叠、CSV Blob 导出、跳 /npcs',
      includesAll(validateSrc, ["api('/validate')", 'countBy', 'filterIssues', 'groupMissingMedia', 'el-collapse', 'issuesToCsv', 'new Blob(', 'URL.createObjectURL', "'/npcs'", 'missing_media', '真实缺失', 'row-real-missing']));
    ok('Validate.vue 不在前端筛选请求里丢掉 issue（拉全量后本地筛选）',
      validateSrc.includes("const d = await api('/validate')") && !validateSrc.includes("api('/validate' + qs(") && !validateSrc.includes('/validate/export'));
  }

  console.log('\n[G3] ImportBackup.vue /api/import/status 覆盖表与缺失告警');
  {
    const imp = await loadPure('ImportBackup.vue', ['coverageSummary', 'missingCategoriesAlertText', 'toByCategoryRows']);
    const cats = Array.from({ length: 33 }, (_, i) => ({
      key: `cat_${i + 1}`,
      name: `分类${i + 1}`,
      source_glob: `resources/data/cat_${i + 1}.json`,
      asset_count: i < 30 ? i + 1 : 0,
      imported: i < 30,
    }));
    const status = {
      total_categories: 33,
      imported_categories: 30,
      missing_categories: ['cat_31', 'cat_32', 'cat_33'],
      categories: cats,
    };
    const cov = imp.coverageSummary(status);
    ok('coverageSummary 统计 33 分类 / 已导入 30 / 缺失 3 / 91%',
      cov.total === 33 && cov.imported === 30 && cov.missingCount === 3 && cov.percent === 91
      && cov.missingKeys.join(',') === 'cat_31,cat_32,cat_33', JSON.stringify(cov));
    ok('coverageSummary 无 missing_categories 时从 categories 派生', (() => {
      const s2 = { total_categories: 2, categories: [{ key: 'a', imported: true }, { key: 'b', imported: false }] };
      const c2 = imp.coverageSummary(s2);
      return c2.imported === 1 && c2.missingCount === 1 && c2.missingKeys[0] === 'b';
    })());
    const alertText = imp.missingCategoriesAlertText(status);
    ok('缺失分类告警文案明确数量与分类列表', alertText.includes('缺失分类告警') && alertText.includes('33') && alertText.includes('cat_31') && alertText.includes('cat_32'));
    ok('无缺失时告警文案为空', imp.missingCategoriesAlertText({ total_categories: 33, imported_categories: 33, missing_categories: [], categories: [] }) === '');

    const rows = imp.toByCategoryRows({ by_category: { original_item: { loaded: 1599, inserted: 10, updated: 2, unchanged: 1587, removed: 0 }, codex: { loaded: 120, inserted: 0, updated: 0, unchanged: 120, removed: 1 } } });
    ok('stats.by_category 转表格行（loaded/inserted/updated/unchanged/removed）',
      rows.length === 2 && rows[0].category === 'original_item' && rows[0].loaded === 1599 && rows[0].updated === 2 && rows[1].removed === 1, JSON.stringify(rows));

    ok('ImportBackup.vue 接线：/import/status 覆盖表（分类名/source_glob/资产数/已导入）与缺失分类告警',
      includesAll(importSrc, ["api('/import/status')", 'coverageRows', 'source_glob', 'asset_count', 'row.imported', 'missing_categories', '缺失分类告警', 'total_categories', 'imported_categories']));
    ok('ImportBackup.vue 复用既有导入接口并展示 stats.by_category / missing_categories',
      includesAll(importSrc, ['/projects/${projectId.value}/import', 'by_category', 'missing_categories', 'lastImport']));
    ok('ImportBackup.vue 备份/恢复分组与二次确认保留',
      includesAll(importSrc, ['备份（库 → 本地快照 / 导出）', '恢复（本地快照 → 库）', 'ElMessageBox.confirm', '/backups/restore', '覆盖当前库']));
  }

  console.log('\n[G4] Logs.vue 筛选与字段级 diff 摘要');
  {
    const logs = await loadPure('Logs.vue', ['changeValueText', 'summarizeChanges', 'rowSummaryText', 'filterChangeRows']);
    const rows = [
      { id: 'c1', entity: 'asset', entity_id: 'a1', action: 'update', operator: 'user', created_at: '2026-12-30T04:00:00.000Z', changes: { price: { old: 100, new: 120 }, note: 'x' } },
      { id: 'c2', entity: 'publish', entity_id: 'pub_1', action: 'publish', operator: 'user', created_at: '2026-12-29T04:00:00.000Z', changes: { files: 2, assets: 1, changes: 3, backup: 'backup/x' } },
      { id: 'c3', entity: 'import', entity_id: 'all', action: 'import', operator: 'system', created_at: '2026-12-28T04:00:00.000Z', changes: { stats: { assets: { inserted: 10, updated: 0, unchanged: 2 } } } },
      { id: 'c4', entity: 'asset', entity_id: 'a2', action: 'delete', operator: 'user', created_at: '2026-12-27T04:00:00.000Z', changes: { category: 'item', biz_key: 'it_1' } },
    ];

    const s1 = logs.summarizeChanges(rows[0].changes);
    ok('summarizeChanges 识别 {old,new} 字段为旧值→新值',
      s1.length === 2 && s1[0].field === 'price' && s1[0].paired === true && s1[0].old === '100' && s1[0].new === '120'
      && s1[1].field === 'note' && s1[1].paired === false && s1[1].value === 'x', JSON.stringify(s1));
    const s2 = logs.summarizeChanges(rows[1].changes);
    ok('summarizeChanges 展开普通字段与嵌套对象',
      s2.find((x) => x.field === 'files')?.value === '2' && s2.find((x) => x.field === 'backup')?.value === 'backup/x');
    const s3 = logs.summarizeChanges(rows[2].changes);
    ok('summarizeChanges 嵌套 stats 展平为字段路径',
      s3.some((x) => x.field === 'stats.assets.inserted' && x.value === '10')
      && s3.some((x) => x.field === 'stats.assets.unchanged' && x.value === '2'), JSON.stringify(s3));
    const s4 = logs.summarizeChanges({ changes: [{ field: 'name', label: '名称', old: 'A', new: 'B' }] });
    ok('summarizeChanges 支持 changes 数组内 {field,label,old,new}',
      s4.length === 1 && s4[0].field === '名称（name）' && s4[0].paired && s4[0].old === 'A' && s4[0].new === 'B');
    const s5 = logs.summarizeChanges({ field: 'level', old: 1, new: 2 });
    ok('summarizeChanges 支持顶层 {field,old,new}', s5.length === 1 && s5[0].field === 'level' && s5[0].old === '1' && s5[0].new === '2');
    ok('rowSummaryText 输出字段级摘要',
      logs.rowSummaryText(rows[0]).includes('price: 100 → 120') && logs.rowSummaryText(rows[3]).includes('category: item'));

    ok('无筛选返回全部行', logs.filterChangeRows(rows, {}).length === 4);
    ok('按实体筛选', logs.filterChangeRows(rows, { entity: 'asset' }).length === 2);
    ok('按动作筛选', logs.filterChangeRows(rows, { action: 'publish' }).length === 1 && logs.filterChangeRows(rows, { action: 'publish' })[0].id === 'c2');
    ok('按关键词筛选（含 change JSON 内容）',
      logs.filterChangeRows(rows, { keyword: 'backup/x' }).length === 1
      && logs.filterChangeRows(rows, { keyword: 'a1' }).length === 1
      && logs.filterChangeRows(rows, { keyword: '用户不存在' }).length === 0);
    ok('按时间范围筛选（2026-12-30 仅 c1，2026-12-29 仅 c2）',
      logs.filterChangeRows(rows, { dateRange: ['2026-12-30', '2026-12-30'] }).map((r) => r.id).join(',') === 'c1'
      && logs.filterChangeRows(rows, { dateRange: ['2026-12-29', '2026-12-29'] }).map((r) => r.id).join(',') === 'c2');
    ok('组合筛选（实体 asset + 动作 update）', logs.filterChangeRows(rows, { entity: 'asset', action: 'update' }).length === 1);

    ok('Logs.vue 接线：实体/动作/时间范围/关键词筛选 + 点行详情 + 分页 + 刷新',
      includesAll(logsSrc, ['/change-log?limit=', '/change-log/entities', 'el-date-picker', 'v-model="action"', 'v-model="entity"', 'v-model="keyword"', 'dateRange', '@row-click="selectRow"', 'summarizeChanges', 'selectedDiff', 'el-pagination', '@click="load"']));
    ok('Logs.vue 保留既有 entity 后端取值与 limit 选择', includesAll(logsSrc, ['change-log/entities', '最近 100 条', '最近 1000 条']));
  }

  console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
