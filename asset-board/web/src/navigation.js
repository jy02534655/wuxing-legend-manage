// navigation.js — 导航菜单单一来源（App.vue 侧边栏共用此配置）
// 信息架构（AB-PLAN-18 §4.5）：
//   固定一级 9 项：总览 / 道具 / 怪物 / 套装 / 地图 / 任务 / NPC / 商店 / 素材
//   系统分组（折叠，/system/* 不变）：发布回写 / 导入与备份 / 存档管理 / GM 调试 / 校验中心 / 概率表 / 配置项 / 分类与字段 / 变更日志
//   更多分类（折叠，动态区，来自 /api/categories；成就 8 表合并为一个「成就」入口）
// 不再出现「原版装备 / 原版怪物」一级菜单（底层分类 original_item / original_monster 保留，仅不在导航暴露）。
import { markRaw } from 'vue';
import {
  Odometer, Box, Warning, Picture, MapLocation, Promotion, Download, CircleCheck, Histogram,
  Setting, Files, Document, Monitor, FolderOpened, Shop, Trophy, Collection, Lightning, Coin,
  Compass, Film, Connection,
} from '@element-plus/icons-vue';

export const ALL_NAV_ITEMS = {
  // ── 固定一级 ──
  overview: { route: 'overview', path: '/overview', icon: markRaw(Odometer), label: '总览' },
  items: { route: 'items', path: '/items', icon: markRaw(Box), label: '道具' },
  monsters: { route: 'monsters', path: '/monsters', icon: markRaw(Warning), label: '怪物' },
  sets: { route: 'sets', path: '/sets', icon: markRaw(Trophy), label: '套装' },
  maps: { route: 'maps', path: '/maps', icon: markRaw(MapLocation), label: '地图' },
  quests: { route: 'quests', path: '/quests', icon: markRaw(Collection), label: '任务' },
  npcs: { route: 'npcs', path: '/npcs', icon: markRaw(Compass), label: 'NPC' },
  shops: { route: 'shops', path: '/catalog/shop', icon: markRaw(Shop), label: '商店' },
  media: { route: 'media', path: '/media', icon: markRaw(Picture), label: '素材' },

  // ── 系统分组 ──
  publish: { route: 'publish', path: '/system/publish', icon: markRaw(Promotion), label: '发布回写' },
  import: { route: 'import', path: '/system/import', icon: markRaw(Download), label: '导入与备份' },
  saves: { route: 'saves', path: '/system/saves', icon: markRaw(FolderOpened), label: '存档管理' },
  gm: { route: 'gm', path: '/system/gm', icon: markRaw(Monitor), label: 'GM 调试' },
  validate: { route: 'validate', path: '/system/validate', icon: markRaw(CircleCheck), label: '校验中心' },
  prob: { route: 'prob', path: '/system/prob', icon: markRaw(Histogram), label: '概率表' },
  configs: { route: 'configs', path: '/system/configs', icon: markRaw(Setting), label: '配置项' },
  categories: { route: 'categories', path: '/system/categories', icon: markRaw(Files), label: '分类与字段' },
  logs: { route: 'logs', path: '/system/logs', icon: markRaw(Document), label: '变更日志' },
};

// 兼容旧引用：一级导航展示顺序（保留导出名，内容为新结构）
export const NAV_ORDER = Object.keys(ALL_NAV_ITEMS);

// 分组结构（固定一级 / 系统 / 更多）
export const NAV_GROUPS = {
  fixed: ['overview', 'items', 'monsters', 'sets', 'maps', 'quests', 'npcs', 'shops', 'media'],
  system: ['publish', 'import', 'saves', 'gm', 'validate', 'prob', 'configs', 'categories', 'logs'],
  more: [],
};
export const GROUP_LABELS = { fixed: '', system: '系统', more: '更多分类' };

// 动态分类的图标池（按 key 稳定取图标，避免每次渲染变化）
export const MORE_ICONS = {
  skill: markRaw(Lightning),
  achievement: markRaw(Trophy),
  treasure: markRaw(Coin),
  divination: markRaw(Compass),
  spawn: markRaw(Warning),
  codex: markRaw(Collection),
  codex_group: markRaw(Collection),
  dungeon: markRaw(Monitor),
  teleport_profile: markRaw(Connection),
  default: markRaw(Film),
};

// 成就相关分类：8 张辅助表 + 主表合并为一个「成就」入口（内部页签）
export const ACHIEVEMENT_CATEGORIES = [
  'achievement', 'achievement_category', 'achievement_series', 'achievement_map_set',
  'achievement_title', 'achievement_reward_pack', 'achievement_milestone',
  'achievement_cosmetic', 'achievement_shop',
];
export const ACHIEVEMENT_HELPER_KEYS = ACHIEVEMENT_CATEGORIES.slice(1);

// 已有独立入口（固定一级 / 系统 / 合并入口）的分类，不重复出现在「更多分类」动态区
export const DEDICATED = new Set([
  'item', 'original_item', 'monster', 'original_monster', 'original_drop',
  'equip_set', 'map', 'quest', 'npc', 'shop', 'card',
  ...ACHIEVEMENT_CATEGORIES,
]);

// 把 /api/categories 列表转换为「更多分类」展示项（成就合并为一个入口）
export function buildMoreCategories(cats) {
  const list = Array.isArray(cats) ? cats : [];
  const byKey = new Map(list.map((c) => [c.key, c]));
  const out = [];
  for (const c of list) {
    if (!c || !c.key) continue;
    if (c.key === 'achievement') {
      // 成就合并入口：优先放在主表位置，计数为全部成就相关分类之和
      const achList = ACHIEVEMENT_CATEGORIES.map((k) => byKey.get(k)).filter(Boolean);
      if (achList.length) {
        out.push({
          key: 'achievement',
          name: '成就',
          asset_count: achList.reduce((n, x) => n + (Number(x.asset_count) || 0), 0),
          mergedKeys: achList.map((x) => x.key),
        });
      }
      continue;
    }
    if (ACHIEVEMENT_HELPER_KEYS.includes(c.key)) continue;
    if (DEDICATED.has(c.key)) continue;
    out.push({ key: c.key, name: c.name || c.key, asset_count: Number(c.asset_count) || 0, mergedKeys: [] });
  }
  return out;
}
