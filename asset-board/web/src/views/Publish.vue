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
    <div v-if="!loadError">
    <el-card shadow="never" class="mb">
      <el-alert v-if="assetScope" type="info" :closable="false" show-icon style="margin-bottom: 10px"
        :title="`仅处理单个资产：${assetScopeLabel}（来自卡片/详情弹窗「去发布」预选）`">
        <div class="row">
          <span class="hint">已按 ?asset={{ assetScope }} 预选范围，待发布变更仅包含该资产。</span>
          <el-button size="small" link type="primary" @click="clearScope">清除范围，查看全部待发布变更</el-button>
        </div>
      </el-alert>
      <el-alert v-if="assetScope && scopeBlockedReasons.length" type="warning" :closable="false" show-icon style="margin-bottom: 10px"
        :title="`该资产所属分类只读 / 禁止写回：${scopeBlockedReasons.join('；')}`" />
      <div class="row">
        <el-button type="primary" @click="load">刷新待发布变更</el-button>
        <el-button type="success" :disabled="!diff || diff.total_changes === 0" :loading="publishing" @click="publishAll">{{ assetScope ? '发布该资产' : '发布全部' }}（{{ diff ? diff.total_changes : 0 }} 处变更）</el-button>
        <span class="hint">发布 = 备份原文件 → 原子替换 → 更新哈希 → 记发布记录与变更日志</span>
      </div>
      <el-alert type="success" :closable="false" show-icon style="margin-top: 10px" :title="FINGERPRINT_NOTE" />
      <el-alert v-if="diff && diff.blocked && diff.blocked.length" type="warning" :closable="false" style="margin-top: 10px"
        :title="`只读 / 受限分类（${blockedGroups.map((g) => g.category).join('、')}）不参与发布，已从可发布列表分离；真实原因见下方分组`" show-icon />
    </el-card>

    <!-- 409 冲突提示（AB-PLAN-118 / CX）：发布互斥锁 / 回滚外部漂移冲突，本次不写入任何文件 -->
    <el-alert v-if="conflict" type="warning" :closable="false" show-icon class="mb conflict-alert" data-conflict="409"
      :title="`发布冲突（409）：${conflict.message}`">
      <div class="row">
        <span class="hint">{{ conflict.code === 'rollback_conflict' ? '回滚被拒绝：源文件在发布后被外部改动（外部漂移），默认不覆盖；请核对冲突文件后重试或人工处理。' : '另一个发布任务正在进行（发布互斥锁），本次未写入任何文件；请等待其完成后刷新待发布变更并重试。' }}</span>
        <el-button size="small" @click="load">刷新待发布变更</el-button>
      </div>
    </el-alert>

    <!-- 只读 / 禁止写回分类统一占位（readonly_blocked，不阻断只读 diff 预览） -->
    <StatePlaceholder
      v-if="readonlyBlocked.blocked"
      :state="STATE.READONLY_BLOCKED"
      :title="STATE_TEXT[STATE.READONLY_BLOCKED]"
      :description="readonlyBlocked.reason"
      class="mb"
    />

    <el-alert v-if="failedJob" type="error" :closable="false" show-icon class="mb"
      :title="`发布后回归未通过（发布记录 ${failedJob.id}）：退出码 ${failedJob.verify.exit_code ?? '?'}${failedJob.verify.timed_out ? '（超时）' : ''}`">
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

    <el-card v-if="blockedGroups.length" shadow="never" class="mb blocked-card">
      <template #header>
        <div class="row">
          <b>只读 / 禁止写回分类</b>
          <el-tag size="small" type="warning">{{ blockedCount }} 条资产 · {{ blockedGroups.length }} 个分类</el-tag>
          <span class="hint">独立分组展示，不会进入可发布变更，也不会写回源文件</span>
        </div>
      </template>
      <el-alert type="info" :closable="false" show-icon style="margin-bottom: 8px"
        title="以下分类因只读浏览 / 运行期数据只读 / .tres 源文件格式等原因被后端拒绝写回，原因逐条来自后端受限分类列表。" />
      <el-table :data="blockedGroups" size="small">
        <el-table-column label="分类" width="180">
          <template #default="{ row }"><b>{{ row.category }}</b><div class="sub">{{ row.count }} 条资产</div></template>
        </el-table-column>
        <el-table-column label="真实原因" min-width="360">
          <template #default="{ row }">
            <div v-for="(r, i) in row.reasons" :key="i" class="reason-line">{{ r }}</div>
          </template>
        </el-table-column>
        <el-table-column label="示例资产" min-width="240">
          <template #default="{ row }">
            <div v-for="it in row.items.slice(0, 3)" :key="it.asset_id || it.biz_key" class="sub">{{ it.biz_key || it.asset_id }}{{ it.asset_id ? ' · ' + it.asset_id : '' }}</div>
            <div v-if="row.items.length > 3" class="sub">… 其余 {{ row.items.length - 3 }} 条</div>
          </template>
        </el-table-column>
      </el-table>
    </el-card>

    <template v-for="f in (diff ? diff.files : [])" :key="f.path">
    <el-card shadow="never" class="mb file-card">
      <template #header>
        <div class="row">
          <b>{{ f.path }}</b>
          <el-tag size="small" type="warning">{{ f.changes.length }} 个资产有变更</el-tag>
          <el-tag size="small" :type="fpView(f).ok ? 'success' : (fpView(f).legacy ? 'info' : 'danger')" effect="plain">{{ fpView(f).ok ? '格式指纹：写回保持原格式' : (fpView(f).legacy ? '格式指纹保持（旧版后端未回传逐文件值）' : '格式指纹不可用') }}</el-tag>
          <el-button size="small" type="primary" style="margin-left: auto" @click="publishOne(f.changes.map((c) => c.asset_id))">只发布本文件</el-button>
        </div>
      </template>
      <div v-if="fpView(f).ok" class="fp-box">
        <div class="fp-line">源文件真实格式指纹（实测自源文件；<b>写回保持原格式</b>，仅替换目标条目字段值，不整份重排）：</div>
        <div class="row fp-chips">
          <el-tag v-for="c in fpView(f).chips" :key="c.label" size="small" type="info" effect="plain">{{ c.label }}：<b>{{ c.value }}</b></el-tag>
        </div>
        <div class="fp-line">{{ FINGERPRINT_NOTE }}</div>
      </div>
      <div v-else-if="fpView(f).legacy" class="fp-box">
        <div class="fp-line">{{ FINGERPRINT_NOTE }}</div>
        <div class="fp-line">{{ fpView(f).reason }}</div>
      </div>
      <el-alert v-else type="warning" :closable="false" show-icon class="fp-alert"
        :title="`无法读取该文件真实格式指纹：${fpView(f).reason}（不伪造指纹；写回仍以源文件实际格式为准）`" />
      <div class="fp-line">变更摘要：{{ f.changes.length }} 个资产 · {{ fileFieldCount(f) }} 处字段变更（只显示摘要与逐字段差异，不渲染整包 JSON）</div>
      <el-table :data="changeRows(f)" size="small">
        <el-table-column label="资产" width="200">
          <template #default="{ row }"><b>{{ row.name }}</b><div class="sub">{{ row.biz_key }}<span v-if="row.is_new">（新增）</span></div></template>
        </el-table-column>
        <el-table-column label="字段名 ｜ 旧值 → 新值">
          <template #default="{ row }">
            <div v-for="c in row.changes" :key="c.field" class="chg">
              <span class="chg-field">{{ c.label || c.field }}</span>
              <span class="sub">（{{ c.field }}）</span>
              <span class="old">{{ fmt(c.old) }}</span><span class="arrow">→</span><span class="new">{{ fmt(c.new) }}</span>
            </div>
          </template>
        </el-table-column>
      </el-table>
      <div v-if="hiddenRows(f) > 0 || isExpanded(f.path)" class="row more-row">
        <el-button size="small" link type="primary" @click="toggleExpand(f.path)">{{ isExpanded(f.path) ? '收起，只看前 ' + CHANGE_ROW_LIMIT + ' 条' : `展开其余 ${hiddenRows(f)} 条资产变更` }}</el-button>
      </div>
    </el-card>
    </template>

    <el-card v-if="diff && diff.total_changes === 0 && !blockedGroups.length" shadow="never" class="mb">
      <el-empty description="没有待发布的变更（改完数据后点「刷新待发布变更」）" />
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
        <el-table-column prop="id" label="发布记录" width="160" show-overflow-tooltip />
        <el-table-column label="统计" min-width="230">
          <template #default="{ row }">{{ statsText(row.stats, row.type) }}</template>
        </el-table-column>
        <el-table-column prop="status" label="状态" width="100">
          <template #default="{ row }"><el-tag :type="row.status === 'done' ? 'success' : row.status === 'rolled_back' ? 'warning' : 'info'" size="small">{{ row.status }}</el-tag></template>
        </el-table-column>
        <el-table-column label="回归" width="100">
          <template #default="{ row }">
            <template v-if="row.type === 'publish'">
              <el-tag v-if="row.verify_status === 'passed'" size="small" type="success">回归通过</el-tag>
              <el-tag v-else-if="row.verify_status === 'failed'" size="small" type="danger">回归未通过</el-tag>
              <el-tag v-else-if="row.verify_status === 'running'" size="small" type="primary">回归中</el-tag>
              <el-tag v-else-if="row.verify_status === 'skipped'" size="small" type="info">已跳过</el-tag>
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
  </div>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api } from '../api.js';
