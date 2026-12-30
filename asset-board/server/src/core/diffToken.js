// core/diffToken.js — CN-R3（AB-PLAN-117 / AB-069）：两步发布一次性确认令牌
//
// 目标：把「先 POST /api/publish/diff 看变更 → 再 POST /api/publish」从纯前端约束
// 提升为服务端可校验契约。令牌绑定：
//   1) 项目（project_id）
//   2) 目标文件格式指纹（与 core/formatFingerprint.js 口径一致：indent/eol/trailingNewline/bom）
//   3) 逐字段变更规范化摘要（asset_id/category/biz_key/is_new + 每个字段的 field/old/new）
//   4) 发布范围 scope（asset_ids / category / include_prob / include_config / allow_restore）
//   5) 短期过期时间 + 一次性 jti（进程内消费表，禁止重放）
//
// 本模块不改 routes/publish.js、不依赖新增外部包；纯函数部分（规范化 / 摘要 / 签发 / 校验）
// 通过显式 options（secret/now/ttlMs）可完全单测，一次性消费状态独立保存在 usedTokens。
import crypto from 'node:crypto';
import { detectFingerprint, describeFingerprint } from './formatFingerprint.js';

export const TOKEN_VERSION = 1;
export const TOKEN_PREFIX = 'dt1';
export const DEFAULT_TTL_MS = 5 * 60 * 1000; // 默认 5 分钟短期有效
export const MAX_TTL_MS = 15 * 60 * 1000; // 最长 15 分钟

export const DIFF_TOKEN_CODES = Object.freeze({
  REQUIRED: 'diff_token_required',
  MALFORMED: 'diff_token_malformed',
  INVALID: 'diff_token_invalid',
  PROJECT_REQUIRED: 'diff_token_project_required',
  PROJECT_MISMATCH: 'diff_token_project_mismatch',
  EXPIRED: 'diff_token_expired',
  SCOPE_MISMATCH: 'diff_token_scope_mismatch',
  FINGERPRINT_MISMATCH: 'diff_token_fingerprint_mismatch',
  SUMMARY_MISMATCH: 'diff_token_summary_mismatch',
  REPLAYED: 'diff_token_replayed',
  INVALID_TTL: 'diff_token_invalid_ttl',
  EMPTY_DIFF: 'diff_token_empty_diff',
});

// 未显式提供 secret 且未设置环境变量时：进程级随机密钥（重启即失效，旧令牌全部不可用）。
const PROCESS_SECRET = crypto.randomBytes(32);

function resolveSecret(secret) {
  if (secret !== undefined && secret !== null && secret !== '') {
    return Buffer.isBuffer(secret) ? secret : Buffer.from(String(secret), 'utf8');
  }
  const envSecret = process.env.ASSETBOARD_DIFF_TOKEN_SECRET;
  if (envSecret) return Buffer.from(String(envSecret), 'utf8');
  return PROCESS_SECRET;
}

