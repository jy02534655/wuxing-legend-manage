// ownershipGuard.js — 导入前安全体检：文件权威源归属解析 + 格式指纹实测 + 双写/锁冲突检测
//
// 背景（AGENTS.md 自定义约束一/二）：
//   - 新增分类/数据文件前必须先登记 docs/文件权威源归属.md（归属工具 / 可写性 / 格式指纹）。
//   - 两个工具不得同时写同一文件；base_stat.json 为双写文件，同一时刻只允许一个工具写入。
//   - tools/asset_manager 写接口在完成加固前不得当作可用写路径。
//
// 本模块只做「只读体检」：解析归属文档已登记条目、用 detectFingerprint 实测对比、列出锁与写路径状态，
// 输出 {registered, unregistered, fingerprint_mismatch, dual_write}；不硬编码归属清单、不擅自改写任何文件。
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { detectFingerprint, describeFingerprint } from './formatFingerprint.js';
import { CATEGORIES } from './importers/index.js';

const R = 'resources/data';

// ── 文档解析（纯函数，可单测） ────────────────────────────────────────────────

// 归属文档里的文件路径单元格：相对 resources/data 的路径（含 *.tres 通配）
const PATH_RE = /(?:[\w.*-]+\/)*[\w.*-]+\.(?:json|tres)\b/g;

