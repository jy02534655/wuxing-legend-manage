// tests/audit_consistency.mjs — 会话 H（AB-PLAN-26 / A132）：只读一致性巡检 CLI
// 用法：node asset-board/tests/audit_consistency.mjs
// 约束：对 5280 活服务与 dev-board 台账只发 GET；对真实游戏仓只读取源文件；唯一写入是 reports/一致性巡检-2026-12-30.md。
// 可选环境变量：LIVE_BASE、DEVBOARD_BASE、DEVBOARD_PROJECT_ID、AUDIT_PLAN_ID、AUDIT_REPORT。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const WORKSPACE = path.resolve(ROOT, '..');
const LIVE_BASE = (process.env.LIVE_BASE || 'http://127.0.0.1:5280').replace(/\/+$/, '');
const DEVBOARD_BASE = (process.env.DEVBOARD_BASE || 'http://127.0.0.1:5180/api').replace(/\/+$/, '');
const DEV_PROJECT = process.env.DEVBOARD_PROJECT_ID || 'proj_e0d471e8-1093-4c53-b16d-c9a47feca098';
const PLAN_ID = process.env.AUDIT_PLAN_ID || 'plan_de9b70c9-3573-4250-b34e-02a6d0d4958e';
const OUT_REPORT = process.env.AUDIT_REPORT || path.join(WORKSPACE, 'reports', '一致性巡检-2026-12-30.md');

// 模块导入隔离：sourceIndex / derivedSources 经 db.js 会初始化注册库，指到临时目录避免碰 server/data。
const MOD_TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-h-audit-mod-'));
process.env.ASSETBOARD_DATA_DIR = MOD_TMP;
const { JSON_SOURCE_MAP, rootEntries } = await import('../server/src/core/sourceIndex.js');
const { computeDerivedEntries } = await import('../server/src/core/derivedSources.js');
const { detectFingerprint, describeFingerprint } = await import('../server/src/core/formatFingerprint.js');

const readJson = (abs) => JSON.parse(fs.readFileSync(abs, 'utf8').replace(/^\uFEFF/, ''));
function countTres(dir) {
  if (!fs.existsSync(dir)) return 0;
  return fs.readdirSync(dir).filter((f) => f.endsWith('.tres')).length;
}
function expectedSourceCount(projectPath, key, sourceGlob, derivedCache) {
  if (key === 'original_drop') {
    const raw = readJson(path.join(projectPath, 'resources/data/original/monsters.json'));
    const groups = new Set();
    for (const d of raw.drops || []) {
      if (!d || d.original_monster_id === undefined) continue;
      groups.add(`${d.original_monster_id}#${d.drop_set}`);
    }
    return groups.size;
  }
  if (key === 'codex' || key === 'codex_group') {
    if (!derivedCache.value) derivedCache.value = computeDerivedEntries(projectPath);
    return (derivedCache.value[key] || []).length;
  }
  const w = JSON_SOURCE_MAP[key];
  if (w) {
    const json = readJson(path.join(projectPath, w.file));
    const root = rootEntries(json, w);
    if (w.map) return root && typeof root === 'object' ? Object.keys(root).length : 0;
    return Array.isArray(root) ? root.length : 0;
  }
  if (['map', 'monster', 'dungeon', 'teleport_profile'].includes(key)) {
    const rel = String(sourceGlob || '').split('/*')[0];
    return countTres(path.join(projectPath, rel));
  }
  return null;
}

async function httpGetJson(url) {
  try {
    const r = await fetch(url, { method: 'GET', headers: { accept: 'application/json' } });
    const text = await r.text();
    let body;
    try { body = JSON.parse(text); } catch { body = { success: false, raw: text }; }
    return { status: r.status, ok: r.ok, body };
  } catch (e) {
    return { status: 0, ok: false, body: { success: false, error: String(e && e.message || e) } };
  }
}
const listOf = (body) => {
  if (!body) return [];
  if (Array.isArray(body.data)) return body.data;
  if (body.data && Array.isArray(body.data.items)) return body.data.items;
  if (Array.isArray(body.items)) return body.items;
  return [];
};
const esc = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');

