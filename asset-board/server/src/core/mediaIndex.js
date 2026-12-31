// mediaIndex.js — 素材索引（§6.8）：扫描 assets/ 下的序列帧 / 瓦片包 / 头像，写入 media 表
// 只存索引与路径，不存二进制；预览时按 path 直接读项目文件。
//
// 索引字段必须真实可用（AB-012）：size / sha256 来自文件本身，asset_id 指向引用该素材的资产；
// 重新索引时清理已经消失的素材，避免索引只增不减。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { nowIso, newId } from './db.js';
import { monsterKind } from './relations.js';
import { loadSkillSlugMap } from './skillIcons.js';

function firstPng(dir) {
  try {
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.png')).sort();
    return files.length ? path.join(dir, files[0]) : null;
  } catch { return null; }
}

function rel(projectPath, abs) {
  return path.relative(projectPath, abs).replace(/\\/g, '/');
}

// 二进制素材按原始字节算哈希（不能按 utf8 读，否则会因非法字节被替换成同一串）
function sha256File(abs) {
  try {
    return crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex');
  } catch { return ''; }
}

// 收集资产数据里所有 res:// 引用（相对项目根）
function collectResPaths(value, out) {
  if (typeof value === 'string') {
    if (value.startsWith('res://')) out.push(value.slice('res://'.length));
    return out;
  }
  if (Array.isArray(value)) {
    for (const v of value) collectResPaths(v, out);
    return out;
  }
  if (value && typeof value === 'object') {
    for (const v of Object.values(value)) collectResPaths(v, out);
  }
  return out;
}

// 素材 → 资产的绑定索引：res:// 引用优先，其次按命名规则推断（图标名=道具号、头像名=NPC/怪物 kind）
function buildAssetIndex(db, projectId) {
  const rows = db.prepare('SELECT id, category, biz_key, data FROM asset WHERE project_id = ?').all(projectId);
  const byBiz = new Map();
  const byKind = new Map();
  const byPath = new Map();
  for (const r of rows) {
    byBiz.set(r.category + '|' + r.biz_key, r.id);
    if (r.category === 'monster' && !byKind.has(monsterKind(r.biz_key))) byKind.set(monsterKind(r.biz_key), r.id);
    let d = {};
    try { d = JSON.parse(r.data || '{}'); } catch { d = {}; }
    for (const p of collectResPaths(d, [])) if (!byPath.has(p)) byPath.set(p, r.id);
  }
  return { byBiz, byKind, byPath };
}

function resolveAssetId(row, meta, idx) {
  if (idx.byPath.has(row.path)) return idx.byPath.get(row.path);
  if (row.kind === 'icon' && meta.group === 'skill_icon') return meta.skill_id ? idx.byBiz.get('skill|' + meta.skill_id) || null : null;
  if (row.kind === 'icon') return idx.byBiz.get('item|' + meta.name) || null;
  if (row.kind === 'portrait' && meta.group === 'npc_face') return idx.byBiz.get('npc|' + meta.name) || null;
  if (row.kind === 'portrait' && meta.group === 'monster_face') return idx.byKind.get(meta.name) || idx.byBiz.get('monster|' + meta.name) || null;
  if (row.kind === 'sprite_strip' && meta.group === 'npc') return idx.byBiz.get('npc|' + meta.name) || null;
  if (row.kind === 'sprite_strip' && meta.group === 'enemy') return idx.byKind.get(meta.name) || idx.byBiz.get('monster|' + meta.name) || null;
  return null;
}

