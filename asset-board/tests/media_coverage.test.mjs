// tests/media_coverage.test.mjs — AB-PLAN-34（会话 P）：素材中心覆盖度与缺图归因看板（AB-REQ-38 / A140）
// 用法：node tests/media_coverage.test.mjs    （自起临时服务，端口 5285，独立临时夹具；真实游戏仓只读）
// 覆盖 TC-34-01..05：覆盖度纯函数复算、51 条 missing_media 归因、清单导出格式、既有浏览不倒退、页面源码接线。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MISSING_REASONS, REASON_META, COVERAGE_GROUPS, REVIEW_BASELINE, MISSING_MEDIA_NOTICE,
  normalizeReason, reasonLabel, reasonDesc, attributionLabel, faceName, faceNameIndex, fmtRate,
  evalAssetCoverage, coverageForGroup, parseResPath, buildMissingMedia, filterMissingMedia,
  csvEscape, missingMediaToCsv, missingMediaToText, buildCoverage, byCategoryText,
  MISSING_MEDIA_CSV_HEADER,
} from '../web/src/lib/mediaCoverage.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PORT = Number(process.env.MEDIA_COVERAGE_TEST_PORT || 5285);
const BASE = `http://127.0.0.1:${PORT}`;
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LIB_FILE = path.join(ROOT, 'web', 'src', 'lib', 'mediaCoverage.js');
const VIEW_FILE = path.join(ROOT, 'web', 'src', 'views', 'Media.vue');

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};

const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));

function readOriginalItems() {
  const raw = readJson(path.join(SOURCE_PROJECT, 'resources/data/original/items.json'));
  const lst = raw.items || raw;
  return Array.isArray(lst) ? lst : Object.values(lst);
}
function readOriginalMonsters() {
  const raw = readJson(path.join(SOURCE_PROJECT, 'resources/data/original/monsters.json'));
  const lst = raw.monsters || raw;
  return Array.isArray(lst) ? lst : Object.values(lst);
}
function readOriginalNpcs() {
  const raw = readJson(path.join(SOURCE_PROJECT, 'resources/data/original/npcs.json'));
  const lst = raw.npcs || raw;
  return Array.isArray(lst) ? lst : Object.values(lst);
}

