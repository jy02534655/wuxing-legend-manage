<template>
  <el-card shadow="never" class="spawn-card">
    <template #header>
      <div class="hd">
        <span>刷怪区编辑（spawn_regions）<span class="sub">{{ rows.length }} 个区域</span></span>
        <div>
          <el-button link type="primary" size="small" @click="addRegion">+ 添加区域</el-button>
          <el-button type="primary" size="small" :loading="saving" @click="save">保存（草稿）</el-button>
        </div>
      </div>
    </template>

    <div v-for="(r, ri) in rows" :key="ri" class="region">
      <div class="region-head">
        <el-input v-model="r.region_id" size="small" style="width: 130px" placeholder="region_id" @input="touch" />
        <el-input v-model="r.region_description" size="small" style="width: 200px" placeholder="描述" @input="touch" />
        <el-input-number v-model="r.total_cap" :controls="false" :min="0" size="small" style="width: 90px" @change="touch" />
        <el-input-number v-model="r.respawn_delay" :controls="false" :min="0" size="small" style="width: 90px" @change="touch" />
        <el-checkbox v-model="r.is_safe" @change="touch">安全区</el-checkbox>
        <el-checkbox v-model="r.is_boss_region" @change="touch">BOSS区</el-checkbox>
        <el-button link type="danger" size="small" @click="rows.splice(ri, 1)">删除区域</el-button>
      </div>
      <div v-for="(p, pi) in r.pool" :key="pi" class="pool-row">
        <el-select v-model="p.kind" size="small" filterable clearable style="width: 150px" placeholder="怪种 kind" @change="touch">
          <el-option v-for="k in kinds" :key="k" :label="k" :value="k" />
        </el-select>
        <el-input-number v-model="p.level_min" :controls="false" :min="0" size="small" style="width: 80px" @change="touch" />
        <span class="dash">–</span>
        <el-input-number v-model="p.level_max" :controls="false" :min="0" size="small" style="width: 80px" @change="touch" />
        <el-input-number v-model="p.count" :controls="false" :min="0" size="small" style="width: 80px" @change="touch" />
        <el-input-number v-model="p.live_cap" :controls="false" :min="0" size="small" style="width: 80px" @change="touch" />
        <el-input-number v-model="p.respawn_delay" :controls="false" :min="0" size="small" style="width: 80px" @change="touch" />
        <el-checkbox v-model="p.is_boss" @change="touch">BOSS</el-checkbox>
        <el-button link type="danger" size="small" @click="r.pool.splice(pi, 1)">删除</el-button>
      </div>
      <el-button link type="primary" size="small" @click="addPool(r)">+ 添加怪种</el-button>
    </div>
    <el-empty v-if="!rows.length" :image-size="52" description="该地图没有刷怪区" />
    <div class="hint">只改 spawn_regions / spawn_key；保存后到「系统 → 发布回写」确认 diff 再写回 .tres 源文件（其余字段保持只读）。</div>
  </el-card>
</template>

<script setup>
import { ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { api } from '../api.js';

const props = defineProps({
  asset: { type: Object, required: true },
  kinds: { type: Array, default: () => [] },
});
const emit = defineEmits(['changed']);

const rows = ref([]);
const saving = ref(false);

function touch() { /* 触发保存可用 */ }

function hydrate() {
  const d = props.asset && props.asset.data ? props.asset.data : {};
  rows.value = JSON.parse(JSON.stringify(Array.isArray(d.spawn_regions) ? d.spawn_regions : []));
}

function addPool(r) {
  if (!Array.isArray(r.pool)) r.pool = [];
  r.pool.push({ kind: '', monster_id: '', level_min: 1, level_max: 1, count: 1, live_cap: 0, respawn_delay: 0, drop_set: 0, is_boss: false });
}

function addRegion() {
  rows.value.push({ region_id: '', region_description: '', rects: [], exclude_rects: [], pool: [], total_cap: 0, respawn_delay: 0, is_safe: false, is_boss_region: false, orig_region_id: '', region_size: 0 });
}

async function save() {
  const body = { data: { ...(props.asset.data || {}), spawn_regions: rows.value } };
  try {
    const r = await api(`/assets/${props.asset.id}`, { method: 'PUT', body });
    if (r.success) { ElMessage.success('已保存到库（草稿）'); emit('changed'); }
    else ElMessage.error((r.errors || [])[0]?.message || '保存失败');
  } catch (e) { ElMessage.error(e.message); }
}

watch(() => props.asset && props.asset.id, hydrate, { immediate: true });
</script>

<style scoped>
.spawn-card { margin-bottom: 12px; }
.hd { display: flex; align-items: center; justify-content: space-between; }
.sub { color: var(--text-secondary); font-size: 12px; font-weight: 400; margin-left: 4px; }
.region { border: 1px solid var(--border); border-radius: 6px; padding: 8px 10px; margin-bottom: 10px; }
.region-head { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-bottom: 6px; }
.pool-row { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin: 4px 0; }
.dash { color: var(--text-secondary); }
.hint { color: var(--text-secondary); font-size: 12px; margin-top: 6px; }
</style>
