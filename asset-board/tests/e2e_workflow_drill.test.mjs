// tests/e2e_workflow_drill.test.mjs — AB-PLAN-84（会话 BP / AB-REQ-88 / A190）：端到端业务操作演练
// 查询/筛选 → 改数值仅写草稿 → POST /api/publish/diff 逐文件真实指纹二次确认 → 发布写回 + 游戏侧读取规则核对
// → GET /api/validate → rollbackPublish 回滚（diff=0、指纹还原）→ 进阶：外部漂移时回滚被拒的恢复点。
//
// 端口：5232。用真实入口 server/src/index.js 自起整服务（PORT / HOST / ASSETBOARD_DATA_DIR 在 import 前注入），
// 临时项目建在 os.tmpdir()，只复制「小规模真实源」：original/items.json 按行逐字节切片
// （meta / equipment_categories / 若干条 items / orphan_stats，保留 Python 风格的 N.0 浮点字面量，不经 JSON.stringify 重排）。
// 红线：不写真实库与游戏仓（跑前 / 跑后比对 mtime + size + sha256）；不绕过「PUT 草稿 → diff 二次确认 → 发布」。
// 用法：node asset-board/tests/e2e_workflow_drill.test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');                       // asset-board/
const REPO = path.resolve(ROOT, '..');                       // 管理台仓库根
const PORT = Number(process.env.E2E_DRILL_PORT || 5232);
const BASE = `http://127.0.0.1:${PORT}`;
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const ITEMS_REL = 'resources/data/original/items.json';
const GAME_READER_REL = 'scripts/core/g_original_monster_table.gd';
const DOC_PATH = path.join(REPO, 'docs', '文件权威源归属.md');
// 演练目标：铁剑（original_176，weapon，price=1000，stats.max_dc=9）；其余为陪跑条目（含带 N.0 浮点字面量的金币）
const TARGET_KEY = '176';
const KEEP_KEYS = ['1', '2', '3', '126', '129', '133', '165', '171', '172', '174', '176', '178'];
const NEW_PRICE = 1234;
const NEW_MAX_DC = 12;

// ── 隔离：临时 DATA_DIR + 临时项目；必须在 import 任何 server 模块之前设置 ──
const TMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-e2e-drill-'));
const DATA_DIR = path.join(TMP_ROOT, 'data');
const PROJECT_PATH = path.join(TMP_ROOT, 'proj');
process.env.ASSETBOARD_DATA_DIR = DATA_DIR;
process.env.PORT = String(PORT);
process.env.HOST = '127.0.0.1';

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const itemsAbs = path.join(PROJECT_PATH, ...ITEMS_REL.split('/'));
const trace = [];
const stepTrace = (step, method, p, status, summary) => trace.push({ step, method, path: p, status, summary });

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const brief = (v, n = 160) => { const s = typeof v === 'string' ? v : JSON.stringify(v); return s.length > n ? s.slice(0, n) + '…' : s; };

// 文件快照（mtime / size / sha256）：用于「真实库与游戏仓零写入」比对
function snap(file) {
  try { const st = fs.statSync(file); return { exists: true, mtimeMs: st.mtimeMs, size: st.size, sha: sha256(fs.readFileSync(file)) }; }
  catch { return { exists: false }; }
}
const snapSoft = (file) => { try { const st = fs.statSync(file); return { exists: true, mtimeMs: st.mtimeMs, size: st.size }; } catch { return { exists: false }; } };

// ── 小规模真实源：按行逐字节切片（不经 JSON.stringify，保留 0.0 / 1.0 等字面量与原键序）──
function sliceItemsJson(text, keepKeys) {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => l === '  "items": {');
  if (start < 0) throw new Error('源文件缺少 `  "items": {` 根节点行');
  let end = -1;
  for (let i = start + 1; i < lines.length; i++) { if (/^  \},?$/.test(lines[i])) { end = i; break; } }
  if (end < 0) throw new Error('源文件 items 根节点未闭合');
  const blocks = new Map();
  let curKey = null; let curStart = -1;
  for (let i = start + 1; i < end; i++) {
    const m = lines[i].match(/^    "([^"]+)": \{$/);
    if (m) { curKey = m[1]; curStart = i; continue; }
    if (curKey && /^    \},?$/.test(lines[i])) { blocks.set(curKey, lines.slice(curStart, i + 1)); curKey = null; }
  }
  const keep = keepKeys.filter((k) => blocks.has(k));
  if (keep.length !== keepKeys.length) throw new Error('选定条目缺失：' + keepKeys.filter((k) => !blocks.has(k)).join(','));
  const body = [];
  keep.forEach((k, idx) => {
    const b = blocks.get(k).slice();
    const last = idx === keep.length - 1;
    if (!last && !b[b.length - 1].endsWith(',')) b[b.length - 1] += ',';
    if (last) b[b.length - 1] = b[b.length - 1].replace(/,$/, '');
    body.push(...b);
  });
  return { text: [...lines.slice(0, start + 1), ...body, lines[end], ...lines.slice(end + 1)].join('\n'), totalBlocks: blocks.size };
}

// ── 游戏侧读取规则：镜像 scripts/core/g_original_monster_table.gd::_load_items()（规则以源码锚定，见 [S4]）──
//   ① JSON.parse_string(全文) 必须是 Dictionary；② 取 items 的 values()；③ 每条必须是 Dictionary；
//   ④ runtime_id = str(item.get("item_id", ""))，为空则跳过；⑤ 以 runtime_id 入索引（_items_by_runtime_id）。
function gameLoadItems(text) {
  const parsed = JSON.parse(text.replace(/^\uFEFF/, ''));       // Godot JSON.parse_string 同为严格 JSON
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false, indexed: {}, skipped: 0, reason: 'root 不是 Dictionary' };
  const items = parsed.items && typeof parsed.items === 'object' && !Array.isArray(parsed.items) ? parsed.items : {};
  const indexed = {}; let skipped = 0;
  for (const raw of Object.values(items)) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) { skipped++; continue; }
    const runtimeId = String(raw.item_id ?? '');
    if (runtimeId === '') { skipped++; continue; }
    indexed[runtimeId] = raw;
  }
  return { ok: true, indexed, skipped, total: Object.keys(items).length };
}

