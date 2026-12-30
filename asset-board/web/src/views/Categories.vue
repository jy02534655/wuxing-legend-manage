<template>
  <div>
    <el-alert v-if="summary.missingCount" type="error" :closable="false" show-icon style="margin-bottom: 12px"
      :title="`缺失分类告警：${summary.missingCount} / ${summary.total} 个分类尚未入库（${summary.missingKeys.join('、')}）`">
      <el-button size="small" link type="primary" @click="router.push('/system/import')">去「导入与备份」一键导入</el-button>
    </el-alert>

    <el-card shadow="never" class="bar">
      <div class="row">
        <el-input v-model="q" placeholder="搜索 key / 名称 / 分组 / source_glob" style="width: 280px" clearable />
        <el-select v-model="importFilter" style="width: 140px">
          <el-option label="全部导入状态" value="" />
          <el-option label="已导入" value="imported" />
          <el-option label="缺失分类" value="missing" />
        </el-select>
        <el-switch v-model="readonlyOnly" active-text="只看只读" />
        <el-button type="primary" :loading="loading" @click="load">刷新</el-button>
        <span class="total" style="margin-left: auto">显示 {{ rows.length }} / 共 {{ summary.total }} 类</span>
      </div>
      <div class="chips">
        <el-tag size="small" type="info">分类总数 {{ summary.total }}</el-tag>
        <el-tag size="small" type="success">已导入 {{ summary.imported }}</el-tag>
        <el-tag size="small" :type="summary.missingCount ? 'danger' : 'info'">缺失 {{ summary.missingCount }}</el-tag>
        <el-tag size="small" type="warning">只读 {{ summary.readonlyCount }}</el-tag>
        <span class="sub">数据源：/api/categories + /api/import/status + /api/categories/:key/editor（read_only）</span>
      </div>
    </el-card>

    <el-card shadow="never">
      <el-table :data="rows" size="small" height="600" @row-click="open">
        <el-table-column prop="key" label="key" width="150" />
        <el-table-column prop="name" label="名称" width="120" />
        <el-table-column prop="group_name" label="分组" width="90" />
        <el-table-column label="导入状态" width="90">
          <template #default="{ row }">
            <el-tag v-if="row.imported === true" size="small" type="success">已导入</el-tag>
            <el-tag v-else-if="row.imported === false" size="small" type="danger">缺失</el-tag>
            <el-tag v-else size="small" type="info">—</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="asset_count" label="资产数" width="80" />
        <el-table-column prop="source_glob" label="来源 source_glob" min-width="240" show-overflow-tooltip />
        <el-table-column label="只读" width="90">
          <template #default="{ row }">
            <el-tag v-if="row.read_only === true" size="small" type="warning" :title="row.read_only_reason || '只读分类'">只读</el-tag>
            <el-tag v-else-if="row.read_only === false" size="small" type="info">可写回</el-tag>
            <span v-else class="sub">—</span>
          </template>
        </el-table-column>
        <el-table-column label="字段数" width="70">
          <template #default="{ row }">{{ row.schema.length }}</template>
        </el-table-column>
        <el-table-column label="入口" width="100">
          <template #default="{ row }">
            <el-button link type="primary" size="small" @click.stop="goList(row)">查看列表</el-button>
          </template>
        </el-table-column>
      </el-table>
    </el-card>

    <el-drawer v-model="drawer" :title="current ? `分类：${current.key} · ${current.name}` : ''" size="760px">
      <div v-if="current">
        <el-alert v-if="current.read_only" type="warning" :closable="false" show-icon style="margin-bottom: 8px"
          :title="`只读分类：${current.read_only_reason || '该分类不支持发布写回（只读浏览）'}`" />
        <el-descriptions :column="2" border size="small">
          <el-descriptions-item label="主键字段">{{ current.key_field }}</el-descriptions-item>
          <el-descriptions-item label="编辑器">{{ current.editor }}</el-descriptions-item>
          <el-descriptions-item label="导入状态">
            <el-tag v-if="current.imported === true" size="small" type="success">已导入</el-tag>
            <el-tag v-else-if="current.imported === false" size="small" type="danger">缺失</el-tag>
            <span v-else>—</span>
          </el-descriptions-item>
          <el-descriptions-item label="只读">
            <el-tag v-if="current.read_only === true" size="small" type="warning">只读</el-tag>
            <span v-else>可写回 / 未标记</span>
          </el-descriptions-item>
          <el-descriptions-item label="列表列" :span="2">{{ (current.list_columns || []).join(', ') || '—' }}</el-descriptions-item>
          <el-descriptions-item label="来源" :span="2">{{ current.source_glob || '—' }}</el-descriptions-item>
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
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { api } from '../api.js';

// <pure-helpers>
function parseJsonArray(v) {
  if (Array.isArray(v)) return v;
  if (typeof v !== 'string' || !v.trim()) return [];
  try {
    const a = JSON.parse(v);
    return Array.isArray(a) ? a : [];
  } catch { return []; }
}

function parseSchema(cat) {
  if (!cat) return [];
  return parseJsonArray(cat.schema !== undefined ? cat.schema : cat.schema_json);
}

