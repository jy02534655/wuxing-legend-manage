<template>
  <div class="dr">
    <!-- 查询条 -->
    <div class="dr__bar">
      <el-radio-group v-model="mode" size="small">
        <el-radio-button label="按物品 / 卡牌" value="item" />
        <el-radio-button label="按怪物" value="monster" />
      </el-radio-group>
      <el-input v-model="query" clearable :placeholder="placeholder" style="width: 300px" @keyup.enter="run" />
      <el-button type="primary" :loading="loading" @click="run">反查</el-button>
      <el-button link @click="reset">清空</el-button>
      <span v-if="loaded" class="dr__hint">已载入 {{ groupCount }} 个逐怪掉落组 / {{ tableCount }} 张概率表</span>
    </div>

    <!-- 双路径口径告警（与 Q 会话同一份文案） -->
    <el-alert type="warning" :closable="false" show-icon :title="PATH_WARNING" class="dr__warn" />
    <div class="dr__hint dr__note">{{ CHANCE_NOTE }}</div>

    <template v-if="result">
      <div class="dr__target">
        <el-tag size="small" :type="result.resolved.found ? 'info' : 'danger'">{{ result.resolved.kind }}</el-tag>
        <b>{{ result.resolved.name || '—' }}</b>
        <span class="dr__hint">{{ result.resolved.id }}</span>
        <el-tag v-if="!result.resolved.found" size="small" type="danger">未找到</el-tag>
        <span class="dr__hint">{{ result.resolved.reason }}</span>
        <el-button v-if="result.resolved.uid" link type="primary" size="small" @click="openResolved">去详情</el-button>
      </div>

      <!-- 路径 A：逐怪掉落（original/monsters.json） -->
      <section class="dr__path" data-path="original">
        <header class="dr__path-head">
          <b>{{ DROP_PATHS.original.label }}</b>
          <span class="dr__hint">分组 {{ DROP_PATHS.original.group_key }} · {{ DROP_PATHS.original.file }}</span>
          <el-tag size="small" type="warning">chance 是分母 · 与公共表不得混算</el-tag>
          <span class="dr__hint">{{ totals.original.groups }} 组 / {{ totals.original.rows }} 行</span>
        </header>

        <template v-if="mode === 'monster'">
          <div v-for="g in result.original.groups" :key="g.id" class="dr__grp">
            <div class="dr__grp-head">
              <b>{{ g.monster_name }}</b>
              <span class="dr__hint">组 {{ g.biz_key }} · drop_set {{ g.drop_set }}</span>
              <el-button link type="primary" size="small" @click="openMonster(g)">去怪物详情</el-button>
            </div>
            <el-table :data="g.rows" size="small" border>
              <el-table-column label="物品" min-width="190">
                <template #default="{ row }">
                  <el-link v-if="row.link.exists" type="primary" @click="openItem(row.link)">{{ row.link.name || row.item_id }}</el-link>
                  <el-tag v-else size="small" type="warning">未找到</el-tag>
                  <span v-if="!row.link.exists" class="dr__hint">{{ row.item_id }}</span>
                </template>
              </el-table-column>
              <el-table-column label="chance（分母）" width="120">
                <template #default="{ row }">{{ row.chance === null ? '—' : row.chance }}</template>
              </el-table-column>
              <el-table-column label="单行概率" width="110">
                <template #default="{ row }">{{ row.prob_text }}</template>
              </el-table-column>
              <el-table-column label="数量" width="70">
                <template #default="{ row }">{{ row.amount === null ? '—' : row.amount }}</template>
              </el-table-column>
              <el-table-column label="状态" width="150">
                <template #default="{ row }">
                  <el-tag size="small" :type="row.enabled ? 'success' : 'info'">{{ row.enabled ? '启用' : '停用' }}</el-tag>
                  <el-tag v-if="row.part_only" size="small" type="info">部件专属</el-tag>
                  <el-tag v-if="row.issues.includes('chance_invalid')" size="small" type="danger">几率≤0</el-tag>
                </template>
              </el-table-column>
            </el-table>
          </div>
          <el-empty v-if="!result.original.groups.length" :description="result.original.empty_text" :image-size="60" />
        </template>

        <template v-else>
          <el-table v-if="result.original.hits.length" :data="result.original.hits" size="small" border>
            <el-table-column label="怪物" min-width="150">
              <template #default="{ row }">
                <el-link type="primary" @click="openMonster(row.group)">{{ row.group.monster_name || row.group.name }}</el-link>
              </template>
            </el-table-column>
            <el-table-column label="组" width="90">
              <template #default="{ row }">{{ row.group.biz_key }}</template>
            </el-table-column>
            <el-table-column label="物品 ID" width="150">
              <template #default="{ row }">{{ row.row.item_id }}</template>
            </el-table-column>
            <el-table-column label="chance（分母）" width="120">
              <template #default="{ row }">{{ row.row.chance === null ? '—' : row.row.chance }}</template>
            </el-table-column>
            <el-table-column label="单行概率" width="110">
              <template #default="{ row }">{{ row.row.prob_text }}</template>
            </el-table-column>
            <el-table-column label="数量" width="70">
              <template #default="{ row }">{{ row.row.amount === null ? '—' : row.row.amount }}</template>
            </el-table-column>
            <el-table-column label="状态" width="120">
              <template #default="{ row }">
                <el-tag size="small" :type="row.row.enabled ? 'success' : 'info'">{{ row.row.enabled ? '启用' : '停用' }}</el-tag>
                <el-tag v-if="row.row.part_only" size="small" type="info">部件专属</el-tag>
              </template>
            </el-table-column>
          </el-table>
          <el-empty v-else :description="result.original.empty_text" :image-size="60" />
        </template>
      </section>

      <!-- 路径 B：公共表（drops/drops.json） -->
      <section class="dr__path" data-path="demo">
        <header class="dr__path-head">
          <b>{{ DROP_PATHS.demo.label }}</b>
          <span class="dr__hint">{{ DROP_PATHS.demo.group_key }} · {{ DROP_PATHS.demo.file }}</span>
          <el-tag size="small" type="warning">权重整池归一 · 与逐怪掉落不得混算</el-tag>
          <span class="dr__hint">{{ totals.public.tables }} 表 / {{ totals.public.entries }} 条</span>
        </header>

        <div v-for="t in result.public.tables" :key="t.table_key" class="dr__grp">
          <div class="dr__grp-head">
            <b>{{ t.table_key }}</b>
            <span class="dr__hint">{{ t.kind }} · 权重合计 {{ t.weight_total }}</span>
            <el-button link type="primary" size="small" @click="openTable(t)">查看表</el-button>
          </div>
          <el-table :data="t.entries" size="small" border>
            <el-table-column label="目标" min-width="170">
              <template #default="{ row }">
                <el-link v-if="row.link && row.link.exists" type="primary" @click="openItem(row.link)">{{ row.link.name || row.target_key }}</el-link>
                <el-tag v-else size="small" type="warning">未找到</el-tag>
                <span v-if="!(row.link && row.link.exists)" class="dr__hint">{{ row.target_key }}</span>
              </template>
            </el-table-column>
            <el-table-column label="权重" width="80">
              <template #default="{ row }">{{ row.weight }}</template>
            </el-table-column>
            <el-table-column label="整池概率" width="110">
              <template #default="{ row }">{{ row.prob_text }}</template>
            </el-table-column>
            <el-table-column label="数量" width="90">
              <template #default="{ row }">{{ row.min_qty }}–{{ row.max_qty }}</template>
            </el-table-column>
            <el-table-column label="条件" min-width="140">
              <template #default="{ row }">{{ formatCond(row.cond) }}</template>
            </el-table-column>
          </el-table>
        </div>
        <el-empty v-if="!result.public.tables.length" :description="result.public.empty_text" :image-size="60" />
      </section>
    </template>

    <el-empty v-else-if="!loading" description="输入怪物 ID / 名称或物品 ID / 名称后反查" :image-size="70" />
  </div>
