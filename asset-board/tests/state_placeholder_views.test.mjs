// tests/state_placeholder_views.test.mjs — 会话 CX（AB-PLAN-118 / AB-REQ-122 / A224 / AB-070）
// CF 六态占位基座（StatePlaceholder.vue + stateModels.js）在 10 个核心视图落地验证
//
// 覆盖：
//  [CX-0] 红线基线：10 视图存在；CF 基座与禁改文件（stateModels.js / StatePlaceholder.vue / main.js /
//         router.js / App.vue）sha256 与开工基线一致（未改）；端口 5198 互斥（占用 exit 2，不换端口）。
//  [CX-1] 静态契约（10 视图）：
//         - @vue/compiler-sfc 真实编译（parse 0 错 + compileScript + compileTemplate 0 错）；
//         - 按需 import StatePlaceholder.vue + stateModels（STATE / STATE_TEXT / stateFromError / errorText）；
//         - 7 个列表/看板视图：loading / error(retry=load) / empty(STATE_TEXT) / readonly_blocked 四态接线，
//           readonly_blocked 走动态 read_only 口径（/api/categories/:key/editor 或 readOnlyInfo），不硬编码分类；
//         - 3 个系统视图：error / offline / forbidden（errorState=stateFromError(loadError)）三态 + 重试；
//         - 发布页另补 readonly_blocked 与 409 冲突提示（publish_conflict / rollback_conflict），两步发布红线不变；
//         - 零外部图片（无 http(s):// 资源 / 无 <img>）；STATE_TEXT 统一来源、无本地副本、占位标题一律绑定；
//         - 既有卡片/筛选/分页/missingFilter/深链交互标记零回归。
//  [CX-2] 隔离服务（server/src/index.js 自起，端口 5198，os.tmpdir() 临时数据/项目）：
//         - 只读态数据源实测：monster / equip_set editor read_only=true → 视图 readonly_blocked 有真实数据；
//         - api.js 真实错误对象（apiError 401/403/500/409 + TypeError Failed to fetch / timeout）→
//           stateFromError / STATE_TEXT / errorText 与视图占位文案一致（无权限访问 / 网络连接已断开 / 加载失败）；
//         - 空库真实接口驱动空态：domain/items|monsters|maps|sets|npcs、quests/chain、configs、change-log、
//           POST /publish/diff 均 200 且零数据（发布只读 diff、不触发写回）。
//  红线：不写真实项目库/游戏仓（跑前跑后 registry.db 快照比对）；不重启 5280/5180；不改 CF 基座与禁改文件。
// 用法：node asset-board/tests/state_placeholder_views.test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');                       // asset-board/
const REPO = path.resolve(ROOT, '..');                       // 仓库根
const WEB = path.join(ROOT, 'web', 'src');
const PORT = Number(process.env.STATE_PLACEHOLDER_PORT || 5198);
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── 隔离 env：必须在 import 任何 server 模块之前设置 ──
const TMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-state-views-'));
const DATA_DIR = path.join(TMP_ROOT, 'data');
const PROJECT_PATH = path.join(TMP_ROOT, 'proj');
delete process.env.ASSETBOARD_TOKEN;
process.env.ASSETBOARD_DATA_DIR = DATA_DIR;
process.env.ASSETBOARD_SAVE_DIR = path.join(DATA_DIR, 'saves');
process.env.PORT = String(PORT);
process.env.HOST = '127.0.0.1';

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const sha256File = (file) => sha256(fs.readFileSync(file));
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const brief = (v, n = 180) => { const s = typeof v === 'string' ? v : JSON.stringify(v); return s && s.length > n ? s.slice(0, n) + '…' : String(s); };

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};

const VIEWS = [
  'ItemList', 'MonsterList', 'MapList', 'SetList', 'CatalogList', 'QuestBoard', 'NpcBoard',
  'Publish', 'Configs', 'Logs',
];
const LIST_VIEWS = ['ItemList', 'MonsterList', 'MapList', 'SetList', 'CatalogList', 'QuestBoard', 'NpcBoard'];
const SYSTEM_VIEWS = ['Publish', 'Configs', 'Logs'];

