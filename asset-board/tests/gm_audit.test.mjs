// tests/gm_audit.test.mjs — AB-PLAN-38（会话 T）：GM 动作 schema 与审计留痕查询/CSV 导出
// 端口 5281（dev-board 触发时使用 TEST_PORT=5281），临时项目隔离。
// 覆盖：schema 与 ALLOWED_ACTIONS / Gm.vue 校验口径一致、审计筛选/分页/CSV、
//       未鉴权写 401、非法动作白名单拦截、桥接不可达 503 且审计标注「桥接历史不可用」。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.TEST_PORT || 5281);
const BRIDGE_PORT = Number(process.env.TEST_BRIDGE_PORT || 5381);
const BASE = `http://127.0.0.1:${PORT}`;
const BOARD_TOKEN = 'gm-audit-board-token-123';
const BRIDGE_TOKEN = 'gm-audit-bridge-token-456';

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-gm-audit-'));
const PROJECT_PATH = path.join(DATA_DIR, 'proj');
fs.mkdirSync(PROJECT_PATH, { recursive: true });

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};

const j = async (method, p, body, { auth = true } = {}) => {
  const headers = { 'content-type': 'application/json' };
  if (auth) headers.authorization = 'Bearer ' + BOARD_TOKEN;
  const r = await fetch(BASE + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = { success: false, raw: text }; }
  return { status: r.status, ...data, raw: text, headers: r.headers };
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const bridgeHits = [];
const bridge = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (d) => { raw += d; });
  req.on('end', () => {
    bridgeHits.push({ method: req.method, url: req.url, auth: req.headers.authorization || '', body: raw });
    const send = (code, obj) => {
      res.writeHead(code, { 'content-type': 'application/json' });
      res.end(JSON.stringify(obj));
    };
    if (req.url === '/gm/health') return send(200, { ok: true, service: 'gm_bridge', port: BRIDGE_PORT });
    if (req.url === '/gm/state') return send(200, { ok: true, char_id: 'ctest_audit', level: 7, gold: 330, session: true });
    if (req.url === '/gm/history') return send(200, { ok: true, items: [{ time: 1, type: 'set_level', args: { level: 9 }, ok: true }] });
    if (req.url === '/gm/action' && req.method === 'POST') {
      let body = {};
      try { body = JSON.parse(raw); } catch { /* noop */ }
      if (['set_level', 'set_gold', 'give_item', 'list_items'].includes(body.type)) {
        return send(200, { ok: true, type: body.type, result: { ok: true, echo: body.args || {} } });
      }
      return send(400, { ok: false, error: 'action_not_allowed' });
    }
    return send(404, { ok: false, error: 'not_found' });
  });
});

