<template>
  <div class="page">
    <div class="bar">
      <el-radio-group v-model="tab" size="small" @change="reload">
        <el-radio-button v-for="t in tabs" :key="t.value" :label="t.value">{{ t.label }}</el-radio-button>
      </el-radio-group>
      <el-input v-model="q" placeholder="按名称 / 编号搜索" clearable style="width: 220px" @keyup.enter="reload" @clear="reload" />
      <el-select v-model="stdMode" placeholder="StdMode 物品类型" clearable filterable style="width: 170px" @change="reload">
        <el-option v-for="o in stdModes" :key="o" :label="o" :value="o" />
      </el-select>
      <span class="lbl">NeedLevel</span>
      <el-input-number v-model="lvMin" :controls="false" :min="0" placeholder="最小" style="width: 80px" @change="reload" />
      <span class="dash">–</span>
      <el-input-number v-model="lvMax" :controls="false" :min="0" placeholder="最大" style="width: 80px" @change="reload" />
      <el-button type="primary" @click="reload">查询</el-button>
      <el-button type="success" @click="createOpen = true">新建{{ category === 'original_item' ? '原版装备' : '道具' }}</el-button>
      <span class="total">共 {{ total }} 条</span>
    </div>

    <div v-if="sel.length" class="batch">
      <span>已选 {{ sel.length }} 项</span>
      <el-select v-model="batch.field" placeholder="批量改字段" style="width: 170px">
        <el-option v-for="f in batchFields" :key="f.key" :label="f.label" :value="f.key" />
      </el-select>
      <el-select v-model="batch.op" style="width: 110px">
        <el-option label="设为 set" value="set" />
        <el-option label="乘以 mul" value="mul" />
        <el-option label="加上 add" value="add" />
      </el-select>
      <el-input-number v-model="batch.value" :controls="false" style="width: 110px" />
      <el-button type="primary" :loading="batchBusy" :disabled="!batch.field || batch.value === undefined || batch.value === null" @click="runBatch">预览并执行</el-button>
      <el-button link @click="sel = []">清空选择</el-button>
    </div>

    <el-table
      v-loading="loading"
      :data="rows"
      size="small"
      height="calc(100vh - 250px)"
      row-class-name="clickable"
      @selection-change="(v) => (sel = v)"
      @row-click="(row, col) => { if (col && col.type !== 'selection') go(row); }"
    >
      <el-table-column type="selection" width="40" />
      <el-table-column label="" width="52">
        <template #default="{ row }">
          <img v-if="row.preview_path" :src="mediaUrl(row.preview_path)" class="ico" loading="lazy" alt="" />
        </template>
      </el-table-column>
      <el-table-column label="Idx" prop="biz_key" width="130" />
      <el-table-column label="名称" prop="name" min-width="150" show-overflow-tooltip />
      <el-table-column label="StdMode" width="110">
        <template #default="{ row }">{{ row.cols?.item_type ?? '—' }}</template>
      </el-table-column>
      <el-table-column label="DC" width="96">
        <template #default="{ row }">{{ pair(row.cols?.min_dc, row.cols?.max_dc) }}</template>
      </el-table-column>
      <el-table-column label="NeedLevel" width="96">
        <template #default="{ row }">{{ row.cols?.required_amount ?? '—' }}</template>
      </el-table-column>
      <el-table-column label="Looks" width="100">
        <template #default="{ row }">{{ looksOf(row) }}</template>
      </el-table-column>
      <el-table-column label="价格" width="90">
        <template #default="{ row }">{{ row.cols?.price ?? '—' }}</template>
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

    <AssetCreateDialog v-model="createOpen" :category="category" @created="onCreated" />

    <el-dialog v-model="batchOpen" title="批量修改结果" width="620px">
      <div class="hint">已修改 {{ batchResult.updated }} 条，跳过 {{ batchResult.skipped.length }} 条（只改库内草稿，需到「系统 → 发布回写」确认 diff 后才会写回源文件）</div>
      <el-table :data="batchResult.preview" size="small" max-height="360" style="margin-top: 8px">
        <el-table-column label="名称" prop="name" min-width="120" show-overflow-tooltip />
        <el-table-column label="旧值" prop="old" width="100" />
        <el-table-column label="新值" prop="new" width="100" />
      </el-table>
      <el-table v-if="batchResult.skipped.length" :data="batchResult.skipped" size="small" max-height="160" style="margin-top: 8px">
        <el-table-column label="跳过" prop="biz_key" width="140" />
        <el-table-column label="原因" prop="reason" />
      </el-table>
    </el-dialog>
  </div>
</template>

