// web/src/lib/dataQuality.js — AB-PLAN-67 数据质量治理只读纯函数
// 输入均为已解析的游戏仓源 JSON（不读文件、不写库、不依赖浏览器/DOM），可在 Node 测试与前端复用。
// 口径边界：
//   - 逐怪掉落（resources/data/original/monsters.json 的 drops[]）与公共掉落表（resources/data/drops/drops.json）
//     分开统计，绝不合并成同一个总数。
//   - 真实缺陷（数据自相矛盾/引用缺失/同参重复导致概率叠加）与校验口径误报（概率分母、amount<=0 默认 1、
//     part_only 快照禁用、original_<N> 前缀、套装枚举大小写差异等）严格分开，由 findings[].classification 标明。

const asArray = (v) => (Array.isArray(v) ? v : []);
const asValues = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? Object.values(o) : []);
const num = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  if (typeof v === 'string' && v.trim() !== '') { const n = Number(v); return Number.isFinite(n) ? n : NaN; }
  return NaN;
};
const idOf = (v) => (v === undefined || v === null ? '' : String(v));

export const SOURCE_PATHS = Object.freeze({
  quests: 'resources/data/quests/quests.json',
  originalItems: 'resources/data/original/items.json',
  originalMonsters: 'resources/data/original/monsters.json',
  originalSetBonuses: 'resources/data/original/set_bonuses.json',
  originalNpcs: 'resources/data/original/npcs.json',
  publicDrops: 'resources/data/drops/drops.json',
  demoItems: 'resources/data/items/items.json',
  demoNpcs: 'resources/data/npcs/npcs.json',
  demoShops: 'resources/data/shops/shops.json',
});

export const DROP_ROW_SEMANTICS = Object.freeze({
  chance: '分母口径（1/chance），不是百分比；>100 属正常配置',
  chanceSum: '同组各行独立判定，组内 chance 直接相加>100 不是概率溢出的证据',
  amount: 'amount<=0 由运行时按 1 处理（g_monster_rewards.gd:296/305/392）',
  enabled: 'enabled=false 行由 roll_drops 跳过；part_only 行由 roll_part_only 独立消费，不依赖 enabled',
});

function uniqSortedIds(list) {
  return [...new Set(list.map(idOf).filter(Boolean))].sort((a, b) => {
    const na = Number(a); const nb = Number(b);
    if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
    return a.localeCompare(b);
  });
}

// ── 1. 任务 NPC 引用 ──────────────────────────────────────────────
export function analyzeQuests({ quests, demoNpcs, originalNpcs } = {}) {
  const entries = asArray(quests && quests.entries);
  const npcIds = new Set();
  for (const n of asArray(demoNpcs && demoNpcs.entries)) if (n && n.npc_id) npcIds.add(String(n.npc_id));
  const originalNpcMap = (originalNpcs && originalNpcs.npcs) || {};
  for (const n of asValues(originalNpcMap)) {
    if (n && n.original_npc_id !== undefined) npcIds.add(String(n.original_npc_id));
  }
  const danglingRefs = [];
  for (const q of entries) {
    if (!q) continue;
    const questId = idOf(q.quest_id);
    for (const field of ['giver_npc', 'turn_in_npc']) {
      const ref = q[field];
      if (ref === undefined || ref === null || String(ref).trim() === '') continue;
      if (!npcIds.has(String(ref))) {
        danglingRefs.push({
          biz_key: questId,
          quest_id: questId,
          field,
          npc_id: String(ref),
          title: q.title_key || q.title || '',
          suggested_npc: String(ref) === 'npc_board' ? 'npc_town_notice_board'
            : String(ref) === 'npc_guard' ? 'npc_town_guard_01' : '',
        });
      }
    }
  }
  return {
    total: entries.length,
    npcUniverseSize: npcIds.size,
    danglingRefs,
    danglingCount: danglingRefs.length,
    affectedQuestIds: uniqSortedIds(danglingRefs.map((r) => r.quest_id)),
    affectedQuestCount: new Set(danglingRefs.map((r) => r.quest_id)).size,
  };
}

