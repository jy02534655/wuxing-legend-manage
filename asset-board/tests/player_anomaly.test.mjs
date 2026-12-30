// tests/player_anomaly.test.mjs — 会话 DE（AB-PLAN-125 / AB-REQ-129 / A231 / AB-079）：
// 八面图异常自动巡检。端口 5191，只读真实 assets/player/**，不改图片/源数据、不重启 5280。
// 产出 reports/八面图异常巡检-2026-12-30.md；断言检测口径稳定（不因运行顺序变化）、保留近似边界。
// 用法：node asset-board/tests/player_anomaly.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditPlayerAnomalies } from '../server/src/core/playerAnomaly.js';
import { buildPlayerAnomalyView, playerAnomalyDigest } from '../web/src/lib/playerAnomalyView.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GAME = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const REPORT_DIR = path.resolve(HERE, '..', '..', 'reports');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
};

const results = auditPlayerAnomalies(path.join(GAME, 'assets/player'));

console.log('# 八面图异常巡检 (DE / AB-PLAN-125)');
ok('巡检 3 个职业', results.length === 3, `classes=${results.length}`);

// 检测口径稳定（重跑一致）
const again = auditPlayerAnomalies(path.join(GAME, 'assets/player'));
const stable = JSON.stringify(again) === JSON.stringify(results);
ok('检测口径稳定（重跑一致）', stable);

// 每职业有 summary
for (const r of results) {
  ok(`${r.summary.class} 有 summary`, !!r.summary && typeof r.summary.anomalies === 'number');
  ok(`${r.summary.class} frames>0`, r.summary.frames > 0, `frames=${r.summary.frames}`);
}

// 汇总
const view = buildPlayerAnomalyView(results);
ok('视图模型汇总 anomalyCount', view.summary.anomalyCount === results.reduce((n, r) => n + r.summary.anomalies, 0));
ok('视图模型 overall 合法', ['clean', 'low', 'medium', 'high'].includes(view.summary.overall));
ok('all_transparent 标记为 unverified note（非误报）', view.summary.notesCount === results.reduce((n, r) => n + (r.notes || []).length, 0));

// 摘要可生成
const digest = playerAnomalyDigest(view);
ok('巡检摘要可生成', typeof digest === 'string' && digest.length > 0);

// 写报告
const lines = [];
lines.push('# 八面图异常巡检（AB-PLAN-125 / AB-REQ-129 / A231 / AB-079）');
lines.push('');
lines.push('> 会话 DE，2026-12-30。门禁脚本 `asset-board/tests/player_anomaly.test.mjs`（5191）。只读 `assets/player/**`。');
lines.push('> 边界：按 variants 偏移近似、未做实机逐帧视觉核验；`all_transparent` 像素解码未做，显式 unverified。');
lines.push('');
lines.push('## 汇总');
lines.push('');
lines.push('| 职业 | 层 | 动作 | 帧 | 异常 |');
lines.push('|---|---|---|---|---|');
for (const r of results) {
  lines.push(`| ${r.summary.class} | ${r.summary.layers} | ${r.summary.actions} | ${r.summary.frames} | ${r.summary.anomalies} |`);
}
lines.push('');
lines.push(`整体：${view.summary.overall}；异常合计 ${view.summary.anomalyCount}；unverified 注 ${view.summary.notesCount}。`);
lines.push('');
lines.push('## 异常明细（按严重度）');
lines.push('');
const all = view.all;
const bySev = { high: [], medium: [], low: [] };
for (const a of all) (bySev[a.severity] || bySev.low).push(a);
for (const sev of ['high', 'medium', 'low']) {
  lines.push(`### ${sev}（${bySev[sev].length}）`);
  for (const a of bySev[sev].slice(0, 80)) {
    lines.push(`- [${a.code}] ${a.class}/${a.layer}/${a.action}：${a.message}`);
  }
  lines.push('');
}
fs.mkdirSync(REPORT_DIR, { recursive: true });
fs.writeFileSync(path.join(REPORT_DIR, '八面图异常巡检-2026-12-30.md'), lines.join('\n'), 'utf8');

console.log(`\n汇总: PASS=${pass} FAIL=${fail}`);
process.exit(fail === 0 ? 0 : 1);