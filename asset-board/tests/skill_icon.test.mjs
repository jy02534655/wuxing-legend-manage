// tests/skill_icon.test.mjs — AB-PLAN-21：技能图标接入管理台（AB-033 / A130）
// 用法：node tests/skill_icon.test.mjs    （自起临时服务，端口 5396，独立临时夹具）
// 覆盖 TC-21-01..04：slug 解析 109/109、resolvePreview(skill)、素材索引分组与旧残留清理、接口与前端接线。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { skillSlugFor, loadSkillSlugMap, SKILL_ICON_DIR } from '../server/src/core/skillIcons.js';
import { resolvePreview } from '../server/src/core/preview.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PORT = Number(process.env.SKILL_ICON_TEST_PORT || 5396);
const BASE = `http://127.0.0.1:${PORT}`;
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function pngSize(abs) {
  const b = fs.readFileSync(abs);
  if (b.length < 24 || b.toString('ascii', 1, 4) !== 'PNG') return null;
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

function readSkills(projectPath) {
  const raw = JSON.parse(fs.readFileSync(path.join(projectPath, 'resources/data/skills/skills.json'), 'utf8').replace(/^\uFEFF/, ''));
  return Array.isArray(raw) ? raw : (raw.entries || []);
}

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};

async function main() {
  const skills = readSkills(SOURCE_PROJECT);
  const files = new Set(fs.readdirSync(path.join(SOURCE_PROJECT, SKILL_ICON_DIR)).filter((f) => f.endsWith('.png')));

  // ── TC-21-01：slug 解析与 109 个图标覆盖 ──
  ok('TC-21-01 skills.json 技能数 = 109', skills.length === 109, `got=${skills.length}`);
  const badSlug = [];
  const badFile = [];
  for (const e of skills) {
    const slug = skillSlugFor(e);
    if (!slug) { badSlug.push(e.skill_id); continue; }
    const abs = path.join(SOURCE_PROJECT, SKILL_ICON_DIR, `${slug}.png`);
    if (!files.has(`${slug}.png`)) { badFile.push(`${e.skill_id}(${slug})`); continue; }
    const sz = pngSize(abs);
    if (!sz || sz.w !== 72 || sz.h !== 72) badFile.push(`${e.skill_id}(${slug}) 尺寸 ${sz && `${sz.w}x${sz.h}`}`);
  }
  ok('TC-21-01 109 个技能全部解析出 slug', badSlug.length === 0, JSON.stringify(badSlug));
  ok('TC-21-01 109 张 skill_2x 图标存在且 72×72', badFile.length === 0, JSON.stringify(badFile));
  ok('TC-21-01 4 个手写 slug 正确', skillSlugFor({ skill_id: '普攻' }) === 'basic_attack'
    && skillSlugFor({ skill_id: '狂怒' }) === 'fury'
    && skillSlugFor({ skill_id: '破甲击' }) === 'armor_break'
    && skillSlugFor({ skill_id: '突刺' }) === 'thrust');
  ok('TC-21-01 驼峰英文名转 snake_case', skillSlugFor({ skill_id: '火球术', original_name_en: 'FireBall' }) === 'fire_ball'
    && skillSlugFor({ skill_id: '地狱火', original_name_en: 'ScortchedEarth' }) === 'scortched_earth');
  ok('TC-21-01 未知技能返回空 slug', skillSlugFor({ skill_id: '不存在的技能', original_name_en: 'NoSuchSkillXyz' }) === 'no_such_skill_xyz'
    && skillSlugFor({ skill_id: '不存在的技能' }) === '');
  const slugMap = loadSkillSlugMap(SOURCE_PROJECT);
  ok('TC-21-01 loadSkillSlugMap 覆盖 109 个技能', slugMap.size === 109, `got=${slugMap.size}`);

  // ── TC-21-02：resolvePreview(skill) 命中与缺图标记 ──
  const missPv = [];
  for (const e of skills) {
    const pv = resolvePreview(SOURCE_PROJECT, 'skill', e);
    const want = `${SKILL_ICON_DIR}/${skillSlugFor(e)}.png`;
    if (!pv || pv.missing !== false || pv.kind !== 'icon' || pv.path !== want) missPv.push(`${e.skill_id}:${JSON.stringify(pv)}`);
  }
  ok('TC-21-02 109 个技能 resolvePreview 全部命中 skill_2x', missPv.length === 0, JSON.stringify(missPv.slice(0, 5)));
  const unknown = resolvePreview(SOURCE_PROJECT, 'skill', { skill_id: '不存在的技能' });
  ok('TC-21-02 未知技能显式缺图 no_icon', unknown && unknown.missing === true && unknown.reason === 'no_icon' && unknown.path === '', JSON.stringify(unknown));
  const noName = resolvePreview(SOURCE_PROJECT, 'skill', { skill_id: '未登记无英文名' });
  ok('TC-21-02 无英文名且未登记显式缺图', noName && noName.missing === true && noName.reason === 'no_icon', JSON.stringify(noName));

  // ── TC-21-03/04：临时项目 + 服务端集成 ──
  const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-skillicon-'));
  const TMP_PROJECT = path.join(DATA_DIR, 'proj');
  fs.mkdirSync(path.join(TMP_PROJECT, 'resources'), { recursive: true });
  fs.cpSync(path.join(SOURCE_PROJECT, 'resources', 'data'), path.join(TMP_PROJECT, 'resources', 'data'), { recursive: true });
  try { fs.symlinkSync(path.join(SOURCE_PROJECT, 'assets'), path.join(TMP_PROJECT, 'assets'), process.platform === 'win32' ? 'junction' : 'dir'); } catch { /* noop */ }
  fs.mkdirSync(path.join(TMP_PROJECT, 'scripts', 'core'), { recursive: true });
  fs.copyFileSync(path.join(SOURCE_PROJECT, 'scripts', 'core', 'g_original_monster_table.gd'), path.join(TMP_PROJECT, 'scripts', 'core', 'g_original_monster_table.gd'));

  const srv = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(ROOT, 'server'),
    env: { ...process.env, PORT: String(PORT), ASSETBOARD_DATA_DIR: DATA_DIR, ASSETBOARD_SAVE_DIR: path.join(DATA_DIR, 'saves') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let srvLog = '';
  srv.stdout.on('data', (d) => { srvLog += d; });
  srv.stderr.on('data', (d) => { srvLog += d; });
  const j = async (method, p, body) => {
    const r = await fetch(BASE + p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    let data = null;
    try { data = await r.json(); } catch { data = { success: false, raw: await r.text().catch(() => '') }; }
    return { status: r.status, ...data };
  };
  try {
    let health = null;
    for (let i = 0; i < 60; i++) { try { health = await j('GET', '/api/health'); if (health.success) break; } catch { await sleep(200); } }
    ok('health 服务已启动', !!(health && health.success), srvLog.slice(-500));
    if (!health) throw new Error('服务未启动：' + srvLog);
    const pr = await j('POST', '/api/projects', { name: 'skill-icon-test', path: TMP_PROJECT });
    const pid = pr.data && pr.data.id;
    ok('临时项目登记成功', !!pid, JSON.stringify(pr).slice(0, 300));
    const first = await j('POST', `/api/projects/${pid}/import`, {});
    ok('临时项目全量导入无错误', first.success === true && first.data.errors.length === 0, JSON.stringify(first.data && first.data.errors));
    const reIdx = await j('POST', `/api/media/index?project=${pid}`, {});
    ok('POST /api/media/index 成功', reIdx.success === true, JSON.stringify(reIdx).slice(0, 300));

    const itemIcons = await j('GET', `/api/media?project=${pid}&kind=icon&group=item_icon&limit=500`);
    const itemNames = (itemIcons.data.items || []).map((m) => m.meta && m.meta.name);
    ok('TC-21-03 item_icon = 180', itemIcons.data.total === 180, `got=${itemIcons.data.total}`);
    ok('TC-21-03 item_icon 不含 micon_* 残留', itemNames.every((n) => !/^micon_/i.test(String(n || ''))), JSON.stringify(itemNames.filter((n) => /^micon_/i.test(String(n || '')))));
    const miconQ = await j('GET', `/api/media?project=${pid}&q=micon_&limit=50`);
    ok('TC-21-03 素材索引中不再有 micon_ 行', miconQ.data.total === 0, `got=${miconQ.data.total}`);

    const skillIcons = await j('GET', `/api/media?project=${pid}&kind=icon&group=skill_icon&limit=500`);
    const si = skillIcons.data.items || [];
    ok('TC-21-03 skill_icon = 109', skillIcons.data.total === 109, `got=${skillIcons.data.total}`);
    ok('TC-21-03 skill_icon 路径均为 assets/ui/icons/skill_2x/*.png', si.every((m) => m.path.startsWith(`${SKILL_ICON_DIR}/`) && m.path.endsWith('.png')));
    ok('TC-21-03 skill_icon 每条含 skill_id 且绑定 skill 资产', si.every((m) => m.meta && m.meta.skill_id && m.asset && m.asset.category === 'skill' && m.asset.biz_key === m.meta.skill_id),
      JSON.stringify(si.filter((m) => !(m.meta && m.meta.skill_id && m.asset)).slice(0, 3)));
    ok('TC-21-03 skill_icon 覆盖全部 109 个技能', new Set(si.map((m) => m.meta && m.meta.skill_id)).size === 109);

    const all = await j('GET', `/api/media?project=${pid}&limit=1`);
    ok('TC-21-03 素材总数 = 1061 - 55 + 109 = 1115', all.data.total === 1115, `got=${all.data.total}`);

    // TC-21-04 接口
    const list = await j('GET', `/api/assets?project=${pid}&category=skill&limit=200&page=1`);
    const rows = list.data.items || [];
    ok('TC-21-04 技能列表 109 条', list.data.total === 109 && rows.length === 109, `total=${list.data.total} rows=${rows.length}`);
    ok('TC-21-04 技能列表 preview_path 全部非空且指向 skill_2x',
      rows.every((r) => r.preview_path && r.preview_path.startsWith(`${SKILL_ICON_DIR}/`) && r.preview_path.endsWith('.png')),
      JSON.stringify(rows.filter((r) => !r.preview_path).slice(0, 3)));
    const sample = rows.find((r) => r.biz_key === '火球术');
    ok('TC-21-04 火球术列表图标 = skill_2x/fire_ball.png', !!sample && sample.preview_path === `${SKILL_ICON_DIR}/fire_ball.png`, sample && sample.preview_path);
    const det = await j('GET', `/api/assets/${sample.id}?project=${pid}`);
    ok('TC-21-04 技能详情 preview 命中', det.data && det.data.preview && det.data.preview.missing === false && det.data.preview.path === `${SKILL_ICON_DIR}/fire_ball.png`,
      JSON.stringify(det.data && det.data.preview));
    const fileRes = await fetch(`${BASE}/api/media/file?path=${encodeURIComponent(`${SKILL_ICON_DIR}/fire_ball.png`)}&project=${pid}`);
    ok('TC-21-04 /api/media/file 可取技能图标（200）', fileRes.status === 200 && (fileRes.headers.get('content-type') || '').includes('image/png') && (await fileRes.arrayBuffer()).byteLength > 0,
      `status=${fileRes.status}`);

    // TC-21-04 前端源码接线（构建由 vite build 另行守卫）
    const web = path.join(ROOT, 'web', 'src', 'views');
    const mediaVue = fs.readFileSync(path.join(web, 'Media.vue'), 'utf8');
    const listVue = fs.readFileSync(path.join(web, 'CatalogList.vue'), 'utf8');
    const detailVue = fs.readFileSync(path.join(web, 'CatalogDetail.vue'), 'utf8');
    ok('TC-21-04 Media.vue 含 skill_icon 筛选项', mediaVue.includes('value="skill_icon"') && mediaVue.includes('技能图标'));
    ok('TC-21-04 CatalogList.vue 技能列有图标列', listVue.includes("activeCat === 'skill'") && listVue.includes('skillImage(row)') && listVue.includes('mediaUrl(row.preview_path)'));
    ok('TC-21-04 CatalogDetail.vue 技能详情显示图标', detailVue.includes("asset.category === 'skill'") && detailVue.includes('skillImage') && detailVue.includes('PreviewImage'));
  } catch (e) {
    console.error('skill_icon.test.mjs 异常:', e, srvLog.slice(-1500));
    fail++;
  } finally {
    srv.kill();
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* noop */ }
  }
  console.log(`skill_icon.test.mjs: 通过 ${pass} / 失败 ${fail}（端口 ${PORT}）`);
  process.exitCode = fail ? 1 : 0;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) main();
