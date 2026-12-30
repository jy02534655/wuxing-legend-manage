// tests/commit_msg_guard.mjs — 会话 AR（AB-PLAN-62 / AB-REQ-66 / A168）：commit message 规范只读守卫
//
// 背景：AB-042 —— AE 收尾提交 a4ac57b 误用并行会话遗留在 temp/commit_msg.txt 的旧 message，
// 导致提交说明与实际改动不符。本脚本为「只读 git 扫描 + 启发式告警」的防复发守卫：
//   1) 校验 message 含 plan-\d+ 或 AB-\d+ 关联编号；
//   2) 检出 temp/commit_msg.txt 残留占位文案（当前共享文件一致 / 已知 AB-042 残留模板 / 字面占位符）；
//   3) 与 git show --name-only 的实际改动路径域做启发式一致性提示（不硬阻断）。
// 默认只告警、不阻断（exit 0）；--strict 才在存在告警时 exit 1。不安装 git hook、不改写历史、不写任何文件。
//
// 用法：node asset-board/tests/commit_msg_guard.mjs [--n=30] [--json] [--strict] [--commit=<hash>]
// 端口：分工分配 5257；本脚本为纯只读 git 扫描，不监听端口（仅探测 5257 是否空闲并打印）。
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..'); // 项目根目录（asset-board 的上一级）
const ASSIGNED_PORT = Number(process.env.COMMIT_MSG_GUARD_PORT || 5257);
const TEMP_MSG_REL = 'temp/commit_msg.txt';

const PLAN_REF = /plan-\d+/i;
const BUG_REF = /AB-\d+/i;
const LITERAL_PLACEHOLDERS = ['temp/commit_msg.txt', '{{', '}}', '在此填写', '<message>', 'TODO:'];
const BODY_HARD_PLACEHOLDERS = ['{{', '}}', '在此填写', '<message>', 'TODO:'];

// 已知残留模板：AB-042 中 temp/commit_msg.txt 的旧 message（AB-PLAN-04 数据覆盖补齐）
const KNOWN_RESIDUALS = [
  {
    code: 'known_temp_residual',
    label: 'AB-PLAN-04 数据覆盖补齐（AB-042 已知残留模板）',
    subject: 'feat(asset-board): 数据覆盖补齐——成就 8 张辅助表 / 副本 / 传送档案 / 图鉴只读（AB-PLAN-04 / AB-REQ-04 / AB-021）',
    marker: /数据覆盖补齐/,
    also: /AB-PLAN-04/,
  },
];