// ── 2. 逐怪掉落原始表（original/monsters.json drops[]）────────────────
export function analyzeOriginalDrops({ originalMonsters, originalItems } = {}) {
  const drops = asArray(originalMonsters && originalMonsters.drops);
  const orphanDrops = asArray(originalMonsters && originalMonsters.orphan_drops);
  const items = (originalItems && originalItems.items) || {};
  const monsters = (originalMonsters && originalMonsters.monsters) || {};
  const itemIds = new Set(Object.keys(items).map(String));
  const monsterIds = new Set(Object.keys(monsters).map(String));
  for (const m of asValues(monsters)) if (m && m.original_monster_id !== undefined) monsterIds.add(String(m.original_monster_id));

  const rowItemId = (d) => {
    if (d && d.original_item_id !== undefined && d.original_item_id !== null && String(d.original_item_id) !== '') return String(d.original_item_id);
    const raw = idOf(d && d.item_id);
    return raw.startsWith('original_') ? raw.slice('original_'.length) : raw;
  };
  const rowMonsterId = (d) => {
    if (d && d.original_monster_id !== undefined && d.original_monster_id !== null && String(d.original_monster_id) !== '') return String(d.original_monster_id);
    const raw = idOf(d && d.monster_id);
    return raw.startsWith('original_') ? raw.slice('original_'.length) : raw;
  };

  const missingItemRefs = [];
  const missingMonsterRefs = [];
  let enabled = 0; let disabled = 0;
  let chanceNotPositive = 0; let chanceNotPositiveEnabled = 0; let chanceNotPositiveDisabled = 0;
  let chanceOver100 = 0; let chanceOver100Enabled = 0;
  let amountNotPositive = 0; let amountNotPositiveEnabled = 0; let amountNotPositiveDisabled = 0;
  let partOnly = 0; let partOnlyDisabled = 0; let partOnlyEnabled = 0;
  const disabledReasons = {};
  const groupMap = new Map();
  const exactMap = new Map();

  for (const d of drops) {
    if (!d) continue;
    const iid = rowItemId(d);
    const mid = rowMonsterId(d);
    if (!itemIds.has(iid)) missingItemRefs.push({ biz_key: d.biz_key || d.drop_index, drop_index: d.drop_index, item_id: iid });
    if (!monsterIds.has(mid)) missingMonsterRefs.push({ biz_key: d.biz_key || d.drop_index, drop_index: d.drop_index, monster_id: mid });
    const isEnabled = d.enabled !== false;
    if (isEnabled) enabled++; else {
      disabled++;
      const reason = d.disabled_reason || '(未标注)';
      disabledReasons[reason] = (disabledReasons[reason] || 0) + 1;
    }
    const chance = num(d.chance);
    if (!(chance > 0)) {
      chanceNotPositive++;
      if (isEnabled) chanceNotPositiveEnabled++; else chanceNotPositiveDisabled++;
    }
    if (chance > 100) { chanceOver100++; if (isEnabled) chanceOver100Enabled++; }
    const amount = num(d.amount);
    if (!(amount > 0)) {
      amountNotPositive++;
      if (isEnabled) amountNotPositiveEnabled++; else amountNotPositiveDisabled++;
    }
    if (d.part_only === true) {
      partOnly++;
      if (isEnabled) partOnlyEnabled++; else partOnlyDisabled++;
    }
    const gkey = `${mid}#${d.drop_set ?? 0}#${iid}`;
    if (!groupMap.has(gkey)) groupMap.set(gkey, []);
    groupMap.get(gkey).push(d);
    const sig = `${gkey}#${chance}#${amount}#${isEnabled}#${d.part_only === true}#${d.easter_event === true}`;
    if (!exactMap.has(sig)) exactMap.set(sig, []);
    exactMap.get(sig).push(d);
  }

  const multiRowGroups = [...groupMap.entries()].filter(([, rows]) => rows.length > 1);
  const multiRowRowCount = multiRowGroups.reduce((s, [, rows]) => s + rows.length, 0);
  let groupsOverNaivePctSum = 0;
  let groupsExpectedDropsOver1 = 0;
  for (const [, rows] of groupMap) {
    const sum = rows.reduce((s, r) => s + (r.enabled !== false ? Math.max(0, num(r.chance) || 0) : 0), 0);
    if (sum > 100) groupsOverNaivePctSum++;
    const expected = rows.reduce((s, r) => {
      if (r.enabled === false) return s;
      const c = num(r.chance);
      return s + (c > 0 ? 1 / c : 0);
    }, 0);
    if (expected > 1) groupsExpectedDropsOver1++;
  }

  const exactGroups = [...exactMap.entries()].filter(([, rows]) => rows.length > 1);
  const exactLocked = [];
  let exactExcessRows = 0;
  let exactEnabledGroups = 0;
  let exactEnabledExcessRows = 0;
  for (const [sig, rows] of exactGroups) {
    const excess = rows.length - 1;
    exactExcessRows += excess;
    const enabledRows = rows.filter((r) => r.enabled !== false).length;
    if (enabledRows > 1) { exactEnabledGroups++; exactEnabledExcessRows += enabledRows - 1; }
    exactLocked.push({
      signature: sig,
      count: rows.length,
      enabledCount: enabledRows,
      drop_indexes: rows.map((r) => r.drop_index),
      chance: num(rows[0].chance),
      amount: num(rows[0].amount),
      part_only: rows[0].part_only === true,
      easter_event: rows[0].easter_event === true,
    });
  }
  exactLocked.sort((a, b) => b.count - a.count);
  const exactDuplicateGroups = exactLocked.length;
  const exactTop = exactLocked.slice(0, 6);

  return {
    totalRows: drops.length,
    orphanRows: orphanDrops.length,
    orphanDropIndexes: orphanDrops.map((d) => d && d.drop_index),
    enabledRows: enabled,
    disabledRows: disabled,
    disabledReasons,
    missingItemRefs,
    missingMonsterRefs,
    missingItemRefCount: missingItemRefs.length,
    missingMonsterRefCount: missingMonsterRefs.length,
    chanceNotPositive,
    chanceNotPositiveEnabled,
    chanceNotPositiveDisabled,
    chanceOver100,
    chanceOver100Enabled,
    amountNotPositive,
    amountNotPositiveEnabled,
    amountNotPositiveDisabled,
    partOnly,
    partOnlyDisabled,
    partOnlyEnabled,
    distinctGroupCount: groupMap.size,
    multiRowGroups: multiRowGroups.length,
    multiRowRows: multiRowRowCount,
    groupsOverNaivePctSum,
    groupsExpectedDropsOver1,
    exactDuplicateGroups,
    exactExcessRows,
    exactEnabledGroups,
    exactEnabledExcessRows,
    exactTop,
  };
}

