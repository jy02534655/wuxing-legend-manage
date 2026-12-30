// tests/pending_badge.test.mjs — 会话 AH（AB-PLAN-52 / A158）：待发布计数徽标轻量/精确口径与组件回归
// 端口 5266；隔离临时项目（复制 resources/data + assets 目录联接），mini express 只挂 routes/publish.js；
// 真实游戏仓零写入、不重启 5280、不建 publish_job。
// 用法：node asset-board/tests/pending_badge.test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const WORKSPACE = path.resolve(ROOT, '..');
const WEB = path.join(ROOT, 'web', 'src');
const PORT = Number(process.env.PENDING_BADGE_TEST_PORT || 5266);
const BASE = `http://127.0.0.1:${PORT}`;
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const PROJECT_ID = 'proj_pending_badge_test';
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-ah-badge-'));
const PROJECT_PATH = path.join(DATA_DIR, 'proj');

// 隔离：必须在 import db.js 之前设置 DATA_DIR
process.env.ASSETBOARD_DATA_DIR = DATA_DIR;

const readWeb = (...p) => fs.readFileSync(path.join(WEB, ...p), 'utf8');
const sha256File = (abs) => {
  const crypto = require('node:crypto');
  return crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex');
};
let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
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
const require = createRequire(path.join(ROOT, 'server', 'package.json'));