import StatePlaceholder from '../components/StatePlaceholder.vue';
import { summarizeRemoved, removedConfirmText, buildPublishScope } from '../lib/publishScope.js';
import { formatJobStats } from '../lib/publishStats.js';
import { STATE, STATE_TEXT, stateFromError, errorText } from '../lib/stateModels.js';

// <pure-helpers>
const VERIFY_STATUS_TEXT = Object.freeze({ passed: '回归通过', failed: '回归未通过', running: '回归中', skipped: '已跳过' });
const FINGERPRINT_NOTE = '写回保持源文件格式指纹：缩进 / 换行（LF/CRLF）/ 尾换行 / BOM（逐字节保留，不整份重排）';
// 单文件一次最多展示的资产变更行数（大文件只显示摘要，展开才看全部）
const CHANGE_ROW_LIMIT = 20;

// 缩进可读化：TAB / n 空格 / 无缩进 / 混合空白（不猜、不四舍五入）
function describeIndent(indent) {
  const s = String(indent === null || indent === undefined ? '' : indent);
  if (!s) return '无缩进';
  if (s === '\t') return 'TAB';
  if (/^ +$/.test(s)) return s.length + ' 空格';
  return '混合空白';
}

// 后端 files[].fingerprint（真实探测值）→ 可读标签；null/缺失时返回原因，不伪造指纹值
function fingerprintChips(file) {
  const has = !!file && Object.prototype.hasOwnProperty.call(file, 'fingerprint');
  const fp = file && file.fingerprint;
  if (!has) {
    // 旧版后端（未重启的进程）不回传 fingerprint 字段：不伪造指纹，只保留「保持原格式」文案
    return { ok: false, legacy: true, chips: [], text: '', reason: '后端未返回该文件指纹（旧版服务进程，重启后显示逐文件真实指纹）' };
  }
  if (!fp || typeof fp !== 'object') {
    return { ok: false, legacy: false, chips: [], text: '', reason: String((file && file.fingerprint_reason) || '源文件不存在或非文本，未探测到指纹') };
  }
  const chips = [
    { label: '缩进', value: describeIndent(fp.indent) },
    { label: '换行', value: fp.eol === '\r\n' ? 'CRLF' : 'LF' },
    { label: '尾换行', value: fp.trailingNewline ? '有' : '无' },
    { label: 'BOM', value: fp.bom ? '有' : '无' },
  ];
  return { ok: true, legacy: false, chips, text: chips.map((c) => c.label + '=' + c.value).join(' · '), reason: '' };
}

