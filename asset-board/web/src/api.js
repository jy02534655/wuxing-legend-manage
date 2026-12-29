export async function api(path, opts = {}) {
  const init = { method: opts.method || 'GET', headers: { 'content-type': 'application/json' } };
  if (opts.body !== undefined) init.body = JSON.stringify(opts.body);
  const r = await fetch('/api' + path, init);
  let j;
  try { j = await r.json(); } catch { throw new Error(`HTTP ${r.status}`); }
  if (!j.success) {
    const e = (j.errors && j.errors[0]) || {};
    const err = new Error(e.message || j.message || '请求失败');
    err.status = r.status;
    err.payload = j; // 保留原始响应（如删除被拦截时的 impact 清单）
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
  return s ? `?${s}` : '';
};

export const mediaUrl = (p) => `/api/media/file?path=${encodeURIComponent(p)}`;
