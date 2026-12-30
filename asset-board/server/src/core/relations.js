// relations.js — 资产引用图（AB-PLAN-06 / AB-REQ-06）
//
// 口径来源：core/crossValidators.js 的「引用存在性」校验 —— 谁能引用谁、引用写在哪个字段，
// 以那里为准。校验器负责报错，这里负责建图（asset_relation）与引用改写，
// 三处（校验 / 影响分析 / 级联改名与删除）用同一套口径，避免「校验说没问题、改名却断链」。
//
// asset_relation(from_id, to_id, relation)：from = 引用方，to = 被引用方。
// relation = 引用字段路径（如 stock_template / prerequisites / objectives.target_id）。
import { newId, nowIso } from './db.js';

// 游戏侧 kind 口径：地图刷怪区 pool[].kind 与任务击杀目标按 kind 引用怪物，
// kind = 怪物 biz_key 去掉 mob_ 前缀与 _NN 结尾（与 publisher.getImpact 同口径）。
export function monsterKind(key) {
  return String(key).replace(/^mob_/, '').replace(/_\d+$/, '');
}

// 任务目标类型 → 被引用分类（与 crossValidators 的分支一致）
const OBJECTIVE_TARGET = {
  kill: 'monster',
  collect: 'item',
  talk: 'npc',
  explore: 'map',
  learn_skill: 'skill',
  skill_train: 'skill',
  equip_count: 'item',
};

// 引用槽位：把每个分类里「引用别人的地方」列清楚。
// mode: scalar（单值）/ valueList（字符串数组）/ objectList（对象数组，元素级）
function slotsOf(sourceCat, data) {
  const out = [];
  const scalar = (target, field, get, set) => out.push({ mode: 'scalar', target, field, get, set });
  const valueList = (target, field, arr) => out.push({
    mode: 'valueList', target, field,
    get: () => arr,
    set: (v) => { arr.length = 0; arr.push(...v); },
  });
  const objectList = (field, arr, targetOf, valueOf, applyValue) => out.push({
    mode: 'objectList', field,
    get: () => arr,
    set: (v) => { arr.length = 0; arr.push(...v); },
    targetOf, valueOf, applyValue,
  });

  if (sourceCat === 'quest') {
    scalar('npc', 'giver_npc', () => data.giver_npc, (v) => { data.giver_npc = v; });
    scalar('npc', 'turn_in_npc', () => data.turn_in_npc, (v) => { data.turn_in_npc = v; });
    if (Array.isArray(data.prerequisites)) valueList('quest', 'prerequisites', data.prerequisites);
    if (Array.isArray(data.objectives)) {
      objectList('objectives.target_id', data.objectives,
        (el) => OBJECTIVE_TARGET[String((el && el.kind) || '')] || '',
        (el) => (el.target_id !== undefined ? el.target_id : el.target),
        (el, v) => { el.target_id = v; });
    }
    const items = data.rewards && Array.isArray(data.rewards.items) ? data.rewards.items : null;
    if (items) objectList('rewards.items', items, () => 'item', (el) => el.item_id, (el, v) => { el.item_id = v; });
  } else if (sourceCat === 'npc') {
    if (Array.isArray(data.services)) {
      objectList('services.shop_id', data.services, () => 'shop', (el) => el.shop_id, (el, v) => { el.shop_id = v; });
    }
    // AB-PLAN-16：条件台词的 quest_id 引用（引用路径 dialogue_entries.conditions.quest_id）
    if (Array.isArray(data.dialogue_entries)) {
      objectList('dialogue_entries.conditions.quest_id', data.dialogue_entries,
        (el) => (el && el.conditions && el.conditions.quest_id ? 'quest' : ''),
        (el) => (el && el.conditions ? el.conditions.quest_id : undefined),
        (el, v) => { if (!el.conditions) el.conditions = {}; el.conditions.quest_id = v; });
    }
  } else if (sourceCat === 'shop') {
    scalar('npc', 'npc_id', () => data.npc_id, (v) => { data.npc_id = v; });
    if (Array.isArray(data.stock_template)) valueList('item', 'stock_template', data.stock_template);
  } else if (sourceCat === 'treasure') {
    scalar('map', 'map_id', () => data.map_id, (v) => { data.map_id = v; });
  } else if (sourceCat === 'map') {
    if (Array.isArray(data.external_links)) {
      objectList('external_links.target_map', data.external_links, () => 'map', (el) => el.target_map, (el, v) => { el.target_map = v; });
    }
    if (Array.isArray(data.spawn_regions)) {
      for (const r of data.spawn_regions) {
        if (!r || !Array.isArray(r.pool)) continue;
        objectList('spawn_regions.pool.kind', r.pool, () => 'monster', (el) => el.kind, (el, v) => { el.kind = v; });
      }
    }
  }
  return out;
}