function parseFrontendHelpers() {
  const src = fs.readFileSync(path.join(ROOT, 'web/src/views/Gm.vue'), 'utf8');
  const actionsMatch = src.match(/const ACTIONS = (\[[\s\S]*?\n\]);/);
  const validateMatch = src.match(/function validateActionArgs\([\s\S]*?\n\}/);
  const ACTIONS = actionsMatch ? new Function('return ' + actionsMatch[1])() : [];
  const validateActionArgs = validateMatch
    ? new Function(`${validateMatch[0]}; return validateActionArgs;`)()
    : null;
  return { ACTIONS, validateActionArgs };
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (ch !== '\r') cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

async function main() {
  await new Promise((resolve) => bridge.listen(BRIDGE_PORT, '127.0.0.1', resolve));

  const srv = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(ROOT, 'server'),
    env: {
      ...process.env,
      PORT: String(PORT),
      ASSETBOARD_DATA_DIR: DATA_DIR,
      ASSETBOARD_TOKEN: BOARD_TOKEN,
      ASSETBOARD_GM_URL: `http://127.0.0.1:${BRIDGE_PORT}`,
      ASSETBOARD_GM_TOKEN: BRIDGE_TOKEN,
      ASSETBOARD_GM_TIMEOUT_MS: '800',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let srvLog = '';
  srv.stdout.on('data', (d) => { srvLog += d; });
  srv.stderr.on('data', (d) => { srvLog += d; });

  try {
    let health = null;
    for (let i = 0; i < 40; i++) {
      try { health = await j('GET', '/api/health', null, { auth: false }); break; } catch { await sleep(250); }
    }
    ok('服务已启动（健康检查无需令牌）', health && health.success === true && health.data.token_required === true, srvLog.slice(0, 200));
    if (!health) throw new Error('服务未启动');

    // ── 鉴权不倒退：未鉴权写 / 审计均 401 ──
    const noAuthAction = await j('POST', '/api/gm/action', { type: 'set_level', args: { level: 3 } }, { auth: false });
    ok('未鉴权写 GM 动作返回 401', noAuthAction.status === 401, String(noAuthAction.status));
    const noAuthAudit = await j('GET', '/api/gm/audit', null, { auth: false });
    ok('未鉴权查询 GM 审计返回 401', noAuthAudit.status === 401, String(noAuthAudit.status));
    const noAuthSchema = await j('GET', '/api/gm/schema', null, { auth: false });
    ok('未鉴权查询 GM schema 返回 401', noAuthSchema.status === 401, String(noAuthSchema.status));

    const reg = await j('POST', '/api/projects', { name: 'GM 审计测试项目', path: PROJECT_PATH });
    ok('项目登记成功', reg.success === true && !!reg.data.id, JSON.stringify(reg).slice(0, 200));
    const projectId = reg.data.id;

    // ── T-1：schema 与白名单 / 前端口径一致 ──
    const gmSrc = fs.readFileSync(path.join(ROOT, 'server/src/routes/gm.js'), 'utf8');
    const allowedBlock = gmSrc.match(/const ALLOWED_ACTIONS = new Set\(\[([\s\S]*?)\]\);/);
    const allowedList = allowedBlock ? [...allowedBlock[1].matchAll(/'([a-z0-9_]+)'/g)].map((m) => m[1]) : [];
    ok('源码可解析 ALLOWED_ACTIONS（29 个）', allowedList.length === 29, String(allowedList.length));

    const schemaRes = await j('GET', '/api/gm/schema');
    const schema = schemaRes.data;
    ok('GET /api/gm/schema 返回成功', schemaRes.success === true && !!schema, JSON.stringify(schemaRes).slice(0, 200));
    const schemaTypes = schema.actions.map((a) => a.type);
    ok('schema 动作数与白名单一致（29）', schema.count === 29 && schemaTypes.length === 29, String(schemaTypes.length));
    ok('schema 动作集合与 ALLOWED_ACTIONS 完全一致', schemaTypes.length === allowedList.length && schemaTypes.every((t) => allowedList.includes(t)) && allowedList.every((t) => schemaTypes.includes(t)), JSON.stringify(schemaTypes));
    ok('schema 不包含白名单外动作', !schemaTypes.includes('save_file') && !schemaTypes.includes('action_not_allowed'), '');
    ok('schema 每个动作含 type/required/arg_types/example/group',
      schema.actions.every((a) => typeof a.type === 'string' && Array.isArray(a.required) && a.arg_types && typeof a.arg_types === 'object' && a.example && typeof a.example === 'object' && typeof a.group === 'string' && a.group.length > 0), '');
    ok('schema 必填/参数类型由 args 正确派生', schema.actions.every((a) => {
      const req = a.args.filter((x) => x.required).map((x) => x.name);
      const types = {};
      for (const x of a.args) types[x.name] = x.kind;
      return JSON.stringify(req) === JSON.stringify(a.required) && JSON.stringify(types) === JSON.stringify(a.arg_types);
    }), '');
    const setLevel = schema.actions.find((a) => a.type === 'set_level');
    ok('set_level schema 字段完整', setLevel && setLevel.required.join() === 'level' && setLevel.arg_types.level === 'int' && setLevel.example.level === 10 && setLevel.group === '角色', JSON.stringify(setLevel));
    const teleport = schema.actions.find((a) => a.type === 'teleport');
    ok('teleport 含必填 string 与可选 bool', teleport && teleport.required.join() === 'map_id' && teleport.arg_types.map_id === 'string' && teleport.arg_types.ignore_level === 'bool', JSON.stringify(teleport));
    ok('只读动作标记保留（list_*）', schema.actions.filter((a) => a.readonly).length === 8 && schema.actions.find((a) => a.type === 'list_items').readonly === true, '');
    ok('schema 含用途分组', Array.isArray(schema.groups) && schema.groups.length === 6 && schema.groups.find((g) => g.name === '角色').actions.includes('set_level'), JSON.stringify(schema.groups));

    // 与 Gm.vue ACTIONS / validateActionArgs 逐项对齐
    const { ACTIONS, validateActionArgs } = parseFrontendHelpers();
    ok('Gm.vue 可解析 ACTIONS 与 validateActionArgs', Array.isArray(ACTIONS) && ACTIONS.length === 29 && typeof validateActionArgs === 'function', String(ACTIONS && ACTIONS.length));
    const feTypes = ACTIONS.map((a) => a.type);
    ok('schema 动作集合与 Gm.vue 完全一致', JSON.stringify([...schemaTypes].sort()) === JSON.stringify([...feTypes].sort()), JSON.stringify(feTypes));
    let mismatch = null;
    for (const a of schema.actions) {
      const fe = ACTIONS.find((x) => x.type === a.type);
      if (!fe) { mismatch = `${a.type}: 前端缺失`; break; }
      if (fe.group !== a.group) { mismatch = `${a.type}: group ${fe.group} != ${a.group}`; break; }
      if (!!fe.readonly !== !!a.readonly) { mismatch = `${a.type}: readonly`; break; }
      if ((fe.args || []).length !== a.args.length) { mismatch = `${a.type}: args 数量`; break; }
      for (const arg of a.args) {
        const f = (fe.args || []).find((x) => x.name === arg.name);
        if (!f || f.kind !== arg.kind || !!f.required !== !!arg.required) { mismatch = `${a.type}.${arg.name}: 参数契约不一致`; break; }
      }
      if (mismatch) break;
      // 用前端 validateActionArgs 验证 schema 示例可通过、缺必填被拦截
      const vals = {};
      for (const arg of a.args) vals[`${a.type}.${arg.name}`] = arg.example_value !== undefined ? arg.example_value : (arg.kind === 'bool' ? false : arg.default);
      const valid = validateActionArgs({ type: a.type, args: a.args }, vals);
      if (!valid.ok) { mismatch = `${a.type}: 示例未通过前端校验 ${JSON.stringify(valid.errors)}`; break; }
      if (a.required.length) {
        const missing = validateActionArgs({ type: a.type, args: a.args }, {});
        if (missing.ok) { mismatch = `${a.type}: 缺必填未被前端拦截`; break; }
      }
    }
    ok('schema 与 Gm.vue ACTIONS / validateActionArgs 口径一致', mismatch === null, mismatch || '');

    // /health、/state 不倒退
    const h = await j('GET', '/api/gm/health');
    ok('GM /health 仍返回已连接', h.success === true && h.data.connected === true && h.data.upstream.service === 'gm_bridge', JSON.stringify(h.data));
    const st = await j('GET', '/api/gm/state');
    ok('GM /state 仍透传角色状态', st.success === true && st.data.ok === true && st.data.state.level === 7, JSON.stringify(st.data).slice(0, 160));

    // ── 产生 GM 留痕（通过真实动作接口）──
    const a1 = await j('POST', '/api/gm/action', { type: 'set_level', args: { level: 42 }, operator: 'tester' });
    ok('动作 set_level 下发成功', a1.success === true && a1.data.ok === true && a1.data.result.echo.level === 42, JSON.stringify(a1.data).slice(0, 160));
    const a2 = await j('POST', '/api/gm/action', { type: 'set_level', args: { level: 43 } });
    const a3 = await j('POST', '/api/gm/action', { type: 'set_gold', args: { value: 999 } });
    const a4 = await j('POST', '/api/gm/action', { type: 'give_item', args: { item_id: 'iron_sword', qty: 2 } });
    ok('其余动作留痕成功', [a2, a3, a4].every((x) => x.success === true && x.data.ok === true), '');

    // 白名单外动作仍被拦截且不转发桥接
    const hitsBefore = bridgeHits.length;
    const bad = await j('POST', '/api/gm/action', { type: 'save_file', args: {} });
    ok('白名单外动作被管理台拦截', bad.success === true && bad.data.ok === false && bad.data.error === 'action_not_allowed', JSON.stringify(bad.data));
    ok('白名单外动作未转发到桥接', bridgeHits.length === hitsBefore, '');

    // 补一条历史时间的 gm 留痕 + 一条非 gm 实体留痕（仅测试临时库）
    const db = new DatabaseSync(path.join(PROJECT_PATH, '.asset-board', 'asset-board.db'));
    const ins = db.prepare(`INSERT INTO change_log (id, project_id, entity, entity_id, action, changes, operator, created_at) VALUES (?,?,?,?,?,?,?,?)`);
    ins.run('chg_test_old_gm', projectId, 'gm', 'set_gold', 'action', JSON.stringify({ args: { value: 1 } }), 'old', '2026-01-01T00:00:00.000Z');
    ins.run('chg_test_other', projectId, 'asset', 'set_gold', 'update', '{}', 'other', '2026-01-01T00:00:00.000Z');
    db.close();

    // ── T-2：审计查询 ──
    const all = await j('GET', '/api/gm/audit');
    const aud = all.data;
    ok('GET /api/gm/audit 返回成功', all.success === true && !!aud, JSON.stringify(all).slice(0, 200));
    ok('审计只查 gm 实体（5 条，排除其他实体）', aud.total === 5 && aud.items.length === 5 && aud.items.every((x) => x.id !== 'chg_test_other'), JSON.stringify(aud).slice(0, 300));
    ok('审计标注本地来源与桥接状态', aud.source === 'local_change_log' && aud.bridge && aud.bridge.available === true && aud.bridge.label === '桥接可用', JSON.stringify(aud.bridge));
    ok('审计行含时间/动作/参数/操作者', aud.items.every((x) => typeof x.time === 'string' && typeof x.action === 'string' && x.args && typeof x.args === 'object') && aud.items.some((x) => x.operator === 'tester'), JSON.stringify(aud.items[0]));

    const byAction = await j('GET', '/api/gm/audit?action=set_level');
    ok('按 action 筛选（set_level=2 条）', byAction.success === true && byAction.data.total === 2 && byAction.data.items.every((x) => x.action === 'set_level'), JSON.stringify(byAction.data).slice(0, 200));
    const byActionOld = await j('GET', '/api/gm/audit?action=set_gold');
    ok('按 action 筛选（set_gold=2 条，含历史）', byActionOld.data.total === 2 && byActionOld.data.items.length === 2, JSON.stringify(byActionOld.data).slice(0, 200));

    const todayFrom = await j('GET', '/api/gm/audit?from=2026-12-30');
    ok('按 from 日期筛选（排除 2026-01-01 历史）', todayFrom.data.total === 4, String(todayFrom.data.total));
    const janTo = await j('GET', '/api/gm/audit?to=2026-01-31');
    ok('按 to 日期筛选（仅 2026-01-01 历史）', janTo.data.total === 1 && janTo.data.items[0].id === 'chg_test_old_gm', JSON.stringify(janTo.data).slice(0, 200));
    const range = await j('GET', '/api/gm/audit?from=2026-12-30&to=2026-12-30&action=set_level');
    ok('action + from/to 组合筛选', range.data.total === 2 && range.data.items.every((x) => x.action === 'set_level'), JSON.stringify(range.data).slice(0, 200));
    const badTime = await j('GET', '/api/gm/audit?from=not-a-date');
    ok('非法时间参数返回 400 而非 500', badTime.status === 400, String(badTime.status));

    // 分页（AB-035 口径）
    const p1 = await j('GET', '/api/gm/audit?limit=2&page=1');
    ok('分页 limit=2 page=1', p1.data.items.length === 2 && p1.data.limit === 2 && p1.data.page === 1 && p1.data.total === 5 && p1.data.has_more === true, JSON.stringify({ l: p1.data.limit, p: p1.data.page, n: p1.data.items.length, more: p1.data.has_more }));
    const p2 = await j('GET', '/api/gm/audit?limit=2&page=2');
    ok('分页 limit=2 page=2', p2.data.items.length === 2 && p2.data.has_more === true && p2.data.items[0].id !== p1.data.items[0].id, JSON.stringify(p2.data).slice(0, 200));
    const p3 = await j('GET', '/api/gm/audit?limit=2&page=3');
    ok('分页 limit=2 page=3（末页 1 条）', p3.data.items.length === 1 && p3.data.has_more === false && p3.data.total === 5, JSON.stringify(p3.data).slice(0, 200));
    const p4 = await j('GET', '/api/gm/audit?limit=2&page=4');
    ok('超出页返回空列表', p4.data.items.length === 0 && p4.data.has_more === false && p4.data.total === 5, '');
    ok('分页默认 limit=50', all.data.limit === 50 && all.data.page === 1, String(all.data.limit));

    const pagingCases = [
      ['limit=-5', 200, 'limit', 1],
      ['limit=0', 200, 'limit', 1],
      ['limit=2.5', 200, 'limit', 2],
      ['limit=abc', 200, 'limit', 50],
      ['limit=Infinity', 200, 'limit', 50],
      ['limit=99999', 200, 'limit', 500],
      ['limit=1e9', 200, 'limit', 500],
      ['page=-1', 200, 'page', 1],
      ['page=1.5', 200, 'page', 1],
      ['page=abc', 200, 'page', 1],
    ];
    for (const [qs, status, field, expected] of pagingCases) {
      const rr = await j('GET', '/api/gm/audit?' + qs);
      ok(`非法/边界分页 ${qs} → ${field}=${expected}，不 500`,
        rr.status === status && rr.success === true && rr.data[field] === expected && rr.data.items.length <= rr.data.limit && !String(rr.raw).includes('datatype mismatch'),
        JSON.stringify({ status: rr.status, limit: rr.data && rr.data.limit, page: rr.data && rr.data.page, raw: String(rr.raw).slice(0, 120) }));
    }
    const lim1 = await j('GET', '/api/gm/audit?limit=-5');
    ok('limit=-5 不拉全量（仅 1 条）', lim1.data.items.length === 1, String(lim1.data.items.length));
    const lim500 = await j('GET', '/api/gm/audit?limit=99999');
    ok('limit=99999 夹紧 500 且返回 5 条', lim500.data.limit === 500 && lim500.data.items.length === 5, '');

    // CSV 导出：与 JSON 同筛选同分页，行数一致
    const csvAll = await j('GET', '/api/gm/audit?format=csv');
    const csvRowsAll = parseCsv(csvAll.raw);
    ok('CSV 导出返回 text/csv', csvAll.status === 200 && String(csvAll.headers.get('content-type')).includes('text/csv'), String(csvAll.status) + ' ' + csvAll.headers.get('content-type'));
    ok('CSV 表头完整', csvRowsAll[0].join(',') === 'id,time,action,action_kind,operator,args,changes', csvRowsAll[0].join(','));
    ok('CSV 行数与 JSON 一致（5 行数据）', csvRowsAll.length === 6 && csvRowsAll.length - 1 === aud.items.length, String(csvRowsAll.length));

    const csvFiltered = await j('GET', '/api/gm/audit?action=set_level&format=csv');
    const csvRowsFiltered = parseCsv(csvFiltered.raw);
    ok('CSV 按 action 筛选行数一致（2 行）', csvRowsFiltered.length === 3 && csvRowsFiltered.slice(1).every((r) => r[2] === 'set_level'), JSON.stringify(csvRowsFiltered).slice(0, 300));
    ok('CSV 含参数 JSON 且转义正确', csvRowsFiltered.some((r) => r[5] && r[5].includes('"level":42')), JSON.stringify(csvRowsFiltered).slice(0, 300));

    const csvPaged = await j('GET', '/api/gm/audit?limit=2&page=1&format=csv');
    const csvRowsPaged = parseCsv(csvPaged.raw);
    ok('CSV 遵守分页（limit=2 → 2 行）', csvRowsPaged.length === 3 && p1.data.items.length === 2, String(csvRowsPaged.length));

    // ── 桥接不可达：只返回本地留痕并标注「桥接历史不可用」 ──
    await new Promise((resolve) => bridge.close(resolve));
    await sleep(100);

    const downAudit = await j('GET', '/api/gm/audit');
    ok('桥接不可达时审计仍 200', downAudit.status === 200 && downAudit.success === true, String(downAudit.status));
    ok('桥接不可达时仅返回本地留痕', downAudit.data.source === 'local_change_log' && downAudit.data.total === 5 && downAudit.data.items.length === 5, JSON.stringify(downAudit.data).slice(0, 250));
    ok('桥接不可达时明确标注「桥接历史不可用」',
      downAudit.data.bridge && downAudit.data.bridge.available === false
      && String(downAudit.data.bridge.message).includes('桥接历史不可用')
      && String(downAudit.data.warning).includes('桥接历史不可用'),
      JSON.stringify(downAudit.data.bridge));
    ok('桥接不可达时不伪造远端记录', !downAudit.data.items.some((x) => x.id === 'chg_test_old_gm' && x.operator !== 'old') && downAudit.data.items.every((x) => x.id && x.time), '');

    const downCsv = await j('GET', '/api/gm/audit?format=csv');
    ok('桥接不可达时 CSV 仍可导出且标注不可用', downCsv.status === 200 && parseCsv(downCsv.raw).length === 6 && downCsv.headers.get('x-gm-audit-bridge') === 'unavailable', String(downCsv.headers.get('x-gm-audit-bridge')));

    const downState = await j('GET', '/api/gm/state');
    ok('桥接不可达时 /state 仍返回 503', downState.status === 503, String(downState.status));
    const downAction = await j('POST', '/api/gm/action', { type: 'set_level', args: { level: 5 } });
    ok('桥接不可达时写动作返回 503', downAction.status === 503, String(downAction.status));

    console.log(`\n通过 ${pass} / 失败 ${fail}`);
    if (fail > 0) process.exitCode = 1;
  } finally {
    srv.kill('SIGTERM');
    await sleep(300);
    try { bridge.close(); } catch { /* noop */ }
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* noop */ }
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
