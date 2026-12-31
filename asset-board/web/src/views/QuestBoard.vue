<template>
  <div class="page quest-board">
    <div class="bar">
      <el-radio-group v-model="view" size="small" @change="onViewChange">
        <el-radio-button label="card">卡片</el-radio-button>
        <el-radio-button label="graph">连线图</el-radio-button>
      </el-radio-group>
      <el-input v-if="view === 'card'" v-model="q" placeholder="按任务名称 / ID 搜索" clearable style="width: 220px" @keyup.enter="applyFilters" @clear="applyFilters" />
      <el-tag size="small">任务 {{ chain.quests.length }}</el-tag>
      <el-tag size="small" type="info">前置边 {{ chain.summary.edges }}</el-tag>
      <el-tag size="small" :type="chain.summary.missing ? 'danger' : 'success'">断链 {{ chain.summary.missing }}</el-tag>
      <el-tag size="small" :type="chain.summary.cycles ? 'danger' : 'success'">循环 {{ chain.summary.cycles }}</el-tag>
      <el-tag size="small" type="warning">停用 {{ chain.summary.retired }}</el-tag>
      <span class="spacer" />
      <el-button v-if="view === 'graph'" type="success" @click="openCreate">新增任务</el-button>
      <el-button v-if="view === 'graph'" @click="fitGraph">适应窗口</el-button>
      <el-button @click="load">刷新</el-button>
      <el-button v-if="view === 'card'" type="success" @click="openCreate">新增任务</el-button>
    </div>

    <!-- 只读分类统一占位（readonly_blocked，不阻断只读浏览；来源 /api/categories/quest/editor 动态字段） -->
    <StatePlaceholder
      v-if="readonlyBlocked.blocked"
      :state="STATE.READONLY_BLOCKED"
      :title="STATE_TEXT[STATE.READONLY_BLOCKED]"
      :description="readonlyBlocked.reason || STATE_SUGGESTION[STATE.READONLY_BLOCKED]"
      class="state-banner"
    />

    <!-- 六态占位（AB-PLAN-118 / CX）：loading / error(retry) / empty 统一走 CF 基座 -->
    <StatePlaceholder
      v-if="loading && !chain.quests.length"
      :state="STATE.LOADING"
      size="full"
      :title="STATE_TEXT[STATE.LOADING]"
    />
    <StatePlaceholder
      v-else-if="loadError"
      :state="errorState"
      size="full"
      :title="errorTitle"
      :error="errorText(loadError)"
      :retry="true"
      @retry="load"
    />
    <StatePlaceholder
      v-else-if="!filteredCards.length"
      :state="STATE.EMPTY"
      size="full"
      :title="STATE_TEXT[STATE.EMPTY]"
      :description="emptyDesc"
    />

    <template v-else>
    <CardGrid
      v-if="view === 'card'"
      :items="pagedCards"
      :loading="loading"
      :total="filteredCards.length"
      :page="page"
      :page-size="limit"
      empty-text="没有任务数据"
      empty-hint="请到 系统 → 导入与备份 执行导入，或点击「新增任务」"
      @update:page="onPage"
      @open="openByKey($event.biz_key)"
    />

    <div v-else class="quest-graph-layout">
      <div class="quest-graph-main">
        <QuestGraph
          ref="graphRef"
          :quests="chain.quests"
          :issues="chain.issues"
          :npc-names="npcNames"
          :highlight-key="detailKey"
          :patch-listener="onGraphPatchChange"
          :select-node-listener="openQuickEdit"
          @open="openByKey"
        />
      </div>

      <!-- BT-2：连线图节点侧「三段台词 + 目标/奖励 + NPC 引用」快捷编辑面板（仅保存 category=quest 草稿） -->
      <aside v-if="quickEdit.open" class="quest-quick-panel" data-quest-quick-panel="1">
        <div class="quick-head">
          <div><strong>节点快捷编辑</strong> <span class="quick-key">{{ quickEdit.key }}</span></div>
          <el-button link size="small" @click="closeQuickEdit">关闭</el-button>
        </div>
        <el-alert v-if="quickSaveError" :title="quickSaveError" type="error" :closable="false" show-icon style="margin-bottom: 8px" />
        <div v-if="quickEdit.loading" class="quick-loading">加载中…</div>
        <template v-else>
          <el-alert type="info" :closable="false" show-icon class="quick-tip" title="仅保存为 category=quest 库内草稿；需到发布页做 diff 二次确认后才会写回只读任务源。" />
          <div class="quick-section-title">三段台词</div>
          <div class="field"><label>接取台词（accept_text）</label><el-input v-model="quickForm.accept_text" type="textarea" :rows="3" placeholder="接取任务时显示的文本" /></div>
          <div class="field"><label>进行中台词（progress_text）</label><el-input v-model="quickForm.progress_text" type="textarea" :rows="2" /></div>
          <div class="field"><label>完成台词（completed_text）</label><el-input v-model="quickForm.completed_text" type="textarea" :rows="2" /></div>

          <div class="quick-section-title">NPC 引用</div>
          <div class="quick-grid">
            <div class="field"><label>发布 NPC（giver_npc）</label>
              <el-select v-model="quickForm.giver_npc" size="small" filterable clearable allow-create default-first-option placeholder="选择 NPC">
                <el-option v-for="id in quickNpcOptions" :key="'g-' + id" :label="`${npcNames[id] || '未找到 NPC：' + id}（${id}）`" :value="id" />
              </el-select>
            </div>
            <div class="field"><label>交付 NPC（turn_in_npc）</label>
              <el-select v-model="quickForm.turn_in_npc" size="small" filterable clearable allow-create default-first-option placeholder="选择 NPC">
                <el-option v-for="id in quickNpcOptions" :key="'t-' + id" :label="`${npcNames[id] || '未找到 NPC：' + id}（${id}）`" :value="id" />
              </el-select>
            </div>
          </div>
          <div v-if="quickMissingNpc.length" class="quick-warn">未找到 NPC：{{ quickMissingNpc.join('、') }}</div>

          <div class="quick-section-title">目标（objectives）<el-button link type="primary" size="small" @click="addQuickObjective">+ 添加目标</el-button></div>
          <div v-if="!quickForm.objectives.length" class="quick-empty">暂无目标条目</div>
          <div v-for="(o, i) in quickForm.objectives" :key="'qo-' + i" class="quick-row">
            <el-select v-model="o.kind" size="small" style="width: 96px">
              <el-option v-for="k in objectiveKinds" :key="k" :label="k" :value="k" />
            </el-select>
            <el-input v-model="o.target_id" size="small" placeholder="目标 id" style="flex: 1; min-width: 80px" />
            <el-input-number v-model="o.required" size="small" :controls="false" :min="0" style="width: 58px" />
            <el-input v-model="o.map_id" size="small" placeholder="map_id" style="width: 74px" />
            <el-button link type="danger" size="small" @click="removeQuickObjective(i)">删除</el-button>
          </div>

          <div class="quick-section-title">奖励（rewards）</div>
          <div class="quick-grid">
            <div class="field"><label>金币（gold）</label><el-input-number v-model="quickForm.rewards.gold" :controls="false" :min="0" style="width: 100%" /></div>
            <div class="field"><label>经验（xp）</label><el-input-number v-model="quickForm.rewards.xp" :controls="false" :min="0" style="width: 100%" /></div>
          </div>
          <div v-for="(it, i) in quickForm.rewards.items" :key="'qr-' + i" class="quick-row">
            <el-input v-model="it.item_id" size="small" placeholder="item_id" style="flex: 1" />
            <el-input-number v-model="it.count" size="small" :controls="false" :min="1" style="width: 58px" />
            <el-button link type="danger" size="small" @click="removeQuickRewardItem(i)">删除</el-button>
          </div>
          <el-button link type="primary" size="small" @click="addQuickRewardItem">+ 添加物品奖励</el-button>

          <div class="quick-section-title">依赖边变更集（与本次快捷编辑合并保存）</div>
          <div class="quick-patch">
            <el-tag size="small" :type="edgePatch.add_edges.length ? 'success' : 'info'">add_edges {{ edgePatch.add_edges.length }}</el-tag>
            <el-tag size="small" :type="edgePatch.remove_edges.length ? 'danger' : 'info'">remove_edges {{ edgePatch.remove_edges.length }}</el-tag>
            <span v-if="!edgePatch.add_edges.length && !edgePatch.remove_edges.length" class="quick-empty">（未修改依赖边）</span>
          </div>
          <div v-if="quickAffectedKeys.length" class="quick-affected">受影响任务：{{ quickAffectedKeys.join('、') }}</div>

          <div class="quick-actions">
            <el-button type="primary" :loading="quickEdit.saving" @click="saveQuickDraft">保存草稿（合并依赖边）</el-button>
            <el-button :disabled="!quickEdit.assetId" @click="goQuickPublish">去发布页确认 diff</el-button>
          </div>
          <div v-if="quickEdit.savedMessage" class="quick-saved">{{ quickEdit.savedMessage }}</div>
        </template>
      </aside>
    </div>
    </template>

    <!-- 任务大弹窗 -->
    <DetailDialog
      :model-value="detailOpen"
      :title="detail?.title || detail?.title_key || detailKey"
      :subtitle="detailKey ? `#${detailKey}` : ''"
      :image="null"
      :badges="detailBadges"
      :tabs="detailTabs"
      v-model:active-tab="activeTab"
      :loading="detailLoading"
      :dirty="dirty"
      size="wide"
      @close="closeDetail"
    >
      <template #tab-overview>
        <QuestDetailPanel v-if="detail" :uid="detailKey" :data="detail" :assets="panelAssets" tab="overview" @saved="onSaved" @open="onPanelOpen" @dirty="onDirty" @copy="openCopy" />
      </template>
      <template #tab-dialogue>
        <QuestDetailPanel v-if="detail" :uid="detailKey" :data="detail" :assets="panelAssets" tab="dialogue" @saved="onSaved" @open="onPanelOpen" @dirty="onDirty" />
      </template>
      <template #tab-objectives>
        <QuestDetailPanel v-if="detail" :uid="detailKey" :data="detail" :assets="panelAssets" tab="objectives" @saved="onSaved" @open="onPanelOpen" @dirty="onDirty" />
      </template>
      <template #tab-rewards>
        <QuestDetailPanel v-if="detail" :uid="detailKey" :data="detail" :assets="panelAssets" tab="rewards" @saved="onSaved" @open="onPanelOpen" @dirty="onDirty" />
      </template>
      <template #tab-npc>
        <QuestDetailPanel v-if="detail" :uid="detailKey" :data="detail" :assets="panelAssets" tab="npc" @saved="onSaved" @open="onPanelOpen" @dirty="onDirty" />
      </template>
      <template #tab-refs>
        <QuestDetailPanel v-if="detail" :uid="detailKey" :data="detail" :assets="panelAssets" tab="refs" @saved="onSaved" @open="onPanelOpen" @dirty="onDirty" />
      </template>
      <template #footer>
        <el-button @click="closeDetail">关闭</el-button>
        <el-button @click="locateInGraph">在图中定位</el-button>
        <el-button type="primary" :disabled="!publishAssetId" @click="goPublish">去发布</el-button>
      </template>
    </DetailDialog>

    <!-- 新增 / 复制为新任务向导（草稿 → 发布两步） -->
    <el-dialog v-model="createOpen" :title="copyMode ? '复制为新任务（草稿 → 发布）' : '新增任务（category=quest）'" width="760px" append-to-body :close-on-click-modal="false">
      <el-steps :active="createStep" finish-status="success" simple style="margin-bottom: 12px">
        <el-step title="编辑模板 / 创建草稿" />
        <el-step title="去发布回写（diff 确认）" />
      </el-steps>
      <el-alert v-if="createError" :title="createError" type="error" :closable="false" show-icon style="margin-bottom: 10px" />
      <template v-if="createStep === 0">
        <el-alert v-if="copyMode" type="info" :closable="false" show-icon style="margin-bottom: 10px">
          <template #title>已按「{{ copySourceKey }}」预填模板：{{ form.objectives.length }} 个目标 / 奖励 {{ form.rewards?.gold ?? 0 }} 金、{{ form.rewards?.xp ?? 0 }} 经验{{ (form.rewards?.items || []).length ? `、${form.rewards.items.length} 个物品` : '' }}；创建后为库内草稿，需经发布页 diff 确认写回 quests.json。</template>
        </el-alert>
        <div class="form-grid">
          <div class="field"><label>quest_id（唯一）</label><el-input v-model="form.quest_id" placeholder="如 q_custom_01" /></div>
          <div class="field"><label>标题（title_key）</label><el-input v-model="form.title_key" placeholder="任务标题" /></div>
          <div class="field"><label>发布 NPC</label><el-select v-model="form.giver_npc" filterable clearable placeholder="选择 NPC">
            <el-option v-for="id in questNpcOptions" :key="id" :label="`${npcNames[id] || id}（${id}）`" :value="id" />
          </el-select></div>
          <div class="field"><label>交付 NPC</label><el-select v-model="form.turn_in_npc" filterable clearable placeholder="选择 NPC">
            <el-option v-for="id in questNpcOptions" :key="id" :label="`${npcNames[id] || id}（${id}）`" :value="id" />
          </el-select></div>
          <div class="field"><label>最低等级</label><el-input-number v-model="form.min_level" :controls="false" :min="0" style="width: 100%" /></div>
          <div class="field"><label>最高等级</label><el-input-number v-model="form.max_level" :controls="false" :min="0" style="width: 100%" /></div>
          <div class="field"><label>章节（chapter）</label><el-input-number v-model="form.chapter" :controls="false" :min="0" style="width: 100%" /></div>
          <div class="field"><label>类型（quest_type）</label><el-input-number v-model="form.quest_type" :controls="false" :min="0" style="width: 100%" /></div>
          <div class="field"><label>前置任务（可多选）</label>
            <el-select v-model="form.prerequisites" multiple filterable clearable placeholder="无前置">
              <el-option v-for="q in chain.quests" :key="q.biz_key" :label="`${q.title}（${q.biz_key}）`" :value="q.biz_key" />
            </el-select>
          </div>
        </div>
        <div class="field" style="margin-top: 10px"><label>接取台词（accept_text）</label><el-input v-model="form.accept_text" type="textarea" :rows="2" /></div>
        <div class="field" style="margin-top: 8px"><label>进行中台词（progress_text）</label><el-input v-model="form.progress_text" type="textarea" :rows="2" /></div>
        <div class="field" style="margin-top: 8px"><label>完成台词（completed_text）</label><el-input v-model="form.completed_text" type="textarea" :rows="2" /></div>
      </template>
      <template v-else>
        <el-result icon="success" title="任务草稿已创建" :sub-title="`${createdAsset?.biz_key || form.quest_id} 已写入库内草稿；下一步到发布页确认 diff 后写回 quests.json。`">
          <template #extra>
            <el-button @click="openCreated">查看任务</el-button>
            <el-button type="primary" @click="goPublishCreated">去发布回写</el-button>
          </template>
        </el-result>
      </template>
      <template #footer>
        <template v-if="createStep === 0">
          <el-button @click="createOpen = false">取消</el-button>
          <el-button type="primary" :loading="createBusy" @click="submitCreate">创建草稿</el-button>
        </template>
        <template v-else>
          <el-button @click="createOpen = false">关闭</el-button>
          <el-button type="primary" @click="goPublishCreated">去发布回写</el-button>
        </template>
      </template>
    </el-dialog>
  </div>
