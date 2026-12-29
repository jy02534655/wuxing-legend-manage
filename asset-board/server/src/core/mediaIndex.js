// mediaIndex.js — 素材索引（§6.8）：扫描 assets/ 下的序列帧 / 瓦片包 / 头像，写入 media 表
// 只存索引与路径，不存二进制；预览时按 path 直接读项目文件。
import fs from 'node:fs';
import path from 'node:path';
import { nowIso, newId } from './db.js';

function firstPng(dir) {
  try {
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.png')).sort();
    return files.length ? path.join(dir, files[0]) : null;
  } catch { return null; }
}

function rel(projectPath, abs) {
  return path.relative(projectPath, abs).replace(/\\/g, '/');
}

export function indexMedia(project, db) {
  const root = path.join(project.path, 'assets');
  const stats = { inserted: 0, updated: 0, total: 0 };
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

  // 6) 道具图标 assets/ui/icons/item/<item_id>.png
  const iconDir = path.join(root, 'ui', 'icons', 'item');
  if (fs.existsSync(iconDir)) {
    for (const f of fs.readdirSync(iconDir).filter((x) => x.endsWith('.png'))) {
      rows.push({ kind: 'icon', path: rel(project.path, path.join(iconDir, f)), meta: { group: 'item_icon', name: f.replace(/\.png$/, '') } });
    }
  }

  const existing = new Map(db.prepare('SELECT id, path FROM media WHERE project_id = ?').all(project.id).map((r) => [r.path, r.id]));
  for (const r of rows) {
    const id = existing.get(r.path);
    if (!id) {
      db.prepare(`INSERT INTO media (id,project_id,asset_id,kind,path,size,sha256,meta,created_at) VALUES (?,?,?,?,?,?,?,?,?)`)
        .run(newId('med_'), project.id, null, r.kind, r.path, 0, '', JSON.stringify(r.meta), nowIso());
      stats.inserted++;
    } else {
      db.prepare(`UPDATE media SET kind=?, meta=? WHERE id=?`).run(r.kind, JSON.stringify(r.meta), id);
      stats.updated++;
    }
  }
  stats.total = rows.length;
  return stats;
}