</template>

<script>
// DropReversePanel 纯逻辑（不依赖 Vue / DOM / 网络）：反查索引、候选 id 推导、公共表分组。
// 口径与 Q 会话一致（web/src/lib/dropImpact.js）：两条路径（逐怪掉落 / 公共表）显式分组，掉率不混算。
import { formatPercent } from '../lib/dropImpact.js';

export const REVERSE_MODES = { item: '按物品 / 卡牌', monster: '按怪物' };

// 物品 id 的数值形式：'original_990' → '990'；'990' → '990'；Demo key（iron_sword）→ ''
export function numericItemId(id) {
  const s = String(id === undefined || id === null ? '' : id).trim();
  const m = /^original_(\d+)$/.exec(s);
  if (m) return m[1];
  if (/^\d+$/.test(s)) return s;
  return '';
}

// 查询 → 物品候选 id（原版道具 original_<id> / Demo 道具 key）
export function itemIdCandidates(query, resolved) {
  const out = [];
  const push = (v) => {
    const s = String(v === undefined || v === null ? '' : v).trim();
    if (s && !out.includes(s)) out.push(s);
  };
  const res = resolved || {};
  if (res.biz_key !== undefined && res.biz_key !== null && String(res.biz_key) !== '') {
    if (res.source_category === 'original_item') {
      push('original_' + res.biz_key);
      push(String(res.biz_key));
    } else {
      push(String(res.biz_key));
    }
  }
  const q = String(query === undefined || query === null ? '' : query).trim();
  if (q) {
    push(q);
    if (/^\d+$/.test(q)) push('original_' + q);
    const m = /^original_(\d+)$/.exec(q);
    if (m) push(m[1]);
  }
  return out;
}