// 确认框里的逐文件指纹行：真实指纹或不可用原因（不编造）
function fingerprintConfirmLines(diff) {
  const lines = [];
  for (const f of (diff && diff.files) || []) {
    const view = fingerprintChips(f);
    lines.push(view.ok
      ? `· 文件指纹：${f.path} ｜ ${view.text}（写回保持原格式）`
      : `· 文件指纹：${f.path} ｜ 不可用：${view.reason}`);
  }
  return lines;
}

// 单文件字段变更总数（摘要用）
function fileFieldCount(file) {
  let n = 0;
  for (const c of (file && file.changes) || []) n += ((c && c.changes) || []).length;
  return n;
}

// 大文件摘要：默认只取前 limit 条资产变更，展开后才给全部（不渲染整包 JSON）
function capChanges(changes, expanded = false, limit = CHANGE_ROW_LIMIT) {
  const rows = Array.isArray(changes) ? changes : [];
  const lim = Number(limit) > 0 ? Math.floor(Number(limit)) : CHANGE_ROW_LIMIT;
  if (expanded || rows.length <= lim) return { rows, hidden: 0 };
  return { rows: rows.slice(0, lim), hidden: rows.length - lim };
}

// blocked 列表按分类分组：每个分类给出真实原因与资产示例
function groupBlocked(blocked) {
  const list = Array.isArray(blocked) ? blocked : [];
  const map = new Map();
  for (const b of list) {
    const key = String((b && b.category) || 'unknown');
    if (!map.has(key)) map.set(key, { category: key, count: 0, reasons: [], items: [] });
    const g = map.get(key);
    // AB-057：后端全局 diff 的 blocked 为按分类汇总（带 count/items）；旧版明细逐条无 count，按 1 计
    const weight = Number(b && b.count);
    g.count += Number.isFinite(weight) && weight > 0 ? weight : 1;
    const reason = String((b && b.reason) || '只读分类，不参与发布写回');
    if (!g.reasons.includes(reason)) g.reasons.push(reason);
    if (b && Array.isArray(b.items)) {
      for (const it of b.items) g.items.push({ asset_id: it && it.asset_id, biz_key: it && it.biz_key, name: it && it.name });
    } else {
      g.items.push({ asset_id: b && b.asset_id, biz_key: b && b.biz_key, name: b && b.name });
    }
  }
  return [...map.values()].sort((a, b) => b.count - a.count || a.category.localeCompare(b.category));
}

