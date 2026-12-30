// tests/frontend_asset_integrity.test.mjs — 会话 DH（AB-PLAN-128 / AB-REQ-132 / A234 / AB-080）：
// 前端构建与静态资源完整性门禁（只读扫描，不改任何业务源码/资源文件）。
// 覆盖：package.json 与 package-lock.json 根依赖一致性；vite 别名与静态目录配置；
// Vue 单文件语法可解析性；全站 import/components 引用无死链；无 http(s):// 外链图片；
// 无硬编码绝对路径；缺图分支统一走 StatePlaceholder/PreviewImage 占位；资源存在性抽样对拍。
// 不可运行项（如 node_modules 缺失）显式 SKIP 并写明原因，不伪造构建通过。
// 用法：node asset-board/tests/frontend_asset_integrity.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.resolve(HERE, '..', 'web');
const ROOT = path.resolve(HERE, '..', '..');

let pass = 0;
let fail = 0;
const skip = [];
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
};
const skipIt = (name, why) => { skip.push({ name, why }); console.log(`  SKIP ${name} :: ${why}`); };

// ---------- 1. 依赖锁一致性 ----------
function checkDependencyLock() {
  const pkgPath = path.join(WEB, 'package.json');
  const lockPath = path.join(WEB, 'package-lock.json');
  if (!fs.existsSync(pkgPath)) { ok('package.json 存在', false); return; }
  if (!fs.existsSync(lockPath)) { ok('package-lock.json 存在', false); return; }
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  ok('package-lock.json 可解析', !!lock);
  // 根依赖键一致性：package.json 的 dependencies/devDependencies 应都能在 lock 的 packages[""].dependencies/devDependencies 中找到
  const lockRoot = lock.packages && lock.packages[''] ? lock.packages[''] : {};
  for (const kind of ['dependencies', 'devDependencies']) {
    const decl = pkg[kind] || {};
    const lockDecl = lockRoot[kind] || {};
    const missing = Object.keys(decl).filter((k) => !(k in lockDecl));
    ok(`${kind} 与 lock 根声明一致（无缺失）`, missing.length === 0, missing.join(','));
    const extra = Object.keys(lockDecl).filter((k) => !(k in decl));
    ok(`${kind} lock 无多余声明`, extra.length === 0, extra.join(','));
  }
  // 版本主段一致（package.json 声明 ^x.y.z 应匹配 lock 的 x.y.z 主段）
  for (const kind of ['dependencies', 'devDependencies']) {
    const decl = pkg[kind] || {};
    const lockDecl = lockRoot[kind] || {};
    for (const [name, ver] of Object.entries(decl)) {
      const lv = lockDecl[name];
      if (!lv) continue;
      const declMain = String(ver).replace(/^[\^~>=< ]*/, '').split('.')[0];
      const lockMain = String(lv).replace(/^[\^~>=< ]*/, '').split('.')[0];
      ok(`${kind}.${name} 主版本一致 (${declMain}==${lockMain})`, declMain === lockMain, `${ver} vs ${lv}`);
    }
  }
}

