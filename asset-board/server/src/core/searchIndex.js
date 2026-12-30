// searchIndex.js — AB-PLAN-79 / AB-058：紧凑 search_blob 生成、幂等迁移与重索引
// search_blob 只收纳可搜索字段的叶子值（name / biz_key / search_text / data 递归值，去键名与 JSON 结构），
// 体积约为 data 的 15%，配合 (project_id, search_blob) 索引让 /api/search 的 LIKE 扫描脱离 data 大字段。
// 维护：asset 表上的 AI/AU 触发器在每次 INSERT / UPDATE(data,name,biz_key,search_text) 时重算，
// 覆盖导入、保存草稿、批量编辑、关系重写、发布回滚与备份恢复；GET 启动时 ensureSearchBlob 补齐老库。
const BLOB_COLUMN = 'search_blob';
const BLOB_INDEX = 'idx_asset_search_blob';
const TRIGGER_INSERT = 'trg_asset_search_blob_ai';
const TRIGGER_UPDATE = 'trg_asset_search_blob_au';

function addToken(parts, seen, value) {
  if (typeof value !== 'string' || value === '' || seen.has(value)) return;
  seen.add(value);
  parts.push(value);
}

function flattenValues(value, parts, seen) {
  if (value === null || value === undefined) return;
  if (typeof value === 'string') { addToken(parts, seen, value); return; }
  if (typeof value === 'number') { addToken(parts, seen, String(value)); return; }
  if (typeof value === 'boolean') { addToken(parts, seen, value ? 'true' : 'false'); return; }
  if (Array.isArray(value)) {
    for (const item of value) flattenValues(item, parts, seen);
    return;
  }
  if (typeof value === 'object') {
    for (const item of Object.values(value)) flattenValues(item, parts, seen);
  }
}

export function parseAssetData(data) {
  if (data && typeof data === 'object') return data;
  if (typeof data !== 'string' || !data) return {};
  try {
    const parsed = JSON.parse(data);
    return parsed === null || parsed === undefined ? {} : parsed;
  } catch {
    return {};
  }
}

export function buildSearchBlob(input = {}) {
  const seen = new Set();
  const parts = [];
  addToken(parts, seen, typeof input.name === 'string' ? input.name : '');
  addToken(parts, seen, typeof input.biz_key === 'string' ? input.biz_key : '');
  addToken(parts, seen, typeof input.search_text === 'string' ? input.search_text : '');
  let data = input.data;
  if (typeof data === 'string') {
    if (!data) data = {};
    else {
      try {
        data = JSON.parse(data);
      } catch {
        data = null;
      }
    }
  }
  if (data !== null && data !== undefined) flattenValues(data, parts, seen);
  return parts.join('\n');
}

export function searchBlobOfRow(row) {
  return buildSearchBlob(row || {});
}

// 与 buildSearchBlob 同口径的纯 SQL 表达式（触发器用；不依赖外部函数，任意只读/测试连接均可触发）
function newRowBlobSql(prefix = 'NEW.') {
  const leaf = `CASE j.type WHEN 'true' THEN 'true' WHEN 'false' THEN 'false' ELSE CAST(j.value AS TEXT) END`;
  return `COALESCE((
    SELECT group_concat(v, char(10)) FROM (
      SELECT DISTINCT v FROM (
        SELECT ${prefix}name AS v WHERE ${prefix}name IS NOT NULL AND ${prefix}name <> ''
        UNION ALL SELECT ${prefix}biz_key WHERE ${prefix}biz_key IS NOT NULL AND ${prefix}biz_key <> ''
        UNION ALL SELECT ${prefix}search_text WHERE ${prefix}search_text IS NOT NULL AND ${prefix}search_text <> ''
        UNION ALL SELECT ${leaf}
          FROM json_tree(CASE WHEN json_valid(${prefix}data) THEN ${prefix}data ELSE '{}' END) j
          WHERE j.type IN ('text', 'integer', 'real', 'true', 'false')
            AND j.value IS NOT NULL
            AND ${leaf} <> ''
      )
    )
  ), '')`;
}

