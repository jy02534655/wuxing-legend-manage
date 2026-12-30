<template>
  <div class="page">
    <div class="bar">
      <el-button type="primary" :loading="loading" aria-label="刷新存档列表" @click="load">刷新</el-button>
      <el-button type="success" @click="importOpen = true">导入存档</el-button>
      <span class="total">共 {{ rows.length }} 个角色档</span>
      <span class="hint">存档目录：{{ dir }}</span>
    </div>

    <el-table :data="rows" size="small" height="calc(100vh - 220px)">
      <el-table-column label="角色" min-width="160" show-overflow-tooltip>
        <template #default="{ row }">
          {{ row.name }} <span class="sub">{{ row.file }}</span>
        </template>
      </el-table-column>
      <el-table-column label="等级" width="70">
        <template #default="{ row }">{{ row.level ?? '—' }}</template>
      </el-table-column>
      <el-table-column label="职业" width="90">
        <template #default="{ row }">{{ row.char_class || '—' }}</template>
      </el-table-column>
      <el-table-column label="金币" width="90">
        <template #default="{ row }">{{ row.gold ?? '—' }}</template>
      </el-table-column>
      <el-table-column label="地图" width="110">
        <template #default="{ row }">{{ row.map_id || '—' }}</template>
      </el-table-column>
      <el-table-column label="版本" width="70">
        <template #default="{ row }">{{ row.save_version ?? '—' }}</template>
      </el-table-column>
      <el-table-column label="存档时间" width="170">
        <template #default="{ row }">{{ row.updated_at || '—' }}</template>
      </el-table-column>
      <el-table-column label="状态" width="80">
        <template #default="{ row }">
          <el-tag v-if="row.error" size="small" type="danger">损坏</el-tag>
          <el-tag v-else size="small" type="success">正常</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="300">
        <template #default="{ row }">
          <el-button link type="primary" size="small" @click="openDetail(row)">详情</el-button>
          <el-button link type="primary" size="small" @click="doBackup(row)">备份</el-button>
          <el-button link type="primary" size="small" @click="doExport(row)">导出</el-button>
          <el-button link type="primary" size="small" @click="openBackups(row)">恢复</el-button>
          <el-button link type="danger" size="small" @click="doDelete(row)">删除</el-button>
        </template>
      </el-table-column>
    </el-table>

    <!-- 详情：只读展示背包 / 装备 / 任务 / 成就 / 图鉴 -->
    <el-dialog v-model="detailOpen" :title="`${detail?.summary?.name || ''}（${detail?.file || ''}）`" width="860px">
      <div v-if="detail" v-loading="detailLoading">
        <el-descriptions :column="3" border size="small">
          <el-descriptions-item label="等级">{{ detail.summary.level ?? '—' }}</el-descriptions-item>
          <el-descriptions-item label="职业">{{ detail.summary.char_class || '—' }}</el-descriptions-item>
          <el-descriptions-item label="金币">{{ detail.summary.gold ?? '—' }}</el-descriptions-item>
          <el-descriptions-item label="地图">{{ detail.summary.map_id || '—' }}</el-descriptions-item>
          <el-descriptions-item label="世界日">{{ detail.summary.world_day ?? '—' }}</el-descriptions-item>
          <el-descriptions-item label="save_version">{{ detail.summary.save_version ?? '—' }}</el-descriptions-item>
        </el-descriptions>
        <el-tabs style="margin-top: 12px">
          <el-tab-pane label="装备">
            <pre class="mono">{{ JSON.stringify(detail.sections.equipment, null, 1) || '{}' }}</pre>
          </el-tab-pane>
          <el-tab-pane label="背包">
            <pre class="mono">{{ JSON.stringify(detail.sections.inventory, null, 1) || '{}' }}</pre>
          </el-tab-pane>
          <el-tab-pane label="任务">
            <div class="kv">进行中 {{ Object.keys(detail.sections.quests).length }} 项</div>
            <pre class="mono">{{ JSON.stringify(detail.sections.quests, null, 1) }}</pre>
          </el-tab-pane>
          <el-tab-pane label="成就 / 图鉴">
            <div class="kv">
              成就解锁 {{ detail.sections.collection.achievements.unlocked }} · 已领取 {{ detail.sections.collection.achievements.claimed }}
              ｜ 图鉴解锁 {{ detail.sections.collection.codex.unlocked }}
            </div>
            <pre class="mono">{{ JSON.stringify({ achievements: detail.sections.collection.achievements, codex: detail.sections.collection.codex }, null, 1) }}</pre>
          </el-tab-pane>
        </el-tabs>
      </div>
    </el-dialog>

    <!-- 恢复：从备份列表选 -->
    <el-dialog v-model="backupOpen" :title="`恢复备份 — ${backupRow?.file || ''}`" width="600px">
      <div v-loading="backupLoading">
        <el-alert type="warning" :closable="false" show-icon style="margin-bottom: 8px"
          title="恢复到所选台账备份会覆盖当前存档（写前自动备份当前档到 .bak 与台账备份目录）；点击「还原」后会展示差异摘要并二次确认。" />
        <div v-if="backupRow" class="sub" style="margin-bottom: 8px">
          当前档：等级 {{ backupRow.level ?? '—' }} · 金币 {{ backupRow.gold ?? '—' }} · 地图 {{ backupRow.map_id || '—' }} · 版本 v{{ backupRow.save_version ?? '—' }} · {{ backupRow.size ?? '—' }} B
        </div>
        <el-empty v-if="!backups.length" description="暂无备份" />
        <el-table :data="backups" size="small">
          <el-table-column label="备份目录" prop="dir" min-width="220" />
          <el-table-column label="时间" width="170">
            <template #default="{ row }">{{ row.mtime }}</template>
          </el-table-column>
          <el-table-column label="大小" width="90">
            <template #default="{ row }">{{ row.size }}</template>
          </el-table-column>
          <el-table-column label="" width="90">
            <template #default="{ row }">
              <el-button link type="primary" size="small" @click="doRestore(row)">还原</el-button>
            </template>
          </el-table-column>
        </el-table>
        <div class="hint">还原会先自动备份当前档，再写回所选备份内容；接口仅返回备份大小/时间，字段差异按可读元数据展示，不伪造备份内坐标。</div>
      </div>
    </el-dialog>

    <!-- 导入 -->
    <el-dialog v-model="importOpen" title="导入存档" width="640px">
      <el-form label-width="110px">
        <el-form-item label="存档文件名">
          <el-input v-model="importFile" placeholder="char_xxx.sav（只允许 char_*.sav）" />
        </el-form-item>
        <el-form-item label="JSON 内容">
          <el-input v-model="importContent" type="textarea" :rows="12" placeholder="粘贴存档 JSON（需含 save_version）" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="importOpen = false">取消</el-button>
        <el-button type="primary" :loading="importing" @click="doImport">导入（覆盖前自动备份）</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { onMounted, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api } from '../api.js';
