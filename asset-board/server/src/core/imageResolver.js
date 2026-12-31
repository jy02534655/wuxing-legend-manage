// core/imageResolver.js — 图片解析链（P1-5）：图鉴 → 八面图正面帧 → 占位
// 怪物：① 图鉴 assets/ui/codex/monster/<kind>.png → ② 八面图正面帧 → ③ 占位（不查 monster_faces）
// NPC：① 图鉴 assets/ui/codex/npc/<kind>.png → ② 八面图 assets/npc/<image_id>/strips*/idle/... → ③ 占位（不查 npc_faces）
import fs from 'node:fs';
import path from 'node:path';
import { previewExistsCached } from './domain.js';

// ─── 目录扫描缓存 ───
const dirCache = new Map(); // absDir -> { mtimeMs, names: Set<string> }

function listDirCached(absDir) {
  const now = Date.now();
  const hit = dirCache.get(absDir);
  if (hit) {
    try {
      const st = fs.statSync(absDir);
      if (st.mtimeMs === hit.mtimeMs && st.size === hit.size) return hit.names;
    } catch { return null; }
  }
  let names;
  try { names = fs.readdirSync(absDir); } catch { return null; }
  const st = fs.statSync(absDir);
  dirCache.set(absDir, { mtimeMs: st.mtimeMs, size: st.size, names: new Set(names) });
  return dirCache.get(absDir).names;
}

function existsRel(projectPath, rel) {
  return previewExistsCached(projectPath, rel);
}

// ─── 图鉴扫描 ───
// codex/monster/<kind>.png 或 <kind>@2x.png（优先 @2x）
const codexMonsterCache = new Map(); // projectPath -> Map
function scanCodexMonster(projectPath) {
  if (codexMonsterCache.has(projectPath)) return codexMonsterCache.get(projectPath);
  const dir = path.join(projectPath, 'assets/ui/codex/monster');
  const names = listDirCached(dir);
  const map = new Map();
  if (names) {
    for (const n of names) {
      if (!n.endsWith('.png')) continue;
      let kind = n;
      if (kind.endsWith('@2x.png')) kind = kind.slice(0, -8) + '.png'; // wolf@2x.png → wolf.png
      else if (kind.endsWith('.png')) kind = kind.slice(0, -4);
      // 优先记录 @2x
      if (n.endsWith('@2x.png') || !map.has(kind)) map.set(kind, `assets/ui/codex/monster/${n}`);
    }
  }
  codexMonsterCache.set(projectPath, map);
  return map;
}

// codex/npc/<kind>.png
const codexNpcCache = new Map(); // projectPath -> Map
function scanCodexNpc(projectPath) {
  if (codexNpcCache.has(projectPath)) return codexNpcCache.get(projectPath);
  const dir = path.join(projectPath, 'assets/ui/codex/npc');
  const names = listDirCached(dir);
  const map = new Map();
  if (names) {
    for (const n of names) {
      if (!n.endsWith('.png')) continue;
      const kind = n.slice(0, -4);
      map.set(kind, `assets/ui/codex/npc/${n}`);
    }
  }
  codexNpcCache.set(projectPath, map);
  return map;
}

// ─── 八面图扫描 ───
// assets/{enemy,boss,summon}/<kind>/strips*/idle/<action>_d0N.png（正面帧 d00 或 d0N）
const eightFaceCache = new Map(); // projectPath -> Map
function scanEightFace(projectPath, subdirs) {
  const cacheKey = projectPath + '|' + subdirs.join(',');
  if (eightFaceCache.has(cacheKey)) return eightFaceCache.get(cacheKey);
  const map = new Map();
  for (const sub of subdirs) {
    const base = path.join(projectPath, 'assets', sub);
    const names = listDirCached(base);
    if (!names) continue;
    for (const kind of names) {
      const kindDir = path.join(base, kind);
      try {
        if (!fs.statSync(kindDir).isDirectory()) continue;
        const stripDirs = fs.readdirSync(kindDir).filter((d) => d.startsWith('strips'));
        for (const sd of stripDirs) {
          const idleDir = path.join(kindDir, sd, 'idle');
          if (!fs.existsSync(idleDir)) continue;
          const frames = fs.readdirSync(idleDir).filter((f) => /^idle_d0\d\.png$/.test(f));
          if (frames.length) {
            const rel = `assets/${sub}/${kind}/${sd}/idle/${frames[0]}`;
            if (!map.has(kind)) map.set(kind, rel);
          }
        }
      } catch { /* skip */ }
    }
  }
  eightFaceCache.set(cacheKey, map);
  return map;
}

// ─── kind → original_monster_id 映射 ───
// 从 g_original_monster_table.gd 的 KIND_ORIGINAL_IDS 提取（若文件不存在则空 Map）
let kindToOrigIdCache = null;
function buildKindToOrigId(projectPath) {
  if (kindToOrigIdCache) return kindToOrigIdCache;
  const map = new Map(); // kind → original_monster_id (number)
  const gdPath = path.join(projectPath, 'scripts/core/g_original_monster_table.gd');
  try {
    const raw = fs.readFileSync(gdPath, 'utf8');
    // 解析 KIND_ORIGINAL_IDS = { "wolf": 1, "guard": 2, ... }
    const m = raw.match(/KIND_ORIGINAL_IDS\s*=\s*\{([^}]+)\}/s);
    if (m) {
      const body = m[1];
      const pairs = body.matchAll(/["']([^"']+)["']\s*:\s*(\d+)/g);
      for (const p of pairs) map.set(p[1], Number(p[2]));
    }
  } catch { /* file not found */ }
  kindToOrigIdCache = map;
  return map;
}

