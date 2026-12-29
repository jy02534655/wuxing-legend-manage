<template>
  <div>
    <el-card shadow="never" class="bar">
      <div class="row">
        <el-input v-model="q" placeholder="搜索 key / 标签" style="width: 260px" clearable @keyup.enter="load" @clear="load" />
        <el-input v-model="group" placeholder="分组前缀，如 数值/战斗" style="width: 240px" clearable @keyup.enter="load" @clear="load" />
        <el-button type="primary" @click="load">搜索</el-button>
        <span class="total" style="margin-left: auto">共 {{ total }} 项</span>
      </div>
    </el-card>

    <el-card shadow="never">
      <el-table :data="items" size="small" height="580" @row-click="open">
        <el-table-column prop="key" label="key" min-width="260" show-overflow-tooltip />
        <el-table-column prop="group_key" label="分组" width="130" />
        <el-table-column label="值" min-width="170" show-overflow-tooltip>
          <template #default="{ row }">{{ short(row.value) }}</template>
        </el-table-column>
        <el-table-column prop="value_type" label="类型" width="70" />
        <el-table-column label="版本" width="60">
          <template #default="{ row }">v{{ row.version }}</template>
        </el-table-column>
        <el-table-column label="状态" width="80">
          <template #default="{ row }">
            <el-tag v-if="row.status === 'draft'" size="small" type="warning">草稿</el-tag>
            <el-tag v-else size="small" type="success">已发布</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="可发布" width="80">
          <template #default="{ row }">
            <el-tag v-if="isWritable(row)" size="small" type="info">{{ sourceTag(row) }}</el-tag>
            <span v-else class="sub">—</span>
          </template>
        </el-table-column>
        <el-table-column prop="updated_at" label="更新时间" width="170" />
      </el-table>
    </el-card>

    <el-drawer v-model="drawer" :title="current ? current.key : ''" size="680px">
      <div v-if="current" v-loading="busy">
        <p class="desc">{{ current.description || current.label }}<span class="sub"> · 类型 {{ current.value_type }} · 当前 v{{ current.version }}<span v-if="current.source_path"> · 源文件 {{ current.source_path }}</span></span></p>

        <div class="edit">
          <el-input-number v-if="current.value_type === 'int' || current.value_type === 'float'" v-model="num" :controls="false" :step="current.value_type === 'int' ? 1 : 0.1" style="width: 100%" />
          <el-switch v-else-if="current.value_type === 'bool'" v-model="flag" />
          <el-input v-else-if="current.value_type === 'string'" v-model="str" />
          <el-input v-else v-model="text" type="textarea" :rows="14" class="mono" />
        </div>

        <div class="actions">
          <el-button type="primary" :loading="busy" @click="save">保存（草稿）</el-button>
          <el-button @click="resetEdit">还原</el-button>
          <span class="ver">保存后到「系统 → 发布回写」确认 diff 再写回源文件（balance / base_stat / 5 张 .tres 数值表）</span>
        </div>

        <el-divider content-position="left">历史版本（config_history）</el-divider>
        <el-table :data="history" size="small" max-height="320">
          <el-table-column label="版本" width="70">
            <template #default="{ row }">v{{ row.version }}</template>
          </el-table-column>
          <el-table-column label="值" min-width="200" show-overflow-tooltip>
            <template #default="{ row }">{{ short(row.value) }}</template>
          </el-table-column>
          <el-table-column prop="note" label="备注" width="120" show-overflow-tooltip />
          <el-table-column label="时间" width="150">
            <template #default="{ row }">{{ String(row.created_at || '').replace('T', ' ').slice(0, 19) }}</template>
          </el-table-column>
          <el-table-column label="" width="70">
            <template #default="{ row }">
              <el-button link type="primary" size="small" :disabled="row.version === current.version" @click="rollback(row)">回滚</el-button>
            </template>
          </el-table-column>
        </el-table>
        <el-empty v-if="!history.length" :image-size="48" description="还没有历史版本（每次保存会记一条）" />
      </div>
    </el-drawer>
  </div>
