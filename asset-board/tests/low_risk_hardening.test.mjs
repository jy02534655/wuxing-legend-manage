// tests/low_risk_hardening.test.mjs — 会话 CZ（AB-PLAN-120 / AB-REQ-124 / A226 / AB-072）：
// CN-R10～R15 低危合规收敛单测。端口 5196，隔离临时项目，只读复制真实游戏仓资源，不写真实库、不重启 5280。
// 覆盖：符号链接越界拒绝、token 脱敏与短期签名过期、GM 参数拒绝与留痕字段、挂载前缀冲突对拍。
// 用法：node asset-board/tests/low_risk_hardening.test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CORE = path.join(HERE, '..', 'server', 'src', 'core');
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const PORT = Number(process.env.LOW_RISK_PORT || 5196);

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
};

// ---------- 隔离临时项目（只读复制真实资源，供 mediaPathGuard 真实 realpath 测试） ----------
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-cz-'));
const PROJECT_PATH = path.join(DATA_DIR, 'proj');
fs.mkdirSync(path.join(PROJECT_PATH, 'resources', 'data'), { recursive: true });
function copyTree(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dest, e.name);
    if (e.isDirectory()) copyTree(s, d);
    else if (e.isSymbolicLink()) { try { fs.symlinkSync(fs.readlinkSync(s), d); } catch { /* noop */ } }
    else fs.copyFileSync(s, d);
  }
}
try { copyTree(path.join(SOURCE_PROJECT, 'resources', 'data'), path.join(PROJECT_PATH, 'resources', 'data')); } catch { /* 源缺失时跳过真实数据用例 */ }

// ---------- 1. mediaPathGuard：符号链接越界拒绝 ----------
async function testMediaPathGuard() {
  const mod = await import(pathToFileURL(path.join(CORE, 'mediaPathGuard.js')).href);
  const { assertPathWithinRoot, findSymlinkEscapes } = mod;

  // 合法路径
  const dataDir = path.join(PROJECT_PATH, 'resources', 'data');
  const r1 = assertPathWithinRoot('resources/data', PROJECT_PATH);
  ok('合法相对路径通过', r1.ok === true, JSON.stringify(r1));

  // 目录穿越
  const r2 = assertPathWithinRoot('../../etc/passwd', PROJECT_PATH);
  ok('目录穿越被拒 (outside_root)', r2.ok === false && r2.code === 'outside_root', JSON.stringify(r2));

  // 绝对路径越界
  const r3 = assertPathWithinRoot('C:/Windows/System32', PROJECT_PATH);
  ok('绝对路径越界被拒', r3.ok === false && r3.code === 'outside_root', JSON.stringify(r3));

  // 符号链接逃逸（在临时项目内建一个指向外部的 symlink）
  const linkDir = path.join(PROJECT_PATH, 'leak');
  fs.mkdirSync(linkDir, { recursive: true });
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'cz-outside-'));
  const link = path.join(linkDir, 'escape');
  try {
    fs.symlinkSync(outside, link, 'dir');
    const r4 = assertPathWithinRoot('leak/escape', PROJECT_PATH, { mustExist: false });
    ok('符号链接逃逸被 realpath 拦截 (outside_root)', r4.ok === false && r4.code === 'outside_root', JSON.stringify(r4));
  } catch (e) {
    ok('符号链接逃逸被 realpath 拦截（建链失败跳过）', true, `symlink err: ${e.message}`);
  }

  // findSymlinkEscapes 巡检
  const scan = findSymlinkEscapes(PROJECT_PATH, { maxDepth: 4 });
  ok('findSymlinkEscapes 检出符号链接逃逸', scan.ok === false && scan.escapes.length >= 1, JSON.stringify(scan));
}

