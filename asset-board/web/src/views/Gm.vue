<template>
  <div>
    <el-card shadow="never" class="bar">
      <div class="row">
        <el-tag :type="connected ? 'success' : 'danger'" size="small">{{ connected ? '已连接' : '未连接' }}</el-tag>
        <span class="sub">{{ hint }}</span>
        <el-button style="margin-left: auto" :loading="busy" @click="loadAll">刷新</el-button>
      </div>
    </el-card>

    <el-card shadow="never" class="mb">
      <template #header>角色状态</template>
      <div v-if="state" class="row">
        <span>角色 <b>{{ state.char_id || '（无角色档）' }}</b></span>
        <span>职业 <b>{{ state.class_id || '—' }}</b></span>
        <span>等级 <b>{{ state.level ?? '—' }}</b></span>
        <span>经验 <b>{{ state.xp ?? '—' }}</b></span>
        <span>金币 <b>{{ state.gold ?? '—' }}</b></span>
        <span>GM 会话 <b>{{ state.session ? '进行中' : '未开启' }}</b></span>
      </div>
      <span v-else class="sub">未取到状态。</span>
    </el-card>

    <!-- 全部 GM 动作入口（按 routes/gm.js ALLOWED_ACTIONS 与游戏仓 gm_bridge.gd 参数定义） -->
    <el-card shadow="never" class="mb">
      <template #header>
        <div class="row">
          <span>GM 动作（{{ actions.length }} 个）</span>
          <span class="sub">参数按游戏侧 gm_bridge.gd 定义；后端白名单未改；动作成功后在管理台侧留痕</span>
        </div>
      </template>

      <!-- 常用 14 个动作的快捷按钮：无参数直接下发，有参数跳到对应表单 -->
      <div class="quick-row">
        <el-button v-for="a in commonActions" :key="a.type" size="small" :type="a.readonly ? 'info' : 'primary'" plain :loading="busy" @click="quickRun(a)">{{ a.label }}</el-button>
      </div>

      <el-collapse v-model="openGroups" class="action-groups">
        <el-collapse-item v-for="g in groupedActions" :key="g.name" :name="g.name">
          <template #title>
            <span class="grp-title">{{ g.name }}</span>
            <el-tag size="small" type="info" style="margin-left: 8px">{{ g.actions.length }} 个</el-tag>
          </template>
          <div class="action-grid">
            <el-card v-for="a in g.actions" :key="a.type" shadow="never" class="action-card">
              <template #header>
                <div class="row">
                  <b>{{ a.label }}</b>
                  <code class="type">{{ a.type }}</code>
                  <el-tag v-if="a.readonly" size="small" type="info">只读</el-tag>
                </div>
              </template>
              <el-form v-if="a.args.length" inline size="small" class="arg-form" @submit.prevent>
                <el-form-item v-for="arg in a.args" :key="arg.name" :label="arg.label || arg.name" :required="arg.required">
                  <el-switch v-if="arg.kind === 'bool'" v-model="vals[a.type + '.' + arg.name]" />
                  <el-input-number
                    v-else-if="arg.kind === 'int'"
                    v-model="vals[a.type + '.' + arg.name]"
                    :controls="false"
                    style="width: 120px"
                    placeholder="整数"
                  />
                  <el-input
                    v-else
                    v-model="vals[a.type + '.' + arg.name]"
                    style="width: 170px"
                    :placeholder="arg.placeholder || arg.name"
                  />
                </el-form-item>
              </el-form>
              <div v-else class="sub">无参数</div>
              <el-button size="small" :type="a.readonly ? 'info' : 'primary'" :loading="busy" @click="runAction(a)">{{ a.label }}</el-button>
            </el-card>
          </div>
        </el-collapse-item>
      </el-collapse>
    </el-card>

    <el-card v-if="lastResult" shadow="never" class="mb">
      <template #header>最近一次动作结果 <code class="type">{{ lastResult.type }}</code></template>
      <pre class="result">{{ lastResult.text }}</pre>
    </el-card>

    <el-card shadow="never">
      <template #header>操作历史（桥接侧）</template>
      <el-table :data="history" size="small" max-height="320">
        <el-table-column label="时间" width="170">
          <template #default="{ row }">{{ row.time }}</template>
        </el-table-column>
        <el-table-column prop="type" label="动作" width="160" />
        <el-table-column label="参数" min-width="220">
          <template #default="{ row }">{{ short(row.args) }}</template>
        </el-table-column>
        <el-table-column label="结果" width="80">
          <template #default="{ row }">
            <el-tag size="small" :type="row.ok ? 'success' : 'danger'">{{ row.ok ? 'ok' : 'fail' }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="reason" label="原因" width="170" />
      </el-table>
    </el-card>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { api } from '../api.js';

const busy = ref(false);
const connected = ref(false);
const hint = ref('');
const state = ref(null);
const history = ref([]);
const lastResult = ref(null);
const vals = reactive({});
const openGroups = ref(['常用动作']);

// 每个动作：type 与 server/src/routes/gm.js ALLOWED_ACTIONS、游戏仓 scripts/dev/gm_bridge.gd 对齐
// args: [{ name, kind: 'int'|'string'|'bool', required, label, default }]
const ACTIONS = [
  // ── 常用 14 个（AB-028 要求补齐的入口）──
  { type: 'set_level', label: '设置等级', group: '常用动作', args: [{ name: 'level', kind: 'int', required: true, label: '等级', default: 10 }] },
  { type: 'set_xp_current', label: '设置当前经验', group: '常用动作', args: [{ name: 'value', kind: 'int', required: true, label: '当前经验', default: 0 }] },
  { type: 'set_xp_total', label: '设置经验上限', group: '常用动作', args: [{ name: 'total', kind: 'int', required: true, label: '经验上限', default: 1000 }] },
  { type: 'set_gold', label: '设置金币', group: '常用动作', args: [{ name: 'value', kind: 'int', required: true, label: '金币', default: 1000 }] },
  { type: 'add_gold', label: '增减金币', group: '常用动作', args: [{ name: 'amount', kind: 'int', required: true, label: '增减量', default: 100 }] },
  { type: 'set_capacity', label: '设置背包容量', group: '常用动作', args: [{ name: 'n', kind: 'int', required: true, label: '容量', default: 40 }] },
  { type: 'give_item', label: '给物品', group: '常用动作', args: [
    { name: 'item_id', kind: 'string', required: true, label: '物品 ID', placeholder: '如 iron_sword' },
    { name: 'qty', kind: 'int', required: false, label: '数量', default: 1 },
    { name: 'equip', kind: 'bool', required: false, label: '自动装备', default: false },
  ] },
  { type: 'equip_item', label: '装备物品', group: '常用动作', args: [{ name: 'item_id', kind: 'string', required: true, label: '物品 ID', placeholder: '如 iron_sword' }] },
  { type: 'teleport', label: '传送', group: '常用动作', args: [
    { name: 'map_id', kind: 'string', required: true, label: '地图 ID', placeholder: '如 town' },
    { name: 'ignore_level', kind: 'bool', required: false, label: '忽略等级', default: false },
  ] },
  { type: 'spawn_monsters', label: '刷怪', group: '常用动作', args: [
    { name: 'kind', kind: 'string', required: true, label: '怪种 kind', placeholder: '如 hen' },
    { name: 'count', kind: 'int', required: true, label: '数量', default: 1 },
    { name: 'level', kind: 'int', required: true, label: '等级', default: 1 },
    { name: 'is_boss', kind: 'bool', required: false, label: 'BOSS', default: false },
  ] },
  { type: 'clear_enemies', label: '清怪', group: '常用动作', args: [] },
  { type: 'unstuck', label: '脱困', group: '常用动作', args: [] },
  { type: 'undo', label: '撤销一步', group: '常用动作', args: [] },
  { type: 'rollback', label: '回滚整段', group: '常用动作', args: [] },

  // ── 时间 / 技能 / 任务 / 成就 ──
  { type: 'set_game_day', label: '设置游戏天数', group: '时间与成长', args: [{ name: 'value', kind: 'int', required: true, label: '天数', default: 1 }] },
  { type: 'set_game_time', label: '设置游戏时间', group: '时间与成长', args: [{ name: 'minutes', kind: 'int', required: true, label: '分钟', default: 0 }] },
  { type: 'learn_skill', label: '学习技能', group: '时间与成长', args: [{ name: 'skill_name', kind: 'string', required: true, label: '技能名', placeholder: '如 火球术' }] },
  { type: 'upgrade_skill', label: '升级技能', group: '时间与成长', args: [{ name: 'skill_name', kind: 'string', required: true, label: '技能名', placeholder: '如 火球术' }] },
  { type: 'quest_accept', label: '接受任务', group: '时间与成长', args: [{ name: 'quest_id', kind: 'string', required: true, label: '任务 ID' }] },
  { type: 'quest_turn_in', label: '交付任务', group: '时间与成长', args: [{ name: 'quest_id', kind: 'string', required: true, label: '任务 ID' }] },
  { type: 'achievement_claim', label: '领取成就', group: '时间与成长', args: [{ name: 'achievement_id', kind: 'string', required: true, label: '成就 ID' }] },

  // ── 只读查询 ──
  { type: 'list_items', label: '读取物品表', group: '只读查询', readonly: true, args: [] },
  { type: 'list_maps', label: '读取地图表', group: '只读查询', readonly: true, args: [] },
  { type: 'list_monsters', label: '读取怪物表', group: '只读查询', readonly: true, args: [] },
  { type: 'list_npcs', label: '读取 NPC 表', group: '只读查询', readonly: true, args: [] },
  { type: 'list_skills', label: '读取技能表', group: '只读查询', readonly: true, args: [] },
  { type: 'list_quests', label: '读取任务表', group: '只读查询', readonly: true, args: [] },
  { type: 'list_achievements', label: '读取成就表', group: '只读查询', readonly: true, args: [] },
  { type: 'list_spawn_regions', label: '读取刷怪区', group: '只读查询', readonly: true, args: [] },
];

const actions = ACTIONS;
const commonActions = computed(() => ACTIONS.filter((a) => a.group === '常用动作'));
const groupedActions = computed(() => {
  const order = ['常用动作', '时间与成长', '只读查询'];
  const map = new Map();
  for (const a of ACTIONS) {
    if (!map.has(a.group)) map.set(a.group, { name: a.group, actions: [] });
    map.get(a.group).actions.push(a);
  }
  return [...map.values()].sort((x, y) => order.indexOf(x.name) - order.indexOf(y.name));
});

// 初始化默认值
for (const a of ACTIONS) {
  for (const arg of a.args) {
    const key = `${a.type}.${arg.name}`;
    if (arg.kind === 'bool') vals[key] = !!arg.default;
    else if (arg.kind === 'int') vals[key] = arg.default !== undefined ? arg.default : undefined;
    else vals[key] = arg.default !== undefined ? String(arg.default) : '';
  }
}

const short = (v) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s && s.length > 80 ? s.slice(0, 80) + '…' : s || '';
};

