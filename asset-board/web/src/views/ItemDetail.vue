<!--
  DEPRECATED（AB-PLAN-45 / AA+ 升级）：本文件为遗留视图，默认不硬删，保留作迁移参考。
  替代组件：web/src/views/ItemList.vue（卡片网格）+ web/src/components/DetailDialog.vue
            + web/src/components/panels/ItemDetailPanel.vue（属性/演示层折叠/来源/套装/关联）。
  迁移口径：旧地址 /items/:id、/original-items/:id 由 lib/routeMap.js 的 legacyItemDetailRedirect
            重定向到 /items?detail=<uid>；?detailAsset=<uuid|biz_key> 由页面解析并打开大弹窗。
  能力覆盖与处置清单：docs/交接-P2-AA到C.md §2（草稿保存/两步发布/只读预览均已覆盖）。
-->
<template>
  <div v-loading="loading" class="page">
    <div class="crumbs">
      <el-button link @click="goList">← {{ listLabel }}</el-button>
      <span class="sep">/</span>
      <span class="cur">{{ asset?.name || '加载中…' }}</span>
    </div>

    <template v-if="asset">
      <el-card shadow="never" class="head-card">
        <div class="head">
          <div class="thumb">
            <img v-if="asset.preview" :src="mediaUrl(asset.preview.path)" :alt="asset.name" />
            <span v-else class="none">无图标</span>
          </div>
          <div class="info">
            <div class="title">
              {{ asset.name }}
              <el-tag size="small" type="info">{{ asset.biz_key }}</el-tag>
              <el-tag v-if="asset.data?.item_type" size="small">{{ asset.data.item_type }}</el-tag>
              <el-tag v-if="asset.status === 'draft'" size="small" type="warning">草稿</el-tag>
              <el-tag v-else size="small" type="success">已发布</el-tag>
            </div>
            <div class="stats">
              <span v-for="s in asset.stats" :key="s.label"><b>{{ s.label }}</b> {{ s.value }}</span>
            </div>
            <div class="meta">
              来源：{{ asset.source_path || '—' }} · 分类：{{ asset.category }}（{{ categoryLabel }}）· 本页只显示{{ category === 'item' ? '道具' : '原版装备' }}字段，共 {{ asset.schema?.length || 0 }} 个
            </div>
            <!-- A1：live item → 对应原版装备（original_item_id 关联） -->
            <div v-if="origLink" class="orig-link">
              <el-button link type="primary" @click="goOrig">查看对应原版装备（#{{ asset.data.original_item_id }}）→</el-button>
            </div>
          </div>
          <div class="actions">
            <DeleteAsset :asset="asset" :list-path="listPath" style="margin-right: 8px" />
            <el-button @click="goList">返回列表</el-button>
          </div>
        </div>
      </el-card>

      <el-row :gutter="12">
        <el-col :span="15">
          <el-card shadow="never" header="属性（常改组默认展开，其余折叠）">
            <ObjectEditor :asset="asset" @saved="onSaved" />
          </el-card>
        </el-col>
        <el-col :span="9">
          <RefPanel :asset-id="asset.id" :category="asset.category" :refresh="tick" />
        </el-col>
      </el-row>
    </template>

    <el-empty v-else-if="!loading" description="未找到该{{ category === 'original_item' ? '原版装备' : '道具' }}">
      <el-button type="primary" @click="goList">返回{{ listLabel }}列表</el-button>
    </el-empty>
  </div>
</template>

<script setup>
import { ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { api, qs, mediaUrl } from '../api.js';
import ObjectEditor from '../components/ObjectEditor.vue';
import RefPanel from '../components/RefPanel.vue';
import DeleteAsset from '../components/DeleteAsset.vue';

const route = useRoute();
const router = useRouter();
const asset = ref(null);
const loading = ref(false);
const tick = ref(0);
// A1：详情组件被 /items 与 /original-items 共用；item 详情页额外提供「原版装备」关联入口
const category = String(route.meta.category || 'item');
const listPath = route.meta.listPath || '/items';
const listLabel = category === 'original_item' ? '原版装备' : '道具/装备';
const categoryLabel = category === 'original_item' ? '原版装备' : '道具';
const origLink = ref(false);
const origId = ref('');

async function load() {
  loading.value = true;
  asset.value = null;
  origLink.value = false;
  origId.value = '';
  try {
    asset.value = await api(`/assets/${route.params.id}`);
    if (asset.value && asset.value.category === 'item' && asset.value.data && asset.value.data.original_item_id !== undefined && asset.value.data.original_item_id !== null) {
      // 按 original_item_id 反查原版装备资产 id，供跳转
      try {
        const d = await api('/assets' + qs({ category: 'original_item', filter: JSON.stringify({ original_item_id: asset.value.data.original_item_id }), columns: 'id', limit: 1 }));
        const hit = (d.items || [])[0];
        if (hit) { origId.value = hit.id; origLink.value = true; }
      } catch { /* 忽略：关联入口是增强项，查不到不报错 */ }
    }
  } catch (e) {
    ElMessage.error(e.message);
  } finally { loading.value = false; }
}
function onSaved() { tick.value++; load(); }
function goList() { router.push(listPath); }
function goOrig() { if (origId.value) router.push(`/original-items/${origId.value}`); }

watch(() => route.params.id, load, { immediate: true });
</script>

<style scoped>
.crumbs { margin-bottom: 8px; display: flex; align-items: center; gap: 6px; font-size: 13px; }
.crumbs .sep { color: var(--text-secondary); }
.crumbs .cur { color: var(--text-secondary); }
.head-card { margin-bottom: 12px; }
.head { display: flex; gap: 14px; align-items: center; }
.thumb { width: 84px; height: 84px; background: var(--bg-tertiary); border-radius: 6px; display: flex; align-items: center; justify-content: center; overflow: hidden; flex: none; }
.thumb img { max-width: 84px; max-height: 84px; image-rendering: pixelated; }
.thumb .none { color: var(--text-secondary); font-size: 12px; }
.info { flex: 1; min-width: 0; }
.title { font-size: 18px; font-weight: 700; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.stats { margin-top: 6px; display: flex; gap: 16px; font-size: 13px; color: var(--text-primary); }
.stats b { color: var(--text-secondary); font-weight: 400; margin-right: 2px; }
.meta { margin-top: 4px; color: var(--text-secondary); font-size: 12px; }
.actions { flex: none; }
.orig-link { margin-top: 6px; }
</style>
