// tests/api_contract.test.mjs — 会话 U（AB-PLAN-39 / A145 / AB-039）：api() 返回契约误判系统性修复
// 用法：node asset-board/tests/api_contract.test.mjs（源码契约扫描 + mini http 临时项目交互，端口 5279）
// 覆盖：api() 契约说明（返回 j.data、失败抛错）；所管两文件零 r.success 误判；
//       备份/恢复/删除/导入与刷怪区保存的成功/失败交互（不谎报成功）。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const WEB = path.join(ROOT, 'web', 'src');
const PORT = Number(process.env.API_CONTRACT_PORT || 5279);
const BASE = `http://127.0.0.1:${PORT}`;

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 与 web/src/api.js 完全同口径的 api() 模拟：成功 resolve j.data（不含 success），失败抛错
async function apiLike(p, opts = {}) {
  const r = await fetch(BASE + p, {
    method: opts.method || 'GET',
    headers: { 'content-type': 'application/json' },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  let j;
  try { j = await r.json(); } catch { throw new Error('HTTP ' + r.status); }
  if (!j.success) {
    const e = new Error((j.errors && j.errors[0] && j.errors[0].message) || (j.message) || '请求失败');
    e.status = r.status;
    throw e;
  }
  return j.data;
}

// mini http 服务：仅实现 5 个端点，返回真实信封形态（成功 data 本体 / 失败 errors）
function makeServer() {
  const routes = [
    { method: 'PUT', pattern: /^\/api\/assets\/([^/]+)$/, handler: (m, b) => {
        if (m[1] === 'fail') return { status: 400, body: { success: false, errors: [{ message: '服务端校验失败：spawn_regions 不能为空' }] } };
        return { status: 200, body: { success: true, data: { id: m[1], data: { spawn_regions: b.data && b.data.spawn_regions } } } };
      } },
    { method: 'POST', pattern: /^\/api\/saves\/([^/]+)\/backup$/, handler: () => ({ status: 200, body: { success: true, data: { backup: 'saves_2026_01_01_000000', file: 'char_ok.sav' } } }) },
    { method: 'POST', pattern: /^\/api\/saves\/([^/]+)\/restore$/, handler: (m, b) => ({ status: 200, body: { success: true, data: { restored: m[1], bak_dir: b.bak_dir } } }) },
    { method: 'DELETE', pattern: /^\/api\/saves\/([^/]+)$/, handler: (m) => ({ status: 200, body: { success: true, data: { deleted: m[1] } } }) },
    { method: 'POST', pattern: /^\/api\/saves\/import$/, handler: (m, b) => ({ status: 200, body: { success: true, data: { imported: b.file, save_version: 10 } } }) },
  ];
  return http.createServer((req, res) => {
    let body = {};
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { body = {}; }
      for (const r of routes) {
        if (r.method !== req.method) continue;
        const m = req.url.match(r.pattern);
        if (!m) continue;
        const out = r.handler(m, body);
        res.writeHead(out.status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(out.body));
        return;
      }
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ success: false, message: 'not found' }));
    });
  });
}

async function main() {
  // ─────────────────────────────────────────────────────────────
  // [A] 源码契约扫描：api.js 返回 j.data、失败抛错
  // ───────────────────────────────────────────────────────────────
  console.log('\n[A] api() 契约源码扫描');
  const apiSrc = fs.readFileSync(path.join(WEB, 'api.js'), 'utf8');
  ok('api.js 含 `if (!j.success) throw` 失败抛错', /if\s*\(\s*!j\.success\s*\)\s*\{/.test(apiSrc));
  ok('api.js 成功路径 `return j.data`（返回数据本体）', /return\s+j\.data/.test(apiSrc));
  ok('api.js 不把 success 字段透传给调用方（返回的是 j.data）', !/return\s+\{\s*success/.test(apiSrc));

  // ─────────────────────────────────────────────────────────────
  // [B] 所管两文件零 r.success / res.success 误判
  // ───────────────────────────────────────────────────────────────
  console.log('\n[B] 所管两文件零 r.success 误判');
  const spawnSrc = fs.readFileSync(path.join(WEB, 'components', 'SpawnRegionsEditor.vue'), 'utf8');
  const savesSrc = fs.readFileSync(path.join(WEB, 'views', 'Saves.vue'), 'utf8');
  ok('SpawnRegionsEditor.vue 无 r.success 判断', !/r\.success/.test(spawnSrc));
  ok('SpawnRegionsEditor.vue 无 res.success 判断', !/res\.success/.test(spawnSrc));
  ok('Saves.vue 无 r.success 判断', !/r\.success/.test(savesSrc));
  ok('Saves.vue 无 res.success 判断', !/res\.success/.test(savesSrc));
  ok('SpawnRegionsEditor.vue 保存成功仍提示并 emit changed', /已保存到库（草稿）/.test(spawnSrc) && /emit\('changed'\)/.test(spawnSrc));
  ok('Saves.vue 导入仍读取 imported / save_version', /r\.imported/.test(savesSrc) && /r\.save_version/.test(savesSrc));

  // ─────────────────────────────────────────────────────────────
  // [C] mini http 临时项目交互：成功/失败契约
  // ───────────────────────────────────────────────────────────────
  console.log('\n[C] mini http 交互（成功/失败契约）');
  const srv = makeServer();
  await new Promise((r) => srv.listen(PORT, '127.0.0.1', r));
  await sleep(200);

  try {
    // 刷怪区保存：成功 → api() resolve 数据本体（无 success），走成功分支
    const saveBody = await apiLike('/api/assets/map_001', { method: 'PUT', body: { data: { spawn_regions: [{ region_id: 'r1' }] } } });
    ok('刷怪区保存成功：api() 返回数据本体且不含 success 字段', saveBody && saveBody.id === 'map_001' && saveBody.data && !('success' in saveBody));

    // 刷怪区保存：失败 → api() 抛错（catch 显示真实错误）
    let threw = null;
    try {
      await apiLike('/api/assets/fail', { method: 'PUT', body: { data: { spawn_regions: [] } } });
    } catch (e) { threw = e; }
    ok('刷怪区保存失败：api() 抛错且错误信息来自服务端', !!threw && /服务端校验失败/.test(threw.message));

    // 备份
    const bak = await apiLike('/api/saves/char_ok.sav/backup', { method: 'POST' });
    ok('备份成功：api() 返回数据本体（无 success）', bak && bak.backup && !('success' in bak));

    // 恢复
    const restore = await apiLike('/api/saves/char_ok.sav/restore', { method: 'POST', body: { bak_dir: bak.backup } });
    ok('恢复成功：api() 返回数据本体（无 success）', restore && restore.restored === 'char_ok.sav' && !('success' in restore));

    // 删除
    const del = await apiLike('/api/saves/char_ok.sav', { method: 'DELETE' });
    ok('删除成功：api() 返回数据本体（无 success）', del && del.deleted === 'char_ok.sav' && !('success' in del));

    // 导入：仍读取 imported / save_version
    const imp = await apiLike('/api/saves/import', { method: 'POST', body: { file: 'char_new.sav', content: '{"save_version":10}' } });
    ok('导入成功：api() 返回 imported / save_version（无 success）', imp && imp.imported === 'char_new.sav' && imp.save_version === 10 && !('success' in imp));
  } finally {
    srv.close();
  }

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => { console.error('测试异常：', e); process.exit(1); });
