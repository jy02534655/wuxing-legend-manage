<template>
  <div>
    <el-row :gutter="12" style="margin-bottom: 12px">
      <el-col :span="6"><el-card shadow="never" class="stat"><div class="num">{{ summary.total || 0 }}</div><div class="lbl">问题总数</div></el-card></el-col>
      <el-col :span="6"><el-card shadow="never" class="stat"><div class="num err">{{ summary.error || 0 }}</div><div class="lbl">error（阻断发布）</div></el-card></el-col>
      <el-col :span="6"><el-card shadow="never" class="stat"><div class="num warn">{{ summary.warn || 0 }}</div><div class="lbl">warn（提示）</div></el-card></el-col>
      <el-col :span="6"><el-card shadow="never" class="stat"><div class="num">{{ summary.info || 0 }}</div><div class="lbl">info</div></el-card></el-col>
    </el-row>

    <el-card shadow="never" class="bar">
      <div class="row">
        <el-select v-model="severity" placeholder="级别" clearable style="width: 130px" @change="load">
          <el-option label="error" value="error" />
          <el-option label="warn" value="warn" />
          <el-option label="info" value="info" />
        </el-select>
        <el-select v-model="code" placeholder="code" clearable style="width: 180px" @change="load">
          <el-option v-for="c in codes" :key="c" :label="c" :value="c" />
        </el-select>
        <el-button type="primary" @click="load">刷新</el-button>
        <span class="total" style="margin-left: auto">显示 {{ issues.length }} / {{ total }}</span>
      </div>
    </el-card>

    <el-card shadow="never">
      <el-table :data="issues" size="small" height="560">
        <el-table-column prop="severity" label="级别" width="80">
          <template #default="{ row }"><el-tag :type="row.severity === 'error' ? 'danger' : row.severity === 'warn' ? 'warning' : 'info'" size="small">{{ row.severity }}</el-tag></template>
        </el-table-column>
        <el-table-column prop="code" label="code" width="130" />
        <el-table-column prop="category" label="分类" width="100" />
        <el-table-column prop="biz_key" label="主键" width="160" show-overflow-tooltip />
        <el-table-column prop="field" label="字段" width="150" show-overflow-tooltip />
        <el-table-column prop="message" label="说明" min-width="320" show-overflow-tooltip />
      </el-table>
    </el-card>
  </div>
</template>

<script setup>
import { onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { api, qs } from '../api.js';

const summary = ref({});
const issues = ref([]);
const total = ref(0);
const severity = ref('');
const code = ref('');
const codes = ref([]);

async function load() {
  try {
    const d = await api('/validate' + qs({ severity: severity.value, code: code.value }));
    summary.value = d.summary;
    issues.value = d.issues;
    total.value = d.total;
    codes.value = Object.keys(d.summary.by_code || {});
  } catch (e) { ElMessage.error(e.message); }
}

onMounted(load);
</script>

<style scoped>
.stat { text-align: center; }
.num { font-size: 24px; font-weight: 700; }
.num.err { color: var(--danger); }
.num.warn { color: var(--warning); }
.lbl { color: var(--text-secondary); font-size: 12px; }
.bar { margin-bottom: 12px; }
.row { display: flex; gap: 10px; align-items: center; }
.total { color: var(--text-secondary); font-size: 12px; }
</style>
