// tests/edge_cases.test.mjs — 会话 H（AB-PLAN-26 / A132）：安全与边界回归
// 用法：node asset-board/tests/edge_cases.test.mjs   （自起临时服务，端口 5291，令牌开启 + 临时项目副本）
// 覆盖：令牌鉴权开关 / 存档与媒体路径穿越 / limit 上下界与非法值 / q 长度 / 非法 JSON /
//       主键改名 409 影响清单 / force 删除清理引用与掉落条目 / 并发与重复导入幂等 /
//       异常路径发布拒绝 / GM 白名单拒绝非法动作。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PORT = Number(process.env.EDGE_CASES_TEST_PORT || 5291);
const BASE = `http://127.0.0.1:${PORT}`;
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const TOKEN = process.env.EDGE_TEST_TOKEN || 'h-edge-token-2026-12-30';
const DEAD_GM_URL = 'http://127.0.0.1:5399'; // 故意指向未监听端口：验证桥接不可达降级，且避免默认 5291 打到本测试服务自身

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function copyTree(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    const d = path.join(dest, e.name);
    if (e.isDirectory()) copyTree(s, d);
    else if (e.isSymbolicLink()) { try { fs.symlinkSync(fs.readlinkSync(s), d); } catch { /* noop */ } }
    else fs.copyFileSync(s, d);
  }
}
function sha256File(abs) {
  try { return cryptoHash(fs.readFileSync(abs, 'utf8')); } catch { return ''; }
}
import crypto from 'node:crypto';
const cryptoHash = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');


let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};

// ── AB-034 / AB-035 硬断言谓词（正向断言与负向自检共用同一套判定，避免口径漂移） ──
/** AB-034：非法 bak_dir 必须 400 且 errors[0].field === 'bak_dir' */
function bakDirRejected(resp) {
  return !!(resp && resp.status === 400 && resp.success === false
    && Array.isArray(resp.errors) && resp.errors[0] && resp.errors[0].field === 'bak_dir');
}
/** AB-035：响应必须是 200 且 limit 归一到 [1,500]（绝不能 500 / 负数 / 超上限） */
function pagingNormalized(resp) {
  if (!resp || resp.status !== 200 || resp.success === false) return false;
  const lim = resp.data && resp.data.limit;
  return typeof lim === 'number' && Number.isFinite(lim) && lim >= 1 && lim <= 500;
}

