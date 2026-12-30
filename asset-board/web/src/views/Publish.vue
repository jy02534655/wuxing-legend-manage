<template>
  <div>
    <el-card shadow="never" class="mb">
      <el-alert v-if="assetScope" type="info" :closable="false" show-icon style="margin-bottom: 10px" :title="`仅处理单个资产：${assetScope}（来自详情弹窗「去发布」）`">
        <el-button size="small" link type="primary" @click="clearScope">清除范围，查看全部 diff</el-button>
      </el-alert>
      <div class="row">
        <el-button type="primary" @click="load">刷新 diff</el-button>
        <el-button type="success" :disabled="!diff || diff.total_changes === 0" :loading="publishing" @click="publishAll">{{ assetScope ? '发布该资产' : '发布全部' }}（{{ diff ? diff.total_changes : 0 }} 处变更）</el-button>
        <span class="hint">发布 = 备份原文件 → 原子替换 → 更新哈希 → 记 publish_job / change_log</span>
      </div>
      <el-alert v-if="diff && diff.blocked.length" type="warning" :closable="false" style="margin-top: 10px"
        :title="`.tres 分类（${[...new Set(diff.blocked.map((b) => b.category))].join('、')}）P1 阶段禁止写回，已跳过`" show-icon />
    </el-card>

    <el-alert v-if="failedJob" type="error" :closable="false" show-icon class="mb"
      :title="`发布后回归未通过（job ${failedJob.id}）：退出码 ${failedJob.verify.exit_code ?? '?'}${failedJob.verify.timed_out ? '（超时）' : ''}`">
      <div class="row">
        <el-button size="small" type="danger" @click="rollback(failedJob)">一键回滚</el-button>
        <el-button size="small" @click="reverify(failedJob)">重跑回归</el-button>
        <span class="hint">{{ failedJob.verify.reason || '场景 / 断言失败' }}<span v-if="failedJob.verify.report_path"> · 报告：{{ failedJob.verify.report_path }}</span></span>
      </div>
    </el-alert>

    <el-card v-if="removed.count" shadow="never" class="mb">
      <template #header>
        <div class="row">
          <b>源文件中已删除的条目</b>
          <el-tag size="small" type="warning">{{ removed.count }} 条</el-tag>
          <div class="row" style="margin-left: auto">
            <span class="hint">默认不写回</span>
            <el-switch v-model="allowRestore" active-text="允许写回这些条目" />
          </div>
        </div>
      </template>
      <el-alert type="warning" :closable="false" show-icon style="margin-bottom: 8px"
        title="这些条目在源文件里已经不存在（源文件在台账之外被改过）。默认不会写回；打开开关并在发布确认框里再确认一次，才会写回源文件。" />
      <el-table :data="removed.items" size="small">
        <el-table-column label="资产" width="200">
          <template #default="{ row }"><b>{{ row.name }}</b><div class="sub">{{ row.biz_key }}</div></template>
        </el-table-column>
        <el-table-column label="分类" prop="category" width="120" />
        <el-table-column label="源文件" prop="source_path" min-width="200" show-overflow-tooltip />
        <el-table-column label="原因" prop="reason" min-width="260" show-overflow-tooltip />
      </el-table>
    </el-card>

    <template v-for="f in (diff ? diff.files : [])" :key="f.path">
    <el-card shadow="never" class="mb">
      <template #header>
        <div class="row">
          <b>{{ f.path }}</b>
          <el-tag size="small" type="warning">{{ f.changes.length }} 个资产有变更</el-tag>
          <el-button size="small" type="primary" style="margin-left: auto" @click="publishOne(f.changes.map((c) => c.asset_id))">只发布本文件</el-button>
        </div>
      </template>
      <el-table :data="f.changes" size="small">
        <el-table-column label="资产" width="200">
          <template #default="{ row }"><b>{{ row.name }}</b><div class="sub">{{ row.biz_key }}<span v-if="row.is_new">（新增）</span></div></template>
        </el-table-column>
        <el-table-column label="字段" width="150">
          <template #default="{ row }"><span v-for="c in row.changes" :key="c.field" class="chg-field">{{ c.label }}</span></template>
        </el-table-column>
        <el-table-column label="旧值 → 新值">
          <template #default="{ row }">
            <div v-for="c in row.changes" :key="c.field" class="chg">
              <span class="old">{{ fmt(c.old) }}</span><span class="arrow">→</span><span class="new">{{ fmt(c.new) }}</span>
              <span class="sub" style="margin-left: 6px">({{ c.field }})</span>
            </div>
          </template>
        </el-table-column>
      </el-table>
    </el-card>
    </template>

    <el-card v-if="diff && diff.total_changes === 0" shadow="never" class="mb">
      <el-empty description="没有待发布的变更（改完数据后点「刷新 diff」）" />
    </el-card>

    <el-card shadow="never" header="发布记录 / 回滚">
      <el-table :data="jobs" size="small" max-height="520">
        <el-table-column type="expand" width="36">
          <template #default="{ row }">
            <div v-if="row.type === 'publish'" class="rep">
              <div class="row"><span class="hint">命令：</span><code>{{ row.verify_cmd || '—' }}</code></div>
              <div class="row"><span class="hint">场景：</span>{{ (row.verify.scenarios || []).join(', ') || '—' }}<span class="hint" style="margin-left: 8px">退出码 {{ row.verify.exit_code ?? '—' }} · 耗时 {{ row.verify.duration_ms ?? '—' }} ms</span></div>
              <div class="row" v-if="row.verify.report_path"><span class="hint">报告：</span>{{ row.verify.report_path }}</div>
              <div class="row" v-if="row.verify.reason"><span class="hint">说明：</span>{{ row.verify.reason }}</div>
              <pre v-if="row.verify.stdout_tail" class="tail">{{ row.verify.stdout_tail }}</pre>
            </div>
            <div v-else class="hint">导入任务（不做回归）</div>
          </template>
        </el-table-column>
        <el-table-column prop="created_at" label="时间" width="190" />
        <el-table-column prop="id" label="job" width="160" show-overflow-tooltip />
        <el-table-column label="统计" min-width="230">
          <template #default="{ row }">{{ statsText(row.stats, row.type) }}</template>
        </el-table-column>
        <el-table-column prop="status" label="状态" width="100">
          <template #default="{ row }"><el-tag :type="row.status === 'done' ? 'success' : row.status === 'rolled_back' ? 'warning' : 'info'" size="small">{{ row.status }}</el-tag></template>
        </el-table-column>
        <el-table-column label="回归" width="100">
          <template #default="{ row }">
            <template v-if="row.type === 'publish'">
              <el-tag v-if="row.verify_status === 'passed'" size="small" type="success">passed</el-tag>
              <el-tag v-else-if="row.verify_status === 'failed'" size="small" type="danger">failed</el-tag>
              <el-tag v-else-if="row.verify_status === 'running'" size="small" type="primary">running</el-tag>
              <el-tag v-else-if="row.verify_status === 'skipped'" size="small" type="info">skipped</el-tag>
              <el-tag v-else size="small" type="info">{{ row.verify_status }}</el-tag>
            </template>
            <span v-else class="hint">—</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="160">
          <template #default="{ row }">
            <el-button v-if="row.type === 'publish' && row.status === 'done'" size="small" type="warning" link @click="rollback(row)">回滚</el-button>
            <el-button v-if="row.type === 'publish'" size="small" type="primary" link :loading="verifying === row.id" @click="reverify(row)">重跑回归</el-button>
          </template>
        </el-table-column>
      </el-table>
    </el-card>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api } from '../api.js';