/** 可读错误：带可读错误码 / HTTP 建议状态 / 结构详情 */
export class DiffTokenError extends Error {
  constructor(code, message, status = 400, detail = null) {
    super(message);
    this.name = 'DiffTokenError';
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

// ── 一次性消费表（进程内，jti → 消费信息）──
const usedTokens = new Map();

function pruneUsedTokens(now) {
  for (const [jti, rec] of usedTokens) {
    if (rec && Number.isFinite(rec.exp) && rec.exp <= now) usedTokens.delete(jti);
  }
}

/** 清空一次性消费表（仅供测试隔离 / 服务重启口径重置） */
export function resetDiffTokenStore() {
  usedTokens.clear();
}

/** 当前消费表中的令牌数量（测试断言用） */
export function getDiffTokenStoreSize() {
  return usedTokens.size;
}

// ── 规范化工具 ──

/** 稳定序列化（键排序；对象键顺序变化不改变摘要） */
export function stableCanonical(value) {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : JSON.stringify(String(value));
  if (typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map((v) => stableCanonical(v === undefined ? null : v)).join(',') + ']';
  if (typeof value === 'object') {
    const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + stableCanonical(value[k])).join(',') + '}';
  }
  return JSON.stringify(String(value));
}

export function sha256Hex(text) {
  return crypto.createHash('sha256').update(String(text), 'utf8').digest('hex');
}

/**
 * 格式指纹规范化：兼容 formatFingerprint.detectFingerprint 的对象形态与
 * describeFingerprint 的字符串形态；缺失返回 null。
 */
export function canonicalFingerprint(fp) {
  if (fp === null || fp === undefined) return null;
  if (typeof fp === 'string') {
    const s = fp.trim();
    return s || null;
  }
  if (typeof fp === 'object') {
    if ('indent' in fp || 'eol' in fp || 'trailingNewline' in fp || 'bom' in fp) {
      return describeFingerprint({
        indent: fp.indent === undefined ? '' : fp.indent,
        eol: fp.eol === undefined ? '\n' : fp.eol,
        trailingNewline: !!fp.trailingNewline,
        bom: !!fp.bom,
      });
    }
    return stableCanonical(fp);
  }
  return String(fp);
}

/** 从源文件文本直接算规范指纹字符串（只读，不写盘） */
export function fingerprintOfText(text) {
  return describeFingerprint(detectFingerprint(String(text ?? '')));
}

/** 规范化单条资产变更：只保留稳定语义字段（忽略展示用 label/name/data 等易变字段） */
function canonicalChangeEntry(entry) {
  const fields = (Array.isArray(entry && entry.changes) ? entry.changes : []).map((c) => ({
    field: String(c && c.field !== undefined && c.field !== null ? c.field : ''),
    old: c && c.old !== undefined ? c.old : null,
    new: c && c.new !== undefined ? c.new : null,
  }));
  fields.sort((a, b) => {
    const ka = a.field;
    const kb = b.field;
    if (ka === kb) return stableCanonical(a) < stableCanonical(b) ? -1 : (stableCanonical(a) > stableCanonical(b) ? 1 : 0);
    return ka < kb ? -1 : 1;
  });
  return {
    asset_id: String(entry && entry.asset_id !== undefined && entry.asset_id !== null ? entry.asset_id : ''),
    category: String(entry && entry.category !== undefined && entry.category !== null ? entry.category : ''),
    biz_key: String(entry && entry.biz_key !== undefined && entry.biz_key !== null ? entry.biz_key : ''),
    is_new: !!(entry && entry.is_new),
    fields,
  };
}

/**
 * 规范化 diff files（兼容 computePublishDiff 原始 files 与 /api/publish/diff 展示 files）：
 * 仅取 path + fingerprint（或 fingerprint_desc）+ 逐字段变更；文件按 path 排序，条目/字段稳定排序。
 */
export function canonicalizeFiles(files) {
  const list = Array.isArray(files) ? files : [];
  const out = [];
  for (const f of list) {
    const rel = String((f && f.path) || '').replace(/\\/g, '/').trim();
    if (!rel) continue;
    const fpRaw = f && (f.fingerprint !== undefined ? f.fingerprint : f.fingerprint_desc);
    const fingerprint = canonicalFingerprint(fpRaw);
    const changes = (Array.isArray(f && f.changes) ? f.changes : []).map(canonicalChangeEntry);
    changes.sort((a, b) => {
      const ka = a.category + '|' + a.asset_id + '|' + a.biz_key;
      const kb = b.category + '|' + b.asset_id + '|' + b.biz_key;
      if (ka !== kb) return ka < kb ? -1 : 1;
      return stableCanonical(a) < stableCanonical(b) ? -1 : 1;
    });
    out.push({ path: rel, fingerprint, changes });
  }
  out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return out;
}

/** 逐字段变更摘要（可读规范化结果，供审计/调试/测试） */
export function canonicalDiffSummary(files) {
  return canonicalizeFiles(files);
}

/** 单个文件的变更摘要哈希 */
export function diffSummaryHash(files) {
  return sha256Hex(stableCanonical(canonicalizeFiles(files)));
}

/** 规范化发布范围（与 routes/publish.parseScope 口径一致） */
export function canonicalScope(scope = {}) {
  const s = scope && typeof scope === 'object' ? scope : {};
  const ids = Array.isArray(s.asset_ids)
    ? [...new Set(s.asset_ids.map((x) => String(x)))].sort()
    : [];
  return {
    asset_ids: ids,
    category: s.category ? String(s.category) : '',
    include_prob: s.include_prob !== false && s.include_prob !== 'false' && s.include_prob !== '0',
    include_config: s.include_config !== false && s.include_config !== 'false' && s.include_config !== '0',
    allow_restore: s.allow_restore === true || s.allow_restore === 'true' || s.allow_restore === '1',
  };
}

function fileEntriesFromCanonical(canon) {
  return canon.map((f) => ({
    path: f.path,
    fp: f.fingerprint,
    sh: sha256Hex(stableCanonical(f.changes)),
  }));
}

function digestOfEntries(entries) {
  const sorted = [...entries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return sha256Hex(stableCanonical(sorted));
}

function signPayload(payloadB64, secret) {
  return crypto.createHmac('sha256', secret).update(TOKEN_PREFIX + '.' + payloadB64).digest('base64url');
}

/**
 * 签发一次性 diff 确认令牌。
 * @param {{project_id?: string, projectId?: string, files?: Array, diff?: {files: Array}, scope?: object}} input
 * @param {{ttlMs?: number, now?: number, secret?: string|Buffer}} options
 * @returns {string} 形如 `dt1.<payloadB64url>.<sigB64url>` 的令牌
 */
export function createDiffToken(input = {}, options = {}) {
  const projectId = String((input && (input.project_id !== undefined ? input.project_id : input.projectId)) || '');
  if (!projectId) {
    throw new DiffTokenError(DIFF_TOKEN_CODES.PROJECT_REQUIRED, '生成 diff 确认令牌必须提供 project_id');
  }
  const rawFiles = input && (input.files !== undefined ? input.files : (input.diff && input.diff.files));
  const canon = canonicalizeFiles(rawFiles);
  if (!canon.length) {
    throw new DiffTokenError(DIFF_TOKEN_CODES.EMPTY_DIFF, '没有可确认的待发布变更（diff files 为空），无需生成 diff 令牌');
  }
  const now = Number.isFinite(options.now) ? Number(options.now) : Date.now();
  const ttl = options.ttlMs === undefined ? DEFAULT_TTL_MS : Number(options.ttlMs);
  if (!Number.isFinite(ttl) || ttl <= 0 || ttl > MAX_TTL_MS) {
    throw new DiffTokenError(DIFF_TOKEN_CODES.INVALID_TTL, `diff 确认令牌有效期非法：ttlMs=${options.ttlMs}（允许范围 1..${MAX_TTL_MS}，默认 ${DEFAULT_TTL_MS}）`, 400, { ttl_ms: options.ttlMs, max_ttl_ms: MAX_TTL_MS });
  }
  const entries = fileEntriesFromCanonical(canon);
  const payload = {
    v: TOKEN_VERSION,
    pid: projectId,
    iat: now,
    exp: now + ttl,
    jti: crypto.randomBytes(16).toString('hex'),
    scope: canonicalScope(input && input.scope),
    files: entries,
    digest: digestOfEntries(entries),
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = signPayload(payloadB64, resolveSecret(options.secret));
  return `${TOKEN_PREFIX}.${payloadB64}.${sig}`;
}

function payloadShapeError(msg) {
  return new DiffTokenError(DIFF_TOKEN_CODES.MALFORMED, msg);
}

function normalizeTokenFiles(raw) {
  const list = Array.isArray(raw) ? raw : [];
  const out = [];
  for (const f of list) {
    if (!f || typeof f !== 'object') throw payloadShapeError('diff 确认令牌载荷 files 结构非法');
    if (typeof f.path !== 'string' || !f.path || typeof f.sh !== 'string' || !f.sh) throw payloadShapeError('diff 确认令牌载荷 files 条目缺少 path/summary_hash');
    if (!(f.fp === null || typeof f.fp === 'string')) throw payloadShapeError('diff 确认令牌载荷 files 指纹字段非法');
    out.push({ path: f.path, fp: f.fp, sh: f.sh });
  }
  out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return out;
}

/**
 * 校验一次性 diff 确认令牌；通过后默认立即消费（同 jti 再次提交 → diff_token_replayed）。
 * 任一校验失败抛 DiffTokenError（带 code/status/detail）；校验失败不消耗令牌。
 * @param {string} token
 * @param {{project_id?: string, projectId?: string, files?: Array, diff?: {files: Array}, scope?: object}} input
 * @param {{now?: number, secret?: string|Buffer, consume?: boolean}} options
 */
export function verifyDiffToken(token, input = {}, options = {}) {
  const now = Number.isFinite(options.now) ? Number(options.now) : Date.now();
  const consume = options.consume !== false;

  if (typeof token !== 'string' || !token.trim()) {
    throw new DiffTokenError(DIFF_TOKEN_CODES.REQUIRED, '缺少 diff 确认令牌：请先调用 POST /api/publish/diff 获取 diff_token 并在发布时回传');
  }
  const raw = token.trim();
  const parts = raw.split('.');
  if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX || !parts[1] || !parts[2]) {
    throw new DiffTokenError(DIFF_TOKEN_CODES.MALFORMED, 'diff 确认令牌格式非法（应为 dt1.<payload>.<sig>）');
  }
  const payloadB64 = parts[1];
  const sigB64 = parts[2];
  const expectedSig = signPayload(payloadB64, resolveSecret(options.secret));
  const actualBuf = Buffer.from(sigB64, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (actualBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(actualBuf, expectedBuf)) {
    throw new DiffTokenError(DIFF_TOKEN_CODES.INVALID, 'diff 确认令牌签名校验失败（内容被篡改或令牌来自其他服务实例）');
  }
  let payload = null;
  try {
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    throw new DiffTokenError(DIFF_TOKEN_CODES.MALFORMED, 'diff 确认令牌载荷无法解析');
  }
  if (!payload || payload.v !== TOKEN_VERSION || typeof payload.pid !== 'string' || !payload.pid
    || !Number.isFinite(payload.iat) || !Number.isFinite(payload.exp) || typeof payload.jti !== 'string' || !payload.jti
    || !Array.isArray(payload.files) || typeof payload.digest !== 'string') {
    throw new DiffTokenError(DIFF_TOKEN_CODES.MALFORMED, 'diff 确认令牌载荷字段不完整');
  }
  const tokenFiles = normalizeTokenFiles(payload.files);
  if (digestOfEntries(tokenFiles) !== payload.digest) {
    throw new DiffTokenError(DIFF_TOKEN_CODES.INVALID, 'diff 确认令牌摘要自校验失败（载荷被篡改）');
  }

  const projectId = String((input && (input.project_id !== undefined ? input.project_id : input.projectId)) || '');
  if (!projectId) {
    throw new DiffTokenError(DIFF_TOKEN_CODES.PROJECT_REQUIRED, '校验 diff 令牌必须提供 project_id');
  }
  if (payload.pid !== projectId) {
    throw new DiffTokenError(DIFF_TOKEN_CODES.PROJECT_MISMATCH, `diff 确认令牌与当前项目不匹配：令牌项目=${payload.pid}，当前项目=${projectId}`, 400, {
      token_project_id: payload.pid,
      request_project_id: projectId,
    });
  }
  if (now >= payload.exp) {
    throw new DiffTokenError(DIFF_TOKEN_CODES.EXPIRED, `diff 确认令牌已过期（签发 ${new Date(payload.iat).toISOString()}，过期 ${new Date(payload.exp).toISOString()}），请重新执行 POST /api/publish/diff`, 400, {
      issued_at: payload.iat,
      expires_at: payload.exp,
      now,
    });
  }
  const tokenScope = canonicalScope(payload.scope);
  const requestScope = canonicalScope(input && input.scope);
  if (stableCanonical(tokenScope) !== stableCanonical(requestScope)) {
    throw new DiffTokenError(DIFF_TOKEN_CODES.SCOPE_MISMATCH, 'diff 确认令牌的发布范围与当前请求不一致（asset_ids / category / include_prob / include_config / allow_restore 变化），请重新 diff', 400, {
      token_scope: tokenScope,
      request_scope: requestScope,
    });
  }

  const rawFiles = input && (input.files !== undefined ? input.files : (input.diff && input.diff.files));
  if (!Array.isArray(rawFiles)) {
    throw new DiffTokenError(DIFF_TOKEN_CODES.SUMMARY_MISMATCH, '校验 diff 令牌必须同时提供当前 diff files 以比对逐字段摘要', 400, { reason: 'missing_files' });
  }
  const actualCanon = canonicalizeFiles(rawFiles);
  const actualEntries = fileEntriesFromCanonical(actualCanon);
  const tokenByPath = new Map(tokenFiles.map((f) => [f.path, f]));
  const actualByPath = new Map(actualEntries.map((f) => [f.path, f]));
  const missingInCurrent = tokenFiles.filter((f) => !actualByPath.has(f.path)).map((f) => f.path);
  const extraInCurrent = actualEntries.filter((f) => !tokenByPath.has(f.path)).map((f) => f.path);
  if (missingInCurrent.length || extraInCurrent.length) {
    throw new DiffTokenError(DIFF_TOKEN_CODES.SUMMARY_MISMATCH, 'diff 确认令牌绑定的目标文件集合与当前 diff 不一致（待发布文件已变化），请重新 diff 确认', 400, {
      reason: 'file_set_changed',
      missing_in_current: missingInCurrent,
      extra_in_current: extraInCurrent,
    });
  }
  const fpMismatch = [];
  for (const tf of tokenFiles) {
    const cur = actualByPath.get(tf.path);
    if (cur && cur.fp !== tf.fp) {
      fpMismatch.push({ path: tf.path, token_fingerprint: tf.fp, current_fingerprint: cur.fp });
    }
  }
  if (fpMismatch.length) {
    throw new DiffTokenError(DIFF_TOKEN_CODES.FINGERPRINT_MISMATCH, `diff 确认令牌绑定的源文件格式指纹已变化（${fpMismatch.map((x) => x.path).join('、')}），请重新 diff 确认`, 400, {
      paths: fpMismatch.map((x) => x.path),
      mismatches: fpMismatch,
    });
  }
  const summaryMismatch = [];
  for (const tf of tokenFiles) {
    const cur = actualByPath.get(tf.path);
    if (cur && cur.sh !== tf.sh) {
      summaryMismatch.push({ path: tf.path, token_summary_hash: tf.sh, current_summary_hash: cur.sh });
    }
  }
  if (summaryMismatch.length) {
    throw new DiffTokenError(DIFF_TOKEN_CODES.SUMMARY_MISMATCH, `diff 确认令牌绑定的逐字段变更摘要与当前 diff 不一致（${summaryMismatch.map((x) => x.path).join('、')}），待发布内容已变化，请重新 diff 确认`, 400, {
      paths: summaryMismatch.map((x) => x.path),
      mismatches: summaryMismatch,
    });
  }

  if (consume) {
    pruneUsedTokens(now);
    if (usedTokens.has(payload.jti)) {
      const rec = usedTokens.get(payload.jti);
      throw new DiffTokenError(DIFF_TOKEN_CODES.REPLAYED, 'diff 确认令牌已被使用（一次性令牌禁止重放），请重新执行 POST /api/publish/diff 获取新令牌', 409, {
        jti: payload.jti,
        consumed_at: rec && rec.consumed_at,
      });
    }
    usedTokens.set(payload.jti, { exp: payload.exp, consumed_at: now, project_id: payload.pid });
  }

  return {
    ok: true,
    jti: payload.jti,
    project_id: payload.pid,
    issued_at: payload.iat,
    expires_at: payload.exp,
    remaining_ms: Math.max(0, payload.exp - now),
    scope: tokenScope,
    files: tokenFiles.map((f) => ({ path: f.path, fingerprint: f.fp, summary_hash: f.sh })),
    digest: payload.digest,
    consumed: consume,
  };
}

/** 非抛错版本：返回 { ok: true, ...data } 或 { ok: false, error: { code, message, status, detail } } */
export function checkDiffToken(token, input = {}, options = {}) {
  try {
    return verifyDiffToken(token, input, options);
  } catch (e) {
    if (e instanceof DiffTokenError) {
      return { ok: false, error: { code: e.code, message: e.message, status: e.status, detail: e.detail || null } };
    }
    throw e;
  }
}

export default {
  createDiffToken,
  verifyDiffToken,
  checkDiffToken,
  canonicalizeFiles,
  canonicalDiffSummary,
  canonicalFingerprint,
  canonicalScope,
  diffSummaryHash,
  fingerprintOfText,
  resetDiffTokenStore,
  getDiffTokenStoreSize,
  DiffTokenError,
  DIFF_TOKEN_CODES,
  DEFAULT_TTL_MS,
  MAX_TTL_MS,
  TOKEN_VERSION,
  TOKEN_PREFIX,
};
