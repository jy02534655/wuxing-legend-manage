// refPanel.js — 引用面板的数据整形（纯逻辑，不依赖 Vue，可被 Node 直接 import 做单测）
//
// 引用口径来自后端 core/relations.js（asset_relation）：from = 引用方，to = 被引用方。
// GET /api/assets/:id/refs 返回 out（本资产引用了谁）与 in（谁引用了本资产），
// 每行带 from_* / to_* 的对方资产名、分类与业务主键（AB-022 后端补齐）。
// 这里把两行关系整理成界面能直接渲染的两组，并给出对方的跳转路径。

const LIST_PATHS = { item: '/items', monster: '/monsters', map: '/maps' };

// 分类 → 详情路由：道具 / 怪物 / 地图有专属页面，其余分类走通用 catalog 详情
export function assetPath(category, id) {
  const c = String(category || '');
  const base = LIST_PATHS[c] || ('/catalog/' + c);
  return id ? base + '/' + id : base;
}

// side='in' → 对方是引用方（from）；side='out' → 对方是被引用方（to）
function peerOf(row, side) {
  const pre = side === 'out' ? 'to' : 'from';
  return {
    id: row[pre + '_id'] || '',
    name: row[pre + '_name'] || '',
    biz_key: row[pre + '_biz_key'] || '',
    category: row[pre + '_category'] || '',
    relation: row.relation || '',
  };
}

export function buildRelationGroups(refs) {
  const r = refs || {};
  const list = (v) => (Array.isArray(v) ? v : []);
  const map = (rows, side) => list(rows).map((row) => {
    const p = peerOf(row, side);
    return {
      ...p,
      label: p.name || p.biz_key || p.id,
      relation_label: p.relation || '（未标注引用字段）',
      path: assetPath(p.category, p.id),
    };
  });
  return {
    inbound: map(r.in, 'in'),       // 谁引用了它
    outbound: map(r.out, 'out'),   // 它引用了谁
    textual: list(r.textRefs).map((x) => ({
      id: x.id || '',
      label: x.name || x.biz_key || x.id,
      biz_key: x.biz_key || '',
      category: x.category || '',
      path: assetPath(x.category, x.id),
    })),
  };
}

export function relationTotal(groups) {
  const g = groups || {};
  return (g.inbound ? g.inbound.length : 0) + (g.outbound ? g.outbound.length : 0);
}