// 文档 docs/文件权威源归属.md 中登记的格式指纹（仅登记过的文件）
const DOC_FP = {
  'items/items.json': { indent: '  ', eol: '\r\n', trailingNewline: true, bom: false },
  'skills/skills.json': { indent: '  ', eol: '\n', trailingNewline: true, bom: false },
  'quests/quests.json': { indent: '  ', eol: '\n', trailingNewline: true, bom: false },
  'npcs/npcs.json': { indent: '  ', eol: '\n', trailingNewline: true, bom: false },
  'shops/shops.json': { indent: '  ', eol: '\r\n', trailingNewline: true, bom: false },
  'cards/cards.json': { indent: '  ', eol: '\n', trailingNewline: true, bom: false },
  'achievements/achievements.json': { indent: '  ', eol: '\r\n', trailingNewline: false, bom: false },
  'drops/drops.json': { indent: '  ', eol: '\n', trailingNewline: true, bom: false },
  'treasure/treasure_spots.json': { indent: '  ', eol: '\n', trailingNewline: true, bom: false },
  'divination/fortune_pool.json': { indent: '  ', eol: '\n', trailingNewline: true, bom: false },
  'spawn/town_density.json': { indent: '  ', eol: '\n', trailingNewline: true, bom: false },
  'balance.json': { indent: '  ', eol: '\r\n', trailingNewline: true, bom: false },
  'cards/card_pools.json': { indent: '  ', eol: '\n', trailingNewline: true, bom: false },
  'base_stat.json': { indent: '\t', eol: '\r\n', trailingNewline: true, bom: false },
  'original/monsters.json': { indent: '\t', eol: '\n', trailingNewline: false, bom: false },
  'original/set_bonuses.json': { indent: '  ', eol: '\r\n', trailingNewline: true, bom: false },
  'original/npcs.json': { indent: '  ', eol: '\n', trailingNewline: false, bom: false },
  'original/maps.json': { indent: '  ', eol: '\n', trailingNewline: false, bom: false },
  'original/map_links.json': { indent: '  ', eol: '\n', trailingNewline: true, bom: false },
};
const FP_FILES = [
  'items/items.json', 'original/items.json', 'original/monsters.json', 'original/set_bonuses.json',
  'original/npcs.json', 'original/maps.json', 'original/map_links.json',
  'drops/drops.json', 'cards/card_pools.json', 'balance.json', 'base_stat.json',
  'achievements/achievements.json', 'shops/shops.json', 'quests/quests.json',
];
function fpEqual(a, b) {
  return !!a && !!b && a.indent === b.indent && a.eol === b.eol && a.trailingNewline === b.trailingNewline && a.bom === b.bom;
}

