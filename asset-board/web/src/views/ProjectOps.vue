<template>
  <div class="ops-layout">
    <el-card shadow="never" class="ops-bar">
      <div class="row">
        <span class="ops-label">源项目</span>
        <el-select v-model="fromId" placeholder="选择源项目" filterable size="small" style="width: 220px" @change="onFromChange">
          <el-option v-for="p in projects" :key="p.id" :label="`${p.name}（${p.id}）`" :value="p.id" />
        </el-select>
        <span class="ops-label">目标项目</span>
        <el-select v-model="toId" placeholder="选择目标项目" filterable size="small" style="width: 220px" @change="onToChange">
          <el-option v-for="p in projects" :key="p.id" :label="`${p.name}（${p.id}）`" :value="p.id" />
        </el-select>
        <el-input v-model="category" placeholder="分类（留空=全部）" size="small" style="width: 160px" clearable />
        <el-button type="primary" size="small" :loading="comparing" @click="doCompare">预演比对</el-button>
        <el-button size="small" :disabled="!fromId || !toId || fromId === toId" @click="reloadProjects">刷新项目</el-button>
      </div>
      <div v-if="fromId === toId && (fromId || toId)" class="ops-warn">源与目标不能相同</div>
    </el-card>

    <el-card shadow="never" v-if="summary" class="ops-summary">
      <div class="ops-summary__line">
        <el-tag size="small">{{ fromName }}</el-tag>
        <span class="ops-arrow">→</span>
        <el-tag size="small" type="success">{{ toName }}</el-tag>
        <span class="ops-summary__stats">
          分类 {{ summary.categories }} · 目标缺失 {{ summary.only_from_total }} · 字段不一致 {{ summary.changed_total }} · 迁移候选 {{ summary.migrate_candidate_total }}
        </span>
      </div>
    </el-card>

    <el-card shadow="never" v-if="summary" class="ops-diff">
      <ProjectDiffPanel :aligned="aligned" :summary="summary" @export="onExport" />
    </el-card>

    <el-card shadow="never" class="ops-clone">
      <div class="ops-clone__title">克隆到新沙盒（源只读，写前自动快照）</div>
      <div class="row">
        <el-input v-model="sandboxName" placeholder="沙盒项目名" size="small" style="width: 220px" />
        <el-select v-model="selectedCats" multiple placeholder="选择要克隆的分类" size="small" style="width: 360px" :disabled="!categoriesForClone.length">
          <el-option v-for="c in categoriesForClone" :key="c" :label="c" :value="c" />
        </el-select>
        <el-button type="primary" size="small" :loading="cloning" :disabled="!canClone" @click="doClone">确认克隆</el-button>
      </div>
      <div v-if="!categoriesForClone.length" class="ops-warn">请先「预演比对」以加载分类清单</div>

      <el-alert v-if="cloneResult" :type="cloneResult.success ? 'success' : 'error'" :closable="false" show-icon style="margin-top: 10px">
        <div v-if="cloneResult.success">
          已创建沙盒「{{ cloneResult.sandbox.name }}」（{{ cloneResult.sandbox.id }}）<br />
          资产 {{ cloneResult.assets.copied }} 条 / 配置 {{ cloneResult.configs.copied }} 条<br />
          写前快照：<span class="mono">{{ cloneResult.snapshot.path }}</span>
        </div>
        <div v-else>{{ cloneResult.message }}</div>
      </el-alert>
    </el-card>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { api, qs } from '../api.js';
import { buildProjectDiff } from '../lib/projectDiff.js';
import ProjectDiffPanel from '../components/ProjectDiffPanel.vue';

const projects = ref([]);
const fromId = ref('');
const toId = ref('');
const category = ref('');
const comparing = ref(false);
const summary = ref(null);
const aligned = ref([]);
const candidates = ref([]);
const csvText = ref('');
const jsonText = ref('');

const sandboxName = ref('');
const selectedCats = ref([]);
const cloning = ref(false);
const cloneResult = ref(null);

const fromName = computed(() => projects.value.find((p) => p.id === fromId.value)?.name || fromId.value);
const toName = computed(() => projects.value.find((p) => p.id === toId.value)?.name || toId.value);
const categoriesForClone = computed(() => {
  const set = new Set();
  for (const c of aligned.value || []) {
    if (c.only_from.length || c.changed.length) set.add(c.category);
  }
  return [...set].sort();
});
const canClone = computed(() => !!sandboxName.value.trim() && selectedCats.value.length > 0 && !!fromId.value);

async function reloadProjects() {
  try {
    const d = await api('/project-ops/status');
    projects.value = d.projects || [];
    if (!fromId.value && projects.value.length) fromId.value = projects.value[0].id;
  } catch (e) { ElMessage.error(e.message); }
}

function onFromChange() { summary.value = null; aligned.value = []; }
function onToChange() { summary.value = null; aligned.value = []; }

async function doCompare() {
  if (!fromId.value || !toId.value) { ElMessage.warning('请选择源与目标项目'); return; }
  if (fromId.value === toId.value) { ElMessage.warning('源与目标不能相同'); return; }
  comparing.value = true;
  try {
    const d = await api('/project-ops/compare' + qs({ from: fromId.value, to: toId.value, category: category.value }));
    const built = buildProjectDiff(d);
    aligned.value = built.aligned;
    summary.value = built.summary;
    candidates.value = built.candidates;
    csvText.value = built.csv;
    jsonText.value = built.json;
    if (!sandboxName.value.trim()) sandboxName.value = `克隆自${fromName.value}-${toName.value}`;
    selectedCats.value = categoriesForClone.value.slice(0, 10);
  } catch (e) { ElMessage.error(e.message); } finally { comparing.value = false; }
}

function onExport(kind) {
  const text = kind === 'csv' ? csvText.value : jsonText.value;
  if (!text) { ElMessage.warning('暂无可导出内容'); return; }
  try {
    const blob = new Blob([text], { type: kind === 'csv' ? 'text/csv;charset=utf-8' : 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `project-diff.${kind}`;
    a.click();
    URL.revokeObjectURL(url);
  } catch { ElMessage.error('导出失败'); }
}

async function doClone() {
  if (!canClone.value) { ElMessage.warning('请填写沙盒名并选择分类'); return; }
  cloning.value = true;
  cloneResult.value = null;
  try {
    const d = await api('/project-ops/clone', {
      method: 'POST',
      body: {
        from: fromId.value,
        name: sandboxName.value.trim(),
        categories: selectedCats.value,
        client_request_id: `ops-clone-${Date.now()}`,
      },
    });
    cloneResult.value = { success: true, ...d };
    ElMessage.success('克隆完成（沙盒已建，写前快照已生成）');
  } catch (e) {
    cloneResult.value = { success: false, message: e.message };
  } finally { cloning.value = false; }
}

onMounted(reloadProjects);
</script>

<style scoped>
.ops-layout { display: flex; flex-direction: column; gap: 12px; }
.ops-bar .row, .ops-clone .row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.ops-label { font-size: 13px; color: var(--text-secondary); }
.ops-arrow { margin: 0 8px; color: var(--accent); font-weight: 700; }
.ops-warn { color: var(--danger); font-size: 12px; margin-top: 8px; }
.ops-summary__line { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.ops-summary__stats { margin-left: auto; font-size: 13px; color: var(--text-secondary); }
.ops-clone__title { font-size: 14px; font-weight: 600; margin-bottom: 10px; }
.mono { font-family: Consolas, monospace; font-size: 12px; word-break: break-all; }
</style>
