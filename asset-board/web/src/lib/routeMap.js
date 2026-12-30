// routeMap.js — 旧路由 → 新信息架构的纯函数重定向（不依赖 vue-router，可被 Node 单测直接 import）
// 契约：docs/并行开发分工-管理台卡片化-2026-12-30.md §4.5 + AA+（AB-PLAN-45 / A151）
// 规则：旧地址一律不 404，且保留 id / 参数；/system/* 不变。
// AA+ 新增：LEGACY_REDIRECTS（11 条逐条核对表）、LEGACY_SYSTEM_REDIRECTS（7 条系统旧地址）、
//   classifyDetailAsset / resolveDetailAsset（uuid / biz_key / 无效三类解析，明确降级不白屏）。
//   原有 redirect 纯函数返回值契约（{ path, query }）保持不变，避免 ui_cards.test.mjs 回归。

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

// AA+：11 条 redirect 逐条核对表（与 router.js 静态路由一一对应）
export const LEGACY_REDIRECTS = Object.freeze([
  { from: '/original-items', to: '/items', fn: 'legacyItemRedirect', note: '原版装备入口收敛到道具' },
  { from: '/original-items/:id', to: '/items', fn: 'legacyItemDetailRedirect', note: '携带 id 解析为道具详情深链' },
  { from: '/original-monsters', to: '/monsters', fn: 'legacyMonsterRedirect', note: '原版怪物入口收敛到怪物' },
  { from: '/original-monsters/:id', to: '/monsters', fn: 'legacyMonsterDetailRedirect', note: '携带 id 解析为怪物详情深链' },
  { from: '/quests/chain', to: '/quests', fn: 'legacyQuestChainRedirect', note: '收敛到任务页连线图 ?view=graph' },
  { from: '/shops', to: '/catalog/shop', fn: 'LEGACY_SHOPS_REDIRECT', note: '商店收敛到通用分类' },
  { from: '/catalog/quest', to: '/quests', fn: 'LEGACY_CATALOG_QUEST_REDIRECT', note: '任务收敛到任务页' },
  { from: '/catalog/npc', to: '/npcs', fn: 'LEGACY_CATALOG_NPC_REDIRECT', note: 'NPC 收敛到 NPC 页' },
  { from: '/items/:id', to: '/items', fn: 'legacyItemDetailRedirect', note: '道具旧详情地址深链化' },
  { from: '/monsters/:id', to: '/monsters', fn: 'legacyMonsterDetailRedirect', note: '怪物旧详情地址深链化' },
  { from: '/maps/:id', to: '/maps', fn: 'legacyMapDetailRedirect', note: '地图旧详情地址深链化' },
]);

export const LEGACY_SYSTEM_REDIRECTS = Object.freeze({
  '/assets': '/items',
  '/publish': '/system/publish',
  '/import': '/system/import',
  '/validate': '/system/validate',
  '/prob': '/system/prob',
  '/configs': '/system/configs',
  '/categories': '/system/categories',
});

// AA+：detailAsset 三类解析（uuid / biz_key / 无效），不改动 redirect 纯函数既有契约
export const DETAIL_KIND = Object.freeze({ UUID: 'uuid', BIZ_KEY: 'biz_key', INVALID: 'invalid' });

export function classifyDetailAsset(value) {
  if (typeof value !== 'string') return DETAIL_KIND.INVALID;
  const s = value.trim();
  if (!s) return DETAIL_KIND.INVALID;
  if (/^ast_[0-9a-fA-F-]{8,}$/.test(s)
    || /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(s)) {
    return DETAIL_KIND.UUID;
  }
  return DETAIL_KIND.BIZ_KEY;
}

export function resolveDetailAsset(value, listPath, lookup) {
  const kind = classifyDetailAsset(value);
  const base = listPath || '/items';
  if (kind === DETAIL_KIND.INVALID) {
    return { kind, path: base, query: {}, matched: false, fallback: true };
  }
  const key = String(value).trim();
  const hit = typeof lookup === 'function' ? lookup(key, kind) : null;
  if (hit && hit.path) {
    return { kind, path: hit.path, query: { ...(hit.query || {}), detail: hit.detail || key }, matched: true, fallback: false };
  }
  // 未命中时保留列表页与 ?detailAsset= 以便页面提示「未找到」，不跳不存在详情页、不白屏
  return { kind, path: base, query: { detailAsset: key }, matched: false, fallback: true };
}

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