// 把 diff 展平成「文件/资产/字段｜旧值 → 新值」行，供确认框与摘要复用
function flattenDiffFieldRows(diff) {
  const out = [];
  for (const f of (diff && diff.files) || []) {
    for (const c of f.changes || []) {
      for (const ch of c.changes || []) {
        out.push({
          path: f.path,
          asset: c.name || c.biz_key || c.asset_id || '',
          biz_key: c.biz_key || '',
          field: ch.field || '',
          label: ch.label || ch.field || '',
          old: ch.old,
          new: ch.new,
        });
      }
    }
  }
  return out;
}

function fmtConfirmVal(v) {
  if (v === null || v === undefined) return '（空）';
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s && s.length > 80 ? s.slice(0, 80) + '…' : String(s);
}

function buildPublishConfirmText(opts = {}) {
  const rows = flattenDiffFieldRows(opts.diff);
  const lines = [`${opts.label || '发布'}：共 ${Number((opts.diff && opts.diff.total_changes) || rows.length || 0)} 处变更将写回源文件（写前自动备份，可回滚）。`];
  lines.push(`格式指纹：${FINGERPRINT_NOTE}`);
  for (const l of fingerprintConfirmLines(opts.diff)) lines.push(l);
  for (const r of rows.slice(0, 12)) {
    lines.push(`· ${r.asset}${r.biz_key ? ' (' + r.biz_key + ')' : ''} ｜ ${r.label}${r.label !== r.field ? ' (' + r.field + ')' : ''}：${fmtConfirmVal(r.old)} → ${fmtConfirmVal(r.new)}`);
  }
  if (rows.length > 12) lines.push(`… 其余 ${rows.length - 12} 处字段变更`);
  if (opts.removedCount) lines.push(`另有 ${opts.removedCount} 条源文件中已删除的条目，${opts.allowRestore ? '已开启 allow_restore，将写回' : '默认不写回'}。`);
  lines.push('确认发布？');
  return lines.join('\n');
}

function blockedSummaryText(groups) {
  const gs = Array.isArray(groups) ? groups : [];
  if (!gs.length) return '';
  return gs.map((g) => `${g.category}（${g.count} 条）：${g.reasons.join('；')}`).join('\n');
}
// </pure-helpers>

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
const loadError = ref(null);
// 409 冲突（publish_conflict 发布互斥锁 / rollback_conflict 回滚外部漂移）：只提示，不自动重试、不绕过
const conflict = ref(null);

