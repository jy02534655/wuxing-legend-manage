<template>
  <div>
    <!-- 六态占位（AB-PLAN-118 / CX）：加载失败 / 离线 / 无权限 → 可重试；文案统一走 stateModels.STATE_TEXT -->
    <StatePlaceholder
      v-if="loadError"
      :state="errorState"
      size="full"
      :title="errorTitle"
      :error="errorText(loadError)"
      :retry="true"
      @retry="load"
    />
    <div v-else class="config-layout">
    <el-card shadow="never" class="group-nav">
      <div class="group-nav__title">业务分组</div>
      <button type="button" class="group-nav__item" :class="{ active: !group }" @click="group = ''">
        <span class="group-nav__name">全部配置</span>
        <span class="group-nav__count">{{ allItems.length }}</span>
      </button>
      <button
        v-for="g in groupNav"
        :key="g.key"
        type="button"
        class="group-nav__item"
        :class="{ active: group === g.key }"
        :title="`${g.name}（${g.rawKeys.join(', ')}）：${g.description}`"
        @click="group = g.key"
      >
        <span class="group-nav__name">{{ g.name }}</span>
        <span class="group-nav__count">{{ g.count }}</span>
        <span v-if="g.key === UNGROUPED_KEY" class="group-nav__raw">raw: {{ g.rawKeys.join('、') }}</span>
      </button>
    </el-card>

    <div class="config-main">
      <el-card shadow="never" class="bar">
        <div class="row">
          <el-input v-model="q" placeholder="搜索中文名称 / key / 标签 / 说明 / 分组" style="width: 300px" clearable />
          <el-button type="primary" :loading="loading" @click="load">刷新</el-button>
          <el-button v-if="q || group" @click="clearFilters">清空筛选</el-button>
          <span class="total" style="margin-left: auto">显示 {{ items.length }} / 共 {{ allItems.length }} 项</span>
        </div>
      </el-card>

      <el-card shadow="never">
        <el-table :data="items" size="small" height="580" @row-click="open">
          <el-table-column label="配置项（中文名称）" min-width="250" show-overflow-tooltip>
            <template #default="{ row }">
              <div class="name">{{ labelOf(row) }}</div>
              <div class="sub mono">{{ row.key }}</div>
            </template>
          </el-table-column>
          <el-table-column label="说明" min-width="200" show-overflow-tooltip>
            <template #default="{ row }">{{ descriptionOf(row) }}</template>
          </el-table-column>
          <el-table-column label="业务分组" width="140" show-overflow-tooltip>
            <template #default="{ row }">{{ groupInfoOf(row.group_key).name }}</template>
          </el-table-column>
          <el-table-column label="值" min-width="160" show-overflow-tooltip>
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
              <span v-else class="sub">只读</span>
            </template>
          </el-table-column>
          <el-table-column prop="updated_at" label="更新时间" width="170" />
          <el-table-column label="操作" width="90">
            <template #default="{ row }">
              <el-button link type="primary" size="small" @click.stop="openPreview(row)">只读预览</el-button>
            </template>
          </el-table-column>
        </el-table>
      </el-card>
    </div>

    <el-drawer v-model="drawer" :title="current ? labelOf(current) : ''" size="680px">
      <div v-if="current" v-loading="busy">
        <el-alert v-if="!isWritable(current)" type="info" :closable="false" show-icon style="margin-bottom: 8px"
          title="只读预览：该配置项源文件不在发布写回范围（writable=false）；保存仅改台账草稿，不会写回源文件。" />
        <p class="desc">{{ descriptionOf(current) }}<span class="sub"> · {{ groupInfoOf(current.group_key).name }}（{{ current.group_key || '—' }}） · key {{ current.key }} · 类型 {{ current.value_type }} · 当前 v{{ current.version }}<span v-if="current.source_path"> · 源文件 {{ current.source_path }}</span></span></p>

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

        <el-divider content-position="left">只看不编辑（当前值预览）</el-divider>
        <pre class="preview">{{ formatConfigValue(current.value) }}</pre>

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

    <el-dialog v-model="previewOpen" :title="previewRow ? `只读预览 · ${labelOf(previewRow)}` : '只读预览'" width="720px">
      <div v-if="previewRow">
        <el-descriptions :column="2" border size="small">
          <el-descriptions-item label="中文名称">{{ labelOf(previewRow) }}</el-descriptions-item>
          <el-descriptions-item label="key">{{ previewRow.key }}</el-descriptions-item>
          <el-descriptions-item label="业务分组">{{ groupInfoOf(previewRow.group_key).name }}</el-descriptions-item>
          <el-descriptions-item label="分组 raw">{{ previewRow.group_key || '—' }}</el-descriptions-item>
          <el-descriptions-item label="说明" :span="2">{{ descriptionOf(previewRow) }}</el-descriptions-item>
          <el-descriptions-item label="类型">{{ previewRow.value_type || '—' }}</el-descriptions-item>
          <el-descriptions-item label="状态">{{ previewRow.status || '—' }} · v{{ previewRow.version }}</el-descriptions-item>
          <el-descriptions-item label="可发布">{{ previewRow.writable ? sourceTag(previewRow) : '只读（不写回源文件）' }}</el-descriptions-item>
          <el-descriptions-item label="源文件">{{ previewRow.source_path || '（台账内置，无源文件）' }}</el-descriptions-item>
        </el-descriptions>
        <div class="sub" style="margin: 10px 0 4px">当前值（只读）：</div>
        <pre class="preview">{{ formatConfigValue(previewRow.value) }}</pre>
      </div>
      <template #footer>
        <el-button @click="previewOpen = false">关闭</el-button>
      </template>
    </el-dialog>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api } from '../api.js';
