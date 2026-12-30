// cardModels.js — 卡片模型纯函数（不依赖 Vue / DOM，供组件与 ui_cards.test.mjs 共用）
// 输入为 §4.1 统一 Card 投影与可选的原始投影；输出为 AssetCard 直接可渲染的模型。
// 口径：缺图是一等状态（不伪造图）、演示角标以 item.badges 为准不重复加、stats 每类最多 4 项。

export const MISSING_LABEL = '缺图';
export const DEMO_LABEL = '演示';

// 每类卡片保留的关键属性数量上限（评审 §2 Q3：2–4 项）
export const KIND_STAT_LIMIT = {
  item: 4,
  monster: 3,
  map: 4,
  set: 2,
  quest: 4,
  npc: 3,
};

// 按 kind / group 的优先属性 label 顺序（服务端已裁剪；这里做二次兜底裁剪）
export const STAT_PRIORITY = {
  item: ['回复量', '攻击', '防御', '需求等级', '职业', '学习技能', '堆叠', '价格'],
  monster: ['等级', 'HP', '经验'],
  map: ['等级段', '怪种数', '区域数', 'BOSS'],
  set: ['部件数', '加成条数'],
  quest: ['类型', '等级', '发布 NPC', '目标数'],
  npc: ['地图', '分类', '台词条数'],
};

export function isEmpty(v) {
  return v === undefined || v === null || v === '';
}

// 统一图片对象：缺 url / missing 时一律归为缺图，绝不回退到其他图
export function normalizeImage(image) {
  if (!image || typeof image !== 'object') {
    return { url: '', missing: true, reason: 'no_image' };
  }
  const url = typeof image.url === 'string' ? image.url : '';
  const missing = image.missing === true || !url;
  return {
    url: missing ? '' : url,
    missing,
    reason: missing ? (image.reason || 'no_image') : '',
  };
}

export function isDemoBadge(b) {
  return !!b && b.label === DEMO_LABEL;
}

export function statusInfo(status) {
  if (status === 'draft') return { label: '草稿', type: 'warning' };
  if (status === 'published') return { label: '已发布', type: 'success' };
  if (status === 'archived') return { label: '已归档', type: 'info' };
  return { label: status || '—', type: 'info' };
}

// 徽标：保留服务端 badges（演示 / BOSS / 安全区 / 问题等），补充缺图徽标；
// source==='demo' 时若服务端未带「演示」则补一个，已有则不重复加。
export function buildBadges(item) {
  const src = item || {};
  const out = [];
  const seen = new Set();
  const push = (label, type = 'info') => {
    const key = String(label || '').trim();
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push({ label: key, type: type || 'info' });
  };
  for (const b of Array.isArray(src.badges) ? src.badges : []) {
    if (!b) continue;
    if (typeof b === 'string') push(b, 'info');
    else push(b.label, b.type || 'info');
  }
  if (src.source === 'demo') push(DEMO_LABEL, 'info');
  const img = normalizeImage(src.image);
  if (img.missing) push(MISSING_LABEL, 'warning');
  return out;
}

// 关键属性裁剪：过滤空值、去重 label、按 kind 优先顺序、最多 2–4 项（缺则如实少给）
export function pickStats(item, max) {
  const src = item || {};
  const list = (Array.isArray(src.stats) ? src.stats : [])
    .filter((s) => s && !isEmpty(s.label) && !isEmpty(s.value))
    .map((s) => ({ label: String(s.label), value: String(s.value) }));
  const limit = Number.isFinite(max) ? max : (KIND_STAT_LIMIT[src.kind] || 4);
  const priority = STAT_PRIORITY[src.kind] || [];
  const rank = (label) => {
    const i = priority.indexOf(label);
    return i < 0 ? 999 : i;
  };
  // 稳定排序：优先保留已知关键属性顺序，未知 label 保持原顺序；group=skillbook 等给服务端已裁剪结果原样
  const ordered = list
    .map((s, i) => ({ ...s, _i: i }))
    .sort((a, b) => rank(a.label) - rank(b.label) || a._i - b._i)
    .map(({ _i, ...s }) => s);
  const seen = new Set();
  const out = [];
  for (const s of ordered) {
    if (seen.has(s.label)) continue;
    seen.add(s.label);
    out.push(s);
    if (out.length >= limit) break;
  }
  return out;
}

export function cardTitle(item) {
  const src = item || {};
  return src.title || src.name || (src.biz_key !== undefined && src.biz_key !== null ? `#${src.biz_key}` : '未命名');
}

export function cardSubtitle(item) {
  const src = item || {};
  if (src.subtitle) return String(src.subtitle);
  const parts = [];
  if (!isEmpty(src.biz_key)) parts.push('#' + src.biz_key);
  if (src.group_label) parts.push(src.group_label);
  return parts.join(' · ');
}

// Card → 渲染模型
export function toCardModel(item) {
  const src = item || {};
  const image = normalizeImage(src.image);
  const status = statusInfo(src.status);
  return {
    uid: src.uid || (src.kind === 'monster' ? 'dm:' : 'di:') + (src.biz_key ?? src.asset_id ?? ''),
    kind: src.kind || 'item',
    title: cardTitle(src),
    subtitle: cardSubtitle(src),
    group: src.group || '',
    group_label: src.group_label || '',
    source: src.source || '',
    source_category: src.source_category || '',
    asset_id: src.asset_id || '',
    linked_asset_id: src.linked_asset_id || null,
    biz_key: src.biz_key ?? '',
    image,
    badges: buildBadges(src),
    stats: pickStats(src),
    status: src.status || '',
    statusLabel: status.label,
    statusType: status.type,
    tags: Array.isArray(src.tags) ? src.tags.slice() : [],
    raw: src,
  };
}

// 卡片是否缺图（列表筛选/统计复用）
export function cardMissingImage(item) {
  return normalizeImage(item && item.image).missing;
}

// 列表空态文案：未导入与筛选无结果区分（承接 AB-025）
export function emptyStateText({ meta, q, group, total } = {}) {
  if (meta && meta.imported === false) {
    return {
      title: '该分类尚未导入',
      hint: '请到 系统 → 导入与备份 执行导入',
    };
  }
  if (q) return { title: '没有匹配的结果', hint: `未找到与「${q}」匹配的条目，可清空搜索或切换分类` };
  if (group && group !== 'all') return { title: '该分类下暂无条目', hint: '可切换到「全部」或调整来源/缺图筛选' };
  if (total === 0) return { title: '暂无数据', hint: '请到 系统 → 导入与备份 执行导入' };
  return { title: '暂无数据', hint: '' };
}

// 统计徽标/统计摘要（测试与页面共用）
export function summarizeCard(item) {
  const m = toCardModel(item);
  return {
    title: m.title,
    subtitle: m.subtitle,
    badgeLabels: m.badges.map((b) => b.label),
    statLabels: m.stats.map((s) => s.label),
    missing: m.image.missing,
  };
}

// 道具二级分类顺序（与服务端 taxonomy 口径一致，用于 facets 兜底排序；不负责分类实现）
export const ITEM_GROUP_ORDER = [
  'all', 'potion', 'consumable', 'weapon', 'armor', 'helmet', 'accessory', 'belt_boots',
  'skillbook', 'material', 'card', 'treasure_map', 'costume', 'companion', 'quest_item', 'other',
];

export function sortGroups(groups) {
  const list = Array.isArray(groups) ? groups.slice() : [];
  const idx = (k) => {
    const i = ITEM_GROUP_ORDER.indexOf(k);
    return i < 0 ? 999 : i;
  };
  return list.sort((a, b) => idx(a && a.key) - idx(b && b.key));
}