// 指纹单元格特征：含「 / 」分隔 + 缩进关键词 + EOL 关键词 + 尾换行关键词
function isFingerprintCell(cell) {
  const s = String(cell || '');
  return s.includes(' / ') && (/SPACE\(/.test(s) || /\bTAB\b/.test(s))
    && (/CRLF|LF/.test(s)) && (/尾换行|末尾换行/.test(s));
}

// 把文档里的指纹描述解析成 detectFingerprint 同形态的对象
// 例：「SPACE(2) / **CRLF** / 尾换行✓」「缩进 SPACE(2) / 换行 **CRLF** / 末尾换行 ✓ / 无 BOM」
function fingerprintCellToFp(cell) {
  const s = String(cell || '');
  const indentM = s.match(/SPACE\((\d+)\)/);
  const indent = indentM ? ' '.repeat(Number(indentM[1])) : (/\bTAB\b/.test(s) ? '\t' : null);
  const eol = /CRLF/.test(s) ? '\r\n' : (/LF/.test(s) ? '\n' : null);
  const trailingNewline = /尾换行\s*✓|末尾换行\s*✓/.test(s) ? true
    : (/尾换行\s*✗|末尾换行\s*✗/.test(s) ? false : null);
  const bom = /无\s*BOM/.test(s) ? false : (/BOM\s*✓/.test(s) ? true : null);
  if (indent === null || eol === null || trailingNewline === null) return null;
  return { indent, eol, trailingNewline, bom: bom === null ? false : bom };
}

function sameFingerprint(a, b) {
  return !!a && !!b && a.indent === b.indent && a.eol === b.eol
    && a.trailingNewline === b.trailingNewline && a.bom === b.bom;
}

/**
 * 解析 docs/文件权威源归属.md 的已登记条目（不硬编码清单）。
 * @param {string} docText
 * @returns {{entries: Array<{path:string, fingerprint:object|null, section:string}>, dualWrite: string[]}}
 */
export function parseOwnershipDoc(docText) {
  const entries = [];
  const dualWrite = [];
  let section = '';
  const lines = String(docText || '').split(/\r?\n/);
  for (const line of lines) {
    const secM = line.match(/^#{2,}\s+(\d+(?:\.\d+)*)\.?\s*(.*)$/);
    if (secM) { section = secM[1]; continue; }
    if (!line.trim().startsWith('|')) continue;
    if (/^\s*\|[\s:|-]+\|?\s*$/.test(line)) continue; // 表头分隔行
    const cells = line.split('|').slice(1, -1).map((c) => c.trim());
    // 文件路径固定在表格首列（文件 / 源路径），避免从描述正文误抽文件名
    const paths = [];
    if (cells.length) {
      for (const m of cells[0].matchAll(PATH_RE)) paths.push(m[0]);
    }
    if (!paths.length) continue;
    let fpCell = null;
    for (const cell of cells) {
      if (isFingerprintCell(cell)) { fpCell = cell; break; }
    }
    const fp = fpCell ? fingerprintCellToFp(fpCell) : null;
    for (const p of paths) {
      const rel = p.startsWith(R + '/') ? p.slice(R.length + 1) : p;
      entries.push({ path: rel, fingerprint: fp, section });
      if (section === '2.3') dualWrite.push(rel);
    }
  }
  return { entries, dualWrite };
}

// ── asset-board 管理的源文件（相对 resources/data，仅 JSON；.tres 只读不进归属体检） ──

/**
 * 派生 asset-board 管理的 JSON 源文件清单（单一来源为 importers.CATEGORIES + 概率表/配置项）。
 * @param {string} projectPath
 * @returns {string[]}
 */
export function deriveManagedRelPaths(projectPath) {
  const set = new Set();
  const addDir = (dirRel) => {
    const dir = path.join(projectPath, R, dirRel);
    if (!fs.existsSync(dir)) return;
    for (const f of fs.readdirSync(dir)) {
      if (f.endsWith('.json')) set.add(dirRel + '/' + f);
    }
  };
  for (const c of CATEGORIES) {
    const glob = c.source_glob || '';
    const rel = glob.startsWith(R + '/') ? glob.slice(R.length + 1) : glob;
    if (rel.includes('*')) {
      addDir(rel.split('/*')[0]);
    } else if (path.extname(rel)) {
      set.add(rel);
    } else {
      addDir(rel);
    }
  }
  // 概率表 / 配置项 / 图鉴分组 manifest（读入但不在 CATEGORIES 里）
  for (const f of ['drops/drops.json', 'cards/card_pools.json', 'balance.json', 'base_stat.json', 'codex/groups.json']) {
    set.add(f);
  }
  return [...set];
}

/**
 * 构建归属体检报告（只读，不写任何文件）。
 * @param {{projectPath:string, docText:string, managedRelPaths?:string[]}} opts
 * @returns {{registered:object[], unregistered:object[], fingerprint_mismatch:object[], dual_write:object[]}}
 */
export function buildOwnershipReport({ projectPath, docText, managedRelPaths }) {
  const { entries, dualWrite } = parseOwnershipDoc(docText);
  const registered = [];
  const fingerprint_mismatch = [];
  const unregistered = [];
  const seen = new Set();

  // 1) 文档已登记条目：指纹一致 → registered；指纹不符/文件缺失 → fingerprint_mismatch；无指纹 → unregistered（仅列实测）
  for (const e of entries) {
    if (seen.has(e.path)) continue; // original/monsters.json 在 2.2 与 2.5 重复登记，去重
    seen.add(e.path);
    const abs = path.join(projectPath, R, e.path);
    if (!e.fingerprint) {
      unregistered.push({ path: e.path, actual: null, note: '未登记（仅列实测）', registered: true });
      continue;
    }
    if (!fs.existsSync(abs)) {
      fingerprint_mismatch.push({ path: e.path, registered: e.fingerprint, actual: null, note: '文件缺失' });
      continue;
    }
    const actual = detectFingerprint(fs.readFileSync(abs, 'utf8'));
    if (sameFingerprint(e.fingerprint, actual)) {
      registered.push({ path: e.path, fingerprint: e.fingerprint, actual });
    } else {
      fingerprint_mismatch.push({ path: e.path, registered: e.fingerprint, actual });
    }
  }

  // 2) 管理范围内但文档未登记的 JSON 文件
  for (const rel of managedRelPaths || []) {
    if (seen.has(rel)) continue;
    const abs = path.join(projectPath, R, rel);
    if (!fs.existsSync(abs)) continue;
    const actual = detectFingerprint(fs.readFileSync(abs, 'utf8'));
    unregistered.push({ path: rel, actual, note: '未登记', registered: false });
  }

  const dual_write = dualWrite.map((p) => ({ path: p }));
  return { registered, unregistered, fingerprint_mismatch, dual_write };
}

// ── 锁与写路径检测 ─────────────────────────────────────────────────────────────

/**
 * 列出 .dev-board/locks 下的锁文件（会话标识/PID/开始时间见文件内容）。
 * @param {string} locksDir
 * @returns {Array<{name:string, path:string, ageHours:number}>}
 */
export function listLockFiles(locksDir) {
  const out = [];
  if (!locksDir || !fs.existsSync(locksDir)) return out;
  let files = [];
  try { files = fs.readdirSync(locksDir).filter((f) => f.endsWith('.lock')); } catch { return out; }
  const now = Date.now();
  for (const f of files) {
    const p = path.join(locksDir, f);
    try {
      const st = fs.statSync(p);
      out.push({ name: f, path: p, ageHours: (now - st.mtimeMs) / 3600000 });
    } catch { /* noop */ }
  }
  return out;
}

/**
 * 探测 tools/asset_manager 写路径是否活跃（127.0.0.1:5174 可达 = 可能并发写原版数值文件）。
 * @param {number} port
 * @param {string} host
 * @param {number} timeoutMs
 * @returns {Promise<{reachable:boolean, port:number, host:string}>}
 */
export function probeAssetManager(port = 5174, host = '127.0.0.1', timeoutMs = 800) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (reachable) => { if (!settled) { settled = true; resolve({ reachable, port, host }); } };
    try {
      const sock = net.connect({ host, port });
      const t = setTimeout(() => { try { sock.destroy(); } catch { /* noop */ } done(false); }, timeoutMs);
      sock.once('connect', () => { clearTimeout(t); try { sock.destroy(); } catch { /* noop */ } done(true); });
      sock.once('error', () => { clearTimeout(t); done(false); });
    } catch { done(false); }
  });
}

