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
          <PreviewImage v-if="hasPreview" class="head-icon" :image="headImage" :alt="asset.name" />
          <div class="info">
            <div class="title">
              {{ asset.name }}
              <el-tag size="small" type="info">{{ asset.biz_key }}</el-tag>
              <el-tag size="small">{{ asset.category }}</el-tag>
              <el-tag v-if="asset.status === 'draft'" size="small" type="warning">草稿</el-tag>
              <el-tag v-else size="small" type="success">已发布</el-tag>
              <el-tag v-if="readOnlyInfo.readOnly" size="small" type="warning" effect="dark" :title="readOnlyInfo.reason">只读浏览</el-tag>
            </div>
            <div class="meta">
              来源：{{ asset.source_path || '—' }} · 分类：{{ asset.category }} · 本页只显示 {{ asset.category }} 字段，共 {{ asset.schema?.length || 0 }} 个
            </div>
          </div>
          <div class="actions">
            <!-- 只读分类不提供删除等写入口，也不提供常用向导 -->
            <DeleteAsset v-if="!readOnlyInfo.readOnly" :asset="asset" :list-path="`/catalog/${category}`" style="margin-right: 8px" />
            <el-button v-if="!readOnlyInfo.readOnly" type="primary" @click="wizardOpen = true">常用向导</el-button>
            <el-button @click="$router.push(`/catalog/${category}`)">返回列表</el-button>
          </div>
        </div>
      </el-card>

      <el-alert
        v-if="readOnlyInfo.readOnly"
        class="ro-alert"
        type="warning"
        :closable="false"
        show-icon
        :title="`只读浏览：${readOnlyInfo.reason || '该分类未开放写回'}`"
        description="只读分类不渲染可写编辑器，无保存 / 发布 / 常用向导入口；下方为只读字段与完整 JSON（口径来自 /api/categories 的 read_only 字段）。"
      />

      <el-alert v-if="wizardSaved" class="ro-alert" type="success" :closable="true" show-icon
        :title="`草稿已保存（未发布）：${wizardSaved.summary}`"
        description="请到「系统 → 发布回写」确认 diff 并二次确认发布，向导不直接发布、不绕过回归钩子。"
        @close="wizardSaved = null">
        <template #default>
          <el-button type="success" size="small" @click="gotoPublish(wizardSaved.publishAssetId)">去发布</el-button>
        </template>
      </el-alert>

      <el-row :gutter="12">
        <el-col :span="15">
          <!-- 可写分类：保留 ObjectEditor（PUT 草稿 → 去发布页两步）；只读分类：只读字段 + 完整 JSON -->
          <el-card v-if="!readOnlyInfo.readOnly" shadow="never" header="属性（常改组默认展开，其余折叠）">
            <ObjectEditor :asset="asset" :read-only="false" @saved="onSaved" />
          </el-card>
          <el-card v-else shadow="never" header="只读字段（只读分类，不提供编辑）">
            <div v-if="!readOnlyGroups.length" class="hint">该分类没有可展示的字段定义，请查看下方完整 JSON。</div>
            <el-collapse v-model="openGroups">
              <el-collapse-item v-for="(g, i) in readOnlyGroups" :key="g.name" :name="g.name">
                <template #title><b>{{ g.name }}</b><span class="ro-count">{{ g.items.length }} 项</span></template>
                <el-descriptions :column="2" size="small" border>
                  <el-descriptions-item v-for="it in g.items" :key="it.key" :label="it.label">{{ it.value }}</el-descriptions-item>
                </el-descriptions>
              </el-collapse-item>
            </el-collapse>
          </el-card>

          <DialogueEntriesEditor v-if="category === 'npc' && !readOnlyInfo.readOnly" :asset="asset" style="margin-top: 12px" @changed="onSaved" />
          <el-card shadow="never" style="margin-top: 12px">
            <el-collapse v-model="openRaw">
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

    <QuickWizard
      v-if="!readOnlyInfo.readOnly"
      v-model="wizardOpen"
      :category="category"
      :read-only="readOnlyInfo.readOnly"
      @submitted="onWizardSubmitted"
    />
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { api, mediaUrl } from '../api.js';
import ObjectEditor from '../components/ObjectEditor.vue';
import PreviewImage from '../components/PreviewImage.vue';
import DialogueEntriesEditor from '../components/DialogueEntriesEditor.vue';
import RefPanel from '../components/RefPanel.vue';
import DeleteAsset from '../components/DeleteAsset.vue';
import QuickWizard from '../components/QuickWizard.vue';
import { catalogImage, readOnlyFieldGroups, resolveReadOnly } from '../lib/catalogCardModel.js';

const route = useRoute();
const router = useRouter();
const category = computed(() => route.params.category);
const asset = ref(null);
const editor = ref(null);
const categories = ref([]);
const editorMeta = ref(null);
const loading = ref(false);
const tick = ref(0);
const openGroups = ref([]);
const openRaw = ref([]);
const wizardOpen = ref(false);
const wizardSaved = ref(null);

// 只读判定：/api/categories 的 read_only 字段优先，缺失时回退 /api/categories/:key/editor 的 read_only
const readOnlyInfo = computed(() => {
  const cat = (asset.value && asset.value.category) || category.value;
  const catMeta = (categories.value || []).find((c) => c && c.key === cat) || null;
  return resolveReadOnly(catMeta, editorMeta.value);
});

// 有预览规则的分类（skill / npc / map 等）才渲染头部预览图；无预览规则（resolvePreview 返回 null）不渲染假图
const hasPreview = computed(() => !!(asset.value && asset.value.preview));
const headImage = computed(() => catalogImage(asset.value || {}, (asset.value && asset.value.category) || category.value, mediaUrl));
const readOnlyGroups = computed(() => readOnlyFieldGroups(editor.value || (asset.value && asset.value.editor), asset.value && asset.value.data));

async function load() {
  loading.value = true;
  asset.value = null;
  editorMeta.value = null;
  try {
    const cat = String(category.value || '');
    const [a, cats, em] = await Promise.all([
      api(`/assets/${route.params.id}`),
      api('/categories').catch(() => []),
      api(`/categories/${encodeURIComponent(cat)}/editor`).catch(() => null),
    ]);
    asset.value = a;
    editor.value = a.editor;
    categories.value = cats || [];
    editorMeta.value = em;
    openGroups.value = readOnlyGroups.value.length ? [readOnlyGroups.value[0].name] : [];
    // 只读分类默认展开完整 JSON，方便直接核对原始字段
    openRaw.value = readOnlyInfo.value.readOnly ? ['raw'] : [];
  } catch (e) { ElMessage.error(e.message); } finally { loading.value = false; }
}
function onSaved() { tick.value++; load(); }
function onWizardSubmitted(payload) {
  wizardSaved.value = payload;
  tick.value++;
  load();
}
function gotoPublish(assetId) {
  if (!assetId) return;
  router.push({ path: '/system/publish', query: { asset: assetId } });
}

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
.ro-alert { margin-bottom: 12px; }
.ro-count { margin-left: 8px; color: var(--text-secondary); font-size: 12px; }
.hint { color: var(--text-secondary); font-size: 12px; }
.raw { font-size: 12px; background: var(--bg-tertiary); padding: 10px; border-radius: 4px; max-height: 420px; overflow: auto; margin: 0; }
</style>