const blockedGroups = computed(() => groupBlocked(diff.value ? diff.value.blocked : []));
const blockedCount = computed(() => blockedGroups.value.reduce((n, g) => n + g.count, 0));

// 逐文件真实格式指纹（来自后端 files[].fingerprint；null 时只显示原因，不伪造）
const fpViews = computed(() => {
  const m = {};
  for (const f of (diff.value && diff.value.files) || []) m[f.path] = fingerprintChips(f);
  return m;
});
const fpView = (f) => fpViews.value[f.path] || fingerprintChips(f);

// 大文件只显示摘要：默认前 CHANGE_ROW_LIMIT 条资产变更，点开才展开全部
const expandedPaths = ref([]);
const isExpanded = (p) => expandedPaths.value.includes(p);
function toggleExpand(p) {
  expandedPaths.value = isExpanded(p) ? expandedPaths.value.filter((x) => x !== p) : [...expandedPaths.value, p];
}
const changeRows = (f) => capChanges(f && f.changes, isExpanded(f && f.path), CHANGE_ROW_LIMIT).rows;
const hiddenRows = (f) => capChanges(f && f.changes, isExpanded(f && f.path), CHANGE_ROW_LIMIT).hidden;

const scopeAssetRow = computed(() => {
  if (!assetScope.value || !diff.value) return null;
  for (const f of diff.value.files || []) {
    const hit = (f.changes || []).find((c) => c.asset_id === assetScope.value);
    if (hit) return hit;
  }
  const b = (diff.value.blocked || []).find((x) => x.asset_id === assetScope.value);
  return b || null;
});
const assetScopeLabel = computed(() => {
  const r = scopeAssetRow.value;
  if (r) return `${r.name || r.biz_key || assetScope.value}（${assetScope.value}）`;
  return assetScope.value;
});
const scopeBlockedReasons = computed(() => {
  if (!assetScope.value || !diff.value) return [];
  const b = (diff.value.blocked || []).find((x) => x.asset_id === assetScope.value);
  if (!b) return [];
  const groups = groupBlocked([b]);
  return groups.flatMap((g) => g.reasons.map((r) => `${g.category}：${r}`));
});

// 最近一次「已发布但回归失败」的任务：红色横幅 + 一键回滚（§6.7）
const failedJob = computed(() => jobs.value.find((j) => j.type === 'publish' && j.status === 'done' && j.verify_status === 'failed'));

// 六态（AB-PLAN-118 / CX）：403→forbidden / 断网→offline / 5xx→error，统一走 CF stateModels
const errorState = computed(() => (loadError.value ? stateFromError(loadError.value) : STATE.ERROR));
const errorTitle = computed(() => STATE_TEXT[errorState.value] || STATE_TEXT[STATE.ERROR]);
// 只读 / 禁止写回分类统一占位（readonly_blocked）：不进入可发布变更、不写回源文件
const readonlyBlocked = computed(() => {
  if (scopeBlockedReasons.value.length) return { blocked: true, reason: `该资产所属分类只读 / 禁止写回：${scopeBlockedReasons.value.join('；')}` };
  if (blockedGroups.value.length) return { blocked: true, reason: `只读 / 禁止写回分类 ${blockedGroups.value.length} 个（${blockedCount.value} 条资产）不参与发布写回，已从可发布列表分离；真实原因见下方分组` };
  return { blocked: false, reason: '' };
});

// 409 冲突归类：仅在服务端明确返回 409 时记录，不伪造、不吞掉原始错误提示
function markConflict(e) {
  if (!e || typeof e !== 'object' || Number(e.status) !== 409) return;
  conflict.value = {
    status: 409,
    code: e.code === 'rollback_conflict' ? 'rollback_conflict' : 'publish_conflict',
    message: String(e.message || '发布冲突：另一个发布任务正在进行'),
  };
}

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
    ElMessage({ type: r.verify_status === 'passed' ? 'success' : r.verify_status === 'failed' ? 'error' : 'info', message: `回归结果：${VERIFY_STATUS_TEXT[r.verify_status] || r.verify_status}${why}` });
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
  loadError.value = null;
  try {
    const body = assetScope.value ? { asset_ids: [assetScope.value] } : {};
    diff.value = await api('/publish/diff', { method: 'POST', body });
    jobs.value = await api('/publish/jobs');
    conflict.value = null;
  } catch (e) { loadError.value = e; ElMessage.error(e.message); }
}

