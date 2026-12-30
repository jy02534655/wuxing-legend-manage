// tests/security_posture_audit.test.mjs — 会话 CN（AB-PLAN-108 / AB-REQ-112 / A214）
// 权限、只读边界与写路径合规全局审计（只读核验 + 临时目录隔离；端口 5208）
// 覆盖：AGENTS.md 自定义约束一～四逐条证据、绕过口与风险分级、不把未验证写成合规。
// 红线：不修改业务实现、不写真实项目库/真实游戏仓、不重启 5280。
// 用法：node asset-board/tests/security_posture_audit.test.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');                 // asset-board
const REPO = path.resolve(ROOT, '..');                 // 管理台仓库根
const GAME_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const ASSET_MANAGER_SERVER = process.env.ASSET_MANAGER_SERVER
  || path.join(GAME_PROJECT, 'tools', 'asset_manager', 'server', 'server.js');
const PORT = Number(process.env.SECURITY_AUDIT_PORT || 5208);
const BASE = `http://127.0.0.1:${PORT}`;
const TOKEN = 'cn-audit-token-5208';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const read = (p) => fs.readFileSync(p, 'utf8');
const src = (rel) => read(path.join(ROOT, rel));
const repoFile = (rel) => path.join(REPO, rel);
const hasAll = (text, needles) => needles.every((n) => text.includes(n));

function portBusy(port) {
  return new Promise((resolve) => {
    const s = net.connect({ host: '127.0.0.1', port }, () => { s.destroy(); resolve(true); });
    s.once('error', () => resolve(false));
  });
}

// 模块导入隔离：先把数据目录指向临时目录，禁止碰真实项目库
const MOD_TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'cn-sec-mod-'));
process.env.ASSETBOARD_DATA_DIR = MOD_TMP;
const own = await import('../server/src/core/ownershipGuard.js');
const fp = await import('../server/src/core/formatFingerprint.js');
const saveFile = await import('../server/src/core/saveFile.js');
const wl = await import('../server/src/core/writeLock.js');
const pub = await import('../server/src/core/publisher.js');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cn-sec-data-'));
const SAVE_DIR = path.join(DATA_DIR, 'saves');
const LOCKS_DIR = path.join(DATA_DIR, 'locks');
fs.mkdirSync(SAVE_DIR, { recursive: true });
fs.mkdirSync(LOCKS_DIR, { recursive: true });

