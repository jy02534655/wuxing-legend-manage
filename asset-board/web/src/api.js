// api.js — 后端接口封装：统一带鉴权令牌（AB-016）与项目标识（AB-017）
import { authHeaders, getToken } from './lib/session.js';
import { getProjectId } from './lib/project.js';

// 组装请求：令牌走 Authorization 头，项目走 x-project-id 头（后端两者都认）
export function buildInit(opts = {}) {
  const headers = authHeaders({ 'content-type': 'application/json' });
  const pid = getProjectId();
  if (pid) headers['x-project-id'] = pid;
  const init = { method: opts.method || 'GET', headers };
  if (opts.body !== undefined) init.body = JSON.stringify(opts.body);
  return init;
}

// 错误对象：401 → 需要登录引导；400 且带 projects → 需要先选项目
export function apiError(status, payload) {
  const e = (payload && payload.errors && payload.errors[0]) || {};
  const err = new Error(e.message || (payload && payload.message) || '请求失败');
  err.status = status;
  err.payload = payload;
  err.needsLogin = status === 401;
  err.needsProject = status === 400 && !!(payload && payload.projects && payload.projects.length);
  return err;
}

// 401 广播：App.vue 监听后弹出登录引导，而不是静默失败
export function broadcastUnauthorized() {
  try {
    if (typeof globalThis.dispatchEvent === 'function' && typeof globalThis.CustomEvent === 'function') {
      globalThis.dispatchEvent(new globalThis.CustomEvent('assetboard:unauthorized'));
    }
  } catch { /* 忽略 */ }
}

export async function api(path, opts = {}) {
  const r = await fetch('/api' + path, buildInit(opts));
  let j;
  try { j = await r.json(); } catch { throw new Error('HTTP ' + r.status); }
  if (!j.success) {
    const err = apiError(r.status, j);
    if (err.needsLogin) broadcastUnauthorized();
    throw err;
  }
  return j.data;
}

export const qs = (obj) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(obj || {})) {
    if (v !== undefined && v !== null && v !== '') p.set(k, v);
  }
  const s = p.toString();
  return s ? '?' + s : '';
};

// 素材直链：img 标签带不了请求头，令牌走 ?token=，项目标识走 ?project=（后端两者都认）
export const mediaUrl = (p) => {
  const q = new URLSearchParams({ path: String(p) });
  const t = getToken();
  if (t) q.set('token', t);
  const pid = getProjectId();
  if (pid) q.set('project', pid);
  return '/api/media/file?' + q.toString();
};