function buildArgs(a) {
  const args = {};
  for (const arg of a.args) {
    const v = vals[`${a.type}.${arg.name}`];
    const empty = v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
    if (arg.required && empty) {
      ElMessage.warning(`请填写「${arg.label || arg.name}」`);
      return null;
    }
    if (empty) {
      if (arg.kind === 'bool') args[arg.name] = false;
      continue;
    }
    if (arg.kind === 'int') args[arg.name] = Number(v);
    else if (arg.kind === 'bool') args[arg.name] = !!v;
    else args[arg.name] = String(v).trim();
  }
  return args;
}

async function loadHealth() {
  try {
    const d = await api('/gm/health');
    connected.value = !!d.connected;
    hint.value = d.connected ? ('桥接 ' + (d.upstream && d.upstream.port ? d.upstream.port : '')) : (d.message || '游戏桥接未连接');
  } catch (e) {
    connected.value = false;
    hint.value = e.message;
  }
}
async function loadState() {
  try {
    const d = await api('/gm/state');
    state.value = d.ok ? d.state : null;
    if (!d.ok) hint.value = d.message || d.error || '未取到状态';
  } catch (e) {
    state.value = null;
    hint.value = e.message;
  }
}
async function loadHistory() {
  try {
    const d = await api('/gm/history');
    history.value = Array.isArray(d.items) ? d.items : [];
  } catch (e) {
    history.value = [];
  }
}
async function loadAll() {
  busy.value = true;
  try {
    await loadHealth();
    await loadState();
    await loadHistory();
  } finally { busy.value = false; }
}

