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

      <el-row :gutter="12">
        <el-col :span="14">
          <el-card shadow="never" header="属性（常改组默认展开，其余折叠）">
            <ObjectEditor :asset="asset" @saved="onSaved" />
          </el-card>
        </el-col>
        <el-col :span="10">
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
import { api } from '../api.js';
import ObjectEditor from '../components/ObjectEditor.vue';

const route = useRoute();
const asset = ref(null);
const loading = ref(false);
const spawnQ = ref('');
const monByKind = ref({});
const mapByKey = ref({});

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

function onSaved() { load(); }

watch(() => route.params.id, load, { immediate: true });

// 怪种 → 怪物资产（mob_<kind>_01），用于从刷怪概览跳怪物详情
api('/assets?category=monster&limit=500').then((d) => {
  const m = {};
  for (const a of d.items) {
    const kind = a.biz_key.replace(/^mob_/, '').replace(/_\d+$/, '');
    if (!m[kind]) m[kind] = { id: a.id, name: a.name, biz_key: a.biz_key };
  }
  monByKind.value = m;
}).catch(() => {});

api('/assets?category=map&limit=500&columns=map_pack_id').then((d) => {
  const m = {};
  for (const a of d.items) m[a.biz_key] = { id: a.id };
  mapByKey.value = m;
}).catch(() => {});
</script>

<style scoped>
.crumbs { margin-bottom: 8px; display: flex; align-items: center; gap: 6px; font-size: 13px; }
.crumbs .sep { color: #c0c4cc; }
.crumbs .cur { color: #606266; }
.head-card { margin-bottom: 12px; }
.head { display: flex; gap: 14px; align-items: center; }
.info { flex: 1; min-width: 0; }
.title { font-size: 18px; font-weight: 700; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.stats { margin-top: 6px; display: flex; gap: 16px; font-size: 13px; color: #303133; }
.stats b { color: #909399; font-weight: 400; margin-right: 2px; }
.meta { margin-top: 4px; color: #a8abb2; font-size: 12px; }
.actions { flex: none; }
.hd { display: flex; align-items: center; justify-content: space-between; }
.sub { color: #909399; font-size: 12px; font-weight: 400; margin-left: 4px; }
</style>
