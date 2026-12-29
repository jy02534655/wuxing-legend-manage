<template>
  <div>
    <el-row :gutter="12">
      <el-col :span="4" v-for="c in cards" :key="c.label">
        <el-card shadow="never" class="stat" @click="c.to && $router.push(c.to)">
          <div class="num">{{ c.value }}</div>
          <div class="lbl">{{ c.label }}</div>
        </el-card>
      </el-col>
    </el-row>

    <el-row :gutter="12" style="margin-top: 12px">
      <el-col :span="12">
        <el-card shadow="never" header="分类分布">
          <el-table :data="categories" size="small" max-height="360">
            <el-table-column prop="key" label="key" width="120" />
            <el-table-column prop="name" label="名称" width="110" />
            <el-table-column prop="asset_count" label="数量" width="80" />
            <el-table-column prop="editor" label="编辑器" width="90" />
            <el-table-column label="字段数">
              <template #default="{ row }">{{ row.schema.length }}</template>
            </el-table-column>
          </el-table>
        </el-card>
      </el-col>
      <el-col :span="12">
        <el-card shadow="never" header="校验概览">
          <div v-if="summary">
            <el-tag type="danger" size="large">error {{ summary.error || 0 }}</el-tag>
            <el-tag type="warning" size="large" style="margin-left: 8px">warn {{ summary.warn || 0 }}</el-tag>
            <el-tag size="large" style="margin-left: 8px">info {{ summary.info || 0 }}</el-tag>
            <el-table :data="codeRows" size="small" style="margin-top: 10px" max-height="260">
              <el-table-column prop="code" label="code" />
              <el-table-column prop="count" label="数量" width="80" />
            </el-table>
            <el-button type="primary" link @click="$router.push('/system/validate')">查看校验中心 →</el-button>
          </div>
          <div v-else>加载中…</div>
        </el-card>
      </el-col>
    </el-row>

    <el-card shadow="never" header="最近变更" style="margin-top: 12px">
      <el-table :data="changes" size="small" max-height="260">
        <el-table-column prop="created_at" label="时间" width="190" />
        <el-table-column prop="entity" label="对象" width="110" />
        <el-table-column prop="action" label="动作" width="90" />
        <el-table-column prop="entity_id" label="ID" show-overflow-tooltip />
      </el-table>
    </el-card>
  </div>
</template>

<script setup>
import { onMounted, ref, computed } from 'vue';
import { api } from '../api.js';
import { getProjectId } from '../lib/project.js';

const categories = ref([]);
const summary = ref(null);
const changes = ref([]);
const mediaTotal = ref(0);
const probTotal = ref(0);
const configTotal = ref(0);

const codeRows = computed(() => Object.entries(summary.value?.by_code || {}).map(([code, count]) => ({ code, count })).sort((a, b) => b.count - a.count));

const cards = computed(() => [
  { label: '资产总数', value: categories.value.reduce((a, c) => a + c.asset_count, 0), to: '/items' },
  { label: '分类', value: categories.value.length, to: '/system/categories' },
  { label: '概率表', value: probTotal.value, to: '/system/prob' },
  { label: '配置项', value: configTotal.value, to: '/system/configs' },
  { label: '素材索引', value: mediaTotal.value, to: '/media' },
  { label: '校验问题', value: summary.value?.total ?? '-', to: '/system/validate' },
]);

onMounted(async () => {
  try {
    const pid = getProjectId();
    const [cats, val, media, prob, cfg] = await Promise.all([
      api('/categories'), api('/validate'), api('/media?limit=1'), api('/prob-tables'), api('/configs?limit=1'),
    ]);
    categories.value = cats;
    summary.value = val.summary;
    mediaTotal.value = media.total;
    probTotal.value = prob.length;
    configTotal.value = cfg.total;
    if (pid) changes.value = await api(`/projects/${pid}/change-log?limit=20`);
  } catch (e) {
    console.error(e);
  }
});
</script>

<style scoped>
.stat { cursor: pointer; text-align: center; }
.num { font-size: 26px; font-weight: 700; color: var(--accent); }
.lbl { color: var(--text-secondary); font-size: 12px; margin-top: 4px; }
</style>