function parseListColumns(cat) {
  if (!cat) return [];
  return parseJsonArray(cat.list_columns !== undefined ? cat.list_columns : cat.list_columns_json);
}

// 合并分类定义 + /api/import/status 覆盖状态（兼容旧服务只给 schema_json 字符串）
function mergeCategoryStatus(cats, status, readOnlyMap = {}) {
  const list = Array.isArray(cats) ? cats : [];
  const scats = status && Array.isArray(status.categories) ? status.categories : [];
  const byKey = new Map(scats.map((c) => [String(c.key), c]));
  return list.map((c) => {
    const s = byKey.get(String(c.key)) || null;
    const ro = readOnlyMap && readOnlyMap[String(c.key)] ? readOnlyMap[String(c.key)] : null;
    return {
      ...c,
      schema: parseSchema(c),
      list_columns: parseListColumns(c),
      source_glob: (s && s.source_glob) || c.source_glob || '',
      asset_count: s && s.asset_count !== undefined ? Number(s.asset_count) : Number(c.asset_count || 0),
      imported: s ? !!s.imported : null,
      missing: s ? !s.imported : null,
      read_only: ro ? !!ro.read_only : null,
      read_only_reason: ro ? String(ro.reason || '') : '',
    };
  });
}

function summarizeCategories(rows, status) {
  const list = Array.isArray(rows) ? rows : [];
  const stMissing = status && Array.isArray(status.missing_categories) ? status.missing_categories : null;
  const total = status && status.total_categories !== undefined && status.total_categories !== null
    ? Number(status.total_categories) : list.length;
  const imported = status && status.imported_categories !== undefined && status.imported_categories !== null
    ? Number(status.imported_categories) : list.filter((r) => r.imported === true).length;
  const missingKeys = stMissing || list.filter((r) => r.missing === true).map((r) => r.key);
  return {
    total,
    imported,
    missingCount: missingKeys.length,
    missingKeys,
    readonlyCount: list.filter((r) => r.read_only === true).length,
  };
}

function filterCategories(rows, filters = {}) {
  const kw = String(filters.q || '').trim().toLowerCase();
  const imp = String(filters.importFilter || '');
  const roOnly = !!filters.readonlyOnly;
  return (Array.isArray(rows) ? rows : []).filter((r) => {
    if (!r) return false;
    if (roOnly && r.read_only !== true) return false;
    if (imp === 'imported' && r.imported !== true) return false;
    if (imp === 'missing' && r.imported !== false) return false;
    if (kw) {
      const hay = [r.key, r.name, r.group_name, r.source_glob].join(' ').toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });
}
// </pure-helpers>

const router = useRouter();
const loading = ref(false);
const categories = ref([]);
const status = ref(null);
const readOnlyMap = ref({});
const q = ref('');
const importFilter = ref('');
const readonlyOnly = ref(false);
const drawer = ref(false);
const current = ref(null);

const rows = computed(() => filterCategories(mergedRows.value, {
  q: q.value,
  importFilter: importFilter.value,
  readonlyOnly: readonlyOnly.value,
}));
const mergedRows = computed(() => mergeCategoryStatus(categories.value, status.value, readOnlyMap.value));
const summary = computed(() => summarizeCategories(mergedRows.value, status.value));

// 进入该业务对象的列表页（有独立菜单的分类走专用列表，其余走通用列表）
function goList(row) {
  const dedicated = { item: '/items', monster: '/monsters', map: '/maps' };
  router.push(dedicated[row.key] || `/catalog/${row.key}`);
}

async function open(row) {
  try {
    const d = await api('/categories/' + row.key);
    const ro = readOnlyMap.value[String(row.key)] || null;
    current.value = {
      ...d,
      schema: parseSchema(d),
      list_columns: parseListColumns(d),
      read_only: ro ? !!ro.read_only : (row.read_only ?? null),
      read_only_reason: ro ? String(ro.reason || '') : (row.read_only_reason || ''),
      imported: row.imported,
      source_glob: d.source_glob || row.source_glob,
    };
    drawer.value = true;
  } catch (e) { ElMessage.error(e.message); }
}

async function load() {
  loading.value = true;
  try {
    const [cats, st] = await Promise.all([
      api('/categories'),
      api('/import/status').catch(() => null),
    ]);
    categories.value = cats || [];
    status.value = st;
    // 逐分类读取编辑器模型的 read_only 口径（与实际只读规则一致，不硬编码清单）
    const entries = await Promise.all((cats || []).map(async (c) => {
      try {
        const m = await api(`/categories/${encodeURIComponent(c.key)}/editor`);
        return [String(c.key), { read_only: !!m.read_only, reason: m.read_only_reason || '' }];
      } catch {
        return [String(c.key), null];
      }
    }));
    const map = {};
    for (const [k, v] of entries) if (v) map[k] = v;
    readOnlyMap.value = map;
  } catch (e) { ElMessage.error(e.message); } finally { loading.value = false; }
}

onMounted(load);
</script>

<style scoped>
.bar { margin-bottom: 12px; }
.row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.chips { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-top: 10px; }
.total { margin-left: auto; color: var(--text-secondary); font-size: 12px; }
.sub { color: var(--text-secondary); font-size: 12px; }
</style>
