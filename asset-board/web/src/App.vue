<template>
  <el-container class="app">
    <el-aside width="212px" class="side">
      <div class="brand">asset-board<span>素材管理台</span></div>
      <el-menu :default-active="active" :default-openeds="opened" router class="menu">
        <el-menu-item index="/overview">总览</el-menu-item>
        <el-menu-item index="/items">道具 / 装备</el-menu-item>
        <el-menu-item index="/monsters">怪物</el-menu-item>
        <el-menu-item index="/media">素材</el-menu-item>
        <el-menu-item index="/maps">地图 / 刷怪</el-menu-item>

        <el-sub-menu index="system">
          <template #title>系统</template>
          <el-menu-item index="/system/publish">发布回写</el-menu-item>
          <el-menu-item index="/system/import">导入与备份（快照）</el-menu-item>
          <el-menu-item index="/system/validate">校验中心</el-menu-item>
          <el-menu-item index="/system/prob">概率表</el-menu-item>
          <el-menu-item index="/system/configs">配置项</el-menu-item>
          <el-menu-item index="/system/categories">分类与字段</el-menu-item>
          <el-menu-item index="/system/logs">变更日志</el-menu-item>
          <el-sub-menu index="others">
            <template #title>其他分类</template>
            <el-menu-item v-for="c in others" :key="c.key" :index="`/catalog/${c.key}`">
              {{ c.name }}<span class="cnt">{{ c.asset_count }}</span>
            </el-menu-item>
          </el-sub-menu>
        </el-sub-menu>
      </el-menu>
    </el-aside>
    <el-container>
      <el-header class="head">
        <b>{{ $route.meta.title || 'asset-board' }}</b>
        <span class="hint">本机 · 按业务对象管理（道具 / 怪物 / 素材 / 地图 / 系统）</span>
      </el-header>
      <el-main class="main">
        <router-view />
      </el-main>
    </el-container>
  </el-container>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { api } from './api.js';

const route = useRoute();
const cats = ref([]);
// 已有独立一级菜单的分类不重复出现在「其他分类」里
const DEDICATED = new Set(['item', 'monster', 'map', 'spawn']);
const others = computed(() => cats.value.filter((c) => !DEDICATED.has(c.key)));

const active = computed(() => {
  const m = route.meta.menu;
  if (typeof m === 'function') return m(route);
  return m || route.path;
});
const opened = computed(() => {
  const list = ['system'];
  if (String(active.value).startsWith('/catalog/')) list.push('others');
  return list;
});

onMounted(async () => {
  try { cats.value = await api('/categories'); } catch { /* 菜单保持静态项 */ }
});
</script>

<style>
html, body, #app { height: 100%; margin: 0; }
.app { height: 100%; font-family: "Segoe UI", "Microsoft YaHei", sans-serif; }
.side { background: #1f2329; color: #fff; overflow-y: auto; }
.brand { padding: 16px 18px; font-size: 18px; font-weight: 700; letter-spacing: 0.5px; }
.brand span { display: block; font-size: 12px; font-weight: 400; color: #9aa4b2; margin-top: 2px; }
.menu { border-right: none; background: transparent; }
.menu .el-menu-item, .menu .el-sub-menu__title { color: #c9d1d9; height: 42px; line-height: 42px; }
.menu .el-menu-item.is-active { color: #fff; background: #2f6fed; }
.menu .el-menu-item:hover, .menu .el-sub-menu__title:hover { background: #2a2f36; }
.menu .el-sub-menu .el-menu-item { background: #171a1e; }
.menu .el-sub-menu .el-menu-item.is-active { background: #2f6fed; }
.menu .el-sub-menu .el-sub-menu .el-menu-item { background: #121417; }
.cnt { margin-left: 6px; color: #7d8794; font-size: 11px; }
.head { display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid #ebeef5; background: #fff; }
.hint { color: #909399; font-size: 12px; }
.main { background: #f5f7fa; overflow: auto; }
</style>