async function main() {
  // ══════════════════════════════════════════════════════════════════
  // A. 纯函数（不依赖服务）
  // ══════════════════════════════════════════════════════════════════
  console.log('── A. 纯函数：原因归一 / 覆盖度模型 / 缺图归因与导出 ──');

  // TC-34-01 原因归一
  ok('TC-34-01 四种原因原样归一', MISSING_REASONS.every((r) => normalizeReason(r) === r) && MISSING_REASONS.length === 4,
    JSON.stringify(MISSING_REASONS));
  ok('TC-34-01 未知/空原因归一为 unknown', normalizeReason('') === 'unknown' && normalizeReason(null) === 'unknown' && normalizeReason('no_image') === 'unknown');
  ok('TC-34-01 原因中文标签与说明齐备', reasonLabel('no_icon') === '图标缺失' && reasonLabel('no_face') === '头像缺失'
    && reasonLabel('no_atlas') === '图集缺失' && reasonLabel('missing_media') === '引用文件缺失'
    && Object.keys(REASON_META).length === 4 && reasonDesc('missing_media').includes('不存在'));
  ok('TC-34-01 未命中归因文案两类', attributionLabel('source_missing') === '源数据缺失' && attributionLabel('index_miss') === '索引未命中/文件缺失' && attributionLabel('') === '');
  ok('TC-34-01 覆盖率格式', fmtRate(1496, 1599) === '93.6%' && fmtRate(109, 109) === '100.0%' && fmtRate(0, 0) === '—' && fmtRate(0, 410) === '0.0%');

  // 头像文件名口径
  ok('TC-34-01 faceName 补零 6 位', faceName(56) === 'frame_000056' && faceName('2') === 'frame_000002' && faceName(0) === 'frame_000000');
  ok('TC-34-01 faceName 非法值返回空', faceName('') === '' && faceName(null) === '' && faceName('abc') === '' && faceName(-1) === '');
  const fidx = faceNameIndex([
    { meta: { group: 'npc_face', name: 'frame_000001' } },
    { meta: { group: 'monster_face', name: 'frame_000002' } },
    { meta: { group: 'item_icon', name: 'x' } },
  ]);
  ok('TC-34-01 faceNameIndex 按 group 分桶', fidx.npc_face.has('frame_000001') && !fidx.npc_face.has('frame_000002')
    && fidx.monster_face.has('frame_000002') && fidx.npc_face.size === 1 && fidx.monster_face.size === 1);

  // 分组定义
  const gOf = (k) => COVERAGE_GROUPS.find((g) => g.key === k);
  ok('TC-34-01 分组覆盖 道具/怪物/NPC/技能/地图 且原因正确',
    gOf('original_item').reason === 'no_icon' && gOf('item').reason === 'no_icon' && gOf('skill').reason === 'no_icon'
    && gOf('original_monster').reason === 'no_face' && gOf('original_npc').reason === 'no_face' && gOf('npc').reason === 'no_face'
    && gOf('map').reason === 'no_atlas' && COVERAGE_GROUPS.length === 7);
  ok('TC-34-01 评审基线登记齐 7 组', Object.keys(REVIEW_BASELINE).length === 7
    && REVIEW_BASELINE.original_item.hit === 1496 && REVIEW_BASELINE.original_item.total === 1599
    && REVIEW_BASELINE.original_monster.hit === 43 && REVIEW_BASELINE.original_monster.total === 410
    && REVIEW_BASELINE.original_npc.hit === 99 && REVIEW_BASELINE.original_npc.total === 170
    && REVIEW_BASELINE.skill.hit === 109 && REVIEW_BASELINE.skill.total === 109);

  // evalAssetCoverage / coverageForGroup
  const gIcon = { key: 'original_item', label: '道具图标', layer: 'R 层', reason: 'no_icon', sourceField: 'image' };
  ok('TC-34-01 preview_path 非空即命中', evalAssetCoverage(gIcon, { preview_path: 'assets/ui/icons/item_store/store_1.png', cols: { image: 1 } }).hit === true);
  ok('TC-34-01 image 为空判源数据缺失', (() => { const r = evalAssetCoverage(gIcon, { preview_path: '', cols: { image: null } }); return r.hit === false && r.reason === 'no_icon' && r.attribution === 'source_missing'; })());
  ok('TC-34-01 image 有值但无文件判索引未命中', (() => { const r = evalAssetCoverage(gIcon, { preview_path: '', cols: { image: 99 } }); return r.hit === false && r.reason === 'no_icon' && r.attribution === 'index_miss'; })());
  const gNpcR = { key: 'original_npc', label: 'NPC 头像', layer: 'R 层', reason: 'no_face', sourceField: 'image', faceFromMedia: true };
  const npcCtx = { npcFaces: new Set(['frame_000056']) };
  ok('TC-34-01 R 层 NPC 头像按 media 文件名命中', evalAssetCoverage(gNpcR, { preview_path: '', cols: { image: 56 } }, npcCtx).hit === true);
  ok('TC-34-01 R 层 NPC 头像未命中判索引未命中', (() => { const r = evalAssetCoverage(gNpcR, { preview_path: '', cols: { image: 57 } }, npcCtx); return r.hit === false && r.reason === 'no_face' && r.attribution === 'index_miss'; })());
  ok('TC-34-01 R 层 NPC 头像无 image 判源数据缺失', (() => { const r = evalAssetCoverage(gNpcR, { preview_path: '', cols: { image: '' } }, npcCtx); return r.hit === false && r.attribution === 'source_missing'; })());
  const grp = coverageForGroup(gIcon, [
    { biz_key: '1', preview_path: 'a.png', cols: { image: 1 } },
    { biz_key: '2', preview_path: '', cols: { image: 2 } },
    { biz_key: '3', preview_path: '', cols: { image: null } },
    { biz_key: '4', preview_path: '', cols: { image: 4 } },
    { biz_key: '5', preview_path: '', cols: { image: 5 } },
  ]);
  ok('TC-34-01 分组统计 hit/missing/rate', grp.hit === 1 && grp.total === 5 && grp.missing === 4 && grp.rateText === '20.0%', JSON.stringify(grp));
  ok('TC-34-01 分组归因计数正确', grp.attribution.source_missing === 1 && grp.attribution.index_miss === 3, JSON.stringify(grp.attribution));
  ok('TC-34-01 缺图样本最多 3 条且只含编号', grp.samples.length === 3 && grp.samples.every((s) => typeof s.biz_key === 'string' && s.name === ''), JSON.stringify(grp.samples));
  ok('TC-34-01 分组基线与真实不一致时如实标 false', grp.baselineOk === false && grp.baseline.hit === 1496);
  const grpUnknown = coverageForGroup({ key: 'zzz', label: 'x', layer: 'x', reason: 'no_icon', sourceField: 'image' }, []);
  ok('TC-34-01 未登记基线的分组 baseline=null 且不除零', grpUnknown.baseline === null && grpUnknown.baselineOk === null && grpUnknown.rateText === '—');

  // parseResPath / buildMissingMedia
  ok('TC-34-02 parseResPath 提取 res:// 路径',
    parseResPath('引用的文件不存在：res://resources/data/cards/icons/card_9001.png') === 'res://resources/data/cards/icons/card_9001.png'
    && parseResPath('引用的文件不存在：res://resources/data/divination/icons/fortune_9101.png，请补齐') === 'res://resources/data/divination/icons/fortune_9101.png'
    && parseResPath('没有路径') === '' && parseResPath(null) === '');
  const issuesFixture = [
    { severity: 'warn', code: 'missing_media', category: 'card', biz_key: '9001', field: 'icon', asset_id: 'a1', message: '引用的文件不存在：res://resources/data/cards/icons/card_9001.png' },
    { severity: 'warn', code: 'missing_media', category: 'card', biz_key: '9002', field: 'icon', asset_id: 'a2', message: '引用的文件不存在：res://resources/data/cards/icons/card_9002.png' },
    { severity: 'warn', code: 'missing_media', category: 'divination', biz_key: '9101', field: 'icon', asset_id: 'a3', message: '引用的文件不存在：res://resources/data/divination/icons/fortune_9101.png' },
    { severity: 'error', code: 'dangling_ref', category: 'quest', biz_key: 'q_main_01_01', field: 'giver_npc', asset_id: 'a4', message: '引用的 npc:npc_guard 不存在' },
  ];
  const mmFix = buildMissingMedia(issuesFixture);
  ok('TC-34-02 只收 missing_media 不收 dangling_ref', mmFix.total === 3 && mmFix.rows.length === 3 && mmFix.rows.every((r) => r.reason === 'missing_media'));
  ok('TC-34-02 分类/字段汇总正确', mmFix.byCategory.card === 2 && mmFix.byCategory.divination === 1 && mmFix.byField.icon === 3 && mmFix.byReason.missing_media === 3);
  ok('TC-34-02 行内保留 biz_key 与原始 res:// 路径', mmFix.rows[0].biz_key === '9001' && mmFix.rows[0].res_path === 'res://resources/data/cards/icons/card_9001.png' && mmFix.rows[2].res_path.endsWith('fortune_9101.png'));
  ok('TC-34-02 byCategoryText 文案', byCategoryText({ card: 49, divination: 2 }) === 'card 49 · divination 2' && byCategoryText({}) === '无');

  // 筛选
  ok('TC-34-02 按分类筛选', filterMissingMedia(mmFix.rows, { category: 'card' }).length === 2 && filterMissingMedia(mmFix.rows, { category: 'divination' }).length === 1);
  ok('TC-34-02 按原因筛选（归一后比较）', filterMissingMedia(mmFix.rows, { reason: 'missing_media' }).length === 3 && filterMissingMedia(mmFix.rows, { reason: 'no_icon' }).length === 0);
  ok('TC-34-02 组合筛选 + 关键字', filterMissingMedia(mmFix.rows, { category: 'card', q: '9002' }).length === 1
    && filterMissingMedia(mmFix.rows, { q: 'FORTUNE_9101' }).length === 1
    && filterMissingMedia(mmFix.rows, { q: '不存在的东西' }).length === 0
    && filterMissingMedia(mmFix.rows, {}).length === 3);

  // 导出
  ok('TC-34-03 csvEscape 转义逗号/引号/换行', csvEscape('a,b') === '"a,b"' && csvEscape('say "hi"') === '"say ""hi"""' && csvEscape('l1\nl2') === '"l1\nl2"' && csvEscape(null) === '');
  const csv = missingMediaToCsv(mmFix.rows);
  ok('TC-34-03 CSV 带 BOM + CRLF + 表头', csv.startsWith('\uFEFF') && csv.includes('\r\n') && csv.replace(/^\uFEFF/, '').split('\r\n')[0] === MISSING_MEDIA_CSV_HEADER.join(','));
  const csvLines = csv.replace(/^\uFEFF/, '').trimEnd().split('\r\n');
  ok('TC-34-03 CSV 行数 = 1 表头 + 3 数据行', csvLines.length === 4, `got=${csvLines.length}`);
  ok('TC-34-03 CSV 行内容含分类/biz_key/原始路径/原因', csvLines[1].includes('card,9001,icon,missing_media,res://resources/data/cards/icons/card_9001.png,a1'), csvLines[1]);
  ok('TC-34-03 CSV 导出与筛选一致（只导 card = 1 表头 + 2 行）', missingMediaToCsv(filterMissingMedia(mmFix.rows, { category: 'card' })).replace(/^\uFEFF/, '').trimEnd().split('\r\n').length === 3);
  const txt = missingMediaToText(mmFix.rows);
  ok('TC-34-03 复制清单含「不可在本管理台补齐」声明与制表符行', txt.split('\n')[0].includes('不可在本管理台补齐') && txt.split('\n').length === 4
    && txt.split('\n')[1] === 'card\t9001\ticon\tmissing_media\tres://resources/data/cards/icons/card_9001.png', txt.split('\n')[1]);
  ok('TC-34-03 声明文案含只读/不冒充口径', MISSING_MEDIA_NOTICE.includes('不可在本管理台补齐') && MISSING_MEDIA_NOTICE.includes('不新建') && MISSING_MEDIA_NOTICE.includes('冒充'));

  // 总装（合成数据）
  const covFix = buildCoverage({
    assets: {
      original_item: [
        { biz_key: '1', preview_path: 'assets/ui/icons/item_store/store_1.png', cols: { image: 1 } },
        { biz_key: '2', preview_path: '', cols: { image: 2 } },
      ],
      original_npc: [
        { biz_key: '12', preview_path: '', cols: { image: 56 } },
        { biz_key: '13', preview_path: '', cols: { image: 57 } },
      ],
    },
    media: [
      { meta: { group: 'npc_face', name: 'frame_000056' } },
      { meta: { group: 'monster_face', name: 'frame_000002' } },
      { meta: { group: 'item_icon', name: 'x' } },
    ],
    issues: issuesFixture,
  });
  const cg = (k) => covFix.groups.find((g) => g.key === k);
  ok('TC-34-01 buildCoverage 7 组齐全且空组为 0/0', covFix.groups.length === 7 && cg('skill').total === 0 && cg('skill').rateText === '—');
  ok('TC-34-01 buildCoverage 合成数据复算', cg('original_item').hit === 1 && cg('original_item').total === 2
    && cg('original_npc').hit === 1 && cg('original_npc').missing === 1 && cg('original_npc').reason === 'no_face');
  ok('TC-34-01 buildCoverage 合计与素材索引口径', covFix.totals.total === 4 && covFix.totals.hit === 2 && covFix.totals.missing === 2
    && covFix.mediaIndex.total === 3 && covFix.mediaIndex.npc_face === 1 && covFix.mediaIndex.monster_face === 1);
  ok('TC-34-02 buildCoverage 带出 missing_media 汇总', covFix.missingMedia.total === 3 && covFix.missingMedia.byCategory.card === 2);

  // ══════════════════════════════════════════════════════════════════
  // B. 页面源码接线（只读源码断言，不占端口）
  // ══════════════════════════════════════════════════════════════════
  console.log('── B. 页面源码：Media.vue 覆盖度看板 / 缺图归因 / 既有浏览不倒退 ──');
  const libSrc = fs.readFileSync(LIB_FILE, 'utf8');
  const viewSrc = fs.readFileSync(VIEW_FILE, 'utf8');

  ok('TC-34-04 Media.vue 引入 lib/mediaCoverage.js 纯函数', /from '\.\.\/lib\/mediaCoverage\.js'/.test(viewSrc)
    && viewSrc.includes('buildCoverage') && viewSrc.includes('filterMissingMedia') && viewSrc.includes('missingMediaToCsv') && viewSrc.includes('missingMediaToText'));
  ok('TC-34-01 覆盖度数据只来自只读接口', viewSrc.includes("api('/media')") && viewSrc.includes("api('/validate?code=missing_media')")
    && viewSrc.includes("api('/assets' + qs({ category: g.key, columns: COVERAGE_COLUMNS }))") && viewSrc.includes("COVERAGE_COLUMNS = 'image,npc_image,item_id,monster_id,map_pack_id,skill_id'"));
  ok('TC-34-01 页面不发起任何写请求', !/method:\s*'(POST|PUT|PATCH|DELETE)'/i.test(viewSrc) && !/api\([^)]*\{\s*method/.test(viewSrc) && !viewSrc.includes('fetch('));
  ok('TC-34-01 看板展示 命中/总数/覆盖率/缺图原因', viewSrc.includes('{{ g.hit }}') && viewSrc.includes('{{ g.total }}') && viewSrc.includes('{{ g.rateText }}')
    && viewSrc.includes('{{ g.reason }}') && viewSrc.includes('缺图 {{ g.missing }}'));
  ok('TC-34-01 看板缺图占位只标原因不冒充', viewSrc.includes('class="ph"') && viewSrc.includes('缺图占位 ·') && viewSrc.includes('ph__icon')
    && !/img[^>]+:src="[^"]*(placeholder|fallback|default)[^"]*"/i.test(viewSrc));
  ok('TC-34-01 网格加载失败显式占位 load_error', viewSrc.includes('@error="broken[m.id] = true"') && viewSrc.includes('缺图 · load_error') && viewSrc.includes('v-if="!broken[m.id]"'));
  ok('TC-34-02 缺图归因卡片：筛选/复制/导出/声明', viewSrc.includes('v-model="mmCategory"') && viewSrc.includes('v-model="mmReason"') && viewSrc.includes('v-model="mmQ"')
    && viewSrc.includes('复制清单') && viewSrc.includes('导出 CSV') && viewSrc.includes('MISSING_MEDIA_NOTICE')
    && viewSrc.includes('row.res_path') && viewSrc.includes('prop="biz_key"') && viewSrc.includes('missing_media-'));
  ok('TC-34-03 导出走本地 Blob 下载（不改游戏仓）', viewSrc.includes('new Blob(') && viewSrc.includes('a.download = filename') && !viewSrc.includes('FormData'));
  ok('TC-34-04 既有 kind/group/q 浏览与分页保留', viewSrc.includes('v-model="kind"') && viewSrc.includes('v-model="group"') && viewSrc.includes('v-model="q"')
    && viewSrc.includes('el-pagination') && viewSrc.includes('api(\'/media\' + qs({ kind: kind.value, group: group.value, q: q.value, page: page.value, limit: limit.value }))'));
  ok('TC-34-04 F 的 skill_icon 筛选保留', viewSrc.includes('<el-option label="技能图标 skill_icon" value="skill_icon" />') && viewSrc.includes('value="item_icon"'));
  ok('TC-34-04 F 的帧动画预览保留（/media/frames + 动作切换 + 逐帧 + fps）', viewSrc.includes("api('/media/frames?path='")
    && viewSrc.includes('switchAction') && viewSrc.includes('stepFrame') && viewSrc.includes('anim.fps')
    && viewSrc.includes('async function loadFrames') && viewSrc.includes('watch(preview'));
  ok('TC-34-04 加载覆盖度不阻塞素材浏览', /onMounted\(\(\) => \{ load\(\); loadCoverage\(\); \}\)/.test(viewSrc) && viewSrc.includes('covError'));
  ok('TC-34-01 lib 纯函数无 Vue/DOM/网络依赖', !/from 'vue'|document\.|window\.|fetch\(|import .*api\.js/.test(libSrc) && libSrc.includes('export function buildCoverage'));
  ok('TC-34-01 lib 声明四类原因与只读口径', libSrc.includes("MISSING_REASONS = ['no_icon', 'no_face', 'no_atlas', 'missing_media']") && libSrc.includes('禁止回退到其他图片冒充'));

  // ══════════════════════════════════════════════════════════════════
  // C. 真实数据只读核对（临时服务 5285 + 临时项目夹具）
  // ══════════════════════════════════════════════════════════════════
  console.log('── C. 真实数据只读核对（临时服务 ' + PORT + '）──');
  const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-mediacov-'));
  const TMP_PROJECT = path.join(DATA_DIR, 'proj');
  fs.mkdirSync(path.join(TMP_PROJECT, 'resources'), { recursive: true });
  fs.cpSync(path.join(SOURCE_PROJECT, 'resources', 'data'), path.join(TMP_PROJECT, 'resources', 'data'), { recursive: true });
  try { fs.symlinkSync(path.join(SOURCE_PROJECT, 'assets'), path.join(TMP_PROJECT, 'assets'), process.platform === 'win32' ? 'junction' : 'dir'); } catch { /* noop */ }
  fs.mkdirSync(path.join(TMP_PROJECT, 'scripts', 'core'), { recursive: true });
  fs.copyFileSync(path.join(SOURCE_PROJECT, 'scripts', 'core', 'g_original_monster_table.gd'), path.join(TMP_PROJECT, 'scripts', 'core', 'g_original_monster_table.gd'));

  const srv = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(ROOT, 'server'),
    env: { ...process.env, PORT: String(PORT), ASSETBOARD_DATA_DIR: DATA_DIR, ASSETBOARD_SAVE_DIR: path.join(DATA_DIR, 'saves') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let srvLog = '';
  srv.stdout.on('data', (d) => { srvLog += d; });
  srv.stderr.on('data', (d) => { srvLog += d; });
  const j = async (method, p, body) => {
    const r = await fetch(BASE + p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    let data = null;
    try { data = await r.json(); } catch { data = { success: false, raw: await r.text().catch(() => '') }; }
    return { status: r.status, ...data };
  };
  try {
    let health = null;
    for (let i = 0; i < 80; i++) { try { health = await j('GET', '/api/health'); if (health.success) break; } catch { await sleep(200); } }
    ok('C 临时服务已启动', !!(health && health.success), srvLog.slice(-400));
    if (!health || !health.success) throw new Error('服务未启动：' + srvLog);
    const pr = await j('POST', '/api/projects', { name: 'media-coverage-test', path: TMP_PROJECT });
    const pid = pr.data && pr.data.id;
    ok('C 临时项目登记成功', !!pid, JSON.stringify(pr).slice(0, 300));
    const imp = await j('POST', `/api/projects/${pid}/import`, {});
    ok('C 临时项目全量导入无错误', imp.success === true && Array.isArray(imp.data.errors) && imp.data.errors.length === 0, JSON.stringify(imp.data && imp.data.errors).slice(0, 400));
    const reIdx = await j('POST', `/api/media/index?project=${pid}`, {});
    ok('C POST /api/media/index 成功', reIdx.success === true, JSON.stringify(reIdx).slice(0, 300));

    // —— 与 Media.vue 完全相同的取数路径 ——
    const COLS = 'image,npc_image,item_id,monster_id,map_pack_id,skill_id';
    const mediaRes = await j('GET', `/api/media?project=${pid}`);
    const valRes = await j('GET', `/api/validate?project=${pid}&code=missing_media`);
    const assets = {};
    for (const g of COVERAGE_GROUPS) {
      const r = await j('GET', `/api/assets?project=${pid}&category=${g.key}&columns=${COLS}`);
      assets[g.key] = (r.data && r.data.items) || [];
    }
    ok('C /api/media 返回全部素材', mediaRes.success && mediaRes.data.total === mediaRes.data.items.length && mediaRes.data.total > 1000, `got=${mediaRes.data && mediaRes.data.total}`);
    ok('C /api/validate?code=missing_media 全部返回', valRes.success && valRes.data.issues.every((i) => i.code === 'missing_media') && valRes.data.total === valRes.data.issues.length);

    const cov = buildCoverage({ assets, media: mediaRes.data.items, issues: valRes.data.issues });
    const G = (k) => cov.groups.find((g) => g.key === k);

    // TC-34-01：覆盖度与评审事实一致
    ok('TC-34-01 道具图标（R 层）= 1496/1599', G('original_item').hit === 1496 && G('original_item').total === 1599, `${G('original_item').hit}/${G('original_item').total}`);
    ok('TC-34-01 道具图标（Demo 层）= 180/297', G('item').hit === 180 && G('item').total === 297, `${G('item').hit}/${G('item').total}`);
    ok('TC-34-01 怪物头像（R 层）= 43/410', G('original_monster').hit === 43 && G('original_monster').total === 410, `${G('original_monster').hit}/${G('original_monster').total}`);
    ok('TC-34-01 NPC 头像（R 层）= 99/170', G('original_npc').hit === 99 && G('original_npc').total === 170, `${G('original_npc').hit}/${G('original_npc').total}`);
    ok('TC-34-01 NPC 头像（Demo 层）= 12/47', G('npc').hit === 12 && G('npc').total === 47, `${G('npc').hit}/${G('npc').total}`);
    ok('TC-34-01 技能图标 = 109/109', G('skill').hit === 109 && G('skill').total === 109, `${G('skill').hit}/${G('skill').total}`);
    ok('TC-34-01 地图缩略图 = 48/234（no_atlas 186）', G('map').hit === 48 && G('map').total === 234 && G('map').attribution.index_miss === 182 && G('map').attribution.source_missing === 4,
      `${G('map').hit}/${G('map').total} ${JSON.stringify(G('map').attribution)}`);
    ok('TC-34-01 全部 7 组与复算基线一致', cov.groups.every((g) => g.baselineOk === true), JSON.stringify(cov.groups.filter((g) => !g.baselineOk).map((g) => [g.key, g.hit, g.total])));
    ok('TC-34-01 合计 1987/2866', cov.totals.hit === 1987 && cov.totals.total === 2866 && cov.totals.missing === 879, JSON.stringify(cov.totals));
    ok('TC-34-01 缺图原因归一正确', G('original_item').reason === 'no_icon' && G('original_monster').reason === 'no_face' && G('original_npc').reason === 'no_face' && G('map').reason === 'no_atlas');
    ok('TC-34-01 缺图归因：源数据缺失 vs 索引未命中', G('original_item').attribution.source_missing === 0 && G('original_item').attribution.index_miss === 103
      && G('original_monster').attribution.index_miss === 367 && G('original_npc').attribution.index_miss === 71
      && G('npc').attribution.source_missing === 32 && G('npc').attribution.index_miss === 3,
      JSON.stringify({ i: G('original_item').attribution, m: G('original_monster').attribution, n: G('original_npc').attribution, d: G('npc').attribution }));

    // 独立复算（直接读真实游戏仓源文件，与接口结果交叉验证）
    const origItems = readOriginalItems();
    let itemHit = 0;
    for (const it of origItems) {
      const img = it.image;
      if (img !== undefined && img !== null && img !== '' && fs.existsSync(path.join(SOURCE_PROJECT, `assets/ui/icons/item_store/store_${img}.png`))) itemHit++;
    }
    ok('TC-34-01 独立复算 R 层道具图标 = 1496/1599', itemHit === 1496 && origItems.length === 1599, `${itemHit}/${origItems.length}`);
    const mfRaw = readJson(path.join(SOURCE_PROJECT, 'assets/ui/monster_faces/export-manifest.json'));
    const mfIdx = new Set(mfRaw.frames.filter((f) => fs.existsSync(path.join(SOURCE_PROJECT, 'assets/ui/monster_faces', f.file))).map((f) => Number(f.index)));
    const origMons = readOriginalMonsters();
    let monHit = 0;
    for (const m of origMons) { const n = Number(m.image); if (Number.isFinite(n) && mfIdx.has(n)) monHit++; }
    ok('TC-34-01 独立复算 R 层怪物头像 = 43/410', monHit === 43 && origMons.length === 410, `${monHit}/${origMons.length}`);
    const nfRaw = readJson(path.join(SOURCE_PROJECT, 'assets/ui/npc_faces/export-manifest.json'));
    const nfIdx = new Set(nfRaw.frames.filter((f) => fs.existsSync(path.join(SOURCE_PROJECT, 'assets/ui/npc_faces', f.file))).map((f) => Number(f.index)));
    const origNpcs = readOriginalNpcs();
    let npcHit = 0;
    for (const n of origNpcs) { const v = Number(n.image); if (Number.isFinite(v) && nfIdx.has(v)) npcHit++; }
    ok('TC-34-01 独立复算 R 层 NPC 头像 = 99/170', npcHit === 99 && origNpcs.length === 170, `${npcHit}/${origNpcs.length}`);
    ok('TC-34-01 manifest index 与文件名 frame_<index:06d> 一致', mfRaw.frames.every((f) => f.file === `frame_${String(f.index).padStart(6, '0')}.png`)
      && nfRaw.frames.every((f) => f.file === `frame_${String(f.index).padStart(6, '0')}.png`));

    // TC-34-02：51 条 missing_media 归因
    const mm = cov.missingMedia;
    ok('TC-34-02 missing_media 总数 = 51', mm.total === 51, `got=${mm.total}`);
    ok('TC-34-02 49 card.icon + 2 divination.icon', mm.byCategory.card === 49 && mm.byCategory.divination === 2 && mm.byField.icon === 51 && Object.keys(mm.byCategory).length === 2, JSON.stringify(mm.byCategory));
    ok('TC-34-02 每条都有 biz_key 与原始 res:// 路径', mm.rows.every((r) => r.biz_key && r.res_path.startsWith('res://resources/data/') && r.reason === 'missing_media'));
    ok('TC-34-02 card 路径形如 res://resources/data/cards/icons/card_<biz_key>.png',
      mm.rows.filter((r) => r.category === 'card').every((r) => r.res_path === `res://resources/data/cards/icons/card_${r.biz_key}.png`));
    ok('TC-34-02 divination 两条为 fortune_9101/9102', (() => {
      const d = mm.rows.filter((r) => r.category === 'divination').map((r) => r.res_path).sort();
      return d.length === 2 && d[0] === 'res://resources/data/divination/icons/fortune_9101.png' && d[1] === 'res://resources/data/divination/icons/fortune_9102.png';
    })());
    ok('TC-34-02 51 条在磁盘上确实缺文件（不可在本管理台补齐）', mm.rows.every((r) => !fs.existsSync(path.join(SOURCE_PROJECT, r.res_path.replace(/^res:\/\//, '')))));
    ok('TC-34-02 筛选 card = 49 / divination = 2', filterMissingMedia(mm.rows, { category: 'card' }).length === 49 && filterMissingMedia(mm.rows, { category: 'divination' }).length === 2);
    ok('TC-34-02 原因筛选 missing_media = 51 / 其他原因 = 0', filterMissingMedia(mm.rows, { reason: 'missing_media' }).length === 51 && filterMissingMedia(mm.rows, { reason: 'no_icon' }).length === 0);
    ok('TC-34-02 关键字筛选命中单条', filterMissingMedia(mm.rows, { q: 'card_9001' }).length === 1 && filterMissingMedia(mm.rows, { q: 'fortune_9102' }).length === 1);

    // TC-34-03：导出与页面筛选一致
    const csvAll = missingMediaToCsv(mm.rows);
    const linesAll = csvAll.replace(/^\uFEFF/, '').trimEnd().split('\r\n');
    ok('TC-34-03 导出全量 = 1 表头 + 51 行', linesAll.length === 52 && linesAll[0] === MISSING_MEDIA_CSV_HEADER.join(','), `got=${linesAll.length}`);
    ok('TC-34-03 导出每行 7 列且原因列为 missing_media', linesAll.slice(1).every((l) => l.split(',').length >= 7 && l.includes(',missing_media,res://')));
    const linesCard = missingMediaToCsv(filterMissingMedia(mm.rows, { category: 'card' })).replace(/^\uFEFF/, '').trimEnd().split('\r\n');
    ok('TC-34-03 导出筛选结果 = 1 + 49 行且全为 card', linesCard.length === 50 && linesCard.slice(1).every((l) => l.startsWith('card,')));
    ok('TC-34-03 导出内容含原始路径与 biz_key', linesAll.some((l) => l.includes('9001') && l.includes('res://resources/data/cards/icons/card_9001.png'))
      && linesAll.some((l) => l.includes('9101') && l.includes('res://resources/data/divination/icons/fortune_9101.png')));
    ok('TC-34-03 复制清单 51 行 + 声明行', missingMediaToText(mm.rows).split('\n').length === 52 && missingMediaToText(mm.rows).split('\n')[0].includes('51 条'));

    // 交叉核对：validate summary 与巡检 §4 一致
    ok('C /api/validate summary.by_code.missing_media = 51', valRes.data.summary && valRes.data.summary.by_code && valRes.data.summary.by_code.missing_media === 51, JSON.stringify(valRes.data.summary && valRes.data.summary.by_code));
  } finally {
    try { srv.kill(); } catch { /* noop */ }
    await sleep(300);
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* noop */ }
  }

  console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error('测试异常：', e && e.stack || e); process.exit(1); });
