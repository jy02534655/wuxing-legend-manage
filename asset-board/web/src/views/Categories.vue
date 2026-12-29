<template>
  <div>
    <el-card shadow="never">
      <el-table :data="categories" size="small" height="600" @row-click="open">
        <el-table-column prop="key" label="key" width="130" />
        <el-table-column prop="name" label="名称" width="120" />
        <el-table-column prop="group_name" label="分组" width="90" />
        <el-table-column prop="key_field" label="主键字段" width="120" />
        <el-table-column prop="asset_count" label="资产数" width="80" />
        <el-table-column prop="editor" label="编辑器" width="90" />
        <el-table-column label="字段数" width="80">
          <template #default="{ row }">{{ row.schema.length }}</template>
        </el-table-column>
        <el-table-column prop="source_glob" label="来源" min-width="220" show-overflow-tooltip />
        <el-table-column label="入口" width="100">
          <template #default="{ row }">
            <el-button link type="primary" size="small" @click.stop="goList(row)">查看列表</el-button>
          </template>
        </el-table-column>
      </el-table>
    </el-card>

    <el-drawer v-model="drawer" :title="current ? `分类：${current.key} · ${current.name}` : ''" size="760px">
      <div v-if="current">
        <el-descriptions :column="2" border size="small">
          <el-descriptions-item label="主键字段">{{ current.key_field }}</el-descriptions-item>
          <el-descriptions-item label="编辑器">{{ current.editor }}</el-descriptions-item>
          <el-descriptions-item label="列表列">{{ current.list_columns.join(', ') }}</el-descriptions-item>
          <el-descriptions-item label="来源">{{ current.source_glob }}</el-descriptions-item>
        </el-descriptions>
        <el-divider content-position="left">字段定义（field_def）</el-divider>
        <el-table :data="current.schema" size="small" max-height="420">
          <el-table-column prop="key" label="字段" width="180" show-overflow-tooltip />
          <el-table-column prop="label" label="标签" width="140" show-overflow-tooltip />
          <el-table-column prop="type" label="类型" width="90" />
          <el-table-column prop="group" label="分组" width="90" />
          <el-table-column label="必填" width="60">
            <template #default="{ row }">{{ row.required ? '是' : '' }}</template>
          </el-table-column>
          <el-table-column label="枚举/选项" min-width="220" show-overflow-tooltip>
            <template #default="{ row }">{{ row.options ? row.options.join(', ') : '' }}</template>
          </el-table-column>
        </el-table>
      </div>
    </el-drawer>
  </div>
</template>

<script setup>
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { api } from '../api.js';

const router = useRouter();
const categories = ref([]);
const drawer = ref(false);
const current = ref(null);

// 进入该业务对象的列表页（有独立菜单的分类走专用列表，其余走通用列表）
function goList(row) {
  const dedicated = { item: '/items', monster: '/monsters', map: '/maps' };
  router.push(dedicated[row.key] || `/catalog/${row.key}`);
}

async function open(row) {
  try {
    current.value = await api('/categories/' + row.key);
    drawer.value = true;
  } catch (e) { ElMessage.error(e.message); }
}

onMounted(async () => {
  try { categories.value = await api('/categories'); } catch (e) { ElMessage.error(e.message); }
});
</script>
