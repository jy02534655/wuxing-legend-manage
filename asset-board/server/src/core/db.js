// db.js — 数据访问层：注册库（项目登记）+ 每项目独立本地数据库
//
// 存储约定（本地优先，数据不进 git）：
//   - 注册库：<asset-board>/server/data/registry.db（可用 ASSETBOARD_DATA_DIR 覆盖，供测试隔离）
//             仅存 project 表（项目名 / 项目路径）+ nav_config
//   - 项目库：<项目目录>/.asset-board/asset-board.db     每个项目独立一个 SQLite
//   - 附件/快照/缩略图：<项目目录>/.asset-board/{uploads,backups,file_backups,thumbs,locks}/
//
// 表结构严格按《素材管理系统设计文档》§4.1。
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { ensureSearchBlob } from './searchIndex.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = process.env.ASSETBOARD_DATA_DIR
  ? path.resolve(process.env.ASSETBOARD_DATA_DIR)
  : path.resolve(__dirname, '../../data');
fs.mkdirSync(DATA_DIR, { recursive: true });

export const PROJECT_DIR_NAME = '.asset-board';
export const REGISTRY_PATH = path.join(DATA_DIR, 'registry.db');
export const registry = new DatabaseSync(REGISTRY_PATH);
registry.exec(`
CREATE TABLE IF NOT EXISTS project (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  path       TEXT NOT NULL,
  created_at TEXT NOT NULL,
  client_request_id TEXT
);
CREATE TABLE IF NOT EXISTS nav_config (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`);

export function regAll(sql, params = []) { return registry.prepare(sql).all(...params); }
export function regGet(sql, params = []) { return registry.prepare(sql).get(...params); }
export function regRun(sql, params = []) { return registry.prepare(sql).run(...params); }

