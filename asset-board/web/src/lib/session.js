// session.js — 鉴权令牌（纯逻辑，不依赖 Vue，可被 Node 直接 import 做单测）
//
// 服务端设置 ASSETBOARD_TOKEN 后，所有 /api 请求都要带令牌（Bearer 头 / ?token= / Cookie）。
// 前端把令牌存在 sessionStorage（关标签页即失效），并随每个请求带上 Authorization 头。
// 没令牌时不是静默 401，而是由界面弹出登录引导（AB-016）。

const TOKEN_KEY = 'assetboard_token';

let store = null; // 测试可注入（浏览器里是 sessionStorage）

export function setStorage(s) { store = s || null; }

function storage() {
  if (store) return store;
  try { return globalThis.sessionStorage || null; } catch { return null; }
}

export function getToken() {
  try {
    const s = storage();
    return s ? String(s.getItem(TOKEN_KEY) || '') : '';
  } catch { return ''; }
}

export function setToken(token) {
  try {
    const s = storage();
    if (!s) return false;
    const t = String(token || '');
    if (t) s.setItem(TOKEN_KEY, t);
    else s.removeItem(TOKEN_KEY);
    return true;
  } catch { return false; }
}

export function clearToken() { return setToken(''); }

export function hasToken() { return !!getToken(); }

// 请求头：带了令牌才加 Authorization
export function authHeaders(extra = {}) {
  const t = getToken();
  return t ? { ...extra, authorization: 'Bearer ' + t } : { ...extra };
}
