// project.js — 当前项目选择（纯逻辑，不依赖 Vue，可被 Node 直接 import 做单测）
//
// 多项目时前端必须显式带上项目标识，后端不再静默取第一个（AB-017）：
// 所有请求带 x-project-id 头，后端 findProject() 按它定位项目库。

const PROJECT_KEY = 'assetboard_project';

let store = null; // 测试可注入

export function setStorage(s) { store = s || null; }

function storage() {
  if (store) return store;
  try { return globalThis.sessionStorage || null; } catch { return null; }
}

export function getProjectId() {
  try {
    const s = storage();
    return s ? String(s.getItem(PROJECT_KEY) || '') : '';
  } catch { return ''; }
}

export function setProjectId(id) {
  try {
    const s = storage();
    if (!s) return false;
    const v = String(id || '');
    if (v) s.setItem(PROJECT_KEY, v);
    else s.removeItem(PROJECT_KEY);
    return true;
  } catch { return false; }
}

// 选中项目：优先保持当前选择；当前选择已不存在时回落到列表第一个
export function pickProject(list, currentId) {
  const arr = Array.isArray(list) ? list.filter((p) => p && p.id) : [];
  if (!arr.length) return '';
  const cur = String(currentId || '');
  return arr.some((p) => String(p.id) === cur) ? cur : String(arr[0].id);
}
