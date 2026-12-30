// tests/preview_original_npc.test.mjs — 会话 V（AB-PLAN-40 / AB-REQ-44 / A146）
// 用法：node asset-board/tests/preview_original_npc.test.mjs（预留端口 5278，真实游戏仓只读）
// 覆盖：170 个 R 层 NPC 头像 99 命中 / 71 no_face（与 P 覆盖基线一致）；
//       空 image / 未命中 / 文件缺失 / 无 manifest / 坏 manifest 显式占位，不模糊匹配、不借用其他头像；
//       original_npc 与 npc / original_monster 同口径并复用 loadFaceManifest 缓存。
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolvePreview } from '../server/src/core/preview.js';
import { REVIEW_BASELINE } from '../web/src/lib/mediaCoverage.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PREVIEW_ORIGINAL_NPC_PORT || 5278);
const SOURCE_PROJECT = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const NPC_FACE_REL = 'assets/ui/npc_faces';
const MANIFEST_REL = `${NPC_FACE_REL}/export-manifest.json`;
const MISS = { kind: 'face', path: '', missing: true, reason: 'no_face' };

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
const isMiss = (pv) => pv && pv.kind === 'face' && pv.path === '' && pv.missing === true && pv.reason === 'no_face';
const isHit = (pv, rel) => pv && pv.kind === 'face' && pv.path === rel && pv.missing === false && pv.reason === '';

function readOriginalNpcs() {
  const raw = readJson(path.join(SOURCE_PROJECT, 'resources/data/original/npcs.json'));
  const npcs = raw.npcs || raw;
  return Array.isArray(npcs) ? npcs : Object.values(npcs);
}
function faceIndex(projectPath, dir = 'npc_faces') {
  const raw = readJson(path.join(projectPath, 'assets/ui', dir, 'export-manifest.json'));
  const idx = new Map();
  for (const f of Array.isArray(raw.frames) ? raw.frames : []) {
    if (f && f.index !== undefined && f.file) idx.set(Number(f.index), String(f.file));
  }
  return idx;
}
function countManifestReads(fn, manifestAbs) {
  const orig = fs.readFileSync;
  let reads = 0;
  fs.readFileSync = function (p, ...args) {
    if (path.resolve(String(p)) === manifestAbs) reads++;
    return orig.call(this, p, ...args);
  };
  try { return { result: fn(), reads }; }
  finally { fs.readFileSync = orig; }
}

function makeTempProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-preview-original-npc-'));
  const faceDir = path.join(dir, NPC_FACE_REL);
  fs.mkdirSync(faceDir, { recursive: true });
  const manifest = {
    schema: 1,
    frames: [
      { index: 1, file: 'frame_000001.png' },
      { index: 2, file: 'frame_000002.png' }, // 故意不建文件：manifest 命中但文件缺失
      { index: 56, file: 'frame_000056.png' },
    ],
  };
  fs.writeFileSync(path.join(faceDir, 'export-manifest.json'), JSON.stringify(manifest));
  fs.writeFileSync(path.join(faceDir, 'frame_000001.png'), Buffer.from('png-1'));
  fs.writeFileSync(path.join(faceDir, 'frame_000056.png'), Buffer.from('png-56'));
  return dir;
}