// 反向映射：original_monster_id → kind
function buildOrigIdToKind(projectPath) {
  const fwd = buildKindToOrigId(projectPath);
  const map = new Map();
  for (const [kind, id] of fwd) map.set(String(id), kind);
  return map;
}

// ─── 解析函数 ───

/**
 * 怪物图片解析：图鉴 → 八面图正面帧 → 占位
 * @param {string} projectPath
 * @param {object} data 怪物数据
 * @param {string} biz_key 怪物 biz_key（original_monster_id）
 * @returns {{kind,path,missing,reason,source}}
 */
export function resolveMonsterImage(projectPath, data, bizKey) {
  const d = data || {};
  // 1. 尝试从 biz_key 反查 kind
  const origIdToKind = buildOrigIdToKind(projectPath);
  let kind = origIdToKind.get(String(bizKey));
  // 2. 如果没有映射，尝试 data.kind 或 data.monster_id
  if (!kind) kind = d.kind || '';
  if (!kind) {
    const mid = String(d.monster_id || '');
    kind = mid.replace(/^mob_/, '').replace(/_\d+$/, '');
  }

  const codexMap = scanCodexMonster(projectPath);
  // 3. 图鉴：assets/ui/codex/monster/<kind>.png
  if (kind && codexMap.has(kind + '.png')) {
    const rel = codexMap.get(kind + '.png');
    if (existsRel(projectPath, rel)) return { kind: 'codex', path: rel, missing: false, reason: '', source: 'codex' };
  }
  if (kind && codexMap.has(kind)) {
    const rel = codexMap.get(kind);
    if (existsRel(projectPath, rel)) return { kind: 'codex', path: rel, missing: false, reason: '', source: 'codex' };
  }

  // 4. 八面图正面帧
  const eightFaceMap = scanEightFace(projectPath, ['enemy', 'boss', 'summon']);
  if (kind && eightFaceMap.has(kind)) {
    const rel = eightFaceMap.get(kind);
    if (existsRel(projectPath, rel)) return { kind: 'eightface', path: rel, missing: false, reason: '', source: 'eightface' };
  }

  // 5. 占位
  return { kind: 'placeholder', path: '', missing: true, reason: 'no_image', source: 'placeholder' };
}

/**
 * NPC 图片解析：图鉴 → 八面图 → 占位
 * @param {string} projectPath
 * @param {object} data NPC 数据
 * @returns {{kind,path,missing,reason,source}}
 */
export function resolveNpcImage(projectPath, data) {
  const d = data || {};
  const codexMap = scanCodexNpc(projectPath);

  // 1. 图鉴：codex/npc/<kind>.png
  const npcKind = String(d.kind || d.npc_id || d.display_name || '');
  if (npcKind && codexMap.has(npcKind + '.png')) {
    const rel = codexMap.get(npcKind + '.png');
    if (existsRel(projectPath, rel)) return { kind: 'codex', path: rel, missing: false, reason: '', source: 'codex' };
  }

  // 2. 八面图：assets/npc/<image_id>/strips*/idle/...
  const imageId = d.image;
  if (imageId !== undefined && imageId !== null && imageId !== '') {
    const idStr = String(imageId);
    const base = path.join(projectPath, 'assets/npc', idStr);
    const names = listDirCached(base);
    if (names) {
      for (const sd of names) {
        if (!sd.startsWith('strips')) continue;
        const idleDir = path.join(base, sd, 'idle');
        if (!fs.existsSync(idleDir)) continue;
        const frames = fs.readdirSync(idleDir).filter((f) => /^idle_d0\d\.png$/.test(f));
        if (frames.length) {
          const rel = `assets/npc/${idStr}/${sd}/idle/${frames[0]}`;
          if (existsRel(projectPath, rel)) return { kind: 'eightface', path: rel, missing: false, reason: '', source: 'eightface' };
        }
      }
    }
  }

  // 3. 占位
  return { kind: 'placeholder', path: '', missing: true, reason: 'no_image', source: 'placeholder' };
}

/**
 * 构建 manifest（供素材页与校验中心使用）
 * @param {string} projectPath
 * @returns {{codex_monster:Map, eightface_monster:Map, codex_npc:Map, kind_to_orig_id:Map, orig_id_to_kind:Map}}
 */
export function buildImageManifest(projectPath) {
  return {
    codex_monster: scanCodexMonster(projectPath),
    eightface_monster: scanEightFace(projectPath, ['enemy', 'boss', 'summon']),
    codex_npc: scanCodexNpc(projectPath),
    kind_to_orig_id: buildKindToOrigId(projectPath),
    orig_id_to_kind: buildOrigIdToKind(projectPath),
  };
}

export default { resolveMonsterImage, resolveNpcImage, buildImageManifest };
