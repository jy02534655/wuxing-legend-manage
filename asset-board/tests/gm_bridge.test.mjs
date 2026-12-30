// tests/gm_bridge.test.mjs — AB-PLAN-15 契约用例：管理台 GM 桥接代理
// 独立用例文件：不与 run_all.mjs（多会话热点）冲突，各自新增按域拆分。
// 用法：node asset-board/tests/gm_bridge.test.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.TEST_PORT || 5394);
const BRIDGE_PORT = Number(process.env.TEST_BRIDGE_PORT || 5393);
const BASE = `http://127.0.0.1:${PORT}`;
const BRIDGE_TOKEN = 'test-token-123';

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-gm-'));
const PROJECT_PATH = path.join(DATA_DIR, 'proj');
fs.mkdirSync(PROJECT_PATH, { recursive: true });

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};

const j = async (method, p, body) => {
  const r = await fetch(BASE + p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  let data = null;
  try { data = await r.json(); } catch { data = { success: false, raw: await r.text().catch(() => '') }; }
  return { status: r.status, ...data };
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 假桥接：记录收到的请求（含令牌头），按游戏仓协议应答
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
    if (req.url === '/gm/state') return send(200, { ok: true, char_id: 'ctest_bridge', level: 7, gold: 330, session: true });
    if (req.url === '/gm/history') return send(200, { ok: true, items: [{ time: 1, type: 'set_level', args: { level: 9 }, ok: true }] });
    if (req.url === '/gm/action' && req.method === 'POST') {
      let body = {};
      try { body = JSON.parse(raw); } catch { /* noop */ }
      if (body.type === 'set_level') return send(200, { ok: true, type: body.type, result: { ok: true, level: body.args && body.args.level } });
      return send(400, { ok: false, error: 'action_not_allowed' });
    }
    return send(404, { ok: false, error: 'not_found' });
  });
});

async function main() {
  await new Promise((resolve) => bridge.listen(BRIDGE_PORT, '127.0.0.1', resolve));

  const srv = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(ROOT, 'server'),
    env: {
      ...process.env,
      PORT: String(PORT),
      ASSETBOARD_DATA_DIR: DATA_DIR,
      ASSETBOARD_GM_URL: `http://127.0.0.1:${BRIDGE_PORT}`,
      ASSETBOARD_GM_TOKEN: BRIDGE_TOKEN,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let srvLog = '';
  srv.stdout.on('data', (d) => { srvLog += d; });
  srv.stderr.on('data', (d) => { srvLog += d; });

  try {
    let health = null;
    for (let i = 0; i < 40; i++) {
      try { health = await j('GET', '/api/health'); break; } catch { await sleep(250); }
    }
    ok('服务已启动', health && health.success === true, srvLog.slice(0, 200));
    if (!health) throw new Error('服务未启动');

    // 登记临时项目（GM 路由需要项目上下文写 change_log）
    const reg = await j('POST', '/api/projects', { name: 'GM 测试项目', path: PROJECT_PATH });
    ok('项目登记成功', reg.success === true, JSON.stringify(reg).slice(0, 200));

    // TC-15-01 连通状态与角色状态透传
    const h = await j('GET', '/api/gm/health');
    ok('TC-15-01 health 返回已连接', h.success === true && h.data.connected === true, JSON.stringify(h.data));
    ok('TC-15-01 透传上游服务标识', h.data && h.data.upstream && h.data.upstream.service === 'gm_bridge', JSON.stringify(h.data && h.data.upstream));
    ok('TC-15-01 令牌不下发到前端响应', !JSON.stringify(h.data).includes(BRIDGE_TOKEN), '');
    ok('TC-15-01 令牌随请求转发给桥接', bridgeHits.length > 0 && bridgeHits[0].auth === 'Bearer ' + BRIDGE_TOKEN, JSON.stringify(bridgeHits[0] || {}).slice(0, 160));

    const st = await j('GET', '/api/gm/state');
    ok('TC-15-01 角色状态透传', st.success === true && st.data.ok === true && st.data.state.level === 7 && st.data.state.gold === 330, JSON.stringify(st.data).slice(0, 200));

    // TC-15-02 动作下发与结果回显
    const act = await j('POST', '/api/gm/action', { type: 'set_level', args: { level: 42 } });
    ok('TC-15-02 动作下发成功并回显结果', act.success === true && act.data.ok === true && act.data.result.level === 42, JSON.stringify(act.data).slice(0, 200));
    const forwarded = bridgeHits.find((x) => x.url === '/gm/action');
    ok('TC-15-02 动作按协议转发到桥接', !!forwarded && forwarded.method === 'POST' && JSON.parse(forwarded.body).type === 'set_level', forwarded ? forwarded.body : '');

    // 白名单外的动作在管理台侧就被拦下（不进桥接）
    const hitsBefore = bridgeHits.length;
    const bad = await j('POST', '/api/gm/action', { type: 'save_file', args: {} });
    ok('TC-15-02 白名单外动作被管理台拦截', bad.success === true && bad.data.ok === false && bad.data.error === 'action_not_allowed', JSON.stringify(bad.data).slice(0, 200));
    ok('TC-15-02 白名单外动作未转发到桥接', bridgeHits.length === hitsBefore, '');

    // TC-15-03 动作留痕与历史
    const db = new DatabaseSync(path.join(PROJECT_PATH, '.asset-board', 'asset-board.db'));
    const rows = db.prepare("SELECT entity, entity_id, action, changes FROM change_log WHERE entity = 'gm'").all();
    ok('TC-15-03 动作在 change_log 留痕', rows.length === 1, JSON.stringify(rows));
    ok('TC-15-03 留痕记录了动作类型', rows.length === 1 && rows[0].entity_id === 'set_level' && rows[0].action === 'action', JSON.stringify(rows[0] || {}));
    const his = await j('GET', '/api/gm/history');
    ok('TC-15-03 历史透传桥接动作列表', his.success === true && Array.isArray(his.data.items) && his.data.items.length === 1 && his.data.items[0].type === 'set_level', JSON.stringify(his.data).slice(0, 200));
    db.close();

    // 桥接不可达 → 503 + 明确原因
    await new Promise((resolve) => bridge.close(resolve));
    const down = await j('GET', '/api/gm/state');
    ok('TC-15-01 桥接不可达返回 503', down.status === 503, String(down.status));
    ok('TC-15-01 不可达提示明确指向桥接', String((down.errors && down.errors[0] && down.errors[0].message) || '').includes('桥接'), JSON.stringify(down.errors || []).slice(0, 200));
    const downAction = await j('POST', '/api/gm/action', { type: 'set_level', args: { level: 5 } });
    ok('TC-15-02 不可达时动作也返回 503', downAction.status === 503, String(downAction.status));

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
