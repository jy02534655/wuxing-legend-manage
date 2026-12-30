// tests/gm_disabled.test.mjs — AB-PLAN-65 / A171 / AB-043（会话 AU）：GM 未连接态动作禁用与只读可用断言
// 用法：node "E:/游戏/我的传奇管理台/asset-board/tests/gm_disabled.test.mjs"
// 端口 5254：纯源码契约 + Vue SFC 编译 + 组件状态仿真断言，不绑定端口、不请求真实 5280、不写真实库。
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');      // asset-board
const REPO = path.resolve(ROOT, '..');
const PORT = 5254;

const webRequire = createRequire(path.join(ROOT, 'web', 'package.json'));
const { parse, compileTemplate } = webRequire('@vue/compiler-sfc');

const read = (p) => fs.readFileSync(p, 'utf8');
const gmPath = path.join(ROOT, 'web', 'src', 'views', 'Gm.vue');
const gmJsPath = path.join(ROOT, 'server', 'src', 'routes', 'gm.js');
const gmSrc = read(gmPath);
const gmJsSrc = read(gmJsPath);

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};

// ── 组件状态仿真：在隔离作用域内实例化 <script setup>，注入轻量 vue / api / ElMessage 替身 ──
function createHarness() {
  const { descriptor, errors } = parse(gmSrc, { filename: 'Gm.vue' });
  if (errors.length || !descriptor.scriptSetup) throw new Error('Gm.vue SFC 解析失败: ' + errors.map((e) => e.message).join('; '));
  const code = descriptor.scriptSetup.content
    .replace(/^import .*$/gm, '')
    + '\nreturn { dispatchDisabled, dispatchTooltip, DISCONNECTED_ACTION_TIP, busy, connected, hint, runAction, quickRun, loadAll, loadHealth, loadState, loadHistory, ACTIONS, coreActions, groupedActions, CORE_ACTION_TYPES };';
  const calls = [];
  const messages = [];
  const sim = { healthConnected: false };
  const ref = (v) => ({ value: v });
  const reactive = (o) => o;
  const computed = (fn) => ({ get value() { return fn(); } });
  const ElMessage = {
    warning: (...a) => messages.push(['warning', ...a]),
    success: (...a) => messages.push(['success', ...a]),
    error: (...a) => messages.push(['error', ...a]),
    info: (...a) => messages.push(['info', ...a]),
  };
  const api = async (url, opts) => {
    calls.push({ url, opts });
    if (url === '/gm/health') return { connected: sim.healthConnected, upstream: { port: 7788 }, token_configured: true, message: '游戏桥接未连接' };
    if (url === '/gm/state') return { ok: true, state: { char_id: 'c1' } };
    if (url === '/gm/history') return { items: [] };
    if (url === '/gm/action') return { ok: true, result: 'ok' };
    return {};
  };
  const factory = new Function('computed', 'nextTick', 'onMounted', 'reactive', 'ref', 'ElMessage', 'api', code);
  const inst = factory(computed, async () => {}, () => {}, reactive, ref, ElMessage, api);
  return { descriptor, inst, calls, messages, sim };
}