// 查询 → 怪物候选 id（逐怪掉落的 original_monster_id 为数值）
export function monsterIdCandidates(query, resolved) {
  const out = [];
  const push = (v) => {
    const n = Number(v);
    if (Number.isFinite(n) && n > 0 && !out.includes(n)) out.push(n);
  };
  const res = resolved || {};
  if (res.biz_key !== undefined && res.biz_key !== null) push(res.biz_key);
  const q = String(query === undefined || query === null ? '' : query).trim();
  if (/^\d+$/.test(q)) push(q);
  return out;
}

// 逐怪掉落组 → 反查索引（按怪物 id / 按物品 id 两张表）
export function buildDropIndex(groups) {
  const byMonster = {};
  const byItem = {};
  const byItemNum = {};
  for (const g of Array.isArray(groups) ? groups : []) {
    if (!g) continue;
    const mid = String(g.monster_id === undefined || g.monster_id === null ? '' : g.monster_id);
    if (mid) {
      if (!byMonster[mid]) byMonster[mid] = [];
      byMonster[mid].push(g);
    }
    const rows = Array.isArray(g.rows) ? g.rows : [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i] || {};
      const iid = String(row.item_id === undefined || row.item_id === null ? '' : row.item_id);
      const hit = { group: g, row, index: i };
      if (iid) {
        if (!byItem[iid]) byItem[iid] = [];
        byItem[iid].push(hit);
      }
      const num = numericItemId(row.item_id);
      if (num) {
        if (!byItemNum[num]) byItemNum[num] = [];
        byItemNum[num].push(hit);
      }
    }
  }
  return { byMonster, byItem, byItemNum, groups: Array.isArray(groups) ? groups : [] };
}

// 按物品命中逐怪掉落行（同一行只命中一次）
export function matchItemHits(index, candidates) {
  const hits = [];
  const seen = new Set();
  const idx = index || { byItem: {}, byItemNum: {} };
  const push = (h) => {
    const key = String(h.group.id || '') + '#' + String(h.row.drop_index === undefined ? h.index : h.row.drop_index);
    if (seen.has(key)) return;
    seen.add(key);
    hits.push(h);
  };
  for (const c of Array.isArray(candidates) ? candidates : []) {
    const key = String(c || '').trim();
    if (!key) continue;
    for (const h of (idx.byItem[key] || [])) push(h);
    const num = numericItemId(key);
    if (num) for (const h of (idx.byItemNum[num] || [])) push(h);
  }
  return hits;
}

// 按怪物命中逐怪掉落组
export function matchMonsterGroups(index, monsterIds) {
  const out = [];
  const seen = new Set();
  const idx = index || { byMonster: {} };
  for (const id of Array.isArray(monsterIds) ? monsterIds : []) {
    for (const g of (idx.byMonster[String(id)] || [])) {
      if (!g || seen.has(g.id)) continue;
      seen.add(g.id);
      out.push(g);
    }
  }
  return out;
}

