<template>
  <div v-loading="loading" class="page">
    <div class="crumbs">
      <el-button link @click="$router.push(`/catalog/${category}`)">← {{ editor?.title || category }}</el-button>
      <span class="sep">/</span>
      <span class="cur">{{ asset?.name || '加载中…' }}</span>
    </div>

    <template v-if="asset">
      <el-card shadow="never" class="head-card">
        <div class="head">
          <PreviewImage v-if="asset.category === 'skill'" class="head-icon" :image="skillImage" :alt="asset.name" />
          <div class="info">
            <div class="title">
              {{ asset.name }}
              <el-tag size="small" type="info">{{ asset.biz_key }}</el-tag>
              <el-tag size="small">{{ asset.category }}</el-tag>
              <el-tag v-if="asset.status === 'draft'" size="small" type="warning">草稿</el-tag>
              <el-tag v-else size="small" type="success">已发布</el-tag>
            </div>
            <div class="meta">
              来源：{{ asset.source_path || '—' }} · 分类：{{ asset.category }} · 本页只显示 {{ asset.category }} 字段，共 {{ asset.schema?.length || 0 }} 个
            </div>
          </div>
          <div class="actions">
            <DeleteAsset :asset="asset" :list-path="`/catalog/${category}`" style="margin-right: 8px" />
            <el-button @click="$router.push(`/catalog/${category}`)">返回列表</el-button>
          </div>
        </div>
      </el-card>

      <el-row :gutter="12">
        <el-col :span="15">
          <el-card shadow="never" header="属性（常改组默认展开，其余折叠）">
            <ObjectEditor :asset="asset" @saved="onSaved" />
          </el-card>
          <DialogueEntriesEditor v-if="category === 'npc'" :asset="asset" style="margin-top: 12px" @changed="onSaved" />
          <el-card shadow="never" style="margin-top: 12px">
            <el-collapse>
              <el-collapse-item title="完整 JSON（只读）" name="raw">
                <pre class="raw">{{ JSON.stringify(asset.data, null, 2) }}</pre>
              </el-collapse-item>
            </el-collapse>
          </el-card>
        </el-col>
        <el-col :span="9">
          <RefPanel :asset-id="asset.id" :category="asset.category" :refresh="tick" />
        </el-col>
      </el-row>
    </template>

    <el-empty v-else-if="!loading" description="未找到该记录">
      <el-button type="primary" @click="$router.push(`/catalog/${category}`)">返回列表</el-button>
    </el-empty>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage } from 'element-plus';
import { api, mediaUrl } from '../api.js';
import ObjectEditor from '../components/ObjectEditor.vue';
import PreviewImage from '../components/PreviewImage.vue';
import DialogueEntriesEditor from '../components/DialogueEntriesEditor.vue';
import RefPanel from '../components/RefPanel.vue';
import DeleteAsset from '../components/DeleteAsset.vue';

const route = useRoute();
const category = computed(() => route.params.category);
const asset = ref(null);
const editor = ref(null);
const loading = ref(false);
const tick = ref(0);
const skillImage = computed(() => (asset.value && asset.value.preview && !asset.value.preview.missing && asset.value.preview.path
  ? { url: mediaUrl(asset.value.preview.path), missing: false, reason: '' }
  : { url: '', missing: true, reason: (asset.value && asset.value.preview && asset.value.preview.reason) || 'no_icon' }));

async function load() {
  loading.value = true;
  asset.value = null;
  try {
    asset.value = await api(`/assets/${route.params.id}`);
    editor.value = asset.value.editor;
  } catch (e) { ElMessage.error(e.message); } finally { loading.value = false; }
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
.head-icon { width: 56px; height: 56px; flex: none; }
.info { flex: 1; min-width: 0; }
.title { font-size: 18px; font-weight: 700; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.meta { margin-top: 4px; color: var(--text-secondary); font-size: 12px; }
.actions { flex: none; }
.raw { font-size: 12px; background: var(--bg-tertiary); padding: 10px; border-radius: 4px; max-height: 420px; overflow: auto; margin: 0; }
</style>
