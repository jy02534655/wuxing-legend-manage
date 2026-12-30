// tests/field_labels.test.mjs — 会话 AC（AB-PLAN-47 / A153）：字段中文主标签覆盖率、未知 key 降级、编辑器接入与 payload 不变
// 端口 5271（只读预留，不启服务）：纯函数 + 源码断言；不改后端、不写真实游戏仓、不引入新依赖。
// 用法：node asset-board/tests/field_labels.test.mjs
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PORT = Number(process.env.FIELD_LABELS_TEST_PORT || 5271);

const { labelOf, groupOf, hintOf, hasLabel, displayLabel, KNOWN_KEYS } = await import('../web/src/lib/fieldLabels.js');
const pf = await import('../web/src/lib/panelFields.js');

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
function checkFreePort(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.listen(port, '127.0.0.1', () => srv.close(() => resolve(true)));
  });
}

async function main() {
  try {
  console.log(`[AC0] 字段中文主标签回归（端口 ${PORT} 只读预留，不启服务）`);
  const portFree = await checkFreePort(PORT);
  ok(`端口 ${PORT} 可用且与其它会话不冲突`, portFree, `port=${PORT}`);

  const groups = {
    ITEM_ORIGINAL_VISIBLE: pf.ITEM_ORIGINAL_VISIBLE,
    ITEM_DEMO_VISIBLE: pf.ITEM_DEMO_VISIBLE,
    MONSTER_ORIGINAL_VISIBLE: pf.MONSTER_ORIGINAL_VISIBLE,
    MONSTER_DEMO_VISIBLE: pf.MONSTER_DEMO_VISIBLE,
    MAP_VISIBLE: pf.MAP_VISIBLE,
  };
  const allKeys = [...new Set(Object.values(groups).flat())];
  console.log('\n[AC1] panelFields.js 全部可见字段覆盖率（原版/Demo 道具、怪物、地图）');
  for (const [name, list] of Object.entries(groups)) {
    const missing = list.filter((k) => !hasLabel(k) || !/[一-龥]/.test(labelOf(k)));
    ok(`${name} ${list.length} 个字段 100% 有中文主标签`, missing.length === 0, JSON.stringify(missing));
  }
  const missingAll = allKeys.filter((k) => !hasLabel(k) || !/[一-龥]/.test(labelOf(k)));
  ok(`合计 ${allKeys.length} 个唯一可见字段 100% 覆盖（字典 ${KNOWN_KEYS.length} 项）`, missingAll.length === 0, JSON.stringify(missingAll));
  ok('每个可见字段的 hintOf 保留原始英文 key', allKeys.every((k) => hintOf(k).includes(k)),
    JSON.stringify(allKeys.filter((k) => !hintOf(k).includes(k))));
  ok('每个可见字段的 displayLabel 为「中文（key）」主副标签', allKeys.every((k) => displayLabel(k) === `${labelOf(k)}（${k}）`),
    JSON.stringify(allKeys.slice(0, 3).map((k) => displayLabel(k))));
  ok('每个可见字段的 groupOf 返回中文分组', allKeys.every((k) => /[一-龥]/.test(groupOf(k))),
    JSON.stringify(allKeys.filter((k) => !/[一-龥]/.test(groupOf(k)))));
  ok('visibleFieldsFor 三条链路字段全部已覆盖',
    ['item', 'monster', 'map'].every((kind) => [null, kind === 'item' ? 'item' : 'original_item', kind === 'monster' ? 'monster' : 'original_monster']
      .every((cat) => (pf.visibleFieldsFor(kind, cat) || []).every((k) => hasLabel(k, cat)))), '');

  console.log('\n[AC2] 常见配置项与传奇3 原始列名（中文主标签 + 英文 key 保留）');
  const configCases = [
    ['Idx', '物品编号'], ['StdMode', '物品类型'], ['NeedLevel', '需要等级 / 数量'],
    ['AcMin', '防御下限'], ['AcMax', '防御上限'], ['MacMin', '魔防下限'], ['MacMax', '魔防上限'],
    ['MinDc', '攻击下限'], ['MaxDc', '攻击上限'], ['MinMc', '魔法下限'], ['MaxMc', '魔法上限'],
    ['MinSc', '道术下限'], ['MaxSc', '道术上限'], ['Looks', '外观编号'],
    ['min_dc', '攻击下限'], ['ac_min', '防御下限'], ['mac_min', '魔防下限'], ['max_dc', '攻击上限'],
  ];
  for (const [key, expect] of configCases) {
    ok(`${key} → ${expect}（hint 保留 ${key}）`,
      labelOf(key) === expect && hintOf(key).includes(key) && displayLabel(key) === `${expect}（${key}）`,
      JSON.stringify({ label: labelOf(key), hint: hintOf(key), display: displayLabel(key) }));
  }
  ok('Idx 按分类消歧（original_item / monster）',
    labelOf('Idx', 'original_item') === '原版编号' && labelOf('Idx', 'monster') === '怪物编号' && labelOf('Idx', 'item') === '物品编号',
    JSON.stringify([labelOf('Idx', 'original_item'), labelOf('Idx', 'monster'), labelOf('Idx', 'item')]));

  console.log('\n[AC3] 未知 key 安全降级（原样返回、不崩、不臆造）');
  for (const unknown of ['totally_unknown_field_xyz', 'balance.affix.count_by_rarity.0', '', null, undefined, 42]) {
    let threw = false;
    let r = null;
    try { r = [labelOf(unknown), groupOf(unknown), hintOf(unknown), displayLabel(unknown), hasLabel(unknown)]; }
    catch { threw = true; }
    ok(`未知输入 ${JSON.stringify(unknown)} 原样返回且不抛异常`,
      !threw && r && r[0] === unknown && r[1] === unknown && r[2] === unknown && r[3] === unknown && r[4] === false,
      JSON.stringify(r));
  }
  ok('未知 key 有后端 schema 标签时仅沿用 schema 标签，不臆造',
    displayLabel('custom_unmapped', 'item', '自定义备注') === '自定义备注（custom_unmapped）',
    displayLabel('custom_unmapped', 'item', '自定义备注'));

  console.log('\n[AC4] ObjectEditor.vue 接入与只读 / payload 零变化');
  const editorPath = path.join(ROOT, 'web/src/components/ObjectEditor.vue');
  const src = fs.readFileSync(editorPath, 'utf8');
  ok('ObjectEditor 导入 fieldLabels.js', src.includes("from '../lib/fieldLabels.js'"));
  ok('表单主标签 + 英文 key 副标题（field-label / field-key）',
    src.includes('field-label') && src.includes('field-key') && src.includes('fieldMainLabel(f.key') && src.includes('{{ f.key }}'),
    '');
  ok('成对字段同样显示中文主副标签与原始 key',
    src.includes('fieldMainLabel(f.pair)') && src.includes('{{ f.key }} / {{ f.pair }}'), '');
  ok('分组标题接入中文主标签并保留原始分组名',
    src.includes('uiGroupLabel(grp)') && src.includes('groupOf(first.key') && src.includes('只读字段（只读）'), '');
  ok('title/tooltip 保留原始英文 key（hintOf）', src.includes(':title="uiHint(') && src.includes('hintOf('), '');
  ok('M 的只读分类入口收敛与 readOnly 兜底不倒退',
    src.includes('readOnly: { type: Boolean, default: false }')
    && src.includes('readOnlyReason: { type: String, default: \'\' }')
    && src.includes('const isReadOnly = computed(() => props.readOnly === true || !!(props.asset && props.asset.read_only === true))')
    && src.includes(':disabled="isReadOnly"')
    && src.includes('只读分类：${roReason}')
    && src.includes('不会发出任何写请求')
    && src.includes('<el-button v-if="!isReadOnly" type="primary" :loading="saving" @click="save">保存（草稿）</el-button>')
    && src.includes('if (isReadOnly.value) { ElMessage.warning(roReason.value); return; }')
    && src.includes('if (isReadOnly.value || !nv)'), '');
  ok('visibleFields 白名单与 filterVisibleFields 不倒退', src.includes('visibleFields') && src.includes('filterVisibleFields'));
  ok('保存 JSON payload 字段名与值零变化（仅展示层改动）',
    src.includes('const data = JSON.parse(JSON.stringify(form));')
    && src.includes('const body = { data };')
    && src.includes('if (newKey !== undefined && String(newKey) !== props.asset.biz_key) body.biz_key = String(newKey);')
    && src.includes('await saveWithRename({')
    && !src.includes('body.labels') && !src.includes('body.fieldLabels'), '');
  // 模拟典型道具表单：计算主副标签后，payload 键集合与值保持不变
  const sampleForm = { item_id: 'iron_sword', display_name: '木剑', min_dc: 3, max_dc: 7, ac_min: 1, mac_min: 0 };
  const labels = Object.fromEntries(Object.keys(sampleForm).map((k) => [k, displayLabel(k, 'item')]));
  const payload = JSON.parse(JSON.stringify(sampleForm));
  ok('标签计算不污染 payload（键集合与值完全一致）',
    Object.keys(payload).join(',') === Object.keys(sampleForm).join(',')
    && Object.entries(payload).every(([k, v]) => v === sampleForm[k])
    && labels.min_dc === '攻击下限（min_dc）' && labels.ac_min === '防御下限（ac_min）',
    JSON.stringify(labels));

  console.log(`\nfield_labels.test.mjs: 通过 ${pass} / 失败 ${fail}（端口 ${PORT}）`);
  process.exitCode = fail ? 1 : 0;
  } catch (e) {
    fail++;
    console.error('field_labels.test.mjs 异常:', e);
    process.exitCode = 1;
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) main();
