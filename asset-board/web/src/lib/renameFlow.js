// renameFlow.js — 级联改名的决策逻辑（纯逻辑，可被 Node 直接 import 做单测）
//
// 旧实现把「用户取消确认框」与「级联改名接口失败」放在同一个 catch 里，
// 结果接口报错也被显示成「已取消改名」，真实原因看不到（AB-015）。
// 这里把三种结果明确分开：saved / cancelled / failed。

export const SAVED = 'saved';
export const CANCELLED = 'cancelled';
export const FAILED = 'failed';

// Element Plus 的 confirm 在取消时 reject 'cancel'（点取消）或 'close'（点右上角 X）；
// 其它 UI 库可能 reject 一个 message 为 cancel/close 的 Error —— 都要认成「用户取消」。
export function isUserCancel(err) {
  if (err === 'cancel' || err === 'close') return true;
  if (err && typeof err === 'object') {
    const a = err.action || err.type;
    if (a === 'cancel' || a === 'close') return true;
    const m = String(err.message || '').trim().toLowerCase();
    if (m === 'cancel' || m === 'close') return true;
  }
  return false;
}

/**
 * 保存资产；改主键且存在引用时先问用户是否级联更新引用。
 * @returns {{outcome: string, message?: string, asset?: object, cascaded?: boolean}}
 */
export async function saveWithRename({ api, confirm, assetId, body }) {
  try {
    const asset = await api('/assets/' + assetId, { method: 'PUT', body });
    return { outcome: SAVED, asset };
  } catch (e) {
    const msg = String((e && e.message) || '');
    if (!body.biz_key || !/引用/.test(msg)) {
      return { outcome: FAILED, message: msg || '保存失败' };
    }
    let confirmed = false;
    try {
      await confirm(msg);
      confirmed = true;
    } catch (err) {
      if (!isUserCancel(err)) {
        return { outcome: FAILED, message: String((err && err.message) || err) };
      }
      confirmed = false;
    }
    if (!confirmed) return { outcome: CANCELLED, message: '已取消改名' };
    try {
      const asset = await api('/assets/' + assetId, { method: 'PUT', body: { ...body, cascade: true } });
      return { outcome: SAVED, asset, cascaded: true };
    } catch (err2) {
      // 级联改名失败：必须显示服务端返回的真实错误，不能再谎报「已取消改名」
      return { outcome: FAILED, cascaded: true, message: String((err2 && err2.message) || err2 || '级联改名失败') };
    }
  }
}