export function indexMedia(project, db) {
  const root = path.join(project.path, 'assets');
  const stats = { inserted: 0, updated: 0, removed: 0, total: 0, linked: 0 };
  if (!fs.existsSync(root)) return stats;
  const rows = [];

  // 1) 怪物序列帧 assets/enemy/<name>/strips/<action>/*.png
  const enemyDir = path.join(root, 'enemy');
  if (fs.existsSync(enemyDir)) {
    for (const name of fs.readdirSync(enemyDir)) {
      const dir = path.join(enemyDir, name);
      if (!fs.statSync(dir).isDirectory()) continue;
      const strips = path.join(dir, 'strips');
      if (!fs.existsSync(strips)) continue;
      const actions = fs.readdirSync(strips).filter((a) => fs.statSync(path.join(strips, a)).isDirectory());
      if (!actions.length) continue;
      const idle = actions.includes('idle') ? 'idle' : actions[0];
      const frame = firstPng(path.join(strips, idle));
      if (!frame) continue;
      rows.push({ kind: 'sprite_strip', path: rel(project.path, frame), meta: { group: 'enemy', name, actions, dir: rel(project.path, dir), default_action: idle } });
    }
  }

  // 2) NPC 序列帧 assets/npc/<id>/strips/idle/*.png
  const npcDir = path.join(root, 'npc');
  if (fs.existsSync(npcDir)) {
    for (const id of fs.readdirSync(npcDir)) {
      const dir = path.join(npcDir, id);
      if (!fs.statSync(dir).isDirectory()) continue;
      const frame = firstPng(path.join(dir, 'strips', 'idle')) || firstPng(path.join(dir, 'strips'));
      if (!frame) continue;
      rows.push({ kind: 'sprite_strip', path: rel(project.path, frame), meta: { group: 'npc', name: id, dir: rel(project.path, dir) } });
    }
  }

  // 3) 玩家 assets/player/<class>/layers/body/strips*/... 取第一张
  const playerDir = path.join(root, 'player');
  if (fs.existsSync(playerDir)) {
    for (const cls of fs.readdirSync(playerDir)) {
      const dir = path.join(playerDir, cls);
      if (!fs.statSync(dir).isDirectory()) continue;
      const body = path.join(dir, 'layers', 'body');
      let frame = null;
      if (fs.existsSync(body)) {
        const subs = fs.readdirSync(body).filter((s) => fs.statSync(path.join(body, s)).isDirectory());
        for (const s of subs) { frame = firstPng(path.join(body, s)); if (frame) break; }
      }
      if (!frame) continue;
      rows.push({ kind: 'sprite_strip', path: rel(project.path, frame), meta: { group: 'player', name: cls, dir: rel(project.path, dir) } });
    }
  }

  // 4) 地图瓦片包 assets/maps/<pack>/atlases/*.png
  const mapDir = path.join(root, 'maps');
  if (fs.existsSync(mapDir)) {
    for (const pack of fs.readdirSync(mapDir)) {
      const dir = path.join(mapDir, pack);
      if (!fs.statSync(dir).isDirectory()) continue;
      const frame = firstPng(path.join(dir, 'atlases'));
      if (!frame) continue;
      rows.push({ kind: 'tileset', path: rel(project.path, frame), meta: { group: 'map', name: pack, dir: rel(project.path, dir) } });
    }
  }

  // 5) 头像 assets/ui/monster_faces、npc_faces
  for (const [group, dir] of [['monster_face', path.join(root, 'ui', 'monster_faces')], ['npc_face', path.join(root, 'ui', 'npc_faces')]]) {
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.png'))) {
      rows.push({ kind: 'portrait', path: rel(project.path, path.join(dir, f)), meta: { group, name: f.replace(/\.png$/, '') } });
    }
  }

  // 5b) P1-5：图鉴 assets/ui/codex/monster/、codex/npc/
  const codexMonsterDir = path.join(root, 'ui', 'codex', 'monster');
  if (fs.existsSync(codexMonsterDir)) {
    for (const f of fs.readdirSync(codexMonsterDir).filter((x) => x.endsWith('.png'))) {
      rows.push({ kind: 'codex', path: rel(project.path, path.join(codexMonsterDir, f)), meta: { group: 'codex_monster', name: f.replace(/\.png$/, '').replace(/@2x$/, '') } });
    }
  }
  const codexNpcDir = path.join(root, 'ui', 'codex', 'npc');
  if (fs.existsSync(codexNpcDir)) {
    for (const f of fs.readdirSync(codexNpcDir).filter((x) => x.endsWith('.png'))) {
      rows.push({ kind: 'codex', path: rel(project.path, path.join(codexNpcDir, f)), meta: { group: 'codex_npc', name: f.replace(/\.png$/, '') } });
    }
  }

  // 6) 道具图标 assets/ui/icons/item/<item_id>.png
  //    排除历史残留的 micon_<帧号>.png（旧版技能图标，与 assets/ui/icons/magic/ 逐字节重复，不属于道具）
  const iconDir = path.join(root, 'ui', 'icons', 'item');
  if (fs.existsSync(iconDir)) {
    for (const f of fs.readdirSync(iconDir).filter((x) => x.endsWith('.png'))) {
      if (/^micon_\d+\.png$/i.test(f)) continue;
      rows.push({ kind: 'icon', path: rel(project.path, path.join(iconDir, f)), meta: { group: 'item_icon', name: f.replace(/\.png$/, '') } });
    }
  }

  // 7) 技能图标 assets/ui/icons/skill_2x/<slug>.png（ART-004 F3 重绘，109 张）
  //    meta.skill_id 由 skills.json / batch_manifest 的 skill_id → slug 映射反查，用于绑定 skill 资产
  const skillIconDir = path.join(root, 'ui', 'icons', 'skill_2x');
  if (fs.existsSync(skillIconDir)) {
    const slugToSkill = new Map();
    for (const [skillId, slug] of loadSkillSlugMap(project.path)) if (!slugToSkill.has(slug)) slugToSkill.set(slug, skillId);
    for (const f of fs.readdirSync(skillIconDir).filter((x) => x.endsWith('.png'))) {
      const slug = f.replace(/\.png$/, '');
      const meta = { group: 'skill_icon', name: slug };
      const skillId = slugToSkill.get(slug);
      if (skillId) meta.skill_id = skillId;
      rows.push({ kind: 'icon', path: rel(project.path, path.join(skillIconDir, f)), meta });
    }
  }

  const idx = buildAssetIndex(db, project.id);
  const existing = new Map(db.prepare('SELECT id, path FROM media WHERE project_id = ?').all(project.id).map((r) => [r.path, r.id]));
  for (const r of rows) {
    const abs = path.join(project.path, r.path);
    let size = 0;
    let sha = '';
    try { size = fs.statSync(abs).size; } catch { /* noop */ }
    sha = sha256File(abs);
    const assetId = resolveAssetId(r, r.meta || {}, idx);
    if (assetId) stats.linked++;
    const id = existing.get(r.path);
    if (!id) {
      db.prepare(`INSERT INTO media (id,project_id,asset_id,kind,path,size,sha256,meta,created_at) VALUES (?,?,?,?,?,?,?,?,?)`)
        .run(newId('med_'), project.id, assetId, r.kind, r.path, size, sha, JSON.stringify(r.meta), nowIso());
      stats.inserted++;
    } else {
      db.prepare(`UPDATE media SET asset_id=?, kind=?, size=?, sha256=?, meta=? WHERE id=?`)
        .run(assetId, r.kind, size, sha, JSON.stringify(r.meta), id);
      stats.updated++;
    }
  }

  // 重新索引时清理已经消失的素材（文件不在了或不再被索引扫描到）
  const keep = new Set(rows.map((r) => r.path));
  for (const old of db.prepare('SELECT id, path FROM media WHERE project_id = ?').all(project.id)) {
    if (keep.has(old.path)) continue;
    db.prepare('DELETE FROM media WHERE id = ?').run(old.id);
    stats.removed++;
  }
  stats.total = rows.length;
  return stats;
}