async function runAction(a) {
  const args = buildArgs(a);
  if (!args) return;
  busy.value = true;
  try {
    const d = await api('/gm/action', { method: 'POST', body: { type: a.type, args } });
    if (d.ok) {
      ElMessage.success(`${a.label}（${a.type}）执行成功`);
      lastResult.value = { type: a.type, text: JSON.stringify(d.result ?? d, null, 2) };
    } else {
      ElMessage.error((d.error || 'action_failed') + '：' + (d.message || ''));
      lastResult.value = { type: a.type, text: JSON.stringify(d, null, 2) };
    }
    await loadAll();
  } catch (e) {
    ElMessage.error(e.message);
    lastResult.value = { type: a.type, text: String(e.message || e) };
  } finally { busy.value = false; }
}

function quickRun(a) {
  if (a.args && a.args.length) {
    // 有参数：展开对应分组并滚动到表单，避免误用上次参数直接下发
    const group = groupedActions.value.find((g) => g.actions.some((x) => x.type === a.type));
    if (group && !openGroups.value.includes(group.name)) openGroups.value = [...openGroups.value, group.name];
    ElMessage.info(`请在「${group ? group.name : ''}」中填写参数后点击「${a.label}」`);
    return;
  }
  runAction(a);
}

onMounted(loadAll);
</script>

<style scoped>
.bar { margin-bottom: 12px; }
.row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.mb { margin-bottom: 12px; }
.sub { color: var(--text-secondary); font-size: 12px; }
.quick-row { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 10px; }
.quick-row .el-button { margin-left: 0; }
.grp-title { font-weight: 600; }
.action-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(330px, 1fr)); gap: 10px; }
.action-card :deep(.el-card__header) { padding: 8px 12px; }
.action-card :deep(.el-card__body) { padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; }
.type { font-family: Consolas, monospace; font-size: 11px; color: var(--text-secondary); }
.arg-form :deep(.el-form-item) { margin-bottom: 6px; margin-right: 10px; }
.arg-form :deep(.el-form-item__label) { font-size: 12px; }
.result { background: #1f2329; color: #d4d4d4; padding: 10px; border-radius: 6px; max-height: 220px; overflow: auto; font-size: 12px; white-space: pre-wrap; margin: 0; }
</style>
