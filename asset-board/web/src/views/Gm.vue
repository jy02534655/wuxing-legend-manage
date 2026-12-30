<template>
  <div>
    <el-card shadow="never" class="bar">
      <div class="row">
        <el-tag :type="connected ? 'success' : 'danger'" size="small">{{ connected ? '已连接' : '未连接' }}</el-tag>
        <span class="sub">{{ hint }}</span>
        <el-button style="margin-left: auto" :loading="busy" title="重新检测游戏桥接连接（只读查询，未连接时仍可点击）" aria-label="刷新 GM 状态" @click="loadAll">刷新</el-button>
      </div>
      <el-alert v-if="!connected" type="warning" :closable="false" show-icon style="margin-top: 10px"
        title="游戏桥接未连接：GM 动作不会下发到游戏进程">
        <div class="sub">排查顺序：① 启动游戏进程并启用本地 GM 桥接；② 配置 LEGEND_GM_TOKEN 与 ASSETBOARD_GM_URL（仅回环地址）；③ 点击「刷新」重试。桥接不可达时动作会返回 503 并给出明确原因，不会被吞成 500。未连接时全部下发类动作按钮禁用并提示前置条件，连接恢复后自动可点；「刷新」与只读查询（/api/gm/health、/api/gm/state、/api/gm/history、/api/gm/schema）保持可用。</div>
      </el-alert>
    </el-card>

    <el-card shadow="never" class="mb">
      <template #header>
        <div class="row">
          <b>角色状态</b>
          <span v-if="state" class="sub">GM 会话：{{ state.session ? '进行中' : '未开启' }}</span>
        </div>
      </template>
      <div v-if="state" class="row">
        <span>角色 <b>{{ state.char_id || '（无角色档）' }}</b></span>
        <span>职业 <b>{{ state.class_id || '—' }}</b></span>
        <span>等级 <b>{{ state.level ?? '—' }}</b></span>
        <span>经验 <b>{{ state.xp ?? '—' }}</b></span>
        <span>金币 <b>{{ state.gold ?? '—' }}</b></span>
        <span>地图 <b>{{ state.map_id || '—' }}</b></span>
      </div>
      <span v-else class="sub">{{ connected ? '未取到状态。' : '桥接未连接，角色状态不可用。' }}</span>
    </el-card>

    <!-- 15 个已批准核心动作按用途分组；其余已批准动作按时间与成长 / 只读查询分组 -->
    <el-card shadow="never" class="mb">
      <template #header>
        <div class="row">
          <span>GM 动作（共 {{ actions.length }} 个，其中已批准核心动作 15 个）</span>
          <span class="sub">按 routes/gm.js 白名单与游戏侧 gm_bridge.gd 参数定义；后端白名单与令牌未改；动作成功后在管理台 change_log 留痕；标记「只读」的动作仍需下发到游戏桥接查询，未连接时同样禁用，管理台 /api/gm/history 与 /api/gm/schema 只读查询不受影响</span>
        </div>
      </template>

      <div v-if="!connected" class="prereq sub">{{ DISCONNECTED_ACTION_TIP }}</div>
      <div class="quick-row">
        <el-button v-for="a in coreActions" :key="a.type" size="small" :type="a.readonly ? 'info' : 'primary'" plain :loading="busy" :disabled="dispatchDisabled(busy, connected)" :title="dispatchTooltip(connected)" @click="quickRun(a)">{{ a.label }}</el-button>
      </div>

      <el-collapse v-model="openGroups" class="action-groups">
        <el-collapse-item v-for="g in groupedActions" :key="g.name" :name="g.name">
          <template #title>
            <span class="grp-title">{{ g.name }}</span>
            <el-tag size="small" type="info" style="margin-left: 8px">{{ g.actions.length }} 个</el-tag>
            <span v-if="g.hint" class="sub" style="margin-left: 8px">{{ g.hint }}</span>
          </template>
          <div class="action-grid">
            <el-card v-for="a in g.actions" :key="a.type" :id="`action-${a.type}`" shadow="never" class="action-card">
              <template #header>
                <div class="row">
                  <b>{{ a.label }}</b>
                  <code class="type">{{ a.type }}</code>
                  <el-tag v-if="a.readonly" size="small" type="info">只读</el-tag>
                </div>
              </template>
              <div class="action-desc sub">{{ a.desc }}</div>
              <el-form v-if="a.args.length" inline size="small" class="arg-form" @submit.prevent>
                <el-form-item v-for="arg in a.args" :key="arg.name" :label="arg.label || arg.name" :required="arg.required">
                  <el-switch v-if="arg.kind === 'bool'" v-model="vals[a.type + '.' + arg.name]" />
                  <el-input-number
                    v-else-if="arg.kind === 'int'"
                    v-model="vals[a.type + '.' + arg.name]"
                    :controls="false"
                    :precision="0"
                    style="width: 120px"
                    placeholder="整数"
                  />
                  <el-input
                    v-else
                    v-model="vals[a.type + '.' + arg.name]"
                    style="width: 170px"
                    :placeholder="`如 ${arg.example}`"
                  />
                  <div v-if="arg.example !== undefined" class="arg-example">示例：{{ arg.example }}{{ arg.required ? '（必填）' : '（可选）' }}</div>
                </el-form-item>
              </el-form>
              <div v-else class="sub">无参数</div>
              <el-button size="small" :type="a.readonly ? 'info' : 'primary'" :loading="busy" :disabled="dispatchDisabled(busy, connected)" :title="dispatchTooltip(connected)" @click="runAction(a)">{{ a.label }}</el-button>
            </el-card>
          </div>
        </el-collapse-item>
      </el-collapse>
    </el-card>

    <el-card v-if="lastResult" shadow="never" class="mb">
      <template #header>
        <div class="row">
          <span>最近一次动作结果 <code class="type">{{ lastResult.type }}</code></span>
          <el-tag size="small" :type="lastResult.ok ? 'success' : 'danger'">{{ lastResult.ok ? 'ok' : 'fail' }}</el-tag>
          <span class="sub">参数：{{ lastResult.argsText }}</span>
        </div>
      </template>
      <pre class="result">{{ lastResult.text }}</pre>
    </el-card>

    <el-card shadow="never" class="mb">
      <template #header>
        <div class="row">
          <b>本次会话动作历史</b>
          <el-tag size="small" type="info">{{ localHistory.length }} 条</el-tag>
          <el-button v-if="localHistory.length" size="small" link style="margin-left: auto" @click="clearLocalHistory">清空</el-button>
        </div>
      </template>
      <el-table :data="localHistory" size="small" max-height="260" empty-text="本次会话尚未下发动作">
        <el-table-column prop="time" label="时间" width="170" />
        <el-table-column prop="label" label="动作" width="140" />
        <el-table-column prop="type" label="type" width="150" />
        <el-table-column label="参数" min-width="180" show-overflow-tooltip>
          <template #default="{ row }">{{ short(row.args) }}</template>
        </el-table-column>
        <el-table-column label="结果" width="80">
          <template #default="{ row }">
            <el-tag size="small" :type="row.ok ? 'success' : 'danger'">{{ row.ok ? 'ok' : 'fail' }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="摘要" min-width="200" show-overflow-tooltip>
          <template #default="{ row }">{{ row.summary }}</template>
        </el-table-column>
        <el-table-column label="" width="80">
          <template #default="{ row }">
            <el-button link type="primary" size="small" @click="showLocalResult(row)">查看</el-button>
          </template>
        </el-table-column>
      </el-table>
    </el-card>

    <el-card shadow="never">
      <template #header>
        <div class="row">
          <b>操作历史（桥接侧）</b>
          <el-tag size="small" type="info">{{ history.length }} 条</el-tag>
          <span class="sub">来自 /api/gm/history；桥接未连接时为空</span>
        </div>
      </template>
      <el-table :data="history" size="small" max-height="320" empty-text="暂无桥接侧历史">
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
import { computed, nextTick, onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { api } from '../api.js';
import { ariaLiveAnnounce } from '../lib/a11yFocus.js';

// <pure-helpers>
const CORE_ACTION_GROUPS = {
  role: '角色',
  gear: '道具装备',
  spawn: '刷怪',
  undo: '撤销回滚',
  growth: '时间与成长',
  readonly: '只读查询',
};
const CORE_GROUP_ORDER = ['角色', '道具装备', '刷怪', '撤销回滚', '时间与成长', '只读查询'];
const CORE_ACTION_TYPES = [
  'set_level', 'set_xp_current', 'set_xp_total', 'set_gold', 'add_gold', 'set_capacity',
  'teleport', 'unstuck', 'give_item', 'equip_item', 'list_items',
  'spawn_monsters', 'clear_enemies', 'undo', 'rollback',
];

// 前端参数校验：必填 + int 整数 / string 非空 / bool 布尔；不使用 Number('') 静默变 0
function validateActionArgs(action, values = {}) {
  const args = {};
  const errors = [];
  const list = (action && Array.isArray(action.args)) ? action.args : [];
  for (const arg of list) {
    const key = `${action.type}.${arg.name}`;
    const v = values ? values[key] : undefined;
    const empty = v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
    if (empty) {
      if (arg.required) errors.push({ field: arg.name, message: `「${arg.label || arg.name}」必填` });
      else if (arg.kind === 'bool') args[arg.name] = false;
      continue;
    }
    if (arg.kind === 'int') {
      const raw = typeof v === 'number' ? v : String(v).trim();
      const n = Number(raw);
      if (!Number.isFinite(n) || !Number.isInteger(n)) {
        errors.push({ field: arg.name, message: `「${arg.label || arg.name}」必须是整数` });
        continue;
      }
      args[arg.name] = n;
    } else if (arg.kind === 'bool') {
      args[arg.name] = v === true || v === 'true' || v === 1 || v === '1';
    } else {
      const s = String(v).trim();
      if (!s) {
        if (arg.required) errors.push({ field: arg.name, message: `「${arg.label || arg.name}」必填` });
        continue;
      }
      args[arg.name] = s;
    }
  }
  return { ok: errors.length === 0, errors, args };
}

function groupActions(actions) {
  const map = new Map();
  for (const g of CORE_GROUP_ORDER) map.set(g, { name: g, actions: [], hint: '' });
  map.get('角色').hint = '数值 / 位置 / 容量';
  map.get('道具装备').hint = '给物 / 装备 / 只读查询物品表';
  map.get('刷怪').hint = '刷怪 / 清怪';
  map.get('撤销回滚').hint = '撤销一步 / 回滚整段';
  for (const a of actions || []) {
    const g = map.get(a.group) || null;
    if (!g) {
      if (!map.has(a.group)) map.set(a.group, { name: a.group, actions: [], hint: '' });
      map.get(a.group).actions.push(a);
    } else {
      g.actions.push(a);
    }
  }
  return CORE_GROUP_ORDER.map((n) => map.get(n)).filter((g) => g && g.actions.length);
}

function summarizeResult(d) {
  if (!d || typeof d !== 'object') return String(d ?? '');
  if (d.ok === true) {
    const r = d.result !== undefined ? d.result : d;
    const s = typeof r === 'string' ? r : JSON.stringify(r);
    return s && s.length > 120 ? s.slice(0, 120) + '…' : String(s);
  }
  return `${d.error || 'action_failed'}${d.message ? '：' + d.message : ''}`;
}

function formatArgsShort(v) {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s && s.length > 80 ? s.slice(0, 80) + '…' : s || '';
}

// AB-043 未连接禁用态：所有下发到游戏桥接的动作按钮统一走这组纯函数；
// 「刷新」与管理侧只读查询（/api/gm/health|state|history|schema）不走 dispatchDisabled，保持可用。
const DISCONNECTED_ACTION_TIP = '前置条件：游戏桥接未连接。请启动游戏并启用本地 GM 桥接、配置 LEGEND_GM_TOKEN 与 ASSETBOARD_GM_URL（仅回环地址），再点击「刷新」重新检测后执行下发动作';
function dispatchDisabled(busy, connected) {
  return Boolean(busy || !connected);
}
function dispatchTooltip(connected) {
  return connected ? '' : DISCONNECTED_ACTION_TIP;
}
// </pure-helpers>

const busy = ref(false);
const connected = ref(false);
const hint = ref('');
const state = ref(null);
const history = ref([]);
const lastResult = ref(null);
const localHistory = ref([]);
const vals = reactive({});
const openGroups = ref(['角色', '道具装备', '刷怪', '撤销回滚']);

// 每个动作：type 与 server/src/routes/gm.js ALLOWED_ACTIONS、游戏仓 scripts/dev/gm_bridge.gd 对齐
// args: [{ name, kind: 'int'|'string'|'bool', required, label, default, example }]
const ACTIONS = [
  // ── 15 个已批准核心动作：角色 ──
  { type: 'set_level', label: '设置等级', group: '角色', desc: '直接设定角色等级', args: [{ name: 'level', kind: 'int', required: true, label: '等级', default: 10, example: '10（1–200）' }] },
  { type: 'set_xp_current', label: '设置当前经验', group: '角色', desc: '设定当前等级内的经验值', args: [{ name: 'value', kind: 'int', required: true, label: '当前经验', default: 0, example: '0' }] },
  { type: 'set_xp_total', label: '设置经验上限', group: '角色', desc: '按累计经验重算等级与当前经验', args: [{ name: 'total', kind: 'int', required: true, label: '经验上限', default: 1000, example: '1000' }] },
  { type: 'set_gold', label: '设置金币', group: '角色', desc: '直接设定金币数量', args: [{ name: 'value', kind: 'int', required: true, label: '金币', default: 1000, example: '1000' }] },
  { type: 'add_gold', label: '增减金币', group: '角色', desc: '正数增加、负数减少金币', args: [{ name: 'amount', kind: 'int', required: true, label: '增减量', default: 100, example: '100 或 -50' }] },
  { type: 'set_capacity', label: '设置背包容量', group: '角色', desc: '设定背包格子上限', args: [{ name: 'n', kind: 'int', required: true, label: '容量', default: 40, example: '40' }] },
  { type: 'teleport', label: '传送', group: '角色', desc: '传送到指定地图', args: [
    { name: 'map_id', kind: 'string', required: true, label: '地图 ID', example: 'town' },
    { name: 'ignore_level', kind: 'bool', required: false, label: '忽略等级', default: false, example: 'false' },
  ] },
  { type: 'unstuck', label: '脱困', group: '角色', desc: '卡地图 / 卡坐标时强制脱困', args: [] },

  // ── 15 个已批准核心动作：道具装备 ──
  { type: 'give_item', label: '给物品', group: '道具装备', desc: '向背包发放物品，可自动装备', args: [
    { name: 'item_id', kind: 'string', required: true, label: '物品 ID', example: 'iron_sword' },
    { name: 'qty', kind: 'int', required: false, label: '数量', default: 1, example: '1' },
    { name: 'equip', kind: 'bool', required: false, label: '自动装备', default: false, example: 'false' },
  ] },
  { type: 'equip_item', label: '装备物品', group: '道具装备', desc: '把背包内指定物品装备到角色', args: [{ name: 'item_id', kind: 'string', required: true, label: '物品 ID', example: 'iron_sword' }] },
  { type: 'list_items', label: '读取物品表（只读）', group: '道具装备', readonly: true, desc: '只读查询游戏内物品定义', args: [] },

  // ── 15 个已批准核心动作：刷怪 ──
  { type: 'spawn_monsters', label: '刷怪', group: '刷怪', desc: '在角色附近生成指定怪种', args: [
    { name: 'kind', kind: 'string', required: true, label: '怪种 kind', example: 'hen' },
    { name: 'count', kind: 'int', required: true, label: '数量', default: 1, example: '1' },
    { name: 'level', kind: 'int', required: true, label: '等级', default: 1, example: '1' },
    { name: 'is_boss', kind: 'bool', required: false, label: 'BOSS', default: false, example: 'false' },
  ] },
  { type: 'clear_enemies', label: '清怪', group: '刷怪', desc: '清除当前视野内的敌对怪物', args: [] },

  // ── 15 个已批准核心动作：撤销回滚 ──
  { type: 'undo', label: '撤销一步', group: '撤销回滚', desc: '撤销上一步 GM 改动', args: [] },
  { type: 'rollback', label: '回滚整段', group: '撤销回滚', desc: '回滚本段 GM 会话的全部改动', args: [] },

  // ── 时间与成长（既有已批准动作，保留入口）──
  { type: 'set_game_day', label: '设置游戏天数', group: '时间与成长', desc: '设定世界天数', args: [{ name: 'value', kind: 'int', required: true, label: '天数', default: 1, example: '1' }] },
  { type: 'set_game_time', label: '设置游戏时间', group: '时间与成长', desc: '设定当天分钟数', args: [{ name: 'minutes', kind: 'int', required: true, label: '分钟', default: 0, example: '0' }] },
  { type: 'learn_skill', label: '学习技能', group: '时间与成长', desc: '让角色学习技能', args: [{ name: 'skill_name', kind: 'string', required: true, label: '技能名', example: '火球术' }] },
  { type: 'upgrade_skill', label: '升级技能', group: '时间与成长', desc: '升级已学技能', args: [{ name: 'skill_name', kind: 'string', required: true, label: '技能名', example: '火球术' }] },
  { type: 'quest_accept', label: '接受任务', group: '时间与成长', desc: '接受指定任务', args: [{ name: 'quest_id', kind: 'string', required: true, label: '任务 ID', example: 'q_main_01_01' }] },
  { type: 'quest_turn_in', label: '交付任务', group: '时间与成长', desc: '交付指定任务', args: [{ name: 'quest_id', kind: 'string', required: true, label: '任务 ID', example: 'q_main_01_01' }] },
  { type: 'achievement_claim', label: '领取成就', group: '时间与成长', desc: '领取指定成就奖励', args: [{ name: 'achievement_id', kind: 'string', required: true, label: '成就 ID', example: 'ach_001' }] },

  // ── 其余只读查询（既有已批准动作，保留入口）──
  { type: 'list_maps', label: '读取地图表', group: '只读查询', readonly: true, desc: '只读查询地图定义', args: [] },
  { type: 'list_monsters', label: '读取怪物表', group: '只读查询', readonly: true, desc: '只读查询怪物定义', args: [] },
  { type: 'list_npcs', label: '读取 NPC 表', group: '只读查询', readonly: true, desc: '只读查询 NPC 定义', args: [] },
  { type: 'list_skills', label: '读取技能表', group: '只读查询', readonly: true, desc: '只读查询技能定义', args: [] },
  { type: 'list_quests', label: '读取任务表', group: '只读查询', readonly: true, desc: '只读查询任务定义', args: [] },
  { type: 'list_achievements', label: '读取成就表', group: '只读查询', readonly: true, desc: '只读查询成就定义', args: [] },
  { type: 'list_spawn_regions', label: '读取刷怪区', group: '只读查询', readonly: true, desc: '只读查询地图刷怪区', args: [] },
];

const actions = ACTIONS;
const coreActions = computed(() => ACTIONS.filter((a) => CORE_ACTION_TYPES.includes(a.type)));
const groupedActions = computed(() => groupActions(ACTIONS));

// 初始化默认值
for (const a of ACTIONS) {
  for (const arg of a.args) {
    const key = `${a.type}.${arg.name}`;
    if (arg.kind === 'bool') vals[key] = !!arg.default;
    else if (arg.kind === 'int') vals[key] = arg.default !== undefined ? arg.default : undefined;
    else vals[key] = arg.default !== undefined ? String(arg.default) : '';
  }
}

const short = (v) => formatArgsShort(v);
const LOCAL_KEY = 'assetboard_gm_history_v1';

function loadLocalHistory() {
  try {
    const raw = globalThis.localStorage ? globalThis.localStorage.getItem(LOCAL_KEY) : '';
    const arr = raw ? JSON.parse(raw) : [];
    if (Array.isArray(arr)) localHistory.value = arr.slice(0, 50);
  } catch { /* 忽略本地存储异常 */ }
}
function saveLocalHistory() {
  try {
    if (globalThis.localStorage) globalThis.localStorage.setItem(LOCAL_KEY, JSON.stringify(localHistory.value.slice(0, 50)));
  } catch { /* noop */ }
}
function clearLocalHistory() {
  localHistory.value = [];
  saveLocalHistory();
}
function showLocalResult(row) {
  lastResult.value = { type: row.type, ok: row.ok, argsText: short(row.args), text: row.text || row.summary || '' };
}
function pushLocalHistory(entry) {
  localHistory.value = [entry, ...localHistory.value].slice(0, 50);
  saveLocalHistory();
}

function buildArgs(a) {
  return validateActionArgs(a, vals);
}

async function loadHealth() {
  try {
    const d = await api('/gm/health');
    connected.value = !!d.connected;
    hint.value = d.connected
      ? ('桥接已连接' + (d.upstream && d.upstream.port ? ' · 端口 ' + d.upstream.port : '') + (d.token_configured ? ' · 令牌已配置' : ''))
      : (d.message || '游戏桥接未连接');
    ariaLiveAnnounce(d.connected ? '游戏桥接已连接' : '游戏桥接未连接：GM 动作不会下发');
  } catch (e) {
    connected.value = false;
    hint.value = e.message || '游戏桥接未连接';
  }
}
async function loadState() {
  try {
    const d = await api('/gm/state');
    state.value = d.ok ? d.state : null;
    if (!d.ok) hint.value = d.message || d.error || hint.value;
  } catch (e) {
    state.value = null;
    if (e.status !== 503) hint.value = e.message;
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
  if (!connected.value) {
    ElMessage.warning('游戏桥接未连接，动作未下发；请先按顶部三步排查并点击「刷新」重新检测');
    return;
  }
  const checked = buildArgs(a);
  if (!checked.ok) {
    ElMessage.warning(checked.errors[0].message);
    return;
  }
  const args = checked.args;
  busy.value = true;
  let ok = false;
  let text = '';
  let summary = '';
  try {
    const d = await api('/gm/action', { method: 'POST', body: { type: a.type, args } });
    if (d.ok) {
      ok = true;
      summary = summarizeResult(d);
      text = JSON.stringify(d.result ?? d, null, 2);
      ElMessage.success(`${a.label}（${a.type}）执行成功`);
      ariaLiveAnnounce(`${a.label}（${a.type}）执行成功`);
      lastResult.value = { type: a.type, ok: true, argsText: short(args), text };
    } else {
      summary = summarizeResult(d);
      text = JSON.stringify(d, null, 2);
      ElMessage.error((d.error || 'action_failed') + '：' + (d.message || ''));
      ariaLiveAnnounce(`${a.label}（${a.type}）执行失败：${d.error || 'action_failed'}`);
      lastResult.value = { type: a.type, ok: false, argsText: short(args), text };
    }
  } catch (e) {
    summary = (e && e.message) || String(e);
    text = String(summary);
    ElMessage.error(summary);
    ariaLiveAnnounce(`${a.label}（${a.type}）执行异常：${summary}`);
    lastResult.value = { type: a.type, ok: false, argsText: short(args), text };
  } finally {
    pushLocalHistory({
      time: new Date().toLocaleString(),
      type: a.type,
      label: a.label,
      args,
      ok,
      summary,
      text,
    });
    busy.value = false;
    await loadAll();
  }
}

async function quickRun(a) {
  if (!connected.value) {
    ElMessage.warning('游戏桥接未连接，动作未下发；请先按顶部三步排查并点击「刷新」重新检测');
    return;
  }
  if (a.args && a.args.length) {
    const group = groupedActions.value.find((g) => g.actions.some((x) => x.type === a.type));
    if (group && !openGroups.value.includes(group.name)) openGroups.value = [...openGroups.value, group.name];
    await nextTick();
    const el = document.getElementById(`action-${a.type}`);
    if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    ElMessage.info(`请在「${group ? group.name : ''}」中填写参数后点击「${a.label}」`);
    return;
  }
  runAction(a);
}

onMounted(() => {
  loadLocalHistory();
  loadAll();
});
</script>

<style scoped>
.bar { margin-bottom: 12px; }
.row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.mb { margin-bottom: 12px; }
.sub { color: var(--text-secondary); font-size: 12px; }
.quick-row { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 10px; }
.quick-row .el-button { margin-left: 0; }
.prereq { margin-bottom: 8px; }
.grp-title { font-weight: 600; }
.action-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: 10px; }
.action-card :deep(.el-card__header) { padding: 8px 12px; }
.action-card :deep(.el-card__body) { padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; }
.action-desc { line-height: 16px; }
.type { font-family: Consolas, monospace; font-size: 11px; color: var(--text-secondary); }
.arg-form :deep(.el-form-item) { margin-bottom: 6px; margin-right: 10px; }
.arg-form :deep(.el-form-item__label) { font-size: 12px; }
.arg-example { width: 100%; color: var(--text-secondary); font-size: 11px; line-height: 15px; }
.result { background: #1f2329; color: #d4d4d4; padding: 10px; border-radius: 6px; max-height: 220px; overflow: auto; font-size: 12px; white-space: pre-wrap; margin: 0; }
</style>
