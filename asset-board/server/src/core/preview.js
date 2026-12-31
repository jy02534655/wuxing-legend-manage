// preview.js — 预览解析（A-4）：道具图标 / 原版装备 item_store / 技能图标 / 怪物与 NPC 头像 / 地图图集
// 统一返回 { kind, path, url?, missing, reason } | null
//   missing=true 时 path='' 且 reason ∈ no_icon | no_face | no_atlas | no_image
// 缺图一律显式标记，不允许回退到别的图冒充。
import fs from 'node:fs';
import path from 'node:path';
import { skillSlugFor, SKILL_ICON_DIR } from './skillIcons.js';
import { previewExistsCached } from './domain.js'; // AB-PLAN-73 / AB-055：预览存在性探测缓存（按目录索引+mtime 校验）
import { resolveMonsterImage, resolveNpcImage } from './imageResolver.js';

const manifestCache = new Map(); // absPath -> { mtimeMs, index: Map<number,string> }

function loadFaceManifest(projectPath, dir) {
  const rel = `assets/ui/${dir}/export-manifest.json`;
  const abs = path.join(projectPath, rel);
  let stat;
  try { stat = fs.statSync(abs); } catch { return null; }
  const hit = manifestCache.get(abs);
  if (hit && hit.mtimeMs === stat.mtimeMs) return hit.index;
  try {
    const raw = JSON.parse(fs.readFileSync(abs, 'utf8').replace(/^\uFEFF/, ''));
    const index = new Map();
    for (const f of Array.isArray(raw.frames) ? raw.frames : []) {
      if (f && f.index !== undefined && f.file) index.set(Number(f.index), String(f.file));
    }
    manifestCache.set(abs, { mtimeMs: stat.mtimeMs, index });
    return index;
  } catch {
    return null;
  }
}

function hit(kind, rel) {
  return { kind, path: rel, missing: false, reason: '' };
}
function miss(kind, reason) {
  return { kind, path: '', missing: true, reason };
}

function existsRel(projectPath, rel) {
  return previewExistsCached(projectPath, rel);
}

export function resolvePreview(projectPath, category, data) {
  const d = data && typeof data === 'object' ? data : {};

  if (category === 'item') {
    const id = d.item_id;
    if (!id) return miss('icon', 'no_icon');
    const rel = `assets/ui/icons/item/${id}.png`;
    return existsRel(projectPath, rel) ? hit('icon', rel) : miss('icon', 'no_icon');
  }

  // A-4：原版装备图标 = item_store/store_<image>.png（image 为数字 Idx）
  if (category === 'original_item') {
    const img = d.image;
    if (img === undefined || img === null || img === '') return miss('icon', 'no_icon');
    const rel = `assets/ui/icons/item_store/store_${img}.png`;
    return existsRel(projectPath, rel) ? hit('icon', rel) : miss('icon', 'no_icon');
  }

  // ART-004 F3：技能图标 = skill_2x/<slug>.png（只认重绘新图标，缺图显式标记，不回退旧 micon）
  if (category === 'skill') {
    const slug = skillSlugFor(d);
    if (!slug) return miss('icon', 'no_icon');
    const rel = `${SKILL_ICON_DIR}/${slug}.png`;
    return existsRel(projectPath, rel) ? hit('icon', rel) : miss('icon', 'no_icon');
  }

  // P1-5：原版怪物图片 = 图鉴 → 八面图正面帧 → 占位（不查 monster_faces）
  if (category === 'original_monster') {
    const r = resolveMonsterImage(projectPath, d, data ? data.biz_key : undefined);
    if (r.missing) return miss('codex', r.reason);
    return { ...hit('codex', r.path), source: r.source };
  }

  // P1-5：R 层原版 NPC 图片 = 图鉴 → 八面图 → 占位（不查 npc_faces）
  if (category === 'original_npc') {
    const r = resolveNpcImage(projectPath, d);
    if (r.missing) return miss('codex', r.reason);
    return { ...hit('codex', r.path), source: r.source };
  }

  // P1-5：NPC 图片 = 图鉴 → 八面图 → 占位（不查 npc_faces）
  if (category === 'npc') {
    const r = resolveNpcImage(projectPath, d);
    if (r.missing) return miss('codex', r.reason);
    return { ...hit('codex', r.path), source: r.source };
  }

  // 现有口径：Demo 怪物序列帧首帧
  if (category === 'monster') {
    const id = String(d.monster_id || '');
    const guess = id.replace(/^mob_/, '').replace(/_\d+$/, '');
    for (const name of [guess, id]) {
      const rel = `assets/enemy/${name}/strips/idle/idle_d00.png`;
      if (name && existsRel(projectPath, rel)) return { ...hit('sprite', rel), dir: `assets/enemy/${name}` };
    }
    return miss('sprite', 'no_image');
  }

  // 现有口径：地图用瓦片图集首图做缩略图
  if (category === 'map') {
    const pack = String(d.map_pack_id || '');
    if (!pack) return miss('map_atlas', 'no_atlas');
    const rel = `assets/maps/${pack}/atlases/00_000.png`;
    return existsRel(projectPath, rel) ? { ...hit('map_atlas', rel), dir: `assets/maps/${pack}` } : miss('map_atlas', 'no_atlas');
  }

  return null;
}

export default { resolvePreview };
