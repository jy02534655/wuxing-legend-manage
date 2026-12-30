// ui_states.test.mjs — 会话 CF（AB-PLAN-100 / AB-REQ-104 / A206）
// 覆盖：六态模型 / 组件契约 / 审计清单字段完整性；纯静态契约测试，不依赖 5280 服务。
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = path.resolve(ROOT, '..');
const WEB = path.join(ROOT, 'web', 'src');
const readRepo = (p) => readFileSync(path.join(REPO, p), 'utf8');
const readWeb = (p) => readFileSync(path.join(ROOT, p), 'utf8');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
};

const { STATE, STATE_TEXT, STATE_SUGGESTION, ERROR_CODE_TEXT, STATE_ORDER,
  stateFromError, errorText, stateText, stateSuggestion, describeState } =
  await import(pathToFileURL(path.join(WEB, 'lib', 'stateModels.js')).href);

// ── 1. 六态模型 ──
const EXPECTED = ['empty', 'loading', 'error', 'forbidden', 'readonly_blocked', 'offline'];
ok('六态枚举完整', new Set(Object.values(STATE)).size === 6 && EXPECTED.every((s) => Object.values(STATE).includes(s)), JSON.stringify(STATE));
ok('六态文案齐全', EXPECTED.every((s) => typeof STATE_TEXT[s] === 'string' && STATE_TEXT[s].length > 0));
ok('六态建议齐全', EXPECTED.every((s) => typeof STATE_SUGGESTION[s] === 'string' && STATE_SUGGESTION[s].length > 0));
ok('错误码映射含 401/403/404/500/503', ['401','403','404','500','503'].every((c) => typeof ERROR_CODE_TEXT[c] === 'string'));
ok('错误码映射含 network_error/timeout', ['network_error','timeout'].every((c) => typeof ERROR_CODE_TEXT[c] === 'string'));
ok('stateFromError 401→forbidden', stateFromError({ status: 401 }) === 'forbidden');
ok('stateFromError 403→forbidden', stateFromError({ status: 403 }) === 'forbidden');
ok('stateFromError 404→empty', stateFromError({ status: 404 }) === 'empty');
ok('stateFromError 500→error', stateFromError({ status: 500 }) === 'error');
ok('stateFromError 网络→offline', stateFromError({ message: 'Failed to fetch' }) === 'offline');
ok('stateFromError 超时→offline', stateFromError({ message: 'timeout' }) === 'offline');
ok('errorText 401', /登录令牌/.test(errorText({ status: 401 })));
ok('errorText 未知码回退', /未知错误/.test(errorText({ status: 599 })));
ok('stateText 未知回退 error 文案', stateText('nope') === STATE_TEXT.error);
ok('describeState 组装', JSON.stringify(Object.keys(describeState({ status: 403 })).sort()) === JSON.stringify(['error','state','suggestion','text']));
ok('STATE_ORDER 六态有序', Array.isArray(STATE_ORDER) && STATE_ORDER.length === 6);
ok('stateSuggestion 未知回退', stateSuggestion('nope') === STATE_SUGGESTION.error);
ok('errorText network_error', /网络连接失败/.test(errorText({ code: 'network_error' })));

// ── 2. 组件契约 ──
const VUE = readWeb('web/src/components/StatePlaceholder.vue');
ok('组件含六态分支', ['empty','loading','error','forbidden','readonly_blocked','offline'].every((s) => VUE.includes(`state === '${s}'`)));
ok('组件两尺寸 compact/full', VUE.includes("'compact'") && VUE.includes("'full'"));
ok('组件 retry emit', VUE.includes("$emit('retry')") && VUE.includes('retry: { type: Boolean'));
ok('组件 #actions 插槽', VUE.includes('name="actions"'));
ok('组件零外部图片（无 http img）', !/<img[^>]+src=["']https?:/.test(VUE));
ok('组件缺图占位与 PreviewImage 口径一致', VUE.includes('缺图') && VUE.includes('missingImage'));
ok('组件引用 stateModels', VUE.includes('stateModels.js'));
ok('组件内联 SVG（viewBox）', VUE.includes('viewBox="0 0 24 24"'));
ok('组件 full 尺寸类 is-full', VUE.includes('is-full'));
ok('组件 aria-live 无障碍', VUE.includes('aria-live'));
ok('组件 loading CSS 旋转', VUE.includes('state-spin'));

// ── 3. 审计清单字段完整性 ──
const REPORT = readRepo('reports/全站状态占位审计-2026-12-30.md');
const PAGES = ['Overview.vue','ItemList.vue','MonsterList.vue','MapList.vue','SetList.vue','CatalogList.vue',
  'CatalogDetail.vue','QuestBoard.vue','QuestChain.vue','NpcBoard.vue','Media.vue','Logs.vue','Prob.vue',
  'Configs.vue','Categories.vue','Publish.vue','ImportBackup.vue','Saves.vue','Gm.vue','Validate.vue',
  'SearchBoard.vue','PlayerBoard.vue','RelationBoard.vue','OriginalMapBoard.vue','OriginalNpcBoard.vue',
  'ItemDetail.vue','MonsterDetail.vue','MapDetail.vue'];
ok('审计覆盖 28 视图', PAGES.every((p) => REPORT.includes(p)));
ok('审计含 file:line 引用', /file:line/.test(REPORT) && /:\d+/.test(REPORT));
ok('审计含 现状/建议状态/优先级 列', REPORT.includes('现状') && REPORT.includes('建议状态') && REPORT.includes('优先级'));
ok('审计含 P0/P1/P2 优先级', ['P0','P1','P2'].every((p) => REPORT.includes(p)));
ok('审计含六态总览', ['loading','empty','error','forbidden','readonly_blocked','offline'].every((s) => REPORT.includes(s)));

console.log(`\nui_states: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
