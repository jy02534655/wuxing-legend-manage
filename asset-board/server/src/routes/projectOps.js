// routes/projectOps.js — AB-PLAN-97 / AB-REQ-101 / A203（会话 CC）：多项目克隆、跨项目资产比对与迁移工具
//
// 边界说明：本文件不自行挂载到 server/src/index.js（该文件由会话 C 独占），由 C 按
// docs/交接-P2-CC到C.md 的一行示例决定是否挂载与挂载路径。未挂载前端点上不存在，文档不得写成已生效。
//
// 端点契约（default export 为 express.Router）：
//   GET  {mount}/compare?from=<projId>&to=<projId>&category=<key|空=全部分类>
//        只读跨项目比对：主键对齐（asset.biz_key）+ data 字段级 old→new 差异；
//        只返回摘要（计数）与差异条目（变更字段的 old/new），不下发全量 data；有界截断。
//   GET  {mount}/status
//        只读注册库项目清单（id/name/path/asset_count），供比对与克隆的目标选择。
//   POST {mount}/clone
//        body { from:<projId>, name:<沙盒名>, categories:[...], config_keys?:[...] }
//        强制目标为「新建沙盒项目」（临时目录，注册进注册库）；源库只读；
//        只克隆选定分类的 asset 与选定（缺省=全部）config_item；写前对沙盒库做快照，可回滚。
//
// 红线：compare/status 对项目库一律只读（readOnly 连接，不创建目录/库/旁路文件）；clone 仅写新建沙盒项目库，
//       绝不写源项目库与真实游戏仓；不自行挂载 index.js。
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { regAll, regGet, regRun, getDb, newId, nowIso, projectDbPath, projectDir, logChange } from '../core/db.js';
import { snapshot } from '../core/backup.js';

const r = express.Router();

export const PROJECT_OPS_SCHEMA_VERSION = 1;
// 每个分类最多返回的差异条目数（有界，避免全量下发）；超出置 truncated=true
export const MAX_DIFF_ENTRIES_PER_CATEGORY = 200;
// 字段级差异里 old/new 值的展示截断（防止单个字段值过大撑爆响应）
export const MAX_VALUE_DISPLAY = 400;

// ─── 只读项目库打开（不创建、不 mkdir、不跑 DDL） ───
function openReadOnlyProjectDb(projectPath) {
  const abs = projectDbPath(projectPath);
  try {
    if (!projectPath || !fs.existsSync(abs)) {
      return { db: null, db_path: abs, reason: '项目库不存在（只读比对不创建）' };
    }
    const walPath = abs + '-wal';
    let hasActiveWal = false;
    try { hasActiveWal = fs.existsSync(walPath) && fs.statSync(walPath).size > 0; } catch { hasActiveWal = false; }
    if (!hasActiveWal) {
      const uri = pathToFileURL(abs).href + '?immutable=1&mode=ro';
      const db = new DatabaseSync(uri, { readOnly: true });
      return { db, db_path: abs, reason: null };
    }
    const db = new DatabaseSync(abs, { readOnly: true });
    return { db, db_path: abs, reason: null };
  } catch (e) {
    return { db: null, db_path: abs, reason: String((e && e.message) || e) };
  }
}

function resolveProjectRow(idOrName) {
  if (!idOrName) return null;
  const id = String(idOrName);
  // 先按 id 精确匹配，再按 name 匹配
  let row = regGet('SELECT * FROM project WHERE id = ?', [id]);
  if (!row) row = regGet('SELECT * FROM project WHERE name = ?', [id]);
  return row || null;
}

function displayValue(v) {
  if (v === undefined || v === null) return '';
  let s = typeof v === 'string' ? v : JSON.stringify(v);
  if (s === undefined) s = '';
  s = String(s);
  if (s.length > MAX_VALUE_DISPLAY) s = s.slice(0, MAX_VALUE_DISPLAY) + '…';
  return s;
}

