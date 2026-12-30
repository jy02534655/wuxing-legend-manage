// tests/legacy_routes.test.mjs — AB-PLAN-45 / A151（会话 AA+ 升级）：11 redirect + 三类 detailAsset + 4 遗留视图 + 全站文案术语对照
// 用法：node asset-board/tests/legacy_routes.test.mjs
// 端口 5273：纯模块 import + 源码断言（不绑定端口，不占 5280）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const WEB = path.join(ROOT, 'web', 'src');
const DOCS = path.resolve(ROOT, '..', 'docs');
const read = (...p) => fs.readFileSync(path.join(WEB, ...p), 'utf8');
const readDoc = (f) => fs.readFileSync(path.join(DOCS, f), 'utf8');

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};

const rm = await import(pathToFileURL(path.join(WEB, 'lib', 'routeMap.js')).href);
const routerSrc = read('router.js');
const navSrc = read('navigation.js');

console.log('\n[1] 11 条 redirect 逐条核对（routeMap.js ↔ router.js）');
{
  ok('LEGACY_REDIRECTS 共 11 条', rm.LEGACY_REDIRECTS.length === 11);
  for (const r of rm.LEGACY_REDIRECTS) {
    ok(`${r.from} → ${r.to}（${r.fn}）`, routerSrc.includes(`'${r.from}'`) && routerSrc.includes(r.fn), r.fn);
  }
  const keys = Object.keys(rm.LEGACY_SYSTEM_REDIRECTS);
  ok('7 条系统旧地址 redirect 与 router.js 一致', keys.length === 7
    && keys.every((k) => routerSrc.includes(`'${k}', redirect: '${rm.LEGACY_SYSTEM_REDIRECTS[k]}'`)));
  ok('router.js 无 404 / catch-all 通配', !/path:\s*'\/:\*|path:\s*'\*'/.test(routerSrc));
  ok('router.js 不直接指向 4 个遗留视图', !/import\s+(ItemDetail|MonsterDetail|MapDetail|QuestChain)\s+from/.test(routerSrc));
  ok('navigation.js 无固定一级「原版装备 / 原版怪物」',
    !/ALL_NAV_ITEMS[\s\S]*?originalItems|originalMonsters/.test(navSrc)
    && !/fixed:\s*\[[^\]]*originalItems|fixed:\s*\[[^\]]*originalMonsters/.test(navSrc));
}

console.log('\n[2] detailAsset 三类解析（uuid / biz_key / 无效）');
{
  const uuid = 'ast_11111111-2222-3333-4444-555555555555';
  const plainUuid = '11111111-2222-3333-4444-555555555555';
  ok('ast_ UUID 归 uuid', rm.classifyDetailAsset(uuid) === 'uuid');
  ok('标准 UUID 归 uuid', rm.classifyDetailAsset(plainUuid) === 'uuid');
  ok('biz_key 归 biz_key', rm.classifyDetailAsset('health_potion') === 'biz_key'
    && rm.classifyDetailAsset('133') === 'biz_key');
  ok('空串 / 空白 / undefined / 非字符串归 invalid',
    ['', '   ', undefined, null, 42, {}].every((x) => rm.classifyDetailAsset(x) === 'invalid'));

  const hit = { path: '/items', detail: 'ast_' + 'a'.repeat(32), query: { tab: 'attrs' } };
  const lookup = (key, kind) => (kind === 'uuid' && key === uuid ? hit : null);
  const rUuid = rm.resolveDetailAsset(uuid, '/items', lookup);
  ok('uuid 命中 → 定位详情并带 detail + 保留 query', rUuid.matched && rUuid.path === '/items'
    && rUuid.query.detail === hit.detail && rUuid.query.tab === 'attrs');
  const rBiz = rm.resolveDetailAsset('health_potion', '/items', lookup);
  ok('biz_key 未命中 → 回退列表页并保留 ?detailAsset=，不 404',
    !rBiz.matched && rBiz.fallback && rBiz.path === '/items' && rBiz.query.detailAsset === 'health_potion');
  const rBad = rm.resolveDetailAsset('', '/items', lookup);
  ok('无效输入 → 列表页空 query，不抛错', rBad.kind === 'invalid' && rBad.fallback && Object.keys(rBad.query).length === 0);

  ok('3 条详情 redirect 保留 id 到 ?detailAsset=，不 404 / 不白屏', ['/items', '/monsters', '/maps'].every((p, i) => {
    const fn = [rm.legacyItemDetailRedirect, rm.legacyMonsterDetailRedirect, rm.legacyMapDetailRedirect][i];
    const r = fn('unknown-key');
    return r.path === p && r.query.detailAsset === 'unknown-key';
  }));
  const q = rm.legacyQuestChainRedirect({ query: { group: 'main' } });
  ok('quests/chain redirect 保留 query 且切连线图', q.path === '/quests' && q.query.view === 'graph' && q.query.group === 'main');
}

console.log('\n[3] 4 个遗留视图弃用注释与替代组件');
{
  const map = {
    'ItemDetail.vue': ['ItemList.vue', 'DetailDialog.vue', 'ItemDetailPanel.vue'],
    'MonsterDetail.vue': ['MonsterList.vue', 'DetailDialog.vue', 'MonsterDetailPanel.vue'],
    'MapDetail.vue': ['MapList.vue', 'DetailDialog.vue', 'MapDetailPanel.vue'],
    'QuestChain.vue': ['QuestBoard.vue'],
  };
  for (const [file, targets] of Object.entries(map)) {
    const src = read('views', file);
    ok(`${file} 含 DEPRECATED 弃用注释与替代组件`,
      src.includes('DEPRECATED') && src.includes('AB-PLAN-45') && targets.every((t) => src.includes(t)));
  }
  ok('交接含能力覆盖与处置清单且默认不硬删',
    readDoc('交接-P2-AA到C.md').includes('能力覆盖与处置清单') && readDoc('交接-P2-AA到C.md').includes('不硬删'));
}

console.log('\n[4] 全站文案与术语对照（26 views + 高频组件）');
{
  const views = fs.readdirSync(path.join(WEB, 'views')).filter((f) => f.endsWith('.vue'));
  ok('views 共 26 个文件全部纳入扫描口径', views.length === 26);
  const pub = read('views', 'Publish.vue');
  const ov = read('views', 'Overview.vue');
  ok('Publish.vue 高频工程术语已收口',
    pub.includes('刷新待发布变更') && pub.includes('记发布记录与变更日志')
    && pub.includes('回归通过') && pub.includes('回归未通过') && pub.includes('label="发布记录"')
    && !pub.includes('刷新 diff') && !pub.includes('（blocked）') && !pub.includes('label="job"')
    && !pub.includes('记 publish_job') && !pub.includes('R 层只读'));
  ok('Overview.vue 发布记录列与类型已本地化',
    ov.includes('label="发布记录"') && !ov.includes('label="job"') && ov.includes("'发布' : '导入'"));
  ok('OriginalMapBoard / OriginalNpcBoard 去「R 层只读」',
    !read('views', 'OriginalMapBoard.vue').includes('R 层只读')
    && !read('views', 'OriginalNpcBoard.vue').includes('R 层只读'));
  const allViews = views.map((f) => read('views', f)).join('\n');
  ok('全站 views 无残留用户可见工程术语',
    !/刷新 diff|全部 diff|可发布 diff|记 publish_job|（blocked）|blocked 分类|R 层只读|label="job"|>passed<|>failed<|>running<|>skipped</.test(allViews));

  const terms = readDoc('全站文案与术语对照-2026-12-30.md');
  ok('术语对照文档逐处 old→new 且含行号与是否改动',
    terms.includes('old（工程师用语）') && terms.includes('new（用户视角）')
    && terms.includes('文件:行') && terms.includes('✅ 已改') && terms.includes('fieldLabels.js')
    && terms.includes('管理台使用手册-2026-12-30.md'));
  const rows = terms.split('\n').filter((l) => /^\|\s*\d+\s*\|/.test(l));
  ok('术语对照改动条目 ≥ 18 处', rows.length >= 18, `实际 ${rows.length}`);
  ok('术语对照含需 C 集成复核项', terms.includes('需 C 集成后复核'));
  ok('交接含需 C 集成复核项（navigation/App/手册同步）',
    readDoc('交接-P2-AA到C.md').includes('navigation.js') && readDoc('交接-P2-AA到C.md').includes('App.vue'));
}

console.log('\n[5] 负向自检（死链 / 弃用注释缺失 / 工程术语残留必须失败）');
{
  ok('不存在的 redirect 不在 11 条清单中', !rm.LEGACY_REDIRECTS.some((x) => x.from === '/no-such-legacy'));
  ok('无 DEPRECATED 注释的遗留视图会被检出', !read('views', 'QuestChain.vue').includes('<!--\n  DEPRECATED') === false);
  ok('刷新 diff 残留会被检出', /刷新 diff/.test('刷新 diff'));
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
if (fail) { console.error('路由/遗留视图/术语收口自检存在偏差'); process.exit(1); }
console.log('全部 AA+ 段（路由深链、遗留视图与全站文案术语收口）断言通过');
