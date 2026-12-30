// c_integration_recheck.test.mjs — 会话 CQ / AB-PLAN-111 / AB-REQ-115 / A217（端口约定 5205）
// C 集成后活服务一键复验剧本：
//   1) 默认读取 ASSETBOARD_URL（缺省 http://127.0.0.1:5280），只做 GET/只读探测，不启停服务、不重启 5280；
//   2) 活服务不可达时全部活服务项显式输出 SKIP=live_service_unready，绝不写成通过；
//   3) 逐项输出 PASS / FAIL / SKIP 与真实响应证据（响应字段实测值、HTTP 状态、失败归因责任会话）；
//   4) 单列 run_all.mjs:303（>=200 -> >=180）与 :121（195 -> 194）断言对齐核对项，供 C/BH 处理后勾选；
//   5) 静态复跑 integration_acceptance.test.mjs 的只读硬检查口径（9 固定一级、弹窗深链、routeMap、组件文件）；
//   6) 校验 reports/C集成后活服务复验剧本-2026-12-30.md 的机器可核对附录与 docs/交接-P2-CQ到C.md 完整性。
// 不改 C 独占 index.js/router.js/navigation.js/App.vue/run_all.mjs；不写真实项目库/游戏仓。
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const AB = path.resolve(HERE, '..');
const ROOT = path.resolve(AB, '..');
const PORT = Number(process.env.CQ_PORT || 5205);
const LIVE_BASE = (process.env.ASSETBOARD_URL || process.env.LIVE_BASE || 'http://127.0.0.1:5280').replace(/\/+$/, '');
const TOKEN = process.env.ASSETBOARD_TOKEN || '';
const REPORT = path.join(ROOT, 'reports', 'C集成后活服务复验剧本-2026-12-30.md');
const HANDOFF = path.join(ROOT, 'docs', '交接-P2-CQ到C.md');
const SKIP_MARK = 'SKIP=live_service_unready';

let pass = 0;
let fail = 0;
let skip = 0;
const failures = [];
const skipItems = [];
const liveEvidence = [];

function ok(name, cond, detail = '') {
  if (cond) { pass += 1; console.log(`  ✓ PASS ${name}`); }
  else {
    fail += 1;
    failures.push(`${name}${detail ? ' :: ' + detail : ''}`);
    console.error(`  ✗ FAIL ${name}${detail ? ' :: ' + detail : ''}`);
  }
}
function read(rel) {
  const abs = path.isAbsolute(rel) ? rel : path.join(ROOT, rel);
  return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
}
function checkPortFree(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.listen(port, '127.0.0.1', () => srv.close(() => resolve(true)));
  });
}
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const arr = (v) => (Array.isArray(v) ? v : []);
const D = (r) => (r && r.body && r.body.data !== undefined ? r.body.data : undefined);
const clip = (v, n = 320) => {
  let s;
  try { s = typeof v === 'string' ? v : JSON.stringify(v); } catch { s = String(v); }
  s = String(s === undefined ? 'undefined' : s);
  return s.length > n ? s.slice(0, n) + '…' : s;
};
const asrt = (name, cond, evidence) => ({ name, ok: !!cond, evidence });

