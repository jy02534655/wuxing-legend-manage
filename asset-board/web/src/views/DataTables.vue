<template>
  <div class="page datatables">
    <div class="bar">
      <b>数据表（只读）</b>
      <el-select v-model="selectedCat" placeholder="选择数据表" style="width: 220px" @change="onCatChange">
        <el-option v-for="c in categories" :key="c.key" :label="c.label" :value="c.key" />
      </el-select>
      <el-input v-model="q" placeholder="搜索" clearable style="width: 200px" @keyup.enter="load" @clear="load" />
      <el-button @click="load">查询</el-button>
      <span class="total">共 {{ total }} 条</span>
    </div>

    <StatePlaceholder
      v-if="loading && !rows.length"
      :state="STATE.LOADING"
      size="full"
      :title="STATE_TEXT[STATE.LOADING]"
    />
    <StatePlaceholder
      v-else-if="loadError"
      :state="STATE.ERROR"
      size="full"
      :title="STATE_TEXT[STATE.ERROR]"
      :error="errorText(loadError)"
      :retry="true"
      @retry="load"
    />
    <StatePlaceholder
      v-else-if="!rows.length"
      :state="STATE.EMPTY"
      size="full"
      :title="STATE_TEXT[STATE.EMPTY]"
      :description="'请选择数据表或调整搜索'"
    />
    <el-table v-else :data="rows" size="small" stripe style="width: 100%">
      <el-table-column label="编号" prop="biz_key" width="120" />
      <el-table-column label="名称" prop="name" min-width="180" />
      <el-table-column label="状态" prop="status" width="100" />
      <el-table-column label="更新时间" prop="updated_at" width="180" />
    </el-table>

    <el-pagination
      v-if="total > limit"
      v-model:current-page="page"
      :page-size="limit"
      :total="total"
      layout="prev, pager, next"
      style="margin-top: 12px; justify-content: center"
      @current-change="load"
    />
  </div>
</template>

<script setup>
import { onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage } from 'element-plus';
import { api, qs } from '../api.js';
import StatePlaceholder from '../components/StatePlaceholder.vue';
import { STATE, STATE_TEXT, errorText } from '../lib/stateModels.js';

// 只读数据表清单（§3.10 枚举）
const DATA_TABLE_CATEGORIES = [
  { key: 'original_npc', label: '原版 NPC' },
  { key: 'original_dialog_page', label: '原版对话页' },
  { key: 'original_map', label: '原版地图' },
  { key: 'original_map_link', label: '原版地图连接' },
  { key: 'original_safe_zone', label: '原版安全区' },
  { key: 'skill', label: '技能' },
  { key: 'treasure', label: '挖宝点' },
  { key: 'divination', label: '卜卦' },
  { key: 'spawn', label: '刷怪密度' },
  { key: 'codex_group', label: '图鉴分组' },
  { key: 'codex', label: '图鉴' },
  { key: 'dungeon', label: '副本' },
  { key: 'teleport_profile', label: '传送档案' },
];

const route = useRoute();
const categories = DATA_TABLE_CATEGORIES;
const selectedCat = ref(route.query.cat || 'original_npc');
const q = ref('');
const page = ref(Number(route.query.page) || 1);
const limit = 60;
const rows = ref([]);
const total = ref(0);
const loading = ref(false);
const loadError = ref(null);

function onCatChange() {
  page.value = 1;
  load();
}

async function load() {
  if (!selectedCat.value) return;
  loading.value = true;
  loadError.value = null;
  try {
    const d = await api('/assets' + qs({ category: selectedCat.value, q: q.value, page: page.value, limit, columns: 'biz_key,name,status,updated_at' }));
    rows.value = d.items || [];
    total.value = d.total || 0;
  } catch (e) {
    loadError.value = e;
    ElMessage.error(e.message);
  } finally {
    loading.value = false;
  }
}

onMounted(load);
</script>

<style scoped>
.datatables { padding: 12px 16px 20px; }
.bar { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; background: var(--bg-card); padding: 10px 12px; border-radius: 6px; margin-bottom: 10px; }
.total { margin-left: auto; color: var(--text-secondary); font-size: 12px; }
</style>