async function main() {
  // ══════════════════════════════════════════════════════════════════
  // A. 真实 170 个 R 层 NPC（只读核对，与 P 的 99/170 覆盖基线一致）
  // ══════════════════════════════════════════════════════════════════
  console.log('── A. 真实 170 NPC：99 命中 / 71 no_face（与 P 基线一致）──');
  const npcs = readOriginalNpcs();
  const realManifestAbs = path.join(SOURCE_PROJECT, MANIFEST_REL);
  const idx = faceIndex(SOURCE_PROJECT);
  ok('TC-40-01 真实 R 层 NPC 共 170 条', npcs.length === REVIEW_BASELINE.original_npc.total, String(npcs.length));

  let pvs;
  let manifestReads;
  ({ result: pvs, reads: manifestReads } = countManifestReads(
    () => npcs.map((n) => resolvePreview(SOURCE_PROJECT, 'original_npc', n)),
    realManifestAbs,
  ));

  const hits = pvs.filter((pv) => pv && !pv.missing);
  const misses = pvs.filter((pv) => pv && pv.missing);
  ok('TC-40-01 恰好 99 命中（与 P 覆盖基线一致）', hits.length === REVIEW_BASELINE.original_npc.hit, `${hits.length}/170`);
  ok('TC-40-01 恰好 71 缺图且全部 no_face', misses.length === 71 && misses.every(isMiss), `${misses.length}`);
  ok('TC-40-01 命中路径逐条等于 manifest 映射且文件真实存在', hits.every((pv, i) => {
    const n = npcs[pvs.indexOf(pv)];
    const file = idx.get(Number(n.image));
    return file && pv.path === `${NPC_FACE_REL}/${file}`
      && fs.existsSync(path.join(SOURCE_PROJECT, NPC_FACE_REL, file))
      && pv.kind === 'face' && pv.missing === false && pv.reason === '';
  }));
  ok('TC-40-01 缺图均为精确未命中，未借用其他头像', misses.every((pv) => pv.path === '' && pv.reason === 'no_face')
    && npcs.every((n, i) => {
      if (!pvs[i].missing) return true;
      const file = idx.get(Number(n.image));
      return !file || !fs.existsSync(path.join(SOURCE_PROJECT, NPC_FACE_REL, file));
    }));

  // 与 P 的独立复算（faceName + media npc_face 文件名集合）交叉一致
  const npcFaceFiles = new Set(fs.readdirSync(path.join(SOURCE_PROJECT, NPC_FACE_REL)).filter((f) => f.endsWith('.png')));
  const pBaselineHit = npcs.filter((n) => {
    const name = n.image === undefined || n.image === null || n.image === '' ? ''
      : 'frame_' + String(Math.trunc(Number(n.image))).padStart(6, '0') + '.png';
    return name && npcFaceFiles.has(name);
  }).length;
  ok('TC-40-01 与 P 的 faceName/media 独立复算同为 99/170', pBaselineHit === hits.length && pBaselineHit === 99, String(pBaselineHit));

  // 与 npc 规则同口径（同一 manifest，共用缓存）
  const sameAsNpc = npcs.every((n, i) => {
    const pvNpc = resolvePreview(SOURCE_PROJECT, 'npc', { npc_image: n.image });
    return pvNpc && pvNpc.path === pvs[i].path && pvNpc.missing === pvs[i].missing && pvNpc.reason === pvs[i].reason;
  });
  ok('TC-40-02 与 npc 规则逐条同口径', sameAsNpc);
  ok('TC-40-02 170 条解析只读一次 npc_faces manifest（缓存复用）', manifestReads === 1, `reads=${manifestReads}`);

  // ══════════════════════════════════════════════════════════════════
  // B. 临时项目边界：空 image / 未命中 / 文件缺失 / 无与坏 manifest / 不回退
  // ══════════════════════════════════════════════════════════════════
  console.log('── B. 临时项目边界与不回退 ──');
  const tmp = makeTempProject();
  try {
    ok('TC-40-03 命中 index=1', isHit(resolvePreview(tmp, 'original_npc', { image: 1 }), `${NPC_FACE_REL}/frame_000001.png`));
    ok('TC-40-03 命中数字字符串 image="56"', isHit(resolvePreview(tmp, 'original_npc', { image: '56' }), `${NPC_FACE_REL}/frame_000056.png`));
    for (const [label, d] of [
      ['image 缺失', {}],
      ['image 为空串', { image: '' }],
      ['image 为 null', { image: null }],
      ['image 为 undefined', { image: undefined }],
      ['image 为非数字', { image: 'abc' }],
      ['image 为负数', { image: -1 }],
      ['image 为 NaN', { image: NaN }],
      ['image 为 Infinity', { image: Infinity }],
      ['image 为对象', { image: {} }],
      ['data 为 null', null],
      ['data 为字符串', 'oops'],
    ]) {
      ok(`TC-40-03 ${label} → no_face`, isMiss(resolvePreview(tmp, 'original_npc', d)));
    }
    ok('TC-40-03 manifest 未命中 index=3 → no_face（不模糊匹配）',
      isMiss(resolvePreview(tmp, 'original_npc', { image: 3 })));
    ok('TC-40-03 manifest 命中但文件不存在 index=2 → no_face（不借其他头像）',
      isMiss(resolvePreview(tmp, 'original_npc', { image: 2 })));
    ok('TC-40-03 与 original_monster 同口径的 miss 对象',
      JSON.stringify(resolvePreview(tmp, 'original_npc', { image: 999 })) === JSON.stringify(MISS));
    ok('TC-40-03 与 npc 共用 manifest 命中同一路径',
      JSON.stringify(resolvePreview(tmp, 'original_npc', { image: 56 }))
        === JSON.stringify(resolvePreview(tmp, 'npc', { npc_image: 56 })));

    // 缓存：manifest mtime 不变时零重复读取；变化时失效重读
    const tmpManifestAbs = path.join(tmp, MANIFEST_REL);
    const cacheSpy = countManifestReads(() => {
      resolvePreview(tmp, 'original_npc', { image: 1 });
      resolvePreview(tmp, 'original_npc', { image: 56 });
      resolvePreview(tmp, 'original_npc', { image: 2 });
      resolvePreview(tmp, 'npc', { npc_image: 1 });
    }, tmpManifestAbs);
    ok('TC-40-04 同项目 original_npc + npc 连续调用仅读一次 manifest', cacheSpy.reads === 0,
      `reads=${cacheSpy.reads}（A/B 已预热缓存）`);
    const before = fs.statSync(tmpManifestAbs).mtimeMs;
    fs.utimesSync(tmpManifestAbs, new Date((before + 2000) / 1000), new Date((before + 2000) / 1000));
    const afterTouch = countManifestReads(
      () => resolvePreview(tmp, 'original_npc', { image: 1 }),
      tmpManifestAbs,
    );
    ok('TC-40-04 manifest mtime 变更后缓存失效并重读一次', afterTouch.reads === 1 && isHit(afterTouch.result, `${NPC_FACE_REL}/frame_000001.png`),
      `reads=${afterTouch.reads}`);

    // 无 manifest / 坏 manifest
    const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-preview-no-manifest-'));
    const badDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-preview-bad-manifest-'));
    try {
      ok('TC-40-03 无 export-manifest.json → no_face', isMiss(resolvePreview(emptyDir, 'original_npc', { image: 1 })));
      fs.mkdirSync(path.join(badDir, NPC_FACE_REL), { recursive: true });
      fs.writeFileSync(path.join(badDir, MANIFEST_REL), '{not-json');
      ok('TC-40-03 损坏 manifest → no_face', isMiss(resolvePreview(badDir, 'original_npc', { image: 1 })));
    } finally {
      fs.rmSync(emptyDir, { recursive: true, force: true });
      fs.rmSync(badDir, { recursive: true, force: true });
    }

    // ══════════════════════════════════════════════════════════════════
    // C. 预留端口 5278：mini http 验证给 C 的卡片 image 契约 {url, missing, reason}
    // ══════════════════════════════════════════════════════════════════
    console.log('── C. 端口 5278 卡片 image 契约 ──');
    // 与 domain.js previewImage 同口径：resolvePreview 的 path 转 media url
    const toCardImage = (pv) => (pv && !pv.missing && pv.path)
      ? { url: `/media/${pv.path}`, missing: false, reason: '' }
      : { url: '', missing: true, reason: (pv && pv.reason) || 'no_image' };
    const server = http.createServer((req, res) => {
      const u = new URL(req.url, `http://127.0.0.1:${PORT}`);
      const pv = resolvePreview(tmp, u.searchParams.get('category') || 'original_npc', { image: u.searchParams.get('image') ?? undefined });
      const body = { success: true, data: { image: toCardImage(pv) } };
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(body));
    });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(PORT, '127.0.0.1', resolve);
    });
    try {
      const get = async (q) => (await (await fetch(`${BASE(q)}`)).json()).data.image;
      const BASE = (q) => `http://127.0.0.1:${PORT}/api/preview?${q}`;
      const hitImg = await get('category=original_npc&image=1');
      const emptyImg = await get('category=original_npc');
      const missImg = await get('category=original_npc&image=2');
      ok('TC-40-05 命中卡片 {url, missing:false, reason:""}',
        hitImg.url === `/media/${NPC_FACE_REL}/frame_000001.png` && hitImg.missing === false && hitImg.reason === '');
      ok('TC-40-05 空 image 卡片 {url:"", missing:true, reason:"no_face"}',
        emptyImg.url === '' && emptyImg.missing === true && emptyImg.reason === 'no_face');
      ok('TC-40-05 文件缺失卡片 {url:"", missing:true, reason:"no_face"}',
        missImg.url === '' && missImg.missing === true && missImg.reason === 'no_face');
    } finally {
      await new Promise((r) => server.close(r));
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  // ══════════════════════════════════════════════════════════════════
  // D. 既有 preview.js 规则零回归（与 P 覆盖基线逐组一致）
  // ══════════════════════════════════════════════════════════════════
  console.log('── D. 既有规则零回归 ──');
  const vals = (f, key) => {
    const raw = readJson(path.join(SOURCE_PROJECT, f));
    const v = key ? raw[key] : raw;
    return Array.isArray(v) ? v : Object.values(v || {});
  };
  const groups = [
    ['original_item', 'resources/data/original/items.json', 'items'],
    ['item', 'resources/data/items/items.json', 'entries'],
    ['original_monster', 'resources/data/original/monsters.json', 'monsters'],
    ['npc', 'resources/data/npcs/npcs.json', 'entries'],
    ['skill', 'resources/data/skills/skills.json', 'entries'],
  ];
  for (const [category, file, key] of groups) {
    const rows = vals(file, key);
    const hits = rows.filter((d) => {
      const pv = resolvePreview(SOURCE_PROJECT, category, d);
      return pv && !pv.missing && pv.path;
    }).length;
    const b = REVIEW_BASELINE[category];
    ok(`TC-40-04 既有规则 ${category} = ${b.hit}/${b.total} 零回归`, hits === b.hit && rows.length === b.total,
      `${hits}/${rows.length}，期望 ${b.hit}/${b.total}`);
  }

  console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
  if (fail) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