async function main() {
  console.log(`gm_disabled.test.mjs — AB-PLAN-65 / A171 / AB-043（端口 ${PORT}，源码 + 组件状态只读断言）`);
  const { descriptor, inst, calls, messages, sim } = createHarness();

  console.log('\n[G1] 模板契约：全部下发按钮禁用态与前置条件说明');
  const tmpl = descriptor.template.content;
  ok('G1.1 核心动作（43 行）与动作面板（84 行）均使用 dispatchDisabled(busy, connected)',
    (tmpl.match(/:disabled="dispatchDisabled\(busy, connected\)"/g) || []).length === 2,
    `实际 ${(tmpl.match(/:disabled="dispatchDisabled\(busy, connected\)"/g) || []).length} 处`);
  ok('G1.2 模板已无残留 :disabled="busy"（无遗漏下发入口）', !tmpl.includes(':disabled="busy"'));
  ok('G1.3 两处下发按钮均带前置条件 :title="dispatchTooltip(connected)"',
    (tmpl.match(/:title="dispatchTooltip\(connected\)"/g) || []).length === 2);
  ok('G1.4 未连接时显示可见前置条件说明（prereq 提示 + 顶部告警三步指引）',
    tmpl.includes('v-if="!connected" class="prereq sub"')
    && tmpl.includes('DISCONNECTED_ACTION_TIP')
    && tmpl.includes('排查顺序：① 启动游戏进程并启用本地 GM 桥接')
    && tmpl.includes('配置 LEGEND_GM_TOKEN 与 ASSETBOARD_GM_URL')
    && tmpl.includes('③ 点击「刷新」重试'));
  ok('G1.5 告警明确声明未连接禁用与只读/刷新可用',
    tmpl.includes('未连接时全部下发类动作按钮禁用')
    && tmpl.includes('连接恢复后自动可点')
    && tmpl.includes('/api/gm/history') && tmpl.includes('/api/gm/schema'));
  ok('G1.6 只读动作说明与下发口径一致（标记「只读」的游戏内查询仍需桥接）',
    tmpl.includes('标记「只读」的动作仍需下发到游戏桥接查询，未连接时同样禁用'));
  const compiled = compileTemplate({ source: tmpl, filename: 'Gm.vue', id: 'gm-disabled' });
  ok('G1.7 Vue 模板可编译且渲染函数含 2 处 disabled 绑定',
    !compiled.errors.length && (compiled.code.match(/disabled:\s*_ctx\.dispatchDisabled\(_ctx\.busy,\s*_ctx\.connected\)/g) || []).length === 2,
    compiled.errors.map((e) => e.message).join('; '));

  console.log('\n[G2] 刷新与只读查询不误禁');
  const refreshBtn = tmpl.match(/<el-button[^>]*@click="loadAll"[^>]*>刷新<\/el-button>/);
  ok('G2.1 刷新按钮仅绑定 :loading="busy"、无 disabled 且标注未连接可点击',
    !!refreshBtn && !refreshBtn[0].includes(':disabled') && refreshBtn[0].includes('未连接时仍可点击'));
  ok('G2.2 顶部会话历史「清空」「查看」为本地只读操作，未绑定连接态禁用',
    tmpl.includes('@click="clearLocalHistory"') && tmpl.includes('@click="showLocalResult(row)"')
    && !/clearLocalHistory[^>]*disabled/.test(tmpl));
  const loadAllBody = descriptor.scriptSetup.content.match(/async function loadAll\(\) \{[\s\S]*?\n\}/);
  ok('G2.3 loadAll 调用 /gm/health、/gm/state、/gm/history 只读端点，未调用 /gm/action',
    inst.loadHealth.toString().includes("api('/gm/health'")
    && inst.loadState.toString().includes("api('/gm/state'")
    && inst.loadHistory.toString().includes("api('/gm/history'")
    && !!loadAllBody && !loadAllBody[0].includes('/gm/action'));
  ok('G2.4 后端只读 schema 端点未受本次改动影响',
    gmJsSrc.includes("r.get('/schema'") && gmJsSrc.includes('ALLOWED_ACTIONS')
    && !gmJsSrc.includes('dispatchDisabled'));

  console.log('\n[G3] 组件状态断言：未连接零下发 / 连接恢复自动可点');
  ok('G3.1 前置条件提示含游戏桥接、令牌配置与刷新三步',
    inst.DISCONNECTED_ACTION_TIP.includes('前置条件')
    && inst.DISCONNECTED_ACTION_TIP.includes('LEGEND_GM_TOKEN')
    && inst.DISCONNECTED_ACTION_TIP.includes('ASSETBOARD_GM_URL')
    && inst.DISCONNECTED_ACTION_TIP.includes('「刷新」'));
  ok('G3.2 dispatchDisabled 真值表（busy/connected 四组合）',
    inst.dispatchDisabled(false, false) === true
    && inst.dispatchDisabled(true, false) === true
    && inst.dispatchDisabled(false, true) === false
    && inst.dispatchDisabled(true, true) === true);
  ok('G3.3 dispatchTooltip 未连接给说明、已连接置空',
    inst.dispatchTooltip(false) === inst.DISCONNECTED_ACTION_TIP && inst.dispatchTooltip(true) === '');

  inst.connected.value = false;
  inst.busy.value = false;
  sim.healthConnected = false;
  ok('G3.4 未连接态：全部核心动作与动作面板动作按钮均禁用',
    inst.coreActions.value.every((a) => inst.dispatchDisabled(inst.busy.value, inst.connected.value) === true)
    && inst.ACTIONS.every((a) => inst.dispatchDisabled(inst.busy.value, inst.connected.value) === true),
    `core=${inst.coreActions.value.length}, all=${inst.ACTIONS.length}`);

  await inst.runAction(inst.ACTIONS[0]);
  await inst.quickRun(inst.ACTIONS[0]);
  ok('G3.5 未连接直接调用 runAction/quickRun 零 /gm/action 下发且有中文告警',
    calls.filter((c) => c.url === '/gm/action').length === 0
    && messages.filter((m) => m[0] === 'warning' && m[1].includes('未连接')).length === 2);
  calls.length = 0;
  await inst.loadAll();
  ok('G3.6 未连接态刷新仍可完成只读查询（health/state/history）',
    ['/gm/health', '/gm/state', '/gm/history'].every((u) => calls.some((c) => c.url === u))
    && inst.connected.value === false && calls.every((c) => c.url !== '/gm/action'));

  inst.connected.value = true;
  sim.healthConnected = true;
  ok('G3.7 连接恢复后所有动作按钮自动可点（busy=false）',
    inst.ACTIONS.every((a) => inst.dispatchDisabled(inst.busy.value, inst.connected.value) === false)
    && inst.dispatchTooltip(inst.connected.value) === '');
  calls.length = 0;
  const noArg = inst.ACTIONS.find((a) => a.type === 'unstuck');
  await inst.runAction(noArg);
  ok('G3.8 连接态下发动作仍走 POST /gm/action，成功后 busy 复位并刷新只读数据',
    calls.some((c) => c.url === '/gm/action' && c.opts && c.opts.method === 'POST' && c.opts.body.type === 'unstuck')
    && ['/gm/health', '/gm/state', '/gm/history'].every((u) => calls.some((c) => c.url === u))
    && inst.busy.value === false);

  console.log('\n[G4] 后端白名单与作用域');
  ok('G4.1 ALLOWED_ACTIONS 与 503 分支保持原样（AU 未改后端）',
    gmJsSrc.includes('const ALLOWED_ACTIONS = new Set([')
    && gmJsSrc.includes('status: 503') && gmJsSrc.includes('BRIDGE_LABEL'));
  ok('G4.2 前后端动作集合一致（ACTIONS 均为后端已批准动作）',
    (() => {
      const m = gmJsSrc.match(/const ALLOWED_ACTIONS = new Set\(\[([\s\S]*?)\]\)/);
      if (!m) return false;
      const allowed = new Set([...m[1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]));
      return allowed.size > 0 && inst.ACTIONS.every((a) => allowed.has(a.type));
    })());

  console.log(`\ngm_disabled.test.mjs: 通过 ${pass} / 失败 ${fail}（端口 ${PORT}）`);
  process.exitCode = fail ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
