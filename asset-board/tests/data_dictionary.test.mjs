// tests/data_dictionary.test.mjs — 会话 CL（AB-PLAN-106 / AB-REQ-110 / A212）：全量数据字典一致性校验
// 端口 5210（只读预留，只做可用性检查，不启常驻服务）；隔离临时项目 + 临时注册库，只读测试真实游戏仓数据源。
// 校验：33 分类覆盖、字段/类型/必填/分组/枚举与现算 schema 一致、中文名与 fieldLabels.js 一致、
//       枚举字典与 options/options_source 一致、只读分类与 READONLY_CATEGORIES/READONLY_BROWSE/WRITABLE 一致、
//       全局配置分组与 configGroups.js 一致、归属登记指纹实测一致且缺口清单完整、文档内路径无死链。
// 用法：node "E:/游戏/我的传奇管理台/asset-board/tests/data_dictionary.test.mjs"
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PROJECT_ROOT = path.resolve(ROOT, '..');
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const SOURCE_DATA = path.join(SOURCE_PROJECT, 'resources', 'data');
const DOC_PATH = process.env.DATA_DICTIONARY_DOC || path.join(PROJECT_ROOT, 'docs', '数据字典-2026-12-30.md');
const OWNERSHIP_DOC = process.env.ASSETBOARD_DOC_PATH || path.join(PROJECT_ROOT, 'docs', '文件权威源归属.md');
const PORT = Number(process.env.DATA_DICTIONARY_TEST_PORT || 5210);
const CJK = /[\u4e00-\u9fa5]/;

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); }
};
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sortJson = (x) => JSON.stringify([...x].sort());

function checkFreePort(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.listen(port, '127.0.0.1', () => srv.close(() => resolve(true)));
  });
}

function copyTree(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    const d = path.join(dest, e.name);
    if (e.isDirectory()) copyTree(s, d);
    else fs.copyFileSync(s, d);
  }
}

function fpDesc(fp) {
  const ind = fp.indent === '\t' ? 'TAB' : (fp.indent === '' ? 'NONE' : `SPACE(${fp.indent.length})`);
  return `${ind} / ${fp.eol === '\r\n' ? 'CRLF' : 'LF'} / 尾换行${fp.trailingNewline ? '✓' : '✗'} / ${fp.bom ? 'BOM' : '无 BOM'}`;
}
function fpCellForFiles(rels) {
  const counts = new Map();
  for (const rel of rels) {
    const abs = path.join(SOURCE_DATA, rel);
    if (!fs.existsSync(abs)) { counts.set('MISSING', (counts.get('MISSING') || 0) + 1); continue; }
    const d = fpDesc(FP.detectFingerprint(fs.readFileSync(abs, 'utf8')));
    counts.set(d, (counts.get(d) || 0) + 1);
  }
  if (counts.size === 1) return [...counts.keys()][0];
  return [...counts.entries()].map(([d, n]) => `${d}（${n} 文件）`).join('；');
}