import StatePlaceholder from '../components/StatePlaceholder.vue';
import {
  UNGROUPED_KEY, buildGroupNav, groupInfoOf, labelOf, descriptionOf,
} from '../lib/configGroups.js';
import { STATE, STATE_TEXT, stateFromError, errorText } from '../lib/stateModels.js';

// <pure-helpers>
// 可发布口径由后端下发（JSON 配置源 + .tres 数值表），前端不再硬编码清单
const isWritable = (row) => row.writable === true;
const sourceTag = (row) => (String(row.source_path || '').endsWith('.tres') ? 'TRES' : 'JSON');

function filterConfigs(items, filters = {}) {
  const kw = String(filters.q || '').trim().toLowerCase();
  const group = String(filters.group || '').trim();
  return (Array.isArray(items) ? items : []).filter((it) => {
    if (!it) return false;
    if (group && !String(it.group_key || '').startsWith(group)) return false;
    if (kw) {
      const hay = [it.key, it.label, it.description, it.group_key].join(' ').toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });
}

function groupOptionsOf(items) {
  const m = new Map();
  for (const it of items || []) {
    const g = String((it && it.group_key) || '').trim();
    if (!g) continue;
    m.set(g, (m.get(g) || 0) + 1);
  }
  return [...m.entries()].map(([group_key, count]) => ({ group_key, count }))
    .sort((a, b) => b.count - a.count || a.group_key.localeCompare(b.group_key));
}

function formatConfigValue(v) {
  if (v === null || v === undefined) return '（空）';
  if (typeof v === 'string') return v;
  try { return JSON.stringify(v, null, 2); } catch { return String(v); }
}
// </pure-helpers>

const loading = ref(false);
const loadError = ref(null);
const q = ref('');
const group = ref('');
const allItems = ref([]);
const drawer = ref(false);
const current = ref(null);
const history = ref([]);
const busy = ref(false);
const text = ref('');
const num = ref(0);
const flag = ref(false);
const str = ref('');
const previewOpen = ref(false);
const previewRow = ref(null);

const items = computed(() => {
  const base = filterConfigs(allItems.value, { group: group.value === UNGROUPED_KEY ? '' : group.value });
  const scoped = group.value === UNGROUPED_KEY ? base.filter((it) => !groupInfoOf(it.group_key).known) : base;
  const kw = q.value.trim().toLowerCase();
  if (!kw) return scoped;
  // 中文业务组名 / 中文主标签 / 组说明也参与搜索（不改动后端字段）
  const seen = new Set(scoped.map((it) => it.key));
  const cnHits = allItems.value.filter((it) => {
    if (group.value === UNGROUPED_KEY) {
      if (groupInfoOf(it.group_key).known) return false;
    } else if (group.value && !String(it.group_key || '').startsWith(group.value)) return false;
    return [groupInfoOf(it.group_key).name, labelOf(it), descriptionOf(it)].join(' ').toLowerCase().includes(kw);
  });
  for (const it of cnHits) if (!seen.has(it.key)) scoped.push(it);
  return scoped;
});
const groupNav = computed(() => buildGroupNav(allItems.value));
// 六态（AB-PLAN-118 / CX）：403→forbidden / 断网→offline / 5xx→error，统一走 CF stateModels
const errorState = computed(() => (loadError.value ? stateFromError(loadError.value) : STATE.ERROR));
const errorTitle = computed(() => STATE_TEXT[errorState.value] || STATE_TEXT[STATE.ERROR]);

const short = (v) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s && s.length > 80 ? s.slice(0, 80) + '…' : s;
};