export function analyzeMonsterMeta({ originalMonsters, originalDrops, originalItems } = {}) {
  const meta = (originalMonsters && originalMonsters.meta) || {};
  const drops = asArray(originalMonsters && originalMonsters.drops);
  const orphan = asArray(originalMonsters && originalMonsters.orphan_drops);
  const derived = originalDrops || analyzeOriginalDrops({ originalMonsters, originalItems });
  const items = (originalItems && originalItems.items) || {};
  const itemIds = new Set(Object.keys(items).map(String));
  const referenced = new Set(drops.map((d) => idOf(d && d.original_item_id)));
  const neverDropped = [...itemIds].filter((id) => !referenced.has(id));
  const statsMissing = asValues((originalMonsters && originalMonsters.monsters) || {}).filter((m) => !m || !m.stats || Object.values(m.stats).every((v) => !v)).map((m) => idOf(m && m.original_monster_id));
  const missingRefs = asArray(meta.missing_drop_item_refs);
  const missingRefsNotInItems = missingRefs.filter((id) => !itemIds.has(String(id)));
  const declaredWithoutStats = asArray(meta.monsters_without_stats).map(String);
  const actualWithoutStatsSet = new Set(statsMissing);
  const declaredOnly = declaredWithoutStats.filter((id) => !actualWithoutStatsSet.has(id));
  const actualOnly = statsMissing.filter((id) => !declaredWithoutStats.includes(id));
  const declaredMissingHealth = asArray(meta.monsters_missing_health).map(String);
  const monsterMap = (originalMonsters && originalMonsters.monsters) || {};
  const monstersMissingHealth = asValues(monsterMap).filter((m) => m && !(num(m.stats && m.stats.max_health) > 0)).map((m) => idOf(m.original_monster_id));
  const missingHealthIdsNotFound = declaredMissingHealth.filter((id) => !monsterMap[id]);
  const missingHealthDeclaredOnly = declaredMissingHealth.filter((id) => monsterMap[id] && !monstersMissingHealth.includes(id));
  const missingHealthActualOnly = monstersMissingHealth.filter((id) => !declaredMissingHealth.includes(id));
  return {
    declaredDropRowCount: meta.drop_row_count ?? null,
    actualDropRowCount: drops.length + orphan.length,
    declaredPartOnly: meta.part_only_drop_rows ?? null,
    actualPartOnly: derived.partOnly,
    partOnlyDrift: meta.part_only_drop_rows !== undefined ? derived.partOnly - Number(meta.part_only_drop_rows) : 0,
    declaredMonstersWithoutStats: meta.monsters_without_stats ?? [],
    actualZeroStatsIds: statsMissing,
    withoutStatsDrift: { declaredOnly, actualOnly },
    declaredMissingHealth,
    actualMissingHealthIds: monstersMissingHealth,
    missingHealthDrift: { idsNotFound: missingHealthIdsNotFound, declaredOnly: missingHealthDeclaredOnly, actualOnly: missingHealthActualOnly },
    declaredMissingDropRefs: missingRefs.length,
    missingDropRefsNotInItems: missingRefsNotInItems.length,
    missingDropRefsNotInItemsSample: missingRefsNotInItems.slice(0, 5),
    actualNeverDroppedCount: neverDropped.length,
  };
}

// ── 3. 套装完整性（original/set_bonuses.json + original/items.json）────
export function analyzeSetBonuses({ originalItems, originalSetBonuses } = {}) {
  const itemsMap = (originalItems && originalItems.items) || {};
  const rawSets = originalSetBonuses && originalSetBonuses.sets;
  const sets = Array.isArray(rawSets) ? rawSets : asValues(rawSets);
  const bySetId = new Map();
  const duplicateSetIds = [];
  for (const s of sets) {
    if (!s) continue;
    const sid = idOf(s.set_id);
    if (bySetId.has(sid)) duplicateSetIds.push(sid); else bySetId.set(sid, s);
  }
  let memberCount = 0; let requiredCount = 0;
  let missingMembers = 0; let duplicateMembers = 0; let mismatch = 0; let invalidBonus = 0; let bonusCount = 0;
  const missingMemberList = [];
  const bonusFieldCount = new Set();
  const setsWithoutBonuses = [];
  for (const s of bySetId.values()) {
    const sid = idOf(s.set_id);
    const req = asArray(s.required_item_ids).map(idOf);
    const members = asArray(s.members).map((m) => idOf(m && m.item_id));
    requiredCount += req.length;
    memberCount += members.length;
    if (new Set(req).size !== req.length) duplicateMembers++;
    if (members.length !== req.length || req.some((id, i) => members[i] !== id)) mismatch++;
    for (const id of req) {
      if (!itemsMap[id]) { missingMembers++; missingMemberList.push({ set_id: sid, item_id: id }); }
    }
    const bonuses = asArray(s.bonuses);
    if (bonuses.length === 0) setsWithoutBonuses.push(sid);
    for (const b of bonuses) {
      bonusCount++;
      if (!b || !b.stat || !Number.isFinite(num(b.amount))) invalidBonus++;
      if (b && b.field) bonusFieldCount.add(String(b.field));
    }
  }
  // 道具侧 set_id 反向引用
  let itemsWithSetId = 0; let backrefMismatch = 0; let rawTypeMismatch = 0; let rawTypeComparable = 0;
  const backrefMismatchList = [];
  for (const it of asValues(itemsMap)) {
    if (!it || !it.set_id) continue;
    itemsWithSetId++;
    const s = bySetId.get(idOf(it.set_id));
    if (!s || !asArray(s.required_item_ids).map(idOf).includes(idOf(it.original_item_id))) {
      backrefMismatch++;
      backrefMismatchList.push({ item_id: it.original_item_id, set_id: it.set_id });
    }
  }
  for (const s of bySetId.values()) {
    for (const m of asArray(s.members)) {
      const it = itemsMap[idOf(m && m.item_id)];
      if (!it) continue;
      rawTypeComparable++;
      if (String(m.item_type || '').toLowerCase() !== String(it.item_type || '').toLowerCase()) rawTypeMismatch++;
    }
  }
  let keySetIdMismatch = 0;
  for (const [k, s] of Object.entries((originalSetBonuses && originalSetBonuses.sets) || {})) {
    if (idOf(s && s.set_id) !== idOf(k)) keySetIdMismatch++;
  }
  return {
    setCount: sets.length,
    uniqueSetIdCount: bySetId.size,
    duplicateSetIds,
    memberCount,
    requiredCount,
    missingMembers,
    missingMemberList,
    duplicateMembers,
    mismatch,
    bonusCount,
    invalidBonus,
    setsWithoutBonuses,
    itemsWithSetId,
    backrefMismatch,
    backrefMismatchList,
    rawTypeComparable,
    rawTypeMismatch,
    keySetIdMismatch,
    complete: sets.length > 0 && bySetId.size === sets.length && missingMembers === 0
      && duplicateMembers === 0 && mismatch === 0 && backrefMismatch === 0 && invalidBonus === 0,
  };
}