// ---------- 2. vite 配置 ----------
function checkViteConfig() {
  const cfgPath = path.join(WEB, 'vite.config.js');
  if (!fs.existsSync(cfgPath)) { ok('vite.config.js 存在', false); return; }
  const src = fs.readFileSync(cfgPath, 'utf8');
  ok('vite.config.js 可读', src.length > 0);
  ok('使用 @vitejs/plugin-vue', src.includes('plugin-vue'));
  ok('配置 vue 插件', src.includes('vue()'));
  ok('配置 build.outDir 为 dist', /outDir:\s*['"]dist['"]/.test(src));
  ok('配置 server 端口/代理 /api', src.includes('/api'));
}

// ---------- 3. Vue SFC 语法可解析性（粗校验 template/script/style 块闭合） ----------
function checkSfcBlocks() {
  const viewsDir = path.join(WEB, 'src', 'views');
  const compDir = path.join(WEB, 'src', 'components');
  const files = [];
  for (const d of [viewsDir, compDir]) {
    if (!fs.existsSync(d)) continue;
    for (const f of fs.readdirSync(d)) {
      if (f.endsWith('.vue')) files.push(path.join(d, f));
    }
  }
  ok('存在 .vue 视图/组件文件', files.length > 0, `count=${files.length}`);
  let bad = 0;
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    if (!/<template>[\s\S]*<\/template>/.test(src)) { bad++; console.log(`    缺 template 块: ${path.relative(WEB, f)}`); continue; }
    if (!/<script[\s>]/.test(src)) { bad++; console.log(`    缺 script 块: ${path.relative(WEB, f)}`); continue; }
  }
  ok('全部 .vue 文件含 template 与 script 块', bad === 0, `${bad} 个异常`);
}

// ---------- 4. import / components 引用死链 ----------
function resolveImport(fromFile, spec, isVue) {
  const baseDir = path.dirname(fromFile);
  let target;
  if (spec.startsWith('./') || spec.startsWith('../')) {
    target = path.resolve(baseDir, spec);
  } else if (spec.startsWith('@/')) {
    target = path.resolve(WEB, 'src', spec.slice(2));
  } else if (spec.startsWith('~/') || spec.startsWith('src/')) {
    target = path.resolve(WEB, spec.replace(/^~\/?/, 'src/').replace(/^src\//, 'src/'));
  } else {
    return null; // 裸模块（vue/element-plus 等）交给 node_modules，另行核对
  }
  const candidates = isVue
    ? [target, `${target}.vue`, `${target}.js`, `${target}.mjs`, path.join(target, 'index.js'), path.join(target, 'index.vue')]
    : [target, `${target}.js`, `${target}.mjs`, path.join(target, 'index.js'), path.join(target, 'index.mjs')];
  for (const c of candidates) if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  return null;
}

function checkImports() {
  const srcDir = path.join(WEB, 'src');
  const files = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.vue') || e.name.endsWith('.js') || e.name.endsWith('.mjs')) files.push(p);
    }
  })(srcDir);

  const importRe = /(?:import|from)\s+['"]([^'"]+)['"]/g;
  const dynamicRe = /import\(\s*['"]([^'"]+)['"]\s*\)/g;
  const bareModules = new Set();
  let dead = 0;
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    const rel = path.relative(ROOT, f);
    for (const re of [importRe, dynamicRe]) {
      let m;
      while ((m = re.exec(src))) {
        const spec = m[1];
        // 裸模块（node_modules）不参与相对路径死链解析
        if (!spec.startsWith('.') && !spec.startsWith('@/') && !spec.startsWith('src/') && !spec.startsWith('~/')) {
          bareModules.add(spec);
          continue;
        }
        const resolved = resolveImport(f, spec, f.endsWith('.vue'));
        if (!resolved) { dead++; console.log(`    死链: ${rel} -> ${spec}`); }
      }
    }
  }
  ok('全站相对/@/ import 引用无死链', dead === 0, `${dead} 处死链`);

  // 裸模块必须在 package.json 依赖中声明（element-plus/icons 已声明）
  const pkg = JSON.parse(fs.readFileSync(path.join(WEB, 'package.json'), 'utf8'));
  const declared = new Set([...Object.keys(pkg.dependencies || {}), ...Object.keys(pkg.devDependencies || {})]);
  const subpaths = new Set();
  for (const bm of bareModules) {
    const top = bm.startsWith('@') ? bm.split('/').slice(0, 2).join('/') : bm.split('/')[0];
    if (!declared.has(top)) { subpaths.add(bm); }
  }
  // 允许 element-plus/icons 子路径
  const trulyUndeclared = [...subpaths].filter((b) => !b.startsWith('@element-plus/'));
  ok('裸模块 import 均在 package.json 声明', trulyUndeclared.length === 0, trulyUndeclared.join(','));
}

// ---------- 5. 外链图片 / 硬编码绝对路径 ----------
function checkExternalAndAbs() {
  const srcDir = path.join(WEB, 'src');
  const files = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(vue|js|mjs|css)$/.test(e.name)) files.push(p);
    }
  })(srcDir);

  const httpImgRe = /https?:\/\/[^'"\s)]+\.(png|jpe?g|gif|svg|webp|bmp)/i;
  // 仅匹配盘符绝对路径（如 'E:\...' / "D:\..."），排除应用路由路径 /xxx/yyy
  const absPathRe = /['"][A-Za-z]:\\/i;
  let ext = 0, abs = 0;
  const relSrc = (f) => path.relative(ROOT, f);
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    if (httpImgRe.test(src)) { ext++; console.log(`    外链图片: ${relSrc(f)}`); }
    if (absPathRe.test(src)) { abs++; console.log(`    硬编码绝对路径: ${relSrc(f)}`); }
  }
  ok('无 http(s):// 外链图片', ext === 0, `${ext} 处`);
  ok('无硬编码绝对路径(E:/D: 等)', abs === 0, `${abs} 处`);
}

