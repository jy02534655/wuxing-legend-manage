// core/tokenHygiene.js — 会话 CZ（AB-PLAN-120 / AB-REQ-124 / A226 / AB-072）CN-R10/R11/R12：
// 令牌脱敏与媒体 URL 短期签名（零新增外部依赖，node:crypto）。
// 红线：纯函数，不修改 index.js/media.js/gm.js/search.js/api.js；未挂载能力不得写成线上生效。

import crypto from 'node:crypto';

const TOKEN_QUERY_KEYS = ['token', 'access_token', 'api_key', 'key'];

/** 脱敏 URL 中的令牌 query 参数（用于日志/审计/错误回显）。 */
export function redactTokenInUrl(inputUrl) {
  if (typeof inputUrl !== 'string' || !inputUrl) return inputUrl;
  try {
    const u = new URL(inputUrl);
    let changed = false;
    for (const key of TOKEN_QUERY_KEYS) {
      if (u.searchParams.has(key)) {
        u.searchParams.set(key, '***REDACTED***');
        changed = true;
      }
    }
    // 清除 fragment 中的令牌
    if (u.hash && /token|key/i.test(u.hash)) {
      u.hash = '#***REDACTED***';
      changed = true;
    }
    return changed ? u.toString() : inputUrl;
  } catch {
    // 非 URL 字符串：仅做简单正则脱敏
    return inputUrl.replace(/([?&](?:token|access_token|api_key|key)=)[^&\s]+/gi, '$1***REDACTED***');
  }
}

/** 判断字符串是否疑似含令牌（用于审计留痕）。 */
export function looksLikeTokenLeak(text) {
  if (typeof text !== 'string' || !text) return false;
  // 常见长令牌形态（>24 位字母数字/连字符/下划线）
  return /[?&](?:token|access_token|api_key|key)=[A-Za-z0-9_\-]{24,}/i.test(text) ||
    /Bearer\s+[A-Za-z0-9_\-]{24,}/i.test(text);
}

/**
 * 媒体 URL 短期签名（HMAC-SHA256）。用于「Header 优先、短期签名兜底」方案：
 * - signMediaUrl 生成带过期时间的签名 query；
 * - verifyMediaUrl 校验签名、过期时间与路径一致性。
 * secret 必须来自环境变量（生产），缺省仅用于本地测试并显式告警。
 */
export function signMediaUrl({ url, secret, ttlSeconds = 300 } = {}) {
  if (typeof url !== 'string' || !url) throw new Error('url required');
  const secretStr = String(secret || process.env.ASSETBOARD_MEDIA_SIGN_SECRET || '');
  if (!secretStr) {
    // 不静默失败：缺 secret 时签名不可靠，调用方应显式处理
    throw new Error('media_sign_secret_missing');
  }
  const expires = Math.floor(Date.now() / 1000) + (Number(ttlSeconds) || 300);
  // 以「资源 URL」（origin+pathname+原有 query，不含本函数追加的签名参数）为签名载荷
  let base;
  try { const u = new URL(url); base = `${u.origin}${u.pathname}${u.search}`; } catch { base = url; }
  const payload = `${base}|${expires}`;
  const sig = crypto.createHmac('sha256', secretStr).update(payload).digest('hex');
  const sep = base.includes('?') ? '&' : '?';
  return `${base}${sep}expires=${expires}&sig=${sig}`;
}

export function verifyMediaUrl(signedUrl, secret) {
  if (typeof signedUrl !== 'string' || !signedUrl) return { ok: false, code: 'invalid_url' };
  const secretStr = String(secret || process.env.ASSETBOARD_MEDIA_SIGN_SECRET || '');
  if (!secretStr) return { ok: false, code: 'secret_missing' };
  let u;
  try { u = new URL(signedUrl); } catch { return { ok: false, code: 'invalid_url' }; }
  const expires = Number(u.searchParams.get('expires'));
  const sig = u.searchParams.get('sig') || '';
  if (!Number.isFinite(expires)) return { ok: false, code: 'missing_sig' };
  if (Date.now() / 1000 > expires) return { ok: false, code: 'expired' };
  // 重建资源 URL（剔除本函数追加的 expires/sig，保留其余 query）
  u.searchParams.delete('expires');
  u.searchParams.delete('sig');
  const base = `${u.origin}${u.pathname}${u.search}`;
  const payload = `${base}|${expires}`;
  const expected = crypto.createHmac('sha256', secretStr).update(payload).digest('hex');
  if (sig.length !== expected.length) return { ok: false, code: 'signature_mismatch' };
  // 常量时间比较
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
    return { ok: false, code: 'signature_mismatch' };
  }
  return { ok: true, url: base, expires };
}

export default { redactTokenInUrl, looksLikeTokenLeak, signMediaUrl, verifyMediaUrl };