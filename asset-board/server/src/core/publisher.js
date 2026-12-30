// publisher.js — 发布回写链路（模块 C）：diff → 备份 → 原子替换 → 哈希 → 回滚
// P1 只允许 JSON 类源文件写回；.tres（map / monster）明确拒绝并给出提示。
import fs from 'node:fs';
import path from 'node:path';
import { sha256, nowIso, newId, logChange, projectDir } from './db.js';
import { labelOf } from './mir3.js';
import { detectFingerprint, serializeWithFingerprint, describeFingerprint } from './formatFingerprint.js';
import { JSON_SOURCE_MAP, locateEntry, entryHash, rootEntries } from './sourceIndex.js';
import { collectEdges, rewriteReferences, monsterKind } from './relations.js';
import { groupRows, replaceDropGroup } from './originalMonsters.js';
import { parseTres, writeTresFields, TRES_CONFIG_FILES, tresConfigRel, deepEqual } from './tres.js';

// JSON 可写回的分类：文件、根节点、主键
// 与 sourceIndex.JSON_SOURCE_MAP 同一份定义：漂移判定与发布写回必须用同一套定位规则
export const WRITABLE = { ...JSON_SOURCE_MAP };
// A-1：equip_set 本期只读登记（sourceIndex 里登记了条目定位以支持漂移判定，但不允许发布写回）
delete WRITABLE.equip_set;
// P2 C-2：R 层只读分类（只读登记，仅支持漂移判定，不允许发布写回）
for (const k of ['original_npc', 'original_dialog_page', 'original_map', 'original_map_link', 'original_safe_zone']) delete WRITABLE[k];
// A2：原版掉落组 —— 同一个文件（monsters.json）的 drops 数组，按 (original_monster_id, drop_set) 定位
export const DROP_GROUP_WRITABLE = { file: 'resources/data/original/monsters.json', root: 'drops', kind: 'drop_group' };
export const READONLY_CATEGORIES = ['monster']; // map 已开放 spawn_regions / spawn_key 写回（A3）；monster 仍是 .tres 只读
// 只读浏览域：台账可查、不可写回（提示语要指向真正的修改入口，避免用户改错地方）
export const READONLY_BROWSE = {
  dungeon: '副本源文件是 .tres，发布链路只支持 JSON 源文件写回；副本请在 Godot 侧维护（只读浏览）',
  teleport_profile: '传送档案源文件是 .tres，发布链路只支持 JSON 源文件写回；传送档案请在 Godot 侧维护（只读浏览）',
  codex: '图鉴条目由 achievements/map_sets.json 与 codex/groups.json 派生，不能单独回写；请改前置文件后重新导入（只读浏览）',
  codex_group: '图鉴分组由 achievements/map_sets.json 与 codex/groups.json 派生，不能单独回写；请改前置文件后重新导入（只读浏览）',
  // A-1：套装本期只读（先登记归属，写回后议）；源文件 original/set_bonuses.json
  equip_set: '套装（original/set_bonuses.json）本期只读登记，尚未开放发布写回；请在 Godot 侧维护（只读浏览）',
  // P2 C-2：R 层 5 个只读分类（本期只读登记，尚未开放发布写回）
  original_npc: '原版 NPC（original/npcs.json）本期只读登记，尚未开放发布写回；请在 Godot 侧维护（只读浏览）',
  original_dialog_page: '原版对话页（original/npcs.json）本期只读登记，尚未开放发布写回；请在 Godot 侧维护（只读浏览）',
  original_map: '原版地图（original/maps.json）本期只读登记，尚未开放发布写回；请在 Godot 侧维护（只读浏览）',
  original_map_link: '原版地图连接（original/map_links.json）本期只读登记，尚未开放发布写回；请在 Godot 侧维护（只读浏览）',
  original_safe_zone: '原版安全区（original/map_links.json）本期只读登记，尚未开放发布写回；请在 Godot 侧维护（只读浏览）',
  // AB-031：monster 源文件是 resources/data/monsters/*.tres（Godot 资源），发布链路只开放
  // 地图 spawn_regions/spawn_key 与 .tres 数值表的字段级写回，怪物属性字段尚未开放 → 明确原因，不再笼统说「.tres 都不支持」
  monster: '怪物源文件是 resources/data/monsters/*.tres（Godot 资源），发布链路目前只开放地图的 spawn_regions/spawn_key 与 .tres 数值表的字段级写回，怪物属性尚未开放写回（只读浏览）；请在 Godot 侧维护',
};

// 掉落表（drops.json）也可发布：table_key → 文件里的 table_id
export const PROB_WRITABLE = {
  drop: { file: 'resources/data/drops/drops.json', root: 'entries' },
  // 卡池：cards/card_pools.json 的 pools 是「对象根」（key → 卡池），条目字段是 card_id
  card_pool: { file: 'resources/data/cards/card_pools.json', root: 'pools', shape: 'object' },
};

// 配置项也可发布（JSON 类源文件）：config_item.key → 文件里的路径
// balance.json：key = balance.<a>.<b>…；base_stat.json：key = base_stat.<职业>
export const CONFIG_WRITABLE = {
  'resources/data/balance.json': { file: 'resources/data/balance.json', prefix: 'balance.' },
  'resources/data/base_stat.json': { file: 'resources/data/base_stat.json', prefix: 'base_stat.' },
};

// A5：.tres 数值表可写回（字段级写回：保留注释 / 顺序 / 格式指纹）
// 台账里每个 .tres 数值表是一条 config_item，value = 整个 resource（去掉 script）
export const TRES_CONFIG_WRITABLE = {};
for (const name of TRES_CONFIG_FILES) {
  const file = tresConfigRel(name);
  TRES_CONFIG_WRITABLE[file] = { file, key: name, kind: 'tres' };
}

/** 该源文件是否是 .tres 数值表（写回走字段级 writer，不走 JSON 重排） */
export const isTresSource = (file) => !!TRES_CONFIG_WRITABLE[file];

function configPath(key, w) {
  return String(key).slice(w.prefix.length).split('.').filter((x) => x !== '');
}
function getPath(obj, segs) {
  let cur = obj;
  for (const s of segs) { if (cur === null || cur === undefined || typeof cur !== 'object') return undefined; cur = cur[s]; }
  return cur;
}
function setPath(root, segs, value) {
  let cur = root;
  for (let i = 0; i < segs.length - 1; i++) {
    const s = segs[i];
    if (cur[s] === null || cur[s] === undefined || typeof cur[s] !== 'object') cur[s] = {};
    cur = cur[s];
  }
  cur[segs[segs.length - 1]] = value;
}
const configWritableOf = (file) => Object.values(CONFIG_WRITABLE).find((x) => x.file === file) || null;

