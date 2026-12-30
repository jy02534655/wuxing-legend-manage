// tests/low_risk_hardening.test.mjs — 会话 CZ（AB-PLAN-120 / AB-REQ-124 / A226 / AB-072）：
// CN-R10～R15 低危合规收敛单测。端口 5196 预留（纯函数测试不启动服务），隔离临时项目，
// 不写真实库、不重启 5280、不修改 index.js/media.js/gm.js/search.js/api.js。
// 覆盖：符号链接越界拒绝、token 脱敏与短期签名过期/篡改、GM 参数类型与范围拒绝及留痕字段、
//       挂载红线（/api+token 之后 / observability 探针白名单 / media/unused 防双前缀 / projectOps.clone 需写锁）
//       与无 token loopback / saves 全局豁免声明的源码级对拍。
// 用法：node asset-board/tests/low_risk_hardening.test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.join(HERE, '..');
const CORE = path.join(REPO, 'server', 'src', 'core');
const ROUTES = path.join(REPO, 'server', 'src', 'routes');
const DOCS = path.join(REPO, '..', 'docs');
const REPORTS = path.join(REPO, '..', 'reports');
const PORT = Number(process.env.LOW_RISK_PORT || 5196);

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) {
    pass += 1;
    console.log(`  PASS ${name}`);
  } else {
    fail += 1;
    console.log(`  FAIL ${name} ${extra}`);
  }
};

const read = (p) => fs.readFileSync(p, 'utf8');
const modUrl = (name) => pathToFileURL(path.join(CORE, name)).href;

function symlinkDir(target, link) {
  if (process.platform === 'win32') {
    fs.symlinkSync(target, link, 'junction');
  } else {
    fs.symlinkSync(target, link, 'dir');
  }
}

// ---------- 1. mediaPathGuard：realpathSync 二次校验，拒绝符号链接越界 ----------
async function testMediaPathGuard(tmpRoot) {
  const { assertPathWithinRoot, findSymlinkEscapes } = await import(modUrl('mediaPathGuard.js'));
  const root = path.join(tmpRoot, 'proj');
  const insideDir = path.join(root, 'resources', 'data');
  fs.mkdirSync(insideDir, { recursive: true });
  fs.writeFileSync(path.join(insideDir, 'ok.json'), '{"ok":true}');

  const r1 = assertPathWithinRoot('resources/data/ok.json', root, { mustBeFile: true });
  ok('合法相对路径通过并返回 realpath', r1.ok === true && r1.code === 'ok' && !!r1.real, JSON.stringify(r1));

  const r2 = assertPathWithinRoot('../../outside.txt', root);
  ok('目录穿越被拒 (outside_root)', r2.ok === false && r2.code === 'outside_root', JSON.stringify(r2));

  const r3 = assertPathWithinRoot(path.join(tmpRoot, 'outside-abs.txt'), root);
  ok('绝对路径越界被拒 (outside_root)', r3.ok === false && r3.code === 'outside_root', JSON.stringify(r3));

  const r4 = assertPathWithinRoot('', root);
  ok('空路径被拒 (invalid_rel)', r4.ok === false && r4.code === 'invalid_rel', JSON.stringify(r4));

  const r5 = assertPathWithinRoot('resources/data/ok.json\0.txt', root);
  ok('空字节路径被拒 (invalid_rel)', r5.ok === false && r5.code === 'invalid_rel', JSON.stringify(r5));

  const r6 = assertPathWithinRoot('resources/data/ok.json', path.join(tmpRoot, 'nope-root'));
  ok('不存在的根被拒 (invalid_root)', r6.ok === false && r6.code === 'invalid_root', JSON.stringify(r6));

  const r7 = assertPathWithinRoot('resources/data/missing.json', root, { mustExist: true });
  ok('mustExist 缺失返回 not_found', r7.ok === false && r7.code === 'not_found', JSON.stringify(r7));

  const r8 = assertPathWithinRoot('resources/data', root, { mustExist: true, mustBeFile: true });
  ok('mustBeFile 目录返回 not_file', r8.ok === false && r8.code === 'not_file', JSON.stringify(r8));

  // 真实符号链接越界（Windows 用 junction，免管理员权限）
  const outside = path.join(tmpRoot, 'outside');
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'top-secret');
  const escapeLink = path.join(root, 'escape');
  let linkMade = false;
  try {
    symlinkDir(outside, escapeLink);
    linkMade = true;
  } catch (e) {
    ok('符号链接越界被 realpath 拦截（建链失败跳过）', true, `symlink err: ${e.message}`);
  }
  if (linkMade) {
    const r9 = assertPathWithinRoot('escape/secret.txt', root, { mustExist: true, mustBeFile: true });
    ok('符号链接目录逃逸被拒 (outside_root)', r9.ok === false && r9.code === 'outside_root', JSON.stringify(r9));
    const r10 = assertPathWithinRoot('escape/not-created-yet.txt', root, { mustExist: false });
    ok('符号链接目录下未来文件也被祖先 realpath 拒绝', r10.ok === false && r10.code === 'outside_root', JSON.stringify(r10));

    const scan = findSymlinkEscapes(root, { maxDepth: 4 });
    ok('findSymlinkEscapes 检出逃逸符号链接', scan.ok === false && scan.code === 'symlink_escape' && scan.escapes.length >= 1, JSON.stringify(scan));

    // 根内合法符号链接（指向根内）不应误报
    const insideLink = path.join(root, 'alias-in');
    symlinkDir(insideDir, insideLink);
    const r11 = assertPathWithinRoot('alias-in/ok.json', root, { mustExist: true, mustBeFile: true });
    ok('根内合法符号链接通过（不误杀）', r11.ok === true && r11.code === 'ok', JSON.stringify(r11));

    fs.rmSync(escapeLink, { recursive: true, force: true });
    const scanAfter = findSymlinkEscapes(root, { maxDepth: 4 });
    ok('移除逃逸链接后巡检通过', scanAfter.ok === true && scanAfter.escapes.length === 0, JSON.stringify(scanAfter));
  }
}

