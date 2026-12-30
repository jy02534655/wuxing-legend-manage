// core/tokenHygiene.js — 会话 CZ（AB-PLAN-120 / AB-REQ-124 / A226 / AB-072）CN-R10/R11/R12：
// 令牌 query 脱敏 + 媒体 URL 短期 HMAC 签名方案（Header 优先、短期签名兜底）。零新增外部依赖。
// 红线：纯函数，不修改 index.js/media.js/gm.js/search.js/api.js；未挂载能力不得写成线上生效。
// 口径边界：本模块未接入现有路由；线上 ?token= 行为未变，接线由 C/BH 集成执行。

import crypto from 'node:crypto';

export const TOKEN_QUERY_KEYS = Object.freeze(['token', 'access_token', 'api_key', 'apikey', 'key']);
export const REDACTED = '***REDACTED***';
export const MEDIA_SIGN_TTL_DEFAULT = 300;
export const MEDIA_SIGN_TTL_MAX = 3600;

const TOKEN_KEY_SET = new Set(TOKEN_QUERY_KEYS);
const QUERY_TOKEN_RE = /([?&](?:token|access_token|api_key|apikey|key)=)[^&#\s]*/gi;
const LEAK_QUERY_RE = /[?&](?:token|access_token|api_key|apikey|key)=[A-Za-z0-9._~+/=-]{8,}/i;
const LEAK_BEARER_RE = /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/i;

function parseUrlLike(input) {
  if (typeof input !== 'string' || !input) return null;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(input)) {
    try {
      return { url: new URL(input), relative: false };
    } catch {
      return null;
    }
  }
  if (input.startsWith('/')) {
    try {
      return { url: new URL(input, 'http://relative.invalid'), relative: true };
    } catch {
      return null;
    }
  }
  return null;
}

function stringifyUrlLike(parsed) {
  if (!parsed.relative) return parsed.url.toString();
  return `${parsed.url.pathname}${parsed.url.search}${parsed.url.hash}`;
}

function isTokenKey(k) {
  return TOKEN_KEY_SET.has(String(k || '').toLowerCase());
}

