// routeMap.js — 旧路由 → 新信息架构的纯函数重定向（不依赖 vue-router，可被 Node 单测直接 import）
// 契约：docs/并行开发分工-管理台卡片化-2026-12-30.md §4.5
// 规则：旧地址一律不 404，且保留 id / 参数；/system/* 不变。

export function legacyItemRedirect() {
  return { path: '/items' };
}

export function legacyItemDetailRedirect(id) {
  return { path: '/items', query: { detailAsset: String(id) } };
}

export function legacyMonsterRedirect() {
  return { path: '/monsters' };
}

export function legacyMonsterDetailRedirect(id) {
  return { path: '/monsters', query: { detailAsset: String(id) } };
}

export function legacyMapDetailRedirect(id) {
  return { path: '/maps', query: { detailAsset: String(id) } };
}

export function legacyQuestChainRedirect(to) {
  const query = { ...((to && to.query) || {}), view: 'graph' };
  return { path: '/quests', query };
}

export const LEGACY_SHOP_PATH = '/catalog/shop';
export const LEGACY_SHOPS_REDIRECT = LEGACY_SHOP_PATH;
export const LEGACY_CATALOG_QUEST_REDIRECT = '/quests';
export const LEGACY_CATALOG_NPC_REDIRECT = '/npcs';

// 固定一级（顺序与 §4.5 一致）
export const FIXED_PATHS = ['/overview', '/items', '/monsters', '/sets', '/maps', '/quests', '/npcs', '/catalog/shop', '/media'];

// 用 route 对象（含 path/params/query）计算旧地址跳转；找不到旧地址返回 null
export function resolveLegacyRedirect(route) {
  const r = route || {};
  const p = String(r.path || '');
  const params = r.params || {};
  if (p === '/original-items') return legacyItemRedirect();
  if (p === '/original-items/:id') return legacyItemDetailRedirect(params.id);
  if (p === '/original-monsters') return legacyMonsterRedirect();
  if (p === '/original-monsters/:id') return legacyMonsterDetailRedirect(params.id);
  if (p === '/quests/chain') return legacyQuestChainRedirect(r);
  if (p === '/shops') return LEGACY_SHOPS_REDIRECT;
  if (p === '/catalog/quest') return LEGACY_CATALOG_QUEST_REDIRECT;
  if (p === '/catalog/npc') return LEGACY_CATALOG_NPC_REDIRECT;
  if (p === '/items/:id') return legacyItemDetailRedirect(params.id);
  if (p === '/monsters/:id') return legacyMonsterDetailRedirect(params.id);
  if (p === '/maps/:id') return legacyMapDetailRedirect(params.id);
  return null;
}
