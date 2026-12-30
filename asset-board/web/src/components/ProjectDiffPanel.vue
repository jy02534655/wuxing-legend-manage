<template>
  <div class="diff-panel">
    <div class="diff-summary">
      <div class="diff-summary__item"><span class="diff-summary__num">{{ summary.categories }}</span><span class="diff-summary__label">比对分类</span></div>
      <div class="diff-summary__item"><span class="diff-summary__num">{{ summary.only_from_total }}</span><span class="diff-summary__label">目标缺失</span></div>
      <div class="diff-summary__item"><span class="diff-summary__num">{{ summary.changed_total }}</span><span class="diff-summary__label">字段不一致</span></div>
      <div class="diff-summary__item"><span class="diff-summary__num">{{ summary.migrate_candidate_total }}</span><span class="diff-summary__label">迁移候选</span></div>
    </div>

    <div class="diff-toolbar">
      <el-input v-model="keyword" placeholder="按 biz_key / 名称 过滤" size="small" clearable style="width: 240px" />
      <el-select v-model="filterKind" size="small" style="width: 150px" placeholder="差异类型" clearable>
        <el-option label="全部" value="" />
        <el-option label="目标缺失" value="missing_in_target" />
        <el-option label="字段不一致" value="changed" />
      </el-select>
      <el-button size="small" @click="$emit('export', 'csv')">导出 CSV</el-button>
      <el-button size="small" @click="$emit('export', 'json')">导出 JSON</el-button>
      <span v-if="summary.truncated_any" class="diff-truncated">部分分类差异已截断（每类上限 200 条）</span>
    </div>

    <el-collapse v-model="activeCats">
      <el-collapse-item v-for="c in filteredCategories" :key="c.category" :name="c.category">
        <template #title>
          <span class="diff-cat-name">{{ c.category }}</span>
          <span class="diff-cat-counts">
            源 {{ c.from_count }} · 目标 {{ c.to_count }} ·
            <el-tag size="small" type="warning">{{ c.only_from_count }} 缺失</el-tag>
            <el-tag size="small" type="danger">{{ c.changed_count }} 变更</el-tag>
            <el-tag size="small" type="info">{{ c.unchanged_count }} 一致</el-tag>
          </span>
        </template>

        <div v-if="c.only_from.length" class="diff-section">
          <div class="diff-section__title">目标缺失（迁移候选）</div>
          <el-table :data="c.only_from" size="small" border>
            <el-table-column prop="biz_key" label="biz_key" min-width="160" show-overflow-tooltip />
            <el-table-column prop="name" label="名称" min-width="160" show-overflow-tooltip />
          </el-table>
        </div>

        <div v-if="c.only_to.length" class="diff-section">
          <div class="diff-section__title">源缺失（目标多余）</div>
          <el-table :data="c.only_to" size="small" border>
            <el-table-column prop="biz_key" label="biz_key" min-width="160" show-overflow-tooltip />
            <el-table-column prop="name" label="名称" min-width="160" show-overflow-tooltip />
          </el-table>
        </div>

        <div v-if="c.changed.length" class="diff-section">
          <div class="diff-section__title">字段级差异</div>
          <el-table :data="c.changed" size="small" border>
            <el-table-column prop="biz_key" label="biz_key" min-width="140" show-overflow-tooltip />
            <el-table-column label="变更字段" min-width="200">
              <template #default="{ row }">
                <span v-for="f in row.fields" :key="f.field" class="diff-field-chip" :class="`diff-field-chip--${f.change}`">
                  {{ f.field }}：{{ f.change === 'removed' ? '−' : f.change === 'added' ? '+' : '≠' }}
                </span>
              </template>
            </el-table-column>
            <el-table-column label="old → new" min-width="260">
              <template #default="{ row }">
                <div v-for="f in row.fields" :key="f.field" class="diff-field-line">
                  <strong>{{ f.field }}</strong>
                  <span class="diff-old">{{ f.old }}</span>
                  <span class="diff-arrow">→</span>
                  <span class="diff-new">{{ f.new }}</span>
                </div>
              </template>
            </el-table-column>
          </el-table>
        </div>

        <el-empty v-if="!c.only_from.length && !c.only_to.length && !c.changed.length" :image-size="48" description="该分类完全一致" />
      </el-collapse-item>
    </el-collapse>

    <el-empty v-if="!filteredCategories.length" :image-size="64" description="没有可展示的差异" />
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue';

const props = defineProps({
  aligned: { type: Array, default: () => [] },
  summary: { type: Object, default: () => ({}) },
});
defineEmits(['export']);

const keyword = ref('');
const filterKind = ref('');
const activeCats = ref([]);

const filteredCategories = computed(() => {
  const kw = String(keyword.value || '').trim().toLowerCase();
  const kind = String(filterKind.value || '');
  return (props.aligned || []).filter((c) => {
    if (kind === 'missing_in_target' && !c.only_from.length) return false;
    if (kind === 'changed' && !c.changed.length) return false;
    if (!kw) return true;
    const hay = [
      c.category,
      ...c.only_from.map((x) => `${x.biz_key} ${x.name}`),
      ...c.only_to.map((x) => `${x.biz_key} ${x.name}`),
      ...c.changed.map((x) => `${x.biz_key} ${x.name}`),
    ].join(' ').toLowerCase();
    return hay.includes(kw);
  });
});

watch(() => props.aligned, (list) => {
  activeCats.value = (list || []).filter((c) => c.only_from.length || c.only_to.length || c.changed.length).map((c) => c.category);
}, { immediate: true });
</script>

<style scoped>
.diff-panel { display: flex; flex-direction: column; gap: 12px; }
.diff-summary { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
.diff-summary__item { display: flex; flex-direction: column; align-items: center; padding: 10px; background: var(--bg-tertiary); border-radius: 8px; }
.diff-summary__num { font-size: 22px; font-weight: 700; color: var(--accent); }
.diff-summary__label { font-size: 12px; color: var(--text-secondary); margin-top: 2px; }
.diff-toolbar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.diff-truncated { font-size: 12px; color: var(--text-tertiary); }
.diff-cat-name { font-weight: 600; margin-right: 10px; }
.diff-cat-counts { font-size: 12px; color: var(--text-secondary); display: inline-flex; gap: 6px; align-items: center; }
.diff-section { margin-top: 10px; }
.diff-section__title { font-size: 13px; font-weight: 600; color: var(--text-secondary); margin-bottom: 6px; }
.diff-field-chip { display: inline-block; margin: 2px 6px 2px 0; padding: 1px 8px; border-radius: 10px; font-size: 12px; font-family: Consolas, monospace; }
.diff-field-chip--changed { background: var(--danger-soft, rgba(245, 108, 108, 0.12)); color: var(--danger); }
.diff-field-chip--added { background: var(--success-soft, rgba(103, 194, 58, 0.12)); color: var(--success); }
.diff-field-chip--removed { background: var(--bg-tertiary); color: var(--text-tertiary); text-decoration: line-through; }
.diff-field-line { font-size: 12px; line-height: 1.6; }
.diff-old { color: var(--text-tertiary); }
.diff-arrow { margin: 0 6px; color: var(--accent); }
.diff-new { color: var(--accent); }
@media (max-width: 900px) { .diff-summary { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
