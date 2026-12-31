// domain.js — 领域只读视图（A-5 / AB-REQ-17）：合并投影 + 卡片 + facets + meta
// 契约：docs/并行开发分工-管理台卡片化-2026-12-30.md §4.1（冻结）
// 只读：不写文件、不建表、不改 asset 表结构、不缓存合并结果。
import express from 'express';
import { withProject } from './_ctx.js';
import { resolvePreview } from '../core/preview.js';
import { classifyItem, classifyItemSub, GROUP_LABEL, GROUPS, SUBGROUPS, TAXONOMY_VERSION } from '../core/taxonomy.js';
import { classifyMonster, classifyBatch, MONSTER_GROUP_LABEL } from '../core/monsterTaxonomy.js';
import { monsterKind } from '../core/relations.js';
import { getMapThumbData } from '../core/thumbData.js';

const r = express.Router();

// ─── 基础工具 ───
function parseRows(db, projectId, categories) {
  const marks = categories.map(() => '?').join(',');
  const rows = db.prepare(`SELECT id, category, biz_key, name, subtype, status, data, updated_at
                           FROM asset WHERE project_id = ? AND category IN (${marks})
                           ORDER BY category, biz_key`).all(projectId, ...categories);
  return rows.map((row) => {
    let data = {};
    try { data = JSON.parse(row.data || '{}'); } catch { /* noop */ }
    return { ...row, data };
  });
}

function mediaFileUrl(projectId, rel) {
  if (!rel) return '';
  let u = `/api/media/file?path=${encodeURIComponent(rel)}&project=${encodeURIComponent(projectId)}`;
  const token = process.env.ASSETBOARD_TOKEN || '';
  if (token) u += `&token=${encodeURIComponent(token)}`;
  return u;
}

function previewImage(project, projectId, category, data) {
  const pv = resolvePreview(project.path, category, data);
  if (pv && !pv.missing && pv.path) {
    return { url: mediaFileUrl(projectId, pv.path), missing: false, reason: '', source: pv.source || '' };
  }
  return { url: '', missing: true, reason: (pv && pv.reason) || 'no_image', source: 'placeholder' };
}

function firstDefined(...vals) {
  for (const v of vals) if (v !== undefined && v !== null && v !== '') return v;
  return undefined;
}

function getStat(data, key) {
  if (!data || typeof data !== 'object') return undefined;
  const flat = data[`stats.${key}`];
  if (flat !== undefined && flat !== null) return flat;
  if (data.stats && typeof data.stats === 'object' && data.stats[key] !== undefined) return data.stats[key];
  return data[key];
}