// ---------- 2. tokenHygiene：脱敏 + 短期签名（过期 / 篡改 / 错 secret / 缺 secret） ----------
async function testTokenHygiene() {
  const { redactTokenInUrl, looksLikeTokenLeak, signMediaUrl, verifyMediaUrl } = await import(modUrl('tokenHygiene.js'));

  const secretToken = 'abcdef1234567890abcdef1234567890';
  const absLeak = `http://127.0.0.1:5280/api/media/file?path=x&token=${secretToken}&access_token=v2secret&api_key=k3secret&key=k4secret&project=p1`;
  const redacted = redactTokenInUrl(absLeak);
  ok('绝对 URL 多令牌 query 全部脱敏', !redacted.includes(secretToken) && !redacted.includes('v2secret') && !redacted.includes('k3secret') && !redacted.includes('k4secret'), redacted);
  ok('脱敏后保留非令牌参数与 REDACTED 标记', redacted.includes('path=x') && redacted.includes('project=p1') && redacted.includes('REDACTED'), redacted);

  const relLeak = `/api/media/file?path=x&token=${secretToken}`;
  const relRedacted = redactTokenInUrl(relLeak);
  ok('相对 URL /api/... 令牌 query 脱敏', !relRedacted.includes(secretToken) && relRedacted.includes('REDACTED') && relRedacted.startsWith('/api/media/file'), relRedacted);

  const hashUrl = `http://127.0.0.1:5280/app#token=${secretToken}`;
  ok('fragment 令牌被脱敏', !redactTokenInUrl(hashUrl).includes(secretToken), redactTokenInUrl(hashUrl));

  const cleanUrl = 'http://127.0.0.1:5280/api/media/file?path=x';
  ok('无令牌 URL 原样返回', redactTokenInUrl(cleanUrl) === cleanUrl);
  ok('looksLikeTokenLeak 识别 query 令牌', looksLikeTokenLeak(absLeak) === true);
  ok('looksLikeTokenLeak 识别 Bearer 令牌', looksLikeTokenLeak(`Authorization: Bearer ${secretToken}`) === true);
  ok('looksLikeTokenLeak 不误报干净 URL', looksLikeTokenLeak(cleanUrl) === false);
  ok('已脱敏 URL 不会被判泄露', looksLikeTokenLeak(redacted) === false, redacted);

  const secret = 'cz-test-secret';
  const now = 1_800_000_000;
  const signed = signMediaUrl({ url: cleanUrl, secret, ttlSeconds: 60, nowSeconds: now });
  ok('签名 URL 携带 expires 与 sig', signed.includes('expires=1800000060') && /[?&]sig=[a-f0-9]{64}/.test(signed), signed);

  const v1 = verifyMediaUrl(signed, secret, { nowSeconds: now + 10 });
  ok('短期签名在有效期内通过并还原资源 URL', v1.ok === true && v1.code === 'ok' && v1.url === cleanUrl && v1.expires === now + 60, JSON.stringify(v1));

  const v2 = verifyMediaUrl(signed, secret, { nowSeconds: now + 61 });
  ok('过期签名被拒 (expired)', v2.ok === false && v2.code === 'expired', JSON.stringify(v2));

  const tamperedSig = signed.replace(/sig=[a-f0-9]+/, 'sig=' + '0'.repeat(64));
  const v3 = verifyMediaUrl(tamperedSig, secret, { nowSeconds: now + 10 });
  ok('篡改 sig 被拒 (signature_mismatch)', v3.ok === false && v3.code === 'signature_mismatch', JSON.stringify(v3));

  const tamperedPath = signed.replace('path=x', 'path=y');
  const v4 = verifyMediaUrl(tamperedPath, secret, { nowSeconds: now + 10 });
  ok('篡改 resource query 被拒 (signature_mismatch)', v4.ok === false && v4.code === 'signature_mismatch', JSON.stringify(v4));

  const tamperedExp = signed.replace(`expires=${now + 60}`, `expires=${now + 999}`);
  const v5 = verifyMediaUrl(tamperedExp, secret, { nowSeconds: now + 10 });
  ok('篡改 expires 被拒 (signature_mismatch)', v5.ok === false && v5.code === 'signature_mismatch', JSON.stringify(v5));

  const v6 = verifyMediaUrl(signed, 'wrong-secret', { nowSeconds: now + 10 });
  ok('错误 secret 被拒 (signature_mismatch)', v6.ok === false && v6.code === 'signature_mismatch', JSON.stringify(v6));

  const v7 = verifyMediaUrl(cleanUrl, secret, { nowSeconds: now });
  ok('无签名参数被拒 (missing_sig)', v7.ok === false && v7.code === 'missing_sig', JSON.stringify(v7));

  let threw = false;
  try {
    signMediaUrl({ url: cleanUrl, secret: '', nowSeconds: now });
  } catch (e) {
    threw = e && e.code === 'media_sign_secret_missing';
  }
  ok('缺 secret 签名显式抛错 (media_sign_secret_missing)', threw === true);

  let threwTtl = false;
  try {
    signMediaUrl({ url: cleanUrl, secret, ttlSeconds: 0, nowSeconds: now });
  } catch (e) {
    threwTtl = e && e.code === 'invalid_ttl';
  }
  ok('非法 TTL 显式抛错 (invalid_ttl)', threwTtl === true);

  const relSigned = signMediaUrl({ url: '/api/media/file?path=x', secret, ttlSeconds: 30, nowSeconds: now });
  const vRel = verifyMediaUrl(relSigned, secret, { nowSeconds: now + 1 });
  ok('相对媒体 URL 同样支持短期签名', vRel.ok === true && vRel.url === '/api/media/file?path=x', JSON.stringify(vRel));
}

