<!--
  DEPRECATED（AB-PLAN-45 / AA+ 升级）：本文件为遗留视图，默认不硬删，保留作迁移参考。
  替代组件：web/src/views/QuestBoard.vue（卡片/连线图切换 ?view=graph、新增任务、三段台词、前置后续弹窗）。
  迁移口径：旧地址 /quests/chain 由 lib/routeMap.js 的 legacyQuestChainRedirect 重定向到 /quests?view=graph。
  能力覆盖与处置清单：docs/交接-P2-AA到C.md §2。
-->
<template>
  <div class="page">
    <div class="bar">
      <el-button link @click="$router.push('/catalog/quest')">← 任务列表</el-button>
      <b>任务链</b>
      <el-tag size="small">任务 {{ summary.quests }}</el-tag>
      <el-tag size="small" type="info">前置边 {{ summary.edges }}</el-tag>
      <el-tag size="small" :type="summary.missing ? 'danger' : 'success'">断链 {{ summary.missing }}</el-tag>
      <el-tag size="small" :type="summary.cycles ? 'danger' : 'success'">循环 {{ summary.cycles }}</el-tag>
      <el-tag size="small" type="warning">停用 {{ summary.retired }}</el-tag>
      <span class="hint" style="margin-left: auto">按 chapter 分章；点任务卡片或前置标签进入任务详情</span>
    </div>

    <el-alert v-if="issues.length" type="error" :closable="false" show-icon class="mb" :title="`发现 ${issues.length} 个任务链问题`">
      <div v-for="(it, i) in issues" :key="i" class="issue">
        <el-tag size="small" :type="it.code === 'cycle' ? 'danger' : 'warning'">{{ it.code === 'cycle' ? '循环' : '断链' }}</el-tag>
        <span>{{ it.message }}</span>
        <el-button link type="primary" size="small" @click="go(it.quest)">查看任务</el-button>
      </div>
    </el-alert>

    <el-card v-for="ch in chapters" :key="ch" shadow="never" class="ch">
      <template #header>
        <b>{{ ch }}</b><span class="sub"> · {{ byChapter[ch].length }} 个任务</span>
      </template>
      <div class="grid">
        <div
          v-for="q in byChapter[ch]"
          :key="q.biz_key"
          class="q"
          :class="{ bad: badSet.has(q.biz_key), retired: q.retired }"
          @click="go(q.biz_key)"
        >
          <div class="q-title">
            {{ q.title }}<span class="q-id">{{ q.biz_key }}</span>
            <el-tag v-if="q.retired" size="small" type="warning" style="margin-left: 4px">停用</el-tag>
            <el-tag v-if="q.repeatable" size="small" style="margin-left: 4px">可重复</el-tag>
          </div>
          <div class="q-meta">
            Lv{{ q.min_level ?? '?' }}–{{ q.max_level ?? '?' }} · 目标 {{ q.objective_count }} · 奖励 {{ q.reward.gold }} 金 / {{ q.reward.xp }} 经验<span v-if="q.reward.items"> / 物品 {{ q.reward.items }}</span>
          </div>
          <div class="q-pre">
            <span class="lbl">前置</span>
            <template v-if="q.prerequisites.length">
              <el-tag
                v-for="p in q.prerequisites"
                :key="p"
                size="small"
                :type="!qmap[p] ? 'danger' : 'info'"
                class="clickable"
                @click.stop="go(p)"
              >{{ p }}</el-tag>
            </template>
            <span v-else class="sub">无（起始任务）</span>
          </div>
          <div class="q-pre">
            <span class="lbl">后续</span>
            <span v-if="q.dependents.length" class="sub">{{ q.dependents.length }} 个任务依赖它</span>
            <span v-else class="sub">无</span>
          </div>
        </div>
      </div>
    </el-card>

    <el-empty v-if="!loading && !quests.length" description="没有任务数据（先在「系统 → 导入与备份」导入）" />
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { api } from '../api.js';

const router = useRouter();
const quests = ref([]);
const issues = ref([]);
const chapters = ref([]);
const summary = ref({ quests: 0, edges: 0, missing: 0, cycles: 0, retired: 0 });
const loading = ref(false);

const qmap = computed(() => Object.fromEntries(quests.value.map((q) => [q.biz_key, q])));
const byChapter = computed(() => {
  const m = {};
  for (const q of quests.value) (m[q.chapter_label] ||= []).push(q);
  return m;
});
const badSet = computed(() => {
  const s = new Set();
  for (const it of issues.value) {
    if (it.quest) s.add(it.quest);
    for (const c of it.cycle || []) s.add(c);
  }
  return s;
});

function go(key) {
  const q = qmap.value[key];
  if (q) router.push(`/catalog/quest/${q.id}`);
}

onMounted(async () => {
  loading.value = true;
  try {
    const d = await api('/quests/chain');
    quests.value = d.quests;
    issues.value = d.issues;
    chapters.value = d.chapters;
    summary.value = d.summary;
  } catch (e) { ElMessage.error(e.message); } finally { loading.value = false; }
});
</script>

<style scoped>
.bar { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; background: var(--bg-card); padding: 10px 12px; border-radius: 6px; margin-bottom: 10px; }
.mb { margin-bottom: 10px; }
.ch { margin-bottom: 12px; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 10px; }
.q { border: 1px solid var(--border); border-radius: 6px; padding: 8px 10px; cursor: pointer; background: var(--bg-tertiary); }
.q:hover { border-color: var(--accent); }
.q.bad { border-color: var(--danger); background: var(--bg-tertiary); }
.q.retired { opacity: 0.65; }
.q-title { font-size: 13px; font-weight: 600; display: flex; align-items: center; flex-wrap: wrap; gap: 2px; }
.q-id { color: var(--text-secondary); font-weight: 400; font-size: 11px; margin-left: 4px; }
.q-meta { color: var(--text-secondary); font-size: 12px; margin: 4px 0; }
.q-pre { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; font-size: 12px; margin-top: 3px; }
.lbl { color: var(--text-secondary); }
.sub { color: var(--text-secondary); font-size: 12px; }
.issue { display: flex; align-items: center; gap: 6px; margin: 3px 0; font-size: 12px; }
.clickable { cursor: pointer; }
</style>