// 公共表反查结果按表分组（整池归一：概率 = 权重 / 池内权重合计，不与逐怪路径混算）
export function buildPublicReverse(rows, details) {
  const byTable = new Map();
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r) continue;
    const key = String(r.table_key || '');
    if (!key) continue;
    if (!byTable.has(key)) {
      const detail = (details && details[key]) || null;
      const entries = detail && Array.isArray(detail.entries) ? detail.entries : [];
      const weightTotal = entries.reduce((s, e) => s + (Number(e.weight) || 0), 0);
      byTable.set(key, {
        table_key: key,
        kind: String(r.kind || (detail && detail.kind) || ''),
        name: String(r.name || (detail && detail.name) || key),
        roll_count: Number((detail && detail.roll_count) || 1),
        weight_total: weightTotal,
        entries: [],
      });
    }
    const t = byTable.get(key);
    const detail = (details && details[key]) || null;
    const entries = detail && Array.isArray(detail.entries) ? detail.entries : [];
    const hit = entries.find((e) => String(e.target_key) === String(r.target_key) && Number(e.weight) === Number(r.weight));
    const prob = hit && hit.probability !== undefined && hit.probability !== null
      ? Number(hit.probability)
      : (t.weight_total > 0 ? Number(r.weight) / t.weight_total : 0);
    t.entries.push({
      target_category: r.target_category || 'item',
      target_key: String(r.target_key === undefined || r.target_key === null ? '' : r.target_key),
      weight: r.weight,
      probability: prob,
      prob_text: formatPercent(prob),
      min_qty: r.min_qty,
      max_qty: r.max_qty,
      cond: r.cond || {},
    });
  }
  return [...byTable.values()];
}

