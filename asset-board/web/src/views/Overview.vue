<template>
  <div>
    <el-alert v-if="failed.length" type="warning" :closable="false" show-icon style="margin-bottom: 12px"
      :title="`部分指标加载失败（显示占位「—」，不编造数字）：${failed.map((f) => f.path).join('、')}`">
      <div v-for="f in failed" :key="f.key" class="sub">{{ f.path }} → {{ f.error }}</div>
      <el-button size="small" link type="primary" @click="load">重试刷新</el-button>
    </el-alert>

    <div class="banner">
      <div>
        <b>总览 · 领域指标</b>
        <span class="sub" style="margin-left: 8px">全部来自 /api/domain/* · /api/import/status · /api/validate · /api/validate/gaps · /api/publish/jobs</span>
      </div>
      <el-button type="primary" :loading="loading" aria-label="刷新总览指标" @click="load">刷新</el-button>
    </div>

    <el-row :gutter="12" class="cards">
      <el-col v-for="c in metricCards" :key="c.key" :xs="12" :sm="8" :md="6" :lg="4">
        <el-card shadow="never" class="stat" :class="{ clickable: !!c.to }" @click="c.to && router.push(c.to)">
          <div class="lbl">{{ c.label }}<el-tag v-if="c.badge" size="small" :type="c.badgeType || 'info'" style="margin-left: 6px">{{ c.badge }}</el-tag></div>
          <div class="num" :class="c.numClass">{{ c.value }}</div>
          <div class="sub">{{ c.sub }}</div>
        </el-card>
      </el-col>
    </el-row>

    <el-row :gutter="12" style="margin-top: 12px">
      <el-col :span="14">
        <el-card shadow="never" header="领域规模与来源分布（/api/domain/*）">
          <el-table :data="domainRows" size="small">
            <el-table-column prop="label" label="领域" width="90" />
            <el-table-column label="总数" width="90">
              <template #default="{ row }"><b>{{ fmt(row.total) }}</b></template>
            </el-table-column>
            <el-table-column label="runtime" width="90">
              <template #default="{ row }">{{ row.sources ? row.sources.runtime : '—' }}</template>
            </el-table-column>
            <el-table-column label="merged" width="90">
              <template #default="{ row }">{{ row.sources ? row.sources.merged : '—' }}</template>
            </el-table-column>
            <el-table-column label="demo" width="90">
              <template #default="{ row }">{{ row.sources ? row.sources.demo : '—' }}</template>
            </el-table-column>
            <el-table-column label="缺图" width="90">
              <template #default="{ row }">{{ fmt(row.missing_image) }}</template>
            </el-table-column>
            <el-table-column label="入口" min-width="100">
              <template #default="{ row }">
                <el-button link type="primary" size="small" @click="router.push(row.to)">查看 →</el-button>
              </template>
            </el-table-column>
          </el-table>
          <div class="sub" style="margin-top: 8px">merge 口径：R 层为主数据，Demo 层仅补空字段；distinct 来源统计来自各领域 facets.sources。</div>
        </el-card>
      </el-col>
      <el-col :span="10">
        <el-card shadow="never" header="校验与缺口">
          <div class="tag-row">
            <el-tag type="danger" size="large" @click="router.push('/system/validate')" class="clickable">error {{ fmt(metrics.validation.error) }}</el-tag>
            <el-tag type="warning" size="large" class="clickable" @click="router.push('/system/validate')">missing_media {{ fmt(metrics.validation.missing_media) }}</el-tag>
            <el-tag type="info" size="large">warn {{ fmt(metrics.validation.warn) }}</el-tag>
          </div>
          <el-table :data="codeRows" size="small" style="margin-top: 8px" max-height="160">
            <el-table-column prop="code" label="code" />
            <el-table-column prop="count" label="数量" width="80" />
          </el-table>
          <el-divider style="margin: 10px 0" />
          <el-row :gutter="8">
            <el-col :span="12" v-for="g in gapRows" :key="g.key">
              <div class="gap-item"><span class="sub">{{ g.label }}</span><b>{{ fmt(g.value) }}</b></div>
            </el-col>
          </el-row>
          <div class="sub" style="margin-top: 6px">缺口来自 /api/validate/gaps 与领域 facets.missing_image（不伪造数值）。</div>
        </el-card>
      </el-col>
    </el-row>

    <el-card shadow="never" header="最近导入 / 发布记录" style="margin-top: 12px">
      <el-table :data="recentJobs" size="small" max-height="280" empty-text="暂无导入/发布记录">
        <el-table-column prop="created_at" label="时间" width="190" />
        <el-table-column label="类型" width="90">
          <template #default="{ row }">
            <el-tag size="small" :type="row.type === 'publish' ? 'primary' : 'info'">{{ row.type === 'publish' ? '发布' : '导入' }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="id" label="发布记录" width="180" show-overflow-tooltip />
        <el-table-column label="统计" min-width="220">
          <template #default="{ row }">{{ statsText(row) }}</template>
        </el-table-column>
        <el-table-column prop="status" label="状态" width="100" />
        <el-table-column label="操作" width="100">
          <template #default>
            <el-button link type="primary" size="small" @click="router.push('/system/publish')">去发布页</el-button>
          </template>
        </el-table-column>
      </el-table>
    </el-card>

    <el-card shadow="never" header="快捷入口" style="margin-top: 12px">
      <div class="quick">
        <el-button v-for="q in quickLinks" :key="q.to" size="small" plain @click="router.push(q.to)">{{ q.label }}</el-button>
      </div>
    </el-card>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { api } from '../api.js';
import { formatJobStats } from '../lib/publishStats.js';
import { ariaLiveAnnounce } from '../lib/a11yFocus.js';

// <pure-helpers>
function asNumber(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function domainTotal(payload) {
  return asNumber(payload && payload.total);
}

function domainSources(payload) {
  const s = (payload && payload.facets && payload.facets.sources) || null;
  if (!s) return null;
  return {
    runtime: asNumber(s.runtime) ?? 0,
    merged: asNumber(s.merged) ?? 0,
    demo: asNumber(s.demo) ?? 0,
  };
}

function domainMissingImage(payload) {
  const v = payload && payload.facets ? payload.facets.missing_image : undefined;
  return asNumber(v);
}

function sumMissingImages(domains) {
  const keys = ['items', 'monsters', 'sets', 'maps', 'npcs'];
  let total = 0;
  let any = false;
  const by = {};
  for (const k of keys) {
    const v = domainMissingImage(domains ? domains[k] : null);
    by[k] = v;
    if (v !== null) { total += v; any = true; }
  }
  return { total: any ? total : null, by };
}

function buildOverviewMetrics(input = {}) {
  const status = input.status || null;
  const validate = input.validate || null;
  const gaps = input.gaps || null;
  const domains = input.domains || {};
  const summary = (validate && validate.summary) || {};
  const byCode = summary.by_code || {};
  const stMissing = status && Array.isArray(status.missing_categories) ? status.missing_categories : null;
  const gapNoDrop = gaps && gaps.no_drop_source;
  return {
    categories: {
      total: asNumber(status && status.total_categories) ?? (Array.isArray(status && status.categories) ? status.categories.length : null),
      imported: asNumber(status && status.imported_categories),
      missingCount: stMissing ? stMissing.length : null,
      missingKeys: stMissing || [],
    },
    items: { total: domainTotal(domains.items), sources: domainSources(domains.items), missing_image: domainMissingImage(domains.items) },
    monsters: { total: domainTotal(domains.monsters), sources: domainSources(domains.monsters), missing_image: domainMissingImage(domains.monsters) },
    sets: { total: domainTotal(domains.sets), sources: domainSources(domains.sets), missing_image: domainMissingImage(domains.sets) },
    maps: { total: domainTotal(domains.maps), sources: domainSources(domains.maps), missing_image: domainMissingImage(domains.maps) },
    npcs: { total: domainTotal(domains.npcs), sources: domainSources(domains.npcs), missing_image: domainMissingImage(domains.npcs) },
    validation: {
      error: asNumber(summary.error),
      warn: asNumber(summary.warn),
      info: asNumber(summary.info),
      missing_media: asNumber(byCode.missing_media),
      dangling_ref: asNumber(byCode.dangling_ref),
    },
    missingImages: sumMissingImages(domains),
    gaps: {
      no_icon: asNumber(gaps && gaps.no_icon),
      no_drop_source: Array.isArray(gapNoDrop) ? gapNoDrop.length : asNumber(gapNoDrop),
      no_price: asNumber(gaps && gaps.no_price),
      no_quest_reward: asNumber(gaps && gaps.no_quest_reward),
    },
  };
}

function fmtMetric(v) {
  return v === null || v === undefined ? '—' : String(v);
}

function sourcesText(s) {
  if (!s) return '来源分布不可用';
  return `runtime ${s.runtime} / merged ${s.merged} / demo ${s.demo}`;
}
// </pure-helpers>

const router = useRouter();
const loading = ref(false);
const failed = ref([]);
const status = ref(null);
const validate = ref(null);
const gaps = ref(null);
const domains = ref({ items: null, monsters: null, sets: null, maps: null, npcs: null });
const jobs = ref([]);

const fmt = (v) => fmtMetric(v);
const statsText = (row) => {
  const s = row && row.stats;
  if (!s) return '—';
  const st = typeof s === 'string' ? (() => { try { return JSON.parse(s); } catch { return {}; } })() : s;
  return formatJobStats(st);
};

const metrics = computed(() => buildOverviewMetrics({
  status: status.value,
  validate: validate.value,
  gaps: gaps.value,
  domains: domains.value,
}));

const metricCards = computed(() => {
  const m = metrics.value;
  return [
    { key: 'categories', label: '分类总数', value: fmt(m.categories.total), sub: m.categories.imported !== null ? `已导入 ${m.categories.imported} · 缺失 ${m.categories.missingCount ?? '—'}` : '来自 /api/import/status', to: '/system/categories', badge: m.categories.missingCount ? `缺失 ${m.categories.missingCount}` : '', badgeType: 'danger' },
    { key: 'items', label: '道具', value: fmt(m.items.total), sub: sourcesText(m.items.sources), to: '/items' },
    { key: 'monsters', label: '怪物', value: fmt(m.monsters.total), sub: sourcesText(m.monsters.sources), to: '/monsters' },
    { key: 'sets', label: '套装', value: fmt(m.sets.total), sub: m.sets.total !== null ? 'equip_set 运行期套装' : '来自 /api/domain/sets', to: '/sets' },
    { key: 'maps', label: '地图', value: fmt(m.maps.total), sub: m.maps.total !== null ? '运行期地图' : '来自 /api/domain/maps', to: '/maps' },
    { key: 'npcs', label: 'NPC', value: fmt(m.npcs.total), sub: sourcesText(m.npcs.sources), to: '/npcs' },
    { key: 'errors', label: '校验 error', value: fmt(m.validation.error), sub: `dangling_ref ${fmt(m.validation.dangling_ref)}`, to: '/system/validate', numClass: m.validation.error ? 'err' : '' },
    { key: 'media', label: 'missing_media', value: fmt(m.validation.missing_media), sub: '校验 warn（媒体缺失）', to: '/system/validate', numClass: m.validation.missing_media ? 'warn' : '' },
    { key: 'missing_img', label: '缺图统计', value: fmt(m.missingImages.total), sub: '领域卡片 facets.missing_image 合计', to: '/items' },
    { key: 'gaps', label: '道具缺口', value: fmt(m.gaps.no_icon), sub: `无图标 · 无价格 ${fmt(m.gaps.no_price)} · 无来源 ${fmt(m.gaps.no_drop_source)}`, to: '/system/validate' },
  ];
});

const domainRows = computed(() => {
  const m = metrics.value;
  return [
    { key: 'items', label: '道具', total: m.items.total, sources: m.items.sources, missing_image: m.items.missing_image, to: '/items' },
    { key: 'monsters', label: '怪物', total: m.monsters.total, sources: m.monsters.sources, missing_image: m.monsters.missing_image, to: '/monsters' },
    { key: 'sets', label: '套装', total: m.sets.total, sources: m.sets.sources, missing_image: m.sets.missing_image, to: '/sets' },
    { key: 'maps', label: '地图', total: m.maps.total, sources: m.maps.sources, missing_image: m.maps.missing_image, to: '/maps' },
    { key: 'npcs', label: 'NPC', total: m.npcs.total, sources: m.npcs.sources, missing_image: m.npcs.missing_image, to: '/npcs' },
  ];
});

const codeRows = computed(() => Object.entries((validate.value && validate.value.summary && validate.value.summary.by_code) || {})
  .map(([code, count]) => ({ code, count }))
  .sort((a, b) => b.count - a.count));

const gapRows = computed(() => {
  const g = metrics.value.gaps;
  return [
    { key: 'no_icon', label: '无图标（item/card）', value: g.no_icon },
    { key: 'no_price', label: '无价格（item）', value: g.no_price },
    { key: 'no_drop_source', label: '无掉落来源（item）', value: g.no_drop_source },
    { key: 'no_quest_reward', label: '无任务奖励/售卖（item）', value: g.no_quest_reward },
  ];
});

const recentJobs = computed(() => (Array.isArray(jobs.value) ? jobs.value : []).slice(0, 10));

const quickLinks = [
  { label: '道具列表', to: '/items' },
  { label: '怪物列表', to: '/monsters' },
  { label: '套装', to: '/sets' },
  { label: '地图', to: '/maps' },
  { label: '任务', to: '/quests' },
  { label: 'NPC', to: '/npcs' },
  { label: '发布回写', to: '/system/publish' },
  { label: '校验中心', to: '/system/validate' },
  { label: '导入与备份', to: '/system/import' },
  { label: '存档管理', to: '/system/saves' },
  { label: 'GM 调试', to: '/system/gm' },
  { label: '概率表', to: '/system/prob' },
  { label: '配置项', to: '/system/configs' },
  { label: '分类与字段', to: '/system/categories' },
  { label: '变更日志', to: '/system/logs' },
];

async function safeGet(key, path) {
  try {
    return { key, path, ok: true, data: await api(path) };
  } catch (e) {
    return { key, path, ok: false, error: (e && e.message) || String(e) };
  }
}

async function load() {
  loading.value = true;
  failed.value = [];
  try {
    const reqs = [
      ['status', '/import/status'],
      ['validate', '/validate'],
      ['gaps', '/validate/gaps'],
      ['jobs', '/publish/jobs'],
      ['items', '/domain/items?limit=1'],
      ['monsters', '/domain/monsters?limit=1'],
      ['sets', '/domain/sets?limit=1'],
      ['maps', '/domain/maps?limit=1'],
      ['npcs', '/domain/npcs?limit=1'],
    ];
    const results = await Promise.all(reqs.map(([k, p]) => safeGet(k, p)));
    const nextDomains = { items: null, monsters: null, sets: null, maps: null, npcs: null };
    for (const r of results) {
      if (!r.ok) { failed.value.push({ key: r.key, path: r.path, error: r.error }); continue; }
      if (r.key === 'status') status.value = r.data;
      else if (r.key === 'validate') validate.value = r.data;
      else if (r.key === 'gaps') gaps.value = r.data;
      else if (r.key === 'jobs') jobs.value = Array.isArray(r.data) ? r.data : (r.data && r.data.items) || [];
      else if (Object.prototype.hasOwnProperty.call(nextDomains, r.key)) nextDomains[r.key] = r.data;
    }
    domains.value = nextDomains;
    ariaLiveAnnounce(`总览已刷新：${metricCards.value.length} 项指标就绪${failed.value.length ? `，${failed.value.length} 项加载失败` : ''}`);
  } finally {
    loading.value = false;
  }
}

onMounted(load);
</script>

<style scoped>
.banner { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 12px; flex-wrap: wrap; }
.cards { row-gap: 12px; }
.stat { text-align: center; min-height: 118px; }
.stat.clickable { cursor: pointer; }
.stat.clickable:hover { border-color: var(--el-color-primary); }
.num { font-size: 26px; font-weight: 700; color: var(--accent); margin-top: 4px; }
.num.err { color: var(--danger); }
.num.warn { color: var(--warning); }
.lbl { color: var(--text-secondary); font-size: 12px; }
.sub { color: var(--text-secondary); font-size: 11px; margin-top: 4px; line-height: 16px; word-break: break-word; }
.tag-row { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 8px; }
.clickable { cursor: pointer; }
.gap-item { display: flex; align-items: baseline; justify-content: space-between; border: 1px solid var(--el-border-color-lighter); border-radius: 6px; padding: 6px 8px; margin-bottom: 6px; }
.quick { display: flex; gap: 8px; flex-wrap: wrap; }
.quick .el-button { margin-left: 0; }
</style>