// ─── 项目库表结构（§4.1） ───
export const PROJECT_SCHEMA = `
CREATE TABLE IF NOT EXISTS category_def (
  key          TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  group_name   TEXT NOT NULL DEFAULT '',
  id_prefix    TEXT NOT NULL DEFAULT '',
  key_field    TEXT NOT NULL DEFAULT 'id',
  schema_json  TEXT NOT NULL DEFAULT '[]',
  list_columns TEXT NOT NULL DEFAULT '[]',
  editor       TEXT NOT NULL DEFAULT 'generic',
  source_glob  TEXT NOT NULL DEFAULT '',
  default_source_kind TEXT NOT NULL DEFAULT 'live',
  sort         INTEGER NOT NULL DEFAULT 0,
  enabled      INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS asset (
  id            TEXT PRIMARY KEY,
  project_id    TEXT NOT NULL,
  category      TEXT NOT NULL,
  biz_key       TEXT NOT NULL,
  name          TEXT NOT NULL DEFAULT '',
  subtype       TEXT NOT NULL DEFAULT '',
  status        TEXT NOT NULL DEFAULT 'draft',
  data          TEXT NOT NULL DEFAULT '{}',
  search_text   TEXT NOT NULL DEFAULT '',
  -- AB-PLAN-79 / AB-058：紧凑搜索文本（由 core/searchIndex.js 生成与维护）
  search_blob   TEXT NOT NULL DEFAULT '',
  source_path   TEXT NOT NULL DEFAULT '',
  source_hash   TEXT NOT NULL DEFAULT '',
  entry_hash    TEXT NOT NULL DEFAULT '',
  source_kind   TEXT NOT NULL DEFAULT 'live',
  created_at    TEXT NOT NULL,
  updated_at    TEXT,
  client_request_id TEXT,
  UNIQUE(project_id, category, biz_key)
);
CREATE INDEX IF NOT EXISTS idx_asset_cat    ON asset(project_id, category, subtype);
CREATE INDEX IF NOT EXISTS idx_asset_status ON asset(project_id, category, status);
-- AB-PLAN-73 / AB-061：性能基线报告 §4.3 的 5 条幂等索引（老库 getDb 时自动补齐；新库随建表创建）
-- 分类分页 ORDER BY category,name,biz_key 免 TEMP B-TREE（AB-061）
CREATE INDEX IF NOT EXISTS idx_asset_order ON asset(project_id, category, name, biz_key);
-- 待发布草稿计数/最大 updated_at 覆盖索引（/api/publish/pending-count）
CREATE INDEX IF NOT EXISTS idx_asset_pending ON asset(project_id, status, updated_at);
-- assets?filter[item_type]=… 等值过滤走覆盖表达式索引（避免全项目回表解析 JSON）
CREATE INDEX IF NOT EXISTS idx_asset_itemtype ON asset(project_id, category, json_extract(data, '$.item_type'));

CREATE TABLE IF NOT EXISTS asset_relation (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL,
  from_id     TEXT NOT NULL,
  to_id       TEXT NOT NULL,
  relation    TEXT NOT NULL,
  meta        TEXT NOT NULL DEFAULT '{}',
  created_at  TEXT NOT NULL,
  updated_at  TEXT,
  UNIQUE(project_id, from_id, to_id, relation)
);
-- AB-PLAN-73：引用/影响按 to_id 反查走 (project_id, to_id) 复合索引
CREATE INDEX IF NOT EXISTS idx_relation_proj_to ON asset_relation(project_id, to_id);

CREATE TABLE IF NOT EXISTS prob_table (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL,
  table_key   TEXT NOT NULL,
  kind        TEXT NOT NULL DEFAULT 'drop',
  name        TEXT NOT NULL DEFAULT '',
  roll_count  INTEGER NOT NULL DEFAULT 1,
  chance      REAL,
  defaults    TEXT NOT NULL DEFAULT '{}',
  meta        TEXT NOT NULL DEFAULT '{}',
  source_path TEXT NOT NULL DEFAULT '',
  source_hash TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  updated_at  TEXT,
  client_request_id TEXT,
  UNIQUE(project_id, table_key)
);

CREATE TABLE IF NOT EXISTS prob_entry (
  id              TEXT PRIMARY KEY,
  project_id      TEXT NOT NULL,
  table_id        TEXT NOT NULL,
  target_category TEXT NOT NULL,
  target_key      TEXT NOT NULL,
  weight          REAL NOT NULL DEFAULT 1,
  min_qty         INTEGER NOT NULL DEFAULT 1,
  max_qty         INTEGER NOT NULL DEFAULT 1,
  cond            TEXT NOT NULL DEFAULT '{}',
  sort            INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT NOT NULL,
  updated_at      TEXT
);
CREATE INDEX IF NOT EXISTS idx_prob_entry_table  ON prob_entry(table_id);
CREATE INDEX IF NOT EXISTS idx_prob_entry_target ON prob_entry(project_id, target_category, target_key);

CREATE TABLE IF NOT EXISTS config_def (
  key          TEXT PRIMARY KEY,
  group_key    TEXT NOT NULL DEFAULT '',
  label        TEXT NOT NULL DEFAULT '',
  value_type   TEXT NOT NULL DEFAULT 'json',
  schema_json  TEXT NOT NULL DEFAULT '{}',
  default_value TEXT,
  description  TEXT NOT NULL DEFAULT '',
  source_path  TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS config_item (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL,
  key         TEXT NOT NULL,
  group_key   TEXT NOT NULL DEFAULT '',
  value       TEXT NOT NULL DEFAULT 'null',
  status      TEXT NOT NULL DEFAULT 'draft',
  version     INTEGER NOT NULL DEFAULT 1,
  source_hash TEXT NOT NULL DEFAULT '',
  updated_at  TEXT,
  updated_by  TEXT NOT NULL DEFAULT '',
  client_request_id TEXT,
  UNIQUE(project_id, key)
);

CREATE TABLE IF NOT EXISTS config_history (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL,
  key         TEXT NOT NULL,
  version     INTEGER NOT NULL,
  value       TEXT NOT NULL,
  note        TEXT NOT NULL DEFAULT '',
  operator    TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS change_log (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL,
  entity      TEXT NOT NULL,
  entity_id   TEXT NOT NULL,
  action      TEXT NOT NULL,
  changes     TEXT NOT NULL DEFAULT '{}',
  operator    TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS media (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL,
  asset_id    TEXT,
  kind        TEXT NOT NULL DEFAULT 'icon',
  path        TEXT NOT NULL,
  size        INTEGER NOT NULL DEFAULT 0,
  sha256      TEXT NOT NULL DEFAULT '',
  meta        TEXT NOT NULL DEFAULT '{}',
  created_at  TEXT NOT NULL
);
-- AB-PLAN-73：/api/media 列表 WHERE project_id ORDER BY kind,path 免全表 SCAN/TEMP B-TREE
CREATE INDEX IF NOT EXISTS idx_media_proj_kind_path ON media(project_id, kind, path);

CREATE TABLE IF NOT EXISTS publish_job (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL,
  type        TEXT NOT NULL DEFAULT 'import',
  scope       TEXT NOT NULL DEFAULT '{}',
  status      TEXT NOT NULL DEFAULT 'pending',
  stats       TEXT NOT NULL DEFAULT '{}',
  error       TEXT NOT NULL DEFAULT '',
  verify_status TEXT NOT NULL DEFAULT 'pending',
  verify_report TEXT NOT NULL DEFAULT '',
  verify_cmd  TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  finished_at TEXT
);

CREATE TABLE IF NOT EXISTS sync_state (
  project_id TEXT PRIMARY KEY,
  provider   TEXT NOT NULL DEFAULT '',
  config     TEXT NOT NULL DEFAULT '{}',
  last_sync_at TEXT
);
CREATE TABLE IF NOT EXISTS sync_log (
  id         TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  action     TEXT NOT NULL,
  detail     TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sync_merge_conflict (
  id         TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  table_name TEXT NOT NULL,
  row_id     TEXT NOT NULL,
  local_row  TEXT NOT NULL DEFAULT '{}',
  remote_row TEXT NOT NULL DEFAULT '{}',
  resolution TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
`;