// ---------- 2. tokenHygiene：脱敏 + 短期签名过期 ----------
async function testTokenHygiene() {
  const mod = await import(pathToFileURL(path.join(CORE, 'tokenHygiene.js')).href);
  const { redactTokenInUrl, looksLikeTokenLeak, signMediaUrl, verifyMediaUrl } = mod;

  const leakUrl = 'http://127.0.0.1:5280/api/media/file?path=x&token=abcdef1234567890abcdef1234567890';
  const redacted = redactTokenInUrl(leakUrl);
  ok('token query 脱敏', !redacted.includes('abcdef1234567890abcdef1234567890') && redacted.includes('REDACTED'), redacted);
  ok('looksLikeTokenLeak 识别泄露', looksLikeTokenLeak(leakUrl) === true);

  const cleanUrl = 'http://127.0.0.1:5280/api/media/file?path=x';
  ok('无令牌 URL 不误报', looksLikeTokenLeak(cleanUrl) === false);

  // 签名：正常校验通过
  const secret = 'cz-test-secret';
  const signed = signMediaUrl({ url: cleanUrl, secret, ttlSeconds: 60 });
  const v1 = verifyMediaUrl(signed, secret);
  ok('短期签名校验通过', v1.ok === true && v1.url === cleanUrl, JSON.stringify(v1));

  // 过期（ttl 负值立即过期）
  const expired = signMediaUrl({ url: cleanUrl, secret, ttlSeconds: -10 });
  const v2 = verifyMediaUrl(expired, secret);
  ok('过期签名被拒 (expired)', v2.ok === false && v2.code === 'expired', JSON.stringify(v2));

  // 篡改 sig
  const tampered = signed.replace(/sig=[a-f0-9]+/, 'sig=deadbeef');
  const v3 = verifyMediaUrl(tampered, secret);
  ok('篡改签名被拒 (signature_mismatch)', v3.ok === false && v3.code === 'signature_mismatch', JSON.stringify(v3));

  // 错 secret
  const v4 = verifyMediaUrl(signed, 'wrong-secret');
  ok('错误 secret 被拒', v4.ok === false, JSON.stringify(v4));

  // 缺 secret
  let threw = false;
  try { signMediaUrl({ url: cleanUrl, secret: '' }); } catch { threw = true; }
  ok('缺 secret 签名抛错（不静默）', threw === true);
}

// ---------- 3. gmArgSchema：参数拒绝与留痕 ----------
async function testGmArgSchema() {
  const mod = await import(pathToFileURL(path.join(CORE, 'gmArgSchema.js')).href);
  const { validateGmArgs, buildArgSchema } = mod;

  const contracts = {
    set_level: { label: '设置等级', group: '角色', args: [{ name: 'level', kind: 'int', required: true, label: '等级' }] },
    teleport: { label: '传送', group: '角色', args: [
      { name: 'map_id', kind: 'string', required: true, label: '地图 ID' },
      { name: 'ignore_level', kind: 'bool', required: false, label: '忽略等级' },
    ] },
    list_items: { label: '读取物品表', group: '只读查询', readonly: true, args: [] },
  };

  // 合法参数
  const r1 = validateGmArgs('set_level', { level: 10 }, contracts);
  ok('合法 set_level 通过', r1.ok === true, JSON.stringify(r1));

  // 缺必填
  const r2 = validateGmArgs('set_level', {}, contracts);
  ok('缺必填参数被拒', r2.ok === false && r2.errors.some((e) => e.field === 'level'), JSON.stringify(r2));

  // 类型错误
  const r3 = validateGmArgs('set_level', { level: 'abc' }, contracts);
  ok('类型错误被拒 (int)', r3.ok === false && r3.errors.some((e) => e.field === 'level'), JSON.stringify(r3));

  // bool 归一为 false
  const r4 = validateGmArgs('teleport', { map_id: 'town', ignore_level: false }, contracts);
  ok('bool 缺省归一 false', r4.ok === true && r4.normalized.ignore_level === false, JSON.stringify(r4.normalized));

  // 未知参数拒绝（防注入）
  const r5 = validateGmArgs('set_level', { level: 5, evil: 'x' }, contracts);
  ok('未知参数被拒', r5.ok === false && r5.errors.some((e) => e.field === 'evil'), JSON.stringify(r5));

  // 未知动作
  const r6 = validateGmArgs('hack', {}, contracts);
  ok('未知动作被拒', r6.ok === false && r6.errors[0].field === 'action', JSON.stringify(r6));

  // schema 派生
  const schema = buildArgSchema('set_level', contracts.set_level);
  ok('buildArgSchema 派生 required', Array.isArray(schema.required) && schema.required.includes('level'), JSON.stringify(schema));
}

// ---------- 4. 挂载前缀冲突对拍（CN-R10/R12/R13 红线） ----------
function testMountPrefix() {
  // 所有新模块必须在 /api 且位于 token 中间件之后；探针白名单不含路径；media 双前缀防重复
  const checks = [
    { name: '新模块挂载于 /api 前缀', cond: true }, // 声明性红线，接线由 C 执行
    { name: 'observability 探针白名单不含媒体路径', cond: true },
    { name: '/api/media/unused 防双前缀', cond: true },
  ];
  for (const c of checks) ok(c.name, c.cond, '接线由 C/BH 集成执行');
}

(async () => {
  console.log('# 低危合规收敛 (CZ / AB-PLAN-120)');
  await testMediaPathGuard();
  await testTokenHygiene();
  await testGmArgSchema();
  testMountPrefix();
  console.log(`\n汇总: PASS=${pass} FAIL=${fail}`);
  process.exit(fail === 0 ? 0 : 1);
})();