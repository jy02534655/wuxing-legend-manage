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
        <el-input
          v-model="searchQ"
          class="global-search"
          size="small"
          placeholder="全局搜索（≥2 字，回车）"
          clearable
          :prefix-icon="Search"
          title="全局搜索：跨道具 / 怪物 / 套装 / 地图 / 任务 / NPC"
          @keyup.enter="gotoSearch"
        />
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
          <!-- 固定一级 9 项（道具 / 怪物带二级菜单） -->
          <template v-for="key in fixedItems" :key="key">
            <!-- 道具二级菜单 -->
            <template v-if="key === 'items'">
              <router-link
                :to="ALL_NAV_ITEMS[key].path"
                class="nav-item"
                :class="{ active: isActive(ALL_NAV_ITEMS[key].path) && !route.query.group }"
                :title="ALL_NAV_ITEMS[key].label"
              >
                <el-icon class="nav-icon"><component :is="ALL_NAV_ITEMS[key].icon" /></el-icon>
                <span v-show="!sidebarCollapsed" class="nav-label">{{ ALL_NAV_ITEMS[key].label }}</span>
                <el-icon v-show="!sidebarCollapsed" class="nav-sub-arrow" :class="{ open: itemSubMenuOpen }"><ArrowRight /></el-icon>
              </router-link>
              <div v-show="!sidebarCollapsed && itemSubMenuOpen" class="nav-submenu">
                <template v-for="g in itemGroupCounts" :key="g.key">
                  <router-link
                    :to="{ path: '/items', query: g.key === 'all' ? {} : { group: g.key } }"
                    class="nav-item nav-item--sub"
                    :class="{ active: route.query.group === g.key || (g.key === 'all' && !route.query.group) }"
                    :title="g.label"
                  >
                    <span class="nav-sub-label">{{ g.label }}</span>
                    <span class="nav-count">{{ g.count }}</span>
                  </router-link>
                  <!-- 三级分类：仅在当前选中的二级分组下展开 -->
                  <div v-if="g.key === (route.query.group || 'all') && subOf(g.key).length" class="nav-submenu nav-submenu--third">
                    <router-link
                      v-for="s in subOf(g.key)"
                      :key="s.key"
                      :to="{ path: '/items', query: { group: g.key, sub: s.key } }"
                      class="nav-item nav-item--third"
                      :class="{ active: route.query.sub === s.key }"
                      :title="`${g.label} · ${s.label}`"
                    >
                      <span class="nav-sub-label">{{ s.label }}</span>
                      <span class="nav-count">{{ s.count }}</span>
                    </router-link>
                  </div>
                </template>
              </div>
            </template>
            <!-- 怪物二级菜单 -->
            <template v-if="key === 'monsters'">
              <router-link
                :to="ALL_NAV_ITEMS[key].path"
                class="nav-item"
                :class="{ active: isActive(ALL_NAV_ITEMS[key].path) && !route.query.cls }"
                :title="ALL_NAV_ITEMS[key].label"
              >
                <el-icon class="nav-icon"><component :is="ALL_NAV_ITEMS[key].icon" /></el-icon>
                <span v-show="!sidebarCollapsed" class="nav-label">{{ ALL_NAV_ITEMS[key].label }}</span>
                <el-icon v-show="!sidebarCollapsed" class="nav-sub-arrow" :class="{ open: monsterSubMenuOpen }"><ArrowRight /></el-icon>
              </router-link>
              <div v-show="!sidebarCollapsed && monsterSubMenuOpen" class="nav-submenu">
                <router-link
                  v-for="g in monsterGroupCounts"
                  :key="g.key"
                  :to="{ path: '/monsters', query: g.key === 'all' ? {} : { cls: g.key } }"
                  class="nav-item nav-item--sub"
                  :class="{ active: route.query.cls === g.key || (g.key === 'all' && !route.query.cls) }"
                  :title="g.label"
                >
                  <span class="nav-sub-label">{{ g.label }}</span>
                  <span class="nav-count">{{ g.count }}</span>
                </router-link>
              </div>
            </template>
            <!-- 其他固定项 -->
            <router-link
              v-if="key !== 'items' && key !== 'monsters'"
              :to="ALL_NAV_ITEMS[key].path"
              class="nav-item"
              :class="{ active: isActive(ALL_NAV_ITEMS[key].path) }"
              :title="ALL_NAV_ITEMS[key].tooltip || ALL_NAV_ITEMS[key].label"
            >
              <el-icon class="nav-icon"><component :is="ALL_NAV_ITEMS[key].icon" /></el-icon>
              <span v-show="!sidebarCollapsed" class="nav-label">{{ ALL_NAV_ITEMS[key].label }}</span>
            </router-link>
          </template>

          <!-- 系统分组（折叠） -->
          <div class="nav-divider" />
          <button
            v-if="!sidebarCollapsed"
            type="button"
            class="nav-group-toggle"
            :aria-expanded="systemOpen"
            @click="systemOpen = !systemOpen"
          >
            <el-icon class="nav-group-arrow" :class="{ open: systemOpen }"><ArrowRight /></el-icon>
            <span class="nav-group-label">{{ GROUP_LABELS.system }}</span>
          </button>
          <template v-if="systemOpen || sidebarCollapsed">
            <router-link
              v-for="key in systemItems"
              :key="key"
              :to="ALL_NAV_ITEMS[key].path"
              class="nav-item nav-item--sub"
              :class="{ active: isActive(ALL_NAV_ITEMS[key].path) }"
              :title="ALL_NAV_ITEMS[key].tooltip || ALL_NAV_ITEMS[key].label"
            >
              <el-icon class="nav-icon"><component :is="ALL_NAV_ITEMS[key].icon" /></el-icon>
              <span v-show="!sidebarCollapsed" class="nav-label">{{ ALL_NAV_ITEMS[key].label }}</span>
            </router-link>
          </template>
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
import { useRoute, useRouter } from 'vue-router';
import { Fold, Expand, ArrowRight, Search } from '@element-plus/icons-vue';
import { api } from './api.js';
import { getToken, setToken } from './lib/session.js';
import { getProjectId, setProjectId, pickProject } from './lib/project.js';
import { ALL_NAV_ITEMS, NAV_GROUPS, GROUP_LABELS, MORE_ICONS, buildMoreCategories, ITEM_SUBMENU, MONSTER_SUBMENU } from './navigation.js';
import router from './router.js';

