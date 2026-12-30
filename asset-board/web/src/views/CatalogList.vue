<template>
  <div class="page">
    <div class="bar">
      <b class="cat">{{ title }}</b>
      <el-tag v-if="editor && editor.mapped === false" size="small" type="info">通用分组（按字段 label）</el-tag>
      <el-tag v-if="isAchievement" size="small" type="warning">8 表合并入口</el-tag>
      <el-button v-if="activeCat === 'quest'" size="small" type="primary" plain @click="$router.push('/quests?view=graph')">任务连线图</el-button>
      <el-button v-if="activeCat === 'shop'" size="small" type="primary" plain @click="$router.push('/quests')">任务管理</el-button>
      <el-button size="small" type="success" @click="createOpen = true">新建</el-button>
      <el-input v-model="q" placeholder="按名称 / 编号搜索" clearable style="width: 220px" @keyup.enter="reload" @clear="reload" />
      <el-select v-for="f in filters" :key="f.key" v-model="filterVals[f.key]" :placeholder="f.label" clearable filterable style="width: 150px" @change="reload">
        <el-option v-for="o in f.options || []" :key="String(o)" :label="String(o)" :value="o" />
      </el-select>
      <el-button type="primary" @click="reload">查询</el-button>
      <span class="total">共 {{ total }} 条</span>
    </div>

    <!-- 成就 8 表合并入口：内部页签切换 -->
    <el-tabs v-if="isAchievement" v-model="activeCat" class="ach-tabs" @tab-change="init">
      <el-tab-pane v-for="t in achTabs" :key="t.key" :name="t.key" :label="`${t.name}（${t.count}）`" />
    </el-tabs>

    <el-table
      v-loading="loading"
      :data="rows"
      size="small"
      height="calc(100vh - 250px)"
      row-class-name="clickable"
      @row-click="(row) => $router.push(`/catalog/${activeCat}/${row.id}`)"
    >
      <el-table-column label="编号" prop="biz_key" width="170" show-overflow-tooltip />
      <el-table-column v-if="activeCat === 'skill'" label="图标" width="72">
        <template #default="{ row }">
          <div class="mini"><PreviewImage :image="skillImage(row)" :alt="row.name" /></div>
        </template>
      </el-table-column>
      <el-table-column v-for="c in columns" :key="c.key" :label="c.label" min-width="130" show-overflow-tooltip>
        <template #default="{ row }">{{ fmt(row.cols ? row.cols[c.key] : row[c.key]) }}</template>
      </el-table-column>
      <el-table-column label="状态" width="80">
        <template #default="{ row }">
          <el-tag v-if="row.status === 'draft'" size="small" type="warning">草稿</el-tag>
          <el-tag v-else size="small" type="success">已发布</el-tag>
        </template>
      </el-table-column>
    </el-table>

    <div class="pager">
      <el-pagination v-model:current-page="page" :page-size="limit" :total="total" layout="prev, pager, next, jumper" @current-change="load" />
    </div>

    <AssetCreateDialog v-model="createOpen" :category="activeCat" @created="onCreated" />
  </div>
</template>

<script setup>
import { computed, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { api, qs, mediaUrl } from '../api.js';
import AssetCreateDialog from '../components/AssetCreateDialog.vue';
import PreviewImage from '../components/PreviewImage.vue';
import { ACHIEVEMENT_CATEGORIES } from '../navigation.js';

const route = useRoute();
const router = useRouter();
const isAchievement = computed(() => route.params.category === 'achievement');
const activeCat = ref(String(route.params.category || ''));
const createOpen = ref(false);
const editor = ref(null);
const rows = ref([]);
const total = ref(0);
const page = ref(1);
const limit = ref(50);
const loading = ref(false);
const q = ref('');
const filterVals = reactive({});
const achTabs = ref([]);

const filters = computed(() => (editor.value?.filters || []).filter((f) => f.kind === 'enum' && f.options && f.options.length));
const title = computed(() => {
  if (isAchievement.value) {
    const t = achTabs.value.find((x) => x.key === activeCat.value);
    return `成就 · ${t ? t.name : activeCat.value}`;
  }
  return editor.value?.title || activeCat.value;
});

// 列表列：编号 + 名称 + 常改分组（或第一组）里的前 5 个字段
const columns = computed(() => {
  if (!editor.value) return [];
  const keyField = editor.value.key_field;
  const nameField = editor.value.name_field;
  const quick = editor.value.groups.find((g) => (editor.value.quick || []).includes(g.name)) || editor.value.groups[0];
  const seen = new Set([keyField, nameField]);
  const out = [];
  for (const f of quick ? quick.fields : []) {
    if (seen.has(f.key)) continue;
    seen.add(f.key);
    out.push({ key: f.key, label: f.label });
    if (out.length >= 5) break;
  }
  return out;
});

function fmt(v) {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? '是' : '否';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

function skillImage(row) {
  return row && row.preview_path
    ? { url: mediaUrl(row.preview_path), missing: false, reason: '' }
    : { url: '', missing: true, reason: 'no_icon' };
}

async function load() {
  if (!activeCat.value) return;
  loading.value = true;
  try {
    const filter = {};
    for (const [k, v] of Object.entries(filterVals)) if (v !== '' && v !== null && v !== undefined) filter[k] = v;
    const d = await api('/assets' + qs({
      category: activeCat.value, q: q.value, page: page.value, limit: limit.value,
      columns: columns.value.map((c) => c.key).join(','),
      filter: Object.keys(filter).length ? JSON.stringify(filter) : '',
    }));
    rows.value = d.items;
    total.value = d.total;
  } catch (e) { ElMessage.error(e.message); } finally { loading.value = false; }
}
function reload() { page.value = 1; load(); }

async function init() {
  if (!activeCat.value) return;
  page.value = 1;
  editor.value = null;
  rows.value = [];
  total.value = 0;
  for (const k of Object.keys(filterVals)) delete filterVals[k];
  try {
    editor.value = await api(`/categories/${activeCat.value}/editor`);
  } catch (e) { ElMessage.error(e.message); }
  load();
}

async function loadAchievementTabs() {
  try {
    const cats = await api('/categories');
    const byKey = new Map((cats || []).map((c) => [c.key, c]));
    achTabs.value = ACHIEVEMENT_CATEGORIES
      .filter((k) => byKey.has(k))
      .map((k) => ({ key: k, name: byKey.get(k).name || k, count: Number(byKey.get(k).asset_count) || 0 }));
    if (isAchievement.value && achTabs.value.length && !achTabs.value.some((t) => t.key === activeCat.value)) {
      activeCat.value = achTabs.value[0].key;
    }
  } catch { achTabs.value = []; }
}

function onCreated(asset) {
  reload();
  router.push(`/catalog/${activeCat.value}/${asset.id}`);
}

watch(() => route.params.category, async (cat) => {
  const c = String(cat || '');
  activeCat.value = c;
  if (c === 'achievement') {
    await loadAchievementTabs();
    init();
  } else {
    init();
  }
});

if (route.params.category === 'achievement') {
  loadAchievementTabs().then(init);
} else {
  init();
}
</script>

<style scoped>
.bar { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; background: var(--bg-card); padding: 10px 12px; border-radius: 6px; margin-bottom: 10px; }
.cat { font-size: 14px; }
.total { margin-left: auto; color: var(--text-secondary); font-size: 12px; }
.pager { display: flex; justify-content: flex-end; margin-top: 10px; }
.ach-tabs { margin-bottom: 8px; }
:deep(.clickable) { cursor: pointer; }
.mini :deep(.preview-image) { width: 36px; height: 36px; }
</style>
