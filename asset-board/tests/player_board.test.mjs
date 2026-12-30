// tests/player_board.test.mjs — 会话 BV（AB-PLAN-90 / AB-REQ-94 / A196）
// 覆盖：模型纯函数（状态/方向顺序/叠层参数/9×8 矩阵/缺帧统计/一眼扫视清单）+ 组件与挂载交接契约。
// 纯前端模型与源码契约，不占用服务端口（5226 预留给后续集成需要）。
// 用法：node asset-board/tests/player_board.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const WEB = path.join(ROOT, 'web', 'src');
const DOCS = path.resolve(ROOT, '..', 'docs');
const DOC_SELF = path.join(DOCS, '交接-P2-BV到C.md');
const readWeb = (...p) => fs.readFileSync(path.join(WEB, ...p), 'utf8');
const readFile = (p) => fs.readFileSync(p, 'utf8');
const imp = (rel) => import(pathToFileURL(path.join(WEB, rel)).href);

let pass = 0;
let fail = 0;
const failed = [];
const section = (t) => console.log(`\n${t}`);
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; failed.push(name); console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); }
};
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const clone = (v) => JSON.parse(JSON.stringify(v));

const ACTIONS = ['idle', 'walk', 'run', 'attack', 'hurt', 'death', 'combat1', 'combat2', 'combat4'];
const DIRS = [
  { index: 0, file: 'd00', facing: 'down' },
  { index: 1, file: 'd01', facing: 'down-left' },
  { index: 2, file: 'd02', facing: 'left' },
  { index: 3, file: 'd03', facing: 'up-left' },
  { index: 4, file: 'd04', facing: 'up' },
  { index: 5, file: 'd05', facing: 'up-right' },
  { index: 6, file: 'd06', facing: 'right' },
  { index: 7, file: 'd07', facing: 'down-right' },
];
const LAYERS = ['body', 'cloth', 'helmet', 'weapon'];
const LAYER_DELTA = { body: [0, 0], cloth: [-3, -5], helmet: [-6, -8], weapon: [-9, -11] };

function makeCombo(cls, sex) {
  const root = sex === 'female' ? 'player_female' : 'player';
  const layers = LAYERS.map((layer) => ({
    layer,
    shapes: [{
      shape: '0',
      strips: 'strips',
      actions: ACTIONS.map((action) => ({
        action,
        frames: 2,
        dirs: DIRS.map((d) => ({
          index: d.index,
          file: d.file,
          facing: d.facing,
          frames: [0, 1].map((fi) => ({
            path: `assets/${root}/${cls}/layers/${layer}/strips/${action}/${action}_${d.file}.png`,
            missing: false,
            w: (layer === 'weapon' ? 40 : 20) * 2 * 2,
            h: (layer === 'weapon' ? 40 : 20) * 2,
            offset: [LAYER_DELTA[layer][0] + fi, LAYER_DELTA[layer][1] - fi],
          })),
        })),
      })),
    }],
  }));
  return { class: cls, sex, layers };
}

function makeCatalog() {
  const classes = [];
  for (const cls of ['warrior', 'mage', 'taoist']) {
    for (const sex of ['male', 'female']) classes.push(makeCombo(cls, sex));
  }
  return {
    classes,
    direction_order: DIRS.map((d) => ({ ...d })),
    summary: { total_frames: 6 * 4 * 9 * 8 * 2, missing_frames: 0, missing_actions: 0, missing_dirs: 0, offset_source: '*_variants.json' },
    spec_file: 'assets/player/warrior/spec.json',
  };
}

function catalogFor(cat, cls, sex) {
  return { ...clone(cat), classes: clone(cat).classes.filter((c) => c.class === cls && c.sex === sex) };
}
function comboOf(cat, cls = 'warrior', sex = 'male') {
  return cat.classes.find((c) => c.class === cls && c.sex === sex);
}
function shapeOf(cat, cls, sex, layer) {
  const c = comboOf(cat, cls, sex);
  return c.layers.find((l) => l.layer === layer).shapes[0];
}
function actionOf(cat, cls, sex, layer, action) {
  return shapeOf(cat, cls, sex, layer).actions.find((a) => a.action === action);
}
function cellOf(matrix, action, facing) {
  const row = matrix.rows.find((r) => r.action === action);
  return row ? row.cells.find((c) => c.facing === facing) : null;
}