// ---------- 3. gmArgSchema：按 gm.js 合同校验类型/范围 + 拒绝留痕字段 ----------
function parseGmContractsFromSource(src) {
  const blockMatch = src.match(/const ACTION_CONTRACTS = \{([\s\S]*?)\n\};/);
  if (!blockMatch) return null;
  const block = blockMatch[1];
  const starts = [...block.matchAll(/^  ([a-z_]+): \{/gm)].map((m) => ({ name: m[1], idx: m.index }));
  const out = {};
  for (let i = 0; i < starts.length; i += 1) {
    const slice = block.slice(starts[i].idx, i + 1 < starts.length ? starts[i + 1].idx : block.length);
    const args = [...slice.matchAll(/name: '([a-z_]+)', kind: '([a-z]+)', required: (true|false)/g)]
      .map((m) => ({ name: m[1], kind: m[2], required: m[3] === 'true' }));
    out[starts[i].name] = args;
  }
  return out;
}

async function testGmArgSchema() {
  const { validateGmArgs, buildArgSchema, buildGmAudit, GM_ARG_CONTRACTS } = await import(modUrl('gmArgSchema.js'));
  const at = '2026-12-30T15:40:00.000Z';

  const r1 = validateGmArgs('set_level', { level: 10 }, GM_ARG_CONTRACTS, { operator: 'cz', now: at });
  ok('合法 set_level 通过', r1.ok === true && r1.normalized.level === 10 && r1.errors.length === 0, JSON.stringify(r1));
  ok('通过时产出审计留痕字段', r1.audit.kind === 'gm_arg_accepted' && r1.audit.ok === true && r1.audit.rejected === false && r1.audit.action === 'set_level' && r1.audit.operator === 'cz' && r1.audit.at === at, JSON.stringify(r1.audit));

  ok('范围边界 set_level=1 通过', validateGmArgs('set_level', { level: 1 }).ok === true);
  ok('范围边界 set_level=200 通过', validateGmArgs('set_level', { level: 200 }).ok === true);

  const r2 = validateGmArgs('set_level', { level: 201 }, GM_ARG_CONTRACTS, { operator: 'cz', now: at });
  ok('超过上限 set_level=201 被拒 (out_of_range)', r2.ok === false && r2.errors.some((e) => e.field === 'level' && e.code === 'out_of_range'), JSON.stringify(r2.errors));
  ok('拒绝时输出可留痕字段', r2.audit.kind === 'gm_arg_rejected' && r2.audit.rejected === true && r2.audit.phase === 'validation' && r2.audit.fields.includes('level') && r2.audit.codes.includes('out_of_range') && r2.audit.error_count === 1 && r2.audit.action === 'set_level' && r2.audit.operator === 'cz' && r2.audit.at === at, JSON.stringify(r2.audit));

  const r3 = validateGmArgs('set_level', { level: 0 });
  ok('低于下限 set_level=0 被拒 (out_of_range)', r3.ok === false && r3.errors.some((e) => e.code === 'out_of_range'), JSON.stringify(r3.errors));

  const r4 = validateGmArgs('set_level', { level: 'abc' });
  ok('类型错误被拒 (invalid_type)', r4.ok === false && r4.errors.some((e) => e.field === 'level' && e.code === 'invalid_type'), JSON.stringify(r4.errors));

  const r5 = validateGmArgs('set_level', { level: 10.5 });
  ok('非整数被拒 (invalid_type)', r5.ok === false && r5.errors.some((e) => e.code === 'invalid_type'), JSON.stringify(r5.errors));

  const r6 = validateGmArgs('set_level', {});
  ok('缺必填参数被拒 (missing_required)', r6.ok === false && r6.errors.some((e) => e.field === 'level' && e.code === 'missing_required'), JSON.stringify(r6.errors));

  const r7 = validateGmArgs('set_level', { level: 5, evil: 'x' });
  ok('未知参数被拒 (unknown_arg)', r7.ok === false && r7.errors.some((e) => e.field === 'evil' && e.code === 'unknown_arg'), JSON.stringify(r7.errors));

  const r8 = validateGmArgs('hack', {}, GM_ARG_CONTRACTS, { now: at });
  ok('未知动作被拒 (unknown_action)', r8.ok === false && r8.errors[0].code === 'unknown_action' && r8.audit.fields.includes('action') && r8.audit.codes.includes('unknown_action'), JSON.stringify(r8));

  const r9 = validateGmArgs('teleport', { map_id: 'town' });
  ok('可选 bool 缺省取默认 false', r9.ok === true && r9.normalized.ignore_level === false, JSON.stringify(r9));

  const r10 = validateGmArgs('teleport', { map_id: '   ' });
  ok('空白字符串被拒 (invalid_type)', r10.ok === false && r10.errors.some((e) => e.field === 'map_id' && e.code === 'invalid_type'), JSON.stringify(r10.errors));

  const r11 = validateGmArgs('teleport', { map_id: 'x'.repeat(65) });
  ok('字符串超长被拒 (too_long)', r11.ok === false && r11.errors.some((e) => e.field === 'map_id' && e.code === 'too_long'), JSON.stringify(r11.errors));

  const r12 = validateGmArgs('set_game_time', { minutes: 1439 });
  ok('分钟边界 1439 通过', r12.ok === true && r12.normalized.minutes === 1439);
  const r13 = validateGmArgs('set_game_time', { minutes: 1440 });
  ok('分钟越界 1440 被拒 (out_of_range)', r13.ok === false && r13.errors.some((e) => e.code === 'out_of_range'));

  const r14 = validateGmArgs('spawn_monsters', { kind: 'hen', count: 0, level: 1 });
  ok('刷怪数量 0 被拒 (out_of_range)', r14.ok === false && r14.errors.some((e) => e.field === 'count' && e.code === 'out_of_range'), JSON.stringify(r14.errors));
  const r15 = validateGmArgs('spawn_monsters', { kind: 'hen', count: 1, level: 201 });
  ok('刷怪等级 201 被拒 (out_of_range)', r15.ok === false && r15.errors.some((e) => e.field === 'level' && e.code === 'out_of_range'), JSON.stringify(r15.errors));

  const r16 = validateGmArgs('give_item', { item_id: 'iron_sword', qty: 0 });
  ok('给物品数量 0 被拒 (out_of_range)', r16.ok === false && r16.errors.some((e) => e.field === 'qty' && e.code === 'out_of_range'));

  const r17 = validateGmArgs('add_gold', { amount: -50 });
  ok('add_gold 允许负数（合同：正增负减）', r17.ok === true && r17.normalized.amount === -50);

  const r18 = validateGmArgs('list_items', { x: 1 });
  ok('只读动作拒绝多余参数 (unknown_arg)', r18.ok === false && r18.errors.some((e) => e.code === 'unknown_arg'));

  const r19 = validateGmArgs('set_level', [10]);
  ok('args 非对象被拒 (invalid_args)', r19.ok === false && r19.errors.some((e) => e.code === 'invalid_args'));

  const manualAudit = buildGmAudit({ action: 'set_gold', args: { value: 1, extra: 2 }, errors: [{ field: 'value', code: 'out_of_range', message: 'x' }], operator: 'gm-user', phase: 'bridge', now: at });
  ok('buildGmAudit 支持 bridge 拒绝留痕', manualAudit.kind === 'gm_arg_rejected' && manualAudit.phase === 'bridge' && manualAudit.operator === 'gm-user' && manualAudit.args_keys.join(',') === 'extra,value', JSON.stringify(manualAudit));

  const schema = buildArgSchema('set_level');
  ok('buildArgSchema 派生 required 与范围约束', schema.required.includes('level') && schema.arg_types.level === 'int' && schema.constraints.level.min === 1 && schema.constraints.level.max === 200, JSON.stringify(schema));

  // 与 gm.js ACTION_CONTRACTS 静态对拍（动作名 / 参数名 / kind / required 完全一致）
  const gmSrc = read(path.join(ROUTES, 'gm.js'));
  const parsed = parseGmContractsFromSource(gmSrc);
  ok('gm.js ACTION_CONTRACTS 可解析', !!parsed && Object.keys(parsed).length === 29, parsed ? `count=${Object.keys(parsed).length}` : 'parse failed');
  if (parsed) {
    const ourNames = Object.keys(GM_ARG_CONTRACTS).sort();
    const gmNames = Object.keys(parsed).sort();
    ok('GM_ARG_CONTRACTS 动作集合与 gm.js 完全一致 (29)', JSON.stringify(ourNames) === JSON.stringify(gmNames), `ours=${ourNames.length} gm=${gmNames.length}`);
    const mismatch = [];
    for (const name of gmNames) {
      const expected = parsed[name].map((a) => `${a.name}:${a.kind}:${a.required}`).sort();
      const actual = (GM_ARG_CONTRACTS[name]?.args || []).map((a) => `${a.name}:${a.kind}:${a.required}`).sort();
      if (JSON.stringify(expected) !== JSON.stringify(actual)) mismatch.push({ name, expected, actual });
    }
    ok('每个动作的参数名/类型/必填与 gm.js 一致', mismatch.length === 0, JSON.stringify(mismatch).slice(0, 400));
  }
}

// ---------- 4. 挂载红线与豁免声明：源码级对拍（不只写声明） ----------
function testMountRedLinesAndExemptions() {
  const indexSrc = read(path.join(REPO, 'server', 'src', 'index.js'));
  const mediaSrc = read(path.join(ROUTES, 'media.js'));
  const gmSrc = read(path.join(ROUTES, 'gm.js'));
  const searchSrc = read(path.join(ROUTES, 'search.js'));
  const webApiSrc = read(path.join(REPO, 'web', 'src', 'api.js'));
  const obsSrc = read(path.join(ROUTES, 'observability.js'));
  const mediaRefsSrc = read(path.join(ROUTES, 'mediaRefs.js'));
  const projectOpsSrc = read(path.join(ROUTES, 'projectOps.js'));
  const writeLockSrc = read(path.join(CORE, 'writeLock.js'));
  const saveFileSrc = read(path.join(CORE, 'saveFile.js'));
  const report = read(path.join(REPORTS, '低危合规收敛-2026-12-30.md'));
  const handoff = read(path.join(DOCS, '交接-P2-CZ到C.md'));

  // 4.1 新模块必须在 /api 且位于 token 中间件之后；当前未挂载
  const tokenBlockIdx = indexSrc.indexOf('if (TOKEN) {');
  const firstTokenMwIdx = indexSrc.indexOf("app.use('/api'", tokenBlockIdx);
  const firstRouteIdx = indexSrc.indexOf("app.use('/api/projects'");
  ok('index.js token 中间件位于业务路由挂载之前', tokenBlockIdx > 0 && firstTokenMwIdx > tokenBlockIdx && firstRouteIdx > firstTokenMwIdx, `token=${tokenBlockIdx} mw=${firstTokenMwIdx} route=${firstRouteIdx}`);
  ok('index.js 仅显式放行 /api/health，无其他路径白名单', (indexSrc.match(/req\.path === '\/health'/g) || []).length === 1 && !/req\.path\.startsWith\('\/api\/health'/.test(indexSrc));
  const routeMounts = [...indexSrc.matchAll(/app\.use\('(\/api[^']*)'/g)].map((m) => m[1]);
  ok('index.js 路由挂载全部位于 /api 前缀', routeMounts.length > 0 && routeMounts.every((p) => p === '/api' || p.startsWith('/api/')), JSON.stringify(routeMounts));
  ok('三枚新模块未被 index.js 引入（未挂载，不写成线上生效）', !/tokenHygiene|mediaPathGuard|gmArgSchema/.test(indexSrc));
  ok('禁改文件未被新模块反向引入', ![mediaSrc, gmSrc, searchSrc, webApiSrc].some((s) => /tokenHygiene|mediaPathGuard|gmArgSchema/.test(s)));

  // 4.2 observability 探针白名单不含路径参数
  const obsRoutes = [...obsSrc.matchAll(/r\.get\('([^']+)'/g)].map((m) => m[1]);
  ok('observability 探针仅 healthz/readyz/metrics', JSON.stringify(obsRoutes) === JSON.stringify(['/healthz', '/readyz', '/metrics']), JSON.stringify(obsRoutes));
  ok('observability 探针不接受路径/文件参数', !/req\.query\.(?:path|file|dir)/.test(obsSrc) && !/sendFile|createReadStream|readFileSync/.test(obsSrc));
  ok('observability 在 index.js 中未挂载（当前不可达）', !/observability/.test(indexSrc));

  // 4.3 /api/media/unused 防双前缀
  ok('mediaRefs 路由为 /media/unused 且挂载注释为 /api/media-refs', /r\.get\('\/media\/unused'/.test(mediaRefsSrc) && /app\.use\('\/api\/media-refs'/.test(mediaRefsSrc));
  const mountedPath = '/api/media-refs' + '/media/unused';
  ok('防双前缀对拍：应为 /api/media-refs/media/unused，而非 /api/media/media/unused', mountedPath === '/api/media-refs/media/unused' && !indexSrc.includes("'/api/media/media"));
  ok('mediaRefs 当前未挂载 index.js', !/mediaRefs/.test(indexSrc));

  // 4.4 projectOps.clone 需写锁
  ok('projectOps.js 存在 POST /clone 且当前无写锁', /r\.post\('\/clone'/.test(projectOpsSrc) && !/writeLock|withWriteLock|acquireWriteLock/.test(projectOpsSrc));
  ok('core/writeLock.js 提供可复用的 withWriteLock/acquireWriteLock', /export (async )?function withWriteLock/.test(writeLockSrc) && /export function acquireWriteLock/.test(writeLockSrc));
  ok('projectOps 当前未挂载 index.js', !/projectOps/.test(indexSrc));

  // 4.5 无 token loopback 信任边界（现状事实，不写成已修复）
  ok('index.js 非 loopback 且无 TOKEN 拒绝启动', /if \(!isLoopback\(HOST\) && !TOKEN\)/.test(indexSrc) && /process\.exit\(1\)/.test(indexSrc));
  ok('index.js 无 TOKEN 时仅在 loopback 下开放（现状，CN-R11 仍待部署收口）', /if \(TOKEN\) \{/.test(indexSrc) && /req\.query\.token/.test(indexSrc));

  // 4.6 saves 全局共享豁免（单机 user:// 设计）
  const saveDirBody = (saveFileSrc.match(/export function saveDirOf\(projectPath\) \{([\s\S]*?)\n\}/) || [])[1] || '';
  ok('saveFile.saveDirOf 忽略 projectPath（全局共享，声明豁免）', !!saveDirBody && !/projectPath/.test(saveDirBody) && /Godot/.test(saveDirBody));

  // 4.7 现有 token 入 URL 行为仍在（未改 search.js/api.js/index.js，不得写成已修复）
  ok('现场行为未变：index.js 仍接受 ?token= 且 search.js/web api.js 仍拼 token query', /req\.query\.token/.test(indexSrc) && /token=\$\{encodeURIComponent\(token\)\}/.test(searchSrc) && /\?token=/.test(webApiSrc));

  // 4.8 报告与交接门禁：必须声明未挂载/未生效 + 覆盖红线/豁免
  for (const [label, text] of [['收敛报告', report], ['交接文档', handoff]]) {
    ok(`${label} 含 plan-120/AB-072 与三模块`, /AB-PLAN-120|plan-120/.test(text) && /AB-072/.test(text) && /tokenHygiene/.test(text) && /mediaPathGuard/.test(text) && /gmArgSchema/.test(text));
    ok(`${label} 明确未挂载/未生效边界`, /未挂载/.test(text) && /(线上未生效|未生效|线上接线待|线上行为未变|未挂载到真实|未接入)/.test(text));
    ok(`${label} 覆盖挂载红线与豁免声明`, /\/api/.test(text) && /token 中间件/.test(text) && /observability/.test(text) && /media\/unused/.test(text) && /projectOps/.test(text) && /saves/.test(text) && /loopback/.test(text));
    ok(`${label} 不宣称线上已生效`, !/线上已生效|已挂载生效/.test(text));
  }
}

// ---------- 运行 ----------
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-cz-'));
try {
  console.log('# 低危合规收敛 (CZ / AB-PLAN-120，端口 5196 预留)');
  console.log('## 1. mediaPathGuard');
  await testMediaPathGuard(tmpRoot);
  console.log('## 2. tokenHygiene');
  await testTokenHygiene();
  console.log('## 3. gmArgSchema');
  await testGmArgSchema();
  console.log('## 4. 挂载红线与豁免声明');
  testMountRedLinesAndExemptions();
  console.log(`\n汇总: PASS=${pass} FAIL=${fail} (端口 ${PORT} 预留；纯函数测试不启服务)`);
  process.exitCode = fail === 0 ? 0 : 1;
} catch (e) {
  console.error('测试异常:', e && e.stack ? e.stack : e);
  process.exitCode = 1;
} finally {
  try {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  } catch { /* 清理失败不影响结论 */ }
}
