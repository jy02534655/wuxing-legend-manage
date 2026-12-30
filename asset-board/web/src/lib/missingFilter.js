// missingFilter.js — 缺图判定与筛选纯函数（不依赖 Vue / DOM）
// 口径（AB-PLAN-50 / AB-REQ-54 / A156）：
// 1. 判定与 PreviewImage / AssetCard 完全一致：卡片渲染侧统一用 cardModels.normalizeImage
//    （image.missing === true 或无 url 一律 missing → 渲染缺图占位），本模块复用同一函数，
//    不另立口径、不重复实现 normalizeImage。
// 2. 兼容 DOM / 序列化标记：PreviewImage 根节点 data-missing="1"、AssetCard 根节点 data-missing="1"，
//    以及资产行的 data_missing === 1 一律算缺图。
// 3. 不臆造缺图原因：本模块只回答「是否缺图」，原因仍由服务端 resolvePreview 给出
//    （no_icon / no_face / no_atlas / no_image / load_error），本模块不生成、不改写原因文案。
// 4. 计数口径由调用方限定（当前页 / 已加载的服务端结果集）：countMissing / filterMissing 只对
//    传入的那一批卡片负责，页面必须显式说明口径，不静默跨页误算。

import { normalizeImage } from './cardModels.js';

// DOM 语义属性名（PreviewImage / AssetCard 根节点）
export const MISSING_ATTR = 'data-missing';

// 缺图标记的宽松判定：布尔 true / 数字 1 / 字符串 '1'（DOM 属性读出来是字符串）
export function isMissingFlag(value) {
  return value === true || value === 1 || value === '1';
}

// 单张卡片是否缺图
// 判定优先级：显式缺图标记 → image 对象（卡片投影）→ preview_path / preview（资产行）→ 无法判定按不缺图
export function isCardMissing(card) {
  if (!card || typeof card !== 'object') return false;
  if (isMissingFlag(card[MISSING_ATTR])) return true;
  if (isMissingFlag(card.data_missing)) return true;
  if (isMissingFlag(card.imageMissing)) return true;
  if ('image' in card) return normalizeImage(card.image).missing;
  if ('preview_path' in card) return !String(card.preview_path || '').trim();
  if (card.preview && typeof card.preview === 'object') {
    if (card.preview.missing === true) return true;
    return !String(card.preview.path || '').trim();
  }
  return false;
}

// 这批卡片里缺图的数量（口径 = 传入的这批，调用方负责说明是当前页还是全量结果集）
export function countMissing(cards) {
  const list = Array.isArray(cards) ? cards : [];
  let n = 0;
  for (const c of list) if (isCardMissing(c)) n += 1;
  return n;
}

// 只看缺图筛选：onlyMissing 为真时只保留缺图卡片，否则原样返回（返回副本，不改原数组）
export function filterMissing(cards, onlyMissing) {
  const list = Array.isArray(cards) ? cards : [];
  if (!onlyMissing) return list.slice();
  return list.filter((c) => isCardMissing(c));
}
