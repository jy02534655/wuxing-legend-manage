<template>
  <div class="app-shell">
    <header class="top-bar">
      <div class="top-bar-left">
        <el-button class="collapse-btn" :icon="sidebarCollapsed ? Expand : Fold" text @click="sidebarCollapsed = !sidebarCollapsed" />
        <div class="logo">
          <span class="logo__mark">◆</span>
          <span>asset-board</span>
        </div>
      </div>
      <div class="top-bar-right">
        <el-select
          v-model="projectId"
          size="small"
          style="width: 180px"
          placeholder="选择项目"
          title="当前项目：所有请求都会带上该项目的标识"
          @change="onProject"
        >
          <el-option v-for="p in projects" :key="p.id" :label="p.name" :value="p.id" />
        </el-select>
        <el-select v-model="theme" size="small" style="width:110px" @change="applyTheme">
          <el-option v-for="t in themeOptions" :key="t.value" :label="t.label" :value="t.value" />
        </el-select>
        <el-tag v-if="tokenRequired && !hasToken" size="small" type="danger" style="cursor: pointer" @click="loginOpen = true">未登录</el-tag>
        <el-button v-else-if="tokenRequired" size="small" link @click="loginOpen = true">令牌已启用</el-button>
      </div>
    </header>

    <div class="app-body">
      <aside class="sidebar" :class="{ collapsed: sidebarCollapsed }">
        <nav class="sidebar-nav">
          <router-link
            v-for="key in navOrder"
            :key="key"
            :to="ALL_NAV_ITEMS[key].path"
            class="nav-item"
            :class="{ active: isActive(ALL_NAV_ITEMS[key].path) }"
            :title="ALL_NAV_ITEMS[key].label"
          >
            <el-icon class="nav-icon"><component :is="ALL_NAV_ITEMS[key].icon" /></el-icon>
            <span v-show="!sidebarCollapsed" class="nav-label">{{ ALL_NAV_ITEMS[key].label }}</span>
          </router-link>

          <div v-show="!sidebarCollapsed" v-if="others.length" class="nav-divider" />
          <router-link
            v-for="c in others"
            :key="c.key"
            :to="`/catalog/${c.key}`"
            class="nav-item"
            :class="{ active: isActive(`/catalog/${c.key}`) }"
            :title="c.name"
          >
            <el-icon class="nav-icon"><component :is="MoreFilled" /></el-icon>
            <span v-show="!sidebarCollapsed" class="nav-label">{{ c.name }}</span>
            <span v-show="!sidebarCollapsed" class="nav-count">{{ c.asset_count }}</span>
          </router-link>
        </nav>
      </aside>

      <main class="content">
        <router-view v-slot="{ Component }">
          <transition name="fade-page" mode="out-in">
            <component :is="Component" />
          </transition>
        </router-view>
      </main>
    </div>
  </div>

  <!-- 令牌登录：服务端开了 ASSETBOARD_TOKEN 后，未带令牌时给明确引导，而不是静默 401 -->
  <el-dialog v-model="loginOpen" title="需要访问令牌" width="420px">
    <div class="hint">服务端已启用 ASSETBOARD_TOKEN，请输入令牌后继续（只保存在当前标签页会话中）。</div>
    <el-input
      v-model="tokenInput"
      type="password"
      show-password
      placeholder="ASSETBOARD_TOKEN"
      style="margin-top: 10px"
      @keyup.enter="doLogin"
    />
    <div v-if="loginError" class="err">{{ loginError }}</div>
    <template #footer>
      <el-button @click="loginOpen = false">稍后</el-button>
      <el-button type="primary" @click="doLogin">登录</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { Fold, Expand, MoreFilled } from '@element-plus/icons-vue';
import { api } from './api.js';
import { getToken, setToken } from './lib/session.js';
import { getProjectId, setProjectId, pickProject } from './lib/project.js';
import { ALL_NAV_ITEMS, NAV_ORDER, DEDICATED } from './navigation.js';

const route = useRoute();
const sidebarCollapsed = ref(false);

const themeOptions = [
  { value: 'light', label: '暖白' },
  { value: 'sage', label: '森林' },
  { value: 'ocean', label: '海洋' },
  { value: 'dark', label: '暗黑' },
];
const theme = ref('light');
const applyTheme = (val) => {
  const html = document.documentElement;
  html.setAttribute('data-theme', val);
  if (val === 'dark') html.classList.add('dark');
  else html.classList.remove('dark');
  localStorage.setItem('assetboard-theme', val);
};

const projects = ref([]);
const projectId = ref(getProjectId());
const tokenRequired = ref(false);
const hasToken = ref(!!getToken());
const loginOpen = ref(false);
const tokenInput = ref('');
const loginError = ref('');

const cats = ref([]);
const others = computed(() => cats.value.filter((c) => !DEDICATED.has(c.key)));

const navOrder = NAV_ORDER;

const isActive = (path) => {
  if (route.path === path) return true;
  if (path !== '/overview' && route.path.startsWith(path + '/')) return true;
  return false;
};

function onProject(id) {
  setProjectId(id);
  location.reload();
}

async function doLogin() {
  const t = String(tokenInput.value || '').trim();
  if (!t) { loginError.value = '请输入令牌'; return; }
  setToken(t);
  try {
    await api('/categories');
    hasToken.value = true;
    loginOpen.value = false;
    loginError.value = '';
    location.reload();
  } catch (e) {
    setToken('');
    hasToken.value = false;
    loginError.value = e.message || '令牌无效';
  }
}

if (typeof globalThis.addEventListener === 'function') {
  globalThis.addEventListener('assetboard:unauthorized', () => { loginOpen.value = true; });
}

onMounted(async () => {
  const saved = localStorage.getItem('assetboard-theme') || 'light';
  theme.value = saved;
  applyTheme(saved);
  try {
    const h = await api('/health');
    tokenRequired.value = !!(h && h.token_required);
  } catch { /* 忽略 */ }
  if (tokenRequired.value && !getToken()) loginOpen.value = true;
  try {
    const ps = await api('/projects');
    projects.value = ps;
    const pick = pickProject(ps, getProjectId());
    if (pick) { setProjectId(pick); projectId.value = pick; }
  } catch { /* 忽略 */ }
  try { cats.value = await api('/categories'); } catch { /* 菜单保持静态项 */ }
});
</script>

<style>
.logo { display: flex; align-items: center; gap: 6px; }
.logo__mark { color: var(--accent); font-size: 16px; }
.hint { color: var(--text-secondary); font-size: 12px; }
.err { color: var(--danger); font-size: 13px; margin-top: 8px; }
</style>
