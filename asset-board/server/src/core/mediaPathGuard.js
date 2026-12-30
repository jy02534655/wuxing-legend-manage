// core/mediaPathGuard.js — 会话 CZ（AB-PLAN-120 / AB-REQ-124 / A226 / AB-072）CN-R14：
// realpathSync 二次边界校验，拒绝符号链接越界。零新增外部依赖。
// 红线：纯函数，不修改 index.js/media.js；不改动 media.js 既有 path.resolve 前缀校验，
// 本模块叠加 realpath 二次校验，供 media.js（或新挂载点）接线时调用。
// 口径边界：本模块未挂载到任何真实路由，线上行为未变。

import fs from 'node:fs';
import path from 'node:path';

/** 解析真实路径；失败返回 null（不抛错）。 */
function safeReal(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    return null;
  }
}

/** child 是否位于 parent 内（含相等）；用 path.relative 规避字符串前缀误判（如 /root2）。 */
function isWithin(child, parent) {
  if (typeof child !== 'string' || typeof parent !== 'string') return false;
  if (child === parent) return true;
  const rel = path.relative(parent, child);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

/** 取 abs 最近的已存在祖先（含自身）的 realpath，用于不存在路径的符号链接逃逸预判。 */
function nearestExistingReal(abs) {
  let cur = abs;
  for (;;) {
    const real = safeReal(cur);
    if (real) return { real, exists: cur === abs };
    const parent = path.dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
}

/**
 * 校验 rel 相对 root 的真实路径仍落在 root 内（realpathSync 解析符号链接后二次校验）。
 * @param {string} rel 相对 root 的路径（也接受解析后仍在 root 内的绝对路径）
 * @param {string} root 项目/资源根目录（必须存在）
 * @param {{ mustExist?: boolean, mustBeFile?: boolean }} [opts]
 * @returns {{ ok: boolean, code: string, abs?: string, real?: string, exists?: boolean }}
 *  code ∈ invalid_rel | invalid_root | outside_root | not_found | not_file | ok
 */
export function assertPathWithinRoot(rel, root, { mustExist = true, mustBeFile = false } = {}) {
  if (typeof rel !== 'string' || rel.trim() === '' || rel.includes('\0')) {
    return { ok: false, code: 'invalid_rel' };
  }
  if (typeof root !== 'string' || root.trim() === '' || root.includes('\0')) {
    return { ok: false, code: 'invalid_root' };
  }
  const rootReal = safeReal(root);
  if (!rootReal) return { ok: false, code: 'invalid_root' };

  const abs = path.resolve(rootReal, rel);
  // 1) 先按词法路径快速拦截明显越界（与 media.js 同口径）
  if (!isWithin(abs, rootReal)) return { ok: false, code: 'outside_root' };

  // 2) realpathSync 解析符号链接后做二次边界校验（防 ln -s / junction 逃逸）
  const real = safeReal(abs);
  if (!real) {
    // 2a) 目标不存在：仍向上解析最近已存在祖先的 realpath，防止父级符号链接把新文件带出 root
    const near = nearestExistingReal(abs);
    if (!near) return { ok: false, code: 'invalid_root' };
    if (!isWithin(near.real, rootReal)) return { ok: false, code: 'outside_root' };
    // 2b) 目标自身是悬空符号链接且指向 root 外：按 readlink 词法目标拦截
    try {
      const lst = fs.lstatSync(abs);
      if (lst.isSymbolicLink()) {
        const raw = fs.readlinkSync(abs);
        const lex = path.resolve(path.dirname(abs), raw);
        if (!isWithin(lex, rootReal)) return { ok: false, code: 'outside_root' };
      }
    } catch { /* 不存在，非符号链接 */ }
    if (mustExist) return { ok: false, code: 'not_found' };
    return { ok: true, code: 'ok', abs, real: null, exists: false };
  }
  if (!isWithin(real, rootReal)) return { ok: false, code: 'outside_root' };

  // 3) 存在性 / 文件类型校验（基于已解析的真实路径）
  let st;
  try {
    st = fs.statSync(real);
  } catch {
    return { ok: false, code: 'not_found' };
  }
  if (mustBeFile && !st.isFile()) return { ok: false, code: 'not_file' };
  return { ok: true, code: 'ok', abs, real, exists: true };
}

/** 检测目录中是否存在指向 root 之外的符号链接（供挂载前巡检）。 */
export function findSymlinkEscapes(rootDir, { maxDepth = 3 } = {}) {
  const rootReal = safeReal(rootDir);
  if (!rootReal) return { ok: false, code: 'invalid_root', escapes: [] };
  const escapes = [];
  const walk = (dir, depth) => {
    if (depth > maxDepth) return;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isSymbolicLink()) {
        const real = safeReal(p);
        if (real) {
          if (!isWithin(real, rootReal)) escapes.push({ path: p, target: real, dangling: false });
          continue;
        }
        // 悬空符号链接：按 readlink 的词法目标判断是否指向 root 外
        let raw = '';
        try {
          raw = fs.readlinkSync(p);
        } catch {
          continue;
        }
        const lex = path.resolve(path.dirname(p), raw);
        if (!isWithin(lex, rootReal)) escapes.push({ path: p, target: lex, dangling: true });
      } else if (e.isDirectory()) {
        walk(p, depth + 1);
      }
    }
  };
  walk(rootReal, 0);
  return {
    ok: escapes.length === 0,
    code: escapes.length ? 'symlink_escape' : 'ok',
    root: rootReal,
    escapes,
  };
}

export default { assertPathWithinRoot, findSymlinkEscapes };
