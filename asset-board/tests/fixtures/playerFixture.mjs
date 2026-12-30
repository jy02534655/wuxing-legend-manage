// tests/fixtures/playerFixture.mjs — P2 C-7：纸娃娃缺失/尺寸 fixture 生成器
// 在临时目录生成最小 assets/player/warrior 结构，覆盖五类 issue：
// missing_layer(helmet 缺失) / missing_action(body walk 目录缺失) / missing_dir(cloth idle d03 缺失)
// / missing_frame(weapon idle down offsets 截断) / size_mismatch(body idle d01 尺寸错误)
import fs from 'node:fs';
import path from 'node:path';

const DIRS = [
  { index: 0, file: 'd00', facing: 'down' },
  { index: 1, file: 'd01', facing: 'down_left' },
  { index: 2, file: 'd02', facing: 'left' },
  { index: 3, file: 'd03', facing: 'up_left' },
  { index: 4, file: 'd04', facing: 'up' },
  { index: 5, file: 'd05', facing: 'up_right' },
  { index: 6, file: 'd06', facing: 'right' },
  { index: 7, file: 'd07', facing: 'down_right' },
];

function fakePng(w, h) {
  const b = Buffer.alloc(24);
  b[0] = 0x89; b[1] = 0x50; b[2] = 0x4E; b[3] = 0x47; b[4] = 0x0D; b[5] = 0x0A; b[6] = 0x1A; b[7] = 0x0A;
  b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'ascii');
  b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
  return b;
}

function writePng(file, w, h) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, fakePng(w, h));
}

function offsetsFull(frames) {
  const out = {};
  for (const d of DIRS) out[d.facing] = Array.from({ length: frames }, (_, i) => [i, -i]);
  return out;
}

function animOf(frames, opts = {}) {
  const layerOffsets = offsetsFull(frames);
  if (opts.truncateDown) layerOffsets.down = layerOffsets.down.slice(0, 2);
  const a = {
    frames,
    frame_delays_ms: Array.from({ length: frames }, () => 100),
    layer_offsets: layerOffsets,
    layer_dir_cells: {},
  };
  return a;
}

export function makePlayerFixture(root) {
  const player = path.join(root, 'assets', 'player', 'warrior');
  fs.mkdirSync(player, { recursive: true });
  const spec = {
    generator: 'fixture',
    source_scale: 2,
    scale: 1,
    direction_order: DIRS.map((d) => ({ index: d.index, file: d.file, facing: d.facing.replace(/_/g, '-') })),
    layers: [
      { id: 'body', z: 0, dir: 'layers/body' },
      { id: 'cloth', z: 1, dir: 'layers/cloth' },
      { id: 'helmet', z: 2, dir: 'layers/helmet' },
      { id: 'weapon', z: 3, dir: 'layers/weapon' },
    ],
    animations: [
      { name: 'idle', frames: 4, cell: { w: 10, h: 10 }, pivot: { x: 5, y: 9 } },
      { name: 'walk', frames: 2, cell: { w: 10, h: 10 }, pivot: { x: 5, y: 9 } },
    ],
  };
  fs.writeFileSync(path.join(player, 'spec.json'), JSON.stringify(spec, null, 2));

  const layerDefs = [
    { layer: 'body', make: true, dropWalkDir: true, badSizeDir: 'd01' },
    { layer: 'cloth', make: true, dropFile: { action: 'idle', dir: 'd03' } },
    { layer: 'helmet', make: false }, // missing_layer
    { layer: 'weapon', make: true, truncateDown: true },
  ];

  for (const def of layerDefs) {
    if (!def.make) continue;
    const variants = {};
    const shape0 = { file: 'fixture', shape: 0, strips: 'strips', animations: {} };
    for (const action of ['idle', 'walk']) {
      const frames = action === 'idle' ? 4 : 2;
      const anim = animOf(frames, { truncateDown: def.truncateDown && action === 'idle' });
      if (def.layer === 'body') {
        anim.dir_cells = {};
        for (const d of DIRS) anim.dir_cells[d.facing] = { cell: { w: 10, h: 10 }, pivot: { x: 5, y: 9 } };
      }
      shape0.animations[action] = anim;
      if (def.dropWalkDir && action === 'walk') continue;
      for (const d of DIRS) {
        if (def.dropFile && def.dropFile.action === action && def.dropFile.dir === d.file) continue;
        const w = 10 * 2 * frames;
        const h = 10 * 2;
        const useW = (def.layer === 'body' && action === 'idle' && d.file === def.badSizeDir) ? w + 7 : w;
        writePng(path.join(player, 'layers', def.layer, 'strips', action, `${action}_${d.file}.png`), useW, h);
      }
    }
    variants['0'] = shape0;
    fs.writeFileSync(path.join(player, `${def.layer}_variants.json`), JSON.stringify(variants, null, 2));
  }
  // 确保 helmet 连 variants 都缺失（missing_layer）
  return root;
}