async function main() {
  console.log('player_board.test.mjs（AB-PLAN-90 / AB-REQ-94 / A196）');
  const model = await imp('lib/playerBoardModel.js');
  const pd = await imp('lib/paperdoll.js');
  const fixture = makeCatalog();

  section('[1] 方向顺序 resovle：spec.json.direction_order → d00..d07');
  {
    ok('APPROX_NOTE 精确文案', model.APPROX_NOTE === '按 variants 偏移近似，未做实机逐帧核验' && model.APPROXIMATE === true, model.APPROX_NOTE);
    ok('dirFileToken d00..d07', model.dirFileToken(0) === 'd00' && model.dirFileToken(7) === 'd07' && model.dirFileToken(99) === 'd99');
    const def = model.resolveDirectionOrder(null);
    ok('缺省方向顺序 8 项且 d00=down..d07=down-right',
      def.length === 8
      && def.map((d) => `${d.file}:${d.facing}`).join(',') === 'd00:down,d01:down-left,d02:left,d03:up-left,d04:up,d05:up-right,d06:right,d07:down-right',
      JSON.stringify(def));

    const customSpec = {
      direction_order: [
        { index: 0, file: 'd00', facing: 'up' },
        { index: 1, file: 'd01', facing: 'up_right' },
        { index: 2, file: 'd02', facing: 'right' },
        { index: 3, file: 'd03', facing: 'down_right' },
        { index: 4, file: 'd04', facing: 'down' },
        { index: 5, file: 'd05', facing: 'down_left' },
        { index: 6, file: 'd06', facing: 'left' },
        { index: 7, file: 'd07', facing: 'up_left' },
      ],
    };
    const custom = model.resolveDirectionOrder(customSpec);
    ok('自定义 direction_order 按 index 排序并保留 d00..d07 文件映射',
      custom.length === 8 && custom[0].file === 'd00' && custom[0].facing === 'up' && custom[1].facing === 'up-right'
      && custom[4].file === 'd04' && custom[4].facing === 'down' && custom[7].file === 'd07' && custom[7].facing === 'up-left',
      JSON.stringify(custom));
    const customCat = { ...clone(fixture), direction_order: customSpec.direction_order };
    const customBoard = model.buildBoardIndex(customCat);
    ok('buildBoardIndex 读取 direction_order 而非硬编码', customBoard.directionOrder[0].facing === 'up' && customBoard.directionOrder[0].file === 'd00');
    const customRow = model.buildDirectionMatrix(customBoard, { class: 'warrior', sex: 'male', action: 'idle', dir: 'up' }, { action: 'idle' });
    ok('方向矩阵按 spec 顺序输出（首格 d00=up）', customRow.cells[0].file === 'd00' && customRow.cells[0].facing === 'up' && customRow.cells.length === 8);
    const fromCat = model.directionOrderFromCatalog(fixture);
    ok('无 direction_order 时从目录 dirs 回落解析', fromCat.length === 8 && fromCat[0].file === 'd00' && fromCat[0].facing === 'down');
    const shuffled = model.resolveDirectionOrder([{ index: 7, facing: 'down_right' }, { index: 0, facing: 'down' }, { index: 1, facing: 'down_left' }]);
    ok('乱序输入按 index 排序（不强制补全）', shuffled.length === 3 && shuffled[0].facing === 'down' && shuffled[2].index === 7);
    const alias = model.resolveDirectionOrder({ direction_order: ['d00', 'down_left', 'left', 'up_left', 'up', 'up_right', 'right', 'down_right'] });
    ok('字符串/别名输入可归一', alias.length === 8 && alias[1].facing === 'down-left' && alias[1].file === 'd01', JSON.stringify(alias.slice(0, 2)));
  }

  section('[2] 状态规范化与界面枚举');
  {
    ok('职业/性别枚举 3×2', model.CLASS_ORDER.join(',') === 'warrior,mage,taoist' && model.SEX_ORDER.join(',') === 'male,female');
    ok('9 动作 / 8 方向 / 4 层顺序', model.ACTION_ORDER.length === 9 && model.DIR_ORDER.length === 8 && model.LAYER_ORDER.join(',') === 'body,cloth,helmet,weapon');
    const st = model.normalizeState({ class: 'MAGE', sex: 'FEMALE', action: 'NOPE', dir: 'north', frame: -2, layers: ['body', 'weapon'], shapes: { body: '3', cloth: '' } });
    ok('非法值回落：class 小写/sex female/action idle/dir down/frame 0', st.class === 'mage' && st.sex === 'female' && st.action === 'idle' && st.dir === 'down' && st.frame === 0);
    ok('layers 数组只启用指定层', st.layers.body === true && st.layers.weapon === true && st.layers.cloth === false && st.layers.helmet === false);
    ok('shapes 规范化字符串并缺省 0', st.shapes.body === '3' && st.shapes.cloth === '0' && st.shapes.helmet === '0' && st.shapes.weapon === '0');
    const stBoard = model.normalizeState({ class: 'warrior', sex: 'male', shapes: { body: '99' } }, model.buildBoardIndex(fixture));
    ok('目录可用 shape 校验（不存在回落首个可用 shape）', stBoard.shapes.body === '0', stBoard.shapes.body);
    ok('activeLayerNames 按层序输出', eq(model.activeLayerNames(['weapon', 'body']), ['body', 'weapon']));
    const board = model.buildBoardIndex(fixture);
    ok('shapeChoices/defaultShapes 来自目录', eq(model.listShapes(board, { class: 'taoist', sex: 'female', layer: 'cloth' }), ['0'])
      && model.defaultShapes(board, { class: 'taoist', sex: 'female' }).weapon === '0');
  }

  section('[3] 叠层参数：body→cloth→helmet→weapon 与 composeOffsets 一致');
  {
    const board = model.buildBoardIndex(fixture);
    const state = { class: 'warrior', sex: 'male', action: 'idle', dir: 'down', frame: 1 };
    const stack = model.buildLayerStack(board, state);
    ok('四层顺序固定 body→cloth→helmet→weapon', stack.map((s) => s.layer).join(',') === 'body,cloth,helmet,weapon');
    ok('每层携带 variants 偏移与 URL', stack.every((s) => s.missing === false && Array.isArray(s.offset) && s.offset.length === 2 && s.url.startsWith('/api/media/file?') && s.offsetSource.includes('layer_offsets')));
    ok('帧偏移随 frame 变化（frame=1 各层 offset=[dx+1,dy-1]）',
      eq(stack.map((s) => s.offset), [[1, -1], [-2, -6], [-5, -9], [-8, -12]]),
      JSON.stringify(stack.map((s) => s.offset)));

    const params = model.buildComposeParams(board, { ...state, frame: 0 });
    ok('buildComposeParams 固定 approximate/note/offsetSource', params.approximate === true && params.note === model.APPROX_NOTE && params.offsetSource === '*_variants.json');
    ok('frameCount=2 且 frame 归一', params.frameCount === 2 && params.frame === 0 && params.activeLayers.length === 4);
    const expectRow = LAYERS.map((l) => [LAYER_DELTA[l][0], LAYER_DELTA[l][1]]);
    ok('frame 0 各层偏移等于 variants 偏移', eq(params.layers.map((l) => l.offset), expectRow), JSON.stringify(params.layers.map((l) => l.offset)));
    ok('totalOffsets 等于四层逐帧相加', eq(params.totalOffsets, [[-18, -24], [-14, -28]]), JSON.stringify(params.totalOffsets));
    ok('totalOffset 取当前帧合计', eq(params.totalOffset, [-18, -24]));

    for (const layer of LAYERS) {
      const dirEntry = board.getDir({ class: 'warrior', sex: 'male', layer, shape: '0', action: 'idle', dir: 'down' });
      const expected = pd.composeOffsets(dirEntry, 2);
      ok(`${layer} 层偏移复用 paperdoll.composeOffsets`, eq(params.offsetsByLayer[layer], expected));
    }

    const hidden = model.buildComposeParams(board, { ...state, frame: 0, layers: ['body', 'cloth'] });
    ok('隐藏层不计入 totalOffsets', eq(hidden.totalOffsets, [[-3, -5], [-1, -7]]), JSON.stringify(hidden.totalOffsets));

    const frame1 = model.buildComposeParams(board, { ...state, frame: 1 });
    ok('frame 切换后逐层/合计偏移变化', eq(frame1.layers.map((l) => l.offset), [[1, -1], [-2, -6], [-5, -9], [-8, -12]])
      && eq(frame1.totalOffset, [-14, -28]), JSON.stringify(frame1.totalOffset));
  }

  section('[4] 9 动作 × 8 方向矩阵：三职业 × 男女全量复算');
  {
    const overviews = [];
    for (const cls of ['warrior', 'mage', 'taoist']) {
      for (const sex of ['male', 'female']) {
        const board = model.buildBoardIndex(fixture);
        const state = { class: cls, sex, action: 'idle', dir: 'down', frame: 0 };
        const matrix = model.buildOverviewMatrix(board, state);
        const dirOk = matrix.directions.map((d) => `${d.file}:${d.facing}`).join(',') === DIRS.map((d) => `${d.file}:${d.facing}`).join(',');
        const rowsOk = matrix.actions.length === 9 && matrix.rows.length === 9
          && matrix.rows.every((r, i) => r.action === ACTIONS[i] && r.cells.length === 8
            && r.cells.every((c, j) => c.dir === DIRS[j].facing && c.file === DIRS[j].file && c.action === r.action && c.dirLabel));
        const clean = matrix.totalCells === 72 && matrix.missingCells === 0
          && matrix.rows.every((r) => r.cells.every((c) => c.hasMissing === false && c.missingLayers.length === 0 && c.missingFrames === 0 && c.layers.length === 4));
        ok(`${cls}/${sex}：9×8=72 格、方向 d00..d07、无缺失`, dirOk && rowsOk && clean,
          JSON.stringify({ dirOk, rowsOk, total: matrix.totalCells, missing: matrix.missingCells }));
        overviews.push(matrix);
      }
    }
    ok('6 个职业×性别组合总格数 432 且全部无缺失', overviews.length === 6 && overviews.every((m) => m.totalCells === 72 && m.missingCells === 0));
    ok('矩阵固定近似声明', overviews.every((m) => m.approximate === true && m.note === '按 variants 偏移近似，未做实机逐帧核验'));

    const board = model.buildBoardIndex(fixture);
    const row = model.buildDirectionMatrix(board, { class: 'mage', sex: 'female', action: 'walk', dir: 'left' }, { action: 'walk', frame: 1 });
    ok('单动作方向矩阵 8 格且 action 覆盖生效', row.cells.length === 8 && row.cells.every((c) => c.action === 'walk' && c.frame === 1) && row.missingCells === 0);
    const cell = row.cells.find((c) => c.facing === 'down-left');
    ok('方向格内层偏移为叠加后 [dx,dy]（frame=1）', cell && cell.layers.length === 4 && eq(cell.layers[0].offset, [1, -1]) && eq(cell.layers[3].offset, [-8, -12]),
      JSON.stringify(cell && cell.layers.map((l) => l.offset)));
  }

  section('[5] 缺帧/缺层统计与 paperdoll.checkIssues 口径一致');
  {
    const cleanBoard = model.buildBoardIndex(fixture);
    const cleanSummary = model.summarizeCatalog(fixture);
    const cleanCheck = pd.checkIssues(fixture);
    ok('干净 fixture checkIssues=0 且 summarizeCatalog 一致', cleanCheck.summary.total === 0 && cleanSummary.summary.total === 0 && eq(cleanSummary.summary, cleanCheck.summary));
    ok('六组合 checked 计数（6/24/24/216/1728/3456）',
      cleanSummary.checked.classes === 6 && cleanSummary.checked.layers === 24 && cleanSummary.checked.shapes === 24
      && cleanSummary.checked.actions === 216 && cleanSummary.checked.dirs === 1728 && cleanSummary.checked.frames === 3456,
      JSON.stringify(cleanSummary.checked));
    ok('分层状态全部 present 且无缺失', cleanSummary.layers.length === 4 && cleanSummary.layers.every((l) => l.present === true && l.missing === false && l.issues === 0));

    // 缺层
    const missLayer = clone(fixture);
    comboOf(missLayer).layers = comboOf(missLayer).layers.filter((l) => l.layer !== 'helmet');
    const mlCheck = pd.checkIssues(missLayer);
    const mlSum = model.summarizeCatalog(missLayer, { class: 'warrior', sex: 'male' });
    ok('缺层 → missing_layer=1 且模型统计与 checkIssues 一致', mlCheck.summary.missing_layer === 1 && eq(mlSum.summary, mlCheck.summary), JSON.stringify(mlSum.summary));
    ok('缺层：helmet 标记 missing/present=false', mlSum.layers.find((l) => l.layer === 'helmet').missing === true
      && mlSum.layers.find((l) => l.layer === 'helmet').present === false);
    const mlBoard = model.buildBoardIndex(missLayer);
    const mlMatrix = model.buildOverviewMatrix(mlBoard, { class: 'warrior', sex: 'male', action: 'idle', dir: 'down' });
    ok('缺层：所有 72 格高亮 helmet', mlMatrix.missingCells === 72 && mlMatrix.rows.every((r) => r.cells.every((c) => c.missingLayers.includes('helmet') && c.hasMissing === true && c.layers.find((l) => l.layer === 'helmet').url === '')));
    ok('缺层：stack 明确 reason=missing_layer', model.buildLayerStack(mlBoard, { class: 'warrior', sex: 'male' }).find((s) => s.layer === 'helmet').reason === 'missing_layer');

    // 缺方向
    const missDir = clone(fixture);
    const clothIdle = actionOf(missDir, 'warrior', 'male', 'cloth', 'idle');
    clothIdle.dirs = clothIdle.dirs.filter((d) => d.facing !== 'left');
    const mdCheck = pd.checkIssues(missDir);
    const mdSum = model.summarizeCatalog(missDir, { class: 'warrior', sex: 'male' });
    ok('缺方向 → missing_dir=1 且与 checkIssues 一致', mdCheck.summary.missing_dir === 1 && eq(mdSum.summary, mdCheck.summary), JSON.stringify(mdSum.summary));
    const mdBoard = model.buildBoardIndex(missDir);
    const mdMatrix = model.buildOverviewMatrix(mdBoard, { class: 'warrior', sex: 'male', action: 'idle', dir: 'down' });
    const mdCell = cellOf(mdMatrix, 'idle', 'left');
    ok('缺方向：idle/left 格高亮 cloth 且 missingCells=1', mdMatrix.missingCells === 1 && mdCell.hasMissing && mdCell.missingLayers.includes('cloth') && mdCell.reasons.includes('missing_dir'),
      JSON.stringify(mdCell && { m: mdCell.missingLayers, r: mdCell.reasons }));
    ok('缺方向：其余 71 格不误报', mdMatrix.rows.every((r) => r.cells.every((c) => (c.action === 'idle' && c.facing === 'left') ? c.hasMissing : !c.hasMissing)));

    // 缺帧（missing:true）
    const missFrame = clone(fixture);
    actionOf(missFrame, 'warrior', 'male', 'helmet', 'walk').dirs.find((d) => d.facing === 'down').frames[1].missing = true;
    const mfCheck = pd.checkIssues(missFrame);
    const mfSum = model.summarizeCatalog(missFrame, { class: 'warrior', sex: 'male' });
    ok('缺帧 missing:true → missing_frame=1 且与 checkIssues 一致', mfCheck.summary.missing_frame === 1 && eq(mfSum.summary, mfCheck.summary), JSON.stringify(mfSum.summary));
    const mfBoard = model.buildBoardIndex(missFrame);
    const mfMatrix = model.buildOverviewMatrix(mfBoard, { class: 'warrior', sex: 'male', action: 'idle', dir: 'down' });
    const mfCell = cellOf(mfMatrix, 'walk', 'down');
    ok('缺帧：walk/down 格高亮 missingFrames=1', mfMatrix.missingCells === 1 && mfCell.hasMissing === true && mfCell.missingFrames === 1 && mfCell.missingLayers.length === 0,
      JSON.stringify(mfCell && { ml: mfCell.missingLayers, mfr: mfCell.missingFrames }));

    // 缺帧（方向帧数不足）
    const shortFrames = clone(fixture);
    actionOf(shortFrames, 'warrior', 'male', 'cloth', 'idle').dirs.find((d) => d.facing === 'down').frames.pop();
    const sfCheck = pd.checkIssues(shortFrames);
    const sfSum = model.summarizeCatalog(shortFrames, { class: 'warrior', sex: 'male' });
    ok('方向帧数不足 → missing_frame 且与 checkIssues 一致', sfCheck.summary.missing_frame === 1 && eq(sfSum.summary, sfCheck.summary), JSON.stringify(sfCheck.summary));
    const sfBoard = model.buildBoardIndex(shortFrames);
    const sfCell = model.buildDirectionMatrix(sfBoard, { class: 'warrior', sex: 'male', action: 'idle', dir: 'down' }, { action: 'idle' }).cells.find((c) => c.facing === 'down');
    ok('短帧方向格高亮（missingFrames≥1）', sfCell.hasMissing && sfCell.missingFrames >= 1 && sfCell.layers.find((l) => l.layer === 'cloth').frameCount === 1);

    // 缺动作
    const missAction = clone(fixture);
    const weaponShape = shapeOf(missAction, 'warrior', 'male', 'weapon');
    weaponShape.actions = weaponShape.actions.filter((a) => a.action !== 'death');
    const maCheck = pd.checkIssues(missAction);
    const maSum = model.summarizeCatalog(missAction, { class: 'warrior', sex: 'male' });
    ok('缺动作 → missing_action=1 且与 checkIssues 一致', maCheck.summary.missing_action === 1 && eq(maSum.summary, maCheck.summary), JSON.stringify(maSum.summary));
    const maBoard = model.buildBoardIndex(missAction);
    const maMatrix = model.buildOverviewMatrix(maBoard, { class: 'warrior', sex: 'male', action: 'idle', dir: 'down' });
    ok('缺动作：death 行 8 格高亮 weapon', maMatrix.rows.find((r) => r.action === 'death').cells.every((c) => c.hasMissing && c.missingLayers.includes('weapon') && c.reasons.includes('missing_action'))
      && maMatrix.missingCells === 8);

    // 尺寸不一致
    const sizeBad = clone(fixture);
    actionOf(sizeBad, 'warrior', 'male', 'body', 'idle').dirs.find((d) => d.facing === 'down').frames[1].w = 9999;
    const sbCheck = pd.checkIssues(sizeBad);
    const sbSum = model.summarizeCatalog(sizeBad, { class: 'warrior', sex: 'male' });
    ok('尺寸不一致 → size_mismatch=1 且与 checkIssues 一致', sbCheck.summary.size_mismatch === 1 && eq(sbSum.summary, sbCheck.summary), JSON.stringify(sbSum.summary));
    const sbReport = model.buildGlanceReport({ catalog: sizeBad, state: { class: 'warrior', sex: 'male' } });
    ok('尺寸异常进入一眼扫视清单', sbReport.stats.size_mismatch === 1 && sbReport.items.some((x) => x.code === 'size_mismatch') && sbReport.groups.some((g) => g.code === 'size_mismatch' && g.count === 1));

    // 过滤类/性别：只播报目标组合
    const multi = clone(fixture);
    comboOf(multi, 'mage', 'female').layers = comboOf(multi, 'mage', 'female').layers.filter((l) => l.layer !== 'helmet');
    const mageReport = model.buildGlanceReport({ catalog: multi, state: { class: 'wan', sex: 'male' }, filter: {} });
    const mageReal = model.buildGlanceReport({ catalog: multi, state: { class: 'mage', sex: 'female' } });
    ok('按 class/sex 过滤异常清单', mageReal.stats.total === 1 && mageReal.stats.missing_layer === 1 && mageReal.missingLayerNames.includes('helmet'), JSON.stringify(mageReal.stats));
    ok('不匹配组合不误报', model.buildGlanceReport({ catalog: multi, state: { class: 'taoist', sex: 'male' } }).empty === true);
    void mageReport;
  }

  section('[6] 一眼扫视异常清单（buildGlanceReport）');
  {
    const cleanReport = model.buildGlanceReport({ catalog: fixture, state: { class: 'warrior', sex: 'male' } });
    ok('干净目录：empty=true 且 summaryText 明确无异常', cleanReport.empty === true && cleanReport.hasMissing === false && cleanReport.summaryText.includes('未发现'));
    ok('干净目录：固定近似声明与 note', cleanReport.approximate === true && cleanReport.note === '按 variants 偏移近似，未做实机逐帧核验');

    const cat = clone(fixture);
    comboOf(cat).layers = comboOf(cat).layers.filter((l) => l.layer !== 'helmet');
    const clothIdle = actionOf(cat, 'warrior', 'male', 'cloth', 'idle');
    clothIdle.dirs = clothIdle.dirs.filter((d) => d.facing !== 'left');
    actionOf(cat, 'warrior', 'male', 'weapon', 'walk').dirs.find((d) => d.facing === 'down').frames[1].missing = true;
    actionOf(cat, 'warrior', 'male', 'body', 'idle').dirs.find((d) => d.facing === 'down').frames[1].w = 9999;

    const check = pd.checkIssues(cat);
    const report = model.buildGlanceReport({ catalog: cat, check, state: { class: 'warrior', sex: 'male' } });
    ok('report 使用 check 数据源且统计与 check.summary 一致', report.source === 'check' && report.stats.total === check.summary.total
      && ['missing_layer', 'missing_action', 'missing_dir', 'missing_frame', 'size_mismatch'].every((k) => report.stats[k] === check.summary[k]),
      JSON.stringify({ stats: report.stats, check: check.summary }));
    const groupTotal = report.groups.reduce((n, g) => n + g.count, 0);
    ok('分组计数之和 = stats.total', groupTotal === report.stats.total && report.groups.every((g) => g.items.length === g.count));
    ok('清单项含 jump 定位与原因文案', report.items.every((it) => it.jump && it.label && it.message && it.code)
      && report.items.some((it) => it.code === 'missing_layer' && it.jump.layer === 'helmet' && it.jump.shape === undefined)
      && report.items.some((it) => it.code === 'missing_dir' && it.jump.layer === 'cloth' && it.jump.action === 'idle' && it.jump.dir === 'left')
      && report.items.some((it) => it.code === 'missing_frame' && it.jump.layer === 'weapon' && it.jump.action === 'walk' && it.jump.dir === 'down' && it.jump.frame === 1),
      JSON.stringify(report.items.map((x) => ({ c: x.code, j: x.jump }))));
    ok('summaryText 列出各类计数', report.summaryText.includes('共') && report.summaryText.includes('缺层') && report.summaryText.includes('缺帧'));
    ok('分层状态反映 helmet 缺层', report.layers.find((l) => l.layer === 'helmet').missingLayer === true
      && report.layers.find((l) => l.layer === 'helmet').issues > 0);
    ok('filterIssues 支持 layer/action/dir 精确过滤', model.filterIssues(check.issues, { layer: 'cloth', action: 'idle', dir: 'left' }).every((it) => it.layer === 'cloth' && it.action === 'idle' && it.dir === 'left'));

    const fromCatReport = model.buildGlanceReport({ catalog: cat, state: { class: 'warrior', sex: 'male' } });
    ok('未传 check 时回落本地 checkIssues（同一口径）', fromCatReport.source === 'catalog' && eq(fromCatReport.stats, report.stats));
  }

  section('[7] 组件与页面源码契约（PlayerPreview / PlayerBoard）');
  {
    const previewSrc = readWeb('components', 'PlayerPreview.vue');
    const boardSrc = readWeb('views', 'PlayerBoard.vue');
    const modelSrc = readWeb('lib', 'playerBoardModel.js');

    ok('PlayerPreview 显式 props：class/sex/layers/action/dir/playing/catalog', /defineProps\(/.test(previewSrc)
      && /class:\s*\{[^}]*default:\s*'warrior'/.test(previewSrc)
      && /sex:\s*\{[^}]*default:\s*'male'/.test(previewSrc)
      && /layers:\s*\{/.test(previewSrc)
      && /action:\s*\{[^}]*default:\s*'idle'/.test(previewSrc)
      && /dir:\s*\{[^}]*default:\s*'down'/.test(previewSrc)
      && /playing:\s*\{[^}]*type:\s*Boolean/.test(previewSrc)
      && /catalog:\s*\{/.test(previewSrc));
    ok('PlayerPreview emits update:dir/update:action/issue-select', /defineEmits\(/.test(previewSrc)
      && previewSrc.includes("'update:dir'") && previewSrc.includes("'update:action'") && previewSrc.includes("'issue-select'"));
    ok('PlayerPreview 复用模型与 paperdoll 偏移（layer_offsets）', previewSrc.includes("playerBoardModel.js")
      && previewSrc.includes('buildLayerStack') && previewSrc.includes('buildOverviewMatrix') && previewSrc.includes('buildDirectionMatrix'));
    ok('PlayerPreview 包含 Canvas 四层叠层与八面图总览/9×8 矩阵', previewSrc.includes('<canvas') && previewSrc.includes('单帧叠层')
      && previewSrc.includes('八面图总览') && previewSrc.includes('9 动作 × 八面矩阵') && previewSrc.includes('overview-8') && previewSrc.includes('overview-matrix'));
    ok('PlayerPreview 常驻近似声明（模板无条件渲染 APPROX_NOTE + data-approx）',
      previewSrc.includes('{{ APPROX_NOTE }}') && /class="pp-approx"[^>]*data-approx="1"/.test(previewSrc) && previewSrc.includes('data-approx="1"'));
    ok('PlayerPreview 缺素材显式占位且不借用他图', previewSrc.includes('缺素材·') && previewSrc.includes('不借用其他角色/图层图片')
      && !previewSrc.includes('<img') && !previewSrc.includes('PreviewImage'));
    ok('PlayerPreview 缺帧/缺层高亮与点击跳单帧', previewSrc.includes('cell.hasMissing') && previewSrc.includes('pp-cell-missing')
      && previewSrc.includes('jumpCell') && previewSrc.includes("emit('update:dir'") && previewSrc.includes("emit('update:action'"));
    ok('PlayerPreview 支持职业/性别/动作/方向/帧切换', ['update:class', 'update:sex', 'update:action', 'update:dir', 'update:frame', 'update:playing']
      .every((e) => previewSrc.includes(e)) && previewSrc.includes('togglePlay') && previewSrc.includes('stepFrame'));

    ok('PlayerBoard 调用 /api/player/catalog 与 /api/player/check', boardSrc.includes("api('/player/catalog' + qs(")
      && boardSrc.includes("api('/player/check' + qs(") && boardSrc.includes("from '../api.js'"));
    ok('PlayerBoard 组合角色选择器 + PlayerPreview + 一眼扫视', boardSrc.includes("import PlayerPreview from '../components/PlayerPreview.vue'")
      && boardSrc.includes('buildGlanceReport') && boardSrc.includes('一眼扫视') && boardSrc.includes('CLASS_ORDER')
      && boardSrc.includes('SEX_ORDER') && boardSrc.includes('LAYER_ORDER') && boardSrc.includes('jumpToIssue'));
    ok('PlayerBoard 缺素材/错误显式占位并保留近似声明', boardSrc.includes('加载失败') && boardSrc.includes('{{ APPROX_NOTE }}') && boardSrc.includes('data-approx="1"'));

    ok('模型层纯函数无 Vue/DOM 依赖', !/from\s+['"]vue['"]/.test(modelSrc) && !/\bdocument\./.test(modelSrc) && !/\bwindow\./.test(modelSrc)
      && modelSrc.includes('composeOffsets') && modelSrc.includes('checkIssues'));
    ok('模型/组件不出现自动错位检测承诺', !/错位检测|自动检测错位|misalign/i.test(previewSrc) && !/错位检测|自动检测错位|misalign/i.test(boardSrc)
      && !/错位检测|自动检测错位|misalign/i.test(modelSrc));
    ok('模型基于 paperdoll.js（APPROX_NOTE/APPROXIMATE 常量复用）', modelSrc.includes("from './paperdoll.js'")
      && modelSrc.includes('APPROX_NOTE') && modelSrc.includes('APPROXIMATE') && modelSrc.includes('direction_order'));
  }

  section('[8] 红线与挂载交接');
  {
    const routerSrc = readWeb('router.js');
    const navSrc = readWeb('navigation.js');
    const appSrc = readWeb('App.vue');
    ok('未改 C 独占文件（router/navigation/App 尚无 PlayerBoard 挂载）', !routerSrc.includes('PlayerBoard') && !navSrc.includes('PlayerBoard') && !appSrc.includes('PlayerBoard'));
    ok('交接文件 docs/交接-P2-BV到C.md 存在', fs.existsSync(DOC_SELF));
    if (fs.existsSync(DOC_SELF)) {
      const doc = readFile(DOC_SELF);
      ok('交接文件含 /player 一行路由挂载说明', doc.includes("path: '/player'") && doc.includes('PlayerBoard.vue') && doc.includes('router.js'));
      ok('交接文件含 navigation 更多分类入口说明', doc.includes('navigation.js') && doc.includes('更多分类'));
      ok('交接文件写明未重启 5280 且只动本会话独占文件', doc.includes('5280') && doc.includes('未修改') && doc.includes('paperdoll.js'));
      ok('交接文件含测试命令与脚本登记/提交说明', doc.includes('tests/player_board.test.mjs') && doc.includes('AB-PLAN-90') && doc.includes('plan-90'));
    }
  }

  console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
  if (fail > 0) {
    console.log('失败项：' + failed.join('；'));
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