// CF 基座 + 禁止改动文件基线（plan-118 开工时 sha256；后续若合法变更由新计划更新基线）
const BASELINE_SHA = {
  'web/src/lib/stateModels.js': '1d7ad4842f89ce43e5f4ecfcbce46719552f51950ceab5a4f4a56b392ad53785',
  'web/src/components/StatePlaceholder.vue': '1d13a1eca0d487a50f04ad07a7b5486eb80e539b8bd60990338eea35060522ca',
  'web/src/main.js': 'fe4af0368c2f325e2ec6dc25547313ecd2931a0c38ef88dd422f6a927acc1d83',
  'web/src/router.js': '53015cc1a5ed435000c1bf931655a77c6c94b30abb0dad77dc7232fa7ded801c',
  'web/src/App.vue': '3808c7bb4b7be49337e19233dea01e1cef0c4e6d03861ad494bfbb69819328ed',
};

const EXPECTED_STATE_TEXT = {
  empty: '暂无数据',
  loading: '加载中…',
  error: '加载失败',
  forbidden: '无权限访问',
  readonly_blocked: '只读浏览',
  offline: '网络连接已断开',
};
const EXPECTED_STATES = ['empty', 'loading', 'error', 'forbidden', 'readonly_blocked', 'offline'];

// 每视图既有交互/入口标记（零回归静态契约）
const KEEP_MARKERS = {
  ItemList: ['/domain/items', '<CardGrid', '<el-table', ':empty-text="empty.title"', ':empty-hint="empty.hint"',
    '只看缺图', 'group-tabs', '/assets/batch', 'AssetCreateDialog', 'resolveDetailAsset', 'route.query.detail'],
  MonsterList: ['/domain/monsters', '<CardGrid', '<el-table', 'bossOnly', 'missing', 'resolveDetailAsset', ':empty-text="empty.title"'],
  MapList: ['/domain/maps', 'spawn', '<CardGrid', '<el-table', 'safe', 'lvMin', ':empty-text="empty.title"', 'MapDetailPanel', 'route.query.detail'],
  SetList: ['/domain/sets', '<CardGrid', '<el-table', 'data-testid="sets-summary"', '只看缺图（{{ missingCount }}）',
    'missingOnly', "from '../lib/missingFilter.js'", 'countMissing', 'filterMissing', 'resetFilters', 'missingOnly.value = false;'],
  CatalogList: ['/assets', 'v-if="view === \'card\'"', '<template v-else>', ':empty-text="emptyText"', ':empty-hint="emptyHint"',
    'catalogCard', 'resolveReadOnly', '只看缺图（{{ missingCount }}）', 'missingOnly', "from '../lib/missingFilter.js'",
    'route.query.missing', 'read_only'],
  QuestBoard: ['/quests/chain', '<CardGrid', 'quest-graph-layout', 'QuestGraph', 'openQuickEdit', 'route.query.detail', '新增任务'],
  NpcBoard: ['/domain/npcs', '<CardGrid', 'route.query.detail', 'NpcDetailPanel', '只看缺图'],
  Publish: ['/publish/diff', '/publish/jobs', "api('/publish', { method: 'POST'", '/publish/${row.id}/verify',
    '/publish/${row.id}/rollback', 'buildPublishConfirmText', 'removedConfirmText', 'buildPublishScope', 'allowRestore',
    'ElMessageBox.confirm', 'FINGERPRINT_NOTE', 'blockedGroups', '只读 / 禁止写回分类', 'formatJobStats', 'route.query.asset'],
  Configs: ['/configs?limit=500', '// <pure-helpers>', 'filterConfigs', 'groupOptionsOf', 'formatConfigValue',
    'groupInfoOf', 'labelOf', 'descriptionOf', 'openPreview', '只读预览', 'row.writable === true', "endsWith('.tres')", '/history', '/rollback'],
  Logs: ['/change-log?limit=', '/change-log/entities', 'el-date-picker', 'v-model="action"', 'v-model="entity"',
    'v-model="keyword"', 'dateRange', '@row-click="selectRow"', 'summarizeChanges', 'selectedDiff', 'el-pagination', '@click="load"'],
};

