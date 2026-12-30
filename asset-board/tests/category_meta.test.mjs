// tests/category_meta.test.mjs — AB-PLAN-37（会话 S）：分类与字段元数据健康度检查
// 端口：5282（可用 CATEGORY_META_TEST_PORT 覆盖）。隔离临时项目（复制 resources/data + assets 目录联接），
// mini express 只挂 routes/categories.js 取健康度元数据；前端用源码断言。
// 用法：node asset-board/tests/category_meta.test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const WEB = path.join(ROOT, 'web', 'src');
const PORT = Number(process.env.CATEGORY_META_TEST_PORT || 5282);
const BASE = `http://127.0.0.1:${PORT}`;
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const PROJECT_ID = 'proj_category_meta_test';
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-category-meta-'));
const PROJECT_PATH = path.join(DATA_DIR, 'proj');

// 隔离：必须在 import db.js 之前设置 DATA_DIR
process.env.ASSETBOARD_DATA_DIR = DATA_DIR;

const readWeb = (...p) => fs.readFileSync(path.join(WEB, ...p), 'utf8');
const readDoc = (name) => {
  const p = path.resolve(ROOT, '..', 'docs', name);
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
};

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const includesAll = (src, arr) => arr.every((x) => src.includes(x));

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

async function main() {
  console.log('\n[0] 临时项目与 33 分类导入');
  fs.mkdirSync(PROJECT_PATH, { recursive: true });
  copyTree(path.join(SOURCE_PROJECT, 'resources', 'data'), path.join(PROJECT_PATH, 'resources', 'data'));
  try { fs.symlinkSync(path.join(SOURCE_PROJECT, 'assets'), path.join(PROJECT_PATH, 'assets'), process.platform === 'win32' ? 'junction' : 'dir'); } catch { /* noop */ }

  const dbMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/db.js')).href);
  const impMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/importers/index.js')).href);
  const catMod = await import(pathToFileURL(path.join(ROOT, 'server/src/routes/categories.js')).href);
  const pubMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/publisher.js')).href);

  dbMod.registry.prepare('INSERT OR REPLACE INTO project (id,name,path,created_at) VALUES (?,?,?,?)')
    .run(PROJECT_ID, 'category-meta-test', PROJECT_PATH, new Date().toISOString());
  const project = { id: PROJECT_ID, name: 'category-meta-test', path: PROJECT_PATH };
  const db = dbMod.getDb(project);
  const stats = impMod.importSources(project, db, {});
  ok('临时项目导入无致命错误', Array.isArray(stats.errors) && stats.errors.length === 0, JSON.stringify(stats.errors).slice(0, 300));
  const catCount = db.prepare('SELECT COUNT(*) c FROM category_def').get().c;
  ok('category_def 共 33 个分类', catCount === 33, `实际 ${catCount}`);

  const require = createRequire(path.join(ROOT, 'server', 'package.json'));
  const express = require('express');
  const app = express();
  app.use(express.json({ limit: '50mb' }));
  app.use('/api/categories', catMod.default);
  const srv = app.listen(PORT, '127.0.0.1');
  await new Promise((resolve, reject) => { srv.once('listening', resolve); srv.once('error', reject); });

  const get = async (p) => {
    const sep = p.includes('?') ? '&' : '?';
    const r = await fetch(`${BASE}${p}${sep}project=${PROJECT_ID}`);
    let j;
    try { j = await r.json(); } catch { j = { success: false }; }
    return { status: r.status, ...j };
  };

  try {
    // ─────────────────────────────────────────────────────────────
    console.log('\n[1] GET /api/categories/health — 33 分类计数与路由顺序（TC-37-01）');
    {
      const hr = await get('/api/categories/health');
      ok('GET /api/categories/health 200 且 success=true', hr.status === 200 && hr.success === true, `status=${hr.status}`);
      const d = hr.data || {};
      ok('health 返回 total_categories=33', d.total_categories === 33, `实际 ${d.total_categories}`);
      ok('health 返回 total_assets=6519', d.total_assets === 6519, `实际 ${d.total_assets}`);
      ok('health.categories 为数组且长度 33', Array.isArray(d.categories) && d.categories.length === 33, `实际 ${(d.categories || []).length}`);

      // 路由顺序：health 不被 /:key 吞没（/:key 对 key="health" 应返回 404 而非 health 数据）
      const keyRes = await get('/api/categories/health');
      ok('路由顺序：/health 返回 health 而非被 /:key 吞并', keyRes.status === 200 && keyRes.data && keyRes.data.total_categories !== undefined, `status=${keyRes.status}`);

      // 资产合计核对：health.total_assets == 各分类 asset_count 之和
      const sumAssets = (d.categories || []).reduce((n, c) => n + (c.asset_count || 0), 0);
      ok('各分类 asset_count 之和 == total_assets', sumAssets === d.total_assets, `sum=${sumAssets} total=${d.total_assets}`);

      // 每分类含必要字段
      ok('每个分类含 key/name/asset_count/editor_mapped/read_only', d.categories.every((c) => c && c.key && c.name && c.asset_count !== undefined && typeof c.editor_mapped === 'boolean' && typeof c.read_only === 'boolean'));
    }

    // ─────────────────────────────────────────────────────────────
    console.log('\n[2] 只读口径一致（TC-37-02）');
    {
      const hr = await get('/api/categories/health');
      const d = hr.data || {};
      const healthReadonly = (d.readonly_summary && d.readonly_summary.keys) || [];

      // 与 publisher.READONLY_BROWSE ∪ READONLY_CATEGORIES 完全一致
      const pubSet = Array.from(new Set([...Object.keys(pubMod.READONLY_BROWSE || {}), ...(pubMod.READONLY_CATEGORIES || [])])).sort();
      ok('health 只读清单与 publisher.READONLY_BROWSE ∪ READONLY_CATEGORIES 完全一致', eq(healthReadonly.sort(), pubSet), JSON.stringify({ healthReadonly, pubSet }));

      // 只读分类都带非空 read_only_reason
      const roCats = (d.categories || []).filter((c) => c.read_only);
      ok('只读分类都带非空 read_only_reason', roCats.every((c) => c.read_only_reason && c.read_only_reason.length > 5), JSON.stringify(roCats.filter((c) => !c.read_only_reason || c.read_only_reason.length <= 5).map((c) => c.key)));

      // 可写分类 read_only=false 且 read_only_reason 为空
      const writableCats = (d.categories || []).filter((c) => !c.read_only);
      ok('可写分类 read_only=false 且 read_only_reason 为空', writableCats.every((c) => !c.read_only_reason), JSON.stringify(writableCats.filter((c) => c.read_only_reason).map((c) => c.key)));

      // 逐项核对：每个分类的 read_only 与 publisher 口径一致
      let mismatch = [];
      for (const c of (d.categories || [])) {
        const expectedRo = !!(pubMod.READONLY_BROWSE[c.key] || pubMod.READONLY_CATEGORIES.includes(c.key));
        if (c.read_only !== expectedRo) mismatch.push(c.key);
      }
      ok('health 逐分类 read_only 与 publisher 口径一致', mismatch.length === 0, JSON.stringify(mismatch));
    }

    // ─────────────────────────────────────────────────────────────
    console.log('\n[3] 通用分组与字段缺口（TC-37-03）');
    {
      const hr = await get('/api/categories/health');
      const d = hr.data || {};

      // editor_mapped=false 的分类为通用分组
      const genericCats = (d.categories || []).filter((c) => !c.editor_mapped);
      const genericFromHealth = (d.generic_group_categories || []);
      ok('generic_group_categories 与 editor_mapped=false 一致', genericFromHealth.length === genericCats.length && genericCats.every((c) => genericFromHealth.some((g) => g.key === c.key)), JSON.stringify({ genericCats: genericCats.map((c) => c.key), genericFromHealth: genericFromHealth.map((g) => g.key) }));

      // 通用分组分类至少存在（33 分类中部分仍为通用分组）
      ok('存在通用分组分类（editor_mapped=false）', genericCats.length > 0, `实际 ${genericCats.length}`);

      // 字段缺口：unmapped_field_keys 非空
      const gapCats = (d.categories || []).filter((c) => c.unmapped_field_count > 0);
      ok('存在字段缺口分类（unmapped_field_count > 0）', gapCats.length > 0, `实际 ${gapCats.length}`);
      ok('field_gaps 与 unmapped_field_count>0 一致', (d.field_gaps || []).length === gapCats.length, `field_gaps=${(d.field_gaps || []).length} gapCats=${gapCats.length}`);

      // 覆盖统计：coverage 含 with/without 列表
      const cov = d.coverage || {};
      ok('coverage 含 with_list_columns / without_list_columns', Array.isArray(cov.with_list_columns) && Array.isArray(cov.without_list_columns));
      ok('coverage 含 with_filters / without_filters', Array.isArray(cov.with_filters) && Array.isArray(cov.without_filters));
      ok('coverage 含 with_groups / without_groups', Array.isArray(cov.with_groups) && Array.isArray(cov.without_groups));
      ok('with + without = 33（覆盖完整）', (cov.with_list_columns?.length || 0) + (cov.without_list_columns?.length || 0) === 33, `with=${(cov.with_list_columns || []).length} without=${(cov.without_list_columns || []).length}`);

      // health 不修改 category_def（只读）：对比 health 前后 category_def 行数
      const catCountAfter = db.prepare('SELECT COUNT(*) c FROM category_def').get().c;
      ok('health 调用后 category_def 行数不变（只读）', catCountAfter === 33, `实际 ${catCountAfter}`);
    }

    // ─────────────────────────────────────────────────────────────
    console.log('\n[4] 前端源码接线：Categories.vue 健康度视图（TC-37-03/04）');
    {
      const vue = readWeb('views', 'Categories.vue');

      // 4.1 健康度折叠区
      ok('Categories.vue 有 el-collapse 健康度折叠区', vue.includes('el-collapse') && vue.includes('元数据健康度'));
      ok('Categories.vue 健康度区有映射筛选（专用/通用）', vue.includes('healthMapFilter') && vue.includes('dedicated') && vue.includes('generic'));
      ok('Categories.vue 健康度区有只读筛选（只读/可写回）', vue.includes('healthRoFilter') && vue.includes('readonly') && vue.includes('writable'));
      ok('Categories.vue 健康度区有 healthFilteredRows 计算属性', vue.includes('healthFilteredRows'));
      ok('Categories.vue 健康度区有通用分组分类表', vue.includes('generic_group_categories'));
      ok('Categories.vue 健康度区有字段缺口表', vue.includes('field_gaps'));
      ok('Categories.vue 健康度区有「查看列表」跳 /catalog/:key', vue.includes('goList') && vue.includes('/catalog/${row.key}'));

      // 4.2 健康度数据加载
      ok('Categories.vue 有 loadHealth 函数调 /categories/health', vue.includes('loadHealth') && vue.includes("api('/categories/health')"));
      ok('Categories.vue onMounted 同时调 load + loadHealth', vue.includes('load(); loadHealth()'));

      // 4.3 既有能力不倒退
      ok('Categories.vue 保留「只看只读」开关', vue.includes('readonlyOnly') && vue.includes('只看只读'));
      ok('Categories.vue 保留统计 chips（分类总数/已导入/缺失/只读）', vue.includes('分类总数') && vue.includes('已导入') && vue.includes('缺失') && vue.includes('只读'));
      ok('Categories.vue 保留 PUT /:key 编辑（open 函数调 /categories/:key）', vue.includes("api('/categories/' + row.key)"));
      ok('Categories.vue 保留详情抽屉（el-drawer）', vue.includes('el-drawer'));
      ok('Categories.vue 保留字段定义表（field_def）', vue.includes('字段定义'));
      ok('Categories.vue 保留筛选/搜索/导入状态筛选', vue.includes('importFilter') && vue.includes('已导入') && vue.includes('缺失分类'));

      // 4.4 不硬编码只读清单（与 M 口径一致）
      const noHardcode = ['equip_set', 'original_dialog_page', 'original_map_link', 'original_safe_zone', 'original_npc', 'original_map', 'monster'];
      ok('Categories.vue 不硬编码只读分类清单', noHardcode.every((k) => !vue.includes(`'${k}'`) && !vue.includes(`"${k}"`)), JSON.stringify(noHardcode.filter((k) => vue.includes(`'${k}'`))));
    }

    // ─────────────────────────────────────────────────────────────
    console.log('\n[5] 交接文件与测试用例覆盖（TC-37-05）');
    {
      const handoff = readDoc('交接-P2-S到C.md');
      ok('docs/交接-P2-S到C.md 存在且含 AB-PLAN-37', handoff.includes('AB-PLAN-37') && handoff.length > 100);
      ok('交接文件记录测试命令与端口 5282', handoff.includes('category_meta.test.mjs') && handoff.includes('5282'));
      ok('交接文件记录 run_all 建议断言', handoff.includes('run_all.mjs'));
    }

    console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
    if (fail) process.exitCode = 1;
    else console.log('全部 S 段（分类与字段元数据健康度检查）断言通过');
  } finally {
    try { srv.close(); } catch { /* noop */ }
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* noop */ }
  }
}

main().catch((e) => {
  console.error('category_meta.test 异常：', e && e.stack ? e.stack : e);
  process.exit(1);
});