/**
 * 导入前安全体检（只读）。
 * @param {{projectPath:string, docPath:string, locksDir:string}} opts
 * @returns {Promise<{ownership:object, locks:object[], asset_manager:object, conflicts:object[]}>}
 */
export async function preflight({ projectPath, docPath, locksDir }) {
  const docText = fs.readFileSync(docPath, 'utf8');
  const managedRelPaths = deriveManagedRelPaths(projectPath);
  const ownership = buildOwnershipReport({ projectPath, docText, managedRelPaths });
  const locks = listLockFiles(locksDir);
  const asset_manager = await probeAssetManager();

  const conflicts = [];
  if (ownership.unregistered.length) {
    conflicts.push({
      type: 'unregistered',
      paths: ownership.unregistered.map((u) => u.path),
      suggestion: '存在未登记归属/格式指纹的文件，导入前请先在 docs/文件权威源归属.md 登记（补登建议见 docs/交接-P2-R到C.md）',
    });
  }
  if (ownership.fingerprint_mismatch.length) {
    conflicts.push({
      type: 'fingerprint_mismatch',
      paths: ownership.fingerprint_mismatch.map((m) => m.path),
      suggestion: '源文件格式指纹与登记不符，写回将整文件重排并触发整文件 drift 误报；请核对/补登格式指纹',
    });
  }
  if (locks.length) {
    conflicts.push({
      type: 'lock',
      paths: locks.map((l) => l.name),
      suggestion: '存在 .dev-board/locks 锁文件，可能有其他会话在写；请等待锁释放或确认无冲突后重试',
    });
  }
  if (asset_manager.reachable) {
    conflicts.push({
      type: 'dual_write',
      paths: ownership.dual_write.map((d) => d.path),
      suggestion: 'tools/asset_manager 写路径活跃（5174 可达），双写文件 base_stat.json 与原版数值文件存在并发写风险；请确认 asset_manager 未在写后再导入',
    });
  }
  return { ownership, locks, asset_manager, conflicts };
}