<script setup>
import { onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { api, qs, mediaUrl } from '../api.js';
import AssetCreateDialog from '../components/AssetCreateDialog.vue';

const router = useRouter();
const createOpen = ref(false);
const route = useRoute();
// A1：列表 / 详情组件被 /items 与 /original-items 共用，分类与返回路径由路由 meta 决定
const category = String(route.meta.category || 'item');
const listPath = route.meta.listPath || '/items';
const rows = ref([]);
const total = ref(0);
const page = ref(1);
const limit = ref(50);
const loading = ref(false);
const q = ref(String(route.query.q || ''));
const tab = ref('');
const stdMode = ref('');
const lvMin = ref(undefined);
const lvMax = ref(undefined);
const sel = ref([]);
const stdModes = ref([]);
const batchFields = ref([]);

const tabs = [
  { label: '全部', value: '' },
  { label: '装备', value: 'weapon,armor,helmet,boots,belt,bracelet,ring,amulet' },
  { label: '消耗品', value: 'potion,scroll,consumable,charm,poison' },
  { label: '材料 / 卡牌 / 其他', value: 'material,card,nothing,treasure_map' },
];

const COLS = 'item_id,display_name,item_type,min_dc,max_dc,required_amount,weapon_shape,armor_shape,helmet_shape,poison_shape,price';

function pair(a, b) {
  if (a === undefined || a === null) return b ?? '—';
  return `${a}–${b ?? a}`;
}
function looksOf(row) {
  const c = row.cols || {};
  const t = c.item_type;
  const map = { weapon: c.weapon_shape, armor: c.armor_shape, helmet: c.helmet_shape, poison: c.poison_shape };
  const v = map[t];
  return v === undefined || v === null ? '—' : v;
}

async function load() {
  loading.value = true;
  try {
    const range = {};
    if (lvMin.value !== undefined && lvMin.value !== null) range.required_amount = { ...(range.required_amount || {}), min: lvMin.value };
    if (lvMax.value !== undefined && lvMax.value !== null) range.required_amount = { ...(range.required_amount || {}), max: lvMax.value };
    const d = await api('/assets' + qs({
      category, subtype: tab.value, q: q.value, page: page.value, limit: limit.value, columns: COLS,
      filter: stdMode.value ? JSON.stringify({ item_type: stdMode.value }) : '',
      range: Object.keys(range).length ? JSON.stringify(range) : '',
    }));
    rows.value = d.items;
    total.value = d.total;
  } catch (e) { ElMessage.error(e.message); } finally { loading.value = false; }
}
function reload() { page.value = 1; load(); }
function go(row) { router.push(`${listPath}/${row.id}`); }
function onCreated(asset) {
  reload();
  router.push(`${listPath}/${asset.id}`);
}

const batch = reactive({ field: '', op: 'set', value: undefined });
const batchBusy = ref(false);
const batchOpen = ref(false);
const batchResult = ref({ updated: 0, skipped: [], preview: [] });

async function runBatch() {
  batchBusy.value = true;
  try {
    const r = await api('/assets/batch', { method: 'POST', body: { ids: sel.value.map((x) => x.id), op: batch.op, field: batch.field, value: batch.value } });
    batchResult.value = r;
    batchOpen.value = true;
    await load();
  } catch (e) { ElMessage.error(e.message); } finally { batchBusy.value = false; }
}

watch(() => route.query.q, (v) => { if (v !== undefined && String(v) !== q.value) { q.value = String(v); reload(); } });

onMounted(async () => {
  try {
    const cats = await api('/categories');
    const item = cats.find((c) => c.key === category);
    if (item) {
      const schema = JSON.parse(item.schema_json || '[]');
      const it = schema.find((f) => f.key === 'item_type');
      stdModes.value = (it && it.options) || [];
    }
    const ed = await api(`/categories/${category}/editor`);
    batchFields.value = ed.groups.flatMap((g) => g.fields)
      .filter((f) => !f.readonly && ['int', 'float'].includes(f.type) && !(f.pair && !f.pairLead))
      .map((f) => ({ key: f.key, label: `${f.label}（${f.key}）` }));
  } catch (e) { /* 忽略 */ }
  load();
});
</script>

<style scoped>
.bar { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; background: var(--bg-card); padding: 10px 12px; border-radius: 6px; margin-bottom: 10px; }
.lbl { color: var(--text-secondary); font-size: 13px; }
.dash { color: var(--text-secondary); }
.total { margin-left: auto; color: var(--text-secondary); font-size: 12px; }
.batch { display: flex; gap: 8px; align-items: center; background: var(--bg-tertiary); border: 1px solid var(--border); padding: 8px 12px; border-radius: 6px; margin-bottom: 10px; font-size: 13px; }
.ico { width: 32px; height: 32px; object-fit: contain; image-rendering: pixelated; vertical-align: middle; }
.pager { display: flex; justify-content: flex-end; margin-top: 10px; }
.hint { color: var(--text-secondary); font-size: 12px; }
:deep(.clickable) { cursor: pointer; }
</style>
