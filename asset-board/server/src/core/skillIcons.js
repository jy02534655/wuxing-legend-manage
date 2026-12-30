// skillIcons.js — 技能图标 slug 解析（与游戏侧 scripts/core/g_skill_icon_map.gd 对齐）
// 新技能图标：assets/ui/icons/skill_2x/<slug>.png（ART-004 F3，72×72，逻辑 36×36）。
// slug 来源：resources/data/skills/skills.json 的 original_name_en（驼峰 → snake_case）；
// 4 个没有英文名的技能走手写表；art_source/hd/skill_icons/batch_manifest.json 存在时以其为准。
import fs from 'node:fs';
import path from 'node:path';

export const SKILL_ICON_DIR = 'assets/ui/icons/skill_2x';

// 与 g_skill_icon_map.gd SKILL_ICON_SLUGS 的 4 个手写条目保持一致
export const SKILL_ICON_SLUG_OVERRIDES = {
  普攻: 'basic_attack',
  狂怒: 'fury',
  破甲击: 'armor_break',
  突刺: 'thrust',
};

export function snakeCase(name) {
  return String(name || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase();
}

// 单条技能数据 → slug；未登记 / 无英文名返回空串（调用方显式判缺图）
export function skillSlugFor(data) {
  const d = data && typeof data === 'object' ? data : {};
  const id = String(d.skill_id || d.display_name || d.name || '');
  if (SKILL_ICON_SLUG_OVERRIDES[id]) return SKILL_ICON_SLUG_OVERRIDES[id];
  return snakeCase(d.original_name_en);
}

// skill_id → slug：skills.json 推导打底，batch_manifest 覆盖/补全；缺文件时返回空映射
export function loadSkillSlugMap(projectPath) {
  const map = new Map();
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(projectPath, 'resources/data/skills/skills.json'), 'utf8').replace(/^\uFEFF/, ''));
    const entries = Array.isArray(raw) ? raw : (Array.isArray(raw.entries) ? raw.entries : []);
    for (const e of entries) {
      const slug = skillSlugFor(e);
      if (e && e.skill_id && slug) map.set(String(e.skill_id), slug);
    }
  } catch { /* 无技能表时继续尝试 manifest */ }
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(projectPath, 'art_source/hd/skill_icons/batch_manifest.json'), 'utf8').replace(/^\uFEFF/, ''));
    for (const a of Array.isArray(raw.assets) ? raw.assets : []) {
      if (a && a.skill_id && a.slug) map.set(String(a.skill_id), String(a.slug));
    }
  } catch { /* manifest 缺失时保留 skills.json 推导结果 */ }
  return map;
}

export default { skillSlugFor, loadSkillSlugMap, snakeCase, SKILL_ICON_SLUG_OVERRIDES, SKILL_ICON_DIR };