</template>

<script>
// QuestBoard 纯逻辑（不依赖 Vue / DOM）：依赖边变更集合并、快捷编辑草稿 payload 计划（AB-PLAN-88 / BT-2 / A194）
// 红线：仅生成 category=quest 的库内草稿（PUT /api/assets/:id，status=draft；新增沿用 POST /api/assets）；
// 不调用任何发布 API、不写只读 R 层任务源（quests.json 由发布页 diff 二次确认后写回）。
export const QUEST_OBJECTIVE_KINDS = ['kill', 'collect', 'talk', 'explore', 'learn_skill', 'skill_train', 'equip_count'];

function qbClone(v) {
  return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
}
function qbSortKeys(arr) {
  return [...new Set((arr || []).map(String))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
}
function qbQuestKey(q) {
  return String((q && (q.biz_key ?? q.quest_id)) ?? '');
}

/** 目标条目清洗（与 QuestDetailPanel.cleanObjectives 同口径：空 map_id 不写回） */
export function cleanQuestObjectives(list = []) {
  return (Array.isArray(list) ? list : []).map((o) => {
    const out = {
      kind: String(o.kind ?? 'kill'),
      target_id: String(o.target_id ?? '').trim(),
      required: Number(o.required ?? 0),
      optional: !!o.optional,
    };
    const mapId = String(o.map_id ?? '').trim();
    if (mapId) out.map_id = mapId;
    return out;
  });
}

/** 物品奖励清洗（与 QuestDetailPanel.cleanRewardItems 同口径：空 item_id 过滤） */
export function cleanQuestRewardItems(list = []) {
  return (Array.isArray(list) ? list : [])
    .map((it) => ({ item_id: String((it && it.item_id) ?? '').trim(), count: Number((it && it.count) ?? 1) }))
    .filter((it) => it.item_id);
}

/**
 * 将结构化依赖边变更集合并进任务列表：仅返回 prerequisites 发生变化的任务 { [biz_key]: 新前置数组 }。
 * patch: { add_edges: [{from,to}], remove_edges: [{from,to}] }（边 from→to 表示 to 依赖 from）
 * 先删后加、去重排序；未知任务/未知前置（断链幽灵可被移除/改指向）不会凭空产生新节点。
 */
export function mergeEdgePatchIntoQuests(chainQuests = [], patch = {}) {
  const chain = Array.isArray(chainQuests) ? chainQuests : [];
  const byKey = new Map(chain.map((q) => [qbQuestKey(q), q]));
  const baseOf = (key) => {
    const q = byKey.get(key);
    return qbSortKeys(Array.isArray(q && q.prerequisites) ? q.prerequisites : []);
  };
  const state = new Map();
  const setFor = (key) => {
    if (!state.has(key)) state.set(key, new Set(baseOf(key)));
    return state.get(key);
  };
  for (const e of ((patch && patch.remove_edges) || [])) {
    if (!e) continue;
    const to = String(e.to);
    if (!byKey.has(to)) continue;
    setFor(to).delete(String(e.from));
  }
  for (const e of ((patch && patch.add_edges) || [])) {
    if (!e) continue;
    const to = String(e.to);
    const from = String(e.from);
    if (!byKey.has(to) || !byKey.has(from)) continue;
    setFor(to).add(from);
  }
  const out = {};
  for (const [key, set] of state.entries()) {
    const base = baseOf(key);
    const next = qbSortKeys([...set]);
    if (JSON.stringify(next) !== JSON.stringify(base)) out[key] = next;
  }
  return out;
}

/** 校验完整前置图的自环/成环（保存前服务端校验之外的前端兜底）；返回错误文案或 '' */
export function findQuestPrereqConflict(prereqMap = {}) {
  const map = prereqMap && typeof prereqMap === 'object' ? prereqMap : {};
  const keys = Object.keys(map);
  for (const key of keys) {
    if ((map[key] || []).map(String).includes(key)) return `任务不能把自己设为前置（自环）：${key}`;
  }
  const state = new Map();
  let err = '';
  const visit = (k, stack) => {
    if (err) return;
    if (state.get(k) === 1) {
      const idx = stack.indexOf(k);
      const cycle = (idx >= 0 ? stack.slice(idx) : stack).concat(k);
      err = `前置关系将形成循环（已拦截）：${cycle.join(' → ')}`;
      return;
    }
    if (state.get(k) === 2) return;
    state.set(k, 1);
    for (const p of (map[k] || []).map(String)) {
      if (!Object.prototype.hasOwnProperty.call(map, p)) continue; // 不存在的任务=断链，不参与环判定
      visit(p, [...stack, k]);
      if (err) return;
    }
    state.set(k, 2);
  };
  for (const k of keys) {
    if (!state.has(k)) visit(k, []);
    if (err) break;
  }
  return err;
}

/**
 * 合并快捷编辑表单 + 依赖边前置列表，生成选中任务的完整 data（保留 baseData 中未编辑的字段，不修改入参）。
 * form: { accept_text, progress_text, completed_text, giver_npc, turn_in_npc, objectives, rewards:{gold,xp,items} }
 */
export function buildQuestDraftData(baseData = {}, form = {}, prerequisites = undefined) {
  const out = baseData && typeof baseData === 'object' ? qbClone(baseData) : {};
  const f = form && typeof form === 'object' ? form : {};
  out.accept_text = String(f.accept_text ?? '');
  out.progress_text = String(f.progress_text ?? '');
  out.completed_text = String(f.completed_text ?? '');
  const giver = String(f.giver_npc ?? '').trim();
  if (giver) out.giver_npc = giver; else delete out.giver_npc;
  const turnIn = String(f.turn_in_npc ?? '').trim();
  if (turnIn) out.turn_in_npc = turnIn; else delete out.turn_in_npc;
  out.objectives = cleanQuestObjectives(f.objectives);
  const rw = f.rewards && typeof f.rewards === 'object' ? f.rewards : {};
  out.rewards = {
    gold: Number(rw.gold ?? 0) || 0,
    xp: Number(rw.xp ?? 0) || 0,
    items: cleanQuestRewardItems(rw.items),
  };
  if (Array.isArray(prerequisites)) out.prerequisites = qbSortKeys(prerequisites);
  return out;
}

/**
 * 生成「一次草稿保存」的 PUT 计划（仅 category=quest 草稿；不产生发布调用）：
 *   - 选中任务：合并快捷编辑表单字段 + 依赖边变更后的 prerequisites；
 *   - 其它受依赖边变更影响的目标任务：基于其最新 data 仅更新 prerequisites；
 *   - 任一最终前置图自环/成环 → ok:false（先拦截再保存）。
 * 返回 { ok:true, payloads:[{assetId,biz_key,method:'PUT',path:'/assets/<id>',body:{data,status:'draft'},changed}], prereqMap }
 * 或 { ok:false, error }。
 */
export function buildQuestSavePlan({ chainQuests = [], assetsDataByKey = {}, selectedKey = '', baseData = null, form = null, patch = {} } = {}) {
  const chain = Array.isArray(chainQuests) ? chainQuests : [];
  const selKey = String(selectedKey || '');
  const selQuest = chain.find((q) => qbQuestKey(q) === selKey);
  if (!selKey || !selQuest) return { ok: false, error: `未找到任务：${selKey || '（空）'}` };
  if (!baseData || typeof baseData !== 'object') return { ok: false, error: `缺少选中任务的资产数据：${selKey}` };
  const updates = mergeEdgePatchIntoQuests(chain, patch || {});
  const prereqMap = {};
  for (const q of chain) {
    const key = qbQuestKey(q);
    prereqMap[key] = updates[key] !== undefined
      ? [...updates[key]]
      : qbSortKeys(Array.isArray(q.prerequisites) ? q.prerequisites : []);
  }
  const conflict = findQuestPrereqConflict(prereqMap);
  if (conflict) return { ok: false, error: conflict };
  const assetIdOf = (q) => String((q && (q.id || q.asset_id)) || '');
  const selId = assetIdOf(selQuest);
  if (!selId) return { ok: false, error: `未找到任务资产 ID：${selKey}` };
  const selData = buildQuestDraftData(baseData, form || {}, prereqMap[selKey] || []);
  const payloads = [{
    assetId: selId,
    biz_key: selKey,
    method: 'PUT',
    path: `/assets/${selId}`,
    body: { data: selData, status: 'draft' },
    changed: ['accept_text', 'progress_text', 'completed_text', 'giver_npc', 'turn_in_npc', 'objectives', 'rewards', ...(updates[selKey] !== undefined ? ['prerequisites'] : [])],
  }];
  for (const key of Object.keys(updates)) {
    if (key === selKey) continue;
    const item = chain.find((q) => qbQuestKey(q) === key);
    const id = assetIdOf(item);
    if (!id) return { ok: false, error: `未找到任务资产 ID：${key}` };
    const base = assetsDataByKey && assetsDataByKey[key];
    if (!base || typeof base !== 'object') return { ok: false, error: `缺少受影响任务的资产数据：${key}（保存前需先加载最新 data）` };
    const data = qbClone(base);
    data.prerequisites = [...prereqMap[key]];
    payloads.push({
      assetId: id,
      biz_key: key,
      method: 'PUT',
      path: `/assets/${id}`,
      body: { data, status: 'draft' },
      changed: ['prerequisites'],
    });
  }
  return { ok: true, payloads, prereqMap, updates };
}

/** 新增任务向导的 payload.data（沿用既有 POST /api/assets category=quest 草稿；无发布字段） */
export function buildQuestCreateDraftData(form = {}) {
  const f = form || {};
  const key = String(f.quest_id || '').trim();
  const data = {
    quest_id: key,
    title_key: String(f.title_key || '').trim() || key,
    quest_type: Number(f.quest_type ?? 0),
    chapter: f.chapter === null || f.chapter === undefined || f.chapter === '' ? undefined : Number(f.chapter),
    giver_npc: f.giver_npc || undefined,
    turn_in_npc: f.turn_in_npc || undefined,
    min_level: f.min_level === null || f.min_level === undefined ? undefined : Number(f.min_level),
    max_level: f.max_level === null || f.max_level === undefined ? undefined : Number(f.max_level),
    prerequisites: Array.isArray(f.prerequisites) ? qbSortKeys(f.prerequisites) : [],
    objectives: cleanQuestObjectives(f.objectives || []),
    rewards: {
      gold: Number(f.rewards?.gold ?? 0) || 0,
      xp: Number(f.rewards?.xp ?? 0) || 0,
      items: cleanQuestRewardItems(f.rewards?.items || []),
    },
    accept_text: f.accept_text || '',
    progress_text: f.progress_text || '',
    completed_text: f.completed_text || '',
  };
  for (const [k, v] of Object.entries(data)) if (v === undefined) delete data[k];
  return data;
}
</script>

<script setup>
// QuestBoard — /quests：卡片 / 连线图切换（?view=graph）、?detail= 深链、三段台词/目标/奖励/NPC/前置后续弹窗、新增任务。
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { api, qs } from '../api.js';
import CardGrid from '../components/CardGrid.vue';
import StatePlaceholder from '../components/StatePlaceholder.vue';
import DetailDialog from '../components/DetailDialog.vue';
import QuestGraph from '../components/QuestGraph.vue';
import QuestDetailPanel from '../components/panels/QuestDetailPanel.vue';
import { isInlineEditBlocked } from '../lib/inlineEdit.js';
import {
  STATE, STATE_TEXT, STATE_SUGGESTION, stateFromError, errorText,
} from '../lib/stateModels.js';

const route = useRoute();
const router = useRouter();
const limit = 60;
const view = ref(route.query.view === 'card' ? 'card' : 'graph');
const q = ref(String(route.query.q || ''));
const page = ref(Number(route.query.page) || 1);
const loading = ref(false);
const loadError = ref(null);
const questEditor = ref(null);

const chain = ref({ quests: [], issues: [], chapters: [], summary: { quests: 0, edges: 0, missing: 0, cycles: 0, retired: 0 } });
const npcNames = ref({});
const questNpcOptions = ref([]);

const issueByQuest = computed(() => {
  const m = new Map();
  for (const it of chain.value.issues || []) {
    for (const k of [it.quest, ...(Array.isArray(it.cycle) ? it.cycle : [])]) {
      if (!k) continue;
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(it);
    }
  }
  return m;
});
const npcName = (id) => (id && npcNames.value[String(id)]) || '';

const cards = computed(() => chain.value.quests.map((quest) => {
  const issues = issueByQuest.value.get(quest.biz_key) || [];
  const badges = [];
  if (quest.retired) badges.push({ label: '停用', type: 'warning' });
  if (quest.repeatable) badges.push({ label: '可重复', type: 'info' });
  if (issues.some((i) => i.code === 'cycle')) badges.push({ label: '成环', type: 'danger' });
  if (issues.some((i) => i.code === 'missing')) badges.push({ label: '断链', type: 'danger' });
  const stats = [
    { label: '类型', value: quest.quest_type ?? '—' },
    { label: '等级', value: quest.min_level !== null && quest.min_level !== undefined ? `Lv${quest.min_level}` : '—' },
    { label: '发布 NPC', value: npcName(quest.giver_npc) || (quest.giver_npc ? `未找到 NPC：${quest.giver_npc}` : '—') },
    { label: '目标数', value: String(quest.objective_count ?? 0) },
  ];
  return {
    uid: `quest:${quest.biz_key}`,
    kind: 'quest',
    title: quest.title || quest.biz_key,
    subtitle: `#${quest.biz_key}${quest.chapter_label ? ` · ${quest.chapter_label}` : ''}`,
    group: 'quest',
    group_label: '任务',
    source: 'demo',
    source_category: 'quest',
    asset_id: quest.id,
    linked_asset_id: null,
    biz_key: quest.biz_key,
    image: { url: '', missing: true, reason: 'no_image' },
    badges,
    stats,
    status: quest.retired ? 'draft' : 'published',
    tags: ['quest'],
  };
}));
const filteredCards = computed(() => {
  const needle = String(q.value || '').trim().toLowerCase();
  if (!needle) return cards.value;
  return cards.value.filter((c) => `${c.title} ${c.biz_key} ${c.subtitle}`.toLowerCase().includes(needle));
});
const pagedCards = computed(() => filteredCards.value.slice((page.value - 1) * limit, page.value * limit));
// 六态（AB-PLAN-118 / CX）：错误态走 stateModels.stateFromError（403→forbidden / 断网→offline / 5xx→error）
const errorState = computed(() => (loadError.value ? stateFromError(loadError.value) : STATE.ERROR));
const errorTitle = computed(() => STATE_TEXT[errorState.value] || STATE_TEXT[STATE.ERROR]);
const readonlyBlocked = computed(() => {
  const ro = isInlineEditBlocked(questEditor.value);
  return { blocked: !!ro.blocked, reason: ro.blocked ? String(ro.reason || '') : '' };
});
const emptyDesc = computed(() => {
  const kw = String(q.value || '').trim();
  if (kw) return `未找到与「${kw}」匹配的任务，可清空搜索或切换视图`;
  return '请到 系统 → 导入与备份 执行导入，或点击「新增任务」';
});

function syncQuery(extra = {}) {
  const query = {};
  const base = {
    ...route.query,
    view: view.value === 'graph' ? 'graph' : undefined,
    q: q.value || undefined,
    page: page.value > 1 ? String(page.value) : undefined,
    ...extra,
  };
  for (const [k, v] of Object.entries(base)) if (v !== undefined && v !== null && v !== '') query[k] = v;
  router.replace({ path: '/quests', query });
}
function onViewChange() { syncQuery({}); }
function applyFilters() { page.value = 1; syncQuery({}); }
function onPage(p) { page.value = p; syncQuery({}); }

async function load() {
  loading.value = true;
  loadError.value = null;
  try {
    const [c, npc, cat] = await Promise.all([
      api('/quests/chain'),
      api('/assets' + qs({ category: 'npc', limit: 500 })),
      api('/categories/quest'),
    ]);
    chain.value = c;
    const map = {};
    for (const a of (npc.items || [])) {
      let d = {};
      try { d = JSON.parse(a.data || '{}'); } catch { /* noop */ }
      map[a.biz_key] = d.display_name || a.name || a.biz_key;
    }
    npcNames.value = map;
    const giverField = (cat.schema || []).find((f) => f.key === 'giver_npc');
    questNpcOptions.value = (giverField && Array.isArray(giverField.options) ? giverField.options : []).map(String);
  } catch (e) { loadError.value = e; ElMessage.error(e.message); } finally { loading.value = false; }
}

// 详情
const graphRef = ref(null);
function fitGraph() {
  if (graphRef.value && graphRef.value.fit) graphRef.value.fit();
}
const detailOpen = ref(false);
const detailLoading = ref(false);
const detailKey = ref('');
const detail = ref(null);
const activeTab = ref('overview');
const detailTabs = [
  { name: 'overview', label: '概览' },
  { name: 'dialogue', label: '台词' },
  { name: 'objectives', label: '目标' },
  { name: 'rewards', label: '奖励' },
  { name: 'npc', label: 'NPC' },
  { name: 'refs', label: '前置后续' },
];
const detailBadges = computed(() => {
  const issues = issueByQuest.value.get(detailKey.value) || [];
  const out = [];
  if (detail.value?.retired) out.push({ label: '停用', type: 'warning' });
  if (issues.some((i) => i.code === 'cycle')) out.push({ label: '成环', type: 'danger' });
  if (issues.some((i) => i.code === 'missing')) out.push({ label: '断链', type: 'danger' });
  return out;
});
const panelAssets = computed(() => ({ npcNames: npcNames.value, issues: issueByQuest.value.get(detailKey.value) || [], quests: chain.value.quests }));
const publishAssetId = computed(() => detail.value?.asset_id || '');

// ─── BT-2（AB-PLAN-88）：连线图节点侧快捷编辑面板（三段台词 + 目标/奖励 + NPC 引用），与依赖边变更集合并为一次草稿保存 ───
const objectiveKinds = QUEST_OBJECTIVE_KINDS;
const edgePatch = ref({ add_edges: [], remove_edges: [] });
const quickEdit = reactive({ open: false, key: '', assetId: '', loading: false, saving: false, savedMessage: '' });
const quickSaveError = ref('');
const quickBaseData = ref(null);
const quickForm = reactive({
  accept_text: '', progress_text: '', completed_text: '',
  giver_npc: '', turn_in_npc: '',
  objectives: [],
  rewards: { gold: 0, xp: 0, items: [] },
});
const quickNpcOptions = computed(() => {
  const set = new Set([...(questNpcOptions.value || []), ...Object.keys(npcNames.value || {})]);
  return [...set].filter(Boolean).sort((a, b) => a.localeCompare(b, 'zh-CN'));
});
const quickMissingNpc = computed(() => {
  const ids = [quickForm.giver_npc, quickForm.turn_in_npc].map((x) => String(x || '').trim()).filter(Boolean);
  return [...new Set(ids.filter((id) => !(npcNames.value && npcNames.value[String(id)])))];
});
const quickAffectedKeys = computed(() => {
  const updates = mergeEdgePatchIntoQuests(chain.value.quests, edgePatch.value);
  const set = new Set(Object.keys(updates));
  if (quickEdit.open && quickEdit.key) set.add(quickEdit.key);
  return [...set].sort((a, b) => a.localeCompare(b, 'zh-CN'));
});

function populateQuickForm(data) {
  const d = data && typeof data === 'object' ? data : {};
  quickForm.accept_text = d.accept_text ?? '';
  quickForm.progress_text = d.progress_text ?? '';
  quickForm.completed_text = d.completed_text ?? '';
  quickForm.giver_npc = d.giver_npc ? String(d.giver_npc) : '';
  quickForm.turn_in_npc = d.turn_in_npc ? String(d.turn_in_npc) : '';
  quickForm.objectives = Array.isArray(d.objectives) ? JSON.parse(JSON.stringify(d.objectives)) : [];
  const rw = d.rewards && typeof d.rewards === 'object' ? d.rewards : {};
  quickForm.rewards = {
    gold: Number(rw.gold ?? 0) || 0,
    xp: Number(rw.xp ?? 0) || 0,
    items: Array.isArray(rw.items) ? JSON.parse(JSON.stringify(rw.items)) : [],
  };
}
async function fetchQuickData(key) {
  const item = chain.value.quests.find((q) => String(q.biz_key) === String(key));
  if (!item || !item.id) throw new Error(`未找到任务：${key}`);
  const asset = await api(`/assets/${item.id}`);
  quickBaseData.value = asset.data && typeof asset.data === 'object' ? asset.data : {};
  quickEdit.assetId = asset.id || item.id;
  populateQuickForm(quickBaseData.value);
}
async function openQuickEdit(key) {
  if (!key) return;
  quickEdit.open = true;
  quickEdit.key = String(key);
  quickEdit.loading = true;
  quickEdit.savedMessage = '';
  quickSaveError.value = '';
  try {
    await fetchQuickData(key);
  } catch (e) {
    quickSaveError.value = e.message || String(e);
    ElMessage.error(quickSaveError.value);
  } finally {
    quickEdit.loading = false;
  }
}
function closeQuickEdit() {
  quickEdit.open = false;
  quickEdit.key = '';
  quickSaveError.value = '';
}
function onGraphPatchChange(patch) {
  const norm = patch && typeof patch === 'object' ? patch : {};
  edgePatch.value = {
    add_edges: (norm.add_edges || []).map((e) => ({ from: String(e.from), to: String(e.to) })),
    remove_edges: (norm.remove_edges || []).map((e) => ({ from: String(e.from), to: String(e.to) })),
  };
  quickSaveError.value = '';
}
function addQuickObjective() {
  quickForm.objectives.push({ kind: 'kill', target_id: '', required: 1, optional: false, map_id: '' });
}
function removeQuickObjective(i) {
  if (Array.isArray(quickForm.objectives)) quickForm.objectives.splice(i, 1);
}
function addQuickRewardItem() {
  if (!quickForm.rewards || typeof quickForm.rewards !== 'object') quickForm.rewards = { gold: 0, xp: 0, items: [] };
  if (!Array.isArray(quickForm.rewards.items)) quickForm.rewards.items = [];
  quickForm.rewards.items.push({ item_id: '', count: 1 });
}
function removeQuickRewardItem(i) {
  if (quickForm.rewards && Array.isArray(quickForm.rewards.items)) quickForm.rewards.items.splice(i, 1);
}
async function saveQuickDraft() {
  quickSaveError.value = '';
  if (!quickEdit.open || !quickEdit.key) return;
  if (!quickBaseData.value) { quickSaveError.value = '尚未加载任务数据'; return; }
  quickEdit.saving = true;
  try {
    const patch = edgePatch.value;
    const updates = mergeEdgePatchIntoQuests(chain.value.quests, patch);
    const keys = [...new Set([quickEdit.key, ...Object.keys(updates)])];
    const assetsDataByKey = { [quickEdit.key]: quickBaseData.value };
    for (const key of keys) {
      if (assetsDataByKey[key]) continue;
      const item = chain.value.quests.find((q) => String(q.biz_key) === key);
      if (!item || !item.id) throw new Error(`未找到任务资产：${key}`);
      const asset = await api(`/assets/${item.id}`);
      assetsDataByKey[key] = asset.data && typeof asset.data === 'object' ? asset.data : {};
    }
    const plan = buildQuestSavePlan({
      chainQuests: chain.value.quests,
      assetsDataByKey,
      selectedKey: quickEdit.key,
      baseData: quickBaseData.value,
      form: quickForm,
      patch,
    });
    if (!plan.ok) {
      quickSaveError.value = plan.error || '草稿 payload 校验失败';
      ElMessage.error(quickSaveError.value);
      return;
    }
    for (const item of plan.payloads) {
      // 硬红线：仅 PUT 保存 category=quest 草稿（status=draft）；不调用任何发布 API、不写只读任务源
      await api(item.path, { method: item.method, body: item.body });
    }
    quickEdit.savedMessage = `已保存草稿（${plan.payloads.length} 个任务，status=draft）；请到发布页确认 diff 后写回 quests.json`;
    ElMessage.success('任务草稿已保存，请到发布页完成 diff 二次确认');
    if (graphRef.value && typeof graphRef.value.resetEdgePatch === 'function') graphRef.value.resetEdgePatch();
    edgePatch.value = { add_edges: [], remove_edges: [] };
    await load();
    await fetchQuickData(quickEdit.key);
  } catch (e) {
    quickSaveError.value = e.message || '保存草稿失败';
    ElMessage.error(quickSaveError.value);
  } finally {
    quickEdit.saving = false;
  }
}
function goQuickPublish() {
  if (!quickEdit.assetId) { ElMessage.warning('未找到草稿资产 ID'); return; }
  router.push({ path: '/system/publish', query: { asset: quickEdit.assetId } });
}

function openByKey(key) {
  if (!key) return;
  const next = { ...route.query, detail: key };
  if (String(route.query.detail || '') !== String(key)) router.push({ path: '/quests', query: next });
  fetchDetail(String(key));
}
async function fetchDetail(key) {
  if (!key) return;
  detailKey.value = String(key);
  detailOpen.value = true;
  detailLoading.value = true;
  try {
    const quest = chain.value.quests.find((x) => x.biz_key === key);
    if (!quest) throw new Error(`未找到任务：${key}`);
    let asset = null;
    if (quest.id) asset = await api(`/assets/${quest.id}`);
    detail.value = { ...quest, asset };
  } catch (e) {
    ElMessage.error(e.message);
    closeDetail();
  } finally {
    detailLoading.value = false;
  }
}
function closeDetail() {
  detailOpen.value = false;
  detail.value = null;
  detailKey.value = '';
  if (route.query.detail !== undefined) {
    router.replace({ path: '/quests', query: { ...route.query, detail: undefined } });
  }
}
function onDirty(v) {
  // DetailDialog 通过 setDirty 暴露；这里由页面保存状态传递
  if (typeof v === 'boolean') dirty.value = v;
}
const dirty = ref(false);
watch(detailOpen, (v) => { if (!v) dirty.value = false; });
function locateInGraph() {
  view.value = 'graph';
  syncQuery({});
  setTimeout(() => graphRef.value && graphRef.value.focus(detailKey.value), 60);
}
function goPublish() {
  if (publishAssetId.value) router.push({ path: '/system/publish', query: { asset: publishAssetId.value } });
}
function onPanelOpen(target) {
  if (!target) return;
  if (target.kind === 'npc' && target.biz_key) {
    router.push({ path: '/npcs', query: { detail: target.biz_key } });
  } else if (target.kind === 'quest' && target.key) {
    openByKey(target.key);
  }
}
async function onSaved() {
  await load();
  if (detailKey.value) fetchDetail(detailKey.value);
}
watch(() => route.query.detail, (uid) => {
  if (uid) {
    if (String(uid) !== detailKey.value || !detailOpen.value) fetchDetail(String(uid));
  } else if (detailOpen.value && !detailLoading.value) {
    detailOpen.value = false;
    detail.value = null;
    detailKey.value = '';
  }
});

// 新增 / 复制为新任务向导（草稿 → 发布两步）
const createOpen = ref(false);
const createBusy = ref(false);
const createError = ref('');
const copyMode = ref(false);
const copySourceKey = ref('');
const createStep = ref(0);
const createdAsset = ref(null);
const form = reactive({
  quest_id: '', title_key: '', quest_type: 0, chapter: null,
  giver_npc: '', turn_in_npc: '', min_level: 1, max_level: null, prerequisites: [],
  accept_text: '', progress_text: '', completed_text: '',
  objectives: [], rewards: { gold: 0, xp: 0, items: [] },
});
function resetForm() {
  Object.assign(form, {
    quest_id: '', title_key: '', quest_type: 0, chapter: null,
    giver_npc: '', turn_in_npc: '', min_level: 1, max_level: null, prerequisites: [],
    accept_text: '', progress_text: '', completed_text: '',
    objectives: [], rewards: { gold: 0, xp: 0, items: [] },
  });
  createError.value = '';
  copyMode.value = false;
  copySourceKey.value = '';
  createStep.value = 0;
  createdAsset.value = null;
}
function openCreate() { resetForm(); createOpen.value = true; }
function openCopy() {
  resetForm();
  copyMode.value = true;
  const src = (detail.value && detail.value.asset && detail.value.asset.data) || {};
  const srcKey = String(src.quest_id || detailKey.value || '');
  copySourceKey.value = srcKey;
  const baseId = `${srcKey.replace(/_copy\d*$/, '')}_copy`;
  let candidate = baseId;
  let n = 2;
  while (chain.value.quests.some((x) => x.biz_key === candidate)) candidate = `${baseId}_${n++}`;
  const rewards = src.rewards && typeof src.rewards === 'object' ? src.rewards : {};
  Object.assign(form, {
    quest_id: candidate,
    title_key: `${src.title_key || detail.value?.title || srcKey}（副本）`,
    quest_type: src.quest_type ?? 0,
    chapter: src.chapter ?? null,
    min_level: src.min_level ?? 1,
    max_level: src.max_level ?? null,
    giver_npc: src.giver_npc || '',
    turn_in_npc: src.turn_in_npc || '',
    prerequisites: Array.isArray(src.prerequisites) ? src.prerequisites.map(String) : [],
    accept_text: src.accept_text || '',
    progress_text: src.progress_text || '',
    completed_text: src.completed_text || '',
    objectives: Array.isArray(src.objectives) ? JSON.parse(JSON.stringify(src.objectives)) : [],
    rewards: {
      gold: Number(rewards.gold ?? 0),
      xp: Number(rewards.xp ?? 0),
      items: Array.isArray(rewards.items) ? JSON.parse(JSON.stringify(rewards.items)) : [],
    },
  });
  createStep.value = 0;
  createOpen.value = true;
}

function validateForm() {
  const key = String(form.quest_id || '').trim();
  if (!/^[A-Za-z0-9_-]+$/.test(key)) return 'quest_id 必填，且仅允许字母/数字/下划线/连字符';
  if (chain.value.quests.some((x) => x.biz_key === key)) return `任务 ID 已存在：${key}`;
  const pres = (form.prerequisites || []).map(String);
  if (pres.includes(key)) return '任务不能把自己设为前置（自引用）';
  // 成环预检：模拟把新节点加入现有前置图后，从新节点回溯是否能回到自己
  const preMap = new Map(chain.value.quests.map((x) => [x.biz_key, (x.prerequisites || []).map(String)]));
  preMap.set(key, pres);
  const seen = new Set();
  const stack = [...pres];
  while (stack.length) {
    const k = stack.pop();
    if (k === key) return '前置关系将形成循环，请调整前置任务';
    if (seen.has(k)) continue;
    seen.add(k);
    for (const p of (preMap.get(k) || [])) stack.push(p);
  }
  return '';
}
async function submitCreate() {
  createError.value = validateForm();
  if (createError.value) return;
  createBusy.value = true;
  try {
    const key = String(form.quest_id).trim();
    const data = buildQuestCreateDraftData(form);
    const created = await api('/assets', { method: 'POST', body: { category: 'quest', biz_key: key, name: data.title_key, data } });
    createdAsset.value = created;
    createStep.value = 1;
    await load();
    ElMessage.success('任务草稿已创建，下一步到发布页确认 diff 后写回 quests.json');
    return created;
  } catch (e) {
    createError.value = e.message || '创建失败';
  } finally {
    createBusy.value = false;
  }
}

function openCreated() {
  const key = String(createdAsset.value?.biz_key || form.quest_id || '');
  createOpen.value = false;
  if (key) openByKey(key);
}
function goPublishCreated() {
  const id = createdAsset.value?.id || createdAsset.value?.asset_id;
  if (!id) { ElMessage.warning('未找到草稿资产 ID'); return; }
  createOpen.value = false;
  router.push({ path: '/system/publish', query: { asset: id } });
}

onMounted(async () => {
  // 只读口径由后端动态下发（/api/categories/quest/editor 的 read_only），不硬编码分类清单
  api('/categories/quest/editor').then((m) => { questEditor.value = m; }).catch(() => {});
  await load();
  if (route.query.detail) fetchDetail(String(route.query.detail));
});
</script>

<style scoped>
.quest-board { padding: 12px 16px 20px; }
.bar { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; background: var(--bg-card); padding: 10px 12px; border-radius: 6px; margin-bottom: 10px; }
.spacer { margin-left: auto; }
.state-banner { margin-bottom: 10px; }
.form-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 10px 14px; }
.field { display: flex; flex-direction: column; gap: 4px; }
.field label { color: var(--text-secondary); font-size: 12px; }
/* BT-2（AB-PLAN-88）：连线图 + 节点侧快捷编辑面板 */
.quest-graph-layout { display: flex; gap: 10px; align-items: stretch; }
.quest-graph-main { flex: 1; min-width: 0; }
.quest-quick-panel { width: 360px; flex: 0 0 360px; max-height: calc(100vh - 205px); overflow: auto; border: 1px solid var(--border); border-radius: 8px; background: var(--bg-card); padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; }
.quick-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.quick-key { font-family: Consolas, monospace; font-size: 12px; color: var(--text-secondary); }
.quick-loading, .quick-empty { color: var(--text-secondary); font-size: 12px; }
.quick-tip { margin-bottom: 2px; }
.quick-section-title { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12px; font-weight: 600; color: var(--text-primary); border-top: 1px solid var(--border); padding-top: 8px; margin-top: 2px; }
.quick-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.quick-row { display: flex; align-items: center; gap: 6px; }
.quick-warn { color: var(--danger); font-size: 12px; font-weight: 600; }
.quick-patch { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.quick-affected { color: var(--text-secondary); font-size: 12px; }
.quick-actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 4px; }
.quick-saved { color: var(--success, #16a34a); font-size: 12px; }
</style>
