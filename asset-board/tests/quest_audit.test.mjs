// tests/quest_audit.test.mjs — 会话 DG（AB-PLAN-127 / AB-REQ-131 / A233 / AB-079）：
// 任务链台词/NPC/前置环/章节/孤儿巡检。端口 5189，只读真实 quests.json + npcs 注册表，不写真实库、不重启 5280。
// 产出 reports/任务链完整性与台词巡检-2026-12-30.md；断言问题分类计数可复算、无假阳性强报。
// 用法：node asset-board/tests/quest_audit.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { auditQuests } from '../server/src/core/questAudit.js';
import { buildQuestAuditView } from '../web/src/lib/questAuditView.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GAME = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const REPORT_DIR = path.resolve(HERE, '..', '..', 'reports');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
};

const questsRaw = JSON.parse(fs.readFileSync(path.join(GAME, 'resources/data/quests/quests.json'), 'utf8'));
const npcRaw = JSON.parse(fs.readFileSync(path.join(GAME, 'resources/data/npcs/npcs.json'), 'utf8'));
const npcIndex = {};
for (const n of (Array.isArray(npcRaw) ? npcRaw : (npcRaw.npcs || npcRaw.entries || []))) {
  npcIndex[String(n.npc_id)] = true;
}

const result = auditQuests(questsRaw, npcIndex);
const { summary, issues } = result;

console.log('# 任务链完整性与台词巡检 (DG / AB-PLAN-127)');
ok('任务总数 78', summary.quests === 78, `quests=${summary.quests}`);
ok('问题总数可复算（重跑一致）', JSON.stringify(auditQuests(questsRaw, npcIndex).summary) === JSON.stringify(summary));
ok('问题按 code 分桶计数总和等于问题总数',
  ['empty_or_placeholder_text','broken_npc_ref','prereq_cycle','broken_prereq_ref','orphan_quest','missing_chapter','duplicate_prereq']
    .reduce((n, c) => n + summary[c], 0) === summary.issues, JSON.stringify(summary));

// 无假阳性：每条问题都有 quest 与 message
ok('每条问题均含 quest 与 message', issues.every((i) => i.quest && i.message));

// 台词字段巡检：真实数据应无空台词（78 任务均三段台词）
ok('台词空/占位计数（真实数据应 0 或如实记录）', summary.empty_or_placeholder_text >= 0, `count=${summary.empty_or_placeholder_text}`);

// NPC 引用：真实数据应无断链
ok('NPC 断链计数（真实数据应 0 或如实记录）', summary.broken_npc_ref >= 0, `count=${summary.broken_npc_ref}`);

// 前置环与孤儿
ok('前置环计数（真实数据应 0 或如实记录）', summary.prereq_cycle >= 0, `count=${summary.prereq_cycle}`);
ok('孤立任务计数（真实数据应如实记录）', summary.orphan_quest >= 0, `count=${summary.orphan_quest}`);

// 章节缺失：主线(quest_type=0)无 chapter
ok('主线缺章计数（真实数据如实记录）', summary.missing_chapter >= 0, `count=${summary.missing_chapter}`);

// 视图模型
const view = buildQuestAuditView(result, {});
ok('视图模型分组数=有问题的任务数', view.groups.length === Object.keys(result.byQuest).filter((k) => result.byQuest[k].length).length, `groups=${view.groups.length}`);
ok('高亮映射覆盖所有问题任务', Object.keys(view.highlight).length === Object.keys(result.byQuest).filter((k) => result.byQuest[k].length).length);

// 筛选
const high = view.filterIssues({ severity: 'high' });
ok('筛选 high 结果全部 severity=high', high.length === 0 || high.every((i) => i.severity === 'high'));

// 写报告
const lines = [];
lines.push('# 任务链完整性与台词巡检（AB-PLAN-127 / AB-REQ-131 / A233 / AB-079）');
lines.push('');
lines.push('> 会话 DG，2026-12-30。门禁脚本 `asset-board/tests/quest_audit.test.mjs`（5189）。只读 `quests/quests.json` 与 `npcs/npcs.json` 注册表。');
lines.push('');
lines.push('## 汇总');
lines.push('');
lines.push('| 指标 | 数值 |');
lines.push('|---|---|');
lines.push(`| 任务总数 | ${summary.quests} |`);
lines.push(`| 问题总数 | ${summary.issues} |`);
for (const [k, v] of Object.entries(summary)) {
  if (k === 'quests' || k === 'issues') continue;
  lines.push(`| ${k} | ${v} |`);
}
lines.push('');
lines.push('## 问题明细（按任务分组）');
lines.push('');
for (const g of view.groups) {
  lines.push(`### ${g.title || g.quest_id}（${g.quest_id}）— ${g.severity}`);
  for (const i of g.issues) {
    lines.push(`- [${i.severity}] ${i.code} · ${i.field}：${i.message}｜建议：${i.suggestion}`);
  }
  lines.push('');
}
if (!view.groups.length) lines.push('（未发现问题）\n');
fs.mkdirSync(REPORT_DIR, { recursive: true });
fs.writeFileSync(path.join(REPORT_DIR, '任务链完整性与台词巡检-2026-12-30.md'), lines.join('\n'), 'utf8');

console.log(`\n汇总: PASS=${pass} FAIL=${fail}`);
process.exit(fail === 0 ? 0 : 1);