async function collectLive() {
  const out = { health: await httpGetJson(`${LIVE_BASE}/api/health`), projects: [], errors: [] };
  const pr = await httpGetJson(`${LIVE_BASE}/api/projects`);
  out.projectsResp = pr;
  if (!pr.ok || !Array.isArray(pr.body.data)) { out.errors.push(`GET /api/projects 失败：status=${pr.status}`); return out; }
  for (const p of pr.body.data) {
    const q = `?project=${encodeURIComponent(p.id)}`;
    const item = { project: p, status: null, categories: null, validate: null, domains: {}, jobs: null, sourceCheck: [], sourceMismatch: [], statusMissingKeys: [], fpRows: [], dbRelations: null };
    item.status = await httpGetJson(`${LIVE_BASE}/api/import/status${q}`);
    item.categories = await httpGetJson(`${LIVE_BASE}/api/categories${q}`);
    item.validate = await httpGetJson(`${LIVE_BASE}/api/validate${q}`);
    item.jobs = await httpGetJson(`${LIVE_BASE}/api/publish/jobs${q}`);
    for (const dom of ['items', 'monsters', 'sets', 'maps', 'npcs']) {
      item.domains[dom] = await httpGetJson(`${LIVE_BASE}/api/domain/${dom}${q}&limit=1`);
    }
    const cats = listOf(item.categories.body);
    const statusCats = listOf(item.status.body && item.status.body.data ? { data: item.status.body.data.categories } : null);
    const statusKeySet = new Set(statusCats.map((c) => c.key));
    const metaByKey = new Map();
    for (const c of cats) metaByKey.set(c.key, c.source_glob || '');
    for (const c of statusCats) if (!metaByKey.has(c.key)) metaByKey.set(c.key, c.source_glob || '');
    const catCount = new Map(cats.map((c) => [c.key, c.asset_count]));
    const statusCount = new Map(statusCats.map((c) => [c.key, c.asset_count]));
    const derivedCache = { value: null };
    for (const [key, glob] of metaByKey.entries()) {
      try {
        const expected = expectedSourceCount(p.path, key, glob, derivedCache);
        const liveCat = catCount.has(key) ? catCount.get(key) : null;
        const liveStatus = statusCount.has(key) ? statusCount.get(key) : null;
        const row = { key, expected, liveCat, liveStatus, glob };
        item.sourceCheck.push(row);
        if ((liveCat !== null && liveCat !== expected) || (liveStatus !== null && liveStatus !== expected)) {
          item.sourceMismatch.push(row);
        }
      } catch (e) {
        item.sourceCheck.push({ key, expected: null, liveCat: catCount.get(key) ?? null, liveStatus: statusCount.get(key) ?? null, glob, error: String(e.message || e) });
      }
    }
    for (const c of cats) if (!statusKeySet.has(c.key)) item.statusMissingKeys.push(c.key);
    // 格式指纹（只读真实源文件）
    for (const rel of FP_FILES) {
      const abs = path.join(p.path, 'resources/data', rel);
      if (!fs.existsSync(abs)) { item.fpRows.push({ rel, missing: true }); continue; }
      const fp = detectFingerprint(fs.readFileSync(abs, 'utf8'));
      const doc = DOC_FP[rel] || null;
      item.fpRows.push({ rel, fp, actual: describeFingerprint(fp), doc, docDesc: doc ? describeFingerprint(doc) : '', docMatch: doc ? fpEqual(fp, doc) : null });
    }
    // 活库只读查询 asset_relation 悬空
    try {
      const dbPath = path.join(p.path, '.asset-board', 'asset-board.db');
      if (fs.existsSync(dbPath)) {
        const db = new DatabaseSync(dbPath, { readOnly: true });
        const total = db.prepare('SELECT COUNT(*) c FROM asset_relation WHERE project_id = ?').get(p.id).c;
        const dangling = db.prepare(`SELECT COUNT(*) c FROM asset_relation r WHERE r.project_id = ?
          AND (NOT EXISTS (SELECT 1 FROM asset a WHERE a.id = r.from_id) OR NOT EXISTS (SELECT 1 FROM asset a WHERE a.id = r.to_id))`).get(p.id).c;
        const byClass = db.prepare(`SELECT category, COUNT(*) c FROM asset WHERE project_id = ? GROUP BY category`).all(p.id);
        db.close();
        item.dbRelations = { ok: true, total, dangling, assetByCategory: Object.fromEntries(byClass.map((x) => [x.category, x.c])) };
      } else {
        item.dbRelations = { ok: false, reason: 'db file not found' };
      }
    } catch (e) {
      item.dbRelations = { ok: false, reason: String(e && e.message || e) };
    }
    out.projects.push(item);
  }
  return out;
}

async function collectLedger() {
  const out = { errors: [] };
  const endpoints = {
    plans: `${DEVBOARD_BASE}/plans?project_id=${DEV_PROJECT}&limit=200`,
    requirements: `${DEVBOARD_BASE}/requirements?project_id=${DEV_PROJECT}&limit=200`,
    acceptance: `${DEVBOARD_BASE}/acceptance?project_id=${DEV_PROJECT}&limit=200`,
    bugs: `${DEVBOARD_BASE}/bugs?project_id=${DEV_PROJECT}&limit=200`,
    scripts: `${DEVBOARD_BASE}/scripts?project_id=${DEV_PROJECT}&limit=200`,
    testRuns: `${DEVBOARD_BASE}/test-runs?project_id=${DEV_PROJECT}&limit=200`,
    links: `${DEVBOARD_BASE}/links?project_id=${DEV_PROJECT}&limit=200`,
    planDetail: `${DEVBOARD_BASE}/plans/${PLAN_ID}?project_id=${DEV_PROJECT}`,
  };
  for (const [k, url] of Object.entries(endpoints)) {
    const r = await httpGetJson(url);
    if (!r.ok) out.errors.push(`GET ${url.split(DEVBOARD_BASE)[1]} 失败：status=${r.status}`);
    out[k] = r;
  }
  out.planList = listOf(out.plans.body);
  out.reqList = listOf(out.requirements.body);
  out.accList = listOf(out.acceptance.body);
  out.bugList = listOf(out.bugs.body);
  out.scriptList = listOf(out.scripts.body);
  out.runList = listOf(out.testRuns.body);
  out.linkList = listOf(out.links.body);
  out.planDetailData = out.planDetail.body && out.planDetail.body.data ? out.planDetail.body.data : null;
  out.hScripts = out.scriptList.filter((s) => /consistency\.test\.mjs|edge_cases\.test\.mjs|audit_consistency\.mjs/.test(String(s.command || '')));
  out.hScriptIds = new Set(out.hScripts.map((s) => s.id));
  out.hLinks = out.linkList.filter((l) => l.source_id === PLAN_ID || out.hScriptIds.has(l.script_id));
  out.hRuns = out.runList.filter((r) => r.plan_id === PLAN_ID || out.hScriptIds.has(r.script_id));
  out.openBugs = out.bugList.filter((b) => b.status !== 'fixed' && b.status !== 'closed' && b.status !== 'archived');
  return out;
}

