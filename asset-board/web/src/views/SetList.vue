<template>
  <div class="page">
    <div class="bar">
      <b>套装</b>
      <span class="hint">加载中…</span>
    </div>
  </div>
</template>

<script setup>
// B-6 将实现：/sets 卡片网格（消费 /api/domain/sets）+ 套装详情大弹窗（SetDetailPanel）
</script>

<style scoped>
.page { padding: 16px; }
.bar { display: flex; gap: 8px; align-items: center; }
.hint { color: var(--text-secondary); font-size: 12px; }
</style>