import { summarizeRemoved, removedConfirmText, buildPublishScope } from '../lib/publishScope.js';
import { formatJobStats } from '../lib/publishStats.js';

const route = useRoute();
const router = useRouter();
const assetScope = computed(() => String(route.query.asset || '').trim());
const diff = ref(null);
const jobs = ref([]);
// 源文件中已删除的条目：默认不写回，用户显式打开开关并二次确认才写回（AB-024）
const allowRestore = ref(false);
const removed = computed(() => summarizeRemoved(diff.value ? diff.value.removed_in_source : null));
const publishing = ref(false);
const verifying = ref('');

// 最近一次「已发布但回归失败」的任务：红色横幅 + 一键回滚（§6.7）
const failedJob = computed(() => jobs.value.find((j) => j.type === 'publish' && j.status === 'done' && j.verify_status === 'failed'));

let pollTimer = null;
function pollVerify() {
  clearTimeout(pollTimer);
  let n = 0;
  const tick = async () => {
    const running = jobs.value.some((j) => j.type === 'publish' && ['pending', 'running'].includes(j.verify_status));
    if (!running || n++ > 60) return;
    pollTimer = setTimeout(async () => {
      try { jobs.value = await api('/publish/jobs'); } catch { /* 忽略轮询失败 */ }
      tick();
    }, 1500);
  };
  tick();
}