import { authHeaders } from '../lib/session.js';
import { trapFocus, saveFocus, restoreFocus, ariaLiveAnnounce } from '../lib/a11yFocus.js';

// <pure-helpers>
function numOrDash(v) {
  return v === null || v === undefined || v === '' ? '—' : String(v);
}

// 存档档位摘要行（当前档 / 带 summary 的备份都可比较）
function saveSummaryRows(s) {
  const x = s || {};
  return [
    { field: '等级', value: numOrDash(x.level) },
    { field: '职业', value: numOrDash(x.char_class) },
    { field: '金币', value: numOrDash(x.gold) },
    { field: '地图', value: numOrDash(x.map_id) },
    { field: '世界日', value: numOrDash(x.world_day) },
    { field: 'save_version', value: numOrDash(x.save_version) },
    { field: '大小', value: x.size !== undefined && x.size !== null ? `${x.size} B` : '—' },
    { field: '时间', value: numOrDash(x.updated_at) },
  ];
}

// 当前档 ↔ 目标备份的差异摘要：备份带 summary 时做字段级对比；否则仅比较 size / mtime，不伪造字段差异
function diffSaveSummary(current, backup) {
  const cur = current || {};
  const bak = backup || {};
  const items = [];
  const bsum = bak.summary && typeof bak.summary === 'object' ? bak.summary : null;
  if (bsum) {
    const labels = { level: '等级', char_class: '职业', gold: '金币', map_id: '地图', world_day: '世界日', save_version: 'save_version' };
    for (const f of ['level', 'char_class', 'gold', 'map_id', 'world_day', 'save_version']) {
      const a = cur[f] === undefined ? null : cur[f];
      const b = bsum[f] === undefined ? null : bsum[f];
      items.push({
        field: f,
        label: labels[f] || f,
        current: a === null ? '—' : String(a),
        target: b === null ? '—' : String(b),
        changed: JSON.stringify(a) !== JSON.stringify(b),
      });
    }
  }
  const curSize = cur.size !== undefined && cur.size !== null ? Number(cur.size) : null;
  const bakSize = bak.size !== undefined && bak.size !== null ? Number(bak.size) : null;
  items.push({
    field: 'size',
    current: curSize === null ? '—' : `${curSize} B`,
    target: bakSize === null ? '—' : `${bakSize} B`,
    changed: curSize !== null && bakSize !== null && curSize !== bakSize,
  });
  if (cur.updated_at || bak.mtime) {
    items.push({
      field: 'time',
      current: cur.updated_at || '—',
      target: bak.mtime || '—',
      changed: !!(cur.updated_at && bak.mtime && String(cur.updated_at) !== String(bak.mtime)),
    });
  }
  return { items, hasBackupSummary: !!bsum };
}

