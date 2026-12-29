<template>
  <el-card shadow="never" class="ref-card">
    <template #header>
      <div class="hd">
        <span>被引用</span>
        <el-tag v-if="impact" size="small" :type="impact.total ? 'warning' : 'success'">{{ impact.total ? `共 ${impact.total} 处` : '暂无引用' }}</el-tag>
      </div>
    </template>
    <div v-loading="loading" class="body">
      <template v-if="impact">
        <div v-if="impact.monsters.length" class="sec">
          <div class="sec-title">掉落它的怪物 <span class="n">{{ impact.monsters.length }}</span></div>
          <div class="chips">
            <el-button v-for="m in impact.monsters" :key="m.id" size="small" type="primary" plain @click="$router.push(`/monsters/${m.id}`)">
              {{ m.name }}<span class="sub"> · {{ m.table_key }}</span>
            </el-button>
          </div>
        </div>

        <div v-if="impact.drops.length" class="sec">
          <div class="sec-title">掉落表 <span class="n">{{ impact.drops.length }}</span></div>
          <el-table :data="impact.drops" size="small">
            <el-table-column label="掉落表" prop="table_key" min-width="120" show-overflow-tooltip />
            <el-table-column label="权重" prop="weight" width="64" />
            <el-table-column label="数量" width="70">
              <template #default="{ row }">{{ row.min_qty }}–{{ row.max_qty }}</template>
            </el-table-column>
            <el-table-column label="" width="92">
              <template #default="{ row }">
                <el-button link type="primary" @click="$router.push({ path: '/system/prob', query: { table: row.table_key } })">查看概率表</el-button>
              </template>
            </el-table-column>
          </el-table>
        </div>

        <div v-if="impact.shops.length" class="sec">
          <div class="sec-title">商店 <span class="n">{{ impact.shops.length }}</span></div>
          <div class="chips">
            <el-button v-for="s in impact.shops" :key="s.biz_key" size="small" plain @click="$router.push(`/catalog/shop/${s.id}`)">{{ s.name || s.biz_key }}</el-button>
          </div>
        </div>

        <div v-if="impact.quests.length" class="sec">
          <div class="sec-title">任务 <span class="n">{{ impact.quests.length }}</span></div>
          <div class="chips">
            <el-button v-for="q in impact.quests" :key="q.biz_key" size="small" plain @click="$router.push(`/catalog/quest/${q.id}`)">{{ q.name || q.biz_key }}</el-button>
          </div>
        </div>

        <div v-if="impact.spawns && impact.spawns.length" class="sec">
          <div class="sec-title">刷怪配置 <span class="n">{{ impact.spawns.length }}</span></div>
          <el-table :data="impact.spawns" size="small">
            <el-table-column label="地图" prop="map" min-width="120" show-overflow-tooltip />
            <el-table-column label="等级" width="80">
              <template #default="{ row }">{{ row.level_min }}–{{ row.level_max }}</template>
            </el-table-column>
            <el-table-column label="数量" prop="count" width="64" />
            <el-table-column label="" width="70">
              <template #default="{ row }">
                <el-button link type="primary" @click="$router.push(`/maps/${row.map_asset_id}`)">查看地图</el-button>
              </template>
            </el-table-column>
          </el-table>
        </div>

        <el-empty v-if="!impact.total" :image-size="60" description="没有任何掉落表 / 商店 / 任务 / 刷怪配置引用它" />
      </template>
    </div>
  </el-card>
</template>

<script setup>
import { ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { api } from '../api.js';

const props = defineProps({
  assetId: { type: String, required: true },
  category: { type: String, default: '' },
  refresh: { type: Number, default: 0 },
});
const impact = ref(null);
const loading = ref(false);

async function load() {
  loading.value = true;
  try { impact.value = await api(`/assets/${props.assetId}/impact`); } catch (e) { ElMessage.error(e.message); } finally { loading.value = false; }
}
watch(() => [props.assetId, props.refresh], load, { immediate: true });
</script>

<style scoped>
.hd { display: flex; align-items: center; justify-content: space-between; }
.body { min-height: 60px; }
.sec { margin-bottom: 14px; }
.sec-title { font-size: 13px; font-weight: 600; margin-bottom: 6px; }
.n { color: var(--text-secondary); font-weight: 400; font-size: 12px; margin-left: 4px; }
.chips { display: flex; flex-wrap: wrap; gap: 6px; }
.chips .el-button { margin-left: 0; }
.sub { color: var(--text-secondary); font-size: 11px; }
</style>
