// saves.js — 存档管理（C 层）：列表 / 详情 / 备份 / 恢复 / 导入导出 / 删除
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { withProject, resolveProject } from './_ctx.js';
import { getDb, logChange } from '../core/db.js';
import {
  saveDirOf, isSafeSaveName, isSafeBackupDirName, listSaves, readSaveJson, summarizeSave,
  backupSave, writeSaveAtomic, listSaveBackups, readSaveBackup,
} from '../core/saveFile.js';
import {
  acquireWriteLock, releaseWriteLock,
  idempotencyKeyOf, beginIdempotent, completeIdempotent, abortIdempotent, conflictPayload,
} from '../core/writeLock.js';

const r = express.Router();

function resolveSave(req, res, name) {
  if (!isSafeSaveName(name)) {
    res.status(400).json({ success: false, errors: [{ field: 'file', message: '非法存档名（只允许 char_*.sav）' }] });
    return null;
  }
  return name;
}

r.get('/', (req, res) => withProject(req, res, (project) => {
  const dir = saveDirOf(project.path);
  return { dir, saves: listSaves(dir) };
}));

// 备份列表（恢复用）—— 必须在 /:name 之前注册
r.get('/backups/:name', (req, res) => withProject(req, res, (project) => {
  const name = resolveSave(req, res, req.params.name);
  if (!name) return;
  const dir = saveDirOf(project.path);
  return { backups: listSaveBackups(project.path, dir, name) };
}));

// 详情：只读展示背包 / 装备 / 任务 / 成就 / 图鉴进度
r.get('/:name', (req, res) => withProject(req, res, (project) => {
  const name = resolveSave(req, res, req.params.name);
  if (!name) return;
  const dir = saveDirOf(project.path);
  const r2 = readSaveJson(path.join(dir, name));
  if (!r2.ok) return res.status(404).json({ success: false, errors: [{ field: 'file', message: r2.error }] });
  const json = r2.json;
  const inv = json.inventory || {};
  const equip = inv.equipment || {};
  const quests = json.quests || {};
  const collection = json.collection || {};
  return {
    file: name,
    summary: summarizeSave(json, name, r2.text.length),
    data: json,
    sections: {
      equipment: equip,
      inventory: Object.fromEntries(Object.entries(inv).filter(([k]) => k !== 'equipment')),
      quests,
      collection: {
        achievements: {
          unlocked: (collection.achievement_unlocked || []).length,
          claimed: (collection.achievement_claimed || []).length,
          progress: collection.achievement_progress || {},
        },
        codex: {
          unlocked: (collection.codex_unlocked || []).length,
          progress: collection.codex_progress || {},
        },
        cosmetics: collection.cosmetics || {},
      },
      souls: json.souls || null,
    },
  };
}));

// 备份当前档（写前自动 .bak + 台账备份目录）
r.post('/:name/backup', (req, res) => withProject(req, res, (project, db) => {
  const name = resolveSave(req, res, req.params.name);
  if (!name) return;
  const dir = saveDirOf(project.path);
  if (!fs.existsSync(path.join(dir, name))) {
    return res.status(404).json({ success: false, errors: [{ field: 'file', message: '存档不存在' }] });
  }
  const backupDir = backupSave(project.path, dir, name);
  logChange(db, project.id, 'save', name, 'backup', { backup: backupDir }, 'user');
  return { success: true, backup: backupDir };
}));

