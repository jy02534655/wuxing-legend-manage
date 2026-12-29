// formatFingerprint.js — 源文件格式指纹（缩进 / 换行风格 / 末尾换行 / BOM）
//
// 用途：写回时原样保留源文件格式，避免整份重排。
// 背景：asset-board 原先固定用 JSON.stringify(json, null, 2) + 换行 写回，
// 而真实源文件里 items/shops/achievements/balance 是 CRLF、base_stat 是 CRLF+TAB、
// achievements.json 还没有末尾换行——写一次就把整份文件重排：
//   1) git diff 变成全文件改动，review 成本爆炸；
//   2) 文件 sha256 变化 → 同文件其它条目全被误判为 drift（R1 误报根因之一）。
//
// 指纹只描述「怎么写」，不描述「写什么」；写回前后指纹必须一致。

/**
 * 从源文件文本探测格式指纹。
 * @param {string} text
 * @returns {{indent: string, eol: string, trailingNewline: boolean, bom: boolean}}
 */
export function detectFingerprint(text) {
  const src = String(text ?? '');
  const bom = src.charCodeAt(0) === 0xfeff;
  const body = bom ? src.slice(1) : src;

  let crlf = 0;
  let lf = 0;
  for (let i = 0; i < body.length; i++) {
    if (body.charCodeAt(i) === 10) {
      if (i > 0 && body.charCodeAt(i - 1) === 13) crlf++;
      else lf++;
    }
  }
  const eol = crlf > lf ? '\r\n' : '\n';

  let minLen = Infinity;
  let sample = null;
  for (const line of body.split(/\r\n|\n/)) {
    const m = line.match(/^[ \t]+/);
    if (m && m[0].length < minLen) {
      minLen = m[0].length;
      sample = m[0];
    }
  }
  // 没有缩进行：单行紧凑 JSON → 空缩进（JSON.stringify 输出紧凑格式）；多行但无缩进 → 退回 2 空格
  const indent = sample !== null ? sample : (body.trim().includes('\n') ? '  ' : '');

  return { indent, eol, trailingNewline: body.endsWith('\n'), bom };
}

/**
 * 按指纹序列化（键序与传入对象一致；缩进 / 换行 / 末尾换行 / BOM 与指纹一致）。
 * @param {any} json
 * @param {{indent: string, eol: string, trailingNewline: boolean, bom: boolean}} fp
 * @returns {string}
 */
export function serializeWithFingerprint(json, fp) {
  const f = fp || { indent: '  ', eol: '\n', trailingNewline: true, bom: false };
  let text = JSON.stringify(json, null, f.indent);
  if (f.eol !== '\n') text = text.split('\n').join(f.eol);
  if (f.trailingNewline && !text.endsWith(f.eol)) text += f.eol;
  if (f.bom) text = '\uFEFF' + text;
  return text;
}

/** 两个指纹是否一致（写回前后自检用） */
export function sameFingerprint(a, b) {
  if (!a || !b) return false;
  return a.indent === b.indent && a.eol === b.eol && a.trailingNewline === b.trailingNewline && a.bom === b.bom;
}

/** 指纹的可读描述（写进 manifest / 日志，便于排查） */
export function describeFingerprint(fp) {
  if (!fp) return '';
  const eol = fp.eol === '\r\n' ? 'CRLF' : 'LF';
  const indent = fp.indent === '\t' ? 'TAB' : (fp.indent === '' ? 'none' : fp.indent.length + 'sp');
  return 'indent=' + indent + ' eol=' + eol + ' trailingNewline=' + (fp.trailingNewline ? 'Y' : 'N') + ' bom=' + (fp.bom ? 'Y' : 'N');
}