/** 负向自检：把服务端源码复制到临时目录并按正则锚点人为破坏行为（只改副本，仓库业务源码零改动） */
function buildPatchedServer(destRoot, patches) {
  const srcServer = path.join(ROOT, 'server');
  fs.mkdirSync(destRoot, { recursive: true });
  fs.cpSync(path.join(srcServer, 'src'), path.join(destRoot, 'src'), { recursive: true });
  try { fs.copyFileSync(path.join(srcServer, 'package.json'), path.join(destRoot, 'package.json')); } catch { /* noop */ }
  try {
    fs.symlinkSync(path.join(srcServer, 'node_modules'), path.join(destRoot, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  } catch { /* noop */ }
  const applied = [];
  for (const p of patches) {
    const abs = path.join(destRoot, p.file);
    const text = fs.readFileSync(abs, 'utf8');
    const re = new RegExp(p.pattern, 'm');
    if (!re.test(text)) throw new Error(`补丁锚点未命中：${p.file} :: ${p.pattern}`);
    fs.writeFileSync(abs, text.replace(re, p.replacement), 'utf8');
    applied.push(p.file);
  }
  return applied;
}

/** 可靠终止子服务：Windows 下 kill() 偶发不生效，需 SIGKILL + 断开 stdio，否则父进程会被管道挂住 */
function stopServer(srv) {
  if (!srv) return;
  try { srv.kill('SIGKILL'); } catch { /* noop */ }
  try { if (srv.stdout) srv.stdout.destroy(); } catch { /* noop */ }
  try { if (srv.stderr) srv.stderr.destroy(); } catch { /* noop */ }
}

/** 取一个空闲端口（负向自检的副本服务用，40000+ 避开 undici 禁用端口与 52xx 会话端口） */
function findFreePort() {
  return new Promise((resolve, reject) => {
    let tries = 0;
    const attempt = () => {
      const port = 40000 + Math.floor(Math.random() * 20000);
      const srv = net.createServer();
      srv.unref();
      srv.once('error', (e) => {
        if (++tries < 40) attempt(); else reject(e);
      });
      srv.listen(port, '127.0.0.1', () => srv.close(() => resolve(port)));
    };
    attempt();
  });
}

async function main() {
  const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-h-edge-'));
  const TMP_PROJECT = path.join(DATA_DIR, 'proj');
  const SAVES_DIR = path.join(DATA_DIR, 'saves');
  fs.mkdirSync(path.join(TMP_PROJECT, 'resources'), { recursive: true });
  fs.mkdirSync(SAVES_DIR, { recursive: true });
  copyTree(path.join(SOURCE_PROJECT, 'resources', 'data'), path.join(TMP_PROJECT, 'resources', 'data'));
  try { fs.symlinkSync(path.join(SOURCE_PROJECT, 'assets'), path.join(TMP_PROJECT, 'assets'), process.platform === 'win32' ? 'junction' : 'dir'); } catch { /* noop */ }
  fs.mkdirSync(path.join(TMP_PROJECT, 'scripts', 'core'), { recursive: true });
  fs.copyFileSync(path.join(SOURCE_PROJECT, 'scripts', 'core', 'g_original_monster_table.gd'), path.join(TMP_PROJECT, 'scripts', 'core', 'g_original_monster_table.gd'));

  const srv = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(ROOT, 'server'),
    env: {
      ...process.env,
      PORT: String(PORT),
      ASSETBOARD_DATA_DIR: DATA_DIR,
      ASSETBOARD_SAVE_DIR: SAVES_DIR,
      ASSETBOARD_TOKEN: TOKEN,
      ASSETBOARD_GM_URL: DEAD_GM_URL,
      ASSETBOARD_GM_TIMEOUT_MS: '1500',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let srvLog = '';
  srv.stdout.on('data', (d) => { srvLog += d; });
  srv.stderr.on('data', (d) => { srvLog += d; });

  const rawFetch = async (method, p, { body, headers = {}, auth = true, rawBody } = {}) => {
    const h = { ...headers };
    if (auth && !h.authorization && !h.cookie) h.authorization = 'Bearer ' + TOKEN;
    if (body !== undefined || rawBody !== undefined) h['content-type'] = h['content-type'] || 'application/json';
    const r = await fetch(BASE + p, { method, headers: h, body: rawBody !== undefined ? rawBody : (body !== undefined ? JSON.stringify(body) : undefined) });
    const text = await r.text();
    let data = null;
    try { data = JSON.parse(text); } catch { data = { success: false, raw: text }; }
    return { status: r.status, ...data };
  };
  const j = (method, p, body) => rawFetch(method, p, { body });

  try {
    // 健康检查在鉴权开启时仍免鉴权
    let health = null;
    for (let i = 0; i < 60; i++) { try { health = await rawFetch('GET', '/api/health', { auth: false }); if (health.success) break; } catch { await sleep(200); } }
    ok('服务已启动（端口 ' + PORT + '）', health && health.success === true && health.data && health.data.token_required === true, srvLog.slice(0, 300));
    if (!health) throw new Error('服务未启动：' + srvLog.slice(-1500));

    console.log('\n[E1] 令牌鉴权开关（ASSETBOARD_TOKEN）');
    const noAuth = await rawFetch('GET', '/api/projects', { auth: false });
    ok('未带令牌访问 /api/projects 返回 401', noAuth.status === 401 && noAuth.success === false, JSON.stringify(noAuth).slice(0, 180));
    const wrongAuth = await rawFetch('GET', '/api/projects', { auth: false, headers: { authorization: 'Bearer wrong-token' } });
    ok('错误令牌返回 401', wrongAuth.status === 401 && wrongAuth.success === false, String(wrongAuth.status));
    const bearer = await rawFetch('GET', '/api/projects', { auth: true });
    ok('Bearer 正确令牌返回 200', bearer.status === 200 && bearer.success === true, JSON.stringify(bearer).slice(0, 160));
    const queryTok = await rawFetch('GET', `/api/projects?token=${encodeURIComponent(TOKEN)}`, { auth: false });
    ok('?token= 查询参数鉴权可用', queryTok.status === 200 && queryTok.success === true, String(queryTok.status));
    const cookieTok = await rawFetch('GET', '/api/projects', { auth: false, headers: { cookie: `assetboard_token=${encodeURIComponent(TOKEN)}` } });
    ok('Cookie 鉴权可用', cookieTok.status === 200 && cookieTok.success === true, String(cookieTok.status));
    ok('未鉴权写请求同样被 401 拦截', (await rawFetch('POST', '/api/projects', { auth: false, body: { name: 'x', path: TMP_PROJECT } })).status === 401, '');

    const pr = await j('POST', '/api/projects', { name: 'h-edge-test', path: TMP_PROJECT });
    const pid = pr.data && pr.data.id;
    ok('临时项目登记成功', pr.status === 200 && pr.success === true && !!pid, JSON.stringify(pr).slice(0, 200));
    const q = `?project=${pid}`;

    console.log('\n[E2] 重复 / 并发导入幂等');
    const imp1 = await j('POST', `/api/projects/${pid}/import${q}`, {});
    ok('首次导入成功且无错误', imp1.status === 200 && imp1.success === true && imp1.data.errors.length === 0 && imp1.data.missing_categories.length === 0, JSON.stringify(imp1.data && imp1.data.errors));
    const sumAssets = async () => {
      const s = await j('GET', `/api/import/status${q}`);
      return (s.data.categories || []).reduce((n, c) => n + c.asset_count, 0);
    };
    const total1 = await sumAssets();
    const imp2 = await j('POST', `/api/projects/${pid}/import${q}`, {});
    ok('重复导入幂等：inserted=0 / updated=0 / unchanged>0',
      imp2.status === 200 && imp2.data.categories.inserted === 0 && imp2.data.categories.updated === 0 && imp2.data.categories.unchanged > 0,
      JSON.stringify(imp2.data && imp2.data.categories));
    const [impA, impB] = await Promise.all([
      j('POST', `/api/projects/${pid}/import${q}`, {}),
      j('POST', `/api/projects/${pid}/import${q}`, {}),
    ]);
    ok('两份并发导入请求均 200 且无错误',
      impA.status === 200 && impA.success === true && impA.data.errors.length === 0
      && impB.status === 200 && impB.success === true && impB.data.errors.length === 0,
      JSON.stringify({ a: impA.errors || impA.data && impA.data.errors, b: impB.errors || impB.data && impB.data.errors }).slice(0, 240));
    ok('并发导入均未产生重复插入/更新（inserted=0 updated=0）',
      impA.data.categories.inserted === 0 && impA.data.categories.updated === 0
      && impB.data.categories.inserted === 0 && impB.data.categories.updated === 0,
      JSON.stringify({ a: impA.data.categories, b: impB.data.categories }));
    const total2 = await sumAssets();
    ok('并发导入后资产总数不变', total2 === total1 && total2 > 0, `${total1} -> ${total2}`);

    console.log('\n[E3] 存档 / 媒体路径穿越');
    const badNames = ['../evil.sav', 'char_../../evil.sav', '..\\evil.sav', 'char_ok.sav/../../evil.sav'];
    for (const name of badNames) {
      const r = await j('POST', '/api/saves/import', { file: name, content: '{"save_version":1}' });
      ok(`存档导入非法文件名被 400 拒绝：${name}`, r.status === 400 && r.success === false && r.errors && r.errors[0].field === 'file', JSON.stringify(r).slice(0, 180));
    }
    const badGet = await rawFetch('GET', `/api/saves/${encodeURIComponent('../char_ok.sav')}?project=${pid}`, { auth: true });
    ok('存档详情路径穿越被 400 拒绝', badGet.status === 400 && badGet.success === false && badGet.errors && badGet.errors[0].field === 'file', JSON.stringify(badGet).slice(0, 180));
    const goodImport = await j('POST', '/api/saves/import', { file: 'char_ok.sav', content: '{"save_version":1,"marker":"safe"}' });
    ok('合法存档导入 char_ok.sav 成功', goodImport.status === 200 && goodImport.success === true && goodImport.data.imported === 'char_ok.sav', JSON.stringify(goodImport).slice(0, 180));
    const savePath = path.join(SAVES_DIR, 'char_ok.sav');
    const saveBytesBefore = fs.readFileSync(savePath);
    const backup = await j('POST', `/api/saves/char_ok.sav/backup${q}`, {});
    ok('存档备份成功并落入台账备份目录', backup.status === 200 && backup.success === true && typeof backup.data.backup === 'string' && backup.data.backup.includes('file_backups'), JSON.stringify(backup.data).slice(0, 180));
    if (backup.success && backup.data.backup) {
      const bakDir = path.basename(backup.data.backup);
      const restored = await j('POST', `/api/saves/char_ok.sav/restore${q}`, { bak_dir: bakDir });
      ok('合法备份目录恢复成功', restored.status === 200 && restored.success === true && restored.data.restored === 'char_ok.sav', JSON.stringify(restored).slice(0, 180));
      const bakFile = path.join(TMP_PROJECT, '.asset-board', 'file_backups', bakDir, 'char_ok.sav');
      ok('合法备份恢复后当前存档与备份文件逐字节一致', fs.existsSync(bakFile) && Buffer.compare(fs.readFileSync(bakFile), fs.readFileSync(savePath)) === 0, bakFile);
    }
    // AB-034 硬断言：restore 的 bak_dir 必须白名单校验 —— 越界/绝对路径/盘符/反斜杠/空字节一律 400（不再是 H 时期的非阻断诊断）
    const outside = path.join(TMP_PROJECT, 'outside');
    fs.mkdirSync(outside, { recursive: true });
    fs.writeFileSync(path.join(outside, 'char_ok.sav'), JSON.stringify({ save_version: 2, marker: 'OUTSIDE_TRAVERSAL' }));
    const illegalBakDirs = ['../../outside', '..\\..\\outside', '..', '../', '/etc/passwd', 'C:\\Windows\\Temp', 'a/../b', 'saves_x\\0evil', 'file_backups', 'saves_../evil'];
    for (const bakDir of illegalBakDirs) {
      const r = await j('POST', `/api/saves/char_ok.sav/restore${q}`, { bak_dir: bakDir });
      ok(`restore 非法 bak_dir 一律 400（field=bak_dir）：${JSON.stringify(bakDir)}`,
        bakDirRejected(r), JSON.stringify(r).slice(0, 180));
    }
    const noBakDir = await j('POST', `/api/saves/char_ok.sav/restore${q}`, {});
    ok('restore 缺少 bak_dir 返回 400（field=bak_dir）', bakDirRejected(noBakDir), JSON.stringify(noBakDir).slice(0, 180));
    const missingBak = await j('POST', `/api/saves/char_ok.sav/restore${q}`, { bak_dir: 'saves_not_exist_20261230' });
    ok('restore 合法格式但备份不存在返回 404（field=bak_dir）',
      missingBak.status === 404 && missingBak.success === false && missingBak.errors && missingBak.errors[0].field === 'bak_dir',
      JSON.stringify(missingBak).slice(0, 180));
    ok('非法 restore 尝试后当前存档字节不变（未越界写回）',
      Buffer.compare(fs.readFileSync(savePath), saveBytesBefore) === 0,
      JSON.stringify({ before: saveBytesBefore.length, after: fs.readFileSync(savePath).length }));
    const mediaBad = await j('GET', `/api/media/file${q}&path=${encodeURIComponent('../../Windows/win.ini')}`);
    ok('媒体文件读取路径穿越被 400 拒绝', mediaBad.status === 400 && mediaBad.success === false && mediaBad.errors[0].field === 'path', JSON.stringify(mediaBad).slice(0, 180));
    const mediaDot = await j('GET', `/api/media/file${q}&path=..`);
    ok('媒体文件 path=.. 被 400 拒绝', mediaDot.status === 400 && mediaDot.success === false, String(mediaDot.status));
    const framesBad = await j('GET', `/api/media/frames${q}&path=${encodeURIComponent('../../Windows/win.ini')}`);
    ok('序列帧读取路径穿越被 400 拒绝', framesBad.status === 400 && framesBad.success === false && framesBad.errors[0].field === 'path', JSON.stringify(framesBad).slice(0, 180));

    console.log('\n[E4] limit 上限 / 负数 / 非整数 与 q 长度边界');
    const sHi = await j('GET', `/api/search${q}&q=${encodeURIComponent('比奇')}&limit=9999`);
    ok('search limit 上限夹到 100', sHi.status === 200 && sHi.data.items.length <= 100 && sHi.data.items.length === Math.min(100, sHi.data.total), JSON.stringify({ n: sHi.data && sHi.data.items && sHi.data.items.length, t: sHi.data && sHi.data.total }));
    const sNeg = await j('GET', `/api/search${q}&q=${encodeURIComponent('比奇')}&limit=-1`);
    ok('search limit=-1 回退默认 30（不返回全量、不 500）', sNeg.status === 200 && sNeg.data.items.length > 0 && sNeg.data.items.length <= 30, JSON.stringify({ n: sNeg.data && sNeg.data.items && sNeg.data.items.length }));
    const sFrac = await j('GET', `/api/search${q}&q=${encodeURIComponent('比奇')}&limit=2.5`);
    ok('search limit=2.5 向下取整为 2（不 500）', sFrac.status === 200 && sFrac.data.items.length <= 2, JSON.stringify({ n: sFrac.data && sFrac.data.items && sFrac.data.items.length }));
    const sNaN = await j('GET', `/api/search${q}&q=${encodeURIComponent('比奇')}&limit=abc`);
    ok('search limit=abc 回退默认上限（200 且 ≤30）', sNaN.status === 200 && sNaN.data.items.length <= 30, JSON.stringify({ n: sNaN.data && sNaN.data.items && sNaN.data.items.length }));
    const dNeg = await j('GET', `/api/domain/items${q}&limit=-5`);
    ok('domain limit=-5 夹到 1', dNeg.status === 200 && dNeg.data.limit === 1 && dNeg.data.items.length === 1, JSON.stringify({ limit: dNeg.data && dNeg.data.limit, n: dNeg.data && dNeg.data.items && dNeg.data.items.length }));
    const dHi = await j('GET', `/api/domain/items${q}&limit=9999`);
    ok('domain limit 上限夹到 200', dHi.status === 200 && dHi.data.limit === 200 && dHi.data.items.length === 200, JSON.stringify({ limit: dHi.data && dHi.data.limit, n: dHi.data && dHi.data.items && dHi.data.items.length }));
    const dFrac = await j('GET', `/api/domain/items${q}&limit=2.5`);
    ok('domain limit=2.5 不 500 且返回条数 ≤2', dFrac.status === 200 && Array.isArray(dFrac.data.items) && dFrac.data.items.length <= 2, JSON.stringify({ limit: dFrac.data && dFrac.data.limit, n: dFrac.data && dFrac.data.items && dFrac.data.items.length }));
    const aHi = await j('GET', `/api/assets${q}&limit=99999&page=1`);
    ok('/api/assets limit 上限夹到 500', aHi.status === 200 && aHi.data.limit === 500 && aHi.data.items.length === 500, JSON.stringify({ limit: aHi.data && aHi.data.limit, n: aHi.data && aHi.data.items && aHi.data.items.length }));
    // AB-035 硬断言：三路由 limit 统一归一到 [1,500]（不再是 H 时期的非阻断诊断）
    const pagingCases = [
      { raw: '-5', expect: 1 },
      { raw: '0', expect: 1 },
      { raw: '2.5', expect: 2 },
      { raw: 'abc', expect: 50 },
      { raw: '1e9', expect: 500 },
    ];
    const pagingRoutes = [
      { path: '/api/assets', itemsKey: 'items' },
      { path: '/api/media', itemsKey: 'items' },
      { path: '/api/validate', itemsKey: 'issues' },
    ];
    for (const route of pagingRoutes) {
      for (const c of pagingCases) {
        const r = await j('GET', `${route.path}${q}&limit=${encodeURIComponent(c.raw)}&page=1`);
        const d = r.data || {};
        const arr = Array.isArray(d[route.itemsKey]) ? d[route.itemsKey] : null;
        const lim = d.limit;
        ok(`${route.path} limit=${c.raw} → 200 且 limit=${c.expect}（归一到 [1,500]，无 500）`,
          pagingNormalized(r) && lim === c.expect && Array.isArray(arr) && arr.length === Math.min(lim, d.total),
          JSON.stringify({ status: r.status, limit: lim, n: arr ? arr.length : null, total: d.total }).slice(0, 200));
      }
    }

    const q1 = await j('GET', `/api/search${q}&q=${encodeURIComponent('木')}`);
    ok('search q 长度 1 → 400（field=q）', q1.status === 400 && q1.success === false && q1.errors && q1.errors[0].field === 'q', JSON.stringify(q1).slice(0, 160));
    const qEmpty = await j('GET', `/api/search${q}&q=`);
    ok('search q 为空 → 400', qEmpty.status === 400 && qEmpty.success === false, String(qEmpty.status));
    const qMissing = await j('GET', `/api/search${q}`);
    ok('search 缺 q → 400', qMissing.status === 400 && qMissing.success === false, String(qMissing.status));
    const q2 = await j('GET', `/api/search${q}&q=${encodeURIComponent('木剑')}`);
    ok('search q 长度 2 → 200', q2.status === 200 && q2.success === true && q2.data.items.length > 0, String(q2.data && q2.data.total));
    const qLong = await j('GET', `/api/search${q}&q=${encodeURIComponent('木剑' + 'a'.repeat(300))}`);
    ok('search q 超长被截断为 100 字符且返回 200', qLong.status === 200 && qLong.success === true && String(qLong.data.q || '').length <= 100, JSON.stringify({ status: qLong.status, qlen: qLong.data && qLong.data.q && qLong.data.q.length }));

    console.log('\n[E5] 非法 JSON body 与参数校验');
    const badJson = await rawFetch('POST', '/api/projects', { rawBody: '{bad json', auth: true });
    ok('非法 JSON body 返回 400 而非 500', badJson.status === 400 && badJson.success === false, JSON.stringify(badJson).slice(0, 180));
    const missingFields = await j('POST', '/api/projects', {});
    ok('缺少 name/path 返回 400', missingFields.status === 400 && missingFields.success === false, JSON.stringify(missingFields).slice(0, 160));
    const badProj = await j('GET', '/api/assets?project=proj_not_exist');
    ok('不存在的 project 指定返回 400（不静默回退）', badProj.status === 400 && badProj.success === false, String(badProj.status));

    console.log('\n[E6] 主键改名 409 影响清单');
    const swordList = await j('GET', `/api/assets${q}&category=item&q=iron_sword`);
    const sword = (swordList.data.items || []).find((x) => x.biz_key === 'iron_sword');
    ok('找到 iron_sword 资产', !!sword, JSON.stringify(swordList.data && swordList.data.total));
    const ren = await j('PUT', `/api/assets/${sword.id}${q}`, { biz_key: 'iron_sword_h_renamed' });
    const imp = ren.impact || {};
    ok('改名未带 cascade → 409', ren.status === 409 && ren.success === false && ren.errors && ren.errors[0].field === 'biz_key', JSON.stringify(ren).slice(0, 220));
    ok('409 响应带完整影响清单（drops/shops/quests/relations/total）',
      ['drops', 'shops', 'quests', 'spawns', 'monsters', 'relations', 'total'].every((k) => k in imp) && imp.total > 0,
      JSON.stringify(imp).slice(0, 240));
    const afterRen = await j('GET', `/api/assets/${sword.id}${q}`);
    ok('409 后主键未被修改', afterRen.data.biz_key === 'iron_sword', afterRen.data.biz_key);
    const monList = await j('GET', `/api/assets${q}&category=monster&limit=5`);
    const mon = (monList.data.items || [])[0];
    const monNewKey = mon && mon.biz_key.startsWith('mob_') ? mon.biz_key.replace(/^mob_/, 'mob_changed_') : (mon ? mon.biz_key + '_changed' : 'mob_x');
    const renMon = await j('PUT', `/api/assets/${mon.id}${q}`, { biz_key: monNewKey });
    ok('怪物改主键改变 kind → 409 且说明无法自动同步',
      renMon.status === 409 && renMon.success === false && /kind/i.test(JSON.stringify(renMon.errors || [])) && !!renMon.impact,
      JSON.stringify(renMon.errors || '').slice(0, 220));

    console.log('\n[E7] force 删除清理引用与掉落条目');
    const hpList = await j('GET', `/api/assets${q}&category=item&q=health_potion`);
    const hp = (hpList.data.items || []).find((x) => x.biz_key === 'health_potion');
    ok('找到被引用道具 health_potion', !!hp, JSON.stringify(hpList.data && hpList.data.total));
    const delNo = await j('DELETE', `/api/assets/${hp.id}${q}`);
    ok('被引用道具删除未带 force → 409 并返回影响清单', delNo.status === 409 && delNo.success === false && delNo.impact && delNo.impact.total > 0 && delNo.impact.relations > 0, JSON.stringify(delNo).slice(0, 220));
    const stillThere = await j('GET', `/api/assets/${hp.id}${q}`);
    ok('409 后资产仍存在', stillThere.status === 200 && stillThere.success === true, String(stillThere.status));
    const dbPath = path.join(TMP_PROJECT, '.asset-board', 'asset-board.db');
    const db = new DatabaseSync(dbPath);
    const probBefore = db.prepare('SELECT COUNT(*) c FROM prob_entry WHERE project_id = ? AND target_key = ?').get(pid, hp.biz_key).c;
    ok('删除前存在指向 health_potion 的掉落条目', probBefore > 0, `prob=${probBefore}`);
    const delForce = await j('DELETE', `/api/assets/${hp.id}${q}&force=1`);
    ok('force=1 删除成功并报告清理数量',
      delForce.status === 200 && delForce.success === true && delForce.data.forced === true
      && delForce.data.prob_entries_removed === probBefore,
      JSON.stringify(delForce.data || delForce.errors).slice(0, 220));
    const probAfter = db.prepare('SELECT COUNT(*) c FROM prob_entry WHERE project_id = ? AND target_key = ?').get(pid, hp.biz_key).c;
    const dangling = db.prepare(`SELECT COUNT(*) c FROM asset_relation r
      WHERE NOT EXISTS (SELECT 1 FROM asset a WHERE a.id = r.from_id) OR NOT EXISTS (SELECT 1 FROM asset a WHERE a.id = r.to_id)`).get().c;
    const assetGone = db.prepare('SELECT COUNT(*) c FROM asset WHERE id = ?').get(hp.id).c;
    ok('force 删除后掉落条目已清理（prob_entry=0）', probAfter === 0, `probAfter=${probAfter}`);
    ok('force 删除后 asset_relation 无悬空边', dangling === 0, `dangling=${dangling}`);
    ok('force 删除后 asset 行已移除', assetGone === 0, `rows=${assetGone}`);
    db.close();
    const valAfterDel = await j('GET', `/api/validate${q}`);
    const errAfterDel = (valAfterDel.data.issues || []).filter((i) => i.severity === 'error');
    ok('force 删除后校验无新增悬挂引用（error 仍为 4 条真实缺失）',
      errAfterDel.length === 4 && errAfterDel.every((e) => e.code === 'dangling_ref' && /npc_board|npc_guard/.test(e.message)),
      JSON.stringify(errAfterDel.map((e) => `${e.category}:${e.biz_key}:${e.message}`).slice(0, 4)));

    console.log('\n[E8] 异常路径发布拒绝');
    const npcFile = path.join(TMP_PROJECT, 'resources/data/original/npcs.json');
    const setFile = path.join(TMP_PROJECT, 'resources/data/original/set_bonuses.json');
    const npcHashBefore = sha256File(npcFile);
    const setHashBefore = sha256File(setFile);
    const pubNpc = await j('POST', `/api/publish${q}`, { category: 'original_npc', include_prob: false, include_config: false });
    ok('只读分类 original_npc 发布被 blocked（不生成 job）',
      pubNpc.status === 200 && pubNpc.success === true && !pubNpc.data.job_id && pubNpc.data.files.length === 0
      && pubNpc.data.blocked.length > 0 && pubNpc.data.blocked.every((b) => /只读|尚未开放|不能写回/.test(b.reason)),
      JSON.stringify(pubNpc.data && { job: pubNpc.data.job_id, blocked: pubNpc.data.blocked.length, r: pubNpc.data.blocked[0] && pubNpc.data.blocked[0].reason }).slice(0, 220));
    const pubSet = await j('POST', `/api/publish${q}`, { category: 'equip_set', include_prob: false, include_config: false });
    ok('只读分类 equip_set 发布被 blocked', pubSet.status === 200 && pubSet.success === true && !pubSet.data.job_id && pubSet.data.blocked.length > 0, JSON.stringify(pubSet.data && pubSet.data.blocked[0]).slice(0, 180));
    const pubMon = await j('POST', `/api/publish${q}`, { category: 'monster', include_prob: false, include_config: false });
    ok('只读分类 monster 发布被 blocked', pubMon.status === 200 && pubMon.success === true && !pubMon.data.job_id && pubMon.data.blocked.length > 0 && /怪物属性尚未开放写回/.test(pubMon.data.blocked[0].reason || ''), JSON.stringify(pubMon.data && pubMon.data.blocked[0]).slice(0, 200));
    ok('只读发布拒绝后源文件字节未被改写', sha256File(npcFile) === npcHashBefore && sha256File(setFile) === setHashBefore, '');
    const pubNone = await j('POST', `/api/publish${q}`, { asset_ids: ['ast_does_not_exist'], include_prob: false, include_config: false });
    ok('不存在的 asset_id 发布为无变更 no-op（不建 job）', pubNone.status === 200 && pubNone.success === true && pubNone.data.job_id === null && pubNone.data.files.length === 0, JSON.stringify(pubNone.data).slice(0, 180));
    const pubTraversal = await j('POST', `/api/publish${q}`, { asset_ids: ['../../etc/passwd', 'ast_does_not_exist'], include_prob: false, include_config: false });
    ok('异常路径 asset_id 发布被 no-op 拒绝', pubTraversal.status === 200 && pubTraversal.success === true && pubTraversal.data.job_id === null && pubTraversal.data.files.length === 0, JSON.stringify(pubTraversal.data).slice(0, 180));
    const pubBadProj = await j('POST', '/api/publish?project=proj_not_exist', { asset_ids: [sword.id] });
    ok('不存在的 project 发布返回 400', pubBadProj.status === 400 && pubBadProj.success === false, JSON.stringify(pubBadProj).slice(0, 180));

    console.log('\n[E9] GM 白名单拒绝非法动作 / 桥接不可达降级');
    for (const type of ['save_file', 'evil_action', '']) {
      const r = await j('POST', `/api/gm/action${q}`, { type, args: {} });
      ok(`GM 动作「${type || '(空)'}」被白名单拒绝且不转发`,
        r.status === 200 && r.success === true && r.data.ok === false && r.data.error === 'action_not_allowed',
        JSON.stringify(r.data || r.errors).slice(0, 200));
    }
    const gmAllowed = await j('POST', `/api/gm/action${q}`, { type: 'set_level', args: { level: 5 } });
    ok('合法 GM 动作在桥接不可达时返回 503 + 明确原因（非 500）',
      gmAllowed.status === 503 && gmAllowed.success === false && /桥接/.test(String(gmAllowed.errors && gmAllowed.errors[0] && gmAllowed.errors[0].message || '')),
      JSON.stringify(gmAllowed).slice(0, 220));
    const gmNoAuth = await rawFetch('POST', `/api/gm/action${q}`, { auth: false, body: { type: 'set_level' } });
    ok('未鉴权 GM 请求被 401 拦截', gmNoAuth.status === 401 && gmNoAuth.success === false, String(gmNoAuth.status));

    console.log('\n[E10] 负向自检：人为破坏 AB-034/AB-035 防护，确认硬断言确实会失败');
    // 做法：把服务端源码复制到临时目录，在副本里移除 bak_dir 白名单与根目录边界（等价 AB-034 修复前），
    // 并把三路由 parsePagingInt 退化为 Number(raw)（等价 AB-035 修复前），再验证硬断言在回归态下失败。
    // 只改临时副本：仓库业务源码零改动；真实游戏仓零写入。
    let negSrv = null;
    const negDirs = [];
    try {
      const NEG_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-w-neg-server-'));
      const NEG_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-w-neg-data-'));
      negDirs.push(NEG_ROOT, NEG_DATA);
      const NEG_PROJECT = path.join(NEG_DATA, 'proj');
      fs.mkdirSync(NEG_PROJECT, { recursive: true });
      // 越界目标目录：等价 AB-034 修复前，bak_dir='../../outside' 可读到它
      const negOutside = path.join(NEG_PROJECT, 'outside');
      fs.mkdirSync(negOutside, { recursive: true });
      fs.writeFileSync(path.join(negOutside, 'char_ok.sav'), JSON.stringify({ save_version: 2, marker: 'OUTSIDE_TRAVERSAL' }));
      const negSaves = path.join(NEG_DATA, 'saves');
      fs.mkdirSync(negSaves, { recursive: true });
      fs.writeFileSync(path.join(negSaves, 'char_ok.sav'), JSON.stringify({ save_version: 1, marker: 'safe' }));
      const naivePaging = {
        file: 'src/routes/assets.js',
        pattern: 'function parsePagingInt\\(raw, fallback, max\\) \\{[\\s\\S]*?\\n\\}',
        replacement: `function parsePagingInt(raw, fallback, max) {
  if (raw === undefined || raw === null) return fallback;
  return Number(raw); // W 负向自检：移除 AB-035 的有限数/floor/夹紧归一
}`,
      };
      buildPatchedServer(NEG_ROOT, [
        {
          file: 'src/core/saveFile.js',
          pattern: 'export function isSafeBackupDirName\\(bakDir\\) \\{[\\s\\S]*?\\n\\}',
          replacement: `export function isSafeBackupDirName(bakDir) {
  return true; // W 负向自检：移除 AB-034 备份目录白名单
}`,
        },
        {
          file: 'src/core/saveFile.js',
          pattern: 'export function readSaveBackup\\([\\s\\S]*?\\n\\}',
          replacement: `export function readSaveBackup(projectPath, dir, name, bakDir) {
  if (!isSafeSaveName(name)) return null;
  const root = path.join(projectPath, '.asset-board', 'file_backups');
  const abs = path.join(root, String(bakDir || ''), name);
  try {
    if (!fs.existsSync(abs)) return null;
    return fs.readFileSync(abs, 'utf8');
  } catch { return null; }
}`,
        },
        { ...naivePaging, file: 'src/routes/assets.js' },
        { ...naivePaging, file: 'src/routes/media.js' },
        { ...naivePaging, file: 'src/routes/validate.js' },
      ]);
      const negPort = await findFreePort();
      negSrv = spawn(process.execPath, ['src/index.js'], {
        cwd: NEG_ROOT,
        env: {
          ...process.env,
          PORT: String(negPort),
          ASSETBOARD_DATA_DIR: NEG_DATA,
          ASSETBOARD_SAVE_DIR: negSaves,
          ASSETBOARD_TOKEN: TOKEN,
          ASSETBOARD_GM_URL: DEAD_GM_URL,
          ASSETBOARD_GM_TIMEOUT_MS: '1500',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let negLog = '';
      negSrv.stdout.on('data', (d) => { negLog += d; });
      negSrv.stderr.on('data', (d) => { negLog += d; });
      const nj = async (method, p, body) => {
        const r = await fetch(`http://127.0.0.1:${negPort}` + p, {
          method,
          headers: { 'content-type': 'application/json', authorization: 'Bearer ' + TOKEN },
          body: body ? JSON.stringify(body) : undefined,
        });
        let data = null;
        try { data = await r.json(); } catch { data = { success: false, raw: await r.text().catch(() => '') }; }
        return { status: r.status, ...data };
      };
      let negHealth = null;
      for (let i = 0; i < 60; i++) { try { negHealth = await nj('GET', '/api/health'); if (negHealth.success) break; } catch { await sleep(200); } }
      ok('负向自检副本服务已启动（人为破坏防护的服务端副本）', !!(negHealth && negHealth.success), negLog.slice(-600));
      const negPr = await nj('POST', '/api/projects', { name: 'w-neg-edge', path: NEG_PROJECT });
      const negPid = negPr.data && negPr.data.id;
      ok('负向自检副本服务登记独立临时项目成功', !!negPid, JSON.stringify(negPr).slice(0, 220));
      const nq = `?project=${negPid}`;

      console.log('  -- AB-034 回归态 --');
      const travNeg = await nj('POST', `/api/saves/char_ok.sav/restore${nq}`, { bak_dir: '../../outside' });
      ok('负向自检：移除白名单后 bak_dir 越界恢复成功（回归态成立）', travNeg.status === 200 && travNeg.success === true, JSON.stringify(travNeg).slice(0, 200));
      const outsideNow = fs.readFileSync(path.join(negSaves, 'char_ok.sav'), 'utf8');
      ok('负向自检：越界目录内容确实被写回当前存档（回归态成立）', /OUTSIDE_TRAVERSAL/.test(outsideNow), outsideNow.slice(0, 140));
      ok('负向自检：AB-034 硬断言在回归态下失败（能捕获穿越回归）', !bakDirRejected(travNeg), JSON.stringify({ status: travNeg.status }));

      console.log('  -- AB-035 回归态 --');
      const negFrac = await nj('GET', `/api/assets${nq}&limit=2.5&page=1`);
      const negNeg = await nj('GET', `/api/assets${nq}&limit=-5&page=1`);
      ok('负向自检：移除分页归一后 limit=2.5 触发 500 / limit=-5 越界（回归态成立）',
        negFrac.status >= 500 || (negNeg.status === 200 && !(negNeg.data && negNeg.data.limit >= 1 && negNeg.data.limit <= 500)),
        JSON.stringify({ frac: negFrac.status, neg: negNeg.status, negLimit: negNeg.data && negNeg.data.limit }));
      ok('负向自检：AB-035 硬断言在回归态下失败（能捕获分页回归）',
        !pagingNormalized(negFrac) && !pagingNormalized(negNeg),
        JSON.stringify({ frac: negFrac.status, neg: negNeg.status, negLimit: negNeg.data && negNeg.data.limit }));
    } catch (e) {
      fail++;
      console.error('  ✗ 负向自检执行异常（不得记为通过）:', e);
    } finally {
      stopServer(negSrv);
      for (const d of negDirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* noop */ } }
    }

    console.log(`\nedge_cases.test.mjs: 通过 ${pass} / 失败 ${fail}（端口 ${PORT}）`);
    process.exitCode = fail ? 1 : 0;
  } catch (e) {
    fail++;
    console.error('edge_cases.test.mjs 异常:', e, srvLog.slice(-2000));
    process.exitCode = 1;
  } finally {
    stopServer(srv);
    await sleep(150);
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* noop */ }
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main().catch((e) => {
    console.error('edge_cases.test.mjs 未捕获异常:', e);
    process.exitCode = 1;
  }).finally(() => {
    // 正常走自然退出（stdout 完整冲刷，末行汇总不丢）；若仍有残留句柄把进程挂住，5s 后强制退出，避免门禁卡在 running
    setTimeout(() => process.exit(process.exitCode || 0), 5000).unref();
  });
}