// 路径域 → message 关键词（启发式；只用于提示，不阻断）
const DOMAINS = [
  {
    key: 'prob', label: '概率/爆率/反查',
    msgKw: [/爆率/, /反查/, /概率/, /prob/i, /drop_?reverse/i, /pool_boss/i, /DropReversePanel/i],
    pathRe: [/DropReversePanel\.vue$/i, /\/views\/Prob\.vue$/i, /drop_reverse\.test\.mjs$/i, /routes\/prob\.js$/i, /probEntries\.js$/i],
  },
  {
    key: 'coverage', label: '数据覆盖/导入/成就/图鉴（派生域）',
    msgKw: [/数据覆盖/, /成就/, /辅助表/, /图鉴/, /codex/i, /derivedSources/i, /codexGroups/i, /importers?\//i, /sourceIndex/i, /schemaGen/i, /crossValidators/i, /传送档案/, /副本/],
    pathRe: [/derivedSources\.js$/i, /codexGroups\.js$/i, /sourceIndex\.js$/i, /importers\//i, /schemaGen\.js$/i, /crossValidators\.js$/i, /mediaIndex\.js$/i],
  },
  {
    key: 'gm', label: 'GM 桥接',
    msgKw: [/\bGM\b/i, /gm\.js/i, /gm桥接/i, /Gm\.vue/i],
    pathRe: [/\/views\/Gm\.vue$/i, /routes\/gm\.js$/i],
  },
  {
    key: 'categories', label: '分类',
    msgKw: [/分类/],
    pathRe: [/Categories\.vue$/i, /routes\/categories\.js$/i],
  },
  {
    key: 'quests', label: '任务',
    msgKw: [/任务/],
    pathRe: [/Quest/i, /routes\/quests\.js$/i],
  },
  {
    key: 'maps', label: '地图',
    msgKw: [/地图/],
    pathRe: [/MapList/i, /MapDetail/i, /MapThumb/i, /p2Maps\.js$/i, /routes\/map/i],
  },
  {
    key: 'items', label: '道具',
    msgKw: [/道具/],
    pathRe: [/ItemList\.vue$/i, /ItemDetail/i],
  },
  {
    key: 'monsters', label: '怪物',
    msgKw: [/怪物/],
    pathRe: [/MonsterList\.vue$/i, /MonsterDetail/i],
  },
  {
    key: 'saves', label: '存档',
    msgKw: [/存档/],
    pathRe: [/routes\/saves\.js$/i, /saveFile\.js$/i, /Saves\.vue$/i],
  },
  {
    key: 'backup', label: '备份/恢复',
    msgKw: [/备份/, /恢复/],
    pathRe: [/routes\/backup\.js$/i, /core\/backup\.js$/i, /backup_drill\.test\.mjs$/i],
  },
  {
    key: 'publish', label: '发布',
    msgKw: [/发布/],
    pathRe: [/routes\/publish\.js$/i, /views\/Publish\.vue$/i],
  },
  {
    key: 'validate', label: '校验',
    msgKw: [/校验/],
    pathRe: [/routes\/validate\.js$/i],
  },
];

function runGit(args) {
  return execFileSync('git', ['-c', 'safe.directory=*', '-c', 'core.quotepath=false', '-C', ROOT, ...args], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function normMsg(s) {
  return String(s || '').replace(/\r\n/g, '\n').trim();
}
function firstLine(s) {
  return normMsg(s).split('\n')[0].trim();
}
function readTempMessage() {
  const abs = path.join(ROOT, ...TEMP_MSG_REL.split('/'));
  try {
    const raw = fs.readFileSync(abs, 'utf8');
    return { path: abs, exists: true, text: raw, firstLine: firstLine(raw), norm: normMsg(raw) };
  } catch {
    return { path: abs, exists: false, text: '', firstLine: '', norm: '' };
  }
}

// 读取最近 N 条提交（只读 git log）
function listCommits(limit) {
  const out = runGit(['log', `-n${limit}`, '--format=%h%x1f%H%x1f%P%x1f%an%x1f%aI%x1f%B%x1e']);
  const items = [];
  for (const rec of out.split('\x1e')) {
    const raw = rec.replace(/^\n/, '');
    if (!raw.trim()) continue;
    const parts = raw.split('\x1f');
    if (parts.length < 6) continue;
    const [short, hash, parents, author, date, ...rest] = parts;
    items.push({ short: short.trim(), hash: hash.trim(), parents: parents.trim(), author, date, message: normMsg(rest.join('\x1f')) });
  }
  return items;
}

// 只读读取单个提交（供历史锚点与自检使用）
function readRev(rev) {
  try {
    const out = runGit(['show', '-s', '--format=%h%x1f%H%x1f%P%x1f%an%x1f%aI%x1f%B', `${rev}^{commit}`]);
    const parts = out.split('\x1f');
    if (parts.length < 6) return null;
    const [short, hash, parents, author, date, ...rest] = parts;
    return { short: short.trim(), hash: hash.trim(), parents: parents.trim(), author, date, message: normMsg(rest.join('\x1f')) };
  } catch { return null; }
}

function changedFiles(hash) {
  let out = '';
  try {
    out = runGit(['show', '--name-only', '--format=', '--no-renames', hash]);
  } catch { /* noop */ }
  let files = out.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  if (!files.length) {
    try {
      const alt = runGit(['diff-tree', '--no-commit-id', '--name-only', '-r', '--root', hash]);
      files = alt.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
    } catch { /* noop */ }
  }
  return [...new Set(files)];
}

function domainsOfMessage(message) {
  const hit = new Set();
  for (const d of DOMAINS) if (d.msgKw.some((re) => re.test(message))) hit.add(d.key);
  return hit;
}
function domainsOfPaths(files) {
  const hit = new Set();
  for (const f of files) {
    for (const d of DOMAINS) if (d.pathRe.some((re) => re.test(f))) hit.add(d.key);
  }
  return hit;
}
const labelOf = (key) => {
  const d = DOMAINS.find((x) => x.key === key);
  return d ? `${d.key}（${d.label}）` : key;
};

/**
 * 评估单条提交（纯函数，供自测与扫描共用）
 * @param {{hash:string, short?:string, message:string, files:string[]}} c
 * @param {{exists:boolean, firstLine:string, norm:string}} tempMsg
 */
export function evaluateCommit(c, tempMsg) {
  const message = normMsg(c.message);
  const files = Array.isArray(c.files) ? c.files : [];
  const warnings = [];

  // 1) 关联编号：plan-\d+ 或 AB-\d+
  const hasPlan = PLAN_REF.test(message);
  const hasBug = BUG_REF.test(message);
  if (!hasPlan && !hasBug) {
    warnings.push({ code: 'missing_ref', message: 'message 未包含 plan-<n> 或 AB-<n> 关联编号（AGENTS.md 第六节）' });
  }

  // 2) temp/commit_msg.txt 残留占位文案
  //    注意：只对「首行（subject）」判残留模板；正文可能是在如实引用/更正旧 message（如 27af1ba），不能误报。
  const subject = firstLine(message);
  const body = message.slice(subject.length);
  const residueReasons = [];
  if (tempMsg && tempMsg.exists) {
    if (message && tempMsg.norm && message === tempMsg.norm) residueReasons.push(`message 与当前 ${TEMP_MSG_REL} 全文完全一致`);
    else if (subject && subject === tempMsg.firstLine) residueReasons.push(`message 首行与当前 ${TEMP_MSG_REL} 首行完全一致`);
  }
  for (const r of KNOWN_RESIDUALS) {
    if (r.marker.test(subject) && r.also.test(subject)) residueReasons.push(`首行命中已知残留模板：${r.label}`);
  }
  const literalHits = [
    ...LITERAL_PLACEHOLDERS.filter((tok) => subject.includes(tok)),
    ...BODY_HARD_PLACEHOLDERS.filter((tok) => body.includes(tok)),
  ];
  if (literalHits.length) residueReasons.push(`含占位/模板字面量：${[...new Set(literalHits)].join('、')}`);
  if (residueReasons.length) {
    warnings.push({ code: 'placeholder_residue', message: '疑似 temp/commit_msg.txt 残留占位文案：' + residueReasons.join('；') });
  }

  // 3) message 声明域 与 实际改动路径域 启发式一致性（纯 docs/reports 提交不判域，避免引用旧 message 的说明文档误报）
  const declared = domainsOfMessage(message);
  const actual = domainsOfPaths(files);
  const missingInMsg = [...actual].filter((k) => !declared.has(k));
  const overDeclared = [...declared].filter((k) => !actual.has(k));
  if (actual.size > 0 && missingInMsg.length) {
    warnings.push({
      code: 'domain_not_mentioned',
      message: `实际改动路径属于 [${missingInMsg.map(labelOf).join('、')}]，但 message 未提及该域（启发式提示）`,
    });
  }
  if (actual.size > 0 && overDeclared.length) {
    warnings.push({
      code: 'domain_overdeclared',
      message: `message 声明了 [${overDeclared.map(labelOf).join('、')}]，但改动文件不属于该域（启发式提示）`,
    });
  }

  return {
    hash: c.hash || '',
    short: c.short || String(c.hash || '').slice(0, 7),
    pinned: !!c.pinned,
    subject: firstLine(message),
    author: c.author || '',
    date: c.date || '',
    fileCount: files.length,
    files,
    hasPlan,
    hasBug,
    declaredDomains: [...declared],
    actualDomains: [...actual],
    warnings,
    status: warnings.length ? 'warn' : 'pass',
  };
}

function portIdle(port) {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', (e) => resolve({ idle: false, code: e && e.code }));
    s.once('listening', () => s.close(() => resolve({ idle: true })));
    try { s.listen(port, '127.0.0.1'); } catch (e) { resolve({ idle: false, code: e && e.code }); }
  });
}

async function main() {
  const args = process.argv.slice(2);
  const nArg = args.find((a) => /^--n=\d+$/.test(a));
  const LIMIT = nArg ? Number(nArg.slice(4)) : 30;
  const AS_JSON = args.includes('--json');
  const STRICT = args.includes('--strict');
  const commitArgs = args.filter((a) => a.startsWith('--commit=')).map((a) => a.slice('--commit='.length)).filter(Boolean);

  let pass = 0;
  let fail = 0;
  const ok = (name, cond, extra = '') => {
    if (cond) { pass++; console.log(`  ✓ ${name}`); }
    else { fail++; console.log(`  ✗ ${name} ${extra}`); }
  };

  const port = await portIdle(ASSIGNED_PORT);
  const tempMsg = readTempMessage();
  let commits;
  if (commitArgs.length) {
    commits = commitArgs.map((h) => readRev(h)).filter(Boolean);
  } else {
    commits = listCommits(LIMIT);
    // 历史锚点（只读）：并行会话持续提交会把 a4ac57b 挤出最近 N 条窗口；
    // 为保证「对 a4ac57b 告警、对规范更正提交 27af1ba 通过」始终可复现，窗口外自动追加这两条历史提交。
    for (const rev of ['a4ac57b', '27af1ba']) {
      const c = readRev(rev);
      if (c && !commits.some((x) => x.hash === c.hash)) commits.push({ ...c, pinned: true });
    }
  }

  const evaluated = commits.map((c) => ({ ...c, files: changedFiles(c.hash) }));
  const results = evaluated.map((c) => evaluateCommit(c, tempMsg));

  if (!AS_JSON) {
    console.log(`\n[commit_msg_guard] 只读扫描 ${results.length} 条提交（项目根 ${ROOT}）`);
    console.log(`[端口] 分工分配端口 ${ASSIGNED_PORT}：${port.idle ? '空闲（本脚本纯只读 git 扫描，不监听端口）' : `当前被占用（${port.code}），本脚本不绑定端口，无需抢占`}`);
    console.log(`[共享占位] ${TEMP_MSG_REL}：${tempMsg.exists ? '存在（只读参考，未改写）' : '不存在'}`);
    console.log('');

    for (const r of results) {
      const pinTag = r.pinned ? ' / 历史锚点（窗口外固定纳入）' : '';
      if (r.status === 'pass') {
        console.log(`  ✓ PASS ${r.short}  ${r.subject}  [files=${r.fileCount}${pinTag}]`);
      } else {
        console.log(`  ⚠ WARN ${r.short}  ${r.subject}  [files=${r.fileCount}${pinTag}]`);
        for (const w of r.warnings) console.log(`      - [${w.code}] ${w.message}`);
      }
    }
    const warnCount = results.filter((r) => r.status === 'warn').length;
    const passCount = results.length - warnCount;
    console.log(`\n[扫描汇总] 共 ${results.length} 条：规范通过 ${passCount} / 告警 ${warnCount}（默认只告警不阻断，--strict 才 exit 1）`);
  } else {
    console.log(JSON.stringify({ scanned: results.length, pass: results.filter((r) => r.status === 'pass').length, warn: results.filter((r) => r.status === 'warn').length, results }, null, 2));
  }

  // ─────────── 自检断言（AR-2 验收：对 a4ac57b 明确告警、对规范提交通过） ───────────
  console.log('\n[自检] 守卫契约断言');
  const byShort = new Map(results.map((r) => [r.short, r]));
  // 窗口内直接取扫描结果；窗口外（或 --commit= 指定单条时）按历史锚点只读补算，保证自检可复现
  const pinnedResult = (rev) => {
    const hit = byShort.get(rev);
    if (hit) return hit;
    const c = readRev(rev);
    return c ? evaluateCommit({ ...c, files: changedFiles(c.hash) }, tempMsg) : null;
  };
  const a4 = pinnedResult('a4ac57b');
  ok('历史中存在 AB-042 问题提交 a4ac57b（最近 ' + LIMIT + ' 条窗口内，或作为历史锚点固定纳入）', !!a4, `scanned=${results.map((r) => r.short).join(',')}`);
  ok('a4ac57b 被明确告警（status=warn）', !!a4 && a4.status === 'warn');
  ok('a4ac57b 命中 temp/commit_msg.txt 残留占位告警（placeholder_residue）',
    !!a4 && a4.warnings.some((w) => w.code === 'placeholder_residue' && /temp\/commit_msg\.txt|AB-PLAN-04|残留/.test(w.message)),
    a4 ? JSON.stringify(a4.warnings) : '');
  ok('a4ac57b 命中路径域不一致启发式告警（声明数据覆盖域但改动为概率/爆率反查域）',
    !!a4 && a4.actualDomains.includes('prob') && a4.declaredDomains.includes('coverage')
    && a4.warnings.some((w) => w.code === 'domain_not_mentioned')
    && a4.warnings.some((w) => w.code === 'domain_overdeclared'),
    a4 ? JSON.stringify({ actual: a4.actualDomains, declared: a4.declaredDomains, warnings: a4.warnings.map((w) => w.code) }) : '');

  const corrective = pinnedResult('27af1ba');
  ok('message 更正提交 27af1ba（规范提交）通过无告警', !!corrective && corrective.status === 'pass', corrective ? JSON.stringify(corrective.warnings) : '');
  // 单提交模式（--commit=...）下 results 只有一条，规范样本从历史锚点只读补算
  const refGood = pinnedResult('d67319c');
  const passSamples = [
    ...results.filter((r) => r.short !== 'a4ac57b' && r.status === 'pass'),
    ...[pinnedResult('27af1ba'), refGood].filter((r) => r && r.status === 'pass'),
  ];
  ok('存在规范提交通过（pass）', passSamples.length > 0, `pass=${passSamples.length}`);
  if (refGood) ok('规范功能提交 d67319c（含 plan-57）通过', refGood.status === 'pass', JSON.stringify(refGood.warnings));

  // 合成用例（纯函数 evaluateCommit）
  const tmpFixture = { exists: true, firstLine: 'feat(asset-board): 数据覆盖补齐——成就 8 张辅助表 / 副本 / 传送档案 / 图鉴只读（AB-PLAN-04 / AB-REQ-04 / AB-021）', norm: 'feat(asset-board): 数据覆盖补齐——成就 8 张辅助表 / 副本 / 传送档案 / 图鉴只读（AB-PLAN-04 / AB-REQ-04 / AB-021）\n- 新增 core/derivedSources.js' };
  const synthNorm = evaluateCommit({
    hash: 'synth_norm', short: 'synth_1',
    message: 'plan-62: AB-042 提交规范文档与 commit_msg_guard 守卫（docs/交接-P2-AR到C.md）（plan-62 / AB-042）\n\n- 文档与只读守卫脚本，不引入强阻断 hook',
    files: ['docs/提交规范-2026-12-30.md', 'docs/交接-P2-AR到C.md', 'asset-board/tests/commit_msg_guard.mjs'],
  }, tmpFixture);
  ok('合成用例：内联规范 message（含 plan-62 / AB-042）通过无告警', synthNorm.status === 'pass', JSON.stringify(synthNorm.warnings));

  const synthResid = evaluateCommit({
    hash: 'synth_resid', short: 'synth_2',
    message: tmpFixture.firstLine + '\n- 新增 core/derivedSources.js：派生域条目统一计算',
    files: ['asset-board/web/src/components/DropReversePanel.vue', 'asset-board/web/src/views/Prob.vue'],
  }, tmpFixture);
  ok('合成用例：复用 temp/commit_msg.txt 残留模板被告警（placeholder_residue + 域不一致）',
    synthResid.status === 'warn'
    && synthResid.warnings.some((w) => w.code === 'placeholder_residue')
    && synthResid.warnings.some((w) => w.code === 'domain_not_mentioned')
    && synthResid.warnings.some((w) => w.code === 'domain_overdeclared'),
    JSON.stringify(synthResid.warnings));

  const synthNoRef = evaluateCommit({
    hash: 'synth_noref', short: 'synth_3',
    message: 'chore: 更新若干文件\n\n无关联编号',
    files: ['docs/交接-P2-AR到C.md'],
  }, tmpFixture);
  ok('合成用例：缺少 plan-<n> / AB-<n> 关联编号被告警（missing_ref）',
    synthNoRef.status === 'warn' && synthNoRef.warnings.some((w) => w.code === 'missing_ref'), JSON.stringify(synthNoRef.warnings));

  const synthDomain = evaluateCommit({
    hash: 'synth_domain', short: 'synth_4',
    message: 'plan-99: 更新分类页面文案（plan-99）\n\n分类相关调整',
    files: ['asset-board/web/src/components/DropReversePanel.vue', 'asset-board/web/src/views/Prob.vue'],
  }, tmpFixture);
  ok('合成用例：路径域与 message 声明不一致仅启发式告警（不硬阻断）',
    synthDomain.status === 'warn' && synthDomain.warnings.some((w) => w.code === 'domain_not_mentioned')
    && synthDomain.warnings.some((w) => w.code === 'domain_overdeclared'), JSON.stringify(synthDomain.warnings));

  const synthLiteral = evaluateCommit({
    hash: 'synth_lit', short: 'synth_5',
    message: 'plan-99: 提交说明\n\nTODO: 稍后补充',
    files: ['docs/提交规范-2026-12-30.md'],
  }, tmpFixture);
  ok('合成用例：字面占位符（TODO:/{{}}）被告警（placeholder_residue）',
    synthLiteral.status === 'warn' && synthLiteral.warnings.some((w) => w.code === 'placeholder_residue'), JSON.stringify(synthLiteral.warnings));

  console.log(`\n通过 ${pass} / 失败 ${fail}`);
  if (fail > 0) { process.exitCode = 1; return; }
  // 默认仅告警、不阻断；--strict 可选开启 CI 阻断（非 hook）
  if (STRICT && results.some((r) => r.status === 'warn')) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
}