async function main() {
  // ───────────────────────── CN-0：审计报告与交接完整性 ─────────────────────────
  console.log('\n[CN-0] 审计报告/交接文档完整性与措辞守门');
  const REPORT = repoFile('reports/权限与写路径合规审计-2026-12-30.md');
  const HANDOFF = repoFile('docs/交接-P2-CN到C.md');
  ok('审计报告存在且非空', fs.existsSync(REPORT) && read(REPORT).length > 2000, REPORT);
  ok('交接文档存在且非空', fs.existsSync(HANDOFF) && read(HANDOFF).length > 500, HANDOFF);
  const report = fs.existsSync(REPORT) ? read(REPORT) : '';
  const handoff = fs.existsSync(HANDOFF) ? read(HANDOFF) : '';
  ok('报告覆盖自定义约束一～四小节', hasAll(report, ['### 约束一', '### 约束二', '### 约束三', '### 约束四']), '缺约束小节');
  ok('报告含逐条证据列（文件:行号 / 脚本 / run_id）', hasAll(report, ['文件:行号', '脚本', 'run_id']), '');
  ok('报告含绕过口与风险分级章节（严重度 / 责任会话 / 修复建议）', hasAll(report, ['绕过口', '严重度', '责任会话', '修复建议']), '');
  ok('报告明确区分「已验证 / 未验证 / 缺口 / 合法豁免」且不把未验证写成已上线',
    hasAll(report, ['已验证', '未验证', '缺口', '豁免']) && !/已上线/.test(report), '');
  ok('交接含红线自查、登记信息与 C 的挂载/整改建议', hasAll(handoff, ['红线', 'AB-PLAN-108', 'C 的']), '');

  // ───────────────────────── CN-1：归属登记与 base_stat 双写互斥 ─────────────────────────
  console.log('\n[CN-1] 约束一/二：归属登记、格式指纹与 base_stat 双写互斥');
  const DOC_PATH = repoFile('docs/文件权威源归属.md');
  const docText = read(DOC_PATH);
  ok('归属文档存在登记规则（先登记后实现 / 格式指纹四要素）', hasAll(docText, ['归属工具', '缩进', '换行', '末尾换行', 'BOM']), '');
  const parsed = own.parseOwnershipDoc(docText);
  ok('归属文档解析出已登记条目（>20）', parsed.entries.length > 20, `entries=${parsed.entries.length}`);
  ok('base_stat.json 被识别为双写文件（§2.3）', parsed.dualWrite.includes('base_stat.json'), JSON.stringify(parsed.dualWrite));
  ok('归属文档记录 base_stat 裁决（归 asset-board / asset_manager 只读）', /base_stat\.json[\s\S]{0,400}asset_manager[\s\S]{0,80}只读/.test(docText), '');
  const guard = src('server/src/core/ownershipGuard.js');
  ok('ownershipGuard 解析文档指纹并实测文件指纹（不硬编码清单）', hasAll(guard, ['detectFingerprint', 'buildOwnershipReport', 'fingerprint_mismatch', 'dual_write']), '');
  ok('preflight 冲突类型含 unregistered / fingerprint_mismatch / lock / dual_write',
    hasAll(guard, ["type: 'unregistered'", "type: 'fingerprint_mismatch'", "type: 'lock'", "type: 'dual_write'"]), '');
  ok('preflight 探测 5174 asset_manager 是否存在并发写风险', hasAll(guard, ['probeAssetManager', '5174']), '');
  const reportOnDoc = own.buildOwnershipReport({ projectPath: GAME_PROJECT, docText, managedRelPaths: [] });
  ok('现网源文件格式指纹与登记一致（mismatch=0）', reportOnDoc.fingerprint_mismatch.length === 0,
    JSON.stringify(reportOnDoc.fingerprint_mismatch.map((x) => x.path)));
  ok('报告记录未登记/无指纹缺口（不把缺口写成合规）', reportOnDoc.unregistered.length > 0, `n=${reportOnDoc.unregistered.length}`);

  // ───────────────────────── CN-2：tools/asset_manager 四项加固与写路径边界 ─────────────────────────
  console.log('\n[CN-2] 约束二：tools/asset_manager 四项加固与「不得当可用写路径」边界');
  ok('asset_manager server.js 可读（只读审计）', fs.existsSync(ASSET_MANAGER_SERVER), ASSET_MANAGER_SERVER);
  if (fs.existsSync(ASSET_MANAGER_SERVER)) {
    const am = read(ASSET_MANAGER_SERVER);
    ok('加固①：默认绑定 127.0.0.1，非本机 HOST 无令牌拒绝启动', hasAll(am, ['process.env.HOST || "127.0.0.1"', '!isLoopback(HOST) && !TOKEN', 'process.exit(1)']), '');
    ok('加固②：令牌鉴权（timingSafeEqual）且未配令牌写接口 403', hasAll(am, ['timingSafeEqual', 'requireWrite', 'write_disabled', '403']), '');
    ok('加固③：写前备份（bak + manifest 记录前后 sha256）', hasAll(am, ['BACKUP_ROOT', 'before_hash', 'after_hash', 'manifest.json']), '');
    ok('加固④：临时文件 + rename 原子替换', /const tmp = .*tmp-[\s\S]{0,200}fs\.renameSync\(tmp, full\)/.test(am), '');
    ok('格式指纹保留（BOM / 缩进 / 换行 / 末尾换行）', hasAll(am, ['detectFormat', 'serializeWithFormat', 'trailingNewline', 'bom']), '');
    const writableFalse = (am.match(/writable:\s*false/g) || []).length;
    const writableTrue = (am.match(/writable:\s*true/g) || []).length;
    ok('全部数据域 writable:false（含 base_stat/items/monsters/achievements），无可用写域', writableFalse === 4 && writableTrue === 0, `false=${writableFalse} true=${writableTrue}`);
    ok('更新函数对只读域直接拒绝', hasAll(am, ['if (!cfg.writable)', 'return { ok: false, error: cfg.readOnlyReason']), '');
  }
  ok('归属文档给出安全落差/加固要求（不得把未加固写路径当可用）', /不得把|必须先加固|安全落差/.test(docText), '');
  ok('AGENTS.md 自定义约束二明确写入「不得把它当作可用的写路径」', /不得把它当作可用的写路径/.test(read(repoFile('AGENTS.md'))), '');

  // ───────────────────────── CN-3：11 只读分类前后端一致 + 发布 diff blocked ─────────────────────────
  console.log('\n[CN-3] 约束一/三：11 只读分类前后端一致与发布 diff blocked');
  const roKeys = Object.keys(pub.READONLY_BROWSE).sort();
  const EXPECTED_RO = ['codex', 'codex_group', 'dungeon', 'equip_set', 'monster', 'original_dialog_page',
    'original_map', 'original_map_link', 'original_npc', 'original_safe_zone', 'teleport_profile'];
  ok('READONLY_BROWSE 恰为 11 个只读分类', roKeys.length === 11 && JSON.stringify(roKeys) === JSON.stringify(EXPECTED_RO), JSON.stringify(roKeys));
  ok('READONLY_CATEGORIES 仅 monster', JSON.stringify(pub.READONLY_CATEGORIES) === JSON.stringify(['monster']), JSON.stringify(pub.READONLY_CATEGORIES));
  ok('WRITABLE 不含 5 个 R 层只读分类与 equip_set', !pub.WRITABLE.equip_set
    && !pub.WRITABLE.original_npc && !pub.WRITABLE.original_dialog_page && !pub.WRITABLE.original_map
    && !pub.WRITABLE.original_map_link && !pub.WRITABLE.original_safe_zone, '');
  const categoriesRoute = src('server/src/routes/categories.js');
  ok('/api/categories 与 /:key/editor 共用 READONLY_BROWSE ∪ READONLY_CATEGORIES 口径',
    (categoriesRoute.match(/READONLY_BROWSE\[/g) || []).length >= 2 && (categoriesRoute.match(/READONLY_CATEGORIES\.includes/g) || []).length >= 2, '');
  const publisher = src('server/src/core/publisher.js');
  ok('computePublishDiff 对非 WRITABLE 分类输出 blocked（含 READONLY_BROWSE 原因）',
    hasAll(publisher, ["type: 'blocked'", 'READONLY_BROWSE[a.category]', 'if (!w)']), '');
  const assetsRoute = src('server/src/routes/assets.js');
  const hasReadonlyReject = /READONLY_BROWSE|READONLY_CATEGORIES|read_only/.test(assetsRoute);
  ok('缺口留痕：assets 写路由未在服务端拒绝只读分类草稿（仅 diff 阻断）', hasReadonlyReject === false, '若已修复需更新报告与断言');
  const catalogList = src('web/src/views/CatalogList.vue');
  const catalogDetail = src('web/src/views/CatalogDetail.vue');
  const createDlg = src('web/src/components/AssetCreateDialog.vue');
  const objEditor = src('web/src/components/ObjectEditor.vue');
  ok('前端列表/详情/新建/编辑器均按 read_only 隐藏写入口',
    hasAll(catalogList, ['readOnlyInfo.readOnly', 'read_only']) && hasAll(catalogDetail, ['readOnlyInfo.readOnly', 'read_only'])
    && hasAll(createDlg, ['read_only', 'isReadOnly']) && hasAll(objEditor, ['isReadOnly', 'read_only']), '');
  ok('前端只读判定不硬编码清单（走 catalogCardModel.resolveReadOnly）',
    hasAll(src('web/src/lib/catalogCardModel.js'), ['resolveReadOnly', 'read_only']), '');

  // ───────────────────────── CN-4：token 鉴权与多项目隔离（临时服务 5208） ─────────────────────────
  console.log('\n[CN-4] token 鉴权与多项目隔离（隔离服务 5208）');
  const index = src('server/src/index.js');
  ok('token 中间件覆盖全部 /api（/health 豁免），timingSafeEqual 比较', hasAll(index, ['timingSafeEqual', "req.path === '/health'", 'ASSETBOARD_TOKEN']), '');
  ok('非本机 HOST 且无令牌拒绝启动 + Host 头校验', hasAll(index, ['!isLoopback(HOST) && !TOKEN', '非本机 Host 头被拒绝']), '');
  ok('默认端口 5280 仅绑定 127.0.0.1', hasAll(index, ['process.env.PORT || 5280', "process.env.HOST || '127.0.0.1'"]), '');
  const ctx = src('server/src/routes/_ctx.js');
  ok('resolveProject 多项目时必须显式指定项目（禁止静默取第一个）',
    hasAll(ctx, ['存在多个已登记项目，请显式指定项目', 'x-project-id']), '');
  ok('前端 api.js 统一带 Authorization 与 x-project-id 头', hasAll(src('web/src/api.js'), ['authHeaders', 'x-project-id']), '');
  ok('缺口留痕：search.js 把 token 拼进媒体 URL（?token=）', /token=/.test(src('server/src/routes/search.js')), '');

  if (await portBusy(PORT)) {
    ok(`端口 ${PORT} 未被占用`, false, `端口 ${PORT} 被占用，无法启动隔离审计服务`);
  } else {
    const srv = spawn(process.execPath, ['src/index.js'], {
      cwd: path.join(ROOT, 'server'),
      env: {
        ...process.env,
        PORT: String(PORT),
        HOST: '127.0.0.1',
        ASSETBOARD_DATA_DIR: DATA_DIR,
        ASSETBOARD_SAVE_DIR: SAVE_DIR,
        ASSETBOARD_LOCKS_DIR: LOCKS_DIR,
        ASSETBOARD_DOC_PATH: DOC_PATH,
        ASSETBOARD_TOKEN: TOKEN,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let srvLog = '';
    srv.stdout.on('data', (d) => { srvLog += d; });
    srv.stderr.on('data', (d) => { srvLog += d; });
    const j = async (method, p, body, auth = true) => {
      const headers = { 'content-type': 'application/json' };
      if (auth) headers.authorization = 'Bearer ' + TOKEN;
      const r = await fetch(BASE + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
      let data = null;
      try { data = await r.json(); } catch { data = await r.text().catch(() => ''); }
      return { status: r.status, ...(data && typeof data === 'object' ? data : { raw: data }) };
    };
    try {
      let health = null;
      for (let i = 0; i < 60; i++) {
        try { health = await j('GET', '/api/health', undefined, false); if (health.success) break; } catch { await sleep(200); }
      }
      ok('隔离服务启动（5208）', !!(health && health.success), srvLog.slice(0, 300));
      ok('/api/health 免令牌且声明 token_required=true', !!(health && health.data && health.data.token_required === true), JSON.stringify(health).slice(0, 200));
      const noTok = await j('GET', '/api/projects', undefined, false);
      ok('未带令牌访问 /api/projects → 401（含写路由 /api/import 同拒）', noTok.status === 401, `status=${noTok.status}`);
      const noTokWrite = await j('POST', '/api/import', {}, false);
      ok('未带令牌 POST /api/import → 401（鉴权先于路由/写锁）', noTokWrite.status === 401, `status=${noTokWrite.status}`);
      const badTok = await fetch(BASE + '/api/projects', { headers: { authorization: 'Bearer wrong-token' } });
      ok('错误令牌 → 401', badTok.status === 401, `status=${badTok.status}`);
      const tokOk = await j('GET', '/api/projects');
      ok('正确 Bearer 令牌 → 200', tokOk.status === 200 && tokOk.success === true, `status=${tokOk.status}`);
      // 登记两个临时项目（空目录，仅测多项目隔离，不导入真实数据）
      const pA = path.join(DATA_DIR, 'projA');
      const pB = path.join(DATA_DIR, 'projB');
      fs.mkdirSync(pA, { recursive: true });
      fs.mkdirSync(pB, { recursive: true });
      const ra = await j('POST', '/api/projects', { name: 'cn-audit-A', path: pA });
      const rb = await j('POST', '/api/projects', { name: 'cn-audit-B', path: pB });
      const idA = ra.data && ra.data.id;
      const idB = rb.data && rb.data.id;
      ok('登记两个临时项目成功', !!idA && !!idB, JSON.stringify({ a: ra.status, b: rb.status }).slice(0, 200));
      const ambiguous = await j('GET', '/api/categories');
      ok('多项目未指定 project → 400 显式拒绝（不静默取第一个）', ambiguous.status === 400, `status=${ambiguous.status}`);
      const catA = await j('GET', `/api/categories?project=${idA}`);
      const catB = await j('GET', `/api/categories?project=${idB}`);
      ok('指定 project 后各自返回 200', catA.status === 200 && catB.status === 200, JSON.stringify({ a: catA.status, b: catB.status }));
      const badProject = await j('GET', '/api/categories?project=proj_not_exist');
      ok('不存在项目 → 400', badProject.status === 400, `status=${badProject.status}`);
      ok('隔离服务未登录访问写路由均 401（无绕过）', noTokWrite.status === 401 && noTok.status === 401, '');
    } catch (e) {
      fail++;
      console.error('  ✗ 隔离服务检查异常:', e, srvLog.slice(-1200));
    } finally {
      try { srv.kill(); } catch { /* noop */ }
      await sleep(200);
    }
  }

  // ───────────────────────── CN-5：bak_dir 白名单 / preflight-strict / 格式指纹 ─────────────────────────
  console.log('\n[CN-5] bak_dir 白名单、preflight/strict、格式指纹保留');
  ok('saves 白名单 isSafeBackupDirName：saves_* 合法', saveFile.isSafeBackupDirName('saves_2026-12-30T00-00-00-000Z') === true, '');
  const badDirs = ['../outside', 'saves_..', 'saves_a/b', 'saves_a\\b', 'C:saves_x', '/saves_x', 'saves_\0x', '', 'other_dir', 'saves_' + 'a'.repeat(210)];
  ok('bak_dir 非法值全部拒绝（.. / 分隔符 / 盘符 / 空字节 / 超长 / 非 saves_）', badDirs.every((d) => saveFile.isSafeBackupDirName(d) === false), JSON.stringify(badDirs.filter((d) => saveFile.isSafeBackupDirName(d))));
  ok('readSaveBackup 对非法 bak_dir 返回 null（不读盘）', saveFile.readSaveBackup(DATA_DIR, SAVE_DIR, 'char_a.sav', '../x') === null, '');
  ok('存档名白名单仅 char_*.sav', saveFile.isSafeSaveName('char_test.sav') === true && saveFile.isSafeSaveName('../char_a.sav') === false, '');
  const savesRoute = src('server/src/routes/saves.js');
  ok('saves restore 用白名单 + acquireWriteLock + 写前快照', hasAll(savesRoute, ['isSafeBackupDirName', 'acquireWriteLock', 'backupSave', 'writeSaveAtomic']), '');
  const importRoute = src('server/src/routes/import.js');
  ok('import strict=1 命中 preflight.conflicts → 409 且不执行导入', hasAll(importRoute, ["String(req.query.strict || '') === '1'", 'if (strict)', 'report.conflicts.length', '409']), '');
  ok('import POST 使用 BS 写锁（互斥 / 排队）与幂等键', hasAll(importRoute, ['acquireWriteLock', 'acquireWriteLockAsync', 'beginIdempotent', 'releaseWriteLock']), '');
  const sample = { a: 1, b: [1, 2], c: { d: '中文' } };
  const cases = [
    { indent: '\t', eol: '\r\n', trailingNewline: true, bom: false },
    { indent: '  ', eol: '\n', trailingNewline: false, bom: true },
    { indent: '    ', eol: '\r\n', trailingNewline: false, bom: false },
  ];
  let fpRound = true;
  for (const c of cases) {
    const text = fp.serializeWithFingerprint(sample, c);
    const got = fp.detectFingerprint(text);
    if (!fp.sameFingerprint(got, c)) fpRound = false;
  }
  ok('格式指纹四项（缩进 / EOL / 尾换行 / BOM）序列化→探测往返一致', fpRound, '');
  ok('publisher 写回前探测指纹并 serializeWithFingerprint（不整份重排）', hasAll(publisher, ['detectFingerprint(originalText)', 'serializeWithFingerprint(json, fp)']), '');
  ok('发布用临时文件 + rename 原子替换 + 备份 manifest', hasAll(publisher, ['fs.writeFileSync(tmp, p.newText', 'fs.renameSync(tmp, p.abs)', 'manifest.json']), '');

  // ───────────────────────── CN-6：两步发布 / BA 互斥与漂移保护 / BS 写锁 ─────────────────────────
  console.log('\n[CN-6] 两步发布、BA 发布互斥与漂移保护、BS 写锁');
  const publishRoute = src('server/src/routes/publish.js');
  ok('发布路由提供 diff / publish / rollback 且 diff 只返回展示与指纹', hasAll(publishRoute, ["r.post('/diff'", "r.post('/',", "r.post('/:id/rollback'", 'probeFileFingerprint']), '');
  ok('前端发布页先 diff 再二次确认后 POST /publish', hasAll(src('web/src/views/Publish.vue'), ["api('/publish/diff'", 'ElMessageBox.confirm', "api('/publish'"]), '');
  ok('详情面板保存并发布严格 diff 二次确认后 publish', hasAll(src('web/src/components/panels/ItemDetailPanel.vue'), ["api('/publish/diff'", 'ElMessageBox.confirm', "api('/publish'"]), '');
  ok('发布互斥 acquirePublishLock 同项目 409 publish_conflict', hasAll(publisher, ['const publishLocks = new Map()', "err.code = 'publish_conflict'", 'err.status = 409', 'acquirePublishLock(project, opts']), '');
  ok('回滚漂移保护：hash/fingerprint 冲突先备份外部版本，默认 409 rollback_conflict，force 才覆盖',
    hasAll(publisher, ['external_drift', "kind: 'hash_mismatch'", "kind: 'fingerprint_mismatch'", "err.code = 'rollback_conflict'", 'opts.force === true']), '');
  ok('缺口留痕：rollbackPublish 未获取 publishLocks（发布/回滚可并发）',
    !/export function rollbackPublish[\s\S]{0,400}acquirePublishLock/.test(publisher), '若已修复需更新报告与断言');
  const wlSrc = src('server/src/core/writeLock.js');
  ok('BS 写锁提供互斥 409 / 排队 FIFO / 租约回收 / 乐观哈希 / 幂等键',
    hasAll(wlSrc, ['write_conflict', 'acquireWriteLockAsync', 'purgeStale', 'verifyExpectedHash', 'beginIdempotent', 'conflictPayload']), '');
  ok('PUT /api/assets/:id 接入写锁 + expected_hash + 幂等键', hasAll(assetsRoute, ['acquireWriteLock(project, scope', 'expectedHashOf(req)', 'verifyExpectedHash', 'beginIdempotent']), '');
  ok('缺口留痕：assets POST/DELETE/batch、configs、prob-entries 等写路由未接 writeLock',
    !/r\.post\('\/batch'[\s\S]{0,400}acquireWriteLock/.test(assetsRoute), '');
  // writeLock 行为单测（模块级，无 IO）
  wl.clearWriteLocks();
  const l1 = wl.acquireWriteLock({ id: 'cn_proj' }, 'asset:a', { owner: 'cn-1', ttlMs: 5000 });
  let conflict = null;
  try { wl.acquireWriteLock({ id: 'cn_proj' }, 'asset:a', { owner: 'cn-2' }); } catch (e) { conflict = e; }
  ok('写锁竞争抛 409 write_conflict 且带 lock_key/owner', !!conflict && conflict.status === 409 && conflict.code === 'write_conflict' && conflict.lock_key === 'cn_proj|asset:a' && conflict.lock.owner === 'cn-1', String(conflict && conflict.message));
  wl.releaseWriteLock(l1);
  ok('写锁释放后可重入（无泄漏）', wl.acquireWriteLock({ id: 'cn_proj' }, 'asset:a', { owner: 'cn-3' }).owner === 'cn-3', '');
  wl.clearWriteLocks();
  const row = { updated_at: '2026-12-30T00:00:00.000Z', created_at: '2026-12-29T00:00:00.000Z', data: '{}', source_hash: 'abc', id: 'a1' };
  ok('verifyExpectedHash 拒绝陈旧 updated_at（stale_write）', wl.verifyExpectedHash(row, '2020-01-01T00:00:00.000Z').code === 'stale_write', '');
  ok('期望哈希可用当前版本哈希通过', wl.verifyExpectedHash(row, wl.assetVersionHash(row)).ok === true, '');
  // 发布锁行为单测
  const pl = pub.acquirePublishLock({ id: 'cn_pub' }, { category: 'item' }, 'cn');
  let pconf = null;
  try { pub.acquirePublishLock({ id: 'cn_pub' }, { category: 'monster' }, 'cn2'); } catch (e) { pconf = e; }
  ok('发布锁同项目不同 scope 也互斥 409', !!pconf && pconf.status === 409 && pconf.code === 'publish_conflict', String(pconf && pconf.message));
  pub.releasePublishLock(pl);
  ok('发布锁释放后可获取', pub.getActivePublishLocks().length === 0, '');

  // ───────────────────────── CN-7：绕过口与独立模块审计留痕 ─────────────────────────
  console.log('\n[CN-7] 绕过口与新增独立模块审计留痕');
  ok('报告列出高危绕过口：publish.regression.runner/python 任意进程执行（scripts/config）',
    /publish\.regression\.runner/.test(report) && /进程执行|命令执行|任意可执行/.test(report), '');
  ok('回归钩子确认为配置驱动命令（config 可写 → spawn 执行）',
    hasAll(src('server/src/core/regression.js'), ["key: 'publish.regression.runner'", 'cfg.runner.split', "spawn(run.bin, run.args"]) && hasAll(src('server/src/routes/configs.js'), ["r.put('/:key'", 'UPDATE config_item']), '');
  ok('报告列出中危：POST /api/publish 无 diff 令牌/服务端两步校验', /无 diff 令牌|未绑定.*diff|直接 POST \/api\/publish|两步.*仅前端|两步发布仅前端|不校验是否先取过 diff/.test(report), '');
  ok('报告列出中危：POST /api/projects/:id/import 绕过 strict/preflight 与写锁', /projects\/:id\/import/.test(report), '');
  ok('legacy import 路由确实未走 preflight/writeLock', /r\.post\('\/:id\/import'/.test(src('server/src/routes/project.js'))
    && !/writeLock|preflight|strict/.test(src('server/src/routes/project.js').slice(src('server/src/routes/project.js').indexOf("r.post('/:id/import'"))), '');
  ok('报告列出：只读分类服务端草稿写入未拦 / 写锁覆盖不全 / 回滚无互斥', hasAll(report, ['只读分类', '写锁覆盖', '回滚']) , '');
  ok('报告列出未挂载独立模块清单（p2Original / p2Search / relationGraph / mediaRefs / observability / projectOps / auditAnalytics）',
    hasAll(report, ['p2Original', 'p2Search', 'relationGraph', 'mediaRefs', 'observability', 'projectOps', 'auditAnalytics']), '');
  const indexMounts = index;
  ok('独立模块未在 index.js 挂载（当前不可达，挂载前需复核）',
    !/p2Original|p2Search|relationGraph|mediaRefs|observability|projectOps|auditAnalytics/.test(indexMounts), '');
  ok('未挂载读路由均使用 withProject（除 observability/projectOps 自解析）',
    hasAll(src('server/src/routes/p2Original.js'), ['withProject'])
    && hasAll(src('server/src/routes/p2Search.js'), ['withProject'])
    && hasAll(src('server/src/routes/relationGraph.js'), ['withProject'])
    && hasAll(src('server/src/routes/mediaRefs.js'), ['withProject'])
    && hasAll(src('server/src/routes/auditAnalytics.js'), ['withProject']), '');
  ok('projectOps 自实现 resolveProjectRow 且 clone 无 writeLock（挂载风险评估已入报告）',
    hasAll(src('server/src/routes/projectOps.js'), ['function resolveProjectRow', "r.post('/clone'"])
    && /projectOps/.test(report), '');
  ok('报告给每项绕过口标出严重度与责任会话（C / BA / BS / M 等）',
    /高/.test(report) && /中/.test(report) && /低/.test(report) && /责任会话/.test(report), '');
  ok('报告含现有安全回归 run_id 证据',
    /run_[0-9a-f]{8}/.test(report), '');
  ok('不写真实库/不重启 5280 声明在报告与交接中', /不重启\s*5280|未重启\s*5280/.test(report) && /5280/.test(handoff), '');

  console.log(`\nsecurity_posture_audit.test.mjs: 通过 ${pass} / 失败 ${fail}（端口 ${PORT}）`);
  process.exitCode = fail ? 1 : 0;
}

main().catch((e) => {
  console.error('security_posture_audit.test.mjs 异常:', e);
  process.exitCode = 1;
}).finally(async () => {
  await sleep(150);
  try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* Windows SQLite 句柄可能延迟释放 */ }
  try { fs.rmSync(MOD_TMP, { recursive: true, force: true }); } catch { /* noop */ }
});
