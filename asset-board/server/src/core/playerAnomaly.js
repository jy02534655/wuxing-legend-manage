// core/playerAnomaly.js — 会话 DE（AB-PLAN-125 / AB-REQ-129 / A231 / AB-079）R3/R4：
// 角色八面图异常自动巡检（只读 assets/player/** PNG 头 + spec/variants）。
// 红线：纯函数零新增依赖；只读源图；保留「按 variants 偏移近似、未做实机逐帧视觉核验」边界。

import fs from 'node:fs';
import path from 'node:path';

const CLASSES = ['warrior', 'mage', 'taoist'];
const DIRECTION_FILES = ['d00', 'd01', 'd02', 'd03', 'd04', 'd05', 'd06', 'd07'];

/** 读 PNG 头宽高（IHDR）。失败返回 null。 */
export function readPngSize(filePath) {
  try {
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(24);
    fs.readSync(fd, buf, 0, 24, 0);
    fs.closeSync(fd);
    if (buf.slice(0, 8).toString('hex') !== '89504e470d0a1a0a') return null;
    const w = buf.readUInt32BE(16);
    const h = buf.readUInt32BE(20);
    return { w, h };
  } catch {
    return null;
  }
}

/**
 * 巡检一个职业的八面图。
 * @param {string} playerRoot assets/player 目录
 * @param {string} cls 职业名
 * @returns {{ anomalies: Array, summary: object }}
 */
export function auditPlayerClass(playerRoot, cls) {
  const clsDir = path.join(playerRoot, cls);
  const anomalies = [];
  const notes = [];
  const push = (layer, action, code, severity, message, extra = {}) => {
    anomalies.push({ class: cls, layer, action, code, severity, message, ...extra });
  };

  // spec direction_order
  let directionOrder = DIRECTION_FILES;
  const specPath = path.join(clsDir, 'spec.json');
  if (fs.existsSync(specPath)) {
    try {
      const spec = JSON.parse(fs.readFileSync(specPath, 'utf8'));
      if (Array.isArray(spec.direction_order) && spec.direction_order.length) {
        directionOrder = spec.direction_order.map((d) => d.file);
      }
    } catch { /* noop */ }
  }

  // variants：layer -> { strips, cellsByDir }
  const variants = {};
  for (const layer of ['body', 'cloth', 'helmet', 'weapon']) {
    const vp = path.join(clsDir, `${layer}_variants.json`);
    if (fs.existsSync(vp)) {
      try {
        const v = JSON.parse(fs.readFileSync(vp, 'utf8'));
        const first = v[Object.keys(v)[0]] || {};
        variants[layer] = { strips: first.strips || 'strips', cells: first.animations || {} };
      } catch { /* noop */ }
    }
  }

  // 遍历 layers/<layer>/strips*/<action>/
  const layersDir = path.join(clsDir, 'layers');
  if (!fs.existsSync(layersDir)) {
    return { anomalies, summary: { class: cls, layers: 0, actions: 0, frames: 0, anomalies: anomalies.length } };
  }
  const layerDirs = fs.readdirSync(layersDir, { withFileTypes: true }).filter((d) => d.isDirectory());
  let actions = 0, frames = 0;

  for (const ld of layerDirs) {
    const layer = ld.name;
    const layerPath = path.join(layersDir, layer);
    const stripsDirs = fs.readdirSync(layerPath, { withFileTypes: true }).filter((d) => d.isDirectory() && /^strips/.test(d.name));
    for (const sd of stripsDirs) {
      const actionDirs = fs.readdirSync(path.join(layerPath, sd.name), { withFileTypes: true }).filter((d) => d.isDirectory());
      for (const ad of actionDirs) {
        const action = ad.name;
        const actionPath = path.join(layerPath, sd.name, action);
        const files = fs.readdirSync(actionPath).filter((f) => f.endsWith('.png'));
        if (!files.length) continue;
        actions++;
        // 按方向收集
        const byDir = {};
        for (const f of files) {
          const m = f.match(/^(.*)_d(\d+)\.png$/);
          if (!m) continue;
          const dirFile = `d${m[2]}`;
          byDir[dirFile] = path.join(actionPath, f);
          frames++;
        }
        // missing_frame
        for (const dirFile of directionOrder) {
          if (!byDir[dirFile]) push(layer, action, 'missing_frame', 'high', `缺方向帧 ${dirFile}`);
        }
        // size_mismatch：同 action 各方向宽高应一致
        const sizes = {};
        for (const [dirFile, fp] of Object.entries(byDir)) {
          const s = readPngSize(fp);
          if (!s) { push(layer, action, 'unreadable_png', 'medium', `PNG 头不可读 ${dirFile}`); continue; }
          sizes[dirFile] = s;
        }
        const sizeKeys = Object.keys(sizes);
        if (sizeKeys.length > 1) {
          const first = sizes[sizeKeys[0]];
          for (const k of sizeKeys.slice(1)) {
            if (sizes[k].w !== first.w || sizes[k].h !== first.h) {
              push(layer, action, 'size_mismatch', 'medium', `方向帧尺寸不一致 ${sizeKeys[0]}(${first.w}x${first.h}) vs ${k}(${sizes[k].w}x${sizes[k].h})`);
              break;
            }
          }
        }
        // direction_order_mismatch：实际文件命名方向集 vs spec
        const foundDirs = Object.keys(byDir).sort();
        if (foundDirs.join(',') !== [...directionOrder].sort().join(',')) {
          push(layer, action, 'direction_order_mismatch', 'medium', `方向文件集与 spec 不一致（实际 ${foundDirs.length} 个）`);
        }
        // offset_outlier：与 variants cell 尺寸近似比对（近似，未实机核验）
        const cells = (variants[layer] && variants[layer].cells[action]) || {};
        if (cells && typeof cells === 'object') {
          for (const [dir, cell] of Object.entries(cells)) {
            const s = sizes[dir];
            if (s && cell && cell.w && (Math.abs(s.w - cell.w) > 4 || Math.abs(s.h - cell.h) > 4)) {
              push(layer, action, 'offset_outlier', 'low', `帧 ${dir} 尺寸 ${s.w}x${s.h} 与 variants cell ${cell.w}x${cell.h} 偏差超阈值（近似比对，未实机核验）`);
              break;
            }
          }
        }
        // all_transparent：需像素解码，显式 unverified（作为 note，不计入异常，误报边界）
        notes.push({ class: cls, layer, action, code: 'all_transparent', message: '像素透明度需解码核验，本巡检未做逐帧像素解码（unverified）', unverified: true });
      }
    }
  }

  const summary = {
    class: cls,
    layers: layerDirs.length,
    actions,
    frames,
    anomalies: anomalies.length,
    missing_frame: anomalies.filter((a) => a.code === 'missing_frame').length,
    size_mismatch: anomalies.filter((a) => a.code === 'size_mismatch').length,
    direction_order_mismatch: anomalies.filter((a) => a.code === 'direction_order_mismatch').length,
    offset_outlier: anomalies.filter((a) => a.code === 'offset_outlier').length,
    all_transparent_unverified: notes.length,
  };
  return { anomalies, notes, summary };
}

/** 巡检全部职业。 */
export function auditPlayerAnomalies(playerRoot) {
  const results = [];
  for (const cls of CLASSES) {
    results.push(auditPlayerClass(playerRoot, cls));
  }
  return results;
}

export default { readPngSize, auditPlayerClass, auditPlayerAnomalies };