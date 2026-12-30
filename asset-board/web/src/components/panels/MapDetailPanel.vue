<template>
  <div v-loading="loading" class="detail-panel">
    <!-- 概览：摘要 + 按怪种汇总 -->
    <template v-if="tab === 'summary'">
      <div v-if="summary.regions === 0" class="no-spawn">
        <el-alert type="info" :closable="false" show-icon title="无刷怪区：该地图没有配置 spawn_regions / spawn_points，不显示 0 怪的假摘要。" />
      </div>
      <div v-else class="sum-cards">
        <div class="sum-card"><b>{{ summary.regions }}</b><span>刷怪区</span></div>
        <div class="sum-card"><b>{{ summary.kinds }}</b><span>怪种</span></div>
        <div class="sum-card"><b>{{ summary.total_cap }}</b><span>总上限</span></div>
        <div class="sum-card">
          <b>{{ summary.lv_min !== null && summary.lv_min !== undefined ? `Lv ${summary.lv_min}–${summary.lv_max ?? summary.lv_min}` : '—' }}</b>
          <span>等级段</span>
        </div>
        <div class="sum-card"><b>{{ summary.has_boss ? '有' : '无' }}</b><span>BOSS</span></div>
      </div>

      <div v-if="(summary.top_kinds || []).length" class="top-kinds">
        <span class="hint">主要怪种：</span>
        <el-tag
          v-for="k in summary.top_kinds"
          :key="k.kind"
          size="small"
          :type="selectedKind === k.kind ? 'primary' : 'info'"
          style="cursor: pointer"
          @click="toggleKind(k.kind)"
        >{{ k.kind }} · {{ k.regions }} 区 / 上限 {{ k.cap }}</el-tag>
      </div>

      <el-table v-if="(data.by_kind || []).length" :data="data.by_kind" size="small" class="by-kind" @row-click="(row) => toggleKind(row.kind)">
        <el-table-column label="怪种" min-width="150">
          <template #default="{ row }">
            <span :class="{ 'row-active': selectedKind === row.kind }">{{ row.kind }}</span>
            <el-tag v-if="row.is_boss" size="small" type="danger" style="margin-left: 4px">BOSS</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="区域数" prop="regions" width="80" />
        <el-table-column label="总上限" prop="total_cap" width="80" />
        <el-table-column label="等级段" width="110">
          <template #default="{ row }">{{ row.lv_min !== null && row.lv_min !== undefined ? `Lv ${row.lv_min}–${row.lv_max ?? row.lv_min}` : '—' }}</template>
        </el-table-column>
      </el-table>
      <div v-if="(data.by_kind || []).length" class="hint">点击怪种行可筛选「刷怪区」页签中的对应怪种；点击「热点」页签中的刷怪点可按区域联动。</div>
    </template>

    <!-- 热点：图集缩略图 + SVG 热点 + 区域点选 -->
    <template v-else-if="tab === 'hotspot'">
      <div class="hot-wrap">
        <div class="atlas">
          <PreviewImage :image="card.image" :alt="card.title || '地图'" ratio="16 / 9" fit="contain" />
          <div class="sub">网格 {{ grid.w }}×{{ grid.h }} · 瓦片包 {{ asset?.data?.map_pack_id || '—' }}</div>
          <div v-if="imgMissing" class="sub">图集首图缺失：仅显示占位，不伪造缩略图。</div>
        </div>
        <div class="hot">
          <svg :viewBox="`0 0 ${grid.w} ${grid.h}`" preserveAspectRatio="xMidYMid meet" class="hot-svg">
            <rect :width="grid.w" :height="grid.h" fill="#1f2329" />
            <rect v-if="safe" :x="safe[0]" :y="safe[1]" :width="safe[2]" :height="safe[3]" fill="rgba(103,194,58,0.22)" stroke="#67c23a" :stroke-width="grid.w / 400" />
            <circle
              v-for="(p, i) in spawnPts"
              :key="'s' + i"
              :cx="p.x" :cy="p.y" :r="p.r"
              :fill="p.boss ? '#f56c6c' : (selectedRegion && p.regionId === selectedRegion ? '#409eff' : '#e6a23c')"
              fill-opacity="0.85"
              class="hot-pt"
              @click="p.regionId && selectRegion(p.regionId)"
            >
              <title>{{ p.tip }}</title>
            </circle>
            <circle v-for="(e, i) in entries" :key="'e' + i" :cx="e.x" :cy="e.y" :r="grid.w / 90" fill="#409eff">
              <title>{{ e.tip }}</title>
            </circle>
            <circle v-for="(l, i) in exits" :key="'x' + i" :cx="l.x" :cy="l.y" :r="grid.w / 90" fill="#e6a23c" stroke="#fff" :stroke-width="grid.w / 600">
              <title>{{ l.tip }}</title>
            </circle>
            <rect v-if="player" :x="player.x - grid.w / 120" :y="player.y - grid.w / 120" :width="grid.w / 60" :height="grid.w / 60" fill="#67c23a">
              <title>玩家出生点 {{ player.tip }}</title>
            </rect>
            <circle v-if="bossAltar" :cx="bossAltar.x" :cy="bossAltar.y" :r="grid.w / 70" fill="#f56c6c" stroke="#fff" :stroke-width="grid.w / 600">
              <title>BOSS 祭坛 {{ bossAltar.tip }}</title>
            </circle>
          </svg>
          <div class="legend">
            <span><i class="dot" style="background: #67c23a"></i>玩家出生 / 安全区</span>
            <span><i class="dot" style="background: #409eff"></i>入口点 {{ entries.length }}</span>
            <span><i class="dot" style="background: #e6a23c"></i>出入口 {{ exits.length }}</span>
            <span><i class="dot" style="background: #e6a23c; opacity: 0.6"></i>刷怪点 {{ spawnPts.length }}</span>
            <span><i class="dot" style="background: #f56c6c"></i>BOSS / 祭坛</span>
          </div>
        </div>
      </div>

      <div class="region-chips">
        <span class="hint">刷怪区（点选联动刷怪表）：</span>
        <el-tag
          v-for="r in regionRows"
          :key="r.key"
          size="small"
          :type="selectedRegion === r.key ? 'primary' : 'info'"
          style="cursor: pointer"
          @click="selectRegion(selectedRegion === r.key ? '' : r.key)"
        >{{ r.label }}</el-tag>
        <span v-if="!regionRows.length" class="hint">没有刷怪区</span>
        <el-button v-if="selectedRegion" link size="small" @click="selectedRegion = ''">清除选择</el-button>
      </div>
    </template>

    <!-- 刷怪区：复用 SpawnRegionsEditor + 点选联动表 -->
    <template v-else-if="tab === 'spawn'">
      <template v-if="asset">
        <SpawnRegionsEditor :asset="asset" :kinds="spawnKinds" @changed="onChanged" />
      </template>
      <el-card shadow="never" class="mb">
        <template #header>
          <div class="hd">
            <span>刷怪明细 <span class="sub">{{ filteredSpawn.length }} / {{ spawnRows.length }} 条</span></span>
            <div class="filters">
              <el-tag v-if="selectedKind" closable size="small" @close="selectedKind = ''">怪种：{{ selectedKind }}</el-tag>
              <el-tag v-if="selectedRegion" closable size="small" @close="selectedRegion = ''">区域：{{ selectedRegion }}</el-tag>
              <el-input v-model="spawnQ" size="small" placeholder="按怪种筛选" clearable style="width: 140px" />
            </div>
          </div>
        </template>
        <el-table :data="filteredSpawn" size="small" max-height="320" @row-click="(row) => selectRegion(row.regionKey)">
          <el-table-column label="区域" prop="region" width="64" />
          <el-table-column label="怪种" min-width="130">
            <template #default="{ row }">
              <span>{{ row.kind }}</span>
              <el-tag v-if="row.is_boss || row.boss_region" size="small" type="danger" style="margin-left: 4px">BOSS</el-tag>
            </template>
          </el-table-column>
          <el-table-column label="等级" width="82">
            <template #default="{ row }">{{ row.level_min }}–{{ row.level_max }}</template>
          </el-table-column>
          <el-table-column label="数量" prop="count" width="64" />
          <el-table-column label="上限" prop="live_cap" width="64" />
          <el-table-column label="间隔秒" prop="respawn_delay" width="70" />
        </el-table>
        <el-empty v-if="!spawnRows.length" :image-size="52" description="该地图没有刷怪区" />
      </el-card>
    </template>

    <!-- 出入口 -->
    <template v-else-if="tab === 'exits'">
      <el-card shadow="never" class="mb">
        <template #header>出入口连接 <span class="sub">{{ (data.exits || []).length }} 个</span></template>
        <el-table v-if="(data.exits || []).length" :data="data.exits" size="small">
          <el-table-column label="名称" prop="label" min-width="160" show-overflow-tooltip />
          <el-table-column label="目标地图" prop="target_map" width="170" show-overflow-tooltip />
          <el-table-column label="目标入口" prop="target_spawn" width="120" show-overflow-tooltip />
          <el-table-column label="坐标" width="110">
            <template #default="{ row }">{{ Array.isArray(row.grid) ? row.grid.join(',') : '—' }}</template>
          </el-table-column>
        </el-table>
        <el-empty v-else :image-size="52" description="没有配置出入口（external_links）" />
      </el-card>
      <el-card shadow="never" class="mb">
        <template #header>入口点 <span class="sub">{{ entryRows.length }} 个</span></template>
        <el-table v-if="entryRows.length" :data="entryRows" size="small">
          <el-table-column label="标识" prop="key" width="150" />
          <el-table-column label="名称" prop="label" min-width="160" />
          <el-table-column label="坐标" width="120">
            <template #default="{ row }">{{ Array.isArray(row.grid) ? row.grid.join(',') : '—' }}</template>
          </el-table-column>
        </el-table>
        <el-empty v-else :image-size="52" description="没有配置入口点（entry_spawns）" />
      </el-card>
    </template>

    <!-- 属性 -->
    <template v-else-if="tab === 'attrs'">
      <template v-if="asset">
        <div class="section-title">
          <span>地图属性</span>
          <span class="sub">spawn_regions 在「刷怪区」页签专用编辑，这里不重复出现；保存草稿后到发布页确认 diff</span>
        </div>
        <ObjectEditor
          :key="`map:${asset.id}:${asset.updated_at || ''}`"
          :asset="asset"
          :visible-fields="mapVisibleFields"
          @saved="onSaved"
          @dirty="(v) => $emit('dirty', v)"
        />
      </template>
      <el-empty v-else-if="!loading" :image-size="56" description="地图资产未找到" />
    </template>

    <!-- 关联 -->
    <template v-else-if="tab === 'refs'">
      <RefPanel v-if="data.asset_id" :asset-id="data.asset_id" category="map" :refresh="refsTick" />
    </template>
  </div>
