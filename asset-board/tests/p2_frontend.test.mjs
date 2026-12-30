// tests/p2_frontend.test.mjs — Z 段（P2 前端，AB-PLAN-20 会话 D）
// 不占端口：纯函数模块 import + 后续源码接线断言；本地 fixture 按 §4.1 契约构造（不伪造真实数据）。
// 用法：node asset-board/tests/p2_frontend.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const WEB = path.join(ROOT, 'web', 'src');
const read = (...p) => fs.readFileSync(path.join(WEB, ...p), 'utf8');
const exists = (...p) => fs.existsSync(path.join(WEB, ...p));
const imp = (rel) => import(pathToFileURL(path.join(WEB, rel)).href);

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};

const clone = (v) => JSON.parse(JSON.stringify(v));

// ── 按 §4.1 / §4.2 契约构造本地 fixture（仅单测用，不代表真实素材统计）──
function makeFixtureCatalog() {
  const actions = ['idle', 'walk', 'run', 'attack', 'hurt', 'death', 'combat1', 'combat2', 'combat4'];
  const dirOrder = [
    { index: 0, file: 'd00', facing: 'down' },
    { index: 1, file: 'd01', facing: 'down-left' },
    { index: 2, file: 'd02', facing: 'left' },
    { index: 3, file: 'd03', facing: 'up-left' },
    { index: 4, file: 'd04', facing: 'up' },
    { index: 5, file: 'd05', facing: 'up-right' },
    { index: 6, file: 'd06', facing: 'right' },
    { index: 7, file: 'd07', facing: 'down-right' },
  ];
  const layerShapes = { body: ['0', '1'], cloth: ['0'], helmet: ['0'], weapon: ['0'] };
  const layerSize = { body: [40, 72], cloth: [38, 70], helmet: [34, 68], weapon: [60, 40] };
  const layers = Object.entries(layerShapes).map(([layer, shapes]) => ({
    layer,
    shapes: shapes.map((shape) => ({
      shape,
      strips: shape === '0' ? 'strips' : `strips_${shape}`,
      actions: actions.map((action) => ({
        action,
        frames: 2,
        dirs: dirOrder.map(({ index, file, facing }) => ({
          index,
          file,
          facing,
          frames: [0, 1].map((fi) => ({
            path: `assets/player/warrior/layers/${layer}/${shape === '0' ? 'strips' : `strips_${shape}`}/${action}/${action}_${file}.png`,
            missing: false,
            w: layerSize[layer][0],
            h: layerSize[layer][1],
            offset: layer === 'body' ? [0, 0] : [fi === 0 ? -3 : -4, -5],
          })),
        })),
      })),
    })),
  }));
  return {
    classes: [{ class: 'warrior', sex: 'male', layers }],
    summary: { total_frames: 720, missing_frames: 0, missing_actions: 0, missing_dirs: 0, offset_source: '*_variants.json' },
    spec_file: 'assets/player/warrior/spec.json',
  };
}