// ── 4. 道具关键字段（original/items.json）──────────────────────────
export const ITEM_KEY_FIELDS = Object.freeze(['original_item_id', 'display_name', 'item_type']);

export function analyzeItems({ originalItems } = {}) {
  const list = asValues(originalItems && originalItems.items);
  const ids = new Set();
  let duplicateIds = 0;
  const missingKeyFields = [];
  const missingImage = [];
  const nameMap = new Map();
  for (const it of list) {
    if (!it) continue;
    const id = idOf(it.original_item_id);
    if (ids.has(id)) duplicateIds++; else ids.add(id);
    const missing = ITEM_KEY_FIELDS.filter((f) => it[f] === undefined || it[f] === null || String(it[f]).trim() === '');
    if (missing.length) missingKeyFields.push({ biz_key: id, display_name: it.display_name || '', fields: missing });
    if (!(num(it.image) > 0)) missingImage.push({ biz_key: id, display_name: it.display_name || '', item_type: it.item_type || '', image: it.image ?? null });
    const nm = String(it.display_name || '').trim();
    if (nm) nameMap.set(nm, (nameMap.get(nm) || 0) + 1);
  }
  const duplicateNameGroups = [...nameMap.values()].filter((c) => c > 1).length;
  return {
    total: list.length,
    uniqueIdCount: ids.size,
    duplicateIds,
    missingKeyFields,
    missingKeyFieldCount: missingKeyFields.length,
    missingImage,
    missingImageCount: missingImage.length,
    duplicateNameGroups,
  };
}

// ── 5. 怪物关键字段（original/monsters.json monsters{}）────────────────
export const MONSTER_KEY_FIELDS = Object.freeze(['original_monster_id', 'name', 'level', 'stats']);

export function analyzeMonsters({ originalMonsters } = {}) {
  const list = asValues(originalMonsters && originalMonsters.monsters);
  const drops = asArray(originalMonsters && originalMonsters.drops);
  const droppedMonsterIds = new Set(drops.map((d) => idOf(d && d.original_monster_id)));
  const ids = new Set();
  let duplicateIds = 0;
  const missingKeyFields = [];
  const zeroHealth = [];
  const zeroStats = [];
  const levelZero = [];
  const noImage = [];
  let noDrops = 0;
  const noDropList = [];
  const nameMap = new Map();
  for (const m of list) {
    if (!m) continue;
    const id = idOf(m.original_monster_id);
    if (ids.has(id)) duplicateIds++; else ids.add(id);
    const missing = MONSTER_KEY_FIELDS.filter((f) => m[f] === undefined || m[f] === null
      || (typeof m[f] === 'string' && m[f].trim() === '') || (f === 'stats' && typeof m.stats !== 'object'));
    if (missing.length) missingKeyFields.push({ biz_key: id, name: m.name || '', fields: missing });
    const stats = m.stats && typeof m.stats === 'object' ? m.stats : {};
    if (!(num(stats.max_health) > 0)) zeroHealth.push({ biz_key: id, name: m.name || '', level: m.level, max_health: stats.max_health ?? null });
    if (Object.values(stats).every((v) => !v)) zeroStats.push({ biz_key: id, name: m.name || '', level: m.level, image: m.image });
    if (!(num(m.level) > 0)) levelZero.push({ biz_key: id, name: m.name || '', level: m.level });
    if (!(num(m.image) > 0)) noImage.push(id);
    if (!droppedMonsterIds.has(id)) { noDrops++; noDropList.push({ biz_key: id, name: m.name || '', level: m.level }); }
    const nm = String(m.name || '').trim();
    if (nm) nameMap.set(nm, (nameMap.get(nm) || 0) + 1);
  }
  const duplicateNameGroups = [...nameMap.entries()].filter(([, c]) => c > 1);
  return {
    total: list.length,
    uniqueIdCount: ids.size,
    duplicateIds,
    missingKeyFields,
    missingKeyFieldCount: missingKeyFields.length,
    zeroHealth,
    zeroHealthCount: zeroHealth.length,
    zeroStats,
    zeroStatsCount: zeroStats.length,
    levelZero,
    levelZeroCount: levelZero.length,
    noDrops,
    noDropList,
    noImageCount: noImage.length,
    duplicateNameGroupCount: duplicateNameGroups.length,
    duplicateNames: duplicateNameGroups.map(([name, count]) => ({ name, count })),
  };
}