// 两个 data 对象（已 JSON.parse）的字段级差异：added / removed / changed
function diffData(oldObj, newObj) {
  const out = [];
  const ok = oldObj && typeof oldObj === 'object' ? oldObj : {};
  const nk = newObj && typeof newObj === 'object' ? newObj : {};
  const keys = new Set([...Object.keys(ok), ...Object.keys(nk)]);
  for (const k of keys) {
    const inOld = Object.prototype.hasOwnProperty.call(ok, k);
    const inNew = Object.prototype.hasOwnProperty.call(nk, k);
    if (inOld && !inNew) out.push({ field: k, change: 'removed', old: displayValue(ok[k]), new: '' });
    else if (!inOld && inNew) out.push({ field: k, change: 'added', old: '', new: displayValue(nk[k]) });
    else if (JSON.stringify(ok[k]) !== JSON.stringify(nk[k])) {
      out.push({ field: k, change: 'changed', old: displayValue(ok[k]), new: displayValue(nk[k]) });
    }
  }
  out.sort((a, b) => String(a.field).localeCompare(String(b.field)));
  return out;
}

// 读取某项目某分类的 biz_key -> { name, data(对象), entry_hash }
function loadCategoryAssets(db, projectId, category) {
  const rows = db.prepare(
    'SELECT biz_key, name, data, entry_hash FROM asset WHERE project_id = ? AND category = ? ORDER BY biz_key',
  ).all(projectId, category);
  const map = new Map();
  for (const row of rows) {
    let dataObj = {};
    try { dataObj = JSON.parse(row.data || '{}'); } catch { dataObj = {}; }
    map.set(row.biz_key, { name: row.name || '', data: dataObj, entry_hash: row.entry_hash || '' });
  }
  return map;
}

function readAllCategories(db, projectId) {
  const rows = db.prepare('SELECT DISTINCT category FROM asset WHERE project_id = ? ORDER BY category').all(projectId);
  return rows.map((x) => x.category);
}

// 单分类比对
function compareCategory(fromDb, toDb, fromId, toId, category, cap) {
  const fromMap = loadCategoryAssets(fromDb, fromId, category);
  const toMap = loadCategoryAssets(toDb, toId, category);
  const fromKeys = new Set(fromMap.keys());
  const toKeys = new Set(toMap.keys());
  const onlyFrom = [...fromKeys].filter((k) => !toKeys.has(k)).sort();
  const onlyTo = [...toKeys].filter((k) => !fromKeys.has(k)).sort();
  const common = [...fromKeys].filter((k) => toKeys.has(k)).sort();

  const changed = [];
  let unchanged = 0;
  for (const key of common) {
    const a = fromMap.get(key);
    const b = toMap.get(key);
    const fields = diffData(a.data, b.data);
    if (fields.length) {
      changed.push({ biz_key: key, name: a.name || b.name || '', fields });
    } else {
      unchanged += 1;
    }
  }
  const truncated = changed.length > cap;
  const returnedChanged = truncated ? changed.slice(0, cap) : changed;
  return {
    category,
    from_count: fromMap.size,
    to_count: toMap.size,
    only_from: onlyFrom.map((k) => ({ biz_key: k, name: fromMap.get(k).name })),
    only_to: onlyTo.map((k) => ({ biz_key: k, name: toMap.get(k).name })),
    common_count: common.length,
    changed_count: changed.length,
    unchanged_count: unchanged,
    changed: returnedChanged,
    truncated,
    return_limit: cap,
  };
}