function docPathMatches(docPath, rel) {
  if (docPath === rel) return true;
  if (!docPath.includes('*')) return false;
  const re = new RegExp('^' + docPath.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*') + '$');
  return re.test(rel);
}

function rowsOf(lines) {
  const rows = [];
  for (const line of lines) {
    const t = line.trim();
    if (!t.startsWith('|')) continue;
    if (/^\|[\s:|-]+\|?$/.test(t)) continue;
    rows.push(t.replace(/^\|/, '').replace(/\|$/, '').split('|').map((s) => s.trim()));
  }
  return rows;
}
function sectionLines(docLines, titleRe) {
  const idx = docLines.findIndex((l) => titleRe.test(l));
  if (idx < 0) return [];
  const out = [];
  for (let i = idx + 1; i < docLines.length; i++) {
    if (/^## \d+\./.test(docLines[i])) break;
    out.push(docLines[i]);
  }
  return out;
}
function stripTicks(s) {
  const m = String(s).match(/^`([^`]*)`$/);
  return m ? m[1] : String(s);
}

const FP = await import(pathToFileURL(path.join(ROOT, 'server/src/core/formatFingerprint.js')).href);
const fieldLabels = await import(pathToFileURL(path.join(ROOT, 'web/src/lib/fieldLabels.js')).href);
const configGroups = await import(pathToFileURL(path.join(ROOT, 'web/src/lib/configGroups.js')).href);
const ogMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/ownershipGuard.js')).href);

const REF_RULES = {
  'quest.giver_npc': '引用：npc',
  'quest.turn_in_npc': '引用：npc',
  'quest.prerequisites': '引用：quest',
  'quest.objectives': '引用：objectives[].target_id',
  'quest.rewards': '引用：rewards.items[].item_id',
  'npc.services': '引用：services[].shop_id',
  'npc.dialogue_entries': '结构校验：validateDialogueEntries',
  'shop.npc_id': '引用：npc',
  'shop.stock_template': '引用：stock_template[]',
  'treasure.map_id': '引用：map',
  'treasure.drop_table_id': '引用：prob_table.table_key',
  'monster.drop_table_id': '引用：prob_table.table_key',
  'monster.card_pool': '引用：prob_table.table_key',
  'map.external_links': '引用：external_links[].target_map',
};
const MEDIA_KEYS = ['icon', 'portrait', 'sprite', 'image'];
const TYPE_ORDER = ['item', 'original_item', 'original_monster', 'original_drop', 'equip_set', 'original_npc', 'original_dialog_page', 'original_map', 'original_map_link', 'original_safe_zone', 'card', 'quest', 'npc', 'shop', 'skill', 'achievement', 'map', 'monster', 'treasure', 'divination', 'spawn', 'achievement_category', 'achievement_series', 'achievement_map_set', 'achievement_title', 'achievement_reward_pack', 'achievement_milestone', 'achievement_cosmetic', 'achievement_shop', 'codex_group', 'codex', 'dungeon', 'teleport_profile'];

async function main() {
  console.log(`[CL0] 数据字典一致性校验（端口 ${PORT} 只读预留，隔离临时项目，不写真实游戏仓）`);
  ok(`端口 ${PORT} 可用且与其它会话不冲突`, await checkFreePort(PORT));
  ok('数据字典文档存在', fs.existsSync(DOC_PATH), DOC_PATH);
  ok('归属登记文档存在', fs.existsSync(OWNERSHIP_DOC), OWNERSHIP_DOC);
  ok('真实游戏仓数据目录存在', fs.existsSync(SOURCE_DATA), SOURCE_DATA);
  if (!fs.existsSync(DOC_PATH) || !fs.existsSync(SOURCE_DATA)) throw new Error('缺少文档或数据源，无法校验');

  const docText = fs.readFileSync(DOC_PATH, 'utf8');
  const docLines = docText.split(/\r?\n/);
  const ownText = fs.readFileSync(OWNERSHIP_DOC, 'utf8');

  // ── 隔离临时项目导入 33 分类（现算 category_def.schema_json）──
  const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-cl-dict-'));
  process.env.ASSETBOARD_DATA_DIR = DATA_DIR;
  const PROJECT_PATH = path.join(DATA_DIR, 'proj');
  fs.mkdirSync(path.join(PROJECT_PATH, 'resources'), { recursive: true });
  try {
    fs.symlinkSync(SOURCE_DATA, path.join(PROJECT_PATH, 'resources', 'data'), process.platform === 'win32' ? 'junction' : 'dir');
  } catch {
    copyTree(SOURCE_DATA, path.join(PROJECT_PATH, 'resources', 'data'));
  }
  const dbMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/db.js')).href);
  const impMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/importers/index.js')).href);
  const pubMod = await import(pathToFileURL(path.join(ROOT, 'server/src/core/publisher.js')).href);

  const project = { id: 'proj_cl_dict_test', name: 'cl-dict-test', path: PROJECT_PATH };
  const db = dbMod.getDb(project);
  try { db.exec('PRAGMA synchronous = OFF;'); } catch { /* noop */ }
  const t0 = Date.now();
  const stats = impMod.importSources(project, db, {});
  const metaByKey = Object.fromEntries(impMod.CATEGORIES.map((c) => [c.key, c]));
  console.log(`  ℹ 隔离导入耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s`);

  console.log('\n[CL1] 33 分类覆盖与总览一致');
  ok('导入无错误', Array.isArray(stats.errors) && stats.errors.length === 0, JSON.stringify(stats.errors).slice(0, 300));
  const catRows = db.prepare('SELECT * FROM category_def ORDER BY sort, key').all();
  const cats = catRows.map((c) => ({ ...c, schema: JSON.parse(c.schema_json || '[]'), count: db.prepare('SELECT COUNT(*) c FROM asset WHERE project_id=? AND category=?').get(project.id, c.key).c }));
  ok('category_def 共 33 个分类', cats.length === 33, `实际 ${cats.length}`);
  ok('分类 key 与 importers.CATEGORIES 完全一致', eq(cats.map((c) => c.key), impMod.CATEGORIES.map((c) => c.key)));
  ok('分类顺序与预期 33 分类清单一致', sortJson(cats.map((c) => c.key)) === sortJson(TYPE_ORDER));
  const totalFields = cats.reduce((n, c) => n + c.schema.length, 0);
  const totalAssets = cats.reduce((n, c) => n + c.count, 0);
  const enumList = [];
  for (const c of cats) for (const f of c.schema) if (f.type === 'enum') enumList.push({ cat: c.key, f });
  const READONLY_CATS = pubMod.READONLY_CATEGORIES;
  const READONLY_BROWSE = Object.keys(pubMod.READONLY_BROWSE || {});
  const WRITABLE = Object.keys(pubMod.WRITABLE || {});
  const readonlyAll = [...new Set([...READONLY_CATS, ...READONLY_BROWSE])].sort();
  ok('文档快照规模与现算一致（33 分类 / 字段 / 资产 / 枚举 / 只读）',
    docText.includes(`**33 分类 / ${totalFields} 字段 / ${totalAssets} 资产 / ${enumList.length} 个枚举字段 / ${readonlyAll.length} 个只读分类**`),
    `现算 ${totalFields} 字段 / ${totalAssets} 资产 / ${enumList.length} 枚举 / ${readonlyAll.length} 只读`);
  ok('文档包含计划/需求/验收编号', docText.includes('AB-PLAN-106') && docText.includes('AB-REQ-110') && docText.includes('A212'));

  const overviewLines = sectionLines(docLines, /^## 2\./);
  const overviewRows = rowsOf(overviewLines).slice(1); // 去表头
  ok('§2 总览表 33 行', overviewRows.length === 33, `实际 ${overviewRows.length}`);
  let overviewOk = overviewRows.length === 33;
  for (let i = 0; i < cats.length && i < overviewRows.length; i++) {
    const c = cats[i], r = overviewRows[i], m = metaByKey[c.key] || {};
    const good = r[1] === `\`${c.key}\`` && r[2] === c.name && r[3] === c.group_name && r[4] === `\`${c.key_field}\``
      && r[5] === `\`${m.name_field || '—'} / ${m.subtype_field || '—'}\`` && r[6] === `\`${c.editor}\``
      && r[7] === String(c.count) && r[8] === String(c.schema.length);
    if (!good) { overviewOk = false; console.log('    总览不符:', c.key, JSON.stringify(r)); }
  }
  ok('§2 总览 33 行逐项与 category_def/CATEGORIES 一致（中文名/分组/主键/名称与子类型/编辑器/资产数/字段数）', overviewOk);

  console.log('\n[CL2] 字段表与现算 schema 一致');
  const blocks = [];
  for (let i = 0; i < docLines.length; i++) {
    const mm = docLines[i].match(/^### 3\.(\d+) (\S+) · (.+)$/);
    if (mm) {
      const body = [];
      for (let j = i + 1; j < docLines.length; j++) {
        if (/^### 3\.|^## \d+\./.test(docLines[j])) break;
        body.push(docLines[j]);
      }
      blocks.push({ idx: Number(mm[1]), key: mm[2], name: mm[3], body });
    }
  }
  ok('§3 共 33 个分类小节', blocks.length === 33, `实际 ${blocks.length}`);
  ok('§3 小节顺序与 33 分类一致', eq(blocks.map((b) => b.key), cats.map((c) => c.key)));
  const SOURCE_FILES_CACHE = new Map();
  const sourceFilesOf = (key) => {
    if (SOURCE_FILES_CACHE.has(key)) return SOURCE_FILES_CACHE.get(key);
    const meta = metaByKey[key] || {};
    const glob = (meta.source_glob || '').replace(/^resources\/data\//, '');
    let rels = [];
    if (glob.includes('*')) {
      const dir = glob.split('/*')[0];
      const absDir = path.join(SOURCE_DATA, dir);
      rels = fs.existsSync(absDir) ? fs.readdirSync(absDir).filter((f) => new RegExp('\\' + glob.slice(glob.indexOf('*')).replace('*', '') + '$').test(f)).sort().map((f) => dir + '/' + f) : [];
    } else if (glob === 'codex') {
      const absDir = path.join(SOURCE_DATA, glob);
      rels = fs.readdirSync(absDir).filter((f) => f.endsWith('.json') || f.endsWith('.tres')).sort().map((f) => glob + '/' + f);
    } else rels = [glob];
    SOURCE_FILES_CACHE.set(key, rels);
    return rels;
  };

  let allFieldRowsOk = true, allMetaOk = true, allFpOk = true;
  let coveredLabels = 0;
  for (const c of cats) {
    const block = blocks.find((b) => b.key === c.key);
    if (!block) { allMetaOk = false; continue; }
    const m = metaByKey[c.key] || {};
    const rels = sourceFilesOf(c.key);
    const metaText = block.body.join('\n');
    const expectedFp = fpCellForFiles(rels);
    const metaOk = metaText.includes(`主键 \`${c.key_field}\``)
      && metaText.includes(`名称字段 \`${m.name_field || '—'}\``)
      && metaText.includes(`子类型字段 \`${m.subtype_field || '—'}\``)
      && metaText.includes(`编辑器 \`${c.editor}\``)
      && metaText.includes(`资产 ${c.count} ｜ 字段 ${c.schema.length}`)
      && metaText.includes(`格式指纹：\`${expectedFp}\``)
      && (rels.length > 2 ? rels.every((r) => r === rels[0] || r === rels[rels.length - 1] ? metaText.includes(`\`${r}\``) : true) && metaText.includes(`共 ${rels.length} 个文件`) : rels.every((r) => metaText.includes(`\`${r}\``)));
    if (!metaOk) { allMetaOk = false; console.log('    分类元信息不符:', c.key, { expectedFp, rels: rels.length }); }
    if (fpCellForFiles(rels) !== expectedFp) allFpOk = false;
    const rows = rowsOf(block.body).slice(1);
    const schemaByKey = new Map(c.schema.map((f) => [f.key, f]));
    const rowKeys = rows.map((r) => stripTicks(r[0]));
    if (!eq(rowKeys, c.schema.map((f) => f.key))) { allFieldRowsOk = false; console.log('    字段集合/顺序不符:', c.key, `doc=${rowKeys.length} schema=${c.schema.length}`); continue; }
    for (const r of rows) {
      if (r.length !== 7) { allFieldRowsOk = false; console.log('    列数不符:', c.key, r[0]); continue; }
      const key = stripTicks(r[0]);
      const f = schemaByKey.get(key);
      const hasL = fieldLabels.hasLabel(key, c.key);
      if (hasL) coveredLabels++;
      const expectedLabel = hasL ? fieldLabels.labelOf(key, c.key) : '—';
      let good = r[1] === expectedLabel && r[2] === `\`${f.type}\`` && r[3] === (f.required ? '必填' : '可选') && r[4] === (f.group || '其他');
      if (good) {
        if (f.type === 'enum') {
          try { good = eq(JSON.parse(stripTicks(r[5])), f.options || []); } catch { good = false; }
        } else good = r[5] === '—';
      }
      if (good) {
        const v = r[6];
        const expectRef = REF_RULES[`${c.key}.${key}`];
        const visibleIf = f.visible_if ? `条件显示（${Object.entries(f.visible_if).map(([k, x]) => `${k}=${x}`).join('&')}）` : null;
        good = v.startsWith('字段级')
          && (f.type === 'enum' ? v.includes('；枚举') : !v.includes('；枚举'))
          && (MEDIA_KEYS.includes(key) ? v.includes('；媒体存在性（res://）') : !v.includes('媒体存在性'))
          && (!visibleIf || v.includes(visibleIf))
          && (!expectRef || v.includes(expectRef));
        if (v.includes('引用：') && !expectRef) good = false;
      }
      if (!good) { allFieldRowsOk = false; console.log('    字段行不符:', `${c.key}.${key}`, JSON.stringify(r)); }
    }
  }
  ok('§3 各分类元信息（主键/名称/子类型/编辑器/资产数/字段数/源文件/格式指纹）与现算一致', allMetaOk);
  ok('§3 全部 33 分类字段行顺序、字段名集合与 schema 完全一致', allFieldRowsOk);
  ok(`§3 中文名与 fieldLabels.js 完全一致（已覆盖 ${coveredLabels}/${totalFields} 字段，其余为 —）`, coveredLabels === cats.reduce((n, c) => n + c.schema.filter((f) => fieldLabels.hasLabel(f.key, c.key)).length, 0));
  ok('§3 类型/必填/分组/枚举取值/校验器逐格一致（含跨表引用字段）', allFieldRowsOk);

  console.log('\n[CL3] 只读分类与写边界口径一致');
  const constLine = (label) => {
    const re = new RegExp('^- ' + label + '：`([^`]*)`', 'm');
    const mm = docText.match(re);
    return mm ? mm[1] : null;
  };
  ok('文档 READONLY_CATEGORIES 常量与后端一致（["monster"]）', constLine('READONLY_CATEGORIES') === JSON.stringify(READONLY_CATS) && eq(READONLY_CATS, ['monster']), constLine('READONLY_CATEGORIES'));
  let docBrowse = null, docWritable = null, docDrop = null;
  try { docBrowse = JSON.parse(constLine('READONLY_BROWSE') || 'null'); } catch { /* noop */ }
  try { docWritable = JSON.parse(constLine('WRITABLE（JSON 源，20 个）') || 'null'); } catch { /* noop */ }
  try { docDrop = JSON.parse(constLine('DROP_GROUP_WRITABLE') || 'null'); } catch { /* noop */ }
  ok('文档 READONLY_BROWSE 与 publisher.READONLY_BROWSE 一致', sortJson(docBrowse || []) === sortJson(READONLY_BROWSE));
  ok('文档 WRITABLE 与 publisher.WRITABLE 一致（20 个 JSON 可写分类）', sortJson(docWritable || []) === sortJson(WRITABLE) && WRITABLE.length === 20);
  ok('文档 DROP_GROUP_WRITABLE 与 publisher.DROP_GROUP_WRITABLE 一致', eq(docDrop, JSON.parse(JSON.stringify(pubMod.DROP_GROUP_WRITABLE || {}))));
  ok('文档注明地图限写 spawn_regions / spawn_key', docText.includes('MAP_WRITABLE_FIELDS') && docText.includes('"spawn_regions"') && docText.includes('"spawn_key"'));
  const roLines = sectionLines(docLines, /^## 4\./);
  const roRows = rowsOf(roLines).slice(1);
  const roKeys = roRows.map((r) => stripTicks(r[0]));
  ok(`§4 只读分类清单 ${readonlyAll.length} 行与 READONLY_CATEGORIES ∪ READONLY_BROWSE 完全一致`, eq([...roKeys].sort(), readonlyAll) && roKeys.length === readonlyAll.length, JSON.stringify(roKeys));
  ok('只读分类与 WRITABLE 无交集', WRITABLE.every((k) => !roKeys.includes(k)));
  const monsterRow = roRows.find((r) => stripTicks(r[0]) === 'monster');
  ok('monster 行标明同时来自 READONLY_BROWSE 与 READONLY_CATEGORIES', !!monsterRow && monsterRow[2].includes('READONLY_CATEGORIES') && monsterRow[2].includes('READONLY_BROWSE'));
  const writableAll = [...WRITABLE, 'original_drop', 'map'];
  ok('读写边界覆盖 33 分类（只读 11 + 可写 22 = 33，互斥）', readonlyAll.length + writableAll.length === 33 && writableAll.every((k) => !readonlyAll.includes(k)));
  ok('文档写边界总计与只读数量一致', docText.includes('= 22 个可写分类；只读 11 个') && readonlyAll.length === 11);

  console.log('\n[CL4] 枚举字典一致');
  const enLines = sectionLines(docLines, /^## 5\./);
  const enRows = rowsOf(enLines).slice(1);
  ok(`§5 枚举字典 ${enumList.length} 行`, enRows.length === enumList.length, `实际 ${enRows.length}`);
  ok('§5 标题数量与现算枚举数一致', docText.includes(`共 **${enumList.length}** 个 \`type=enum\` 字段`));
  const enumMap = new Map(enumList.map(({ cat, f }) => [`${cat}.${f.key}`, { cat, f }]));
  const seenEnum = new Set();
  let enumOk = true;
  for (const r of enRows) {
    if (r.length !== 5) { enumOk = false; continue; }
    const id = stripTicks(r[0]);
    const item = enumMap.get(id);
    if (!item) { enumOk = false; console.log('    多余枚举行:', id); continue; }
    seenEnum.add(id);
    const hasL = fieldLabels.hasLabel(item.f.key, item.cat);
    const expLabel = hasL ? fieldLabels.labelOf(item.f.key, item.cat) : '—';
    let opts = null;
    try { opts = JSON.parse(stripTicks(r[3])); } catch { opts = null; }
    const good = r[1] === expLabel && r[2] === String((item.f.options || []).length) && eq(opts, item.f.options || [])
      && r[4] === `\`${item.f.options_source || `distinct:${item.cat}.${item.f.key}`}\``;
    if (!good) { enumOk = false; console.log('    枚举行不符:', id, JSON.stringify(r)); }
  }
  ok('§5 枚举字典 key 集合、中文名、选项数、options（顺序一致）、来源 options_source 全部一致', enumOk && seenEnum.size === enumList.length);

  console.log('\n[CL5] 全局参数分组（configGroups.js）一致');
  const cgLines = sectionLines(docLines, /^## 6\./);
  const cgRows = rowsOf(cgLines).slice(1);
  const cgExpected = [...configGroups.CONFIG_GROUPS, configGroups.UNGROUPED_GROUP];
  ok(`§6 配置分组 ${cgExpected.length} 行（22 已知组 + 未分组桶）`, cgRows.length === cgExpected.length, `实际 ${cgRows.length}`);
  let cgOk = cgRows.length === cgExpected.length;
  for (let i = 0; i < cgExpected.length && i < cgRows.length; i++) {
    const g = cgExpected[i], r = cgRows[i];
    if (!(r[0] === `\`${g.key}\`` && r[1] === g.name && r[2] === String(g.order) && r[3] === g.description)) { cgOk = false; console.log('    分组不符:', g.key, JSON.stringify(r)); }
  }
  ok('§6 group_key/中文名/order/说明与 configGroups.js 完全一致', cgOk);
  ok('§6 注明 configGroups 不驱动 33 分类字段分组口径', configGroups.CONFIG_GROUPS.length === 22 && docText.includes('不驱动 33 分类字段分组'));

  console.log('\n[CL6] 缺口与待确认项单列（中文标签 / 类型与校验器 / 只读边界 / 归属指纹）');
  ok('§9 缺口与待确认项章节存在且单列', /^## 9\. 缺口与待确认项（单列）$/m.test(docText));
  const g91Lines = [];
  for (let i = 0; i < docLines.length; i++) {
    if (docLines[i].startsWith('### 9.1')) {
      for (let j = i + 1; j < docLines.length; j++) { if (docLines[j].startsWith('### 9.')) break; g91Lines.push(docLines[j]); }
      break;
    }
  }
  const g91Rows = rowsOf(g91Lines).slice(1);
  const missExpected = [];
  for (const c of cats) for (const f of c.schema) if (!fieldLabels.hasLabel(f.key, c.key)) missExpected.push({ cat: c.key, f });
  ok(`§9.1 中文标签缺口 ${missExpected.length} 行且数量标题一致`, g91Rows.length === missExpected.length && docText.includes(`### 9.1 中文标签缺口（fieldLabels 未登记 ${missExpected.length} 字段 / 共 ${totalFields}）`), `实际 ${g91Rows.length}`);
  const g91Set = new Set(g91Rows.map((r) => `${stripTicks(r[0])}.${stripTicks(r[1])}`));
  let g91Ok = g91Set.size === missExpected.length;
  for (const { cat, f } of missExpected) {
    if (!g91Set.has(`${cat}.${f.key}`)) g91Ok = false;
    const row = g91Rows.find((r) => stripTicks(r[0]) === cat && stripTicks(r[1]) === f.key);
    if (!row) { g91Ok = false; continue; }
    const sgExp = (f.label && f.label !== f.key && CJK.test(f.label)) ? f.label : '—';
    if (row[2] !== sgExp) { g91Ok = false; console.log('    回退标签不符:', `${cat}.${f.key}`, row[2], sgExp); }
  }
  ok('§9.1 缺口字段集合与 schemaGen 回退标签逐项一致（无遗漏/无臆造）', g91Ok);

  // 9.2 / 9.3 关键事实
  const dropCat = cats.find((c) => c.key === 'original_drop');
  const spawnCat = cats.find((c) => c.key === 'spawn');
  ok('G-T1 事实成立且文档记录：original_drop / spawn 的 key_field 未落入 schema',
    !dropCat.schema.some((f) => f.key === dropCat.key_field) && !spawnCat.schema.some((f) => f.key === spawnCat.key_field)
    && docText.includes('key_field=drop_group') && docText.includes('key_field=region'));
  const grouped = cats.filter((c) => c.schema.some((f) => (f.group || '其他') !== '其他'));
  const ungrouped = cats.filter((c) => c.schema.every((f) => (f.group || '其他') === '其他'));
  ok('G-T3 分组事实成立且文档记录（6 个有语义分组，27 个全落其他）',
    grouped.length === 6 && ungrouped.length === 27 && docText.includes('只有 6 个分类有语义分组') && docText.includes('其余 27 个分类字段全部落「其他」'));
  ok('§9.2 含 G-T1～G-T6 六条类型/校验器缺口', ['G-T1', 'G-T2', 'G-T3', 'G-T4', 'G-T5', 'G-T6'].every((x) => docText.includes(`| ${x} |`)));
  ok('§9.3 含 G-R1～G-R4 四条只读边界待确认', ['G-R1', 'G-R2', 'G-R3', 'G-R4'].every((x) => docText.includes(`| ${x} |`)));
  ok('§9.3 记录 map 限写字段与 original_drop 独立发布路径', docText.includes('MAP_WRITABLE_FIELDS') && docText.includes('DROP_GROUP_WRITABLE'));

  // 跨表校验器源码锚点核对（证明 REF_RULES 不是臆造）
  const cvSrc = fs.readFileSync(path.join(ROOT, 'server/src/core/crossValidators.js'), 'utf8');
  const cvMarkers = [
    "ref('npc', data.giver_npc", "ref('npc', data.turn_in_npc", "ref('quest', p, 'prerequisites')",
    "ref('monster', target, 'objectives.target_id')", "kind === 'collect'", "ref('npc', data.npc_id",
    "ref('shop', s.shop_id", "ref('npc', data.npc_id, 'npc_id')", "itemExists(it)",
    "ref('map', data.map_id", "prob_table WHERE project_id=? AND table_key=?", "ref('map', l.target_map",
    'validateDialogueEntries(data.dialogue_entries',
  ];
  ok('crossValidators.js 含全部引用校验锚点（与 §3/§7 校验器一致）', cvMarkers.every((s) => cvSrc.includes(s)), JSON.stringify(cvMarkers.filter((s) => !cvSrc.includes(s))));

  // 9.5 标签口径差异
  const conflicts = [];
  for (const c of cats) for (const f of c.schema) {
    const sg = (f.label && f.label !== f.key && CJK.test(f.label)) ? f.label : null;
    if (sg && fieldLabels.hasLabel(f.key, c.key) && fieldLabels.labelOf(f.key, c.key) !== sg) conflicts.push({ cat: c.key, key: f.key, fl: fieldLabels.labelOf(f.key, c.key), sg });
  }
  const c95Lines = [];
  for (let i = 0; i < docLines.length; i++) {
    if (docLines[i].includes('中文标签口径差异')) {
      for (let j = i + 1; j < docLines.length; j++) { if (docLines[j].startsWith('| `')) c95Lines.push(docLines[j]); }
      break;
    }
  }
  const c95Rows = rowsOf(c95Lines);
  ok(`§9.5 标签口径差异 ${conflicts.length} 项逐项与源码一致`, c95Rows.length === conflicts.length && conflicts.every((x) => c95Rows.some((r) => stripTicks(r[0]) === `${x.cat}.${x.key}` && r[1] === x.fl && r[2] === x.sg)), `doc=${c95Rows.length} live=${conflicts.length}`);
  const emptyOpt = enumList.filter(({ f }) => (f.options || []).includes('')).map(({ cat, f }) => `${cat}.${f.key}`);
  ok('§9.5 空字符串枚举字段清单与现算一致', emptyOpt.length > 0 && emptyOpt.every((x) => docText.includes('`' + x + '`')) && docText.includes(`选项包含空字符串 \`""\` 的枚举字段 ${emptyOpt.length} 个`), JSON.stringify(emptyOpt));

  // 9.4 归属与指纹
  console.log('\n[CL7] 归属登记与格式指纹一致（只读实测）');
  const ownParsed = ogMod.parseOwnershipDoc(ownText);
  ok('归属文档解析出已登记条目（含双写文件 base_stat.json）', ownParsed.entries.length > 0 && ownParsed.dualWrite.includes('base_stat.json'), `entries=${ownParsed.entries.length}`);
  const managed = ogMod.deriveManagedRelPaths(SOURCE_PROJECT);
  const or = ogMod.buildOwnershipReport({ projectPath: SOURCE_PROJECT, docText: ownText, managedRelPaths: managed });
  ok('已登记且带指纹的条目实测全部一致（fingerprint_mismatch = 0）', or.fingerprint_mismatch.length === 0, JSON.stringify(or.fingerprint_mismatch.map((x) => x.path)));
  ok('文档 §9.4 的 fingerprint_mismatch 数值与实测一致', docText.includes(`\`fingerprint_mismatch\` = ${or.fingerprint_mismatch.length}`));
  const unregReal = or.unregistered.filter((x) => x.registered === false);
  const noFpList = or.unregistered.filter((x) => x.registered === true);
  const g94Start = docLines.findIndex((l) => l.startsWith('### 9.4'));
  const g94End = docLines.findIndex((l, i) => i > g94Start && l.startsWith('### 9.5'));
  const g94Text = docLines.slice(g94Start, g94End < 0 ? undefined : g94End).join('\n');
  const g94TableLines = [];
  for (let i = g94Start + 1; i < (g94End < 0 ? docLines.length : g94End); i++) { g94TableLines.push(docLines[i]); }
  const unregRows = rowsOf(g94TableLines.filter((l) => l.trim().startsWith('|'))).slice(1);
  const docUnreg = unregRows.map((r) => stripTicks(r[0]));
  ok(`§9.4 未登记文件清单 ${unregReal.length} 个与 ownershipGuard 实测一致`, eq([...docUnreg].sort(), unregReal.map((x) => x.path).sort()), JSON.stringify(docUnreg));
  let unregFpOk = unregRows.length === unregReal.length;
  for (const x of unregReal) {
    const row = unregRows.find((r) => stripTicks(r[0]) === x.path);
    if (!row || !x.actual || row[1] !== fpDesc(x.actual)) { unregFpOk = false; console.log('    未登记指纹不符:', x.path); }
  }
  ok('§9.4 未登记文件实测指纹与文档一致', unregFpOk);
  ok(`§9.4 已列但缺指纹单元格条目 ${noFpList.length} 条全部列出`, noFpList.length > 0 && noFpList.every((x) => g94Text.includes(x.path)), JSON.stringify(noFpList.filter((x) => !g94Text.includes(x.path)).map((x) => x.path)));
  ok('§9.4 记录 original/items.json 缺指纹单元格及实测指纹', g94Text.includes('original/items.json') && g94Text.includes(fpDesc(FP.detectFingerprint(fs.readFileSync(path.join(SOURCE_DATA, 'original/items.json'), 'utf8')))));
  const seriesFp = fpDesc(FP.detectFingerprint(fs.readFileSync(path.join(SOURCE_DATA, 'achievements/series.json'), 'utf8')));
  ok('§9.4 记录 achievements/series.json 实测 CRLF/无尾换行', seriesFp.includes('CRLF') && seriesFp.includes('尾换行✗') && g94Text.includes(seriesFp));

  console.log('\n[CL8] 字典内路径无死链（源码/文档/资源/锚点行号）');
  const basenameIndex = new Map();
  const indexDir = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) indexDir(p);
      else {
        if (!basenameIndex.has(ent.name)) basenameIndex.set(ent.name, []);
        basenameIndex.get(ent.name).push(p);
      }
    }
  };
  // 只索引可能被引用的源码/文档目录，避免遍历素材素材树
  indexDir(path.join(ROOT, 'server', 'src'));
  indexDir(path.join(ROOT, 'web', 'src'));
  indexDir(path.join(ROOT, 'tests'));
  indexDir(path.join(PROJECT_ROOT, 'docs'));

  const tokens = new Set();
  for (const mm of docText.matchAll(/`([^`]+)`/g)) {
    for (const tm of mm[1].matchAll(/(?:[A-Za-z]:\/)?[\w\u4e00-\u9fa5][\w\u4e00-\u9fa5./*\-]*\.(?:json|js|mjs|vue|md|tres)(?::\d+(?:-\d+)?)?/g)) tokens.add(tm[0]);
  }
  const broken = [];
  const checkAnchor = (abs, anchor, token) => {
    if (!anchor) return true;
    const m = anchor.match(/^(\d+)(?:-(\d+))?$/);
    if (!m) return false;
    try {
      const cnt = fs.readFileSync(abs, 'utf8').split(/\r?\n/).length;
      const a = Number(m[1]), b = Number(m[2] || m[1]);
      return a >= 1 && a <= b && b <= cnt;
    } catch { return false; }
  };
  for (const token of tokens) {
    let body = token, anchor = null;
    const am = token.match(/:(\d+(?:-\d+)?)$/);
    if (am) { anchor = am[1]; body = token.slice(0, -am[0].length); }
    let abs = null;
    if (/^[A-Za-z]:\//.test(body)) abs = body;
    else if (body.startsWith('resources/data/')) abs = path.join(SOURCE_PROJECT, body);
    else if (body.startsWith('asset-board/') || body.startsWith('docs/') || body.startsWith('reports/')) abs = path.join(PROJECT_ROOT, body);
    else {
      const cand = path.join(SOURCE_DATA, body);
      if (body.includes('*')) {
        if (fs.existsSync(path.dirname(cand))) abs = cand;
      } else if (fs.existsSync(cand)) abs = cand;
      else {
        const base = path.basename(body);
        const hits = basenameIndex.get(base) || [];
        if (body.includes('/')) {
          const hit = hits.find((h) => h.replace(/\\/g, '/').endsWith('/' + body));
          if (hit) abs = hit;
        } else if (hits.length > 0) abs = hits[0];
      }
    }
    if (!abs) { broken.push(`${token}（未找到文件）`); continue; }
    if (body.includes('*')) {
      const dir = path.dirname(abs);
      const pat = path.basename(abs);
      if (!fs.existsSync(dir)) { broken.push(`${token}（目录不存在）`); continue; }
      const re = new RegExp('^' + pat.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$');
      if (!fs.readdirSync(dir).some((f) => re.test(f))) broken.push(`${token}（通配无匹配）`);
      continue;
    }
    if (!fs.existsSync(abs)) { broken.push(`${token}（文件不存在）`); continue; }
    if (anchor && !checkAnchor(abs, anchor, token)) broken.push(`${token}（行号越界）`);
  }
  ok(`文档内 ${tokens.size} 个路径/锚点全部可解析（源码 / 文档 / 资源 / 行号）`, broken.length === 0, JSON.stringify(broken.slice(0, 12)));
  ok('文档引用的本测试脚本与交接文档路径真实存在',
    fs.existsSync(path.join(ROOT, 'tests', 'data_dictionary.test.mjs')) && fs.existsSync(path.join(PROJECT_ROOT, 'docs', '交接-P2-CL到C.md')));

  console.log(`\n[CL] 结果：通过 ${pass} / 失败 ${fail}`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('FATAL', e && e.stack || e);
  process.exit(1);
});