async function req(method, urlPath, body, timeoutMs = 15000) {
  const url = `${LIVE_BASE}${urlPath}`;
  const headers = { accept: 'application/json,text/html;q=0.9,*/*;q=0.8' };
  if (TOKEN) headers.authorization = `Bearer ${TOKEN}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  try {
    const r = await fetch(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* non-JSON (HTML route) */ }
    return { url, status: r.status, ok: r.ok, headers: r.headers, body: json, text: text.slice(0, 4000) };
  } catch (e) {
    return { url, status: 0, ok: false, body: null, text: '', error: String((e && (e.cause && e.cause.code || e.message)) || e) };
  }
}
const get = (p, timeoutMs) => req('GET', p, undefined, timeoutMs);

const EXPECTED_LIVE_IDS = [
  'health', 'obs_healthz', 'obs_readyz', 'obs_metrics',
  'categories_health', 'pending_count', 'media_unused',
  'original_npcs', 'original_maps', 'relation_graph', 'audit_timeline',
  'project_ops_compare', 'map_thumb_data', 'player_catalog', 'search',
  'route_player', 'route_search', 'route_original_npcs', 'route_original_maps',
  'navigation_fixed9', 'pending_badge', 'shortcut_overlay',
];
const REQUIRED_ACCEPTANCE = ['A124', 'A125', 'A126', 'A127', 'A128', 'A143'];
const FIXED_9 = ['overview', 'items', 'monsters', 'sets', 'maps', 'quests', 'npcs', 'shops', 'media'];
const FIXED_9_LABELS = ['总览', '道具', '怪物', '套装', '地图', '任务', 'NPC', '商店', '素材'];

async function main() {
  console.log(`=== c_integration_recheck.test.mjs（CQ / AB-PLAN-111 / AB-REQ-115 / A217；端口 ${PORT}；ASSETBOARD_URL=${LIVE_BASE}）===`);

  // ── [0] 端口预留与只读声明 ──
  ok(`端口 ${PORT} 空闲且与其它会话不冲突`, await checkPortFree(PORT));
  const selfSrc = read('asset-board/tests/c_integration_recheck.test.mjs') || '';
  const bannedTokens = ['append' + 'FileSync', 'createWrite' + 'Stream', 'unlink' + 'Sync', 'rm' + 'Sync', 'rename' + 'Sync'];
  const writeCalls = [...selfSrc.matchAll(new RegExp('write' + 'FileSync\\(([^)]*)', 'g'))].map((m) => m[1]);
  ok('脚本本身不写 C 独占文件 / run_all.mjs（只读源码与 GET 探测；仅允许 CQ_EVIDENCE_OUT 证据另存）',
    writeCalls.every((a) => a.includes('process.env.CQ_EVIDENCE_OUT'))
    && bannedTokens.every((b) => !selfSrc.includes(b)));

  // ── [1] 交付文档与机器可核对附录 ──
  const report = read(REPORT);
  const handoff = read(HANDOFF);
  ok('[1] 复验剧本报告已落盘', !!report);
  ok('[1] 交接文档 docs/交接-P2-CQ到C.md 已落盘', !!handoff);
  if (!report || !handoff) {
    console.error(`=== 通过 ${pass} / 失败 ${fail} / 跳过 ${skip} ===`);
    process.exit(1);
  }
  const mm = report.match(/<!-- cq:data:start -->\s*```json\s*([\s\S]*?)\s*```\s*<!-- cq:data:end -->/);
  ok('[1] 报告含 cq:data:start/end 机器可核对 JSON 附录', !!mm, '缺少 cq:data 块');
  let data = null;
  if (mm) {
    try { data = JSON.parse(mm[1]); } catch (e) { console.error('  附录 JSON 解析失败:', e.message); }
  }
  ok('[1] 附录 JSON 合法', !!data);
  if (data) {
    ok('[1] 附录元信息含 AB-PLAN-111 / AB-REQ-115 / A217 / CJ-P0-68',
      data.plan === 'AB-PLAN-111' && data.requirement === 'AB-REQ-115' && data.acceptance === 'A217' && String(data.bug || '').includes('CJ-P0-68'));
    ok('[1] 附录声明端口 5205 与 ASSETBOARD_URL 环境变量',
      data.port === PORT && arr(data.env).includes('ASSETBOARD_URL'));
    ok('[1] 附录声明未就绪标记 SKIP=live_service_unready 且不写成通过',
      data.skip_marker === SKIP_MARK && /不(得|能|允许|写成)[^。\n]{0,12}(通过|PASS)/.test(report));
    const items = arr(data.items);
    const byId = new Map(items.map((x) => [x.id, x]));
    ok('[1] 矩阵覆盖全部 22 个活服务/前端项（零遗漏）',
      EXPECTED_LIVE_IDS.every((id) => byId.has(id)) && items.length === byId.size,
      `缺失=${EXPECTED_LIVE_IDS.filter((id) => !byId.has(id)).join(',')} len=${items.length} unique=${byId.size}`);
    const badField = [];
    for (const it of items) {
      for (const k of ['id', 'kind', 'method', 'path', 'assertions', 'fail_judge', 'owner', 'acceptance', 'command']) {
        if (!it[k] || (Array.isArray(it[k]) && !it[k].length)) badField.push(`${it.id}.${k}`);
      }
      if (!Array.isArray(it.assertions) || it.assertions.length < 2) badField.push(`${it.id}.assertions(<2)`);
      if (!Array.isArray(it.acceptance) || !it.acceptance.length) badField.push(`${it.id}.acceptance`);
    }
    ok('[1] 矩阵每项字段齐全（真实断言 >=2 条、失败判定、责任会话、验收映射、命令）', badField.length === 0, badField.slice(0, 12).join(','));
    const accUnion = new Set(items.flatMap((it) => arr(it.acceptance)));
    ok('[1] 矩阵验收映射覆盖 A124–A128 / A143',
      REQUIRED_ACCEPTANCE.every((k) => accUnion.has(k)),
      `缺失=${REQUIRED_ACCEPTANCE.filter((k) => !accUnion.has(k)).join(',')}`);
    ok('[1] 正文表格逐项列出 22 项（| <id> | 行）',
      EXPECTED_LIVE_IDS.every((id) => report.split('\n').some((l) => l.trim().startsWith(`| \`${id}\``) || l.trim().startsWith(`| ${id} |`))));
    ok('[1] 报告同时写明 /obs 旧路径与 /api/observability 权威挂载口径（CK C5）',
      /\/obs\//.test(report) && /\/api\/observability\//.test(report) && /C5/.test(report));
    const aligns = arr(data.alignment_checks);
    const a303 = aligns.find((x) => x.id === 'ALIGN-303');
    const a121 = aligns.find((x) => x.id === 'ALIGN-121');
    ok('[1] 单列 run_all.mjs:303 断言对齐核对项（>=200 -> >=180）',
      !!a303 && a303.file === 'asset-board/tests/run_all.mjs' && a303.line === 303 && />= 200/.test(a303.current) && />= 180/.test(a303.target));
    ok('[1] 单列 run_all.mjs:121 断言对齐核对项（195 -> 194）',
      !!a121 && a121.file === 'asset-board/tests/run_all.mjs' && a121.line === 121 && /195/.test(a121.current) && /194/.test(a121.target));
    ok('[1] 两份核对项均含责任会话与未勾选复选框（供 C/BH 处理后勾选）',
      [a303, a121].every((x) => x && x.owner && /C\/BH/.test(x.owner) && x.checkbox === '- [ ]')
      && /- \[ \].*run_all\.mjs:303/.test(report) && /- \[ \].*run_all\.mjs:121/.test(report));
    ok('[1] 报告含 A174 / A182 回填路径与责任会话归因',
      /A174/.test(report) && /A182/.test(report) && /回填/.test(report) && /归因|责任会话/.test(report));
    ok('[1] 报告声明 C 独占红线与未重启 5280',
      /不改 C 独占/.test(report) && /未重启 5280/.test(report));
  }
  ok('[1] 交接文档含 AB-PLAN-111 / AB-REQ-115 / A217 / CJ-P0-68 / A174 / A182 / SKIP 标记',
    /AB-PLAN-111/.test(handoff) && /AB-REQ-115/.test(handoff) && /A217/.test(handoff)
    && /CJ-P0-68|bug_fd36d9b0/.test(handoff) && /A174/.test(handoff) && /A182/.test(handoff) && handoff.includes(SKIP_MARK));
  ok('[1] 交接文档写明不改 C 独占 5 文件与不重启 5280',
    /index\.js/.test(handoff) && /router\.js/.test(handoff) && /navigation\.js/.test(handoff)
    && /App\.vue/.test(handoff) && /run_all\.mjs/.test(handoff) && /不重启 5280|未重启 5280/.test(handoff));

  // ── [2] 静态复跑 integration_acceptance.test.mjs 只读硬检查口径 ──
  console.log('\n[CQ-STATIC] integration_acceptance 只读硬检查口径');
  const navText = read('asset-board/web/src/navigation.js') || '';
  const fixedMatch = navText.match(/fixed:\s*\[([^\]]+)\]/);
  const fixedKeys = fixedMatch ? fixedMatch[1].split(',').map((s) => s.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean) : [];
  const labels = FIXED_9.map((k) => {
    const m = navText.match(new RegExp(`${k}:\\s*\\{[^}]*label:\\s*'([^']+)'`));
    return m ? m[1] : '';
  });
  ok('NAV_GROUPS.fixed 恰为 9 项且顺序/标签与约定一致（A128 9 固定一级不变）',
    JSON.stringify(fixedKeys) === JSON.stringify(FIXED_9) && JSON.stringify(labels) === JSON.stringify(FIXED_9_LABELS),
    JSON.stringify({ fixedKeys, labels }));
  ok('导航不出现「原版装备 / 原版怪物」一级入口',
    !/label:\s*'原版装备'/.test(navText) && !/label:\s*'原版怪物'/.test(navText));
  const dialogRows = ['asset-board/web/src/views/ItemList.vue', 'asset-board/web/src/views/MonsterList.vue', 'asset-board/web/src/views/MapList.vue'].map((rel) => {
    const t = read(rel) || '';
    return { rel, detailDialog: /<DetailDialog/.test(t), deepLink: /route\.query\.detailAsset/.test(t) && /router\.(replace|push)\(\{\s*path:\s*'[^']+'/.test(t) };
  });
  ok('道具/怪物/地图 3 个主列表接入 DetailDialog 且支持 ?detailAsset= 深链',
    dialogRows.every((r) => r.detailDialog && r.deepLink), JSON.stringify(dialogRows));
  ok('routeMap.js 存在', fs.existsSync(path.join(AB, 'web/src/lib/routeMap.js')));
  const componentFiles = [
    'web/src/components/PlayerPreview.vue', 'web/src/views/PlayerBoard.vue',
    'web/src/components/MapThumb.vue', 'web/src/views/OriginalNpcBoard.vue',
    'web/src/views/OriginalMapBoard.vue', 'web/src/views/SearchBoard.vue',
    'web/src/views/RelationBoard.vue', 'web/src/views/AuditTimeline.vue',
    'web/src/views/ProjectOps.vue', 'web/src/components/PendingBadge.vue', 'web/src/components/ShortcutOverlay.vue',
  ];
  const missingComp = componentFiles.filter((rel) => !fs.existsSync(path.join(AB, rel)));
  ok('前端 P2 组件/视图文件齐备（11 项）', missingComp.length === 0, missingComp.join(','));

  // ── [3] run_all.mjs 断言对齐核对项（单列，不伪造通过）──
  console.log('\n[CQ-ALIGN] run_all.mjs 断言对齐核对（供 C/BH 处理后勾选，不写成通过）');
  const runAllLines = (read('asset-board/tests/run_all.mjs') || '').split(/\r?\n/);
  const align303Aligned = /icons\.data\.total\s*>=\s*180/.test(runAllLines[302] || '') && !/icons\.data\.total\s*>=\s*200/.test(runAllLines[302] || '');
  const align121Aligned = /stats\.probEntries\s*===\s*194/.test(runAllLines[120] || '') && !/stats\.probEntries\s*===\s*195/.test(runAllLines[120] || '');
  console.log(`  ${align303Aligned ? 'PASS' : 'PENDING'} ALIGN-303 run_all.mjs:303 :: 目标 >=180；当前行=${clip(runAllLines[302], 180)} :: owner=C/BH`);
  console.log(`  ${align121Aligned ? 'PASS' : 'PENDING'} ALIGN-121 run_all.mjs:121 :: 目标 194；当前行=${clip(runAllLines[120], 180)} :: owner=C/BH`);
  ok('对齐核对项为实名静态核对（读取 run_all.mjs:303 与 :121 实际行，不臆造已对齐）',
    (runAllLines[302] || '').includes('icons.data.total') && (runAllLines[120] || '').includes('stats.probEntries'));
  ok('对齐状态如实记录（未对齐时报告/输出标 PENDING，不计为通过）',
    (align303Aligned && align121Aligned) || /PENDING|待 C\/BH 对齐|待对齐/.test(report));

  // ── [4] 活服务探测 ──
  console.log(`\n[CQ-LIVE] 活服务复验（ASSETBOARD_URL=${LIVE_BASE}，只读 GET）`);
  const probe = await get('/api/health', 3500);
  const unready = probe.status === 0;
  if (unready) {
    console.log(`  ${SKIP_MARK} :: /api/health 不可达（status=0, error=${probe.error || 'connect failed'}）`);
    for (const id of EXPECTED_LIVE_IDS) {
      skip += 1;
      skipItems.push({ id, reason: SKIP_MARK });
      console.log(`  SKIP ${id} :: ${SKIP_MARK}`);
    }
    liveEvidence.push({ probe: { url: probe.url, status: probe.status, error: probe.error || '' }, skipped: EXPECTED_LIVE_IDS.length, marker: SKIP_MARK });
    console.log(`  ⓘ 活服务未就绪，全部 ${EXPECTED_LIVE_IDS.length} 项活服务检查显式 SKIP（不计为通过）；本报告不宣称已上线。`);
  } else {
    // 支持以 CQ_EVIDENCE_OUT 把逐项证据写到临时/外部文件（默认不写盘）
    const liveItems = [];
    const projectRes = await get('/api/projects');
    const projects = arr(isObj(D(projectRes)) ? D(projectRes) : (projectRes.body && projectRes.body.data));
    const project = projects.find((p) => p.name === '我的传奇') || projects[0] || null;
    const pid = project && project.id ? String(project.id) : '';
    const q = (extra = '') => {
      const parts = [];
      if (pid) parts.push(`project=${encodeURIComponent(pid)}`);
      if (extra) parts.push(extra.replace(/^\?/, ''));
      return parts.length ? `?${parts.join('&')}` : '';
    };
    const qp = (p, extra = '') => {
      const s = q(extra);
      return s ? `${p}${p.includes('?') ? '&' : '?'}${s.slice(1)}` : p;
    };
    const runItem = async (id, title, acceptance, owner, fn) => {
      let res;
      try { res = await fn(); } catch (e) {
        res = { assertions: [asrt('运行异常', false, String((e && e.message) || e))], evidence: { error: String((e && e.message) || e) } };
      }
      const assertions = arr(res.assertions);
      const itemOk = assertions.length > 0 && assertions.every((a) => a.ok);
      const row = { id, title, acceptance, owner, verdict: itemOk ? 'PASS' : 'FAIL', assertions, evidence: res.evidence || {} };
      liveItems.push(row);
      liveEvidence.push(row);
      if (itemOk) {
        pass += 1;
        console.log(`  ✓ PASS ${id} [${acceptance}] ${title} :: ${clip(res.evidence || {}, 240)}`);
      } else {
        fail += 1;
        const bad = assertions.filter((a) => !a.ok).map((a) => `${a.name}(${clip(a.evidence, 160)})`).join('; ');
        failures.push(`${id} :: ${bad} :: owner=${owner} :: ${clip(res.evidence || {}, 240)}`);
        console.error(`  ✗ FAIL ${id} [${acceptance}] ${title} :: ${bad} :: owner=${owner}`);
      }
    };

    // 1) health
    await runItem('health', '/api/health 存活探针', 'A174', 'C/BH', async () => {
      const r = await get('/api/health');
      const d = D(r);
      return {
        assertions: [
          asrt('HTTP 200', r.status === 200, r.status),
          asrt('success=true', r.body && r.body.success === true, r.body && r.body.success),
          asrt('data.ok=true', isObj(d) && d.ok === true, d && d.ok),
          asrt('data.name=asset-board', isObj(d) && d.name === 'asset-board', d && d.name),
          asrt('data.token_required 为布尔', isObj(d) && typeof d.token_required === 'boolean', d && d.token_required),
        ],
        evidence: { status: r.status, name: d && d.name, ok: d && d.ok, token_required: d && d.token_required, time: d && d.time },
      };
    });

    // 2) observability canonical /api/observability/* + legacy /obs/* probe (CK C5)
    await runItem('obs_healthz', '/api/observability/healthz（权威挂载；旧 /obs/healthz 仅探针）', 'A217', 'C/BH + BR', async () => {
      const r = await get('/api/observability/healthz');
      const legacy = await get('/obs/healthz');
      const d = D(r);
      return {
        assertions: [
          asrt('权威路径 HTTP 200', r.status === 200, r.status),
          asrt('success=true', r.body && r.body.success === true, r.body && r.body.success),
          asrt('data.status=ok 且 service=asset-board', isObj(d) && d.status === 'ok' && d.service === 'asset-board', d && [d.status, d.service]),
          asrt('data.uptime_s 为数字', isObj(d) && typeof d.uptime_s === 'number', d && d.uptime_s),
          asrt('旧 /obs/healthz 不得以未鉴权 200 暴露（应 404 或 401）', !(legacy.status === 200 && legacy.body && legacy.body.success === true), `legacy_status=${legacy.status}`),
        ],
        evidence: { canonical_status: r.status, uptime_s: d && d.uptime_s, legacy_status: legacy.status },
      };
    });
    await runItem('obs_readyz', '/api/observability/readyz 就绪探针', 'A217', 'C/BH + BR', async () => {
      const r = await get('/api/observability/readyz');
      const d = D(r);
      const checks = arr(d && d.checks);
      return {
        assertions: [
          asrt('HTTP 200 且 success=true（未就绪 503 视为 FAIL）', r.status === 200 && r.body && r.body.success === true, `status=${r.status}`),
          asrt('data.ready=true 且 data.status=ready', isObj(d) && d.ready === true && d.status === 'ready', d && [d.ready, d.status]),
          asrt('checks 含 registry/projects 且均 ok', ['registry', 'projects'].every((n) => checks.some((c) => c.name === n && c.ok === true)), checks.map((c) => `${c.name}:${c.ok}`)),
          asrt('projects 数组非空且 db_ok 全 true', arr(d && d.projects).length > 0 && arr(d && d.projects).every((p) => p.db_ok === true), arr(d && d.projects).map((p) => `${p.id}:${p.db_ok}`)),
        ],
        evidence: { status: r.status, ready: d && d.ready, import_ready: d && d.import_ready, projects: arr(d && d.projects).length, warnings: arr(d && d.warnings).length },
      };
    });
    await runItem('obs_metrics', '/api/observability/metrics 只读指标', 'A217', 'C/BH + BR', async () => {
      const r = await get('/api/observability/metrics?top=5');
      const d = D(r);
      const totals = (d && d.totals) || {};
      return {
        assertions: [
          asrt('HTTP 200 且 success=true', r.status === 200 && r.body && r.body.success === true, r.status),
          asrt('data.readonly=true 且 schema_version 存在', isObj(d) && d.readonly === true && !!d.schema_version, isObj(d) && d.schema_version),
          asrt('totals.categories=33 且 totals.assets=6519', totals.categories === 33 && totals.assets === 6519, `categories=${totals.categories}, assets=${totals.assets}`),
          asrt('totals.readonly_blocked_categories=11', totals.readonly_blocked_categories === 11, totals.readonly_blocked_categories),
          asrt('publish_jobs / cache / slow_requests 结构存在', isObj(d && d.publish_jobs) && isObj(d && d.cache) && isObj(d && d.slow_requests), ''),
          asrt('slow_requests.top_n=5 且 registry.ok=true', isObj(d && d.slow_requests) && d.slow_requests.top_n === 5 && isObj(d && d.registry) && d.registry.ok === true, isObj(d && d.slow_requests) && d.slow_requests.top_n),
        ],
        evidence: { status: r.status, totals, schema_version: d && d.schema_version, slow_top_n: d && d.slow_requests && d.slow_requests.top_n },
      };
    });

    // 3) categories health (A143)
    await runItem('categories_health', '/api/categories/health 分类元数据健康度', 'A143', 'C/BH（M05 已挂载源码态；S 实现）', async () => {
      const r = await get(qp('/api/categories/health'));
      const d = D(r);
      const cats = arr(d && d.categories);
      const ro = (d && d.readonly_summary) || {};
      return {
        assertions: [
          asrt('HTTP 200 且 success=true（不得被 /:key 吞并为 404/单分类对象）', r.status === 200 && r.body && r.body.success === true, `status=${r.status} keys=${isObj(d) ? Object.keys(d).slice(0, 4).join(',') : ''}`),
          asrt('total_categories=33 且 categories.length=33', d && d.total_categories === 33 && cats.length === 33, `total=${d && d.total_categories} len=${cats.length}`),
          asrt('total_assets=6519', d && d.total_assets === 6519, d && d.total_assets),
          asrt('readonly_summary.total=11 且含 original_npc/original_map/monster', ro.total === 11 && Array.isArray(ro.keys) && ['original_npc', 'original_map', 'monster'].every((k) => ro.keys.includes(k)), `total=${ro.total}`),
          asrt('每分类含 key/asset_count/editor_mapped/read_only/unmapped_field_count', cats.length === 33 && cats.every((c) => c.key && Number.isFinite(c.asset_count) && typeof c.editor_mapped === 'boolean' && typeof c.read_only === 'boolean' && Number.isFinite(c.unmapped_field_count)), ''),
          asrt('coverage/generic_group_categories/field_gaps 结构存在', isObj(d && d.coverage) && Array.isArray(d.generic_group_categories) && Array.isArray(d.field_gaps), ''),
        ],
        evidence: { status: r.status, total_categories: d && d.total_categories, total_assets: d && d.total_assets, readonly_total: ro.total, generic_groups: arr(d && d.generic_group_categories).length, field_gaps: arr(d && d.field_gaps).length },
      };
    });

    // 4) pending-count
    await runItem('pending_count', '/api/publish/pending-count 待发布徽标计数', 'A217 / A158', 'C/BH + AH', async () => {
      const r = await get(qp('/api/publish/pending-count'));
      const d = D(r);
      const r2 = await get(qp('/api/publish/pending-count', 'exact=1'));
      const d2 = D(r2);
      return {
        assertions: [
          asrt('HTTP 200 且 success=true（异常也必须 200+0）', r.status === 200 && r.body && r.body.success === true, r.status),
          asrt('draft_count/pending_count 为非负数字且相等（非 exact）', isObj(d) && Number.isFinite(d.draft_count) && Number.isFinite(d.pending_count) && d.draft_count === d.pending_count, d && [d.draft_count, d.pending_count]),
          asrt('checked_at 为 ISO 字符串且 degraded 不为 true', isObj(d) && typeof d.checked_at === 'string' && !Number.isNaN(Date.parse(d.checked_at)) && d.degraded !== true, d && d.degraded),
          asrt('exact=1 返回 exact=true 且含 diff_files/diff_changes/blocked_count', r2.status === 200 && isObj(d2) && d2.exact === true && Number.isFinite(d2.diff_files) && Number.isFinite(d2.diff_changes) && Number.isFinite(d2.blocked_count), d2 && { exact: d2.exact, diff_files: d2.diff_files, blocked: d2.blocked_count }),
        ],
        evidence: { status: r.status, draft_count: d && d.draft_count, pending_count: d && d.pending_count, degraded: d && d.degraded, exact_status: r2.status, exact_blocked: d2 && d2.blocked_count },
      };
    });

    // 5) media-refs unused
    await runItem('media_unused', '/api/media-refs/media/unused 未引用素材只读分析', 'A170 / A217', 'C/BH + AT', async () => {
      const r = await get(qp('/api/media-refs/media/unused', 'limit=5&page=1'));
      const d = D(r);
      const rClamp = await get(qp('/api/media-refs/media/unused', 'limit=9999&page=0'));
      const dc = D(rClamp);
      return {
        assertions: [
          asrt('HTTP 200 且 success=true（未挂载为 404）', r.status === 200 && r.body && r.body.success === true, r.status),
          asrt('items 数组 / total>=0 / page=1 / limit=5 / has_more 布尔', isObj(d) && Array.isArray(d.items) && Number.isFinite(d.total) && d.page === 1 && d.limit === 5 && typeof d.has_more === 'boolean', d && { total: d.total, page: d.page, limit: d.limit }),
          asrt('groups 数组 / reason_text 对象 / relation_edges 与 media_total 为数字且 media_total>0', isObj(d) && Array.isArray(d.groups) && isObj(d.reason_text) && Number.isFinite(d.relation_edges) && Number.isFinite(d.media_total) && d.media_total > 0, d && { media_total: d.media_total, relation_edges: d.relation_edges }),
          asrt('分页口径 clamp：limit=9999 -> 500，page=0 -> 1', isObj(dc) && dc.limit === 500 && dc.page === 1, dc && { limit: dc.limit, page: dc.page }),
        ],
        evidence: { status: r.status, total: d && d.total, media_total: d && d.media_total, relation_edges: d && d.relation_edges, clamp_limit: dc && dc.limit },
      };
    });

    // 6) original npcs (A126)
    await runItem('original_npcs', '/api/domain/original-npcs 原版 NPC 只读浏览（含详情页链）', 'A126', 'C/BH（挂载顺序 C1）+ E', async () => {
      const r = await get(qp('/api/domain/original-npcs', 'limit=5'));
      const d = D(r);
      const items = arr(d && d.items);
      const first = items[0];
      let detail = null;
      let dr = { status: 0 };
      if (first && first.biz_key) {
        dr = await get(qp(`/api/domain/original-npcs/${encodeURIComponent(first.biz_key)}`));
        detail = D(dr);
      }
      return {
        assertions: [
          asrt('HTTP 200 且 success=true（p2Original 先于 domain 挂载，非弱口径）', r.status === 200 && r.body && r.body.success === true, r.status),
          asrt('total=170', isObj(d) && d.total === 170, d && d.total),
          asrt('facets.dialog_pages=1006 且 meta.read_only=true', isObj(d) && isObj(d.facets) && d.facets.dialog_pages === 1006 && isObj(d.meta) && d.meta.read_only === true, d && { dialog_pages: d.facets && d.facets.dialog_pages, read_only: d.meta && d.meta.read_only }),
          asrt('items 非空且卡片含 badges/tags(original_npc,readonly)/image', items.length > 0 && items.every((x) => Array.isArray(x.badges) && Array.isArray(x.tags) && x.tags.includes('readonly') && isObj(x.image)), items[0] && { biz_key: items[0].biz_key, tags: items[0].tags }),
          asrt('详情返回 pages/shops/region 数组或对象结构', dr.status === 200 && isObj(detail) && Array.isArray(detail.pages) && Array.isArray(detail.shops) && isObj(detail.card), `status=${dr.status} pages=${arr(detail && detail.pages).length} shops=${arr(detail && detail.shops).length}`),
        ],
        evidence: { status: r.status, total: d && d.total, dialog_pages: d && d.facets && d.facets.dialog_pages, first: first && first.biz_key, detail_status: dr.status, pages: arr(detail && detail.pages).length, shops: arr(detail && detail.shops).length },
      };
    });

    // 7) original maps (A127)
    await runItem('original_maps', '/api/domain/original-maps 原版地图/区域/连接/安全区只读', 'A127', 'C/BH（挂载顺序 C1）+ E', async () => {
      const r = await get(qp('/api/domain/original-maps', 'limit=5'));
      const d = D(r);
      const items = arr(d && d.items);
      const first = items[0];
      let detail = null;
      let dr = { status: 0 };
      if (first && first.biz_key) {
        dr = await get(qp(`/api/domain/original-maps/${encodeURIComponent(first.biz_key)}`));
        detail = D(dr);
      }
      const f = (d && d.facets) || {};
      return {
        assertions: [
          asrt('HTTP 200 且 success=true', r.status === 200 && r.body && r.body.success === true, r.status),
          asrt('total=289 且 facets.regions=2131', d && d.total === 289 && f.regions === 2131, `total=${d && d.total} regions=${f.regions}`),
          asrt('facets.map_links=729 且 facets.safe_zones=13', f.map_links === 729 && f.safe_zones === 13, `links=${f.map_links} safe=${f.safe_zones}`),
          asrt('meta.read_only=true 且 items 非空', isObj(d && d.meta) && d.meta.read_only === true && items.length > 0, items.length),
          asrt('详情返回 regions/exits/incoming/safe_zones 数组且出入口含双向存在标记', dr.status === 200 && isObj(detail) && Array.isArray(detail.regions) && Array.isArray(detail.exits) && Array.isArray(detail.incoming) && Array.isArray(detail.safe_zones), `status=${dr.status} exits=${arr(detail && detail.exits).length} incoming=${arr(detail && detail.incoming).length}`),
        ],
        evidence: { status: r.status, total: d && d.total, regions: f.regions, map_links: f.map_links, safe_zones: f.safe_zones, first: first && first.biz_key, detail_status: dr.status },
      };
    });

    // 8) relation graph
    await runItem('relation_graph', '/api/relation-graph 全局引用拓扑（只读）', 'A217', 'C/BH + (N05 模块)', async () => {
      const r = await get(qp('/api/relation-graph', 'limit=10'));
      const d = D(r);
      const stats = (d && d.stats) || {};
      return {
        assertions: [
          asrt('HTTP 200 且 success=true', r.status === 200 && r.body && r.body.success === true, r.status),
          asrt('data.read_only=true 且 source=asset_relation+asset', d && d.read_only === true && d.source === 'asset_relation+asset', d && [d.read_only, d.source]),
          asrt('stats.asset_total=6519 且 edge_total/nodes/edges 为数组/数字', stats.asset_total === 6519 && Number.isFinite(stats.edge_total) && Array.isArray(d.nodes) && Array.isArray(d.edges), { asset_total: stats.asset_total, edge_total: stats.edge_total }),
          asrt('stats.categories 数组非空 且 query 对象存在', Array.isArray(stats.categories) && stats.categories.length > 0 && isObj(d.query), arr(stats.categories).length),
          asrt('limit 超界分页口径生效（limit=10 返回 nodes_returned<=10）', Number.isFinite(stats.nodes_returned) && stats.nodes_returned <= 10, stats.nodes_returned),
        ],
        evidence: { status: r.status, asset_total: stats.asset_total, edge_total: stats.edge_total, nodes_returned: stats.nodes_returned, edges_returned: stats.edges_returned },
      };
    });

    // 9) audit timeline
    await runItem('audit_timeline', '/api/audit-analytics/timeline 审计时间线（只读分页）', 'A217', 'C/BH + (N04 模块)', async () => {
      const r = await get(qp('/api/audit-analytics/timeline', 'limit=5&page=1'));
      const d = D(r);
      const rClamp = await get(qp('/api/audit-analytics/timeline', 'limit=9999'));
      const dc = D(rClamp);
      return {
        assertions: [
          asrt('HTTP 200 且 success=true', r.status === 200 && r.body && r.body.success === true, r.status),
          asrt('read_only=true / source=change_log / paginated=true', d && d.read_only === true && d.source === 'change_log' && d.paginated === true, d && [d.read_only, d.source, d.paginated]),
          asrt('items 数组 / total 数字 / page=1 / limit=5 / has_more 布尔', d && Array.isArray(d.items) && Number.isFinite(d.total) && d.page === 1 && d.limit === 5 && typeof d.has_more === 'boolean', d && { total: d.total, page: d.page, limit: d.limit }),
          asrt('fields 数组 且 filters 对象存在', d && Array.isArray(d.fields) && isObj(d.filters), d && arr(d.fields).length),
          asrt('limit 上限口径 clamp：limit=9999 -> 500', dc && dc.limit === 500, dc && dc.limit),
        ],
        evidence: { status: r.status, total: d && d.total, items: d && arr(d.items).length, fields: d && arr(d.fields).length, clamp_limit: dc && dc.limit },
      };
    });

    // 10) project-ops status + compare
    await runItem('project_ops_compare', '/api/project-ops/status|compare 多项目只读比对', 'A217', 'C/BH + (N06 模块)', async () => {
      const sr = await get('/api/project-ops/status');
      const sd = D(sr);
      const list = arr(sd && sd.projects);
      const usable = list.filter((p) => p.db_ok === true);
      const two = usable.length >= 2 ? [usable[0], usable[1]] : null;
      let cr;
      let mode;
      if (two) {
        cr = await get(`/api/project-ops/compare?from=${encodeURIComponent(two[0].id)}&to=${encodeURIComponent(two[1].id)}`);
        mode = 'two-projects';
      } else if (usable.length === 1) {
        // 仅 1 个项目时不能完成真实双项目比对：验证路由已挂载且参数守卫生效（400 from/to），成功形状转 SKIP 证据
        cr = await get(`/api/project-ops/compare?from=${encodeURIComponent(usable[0].id)}&to=${encodeURIComponent(usable[0].id)}`);
        mode = 'single-project-guard';
        skip += 1;
        skipItems.push({ id: 'compare_two_project_shape', reason: 'SKIP=compare_requires_two_projects' });
        console.log(`  ⓘ SKIP project_ops_compare.success_shape :: SKIP=compare_requires_two_projects（仅 ${usable.length} 个可用项目，不计为通过）`);
      } else {
        cr = { status: 0, body: null };
        mode = 'no-usable-project';
      }
      const cd = D(cr);
      const assertions = [
        asrt('status HTTP 200/success 且 projects 数组含 id/name/db_ok/asset_count/category_count', sr.status === 200 && sr.body && sr.body.success === true && list.length > 0 && list.every((p) => p.id && typeof p.db_ok === 'boolean' && Number.isFinite(p.asset_count) && Number.isFinite(p.category_count)), `status=${sr.status} projects=${list.length}`),
      ];
      if (mode === 'two-projects') {
        assertions.push(
          asrt('compare HTTP 200/success 且 from.id/to.id 与入参一致', cr.status === 200 && cr.body && cr.body.success === true && cd && cd.from && cd.to && cd.from.id === two[0].id && cd.to.id === two[1].id, cr.status),
          asrt('categories 数组 且 summary 含 categories_compared/only_from_total/only_to_total/changed_total', cd && Array.isArray(cd.categories) && isObj(cd.summary) && Number.isFinite(cd.summary.categories_compared) && Number.isFinite(cd.summary.only_from_total) && Number.isFinite(cd.summary.changed_total), cd && cd.summary),
        );
      } else if (mode === 'single-project-guard') {
        assertions.push(
          asrt('compare 路由已挂载且同项目 400 守卫来自 /compare（非 404/未挂载）', cr.status === 400 && cr.body && cr.body.success === false && arr(cr.body.errors).some((e) => e.field === 'from/to'), `status=${cr.status}`),
        );
      } else {
        assertions.push(asrt('至少 1 个可用项目', false, `usable=${usable.length}`));
      }
      return {
        assertions,
        evidence: { mode, status_http: sr.status, projects: list.length, usable: usable.length, compare_http: cr.status, summary: cd && cd.summary ? cd.summary : undefined },
      };
    });

    // 11) map thumb-data (A125)
    await runItem('map_thumb_data', '/api/domain/maps/:id/thumb-data 地图真缩略图瓦片数据', 'A125', 'C/BH + D/BW', async () => {
      const r = await get(qp('/api/domain/maps/bicheng_town/thumb-data'));
      const d = D(r);
      return {
        assertions: [
          asrt('HTTP 200 且 success=true', r.status === 200 && r.body && r.body.success === true, `status=${r.status}`),
          asrt('data.missing=false 且 source_hash 为 64 位 sha256', isObj(d) && d.missing === false && /^[0-9a-f]{64}$/.test(String(d && d.source_hash)), d && { missing: d.missing, source_hash: d.source_hash && String(d.source_hash).slice(0, 12) }),
          asrt('width/height/grid_w/grid_h/tile_w/tile_h 均 > 0', isObj(d) && ['width', 'height', 'grid_w', 'grid_h', 'tile_w', 'tile_h'].every((k) => Number(d[k]) > 0), d && { grid_w: d.grid_w, grid_h: d.grid_h, tile_w: d.tile_w, tile_h: d.tile_h }),
          asrt('cells 数组非空且每项含 x/y/atlas/sx/sy/sw/sh', isObj(d) && Array.isArray(d.cells) && d.cells.length > 0 && d.cells.every((c) => Number.isFinite(c.x) && Number.isFinite(c.y) && typeof c.atlas === 'string' && Number.isFinite(c.sx) && Number.isFinite(c.sy) && Number.isFinite(c.sw) && Number.isFinite(c.sh)), d && arr(d.cells).length),
          asrt('atlas_urls 数组非空 且 total_cells>=cells.length 且 fallback_url 为字符串', isObj(d) && Array.isArray(d.atlas_urls) && d.atlas_urls.length > 0 && Number(d.total_cells) >= arr(d.cells).length && typeof d.fallback_url === 'string', d && { atlas_urls: arr(d.atlas_urls).length, total_cells: d.total_cells }),
        ],
        evidence: { status: r.status, missing: d && d.missing, grid_w: d && d.grid_w, grid_h: d && d.grid_h, cells: d && arr(d.cells).length, total_cells: d && d.total_cells, hash: d && d.source_hash && String(d.source_hash).slice(0, 12) },
      };
    });

    // 12) player catalog (A124)
    await runItem('player_catalog', '/api/player/catalog|check 角色外观只读目录', 'A124', 'C/BH + BV', async () => {
      const r = await get(qp('/api/player/catalog'));
      const d = D(r);
      const classes = arr(d && d.classes);
      const cr = await get(qp('/api/player/check', 'class=warrior'));
      const cd = D(cr);
      const layerNames = classes.flatMap((c) => arr(c.layers).map((l) => l.layer));
      return {
        assertions: [
          asrt('HTTP 200 且 success=true', r.status === 200 && r.body && r.body.success === true, r.status),
          asrt('classes 覆盖 3 职业 warrior/mage/taoist 且各含 4 层', classes.length === 3 && ['warrior', 'mage', 'taoist'].every((k) => classes.some((c) => c.class === k)) && classes.every((c) => arr(c.layers).length === 4), { classes: classes.map((c) => c.class), layers: layerNames.slice(0, 8) }),
          asrt('层名为 body/cloth/helmet/weapon 且每层 shapes 含 actions(9 动作 × 8 方向)', ['body', 'cloth', 'helmet', 'weapon'].every((n) => layerNames.includes(n)) && classes.every((c) => arr(c.layers).every((l) => arr(l.shapes).length > 0 && arr(l.shapes).every((s) => arr(s.actions).length > 0 && arr(s.actions).every((a) => arr(a.dirs).length === 8)))), ''),
          asrt('summary 含 total_frames/missing_frames/missing_actions/missing_dirs/offset_source 且 spec_file 指向 spec.json', isObj(d && d.summary) && Number.isFinite(d.summary.total_frames) && d.summary.total_frames > 0 && typeof d.summary.offset_source === 'string' && /spec\.json$/.test(String(d.spec_file || '')), d && d.summary),
          asrt('check 返回 approximate=true 且 note 含未做实机核验（A124 常驻近似声明）', cr.status === 200 && isObj(cd) && cd.approximate === true && /未做实机|近似/.test(String(cd.note || '')) && isObj(cd.summary), cd && cd.note),
        ],
        evidence: { status: r.status, classes: classes.length, total_frames: d && d.summary && d.summary.total_frames, missing_frames: d && d.summary && d.summary.missing_frames, check_approximate: cd && cd.approximate, note: cd && cd.note },
      };
    });

    // 13) search (A128)
    await runItem('search', '/api/search?q>=2 全局搜索 + q<2 守卫', 'A128', 'C/BH + BK/F', async () => {
      const r = await get(qp('/api/search', 'q=%E5%8A%9B%E9%87%8F&limit=5'));
      const d = D(r);
      const items = arr(d && d.items);
      const rShort = await get(qp('/api/search', 'q=%E5%8A%9B'));
      return {
        assertions: [
          asrt('HTTP 200 且 success=true', r.status === 200 && r.body && r.body.success === true, r.status),
          asrt('total>=1 且 items 非空（q=力量, limit=5, items<=5）', isObj(d) && d.total >= 1 && items.length > 0 && items.length <= 5, d && { total: d.total, items: items.length }),
          asrt('结果含 uid/kind/title/asset_id/category/snippet 字段', items.length > 0 && items.every((x) => x.uid && x.kind && x.title && x.asset_id && x.category && typeof x.snippet === 'string'), items[0] && { uid: items[0].uid, category: items[0].category }),
          asrt('q 仅 1 个字符返回 400（禁止全表扫描）', rShort.status === 400 && rShort.body && rShort.body.success === false, rShort.status),
        ],
        evidence: { status: r.status, total: d && d.total, items: items.length, first: items[0] && items[0].category, short_status: rShort.status },
      };
    });

    // 14-17) frontend routes
    const routerSrc = read('asset-board/web/src/router.js') || '';
    const appSrc = read('asset-board/web/src/App.vue') || '';
    const hasRoute = (p) => new RegExp(`path:\\s*['"]${p.replace(/\//g, '\\/')}['"]`).test(routerSrc);
    const routeItem = async (id, routePath, title, acceptance, extra) => {
      await runItem(id, title, acceptance, 'C/BH', async () => {
        const r = await get(routePath);
        const ct = String(r.headers && r.headers.get ? r.headers.get('content-type') : '');
        const assertions = [
          asrt('路由静态注册于 router.js', hasRoute(routePath), `router=${hasRoute(routePath)}`),
          asrt(`GET ${routePath} 返回 200 HTML（SPA 入口）`, r.status === 200 && /text\/html/.test(ct), `status=${r.status} ct=${ct}`),
        ];
        if (extra) extra(assertions, routerSrc, appSrc);
        return { assertions, evidence: { status: r.status, contentType: ct, routerStatic: hasRoute(routePath) } };
      });
    };
    await routeItem('route_player', '/player', '前端 /player 角色模型页', 'A124', (a) => {
      a.push(asrt('PlayerBoard.vue 与 PlayerPreview.vue 存在', fs.existsSync(path.join(AB, 'web/src/views/PlayerBoard.vue')) && fs.existsSync(path.join(AB, 'web/src/components/PlayerPreview.vue'))));
    });
    await runItem('route_search', '前端 /search 全局搜索页（静态路由优先）', 'A128', 'C/BH + F', async () => {
      const r = await get('/search');
      const ct = String(r.headers && r.headers.get ? r.headers.get('content-type') : '');
      const staticRoute = hasRoute('/search');
      const fallback = /router\.addRoute\(\{\s*path:\s*'\/search'/.test(appSrc);
      return {
        assertions: [
          asrt('router.js 静态 /search 路由（或 App.vue 动态回退存在）', staticRoute || fallback, `static=${staticRoute} fallback=${fallback}`),
          asrt('GET /search 返回 200 HTML（SPA 入口）', r.status === 200 && /text\/html/.test(ct), `status=${r.status} ct=${ct}`),
          asrt('SearchBoard.vue 存在', fs.existsSync(path.join(AB, 'web/src/views/SearchBoard.vue'))),
        ],
        evidence: { status: r.status, contentType: ct, routerStatic: staticRoute, appFallback: fallback },
      };
    });
    await routeItem('route_original_npcs', '/original-npcs', '前端 /original-npcs 原版 NPC 只读页', 'A126', (a) => {
      a.push(asrt('OriginalNpcBoard.vue 存在', fs.existsSync(path.join(AB, 'web/src/views/OriginalNpcBoard.vue'))));
    });
    await routeItem('route_original_maps', '/original-maps', '前端 /original-maps 原版地图只读页', 'A127', (a) => {
      a.push(asrt('OriginalMapBoard.vue 存在', fs.existsSync(path.join(AB, 'web/src/views/OriginalMapBoard.vue'))));
    });

    // 18) navigation fixed9 (+ P2 entries)
    await runItem('navigation_fixed9', '导航 9 固定一级不变 + P2 入口在 ALL_NAV_ITEMS', 'A128', 'C/BH', async () => {
      const nav = read('asset-board/web/src/navigation.js') || '';
      const fm = nav.match(/fixed:\s*\[([^\]]+)\]/);
      const fk = fm ? fm[1].split(',').map((s) => s.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean) : [];
      const lb = FIXED_9.map((k) => {
        const m = nav.match(new RegExp(`${k}:\\s*\\{[^}]*label:\\s*'([^']+)'`));
        return m ? m[1] : '';
      });
      const itemPaths = ['/player', '/original-npcs', '/original-maps', '/relations', '/system/audit-timeline', '/system/project-ops'];
      const navPaths = itemPaths.filter((p) => nav.includes(`path: '${p}'`) || nav.includes(`path: "${p}"`));
      return {
        assertions: [
          asrt('NAV_GROUPS.fixed 恰为 9 项且顺序/标签一致', JSON.stringify(fk) === JSON.stringify(FIXED_9) && JSON.stringify(lb) === JSON.stringify(FIXED_9_LABELS), { fk, lb }),
          asrt('不出现「原版装备 / 原版怪物」一级入口', !/label:\s*'原版装备'/.test(nav) && !/label:\s*'原版怪物'/.test(nav)),
          asrt('P2 新入口已登记到 ALL_NAV_ITEMS（/player、/original-npcs、/original-maps 至少 3 项）', ['/player', '/original-npcs', '/original-maps'].every((p) => navPaths.includes(p)), navPaths),
        ],
        evidence: { fixed: fk.length, labels_ok: JSON.stringify(lb) === JSON.stringify(FIXED_9_LABELS), navPaths },
      };
    });

    // 19) PendingBadge
    await runItem('pending_badge', 'PendingBadge 挂载到 App.vue 发布入口（:project-id="projectId"）', 'A217 / A158', 'C/BH + AH', async () => {
      const app = read('asset-board/web/src/App.vue') || '';
      const hasImport = /import\s+PendingBadge\s+from/.test(app);
      const hasTag = /<PendingBadge\b/.test(app);
      const hasBind = /<PendingBadge[^>]*:project-id="projectId"/s.test(app);
      return {
        assertions: [
          asrt('App.vue import PendingBadge 且模板存在 <PendingBadge>', hasImport && hasTag, `import=${hasImport} tag=${hasTag}`),
          asrt('绑定 :project-id="projectId"（C8 实际变量，非 currentProjectId）', hasBind, ''),
          asrt('组件文件 PendingBadge.vue 存在', fs.existsSync(path.join(AB, 'web/src/components/PendingBadge.vue'))),
        ],
        evidence: { import: hasImport, tag: hasTag, bindProjectId: hasBind },
      };
    });

    // 20) ShortcutOverlay
    await runItem('shortcut_overlay', 'ShortcutOverlay 挂载到 App.vue（键盘快捷键浮层）', 'A217', 'C/BH + AJ', async () => {
      const app = read('asset-board/web/src/App.vue') || '';
      const hasImport = /import\s+ShortcutOverlay\s+from/.test(app);
      const hasTag = /<ShortcutOverlay\b/.test(app);
      return {
        assertions: [
          asrt('App.vue import ShortcutOverlay 且模板存在 <ShortcutOverlay>', hasImport && hasTag, `import=${hasImport} tag=${hasTag}`),
          asrt('存在 shortcutHelpOpen 状态与 dialogOpen 计算/绑定', /shortcutHelpOpen/.test(app) && /dialogOpen/.test(app), ''),
          asrt('组件文件 ShortcutOverlay.vue 存在', fs.existsSync(path.join(AB, 'web/src/components/ShortcutOverlay.vue'))),
        ],
        evidence: { import: hasImport, tag: hasTag, shortcutHelpOpen: /shortcutHelpOpen/.test(app), dialogOpen: /dialogOpen/.test(app) },
      };
    });

    // 汇总活服务证据；仅当显式设置 CQ_EVIDENCE_OUT 时写出证据 JSON（默认不写盘）
    if (process.env.CQ_EVIDENCE_OUT) {
      try {
        fs.writeFileSync(process.env.CQ_EVIDENCE_OUT, JSON.stringify({ base: LIVE_BASE, generated_at: new Date().toISOString(), project: project && { id: project.id, name: project.name }, items: liveEvidence }, null, 2));
        console.log(`  ⓘ 证据已写入 CQ_EVIDENCE_OUT=${process.env.CQ_EVIDENCE_OUT}`);
      } catch (e) { console.error(`  ⚠ 证据写出失败：${e.message}`); }
    }
  }

  // ── [5] 汇总 ──
  console.log(`\n=== c_integration_recheck.test.mjs 汇总：通过 ${pass} / 失败 ${fail} / 跳过 ${skip}${skip ? `（${SKIP_MARK} 或 compare 无第二项目）` : ''} ===`);
  if (skip) console.log(`  跳过明细：${clip(skipItems, 500)}`);
  if (failures.length) console.log(`  失败归因：\n${failures.map((f, i) => `  ${i + 1}. ${f}`).join('\n')}`);
  if (fail === 0 && skip > 0) console.log('  结论：静态与对齐核对通过；活服务项为 SKIP（未写成通过），待 C/BH 持锁重启 5280 后复跑。');
  process.exitCode = fail ? 1 : 0;
}

main().catch((e) => {
  console.error('[CQ] 复验脚本异常：', e);
  process.exitCode = 1;
});