async function main() {
  console.log(`[BP] e2e_workflow_drill — 临时项目 ${TMP_ROOT}  端口 ${PORT}`);

  // ── [S0] 零写入基线：真实游戏仓源文件 + 真实库（注册库 / 项目库主文件）──
  console.log('\n[S0] 真实库与游戏仓基线快照（跑后比对，证明零写入）');
  const realItems = path.join(SOURCE_PROJECT, ...ITEMS_REL.split('/'));
  const realReader = path.join(SOURCE_PROJECT, ...GAME_READER_REL.split('/'));
  const realRegistry = path.join(ROOT, 'server', 'data', 'registry.db');
  const realProjectDb = path.join(SOURCE_PROJECT, '.asset-board', 'asset-board.db');
  const guarded = [
    { name: '游戏仓 original/items.json', file: realItems, hard: true },
    { name: '游戏仓 g_original_monster_table.gd', file: realReader, hard: true },
    { name: '真实注册库 server/data/registry.db', file: realRegistry, hard: true },
    { name: '真实项目库 .asset-board/asset-board.db', file: realProjectDb, hard: true },
    // WAL / SHM 由 5280 活服务与其它会话共享，只记录不判定
    { name: '真实项目库 -wal', file: realProjectDb + '-wal', hard: false, soft: true },
    { name: '真实项目库 -shm', file: realProjectDb + '-shm', hard: false, soft: true },
  ];
  const before = guarded.map((g) => ({ ...g, snap: g.soft ? snapSoft(g.file) : snap(g.file) }));
  ok('游戏仓 original/items.json 与读取脚本存在', before[0].snap.exists && before[1].snap.exists);
  for (const g of before) console.log(`  · ${g.name}: ${g.snap.exists ? `mtime=${Math.round(g.snap.mtimeMs)} size=${g.snap.size}${g.snap.sha ? ' sha=' + g.snap.sha.slice(0, 12) : ''}` : '不存在'}`);

  // ── [S0] 临时项目：小规模真实源（逐字节切片）──
  console.log('\n[S0] 临时项目：复制小规模真实源（original/items.json 逐字节切片）');
  const realText = fs.readFileSync(realItems, 'utf8');
  const realJson = JSON.parse(realText.replace(/^\uFEFF/, ''));
  const sliced = sliceItemsJson(realText, KEEP_KEYS);
  fs.mkdirSync(path.dirname(itemsAbs), { recursive: true });
  fs.writeFileSync(itemsAbs, sliced.text, 'utf8');
  const baseline = fs.readFileSync(itemsAbs);                    // Buffer：回滚后必须逐字节相等
  const baselineText = baseline.toString('utf8');
  const baselineSha = sha256(baseline);
  const smallJson = JSON.parse(baselineText);
  ok(`切片后仍是合法 JSON，items ${KEEP_KEYS.length} 条（源文件共 ${sliced.totalBlocks} 条），根键顺序保持`,
    eq(Object.keys(smallJson), Object.keys(realJson)) && Object.keys(smallJson.items).length === KEEP_KEYS.length, JSON.stringify(Object.keys(smallJson)));
  ok('保留条目逐条与真实源语义一致（未改任何值）', KEEP_KEYS.every((k) => eq(smallJson.items[k], realJson.items[k])));
  const floatLiteralLines = baselineText.split('\n').filter((l) => /: -?\d+\.0(?=[,\n]|$)/.test(l)).length;
  console.log(`  · 临时源 ${baseline.length} 字节 / ${baselineText.split('\n').length} 行；含 N.0 浮点字面量行 ${floatLiteralLines}`);

  const fpMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/formatFingerprint.js')).href);
  const srcMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/sourceIndex.js')).href);
  const baselineFp = fpMod.detectFingerprint(baselineText);
  const baselineFpDesc = fpMod.describeFingerprint(baselineFp);
  ok('临时源格式指纹与真实源一致（SPACE(2) / LF / 无尾换行 / 无 BOM）',
    eq(baselineFp, fpMod.detectFingerprint(realText)) && eq(baselineFp, { indent: '  ', eol: '\n', trailingNewline: false, bom: false }), JSON.stringify(baselineFp));
  const doc = fs.readFileSync(DOC_PATH, 'utf8');
  const docRow = doc.split(/\r?\n/).find((l) => l.includes('`original/items.json`') && l.includes('原版装备定义')) || '';
  ok('归属登记：original/items.json = asset-board 独占 / ✅ 可写（docs/文件权威源归属.md）', docRow.includes('asset-board 独占') && docRow.includes('可写'), brief(docRow, 120));

  // 端口互斥：5232 已被占用 → 直接失败，不换端口绕过（AGENTS.md 第一节）
  const busy = await fetch(BASE + '/api/health').then((r) => r.status).catch(() => 0);
  if (busy) { console.error(`端口 ${PORT} 已被占用（/api/health → ${busy}），放弃启动：不换端口绕过门禁`); process.exit(2); }

  // ── 真实入口整服务自起 ──
  const server = (await import(pathToFileURL(path.join(ROOT, 'server/src/index.js')).href)).default;
  for (let i = 0; i < 50; i++) { if (await fetch(BASE + '/api/health').then((r) => r.ok).catch(() => false)) break; await new Promise((r) => setTimeout(r, 100)); }
  const health = await fetch(BASE + '/api/health').then((r) => r.json());
  ok('整服务自起（server/src/index.js）并就绪', health && health.success === true && health.data.name === 'asset-board', brief(health));

  const call = async (step, method, p, body) => {
    const r = await fetch(BASE + p, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    let json = null; try { json = JSON.parse(text); } catch { /* 非 JSON */ }
    return { status: r.status, json, text, header: (k) => r.headers.get(k) };
  };
  const show = (step, method, p, res, summary) => { console.log(`  → ${method} ${p}  ⇒ ${res.status}  ${summary}`); stepTrace(step, method, p, res.status, summary); };
  const errMsg = (res) => (res.json && res.json.errors && res.json.errors.map((e) => e.message).join('；')) || brief(res.text, 120);

  try {
    // ════════ [S1] 登记项目 + 导入（准备）════════
    console.log('\n[S1] 登记临时项目并导入 original_item（POST /api/projects → POST /api/import）');
    let res = await call('S1', 'POST', '/api/projects', { name: 'e2e-drill', path: PROJECT_PATH });
    ok('POST /api/projects 200，拿到项目 id', res.status === 200 && res.json && res.json.data && res.json.data.id, `${res.status} ${errMsg(res)}`);
    const PID = res.json.data.id;
    const Q = `?project=${PID}`;
    show('S1', 'POST', '/api/projects', res, `id=${PID}`);
    res = await call('S1', 'POST', `/api/import${Q}`, { categories: ['original_item'] });
    const imp = res.json && res.json.data;
    ok('POST /api/import 200，original_item 导入 12 条、无错误、导入前有快照备份',
      res.status === 200 && imp && imp.errors && imp.errors.length === 0 && imp.by_category && imp.by_category.original_item && imp.by_category.original_item.inserted === KEEP_KEYS.length && !!imp.backup,
      `${res.status} ${brief(imp && imp.by_category)}`);
    show('S1', 'POST', `/api/import${Q}`, res, `inserted=${imp && imp.by_category && imp.by_category.original_item && imp.by_category.original_item.inserted} backup=${imp && imp.backup} errors=${imp && imp.errors && imp.errors.length}`);
    ok('导入后源文件未被改动（导入只读源）', sha256(fs.readFileSync(itemsAbs)) === baselineSha);

    // ════════ [S2] 查询 / 筛选目标资产 ════════
    console.log('\n[S2] 查询 / 筛选目标资产（GET /api/categories、/api/assets 列表 / 详情 / 影响）');
    res = await call('S2', 'GET', `/api/categories/health${Q}`);
    const cat = res.json && res.json.data && res.json.data.categories && res.json.data.categories.find((c) => c.key === 'original_item');
    ok('GET /api/categories/health（分类与字段页口径）：original_item 存在、read_only=false（可写分类）、asset_count=12',
      res.status === 200 && cat && cat.read_only === false && cat.asset_count === KEEP_KEYS.length && res.json.data.total_categories === 1 && res.json.data.readonly_summary.total === 0, brief(cat));
    show('S2', 'GET', `/api/categories/health${Q}`, res, `total_categories=${res.json && res.json.data && res.json.data.total_categories} original_item read_only=${cat && cat.read_only} asset_count=${cat && cat.asset_count} readonly_summary=${res.json && res.json.data && res.json.data.readonly_summary.total}`);

    res = await call('S2', 'GET', `/api/assets${Q}&category=original_item&q=${encodeURIComponent('铁剑')}`);
    const hit = res.json && res.json.data && res.json.data.items && res.json.data.items.find((a) => a.biz_key === TARGET_KEY);
    ok('GET /api/assets?category=original_item&q=铁剑 命中 original_176（铁剑）', res.status === 200 && !!hit && hit.name === '铁剑', `${res.status} ${brief(res.json && res.json.data && res.json.data.items && res.json.data.items.map((a) => a.biz_key))}`);
    show('S2', 'GET', `/api/assets${Q}&category=original_item&q=铁剑`, res, `total=${res.json && res.json.data && res.json.data.total} hit=${hit && hit.id}`);

    res = await call('S2', 'GET', `/api/assets${Q}&category=original_item&filter=${encodeURIComponent(JSON.stringify({ item_type: 'weapon' }))}&range=${encodeURIComponent(JSON.stringify({ price: { min: 500, max: 1500 } }))}&columns=item_type,price`);
    const fcols = res.json && res.json.data && res.json.data.items;
    ok('GET /api/assets?filter[item_type]=weapon&range[price]=500..1500&columns=…：结果全为 weapon、价格在区间内、含铁剑（列投影不发 data 整包）',
      res.status === 200 && fcols && fcols.length > 0 && fcols.some((a) => a.biz_key === TARGET_KEY)
        && fcols.every((a) => a.cols && a.cols.item_type === 'weapon' && a.cols.price >= 500 && a.cols.price <= 1500 && !a.data),
      `${res.status} ${brief(fcols && fcols.map((a) => a.biz_key))}`);
    show('S2', 'GET', `/api/assets${Q}&category=original_item&filter[item_type]=weapon&range[price]=500..1500&columns=item_type,price`, res, `total=${res.json && res.json.data && res.json.data.total} keys=${brief(fcols && fcols.map((a) => a.biz_key))}`);

    res = await call('S2', 'GET', `/api/assets${Q}&category=original_item&page=1&limit=5`);
    ok('GET /api/assets 分页：page=1&limit=5 → paginated=true、has_more=true', res.status === 200 && res.json.data.paginated === true && res.json.data.items.length === 5 && res.json.data.has_more === true, brief(res.json && res.json.data && { n: res.json.data.items.length, more: res.json.data.has_more }));

    const TARGET_ID = hit.id;
    res = await call('S2', 'GET', `/api/assets/${TARGET_ID}${Q}`);
    const detail = res.json && res.json.data;
    ok('GET /api/assets/:id 详情：status=published、price=1000、stats.max_dc=9（台账平铺）、source_path=original/items.json',
      res.status === 200 && detail && detail.status === 'published' && detail.data.price === 1000 && detail.data['stats.max_dc'] === 9 && detail.source_path === ITEMS_REL, brief(detail && { status: detail.status, price: detail.data && detail.data.price, dc: detail.data && detail.data['stats.max_dc'] }));
    ok('详情含 schema（price 为 int 字段）与 editor', detail && Array.isArray(detail.schema) && detail.schema.some((f) => f.key === 'price' && f.type === 'int') && !!detail.editor);
    show('S2', 'GET', `/api/assets/${TARGET_ID}${Q}`, res, `id=${TARGET_ID} biz_key=${detail && detail.biz_key} status=${detail && detail.status} price=${detail && detail.data.price} stats.max_dc=${detail && detail.data['stats.max_dc']}`);
    res = await call('S2', 'GET', `/api/assets/${TARGET_ID}/impact${Q}`);
    ok('GET /api/assets/:id/impact 200（引用影响面）', res.status === 200 && res.json && res.json.data && typeof res.json.data.total === 'number', brief(res.json && res.json.data));
    show('S2', 'GET', `/api/assets/${TARGET_ID}/impact${Q}`, res, `total=${res.json && res.json.data && res.json.data.total}`);

    // 校验基线（导入后、未改动）
    res = await call('S2', 'GET', `/api/validate${Q}`);
    const v0 = res.json && res.json.data;
    ok('GET /api/validate（基线）：200，error=0，无 drift / source_missing', res.status === 200 && v0 && v0.summary.error === 0 && !v0.issues.some((i) => i.code === 'drift' || i.code === 'source_missing'), brief(v0 && v0.summary));
    show('S2', 'GET', `/api/validate${Q}`, res, `X-Validate-Cache=${res.header('x-validate-cache')} summary=${brief(v0 && v0.summary)}`);
    res = await call('S2', 'GET', `/api/validate${Q}`);
    ok('再次 GET /api/validate 命中缓存（X-Validate-Cache: hit，AB-056）', res.header('x-validate-cache') === 'hit', String(res.header('x-validate-cache')));

    // ════════ [S3] 改数值：仅写草稿（红线：PUT 不碰源文件）════════
    console.log('\n[S3] 改数值 → 仅写草稿（PUT /api/assets/:id；非法值被拒；源文件字节不变）');
    const draftData = { ...detail.data, price: NEW_PRICE, 'stats.max_dc': NEW_MAX_DC };
    res = await call('S3', 'PUT', `/api/assets/${TARGET_ID}${Q}`, { project_id: PID, data: { ...detail.data, price: 'abc' } });
    ok('红线：price="abc"（非整数）被拒 400 schema_invalid', res.status === 400 && /price/.test(errMsg(res)), `${res.status} ${errMsg(res)}`);
    show('S3', 'PUT', `/api/assets/${TARGET_ID}${Q} (price="abc")`, res, errMsg(res));

    res = await call('S3', 'PUT', `/api/assets/${TARGET_ID}${Q}`, { project_id: PID, data: draftData });
    const drafted = res.json && res.json.data;
    const draftedData = drafted ? JSON.parse(drafted.data) : null; // PUT 返回原始行（data 为 JSON 字符串）
    ok('PUT /api/assets/:id 200：status=draft，price=1234，stats.max_dc=12', res.status === 200 && drafted && drafted.status === 'draft' && draftedData.price === NEW_PRICE && draftedData['stats.max_dc'] === NEW_MAX_DC, `${res.status} ${brief(drafted && { status: drafted.status })}`);
    show('S3', 'PUT', `/api/assets/${TARGET_ID}${Q}`, res, `status=${drafted && drafted.status} price=${draftedData && draftedData.price} stats.max_dc=${draftedData && draftedData['stats.max_dc']}`);
    ok('红线：PUT 草稿后源文件字节未变（sha256 相同）', sha256(fs.readFileSync(itemsAbs)) === baselineSha);
    res = await call('S3', 'GET', `/api/assets/${TARGET_ID}${Q}`);
    ok('GET 详情确认草稿已入库（status=draft）', res.json.data.status === 'draft' && res.json.data.data.price === NEW_PRICE);
    res = await call('S3', 'GET', `/api/publish/pending-count${Q}&exact=1`);
    ok('GET /api/publish/pending-count?exact=1：pending_count=2（price + stats.max_dc）', res.json.data.pending_count === 2 && res.json.data.draft_count === 1, brief(res.json.data));
    show('S3', 'GET', `/api/publish/pending-count${Q}&exact=1`, res, `draft_count=${res.json.data.draft_count} pending_count=${res.json.data.pending_count}`);
    res = await call('S3', 'GET', `/api/validate${Q}`);
    ok('草稿阶段 GET /api/validate：缓存失效重算（miss），error=0，目标无 drift（草稿不碰源文件）',
      res.header('x-validate-cache') === 'miss' && res.json.data.summary.error === 0 && !res.json.data.issues.some((i) => i.asset_id === TARGET_ID && i.code === 'drift'), `${res.header('x-validate-cache')} ${brief(res.json.data && res.json.data.summary)}`);
    show('S3', 'GET', `/api/validate${Q}`, res, `X-Validate-Cache=${res.header('x-validate-cache')} summary=${brief(res.json.data.summary)}`);

    // ════════ [S4] diff 二次确认（逐文件真实指纹）════════
    console.log('\n[S4] POST /api/publish/diff 二次确认（逐文件真实指纹，只读不写盘）');
    const scope = { project_id: PID, asset_ids: [TARGET_ID], include_prob: false, include_config: false };
    res = await call('S4', 'POST', '/api/publish/diff', scope);
    const d1 = res.json && res.json.data;
    const f1 = d1 && d1.files && d1.files[0];
    ok('POST /api/publish/diff 200：仅 1 个文件 original/items.json、total_changes=2、blocked=[]、removed_in_source=[]',
      res.status === 200 && d1 && d1.files.length === 1 && f1.path === ITEMS_REL && d1.total_changes === 2 && d1.blocked.length === 0 && d1.removed_in_source.length === 0, `${res.status} ${brief(d1)}`);
    ok('逐文件真实指纹 = 源文件独立复算（indent 2sp / LF / 无尾换行 / 无 BOM）',
      f1 && eq(f1.fingerprint, fpMod.detectFingerprint(fs.readFileSync(itemsAbs, 'utf8'))) && eq(f1.fingerprint, baselineFp) && f1.fingerprint_desc === baselineFpDesc && f1.fingerprint_reason === null, brief(f1 && f1.fingerprint));
    ok('字段 diff：price 1000→1234、stats.max_dc 9→12（old→new，不带 data 整包）',
      f1 && f1.changes.length === 1 && f1.changes[0].changes.length === 2 && eq(f1.changes[0].changes.map((c) => [c.field, c.old, c.new]), [['price', 1000, NEW_PRICE], ['stats.max_dc', 9, NEW_MAX_DC]]) && !('data' in f1.changes[0]), brief(f1 && f1.changes));
    ok('diff 不写盘：源文件 sha256 仍等于基线', sha256(fs.readFileSync(itemsAbs)) === baselineSha);
    const diffCache1 = res.header('x-diff-cache');
    show('S4', 'POST', '/api/publish/diff', res, `X-Diff-Cache=${diffCache1} files=${brief(d1 && d1.files.map((f) => f.path))} fingerprint=${f1 && f1.fingerprint_desc} changes=${brief(f1 && f1.changes[0].changes.map((c) => `${c.field}: ${c.old}→${c.new}`))}`);
    res = await call('S4', 'POST', '/api/publish/diff', scope);
    ok('同 scope 再 diff 命中缓存（X-Diff-Cache: hit）', res.header('x-diff-cache') === 'hit' && eq(res.json.data.files[0].changes, d1.files[0].changes));
    res = await call('S4', 'GET', `/api/publish/diff${Q}&asset_ids=${encodeURIComponent(JSON.stringify([TARGET_ID]))}`);
    ok('GET /api/publish/diff?asset_ids=[id] 与 POST 同口径', res.status === 200 && res.json.data.total_changes === 2 && eq(res.json.data.files[0].fingerprint, baselineFp));
    res = await call('S4', 'GET', `/api/publish/fingerprints${Q}&asset_ids=${encodeURIComponent(JSON.stringify([TARGET_ID]))}`);
    ok('GET /api/publish/fingerprints：只读端点给出同一真实指纹', res.status === 200 && res.json.data.files.length === 1 && res.json.data.files[0].fingerprint_desc === baselineFpDesc && res.json.data.unavailable === 0);

    // ════════ [S5] 发布写回 + 格式指纹 + 游戏侧读取规则 ════════
    console.log('\n[S5] 发布写回（POST /api/publish）→ 核对格式指纹与游戏侧读取规则');
    res = await call('S5', 'POST', '/api/publish', scope);
    const pub = res.json && res.json.data;
    ok('POST /api/publish 200：job_id=pub_*、stats.files=1、backup_dir 存在',
      res.status === 200 && pub && /^pub_/.test(pub.job_id) && pub.stats && pub.stats.files === 1 && !!pub.backup_dir, `${res.status} ${brief(pub)}`);
    const JOB1 = pub && pub.job_id;
    show('S5', 'POST', '/api/publish', res, `job_id=${JOB1} stats=${brief(pub && pub.stats)} backup_dir=${pub && pub.backup_dir}`);
    const afterBuf = fs.readFileSync(itemsAbs);
    const afterText = afterBuf.toString('utf8');
    const afterSha = sha256(afterBuf);
    ok('发布后格式指纹零漂移（indent / eol / 尾换行 / BOM 与基线逐项相等）', eq(fpMod.detectFingerprint(afterText), baselineFp), JSON.stringify(fpMod.detectFingerprint(afterText)));
    const afterJson = JSON.parse(afterText.replace(/^\uFEFF/, ''));
    ok('目标条目已写回：price=1234、stats.max_dc=12（stats 仍为嵌套对象，未被平铺）',
      afterJson.items[TARGET_KEY].price === NEW_PRICE && afterJson.items[TARGET_KEY].stats.max_dc === NEW_MAX_DC && !('stats.max_dc' in afterJson.items[TARGET_KEY]), brief(afterJson.items[TARGET_KEY].stats));
    ok('非目标条目与根节点 meta / equipment_categories / orphan_stats 语义零变化', KEEP_KEYS.filter((k) => k !== TARGET_KEY).every((k) => eq(afterJson.items[k], smallJson.items[k])) && eq(afterJson.meta, smallJson.meta) && eq(afterJson.equipment_categories, smallJson.equipment_categories) && eq(afterJson.orphan_stats, smallJson.orphan_stats));
    // 字节级：归属登记 §3 验收要求「仅被改字段那一行有差异」；实测 publisher 用 JSON.stringify 重写会把 N.0 浮点字面量写成 N（AB-064，open；此处如实计数不掩盖）
    const bl = baselineText.split('\n'); const al = afterText.split('\n');
    const changed = []; const n = Math.max(bl.length, al.length);
    for (let i = 0; i < n; i++) if (bl[i] !== al[i]) changed.push(i);
    ok('目标字段行已变化（price / stats.max_dc 两行）', bl.length === al.length && changed.filter((i) => /"(price|max_dc)": /.test(bl[i])).length === 2, `changed=${changed.length}`);
    const nonTargetByteChurn = changed.length - 2;
    ok(`字节级改动有界：${changed.length} 行 = 目标 2 行 + N.0 浮点字面量重排 ${nonTargetByteChurn} 行（≤ 源内 N.0 行数 ${floatLiteralLines}；AB-064）`,
      nonTargetByteChurn >= 0 && nonTargetByteChurn <= floatLiteralLines, `changed=${changed.length} floatLiteralLines=${floatLiteralLines}`);
    if (nonTargetByteChurn > 0) console.log(`  [观察] 写回把 ${nonTargetByteChurn} 行 N.0 浮点字面量重排为 N（非目标条目字节变化；语义不变，游戏侧 float() 读取不受影响）—— 与归属登记 §3「仅被改字段那一行有差异」不符，已登记 AB-064`);
    console.log(`  · 发布后 sha256=${afterSha.slice(0, 16)}…  变化行=${changed.length}`);

    // 游戏侧读取规则核对（规则以 g_original_monster_table.gd 源码锚定）
    const readerSrc = fs.readFileSync(realReader, 'utf8');
    ok('游戏侧读取规则锚定：g_original_monster_table.gd 仍为 ITEM_PATH=original/items.json + 按 item_id 入索引',
      readerSrc.includes('const ITEM_PATH := "res://resources/data/original/items.json"') && readerSrc.includes('item.get("item_id", "")') && readerSrc.includes('.get("items", {})'));
    const g0 = gameLoadItems(baselineText); const g1 = gameLoadItems(afterText);
    ok('游戏侧读取规则（镜像 _load_items）：根为 Dictionary、items 全部为 Dictionary、无空 item_id 被跳过',
      g1.ok && g1.total === KEEP_KEYS.length && g1.skipped === 0 && Object.keys(g1.indexed).length === KEEP_KEYS.length, brief({ ok: g1.ok, total: g1.total, skipped: g1.skipped }));
    ok('游戏侧可按 runtime_id 取到新值：get_item("original_176").price=1234、stats.max_dc=12', g1.indexed.original_176 && g1.indexed.original_176.price === NEW_PRICE && g1.indexed.original_176.stats.max_dc === NEW_MAX_DC);
    ok('非目标条目在游戏侧索引中与发布前逐条相等', KEEP_KEYS.every((k) => k === TARGET_KEY || eq(g1.indexed[smallJson.items[k].item_id], g0.indexed[smallJson.items[k].item_id])));

    res = await call('S5', 'GET', `/api/assets/${TARGET_ID}${Q}`);
    const pubDetail = res.json.data;
    ok('台账已同步：status=published、source_hash=发布后文件哈希、entry_hash=按新文件条目重算',
      pubDetail.status === 'published' && pubDetail.source_hash === afterSha && pubDetail.entry_hash === srcMod.entryHash(afterJson.items[TARGET_KEY]), brief({ status: pubDetail.status, src: pubDetail.source_hash && pubDetail.source_hash.slice(0, 12), ent: pubDetail.entry_hash && pubDetail.entry_hash.slice(0, 12) }));
    // 同文件其它条目：source_hash/entry_hash 按新文件重算（R1：不误报 drift）——直接查临时项目库核对
    const dbMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/db.js')).href); // 与服务同进程同模块实例
    const tdb = dbMod.getDb({ id: PID, path: PROJECT_PATH });
    const sibRows = tdb.prepare('SELECT id, biz_key, source_hash, entry_hash FROM asset WHERE project_id = ? AND category = ?').all(PID, 'original_item');
    ok('同文件其它 11 条 entry_hash/source_hash 同步刷新（同发布文件哈希，不误报 drift，R1）',
      sibRows.length === KEEP_KEYS.length && sibRows.every((row) => row.source_hash === afterSha && row.entry_hash === srcMod.entryHash(afterJson.items[row.biz_key])),
      brief(sibRows.map((r) => [r.biz_key, String(r.entry_hash).slice(0, 8)])));
    // 备份与 manifest
    const bakDir = path.join(PROJECT_PATH, ...pub.backup_dir.split('/'));
    const manifest = JSON.parse(fs.readFileSync(path.join(bakDir, 'manifest.json'), 'utf8'));
    ok('发布备份：manifest.json 记录 before/after hash 与格式指纹，.bak 内容 = 发布前原文',
      manifest.job_id === JOB1 && manifest.files.length === 1 && manifest.files[0].before_hash === baselineSha && manifest.files[0].after_hash === afterSha && manifest.files[0].fingerprint === baselineFpDesc
      && sha256(fs.readFileSync(path.join(bakDir, manifest.files[0].backup))) === baselineSha, brief(manifest.files));
    show('S5', '—', `${pub.backup_dir}/manifest.json`, { status: 200 }, `before=${baselineSha.slice(0, 12)} after=${afterSha.slice(0, 12)} fingerprint=${manifest.files[0].fingerprint}`);
    res = await call('S5', 'GET', `/api/publish/jobs${Q}`);
    const jobRow = res.json.data.find((j) => j.id === JOB1);
    ok('GET /api/publish/jobs：本次发布 status=done', jobRow && jobRow.status === 'done', brief(jobRow && jobRow.status));
    // 回归钩子：临时项目没有 resources/data/sim → 如实 skipped
    let verify = null;
    for (let i = 0; i < 50; i++) {
      res = await call('S5', 'GET', `/api/publish/jobs${Q}`);
      const row = res.json.data.find((j) => j.id === JOB1);
      verify = row && row.verify;
      if (verify && !['pending', 'running'].includes(row.verify_status)) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    ok('发布后回归钩子如实 skipped（临时项目无 resources/data/sim 场景），不伪装 passed',
      verify && /没有可运行的场景/.test(verify.reason || ''), brief(verify));
    show('S5', 'GET', `/api/publish/jobs${Q}`, res, `status=${jobRow && jobRow.status} verify_status=${res.json.data.find((j) => j.id === JOB1) && res.json.data.find((j) => j.id === JOB1).verify_status} reason=${brief(verify && verify.reason)}`);
    res = await call('S5', 'GET', `/api/projects/${PID}/change-log${Q}&limit=5`);
    ok('变更留痕：change_log 含 publish 记录', res.status === 200 && res.json.data.some((c) => c.entity === 'publish' && c.action === 'publish' && c.entity_id === JOB1), brief(res.json && res.json.data && res.json.data.map((c) => c.action)));

    // ════════ [S6] 校验 ════════
    console.log('\n[S6] GET /api/validate 校验（发布后）');
    res = await call('S6', 'GET', `/api/validate${Q}`);
    const v1 = res.json.data;
    ok('发布后 GET /api/validate：缓存失效重算（miss）、error=0、无 drift / source_missing',
      res.header('x-validate-cache') === 'miss' && v1.summary.error === 0 && !v1.issues.some((i) => i.code === 'drift' || i.code === 'source_missing'), `${res.header('x-validate-cache')} ${brief(v1.summary)}`);
    ok('发布未引入任何新问题（issue 集合与基线相等）', eq(v1.issues, v0.issues), `before=${v0.issues.length} after=${v1.issues.length}`);
    ok('X-Validate-Cache：发布后首次校验为 miss（缓存随写盘失效）', res.header('x-validate-cache') === 'miss');
    res = await call('S6', 'GET', `/api/validate${Q}&category=original_item&severity=error`);
    ok('按 severity=error 过滤：total=0', res.json.data.total === 0 && Array.isArray(res.json.data.issues) && res.json.data.issues.length === 0);
    res = await call('S6', 'GET', `/api/validate/gaps${Q}`);
    ok('GET /api/validate/gaps 200', res.status === 200 && res.json.data && typeof res.json.data === 'object');

    // ════════ [S7] 回滚 ════════
    console.log('\n[S7] 回滚（POST /api/publish/:id/rollback → rollbackPublish）');
    res = await call('S7', 'POST', `/api/publish/${JOB1}/rollback${Q}`, {});
    const rb = res.json && res.json.data;
    ok('POST /api/publish/:id/rollback 200：restored 含目标文件、reverted 含目标资产',
      res.status === 200 && rb && rb.restored.some((r) => r.path === ITEMS_REL && r.hash === baselineSha) && rb.reverted.some((r) => r.id === TARGET_ID), `${res.status} ${brief(rb)}`);
    show('S7', 'POST', `/api/publish/${JOB1}/rollback${Q}`, res, `restored=${brief(rb && rb.restored)} reverted=${brief(rb && rb.reverted)}`);
    const rbBuf = fs.readFileSync(itemsAbs);
    ok('回滚后源文件与发布前逐字节相等（Buffer.equals）', rbBuf.equals(baseline));
    ok('回滚后格式指纹还原', eq(fpMod.detectFingerprint(rbBuf.toString('utf8')), baselineFp));
    res = await call('S7', 'GET', `/api/assets/${TARGET_ID}${Q}`);
    const rbDetail = res.json.data;
    ok('台账同步还原：status=draft、price=1000、stats.max_dc=9、source_hash/entry_hash 与还原文件一致',
      rbDetail.status === 'draft' && rbDetail.data.price === 1000 && rbDetail.data['stats.max_dc'] === 9 && rbDetail.source_hash === baselineSha && rbDetail.entry_hash === srcMod.entryHash(smallJson.items[TARGET_KEY]), brief({ status: rbDetail.status, price: rbDetail.data.price }));
    res = await call('S7', 'POST', '/api/publish/diff', scope);
    ok('回滚后 diff=0（files=[]、total_changes=0）', res.status === 200 && res.json.data.files.length === 0 && res.json.data.total_changes === 0, brief(res.json && res.json.data));
    show('S7', 'POST', '/api/publish/diff', res, `files=${res.json.data.files.length} total_changes=${res.json.data.total_changes}`);
    res = await call('S7', 'GET', `/api/publish/pending-count${Q}&exact=1`);
    ok('回滚后 pending-count?exact=1 → pending_count=0', res.json.data.pending_count === 0, brief(res.json.data));
    const draftCountAfterRb = res.json.data.draft_count;
    console.log(`  [观察] 回滚后资产状态置 draft（内容=文件）：非精确徽标 draft_count=${draftCountAfterRb}，精确 diff=0 —— 重新发布或再导入一次即消除`);
    show('S7', 'GET', `/api/publish/pending-count${Q}&exact=1`, res, `draft_count=${draftCountAfterRb} pending_count=${res.json.data.pending_count}`);
    res = await call('S7', 'GET', `/api/publish/jobs${Q}`);
    ok('GET /api/publish/jobs：该发布 status=rolled_back', res.json.data.find((j) => j.id === JOB1).status === 'rolled_back');

    // ════════ [S8] 进阶：外部漂移时回滚被拒（恢复点演示）════════
    console.log('\n[S8] 进阶：发布后源文件被外部改动 → 回滚被拒 → 恢复点');
    res = await call('S8', 'PUT', `/api/assets/${TARGET_ID}${Q}`, { project_id: PID, data: { ...rbDetail.data, price: 2222 } });
    ok('第二次改值草稿（price=2222）', res.status === 200 && res.json.data.status === 'draft' && JSON.parse(res.json.data.data).price === 2222);
    res = await call('S8', 'POST', '/api/publish', scope);
    const JOB2 = res.json.data && res.json.data.job_id;
    ok('第二次发布 200', res.status === 200 && /^pub_/.test(JOB2 || ''), `${res.status} ${errMsg(res)}`);
    const pub2Text = fs.readFileSync(itemsAbs, 'utf8');
    show('S8', 'POST', '/api/publish', res, `job_id=${JOB2}`);
    // 模拟外部工具（Godot / 编辑器）改了另一条
    const extJson = JSON.parse(pub2Text); extJson.items['126'].price = 999;
    fs.writeFileSync(itemsAbs, fpMod.serializeWithFingerprint(extJson, fpMod.detectFingerprint(pub2Text)), 'utf8');
    const extSha = sha256(fs.readFileSync(itemsAbs));
    res = await call('S8', 'POST', `/api/publish/${JOB2}/rollback${Q}`, {});
    ok('回滚被拒（409 rollback_conflict，结构化 conflicts/external_backup_dir，消息含「回滚被拒绝」与 force=true 提示）',
      res.status === 409 && res.json && res.json.code === 'rollback_conflict' && /回滚被拒绝/.test(errMsg(res)) && /external_/.test(errMsg(res)) && /force=true/.test(errMsg(res))
      && Array.isArray(res.json.conflicts) && res.json.conflicts.length === 1 && /^\.asset-board\/file_backups\/external_/.test(res.json.external_backup_dir || ''),
      `${res.status} ${errMsg(res)}`);
    ok('被拒时源文件未被覆盖（仍为外部版本）', sha256(fs.readFileSync(itemsAbs)) === extSha);
    const fbRoot = path.join(PROJECT_PATH, '.asset-board', 'file_backups');
    const extDirs = fs.readdirSync(fbRoot).filter((d) => d.startsWith('external_'));
    ok('外部版本已留档：file_backups/external_*/manifest.json（kind=external_drift）', extDirs.length === 1 && JSON.parse(fs.readFileSync(path.join(fbRoot, extDirs[0], 'manifest.json'), 'utf8')).kind === 'external_drift', brief(extDirs));
    show('S8', 'POST', `/api/publish/${JOB2}/rollback${Q}`, res, `code=${res.json && res.json.code} conflicts=${res.json && res.json.conflicts && res.json.conflicts.length} external_backup_dir=${res.json && res.json.external_backup_dir}`);
    // 恢复点：手工从本次发布备份还原文件（备份目录与 manifest 可查），再导入让台账以文件为准
    res = await call('S8', 'GET', `/api/publish/jobs${Q}`);
    const job2Row = res.json.data.find((j) => j.id === JOB2);
    const job2BackupDir = fs.readdirSync(fbRoot).filter((d) => d.endsWith('_' + JOB2.slice(-8)) && !d.startsWith('external_'));
    const man2 = JSON.parse(fs.readFileSync(path.join(fbRoot, job2BackupDir[0], 'manifest.json'), 'utf8'));
    fs.copyFileSync(path.join(fbRoot, job2BackupDir[0], man2.files[0].backup), itemsAbs);
    ok('恢复点：从发布备份 .bak 手工还原后，文件 = 第二次发布前内容（price=1000），发布记录仍 done', JSON.parse(fs.readFileSync(itemsAbs, 'utf8')).items[TARGET_KEY].price === 1000 && job2Row.status === 'done');
    res = await call('S8', 'POST', '/api/publish/diff', scope);
    ok('手工还原文件后台账仍是 2222 草稿 → diff 如实显示 1 处待发布（台账 vs 文件不掩盖）', res.json.data.total_changes === 1, brief(res.json && res.json.data));
    show('S8', 'POST', '/api/publish/diff', res, `total_changes=${res.json.data.total_changes}（台账 2222 vs 文件 1000）`);
    res = await call('S8', 'POST', `/api/import${Q}`, { categories: ['original_item'] });
    ok('恢复点：POST /api/import 以文件为准重导入成功（无错误）', res.status === 200 && res.json.data.errors.length === 0, `${res.status} ${brief(res.json && res.json.data && res.json.data.by_category)}`);
    show('S8', 'POST', `/api/import${Q}`, res, `updated=${res.json && res.json.data && res.json.data.by_category && res.json.data.by_category.original_item.updated}`);
    res = await call('S8', 'GET', `/api/assets/${TARGET_ID}${Q}`);
    ok('重导入后台账 data 回到文件值（price=1000、stats.max_dc=9）', res.json.data.data.price === 1000 && res.json.data.data['stats.max_dc'] === 9, brief(res.json.data && res.json.data.data && { price: res.json.data.data.price, dc: res.json.data.data['stats.max_dc'] }));
    res = await call('S8', 'POST', '/api/publish/diff', scope);
    ok('重新导入后 diff=0', res.json.data.total_changes === 0, brief(res.json && res.json.data));

    // ════════ [S8b] 进阶：外部漂移时显式 force=true 覆盖回滚（AB-063 路由透传）════════
    console.log('\n[S8b] 进阶：外部漂移 → 409 → 显式 force=true 覆盖回滚（外部版本先留档）');
    res = await call('S8b', 'PUT', `/api/assets/${TARGET_ID}${Q}`, { project_id: PID, data: { ...detail.data, price: 3333 } });
    ok('第三次改值草稿（price=3333）', res.status === 200 && res.json.data.status === 'draft' && JSON.parse(res.json.data.data).price === 3333);
    res = await call('S8b', 'POST', '/api/publish', scope);
    const JOB3 = res.json.data && res.json.data.job_id;
    ok('第三次发布 200', res.status === 200 && /^pub_/.test(JOB3 || ''), `${res.status} ${errMsg(res)}`);
    const pub3Text = fs.readFileSync(itemsAbs, 'utf8');
    const ext3Json = JSON.parse(pub3Text); ext3Json.items['126'].price = 777;
    fs.writeFileSync(itemsAbs, fpMod.serializeWithFingerprint(ext3Json, fpMod.detectFingerprint(pub3Text)), 'utf8');
    res = await call('S8b', 'POST', `/api/publish/${JOB3}/rollback${Q}`, {});
    ok('未带 force 的回滚被拒（409）', res.status === 409 && res.json && res.json.code === 'rollback_conflict', `${res.status} ${errMsg(res)}`);
    show('S8b', 'POST', `/api/publish/${JOB3}/rollback${Q} (无 force)`, res, `code=${res.json && res.json.code}`);
    res = await call('S8b', 'POST', `/api/publish/${JOB3}/rollback${Q}`, { force: true });
    const fr = res.json && res.json.data;
    ok('force=true 覆盖回滚 200：force_override=true、external_backup_dir 留档、restored 哈希=基线（price=1000 版本）',
      res.status === 200 && fr && fr.force_override === true && /^\.asset-board\/file_backups\/external_/.test(fr.external_backup_dir || '') && fr.restored.some((r) => r.path === ITEMS_REL && r.hash === baselineSha),
      `${res.status} ${brief(fr)} ${errMsg(res)}`);
    show('S8b', 'POST', `/api/publish/${JOB3}/rollback${Q} (force=true)`, res, `force_override=${fr && fr.force_override} external_backup_dir=${fr && fr.external_backup_dir} restored=${brief(fr && fr.restored)}`);
    ok('force 回滚后源文件逐字节还原为基线（格式指纹还原）', fs.readFileSync(itemsAbs).equals(baseline) && eq(fpMod.detectFingerprint(fs.readFileSync(itemsAbs, 'utf8')), baselineFp));
    res = await call('S8b', 'GET', `/api/assets/${TARGET_ID}${Q}`);
    ok('force 回滚后台账回到基线值（price=1000、stats.max_dc=9）', res.json.data.data.price === 1000 && res.json.data.data['stats.max_dc'] === 9, brief(res.json.data && res.json.data.data && { price: res.json.data.data.price }));
    res = await call('S8b', 'POST', '/api/publish/diff', scope);
    ok('force 回滚后 diff=0', res.json.data.total_changes === 0, brief(res.json && res.json.data));
    show('S8b', 'POST', '/api/publish/diff', res, `files=${res.json.data.files.length} total_changes=${res.json.data.total_changes}`);

    // ════════ [S9] 零写入复核 ════════
    console.log('\n[S9] 真实库与游戏仓零写入复核（mtime / size / sha256 与 [S0] 基线比对）');
    for (const g of before) {
      const now = g.soft ? snapSoft(g.file) : snap(g.file);
      const same = now.exists === g.snap.exists && (!now.exists || (now.mtimeMs === g.snap.mtimeMs && now.size === g.snap.size && (g.soft || now.sha === g.snap.sha)));
      if (g.hard) ok(`${g.name}：零变化`, same, JSON.stringify({ before: g.snap, after: now }));
      else console.log(`  · ${g.name}（共享文件，只记录不判定）：${same ? '未变' : `有变化（活服务 / 其它会话活动）size ${g.snap.size}→${now.size}`}`);
    }
    ok('真实注册库里没有临时项目（隔离生效）', (() => { try { return !fs.readFileSync(realRegistry).includes(Buffer.from(PROJECT_PATH)); } catch { return false; } })());
  } finally {
    // 收尾：关服务、关临时库、清理临时目录（尽力而为，失败只记录）
    try { server.closeAllConnections && server.closeAllConnections(); } catch { /* noop */ }
    await new Promise((resolve) => server.close(resolve));
    // 关闭本项目句柄与注册库句柄（registry 为模块级 DatabaseSync，不关则 Windows 上临时目录删不掉）
    try {
      const dbMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/db.js')).href);
      for (const r of dbMod.regAll('SELECT id FROM project')) dbMod.closeDb(r.id);
      try { dbMod.registry.close(); } catch { /* noop */ }
    } catch { /* noop */ }
    let cleaned = true;
    try { fs.rmSync(PROJECT_PATH, { recursive: true, force: true }); } catch { cleaned = false; }
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { cleaned = false; }
    try { if (cleaned) fs.rmdirSync(TMP_ROOT); } catch { /* noop */ }
    console.log(`  · 临时目录${cleaned ? '已清理' : '部分保留（Windows 文件句柄）：' + TMP_ROOT}`);
    try {
      const outDir = path.join(REPO, 'temp', 'e2e-drill');
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(path.join(outDir, 'trace.json'), JSON.stringify({ port: PORT, pass, fail, trace }, null, 2), 'utf8');
      console.log(`  · 命令/响应摘要：${path.join(outDir, 'trace.json')}`);
    } catch { /* noop */ }
  }

  console.log(`\n[BP] 结果：通过 ${pass} / 失败 ${fail}`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error('[BP] 演练异常退出：', e && e.stack || e); process.exit(1); });
