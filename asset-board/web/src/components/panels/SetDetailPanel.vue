<template>
  <div class="detail-panel">
    <div v-if="!publishable" class="hint" style="margin-bottom: 8px">只读分类（equip_set）：无写回入口，不提供保存并发布按钮</div>

    <!-- 综合概览：成员完成度 / 按属性汇总加成 / 所需部件差异（全部由 data 复算） -->
    <template v-if="tab === 'overview'">
      <div class="ov-section">
        <div class="ov-title">成员完成度<span class="sub">（已登记 {{ completion.found }} / {{ completion.total }} 件<template v-if="completion.missingCount">，缺失 {{ completion.missingCount }} 件</template>）</span></div>
        <el-progress
          :percentage="completion.rate"
          :status="completion.complete ? 'success' : 'exception'"
          :stroke-width="14"
          :text-inside="false"
        />
        <div class="ov-chips">
          <template v-for="r in rows" :key="r.id">
            <el-button
              v-if="!r.missing && r.uid"
              class="member-chip"
              size="small"
              link
              type="primary"
              @click="$emit('open', { kind: 'item', uid: r.uid })"
            >{{ r.label }}</el-button>
            <el-tag v-else-if="!r.missing" class="member-chip" size="small" type="success" effect="plain">{{ r.label }}</el-tag>
            <el-tag v-else class="member-chip" size="small" type="danger" effect="dark">未找到原版道具 #{{ r.id }}</el-tag>
          </template>
          <span v-if="!rows.length" class="hint">该套装没有登记部件</span>
        </div>
        <div v-if="completion.missingCount" class="hint danger">
          缺失成员 {{ completion.missingCount }} 件：{{ completion.missingIds.map((id) => '#' + id).join('、') }}（原版道具索引中找不到，未伪造道具名/图标）
        </div>
        <div v-else-if="itemIds === null" class="hint">原版道具索引未加载，成员完整性暂按后端 uid 口径判断。</div>
      </div>

      <div class="ov-section">
        <div class="ov-title">按属性汇总加成<span class="sub">（{{ bonusSummary.length }} 类属性 / {{ totalBonusCount }} 条加成）</span></div>
        <div v-if="bonusSummary.length" class="bonus-bars">
          <div v-for="b in bonusSummary" :key="b.stat" class="bar-row">
            <span class="bar-label" :title="b.stat">{{ b.label }}<span class="sub mono"> {{ b.stat }}</span></span>
            <div class="bar-track"><div class="bar-fill" :style="{ width: barWidth(b) }"></div></div>
            <span class="bar-num">{{ b.count }} 条 · 合计 {{ b.total }}</span>
            <span class="sub bar-meta">{{ b.classText }}<template v-if="b.unimplemented"> · 未实装 {{ b.unimplemented }}</template></span>
          </div>
        </div>
        <el-empty v-else :image-size="48" description="该套装没有加成条目" />
      </div>

      <div class="ov-section">
        <div class="ov-title">所需部件差异<span class="sub">（required_item_ids vs 成员登记）</span></div>
        <div class="diff-tags">
          <el-tag size="small" type="info" effect="plain">必需 {{ diff.required.length }} 件</el-tag>
          <el-tag size="small" type="success" effect="plain">已匹配 {{ diff.matched.length }} 件</el-tag>
          <el-tag size="small" :type="diff.missing.length ? 'danger' : 'info'" effect="plain">必需未登记 {{ diff.missing.length }} 件</el-tag>
          <el-tag size="small" :type="diff.extra.length ? 'warning' : 'info'" effect="plain">登记多余 {{ diff.extra.length }} 件</el-tag>
        </div>
        <div v-if="diff.same" class="hint">所需部件与成员登记一致。</div>
        <template v-else>
          <div v-if="diff.missing.length" class="diff-row">
            <span class="sub">必需但成员未登记：</span>
            <el-tag v-for="id in diff.missing" :key="id" size="small" type="danger">#{{ id }}</el-tag>
          </div>
          <div v-if="diff.extra.length" class="diff-row">
            <span class="sub">成员登记但不在必需清单：</span>
            <el-tag v-for="id in diff.extra" :key="id" size="small" type="warning">#{{ id }}</el-tag>
          </div>
        </template>
      </div>
      <div class="hint" style="margin-top: 8px">数据来源：original/set_bonuses.json（equip_set，本期只读）；数值均由 members / bonuses / required_item_ids 复算。</div>
    </template>

    <!-- 成员 -->
    <template v-else-if="tab === 'members'">
      <div class="stats-row">
        <el-tag v-for="s in card.stats || []" :key="s.label" size="small" type="info" effect="plain">{{ s.label }}：{{ s.value }}</el-tag>
        <el-tag size="small" type="info">套装 #{{ data.set_id }}</el-tag>
      </div>
      <el-table v-if="rows.length" :data="rows" size="small">
        <el-table-column label="图" width="64">
          <template #default="{ row }">
            <div class="mini-img"><PreviewImage :image="row.image" :alt="row.label" /></div>
          </template>
        </el-table-column>
        <el-table-column label="部件" min-width="180">
          <template #default="{ row }">
            <el-button v-if="!row.missing && row.uid" link type="primary" @click="$emit('open', { kind: 'item', uid: row.uid })">{{ row.label }}</el-button>
            <span v-else-if="!row.missing">{{ row.label }}</span>
            <span v-else class="missing-text">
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
          <el-button v-if="r.uid && !r.missing" link type="primary" @click="$emit('open', { kind: 'item', uid: r.uid })">#{{ r.item_id }} {{ r.name || '' }}</el-button>
          <span v-else-if="!r.missing">#{{ r.item_id }} {{ r.name || '' }}</span>
          <span v-else class="missing-text">#{{ r.item_id }} <el-tag size="small" type="danger">未找到原版道具 #{{ r.item_id }}</el-tag></span>
        </div>
      </div>
      <el-empty v-else :image-size="56" description="required_item_ids 为空" />
      <div class="hint" style="margin-top: 8px">数据来源：original/set_bonuses.json（equip_set，本期只读，发布写回后议）。</div>
    </template>
  </div>