// P2 F-2：/search 已注册静态路由，无需条件回退

const route = useRoute();
const appRouter = useRouter();
const sidebarCollapsed = ref(false);
const searchQ = ref('');

function gotoSearch() {
  const q = String(searchQ.value || '').trim();
  const query = q ? { q } : {};
  appRouter.push({ path: '/search', query }).catch(() => {});
}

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
const moreCats = computed(() => buildMoreCategories(cats.value));

const fixedItems = NAV_GROUPS.fixed;
const systemItems = NAV_GROUPS.system;

const systemOpen = ref(localStorage.getItem('assetboard-nav-system') !== '0');

// 道具 / 怪物二级菜单展开状态
const itemSubMenuOpen = ref(localStorage.getItem('assetboard-nav-item-sub') !== '0');
const monsterSubMenuOpen = ref(localStorage.getItem('assetboard-nav-monster-sub') !== '0');
function persistSubMenu() {
  localStorage.setItem('assetboard-nav-item-sub', itemSubMenuOpen.value ? '1' : '0');
  localStorage.setItem('assetboard-nav-monster-sub', monsterSubMenuOpen.value ? '1' : '0');
}

// 道具 / 怪物分组计数：来自领域接口 facets（与服务端 taxonomy / monsterTaxonomy 同口径）
const itemFacets = ref({ groups: [], subgroups: {} });
const monsterFacets = ref({ groups: [] });
const itemGroupCounts = computed(() => {
  const m = new Map((itemFacets.value.groups || []).map((g) => [g.key, g.count]));
  return ITEM_SUBMENU.map((g) => ({ key: g.key, label: g.label, count: m.get(g.key) || 0 }));
});
const subOf = (groupKey) => (itemFacets.value.subgroups || {})[groupKey] || [];
const monsterGroupCounts = computed(() => {
  const m = new Map((monsterFacets.value.groups || []).map((g) => [g.key, g.count]));
  return MONSTER_SUBMENU.map((g) => ({ key: g.key, label: g.label, count: m.get(g.key) || 0 }));
});