// 条件区间文本（与 Prob.vue formatCond 同口径）
export function formatCond(cond) {
  let obj = cond;
  if (typeof cond === 'string') {
    try { obj = JSON.parse(cond); } catch { return cond || '—'; }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return '—';
  const parts = [];
  if (obj.min_level !== undefined || obj.max_level !== undefined) parts.push('Lv ' + (obj.min_level ?? '?') + '–' + (obj.max_level ?? '?'));
  if (Array.isArray(obj.class_filter) && obj.class_filter.length) parts.push('职业: ' + obj.class_filter.join('/'));
  const consumed = new Set(['min_level', 'max_level', 'class_filter']);
  for (const [k, v] of Object.entries(obj)) {
    if (consumed.has(k) || v === undefined || v === null || v === '') continue;
    parts.push(k + ': ' + (typeof v === 'object' ? JSON.stringify(v) : v));
  }
  return parts.length ? parts.join(' · ') : '—';
}

// 每条路径各自的计数（不提供跨路径合计：两条路径的掉率不得混算）
export function pathTotals(result) {
  const r = result || {};
  const original = r.original || {};
  const pub = r.public || {};
  const groups = Array.isArray(original.groups) ? original.groups : [];
  const hits = Array.isArray(original.hits) ? original.hits : [];
  const tables = Array.isArray(pub.tables) ? pub.tables : [];
  return {
    original: {
      groups: groups.length,
      rows: groups.reduce((s, g) => s + (Array.isArray(g.rows) ? g.rows.length : 0), 0),
      hits: hits.length,
    },
    public: {
      tables: tables.length,
      entries: tables.reduce((s, t) => s + (Array.isArray(t.entries) ? t.entries.length : 0), 0),
    },
  };
}
</script>

<script setup>
// DropReversePanel — 只读爆率反查面板：按怪物 ID/名 或 物品 ID/名 跨两条路径反查。
//   路径 A 逐怪掉落：resources/data/original/monsters.json（按 monster_id#drop_set 分组）
//   路径 B 公共表：resources/data/drops/drops.json（只服务未映射原版 ID 的 Demo kind）
// 两条路径显式分组、掉率不混算；缺关联显式标「未找到」，绝不伪造道具名 / 怪物名。
// 只读：不发任何写请求，不改源文件，不改库。
import { computed, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { api } from '../api.js';
import {
  DROP_PATHS, PATH_WARNING, CHANCE_NOTE,
  buildItemIndex, resolveItemLink, describeOriginalRow, describePublicRow,
} from '../lib/dropImpact.js';

const props = defineProps({
  initialQuery: { type: String, default: '' },
  initialMode: { type: String, default: 'item' },
});
const emit = defineEmits(['open-table', 'open-detail']);

const mode = ref(props.initialMode === 'monster' ? 'monster' : 'item');
const query = ref(String(props.initialQuery || ''));
const loading = ref(false);
const loaded = ref(false);
const result = ref(null);

const placeholder = computed(() => (mode.value === 'monster'
  ? '怪物 ID 或名称，如 445 / BOSS天堂之门'
  : '物品 ID 或名称，如 original_990 / 天堂天神之扇'));
const totals = computed(() => pathTotals(result.value));

let dropIndex = null;    // 逐怪掉落反查索引
let itemIndex = null;    // 道具台账索引（名字 / 存在性）
let tableList = [];      // 概率表清单
let demoMonsters = [];   // Demo 层怪物（含 drop_table_id 绑定）
let seq = 0;

const groupCount = computed(() => (dropIndex ? dropIndex.groups.length : 0));
const tableCount = computed(() => tableList.length);

// ── 只读数据装载（一次装载，后续反查复用）──
async function fetchCategory(category, columns) {
  const out = [];
  let page = 1;
  for (;;) {
    const cols = columns ? '&columns=' + columns : '';
    const res = await api('/assets?category=' + category + '&limit=500&page=' + page + cols);
    const items = (res && res.items) || [];
    out.push(...items);
    if (!res || !res.has_more || !items.length || page >= 20) break;
    page += 1;
  }
  return out;
}

function stripGroupSuffix(name) {
  return String(name || '').replace(/\s#\d+\s*$/, '');
}

function toGroups(items) {
  return (items || []).map((a) => {
    const cols = (a && a.cols) || {};
    const rows = Array.isArray(cols.drops) ? cols.drops : [];
    const first = rows[0] || {};
    return {
      id: a.id,
      biz_key: a.biz_key,
      name: a.name || '',
      monster_id: cols.original_monster_id,
      monster_name: first.monster_name || stripGroupSuffix(a.name || ''),
      drop_set: cols.drop_set,
      rows,
    };
  });
}

async function ensureLoaded() {
  if (loaded.value) return;
  const [dropItems, origItems, demoItems, tables, demos] = await Promise.all([
    fetchCategory('original_drop', 'id,biz_key,name,original_monster_id,drops,drop_set'),
    fetchCategory('original_item'),
    fetchCategory('item'),
    api('/prob-tables'),
    fetchCategory('monster', 'id,biz_key,name,drop_table_id'),
  ]);
  dropIndex = buildDropIndex(toGroups(dropItems));
  itemIndex = buildItemIndex(origItems, demoItems);
  tableList = Array.isArray(tables) ? tables : [];
  demoMonsters = (demos || []).map((m) => ({
    id: m.id,
    biz_key: m.biz_key,
    name: m.name || '',
    drop_table_id: (m.cols && m.cols.drop_table_id) || '',
  }));
  loaded.value = true;
}

// ── 反查 ──
async function run() {
  const text = String(query.value || '').trim();
  if (!text) { result.value = null; return; }
  const token = ++seq;
  loading.value = true;
  try {
    await ensureLoaded();
    if (token !== seq) return;
    result.value = mode.value === 'monster' ? await reverseByMonster(text) : await reverseByItem(text);
  } catch (e) {
    ElMessage.error(e.message);
    result.value = null;
  } finally {
    if (token === seq) loading.value = false;
  }
}

function reset() {
  query.value = '';
  result.value = null;
}

async function resolveMonster(text) {
  let name = '';
  let uid = '';
  let bizKey = '';
  let found = false;
  let reason = '';
  if (/^\d+$/.test(text)) {
    bizKey = text;
    const demo = demoMonsters.find((m) => String(m.biz_key) === text);
    if (demo) {
      name = demo.name || '';
      uid = 'dm:' + demo.biz_key;
      found = true;
    } else {
      const g = matchMonsterGroups(dropIndex, [Number(text)])[0];
      if (g) {
        name = g.monster_name || stripGroupSuffix(g.name || '');
        uid = 'rm:' + text;
        found = true;
      }
    }
    if (!found) reason = '未找到怪物 #' + text;
  } else {
    const res = await api('/domain/monsters?q=' + encodeURIComponent(text) + '&limit=20');
    const items = (res && res.items) || [];
    for (const it of items) {
      if (!name) { name = it.title || ''; uid = it.uid || ''; bizKey = String(it.biz_key); }
    }
    found = items.length > 0;
    if (!found) reason = '未找到怪物「' + text + '」';
  }
  const ids = monsterIdCandidates(text, { biz_key: bizKey });
  const groups = matchMonsterGroups(dropIndex, ids);
  if (groups.length) {
    found = true;
    if (!name) name = groups[0].monster_name;
    if (!uid) uid = 'rm:' + groups[0].monster_id;
    if (!bizKey) bizKey = String(groups[0].monster_id);
  }
  return { ids, name, uid, bizKey, found, reason, groups };
}

async function reverseByMonster(text) {
  const resolved = await resolveMonster(text);
  const groups = resolved.groups.map((g) => ({
    ...g,
    rows: g.rows.map((r, i) => describeOriginalRow(r, i, itemIndex)),
  }));
  const tables = await publicTablesForMonster(resolved);
  return {
    mode: 'monster',
    query: text,
    resolved: {
      kind: '怪物',
      id: resolved.bizKey || text,
      name: resolved.name,
      uid: resolved.uid,
      found: resolved.found,
      reason: resolved.reason,
    },
    original: {
      path: DROP_PATHS.original,
      groups,
      hits: [],
      empty_text: groups.length ? '' : (resolved.found ? '该怪物没有逐怪掉落组' : '未找到该怪物的逐怪掉落组'),
    },
    public: {
      path: DROP_PATHS.demo,
      tables,
      empty_text: tables.length ? '' : '该怪物未绑定公共掉落表（公共表只服务未映射原版 ID 的 Demo kind）',
    },
  };
}

async function resolveItem(text) {
  let bizKey = '';
  let name = '';
  let uid = '';
  let sourceCategory = '';
  let found = false;
  let reason = '';
  const demoHit = itemIndex && itemIndex.item ? itemIndex.item[text] : null;
  if (demoHit) {
    bizKey = String(demoHit.biz_key);
    name = demoHit.name || '';
    uid = 'di:' + demoHit.biz_key;
    sourceCategory = 'item';
    found = true;
  } else {
    const num = numericItemId(text);
    const origHit = num && itemIndex && itemIndex.original ? itemIndex.original[num] : null;
    if (origHit) {
      bizKey = String(origHit.biz_key);
      name = origHit.name || '';
      uid = 'ri:' + origHit.biz_key;
      sourceCategory = 'original_item';
      found = true;
    } else if (/^\d+$/.test(text) || /^original_\d+$/.test(text)) {
      reason = '未找到原版道具 #' + (num || text);
    } else {
      const res = await api('/domain/items?q=' + encodeURIComponent(text) + '&limit=20');
      const items = (res && res.items) || [];
      const first = items[0];
      if (first) {
        bizKey = String(first.biz_key);
        name = first.title || '';
        uid = first.uid || '';
        sourceCategory = first.source_category || '';
        found = true;
      } else {
        reason = '未找到道具「' + text + '」';
      }
    }
  }
  return { bizKey, name, uid, sourceCategory, found, reason };
}

async function reverseByItem(text) {
  const resolved = await resolveItem(text);
  const candidates = itemIdCandidates(text, { biz_key: resolved.bizKey, source_category: resolved.sourceCategory });
  const rawHits = matchItemHits(dropIndex, candidates);
  const hits = rawHits.map((h) => ({
    group: h.group,
    row: describeOriginalRow(h.row, h.index, itemIndex),
    raw: h.row,
  }));
  const tables = await publicTablesForItem(candidates);
  return {
    mode: 'item',
    query: text,
    resolved: {
      kind: '物品',
      id: resolved.bizKey || text,
      name: resolved.name,
      uid: resolved.uid,
      found: resolved.found,
      reason: resolved.reason,
    },
    original: {
      path: DROP_PATHS.original,
      groups: [],
      hits,
      empty_text: hits.length ? '' : (resolved.found ? '该物品没有逐怪掉落记录' : '未找到该物品的逐怪掉落记录'),
    },
    public: {
      path: DROP_PATHS.demo,
      tables,
      empty_text: tables.length ? '' : '该物品不在公共掉落表中（公共表只服务未映射原版 ID 的 Demo kind）',
    },
  };
}

// 公共表（按怪物）：只认 Demo kind 显式声明的 drop_table_id 绑定，不按名字猜表
async function publicTablesForMonster(resolved) {
  const demo = demoMonsters.find((m) => String(m.biz_key) === String(resolved.bizKey));
  if (!demo) return [];
  const tableKey = String(demo.drop_table_id || '').trim();
  if (!tableKey) return [];
  const detail = await api('/prob-tables/by-key/' + encodeURIComponent(tableKey));
  if (!detail) return [];
  const rows = (detail.entries || []).map((e, i) => describePublicRow(e, i, itemIndex, detail.roll_count));
  return [{
    table_key: detail.table_key,
    kind: detail.kind,
    name: detail.name,
    roll_count: detail.roll_count,
    weight_total: (detail.entries || []).reduce((s, e) => s + (Number(e.weight) || 0), 0),
    entries: rows.map((r) => ({
      target_category: r.target_category,
      target_key: r.target_key,
      weight: r.weight,
      probability: r.prob,
      prob_text: r.prob_text,
      min_qty: r.min_qty,
      max_qty: r.max_qty,
      cond: r.cond,
      link: r.link,
    })),
  }];
}

// 公共表（按物品 / 卡牌）：by-target 命中 + 取表详情算整池权重与概率
async function publicTablesForItem(candidates) {
  const keys = [];
  for (const c of candidates) {
    const k = String(c || '').trim();
    if (k && !keys.includes(k)) keys.push(k);
  }
  if (!keys.length) return [];
  const rows = [];
  for (const category of ['item', 'card']) {
    for (const key of keys) {
      const res = await api('/prob-tables/by-target?category=' + category + '&key=' + encodeURIComponent(key));
      for (const row of (res || [])) {
        rows.push({ ...row, target_category: category, target_key: key });
      }
    }
  }
  if (!rows.length) return [];
  const details = {};
  for (const tk of [...new Set(rows.map((r) => r.table_key))]) {
    const d = await api('/prob-tables/by-key/' + encodeURIComponent(tk));
    if (d) details[tk] = d;
  }
  return buildPublicReverse(rows, details).map((t) => ({
    ...t,
    entries: t.entries.map((e) => ({
      ...e,
      link: resolveItemLink({ item_id: e.target_key, target_category: e.target_category }, itemIndex),
    })),
  }));
}

// ── 跳转 ──
function openTable(t) {
  emit('open-table', t.table_key);
}
function openMonster(g) {
  emit('open-detail', { kind: 'monster', uid: 'rm:' + g.monster_id, id: g.monster_id, name: g.monster_name });
}
function openItem(link) {
  if (!link || !link.exists) return;
  const uid = link.category === 'original_item' ? 'ri:' + link.biz_key : 'di:' + link.biz_key;
  emit('open-detail', { kind: 'item', uid, id: link.biz_key, name: link.name });
}
function openResolved() {
  const r = result.value;
  if (!r || !r.resolved.uid) return;
  emit('open-detail', { kind: r.resolved.kind === '怪物' ? 'monster' : 'item', uid: r.resolved.uid, id: r.resolved.id, name: r.resolved.name });
}

// 供页面（概率表行「反查」按钮）直接预填并反查
function setQuery(text, m) {
  if (m) mode.value = m === 'monster' ? 'monster' : 'item';
  query.value = String(text || '').trim();
  return run();
}

defineExpose({ run, reset, setQuery });

watch(() => props.initialQuery, (v) => {
  const text = String(v || '').trim();
  if (!text || text === String(query.value || '').trim()) return;
  query.value = text;
  run();
});
watch(() => props.initialMode, (v) => {
  mode.value = v === 'monster' ? 'monster' : 'item';
});
</script>

<style scoped>
.dr { display: flex; flex-direction: column; gap: 8px; }
.dr__bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.dr__hint { color: var(--text-secondary); font-size: 12px; }
.dr__note { margin: -2px 0 4px; }
.dr__warn { margin-top: 4px; }
.dr__target { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 6px 0; }
.dr__path { border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px; }
.dr__path-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 8px; }
.dr__grp { margin-bottom: 12px; }
.dr__grp-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 4px; }
</style>