// ---------- 6. 缺图占位口径 ----------
function checkMissingImageConvention() {
  // core/preview.js 与 lib/cardModels.js 的缺图分支应统一走占位（这里核对文件存在与关键标记）
  const mustHave = [
    path.join(WEB, 'src', 'components', 'StatePlaceholder.vue'),
    path.join(WEB, 'src', 'components', 'PreviewImage.vue'),
    path.join(WEB, 'src', 'lib', 'stateModels.js'),
  ];
  for (const f of mustHave) ok(`占位基座存在 ${path.relative(WEB, f)}`, fs.existsSync(f));

  // 列表卡片缺图统一走 MISSING_LABEL 徽标口径，详情/预览走 StatePlaceholder/PreviewImage 占位
  const cardModels = path.join(WEB, 'src', 'lib', 'cardModels.js');
  if (fs.existsSync(cardModels)) {
    const src = fs.readFileSync(cardModels, 'utf8');
    ok('cardModels.js 具备统一缺图口径 (MISSING_LABEL/缺图)', /MISSING_LABEL|缺图/.test(src));
  }
}

// ---------- 7. 资源存在性抽样对拍 ----------
function checkAssetExistence() {
  const game = process.env.DH_GAME_ROOT || 'E:/游戏/我的传奇';
  const samples = [
    ['assets/ui/icons', 'item_icon 图标目录'],
    ['assets/ui/npc_faces', 'npc_faces 头像目录'],
    ['assets/ui/monster_faces', 'monster_faces 头像目录'],
    ['assets/player', 'player 八面图目录'],
    ['assets/maps', 'maps 地图目录'],
  ];
  for (const [rel, label] of samples) {
    const p = path.join(game, rel);
    if (!fs.existsSync(p)) { skipIt(label, `游戏仓路径不存在: ${p}`); continue; }
    const entries = fs.readdirSync(p, { withFileTypes: true });
    const dirs = entries.filter((e) => e.isDirectory());
    const files = entries.filter((e) => e.isFile());
    const imgExts = /\.(png|jpe?g|svg|webp)$/i;
    const imgCount = files.filter((f) => imgExts.test(f.name)).length;
    ok(`${label} 存在且含文件 (目录 ${dirs.length} / 文件 ${files.length} / 图 ${imgCount})`, files.length > 0 || dirs.length > 0);
  }
}

// ---------- 8. 构建可运行性（node_modules 存在才尝试） ----------
async function checkBuild() {
  const nm = path.join(WEB, 'node_modules');
  if (!fs.existsSync(nm)) { skipIt('vite build', 'node_modules 未安装，无法真实构建（SKIP=node_modules_unavailable）'); return; }
  const { execFileSync } = await import('node:child_process');
  try {
    const out = execFileSync('node', ['node_modules/vite/bin/vite.js', 'build'], { cwd: WEB, encoding: 'utf8', timeout: 180000 });
    ok('vite build 成功', /built in|✓ built/i.test(out) || out.includes('dist'), out.slice(-300));
  } catch (e) {
    ok('vite build 成功', false, (e.stdout || e.message || '').slice(-400));
  }
}

(async () => {
  console.log('# 前端构建与静态资源完整性门禁 (DH / AB-PLAN-128)');
  checkDependencyLock();
  checkViteConfig();
  checkSfcBlocks();
  checkImports();
  checkExternalAndAbs();
  checkMissingImageConvention();
  checkAssetExistence();
  await checkBuild();
  console.log(`\n汇总: PASS=${pass} FAIL=${fail} SKIP=${skip.length}`);
  if (skip.length) for (const s of skip) console.log(`  SKIP ${s.name} :: ${s.why}`);
  process.exit(fail === 0 ? 0 : 1);
})();
