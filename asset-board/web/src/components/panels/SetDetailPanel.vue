<template>
  <div class="detail-panel">
    <div v-if="!publishable" class="hint" style="margin-bottom: 8px">只读分类（equip_set）：无写回入口，不提供保存并发布按钮</div>
    <!-- 成员 -->
    <template v-if="tab === 'members'">
      <div class="stats-row">
        <el-tag v-for="s in card.stats || []" :key="s.label" size="small" type="info" effect="plain">{{ s.label }}：{{ s.value }}</el-tag>
        <el-tag size="small" type="info">套装 #{{ data.set_id }}</el-tag>
      </div>
      <el-table v-if="(data.members || []).length" :data="data.members" size="small">
        <el-table-column label="图" width="64">
          <template #default="{ row }">
            <div class="mini-img"><PreviewImage :image="row.image" :alt="row.name" /></div>
          </template>
        </el-table-column>
        <el-table-column label="部件" min-width="180">
          <template #default="{ row }">
            <el-button v-if="row.uid" link type="primary" @click="$emit('open', { kind: 'item', uid: row.uid })">{{ row.name || ('#' + row.item_id) }}</el-button>
            <span v-else>{{ row.name || ('#' + row.item_id) }}
              <el-tag size="small" type="danger" style="margin-left: 6px">未找到原版道具 #{{ row.item_id }}</el-tag>
            </span>
          </template>
        </el-table-column>
        <el-table-column label="道具编号" prop="item_id" width="110" />
        <el-table-column label="类型" width="130">
          <template #default="{ row }">{{ row.item_type || '—' }}</template>
        </el-table-column>
        <el-table-column label="统一 uid" width="160">
          <template #default="{ row }"><span class="sub mono">{{ row.uid || '—' }}</span></template>
        </el-table-column>
      </el-table>
      <el-empty v-else :image-size="56" description="该套装没有登记部件" />
      <div class="hint" style="margin-top: 8px">套装本期只读；点击部件名可跳转到对应道具弹窗（R 层 original_item），双向跳转无断链。</div>
    </template>

    <!-- 加成表 -->
    <template v-else-if="tab === 'bonuses'">
      <el-table v-if="(data.bonuses || []).length" :data="data.bonuses" size="small">
        <el-table-column label="属性 stat" prop="stat" min-width="140" />
        <el-table-column label="字段 field" width="120">
          <template #default="{ row }">{{ row.field || '—' }}</template>
        </el-table-column>
        <el-table-column label="数值" prop="amount" width="90" />
        <el-table-column label="职业" width="100">
          <template #default="{ row }">{{ row.class || 'all' }}</template>
        </el-table-column>
        <el-table-column label="等级" width="80">
          <template #default="{ row }">{{ row.level ?? 0 }}</template>
        </el-table-column>
      </el-table>
      <el-empty v-else :image-size="56" description="该套装没有加成条目" />
    </template>

    <!-- 必需部件 -->
    <template v-else-if="tab === 'required'">
      <div v-if="(requiredRows || []).length" class="req-list">
        <div v-for="r in requiredRows" :key="r.item_id" class="req-row">
          <el-tag :type="r.member ? 'success' : 'danger'" size="small">{{ r.member ? '已登记' : '缺失' }}</el-tag>
          <el-button v-if="r.uid" link type="primary" @click="$emit('open', { kind: 'item', uid: r.uid })">#{{ r.item_id }} {{ r.name || '' }}</el-button>
          <span v-else>#{{ r.item_id }} {{ r.name || '' }}</span>
        </div>
      </div>
      <el-empty v-else :image-size="56" description="required_item_ids 为空" />
      <div class="hint" style="margin-top: 8px">数据来源：original/set_bonuses.json（equip_set，本期只读，发布写回后议）。</div>
    </template>
  </div>
</template>

<script setup>
// SetDetailPanel — 套装只读面板：成员（跳道具）/ 加成表 / required_item_ids
import { computed } from 'vue';
import PreviewImage from '../PreviewImage.vue';

const props = defineProps({
  uid: { type: String, default: '' },
  data: { type: Object, required: true },
  assets: { type: Object, default: null },
  tab: { type: String, default: 'members' },
});
defineEmits(['open', 'saved', 'dirty']);

// 只读分类契约（§4.4）：equip_set 不提供「保存并发布」，本面板仅只读展示（无写回入口）。
const publishable = computed(() => false);
const card = computed(() => props.data.card || {});
const memberByItemId = computed(() => {
  const m = new Map();
  for (const x of props.data.members || []) {
    if (x && x.item_id !== undefined && x.item_id !== null) m.set(String(x.item_id), x);
  }
  return m;
});
const requiredRows = computed(() => (props.data.required_item_ids || []).map((id) => {
  const member = memberByItemId.value.get(String(id));
  return {
    item_id: id,
    name: member ? member.name : '',
    uid: member ? member.uid : '',
    member: !!member,
  };
}));
</script>

<style scoped>
.detail-panel { padding: 2px 2px 12px; }
.stats-row { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 10px; }
.mini-img { width: 40px; height: 40px; }
.mini-img :deep(.preview-image) { width: 40px; height: 40px; }
.sub { color: var(--text-secondary); font-size: 12px; }
.mono { font-family: Consolas, monospace; font-size: 12px; }
.req-row { display: flex; align-items: center; gap: 8px; padding: 4px 0; border-bottom: 1px dashed var(--border); }
.hint { color: var(--text-secondary); font-size: 12px; }
</style>
