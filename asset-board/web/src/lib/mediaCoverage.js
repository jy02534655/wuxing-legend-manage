// mediaCoverage.js — 素材中心覆盖度与缺图归因（AB-PLAN-34 / AB-REQ-38 / A140）纯函数
// 不依赖 Vue / DOM / 网络；由 views/Media.vue 与 tests/media_coverage.test.mjs 共用。
//
// 口径（docs/并行开发分工-长尾补齐四会话-2026-12-30.md §4）：
// 1. 覆盖度按「分类分组」统计 命中 / 总数 / 覆盖率 / 缺图原因；数据只来自现有只读接口：
//    GET /api/assets?category=<cat>&columns=...（preview_path = 后端 resolvePreview 的真实命中）
//    GET /api/media（头像索引文件名）、GET /api/validate?code=missing_media（引用缺文件）。
// 2. 缺图是一等状态：缺图必须显式占位并标原因（no_icon / no_face / no_atlas / missing_media），
//    **禁止回退到其他图片冒充**。
// 3. R 层 NPC 头像（original_npc）后端 resolvePreview 尚未接入（preview_path 恒为空），
//    本模块按 original_npc.image 与 assets/ui/npc_faces/export-manifest.json 的 index 口径，
//    用 /api/media 里 npc_face 文件名 frame_<index:06d> 对照复算（实测 manifest index 与文件名 91/91 一致）。
// 4. 未命中归因分两类：source_missing（源数据无 image/npc_image 等索引字段）与
//    index_miss（有索引但 manifest 未命中或文件缺失）；只如实分类，不伪造素材。

export const MISSING_REASONS = ['no_icon', 'no_face', 'no_atlas', 'missing_media'];

export const REASON_META = {
  no_icon: { label: '图标缺失', desc: '源数据无图标索引，或 assets/ui/icons/** 对应图标文件不存在' },
  no_face: { label: '头像缺失', desc: '源数据无头像索引，或 export-manifest 未命中 / 头像文件不存在' },
  no_atlas: { label: '图集缺失', desc: '地图瓦片包 atlases 首图不存在' },
  missing_media: { label: '引用文件缺失', desc: '资产引用的 res:// 文件在游戏仓磁盘上确实不存在' },
};

// 覆盖度分组（key = /api/assets 的 category；reason = 该组缺图时的归一原因）
export const COVERAGE_GROUPS = [
  { key: 'original_item', label: '道具图标', layer: 'R 层 original_item', reason: 'no_icon', sourceField: 'image' },
  { key: 'item', label: '道具图标', layer: 'Demo 层 item', reason: 'no_icon', sourceField: 'item_id' },
  { key: 'original_monster', label: '怪物头像', layer: 'R 层 original_monster', reason: 'no_face', sourceField: 'image' },
  { key: 'original_npc', label: 'NPC 头像', layer: 'R 层 original_npc', reason: 'no_face', sourceField: 'image', faceFromMedia: true },
  { key: 'npc', label: 'NPC 头像', layer: 'Demo 层 npc', reason: 'no_face', sourceField: 'npc_image' },
  { key: 'skill', label: '技能图标', layer: 'skill', reason: 'no_icon', sourceField: 'skill_id' },
  { key: 'map', label: '地图缩略图', layer: 'map（瓦片首图）', reason: 'no_atlas', sourceField: 'map_pack_id' },
];

// 复算基线（2026-12-30 评审事实 §0.4 / 实测，见 docs/并行开发分工-长尾补齐四会话-2026-12-30.md §4）
export const REVIEW_BASELINE = {
  original_item: { hit: 1496, total: 1599, note: '评审 §0.4' },
  item: { hit: 180, total: 297, note: '评审 §0.4（Demo 层）' },
  original_monster: { hit: 43, total: 410, note: '评审 §0.4' },
  original_npc: { hit: 99, total: 170, note: '评审 §0.4' },
  npc: { hit: 12, total: 47, note: '2026-12-30 实测' },
  skill: { hit: 109, total: 109, note: 'AB-PLAN-21' },
  map: { hit: 48, total: 234, note: '2026-12-30 实测' },
};