async function main() {
  const pd = await imp('lib/paperdoll.js');
  const fixture = makeFixtureCatalog();

  console.log('\n[Z1] buildFrameUrl / 路径规则（§4.2）');
  {
    const rel = pd.buildFramePath({ class: 'warrior', sex: 'male', layer: 'body', shape: 0, action: 'idle', dir: 'down', frame: 0 });
    ok('shape 0 → strips 目录、d00 文件', rel === 'assets/player/warrior/layers/body/strips/idle/idle_d00.png', rel);
    const relShape = pd.buildFramePath({ class: 'mage', sex: 'male', layer: 'weapon', shape: 12, action: 'attack', dir: 'down-right', frame: 2 });
    ok('shape 12 → strips_12、down-right → d07', relShape === 'assets/player/mage/layers/weapon/strips_12/attack/attack_d07.png', relShape);
    const relFemale = pd.buildFramePath({ class: 'taoist', sex: 'female', layer: 'cloth', shape: 0, action: 'walk', dir: 'down_left', frame: 1 });
    ok('female → player_female 且下划线 facing 归一', relFemale === 'assets/player_female/taoist/layers/cloth/strips/walk/walk_d01.png', relFemale);
    const url = pd.buildFrameUrl({ class: 'warrior', sex: 'male', layer: 'helmet', shape: 0, action: 'death', dir: 4, frame: 3 });
    ok('buildFrameUrl → /api/media/file?path= 编码直链', url === '/api/media/file?path=' + encodeURIComponent('assets/player/warrior/layers/helmet/strips/death/death_d04.png'), url);
    const urlAuth = pd.buildFrameUrl({ class: 'warrior', layer: 'body', shape: 0, action: 'idle', dir: 'd02', token: 'tk', project: 'proj' });
    ok('可选 token/project 进入 query，dir 支持 d02', urlAuth.includes('token=tk') && urlAuth.includes('project=proj') && urlAuth.includes(encodeURIComponent('idle_d02.png')), urlAuth);
    ok('非法 layer/action/dir/frame 返回空串', pd.buildFrameUrl({ class: 'warrior', layer: 'bad' }) === ''
      && pd.buildFrameUrl({ class: 'warrior', action: 'nope' }) === ''
      && pd.buildFrameUrl({ class: 'warrior', dir: 'north' }) === ''
      && pd.buildFrameUrl({ class: 'warrior', frame: -1 }) === '');
    ok('9 动作 / 8 方向 / 4 层常量与契约一致',
      pd.ACTION_ORDER.length === 9 && pd.DIR_ORDER.length === 8 && pd.LAYER_ORDER.join(',') === 'body,cloth,helmet,weapon');
    ok('近似标注文案精确', pd.APPROX_NOTE === '按 variants 偏移近似，未做实机逐帧核验');
  }

  console.log('\n[Z2] buildCatalogIndex 目录索引');
  {
    const idx = pd.buildCatalogIndex(fixture);
    ok('解析 1 个 class/sex 并保留 summary/spec_file', idx.classes.length === 1 && idx.classes[0].class === 'warrior' && idx.summary.total_frames === 720 && idx.specFile === 'assets/player/warrior/spec.json');
    const dir = idx.getDir({ class: 'warrior', sex: 'male', layer: 'body', shape: 0, action: 'idle', dir: 'down-left' });
    ok('getDir 命中（spec facing down-left）', !!dir && dir.facing === 'down-left' && dir.frames.length === 2);
    ok('variants 下划线别名 down_left 可命中同一方向', idx.getDir({ class: 'warrior', sex: 'male', layer: 'body', shape: 0, action: 'idle', dir: 'down_left' }) === dir);
    const frame = idx.getFrame({ class: 'warrior', sex: 'male', layer: 'weapon', shape: 0, action: 'attack', dir: 'up-right', frame: 1 });
    ok('getFrame 返回帧元信息（path/url/offset/w/h）', !!frame && frame.frame === 1 && frame.path.endsWith('attack_d05.png') && frame.url.startsWith('/api/media/file?') && frame.offset[0] === -4 && frame.w === 60 && frame.h === 40);
    ok('缺省 sex 按 male 查询', idx.getDir({ class: 'warrior', layer: 'body', shape: 0, action: 'idle', dir: 'down-left' }) === dir);
    ok('不存在查询返回 null', idx.getFrame({ class: 'warrior', layer: 'body', shape: 9, action: 'idle', dir: 'down', frame: 0 }) === null);
  }

  console.log('\n[Z3] composeOffsets 偏移合成');
  {
    const dir = {
      frames: [
        { offset: [-3, -5] },
        { offset: [-4, -5] },
        {},
      ],
    };
    ok('单条目录按帧输出偏移（缺省 [0,0]）', JSON.stringify(pd.composeOffsets(dir)) === JSON.stringify([[-3, -5], [-4, -5], [0, 0]]));
    const a = { frames: [{ offset: [-3, 0] }, { offset: [-4, 0] }] };
    const b = { frames: [{ offset: [0, 18] }, { offset: [1, 19] }] };
    ok('多层逐帧相加', JSON.stringify(pd.composeOffsets([a, b])) === JSON.stringify([[-3, 18], [-3, 19]]));
    ok('不同帧数按最长补 [0,0]', JSON.stringify(pd.composeOffsets([a, { frames: [{ offset: [2, 2] }] }])) === JSON.stringify([[-1, 2], [-4, 0]]));
    ok('传入 frameCount 补齐尾部', JSON.stringify(pd.composeOffsets(a, 4)) === JSON.stringify([[-3, 0], [-4, 0], [0, 0], [0, 0]]));
    ok('空输入安全', JSON.stringify(pd.composeOffsets(null)) === '[]' && JSON.stringify(pd.composeOffsets(null, 2)) === '[[0,0],[0,0]]');
  }

  console.log('\n[Z4] checkIssues 检测口径（缺层/缺动作/缺方向/缺帧/尺寸不一致）');
  {
    const clean = pd.checkIssues(fixture);
    ok('干净 fixture 0 issue', clean.summary.total === 0 && clean.issues.length === 0, JSON.stringify(clean.summary));
    ok('固定 approximate:true 与精确 note', clean.approximate === true && clean.note === '按 variants 偏移近似，未做实机逐帧核验');
    ok('checked 统计符合 fixture（1 类 / 4 层 / 5 shape / 45 动作 / 360 方向 / 720 帧）',
      clean.checked.classes === 1 && clean.checked.layers === 4 && clean.checked.shapes === 5
      && clean.checked.actions === 45 && clean.checked.dirs === 360 && clean.checked.frames === 720, JSON.stringify(clean.checked));

    const missLayer = clone(fixture);
    missLayer.classes[0].layers = missLayer.classes[0].layers.filter((l) => l.layer !== 'helmet');
    const r1 = pd.checkIssues(missLayer);
    ok('缺层 → missing_layer', r1.summary.missing_layer === 1 && r1.issues.some((i) => i.code === 'missing_layer' && i.layer === 'helmet' && i.class === 'warrior' && i.sex === 'male'));

    const missAction = clone(fixture);
    missAction.classes[0].layers[0].shapes[0].actions = missAction.classes[0].layers[0].shapes[0].actions.filter((a) => a.action !== 'death');
    const r2 = pd.checkIssues(missAction);
    ok('缺动作 → missing_action', r2.summary.missing_action === 1 && r2.issues.some((i) => i.code === 'missing_action' && i.action === 'death' && i.layer === 'body'));

    const missDir = clone(fixture);
    missDir.classes[0].layers[1].shapes[0].actions[0].dirs = missDir.classes[0].layers[1].shapes[0].actions[0].dirs.filter((d) => d.facing !== 'left');
    const r3 = pd.checkIssues(missDir);
    ok('缺方向 → missing_dir', r3.summary.missing_dir === 1 && r3.issues.some((i) => i.code === 'missing_dir' && i.layer === 'cloth' && i.action === 'idle' && i.dir === 'left'));

    const missFrame = clone(fixture);
    missFrame.classes[0].layers[2].shapes[0].actions[1].dirs[0].frames[1].missing = true;
    const r4 = pd.checkIssues(missFrame);
    ok('帧 missing:true → missing_frame（含 path/frame）', r4.summary.missing_frame === 1 && r4.issues.some((i) => i.code === 'missing_frame' && i.layer === 'helmet' && i.action === 'walk' && i.dir === 'down' && i.frame === 1 && i.path.endsWith('walk_d00.png')));

    const shortFrames = clone(fixture);
    shortFrames.classes[0].layers[3].shapes[0].actions[0].dirs[0].frames.pop();
    const r5 = pd.checkIssues(shortFrames);
    ok('方向帧数不足声明帧数 → missing_frame', r5.summary.missing_frame === 1 && r5.issues.some((i) => i.code === 'missing_frame' && i.layer === 'weapon' && i.action === 'idle' && i.dir === 'down' && i.frame === 1));

    const sizeBad = clone(fixture);
    sizeBad.classes[0].layers[0].shapes[0].actions[0].dirs[0].frames[1].w = 41;
    const r6 = pd.checkIssues(sizeBad);
    ok('同方向帧尺寸不一致 → size_mismatch', r6.summary.size_mismatch === 1 && r6.issues.some((i) => i.code === 'size_mismatch' && i.layer === 'body' && i.action === 'idle' && i.dir === 'down' && i.frame === 1));

    ok('summary.total 等于 issues 总数且分项求和一致', (() => {
      for (const r of [r1, r2, r3, r4, r5, r6]) {
        const sum = r.summary.missing_layer + r.summary.missing_action + r.summary.missing_dir + r.summary.missing_frame + r.summary.size_mismatch;
        if (r.summary.total !== r.issues.length || r.summary.total !== sum) return false;
      }
      return true;
    })());
  }

  console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