// ── 6. 原版 NPC / 对话页 / 商店跳转链（original/npcs.json）────────────
export function analyzeOriginalNpcChain({ originalNpcs } = {}) {
  const npcsMap = (originalNpcs && originalNpcs.npcs) || {};
  const pagesMap = (originalNpcs && originalNpcs.pages) || {};
  const shopsMap = (originalNpcs && originalNpcs.shops) || {};
  const pageIds = new Set(Object.keys(pagesMap).map(String));
  const shopIds = new Set(Object.keys(shopsMap).map(String));
  const npcList = asValues(npcsMap);
  const pageList = asValues(pagesMap);

  const noEntryNpc = [];
  const dangling = { entry: [], reachable: [], shopPage: [], shopRef: [], buttonDest: [], successPage: [], shopNpc: [] };
  let buttonCount = 0;
  let successRefCount = 0;
  for (const n of npcList) {
    if (!n) continue;
    const nid = idOf(n.original_npc_id ?? n.internal_name);
    if (!n.entry_page) {
      noEntryNpc.push({ biz_key: nid, internal_name: n.internal_name || '', display_name: n.display_name || '' });
    } else if (!pageIds.has(String(n.entry_page))) {
      dangling.entry.push({ biz_key: nid, field: 'entry_page', target: n.entry_page });
    }
    for (const p of asArray(n.reachable_page_ids)) if (!pageIds.has(String(p))) dangling.reachable.push({ biz_key: nid, field: 'reachable_page_ids', target: p });
    for (const p of asArray(n.shop_page_ids)) if (!pageIds.has(String(p))) dangling.shopPage.push({ biz_key: nid, field: 'shop_page_ids', target: p });
    if (n.shop && typeof n.shop === 'object') {
      // R 层 NPC 内嵌 shop 对象（键为 npc_<id>），以 shops{} 中 npc_id 反查一致性
      const sid = idOf(n.shop.shop_id);
      if (sid && !shopIds.has(sid)) {
        dangling.shopRef.push({ biz_key: nid, field: 'shop', target: sid });
      } else {
        const owners = asValues(shopsMap);
        const embeddedNpcId = n.shop.npc_id;
        if (embeddedNpcId === undefined || !owners.some((s) => s && idOf(s.npc_id) === idOf(embeddedNpcId))) {
          dangling.shopRef.push({ biz_key: nid, field: 'shop', target: embeddedNpcId });
        }
      }
    }
  }
  for (const [pid, p] of Object.entries(pagesMap)) {
    if (!p) continue;
    if (p.success_page && !pageIds.has(String(p.success_page))) {
      dangling.successPage.push({ biz_key: pid, field: 'success_page', target: p.success_page });
    }
    if (num(p.success_page) > 0) successRefCount++;
    for (const b of asArray(p.buttons)) {
      buttonCount++;
      const d = idOf(b && b.destination_page);
      if (d && d !== '0' && !pageIds.has(d)) {
        dangling.buttonDest.push({ biz_key: `${pid}:${b.button_id ?? ''}`, field: 'buttons.destination_page', target: d });
      }
    }
  }
  let shopItemRows = 0; let shopMissingItems = 0; let shopOrphanItems = 0;
  for (const [sid, s] of Object.entries(shopsMap)) {
    if (!s) continue;
    const npcKey = idOf(s.npc_id);
    const found = npcsMap[npcKey] || npcList.find((n) => idOf(n && n.original_npc_id) === npcKey);
    if (!found) dangling.shopNpc.push({ biz_key: sid, field: 'npc_id', target: npcKey });
    for (const pg of asArray(s.pages)) {
      for (const row of asArray(pg && pg.items)) {
        shopItemRows++;
        if (row && row.orphan) shopOrphanItems++;
        else if (!row || row.original_item_id === undefined || row.original_item_id === null) shopMissingItems++;
      }
    }
  }

  // 从各 NPC entry_page 出发按按钮/success_page 做 BFS，统计真正可达页
  const reachablePages = new Set();
  const queue = [];
  for (const n of npcList) {
    if (!n || !n.entry_page) continue;
    const start = String(n.entry_page);
    if (!pageIds.has(start) || reachablePages.has(start)) continue;
    reachablePages.add(start); queue.push(start);
  }
  for (let qi = 0; qi < queue.length; qi++) {
    const pg = pagesMap[queue[qi]];
    if (!pg) continue;
    const next = [];
    for (const b of asArray(pg.buttons)) {
      const d = idOf(b && b.destination_page);
      if (d && d !== '0' && pageIds.has(d)) next.push(d);
    }
    const sp = idOf(pg.success_page);
    if (sp && sp !== '0' && pageIds.has(sp)) next.push(sp);
    for (const d of next) if (!reachablePages.has(d)) { reachablePages.add(d); queue.push(d); }
  }
  const unreachablePageIds = uniqSortedIds([...pageIds].filter((id) => !reachablePages.has(id)));

  // 多 NPC 共享页（正常：商店/传送共用模板页）
  const pageOwners = new Map();
  for (const n of npcList) {
    if (!n) continue;
    const nid = idOf(n.original_npc_id ?? n.internal_name);
    const used = [n.entry_page, ...asArray(n.reachable_page_ids), ...asArray(n.shop_page_ids)].map(idOf).filter((x) => x && x !== '0');
    for (const p of new Set(used)) {
      if (!pageOwners.has(p)) pageOwners.set(p, new Set());
      pageOwners.get(p).add(nid);
    }
  }
  const sharedPageCount = [...pageOwners.entries()].filter(([, s]) => s.size > 1).length;
  const emptySayPages = pageList.filter((p) => p && String(p.say || '').trim() === '').length;
  const danglingCount = Object.values(dangling).reduce((s, a) => s + a.length, 0);

  return {
    npcCount: npcList.length,
    pageCount: pageIds.size,
    shopCount: Object.keys(shopsMap).length,
    noEntryNpc,
    noEntryNpcCount: noEntryNpc.length,
    dangling,
    danglingCount,
    buttonCount,
    successRefCount,
    shopItemRows,
    shopMissingItems,
    shopOrphanItems,
    reachablePageCount: reachablePages.size,
    unreachablePageIds,
    unreachablePageCount: unreachablePageIds.length,
    sharedPageCount,
    emptySayPages,
    chainOk: danglingCount === 0 && shopMissingItems === 0 && noEntryNpc.length === 0 && unreachablePageIds.length === 0,
  };
}

