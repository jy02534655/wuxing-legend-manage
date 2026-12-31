import { createRouter, createWebHashHistory } from 'vue-router';
import Overview from './views/Overview.vue';
import ItemList from './views/ItemList.vue';
import MonsterList from './views/MonsterList.vue';
import MapList from './views/MapList.vue';
import SetList from './views/SetList.vue';
import CatalogList from './views/CatalogList.vue';
import CatalogDetail from './views/CatalogDetail.vue';
import QuestBoard from './views/QuestBoard.vue';
import NpcBoard from './views/NpcBoard.vue';
import Media from './views/Media.vue';
import Logs from './views/Logs.vue';
import Prob from './views/Prob.vue';
import Configs from './views/Configs.vue';
import Validate from './views/Validate.vue';
import ImportBackup from './views/ImportBackup.vue';
import Categories from './views/Categories.vue';
import Publish from './views/Publish.vue';
import Saves from './views/Saves.vue';
import Gm from './views/Gm.vue';
import PlayerBoard from './views/PlayerBoard.vue';
import SearchBoard from './views/SearchBoard.vue';
import OriginalMapBoard from './views/OriginalMapBoard.vue';
import OriginalNpcBoard from './views/OriginalNpcBoard.vue';
import ShopBoard from './views/ShopBoard.vue';
import DataTables from './views/DataTables.vue';
import {
  legacyItemRedirect, legacyItemDetailRedirect, legacyMonsterRedirect, legacyMonsterDetailRedirect,
  legacyMapDetailRedirect, legacyQuestChainRedirect, LEGACY_SHOPS_REDIRECT,
  LEGACY_CATALOG_QUEST_REDIRECT, LEGACY_CATALOG_NPC_REDIRECT,
} from './lib/routeMap.js';

// 信息架构（AB-PLAN-18 §4.5）：
// 固定一级 9 项 + 系统分组（/system/* 不变）+ 更多分类（/catalog/:category）。
// 旧地址（/original-items、/original-monsters、/quests/chain、/shops、/items/:id 等）统一重定向，
// 保留 id/参数；ItemDetail/MonsterDetail/MapDetail 文件保留但不直接被路由指向。
export default createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', redirect: '/overview' },
    { path: '/overview', component: Overview, meta: { title: '总览', menu: '/overview' } },

    // ── 固定一级：道具 / 怪物 / 套装 / 地图 / 任务 / NPC / 商店 / 素材 ──
    { path: '/items', component: ItemList, meta: { title: '道具', menu: '/items', kind: 'item' } },
    { path: '/items/:id', redirect: (to) => legacyItemDetailRedirect(to.params.id) },
    { path: '/monsters', component: MonsterList, meta: { title: '怪物', menu: '/monsters', kind: 'monster' } },
    { path: '/monsters/:id', redirect: (to) => legacyMonsterDetailRedirect(to.params.id) },
    { path: '/sets', component: SetList, meta: { title: '套装', menu: '/sets' } },
    { path: '/maps', component: MapList, meta: { title: '地图', menu: '/maps' } },
    { path: '/maps/:id', redirect: (to) => legacyMapDetailRedirect(to.params.id) },
    { path: '/quests', component: QuestBoard, meta: { title: '任务', menu: '/quests' } },
    { path: '/npcs', component: NpcBoard, meta: { title: 'NPC', menu: '/npcs' } },
    { path: '/media', component: Media, meta: { title: '素材', menu: '/media' } },
    { path: '/player', component: PlayerBoard, meta: { title: '角色模型', menu: '/player' } },
    { path: '/search', component: SearchBoard, meta: { title: '全局搜索', menu: '/search' } },
    { path: '/original-maps', component: OriginalMapBoard, meta: { title: '原版地图', menu: '/original-maps' } },
    { path: '/original-npcs', component: OriginalNpcBoard, meta: { title: '原版 NPC', menu: '/original-npcs' } },

    // ── 其余分类（商店 / 技能 / 成就 / 挖宝点 / 卜卦 / 刷怪密度 / 图鉴 / 副本 / 传送档案等）──
    { path: '/shops', component: ShopBoard, meta: { title: '商店', menu: '/shops' } },
    { path: '/catalog/quest', redirect: LEGACY_CATALOG_QUEST_REDIRECT },
    { path: '/catalog/npc', redirect: LEGACY_CATALOG_NPC_REDIRECT },
    { path: '/catalog/:category', component: CatalogList, meta: { title: '分类列表', menu: (to) => `/catalog/${to.params.category}` } },
    { path: '/catalog/:category/:id', component: CatalogDetail, meta: { title: '记录详情', menu: (to) => `/catalog/${to.params.category}` } },

    // ── 旧路由兼容（保留 id / 参数；不 404）──
    { path: '/original-items', redirect: () => legacyItemRedirect() },
    { path: '/original-items/:id', redirect: (to) => legacyItemDetailRedirect(to.params.id) },
    { path: '/original-monsters', redirect: () => legacyMonsterRedirect() },
    { path: '/original-monsters/:id', redirect: (to) => legacyMonsterDetailRedirect(to.params.id) },
    { path: '/quests/chain', redirect: (to) => legacyQuestChainRedirect(to) },

    // ── 系统分组（/system/* 不变）──
    { path: '/system/publish', component: Publish, meta: { title: '发布回写', menu: '/system/publish' } },
    { path: '/system/import', component: ImportBackup, meta: { title: '导入与备份', menu: '/system/import' } },
    { path: '/system/saves', component: Saves, meta: { title: '存档管理', menu: '/system/saves' } },
    // B 层：GM 网页桥接（游戏进程内仅回环 + 令牌）
    { path: '/system/gm', component: Gm, meta: { title: 'GM 调试', menu: '/system/gm' } },
    { path: '/system/validate', component: Validate, meta: { title: '校验中心', menu: '/system/validate' } },
    { path: '/system/prob', component: Prob, meta: { title: '概率表', menu: '/system/prob' } },
    { path: '/system/configs', component: Configs, meta: { title: '配置项', menu: '/system/configs' } },
    { path: '/system/categories', component: Categories, meta: { title: '分类与字段', menu: '/system/categories' } },
    { path: '/system/logs', component: Logs, meta: { title: '变更日志', menu: '/system/logs' } },
    { path: '/system/datatables', component: DataTables, meta: { title: '数据表（只读）', menu: '/system/datatables' } },

    // ── 旧系统地址兼容 ──
    { path: '/assets', redirect: '/items' },
    { path: '/publish', redirect: '/system/publish' },
    { path: '/import', redirect: '/system/import' },
    { path: '/validate', redirect: '/system/validate' },
    { path: '/prob', redirect: '/system/prob' },
    { path: '/configs', redirect: '/system/configs' },
    { path: '/categories', redirect: '/system/categories' },
  ],
});
