<template>
  <div class="ref-wrap">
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

    <el-card shadow="never" class="ref-card rel">
      <template #header>
        <div class="hd">
          <span>引用关系</span>
          <el-tag v-if="groups" size="small" :type="relTotal ? 'warning' : 'success'">{{ relTotal ? `共 ${relTotal} 条` : '暂无引用关系' }}</el-tag>
        </div>
      </template>
      <div v-loading="loading" class="body">
        <div v-if="groups.inbound.length" class="sec">
          <div class="sec-title">被这些引用 <span class="n">{{ groups.inbound.length }}</span></div>
          <div class="chips">
            <el-button v-for="(r, i) in groups.inbound" :key="'in' + i" size="small" type="warning" plain @click="go(r)">
              {{ r.label }}<span class="sub"> · {{ r.category }} · {{ r.relation_label }}</span>
            </el-button>
          </div>
        </div>

        <div v-if="groups.outbound.length" class="sec">
          <div class="sec-title">引用了这些 <span class="n">{{ groups.outbound.length }}</span></div>
          <div class="chips">
            <el-button v-for="(r, i) in groups.outbound" :key="'out' + i" size="small" type="primary" plain @click="go(r)">
              {{ r.label }}<span class="sub"> · {{ r.category }} · {{ r.relation_label }}</span>
            </el-button>
          </div>
        </div>

        <div v-if="groups.textual.length" class="sec">
          <div class="sec-title">文本匹配（未纳入引用图） <span class="n">{{ groups.textual.length }}</span></div>
          <div class="chips">
            <el-button v-for="(r, i) in groups.textual" :key="'tx' + i" size="small" plain @click="go(r)">
              {{ r.label }}<span class="sub"> · {{ r.category }}</span>
            </el-button>
          </div>
        </div>

        <el-empty v-if="!relTotal" :image-size="60" description="引用图里没有与它相关的边" />
      </div>
    </el-card>
  </div>
</template>

<script setup>
import { ref, computed, watch } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { api } from '../api.js';
import { buildRelationGroups, relationTotal } from '../lib/refPanel.js';

const props = defineProps({
  assetId: { type: String, required: true },
  category: { type: String, default: '' },
  refresh: { type: Number, default: 0 },
});
const router = useRouter();
const impact = ref(null);
const groups = ref({ inbound: [], outbound: [], textual: [] });
const loading = ref(false);
const relTotal = computed(() => relationTotal(groups.value));

async function load() {
  loading.value = true;
  try {
    const [imp, rf] = await Promise.all([
      api(`/assets/${props.assetId}/impact`),
      api(`/assets/${props.assetId}/refs`),
    ]);
    impact.value = imp;
    groups.value = buildRelationGroups(rf);
  } catch (e) {
    ElMessage.error(e.message);
  } finally { loading.value = false; }
}

function go(r) { if (r && r.path) router.push(r.path); }

watch(() => [props.assetId, props.refresh], load, { immediate: true });
</script>

<style scoped>
.ref-wrap { display: flex; flex-direction: column; gap: 12px; }
.hd { display: flex; align-items: center; justify-content: space-between; }
.body { min-height: 60px; }
.sec { margin-bottom: 14px; }
.sec-title { font-size: 13px; font-weight: 600; margin-bottom: 6px; }
.n { color: var(--text-secondary); font-weight: 400; font-size: 12px; margin-left: 4px; }
.chips { display: flex; flex-wrap: wrap; gap: 6px; }
.chips .el-button { margin-left: 0; }
.sub { color: var(--text-secondary); font-size: 11px; }
</style>