// ── 7. Demo 层 NPC / 商店链（npcs/npcs.json + shops/shops.json + items/items.json）──
export function analyzeDemoChain({ demoNpcs, demoShops, demoItems, originalItems } = {}) {
  const npcEntries = asArray(demoNpcs && demoNpcs.entries);
  const shopEntries = asArray(demoShops && demoShops.entries);
  const demoItemIds = new Set(asArray(demoItems && demoItems.entries).map((x) => idOf(x && x.item_id)));
  const originalItemMap = (originalItems && originalItems.items) || {};
  const npcIds = new Set(npcEntries.map((n) => idOf(n && n.npc_id)));
  const shopIds = new Set(shopEntries.map((s) => idOf(s && s.shop_id)));
  const npcShopRefs = new Set();
  const npcShopMissing = [];
  for (const n of npcEntries) {
    for (const svc of asArray(n && n.services)) {
      if (svc && svc.shop_id) {
        npcShopRefs.add(String(svc.shop_id));
        if (!shopIds.has(String(svc.shop_id))) npcShopMissing.push({ biz_key: idOf(n.npc_id), field: 'services.shop_id', target: svc.shop_id });
      }
    }
  }
  const shopNpcMissing = [];
  const stockMissing = [];
  const originalPrefixedRefs = [];
  let stockRows = 0;
  for (const s of shopEntries) {
    const sid = idOf(s && s.shop_id);
    if (!npcIds.has(idOf(s && s.npc_id))) shopNpcMissing.push({ biz_key: sid, field: 'npc_id', target: s && s.npc_id });
    for (const raw of asArray(s && s.stock_template)) {
      stockRows++;
      const id = String(raw);
      if (demoItemIds.has(id)) continue;
      if (id.startsWith('original_')) {
        const oid = id.slice('original_'.length);
        originalPrefixedRefs.push({ biz_key: sid, item_id: id, resolved: !!originalItemMap[oid] });
        if (!originalItemMap[oid]) stockMissing.push({ biz_key: sid, item_id: id });
        continue;
      }
      stockMissing.push({ biz_key: sid, item_id: id });
    }
  }
  const orphanShops = shopEntries
    .filter((s) => s && !npcShopRefs.has(idOf(s.shop_id)))
    .map((s) => ({ biz_key: idOf(s.shop_id), npc_id: idOf(s.npc_id), stockCount: asArray(s.stock_template).length }));
  return {
    npcCount: npcEntries.length,
    shopCount: shopEntries.length,
    stockRows,
    originalPrefixedRefCount: originalPrefixedRefs.length,
    originalPrefixedUnresolved: originalPrefixedRefs.filter((x) => !x.resolved).length,
    npcShopRefCount: npcShopRefs.size,
    npcShopMissing,
    shopNpcMissing,
    stockMissing,
    orphanShops,
    orphanShopCount: orphanShops.length,
    chainOk: npcShopMissing.length === 0 && shopNpcMissing.length === 0 && stockMissing.length === 0 && orphanShops.length === 0,
  };
}

// ── 8. 公共掉落表（drops/drops.json，独立于逐怪掉落）─────────────────
export function analyzePublicDrops({ publicDrops, demoItems, originalItems } = {}) {
  const tables = asArray(publicDrops && publicDrops.entries);
  const demoItemIds = new Set(asArray(demoItems && demoItems.entries).map((x) => idOf(x && x.item_id)));
  const originalItemMap = (originalItems && originalItems.items) || {};
  const resolvesItem = (raw) => {
    const id = String(raw);
    if (id === 'gold') return true;
    if (demoItemIds.has(id)) return true;
    if (id.startsWith('original_')) return !!originalItemMap[id.slice('original_'.length)];
    return !!originalItemMap[id];
  };
  let rowCount = 0;
  const badItems = [];
  const badWeights = [];
  const badQty = [];
  const duplicates = [];
  for (const t of tables) {
    if (!t) continue;
    const tableId = idOf(t.table_id);
    const seen = new Map();
    for (const e of asArray(t.entries)) {
      rowCount++;
      const itemId = idOf(e && e.item_id);
      if (!resolvesItem(itemId)) badItems.push({ biz_key: tableId, item_id: itemId });
      const weight = num(e && e.weight);
      if (!(weight > 0)) badWeights.push({ biz_key: `${tableId}:${itemId}`, weight: e && e.weight });
      const minQ = num(e && e.min_qty); const maxQ = num(e && e.max_qty);
      if (!(minQ >= 1) || !(maxQ >= minQ)) badQty.push({ biz_key: `${tableId}:${itemId}`, min_qty: e && e.min_qty, max_qty: e && e.max_qty });
      const key = `${tableId}#${itemId}`;
      if (!seen.has(key)) seen.set(key, []);
      seen.get(key).push(e);
    }
    for (const [key, rows] of seen.entries()) {
      if (rows.length > 1) {
        const [tbl, item] = key.split('#');
        duplicates.push({
          biz_key: `${tbl}:${item}`,
          table_id: tbl,
          item_id: item,
          count: rows.length,
          weights: rows.map((r) => r && r.weight),
          combinedWeight: rows.reduce((s, r) => s + (num(r && r.weight) || 0), 0),
        });
      }
    }
  }
  return {
    tableCount: tables.length,
    rowCount,
    badItems,
    badWeights,
    badQty,
    badItemCount: badItems.length,
    badWeightCount: badWeights.length,
    badQtyCount: badQty.length,
    duplicates,
    duplicateGroupCount: duplicates.length,
    tables: tables.map((t) => ({ table_id: idOf(t && t.table_id), rows: asArray(t && t.entries).length })),
  };
}

