// originalItems.js — original/items.json 的 flatten / reverse-flatten（A1）
//
// 源文件结构：items 是 map（key = 数字 original_item_id，字符串化），条目里 stats 是嵌套对象。
// 台账里按「平铺条目」存：stats.<field> 升格为条目字段，编辑器里就是普通可编辑字段；
// 写回时再 unflatten 还原嵌套，文件结构不变。
// 条目级哈希一律按「文件里的原始嵌套条目」计算（见 importers 的 rawForHash），
// 避免 flatten 形态与文件形态哈希不一致导致全量误报 drift。

export const ORIGINAL_ITEM_FILE = 'resources/data/original/items.json';

/** 嵌套条目 → 平铺条目（stats.* 升格为顶层字段） */
export function flattenItem(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return entry;
  const out = { ...entry };
  if (entry.stats !== null && typeof entry.stats === 'object' && !Array.isArray(entry.stats)) {
    for (const [k, v] of Object.entries(entry.stats)) out[`stats.${k}`] = v;
  }
  return out;
}

/** 平铺条目 → 嵌套条目（stats.* 收回 stats 对象；键序保持原样，避免整条目重排） */
export function unflattenItem(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return data;
  const out = {};
  const stats = {};
  let statsWritten = false;
  for (const k of Object.keys(data)) {
    if (k.startsWith('stats.')) {
      stats[k.slice('stats.'.length)] = data[k];
      if (!statsWritten) { out.stats = stats; statsWritten = true; }
    } else {
      out[k] = data[k];
    }
  }
  if (!statsWritten && data.stats !== undefined) out.stats = data.stats;
  return out;
}