async function main() {
  try {
    console.log(`[AH0] 隔离临时项目与只读发布路由（端口 ${PORT}）`);
    const portFree = await new Promise((resolve) => {
      const s = require('node:net').createServer();
      s.once('error', () => resolve(false));
      s.listen(PORT, '127.0.0.1', () => s.close(() => resolve(true)));
    });
    ok(`端口 ${PORT} 可用`, portFree, `port=${PORT}`);
    fs.mkdirSync(PROJECT_PATH, { recursive: true });
    copyTree(path.join(SOURCE_PROJECT, 'resources', 'data'), path.join(PROJECT_PATH, 'resources', 'data'));
    try { fs.symlinkSync(path.join(SOURCE_PROJECT, 'assets'), path.join(PROJECT_PATH, 'assets'), process.platform === 'win32' ? 'junction' : 'dir'); } catch { /* noop */ }

    const dbMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/db.js')).href);
    const impMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/importers/index.js')).href);
    const pubRoute = await import(pathToFileURL(path.join(ROOT, 'server/src/routes/publish.js')).href);
    const pubMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/publisher.js')).href);

    dbMod.registry.prepare('INSERT OR REPLACE INTO project (id,name,path,created_at) VALUES (?,?,?,?)')
      .run(PROJECT_ID, 'pending-badge-test', PROJECT_PATH, new Date().toISOString());
    const project = { id: PROJECT_ID, name: 'pending-badge-test', path: PROJECT_PATH };
    const db = dbMod.getDb(project);
    const stats = impMod.importSources(project, db, {});
    ok('临时项目全量导入无致命错误', Array.isArray(stats.errors) && stats.errors.length === 0, JSON.stringify(stats.errors).slice(0, 240));
    const totalAssets = db.prepare('SELECT COUNT(*) c FROM asset WHERE project_id = ?').get(PROJECT_ID).c;
    ok('临时项目 6519 资产就绪', totalAssets === 6519, `实际 ${totalAssets}`);

    const express = require('express');
    const app = express();
    app.use(express.json({ limit: '50mb' }));
    app.use('/api/publish', pubRoute.default);
    const srv = app.listen(PORT, '127.0.0.1');
    await new Promise((resolve, reject) => { srv.once('listening', resolve); srv.once('error', reject); });

    const req = async (method, p, body, projectId = PROJECT_ID) => {
      const sep = p.includes('?') ? '&' : '?';
      const url = `${BASE}${p}${sep}project=${encodeURIComponent(projectId)}`;
      const r = await fetch(url, {
        method,
        headers: { 'content-type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      });
      let j;
      try { j = await r.json(); } catch { j = { success: false, raw: await r.text().catch(() => '') }; }
      return { status: r.status, ...j };
    };
    const origItemsFile = path.join(PROJECT_PATH, 'resources/data/original/items.json');
    const origHashBefore = sha256File(origItemsFile);
    const jobsBefore = pubMod.listPublishJobs(project, db).length;

    try {
      console.log('\n[AH1] 轻量口径：0 草稿与 >0 草稿');
      const zero = await req('GET', '/api/publish/pending-count');
      ok('0 草稿时轻量端点返回 200 / exact=false / 计数 0',
        zero.status === 200 && zero.success === true && zero.data.exact === false
        && zero.data.draft_count === 0 && zero.data.pending_count === 0 && !zero.data.degraded,
        JSON.stringify(zero.data));
      ok('轻量返回含 updated_at 与 checked_at', 'updated_at' in zero.data && !!zero.data.checked_at, JSON.stringify(zero.data));

      // 制造 1 条真实草稿（改 original_item 的 price）：仅改临时库，不改源文件
      const probe = db.prepare("SELECT id, biz_key, data FROM asset WHERE project_id = ? AND category = 'original_item' LIMIT 1").get(PROJECT_ID);
      ok('定位 original_item 探针资产', !!probe, String(probe && probe.id));
      const obj = JSON.parse(probe.data);
      const newPrice = (Number(obj.price) || 0) + 1;
      db.prepare("UPDATE asset SET status = 'draft', data = ?, updated_at = ? WHERE id = ?")
        .run(JSON.stringify({ ...obj, price: newPrice }), '2026-12-30T07:00:00.000Z', probe.id);
      const nonzero = await req('GET', '/api/publish/pending-count');
      ok('1 条草稿时轻量端点 draft_count=1 / pending_count=1 / exact=false',
        nonzero.status === 200 && nonzero.data.draft_count === 1 && nonzero.data.pending_count === 1
        && nonzero.data.exact === false && nonzero.data.updated_at === '2026-12-30T07:00:00.000Z',
        JSON.stringify(nonzero.data));

      console.log('\n[AH2] 精确口径：与 /api/publish/diff 同口径');
      const exact = await req('GET', '/api/publish/pending-count?exact=1');
      const diff = await req('GET', '/api/publish/diff');
      ok('exact=1 返回 exact=true 且 pending_count 与 diff.total_changes 一致',
        exact.status === 200 && exact.data.exact === true && diff.status === 200
        && exact.data.pending_count === diff.data.total_changes && exact.data.diff_changes === diff.data.total_changes
        && exact.data.pending_count > 0,
        JSON.stringify({ exact: exact.data, diffTotal: diff.data && diff.data.total_changes }));
      ok('exact=1 保留 draft_count 并给出 diff_files / blocked_count',
        exact.data.draft_count === 1 && exact.data.diff_files === (diff.data.files || []).length
        && exact.data.blocked_count === (diff.data.blocked || []).length, JSON.stringify(exact.data));
      const exactScope = await req('GET', `/api/publish/pending-count?exact=1&asset_ids=${encodeURIComponent(JSON.stringify([probe.id]))}`);
      const diffScope = await req('GET', `/api/publish/diff?asset_ids=${encodeURIComponent(JSON.stringify([probe.id]))}`);
      ok('exact=1 支持与 diff 相同的 asset_ids 范围过滤',
        exactScope.data.pending_count === diffScope.data.total_changes, JSON.stringify({ exact: exactScope.data, diff: diffScope.data.total_changes }));

      console.log('\n[AH3] 异常降级、零写入与既有发布路由不倒退');
      const badProj = await req('GET', '/api/publish/pending-count', null, 'proj_does_not_exist');
      ok('不存在项目异常安全返回 0 + reason（非 500）',
        badProj.status === 200 && badProj.success === true && badProj.data.draft_count === 0
        && badProj.data.pending_count === 0 && badProj.data.degraded === true && !!badProj.data.reason,
        JSON.stringify(badProj.data));
      ok('轻量与精确调用均未写源文件、未建 publish_job',
        sha256File(origItemsFile) === origHashBefore && pubMod.listPublishJobs(project, db).length === jobsBefore,
        JSON.stringify({ jobsBefore, jobsAfter: pubMod.listPublishJobs(project, db).length }));
      const jobs = await req('GET', '/api/publish/jobs');
      const fps = await req('GET', '/api/publish/fingerprints');
      const pubNoop = await req('POST', '/api/publish', { asset_ids: ['ast_does_not_exist'], include_prob: false, include_config: false });
      ok('既有 GET /api/publish/jobs、/fingerprints、POST /api/publish 不倒退',
        jobs.status === 200 && Array.isArray(jobs.data) && fps.status === 200 && Array.isArray(fps.data.files)
        && pubNoop.status === 200 && pubNoop.data.job_id === null && pubNoop.data.files.length === 0,
        JSON.stringify({ jobs: jobs.status, fps: fps.status, pubNoop: pubNoop.data && pubNoop.data.job_id }));

      console.log('\n[AH4] PendingBadge.vue 组件源码断言');
      const badge = readWeb('components', 'PendingBadge.vue');
      ok('PendingBadge.vue 存在且仅 count>0 渲染', badge.includes('v-if="displayCount > 0"') && badge.includes('待发布 {{ displayCount }}'));
      ok('轻量/精确端点接入与 AC 术语口径一致', badge.includes("'/publish/pending-count'") && badge.includes('?exact=1') && badge.includes('待发布'));
      ok('支持 props 注入计数（count）供 C 复用，注入后不自行轮询',
        badge.includes('count: { type: Number, default: null }') && badge.includes('injected.value') && badge.includes('stopPolling()'));
      ok('点击跳 /system/publish 并触发外部事件',
        badge.includes("'/system/publish'") && badge.includes("emit('click'") && badge.includes("emit('navigate'") && badge.includes('router.push'));
      ok('加载失败静默降级不显示假数字',
        badge.includes('catch {') && badge.includes('liveCount.value = 0') && !badge.includes('ElMessage.error'));
      ok('不依赖 navigation.js / App.vue，不引入新依赖',
        !badge.includes('navigation.js') && !badge.includes('App.vue')
        && badge.includes("from 'vue'") && badge.includes("from 'vue-router'") && badge.includes("from '../api.js'"));
      const navSrc = readWeb('navigation.js');
      const fixedMatch = navSrc.match(/fixed:\s*\[([^\]]+)\]/);
      const fixedCount = fixedMatch ? fixedMatch[1].split(',').map((s) => s.trim()).filter(Boolean).length : 0;
      ok('NAV_GROUPS.fixed 仍为 9 项（C 一行挂载不改变固定导航）', fixedCount === 9, `实际 ${fixedCount}`);
      const pubRouteSrc = fs.readFileSync(path.join(ROOT, 'server/src/routes/publish.js'), 'utf8');
      const pcIdx = pubRouteSrc.indexOf("r.get('/pending-count'");
      const pcBlock = pcIdx >= 0 ? pubRouteSrc.slice(pcIdx, pubRouteSrc.indexOf("r.post('/'", pcIdx)) : '';
      ok('pending-count 只读：不写盘、不建 publish_job、异常返回 0 + reason',
        pcIdx >= 0 && !/\b(INSERT|UPDATE|DELETE|publish\(|runRegression)\b/.test(pcBlock)
        && pcBlock.includes('resolveProject') && pcBlock.includes('computePublishDiff') && pcBlock.includes('degraded: true'), '');

      console.log(`\npending_badge.test.mjs: 通过 ${pass} / 失败 ${fail}（端口 ${PORT}）`);
      process.exitCode = fail ? 1 : 0;
    } finally {
      srv.close();
      try { db.close(); } catch { /* noop */ }
      try { dbMod.registry.close(); } catch { /* noop */ }
      await new Promise((r2) => setTimeout(r2, 100));
      try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* 临时目录清理失败不影响断言结果 */ }
    }
  } catch (e) {
    fail++;
    console.error('pending_badge.test.mjs 异常:', e);
    process.exitCode = 1;
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* noop */ }
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) main();
