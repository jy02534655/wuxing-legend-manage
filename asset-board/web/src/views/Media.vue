<template>
  <div>
    <el-card shadow="never" class="bar">
      <div class="row">
        <el-radio-group v-model="kind" size="small" @change="reload">
          <el-radio-button label="">全部</el-radio-button>
          <el-radio-button label="sprite_strip">序列帧</el-radio-button>
          <el-radio-button label="tileset">地图瓦片</el-radio-button>
          <el-radio-button label="portrait">头像</el-radio-button>
          <el-radio-button label="icon">道具图标</el-radio-button>
        </el-radio-group>
        <el-select v-model="group" placeholder="分组" style="width: 150px" clearable @change="reload">
          <el-option label="怪物 enemy" value="enemy" />
          <el-option label="NPC npc" value="npc" />
          <el-option label="玩家 player" value="player" />
          <el-option label="地图 map" value="map" />
          <el-option label="怪物头像 monster_face" value="monster_face" />
          <el-option label="NPC 头像 npc_face" value="npc_face" />
          <el-option label="道具图标 item_icon" value="item_icon" />
        </el-select>
        <el-input v-model="q" placeholder="按名称搜索" style="width: 220px" clearable @keyup.enter="reload" @clear="reload" />
        <el-button type="primary" @click="reload">搜索</el-button>
        <span class="total" style="margin-left: auto">共 {{ total }} 个</span>
      </div>
    </el-card>

    <div class="grid">
      <el-card v-for="m in items" :key="m.id" shadow="hover" class="cell" :body-style="{ padding: '8px' }" @click="preview = m">
        <div class="thumb"><img :src="mediaUrl(m.path)" loading="lazy" :alt="m.meta.name" /></div>
        <div class="name">{{ m.meta.name || m.path }}</div>
        <div class="sub">{{ m.kind }}<span v-if="m.meta.actions"> · {{ m.meta.actions.join('/') }}</span></div>
        <div class="actions">
          <el-button v-if="m.asset" size="small" type="primary" link @click.stop="editAsset(m.asset)">编辑属性 → {{ m.asset.name }}</el-button>
        </div>
      </el-card>
    </div>

    <div class="pager">
      <el-pagination v-model:current-page="page" :page-size="limit" :total="total" layout="prev, pager, next, jumper" @current-change="load" />
    </div>

    <el-dialog v-model="previewOpen" :title="preview ? `${preview.meta.name || preview.path}` : ''" width="720px">
      <div v-if="preview" class="preview">
        <img :src="mediaUrl(preview.path)" :alt="preview.meta.name" />
        <pre class="meta">{{ JSON.stringify(preview.meta, null, 2) }}</pre>
      </div>
    </el-dialog>
  </div>
</template>

<script setup>
import { onMounted, ref, computed, watch } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { api, qs, mediaUrl } from '../api.js';

const router = useRouter();
const kind = ref('');
const group = ref('');
const q = ref('');
const items = ref([]);
const total = ref(0);
const page = ref(1);
const limit = ref(60);
const preview = ref(null);
const previewOpen = computed({
  get: () => !!preview.value,
  set: (v) => { if (!v) preview.value = null; },
});

async function load() {
  try {
    const d = await api('/media' + qs({ kind: kind.value, group: group.value, q: q.value, page: page.value, limit: limit.value }));
    items.value = d.items;
    total.value = d.total;
  } catch (e) { ElMessage.error(e.message); }
}
function reload() { page.value = 1; load(); }

// 素材卡片上的「编辑属性」→ 对应道具 / 怪物 / 地图的详情页（按名称或 Idx 已由 /api/media 匹配好）
function editAsset(a) {
  const base = { item: '/items', monster: '/monsters', map: '/maps' }[a.category];
  router.push(base ? `${base}/${a.id}` : `/catalog/${a.category}/${a.id}`);
}

onMounted(load);
</script>

<style scoped>
.bar { margin-bottom: 12px; }
.row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.total { color: #909399; font-size: 12px; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 10px; }
.cell { cursor: pointer; }
.thumb { height: 120px; display: flex; align-items: center; justify-content: center; background: #f5f7fa; border-radius: 4px; overflow: hidden; }
.thumb img { max-width: 100%; max-height: 120px; image-rendering: pixelated; }
.name { margin-top: 6px; font-size: 13px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sub { color: #909399; font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.actions { height: 22px; }
.pager { display: flex; justify-content: flex-end; margin-top: 12px; }
.preview { display: flex; gap: 16px; align-items: flex-start; }
.preview img { max-width: 320px; max-height: 420px; background: #f5f7fa; image-rendering: pixelated; }
.meta { flex: 1; font-size: 12px; background: #f5f7fa; padding: 10px; border-radius: 4px; overflow: auto; max-height: 420px; margin: 0; }
</style>