// 只读态动态数据源标记（不硬编码分类清单）
const READONLY_SOURCE_MARKERS = {
  ItemList: ['isInlineEditBlocked', 'inlineReadOnly', 'original_item'],
  MonsterList: ["'/categories/monster/editor'", 'isInlineEditBlocked'],
  MapList: ['isInlineEditBlocked', '/categories/${key}/editor'],
  SetList: ["'/categories/equip_set/editor'", 'isInlineEditBlocked'],
  CatalogList: ['readOnlyInfo.value.readOnly', 'resolveReadOnly'],
  QuestBoard: ["'/categories/quest/editor'", 'isInlineEditBlocked'],
  NpcBoard: ["'/categories/npc/editor'", 'isInlineEditBlocked'],
};

function viewText(name) {
  return fs.readFileSync(path.join(WEB, 'views', `${name}.vue`), 'utf8');
}

// 提取模板里的 <StatePlaceholder ...> / <StatePlaceholder ... /> 块
function placeholderBlocks(src) {
  const out = [];
  const re = /<StatePlaceholder\b[\s\S]*?(?:\/>|>[\s\S]*?<\/StatePlaceholder>)/g;
  let m;
  while ((m = re.exec(src))) out.push(m[0]);
  return out;
}

async function main() {
  console.log(`[CX] state_placeholder_views — 端口 ${PORT}，临时目录 ${TMP_ROOT}`);

  const stateMod = await import(pathToFileURL(path.join(WEB, 'lib', 'stateModels.js')).href);
  const inlineMod = await import(pathToFileURL(path.join(WEB, 'lib', 'inlineEdit.js')).href);
  const apiMod = await import(pathToFileURL(path.join(WEB, 'api.js')).href);
  const { STATE, STATE_TEXT, stateFromError, errorText } = stateMod;
  const { isInlineEditBlocked } = inlineMod;
  const { apiError } = apiMod;

  // ════════ [CX-0] 红线基线 ════════
  console.log('\n[CX-0] 基线：10 视图存在 / CF 基座与禁改文件未改 / 端口互斥');
  ok('10 个核心视图文件存在', VIEWS.every((v) => fs.existsSync(path.join(WEB, 'views', `${v}.vue`))));
  const changed = [];
  for (const [rel, expect] of Object.entries(BASELINE_SHA)) {
    const abs = path.join(ROOT, rel);
    const got = fs.existsSync(abs) ? sha256File(abs) : '';
    if (got !== expect) changed.push(`${rel}(${got.slice(0, 12)})`);
  }
  ok('CF 基座与禁改文件零改动（stateModels / StatePlaceholder / main / router / App）', changed.length === 0, changed.join(', '));
  ok('STATE_TEXT 六态文案与基线一致', eq(STATE_TEXT, EXPECTED_STATE_TEXT) && eq(Object.values(STATE), EXPECTED_STATES),
    brief(STATE_TEXT));

  // 端口互斥：被占用直接 exit 2，不换端口绕过
  const busy = await fetch(BASE + '/api/health').then((r) => r.status).catch(() => 0);
  if (busy) { console.error(`端口 ${PORT} 已被占用（/api/health → ${busy}），按门禁约定退出：不换端口绕过`); process.exit(2); }

  // ════════ [CX-1] 静态契约（10 视图）════════
  console.log('\n[CX-1] 静态契约：编译 + 六态接线 + STATE_TEXT 统一 + 零外部图片 + 既有交互零回归');
  const require = createRequire(import.meta.url);
  const sfc = require(path.join(ROOT, 'web', 'node_modules', '@vue', 'compiler-sfc', 'dist', 'compiler-sfc.cjs.js'));
  ok('compiler-sfc 可用（真实编译校验）', !!(sfc && typeof sfc.parse === 'function' && typeof sfc.compileScript === 'function'));

  for (const name of VIEWS) {
    const src = viewText(name);
    // 1. 真实编译
    const parsed = sfc.parse(src, { filename: `${name}.vue` });
    let scriptOk = true; let scriptErr = '';
    try {
      const s = sfc.compileScript(parsed.descriptor, { id: `cx-${name}` });
      if (!s || !s.content) { scriptOk = false; scriptErr = 'empty script'; }
    } catch (e) { scriptOk = false; scriptErr = String(e && e.message || e).slice(0, 160); }
    let tplOk = true; let tplErr = '';
    if (parsed.descriptor.template) {
      try {
        const t = sfc.compileTemplate({ source: parsed.descriptor.template.content, filename: `${name}.vue`, id: `cx-${name}`, compilerOptions: {} });
        if (t.errors && t.errors.length) { tplOk = false; tplErr = t.errors.map((e) => e.message || String(e)).join('; ').slice(0, 160); }
      } catch (e) { tplOk = false; tplErr = String(e && e.message || e).slice(0, 160); }
    }
    ok(`${name}：SFC 编译通过（parse/script/template 0 错）`, parsed.errors.length === 0 && scriptOk && tplOk,
      `parse=${parsed.errors.length} ${scriptErr} ${tplErr}`);

    // 2. 基座 import + STATE_TEXT 统一
    ok(`${name}：import StatePlaceholder.vue 与 stateModels`,
      /import\s+StatePlaceholder\s+from\s+'\.\.\/components\/StatePlaceholder\.vue'/.test(src)
      && /import\s*\{[^}]*\bSTATE\b[^}]*\bSTATE_TEXT\b[^}]*\}\s*from\s*'\.\.\/lib\/stateModels\.js'/.test(src.replace(/\r?\n/g, ' '))
      && /\bstateFromError\b/.test(src) && /\berrorText\b/.test(src));
    ok(`${name}：未本地重定义 STATE_TEXT，占位标题一律绑定 STATE_TEXT（不散写文案）`,
      !/const\s+STATE_TEXT\s*=/.test(src) && !/let\s+STATE_TEXT\s*=/.test(src)
      && /STATE_TEXT\[/.test(src) && !/<StatePlaceholder[^>]*\stitle="/.test(src));

    // 3. 占位块契约（全部 :state 绑定，无静态 state；retry 绑定 @retry）
    const blocks = placeholderBlocks(src);
    ok(`${name}：StatePlaceholder 块均绑定 :state（无静态 state 字面量）`,
      blocks.length > 0 && blocks.every((b) => /:state="/.test(b) && !/\sstate="(empty|loading|error|forbidden|readonly_blocked|offline)"/.test(b)),
      `blocks=${blocks.length}`);

    // 4. 六态接线
    if (LIST_VIEWS.includes(name)) {
      ok(`${name}：四态齐全（loading / error(retry) / empty / readonly_blocked）`,
        blocks.some((b) => b.includes(':state="STATE.LOADING"') && b.includes('STATE_TEXT[STATE.LOADING]'))
        && blocks.some((b) => b.includes(':state="errorState"') && b.includes(':error="errorText(loadError)"') && b.includes(':retry="true"') && b.includes('@retry="load"'))
        && blocks.some((b) => b.includes(':state="STATE.EMPTY"') && b.includes('STATE_TEXT[STATE.EMPTY]'))
        && blocks.some((b) => b.includes(':state="STATE.READONLY_BLOCKED"') && b.includes('STATE_TEXT[STATE.READONLY_BLOCKED]')));
      ok(`${name}：错误态跟踪 loadError（load 开头清空 / catch 写入 / stateFromError 映射）`,
        /const\s+loadError\s*=\s*ref\(null\)/.test(src) && /loadError\.value\s*=\s*null/.test(src)
        && /loadError\.value\s*=\s*e\b/.test(src) && /stateFromError\(loadError\.value\)/.test(src)
        && /STATE_TEXT\[errorState\.value\]\s*\|\|\s*STATE_TEXT\[STATE\.ERROR\]/.test(src));
      const rm = READONLY_SOURCE_MARKERS[name];
      ok(`${name}：readonly_blocked 走动态只读口径（${rm.join(' / ')}）`,
        rm.every((x) => src.includes(x)) && /STATE\.READONLY_BLOCKED/.test(src));
    } else {
      ok(`${name}：error / offline / forbidden 三态齐备（stateFromError 映射 + 可重试）`,
        blocks.some((b) => b.includes(':state="errorState"') && b.includes(':error="errorText(loadError)"') && b.includes(':retry="true"') && b.includes('@retry="load"'))
        && /const\s+loadError\s*=\s*ref\(null\)/.test(src) && /loadError\.value\s*=\s*e\b/.test(src)
        && /stateFromError\(loadError\.value\)/.test(src)
        && /STATE_TEXT\[errorState\.value\]\s*\|\|\s*STATE_TEXT\[STATE\.ERROR\]/.test(src));
    }

    // 5. 零外部图片
    ok(`${name}：零外部图片（无 http(s):// 资源、无 <img>）`,
      !/https?:\/\//i.test(src) && !/<img\b/i.test(src) && !/url\(\s*['"]?(https?:)?\/\//i.test(src));

    // 6. 既有交互零回归
    const miss = KEEP_MARKERS[name].filter((x) => !src.includes(x));
    ok(`${name}：既有卡片/筛选/分页/深链/两步发布等入口标记零回归`, miss.length === 0, miss.join(' | '));
  }

  // 发布页专属：readonly_blocked + 409 冲突提示 + 两步发布红线
  {
    const pub = viewText('Publish');
    const blocks = placeholderBlocks(pub);
    ok('Publish：另补 readonly_blocked（STATE.READONLY_BLOCKED + 只读/禁止写回分类数据源）',
      blocks.some((b) => b.includes(':state="STATE.READONLY_BLOCKED"') && b.includes('STATE_TEXT[STATE.READONLY_BLOCKED]'))
      && /readonlyBlocked\s*=\s*computed/.test(pub) && /scopeBlockedReasons/.test(pub) && /blockedGroups/.test(pub));
    ok('Publish：409 冲突提示接线（publish_conflict / rollback_conflict / 状态码 409 / 不绕过发布互斥）',
      /conflict\s*=\s*ref\(null\)/.test(pub) && /function markConflict\(e\)/.test(pub)
      && /Number\(e\.status\)\s*!==\s*409/.test(pub) && /publish_conflict/.test(pub) && /rollback_conflict/.test(pub)
      && /发布冲突（409）/.test(pub) && /data-conflict="409"/.test(pub)
      && /markConflict\(e\)/.test(pub) && /发布互斥锁/.test(pub));
    ok('Publish：两步发布红线不变（确认框二次确认 → POST /publish → 备份/回滚入口；不自动发布）',
      /async function doPublish/.test(pub) && /buildPublishConfirmText\(/.test(pub)
      && /ElMessageBox\.confirm\(text, '发布确认'/.test(pub) && /allowRestore/.test(pub)
      && !/onMounted\([^)]*doPublish/.test(pub) && !/onMounted\([^)]*publishAll/.test(pub));
  }

  // 系统 3 视图（Configs / Logs）无需 readonly_blocked（按计划仅 error/offline/forbidden）
  ok('Configs / Logs：仅三态（不误加 readonly_blocked 占位）',
    !placeholderBlocks(viewText('Configs')).some((b) => b.includes('READONLY_BLOCKED'))
    && !placeholderBlocks(viewText('Logs')).some((b) => b.includes('READONLY_BLOCKED')));

  // 列表视图 7 个均含状态占位（确保不是只有基座 import）
  ok('7 个列表/看板视图均有 ≥4 个 StatePlaceholder 占位块',
    LIST_VIEWS.every((v) => placeholderBlocks(viewText(v)).length >= 4),
    LIST_VIEWS.map((v) => `${v}=${placeholderBlocks(viewText(v)).length}`).join(' '));

  // ════════ [CX-2] 隔离服务（5198，隔离临时项目）════════
  console.log('\n[CX-2] 隔离服务（5198）：只读态数据源实测 + 错误对象映射 + 空库真实接口驱动空态');
  const registry = path.join(ROOT, 'server', 'data', 'registry.db');
  const snap = (f) => { try { const st = fs.statSync(f); return { exists: true, size: st.size, mtimeMs: st.mtimeMs, sha: sha256File(f) }; } catch { return { exists: false }; } };
  const registryBefore = snap(registry);

  let server = null;
  try {
    server = (await import(pathToFileURL(path.join(ROOT, 'server', 'src', 'index.js')).href)).default;
    let health = null;
    for (let i = 0; i < 80; i++) {
      health = await fetch(BASE + '/api/health').then((r) => r.json()).catch(() => null);
      if (health && health.success === true) break;
      await sleep(100);
    }
    ok('隔离服务自起（server/src/index.js）并就绪', !!(health && health.success === true && health.data && health.data.name === 'asset-board'), brief(health));

    const call = async (method, p, body, extraHeaders = {}) => {
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const r = await fetch(BASE + p, {
            method,
            headers: { 'content-type': 'application/json', ...extraHeaders },
            body: body === undefined ? undefined : JSON.stringify(body),
          });
          const text = await r.text();
          let json = null; try { json = JSON.parse(text); } catch { /* 非 JSON */ }
          return { status: r.status, json, text };
        } catch (e) { if (attempt === 2) throw e; await sleep(150); }
      }
    };

    // 1) 隔离项目 + 只读口径实测
    fs.mkdirSync(PROJECT_PATH, { recursive: true });
    const created = await call('POST', '/api/projects', { name: 'cx-state-views', path: PROJECT_PATH });
    const pid = created.json && created.json.data && created.json.data.id;
    ok('POST /api/projects 创建临时项目', created.status === 200 && !!pid, `${created.status} ${brief(created.json)}`);
    const H = pid ? { 'x-project-id': pid } : {};
    // 隔离项目库仅写入本测试所需的最小 category_def 行（不导入游戏数据）；editor 模型按后端真实口径生成
    if (pid) {
      const dbMod2 = await import(pathToFileURL(path.join(ROOT, 'server', 'src', 'core', 'db.js')).href);
      const pdb = dbMod2.getDb({ id: pid, name: 'cx-state-views', path: PROJECT_PATH });
      const insCat = pdb.prepare(`INSERT OR REPLACE INTO category_def
        (key,name,group_name,id_prefix,key_field,schema_json,list_columns,editor,source_glob,default_source_kind,sort,enabled)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,1)`);
      for (const k of ['monster', 'equip_set', 'item', 'original_item', 'map', 'quest', 'npc']) {
        insCat.run(k, k, 'test', 't', 'id', '[]', '[]', 'generic', '', 'live', 0);
      }
    }

    const monsterEd = await call('GET', '/api/categories/monster/editor', undefined, H);
    const monsterMeta = monsterEd.json && monsterEd.json.data;
    ok('monster editor read_only=true → isInlineEditBlocked 命中 readonly_blocked（MonsterList 占位有真实数据源）',
      monsterEd.status === 200 && !!monsterMeta && monsterMeta.read_only === true
      && isInlineEditBlocked(monsterMeta).blocked === true && String(monsterMeta.read_only_reason || '').length > 0,
      brief(monsterMeta && { read_only: monsterMeta.read_only, reason: String(monsterMeta.read_only_reason || '').slice(0, 30) }));

    const setEd = await call('GET', '/api/categories/equip_set/editor', undefined, H);
    const setMeta = setEd.json && setEd.json.data;
    ok('equip_set editor read_only=true → isInlineEditBlocked 命中 readonly_blocked（SetList 占位有真实数据源）',
      setEd.status === 200 && !!setMeta && setMeta.read_only === true && isInlineEditBlocked(setMeta).blocked === true,
      brief(setMeta && { read_only: setMeta.read_only }));

    const rwKeys = ['item', 'original_item', 'map', 'quest', 'npc'];
    const rwRes = [];
    for (const k of rwKeys) {
      const r = await call('GET', `/api/categories/${k}/editor`, undefined, H);
      const m = r.json && r.json.data;
      const blocked = isInlineEditBlocked(m).blocked;
      rwRes.push({ k, status: r.status, ro: m && m.read_only, blocked });
    }
    ok('item/original_item/map/quest/npc 的 readonly_blocked 严格跟随后端 read_only 布尔字段（动态、不硬编码）',
      rwRes.every((x) => x.status === 200 && typeof x.ro === 'boolean' && x.blocked === (x.ro === true)),
      brief(rwRes));

    // 2) 错误对象映射（apiError 是 api.js 抛出的真实错误形态）
    const e401 = apiError(401, { errors: [{ message: '请先登录' }] });
    const e403 = apiError(403, { errors: [{ message: '只读分类，禁止写回' }] });
    const e500 = apiError(500, { errors: [{ message: '服务内部错误' }] });
    const eNet = new TypeError('Failed to fetch');
    const eTimeout = Object.assign(new Error('timeout'), { name: 'TimeoutError' });
    const e409 = apiError(409, { errors: [{ message: '发布冲突：另一个发布任务正在进行（publish_conflict）' }] });
    const e404 = apiError(404, { errors: [{ message: 'not found' }] });
    const mapOf = (e) => { const st = stateFromError(e); return { state: st, title: STATE_TEXT[st] || STATE_TEXT[STATE.ERROR], error: errorText(e) }; };

    const m401 = mapOf(e401); const m403 = mapOf(e403); const m500 = mapOf(e500);
    const mNet = mapOf(eNet); const mTimeout = mapOf(eTimeout); const m409 = mapOf(e409); const m404 = mapOf(e404);
    ok('401 → forbidden（无权限访问）且 errorText 指向登录令牌', m401.state === 'forbidden' && m401.title === '无权限访问' && /登录令牌/.test(m401.error), brief(m401));
    ok('403 → forbidden（无权限访问）且 errorText 指向无权限', m403.state === 'forbidden' && m403.title === '无权限访问' && /无权限/.test(m403.error), brief(m403));
    ok('500 → error（加载失败）且 errorText 指向服务内部错误', m500.state === 'error' && m500.title === '加载失败' && /服务内部错误/.test(m500.error), brief(m500));
    ok('断网（Failed to fetch）→ offline（网络连接已断开）', mNet.state === 'offline' && mNet.title === '网络连接已断开', brief(mNet));
    ok('超时（timeout）→ offline（网络连接已断开）', mTimeout.state === 'offline' && mTimeout.title === '网络连接已断开', brief(mTimeout));
    ok('409 冲突错误保留 status=409 与中文原因（Publish markConflict 依据 status===409 归类）',
      e409.status === 409 && /发布冲突/.test(e409.message) && m409.state === 'error', brief({ status: e409.status, msg: e409.message }));
    ok('404 → empty（资源不存在视同空态）', m404.state === 'empty' && m404.title === '暂无数据', brief(m404));

    // 3) 真实 HTTP 404（未知接口）→ 映射为 empty
    const nf = await call('GET', '/api/__no_such_endpoint__');
    ok('真实 HTTP 未知接口 404 → apiError 映射 empty（不误报加载失败）',
      nf.status === 404 && mapOf(apiError(nf.status, nf.json || {})).state === 'empty', `status=${nf.status}`);

    // 4) 空库真实接口驱动 empty 态（7 列表 + 3 系统页读取的数据源均 200 且零数据）
    const itemsRes = await call('GET', '/api/domain/items?limit=1', undefined, H);
    const monRes = await call('GET', '/api/domain/monsters?limit=1', undefined, H);
    const mapRes = await call('GET', '/api/domain/maps?limit=1', undefined, H);
    const setRes = await call('GET', '/api/domain/sets?limit=1', undefined, H);
    const npcRes = await call('GET', '/api/domain/npcs?limit=1', undefined, H);
    const questRes = await call('GET', '/api/quests/chain', undefined, H);
    const questOk = questRes.status === 200 && !!questRes.json && questRes.json.success === true
      && Array.isArray(((questRes.json.data || {}).quests)) && questRes.json.data.quests.length === 0;
    const emptyDomains = [
      ['items', itemsRes], ['monsters', monRes], ['maps', mapRes], ['sets', setRes], ['npcs', npcRes],
    ];
    ok('空库 domain/items|monsters|maps|sets|npcs 均 200 且 total=0/items=[]（驱动 !items.length 空态）',
      emptyDomains.every(([, r]) => r.status === 200 && r.json && r.json.success === true && r.json.data
        && Number(r.json.data.total) === 0 && Array.isArray(r.json.data.items) && r.json.data.items.length === 0),
      brief(emptyDomains.map(([k, r]) => `${k}:${r.status}/${r.json && r.json.data && r.json.data.total}`)));
    ok('空库 /api/quests/chain 200 且 quests=[]（驱动 QuestBoard 空态）', questOk, brief(questRes.json));

    const cfgRes = await call('GET', '/api/configs?limit=500', undefined, H);
    ok('Configs 数据源 /api/configs?limit=500 200 且返回 {items:[]} 列表（视图消费 d.items）',
      cfgRes.status === 200 && cfgRes.json && cfgRes.json.success === true && cfgRes.json.data
      && Array.isArray(cfgRes.json.data.items),
      `${cfgRes.status} ${brief(cfgRes.json)}`);
    const logRes = await call('GET', `/api/projects/${pid}/change-log?limit=10`, undefined, H);
    const entsRes = await call('GET', `/api/projects/${pid}/change-log/entities`, undefined, H);
    ok('Logs 数据源 change-log / entities 200（空项目返回空列表）',
      logRes.status === 200 && logRes.json && logRes.json.success === true && Array.isArray(logRes.json.data)
      && entsRes.status === 200 && entsRes.json && entsRes.json.success === true && Array.isArray(entsRes.json.data),
      `${logRes.status}/${entsRes.status}`);

    const diffRes = await call('POST', '/api/publish/diff', {}, H);
    const diffData = diffRes.json && diffRes.json.data;
    ok('Publish 只读 diff（POST /api/publish/diff）200 且 total_changes=0（空态；未触发写回）',
      diffRes.status === 200 && !!diffData && Number(diffData.total_changes) === 0 && Array.isArray(diffData.files) && diffData.files.length === 0,
      brief(diffData && { total_changes: diffData.total_changes, files: (diffData.files || []).length }));
    const jobsRes = await call('GET', '/api/publish/jobs', undefined, H);
    ok('Publish 发布记录 /api/publish/jobs 200（只读 GET）', jobsRes.status === 200 && jobsRes.json && jobsRes.json.success === true, `${jobsRes.status}`);
  } finally {
    if (server) {
      try { server.closeAllConnections && server.closeAllConnections(); } catch { /* noop */ }
      await new Promise((resolve) => server.close(resolve));
      try {
        const dbMod = await import(pathToFileURL(path.join(ROOT, 'server', 'src', 'core', 'db.js')).href);
        for (const r of dbMod.regAll('SELECT id FROM project')) dbMod.closeDb(r.id);
        try { dbMod.registry.close(); } catch { /* noop */ }
      } catch { /* noop */ }
    }
  }

  // 真实注册库零写入复核
  const registryAfter = snap(registry);
  ok('真实注册库 server/data/registry.db 零写入（mtime/size/sha256）',
    registryBefore.exists === registryAfter.exists && registryBefore.size === registryAfter.size
    && registryBefore.mtimeMs === registryAfter.mtimeMs && registryBefore.sha === registryAfter.sha,
    brief({ before: registryBefore.sha && registryBefore.sha.slice(0, 12), after: registryAfter.sha && registryAfter.sha.slice(0, 12) }));

  // 清理临时目录 + 留执行摘要
  let cleaned = true;
  for (const d of [PROJECT_PATH, DATA_DIR]) {
    try { fs.rmSync(d, { recursive: true, force: true }); } catch { cleaned = false; }
  }
  try { fs.rmSync(TMP_ROOT, { recursive: true, force: true }); } catch { cleaned = false; }
  console.log(`  · 临时目录${cleaned ? '已清理' : '部分保留（Windows 句柄）：' + TMP_ROOT}`);
  try {
    const outDir = path.join(REPO, 'temp', 'state-placeholder-views');
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'result.json'), JSON.stringify({
      plan: 'AB-PLAN-118', req: 'AB-REQ-122', acceptance: 'A224', bug: 'AB-070', port: PORT, pass, fail,
      views: VIEWS, mode: 'static+isolated-service',
    }, null, 2), 'utf8');
  } catch { /* noop */ }

  console.log(`\n[CX] 结果：通过 ${pass} / 失败 ${fail}`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error('[CX] 异常退出：', (e && e.stack) || e); process.exit(1); });