const dbCache = new Map(); // projectId -> { db, dir, path }

export function projectDbPath(projectPath) {
  return path.join(projectPath, PROJECT_DIR_NAME, 'asset-board.db');
}

export function ensureProjectDirs(projectPath) {
  const base = path.join(projectPath, PROJECT_DIR_NAME);
  for (const d of ['', 'uploads', 'backups', 'file_backups', 'thumbs', 'locks']) {
    fs.mkdirSync(path.join(base, d), { recursive: true });
  }
  return base;
}

export function getDb(project) {
  if (dbCache.has(project.id)) return dbCache.get(project.id).db;
  ensureProjectDirs(project.path);
  const db = new DatabaseSync(projectDbPath(project.path));
  db.exec('PRAGMA journal_mode = WAL;');
  // AB-PLAN-79 / AB-058：mmap + 页缓存让 compact search_blob 的 LIKE 扫描脱离分页拷贝（实测 ~5x）
  try { db.exec('PRAGMA cache_size = -16384'); } catch { /* noop */ }
  try { db.exec('PRAGMA mmap_size = 268435456'); } catch { /* noop */ }
  db.exec(PROJECT_SCHEMA);
  // 老库补 asset.entry_hash 列（条目级哈希：漂移判定下沉到条目粒度，见 sourceIndex.js）
  try {
    const cols = db.prepare('PRAGMA table_info(asset)').all().map((c) => c.name);
    if (!cols.includes('entry_hash')) db.exec("ALTER TABLE asset ADD COLUMN entry_hash TEXT NOT NULL DEFAULT ''");
  } catch { /* noop */ }
  // AB-PLAN-79 / AB-058：search_blob 列幂等迁移（老库补列+回填）、维护触发器与覆盖索引
  ensureSearchBlob(db);
  dbCache.set(project.id, { db, path: projectDbPath(project.path) });
  return db;
}

export function closeDb(projectId) {
  const c = dbCache.get(projectId);
  if (c) { try { c.db.close(); } catch { /* noop */ } dbCache.delete(projectId); }
}

export function projectDir(project) {
  return path.join(project.path, PROJECT_DIR_NAME);
}

export const nowIso = () => new Date().toISOString();
export const newId = (prefix = '') => `${prefix}${crypto.randomUUID()}`;

export function sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

export function hashFile(file) {
  try { return sha256(fs.readFileSync(file, 'utf8')); } catch { return ''; }
}

export function logChange(db, projectId, entity, entityId, action, changes = {}, operator = 'system') {
  db.prepare(`INSERT INTO change_log (id, project_id, entity, entity_id, action, changes, operator, created_at)
              VALUES (?,?,?,?,?,?,?,?)`)
    .run(newId('chg_'), projectId, entity, entityId, action, JSON.stringify(changes), operator, nowIso());
}