function numOrUndef(v) {
  if (v === undefined || v === null || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

function fmtRange(a, b) {
  const na = numOrUndef(a);
  const nb = numOrUndef(b);
  if (na === undefined && nb === undefined) return undefined;
  return `${na ?? 0}–${nb ?? 0}`;
}

function fmtVal(v) {
  if (v === undefined || v === null || v === '') return '';
  return String(v);
}

function mergeData(primary, secondary) {
  const out = { ...(secondary || {}) };
  for (const [k, v] of Object.entries(primary || {})) {
    if (v === undefined || v === null || v === '') continue;
    out[k] = v;
  }
  return out;
}

function cmpBizKey(a, b) {
  const na = Number(a), nb = Number(b);
  if (Number.isFinite(na) && Number.isFinite(nb) && String(a).trim() !== '' && String(b).trim() !== '') return na - nb;
  return String(a).localeCompare(String(b));
}

function applySort(list, sort, keyOf = (x) => x.biz_key, titleOf = (x) => x.title) {
  const s = String(sort || '');
  const out = [...list];
  if (s === 'title' || s === 'title_desc') {
    out.sort((a, b) => String(titleOf(a) || '').localeCompare(String(titleOf(b) || ''), 'zh-CN'));
    if (s === 'title_desc') out.reverse();
  } else if (s === 'biz_key_desc') {
    out.sort((a, b) => cmpBizKey(keyOf(b), keyOf(a)));
  } else if (s === 'updated' || s === 'updated_desc') {
    out.sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
  } else {
    out.sort((a, b) => cmpBizKey(keyOf(a), keyOf(b)));
  }
  return out;
}

function paginate(req, list) {
  const limit = Math.min(Math.max(Number(req.query.limit || 60) || 60, 1), 200);
  const page = Math.max(Number(req.query.page || 1) || 1, 1);
  const start = (page - 1) * limit;
  return { items: list.slice(start, start + limit), total: list.length, page, limit };
}

function matchQ(q, fields) {
  if (!q) return true;
  const needle = String(q).toLowerCase();
  return fields.some((f) => String(f ?? '').toLowerCase().includes(needle));
}

// ─── 道具卡片 stats（评审 §2 Q3 表） ───
function itemStats(group, data) {
  const out = [];
  const push = (label, value) => {
    if (value === undefined || value === null || value === '') return;
    out.push({ label, value: String(value) });
  };
  const needLevel = () => firstDefined(data.required_amount, data.required_level);
  const klass = () => firstDefined(data.required_class, data.char_class);

  if (group === 'potion') {
    const hp = firstDefined(data.heal_amount, getStat(data, 'heal_hp'), getStat(data, 'max_health'));
    const mp = firstDefined(data.mana_amount, data.heal_mp, getStat(data, 'max_mp'));
    const parts = [];
    if (numOrUndef(hp) > 0) parts.push(`+${hp} HP`);
    if (numOrUndef(mp) > 0) parts.push(`+${mp} MP`);
    if (parts.length) push('回复量', parts.join(' / '));
    push('需求等级', needLevel());
    push('价格', data.price);
    push('堆叠', data.max_stack);
  } else if (group === 'consumable') {
    push('效果', data.use_effect || data.item_type);
    push('堆叠', data.max_stack);
    push('价格', data.price);
    push('需求等级', needLevel());
  } else if (group === 'weapon') {
    push('攻击', fmtRange(getStat(data, 'min_dc'), getStat(data, 'max_dc')));
    push('需求等级', needLevel());
    push('职业', klass());
    push('价格', data.price);
  } else if (['armor', 'helmet', 'accessory', 'belt_boots'].includes(group)) {
    push('防御', fmtRange(getStat(data, 'ac_min'), getStat(data, 'ac_max')));
    push('魔防', fmtRange(getStat(data, 'mac_min'), getStat(data, 'mac_max')));
    push('需求等级', needLevel());
    push('职业', klass());
  } else if (group === 'skillbook') {
    push('学习技能', firstDefined(data.learns_skill, data.display_name, data.name));
    push('等级', firstDefined(data.learn_level, needLevel()));
    push('职业', klass());
    push('价格', data.price);
  } else if (group === 'material') {
    push('堆叠', data.max_stack);
    push('价格', data.price);
    push('类型', data.item_type);
  } else {
    push('类型', data.item_type);
    push('价格', data.price);
    push('堆叠', data.max_stack);
    push('需求等级', needLevel());
  }
  // 保证 2–4 项：不足时用通用字段补齐
  if (out.length < 2) {
    if (out.every((s) => s.label !== '价格')) push('价格', data.price);
    if (out.length < 2 && out.every((s) => s.label !== '堆叠')) push('堆叠', data.max_stack);
    if (out.length < 2 && out.every((s) => s.label !== '编号')) push('编号', data.item_id || data.biz_key);
  }
  return out.slice(0, 4);
}

// ─── 道具合并索引 ───
function buildItemEntries(project, db) {
  const rows = parseRows(db, project.id, ['original_item', 'item']);
  const rRows = rows.filter((x) => x.category === 'original_item');
  const dRows = rows.filter((x) => x.category === 'item');

  // Demo 层按 original_item_id 关联 R 层（published 优先）
  const demoByOrig = new Map();
  const demoOnly = [];
  for (const d of dRows) {
    const oid = d.data.original_item_id;
    if (oid !== undefined && oid !== null && oid !== '') {
      const key = String(oid);
      const prev = demoByOrig.get(key);
      if (!prev || (d.status === 'published' && prev.status !== 'published')) demoByOrig.set(key, d);
    } else {
      demoOnly.push(d);
    }
  }
  // 指向不存在 R 层的 Demo 条目按 Demo-only 处理（不丢数据）
  const rKeys = new Set(rRows.map((x) => String(x.biz_key)));
  const linkedDemo = new Map();
  for (const [key, d] of demoByOrig.entries()) {
    if (rKeys.has(key)) linkedDemo.set(key, d);
    else demoOnly.push(d);
  }

  const entries = [];
  for (const rRow of rRows) {
    const demo = linkedDemo.get(String(rRow.biz_key)) || null;
    const merged = demo ? mergeData(rRow.data, demo.data) : rRow.data;
    const cls = classifyItem('original_item', rRow.data);
    const sub = classifyItemSub(cls.group, rRow.data);
    let image = previewImage(project, project.id, 'original_item', rRow.data);
    if (image.missing && demo) {
      const dImg = previewImage(project, project.id, 'item', demo.data);
      if (!dImg.missing) image = dImg;
      else if (!image.reason || image.reason === 'no_image') image = dImg;
    }
    entries.push({
      uid: `ri:${rRow.biz_key}`,
      kind: 'item',
      title: rRow.data.display_name || rRow.name || rRow.biz_key,
      biz_key: rRow.biz_key,
      source: demo ? 'merged' : 'runtime',
      source_category: 'original_item',
      asset_id: rRow.id,
      linked_asset_id: demo ? demo.id : null,
      group: cls.group,
      group_label: cls.group_label,
      sub: sub.sub,
      sub_label: sub.sub_label,
      tags: cls.tags,
      image,
      status: rRow.status,
      updated_at: rRow.updated_at,
      _data: merged,
      _primary: rRow,
      _linked: demo,
      _search: [rRow.data.display_name, rRow.name, rRow.biz_key, rRow.data.description, merged.description, cls.group_label].join(' '),
    });
  }
  for (const d of demoOnly) {
    const cls = classifyItem('item', d.data);
    const sub = classifyItemSub(cls.group, d.data);
    entries.push({
      uid: `di:${d.biz_key}`,
      kind: 'item',
      title: d.data.display_name || d.name || d.biz_key,
      biz_key: d.biz_key,
      source: 'demo',
      source_category: 'item',
      asset_id: d.id,
      linked_asset_id: null,
      group: cls.group,
      group_label: cls.group_label,
      sub: sub.sub,
      sub_label: sub.sub_label,
      tags: cls.tags,
      image: previewImage(project, project.id, 'item', d.data),
      status: d.status,
      updated_at: d.updated_at,
      _data: d.data,
      _primary: d,
      _linked: null,
      _search: [d.data.display_name, d.name, d.biz_key, d.data.description, cls.group_label].join(' '),
    });
  }
  return { entries, rRows, dRows };
}

function itemCard(e) {
  const badges = [];
  if (e.source === 'demo') badges.push({ label: '演示', type: 'info' });
  return {
    uid: e.uid,
    kind: 'item',
    title: e.title,
    subtitle: `#${e.biz_key} · ${e.group_label}${e.sub_label ? ' · ' + e.sub_label : ''}`,
    group: e.group,
    group_label: e.group_label,
    sub: e.sub || '',
    sub_label: e.sub_label || '',
    source: e.source,
    source_category: e.source_category,
    asset_id: e.asset_id,
    linked_asset_id: e.linked_asset_id,
    biz_key: e.biz_key,
    image: e.image,
    badges,
    stats: itemStats(e.group, e._data),
    status: e.status,
    tags: e.tags,
  };
}

function itemFacets(entries) {
  const groupCounts = new Map();
  const subCounts = new Map();
  const sources = { runtime: 0, merged: 0, demo: 0 };
  let missing = 0;
  for (const e of entries) {
    groupCounts.set(e.group, (groupCounts.get(e.group) || 0) + 1);
    if (e.sub) {
      const k = `${e.group}:${e.sub}`;
      subCounts.set(k, (subCounts.get(k) || 0) + 1);
    }
    if (sources[e.source] !== undefined) sources[e.source] += 1;
    if (e.image && e.image.missing) missing += 1;
  }
  const groups = [{ key: 'all', label: '全部', count: entries.length }];
  const subgroups = {};
  for (const g of GROUPS) {
    if (g.key === 'all') continue;
    if (groupCounts.has(g.key)) {
      groups.push({ key: g.key, label: g.label, count: groupCounts.get(g.key) });
      const list = (SUBGROUPS[g.key] || [])
        .map((s) => ({ key: s.key, label: s.label, count: subCounts.get(`${g.key}:${s.key}`) || 0 }))
        .filter((s) => s.count > 0);
      if (list.length) subgroups[g.key] = list;
    }
  }
  return { groups, subgroups, sources, missing_image: missing };
}

function itemsMeta(rRows, dRows) {
  return {
    imported: rRows.length + dRows.length > 0,
    categories: { original_item: rRows.length, item: dRows.length },
    taxonomy_version: TAXONOMY_VERSION,
  };
}

// ─── 道具列表 / 详情 ───
r.get('/items', (req, res) => withProject(req, res, (project, db) => {
  const { entries, rRows, dRows } = buildItemEntries(project, db);
  const { group, sub, q, source, missing, asset_id: assetId, sort } = req.query;

  // facets 基于 q + missing 过滤后的集合（group/source 筛选前）
  let base = entries;
  if (q) base = base.filter((e) => matchQ(q, [e._search]));
  if (missing === '1' || missing === 'true') base = base.filter((e) => e.image && e.image.missing);
  const facets = itemFacets(base);

  let list = base;
  if (group && group !== 'all') list = list.filter((e) => e.group === String(group));
  if (sub) list = list.filter((e) => e.sub === String(sub));
  if (source) list = list.filter((e) => e.source === String(source));
  if (assetId) list = list.filter((e) => e.asset_id === String(assetId) || e.linked_asset_id === String(assetId));
  list = applySort(list, sort);

  const pg = paginate(req, list);
  return {
    items: pg.items.map(itemCard),
    total: pg.total,
    page: pg.page,
    limit: pg.limit,
    facets,
    meta: itemsMeta(rRows, dRows),
  };
}));

r.get('/items/:uid', (req, res) => withProject(req, res, (project, db) => {
  const uid = String(req.params.uid || '');
  const { entries } = buildItemEntries(project, db);
  const e = entries.find((x) => x.uid === uid);
  if (!e) return undefined;
  let set = null;
  const sid = firstDefined(e._primary.data.set_id, e._linked && e._linked.data.set_id);
  if (sid !== undefined && Number(sid) !== 0) {
    const s = db.prepare("SELECT biz_key, name, data FROM asset WHERE project_id = ? AND category = 'equip_set' AND biz_key = ?")
      .get(project.id, String(sid));
    if (s) {
      let sd = {};
      try { sd = JSON.parse(s.data || '{}'); } catch { /* noop */ }
      set = { set_id: String(s.biz_key), name: sd.name || s.name || '' };
    }
  }
  const shape = (row) => row ? {
    asset_id: row.id, category: row.category, biz_key: row.biz_key, data: row.data, status: row.status,
  } : null;
  return {
    uid: e.uid,
    kind: 'item',
    source: e.source,
    asset_id: e.asset_id,
    linked_asset_id: e.linked_asset_id,
    group: e.group,
    group_label: e.group_label,
    sub: e.sub || '',
    sub_label: e.sub_label || '',
    tags: e.tags,
    card: itemCard(e),
    primary: shape(e._primary),
    linked: shape(e._linked),
    set,
  };
}));

// ─── 怪物合并索引 ───
function monsterStats(data) {
  const out = [];
  const push = (label, value) => {
    if (value === undefined || value === null || value === '') return;
    out.push({ label, value: String(value) });
  };
  push('等级', firstDefined(data.level, data.min_level));
  push('HP', firstDefined(getStat(data, 'max_health'), data.max_health));
  push('经验', firstDefined(data.experience, data.exp_reward));
  push('攻击', fmtRange(getStat(data, 'min_dc'), getStat(data, 'max_dc')));
  push('防御', fmtRange(getStat(data, 'ac_min'), getStat(data, 'ac_max')));
  if (out.length < 2) push('类型', firstDefined(data.element, data.monster_id));
  return out.slice(0, 5);
}

function buildMonsterEntries(project, db) {
  const rows = parseRows(db, project.id, ['original_monster', 'monster']);
  const rRows = rows.filter((x) => x.category === 'original_monster');
  const dRows = rows.filter((x) => x.category === 'monster');
  const demoByOrig = new Map();
  const demoOnly = [];
  for (const d of dRows) {
    const oid = d.data.original_monster_id;
    if (oid !== undefined && oid !== null && oid !== '') {
      const key = String(oid);
      const prev = demoByOrig.get(key);
      if (!prev || (d.status === 'published' && prev.status !== 'published')) demoByOrig.set(key, d);
    } else {
      demoOnly.push(d);
    }
  }
  const rKeys = new Set(rRows.map((x) => String(x.biz_key)));
  const linkedDemo = new Map();
  for (const [key, d] of demoByOrig.entries()) {
    if (rKeys.has(key)) linkedDemo.set(key, d);
    else demoOnly.push(d);
  }
  const entries = [];
  for (const rRow of rRows) {
    const demo = linkedDemo.get(String(rRow.biz_key)) || null;
    const merged = demo ? mergeData(rRow.data, demo.data) : rRow.data;
    let image = previewImage(project, project.id, 'original_monster', rRow.data);
    if (image.missing && demo) {
      const dImg = previewImage(project, project.id, 'monster', demo.data);
      if (!dImg.missing) image = dImg;
    }
    entries.push({
      uid: `rm:${rRow.biz_key}`,
      kind: 'monster',
      title: rRow.data.display_name || rRow.name || rRow.biz_key,
      biz_key: rRow.biz_key,
      source: demo ? 'merged' : 'runtime',
      source_category: 'original_monster',
      asset_id: rRow.id,
      linked_asset_id: demo ? demo.id : null,
      image,
      status: rRow.status,
      updated_at: rRow.updated_at,
      is_boss: !!merged.is_boss,
      level: numOrUndef(firstDefined(merged.level, merged.min_level)),
      _data: merged,
      _primary: rRow,
      _linked: demo,
      _search: [rRow.data.display_name, rRow.name, rRow.biz_key, merged.name].join(' '),
    });
  }
  for (const d of demoOnly) {
    entries.push({
      uid: `dm:${d.biz_key}`,
      kind: 'monster',
      title: d.data.display_name || d.name || d.biz_key,
      biz_key: d.biz_key,
      source: 'demo',
      source_category: 'monster',
      asset_id: d.id,
      linked_asset_id: null,
      image: previewImage(project, project.id, 'monster', d.data),
      status: d.status,
      updated_at: d.updated_at,
      is_boss: !!d.data.is_boss,
      level: numOrUndef(firstDefined(d.data.level, d.data.min_level)),
      _data: d.data,
      _primary: d,
      _linked: null,
      _search: [d.data.display_name, d.name, d.biz_key].join(' '),
    });
  }
  return { entries, rRows, dRows };
}

function monsterCard(e) {
  const badges = [];
  if (e.source === 'demo') badges.push({ label: '演示', type: 'info' });
  if (e.is_boss) badges.push({ label: 'BOSS', type: 'danger' });
  const cls = classifyMonster(e._data);
  if (cls.class === 'elite') badges.push({ label: '精英', type: 'warning' });
  else if (cls.class === 'normal' && !e.is_boss) badges.push({ label: '普通', type: 'info' });
  return {
    uid: e.uid,
    kind: 'monster',
    title: e.title,
    subtitle: `#${e.biz_key}${e.level !== undefined ? ` · Lv${e.level}` : ''}`,
    group: 'monster',
    group_label: '怪物',
    source: e.source,
    source_category: e.source_category,
    asset_id: e.asset_id,
    linked_asset_id: e.linked_asset_id,
    biz_key: e.biz_key,
    image: e.image,
    badges,
    stats: monsterStats(e._data),
    status: e.status,
    monster_class: cls.class,
    tags: ['monster', ...(e.is_boss ? ['boss'] : []), cls.class],
  };
}

r.get('/monsters', (req, res) => withProject(req, res, (project, db) => {
  const { entries, rRows, dRows } = buildMonsterEntries(project, db);
  const { boss, q, source, missing, asset_id: assetId, sort, cls } = req.query;

  let base = entries;
  if (q) base = base.filter((e) => matchQ(q, [e._search]));
  if (missing === '1' || missing === 'true') base = base.filter((e) => e.image && e.image.missing);

  const sources = { runtime: 0, merged: 0, demo: 0 };
  let missingCount = 0;
  let bossCount = 0;
  for (const e of base) {
    if (sources[e.source] !== undefined) sources[e.source] += 1;
    if (e.image && e.image.missing) missingCount += 1;
    if (e.is_boss) bossCount += 1;
  }
  const classCounts = classifyBatch(base);
  const facets = {
    groups: [
      { key: 'all', label: '全部', count: base.length },
      { key: 'normal', label: '普通', count: classCounts.normal },
      { key: 'elite', label: '精英', count: classCounts.elite },
      { key: 'boss', label: 'BOSS', count: classCounts.boss },
    ],
    sources, missing_image: missingCount, boss: bossCount,
    monster_classes: classCounts,
  };

  let list = base;
  if (boss === '1' || boss === 'true') list = list.filter((e) => e.is_boss);
  if (source) list = list.filter((e) => e.source === String(source));
  if (assetId) list = list.filter((e) => e.asset_id === String(assetId) || e.linked_asset_id === String(assetId));
  if (cls) list = list.filter((e) => classifyMonster(e._data).class === String(cls));
  list = applySort(list, sort);

  const pg = paginate(req, list);
  return {
    items: pg.items.map(monsterCard),
    total: pg.total,
    page: pg.page,
    limit: pg.limit,
    facets,
    meta: {
      imported: rRows.length + dRows.length > 0,
      categories: { original_monster: rRows.length, monster: dRows.length },
      taxonomy_version: TAXONOMY_VERSION,
    },
  };
}));

function buildMonsterMaps(project, db, entry) {
  const maps = parseRows(db, project.id, ['map']);
  const kind = monsterKind(entry.biz_key);
  const origId = entry.source_category === 'original_monster' ? Number(entry.biz_key) : null;
  const out = [];
  const seen = new Set();
  for (const m of maps) {
    const regions = normalizeRegions(m.data);
    for (const reg of regions) {
      const pool = Array.isArray(reg && reg.pool) ? reg.pool : [];
      const hit = pool.some((p) => {
        if (!p) return false;
        if (origId !== null && p.monster_id !== undefined && Number(p.monster_id) === origId) return true;
        return String(p.kind || '') === kind || String(p.kind || '') === String(entry.biz_key);
      });
      if (!hit) continue;
      const region = reg.region_description || reg.region_id || '';
      const key = `${m.id}|${region}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        asset_id: m.id,
        map_id: m.data.map_id || m.biz_key,
        title: m.data.title_text || m.name || m.biz_key,
        region,
      });
    }
  }
  return out;
}

r.get('/monsters/:uid', (req, res) => withProject(req, res, (project, db) => {
  const uid = String(req.params.uid || '');
  const { entries } = buildMonsterEntries(project, db);
  const e = entries.find((x) => x.uid === uid);
  if (!e) return undefined;

  let dropGroup = null;
  if (e.source_category === 'original_monster') {
    const drops = db.prepare("SELECT biz_key, data FROM asset WHERE project_id = ? AND category = 'original_drop' AND biz_key LIKE ?")
      .all(project.id, `${e.biz_key}#%`);
    if (drops.length) {
      const parsed = drops.map((d) => {
        let dd = {};
        try { dd = JSON.parse(d.data || '{}'); } catch { /* noop */ }
        return { drop_set: dd.drop_set, rows: Array.isArray(dd.drops) ? dd.drops : [] };
      });
      parsed.sort((a, b) => Number(a.drop_set ?? 0) - Number(b.drop_set ?? 0));
      const zero = parsed.find((x) => Number(x.drop_set) === 0);
      const pick = zero || parsed[0];
      dropGroup = { drop_set: pick.drop_set ?? 0, rows: pick.rows };
    }
  }
  const shape = (row) => row ? {
    asset_id: row.id, category: row.category, biz_key: row.biz_key, data: row.data, status: row.status,
  } : null;
  return {
    uid: e.uid,
    kind: 'monster',
    source: e.source,
    asset_id: e.asset_id,
    linked_asset_id: e.linked_asset_id,
    card: monsterCard(e),
    primary: shape(e._primary),
    linked: shape(e._linked),
    drop_group: dropGroup,
    maps: buildMonsterMaps(project, db, e),
  };
}));

// ─── 套装 ───
function setCard(project, projectId, row, members) {
  const data = row.data || {};
  const membersArr = Array.isArray(data.members) ? data.members : [];
  const bonuses = Array.isArray(data.bonuses) ? data.bonuses : [];
  // 首件图标：取第一个成员的 R 层道具图标
  let image = { url: '', missing: true, reason: 'no_icon' };
  // 成员预览（最多 6 个成员图标九宫格）
  const memberPreview = [];
  const missingMembers = [];
  for (const m of membersArr.slice(0, 6)) {
    const id = m && m.item_id !== undefined ? String(m.item_id) : '';
    if (!id) { memberPreview.push({ url: '', missing: true, name: '' }); missingMembers.push(m); continue; }
    const target = members.get(id);
    const img = target ? previewImage(project, projectId, 'original_item', target.data) : { url: '', missing: true, reason: 'no_icon' };
    memberPreview.push({
      url: img.url || '',
      missing: img.missing,
      name: (m && m.name) || (target && (target.data.display_name || target.name)) || '',
      item_id: m && m.item_id !== undefined ? m.item_id : null,
    });
    if (img.missing) missingMembers.push(m);
    if (!image.missing && !image.url) image = img;
  }
  const stats = [
    { label: '部件数', value: String(membersArr.length) },
    { label: '加成条数', value: String(bonuses.length) },
  ];
  const classes = [...new Set(bonuses.map((b) => b && b.class).filter((c) => c && c !== 'all'))];
  if (classes.length) stats.push({ label: '职业', value: classes.join(' / ') });
  const badges = [];
  if (missingMembers.length) badges.push({ label: '缺成员', type: 'danger' });
  return {
    uid: `set:${row.biz_key}`,
    kind: 'set',
    title: data.name || row.name || row.biz_key,
    subtitle: `#${row.biz_key} · 套装`,
    group: 'set',
    group_label: '套装',
    source: 'runtime',
    source_category: 'equip_set',
    asset_id: row.id,
    linked_asset_id: null,
    biz_key: row.biz_key,
    image,
    member_preview: memberPreview,
    badges,
    stats,
    status: row.status,
    tags: ['set'],
  };
}

r.get('/sets', (req, res) => withProject(req, res, (project, db) => {
  const rows = parseRows(db, project.id, ['equip_set']);
  const rItems = parseRows(db, project.id, ['original_item']);
  const members = new Map(rItems.map((x) => [String(x.biz_key), x]));
  const { q, asset_id: assetId, sort } = req.query;
  let list = rows;
  if (q) list = list.filter((x) => matchQ(q, [[x.data.name, x.name, x.biz_key].join(' ')]));
  if (assetId) list = list.filter((x) => x.id === String(assetId));
  const cards = list.map((row) => setCard(project, project.id, row, members));
  const sorted = applySort(cards, sort);
  const pg = paginate(req, sorted);
  const missing = cards.filter((c) => c.image && c.image.missing).length;
  return {
    items: pg.items,
    total: pg.total,
    page: pg.page,
    limit: pg.limit,
    facets: {
      groups: [{ key: 'all', label: '全部', count: cards.length }],
      sources: { runtime: cards.length, merged: 0, demo: 0 },
      missing_image: missing,
    },
  };
}));

r.get('/sets/:setId', (req, res) => withProject(req, res, (project, db) => {
  const setId = String(req.params.setId || '');
  const row = db.prepare("SELECT id, biz_key, name, status, data FROM asset WHERE project_id = ? AND category = 'equip_set' AND biz_key = ?")
    .get(project.id, setId);
  if (!row) return undefined;
  let data = {};
  try { data = JSON.parse(row.data || '{}'); } catch { /* noop */ }
  const rowObj = { ...row, data };
  const rItems = parseRows(db, project.id, ['original_item']);
  const rMap = new Map(rItems.map((x) => [String(x.biz_key), x]));
  const members = (Array.isArray(data.members) ? data.members : []).map((m) => {
    const itemId = m && m.item_id !== undefined ? String(m.item_id) : '';
    const target = rMap.get(itemId);
    const image = target
      ? previewImage(project, project.id, 'original_item', target.data)
      : { url: '', missing: true, reason: 'no_icon' };
    return {
      item_id: m && m.item_id !== undefined ? m.item_id : null,
      name: (m && m.name) || (target && (target.data.display_name || target.name)) || '',
      item_type: (m && m.item_type) || '',
      uid: itemId ? `ri:${itemId}` : '',
      image,
    };
  });
  return {
    set_id: row.biz_key,
    name: data.name || row.name || '',
    card: setCard(project, project.id, rowObj, rMap),
    members,
    bonuses: Array.isArray(data.bonuses) ? data.bonuses : [],
    required_item_ids: Array.isArray(data.required_item_ids) ? data.required_item_ids : [],
  };
}));

// ─── 地图聚合 ───
// 把旧表 spawn_points 归一成 regions 形状（4 张旧地图使用 spawn_points[].kinds[]）
function normalizeRegions(data) {
  const regions = Array.isArray(data && data.spawn_regions) ? data.spawn_regions : [];
  if (regions.length) return regions;
  const sp = Array.isArray(data && data.spawn_points) ? data.spawn_points : [];
  return sp.map((p) => ({
    is_boss_region: !!p.is_boss,
    region_description: p.drop_set || '',
    pool: (Array.isArray(p.kinds) ? p.kinds : []).map((k) => ({
      kind: k.kind,
      live_cap: p.max_alive ?? 0,
      level_min: p.level_min,
      level_max: p.level_max,
      is_boss: !!p.is_boss,
    })),
  }));
}

function computeMapSummary(data, kindNameMap) {
  const regions = normalizeRegions(data);
  const kindAgg = new Map();
  let totalCap = 0;
  let lvMin = null;
  let lvMax = null;
  let hasBoss = false;
  for (const reg of regions) {
    if (!reg) continue;
    const pool = Array.isArray(reg.pool) ? reg.pool : [];
    if (reg.is_boss_region) hasBoss = true;
    const regionKinds = new Set();
    for (const p of pool) {
      if (!p) continue;
      const kind = String(p.kind || '');
      if (!kind) continue;
      const cap = numOrUndef(p.live_cap) ?? 0;
      totalCap += cap;
      const lmin = numOrUndef(p.level_min);
      const lmax = numOrUndef(p.level_max);
      if (lmin !== undefined) lvMin = lvMin === null ? lmin : Math.min(lvMin, lmin);
      if (lmax !== undefined) lvMax = lvMax === null ? lmax : Math.max(lvMax, lmax);
      const isBoss = !!p.is_boss;
      if (isBoss) hasBoss = true;
      let agg = kindAgg.get(kind);
      if (!agg) { agg = { kind, display_name: (kindNameMap && kindNameMap[kind]) || '', regions: 0, total_cap: 0, lv_min: null, lv_max: null, is_boss: false }; kindAgg.set(kind, agg); }
      if (!regionKinds.has(kind)) { agg.regions += 1; regionKinds.add(kind); }
      agg.total_cap += cap;
      if (lmin !== undefined) agg.lv_min = agg.lv_min === null ? lmin : Math.min(agg.lv_min, lmin);
      if (lmax !== undefined) agg.lv_max = agg.lv_max === null ? lmax : Math.max(agg.lv_max, lmax);
      if (isBoss) agg.is_boss = true;
    }
  }
  const byKind = [...kindAgg.values()].sort((a, b) => b.total_cap - a.total_cap || b.regions - a.regions || a.kind.localeCompare(b.kind));
  const topKinds = byKind.slice(0, 3).map((k) => ({ kind: k.kind, display_name: k.display_name, regions: k.regions, cap: k.total_cap }));
  return {
    summary: {
      regions: regions.length,
      kinds: kindAgg.size,
      total_cap: totalCap,
      lv_min: lvMin,
      lv_max: lvMax,
      has_boss: hasBoss,
      top_kinds: topKinds,
    },
    by_kind: byKind,
  };
}

// 安全区口径：顶层 is_safe_zone 或任一刷怪区/刷怪点标记 is_safe（实测 .tres 顶层均为 false，仅区域级为 true）
function isSafeZone(data) {
  if (!data || typeof data !== 'object') return false;
  if (data.is_safe_zone === true) return true;
  if ((Array.isArray(data.spawn_regions) ? data.spawn_regions : []).some((r) => r && r.is_safe === true)) return true;
  if ((Array.isArray(data.spawn_points) ? data.spawn_points : []).some((p) => p && p.is_safe === true)) return true;
  return false;
}

function mapCard(project, projectId, row, kindNameMap) {
  const data = row.data || {};
  const { summary } = computeMapSummary(data, kindNameMap);
  const safe = isSafeZone(data);
  const badges = [];
  if (safe) badges.push({ label: '安全区', type: 'success' });
  if (summary.has_boss) badges.push({ label: 'BOSS', type: 'danger' });
  const stats = [];
  if (summary.regions === 0) {
    stats.push({ label: '刷怪', value: '无刷怪区' });
    if (data.level_req !== undefined && data.level_req !== null) stats.push({ label: '等级要求', value: `Lv ${data.level_req}` });
  } else {
    if (summary.lv_min !== null) stats.push({ label: '等级段', value: `Lv ${summary.lv_min}–${summary.lv_max ?? summary.lv_min}` });
    else if (data.level_req !== undefined && data.level_req !== null) stats.push({ label: '等级要求', value: `Lv ${data.level_req}` });
    stats.push({ label: '怪种数', value: String(summary.kinds) });
    stats.push({ label: '区域数', value: String(summary.regions) });
    stats.push({ label: 'BOSS', value: summary.has_boss ? '有' : '无' });
  }
  return {
    uid: `map:${row.biz_key}`,
    kind: 'map',
    title: data.title_text || row.name || row.biz_key,
    subtitle: `#${row.biz_key}${data.map_pack_id ? ` · 包 ${data.map_pack_id}` : ''}`,
    group: 'map',
    group_label: '地图',
    source: 'runtime',
    source_category: 'map',
    asset_id: row.id,
    linked_asset_id: null,
    biz_key: row.biz_key,
    image: previewImage(project, projectId, 'map', data),
    badges,
    stats: stats.slice(0, 4),
    status: row.status,
    tags: ['map', ...(safe ? ['safe'] : []), ...(summary.has_boss ? ['boss'] : [])],
  };
}

// 构建 kind → display_name 映射（从 original_monster 数据）
function buildKindNameMap(db, projectId) {
  const rows = db.prepare("SELECT biz_key, data FROM asset WHERE project_id = ? AND category = 'original_monster'").all(projectId);
  const map = {};
  for (const r of rows) {
    let d = {};
    try { d = JSON.parse(r.data || '{}'); } catch { /* noop */ }
    const kind = monsterKind(r.biz_key);
    if (kind && d.display_name) map[kind] = d.display_name;
    if (r.biz_key && d.display_name) map[r.biz_key] = d.display_name;
  }
  return map;
}

r.get('/maps', (req, res) => withProject(req, res, (project, db) => {
  const rows = parseRows(db, project.id, ['map']);
  // P2-2：聚合 R 层 original_map（不重新导入）
  const origMapRows = parseRows(db, project.id, ['original_map']);
  const kindNameMap = buildKindNameMap(db, project.id);
  const { q, safe, boss, lv, asset_id: assetId, sort } = req.query;
  const prepared = rows.map((row) => ({ row, card: mapCard(project, project.id, row, kindNameMap), agg: computeMapSummary(row.data, kindNameMap), source: 'runtime' }));
  // R 层地图卡片（简化：从 original_map 数据生成）
  for (const row of origMapRows) {
    const data = row.data || {};
    const summary = computeMapSummary(data, kindNameMap);
    const card = {
      uid: `omap:${row.biz_key}`,
      kind: 'map',
      title: data.display_name || data.name || row.name || row.biz_key,
      subtitle: `#${row.biz_key} · 原版`,
      group: 'map',
      group_label: '地图',
      source: 'runtime',
      source_category: 'original_map',
      asset_id: row.id,
      linked_asset_id: null,
      biz_key: row.biz_key,
      image: { url: '', missing: true, reason: 'no_atlas', source: 'placeholder' },
      badges: [{ label: '原版', type: 'info' }],
      stats: [
        { label: '区域数', value: String(summary.summary.regions) },
        { label: '怪种数', value: String(summary.summary.kinds) },
      ].filter((s) => s.value !== '0'),
      status: row.status,
      tags: ['map', 'original_map'],
    };
    prepared.push({ row, card, agg: summary, source: 'original_map' });
  }
  let base = prepared;
  if (q) base = base.filter((x) => matchQ(q, [[x.row.data.title_text, x.row.name, x.row.biz_key, x.row.data.map_id].join(' ')]));
  if (assetId) base = base.filter((x) => x.row.id === String(assetId));

  let missing = 0, safeCount = 0, bossCount = 0;
  for (const x of base) {
    if (x.card.image && x.card.image.missing) missing += 1;
    if (isSafeZone(x.row.data)) safeCount += 1;
    if (x.agg.summary.has_boss) bossCount += 1;
  }
  const facets = {
    groups: [{ key: 'all', label: '全部', count: base.length }],
    sources: { runtime: base.length, merged: 0, demo: 0 },
    missing_image: missing,
    safe: safeCount,
    boss: bossCount,
  };

  let list = base;
  if (safe === '1' || safe === 'true') list = list.filter((x) => isSafeZone(x.row.data));
  if (boss === '1' || boss === 'true') list = list.filter((x) => x.agg.summary.has_boss);
  if (lv) {
    const m = String(lv).match(/^\s*(\d+)\s*-\s*(\d+)\s*$/);
    if (m) {
      const lo = Number(m[1]), hi = Number(m[2]);
      list = list.filter((x) => {
        const s = x.agg.summary;
        const a = s.lv_min !== null ? s.lv_min : numOrUndef(x.row.data.level_req);
        const b = s.lv_max !== null ? s.lv_max : numOrUndef(x.row.data.level_req);
        if (a === undefined || a === null || b === undefined || b === null) return false;
        return a <= hi && b >= lo;
      });
    }
  }
  let cards = list.map((x) => x.card);
  cards = applySort(cards, sort);
  const pg = paginate(req, cards);
  return { items: pg.items, total: pg.total, page: pg.page, limit: pg.limit, facets };
}));

r.get('/maps/:assetId', (req, res) => withProject(req, res, (project, db) => {
  const key = String(req.params.assetId || '');
  const row = db.prepare("SELECT id, category, biz_key, name, subtype, status, data FROM asset WHERE project_id = ? AND category = 'map' AND (id = ? OR biz_key = ?)")
    .get(project.id, key, key);
  if (!row) return undefined;
  let data = {};
  try { data = JSON.parse(row.data || '{}'); } catch { /* noop */ }
  const rowObj = { ...row, data };
  const kindNameMap = buildKindNameMap(db, project.id);
  const { summary, by_kind } = computeMapSummary(data, kindNameMap);
  const exits = Array.isArray(data.external_links) ? data.external_links : [];
  let entrySpawns = [];
  if (Array.isArray(data.entry_spawns)) entrySpawns = data.entry_spawns;
  else if (data.entry_spawns && typeof data.entry_spawns === 'object') {
    entrySpawns = Object.entries(data.entry_spawns).map(([k, v]) => ({ key: k, ...(v && typeof v === 'object' ? v : {}) }));
  }
  return {
    asset_id: row.id,
    biz_key: row.biz_key,
    card: mapCard(project, project.id, rowObj),
    data,
    summary,
    by_kind,
    exits,
    entry_spawns: entrySpawns,
  };
}));

// ─── NPC ───
function npcStats(data) {
  const out = [];
  const push = (label, value) => {
    if (value === undefined || value === null || value === '') return;
    out.push({ label, value: String(value) });
  };
  // P3-5：地图（中文名）、服务类型、台词数
  const lines = Array.isArray(data.dialog_lines) ? data.dialog_lines.length : 0;
  push('台词数', lines);
  const services = Array.isArray(data.services) ? data.services : [];
  if (services.length) push('服务', services.map((s) => s.service_type || s.type || s.name || '').filter(Boolean).join(' / '));
  if (data.map_id) push('地图', data.map_id);
  return out.slice(0, 3);
}

function npcCard(project, projectId, row) {
  const data = row.data || {};
  return {
    uid: `npc:${row.biz_key}`,
    kind: 'npc',
    title: data.display_name || row.name || row.biz_key,
    subtitle: `#${row.biz_key}${data.map_id ? ` · ${data.map_id}` : ''}`,
    group: 'npc',
    group_label: 'NPC',
    source: 'demo',
    source_category: 'npc',
    asset_id: row.id,
    linked_asset_id: null,
    biz_key: row.biz_key,
    image: previewImage(project, projectId, 'npc', data),
    badges: [{ label: '演示', type: 'info' }],
    stats: npcStats(data),
    status: row.status,
    tags: ['npc'],
  };
}

r.get('/npcs', (req, res) => withProject(req, res, (project, db) => {
  const rows = parseRows(db, project.id, ['npc']);
  const { q, asset_id: assetId, sort } = req.query;
  let base = rows;
  if (q) base = base.filter((x) => matchQ(q, [[x.data.display_name, x.name, x.biz_key, x.data.map_id, x.data.landmark].join(' ')]));
  if (assetId) base = base.filter((x) => x.id === String(assetId));
  const cards = base.map((row) => npcCard(project, project.id, row));
  const missing = cards.filter((c) => c.image && c.image.missing).length;
  const facets = {
    groups: [{ key: 'all', label: '全部', count: cards.length }],
    sources: { runtime: 0, merged: 0, demo: cards.length },
    missing_image: missing,
  };
  const sorted = applySort(cards, sort);
  const pg = paginate(req, sorted);
  return { items: pg.items, total: pg.total, page: pg.page, limit: pg.limit, facets };
}));

r.get('/npcs/:assetId', (req, res) => withProject(req, res, (project, db) => {
  const key = String(req.params.assetId || '');
  const row = db.prepare("SELECT id, category, biz_key, name, subtype, status, data FROM asset WHERE project_id = ? AND category = 'npc' AND (id = ? OR biz_key = ?)")
    .get(project.id, key, key);
  if (!row) return undefined;
  let data = {};
  try { data = JSON.parse(row.data || '{}'); } catch { /* noop */ }
  const rowObj = { ...row, data };
  const quests = parseRows(db, project.id, ['quest']);
  const related = [];
  for (const q of quests) {
    const qid = q.data.quest_id || q.biz_key;
    const title = q.data.title_key || q.name || q.biz_key;
    if (String(q.data.giver_npc || '') === row.biz_key) related.push({ asset_id: q.id, quest_id: qid, title, role: 'giver' });
    if (String(q.data.turn_in_npc || '') === row.biz_key) related.push({ asset_id: q.id, quest_id: qid, title, role: 'turn_in' });
  }
  return {
    asset_id: row.id,
    biz_key: row.biz_key,
    card: npcCard(project, project.id, rowObj),
    data,
    related_quests: related,
    services: Array.isArray(data.services) ? data.services : [],
  };
}));

// ─── P4：商店（NPC 视角） ───
function shopCard(project, projectId, row) {
  const data = row.data || {};
  const npcName = data.npc_name || data.display_name || row.name || row.biz_key;
  const stock = Array.isArray(data.stock) ? data.stock : [];
  const npcImage = previewImage(project, projectId, 'npc', { image: data.npc_image, npc_image: data.npc_image });
  return {
    uid: `shop:${row.biz_key}`,
    kind: 'shop',
    title: npcName,
    subtitle: `#${row.biz_key}${data.map_id ? ` · ${data.map_id}` : ''}`,
    group: 'shop',
    group_label: '商店',
    source: 'runtime',
    source_category: 'shop',
    asset_id: row.id,
    linked_asset_id: null,
    biz_key: row.biz_key,
    image: npcImage,
    badges: [],
    stats: [
      { label: '商品数', value: String(stock.length) },
      { label: '地图', value: data.map_id || '—' },
    ].filter((s) => s.value !== '—'),
    status: row.status,
    tags: ['shop'],
  };
}

r.get('/shops', (req, res) => withProject(req, res, (project, db) => {
  const rows = parseRows(db, project.id, ['shop']);
  const { q, asset_id: assetId, sort } = req.query;
  let base = rows;
  if (q) base = base.filter((x) => matchQ(q, [[x.data.npc_name, x.data.display_name, x.name, x.biz_key, x.data.map_id].join(' ')]));
  if (assetId) base = base.filter((x) => x.id === String(assetId));
  const cards = base.map((row) => shopCard(project, project.id, row));
  const sorted = applySort(cards, sort);
  const pg = paginate(req, sorted);
  // P4-2：R 层商店页计数（从 original_npc 的 shop_page_ids 聚合）
  let rLayerCount = 0;
  try {
    const npcRows = db.prepare("SELECT data FROM asset WHERE project_id = ? AND category = 'original_npc'").all(project.id);
    for (const r of npcRows) {
      let d = {};
      try { d = JSON.parse(r.data || '{}'); } catch { /* noop */ }
      const ids = d.shop_page_ids;
      if (Array.isArray(ids)) rLayerCount += ids.length;
    }
  } catch { /* noop */ }
  return { items: pg.items, total: pg.total, page: pg.page, limit: pg.limit, facets: { r_layer_count: rLayerCount } };
}));

r.get('/shops/:shopId', (req, res) => withProject(req, res, (project, db) => {
  const key = String(req.params.shopId || '');
  const row = db.prepare("SELECT id, category, biz_key, name, subtype, status, data FROM asset WHERE project_id = ? AND category = 'shop' AND (id = ? OR biz_key = ?)")
    .get(project.id, key, key);
  if (!row) return undefined;
  let data = {};
  try { data = JSON.parse(row.data || '{}'); } catch { /* noop */ }
  const rowObj = { ...row, data };
  return {
    asset_id: row.id,
    biz_key: row.biz_key,
    card: shopCard(project, project.id, rowObj),
    data,
  };
}));

// ─── P2 C-4：地图真缩略图瓦片数据 ───
r.get('/maps/:assetId/thumb-data', (req, res) => withProject(req, res, (project, db) => {
  const out = getMapThumbData(project, db, req.params.assetId, { token: process.env.ASSETBOARD_TOKEN || '' });
  if (!out) return undefined;
  return out;
}));

export default r;