// 恢复：把某个台账备份写回存档（先备份当前档）
// AB-PLAN-87：同存档恢复进程内互斥（显式 409）+ 可选幂等键 + 写前快照；保留 K 的 isSafeBackupDirName() 白名单与既有 400/404 语义
r.post('/:name/restore', (req, res) => withProject(req, res, (project, db) => {
  const name = resolveSave(req, res, req.params.name);
  if (!name) return;
  const dir = saveDirOf(project.path);
  const { bak_dir: bakDir } = req.body || {};
  if (bakDir === undefined || bakDir === null || bakDir === '') return res.status(400).json({ success: false, errors: [{ field: 'bak_dir', message: '缺少备份目录' }] });
  if (!isSafeBackupDirName(bakDir)) {
    return res.status(400).json({ success: false, errors: [{ field: 'bak_dir', message: '非法备份目录：只允许 .asset-board/file_backups 下的 saves_* 目录名（禁止 ..、绝对路径、盘符、反斜杠与空字节）' }] });
  }

  const scope = `save:${name}`;
  let lock = null;
  try {
    lock = acquireWriteLock(project, scope, { owner: `POST /api/saves/${name}/restore`, ttlMs: 30000 });
  } catch (e) {
    if (e && e.status === 409) { res.status(409).json(conflictPayload(e)); return; }
    throw e;
  }
  let idem = null;
  let idemDone = false;
  try {
    const idemKey = idempotencyKeyOf(req);
    if (idemKey) {
      try { idem = beginIdempotent(project, scope, idemKey, { name, bak_dir: bakDir }); }
      catch (e) {
        if (e && e.status === 409) { res.status(409).json(conflictPayload(e)); return; }
        throw e;
      }
      if (idem.replay) return idem.result;
    }
    const text = readSaveBackup(project.path, dir, name, bakDir);
    if (text === null) return res.status(404).json({ success: false, errors: [{ field: 'bak_dir', message: '备份不存在' }] });
    let json;
    try { json = JSON.parse(text); } catch { return res.status(400).json({ success: false, errors: [{ field: 'bak_dir', message: '备份内容不是合法 JSON' }] }); }
    if (json.save_version === undefined) return res.status(400).json({ success: false, errors: [{ field: 'bak_dir', message: '备份缺少 save_version' }] });
    // 写前快照：备份当前档（同目录 .bak + 台账 saves_* 目录）；当前档存在但快照失败则中止，不覆盖
    const currentExists = fs.existsSync(path.join(dir, name));
    const snapshotDir = backupSave(project.path, dir, name);
    if (currentExists && !snapshotDir) {
      return res.status(500).json({ success: false, errors: [{ field: 'snapshot', message: '写前快照失败，已中止恢复（原存档未被覆盖）' }] });
    }
    writeSaveAtomic(dir, name, text);
    logChange(db, project.id, 'save', name, 'restore', { bak_dir: bakDir, pre_restore_backup: snapshotDir || null }, 'user');
    const out = { success: true, restored: name, bak_dir: bakDir };
    if (idem) { completeIdempotent(idem, out); idemDone = true; }
    return out;
  } finally {
    if (idem && !idemDone) abortIdempotent(idem);
    releaseWriteLock(lock);
  }
}));

// 导出：返回存档 JSON 文本（前端下载）—— 直接 send，不走 withProject 的 JSON 包装
r.get('/:name/export', (req, res) => {
  const { project, error } = resolveProject(req);
  if (!project) return res.status(400).json({ success: false, errors: [{ field: 'project', message: error }] });
  const name = resolveSave(req, res, req.params.name);
  if (!name) return;
  const dir = saveDirOf(project.path);
  const r2 = readSaveJson(path.join(dir, name));
  if (!r2.ok) return res.status(404).json({ success: false, errors: [{ field: 'file', message: r2.error }] });
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('content-disposition', `attachment; filename="${name}"`);
  res.send(r2.text);
});

// 导入：JSON 文本写回（校验 save_version；目标存在先备份）
r.post('/import', (req, res) => withProject(req, res, (project, db) => {
  const { file, content } = req.body || {};
  const name = resolveSave(req, res, file);
  if (!name) return;
  if (typeof content !== 'string') return res.status(400).json({ success: false, errors: [{ field: 'content', message: 'content 必须是 JSON 文本' }] });
  let json;
  try { json = JSON.parse(content); } catch { return res.status(400).json({ success: false, errors: [{ field: 'content', message: '不是合法 JSON' }] }); }
  if (json.save_version === undefined) return res.status(400).json({ success: false, errors: [{ field: 'content', message: '缺少 save_version' }] });
  const dir = saveDirOf(project.path);
  if (fs.existsSync(path.join(dir, name))) backupSave(project.path, dir, name);
  writeSaveAtomic(dir, name, content);
  logChange(db, project.id, 'save', name, 'import', { save_version: json.save_version }, 'user');
  return { success: true, imported: name, save_version: json.save_version };
}));

// 删除：二次确认在前端；后端先备份再删
r.delete('/:name', (req, res) => withProject(req, res, (project, db) => {
  const name = resolveSave(req, res, req.params.name);
  if (!name) return;
  const dir = saveDirOf(project.path);
  if (!fs.existsSync(path.join(dir, name))) return res.status(404).json({ success: false, errors: [{ field: 'file', message: '存档不存在' }] });
  const backupDir = backupSave(project.path, dir, name);
  fs.unlinkSync(path.join(dir, name));
  logChange(db, project.id, 'save', name, 'delete', { backup: backupDir }, 'user');
  return { success: true, deleted: name, backup: backupDir };
}));

export default r;