/** 脱敏 URL 中的令牌 query 参数（用于日志/审计/错误回显；支持绝对与 / 开头相对 URL）。 */
export function redactTokenInUrl(inputUrl) {
  if (typeof inputUrl !== 'string' || !inputUrl) return inputUrl;
  const parsed = parseUrlLike(inputUrl);
  if (!parsed) {
    // 非 URL 形态：仅做正则脱敏，保留其余文本
    return inputUrl.replace(QUERY_TOKEN_RE, `$1${REDACTED}`);
  }
  let changed = false;
  for (const key of [...parsed.url.searchParams.keys()]) {
    if (isTokenKey(key)) {
      parsed.url.searchParams.set(key, REDACTED);
      changed = true;
    }
  }
  if (parsed.url.username && /token|key/i.test(parsed.url.username)) {
    parsed.url.username = REDACTED;
    changed = true;
  }
  if (parsed.url.password) {
    parsed.url.password = REDACTED;
    changed = true;
  }
  if (parsed.url.hash && /(?:^|[#&?])(?:token|access_token|api_key|apikey|key)=/i.test(parsed.url.hash)) {
    parsed.url.hash = `#${REDACTED}`;
    changed = true;
  }
  if (!changed) return inputUrl;
  return stringifyUrlLike(parsed);
}

/** 判断字符串是否疑似含令牌（用于审计留痕；已脱敏文本不会误报）。 */
export function looksLikeTokenLeak(text) {
  if (typeof text !== 'string' || !text) return false;
  return LEAK_QUERY_RE.test(text) || LEAK_BEARER_RE.test(text);
}

function resolveSecret(secret) {
  // 显式传入（含空串）优先于环境变量：防止调用方误传空串时静默回退
  if (secret !== undefined && secret !== null) return String(secret);
  return String(process.env.ASSETBOARD_MEDIA_SIGN_SECRET || '');
}

function nowSec(nowSeconds) {
  return Number.isFinite(Number(nowSeconds)) ? Math.floor(Number(nowSeconds)) : Math.floor(Date.now() / 1000);
}

function resourceOf(parsed) {
  if (!parsed.relative) return `${parsed.url.origin}${parsed.url.pathname}${parsed.url.search}`;
  return `${parsed.url.pathname}${parsed.url.search}`;
}

function hmacHex(secret, payload) {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

/**
 * 生成媒体 URL 短期签名（HMAC-SHA256），用于「Header 优先、短期签名兜底」方案。
 * @param {{ url: string, secret?: string, ttlSeconds?: number, nowSeconds?: number }} opts
 * @returns {string} 带 expires / sig 的 URL
 */
export function signMediaUrl({ url, secret, ttlSeconds = MEDIA_SIGN_TTL_DEFAULT, nowSeconds } = {}) {
  if (typeof url !== 'string' || !url) throw new Error('url_required');
  const sec = resolveSecret(secret);
  if (!sec) {
    const err = new Error('media_sign_secret_missing');
    err.code = 'media_sign_secret_missing';
    throw err;
  }
  const ttl = Number(ttlSeconds);
  if (!Number.isFinite(ttl) || !Number.isInteger(ttl) || ttl <= 0 || ttl > MEDIA_SIGN_TTL_MAX) {
    const err = new Error('invalid_ttl');
    err.code = 'invalid_ttl';
    throw err;
  }
  const parsed = parseUrlLike(url);
  if (!parsed) {
    const err = new Error('invalid_url');
    err.code = 'invalid_url';
    throw err;
  }
  // 剔除已有签名参数，避免重复/串签
  parsed.url.searchParams.delete('expires');
  parsed.url.searchParams.delete('sig');
  const expires = nowSec(nowSeconds) + ttl;
  const resource = resourceOf(parsed);
  const sig = hmacHex(sec, `${resource}|${expires}`);
  parsed.url.searchParams.set('expires', String(expires));
  parsed.url.searchParams.set('sig', sig);
  return stringifyUrlLike(parsed);
}

/**
 * 校验媒体 URL 短期签名：拒绝过期、缺参、篡改路径/query/expires、错 secret。
 * @param {string} signedUrl
 * @param {string} [secret]
 * @param {{ nowSeconds?: number }} [opts]
 * @returns {{ ok: boolean, code: string, url?: string, expires?: number, expires_in?: number }}
 */
export function verifyMediaUrl(signedUrl, secret, { nowSeconds } = {}) {
  if (typeof signedUrl !== 'string' || !signedUrl) return { ok: false, code: 'invalid_url' };
  const sec = resolveSecret(secret);
  if (!sec) return { ok: false, code: 'secret_missing' };
  const parsed = parseUrlLike(signedUrl);
  if (!parsed) return { ok: false, code: 'invalid_url' };

  const expiresRaw = parsed.url.searchParams.get('expires');
  const sig = parsed.url.searchParams.get('sig') || '';
  if (expiresRaw === null || expiresRaw === '' || !sig) return { ok: false, code: 'missing_sig' };
  if (!/^\d{1,12}$/.test(expiresRaw)) return { ok: false, code: 'invalid_expires' };
  const expires = Number(expiresRaw);
  const now = nowSec(nowSeconds);
  if (now > expires) return { ok: false, code: 'expired' };

  parsed.url.searchParams.delete('expires');
  parsed.url.searchParams.delete('sig');
  const resource = resourceOf(parsed);
  const expected = hmacHex(sec, `${resource}|${expires}`);
  const gotBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (gotBuf.length !== expBuf.length || !crypto.timingSafeEqual(gotBuf, expBuf)) {
    return { ok: false, code: 'signature_mismatch' };
  }
  return { ok: true, code: 'ok', url: resource, expires, expires_in: expires - now };
}

export default { redactTokenInUrl, looksLikeTokenLeak, signMediaUrl, verifyMediaUrl };