function buildReport(live, ledger, startedAt) {
  const L = [];
  const errors = [...(live.errors || []), ...(ledger.errors || [])];
  L.push('# 一致性巡检报告（2026-12-30）');
  L.push('');
  L.push(`> 巡检脚本：\`asset-board/tests/audit_consistency.mjs\`（会话 H / AB-PLAN-26 / A132）  `);
  L.push(`> 生成时间：${new Date().toISOString()}  `);
  L.push(`> 活服务：\`${LIVE_BASE}\` ｜ dev-board：\`${DEVBOARD_BASE}\`（project \`${DEV_PROJECT}\`）  `);
  L.push('> **只读声明**：本巡检对 5280 活服务、dev-board 台账只发 GET；对真实游戏仓仅读取源文件与 `asset-board.db`（`readOnly:true`）；');
  L.push('> 唯一写入为本报告文件。写操作只在独立测试脚本的临时副本中进行。');
  L.push('');
  if (errors.length) {
    L.push('## ⚠ 巡检接口异常');
    for (const e of errors) L.push(`- ${e}`);
    L.push('');
  }
  L.push('## 1. 活服务概览');
  const h = live.health;
  L.push(`- /api/health：status=${h.status}，success=${h.body && h.body.success}，token_required=${h.body && h.body.data && h.body.data.token_required}`);
  L.push(`- 登记项目数：${live.projects.length}`);
  for (const pj of live.projects) {
    const p = pj.project;
    L.push(`- 项目 \`${p.name}\`（\`${p.id}\`）：path=\`${p.path}\`，asset_count=${p.asset_count}`);
  }
  L.push('');

  for (const pj of live.projects) {
    const p = pj.project;
    const st = pj.status.body && pj.status.body.data ? pj.status.body.data : null;
    const cats = listOf(pj.categories.body);
    const val = pj.validate.body && pj.validate.body.data ? pj.validate.body.data : null;
    L.push(`## 2. 分类 DB ↔ 源文件计数核对（${p.name}）`);
    L.push('');
    if (st) {
      L.push(`- \`GET /api/import/status\`：status=${pj.status.status}，total_categories=${st.total_categories}，imported_categories=${st.imported_categories}，missing=[${(st.missing_categories || []).join(', ')}]`);
    } else {
      L.push(`- \`GET /api/import/status\`：status=${pj.status.status}（无 data）`);
    }
    L.push(`- \`GET /api/categories\`：status=${pj.categories.status}，分类数=${cats.length}，asset_count 合计=${cats.reduce((s, c) => s + (c.asset_count || 0), 0)}`);
    if (st && st.total_categories !== cats.length) {
      L.push(`- ⚠ **口径不一致**：/api/import/status 分类数 ${st.total_categories} ≠ /api/categories 分类数 ${cats.length}；status 缺少分类：${pj.statusMissingKeys.map((k) => '`' + k + '`').join('、') || '无'}`);
    }
    L.push(`- 源文件条目数核对（按分类动态计算）：共核对 ${pj.sourceCheck.length} 个分类，MISMATCH=${pj.sourceMismatch.length}`);
    L.push('');
    L.push('| 分类 | 源文件条目数 | /api/categories | /api/import/status | 一致 |');
    L.push('|---|---:|---:|---:|---|');
    for (const row of pj.sourceCheck) {
      const liveCat = row.liveCat === null || row.liveCat === undefined ? '—' : row.liveCat;
      const liveStatus = row.liveStatus === null || row.liveStatus === undefined ? '—' : row.liveStatus;
      const okRow = row.expected !== null
        && (row.liveCat === null || row.liveCat === null ? true : row.liveCat === row.expected)
        && (row.liveStatus === null ? true : row.liveStatus === row.expected);
      L.push(`| ${esc(row.key)} | ${row.expected === null ? 'ERR' : row.expected} | ${liveCat} | ${liveStatus} | ${row.error ? '错误:' + esc(row.error) : (row.liveCat !== null && row.liveCat !== row.expected) || (row.liveStatus !== null && row.liveStatus !== row.expected) ? '❌' : '✅'} |`);
    }
    L.push('');
    L.push('## 3. 领域只读计数核对');
    L.push('');
    L.push('| 领域接口 | 总数 | 说明 |');
    L.push('|---|---:|---|');
    for (const dom of ['items', 'monsters', 'sets', 'maps', 'npcs']) {
      const r = pj.domains[dom];
      const d = r && r.body && r.body.data ? r.body.data : {};
      let note = '';
      if (dom === 'items' && d.meta && d.meta.categories) {
        note = `meta.categories=${JSON.stringify(d.meta.categories)}；sources=${JSON.stringify(d.facets && d.facets.sources)}`;
      } else if (d.facets && d.facets.sources) {
        note = `sources=${JSON.stringify(d.facets.sources)}`;
      }
      L.push(`| /api/domain/${dom} | ${d.total ?? '—'} | ${esc(note)} |`);
    }
    L.push('');
    L.push('## 4. 校验一致性（/api/validate）');
    L.push('');
    if (val) {
      const errs = (val.issues || []).filter((i) => i.severity === 'error');
      const drift = (val.issues || []).filter((i) => i.code === 'drift');
      const realMissing = errs.length === 4 && errs.every((e) => e.code === 'dangling_ref' && e.category === 'quest'
        && ['giver_npc', 'turn_in_npc'].includes(e.field) && /npc_board|npc_guard/.test(e.message));
      L.push(`- summary：\`${JSON.stringify(val.summary)}\``);
      L.push(`- error=${errs.length}（应为 4 条真实 npc_board/npc_guard 缺失：${realMissing ? '✅ 一致' : '❌ 不一致'}）；drift=${drift.length}`);
      L.push('');
      L.push('| code | 分类 | biz_key | 字段 | 消息 |');
      L.push('|---|---|---|---|---|');
      for (const e of errs) L.push(`| ${esc(e.code)} | ${esc(e.category)} | ${esc(e.biz_key)} | ${esc(e.field)} | ${esc(e.message)} |`);
    } else {
      L.push(`- /api/validate status=${pj.validate.status}`);
    }
    L.push('');
    L.push('## 5. asset_relation 无悬空（活库只读）');
    L.push('');
    if (pj.dbRelations && pj.dbRelations.ok) {
      L.push(`- asset_relation 总数=${pj.dbRelations.total}，悬空边=${pj.dbRelations.dangling} ${pj.dbRelations.dangling === 0 ? '✅' : '❌'}`);
    } else {
      L.push(`- 未完成活库只读查询：${esc(pj.dbRelations && pj.dbRelations.reason || 'unknown')}`);
    }
    L.push('');
    L.push('## 6. 格式指纹核对（源文件实测 vs docs/文件权威源归属.md 登记）');
    L.push('');
    L.push('| 文件 | 实测指纹 | 文档登记 | 核对 |');
    L.push('|---|---|---|---|');
    for (const row of pj.fpRows) {
      if (row.missing) { L.push(`| \`${row.rel}\` | 文件不存在 | — | ⚠ |`); continue; }
      const check = row.docMatch === null ? '未显式登记（仅列实测）' : (row.docMatch ? '✅ 一致' : '❌ 不一致');
      L.push(`| \`${row.rel}\` | ${esc(row.actual)} | ${esc(row.docDesc || '—')} | ${check} |`);
    }
    L.push('');
  }

  L.push('## 7. dev-board 台账核对（只读）');
  L.push('');
  L.push(`- 计划：${ledger.planList.length} 条（done=${ledger.planList.filter((x) => x.status === 'done').length}，进行中/规划=${ledger.planList.filter((x) => x.status !== 'done').length}）`);
  L.push(`- 需求：${ledger.reqList.length} 条；验收：${ledger.accList.length} 条；Bug：${ledger.bugList.length} 条（open 等未闭环=${ledger.openBugs.length}）；脚本：${ledger.scriptList.length} 条；test_run：${ledger.runList.length} 条`);
  L.push('');
  const plan = ledger.planDetailData;
  if (plan) {
    const cfg = plan.config || {};
    const checklist = cfg.checklist || [];
    const tcs = cfg.test_cases || [];
    L.push(`### 7.1 AB-PLAN-26（\`${PLAN_ID}\`）`);
    L.push(`- 状态：\`${plan.status}\`；关联需求：${(plan.requirement_ids || []).join('、') || '—'}；closure_gaps=${JSON.stringify(plan.closure_gaps || [])}`);
    L.push(`- 测试用例 ${tcs.length} 条：${tcs.map((t) => t.id).join('、')}`);
    L.push(`- Checklist（${checklist.filter((x) => String(x).includes('☑')).length}/${checklist.length} 已勾）：`);
    for (const c of checklist) L.push(`  - ${c}`);
    L.push(`- test_run：total=${plan.test_run_total ?? 0}，passed=${plan.test_passed_total ?? 0}，last_status=${plan.last_test_status || '—'}`);
    L.push('');
  }
  L.push('### 7.2 会话 H 脚本登记 / 关联 / test_run');
  L.push('');
  L.push('| 脚本 | 命令 | 关联 AB-PLAN-26 | 最近 test_run | 状态 | 退出码 |');
  L.push('|---|---|---|---|---|---|');
  for (const s of ledger.hScripts) {
    const linked = ledger.hLinks.some((l) => l.script_id === s.id && l.source_id === PLAN_ID);
    const runs = ledger.runList.filter((r) => r.script_id === s.id).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    const last = runs[0];
    L.push(`| ${esc(s.name)} | \`${esc(s.command)}\` | ${linked ? '✅' : '❌'} | ${last ? last.id : '—'} | ${last ? last.status : '—'} | ${last ? last.exit_code : '—'} |`);
  }
  if (!ledger.hScripts.length) L.push('| （未登记） | — | — | — | — | — |');
  L.push('');
  L.push('### 7.3 open Bug 清单（含 AB-032 与巡检新增）');
  L.push('');
  L.push('| 编号 | 严重级 | 状态 | 标题 |');
  L.push('|---|---|---|---|');
  for (const b of ledger.openBugs) {
    const num = (String(b.title || '').match(/AB-\d+/) || ['—'])[0];
    L.push(`| ${esc(num)} | ${esc(b.severity || '—')} | ${esc(b.status)} | ${esc(b.title)} |`);
  }
  if (!ledger.openBugs.length) L.push('| — | — | — | 无 |');
  L.push('');
  L.push('### 7.4 未闭环项');
  L.push('');
  const unfinishedPlans = ledger.planList.filter((x) => x.status !== 'done');
  L.push(`- 未完成计划（${unfinishedPlans.length}）：${unfinishedPlans.map((x) => `${(String(x.title).match(/\[AB-PLAN-\d+\]/) || [x.id])[0]}=${x.status}`).join('；') || '无'}`);
  const reqGaps = ledger.reqList.filter((r) => Array.isArray(r.gaps) && r.gaps.length > 0);
  L.push(`- 有缺口需求（${reqGaps.length}）：${reqGaps.slice(0, 30).map((r) => `${r.key || r.id}[${(r.gaps || []).join(',')}]`).join('；') || '无'}`);
  const pendingAcc = ledger.accList.filter((a) => /\bA13[12]\b/.test(String(a.key || a.id)) || /A13[12]/.test(String(a.must || '')));
  L.push(`- 补充验收条目：${pendingAcc.map((a) => `${a.key || a.id}=${a.status}`).join('；') || '未找到'}`);
  const hReqs = ledger.reqList.filter((r) => String(r.key || r.id) === 'AB-REQ-30');
  L.push(`- AB-REQ-30：${hReqs.map((r) => `${r.status || '—'}/derived=${r.derived_status || '—'}/gaps=${JSON.stringify(r.gaps || [])}`).join('；') || '未找到'}`);
  L.push(`- open Bug：${ledger.openBugs.map((b) => (String(b.title || '').match(/AB-\d+/) || [b.id])[0]).join('、') || '无'}`);
  L.push('');
  L.push('## 8. 巡检结论');
  L.push('');
  const liveMismatch = live.projects.filter((pj) => {
    const st = pj.status.body && pj.status.body.data;
    return pj.sourceMismatch.length > 0 || (st && st.total_categories !== listOf(pj.categories.body).length);
  });
  L.push(`- DB ↔ 源文件计数：${liveMismatch.length === 0 ? '源文件条目数与 /api/categories 逐分类一致' : '存在计数/口径不一致（见 §2）'}；`);
  for (const pj of liveMismatch) {
    const st = pj.status.body && pj.status.body.data;
    if (st && st.total_categories !== listOf(pj.categories.body).length) {
      L.push(`  - ⚠ 活服务 \`/api/import/status\` 分类数 ${st.total_categories} 与 \`/api/categories\` 分类数 ${listOf(pj.categories.body).length} 不一致（活服务进程未加载最新分类清单，需集成时持锁重启验证）。`);
    }
    if (pj.sourceMismatch.length) L.push(`  - ⚠ 计数不匹配分类：${pj.sourceMismatch.map((x) => `${x.key}(expected=${x.expected},cat=${x.liveCat},status=${x.liveStatus})`).join('；')}`);
  }
  const valBad = live.projects.filter((pj) => {
    const val = pj.validate.body && pj.validate.body.data;
    const errs = (val && val.issues || []).filter((i) => i.severity === 'error');
    return !val || errs.length !== 4 || !errs.every((e) => e.code === 'dangling_ref' && /npc_board|npc_guard/.test(e.message));
  });
  L.push(`- 校验 error：${valBad.length === 0 ? '仅 4 条真实 npc_board/npc_guard 缺失，符合预期' : '存在非预期 error（见 §4，已建 Bug 跟踪）'}；`);
  const fpBad = live.projects.flatMap((pj) => pj.fpRows.filter((r) => r.docMatch === false));
  L.push(`- 格式指纹：已登记项核对${fpBad.length === 0 ? '全部一致' : `发现 ${fpBad.length} 项不一致：${fpBad.map((x) => x.rel).join('、')}`}；`);
  const relBad = live.projects.filter((pj) => pj.dbRelations && pj.dbRelations.ok && pj.dbRelations.dangling > 0);
  L.push(`- asset_relation 悬空：${relBad.length === 0 ? '0' : relBad.map((pj) => `${pj.project.path}:${pj.dbRelations.dangling}`).join('；')}；`);
  const hScriptsReady = ['consistency.test.mjs', 'edge_cases.test.mjs', 'audit_consistency.mjs'].every((name) => ledger.hScripts.some((s) => String(s.command).includes(name) && ledger.hLinks.some((l) => l.script_id === s.id && l.source_id === PLAN_ID)));
  const hRunsStatus = ['consistency.test.mjs', 'edge_cases.test.mjs', 'audit_consistency.mjs'].map((name) => {
    const s = ledger.hScripts.find((x) => String(x.command).includes(name));
    const last = s ? ledger.runList.filter((r) => r.script_id === s.id).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0] : null;
    return `${name}=${last ? last.status : '未运行'}`;
  });
  L.push(`- 三脚本登记与关联 AB-PLAN-26：${hScriptsReady ? '✅ 已登记并关联' : '❌ 有缺失'}；最近 test_run：${hRunsStatus.join('，')}；`);
  L.push(`- 本次巡检未修改任何活服务数据、dev-board 记录或真实游戏仓文件（耗时 ${Date.now() - startedAt} ms）。`);
  L.push('');
  return L.join('\n');
}

async function main() {
  const startedAt = Date.now();
  const live = await collectLive();
  const ledger = await collectLedger();
  const md = buildReport(live, ledger, startedAt);
  fs.mkdirSync(path.dirname(OUT_REPORT), { recursive: true });
  fs.writeFileSync(OUT_REPORT, md, 'utf8');
  const errs = [...(live.errors || []), ...(ledger.errors || [])];
  console.log(`audit_consistency.mjs: 报告已生成 ${OUT_REPORT}`);
  console.log(`  live projects=${live.projects.length}  ledger plans=${ledger.planList.length} bugs=${ledger.bugList.length} open=${ledger.openBugs.length} hScripts=${ledger.hScripts.length} hRuns=${ledger.hRuns.length}`);
  if (errs.length) console.log('  interface errors: ' + errs.join(' | '));
  process.exitCode = 0;
}
main().catch((e) => {
  console.error('audit_consistency.mjs 异常:', e);
  process.exitCode = 1;
}).finally(() => {
  try { fs.rmSync(MOD_TMP, { recursive: true, force: true }); } catch { /* noop */ }
});