function clearFilters() {
  q.value = '';
  group.value = '';
}
function openPreview(row) {
  previewRow.value = row;
  previewOpen.value = true;
}

function resetEdit() {
  if (!current.value) return;
  const v = current.value.value;
  text.value = JSON.stringify(v, null, 2);
  num.value = typeof v === 'number' ? v : 0;
  flag.value = v === true;
  str.value = typeof v === 'string' ? v : '';
}

async function load() {
  loading.value = true;
  loadError.value = null;
  try {
    // 全量加载后在本地按业务组/关键词筛选（配置项 330 条以内；分组导航不会因筛选丢失）
    const d = await api('/configs?limit=500');
    allItems.value = d.items || [];
  } catch (e) { loadError.value = e; ElMessage.error(e.message); } finally { loading.value = false; }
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
.config-layout { display: grid; grid-template-columns: 220px minmax(0, 1fr); gap: 12px; align-items: start; }
.group-nav { padding: 8px; }
.group-nav__title { font-size: 13px; font-weight: 600; padding: 4px 8px 8px; color: var(--text-secondary); }
.group-nav__item { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; width: 100%; text-align: left; border: 0; background: transparent; color: var(--text-primary); padding: 7px 8px; border-radius: 6px; cursor: pointer; font-size: 13px; }
.group-nav__item:hover { background: var(--bg-tertiary); }
.group-nav__item.active { background: var(--accent-soft, rgba(64, 158, 255, 0.12)); color: var(--accent); font-weight: 600; }
.group-nav__name { flex: 1; min-width: 0; }
.group-nav__count { font-size: 11px; color: var(--text-secondary); background: var(--bg-tertiary); border-radius: 8px; padding: 0 6px; }
.group-nav__raw { flex: 1 0 100%; font-size: 11px; color: var(--text-secondary); word-break: break-all; }
.config-main { min-width: 0; }
.bar { margin-bottom: 12px; }
.row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.total { margin-left: auto; color: var(--text-secondary); font-size: 12px; }
.name { font-weight: 500; line-height: 1.4; }
.sub { color: var(--text-secondary); font-size: 12px; font-weight: 400; }
.mono { font-family: Consolas, monospace; font-size: 11px; }
.desc { color: var(--text-secondary); font-size: 13px; margin: 0 0 10px; }
.actions { display: flex; gap: 10px; align-items: center; margin-top: 10px; flex-wrap: wrap; }
.ver { color: var(--text-secondary); font-size: 12px; }
.preview { max-height: 300px; overflow: auto; background: var(--bg-tertiary); border-radius: 6px; padding: 8px 10px; font-size: 12px; white-space: pre-wrap; word-break: break-all; margin: 0; }
@media (max-width: 900px) { .config-layout { grid-template-columns: 1fr; } .group-nav { max-height: 220px; overflow-y: auto; } }
</style>
