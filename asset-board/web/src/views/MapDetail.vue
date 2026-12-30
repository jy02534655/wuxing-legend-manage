<!--
  DEPRECATED（AB-PLAN-45 / AA+ 升级）：本文件为遗留视图，默认不硬删，保留作迁移参考。
  替代组件：web/src/views/MapList.vue + web/src/components/DetailDialog.vue
            + web/src/components/panels/MapDetailPanel.vue + SpawnRegionsEditor.vue（真缩略图/SVG 热点/刷怪区联动）。
  迁移口径：旧地址 /maps/:id 由 lib/routeMap.js 的 legacyMapDetailRedirect 重定向到 /maps?detail=<uid>。
  能力覆盖与处置清单：docs/交接-P2-AA到C.md §2。
-->
<template>
  <div v-loading="loading" class="page">
    <div class="crumbs">
      <el-button link @click="$router.push('/maps')">← 地图/刷怪</el-button>
      <span class="sep">/</span>
      <span class="cur">{{ asset?.name || '加载中…' }}</span>
    </div>

    <template v-if="asset">
      <el-card shadow="never" class="head-card">
        <div class="head">
          <div class="info">
            <div class="title">
              {{ asset.name }}
              <el-tag size="small" type="info">{{ asset.biz_key }}</el-tag>
              <el-tag v-if="asset.data?.tile_type" size="small">{{ asset.data.tile_type }}</el-tag>
              <el-tag v-if="asset.data?.is_safe_zone" size="small" type="success">安全区</el-tag>
              <el-tag v-if="asset.status === 'draft'" size="small" type="warning">草稿</el-tag>
              <el-tag v-else size="small" type="success">已发布</el-tag>
            </div>
            <div class="stats">
              <span v-for="s in asset.stats" :key="s.label"><b>{{ s.label }}</b> {{ s.value }}</span>
            </div>
            <div class="meta">
              来源：{{ asset.source_path || '—' }} · 分类：map（地图）· 本页只显示地图字段，共 {{ asset.schema?.length || 0 }} 个
            </div>
          </div>
          <div class="actions">
            <el-button @click="$router.push('/maps')">返回列表</el-button>
          </div>
        </div>
      </el-card>

      <el-card shadow="never" class="head-card">
        <template #header>
          <div class="hd">
            <span>图集缩略图 + 热点示意</span>
            <span class="sub">网格 {{ grid.w }}×{{ grid.h }} · 点 = 出生点 / 出入口 / 刷怪点</span>
          </div>
        </template>
        <div class="hot-wrap">
          <div class="atlas">
            <img v-if="asset.preview" :src="mediaUrl(asset.preview.path)" :alt="asset.name" />
            <span v-else class="none">无瓦片图集</span>
            <div class="sub" v-if="asset.preview">瓦片图集首图 assets/maps/{{ asset.data?.map_pack_id }}</div>
          </div>
          <div class="hot">
            <svg :viewBox="`0 0 ${grid.w} ${grid.h}`" preserveAspectRatio="xMidYMid meet" class="hot-svg">
              <rect :width="grid.w" :height="grid.h" fill="#1f2329" />
              <rect v-if="safe" :x="safe[0]" :y="safe[1]" :width="safe[2]" :height="safe[3]" fill="rgba(103,194,58,0.22)" stroke="#67c23a" :stroke-width="grid.w / 400" />
              <circle v-for="(p, i) in spawnPts" :key="'s' + i" :cx="p.x" :cy="p.y" :r="p.r" :fill="p.boss ? '#f56c6c' : '#e6a23c'" fill-opacity="0.85">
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
      </el-card>

      <el-row :gutter="12">
        <el-col :span="14">
          <el-card shadow="never" header="属性（常改组默认展开，其余折叠）">
            <ObjectEditor :asset="asset" @saved="onSaved" />
          </el-card>
        </el-col>
        <el-col :span="10">
          <el-card shadow="never" style="margin-bottom: 12px">
            <SpawnRegionsEditor :asset="asset" :kinds="spawnKinds" @changed="onSaved" />
          </el-card>

          <el-card shadow="never" style="margin-bottom: 12px">
            <template #header>
              <div class="hd">
                <span>刷怪概览 <span class="sub">{{ spawnRows.length }} 条</span></span>
                <el-input v-model="spawnQ" size="small" placeholder="按怪种筛选" clearable style="width: 140px" />
              </div>
            </template>
            <el-table :data="filteredSpawn" size="small" max-height="360">
              <el-table-column label="区域" prop="region" width="52" />
              <el-table-column label="怪种" min-width="120">
                <template #default="{ row }">
                  <el-link v-if="row.monster" type="primary" @click="$router.push(`/monsters/${row.monster.id}`)">{{ row.kind }}</el-link>
                  <span v-else>{{ row.kind }}</span>
                  <el-tag v-if="row.is_boss || row.boss_region" size="small" type="danger" style="margin-left: 4px">BOSS</el-tag>
                </template>
              </el-table-column>
              <el-table-column label="等级" width="76">
                <template #default="{ row }">{{ row.level_min }}–{{ row.level_max }}</template>
              </el-table-column>
              <el-table-column label="数量" prop="count" width="64" />
              <el-table-column label="上限" prop="live_cap" width="64" />
            </el-table>
            <el-empty v-if="!spawnRows.length" :image-size="52" description="该地图没有刷怪区" />
          </el-card>

          <el-card shadow="never">
            <template #header>出入口 <span class="sub">{{ links.length }} 个</span></template>
            <el-table :data="links" size="small" max-height="240">
              <el-table-column label="名称" prop="label" min-width="150" show-overflow-tooltip />
              <el-table-column label="目标地图" width="150">
                <template #default="{ row }">
                  <el-link v-if="row.mapAsset" type="primary" @click="$router.push(`/maps/${row.mapAsset.id}`)">{{ row.target_map }}</el-link>
                  <span v-else>{{ row.target_map }}</span>
                </template>
              </el-table-column>
              <el-table-column label="入口" prop="target_spawn" width="100" show-overflow-tooltip />
            </el-table>
            <el-empty v-if="!links.length" :image-size="52" description="没有配置出入口" />
          </el-card>
        </el-col>
      </el-row>
    </template>

    <el-empty v-else-if="!loading" description="未找到该地图">
      <el-button type="primary" @click="$router.push('/maps')">返回地图/刷怪列表</el-button>
    </el-empty>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage } from 'element-plus';