export const MISSING_MEDIA_REASON = 'missing_media';
export const MISSING_MEDIA_NOTICE = '真实缺文件，不可在本管理台补齐：这些 res:// 路径在游戏仓磁盘上确实不存在；本页只读展示与导出清单，不新建、不替换、不借用其他图标冒充。';

const isEmpty = (v) => v === undefined || v === null || v === '';

export function normalizeReason(reason) {
  const s = String(reason || '').trim();
  return MISSING_REASONS.includes(s) ? s : 'unknown';
}

export function reasonLabel(reason) {
  const r = normalizeReason(reason);
  return REASON_META[r] ? REASON_META[r].label : '未知原因';
}

export function reasonDesc(reason) {
  const r = normalizeReason(reason);
  return REASON_META[r] ? REASON_META[r].desc : '';
}

export function attributionLabel(a) {
  if (a === 'source_missing') return '源数据缺失';
  if (a === 'index_miss') return '索引未命中/文件缺失';
  return '';
}

// 头像文件名：frame_<index 补零 6 位>.png（export-manifest.json 的 index 与文件名实测一一对应）
export function faceName(n) {
  if (isEmpty(n)) return '';
  const i = Number(n);
  if (!Number.isFinite(i) || i < 0) return '';
  return 'frame_' + String(Math.trunc(i)).padStart(6, '0');
}

// /api/media → 头像文件名集合（按 meta.group 分桶）
export function faceNameIndex(mediaItems) {
  const out = { npc_face: new Set(), monster_face: new Set() };
  for (const m of Array.isArray(mediaItems) ? mediaItems : []) {
    const g = m && m.meta && m.meta.group;
    const name = m && m.meta && m.meta.name;
    if ((g === 'npc_face' || g === 'monster_face') && name) out[g].add(String(name));
  }
  return out;
}

export function fmtRate(hit, total) {
  const t = Number(total);
  const h = Number(hit);
  if (!Number.isFinite(t) || t <= 0) return '—';
  return ((h / t) * 100).toFixed(1) + '%';
}

// 单个资产在所属分组里的命中 / 缺图判定
export function evalAssetCoverage(group, item, ctx = {}) {
  const cols = (item && item.cols) || {};
  if (group.faceFromMedia) {
    const name = faceName(cols[group.sourceField]);
    const set = ctx.npcFaces;
    if (name && set && set.has(name)) return { hit: true, reason: '', attribution: '' };
    return { hit: false, reason: group.reason, attribution: name ? 'index_miss' : 'source_missing' };
  }
  if (item && item.preview_path) return { hit: true, reason: '', attribution: '' };
  const src = cols[group.sourceField];
  return { hit: false, reason: group.reason, attribution: isEmpty(src) ? 'source_missing' : 'index_miss' };
}

export function coverageForGroup(group, items, ctx = {}) {
  const list = Array.isArray(items) ? items : [];
  let hit = 0;
  const attribution = { source_missing: 0, index_miss: 0 };
  const samples = [];
  for (const it of list) {
    const r = evalAssetCoverage(group, it, ctx);
    if (r.hit) { hit += 1; continue; }
    attribution[r.attribution] += 1;
    if (samples.length < 3) samples.push({ biz_key: it.biz_key || '', name: it.name || '', attribution: r.attribution });
  }
  const total = list.length;
  const base = REVIEW_BASELINE[group.key] || null;
  return {
    key: group.key,
    label: group.label,
    layer: group.layer,
    reason: group.reason,
    hit,
    total,
    missing: total - hit,
    rate: total > 0 ? hit / total : 0,
    rateText: fmtRate(hit, total),
    attribution,
    samples,
    baseline: base,
    baselineOk: base ? (base.hit === hit && base.total === total) : null,
  };
}