</template>

<script setup>
// SetDetailPanel — 套装只读面板：综合概览（完成度/属性汇总/所需差异）+ 成员（跳道具）/ 加成表 / required_item_ids
// 缺成员口径：成员 item_id 在原版道具索引（itemIds，由 SetList 传入）中找不到 → 显式标红「未找到原版道具 #id」，
//            不伪造道具名与图标；itemIds 未传入（null）时退回后端 uid 口径，不臆断缺失。
import { computed } from 'vue';
import PreviewImage from '../PreviewImage.vue';
import { completenessOf, memberRows, requiredDiff, summarizeBonuses } from '../../lib/setStats.js';

const props = defineProps({
  uid: { type: String, default: '' },
  data: { type: Object, required: true },
  assets: { type: Object, default: null },
  tab: { type: String, default: 'overview' },
  // 原版道具索引（Set<string> 或数组）；不传 = 未知，退回 uid 口径
  itemIds: { type: Object, default: null },
});
defineEmits(['open', 'saved', 'dirty']);

// 只读分类契约（§4.4）：equip_set 不提供「保存并发布」，本面板仅只读展示（无写回入口）。
const publishable = computed(() => false);
const card = computed(() => props.data.card || {});

// 成员行（含缺成员标记）；表格与综合概览共用同一份口径
const rows = computed(() => memberRows(props.data, props.itemIds));
const completion = computed(() => completenessOf(rows.value));
const bonusSummary = computed(() => summarizeBonuses(props.data.bonuses));
const totalBonusCount = computed(() => (Array.isArray(props.data.bonuses) ? props.data.bonuses.length : 0));
const maxBonusCount = computed(() => bonusSummary.value.reduce((m, b) => Math.max(m, b.count), 0));
function barWidth(b) {
  if (!maxBonusCount.value) return '0%';
  return `${Math.max(Math.round((b.count / maxBonusCount.value) * 100), 4)}%`;
}
const diff = computed(() => requiredDiff(props.data.required_item_ids, rows.value.map((r) => r.id)));

const memberByItemId = computed(() => {
  const m = new Map();
  for (const x of rows.value) {
    if (x && x.id !== '') m.set(x.id, x);
  }
  return m;
});
const requiredRows = computed(() => (props.data.required_item_ids || []).map((id) => {
  const member = memberByItemId.value.get(String(id));
  return {
    item_id: id,
    name: member && !member.missing ? member.label : '',
    uid: member ? member.uid : '',
    missing: member ? !!member.missing : true,
    // 「已登记」= 成员清单里有且能找到原版道具；只在清单里但找不到原版道具 → 缺失
    member: !!(member && !member.missing),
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
.hint.danger { color: var(--el-color-danger, #f56c6c); }
.missing-text { color: var(--el-color-danger, #f56c6c); }
.ov-section { margin-bottom: 16px; }
.ov-title { font-size: 13px; font-weight: 600; margin-bottom: 8px; }
.ov-title .sub { font-weight: 400; margin-left: 4px; }
.ov-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.member-chip { margin: 0; }
.bonus-bars { display: flex; flex-direction: column; gap: 4px; }
.bar-row { display: grid; grid-template-columns: 190px 1fr 130px 170px; align-items: center; gap: 8px; font-size: 12px; }
.bar-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bar-track { height: 10px; background: var(--bg-tertiary, #f0f2f5); border-radius: 5px; overflow: hidden; }
.bar-fill { height: 100%; background: var(--el-color-primary, #409eff); border-radius: 5px; }
.bar-num { font-variant-numeric: tabular-nums; }
.bar-meta { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.diff-tags { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 6px; }
.diff-row { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin-top: 4px; }
</style>
