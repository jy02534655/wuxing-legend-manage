// tests/player_catalog.test.mjs — P2 X 段：纸娃娃 catalog/check（AB-PLAN-19 C-3/C-7）
// 用法：node asset-board/tests/player_catalog.test.mjs （端口 5297，独立临时 DATA_DIR）
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { makePlayerFixture } from './fixtures/playerFixture.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PORT = Number(process.env.PLAYER_TEST_PORT || 5297);
const BASE = `http://127.0.0.1:${PORT}`;
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const SOURCE_PLAYER = path.join(SOURCE_PROJECT, 'assets', 'player');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'player-catalog-'));
  const REAL_PROJ = path.join(DATA_DIR, 'realproj');
  fs.mkdirSync(REAL_PROJ, { recursive: true });
  fs.symlinkSync(path.join(SOURCE_PROJECT, 'assets'), path.join(REAL_PROJ, 'assets'), process.platform === 'win32' ? 'junction' : 'dir');
  // 真实角色目录是只读源，测试只通过 junction 读取
  const FIXTURE_PROJ = path.join(DATA_DIR, 'fixtureproj');
  fs.mkdirSync(FIXTURE_PROJ, { recursive: true });
  makePlayerFixture(FIXTURE_PROJ);

  const srv = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(ROOT, 'server'),
    env: { ...process.env, PORT: String(PORT), ASSETBOARD_DATA_DIR: DATA_DIR },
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
    ok('health', health && health.success === true);
    if (!health) throw new Error('服务未启动：' + srvLog);
    const rp = await j('POST', '/api/projects', { name: 'player-real', path: REAL_PROJ });
    const realId = rp.data && rp.data.id;
    const fp = await j('POST', '/api/projects', { name: 'player-fixture', path: FIXTURE_PROJ });
    const fixtureId = fp.data && fp.data.id;
    ok('注册两个测试项目', !!realId && !!fixtureId);
    const rq = `?project=${realId}`;
    const fq = `?project=${fixtureId}`;

    console.log('\n[X1] catalog 契约与三职业覆盖（真实素材）');
    // 真实 variants 覆盖统计：body 27×9 / cloth 1×9 / helmet 21×9 / weapon 63×9
    const expectedShapes = { body: 27, cloth: 1, helmet: 21, weapon: 63 };
    const coverageCounts = {};
    for (const layer of ['body', 'cloth', 'helmet', 'weapon']) {
      const v = JSON.parse(fs.readFileSync(path.join(SOURCE_PLAYER, 'warrior', `${layer}_variants.json`), 'utf8').replace(/^\uFEFF/, ''));
      let covered = 0, faces8 = true;
      for (const sh of Object.values(v)) {
        for (const anim of Object.values(sh.animations || {})) {
          if (anim.layer_offsets && Object.keys(anim.layer_offsets).length === 8) covered += 1;
          else faces8 = false;
        }
      }
      coverageCounts[layer] = covered;
      ok(`layer_offsets 覆盖 ${layer} ${expectedShapes[layer]}×9=${expectedShapes[layer] * 9}`, covered === expectedShapes[layer] * 9 && faces8, `covered=${covered}`);
    }
    ok('layer_offsets 四层覆盖 243/9/189/567', coverageCounts.body === 243 && coverageCounts.cloth === 9 && coverageCounts.helmet === 189 && coverageCounts.weapon === 567, JSON.stringify(coverageCounts));

    for (const cls of ['warrior', 'mage', 'taoist']) {
      const t0 = Date.now();
      const cat = await j('GET', `/api/player/catalog${rq}&class=${cls}&sex=male`);
      const d = cat.data;
      ok(`${cls} catalog 200 且 offset_source=*_variants.json`, cat.status === 200 && d && d.summary.offset_source === '*_variants.json' && /spec\.json$/.test(d.spec_file), JSON.stringify(d && d.summary));
      const layers = d.classes[0].layers;
      const shapeN = Object.fromEntries(layers.map((l) => [l.layer, l.shapes.length]));
      ok(`${cls} 四层 shape 数 27/1/21/63`, shapeN.body === 27 && shapeN.cloth === 1 && shapeN.helmet === 21 && shapeN.weapon === 63, JSON.stringify(shapeN));
      ok(`${cls} 每层每 shape 9 动作 × 8 方向`, layers.every((l) => l.shapes.every((s) => s.actions.length === 9 && s.actions.every((a) => a.dirs.length === 8 && a.dirs.every((x) => x.frames.length > 0)))));
      ok(`${cls} 真实素材 summary 无缺失帧`, d.summary.missing_frames === 0 && d.summary.missing_dirs === 0, JSON.stringify(d.summary));
      const actionTotal = layers.reduce((n, l) => n + l.shapes.reduce((m, s) => m + s.actions.length, 0), 0);
      ok(`${cls} 动作总数 1008（112 shapes×9）`, actionTotal === 1008, String(actionTotal));
      const firstFrame = layers.find((l) => l.layer === 'body').shapes[0].actions[0].dirs[0].frames[0];
      ok(`${cls} frame 含 path/missing/offset 且真实文件有 w/h`, typeof firstFrame.path === 'string' && firstFrame.path.endsWith('.png') && firstFrame.missing === false && Array.isArray(firstFrame.offset) && firstFrame.offset.length === 2 && firstFrame.w > 0 && firstFrame.h > 0, JSON.stringify(firstFrame));
      console.log(`    (${cls} catalog ${Date.now() - t0}ms)`);
    }
    // body dir_cells.cell/pivot 透出
    const bodyCat = await j('GET', `/api/player/catalog${rq}&class=warrior&layer=body&shape=1&action=idle`);
    const dir0 = bodyCat.data.classes[0].layers[0].shapes[0].actions[0].dirs[0];
    ok('body dir_cells.cell/pivot 随方向透出', dir0.cell && dir0.cell.w > 0 && dir0.pivot && dir0.pivot.x >= 0, JSON.stringify({ cell: dir0.cell, pivot: dir0.pivot }));
    ok('body shape=1&action=idle 帧数 4 且 offset 为数值', dir0.frames.length === 4 && dir0.frames.every((f) => f.offset.every((v) => typeof v === 'number')));
    // 过滤参数
    const clothCat = await j('GET', `/api/player/catalog${rq}&class=warrior&layer=cloth`);
    ok('layer 过滤只返回 cloth 1 shape', clothCat.data.classes[0].layers.length === 1 && clothCat.data.classes[0].layers[0].layer === 'cloth' && clothCat.data.classes[0].layers[0].shapes.length === 1);
    const sexF = await j('GET', `/api/player/catalog${rq}&class=warrior&sex=female&layer=body&shape=1&action=idle`);
    const sexFFrame = sexF.data && sexF.data.classes[0].layers[0].shapes[0].actions[0].dirs[0].frames[0];
    const sexFDir = sexF.data && sexF.data.classes[0].layers[0].shapes[0].actions[0].dirs[0];
    ok('sex=female 使用 player_female 路径且 facing 连字符', sexF.status === 200 && sexF.data.classes[0].sex === 'female' && sexF.data.spec_file.startsWith('assets/player_female/') && sexFFrame.path.startsWith('assets/player_female/') && sexFFrame.missing === false && sexFDir.facing === 'down', JSON.stringify({ sf: sexF.data.spec_file, p: sexFFrame.path, f: sexFDir.facing }));
    const badCls = await j('GET', `/api/player/catalog${rq}&class=invalid`);
    ok('非法 class 返回 400', badCls.status === 400 && badCls.success === false, JSON.stringify(badCls).slice(0, 120));

    console.log('\n[X2] /api/player/check 真实数据与近似标注');
    const realChk = await j('GET', `/api/player/check${rq}&class=warrior&layer=cloth`);
    ok('真实 data check 200 且五类汇总齐全', realChk.status === 200 && realChk.data && typeof realChk.data.summary.total === 'number' && ['missing_layer', 'missing_action', 'missing_dir', 'missing_frame', 'size_mismatch'].every((k) => typeof realChk.data.summary[k] === 'number'));
    ok('真实 data check 零误报（cloth）', realChk.data.summary.total === 0, JSON.stringify(realChk.data.summary));
    ok('approximate=true 且 note 含未做实机逐帧核验', realChk.data.approximate === true && String(realChk.data.note).includes('未做实机逐帧核验'), JSON.stringify({ a: realChk.data.approximate, n: realChk.data.note }));
    ok('不提供自动错位检测字段', !Object.keys(realChk.data).some((k) => /misalign|dislocat|错位/.test(k)) && !JSON.stringify(realChk.data).includes('自动错位检测'));

    console.log('\n[X3] 缺帧/缺层/尺寸 fixture 五类 issue');
    const fxChk = await j('GET', `/api/player/check${fq}&class=warrior`);
    const codes = fxChk.data && fxChk.data.summary || {};
    ok('fixture check 200', fxChk.status === 200 && fxChk.data);
    for (const code of ['missing_layer', 'missing_action', 'missing_dir', 'missing_frame', 'size_mismatch']) {
      ok(`fixture 检出 ${code}`, codes[code] >= 1, JSON.stringify(codes));
    }
    const issue = (code) => fxChk.data.issues.find((x) => x.code === code) || {};
    ok('missing_layer 指向 helmet', (issue('missing_layer').layer === 'helmet'), JSON.stringify(issue('missing_layer')));
    ok('missing_action 指向 body walk', issue('missing_action').layer === 'body' && issue('missing_action').action === 'walk', JSON.stringify(issue('missing_action')));
    ok('missing_dir 指向 cloth idle d03', issue('missing_dir').layer === 'cloth' && issue('missing_dir').action === 'idle' && issue('missing_dir').dir === 'up-left', JSON.stringify(issue('missing_dir')));
    ok('missing_frame 指向 weapon idle down', issue('missing_frame').layer === 'weapon' && issue('missing_frame').action === 'idle' && issue('missing_frame').dir === 'down' && issue('missing_frame').frame === 2, JSON.stringify(issue('missing_frame')));
    ok('size_mismatch 指向 body idle d01', issue('size_mismatch').layer === 'body' && issue('size_mismatch').action === 'idle' && issue('size_mismatch').dir === 'down-left', JSON.stringify(issue('size_mismatch')));
    ok('fixture approximate=true 且 note 契约', fxChk.data.approximate === true && fxChk.data.note === '按 variants 偏移近似，未做实机逐帧核验');
    ok('fixture checked 计数齐全', fxChk.data.checked && fxChk.data.checked.classes === 1 && fxChk.data.checked.layers === 4 && fxChk.data.checked.shapes > 0 && fxChk.data.checked.dirs > 0 && fxChk.data.checked.frames > 0, JSON.stringify(fxChk.data.checked));

    // fixture catalog：缺失帧标记 missing:true
    const fxCat = await j('GET', `/api/player/catalog${fq}&class=warrior&layer=cloth&shape=0&action=idle`);
    const fxDir3 = fxCat.data.classes[0].layers[0].shapes[0].actions[0].dirs.find((d) => d.file === 'd03');
    ok('fixture catalog 缺方向帧标 missing:true', fxDir3 && fxDir3.frames.every((fr) => fr.missing === true) && fxDir3.frames.every((fr) => fr.offset.length === 2));
    ok('fixture catalog summary 统计缺失', fxCat.data.summary.missing_frames >= 4 && fxCat.data.summary.missing_dirs >= 1, JSON.stringify(fxCat.data.summary));
  } catch (e) {
    fail++;
    console.error('player_catalog.test.mjs 异常:', e, srvLog.slice(-1500));
  } finally {
    srv.kill();
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* noop */ }
  }
  console.log(`\nplayer_catalog.test.mjs: 通过 ${pass} / 失败 ${fail}（端口 ${PORT}）`);
  process.exitCode = fail ? 1 : 0;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) main();
