// catalogCardModel.js — 通用分类页（CatalogList / CatalogDetail）卡片与只读模型纯函数
// 不依赖 Vue / DOM / 网络，供页面组件与 tests/catalog_cards_readonly.test.mjs 共用。
//
// 口径（AB-PLAN-31 / AB-REQ-35 / A137）：
// 1. 只读分类由 /api/categories（或 /api/categories/:key/editor）的 read_only 字段动态判定，
//    **不硬编码分类清单**；字段缺失时逐级回退，全部缺失才按「可写」处理。
// 2. 缺图是一等状态：没有 preview_path / preview.missing 一律 missing:true + 原因，绝不回退到别的图冒充。
// 3. 卡片关键属性来自「列表列（editor 常改组的字段）」，最多 4 项，空值如实省略、不补 0。
// 4. 只读分类的详情只做只读字段展示（readOnlyFieldGroups），不渲染可写编辑器。

export const CATALOG_CARD_KIND = 'catalog';
export const CARD_STAT_LIMIT = 4; // 3–5 项关键属性，默认取 4
export const READONLY_BADGE = '只读浏览';
export const VIEW_MODES = ['card', 'table'];
export const VIEW_STORAGE_KEY = 'assetboard.catalog.view';

// 缺图原因（与 PreviewImage 的 REASON_TEXT / 后端 resolvePreview 的 reason 口径一致）
export const MISSING_REASON_BY_CATEGORY = {
  skill: 'no_icon',
  npc: 'no_face',
  original_npc: 'no_face',
  original_monster: 'no_face',
  monster: 'no_face',
  map: 'no_atlas',
};

const hasOwn = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);

export function isEmpty(v) {
  return v === undefined || v === null || v === '';
}

export function missingReasonFor(category) {
  return MISSING_REASON_BY_CATEGORY[String(category || '')] || 'no_image';
}

// 字段值 → 卡片/只读展示文本（空值返回 '' 以便调用方跳过；不把空数组/空对象显示成假数据）
export function fmtValue(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? '是' : '否';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  if (typeof v === 'string') {
    const s = v.trim();
    return s.length > 48 ? s.slice(0, 47) + '…' : s;
  }
  if (Array.isArray(v)) {
    if (!v.length) return '';
    const s = v
      .map((x) => (x === null || x === undefined ? '' : (typeof x === 'object' ? JSON.stringify(x) : String(x))))
      .filter((x) => x !== '')
      .join('、');
    if (!s) return '';
    return s.length > 48 ? s.slice(0, 47) + '…' : s;
  }
  if (typeof v === 'object') {
    if (!Object.keys(v).length) return '';
    const s = JSON.stringify(v);
    return s.length > 48 ? s.slice(0, 47) + '…' : s;
  }
  return String(v);
}

// 图片模型：列表行用 preview_path，详情用 preview{path,missing,reason}；缺图显式 missing + reason
export function catalogImage(row, category, toUrl) {
  const r = row || {};
  const pv = r.preview && typeof r.preview === 'object' ? r.preview : null;
  const path = !isEmpty(r.preview_path) ? String(r.preview_path) : (pv && !pv.missing ? String(pv.path || '') : '');
  const reason = (pv && pv.missing && pv.reason) || missingReasonFor(category);
  if (!path) return { url: '', missing: true, reason };
  return { url: typeof toUrl === 'function' ? toUrl(path) : path, missing: false, reason: '' };
}

// 关键属性：服务端 stats（map/monster 等）优先，其余从列表列 cols 补足；去重、去空、封顶
export function statsFromRow(row, columns, max = CARD_STAT_LIMIT) {
  const r = row || {};
  const limit = Number.isFinite(max) && max > 0 ? max : CARD_STAT_LIMIT;
  const out = [];
  const seen = new Set();
  const push = (label, value) => {
    const l = String(label === undefined || label === null ? '' : label).trim();
    const v = fmtValue(value);
    if (!l || v === '' || seen.has(l)) return;
    seen.add(l);
    out.push({ label: l, value: v });
  };
  for (const s of Array.isArray(r.stats) ? r.stats : []) {
    if (out.length >= limit) break;
    if (s && typeof s === 'object') push(s.label, s.value);
  }
  const cols = r.cols && typeof r.cols === 'object' && !Array.isArray(r.cols) ? r.cols : null;
  if (cols) {
    for (const c of Array.isArray(columns) ? columns : []) {
      if (out.length >= limit) break;
      if (!c || isEmpty(c.key)) continue;
      push(c.label || c.key, cols[c.key]);
    }
  }
  return out;
}