import { api, mediaUrl } from '../api.js';
import ObjectEditor from '../components/ObjectEditor.vue';
import SpawnRegionsEditor from '../components/SpawnRegionsEditor.vue';

const route = useRoute();
const asset = ref(null);
const loading = ref(false);
const spawnQ = ref('');
const monByKind = ref({});
const mapByKey = ref({});
const spawnKinds = ref([]);

async function load() {
  loading.value = true;
  asset.value = null;
  try {
    asset.value = await api(`/assets/${route.params.id}`);
  } catch (e) { ElMessage.error(e.message); } finally { loading.value = false; }
}

const spawnRows = computed(() => {
  const regions = asset.value?.data?.spawn_regions || [];
  const out = [];
  regions.forEach((r, i) => {
    (r.pool || []).forEach((p) => out.push({
      region: i + 1,
      kind: p.kind,
      level_min: p.level_min,
      level_max: p.level_max,
      count: p.count,
      live_cap: p.live_cap,
      is_boss: !!p.is_boss,
      boss_region: !!r.is_boss_region,
      monster: monByKind.value[p.kind] || null,
    }));
  });
  return out;
});
const filteredSpawn = computed(() => {
  const k = spawnQ.value.trim().toLowerCase();
  return k ? spawnRows.value.filter((r) => String(r.kind).toLowerCase().includes(k)) : spawnRows.value;
});
const links = computed(() => (asset.value?.data?.external_links || []).map((l) => ({ ...l, mapAsset: mapByKey.value[l.target_map] || null })));

// ── 热点示意（按网格坐标画 SVG）：出生点 / 入口 / 出入口 / 刷怪点 / 安全区 / BOSS 祭坛 ──
const grid = computed(() => {
  const d = asset.value?.data || {};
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
const entries = computed(() => Object.entries(asset.value?.data?.entry_spawns || {})
  .filter(([, v]) => v && Array.isArray(v.grid))
  .map(([k, v]) => ({ x: v.grid[0], y: v.grid[1], tip: `${v.label || k}（${k}）` })));
const exits = computed(() => (asset.value?.data?.external_links || [])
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
    tip: `${p.region_id || ''} 刷怪点：${(p.kinds || []).map((k) => k.kind).join(',') || '?'} ×${p.count ?? '?'} Lv${p.level_min ?? '?'}–${p.level_max ?? '?'}`,
  })));

function onSaved() { load(); }

watch(() => route.params.id, load, { immediate: true });

// 怪种 → 怪物资产（mob_<kind>_01），用于从刷怪概览跳怪物详情 + 编辑器下拉
api('/assets?category=monster&limit=500').then((d) => {
  const m = {};
  const kinds = new Set();
  for (const a of d.items) {
    const kind = a.biz_key.replace(/^mob_/, '').replace(/_\d+$/, '');
    kinds.add(kind);
    if (!m[kind]) m[kind] = { id: a.id, name: a.name, biz_key: a.biz_key };
  }
  monByKind.value = m;
  spawnKinds.value = [...kinds].sort();
}).catch(() => {});

api('/assets?category=map&limit=500&columns=map_pack_id').then((d) => {
  const m = {};
  for (const a of d.items) m[a.biz_key] = { id: a.id };
  mapByKey.value = m;
}).catch(() => {});
</script>

<style scoped>
.crumbs { margin-bottom: 8px; display: flex; align-items: center; gap: 6px; font-size: 13px; }
.crumbs .sep { color: var(--text-secondary); }
.crumbs .cur { color: var(--text-secondary); }
.head-card { margin-bottom: 12px; }
.head { display: flex; gap: 14px; align-items: center; }
.info { flex: 1; min-width: 0; }
.title { font-size: 18px; font-weight: 700; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.stats { margin-top: 6px; display: flex; gap: 16px; font-size: 13px; color: var(--text-primary); }
.stats b { color: var(--text-secondary); font-weight: 400; margin-right: 2px; }
.meta { margin-top: 4px; color: var(--text-secondary); font-size: 12px; }
.actions { flex: none; }
.hd { display: flex; align-items: center; justify-content: space-between; }
.sub { color: var(--text-secondary); font-size: 12px; font-weight: 400; margin-left: 4px; }
.hot-wrap { display: flex; gap: 14px; align-items: flex-start; }
.atlas { width: 200px; flex: none; text-align: center; }
.atlas img { max-width: 200px; max-height: 200px; background: var(--bg-tertiary); border-radius: 4px; image-rendering: pixelated; }
.atlas .none { display: inline-block; width: 200px; height: 120px; line-height: 120px; background: var(--bg-tertiary); color: var(--text-secondary); font-size: 12px; border-radius: 4px; }
.hot { flex: 1; min-width: 0; }
.hot-svg { width: 100%; height: 320px; border-radius: 4px; display: block; }
.legend { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 6px; font-size: 12px; color: var(--text-secondary); }
.dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 4px; vertical-align: middle; }
</style>
