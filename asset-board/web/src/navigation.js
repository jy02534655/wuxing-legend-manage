// navigation.js — 导航菜单单一来源（App.vue 侧边栏共用此配置）
// 增删菜单项只改这里，避免多处独立清单不同步。
import { markRaw } from 'vue';
import { Odometer, Box, Warning, Picture, MapLocation, Promotion, Download, CircleCheck, Histogram, Setting, Files, Document, Coin, TrendCharts, FolderOpened, Monitor } from '@element-plus/icons-vue';

export const ALL_NAV_ITEMS = {
  overview:   { route: 'overview',   path: '/overview',          icon: markRaw(Odometer),   label: '总览' },
  items:      { route: 'items',      path: '/items',             icon: markRaw(Box),        label: '道具 / 装备' },
  originalItems: { route: 'original-items', path: '/original-items', icon: markRaw(Coin),   label: '原版装备' },
  monsters:  { route: 'monsters',   path: '/monsters',          icon: markRaw(Warning),    label: '怪物' },
  originalMonsters: { route: 'original-monsters', path: '/original-monsters', icon: markRaw(TrendCharts), label: '原版怪物' },
  media:     { route: 'media',      path: '/media',             icon: markRaw(Picture),    label: '素材' },
  maps:      { route: 'maps',       path: '/maps',              icon: markRaw(MapLocation), label: '地图 / 刷怪' },

  publish:    { route: 'publish',    path: '/system/publish',    icon: markRaw(Promotion),  label: '发布回写' },
  import:    { route: 'import',     path: '/system/import',     icon: markRaw(Download),   label: '导入与备份' },
  saves:     { route: 'saves',      path: '/system/saves',      icon: markRaw(FolderOpened), label: '存档管理' },
  gm:        { route: 'gm',         path: '/system/gm',         icon: markRaw(Monitor),    label: 'GM 调试' },
  validate:  { route: 'validate',   path: '/system/validate',   icon: markRaw(CircleCheck), label: '校验中心' },
  prob:      { route: 'prob',       path: '/system/prob',       icon: markRaw(Histogram),  label: '概率表' },
  configs:   { route: 'configs',    path: '/system/configs',    icon: markRaw(Setting),    label: '配置项' },
  categories:{ route: 'categories', path: '/system/categories', icon: markRaw(Files),      label: '分类与字段' },
  logs:      { route: 'logs',       path: '/system/logs',       icon: markRaw(Document),   label: '变更日志' },
};

// 一级导航展示顺序（业务对象 → 系统）
export const NAV_ORDER = [
  'overview', 'items', 'originalItems', 'monsters', 'originalMonsters', 'media', 'maps',
  'publish', 'import', 'saves', 'gm', 'validate', 'prob', 'configs', 'categories', 'logs',
];

// 已有独立一级菜单的分类，不重复出现在「其他分类」动态区
export const DEDICATED = new Set(['item', 'original_item', 'monster', 'original_monster', 'original_drop', 'map', 'spawn']);