// GET /compare
r.get('/compare', (req, res) => {
  try {
    const fromId = String(req.query.from || '');
    const toId = String(req.query.to || '');
    const category = req.query.category ? String(req.query.category) : '';
    if (!fromId || !toId) {
      return res.status(400).json({ success: false, errors: [{ field: 'from/to', message: 'from 与 to（项目 id 或 name）必填' }] });
    }
    if (fromId === toId) {
      return res.status(400).json({ success: false, errors: [{ field: 'from/to', message: 'from 与 to 不能相同' }] });
    }
    const fromRow = resolveProjectRow(fromId);
    const toRow = resolveProjectRow(toId);
    if (!fromRow) return res.status(404).json({ success: false, errors: [{ field: 'from', message: `项目不存在：${fromId}` }] });
    if (!toRow) return res.status(404).json({ success: false, errors: [{ field: 'to', message: `项目不存在：${toId}` }] });

    const fromOpened = openReadOnlyProjectDb(fromRow.path);
    const toOpened = openReadOnlyProjectDb(toRow.path);
    if (!fromOpened.db) return res.status(503).json({ success: false, errors: [{ field: 'from', message: fromOpened.reason }] });
    if (!toOpened.db) return res.status(503).json({ success: false, errors: [{ field: 'to', message: toOpened.reason }] });

    try {
      const categories = category ? [category] : readAllCategories(fromOpened.db, fromRow.id).concat(readAllCategories(toOpened.db, toRow.id));
      const uniqueCats = [...new Set(categories)].sort();
      const results = [];
      for (const cat of uniqueCats) {
        results.push(compareCategory(fromOpened.db, toOpened.db, fromRow.id, toRow.id, cat, MAX_DIFF_ENTRIES_PER_CATEGORY));
      }
      const summary = {
        categories_compared: results.length,
        only_from_total: results.reduce((n, c) => n + c.only_from.length, 0),
        only_to_total: results.reduce((n, c) => n + c.only_to.length, 0),
        changed_total: results.reduce((n, c) => n + c.changed_count, 0),
        unchanged_total: results.reduce((n, c) => n + c.unchanged_count, 0),
        truncated_any: results.some((c) => c.truncated),
      };
      return res.json({
        success: true,
        data: {
          schema_version: PROJECT_OPS_SCHEMA_VERSION,
          from: { id: fromRow.id, name: fromRow.name },
          to: { id: toRow.id, name: toRow.name },
          category_filter: category || null,
          categories: results,
          summary,
        },
      });
    } finally {
      try { fromOpened.db.close(); } catch { /* noop */ }
      try { toOpened.db.close(); } catch { /* noop */ }
    }
  } catch (e) {
    return res.status(500).json({ success: false, errors: [{ field: '', message: String((e && e.message) || e) }] });
  }
});

// GET /status
r.get('/status', (req, res) => {
  try {
    const list = regAll('SELECT * FROM project ORDER BY created_at').map((p) => {
      let assets = 0;
      let categories = 0;
      const opened = openReadOnlyProjectDb(p.path);
      if (opened.db) {
        try {
          assets = opened.db.prepare('SELECT COUNT(*) c FROM asset WHERE project_id = ?').get(p.id).c;
          categories = opened.db.prepare('SELECT COUNT(DISTINCT category) c FROM asset WHERE project_id = ?').get(p.id).c;
        } catch { /* noop */ }
        try { opened.db.close(); } catch { /* noop */ }
      }
      return { id: p.id, name: p.name, path: p.path, asset_count: assets, category_count: categories, db_ok: !!opened.db };
    });
    return res.json({ success: true, data: { schema_version: PROJECT_OPS_SCHEMA_VERSION, projects: list } });
  } catch (e) {
    return res.status(500).json({ success: false, errors: [{ field: '', message: String((e && e.message) || e) }] });
  }
});

// ─── 克隆：强制新建沙盒项目，源只读，写前快照 ───
const ASSET_COLUMNS = [
  'id', 'project_id', 'category', 'biz_key', 'name', 'subtype', 'status', 'data',
  'search_text', 'search_blob', 'source_path', 'source_hash', 'entry_hash', 'source_kind',
  'created_at', 'updated_at', 'client_request_id',
];
const CONFIG_ITEM_COLUMNS = [
  'id', 'project_id', 'key', 'group_key', 'value', 'status', 'version',
  'source_hash', 'updated_at', 'updated_by', 'client_request_id',
];

function copyAssets(fromDb, toDb, fromId, toId, categories) {
  const catList = [...new Set((categories || []).map(String))].filter(Boolean);
  if (!catList.length) return { copied: 0, categories: [] };
  const placeholders = catList.map(() => '?').join(',');
  const rows = fromDb.prepare(
    `SELECT ${ASSET_COLUMNS.join(',')} FROM asset WHERE project_id = ? AND category IN (${placeholders}) ORDER BY category, biz_key`,
  ).all(fromId, ...catList);
  const ins = toDb.prepare(
    `INSERT OR IGNORE INTO asset (${ASSET_COLUMNS.join(',')}) VALUES (${ASSET_COLUMNS.map(() => '?').join(',')})`,
  );
  let copied = 0;
  for (const row of rows) {
    const vals = ASSET_COLUMNS.map((c) => (c === 'project_id' ? toId : row[c]));
    try { ins.run(...vals); copied += 1; } catch { /* 跳过坏行 */ }
  }
  return { copied, categories: catList };
}