function buildBackupConfirmText(current, latest) {
  const cur = current || {};
  const lines = [`备份存档：${cur.file || '—'}（${cur.name || '未命名'}）`];
  lines.push(`当前档：等级 ${numOrDash(cur.level)} · 金币 ${numOrDash(cur.gold)} · 地图 ${numOrDash(cur.map_id)} · v${numOrDash(cur.save_version)} · ${cur.size ?? '—'} B`);
  if (latest) {
    lines.push(`最近备份：${latest.dir || '—'}（${latest.mtime || '—'}，${latest.size ?? '—'} B）`);
    if (cur.size !== undefined && cur.size !== null && latest.size !== undefined && latest.size !== null) {
      const delta = Number(cur.size) - Number(latest.size);
      const deltaText = delta === 0 ? '0 B' : `${delta > 0 ? '+' : ''}${delta} B`;
      lines.push(`与最近备份大小差：${deltaText}`);
    }
  } else {
    lines.push('当前尚无台账备份，本次将创建首个备份。');
  }
  lines.push('备份只读取当前档生成 .bak 与台账快照，不改变当前存档内容。确认备份？');
  return lines.join('\n');
}

function buildRestoreConfirmText(current, backup) {
  const cur = current || {};
  const bak = backup || {};
  const lines = [`恢复备份：${bak.dir || '—'} → ${cur.file || '—'}`];
  lines.push(`当前档：等级 ${numOrDash(cur.level)} · 金币 ${numOrDash(cur.gold)} · 地图 ${numOrDash(cur.map_id)} · v${numOrDash(cur.save_version)} · ${cur.size ?? '—'} B`);
  lines.push(`目标备份：时间 ${bak.mtime || '—'} · 大小 ${bak.size ?? '—'} B`);
  const diff = diffSaveSummary(cur, bak);
  for (const it of diff.items) {
    lines.push(`· ${it.label || it.field}：${it.current} → ${it.target}${it.changed ? '（有差异）' : '（相同/未变）'}`);
  }
  if (!diff.hasBackupSummary) lines.push('说明：备份列表接口未返回备份内字段摘要（不伪造），字段差异以恢复后内容为准。');
  lines.push('恢复会先自动备份当前档，再原子写回所选备份；此操作不可撤销。确认恢复？');
  return lines.join('\n');
}
// </pure-helpers>

const rows = ref([]);
const dir = ref('');
const loading = ref(false);
const detailOpen = ref(false);
const detail = ref(null);
const detailLoading = ref(false);
const backupOpen = ref(false);
const backupRow = ref(null);
const backups = ref([]);
const backupLoading = ref(false);
const importOpen = ref(false);
const importFile = ref('');
const importContent = ref('');
const importing = ref(false);

let untrap = null;
function trapActiveDialog() {
  saveFocus();
  nextTick(() => {
    const dlg = document.querySelector('.el-dialog');
    if (dlg && !untrap) untrap = trapFocus(dlg);
  });
}
function releaseDialog() {
  if (untrap) { untrap(); untrap = null; }
  restoreFocus();
}
watch([detailOpen, backupOpen, importOpen], ([d, b, i]) => {
  if (d || b || i) trapActiveDialog();
  else releaseDialog();
});

async function load() {
  loading.value = true;
  try {
    const d = await api('/saves');
    rows.value = d.saves || [];
    dir.value = d.dir || '';
  } catch (e) { ElMessage.error(e.message); } finally { loading.value = false; }
}

async function openDetail(row) {
  detailOpen.value = true;
  detailLoading.value = true;
  detail.value = null;
  try { detail.value = await api(`/saves/${encodeURIComponent(row.file)}`); }
  catch (e) { ElMessage.error(e.message); }
  finally { detailLoading.value = false; }
}

async function fetchBackups(file) {
  try {
    const d = await api(`/saves/backups/${encodeURIComponent(file)}`);
    return d.backups || [];
  } catch { return []; }
}

