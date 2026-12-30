// readOnlyGuard.js — 只读分类服务端统一写守卫（CN-R6 / AB-067 / AB-PLAN-115）
// 口径唯一来源：publisher.js 既有 READONLY_BROWSE ∪ READONLY_CATEGORIES。
// 与 routes/categories.js 的 read_only / read_only_reason 判定公式完全同源，不在此维护第二份分类清单。
import { READONLY_BROWSE, READONLY_CATEGORIES } from './publisher.js';

// 与 routes/categories.js:44,119 中 READONLY_CATEGORIES 分支的提示语保持一致
export const READONLY_CATEGORY_REASON = '该分类的源文件是 .tres，发布链路只支持 JSON 源文件写回；新建的记录无法发布回源文件（只读浏览）';

/** 分类只读原因；可写分类返回空串（与 categories.js read_only_reason 同源同值） */
export function readOnlyReasonOf(category) {
  const key = String(category ?? '');
  if (!key) return '';
  const browseHit = Object.prototype.hasOwnProperty.call(READONLY_BROWSE, key) ? READONLY_BROWSE[key] : '';
  const reason = browseHit || (READONLY_CATEGORIES.includes(key) ? READONLY_CATEGORY_REASON : '');
  return reason ? String(reason) : '';
}

/** 只读分类全集（派生，非独立清单）：READONLY_BROWSE 键 ∪ READONLY_CATEGORIES */
export function readOnlyCategoryKeys() {
  return [...new Set([...Object.keys(READONLY_BROWSE), ...READONLY_CATEGORIES])].sort();
}

export function isReadOnlyCategory(category) {
  return !!readOnlyReasonOf(category);
}

/**
 * 单分类写请求的拒绝响应（纯函数，便于直接单测）。
 * @returns {null | { status: number, body: object }}
 */
export function readOnlyRejection(category, { status = 403, field = 'category', extra = {} } = {}) {
  const key = String(category ?? '');
  const reason = readOnlyReasonOf(key);
  if (!reason) return null;
  return {
    status,
    body: {
      success: false,
      code: 'read_only_category',
      read_only_reason: reason,
      errors: [{ field, message: `分类「${key}」为只读分类，服务端禁止写入：${reason}`, read_only_reason: reason }],
      ...extra,
    },
  };
}

/** 批量场景中单个只读资产的拒绝条目（沿用 batch 的 skipped 结构，不改变前端契约） */
export function readOnlySkippedItem(asset, reasonOverride = '') {
  const reason = reasonOverride || readOnlyReasonOf(asset && asset.category);
  return {
    id: asset && asset.id,
    biz_key: asset && asset.biz_key,
    category: asset && asset.category,
    code: 'read_only_category',
    reason: `只读分类禁止写入：${reason}`,
    read_only_reason: reason,
  };
}
