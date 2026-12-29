<template>
  <el-container class="app">
    <el-aside width="200px" class="side">
      <div class="brand">asset-board<span>素材管理台</span></div>
      <el-menu :default-active="$route.path" router class="menu">
        <el-menu-item index="/overview">总览</el-menu-item>
        <el-menu-item index="/assets">素材库</el-menu-item>
        <el-menu-item index="/media">批量预览</el-menu-item>
        <el-menu-item index="/prob">概率表</el-menu-item>
        <el-menu-item index="/configs">配置项</el-menu-item>
        <el-menu-item index="/validate">校验中心</el-menu-item>
        <el-menu-item index="/publish">发布回写</el-menu-item>
        <el-menu-item index="/import">导入与备份</el-menu-item>
        <el-menu-item index="/categories">分类与字段</el-menu-item>
      </el-menu>
    </el-aside>
    <el-container>
      <el-header class="head">
        <b>{{ $route.meta.title }}</b>
        <span class="hint">本机 · P1 可编辑与发布</span>
      </el-header>
      <el-main class="main">
        <router-view />
      </el-main>
    </el-container>
  </el-container>
</template>

<script setup>
</script>

<style>
html, body, #app { height: 100%; margin: 0; }
.app { height: 100%; font-family: "Segoe UI", "Microsoft YaHei", sans-serif; }
.side { background: #1f2329; color: #fff; }
.brand { padding: 16px 18px; font-size: 18px; font-weight: 700; letter-spacing: 0.5px; }
.brand span { display: block; font-size: 12px; font-weight: 400; color: #9aa4b2; margin-top: 2px; }
.menu { border-right: none; background: transparent; }
.menu .el-menu-item { color: #c9d1d9; height: 42px; line-height: 42px; }
.menu .el-menu-item.is-active { color: #fff; background: #2f6fed; }
.menu .el-menu-item:hover { background: #2a2f36; }
.head { display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid #ebeef5; background: #fff; }
.hint { color: #909399; font-size: 12px; }
.main { background: #f5f7fa; overflow: auto; }
</style>
