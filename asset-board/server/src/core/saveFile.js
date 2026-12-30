// saveFile.js — 游戏存档（user://saves/char_*.sav）只读浏览 + 写前备份 + 原子写回（C）
//
// 存档位置：Godot user:// → Windows %APPDATA%/Godot/app_userdata/LegendSolo/saves/
// 写操作（恢复 / 导入 / 删除）一律：先备份（.bak + 台账备份目录）→ 临时文件 + rename 原子替换。
import fs from 'node:fs';
import path from 'node:path';
import { nowIso } from './db.js';

/** 存档目录：环境变量优先（测试隔离），否则 Godot user:// 映射 */
export function saveDirOf(projectPath) {
  if (process.env.ASSETBOARD_SAVE_DIR) return process.env.ASSETBOARD_SAVE_DIR;
  const appData = process.env.APPDATA || process.env.XDG_CONFIG_HOME || process.env.HOME;
  return path.join(appData || '.', 'Godot', 'app_userdata', 'LegendSolo', 'saves');
}

const SAFE_SAVE = /^char_[A-Za-z0-9_-]+\.sav$/; // 只允许角色档文件名，防路径穿越
const SAFE_BACKUP_DIR = /^saves_[A-Za-z0-9._-]+$/; // 只允许 file_backups 下的 saves_* 目录名

export function isSafeSaveName(name) {
  return typeof name === 'string' && SAFE_SAVE.test(name);
}

/** AB-034：备份目录名白名单（禁 .. / 绝对路径 / 盘符 / 反斜杠 / 空字节） */
export function isSafeBackupDirName(bakDir) {
  if (typeof bakDir !== 'string') return false;
  if (!bakDir || bakDir.length > 200) return false;
  if (bakDir.includes('\0') || bakDir.includes('/') || bakDir.includes('\\') || bakDir.includes(':')) return false;
  if (bakDir.includes('..')) return false;
  return SAFE_BACKUP_DIR.test(bakDir);
}

/** 读 JSON 存档；解析失败返回 { error } 不抛 */
export function readSaveJson(absPath) {
  try {
    const text = fs.readFileSync(absPath, 'utf8');
    return { ok: true, json: JSON.parse(text), text };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

/** 列表摘要：名 / 等级 / 职业 / 金币 / 地图 / 存档时间 / 版本 / 大小 */
export function summarizeSave(json, file, size) {
  const solo = json && typeof json.solo === 'object' ? json.solo : {};
  const player = json && typeof json.player === 'object' ? json.player : {};
  const updated = Number(json && json.updated_at);
  return {
    file,
    char_id: json ? json.char_id || file.replace(/^char_/, '').replace(/\.sav$/, '') : '',
    name: solo.player_name || (json && json.player_name) || file,
    level: solo.level ?? player.level ?? null,
    char_class: solo.char_class || null,
    gender: solo.gender || null,
    gold: solo.gold ?? null,
    map_id: json ? json.map_id || solo.location || null : null,
    world_day: json ? json.world_day ?? null : null,
    save_version: json ? json.save_version ?? null : null,
    updated_at: Number.isFinite(updated) ? new Date(updated * 1000).toISOString() : (json && json.updated_at) || null,
    size,
  };
}

/** 列出全部角色档（跳过 .bak 与非 char_* 文件） */
export function listSaves(dir) {
  const out = [];
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return out; }
  for (const name of names) {
    if (!name.startsWith('char_') || !name.endsWith('.sav') || name.endsWith('.bak')) continue;
    const abs = path.join(dir, name);
    try {
      const st = fs.statSync(abs);
      if (!st.isFile()) continue;
      const r = readSaveJson(abs);
      if (!r.ok) { out.push({ file: name, error: r.error, size: st.size }); continue; }
      out.push(summarizeSave(r.json, name, st.size));
    } catch { /* skip */ }
  }
  out.sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
  return out;
}

/** 写前备份：存档目录 .bak（游戏约定）+ 台账备份目录（留痕） */
export function backupSave(projectPath, dir, name) {
  const src = path.join(dir, name);
  if (!fs.existsSync(src)) return null;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  // 1) 游戏约定：同目录 .bak
  try { fs.copyFileSync(src, path.join(dir, name + '.bak')); } catch { /* noop */ }
  // 2) 台账备份目录：时间戳留痕
  const bakRoot = path.join(projectPath, '.asset-board', 'file_backups', `saves_${stamp}`);
  try {
    fs.mkdirSync(bakRoot, { recursive: true });
    fs.copyFileSync(src, path.join(bakRoot, name));
    return path.relative(projectPath, bakRoot).replace(/\\/g, '/');
  } catch { return null; }
}

/** 原子写回（恢复 / 导入共用）：临时文件 + rename */
export function writeSaveAtomic(dir, name, text) {
  const abs = path.join(dir, name);
  const tmp = `${abs}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, text, 'utf8');
  try {
    fs.renameSync(tmp, abs);
    return true;
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* noop */ }
    throw e;
  }
}

/** 列出台账备份目录里的存档备份 */
export function listSaveBackups(projectPath, dir, name) {
  const root = path.join(projectPath, '.asset-board', 'file_backups');
  const out = [];
  try {
    for (const d of fs.readdirSync(root)) {
      if (!d.startsWith('saves_')) continue;
      const abs = path.join(root, d, name);
      if (fs.existsSync(abs)) {
        const st = fs.statSync(abs);
        out.push({ dir: d, file: name, size: st.size, mtime: st.mtime.toISOString() });
      }
    }
  } catch { /* noop */ }
  out.sort((a, b) => String(b.mtime).localeCompare(String(a.mtime)));
  return out;
}

/** 读取某个存档备份的内容（AB-034：白名单 + path.resolve 根目录边界 + realpath 防符号链接绕过） */
export function readSaveBackup(projectPath, dir, name, bakDir) {
  if (!isSafeSaveName(name)) return null;
  if (!isSafeBackupDirName(bakDir)) return null;
  const root = path.resolve(projectPath, '.asset-board', 'file_backups');
  const abs = path.resolve(root, bakDir, name);
  if (abs !== root && !abs.startsWith(root + path.sep)) return null;
  try {
    if (!fs.existsSync(root) || !fs.existsSync(abs)) return null;
    const realRoot = fs.realpathSync(root);
    const realAbs = fs.realpathSync(abs);
    if (realAbs !== realRoot && !realAbs.startsWith(realRoot + path.sep)) return null;
    if (!fs.statSync(realAbs).isFile()) return null;
    return fs.readFileSync(realAbs, 'utf8');
  } catch { return null; }
}
