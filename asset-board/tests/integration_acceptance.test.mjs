// tests/integration_acceptance.test.mjs — 会话 AZ（AB-PLAN-68 / AB-REQ-72 / A174）：集成后全链路验收总控
// 端口 5251（只读预留，不启服务）。
// 只读：5280 活服务（仅 GET 与只读 POST /api/publish/diff 预演）、dev-board 台账、真实项目库（readOnly:true）、真实源文件。
// 会执行：tests/run_all.mjs（5299 临时目录）与 web 下 npm run build（仅写 web/dist）。
// 唯一报告写入：reports/集成验收-2026-12-30.md。
// 用法：node asset-board/tests/integration_acceptance.test.mjs
// 可选环境变量：LIVE_BASE、DEVBOARD_BASE、DEVBOARD_PROJECT_ID、ACCEPTANCE_REPORT、ACCEPTANCE_PORT。
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const WORKSPACE = path.resolve(ROOT, '..');
const PORT = Number(process.env.ACCEPTANCE_PORT || 5251);
const LIVE_BASE = (process.env.LIVE_BASE || 'http://127.0.0.1:5280').replace(/\/+$/, '');
const DEVBOARD_BASE = (process.env.DEVBOARD_BASE || 'http://127.0.0.1:5180/api').replace(/\/+$/, '');
const DEV_PROJECT = process.env.DEVBOARD_PROJECT_ID || 'proj_e0d471e8-1093-4c53-b16d-c9a47feca098';
const OUT_REPORT = process.env.ACCEPTANCE_REPORT || path.join(WORKSPACE, 'reports', '集成验收-2026-12-30.md');

const MOD_TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-az-acc-mod-'));
process.env.ASSETBOARD_DATA_DIR = MOD_TMP;
const { WRITABLE, READONLY_CATEGORIES, READONLY_BROWSE } = await import('../server/src/core/publisher.js');
const { detectFingerprint, describeFingerprint } = await import('../server/src/core/formatFingerprint.js');

const R5 = {
  original_npc: 170,
  original_dialog_page: 1006,
  original_map: 289,
  original_map_link: 729,
  original_safe_zone: 13,
};
const FIXED_9 = ['overview', 'items', 'monsters', 'sets', 'maps', 'quests', 'npcs', 'shops', 'media'];
const FIXED_9_LABELS = ['总览', '道具', '怪物', '套装', '地图', '任务', 'NPC', '商店', '素材'];

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const esc = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
const listOf = (body) => {
  if (!body) return [];
  if (Array.isArray(body.data)) return body.data;
  if (body.data && Array.isArray(body.data.items)) return body.data.items;
  if (Array.isArray(body.items)) return body.items;
  return [];
};
async function getJson(url, opt) {
  try {
    const r = await fetch(url, { method: (opt && opt.method) || 'GET', headers: { accept: 'application/json', ...(opt && opt.body ? { 'content-type': 'application/json' } : {}) }, body: opt && opt.body ? JSON.stringify(opt.body) : undefined });
    const text = await r.text();
    let body;
    try { body = JSON.parse(text); } catch { body = { success: false, raw: text }; }
    return { status: r.status, ok: r.ok, body };
  } catch (e) {
    return { status: 0, ok: false, body: { success: false, error: String(e && e.message || e) } };
  }
}
function checkFreePort(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.listen(port, '127.0.0.1', () => srv.close(() => resolve(true)));
  });
}
function read(rel) {
  try { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); } catch { return ''; }
}
function exists(rel) { return fs.existsSync(path.join(ROOT, rel)) || fs.existsSync(path.join(WORKSPACE, rel)); }
function existsWs(rel) { return fs.existsSync(path.join(WORKSPACE, rel)); }