async function doBackup(row) {
  const list = await fetchBackups(row.file);
  const latest = list.length ? list[0] : null;
  try {
    await ElMessageBox.confirm(buildBackupConfirmText(row, latest), '备份存档确认', {
      type: 'info', confirmButtonText: '确认备份', cancelButtonText: '取消',
    });
  } catch { return; }
  try {
    await api(`/saves/${encodeURIComponent(row.file)}/backup`, { method: 'POST' });
    ElMessage.success('已备份（存档目录 .bak + 台账备份目录）');
    load();
  } catch (e) { ElMessage.error(e.message); }
}

async function openBackups(row) {
  backupOpen.value = true;
  backupRow.value = row;
  backupLoading.value = true;
  backups.value = [];
  try { backups.value = await fetchBackups(row.file); }
  catch (e) { ElMessage.error(e.message); }
  finally { backupLoading.value = false; }
}

async function doRestore(bak) {
  let text;
  try {
    text = buildRestoreConfirmText(backupRow.value, bak);
  } catch { text = `把备份 ${bak.dir} 写回 ${backupRow.value.file}？当前档会先自动备份。`; }
  try {
    await ElMessageBox.confirm(text, '恢复存档（二次确认）', {
      type: 'warning', confirmButtonText: '确认覆盖恢复', cancelButtonText: '取消', customClass: 'restore-confirm-box',
    });
  } catch { return; }
  try {
    await api(`/saves/${encodeURIComponent(backupRow.value.file)}/restore`, { method: 'POST', body: { bak_dir: bak.dir } });
    ElMessage.success('已恢复');
    ariaLiveAnnounce('存档已从备份恢复');
    backupOpen.value = false;
    load();
  } catch (e) { ElMessage.error(e.message || '恢复失败'); }
}

async function doExport(row) {
  try {
    const r = await fetch(`/api/saves/${encodeURIComponent(row.file)}/export`, { headers: authHeaders() });
    if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error((j.errors || [])[0]?.message || '导出失败'); }
    const blob = await r.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = row.file; a.click();
    URL.revokeObjectURL(url);
  } catch (e) { ElMessage.error(e.message); }
}

async function doDelete(row) {
  try {
    await ElMessageBox.confirm(`删除存档 ${row.file}？删除前会自动备份。`, '删除存档', { type: 'error', confirmButtonText: '删除' });
    await api(`/saves/${encodeURIComponent(row.file)}`, { method: 'DELETE' });
    ElMessage.success('已删除（自动备份）');
    load();
  } catch (e) { if (e !== 'cancel') ElMessage.error(e.message || '已取消'); }
}

async function doImport() {
  if (!/^char_[A-Za-z0-9_-]+\.sav$/.test(importFile.value || '')) { ElMessage.error('存档文件名必须是 char_*.sav'); return; }
  if (!importContent.value.trim()) { ElMessage.error('请粘贴 JSON 内容'); return; }
  let versionText = '';
  try {
    const parsed = JSON.parse(importContent.value);
    versionText = parsed && parsed.save_version !== undefined ? `（save_version=${parsed.save_version}）` : '（缺少 save_version，将被后端拒绝）';
  } catch {
    ElMessage.error('JSON 内容不是合法 JSON'); return;
  }
  try {
    await ElMessageBox.confirm(`导入存档 ${importFile.value}${versionText}：同名存档若存在会先自动备份再覆盖，确认导入？`, '导入存档确认', {
      type: 'warning', confirmButtonText: '确认导入', cancelButtonText: '取消',
    });
  } catch { return; }
  importing.value = true;
  try {
    const r = await api('/saves/import', { method: 'POST', body: { file: importFile.value, content: importContent.value } });
    ElMessage.success(`已导入 ${r.imported}（v${r.save_version}）`);
    ariaLiveAnnounce(`存档已导入：${r.imported}（v${r.save_version}）`);
    importOpen.value = false;
    importContent.value = '';
    load();
  } catch (e) { ElMessage.error(e.message); }
  finally { importing.value = false; }
}

onMounted(load);
</script>

<style scoped>
.bar { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; background: var(--bg-card); padding: 10px 12px; border-radius: 6px; margin-bottom: 10px; }
.total { margin-left: auto; color: var(--text-secondary); font-size: 12px; }
.hint { color: var(--text-secondary); font-size: 12px; }
.sub { color: var(--text-secondary); font-size: 12px; }
.kv { margin-bottom: 6px; font-size: 13px; }
.mono { max-height: 340px; overflow: auto; background: var(--bg-tertiary); border-radius: 6px; padding: 8px 10px; font-size: 12px; }
</style>