// 列表行 → Card 投影（字段与 lib/cardModels.js 的 toCardModel 兼容：uid/kind/title/subtitle/image/badges/stats/status）
export function catalogCard(row, opts = {}) {
  const r = row || {};
  const category = opts.category || r.category || '';
  const image = catalogImage(r, category, opts.toUrl);
  const title = r.name || r.biz_key || r.id || '未命名';
  const sub = [];
  if (!isEmpty(r.biz_key)) sub.push('#' + r.biz_key);
  if (!isEmpty(r.subtype)) sub.push(String(r.subtype));
  const badges = [];
  if (opts.readOnly) badges.push({ label: READONLY_BADGE, type: 'warning' });
  return {
    uid: 'cat:' + String(r.id || r.biz_key || ''),
    kind: CATALOG_CARD_KIND,
    category,
    asset_id: r.id || '',
    biz_key: isEmpty(r.biz_key) ? '' : r.biz_key,
    title,
    subtitle: sub.join(' · '),
    image,
    badges,
    stats: statsFromRow(r, opts.columns),
    status: r.status || '',
  };
}

// ── 只读分类判定（动态读 read_only 字段，不硬编码清单）──

// 单个元数据对象（/api/categories 行 或 /api/categories/:key/editor 返回）→ { known, readOnly, reason }
export function normalizeReadOnly(meta) {
  if (!meta || typeof meta !== 'object' || !hasOwn(meta, 'read_only')) {
    return { known: false, readOnly: false, reason: '' };
  }
  const raw = meta.read_only;
  const readOnly = raw === true || raw === 1 || raw === 'true';
  const reason = readOnly ? String(meta.read_only_reason || '该分类为只读浏览（未开放写回）') : '';
  return { known: true, readOnly, reason };
}

// /api/categories 列表 → { key: { readOnly, reason } }（只收带 read_only 字段的分类）
export function buildReadOnlyMap(categories) {
  const out = {};
  for (const c of Array.isArray(categories) ? categories : []) {
    if (!c || !c.key) continue;
    const n = normalizeReadOnly(c);
    if (n.known) out[String(c.key)] = { readOnly: n.readOnly, reason: n.reason };
  }
  return out;
}

// 只读分类 key 清单（按 read_only 字段）
export function readOnlyCategoryKeys(categories) {
  return Object.entries(buildReadOnlyMap(categories))
    .filter(([, v]) => v.readOnly)
    .map(([k]) => k)
    .sort();
}

// 判定顺序：/api/categories 行的 read_only（权威）→ editor 的 read_only（同口径回退）→ 都没有按可写
export function resolveReadOnly(categoryMeta, editorMeta) {
  const c = normalizeReadOnly(categoryMeta);
  if (c.known) return { readOnly: c.readOnly, reason: c.reason, source: 'categories' };
  const e = normalizeReadOnly(editorMeta);
  if (e.known) return { readOnly: e.readOnly, reason: e.reason, source: 'editor' };
  return { readOnly: false, reason: '', source: 'none' };
}

// 只读详情：按 editor 分组列出字段只读值（成对上下限合并成一行；空值显式 —）
export function readOnlyFieldGroups(editor, data) {
  const d = data && typeof data === 'object' ? data : {};
  const groups = Array.isArray(editor && editor.groups) ? editor.groups : [];
  const out = [];
  for (const g of groups) {
    const fields = (g && g.fields) || [];
    // 成对字段的后半（pairLead 指向的 pair 字段）不重复成行
    const pairedKeys = new Set();
    for (const f of fields) if (f && f.pairLead && f.pair) pairedKeys.add(String(f.pair));
    const items = [];
    for (const f of fields) {
      if (!f || !f.key) continue;
      if ((f.pair && !f.pairLead) || pairedKeys.has(String(f.key))) continue;
      let val;
      if (f.pairLead && f.pair) {
        const a = fmtValue(d[f.key]);
        const b = fmtValue(d[f.pair]);
        val = a || b ? `${a || '—'} – ${b || '—'}` : '';
      } else {
        val = fmtValue(d[f.key]);
      }
      items.push({ key: f.key, label: f.label || f.key, value: val === '' ? '—' : val });
    }
    if (items.length) out.push({ name: g.name || '字段', items });
  }
  return out;
}

// ── 列表视图/URL 辅助 ──

// 视图选择：URL ?view= 优先 → 记住的选择 → 默认卡片
export function pickView(queryView, storedView, fallback = 'card') {
  const q = String(queryView || '');
  if (VIEW_MODES.includes(q)) return q;
  const s = String(storedView || '');
  if (VIEW_MODES.includes(s)) return s;
  return VIEW_MODES.includes(fallback) ? fallback : 'card';
}

// 列表页 URL query（不改变既有 q / page 语义；view=card 为默认值不写进 URL）
export function catalogListQuery({ q, page, view, detail } = {}) {
  const out = {};
  if (view === 'table') out.view = 'table';
  const qq = String(q === undefined || q === null ? '' : q).trim();
  if (qq) out.q = qq;
  const p = Number(page);
  if (Number.isFinite(p) && p > 1) out.page = String(Math.floor(p));
  if (!isEmpty(detail)) out.detail = String(detail);
  return out;
}

// 卡片视图空态文案（区分搜索无结果与分类暂无数据）
export function catalogEmptyText({ q } = {}) {
  const qq = String(q || '').trim();
  if (qq) return { title: '没有匹配的结果', hint: `未找到与「${qq}」匹配的条目，可清空搜索或切换分类` };
  return { title: '暂无数据', hint: '请到 系统 → 导入与备份 执行导入' };
}