function copyConfigs(fromDb, toDb, fromId, toId, configKeys) {
  let keys = (configKeys || []).map(String).filter(Boolean);
  if (!keys.length) {
    keys = fromDb.prepare('SELECT key FROM config_item WHERE project_id = ? ORDER BY key').all(fromId).map((x) => x.key);
  }
  if (!keys.length) return { copied: 0, keys: [] };
  const placeholders = keys.map(() => '?').join(',');
  const rows = fromDb.prepare(
    `SELECT ${CONFIG_ITEM_COLUMNS.join(',')} FROM config_item WHERE project_id = ? AND key IN (${placeholders}) ORDER BY key`,
  ).all(fromId, ...keys);
  const ins = toDb.prepare(
    `INSERT OR IGNORE INTO config_item (${CONFIG_ITEM_COLUMNS.join(',')}) VALUES (${CONFIG_ITEM_COLUMNS.map(() => '?').join(',')})`,
  );
  let copied = 0;
  for (const row of rows) {
    const vals = CONFIG_ITEM_COLUMNS.map((c) => (c === 'project_id' ? toId : row[c]));
    try { ins.run(...vals); copied += 1; } catch { /* 跳过坏行 */ }
  }
  return { copied, keys };
}

// POST /clone
r.post('/clone', (req, res) => {
  try {
    const body = req.body || {};
    const fromId = String(body.from || '');
    const name = String(body.name || '').trim();
    const categories = Array.isArray(body.categories) ? body.categories.map(String).filter(Boolean) : [];
    const configKeys = Array.isArray(body.config_keys) ? body.config_keys.map(String).filter(Boolean) : [];
    if (!fromId) return res.status(400).json({ success: false, errors: [{ field: 'from', message: 'from（源项目 id 或 name）必填' }] });
    if (!name) return res.status(400).json({ success: false, errors: [{ field: 'name', message: '沙盒项目 name 必填' }] });
    if (!categories.length) return res.status(400).json({ success: false, errors: [{ field: 'categories', message: '至少选择一个分类才能克隆' }] });

    const fromRow = resolveProjectRow(fromId);
    if (!fromRow) return res.status(404).json({ success: false, errors: [{ field: 'from', message: `项目不存在：${fromId}` }] });

    // 源库只读打开（绝不写源）
    const fromOpened = openReadOnlyProjectDb(fromRow.path);
    if (!fromOpened.db) return res.status(503).json({ success: false, errors: [{ field: 'from', message: fromOpened.reason }] });

    // 强制新建沙盒项目（临时目录，注册进注册库）
    const sandboxPath = path.join(os.tmpdir(), `assetboard-sandbox-${Date.now()}-${newId('').slice(0, 8)}`);
    fs.mkdirSync(sandboxPath, { recursive: true });
    const sandboxId = newId('proj_');
    regRun('INSERT INTO project (id,name,path,created_at,client_request_id) VALUES (?,?,?,?,?)',
      [sandboxId, name, sandboxPath, nowIso(), body.client_request_id || null]);
    const sandboxRow = { id: sandboxId, name, path: sandboxPath };

    try {
      const toDb = getDb(sandboxRow); // 新建沙盒库（mkdir + schema）
      // 写前快照（沙盒库此刻为空，快照提供回滚路径）
      const snap = snapshot(sandboxRow, toDb, 'pre-clone');
      const assets = copyAssets(fromOpened.db, toDb, fromRow.id, sandboxId, categories);
      const configs = copyConfigs(fromOpened.db, toDb, fromRow.id, sandboxId, configKeys);
      logChange(toDb, sandboxId, 'clone', 'all', 'clone', { from: fromRow.id, assets: assets.copied, configs: configs.copied }, 'project-ops');
      return res.json({
        success: true,
        data: {
          schema_version: PROJECT_OPS_SCHEMA_VERSION,
          sandbox: { id: sandboxId, name, path: sandboxPath },
          source: { id: fromRow.id, name: fromRow.name },
          snapshot: { name: snap.name, path: snap.path, size: snap.size, reason: snap.reason },
          assets: assets,
          configs: configs,
        },
      });
    } finally {
      try { fromOpened.db.close(); } catch { /* noop */ }
    }
  } catch (e) {
    return res.status(500).json({ success: false, errors: [{ field: '', message: String((e && e.message) || e) }] });
  }
});

export default r;