async function doPublish(scope, label) {
  // 打开「允许写回」开关时额外再确认一次被恢复的条目，避免误点直接改源文件
  if (removed.value.count && allowRestore.value) {
    try {
      await ElMessageBox.confirm(removedConfirmText(removed.value), '恢复源文件中已删除的条目', { type: 'warning', confirmButtonText: '确认写回', cancelButtonText: '取消' });
    } catch { return; }
  }
  try {
    const text = buildPublishConfirmText({
      label,
      diff: diff.value,
      removedCount: removed.value.count,
      allowRestore: allowRestore.value,
    });
    await ElMessageBox.confirm(text, '发布确认', { type: 'warning', confirmButtonText: '确认发布', cancelButtonText: '取消', customClass: 'publish-confirm-box' });
  } catch { return; }
  publishing.value = true;
  try {
    const r = await api('/publish', { method: 'POST', body: buildPublishScope({ ...scope, allowRestore: allowRestore.value }) });
    if (!r.job_id) ElMessage.warning(r.message || '没有可发布的变更');
    else ElMessage.success(`发布成功：${r.stats.files} 个文件 / ${r.stats.changes} 处变更，job ${r.job_id}`);
    await load();
    pollVerify();
  } catch (e) { markConflict(e); ElMessage.error(e.message); } finally { publishing.value = false; }
}

function publishAll() {
  if (assetScope.value) return doPublish({ asset_ids: [assetScope.value] }, '发布该资产');
  return doPublish({}, '发布全部');
}
function publishOne(ids) { return doPublish({ asset_ids: ids }, '发布本文件'); }

async function rollback(row) {
  try {
    await ElMessageBox.confirm(`回滚到 ${row.created_at} 发布前的文件版本？（会还原源文件并同步台账状态）`, '回滚确认', { type: 'warning' });
    const r = await api(`/publish/${row.id}/rollback`, { method: 'POST', body: {} });
    ElMessage.success(`已恢复 ${r.restored.length} 个文件`);
    await load();
  } catch (e) { if (e !== 'cancel') { markConflict(e); ElMessage.error(e.message || String(e)); } }
}

watch(assetScope, (n, o) => { if (n !== o) load(); });
onMounted(load);
</script>

<style scoped>
.mb { margin-bottom: 12px; }
.row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.hint { color: var(--text-secondary); font-size: 12px; }
.sub { color: var(--text-secondary); font-size: 11px; }
.chg-field { display: block; font-size: 12px; color: var(--text-secondary); }
.chg { font-size: 12px; line-height: 19px; }
.old { color: var(--danger); text-decoration: line-through; }
.arrow { margin: 0 4px; color: var(--text-secondary); }
.new { color: var(--success); font-weight: 600; }
.fp-line { font-size: 12px; color: var(--text-secondary); margin: 0 0 8px; }
.fp-box { border: 1px dashed var(--border-color, #dcdfe6); border-radius: 4px; padding: 8px 10px; margin-bottom: 8px; background: var(--fill-light, #fafafa); }
.fp-box .fp-line:last-child { margin-bottom: 0; }
.fp-chips { margin-bottom: 6px; }
.fp-alert { margin-bottom: 8px; }
.more-row { margin-top: 6px; }
.file-card { border-left: 3px solid var(--success, #67c23a); }
.reason-line { font-size: 12px; line-height: 18px; }
.rep { padding: 4px 12px 8px 48px; font-size: 12px; color: var(--text-secondary); }
.rep .row { margin: 3px 0; }
.rep code { font-size: 12px; }
.tail { background: #1f2329; color: #d4d4d4; padding: 8px; border-radius: 4px; max-height: 200px; overflow: auto; font-size: 11px; white-space: pre-wrap; margin: 6px 0 0; }
.blocked-card { border-left: 3px solid var(--warning); }
.conflict-alert { border-left: 3px solid var(--warning); }
</style>
