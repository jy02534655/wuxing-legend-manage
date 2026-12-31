// tests/deadcode_audit.test.mjs — AB-PLAN-58 / A164（会话 AN）：重复实现 / 回退路由 / 归属冲突 / 归口违规只读审计自检
// 用法：node "E:/游戏/我的传奇管理台/asset-board/tests/deadcode_audit.test.mjs"
// 端口 5260：纯源码与报告断言，不绑定端口、不重启 5280、不修改任何业务源码、不写 dev-board 库。
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');       // asset-board
const REPO = path.resolve(ROOT, '..');       // 我的传奇管理台
const SERVER = path.join(ROOT, 'server', 'src');
const WEB = path.join(ROOT, 'web', 'src');
const DOCS = path.join(REPO, 'docs');
const REPORTS = path.join(REPO, 'reports');
const PORT = 5260;
const REPORT = path.join(REPORTS, '技术债与去重清单-2026-12-30.md');
const HANDOVER = path.join(DOCS, '交接-P2-AN到C.md');

const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');
const exists = (...p) => fs.existsSync(path.join(...p));
const git = (args) => execFileSync('git', args, { cwd: REPO, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};

// ── 静态快照：AN-1 审计时点（2026-12-30 15:44–15:47）登记的全部未提交路径 ──
// 并行会话持续提交，故这里核对「报告已登记快照路径」，不因工作区动态增删产生假失败。
const SNAPSHOT_MODIFIED = [
  'asset-board/server/src/index.js',
  'asset-board/server/src/routes/domain.js',
  'asset-board/tests/domain.test.mjs',
  'asset-board/tests/run_all.mjs',
  'docs/交接-P2-AC到C.md',
  'docs/交接-P2-AH到C.md',
  'docs/交接-P2-AJ到C.md',
];
const SNAPSHOT_UNTRACKED = [
  '.loomy-skill-learned-8c06ad03-2a47-45e1-af98-f9adc933-d771ba74-6a3de294ede27ed4/',
  '.loomy-skill-store-12306-0b61ebd7-f45c4eb55ec40caf/',
  '.loomy-skill-store-huashu-desgin-bdbef5f9-4b3d8594456fc6d9/',
  '.workbuddy-ai/',
  'asset-board/server/src/core/paperdoll.js',
  'asset-board/server/src/core/thumbData.js',
  'asset-board/server/src/routes/player.js',
  'asset-board/server/src/routes/search.js',
  'asset-board/tests/fixtures/',
  'asset-board/tests/p2_backend.test.mjs',
  'asset-board/tests/player_catalog.test.mjs',
  'docs/交接-P2-后端到前端.md',
  'reports/方案选型模板.pptx',
  'start.bat.lnk',
];

function main() {
  console.log(`deadcode_audit.test.mjs — AB-PLAN-58 / A164（端口 ${PORT}，只读源码扫描）`);
  ok('A0 技术债清单与交接文档均已落盘', exists(REPORT) && exists(HANDOVER));
  const report = exists(REPORT) ? read(REPORT) : '';
  const handover = exists(HANDOVER) ? read(HANDOVER) : '';
  const domainSrc = read(SERVER, 'routes', 'domain.js');
  const p2OriginalSrc = read(SERVER, 'routes', 'p2Original.js');
  const searchSrc = read(SERVER, 'routes', 'search.js');
  // TD-02 收敛后 p2Search.js 已删除；缺失时按空串参与断言（不再抛 ENOENT）
  const p2SearchSrc = exists(SERVER, 'routes', 'p2Search.js') ? read(SERVER, 'routes', 'p2Search.js') : '';
  const indexSrc = read(SERVER, 'index.js');
  const appSrc = read(WEB, 'App.vue');
  const routerSrc = read(WEB, 'router.js');
  const npcPanelSrc = read(WEB, 'components', 'panels', 'NpcDetailPanel.vue');
  const eHandover = read(DOCS, '交接-P2-E到C.md');
  const fHandover = read(DOCS, '交接-P2-F到C.md');
  const iHandover = read(DOCS, '交接-P2-I到C.md');
  const splitI = read(DOCS, '并行开发分工-追加两会话-任务域与运营工具-2026-12-30.md');
  const splitP2 = read(DOCS, '并行开发分工-P2-角色外观与R层只读-2026-12-30.md');
  const splitAN = read(DOCS, '并行开发分工-交付收口四会话-2026-12-30.md');

  // ── A1：TD-01 domain.js P2 C-6 vs p2Original.js ──
  console.log('\n[A1] TD-01 两份 original-* 实现与字段口径差异');
  const c6Start = domainSrc.indexOf('// ─── P2 C-6：R 层只读视图');
  const c4Start = domainSrc.indexOf('// ─── P2 C-4：地图真缩略图瓦片数据');
  const c6Block = c6Start >= 0 ? domainSrc.slice(c6Start) : '';
  ok('A1.1 domain.js 已删除 P2 C-6 段（TD-01 收敛）且 C-4 段保留', c6Start < 0 && c4Start > 0, `C-4=${c4Start}, C-6=${c6Start}`);
  ok('A1.2 domain.js 不再含 /original-* 路由（唯一实现为 p2Original.js）',
    ['r.get(\'/original-npcs\'', 'r.get(\'/original-npcs/:npcId\'', 'r.get(\'/original-maps\'', 'r.get(\'/original-maps/:mapId\'']
      .every((s) => !c6Block.includes(s)));
  ok('A1.3 p2Original.js 含同路径 4 个 /original-* 路由',
    ['r.get(\'/original-npcs\'', 'r.get(\'/original-npcs/:npcId\'', 'r.get(\'/original-maps\'', 'r.get(\'/original-maps/:mapId\'']
      .every((s) => p2OriginalSrc.includes(s)));
  ok('A1.4 index.js 已挂载 p2OriginalRoutes 且先于 domainRoutes（TD-01 收敛）',
    indexSrc.includes("app.use('/api/domain', p2OriginalRoutes)")
    && indexSrc.indexOf("app.use('/api/domain', p2OriginalRoutes)") < indexSrc.indexOf("app.use('/api/domain', domainRoutes)"));
  const enhancedFields = ['destination_exists', 'item_exists', 'map_exists', 'regions: regionCount', 'meta: { read_only: true'];
  ok('A1.5 p2Original.js 具备 E 交接增强字段',
    enhancedFields.every((s) => p2OriginalSrc.includes(s)), enhancedFields.filter((s) => !p2OriginalSrc.includes(s)).join(', '));
  ok('A1.6 domain.js 的 C-6 辅助函数已随段删除（originalNpcCard/originalMapCard/loadOriginalMapsJson 无残留）',
    !domainSrc.includes('originalNpcCard') && !domainSrc.includes('originalMapCard') && !domainSrc.includes('loadOriginalMapsJson'));
  ok('A1.7 C-4 thumb-data 入口与 getMapThumbData 依赖存在（合并时必须保留）',
    c4Start > 0 && domainSrc.includes("r.get('/maps/:assetId/thumb-data'") && domainSrc.includes("import { getMapThumbData }"));
  ok('A1.8 E 交接 §2 已登记两份实现与字段口径差异',
    eHandover.includes('P2 C-6') && eHandover.includes('destination_exists') && eHandover.includes('item_exists') && eHandover.includes('map_exists') && eHandover.includes('facets.regions'));
  ok('A1.9 报告登记 TD-01 位置/影响/处置/责任会话/阻塞判定与保留 C-4 的精确步骤',
    /TD-01[\s\S]*?是否阻塞 C 集成/.test(report)
    && report.includes('972 行') && report.includes('p2Original.js')
    && report.includes('destination_exists') && report.includes('item_exists') && report.includes('map_exists')
    && report.includes('facets.regions') && report.includes('必须保留') && report.includes('965–970'));
  ok('A1.10 报告给出两份 original-* 的验证命令',
    report.includes('tests/p2_original.test.mjs') && report.includes('tests/p2_backend.test.mjs') && report.includes('tests/run_all.mjs'));

  // ── A2：TD-02 routes/search.js vs routes/p2Search.js + App.vue 回退 ──
  console.log('\n[A2] TD-02 两份 search 实现与 App.vue 条件回退路由');
  ok('A2.1 routes/search.js 为唯一实现（r.get(\'/\')）且 p2Search.js 已删除（TD-02 收敛）',
    searchSrc.includes("r.get('/'") && !exists(SERVER, 'routes', 'p2Search.js'));
  ok('A2.2 index.js 当前挂载旧 searchRoutes 且未挂 p2Search',
    indexSrc.includes("import searchRoutes from './routes/search.js'") && indexSrc.includes("app.use('/api/search', searchRoutes)") && !indexSrc.includes('p2Search'));
  ok('A2.3 App.vue 存在条件回退注册且 router.js 未静态注册 /search',
    appSrc.includes("router.resolve('/search').matched.length") && appSrc.includes('router.addRoute') && appSrc.includes('p2-search-fallback')
    && !routerSrc.includes("path: '/search'"));
  ok('A2.4 合并后的 search.js 具备 Card 兼容字段与 R 层 kind/uid 映射',
    ['source_category', 'biz_key', 'status', 'updated_at', 'badges', 'stats', 'original_dialog_page', 'original_map_link', 'original_safe_zone', 'opage:', 'omlink:', 'osafe:']
      .every((s) => searchSrc.includes(s)));
  ok('A2.5 唯一实现参数绑定 + LIKE 转义 + q<2 400',
    [searchSrc].every((s) => s.includes("ESCAPE '\\\\'") && s.includes('q 至少 2 个字符')));
  ok('A2.6 F 交接 §2 已登记两份搜索与回退路由缺口',
    fHandover.includes('routes/search.js') && fHandover.includes('routes/p2Search.js') && fHandover.includes('router.addRoute'));
  ok('A2.7 报告登记 TD-02 精确替换步骤（index.js 挂载 + router.js 静态路由 + App.vue 回退清理）',
    /TD-02[\s\S]*?是否阻塞 C 集成/.test(report)
    && report.includes("app.use('/api', p2SearchRoutes)")
    && report.includes("path: '/search'") && report.includes('p2-search-fallback')
    && report.includes('tests/p2_search_publish.test.mjs'));

  // ── A3：TD-03 NpcDetailPanel.vue 归属冲突 ──
  console.log('\n[A3] TD-03 NpcDetailPanel.vue 归属描述冲突');
  const splitILines = splitI.split('\n');
  const dOwnLine = splitILines.find((l) => l.startsWith('| D |') && l.includes('NpcDetailPanel.vue'));
  const iOwnLine = splitILines.find((l) => l.startsWith('| 独占写 |') && l.includes('NpcDetailPanel'));
  ok('A3.1 分工-追加两会话 §0 D 与 §1 I 均声明独占写 NpcDetailPanel.vue', !!dOwnLine && !!iOwnLine);
  ok('A3.2 分工-P2-角色外观与R层只读 §6 D-4 同样主张该文件',
    splitP2.includes('| D-4 | `NpcDetailPanel.vue`'));
  ok('A3.3 I 交接 §3 明确记录归属冲突',
    iHandover.includes('NpcDetailPanel.vue') && iHandover.includes('归属描述冲突'));
  ok('A3.4 当前 NpcDetailPanel.vue 含 I-3 位置网格实现',
    ['npcGridPoint', 'findNpcMap', 'grid-fallback', 'grid_w', 'grid_h', '<svg', 'DialogueEntriesEditor', 'related_quests']
      .every((s) => npcPanelSrc.includes(s)));
  let lastCommit = '';
  try { lastCommit = git(['log', '-1', '--format=%s', '--', 'asset-board/web/src/components/panels/NpcDetailPanel.vue']).trim(); } catch { /* noop */ }
  ok('A3.5 实际最后提交为 plan-27（I 会话），D-4 未落盘', /plan-27/.test(lastCommit), lastCommit);
  ok('A3.6 报告登记 TD-03 与写权裁决建议',
    /TD-03[\s\S]*?是否阻塞 C 集成/.test(report)
    && report.includes('9fb85f5') && report.includes('D-4') && report.includes('I-3')
    && report.includes('quest_graph.test.mjs'));

  // ── A4：TD-04 未提交改动归属 ──
  console.log('\n[A4] TD-04 未提交改动按会话归属');
  let status = '';
  try { status = git(['status', '--porcelain=v1']); } catch { /* noop */ }
  ok('A4.1 工作区存在未提交改动（只读审计时点有效）', status.trim().length > 0);
  const missingModified = SNAPSHOT_MODIFIED.filter((p) => !report.includes(p));
  const missingUntracked = SNAPSHOT_UNTRACKED.filter((p) => !report.includes(p));
  ok('A4.2 报告登记审计时点全部 7 个已跟踪修改路径', missingModified.length === 0, missingModified.join(', '));
  ok('A4.3 报告登记审计时点全部 14 个未跟踪路径', missingUntracked.length === 0, missingUntracked.join(', '));
  ok('A4.4 报告明确「不可由他人提交」与禁止 `git add -A`',
    report.includes('不可由 AN 提交') && report.includes('禁止 `git add -A`') && report.includes('tests/domain.test.mjs'));
  ok('A4.5 报告登记 AIGC frontmatter 注入与多会话共用 commit_msg 风险',
    report.includes('AIGC') && report.includes('AB-042') && report.includes('commit_msg.txt'));
  ok('A4.6 分工 §4 AN 任务表与 §6 A164 口径一致',
    splitAN.includes('AN-1') && splitAN.includes('AN-2') && splitAN.includes('AN-3') && splitAN.includes('A164'));

  // ── A5：TD-05 temp/ 与根目录归口违规 ──
  console.log('\n[A5] TD-05 临时产物归口违规（AGENTS.md §8）');
  const tempDir = path.join(REPO, 'temp');
  const dotTempDir = path.join(REPO, '.temp');
  const tempLogs = exists(tempDir)
    ? fs.readdirSync(tempDir).filter((f) => f.endsWith('.log') && fs.statSync(path.join(tempDir, f)).isFile())
    : [];
  const dotTempFiles = exists(dotTempDir) ? fs.readdirSync(dotTempDir).length : 0;
  const gitignore = read(REPO, '.gitignore');
  ok('A5.1 temp/ 存在且含应归 log/ 的 *.log', tempLogs.length > 0, `count=${tempLogs.length}`);
  ok('A5.2 .temp/ 第二个根临时目录存在', dotTempFiles > 0, `count=${dotTempFiles}`);
  ok('A5.3 .gitignore 已忽略 temp/ 与 log/，但未忽略宿主工具目录',
    gitignore.includes('temp/') && gitignore.includes('log/') && !gitignore.includes('.loomy-skill-') && !gitignore.includes('.workbuddy-ai'));
  ok('A5.4 报告登记 TD-05 归口违规与处置建议',
    /TD-05[\s\S]*?是否阻塞 C 集成/.test(report)
    && report.includes('AGENTS.md §8') && report.includes('.temp/') && report.includes('.loomy-skill-*')
    && report.includes('.workbuddy-ai/') && report.includes('start.bat.lnk'));

  // ── A6：交接与只读边界 ──
  console.log('\n[A6] 交接文档与零越权声明');
  ok('A6.1 交接文件给 C 可执行顺序、验证命令与 dev-board 登记信息',
    handover.includes('AB-PLAN-58') && handover.includes('plan-58') && handover.includes('p2_original.test.mjs')
    && handover.includes('p2_search_publish.test.mjs') && handover.includes('deadcode_audit.test.mjs'));
  ok('A6.2 报告与交接如实声明方案未执行、未改业务源码、未重启 5280',
    report.includes('未执行') && report.includes('未重启 5280') && handover.includes('未改 C/D/E/F 业务源码'));
  ok('A6.3 本脚本自身仅使用只读源码扫描与 git 只读命令',
    (() => {
      const self = read(HERE, 'deadcode_audit.test.mjs');
      const gitCalls = [...self.matchAll(/git\(\[\s*'([^']+)'/g)].map((m) => m[1]);
      const writeApis = ['writeFileSync', '('].join('');
      const unlinkApi = ['unlinkSync', '('].join('');
      return !self.includes(writeApis) && !self.includes(unlinkApi) && gitCalls.length > 0
        && gitCalls.every((c) => c === 'status' || c === 'log');
    })());

  console.log(`\ndeadcode_audit.test.mjs: 通过 ${pass} / 失败 ${fail}（端口 ${PORT}）`);
  process.exitCode = fail ? 1 : 0;
}

main();
