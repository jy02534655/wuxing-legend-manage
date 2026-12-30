// setStats.js — 套装综合管理纯函数（不依赖 Vue / DOM，供 SetList.vue、SetDetailPanel.vue 与 sets_overview.test.mjs 共用）
// 口径：
//   1) 计数一律由接口数据复算（卡片 stats「部件数 / 加成条数」或 equip_set 原始 members/bonuses），不硬编码总数；
//   2) 缺成员是一等状态：成员 item_id 在原版道具（original_item）索引中找不到 → 显式标红「未找到原版道具 #id」，
//      不伪造道具名、不借用其他图标；原版道具索引未知（未加载/加载失败）时 completeness = 'unknown'，不冒充完整；
//   3) 属性中文名与职业中文名沿用游戏内 g_equip_set_service.gd 的展示口径（format_set_bonus / format_required_class），
//      未登记的内部名原样保留；纯数字编号型词条（如 10001）显示为「原版词条10001」，不把裸编号当属性名。

// 职业 id（与 set_bonuses.json 的 bonuses[].class 一致；all = 无职业限制）
export const CLASS_ORDER = ['warrior', 'mage', 'taoist', 'assassin', 'wiztao', 'warwiztao', 'asswar'];
export const CLASS_LABELS = {
  all: '通用',
  warrior: '战士',
  mage: '法师',
  taoist: '道士',
  assassin: '刺客',
  wiztao: '法师/道士',
  warwiztao: '战士/法师/道士',
  asswar: '刺客/战士',
};

// 已实装词条（bonus.field 非空）的中文展示名，沿用游戏内 format_set_bonus 的 labels 表
export const STAT_LABELS = {
  Health: '生命上限',
  Mana: '魔法上限',
  MinDC: '攻击下限',
  MaxDC: '攻击上限',
  MinMC: '魔法下限',
  MaxMC: '魔法上限',
  MinSC: '道术下限',
  MaxSC: '道术上限',
  MinAC: '防御下限',
  MaxAC: '防御上限',
  MinMR: '魔防下限',
  MaxMR: '魔防上限',
  Accuracy: '准确',
  Agility: '敏捷',
  Luck: '幸运',
  ExperienceRate: '经验加成',
  BaseExperienceRate: '基础经验加成',
};

// 已登记但本 Demo 未实装的词条（bonus.field 为空），沿用游戏内 UNIMPLEMENTED_SET_STATS
export const UNIMPLEMENTED_STAT_LABELS = {
  CriticalChance: '暴击率',
  CriticalDamage: '暴击伤害',
  DCPercent: '攻击百分比',
  MCPercent: '魔法百分比',
  SCPercent: '道术百分比',
  PetDCPercent: '宠物攻击百分比',
  EvasionChance: '闪避率',
  BlockChance: '格挡率',
  ParalysisChance: '麻痹几率',
  SlowChance: '迟缓几率',
  PoisonResistance: '毒抗性',
  LifeSteal: '吸血',
  ReflectDamage: '反伤',
  PickUpRadius: '拾取范围',
  TeleportRing: '传送戒指',
  RecallSet: '回城套装',
  Comfort: '舒适度',
  FireAttack: '火属性攻击',
  HolyAttack: '神圣攻击',
  PhantomAttack: '幻影攻击',
  LightningAttack: '雷电攻击',
  WindAttack: '风属性攻击',
  DarkAttack: '暗黑攻击',
  FireResistance: '火抗性',
  IceResistance: '冰抗性',
  LightningResistance: '雷抗性',
  WindResistance: '风抗性',
  HolyResistance: '神圣抗性',
  DarkResistance: '暗黑抗性',
  PhantomResistance: '幻影抗性',
  PhysicalResistance: '物理抗性',
  AttackSpeed: '攻击速度',
  DropRate: '掉落加成',
};

export const MISSING_MEMBER_TEXT = '未找到原版道具';
export const PAGE_SIZE = 60;
export const COMPLETENESS_LABELS = { complete: '成员完整', missing: '缺成员', unknown: '完整性未知' };

const str = (v) => (v === undefined || v === null ? '' : String(v));