</template>

<script setup>
import { onMounted, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api, qs } from '../api.js';

// 可发布口径由后端下发（JSON 配置源 + .tres 数值表），前端不再硬编码清单
const isWritable = (row) => row.writable === true;
const sourceTag = (row) => (String(row.source_path || '').endsWith('.tres') ? 'TRES' : 'JSON');

const q = ref('');
const group = ref('');
const items = ref([]);
const total = ref(0);
const drawer = ref(false);
const current = ref(null);
const history = ref([]);
const busy = ref(false);
const text = ref('');
const num = ref(0);
const flag = ref(false);
const str = ref('');

const short = (v) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s && s.length > 80 ? s.slice(0, 80) + '…' : s;
};

function resetEdit() {
  if (!current.value) return;
  const v = current.value.value;
  text.value = JSON.stringify(v, null, 2);
  num.value = typeof v === 'number' ? v : 0;
  flag.value = v === true;
  str.value = typeof v === 'string' ? v : '';
}

async function load() {
  try {
    const d = await api('/configs' + qs({ q: q.value, group: group.value, limit: 500 }));
    items.value = d.items;
    total.value = d.total;
  } catch (e) { ElMessage.error(e.message); }
}

async function loadHistory(key) {
  try { history.value = await api(`/configs/${encodeURIComponent(key)}/history`); } catch (e) { history.value = []; }
}

async function open(row) {
  try {
    current.value = await api('/configs/' + encodeURIComponent(row.key));
    resetEdit();
    await loadHistory(row.key);
    drawer.value = true;
  } catch (e) { ElMessage.error(e.message); }
}

function readValue() {
  const t = current.value.value_type;
  if (t === 'int' || t === 'float') return { ok: true, value: num.value };
  if (t === 'bool') return { ok: true, value: flag.value };
  if (t === 'string') return { ok: true, value: str.value };
  try { return { ok: true, value: JSON.parse(text.value) }; } catch { return { ok: false }; }
}

async function save() {
  const r = readValue();
  if (!r.ok) { ElMessage.error('不是合法 JSON'); return; }
  busy.value = true;
  try {
    await api('/configs/' + encodeURIComponent(current.value.key), { method: 'PUT', body: { value: r.value, note: 'ui' } });
    ElMessage.success('已保存并记版本');
    current.value = await api('/configs/' + encodeURIComponent(current.value.key));
    resetEdit();
    await loadHistory(current.value.key);
    load();
  } catch (e) { ElMessage.error(e.message); } finally { busy.value = false; }
}

async function rollback(row) {
  try {
    await ElMessageBox.confirm(`把 ${current.value.key} 回滚到 v${row.version}（当前 v${current.value.version}）？会生成一个新版本，历史不丢。`, '回滚确认', { type: 'warning' });
  } catch { return; }
  busy.value = true;
  try {
    await api(`/configs/${encodeURIComponent(current.value.key)}/rollback`, { method: 'POST', body: { version: row.version } });
    ElMessage.success(`已回滚到 v${row.version}`);
    current.value = await api('/configs/' + encodeURIComponent(current.value.key));
    resetEdit();
    await loadHistory(current.value.key);
    load();
  } catch (e) { ElMessage.error(e.message); } finally { busy.value = false; }
}

onMounted(load);
</script>

<style scoped>
.bar { margin-bottom: 12px; }
.row { display: flex; gap: 10px; align-items: center; }
.total { margin-left: auto; color: var(--text-secondary); font-size: 12px; }
.sub { color: var(--text-secondary); font-size: 12px; font-weight: 400; }
.desc { color: var(--text-secondary); font-size: 13px; margin: 0 0 10px; }
.actions { display: flex; gap: 10px; align-items: center; margin-top: 10px; }
.ver { color: var(--text-secondary); font-size: 12px; }
.mono :deep(textarea) { font-family: Consolas, monospace; font-size: 12px; }
</style>