function loadFile(files, project, file) {
  if (!files.has(file)) {
    const abs = path.join(project.path, file);
    const text = fs.readFileSync(abs, 'utf8');
    files.set(file, { path: file, kind: 'json', json: JSON.parse(text.replace(/^\uFEFF/, '')), sha: sha256(text), changes: [] });
  }
  return files.get(file);
}

// .tres 数值表：读原文 + 解析 resource（去掉 script，script 是资源绑定不是配置字段）
function loadTresFile(files, project, file) {
  if (!files.has(file)) {
    const abs = path.join(project.path, file);
    const text = fs.readFileSync(abs, 'utf8');
    const { resource } = parseTres(text);
    delete resource.script;
    files.set(file, { path: file, kind: 'tres', text, resource, sha: sha256(text), changes: [] });
  }
  return files.get(file);
}

function dropEntriesOf(entries) {
  return entries.map((e) => {
    const cond = JSON.parse(e.cond || '{}');
    const o = { item_id: e.target_key, weight: e.weight, min_qty: e.min_qty, max_qty: e.max_qty };
    if (cond.class_filter !== undefined && cond.class_filter !== null && cond.class_filter !== '') o.class_filter = cond.class_filter;
    return o;
  });
}

// 卡池条目：与 card_pools.json 的字段一一对应（card_id 为数字）
function cardEntriesOf(entries) {
  return entries.map((e) => {
    const cond = JSON.parse(e.cond || '{}');
    const num = Number(e.target_key);
    const o = { card_id: Number.isFinite(num) ? num : e.target_key, weight: e.weight };
    if (cond.min_level !== undefined && cond.min_level !== null && cond.min_level !== '') o.min_level = cond.min_level;
    if (cond.max_level !== undefined && cond.max_level !== null && cond.max_level !== '') o.max_level = cond.max_level;
    return o;
  });
}