async function reverify(row) {
  verifying.value = row.id;
  try {
    const r = await api(`/publish/${row.id}/verify`, { method: 'POST', body: {} });
    const why = r.verify_report && r.verify_report.reason ? `（${r.verify_report.reason}）` : '';
    ElMessage({ type: r.verify_status === 'passed' ? 'success' : r.verify_status === 'failed' ? 'error' : 'info', message: `回归结果：${r.verify_status}${why}` });
    await load();
  } catch (e) { ElMessage.error(e.message); } finally { verifying.value = ''; }
}

const fmt = (v) => {
  if (v === null || v === undefined) return '（空）';
  if (typeof v === 'string') return v.length > 60 ? v.slice(0, 60) + '…' : v;
  const s = JSON.stringify(v);
  return s && s.length > 60 ? s.slice(0, 60) + '…' : s;
};

// AB-030：导入记录 stats.assets 是对象 {inserted,updated,unchanged}，changes 可能是数字/数组/对象；
// 统一由 publishStats.formatJobStats 语义化渲染，绝不把对象直接拼成 JSON 串。
function statsText(stats, type) {
  const s = stats || {};
  const hasAny = ['files', 'assets', 'changes'].some((k) => s[k] !== undefined && s[k] !== null);
  if (!hasAny) return type === 'import' ? '导入任务（无统计）' : '—';
  return formatJobStats(s);
}

function clearScope() {
  const q = { ...route.query };
  delete q.asset;
  router.replace({ path: '/system/publish', query: q });
}

async function load() {
  try {
    const body = assetScope.value ? { asset_ids: [assetScope.value] } : {};
    diff.value = await api('/publish/diff', { method: 'POST', body });
    jobs.value = await api('/publish/jobs');
  } catch (e) { ElMessage.error(e.message); }
}

async function doPublish(scope, label) {
  // 打开「允许写回」开关时额外再确认一次被恢复的条目，避免误点直接改源文件
  if (removed.value.count && allowRestore.value) {
    try {
      await ElMessageBox.confirm(removedConfirmText(removed.value), '恢复源文件中已删除的条目', { type: 'warning', confirmButtonText: '确认写回', cancelButtonText: '取消' });
    } catch { return; }
  }
  try {
    await ElMessageBox.confirm(`${label}：共 ${diff.value.total_changes} 处变更将写回源文件（写前自动备份，可回滚）。确认发布？`, '发布确认', { type: 'warning', confirmButtonText: '确认发布', cancelButtonText: '取消' });
  } catch { return; }
  publishing.value = true;
  try {
    const r = await api('/publish', { method: 'POST', body: buildPublishScope({ ...scope, allowRestore: allowRestore.value }) });
    if (!r.job_id) ElMessage.warning(r.message || '没有可发布的变更');
    else ElMessage.success(`发布成功：${r.stats.files} 个文件 / ${r.stats.changes} 处变更，job ${r.job_id}`);
    await load();
    pollVerify();
  } catch (e) { ElMessage.error(e.message); } finally { publishing.value = false; }
}

function publishAll() {
  if (assetScope.value) return doPublish({ asset_ids: [assetScope.value] }, '发布该资产');
  return doPublish({}, '发布全部');
}
function publishOne(ids) { return doPublish({ asset_ids: ids }, '发布本文件'); }

async function rollback(row) {
  try {
    await ElMessageBox.confirm(`回滚到 ${row.created_at} 发布前的文件版本？`, '回滚确认', { type: 'warning' });
    const r = await api(`/publish/${row.id}/rollback`, { method: 'POST', body: {} });
    ElMessage.success(`已恢复 ${r.restored.length} 个文件`);
    await load();
  } catch (e) { if (e !== 'cancel') ElMessage.error(e.message || String(e)); }
}

onMounted(load);
</script>

<style scoped>
.mb { margin-bottom: 12px; }
.row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.hint { color: var(--text-secondary); font-size: 12px; }
.sub { color: var(--text-secondary); font-size: 11px; }
.chg-field { display: block; font-size: 12px; color: var(--text-secondary); }
.chg { font-size: 12px; line-height: 18px; }
.old { color: var(--danger); text-decoration: line-through; }
.arrow { margin: 0 4px; color: var(--text-secondary); }
.new { color: var(--success); font-weight: 600; }
.rep { padding: 4px 12px 8px 48px; font-size: 12px; color: var(--text-secondary); }
.rep .row { margin: 3px 0; }
.rep code { font-size: 12px; }
.tail { background: #1f2329; color: #d4d4d4; padding: 8px; border-radius: 4px; max-height: 200px; overflow: auto; font-size: 11px; white-space: pre-wrap; margin: 6px 0 0; }
</style>
