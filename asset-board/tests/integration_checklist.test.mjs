// tests/integration_checklist.test.mjs — 会话 BQ（AB-PLAN-85 / AB-REQ-89 / A191）
// 只读核对：C 集成挂载清单编目完整性、字段齐全、与源码快照一致（不臆造已挂载）、写权冲突矩阵与 run_all 200→180 对齐位置。
// 端口 5231（只读预留，不启服务）；不修改任何业务源码、不写 dev-board 库、不重启 5280、不写真实游戏仓。
// 用法：node "E:/游戏/我的传奇管理台/asset-board/tests/integration_checklist.test.mjs"
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');        // asset-board
const REPO = path.resolve(ROOT, '..');        // 我的传奇管理台
const SERVER = path.join(ROOT, 'server', 'src');
const WEB = path.join(ROOT, 'web', 'src');
const DOCS = path.join(REPO, 'docs');
const REPORTS = path.join(REPO, 'reports');
const PORT = Number(process.env.INTEGRATION_CHECKLIST_PORT || 5231);
const REPORT = path.join(REPORTS, 'C集成挂载清单与冲突矩阵-2026-12-30.md');
const HANDOVER = path.join(DOCS, '交接-P2-BQ到C.md');

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${extra ? ` | ${extra}` : ''}`); }
};
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');
const exists = (...p) => fs.existsSync(path.join(...p));

const report = exists(REPORT) ? fs.readFileSync(REPORT, 'utf8') : '';
const serverSrc = (rel) => read(SERVER, ...rel.split('/'));
const webSrc = (rel) => read(WEB, ...rel.split('/'));
const indexJs = serverSrc('index.js');
const domainJs = serverSrc('routes/domain.js');
const categoriesJs = serverSrc('routes/categories.js');
const routerJs = webSrc('router.js');
const appVue = webSrc('App.vue');
const runAll = read(ROOT, 'tests', 'run_all.mjs');

// ── 解析待挂载件明细表：| Mxx | ... | 共 6 列 ──
const catalogRows = new Map();
for (const line of report.split(/\r?\n/)) {
  const m = /^\|\s*(M\d{2})\s*\|/.exec(line);
  if (!m) continue;
  const cells = line.split('|').slice(1, -1).map((x) => x.trim());
  if (cells.length >= 6) catalogRows.set(cells[0], cells);
}
const itemStatus = (id) => catalogRows.get(id)?.[4] || '';
const statusTokenRe = /已挂载|未挂载|未接入|未收敛|未应用|未按推荐收敛|待复验/;

console.log(`[BQ0] 端口 ${PORT} 只读预留（不启服务；不重启 5280）`);
ok('端口常量为 5231（只读预留）', PORT === 5231, String(PORT));

// ── 1. 报告存在与核心标识 ──
ok('挂载清单报告存在', exists(REPORT));
ok('报告含 AB-PLAN-85 / AB-REQ-89 / A191', /AB-PLAN-85/.test(report) && /AB-REQ-89/.test(report) && /A191/.test(report));
ok('报告如实声明 5280 只读探测不可达且未重启', /5280/.test(report) && /(连接拒绝|WinError 10061|无监听)/.test(report) && /未重启 5280/.test(report));

// ── 2. 交接文档全量覆盖 ──
const handoffDocs = fs.readdirSync(DOCS).filter((f) => /^交接-P2-.+到C\.md$/.test(f)).sort();
ok('存在 40+ 份到 C 交接文档', handoffDocs.length >= 40, `count=${handoffDocs.length}`);
const missingDocs = handoffDocs.filter((f) => !report.includes(f));
ok(`覆盖全部到 C 交接文档（${handoffDocs.length} 份，零遗漏）`, missingDocs.length === 0, missingDocs.join(', '));
ok('文档索引包含本会话交接 docs/交接-P2-BQ到C.md', report.includes('docs/交接-P2-BQ到C.md'));
ok('交接件索引给出报告快照数（48 份 + BQ）', /48\s*份/.test(report) && /49\s*份/.test(report));

// ── 3. 待挂载件明细字段齐全（12 项）──
const REQUIRED_IDS = ['M01', 'M02', 'M03', 'M04', 'M05', 'M06', 'M07', 'M08', 'M09', 'M10', 'M11', 'M12', 'M13'];
ok('待挂载件明细含 M01～M13 共 13 项', REQUIRED_IDS.every((id) => catalogRows.has(id)), REQUIRED_IDS.filter((id) => !catalogRows.has(id)).join(', '));
for (const id of REQUIRED_IDS) {
  const cells = catalogRows.get(id);
  if (!cells) continue;
  const [_, source, target, example, status, impact] = cells;
  ok(`${id} 来源会话/计划非空且含计划编号`, source.length > 0 && /AB-PLAN-\d+|AZ 报告/.test(source));
  ok(`${id} 目标文件与精确挂载点非空`, target.length > 0 && /(\.js|\.vue|\.mjs|\.md|\.json)/.test(target));
  ok(`${id} 一行接入示例非空`, example.length > 0);
  ok(`${id} 已/未挂载状态明确`, status.length > 0 && statusTokenRe.test(status), status.slice(0, 80));
  ok(`${id} 未挂载影响非空`, impact.length > 0);
}

// ── 4. §7 七项待挂载件均编目且影响验收可追溯 ──
for (const token of ['A124', 'A125', 'A126', 'A127', 'A143', 'PendingBadge', 'ShortcutOverlay']) {
  ok(`§7 项 ${token} 在报告中出现`, report.includes(token));
}
ok('§7 七项速览表存在', /集成验收 §7 七项待挂载件速览/.test(report));

// ── 5. 不臆造挂载结果：报告状态与当前源码只读快照一致 ──
ok('M01 未挂载与源码一致（PlayerPreview/PlayerBoard 缺失、router 无 /player）',
  !exists(WEB, 'components', 'PlayerPreview.vue') && !exists(WEB, 'views', 'PlayerBoard.vue')
  && !/['"]\/player['"]/.test(routerJs) && /未挂载/.test(itemStatus('M01')));
ok('M02 未挂载与源码一致（MapThumb 缺失、MapList 无 thumb-data、后端 thumb-data 存在）',
  !exists(WEB, 'components', 'MapThumb.vue') && !/thumb-data/.test(webSrc('views/MapList.vue'))
  && /r\.get\('\/maps\/:assetId\/thumb-data'/.test(domainJs) && /未挂载/.test(itemStatus('M02')));
ok('M03 未挂载与源码一致（index 无 p2OriginalRoutes、router 无 /original-npcs）',
  !indexJs.includes('p2OriginalRoutes') && !routerJs.includes('/original-npcs')
  && exists(SERVER, 'routes', 'p2Original.js') && /未挂载/.test(itemStatus('M03')));
ok('M04 未挂载与源码一致（index 无 p2OriginalRoutes、router 无 /original-maps）',
  !indexJs.includes('p2OriginalRoutes') && !routerJs.includes('/original-maps')
  && exists(WEB, 'views', 'OriginalMapBoard.vue') && /未挂载/.test(itemStatus('M04')));
ok('M05 已挂载（源码）与源码一致（index 挂 /api/categories、categories.js 有 /health、Categories.vue 有 loadHealth）',
  /app\.use\('\/api\/categories',\s*categoryRoutes\)/.test(indexJs)
  && /r\.get\('\/health'/.test(categoriesJs)
  && /loadHealth/.test(webSrc('views/Categories.vue'))
  && /已挂载/.test(itemStatus('M05')));
ok('M05 同时标注 5280 活服务待复验（不谎称活服务已通过）', /待复验|不可达/.test(itemStatus('M05')));
ok('M06 未挂载与源码一致（App.vue 无 PendingBadge，组件存在，publish.js 有 pending-count）',
  !/PendingBadge/.test(appVue) && exists(WEB, 'components', 'PendingBadge.vue')
  && /pending-count/.test(serverSrc('routes/publish.js')) && /未挂载/.test(itemStatus('M06')));
ok('M07 未挂载与源码一致（App.vue 无 ShortcutOverlay，组件与 shortcuts.js 存在）',
  !/ShortcutOverlay/.test(appVue) && exists(WEB, 'components', 'ShortcutOverlay.vue')
  && exists(WEB, 'lib', 'shortcuts.js') && /未挂载/.test(itemStatus('M07')));
ok('M08 未挂载与源码一致（index 无 mediaRefs，routes/mediaRefs.js 存在）',
  !indexJs.includes('mediaRefs') && exists(SERVER, 'routes', 'mediaRefs.js')
  && /未挂载/.test(itemStatus('M08')));
ok('M09 未按推荐收敛与源码一致（index 仍挂 searchRoutes、p2Search.js 存在、router 无 /search、App 有 fallback）',
  /import searchRoutes from '\.\/routes\/search\.js'/.test(indexJs)
  && /app\.use\('\/api\/search',\s*searchRoutes\)/.test(indexJs)
  && exists(SERVER, 'routes', 'p2Search.js')
  && !routerJs.includes("'/search'")
  && /router\.addRoute\(\{ path: '\/search'/.test(appVue)
  && /(未按推荐收敛|未挂载)/.test(itemStatus('M09')));
ok('M10 未收敛与源码一致（domain.js 仍含 C-6 original-npcs/original-maps 且保留 thumb-data 锚点）',
  /r\.get\('\/original-npcs'/.test(domainJs) && /r\.get\('\/original-maps'/.test(domainJs)
  && /r\.get\('\/maps\/:assetId\/thumb-data'/.test(domainJs) && /未收敛/.test(itemStatus('M10')));
ok('M11 未应用与源码一致（domain.js 仍硬编码 no_face，mediaCoverage 仍 faceFromMedia:true）',
  /image: \{ url: '', missing: true, reason: 'no_face' \}/.test(domainJs)
  && /faceFromMedia: true/.test(webSrc('lib/mediaCoverage.js'))
  && /未应用/.test(itemStatus('M11')));
ok('M12 可选 domainView 未接入与源码一致', !/domainView\s*\(/.test(domainJs) && /未接入/.test(itemStatus('M12')));
ok('M13 BR observability 未挂载与源码一致（index 无 observabilityRoutes，routes/observability.js 存在）',
  !indexJs.includes('observabilityRoutes') && exists(SERVER, 'routes', 'observability.js')
  && /未挂载/.test(itemStatus('M13')));

// ── 6. 写权冲突矩阵：文件/当前写者/移交条件/推荐顺序 ──
ok('冲突矩阵章节存在', /写权冲突矩阵/.test(report));
for (const f of [
  'server/src/index.js', 'web/src/router.js', 'web/src/navigation.js', 'web/src/App.vue',
  'tests/run_all.mjs', 'routes/domain.js', 'core/db.js', 'core/publisher.js',
  'routes/assets.js', 'routes/search.js', 'routes/categories.js', 'routes/p2Original.js',
]) {
  ok(`冲突矩阵覆盖 ${f}`, report.includes(f));
}
for (const s of ['C（AB-PLAN-19', 'D（AB-PLAN-20', 'E（AB-PLAN-23', 'S（AB-PLAN-37', 'BF（AB-PLAN-74', 'BK（AB-PLAN-79', 'BS（AB-PLAN-87', 'BH（AB-PLAN-76']) {
  ok(`冲突矩阵标明写者/会话 ${s}`, report.includes(s));
}
ok('冲突矩阵含移交条件列', /移交条件/.test(report));
ok('冲突矩阵含推荐执行顺序章节', /推荐执行顺序/.test(report));
ok('冲突矩阵如实列出 14 个 in_progress 会话范围并说明 BT/BE 状态', /14\s*个\s*in_progress/.test(report) && report.includes('BT'));
ok('冲突矩阵提示禁止 git add -A 与共用 temp/commit_msg.txt', /git add -A/.test(report) && /temp\/commit_msg\.txt/.test(report));

// ── 7. run_all.mjs 断言 200→180 对齐位置单列 ──
const lines = runAll.split(/\r?\n/);
const iconLineIdx = lines.findIndex((l) => l.includes('icons.data.total >= 200'));
const probLineIdx = lines.findIndex((l) => l.includes("probEntries === 195"));
ok('run_all.mjs 仍存在 icons.data.total >= 200 断言行', iconLineIdx >= 0, String(iconLineIdx + 1));
ok('报告单列 icons.data.total >= 200 与 item_icon=180 对齐位置', report.includes('icons.data.total >= 200') && /180/.test(report) && /run_all\.mjs:302-303/.test(report) && /item_icon/.test(report));
if (iconLineIdx >= 0) {
  ok(`报告引用的 run_all 行号与源码一致（当前 :${iconLineIdx + 1}，报告 :303）`, iconLineIdx + 1 === 303 || report.includes(`:${iconLineIdx + 1}`));
}
ok('报告同时定位概率条目 195→194 对齐位置（run_all.mjs:121）', probLineIdx >= 0 && /195/.test(report) && /194/.test(report) && /:121/.test(report));

// ── 8. 交接与边界 ──
ok('交接 docs/交接-P2-BQ到C.md 存在', exists(HANDOVER));
if (exists(HANDOVER)) {
  const h = fs.readFileSync(HANDOVER, 'utf8');
  ok('交接含 AB-PLAN-85 / AB-REQ-89 / A191', /AB-PLAN-85/.test(h) && /AB-REQ-89/.test(h) && /A191/.test(h));
  ok('交接含测试脚本与端口 5231', /integration_checklist\.test\.mjs/.test(h) && /5231/.test(h));
  ok('交接含零业务源码改动与未重启 5280 声明', /零业务源码改动|未修改.*asset-board/.test(h) && /未重启 5280/.test(h));
}
ok('报告含边界声明（零业务源码改动 / 未重启 5280 / 不写真实库）', /零业务源码改动/.test(report) && /未重启 5280/.test(report) && /不臆造/.test(report));

console.log(`\n${fail === 0 ? 'ALL PASS' : `FAILED: ${fail}`} (pass=${pass}, fail=${fail})`);
process.exit(fail === 0 ? 0 : 1);