function same(a, b) {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

function diffFields(oldObj, newObj, category) {
  const keys = new Set([...Object.keys(oldObj || {}), ...Object.keys(newObj || {})]);
  const out = [];
  for (const k of keys) {
    if (k === 'original_snapshot') continue;
    const a = oldObj ? oldObj[k] : undefined;
    const b = newObj ? newObj[k] : undefined;
    if (!same(a, b)) out.push({ field: k, label: labelOf(category, k), old: a === undefined ? null : a, new: b === undefined ? null : b });
  }
  return out;
}


/**
 * 计算发布 diff（不写文件）。
 * @returns {{ files: Array<{path, changes: Array}>, blocked: Array, total_changes: number }}
 */
export function computePublishDiff(project, db, opts = {}) {
  const { asset_ids: assetIds, category } = opts;
  let rows = db.prepare('SELECT id, category, biz_key, name, data, status, source_path, source_hash FROM asset WHERE project_id = ?').all(project.id);
  if (assetIds && assetIds.length) { const set = new Set(assetIds); rows = rows.filter((r) => set.has(r.id)); }
  if (category) rows = rows.filter((r) => r.category === category);

  const files = new Map();
  const blocked = [];
  const removedInSource = [];
  let totalChanges = 0;

  const MAP_WRITABLE_FIELDS = ['spawn_regions', 'spawn_key']; // A3：地图 .tres 只开放这两个字段写回，其余字段只读

for (const a of rows) {
    // A3：地图 .tres —— 只对 spawn_regions / spawn_key 开放写回，其余字段只读
    if (a.category === 'map') {
      const w = { tres: true, file: a.source_path, fields: MAP_WRITABLE_FIELDS };
      try {
        if (!files.has(w.file)) loadTresFile(files, project, w.file);
      } catch { continue; } // 源文件缺失（台账孤儿）→ 跳过
      const f = files.get(w.file);
      const data = JSON.parse(a.data);
      for (const fld of w.fields) {
        const cur = f.resource ? f.resource[fld] : undefined;
        const nv = data[fld];
        if (!deepEqual(cur, nv)) {
          f.changes.push({
            asset_id: a.id, category: 'map', biz_key: a.biz_key, name: a.name, is_new: false,
            changes: [{ field: fld, label: fld, old: cur, new: nv }],
            data: JSON.stringify({ kind: 'tres_map', field: fld, value: nv }),
          });
          totalChanges += 1;
        }
      }
      continue;
    }
    // A2：原版掉落组 —— 同一文件 drops 数组的组级 diff
    if (a.category === 'original_drop') {
      const w = DROP_GROUP_WRITABLE;
      if (!files.has(w.file)) {
        const abs = path.join(project.path, w.file);
        const text = fs.readFileSync(abs, 'utf8');
        files.set(w.file, { path: w.file, json: JSON.parse(text.replace(/^\uFEFF/, '')), sha: sha256(text), changes: [] });
      }
      const f = files.get(w.file);
      const data = JSON.parse(a.data);
      const cur = groupRows(f.json.drops || [], data.original_monster_id, data.drop_set);
      if (JSON.stringify(cur) !== JSON.stringify(data.drops)) {
        f.changes.push({
          asset_id: a.id, category: a.category, biz_key: a.biz_key, name: a.name, is_new: cur.length === 0 && data.drops.length > 0,
          changes: [{ field: 'drops', label: '掉落条目', old: cur, new: data.drops }],
          data: a.data,
        });
        totalChanges += 1;
      }
      continue;
    }
    const w = WRITABLE[a.category];
    if (!w) {
      const why = READONLY_BROWSE[a.category] || (a.category + ' 的源文件是 .tres，P1 阶段禁止写回（需 Godot 侧模板 + 回归测试，留待 P3）');
      blocked.push({ asset_id: a.id, category: a.category, biz_key: a.biz_key, reason: why });
      continue;
    }
    if (!files.has(w.file)) {
      const abs = path.join(project.path, w.file);
      const text = fs.readFileSync(abs, 'utf8');
      files.set(w.file, { path: w.file, json: JSON.parse(text.replace(/^\uFEFF/, '')), sha: sha256(text), changes: [] });
    }
    const f = files.get(w.file);
    const data = JSON.parse(a.data);
    const cur = locateEntry(f.json, w, a.biz_key);
    // 源文件里这条已被删掉（文件在台账之外被改过、条目不见了）→ 不自动写回，需显式确认（AB-008）
    if (cur === undefined && a.source_path && a.source_hash && a.source_hash !== f.sha && !opts.allow_restore) {
      removedInSource.push({
        asset_id: a.id, category: a.category, biz_key: a.biz_key, name: a.name,
        source_path: a.source_path, reason: '源文件里已没有该条目（文件在台账之外被改过），需要显式确认才会写回',
      });
      continue;
    }
    // 台账存平铺形态（如 original_item 的 stats.*），文件是嵌套形态：比较前先换形
    const curFlat = w.forward ? w.forward(cur || {}) : (cur || {});
    const changes = diffFields(curFlat, data, a.category);
    if (changes.length) {
      f.changes.push({ asset_id: a.id, category: a.category, biz_key: a.biz_key, name: a.name, is_new: cur === undefined, changes, data: a.data });
      totalChanges += changes.length;
    }
  }

  // 概率表 diff：掉落表（drops.json）与卡池（cards/card_pools.json）
  if (opts.include_prob !== false) {
    for (const kind of Object.keys(PROB_WRITABLE)) {
      const w = PROB_WRITABLE[kind];
      for (const t of db.prepare('SELECT * FROM prob_table WHERE project_id = ? AND kind = ?').all(project.id, kind)) {
        const entries = db.prepare('SELECT * FROM prob_entry WHERE table_id = ? ORDER BY sort, id').all(t.id);
        const f = loadFile(files, project, w.file);
        const cur = w.shape === 'object'
          ? ((f.json[w.root] || {})[t.table_key])
          : (f.json.entries || []).find((e) => e.table_id === t.table_key);
        const oldEntries = cur ? (cur.entries || []) : [];
        const newEntries = kind === 'drop' ? dropEntriesOf(entries) : cardEntriesOf(entries);
        if (JSON.stringify(oldEntries) !== JSON.stringify(newEntries)) {
          f.changes.push({
            asset_id: `prob:${t.id}`, category: 'prob_table', biz_key: t.table_key, name: `${kind === 'drop' ? '掉落表' : '卡池'} ${t.table_key}`, is_new: !cur,
            changes: [{ field: 'entries', label: kind === 'drop' ? '掉落条目' : '卡池条目', old: oldEntries, new: newEntries }],
            data: JSON.stringify({ table_key: t.table_key, entries: newEntries, kind }),
          });
          totalChanges++;
        }
      }
    }
  }

  // 配置项（balance.json / base_stat.json）diff：DB 值与源文件当前值不同即视为待发布
  if (opts.include_config !== false) {
    const only = assetIds && assetIds.length ? new Set(assetIds) : null;
    if (!category || category === 'config') {
      const cfgRows = db.prepare(`SELECT i.key, i.value, d.source_path, d.label FROM config_item i LEFT JOIN config_def d ON d.key = i.key
                                  WHERE i.project_id = ? ORDER BY i.key`).all(project.id);
      for (const row of cfgRows) {
        const w = CONFIG_WRITABLE[row.source_path];
        const tw = TRES_CONFIG_WRITABLE[row.source_path];
        if (!w && !tw) continue;
        const cid = `cfg:${row.key}`;
        if (only && !only.has(cid)) continue;
        let val;
        try { val = JSON.parse(row.value); } catch { continue; }
        // A5：.tres 数值表 —— 台账值 = 整个 resource（去掉 script），与文件逐字段比对
        if (tw) {
          const f = loadTresFile(files, project, tw.file);
          const fileVal = f.resource;
          if (deepEqual(fileVal, val)) continue;
          f.changes.push({
            asset_id: cid, category: 'config', biz_key: row.key, name: row.label || row.key, is_new: false,
            changes: [{ field: row.key, label: row.label || row.key, old: fileVal, new: val }],
            data: JSON.stringify({ key: row.key, kind: 'tres', value: val }),
          });
          totalChanges++;
          continue;
        }
        const f = loadFile(files, project, w.file);
        const segs = configPath(row.key, w);
        const fileVal = getPath(f.json, segs);
        if (same(fileVal, val)) continue;
        f.changes.push({
          asset_id: cid, category: 'config', biz_key: row.key, name: row.label || row.key, is_new: fileVal === undefined,
          changes: [{ field: row.key, label: row.label || row.key, old: fileVal === undefined ? null : fileVal, new: val }],
          data: JSON.stringify({ key: row.key, path: segs, value: val }),
        });
        totalChanges++;
      }
    }
  }

  return {
    files: [...files.values()].filter((f) => f.changes.length).map((f) => ({ path: f.path, changes: f.changes })),
    blocked,
    removed_in_source: removedInSource,
    total_changes: totalChanges,
    total_assets: [...files.values()].reduce((n, f) => n + f.changes.length, 0),
  };
}

function applyToJson(json, w, changes) {
  // 根节点定位统一走 sourceIndex.rootEntries：兼容 { root: 'x' } 与「根就是数组」两种形态
  const entries = w ? rootEntries(json, w) : undefined;
  for (const c of changes) {
    if (c.category === 'original_drop') {
      // A2：掉落组 —— 替换 drops 数组里同组旧行，保留其它行位置
      const d = JSON.parse(c.data);
      json.drops = replaceDropGroup(json.drops || [], d.original_monster_id, d.drop_set, d.drops);
      continue;
    }
    if (String(c.asset_id).startsWith('cfg:')) {
      const d = JSON.parse(c.data);
      setPath(json, d.path, d.value);
      continue;
    }
    if (String(c.asset_id).startsWith('prob:')) {
      const data = JSON.parse(c.data);
      // 卡池：pools 是对象根，按卡池 key 定位
      if (data.kind === 'card_pool') {
        const root = (w && w.root) || 'pools';
        const pools = json[root] || (json[root] = {});
        const pool = pools[data.table_key] || (pools[data.table_key] = { entries: [] });
        pool.entries = data.entries;
        continue;
      }
      const idx = (entries || []).findIndex((e) => e.table_id === data.table_key);
      if (idx >= 0) entries[idx].entries = data.entries;
      continue;
    }
    const data = JSON.parse(c.data);
    if (w.map) {
      // 平铺台账 → 嵌套文件（如 original_item 的 stats.* 收回 stats 对象）
      entries[c.biz_key] = w.reverse ? w.reverse(data) : data;
    } else {
      const idx = (entries || []).findIndex((e) => String(e[w.key]) === String(c.biz_key));
      if (idx >= 0) entries[idx] = data;
      else entries.push(data);
    }
  }
  return json;
}

/**
 * 发布：diff 已在 UI 确认 → 备份 → 原子替换 → 更新哈希 → publish_job / change_log。
 */
// 写回定位规则：路径 → 资产 / 概率表 / 配置项
const writableOf = (file) => Object.values(WRITABLE).find((x) => x.file === file)
  || Object.values(PROB_WRITABLE).find((x) => x.file === file)
  || configWritableOf(file)
  || TRES_CONFIG_WRITABLE[file]
  || (DROP_GROUP_WRITABLE.file === file ? DROP_GROUP_WRITABLE : null);

// 用内存里的原文把文件还原（发布中途失败时回滚已写文件）
function restoreFile(p) {
  try {
    const tmp = p.abs + '.tmp-restore-' + process.pid + '-' + Date.now();
    fs.writeFileSync(tmp, p.originalText, 'utf8');
    fs.renameSync(tmp, p.abs);
  } catch { /* noop */ }
}

// ── AB-044：发布失败原因标准化 + 进程内发布互斥 ──
// 发布锁按 project.id 互斥（锁记录里带规范化 scope：asset_ids / category / 范围开关，用于冲突提示）。
// 不同 scope 可能命中同一源文件，因此同项目内一律互斥；竞争时明确冲突，不静默并行覆盖同一源文件与备份目录。
const publishLocks = new Map();

export function publishLockKey(project, opts = {}) {
  const ids = Array.isArray(opts.asset_ids)
    ? [...new Set(opts.asset_ids.map((x) => String(x)))].sort()
    : [];
  return [
    String(project && project.id),
    'cat=' + (opts.category ? String(opts.category) : ''),
    'assets=' + ids.join(','),
    'prob=' + (opts.include_prob === false ? '0' : '1'),
    'cfg=' + (opts.include_config === false ? '0' : '1'),
    'restore=' + (opts.allow_restore ? '1' : '0'),
  ].join('|');
}

export function acquirePublishLock(project, opts = {}, owner = 'publish') {
  const key = publishLockKey(project, opts);
  const held = publishLocks.get(String(project && project.id));
  if (held) {
    const err = new Error(
      `发布冲突：项目 ${project.id} 已有发布正在执行中（当前范围 category=${opts.category || '全部'}，` +
      `asset_ids=${opts.asset_ids && opts.asset_ids.length ? opts.asset_ids.join(',') : '全部'}，` +
      `持有者=${held.owner}，开始于 ${held.started_at}）。请等待当前发布完成后再试`
    );
    err.code = 'publish_conflict';
    err.status = 409;
    err.lock_key = key;
    err.lock = held;
    throw err;
  }
  const lock = {
    key,
    lock_id: String(project && project.id),
    owner,
    started_at: nowIso(),
    project_id: project.id,
    scope: { asset_ids: opts.asset_ids || null, category: opts.category || null },
  };
  publishLocks.set(String(project && project.id), lock);
  return lock;
}

export function releasePublishLock(lockOrKey) {
  const key = typeof lockOrKey === 'string' ? lockOrKey : (lockOrKey && (lockOrKey.lock_id || lockOrKey.key));
  if (key) publishLocks.delete(key);
}

export function getActivePublishLocks() {
  return [...publishLocks.values()].map((l) => ({ ...l, scope: { ...l.scope } }));
}

function safeProp(obj, key) {
  try { return obj == null ? undefined : obj[key]; } catch { return undefined; }
}

/**
 * 把异常标准化为可读字符串（写入 publish_job.error 与冲突提示）。
 * 兼容 Error / 字符串 / 普通对象 / Windows node:sqlite 异常对象
 * （可能 message 为空，错误文本在 errstr / errno / code 等字段）。
 */
export function formatPublishError(e) {
  if (e === null || e === undefined) return '发布失败：未知错误';
  if (typeof e === 'string') return e.trim() || '发布失败：未知错误';
  if (typeof e !== 'object') return String(e);
  const primaryKeys = ['message', 'msg', 'errstr', 'error', 'reason'];
  let primary = '';
  for (const k of primaryKeys) {
    const v = safeProp(e, k);
    if (typeof v === 'string' && v.trim()) { primary = v.trim(); break; }
    if (v && typeof v === 'object') {
      const nested = formatPublishError(v);
      if (nested && !/^发布失败：未知错误/.test(nested)) { primary = nested; break; }
    }
  }
  if (!primary) {
    const stack = safeProp(e, 'stack');
    if (typeof stack === 'string' && stack.trim()) {
      const first = stack.split(/\r?\n/).map((x) => x.trim()).find(Boolean);
      if (first) primary = first;
    }
  }
  const extras = [];
  const seenExtra = new Set();
  const addExtra = (text) => {
    const t = String(text || '').trim();
    if (!t || primary.includes(t) || seenExtra.has(t)) return;
    seenExtra.add(t);
    extras.push(t);
  };
  for (const k of ['code', 'errcode', 'errno', 'syscall', 'path']) {
    const v = safeProp(e, k);
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'bigint') addExtra(`${k}=${String(v)}`);
  }
  // Windows node:sqlite 异常可能把错误文本放在自有可枚举字段（如 errstr）里；message 为空时兜底
  if (!primary) {
    try {
      for (const k of Object.keys(e)) {
        const v = e[k];
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') addExtra(`${k}=${String(v)}`);
      }
    } catch { /* noop */ }
  }
  if (!primary) {
    try { const j = JSON.stringify(e); if (j && j !== '{}' && j !== '[]') primary = j; } catch { /* noop */ }
  }
  if (!primary) {
    const n = safeProp(e, 'name');
    if (typeof n === 'string' && n.trim()) primary = n.trim();
  }
  if (!primary) primary = '发布失败：未知错误（异常对象无可读信息）';
  const out = [primary, ...extras].join(' | ');
  return out.length > 2000 ? out.slice(0, 2000) + '…' : out;
}