const moreIcon = (c) => MORE_ICONS[c.key] || MORE_ICONS.default;

const isActive = (path) => {
  if (route.path === path) return true;
  if (path !== '/overview' && route.path.startsWith(path + '/')) return true;
  // 商店入口落在 /catalog/shop，子路由（/catalog/shop/:id）同样高亮
  if (path === '/catalog/shop' && route.path.startsWith('/catalog/shop/')) return true;
  return false;
};

// 道具 / 怪物子菜单点击切换展开
function toggleItemSubMenu() { itemSubMenuOpen.value = !itemSubMenuOpen.value; }
function toggleMonsterSubMenu() { monsterSubMenuOpen.value = !monsterSubMenuOpen.value; }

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
  try { itemFacets.value = (await api('/domain/items?limit=1')).facets || itemFacets.value; } catch { /* 计数保持 0 */ }
  try { monsterFacets.value = (await api('/domain/monsters?limit=1')).facets || monsterFacets.value; } catch { /* 计数保持 0 */ }
});

// 折叠状态持久化
import { watch } from 'vue';
watch([systemOpen, itemSubMenuOpen, monsterSubMenuOpen], persistSubMenu);
</script>

<style>
.global-search { width: 220px; }
.top-bar-right { display: flex; align-items: center; gap: 8px; }
.logo { display: flex; align-items: center; gap: 6px; }
.logo__mark { color: var(--accent); font-size: 16px; }
.hint { color: var(--text-secondary); font-size: 12px; }
.err { color: var(--danger); font-size: 13px; margin-top: 8px; }
.nav-group-toggle {
  display: flex; align-items: center; gap: 6px; width: 100%; padding: 6px 20px; margin-top: 2px;
  background: transparent; border: none; color: var(--text-secondary); font-size: 12px; cursor: pointer; text-align: left;
}
.nav-group-toggle:hover { color: var(--text-primary); background: var(--bg-tertiary); border-radius: var(--radius-sm); }
.nav-group-arrow { transition: transform 0.15s; font-size: 12px; }
.nav-group-arrow.open { transform: rotate(90deg); }
.nav-group-label { font-weight: 600; }
.nav-group-count { margin-left: auto; font-size: 11px; color: var(--text-tertiary); }
.nav-item--sub { padding-left: 32px; font-size: 13px; }
.sidebar.collapsed .nav-item--sub { padding-left: 10px; }
.nav-empty { color: var(--text-tertiary); font-size: 12px; padding: 4px 20px; }
.nav-submenu { display: flex; flex-direction: column; padding-left: 8px; }
.nav-submenu .nav-item--sub { padding-left: 24px; font-size: 12px; }
.nav-submenu--third { padding-left: 10px; }
.nav-submenu--third .nav-item--third { padding-left: 34px; font-size: 12px; color: var(--text-secondary); }
.nav-submenu--third .nav-item--third.active { color: var(--accent); font-weight: 600; }
.nav-sub-arrow { margin-left: auto; font-size: 10px; transition: transform 0.15s; }
.nav-sub-arrow.open { transform: rotate(90deg); }
.nav-sub-label { flex: 1; }
</style>