// 引用改写：把「引用 oldKey 的地方」改成 newKey；newKey 为 null 表示删除这些引用。
// 返回被改动的引用方资产列表。
export function rewriteReferences(project, db, opts) {
  const targetCat = String(opts.category);
  const oldKey = String(opts.oldKey);
  const remove = opts.newKey === null || opts.newKey === undefined;
  const newKey = remove ? null : String(opts.newKey);
  const assets = db.prepare('SELECT id, category, biz_key, data FROM asset WHERE project_id = ?').all(project.id);
  const self = assets.find((a) => a.category === targetCat && a.biz_key === oldKey) || null;
  // 道具还可能被 original_<N> 引用：删除时一并清理（改名不动 original 编号）
  let origAlias = null;
  if (targetCat === 'item' && self) {
    try {
      const od = JSON.parse(self.data || '{}');
      if (od.original_item_id !== undefined && od.original_item_id !== null) origAlias = 'original_' + od.original_item_id;
    } catch { /* noop */ }
  }
  const isMatch = (v) => {
    if (v === undefined || v === null || v === '') return false;
    const s = String(v);
    if (s === oldKey) return true;
    return remove && origAlias !== null && s === origAlias;
  };
  const changed = [];
  for (const a of assets) {
    if (self && a.id === self.id) continue;
    let data;
    try { data = JSON.parse(a.data || '{}'); } catch { continue; }
    if (!data || typeof data !== 'object' || Array.isArray(data)) continue;
    const hits = [];
    for (const slot of slotsOf(a.category, data)) {
      if (slot.mode === 'scalar') {
        if (slot.target !== targetCat) continue;
        if (!isMatch(slot.get())) continue;
        slot.set(remove ? undefined : newKey);
        hits.push(slot.field);
      } else if (slot.mode === 'valueList') {
        if (slot.target !== targetCat) continue;
        const arr = slot.get();
        if (!Array.isArray(arr)) continue;
        const next = remove ? arr.filter((x) => !isMatch(x)) : arr.map((x) => (isMatch(x) ? newKey : x));
        if (next.length !== arr.length || next.some((x, i) => x !== arr[i])) {
          slot.set(next);
          hits.push(slot.field);
        }
      } else {
        const arr = slot.get();
        if (!Array.isArray(arr)) continue;
        let hit = false;
        if (remove) {
          const next = arr.filter((el) => !(slot.targetOf(el) === targetCat && isMatch(slot.valueOf(el))));
          if (next.length !== arr.length) { slot.set(next); hit = true; }
        } else {
          for (const el of arr) {
            if (slot.targetOf(el) === targetCat && isMatch(slot.valueOf(el))) { slot.applyValue(el, newKey); hit = true; }
          }
        }
        if (hit) hits.push(slot.field);
      }
    }
    if (hits.length) {
      db.prepare('UPDATE asset SET data = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(data), nowIso(), a.id);
      changed.push({ id: a.id, category: a.category, biz_key: a.biz_key, fields: hits });
    }
  }
  return changed;
}

// 引用图：谁引用谁。只记录能解析到具体资产的引用；
// 「按 kind 聚合」的引用（同一 kind 对应多个怪物）不建指向单个怪物的边。
export function collectEdges(project, db) {
  const assets = db.prepare('SELECT id, category, biz_key, data FROM asset WHERE project_id = ?').all(project.id);
  const byCat = new Map();
  for (const a of assets) {
    if (!byCat.has(a.category)) byCat.set(a.category, new Map());
    byCat.get(a.category).set(String(a.biz_key), a.id);
  }
  const idOf = (cat, key) => {
    const m = byCat.get(cat);
    return m ? (m.get(String(key)) || null) : null;
  };
  // kind → 怪物资产（kind 唯一对应一个怪物时才建边）
  const kindIndex = new Map();
  for (const a of assets) {
    if (a.category !== 'monster') continue;
    const k = monsterKind(a.biz_key);
    if (!kindIndex.has(k)) kindIndex.set(k, []);
    kindIndex.get(k).push(a.id);
  }
  const resolveMonster = (v) => {
    const exact = idOf('monster', v);
    if (exact) return exact;
    const ids = kindIndex.get(String(v));
    return ids && ids.length === 1 ? ids[0] : null;
  };
  // original_<N> → 道具
  const origIndex = new Map();
  for (const a of assets) {
    if (a.category !== 'item') continue;
    try {
      const od = JSON.parse(a.data || '{}');
      if (od.original_item_id !== undefined && od.original_item_id !== null) origIndex.set('original_' + od.original_item_id, a.id);
    } catch { /* noop */ }
  }
  const resolve = (target, value) => {
    if (target === 'monster') return resolveMonster(value);
    return idOf(target, value) || origIndex.get(String(value)) || null;
  };
  const edges = [];
  const seen = new Set();
  const push = (fromId, toId, relation, meta) => {
    if (!fromId || !toId || fromId === toId) return;
    const k = fromId + '>' + toId + '>' + relation;
    if (seen.has(k)) return;
    seen.add(k);
    edges.push({ from_id: fromId, to_id: toId, relation, meta: meta || {} });
  };
  for (const a of assets) {
    let data;
    try { data = JSON.parse(a.data || '{}'); } catch { continue; }
    if (!data || typeof data !== 'object' || Array.isArray(data)) continue;
    for (const slot of slotsOf(a.category, data)) {
      if (slot.mode === 'scalar') {
        const v = slot.get();
        if (v === undefined || v === null || v === '') continue;
        push(a.id, resolve(slot.target, v), slot.field, { value: String(v) });
      } else if (slot.mode === 'valueList') {
        for (const v of slot.get() || []) {
          if (v === undefined || v === null || v === '') continue;
          push(a.id, resolve(slot.target, v), slot.field, { value: String(v) });
        }
      } else {
        for (const el of slot.get() || []) {
          const t = slot.targetOf(el);
          const v = slot.valueOf(el);
          if (!t || v === undefined || v === null || v === '') continue;
          push(a.id, resolve(t, v), slot.field, { value: String(v), objective_kind: el.kind || '' });
        }
      }
    }
  }
  // 怪物 → 道具（经掉落表 / 卡池的间接引用）
  const tables = db.prepare('SELECT id, table_key FROM prob_table WHERE project_id = ?').all(project.id);
  const tableByKey = new Map(tables.map((t) => [String(t.table_key), t]));
  for (const a of assets) {
    if (a.category !== 'monster') continue;
    let data;
    try { data = JSON.parse(a.data || '{}'); } catch { continue; }
    for (const field of ['drop_table_id', 'card_pool']) {
      const key = data[field];
      if (!key) continue;
      const t = tableByKey.get(String(key));
      if (!t) continue;
      const entries = db.prepare('SELECT target_category, target_key FROM prob_entry WHERE project_id = ? AND table_id = ?').all(project.id, t.id);
      for (const e of entries) {
        if (e.target_category !== 'item') continue;
        push(a.id, idOf('item', e.target_key), field, { table_key: t.table_key, target_key: e.target_key });
      }
    }
  }
  return edges;
}

// 重建引用表（导入 / 资产增删改后调用）
// 整表重建放在一个事务里：逐行 autocommit 会把几千条边的写入放大成几千次落盘。
export function rebuildRelations(project, db) {
  const edges = collectEdges(project, db);
  let inTx = false;
  try { db.exec('BEGIN'); inTx = true; } catch { inTx = false; }
  try {
    db.prepare('DELETE FROM asset_relation WHERE project_id = ?').run(project.id);
    const ins = db.prepare('INSERT INTO asset_relation (id, project_id, from_id, to_id, relation, meta, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)');
    const ts = nowIso();
    for (const e of edges) {
      ins.run(newId('rel_'), project.id, e.from_id, e.to_id, e.relation, JSON.stringify(e.meta || {}), ts, ts);
    }
    if (inTx) db.exec('COMMIT');
  } catch (err) {
    if (inTx) { try { db.exec('ROLLBACK'); } catch { /* noop */ } }
    throw err;
  }
  return { count: edges.length };
}