</template>

<script setup>
// MapDetailPanel — 地图详情：摘要/按怪种汇总、SVG 热点、SpawnRegionsEditor、出入口、属性、关联
import { computed, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { api } from '../../api.js';
import ObjectEditor from '../ObjectEditor.vue';
import RefPanel from '../RefPanel.vue';
import SpawnRegionsEditor from '../SpawnRegionsEditor.vue';
import PreviewImage from '../PreviewImage.vue';
import { MAP_VISIBLE } from '../../lib/panelFields.js';
import { normalizeImage } from '../../lib/cardModels.js';

const props = defineProps({
  uid: { type: String, default: '' },
  data: { type: Object, required: true },
  assets: { type: Object, default: null },
  tab: { type: String, default: 'summary' },
});
const emit = defineEmits(['saved', 'open', 'dirty']);

const asset = ref(null);
const loading = ref(false);
const refsTick = ref(0);
const monsterKinds = ref([]);
const spawnQ = ref('');
const selectedRegion = ref('');
const selectedKind = ref('');

const card = computed(() => props.data.card || {});
const imgMissing = computed(() => normalizeImage(card.value.image).missing);
const summary = computed(() => props.data.summary || {});
const mapVisibleFields = MAP_VISIBLE;

const grid = computed(() => {
  const d = asset.value?.data || props.data.data || {};
  return { w: Number(d.grid_w) || 100, h: Number(d.grid_h) || 100 };
});
const safe = computed(() => {
  const r = asset.value?.data?.local_safe_rect;
  return Array.isArray(r) && r.length === 4 ? r : null;
});
const player = computed(() => {
  const g = asset.value?.data?.player_spawn_grid;
  return Array.isArray(g) ? { x: g[0], y: g[1], tip: g.join(',') } : null;
});
const entryRows = computed(() => {
  const raw = asset.value?.data?.entry_spawns ?? props.data.entry_spawns;
  if (Array.isArray(raw)) return raw.map((v, i) => ({ key: v.key || String(i), label: v.label || v.name || '', grid: v.grid }));
  if (raw && typeof raw === 'object') return Object.entries(raw).map(([k, v]) => ({ key: k, label: (v && (v.label || v.name)) || '', grid: v && v.grid }));
  return [];
});
const entries = computed(() => entryRows.value
  .filter((v) => Array.isArray(v.grid))
  .map((v) => ({ x: v.grid[0], y: v.grid[1], tip: `${v.label || v.key}（${v.key}）` })));
const exits = computed(() => (props.data.exits || asset.value?.data?.external_links || [])
  .filter((l) => Array.isArray(l.grid))
  .map((l) => ({ x: l.grid[0], y: l.grid[1], tip: `${l.label || ''} → ${l.target_map}` })));
const bossAltar = computed(() => {
  const g = asset.value?.data?.boss_altar_grid;
  return Array.isArray(g) ? { x: g[0], y: g[1], tip: g.join(',') } : null;
});
const spawnPts = computed(() => (asset.value?.data?.spawn_points || [])
  .filter((p) => Array.isArray(p.grid_pos))
  .map((p) => ({
    x: p.grid_pos[0],
    y: p.grid_pos[1],
    r: Math.max(grid.value.w / 160, 1.5),
    boss: !!p.is_boss,
    regionId: p.region_id !== undefined && p.region_id !== null ? String(p.region_id) : '',
    tip: `${p.region_id || ''} 刷怪点：${(p.kinds || []).map((k) => k.kind).join(',') || '?'} ×${p.count ?? '?'} Lv${p.level_min ?? '?'}–${p.level_max ?? '?'}`,
  })));

const regionRows = computed(() => {
  const regions = asset.value?.data?.spawn_regions;
  const raw = Array.isArray(regions) ? regions : [];
  return raw.map((r, i) => {
    const key = r.region_id !== undefined && r.region_id !== '' ? String(r.region_id) : `#${i + 1}`;
    return { key, idx: i + 1, label: `${i + 1}. ${r.region_description || r.region_id || key}` };
  });
});

const spawnRows = computed(() => {
  const regions = asset.value?.data?.spawn_regions;
  const list = Array.isArray(regions) ? regions : [];
  const out = [];
  list.forEach((r, i) => {
    const key = r.region_id !== undefined && r.region_id !== '' ? String(r.region_id) : `#${i + 1}`;
    (r.pool || []).forEach((p) => out.push({
      region: i + 1,
      regionKey: key,
      kind: p.kind,
      level_min: p.level_min,
      level_max: p.level_max,
      count: p.count,
      live_cap: p.live_cap,
      respawn_delay: p.respawn_delay,
      is_boss: !!p.is_boss,
      boss_region: !!r.is_boss_region,
    }));
  });
  return out;
});

const spawnKinds = computed(() => [...new Set([
  ...spawnRows.value.map((r) => r.kind).filter(Boolean),
  ...monsterKinds.value,
])].sort());

const filteredSpawn = computed(() => {
  const k = spawnQ.value.trim().toLowerCase();
  return spawnRows.value.filter((r) => {
    if (selectedKind.value && r.kind !== selectedKind.value) return false;
    if (selectedRegion.value && r.regionKey !== selectedRegion.value) return false;
    if (k && !String(r.kind).toLowerCase().includes(k)) return false;
    return true;
  });
});

function selectRegion(key) {
  selectedRegion.value = selectedRegion.value === key ? '' : key;
}
function toggleKind(kind) {
  selectedKind.value = selectedKind.value === kind ? '' : kind;
}

async function loadAsset() {
  loading.value = true;
  asset.value = null;
  try {
    const id = props.data.asset_id || (props.assets && props.assets.primary && props.assets.primary.asset_id);
    if (id) asset.value = await api(`/assets/${id}`);
  } catch (e) {
    ElMessage.error(e.message);
  } finally { loading.value = false; }
}
function onChanged() {
  refsTick.value++;
  loadAsset();
  emit('saved', { scope: 'child', assetId: props.data.asset_id });
}
function onSaved(a) {
  if (a && a.id) asset.value = { ...asset.value, ...a };
  refsTick.value++;
  emit('saved', { scope: 'primary', assetId: props.data.asset_id, asset: a });
}

watch(() => [props.uid, props.data && props.data.asset_id], loadAsset, { immediate: true });

// 怪种下拉候选：来自当前刷怪区 + 怪物资产（mob_<kind>_01）
api('/assets?category=monster&limit=500&columns=monster_id').then((d) => {
  const kinds = new Set();
  for (const a of d.items || []) {
    const kind = String(a.biz_key || '').replace(/^mob_/, '').replace(/_\d+$/, '');
    if (kind) kinds.add(kind);
  }
  monsterKinds.value = [...kinds];
}).catch(() => {});
</script>

<style scoped>
.detail-panel { padding: 2px 2px 12px; }
.sum-cards { display: flex; gap: 10px; flex-wrap: wrap; margin-bottom: 12px; }
.sum-card { min-width: 92px; padding: 8px 12px; border: 1px solid var(--border); border-radius: 8px; background: var(--bg-card); display: flex; flex-direction: column; gap: 2px; }
.sum-card b { font-size: 18px; color: var(--accent); }
.sum-card span { font-size: 12px; color: var(--text-secondary); }
.top-kinds { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 10px; }
.by-kind :deep(.el-table__row) { cursor: pointer; }
.row-active { color: var(--accent); font-weight: 600; }
.no-spawn { margin-bottom: 12px; }
.hot-wrap { display: flex; gap: 14px; align-items: flex-start; flex-wrap: wrap; }
.atlas { width: 260px; flex: none; }
.atlas .sub { color: var(--text-secondary); font-size: 12px; margin-top: 4px; }
.hot { flex: 1; min-width: 280px; }
.hot-svg { width: 100%; height: 340px; border-radius: 4px; display: block; background: #1f2329; }
.hot-pt { cursor: pointer; }
.legend { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 6px; font-size: 12px; color: var(--text-secondary); }
.dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 4px; vertical-align: middle; }
.region-chips { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 12px; }
.region-chips .el-tag { cursor: pointer; }
.hd { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.filters { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.section-title { display: flex; align-items: center; gap: 8px; font-weight: 600; font-size: 13px; margin: 4px 0 8px; }
.sub { color: var(--text-secondary); font-size: 12px; font-weight: 400; }
.mb { margin-bottom: 12px; }
.hint { color: var(--text-secondary); font-size: 12px; }
</style>