export function searchTriggerSql() {
  const expr = newRowBlobSql('NEW.');
  return [
    `DROP TRIGGER IF EXISTS ${TRIGGER_INSERT};`,
    `DROP TRIGGER IF EXISTS ${TRIGGER_UPDATE};`,
    `CREATE TRIGGER ${TRIGGER_INSERT} AFTER INSERT ON asset BEGIN
       UPDATE asset SET ${BLOB_COLUMN} = ${expr} WHERE id = NEW.id;
     END;`,
    `CREATE TRIGGER ${TRIGGER_UPDATE} AFTER UPDATE OF data, name, biz_key, search_text ON asset BEGIN
       UPDATE asset SET ${BLOB_COLUMN} = ${expr} WHERE id = NEW.id;
     END;`,
  ].join('\n');
}

function runInTransaction(db, fn) {
  let began = false;
  try { db.exec('BEGIN'); began = true; } catch { began = false; }
  try {
    const out = fn();
    if (began) db.exec('COMMIT');
    return out;
  } catch (e) {
    if (began) { try { db.exec('ROLLBACK'); } catch { /* noop */ } }
    throw e;
  }
}

export function ensureSearchBlob(db) {
  const started = performance.now();
  const cols = db.prepare('PRAGMA table_info(asset)').all().map((c) => c.name);
  let addedColumn = false;
  if (!cols.includes(BLOB_COLUMN)) {
    db.exec(`ALTER TABLE asset ADD COLUMN ${BLOB_COLUMN} TEXT NOT NULL DEFAULT ''`);
    addedColumn = true;
  }
  db.exec(searchTriggerSql());
  const emptyRows = db.prepare(`SELECT id, name, biz_key, search_text, data FROM asset WHERE ${BLOB_COLUMN} = ''`).all();
  let backfilled = 0;
  if (emptyRows.length) {
    const update = db.prepare(`UPDATE asset SET ${BLOB_COLUMN} = ? WHERE id = ?`);
    runInTransaction(db, () => {
      for (const row of emptyRows) {
        update.run(searchBlobOfRow(row), row.id);
        backfilled++;
      }
    });
  }
  db.exec(`CREATE INDEX IF NOT EXISTS ${BLOB_INDEX} ON asset(project_id, ${BLOB_COLUMN})`);
  return {
    addedColumn,
    backfilled,
    index: BLOB_INDEX,
    triggers: [TRIGGER_INSERT, TRIGGER_UPDATE],
    ms: Math.round((performance.now() - started) * 10) / 10,
  };
}

export function rebuildSearchBlobs(db, projectId = '') {
  const started = performance.now();
  const rows = projectId
    ? db.prepare('SELECT id, name, biz_key, search_text, data, search_blob FROM asset WHERE project_id = ?').all(projectId)
    : db.prepare('SELECT id, name, biz_key, search_text, data, search_blob FROM asset').all();
  const update = db.prepare(`UPDATE asset SET ${BLOB_COLUMN} = ? WHERE id = ?`);
  let updated = 0;
  let unchanged = 0;
  let blobChars = 0;
  let dataChars = 0;
  runInTransaction(db, () => {
    for (const row of rows) {
      const blob = searchBlobOfRow(row);
      blobChars += blob.length;
      dataChars += typeof row.data === 'string' ? row.data.length : 0;
      if (row[BLOB_COLUMN] === blob) { unchanged++; continue; }
      update.run(blob, row.id);
      updated++;
    }
  });
  return {
    total: rows.length,
    updated,
    unchanged,
    blob_chars: blobChars,
    data_chars: dataChars,
    ratio: dataChars ? Math.round((blobChars / dataChars) * 10000) / 10000 : 0,
    ms: Math.round((performance.now() - started) * 10) / 10,
  };
}

export const SEARCH_BLOB_META = { column: BLOB_COLUMN, index: BLOB_INDEX, triggers: [TRIGGER_INSERT, TRIGGER_UPDATE] };