// ── 9. 汇总 + 真实缺陷 / 校验口径误报 分类 ───────────────────────────
export function summarizeDataQuality(input = {}) {
  const quests = analyzeQuests(input);
  const originalDrops = analyzeOriginalDrops(input);
  const setBonuses = analyzeSetBonuses(input);
  const items = analyzeItems(input);
  const monsters = analyzeMonsters(input);
  const monsterMeta = analyzeMonsterMeta({ ...input, originalDrops });
  const originalNpcChain = analyzeOriginalNpcChain(input);
  const demoChain = analyzeDemoChain(input);
  const publicDrops = analyzePublicDrops(input);

  const findings = [
    // ── 真实缺陷 ──
    {
      id: 'quest_npc_dangling', classification: 'real_defect', category: 'quest', severity: 'error',
      file: SOURCE_PATHS.quests, count: quests.danglingCount,
      title: `任务 NPC 引用缺失 ${quests.danglingCount} 处（${quests.affectedQuestCount} 条任务）`,
      detail: quests.danglingRefs.map((r) => `${r.quest_id}.${r.field}=${r.npc_id}`).join('；'),
    },
    {
      id: 'drop_exact_duplicates', classification: 'real_defect', category: 'original_drop', severity: 'warn',
      file: SOURCE_PATHS.originalMonsters, count: originalDrops.exactExcessRows,
      title: `逐怪掉落完全同参重复 ${originalDrops.exactDuplicateGroups} 组 / 多余 ${originalDrops.exactExcessRows} 行（其中启用中 ${originalDrops.exactEnabledExcessRows} 行）`,
      detail: originalDrops.exactTop.map((g) => `${g.signature} ×${g.count}`).join('；'),
    },
    {
      id: 'monster_stat_gaps', classification: 'real_defect', category: 'original_monster', severity: 'warn',
      file: SOURCE_PATHS.originalMonsters,
      count: monsters.zeroHealthCount + monsters.zeroStatsCount + monsters.levelZeroCount + monsters.noDrops,
      title: `怪物关键字段缺口：max_health<=0 ${monsters.zeroHealthCount} / 全零属性 ${monsters.zeroStatsCount} / level=0 ${monsters.levelZeroCount} / 无掉落 ${monsters.noDrops}`,
      detail: `max_health<=0=${monsters.zeroHealth.map((x) => x.biz_key).join(',')}；全零属性=${monsters.zeroStats.map((x) => x.biz_key).join(',')}`,
    },
    {
      id: 'monster_meta_drift', classification: 'real_defect', category: 'original_monster_meta', severity: 'warn',
      file: SOURCE_PATHS.originalMonsters, count: Math.abs(monsterMeta.partOnlyDrift) + monsterMeta.missingDropRefsNotInItems,
      title: `monsters.json meta 统计漂移：part_only ${monsterMeta.declaredPartOnly} vs 实测 ${monsterMeta.actualPartOnly}；missing_drop_item_refs ${monsterMeta.declaredMissingDropRefs} 项中 ${monsterMeta.missingDropRefsNotInItems} 项并非有效道具编号`,
      detail: `drop_row_count 声明 ${monsterMeta.declaredDropRowCount} vs 实测 ${monsterMeta.actualDropRowCount}；without_stats 声明独有=${monsterMeta.withoutStatsDrift.declaredOnly.join(',')}、实测独有=${monsterMeta.withoutStatsDrift.actualOnly.join(',')}；missing_health 声明独有=${monsterMeta.missingHealthDrift.declaredOnly.join(',')}；实际从未掉落道具 ${monsterMeta.actualNeverDroppedCount}`,
    },
    {
      id: 'npc_chain_unreachable', classification: 'real_defect', category: 'original_npc', severity: 'warn',
      file: SOURCE_PATHS.originalNpcs,
      count: originalNpcChain.noEntryNpcCount + originalNpcChain.unreachablePageCount,
      title: `原版 NPC 链路缺口：无 entry_page NPC ${originalNpcChain.noEntryNpcCount} 个；从入口 BFS 不可达对话页 ${originalNpcChain.unreachablePageCount} 个`,
      detail: `noEntry=${originalNpcChain.noEntryNpc.map((x) => x.biz_key).join(',')}；unreachable 前 12 个=${originalNpcChain.unreachablePageIds.slice(0, 12).join(',')}`,
    },
    {
      id: 'demo_orphan_shop', classification: 'real_defect', category: 'shop', severity: 'warn',
      file: SOURCE_PATHS.demoShops, count: demoChain.orphanShopCount,
      title: `Demo 商店未被任何 NPC shop 服务引用 ${demoChain.orphanShopCount} 个`,
      detail: demoChain.orphanShops.map((s) => `${s.biz_key}（npc=${s.npc_id}，stock ${s.stockCount}）`).join('；'),
    },
    {
      id: 'public_drop_duplicate', classification: 'real_defect', category: 'public_drop', severity: 'low',
      file: SOURCE_PATHS.publicDrops, count: publicDrops.duplicateGroupCount,
      title: `公共掉落表同表同物品重复条目 ${publicDrops.duplicateGroupCount} 组`,
      detail: publicDrops.duplicates.map((d) => `${d.biz_key} ×${d.count} 权重=${d.weights.join('+')}`).join('；'),
    },
    // ── 校验口径误报 / 非缺陷 ──
    {
      id: 'fp_drop_chance_over_100', classification: 'false_positive', category: 'original_drop', severity: 'info',
      file: SOURCE_PATHS.originalMonsters, count: originalDrops.chanceOver100,
      title: `chance>100 的 ${originalDrops.chanceOver100} 行是分母口径（1/chance）而非百分比，不是缺陷`,
      detail: `同组直接相加>100 的组 ${originalDrops.groupsOverNaivePctSum} 个亦属独立判定口径`,
    },
    {
      id: 'fp_drop_amount_nonpositive', classification: 'false_positive', category: 'original_drop', severity: 'info',
      file: SOURCE_PATHS.originalMonsters, count: originalDrops.amountNotPositiveEnabled,
      title: `amount<=0 的启用行 ${originalDrops.amountNotPositiveEnabled} 行按运行时口径视为 1，不是缺陷`,
      detail: `另有禁用行 ${originalDrops.amountNotPositiveDisabled} 行`,
    },
    {
      id: 'fp_drop_disabled_rows', classification: 'false_positive', category: 'original_drop', severity: 'info',
      file: SOURCE_PATHS.originalMonsters, count: originalDrops.disabledRows,
      title: `enabled=false 的 ${originalDrops.disabledRows} 行为显式禁用（含 part_only 快照禁用 ${originalDrops.partOnlyDisabled} 行），不是缺陷`,
      detail: `禁用原因=${Object.entries(originalDrops.disabledReasons).map(([k, v]) => `${k}:${v}`).join('；')}`,
    },
    {
      id: 'fp_drop_zero_chance_disabled', classification: 'false_positive', category: 'original_drop', severity: 'info',
      file: SOURCE_PATHS.originalMonsters, count: originalDrops.chanceNotPositiveDisabled,
      title: `chance<=0 的行 ${originalDrops.chanceNotPositive} 行全部为禁用行（启用中 ${originalDrops.chanceNotPositiveEnabled} 行），不是缺陷`,
      detail: '禁用行由 roll_drops 跳过，不参与概率判定',
    },
    {
      id: 'fp_shop_original_prefix', classification: 'false_positive', category: 'shop', severity: 'info',
      file: SOURCE_PATHS.demoShops, count: demoChain.originalPrefixedRefCount,
      title: `Demo 商店 stock_template 的 ${demoChain.originalPrefixedRefCount} 个 original_<N> 引用经 R 层 original_item 解析全部存在，不是缺失`,
      detail: `未解析 ${demoChain.originalPrefixedUnresolved} 个；跨层解析口径见 crossValidators.js itemExists`,
    },
    {
      id: 'fp_set_type_case', classification: 'false_positive', category: 'equip_set', severity: 'info',
      file: SOURCE_PATHS.originalSetBonuses, count: setBonuses.rawTypeMismatch,
      title: `套装成员类型与道具 item_type 的 ${setBonuses.rawTypeMismatch} 处枚举命名差异（Necklace→amulet / Shoes→boots / Armour→armor）不是缺陷`,
      detail: `按 set_id 回查 required_item_ids 与反向引用不一致 ${setBonuses.backrefMismatch} 处；套装键序号与 set_id 1 基差异 ${setBonuses.keySetIdMismatch} 处`,
    },
    {
      id: 'fp_duplicate_names', classification: 'false_positive', category: 'original_item', severity: 'info',
      file: SOURCE_PATHS.originalItems, count: items.duplicateNameGroups + monsters.duplicateNameGroupCount,
      title: `道具重名 ${items.duplicateNameGroups} 组 / 怪物重名 ${monsters.duplicateNameGroupCount} 组的业务主键仍唯一，不是缺陷`,
      detail: `item_id 重复 ${items.duplicateIds} 个；monster_id 重复 ${monsters.duplicateIds} 个`,
    },
  ];

  return {
    quests,
    originalDrops,
    setBonuses,
    items,
    monsters,
    monsterMeta,
    originalNpcChain,
    demoChain,
    publicDrops,
    findings,
    counts: {
      realDefectGroups: findings.filter((f) => f.classification === 'real_defect').length,
      falsePositiveGroups: findings.filter((f) => f.classification === 'false_positive').length,
      perMonsterDropRows: originalDrops.totalRows,
      publicDropRows: publicDrops.rowCount,
      publicDropTables: publicDrops.tableCount,
      questDanglingRefs: quests.danglingCount,
      setCount: setBonuses.setCount,
      setMemberCount: setBonuses.memberCount,
      originalItemCount: items.total,
      originalMonsterCount: monsters.total,
      originalNpcCount: originalNpcChain.npcCount,
      originalPageCount: originalNpcChain.pageCount,
      originalShopCount: originalNpcChain.shopCount,
    },
  };
}