export function toInt(v, fallback = null) {
  if (v === undefined || v === null || v === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

export function classLabel(id) {
  const key = str(id);
  if (!key) return '';
  return CLASS_LABELS[key] || key;
}

// 属性展示名：已实装中文名 → 未实装登记中文名 → 数字编号型「原版词条NNNNN」→ 原内部名
export function statLabel(stat) {
  const key = str(stat);
  if (!key) return '';
  if (STAT_LABELS[key]) return STAT_LABELS[key];
  if (UNIMPLEMENTED_STAT_LABELS[key]) return UNIMPLEMENTED_STAT_LABELS[key];
  if (/^\d+$/.test(key)) return `原版词条${key}`;
  return key;
}

// 职业归一：去重、去空、去掉 all（all 不算职业限制）、按 CLASS_ORDER 排序、未知 id 排最后
export function normalizeClasses(list) {
  const seen = new Set();
  for (const raw of Array.isArray(list) ? list : []) {
    const c = str(raw);
    if (!c || c === 'all') continue;
    seen.add(c);
  }
  const rank = (c) => {
    const i = CLASS_ORDER.indexOf(c);
    return i < 0 ? CLASS_ORDER.length : i;
  };
  return [...seen].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

// 卡片 stats（[{label, value}]）取数
export function statValueOf(card, label) {
  const stats = card && Array.isArray(card.stats) ? card.stats : [];
  const hit = stats.find((s) => s && s.label === label);
  return hit ? hit.value : '';
}

export function setPartCount(card) {
  return toInt(statValueOf(card, '部件数'), null);
}

export function setBonusCount(card) {
  return toInt(statValueOf(card, '加成条数'), null);
}

// 卡片「职业」stat 是 "warrior / mage / taoist" 形式（来自后端对 bonuses[].class 去重）
export function parseClassesFromCard(card) {
  const raw = str(statValueOf(card, '职业'));
  if (!raw) return [];
  return normalizeClasses(raw.split('/').map((x) => x.trim()));
}

export function classTextOf(classes) {
  const list = normalizeClasses(classes);
  return list.length ? list.map(classLabel).join(' / ') : '通用';
}

// 该条加成是否已在 Demo 实装（游戏口径：field 为空 = 未实装）
export function isBonusImplemented(bonus) {
  return !!(bonus && str(bonus.field));
}

// 加成属性关键字匹配：stat 原内部名 / 中文名 / field / 职业 id 任一命中（大小写不敏感）
export function bonusMatchesKeyword(bonus, keyword) {
  const kw = str(keyword).trim().toLowerCase();
  if (!kw) return true;
  if (!bonus) return false;
  const hay = [str(bonus.stat), statLabel(bonus.stat), str(bonus.field), str(bonus.class), classLabel(bonus.class)]
    .join(' ')
    .toLowerCase();
  return hay.includes(kw);
}

function toKnownSet(itemIds) {
  if (itemIds instanceof Set) return itemIds;
  if (Array.isArray(itemIds)) return new Set(itemIds.map((x) => str(x)));
  return null;
}

// 卡片 + equip_set 原始数据（members/bonuses/required_item_ids）+ 原版道具索引 → 归一记录
// rawByKey: Map | 普通对象，key = 套装 biz_key（set_id）
export function buildSetRecords(cards, rawByKey, itemIds) {
  const rawMap = rawByKey instanceof Map ? rawByKey : new Map(Object.entries(rawByKey || {}));
  const known = toKnownSet(itemIds);
  return (Array.isArray(cards) ? cards : []).map((card) => {
    const key = str(card && card.biz_key);
    const raw = rawMap.get(key) || null;
    const members = raw && Array.isArray(raw.members) ? raw.members.filter(Boolean) : [];
    const bonuses = raw && Array.isArray(raw.bonuses) ? raw.bonuses.filter(Boolean) : [];
    const requiredIds = (raw && Array.isArray(raw.required_item_ids) ? raw.required_item_ids : []).map((x) => str(x));
    const memberIds = members.map((m) => str(m.item_id)).filter(Boolean);
    const missingMemberIds = known ? memberIds.filter((id) => !known.has(id)) : null;
    const partCount = setPartCount(card) ?? (raw ? members.length : null);
    const bonusCount = setBonusCount(card) ?? (raw ? bonuses.length : null);
    const classes = raw ? normalizeClasses(bonuses.map((b) => b.class)) : parseClassesFromCard(card);
    const completeness = missingMemberIds === null ? 'unknown' : (missingMemberIds.length ? 'missing' : 'complete');
    return {
      key,
      uid: (card && card.uid) || (key ? `set:${key}` : ''),
      biz_key: key,
      title: (card && (card.title || card.name)) || `#${key}`,
      status: (card && card.status) || '',
      image: (card && card.image) || null,
      imageMissing: !!(card && card.image && card.image.missing),
      card,
      hasRaw: !!raw,
      partCount,
      bonusCount,
      classes,
      classText: classTextOf(classes),
      members,
      memberIds,
      bonuses,
      requiredIds,
      missingMemberIds,
      completeness,
      completenessLabel: COMPLETENESS_LABELS[completeness],
      completenessType: completeness === 'complete' ? 'success' : (completeness === 'missing' ? 'danger' : 'info'),
    };
  });
}

// 汇总条：全部由记录复算（不写死数字）；缺成员/缺图如实计数
export function summarizeSets(records) {
  const list = Array.isArray(records) ? records : [];
  let memberCount = 0;
  let bonusCount = 0;
  let missingImageCount = 0;
  let missingSetCount = 0;
  let missingMemberCount = 0;
  let unknownSets = 0;
  const classCount = new Map();
  const partCount = new Map();
  for (const r of list) {
    if (!r) continue;
    if (Number.isFinite(r.partCount)) memberCount += r.partCount;
    if (Number.isFinite(r.bonusCount)) bonusCount += r.bonusCount;
    if (r.imageMissing) missingImageCount += 1;
    if (r.completeness === 'missing') {
      missingSetCount += 1;
      missingMemberCount += (r.missingMemberIds || []).length;
    } else if (r.completeness === 'unknown') {
      unknownSets += 1;
    }
    for (const c of r.classes || []) classCount.set(c, (classCount.get(c) || 0) + 1);
    if (Number.isFinite(r.partCount)) partCount.set(r.partCount, (partCount.get(r.partCount) || 0) + 1);
  }
  const rank = (c) => {
    const i = CLASS_ORDER.indexOf(c);
    return i < 0 ? CLASS_ORDER.length : i;
  };
  const classCounts = [...classCount.entries()]
    .sort((a, b) => rank(a[0]) - rank(b[0]) || b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([cls, count]) => ({ class: cls, label: classLabel(cls), count }));
  const partCounts = [...partCount.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([parts, count]) => ({ parts, count }));
  return {
    setCount: list.length,
    memberCount,
    bonusCount,
    missingImageCount,
    missingSetCount,
    missingMemberCount,
    unknownSets,
    classCounts,
    partCounts,
  };
}

export function normalizeFilters(raw) {
  const f = raw || {};
  return {
    q: str(f.q).trim(),
    cls: str(f.cls).trim(),
    parts: f.parts === undefined || f.parts === null ? '' : str(f.parts).trim(),
    stat: str(f.stat).trim(),
    complete: ['complete', 'missing'].includes(str(f.complete)) ? str(f.complete) : '',
  };
}

export function isFilterActive(raw) {
  const f = normalizeFilters(raw);
  return !!(f.q || f.cls || f.parts !== '' || f.stat || f.complete);
}

// 筛选：职业（classes 含该职业）/ 部件数（精确件数）/ 加成属性关键字（bonuses 任一命中）/
//       成员完整性（complete=全部成员找到原版道具，missing=至少 1 个成员找不到）/ 关键词（名称 / 编号）
export function filterSets(records, filters) {
  const f = normalizeFilters(filters);
  const kw = f.q.toLowerCase();
  const partsNeed = f.parts === '' ? null : toInt(f.parts, null);
  return (Array.isArray(records) ? records : []).filter((r) => {
    if (!r) return false;
    if (kw) {
      const hay = `${str(r.title)} ${str(r.biz_key)}`.toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    if (f.cls && !(r.classes || []).includes(f.cls)) return false;
    if (partsNeed !== null && Number(r.partCount) !== partsNeed) return false;
    if (f.stat && !(r.bonuses || []).some((b) => bonusMatchesKeyword(b, f.stat))) return false;
    if (f.complete === 'complete' && r.completeness !== 'complete') return false;
    if (f.complete === 'missing' && r.completeness !== 'missing') return false;
    return true;
  });
}

// 前端分页（每页 60）：返回当前页切片与页码信息；越界页夹紧到最后一页
export function paginateSets(list, page, pageSize = PAGE_SIZE) {
  const all = Array.isArray(list) ? list : [];
  const size = Math.max(toInt(pageSize, PAGE_SIZE) || PAGE_SIZE, 1);
  const pages = Math.max(Math.ceil(all.length / size), 1);
  const cur = Math.min(Math.max(toInt(page, 1) || 1, 1), pages);
  const start = (cur - 1) * size;
  return { items: all.slice(start, start + size), page: cur, pages, pageSize: size, total: all.length };
}

// ─── 详情（综合概览） ───

// 成员行：能在原版道具索引里找到才算「已登记」；找不到 → 标红，不伪造名字/图标
// itemIds 为 null（未加载）时退回后端 uid 口径（uid 为空才算缺失），不臆断缺失
export function memberRows(detail, itemIds) {
  const known = toKnownSet(itemIds);
  const members = Array.isArray(detail && detail.members) ? detail.members : [];
  return members.map((m) => {
    const id = str(m && m.item_id);
    const found = known ? (id !== '' && known.has(id)) : !!(m && m.uid);
    const recordedName = (m && m.name) || '';
    return {
      item_id: m ? m.item_id : null,
      id,
      name: found ? recordedName : '',
      recorded_name: recordedName,
      item_type: found ? str(m && m.item_type) : '',
      uid: found ? str(m && m.uid) : '',
      image: found ? ((m && m.image) || null) : { url: '', missing: true, reason: 'not_found' },
      missing: !found,
      label: found ? (recordedName || `#${id}`) : `${MISSING_MEMBER_TEXT} #${id}`,
    };
  });
}

// 成员完成度：已找到 / 缺失 / 完成率
export function completenessOf(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const missing = list.filter((r) => r && r.missing);
  const total = list.length;
  const found = total - missing.length;
  return {
    total,
    found,
    missingCount: missing.length,
    missingIds: missing.map((r) => r.id),
    rate: total ? Math.round((found / total) * 100) : 0,
    complete: total > 0 && missing.length === 0,
  };
}

// 按属性汇总加成：同 stat 合并条数与数值合计；附中文名、职业、等级、未实装条数、占比
export function summarizeBonuses(bonuses) {
  const map = new Map();
  let total = 0;
  for (const b of Array.isArray(bonuses) ? bonuses : []) {
    if (!b) continue;
    const stat = str(b.stat);
    if (!stat) continue;
    total += 1;
    let a = map.get(stat);
    if (!a) {
      a = { stat, count: 0, total: 0, min: null, max: null, implemented: 0, classes: new Set(), levels: new Set(), fields: new Set() };
      map.set(stat, a);
    }
    const amount = Number(b.amount) || 0;
    a.count += 1;
    a.total += amount;
    a.min = a.min === null ? amount : Math.min(a.min, amount);
    a.max = a.max === null ? amount : Math.max(a.max, amount);
    if (str(b.field)) {
      a.implemented += 1;
      a.fields.add(str(b.field));
    }
    if (str(b.class)) a.classes.add(str(b.class));
    a.levels.add(toInt(b.level, 0) || 0);
  }
  const rows = [...map.values()].map((a) => {
    const classes = normalizeClasses([...a.classes]);
    return {
      stat: a.stat,
      label: statLabel(a.stat),
      count: a.count,
      total: a.total,
      min: a.min,
      max: a.max,
      implemented: a.implemented,
      unimplemented: a.count - a.implemented,
      classes,
      classText: classTextOf(classes),
      levels: [...a.levels].sort((x, y) => x - y),
      fields: [...a.fields].sort(),
      share: total ? a.count / total : 0,
    };
  });
  rows.sort((x, y) => y.count - x.count || Math.abs(y.total) - Math.abs(x.total) || x.stat.localeCompare(y.stat));
  return rows;
}

// 所需部件（required_item_ids）与成员登记（members[].item_id）的差异
export function requiredDiff(requiredIds, memberIds) {
  const req = (Array.isArray(requiredIds) ? requiredIds : []).map((x) => str(x)).filter(Boolean);
  const mem = (Array.isArray(memberIds) ? memberIds : []).map((x) => str(x)).filter(Boolean);
  const memSet = new Set(mem);
  const reqSet = new Set(req);
  const matched = req.filter((id) => memSet.has(id));
  const missing = req.filter((id) => !memSet.has(id));
  const extra = mem.filter((id) => !reqSet.has(id));
  return {
    required: req,
    memberIds: mem,
    matched,
    missing,
    extra,
    same: missing.length === 0 && extra.length === 0,
  };
}
