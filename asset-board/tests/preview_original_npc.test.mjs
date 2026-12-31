// tests/preview_original_npc.test.mjs — P1-5：NPC 图片解析链（图鉴 → 八面图 → 占位）
// 用法：node tests/preview_original_npc.test.mjs（真实游戏仓只读）
// 覆盖：original_npc / npc 分类走 imageResolver.resolveNpcImage，不查已删除的 npc_faces
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolvePreview } from '../server/src/core/preview.js';
import { resolveNpcImage } from '../server/src/core/imageResolver.js';
import { REVIEW_BASELINE } from '../web/src/lib/mediaCoverage.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));

function readOriginalNpcs() {
  const raw = readJson(path.join(SOURCE_PROJECT, 'resources/data/original/npcs.json'));
  const npcs = raw.npcs || raw;
  return Array.isArray(npcs) ? npcs : Object.values(npcs);
}

function makeTempProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-preview-npc-'));
  // 图鉴目录
  const codexDir = path.join(dir, 'assets/ui/codex/npc');
  fs.mkdirSync(codexDir, { recursive: true });
  fs.writeFileSync(path.join(codexDir, 'alchemist.png'), Buffer.from('png-alchemist'));
  // 八面图目录
  const npcDir = path.join(dir, 'assets/npc/1/strips/idle');
  fs.mkdirSync(npcDir, { recursive: true });
  fs.writeFileSync(path.join(npcDir, 'idle_d00.png'), Buffer.from('png-npc-1'));
  return dir;
}

async function main() {
  // ══════════════════════════════════════════════════════════════════
  // A. 真实 170 个 R 层 NPC（只读核对）
  // ══════════════════════════════════════════════════════════════════
  console.log('── A. 真实 170 NPC：图鉴/八面图解析链 ──');
  const npcs = readOriginalNpcs();
  ok('TC-40-01 真实 R 层 NPC 共 170 条', npcs.length === REVIEW_BASELINE.original_npc.total, String(npcs.length));

  const pvs = npcs.map((n) => resolvePreview(SOURCE_PROJECT, 'original_npc', n));
  const hits = pvs.filter((pv) => pv && !pv.missing);
  const misses = pvs.filter((pv) => pv && pv.missing);
  ok('TC-40-01 命中数 > 0（图鉴/八面图覆盖）', hits.length > 0, `${hits.length}/170`);
  ok('TC-40-01 缺图均为 no_image（不查已删除的 npc_faces）', misses.every((pv) => pv.path === '' && pv.reason === 'no_image'), `${misses.length}`);

  // 与 resolveNpcImage 交叉一致
  const crossHits = npcs.filter((n) => !resolveNpcImage(SOURCE_PROJECT, n).missing).length;
  ok('TC-40-01 resolvePreview 与 resolveNpcImage 交叉一致', crossHits === hits.length, `preview=${hits.length} resolver=${crossHits}`);

  // ══════════════════════════════════════════════════════════════════
  // B. 临时项目边界：图鉴命中 / 八面图命中 / 占位
  // ══════════════════════════════════════════════════════════════════
  console.log('── B. 临时项目边界 ──');
  const tmp = makeTempProject();
  try {
    // 图鉴命中
    const codexHit = resolvePreview(tmp, 'original_npc', { kind: 'alchemist' });
    ok('TC-40-03 图鉴命中 alchemist', codexHit && !codexHit.missing && codexHit.path.includes('codex/npc/alchemist.png'), JSON.stringify(codexHit));

    // 八面图命中（按 image_id 匹配）
    const eightHit = resolvePreview(tmp, 'original_npc', { image: 1 });
    ok('TC-40-03 八面图命中 image=1', eightHit && !eightHit.missing && eightHit.path.includes('npc/1/strips'), JSON.stringify(eightHit));

    // 占位
    for (const [label, d] of [
      ['image 缺失', {}],
      ['image 为空串', { image: '' }],
      ['image 为 null', { image: null }],
      ['data 为 null', null],
      ['data 为字符串', 'oops'],
    ]) {
      const pv = resolvePreview(tmp, 'original_npc', d);
      ok(`TC-40-03 ${label} → 占位`, pv && pv.missing === true && pv.path === '', JSON.stringify(pv));
    }

    // npc 分类同口径
    const npcPv = resolvePreview(tmp, 'npc', { image: 1 });
    const origPv = resolvePreview(tmp, 'original_npc', { image: 1 });
    ok('TC-40-02 npc 与 original_npc 同口径', npcPv && npcPv.path === origPv.path && npcPv.missing === origPv.missing);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
