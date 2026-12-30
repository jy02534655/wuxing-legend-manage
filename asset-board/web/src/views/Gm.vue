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

    <el-card shadow="never" class="mb">
      <template #header>快捷动作</template>
      <div class="row">
        <el-button v-for="a in quick" :key="a.type" :loading="busy" @click="run(a.type)">{{ a.label }}</el-button>
      </div>
      <el-form inline>
        <el-form-item label="等级">
          <el-input-number v-model="form.level" :min="1" :max="200" :controls="false" style="width: 110px" />
        </el-form-item>
        <el-button :loading="busy" @click="run('set_level', { level: form.level })">设置等级</el-button>
        <el-form-item label="金币">
          <el-input-number v-model="form.gold" :min="0" :controls="false" style="width: 140px" />
        </el-form-item>
        <el-button :loading="busy" @click="run('set_gold', { value: form.gold })">设置金币</el-button>
      </el-form>
      <el-form inline>
        <el-form-item label="物品 ID">
          <el-input v-model="form.item_id" placeholder="如 iron_sword" style="width: 180px" />
        </el-form-item>
        <el-form-item label="数量">
          <el-input-number v-model="form.qty" :min="1" :controls="false" style="width: 100px" />
        </el-form-item>
        <el-button :loading="busy" @click="run('give_item', { item_id: form.item_id, qty: form.qty })">给物品</el-button>
        <el-form-item label="地图 ID">
          <el-input v-model="form.map_id" placeholder="如 town" style="width: 180px" />
        </el-form-item>
        <el-button :loading="busy" @click="run('teleport', { map_id: form.map_id })">传送</el-button>
      </el-form>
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
import { ref, onMounted } from 'vue';
import { ElMessage } from 'element-plus';
import { api } from '../api.js';

const busy = ref(false);
const connected = ref(false);
const hint = ref('');
const state = ref(null);
const history = ref([]);
const form = ref({ level: 10, gold: 1000, qty: 1, item_id: '', map_id: '' });

const quick = [
  { type: 'list_items', label: '读取物品表' },
  { type: 'undo', label: '撤销一步' },
  { type: 'rollback', label: '回滚整段' },
];

const short = (v) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s && s.length > 80 ? s.slice(0, 80) + '…' : s || '';
};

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
  } finally {
    busy.value = false;
  }
}

async function run(type, args) {
  busy.value = true;
  try {
    const d = await api('/gm/action', { method: 'POST', body: { type, args: args || {} } });
    if (d.ok) {
      ElMessage.success(type + ' 执行成功');
    } else {
      ElMessage.error((d.error || 'action_failed') + '：' + (d.message || ''));
    }
    await loadAll();
  } catch (e) {
    ElMessage.error(e.message);
  } finally {
    busy.value = false;
  }
}

onMounted(loadAll);
</script>

<style scoped>
.bar { margin-bottom: 12px; }
.row { display: flex; gap: 14px; align-items: center; flex-wrap: wrap; }
.mb { margin-bottom: 12px; }
.sub { color: var(--text-secondary); font-size: 12px; }
</style>
