<template>
  <div class="publish-impact-panel" data-component="publish-impact-panel">
    <el-alert
      class="pip-redline"
      type="error"
      :closable="false"
      show-icon
      data-redline="1"
      :title="REDLINE_HINT"
    >
      <div class="pip-redline-steps">
        <template v-for="(step, i) in REDLINE_STEPS" :key="step">
          <el-tag size="small" type="danger" effect="dark">{{ i + 1 }}. {{ step }}</el-tag>
          <span v-if="i < REDLINE_STEPS.length - 1" class="pip-arrow">→</span>
        </template>
        <span class="pip-hint">本面板只读预演，不提供绕过 diff 的直接发布入口</span>
      </div>
    </el-alert>

    <el-card shadow="never" class="pip-card">
      <div class="pip-row">
        <b>发布影响面预演</b>
        <el-tag size="small" :type="riskTagType(impact.risk_level)" data-role="overall-risk">{{ impact.risk_level_label }}</el-tag>
        <el-tag size="small" type="info" effect="plain">{{ impact.stats_text }}</el-tag>
        <el-tag size="small" type="warning" effect="plain">只读 blocked {{ impact.totals.blocked }}</el-tag>
        <el-tag size="small" type="warning" effect="plain">源文件删除 {{ impact.totals.removed_in_source }}</el-tag>
        <el-tag size="small" type="primary" effect="plain">受影响引用 {{ impact.references.total }}</el-tag>
      </div>
      <div class="pip-row pip-kind-row">
        <el-tag v-for="k in FIELD_KINDS" :key="k" size="small" effect="plain" :type="kindTagType(k)">
          {{ FIELD_KIND_LABELS[k] }} {{ impact.totals.kinds[k] }}
        </el-tag>
      </div>
      <el-alert
        v-if="!impact.totals.files && !impact.totals.blocked && !impact.totals.removed_in_source"
        type="info"
        :closable="false"
        show-icon
        title="当前 diff 没有待发布变更或风险项"
      />
    </el-card>

    <el-card v-if="impact.risks.length" shadow="never" class="pip-card pip-risks">
      <template #header>
        <div class="pip-row">
          <b>风险分级</b>
          <el-tag size="small" :type="riskTagType(impact.risk_level)">{{ impact.risk_level_label }}</el-tag>
          <span class="pip-hint">共 {{ impact.risks.length }} 类风险</span>
          <el-select v-model="levelFilter" size="small" class="pip-spacer" data-filter="risk-level" placeholder="风险级别">
            <el-option label="全部风险级别" value="all" />
            <el-option v-for="lv in RISK_LEVEL_ORDER" :key="lv" :label="RISK_LEVEL_LABELS[lv]" :value="lv" />
          </el-select>
        </div>
      </template>
      <div class="pip-risk-list">
        <div v-for="risk in filteredRisks" :key="risk.code" class="pip-risk-item" :data-risk="risk.code" :data-level="risk.level">
          <div class="pip-row">
            <el-tag size="small" :type="riskTagType(risk.level)">{{ risk.level_label || RISK_LEVEL_LABELS[risk.level] }}</el-tag>
            <b>{{ risk.title }}</b>
            <el-tag v-if="risk.count" size="small" effect="plain">{{ risk.count }} 项</el-tag>
            <el-tag v-if="risk.requires_confirm" size="small" type="danger" effect="plain">需二次确认</el-tag>
          </div>
          <div class="pip-risk-detail">{{ risk.detail }}</div>
        </div>
        <el-empty v-if="!filteredRisks.length" description="当前筛选下没有风险项" :image-size="48" />
      </div>
    </el-card>

    <el-card v-if="removed.count" shadow="never" class="pip-card pip-restore" :class="{ 'is-enabled': allowRestoreEffective }">
      <template #header>
        <div class="pip-row">
          <b>源文件中已删除的条目（allow_restore 二次确认）</b>
          <el-tag size="small" type="warning">{{ removed.count }} 条</el-tag>
          <div class="pip-row pip-spacer">
            <span class="pip-hint">{{ allowRestoreEffective ? 'allow_restore=true：将写回，需二次确认' : '默认不写回' }}</span>
            <el-switch
              :model-value="allowRestoreEffective"
              active-text="允许写回这些条目"
              data-action="allow-restore"
              @change="onToggleRestore"
            />
          </div>
        </div>
      </template>
      <el-alert
        :type="allowRestoreEffective ? 'error' : 'warning'"
        :closable="false"
        show-icon
        :title="removed.hint"
      />
      <el-alert
        v-if="allowRestoreEffective"
        type="error"
        :closable="false"
        show-icon
        class="pip-restore-confirm"
        data-confirm="allow-restore"
        :title="removed.confirm_text"
      />
      <el-table :data="removed.items" size="small" class="pip-restore-table">
        <el-table-column label="条目" width="220">
          <template #default="{ row }">
            <b>{{ row.name }}</b>
            <div class="pip-sub">{{ row.biz_key }}</div>
          </template>
        </el-table-column>
        <el-table-column label="分类" prop="category" width="120" />
        <el-table-column label="源文件" prop="source_path" min-width="200" show-overflow-tooltip />
        <el-table-column label="原因" prop="reason" min-width="260" show-overflow-tooltip />
      </el-table>
      <div class="pip-hint pip-restore-note">
        二次确认语义：开启 allow_restore 时会先弹出写回确认；正式发布时仍按「保存草稿 → diff 二次确认 → 发布」再次确认，不能跳过 diff。
      </div>
    </el-card>

    <el-card shadow="never" class="pip-card pip-views">
      <el-tabs v-model="activeView" data-role="impact-views">
        <el-tab-pane label="逐文件" name="files">
          <div class="pip-filters">
            <el-select v-model="levelFilter" size="small" data-filter="files-level" placeholder="风险级别">
              <el-option label="全部风险级别" value="all" />
              <el-option v-for="lv in RISK_LEVEL_ORDER" :key="lv" :label="RISK_LEVEL_LABELS[lv]" :value="lv" />
            </el-select>
            <el-input v-model="keyword" size="small" clearable placeholder="搜索文件 / 资产 / 字段" class="pip-search" />
          </div>
          <el-table :data="filteredFiles" size="small" empty-text="没有匹配的文件">
            <el-table-column label="源文件" min-width="220">
              <template #default="{ row }">
                <b>{{ row.path }}</b>
                <div class="pip-sub">{{ row.asset_count }} 个资产 · {{ row.field_count }} 处字段变更</div>
              </template>
            </el-table-column>
            <el-table-column label="格式指纹变化摘要" min-width="280">
              <template #default="{ row }">
                <el-tag size="small" :type="fpTagType(row.fingerprint.status)" effect="plain" :data-fp-status="row.fingerprint.status">
                  {{ fingerprintStatusLabel(row.fingerprint.status) }}
                </el-tag>
                <div v-if="row.fingerprint.chips.length" class="pip-fp-chips">
                  <el-tag v-for="chip in row.fingerprint.chips" :key="chip.label" size="small" type="info" effect="plain">
                    {{ chip.label }}：{{ chip.value }}
                  </el-tag>
                </div>
                <div class="pip-sub">{{ row.fingerprint.ok ? row.fingerprint.text : row.fingerprint.reason }}</div>
              </template>
            </el-table-column>
            <el-table-column label="字段归类" min-width="190">
              <template #default="{ row }">
                <template v-for="k in FIELD_KINDS" :key="k">
                  <el-tag v-if="row.kind_counts[k] > 0" size="small" effect="plain" :type="kindTagType(k)" class="pip-gap">
                    {{ FIELD_KIND_LABELS[k] }} {{ row.kind_counts[k] }}
                  </el-tag>
                </template>
              </template>
            </el-table-column>
            <el-table-column label="风险标记" min-width="180">
              <template #default="{ row }">
                <template v-if="row.risk_codes.length">
                  <el-tag v-for="code in row.risk_codes" :key="code" size="small" :type="riskTagType(row.risk_level)" effect="plain" class="pip-gap">
                    {{ riskCodeLabel(code) }}
                  </el-tag>
                </template>
                <span v-else class="pip-hint">无</span>
              </template>
            </el-table-column>
          </el-table>
        </el-tab-pane>

        <el-tab-pane label="逐条目" name="entries">
          <div class="pip-filters">
            <el-select v-model="kindFilter" size="small" data-filter="field-kind" placeholder="字段类型">
              <el-option label="全部字段类型" value="all" />
              <el-option v-for="k in FIELD_KINDS" :key="k" :label="FIELD_KIND_LABELS[k]" :value="k" />
            </el-select>
            <el-select v-model="levelFilter" size="small" data-filter="entries-level" placeholder="风险级别">
              <el-option label="全部风险级别" value="all" />
              <el-option v-for="lv in RISK_LEVEL_ORDER" :key="lv" :label="RISK_LEVEL_LABELS[lv]" :value="lv" />
            </el-select>
            <el-input v-model="keyword" size="small" clearable placeholder="搜索条目 / 字段 / old→new" class="pip-search" />
          </div>
          <el-table :data="filteredEntries" size="small" empty-text="没有匹配的条目">
            <el-table-column label="条目" min-width="200">
              <template #default="{ row }">
                <b>{{ row.name }}</b>
                <el-tag v-if="row.is_new" size="small" type="success" effect="plain" class="pip-gap">新增</el-tag>
                <el-tag size="small" :type="riskTagType(row.risk_level)" effect="plain" class="pip-gap">{{ riskLevelLabel(row.risk_level) }}</el-tag>
                <div class="pip-sub">{{ row.biz_key }} · {{ row.category }} · {{ row.asset_id }}</div>
                <div class="pip-sub">{{ row.file_path }}</div>
              </template>
            </el-table-column>
            <el-table-column label="字段级 old → new（数值 / 文本 / 引用 / 掉落）" min-width="440">
              <template #default="{ row }">
                <div v-for="fld in row.fields" :key="fld.field" class="pip-field" :data-kind="fld.kind">
                  <el-tag size="small" :type="kindTagType(fld.kind)" effect="plain">{{ fld.kind_label }}</el-tag>
                  <span class="pip-field-name">{{ fld.label }}（{{ fld.field }}）</span>
                  <span class="pip-old">{{ fld.old_text }}</span>
                  <span class="pip-arrow">→</span>
                  <span class="pip-new">{{ fld.new_text }}</span>
                </div>
              </template>
            </el-table-column>
          </el-table>
        </el-tab-pane>

        <el-tab-pane label="引用影响" name="references">
          <div class="pip-row pip-ref-stats">
            <el-tag size="small" type="primary">受影响引用合计 {{ impact.references.total }}</el-tag>
            <el-tag size="small" effect="plain">引用字段变更 {{ impact.references.field_count }}</el-tag>
            <el-tag size="small" effect="plain">入引用 {{ impact.references.inbound_count }}</el-tag>
            <el-tag size="small" effect="plain">出引用 {{ impact.references.outbound_count }}</el-tag>
            <el-tag size="small" effect="plain">掉落表引用 {{ impact.references.prob_count }}</el-tag>
            <el-tag size="small" effect="plain">文本引用 {{ impact.references.text_count }}</el-tag>
          </div>
          <el-alert
            v-if="!impact.references.external_available"
            type="info"
            :closable="false"
            show-icon
            class="pip-ref-note"
            title="未传入 GET /api/assets/:id/refs 结果：当前仅按 diff 中的引用字段统计；传入 references（按 asset_id 映射）可补充跨分类入/出引用、掉落表引用与文本引用。"
          />
          <div class="pip-filters">
            <el-select v-model="refDirection" size="small" data-filter="ref-direction" placeholder="引用来源">
              <el-option label="全部引用来源" value="all" />
              <el-option label="引用字段" value="field" />
              <el-option label="入引用" value="inbound" />
              <el-option label="出引用" value="outbound" />
              <el-option label="掉落表引用" value="prob" />
              <el-option label="文本引用" value="text" />
            </el-select>
            <el-input v-model="keyword" size="small" clearable placeholder="搜索资产 / 引用方 / 字段" class="pip-search" />
          </div>
          <el-table :data="filteredRefs" size="small" empty-text="没有匹配的引用影响">
            <el-table-column label="方向 / 来源" width="130">
              <template #default="{ row }">
                <el-tag size="small" effect="plain" :type="riskTagType(row.source === 'field' ? 'low' : 'info')">{{ refDirectionLabel(row.direction) }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="被改资产" min-width="180">
              <template #default="{ row }">
                <b>{{ row.name || row.biz_key || row.asset_id }}</b>
                <div class="pip-sub">{{ row.category }} · {{ row.biz_key }}</div>
              </template>
            </el-table-column>
            <el-table-column label="关联对象 / 字段变化" min-width="280">
              <template #default="{ row }">
                <template v-if="row.source === 'field'">
                  字段 {{ row.label }}（{{ row.field }}）：{{ row.old_text }} → {{ row.new_text }}
                </template>
                <template v-else-if="row.source === 'relation'">
                  {{ row.peer_name || row.peer_biz_key || row.peer_id }}（{{ row.peer_category }} · {{ row.peer_biz_key }}）
                </template>
                <template v-else-if="row.source === 'prob'">
                  掉落表 {{ row.relation }}<span v-if="row.weight !== undefined && row.weight !== null"> · weight {{ row.weight }}</span>
                </template>
                <template v-else>
                  {{ row.peer_name || row.peer_biz_key || row.peer_id }}（{{ row.peer_category }}）
                </template>
              </template>
            </el-table-column>
            <el-table-column label="引用关系" prop="relation" min-width="150" />
          </el-table>
          <div v-if="impact.references.by_category.length" class="pip-row pip-ref-cats">
            <span class="pip-hint">按引用方分类：</span>
            <el-tag v-for="c in impact.references.by_category" :key="c.name" size="small" effect="plain">{{ c.name }} {{ c.count }}</el-tag>
          </div>
          <div v-if="impact.references.by_relation.length" class="pip-row pip-ref-cats">
            <span class="pip-hint">按引用关系：</span>
            <el-tag v-for="r in impact.references.by_relation" :key="r.name" size="small" effect="plain">{{ r.name }} {{ r.count }}</el-tag>
          </div>
        </el-tab-pane>
      </el-tabs>
      <div class="pip-hint pip-footnote">发布红线常驻：{{ REDLINE_TEXT }}；本面板只读预演，不提供绕过 diff 的直接发布按钮。</div>
    </el-card>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { ElMessageBox } from 'element-plus';
import {
  buildPublishImpact,
  filterEntries,
  filterFiles,
  filterReferenceItems,
  filterRisks,
  FIELD_KINDS,
  FIELD_KIND_LABELS,
  RISK_LEVEL_ORDER,
  RISK_LEVEL_LABELS,
  REDLINE_STEPS,
  REDLINE_TEXT,
  REDLINE_HINT,
  riskTagType,
  riskCodeLabel,
  fingerprintStatusLabel,
  fpTagType,
  kindTagType,
  refDirectionLabel,
} from '../lib/publishImpact.js';

const props = defineProps({
  diff: { type: Object, default: null },
  allowRestore: { type: Boolean, default: false },
  references: { type: Object, default: null },
  expectedFingerprints: { type: Object, default: null },
});
const emit = defineEmits(['update:allowRestore', 'restore-confirmed', 'restore-blocked']);

const activeView = ref('files');
const levelFilter = ref('all');
const kindFilter = ref('all');
const refDirection = ref('all');
const keyword = ref('');
const allowRestoreState = ref(props.allowRestore === true);

watch(() => props.allowRestore, (v) => { allowRestoreState.value = v === true; });

const allowRestoreEffective = computed(() => allowRestoreState.value);

const impact = computed(() => buildPublishImpact(props.diff, {
  allowRestore: allowRestoreState.value,
  references: props.references,
  expectedFingerprints: props.expectedFingerprints,
}));

const removed = computed(() => impact.value.removed);
const filteredRisks = computed(() => filterRisks(impact.value.risks, levelFilter.value));
const filteredFiles = computed(() => filterFiles(impact.value.files, { level: levelFilter.value, q: keyword.value }));
const filteredEntries = computed(() => filterEntries(impact.value.entries, {
  level: levelFilter.value,
  kind: kindFilter.value,
  q: keyword.value,
}));
const filteredRefs = computed(() => filterReferenceItems(impact.value.references.items, {
  direction: refDirection.value,
  q: keyword.value,
}));

const riskLevelLabel = (level) => RISK_LEVEL_LABELS[level] || '无风险';

async function onToggleRestore(next) {
  const enable = next === true;
  if (enable && removed.value.count > 0) {
    try {
      await ElMessageBox.confirm(
        impact.value.removed.confirm_text,
        '恢复源文件中已删除的条目（allow_restore）',
        { type: 'warning', confirmButtonText: '确认写回', cancelButtonText: '取消' },
      );
    } catch {
      return;
    }
  }
  allowRestoreState.value = enable;
  emit('update:allowRestore', enable);
  if (enable) emit('restore-confirmed', { count: removed.value.count, confirm_text: impact.value.removed.confirm_text });
  else emit('restore-blocked');
}
</script>

<style scoped>
.publish-impact-panel { display: flex; flex-direction: column; gap: 12px; }
.pip-card { margin-bottom: 0; }
.pip-row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.pip-spacer { margin-left: auto; }
.pip-hint { color: var(--text-secondary, #909399); font-size: 12px; }
.pip-sub { color: var(--text-secondary, #909399); font-size: 11px; line-height: 17px; }
.pip-redline-steps { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-top: 4px; }
.pip-arrow { color: var(--text-secondary, #909399); }
.pip-kind-row { margin-top: 8px; }
.pip-risks { border-left: 3px solid var(--warning, #e6a23c); }
.pip-risk-list { display: flex; flex-direction: column; gap: 8px; }
.pip-risk-item { border: 1px dashed var(--border-color, #dcdfe6); border-radius: 4px; padding: 8px 10px; }
.pip-risk-detail { margin-top: 4px; font-size: 12px; color: var(--text-secondary, #606266); word-break: break-all; }
.pip-restore { border-left: 3px solid var(--warning, #e6a23c); }
.pip-restore.is-enabled { border-left-color: var(--danger, #f56c6c); }
.pip-restore-confirm { margin-top: 8px; }
.pip-restore-table { margin-top: 8px; }
.pip-restore-note { margin-top: 8px; }
.pip-filters { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-bottom: 8px; }
.pip-search { width: 240px; }
.pip-fp-chips { display: flex; gap: 4px; flex-wrap: wrap; margin: 4px 0; }
.pip-gap { margin-right: 4px; }
.pip-field { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; font-size: 12px; line-height: 22px; }
.pip-field-name { color: var(--text-secondary, #606266); }
.pip-old { color: var(--danger, #f56c6c); text-decoration: line-through; }
.pip-new { color: var(--success, #67c23a); font-weight: 600; }
.pip-ref-stats { margin-bottom: 8px; }
.pip-ref-note { margin-bottom: 8px; }
.pip-ref-cats { margin-top: 8px; }
.pip-footnote { margin-top: 8px; }
</style>
