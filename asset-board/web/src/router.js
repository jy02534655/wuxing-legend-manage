import { createRouter, createWebHashHistory } from 'vue-router';
import Overview from './views/Overview.vue';
import ItemList from './views/ItemList.vue';
import ItemDetail from './views/ItemDetail.vue';
import MonsterList from './views/MonsterList.vue';
import MonsterDetail from './views/MonsterDetail.vue';
import MapList from './views/MapList.vue';
import MapDetail from './views/MapDetail.vue';
import CatalogList from './views/CatalogList.vue';
import CatalogDetail from './views/CatalogDetail.vue';
import QuestChain from './views/QuestChain.vue';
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

// 信息架构：一级导航按业务对象划分（道具/装备、怪物、素材、地图/刷怪、系统），
// 列表页与详情页各有独立路由，浏览器前进/后退可用；详情页 meta.menu 指向所属一级菜单。
export default createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', redirect: '/overview' },
    { path: '/overview', component: Overview, meta: { title: '总览', menu: '/overview' } },

    { path: '/items', component: ItemList, meta: { title: '道具 / 装备', menu: '/items', category: 'item', listPath: '/items' } },
    { path: '/items/:id', component: ItemDetail, meta: { title: '道具详情', menu: '/items', category: 'item', listPath: '/items' } },
    // A1：原版装备库（original/items.json）复用道具列表 / 详情组件，按 meta.category 切分类
    { path: '/original-items', component: ItemList, meta: { title: '原版装备', menu: '/original-items', category: 'original_item', listPath: '/original-items' } },
    { path: '/original-items/:id', component: ItemDetail, meta: { title: '原版装备详情', menu: '/original-items', category: 'original_item', listPath: '/original-items' } },
    { path: '/monsters', component: MonsterList, meta: { title: '怪物', menu: '/monsters', category: 'monster', listPath: '/monsters' } },
    { path: '/monsters/:id', component: MonsterDetail, meta: { title: '怪物详情', menu: '/monsters', category: 'monster', listPath: '/monsters' } },
    // A2：原版怪物库（original/monsters.json）复用怪物列表 / 详情组件，按 meta.category 切分类
    { path: '/original-monsters', component: MonsterList, meta: { title: '原版怪物', menu: '/original-monsters', category: 'original_monster', listPath: '/original-monsters' } },
    { path: '/original-monsters/:id', component: MonsterDetail, meta: { title: '原版怪物详情', menu: '/original-monsters', category: 'original_monster', listPath: '/original-monsters' } },
    { path: '/maps', component: MapList, meta: { title: '地图 / 刷怪', menu: '/maps' } },
    { path: '/maps/:id', component: MapDetail, meta: { title: '地图详情', menu: '/maps' } },
    { path: '/media', component: Media, meta: { title: '素材', menu: '/media' } },

    // 其余分类（任务 / NPC / 商店 / 卡牌 / 技能 / 成就 / 挖宝点 / 卜卦 / 刷怪密度）：通用列表 + 通用详情
    { path: '/quests/chain', component: QuestChain, meta: { title: '任务链', menu: '/catalog/quest' } },
    { path: '/catalog/:category', component: CatalogList, meta: { title: '分类列表', menu: (to) => `/catalog/${to.params.category}` } },
    { path: '/catalog/:category/:id', component: CatalogDetail, meta: { title: '记录详情', menu: (to) => `/catalog/${to.params.category}` } },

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

    // 旧地址兼容（P1 的单页入口已拆成对象页面）
    { path: '/assets', redirect: '/items' },
    { path: '/publish', redirect: '/system/publish' },
    { path: '/import', redirect: '/system/import' },
    { path: '/validate', redirect: '/system/validate' },
    { path: '/prob', redirect: '/system/prob' },
    { path: '/configs', redirect: '/system/configs' },
    { path: '/categories', redirect: '/system/categories' },
  ],
});
