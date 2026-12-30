// core/mediaPathGuard.js — 会话 CZ（AB-PLAN-120 / AB-REQ-124 / A226 / AB-072）CN-R14：
// realpath 越界拦截（防符号链接逃逸）。零新增外部依赖。
// 红线：纯函数，不修改 index.js/media.js；不改动 media.js 既有 path.resolve 前缀校验，
// 本模块叠加 realpath 二次校验，供 media.js（或新挂载点）接线时调用。

import fs from 'node:fs';
import path from 'node:path';

/**
 * 校验 rel 相对 root 的真实路径仍落在 root 内（realpath 解析符号链接后二次校验）。
 * @returns {{ ok: boolean, code: string, abs?: string, real?: string }}
 *  - ok=true：路径安全且存在
 *  - ok=false：code ∈ {invalid_rel, outside_root, not_found, not_file(可选)}
 */
export function assertPathWithinRoot(rel, root, { mustExist = true, mustBeFile = false } = {}) {
  if (typeof rel !== 'string' || rel.trim() === '') return { ok: false, code: 'invalid_rel' };
  if (typeof root !== 'string' || root.trim() === '') return { ok: false, code: 'invalid_root' };
  const rootReal = safeReal(root);
  if (!rootReal) return { ok: false, code: 'invalid_root' };
  const abs = path.resolve(rootReal, rel);
  // 1) 先按字符串前缀拦截明显越界（与 media.js 同口径，快速失败）
  if (!abs.startsWith(rootReal + path.sep) && abs !== rootReal) {
    return { ok: false, code: 'outside_root' };
  }
  // 2) realpath 解析符号链接后二次校验（防 ln -s 逃逸）
  let real;
  try {
    real = fs.realpathSync(abs);
  } catch {
    if (!mustExist) return { ok: true, abs };
    return { ok: false, code: 'not_found' };
  }
  if (!isWithin(real, rootReal)) return { ok: false, code: 'outside_root' };
  if (mustExist) {
    let st;
    try { st = fs.statSync(real); } catch { return { ok: false, code: 'not_found' }; }
    if (mustBeFile && !st.isFile()) return { ok: false, code: 'not_file' };
  }
  return { ok: true, abs, real };
}

function safeReal(p) {
  try { return fs.realpathSync(p); } catch { return null; }
}

function isWithin(child, parent) {
  if (child === parent) return true;
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** 检测目录中是否存在指向 root 之外的符号链接（供挂载前巡检）。 */
export function findSymlinkEscapes(rootDir, { maxDepth = 3 } = {}) {
  const rootReal = safeReal(rootDir);
  if (!rootReal) return { ok: false, code: 'invalid_root' };
  const escapes = [];
  const walk = (dir, depth) => {
    if (depth > maxDepth) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isSymbolicLink()) {
        let target;
        try { target = fs.realpathSync(p); } catch { target = null; }
        if (target && !isWithin(target, rootReal)) {
          escapes.push({ path: p, target });
        }
      } else if (e.isDirectory()) {
        walk(p, depth + 1);
      }
    }
  };
  walk(rootReal, 0);
  return { ok: escapes.length === 0, escapes, code: escapes.length ? 'symlink_escape' : 'ok' };
}

export default { assertPathWithinRoot, findSymlinkEscapes };