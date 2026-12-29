import { createRouter, createWebHashHistory } from 'vue-router';
import Overview from './views/Overview.vue';
import Assets from './views/Assets.vue';
import Media from './views/Media.vue';
import Prob from './views/Prob.vue';
import Configs from './views/Configs.vue';
import Validate from './views/Validate.vue';
import ImportBackup from './views/ImportBackup.vue';
import Categories from './views/Categories.vue';
import Publish from './views/Publish.vue';

export default createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', redirect: '/overview' },
    { path: '/overview', component: Overview, meta: { title: '总览' } },
    { path: '/assets', component: Assets, meta: { title: '素材库' } },
    { path: '/media', component: Media, meta: { title: '批量预览' } },
    { path: '/prob', component: Prob, meta: { title: '概率表' } },
    { path: '/configs', component: Configs, meta: { title: '配置项' } },
    { path: '/validate', component: Validate, meta: { title: '校验中心' } },
    { path: '/publish', component: Publish, meta: { title: '发布回写' } },
    { path: '/import', component: ImportBackup, meta: { title: '导入与备份' } },
    { path: '/categories', component: Categories, meta: { title: '分类与字段' } },
  ],
});