// 同文件所有条目按新文件重算「条目哈希 + 文件哈希」
// 关键：只有内容真的变了的条目哈希才会变 → 同文件其它条目不再跟着报 drift（R1）
function refreshFileHashes(db, projectId, relPath, w, newText, fileHash) {
  if (!w || (!w.root && !w.arrayRoot)) return;
  let json;
  try { json = JSON.parse(newText.replace(/^\uFEFF/, '')); } catch { return; }
  const rows = db.prepare('SELECT id, biz_key FROM asset WHERE project_id=? AND source_path=?').all(projectId, relPath);
  for (const row of rows) {
    const entry = locateEntry(json, w, row.biz_key);
    if (entry === undefined) continue;
    db.prepare('UPDATE asset SET source_hash=?, entry_hash=? WHERE id=?').run(fileHash, entryHash(entry), row.id);
  }
}

// 回滚时把掉落表的条目也还原（原来只还原文件、DB 不动 → 不一致被掩盖，R2）
function restoreProbTable(db, projectId, tableId, restoredJson, fileHash) {
  const t = db.prepare('SELECT * FROM prob_table WHERE id=?').get(tableId);
  if (!t) return;
  db.prepare('UPDATE prob_table SET source_hash=?, updated_at=? WHERE id=?').run(fileHash, nowIso(), tableId);
  // 卡池：pools 是对象根（key → 卡池）；掉落表：entries 数组
  const src = t.kind === 'card_pool'
    ? ((restoredJson && restoredJson.pools && restoredJson.pools[t.table_key]) || null)
    : (restoredJson && Array.isArray(restoredJson.entries)
      ? restoredJson.entries.find((e) => e && e.table_id === t.table_key) : null);
  if (!src || !Array.isArray(src.entries)) return;
  db.prepare('DELETE FROM prob_entry WHERE table_id=?').run(tableId);
  src.entries.forEach((e, i) => {
    if (t.kind === 'card_pool') {
      db.prepare('INSERT INTO prob_entry (id,project_id,table_id,target_category,target_key,weight,min_qty,max_qty,cond,sort,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
        .run(newId('pe_'), projectId, tableId, 'card', String(e.card_id), Number(e.weight ?? 1), 1, 1,
          JSON.stringify({ min_level: e.min_level ?? null, max_level: e.max_level ?? null }), i, nowIso());
      return;
    }
    db.prepare('INSERT INTO prob_entry (id,project_id,table_id,target_category,target_key,weight,min_qty,max_qty,cond,sort,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .run(newId('pe_'), projectId, tableId, 'item', String(e.item_id), Number(e.weight ?? 1), Number(e.min_qty ?? 1), Number(e.max_qty ?? 1),
        JSON.stringify(e.class_filter ? { class_filter: e.class_filter } : {}), i, nowIso());
  });
}

// LIKE 通配符转义：biz_key 里的 % _ 必须转义
// 否则 mob_wolf_01 的引用影响会命中 mobXwolf_01 这类无关条目（R3）
function likeEscape(s) {
  return String(s).replace(/[\\%_]/g, (m) => '\\' + m);
}

export function publish(project, db, opts = {}) {
  // AB-044：按 project.id + 规范化 scope 加进程内互斥；竞争时明确冲突（不静默并行覆盖）
  const lock = acquirePublishLock(project, opts, opts.operator || 'publish');
  try {
    return publishLocked(project, db, opts);
  } finally {
    releasePublishLock(lock);
  }
}

function failedJobScope(opts = {}) {
  return {
    asset_ids: opts.asset_ids || null,
    category: opts.category || null,
    categories: [],
    files: [],
    error_stage: 'preflight',
  };
}

function publishLocked(project, db, opts = {}) {
  let diff;
  try {
    diff = computePublishDiff(project, db, opts);
  } catch (e) {
    // AB-044：预演/读源文件阶段失败也要留一条 failed 发布记录，并写入可读的失败原因
    // （F1 源文件缺失即走这里）；失败不写 change_log、不回写台账 draft/source_hash。
    const jobId = newId('pub_');
    const errorText = formatPublishError(e);
    try {
      db.prepare('INSERT INTO publish_job (id,project_id,type,scope,status,stats,error,created_at,finished_at) VALUES (?,?,?,?,?,?,?,?,?)')
        .run(jobId, project.id, 'publish', JSON.stringify(failedJobScope(opts)), 'failed', JSON.stringify({}), errorText, nowIso(), nowIso());
    } catch { /* noop */ }
    try {
      if (e && typeof e === 'object' && e.error === undefined) e.error = errorText;
      if (e && typeof e === 'object' && e.publish_job_id === undefined) e.publish_job_id = jobId;
    } catch { /* noop */ }
    throw e;
  }
  if (!diff.files.length) return { job_id: null, files: [], blocked: diff.blocked, stats: { files: 0, assets: 0, changes: 0 } };

  const jobId = newId('pub_');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupRoot = path.join(projectDir(project), 'file_backups', stamp + '_' + jobId.slice(-8));
  fs.mkdirSync(backupRoot, { recursive: true });
  const manifest = { job_id: jobId, created_at: nowIso(), files: [] };

  // scope 里记下本次涉及的分类与文件，发布后回归钩子据此选场景（§6.7）
  const categories = [...new Set(diff.files.flatMap((f) => f.changes.map((c) => c.category)))];
  const scope = { asset_ids: opts.asset_ids || null, category: opts.category || null, categories, files: diff.files.map((f) => f.path) };

  // ① 预演：算出每个文件的新内容与格式指纹（不写盘）
  //    指纹取自源文件本身 → 写回沿用原缩进 / 换行 / 末尾换行 / BOM，不整份重排（R12）
  const plans = [];
  for (const f of diff.files) {
    const w = writableOf(f.path);
    const abs = path.join(project.path, f.path);
    const originalText = fs.readFileSync(abs, 'utf8');
    const beforeHash = sha256(originalText);
    const fp = detectFingerprint(originalText);
    let newText;
    if (f.changes.some((c) => c.category === 'map')) {
      // A3：地图 .tres —— 只写 spawn_regions / spawn_key（其余字段字节原样）
      const tresFields = {};
      for (const c of f.changes) {
        const d = JSON.parse(c.data);
        if (d.kind === 'tres_map') tresFields[d.field] = d.value;
      }
      newText = writeTresFields(originalText, tresFields);
    } else if (isTresSource(f.path)) {
      // A5：.tres 数值表 —— 字段级写回（只重写变化的字段；注释 / 顺序 / 格式指纹原样）
      const tresFields = {};
      for (const c of f.changes) {
        if (!String(c.asset_id).startsWith('cfg:')) continue;
        const d = JSON.parse(c.data);
        if (d.kind === 'tres' && d.value && typeof d.value === 'object') Object.assign(tresFields, d.value);
      }
      newText = writeTresFields(originalText, tresFields);
    } else {
      const json = applyToJson(JSON.parse(originalText.replace(/^\uFEFF/, '')), w, f.changes);
      newText = serializeWithFingerprint(json, fp);
    }
    plans.push({
      f, w, abs, originalText, beforeHash, fp, newText,
      afterHash: sha256(newText),
      bakName: path.basename(abs) + '.' + stamp + '.' + beforeHash.slice(0, 8) + '.bak',
    });
  }

  // ② 先落一条 pending 发布记录：中途失败时它会变成 failed，可查、可追（R13）
  db.prepare('INSERT INTO publish_job (id,project_id,type,scope,status,stats,error,created_at,finished_at) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(jobId, project.id, 'publish', JSON.stringify(scope), 'pending', JSON.stringify({}), '', nowIso(), null);

  const written = [];
  try {
    // ③ 写盘：备份 → 临时文件 → rename 原子替换
    for (const p of plans) {
      fs.writeFileSync(path.join(backupRoot, p.bakName), p.originalText, 'utf8');
      const tmp = p.abs + '.tmp-' + process.pid + '-' + Date.now();
      fs.writeFileSync(tmp, p.newText, 'utf8');
      try {
        fs.renameSync(tmp, p.abs);
      } catch (e) {
        try { fs.unlinkSync(tmp); } catch { /* noop */ }
        throw e;
      }
      written.push(p);
    }

    // ④ 库更新：单事务，要么全成、要么全不成
    db.exec('BEGIN');
    for (const p of plans) {
      for (const c of p.f.changes) {
        if (String(c.asset_id).startsWith('prob:')) {
          db.prepare('UPDATE prob_table SET source_hash=?, updated_at=? WHERE id=?').run(p.afterHash, nowIso(), c.asset_id.slice(5));
        } else if (String(c.asset_id).startsWith('cfg:')) {
          db.prepare('UPDATE config_item SET status=?, source_hash=?, updated_at=?, updated_by=? WHERE project_id=? AND key=?')
            .run('published', p.afterHash, nowIso(), opts.operator || 'user', project.id, c.asset_id.slice(4));
        } else {
          db.prepare('UPDATE asset SET source_hash=?, status=?, updated_at=? WHERE id=?').run(p.afterHash, 'published', nowIso(), c.asset_id);
        }
      }
      // 同文件其它条目按新文件重算条目哈希：内容没变 → 哈希没变 → 不再误报 drift（R1）
      refreshFileHashes(db, project.id, p.f.path, p.w, p.newText, p.afterHash);
      manifest.files.push({
        path: p.f.path, backup: p.bakName, before_hash: p.beforeHash, after_hash: p.afterHash,
        assets: p.f.changes.map((c) => c.asset_id), fingerprint: describeFingerprint(p.fp),
      });
    }
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* noop */ }
    // 已写盘的文件用原文还原：保证「要么全成、要么全不成」
    for (const p of written) restoreFile(p);
    const errorText = formatPublishError(e);
    try {
      db.prepare('UPDATE publish_job SET status=?, error=?, finished_at=? WHERE id=?')
        .run('failed', errorText, nowIso(), jobId);
    } catch { /* noop */ }
    try {
      if (e && typeof e === 'object' && e.error === undefined) e.error = errorText;
      if (e && typeof e === 'object' && e.publish_job_id === undefined) e.publish_job_id = jobId;
    } catch { /* noop */ }
    throw e;
  }

  const stats = { files: diff.files.length, assets: diff.files.reduce((n, f) => n + f.changes.length, 0), changes: diff.total_changes };
  try {
    fs.writeFileSync(path.join(backupRoot, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
    db.prepare('UPDATE publish_job SET status=?, stats=?, finished_at=? WHERE id=?')
      .run('done', JSON.stringify(stats), nowIso(), jobId);
    logChange(db, project.id, 'publish', jobId, 'publish', { ...stats, backup: path.relative(project.path, backupRoot).replace(/\\/g, '/') }, opts.operator || 'user');
  } catch (e) {
    // 收尾阶段失败：文件与库已写入，但 manifest/状态/留痕不完整 → 记为 failed 并记录可读原因（不伪造 done）
    const errorText = formatPublishError(e);
    try {
      db.prepare('UPDATE publish_job SET status=?, error=?, finished_at=? WHERE id=?')
        .run('failed', errorText, nowIso(), jobId);
    } catch { /* noop */ }
    try {
      if (e && typeof e === 'object' && e.error === undefined) e.error = errorText;
      if (e && typeof e === 'object' && e.publish_job_id === undefined) e.publish_job_id = jobId;
    } catch { /* noop */ }
    throw e;
  }

  return {
    job_id: jobId,
    backup_dir: path.relative(project.path, backupRoot).replace(/\\/g, '/'),
    files: diff.files.map((f) => ({ path: f.path, changes: f.changes })),
    blocked: diff.blocked,
    stats,
  };
}


export function listPublishJobs(project, db) {
  return db.prepare('SELECT * FROM publish_job WHERE project_id = ? ORDER BY created_at DESC LIMIT 100').all(project.id)
    .map((j) => ({ ...j, scope: JSON.parse(j.scope || '{}'), stats: JSON.parse(j.stats || '{}'), verify: JSON.parse(j.verify_report || '{}') }));
}

/**
 * 回滚：从 file_backups 恢复某次发布前的文件（原子替换），并把相关资产哈希改回。
 * AB-045：回滚前逐文件比对当前源文件哈希/格式指纹与 manifest（after_hash / before_hash / fingerprint）。
 * 外部漂移（当前文件既不等于发布后版本，也不等于发布前版本）时：
 *   - 默认拒绝回滚（抛出带 code='rollback_conflict' 的冲突错误，附冲突原因与外部版本备份路径），
 *     但仍先把外部版本备份到安全目录（不静默覆盖）；
 *   - 显式确认 opts.force === true 时，先备份外部版本，再执行回滚；
 *   - 回滚前先完成全部文件的冲突检查，任一文件冲突即整体不写盘。
 */
export function rollbackPublish(project, db, jobId, opts = {}) {
  const job = db.prepare('SELECT * FROM publish_job WHERE project_id = ? AND id = ?').get(project.id, jobId);
  if (!job) throw new Error('发布记录不存在：' + jobId);
  const root = path.join(projectDir(project), 'file_backups');
  const dirs = fs.existsSync(root) ? fs.readdirSync(root) : [];
  let dir = null, manifest = null;
  for (const d of dirs) {
    const mf = path.join(root, d, 'manifest.json');
    if (!fs.existsSync(mf)) continue;
    let m;
    try { m = JSON.parse(fs.readFileSync(mf, 'utf8')); } catch { continue; }
    // 外部漂移备份目录（AB-045）不是发布备份，跳过，避免误当作发布 manifest
    if (m.kind === 'external_drift') continue;
    if (m.job_id === jobId) { dir = path.join(root, d); manifest = m; break; }
  }
  if (!dir) throw new Error('找不到该次发布的文件备份');

  // ── AB-045：回滚前外部改动冲突检测（先全量检查，再决定是否写盘）──
  const force = opts.force === true || opts.force === 'true';
  const conflicts = [];
  for (const f of manifest.files || []) {
    const abs = path.join(project.path, f.path);
    let curText = null;
    let missing = false;
    try {
      curText = fs.readFileSync(abs, 'utf8');
    } catch (e) {
      missing = true;
    }
    if (missing) {
      conflicts.push({ path: f.path, kind: 'missing', reason: '当前源文件不存在（发布后被外部删除或移动）', expected_after_hash: f.after_hash || '', before_hash: f.before_hash || '' });
      continue;
    }
    const curHash = sha256(curText);
    const sameAfter = !!f.after_hash && curHash === f.after_hash;
    const sameBefore = !!f.before_hash && curHash === f.before_hash;
    if (!sameAfter && !sameBefore) {
      conflicts.push({
        path: f.path, kind: 'hash_mismatch',
        reason: `当前源文件哈希与发布记录不一致：current=${curHash}，expected after_hash=${f.after_hash || '(无)'} / before_hash=${f.before_hash || '(无)'}`,
        current_hash: curHash, expected_after_hash: f.after_hash || '', before_hash: f.before_hash || '',
      });
    }
    const curFpDesc = describeFingerprint(detectFingerprint(curText));
    if (f.fingerprint && curFpDesc !== f.fingerprint) {
      conflicts.push({
        path: f.path, kind: 'fingerprint_mismatch',
        reason: `当前源文件格式指纹与发布记录不一致：current=${curFpDesc}，manifest=${f.fingerprint}`,
        current_fingerprint: curFpDesc, manifest_fingerprint: f.fingerprint,
      });
    }
  }

  // 存在外部漂移时，先把当前外部版本备份到安全目录（拒绝回滚与 force 回滚都先留档）
  let externalBackup = null;
  if (conflicts.length) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const extDir = path.join(root, `external_${stamp}_${String(jobId).slice(-8)}`);
    fs.mkdirSync(extDir, { recursive: true });
    const extManifest = { job_id: jobId, kind: 'external_drift', created_at: nowIso(), files: [] };
    for (const f of manifest.files || []) {
      const abs = path.join(project.path, f.path);
      let text = null;
      try { text = fs.readFileSync(abs, 'utf8'); } catch { /* missing → 记录缺失 */ }
      if (text === null) {
        extManifest.files.push({ path: f.path, missing: true });
        continue;
      }
      const h = sha256(text);
      const bakName = path.basename(abs) + '.' + h.slice(0, 8) + '.external.bak';
      fs.writeFileSync(path.join(extDir, bakName), text, 'utf8');
      extManifest.files.push({
        path: f.path, backup: bakName, current_hash: h,
        fingerprint: describeFingerprint(detectFingerprint(text)),
        before_hash: f.before_hash || '', after_hash: f.after_hash || '',
      });
    }
    fs.writeFileSync(path.join(extDir, 'manifest.json'), JSON.stringify(extManifest, null, 2), 'utf8');
    externalBackup = {
      dir: path.relative(project.path, extDir).replace(/\\/g, '/'),
      abs_dir: extDir,
      manifest: path.relative(project.path, path.join(extDir, 'manifest.json')).replace(/\\/g, '/'),
    };
  }
  if (conflicts.length && !force) {
    const err = new Error(
      `回滚被拒绝：源文件在发布后被外部改动（外部漂移），默认不覆盖。冲突文件 ${conflicts.length} 项：` +
      conflicts.map((c) => `${c.path}（${c.reason}）`).join('；') +
      `。外部版本已备份至 ${externalBackup.dir}；确认覆盖外部改动后请显式传 force=true 重试回滚`
    );
    err.code = 'rollback_conflict';
    err.status = 409;
    err.conflicts = conflicts;
    err.external_backup = externalBackup;
    err.external_backup_dir = externalBackup.dir;
    err.job_id = jobId;
    throw err;
  }

  const restored = [];
  const reverted = [];
  for (const f of manifest.files) {
    const abs = path.join(project.path, f.path);
    const bak = path.join(dir, f.backup);
    const text = fs.readFileSync(bak, 'utf8');
    const tmp = abs + '.tmp-' + process.pid + '-' + Date.now();
    fs.writeFileSync(tmp, text, 'utf8');
    fs.renameSync(tmp, abs);
    const hash = sha256(text);
    const w = writableOf(f.path);
    let restoredJson = null;
    try { restoredJson = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { /* noop */ }

    for (const id of f.assets || []) {
      if (String(id).startsWith('prob:')) {
        restoreProbTable(db, project.id, String(id).slice(5), restoredJson, hash);
      } else if (String(id).startsWith('cfg:')) {
        const key = String(id).slice(4);
        const cw = configWritableOf(f.path);
        let val = null;
        if (cw && restoredJson) val = getPath(restoredJson, configPath(key, cw));
        if (!cw && isTresSource(f.path)) {
          // A5：.tres 数值表 —— 值从回滚后的文件重新解析（去掉 script）
          const back = parseTres(text).resource || {};
          delete back.script;
          db.prepare('UPDATE config_item SET value=?, status=?, source_hash=?, updated_at=? WHERE project_id=? AND key=?')
            .run(JSON.stringify(back), 'published', hash, nowIso(), project.id, key);
        } else if (val !== undefined) {
          db.prepare('UPDATE config_item SET value=?, status=?, source_hash=?, updated_at=? WHERE project_id=? AND key=?')
            .run(JSON.stringify(val), 'published', hash, nowIso(), project.id, key);
        } else {
          db.prepare('UPDATE config_item SET source_hash=?, updated_at=? WHERE project_id=? AND key=?').run(hash, nowIso(), project.id, key);
        }
      } else {
        // 资产：库里的 data 一起还原成文件里的内容，否则「文件已回滚、库还是新值」的不一致会被掩盖（R2）
        const asset = db.prepare('SELECT id, category, biz_key, data FROM asset WHERE id=?').get(id);
        if (asset && asset.category === 'map') {
          // A3：地图 —— 从回滚后的文件重取 resource（去掉 script），整份 data 还原
          const entry = parseTres(text).resource || {};
          delete entry.script;
          db.prepare('UPDATE asset SET data=?, status=?, source_hash=?, entry_hash=?, updated_at=? WHERE id=?')
            .run(JSON.stringify(entry), 'draft', hash, entryHash(entry), nowIso(), id);
          continue;
        }
        if (asset && asset.category === 'original_drop') {
          // A2：掉落组从回滚后的文件重取组内行
          const d = JSON.parse(asset.data);
          const entry = groupRows(restoredJson.drops || [], d.original_monster_id, d.drop_set);
          db.prepare('UPDATE asset SET data=?, status=?, source_hash=?, entry_hash=?, updated_at=? WHERE id=?')
            .run(JSON.stringify({ ...d, drops: entry }), 'draft', hash, entryHash({ ...d, drops: entry }), nowIso(), id);
          continue;
        }
        const entry = asset && w && (w.root || w.arrayRoot) ? locateEntry(restoredJson, w, asset.biz_key) : undefined;
        if (entry !== undefined) {
          // AB-036：源文件条目需按分类适配器换形回台账形态（original_item/original_monster 的 stats.* 平铺），
          // entry_hash 仍按文件原始条目计算，避免回滚后 diff 把 stats.* 误报成差异。
          const flatEntry = w.forward ? w.forward(entry) : entry;
          reverted.push({ id, category: asset.category, biz_key: asset.biz_key, data: asset.data });
          db.prepare('UPDATE asset SET data=?, status=?, source_hash=?, entry_hash=?, updated_at=? WHERE id=?')
            .run(JSON.stringify(flatEntry), 'draft', hash, entryHash(entry), nowIso(), id);
        } else {
          db.prepare('UPDATE asset SET source_hash=?, updated_at=? WHERE id=?').run(hash, nowIso(), id);
        }
      }
    }
    // 同文件其它条目：哈希同步回回滚后的文件
    if (w && (w.root || w.arrayRoot) && restoredJson) {
      const rows = db.prepare('SELECT id, biz_key FROM asset WHERE project_id=? AND source_path=?').all(project.id, f.path);
      for (const row of rows) {
        const entry = locateEntry(restoredJson, w, row.biz_key);
        if (entry === undefined) continue;
        db.prepare('UPDATE asset SET source_hash=?, entry_hash=? WHERE id=?').run(hash, entryHash(entry), row.id);
      }
    }
    restored.push({ path: f.path, hash });
  }
  db.prepare('UPDATE publish_job SET status = ? WHERE id = ?').run('rolled_back', jobId);
  // 回滚会丢弃台账里改过的值，一并记进变更留痕，避免「回滚后找不到改过什么」
  logChange(db, project.id, 'publish', jobId, 'rollback', {
    restored: restored.map((r) => r.path), reverted,
    ...(externalBackup ? { external_backup: externalBackup.dir, force_override: true, conflicts: conflicts.map((c) => ({ path: c.path, kind: c.kind })) } : {}),
  }, 'user');
  return {
    job_id: jobId,
    restored,
    reverted: reverted.map((r) => ({ id: r.id, biz_key: r.biz_key })),
    ...(externalBackup ? { external_backup_dir: externalBackup.dir, force_override: true, conflicts } : {}),
  };
}


/** 引用影响（模块 E） */
export function getImpact(project, db, asset) {
  const key = asset.biz_key;
  const drops = db.prepare(`SELECT t.table_key, e.weight, e.min_qty, e.max_qty, e.cond FROM prob_entry e JOIN prob_table t ON t.id = e.table_id
                            WHERE e.project_id = ? AND e.target_category = ? AND e.target_key = ?`).all(project.id, asset.category, key);
  const like = `%"${likeEscape(key)}"%`;
  const shops = db.prepare(`SELECT id, biz_key, name FROM asset WHERE project_id = ? AND category = 'shop' AND data LIKE ? ESCAPE '\\'`).all(project.id, like);
  const quests = db.prepare(`SELECT id, biz_key, name FROM asset WHERE project_id = ? AND category = 'quest' AND data LIKE ? ESCAPE '\\'`).all(project.id, like);
  const monsters = [];
  if (asset.category === 'item') {
    for (const d of drops) {
      for (const m of db.prepare(`SELECT id, biz_key, name, data FROM asset WHERE project_id = ? AND category = 'monster' AND data LIKE ? ESCAPE '\\'`).all(project.id, `%"${likeEscape(d.table_key)}"%`)) {
        try {
          if (JSON.parse(m.data).drop_table_id === d.table_key) monsters.push({ id: m.id, biz_key: m.biz_key, name: m.name, table_key: d.table_key });
        } catch { /* noop */ }
      }
    }
  }
  const spawns = [];
  if (asset.category === 'monster') {
    const kind = key.replace(/^mob_/, '').replace(/_\d+$/, '');
    for (const m of db.prepare(`SELECT id, biz_key, data FROM asset WHERE project_id = ? AND category = 'map'`).all(project.id)) {
      try {
        const d = JSON.parse(m.data);
        for (const r of d.spawn_regions || []) for (const p of r.pool || []) {
          if (p.kind === kind) spawns.push({ map: m.biz_key, map_asset_id: m.id, kind, level_min: p.level_min, level_max: p.level_max, count: p.count });
        }
      } catch { /* noop */ }
    }
  }
  // 影响面按「引用方资产」去重统计，并覆盖非道具分类（AB-018）
  const edges = collectEdges(project, db);
  const relIn = edges.filter((e) => e.to_id === asset.id);
  const refIds = new Set();
  for (const s of shops) refIds.add(s.id);
  for (const q of quests) refIds.add(q.id);
  for (const s of spawns) if (s.map_asset_id) refIds.add(s.map_asset_id);
  for (const m of monsters) refIds.add(m.id);
  for (const e of relIn) refIds.add(e.from_id);
  return {
    drops: drops.map((d) => ({ table_key: d.table_key, weight: d.weight, min_qty: d.min_qty, max_qty: d.max_qty })),
    shops: shops.map((s) => ({ id: s.id, biz_key: s.biz_key, name: s.name })),
    quests: quests.map((q) => ({ id: q.id, biz_key: q.biz_key, name: q.name })),
    spawns,
    monsters,
    relations: relIn.map((e) => ({ from_id: e.from_id, relation: e.relation, value: (e.meta && e.meta.value) || '' })),
    total: refIds.size + drops.length,
  };
}

/**
 * 改名（biz_key）时的引用级联：把引用方数据里的旧 key 换成新 key。
 * 返回受影响条目数。
 */
export function cascadeRename(project, db, asset, newKey) {
  const oldKey = asset.biz_key;
  // 怪物按 kind 聚合引用：改名会改变 kind 时无法自动同步 → 明确拒绝并说明原因（AB-018）
  if (asset.category === 'monster') {
    const ko = monsterKind(oldKey);
    const kn = monsterKind(newKey);
    if (ko !== kn) {
      const err = new Error(`改主键会改变刷怪 kind（${ko} → ${kn}）：地图刷怪区 pool[].kind 与任务击杀目标按 kind 聚合引用，无法自动同步；请保持 kind 不变，或先手动调整引用`);
      err.code = 'cascade_unsupported';
      throw err;
    }
  }
  // 引用改写覆盖所有分类（商店 / 任务 / NPC / 地图 / 刷怪区 / 技能 …），口径见 core/relations.js
  const changed = rewriteReferences(project, db, { category: asset.category, oldKey, newKey });
  let n = changed.length;
  if (asset.category === 'item') {
    n += db.prepare(`UPDATE prob_entry SET target_key = ? WHERE project_id = ? AND target_category = 'item' AND target_key = ?`).run(newKey, project.id, oldKey).changes;
  }
  return n;
}