async function main() {
  const tmpCleanup = [];
  try {
    const startedAt = new Date().toISOString();
    const pending = [];
    const gaps = [];
    const addPending = (t) => { if (!pending.includes(t)) pending.push(t); };
    const addGap = (t) => { if (!gaps.includes(t)) gaps.push(t); };

    console.log(`[AZ0] 集成后全链路验收总控（端口 ${PORT} 预留，不启服务）`);
    const portFree = await checkFreePort(PORT);
    ok(`端口 ${PORT} 可用且与其它会话不冲突`, portFree, `port=${PORT}`);
    if (!portFree) addGap(`端口 ${PORT} 已被占用，需排查其它会话进程`);

    // ── AZ1：run_all.mjs 全量门禁（真实执行） ──
    console.log('\n[AZ1] run_all.mjs 全量门禁（5299 临时项目，真实执行）');
    const port5299Free = await checkFreePort(5299);
    const tRunAll = Date.now();
    const childEnv = { ...process.env };
    delete childEnv.ASSETBOARD_DATA_DIR;
    const runAllRes = spawnSync(process.execPath, [path.join(ROOT, 'tests', 'run_all.mjs')], {
      cwd: ROOT, encoding: 'utf8', timeout: 420000, maxBuffer: 64 * 1024 * 1024,
      env: childEnv,
    });
    const runAllMs = Date.now() - tRunAll;
    const runAllOut = `${runAllRes.stdout || ''}\n${runAllRes.stderr || ''}`;
    const runAllSummary = (runAllOut.match(/通过 (\d+) \/ 失败 (\d+)/g) || []).pop() || '（未找到汇总行）';
    const runAllTail = `${runAllRes.stdout || ''}`.trim().split(/\r?\n/).slice(-6).join(' / ');
    const runAllFailLines = runAllOut.split(/\r?\n/).filter((l) => /^\s*✗/.test(l)).slice(0, 10);
    if (runAllFailLines.length) addGap(`run_all.mjs 失败断言：${runAllFailLines.map((s) => s.trim()).join('；').slice(0, 400)}`);
    ok('run_all.mjs 真实执行 exit=0 且 失败 0', port5299Free && runAllRes.status === 0 && /失败 0/.test(runAllSummary),
      JSON.stringify({ port5299Free, status: runAllRes.status, summary: runAllSummary, err: String(runAllRes.stderr || '').slice(-300) }));
    if (runAllRes.status !== 0) addGap(`run_all.mjs 未通过：exit=${runAllRes.status} ${runAllSummary}`);

    // ── AZ2：npm run build（真实执行） ──
    console.log('\n[AZ2] web 前端生产构建 npm run build（真实执行）');
    const distEntry = path.join(ROOT, 'web', 'dist', 'index.html');
    const distBefore = fs.existsSync(distEntry) ? fs.statSync(distEntry).mtimeMs : 0;
    const tBuild = Date.now();
    const buildRes = spawnSync('npm run build', { cwd: path.join(ROOT, 'web'), shell: true, encoding: 'utf8', timeout: 300000, maxBuffer: 32 * 1024 * 1024 });
    const buildMs = Date.now() - tBuild;
    const buildOut = `${buildRes.stdout || ''}\n${buildRes.stderr || ''}`;
    const distAfter = fs.existsSync(distEntry) ? fs.statSync(distEntry).mtimeMs : 0;
    const buildTail = buildOut.trim().split(/\r?\n/).slice(-6).join(' / ');
    ok('npm run build exit=0 且 dist/index.html 已产出/刷新', buildRes.status === 0 && distAfter > 0 && distAfter >= distBefore,
      JSON.stringify({ status: buildRes.status, before: distBefore, after: distAfter, tail: buildTail.slice(0, 300) }));
    if (buildRes.status !== 0) addGap(`npm run build 未通过：exit=${buildRes.status}`);

    // ── AZ3：5280 活服务 33 分类 / 6519 资产 / 11 只读 blocked / 指纹 / dangling ──
    console.log('\n[AZ3] 5280 活服务 33/33 分类、6519 资产、11 只读全集 blocked、格式指纹与 dangling');
    const health = await getJson(`${LIVE_BASE}/api/health`);
    ok('5280 /api/health 可达', health.ok && health.body && health.body.success === true, `status=${health.status}`);
    const projects = await getJson(`${LIVE_BASE}/api/projects`);
    const projList = listOf(projects.body);
    const project = projList.find((p) => p.name === '我的传奇') || projList[0];
    ok('登记项目「我的传奇」存在', !!project, JSON.stringify(projList).slice(0, 160));
    const pid = project && project.id;
    const q = pid ? `?project=${encodeURIComponent(pid)}` : '';
    if (!project) addGap('5280 未找到登记项目，后续活服务核对无法完成');
    const stRes = await getJson(`${LIVE_BASE}/api/import/status${q}`);
    const catsRes = await getJson(`${LIVE_BASE}/api/categories${q}`);
    const valRes = await getJson(`${LIVE_BASE}/api/validate${q}`);
    const jobsResBefore = await getJson(`${LIVE_BASE}/api/publish/jobs${q}`);
    const st = (stRes.body && stRes.body.data) || {};
    const cats = listOf(catsRes.body);
    const val = (valRes.body && valRes.body.data) || {};
    const jobsBefore = listOf(jobsResBefore.body);
    ok('/api/import/status 33/33 且无缺失分类',
      stRes.ok && st.total_categories === 33 && st.imported_categories === 33 && Array.isArray(st.missing_categories) && st.missing_categories.length === 0,
      JSON.stringify({ total: st.total_categories, imported: st.imported_categories, missing: st.missing_categories }).slice(0, 160));
    const catTotal = cats.reduce((s, c) => s + (Number(c.asset_count) || 0), 0);
    ok('/api/categories 33 分类且资产合计 6519（项目 asset_count=6519）',
      catsRes.ok && cats.length === 33 && catTotal === 6519 && project && project.asset_count === 6519,
      JSON.stringify({ cats: cats.length, sum: catTotal, project: project && project.asset_count }));
    const catMap = new Map(cats.map((c) => [c.key, Number(c.asset_count) || 0]));
    const r5 = Object.fromEntries(Object.entries(R5).map(([k]) => [k, catMap.get(k)]));
    ok('5 个 R 层只读分类计数 170/1006/289/729/13',
      Object.entries(R5).every(([k, n]) => catMap.get(k) === n), JSON.stringify(r5));
    const errs = (Array.isArray(val.issues) ? val.issues : []).filter((i) => i.severity === 'error');
    ok('/api/validate error=4 且仅 quest 真实缺失（npc_board/npc_guard）',
      errs.length === 4 && errs.every((e) => e.code === 'dangling_ref' && /npc_board|npc_guard/.test(String(e.message || ''))),
      JSON.stringify(errs.map((e) => `${e.category}:${e.biz_key}`)));

    const backendRo = Array.from(new Set([...Object.keys(READONLY_BROWSE || {}), ...(READONLY_CATEGORIES || [])])).sort();
    ok('只读全集 11 个（READONLY_BROWSE ∪ READONLY_CATEGORIES）', backendRo.length === 11, JSON.stringify(backendRo));
    const roRows = [];
    let roAllBlocked = backendRo.length === 11;
    for (const k of backendRo) {
      const d = await getJson(`${LIVE_BASE}/api/publish/diff${q}`, { method: 'POST', body: { category: k } });
      const body = (d.body && d.body.data) || {};
      const files = Array.isArray(body.files) ? body.files : [];
      const blocked = Array.isArray(body.blocked) ? body.blocked : [];
      const reasonOk = blocked.length > 0 && blocked.every((b) => /只读/.test(String(b.reason || '')));
      const row = { key: k, status: d.status, files: files.length, blocked: blocked.length, reasonOk, writable: k in WRITABLE };
      roRows.push(row);
      if (!(d.ok && files.length === 0 && reasonOk && !row.writable)) roAllBlocked = false;
    }
    ok('11 个只读分类 POST /api/publish/diff 全部 blocked（files=0，原因含只读，不写盘）', roAllBlocked,
      JSON.stringify(roRows.filter((r) => !(r.files === 0 && r.reasonOk && !r.writable))));
    const jobsAfter = listOf((await getJson(`${LIVE_BASE}/api/publish/jobs${q}`)).body);
    ok('只读 diff 核对未创建 publish_job（job 数不变）', jobsBefore.length === jobsAfter.length,
      JSON.stringify({ before: jobsBefore.length, after: jobsAfter.length }));

    const fpRows = [];
    const rFiles = ['resources/data/original/npcs.json', 'resources/data/original/maps.json', 'resources/data/original/map_links.json'];
    const docOwn = fs.existsSync(path.join(WORKSPACE, 'docs', '文件权威源归属.md')) ? fs.readFileSync(path.join(WORKSPACE, 'docs', '文件权威源归属.md'), 'utf8') : '';
    for (const rel of rFiles) {
      const abs = project ? path.join(project.path, rel) : '';
      let row = { rel, exists: false, desc: '', doc: docOwn.includes(path.basename(rel)) };
      try {
        const text = fs.readFileSync(abs, 'utf8');
        const fp = detectFingerprint(text);
        row = { ...row, exists: true, desc: describeFingerprint(fp), fp };
      } catch (e) { row.reason = String(e && e.message || e); }
      fpRows.push(row);
    }
    ok('R 层 3 个源文件实测格式指纹可读出且归属文档登记了路径', fpRows.every((r) => r.exists && r.desc && r.doc),
      JSON.stringify(fpRows.map((r) => [r.rel, r.exists, r.desc, r.doc])));
    let dbRel = { ok: false, reason: 'db not found' };
    try {
      const dbPath = path.join(project.path, '.asset-board', 'asset-board.db');
      if (fs.existsSync(dbPath)) {
        const db = new DatabaseSync(dbPath, { readOnly: true });
        const total = db.prepare('SELECT COUNT(*) c FROM asset_relation WHERE project_id = ?').get(pid).c;
        const dangling = db.prepare(`SELECT COUNT(*) c FROM asset_relation r WHERE r.project_id = ?
          AND (NOT EXISTS (SELECT 1 FROM asset a WHERE a.id = r.from_id) OR NOT EXISTS (SELECT 1 FROM asset a WHERE a.id = r.to_id))`).get(pid).c;
        db.close();
        dbRel = { ok: true, total, dangling };
      }
    } catch (e) { dbRel = { ok: false, reason: String(e && e.message || e) }; }
    ok('活库 asset_relation 只读核对 dangling=0', dbRel.ok && dbRel.dangling === 0, JSON.stringify(dbRel));

    // ── AZ4：dev-board 台账读取（只读） ──
    console.log('\n[AZ4] dev-board 台账读取（脚本 / test_run / 计划 / Bug，只读 GET）');
    const boardHealth = await getJson(`${DEVBOARD_BASE}/health`);
    ok('dev-board /api/health 可达', boardHealth.ok && boardHealth.body && boardHealth.body.success === true, `status=${boardHealth.status}`);
    const scripts = listOf((await getJson(`${DEVBOARD_BASE}/scripts?project_id=${DEV_PROJECT}&limit=300`)).body);
    const runs = listOf((await getJson(`${DEVBOARD_BASE}/test-runs?project_id=${DEV_PROJECT}&limit=400`)).body);
    const plans = listOf((await getJson(`${DEVBOARD_BASE}/plans?project_id=${DEV_PROJECT}&limit=300`)).body);
    const bugs = listOf((await getJson(`${DEVBOARD_BASE}/bugs?project_id=${DEV_PROJECT}&limit=300`)).body);
    const scriptFor = (file) => scripts.find((s) => String(s.command || '').includes(file)) || null;
    const passedRunFor = (file) => {
      const s = scriptFor(file);
      if (!s) return null;
      const r = runs.find((x) => x.script_id === s.id && x.status === 'passed' && x.exit_code === 0);
      return r ? { script: s, run: r } : null;
    };
    const runRef = (file) => {
      const pr = passedRunFor(file);
      return pr ? `\`${pr.run.id}\` passed / exit=0` : '无 passed test_run';
    };

    // ── AZ5：9 菜单、卡片弹窗与深链 ──
    console.log('\n[AZ5] 9 固定一级菜单、卡片弹窗与 ?detail= 深链');
    const navText = read('web/src/navigation.js');
    const fixedMatch = navText.match(/fixed:\s*\[([^\]]+)\]/);
    const fixedKeys = fixedMatch ? fixedMatch[1].split(',').map((s) => s.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean) : [];
    const labels = [];
    for (const k of FIXED_9) {
      const m = navText.match(new RegExp(`${k}:\\s*\\{[^}]*label:\\s*'([^']+)'`));
      labels.push(m ? m[1] : '');
    }
    ok('NAV_GROUPS.fixed 恰为 9 项且顺序/标签与约定一致', JSON.stringify(fixedKeys) === JSON.stringify(FIXED_9) && JSON.stringify(labels) === JSON.stringify(FIXED_9_LABELS),
      JSON.stringify({ fixedKeys, labels }));
    ok('导航不出现「原版装备 / 原版怪物」一级入口', !/label:\s*'原版装备'/.test(navText) && !/label:\s*'原版怪物'/.test(navText), '');
    const viewsWithDialog = ['web/src/views/ItemList.vue', 'web/src/views/MonsterList.vue', 'web/src/views/MapList.vue'];
    const dialogRows = viewsWithDialog.map((rel) => {
      const t = read(rel);
      return { rel, detailDialog: /<DetailDialog/.test(t), deepLink: /route\.query\.detailAsset/.test(t) && /router\.(replace|push)\(\{\s*path:\s*'[^']+',\s*query:\s*\{\s*detailAsset/.test(t) };
    });
    ok('道具/怪物/地图 3 个主列表接入 DetailDialog 且支持 ?detailAsset= 深链',
      dialogRows.every((r) => r.detailDialog && r.deepLink), JSON.stringify(dialogRows));
    ok('routeMap.js 交付且 legacy_routes.test.mjs 有 passed test_run',
      exists('web/src/lib/routeMap.js') && !!passedRunFor('legacy_routes.test.mjs'),
      `routeMap=${exists('web/src/lib/routeMap.js')} run=${runRef('legacy_routes.test.mjs')}`);

    // ── AZ6：A124～A127 / A143 真实状态（C 未集成部分标「待 C 集成后执行」） ──
    console.log('\n[AZ6] A124～A127 / A143 实现与挂载真实状态');
    const routerText = read('web/src/router.js');
    const playerRes = await getJson(`${LIVE_BASE}/api/player/catalog?class=warrior&layer=cloth${pid ? `&project=${encodeURIComponent(pid)}` : ''}`);
    const playerOk = playerRes.ok && playerRes.body && playerRes.body.success === true && !!(playerRes.body.data && (playerRes.body.data.classes || playerRes.body.data.summary));
    const thumbRes = await getJson(`${LIVE_BASE}/api/domain/maps/bicheng_town/thumb-data${q}`);
    const thumbOk = thumbRes.ok && thumbRes.body && thumbRes.body.success === true && !!(thumbRes.body.data && Number(thumbRes.body.data.grid_w) > 0);
    const npcRes = await getJson(`${LIVE_BASE}/api/domain/original-npcs?limit=1${pid ? `&project=${encodeURIComponent(pid)}` : ''}`);
    const npcTotal = npcRes.body && npcRes.body.data ? npcRes.body.data.total : undefined;
    const mapRes = await getJson(`${LIVE_BASE}/api/domain/original-maps?limit=1${pid ? `&project=${encodeURIComponent(pid)}` : ''}`);
    const mapTotal = mapRes.body && mapRes.body.data ? mapRes.body.data.total : undefined;
    const healthRoute = await getJson(`${LIVE_BASE}/api/categories/health${q}`);
    const healthRouteOk = healthRoute.ok && healthRoute.body && healthRoute.body.success === true;

    const aRows = [];
    const aItem = (key, name, backendOk, backendNote, frontFiles, frontNote) => {
      const filesOk = frontFiles.every((rel) => exists(rel));
      const wired = filesOk && frontNote.ok;
      const verdict = backendOk && wired ? '通过' : '待 C 集成后执行';
      if (verdict !== '通过') addPending(`${key} ${name}：${backendOk ? '' : '后端接口未就绪；'}${wired ? '' : (frontNote.missing || '前端挂载未完成')}`);
      aRows.push({ key, name, backendOk, backendNote, frontFiles: frontFiles.map((rel) => `${rel}:${exists(rel) ? '有' : '缺失'}`), wired, verdict, note: frontNote.note || '' });
      return verdict === '通过';
    };
    const a124ok = aItem('A124', '纸娃娃/角色外观预览', playerOk, `/api/player/catalog=${playerRes.status} success=${playerRes.body && playerRes.body.success}`,
      ['server/src/core/paperdoll.js', 'server/src/routes/player.js'],
      { ok: exists('web/src/components/PlayerPreview.vue') && exists('web/src/views/PlayerBoard.vue') && /PlayerBoard/.test(routerText), missing: 'PlayerPreview.vue / PlayerBoard.vue 缺失或路由未注册（C 独占）', note: '前端组件与路由待 C 集成' });
    const a125ok = aItem('A125', '地图真缩略图与热点联动', thumbOk, `/api/domain/maps/bicheng_town/thumb-data=${thumbRes.status}`,
      ['server/src/core/thumbData.js', 'server/src/routes/domain.js'],
      { ok: exists('web/src/components/MapThumb.vue') && /MapThumb|thumb-data/.test(read('web/src/views/MapList.vue')), missing: 'MapThumb.vue 缺失或 MapList 未接入 thumb-data（D/C 未收口）', note: 'thumb-data 后端可用，前端未挂载' });
    const originalViewsOk = exists('web/src/views/OriginalNpcBoard.vue') && exists('web/src/views/OriginalMapBoard.vue');
    const originalRouteOk = /\/original-npcs/.test(routerText) && /\/original-maps/.test(routerText) && /原版 NPC/.test(navText);
    const a126ok = aItem('A126', '原版 NPC / 对话页只读浏览', npcRes.ok && npcTotal === 170, `/api/domain/original-npcs total=${npcTotal} status=${npcRes.status}`,
      ['server/src/routes/p2Original.js', 'web/src/views/OriginalNpcBoard.vue'],
      { ok: originalViewsOk && originalRouteOk, missing: 'OriginalNpcBoard 路由/导航未注册（router.js / navigation.js 属 C）', note: '只读视图已交付，路由待 C 注册' });
    const a127ok = aItem('A127', '原版地图 / 连接 / 安全区只读浏览', mapRes.ok && mapTotal === 289, `/api/domain/original-maps total=${mapTotal} status=${mapRes.status}`,
      ['server/src/routes/p2Original.js', 'web/src/views/OriginalMapBoard.vue'],
      { ok: originalViewsOk && originalRouteOk, missing: 'OriginalMapBoard 路由/导航未注册（router.js / navigation.js 属 C）', note: '只读视图已交付，路由待 C 注册' });
    const healthSource = read('server/src/routes/categories.js');
    const a143ok = aItem('A143', '分类元数据健康度 /api/categories/health', healthRouteOk, `/api/categories/health=${healthRoute.status}`,
      ['server/src/routes/categories.js', 'web/src/views/Categories.vue'],
      { ok: /\/health['"]/.test(healthSource) || /\bhealth\b/.test(healthSource), missing: 'categories.js 尚无 health 路由或 5280 未重启加载（C 集成）', note: '源码/活服务待 C 集成重启' });
    ok('A124～A127 后端接口与只读数据可用（player/thumb-data/170 NPC/289 地图）',
      playerOk && thumbOk && npcRes.ok && npcTotal === 170 && mapRes.ok && mapTotal === 289,
      JSON.stringify({ playerOk, thumbOk, npcStatus: npcRes.status, npcTotal, mapStatus: mapRes.status, mapTotal }));
    if (healthRoute.status === 404) addGap('5280 活服务尚未加载 GET /api/categories/health（C 尚未集成重启，A143 待集成）');

    // ── AZ7：四个前端能力组件挂载 ──
    console.log('\n[AZ7] PendingBadge / ShortcutOverlay / QuickWizard / InlineValueEditor 挂载');
    const appText = read('web/src/App.vue');
    const catalogDetail = read('web/src/views/CatalogDetail.vue');
    const itemList = read('web/src/views/ItemList.vue');
    const mounts = [
      { name: 'PendingBadge', mounted: /PendingBadge/.test(appText) && /<PendingBadge/.test(appText), where: 'App.vue / navigation.js（C 独占）', test: 'pending_badge.test.mjs' },
      { name: 'ShortcutOverlay', mounted: /ShortcutOverlay/.test(appText) && /<ShortcutOverlay/.test(appText), where: 'App.vue（C 独占）', test: 'shortcuts.test.mjs' },
      { name: 'QuickWizard', mounted: /<QuickWizard/.test(catalogDetail) && /import QuickWizard/.test(catalogDetail), where: 'CatalogDetail.vue', test: 'quick_wizard.test.mjs' },
      { name: 'InlineValueEditor', mounted: /<InlineValueEditor/.test(itemList) && /import InlineValueEditor/.test(itemList), where: 'ItemList.vue', test: 'inline_edit.test.mjs' },
    ];
    for (const m of mounts) {
      const pr = passedRunFor(m.test);
      if (pr) ok(`${m.name} 组件回归脚本 passed（${m.test}）`, true, runRef(m.test));
      else addGap(`${m.name} 组件回归 ${m.test} 无 passed test_run`);
      if (m.mounted) ok(`${m.name} 已挂载（${m.where}）`, true, '');
      else { addPending(`${m.name} 尚未挂载（${m.where}）`); console.log(`  ⏳ ${m.name} 尚未挂载（${m.where}）`); }
    }

    // ── AZ8：AO～AV 交付物与 AB-032/042/043 真实状态 ──
    console.log('\n[AZ8] AO～AV 交付物、计划状态与 AB-032/042/043 真实状态');
    const planByNo = (no) => plans.find((p) => String(p.title || '').includes(`[AB-PLAN-${no}]`)) || null;
    const rowsAO = [
      { role: 'AO', no: 59, script: null, files: ['docs/交接-P2-AO到管理台.md', 'docs/文件权威源归属.md'] },
      { role: 'AP', no: 60, script: 'ui_e2e_smoke.mjs', files: ['tests/ui_e2e_smoke.mjs', 'reports/UI冒烟-2026-12-30.md', 'docs/交接-P2-AP到C.md'] },
      { role: 'AQ', no: 61, script: 'backup_drill.test.mjs', files: ['tests/backup_drill.test.mjs', 'reports/备份恢复演练-2026-12-30.md', 'docs/交接-P2-AQ到C.md'] },
      { role: 'AR', no: 62, script: 'commit_msg_guard.mjs', files: ['tests/commit_msg_guard.mjs', 'docs/提交规范-2026-12-30.md', 'docs/交接-P2-AR到C.md'] },
      { role: 'AS', no: 63, script: 'inline_edit.test.mjs', files: ['web/src/lib/inlineEdit.js', 'web/src/components/InlineValueEditor.vue', 'docs/交接-P2-AS到C.md'] },
      { role: 'AT', no: 64, script: 'media_unused.test.mjs', files: ['server/src/routes/mediaRefs.js', 'web/src/lib/mediaRefFilter.js', 'docs/交接-P2-AT到C.md'] },
      { role: 'AU', no: 65, script: 'gm_disabled.test.mjs', files: ['tests/gm_disabled.test.mjs', 'docs/交接-P2-AU到C.md'] },
      { role: 'AV', no: 66, script: 'publish_fault_injection.test.mjs', files: ['tests/publish_fault_injection.test.mjs', 'reports/发布故障演练-2026-12-30.md', 'docs/交接-P2-AV到C.md'] },
    ];
    const aoRows = [];
    for (const r of rowsAO) {
      const plan = planByNo(r.no);
      const status = plan ? plan.status : '缺失';
      const fileState = r.files.map((rel) => ({ rel, exists: exists(rel) || existsWs(rel) }));
      const missing = fileState.filter((x) => !x.exists);
      const pr = r.script ? passedRunFor(r.script) : null;
      const row = { ...r, status, planId: plan && plan.id, missing, runRef: r.script ? runRef(r.script) : '（游戏仓门禁，见 AO 交接）', planRuns: plan ? `${plan.test_run_total || 0}/${plan.test_passed_total || 0}` : '0/0' };
      aoRows.push(row);
      ok(`${r.role}（AB-PLAN-${r.no}）交付物与计划记录可核对（计划 ${status}，有记录）`, !!plan && fileState.length > 0, JSON.stringify({ plan: !!plan, status }));
      if (status === 'done') {
        ok(`${r.role} done 计划核心文件齐备`, missing.length === 0, JSON.stringify(missing));
        if (r.script) ok(`${r.role} 登记脚本有 passed test_run（${r.script}）`, !!pr, runRef(r.script));
      } else {
        addGap(`${r.role}（AB-PLAN-${r.no}）计划状态=${status}，尚未收口${missing.length ? `；缺 ${missing.map((x) => x.rel).join('、')}` : ''}`);
      }
    }
    // AT 路由挂载与 AP/AQ 截图/脚本附加事实
    const indexText = read('server/src/index.js');
    const atMounted = /mediaRefs/.test(indexText);
    if (!atMounted) addGap('AT mediaRefs.js 尚未在 server/src/index.js 挂载（/api/media-refs/media/unused 活服务 404），待 C 集成挂载');
    ok('AT 后端模块与前端筛选源码存在（挂载状态如实记录）',
      exists('server/src/routes/mediaRefs.js') && /mediaRefFilter|unusedOnly/.test(read('web/src/views/Media.vue')),
      `mounted=${atMounted}`);
    let uiShots = 0;
    try { uiShots = fs.readdirSync(path.join(WORKSPACE, 'reports', 'images', 'ui-smoke-2026-12-30')).filter((x) => /\.(png|jpg|jpeg|webp)$/i.test(x)).length; } catch { /* noop */ }
    if (uiShots > 0 && !existsWs('reports/UI冒烟-2026-12-30.md')) addGap(`AP 已产出 ${uiShots} 张 5280 截图，但 reports/UI冒烟-2026-12-30.md 尚未产出（plan-60 in_progress）`);

    const bugKeys = ['AB-032', 'AB-042', 'AB-043'];
    const bugRows = bugKeys.map((key) => {
      const b = bugs.find((x) => String(x.title || '').includes(`[${key}]`));
      const fx = b && b.fix_info && typeof b.fix_info === 'object' ? b.fix_info : {};
      const fxSummary = Object.keys(fx).length ? JSON.stringify(fx).slice(0, 220) : '';
      return { key, id: b ? b.id : null, status: b ? b.status : '缺失', title: b ? b.title : '', fxSummary };
    });
    ok('AB-032 / AB-042 / AB-043 台账均有记录', bugRows.every((b) => b.id), JSON.stringify(bugRows.filter((b) => !b.id).map((b) => b.key)));
    ok('AB-032 / AB-042 / AB-043 真实状态均为 fixed 且带 fix_info',
      bugRows.every((b) => b.status === 'fixed' && b.fxSummary.length > 0),
      JSON.stringify(bugRows.map((b) => [b.key, b.status, b.fxSummary.length])));
    for (const b of bugRows) if (b.status !== 'fixed' && b.status !== 'closed') addGap(`${b.key} 仍为 ${b.status}（${b.title.slice(0, 80)}）`);
    const openBugs = bugs.filter((b) => ['open', 'in_progress'].includes(b.status));
    const residualKeys = openBugs.map((b) => (String(b.title || '').match(/\[(AB-\d+)\]/) || [])[1]).filter(Boolean);

    // ── 报告生成（唯一写入） ──
    const L = [];
    L.push('# 集成验收报告（2026-12-30）');
    L.push('');
    L.push(`> 生成脚本：\`asset-board/tests/integration_acceptance.test.mjs\`（会话 AZ / AB-PLAN-68 / AB-REQ-72 / A174）  `);
    L.push(`> 生成时间：${startedAt} ｜ 端口 ${PORT}（只读预留，未起服务）  `);
    L.push(`> 活服务：\`${LIVE_BASE}\` ｜ dev-board：\`${DEVBOARD_BASE}\`（project \`${DEV_PROJECT}\`）  `);
    L.push('> **只读/隔离声明**：对 5280、dev-board、真实项目库（`readOnly:true`）只读；`run_all.mjs` 使用 5299 临时目录；`npm run build` 仅写 `web/dist`；不写真实游戏仓、不改业务源码；唯一报告写入为本文件。');
    L.push('');
    L.push(`**验收结论**：硬检查 ${pass} 通过 / ${fail} 失败；待 C 集成项 ${pending.length} 条；未完成/待收口项 ${gaps.length} 条（如实列出，均未计为通过）。`);
    L.push('');
    L.push('## 1. 链路执行结果');
    L.push('');
    L.push('| 链路 | 真实结果 | 证据 |');
    L.push('|---|---|---|');
    L.push(`| \`tests/run_all.mjs\`（5299） | exit=${runAllRes.status}，${runAllSummary}，耗时 ${runAllMs}ms | ${esc(runAllTail)}${runAllFailLines.length ? `；失败断言：${esc(runAllFailLines.map((s) => s.trim()).join('；'))}` : ''} |`);
    L.push(`| \`npm run build\`（web） | exit=${buildRes.status}，耗时 ${buildMs}ms | dist/index.html mtime ${distBefore} → ${distAfter}；${esc(buildTail)} |`);
    L.push(`| 33/33 分类与 6519 资产 | total=${st.total_categories}，imported=${st.imported_categories}，missing=${JSON.stringify(st.missing_categories || [])}；分类 ${cats.length}，合计 ${catTotal} | \`/api/import/status\`、\`/api/categories\` 只读 GET |`);
    L.push(`| 11 只读全集 blocked | ${roRows.filter((r) => r.files === 0 && r.reasonOk && !r.writable).length}/${roRows.length} blocked，publish_job ${jobsBefore.length}→${jobsAfter.length} | 下表 §1.1 |`);
    L.push(`| 格式指纹 | R 层 3 源文件实测 + 归属文档登记；\`consistency.test.mjs\` ${runRef('consistency.test.mjs')} | 下表 §1.2 |`);
    L.push(`| asset_relation dangling | total=${dbRel.total ?? 'N/A'}，dangling=${dbRel.dangling ?? 'N/A'}（${dbRel.ok ? 'ok' : dbRel.reason}） | 真实库 readOnly 查询 |`);
    L.push('');
    L.push('### 1.1 11 个只读分类 POST /api/publish/diff');
    L.push('');
    L.push('| 分类 | HTTP | files | blocked | 原因含只读 | WRITABLE |');
    L.push('|---|---:|---:|---:|---|---|');
    for (const r of roRows) L.push(`| \`${r.key}\` | ${r.status} | ${r.files} | ${r.blocked} | ${r.reasonOk ? '是' : '否'} | ${r.writable ? '是' : '否'} |`);
    L.push('');
    L.push('### 1.2 R 层源文件格式指纹实测');
    L.push('');
    L.push('| 源文件 | 存在 | 实测指纹 | 归属文档登记 |');
    L.push('|---|---|---|---|');
    for (const r of fpRows) L.push(`| \`${r.rel}\` | ${r.exists ? '是' : '否'} | ${esc(r.desc || r.reason || '')} | ${r.doc ? '是' : '否'} |`);
    L.push('');
    L.push('## 2. 9 菜单、卡片弹窗与深链');
    L.push('');
    L.push(`- \`NAV_GROUPS.fixed\`：${fixedKeys.length} 项 → ${fixedKeys.map((k, i) => `${k}(${labels[i]})`).join('、')}；9 项顺序/标签一致=${JSON.stringify(fixedKeys) === JSON.stringify(FIXED_9) && JSON.stringify(labels) === JSON.stringify(FIXED_9_LABELS)}。`);
    L.push('- 卡片弹窗与深链：' + dialogRows.map((r) => `\`${r.rel}\` DetailDialog=${r.detailDialog} / ?detailAsset= 深链=${r.deepLink}`).join('；') + '。');
    L.push(`- \`routeMap.js\` 存在=${exists('web/src/lib/routeMap.js')}；\`legacy_routes.test.mjs\` ${runRef('legacy_routes.test.mjs')}。`);
    L.push('');
    L.push('## 3. A124～A127 / A143 真实状态');
    L.push('');
    L.push('| 条目 | 能力 | 后端/活服务 | 前端/实现文件 | 结论 | 说明 |');
    L.push('|---|---|---|---|---|---|');
    for (const a of aRows) L.push(`| ${a.key} | ${a.name} | ${a.backendOk ? '✅' : '❌'} ${esc(a.backendNote)} | ${esc(a.frontFiles.join('、'))} | **${a.verdict}** | ${esc(a.note)} |`);
    L.push('');
    L.push(pending.some((p) => /A12[4-7]|A143/.test(p)) ? '> 以上标「待 C 集成后执行」的条目仅完成后端/源码只读核验，未在 5280 前端完整复验，**不计为通过**；C 重启 5280 并完成挂载后复跑本脚本自动转为通过判定。' : '> A124～A127 / A143 后端与前端挂载检查全部满足。');
    L.push('');
    L.push('## 4. 组件挂载与交接件');
    L.push('');
    L.push('| 组件 | 挂载状态 | 位置 | 回归脚本 test_run |');
    L.push('|---|---|---|---|');
    for (const m of mounts) L.push(`| ${m.name} | ${m.mounted ? '✅ 已挂载' : '⏳ 待 C 集成后执行'} | ${m.where} | ${m.test}：${runRef(m.test)} |`);
    L.push('');
    L.push('## 5. AO～AV 交付物与 AB-032/042/043 真实状态');
    L.push('');
    L.push('| 会话 | AB-PLAN | 计划状态 | 核心文件 | 登记脚本 test_run |');
    L.push('|---|---|---|---|---|');
    for (const r of aoRows) L.push(`| ${r.role} | AB-PLAN-${r.no} | ${r.status} | ${r.missing.length ? `缺 ${esc(r.missing.map((x) => x.rel).join('、'))}` : '齐备'} | ${esc(r.runRef)} |`);
    L.push('');
    L.push(`- AT \`mediaRefs.js\` 在 \`server/src/index.js\` 挂载=${atMounted ? '是' : '否'}（未挂载时 \`/api/media-refs/media/unused\` 活服务 404，前端平缓降级）。`);
    L.push(`- AP 已产出 5280 截图 ${uiShots} 张（\`reports/images/ui-smoke-2026-12-30\`）；计划状态见上表。`);
    L.push('');
    L.push('| Bug | dev-board id | 真实状态 | 摘要 |');
    L.push('|---|---|---|---|');
    for (const b of bugRows) L.push(`| ${b.key} | \`${b.id || '缺失'}\` | **${b.status}** | ${esc(b.title.slice(0, 100))}${b.fxSummary ? `<br>fix_info: ${esc(b.fxSummary)}` : ''} |`);
    L.push('');
    L.push(`- 当前 dev-board 仍为 open/in_progress 的 Bug：${residualKeys.length ? residualKeys.map((k) => `\`${k}\``).join('、') : '无'}（如实保留，不计为通过）。`);
    L.push('');
    L.push('## 6. 已登记脚本的 passed test_run 证据（只读 dev-board）');
    L.push('');
    L.push('| 脚本 | dev-board script id | latest passed test_run |');
    L.push('|---|---|---|');
    const interesting = ['legacy_routes.test.mjs', 'consistency.test.mjs', 'inline_edit.test.mjs', 'media_unused.test.mjs', 'gm_disabled.test.mjs', 'commit_msg_guard.mjs', 'publish_fault_injection.test.mjs', 'quick_wizard.test.mjs', 'pending_badge.test.mjs', 'shortcuts.test.mjs', 'integration_gate.test.mjs', 'run_all.mjs'];
    for (const f of interesting) {
      const s = scriptFor(f);
      L.push(`| ${f} | ${s ? `\`${s.id}\`` : '未登记'} | ${runRef(f)} |`);
    }
    L.push('');
    L.push('> 本脚本自身的 dev-board 登记脚本与 test_run 结果（含本次运行 run_id / status / exit_code）记录在 `docs/交接-P2-AZ到用户.md`，运行结束前无法自引用最终状态。');
    L.push('');
    L.push('## 7. 待 C 集成项（如实标「待 C 集成后执行」，未计为通过）');
    L.push('');
    if (pending.length) for (const [i, p] of pending.entries()) L.push(`${i + 1}. ${p}`);
    else L.push('（无）');
    L.push('');
    L.push('## 8. 未完成 / 待收口项与已知限制');
    L.push('');
    if (gaps.length) for (const g of gaps.entries()) L.push(`${g[0] + 1}. ${g[1]}`);
    else L.push('（无）');
    L.push('');
    L.push('## 9. 硬检查明细');
    L.push('');
    L.push(`- 通过 ${pass} / 失败 ${fail}；待 C 集成项 ${pending.length} 条；未完成/待收口项 ${gaps.length} 条。`);
    L.push('- 口径：硬检查只覆盖可确定性验证项；C 未集成导致的挂载/路由缺失以「待 C 集成后执行」单列，不写成通过。');
    L.push('');

    fs.mkdirSync(path.dirname(OUT_REPORT), { recursive: true });
    fs.writeFileSync(OUT_REPORT, L.join('\n'), 'utf8');
    console.log(`\nintegration_acceptance.test.mjs: 硬检查通过 ${pass} / 失败 ${fail}；待 C 集成项 ${pending.length} 条；未完成/待收口项 ${gaps.length} 条；报告 ${OUT_REPORT}`);
    if (pending.length) console.log(`待 C 集成项：\n${pending.map((p, i) => `  ${i + 1}. ${p}`).join('\n')}`);
    if (gaps.length) console.log(`未完成/待收口项：\n${gaps.map((g, i) => `  ${i + 1}. ${g}`).join('\n')}`);
    process.exitCode = fail ? 1 : 0;
  } catch (e) {
    fail++;
    console.error('integration_acceptance.test.mjs 异常:', e);
    process.exitCode = 1;
  } finally {
    for (const d of tmpCleanup) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* noop */ } }
    try { fs.rmSync(MOD_TMP, { recursive: true, force: true }); } catch { /* noop */ }
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) main();
