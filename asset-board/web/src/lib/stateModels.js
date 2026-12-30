// stateModels.js — 会话 CF（AB-PLAN-100 / AB-REQ-104 / A206）：全站状态占位基座
// 六态枚举 + 中文文案 + 按上下文的建议操作 + 错误码到中文提示映射；纯函数、零依赖（不依赖 Vue / DOM）。
// 术语口径与 fieldLabels.js / publishStats.js 保持一致：只读 / 待发布 / 已拦截 / 草稿 等主文案不另起炉灶。
// 约定：状态键为小写 snake（empty / loading / error / forbidden / readonly_blocked / offline），
//       视图与组件一律引用 STATE 常量，不散写字符串字面量。

export const STATE = Object.freeze({
  EMPTY: 'empty',
  LOADING: 'loading',
  ERROR: 'error',
  FORBIDDEN: 'forbidden',
  READONLY_BLOCKED: 'readonly_blocked',
  OFFLINE: 'offline',
});

// 渲染优先级：loading 最前（占位优先），offline / error / forbidden 次之，empty 最后。
export const STATE_ORDER = Object.freeze([
  STATE.LOADING,
  STATE.ERROR,
  STATE.FORBIDDEN,
  STATE.READONLY_BLOCKED,
  STATE.OFFLINE,
  STATE.EMPTY,
]);

// 六态中文主文案（与 fieldLabels.js / publishStats.js 主文案口径对齐）
export const STATE_TEXT = Object.freeze({
  [STATE.EMPTY]: '暂无数据',
  [STATE.LOADING]: '加载中…',
  [STATE.ERROR]: '加载失败',
  [STATE.FORBIDDEN]: '无权限访问',
  [STATE.READONLY_BLOCKED]: '只读浏览',
  [STATE.OFFLINE]: '网络连接已断开',
});

// 按状态的中文建议操作（上下文由调用方补充，组件只渲染主文案 + 建议）
export const STATE_SUGGESTION = Object.freeze({
  [STATE.EMPTY]: '尝试调整筛选条件，或先到「系统 → 导入与备份」导入数据。',
  [STATE.LOADING]: '请稍候，系统正在读取数据。',
  [STATE.ERROR]: '请检查网络或服务状态后重试。',
  [STATE.FORBIDDEN]: '请联系管理员开通权限，或确认当前登录令牌有效。',
  [STATE.READONLY_BLOCKED]: '该分类为只读浏览，不提供写回入口；可在发布页查看受限原因。',
  [STATE.OFFLINE]: '请检查网络连接，恢复后点击重试。',
});

// 错误码 / 网络错误到中文提示的映射；未知码回退到通用文案，不抛异常、不编造细节。
export const ERROR_CODE_TEXT = Object.freeze({
  '401': '登录令牌无效或已过期，请重新登录。',
  '403': '无权限访问该资源。',
  '404': '请求的资源不存在。',
  '429': '请求过于频繁，请稍后再试。',
  '500': '服务内部错误，请稍后重试。',
  '502': '服务网关异常，请稍后重试。',
  '503': '服务暂不可用，请稍后重试。',
  network_error: '网络连接失败，请检查网络后重试。',
  timeout: '请求超时，请稍后重试。',
  default: '未知错误，请稍后重试。',
});

// 从任意错误对象解析状态：优先 HTTP 状态码，其次 message 关键字，再次兜底 error。
export function stateFromError(err) {
  if (!err) return STATE.ERROR;
  const status = Number(err.status || err.statusCode || 0);
  if (status === 401 || status === 403) return STATE.FORBIDDEN;
  if (status === 404) return STATE.EMPTY; // 资源不存在视同空态，避免误报失败
  if (status >= 500) return STATE.ERROR;
  const msg = String(err.message || err.code || '').toLowerCase();
  if (msg.includes('network') || msg.includes('fetch') || msg.includes('failed to fetch')) return STATE.OFFLINE;
  if (msg.includes('timeout')) return STATE.OFFLINE;
  return STATE.ERROR;
}

// 错误码到中文提示；支持 { status } / { code } / message 三种来源。
export function errorText(err) {
  if (!err) return ERROR_CODE_TEXT.default;
  const status = Number(err.status || err.statusCode || 0);
  if (status && ERROR_CODE_TEXT[String(status)]) return ERROR_CODE_TEXT[String(status)];
  const code = String(err.code || '').toLowerCase();
  if (ERROR_CODE_TEXT[code]) return ERROR_CODE_TEXT[code];
  const msg = String(err.message || '').toLowerCase();
  if (msg.includes('network') || msg.includes('failed to fetch')) return ERROR_CODE_TEXT.network_error;
  if (msg.includes('timeout')) return ERROR_CODE_TEXT.timeout;
  return ERROR_CODE_TEXT.default;
}

// 状态主文案；未知状态回退到 error 文案，不编造。
export function stateText(state) {
  return STATE_TEXT[state] || STATE_TEXT[STATE.ERROR];
}

// 状态建议操作；未知状态回退到 error 建议。
export function stateSuggestion(state) {
  return STATE_SUGGESTION[state] || STATE_SUGGESTION[STATE.ERROR];
}

// 便捷：一次性拿到 { state, text, suggestion, error }，供 StatePlaceholder 直接消费。
export function describeState(err, fallbackState) {
  const state = err ? stateFromError(err) : (fallbackState || STATE.EMPTY);
  return {
    state,
    text: stateText(state),
    suggestion: stateSuggestion(state),
    error: err ? errorText(err) : '',
  };
}
