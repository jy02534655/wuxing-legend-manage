<template>
  <el-button type="danger" plain size="small" :loading="busy" @click="onClick">删除</el-button>
</template>

<script setup>
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api } from '../api.js';
import { formatDeleteResult } from '../lib/deleteResult.js';

const props = defineProps({
  asset: { type: Object, required: true },
  listPath: { type: String, required: true },
});
const router = useRouter();
const busy = ref(false);

function impactText(impact) {
  const parts = [];
  if (impact.monsters && impact.monsters.length) parts.push(`掉落它的怪物 ${impact.monsters.length}`);
  if (impact.drops && impact.drops.length) parts.push(`掉落表 ${impact.drops.length}`);
  if (impact.shops && impact.shops.length) parts.push(`商店 ${impact.shops.length}`);
  if (impact.quests && impact.quests.length) parts.push(`任务 ${impact.quests.length}`);
  if (impact.spawns && impact.spawns.length) parts.push(`刷怪配置 ${impact.spawns.length}`);
  if (impact.relations) parts.push(`关系表 ${impact.relations}`);
  return parts.join('、') || '未知';
}

// 删除结果必须回显清理了多少引用 / 掉落条目：强制删除会连带清理，不回显用户无法核对（AB-023）
function done(res) {
  const out = formatDeleteResult(res);
  ElMessage({ type: 'success', message: out.message, duration: 6000 });
}

async function onClick() {
  try {
    await ElMessageBox.confirm(`删除「${props.asset.name}（${props.asset.biz_key}）」？只删库内记录，不会改源文件。`, '删除确认', { type: 'warning' });
  } catch { return; }
  busy.value = true;
  try {
    const res = await api(`/assets/${props.asset.id}`, { method: 'DELETE' });
    done(res);
    router.push(props.listPath);
  } catch (e) {
    if (e.status === 409 && e.payload && e.payload.impact) {
      try {
        await ElMessageBox.confirm(`${e.message}。引用来源：${impactText(e.payload.impact)}。仍要强制删除？`, '被引用，已拦截', {
          type: 'error', confirmButtonText: '强制删除', cancelButtonText: '取消',
        });
      } catch { return; }
      try {
        const res = await api(`/assets/${props.asset.id}?force=1`, { method: 'DELETE' });
        done(res);
        router.push(props.listPath);
      } catch (e2) { ElMessage.error(e2.message); }
      return;
    }
    ElMessage.error(e.message);
  } finally { busy.value = false; }
}
</script>
