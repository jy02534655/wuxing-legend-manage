<!--
  DEPRECATED（AB-PLAN-45 / AA+ 升级）：本文件为遗留视图，默认不硬删，保留作迁移参考。
  替代组件：web/src/views/MonsterList.vue + web/src/components/DetailDialog.vue
            + web/src/components/panels/MonsterDetailPanel.vue（属性/掉落组/出没地图跳转）。
  迁移口径：旧地址 /monsters/:id、/original-monsters/:id 由 lib/routeMap.js 的
            legacyMonsterDetailRedirect 重定向到 /monsters?detail=<uid>。
  能力覆盖与处置清单：docs/交接-P2-AA到C.md §2。
-->
<template>
  <div v-loading="loading" class="page">
    <div class="crumbs">
      <el-button link @click="$router.push(listPath)">← {{ listLabel }}</el-button>
      <span class="sep">/</span>
      <span class="cur">{{ asset?.name || '加载中…' }}</span>
    </div>

    <template v-if="asset">
      <el-card shadow="never" class="head-card">
        <div class="head">
          <div class="thumb">
            <img v-if="asset.preview" :src="mediaUrl(asset.preview.path)" :alt="asset.name" />
            <span v-else class="none">无序列帧</span>
          </div>
          <div class="info">
            <div class="title">
              {{ asset.name }}
              <el-tag size="small" type="info">{{ asset.biz_key }}</el-tag>
              <el-tag v-if="asset.status === 'draft'" size="small" type="warning">草稿</el-tag>
              <el-tag v-else size="small" type="success">已发布</el-tag>
              <el-tag v-if="category === 'monster'" size="small" type="info">.tres · 暂不可发布</el-tag>
            </div>
            <div class="stats">
              <span v-for="s in asset.stats" :key="s.label"><b>{{ s.label }}</b> {{ s.value }}</span>
            </div>
            <div class="meta">
              来源：{{ asset.source_path || '—' }} · 分类：{{ asset.category }}（{{ categoryLabel }}）· 本页只显示{{ category === 'monster' ? '怪物' : '原版怪物' }}字段，共 {{ asset.schema?.length || 0 }} 个
            </div>
          </div>
          <div class="actions">
            <DeleteAsset :asset="asset" :list-path="listPath" style="margin-right: 8px" />
            <el-button @click="$router.push(listPath)">返回列表</el-button>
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
          <OriginalDropList v-if="category === 'original_monster'" :monster-id="asset.data.original_monster_id" :monster-name="asset.name" @changed="onSaved" />
          <DropList v-else :asset="asset" @changed="onSaved" />
          <RefPanel style="margin-top: 12px" :asset-id="asset.id" :category="asset.category" :refresh="tick" />
        </el-col>
      </el-row>
    </template>

    <el-empty v-else-if="!loading" description="未找到该{{ category === 'monster' ? '怪物' : '原版怪物' }}">
      <el-button type="primary" @click="$router.push(listPath)">返回{{ listLabel }}列表</el-button>
    </el-empty>
  </div>
</template>

<script setup>
import { ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage } from 'element-plus';
import { api, mediaUrl } from '../api.js';
import ObjectEditor from '../components/ObjectEditor.vue';
import DropList from '../components/DropList.vue';
import OriginalDropList from '../components/OriginalDropList.vue';
import RefPanel from '../components/RefPanel.vue';
import DeleteAsset from '../components/DeleteAsset.vue';

const route = useRoute();
// A2：详情组件被 /monsters 与 /original-monsters 共用
const category = String(route.meta.category || 'monster');
const listPath = route.meta.listPath || '/monsters';
const listLabel = category === 'original_monster' ? '原版怪物' : '怪物';
const categoryLabel = category === 'original_monster' ? '原版怪物' : '怪物';
const asset = ref(null);
const loading = ref(false);
const tick = ref(0);

async function load() {
  loading.value = true;
  asset.value = null;
  try {
    asset.value = await api(`/assets/${route.params.id}`);
  } catch (e) {
    ElMessage.error(e.message);
  } finally { loading.value = false; }
}
function onSaved() { tick.value++; load(); }

watch(() => route.params.id, load, { immediate: true });
</script>

<style scoped>
.crumbs { margin-bottom: 8px; display: flex; align-items: center; gap: 6px; font-size: 13px; }
.crumbs .sep { color: var(--text-secondary); }
.crumbs .cur { color: var(--text-secondary); }
.head-card { margin-bottom: 12px; }
.head { display: flex; gap: 14px; align-items: center; }
.thumb { width: 96px; height: 96px; background: #1f2329; border-radius: 6px; display: flex; align-items: center; justify-content: center; overflow: hidden; flex: none; }
.thumb img { max-width: 96px; max-height: 96px; image-rendering: pixelated; }
.thumb .none { color: var(--text-secondary); font-size: 12px; }
.info { flex: 1; min-width: 0; }
.title { font-size: 18px; font-weight: 700; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.stats { margin-top: 6px; display: flex; gap: 16px; font-size: 13px; color: var(--text-primary); }
.stats b { color: var(--text-secondary); font-weight: 400; margin-right: 2px; }
.meta { margin-top: 4px; color: var(--text-secondary); font-size: 12px; }
.actions { flex: none; }
</style>