// ─── missing_media（/api/validate 的 issues）───
export function parseResPath(message) {
  const m = String(message || '').match(/res:\/\/[^\s"'，,;；)）]+/);
  return m ? m[0] : '';
}

function countBy(rows, field) {
  const out = {};
  for (const r of rows) {
    const k = String(r[field] === undefined || r[field] === null ? '' : r[field]);
    out[k] = (out[k] || 0) + 1;
  }
  return out;
}

export function buildMissingMedia(issues) {
  const rows = (Array.isArray(issues) ? issues : [])
    .filter((i) => i && i.code === MISSING_MEDIA_REASON)
    .map((i) => ({
      category: String(i.category || ''),
      biz_key: String(i.biz_key === undefined || i.biz_key === null ? '' : i.biz_key),
      field: String(i.field || ''),
      res_path: parseResPath(i.message),
      reason: MISSING_MEDIA_REASON,
      asset_id: String(i.asset_id || ''),
      message: String(i.message || ''),
    }));
  return {
    rows,
    total: rows.length,
    byCategory: countBy(rows, 'category'),
    byField: countBy(rows, 'field'),
    byReason: countBy(rows, 'reason'),
  };
}

export function filterMissingMedia(rows, filter = {}) {
  const category = filter.category ? String(filter.category) : '';
  const reason = filter.reason ? normalizeReason(filter.reason) : '';
  const q = String(filter.q || '').trim().toLowerCase();
  return (Array.isArray(rows) ? rows : []).filter((r) => {
    if (category && r.category !== category) return false;
    if (reason && normalizeReason(r.reason) !== reason) return false;
    if (q && !(`${r.biz_key} ${r.res_path} ${r.category} ${r.field} ${r.asset_id}`.toLowerCase().includes(q))) return false;
    return true;
  });
}

export function csvEscape(v) {
  const s = v === undefined || v === null ? '' : String(v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export const MISSING_MEDIA_CSV_HEADER = ['分类', 'biz_key', '字段', '缺图原因', '原始路径', '资产ID', '校验消息'];

// CSV：BOM + CRLF，字段含逗号/引号/换行时按 RFC4180 转义；只读导出，不改任何源文件
export function missingMediaToCsv(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const lines = [MISSING_MEDIA_CSV_HEADER.map(csvEscape).join(',')];
  for (const r of list) {
    lines.push([
      r.category, r.biz_key, r.field, normalizeReason(r.reason), r.res_path, r.asset_id, r.message,
    ].map(csvEscape).join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

// 复制清单：制表符分隔，首行给出总数与「不可补齐」声明
export function missingMediaToText(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const head = [`# missing_media ${list.length} 条（${MISSING_MEDIA_NOTICE}）`];
  const lines = list.map((r) => [r.category, r.biz_key, r.field, normalizeReason(r.reason), r.res_path].join('\t'));
  return [...head, ...lines].join('\n');
}

// ─── 总装：Media.vue 调用一次得到整块看板数据 ───
export function buildCoverage(input = {}) {
  const assets = input.assets && typeof input.assets === 'object' ? input.assets : {};
  const media = Array.isArray(input.media) ? input.media : [];
  const faces = faceNameIndex(media);
  const ctx = { npcFaces: faces.npc_face };
  const groups = COVERAGE_GROUPS.map((g) => coverageForGroup(g, assets[g.key] || [], ctx));
  const totals = groups.reduce((a, g) => {
    a.hit += g.hit; a.total += g.total; a.missing += g.missing;
    return a;
  }, { hit: 0, total: 0, missing: 0 });
  totals.rate = totals.total > 0 ? totals.hit / totals.total : 0;
  totals.rateText = fmtRate(totals.hit, totals.total);
  const missingMedia = buildMissingMedia(input.issues || []);
  return {
    groups,
    totals,
    missingMedia,
    mediaIndex: {
      total: media.length,
      npc_face: faces.npc_face.size,
      monster_face: faces.monster_face.size,
    },
  };
}

// 供页面展示的摘要文案（如「card 49 · divination 2」）
export function byCategoryText(byCategory) {
  const o = byCategory && typeof byCategory === 'object' ? byCategory : {};
  return Object.entries(o).map(([k, v]) => `${k} ${v}`).join(' · ') || '无';
}
